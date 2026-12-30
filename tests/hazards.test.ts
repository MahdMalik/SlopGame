import test from 'node:test';
import assert from 'node:assert/strict';
import { AGGRO, Brain, LEASH, Squad } from '../src/sim/ai.ts';
import { KINDS, wake } from '../src/sim/enemies.ts';
import type { Awake } from '../src/sim/enemies.ts';
import { dist } from '../src/sim/geometry.ts';
import type { Vec } from '../src/sim/geometry.ts';
import { EDGE, Hazards, noDangers } from '../src/sim/hazards.ts';
import { MELEE, totalTime } from '../src/sim/weapons.ts';
import { INFECTION_TIME, INFECT_CHANCE, World, idleIntent } from '../src/sim/world.ts';
import type { Fighter, Intent, SimEvent, Slot } from '../src/sim/world.ts';
import { PAINTABLE } from '../src/render/paint.ts';
import { defaultWorld } from '../src/world/biomes.ts';
import { ZoneEnv } from '../src/world/env.ts';
import { makeZone } from '../src/world/interiors.ts';
import { makeOverworld } from '../src/world/overworld.ts';
import { Rng } from '../src/world/rng.ts';
import { Builder } from '../src/world/zone.ts';
import type { EnemyKind } from '../src/world/zone.ts';

const DT = 1 / 120;
const view = { x0: -700, y0: -400, x1: 700, y1: 400 };
const over = makeOverworld(2, { ...defaultWorld(), crossing: 20 });
const at = (biome: string) => over.hexes.hexes.find((h) => h.biome === biome)!;
const once = (t: number, when = 0) => Math.abs(t - when) < DT / 2;

function scene(kind: EnemyKind, from: Vec, player: Vec, env: ZoneEnv | null = null, seed = 1) {
  const rng = new Rng(seed);
  const w = new World(5000, 5000, env);
  const p = w.add({ name: 'p', team: 0, ...player });
  const e = wake(w, { id: 's', ...from, kind }, () => rng.next());
  e.me.facing = Math.atan2(player.y - from.y, player.x - from.x);
  const squad = new Squad();
  if (e.brain) squad.brains.push(e.brain);
  const log: SimEvent[] = [];
  const run = (secs: number, move: (t: number) => Partial<Intent> = () => ({})) => {
    for (let t = 0; t < secs; t += DT) {
      squad.coordinate(p, DT);
      const intents = new Map<number, Intent>([[p.id, { ...idleIntent(), ...move(t) }]]);
      if (e.brain) intents.set(e.me.id, e.brain.think(w, p, squad.brains, DT, squad.trail));
      if (e.antlion) intents.set(e.me.id, e.antlion.think(w, DT));
      w.step(DT, intents);
      squad.observe(w, p, w.events);
      log.push(...w.events);
    }
  };
  return { w, p, e: e as Awake, run, log };
}

test('enemies only notice you in range, and give up when you leave it', () => {
  const far = scene('mutant', { x: 1000, y: 1000 }, { x: 1000 + AGGRO + 200, y: 1000 });
  far.run(8);
  assert.equal(far.e.brain!.alert, false);
  assert.ok(dist(far.e.me, { x: 1000, y: 1000 }) < 220, 'stays home');
  for (const kind of Object.keys(KINDS) as EnemyKind[]) {
    if (kind === 'antlion' || kind === 'contestant') continue;
    const s = scene(kind, { x: 1000, y: 1000 }, { x: 1130, y: 1000 }); // close enough to be noticed from any side
    s.run(0.5);
    assert.equal(s.e.brain!.alert, true, kind);
    s.p.x = s.e.me.x + LEASH + 40;
    s.run(0.3);
    assert.equal(s.e.brain!.alert, false, kind);
    s.run(12);
    assert.ok(dist(s.e.me, { x: 1000, y: 1000 }) < 260, `${kind} goes home`);
  }
  // Being shot from outside the range doesn't wake it either.
  const sniped = scene('mutant', { x: 1000, y: 1000 }, { x: 1700, y: 1000 });
  sniped.w.give(sniped.p, 'rifle');
  sniped.run(1, (t) => ({ aim: Math.atan2(sniped.e.me.y - 1000, sniped.e.me.x - 1700), attack: once(t, 0.1) ? 'thrust' : null }));
  assert.ok(sniped.e.me.hp < sniped.e.me.maxHp);
  assert.equal(sniped.e.brain!.alert, false);
});

