// A small IndexedDB cache of downloaded project files, so a project opens fast and works offline.
// Keyed by Drive file id; each record keeps the md5 it was downloaded at.
const DB = "gpsw";
const STORE = "files";

let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function run(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  }));
}

export const getCached = (key) => run("readonly", (s) => s.get(key));
export const putCached = (key, value) => run("readwrite", (s) => s.put(value, key));
export const deleteCached = (key) => run("readwrite", (s) => s.delete(key));
