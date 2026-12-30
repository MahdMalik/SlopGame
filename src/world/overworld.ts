// Builds the whole outdoor map from a seed. Everything here is deterministic.
import type { Vec } from '../sim/geometry.ts';
import { Rng } from './rng.ts';
import { HexMap, hexNorm } from './hex.ts';
import type { Hex } from './hex.ts';
import { BIOMES } from './biomes.ts';
import type { BiomeId, WorldOptions } from './biomes.ts';
import { Builder, blobPoints, blobRadius, inBlob } from './zone.ts';
import { PART_IDS } from './zone.ts';
import type { Blob, EnemyKind, LootId, PartId, Zone } from './zone.ts';
import { BASES, DUNGEON, LIKELY } from './bases.ts';
import type { Camp } from './bases.ts';
import { GEAR_IDS } from '../sim/weapons.ts';
import { ALL_WEAPONS } from '../sim/weapons.ts';

export type BuildingKind = 'home' | 'bar' | 'hut' | 'castle' | 'house' | 'office' | 'tower' | 'pyramid' | 'shack' | 'study';
export interface Building {
  id: string;
  kind: BuildingKind;
  biome: BiomeId;
  x: number; y: number; w: number; h: number;
  floors: number;
  basement: boolean;
}
export interface Sinkhole { x: number; y: number; r: number; core: number }

export interface Overworld extends Zone {
  hexes: HexMap;
  buildings: Map<string, Building>;
  start: Vec;
  arrive: Vec[]; // a clear spot in each biome, by hex index
  water: { deep: Blob | null; shallow: Blob }[];
  sinkholes: Sinkhole[];
  tunnelDoors: { id: string; x: number; y: number; biome: BiomeId }[];
  pit: Vec; // the way down into the depths
  middle: Vec;
  reach: number; // from the middle to the farthest corner
  spared: (Vec & { r: number })[]; // where the dead ground never goes
  safe: (Vec & { r: number })[]; // where enemies can't go
  sealed: Set<number>; // hexes behind the wall of light, by index
  switchAt: { zone: string; where: string } | null; // what drops that wall
  camps: Camp[]; // where the creatures live
  study: string | null; // the zone with the note about the tower
  plane: Vec | null; // the wreck
  parts: { part: PartId; zone: string }[]; // what it is missing, and where that is
}

const LABELS: Record<BuildingKind, string> = {
  hut: 'Enter the hut', castle: 'Enter the castle', house: 'Enter the house', office: 'Enter the office',
  tower: 'Enter the tower', home: 'Enter the ordinary house', bar: 'Enter the bar', pyramid: 'Enter the pyramid', shack: 'Enter the shack', study: 'Enter the home with the antennas',
};
const EVERYTHING: Partial<Record<EnemyKind, number>> = { mutant: 3, modern: 2, zombie: 4, wolf: 2 };

class Region {
  hex: Hex;
  rng: Rng;
  b: Builder;
  inner: number;
  area: number;
  private world: { buildings: Map<string, Building>; water: Overworld['water'] };
  pit: Vec = { x: 0, y: 0 };
  private spawned = 0;

  constructor(hex: Hex, seed: number, inner: number, b: Builder, world: Region['world']) {
    this.hex = hex;
    this.rng = new Rng(seed, `biome${hex.index}`);
    this.b = b;
    this.inner = inner;
    this.area = 2 * Math.sqrt(3) * inner * inner;
    this.world = world;
  }

  inside(x: number, y: number, margin = 220) {
    return hexNorm(x - this.hex.x, y - this.hex.y) < this.inner - margin;
  }

  /** A random clear spot, `lo` to `hi` of the way from the centre to the edge. */
  spot(r: number, lo = 0, hi = 1, tries = 60): Vec | null {
    for (let i = 0; i < tries; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const d = this.inner * 1.15 * Math.sqrt(this.rng.range(lo * lo, hi * hi));
      const p = { x: this.hex.x + Math.cos(a) * d, y: this.hex.y + Math.sin(a) * d };
      if (this.inside(p.x, p.y) && this.b.free(p.x, p.y, r)) return p;
    }
    return null;
  }

  /** More to eat and drink. Comes after everything else is in place, so older saves only gain something. */
  extras(seed: number) {
    if (this.hex.biome === 'white') return;
    this.rng = new Rng(seed, `extra${this.hex.index}`);
    let n = 0;
    this.scatter(this.hex.biome === 'ocean' ? 7_000_000 : 3_500_000, 30, (p) => this.b.loot.push({ id: `x${this.hex.index}.l${n++}`, ...p, item: this.rng.weighted<LootId>({ soda: 6, canteen: 1, bread: 2, beans: 1 }) }));
  }

  /** Scatters something with one per `per` square pixels. */
  scatter(per: number, r: number, fn: (p: Vec) => void) {
    for (let i = Math.round(this.area / per); i > 0; i--) {
      const p = this.spot(r, 0, 1, 4);
      if (p) fn(p);
    }
  }

  spawn(x: number, y: number, kind: EnemyKind) {
    this.b.spawns.push({ id: `${this.hex.index}.${this.spawned++}`, x, y, kind });
  }

  packs(per: number, kinds: Partial<Record<EnemyKind, number>>, lo: number, hi: number) {
    this.scatter(per, 60, (p) => {
      const kind = this.rng.weighted(kinds);
      for (let n = this.rng.int(lo, hi); n > 0; n--) {
        const q = { x: p.x + this.rng.range(-90, 90), y: p.y + this.rng.range(-90, 90) };
        if (this.b.free(q.x, q.y, 24)) this.spawn(q.x, q.y, kind);
      }
    });
  }

  loot(per: number, items: Partial<Record<LootId, number>>) {
    this.scatter(per, 30, (p) => {
      this.b.loot.push({ id: `${this.hex.index}.l${this.b.loot.length}`, ...p, item: this.rng.weighted(items) });
    });
  }

  building(kind: BuildingKind, x: number, y: number, w: number, h: number, opts: { side?: 'n' | 's'; floors?: number; basement?: boolean } = {}) {
    const side = opts.side ?? 's';
    const id = `${this.hex.index}.${this.world.buildings.size}`;
    this.world.buildings.set(id, { id, kind, biome: this.hex.biome, x, y, w, h, floors: opts.floors ?? 1, basement: opts.basement ?? false });
    this.b.rect(x, y, w, h);
    this.b.reserve({ x0: x - w / 2 - 34, y0: y - h / 2 - 34, x1: x + w / 2 + 34, y1: y + h / 2 + 34 });
    const door = { x, y: y + (side === 's' ? 1 : -1) * (h / 2 + 26) };
    // Nothing may ever stand in front of a door.
    this.b.reserve({ x0: x - 60, y0: Math.min(door.y, door.y + (side === 's' ? 90 : -90)), x1: x + 60, y1: Math.max(door.y, door.y + (side === 's' ? 90 : -90)) });
    this.b.portals.push({ id: `d:${id}`, ...door, label: LABELS[kind], zone: `in:${id}:0`, at: 'out' });
    this.b.paint({ k: kind, x, y, w, h, z: 6, side, v: this.rng.next() });
    return door;
  }

