// The biome map: pointy-top hexagons in staggered rows.
import type { Vec } from '../sim/geometry.ts';
import { Rng } from './rng.ts';
import { BIOME_IDS, biomeWidth } from './biomes.ts';
import type { BiomeId, WorldOptions } from './biomes.ts';

export interface Hex { index: number; biome: BiomeId; x: number; y: number }

const COS30 = Math.sqrt(3) / 2;
/** How far a point is from the middle, measured so that the hexagon's edge is always at `inner`. */
export const hexNorm = (dx: number, dy: number) => Math.max(Math.abs(dx), Math.abs(dx) / 2 + Math.abs(dy) * COS30);

export class HexMap {
  hexes: Hex[] = [];
  inner: number; // centre to the middle of an edge
  outer: number; // centre to a corner

  constructor(seed: number, options: WorldOptions) {
    const rng = new Rng(seed, 'map');
    const n = options.biomes ?? rng.int(9, 12);
    this.inner = biomeWidth(options.crossing) / 2;
    this.outer = this.inner / COS30;
    // One of each biome first, in a random order. Bigger maps repeat anything except the grasslands.
    const others = BIOME_IDS.filter((b) => b !== 'grass');
    const picked: BiomeId[] = ['grass', ...rng.shuffle(others).slice(0, n - 1)];
    while (picked.length < n) picked.push(rng.pick(others));
    const cols = Math.ceil(Math.sqrt(n));
    rng.shuffle(picked).forEach((biome, index) => {
      const row = Math.floor(index / cols);
      this.hexes.push({ index, biome, x: this.inner * 2 * ((index % cols) + (row % 2) / 2), y: this.outer * 1.5 * row });
    });
  }

  /** Bends straight borders a little so biomes meet along natural lines. */
  bend(x: number, y: number): Vec {
    return {
      x: Math.sin(y / 700 + 1.3) * 80 + Math.sin(y / 260) * 28,
      y: Math.sin(x / 650) * 80 + Math.sin(x / 240 + 2) * 28,
    };
  }

  private unbend(x: number, y: number): Vec {
    let qx = x;
    let qy = y;
    for (let i = 0; i < 2; i++) {
      const b = this.bend(qx, qy);
      qx = x - b.x;
      qy = y - b.y;
    }
    return { x: qx, y: qy };
  }

  /** The nearest biome, and how far outside it the point is (negative means inside). */
  locate(x: number, y: number): { hex: Hex; out: number } {
    const q = this.unbend(x, y);
    let hex = this.hexes[0];
    let best = Infinity;
    for (const h of this.hexes) {
      const d = hexNorm(q.x - h.x, q.y - h.y);
      if (d < best) {
        best = d;
        hex = h;
      }
    }
    return { hex, out: best - this.inner };
  }

  at(x: number, y: number): Hex | null {
    const { hex, out } = this.locate(x, y);
    return out < 0 ? hex : null;
  }

  outline(h: Hex): Vec[] {
    const pts: Vec[] = [];
    for (let i = 0; i < 6; i++) {
      const [a, b] = [i, i + 1].map((k) => ((k * 60 - 30) * Math.PI) / 180);
      const steps = Math.ceil(this.outer / 80);
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const x = h.x + this.outer * (Math.cos(a) * (1 - t) + Math.cos(b) * t);
        const y = h.y + this.outer * (Math.sin(a) * (1 - t) + Math.sin(b) * t);
        const d = this.bend(x, y);
        pts.push({ x: x + d.x, y: y + d.y });
      }
    }
    return pts;
  }
}
