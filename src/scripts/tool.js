// HAR WebSocket Extractor. Everything runs locally: no network requests.
(function () {
  const $ = (id) => document.getElementById(id);
  const DICT = JSON.parse($('i18n-dict').textContent);
  const LANG = document.documentElement.lang;
  const t = (key, vars) => {
    let str = DICT[key] ?? key;
    if (vars) str = str.replace(/\{\{(\w+)\}\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
    return str;
  };

  const TYPE_RAW = '\u0000raw';   // frame whose data is not JSON
  const TYPE_NONE = '\u0000none'; // JSON frame without a value at the type field
  const TIMELINE_PAGE = 500;
  const HIGHLIGHT_LIMIT = 600000; // chars; above this, show plain text to keep the page responsive

  const TYPE_CANDIDATES = ['type', 'event', 'kind', 'op', 'action', 'method', 'object'];
  const TEXT_CANDIDATES = [
    'text', 'token', 'delta', 'content', 'message', 'chunk',
    'delta.text', 'delta.content', 'data.text', 'data.content', 'payload.text',
    'choices.0.delta.content', 'choices.0.text', 'message.content',
  ];

  const state = {
    fileName: '',
    connections: [],   // [{ url, frames: [...] }]
    frames: [],        // every frame of every connection
    conn: 'all',
    dir: 'receive',
    typePath: '',
    textPath: '',
    activeTypes: new Set(),
    view: 'timeline',
    textType: '',      // '' = every shown frame
    timelineLimit: TIMELINE_PAGE,
    openFrames: new Set(),
  };

  // ---------- parsing ----------

  function getPath(obj, path) {
    if (!path) return undefined;
    let cur = obj;
    for (const part of path.split('.')) {
      if (cur === null || typeof cur !== 'object') return undefined;
      cur = cur[part];
    }
    return cur;
  }

  function parseHar(text) {
    let har;
    try { har = JSON.parse(text); } catch (err) {
      throw new Error(t('error.parse', { message: err.message }));
    }
    const entries = har && har.log && Array.isArray(har.log.entries) ? har.log.entries : null;
    if (!entries) throw new Error(t('error.notHar'));

    const connections = [];
    const frames = [];
    for (const entry of entries) {
      const msgs = entry && entry._webSocketMessages;
      if (!Array.isArray(msgs) || msgs.length === 0) continue;
      const conn = { url: (entry.request && entry.request.url) || '?', frames: [] };
      const connIndex = connections.length;
      for (const m of msgs) {
        const data = typeof m.data === 'string' ? m.data : JSON.stringify(m.data);
        let json;
        let isJson = false;
        try { json = JSON.parse(data); isJson = true; } catch { /* not JSON */ }
        const frame = {
          id: frames.length,
          conn: connIndex,
          dir: m.type,          // "send" | "receive" | "error"
          time: typeof m.time === 'number' ? m.time : null,
          opcode: m.opcode,
          data,
          json,
          isJson,
          size: new Blob([data]).size,
        };
        conn.frames.push(frame);
        frames.push(frame);
      }
      connections.push(conn);
    }
    if (frames.length === 0) throw new Error(t('error.noFrames'));
    return { connections, frames };
  }

  // Pick the candidate path that holds a string in the most JSON frames.
  function detectPath(frames, candidates, minShare) {
    const json = frames.filter((f) => f.isJson && f.json && typeof f.json === 'object');
    if (json.length === 0) return '';
    let best = '';
    let bestHits = 0;
    for (const path of candidates) {
      let hits = 0;
      for (const f of json) if (typeof getPath(f.json, path) === 'string') hits++;
      if (hits > bestHits) { best = path; bestHits = hits; }
    }
    return bestHits / json.length >= minShare ? best : (bestHits > 0 ? best : '');
  }

  // ---------- derived data ----------

  function typeOf(frame) {
    if (!frame.isJson) return TYPE_RAW;
    const v = getPath(frame.json, state.typePath);
    if (v === undefined || v === null || typeof v === 'object') return TYPE_NONE;
    return String(v);
  }

  function typeLabel(type) {
    if (type === TYPE_RAW) return t('ws.type.raw');
    if (type === TYPE_NONE) return t('ws.type.none');
    return type;
  }

  function baseFrames() {
    const list = state.conn === 'all' ? state.frames : state.connections[state.conn].frames;
    if (state.dir === 'all') return list;
    if (state.dir === 'send') return list.filter((f) => f.dir === 'send');
    return list.filter((f) => f.dir !== 'send'); // received + protocol errors
  }

  function visibleFrames() {
    return baseFrames().filter((f) => state.activeTypes.has(typeOf(f)));
  }

  function textFrames(frames) {
    const pool = state.textType ? frames.filter((f) => typeOf(f) === state.textType) : frames;
    return pool.filter((f) => f.isJson && typeof getPath(f.json, state.textPath) === 'string');
  }

  function dirKey(f) { return f.dir === 'send' || f.dir === 'error' ? f.dir : 'receive'; }

  function payload(f) { return f.isJson ? f.json : f.data; }

  function outputText(frames) {
    if (state.view === 'text') {
      return textFrames(frames).map((f) => getPath(f.json, state.textPath)).join('');
    }
    if (state.view === 'raw') {
      return JSON.stringify(frames.map((f) => ({
        direction: f.dir,
        time: f.time,
        opcode: f.opcode,
        url: state.connections[f.conn].url,
        data: payload(f),
      })), null, 2);
    }
    return JSON.stringify(frames.map(payload), null, 2);
  }

  // ---------- formatting ----------

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  // Colors a JSON string. Matches tokens on the raw text and escapes each piece.
  const JSON_TOKEN = /"(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  function highlightJson(json) {
    let html = '';
    let last = 0;
    for (const m of json.matchAll(JSON_TOKEN)) {
      const tok = m[0];
      let cls = 'j-num';
      if (tok[0] === '"') cls = m[1] !== undefined ? 'j-key' : 'j-str';
      else if (tok === 'true' || tok === 'false') cls = 'j-bool';
      else if (tok === 'null') cls = 'j-null';
      html += escapeHtml(json.slice(last, m.index)) + `<span class="${cls}">${escapeHtml(tok)}</span>`;
      last = m.index + tok.length;
    }
    return html + escapeHtml(json.slice(last));
  }

  function preJson(json) {
    const pre = document.createElement('pre');
    if (json.length > HIGHLIGHT_LIMIT) pre.textContent = json;
    else pre.innerHTML = highlightJson(json);
    return pre;
  }

  // HAR frame times are in seconds; show offsets in ms / s.
  function fmtOffset(seconds) {
    if (seconds === null || !isFinite(seconds)) return '—';
    const ms = Math.round(seconds * 10000) / 10;
    if (Math.abs(ms) < 1000) return `${Math.abs(ms) < 10 && ms % 1 ? ms.toFixed(1) : Math.round(ms)} ms`;
    return `${(ms / 1000).toFixed(2)} s`;
  }

  function fmtSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function fmtNumber(n) {
    return n.toLocaleString(LANG);
  }

  // ---------- rendering ----------

  function renderConnections() {
    const sel = $('connSelect');
    $('connControl').hidden = state.connections.length < 2;
    sel.innerHTML = '';
    const all = new Option(t('ws.allConnections', { count: state.connections.length }), 'all');
    sel.appendChild(all);
    state.connections.forEach((c, i) => {
      sel.appendChild(new Option(`${i + 1}. ${c.url} (${c.frames.length})`, String(i)));
    });
    sel.value = String(state.conn);
  }

  function renderDirection() {
    $('dirSwitch').querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.dir === state.dir));
    });
  }

  function typeCounts() {
    const counts = new Map();
    for (const f of baseFrames()) {
      const type = typeOf(f);
      counts.set(type, (counts.get(type) || 0) + 1);
    }
    return counts;
  }

  // Rebuild the type set from scratch (new file or new type field): everything selected.
  function resetTypes() {
    state.activeTypes = new Set(state.frames.map(typeOf));
    state.textType = guessTextType();
  }

  function renderChips() {
    const box = $('typeChips');
    box.innerHTML = '';
    const counts = [...typeCounts().entries()].sort((a, b) => b[1] - a[1]);
    for (const [type, count] of counts) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.setAttribute('aria-pressed', String(state.activeTypes.has(type)));
      const label = document.createElement('span');
      label.textContent = typeLabel(type);
      const num = document.createElement('span');
      num.className = 'count';
      num.textContent = fmtNumber(count);
      chip.append(label, num);
      chip.addEventListener('click', () => {
        if (state.activeTypes.has(type)) state.activeTypes.delete(type);
        else state.activeTypes.add(type);
        update();
      });
      box.appendChild(chip);
    }
  }

  // The type whose frames most often carry a string at the text field (e.g. "token").
  function guessTextType() {
    if (!state.textPath) return '';
    const hits = new Map();
    for (const f of state.frames) {
      if (f.dir === 'send' || !f.isJson) continue;
      if (typeof getPath(f.json, state.textPath) !== 'string') continue;
      const type = typeOf(f);
      hits.set(type, (hits.get(type) || 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [type, count] of hits) if (count > bestCount) { best = type; bestCount = count; }
    return hits.size > 1 ? best : '';
  }

  function renderTextOptions(frames) {
    const sel = $('textTypeSelect');
    sel.innerHTML = '';
    sel.appendChild(new Option(t('text.allTypes'), ''));
    const types = [...new Set(frames.map(typeOf))];
    if (state.textType && !types.includes(state.textType)) types.unshift(state.textType);
    for (const type of types) sel.appendChild(new Option(typeLabel(type), type));
    sel.value = state.textType;
  }

  function renderTabs() {
    $('tabs').querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.view === state.view));
    });
    $('textOptions').hidden = state.view !== 'text';
  }

  function emptyMessage(text) {
    const div = document.createElement('div');
    div.className = 'empty';
    div.textContent = text;
    return div;
  }

  function renderTimeline(frames, out) {
    const first = state.frames.find((f) => f.time !== null);
    const t0 = first ? first.time : null;
    const table = document.createElement('table');
    table.className = 'tl';
    table.innerHTML = `<thead><tr>
      <th class="num">${'#'}</th>
      <th class="time">${escapeHtml(t('timeline.time'))}</th>
      <th class="delta">${escapeHtml(t('timeline.delta'))}</th>
      <th>${escapeHtml(t('timeline.type'))}</th>
      <th>${escapeHtml(t('timeline.data'))}</th>
      <th class="size">${escapeHtml(t('timeline.size'))}</th>
    </tr></thead>`;
    const body = document.createElement('tbody');
    let prev = null;
    const shown = frames.slice(0, state.timelineLimit);
    for (const f of shown) {
      const tr = document.createElement('tr');
      tr.className = `row from-${dirKey(f)}`;
      const dirSymbol = f.dir === 'send' ? '↑' : f.dir === 'error' ? '!' : '↓';
      const dirLabel = f.dir === 'send' ? t('timeline.sent') : f.dir === 'error' ? t('timeline.error') : t('timeline.received');
      const offset = t0 !== null && f.time !== null ? f.time - t0 : null;
      const delta = prev && prev.time !== null && f.time !== null ? f.time - prev.time : null;
      prev = f;
      tr.innerHTML = `
        <td class="num">${f.id + 1}</td>
        <td class="time">${fmtOffset(offset)}</td>
        <td class="delta">${delta === null ? '' : '+' + fmtOffset(delta)}</td>
        <td><span class="dir dir-${dirKey(f)}" title="${escapeHtml(dirLabel)}" aria-label="${escapeHtml(dirLabel)}">${dirSymbol}</span><span class="type-tag">${escapeHtml(typeLabel(typeOf(f)))}</span></td>
        <td class="data"></td>
        <td class="size">${fmtSize(f.size)}</td>`;
      tr.querySelector('.data').textContent = f.data.length > 400 ? f.data.slice(0, 400) : f.data;
      tr.addEventListener('click', () => {
        if (state.openFrames.has(f.id)) state.openFrames.delete(f.id);
        else state.openFrames.add(f.id);
        toggleDetail(tr, f);
      });
      body.appendChild(tr);
      if (state.openFrames.has(f.id)) toggleDetail(tr, f, true);
    }
    table.appendChild(body);
    out.appendChild(table);

    if (frames.length > shown.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'show-more';
      more.textContent = t('timeline.showMore', { count: fmtNumber(Math.min(TIMELINE_PAGE, frames.length - shown.length)) });
      more.addEventListener('click', () => { state.timelineLimit += TIMELINE_PAGE; renderOutput(); });
      out.appendChild(more);
    }
  }

  function toggleDetail(tr, f, forceOpen) {
    const next = tr.nextElementSibling;
    if (!forceOpen && next && next.classList.contains('detail')) {
      next.remove();
      tr.classList.remove('is-open');
      return;
    }
    tr.classList.add('is-open');
    const detail = document.createElement('tr');
    detail.className = 'detail';
    const td = document.createElement('td');
    td.colSpan = 6;
    const inner = document.createElement('div');
    inner.className = 'detail-inner';
    const text = f.isJson ? JSON.stringify(f.json, null, 2) : f.data;
    inner.appendChild(f.isJson ? preJson(text) : Object.assign(document.createElement('pre'), { textContent: text }));
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn btn-small';
    copy.textContent = t('action.copyFrame');
    copy.addEventListener('click', (e) => { e.stopPropagation(); copyText(text); });
    inner.appendChild(copy);
    td.appendChild(inner);
    detail.appendChild(td);
    tr.after(detail);
  }

  function renderOutput() {
    const out = $('output');
    out.innerHTML = '';
    const frames = visibleFrames();
    const total = baseFrames().length;
    $('stats').textContent = t('ws.stats', { shown: fmtNumber(frames.length), total: fmtNumber(total) });
    $('copyBtn').disabled = $('downloadBtn').disabled = frames.length === 0;
    renderTabs();

    if (state.view === 'text') renderTextOptions(frames);

    if (frames.length === 0) {
      out.appendChild(emptyMessage(t('empty.filters')));
      return;
    }

    if (state.view === 'timeline') {
      renderTimeline(frames, out);
    } else if (state.view === 'text') {
      if (!state.textPath) { out.appendChild(emptyMessage(t('text.noPath'))); $('textSummary').textContent = ''; return; }
      const parts = textFrames(frames);
      const text = parts.map((f) => getPath(f.json, state.textPath)).join('');
      $('textSummary').textContent = t('text.summary', { count: fmtNumber(parts.length), chars: fmtNumber(text.length) });
      if (!parts.length) { out.appendChild(emptyMessage(t('text.empty', { path: state.textPath }))); return; }
      const pre = document.createElement('pre');
      pre.className = 'plain';
      pre.textContent = text;
      out.appendChild(pre);
    } else {
      out.appendChild(preJson(outputText(frames)));
    }
  }

  function update() {
    renderChips();
    renderOutput();
  }

  function renderAll() {
    if (!state.frames.length) return;
    $('fileName').textContent = state.fileName;
    renderConnections();
    renderDirection();
    $('typePath').value = state.typePath;
    $('textPath').value = state.textPath;
    update();
  }

  // ---------- loading ----------

  function showMessage(text, isError) {
    const el = $('loaderMessage');
    el.textContent = text;
    el.classList.toggle('is-error', !!isError);
    el.hidden = !text;
  }

  function load(text, fileName) {
    let parsed;
    try { parsed = parseHar(text); } catch (err) {
      showMessage(err.message, true);
      return false;
    }
    Object.assign(state, parsed, {
      fileName,
      conn: 'all',
      dir: 'receive',
      view: 'timeline',
      timelineLimit: TIMELINE_PAGE,
      openFrames: new Set(),
    });
    state.typePath = detectPath(state.frames, TYPE_CANDIDATES, 0.5);
    state.textPath = detectPath(state.frames.filter((f) => f.dir !== 'send'), TEXT_CANDIDATES, 0);
    resetTypes();
    showMessage('');
    $('pasteBox').hidden = true;
    $('pasteArea').value = '';
    $('intro').hidden = $('steps').hidden = true;
    $('workspace').hidden = false;
    renderAll();
    window.scrollTo({ top: 0 });
    return true;
  }

  async function loadFile(file) {
    if (!file) return;
    showMessage(t('drop.loading', { name: file.name }));
    try { load(await file.text(), file.name); } catch (err) { showMessage(err.message, true); }
  }

  function reset() {
    state.frames = [];
    state.connections = [];
    $('workspace').hidden = true;
    $('intro').hidden = $('steps').hidden = false;
    $('fileInput').value = '';
    showMessage('');
  }

  // ---------- clipboard / download ----------

  let toastTimer;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(t('action.copied'));
  }

  function download() {
    const isText = state.view === 'text';
    const blob = new Blob([outputText(visibleFrames())], { type: isText ? 'text/plain' : 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ws-frames${isText ? '.txt' : state.view === 'raw' ? '-raw.json' : '.json'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- sample ----------

  function sampleHar() {
    const t0 = 1765100000.0;
    const words = ['A WebSocket', ' stream', ' arrives', ' one', ' token', ' at a', ' time', '. This', ' tool', ' joins', ' them', ' back', ' together', '.'];
    const msgs = [
      ['send', 0, { type: 'auth', token: 'redacted' }],
      ['receive', 0.041, { type: 'auth_ok', session: 'demo-42' }],
      ['send', 0.052, { type: 'user_message', text: 'Explain this tool in one sentence.' }],
      ['receive', 0.31, { type: 'status', text: 'Thinking…' }],
      ['receive', 0.84, { type: 'tool_call', text: 'search', metadata: { tool: 'search', query: 'har websocket' } }],
      ['receive', 1.27, { type: 'tool_result', text: 'search', metadata: { results: 3 } }],
    ];
    let time = 1.4;
    for (const w of words) { msgs.push(['receive', time, { type: 'token', text: w }]); time += 0.035 + (w.length % 3) * 0.012; }
    msgs.push(['receive', time + 0.02, { type: 'done', usage: { input_tokens: 812, output_tokens: words.length } }]);
    return JSON.stringify({
      log: {
        version: '1.2',
        entries: [{
          _resourceType: 'websocket',
          request: { method: 'GET', url: 'wss://example.com/agent/stream' },
          _webSocketMessages: msgs.map(([type, dt, data]) => ({ type, time: t0 + dt, opcode: 1, data: JSON.stringify(data) })),
        }],
      },
    });
  }

  // ---------- events ----------

  $('fileInput').addEventListener('change', (e) => loadFile(e.target.files[0]));
  $('sampleBtn').addEventListener('click', () => load(sampleHar(), 'sample.har'));
  $('resetBtn').addEventListener('click', reset);

  $('pasteBtn').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim().startsWith('{') && load(text, 'clipboard.har')) return;
    } catch { /* permission denied: fall back to the textarea */ }
    $('pasteBox').hidden = false;
    $('pasteArea').focus();
  });
  $('parsePasteBtn').addEventListener('click', () => load($('pasteArea').value, 'pasted.har'));
  $('cancelPasteBtn').addEventListener('click', () => { $('pasteBox').hidden = true; $('pasteArea').value = ''; showMessage(''); });
  $('pasteArea').addEventListener('paste', () => {
    setTimeout(() => { const v = $('pasteArea').value; if (v.trim().startsWith('{')) load(v, 'pasted.har'); }, 0);
  });

  // Drag and drop anywhere on the page.
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    $('dragOverlay').hidden = false;
    $('dropzone').classList.add('is-over');
  });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) { $('dragOverlay').hidden = true; $('dropzone').classList.remove('is-over'); }
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $('dragOverlay').hidden = true;
    $('dropzone').classList.remove('is-over');
    loadFile(e.dataTransfer.files[0]);
  });

  $('connSelect').addEventListener('change', (e) => {
    state.conn = e.target.value === 'all' ? 'all' : Number(e.target.value);
    state.timelineLimit = TIMELINE_PAGE;
    update();
  });
  $('dirSwitch').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-dir]');
    if (!btn) return;
    state.dir = btn.dataset.dir;
    state.timelineLimit = TIMELINE_PAGE;
    renderDirection();
    update();
  });
  $('typePath').addEventListener('input', (e) => { state.typePath = e.target.value.trim(); resetTypes(); update(); });
  $('textPath').addEventListener('input', (e) => { state.textPath = e.target.value.trim(); state.textType = guessTextType(); update(); });
  $('typesAll').addEventListener('click', () => { typeCounts().forEach((_, type) => state.activeTypes.add(type)); update(); });
  $('typesNone').addEventListener('click', () => { typeCounts().forEach((_, type) => state.activeTypes.delete(type)); update(); });
  $('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-view]');
    if (!btn) return;
    state.view = btn.dataset.view;
    renderOutput();
  });
  $('textTypeSelect').addEventListener('change', (e) => { state.textType = e.target.value; renderOutput(); });
  $('copyBtn').addEventListener('click', () => copyText(outputText(visibleFrames())));
  $('downloadBtn').addEventListener('click', download);

  // Language menu: close on outside click or Escape.
  const langMenu = $('langMenu');
  document.addEventListener('click', (e) => { if (langMenu.open && !langMenu.contains(e.target)) langMenu.open = false; });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && langMenu.open) { langMenu.open = false; langMenu.querySelector('summary').focus(); }
  });
})();
