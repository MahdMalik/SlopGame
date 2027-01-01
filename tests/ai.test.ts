import test from 'node:test';
import assert from 'node:assert/strict';
import { World, idleIntent, phaseOf } from '../src/sim/world.ts';
import type { Fighter, Intent } from '../src/sim/world.ts';
import { Brain, Memory, STYLE_NAMES, Squad, shun } from '../src/sim/ai.ts';
import type { Peril, StyleName } from '../src/sim/ai.ts';
import { angleTo, dist } from '../src/sim/geometry.ts';
import { kite } from './kite.ts';
import { ALL_WEAPONS } from '../src/sim/weapons.ts';
import type { WeaponId } from '../src/sim/weapons.ts';

const DT = 1 / 120;
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Bot = (p: Fighter, foe: Fighter | undefined, t: number) => Partial<Intent>;
const still: Bot = () => ({});
const blocker: Bot = () => ({ block: true });
const spammer: Bot = (p, foe) => foe
  ? { attack: 'thrust', mx: Math.cos(angleTo(p, foe)), my: Math.sin(angleTo(p, foe)) } : {};
const roller: Bot = (p, foe) => foe && phaseOf(foe) === 'windup' && dist(p, foe) < 120 ? { roll: angleTo(foe, p) + 1.2 } : {};

function fight(bot: Bot, foes: [StyleName, WeaponId][], secs: number, seed = 1, immortal = false) {
  const rng = seeded(seed);
  const w = new World(1000, 800);
  const p = w.add({ name: 'p', team: 0, x: 500, y: 400, slots: [{ id: 'sword', ammo: 0 }] });
  const squad = new Squad();
  for (const [i, [style, weapon]] of foes.entries()) {
    const slots = [{ id: 'dagger' as WeaponId, ammo: 0 }];
    const f = w.add({ name: style, team: 1, x: 200 + i * 60, y: 300, speed: 175, slots });
    if (weapon !== 'dagger') w.give(f, weapon);
    f.facing = angleTo(f, p);
    squad.brains.push(new Brain(f, style, rng));
  }
  const all = [...squad.brains];
  const plans: Record<string, number> = {};
  const events: string[] = [];
  let spread = 0;
  let samples = 0;
  for (let t = 0; t < secs && p.state !== 'dead' && all.some((b) => b.me.state !== 'dead'); t += DT) {
    if (immortal) { p.hp = 100; all.forEach((b) => (b.me.hp = 100)); }
    squad.coordinate(p, DT);
    const intents = new Map<number, Intent>();
    const live = squad.brains;
    for (const b of live) {
      intents.set(b.me.id, b.think(w, p, live, DT));
      plans[b.lastPlan] = (plans[b.lastPlan] ?? 0) + 1;
    }
    const foe = live.map((b) => b.me).sort((a, b) => dist(a, p) - dist(b, p))[0];
    intents.set(p.id, { ...idleIntent(foe ? angleTo(p, foe) : 0), ...bot(p, foe, t) });
    w.step(DT, intents);
    for (const f of w.fighters) assert.ok(Number.isFinite(f.x + f.y + f.hp), 'state stays finite');
    squad.observe(w, p, w.events);
    for (const e of w.events) events.push(`${e.type}:${e.id === p.id ? 'p' : 'e'}`);
    if (t > 5 && live.length > 1) {
      const angles = live.map((b) => angleTo(p, b.me)).sort((a, b) => a - b);
      const gaps = angles.map((a, i) => (i ? a - angles[i - 1] : a + Math.PI * 2 - angles[angles.length - 1]));
      spread += Math.PI * 2 - Math.max(...gaps);
      samples++;
    }
  }
  const count = (k: string) => events.filter((e) => e === k).length;
  return { w, p, all, plans, count, spread: spread / (samples || 1) };
}

test('every playstyle and weapon attacks and beats someone standing still', () => {
  for (const style of STYLE_NAMES) {
    for (const weapon of ALL_WEAPONS) {
      const r = fight(still, [[style, weapon]], 60, 3);
      assert.equal(r.p.state, 'dead', `${style} with ${weapon} left ${r.p.hp}hp`);
    }
  }
});

test('enemies learn the habits they face', () => {
  const run = (bot: Bot, seed = 5) => fight(bot, [['aggressive', 'sword']], 25, seed, true).all[0].memory;
  const blocks = Array.from({ length: 8 }, (_, i) => run(blocker, i + 1).habit('response', 'block')).reduce((a, b) => a + b) / 8;
  assert.ok(blocks > 0.4, `${blocks}`); // the most common of five answers by far
  assert.ok(run(roller).habit('response', 'roll') > 0.4);
  const spam = run(spammer);
  assert.ok(spam.habit('attack', 'thrust') > 0.5);
  assert.ok(spam.habit('rhythm', 'chain') > 0.3);
});

test('knowledge changes behaviour: a constant blocker gets feinted more', () => {
  const share = (bot: Bot) => {
    const r = fight(bot, [['aggressive', 'sword']], 40, 7, true);
    return (r.plans.feint ?? 0) / ((r.plans.attack ?? 0) + (r.plans.feint ?? 0) + 1);
  };
  assert.ok(share(blocker) > share(still), `${share(blocker)} vs ${share(still)}`);
});

