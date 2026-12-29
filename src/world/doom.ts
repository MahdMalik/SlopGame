// How the map ends: dead ground spreading from the middle after day 7, and the ship that shoots it to pieces.
import { dist } from '../sim/geometry.ts';
import type { Vec } from '../sim/geometry.ts';
import type { Overworld } from './overworld.ts';

export const DOOM_DAY = 8; // the first morning the dead ground spreads
export const COVERED_DAY = 10; // by this morning it has taken the whole map
export const VANISH_DAY = 13; // every enemy is gone
export const CRATER = 85;
export const MAX_CRATERS = 3000;
const DAWN = 480;

/** The circle of dead ground. It covers the whole map by the morning of COVERED_DAY. */
export function deadZone(over: Overworld, day: number, minutes: number): (Vec & { r: number }) | null {
  const age = (day - DOOM_DAY + Math.max(0, minutes - DAWN) / 960) / (COVERED_DAY - DOOM_DAY);
  return age > 0 ? { ...over.middle, r: Math.min(1, age) * over.reach } : null;
}

/** How far inside the dead ground a point is. Zero or less means it's alive. The white, the pit and the tower are spared. */
export function deadDepth(over: Overworld, dead: (Vec & { r: number }) | null, x: number, y: number): number {
  if (!dead) return -Infinity;
  let deep = dead.r - Math.hypot(x - dead.x, y - dead.y);
  if (deep <= 0) return deep;
  for (const s of over.spared) deep = Math.min(deep, Math.hypot(x - s.x, y - s.y) - s.r);
  return deep > 0 && over.hexes.at(x, y)?.biome === 'white' ? 0 : deep;
}

export interface Blast extends Vec { t: number; warn: number; hits: 'ground' | 'building' | 'depths'; id: string | null }

/** Fires at the land until nothing is left. */
export class Ship {
  blasts: Blast[] = [];
  private wait = 5;
  private rng: () => number;
  private grate: number; // seconds until it goes for the grate

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
    this.grate = 25 + rng() * 20;
  }

  /** `player` is null when you aren't outside. Returns the shots that landed this step. */
  step(dt: number, over: Overworld, player: Vec | null, ruins: Set<string>, opened: boolean): Blast[] {
    this.wait -= dt;
    this.grate -= dt;
    if (!opened && this.grate <= 0) {
      this.grate = 30;
      this.blasts.push({ ...over.pit, t: 0, warn: 1.5, hits: 'depths', id: null });
    }
    if (this.wait <= 0) {
      this.wait = 0.9 + this.rng() * 1.3;
      const taken = new Set([...ruins, ...this.blasts.flatMap((q) => q.id ?? [])]); // one shot per building
      const b = this.aim(over, player, taken);
      if (b) this.blasts.push(b);
    }
    for (const b of this.blasts) b.t += dt;
    const landed = this.blasts.filter((b) => b.t >= b.warn && b.t - dt < b.warn);
    this.blasts = this.blasts.filter((b) => b.t < b.warn + 0.5);
    return landed;
  }

  private aim(over: Overworld, player: Vec | null, ruins: Set<string>): Blast | null {
    const { rng } = this;
    const roll = rng();
    if (roll < 0.25) {
      const all = [...over.buildings.values()].filter((b) => b.kind !== 'tower' && !ruins.has(b.id));
      const b = all[Math.floor(rng() * all.length)];
      return b ? { x: b.x, y: b.y, t: 0, warn: 4, hits: 'building', id: b.id } : null;
    }
    for (let i = 0; i < 12; i++) {
      let p: Vec;
      if (player && roll < 0.45 && i < 4) {
        const a = rng() * Math.PI * 2;
        const r = rng() * 380;
        p = { x: player.x + Math.cos(a) * r, y: player.y + Math.sin(a) * r };
      } else {
        const hex = over.hexes.hexes[Math.floor(rng() * over.hexes.hexes.length)];
        p = { x: hex.x + (rng() * 2 - 1) * over.hexes.inner, y: hex.y + (rng() * 2 - 1) * over.hexes.inner };
      }
      if (!shootable(over, p)) continue;
      const b = [...over.buildings.values()].find((q) => Math.abs(p.x - q.x) < q.w / 2 + 30 && Math.abs(p.y - q.y) < q.h / 2 + 30);
      if (b) return ruins.has(b.id) ? null : { x: b.x, y: b.y, t: 0, warn: 4, hits: 'building', id: b.id };
      return { ...p, t: 0, warn: 1.4, hits: 'ground', id: null };
    }
    return null;
  }
}

/** The ship leaves the white, the pit and the tower alone, and never puts a crater in front of a door. */
export function shootable(over: Overworld, p: Vec) {
  const hex = over.hexes.at(p.x, p.y);
  return !!hex && hex.biome !== 'white' && over.spared.every((s) => dist(s, p) > s.r) && over.portals.every((q) => dist(q, p) > CRATER + 70);
}