  prop(k: string, p: Vec, w: number, h: number, z = 5, rot = 0) {
    this.b.paint({ k, ...p, w, h, z, rot, v: this.rng.next() });
  }

  rocks(per: number, k = 'rock') {
    this.scatter(per, 46, (p) => {
      const r = this.rng.range(16, 34);
      this.b.circle(p.x, p.y, r);
      this.prop(k, p, r * 2, r * 2);
    });
  }

  tree(p: Vec, r: number, k = 'stump') {
    this.b.circle(p.x, p.y, 13);
    this.prop(k, p, 28, 28, 5);
    if (k === 'stump') this.b.trees.add({ ...p, r, v: this.rng.next() }, { x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r });
  }

  campfire(p: Vec) {
    this.b.circle(p.x, p.y, 20, true);
    this.b.reserve({ x0: p.x - 60, y0: p.y - 60, x1: p.x + 60, y1: p.y + 60 });
    this.b.fires.push({ x: p.x, y: p.y });
    this.prop('campfire', p, 60, 60);
  }

  /** The survival side of a biome. Runs after everything else, with its own dice, so older worlds keep their layout. */
  supplies(seed: number, world: { safe: Overworld['safe'] }) {
    const { b, hex } = this;
    this.rng = new Rng(seed, `supplies${hex.index}`);
    const { rng } = this;
    if (hex.biome === 'white') return;
    if (hex.biome === 'grass') {
      const p = this.spot(250, 0, 0.9, 400) ?? this.spot(190, 0, 1, 2000);
      if (p) this.building('home', p.x, p.y, 250, 180);
      for (let i = 0; i < 4; i++) {
        const q = this.spot(110, 0, 1, 300);
        if (q) this.campfire(q);
      }
    }
    if (hex.biome === 'tundra') {
      // On the peak, next to the summit.
      for (let i = 0; i < 40; i++) {
        const a = rng.range(0, Math.PI * 2);
        const q = { x: hex.x + Math.cos(a) * 150, y: hex.y + Math.sin(a) * 150 };
        if (!b.free(q.x, q.y, 40)) continue;
        this.campfire(q);
        break;
      }
    }
    if (hex.biome === 'desert') {
      for (const size of [400, 340, 280, 220, 170]) {
        let p: Vec | null = null;
        for (let i = 0; i < 60 && !p; i++) {
          const q = this.spot(size, 0, 0.8, 5);
          if (q && this.inside(q.x, q.y, size + 60)) p = q;
        }
        if (!p) continue;
        const pond: Blob = { ...p, r: size * 0.55, wobble: 0.1, phase: rng.range(0, 6) };
        b.paint({ k: 'blob', x: 0, y: 0, w: 0, h: 0, z: 2.5, pts: blobPoints({ ...pond, r: size * 0.95 }, 90), c: '#7d9a50' });
        b.paint({ k: 'blob', x: 0, y: 0, w: 10, h: 0, z: 3, pts: blobPoints(pond, 90), c: '#4fa3b0' });
        this.water(pond, null);
        world.safe.push({ ...p, r: size });
        for (let i = 0; i < 7; i++) {
          const a = ((i + rng.range(-0.25, 0.25)) / 7) * Math.PI * 2;
          const q = { x: p.x + Math.cos(a) * size * 0.8, y: p.y + Math.sin(a) * size * 0.8 };
          b.circle(q.x, q.y, 11, true);
          this.prop('palm', q, 90, 90, 6);
        }
        b.reserve({ x0: p.x - size, y0: p.y - size, x1: p.x + size, y1: p.y + size });
        break;
      }
    }
    if (hex.biome === 'downtown') {
      // One of the offices is a bar instead.
      const offices = [...this.world.buildings.values()].filter((q) => q.kind === 'office' && q.id.startsWith(`${hex.index}.`));
      const bar = rng.pick(offices);
      if (bar) {
        Object.assign(bar, { kind: 'bar', floors: 1 });
        const look = b.features.all.find((f) => f.k === 'office' && f.x === bar.x && f.y === bar.y);
        if (look) look.k = 'bar';
        const door = b.portals.find((q) => q.id === `d:${bar.id}`);
        if (door) door.label = LABELS.bar;
      }
    }
    const food: Partial<Record<LootId, number>> = {
      grass: { apple: 5, bread: 1 }, forest: { apple: 5, jerky: 2 }, oldtown: { bread: 3, apple: 2, jerky: 1 }, newtown: { beans: 3, bread: 2, soda: 3 },
      downtown: { beans: 2, soda: 5, bread: 1 }, ocean: { soda: 2, jerky: 1, beans: 1 }, desert: { jerky: 2, soda: 3 }, tundra: { jerky: 3, beans: 2 },
    }[hex.biome]!;
    this.loot(hex.biome === 'ocean' ? 6_000_000 : 2_600_000, food);
    this.loot(9_000_000, { soda: 4, canteen: 1, medkit: 1 });
    this.loot(hex.biome === 'ocean' ? 20_000_000 : 11_000_000, { torch: 1 });
  }

