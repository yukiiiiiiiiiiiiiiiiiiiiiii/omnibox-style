/**
 * 纯逻辑核心：Node/Docker 版与 Cloudflare Workers 版共用
 * 不依赖任何 Node 内置模块或文件系统
 */
function normalizeConfig(cfg) {
  // 兼容旧格式：单源 { originUrl, defaultRatio, ratioByKey, ratioByName } -> sources[0]
  if (!Array.isArray(cfg.sources)) cfg.sources = [];
  if (cfg.originUrl && cfg.sources.length === 0) {
    cfg.sources.push({
      id: 'default',
      name: cfg.name || '默认源',
      originUrl: cfg.originUrl,
      defaultRatio: cfg.defaultRatio == null ? 1.33 : cfg.defaultRatio,
      ratioByKey: cfg.ratioByKey || {},
      ratioByName: cfg.ratioByName || [],
    });
    delete cfg.originUrl;
    delete cfg.defaultRatio;
    delete cfg.ratioByKey;
    delete cfg.ratioByName;
    delete cfg.name;
  }
  cfg.sources.forEach(s => {
    if (!s.id) s.id = 'src_' + Math.random().toString(36).slice(2, 8);
    if (!s.name) s.name = '未命名源';
    if (!s.originUrl) s.originUrl = '';
    if (s.defaultRatio == null) s.defaultRatio = 1.33;
    if (!s.ratioByKey || typeof s.ratioByKey !== 'object') s.ratioByKey = {};
    if (!Array.isArray(s.ratioByName)) s.ratioByName = [];
    if (!Array.isArray(s.deletedKeys)) s.deletedKeys = [];
    if (!Array.isArray(s.siteOrder)) s.siteOrder = [];
    if (!Array.isArray(s.slideKeys)) s.slideKeys = [];
    // 兼容旧格式：单个 pySite 迁移为 pySites 数组；保留 pySite 指向最后一个以向后兼容
    if (s.pySite && typeof s.pySite === 'object' && s.pySite.fileName) {
      if (!s.pySite.sourceId) s.pySite.sourceId = s.id;
    } else {
      s.pySite = null;
    }
    if (!Array.isArray(s.pySites) || !s.pySites.length) {
      s.pySites = s.pySite ? [s.pySite] : [];
    }
    const seenFile = new Set();
    s.pySites = s.pySites
      .filter(p => p && typeof p === 'object' && p.fileName)
      .map(p => ({
        ...p,
        sourceId: p.sourceId || s.id,
        fileName: safeFileName(p.fileName),
      }))
      .filter(p => {
        if (seenFile.has(p.fileName)) return false;
        seenFile.add(p.fileName);
        return true;
      });
    s.pySite = s.pySites.length ? s.pySites[s.pySites.length - 1] : null;
  });
  if (!cfg.styleType) cfg.styleType = 'rect';
  return cfg;
}

function findSource(cfg, id) {
  return id ? cfg.sources.find(s => s.id === id) : null;
}

function getSource(cfg, id) {
  if (!id) return cfg.sources[0];
  return cfg.sources.find(s => s.id === id) || cfg.sources[0];
}

// 返回某站点生效的比例及来源
function ratioInfo(site, src) {
  if (site.key && Object.prototype.hasOwnProperty.call(src.ratioByKey || {}, site.key)) {
    return { ratio: src.ratioByKey[site.key], source: 'key' };
  }
  if (site.name) {
    for (const rule of src.ratioByName || []) {
      if (String(site.name).includes(rule.contains)) return { ratio: rule.ratio, source: 'name' };
    }
  }
  if (site.style && typeof site.style.ratio === 'number') {
    return { ratio: site.style.ratio, source: 'style' };
  }
  return { ratio: src.defaultRatio == null ? 1.33 : src.defaultRatio, source: 'default' };
}

function applyStyle(site, src, styleType) {
  if (site && typeof site === 'object') {
    site.style = { type: styleType || 'rect', ratio: ratioInfo(site, src).ratio };
  }
}

// 站点唯一标识：优先 key，其次 name，最后 api
function siteId(site) {
  if (!site || typeof site !== 'object') return '';
  if (site.key != null && String(site.key).trim()) return 'key:' + String(site.key);
  if (site.name != null && String(site.name).trim()) return 'name:' + String(site.name);
  if (site.api != null && String(site.api).trim()) return 'api:' + String(site.api);
  return '';
}

// 站点是否为「滑动」模式（持久化在 src.slideKeys，标识与 deletedKeys/siteOrder 一致）
function isSlideSite(site, src) {
  const id = siteId(site);
  return !!id && Array.isArray(src && src.slideKeys) && src.slideKeys.includes(id);
}

// 找到真正承载站点列表的数组（兼容 {sites:[...]} / 顶层数组 / 嵌套结构）
function getSitesArray(data) {
  if (!data || typeof data !== 'object') return null;
  if (Array.isArray(data.sites)) return data.sites;
  const isSiteArray = node => Array.isArray(node) && node.some(s => s && typeof s === 'object' && typeof s.api === 'string');
  if (isSiteArray(data)) return data;
  let found = null;
  const walk = node => {
    if (found) return;
    if (Array.isArray(node)) {
      if (isSiteArray(node)) found = node;
      else node.forEach(walk);
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach(walk);
    }
  };
  walk(data);
  return found;
}

function allSites(data) {
  return getSitesArray(data) || [];
}

