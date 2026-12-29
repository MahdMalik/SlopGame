// Paints everything that never moves. Each patch of ground is painted once onto a canvas and then reused.
import { Rng } from '../world/rng.ts';
import { overlaps } from '../world/grid.ts';
import type { Box } from '../world/grid.ts';
import type { BiomeId } from '../world/biomes.ts';
import type { Overworld } from '../world/overworld.ts';
import type { Feature, Zone } from '../world/zone.ts';
import type { Vec } from '../sim/geometry.ts';

type G = CanvasRenderingContext2D;
export const DEAD_GROUND = '#3b3734';
export const GROUND: Record<BiomeId, string> = {
  grass: '#55713f', oldtown: '#5d573c', newtown: '#4d4a55', downtown: '#494b50', ocean: '#d9c793',
  desert: '#d6b676', forest: '#38532f', tundra: '#d0dce5', white: '#ffffff',
};

const poly = (g: G, pts: Vec[]) => {
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
};
const rect = (g: G, c: string, x: number, y: number, w: number, h: number) => {
  g.fillStyle = c;
  g.fillRect(x, y, w, h);
};
const round = (g: G, c: string, x: number, y: number, w: number, h: number, r: number) => {
  g.fillStyle = c;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
};
const oval = (g: G, c: string, x: number, y: number, rx: number, ry: number) => {
  g.fillStyle = c;
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
};
const line = (g: G, c: string, w: number, ...p: number[]) => {
  g.strokeStyle = c;
  g.lineWidth = w;
  g.beginPath();
  g.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
  g.stroke();
};
const pick = <T>(list: readonly T[], v: number) => list[Math.min(list.length - 1, Math.floor(v * list.length))];

/** A building seen from above with its front wall showing, so it's clear where the door is. */
function house(g: G, f: Feature, roof: string, wall: string, door: string, ridge: string) {
  const { w, h } = f;
  const front = 34;
  const north = f.side === 'n';
  rect(g, '#0004', -w / 2 + 8, -h / 2 + 10, w, h);
  rect(g, wall, -w / 2, -h / 2, w, h);
  const top = north ? -h / 2 + front : -h / 2;
  rect(g, roof, -w / 2 - 7, top - 5, w + 14, h - front + 5);
  rect(g, '#0002', -w / 2 - 7, top + (h - front) / 2, w + 14, (h - front) / 2);
  line(g, ridge, 5, -w / 2 - 7, top + (h - front) / 2, w / 2 + 7, top + (h - front) / 2);
  const y = north ? -h / 2 : h / 2 - front;
  rect(g, door, -15, y, 30, front);
  oval(g, '#e0a13c', north ? -8 : 8, y + front / 2, 2.5, 2.5);
  return y;
}
const windows = (g: G, f: Feature, y: number, c: string, step: number) => {
  for (let x = -f.w / 2 + 26; x < f.w / 2 - 30; x += step) if (Math.abs(x + 10) > 34) rect(g, c, x, y + 8, 20, 15);
};

