// Everything indoors and underground. Each floor is generated on its own from the seed and its id.
import type { Vec } from '../sim/geometry.ts';
import { Rng } from './rng.ts';
import { Builder, connect } from './zone.ts';
import type { EnemyKind, LootId, Walk, Zone } from './zone.ts';
import { Grid } from './grid.ts';
import type { Box } from './grid.ts';
import type { Building, BuildingKind, Overworld } from './overworld.ts';
import type { PlaceId } from './biomes.ts';
import { base, partsIn } from './bases.ts';

const WALL = 16;
const GAP = 68; // doorway width

interface Look { floor: string; wall: string; dark: number; w: number; h: number; rooms: number; name: string }
const LOOKS: Record<BuildingKind, Look> = {
  home: { floor: '#b08d62', wall: '#e4dcc8', dark: 0, w: 620, h: 460, rooms: 4, name: 'Ordinary house' },
  bar: { floor: '#5b3a28', wall: '#2c1a14', dark: 0.12, w: 800, h: 520, rooms: 1, name: 'Bar' },
  hut: { floor: '#6b4f33', wall: '#3a2818', dark: 0.35, w: 520, h: 420, rooms: 3, name: 'Wooden hut' },
  shack: { floor: '#64492e', wall: '#35251a', dark: 0.25, w: 280, h: 230, rooms: 1, name: 'Forest shack' },
  house: { floor: '#8a8078', wall: '#463f4a', dark: 0.3, w: 680, h: 520, rooms: 5, name: 'House' },
  office: { floor: '#6f747a', wall: '#34383d', dark: 0.35, w: 1000, h: 720, rooms: 5, name: 'Office' },
  tower: { floor: '#a89c84', wall: '#5d5344', dark: 0, w: 330, h: 330, rooms: 1, name: 'The tower' },
  study: { floor: '#5d5a52', wall: '#2a2f38', dark: 0.5, w: 620, h: 430, rooms: 2, name: 'The signal keeper\'s home' },
  castle: { floor: '#66625d', wall: '#2f2c2a', dark: 0.45, w: 1400, h: 1040, rooms: 1, name: 'Castle' },
  pyramid: { floor: '#a98d57', wall: '#5c4825', dark: 0.7, w: 1040, h: 860, rooms: 7, name: 'Pyramid' },
};

const boxAt = (x: number, y: number, w: number, h: number): Box => ({ x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 });

class Floor {
  b = new Builder();
  rng: Rng;
  look: Look;
  rooms: Box[] = [];
  private gaps: Vec[] = [];
  private n = 0;
  private lever: Vec | null = null;
  id: string;

  constructor(seed: number, id: string, look: Look) {
    this.id = id;
    this.rng = new Rng(seed, id);
    this.look = look;
    const { w, h } = look;
    for (const [x, y, ww, hh] of [[w / 2, -20, w + 80, 40], [w / 2, h + 20, w + 80, 40], [-20, h / 2, 40, h], [w + 20, h / 2, 40, h]]) this.wall(x, y, ww, hh);
    this.rooms = [{ x0: 0, y0: 0, x1: w, y1: h }];
  }

  wall(x: number, y: number, w: number, h: number) {
    this.b.rect(x, y, w, h);
    this.b.paint({ k: 'wall', x, y, w, h, z: 6, c: this.look.wall });
  }

  /** A way in or out. Ground around it stays clear. */
  portal(id: string, x: number, y: number, label: string, zone: string, at: string, k: string) {
    this.b.portals.push({ id, x, y, label, zone, at });
    this.b.reserve(boxAt(x, y, 100, 100));
    this.b.paint({ k, x, y, w: 58, h: 46, z: 2 });
  }

  /**
   * Cuts the floor into rooms with straight walls, one doorway per wall. A new wall never ends on an
   * existing doorway, so every room can always be reached.
   */
  divide(count: number, min = 170) {
    const { rng } = this;
    for (let tries = 0; this.rooms.length < count && tries < 80; tries++) {
      const size = (r: Box) => (r.x1 - r.x0) * (r.y1 - r.y0);
      const at = tries % 3 ? this.rooms.reduce((m, r, i) => (size(r) > size(this.rooms[m]) ? i : m), 0) : rng.int(0, this.rooms.length - 1);
      const r = this.rooms[at];
      const w = r.x1 - r.x0;
      const h = r.y1 - r.y0;
      const upright = w > h ? !rng.chance(0.15) : rng.chance(0.15);
      const [len, across] = upright ? [w, h] : [h, w];
      if (len < min * 2) continue;
      const cut = (upright ? r.x0 : r.y0) + rng.range(min, len - min);
      const touches = (g: Vec) => (upright
        ? Math.abs(g.x - cut) < GAP / 2 + 26 && g.y > r.y0 - 30 && g.y < r.y1 + 30
        : Math.abs(g.y - cut) < GAP / 2 + 26 && g.x > r.x0 - 30 && g.x < r.x1 + 30);
      if (this.gaps.some(touches)) continue;
      const door = rng.range(GAP / 2 + 24, across - GAP / 2 - 24);
      const parts: [number, number][] = [[0, door - GAP / 2], [door + GAP / 2, across]];
      for (const [a, z] of parts) {
        const mid = (a + z) / 2;
        if (upright) this.wall(cut, r.y0 + mid, WALL, z - a);
        else this.wall(r.x0 + mid, cut, z - a, WALL);
      }
      const gap = upright ? { x: cut, y: r.y0 + door } : { x: r.x0 + door, y: cut };
      this.gaps.push(gap);
      this.b.reserve(boxAt(gap.x, gap.y, 110, 110));
      this.rooms.splice(at, 1, ...(upright
        ? [{ ...r, x1: cut }, { ...r, x0: cut }]
        : [{ ...r, y1: cut }, { ...r, y0: cut }]));
    }
  }

