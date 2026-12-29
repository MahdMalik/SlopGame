// Everything that kills without a weapon: the thing in the deep, tentacles, holes, icicles and the void.
import { clamp, dist } from './geometry.ts';
import type { Vec } from './geometry.ts';
import { RADIUS } from './world.ts';
import type { Fighter, World } from './world.ts';
import type { Box } from '../world/grid.ts';

/** How far past the edge of the map each stage starts, in pixels. */
export const EDGE = { tentacles: 900, void: 4200 };
const HEAR = 420; // how far the thing in the water notices noise
const LOUD = 0.35;
const ICICLE_DAMAGE = 25;
const DEAD_GRACE = 120; // a strip at the border, so the ground dying under you isn't instantly fatal

export interface Strike { kind: 'tentacle' | 'icicle'; x: number; y: number; t: number; warn: number; r: number; done: boolean }
export interface Angler { x: number; y: number; lunge: number | null }

/** The parts of the current zone that can hurt you. */
export interface Dangers {
  out: (x: number, y: number) => number; // distance outside the map, negative inside
  holes: { x: number; y: number; r: number; crater?: boolean }[];
  sinkholes: { x: number; y: number; core: number }[];
  icicles: boolean;
  void: boolean;
  dead: (x: number, y: number) => number; // how far inside spreading dead ground, zero or less outside it
}
export const noDangers = (): Dangers => ({ out: () => -1, holes: [], sinkholes: [], icicles: false, void: false, dead: () => -1 });

export class Hazards {
  /** The shape under the water. `level` goes from a hint at 0 to fully formed at 1. */
  shadow: (Vec & { level: number }) | null = null;
  strikes: Strike[] = [];
  anglers: Angler[] = [];
  voidT = 0;
  voidAt: Vec = { x: 0, y: 0 };
  private strikeT = 1.2;
  private anglerT = 0;
  private rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  step(world: World, player: Fighter, dt: number, z: Dangers, view: Box) {
    for (const f of world.fighters) {
      if (f.state === 'dead') continue;
      const hole = z.holes.find((h) => dist(h, f) < h.r - 4);
      if (hole) world.slay(f, hole.crater ? 'crater' : 'fall');
      else if (z.sinkholes.some((s) => dist(s, f) < s.core)) world.slay(f, 'sinkhole');
    }
    this.stepShadow(world, dt);
    this.stepStrikes(world, player, dt, z);
    if (z.void) this.stepVoid(world, player, dt, view);
  }

  private stepShadow(world: World, dt: number) {
    const swimmers = world.fighters.filter((f) => f.depth === 2 && f.state !== 'dead');
    const loudest = (near?: Vec) => swimmers.filter((f) => f.noise > LOUD && (!near || dist(f, near) < HEAR))
      .sort((a, b) => b.noise - a.noise)[0];
    if (!this.shadow) {
      const f = loudest();
      // Noise might draw it. More noise, more likely.
      if (f && this.rng() < 0.22 * f.noise * dt) this.shadow = { x: f.x, y: f.y, level: 0.01 };
      return;
    }
    const s = this.shadow;
    const f = loudest(s);
    if (!f) {
      s.level -= dt / 4;
      if (s.level <= 0) this.shadow = null;
      return;
    }
    s.level += (dt / 7) * Math.min(2, f.noise);
    const d = dist(s, f);
    if (d > 4) {
      s.x += ((f.x - s.x) / d) * 95 * dt;
      s.y += ((f.y - s.y) / d) * 95 * dt;
    }
    if (s.level >= 1) {
      world.slay(f, 'kraken');
      this.shadow = null;
    }
  }

