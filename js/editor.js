import { db, uid } from './db.js';
import { A4, PAPERS, openPdf, drawPaper, drawInk, drawStroke, drawPenSegments, renderPageCanvas } from './render.js';
import { choose, ask, confirmBox, toast, shareFile } from './ui.js';
import { exportNotePdf } from './export.js';

const $ = id => document.getElementById(id);

const TOOLS = {
  pen: { colors: ['#1f2328', '#2f6fde', '#d93a3a', '#1e9e57', '#8a4bd6', '#e88a1a'], sizes: [1.2, 2.2, 3.8] },
  hl: { colors: ['#ffd60a', '#62e06a', '#6cc4ff', '#ff8fc8', '#ffa94d', '#b99bff'], sizes: [9, 15, 24] },
  eraser: { colors: [], sizes: [8, 18, 36] },
};
const PAPER_ICONS = { blank: '⬜', lined: '📝', grid: '🔲', dots: '⠿' };
const MAX_CANVAS_PX = 12e6; // limite memoria di Safari su iPad
const MIN_ZOOM = 0.5, MAX_ZOOM = 4;

// impostazioni ricordate tra una sessione e l'altra
const prefs = Object.assign(
  { tool: 'pen', color: { pen: 0, hl: 0 }, size: { pen: 1, hl: 1, eraser: 1 }, fingerDraws: null, zoom: 1 },
  JSON.parse(localStorage.getItem('quaderno.prefs') || '{}'),
);
const savePrefs = () => localStorage.setItem('quaderno.prefs', JSON.stringify(prefs));

let note = null;
let ink = {};          // idPagina -> [tratti]
let pdfDoc = null;
let scale = 1;         // pixel CSS per punto pagina
let views = new Map(); // idPagina -> { page, el, bg, ink, rendered, task, visible }
let undoStack = [], redoStack = [];
let active = null;     // tratto/gomma in corso
let saveTimer = null, dirty = false;
let observer = null;
let onCloseCb = null;
let pagesEl, innerEl;

const fingerDraws = () => prefs.fingerDraws ?? (navigator.maxTouchPoints === 0);

// ============ apertura / chiusura ============
export async function openEditor(noteId, onClose) {
  onCloseCb = onClose;
  note = await db.get('notes', noteId);
  if (!note) throw new Error('appunto non trovato');
  ink = (await db.get('ink', noteId)) || {};
  undoStack = []; redoStack = [];
  if (note.type === 'pdf') {
    const bytes = await db.get('files', noteId);
    pdfDoc = bytes ? await openPdf(bytes) : null;
  }
  $('noteTitle').textContent = note.title;
  buildToolbar();
  buildPages();
  if (navigator.maxTouchPoints > 0 && !localStorage.getItem('quaderno.hint')) {
    localStorage.setItem('quaderno.hint', '1');
    toast('Scrivi con la Pencil, scorri con il dito. Senza Pencil tocca ☝︎ per scrivere col dito.', 6000);
  }
}

async function closeEditor() {
  if (!note) return;
  await flushSave();
  try {
    const first = note.pages[0];
    if (first) {
      const c = await renderPageCanvas(first, ink[first.id], pdfDoc, 260 / first.w);
      note.thumb = c.toDataURL('image/jpeg', 0.75);
      c.width = c.height = 0;
      await db.put('notes', note);
    }
  } catch (e) { console.warn('miniatura', e); }
  teardown();
  const cb = onCloseCb;
  note = null;
  cb && cb();
}

function teardown() {
  if (observer) observer.disconnect();
  observer = null;
  for (const v of views.values()) freeView(v);
  views.clear();
  if (pdfDoc) { pdfDoc.destroy(); pdfDoc = null; }
  if (pagesEl) pagesEl.innerHTML = '';
}