  keepClear(x: number, y: number) {
    this.gaps.push({ x, y });
  }

  /**
   * Puts down one piece of furniture. There is always room to walk around it, so it can't cut a room in half.
   * Returns false if it doesn't fit.
   */
  put(k: string, x: number, y: number, w: number, h: number, blocks = true) {
    const pad = 42;
    if (!this.b.freeBox(boxAt(x, y, w + pad * 2, h + pad * 2))) return false;
    this.b.paint({ k, x, y, w, h, z: 5, v: this.rng.next() });
    if (blocks) this.b.rect(x, y, w, h, true);
    return true;
  }

  /** Something small against a wall that you can walk past. Has to go in before the furniture. */
  hearth(x: number, y: number) {
    this.b.rect(x, y, 64, 30, true);
    this.b.reserve(boxAt(x, y + 30, 120, 100));
    this.b.paint({ k: 'hearth', x, y, w: 64, h: 40, z: 5 });
    this.b.fires.push({ x, y: y + 20 });
  }

  /** Tries random places in a room. */
  furnish(r: Box, k: string, w: number, h: number, n = 1) {
    for (let i = 0; i < n; i++) {
      for (let t = 0; t < 14; t++) {
        const x = this.rng.range(r.x0 + w / 2 + 52, r.x1 - w / 2 - 52);
        const y = this.rng.range(r.y0 + h / 2 + 52, r.y1 - h / 2 - 52);
        if (x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1 && this.put(k, x, y, w, h)) break;
      }
    }
  }

  spot(r: Box): Vec | null {
    for (let t = 0; t < 30; t++) {
      const p = { x: this.rng.range(r.x0 + 40, r.x1 - 40), y: this.rng.range(r.y0 + 40, r.y1 - 40) };
      if (this.b.free(p.x, p.y, 24)) return p;
    }
    return null;
  }

  enemies(n: number, kinds: Partial<Record<EnemyKind, number>>) {
    for (let i = 0; i < n; i++) {
      const p = this.spot(this.rng.pick(this.rooms));
      // Never right next to where you walk in.
      if (p && this.b.portals.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 210)) this.b.spawns.push({ id: `${this.id}.${this.n++}`, ...p, kind: this.rng.weighted(kinds) });
    }
  }

  loot(chance: number, items: Partial<Record<LootId, number>>) {
    const p = this.rng.chance(chance) && this.spot(this.rng.pick(this.rooms));
    if (p) this.b.loot.push({ id: `${this.id}.${this.n++}`, ...p, item: this.rng.weighted(items) });
  }

  /** Food and drink, and the switch if this is where it is. Its own dice again, so the rooms stay as they were. */
  extras(seed: number, food: Partial<Record<LootId, number>>, chance: number, lever: boolean) {
    this.rng = new Rng(seed, `${this.id}:extras`);
    if (lever) {
      const p = this.spot(this.rooms[0]) ?? this.rooms.map((r) => this.spot(r)).find(Boolean);
      if (p) {
        this.lever = p;
        this.b.reserve(boxAt(p.x, p.y, 70, 70));
        this.b.paint({ k: 'leverbase', ...p, w: 46, h: 40, z: 4 });
      }
    }
    this.b.spawns = this.b.spawns.filter((_, i) => !i || this.rng.chance(0.8));
    this.loot(chance, food);
    this.loot(chance / 2, food);
    this.loot(0.08, { torch: 2, canteen: 1 });
  }

  finish(name: string, biome: Building['biome'], extra: Partial<Zone> = {}) {
    const { w, h, floor, dark } = this.look;
    return this.b.finish(this.id, name, { floor, dark, biome, bounds: { x0: 0, y0: 0, x1: w, y1: h }, lever: this.lever, ...extra });
  }
}

const floorName = (n: number) => (n < 0 ? 'basement' : n === 0 ? 'ground floor' : `floor ${n + 1}`);

