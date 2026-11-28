// Збереження даних у пам'яті браузера (IndexedDB)
const DB_NAME = 'kartochki';
const DB_VER = 1;
let dbPromise;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('folders', { keyPath: 'id' });
        const w = d.createObjectStore('words', { keyPath: 'id' });
        w.createIndex('folderId', 'folderId');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbPromise;
}

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function store(name, mode = 'readonly') {
  const d = await openDB();
  return d.transaction(name, mode).objectStore(name);
}

const DB = {
  async all(name) { return req((await store(name)).getAll()); },
  async get(name, id) { return req((await store(name)).get(id)); },
  async put(name, obj) { return req((await store(name, 'readwrite')).put(obj)); },
  async del(name, id) { return req((await store(name, 'readwrite')).delete(id)); },
  async wordsIn(folderId) {
    return req((await store('words')).index('folderId').getAll(folderId));
  },
  // Зберігає багато записів за один раз (для імпорту)
  async putMany(name, arr) {
    const d = await openDB();
    const tx = d.transaction(name, 'readwrite');
    const st = tx.objectStore(name);
    arr.forEach(o => st.put(o));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  // Видаляє папку разом з усіма її словами
  async deleteFolder(id) {
    const d = await openDB();
    const tx = d.transaction(['folders', 'words'], 'readwrite');
    tx.objectStore('folders').delete(id);
    const cur = tx.objectStore('words').index('folderId').openCursor(IDBKeyRange.only(id));
    cur.onsuccess = () => {
      const c = cur.result;
      if (c) { c.delete(); c.continue(); }
    };
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