// ============ barra strumenti ============
function buildToolbar() {
  document.querySelectorAll('.tool').forEach(b => {
    b.onclick = () => { prefs.tool = b.dataset.tool; savePrefs(); refreshToolbar(); };
  });
  $('backBtn').onclick = closeEditor;
  $('noteTitle').onclick = async () => {
    const r = await ask('Rinomina', { value: note.title, ok: 'Salva' });
    if (r) { note.title = r.text; $('noteTitle').textContent = r.text; markDirty(); }
  };
  $('undoBtn').onclick = undo;
  $('redoBtn').onclick = redo;
  $('fingerBtn').onclick = () => {
    prefs.fingerDraws = !fingerDraws(); savePrefs(); refreshToolbar();
    toast(fingerDraws() ? 'Ora il dito scrive (scorri con due dita)' : 'Ora il dito scorre le pagine');
  };
  $('moreBtn').onclick = moreMenu;
  $('zoomIn').onclick = () => setZoom(prefs.zoom * 1.25);
  $('zoomOut').onclick = () => setZoom(prefs.zoom / 1.25);
  refreshToolbar();
}

function refreshToolbar() {
  const tool = prefs.tool;
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
  const colors = $('colors');
  colors.innerHTML = '';
  const cfg = TOOLS[tool];
  cfg.colors.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (prefs.color[tool] === i ? ' on' : '');
    b.innerHTML = `<i style="background:${c}"></i>`;
    b.setAttribute('aria-label', 'colore');
    b.onclick = () => { prefs.color[tool] = i; savePrefs(); refreshToolbar(); };
    colors.appendChild(b);
  });
  colors.hidden = cfg.colors.length === 0;
  const sizes = $('sizes');
  sizes.innerHTML = '';
  cfg.sizes.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'size' + (prefs.size[tool] === i ? ' on' : '');
    const d = [5, 9, 14][i];
    b.innerHTML = `<i style="width:${d}px;height:${d}px;${tool === 'eraser' ? 'background:none;border:1.5px solid #1f2328' : ''}"></i>`;
    b.setAttribute('aria-label', 'spessore');
    b.onclick = () => { prefs.size[tool] = i; savePrefs(); refreshToolbar(); };
    sizes.appendChild(b);
  });
  $('fingerBtn').classList.toggle('on', fingerDraws());
  $('fingerBtn').hidden = navigator.maxTouchPoints === 0;
  if (pagesEl) pagesEl.classList.toggle('finger-draws', fingerDraws());
  $('undoBtn').disabled = !undoStack.length;
  $('redoBtn').disabled = !redoStack.length;
  $('zoomLabel').textContent = Math.round(prefs.zoom * 100) + '%';
}