function buildingFloor(seed: number, over: Overworld, b: Building, n: number): Zone {
  const look = LOOKS[b.kind];
  const id = `in:${b.id}:${n}`;
  const cellar = n < 0;
  const f = new Floor(seed, id, cellar ? { ...look, dark: 0.75, floor: b.kind === 'castle' ? '#4b4845' : '#55504c' } : look);
  const { rng } = f;
  const { w, h } = look;
  // Stairs up alternate between the two back corners. Stairs down to the cellar are in a front corner.
  const corner = (k: number) => ({ x: k % 2 ? w - 70 : 70, y: 70 });
  const cellarAt = { x: w - 70, y: h - 70 };
  if (n === 0) {
    f.portal('out', w / 2, h - 34, 'Go outside', 'over', `d:${b.id}`, 'doormat');
    f.keepClear(w / 2, h);
    if (b.basement) f.portal('cellar', cellarAt.x, cellarAt.y, b.kind === 'castle' ? 'Go down to the dungeon' : 'Go down to the basement', `in:${b.id}:-1`, 'up', 'stairsdown');
  }
  if (cellar) f.portal('up', cellarAt.x, cellarAt.y, 'Go up', `in:${b.id}:0`, 'cellar', 'stairsup');
  if (!cellar && n < b.floors - 1) f.portal('up', corner(n).x, corner(n).y, 'Go up', `in:${b.id}:${n + 1}`, 'down', 'stairsup');
  if (n > 0) f.portal('down', corner(n - 1).x, corner(n - 1).y, 'Go down', `in:${b.id}:${n - 1}`, 'up', 'stairsdown');

  const LARDER: Partial<Record<BuildingKind, Partial<Record<LootId, number>>>> = {
    hut: { bread: 3, apple: 3, jerky: 2 }, shack: { jerky: 1, apple: 1 }, house: { beans: 3, bread: 2, soda: 4 }, office: { soda: 4, bread: 1 },
    castle: { bread: 2, jerky: 2 }, pyramid: { jerky: 1, soda: 1 },
  };
  const finish = (name: string) => {
    f.extras(seed, LARDER[b.kind] ?? { bread: 1 }, 0.5, over.switchAt?.zone === id);
    return f.finish(name, b.biome);
  };

  if (b.kind === 'home' || b.kind === 'bar') return haven(f, b);
  if (b.kind === 'study') return study(f, b);
  if (b.kind === 'shack') f.hearth(w / 2, 20);
  if (b.kind === 'castle' && !cellar) {
    // A ring of corridor around a closed courtyard.
    const ring = 250;
    f.wall(w / 2, h / 2, w - ring * 2, h - ring * 2);
    f.rooms = [
      { x0: 0, y0: 0, x1: w, y1: ring }, { x0: 0, y0: h - ring, x1: w, y1: h },
      { x0: 0, y0: ring, x1: ring, y1: h - ring }, { x0: w - ring, y0: ring, x1: w, y1: h - ring },
    ];
    if (n === 1) f.portal('balcony', w / 2, h - 34, 'Step onto the balcony', `in:${b.id}:balcony`, 'in', 'doormat');
    for (const r of f.rooms) {
      f.furnish(r, 'pillar', 40, 40, 4);
      f.furnish(r, 'armour', 36, 36, 2);
    }
    f.enemies(rng.int(4, 6), { knight: 1 });
    f.loot(1, { sword: 2, spear: 2 });
    f.loot(0.5, { cure: 1, medkit: 1, bow: 1 });
    return finish(`Castle, ${floorName(n)}`);
  }

  f.divide(cellar ? (b.kind === 'castle' ? 9 : 2) : look.rooms, b.kind === 'office' ? 260 : 170);
  const rooms = f.rng.shuffle(f.rooms);
  if (cellar) {
    if (b.kind === 'castle') {
      for (const r of rooms) {
        f.furnish(r, 'cage', 84, 60, 1);
        f.furnish(r, 'bones', 44, 34, 1);
        f.furnish(r, 'barrel', 36, 36, 1);
      }
      f.enemies(rng.int(5, 7), { knight: 4, mummy: 1 });
      f.loot(1, { rifle: 1, shotgun: 1 });
      f.loot(1, { cure: 1 });
      const zone = finish('Castle dungeon');
      return garrison(seed, over, f, zone);
    }
    for (const r of rooms) f.furnish(r, 'crate', 50, 50, 3);
    f.enemies(rng.int(0, 2), { zombie: 1 });
    f.loot(0.6, { cure: 2, medkit: 2, shotgun: 1, sword: 1 });
    return finish('House, basement');
  }
  switch (b.kind) {
    case 'hut':
    case 'shack':
    case 'house': {
      const modern = b.kind === 'house';
      // Every home has a bedroom. In homes with two floors it is upstairs.
      if (n === b.floors - 1) {
        f.furnish(rooms[0], 'bed', 74, 100, 1);
        f.furnish(rooms[0], modern ? 'dresser' : 'chest', 70, 36, 1);
      }
      for (const r of n === b.floors - 1 ? rooms.slice(1) : rooms) {
        const kit = modern ? rng.pick([['sofa', 'tv'], ['table', 'shelf'], ['stove', 'table']]) : rng.pick([['table', 'barrel'], ['stove', 'chest'], ['shelf', 'barrel']]);
        for (const k of kit) f.furnish(r, k, k === 'sofa' ? 110 : k === 'barrel' ? 36 : 76, k === 'table' ? 60 : 38, 1);
      }
      if (b.kind === 'shack') {
        f.loot(1, { cure: 1 });
        f.loot(1, { bow: 1 });
      } else {
        f.enemies(rng.int(0, 2), modern ? { zombie: 1 } : { mutant: 1 });
        f.loot(0.45, modern ? { cure: 3, medkit: 4, dagger: 2, pistol: 1 } : { dagger: 2, sword: 2, spear: 1, bow: 1 });
      }
      return finish(b.floors > 1 ? `${look.name}, ${floorName(n)}` : look.name);
    }
    case 'pyramid':
      for (const r of rooms) f.furnish(r, rng.pick(['sarcophagus', 'sarcophagus', 'pillar', 'urn']), 56, 90, rng.int(1, 2));
      f.enemies(rng.int(5, 8), { mummy: 1 });
      f.loot(1, { rifle: 1, sword: 1 });
      f.loot(0.7, { cure: 1, medkit: 1 });
      return finish('Pyramid');
    default:
      // Offices: conference rooms and cubicle rooms.
      for (const r of rooms) {
        const rw = r.x1 - r.x0;
        const rh = r.y1 - r.y0;
        const mid = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
        if (rng.chance(0.4) && f.put('conference', mid.x, mid.y, Math.min(260, rw - 170), Math.min(120, rh - 170))) continue;
        for (let y = r.y0 + 95; y < r.y1 - 80; y += 118) {
          for (let x = r.x0 + 100; x < r.x1 - 90; x += 140) if (rng.chance(0.85)) f.put('cubicle', x, y, 70, 46);
        }
      }
      f.enemies(rng.int(2, 4), { zombie: 3, modern: 2 });
      f.loot(0.5, { pistol: 3, shotgun: 1, cure: 3, medkit: 3 });
      return finish(`${look.name}, ${floorName(n)}`);
  }
}

