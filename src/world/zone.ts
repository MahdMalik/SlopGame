// A zone is one continuous place: the overworld, a floor of a building, the tunnels or the void.
import type { Vec } from '../sim/geometry.ts';
import type { GearId, WeaponId } from '../sim/weapons.ts';
import type { FoodId } from '../sim/survival.ts';
import { Grid, around } from './grid.ts';
import type { Box } from './grid.ts';
import { Rng } from './rng.ts';
import type { BiomeId } from './biomes.ts';

/** Things you can't walk through. Low ones (cliffs, tables, logs) still let shots and sight past. */
export type Solid = { low?: boolean } & (
  | { k: 'circle'; x: number; y: number; r: number }
  | { k: 'rect'; x0: number; y0: number; x1: number; y1: number }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; r: number });

/** Something painted on the ground. Lower z is painted first. */
export interface Feature {
  k: string;
  x: number; y: number; w: number; h: number;
  z: number;
  rot?: number;
  v?: number; // variant, 0 to 1
  c?: string;
  side?: 'n' | 's';
  pts?: Vec[];
}

export interface Portal {
  id: string;
  x: number; y: number;
  label: string; // "Enter the hut"
  zone: string;
  at: string; // the portal you come out of
  locked?: string; // why it can't be used
}

export type EnemyKind = 'mutant' | 'modern' | 'zombie' | 'mummy' | 'wolf' | 'direwolf' | 'knight' | 'octopus' | 'antlion' | 'crow' | 'contestant' | 'mastermind';
export interface Spawn { id: string; x: number; y: number; kind: EnemyKind; chief?: boolean }
/** What the plane is missing. */
export type PartId = 'propeller' | 'fuel' | 'battery';
export const PART_IDS: PartId[] = ['propeller', 'fuel', 'battery'];
export const PART_NAMES: Record<PartId, string> = { propeller: 'propeller', fuel: 'can of aviation fuel', battery: 'aircraft battery' };
export type LootId = WeaponId | 'cure' | 'medkit' | FoodId | 'soda' | 'canteen' | 'torch' | 'key' | GearId | PartId | 'beacon';
export interface Loot { id: string; x: number; y: number; item: LootId }
/** A corridor or cave room: anywhere within r of the line can be walked on. */
export interface Walk { x1: number; y1: number; x2: number; y2: number; r: number }
interface Tree { x: number; y: number; r: number; v: number }

export interface Zone {
  id: string;
  name: string;
  outdoor: boolean;
  dark: number; // 0 is fully lit
  floor: string; // ground colour, for zones that aren't the overworld
  bounds: Box | null;
  solids: Grid<Solid>;
  features: Grid<Feature>;
  trees: Grid<Tree>;
  walk: Grid<Walk> | null;
  portals: Portal[];
  spawns: Spawn[];
  loot: Loot[];
  biome: BiomeId | null; // whose music plays
  icicles: boolean;
  fires: Vec[]; // campfires: warmth, and a light for your torch
  haven: boolean; // no enemies, and your mind recovers fast
  camp?: string; // the id of the creature base this is
  air?: (Vec & { r: number })[]; // under water: the pockets where you can breathe
  tint?: string; // the colour of a cave's ground
  desk?: Vec; // papers worth reading
  lever: Vec | null; // the switch that drops the wall around downtown
  abyss: (Vec & { r: number }) | null; // the end of the depths
  /** A view of the overworld from above, painted behind the zone. */
  backdrop: { x: number; y: number; scale: number } | null;
}

const boxGap = (b: Box, x: number, y: number) =>
  Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));

/** Collects the contents of a zone and remembers which ground is already used. */
export class Builder {
  solids = new Grid<Solid>();
  features = new Grid<Feature>();
  trees = new Grid<Tree>();
  portals: Portal[] = [];
  spawns: Spawn[] = [];
  loot: Loot[] = [];
  fires: Vec[] = [];
  private used = new Grid<Box>();

  reserve(box: Box) { this.used.add(box, box); }

