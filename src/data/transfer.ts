// Turns characters, configs and saves into files and back. Imported files are rebuilt field by field,
// so a broken or hand-edited file gets a clear message instead of breaking the menu later.
import { ALL_WEAPONS, GEAR_IDS } from '../sim/weapons.ts';
import { KINDS } from '../sim/enemies.ts';
import { PART_IDS } from '../world/zone.ts';
import type { EnemyKind, LootId } from '../world/zone.ts';
import { FOOD_IDS, emptyBag } from '../sim/survival.ts';
import type { Bag, Vitals } from '../sim/survival.ts';
import { MAX_CRATERS } from '../world/doom.ts';
import { INFECTION_TIME } from '../sim/world.ts';
import { readEnding } from '../minds/ending.ts';
import { readWriting } from '../minds/letter.ts';
import { CROSSINGS, MAX_BIOMES, MIN_BIOMES, MUSIC_IDS, defaultWorld, halve } from '../world/biomes.ts';
import type { WorldOptions } from '../world/biomes.ts';
import type { Slot } from '../sim/world.ts';
import { readIntro, readSociety } from '../minds/mind.ts';
import { DAY_END, MAX_DAY, MAX_CONTESTANTS, SPECTATOR, MAX_OTHERS, MAX_STUFF, OLD_ARENA, ROLES, freshStory, hostsOf, newId } from './types.ts';
import type { Character, Config, Outsider, Role, Save, SavedCharacter, Snapshot, Story } from './types.ts';

export type Kind = 'config' | 'save' | 'character';
type ItemOf<K extends Kind> = K extends 'config' ? Config : K extends 'save' ? Save : SavedCharacter;

const APP = 'slopgame';
const VERSION = 4; // 1 had no world, fists or music; 2 had no survival or endgame; 3 had no thinking contestants

/** Music by track id, as data URLs. */
export type Tracks = Record<string, string>;

export const toFile = (kind: Kind, item: Config | Save | SavedCharacter, tracks: Tracks = {}) =>
  JSON.stringify({ app: APP, version: VERSION, kind, item, tracks });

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
  const writing = readWriting(c.writing);
  return {
    id: name(c.id, 100, 'a character has no id'), name: name(c.name, 40, 'a character has no name'),
    description: str(c.description, 5000, 'a description is missing'), image: image as string | null, ...(writing ? { writing } : {}),
  };
}

function outsider(v: unknown): Outsider {
  const c = obj(v, 'a character is missing');
  const role = (r: unknown): Role => (typeof r === 'string' && Object.hasOwn(ROLES, r) ? r as Role : fail('a role is unknown'));
  return { ...character(v), appearanceRole: role(c.appearanceRole), trueRole: role(c.trueRole) };
}

function world(v: unknown): WorldOptions {
  if (v === undefined) return defaultWorld();
  const w = obj(v, 'the world settings are wrong');
  const music: WorldOptions['music'] = {};
  const raw = obj(w.music, 'the music list is wrong');
  for (const b of MUSIC_IDS) {
    if (raw[b] === undefined) continue;
    const t = obj(raw[b], 'a music track is wrong');
    music[b] = { id: name(t.id, 100, 'a music track has no id'), name: str(t.name, 200, 'a music track has no name') };
  }
  return {
    biomes: w.biomes === null ? null : Math.floor(num(w.biomes, MIN_BIOMES, MAX_BIOMES, 'the number of biomes is wrong')),
    crossing: CROSSINGS.find((c) => c === w.crossing) ?? fail('the biome size is wrong'),
    music, ...(w.halved === true ? { halved: true as const } : {}),
  };
}

function config(v: unknown): Config {
  const c = obj(v, 'the config is missing');
  const out: Config = {
    id: newId(), name: name(c.name, 60, 'the config has no name'),
    contestants: arr(c.contestants, MAX_CONTESTANTS, 'the contestant list is wrong').map(character),
    others: arr(c.others, MAX_OTHERS, 'the other character list is wrong').map(outsider),
    location: str(c.location, 5000, 'the location is missing'),
    instructions: str(c.instructions, 5000, 'the special instructions are missing'), world: world(c.world), updatedAt: 0,
  };
  const ids = [...out.contestants, ...out.others].map((x) => x.id);
  if (!out.contestants.length) fail('it has no contestants');
  if (new Set(ids).size !== ids.length) fail('two characters share an id');
  if (!hostsOf(out).length) fail('it has no mastermind');
  return out;
}

function slot(v: unknown): Slot {
  const s = obj(v, 'a weapon is missing');
  return { id: ([...ALL_WEAPONS, 'fists'] as const).find((w) => w === s.id) ?? fail('a weapon is unknown'), ammo: num(s.ammo, 0, 999, 'an ammo count is wrong') };
}

const WRONG = 'the survival progress is wrong';
function vitals(v: unknown): Vitals {
  const o = obj(v, WRONG);
  return { food: num(o.food, 0, 100, WRONG), thirst: num(o.thirst, 0, 100, WRONG), temp: num(o.temp, -100, 100, WRONG), mind: num(o.mind, 0, 100, WRONG) };
}