test('walls block sight, and a chaser follows your footprints around them', () => {
  const b = new Builder();
  b.rect(1200, 1000, 40, 500);
  const env = new ZoneEnv(b.finish('x', 'x'));
  const hidden = scene('zombie', { x: 1100, y: 1000 }, { x: 1300, y: 1000 }, env);
  hidden.run(3);
  assert.equal(hidden.e.brain!.alert, false);
  // Starts in view, then you walk around the end of the wall.
  const s = scene('zombie', { x: 1000, y: 1330 }, { x: 1150, y: 1180 }, env);
  const path = [{ x: 1150, y: 1290 }, { x: 1260, y: 1290 }, { x: 1260, y: 1000 }];
  s.p.hp = s.p.maxHp = 1e6;
  s.run(14, () => {
    const goal = path[0];
    if (!goal) return {};
    if (dist(s.p, goal) < 8) path.shift();
    return { mx: goal.x - s.p.x, my: goal.y - s.p.y };
  });
  assert.ok(dist(s.e.me, s.p) < 90, `ended ${dist(s.e.me, s.p).toFixed(0)} away`);
});

test('fists: dagger speed, a bit shorter, clearly weaker', () => {
  for (const k of ['thrust', 'slash'] as const) {
    const [f, d] = [MELEE.fists[k], MELEE.dagger[k]];
    assert.equal(totalTime(f), totalTime(d));
    assert.ok(f.range < d.range && f.range > d.range * 0.8);
    assert.ok(f.damage < d.damage * 0.7);
  }
});

function hitGuard(attacker: Slot['id'], guard: Slot['id'], infectious: boolean, block: (t: number) => boolean, roll = 0) {
  const w = new World(1000, 1000);
  w.roll = () => roll;
  const a = w.add({ name: 'a', team: 1, x: 500, y: 500, infectious, slots: [{ id: attacker, ammo: 0 }] });
  const b = w.add({ name: 'b', team: 0, x: 545, y: 500, slots: [{ id: guard, ammo: 0 }] });
  const log: string[] = [];
  for (let t = 0; t < 0.6; t += DT) {
    w.step(DT, new Map([[a.id, { ...idleIntent(0), attack: once(t, 0.3) ? 'thrust' as const : null }], [b.id, { ...idleIntent(Math.PI), block: block(t) }]]));
    log.push(...w.events.map((e) => e.type));
  }
  return { a, b, log };
}

test('fists cannot parry, and blocking with them lets chip damage through', () => {
  const chip = hitGuard('sword', 'fists', false, () => true);
  assert.ok(chip.log.includes('blocked'));
  assert.ok(chip.b.hp < 100 && chip.b.hp > 90, `${chip.b.hp}`);
  assert.equal(hitGuard('sword', 'dagger', false, () => true).b.hp, 100);
  const tap = (t: number) => t > 0.42 && t < 0.56;
  assert.ok(hitGuard('sword', 'dagger', false, tap).log.includes('parried'));
  assert.ok(!hitGuard('sword', 'fists', false, tap).log.includes('parried'));
});

test('zombie hits infect unless blocked or parried, and infection turns you in the end', () => {
  const open = hitGuard('fists', 'dagger', true, () => false);
  assert.ok(open.b.infected! > INFECTION_TIME - 1);
  const lucky = hitGuard('fists', 'fists', true, () => false, INFECT_CHANCE + 0.01).b;
  assert.ok(lucky.hp < 100 && lucky.infected === null, 'most hits only hurt');
  assert.equal(hitGuard('fists', 'dagger', true, () => true).b.infected, null);
  assert.equal(hitGuard('fists', 'fists', true, () => true).b.infected, null);
  assert.equal(hitGuard('fists', 'dagger', true, (t) => t > 0.34 && t < 0.5).b.infected, null);
  const w = new World(100, 100);
  const f = w.add({ name: 'f', team: 0, x: 50, y: 50 });
  f.infected = 0.05;
  const log: SimEvent[] = [];
  for (let i = 0; i < 12; i++) { w.step(DT, new Map()); log.push(...w.events); }
  assert.ok(log.some((e) => e.type === 'death' && e.cause === 'infection'));
});

