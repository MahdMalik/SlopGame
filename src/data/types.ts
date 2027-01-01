import { isGun } from '../sim/weapons.ts';
import type { Slot } from '../sim/world.ts';
import type { Vec } from '../sim/geometry.ts';
import type { EnemyKind, LootId, PartId } from '../world/zone.ts';
import { defaultWorld } from '../world/biomes.ts';
import { emptyBag, freshVitals } from '../sim/survival.ts';
import type { Bag, Vitals } from '../sim/survival.ts';
import type { WorldOptions } from '../world/biomes.ts';
import type { Camp, SocietyState } from '../minds/mind.ts';
import type { Ending } from '../minds/ending.ts';
import type { Writing } from '../minds/letter.ts';

export const MAX_CONTESTANTS = 20;
export const SPECTATOR = 'spectator'; // the player id of a game you only watch
export const MAX_OTHERS = 5;
export const LAST_DAY = 7; // after this the map starts to die
export const MAX_DAY = 999;
export const SURVIVORS = 4; // the depths open when this many contestants are left
export const DAY_START = 8 * 60; // 8:00 AM, in minutes
export const DAY_END = 24 * 60;
export const DAY_SECONDS = 300; // real time from 8:00 AM to midnight
/** Game minutes that pass every real second. */
export const CLOCK = (DAY_END - DAY_START) / DAY_SECONDS;

export const ROLES = {
  friendly: 'Friendly: wants to stop the battle royale, or is kind to everyone',
  neutral: 'Neutral: has their own agenda',
  helper: 'Helper: works for the masterminds',
  mastermind: 'Mastermind: runs the battle royale',
} as const;
export type Role = keyof typeof ROLES;

export interface Character {
  id: string;
  name: string;
  description: string;
  image: string | null; // data URL
  writing?: Writing; // what Claude once wrote for them. Copies in configs go without it
}

/** A character you keep for later, outside of any config. */
export interface SavedCharacter extends Character { updatedAt: number }

export interface Outsider extends Character {
  appearanceRole: Role;
  trueRole: Role;
}

export interface Config {
  id: string;
  name: string;
  contestants: Character[];
  others: Outsider[];
  location: string;
  instructions: string;
  world: WorldOptions;
  updatedAt: number;
}

interface PlayerState {
  x: number;
  y: number;
  hp: number;
  slots: Slot[];
  slot: number;
  infected: number | null; // seconds left before turning
  cures: number;
  medkits?: number; // older saves don't have this
}

export interface Pickup {
  weapon: Slot;
  x: number;
  y: number;
  zone: string;
}

/**
 * Everything needed to rebuild a moment. The world itself comes from the seed, so only changes to it are kept.
 * Living enemies are left out: they start again from where they live.
 */
export interface Snapshot {
  day: number;
  minutes: number;
  zone: string;
  player: PlayerState;
  pickups: Pickup[]; // weapons somebody dropped
  taken: string[]; // ids of items picked up
  killed: string[]; // ids of enemies killed today
  visited: number[]; // biomes seen, for the map
  // Saves from before survival and the endgame don't have these.
  vitals?: Vitals;
  bag?: Bag;
  story?: Story;
  society?: SocietyState; // the other contestants
  war?: unknown; // the creatures' war. Read by readWar, which knows the map
}

/** Everything about the endgame that can't be worked out from the seed and the clock. */
export interface Story {
  fallen: string[]; // ids of dead contestants
  gate: boolean; // the wall around downtown is down
  hasKey: boolean;
  keyAt: (Vec & { zone: string }) | null; // where the tower key was dropped
  opened: 'few' | 'late' | 'laser' | null; // what opened the depths
  ship: boolean;
  craters: Vec[];
  ruins: string[]; // ids of destroyed buildings
  entered: boolean; // you have been on the roof of the tower
  studied: boolean; // somebody read the note about the tower
  marked: { id: string; kind: EnemyKind; x: number; y: number } | null; // the creature that carries the beacon
  beacon: string | null; // the contestant who has it
  plane: { parts: PartId[]; work: number; state: 'broken' | 'ready' | 'gone'; seen: boolean }; // what is fitted, and how far along the repairs are, 0 to 1
  carrying: PartId[]; // parts you have on you
  stuff: Stuff[]; // things creatures dropped
  laid: Laid[]; // mines and traps
  crowned: boolean; // you have been told that you are the last one
  scene: { kind: 'abyss' | 'plane'; day: number; text: string } | null; // the last scene, as Claude wrote it
}
export interface Stuff extends Vec { item: LootId; zone: string }
interface Laid extends Vec { kind: 'mine' | 'beartrap'; zone: string; owner: string | null }
export const MAX_STUFF = 80;
export const freshStory = (): Story => ({ fallen: [], gate: false, hasKey: false, keyAt: null, opened: null, ship: false, craters: [], ruins: [],
  entered: false, studied: false, marked: null, beacon: null, plane: { parts: [], work: 0, state: 'broken', seen: false }, carrying: [], stuff: [], laid: [], crowned: false, scene: null });

