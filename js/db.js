/* IndexedDB tipis: satu helper transaksi supaya perubahan multi-store (penjualan + mutasi stok + antrean)
   bersifat atomik — jika satu langkah gagal, semuanya dibatalkan. */
const DB_NAME = 'tokokita';
const DB_VERSION = 2;   // v2: suppliers, purchases
const KEY_PATHS = {
  meta: 'key', categories: 'id', products: 'id', sales: 'id', stockMovements: 'id',
  expenses: 'id', cashAccounts: 'id', cashMovements: 'id', queue: 'id', auditLog: 'id', cloud: 'key', suppliers: 'id', purchases: 'id',
};

let dbPromise = null;

export function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, keyPath] of Object.entries(KEY_PATHS)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const wrap = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/* fn menerima {get, put, all, del}; lempar error di dalam fn untuk membatalkan seluruh transaksi. */
export async function tx(storeNames, fn, mode = 'readwrite') {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    const api = {
      get: (s, k) => wrap(t.objectStore(s).get(k)),
      put: (s, v) => wrap(t.objectStore(s).put(v)),
      all: (s) => wrap(t.objectStore(s).getAll()),
      del: (s, k) => wrap(t.objectStore(s).delete(k)),
      clear: (s) => wrap(t.objectStore(s).clear()),
    };
    let out;
    Promise.resolve()
      .then(() => fn(api))
      .then((v) => { out = v; })
      .catch((e) => { try { t.abort(); } catch (_) { /* sudah selesai */ } reject(e); });
    t.oncomplete = () => resolve(out);
    t.onabort = () => reject(t.error || new Error('Transaksi dibatalkan'));
  });
}

export const get = (store, key) => tx([store], (t) => t.get(store, key), 'readonly');
export const all = (store) => tx([store], (t) => t.all(store), 'readonly');
export const put = (store, value) => tx([store], (t) => t.put(store, value));

export const ALL_STORES = Object.keys(KEY_PATHS);
