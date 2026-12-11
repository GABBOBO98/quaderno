// Esporta un appunto in PDF: le pagine originali del PDF restano vettoriali,
// le scritte vengono aggiunte sopra come immagine trasparente ad alta risoluzione.
import { db } from './db.js';
import { openPdf, renderPageCanvas } from './render.js';

const EXPORT_SCALE = 2.5; // pixel per punto pagina (~180 dpi)

function canvasToPng(c) {
  return new Promise(resolve => c.toBlob(b => b.arrayBuffer().then(resolve), 'image/png'));
}

export async function exportNotePdf(note) {
  const { PDFDocument } = await import('../vendor/pdf-lib.esm.min.js');
  const ink = (await db.get('ink', note.id)) || {};
  const out = await PDFDocument.create();
  out.setTitle(note.title);
  out.setCreator('Quaderno');

  let src = null, srcBytes = null, pdfDoc = null;
  if (note.type === 'pdf') {
    srcBytes = await db.get('files', note.id);
    if (srcBytes) src = await PDFDocument.load(srcBytes.slice(0), { ignoreEncryption: true });
  }

  for (const page of note.pages) {
    const strokes = ink[page.id] || [];
    if (page.type === 'pdf' && src) {
      const [copied] = await out.copyPages(src, [page.n - 1]);
      out.addPage(copied);
      if (!strokes.length) continue;
      const rot = ((copied.getRotation().angle % 360) + 360) % 360;
      if (rot !== 0) {
        // pagina ruotata: la ricreo come immagine per non sbagliare l'orientamento
        if (!pdfDoc) pdfDoc = await openPdf(srcBytes);
        out.removePage(out.getPageCount() - 1);
        const c = await renderPageCanvas(page, strokes, pdfDoc, EXPORT_SCALE, { noteId: note.id });
        const img = await out.embedPng(await canvasToPng(c));
        c.width = c.height = 0;
        out.addPage([page.w, page.h]).drawImage(img, { x: 0, y: 0, width: page.w, height: page.h });
        continue;
      }
      const c = await renderPageCanvas(page, strokes, null, EXPORT_SCALE, { background: false, noteId: note.id });
      const img = await out.embedPng(await canvasToPng(c));
      c.width = c.height = 0;
      const box = copied.getCropBox();
      copied.drawImage(img, { x: box.x, y: box.y, width: box.width, height: box.height });
    } else {
      const c = await renderPageCanvas(page, strokes, null, EXPORT_SCALE, { noteId: note.id });
      const img = await out.embedPng(await canvasToPng(c));
      c.width = c.height = 0;
      out.addPage([page.w, page.h]).drawImage(img, { x: 0, y: 0, width: page.w, height: page.h });
    }
  }
  if (pdfDoc) pdfDoc.destroy();
  const bytes = await out.save();
  return new Blob([bytes], { type: 'application/pdf' });
}
