/**
 * OmniBox 订阅「横版 / 竖版海报」注入服务（NAS Docker 版，多源管理 + Web 设置界面）
 *
 * - 多源：配置里 sources 数组，每条源有独立 originUrl / 横竖设置
 * - 订阅：GET /s/{源ID} 按源注入 style；不带 ID 时用第一条源
 * - Web：GET /admin 管理界面，可增删改源、为每条源的每个站点设置横竖
 * - 每次请求实时读 config.json，界面保存后立即生效，无需重启容器
 *
 * 路由：
 *   GET    /admin              管理界面
 *   GET    /api/sources        源列表（元数据）
 *   GET    /api/sites?source=ID 某源的站点 + 比例
 *   POST   /api/sources        新增/更新源（带 id 更新，不带 id 新增）
 *   DELETE /api/sources?source=ID 删除源
 *   GET    /s/{ID} 或 /?source=ID 订阅注入
 *   GET    /?debug=1&source=ID  调试
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = process.env.CONFIG_PATH || path.join(__dirname, 'config.json');
const PORT = Number(process.env.PORT || 3000);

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
  });
  if (!cfg.styleType) cfg.styleType = 'rect';
  return cfg;
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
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

function allSites(data) {
  if (Array.isArray(data.sites)) return data.sites;
  if (Array.isArray(data)) return data;
  const found = [];
  const walk = node => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      if (typeof node.api === 'string') found.push(node);
      Object.values(node).forEach(walk);
    }
  };
  walk(data);
  return found;
}

function injectStyle(data, src, styleType) {
  if (!data || typeof data !== 'object') return data;
  allSites(data).forEach(s => applyStyle(s, src, styleType));
  return data;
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

const ADMIN_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OmniBox 海报横竖设置</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif; background:#f5f6f8; color:#1f2733; }
  .wrap { max-width:1100px; margin:28px auto; padding:0 18px; }
  h1 { font-size:22px; margin:0 0 4px; }
  .sub { color:#7a8699; font-size:13px; margin:0 0 18px; }
  .card { background:#fff; border-radius:12px; padding:18px 20px; box-shadow:0 1px 4px rgba(0,0,0,.06); margin-bottom:16px; }
  .toolbar { display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
  label { font-size:14px; color:#4a5568; }
  select, input[type=text], input[type=number] { padding:7px 9px; border:1px solid #cbd5e0; border-radius:7px; font-size:14px; background:#fff; }
  input[type=text] { width:300px; }
  button { padding:8px 15px; border:0; border-radius:7px; font-size:14px; cursor:pointer; background:#edf2f7; color:#2d3748; }
  button:hover { filter:brightness(.96); }
  button.primary { background:#3182ce; color:#fff; }
  button.bulk { background:#ebf4ff; color:#2b6cb0; }
  button.danger { background:#fff5f5; color:#c53030; }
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
  .custom-input { width:80px; margin-left:6px; }
  .actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; align-items:center; }
  .note { font-size:12px; color:#a0aec0; line-height:1.7; margin-top:10px; }
  .suburl { font-family:monospace; background:#f7fafc; padding:3px 8px; border-radius:6px; color:#2b6cb0; }
  #addForm { display:none; margin-top:12px; padding-top:12px; border-top:1px dashed #e2e8f0; }
</style>
</head>
<body>
<div class="wrap">
  <h1>OmniBox 海报横竖设置</h1>
  <p class="sub">多源管理：为每条 JSON 源分别设置各站点的海报比例，保存后对所有客户端立即生效</p>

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
    <table style="margin-top:8px">
      <thead>
        <tr><th style="width:26%">站点</th><th style="width:22%">KEY</th><th style="width:38%">海报比例</th><th style="width:14%">当前来源</th></tr>
      </thead>
      <tbody id="rows"></tbody>
    </table>
    <div class="actions">
      <button class="bulk" data-bulk="1.33">全部横版 4:3</button>
      <button class="bulk" data-bulk="0.75">全部竖版 3:4</button>
      <button class="bulk" data-bulk="follow">全部跟随默认</button>
      <button class="primary" id="saveBtn" style="margin-left:auto">保存设置</button>
      <button class="danger" id="deleteBtn">删除此源</button>
    </div>
    <p class="note">
      来源：<span class="tag key">单独设置</span> 该站点已单独指定 ·
      <span class="tag name">名称规则</span> 由 config.json 的 ratioByName 匹配 ·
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

  function renderSites(data) {
    var tbody = $('rows'); tbody.innerHTML = '';
    $('srcName').value = data.name || '';
    $('srcUrl').value = data.originUrl || '';
    var dp = matchPreset(data.defaultRatio);
    $('defaultRatio').value = dp || 'custom';
    $('defaultCustom').style.display = dp ? 'none' : 'inline-block';
    if (!dp) $('defaultCustom').value = data.defaultRatio;
    $('subUrlLine').innerHTML = '此源订阅地址：<span class="suburl">' + location.protocol + '//' + location.host + '/s/' + data.id + '</span>';
    data.sites.forEach(function (site) {
      var tr = document.createElement('tr');
      var tdName = document.createElement('td'); tdName.textContent = site.name || '(未命名)'; tr.appendChild(tdName);
      var tdKey = document.createElement('td'); tdKey.textContent = site.key || '-'; tdKey.className = 'muted'; tr.appendChild(tdKey);
      tr.appendChild(makeRatioSelect(site));
      var tdSrc = document.createElement('td');
      var tag = document.createElement('span');
      tag.className = 'tag' + (site.source === 'key' ? ' key' : site.source === 'name' ? ' name' : '');
      tag.textContent = SOURCE_LABEL[site.source] || site.source;
      tdSrc.appendChild(tag); tr.appendChild(tdSrc);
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
      var k = sel.parentElement.previousElementSibling.textContent;
      if (!k || k === '-') return;
      if (sel.value === 'follow') return;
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

  $('defaultRatio').addEventListener('change', function () {
    $('defaultCustom').style.display = this.value === 'custom' ? 'inline-block' : 'none';
  });
  $('saveBtn').addEventListener('click', save);
  $('addBtn').addEventListener('click', function () { $('addForm').style.display = 'block'; });
  $('addCancel').addEventListener('click', function () { $('addForm').style.display = 'none'; });
  $('addConfirm').addEventListener('click', addSource);
  $('deleteBtn').addEventListener('click', deleteSource);
  document.querySelectorAll('.bulk').forEach(function (btn) {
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

  // 从 /s/{ID} 或 ?source= 取源 ID
  const sourceId = pathname.startsWith('/s/')
    ? decodeURIComponent(pathname.slice(3))
    : url.searchParams.get('source');

  // 管理界面
  if (pathname === '/admin') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(ADMIN_HTML);
  }

  // 源列表
  if (pathname === '/api/sources' && req.method === 'GET') {
    return sendJson(res, 200, { sources: cfg.sources.map(publicSource) });
  }

  // 新增 / 更新源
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
      else cfg.sources.push(src);
      saveConfig(cfg);
      return sendJson(res, 200, { ok: true, id, sources: cfg.sources.map(publicSource) });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: '保存失败：' + e.message });
    }
  }

  // 删除源
  if (pathname === '/api/sources' && req.method === 'DELETE') {
    const id = url.searchParams.get('source');
    cfg.sources = cfg.sources.filter(s => s.id !== id);
    saveConfig(cfg);
    return sendJson(res, 200, { ok: true, sources: cfg.sources.map(publicSource) });
  }

  // 某源的站点 + 比例
  if (pathname === '/api/sites' && req.method === 'GET') {
    const src = getSource(cfg, url.searchParams.get('source'));
    if (!src) return sendJson(res, 400, { error: '没有配置任何源' });
    if (!src.originUrl) return sendJson(res, 400, { error: '该源未配置订阅地址' });
    try {
      const data = await fetchSubscription(src.originUrl, req, cfg);
      const sites = allSites(data).map(s => ({ key: s.key, name: s.name, api: s.api, ...ratioInfo(s, src) }));
      return sendJson(res, 200, {
        id: src.id, name: src.name, originUrl: src.originUrl, defaultRatio: src.defaultRatio, sites,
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
    const sites = allSites(data);

    if (url.searchParams.get('debug') === '1') {
      return sendJson(res, 200, sites.map(s => ({ key: s.key, name: s.name, api: s.api, ...ratioInfo(s, src) })));
    }

    const out = injectStyle(data, src, cfg.styleType);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(out));
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('拉取原始订阅失败：' + e.message);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('OmniBox style proxy listening on http://0.0.0.0:' + PORT);
  console.log('Web 设置界面: http://<NAS_IP>:' + PORT + '/admin');
  console.log('订阅地址示例: http://<NAS_IP>:' + PORT + '/s/{源ID}');
});