test('water slows you by depth, and swimmers cannot roll', () => {
  const env = new ZoneEnv(over);
  const sea = at('ocean');
  const { shallow, deep } = over.water.find((q) => q.deep)!;
  const wade = { x: sea.x, y: sea.y + (shallow.r + deep!.r) / 2 };
  const swim = { x: sea.x, y: sea.y + deep!.r * 0.8 };
  assert.deepEqual([env.depth(over.start.x, over.start.y), env.depth(wade.x, wade.y), env.depth(swim.x, swim.y)], [0, 1, 2]);
  const go = (from: Vec, intent: Partial<Intent>) => {
    const w = new World(0, 0, env);
    const f = w.add({ name: 'f', team: 0, ...from });
    for (let t = 0; t < 0.3; t += DT) w.step(DT, new Map([[f.id, { ...idleIntent(), ...intent }]]));
    return { d: dist(f, from), noise: f.noise };
  };
  const [dry, wet, swum] = [over.start, wade, swim].map((p) => go(p, { my: 1 }));
  assert.ok(dry.d > wet.d * 1.15 && wet.d > swum.d * 1.3);
  assert.ok(go(over.start, { roll: 1 }).d > 100 && go(swim, { roll: 1 }).d < 20);
  assert.equal(dry.noise, 0);
  assert.ok(swum.noise > 0);
  assert.equal(go(swim, {}).noise, 0);
});

test('the thing in the water comes for noise, fades in silence and takes the loudest', () => {
  const sea = at('ocean');
  const deep = over.water.find((q) => q.deep)!.deep!;
  const spot = { x: sea.x + deep.r * 0.8, y: sea.y };
  const sink = { ...noDangers() };
  const play = (secs: number, noisy: (t: number) => boolean) => {
    const rng = new Rng(4);
    const w = new World(0, 0, new ZoneEnv(over));
    const p = w.add({ name: 'p', team: 0, ...spot });
    const e = w.add({ name: 'e', team: 1, x: spot.x + 120, y: spot.y });
    const h = new Hazards(() => rng.next());
    let peak = 0;
    for (let t = 0; t < secs && p.state !== 'dead'; t += DT) {
      w.step(DT, new Map([[p.id, { ...idleIntent(), my: noisy(t) ? Math.sin(t * 2) : 0 }]]));
      h.step(w, p, DT, sink, view);
      peak = Math.max(peak, h.shadow?.level ?? 0);
    }
    return { p, e, h, peak };
  };
  const loud = play(90, () => true);
  assert.equal(loud.p.state, 'dead');
  assert.notEqual(loud.e.state, 'dead');
  const still = play(90, () => false);
  assert.equal(still.peak, 0);
  const h = new Hazards();
  h.shadow = { ...spot, level: 0.6 };
  const w = new World(0, 0, new ZoneEnv(over));
  const p = w.add({ name: 'p', team: 0, ...spot });
  for (let t = 0; t < 4; t += DT) { w.step(DT, new Map()); h.step(w, p, DT, sink, view); }
  assert.equal(h.shadow, null);
  assert.notEqual(p.state, 'dead');
});

test('smart enemies freeze while something listens, zombies do not', () => {
  for (const [kind, moves] of [['mutant', false], ['zombie', true]] as const) {
    const s = scene(kind, { x: 1000, y: 1000 }, { x: 1300, y: 1000 });
    s.run(0.5);
    const from = { x: s.e.me.x, y: s.e.me.y };
    s.e.brain!.hush = true;
    s.run(0.5);
    assert.equal(dist(from, s.e.me) > 15, moves, kind);
  }
});