function bag(v: unknown): Bag {
  const o = obj(v, WRONG);
  const foods = obj(o.foods, WRONG);
  const out = emptyBag();
  const count = (x: unknown) => Math.floor(num(x, 0, 999, WRONG));
  for (const f of FOOD_IDS) out.foods[f] = count(foods[f]);
  out.sodas = count(o.sodas);
  out.canteen = o.canteen === null ? null : count(o.canteen);
  if (o.gear !== undefined) {
    const g = obj(o.gear, WRONG);
    for (const k of GEAR_IDS) out.gear[k] = count(g[k]);
  }
  if (o.torch !== null) {
    const t = obj(o.torch, WRONG);
    out.torch = { lit: num(t.lit, 0, 999, WRONG), held: t.held === true };
  }
  return out;
}

const LOOT: LootId[] = [...ALL_WEAPONS, 'cure', 'medkit', ...FOOD_IDS, 'soda', 'canteen', 'torch', ...GEAR_IDS, ...PART_IDS, 'beacon'];
const ENDGAME = 'the endgame progress is wrong';
function story(v: unknown): Story {
  const o = obj(v, ENDGAME);
  const at = (x: unknown) => num(x, -1e6, 1e6, ENDGAME);
  const ids = (x: unknown, max: number) => arr(x, max, ENDGAME).map((i) => str(i, 100, ENDGAME));
  const key = o.keyAt === null ? null : obj(o.keyAt, ENDGAME);
  const list = (x: unknown, max: number) => (x === undefined ? [] : arr(x, max, ENDGAME).map((y) => obj(y, ENDGAME)));
  const place = (p: Raw) => ({ x: at(p.x), y: at(p.y), zone: name(p.zone, 60, ENDGAME) });
  const parts = (x: unknown) => PART_IDS.filter((p) => Array.isArray(x) && x.includes(p));
  const mark = o.marked == null ? null : obj(o.marked, ENDGAME);
  const last = o.scene == null ? null : obj(o.scene, ENDGAME);
  const plane = o.plane === undefined ? null : obj(o.plane, ENDGAME);
  return {
    entered: o.entered === true, studied: o.studied === true, crowned: o.crowned === true, carrying: parts(o.carrying),
    beacon: typeof o.beacon === 'string' ? str(o.beacon, 100, ENDGAME) : null,
    marked: mark && { id: name(mark.id, 60, ENDGAME), kind: (Object.keys(KINDS) as EnemyKind[]).find((k) => k === mark.kind) ?? fail(ENDGAME), x: at(mark.x), y: at(mark.y) },
    plane: plane ? { parts: parts(plane.parts), work: num(plane.work, 0, 1, ENDGAME), state: (['broken', 'ready', 'gone'] as const).find((s) => s === plane.state) ?? 'broken', seen: plane.seen === true } : freshStory().plane,
    stuff: list(o.stuff, MAX_STUFF).map((p) => ({ ...place(p), item: LOOT.find((i) => i === p.item) ?? fail(ENDGAME) })),
    laid: list(o.laid, 200).map((p) => ({ ...place(p), kind: p.kind === 'mine' ? 'mine' as const : 'beartrap' as const, owner: typeof p.owner === 'string' ? str(p.owner, 100, ENDGAME) : null })),
    scene: last && { kind: last.kind === 'plane' ? 'plane' : 'abyss', day: num(last.day, 1, 999, ENDGAME), text: str(last.text, 200000, ENDGAME) },
    fallen: ids(o.fallen, MAX_CONTESTANTS), gate: o.gate === true, hasKey: o.hasKey === true, ship: o.ship === true,
    keyAt: key && { x: at(key.x), y: at(key.y), zone: name(key.zone, 60, ENDGAME) },
    opened: o.opened === null ? null : (['few', 'late', 'laser'] as const).find((x) => x === o.opened) ?? fail(ENDGAME),
    craters: arr(o.craters, MAX_CRATERS, ENDGAME).map((c) => { const p = obj(c, ENDGAME); return { x: at(p.x), y: at(p.y) }; }),
    ruins: ids(o.ruins, 5000),
  };
}

