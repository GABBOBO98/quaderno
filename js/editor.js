import { db, uid } from './db.js';
import { A4, PAPERS, openPdf, drawPaper, drawInk, drawStroke, drawPenSegments, renderPageCanvas, imgKey } from './render.js';
import { choose, ask, confirmBox, toast, shareFile } from './ui.js';
import { exportNotePdf } from './export.js';

const $ = id => document.getElementById(id);

const INK_COLORS = ['#000000', '#2f74f6', '#9a1fc8', '#e0483a', '#b8f350', '#eea33a', '#5b2e8e', '#66d47e'];
const HL_COLORS = ['#ffe500', '#b8f350', '#66d47e', '#5ac8fa', '#ff9ecd', '#eea33a', '#c49bff', '#ff7b6b'];
const LIGHT = new Set(['#b8f350', '#ffe500', '#66d47e', '#5ac8fa', '#ff9ecd', '#c49bff']);

const TOOLS = {
  pen: { label: 'Penna', colors: INK_COLORS, sizes: [1.2, 2.2, 3.8], dots: [6, 10, 15] },
  pencil: { label: 'Matita', colors: INK_COLORS, sizes: [1.3, 2.4, 4.2], dots: [6, 10, 15] },
  hl: { label: 'Evidenziatore', colors: HL_COLORS, sizes: [10, 16, 24], dots: [8, 13, 19] },
  eraser: { label: 'Gomma', colors: [], sizes: [8, 18, 36], dots: [6, 11, 17], hint: 'Tocca le scritte da cancellare' },
  lasso: { label: 'Selezione', colors: [], sizes: [], hint: 'Cerchia scritte o foto per spostarle e ridimensionarle' },
};

const ICONS = {
  pen: '<path class="tint" d="M14.6 4.6l4.8 4.8-8.6 8.6-4.8-4.8z"/><path d="M6 13.2l-2.3 7.1 7.1-2.3"/><path d="M14.6 4.6l1.9-1.9a1.2 1.2 0 0 1 1.7 0l3.1 3.1a1.2 1.2 0 0 1 0 1.7l-1.9 1.9"/><path d="M3.7 20.3l3.1-3.1"/>',
  pencil: '<path class="tint" d="M15.5 4.5l4 4-10.5 10.5-4-4z"/><path d="M5 15l-1.5 5.5L9 19"/><path d="M3.9 18.9l-.4 1.6 1.6-.4"/><path d="M15.5 4.5l1.6-1.6a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2l-1.6 1.6"/><path d="M14 6l4 4"/>',
  hl: '<path class="tint" d="M13 3.5l6.5 6.5-7 7-6.5-6.5z"/><path d="M6 10.5l-1.8 1.8 6.5 6.5 1.8-1.8"/><path d="M5.2 13.3l-2.2 5.2 2 2 5.2-2.2"/><path d="M13 3.5l1.5-1.5 6.5 6.5-1.5 1.5"/>',
  eraser: '<path d="M8.5 20.5h12"/><path d="M3.9 14.3l9.5-9.5a2 2 0 0 1 2.8 0l3.6 3.6a2 2 0 0 1 0 2.8l-8.7 8.7a2 2 0 0 1-1.4.6H8.3a2 2 0 0 1-1.4-.6l-3-3a1.9 1.9 0 0 1 0-2.6z"/><path d="M9 9.2l6.4 6.4"/>',
  lasso: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2.6" fill="rgba(0,0,0,.04)"/>',
  image: '<circle cx="12" cy="12" r="8.6"/><path d="M12 8v8M8 12h8"/>',
  hand: '<path d="M9 11.5V5a1.6 1.6 0 0 1 3.2 0v6"/><path d="M12.2 10V8.6a1.6 1.6 0 0 1 3.2 0V11"/><path d="M15.4 10.4a1.6 1.6 0 0 1 3.2 0v3.8a6.8 6.8 0 0 1-6.8 6.8h-.6a6.5 6.5 0 0 1-5.1-2.4L3.4 15.2a1.6 1.6 0 0 1 2.5-2l3.1 3"/>',
};
const CHECK = '<svg viewBox="0 0 24 24"><path d="M4 20l1.2-4.4L15.6 5.2a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.4 18.8z"/></svg>';

