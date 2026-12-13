// Uploaded files live in the browser's IndexedDB (localStorage is far too small for documents).
// Only api.ts uses this. With a real backend this becomes file storage (e.g. Supabase Storage).
const DB = "qtech-files";
const STORE = "files";
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbp)
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => {
        dbp = null;
        rej(r.error);
      };
    });
  return dbp;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((res, rej) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        let out: T;
        req.onsuccess = () => (out = req.result);
        tx.oncomplete = () => res(out);
        tx.onerror = () => rej(tx.error);
        tx.onabort = () => rej(tx.error);
      }),
  );
}

export interface StoredBlob {
  type: string;
  data: ArrayBuffer;
}
export const putFile = (key: string, v: StoredBlob) => run("readwrite", (s) => s.put(v, key)).then(() => undefined);
export const getFile = (key: string) => run<StoredBlob | undefined>("readonly", (s) => s.get(key));
export const hasFile = (key: string) => run<number>("readonly", (s) => s.count(key)).then((n) => n > 0);
export const deleteFile = (key: string) => run("readwrite", (s) => s.delete(key)).then(() => undefined);
export const deletePrefix = (prefix: string) =>
  run("readwrite", (s) => s.delete(IDBKeyRange.bound(prefix, prefix + "￿"))).then(() => undefined);
export const clearFiles = () => run("readwrite", (s) => s.clear()).then(() => undefined);
