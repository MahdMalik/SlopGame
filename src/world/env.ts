// The rules of the ground: walls, water, currents and lines of sight. The combat sim asks this about every move.
import { angleTo, clamp, dist, pointSegDist, segDist } from '../sim/geometry.ts';
import type { Seg, Vec } from '../sim/geometry.ts';
import { RADIUS } from '../sim/world.ts';
import type { Depth, Env, Fighter } from '../sim/world.ts';
import { around } from './grid.ts';
import type { Overworld } from './overworld.ts';
import { inBlob } from './zone.ts';
import type { Solid, Walk, Zone } from './zone.ts';

const isOverworld = (z: Zone): z is Overworld => z.id === 'over';

/** How deep a circle at p is inside something solid. Positive means overlapping. */
function overlap(s: Solid, x: number, y: number, r: number) {
  if (s.k === 'circle') return s.r + r - Math.hypot(x - s.x, y - s.y);
  if (s.k === 'line') return s.r + r - pointSegDist(x, y, s);
  const dx = Math.max(s.x0 - x, 0, x - s.x1);
  const dy = Math.max(s.y0 - y, 0, y - s.y1);
  if (dx || dy) return r - Math.hypot(dx, dy);
  return r + Math.min(x - s.x0, s.x1 - x, y - s.y0, s.y1 - y);
}

