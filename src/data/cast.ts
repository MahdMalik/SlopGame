// The characters you keep, separate from any config: putting them into one, and picking a random cast.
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
