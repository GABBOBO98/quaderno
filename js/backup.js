// Backup completo in un unico file (.quaderno, formato JSON).
import { db } from './db.js';
import { imgKey } from './render.js';

function bufToBase64(buf) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([buf]));
  });
}

async function base64ToBuf(b64) {
  const res = await fetch('data:application/octet-stream;base64,' + b64);
  return res.arrayBuffer();
}

export async function exportBackup() {
  const [subjects, notes] = await Promise.all([db.all('subjects'), db.all('notes')]);
  const parts = ['{"app":"quaderno","version":2,"subjects":', JSON.stringify(subjects), ',"notes":['];
  // un appunto alla volta, per non esaurire la memoria
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const ink = (await db.get('ink', n.id)) || {};
    const f = n.type === 'pdf' ? await db.get('files', n.id) : null;
    const images = {};
    for (const list of Object.values(ink)) {
      for (const it of list) {
        if (it.t !== 'img' || images[it.src]) continue;
        const buf = await db.get('files', imgKey(n.id, it.src));
        if (buf) images[it.src] = await bufToBase64(buf);
      }
    }
    parts.push((i ? ',' : '') + '{"note":' + JSON.stringify(n) + ',"ink":' + JSON.stringify(ink)
      + ',"file":' + (f ? JSON.stringify(await bufToBase64(f)) : 'null')
      + ',"images":' + JSON.stringify(images) + '}');
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

export async function importBackup(file) {
  const data = JSON.parse(await file.text());
  if (data.app !== 'quaderno' || !Array.isArray(data.notes)) throw new Error('formato non valido');
  for (const s of data.subjects || []) await db.put('subjects', s);
  let count = 0;
  for (const item of data.notes) {
    const n = item.note;
    if (!n || !n.id || !Array.isArray(n.pages)) continue;
    if (item.file) await db.put('files', await base64ToBuf(item.file), n.id);
    for (const [src, b64] of Object.entries(item.images || {})) await db.put('files', await base64ToBuf(b64), imgKey(n.id, src));
    await db.put('ink', item.ink || {}, n.id);
    await db.put('notes', n);
    count++;
  }
  return count;
}