async function moreMenu() {
  const v = await choose(note.title, [
    { label: 'Aggiungi pagina in fondo', icon: '➕', value: 'add' },
    { label: 'Aggiungi pagina dopo questa', icon: '↧', value: 'addHere' },
    { label: 'Elimina questa pagina', icon: '🗑', value: 'delPage', danger: true, sub: `Pagina ${currentPageIndex() + 1} di ${note.pages.length}` },
    { label: 'Esporta PDF', icon: '⬆️', value: 'export', sub: 'Con le tue scritte, da salvare o condividere' },
  ]);
  if (v === 'add') addPage(note.pages.length);
  else if (v === 'addHere') addPage(currentPageIndex() + 1);
  else if (v === 'delPage') deletePage(currentPageIndex());
  else if (v === 'export') {
    try {
      await flushSave();
      toast('Preparo il PDF…', 60000);
      const blob = await exportNotePdf(note);
      toast('PDF pronto');
      await shareFile(blob, note.title.replace(/[\\/:*?"<>|]+/g, '-') + '.pdf');
    } catch (e) { console.error(e); toast('Esportazione non riuscita'); }
  }
}

async function addPage(index) {
  const paper = await choose('Tipo di carta', Object.entries(PAPERS).map(([k, label]) => ({ label, value: k, icon: PAPER_ICONS[k] })));
  if (!paper) return;
  const ref = note.pages[Math.min(index, note.pages.length) - 1] || A4;
  // stessa dimensione delle slide, se il quaderno è un PDF
  const page = { id: uid(), type: 'paper', paper, w: ref.w || A4.w, h: ref.h || A4.h };
  note.paper = paper;
  note.pages.splice(index, 0, page);
  ink[page.id] = [];
  markDirty();
  const keep = pagesEl.scrollTop;
  buildPages();
  pagesEl.scrollTop = keep;
  const v = views.get(page.id);
  if (v) v.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function deletePage(index) {
  if (note.pages.length <= 1) { toast('Un appunto deve avere almeno una pagina'); return; }
  if (!(await confirmBox(`Eliminare la pagina ${index + 1}?`, 'Anche le scritte su questa pagina vengono cancellate.', 'Elimina pagina'))) return;
  const [p] = note.pages.splice(index, 1);
  delete ink[p.id];
  undoStack = undoStack.filter(group => group.every(op => op.pageId !== p.id));
  redoStack = redoStack.filter(group => group.every(op => op.pageId !== p.id));
  markDirty();
  const keep = pagesEl.scrollTop;
  buildPages();
  pagesEl.scrollTop = keep;
}

function currentPageIndex() {
  const mid = pagesEl.getBoundingClientRect().top + pagesEl.clientHeight / 2;
  let best = 0, bestD = Infinity;
  note.pages.forEach((p, i) => {
    const v = views.get(p.id);
    if (!v) return;
    const r = v.el.getBoundingClientRect();
    const d = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0;
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

// ============ pagine ============
function buildPages() {
  pagesEl = $('pages');
  if (observer) observer.disconnect();
  for (const v of views.values()) freeView(v);
  views.clear();
  pagesEl.innerHTML = '';
  innerEl = document.createElement('div');
  innerEl.className = 'pages-inner';
  pagesEl.appendChild(innerEl);

  observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      const v = views.get(e.target.dataset.id);
      if (!v) continue;
      v.visible = e.isIntersecting;
      if (v.visible) renderView(v); else freeView(v);
    }
  }, { root: pagesEl, rootMargin: '1200px 600px' });

  note.pages.forEach((page, i) => {
    if (!ink[page.id]) ink[page.id] = [];
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.id = page.id;
    const bg = document.createElement('canvas'); bg.className = 'bg';
    const ic = document.createElement('canvas'); ic.className = 'ink';
    ic.dataset.id = page.id;
    const no = document.createElement('span'); no.className = 'pno'; no.textContent = `${i + 1}/${note.pages.length}`;
    el.append(bg, ic, no);
    innerEl.appendChild(el);
    views.set(page.id, { page, el, bg, ink: ic, rendered: false, task: null, visible: false, k: 1 });
  });

  const actions = document.createElement('div');
  actions.className = 'page-actions';
  const add = document.createElement('button');
  add.textContent = '+ Aggiungi pagina';
  add.onclick = () => addPage(note.pages.length);
  actions.appendChild(add);
  innerEl.appendChild(actions);

  layout();
  for (const v of views.values()) observer.observe(v.el);
  attachInput();
  refreshToolbar();
}

function fitScale() {
  const maxW = Math.max(...note.pages.map(p => p.w));
  const avail = Math.min(pagesEl.clientWidth - 28, 980);
  return Math.max(0.2, avail / maxW);
}

function layout() {
  scale = fitScale() * prefs.zoom;
  for (const v of views.values()) {
    v.el.style.width = v.page.w * scale + 'px';
    v.el.style.height = v.page.h * scale + 'px';
  }
}

function setZoom(z, anchor) {
  z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
  if (!note) return;
  // mantiene fermo il punto al centro dello schermo (o sotto le dita)
  const ax = anchor ? anchor.x : pagesEl.clientWidth / 2;
  const ay = anchor ? anchor.y : pagesEl.clientHeight / 2;
  const fx = (pagesEl.scrollLeft + ax) / Math.max(1, innerEl.scrollWidth);
  const fy = (pagesEl.scrollTop + ay) / Math.max(1, innerEl.scrollHeight);
  prefs.zoom = z; savePrefs();
  layout();
  pagesEl.scrollLeft = fx * innerEl.scrollWidth - ax;
  pagesEl.scrollTop = fy * innerEl.scrollHeight - ay;
  for (const v of views.values()) if (v.visible) { freeView(v); renderView(v); }
  refreshToolbar();
}

function pixelRatio(page) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let k = scale * dpr;
  const max = Math.sqrt(MAX_CANVAS_PX / (page.w * page.h));
  return Math.min(k, max);
}

async function renderView(v) {
  if (v.rendered) return;
  v.rendered = true;
  const k = pixelRatio(v.page);
  v.k = k;
  const W = Math.round(v.page.w * k), H = Math.round(v.page.h * k);
  v.ink.width = W; v.ink.height = H;
  redrawInk(v);
  v.bg.width = W; v.bg.height = H;
  const ctx = v.bg.getContext('2d');
  if (v.page.type === 'pdf' && pdfDoc) {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    try {
      const pg = await pdfDoc.getPage(v.page.n);
      if (!v.rendered) return;
      const vp = pg.getViewport({ scale: W / v.page.w });
      v.task = pg.render({ canvasContext: ctx, viewport: vp });
      await v.task.promise;
    } catch (e) {
      if (e && e.name !== 'RenderingCancelledException') console.warn(e);
    } finally { v.task = null; }
  } else {
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPaper(ctx, v.page);
  }
}

function freeView(v) {
  if (v.task) { try { v.task.cancel(); } catch {} v.task = null; }
  v.rendered = false;
  v.bg.width = v.bg.height = 0;
  v.ink.width = v.ink.height = 0;
}

function redrawInk(v, extra) {
  if (!v.rendered || !v.ink.width) return;
  const ctx = v.ink.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, v.ink.width, v.ink.height);
  ctx.setTransform(v.k, 0, 0, v.k, 0, 0);
  const strokes = ink[v.page.id] || [];
  drawInk(ctx, extra ? [...strokes, extra] : strokes);
}

// ============ scrittura ============
let inputAttached = false;
function attachInput() {
  if (inputAttached) return;
  inputAttached = true;
  const el = $('pages');
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  // La Pencil non deve far scorrere la pagina
  const blockStylus = e => {
    if (!e.target.classList || !e.target.classList.contains('ink')) return;
    for (const t of e.changedTouches) if (t.touchType === 'stylus') { e.preventDefault(); return; }
  };
  el.addEventListener('touchstart', blockStylus, { passive: false });
  el.addEventListener('touchmove', blockStylus, { passive: false });
  // Zoom con due dita (iPad) e pizzico sul trackpad (Mac)
  let z0 = 1, gx = 0, gy = 0;
  el.addEventListener('gesturestart', e => {
    e.preventDefault(); z0 = prefs.zoom;
    const r = el.getBoundingClientRect(); gx = e.clientX - r.left; gy = e.clientY - r.top;
    innerEl.style.transformOrigin = `${el.scrollLeft + gx}px ${el.scrollTop + gy}px`;
  });
  el.addEventListener('gesturechange', e => {
    e.preventDefault();
    const s = Math.min(MAX_ZOOM / z0, Math.max(MIN_ZOOM / z0, e.scale));
    innerEl.style.transform = `scale(${s})`;
  });
  el.addEventListener('gestureend', e => {
    e.preventDefault();
    innerEl.style.transform = '';
    setZoom(z0 * e.scale, { x: gx, y: gy });
  });
  let wheelZ = null, wheelT = null;
  el.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (wheelZ === null) wheelZ = prefs.zoom;
    wheelZ = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, wheelZ * Math.exp(-e.deltaY * 0.01)));
    innerEl.style.transformOrigin = `${el.scrollLeft + el.clientWidth / 2}px ${el.scrollTop + el.clientHeight / 2}px`;
    innerEl.style.transform = `scale(${wheelZ / prefs.zoom})`;
    clearTimeout(wheelT);
    wheelT = setTimeout(() => { innerEl.style.transform = ''; const z = wheelZ; wheelZ = null; setZoom(z); }, 150);
  }, { passive: false });

  document.addEventListener('keydown', e => {
    if ($('editor').hidden || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  });
  window.addEventListener('pagehide', () => flushSave());
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
  window.addEventListener('resize', () => { if (note && !$('editor').hidden) setZoom(prefs.zoom); });
}