test('sinkholes and the white hole kill whatever falls in', () => {
  const w = new World(5000, 5000);
  const p = w.add({ name: 'p', team: 0, x: 100, y: 100 });
  const e = w.add({ name: 'e', team: 1, x: 900, y: 100 });
  new Hazards().step(w, p, DT, { ...noDangers(), holes: [{ x: 100, y: 100, r: 60 }], sinkholes: [{ x: 900, y: 100, core: 40 }] }, view);
  assert.deepEqual(w.events.map((x) => x.type === 'death' && x.cause), ['fall', 'sinkhole']);
  assert.equal(e.state, 'dead');
});

test('enemies will not follow you into the white or off the map', () => {
  const white = at('white');
  const env = new ZoneEnv(over);
  const w = new World(0, 0, env);
  const e = w.add({ name: 'e', team: 1, x: white.x, y: white.y - over.hexes.inner - 500 });
  const inside = () => over.hexes.at(e.x, e.y);
  for (let t = 0; t < 12; t += DT) w.step(DT, new Map([[e.id, { ...idleIntent(), my: 1 }]]));
  assert.notEqual(inside()?.biome, 'white');
  const f = w.add({ name: 'f', team: 1, ...over.start });
  for (let t = 0; t < 120; t += DT * 4) w.step(DT * 4, new Map([[f.id, { ...idleIntent(), my: -1, mx: -0.2 }]]));
  assert.ok(over.hexes.at(f.x, f.y));
});

test('tentacles start past the edge, can be dodged, and kill on contact', () => {
  const play = (out: number, move: (h: Hazards, p: Fighter) => Partial<Intent>) => {
    const rng = new Rng(6);
    const w = new World(1e6, 1e6);
    const p = w.add({ name: 'p', team: 0, x: 5e5, y: 5e5 });
    const h = new Hazards(() => rng.next());
    let seen = 0;
    for (let t = 0; t < 20 && p.state !== 'dead'; t += DT) {
      w.step(DT, new Map([[p.id, { ...idleIntent(), ...move(h, p) }]]));
      h.step(w, p, DT, { ...noDangers(), out: () => out }, view);
      seen = Math.max(seen, h.strikes.length);
    }
    return { p, seen };
  };
  assert.equal(play(EDGE.tentacles - 50, () => ({})).seen, 0);
  assert.equal(play(EDGE.tentacles + 300, () => ({})).p.state, 'dead');
  const dodger = play(EDGE.tentacles + 300, (h, p) => {
    const s = h.strikes.find((q) => q.t < q.warn + 0.2 && dist(q, p) < 110);
    return s ? { mx: p.x - s.x || 1, my: p.y - s.y } : {};
  });
  assert.notEqual(dodger.p.state, 'dead');
});

test('the void darkens from the edges in and nobody survives it', () => {
  const rng = new Rng(3);
  const w = new World(5000, 5000);
  const p = w.add({ name: 'p', team: 0, x: 0, y: 0 });
  const h = new Hazards(() => rng.next());
  h.enterVoid(p);
  assert.equal(h.darkness(3000, 0), 0);
  let first = 0;
  let t = 0;
  for (; t < 600 && p.state !== 'dead'; t += DT) {
    w.events = [];
    h.step(w, p, DT, { ...noDangers(), void: true }, view);
    if (once(t, 20)) assert.ok(h.darkness(0, 0) < 0.3 && h.darkness(1500, 0) > h.darkness(0, 0));
    if (h.anglers.length && !first) first = t;
  }
  assert.ok(first > 40, 'enemies wait for the dark');
  assert.equal(p.state, 'dead');
  // Off screen they do nothing.
  const q = w.add({ name: 'q', team: 0, x: 0, y: 0 });
  const h2 = new Hazards(() => 0);
  h2.enterVoid(q);
  h2.voidT = 200;
  h2.anglers = [{ x: 5000, y: 0, lunge: null }];
  h2.step(w, q, DT, { ...noDangers(), void: true }, view);
  assert.equal(h2.anglers[0].lunge, null);
});

