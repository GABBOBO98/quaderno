// Disegno condiviso: carta, tratti, PDF. Le coordinate sono in "punti pagina" (come nei PDF).
if (!Promise.withResolvers) {
  Promise.withResolvers = function () {
    let resolve, reject;
    const promise = new this((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}

import { db } from './db.js';

export const A4 = { w: 595, h: 842 };

/** Chiave delle foto inserite negli appunti, dentro l'archivio dei file. */
export const imgKey = (noteId, src) => `img:${noteId}:${src}`;

export async function loadBitmap(noteId, src) {
  const buf = await db.get('files', imgKey(noteId, src));
  if (!buf) return null;
  try { return await createImageBitmap(new Blob([buf])); } catch { return null; }
}
export const PAPERS = {
  blank: 'Bianca',
  lined: 'A righe',
  grid: 'A quadretti',
  dots: 'A puntini',
};

let pdfjsPromise;
export function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdf.min.mjs').then(lib => {
      lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    });
  }
  return pdfjsPromise;
}

export async function openPdf(bytes) {
  const lib = await pdfjs();
  // pdf.js "consuma" il buffer: gli passiamo una copia
  return lib.getDocument({ data: new Uint8Array(bytes.slice(0)), isEvalSupported: false }).promise;
}

/** Disegna lo sfondo carta. ctx è già scalato in punti pagina. */
export function drawPaper(ctx, page) {
  const { w, h } = page;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  const paper = page.paper || 'blank';
  if (paper === 'lined') {
    ctx.strokeStyle = '#c9dcf2';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let y = 80; y < h - 20; y += 24) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    ctx.strokeStyle = '#f0b4b4';
    ctx.beginPath(); ctx.moveTo(62, 0); ctx.lineTo(62, h); ctx.stroke();
  } else if (paper === 'grid') {
    ctx.strokeStyle = '#dfe3e8';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    for (let x = 14; x < w; x += 17) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 14; y < h; y += 17) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
  } else if (paper === 'dots') {
    ctx.fillStyle = '#c6cbd1';
    for (let x = 18; x < w; x += 18) for (let y = 18; y < h; y += 18) ctx.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
  }
}

const pw = (s, p) => s.w * (0.35 + 0.9 * p); // spessore penna secondo la pressione

// Matita: grana irregolare, come la grafite sulla carta
const patterns = new Map();
function pencilPattern(color) {
  if (patterns.has(color)) return patterns.get(color);
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const img = x.createImageData(64, 64);
  const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b;
    img.data[i + 3] = Math.random() < 0.72 ? 150 + Math.random() * 105 : Math.random() * 90;
  }
  x.putImageData(img, 0, 0);
  const pat = x.createPattern(c, 'repeat');
  if (pat.setTransform && window.DOMMatrix) pat.setTransform(new DOMMatrix([0.3, 0, 0, 0.3, 0, 0]));
  patterns.set(color, pat);
  return pat;
}

function smoothPath(ctx, p, n) {
  ctx.beginPath();
  ctx.moveTo(p[0], p[1]);
  if (n === 1) { ctx.lineTo(p[0] + 0.1, p[1]); return; }
  for (let i = 1; i < n - 1; i++) {
    const x = p[i * 3], y = p[i * 3 + 1];
    ctx.quadraticCurveTo(x, y, (x + p[i * 3 + 3]) / 2, (y + p[i * 3 + 4]) / 2);
  }
  ctx.lineTo(p[(n - 1) * 3], p[(n - 1) * 3 + 1]);
}

/** Disegna un tratto. ctx scalato in punti pagina. */
export function drawStroke(ctx, s) {
  const p = s.p;
  if (!p) return;
  const n = p.length / 3;
  if (!n) return;
  if (s.t === 'pc') {
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = pencilPattern(s.c);
    ctx.lineWidth = s.w;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    smoothPath(ctx, p, n);
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (s.t === 'hl') {
    ctx.save();
    ctx.globalAlpha = 0.33;
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = s.c;
    ctx.lineWidth = s.w;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    if (n === 1) ctx.lineTo(p[0] + 0.1, p[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(p[i * 3], p[i * 3 + 1]);
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.strokeStyle = s.c;
  ctx.fillStyle = s.c;
  if (n === 1) {
    ctx.beginPath();
    ctx.arc(p[0], p[1], pw(s, p[2]) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  drawPenSegments(ctx, s, 1, n);
}

/** Disegna i segmenti di penna da i0 a n-1 (curve morbide tra i punti medi). */
export function drawPenSegments(ctx, s, i0, n) {
  const p = s.p;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = s.c;
  for (let i = Math.max(1, i0); i < n; i++) {
    const x0 = p[(i - 1) * 3], y0 = p[(i - 1) * 3 + 1];
    const x1 = p[i * 3], y1 = p[i * 3 + 1];
    const pr = (p[(i - 1) * 3 + 2] + p[i * 3 + 2]) / 2;
    ctx.lineWidth = pw(s, pr);
    ctx.beginPath();
    if (i === 1) {
      ctx.moveTo(x0, y0);
    } else {
      const xp = p[(i - 2) * 3], yp = p[(i - 2) * 3 + 1];
      ctx.moveTo((xp + x0) / 2, (yp + y0) / 2);
    }
    if (i === n - 1) {
      ctx.quadraticCurveTo(x0, y0, x1, y1);
    } else {
      ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    ctx.stroke();
  }
}

export function drawInk(ctx, strokes) {
  // prima gli evidenziatori (sotto), poi la penna
  for (const s of strokes) if (s.t === 'hl') drawStroke(ctx, s);
  for (const s of strokes) if (s.t !== 'hl' && s.t !== 'img') drawStroke(ctx, s);
}

/**
 * Disegna una pagina completa (sfondo + inchiostro) su un canvas nuovo.
 * scale = pixel per punto pagina.
 */
export async function renderPageCanvas(page, strokes, pdfDoc, scale, { background = true, noteId = null } = {}) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(page.w * scale));
  c.height = Math.max(1, Math.round(page.h * scale));
  const ctx = c.getContext('2d');
  if (background) {
    if (page.type === 'pdf' && pdfDoc) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      const pg = await pdfDoc.getPage(page.n);
      const vp = pg.getViewport({ scale: c.width / page.w });
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    } else {
      ctx.save(); ctx.scale(c.width / page.w, c.height / page.h); drawPaper(ctx, page); ctx.restore();
    }
  }
  ctx.save();
  ctx.scale(c.width / page.w, c.height / page.h);
  for (const it of strokes || []) {
    if (it.t !== 'img' || !noteId) continue;
    const bmp = await loadBitmap(noteId, it.src);
    if (bmp) { ctx.drawImage(bmp, it.x, it.y, it.w, it.h); bmp.close && bmp.close(); }
  }
  drawInk(ctx, strokes || []);
  ctx.restore();
  return c;
}
