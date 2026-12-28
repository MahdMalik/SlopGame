// Turns configs and saves into files and back. Imported files are rebuilt field by field,
// so a broken or hand-edited file gets a clear message instead of breaking the menu later.
import { ALL_WEAPONS } from '../sim/weapons.ts';
import type { Slot } from '../sim/world.ts';
import { DAY_END, LAST_DAY, MAX_CONTESTANTS, MAX_OTHERS, ROLES, hostsOf, newId } from './types.ts';
import type { Character, Config, Outsider, Role, Save, Snapshot } from './types.ts';

export type Kind = 'config' | 'save';
export type ItemOf<K extends Kind> = K extends 'config' ? Config : Save;

const APP = 'slopgame';
const VERSION = 1;

export const toFile = (kind: Kind, item: Config | Save) => JSON.stringify({ app: APP, version: VERSION, kind, item });

export function fileName(kind: Kind, name: string) {
  const safe = name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 50) || kind;
  return `${safe}.${kind}.json`;
}

type Raw = Record<string, unknown>;
class Bad extends Error {}
const fail = (what: string): never => { throw new Bad(`The file is damaged: ${what}.`); };

const obj = (v: unknown, what: string): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? v as Raw : fail(what));
const arr = (v: unknown, max: number, what: string): unknown[] => (Array.isArray(v) && v.length <= max ? v : fail(what));
const str = (v: unknown, max: number, what: string): string => (typeof v === 'string' ? v.slice(0, max) : fail(what));
const num = (v: unknown, lo: number, hi: number, what: string): number =>
  (typeof v === 'number' && v >= lo && v <= hi ? v : fail(what));
const name = (v: unknown, max: number, what: string) => str(v, max, what).trim() || fail(what);

function character(v: unknown): Character {
  const c = obj(v, 'a character is missing');
  const image = c.image ?? null;
  // Only embedded pictures, so a shared file can't make the game load something from the web.
  if (image !== null && !(typeof image === 'string' && /^data:image\/[a-z+]+;base64,[\w+/=]+$/.test(image))) fail('a picture is unreadable');
  return {
    id: name(c.id, 100, 'a character has no id'), name: name(c.name, 40, 'a character has no name'),
    description: str(c.description, 5000, 'a description is missing'), image: image as string | null,
  };
}

function outsider(v: unknown): Outsider {
  const c = obj(v, 'a character is missing');
  const role = (r: unknown): Role => (typeof r === 'string' && Object.hasOwn(ROLES, r) ? r as Role : fail('a role is unknown'));
  return { ...character(v), appearanceRole: role(c.appearanceRole), trueRole: role(c.trueRole) };
}

function config(v: unknown): Config {
  const c = obj(v, 'the config is missing');
  const out: Config = {
    id: newId(), name: name(c.name, 60, 'the config has no name'),
    contestants: arr(c.contestants, MAX_CONTESTANTS, 'the contestant list is wrong').map(character),
    others: arr(c.others, MAX_OTHERS, 'the other character list is wrong').map(outsider),
    location: str(c.location, 5000, 'the location is missing'),
    instructions: str(c.instructions, 5000, 'the special instructions are missing'), updatedAt: 0,
  };
  const ids = [...out.contestants, ...out.others].map((x) => x.id);
  if (!out.contestants.length) fail('it has no contestants');
  if (new Set(ids).size !== ids.length) fail('two characters share an id');
  if (!hostsOf(out).length) fail('it has no mastermind');
  return out;
}

function slot(v: unknown): Slot {
  const s = obj(v, 'a weapon is missing');
  return { id: ALL_WEAPONS.find((w) => w === s.id) ?? fail('a weapon is unknown'), ammo: num(s.ammo, 0, 999, 'an ammo count is wrong') };
}

function snapshot(v: unknown): Snapshot | null {
  if (v === null) return null;
  const s = obj(v, 'the saved moment is missing');
  const p = obj(s.player, 'the player is missing');
  const slots = arr(p.slots, 20, 'the weapons are wrong').map(slot);
  const at = (x: unknown) => num(x, -10000, 10000, 'a position is wrong');
  return {
    day: Math.floor(num(s.day, 1, LAST_DAY, 'the day is wrong')), minutes: num(s.minutes, 0, DAY_END, 'the time is wrong'),
    player: { x: at(p.x), y: at(p.y), hp: num(p.hp, 1, 100, 'the health is wrong'), slots, slot: Math.floor(num(p.slot, 0, 20, 'the weapon slot is wrong')) },
    pickups: arr(s.pickups, 200, 'the ground weapons are wrong').map((x) => {
      const o = obj(x, 'a ground weapon is missing');
      return { weapon: slot(o.weapon), x: at(o.x), y: at(o.y) };
    }),
  };
}

function save(v: unknown): Save {
  const s = obj(v, 'the save is missing');
  const cfg = config(s.config);
  const playerId = str(s.playerId, 100, 'the player is missing');
  if (!cfg.contestants.some((c) => c.id === playerId)) fail('the player is not one of the contestants');
  const now = snapshot(s.now);
  const dayStart = snapshot(s.dayStart);
  if (!now !== !dayStart) fail('part of the progress is missing');
  return {
    id: newId(), name: name(s.name, 60, 'the save has no name'), config: cfg, playerId,
    seed: num(s.seed, 0, 2 ** 32, 'the world seed is wrong'), seenIntro: s.seenIntro === true, now, dayStart, updatedAt: 0,
  };
}

/** Reads an exported file. Always gives it a new id, so importing never overwrites anything. */
export function fromFile<K extends Kind>(kind: K, text: string): ItemOf<K> {
  let raw: Raw | null = null;
  try {
    raw = JSON.parse(text) as Raw;
  } catch {
    // Handled below with the same message as any other unrelated file.
  }
  if (raw?.app !== APP) throw new Bad("This isn't a SlopGame file.");
  if (typeof raw.version !== 'number' || raw.version > VERSION) throw new Bad('This file is from a newer version of the game.');
  if (raw.kind !== kind) {
    throw new Bad(raw.kind === 'save' ? 'This is a save. Import it from Load game.' : 'This is a config. Import it from Configs.');
  }
  return (kind === 'config' ? config(raw.item) : save(raw.item)) as ItemOf<K>;
}
