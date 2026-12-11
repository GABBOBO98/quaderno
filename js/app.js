import { db, uid } from './db.js';
import { A4, PAPERS, openPdf } from './render.js';
import { choose, ask, confirmBox, toast, shareFile } from './ui.js';
import { openEditor } from './editor.js';
import { exportNotePdf } from './export.js';
import { exportBackup, importBackup } from './backup.js';

const $ = id => document.getElementById(id);
const SUBJECT_COLORS = ['#2f6fde', '#d93a3a', '#1e9e57', '#e88a1a', '#8a4bd6', '#14a3a3', '#d6458f', '#6b6f76'];
const PAPER_ICONS = { blank: '⬜', lined: '📝', grid: '🔲', dots: '⠿' };

let subjects = [];
let notes = [];
let current = 'all'; // 'all' | 'none' | id materia
let query = '';

// ---------- caricamento ----------
async function load() {
  [subjects, notes] = await Promise.all([db.all('subjects'), db.all('notes')]);
  subjects.sort((a, b) => a.name.localeCompare(b.name, 'it'));
  if (current !== 'all' && current !== 'none' && !subjects.some(s => s.id === current)) current = 'all';
  render();
}

function subjectOf(note) { return subjects.find(s => s.id === note.subjectId); }

const fmtDate = ts => new Date(ts).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

// ---------- disegno libreria ----------
function render() {
  const list = $('subjectList');
  list.innerHTML = '';
  const entries = [
    { id: 'all', name: 'Tutti gli appunti', color: '#1f2328', count: notes.length },
    ...subjects.map(s => ({ ...s, count: notes.filter(n => n.subjectId === s.id).length })),
  ];
  const loose = notes.filter(n => !n.subjectId || !subjects.some(s => s.id === n.subjectId)).length;
  if (loose && subjects.length) entries.push({ id: 'none', name: 'Senza materia', color: '#b9b4aa', count: loose });
  for (const e of entries) {
    const b = document.createElement('button');
    b.className = 'subj' + (e.id === current ? ' active' : '');
    b.innerHTML = '<span class="dot"></span><span class="name"></span><span class="count"></span>';
    b.querySelector('.dot').style.background = e.color;
    b.querySelector('.name').textContent = e.name;
    b.querySelector('.count').textContent = e.count;
    b.onclick = () => {
      if (current === e.id && e.id !== 'all' && e.id !== 'none') { subjectMenu(e.id); return; }
      current = e.id;
      $('library').querySelector('.sidebar').classList.remove('open');
      render();
    };
    list.appendChild(b);
  }

  const subj = subjects.find(s => s.id === current);
  $('libTitle').textContent = current === 'all' ? 'Tutti gli appunti' : current === 'none' ? 'Senza materia' : subj.name;

  let shown = notes.filter(n =>
    current === 'all' ? true :
    current === 'none' ? !subjects.some(s => s.id === n.subjectId) :
    n.subjectId === current);
  if (query) shown = shown.filter(n => n.title.toLowerCase().includes(query));
  shown.sort((a, b) => b.updated - a.updated);

  const grid = $('noteGrid');
  grid.innerHTML = '';
  for (const n of shown) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `<button class="thumb"></button><div class="meta"><div><div class="t"></div><div class="d"></div></div><button class="more" aria-label="Opzioni">⋯</button></div>`;
    const thumb = card.querySelector('.thumb');
    if (n.thumb) { const img = new Image(); img.src = n.thumb; img.alt = ''; thumb.appendChild(img); }
    else thumb.textContent = n.type === 'pdf' ? '📄' : '✏️';
    card.querySelector('.t').textContent = n.title;
    const d = card.querySelector('.d');
    const s = subjectOf(n);
    if (s && current === 'all') { const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = s.color; d.appendChild(dot); }
    d.append(`${fmtDate(n.updated)} · ${n.pages.length} pag.`);
    thumb.onclick = () => open(n.id);
    card.querySelector('.t').onclick = () => open(n.id);
    card.querySelector('.more').onclick = () => noteMenu(n);
    grid.appendChild(card);
  }
  $('emptyState').hidden = shown.length > 0;
  $('emptyState').querySelector('.big').textContent = query ? 'Nessun risultato.' : 'Ancora nessun appunto qui.';
}

// ---------- materie ----------
async function addSubject() {
  const color = SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length];
  const r = await ask('Nuova materia', { placeholder: 'Es. Analisi 1', ok: 'Crea', colors: SUBJECT_COLORS, color });
  if (!r) return;
  const s = { id: uid(), name: r.text, color: r.color, created: Date.now() };
  await db.put('subjects', s);
  current = s.id;
  await load();
}

async function subjectMenu(id) {
  const s = subjects.find(x => x.id === id);
  const v = await choose(s.name, [
    { label: 'Rinomina o cambia colore', icon: '✏️', value: 'edit' },
    { label: 'Elimina materia', icon: '🗑', value: 'del', danger: true, sub: 'Gli appunti restano, finiscono in "Senza materia"' },
  ]);
  if (v === 'edit') {
    const r = await ask('Modifica materia', { value: s.name, ok: 'Salva', colors: SUBJECT_COLORS, color: s.color });
    if (r) { s.name = r.text; s.color = r.color; await db.put('subjects', s); await load(); }
  } else if (v === 'del') {
    if (await confirmBox(`Eliminare "${s.name}"?`, 'Gli appunti dentro non vengono cancellati.', 'Elimina materia')) {
      await db.del('subjects', s.id);
      current = 'all';
      await load();
    }
  }
}

// ---------- appunti ----------
function defaultSubject() { return current !== 'all' && current !== 'none' ? current : null; }