const DRAW: Record<string, (g: G, f: Feature, v: number) => void> = {
  // buildings
  hut(g, f, v) {
    const y = house(g, f, pick(['#6b4a2a', '#5d4126', '#75532f'], v), '#8a6a45', '#3a2413', '#4a3119');
    for (let k = -f.w / 2 + 14; k < f.w / 2; k += 22) line(g, '#0002', 2, k, -f.h / 2, k, f.h / 2 - 34);
    windows(g, f, y, '#d9a94e', 70);
  },
  shack(g, f) {
    const y = house(g, f, '#5b4327', '#7a5a38', '#2f1e10', '#3f2c17');
    windows(g, f, y, '#d9a94e', 60);
  },
  house(g, f, v) {
    const y = house(g, f, pick(['#5c4a63', '#4b5568', '#6a4a55'], v), '#8f8794', '#2c2433', '#3a3044');
    windows(g, f, y, v > 0.6 ? '#1c1524' : '#7fae6b', 48);
    // Corruption creeping over the roof.
    g.globalAlpha = 0.75;
    oval(g, '#2a1a35', f.w * (v - 0.5) * 0.7, -f.h * 0.15, 34 + v * 24, 22);
    oval(g, '#4b2d5e', f.w * (v - 0.5) * 0.7 + 8, -f.h * 0.15, 16, 10);
    g.globalAlpha = 1;
  },
  office(g, f, v) {
    rect(g, '#0005', -f.w / 2 + 14, -f.h / 2 + 18, f.w, f.h);
    rect(g, pick(['#6d747c', '#77706a', '#5f6b73'], v), -f.w / 2, -f.h / 2, f.w, f.h);
    rect(g, '#0002', -f.w / 2 + 14, -f.h / 2 + 14, f.w - 28, f.h - 96);
    round(g, '#4a4f55', -f.w * 0.3, -f.h * 0.3, 70, 50, 3);
    round(g, '#4a4f55', f.w * 0.12, -f.h * 0.25, 46, 70, 3);
    for (const row of [0, 1]) for (let x = -f.w / 2 + 18; x < f.w / 2 - 30; x += 36) {
      if (row && Math.abs(x + 12) < 44) continue;
      rect(g, (x * 7 + row * 13 + v * 99) % 5 < 2 ? '#1d2228' : '#8fb3c2', x, f.h / 2 - 70 + row * 32, 24, 20);
    }
    rect(g, '#23282d', -30, f.h / 2 - 38, 60, 38);
    // A bite taken out of the roof.
    g.fillStyle = '#2b2d30';
    const x = (v - 0.5) * f.w * 0.6;
    poly(g, [[-60, 0], [-20, 34], [10, 12], [44, 46], [70, 0]].map(([a, b]) => ({ x: x + a, y: -f.h / 2 + b })));
    g.fill();
  },
  tower(g, f) {
    // Pale, round and lit, so it can't be mistaken for an office.
    const { w, h } = f;
    const front = 90;
    rect(g, '#0006', -w / 2 + 34, -h / 2 + 44, w, h);
    rect(g, '#b9a98a', -w / 2, -h / 2, w, h);
    rect(g, '#d8c9a8', -w / 2 + 12, -h / 2 + 12, w - 24, h - front - 12);
    rect(g, '#8f8168', -w / 2, h / 2 - front, w, front);
    const cy = -front / 2 + 6;
    const r = (h - front) / 2 - 16;
    oval(g, '#0003', 8, cy + 10, r, r);
    oval(g, '#8f8168', 0, cy, r, r);
    // The stairs wind twice around it.
    for (let i = 0; i < 88; i++) {
      const t = i / 88;
      const q = Math.PI / 2 + t * Math.PI * 4;
      const out = r - 6 - t * (r - 74);
      line(g, `hsl(40 32% ${52 + t * 32}%)`, 9, Math.cos(q) * out, cy + Math.sin(q) * out, Math.cos(q) * (out - 40), cy + Math.sin(q) * (out - 40));
    }
    oval(g, '#5d5344', 0, cy, 46, 46);
    oval(g, '#e0a13c55', 0, cy, 40, 40);
    oval(g, '#f3c86a', 0, cy, 22, 22);
    oval(g, '#fff3cf', 0, cy, 10, 10);
    for (const x of [-w / 2 + 40, -w / 2 + 130, w / 2 - 170, w / 2 - 80]) {
      rect(g, '#a13a34', x, h / 2 - front + 8, 40, 62);
      oval(g, '#e0a13c', x + 20, h / 2 - front + 36, 9, 9);
    }
    round(g, '#1c1712', -44, h / 2 - 78, 88, 90, 40);
    rect(g, '#1c1712', -44, h / 2 - 38, 88, 38);
  },
  plaza(g, f) {
    round(g, '#a89c84', -f.w / 2, -f.h / 2, f.w, f.h, 6);
    for (let k = 14; k <= 70; k += 28) {
      g.strokeStyle = k % 56 === 14 ? '#c4b797' : '#8c8069';
      g.lineWidth = 8;
      g.strokeRect(-f.w / 2 + k, -f.h / 2 + k, f.w - k * 2, f.h - k * 2);
    }
  },
  garden(g, f, v) {
    round(g, '#4a3822', -f.w / 2, -f.h / 2, f.w, f.h, 6);
    for (let y = -f.h / 2 + 16, k = 0; y < f.h / 2 - 6; y += 22, k++) {
      line(g, '#36281a', 6, -f.w / 2 + 10, y + 7, f.w / 2 - 10, y + 7);
      for (let x = -f.w / 2 + 16; x < f.w / 2 - 8; x += 19) oval(g, pick(['#6f8a3c', '#8a7a35', '#5b7a42', '#b0703a'], (k * 0.37 + v) % 1), x, y, 6, 6);
    }
  },
  stall(g, f, v) {
    rect(g, '#0003', -f.w / 2 + 6, -f.h / 2 + 10, f.w, f.h);
    rect(g, '#6b4a2a', -f.w / 2 + 4, 0, f.w - 8, f.h / 2);
    const n = 8;
    for (let k = 0; k < n; k++) rect(g, k % 2 ? '#cfc0a0' : pick(['#8f3f36', '#3f6275', '#6f7a3a'], v), -f.w / 2 + (k * f.w) / n, -f.h / 2, f.w / n, f.h * 0.66);
    for (let x = -f.w / 2 + 18; x < f.w / 2 - 8; x += 18) oval(g, '#c98a3d', x, f.h / 2 - 11, 5, 5);
  },
  grave(g, f) {
    oval(g, '#0002', 0, 12, 15, 8);
    round(g, '#77736c', -f.w / 2 + 3, -f.h / 2, f.w - 6, f.h - 6, 9);
    line(g, '#4f4c47', 3, 0, -10, 0, 4);
    line(g, '#4f4c47', 3, -5, -5, 5, -5);
  },
  tread(g, f) { rect(g, f.c ?? '#fff', -f.w / 2, -f.h / 2, f.w, f.h); rect(g, '#0003', -f.w / 2, f.h / 2 - 4, f.w, 4); },
  castle(g, f) {
    const { w, h } = f;
    rect(g, '#0005', -w / 2 + 20, -h / 2 + 24, w, h);
    rect(g, '#6f6b66', -w / 2, -h / 2, w, h);
    rect(g, '#4e4a46', -w / 2 + 120, -h / 2 + 100, w - 240, h - 230);
    for (let x = -w / 2; x < w / 2; x += 40) {
      rect(g, '#827d77', x, -h / 2 - 8, 24, 22);
      rect(g, '#827d77', x, h / 2 - 96, 24, 20);
    }
    rect(g, '#5b5752', -w / 2, h / 2 - 78, w, 78);
    for (let x = -w / 2 + 70; x < w / 2 - 60; x += 90) if (Math.abs(x) > 90) rect(g, '#1c1a18', x, h / 2 - 58, 14, 34);
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      oval(g, '#5b5752', (x * w) / 2 - x * 40, (y * h) / 2 - y * 40, 76, 76);
      oval(g, '#827d77', (x * w) / 2 - x * 40, (y * h) / 2 - y * 40, 60, 60);
      oval(g, '#3e2a2a', (x * w) / 2 - x * 40, (y * h) / 2 - y * 40, 38, 38);
    }
    rect(g, '#7a756f', -190, h / 2 - 118, 380, 34); // the balcony
    round(g, '#1d130b', -38, h / 2 - 66, 76, 80, 30);
    rect(g, '#1d130b', -38, h / 2 - 34, 76, 34);
  },
  pyramid(g, f) {
    const s = f.w / 2;
    const face = (c: string, ...p: number[]) => {
      g.fillStyle = c;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(p[0], p[1]);
      g.lineTo(p[2], p[3]);
      g.fill();
    };
    face('#e0c283', -s, -s, s, -s);
    face('#c3a262', s, -s, s, s);
    face('#a98848', s, s, -s, s);
    face('#d2b272', -s, s, -s, -s);
    for (let k = 1; k < 9; k++) {
      g.strokeStyle = '#0002';
      g.lineWidth = 3;
      g.strokeRect((-s * k) / 9, (-s * k) / 9, (s * 2 * k) / 9, (s * 2 * k) / 9);
    }
    rect(g, '#2e2210', -28, s - 62, 56, 62);
    rect(g, '#8a6d36', -40, s - 74, 80, 14);
  },
  home(g, f) {
    house(g, f, '#8c4a3c', '#efe6d2', '#3f6e8c', '#6d382d');
    for (const x of [-f.w / 2 + 40, f.w / 2 - 70]) { rect(g, '#ffffff', x - 3, f.h / 2 - 28, 36, 22); rect(g, '#bfe0ea', x, f.h / 2 - 25, 30, 16); }
    for (let x = -f.w / 2 + 14; x < f.w / 2; x += 26) if (Math.abs(x) > 34) oval(g, pick(['#d8577a', '#e8c34d', '#ffffff'], ((x * 7919) % 97 + 97) % 97 / 97), x, f.h / 2 + 8, 5, 5);
  },
  bar(g, f) {
    house(g, f, '#4a2b3f', '#2c1a24', '#7a2f2f', '#2f1a28');
    round(g, '#140c10', -70, -28, 140, 50, 8);
    g.strokeStyle = '#ff5fa0';
    g.lineWidth = 4;
    g.strokeRect(-64, -22, 128, 38);
    g.fillStyle = '#ffd9a0';
    g.font = 'bold 30px Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('BAR', 0, -2);
  },
  palm(g, f) {
    oval(g, '#0002', 8, 10, f.w / 2.6, f.h / 3);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.3;
      line(g, i % 2 ? '#3f7d3a' : '#4f9245', 11, 0, 0, Math.cos(a) * f.w * 0.27, Math.sin(a) * f.h * 0.25 - 5, Math.cos(a) * f.w * 0.46, Math.sin(a) * f.h * 0.46 + 4);
    }
    oval(g, '#7a5430', 0, 0, 7, 7);
  },
  abyss(g, f) {
    for (let i = 0; i < 7; i++) oval(g, `hsl(280 ${22 - i * 3}% ${22 - i * 3.4}%)`, 0, 0, f.w / 2 + 22 - i * 9, f.h / 2 + 22 - i * 9);
    oval(g, '#000', 0, 0, f.w / 2 - 30, f.h / 2 - 30);
  },
  leverbase(g, f) { round(g, '#0004', -f.w / 2 + 3, -f.h / 2 + 5, f.w, f.h, 6); round(g, '#565b61', -f.w / 2, -f.h / 2, f.w, f.h, 6); round(g, '#24272b', -5, -f.h / 2 + 7, 10, f.h - 14, 4); },
  hearth(g, f) { rect(g, '#6d6660', -f.w / 2, -f.h / 2, f.w, f.h); rect(g, '#16100c', -f.w / 2 + 9, -f.h / 2 + 8, f.w - 18, f.h - 8); oval(g, '#e0752c', 0, f.h / 2 - 9, 14, 10); oval(g, '#ffd56b', 0, f.h / 2 - 7, 7, 6); },
  counter(g, f) { round(g, '#3a2218', -f.w / 2, -f.h / 2, f.w, f.h, 6); round(g, '#7b4b2e', -f.w / 2 + 4, -f.h / 2 + 4, f.w - 8, f.h - 14, 4); for (let x = -f.w / 2 + 30; x < f.w / 2 - 20; x += 46) { rect(g, pick(['#4f8a5b', '#c79a4a', '#a14a3f'], (x + f.w) % 3 / 3), x, -14, 7, 15); } },
  stool(g, f) { oval(g, '#0003', 2, 3, f.w / 2, f.h / 2); oval(g, '#a03b3b', 0, 0, f.w / 2, f.h / 2); },
  jukebox(g, f) { round(g, '#5a2a5f', -f.w / 2, -f.h / 2, f.w, f.h, 14); round(g, '#ffcf6b', -f.w / 2 + 8, -f.h / 2 + 8, f.w - 16, 22, 8); round(g, '#48c0c8', -f.w / 2 + 10, 4, f.w - 20, 22, 4); },
  // outside
  depths(g, f) {
    oval(g, '#6b675f', 0, 0, f.w / 2, f.h / 2);
    oval(g, '#4d4a45', 0, 6, f.w / 2 - 18, f.h / 2 - 16);
    oval(g, '#0b0908', 0, 14, f.w / 2 - 34, f.h / 2 - 32);
    for (let i = -2; i <= 2; i++) line(g, '#7c5b3a', 7, i * 20, -26, i * 20, 58);
    line(g, '#8d6a45', 8, -54, 4, 54, 4);
    line(g, '#8d6a45', 8, -50, 38, 50, 38);
  },
  dirthole(g, f) {
    oval(g, '#7a5c3a', 0, 0, f.w / 2, f.h / 2);
    oval(g, '#130c06', 0, 3, f.w / 2 - 12, f.h / 2 - 12);
    line(g, '#a07a4c', 4, -9, -22, -9, 16);
    line(g, '#a07a4c', 4, 9, -22, 9, 16);
    for (const y of [-12, 0, 11]) line(g, '#a07a4c', 4, -9, y, 9, y);
  },
  icehole(g, f) {
    oval(g, '#b5c9d6', 0, 0, f.w / 2, f.h / 2);
    oval(g, '#16232e', 0, 3, f.w / 2 - 9, f.h / 2 - 9);
  },
  bush(g, f, v) {
    oval(g, '#0003', 3, f.h * 0.3, f.w * 0.5, f.h * 0.25);
    for (const [x, y, r] of [[-0.22, 0.05, 0.3], [0.22, 0.08, 0.28], [0, -0.12, 0.34]]) oval(g, pick(['#3f6a33', '#4a7a3a', '#365c2d'], (v + r) % 1), x * f.w, y * f.h, r * f.w, r * f.w * 0.85);
    if (v > 0.7) for (const [x, y] of [[-8, 0], [10, 4], [2, -9]]) oval(g, '#c8473a', x, y, 3, 3);
  },
  stump(g) {
    oval(g, '#0003', 3, 5, 19, 15);
    oval(g, '#5a3d24', 0, 0, 14, 14);
    oval(g, '#6f4e2f', -2, -2, 9, 9);
  },
  deadtree(g, _f, v) {
    oval(g, '#0003', 4, 8, 20, 12);
    g.save();
    g.rotate(v * 6);
    for (let i = 0; i < 5; i++) {
      g.rotate(1.25);
      line(g, '#3a2e24', 7 - i * 0.6, 0, 0, 24, 5, 46 + i * 3, -4);
      line(g, '#3a2e24', 3, 24, 5, 36, 18);
    }
    g.restore();
    oval(g, '#4a3a2c', 0, 0, 12, 12);
  },
  pine(g, _f, v) {
    oval(g, '#0002', 6, 12, 36, 28);
    for (const [r, c] of [[38, '#2f4f46'], [28, '#3b6156'], [18, '#dfeaf0'], [8, '#ffffff']] as const) {
      g.fillStyle = c;
      g.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + v;
        const d = r * (i % 2 ? 0.72 : 1);
        g.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      }
      g.fill();
    }
  },
  log(g, f) {
    round(g, '#0003', -f.w / 2 + 3, -8, f.w, 26, 12);
    round(g, '#5f4227', -f.w / 2, -14, f.w, 27, 12);
    line(g, '#4a321c', 2, -f.w / 2 + 14, -3, f.w / 2 - 20, -4);
    line(g, '#7b5a37', 2, -f.w / 2 + 20, 5, f.w / 2 - 26, 5);
    oval(g, '#a88356', f.w / 2 - 7, -1, 8, 12);
    oval(g, '#7b5a37', f.w / 2 - 7, -1, 4, 6);
  },
  campfire(g) {
    for (let i = 0; i < 9; i++) oval(g, '#77716a', Math.cos(i * 0.7) * 24, Math.sin(i * 0.7) * 21, 7, 6);
    line(g, '#4a321c', 8, -14, 8, 14, -6);
    line(g, '#4a321c', 8, -14, -6, 14, 8);
    oval(g, '#e0752c', 0, -2, 11, 12);
    oval(g, '#ffd56b', 0, 1, 6, 7);
  },
  mound(g, f) {
    oval(g, '#c3a05f', 6, 8, f.w / 2, f.h / 2);
    oval(g, '#e2c78b', -4, -4, f.w / 2 - 12, f.h / 2 - 12);
    oval(g, '#ecd6a2', -f.w * 0.1, -f.h * 0.12, f.w / 4, f.h / 5);
  },
  cactus(g, _f, v) {
    oval(g, '#0003', 6, 26, 24, 9);
    const c = pick(['#4f7a45', '#5a8650'], v);
    round(g, c, -9, -34, 18, 62, 9);
    round(g, c, -27, -16, 12, 26, 6);
    round(g, c, -24, 0, 18, 11, 5);
    round(g, c, 15, -24, 12, 28, 6);
    round(g, c, 6, -6, 18, 11, 5);
    line(g, '#fff5', 2, 0, -28, 0, 22);
  },
  burrow(g, f) {
    oval(g, '#c0a062', 0, 0, f.w / 2, f.h / 2);
    oval(g, '#a5864b', 0, 3, f.w / 2 - 14, f.h / 2 - 12);
  },
  snowrock(g, f, v) {
    DRAW.rock(g, f, v);
    oval(g, '#f7fbfd', -f.w * 0.08, -f.h * 0.22, f.w * 0.34, f.h * 0.2);
  },
  rock(g, f, v) {
    oval(g, '#0003', 4, f.h * 0.25, f.w * 0.55, f.h * 0.35);
    oval(g, pick(['#7d8288', '#8b8d90', '#6f757c'], v), 0, 0, f.w / 2, f.h / 2);
    oval(g, '#fff2', -f.w * 0.12, -f.h * 0.14, f.w * 0.25, f.h * 0.2);
  },
  peak(g, f) {
    for (const [r, c] of [[1, '#9fb0bd'], [0.76, '#c4d2dc'], [0.5, '#e8f0f5'], [0.24, '#ffffff']] as const) {
      g.fillStyle = c;
      g.beginPath();
      for (let i = 0; i < 11; i++) {
        const d = r * (0.85 + 0.15 * Math.sin(i * 5.1));
        g.lineTo(Math.cos((i / 11) * Math.PI * 2) * f.w * 0.5 * d, Math.sin((i / 11) * Math.PI * 2) * f.h * 0.5 * d);
      }
      g.fill();
    }
  },
  steps(g, f) {
    // Runs outwards from the peak, so it is drawn along x and turned.
    rect(g, '#8d9aa5', -f.w / 2, -f.h / 2 - 6, f.w, f.h + 12);
    for (let i = 0; i < 7; i++) rect(g, i % 2 ? '#c9d5dd' : '#aebcc7', -f.w / 2 + (i * f.w) / 7, -f.h / 2, f.w / 7 - 3, f.h);
  },
  well(g) {
    oval(g, '#0003', 5, 8, 34, 26);
    oval(g, '#7d7971', 0, 0, 31, 31);
    oval(g, '#14212a', 0, 0, 20, 20);
    line(g, '#5a3d24', 7, -34, -8, 34, -8);
  },
  hay(g) {
    round(g, '#0003', -17, -12, 40, 34, 5);
    round(g, '#c9a24a', -20, -16, 40, 32, 5);
    for (const y of [-8, 0, 8]) line(g, '#a88434', 2, -18, y, 18, y + 2);
  },
  barrel(g) {
    oval(g, '#0003', 4, 5, 18, 17);
    oval(g, '#7a532d', 0, 0, 18, 18);
    oval(g, '#8f6539', 0, 0, 13, 13);
    line(g, '#5a3b1d', 2, -12, 0, 12, 0);
  },
  cart(g) {
    rect(g, '#6b4a2a', -34, -20, 64, 40);
    for (const y of [-12, 0, 12]) line(g, '#4d341c', 2, -34, y, 30, y);
    oval(g, '#3a2614', -18, 24, 13, 5);
    oval(g, '#3a2614', -18, -24, 13, 5);
    line(g, '#6b4a2a', 5, 30, -8, 46, -8);
    line(g, '#6b4a2a', 5, 30, 8, 46, 8);
  },
  park(g, f) {
    oval(g, '#48583a', 0, 0, f.w / 2, f.h / 2);
    oval(g, '#54503f', 0, 0, 290, 260);
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      if (Math.abs(Math.sin(a * 2)) > 0.25) oval(g, '#77717c', Math.cos(a) * (f.w / 2 - 12), Math.sin(a) * (f.h / 2 - 12), 5, 5);
    }
  },
  swings(g) {
    line(g, '#a14a3f', 8, -80, -22, 70, -22);
    line(g, '#a14a3f', 6, -80, -22, -88, 26);
    line(g, '#a14a3f', 6, 70, -22, 52, 24);
    line(g, '#555', 2, -40, -22, -44, 14);
    line(g, '#555', 2, -22, -22, -26, 14);
    line(g, '#d0a63a', 7, -48, 14, -20, 14);
    line(g, '#555', 2, 26, -22, 40, 22);
  },
  slide(g) {
    rect(g, '#3f7f93', -20, -80, 40, 90);
    rect(g, '#6fb1c4', -12, -80, 24, 90);
    rect(g, '#3f7f93', -14, 26, 40, 46);
    for (const y of [-78, -66, -54]) line(g, '#a14a3f', 4, -28, y, 28, y);
  },
  seesaw(g) {
    line(g, '#d0a63a', 11, -74, 14, 4, 0);
    line(g, '#a88434', 11, 16, -6, 70, 12);
    oval(g, '#a14a3f', 6, 0, 13, 13);
  },
  roundabout(g) {
    oval(g, '#0003', 6, 8, 54, 50);
    oval(g, '#8a4a6a', 0, 0, 52, 48);
    for (let i = 0; i < 6; i++) line(g, '#c9b8c6', 4, 0, 0, Math.cos(i * 1.05) * 46, Math.sin(i * 1.05) * 42);
  },
  ooze(g, f, v) {
    g.globalAlpha = 0.6;
    oval(g, '#291b35', 0, 0, f.w / 2, f.h / 2);
    oval(g, '#291b35', f.w * 0.35, f.h * (v - 0.5), f.w / 4, f.h / 4);
    g.globalAlpha = 0.5;
    oval(g, '#5d3a75', -f.w * 0.1, -f.h * 0.1, f.w / 4, f.h / 5);
    g.globalAlpha = 1;
  },
  slab(g, f) {
    rect(g, '#7b7b7a', -f.w / 2, -f.h / 2, f.w, f.h);
    rect(g, '#6b6b6b', -f.w / 2 + 10, -f.h / 2 + 10, f.w - 20, f.h - 20);
    for (let k = -f.w / 2 + 90; k < f.w / 2; k += 90) {
      line(g, '#0002', 2, k, -f.h / 2, k, f.h / 2);
      line(g, '#0002', 2, -f.w / 2, k, f.w / 2, k);
    }
  },
  crack(g, f, v) {
    line(g, '#1f2023', 4, -f.w / 2, 0, -f.w * 0.2, f.h * (v - 0.5) * 0.6, f.w * 0.1, -f.h * 0.1, f.w / 2, f.h * 0.2);
    line(g, '#1f2023', 3, f.w * 0.1, -f.h * 0.1, f.w * 0.2, -f.h * 0.4);
  },
  rubble(g, _f, v) {
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4 + v * 6;
      round(g, pick(['#8b8782', '#6d6964', '#a19a92'], (i * 0.37 + v) % 1), Math.cos(a) * i * 3.6 - 9, Math.sin(a) * i * 3 - 7, 18, 14, 3);
    }
  },
  car(g, _f, v) {
    round(g, '#0004', -42, -17, 92, 44, 10);
    round(g, pick(['#8a4038', '#3f5f78', '#7a7a55', '#5b5b60', '#a07f3c'], v), -46, -22, 92, 44, 10);
    round(g, '#1c2126', -18, -17, 40, 34, 6);
    rect(g, '#0003', -12, -15, 28, 30);
    oval(g, '#6b3d22', 32, 8, 10, 7);
    line(g, '#dfe9ee88', 2, 12, -14, 20, 10);
  },
  wave(g, f) {
    line(g, '#ffffff30', 4, -f.w / 2, 0, -f.w / 4, -6, 0, 0, f.w / 4, -6, f.w / 2, 0);
  },
  whirl(g, f) {
    const r = f.w / 2;
    const grad = g.createRadialGradient(0, 0, 20, 0, 0, r);
    grad.addColorStop(0, '#02080d');
    grad.addColorStop(0.16, '#06202f');
    grad.addColorStop(1, '#17496b00');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#cfe6ee40';
    g.lineWidth = 5;
    for (let k = 0; k < 4; k++) {
      g.beginPath();
      for (let t = 0; t < 1; t += 0.03) {
        const a = k * 1.57 + t * 5;
        const d = 40 + r * 0.85 * t;
        g.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      }
      g.stroke();
    }
  },
  // inside
  wall(g, f) {
    rect(g, f.c!, -f.w / 2, -f.h / 2, f.w, f.h);
    if (f.w > 60 && f.h > 60) rect(g, '#0003', -f.w / 2 + 14, -f.h / 2 + 14, f.w - 28, f.h - 28);
    line(g, '#fff2', 2, -f.w / 2, -f.h / 2 + 1, f.w / 2, -f.h / 2 + 1);
  },
  doormat(g, f) {
    round(g, '#8a3f34', -f.w / 2, -f.h / 2, f.w, f.h, 4);
    line(g, '#d0a63a', 3, -f.w / 2 + 7, -f.h / 2 + 7, f.w / 2 - 7, -f.h / 2 + 7, f.w / 2 - 7, f.h / 2 - 7, -f.w / 2 + 7, f.h / 2 - 7, -f.w / 2 + 7, -f.h / 2 + 7);
  },
  stairsup(g, f) { for (let i = 0; i < 5; i++) rect(g, `hsl(35 15% ${72 - i * 9}%)`, -f.w / 2, -f.h / 2 + (i * f.h) / 5, f.w, f.h / 5 - 2); },
  stairsdown(g, f) { for (let i = 0; i < 5; i++) rect(g, `hsl(35 12% ${44 - i * 9}%)`, -f.w / 2, -f.h / 2 + (i * f.h) / 5, f.w, f.h / 5 - 2); },
  bed(g, f) {
    round(g, '#5a3d24', -f.w / 2, -f.h / 2, f.w, f.h, 5);
    round(g, '#d9d0c0', -f.w / 2 + 5, -f.h / 2 + 5, f.w - 10, 26, 6);
    round(g, '#7c4a4a', -f.w / 2 + 4, -f.h / 2 + 34, f.w - 8, f.h - 38, 5);
  },
  table(g, f) { round(g, '#7a5430', -f.w / 2, -f.h / 2, f.w, f.h, 6); round(g, '#8f6539', -f.w / 2 + 5, -f.h / 2 + 5, f.w - 10, f.h - 10, 4); },
  dresser(g, f) { rect(g, '#6a4b30', -f.w / 2, -f.h / 2, f.w, f.h); line(g, '#0004', 2, 0, -f.h / 2, 0, f.h / 2); oval(g, '#d0a63a', -6, 6, 2, 2); oval(g, '#d0a63a', 6, 6, 2, 2); },
  chest(g, f) { round(g, '#6b4524', -f.w / 2, -f.h / 2, f.w, f.h, 5); line(g, '#c79a4a', 4, -f.w / 2, 0, f.w / 2, 0); oval(g, '#c79a4a', 0, 2, 5, 5); },
  shelf(g, f, v) { rect(g, '#5a3d24', -f.w / 2, -f.h / 2, f.w, f.h); for (let x = -f.w / 2 + 6, i = 0; x < f.w / 2 - 10; x += 9, i++) rect(g, pick(['#a14a3f', '#3f7f93', '#c79a4a', '#54704a'], (i * 0.3 + v) % 1), x, -f.h / 2 + 8, 7, f.h - 14); },
  stove(g, f) { rect(g, '#3c3f43', -f.w / 2, -f.h / 2, f.w, f.h); for (const x of [-20, 12]) { oval(g, '#1b1d1f', x, 0, 10, 10); oval(g, '#c8473a', x, 0, 4, 4); } },
  sofa(g, f) { round(g, '#4b5a4a', -f.w / 2, -f.h / 2, f.w, f.h, 9); round(g, '#627560', -f.w / 2 + 12, -4, f.w - 24, f.h / 2, 6); },
  tv(g, f) { rect(g, '#5a4a3c', -f.w / 2, 0, f.w, f.h / 2); round(g, '#17191c', -f.w / 2 + 10, -f.h / 2, f.w - 20, 24, 3); line(g, '#7fae6b66', 2, -18, -10, 14, -10); },
  crate(g, f) { rect(g, '#7d5a34', -f.w / 2, -f.h / 2, f.w, f.h); g.strokeStyle = '#573c20'; g.lineWidth = 4; g.strokeRect(-f.w / 2 + 2, -f.h / 2 + 2, f.w - 4, f.h - 4); line(g, '#573c20', 4, -f.w / 2, -f.h / 2, f.w / 2, f.h / 2); },
  pillar(g, f) { oval(g, '#0003', 4, 6, f.w / 2, f.h / 2); oval(g, '#8b867f', 0, 0, f.w / 2, f.h / 2); oval(g, '#a39e96', -2, -2, f.w / 2 - 7, f.h / 2 - 7); },
  armour(g) { round(g, '#7d868e', -14, -8, 28, 24, 6); oval(g, '#a7b0b8', 0, -10, 10, 10); line(g, '#1c1a18', 3, -6, -10, 6, -10); },
  cage(g, f) { rect(g, '#2b2927', -f.w / 2, -f.h / 2, f.w, f.h); for (let x = -f.w / 2 + 5; x < f.w / 2; x += 12) line(g, '#8b867f', 3, x, -f.h / 2, x, f.h / 2); },
  bones(g) { line(g, '#d9d0b8', 5, -16, -8, 14, 9); line(g, '#d9d0b8', 5, -14, 9, 16, -7); oval(g, '#e6dec8', 0, -9, 9, 8); oval(g, '#2b2927', -3, -9, 2, 2); oval(g, '#2b2927', 4, -9, 2, 2); },
  sarcophagus(g, f) { round(g, '#8a6d36', -f.w / 2, -f.h / 2, f.w, f.h, 14); round(g, '#d0a63a', -f.w / 2 + 7, -f.h / 2 + 7, f.w - 14, f.h - 14, 12); oval(g, '#2f6f86', 0, -f.h / 4, 12, 13); line(g, '#2f6f86', 4, -14, 8, 14, 8); },
  urn(g, f) { oval(g, '#9c5f3a', 0, 0, f.w / 2.6, f.h / 3.2); oval(g, '#5a3420', 0, -f.h / 6, 11, 6); },
  conference(g, f) {
    for (let x = -f.w / 2 + 26; x < f.w / 2 - 10; x += 42) for (const y of [-f.h / 2 - 15, f.h / 2 + 15]) round(g, '#2d3238', x - 11, y - 9, 22, 18, 5);
    round(g, '#6a4b30', -f.w / 2, -f.h / 2, f.w, f.h, 22);
    round(g, '#7d5a3a', -f.w / 2 + 8, -f.h / 2 + 8, f.w - 16, f.h - 16, 16);
  },
  cubicle(g, f, v) {
    rect(g, '#8d96a0', -f.w / 2, -f.h / 2, f.w, 7);
    rect(g, '#8d96a0', -f.w / 2, -f.h / 2, 7, f.h);
    rect(g, '#b8a88e', -f.w / 2 + 7, -f.h / 2 + 7, f.w - 7, 26);
    rect(g, v > 0.5 ? '#7fae6b' : '#1b1f23', -8, -f.h / 2 + 9, 26, 13);
    oval(g, '#2d3238', 6, 14, 9, 8);
  },
  ladder(g, f) {
    oval(g, '#ffffff22', 0, 0, f.w * 0.9, f.h * 0.7);
    line(g, '#a07a4c', 5, -12, -f.h / 2, -12, f.h / 2);
    line(g, '#a07a4c', 5, 12, -f.h / 2, 12, f.h / 2);
    for (let y = -f.h / 2 + 8; y < f.h / 2; y += 11) line(g, '#a07a4c', 4, -12, y, 12, y);
  },
  lair(g, f) {
    const sea = f.v === 1;
    oval(g, sea ? '#0b3550' : '#0004', 0, 6, f.w * 0.62, f.h * 0.6);
    oval(g, sea ? '#1a4c6c' : '#4a4038', 0, 0, f.w / 2, f.h / 2);
    oval(g, f.c!, 0, 3, f.w * 0.36, f.h * 0.34);
    if (sea) for (const [x, y, r] of [[-20, -12, 5], [6, -20, 3], [22, 4, 4], [-4, 10, 3]]) oval(g, '#a9dcee88', x, y, r, r);
    else for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; line(g, '#d9d0b8', 5, Math.cos(a) * f.w * 0.46, Math.sin(a) * f.h * 0.44, Math.cos(a) * f.w * 0.36, Math.sin(a) * f.h * 0.34 - 16); }
  },
  throne(g, f) {
    rect(g, '#0004', -f.w / 2 + 6, -f.h / 2 + 8, f.w, f.h);
    rect(g, '#3b332c', -f.w / 2, -f.h / 2, f.w, f.h);
    rect(g, f.c!, -f.w * 0.3, -f.h / 2, f.w * 0.6, f.h * 0.8);
    rect(g, '#1d1814', -f.w * 0.16, -f.h * 0.1, f.w * 0.32, f.h * 0.42);
    for (const x of [-f.w / 2, f.w / 2]) { line(g, '#d9d0b8', 6, x, f.h / 2, x, -f.h * 0.8); oval(g, '#e6dec8', x, -f.h * 0.85, 9, 9); }
  },
  coral(g, f, v) { for (let i = 0; i < 6; i++) line(g, pick(['#c8607a', '#d98a4a', '#8a66b8'], v), 6, 0, 14, (i - 2.5) * 8, -f.h * (0.25 + ((i * 7) % 4) * 0.08)); },
  airpocket(g, f) { oval(g, '#6fc3d733', 0, 0, f.w / 2, f.h / 2); g.strokeStyle = '#c9f1fa88'; g.lineWidth = 5; g.beginPath(); g.ellipse(0, 0, f.w / 2, f.h / 2, 0, 0, Math.PI * 2); g.stroke(); },
  desk(g, f) { rect(g, '#6b4a2c', -f.w / 2, -f.h / 2, f.w, f.h); rect(g, '#8a6239', -f.w / 2, -f.h / 2, f.w, 8); rect(g, '#efe3c4', -34, -10, 26, 32); rect(g, '#efe3c4', -2, -6, 28, 26); rect(g, '#2d3238', 34, -20, 24, 30); oval(g, '#6fcf7c', 46, -10, 4, 4); },
  study(g, f) {
    house(g, f, '#4a5160', '#6f7682', '#3a2a20', '#7d8698');
    for (const x of [-f.w * 0.3, -f.w * 0.1, f.w * 0.22]) { line(g, '#1b1f23', 5, x, -f.h * 0.1, x, -f.h * 0.42); line(g, '#1b1f23', 3, x - 22, -f.h * 0.36, x + 22, -f.h * 0.36); line(g, '#1b1f23', 3, x - 15, -f.h * 0.29, x + 15, -f.h * 0.29); oval(g, '#ff5a43', x, -f.h * 0.43, 4, 4); }
  },
  plane(g, f) {
    oval(g, '#0004', 10, 26, f.w * 0.5, 40);
    g.fillStyle = '#8f979c';
    poly(g, [{ x: -20, y: -f.h / 2 }, { x: 34, y: -f.h / 2 }, { x: 50, y: 0 }, { x: 34, y: f.h / 2 }, { x: -20, y: f.h / 2 }, { x: -8, y: 0 }]); g.fill();
    round(g, '#c3c9cc', -f.w / 2, -26, f.w, 52, 26);
    rect(g, '#b4543e', -f.w / 2 + 34, -26, 16, 52);
    g.fillStyle = '#b4543e';
    poly(g, [{ x: -f.w / 2 + 4, y: -58 }, { x: -f.w / 2 + 34, y: -58 }, { x: -f.w / 2 + 52, y: 0 }, { x: -f.w / 2 + 34, y: 58 }, { x: -f.w / 2 + 4, y: 58 }]); g.fill();
    round(g, '#35505e', 62, -17, 46, 34, 12);
    oval(g, '#3a3f44', f.w / 2 - 4, 0, 12, 20);
    line(g, '#5b4a3a', 4, -60, -20, -30, -6); line(g, '#5b4a3a', 4, 10, 40, 30, 62);
  },
  beam(g, f) { rect(g, '#5f4227', -f.w / 2, -f.h / 2, f.w, f.h); rect(g, '#7b5a37', -f.w / 2, -f.h / 2, f.w, 4); },
  crystal(g, f, v) { g.fillStyle = pick(['#7fc4dd', '#a5dcee', '#5fa8c6'], v); for (const [x, h] of [[-9, 0.7], [2, 1], [12, 0.6]]) { g.beginPath(); g.moveTo(x - 6, 12); g.lineTo(x, 12 - f.h * h); g.lineTo(x + 6, 12); g.fill(); } },
};