function snapshot(v: unknown, people: string[], player: string): Snapshot | null {
  if (v === null) return null;
  const s = obj(v, 'the saved moment is missing');
  const p = obj(s.player, 'the player is missing');
  const slots = arr(p.slots, 20, 'the weapons are wrong').map(slot);
  const at = (x: unknown) => num(x, -1e6, 1e6, 'a position is wrong');
  const zone = s.zone === undefined ? OLD_ARENA : name(s.zone, 60, 'the place is wrong');
  const society = readSociety(s.society, people, player);
  const ids = (v: unknown) => (v === undefined ? [] : arr(v, 20000, 'the progress is wrong').map((x) => str(x, 60, 'the progress is wrong')));
  return {
    day: Math.floor(num(s.day, 1, MAX_DAY, 'the day is wrong')), minutes: num(s.minutes, 0, DAY_END, 'the time is wrong'),
    zone, taken: ids(s.taken), killed: ids(s.killed),
    visited: (s.visited === undefined ? [] : arr(s.visited, MAX_BIOMES, 'the map is wrong')).map((x) => Math.floor(num(x, 0, MAX_BIOMES, 'the map is wrong'))),
    player: { x: at(p.x), y: at(p.y), hp: Math.max(1, num(p.hp, 0, 100, 'the health is wrong')), slots, slot: Math.floor(num(p.slot, 0, 20, 'the weapon slot is wrong')),
      infected: p.infected == null ? null : num(p.infected, 0, INFECTION_TIME, 'the infection is wrong'),
      cures: p.cures === undefined ? 0 : Math.floor(num(p.cures, 0, 999, 'the cures are wrong')),
      ...(p.medkits === undefined ? {} : { medkits: Math.floor(num(p.medkits, 0, 999, 'the medkits are wrong')) }) },
    pickups: arr(s.pickups, 200, 'the ground weapons are wrong').map((x) => {
      const o = obj(x, 'a ground weapon is missing');
      return { weapon: slot(o.weapon), x: at(o.x), y: at(o.y), zone: o.zone === undefined ? OLD_ARENA : name(o.zone, 60, 'the place is wrong') };
    }),
    ...(s.vitals === undefined ? {} : { vitals: vitals(s.vitals) }),
    ...(s.bag === undefined ? {} : { bag: bag(s.bag) }),
    ...(s.story === undefined ? {} : { story: story(s.story) }),
    ...(society ? { society } : {}),
    ...(s.war !== undefined && s.war !== null && typeof s.war === 'object' ? { war: s.war } : {}),
  };
}

function save(v: unknown): Save {
  const s = obj(v, 'the save is missing');
  const cfg = config(s.config);
  const playerId = str(s.playerId, 100, 'the player is missing');
  if (playerId !== SPECTATOR && !cfg.contestants.some((c) => c.id === playerId)) fail('the player is not one of the contestants');
  const people = cfg.contestants.map((c) => c.id);
  const now = snapshot(s.now, people, playerId);
  const dayStart = snapshot(s.dayStart, people, playerId);
  if (!now !== !dayStart) fail('part of the progress is missing');
  const ending = readEnding(s.ending, people);
  const everyone = [...people, ...hostsOf(cfg).map((o) => o.id)];
  const intro = s.seenIntro === true ? null : readIntro(s.intro, everyone, (x) => everyone.find((id) => id === x) ?? null, playerId);
  return {
    id: newId(), name: name(s.name, 60, 'the save has no name'), config: cfg, playerId,
    seed: num(s.seed, 0, 2 ** 32, 'the world seed is wrong'), seenIntro: s.seenIntro === true, now, dayStart, startItems: s.startItems !== false, spawner: s.spawner === true, cheats: s.cheats === true, ...(ending ? { ending } : {}), ...(intro ? { intro } : {}), updatedAt: 0,
  };
}

/**
 * Reads an exported file. Always gives it a new id, so importing never overwrites anything.
 * Music gets new ids too. Tracks that are listed but not in the file are dropped.
 */
export function readFile<K extends Kind>(kind: K, text: string): { item: ItemOf<K>; tracks: Tracks } {
  let raw: Raw | null = null;
  try {
    raw = JSON.parse(text) as Raw;
  } catch {
    // Handled below with the same message as any other unrelated file.
  }
  if (raw?.app !== APP) throw new Bad("This isn't a SlopGame file.");
  if (typeof raw.version !== 'number' || raw.version > VERSION) throw new Bad('This file is from a newer version of the game.');
  if (raw.kind !== kind) {
    throw new Bad(raw.kind === 'save' ? 'This is a save. Import it from Load game.' : raw.kind === 'character' ? 'This is a character. Import it from Characters.' : 'This is a config. Import it from Configs.');
  }
  if (kind === 'character') return { item: { ...character(raw.item), id: newId(), updatedAt: 0 } as ItemOf<K>, tracks: {} };
  const item = (kind === 'config' ? config(raw.item) : save(raw.item)) as ItemOf<K>;
  if (!('config' in item)) halve((item as Config).world);
  const given = raw.tracks === undefined ? {} : obj(raw.tracks, 'the music is wrong');
  const { music } = ('config' in item ? item.config : item as Config).world;
  const tracks: Tracks = {};
  const renamed = new Map<string, string>();
  for (const b of MUSIC_IDS) {
    const t = music[b];
    if (!t) continue;
    const data = Object.hasOwn(given, t.id) ? given[t.id] : undefined;
    if (data === undefined) {
      delete music[b];
      continue;
    }
    if (typeof data !== 'string' || !/^data:audio\/[\w.+-]+;base64,/.test(data)) fail('a music track is unreadable');
    const id = renamed.get(t.id) ?? newId();
    renamed.set(t.id, id);
    t.id = id;
    tracks[id] = data as string;
  }
  return { item, tracks };
}

export const fromFile = <K extends Kind>(kind: K, text: string): ItemOf<K> => readFile(kind, text).item;
