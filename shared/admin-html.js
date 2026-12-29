const ADMIN_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>JSON影视源WEB管理系统</title>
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
  .py-current { margin-top:10px; display:none; }
  .py-list { display:flex; flex-direction:column; gap:6px; }
  .py-item { display:flex; align-items:center; gap:10px; flex-wrap:wrap; font-size:13px; color:#276749; background:#fff; border:1px solid #c6f6d5; border-radius:8px; padding:6px 10px; }
  .py-item a { color:#2b6cb0; }
  .py-item .mini { margin-left:auto; }
  .deleted-box { margin-top:16px; padding-top:12px; border-top:1px dashed #e2e8f0; }
  .deleted-head { display:flex; gap:10px; align-items:center; margin-bottom:8px; font-size:13px; color:#718096; }
  .deleted-list { display:flex; gap:8px; flex-wrap:wrap; }
  .deleted-chip { display:inline-flex; gap:8px; align-items:center; background:#fff5f5; border:1px solid #fed7d7; border-radius:16px; padding:4px 8px 4px 12px; font-size:12px; color:#9b2c2c; }
</style>
</head>
<body>
<div class="wrap">
  <h1>JSON影视源WEB管理系统</h1>
  <p class="sub">多源管理：设置各站点海报比例与常规/滑动模式、上传本地 PY 脚本置顶注入、删除/恢复原始 JSON 站点，保存后立即生效</p>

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
        <strong>本地 PY 脚本注入（支持多个，置顶）</strong>
        <span class="muted">可多次上传不同 .py 脚本，每个生成独立 type:3 站点并置顶；同名上传为替换</span>
      </div>
      <div class="py-form">
        <input type="file" id="pyFile" accept=".py">
        <label>站点名称 <input type="text" id="pyName" placeholder="留空取文件名"></label>
        <label>站点 KEY <input type="text" id="pyKey" placeholder="留空自动生成"></label>
        <button class="primary" id="pyUploadBtn">上传并置顶</button>
      </div>
      <div class="py-current" id="pyCurrent"></div>
    </div>

    <table style="margin-top:14px">
      <thead>
        <tr><th style="width:19%">站点</th><th style="width:16%">KEY</th><th style="width:25%">海报比例</th><th style="width:10%">显示模式</th><th style="width:10%">当前来源</th><th style="width:10%">排序</th><th style="width:10%">操作</th></tr>
      </thead>
      <tbody id="rows"></tbody>
    </table>
    <div class="actions">
      <button class="bulk" data-bulk="1.33">全部横版 4:3</button>
      <button class="bulk" data-bulk="0.75">全部竖版 3:4</button>
      <button class="bulk" data-bulk="follow">全部跟随默认</button>
      <button class="bulk" id="allNormalBtn">全部常规</button>
      <button class="bulk" id="allSlideBtn">全部滑动</button>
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
      <span class="tag">默认</span> 使用默认比例。“跟随默认/规则”表示移除该站点的单独设置。<br>
      显示模式：<strong>常规</strong> 不改动源 JSON 中该站点；<strong>滑动</strong> 为该站点添加 <code>"slide": true</code> 字段。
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

  function makeModeSelect(site) {
    var td = document.createElement('td');
    var sel = document.createElement('select'); sel.className = 'mode-select';
    var normal = document.createElement('option'); normal.value = 'normal'; normal.textContent = '常规'; sel.appendChild(normal);
    var slide = document.createElement('option'); slide.value = 'slide'; slide.textContent = '滑动'; sel.appendChild(slide);
    sel.value = site.isSlide ? 'slide' : 'normal';
    sel.addEventListener('change', function () {
      changeSiteMode(site.id, sel.value === 'slide');
    });
    td.appendChild(sel);
    return td;
  }

  function renderPyList(list) {
    var box = $('pyCurrent');
    var items = Array.isArray(list) ? list : [];
    if (!items.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'block';
    var wrap = document.createElement('div'); wrap.className = 'py-list';
    items.forEach(function (py) {
      var row = document.createElement('div'); row.className = 'py-item';
      var info = document.createElement('span');
      info.innerHTML = 'PY 站点：<strong>' + esc(py.name || py.fileName) + '</strong> · KEY <code>' +
        esc(py.key) + '</code> · 脚本 <a href="' + esc(py.url) + '" target="_blank">' + esc(py.fileName) + '</a>';
      row.appendChild(info);
      var btn = document.createElement('button');
      btn.className = 'danger mini'; btn.textContent = '移除';
      (function (fn) { btn.addEventListener('click', function () { removePy(fn); }); })(py.fileName);
      row.appendChild(btn);
      wrap.appendChild(row);
    });
    box.innerHTML = '';
    box.appendChild(wrap);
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
    renderPyList(data.pySites);
    renderDeleted(data.deletedKeys);
    data.sites.forEach(function (site, idx) {
      var tr = document.createElement('tr');
      tr.dataset.siteId = site.id;
      var tdName = document.createElement('td'); tdName.textContent = site.name || '(未命名)'; tr.appendChild(tdName);
      var tdKey = document.createElement('td'); tdKey.textContent = site.key || '-'; tdKey.className = 'muted'; tr.appendChild(tdKey);
      tr.appendChild(makeRatioSelect(site));
      tr.appendChild(makeModeSelect(site));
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
        var pyItem = (data.pySites || []).find(function (p) { return p.url === site.api; });
        if (pyItem) {
          (function (fn) { btn.addEventListener('click', function () { removePy(fn); }); })(pyItem.fileName);
        } else {
          btn.disabled = true;
        }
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
    } catch (e) {
      // 兼容历史遗留的空地址源：仍显示详情与「删除此源」按钮，便于补地址或删除
      var src = activeSource();
      if (src) {
        $('detail').style.display = '';
        $('rows').innerHTML = '';
        $('srcName').value = src.name || '';
        $('srcUrl').value = src.originUrl || '';
        $('subUrlLine').innerHTML = '此源订阅地址：<span class="suburl">' + esc(location.protocol + '//' + location.host + '/s/' + src.id) + '</span>';
        renderPyList([]);
        renderDeleted([]);
      }
      status('加载站点失败：' + e.message + '（请补充订阅地址或删除此源）', true);
    }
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
    var url = $('srcUrl').value.trim();
    if (!url) { status('订阅地址不能为空', true); return; }
    var payload = {
      id: src.id,
      name: $('srcName').value.trim() || src.name,
      originUrl: url,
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
    if (!name || !url) { status('源名称和订阅地址都必须填写', true); return; }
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
      $('pyFile').value = ''; $('pyName').value = ''; $('pyKey').value = '';
      await selectSource(activeId);
      status('PY 脚本已注入并置顶：' + res.pySite.name);
    } catch (e) { status('上传失败：' + e.message, true); }
  }

  async function removePy(fileName) {
    if (!fileName) { status('未找到对应脚本文件', true); return; }
    if (!confirm('确定移除 PY 站点「' + fileName + '」及脚本文件？')) return;
    try {
      var r = await fetch('/api/scripts?source=' + encodeURIComponent(activeId) +
        '&file=' + encodeURIComponent(fileName), { method: 'DELETE' });
      var res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
      await selectSource(activeId);
      status('已移除 PY 脚本：' + fileName);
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

  async function saveSlideKeys(payload) {
    var r = await fetch('/api/sites/slide?source=' + encodeURIComponent(activeId), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    var res = await r.json();
    if (!r.ok || !res.ok) throw new Error(res.error || ('HTTP ' + r.status));
  }

  async function changeSiteMode(siteId, slide) {
    status('保存显示模式中…');
    try {
      await saveSlideKeys({ siteId: siteId, slide: slide });
      await selectSource(activeId);
      status(slide ? '已设为滑动模式（添加 "slide": true）' : '已设为常规模式（不添加 slide 字段）');
    } catch (e) { status('显示模式保存失败：' + e.message, true); }
  }

  async function setAllSlide(slide) {
    var ids = Array.prototype.map.call(document.querySelectorAll('#rows tr'), function (tr) { return tr.dataset.siteId; });
    status('批量设置显示模式中…');
    try {
      await saveSlideKeys({ slideKeys: slide ? ids : [] });
      await selectSource(activeId);
      status(slide ? '已全部设为滑动模式' : '已全部设为常规模式');
    } catch (e) { status('批量设置失败：' + e.message, true); }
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
  $('restoreAllBtn').addEventListener('click', restoreAllSites);
  $('resetOrderBtn').addEventListener('click', resetOrder);
  $('allNormalBtn').addEventListener('click', function () { setAllSlide(false); });
  $('allSlideBtn').addEventListener('click', function () { setAllSlide(true); });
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

module.exports = { ADMIN_HTML };