function drawFeature(g: G, f: Feature) {
  if (f.pts) {
    g.lineCap = g.lineJoin = 'round';
    if (f.k === 'blob') {
      poly(g, f.pts);
      g.fillStyle = f.c!;
      g.fill();
      if (f.w) {
        g.strokeStyle = '#ffffff70';
        g.lineWidth = f.w;
        g.stroke();
      }
    } else if (f.k === 'dash') {
      g.setLineDash([26, 26]);
      poly(g, f.pts);
      g.strokeStyle = '#c9b65a99';
      g.lineWidth = f.w;
      g.lineCap = 'butt';
      g.stroke();
      g.setLineDash([]);
    } else {
      poly(g, f.pts);
      g.strokeStyle = f.c === 'edge' ? '#0008' : f.c!;
      g.lineWidth = f.w;
      g.stroke();
    }
    return;
  }
  const fn = DRAW[f.k];
  if (!fn) return;
  g.save();
  g.translate(f.x, f.y);
  if (f.rot) g.rotate(f.rot);
  fn(g, f, f.v ?? 0.5);
  g.restore();
}

/** Every kind of feature that can be painted. Used by the tests. */
export const PAINTABLE = new Set([...Object.keys(DRAW), 'blob', 'dash', 'road', 'path']);

const PLOT = 768;
/** Grass, pebbles and stains. Goes plot by plot and includes the neighbours, so nothing is cut off at a patch edge. */
function speckles(g: G, over: Overworld | null, box: Box) {
  const reach = 130;
  for (let i = Math.floor((box.x0 - reach) / PLOT); i <= Math.floor((box.x1 + reach) / PLOT); i++) {
    for (let j = Math.floor((box.y0 - reach) / PLOT); j <= Math.floor((box.y1 + reach) / PLOT); j++) {
      specklePlot(g, over, { x0: i * PLOT, y0: j * PLOT, x1: (i + 1) * PLOT, y1: (j + 1) * PLOT }, {
        x0: box.x0 - reach, y0: box.y0 - reach, x1: box.x1 + reach, y1: box.y1 + reach,
      });
    }
  }
}