function pointFromEvent(e, a) {
  const x = (e.clientX - a.rect.left) / scale;
  const y = (e.clientY - a.rect.top) / scale;
  const pr = e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5;
  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(pr * 100) / 100];
}

// Quando il dito scrive, due dita fanno scorrere le pagine
const touches = new Map();
let twoFinger = null;
function midpoint() {
  const pts = [...touches.values()];
  return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
}

function onDown(e) {
  const canvas = e.target;
  if (!canvas.classList || !canvas.classList.contains('ink')) return;
  if (e.pointerType === 'touch' && !fingerDraws()) return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2) {
      if (active && active.touch) { // era l'inizio di uno scorrimento, non un tratto
        const a = active; active = null;
        if (a.ops.length) { undoStack.push(a.ops); redoStack = []; markDirty(); }
        redrawInk(a.v);
        refreshToolbar();
      }
      twoFinger = midpoint();
      return;
    }
  }
  if (active) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.pointerType === 'pen' && prefs.fingerDraws === null && navigator.maxTouchPoints > 0) {
    prefs.fingerDraws = false; savePrefs(); refreshToolbar(); // c'è una Pencil: il dito scorre
  }
  const v = views.get(canvas.dataset.id);
  if (!v || !v.rendered) return;
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const a = { pointerId: e.pointerId, v, rect: canvas.getBoundingClientRect(), ops: [], touch: e.pointerType === 'touch' };
  active = a;
  const tool = prefs.tool;
  const cfg = TOOLS[tool];
  if (tool === 'eraser') {
    a.eraser = cfg.sizes[prefs.size.eraser] / 2;
    a.last = pointFromEvent(e, a);
    eraseAt(a, a.last, a.last);
  } else {
    a.stroke = { t: tool, c: cfg.colors[prefs.color[tool]], w: cfg.sizes[prefs.size[tool]], p: [] };
    a.drawn = 1;
    addPoint(a, pointFromEvent(e, a));
    drawLive(a);
  }
}