  /** The creatures' side of a biome: their base, and who else walks around in it. Its own dice again. */
  war(seed: number, water: Overworld['water'], holes: Sinkhole[]): Camp[] {
    const { b, hex } = this;
    this.rng = new Rng(seed, `war${hex.index}`);
    const { rng } = this;
    const camps: Camp[] = [];
    const theme = BASES[hex.biome];
    if (theme) {
      let p: Vec | null = null;
      if (hex.biome === 'ocean') {
        const deep = water.find((q) => q.deep && q.shallow.x === hex.x && q.shallow.y === hex.y)?.deep;
        for (let i = 0; deep && !p && i < 400; i++) {
          const q = this.spot(60, 0.05, 0.55, 1);
          if (q && inBlob({ ...deep, r: deep.r * 0.9 }, q.x, q.y) && holes.every((s) => Math.hypot(s.x - q.x, s.y - q.y) > s.r * 0.8 + 60)) p = q;
        }
      } else p = this.spot(130, 0.35, 0.85, 200) ?? this.spot(80, 0.1, 0.95, 600) ?? this.spot(48, 0, 1, 2000);
      if (p) {
        const door = `b:${hex.index}`;
        b.reserve({ x0: p.x - 80, y0: p.y - 80, x1: p.x + 80, y1: p.y + 80 });
        b.paint({ k: 'lair', ...p, w: 130, h: 96, z: 4, v: hex.biome === 'ocean' ? 1 : 0, c: theme.floor });
        b.portals.push({ id: door, ...p, label: theme.label, zone: `base:${hex.index}`, at: 'out' });
        camps.push({ id: `base:${hex.index}`, faction: theme.faction, hex: hex.index, name: theme.name, door, ...p });
      }
    }
    for (const q of this.world.buildings.values()) {
      if (q.kind !== 'castle' || !q.id.startsWith(`${hex.index}.`)) continue;
      camps.push({ id: `in:${q.id}:-1`, faction: 'knights', hex: hex.index, name: DUNGEON, door: `d:${q.id}`, x: q.x, y: q.y + q.h / 2 + 60 });
    }
    if (hex.biome === 'white') return camps;
    // Knights turn up anywhere, and the sea has its own.
    const group = (kind: EnemyKind, per: number, lo: number, hi: number) => {
      let n = 0;
      this.scatter(per, 60, (p) => {
        for (let k = rng.int(lo, hi); k > 0; k--) {
          const q = { x: p.x + rng.range(-80, 80), y: p.y + rng.range(-80, 80) };
          if (this.inside(q.x, q.y) && b.free(q.x, q.y, 24)) b.spawns.push({ id: `w${hex.index}.${kind}${n++}`, ...q, kind });
        }
      });
    };
    if (hex.biome !== 'grass') group('knight', 24_000_000, 1, 2); // the start stays quiet
    if (hex.biome === 'ocean') group('octopus', 5_000_000, 1, 2);
    let n = 0;
    this.scatter(12_000_000, 30, (p) => b.loot.push({ id: `w${hex.index}.l${n++}`, ...p, item: rng.pick(GEAR_IDS) }));
    return camps;
  }

  water(shallow: Blob, deep: Blob | null) {
    this.world.water.push({ shallow, deep });
  }

  // ---------- biomes ----------

  grass(start: Vec) {
    const { b, rng } = this;
    b.reserve({ x0: start.x - 480, y0: start.y - 480, x1: start.x + 480, y1: start.y + 480 });
    // The way down to the depths, near enough to the start to be found.
    const a = rng.range(0, Math.PI * 2);
    const pit = { x: start.x + Math.cos(a) * 760, y: start.y + Math.sin(a) * 760 };
    b.circle(pit.x, pit.y - 34, 62);
    this.pit = pit;
    b.reserve({ x0: pit.x - 110, y0: pit.y - 110, x1: pit.x + 110, y1: pit.y + 130 });
    this.prop('depths', { x: pit.x, y: pit.y - 34 }, 170, 150, 6);
    b.portals.push({
      id: 'depths', x: pit.x, y: pit.y + 56, label: 'Go down into the depths', zone: 'depths:1', at: 'up',
    });
    // Every weapon and one of most other things lie around the start, for testing.
    ([...ALL_WEAPONS, 'cure', 'medkit', 'torch', 'canteen', 'soda', 'bread', 'beans', ...GEAR_IDS] as const).forEach((item, i, all) => {
      const t = (i / all.length) * Math.PI * 2 - Math.PI / 2;
      b.loot.push({ id: `start.${item}`, x: start.x + Math.cos(t) * 170, y: start.y + Math.sin(t) * 170, item });
    });
    this.scatter(420_000, 40, (p) => this.prop('bush', p, rng.range(38, 64), rng.range(34, 52)));
  }

  oldtown() {
    const { b, rng, hex, inner } = this;
    const castle = { x: hex.x + rng.range(-0.15, 0.15) * inner, y: hex.y - inner * 0.48 };
    const doors = [this.building('castle', castle.x, castle.y, 900, 560, { floors: 2, basement: true })];
    // Packed as tightly as the lanes between the huts allow.
    const huts = Math.min(140, Math.round(this.area / 520_000));
    for (let i = 0, tries = 0; i < huts && tries < huts * 40; tries++) {
      const w = rng.range(210, 270);
      const h = rng.range(160, 200);
      const p = this.spot(120, 0, 1, 1);
      if (!p || !this.inside(p.x, p.y, 460)) continue;
      if (!b.freeBox({ x0: p.x - w / 2 - 125, y0: p.y - h / 2 - 105, x1: p.x + w / 2 + 125, y1: p.y + h / 2 + 175 })) continue;
      doors.push(this.building('hut', p.x, p.y, w, h, { floors: rng.chance(0.4) ? 2 : 1 }));
      i++;
    }
    for (const path of this.dirtRoads(doors)) {
      const v = rng.next();
      this.road(path, 50, '#6d5a3c', '#5b4a31', v);
    }
    this.scatter(7_000_000, 70, (p) => {
      b.circle(p.x, p.y, 30);
      this.prop('well', p, 60, 60);
    });
    this.scatter(1_100_000, 90, (p) => {
      this.prop('garden', p, 150, 96, 3);
      b.reserve({ x0: p.x - 80, y0: p.y - 54, x1: p.x + 80, y1: p.y + 54 });
    });
    this.scatter(1_600_000, 85, (p) => {
      b.rect(p.x, p.y, 92, 46, true);
      this.prop('stall', p, 104, 62);
    });
    this.scatter(3_500_000, 100, (p) => {
      for (const [dx, dy] of [[-52, -34], [0, -34], [52, -34], [-26, 34], [26, 34]]) {
        if (rng.chance(0.2)) continue;
        const q = { x: p.x + dx, y: p.y + dy };
        b.circle(q.x, q.y, 11, true);
        this.prop('grave', q, 26, 34, 5, rng.range(-0.15, 0.15));
      }
    });
    this.scatter(260_000, 50, (p) => {
      const k = rng.pick(['hay', 'barrel', 'cart', 'barrel']);
      b.circle(p.x, p.y, k === 'cart' ? 30 : 18, true);
      this.prop(k, p, k === 'cart' ? 90 : 40, k === 'cart' ? 54 : 40, 5, k === 'cart' ? rng.range(-0.5, 0.5) : 0);
    });
    this.scatter(500_000, 60, (p) => this.tree(p, 0, 'deadtree'));
    this.packs(2_600_000, { mutant: 1 }, 1, 3);
    this.loot(6_000_000, { dagger: 3, sword: 2, spear: 2, bow: 2 });
  }

