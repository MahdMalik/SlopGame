import test from 'node:test';
import assert from 'node:assert/strict';
import { BIOME_IDS, defaultWorld } from '../src/world/biomes.ts';
import { ZoneEnv } from '../src/world/env.ts';
import { TURNS, makeZone } from '../src/world/interiors.ts';
import { holesAt, makeOverworld } from '../src/world/overworld.ts';
import type { Overworld } from '../src/world/overworld.ts';
import type { Zone } from '../src/world/zone.ts';
import { pointSegDist } from '../src/sim/geometry.ts';
import type { Vec } from '../src/sim/geometry.ts';
import { World, idleIntent } from '../src/sim/world.ts';

const small = { ...defaultWorld(), crossing: 20 };
const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
const worlds = seeds.map((s) => makeOverworld(s, small));

/** Every spot reachable on foot from a point, on a grid. */
function flood(zone: Zone, from: Vec, cell: number, inside: (x: number, y: number) => boolean) {
  const env = new ZoneEnv(zone);
  const seen = new Set<string>();
  const key = (i: number, j: number) => `${i},${j}`;
  const todo: [number, number][] = [[0, 0]];
  seen.add(key(0, 0));
  while (todo.length) {
    const [i, j] = todo.pop()!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = key(i + di, j + dj);
      if (seen.has(k)) continue;
      const a = { x: from.x + i * cell, y: from.y + j * cell };
      const b = { x: a.x + di * cell, y: a.y + dj * cell };
      if (!inside(b.x, b.y) || !env.standable(b.x, b.y) || !env.clear(a, b)) continue;
      seen.add(k);
      todo.push([i + di, j + dj]);
    }
  }
  return (p: Vec) => {
    const i = Math.round((p.x - from.x) / cell);
    const j = Math.round((p.y - from.y) / cell);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (seen.has(key(i + a, j + b))) return true;
    return false;
  };
}

function allZones(seed: number, over: Overworld) {
  const found = new Map<string, Zone>([['over', over]]);
  const todo = ['over'];
  while (todo.length) {
    for (const p of found.get(todo.pop()!)!.portals) {
      if (p.locked || found.has(p.zone)) continue;
      const z = makeZone(seed, over, p.zone);
      assert.ok(z, `${p.zone} exists`);
      found.set(p.zone, z);
      todo.push(p.zone);
    }
  }
  return found;
}

test('a normal map has all nine biomes once, in a random order', () => {
  const orders = new Set<string>();
  for (const w of worlds) {
    const ids = w.hexes.hexes.map((h) => h.biome);
    assert.deepEqual([...ids].sort(), [...BIOME_IDS].sort());
    orders.add(ids.join());
  }
  assert.ok(orders.size > 5);
  const count = (biomes: number | null, seed = 1) => makeOverworld(seed, { ...small, biomes }).hexes.hexes;
  assert.equal(count(4).length, 4);
  const big = count(16);
  assert.equal(big.length, 16);
  assert.equal(big.filter((h) => h.biome === 'grass').length, 1);
  for (const s of seeds) assert.ok(count(null, s).length >= 9 && count(null, s).length <= 12);
});

test('a normal biome is half its first size', () => {
  const { inner } = makeOverworld(1, defaultWorld()).hexes;
  assert.equal(inner * 2, 11400 / 2);
});

test('the same seed rebuilds exactly the same world', () => {
  const dump = (seed: number) => {
    const o = makeOverworld(seed, small);
    return JSON.stringify([...allZones(seed, o).values()].map((z) => [z.id, z.portals, z.spawns, z.loot, z.solids.all, z.features.all]));
  };
  assert.equal(dump(3), dump(3));
  assert.notEqual(dump(3), dump(4));
});

test('outside: every door, item and biome can be reached on foot', () => {
  for (const [i, w] of worlds.entries()) {
    const reach = flood(w, w.start, 30, (x, y) => w.hexes.at(x, y) !== null);
    for (const p of w.portals) assert.ok(reach(p), `seed ${seeds[i]} ${p.id} ${p.label}`);
    for (const p of [...w.loot, ...w.arrive, ...w.spawns]) assert.ok(reach(p), `seed ${seeds[i]} ${JSON.stringify(p)}`);
  }
});