const PAPER_ICONS = { blank: '⬜', lined: '📝', grid: '🔲', dots: '⠿' };
const MAX_CANVAS_PX = 12e6; // limite memoria di Safari su iPad
const MIN_ZOOM = 0.5, MAX_ZOOM = 4;

// impostazioni ricordate tra una sessione e l'altra
const saved = JSON.parse(localStorage.getItem('quaderno.prefs') || '{}');
const prefs = {
  tool: 'pen', fingerDraws: null, zoom: 1, dock: 'top', ...saved,
  color: { pen: 0, pencil: 0, hl: 0, ...(saved.color || {}) },
  size: { pen: 1, pencil: 1, hl: 1, eraser: 1, ...(saved.size || {}) },
};
if (!TOOLS[prefs.tool]) prefs.tool = 'pen';
const savePrefs = () => localStorage.setItem('quaderno.prefs', JSON.stringify(prefs));

let note = null;
let ink = {};          // idPagina -> [tratti e foto]
let pdfDoc = null;
let scale = 1;         // pixel CSS per punto pagina
let views = new Map(); // idPagina -> vista della pagina
let undoStack = [], redoStack = [];
let active = null;     // tratto / gomma / lazo in corso
let sel = null;        // selezione con il lazo
let saveTimer = null, dirty = false;
let observer = null;
let onCloseCb = null;
let pagesEl, innerEl;
const urlCache = new Map();

const fingerDraws = () => prefs.fingerDraws ?? (navigator.maxTouchPoints === 0);
const isTouchDevice = () => navigator.maxTouchPoints > 0;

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
  buildToolbar();
  buildPages();
  if (isTouchDevice() && !localStorage.getItem('quaderno.hint')) {
    localStorage.setItem('quaderno.hint', '1');
    toast('Scrivi con la Pencil, scorri con il dito. Senza Pencil tocca la mano per scrivere col dito.', 6000);
  }
}

async function closeEditor() {
  if (!note) return;
  clearSelection();
  await flushSave();
  try {
    const first = note.pages[0];
    if (first) {
      const c = await renderPageCanvas(first, ink[first.id], pdfDoc, 260 / first.w, { noteId: note.id });
      note.thumb = c.toDataURL('image/jpeg', 0.75);
      c.width = c.height = 0;
      await db.put('notes', note);
    }
  } catch (e) { console.warn('miniatura', e); }
  await cleanupImages();
  teardown();
  const cb = onCloseCb;
  note = null;
  cb && cb();
}

/** Toglie dall'archivio le foto non più usate (quelle cancellate). */
async function cleanupImages() {
  try {
    const used = new Set();
    for (const list of Object.values(ink)) for (const it of list) if (it.t === 'img') used.add(imgKey(note.id, it.src));
    const prefix = `img:${note.id}:`;
    for (const k of await db.keys('files')) {
      if (String(k).startsWith(prefix) && !used.has(k)) await db.del('files', k);
    }
  } catch (e) { console.warn('pulizia foto', e); }
}

function teardown() {
  if (observer) observer.disconnect();
  observer = null;
  for (const v of views.values()) freeView(v);
  views.clear();
  for (const p of urlCache.values()) p.then(u => u && URL.revokeObjectURL(u));
  urlCache.clear();
  if (pdfDoc) { pdfDoc.destroy(); pdfDoc = null; }
  if (pagesEl) pagesEl.innerHTML = '';
}