test('memory is private and needs line of sight', () => {
  const w = new World(3000, 800);
  const p = w.add({ name: 'p', team: 0, x: 500, y: 400 });
  const near = new Brain(w.add({ name: 'n', team: 1, x: 700, y: 400 }), 'aggressive');
  const far = new Brain(w.add({ name: 'f', team: 1, x: 2500, y: 400 }), 'aggressive');
  near.me.facing = far.me.facing = Math.PI;
  const squad = new Squad();
  squad.brains = [near, far];
  for (let i = 0; i < 3; i++) squad.observe(w, p, [{ type: 'attack', id: p.id, kind: 'thrust' }]);
  assert.ok(near.memory.seen('attack') > 0);
  assert.equal(far.memory.seen('attack'), 0);
  assert.equal(far.alert, false);
  assert.equal(new Memory().habit('attack', 'thrust'), 0);
});

test('a group surrounds the player', () => {
  const spread = Array.from({ length: 8 }, (_, i) => fight(still, [['aggressive', 'sword'], ['punisher', 'dagger'], ['circler', 'spear']], 30, i + 1, true).spread).reduce((a, b) => a + b) / 8;
  assert.ok(spread > 2.6, `covered ${spread.toFixed(2)} rad`);
});

test('mashing one attack stops working once an enemy has seen it', () => {
  let wins = 0;
  for (let i = 0; i < 20; i++) wins += fight(spammer, [['duelist', 'sword']], 60, i + 1).p.state === 'dead' ? 1 : 0;
  assert.ok(wins >= 15, `${wins}/20`);
});

test('walking backwards and hitting what comes into range is not a free win', () => {
  for (const kind of ['mutant', 'knight', 'wolf', 'direwolf'] as const) {
    let dealt = 0;
    let taken = 0;
    for (let s = 1; s <= 20; s++) {
      const r = kite(kind, s);
      dealt += r.dealt;
      taken += r.taken;
    }
    // Animals trade bite for hit, but they have far less to lose.
    assert.ok(taken > dealt * (kind === 'wolf' || kind === 'direwolf' ? 0.6 : 1), `${kind}: dealt ${dealt}, took ${taken}`);
  }
  // Zombies stay easy alone, but a few of them hurt.
  let taken = 0;
  for (let s = 1; s <= 20; s++) taken += kite('zombie', s, 'sword', 3).taken;
  assert.ok(taken > 50, `took ${taken}`);
});

/** Twelve people run after somebody under fire, or fight each other, until the ground is full of craters. */
function underFire(dodging: boolean, fighting: boolean, seed: number) {
  let n = seed;
  const rng = () => (n = (n * 16807) % 2147483647) / 2147483647;
  const w = new World();
  w.env = { clear: () => true, cast: () => 1, depth: () => 0, drift: () => ({ x: 0, y: 0 }), confine: () => {} } as never;
  const all = Array.from({ length: 12 }, (_, k) => w.add({ name: `f${k}`, team: fighting ? k % 2 : 0, x: (k % 4) * 45, y: Math.floor(k / 4) * 45, slots: [{ id: 'sword', ammo: 0 }], hp: 1e6 }));
  const brains = all.map((f) => new Brain(f, 'aggressive', rng));
  brains.forEach((b) => { b.alert = b.hasToken = true; });
  const lead = { x: 0, y: 0 };
  let shots: (Peril & { t: number })[] = [];
  let next = 1;
  let dead = 0;
  for (let t = 0; t < 60; t += 1 / 60) {
    lead.x += 150 / 60;
    if ((next -= 1 / 60) <= 0) {
      next = 0.9 + rng() * 1.3;
      const mid = fighting ? all.find((f) => f.state !== 'dead') ?? lead : lead;
      shots.push({ x: mid.x + (rng() - 0.5) * 500, y: mid.y + (rng() - 0.5) * 500, r: 85, left: 1.4, t: 0 });
    }
    for (const s of shots) { s.t += 1 / 60; s.left = Math.max(0, 1.4 - s.t); }
    shots = shots.filter((s) => s.t < 40);
    const intents = new Map<number, Intent>();
    all.forEach((f, k) => {
      if (f.state === 'dead') return;
      const foe = fighting ? all.filter((o) => o.team !== f.team && o.state !== 'dead').sort((a, b) => dist(a, f) - dist(b, f))[0] : null;
      const a = angleTo(f, lead);
      f.speed = 235;
      const i = foe ? brains[k].think(w, foe, [], 1 / 60) : { ...idleIntent(a), mx: dist(f, lead) > 100 ? Math.cos(a) : 0, my: dist(f, lead) > 100 ? Math.sin(a) : 0 };
      intents.set(f.id, dodging ? shun(w, f, i, shots.filter((s) => s.t > 0.25), 235) : i);
    });
    w.step(1 / 60, intents);
    for (const f of all) if (f.state !== 'dead' && shots.some((s) => s.left <= 0 && dist(s, f) < 81)) { w.slay(f, 'laser'); dead++; }
  }
  return dead;
}

test('people get out of the way of the ship, and around the craters it leaves', () => {
  for (const fighting of [false, true]) {
    let [without, dodged] = [0, 0];
    for (let s = 1; s <= 4; s++) {
      without += underFire(false, fighting, s * 77);
      dodged += underFire(true, fighting, s * 77);
    }
    // In a fight somebody still gets knocked into a crater now and then.
    assert.ok(without > 40 && dodged <= (fighting ? 14 : 3), `${fighting}: ${without} without, ${dodged} with`);
  }
});