  /** Whether a circle touches nothing that was reserved. */
  free(x: number, y: number, r: number) {
    let ok = true;
    this.used.each(around(x, y, r), (b) => { if (ok && boxGap(b, x, y) < r) ok = false; });
    return ok;
  }

  freeBox(b: Box) {
    let ok = true;
    this.used.each(b, (u) => { if (u.x0 < b.x1 && u.x1 > b.x0 && u.y0 < b.y1 && u.y1 > b.y0) ok = false; });
    return ok;
  }

  paint(f: Feature) {
    if (f.pts) {
      const xs = f.pts.map((p) => p.x);
      const ys = f.pts.map((p) => p.y);
      this.features.add(f, { x0: Math.min(...xs) - f.w, y0: Math.min(...ys) - f.w, x1: Math.max(...xs) + f.w, y1: Math.max(...ys) + f.w });
    } else {
      this.features.add(f, around(f.x, f.y, Math.hypot(f.w, f.h) / 2 + 30));
    }
  }

  circle(x: number, y: number, r: number, low = false) {
    this.solids.add({ k: 'circle', x, y, r, low }, around(x, y, r));
    this.reserve(around(x, y, r));
  }

  rect(x: number, y: number, w: number, h: number, low = false) {
    const box = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
    this.solids.add({ k: 'rect', ...box, low }, box);
    this.reserve(box);
  }

  line(a: Vec, b: Vec, r: number, low = true) {
    const box = { x0: Math.min(a.x, b.x) - r, y0: Math.min(a.y, b.y) - r, x1: Math.max(a.x, b.x) + r, y1: Math.max(a.y, b.y) + r };
    this.solids.add({ k: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, r, low }, box);
    this.reserve(box);
  }

  finish(id: string, name: string, extra: Partial<Zone> = {}): Zone {
    return {
      id, name, outdoor: false, dark: 0, floor: '#000', bounds: null, walk: null, biome: null, icicles: false, backdrop: null, fires: this.fires, haven: false, lever: null, abyss: null,
      solids: this.solids, features: this.features, trees: this.trees, portals: this.portals, spawns: this.spawns, loot: this.loot,
      ...extra,
    };
  }
}

/** A round shape with a wobbly edge: lakes, coasts and cliffs. */
export interface Blob { x: number; y: number; r: number; wobble: number; phase: number }
export const blobRadius = (b: Blob, a: number) =>
  b.r * (1 + b.wobble * (0.6 * Math.sin(3 * a + b.phase) + 0.4 * Math.sin(7 * a + b.phase * 2)));
export const inBlob = (b: Blob, x: number, y: number) =>
  Math.hypot(x - b.x, y - b.y) < blobRadius(b, Math.atan2(y - b.y, x - b.x));
export function blobPoints(b: Blob, n = 120): Vec[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const r = blobRadius(b, a);
    return { x: b.x + Math.cos(a) * r, y: b.y + Math.sin(a) * r };
  });
}

/** Connects every point with the shortest links, then adds a few extra so there are loops. */
export function connect(rng: Rng, pts: Vec[], extra: number): [number, number][] {
  const d = (i: number, j: number) => Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
  const links: [number, number][] = [];
  const joined = new Set([0]);
  while (joined.size < pts.length) {
    let best: [number, number] | null = null;
    for (const i of joined) {
      for (let j = 0; j < pts.length; j++) if (!joined.has(j) && (!best || d(i, j) < d(...best))) best = [i, j];
    }
    links.push(best!);
    joined.add(best![1]);
  }
  for (let k = 0; k < extra && pts.length > 2; k++) {
    const i = rng.int(0, pts.length - 1);
    const near = pts.map((_, j) => j).filter((j) => j !== i && !links.some(([a, b]) => (a === i && b === j) || (a === j && b === i)))
      .sort((a, b) => d(i, a) - d(i, b))[0];
    if (near !== undefined) links.push([i, near]);
  }
  return links;
}