function onMove(e) {
  if (touches.has(e.pointerId)) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (twoFinger && touches.size >= 2) {
      e.preventDefault();
      const m = midpoint();
      pagesEl.scrollLeft -= m.x - twoFinger.x;
      pagesEl.scrollTop -= m.y - twoFinger.y;
      twoFinger = m;
      return;
    }
  }
  const a = active;
  if (!a || e.pointerId !== a.pointerId) return;
  e.preventDefault();
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  const list = evs.length ? evs : [e];
  for (const ev of list) {
    const pt = pointFromEvent(ev, a);
    if (a.eraser) { eraseAt(a, a.last, pt); a.last = pt; }
    else addPoint(a, pt);
  }
  if (a.stroke) drawLive(a);
}

function onUp(e) {
  if (touches.delete(e.pointerId) && touches.size < 2) twoFinger = null;
  const a = active;
  if (!a || e.pointerId !== a.pointerId) return;
  active = null;
  if (a.stroke && a.stroke.p.length) {
    const list = ink[a.v.page.id];
    list.push(a.stroke);
    a.ops.push({ op: 'add', pageId: a.v.page.id, s: a.stroke });
  }
  if (a.ops.length) {
    undoStack.push(a.ops);
    if (undoStack.length > 300) undoStack.shift();
    redoStack = [];
    markDirty();
  }
  redrawInk(a.v);
  refreshToolbar();
}

