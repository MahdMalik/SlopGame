// Finds ways across the overworld for contestants. The map is big, so a search is spread over many frames.
import { dist } from '../sim/geometry.ts';
import type { Vec } from '../sim/geometry.ts';
import type { ZoneEnv } from './env.ts';
import type { Overworld } from './overworld.ts';

const CELL = 90;
const DIRS = [[1, 0], [0, 1], [1, 1], [-1, 1], [-1, 0], [0, -1], [-1, -1], [1, -1]] as const;

export class Nav {
  private env: ZoneEnv;
  private over: Overworld;
  /** Places to stay away from right now: holes, craters, dead ground. */
  private danger: (p: Vec) => boolean;
  x0: number;
  y0: number;
  w: number;
  h: number;
  private open: Int8Array; // 0 unknown, 1 free, 2 blocked
  private links: Uint8Array; // two bits for each of the first four directions
  private cost: Float32Array;

  constructor(env: ZoneEnv, over: Overworld, danger: (p: Vec) => boolean = () => false) {
    this.env = env;
    this.over = over;
    this.danger = danger;
    const { hexes, inner, outer } = over.hexes;
    const xs = hexes.map((q) => q.x);
    const ys = hexes.map((q) => q.y);
    this.x0 = Math.min(...xs) - inner - 200;
    this.y0 = Math.min(...ys) - outer - 200;
    this.w = Math.ceil((Math.max(...xs) + inner + 200 - this.x0) / CELL);
    this.h = Math.ceil((Math.max(...ys) + outer + 200 - this.y0) / CELL);
    this.open = new Int8Array(this.w * this.h);
    this.links = new Uint8Array(this.w * this.h);
    this.cost = new Float32Array(this.w * this.h);
  }

  /** Call when the wall around downtown falls. */
  reset() {
    this.open.fill(0);
    this.links.fill(0);
  }

  at(i: number): Vec {
    return { x: this.x0 + (i % this.w) * CELL, y: this.y0 + Math.floor(i / this.w) * CELL };
  }

  free(i: number) {
    if (!this.open[i]) {
      const p = this.at(i);
      const { over } = this;
      const hex = over.hexes.at(p.x, p.y);
      const ok = !!hex && hex.biome !== 'white' && this.env.standable(p.x, p.y) && !over.sinkholes.some((s) => dist(s, p) < s.r * 0.75);
      this.open[i] = ok ? 1 : 2;
      this.cost[i] = ok ? [1, 1.6, 4][this.env.depth(p.x, p.y)] : 1;
    }
    return this.open[i] === 1;
  }

  /** A short walk with no wall in the way. Borders are bent, so it mustn't cut a corner of the white, the wall of light or the edge of the map either. */
  private walkable(a: Vec, b: Vec) {
    if (!this.env.clear(a, b)) return false;
    const { hexes, sealed } = this.over;
    const inside = this.env.walled && sealed.has(hexes.at(b.x, b.y)?.index ?? -1);
    return [0.2, 0.4, 0.6, 0.8].every((k) => {
      const hex = hexes.at(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k);
      return !!hex && hex.biome !== 'white' && (!this.env.walled || sealed.has(hex.index) === inside);
    });
  }

  /** Whether somebody can walk from a cell to its neighbour. */
  linked(i: number, d: number) {
    const [dx, dy] = DIRS[d];
    const cx = (i % this.w) + dx;
    const cy = Math.floor(i / this.w) + dy;
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return -1;
    const j = cy * this.w + cx;
    if (!this.free(j)) return -1;
    const [a, bit] = d < 4 ? [i, d] : [j, d - 4];
    let s = (this.links[a] >> (bit * 2)) & 3;
    if (!s) {
      s = this.walkable(this.at(i), this.at(j)) ? 1 : 2;
      this.links[a] |= s << (bit * 2);
    }
    return s === 1 ? j : -1;
  }

  weight(j: number) { return this.cost[j]; }
  unsafe(j: number) { return this.danger(this.at(j)); }

  /** Whether the first few steps already lead through a hole. */
  risky(a: Vec, b: Vec) { return [0.34, 0.67, 1].some((k) => this.danger({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k })); }