function pushOut(s: Solid, f: Vec) {
  const deep = overlap(s, f.x, f.y, RADIUS);
  if (deep <= 0) return;
  let nx: number;
  let ny: number;
  if (s.k === 'rect') {
    const cx = clamp(f.x, s.x0, s.x1);
    const cy = clamp(f.y, s.y0, s.y1);
    nx = f.x - cx;
    ny = f.y - cy;
    if (!nx && !ny) {
      // The centre is inside, so leave by the nearest side.
      const sides = [f.x - s.x0, s.x1 - f.x, f.y - s.y0, s.y1 - f.y];
      const i = sides.indexOf(Math.min(...sides));
      nx = [-1, 1, 0, 0][i];
      ny = [0, 0, -1, 1][i];
    }
  } else if (s.k === 'circle') {
    nx = f.x - s.x;
    ny = f.y - s.y;
  } else {
    const dx = s.x2 - s.x1;
    const dy = s.y2 - s.y1;
    const t = clamp(((f.x - s.x1) * dx + (f.y - s.y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    nx = f.x - (s.x1 + dx * t);
    ny = f.y - (s.y1 + dy * t);
  }
  const len = Math.hypot(nx, ny) || 1;
  f.x += (nx / len) * deep;
  f.y += (ny / len) * deep;
}

function segHits(s: Solid, seg: Seg, pad: number) {
  if (s.k === 'circle') return pointSegDist(s.x, s.y, seg) < s.r + pad;
  if (s.k === 'line') return segDist(seg, s) < s.r + pad;
  // Slab test against the padded box.
  let lo = 0;
  let hi = 1;
  for (const [p, d, a, b] of [[seg.x1, seg.x2 - seg.x1, s.x0 - pad, s.x1 + pad], [seg.y1, seg.y2 - seg.y1, s.y0 - pad, s.y1 + pad]]) {
    if (Math.abs(d) < 1e-9) {
      if (p <= a || p >= b) return false;
      continue;
    }
    const t1 = (a - p) / d;
    const t2 = (b - p) / d;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  return lo < hi;
}

/** A way through a building or cave, as a row of close spots. Empty when there is none. */
export function indoorWay(env: ZoneEnv, from: Vec, to: Vec): Vec[] {
  const wide = crawl(env, from, to, 48);
  return wide.length ? wide : crawl(env, from, to, 22); // narrow doors fall between the wide steps
}
function crawl(env: ZoneEnv, from: Vec, to: Vec, cell: number): Vec[] {
  const seen = new Map<string, { p: Vec; back: string | null }>();
  const at = (i: number, j: number) => ({ x: from.x + i * cell, y: from.y + j * cell });
  const todo: [number, number][] = [[0, 0]];
  seen.set('0,0', { p: at(0, 0), back: null });
  for (let n = 0; n < todo.length && n < 12000; n++) {
    const [i, j] = todo[n];
    const key = `${i},${j}`;
    const { p } = seen.get(key)!;
    if (Math.hypot(p.x - to.x, p.y - to.y) < cell * 1.5) {
      const path: Vec[] = [{ x: to.x, y: to.y }];
      for (let k: string | null = key; k; k = seen.get(k)!.back) path.push(seen.get(k)!.p);
      return path.reverse();
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = `${i + di},${j + dj}`;
      const q = at(i + di, j + dj);
      if (seen.has(k) || !env.standable(q.x, q.y) || !env.clear(p, q)) continue;
      seen.set(k, { p: q, back: key });
      todo.push([i + di, j + dj]);
    }
  }
  return [];
}

export class ZoneEnv implements Env {
  zone: Zone;
  private over: Overworld | null;
  /** The wall of light around downtown is still up. */
  walled = false;

  constructor(zone: Zone) {
    this.zone = zone;
    this.over = isOverworld(zone) ? zone : null;
  }

  private sealed(x: number, y: number) {
    const hex = this.over!.hexes.at(x, y);
    return !!hex && this.over!.sealed.has(hex.index);
  }

  /** Whether the wall of light stands between two points. */
  private parted(a: Vec, b: Vec) {
    return this.walled && !!this.over && this.over.sealed.size > 0 && this.sealed(a.x, a.y) !== this.sealed(b.x, b.y);
  }

  /** Whether somebody can stand here. */
  standable(x: number, y: number, slack = 0.5) {
    let ok = true;
    this.zone.solids.each(around(x, y, RADIUS), (s) => { if (ok && overlap(s, x, y, RADIUS) > slack) ok = false; });
    if (ok && this.zone.walk) ok = this.room(x, y) >= RADIUS - slack;
    return ok;
  }

  /** In tunnels and caves: the distance to the nearest wall, negative inside the rock. */
  private room(x: number, y: number) {
    let best = -Infinity;
    this.zone.walk!.each(around(x, y, 1), (w) => { best = Math.max(best, w.r - pointSegDist(x, y, w)); });
    return best;
  }

  confine(f: Fighter, px: number, py: number) {
    const near = around(f.x, f.y, RADIUS + 12);
    // A few passes, because leaving one wall can mean entering another.
    for (let i = 0; i < 3; i++) this.zone.solids.each(near, (s) => pushOut(s, f));
    if (this.zone.walk && this.room(f.x, f.y) < RADIUS) this.intoWalk(f);
    if (this.over && f.team !== 0 && !f.fixed && !f.unbound) {
      // Nothing living follows you out of the map, and no creature wants to go into the white.
      const { hexes } = this.over;
      const barred = (x: number, y: number) => {
        const hex = hexes.at(x, y);
        return !hex || (hex.biome === 'white' && f.species !== 'contestant' && hexes.at(px, py)?.biome !== 'white');
      };
      if (barred(f.x, f.y)) {
        // Slide along the border if one direction still works.
        if (!barred(f.x, py)) f.y = py;
        else if (!barred(px, f.y)) f.x = px;
        else {
          f.x = px;
          f.y = py;
        }
      }
    }
    if (this.over && f.team !== 0 && !f.fixed && f.species !== 'contestant') {
      for (const s of this.over.safe) {
        if (dist(s, f) < s.r && Math.hypot(px - s.x, py - s.y) >= s.r) {
          f.x = px;
          f.y = py;
        }
      }
    }
    if (this.parted({ x: px, y: py }, f)) {
      // Slide along the wall of light if one direction still works.
      if (!this.parted({ x: px, y: py }, { x: f.x, y: py })) f.y = py;
      else if (!this.parted({ x: px, y: py }, { x: px, y: f.y })) f.x = px;
      else {
        f.x = px;
        f.y = py;
      }
    }
    // Wedged between two things: stay where it was rather than end up inside one.
    if (!this.standable(f.x, f.y, 1) && this.standable(px, py, 1)) {
      f.x = px;
      f.y = py;
    }
  }

  private intoWalk(f: Vec) {
    let best: Walk | null = null;
    let room = -Infinity;
    this.zone.walk!.each(around(f.x, f.y, 60), (w) => {
      const r = w.r - pointSegDist(f.x, f.y, w);
      if (r > room) {
        room = r;
        best = w;
      }
    });
    const w = best as Walk | null;
    if (!w) return;
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    const t = clamp(((f.x - w.x1) * dx + (f.y - w.y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const c = { x: w.x1 + dx * t, y: w.y1 + dy * t };
    const a = angleTo(c, f);
    f.x = c.x + Math.cos(a) * (w.r - RADIUS);
    f.y = c.y + Math.sin(a) * (w.r - RADIUS);
  }

  depth(x: number, y: number): Depth {
    if (this.zone.air) return this.zone.air.some((a) => Math.hypot(x - a.x, y - a.y) < a.r) ? 0 : 1;
    for (const w of this.over?.water ?? []) {
      if (Math.abs(x - w.shallow.x) > w.shallow.r * 1.2 || !inBlob(w.shallow, x, y)) continue;
      return w.deep && inBlob(w.deep, x, y) ? 2 : 1;
    }
    return 0;
  }

  /** Sinkholes drag everything towards them, harder the closer it gets. */
  drift(x: number, y: number): Vec {
    for (const s of this.over?.sinkholes ?? []) {
      const d = dist(s, { x, y });
      if (d > s.r || d < 1) continue;
      const pull = 14 + 190 * (1 - d / s.r) ** 2;
      return { x: ((s.x - x) / d) * pull, y: ((s.y - y) / d) * pull };
    }
    return { x: 0, y: 0 };
  }

  private blocking(a: Vec, b: Vec, pad: number, low: boolean) {
    const seg = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    const box = { x0: Math.min(a.x, b.x) - pad, y0: Math.min(a.y, b.y) - pad, x1: Math.max(a.x, b.x) + pad, y1: Math.max(a.y, b.y) + pad };
    const out = new Set<Solid>();
    this.zone.solids.each(box, (s) => { if ((low || !s.low) && segHits(s, seg, pad)) out.add(s); });
    return out;
  }

  cast(a: Vec, b: Vec) {
    const hits = this.blocking(a, b, 0, false);
    const parted = this.parted(a, b);
    if (!hits.size && !this.zone.walk && !parted) return 1;
    const steps = Math.max(1, Math.ceil(dist(a, b) / 6));
    for (let i = 1; i <= steps; i++) {
      const x = a.x + ((b.x - a.x) * i) / steps;
      const y = a.y + ((b.y - a.y) * i) / steps;
      if (this.zone.walk && this.room(x, y) < 0) return (i - 1) / steps;
      if (parted && this.parted(a, { x, y })) return (i - 1) / steps;
      for (const s of hits) if (overlap(s, x, y, 0) > 0) return (i - 1) / steps;
    }
    return 1;
  }

  clear(a: Vec, b: Vec) {
    if (this.parted(a, b)) return false;
    if (this.blocking(a, b, RADIUS - 2, true).size) return false;
    if (!this.zone.walk) return true;
    const steps = Math.ceil(dist(a, b) / 10);
    for (let i = 1; i < steps; i++) {
      if (this.room(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps) < RADIUS - 6) return false;
    }
    return true;
  }
}