/** Fills in what older saves lack. If you had already been downtown, its wall stays down so you can't be trapped behind it. */
export function completed(s: Snapshot, sealed: Set<number>): Snapshot & { vitals: Vitals; bag: Bag; story: Story } {
  return {
    ...s, vitals: s.vitals ?? freshVitals(), bag: { ...emptyBag(), ...s.bag },
    story: s.story ? { ...freshStory(), ...s.story } : { ...freshStory(), gate: s.visited.some((i) => sealed.has(i)) },
  };
}

/** Saves from before there was a world: they kept a position in a small arena that is gone now. */
export const OLD_ARENA = 'arena';
export function intoWorld(s: Snapshot, start: Vec): Snapshot {
  if (s.zone && s.zone !== OLD_ARENA) return s;
  return {
    ...s, zone: 'over', player: { ...s.player, x: start.x, y: start.y, infected: null, cures: 0, medkits: 0 },
    pickups: [], taken: [], killed: [], visited: [],
  };
}

export interface Save {
  id: string;
  name: string;
  config: Config; // a copy, so later config edits can't break the save
  playerId: string;
  seed: number;
  seenIntro: boolean;
  intro?: Camp; // the opening scene Claude wrote, until it has been played
  now: Snapshot | null; // null until the arena first loads
  dayStart: Snapshot | null; // where dying sends you
  startItems?: boolean; // the ring of test items around the start. Older saves don't have this, and do have the items
  spawner?: boolean; // the enemy spawner for testing. Only runs with cheats on
  cheats?: boolean; // healing, super speed, skipping days, jumping on the map and the spawner
  ending?: Ending; // the last ending you reached
  updatedAt: number;
}

/** Older saves could carry everything at once. Keep one weapon and one gun, and drop the rest nearby. */
export function oneOfEach(s: Snapshot): Snapshot {
  const { slots, slot } = s.player;
  const held = slots[slot];
  const weapon = held && !isGun(held.id) ? held : slots.find((x) => !isGun(x.id)) ?? { id: 'fists', ammo: 0 } as const;
  const gun = held && isGun(held.id) ? held : slots.find((x) => isGun(x.id));
  slots.filter((x) => x !== weapon && x !== gun).forEach((x, i) => {
    s.pickups.push({ weapon: x, x: s.player.x - 60 + i * 40, y: s.player.y + 50, zone: s.zone });
  });
  s.player.slots = gun ? [weapon, gun] : [weapon];
  s.player.slot = gun && held === gun ? 1 : 0;
  return s;
}

export const newId = () => crypto.randomUUID();

export const newCharacter = (): Character => ({ id: newId(), name: '', description: '', image: null });

export const newOutsider = (role: Role = 'friendly'): Outsider =>
  ({ ...newCharacter(), appearanceRole: role, trueRole: role });

/** The ones who openly run the show. They host the opening cutscene. */
export const hostsOf = (c: Config) => c.others.filter((o) => o.appearanceRole === 'mastermind');

export const newConfig = (): Config => ({
  id: newId(), name: '', contestants: [newCharacter()], others: [newOutsider('mastermind')], location: '', instructions: '', world: defaultWorld(), updatedAt: 0,
});

export function clockText(minutes: number) {
  const m = Math.floor(minutes);
  const h = Math.floor(m / 60) % 24;
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