  /** Winding paths that join every door. Finds a way over a coarse grid, going around buildings, then rounds the corners. */
  private dirtRoads(doors: Vec[]): Vec[][] {
    const { rng, inner, hex, b } = this;
    const cell = 60;
    const n = Math.ceil((inner * 2.4) / cell);
    const ox = hex.x - (n * cell) / 2;
    const oy = hex.y - (n * cell) / 2;
    const boxes = [...this.world.buildings.values()].filter((x) => x.id.startsWith(`${hex.index}.`));
    const open = new Uint8Array(n * n);
    const rough = new Float32Array(n * n); // random ground makes the paths wander
    for (let i = 0; i < n * n; i++) {
      const x = ox + (i % n) * cell;
      const y = oy + Math.floor(i / n) * cell;
      open[i] = this.inside(x, y, 260) && !boxes.some((q) => Math.abs(x - q.x) < q.w / 2 + 62 && Math.abs(y - q.y) < q.h / 2 + 62) ? 1 : 0;
      rough[i] = 1 + 1.6 * (1 + Math.sin(x / 330 + hex.index) * Math.cos(y / 270)) + rng.next() * 1.2;
    }
    const cellOf = (p: Vec) => Math.round((p.x - ox) / cell) + Math.round((p.y - oy) / cell) * n;
    const pointOf = (i: number): Vec => ({ x: ox + (i % n) * cell, y: oy + Math.floor(i / n) * cell });
    const nearestOpen = (p: Vec) => {
      const c = cellOf(p);
      let best = -1;
      for (let dy = 0; dy <= 3; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const i = c + dx + dy * n;
          if (open[i] && (best < 0 || Math.hypot(pointOf(i).x - p.x, pointOf(i).y - p.y) < Math.hypot(pointOf(best).x - p.x, pointOf(best).y - p.y))) best = i;
        }
      }
      return best;
    };
    const out: Vec[][] = [];
    const joined = [nearestOpen({ x: doors[0].x, y: doors[0].y + 90 })];
    for (const door of doors.slice(1)) {
      const from = nearestOpen({ x: door.x, y: door.y + 90 });
      if (from < 0) continue;
      const cells = findPath(open, rough, n, from, new Set(joined));
      if (!cells) continue;
      // Later paths prefer ground that is already worn, so they merge into one network.
      for (const c of cells) {
        rough[c] = 0.5;
        joined.push(c);
      }
      out.push(round([door, ...cells.map(pointOf)]));
    }
    // More lanes, so it's a web instead of a tree: between neighbours, and out to the edge of town.
    const lane = (from: number, to: number) => {
      const cells = from < 0 || to < 0 || from === to ? null : findPath(open, rough, n, from, new Set([to]));
      if (!cells) return;
      for (const c of cells) rough[c] = 0.5;
      out.push(round(cells.map(pointOf)));
    };
    for (const c of joined) rough[c] = 4; // worn ground is dear for now, so these take a new way
    const at = doors.map((d) => nearestOpen({ x: d.x, y: d.y + 90 }));
    doors.forEach((d, i) => {
      if (i % 2) return;
      const near = doors.map((_, j) => j).filter((j) => j !== i).sort((j, k) => Math.hypot(doors[j].x - d.x, doors[j].y - d.y) - Math.hypot(doors[k].x - d.x, doors[k].y - d.y));
      lane(at[i], at[near[rng.int(1, 3)] ?? near[0]] ?? -1);
    });
    for (let k = 0; k < 6; k++) {
      const a = ((k + rng.range(-0.3, 0.3)) / 6) * Math.PI * 2;
      const edge = nearestOpen({ x: hex.x + Math.cos(a) * (inner - 330), y: hex.y + Math.sin(a) * (inner - 330) });
      lane(edge, at[rng.int(0, at.length - 1)]);
    }
    const first = doors[0];
    out.push(round([first, pointOf(joined[0])]));
    for (const path of out) for (const p of path) b.reserve({ x0: p.x - 34, y0: p.y - 34, x1: p.x + 34, y1: p.y + 34 });
    return out;
  }

  /** Paints a road in short pieces, so each patch of ground only draws what is near it. */
  road(pts: Vec[], w: number, fill: string, edge: string, v = 0, dash = false) {
    for (let i = 0; i < pts.length - 1; i += 6) {
      const part = pts.slice(i, i + 7);
      this.b.paint({ k: 'road', x: 0, y: 0, w: w + 12, h: 0, z: 1, pts: part, c: edge });
      this.b.paint({ k: 'road', x: 0, y: 0, w, h: 0, z: 2, pts: part, c: fill });
      if (dash) this.b.paint({ k: 'dash', x: 0, y: 0, w: 4, h: 0, z: 3, pts: part, v });
    }
  }

  private street(pts: Vec[]) {
    this.road(pts, 110, '#3d3a42', '#6a6570', 0, true);
    for (const p of pts) this.b.reserve({ x0: p.x - 62, y0: p.y - 62, x1: p.x + 62, y1: p.y + 62 });
  }

  newtown() {
    const { b, rng, hex, inner } = this;
    const park = 520;
    const pitch = 780;
    const rows = Math.floor(inner / pitch);
    const streets: ((x: number) => number)[] = [];
    // The park, with a road around it.
    b.paint({ k: 'park', x: hex.x, y: hex.y, w: park * 2, h: park * 2, z: 2, v: rng.next() });
    const ring = Array.from({ length: 41 }, (_, i) => ({ x: hex.x + Math.cos((i / 40) * Math.PI * 2) * (park + 60), y: hex.y + Math.sin((i / 40) * Math.PI * 2) * (park + 60) }));
    this.street(ring);
    const cut = (pts: Vec[]) => {
      const parts: Vec[][] = [[]];
      const hub = park + 60;
      const reach = (p: Vec) => Math.hypot(p.x - hex.x, p.y - hex.y);
      const onRing = (p: Vec): Vec => ({ x: hex.x + ((p.x - hex.x) / (reach(p) || 1)) * hub, y: hex.y + ((p.y - hex.y) / (reach(p) || 1)) * hub });
      pts.forEach((p, i) => {
        const part = parts[parts.length - 1];
        if (this.inside(p.x, p.y, 240) && reach(p) > hub) {
          // Streets that meet the park end on its ring road.
          if (!part.length && i && reach(pts[i - 1]) <= hub) part.push(onRing(p));
          part.push(p);
        } else if (part.length) {
          if (reach(p) <= hub) part.push(onRing(part[part.length - 1]));
          parts.push([]);
        }
      });
      parts.filter((p) => p.length > 1).forEach((p) => this.street(p));
    };
    for (let j = -rows; j <= rows; j++) {
      const curvy = j !== 0 && rng.chance(0.3);
      const phase = rng.range(0, 6);
      const bend = curvy ? rng.range(50, 80) : 0;
      const yAt = (x: number) => hex.y + j * pitch + Math.sin(x / 380 + phase) * bend;
      streets.push(yAt);
      cut(Array.from({ length: Math.ceil((inner * 2.4) / 100) }, (_, i) => hex.x - inner * 1.2 + i * 100).map((x) => ({ x, y: yAt(x) })));
    }
    const cross = pitch * 2;
    for (let i = -Math.floor(inner / cross); i <= Math.floor(inner / cross); i++) {
      cut(Array.from({ length: Math.ceil((inner * 2.4) / 100) }, (_, k) => ({ x: hex.x + i * cross, y: hex.y - inner * 1.2 + k * 100 })));
    }
    // The park has to stay clear while houses are placed.
    b.reserve({ x0: hex.x - park * 0.7, y0: hex.y - park * 0.7, x1: hex.x + park * 0.7, y1: hex.y + park * 0.7 });
    for (const yAt of streets) {
      for (let x = hex.x - inner; x < hex.x + inner; x += 330) {
        for (const side of ['s', 'n'] as const) {
          if (rng.chance(0.12)) continue;
          const w = rng.range(210, 250);
          const h = rng.range(150, 175);
          const y = yAt(x) + (side === 's' ? -1 : 1) * (70 + 50 + h / 2);
          const box = { x0: x - w / 2 - 20, y0: y - h / 2 - 20, x1: x + w / 2 + 20, y1: y + h / 2 + 20 };
          if (!this.inside(x, y, 420) || Math.hypot(x - hex.x, y - hex.y) < park + 280 || !b.freeBox(box)) continue;
          this.building('house', x, y, w, h, { side, floors: rng.chance(0.5) ? 2 : 1, basement: rng.chance(0.35) });
        }
      }
    }
    // A broken playground in the middle.
    const toys: [string, number, number, number, number][] = [['swings', -190, -120, 170, 60], ['slide', 170, -130, 70, 170], ['seesaw', -150, 160, 160, 40], ['roundabout', 170, 150, 110, 110]];
    for (const [k, dx, dy, w, h] of toys) {
      const p = { x: hex.x + dx, y: hex.y + dy };
      b.circle(p.x, p.y, Math.min(w, h) / 2, true);
      this.prop(k, p, w, h, 5, rng.range(-0.25, 0.25));
    }
    this.scatter(420_000, 10, (p) => this.prop('ooze', p, rng.range(70, 220), rng.range(50, 150), 3));
    this.scatter(1_600_000, 60, (p) => this.tree(p, 0, 'deadtree'));
    this.packs(1_500_000, { zombie: 1 }, 1, 4);
    this.loot(9_000_000, { cure: 3, medkit: 2, dagger: 2, sword: 1, pistol: 1 });
  }

  downtown() {
    const { b, rng, hex, inner } = this;
    const pitch = 920;
    const road = 200;
    const slab = pitch - road;
    const n = Math.floor(inner / pitch) + 1;
    const doors: Vec[] = [];
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        const x = hex.x + i * pitch;
        const y = hex.y + j * pitch;
        if (!this.inside(x, y, 620)) continue;
        const middle = !i && !j;
        b.paint({ k: middle ? 'plaza' : 'slab', x, y, w: slab, h: slab, z: 2, v: rng.next() });
        if (middle) doors.push(this.building('tower', x, y, 560, 540));
        else doors.push(this.building('office', x, y, rng.range(400, 470), rng.range(330, 420), { floors: rng.int(2, 5) }));
        for (let k = middle ? 0 : rng.int(0, 3); k > 0; k--) {
          const p = { x: x + rng.range(-330, 330), y: y + rng.range(-330, 330) };
          if (!b.free(p.x, p.y, 44)) continue;
          b.circle(p.x, p.y, 24, true);
          this.prop('rubble', p, 70, 60);
        }
        // Wrecks sit in the road to the right of and below each block. Sidewalks always stay clear.
        for (const across of [true, false]) {
          if (!rng.chance(0.6)) continue;
          const jam = rng.chance(0.25); // a jam fills the road from kerb to kerb
          const along = rng.range(-300, 300);
          const cars = jam ? 3 : rng.int(1, 2);
          for (let c = 0; c < cars; c++) {
            const off = jam ? (c - 1) * 62 : rng.range(-48, 48);
            const s = along + (jam ? rng.range(-14, 14) : c * 130);
            const p = across ? { x: x + pitch / 2 + off, y: y + s } : { x: x + s, y: y + pitch / 2 + off };
            this.car(p, (across ? Math.PI / 2 : 0) + rng.range(-0.25, 0.25), doors);
          }
        }
      }
    }
    for (let i = -n - 1; i <= n; i++) {
      for (const flip of [false, true]) {
        const line = Array.from({ length: Math.ceil((inner * 2.4) / 100) }, (_, k) => {
          const along = -inner * 1.2 + k * 100;
          return flip ? { x: hex.x + along, y: hex.y + (i + 0.5) * pitch } : { x: hex.x + (i + 0.5) * pitch, y: hex.y + along };
        }).filter((p) => this.inside(p.x, p.y, 240));
        for (let k = 0; k < line.length - 1; k += 6) b.paint({ k: 'dash', x: 0, y: 0, w: 5, h: 0, z: 1, pts: line.slice(k, k + 7) });
      }
    }
    this.scatter(300_000, 5, (p) => this.prop('crack', p, rng.range(80, 200), rng.range(60, 140), 3, rng.range(0, 3)));
    this.packs(1_900_000, { zombie: 3, modern: 2 }, 1, 3);
    this.loot(6_000_000, { pistol: 3, shotgun: 2, rifle: 1, cure: 3, medkit: 3 });
  }

  /** Skips any wreck that would stand near a door, so every building can always be entered. */
  private car(p: Vec, rot: number, doors: Vec[]) {
    if (!this.inside(p.x, p.y) || doors.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < 130) || !this.b.free(p.x, p.y, 24)) return;
    const dx = Math.cos(rot) * 24;
    const dy = Math.sin(rot) * 24;
    this.b.line({ x: p.x - dx, y: p.y - dy }, { x: p.x + dx, y: p.y + dy }, 22);
    this.prop('car', p, 94, 46, 5, rot);
  }

  ocean() {
    const { b, rng, hex, inner } = this;
    const shore: Blob = { x: hex.x, y: hex.y, r: inner * 0.88, wobble: 0.05, phase: rng.range(0, 6) };
    const deep: Blob = { ...shore, r: inner * 0.6, wobble: 0.09 };
    this.water(shore, deep);
    b.paint({ k: 'blob', x: 0, y: 0, w: 14, h: 0, z: 1, pts: blobPoints({ ...shore, r: shore.r * 1.012 }, 240), c: '#e8dcb4' });
    b.paint({ k: 'blob', x: 0, y: 0, w: 0, h: 0, z: 2, pts: blobPoints(shore, 240), c: '#55a3b5' });
    b.paint({ k: 'blob', x: 0, y: 0, w: 0, h: 0, z: 2.1, pts: blobPoints({ ...shore, r: inner * 0.74 }, 200), c: '#3f8ba3' });
    b.paint({ k: 'blob', x: 0, y: 0, w: 0, h: 0, z: 2.2, pts: blobPoints(deep, 200), c: '#1f5f86' });
    b.paint({ k: 'blob', x: 0, y: 0, w: 0, h: 0, z: 2.3, pts: blobPoints({ ...deep, r: inner * 0.38 }, 160), c: '#174b6e' });
    this.scatter(500_000, 5, (p) => { if (inBlob(shore, p.x, p.y)) this.prop('wave', p, rng.range(50, 120), 20, 3); });
    this.packs(4_500_000, EVERYTHING, 1, 2);
    this.loot(14_000_000, { spear: 2, bow: 1, sword: 1, cure: 1, medkit: 1 });
  }

  desert() {
    const { b, rng, hex, inner } = this;
    // The pyramid stands near one of the edges.
    const a = rng.range(0, Math.PI * 2);
    const size = 620;
    const reach = inner * 0.98 - 520;
    this.building('pyramid', hex.x + Math.cos(a) * reach, hex.y + Math.sin(a) * reach, size, size);
    this.scatter(900_000, 10, (p) => this.prop('mound', p, rng.range(160, 380), rng.range(90, 190), 2));
    this.scatter(1_400_000, 60, (p) => {
      b.circle(p.x, p.y, 15);
      this.prop('cactus', p, 54, 64);
    });
    this.packs(9_000_000, { zombie: 1 }, 1, 1);
    this.scatter(6_000_000, 90, (p) => {
      this.spawn(p.x, p.y, 'antlion');
      this.prop('burrow', p, 90, 60, 3);
      b.reserve({ x0: p.x - 60, y0: p.y - 60, x1: p.x + 60, y1: p.y + 60 });
    });
    this.loot(16_000_000, { spear: 2, dagger: 1, rifle: 1 });
  }

  forest() {
    const { b, rng, hex } = this;
    this.building('shack', hex.x, hex.y, 180, 140);
    const fire = this.spot(130, 0.06, 0.6);
    if (fire) {
      b.circle(fire.x, fire.y, 20, true);
      b.reserve({ x0: fire.x - 110, y0: fire.y - 110, x1: fire.x + 110, y1: fire.y + 110 });
      this.prop('campfire', fire, 60, 60);
      b.fires.push(fire);
    }
    const pond = rng.chance(0.65) ? this.spot(330, 0.1, 0.7) : null;
    if (pond) {
      const blob: Blob = { ...pond, r: 250, wobble: 0.14, phase: rng.range(0, 6) };
      this.water(blob, null);
      b.paint({ k: 'blob', x: 0, y: 0, w: 10, h: 0, z: 2, pts: blobPoints(blob, 80), c: '#4c8a93' });
      b.reserve({ x0: pond.x - 300, y0: pond.y - 300, x1: pond.x + 300, y1: pond.y + 300 });
    }
    this.scatter(700_000, 90, (p) => {
      const half = rng.range(40, 75);
      b.line({ x: p.x - half, y: p.y }, { x: p.x + half, y: p.y }, 13);
      this.prop('log', p, half * 2 + 26, 28);
    });
    this.scatter(36_000, 62, (p) => this.tree(p, rng.range(66, 100)));
    this.scatter(700_000, 30, (p) => this.prop('bush', p, rng.range(38, 60), rng.range(34, 50), 4));
    this.packs(3_200_000, { wolf: 12, mutant: 1, zombie: 1, modern: 0.5 }, 1, 3);
    this.loot(12_000_000, { bow: 3, dagger: 1, spear: 1 });
  }

  tundra(): Vec | null {
    const { b, rng, hex, inner } = this;
    const levels = [0.84, 0.66, 0.48, 0.32, 0.17];
    const shades = ['#dbe6ee', '#e3ecf2', '#eaf1f6', '#f1f6f9', '#f8fbfd'];
    levels.forEach((f, i) => {
      const blob: Blob = { x: hex.x, y: hex.y, r: inner * f, wobble: 0.05, phase: rng.range(0, 6) };
      b.paint({ k: 'blob', x: 0, y: 0, w: 0, h: 0, z: 1 + i * 0.1, pts: blobPoints(blob, 160), c: shades[i] });
      const stairs = 6 - i;
      const turn = rng.range(0, Math.PI * 2);
      const gaps = Array.from({ length: stairs }, (_, s) => turn + ((s + rng.range(-0.2, 0.2)) / stairs) * Math.PI * 2);
      const half = 75 / blob.r; // half the width of a stairway, as an angle
      for (const g of gaps) {
        const r = blobRadius(blob, g);
        const p = { x: hex.x + Math.cos(g) * r, y: hex.y + Math.sin(g) * r };
        this.prop('steps', p, 130, 140, 4, g);
        b.reserve({ x0: p.x - 130, y0: p.y - 130, x1: p.x + 130, y1: p.y + 130 });
      }
      // The cliff itself runs from each stairway to the next.
      const sorted = gaps.map((g) => ((g % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)).sort((x, y) => x - y);
      sorted.forEach((g, k) => {
        const from = g + half;
        const to = (sorted[k + 1] ?? sorted[0] + Math.PI * 2) - half;
        const n = Math.max(2, Math.ceil(((to - from) * blob.r) / 80));
        const pts = Array.from({ length: n + 1 }, (_, s) => {
          const a = from + ((to - from) * s) / n;
          const r = blobRadius(blob, a);
          return { x: hex.x + Math.cos(a) * r, y: hex.y + Math.sin(a) * r };
        });
        for (let s = 0; s < n; s++) b.line(pts[s], pts[s + 1], 11);
        for (let s = 0; s < n; s += 6) {
          const part = pts.slice(s, s + 7);
          b.paint({ k: 'road', x: 0, y: 0, w: 26, h: 0, z: 4, pts: part, c: '#7f909d' });
          b.paint({ k: 'road', x: 0, y: 0, w: 10, h: 0, z: 4.1, pts: part, c: '#56646f' });
        }
      });
    });
    this.prop('peak', hex, 220, 200, 5);
    b.circle(hex.x, hex.y, 70);
    const hole = this.spot(100, 0.25, 0.75);
    this.rocks(900_000, 'snowrock');
    this.scatter(700_000, 60, (p) => this.tree(p, 0, 'pine'));
    this.packs(3_500_000, { direwolf: 1 }, 1, 3);
    this.loot(16_000_000, { spear: 1, sword: 1, bow: 1 });
    return hole;
  }
}