/** The knights live down here. The first post is their commander's. */
function garrison(seed: number, over: Overworld, f: Floor, zone: Zone): Zone {
  f.rng = new Rng(seed, `${f.id}:garrison`);
  const door = zone.portals[0];
  const far = [...f.rooms].sort((a, b) => Math.hypot(b.x0 - door.x, b.y0 - door.y) - Math.hypot(a.x0 - door.x, a.y0 - door.y))[0];
  const seat = f.spot(far);
  const old = zone.spawns.splice(0);
  if (seat) zone.spawns.push({ id: `${f.id}.chief`, ...seat, kind: 'knight', chief: true });
  zone.spawns.push(...old.map((s) => ({ ...s, kind: 'knight' as const })));
  for (let i = 0; zone.spawns.length < 15 && i < 40; i++) {
    const p = f.spot(f.rng.pick(f.rooms));
    if (p && Math.hypot(p.x - door.x, p.y - door.y) > 260) zone.spawns.push({ id: `${f.id}.g${i}`, ...p, kind: 'knight' });
  }
  for (const [i, item] of (['medkit', f.rng.pick(['grenade', 'mine', 'beartrap']), ...partsIn(over, f.id)] as LootId[]).entries()) {
    const p = f.spot(far) ?? f.spot(f.rooms[0]);
    if (p) zone.loot.push({ id: i > 1 ? `part.${item}` : `${f.id}.h${i}`, ...p, item });
  }
  zone.camp = f.id;
  return zone;
}

/** Somebody lived here and listened to the sky. What they wrote is still on the desk. */
function study(f: Floor, b: Building): Zone {
  const { w } = f.look;
  f.b.rect(w / 2, 60, 130, 44, true);
  f.b.paint({ k: 'desk', x: w / 2, y: 60, w: 130, h: 50, z: 5 });
  f.b.reserve(boxAt(w / 2, 110, 150, 90));
  f.keepClear(w / 2, 60);
  f.divide(f.look.rooms, 200);
  f.rooms.forEach((r, i) => { for (const k of i ? ['bed', 'shelf'] : ['shelf', 'dresser', 'tv']) f.furnish(r, k, 74, k === 'bed' ? 100 : 38, 1); });
  f.loot(1, { cure: 1, medkit: 1 });
  f.loot(1, { beans: 1, soda: 1 });
  return f.finish(f.look.name, b.biome, { desk: { x: w / 2, y: 112 } });
}

/** The ordinary house and the bar. Nothing ever happens here, which is the point. */
function haven(f: Floor, b: Building): Zone {
  const { w } = f.look;
  if (b.kind === 'bar') {
    f.b.rect(w / 2, 96, 420, 40, true);
    f.b.paint({ k: 'counter', x: w / 2, y: 96, w: 420, h: 40, z: 5 });
    for (let i = 0; i < 6; i++) f.b.paint({ k: 'stool', x: w / 2 - 175 + i * 70, y: 134, w: 24, h: 24, z: 4 });
    f.put('jukebox', 70, 150, 50, 70);
    for (const [x, y] of [[170, 280], [400, 270], [630, 280], [230, 400], [570, 400]]) f.put('table', x, y, 70, 56);
    f.loot(1, { soda: 1 });
    f.loot(1, { soda: 1 });
    f.loot(1, { beans: 1, bread: 1 });
  } else {
    f.divide(f.look.rooms);
    const kits = [['bed', 'dresser'], ['sofa', 'tv'], ['stove', 'table'], ['shelf', 'table']];
    f.rooms.forEach((r, i) => {
      for (const k of kits[i % kits.length]) f.furnish(r, k, k === 'sofa' ? 110 : 74, k === 'bed' ? 100 : k === 'table' ? 60 : 38, 1);
    });
    f.loot(1, { bread: 1 });
    f.loot(1, { canteen: 1 });
    f.loot(1, { soda: 1 });
  }
  return f.finish(f.look.name, b.biome, { haven: true });
}

function balcony(b: Building): Zone {
  const w = 760;
  const h = 170;
  const f = new Floor(0, `in:${b.id}:balcony`, { ...LOOKS.castle, w, h, dark: 0 });
  f.portal('in', w / 2, 34, 'Go back inside', `in:${b.id}:1`, 'balcony', 'doormat');
  return f.finish('Castle balcony', b.biome, { outdoor: true, backdrop: { x: b.x, y: b.y + b.h / 2, scale: 0.35 } });
}

