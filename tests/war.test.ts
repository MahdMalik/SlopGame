import test from 'node:test';
import assert from 'node:assert/strict';
import { fromFile, toFile } from '../src/data/transfer.ts';
import { completed, freshStory, newCharacter, newConfig } from '../src/data/types.ts';
import type { Save, Snapshot } from '../src/data/types.ts';
import { keepClear } from '../src/sim/ai.ts';
import { wake } from '../src/sim/enemies.ts';
import { FACTION_IDS, factionOf, teamOf } from '../src/sim/factions.ts';
import { emptyBag, freshVitals } from '../src/sim/survival.ts';
import { War, freshWar, readWar } from '../src/sim/war.ts';
import type { Ground } from '../src/sim/war.ts';
import { World, idleIntent } from '../src/sim/world.ts';
import type { Intent, SimEvent } from '../src/sim/world.ts';
import { defaultWorld } from '../src/world/biomes.ts';
import { ZoneEnv, indoorWay } from '../src/world/env.ts';
import { makeZone } from '../src/world/interiors.ts';
import { makeOverworld } from '../src/world/overworld.ts';
import { Rng } from '../src/world/rng.ts';
import { PART_IDS } from '../src/world/zone.ts';

const DT = 1 / 120;
const over = makeOverworld(2, { ...defaultWorld(), crossing: 20 });
const run = (w: World, secs: number, fn: (t: number) => [number, Partial<Intent>][] = () => []) => {
  const log: SimEvent[] = [];
  for (let i = 0; i < Math.round(secs / DT); i++) {
    const said = new Map(fn(i * DT));
    w.step(DT, new Map(w.fighters.map((f) => [f.id, { ...idleIntent(f.facing), ...said.get(f.id) }])));
    log.push(...w.events);
  }
  return log;
};
const once = (t: number, at = 0) => Math.abs(t - at) < DT / 2;
const duel = (gap = 50) => {
  const w = new World(3000, 3000);
  const a = w.add({ name: 'a', team: 1, x: 1000, y: 1000, slots: [{ id: 'dagger', ammo: 0 }] });
  const b = w.add({ name: 'b', team: 2, x: 1000 + gap, y: 1000, slots: [{ id: 'dagger', ammo: 0 }] });
  b.facing = Math.PI;
  return { w, a, b };
};

test('you can attack out of a dash', () => {
  const { w, a, b } = duel(170);
  const log = run(w, 0.6, (t) => [[a.id, { aim: 0, roll: once(t) ? 0 : null, attack: once(t, 0.12) ? 'thrust' : null }], [b.id, { aim: Math.PI }]]);
  assert.ok(log.some((e) => e.type === 'hit' && e.id === b.id));
});

test('hitting a guard again and again breaks it', () => {
  const { w, a, b } = duel();
  const log = run(w, 8, (t) => [[a.id, { aim: 0, mx: b.x - a.x > 48 ? 1 : 0, attack: t > 0.4 ? 'slash' : null }], [b.id, { aim: Math.PI, block: true }]]);
  assert.ok(log.some((e) => e.type === 'broken' && e.id === b.id));
});

test('grenades blow up, mines and traps spare whoever laid them', () => {
  const g = duel(260);
  g.w.place(g.a, 'grenade', 'over', null, g.b);
  assert.ok(run(g.w, 2).some((e) => e.type === 'boom'));
  assert.ok(g.b.hp < 60);
  for (const kind of ['mine', 'beartrap'] as const) {
    const d = duel(400);
    d.w.place(d.a, kind, 'over', 'p1');
    const own = run(d.w, 1.5);
    assert.ok(!own.some((e) => e.type === 'boom' || e.type === 'snap'), `${kind} spares its owner`);
    Object.assign(d.a, { x: 2000 });
    Object.assign(d.b, { x: 1000 });
    const log = run(d.w, 0.8);
    assert.ok(log.some((e) => e.type === (kind === 'mine' ? 'boom' : 'snap')), kind);
    assert.ok(d.b.hp < 100);
  }
});

test('a tentacle that grabs pulls you in and bites', () => {
  const w = new World(3000, 3000);
  const o = wake(w, { id: 'o', x: 1000, y: 1000, kind: 'octopus' }, () => 0.5).me;
  const p = w.add({ name: 'p', team: 1, x: 1150, y: 1000 });
  const log = run(w, 2, (t) => [[o.id, { aim: 0, attack: once(t) ? 'thrust' : null }]]);
  assert.ok(log.some((e) => e.type === 'grab') && log.some((e) => e.type === 'bite'));
  assert.ok(p.hp < 80, `${p.hp}`);
});

