// The characters you keep, separate from any config: putting them into one, and picking a random cast.
import type { Setup } from '../minds/letter.ts';
import type { Character, Config, SavedCharacter } from './types.ts';

/** A copy to put somewhere else. It keeps its id, so the game can tell who is already in. */
export const copyOf = ({ id, name, description, image }: Character): Character => ({ id, name, description, image });

/** Nothing has been filled in yet. */
export const isBlank = (c: Character) => !c.name.trim() && !c.description.trim() && !c.image;

/** Up to `count` different characters who aren't taken yet, in random order. */
export function drawCast(pool: Character[], count: number, taken: string[], random: () => number = Math.random): Character[] {
  const left = pool.filter((c) => !taken.includes(c.id));
  for (let i = left.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [left[i], left[k]] = [left[k], left[i]];
  }
  return left.slice(0, Math.max(0, count)).map(copyOf);
}

/** Everybody in the configs who isn't saved yet. Copies of the same person in several configs count once. */
export function unsaved(configs: Config[], pool: Character[]): SavedCharacter[] {
  const key = (c: Character) => `${c.name.trim().toLowerCase()}\n${c.description.trim()}`;
  const [ids, known] = [new Set(pool.map((c) => c.id)), new Set(pool.map(key))];
  return configs.flatMap((c) => [...c.contestants, ...c.others]).filter((c) => {
    if (!c.name.trim() || ids.has(c.id) || known.has(key(c))) return false;
    ids.add(c.id);
    known.add(key(c));
    return true;
  }).map((c) => ({ ...copyOf(c), updatedAt: 0 }));
}

/** Whether two copies are still the same person. After a rewrite they aren't, and what was written for one doesn't fit the other. */
const same = (a: Character, b: Character) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && a.description.trim() === b.description.trim();
const original = (c: Character, pool: SavedCharacter[]) => pool.find((p) => p.id === c.id && same(p, c)) ?? pool.find((p) => same(p, c));

/** The cast for a new game, with whatever Claude wrote for each of them before. */
export const withWritings = (cast: Character[], pool: SavedCharacter[]): Character[] => cast.map((c) => {
  const writing = original(c, pool)?.writing;
  return { ...copyOf(c), ...(writing ? { writing: structuredClone(writing) } : {}) };
});

/** What has to be stored so that the characters remember what was just written for them. Somebody who isn't in the collection yet joins it. */
export function remember(people: Record<string, Setup>, cast: Character[], pool: SavedCharacter[], full: boolean): SavedCharacter[] {
  return cast.flatMap((c) => {
    const w = people[c.id];
    if (!w || !Object.keys(w.scenes).length) return [];
    const kept = original(c, pool);
    if (kept?.writing?.full && !full) return []; // a game somebody only watched needs less
    if (!kept && pool.some((p) => p.id === c.id)) return []; // they have been rewritten since
    return [{ ...(kept ?? { ...copyOf(c), updatedAt: 0 }), writing: { ...structuredClone(w), full } }];
  });
}

/** Puts the newest version of a character into every config that has them, and gives the configs that changed. */
export function refresh(configs: Config[], c: Character): Config[] {
  return configs.filter((k) => [...k.contestants, ...k.others].filter((x) => x.id === c.id).map((x) => Object.assign(x, copyOf(c))).length > 0);
}