function safeDecode(s) {
  try { return decodeURIComponent(s || ''); } catch (_) { return String(s || ''); }
}

function safeSegment(s) {
  return String(s || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'default';
}

function safeFileName(name) {
  const base = String(name || '').replace(/\\/g, '/').split('/').pop() || '';
  const cleaned = base.replace(/[^A-Za-z0-9._\-\u4e00-\u9fa5]/g, '_').slice(0, 80);
  const stem = cleaned.replace(/\.py$/i, '').replace(/\._+$/, '') || 'script';
  return stem + '.py';
}

// 脚本对象键（D1 / 本地目录均使用 <源ID>/<文件名>）
function scriptKey(sourceId, fileName) {
  return safeSegment(sourceId) + '/' + safeFileName(fileName);
}

function baseUrl(req) {
  const headers = (req && req.headers) || {};
  const url = req && req.url ? new URL(req.url, 'http://localhost') : null;
  const proto = String(headers['x-forwarded-proto'] || '').split(',')[0].trim()
    || (url ? url.protocol.replace(':', '') : 'http');
  const host = String(headers['x-forwarded-host'] || headers.host || '').split(',')[0].trim()
    || (url && url.host !== 'localhost' ? url.host : '');
  return proto + '://' + (host || 'localhost:' + (req && req.port || 3000));
}

function pySiteApi(py, base) {
  return base + '/py/' + encodeURIComponent(safeSegment(py.sourceId || '')) + '/' + encodeURIComponent(safeFileName(py.fileName));
}

function publicPySite(py, base) {
  if (!py || !py.fileName) return null;
  return {
    name: py.name || '',
    key: py.key || '',
    fileName: safeFileName(py.fileName),
    url: pySiteApi(py, base),
  };
}

function publicPySites(list, base) {
  return (Array.isArray(list) ? list : []).map(p => publicPySite(p, base)).filter(Boolean);
}

// 构造置顶的 PY 插件站点（TVBox type:3，api 指向托管的 .py 文件）
function buildPySite(py, base) {
  const fileName = safeFileName(py.fileName);
  const stem = fileName.replace(/\.py$/i, '');
  return {
    key: py.key || ('py_' + stem),
    name: py.name || stem,
    type: 3,
    api: pySiteApi(py, base),
    searchable: py.searchable == null ? 1 : Number(py.searchable),
    quickSearch: py.quickSearch == null ? 1 : Number(py.quickSearch),
    filterable: py.filterable == null ? 1 : Number(py.filterable),
  };
}

// 按持久化的 siteOrder 排序；未在 order 中的站点保持相对顺序排在后面
function sortSites(list, order) {
  if (!Array.isArray(order) || !order.length) return list;
  const rank = new Map();
  order.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i); });
  return list
    .map((site, idx) => ({ site, idx }))
    .sort((a, b) => {
      const ra = rank.has(siteId(a.site)) ? rank.get(siteId(a.site)) : Infinity;
      const rb = rank.has(siteId(b.site)) ? rank.get(siteId(b.site)) : Infinity;
      return ra !== rb ? ra - rb : a.idx - b.idx;
    })
    .map(x => x.site);
}

// 在原始订阅数据上：剔除已删除站点、置顶全部 PY 站点，再按 siteOrder 排序
function applySiteChanges(data, src, base) {
  const arr = getSitesArray(data);
  if (!arr) return [];
  const deleted = new Set(src.deletedKeys || []);
  const list = arr.filter(s => !deleted.has(siteId(s)));
  const pySites = Array.isArray(src.pySites) && src.pySites.length
    ? src.pySites
    : (src.pySite ? [src.pySite] : []);
  // 最新上传的排在最前，其余按上传倒序紧随其后；之后可由 siteOrder 自由调整
  for (let i = pySites.length - 1; i >= 0; i--) {
    if (pySites[i] && pySites[i].fileName) list.unshift(buildPySite(pySites[i], base));
  }
  const ordered = sortSites(list, src.siteOrder);
  arr.length = 0;
  arr.push(...ordered);
  return arr;
}

function injectStyle(data, src, styleType, base) {
  const sites = applySiteChanges(data, src, base);
  sites.forEach(s => {
    applyStyle(s, src, styleType);
    // 常规：不改动源 JSON；滑动：为该站点添加 "slide": true 字段
    if (isSlideSite(s, src)) s.slide = true;
  });
  return data;
}

function siteView(site, src, isPy) {
  return {
    id: siteId(site),
    key: site.key || '',
    name: site.name || '',
    api: site.api || '',
    isPy: !!isPy,
    isSlide: isSlideSite(site, src),
    ...ratioInfo(site, src),
  };
}

function cleanRatioMap(obj) {
  const clean = {};
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const k of Object.keys(obj)) {
      const v = Number(obj[k]);
      if (!isNaN(v)) clean[k] = v;
    }
  }
  return clean;
}

function publicSource(s) {
  return { id: s.id, name: s.name, originUrl: s.originUrl, defaultRatio: s.defaultRatio };
}

module.exports = {
  normalizeConfig, findSource, getSource, ratioInfo, applyStyle, siteId, isSlideSite,
  getSitesArray, allSites, safeDecode, safeSegment, safeFileName, scriptKey,
  baseUrl, pySiteApi, publicPySite, publicPySites, buildPySite, sortSites, applySiteChanges,
  injectStyle, siteView, cleanRatioMap, publicSource,
};