  private stepStrikes(world: World, p: Fighter, dt: number, z: Dangers) {
    const out = z.out(p.x, p.y);
    // Once the map starts dying, whatever stands on dead ground is prey, not just you.
    const prey = z.void ? [] : world.fighters.filter((f) => f.state !== 'dead' && z.dead(f.x, f.y) > (f === p ? DEAD_GRACE : 0));
    const reached = !z.void && (out > EDGE.tentacles || prey.length > 0);
    this.strikeT -= dt;
    if ((reached || z.icicles) && this.strikeT <= 0 && p.state !== 'dead') {
      const t = out > EDGE.tentacles || !prey.length || (prey.includes(p) && this.rng() < 0.6) ? p : prey[Math.floor(this.rng() * prey.length)];
      const far = clamp((out - EDGE.tentacles) / (EDGE.void - EDGE.tentacles), 0, 1);
      if (reached) {
        // Aims where you will be if you keep going straight.
        const warn = 0.85;
        const miss = 40 * this.rng();
        const a = this.rng() * Math.PI * 2;
        this.strikes.push({ kind: 'tentacle', x: t.x + t.vx * warn + Math.cos(a) * miss, y: t.y + t.vy * warn + Math.sin(a) * miss, t: 0, warn, r: 52, done: false });
        this.strikeT = 1.5 - 0.75 * far;
      } else {
        const a = this.rng() * Math.PI * 2;
        const r = this.rng() < 0.4 ? 0 : 60 + this.rng() * 280;
        this.strikes.push({ kind: 'icicle', x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, t: 0, warn: 0.95, r: 26, done: false });
        this.strikeT = 1.2 + this.rng() * 1.8;
      }
    }
    for (const s of this.strikes) {
      s.t += dt;
      const down = s.t >= s.warn && s.t < s.warn + (s.kind === 'tentacle' ? 0.2 : 0.05);
      if (!down || s.done) continue;
      for (const f of world.fighters) {
        if (s.done || f.state === 'dead' || dist(f, s) > s.r + RADIUS * 0.6 || (s.kind === 'tentacle' && f !== p && z.dead(f.x, f.y) <= 0)) continue;
        if (s.kind === 'tentacle' && f.unbound) continue;
        s.done = true;
        if (s.kind === 'tentacle') world.slay(f, 'tentacle');
        else world.harm(f, ICICLE_DAMAGE, 'icicle');
      }
    }
    this.strikes = this.strikes.filter((s) => s.t < s.warn + 0.6);
  }

  enterVoid(at: Vec) {
    this.voidAt = { x: at.x, y: at.y };
    this.voidT = 0;
    this.anglers = [];
    this.strikes = [];
  }

  /** How dark the void is at a spot, from 0 to 1. Far from the middle goes first. */
  darkness(x: number, y: number) {
    const d = Math.hypot(x - this.voidAt.x, y - this.voidAt.y);
    return clamp((this.voidT / 75) ** 1.4 + (d / 2400) * Math.min(1.5, this.voidT / 25), 0, 1);
  }

  private stepVoid(world: World, p: Fighter, dt: number, view: Box) {
    if (p.state === 'dead') return;
    this.voidT += dt;
    if (this.darkness(p.x, p.y) < 0.9) return;
    this.anglerT -= dt;
    if (this.anglerT <= 0) {
      this.anglerT = Math.max(0.8, 4 - this.anglers.length * 0.3);
      const spot = () => ({ x: view.x0 + this.rng() * (view.x1 - view.x0), y: view.y0 + this.rng() * (view.y1 - view.y0) });
      let at = spot();
      for (let i = 0; i < 10 && dist(at, p) < 170; i++) at = spot();
      this.anglers.push({ ...at, lunge: null });
    }
    for (const a of this.anglers) {
      if (a.lunge !== null) {
        a.lunge += dt;
        if (a.lunge > 0.16) return world.slay(p, 'angler');
      } else if (a.x > view.x0 && a.x < view.x1 && a.y > view.y0 && a.y < view.y1 && this.rng() < 0.05 * dt) {
        a.lunge = 0; // it never misses
      }
    }
  }
}