// ============ barra strumenti ============
function buildToolbar() {
  const row = $('toolRow');
  row.innerHTML = '';
  const mk = (key, title, extra = '') => {
    const b = document.createElement('button');
    b.className = 'tool ' + extra;
    b.dataset.tool = key;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[key]}</svg><span class="bar"></span>`;
    row.appendChild(b);
    return b;
  };
  for (const key of ['pen', 'pencil', 'hl', 'eraser', 'lasso']) {
    const b = mk(key, TOOLS[key].label, TOOLS[key].colors.length ? 'has-color' : '');
    b.onclick = () => { prefs.tool = key; savePrefs(); clearSelection(); refreshToolbar(); };
  }
  mk('image', 'Inserisci foto').onclick = () => $('imageInput').click();
  if (isTouchDevice()) {
    const sep = document.createElement('span'); sep.className = 'vsep'; row.appendChild(sep);
    mk('hand', 'Scrivi col dito', 'toggle').onclick = () => {
      prefs.fingerDraws = !fingerDraws(); savePrefs(); refreshToolbar();
      toast(fingerDraws() ? 'Ora il dito scrive (scorri con due dita)' : 'Ora il dito scorre le pagine');
    };
  }
  $('imageInput').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) insertImages(f); };
  $('backBtn').onclick = closeEditor;
  $('undoBtn').onclick = undo;
  $('redoBtn').onclick = redo;
  $('moreBtn').onclick = moreMenu;
  $('zoomIn').onclick = () => setZoom(prefs.zoom * 1.25);
  $('zoomOut').onclick = () => setZoom(prefs.zoom / 1.25);
  setupDock();
  refreshToolbar();
}

// ============ barra spostabile (in alto, in basso, a sinistra, a destra) ============
const DOCKS = ['top', 'bottom', 'left', 'right'];
function applyDock() {
  const panel = $('panel');
  if (!DOCKS.includes(prefs.dock)) prefs.dock = 'top';
  for (const d of DOCKS) {
    panel.classList.toggle('dock-' + d, d === prefs.dock);
    $('editor').classList.toggle('dock-' + d, d === prefs.dock);
  }
}

let dockReady = false;
function setupDock() {
  applyDock();
  if (dockReady) return;
  dockReady = true;
  const panel = $('panel'), grip = $('grip');
  grip.addEventListener('pointerdown', e => {
    e.preventDefault();
    const r = panel.getBoundingClientRect();
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    try { grip.setPointerCapture(e.pointerId); } catch {}
    panel.classList.add('dragging');
    Object.assign(panel.style, { left: r.left + 'px', top: r.top + 'px', right: 'auto', bottom: 'auto' });
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      panel.style.left = ev.clientX - ox + 'px';
      panel.style.top = ev.clientY - oy + 'px';
    };
    const up = ev => {
      if (ev.pointerId !== e.pointerId) return;
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      panel.classList.remove('dragging');
      panel.style.left = panel.style.top = panel.style.right = panel.style.bottom = '';
      // aggancia al lato più vicino a dove l'hai lasciata
      const W = window.innerWidth, H = window.innerHeight;
      const x = ev.clientX / W, y = ev.clientY / H;
      const dist = { top: y, bottom: 1 - y, left: x * 1.4, right: (1 - x) * 1.4 };
      const dock = Object.entries(dist).sort((p, q) => p[1] - q[1])[0][0];
      if (dock !== prefs.dock) {
        prefs.dock = dock; savePrefs();
        applyDock();
        if (note) setZoom(prefs.zoom);
      } else applyDock();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
}

function currentColor(tool = prefs.tool) {
  const cfg = TOOLS[tool];
  return cfg && cfg.colors.length ? cfg.colors[prefs.color[tool]] || cfg.colors[0] : null;
}

function refreshToolbar() {
  const tool = prefs.tool;
  document.querySelectorAll('#toolRow .tool').forEach(b => {
    const k = b.dataset.tool;
    if (k === 'hand') { b.classList.toggle('on', fingerDraws()); return; }
    b.classList.toggle('on', k === tool);
    const c = currentColor(k);
    if (c) b.style.setProperty('--tc', c);
  });
  const cfg = TOOLS[tool];
  const colors = $('colors');
  colors.innerHTML = '';
  cfg.colors.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (prefs.color[tool] === i ? ' on' : '') + (LIGHT.has(c) ? ' light' : '');
    b.innerHTML = `<i style="background:${c}">${CHECK}</i>`;
    b.setAttribute('aria-label', 'colore');
    b.onclick = () => { prefs.color[tool] = i; savePrefs(); refreshToolbar(); };
    colors.appendChild(b);
  });
  const sizes = $('sizes');
  sizes.innerHTML = '';
  cfg.sizes.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'size' + (prefs.size[tool] === i ? ' on' : '');
    const d = cfg.dots[i];
    const style = tool === 'eraser' ? 'background:#fff;border:1.5px solid #3b3f45'
      : tool === 'hl' ? `background:${currentColor()};border-radius:3px;width:${d}px;height:${Math.round(d * 1.3)}px`
      : `background:${currentColor() === '#000000' ? '#3b3f45' : currentColor()}`;
    b.innerHTML = `<i style="width:${d}px;height:${d}px;${style}"></i>`;
    b.setAttribute('aria-label', 'spessore');
    b.onclick = () => { prefs.size[tool] = i; savePrefs(); refreshToolbar(); };
    sizes.appendChild(b);
  });
  colors.hidden = !cfg.colors.length;
  sizes.hidden = !cfg.sizes.length;
  $('optSep').hidden = !(cfg.colors.length && cfg.sizes.length);
  $('optHint').textContent = cfg.hint || '';
  $('optHint').hidden = !cfg.hint;
  $('panel').classList.toggle('no-opts', !cfg.colors.length && !cfg.sizes.length && !cfg.hint);
  if (pagesEl) pagesEl.classList.toggle('finger-draws', fingerDraws());
  $('undoBtn').disabled = !undoStack.length;
  $('redoBtn').disabled = !redoStack.length;
  $('zoomLabel').textContent = Math.round(prefs.zoom * 100) + '%';
}

async function moreMenu() {
  const v = await choose(note.title, [
    { label: 'Rinomina', icon: '✏️', value: 'rename' },
    { label: 'Aggiungi pagina in fondo', icon: '➕', value: 'add' },
    { label: 'Aggiungi pagina dopo questa', icon: '↧', value: 'addHere' },
    { label: 'Esporta PDF', icon: '⬆️', value: 'export', sub: 'Con le tue scritte, da salvare o condividere' },
    { label: 'Elimina questa pagina', icon: '🗑', value: 'delPage', danger: true, sub: `Pagina ${currentPageIndex() + 1} di ${note.pages.length}` },
  ]);
  if (v === 'rename') {
    const r = await ask('Rinomina', { value: note.title, ok: 'Salva' });
    if (r) { note.title = r.text; markDirty(); }
  } else if (v === 'add') addPage(note.pages.length);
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
  if (!(await confirmBox(`Eliminare la pagina ${index + 1}?`, 'Anche le scritte e le foto su questa pagina vengono cancellate.', 'Elimina pagina'))) return;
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
  const box = pagesEl.getBoundingClientRect();
  const mid = box.top + box.height / 2;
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
  clearSelection();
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
    const imgs = document.createElement('div'); imgs.className = 'imgs';
    const ic = document.createElement('canvas'); ic.className = 'ink';
    ic.dataset.id = page.id;
    const no = document.createElement('span'); no.className = 'pno'; no.textContent = `${i + 1}/${note.pages.length}`;
    el.append(bg, imgs, ic, no);
    innerEl.appendChild(el);
    views.set(page.id, { page, el, bg, imgs, imgEls: new Map(), ink: ic, rendered: false, task: null, visible: false, k: 1 });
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
  const cs = getComputedStyle(pagesEl);
  const avail = Math.min(pagesEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), 980);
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
  if (sel) positionSel();
  refreshToolbar();
}

function pixelRatio(page) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const max = Math.sqrt(MAX_CANVAS_PX / (page.w * page.h));
  return Math.min(scale * dpr, max);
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
  v.imgs.innerHTML = '';
  v.imgEls.clear();
}

function redrawInk(v) {
  if (!v.rendered || !v.ink.width) return;
  const ctx = v.ink.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, v.ink.width, v.ink.height);
  ctx.setTransform(v.k, 0, 0, v.k, 0, 0);
  drawInk(ctx, ink[v.page.id] || []);
  syncImages(v);
}

// ============ foto ============
function imageURL(src) {
  if (!urlCache.has(src)) {
    urlCache.set(src, db.get('files', imgKey(note.id, src)).then(buf => (buf ? URL.createObjectURL(new Blob([buf])) : null)));
  }
  return urlCache.get(src);
}

function syncImages(v) {
  if (!v.rendered) return;
  const items = (ink[v.page.id] || []).filter(i => i.t === 'img');
  const seen = new Set();
  for (const it of items) {
    seen.add(it.id);
    let el = v.imgEls.get(it.id);
    if (!el) {
      el = document.createElement('img');
      el.alt = '';
      el.draggable = false;
      v.imgEls.set(it.id, el);
      imageURL(it.src).then(u => { if (u) el.src = u; });
    }
    v.imgs.appendChild(el); // mantiene l'ordine di sovrapposizione
    el.style.left = (it.x / v.page.w) * 100 + '%';
    el.style.top = (it.y / v.page.h) * 100 + '%';
    el.style.width = (it.w / v.page.w) * 100 + '%';
    el.style.height = (it.h / v.page.h) * 100 + '%';
  }
  for (const [id, el] of v.imgEls) if (!seen.has(id)) { el.remove(); v.imgEls.delete(id); }
}

async function prepareImage(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  const png = file.type === 'image/png' || file.type === 'image/gif';
  const blob = await new Promise(r => c.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.86));
  const out = { buf: await blob.arrayBuffer(), w: c.width, h: c.height };
  c.width = c.height = 0;
  return out;
}

async function insertImages(files) {
  const page = note.pages[currentPageIndex()];
  const v = views.get(page.id);
  // centro della parte di pagina visibile sullo schermo
  const pr = v.el.getBoundingClientRect(), cr = pagesEl.getBoundingClientRect();
  const top = Math.max(pr.top, cr.top + 60), bottom = Math.min(pr.bottom, cr.bottom);
  const cy = bottom > top ? ((top + bottom) / 2 - pr.top) / scale : page.h / 2;
  const cx = page.w / 2;
  const ops = [], added = [];
  toast('Inserisco la foto…', 30000);
  for (let i = 0; i < files.length; i++) {
    try {
      const { buf, w, h } = await prepareImage(files[i]);
      const src = uid();
      await db.put('files', buf, imgKey(note.id, src));
      const iw = Math.min(page.w * 0.6, (page.h * 0.45 * w) / h);
      const ih = (iw * h) / w;
      const it = {
        t: 'img', id: uid(), src, w: iw, h: ih,
        x: Math.max(0, Math.min(page.w - iw, cx - iw / 2 + i * 18)),
        y: Math.max(0, Math.min(page.h - ih, cy - ih / 2 + i * 18)),
      };
      ink[page.id].push(it);
      ops.push({ op: 'add', pageId: page.id, s: it });
      added.push(it);
    } catch (e) {
      console.error(e);
      toast('Questa immagine non si riesce ad aprire', 3500);
    }
  }
  if (!ops.length) return;
  toast(added.length > 1 ? 'Foto inserite: trascinale o ridimensionale' : 'Foto inserita: trascinala o ridimensionala dall\'angolo');
  pushUndo(ops);
  redrawInk(v);
  prefs.tool = 'lasso'; savePrefs();
  refreshToolbar();
  showSelection(v, added);
}

// ============ selezione (lazo) ============
function boundsOf(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    if (it.t === 'img') {
      x0 = Math.min(x0, it.x); y0 = Math.min(y0, it.y); x1 = Math.max(x1, it.x + it.w); y1 = Math.max(y1, it.y + it.h);
    } else {
      const r = it.w / 2;
      for (let j = 0; j < it.p.length; j += 3) {
        x0 = Math.min(x0, it.p[j] - r); y0 = Math.min(y0, it.p[j + 1] - r);
        x1 = Math.max(x1, it.p[j] + r); y1 = Math.max(y1, it.p[j + 1] + r);
      }
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function showSelection(v, items) {
  clearSelection();
  if (!items.length) return;
  const el = document.createElement('div');
  el.className = 'sel';
  el.innerHTML = '<div class="sel-bar"><button data-a="dup">Duplica</button><button data-a="front">In primo piano</button><button data-a="del">Elimina</button></div><div class="sel-handle"></div>';
  v.el.appendChild(el);
  sel = { v, items, el };
  if (!items.some(i => i.t === 'img')) el.querySelector('[data-a="front"]').remove();
  el.querySelectorAll('.sel-bar button').forEach(b => {
    b.onpointerdown = e => e.stopPropagation();
    b.onclick = e => { e.stopPropagation(); selectionAction(b.dataset.a); };
  });
  el.addEventListener('pointerdown', onSelDown);
  positionSel();
}

function positionSel() {
  if (!sel) return;
  const b = boundsOf(sel.items);
  sel.box = b;
  const pad = 6;
  Object.assign(sel.el.style, {
    left: b.x * scale - pad + 'px', top: b.y * scale - pad + 'px',
    width: b.w * scale + pad * 2 + 'px', height: b.h * scale + pad * 2 + 'px',
  });
  sel.el.classList.toggle('low', b.y * scale < 60);
}

function clearSelection() {
  if (sel) { sel.el.remove(); sel = null; }
}

const snapshot = it => (it.t === 'img' ? { x: it.x, y: it.y, w: it.w, h: it.h } : { p: it.p.slice(), w: it.w });
function restore(it, s) {
  if (it.t === 'img') Object.assign(it, s);
  else { it.p = s.p.slice(); it.w = s.w; }
}

function onSelDown(e) {
  if (!sel || e.target.closest('.sel-bar')) return;
  e.preventDefault();
  e.stopPropagation();
  const s = sel;
  const mode = e.target.classList.contains('sel-handle') ? 'scale' : 'move';
  const rect = s.v.el.getBoundingClientRect();
  const pt = ev => ({ x: (ev.clientX - rect.left) / scale, y: (ev.clientY - rect.top) / scale });
  const start = pt(e);
  const orig = s.items.map(snapshot);
  const box0 = { ...s.box };
  try { s.el.setPointerCapture(e.pointerId); } catch {}
  let frame = 0, moved = false;
  const move = ev => {
    if (ev.pointerId !== e.pointerId) return;
    ev.preventDefault();
    const p = pt(ev);
    moved = true;
    if (mode === 'move') {
      const dx = p.x - start.x, dy = p.y - start.y;
      s.items.forEach((it, i) => {
        const o = orig[i];
        if (it.t === 'img') { it.x = o.x + dx; it.y = o.y + dy; }
        else for (let j = 0; j < it.p.length; j += 3) { it.p[j] = o.p[j] + dx; it.p[j + 1] = o.p[j + 1] + dy; }
      });
    } else {
      const k = Math.max(0.08, (p.x - box0.x + p.y - box0.y) / (box0.w + box0.h));
      const ax = box0.x, ay = box0.y;
      s.items.forEach((it, i) => {
        const o = orig[i];
        if (it.t === 'img') { it.x = ax + (o.x - ax) * k; it.y = ay + (o.y - ay) * k; it.w = o.w * k; it.h = o.h * k; }
        else {
          for (let j = 0; j < it.p.length; j += 3) { it.p[j] = ax + (o.p[j] - ax) * k; it.p[j + 1] = ay + (o.p[j + 1] - ay) * k; }
          it.w = o.w * k;
        }
      });
    }
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; redrawInk(s.v); positionSel(); });
  };
  const up = ev => {
    if (ev.pointerId !== e.pointerId) return;
    s.el.removeEventListener('pointermove', move);
    s.el.removeEventListener('pointerup', up);
    s.el.removeEventListener('pointercancel', up);
    cancelAnimationFrame(frame); frame = 0;
    redrawInk(s.v); positionSel();
    if (moved) {
      pushUndo([{ op: 'xf', pageId: s.v.page.id, items: s.items, before: orig, after: s.items.map(snapshot) }]);
    }
  };
  s.el.addEventListener('pointermove', move);
  s.el.addEventListener('pointerup', up);
  s.el.addEventListener('pointercancel', up);
}

function selectionAction(a) {
  if (!sel) return;
  const { v, items } = sel;
  const list = ink[v.page.id];
  if (a === 'del') {
    const ops = [];
    for (const it of items) {
      const i = list.indexOf(it);
      if (i >= 0) { list.splice(i, 1); ops.push({ op: 'del', pageId: v.page.id, s: it, i }); }
    }
    clearSelection();
    pushUndo(ops);
    redrawInk(v);
  } else if (a === 'dup') {
    const copies = items.map(it => {
      const c = JSON.parse(JSON.stringify(it));
      if (c.t === 'img') { c.id = uid(); c.x += 18; c.y += 18; }
      else for (let j = 0; j < c.p.length; j += 3) { c.p[j] += 18; c.p[j + 1] += 18; }
      return c;
    });
    const ops = copies.map(c => { list.push(c); return { op: 'add', pageId: v.page.id, s: c }; });
    pushUndo(ops);
    redrawInk(v);
    showSelection(v, copies);
  } else if (a === 'front') {
    // porta le foto sopra le altre foto
    const ops = [];
    for (const it of items) {
      if (it.t !== 'img') continue;
      const i = list.indexOf(it);
      list.splice(i, 1); ops.push({ op: 'del', pageId: v.page.id, s: it, i });
      list.push(it); ops.push({ op: 'add', pageId: v.page.id, s: it });
    }
    pushUndo(ops);
    redrawInk(v);
  }
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function finishLasso(a) {
  const poly = a.lasso;
  const list = ink[a.v.page.id];
  let w = 0, h = 0;
  if (poly.length >= 4) {
    const xs = poly.filter((_, i) => i % 2 === 0), ys = poly.filter((_, i) => i % 2 === 1);
    w = Math.max(...xs) - Math.min(...xs); h = Math.max(...ys) - Math.min(...ys);
  }
  if (w < 8 && h < 8) {
    // tocco semplice: seleziona la foto sotto il dito/Pencil
    const [x, y] = poly;
    for (let i = list.length - 1; i >= 0; i--) {
      const it = list[i];
      if (it.t === 'img' && x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h) { showSelection(a.v, [it]); return; }
    }
    return;
  }
  const picked = list.filter(it => {
    if (it.t === 'img') return pointInPoly(it.x + it.w / 2, it.y + it.h / 2, poly);
    let inside = 0, n = 0;
    for (let j = 0; j < it.p.length; j += 3) { n++; if (pointInPoly(it.p[j], it.p[j + 1], poly)) inside++; }
    return n && inside / n >= 0.5;
  });
  showSelection(a.v, picked);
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
    if (!e.target.closest || !e.target.closest('.page')) return;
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
    if ($('editor').hidden || !note || !$('sheet').hidden) return;
    if ((e.key === 'Backspace' || e.key === 'Delete') && sel) { e.preventDefault(); selectionAction('del'); return; }
    if (e.key === 'Escape') { clearSelection(); return; }
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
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

function liveCanvas(v) {
  const c = document.createElement('canvas');
  c.className = 'live';
  c.width = v.ink.width; c.height = v.ink.height;
  v.el.appendChild(c);
  return c;
}

function onDown(e) {
  const canvas = e.target;
  if (!canvas.classList || !canvas.classList.contains('ink')) return;
  if (e.pointerType === 'touch' && !fingerDraws()) return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2) {
      if (active && active.touch) cancelActive(); // era l'inizio di uno scorrimento, non un tratto
      twoFinger = midpoint();
      return;
    }
  }
  if (active) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.pointerType === 'pen' && prefs.fingerDraws === null && isTouchDevice()) {
    prefs.fingerDraws = false; savePrefs(); refreshToolbar(); // c'è una Pencil: il dito scorre
  }
  const v = views.get(canvas.dataset.id);
  if (!v || !v.rendered) return;
  e.preventDefault();
  clearSelection();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const a = { pointerId: e.pointerId, v, rect: canvas.getBoundingClientRect(), ops: [], touch: e.pointerType === 'touch' };
  active = a;
  const tool = prefs.tool;
  const cfg = TOOLS[tool];
  const pt = pointFromEvent(e, a);
  if (tool === 'eraser') {
    a.eraser = cfg.sizes[prefs.size.eraser] / 2;
    a.last = pt;
    eraseAt(a, pt, pt);
  } else if (tool === 'lasso') {
    a.lasso = [pt[0], pt[1]];
    a.live = liveCanvas(v);
  } else {
    a.stroke = { t: tool === 'pencil' ? 'pc' : tool, c: cfg.colors[prefs.color[tool]] || cfg.colors[0], w: cfg.sizes[prefs.size[tool]], p: [] };
    a.drawn = 1;
    if (tool !== 'pen') a.live = liveCanvas(v);
    addPoint(a, pt);
    drawLive(a);
  }
}

function cancelActive() {
  const a = active;
  active = null;
  if (a.live) a.live.remove();
  if (a.ops.length) pushUndo(a.ops);
  redrawInk(a.v);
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
    else if (a.lasso) a.lasso.push(pt[0], pt[1]);
    else addPoint(a, pt);
  }
  drawLive(a);
}

function onUp(e) {
  if (touches.delete(e.pointerId) && touches.size < 2) twoFinger = null;
  const a = active;
  if (!a || e.pointerId !== a.pointerId) return;
  active = null;
  if (a.live) a.live.remove();
  if (a.lasso) { redrawInk(a.v); finishLasso(a); return; }
  if (a.stroke && a.stroke.p.length) {
    ink[a.v.page.id].push(a.stroke);
    a.ops.push({ op: 'add', pageId: a.v.page.id, s: a.stroke });
  }
  if (a.ops.length) pushUndo(a.ops);
  redrawInk(a.v);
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

function drawLive(a) {
  const v = a.v;
  if (a.eraser) return;
  if (a.live) {
    // evidenziatore, matita e lazo: ridisegnati su un foglio trasparente sopra la pagina
    if (a.frame) return;
    a.frame = requestAnimationFrame(() => {
      a.frame = 0;
      if (active !== a) return;
      const ctx = a.live.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, a.live.width, a.live.height);
      ctx.setTransform(v.k, 0, 0, v.k, 0, 0);
      if (a.lasso) {
        const p = a.lasso;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
        ctx.fillStyle = 'rgba(91,141,239,.08)';
        ctx.fill();
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.4 / scale * 1.2;
        ctx.strokeStyle = '#5b8def';
        ctx.stroke();
      } else drawStroke(ctx, a.stroke);
    });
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

/** Cancella i tratti toccati dalla gomma lungo il movimento da p0 a p1 (le foto no). */
function eraseAt(a, p0, p1) {
  const list = ink[a.v.page.id];
  let changed = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    if (s.t === 'img') continue;
    const r = a.eraser + s.w / 2;
    const p = s.p;
    let hit = false;
    for (let j = 0; j < p.length && !hit; j += 3) {
      if (distToSeg(p[j], p[j + 1], p0[0], p0[1], p1[0], p1[1]) <= r) hit = true;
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
function pushUndo(ops) {
  if (!ops.length) return;
  undoStack.push(ops);
  if (undoStack.length > 300) undoStack.shift();
  redoStack = [];
  markDirty();
  refreshToolbar();
}

function applyOps(ops, reverse) {
  const touched = new Set();
  const seq = reverse ? [...ops].reverse() : ops;
  for (const o of seq) {
    const list = ink[o.pageId];
    if (!list) continue;
    touched.add(o.pageId);
    if (o.op === 'xf') {
      o.items.forEach((it, i) => restore(it, reverse ? o.before[i] : o.after[i]));
      continue;
    }
    const isAdd = (o.op === 'add') !== reverse;
    if (isAdd) {
      if (o.op === 'del') list.splice(Math.min(o.i, list.length), 0, o.s); else list.push(o.s);
    } else {
      const idx = list.lastIndexOf(o.s);
      if (idx >= 0) list.splice(idx, 1);
    }
  }
  clearSelection();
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
