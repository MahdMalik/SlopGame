import type { Slot } from '../sim/world.ts';

export const MAX_CONTESTANTS = 20;
export const MAX_OTHERS = 5;
export const LAST_DAY = 7;
export const DAY_START = 8 * 60; // 8:00 AM, in minutes
export const DAY_END = 24 * 60;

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
}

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
  updatedAt: number;
}

export interface PlayerState {
  x: number;
  y: number;
  hp: number;
  slots: Slot[];
  slot: number;
}

export interface Pickup {
  weapon: Slot;
  x: number;
  y: number;
}

/** Everything needed to rebuild a moment. Enemies are left out: the test spawner refills them. */
export interface Snapshot {
  day: number;
  minutes: number;
  player: PlayerState;
  pickups: Pickup[];
}

export interface Save {
  id: string;
  name: string;
  config: Config; // a copy, so later config edits can't break the save
  playerId: string;
  seed: number;
  seenIntro: boolean;
  now: Snapshot | null; // null until the arena first loads
  dayStart: Snapshot | null; // where dying sends you
  updatedAt: number;
}

export const newId = () => crypto.randomUUID();

export const newCharacter = (): Character => ({ id: newId(), name: '', description: '', image: null });

export const newOutsider = (role: Role = 'friendly'): Outsider =>
  ({ ...newCharacter(), appearanceRole: role, trueRole: role });

/** The ones who openly run the show. They host the opening cutscene. */
export const hostsOf = (c: Config) => c.others.filter((o) => o.appearanceRole === 'mastermind');

export const newConfig = (): Config => ({
  id: newId(), name: '', contestants: [newCharacter()], others: [newOutsider('mastermind')], location: '', instructions: '', updatedAt: 0,
});

export function clockText(minutes: number) {
  const m = Math.floor(minutes);
  const h = Math.floor(m / 60) % 24;
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
