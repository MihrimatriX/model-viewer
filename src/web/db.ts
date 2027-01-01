// Tarayıcıda kalıcı kayıtlar: klasör izinleri ve küçük resimler.
type Store = 'roots' | 'loose' | 'thumbs';
const STORES: Store[] = ['roots', 'loose', 'thumbs'];

let opened: Promise<IDBDatabase> | undefined;
const open = () =>
  (opened ??= new Promise((ok, fail) => {
    const r = indexedDB.open('model-viewer', 1);
    r.onupgradeneeded = () => STORES.forEach((s) => r.result.createObjectStore(s));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));

async function run<T>(store: Store, mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((ok, fail) => {
    const r = job(db.transaction(store, mode).objectStore(store));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}

export const read = <T>(store: Store, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key));
export const write = (store: Store, key: string, value: unknown) => run(store, 'readwrite', (s) => s.put(value, key));
export const remove = (store: Store, key: string) => run(store, 'readwrite', (s) => s.delete(key));
export async function entries<T>(store: Store): Promise<[string, T][]> {
  const [keys, values] = await Promise.all([run(store, 'readonly', (s) => s.getAllKeys()), run<T[]>(store, 'readonly', (s) => s.getAll())]);
  return keys.map((k, i) => [String(k), values[i]]);
}