// ---------- the tower ----------

export const TURNS = 2;
const STAIR_R = 50; // half the width of the stairs

/** Inside the tower: one flight of stairs that winds inwards and up, twice around. */
function spiral(seed: number, b: Building): Zone {
  const id = `in:${b.id}:0`;
  const rng = new Rng(seed, id);
  const out = new Builder();
  const steps = 96;
  const pts = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const a = Math.PI / 2 + t * TURNS * Math.PI * 2;
    const r = 470 - t * TURNS * 150; // each time round is 150 further in, which leaves a wall between them
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  });
  const walks: Walk[] = pts.slice(1).map((p, i) => ({ x1: pts[i].x, y1: pts[i].y, x2: p.x, y2: p.y, r: STAIR_R }));
  out.paint({ k: 'road', x: 0, y: 0, w: STAIR_R * 2 + 26, h: 0, z: 1, pts, c: '#6b604d' });
  out.paint({ k: 'road', x: 0, y: 0, w: STAIR_R * 2, h: 0, z: 2, pts, c: '#8f8168' });
  // Steps get lighter towards the top.
  let gone = 0;
  walks.forEach((w, i) => {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const rot = Math.atan2(w.y2 - w.y1, w.x2 - w.x1) + Math.PI / 2;
    for (; gone < len; gone += 24) {
      const t = gone / len;
      out.paint({ k: 'tread', x: w.x1 + (w.x2 - w.x1) * t, y: w.y1 + (w.y2 - w.y1) * t, w: STAIR_R * 2 - 4, h: 20, z: 3, rot, c: `hsl(40 22% ${38 + (i / steps) * 34}%)` });
    }
    gone -= len;
  });
  const [first, last] = [pts[0], pts[steps]];
  out.portals.push({ id: 'out', ...first, label: 'Go outside', zone: 'over', at: `d:${b.id}` });
  out.paint({ k: 'doormat', ...first, w: 58, h: 46, z: 4 });
  out.portals.push({ id: 'top', ...last, label: 'Step out onto the top', zone: `in:${b.id}:top`, at: 'down' });
  out.paint({ k: 'stairsup', ...last, w: 58, h: 46, z: 4 });
  [18, 32, 46, 60, 74].forEach((i, n) => {
    for (let k = rng.int(1, 2); k > 0; k--) out.spawns.push({ id: `${id}.${n}${k}`, x: pts[i + k].x, y: pts[i + k].y, kind: rng.weighted({ zombie: 3, modern: 2 }) });
  });
  out.loot.push({ id: `${id}.l`, ...pts[53], item: 'cure' });
  return out.finish(id, 'Tower stairs', { walk: walkGrid(walks), dark: 0.45, floor: '#1a1714', biome: b.biome });
}

function towerTop(b: Building): Zone {
  const size = 330;
  const scale = 0.24;
  const f = new Floor(0, `in:${b.id}:top`, { ...LOOKS.tower, w: size, h: size, dark: 0 });
  f.portal('down', size / 2, size / 2, 'Go back down the stairs', `in:${b.id}:0`, 'top', 'stairsdown');
  f.b.loot.push({ id: `in:${b.id}:top.l`, x: size / 2 + 110, y: size / 2 - 110, item: 'rifle' });
  return f.finish('Top of the tower', b.biome, { outdoor: true, backdrop: { x: b.x, y: b.y - size / 2 / scale, scale } });
}

// ---------- tunnels and caves ----------

function walkGrid(walks: Walk[]) {
  const walk = new Grid<Walk>();
  for (const w of walks) walk.add(w, { x0: Math.min(w.x1, w.x2) - w.r - 60, y0: Math.min(w.y1, w.y2) - w.r - 60, x1: Math.max(w.x1, w.x2) + w.r + 60, y1: Math.max(w.y1, w.y2) + w.r + 60 });
  return walk;
}

export function walkZone(b: Builder, walks: Walk[], id: string, name: string, extra: Partial<Zone>): Zone {
  for (const w of walks) {
    const pts = [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }];
    b.paint({ k: 'path', x: 0, y: 0, w: w.r * 2 + 22, h: 0, z: 1, pts, c: 'edge' });
    b.paint({ k: 'path', x: 0, y: 0, w: w.r * 2, h: 0, z: 2, pts, c: 'floor' });
  }
  return b.finish(id, name, { walk: walkGrid(walks), ...extra });
}

/** A crooked corridor between two points. */
export function crooked(rng: Rng, a: Vec, b: Vec, r: number, sway: number): Walk[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.round(len / 170));
  const nx = -(b.y - a.y) / (len || 1);
  const ny = (b.x - a.x) / (len || 1);
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const off = i && i < n ? rng.range(-sway, sway) : 0;
    return { x: a.x + (b.x - a.x) * t + nx * off, y: a.y + (b.y - a.y) * t + ny * off };
  });
  return pts.slice(1).map((p, i) => ({ x1: pts[i].x, y1: pts[i].y, x2: p.x, y2: p.y, r }));
}

export const TUNNEL_SCALE = 0.35;
const TUNNEL_R = 21; // one person wide

