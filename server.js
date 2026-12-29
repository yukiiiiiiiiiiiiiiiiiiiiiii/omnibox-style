/**
 * OmniBox 订阅「横版 / 竖版海报」注入服务（NAS Docker 版，多源管理 + Web 设置界面）
 *
 * - 多源：配置里 sources 数组，每条源有独立 originUrl / 横竖设置
 * - 订阅：GET /s/{源ID} 按源注入 style；不带 ID 时用第一条源
 * - Web：GET /admin 管理界面，可增删改源、为每条源的每个站点设置横竖、
 *        上传本地 .py 脚本并置顶注入为站点、删除/恢复原始 JSON 中的站点
 * - 每次请求实时读 config.json，界面保存后立即生效，无需重启容器
 *
 * 路由：
 *   GET    /admin                    管理界面
 *   GET    /api/sources              源列表（元数据）
 *   GET    /api/sites?source=ID      某源的站点 + 比例 + 已删除列表 + py 站点信息
 *   POST   /api/sites?source=ID      删除/恢复站点（body: {siteId, deleted} 或 {restoreAll:true}）
 *   POST   /api/sites/order?source=ID 调整站点排序（body: {order:[siteId,...]} 或 {reset:true}）
 *   POST   /api/sites/slide?source=ID 设置站点常规/滑动（body: {siteId, slide} 或 {slideKeys:[...]}）
 *   POST   /api/sources              新增/更新源（带 id 更新，不带 id 新增）
 *   DELETE /api/sources?source=ID    删除源
 *   PUT    /api/scripts?source=ID    上传本地 .py 脚本并置顶注入站点
 *   DELETE /api/scripts?source=ID    移除该源的 py 站点及脚本文件
 *   GET    /py/{源ID}/{文件名}        托管已上传的 .py 脚本
 *   GET    /s/{ID} 或 /?source=ID    订阅注入
 *   GET    /?debug=1&source=ID       调试
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = process.env.CONFIG_PATH || path.join(__dirname, 'config.json');
const SCRIPTS_DIR = process.env.SCRIPTS_DIR || path.join(__dirname, 'scripts');
const TEMPLATE_PATH = path.join(__dirname, 'config.example.json');
const PORT = Number(process.env.PORT || 3000);
const MAX_SCRIPT_SIZE = Number(process.env.MAX_SCRIPT_SIZE || 2 * 1024 * 1024);

// 首次启动时从脱敏模板初始化配置；不再把带默认源的 config.json 烘焙进镜像
function ensureConfig() {
  try {
    loadConfig();
  } catch (e) {
    if (e.code === 'ENOENT') {
      const tpl = fs.existsSync(TEMPLATE_PATH)
        ? JSON.parse(fs.readFileSync(TEMPLATE_PATH, 'utf8'))
        : { styleType: 'rect', sources: [] };
      fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(tpl, null, 2), 'utf8');
      console.warn('[警告] 已自动创建默认配置：' + CONFIG_PATH);
      console.warn('[警告] 若未挂载持久化卷，容器重建后新增的源和 PY 脚本会丢失！');
    } else if (e.code === 'EISDIR') {
      console.error('[错误] ' + CONFIG_PATH + ' 是目录而不是文件；请删除宿主机上同名目录，确保挂载的是文件，或改用 ./data:/app/data 目录挂载。');
    } else {
      console.error('[错误] 配置读取失败：' + e.message);
    }
  }
}

const {
  normalizeConfig, findSource, getSource, ratioInfo, applyStyle, siteId,
  getSitesArray, allSites, safeDecode, safeSegment, safeFileName, scriptKey,
  baseUrl, pySiteApi, publicPySite, publicPySites, buildPySite, sortSites, applySiteChanges,
  injectStyle, siteView, cleanRatioMap, publicSource,
} = require('./shared/core');

function loadConfig() {
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  return normalizeConfig(cfg);
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

function scriptFilePath(sourceId, fileName) {
  const sid = safeSegment(sourceId);
  const fn = safeFileName(fileName);
  const target = path.resolve(SCRIPTS_DIR, sid, fn);
  const root = path.resolve(SCRIPTS_DIR);
  if (!target.startsWith(root + path.sep)) return null;
  return target;
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function readBodyBuffer(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) {
        reject(new Error('文件超过大小上限 ' + Math.round(limit / 1024 / 1024) + 'MB'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function fetchSubscription(originUrl, req, cfg) {
  const upstream = await fetch(originUrl, {
    headers: {
      'User-Agent': req.headers['user-agent'] || cfg.userAgent || 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
    },
    redirect: 'follow',
  });
  return JSON.parse(await upstream.text());
}


function removeScriptFile(sourceId, fileName) {
  const p = scriptFilePath(sourceId, fileName);
  if (!p) return;
  try { fs.unlinkSync(p); } catch (_) { /* 文件不存在时忽略 */ }
}

