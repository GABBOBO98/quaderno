// Backup completo in un unico file (.quaderno, formato JSON).
import { db } from './db.js';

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
  const parts = ['{"app":"quaderno","version":1,"subjects":', JSON.stringify(subjects), ',"notes":['];
  notes.forEach((n, i) => {
    parts.push((i ? ',' : '') + '{"note":', JSON.stringify(n));
    parts.push(',"ink":', null, ',"file":', null, '}');
  });
  parts.push(']}');
  // riempio inchiostro e PDF un appunto alla volta per non esaurire la memoria
  let slot = 0;
  for (const n of notes) {
    while (parts[slot] !== null) slot++;
    parts[slot] = JSON.stringify((await db.get('ink', n.id)) || {});
    while (parts[slot] !== null) slot++;
    const f = n.type === 'pdf' ? await db.get('files', n.id) : null;
    parts[slot] = f ? JSON.stringify(await bufToBase64(f)) : 'null';
  }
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
    await db.put('ink', item.ink || {}, n.id);
    await db.put('notes', n);
    count++;
  }
  return count;
}