test('indoors: every room, stairway, item and enemy can be reached', () => {
  let floors = 0;
  for (const [i, w] of worlds.entries()) {
    for (const z of allZones(seeds[i], w).values()) {
      if (!z.bounds) continue;
      floors++;
      const { x0, y0, x1, y1 } = z.bounds;
      const reach = flood(z, z.portals[0], 14, (x, y) => x > x0 && x < x1 && y > y0 && y < y1);
      for (const p of [...z.portals, ...z.loot, ...z.spawns]) assert.ok(reach(p), `seed ${seeds[i]} ${z.id} ${JSON.stringify(p)}`);
      assert.equal(z.portals.length, new Set(z.portals.map((p) => p.id)).size);
    }
  }
  assert.ok(floors > 200, `${floors} floors`);
});

test('every way in has a matching way out', () => {
  for (const [i, w] of worlds.entries()) {
    const zones = allZones(seeds[i], w);
    for (const [id, z] of zones) {
      for (const p of z.portals) {
        if (p.locked) continue;
        const back = zones.get(p.zone)!.portals.find((q) => q.id === p.at);
        assert.ok(back, `${id} ${p.id}`);
        assert.equal(back.zone, id);
        assert.equal(back.at, p.id);
      }
    }
  }
});

test('tunnels join the grasslands to at least two other biomes, in one piece', () => {
  for (const [i, w] of worlds.entries()) {
    const kinds = w.tunnelDoors.map((d) => d.biome);
    assert.ok(kinds.includes('grass') && kinds.length >= 3 && kinds.length <= 4);
    assert.ok(!kinds.includes('white') && !kinds.includes('ocean'));
    for (const id of ['tunnels', ...w.portals.filter((p) => p.zone.startsWith('cave')).map((p) => p.zone)]) {
      const z = makeZone(seeds[i], w, id)!;
      const all = z.walk!.all;
      const joined = new Set([all[0]]);
      const todo = [all[0]];
      while (todo.length) {
        const a = todo.pop()!;
        for (const b of all) {
          if (joined.has(b)) continue;
          if ([[b.x1, b.y1], [b.x2, b.y2]].some(([x, y]) => pointSegDist(x, y, a) < 1.5) || [[a.x1, a.y1], [a.x2, a.y2]].some(([x, y]) => pointSegDist(x, y, b) < 1.5)) {
            joined.add(b);
            todo.push(b);
          }
        }
      }
      assert.equal(joined.size, all.length, `seed ${seeds[i]} ${id}`);
      assert.ok(z.spawns.length > 0);
    }
  }
});

test('old town paths never cross a building', () => {
  for (const w of worlds) {
    const huts = [...w.buildings.values()].filter((b) => b.biome === 'oldtown');
    assert.ok(huts.some((b) => b.kind === 'castle') && huts.length >= 4);
    const paths = w.features.all.filter((f) => f.k === 'road' && f.c === '#6d5a3c');
    for (const f of paths) {
      for (let i = 1; i < f.pts!.length; i++) {
        for (let t = 0; t <= 1; t += 0.1) {
          const x = f.pts![i - 1].x + (f.pts![i].x - f.pts![i - 1].x) * t;
          const y = f.pts![i - 1].y + (f.pts![i].y - f.pts![i - 1].y) * t;
          assert.ok(!huts.some((b) => Math.abs(x - b.x) < b.w / 2 && Math.abs(y - b.y) < b.h / 2));
        }
      }
    }
  }
});

test('old town is packed with huts and lanes', () => {
  const w = makeOverworld(3, defaultWorld());
  const huts = [...w.buildings.values()].filter((b) => b.kind === 'hut');
  assert.ok(huts.length >= 25, `${huts.length} huts`);
  const env = new ZoneEnv(w);
  const reach = flood(w, w.start, 30, (x, y) => w.hexes.at(x, y) !== null);
  for (const p of w.portals) assert.ok(reach(p), p.id);
  for (const p of w.portals) assert.ok(p.locked || env.standable(p.x, p.y), p.id);
});

