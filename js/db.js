// Archivio locale (IndexedDB): tutto resta sul dispositivo.
// subjects: materie · notes: quaderni · files: PDF originali (per id quaderno) · ink: tratti (per id quaderno)
const DB_NAME = 'quaderno';
const VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore('subjects', { keyPath: 'id' });
        d.createObjectStore('notes', { keyPath: 'id' });
        d.createObjectStore('files');
        d.createObjectStore('ink');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(store, mode, fn) {
  return open().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Salvataggio annullato'));
  }));
}

export const db = {
  all: store => run(store, 'readonly', s => s.getAll()),
  keys: store => run(store, 'readonly', s => s.getAllKeys()),
  get: (store, key) => run(store, 'readonly', s => s.get(key)),
  put: (store, value, key) => run(store, 'readwrite', s => (key === undefined ? s.put(value) : s.put(value, key))),
  del: (store, key) => run(store, 'readwrite', s => s.delete(key)),
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
