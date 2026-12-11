// Shared by Aaryan's Kitchen and Anuja's Studio.
// The app is public; every recipe, photo, question and the pantry live in a PRIVATE repo,
// reached with a kitchen key (fine-grained GitHub token) saved on each phone.
const ROOT = new URL('.', document.currentScript.src).href;
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('kitchen.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('kitchen.' + k, JSON.stringify(v)); } catch (e) {} }
};
const today = () => new Date().toLocaleDateString('en-CA');
const addDays = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };
const daysTo = d => Math.round((new Date(d + 'T12:00') - new Date(today() + 'T12:00')) / 864e5);
const nice = d => new Date(d.length > 10 ? d : d + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function toast(msg, ms = 2600) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}
function sheet(html, mount) {
  closeSheet(); const s = document.createElement('div'); s.className = 'sheet'; s.id = 'sheet';
  s.innerHTML = `<div>${html}</div>`; s.onclick = e => { if (e.target === s || e.target.closest('[data-close]')) closeSheet(); };
  document.body.appendChild(s); mount && mount(s.firstChild); return s.firstChild;
}
function closeSheet() { const s = $('#sheet'); if (s) { s.querySelectorAll('video').forEach(v => v.pause()); s.remove(); } }
const waLink = t => 'https://wa.me/?text=' + encodeURIComponent(t);