/** One network of dirt tunnels joining every opening. */
function tunnels(seed: number, over: Overworld): Zone {
  const b = new Builder();
  const rng = new Rng(seed, 'tunnels');
  const walks: Walk[] = [];
  const doors = over.tunnelDoors.map((d) => ({ x: d.x * TUNNEL_SCALE, y: d.y * TUNNEL_SCALE }));
  // Junctions between the openings make it a network instead of a few straight lines.
  const joints: Vec[] = [];
  for (let i = 1; i < doors.length; i++) {
    for (const t of [0.3, 0.65]) {
      joints.push({
        x: doors[0].x + (doors[i].x - doors[0].x) * t + rng.range(-260, 260),
        y: doors[0].y + (doors[i].y - doors[0].y) * t + rng.range(-260, 260),
      });
    }
  }
  const nodes = [...doors, ...joints];
  let n = 0;
  const mummies = (path: Walk[], per: number) => {
    for (const w of path) {
      const away = doors.every((d) => Math.hypot(d.x - w.x2, d.y - w.y2) > 260);
      if (away && rng.chance(per)) b.spawns.push({ id: `tunnels.${n++}`, x: w.x2, y: w.y2, kind: 'mummy' });
    }
  };
  for (const [i, j] of connect(rng, nodes, 2)) {
    const path = crooked(rng, nodes[i], nodes[j], TUNNEL_R, 46);
    walks.push(...path);
    mummies(path, 0.14);
    if (rng.chance(0.6)) {
      // A dead end with a small dugout, sometimes with something left behind.
      const from = rng.pick(path);
      const a = rng.range(0, Math.PI * 2);
      const end = { x: from.x1 + Math.cos(a) * 420, y: from.y1 + Math.sin(a) * 420 };
      const branch = crooked(rng, { x: from.x1, y: from.y1 }, end, TUNNEL_R, 40);
      walks.push(...branch, { x1: end.x, y1: end.y, x2: end.x + 1, y2: end.y, r: 72 });
      b.paint({ k: 'crate', x: end.x + 34, y: end.y - 34, w: 34, h: 34, z: 5, v: rng.next() });
      if (rng.chance(0.6)) b.loot.push({ id: `tunnels.l${n++}`, ...end, item: rng.weighted<LootId>({ pistol: 2, dagger: 2, sword: 1, cure: 2, rifle: 1 }) });
    }
  }
  if (!b.spawns.length) b.spawns.push({ id: `tunnels.${n++}`, ...joints[0], kind: 'mummy' });
  // Somewhere off the paths, a hole that goes much deeper. Rolled separately, so that the tunnels stay what they were.
  const own = new Rng(seed, 'lair');
  const at = own.pick(walks);
  const way = own.range(0, Math.PI * 2);
  const hole = { x: at.x1 + Math.cos(way) * 330, y: at.y1 + Math.sin(way) * 330 };
  walks.push(...crooked(own, { x: at.x1, y: at.y1 }, hole, TUNNEL_R, 30), { x1: hole.x, y1: hole.y, x2: hole.x + 1, y2: hole.y, r: 84 });
  for (const k of [0, 1, 2, 3]) b.paint({ k: 'bones', x: hole.x + Math.cos(way + k * 1.7) * 62, y: hole.y + Math.sin(way + k * 1.7) * 62, w: 40, h: 30, z: 5, v: own.next() });
  b.paint({ k: 'icehole', ...hole, w: 62, h: 46, z: 4 });
  b.portals.push({ id: 'lair', ...hole, label: 'Climb down into the deep hole', zone: 'lair', at: 'up' });
  over.tunnelDoors.forEach((d, i) => {
    walks.push({ x1: doors[i].x, y1: doors[i].y, x2: doors[i].x + 1, y2: doors[i].y, r: 64 });
    b.portals.push({ id: d.id, ...doors[i], label: 'Climb the ladder', zone: 'over', at: d.id });
    b.paint({ k: 'ladder', ...doors[i], w: 40, h: 56, z: 4 });
  });
  for (const w of walks) {
    if (w.r === TUNNEL_R && rng.chance(0.7)) {
      b.paint({ k: 'beam', x: w.x1, y: w.y1, w: TUNNEL_R * 2 + 18, h: 12, z: 4, rot: Math.atan2(w.y2 - w.y1, w.x2 - w.x1) + Math.PI / 2 });
    }
  }
  return walkZone(b, walks, 'tunnels', 'Dirt tunnels', { dark: 0.92, floor: '#1b130c' });
}