test('every side is its own team, and both wolves hate each other', () => {
  assert.equal(new Set(FACTION_IDS.map(teamOf)).size, FACTION_IDS.length);
  assert.equal(factionOf('zombie'), factionOf('mummy'));
  assert.notEqual(factionOf('wolf'), factionOf('direwolf'));
});

test('every base can be walked through from its door to its leader', () => {
  for (const c of over.camps) {
    const z = makeZone(2, over, c.id)!;
    assert.equal(z.camp, c.id);
    assert.ok(z.spawns.length >= 10 && z.spawns[0].chief, c.id);
    const env = new ZoneEnv(z);
    for (const s of z.spawns) assert.ok(env.standable(s.x, s.y), `${c.id} ${s.id}`);
    assert.ok(over.portals.some((p) => p.id === c.door), 'has a door outside');
    assert.ok(indoorWay(env, z.portals[0], z.spawns[0]).length > 1, `raiders find the hall of ${c.id}`);
  }
  assert.ok(over.plane);
  assert.deepEqual(over.parts.map((p) => p.part), [...PART_IDS]);
  for (const p of over.parts) if (p.zone !== 'over') assert.ok(makeZone(2, over, p.zone)!.loot.some((l) => l.id === `part.${p.part}`), p.part);
  assert.ok(over.study && makeZone(2, over, over.study)!.desk);
});

const ground = (seed: number): Ground => {
  const rng = new Rng(seed);
  return { route: (a, b) => ({ done: true, path: [a, b], run: () => 0 }), side: () => 'out', now: () => ({ day: 1, minutes: 600 }), real: () => false, inside: () => null, tell: () => {}, rng: () => rng.next() };
};

test('the war moves on its own, and survives being saved', () => {
  const war = new War(over, freshWar(over), ground(5));
  for (let day = 0; day < 7; day++) {
    for (let t = 0; t < 300; t += 0.25) war.tick(0.25);
    war.dawn();
  }
  assert.ok(war.state.news.length, 'something happened');
  assert.ok(war.state.holds.every((h) => h.men >= 0 && h.men <= 14));
  const back = readWar(JSON.parse(JSON.stringify(war.state)), over);
  assert.deepEqual(back.holds, war.state.holds);
  assert.deepEqual(back.bands.length, war.state.bands.length);
  assert.deepEqual(readWar({ holds: 'x', bands: [1, null, {}] }, over).holds, freshWar(over).holds);
});

test('nobody plans a trip to the grasslands in the first two days, and few do later', () => {
  const trips = (day: number) => {
    const war = new War(over, freshWar(over), { ...ground(3), now: () => ({ day, minutes: 600 }) });
    const seen = new Set<string>();
    for (let t = 0; t < 1500; t += 0.25) {
      war.tick(0.25);
      if (t % 300 === 0) war.dawn();
      for (const b of war.state.bands) if (over.hexes.at(b.to.x, b.to.y)?.biome === 'grass') seen.add(`${b.id}`);
    }
    return seen.size;
  };
  assert.equal(trips(1), 0);
  assert.ok(trips(5) > 0);
});

test('killing everybody in a base leaves it empty', () => {
  const war = new War(over, freshWar(over), ground(1));
  const h = war.state.holds[0];
  for (let i = h.men; i > 0; i--) war.lostFromBase(h.id, false);
  assert.ok(h.owner);
  war.lostFromBase(h.id, true);
  assert.equal(h.owner, null);
});