test('ant lions stay buried until something comes near, and shoot anything', () => {
  const far = scene('antlion', { x: 1000, y: 1000 }, { x: 1600, y: 1000 });
  far.run(4);
  assert.equal(far.e.me.hidden, true);
  const near = scene('antlion', { x: 1000, y: 1000 }, { x: 1300, y: 1000 });
  const zombie = near.w.add({ name: 'z', team: 1, x: 1000, y: 1200 });
  near.run(8);
  assert.equal(near.e.me.hidden, false);
  assert.ok(near.p.hp + zombie.hp < 200);
  assert.deepEqual([near.e.me.x, near.e.me.y], [1000, 1000]);
});

test('everything in the world has a picture', () => {
  const zones = ['over', 'tunnels', 'depths:2', 'depths:3', over.switchAt!.zone, ...over.portals.filter((p) => !p.locked).map((p) => p.zone)];
  const kinds = new Set(zones.flatMap((id) => makeZone(2, over, id)!.features.all.map((f) => f.k)));
  for (const b of over.buildings.values()) for (const n of [-1, 1, 2]) for (const f of makeZone(2, over, `in:${b.id}:${n}`)?.features.all ?? []) kinds.add(f.k);
  for (const k of kinds) assert.ok(PAINTABLE.has(k), k);
});

test('brains without a home still hunt straight away', () => {
  const w = new World(3000, 1000);
  const p = w.add({ name: 'p', team: 0, x: 2500, y: 500 });
  const b = new Brain(w.add({ name: 'b', team: 1, x: 100, y: 500 }), 'aggressive', () => 0.5);
  assert.ok(Math.hypot(b.think(w, p, [b], DT).mx) > 0.3);
});

test('contestants shrug off monsters, but not people', () => {
  const s = scene('contestant', { x: 1000, y: 1000 }, { x: 1045, y: 1000 });
  const { me } = s.e;
  const zombie = wake(s.w, { id: 'z', x: 1040, y: 1000, kind: 'zombie' }).me;
  const hitBy = (f: Fighter) => {
    const before = me.hp;
    Object.assign(f, { x: me.x + 40, y: me.y, state: 'idle', attackLock: 0 });
    for (let t = 0; t < 0.4; t += DT) s.w.step(DT, new Map([[f.id, { ...idleIntent(Math.PI), attack: once(t) ? 'thrust' as const : null }]]));
    return before - me.hp;
  };
  s.p.x = 3000;
  s.w.roll = () => 0.5;
  const claw = hitBy(zombie);
  assert.ok(claw > 0 && claw < 3, `${claw}`);
  assert.equal(me.infected, null);
  zombie.x = 3000;
  s.w.spares = () => true;
  assert.equal(hitBy(s.p), 0, 'spared');
  s.w.spares = null;
  assert.ok(hitBy(s.p) >= 9);
});

test('enemies lose track of you in a safe place', () => {
  const s = scene('mutant', { x: 1000, y: 1000 }, { x: 1130, y: 1000 });
  s.run(0.5);
  assert.equal(s.e.brain!.alert, true);
  s.p.hidden = true;
  s.run(6);
  assert.equal(s.e.brain!.alert, false);
});

test('on dying ground the tentacles take enemies too', () => {
  const rng = new Rng(2);
  const w = new World(1e5, 1e5);
  const p = w.add({ name: 'p', team: 0, x: 5000, y: 5000 });
  const e = w.add({ name: 'e', team: 1, x: 5600, y: 5000 });
  const far = w.add({ name: 'f', team: 1, x: 5000, y: 5400 });
  const h = new Hazards(() => rng.next());
  for (let t = 0; t < 40; t += DT) {
    w.step(DT, new Map());
    h.step(w, p, DT, { ...noDangers(), dead: (x) => x - 5300 }, view);
  }
  assert.deepEqual([p.state, e.state, far.state], ['idle', 'dead', 'idle']);
});