function specklePlot(g: G, over: Overworld | null, box: Box, near: Box) {
  // Seeded by place, so a plot looks the same whenever it is painted, with or without the map around it.
  const r = new Rng(box.x0 * 73856093 + box.y0 * 19349663, 'ground');
  const n = Math.round((PLOT * PLOT) / 5200);
  for (let i = 0; i < n; i++) {
    const x = r.range(box.x0, box.x1);
    const y = r.range(box.y0, box.y1);
    const v = r.next();
    if (x < near.x0 || x > near.x1 || y < near.y0 || y > near.y1) continue;
    const at = over?.hexes.at(x, y)?.biome ?? null;
    if (at === null) {
      if (v < 0.6) line(g, '#2c2926', 2, x, y, x + 14 * v, y + 9, x + 26 * v, y + 5);
      else oval(g, '#45403c', x, y, 6 + v * 26, 4 + v * 14);
    } else if (at === 'grass' || at === 'forest') {
      if (v < 0.25) oval(g, '#0000000d', x, y, 40 + v * 200, 24 + v * 110);
      else line(g, at === 'grass' ? '#7a9a58' : '#50703f', 2, x - 3, y - 7, x, y, x + 4, y - 6);
    } else if (at === 'white') continue;
    else if (at === 'desert' || at === 'ocean') line(g, '#00000014', 3, x - 16, y, x, y - 4, x + 16, y);
    else if (at === 'tundra') oval(g, '#ffffff', x, y, 2 + v * 3, 2 + v * 2);
    else if (at === 'downtown') oval(g, '#0000001c', x, y, 4 + v * 16, 3 + v * 9);
    else if (v < 0.4) oval(g, '#0000001a', x, y, 20 + v * 100, 12 + v * 60);
    else line(g, at === 'oldtown' ? '#7a7350' : '#65606f', 2, x - 2, y - 5, x, y, x + 3, y - 5);
  }
}