  /** Cells next to a point that can be walked to in a straight line. */
  around(p: Vec): number[] {
    const cx = Math.round((p.x - this.x0) / CELL);
    const cy = Math.round((p.y - this.y0) / CELL);
    let spare = -1; // for spots so tight that no cell is in reach
    for (const r of [1, 2, 4]) {
      const out: number[] = [];
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          if (x < 0 || y < 0 || x >= this.w || y >= this.h) continue;
          const i = y * this.w + x;
          if (!this.free(i)) continue;
          if (spare < 0 || dist(this.at(i), p) < dist(this.at(spare), p)) spare = i;
          if (r < 4 && this.walkable(p, this.at(i))) out.push(i);
        }
      }
      if (out.length) return out;
    }
    return spare < 0 ? [] : [spare];
  }

  /** `shun` makes some ground cost more, for whoever would rather walk around it. */
  search(from: Vec, to: Vec, shun: ((p: Vec) => number) | null = null) { return Object.assign(new Search(this, from, to), { shun }); }
  spot(j: number) { return this.at(j); }
}

/** One A* search. When there is no way, it ends as close as it can get. */
export class Search {
  shun: ((p: Vec) => number) | null = null;
  done = false;
  path: Vec[] = [];
  reached = false;
  private nav: Nav;
  private from: Vec;
  private to: Vec;
  private goals: Set<number>;
  private g = new Map<number, number>();
  private back = new Map<number, number>();
  private closed = new Set<number>();
  private heap: [number, number][] = []; // [estimate, cell]
  private best = -1;
  private bestD = Infinity;

  constructor(nav: Nav, from: Vec, to: Vec) {
    this.nav = nav;
    this.from = { x: from.x, y: from.y };
    this.to = { x: to.x, y: to.y };
    this.goals = new Set(nav.around(to));
    for (const i of nav.around(from)) {
      this.g.set(i, dist(from, nav.at(i)) * (nav.risky(from, nav.at(i)) ? 30 : 1));
      this.push(this.guess(i) + this.g.get(i)!, i);
    }
  }

  private guess(i: number) { return dist(this.nav.at(i), this.to) * 1.15; }

  private push(f: number, i: number) {
    const { heap } = this;
    let k = heap.push([f, i]) - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  }

  private pop() {
    const { heap } = this;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ;) {
        let c = k * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[k][0] <= heap[c][0]) break;
        [heap[k], heap[c]] = [heap[c], heap[k]];
        k = c;
      }
    }
    return top[1];
  }

  /** Looks at up to `n` cells. Returns how many it used. */
  run(n: number) {
    let used = 0;
    while (used < n && !this.done) {
      if (!this.heap.length) {
        this.finish(this.best);
        break;
      }
      const i = this.pop();
      if (this.closed.has(i)) continue;
      this.closed.add(i);
      used++;
      const d = dist(this.nav.at(i), this.to);
      if (d < this.bestD) {
        this.bestD = d;
        this.best = i;
      }
      if (this.goals.has(i)) {
        this.reached = true;
        this.finish(i);
        break;
      }
      const g = this.g.get(i)!;
      for (let k = 0; k < 8; k++) {
        const j = this.nav.linked(i, k);
        if (j < 0 || this.closed.has(j)) continue;
        const cost = g + (DIRS[k][0] && DIRS[k][1] ? Math.SQRT2 : 1) * CELL * this.nav.weight(j) * (this.nav.unsafe(j) ? 30 : 1) * (this.shun?.(this.nav.spot(j)) ?? 1);
        if (cost >= (this.g.get(j) ?? Infinity)) continue;
        this.g.set(j, cost);
        this.back.set(j, i);
        this.push(cost + this.guess(j), j);
      }
    }
    return used;
  }

  private finish(i: number) {
    this.done = true;
    if (i < 0) return;
    const cells: Vec[] = [];
    for (let k: number | undefined = i; k !== undefined; k = this.back.get(k)) cells.push(this.nav.at(k));
    cells.reverse();
    // Straight stretches only need their ends.
    this.path = cells.filter((p, k) => {
      const [a, b] = [cells[k - 1], cells[k + 1]];
      return !a || !b || Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1;
    });
    if (this.reached) this.path.push(this.to);
    if (!this.path.length) this.path.push(this.from);
  }
}