/** A* over a square grid. Never cuts the corner of a blocked cell. */
function findPath(open: Uint8Array, cost: Float32Array, n: number, from: number, goals: Set<number>): number[] | null {
  const best = new Map<number, number>([[from, 0]]);
  const prev = new Map<number, number>();
  const heap: [number, number][] = [[0, from]];
  while (heap.length) {
    const [d, c] = popMin(heap);
    if (goals.has(c)) {
      const path = [c];
      for (let p = prev.get(c); p !== undefined; p = prev.get(p)) path.push(p);
      return path.reverse();
    }
    if (d > best.get(c)!) continue;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const t = c + dx + dy * n;
        if ((!dx && !dy) || !open[t] || (dx && dy && (!open[c + dx] || !open[c + dy * n]))) continue;
        const nd = d + cost[t] * (dx && dy ? 1.42 : 1);
        if (nd >= (best.get(t) ?? Infinity)) continue;
        best.set(t, nd);
        prev.set(t, c);
        pushHeap(heap, [nd, t]);
      }
    }
  }
  return null;
}
function pushHeap(h: [number, number][], v: [number, number]) {
  let i = h.push(v) - 1;
  while (i) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function popMin(h: [number, number][]) {
  const top = h[0];
  const last = h.pop()!;
  if (!h.length) return top;
  h[0] = last;
  for (let i = 0; ;) {
    let m = i;
    for (const c of [2 * i + 1, 2 * i + 2]) if (c < h.length && h[c][0] < h[m][0]) m = c;
    if (m === i) return top;
    [h[m], h[i]] = [h[i], h[m]];
    i = m;
  }
}

/** Rounds corners by cutting them twice (Chaikin). The curve never leaves the original path's corners. */
function round(pts: Vec[]): Vec[] {
  let out = pts;
  for (let k = 0; k < 2; k++) {
    const next = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const [a, b] = [out[i], out[i + 1]];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

export function makeOverworld(seed: number, options: WorldOptions): Overworld {
  const hexes = new HexMap(seed, options);
  const b = new Builder();
  const buildings = new Map<string, Building>();
  const water: Overworld['water'] = [];
  const sinkholes: Sinkhole[] = [];
  const safe: Overworld['safe'] = [];
  const regions: Region[] = [];
  const rng = new Rng(seed, 'overworld');
  const { inner } = hexes;

  // Tunnels open in the grasslands, in two other biomes, and sometimes in one more.
  const diggable = rng.shuffle(hexes.hexes.filter((h) => !['white', 'ocean', 'grass'].includes(h.biome)));
  const dug = diggable.slice(0, rng.chance(0.5) ? 3 : 2);
  const tunnelDoors: Overworld['tunnelDoors'] = [];
  const open = (r: Region, near?: Vec) => {
    let p: Vec | null = null;
    if (near) {
      for (let i = 0; i < 40 && !p; i++) {
        const a = r.rng.range(0, Math.PI * 2);
        const q = { x: near.x + Math.cos(a) * 640, y: near.y + Math.sin(a) * 640 };
        if (b.free(q.x, q.y, 70)) p = q;
      }
    }
    p ??= r.spot(80, 0.15, 0.7, 400) ?? r.spot(45, 0, 1, 2000);
    if (!p) return;
    const id = `t:${r.hex.index}`;
    b.reserve({ x0: p.x - 70, y0: p.y - 70, x1: p.x + 70, y1: p.y + 70 });
    b.paint({ k: 'dirthole', x: p.x, y: p.y, w: 84, h: 64, z: 4 });
    b.portals.push({ id, x: p.x, y: p.y, label: 'Climb down into the tunnel', zone: 'tunnels', at: id });
    tunnelDoors.push({ id, x: p.x, y: p.y, biome: r.hex.biome });
  };

  let start: Vec = { x: 0, y: 0 };
  const arrive: Vec[] = [];
  for (const hex of hexes.hexes) {
    const r = new Region(hex, seed, inner, b, { buildings, water });
    regions.push(r);
    if (hex.biome === 'grass') {
      const a = r.rng.range(0, Math.PI * 2);
      const d = Math.max(0, inner - 1500) * r.rng.range(0, 0.6);
      start = { x: hex.x + Math.cos(a) * d, y: hex.y + Math.sin(a) * d };
      r.grass(start);
      open(r, start);
      arrive[hex.index] = start;
      continue;
    }
    if (hex.biome === 'tundra') {
      const hole = r.tundra();
      if (hole) {
        b.reserve({ x0: hole.x - 70, y0: hole.y - 70, x1: hole.x + 70, y1: hole.y + 70 });
        b.paint({ k: 'icehole', x: hole.x, y: hole.y, w: 70, h: 50, z: 4 });
        b.portals.push({ id: `c:${hex.index}`, ...hole, label: 'Drop into the hole', zone: `cave:${hex.index}`, at: 'out' });
      }
    } else if (hex.biome !== 'white') r[hex.biome]();
    if (hex.biome === 'ocean' && r.rng.chance(0.75)) {
      const a = r.rng.range(0, Math.PI * 2);
      const d = inner * r.rng.range(0.08, 0.25);
      const s = { x: hex.x + Math.cos(a) * d, y: hex.y + Math.sin(a) * d, r: Math.min(700, inner * 0.28), core: 46 };
      sinkholes.push(s);
      b.paint({ k: 'whirl', x: s.x, y: s.y, w: s.r * 2, h: s.r * 2, z: 3 });
    }
    if (dug.includes(hex)) open(r);
    arrive[hex.index] = r.spot(40, hex.biome === 'white' || hex.biome === 'ocean' ? 0.8 : 0.5, 0.85, 300) ?? { x: hex.x, y: hex.y + inner - 230 };
  }

  // Fewer enemies than there used to be. Ant lions stay, because their burrows are already dug.
  const thin = new Rng(seed, 'thin');
  b.spawns = b.spawns.filter((s) => thin.chance(0.75) || s.kind === 'antlion');
  for (const p of [...arrive, ...b.spawns, ...b.loot]) b.reserve({ x0: p.x - 45, y0: p.y - 45, x1: p.x + 45, y1: p.y + 45 });
  regions.forEach((r) => r.supplies(seed, { safe }));

  const xs = hexes.hexes.map((h) => h.x);
  const ys = hexes.hexes.map((h) => h.y);
  const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const { pit } = regions.find((r) => r.hex.biome === 'grass')!;
  const towers = [...buildings.values()].filter((q) => q.kind === 'tower');
  const camps = regions.flatMap((r) => r.war(seed, water, sinkholes));
  const { plane, parts } = wreck(new Rng(seed, 'plane'), regions, camps, b);
  const study = towers.length ? signalHome(new Rng(seed, 'study'), buildings, b) : null;
  const switchAt = pickLever(new Rng(seed, 'lever'), hexes, buildings, b.portals);
  regions.forEach((r) => r.extras(seed));
  return {
    ...b.finish('over', 'Outside', { outdoor: true }),
    hexes, buildings, start, arrive, water, sinkholes, tunnelDoors, pit, middle, safe, switchAt, camps, study, plane, parts,
    reach: Math.max(...hexes.hexes.map((h) => Math.hypot(h.x - middle.x, h.y - middle.y))) + hexes.outer + 200,
    spared: [{ ...pit, r: 260 }, ...towers.map((t) => ({ x: t.x, y: t.y, r: 480 }))],
    sealed: switchAt ? walledOff(hexes) : new Set(),
  };
}

/** One of the offices downtown is somebody's home instead. */
function signalHome(rng: Rng, buildings: Map<string, Building>, b: Builder): string | null {
  const offices = [...buildings.values()].filter((q) => q.kind === 'office');
  if (!offices.length) return null;
  const home = rng.pick(offices);
  Object.assign(home, { kind: 'study', floors: 1 });
  const look = b.features.all.find((f) => f.k === 'office' && f.x === home.x && f.y === home.y);
  if (look) look.k = 'study';
  const door = b.portals.find((q) => q.id === `d:${home.id}`);
  if (door) door.label = LABELS.study;
  return `in:${home.id}:0`;
}

/** A plane that came down long ago. What it lacks was carried off into the creatures' bases. */
function wreck(rng: Rng, regions: Region[], camps: Camp[], b: Builder): Pick<Overworld, 'plane' | 'parts'> {
  const places = rng.shuffle(regions.filter((r) => ['desert', 'tundra', 'forest', 'grass', 'oldtown', 'newtown'].includes(r.hex.biome)));
  let plane: Vec | null = null;
  let home: Region | null = null;
  for (const size of [230, 180, 140]) {
    for (const r of places) {
      if (plane) break;
      r.rng = new Rng(rng.int(1, 1e9), 'wreck');
      plane = r.spot(size, 0.2, 0.9, 200);
      home = r;
    }
  }
  if (!plane || !home) return { plane: null, parts: [] };
  b.line({ x: plane.x - 120, y: plane.y - 40 }, { x: plane.x + 120, y: plane.y - 40 }, 24, true);
  b.reserve({ x0: plane.x - 210, y0: plane.y - 150, x1: plane.x + 210, y1: plane.y + 120 });
  b.paint({ k: 'plane', x: plane.x, y: plane.y - 40, w: 330, h: 230, z: 6 });
  // One from each base, so nobody has to clear the same one twice. Each lies where you'd expect it, if the map has such a place.
  const site = (c: Camp) => (c.id.startsWith('in:') ? 'castle' : regions[c.hex].hex.biome);
  const open = rng.shuffle(camps).sort((p, q) => Number(p.faction === 'deep') - Number(q.faction === 'deep') || Number(site(p) === 'downtown') - Number(site(q) === 'downtown'));
  const parts: Overworld['parts'] = [];
  PART_IDS.forEach((part) => {
    const [first, ...rest] = LIKELY[part];
    const order = rng.chance(0.65) ? [first, ...rest] : [rest[0], first, ...rest.slice(1)];
    const place = order.find((o) => open.some((c) => site(c) === o));
    const camp = place ? open.find((c) => site(c) === place) : open[0];
    if (camp) {
      open.splice(open.indexOf(camp), 1);
      parts.push({ part, zone: camp.id });
      return;
    }
    const p = home!.spot(40, 0, 1, 400);
    if (p) {
      parts.push({ part, zone: 'over' });
      b.loot.push({ id: `part.${part}`, ...p, item: part });
    }
  });
  return parts.length === PART_IDS.length ? { plane, parts } : { plane: null, parts: [] };
}

/** The switch is in the castle, the pyramid or the ice caverns. A map without any of them has no wall either. */
function pickLever(rng: Rng, hexes: HexMap, buildings: Map<string, Building>, portals: Zone['portals']): Overworld['switchAt'] {
  const places = [...buildings.values()].flatMap((b) => (
    b.kind === 'castle' ? [{ zone: `in:${b.id}:1`, where: 'the castle' }] : b.kind === 'pyramid' ? [{ zone: `in:${b.id}:0`, where: 'the pyramid' }] : []));
  for (const h of hexes.hexes) if (portals.some((p) => p.id === `c:${h.index}`)) places.push({ zone: `cave:${h.index}`, where: 'the ice caverns' });
  return places.length ? rng.pick(places) : null;
}

/** Every downtown that can be walled off without cutting the rest of the map in two. */
function walledOff(hexes: HexMap): Set<number> {
  const out = new Set<number>();
  const joined = (without: Set<number>) => {
    const left = hexes.hexes.filter((h) => !without.has(h.index));
    const seen = new Set([left[0]]);
    const todo = [left[0]];
    while (todo.length) {
      const a = todo.pop()!;
      for (const h of left) {
        if (seen.has(h) || Math.hypot(h.x - a.x, h.y - a.y) > hexes.inner * 2.2) continue;
        seen.add(h);
        todo.push(h);
      }
    }
    return seen.size === left.length;
  };
  for (const h of hexes.hexes) if (h.biome === 'downtown' && joined(new Set([...out, h.index]))) out.add(h.index);
  return out;
}

/** The pure white biome's hole. It grows through every day and reaches past its own borders by the end. */
export function holesAt(over: Overworld, day: number, minutes: number) {
  const age = Math.min(7, day - 1 + Math.max(0, minutes - 480) / 960); // it stops when day 7 ends
  return over.hexes.hexes.filter((h) => h.biome === 'white')
    .map((h) => ({ x: h.x, y: h.y, r: over.hexes.inner * (0.12 + 0.155 * age) }));
}

export const biomeName = (id: BiomeId) => BIOMES[id];