function cave(seed: number, over: Overworld, hex: number): Zone {
  const id = `cave:${hex}`;
  const b = new Builder();
  const rng = new Rng(seed, id);
  const rooms: (Vec & { r: number })[] = [{ x: 0, y: 0, r: 130 }];
  for (let t = 0; rooms.length < 11 && t < 400; t++) {
    const p = { x: rng.range(-1700, 1700), y: rng.range(-1300, 1300), r: rng.range(110, 210) };
    if (rooms.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > p.r + q.r + 160)) rooms.push(p);
  }
  const walks: Walk[] = rooms.map((r) => ({ x1: r.x, y1: r.y, x2: r.x + 1, y2: r.y, r: r.r }));
  for (const [i, j] of connect(rng, rooms, 3)) walks.push(...crooked(rng, rooms[i], rooms[j], 52, 50));
  let n = 0;
  rooms.slice(1).forEach((r) => {
    const kind = rng.weighted<EnemyKind>({ wolf: 3, modern: 2 });
    for (let k = rng.int(1, 3); k > 0; k--) b.spawns.push({ id: `${id}.${n++}`, x: r.x + rng.range(-60, 60), y: r.y + rng.range(-60, 60), kind });
    if (rng.chance(0.4)) b.loot.push({ id: `${id}.l${n++}`, x: r.x, y: r.y, item: rng.weighted<LootId>({ cure: 2, rifle: 1, shotgun: 1, spear: 1 }) });
    for (let k = 0; k < 3; k++) {
      const a = rng.range(0, 6.3);
      b.paint({ k: 'crystal', x: r.x + Math.cos(a) * r.r * 0.85, y: r.y + Math.sin(a) * r.r * 0.85, w: 34, h: 40, z: 5, v: rng.next() });
    }
  });
  b.portals.push({ id: 'out', x: 0, y: 0, label: 'Climb back out', zone: 'over', at: `c:${hex}` });
  b.paint({ k: 'ladder', x: 0, y: 0, w: 40, h: 56, z: 4 });
  // A campfire in the nearest room, and food where the cold hasn't got to it. The switch, if it's here, is in the farthest one.
  const byDistance = rooms.slice(1).sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y));
  const more = new Rng(seed, `${id}:extras`);
  const camp = byDistance[0];
  const fire = { x: camp.x - camp.r * 0.5, y: camp.y + camp.r * 0.3 };
  b.circle(fire.x, fire.y, 20, true);
  b.fires.push(fire);
  b.paint({ k: 'campfire', ...fire, w: 60, h: 60, z: 5 });
  b.loot.push({ id: `${id}.torch`, x: camp.x + camp.r * 0.45, y: camp.y - camp.r * 0.2, item: 'torch' });
  for (const [i, r] of byDistance.slice(1, 5).entries()) b.loot.push({ id: `${id}.food${i}`, x: r.x - r.r * 0.4, y: r.y - r.r * 0.3, item: more.weighted<LootId>({ jerky: 2, beans: 1, soda: 2 }) });
  const far = byDistance[byDistance.length - 1];
  const lever = over.switchAt?.zone === id ? { x: far.x + far.r * 0.35, y: far.y + far.r * 0.35 } : null;
  if (lever) b.paint({ k: 'leverbase', ...lever, w: 46, h: 40, z: 4 });
  return walkZone(b, walks, id, 'Ice caverns', { lever, dark: 0.7, floor: '#0e1a24', biome: 'tundra', icicles: true });
}

// ---------- the depths ----------

export const LAYERS = 3;
const HORDE: EnemyKind[] = ['mutant', 'modern', 'zombie', 'mummy', 'wolf', 'direwolf', 'knight', 'antlion'];

/** The endgame: three layers of cave with everything in them, and the abyss at the bottom. */
function depths(seed: number, layer: number): Zone {
  const id = `depths:${layer}`;
  const b = new Builder();
  const rng = new Rng(seed, id);
  const last = layer === LAYERS;
  const rooms: (Vec & { r: number })[] = [{ x: 0, y: 0, r: 130 }];
  for (let t = 0; rooms.length < 9 + layer && t < 600; t++) {
    const p = { x: rng.range(-1900, 1900), y: rng.range(-1100, 1100), r: rng.range(120, 220) };
    if (rooms.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > p.r + q.r + 140)) rooms.push(p);
  }
  const walks: Walk[] = rooms.map((r) => ({ x1: r.x, y1: r.y, x2: r.x + 1, y2: r.y, r: r.r }));
  for (const [i, j] of connect(rng, rooms, 3)) walks.push(...crooked(rng, rooms[i], rooms[j], 50, 60));
  const far = rooms.slice(1).sort((p, q) => Math.hypot(q.x, q.y) - Math.hypot(p.x, p.y))[0];
  const kinds = rng.shuffle(HORDE);
  let n = 0;
  rooms.slice(1).forEach((r, i) => {
    for (let k = rng.int(1, 1 + layer); k > 0; k--) {
      const kind = kinds[n % kinds.length];
      b.spawns.push({ id: `${id}.${n++}`, x: r.x + rng.range(-70, 70), y: r.y + rng.range(-70, 70), kind });
    }
    const at = { x: r.x + rng.range(-40, 40), y: r.y - r.r * 0.5 };
    if (i % 2 === 0) b.loot.push({ id: `${id}.l${i}`, ...at, item: rng.weighted<LootId>({ soda: 3, beans: 2, bread: 2, jerky: 2 }) });
    else if (rng.chance(0.7)) b.loot.push({ id: `${id}.l${i}`, ...at, item: rng.weighted<LootId>({ cure: 3, medkit: 3, rifle: 1, shotgun: 1, pistol: 1, sword: 1, spear: 1 }) });
    for (let k = 0; k < 2; k++) {
      const a = rng.range(0, 6.3);
      b.paint({ k: 'bones', x: r.x + Math.cos(a) * r.r * 0.8, y: r.y + Math.sin(a) * r.r * 0.8, w: 44, h: 34, z: 5 });
    }
  });
  b.portals.push({ id: 'up', x: 0, y: 0, label: layer === 1 ? 'Climb out' : 'Go back up', zone: layer === 1 ? 'over' : `depths:${layer - 1}`, at: layer === 1 ? 'depths' : 'down' });
  b.paint({ k: 'ladder', x: 0, y: 0, w: 40, h: 56, z: 4 });
  let abyss: Zone['abyss'] = null;
  if (last) {
    // The bottom of everything: one big chamber above all the others, with a hole that has no end.
    const hall = { x: 0, y: -2050 };
    abyss = { x: hall.x, y: hall.y - 220, r: 130 };
    const from = rooms.slice(1).sort((p, q) => Math.hypot(p.x - hall.x, p.y - hall.y) - Math.hypot(q.x - hall.x, q.y - hall.y))[0];
    const door = { x: hall.x, y: hall.y + 380 };
    walks.push({ x1: hall.x, y1: hall.y, x2: hall.x + 1, y2: hall.y, r: 430 }, ...crooked(rng, from, door, 50, 40), { x1: door.x, y1: door.y, x2: hall.x, y2: hall.y, r: 60 });
    b.circle(abyss.x, abyss.y, abyss.r, true);
    b.paint({ k: 'abyss', ...abyss, w: abyss.r * 2, h: abyss.r * 2, z: 5 });
  } else {
    b.portals.push({ id: 'down', x: far.x, y: far.y, label: 'Go deeper', zone: `depths:${layer + 1}`, at: 'up' });
    b.paint({ k: 'stairsdown', x: far.x, y: far.y, w: 58, h: 46, z: 4 });
  }
  return walkZone(b, walks, id, last ? 'The depths, final layer' : `The depths, layer ${layer}`, { dark: last ? 0.5 : 0.72, floor: '#0b080d', abyss });
}