function paintFeatures(g: G, z: Zone, box: Box) {
  [...z.features.query(box)].sort((a, b) => a.z - b.z || a.y - b.y).forEach((f) => drawFeature(g, f));
}

/** Paints one patch of the world. The context is already set up in world coordinates. */
export function paintPatch(g: G, zone: Zone, over: Overworld, box: Box) {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  if (zone.id === 'over' || zone.id === 'void') {
    rect(g, DEAD_GROUND, box.x0, box.y0, w, h);
    if (zone.id === 'over') {
      const { inner } = over.hexes;
      for (const hex of over.hexes.hexes) {
        const r = over.hexes.outer + 200;
        if (!overlaps(box, { x0: hex.x - inner - 200, y0: hex.y - r, x1: hex.x + inner + 200, y1: hex.y + r })) continue;
        poly(g, over.hexes.outline(hex));
        g.closePath();
        g.fillStyle = g.strokeStyle = GROUND[hex.biome];
        g.lineWidth = 2; // closes the hairline between neighbours
        g.stroke();
        g.fill();
      }
    }
    speckles(g, zone.id === 'over' ? over : null, box);
    if (zone.id === 'over') paintFeatures(g, zone, box);
    return;
  }
  rect(g, zone.walk ? zone.floor : '#0d0b0a', box.x0, box.y0, w, h);
  if (zone.backdrop && zone.bounds) {
    // Looking down on the town from the castle or the tower.
    const { x, y, scale } = zone.backdrop;
    const mid = (zone.bounds.x0 + zone.bounds.x1) / 2;
    const real = (px: number, py: number) => ({ x: x + (px - mid) / scale, y: y + (py - zone.bounds!.y0) / scale });
    const a = real(box.x0, box.y0);
    const b = real(box.x1, box.y1);
    g.save();
    g.translate(mid, zone.bounds.y0);
    g.scale(scale, scale);
    g.translate(-x, -y);
    paintPatch(g, over, over, { x0: a.x, y0: a.y, x1: b.x, y1: b.y });
    // Treetops are normally separate pictures. From this far up, plain circles do.
    for (const t of over.trees.query({ x0: a.x, y0: a.y, x1: b.x, y1: b.y })) oval(g, pick(['#2f6031', '#39602a', '#2a5a3f'], t.v), t.x, t.y - 10, t.r, t.r);
    g.restore();
    rect(g, '#1a223044', box.x0, box.y0, w, h);
  }
  if (zone.bounds) {
    const b = zone.bounds;
    if (zone.backdrop) rect(g, '#0006', b.x0 + 10, b.y0 + 14, b.x1 - b.x0, b.y1 - b.y0 + 16);
    rect(g, zone.floor, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    g.save();
    g.beginPath();
    g.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    g.clip();
    for (let y = b.y0 + 40; y < b.y1; y += 40) line(g, '#00000018', 2, b.x0, y, b.x1, y);
    g.restore();
  }
  if (zone.walk) {
    const colour = zone.tint ?? (zone.icicles ? '#4a6577' : zone.id.startsWith('depths') ? '#3b3144' : '#5b4128');
    [...zone.features.query(box)].sort((a, b) => a.z - b.z || a.y - b.y)
      .forEach((f) => drawFeature(g, f.k === 'path' && f.c === 'floor' ? { ...f, c: colour } : f));
  } else paintFeatures(g, zone, box);
}

/** A treetop, painted once per look. */
export function paintCanopy(g: G, size: number, v: number) {
  const c = size / 2;
  const shades = [['#234a26', '#2f6031', '#3c753b'], ['#2a4a20', '#39602a', '#4a7836'], ['#1f4430', '#2a5a3f', '#37704e']][Math.floor(v * 3)];
  const r = new Rng(Math.floor(v * 1000), 'canopy');
  shades.forEach((shade, i) => {
    const reach = c * (0.96 - i * 0.24);
    for (let k = 0; k < 11; k++) {
      const a = (k / 11) * Math.PI * 2 + i;
      const d = reach * r.range(0.5, 0.68);
      oval(g, shade, c + Math.cos(a) * d - i * 3, c + Math.sin(a) * d - i * 5, reach * 0.34, reach * 0.32);
    }
    oval(g, shade, c - i * 3, c - i * 5, reach * 0.62, reach * 0.6);
  });
}
