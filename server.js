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

function loadConfig() {
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  return normalizeConfig(cfg);
}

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
    if (s.pySite && typeof s.pySite === 'object') {
      if (!s.pySite.fileName) s.pySite = null;
      else if (!s.pySite.sourceId) s.pySite.sourceId = s.id;
    }
  });
  if (!cfg.styleType) cfg.styleType = 'rect';
  return cfg;
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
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
  const arr = getSitesArray(data);
  return arr || [];
}

// 文件名/源 ID 安全化，防止路径穿越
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

function scriptFilePath(sourceId, fileName) {
  const sid = safeSegment(sourceId);
  const fn = safeFileName(fileName);
  const target = path.resolve(SCRIPTS_DIR, sid, fn);
  const root = path.resolve(SCRIPTS_DIR);
  if (!target.startsWith(root + path.sep)) return null;
  return target;
}

function baseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || ('localhost:' + PORT)).split(',')[0].trim();
  return proto + '://' + host;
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

// 构造置顶的 PY 插件站点（TVBox type:3，api 指向本服务托管的 .py 文件）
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

// 在原始订阅数据上：剔除已删除站点、置顶 PY 站点，再按 siteOrder 排序
function applySiteChanges(data, src, base) {
  const arr = getSitesArray(data);
  if (!arr) return [];
  const deleted = new Set(src.deletedKeys || []);
  const list = arr.filter(s => !deleted.has(siteId(s)));
  if (src.pySite && src.pySite.fileName) list.unshift(buildPySite(src.pySite, base));
  const ordered = sortSites(list, src.siteOrder);
  arr.length = 0;
  arr.push(...ordered);
  return arr;
}

function injectStyle(data, src, styleType, base) {
  const sites = applySiteChanges(data, src, base);
  sites.forEach(s => applyStyle(s, src, styleType));
  return data;
}

