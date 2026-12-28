// Configs and saves live in this browser's IndexedDB (localStorage is too small for 25 portraits).
import type { Config, Save } from './types.ts';

interface Stores { configs: Config; saves: Save }

let opening: Promise<IDBDatabase> | null = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('slopgame', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('configs', { keyPath: 'id' });
      req.result.createObjectStore('saves', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run<T>(store: keyof Stores, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export async function list<K extends keyof Stores>(store: K): Promise<Stores[K][]> {
  const all = await run<Stores[K][]>(store, 'readonly', (s) => s.getAll());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function put<K extends keyof Stores>(store: K, item: Stores[K]) {
  item.updatedAt = Date.now();
  await run(store, 'readwrite', (s) => s.put(item));
}

export async function remove(store: keyof Stores, id: string) {
  await run(store, 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
}
