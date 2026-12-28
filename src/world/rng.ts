/** Seeded random numbers. The same seed and tag always give the same sequence, so a save only stores its seed. */
export class Rng {
  private s: number;

  constructor(seed: number, tag = '') {
    let x = (seed ^ 0x9e3779b9) >>> 0;
    for (const ch of tag) x = Math.imul(x ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    this.s = x;
    this.next();
  }

  next() {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(a: number, b: number) { return Math.floor(this.range(a, b + 1)); }
  chance(p: number) { return this.next() < p; }
  pick<T>(list: readonly T[]): T { return list[Math.floor(this.next() * list.length)]; }

  shuffle<T>(list: readonly T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  /** Picks a key by weight. */
  weighted<K extends string>(weights: Partial<Record<K, number>>): K {
    const all = Object.entries(weights) as [K, number][];
    let r = this.next() * all.reduce((n, [, w]) => n + w, 0);
    for (const [k, w] of all) if ((r -= w) <= 0) return k;
    return all[all.length - 1][0];
  }
}
