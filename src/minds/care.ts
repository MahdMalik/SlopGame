// Looking after each other: what somebody lacks, what helps against it, and whether a leader bothers.
import type { FoodId } from '../sim/survival.ts';
import { FOODS, MEDKIT, SODA } from '../sim/survival.ts';
import type { LootId } from '../world/zone.ts';
import { clamp } from '../sim/geometry.ts';
import type { Mind, Step } from './mind.ts';

/** What can be done for somebody, most urgent first. */
export type Want = 'cure' | 'medkit' | 'cool' | 'warmth' | 'water' | 'food' | 'mind';
export const FATES = ['hunger', 'thirst', 'cold', 'heat', 'infection', 'crow', 'trap'] as const;
export type Fate = (typeof FATES)[number];
export const FATE_TEXT: Record<Fate, string> = { hunger: 'starved to death', thirst: 'died of thirst', cold: 'froze to death', heat: 'died of the heat', infection: 'died of the infection', crow: 'was torn apart by something with claws and thorns', trap: 'was killed by a machine' };
export const WANT_TEXT: Record<Want, string> = { cure: 'a cure', medkit: 'a medkit', water: 'something to drink', cool: 'to cool down', warmth: 'to warm up', food: 'something to eat', mind: 'somebody to calm them down' };
export const STATE_TEXT: Record<Want, string> = { cure: 'infected', medkit: 'badly hurt', water: 'thirsty', cool: 'overheating', warmth: 'freezing', food: 'hungry', mind: 'losing it' };

export type Body = Pick<Mind, 'food' | 'water' | 'temp' | 'mind' | 'hp' | 'infected'>;

/** Everything somebody is short of. `dire` only counts what could soon be the end of them. */
export function lacks(s: Body, dire = false): Want[] {
  const out: Want[] = [];
  if (s.infected !== null) out.push('cure');
  if (s.hp < (dire ? 25 : 45)) out.push('medkit');
  if (s.temp > (dire ? 75 : 60)) out.push('cool');
  if (s.temp < (dire ? -75 : -60)) out.push('warmth');
  if (s.water < (dire ? 15 : 30)) out.push('water');
  if (s.food < (dire ? 15 : 30)) out.push('food');
  if (s.mind < (dire ? 14 : 26)) out.push('mind');
  return out;
}

export const isFood = (item: LootId): item is FoodId => item in FOODS;

/** Whether somebody has room for this. */
export function carries(m: Mind, item: LootId): boolean {
  return isFood(item) ? m.foods < 3 : item === 'soda' || item === 'canteen' ? m.drinks < 3 : item === 'cure' ? m.cures < 2 : item === 'medkit' && m.medkits < 2;
}
export function pack(m: Mind, item: LootId) {
  if (isFood(item)) m.foods++;
  else if (item === 'soda') m.drinks++;
  else if (item === 'canteen') m.drinks += 2;
  else if (item === 'cure') m.cures++;
  else if (item === 'medkit') m.medkits++;
}

/** Whether they have something against it that they can spare. */
export function spares(m: Mind, want: Want): boolean {
  return want === 'food' ? m.foods > 0 && m.food > 20 : want === 'water' || want === 'cool' ? m.drinks > 0 && m.water > 20 : want === 'medkit' ? m.medkits > 0 : want === 'cure' && m.cures > 0 && m.infected === null;
}
/** Hands over one of it, and says what that does for whoever gets it. */
export function handOver(m: Mind, want: Want): number {
  if (want === 'food') m.foods--;
  else if (want === 'water' || want === 'cool') m.drinks--;
  else if (want === 'medkit') m.medkits--;
  else if (want === 'cure') m.cures--;
  return { food: FOODS.bread, water: SODA, cool: SODA, medkit: MEDKIT, cure: 0, mind: 14, warmth: 0 }[want];
}
/** Whether somebody gives up something of their own for another person. Only those who don't like them keep it, and the cold-hearted. */
export function willing(m: Mind, id: string, dire: boolean): boolean {
  const b = m.bonds[id];
  return b?.relation !== 'hostile' && !busy({ ...m, plan: [] }, id, dire, false);
}

const BUSY: Partial<Record<Step['do'], number>> = { hunt: 34, board: 30, repair: 24, salvage: 20, progress: 20, descend: 24, approach: 8 };

/**
 * Whether a leader puts their own business first. Handing something over is easy. Dropping everything to go and look for it isn't.
 * The more they like somebody, the less anything else matters: for somebody they love they walk away from any plan.
 */
export function busy(lead: Mind, id: string, dire: boolean, search: boolean): boolean {
  const b = lead.bonds[id];
  const care = lead.moral * 0.35 + lead.hero * 0.15 + (b ? b.attachment * 0.45 + b.trust * 0.15 - b.guilt * 0.3 - b.aggression * 0.3 : 0) + (dire ? 14 : 0);
  const fond = clamp(((b?.attachment ?? 0) - 25) / 50, 0, 1);
  const plan = (BUSY[lead.plan[lead.step]?.do as Step['do']] ?? 0) * (1 - fond);
  return care < (search ? 26 + plan : 14 + plan * 0.25);
}

/** What stops hurting, and by how much, once somebody gets help. */
export function relieve(s: Body, want: Want, amount: number) {
  if (want === 'cure') s.infected = null;
  else if (want === 'medkit') s.hp = Math.min(100, s.hp + amount);
  else if (want === 'food') s.food = Math.min(100, s.food + amount);
  else if (want === 'mind') s.mind = Math.min(100, s.mind + amount);
  else if (want === 'warmth') s.temp = Math.min(0, s.temp + amount);
  else {
    s.water = Math.min(100, s.water + amount);
    if (s.temp > 0) s.temp = clamp(s.temp - 45, 0, 100);
  }
}