const { ADMIN_HTML } = require('./shared/admin-html');

const server = http.createServer(async (req, res) => {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('config.json 读取失败：' + e.message);
  }

  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const base = baseUrl(req);

  // 从 /s/{ID} 或 ?source= 取源 ID
  const sourceId = pathname.startsWith('/s/')
    ? decodeURIComponent(pathname.slice(3))
    : url.searchParams.get('source');

  try {
    // 管理界面
    if (pathname === '/admin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(ADMIN_HTML);
    }

    // 托管已上传的 py 脚本：/py/{源ID}/{文件名}
    if (pathname.startsWith('/py/') && req.method === 'GET') {
      const parts = pathname.slice(4).split('/').filter(Boolean).map(safeDecode);
      if (parts.length !== 2) return sendJson(res, 400, { error: '脚本路径无效' });
      const filePath = scriptFilePath(parts[0], parts[1]);
      if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return sendJson(res, 404, { error: '脚本不存在' });
      }
      res.writeHead(200, {
        'Content-Type': 'text/x-python; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(fs.readFileSync(filePath));
    }

    // 源列表
    if (pathname === '/api/sources' && req.method === 'GET') {
      return sendJson(res, 200, { sources: cfg.sources.map(publicSource) });
    }

    // 新增 / 更新源（保留 deletedKeys / pySite / siteOrder / slideKeys）
    if (pathname === '/api/sources' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req));
        if (!body.name || !String(body.name).trim()) return sendJson(res, 400, { ok: false, error: '源名称不能为空' });
        if (!body.originUrl || !String(body.originUrl).trim()) return sendJson(res, 400, { ok: false, error: '订阅地址不能为空' });
        const id = body.id && cfg.sources.some(s => s.id === body.id)
          ? body.id
          : 'src_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const src = {
          id,
          name: String(body.name).trim(),
          originUrl: String(body.originUrl || '').trim(),
          defaultRatio: Number(body.defaultRatio) || 1.33,
          ratioByKey: cleanRatioMap(body.ratioByKey),
          ratioByName: Array.isArray(body.ratioByName) ? body.ratioByName : [],
        };
        const idx = cfg.sources.findIndex(s => s.id === id);
        if (idx >= 0) cfg.sources[idx] = { ...cfg.sources[idx], ...src };
        else cfg.sources.push({ ...src, deletedKeys: [], pySite: null, pySites: [], siteOrder: [], slideKeys: [] });
        saveConfig(cfg);
        return sendJson(res, 200, { ok: true, id, sources: cfg.sources.map(publicSource) });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '保存失败：' + e.message });
      }
    }

    // 删除源（同时清理该源上传的脚本）
    if (pathname === '/api/sources' && req.method === 'DELETE') {
      const id = url.searchParams.get('source');
      cfg.sources = cfg.sources.filter(s => s.id !== id);
      saveConfig(cfg);
      const dir = path.resolve(SCRIPTS_DIR, safeSegment(id));
      if (dir.startsWith(path.resolve(SCRIPTS_DIR) + path.sep)) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* 忽略 */ }
      }
      return sendJson(res, 200, { ok: true, sources: cfg.sources.map(publicSource) });
    }

    // 调整某源的站点排序（含 PY 注入站点）
    if (pathname === '/api/sites/order' && req.method === 'POST') {
      const src = findSource(cfg, url.searchParams.get('source') || url.searchParams.get('id'));
      if (!src) return sendJson(res, 400, { ok: false, error: '未找到指定源' });
      try {
        const body = JSON.parse(await readBody(req));
        if (body.reset === true) {
          src.siteOrder = [];
        } else if (Array.isArray(body.order)) {
          const seen = new Set();
          src.siteOrder = body.order.map(x => String(x || '').trim()).filter(x => x && !seen.has(x) && seen.add(x));
        } else {
          return sendJson(res, 400, { ok: false, error: '缺少 order 数组' });
        }
        saveConfig(cfg);
        return sendJson(res, 200, { ok: true, siteOrder: src.siteOrder });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '排序失败：' + e.message });
      }
    }

    // 设置某源站点的常规 / 滑动模式（滑动站点输出 "slide": true）
    if (pathname === '/api/sites/slide' && req.method === 'POST') {
      const src = findSource(cfg, url.searchParams.get('source') || url.searchParams.get('id'));
      if (!src) return sendJson(res, 400, { ok: false, error: '未找到指定源' });
      try {
        const body = JSON.parse(await readBody(req));
        const set = new Set(src.slideKeys || []);
        if (Array.isArray(body.slideKeys)) {
          set.clear();
          body.slideKeys.forEach(x => { const v = String(x || '').trim(); if (v) set.add(v); });
        } else {
          const sid = String(body.siteId || '').trim();
          if (!sid) return sendJson(res, 400, { ok: false, error: '缺少 siteId' });
          if (body.slide === false) set.delete(sid);
          else set.add(sid);
        }
        src.slideKeys = Array.from(set);
        saveConfig(cfg);
        return sendJson(res, 200, { ok: true, slideKeys: src.slideKeys });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '操作失败：' + e.message });
      }
    }

    // 删除 / 恢复某源的站点
    if (pathname === '/api/sites' && req.method === 'POST') {
      const src = findSource(cfg, url.searchParams.get('source') || url.searchParams.get('id'));
      if (!src) return sendJson(res, 400, { ok: false, error: '未找到指定源' });
      try {
        const body = JSON.parse(await readBody(req));
        if (body.restoreAll === true) {
          src.deletedKeys = [];
        } else {
          const sid = String(body.siteId || '').trim();
          if (!sid) return sendJson(res, 400, { ok: false, error: '缺少 siteId' });
          const set = new Set(src.deletedKeys);
          if (body.deleted === false) set.delete(sid);
          else set.add(sid);
          src.deletedKeys = Array.from(set);
        }
        saveConfig(cfg);
        return sendJson(res, 200, { ok: true, deletedKeys: src.deletedKeys });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '操作失败：' + e.message });
      }
    }

    // 上传本地 py 脚本，追加注入该源（同名则替换，不影响其他脚本）
    if (pathname === '/api/scripts' && req.method === 'PUT') {
      const src = findSource(cfg, url.searchParams.get('source'));
      if (!src) return sendJson(res, 400, { ok: false, error: '未找到指定源' });
      const rawName = safeDecode(req.headers['x-file-name'] || '');
      if (!/\.py$/i.test(rawName)) return sendJson(res, 400, { ok: false, error: '仅支持 .py 脚本文件' });
      const fileName = safeFileName(rawName);
      const stem = fileName.replace(/\.py$/i, '');
      let buf;
      try {
        buf = await readBodyBuffer(req, MAX_SCRIPT_SIZE);
      } catch (e) {
        return sendJson(res, 413, { ok: false, error: e.message });
      }
      if (!buf.length) return sendJson(res, 400, { ok: false, error: '脚本内容不能为空' });
      const filePath = scriptFilePath(src.id, fileName);
      if (!filePath) return sendJson(res, 400, { ok: false, error: '文件名无效' });
      try {
        const customName = safeDecode(req.headers['x-site-name'] || '').trim();
        const customKey = safeDecode(req.headers['x-site-key'] || '').trim();
        const pyList = Array.isArray(src.pySites) ? src.pySites : (src.pySite ? [src.pySite] : []);
        const existingIdx = pyList.findIndex(p => p && safeFileName(p.fileName) === fileName);
        const existing = existingIdx >= 0 ? pyList[existingIdx] : null;
        const key = customKey || (existing && existing.key) || ('py_' + stem);
        if (pyList.some((p, i) => i !== existingIdx && p && p.key === key)) {
          return sendJson(res, 400, { ok: false, error: '站点 KEY「' + key + '」已存在，请更换' });
        }
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, buf);
        const pySite = {
          sourceId: src.id,
          fileName,
          name: customName || (existing && existing.name) || stem,
          key,
          searchable: 1,
          quickSearch: 1,
          filterable: 1,
        };
        if (existingIdx >= 0) pyList[existingIdx] = pySite;
        else pyList.push(pySite);
        src.pySites = pyList;
        src.pySite = pySite;
        if (existing && existing.key && existing.key !== key) {
          src.siteOrder = (src.siteOrder || []).filter(id => id !== 'key:' + existing.key);
        }
        // 新注入的 PY 站点默认置顶，其余 PY 站点保留
        const pyId = 'key:' + pySite.key;
        src.siteOrder = [pyId, ...(src.siteOrder || []).filter(id => id !== pyId)];
        saveConfig(cfg);
        return sendJson(res, 200, {
          ok: true,
          pySite: publicPySite(pySite, base),
          pySites: publicPySites(src.pySites, base),
        });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '保存脚本失败：' + e.message });
      }
    }

    // 移除指定 py 站点及脚本；不带 file 参数时移除全部
    if (pathname === '/api/scripts' && req.method === 'DELETE') {
      const src = findSource(cfg, url.searchParams.get('source'));
      if (!src) return sendJson(res, 400, { ok: false, error: '未找到指定源' });
      const fileName = safeDecode(url.searchParams.get('file') || url.searchParams.get('fileName') || '');
      const pyList = Array.isArray(src.pySites) ? src.pySites : (src.pySite ? [src.pySite] : []);
      if (fileName) {
        const target = pyList.find(p => p && safeFileName(p.fileName) === safeFileName(fileName));
        if (!target) return sendJson(res, 404, { ok: false, error: '未找到该 PY 脚本' });
        removeScriptFile(src.id, target.fileName);
        src.siteOrder = (src.siteOrder || []).filter(id => id !== 'key:' + target.key);
        src.pySites = pyList.filter(p => p !== target);
      } else {
        pyList.forEach(p => {
          removeScriptFile(src.id, p.fileName);
          src.siteOrder = (src.siteOrder || []).filter(id => id !== 'key:' + p.key);
        });
        src.pySites = [];
      }
      src.pySite = src.pySites.length ? src.pySites[src.pySites.length - 1] : null;
      saveConfig(cfg);
      return sendJson(res, 200, { ok: true, pySites: publicPySites(src.pySites, base) });
    }

    // 某源的站点 + 比例（与订阅输出一致，含置顶 PY 站点、排除已删除站点）
    if (pathname === '/api/sites' && req.method === 'GET') {
      const src = getSource(cfg, url.searchParams.get('source'));
      if (!src) return sendJson(res, 400, { error: '没有配置任何源' });
      if (!src.originUrl) return sendJson(res, 400, { error: '该源未配置订阅地址' });
      try {
        const data = await fetchSubscription(src.originUrl, req, cfg);
        const sites = applySiteChanges(data, src, base);
        const pySites = publicPySites(src.pySites, base);
        const pyApiSet = new Set(pySites.map(p => p.url));
        return sendJson(res, 200, {
          id: src.id, name: src.name, originUrl: src.originUrl, defaultRatio: src.defaultRatio,
          sites: sites.map(s => siteView(s, src, pyApiSet.has(s.api))),
          deletedKeys: src.deletedKeys,
          slideKeys: src.slideKeys,
          siteOrder: src.siteOrder,
          pySite: publicPySite(src.pySite, base),
          pySites: pySites,
        });
      } catch (e) {
        return sendJson(res, 502, { error: '拉取原始订阅失败：' + e.message });
      }
    }

    // 订阅注入（含 debug）
    const src = getSource(cfg, sourceId);
    if (!src) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('没有配置任何源，请访问 /admin 添加');
    }
    const originUrl = url.searchParams.get('url') || src.originUrl;
    if (!originUrl) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('该源未配置订阅地址，请访问 /admin 配置');
    }

    try {
      const data = await fetchSubscription(originUrl, req, cfg);
      if (url.searchParams.get('debug') === '1') {
        const sites = applySiteChanges(data, src, base);
        return sendJson(res, 200, sites.map(s => siteView(s, src, false)));
      }
      injectStyle(data, src, cfg.styleType, base);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(data));
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('拉取原始订阅失败：' + e.message);
    }
  } catch (e) {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: '服务异常：' + e.message });
    else res.end();
  }
});

ensureConfig();

server.listen(PORT, '0.0.0.0', () => {
  console.log('OmniBox style proxy listening on http://0.0.0.0:' + PORT);
  console.log('Web 设置界面: http://<NAS_IP>:' + PORT + '/admin');
  console.log('订阅地址示例: http://<NAS_IP>:' + PORT + '/s/{源ID}');
  console.log('配置文件: ' + CONFIG_PATH);
  console.log('PY 脚本目录: ' + SCRIPTS_DIR);
});