test('the tower stairs wind around twice and lead to the top', () => {
  for (const [i, w] of worlds.entries()) {
    const b = [...w.buildings.values()].find((x) => x.kind === 'tower')!;
    const z = makeZone(seeds[i], w, `in:${b.id}:0`)!;
    const env = new ZoneEnv(z);
    let turned = 0;
    for (const s of z.walk!.all) {
      const d = Math.atan2(s.y2, s.x2) - Math.atan2(s.y1, s.x1);
      turned += Math.atan2(Math.sin(d), Math.cos(d));
      assert.ok(env.standable(s.x1, s.y1));
    }
    assert.ok(Math.abs(Math.abs(turned) - TURNS * Math.PI * 2) < 0.01);
    // No shortcut: a wall stands between one time round and the next.
    const [out, top] = [z.portals.find((p) => p.id === 'out')!, z.portals.find((p) => p.id === 'top')!];
    assert.ok(!env.clear(out, top));
    const reach = flood(z, out, 14, () => true);
    for (const p of [top, ...z.spawns, ...z.loot]) assert.ok(reach(p));
    assert.ok(makeZone(seeds[i], w, `in:${b.id}:top`)!.backdrop);
  }
});

test('each biome has its landmarks', () => {
  for (const [i, w] of worlds.entries()) {
    const kinds = [...w.buildings.values()].map((b) => b.kind);
    for (const k of ['castle', 'hut', 'house', 'office', 'tower', 'pyramid', 'shack'] as const) assert.ok(kinds.includes(k), `seed ${seeds[i]} ${k}`);
    for (const b of w.buildings.values()) if (b.kind === 'office') assert.ok(b.floors >= 2 && b.floors <= 5);
    for (const k of ['swings', 'campfire', 'peak', 'steps', 'cactus', 'car', 'depths', 'icehole']) assert.ok(w.features.all.some((f) => f.k === k), `seed ${seeds[i]} ${k}`);
    assert.ok(w.portals.find((p) => p.id === 'depths')!.locked);
    assert.ok(w.spawns.every((s) => !['grass', 'white'].includes(w.hexes.at(s.x, s.y)!.biome)));
  }
});

test('the hole grows every day and ends up past its own biome', () => {
  const w = worlds[0];
  const r = [1, 3, 5, 7].map((d) => holesAt(w, d, 480)[0].r);
  assert.deepEqual(r, [...r].sort((a, b) => a - b));
  assert.ok(holesAt(w, 7, 1440)[0].r > w.hexes.inner);
  assert.ok(Math.abs(holesAt(w, 1, 1440)[0].r - holesAt(w, 2, 480)[0].r) < 1);
});

test('no knockback or crowding ever puts anyone inside a building', () => {
  const w = worlds[1];
  const env = new ZoneEnv(w);
  const sim = new World(0, 0, env);
  for (const b of [...w.buildings.values()].slice(0, 40)) {
    for (let n = 0; n < 16; n++) {
      const a = (n / 16) * Math.PI * 2;
      const from = { x: b.x + Math.cos(a) * (b.w / 2 + 160), y: b.y + Math.sin(a) * (b.h / 2 + 160) };
      if (!env.standable(from.x, from.y)) continue;
      sim.fighters = [];
      const pack = Array.from({ length: 4 }, () => sim.add({ name: 'x', team: 1, ...from }));
      for (const [i, f] of pack.entries()) {
        const speed = [900, 6000, 40000, 300000][i];
        f.kx = -Math.cos(a) * speed;
        f.ky = -Math.sin(a) * speed;
      }
      for (let t = 0; t < 60; t++) {
        sim.step(1 / 60, new Map(pack.map((f) => [f.id, { ...idleIntent(), mx: -Math.cos(a), my: -Math.sin(a) }])));
        for (const f of pack) {
          assert.ok(!(Math.abs(f.x - b.x) < b.w / 2 && Math.abs(f.y - b.y) < b.h / 2), `${b.kind} ${b.id}`);
          assert.ok(env.standable(f.x, f.y, 1.5));
        }
      }
    }
  }
});