/** A round room deep below the tunnels, full of what is left of his visitors. */
function lair(seed: number): Zone {
  const b = new Builder();
  const rng = new Rng(seed, 'lair:room');
  const walks: Walk[] = [{ x1: 0, y1: 0, x2: 0, y2: -420, r: 46 }, { x1: 0, y1: 0, x2: 1, y2: 0, r: 90 }, { x1: -130, y1: -760, x2: 130, y2: -760, r: 350 }];
  for (let i = 0; i < 70; i++) {
    const [a, d] = [rng.range(0, Math.PI * 2), 360 * Math.sqrt(rng.range(0.25, 1))];
    b.paint({ k: 'bones', x: Math.cos(a) * d * 1.25, y: -760 + Math.sin(a) * d * 0.85, w: 44, h: 34, z: 5, rot: rng.range(-0.5, 0.5), v: rng.next() });
  }
  b.paint({ k: 'ladder', x: 0, y: 0, w: 40, h: 56, z: 4 });
  b.portals.push({ id: 'up', x: 0, y: 0, label: 'Climb back up', zone: 'tunnels', at: 'lair' });
  b.spawns.push({ id: 'crow:lair', x: 0, y: -900, kind: 'crow' });
  b.loot.push({ id: 'lair.1', x: -300, y: -900, item: 'medkit' }, { id: 'lair.2', x: 300, y: -900, item: 'cure' }, { id: 'lair.3', x: 0, y: -1040, item: 'rifle' });
  return walkZone(b, walks, 'lair', 'The room of skulls', { dark: 0.66, floor: '#150d0c' });
}

/** Which special place a zone belongs to, for its music. */
export function placeOf(over: Overworld, id: string): PlaceId | null {
  if (id === 'tunnels') return 'tunnels';
  if (id === 'lair') return 'dungeon';
  const [kind, which, floor] = id.split(':');
  if (kind === 'cave') return 'caverns';
  if (kind === 'depths') return 'depths';
  const b = kind === 'in' ? over.buildings.get(which)?.kind : undefined;
  if (b === 'castle') return floor === '-1' ? 'dungeon' : 'castle';
  return b === 'tower' || b === 'pyramid' || b === 'home' || b === 'bar' ? b : null;
}

/** Rebuilds any zone from its id. Returns null for ids that don't exist in this world. */
export function makeZone(seed: number, over: Overworld, id: string): Zone | null {
  if (id === 'over') return over;
  if (id === 'void') return new Builder().finish('void', '', { outdoor: true });
  if (id === 'tunnels') return over.tunnelDoors.length ? tunnels(seed, over) : null;
  if (id === 'lair') return over.tunnelDoors.length ? lair(seed) : null;
  const [kind, which, floor] = id.split(':');
  if (kind === 'cave') return over.hexes.hexes[Number(which)]?.biome === 'tundra' ? cave(seed, over, Number(which)) : null;
  const camp = kind === 'base' ? over.camps.find((c) => c.id === id) : undefined;
  if (camp) return base(seed, over, camp);
  if (kind === 'depths') return ['1', '2', '3'].includes(which) ? depths(seed, Number(which)) : null;
  const b = kind === 'in' ? over.buildings.get(which) : undefined;
  if (!b) return null;
  if (b.kind === 'tower') return floor === '0' ? spiral(seed, b) : floor === 'top' ? towerTop(b) : null;
  if (floor === 'balcony') return b.kind === 'castle' ? balcony(b) : null;
  const n = Number(floor);
  if (!Number.isInteger(n) || n >= b.floors || n < (b.basement ? -1 : 0)) return null;
  return buildingFloor(seed, over, b, n);
}