test('everything new survives a file, and older saves are filled in', () => {
  const config = newConfig();
  config.name = 'x';
  config.contestants = [{ ...newCharacter(), name: 'A' }, { ...newCharacter(), name: 'B' }];
  config.others[0].name = 'Host';
  const now: Snapshot = {
    day: 2, minutes: 600, zone: 'over', pickups: [], taken: [], killed: [], visited: [], vitals: freshVitals(),
    player: { x: 1, y: 2, hp: 50, slots: [{ id: 'fists', ammo: 0 }], slot: 0, infected: null, cures: 0, medkits: 0 },
    bag: { ...emptyBag(), gear: { grenade: 2, mine: 1, beartrap: 3 } },
    story: { ...freshStory(), studied: true, marked: { id: '3.1', kind: 'wolf', x: 5, y: 6 }, beacon: null, plane: { parts: ['fuel'], work: 0.5, state: 'broken', seen: true }, carrying: ['battery'],
      stuff: [{ item: 'grenade', x: 1, y: 1, zone: 'over' }, { item: 'cure', x: 1, y: 1, zone: 'base:3' }], laid: [{ kind: 'mine', x: 3, y: 4, zone: 'over', owner: 'p1' }] },
    war: freshWar(over),
  };
  const save: Save = { id: 'i', name: 's', config, playerId: config.contestants[0].id, seed: 1, seenIntro: true, now, dayStart: now, updatedAt: 0 };
  const back = fromFile('save', toFile('save', save)).now!;
  assert.deepEqual([back.bag, back.story, back.war], [now.bag, now.story, JSON.parse(JSON.stringify(now.war))]);
  const old = structuredClone(now) as unknown as { bag: { gear?: unknown }; story: Record<string, unknown> };
  delete old.bag.gear;
  for (const k of ['studied', 'marked', 'plane', 'stuff', 'laid', 'carrying', 'beacon', 'crowned']) delete old.story[k];
  const full = completed(old as unknown as Snapshot, new Set());
  assert.equal(full.bag.gear.mine, 0);
  assert.equal(full.story.plane.state, 'broken');
  assert.deepEqual(full.story.stuff, []);
});

test('raids walk from one base to another, and often past the player', () => {
  const passes = (watching: boolean) => {
    const camps = over.camps.slice(0, 2);
    const eye = { x: (camps[0].x + camps[1].x) / 2, y: (camps[0].y + camps[1].y) / 2 };
    const close = new Set<string>();
    for (const seed of [1, 2, 3]) {
      const war = new War(over, freshWar(over), { ...ground(seed), eye: () => (watching ? eye : null) });
      const was = new Map<number, { x: number; y: number }>();
      for (let t = 0; t < 900; t += 0.25) {
        war.tick(0.25);
        for (const b of war.state.bands) {
          const p = was.get(b.id);
          if (p) assert.ok(Math.hypot(b.x - p.x, b.y - p.y) < 60, 'on foot all the way');
          was.set(b.id, { x: b.x, y: b.y });
          if (b.job === 'raid' && Math.hypot(b.x - eye.x, b.y - eye.y) < 1200) close.add(`${seed}:${b.id}`);
        }
      }
    }
    return close.size;
  };
  assert.ok(passes(true) > passes(false), `${passes(true)} ${passes(false)}`);
});

test('explosives and traps do nothing to people their owner has no fight with', () => {
  for (const kind of ['grenade', 'mine', 'beartrap'] as const) for (const safe of [true, false]) {
    const d = duel(260);
    d.w.harmless = (owner, f) => owner === 'p1' && f === d.b && safe;
    d.w.place(d.a, kind, 'over', 'p1', d.b);
    run(d.w, 1.5);
    if (kind !== 'grenade') {
      d.w.fighters.splice(d.w.fighters.indexOf(d.a), 1); // whoever laid it is gone
      Object.assign(d.b, { x: 1000 });
      run(d.w, 0.8);
    } else run(d.w, 1);
    assert.equal(d.b.hp === 100 && d.b.state !== 'stun', safe, `${kind} ${safe}`);
  }
});

test('nobody walks into the grenade they threw themselves', () => {
  for (const [gap, roll] of [[190, false], [260, true], [400, false], [60, false]] as const) for (const clear of [true, false]) {
    const { w, a, b } = duel(gap);
    w.place(a, 'grenade', 'over', 'a', b);
    let boom = false;
    for (let t = 0; t < 1.6; t += DT) { // straight at the other one, who stays where they are
      const i = { ...idleIntent(0), mx: 1, roll: roll && once(t, 0.5) ? 0 : null };
      w.step(DT, new Map([[a.id, clear ? keepClear(w, a, i) : i]]));
      boom ||= w.events.some((e) => e.type === 'boom');
    }
    assert.ok(boom);
    if (clear) assert.equal(a.hp, 100, `${gap}`);
    else if (gap < 300) assert.ok(a.hp < 100, `${gap}: it would have hit them`);
    assert.ok(b.hp < 100);
  }
});