function siteView(site, src, isPy) {
  return {
    id: siteId(site),
    key: site.key || '',
    name: site.name || '',
    api: site.api || '',
    isPy: !!isPy,
    ...ratioInfo(site, src),
  };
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

function removeScriptFile(sourceId, fileName) {
  const p = scriptFilePath(sourceId, fileName);
  if (!p) return;
  try { fs.unlinkSync(p); } catch (_) { /* 文件不存在时忽略 */ }
}

const ADMIN_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OmniBox 海报横竖设置</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif; background:#f5f6f8; color:#1f2733; }
  .wrap { max-width:1180px; margin:28px auto; padding:0 18px; }
  h1 { font-size:22px; margin:0 0 4px; }
  .sub { color:#7a8699; font-size:13px; margin:0 0 18px; }
  .card { background:#fff; border-radius:12px; padding:18px 20px; box-shadow:0 1px 4px rgba(0,0,0,.06); margin-bottom:16px; }
  .toolbar { display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
  label { font-size:14px; color:#4a5568; }
  select, input[type=text], input[type=number] { padding:7px 9px; border:1px solid #cbd5e0; border-radius:7px; font-size:14px; background:#fff; }
  input[type=text] { width:260px; }
  input[type=file] { font-size:13px; padding:5px; border:1px dashed #cbd5e0; border-radius:7px; background:#fafcff; }
  button { padding:8px 15px; border:0; border-radius:7px; font-size:14px; cursor:pointer; background:#edf2f7; color:#2d3748; }
  button:hover { filter:brightness(.96); }
  button.primary { background:#3182ce; color:#fff; }
  button.bulk { background:#ebf4ff; color:#2b6cb0; }
  button.danger { background:#fff5f5; color:#c53030; }
  button.mini { padding:4px 10px; font-size:12px; }
  button.move-btn { padding:3px 7px; font-size:13px; background:#edf2f7; color:#4a5568; margin-right:4px; }
  button.move-btn:disabled { opacity:.35; cursor:not-allowed; }
  .tabs { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
  .tab { padding:7px 14px; border-radius:18px; background:#edf2f7; color:#4a5568; font-size:14px; cursor:pointer; }
  .tab.active { background:#3182ce; color:#fff; }
  .status { font-size:13px; color:#2f855a; min-height:18px; }
  .status.err { color:#c53030; }
  table { width:100%; border-collapse:collapse; }
  th, td { text-align:left; padding:10px 8px; border-bottom:1px solid #edf2f7; font-size:14px; vertical-align:middle; }
  th { color:#718096; font-weight:600; font-size:13px; }
  .muted { color:#a0aec0; font-size:13px; }
  .tag { display:inline-block; padding:2px 8px; border-radius:10px; font-size:12px; background:#f7fafc; color:#718096; }
  .tag.key { background:#ebf4ff; color:#2b6cb0; }
  .tag.name { background:#faf5ff; color:#6b46c1; }
  .tag.py { background:#f0fff4; color:#276749; }
  .custom-input { width:80px; margin-left:6px; }
  .actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; align-items:center; }
  .note { font-size:12px; color:#a0aec0; line-height:1.7; margin-top:10px; }
  .suburl { font-family:monospace; background:#f7fafc; padding:3px 8px; border-radius:6px; color:#2b6cb0; }
  #addForm { display:none; margin-top:12px; padding-top:12px; border-top:1px dashed #e2e8f0; }
  .py-box { margin-top:14px; padding:14px 16px; border:1px solid #c6f6d5; border-radius:10px; background:#f7fff9; }
  .py-head { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; margin-bottom:10px; font-size:14px; }
  .py-form { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
  .py-form input[type=text] { width:170px; }
  .py-current { margin-top:10px; font-size:13px; color:#276749; display:none; }
  .py-current a { color:#2b6cb0; }
  .deleted-box { margin-top:16px; padding-top:12px; border-top:1px dashed #e2e8f0; }
  .deleted-head { display:flex; gap:10px; align-items:center; margin-bottom:8px; font-size:13px; color:#718096; }
  .deleted-list { display:flex; gap:8px; flex-wrap:wrap; }
  .deleted-chip { display:inline-flex; gap:8px; align-items:center; background:#fff5f5; border:1px solid #fed7d7; border-radius:16px; padding:4px 8px 4px 12px; font-size:12px; color:#9b2c2c; }
</style>
</head>
<body>
<div class="wrap">
  <h1>OmniBox 海报横竖设置</h1>
  <p class="sub">多源管理：设置各站点海报比例、上传本地 PY 脚本置顶注入、删除/恢复原始 JSON 站点，保存后立即生效</p>

  <div class="card">
    <div class="tabs" id="tabs"></div>
    <div class="toolbar" style="margin-top:12px">
      <button id="addBtn">+ 新增源</button>
      <span class="status" id="status"></span>
    </div>
    <div id="addForm">
      <label>源名称 <input type="text" id="newName" placeholder="例如：我的MV源"></label>
      <label>订阅地址 <input type="text" id="newUrl" placeholder="OmniBox 订阅链接"></label>
      <button class="primary" id="addConfirm">添加</button>
      <button id="addCancel">取消</button>
    </div>
  </div>

  <div class="card" id="detail" style="display:none">
    <div class="toolbar">
      <label>源名称 <input type="text" id="srcName"></label>
      <label>订阅地址 <input type="text" id="srcUrl" placeholder="OmniBox 订阅链接"></label>
      <label>默认比例
        <select id="defaultRatio">
          <option value="0.75">竖版 3:4</option>
          <option value="1">正方 1:1</option>
          <option value="1.33">横版 4:3</option>
          <option value="1.597">宽屏 16:10</option>
          <option value="1.78">宽屏 16:9</option>
          <option value="custom">自定义…</option>
        </select>
      </label>
      <input type="number" id="defaultCustom" class="custom-input" step="0.001" style="display:none" placeholder="比例值">
    </div>
    <p class="note" id="subUrlLine"></p>

    <div class="py-box">
      <div class="py-head">
        <strong>本地 PY 脚本注入（置顶）</strong>
        <span class="muted">上传到当前源并托管，自动生成 type:3 站点插入 sites[0]</span>
      </div>
      <div class="py-form">
        <input type="file" id="pyFile" accept=".py">
        <label>站点名称 <input type="text" id="pyName" placeholder="留空取文件名"></label>
        <label>站点 KEY <input type="text" id="pyKey" placeholder="留空自动生成"></label>
        <button class="primary" id="pyUploadBtn">上传并置顶</button>
        <button class="danger" id="pyRemoveBtn" style="display:none">移除 PY 站点</button>
      </div>
      <div class="py-current" id="pyCurrent"></div>
    </div>

    <table style="margin-top:14px">
      <thead>
        <tr><th style="width:21%">站点</th><th style="width:18%">KEY</th><th style="width:29%">海报比例</th><th style="width:11%">当前来源</th><th style="width:11%">排序</th><th style="width:10%">操作</th></tr>
      </thead>
      <tbody id="rows"></tbody>
    </table>
    <div class="actions">
      <button class="bulk" data-bulk="1.33">全部横版 4:3</button>
      <button class="bulk" data-bulk="0.75">全部竖版 3:4</button>
      <button class="bulk" data-bulk="follow">全部跟随默认</button>
      <button class="bulk" id="resetOrderBtn">恢复默认排序</button>
      <button class="primary" id="saveBtn" style="margin-left:auto">保存设置</button>
      <button class="danger" id="deleteBtn">删除此源</button>
    </div>
    <div class="deleted-box" id="deletedBox" style="display:none">
      <div class="deleted-head">
        <span id="deletedTitle"></span>
        <button class="bulk mini" id="restoreAllBtn">全部恢复</button>
      </div>
      <div class="deleted-list" id="deletedList"></div>
    </div>
    <p class="note">
      来源：<span class="tag key">单独设置</span> 该站点已单独指定 ·
      <span class="tag name">名称规则</span> 由 config.json 的 ratioByName 匹配 ·
      <span class="tag py">PY 注入</span> 由本地脚本置顶注入 ·
      <span class="tag">默认</span> 使用默认比例。“跟随默认/规则”表示移除该站点的单独设置。
    </p>
  </div>
</div>

<script>
(function () {
  var PRESETS = [
    { v: '0.75', t: '竖版 3:4' }, { v: '1', t: '正方 1:1' },
    { v: '1.33', t: '横版 4:3' }, { v: '1.597', t: '宽屏 16:10' }, { v: '1.78', t: '宽屏 16:9' }
  ];
  var SOURCE_LABEL = { key: '单独设置', name: '名称规则', style: '原有style', default: '默认' };
  var $ = function (id) { return document.getElementById(id); };
  var sources = [];
  var activeId = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function status(msg, isErr) {
    var el = $('status'); el.textContent = msg; el.className = 'status' + (isErr ? ' err' : '');
  }
  function matchPreset(ratio) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (Math.abs(parseFloat(PRESETS[i].v) - ratio) < 0.0001) return PRESETS[i].v;
    }
    return null;
  }
  function activeSource() { return sources.find(function (s) { return s.id === activeId; }); }

  function renderTabs() {
    var box = $('tabs'); box.innerHTML = '';
    sources.forEach(function (s) {
      var el = document.createElement('div');
      el.className = 'tab' + (s.id === activeId ? ' active' : '');
      el.textContent = s.name;
      (function (id) { el.addEventListener('click', function () { selectSource(id); }); })(s.id);
      box.appendChild(el);
    });
  }

  function makeRatioSelect(site) {
    var td = document.createElement('td');
    if (!site.key) { td.textContent = '（无 key，请用名称规则）'; td.className = 'muted'; return td; }
    var sel = document.createElement('select'); sel.className = 'ratio-select';
    sel.dataset.key = site.key;
    var follow = document.createElement('option'); follow.value = 'follow'; follow.textContent = '跟随默认/规则'; sel.appendChild(follow);
    PRESETS.forEach(function (p) {
      var o = document.createElement('option'); o.value = p.v; o.textContent = p.t; sel.appendChild(o);
    });
    var custom = document.createElement('option'); custom.value = 'custom'; custom.textContent = '自定义…'; sel.appendChild(custom);
    var preset = matchPreset(site.ratio);
    sel.value = site.source === 'key' ? (preset || 'custom') : 'follow';
    var input = document.createElement('input');
    input.type = 'number'; input.step = '0.001'; input.className = 'custom-input';
    input.value = site.ratio; input.style.display = sel.value === 'custom' ? 'inline-block' : 'none';
    sel.addEventListener('change', function () { input.style.display = sel.value === 'custom' ? 'inline-block' : 'none'; });
    td.appendChild(sel); td.appendChild(input);
    return td;
  }

  function renderPy(py) {
    var cur = $('pyCurrent');
    if (!py) {
      cur.style.display = 'none';
      $('pyRemoveBtn').style.display = 'none';
      return;
    }
    cur.style.display = 'block';
    $('pyRemoveBtn').style.display = 'inline-block';
    cur.innerHTML = '当前 PY 站点：<strong>' + esc(py.name || py.fileName) + '</strong> · KEY <code>' +
      esc(py.key) + '</code> · 脚本 <a href="' + esc(py.url) + '" target="_blank">' + esc(py.fileName) + '</a>';
  }

  function renderDeleted(keys) {
    var box = $('deletedBox');
    if (!keys || !keys.length) { box.style.display = 'none'; return; }
    box.style.display = 'block';
    $('deletedTitle').textContent = '已删除站点（' + keys.length + '，可恢复）：';
    var list = $('deletedList'); list.innerHTML = '';
    keys.forEach(function (k) {
      var chip = document.createElement('span'); chip.className = 'deleted-chip';
      var label = document.createElement('span'); label.textContent = k; chip.appendChild(label);
      var btn = document.createElement('button'); btn.className = 'mini'; btn.textContent = '恢复';
      (function (id) { btn.addEventListener('click', function () { changeSiteDeleted(id, false); }); })(k);
      chip.appendChild(btn); list.appendChild(chip);
    });
  }

  function renderSites(data) {
    var tbody = $('rows'); tbody.innerHTML = '';
    $('srcName').value = data.name || '';
    $('srcUrl').value = data.originUrl || '';
    var dp = matchPreset(data.defaultRatio);
    $('defaultRatio').value = dp || 'custom';
    $('defaultCustom').style.display = dp ? 'none' : 'inline-block';
    if (!dp) $('defaultCustom').value = data.defaultRatio;
    $('subUrlLine').innerHTML = '此源订阅地址：<span class="suburl">' + esc(location.protocol + '//' + location.host + '/s/' + data.id) + '</span>';
    renderPy(data.pySite);
    renderDeleted(data.deletedKeys);
    data.sites.forEach(function (site, idx) {
      var tr = document.createElement('tr');
      tr.dataset.siteId = site.id;
      var tdName = document.createElement('td'); tdName.textContent = site.name || '(未命名)'; tr.appendChild(tdName);
      var tdKey = document.createElement('td'); tdKey.textContent = site.key || '-'; tdKey.className = 'muted'; tr.appendChild(tdKey);
      tr.appendChild(makeRatioSelect(site));
      var tdSrc = document.createElement('td');
      var tag = document.createElement('span');
      tag.className = 'tag' + (site.isPy ? ' py' : site.source === 'key' ? ' key' : site.source === 'name' ? ' name' : '');
      tag.textContent = site.isPy ? 'PY 注入' : (SOURCE_LABEL[site.source] || site.source);
      tdSrc.appendChild(tag); tr.appendChild(tdSrc);
      var tdOrder = document.createElement('td');
      var up = document.createElement('button'); up.className = 'move-btn'; up.textContent = '↑'; up.title = '上移';
      up.disabled = idx === 0;
      up.addEventListener('click', function () { moveSite(idx, -1); });
      var down = document.createElement('button'); down.className = 'move-btn'; down.textContent = '↓'; down.title = '下移';
      down.disabled = idx === data.sites.length - 1;
      down.addEventListener('click', function () { moveSite(idx, 1); });
      tdOrder.appendChild(up); tdOrder.appendChild(down); tr.appendChild(tdOrder);
      var tdOp = document.createElement('td');
      var btn = document.createElement('button'); btn.className = 'danger mini';
      if (site.isPy) {
        btn.textContent = '移除';
        btn.addEventListener('click', removePy);
      } else {
        btn.textContent = '删除';
        (function (id) { btn.addEventListener('click', function () { changeSiteDeleted(id, true); }); })(site.id);
      }
      tdOp.appendChild(btn); tr.appendChild(tdOp);
      tbody.appendChild(tr);
    });
    $('detail').style.display = '';
    status('已加载 ' + data.sites.length + ' 个站点');
  }

  async function loadSources() {
    try {
      var r = await fetch('/api/sources');
      var data = await r.json();
      if (!r.ok || data.error) throw new Error(data.error || ('HTTP ' + r.status));
      sources = data.sources;
      if (!activeId || !sources.some(function (s) { return s.id === activeId; })) {
        activeId = sources.length ? sources[0].id : null;
      }
      renderTabs();
      if (activeId) await selectSource(activeId);
      else { $('detail').style.display = 'none'; status('还没有源，点“新增源”开始'); }
    } catch (e) { status('加载失败：' + e.message, true); }
  }

  async function selectSource(id) {
    activeId = id; renderTabs(); status('加载站点中…');
    try {
      var r = await fetch('/api/sites?source=' + encodeURIComponent(id));
      var data = await r.json();
      if (!r.ok || data.error) throw new Error(data.error || ('HTTP ' + r.status));
      renderSites(data);
    } catch (e) { status('加载站点失败：' + e.message, true); }
  }

  function collect() {
    var map = {};
    document.querySelectorAll('.ratio-select').forEach(function (sel) {
      var k = sel.dataset.key;
      if (!k || sel.value === 'follow') return;
      var v = sel.value === 'custom' ? parseFloat(sel.nextElementSibling.value) : parseFloat(sel.value);
      if (!isNaN(v)) map[k] = v;
    });
    return map;
  }

  async function save() {
    var src = activeSource(); if (!src) return;
    var dv = $('defaultRatio').value;
    var defaultRatio = dv === 'custom' ? parseFloat($('defaultCustom').value) : parseFloat(dv);
    if (isNaN(defaultRatio)) { status('默认比例不是有效数字', true); return; }
    var payload = {
      id: src.id,
      name: $('srcName').value.trim() || src.name,
      originUrl: $('srcUrl').value.trim(),
      defaultRatio: defaultRatio,
      ratioByKey: collect()
    };
    status('保存中…');
    try {
      var r = await fetch('/api/sources', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      sources = res.sources; renderTabs();
      status('保存成功，已立即生效（' + Object.keys(payload.ratioByKey).length + ' 个站点单独设置）');
    } catch (e) { status('保存失败：' + e.message, true); }
  }

  async function addSource() {
    var name = $('newName').value.trim();
    var url = $('newUrl').value.trim();
    if (!name) { status('请填源名称', true); return; }
    status('添加中…');
    try {
      var r = await fetch('/api/sources', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, originUrl: url, defaultRatio: 1.33, ratioByKey: {} })
      });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      sources = res.sources;
      $('newName').value = ''; $('newUrl').value = '';
      $('addForm').style.display = 'none';
      activeId = res.id; renderTabs(); await selectSource(res.id);
      status('已添加源：' + name);
    } catch (e) { status('添加失败：' + e.message, true); }
  }

  async function deleteSource() {
    var src = activeSource(); if (!src) return;
    if (!confirm('确定删除源「' + src.name + '」？此操作不可撤销。')) return;
    try {
      var r = await fetch('/api/sources?source=' + encodeURIComponent(src.id), { method: 'DELETE' });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      sources = res.sources; activeId = sources.length ? sources[0].id : null;
      renderTabs();
      if (activeId) await selectSource(activeId); else $('detail').style.display = 'none';
      status('已删除源');
    } catch (e) { status('删除失败：' + e.message, true); }
  }

  async function uploadPy() {
    var file = $('pyFile').files[0];
    if (!file) { status('请先选择本地 .py 文件', true); return; }
    if (!/\.py$/i.test(file.name)) { status('仅支持 .py 脚本文件', true); return; }
    var headers = { 'X-File-Name': encodeURIComponent(file.name) };
    var name = $('pyName').value.trim();
    var key = $('pyKey').value.trim();
    if (name) headers['X-Site-Name'] = encodeURIComponent(name);
    if (key) headers['X-Site-Key'] = encodeURIComponent(key);
    status('上传 PY 脚本中…');
    try {
      var r = await fetch('/api/scripts?source=' + encodeURIComponent(activeId), {
        method: 'PUT', headers: headers, body: file
      });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      $('pyFile').value = '';
      await selectSource(activeId);
      status('PY 脚本已注入并置顶：' + res.pySite.name);
    } catch (e) { status('上传失败：' + e.message, true); }
  }

  async function removePy() {
    if (!confirm('确定移除当前 PY 站点及脚本文件？')) return;
    try {
      var r = await fetch('/api/scripts?source=' + encodeURIComponent(activeId), { method: 'DELETE' });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      await selectSource(activeId);
      status('已移除 PY 站点');
    } catch (e) { status('移除失败：' + e.message, true); }
  }

  async function saveOrder(order) {
    var r = await fetch('/api/sites/order?source=' + encodeURIComponent(activeId), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order: order })
    });
    var res = await r.json();
    if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
  }

  async function moveSite(idx, delta) {
    var ids = Array.prototype.map.call(document.querySelectorAll('#rows tr'), function (tr) { return tr.dataset.siteId; });
    var target = idx + delta;
    if (target < 0 || target >= ids.length) return;
    var tmp = ids[idx]; ids[idx] = ids[target]; ids[target] = tmp;
    status('调整排序中…');
    try {
      await saveOrder(ids);
      await selectSource(activeId);
      status('排序已保存并生效');
    } catch (e) { status('排序失败：' + e.message, true); }
  }

  async function resetOrder() {
    try {
      var r = await fetch('/api/sites/order?source=' + encodeURIComponent(activeId), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset: true })
      });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      await selectSource(activeId);
      status('已恢复默认排序');
    } catch (e) { status('恢复排序失败：' + e.message, true); }
  }

  async function changeSiteDeleted(siteId, deleted) {
    if (deleted && !confirm('确定从订阅中删除站点「' + siteId + '」？可随时恢复。')) return;
    status(deleted ? '删除中…' : '恢复中…');
    try {
      var r = await fetch('/api/sites?source=' + encodeURIComponent(activeId), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteId: siteId, deleted: deleted })
      });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      await selectSource(activeId);
      status(deleted ? '已删除站点' : '已恢复站点');
    } catch (e) { status('操作失败：' + e.message, true); }
  }

  async function restoreAllSites() {
    try {
      var r = await fetch('/api/sites?source=' + encodeURIComponent(activeId), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreAll: true })
      });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      await selectSource(activeId);
      status('已恢复全部站点');
    } catch (e) { status('恢复失败：' + e.message, true); }
  }

  $('defaultRatio').addEventListener('change', function () {
    $('defaultCustom').style.display = this.value === 'custom' ? 'inline-block' : 'none';
  });
  $('saveBtn').addEventListener('click', save);
  $('addBtn').addEventListener('click', function () { $('addForm').style.display = 'block'; });
  $('addCancel').addEventListener('click', function () { $('addForm').style.display = 'none'; });
  $('addConfirm').addEventListener('click', addSource);
  $('deleteBtn').addEventListener('click', deleteSource);
  $('pyUploadBtn').addEventListener('click', uploadPy);
  $('pyRemoveBtn').addEventListener('click', removePy);
  $('restoreAllBtn').addEventListener('click', restoreAllSites);
  $('resetOrderBtn').addEventListener('click', resetOrder);
  document.querySelectorAll('.bulk[data-bulk]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var v = this.getAttribute('data-bulk');
      document.querySelectorAll('.ratio-select').forEach(function (sel) {
        if (v === 'follow') sel.value = 'follow';
        else {
          var p = matchPreset(parseFloat(v)); sel.value = p || 'custom';
          if (!p) sel.nextElementSibling.value = v;
        }
        sel.dispatchEvent(new Event('change'));
      });
    });
  });

  loadSources();
})();
</script>
</body>
</html>`;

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

    // 新增 / 更新源（保留 deletedKeys / pySite / siteOrder）
    if (pathname === '/api/sources' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req));
        if (!body.name || !String(body.name).trim()) return sendJson(res, 400, { ok: false, error: '源名称不能为空' });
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
        else cfg.sources.push({ ...src, deletedKeys: [], pySite: null, siteOrder: [] });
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

    // 上传本地 py 脚本，插入该源的 sites[0]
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
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, buf);
        if (src.pySite && src.pySite.fileName && src.pySite.fileName !== fileName) {
          removeScriptFile(src.id, src.pySite.fileName);
          const oldPyId = 'key:' + src.pySite.key;
          src.siteOrder = (src.siteOrder || []).filter(id => id !== oldPyId);
        }
        const customName = safeDecode(req.headers['x-site-name'] || '').trim();
        const customKey = safeDecode(req.headers['x-site-key'] || '').trim();
        src.pySite = {
          sourceId: src.id,
          fileName,
          name: customName || stem,
          key: customKey || ('py_' + stem),
          searchable: 1,
          quickSearch: 1,
          filterable: 1,
        };
        // 新注入的 PY 站点默认置顶
        const pyId = 'key:' + src.pySite.key;
        src.siteOrder = [pyId, ...(src.siteOrder || []).filter(id => id !== pyId)];
        saveConfig(cfg);
        return sendJson(res, 200, { ok: true, pySite: publicPySite(src.pySite, base) });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '保存脚本失败：' + e.message });
      }
    }

    // 移除该源的 py 站点及脚本文件
    if (pathname === '/api/scripts' && req.method === 'DELETE') {
      const src = findSource(cfg, url.searchParams.get('source'));
      if (!src) return sendJson(res, 400, { ok: false, error: '未找到指定源' });
      if (src.pySite) {
        removeScriptFile(src.id, src.pySite.fileName);
        const pyId = 'key:' + src.pySite.key;
        src.siteOrder = (src.siteOrder || []).filter(id => id !== pyId);
      }
      src.pySite = null;
      saveConfig(cfg);
      return sendJson(res, 200, { ok: true });
    }

    // 某源的站点 + 比例（与订阅输出一致，含置顶 PY 站点、排除已删除站点）
    if (pathname === '/api/sites' && req.method === 'GET') {
      const src = getSource(cfg, url.searchParams.get('source'));
      if (!src) return sendJson(res, 400, { error: '没有配置任何源' });
      if (!src.originUrl) return sendJson(res, 400, { error: '该源未配置订阅地址' });
      try {
        const data = await fetchSubscription(src.originUrl, req, cfg);
        const sites = applySiteChanges(data, src, base);
        return sendJson(res, 200, {
          id: src.id, name: src.name, originUrl: src.originUrl, defaultRatio: src.defaultRatio,
          sites: sites.map(s => siteView(s, src, !!(src.pySite && s.api === pySiteApi(src.pySite, base)))),
          deletedKeys: src.deletedKeys,
          siteOrder: src.siteOrder,
          pySite: publicPySite(src.pySite, base),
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
