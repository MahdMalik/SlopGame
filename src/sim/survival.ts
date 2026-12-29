// Staying alive between fights: hunger, thirst, temperature and mind, and what is in your bag.
import { clamp } from './geometry.ts';
import type { GearId, WeaponId } from './weapons.ts';

/** How much each food fills you up, out of 100. */
export const FOODS = { apple: 12, bread: 22, jerky: 28, beans: 40 } as const;
export type FoodId = keyof typeof FOODS;
export const FOOD_IDS = Object.keys(FOODS) as FoodId[];
export const MEDKIT = 60; // health it gives back
export const SODA = 30;
export const SIP = 25;
export const CANTEEN = 4; // sips in a full canteen
export const TORCH_TIME = 150; // seconds a torch burns

export interface Vitals { food: number; thirst: number; temp: number; mind: number }
/** Temperature runs from -100 (frozen) to 100 (as hot as it gets). 0 is comfortable. */
export const freshVitals = (): Vitals => ({ food: 100, thirst: 100, temp: 0, mind: 100 });

export interface Bag {
  foods: Record<FoodId, number>;
  sodas: number;
  canteen: number | null; // sips left, or null without one
  torch: { lit: number; held: boolean } | null; // seconds of fire left
  gear: Record<GearId, number>;
}
export const emptyBag = (): Bag => ({ foods: { apple: 0, bread: 0, jerky: 0, beans: 0 }, sodas: 0, canteen: null, torch: null, gear: { grenade: 0, mine: 0, beartrap: 0 } });

/** What you can't use with a torch in your other hand. */
export const TWO_HANDED: readonly WeaponId[] = ['spear', 'bow', 'shotgun', 'rifle'];

// Per second. A day is 300 seconds, and costs about 40 food and 55 water.
const HUNGER = 100 / 750;
const THIRST = 100 / 550;
const PARCHED = 1.4; // once you are as hot as it gets
const HEAT = 1.6;
const COLD = 1.4;
const TORCH_HELP = 0.28;
const SETTLE = 3; // back to comfortable anywhere else

export interface Surroundings {
  climate: -1 | 0 | 1; // tundra, anywhere else, desert
  wet: boolean;
  fire: boolean; // next to a campfire
  torch: boolean; // holding a burning one
  foes: number; // enemies you can see nearby, or that are after you
  dread: number; // 0 on living ground, 1 on dead ground, 2 in the void
  haven: boolean;
  wear: number; // what this place takes from your mind every second, just by being in it
}

export type Lack = 'hunger' | 'thirst' | 'cold' | 'mind';

const towards = (v: number, goal: number, by: number) => (v > goal ? Math.max(goal, v - by) : Math.min(goal, v + by));

/** Moves every meter on. Returns what killed you, if one ran out. */
export function stepVitals(v: Vitals, dt: number, at: Surroundings): Lack | null {
  if (at.climate > 0 && at.wet) v.temp = towards(v.temp, 0, 14 * dt);
  else if (at.climate < 0 && at.fire) v.temp = towards(v.temp, 0, 14 * dt);
  else if (at.climate > 0) v.temp += HEAT * dt;
  else if (at.climate < 0) v.temp -= COLD * (at.torch ? TORCH_HELP : 1) * dt;
  else v.temp = towards(v.temp, 0, SETTLE * dt);
  v.temp = clamp(v.temp, -100, 100);
  v.food = clamp(v.food - HUNGER * dt, 0, 100);
  v.thirst = clamp(v.thirst - (THIRST + (v.temp >= 100 ? PARCHED : 0)) * dt, 0, 100);
  const strain = Math.max(at.dread * 0.8, at.foes ? Math.min(1.1, 0.3 + at.foes * 0.15) : 0);
  // It only comes back by a fire or somewhere safe. An empty stomach makes everything worse.
  const calm = at.haven ? 2 : at.fire ? 1 : 0;
  const want = (v.food < 25 ? 0.1 : 0) + (v.thirst < 25 ? 0.1 : 0);
  v.mind = clamp(v.mind + (strain ? -strain - want : calm || -at.wear - want) * dt, 0, 100);
  if (v.temp <= -100) return 'cold';
  if (v.food <= 0) return 'hunger';
  if (v.thirst <= 0) return 'thirst';
  return v.mind <= 0 ? 'mind' : null;
}

/** Eats whatever fits your hunger best without wasting much. Returns null if there is nothing to eat. */
export function eat(v: Vitals, bag: Bag): FoodId | null {
  const have = FOOD_IDS.filter((f) => bag.foods[f] > 0);
  const id = have.filter((f) => FOODS[f] <= 100 - v.food + 5).pop() ?? have[0];
  if (!id) return null;
  bag.foods[id]--;
  v.food = Math.min(100, v.food + FOODS[id]);
  return id;
}

/** Drinks from the canteen first, because it can be refilled. Either one cools you down. */
export function drink(v: Vitals, bag: Bag): 'canteen' | 'soda' | null {
  const from = bag.canteen ? 'canteen' : bag.sodas ? 'soda' : null;
  if (!from) return null;
  if (from === 'canteen') bag.canteen!--;
  else bag.sodas--;
  v.thirst = Math.min(100, v.thirst + (from === 'canteen' ? SIP : SODA));
  if (v.temp > 0) v.temp = Math.max(0, v.temp - 45);
  return from;
}

/** Every morning has to be survivable, since dying sends you back to it. */
export function rest(v: Vitals) {
  v.food = Math.max(v.food, 45);
  v.thirst = Math.max(v.thirst, 45);
  v.mind = Math.min(100, Math.max(45, v.mind + 25));
  v.temp = 0;
}