async function newNote() {
  const v = await choose('Nuovo', [
    { label: 'Quaderno per scrivere a mano', icon: '✏️', value: 'paper', sub: 'Pagine bianche, a righe, a quadretti o a puntini' },
    { label: 'Importa PDF', icon: '📄', value: 'pdf', sub: 'Slide o dispense su cui scrivere sopra' },
  ]);
  if (v === 'pdf') $('pdfInput').click();
  if (v !== 'paper') return;
  const paper = await choose('Tipo di carta', Object.entries(PAPERS).map(([k, label]) => ({ label, value: k, icon: PAPER_ICONS[k] })));
  if (!paper) return;
  const title = 'Appunti del ' + new Date().toLocaleDateString('it-IT', { day: 'numeric', month: 'long' });
  const note = {
    id: uid(), title, type: 'paper', paper, subjectId: defaultSubject(),
    created: Date.now(), updated: Date.now(),
    pages: [{ id: uid(), type: 'paper', paper, w: A4.w, h: A4.h }],
  };
  await db.put('notes', note);
  await db.put('ink', {}, note.id);
  open(note.id);
}

async function importPdfs(files) {
  let last = null;
  for (const file of files) {
    toast(`Importo "${file.name}"…`, 60000);
    try {
      const bytes = await file.arrayBuffer();
      const doc = await openPdf(bytes);
      const pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
        pages.push({ id: uid(), type: 'pdf', n: i, w: vp.width, h: vp.height });
      }
      doc.destroy();
      const note = {
        id: uid(), title: file.name.replace(/\.pdf$/i, ''), type: 'pdf', paper: 'blank',
        subjectId: defaultSubject(), created: Date.now(), updated: Date.now(), pages,
      };
      await db.put('files', bytes, note.id);
      await db.put('ink', {}, note.id);
      await db.put('notes', note);
      last = note;
    } catch (e) {
      console.error(e);
      toast(`Non riesco ad aprire "${file.name}". È un PDF valido?`, 4000);
      return load();
    }
  }
  toast(files.length > 1 ? `${files.length} PDF importati` : 'PDF importato');
  await load();
  if (files.length === 1 && last) open(last.id);
}

async function noteMenu(n) {
  const v = await choose(n.title, [
    { label: 'Rinomina', icon: '✏️', value: 'rename' },
    { label: 'Sposta in un\'altra materia', icon: '📁', value: 'move' },
    { label: 'Esporta PDF', icon: '⬆️', value: 'export', sub: 'Con le tue scritte, da salvare o condividere' },
    { label: 'Elimina', icon: '🗑', value: 'del', danger: true },
  ]);
  if (v === 'rename') {
    const r = await ask('Rinomina', { value: n.title, ok: 'Salva' });
    if (r) { n.title = r.text; await db.put('notes', n); await load(); }
  } else if (v === 'move') {
    const target = await choose('Sposta in…', [
      ...subjects.map(s => ({ label: s.name, value: s.id, color: s.color })),
      { label: 'Senza materia', value: '__none', icon: '·' },
    ]);
    if (target) { n.subjectId = target === '__none' ? null : target; await db.put('notes', n); await load(); }
  } else if (v === 'export') {
    try {
      toast('Preparo il PDF…', 60000);
      const blob = await exportNotePdf(n);
      toast('PDF pronto');
      await shareFile(blob, safeName(n.title) + '.pdf');
    } catch (e) { console.error(e); toast('Esportazione non riuscita'); }
  } else if (v === 'del') {
    if (await confirmBox(`Eliminare "${n.title}"?`, 'Non si può annullare.')) {
      await Promise.all([db.del('notes', n.id), db.del('ink', n.id), db.del('files', n.id)]);
      const prefix = `img:${n.id}:`;
      for (const k of await db.keys('files')) if (String(k).startsWith(prefix)) await db.del('files', k);
      await load();
    }
  }
}

export const safeName = s => s.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'appunti';

async function open(id) {
  $('library').hidden = true;
  $('editor').hidden = false;
  try {
    await openEditor(id, async () => {
      $('editor').hidden = true;
      $('library').hidden = false;
      await load();
    });
  } catch (e) {
    console.error(e);
    toast('Non riesco ad aprire questo appunto');
    $('editor').hidden = true;
    $('library').hidden = false;
  }
}

// ---------- backup ----------
async function backupMenu() {
  const v = await choose('Backup e ripristino', [
    { label: 'Crea backup', icon: '💾', value: 'out', sub: 'Un file con tutte le materie, i PDF e le scritte. Salvalo su File o iCloud Drive.' },
    { label: 'Ripristina da backup', icon: '♻️', value: 'in', sub: 'Aggiunge gli appunti di un file di backup' },
  ]);
  if (v === 'out') {
    try {
      toast('Preparo il backup…', 60000);
      const blob = await exportBackup();
      toast('Backup pronto');
      const d = new Date().toISOString().slice(0, 10);
      await shareFile(blob, `Quaderno-backup-${d}.quaderno`);
    } catch (e) { console.error(e); toast('Backup non riuscito'); }
  } else if (v === 'in') {
    $('backupInput').click();
  }
}

// ---------- avvio ----------
$('addSubject').onclick = addSubject;
$('newNote').onclick = newNote;
$('backupBtn').onclick = backupMenu;
$('toggleSidebar').onclick = () => $('library').querySelector('.sidebar').classList.toggle('open');
$('search').oninput = e => { query = e.target.value.trim().toLowerCase(); render(); };
$('pdfInput').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) importPdfs(f); };
$('backupInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    toast('Ripristino…', 60000);
    const n = await importBackup(f);
    toast(`Ripristinati ${n} appunti`);
    await load();
  } catch (err) { console.error(err); toast('Questo file non è un backup valido'); }
};

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
load();