function addPoint(a, pt) {
  const p = a.stroke.p;
  const n = p.length;
  if (n) {
    const dx = pt[0] - p[n - 3], dy = pt[1] - p[n - 2];
    if (dx * dx + dy * dy < 0.16) { p[n - 1] = Math.max(p[n - 1], pt[2]); return; }
  }
  p.push(pt[0], pt[1], pt[2]);
}

let hlFrame = 0;
function drawLive(a) {
  const v = a.v;
  if (a.stroke.t === 'hl') {
    if (hlFrame) return;
    hlFrame = requestAnimationFrame(() => { hlFrame = 0; if (active === a) redrawInk(v, a.stroke); });
    return;
  }
  const ctx = v.ink.getContext('2d');
  ctx.setTransform(v.k, 0, 0, v.k, 0, 0);
  const n = a.stroke.p.length / 3;
  if (n === 1) drawStroke(ctx, a.stroke);
  else drawPenSegments(ctx, a.stroke, a.drawn, n);
  a.drawn = n;
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l = dx * dx + dy * dy;
  let t = l ? ((px - x1) * dx + (py - y1) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx - px, cy = y1 + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

/** Cancella i tratti toccati dalla gomma lungo il movimento da p0 a p1. */
function eraseAt(a, p0, p1) {
  const list = ink[a.v.page.id];
  let changed = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    const r = a.eraser + s.w / 2;
    const p = s.p;
    let hit = false;
    for (let j = 0; j < p.length && !hit; j += 3) {
      // distanza del punto del tratto dal percorso della gomma
      if (distToSeg(p[j], p[j + 1], p0[0], p0[1], p1[0], p1[1]) <= r) hit = true;
      // e dei segmenti del tratto dal punto della gomma
      else if (j >= 3 && distToSeg(p1[0], p1[1], p[j - 3], p[j - 2], p[j], p[j + 1]) <= r) hit = true;
    }
    if (hit) {
      list.splice(i, 1);
      a.ops.push({ op: 'del', pageId: a.v.page.id, s, i });
      changed = true;
    }
  }
  if (changed) redrawInk(a.v);
}

// ============ annulla / ripeti ============
function applyOps(ops, reverse) {
  const touched = new Set();
  const seq = reverse ? [...ops].reverse() : ops;
  for (const o of seq) {
    const list = ink[o.pageId];
    if (!list) continue;
    const isAdd = (o.op === 'add') !== reverse;
    if (isAdd) {
      if (o.op === 'del') list.splice(Math.min(o.i, list.length), 0, o.s); else list.push(o.s);
    } else {
      const idx = list.lastIndexOf(o.s);
      if (idx >= 0) list.splice(idx, 1);
    }
    touched.add(o.pageId);
  }
  for (const id of touched) { const v = views.get(id); if (v) redrawInk(v); }
  markDirty();
  refreshToolbar();
}
function undo() { const ops = undoStack.pop(); if (!ops) return; applyOps(ops, true); redoStack.push(ops); refreshToolbar(); }
function redo() { const ops = redoStack.pop(); if (!ops) return; applyOps(ops, false); undoStack.push(ops); refreshToolbar(); }

// ============ salvataggio ============
function markDirty() {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 600);
}

async function flushSave() {
  clearTimeout(saveTimer);
  if (!dirty || !note) return;
  dirty = false;
  note.updated = Date.now();
  try {
    await Promise.all([db.put('ink', ink, note.id), db.put('notes', note)]);
  } catch (e) {
    console.error(e);
    dirty = true;
    toast('Attenzione: non riesco a salvare. Lo spazio è pieno?', 5000);
  }
}