/* ---------- GitHub (private data repo) ---------- */
const GH = {
  guess() {
    const h = location.hostname, gh = h.endsWith('.github.io');
    const site = gh ? (new URL(ROOT).pathname.split('/').filter(Boolean)[0] || '') : '';
    return { owner: gh ? h.split('.')[0] : '', repo: site ? site + '-data' : '', branch: 'main', token: '' };
  },
  cfg() { return Object.assign(GH.guess(), store.get('gh', {})); },
  connected() { const c = GH.cfg(); return !!(c.token && c.owner && c.repo); },
  url(path) { const c = GH.cfg(); return `https://api.github.com/repos/${c.owner}/${c.repo}${path}`; },
  async api(path, opt = {}) {
    const r = await fetch(GH.url(path), { method: opt.method || 'GET', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + GH.cfg().token, Accept: opt.accept || 'application/vnd.github+json' },
      body: opt.body ? JSON.stringify(opt.body) : undefined });
    if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(j.message || ('GitHub error ' + r.status)); e.status = r.status; throw e; }
    return opt.raw ? r : r.status === 204 ? null : r.json();
  },
  b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); },
  text(b64) { return new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0))); },
  async get(path) {
    try {
      const j = await GH.api(`/contents/${path}?ref=${GH.cfg().branch}`);
      if (j.content || !j.size) return { sha: j.sha, text: j.content ? GH.text(j.content) : '' };
      const r = await GH.api(`/contents/${path}?ref=${GH.cfg().branch}`, { accept: 'application/vnd.github.raw', raw: true });
      return { sha: j.sha, text: await r.text() };
    } catch (e) { if (e.status === 404) return { sha: null, text: null }; throw e; }
  },
  async blob(path) { const r = await GH.api(`/contents/${path}?ref=${GH.cfg().branch}`, { accept: 'application/vnd.github.raw', raw: true }); return r.blob(); },
  async put(path, data, message, sha) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
    return GH.api(`/contents/${path}`, { method: 'PUT', body: { message, content: GH.b64(bytes), branch: GH.cfg().branch, ...(sha ? { sha } : {}) } });
  },
  async del(path, message) {
    const f = await GH.get(path); if (!f.sha) return;
    return GH.api(`/contents/${path}`, { method: 'DELETE', body: { message, sha: f.sha, branch: GH.cfg().branch } });
  },
  // Read the latest copy, change it, write it back; retry if the other phone saved at the same moment.
  async updateJSON(path, change, message) {
    for (let i = 0; ; i++) {
      const f = await GH.get(path);
      const data = change(f.text ? JSON.parse(f.text) : null);
      try { await GH.put(path, JSON.stringify(data, null, 1) + '\n', message, f.sha); store.set('cache.' + path, data); return data; }
      catch (e) { if (i < 3 && (e.status === 409 || e.status === 422)) continue; throw e; }
    }
  },
  async verify(c) {
    const r = await fetch(`https://api.github.com/repos/${c.owner}/${c.repo}`, { headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (r.status === 401) throw new Error('That key was not accepted. Check you copied all of it.');
    if (r.status === 404) throw new Error(`Can’t see ${c.owner}/${c.repo} with this key. Is that repo selected on the token?`);
    const j = await r.json();
    if (!j.permissions || !j.permissions.push) throw new Error('This key can read but not write. Set Contents to “Read and write”.');
    return j;
  }
};
async function loadJSON(name, fallback) {
  if (!GH.connected()) return store.get('cache.' + name, fallback);
  try { const f = await GH.get(name); const d = f.text ? JSON.parse(f.text) : fallback; store.set('cache.' + name, d); return d; }
  catch (e) { return store.get('cache.' + name, fallback); }
}

/* ---------- Photos and videos (kept on the phone after first view) ---------- */
const mediaKey = p => ROOT + '__media/' + p;
const mediaURLs = {};
async function mediaURL(path) {
  if (mediaURLs[path]) return mediaURLs[path];
  let blob;
  try { const c = await caches.open('kitchen-media'); const hit = await c.match(mediaKey(path)); if (hit) blob = await hit.blob(); } catch (e) {}
  if (!blob) { blob = await GH.blob(path); try { const c = await caches.open('kitchen-media'); await c.put(mediaKey(path), new Response(blob, { headers: { 'Content-Type': blob.type } })); } catch (e) {} }
  return mediaURLs[path] = URL.createObjectURL(blob);
}
async function shrinkImage(file) {
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  } catch (e) { return file; }
}
const VIDEO_MB = 25;
async function uploadMedia(file, caption = '') {
  const video = file.type.startsWith('video/');
  if (video && file.size > VIDEO_MB * 1048576) throw new Error(`Video is over ${VIDEO_MB} MB. Record a shorter clip, or at 720p.`);
  const blob = video ? file : await shrinkImage(file);
  const ext = video ? ((file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4') : 'jpg';
  const path = `media/${today().replace(/-/g, '')}-${uid()}.${ext}`;
  await GH.put(path, await blob.arrayBuffer(), 'Add ' + (video ? 'video' : 'photo'));
  try { const c = await caches.open('kitchen-media'); await c.put(mediaKey(path), new Response(blob, { headers: { 'Content-Type': blob.type || file.type } })); } catch (e) {}
  return { path, type: video ? 'video' : 'image', caption };
}
function mediaStrip(list) {
  if (!list || !list.length) return '';
  return `<div class="media">${list.map((m, i) => `<button class="m" data-mi="${i}" data-path="${esc(m.path)}" data-type="${m.type}" aria-label="${esc(m.caption || (m.type === 'video' ? 'Video' : 'Photo'))}">
    ${m.type === 'video' ? '<span>▶</span>' : ''}${m.caption ? `<small>${esc(m.caption)}</small>` : ''}</button>`).join('')}</div>`;
}
function hydrateMedia(root) {
  root.querySelectorAll('.m[data-path]:not([data-ok])').forEach(b => {
    b.dataset.ok = 1;
    if (b.dataset.type === 'image') mediaURL(b.dataset.path).then(u => { const i = new Image(); i.src = u; i.alt = ''; b.prepend(i); }).catch(() => {});
    b.onclick = e => { e.stopPropagation(); openMedia(b.dataset.path, b.dataset.type, b.getAttribute('aria-label')); };
  });
}
function openMedia(path, type, caption) {
  const s = sheet(`<div class="row"><b class="grow">${esc(caption)}</b><button class="ghost" data-close>Close</button></div><div class="lb" style="margin-top:8px"><p class="muted">Loading…</p></div>`);
  mediaURL(path).then(u => { s.querySelector('.lb').innerHTML = type === 'video' ? `<video src="${u}" controls playsinline autoplay></video>` : `<img src="${u}" alt="">`; })
    .catch(() => s.querySelector('.lb').innerHTML = '<p class="no">Couldn’t load this. Check your internet.</p>');
}

/* ---------- Amounts and servings ---------- */
const UNITS = ['', 'pcs', 'g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'ladle', 'cloves', 'inch', 'pinch', 'packet'];
const CONV = { g: ['m', 1], kg: ['m', 1000], ml: ['v', 1], l: ['v', 1000], tsp: ['v', 5], tbsp: ['v', 15], cup: ['v', 240], pcs: ['c', 1], '': ['c', 1] };
function convert(n, from, to) {
  if (n == null) return null; if (from === to) return n;
  const a = CONV[from], b = CONV[to]; return a && b && a[0] === b[0] ? n * a[1] / b[1] : null;
}
const FR = [[0, ''], [.25, '¼'], [1 / 3, '⅓'], [.5, '½'], [2 / 3, '⅔'], [.75, '¾'], [1, '']];
function fmtNum(n, unit) {
  if (n == null || isNaN(n)) return '';
  if (['g', 'ml'].includes(unit)) return String(n >= 50 ? Math.round(n / 5) * 5 : Math.round(n));
  if (['kg', 'l'].includes(unit)) return String(Math.round(n * 100) / 100);
  let w = Math.floor(n), f = n - w, best = FR[0];
  FR.forEach(x => { if (Math.abs(f - x[0]) < Math.abs(f - best[0])) best = x; });
  if (best[0] === 1) { w++; best = FR[0]; }
  return (w || !best[1] ? String(w) : '') + best[1] || '0';
}
function fmtAmt(n, unit) {
  const s = fmtNum(n, unit); if (!s) return '';
  const u = unit === 'pcs' || !unit ? '' : unit === 'cup' && n > 1 ? 'cups' : unit === 'ladle' && n > 1 ? 'ladles' : unit === 'packet' && n > 1 ? 'packets' : unit;
  return s + (u ? ' ' + u : '');
}
const scaled = (g, k) => g.amt == null ? null : g.amt * k;

/* ---------- Recipe page (Aaryan's view; Anuja's preview) ---------- */
function stockFor(r, pantry) {
  const by = byName(pantry), out = [], low = [], check = [];
  (r.ingredients || []).filter(g => g.pantry !== false).forEach(g => { const i = by[g.name.toLowerCase()];
    if (!i || i.status === 'check') check.push(g.name); else if (i.status === 'out' && !g.optional) out.push(g.name); else if (i.status === 'low') low.push(g.name); });
  return { out, low, check };
}
const byName = p => { const m = {}; ((p && p.items) || []).forEach(i => m[i.name.toLowerCase()] = i); return m; };
function stepHTML(text, r, k) {
  const ing = {}; (r.ingredients || []).forEach(g => ing[g.name.toLowerCase()] = g);
  return esc(text).replace(/\{([^{}]+)\}/g, (m, n) => { const g = ing[n.trim().toLowerCase()]; if (!g) return esc(n);
    const a = fmtAmt(scaled(g, k), g.unit); return `<span class="q">${esc(g.name)}${a ? ` (${a})` : ''}</span>`; });
}
function renderRecipe(el, r, o) {
  // o: {pantry, servings, done:Set, onServ, onStep, onTimer, onAsk, onSpeak, preview}
  const k = (o.servings || r.servings || 1) / (r.servings || 1), by = byName(o.pantry);
  const ings = (r.ingredients || []).map(g => { const i = g.pantry === false ? null : by[g.name.toLowerCase()];
    return `<div class="ing"><span class="dot ${i ? 'd-' + i.status : ''}" title="${i ? i.status : ''}"></span><span class="amt">${esc(fmtAmt(scaled(g, k), g.unit)) || '·'}</span>
      <span class="grow">${esc(g.name)}${g.optional ? ' <span class="muted">(optional)</span>' : ''}${g.tip ? `<span class="sub muted" style="display:block;font-size:14px">${esc(g.tip)}</span>` : ''}</span></div>`; }).join('');
  const s = stockFor(r, o.pantry);
  el.innerHTML = `
    <div style="font-size:54px;line-height:1">${esc(r.emoji || '🍽️')}</div><h1>${esc(r.title)}</h1>
    ${r.note ? `<details class="note" ${o.preview ? 'open' : ''}><summary style="font-weight:800;cursor:pointer">💌 A note from Anuja</summary><p>${esc(r.note)}</p></details>` : ''}
    ${r.media && r.media.length ? `<h2>Tutorials</h2>${mediaStrip(r.media)}` : ''}
    ${r.story ? `<button class="story" style="margin-top:10px">🎬 Play the story version</button>` : ''}
    <div class="card serv"><span class="grow"><b style="font-size:17px">Servings</b><br><span class="muted">Amounts change with this</span></span>
      <button class="sm" aria-label="Fewer servings">−</button><b>${o.servings || r.servings}</b><button class="sp" aria-label="More servings">＋</button></div>
    <h2>Ingredients ${s.out.length ? `<span class="badge b-exp">${s.out.length} missing</span>` : s.low.length ? `<span class="badge b-soon">${s.low.length} low</span>` : ''}</h2>
    <div class="card">${ings || '<p class="muted">No ingredients yet.</p>'}</div>
    <h2>Steps</h2>
    ${(r.steps || []).map((st, i) => `<div class="step ${o.done && o.done.has(i) ? 'done' : ''}" data-i="${i}">
      <div class="num" role="button" aria-label="Mark step ${i + 1} done">${o.done && o.done.has(i) ? '✓' : i + 1}</div>
      <div class="grow"><div class="txt">${stepHTML(st.text, r, k)}</div>${mediaStrip(st.media)}
        <div class="tools">${st.mins ? `<button data-t="${st.mins}">⏱ ${st.mins} min</button>` : ''}<button data-sp>🔊</button>${o.preview ? '' : '<button data-ask>❓ Ask</button>'}</div></div></div>`).join('') || '<p class="muted">No steps yet.</p>'}`;
  hydrateMedia(el);
  el.querySelector('.sm').onclick = () => o.onServ && o.onServ(Math.max(1, (o.servings || r.servings) - 1));
  el.querySelector('.sp').onclick = () => o.onServ && o.onServ((o.servings || r.servings) + 1);
  const st = el.querySelector('.story'); if (st) st.onclick = () => openStory(r);
  el.querySelectorAll('.step').forEach(d => { const i = +d.dataset.i, step = r.steps[i];
    d.querySelector('.num').onclick = () => o.onStep && o.onStep(i);
    const t = d.querySelector('[data-t]'); if (t) t.onclick = () => Timers.start(`${r.title} · step ${i + 1}`, step.mins);
    d.querySelector('[data-sp]').onclick = () => speak(d.querySelector('.txt').innerText);
    const a = d.querySelector('[data-ask]'); if (a) a.onclick = () => o.onAsk && o.onAsk(i);
  });
}
function speak(t) { const v = window.speechSynthesis; if (!v) return toast('Read-aloud isn’t available here'); v.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'en-IN'; u.rate = .95; v.speak(u); }
async function openStory(r) {
  const v = document.createElement('div'); v.id = 'story'; v.style.cssText = 'position:fixed;inset:0;z-index:40;background:var(--bg);display:flex;flex-direction:column';
  v.innerHTML = `<div style="padding:calc(6px + env(safe-area-inset-top)) 8px 6px;background:var(--card)"><button class="ghost">‹ Back to recipe</button></div><iframe title="Story" style="flex:1;border:0;width:100%;background:#fff" allow="autoplay"></iframe>`;
  document.body.appendChild(v); v.querySelector('button').onclick = () => v.remove();
  const f = await GH.get(r.story).catch(() => ({})); const cached = store.get('story.' + r.story);
  const html = f.text || cached; if (f.text) store.set('story.' + r.story, f.text);
  v.querySelector('iframe').srcdoc = html || '<p style="font:18px system-ui;padding:24px">Couldn’t load the story. Check your internet.</p>';
}

/* ---------- Timers (several at once, they ring and vibrate) ---------- */
const Timers = {
  list: store.get('timers', []), h: null, ctx: null,
  start(label, mins) { Timers.list.push({ id: uid(), label, end: Date.now() + mins * 60000 }); Timers.save(); toast(`⏱ ${mins}-minute timer started`); try { Timers.ctx = Timers.ctx || new (window.AudioContext || window.webkitAudioContext)(); Timers.ctx.resume(); } catch (e) {} },
  save() { store.set('timers', Timers.list); Timers.draw(); },
  beep() { try { const a = Timers.ctx, o = a.createOscillator(), g = a.createGain(), s = a.currentTime; o.frequency.value = 880; g.gain.setValueAtTime(.25, s); g.gain.exponentialRampToValueAtTime(.001, s + .5); o.connect(g).connect(a.destination); o.start(s); o.stop(s + .5); } catch (e) {} },
  draw() {
    let el = $('#timers'); if (!el) { el = document.createElement('div'); el.id = 'timers'; document.body.appendChild(el); }
    el.innerHTML = Timers.list.map(t => { const s = Math.max(0, Math.round((t.end - Date.now()) / 1000));
      return `<button data-id="${t.id}" class="${s ? '' : 'ring'}">${s ? `⏱ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '⏰ Done! Tap'} · ${esc(t.label.split(' · ').pop())}</button>`; }).join('');
    el.onclick = e => { const b = e.target.closest('button'); if (!b) return; const t = Timers.list.find(x => x.id === b.dataset.id);
      if (t && t.end > Date.now() && !confirm('Cancel this timer?')) return; Timers.list = Timers.list.filter(x => x.id !== b.dataset.id); Timers.save(); };
    clearInterval(Timers.h);
    if (Timers.list.length) Timers.h = setInterval(() => {
      Timers.list.forEach(t => { if (!t.rang && t.end <= Date.now()) { t.rang = 1; toast('⏰ Time’s up: ' + t.label, 6000); if (navigator.vibrate) navigator.vibrate([400, 200, 400]); } });
      if (Timers.list.some(t => t.end <= Date.now())) Timers.beep(); Timers.draw();
    }, 1000);
  }
};

/* ---------- Pantry ---------- */
const CATS = ['Veg & fruit', 'Dairy & eggs', 'Grains & flour', 'Nuts & dry fruit', 'Spices', 'Basics', 'Other'];
function autoStatus(i) { if (i.qty == null) return; i.status = i.qty <= 0 ? 'out' : i.lowAt != null && i.qty <= i.lowAt ? 'low' : 'have'; if (i.qty < 0) i.qty = 0; }
function expiry(i) { if (!i.useBy) return ''; const d = daysTo(i.useBy);
  return d < 0 ? '<span class="badge b-exp">Expired</span>' : d <= 2 ? `<span class="badge b-soon">${d ? 'Use in ' + d + 'd' : 'Use today'}</span>` : d <= 7 ? `<span class="badge" style="background:var(--hot2)">Use by ${nice(i.useBy)}</span>` : ''; }
const Pantry = {
  data: { items: [] }, log: { cooked: [], used: [] }, ops: [], logOps: [], timer: null, el: null, editable: false, filter: 'all', onChange: null,
  find(name) { const k = String(name).trim().toLowerCase(); return Pantry.data.items.find(i => i.name.toLowerCase() === k); },
  apply(op, logOp) {
    op(Pantry.data); Pantry.ops.push(op); if (logOp) { logOp(Pantry.log); Pantry.logOps.push(logOp); }
    store.set('cache.pantry.json', Pantry.data); Pantry.render(); Pantry.onChange && Pantry.onChange();
    Pantry.status('Saving…'); clearTimeout(Pantry.timer); Pantry.timer = setTimeout(Pantry.flush, 1200);
  },
  async flush() {
    const ops = Pantry.ops.splice(0), lops = Pantry.logOps.splice(0); if (!ops.length && !lops.length) return;
    try {
      if (ops.length) Pantry.data = await GH.updateJSON('pantry.json', d => { d = d || { items: [] }; ops.forEach(f => f(d)); return d; }, 'Pantry update');
      if (lops.length) Pantry.log = await GH.updateJSON('log.json', d => { d = d || { cooked: [], used: [] }; lops.forEach(f => f(d)); d.used = d.used.slice(-400); return d; }, 'Kitchen log');
      Pantry.status('Saved ✓'); Pantry.render(); Pantry.onChange && Pantry.onChange();
    } catch (e) { Pantry.ops.unshift(...ops); Pantry.logOps.unshift(...lops); Pantry.status('Not saved yet. Will retry.'); clearTimeout(Pantry.timer); Pantry.timer = setTimeout(Pantry.flush, 8000); }
  },
  set(name, status) { Pantry.apply(d => { const i = d.items.find(x => x.name === name); if (i) i.status = status; }); },
  // amount in the item's own unit; negative = used
  change(name, amt, why) {
    if (!amt) return;
    Pantry.apply(d => { const i = d.items.find(x => x.name === name); if (!i) return; i.qty = Math.round(((i.qty || 0) + amt) * 1000) / 1000;
        if (amt > 0) { i.bought = today(); if (i.shelfDays) i.useBy = addDays(today(), i.shelfDays); } autoStatus(i); },
      amt < 0 ? l => l.used.push({ at: new Date().toISOString(), name, amt: -amt, unit: (Pantry.find(name) || {}).unit || '', why: why || '' }) : null);
  },
  add(name, cat, status = 'have') {
    name = name.trim(); if (!name) return; if (Pantry.find(name)) { toast(name + ' is already in the pantry'); return; }
    Pantry.apply(d => { if (!d.items.some(x => x.name.toLowerCase() === name.toLowerCase())) d.items.push({ name, cat, status, aka: [name.toLowerCase()], qty: null, unit: '', lowAt: null, shelfDays: null, bought: null, useBy: null }); });
  },
  status(t) { const s = Pantry.el && Pantry.el.querySelector('.sync'); if (s) s.textContent = t; },
  shoppingText() {
    const need = Pantry.data.items.filter(i => i.status === 'out' || i.status === 'low');
    return need.length ? '🛒 Kitchen shopping list\n' + need.map(i => `• ${i.name}${i.status === 'low' ? ' (running low)' : ''}`).join('\n') : '';
  },
  async share() {
    const t = Pantry.shoppingText(); if (!t) return toast('Nothing to buy. Pantry is full!');
    try { if (navigator.share) return await navigator.share({ text: t }); } catch (e) { if (e.name === 'AbortError') return; }
    location.href = waLink(t);
  },
  mount(el, editable) {
    Pantry.el = el; Pantry.editable = editable;
    el.innerHTML = `
      <div class="today"></div>
      <div class="row"><input class="grow pq" type="search" placeholder="Search pantry" aria-label="Search pantry">
        <button class="go shop">🛒 Share list</button></div>
      <div class="pills" style="margin-top:8px"><button data-f="all">All</button><button data-f="buy">To buy</button><button data-f="soon">Use soon</button><button data-f="check">Not checked</button></div>
      <div class="muted sync" style="min-height:22px"></div>
      <div class="list"></div>
      ${editable ? `<div class="card"><b>Add something</b>
        <div class="row" style="margin-top:8px"><input class="grow an" placeholder="e.g. Rajma" aria-label="New item">
        <select class="ac" style="width:auto" aria-label="Category">${CATS.map(c => `<option>${c}</option>`).join('')}</select>
        <button class="go aa">Add</button></div></div>` : ''}
      <p class="muted">Tap any item to set how much you have, its shelf life, or log what you used.</p>`;
    el.querySelector('.pq').oninput = () => Pantry.render();
    el.querySelector('.shop').onclick = Pantry.share;
    el.querySelectorAll('.pills button').forEach(b => b.onclick = () => { Pantry.filter = b.dataset.f; Pantry.render(); });
    if (editable) {
      const add = () => { const n = el.querySelector('.an'); Pantry.add(n.value, el.querySelector('.ac').value); n.value = ''; };
      el.querySelector('.aa').onclick = add; el.querySelector('.an').onkeydown = e => { if (e.key === 'Enter') add(); };
    }
    el.querySelector('.list').onclick = e => {
      const row = e.target.closest('.pi'); if (!row) return; const name = row.dataset.n, b = e.target.closest('button[data-s]');
      if (b) { if (!Pantry.editable) return; const i = Pantry.find(name); Pantry.set(name, i.status === b.dataset.s ? 'check' : b.dataset.s); }
      else Pantry.item(name);
    };
    Pantry.render();
  },
  item(name) {
    const i = Pantry.find(name); if (!i) return; const ed = Pantry.editable, u = i.unit || '';
    const s = sheet(`<div class="row"><h2 class="grow" style="margin:0">${esc(i.name)}</h2><button class="ghost" data-close>Close</button></div>
      ${ed ? '' : '<p class="banner">Connect in Settings to change the pantry.</p>'}
      <div class="card">
        <div class="row"><span class="grow">${i.qty != null ? `<b style="font-size:22px">${esc(fmtAmt(i.qty, u) || '0')}</b> left` : '<span class="muted">Amount not tracked</span>'}</span>${expiry(i)}</div>
        ${i.bought ? `<div class="muted">Bought ${nice(i.bought)}${i.useBy ? ' · use by ' + nice(i.useBy) : ''}</div>` : ''}
        ${i.qty != null && ed ? `<div class="row" style="margin-top:10px"><input type="number" inputmode="decimal" step="any" min="0" class="grow ua" placeholder="How much (${esc(u || 'pcs')})">
          <button class="used">− Used</button><button class="go bought">＋ Bought</button></div>` : ''}
      </div>
      ${ed ? `<div class="card"><b>Settings</b>
        <label class="f">Amount you have now</label><div class="row"><input type="number" inputmode="decimal" step="any" min="0" class="grow fq" value="${i.qty ?? ''}" placeholder="Leave empty to not track">
          <select class="fu" style="width:auto">${UNITS.map(x => `<option value="${x}" ${x === u ? 'selected' : ''}>${x || 'pcs'}</option>`).join('')}</select></div>
        <label class="f">Mark “low” at or below</label><input type="number" inputmode="decimal" step="any" min="0" class="fl" value="${i.lowAt ?? ''}" placeholder="e.g. 2">
        <label class="f">Shelf life after buying (days)</label><input type="number" inputmode="numeric" min="0" class="fs" value="${i.shelfDays ?? ''}" placeholder="e.g. 7">
        <label class="f">Use by</label><input type="date" class="fd" value="${i.useBy || ''}">
        <label class="f">Category</label><select class="fc">${CATS.map(c => `<option ${c === i.cat ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <div class="row" style="margin-top:14px"><button class="go grow fsave">Save</button><button class="x fdel" aria-label="Remove item">🗑</button></div></div>` : ''}
      <div class="card"><b>Recently used</b>${(Pantry.log.used || []).filter(x => x.name === i.name).slice(-5).reverse().map(x => `<div class="muted">${nice(x.at)} · ${esc(fmtAmt(x.amt, x.unit) || x.amt)}${x.why ? ' · ' + esc(x.why) : ''}</div>`).join('') || '<div class="muted">Nothing logged yet.</div>'}</div>`);
    if (!ed) return;
    const amt = () => parseFloat(s.querySelector('.ua').value);
    const ub = s.querySelector('.used'); if (ub) { ub.onclick = () => { const a = amt(); if (!(a > 0)) return toast('Type how much'); Pantry.change(i.name, -a, 'by hand'); closeSheet(); toast(`Logged: used ${fmtAmt(a, u)} ${i.name}`); };
      s.querySelector('.bought').onclick = () => { const a = amt(); if (!(a > 0)) return toast('Type how much'); Pantry.change(i.name, a); closeSheet(); toast(`Added ${fmtAmt(a, u)} ${i.name}`); }; }
    s.querySelector('.fs').oninput = () => { const n = parseInt(s.querySelector('.fs').value); if (n >= 0) s.querySelector('.fd').value = addDays(i.bought || today(), n); };
    s.querySelector('.fsave').onclick = () => {
      const num = c => { const v = s.querySelector(c).value; return v === '' ? null : parseFloat(v); };
      const n = { qty: num('.fq'), unit: s.querySelector('.fu').value, lowAt: num('.fl'), shelfDays: num('.fs'), useBy: s.querySelector('.fd').value || null, cat: s.querySelector('.fc').value };
      Pantry.apply(d => { const x = d.items.find(y => y.name === i.name); if (!x) return;
        if (n.qty != null && n.qty !== x.qty && (x.qty == null || n.qty > x.qty)) { x.bought = today(); if (n.shelfDays && (!n.useBy || n.useBy === x.useBy)) n.useBy = addDays(today(), n.shelfDays); }
        Object.assign(x, n); autoStatus(x); });
      closeSheet(); toast('Saved');
    };
    s.querySelector('.fdel').onclick = () => { if (confirm(`Remove ${i.name} from the pantry?`)) { Pantry.apply(d => { d.items = d.items.filter(x => x.name !== i.name); }); closeSheet(); } };
  },
  render() {
    const el = Pantry.el; if (!el || !el.isConnected) return;
    el.querySelectorAll('.pills button').forEach(b => b.classList.toggle('on', b.dataset.f === Pantry.filter));
    const q = el.querySelector('.pq').value.trim().toLowerCase(), items = Pantry.data.items;
    const soon = i => i.useBy && daysTo(i.useBy) <= 3, buy = i => i.status === 'low' || i.status === 'out';
    const list = items.filter(i => (!q || i.name.toLowerCase().includes(q)) &&
      (Pantry.filter === 'all' || (Pantry.filter === 'buy' ? buy(i) : Pantry.filter === 'soon' ? soon(i) : i.status === 'check')));
    const nb = items.filter(buy).length, ns = items.filter(soon).length;
    el.querySelector('[data-f=buy]').textContent = nb ? `To buy (${nb})` : 'To buy';
    el.querySelector('[data-f=soon]').textContent = ns ? `Use soon (${ns})` : 'Use soon';
    const used = (Pantry.log.used || []).filter(x => x.at && new Date(x.at).toLocaleDateString('en-CA') === today());
    el.querySelector('.today').innerHTML = used.length ? `<div class="banner"><b>Used today:</b> ${used.map(x => esc(x.name) + ' ' + esc(fmtAmt(x.amt, x.unit))).join(', ')}</div>` : '';
    const html = CATS.map(cat => {
      const rows = list.filter(i => (CATS.includes(i.cat) ? i.cat : 'Other') === cat); if (!rows.length) return '';
      return `<div class="card"><b>${cat}</b>${rows.map(i => `
        <div class="pi ${i.status}" data-n="${esc(i.name)}"><span class="n" role="button">${esc(i.name)}${expiry(i)}
          ${i.qty != null ? `<span class="sub">${esc(fmtAmt(i.qty, i.unit) || '0')} left</span>` : ''}</span>
        <span class="seg" ${Pantry.editable ? '' : 'aria-disabled="true"'}>${['have', 'low', 'out'].map(s =>
          `<button data-s="${s}" class="${i.status === s ? 's-' + s : ''}" aria-pressed="${i.status === s}">${s === 'have' ? 'Have' : s === 'low' ? 'Low' : 'Out'}</button>`).join('')}</span></div>`).join('')}</div>`;
    }).join('');
    el.querySelector('.list').innerHTML = html || `<p class="muted">${Pantry.filter === 'buy' ? 'Nothing to buy right now. 🎉' : Pantry.filter === 'soon' ? 'Nothing is about to expire.' : Pantry.filter === 'check' ? 'Everything has been checked.' : 'Nothing here.'}</p>`;
  }
};

/* ---------- Questions ---------- */
function qaHTML(list, opts = {}) {
  return list.map(q => `<div class="qa"><b>${esc(q.q)}</b>${opts.where && q.where ? ` <span class="muted">· ${esc(q.where)}</span>` : ''}
    ${q.a ? `<div class="a">${esc(q.a)}</div>` : '<div class="muted">⏳ Waiting for Anuja</div>'}</div>`).join('');
}

/* ---------- Install, offline, badges ---------- */
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; document.querySelectorAll('.install').forEach(b => b.hidden = false); });
function setupInstall(btn) {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone, ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  btn.hidden = standalone || !(installEvt || ios);
  btn.onclick = async () => { if (installEvt) { installEvt.prompt(); await installEvt.userChoice; installEvt = null; btn.hidden = true; } else toast('On iPhone: tap Share ⬆️ then “Add to Home Screen”', 5000); };
}
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register(ROOT + 'sw.js', { scope: ROOT }).catch(() => {}));
function appBadge(n) { try { n ? navigator.setAppBadge && navigator.setAppBadge(n) : navigator.clearAppBadge && navigator.clearAppBadge(); } catch (e) {} }
let wake = null;
async function keepAwake(on) { try { if (on && 'wakeLock' in navigator) wake = await navigator.wakeLock.request('screen'); else if (!on && wake) { await wake.release(); wake = null; } } catch (e) {} }

/* ---------- Connect form ---------- */
function mountConnect(el, who, done) {
  const c = GH.cfg();
  el.innerHTML = `
    <div class="card">
      ${GH.connected() ? `<p class="ok">✓ Connected to the private kitchen <b>${esc(c.owner)}/${esc(c.repo)}</b></p>` : `<p>Paste the kitchen key once. Everything in this kitchen is private: without the key, the app shows nothing.</p>`}
      <label class="f" for="tk">Kitchen key</label>
      <input id="tk" type="password" autocomplete="off" placeholder="github_pat_…" value="${esc(c.token)}">
      <details style="margin-top:10px"><summary class="muted">Kitchen details</summary>
        <label class="f" for="ow">GitHub username</label><input id="ow" value="${esc(c.owner)}">
        <label class="f" for="rp">Private data repository</label><input id="rp" value="${esc(c.repo)}"></details>
      <div class="row" style="margin-top:12px"><button class="go" id="cn">${GH.connected() ? 'Save' : 'Connect'}</button>
        ${GH.connected() ? '<button id="dc">Disconnect this phone</button>' : ''}</div>
      <p class="muted" id="cm"></p>
    </div>
    <div class="card"><b>How Aaryan makes the key (once)</b>
      <ol class="steps muted">
        <li>GitHub → Settings → Developer settings → Personal access tokens → <b>Fine-grained tokens</b> → Generate new token.</li>
        <li>Name it “Kitchen”, expiry 1 year.</li>
        <li>Repository access: <b>Only select repositories</b> → <code>${esc(c.repo || 'the -data repo')}</code>.</li>
        <li>Permissions → Repository → <b>Contents: Read and write</b>. Nothing else.</li>
        <li>Generate, copy, paste here on both phones. Don’t post it anywhere else.</li>
      </ol></div>`;
  el.querySelector('#cn').onclick = async () => {
    const n = { owner: el.querySelector('#ow').value.trim(), repo: el.querySelector('#rp').value.trim(), token: el.querySelector('#tk').value.trim(), branch: 'main' };
    const m = el.querySelector('#cm'); m.className = 'muted'; m.textContent = 'Checking…';
    try { const j = await GH.verify(n); n.branch = j.default_branch || 'main'; store.set('gh', n); toast('Connected ✓'); done && done(); }
    catch (e) { m.textContent = e.message; m.className = 'no'; }
  };
  const d = el.querySelector('#dc'); if (d) d.onclick = () => {
    if (!confirm('Disconnect? This phone will forget the key and the saved kitchen.')) return;
    store.set('gh', { owner: c.owner, repo: c.repo }); ['recipes.json', 'pantry.json', 'questions.json', 'log.json'].forEach(k => store.set('cache.' + k, null));
    try { caches.delete('kitchen-media'); } catch (e) {} toast('Disconnected'); done && done();
  };
}
