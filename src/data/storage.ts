// Characters, configs and saves live in this browser's IndexedDB (localStorage is too small for 25 portraits).
import { defaultWorld, halve } from '../world/biomes.ts';
import { upgraded } from '../minds/stats.ts';
import type { Character, Config, Save, SavedCharacter } from './types.ts';

/** Music is stored once and shared by every config and save that uses it. */
interface Song { id: string; blob: Blob }
interface Stores { configs: Config; saves: Save; characters: SavedCharacter }

let opening: Promise<IDBDatabase> | null = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('slopgame', 3);
    req.onupgradeneeded = () => {
      for (const s of ['configs', 'saves', 'songs', 'characters']) {
        if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' });
      }
    };
    // An older tab of the game would block the upgrade, and this tab must not block a newer one.
    req.onblocked = () => reject(new Error('Close other tabs of this game, then reload.'));
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run<T>(store: keyof Stores | 'songs', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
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
  const people: Character[] = store === 'characters' ? all as SavedCharacter[] : (all as (Config | Save)[]).flatMap((x) => ('config' in x ? x.config : x).contestants);
  for (const c of people) if (c.writing) c.writing = upgraded(c.writing);
  // Configs from before there was a world get the normal one.
  if (store !== 'characters') for (const x of all as (Config | Save)[]) ('config' in x ? x.config : x).world ??= defaultWorld();
  if (store === 'configs') for (const c of all as Config[]) halve(c.world);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function put<K extends keyof Stores>(store: K, item: Stores[K]) {
  item.updatedAt = Date.now();
  await run(store, 'readwrite', (s) => s.put(item));
}

export async function remove(store: keyof Stores, id: string) {
  await run(store, 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
  await dropUnusedSongs();
}

export const putSong = (id: string, blob: Blob) => run('songs', 'readwrite', (s) => s.put({ id, blob } satisfies Song));
export const getSong = async (id: string) => (await run<Song | undefined>('songs', 'readonly', (s) => s.get(id)))?.blob ?? null;

/** Deletes music that no config or save points to any more. */
export async function dropUnusedSongs() {
  const worlds = [...(await list('configs')).map((c) => c.world), ...(await list('saves')).map((s) => s.config.world)];
  const used = new Set(worlds.flatMap((w) => Object.values(w.music).map((t) => t.id)));
  const ids = await run<IDBValidKey[]>('songs', 'readonly', (s) => s.getAllKeys());
  for (const id of ids) if (!used.has(String(id))) await run('songs', 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
}
