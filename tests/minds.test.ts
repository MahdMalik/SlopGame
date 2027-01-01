import test from 'node:test';
import assert from 'node:assert/strict';
import { fromFile, toFile } from '../src/data/transfer.ts';
import { CLOCK, DAY_SECONDS, SPECTATOR, freshStory, newCharacter, newConfig } from '../src/data/types.ts';
import type { Config, Save } from '../src/data/types.ts';
import { admits, joins, unknown } from '../src/minds/party.ts';
import type { Goals, Judge, Person, View } from '../src/minds/party.ts';
import { SINCE, VERSION, filled, gaps, readStats } from '../src/minds/stats.ts';
import { instinct, natureOf, opener } from '../src/minds/instinct.ts';
import { applyReply, applySetup, codeOf, peril, readReply, readSetup, unset, waiting, writeLetter, writeSetup } from '../src/minds/letter.ts';
import { makeEnding, readEnding, readEpilogue } from '../src/minds/ending.ts';
import { askForAbyss, askForFlight, leapOf, plainAbyss, plainFlight, readLast } from '../src/minds/last.ts';
import { hauntFor, hauntTalk, HAUNTS } from '../src/minds/haunts.ts';
import { firesOf, gossip, welcome } from '../src/minds/visit.ts';
import { takeSides } from '../src/minds/split.ts';
import { decay, nudge, reins, readEvent, readSociety, readStep, readTalk, schedule, stranger, readBond } from '../src/minds/mind.ts';
import { busy } from '../src/minds/care.ts';
import type { Want } from '../src/minds/care.ts';
import { STEPS, TOWER, towerStep } from '../src/minds/quest.ts';
import { grievances, lengthOf, plainCamp, readCampReply, writeCamp } from '../src/minds/camp.ts';
import type { GameEvent, Mind, Step } from '../src/minds/mind.ts';
import { step } from '../src/minds/instinct.ts';
import { Society, TICK, beyond, freshSociety } from '../src/minds/society.ts';
import { tells } from '../src/minds/hearsay.ts';
import type { Host, PlayerView } from '../src/minds/society.ts';
import { isAt, placesOf, plotsFor, squeeze, stageAt } from '../src/minds/events.ts';
import { SCENES, fill, musings, pagesOf, sceneOf } from '../src/minds/scenes.ts';
import { World, idleIntent } from '../src/sim/world.ts';
import { Squad } from '../src/sim/ai.ts';
import { wake } from '../src/sim/enemies.ts';
import { dist } from '../src/sim/geometry.ts';
import type { Vec } from '../src/sim/geometry.ts';
import { dreamLines } from '../src/scenes/finale.ts';
import { defaultWorld } from '../src/world/biomes.ts';
import { siteOf } from '../src/world/bases.ts';
import { ZoneEnv } from '../src/world/env.ts';
import { Nav } from '../src/world/nav.ts';
import { holesAt, makeOverworld } from '../src/world/overworld.ts';
import { Hazards, noDangers } from '../src/sim/hazards.ts';
import { makeZone } from '../src/world/interiors.ts';
import { Rng } from '../src/world/rng.ts';
import { PART_IDS } from '../src/world/zone.ts';

const SEED = 2;
const over = makeOverworld(SEED, { ...defaultWorld(), crossing: 20 });

const cast = (n: number, describe: (i: number) => string = () => ''): Config => ({
  ...newConfig(), name: 'c', contestants: Array.from({ length: n }, (_, i) => ({ ...newCharacter(), id: `p${i + 1}`, name: `P${i + 1}`, description: describe(i) })),
});

/** A society with nobody watching: p1 is the player, far away unless moved. */
function village(n = 4, describe?: (i: number) => string, seed = 1) {
  const config = cast(n, describe);
  const env = new ZoneEnv(over);
  env.walled = true;
  const player: PlayerView = { id: 'p1', x: -90000, y: 0, zone: 'over', alive: true, hidden: false, weapon: 'fists' };
  const g = { day: 1, minutes: 480, story: freshStory(), taken: new Set<string>(), said: [] as string[], dead: [] as string[], talks: [] as Step[], steps: [] as string[][], dropped: [] as string[], summoned: [] as string[] };
  const rng = new Rng(seed);
  const state = freshSociety(config, 'p1', (id) => ({ x: over.start.x + Number(id.slice(1)) * 40 - 80, y: over.start.y }), [], null, SEED);
  const host: Host = {
    day: () => g.day, minutes: () => g.minutes, player: () => player, story: () => g.story, taken: () => g.taken,
    danger: (p) => holesAt(over, g.day, g.minutes).some((h) => dist(h, p) < h.r + 60), dying: () => false, refuge: (p) => p,
    fighter: () => null, threat: () => null, prey: () => [], stepIn: (id, other) => { g.steps.push([id, other]); return true; }, creature: () => null, lost: (id) => { g.dead.push(id); soc.killed(id, null, null, soc.mind(id)!, 'over', false); }, shout: (id, t) => g.said.push(`${id}: ${t}`), tell: () => {}, died: (id) => g.dead.push(id),
    approach: (_, s) => { g.talks.push(s); return true; },
    drop: (slots) => { g.dropped.push(...slots.filter((x) => x.id !== 'fists').map((x) => x.id)); }, lead: () => true, stock: (zone) => makeZone(SEED, over, zone)?.loot ?? [], summon: (id) => { g.summoned.push(id); },
    openGate: () => { g.story.gate = true; env.walled = false; soc.nav.reset(); },
  };
  const soc: Society = new Society(state, over, env, config, host, () => rng.next());
  const run = (secs: number) => {
    for (let t = 0; t < secs; t += TICK) {
      g.minutes += TICK;
      soc.tick();
      for (let k = 0; k < 15; k++) soc.think();
    }
  };
  const plan = (id: string, ...steps: Step[]) => Object.assign(soc.mind(id)!, { plan: steps, step: 0 });
  const quiet = () => soc.state.minds.forEach((m) => plan(m.id, step('investigate', { who: 'nobody', until: 1440 }), step('bunker', { until: 1440 })));
  return { config, soc, host, g, player, run, plan, quiet, env, m: (id: string) => soc.mind(id)! };
}

/** Gives somebody goals. Without any they only go by whether they like somebody and like to be alone. */
const wants = (m: Mind, goals: Partial<Goals>, more: Partial<Mind> = {}) => Object.assign(m, { goals: { survive: 'none', save: 'none', own: 'none', ...goals } }, more);
const seems = (v: Partial<View>): View => ({ ...unknown(), met: true, ...v });
const friends = (v: ReturnType<typeof village>, id: string, other: string) => Object.assign(v.m(id).bonds[other], { relation: 'friendly', trust: 80, attachment: 60 });

test('paths lead across the map, around walls and out of the white', () => {
  const env = new ZoneEnv(over);
  const nav = new Nav(env, over);
  const far = over.arrive.map((p, i) => ({ p, hex: over.hexes.hexes[i] })).filter((x) => x.hex.biome !== 'white');
  for (const { p, hex } of far) {
    const s = nav.search(over.start, p);
    while (!s.done) s.run(500);
    assert.ok(s.reached, `reaches ${hex.biome}`);
    let at: Vec = s.path[0];
    for (const q of s.path.slice(1)) {
      assert.ok(env.clear(at, q), `${hex.biome}: every stretch can be walked`);
      assert.notEqual(over.hexes.at(q.x, q.y)?.biome, 'white');
      at = q;
    }
  }
  if (over.sealed.size) {
    env.walled = true;
    nav.reset();
    const inside = nav.search(over.start, over.arrive[[...over.sealed][0]]);
    while (!inside.done) inside.run(500);
    assert.equal(inside.reached, false, 'the wall of light holds');
  }
});

test('relationships follow the bars', () => {
  const b = stranger();

  nudge(b, { trust: 25, attachment: 30 });
  assert.equal(b.relation, 'neutral', 'one good moment isn\'t enough');
  assert.ok(b.trust < 60);
  nudge(b, { trust: 30, attachment: 30 });
  assert.equal(b.relation, 'friendly');

  nudge(b, { guilt: 90 });
  assert.equal(b.relation, 'hostile');

  nudge(b, { guilt: -200, aggression: -200, trust: 20 });
  assert.equal(b.relation, 'neutral', 'it can be talked down');
  const loved = { ...stranger(), attachment: 90, relation: 'friendly' as const };
  nudge(loved, { guilt: 95 });
  assert.equal(loved.relation, 'friendly', 'some people forgive anything');
});

test('curiosity decides who looks into a body', () => {
  const found = (curiosity: number) => {
    let looked = 0;
    for (let i = 0; i < 40; i++) {
      const v = village(3, undefined, i + 1);
      v.quiet();
      v.m('p2').curiosity = curiosity;
      v.soc.killed('p3', 'p1', 'sword', { x: v.m('p2').x + 5000, y: v.m('p2').y });
      const body = v.soc.state.bodies[0];
      Object.assign(body, { x: v.m('p2').x + 100, y: v.m('p2').y });
      assert.ok(v.m('p2').bonds.p3, 'still thinks they are alive');
      v.run(12);
      assert.ok(v.m('p2').dead.includes('p3') && !v.m('p2').bonds.p3);
      if (body.examined.includes('p2')) {
        looked++;
        assert.deepEqual(v.m('p2').cases, [{ victim: 'p3', weapon: 'sword' }]);
      }
    }
    return looked;
  };
  assert.equal(found(0), 0);
  assert.equal(found(100), 40);
  const half = found(50);
  assert.ok(half > 8 && half < 32, `${half}`);
  const nature = (description: string) => natureOf({ ...newCharacter(), id: 'x', description }, 1).curiosity;
  assert.ok(nature('A nosy detective') > nature('') && nature('') > nature('Scared of everyone'));
});

test('blood, the murder weapon and being nearby all raise guilt', () => {
  const guilt = (set: (v: ReturnType<typeof village>) => void) => {
    const v = village(3);
    v.quiet();
    Object.assign(v.player, { x: v.m('p2').x + 120, y: v.m('p2').y });
    set(v);
    v.run(1);
    return v.m('p2').bonds.p1.guilt;
  };
  assert.equal(guilt(() => {}), 0);
  assert.equal(guilt((v) => v.soc.state.stains.push('p1')), 0, 'your own blood is no crime');
  assert.ok(guilt((v) => v.soc.state.stains.push('p3')) > 10);
  const armed = (v: ReturnType<typeof village>) => { v.m('p2').cases.push({ victim: 'p3', weapon: 'spear' }); };
  assert.ok(guilt((v) => { armed(v); v.player.weapon = 'spear'; }) > 30);
  assert.equal(guilt((v) => { armed(v); v.player.weapon = 'sword'; }), 0);
  assert.ok(guilt((v) => {
    v.run(1);
    v.soc.killed('p3', 'p1', 'fists', { x: 1e5, y: 0 });
    Object.assign(v.soc.state.bodies[0], { x: v.m('p2').x + 60, y: v.m('p2').y });
  }) >= 10, 'standing next to a body');
});

test('attacking somebody makes enemies, and their friends join in', () => {
  const v = village(5);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x + 40, y: v.m('p2').y });
  Object.assign(v.m('p3').bonds.p2, { relation: 'friendly', trust: 70, attachment: 40 });
  v.m('p4').bonds.p2.relation = 'neutral';
  v.soc.hurt('p2', 'p1', true, v.m('p2'));
  assert.equal(v.m('p2').bonds.p1.relation, 'hostile');
  assert.equal(v.m('p3').bonds.p1.relation, 'hostile', 'a friend helps');
  assert.equal(v.m('p4').bonds.p1.relation, 'neutral', 'a stranger only takes note');
  assert.ok(v.m('p4').bonds.p1.guilt > 0);
  // Fighting back isn't a crime.
  const w = village(4);
  w.quiet();
  w.soc.hurt('p1', 'p2', true, w.m('p2'));
  w.soc.hurt('p2', 'p1', true, w.m('p2'));
  assert.equal(w.m('p2').bonds.p1.relation, 'neutral');
  assert.equal(w.m('p3').bonds.p1.guilt, 0);
  assert.ok(w.m('p3').bonds.p2.guilt > 0);
});

test('companions leave when they see you kill, and witnesses remember who did it', () => {
  const v = village(4);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y, weapon: 'sword' });
  Object.assign(v.m('p2').bonds.p1, { trust: 80, attachment: 40, relation: 'friendly' });
  v.m('p3').bonds.p1.relation = 'hostile';
  wants(v.m('p2'), {});
  assert.equal(v.soc.tag('p3', 'follows').yes, false);
  Object.assign(v.m('p3').bonds.p1, stranger());
  assert.equal(v.soc.tag('p2', 'follows').yes, true);
  assert.equal(v.m('p2').bonds.p1.relation, 'friendly');
  v.soc.killed('p3', 'p1', 'sword', { x: v.m('p2').x + 50, y: v.m('p2').y });
  assert.equal(v.m('p2').withPlayer, null);
  assert.ok(v.g.said.some((s) => s.startsWith('p2: You killed them')));
  assert.ok(v.m('p2').bonds.p1.guilt >= 70);
  assert.deepEqual(v.m('p2').cases, [{ victim: 'p3', weapon: 'sword' }]);
  assert.match(v.m('p2').today.map((n) => n.text).join(' '), /Saw P1 kill P3/);
});

test('plans are carried out: supplies, exploring, bunkers and approaches', () => {
  const v = village(4);
  v.quiet();
  v.plan('p2', step('gather', { what: 'weapon', count: 1 }), step('gather', { what: 'food', count: 1 }), step('gather', { what: 'water' }), step('bunker', { until: 1430 }));
  v.m('p2').water = 20;
  v.plan('p3', step('approach', { who: 'p4', about: 'ally', outcome: 'accept', line: 'Join me.', reply: 'Fine.' }));
  let water = 0;
  for (let i = 0; i < 90; i++) {
    v.run(10);
    water = Math.max(water, v.m('p2').water);
  }
  assert.notEqual(v.m('p2').slots[0].id === 'fists' && !v.m('p2').slots[1], true, 'found a weapon');
  assert.ok(v.g.taken.size >= 2);
  assert.ok(water > 90, 'drank');
  assert.ok(v.m('p2').inside, 'went indoors');
  assert.ok(v.g.said.includes('p3: Join me.') && v.g.said.includes('p4: Fine.'));
  assert.equal(v.m('p4').party, 'p3');
  assert.ok(dist(v.m('p3'), v.m('p4')) < 700, 'and stayed together');
});

test('hunting ends in a fight, and approaching you starts a talk', () => {
  const v = village(4);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x + 700, y: v.m('p2').y });
  v.plan('p2', step('approach', { who: 'p1', about: 'murder' }));
  v.run(20);
  assert.equal(v.g.talks[0]?.about, 'murder');
  let deaths = 0;
  for (let i = 0; i < 20; i++) {
    const w = village(4, undefined, i + 1);
    w.quiet();
    w.m('p2').hero = 0; // nobody gets in the way
    w.m('p3').slots[0] = { id: 'sword', ammo: 0 };
    w.plan('p3', step('hunt', { who: 'p4', why: 'game' }));
    w.run(60);
    deaths += w.g.dead.length;
    if (!w.g.dead.length) assert.equal(w.m('p4').bonds.p3.relation, 'hostile');
  }
  assert.ok(deaths > 0 && deaths < 18, `${deaths} of 20 hunts ended in a death`);
});

test('opening downtown on their own', () => {
  if (!over.switchAt || !over.sealed.size) return;
  const v = village(3);
  v.quiet();
  v.plan('p2', step('progress'));
  v.run(400);
  assert.equal(v.g.story.gate, true);
});

test('whole days pass with twenty people, without a massacre and without anyone getting stuck', () => {
  const v = village(20, (i) => ['Loud and brave fighter', 'Scared of everyone', 'A nosy detective', 'Cold loner'][i % 4]);
  const began = performance.now();
  let worst = 0;
  for (let day = 1; day <= 7; day++) {
    for (let t = 0; t < DAY_SECONDS; t += TICK) {
      v.g.minutes += TICK * CLOCK;
      const a = performance.now();
      v.soc.tick();
      worst = Math.max(worst, performance.now() - a);
      for (let k = 0; k < 15; k++) v.soc.think();
      for (const m of v.soc.state.minds) assert.ok(Number.isFinite(m.x + m.y + m.hp) && (m.mad === 'run' || over.hexes.locate(m.x, m.y).out < 5), `${m.id} is on the map`);
    }
    v.g.day++;
    v.g.minutes = 480;
    v.soc.dawn(SEED);
    if (day === 2) assert.ok(v.soc.state.minds.length >= 12, `${v.soc.state.minds.length} left after two days`);
  }
  const left = v.soc.state.minds.length;
  console.log(`7 days: ${left} of 19 left, ${v.g.taken.size} things taken, ${Math.round(performance.now() - began)} ms, slowest tick ${worst.toFixed(1)} ms`);
  assert.ok(left < 13, `${left} left`);
  assert.ok(v.soc.state.minds.filter((m) => dist(m, over.start) > 800).length >= left / 2, 'they spread out');
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), v.config.contestants.map((c) => c.id), 'p1'), JSON.parse(JSON.stringify(v.soc.state)), 'saves keep everything');
});

test('about four of nineteen are left after a week, give or take', () => {
  const left = [11, 12, 13, 14, 15, 16].map((seed) => {
    const v = village(20, (i) => ['Loud and brave fighter', 'Scared of everyone', 'A nosy detective', 'Cold loner'][i % 4], seed);
    for (let d = 1; d <= 7; d++) {
      for (let t = 0; t < DAY_SECONDS; t += TICK) {
        v.g.minutes += TICK * CLOCK;
        v.soc.tick();
        for (let k = 0; k < 15; k++) v.soc.think();
      }
      v.g.day++;
      v.soc.regrow();
      v.g.minutes = 480;
      v.soc.dawn(SEED);
    }
    return v.soc.state.minds.length;
  });
  const mean = left.reduce((a, b) => a + b) / left.length;
  assert.ok(mean > 2.5 && mean < 6.5, left.join(' '));
});

/** Drives p2 mad in a certain way, with p1 out of the picture. */
function crazed(how: Mind['breaks'], n = 4, seed = 1) {
  const v = village(n, undefined, seed);
  v.quiet();
  Object.assign(v.m('p2'), { breaks: how, mind: 0 });
  v.run(TICK);
  assert.equal(v.m('p2').mad, how);
  return v;
}

test('somebody on a rampage attacks friends, and nobody takes their side', () => {
  const v = village(5);
  v.quiet();
  const [a, b] = [v.m('p2'), v.m('p3')];
  Object.assign(a, { breaks: 'rampage', mind: 0 });
  Object.assign(b.bonds.p2, { relation: 'friendly', attachment: 80, trust: 90 });
  Object.assign(a.bonds.p3, { relation: 'friendly', attachment: 80, trust: 90 });
  Object.assign(v.m('p4'), { hero: 100, party: 'p2' });
  v.soc.nerve = () => 90;
  v.run(3);
  assert.ok(v.soc.run(a).foe, 'goes for somebody');
  assert.equal(v.soc.mood(a).at, 'mad');
  assert.equal(v.m('p4').party, null);
  assert.equal(v.soc.run(v.m('p4')).foe, 'p2', 'the hero stops them instead of talking');
  assert.equal(v.soc.run(v.m('p4')).peace, null);
  assert.ok(b.bonds.p2.relation !== 'friendly');
  assert.equal(v.soc.spares('p2', 'p3'), false);
  assert.equal(v.soc.spares('p1', 'p2'), false, 'you can always defend yourself');
  v.soc.killed('p2', 'p4', 'sword', a);
  assert.ok(v.m('p5').bonds.p4.guilt < 20, 'killing them is no crime');
  assert.doesNotMatch(v.g.said.join(' '), /p2: /, 'and they never say a word');
});

test('when your mind goes, the same things happen to you', () => {
  const v = village(4);
  v.quiet();
  Object.assign(v.player, { x: over.start.x, y: over.start.y });
  const friend = v.m('p2');
  Object.assign(friend.bonds.p1, { relation: 'friendly', trust: 90 });
  friend.withPlayer = 'follows';
  assert.equal(v.soc.spares('p1', 'p2'), true);
  v.soc.possess('rampage');
  assert.equal(friend.withPlayer, null);
  assert.equal(v.soc.spares('p1', 'p2'), false, 'allies are no longer safe from you');
  v.run(2);
  assert.ok(v.soc.run(v.soc.self!).foe, 'you go for somebody');
  assert.notEqual(friend.bonds.p1.relation, 'friendly');
  Object.assign(v.m('p3'), { hero: 100 });
  v.soc.nerve = () => 95;
  v.soc.hurt('p2', 'p1', true, v.player);
  assert.equal(v.soc.run(friend).foe, 'p1');
  v.soc.killed('p1', 'p2', 'sword', v.player);
  assert.ok(v.m('p4').bonds.p2.guilt < 20, 'stopping you is no crime');

  const w = village(4);
  w.quiet();
  Object.assign(w.player, { x: over.start.x, y: over.start.y });
  w.soc.possess('run');
  w.run(2);
  const r = w.soc.run(w.soc.self!);
  assert.equal(r.foe, null);
  assert.ok(r.path.length > 0 && over.hexes.locate(r.spot!.x, r.spot!.y).out > -260, 'you head for the edge');
  Object.assign(w.player, r.spot!);
  w.run(TICK);
  const end = r.path[r.path.length - 1];
  assert.ok(over.hexes.locate(end.x, end.y).out > 4200, 'and keep going');
});

test('some run off the map and are never seen again', () => {
  const v = crazed('run');
  assert.equal(v.soc.mood(v.m('p2')).at, 'mad');
  v.run(260);
  assert.ok(v.g.dead.includes('p2'));
  assert.equal(v.soc.mind('p2'), undefined);
  assert.ok(v.m('p3').bonds.p2, 'the others don\'t know what became of them');
});

test('some take their own life, alone, and others may look for a killer', () => {
  let [fooled, right] = [0, 0];
  for (let seed = 1; seed <= 30; seed++) {
    const v = crazed('end', 4, seed);
    assert.ok(v.soc.mind('p2'), 'not in front of the others');
    v.m('p2').slots = [{ id: 'dagger', ammo: 0 }];
    v.run(100);
    const body = v.soc.state.bodies[0];
    assert.deepEqual([v.g.dead, body.own, body.by], [['p2'], true, null]);
    v.m('p3').curiosity = 50;
    if (!body.found.includes('p3')) body.found.push('p3');
    v.soc.examine(v.m('p3'), body);
    if (body.misled.includes('p3')) {
      fooled++;
      assert.deepEqual(v.m('p3').cases, [{ victim: 'p2', weapon: 'dagger' }]);
      assert.match(writeLetter(v.soc.state, v.config, 'p1', 1), /believe somebody murdered them with a dagger/);
    } else right++;
    assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4'])!.bodies, JSON.parse(JSON.stringify(v.soc.state.bodies)));
  }
  assert.ok(fooled > 5 && right > 5, `${fooled} ${right}`);
});

test('Claude decides how people break and leaves the insane alone', () => {
  const v = crazed('rampage');
  const prompt = writeLetter(v.soc.state, v.config, 'p1', 1);
  assert.match(prompt, /lost their minds[^\n]*c2 \(attacks everyone\)/);
  assert.match(prompt, /exactly these characters: c3, c4\./);
  const r = readReply(JSON.stringify({ day: 1, characters: { c2: day({}), c3: day({ breaks: 'end' }), c4: day({ breaks: 'dance' }) } }), v.soc.state, v.config, 1, 'p1');
  const before = v.m('p4').breaks;
  applyReply(v.soc.state, r, 1);
  assert.deepEqual([v.m('p3').breaks, v.m('p4').breaks, r.days.p2], ['end', before, undefined]);
  assert.equal(waiting(v.soc.state, 1).length, 0);
});

test('notes lie where people can walk, and Claude writes them once', () => {
  const v = village(4);
  v.soc.settleNotes(SEED);
  const { state } = v.soc;
  assert.equal(state.notes.length, 10);
  const places = placesOf(over, false);
  const prompt = writeSetup(state, v.config, 'p1', undefined, places);
  assert.match(prompt, /4 to 6 notes/);
  state.notes[0].read = true;
  const kept = state.notes[0].title;
  const notes = [...Array.from({ length: 17 }, (_, i) => ({ title: `N${i}`, text: 'Dear you,\n\nIt rained.', place: places[i % places.length] })), { title: 'x' }];
  const r = readReply(JSON.stringify({ day: 1, notes, characters: { c2: day({}) } }), state, v.config, 1, 'p1');
  assert.equal(r.notes.length, 17);
  applyReply(state, r, 1);
  v.soc.settleNotes(SEED);
  assert.equal(state.notes.length, 18);
  assert.equal(state.notes[0].title, kept, 'what you have read stays');
  for (const n of state.notes) {
    assert.ok(v.env.standable(n.x!, n.y!) && over.hexes.at(n.x!, n.y!)?.biome !== 'white');
    if (n.place) assert.ok(isAt(over, n.place, { x: n.x!, y: n.y! }) || over.hexes.at(n.x!, n.y!)?.biome === n.place, `${n.title} is at ${n.place}`);
  }
  assert.doesNotMatch(writeSetup(state, v.config, 'p1', undefined, places), /4 to 6 notes/);
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(state)), ['p1', 'p2', 'p3', 'p4'])!.notes, state.notes);
});

test('events are asked for every day without repeating old ones, and notes only in the setup', () => {
  const v = village(4);
  const { state } = v.soc;
  const places = placesOf(over, false);
  const letter = (d: number) => writeLetter(state, v.config, 'p1', d, undefined, places);
  const event = (title: string) => ({ title, memory: `${title} happened.`, place: 'grass', cast: ['c2', 'c3'], scene: { start: { lines: [['c2', 'Hello.']] } } });
  const answer = (d: number, title: string) => applyReply(state, readReply(JSON.stringify({
    day: d, events: [event(title)], notes: [{ title: 'N', text: 'It rained.', place: 'grass' }], characters: { c2: day({}), c3: day({}) },
  }), state, v.config, d, 'p1'), d);
  assert.match(letter(1), /exactly 2 events/);
  assert.doesNotMatch(letter(1), /already wrote/);
  answer(1, 'The lost shoe');
  assert.doesNotMatch(letter(1), /exactly 2 events/, 'a second prompt on the same day does not need them');
  for (const d of [2, 3]) {
    assert.match(letter(d), /exactly 2 events/);
    assert.match(letter(d), /already wrote[^]*Day 1, The lost shoe: The lost shoe happened\./);
    assert.doesNotMatch(letter(d), /4 to 6 notes/);
    assert.match(letter(d), /NOTES THE CONTESTANTS LEAVE BEHIND/);
    answer(d, `Story ${d}`);
    assert.deepEqual(state.events.map((e) => e.title), [`Story ${d}`], 'yesterday is gone');
  }
  assert.equal(state.notes.length, 1);
  assert.equal(readSociety(JSON.parse(JSON.stringify(state)), ['p1', 'p2', 'p3', 'p4'])!.told.length, 3);
});

test('a game that is only watched has no player in it', () => {
  const config = cast(4);
  const state = freshSociety(config, SPECTATOR, () => over.start, [], null, SEED);
  assert.equal(state.minds.length, 4);
  const prompt = writeLetter(state, config, null, 1, undefined, placesOf(over, false));
  assert.match(prompt, /NOBODY PLAYS/);
  assert.match(prompt, /4 contestants are alive/);
  assert.doesNotMatch(prompt, /THE PLAYER, played|4 or 5 events|"talk":\{/);
  const setup = writeSetup(state, config, null, undefined, placesOf(over, false));
  assert.doesNotMatch(setup, /4 to 6 notes|you_attacked|scared_off|THE PLAYER, played/);
  assert.match(setup, /"attacking"/);
  const r = readReply(JSON.stringify({ day: 1, characters: { c1: { plan: [{ do: 'bunker' }] } } }), state, config, 1, null);
  assert.deepEqual(r.problems, []);
  const save: Save = { id: 'i', name: 's', config: { ...config, others: config.others.map((o) => ({ ...o, name: 'Host' })) }, playerId: SPECTATOR, seed: 1, seenIntro: true, now: null, dayStart: null, updatedAt: 0 };
  assert.equal(fromFile('save', toFile('save', save)).playerId, SPECTATOR);
});

// ---------- the letter ----------

const day = (more: Record<string, unknown> = {}) => ({
  curiosity: 80, bonds: { c1: ['friendly', 30, 70, 5, 5], c9: ['ally', 1, 1, 1, 1] },
  plan: [{ do: 'gather', what: 'weapon', until: '11:30' }, { do: 'approach', who: 'c1', about: 'pester', talk: { start: { says: 'Hey.', options: [{ say: 'Hi.', to: null }] } } }],
  talk: { start: { says: 'Yes?', options: [{ say: 'Nothing.', to: 'end', effect: { trust: 500 } }] }, end: { says: 'Bye.', options: [] } }, lines: { threat: 'Die!' }, ...more,
});

test('the prompt holds what each contestant knows, and nothing they do not', () => {
  const v = village(4, (i) => `Trait number ${i + 1}`);
  v.quiet();
  v.soc.killed('p4', 'p3', 'spear', { x: 1e5, y: 1e5 });
  const text = writeLetter(v.soc.state, v.config, 'p1', 1);
  assert.match(text, /c1 P1 \(THE PLAYER/);
  assert.match(text, /Trait number 2/);
  assert.doesNotMatch(text, /"curiosity"|"breaks"|"lines"|"you_attacked"/, 'what never changes is only asked for once');
  assert.match(text, /FILE named day-1\.json/);
  const p2 = text.slice(text.indexOf('## c2'), text.indexOf('## c3'));
  assert.doesNotMatch(p2, /dead|killed/i, 'p2 has not heard');
  assert.match(text.slice(text.indexOf('## c3')), /Knows these are dead: c4 P4/);
  const many = village(20);
  assert.match(writeLetter(many.soc.state, many.config, 'p1', 1), /exactly these characters: c2, .*c20\./, 'everybody goes in one prompt');
});

test('a reply is read, checked and applied', () => {
  const v = village(4);
  const text = `Sure!\n\`\`\`json\n${JSON.stringify({ day: 1, characters: { c2: day(), c3: day({ curiosity: 5, plan: [{ do: 'dance' }, { do: 'hunt', who: 'c3' }, { do: 'hunt' }, { do: 'bunker' }] }) } }).replace('"bunker"}]', '"bunker"},]')}\n\`\`\``;
  const r = readReply(text, v.soc.state, v.config, 1);
  assert.ok(r.problems.some((p) => /dance/.test(p)) && r.problems.some((p) => /who/.test(p)));
  applyReply(v.soc.state, r, 1);
  const m = v.m('p2');
  assert.deepEqual([m.curiosity, m.asked, m.planned, m.bonds.p1.relation, m.bonds.p1.trust], [80, true, 1, 'friendly', 70]);
  assert.equal(m.plan[0].until, 690);
  assert.equal(m.plan[1].talk?.start.says, 'Hey.');
  assert.equal(m.talk.start.options[0].effect.trust, 30, 'effects have a limit');
  assert.equal(m.lines.threat, 'Die!');
  assert.deepEqual(v.m('p3').plan.map((s) => s.do), ['bunker'], 'nobody hunts themselves');
  assert.deepEqual(waiting(v.soc.state, 1).map((x) => x.id), ['p4']);
  // Curiosity belongs to the character, so later days can't change it.
  applyReply(v.soc.state, readReply(JSON.stringify({ day: 2, characters: { c2: day({ curiosity: 1 }) } }), v.soc.state, v.config, 2), 2);
  assert.equal(v.m('p2').curiosity, 80);
  instinct(v.m('p2'), v.config.contestants[1], SEED, 3, 'p1', []);
  assert.equal(v.m('p2').curiosity, 80);
});

test('a full cast fits in one reply, and a reply that is cut off still counts for whoever was finished', () => {
  const v = village(20);
  const text = JSON.stringify({ day: 1, characters: Object.fromEntries(v.soc.state.minds.map((_, i) => [`c${i + 2}`, day()])) });
  assert.equal(Object.keys(readReply(text, v.soc.state, v.config, 1).days).length, 19);
  for (const at of [0.3, 0.5, 0.77]) {
    const w = village(20);
    const part = text.slice(0, Math.floor(text.length * at));
    const whole = (part.match(/"c\d+":\{"/g) ?? []).length;
    const r = readReply(part, w.soc.state, w.config, 1);
    const n = Object.keys(r.days).length;
    assert.ok(n > 0 && n < 19 && n <= whole, `${n} used`);
    assert.match(r.problems[0], /cut off/);
    applyReply(w.soc.state, r, 1);
    const left = waiting(w.soc.state, 1);
    assert.equal(left.length, 19 - n);
    assert.ok(writeLetter(w.soc.state, w.config, 'p1', 1).includes(`exactly these characters: ${left.map((m) => m.id.replace('p', 'c')).join(', ')}.`));
  }
});

test('nobody in your group is hit by accident, but it doesn\'t protect anybody', () => {
  const v = village(4);
  v.quiet();
  assert.equal(v.soc.spares('p1', 'p2'), true, 'a stray swing never hurts a stranger');
  v.soc.attack(v.m('p3'));
  assert.equal(v.soc.mood(v.m('p3')).at, 'you_attacked');
  v.soc.join(v.m('p2'), 'follows');
  assert.equal(v.soc.spares('p1', 'p2'), true);
  assert.equal(v.soc.spares('p2', 'p1'), true);
  // The real thing: a swing, a shot and an arrow.
  for (const [id, weapon] of [['p2', 'sword'], ['p2', 'pistol'], ['p2', 'bow'], ['p3', 'sword'], ['p3', 'pistol'], ['p3', 'bow']] as const) {
    const w = new World(2000, 2000);
    const me = w.add({ name: 'p1', team: 0, x: 500, y: 500, slots: [{ id: 'fists', ammo: 0 }] });
    const them = w.add({ name: id, team: 5, x: 560, y: 500, slots: [{ id: 'fists', ammo: 0 }] });
    w.spares = (a, b) => v.soc.spares(a.name, b.name);
    w.give(me, weapon);
    for (let i = 0; i < 360; i++) w.step(1 / 120, new Map([[me.id, { mx: 0, my: 0, aim: 0, attack: i % 60 === 0 ? 'thrust' as const : null, hold: weapon === 'bow' && i % 200 < 150, block: false, roll: null }]]));
    assert.equal(them.hp < 100, id === 'p3', `${weapon} on ${id}`);
  }
  v.soc.breakOff(v.m('p2'));
  assert.notEqual(v.m('p2').bonds.p1.relation, 'friendly');
  assert.equal(v.soc.spares('p1', 'p2'), true, 'still no enemy');
  v.soc.join(v.m('p2'), 'follows');
  v.soc.provoke(v.m('p2'), 'p1');
  assert.equal(v.soc.spares('p1', 'p2'), false, 'you can defend yourself');
});

test('you can only hurt somebody you attack, or who fights your side', () => {
  const v = village(5);
  v.quiet();
  const hit = (id: string) => !v.soc.spares('p1', id);
  v.soc.run(v.m('p2')).foe = 'p3';
  v.soc.run(v.m('p3')).foe = 'p2';
  assert.deepEqual(['p2', 'p3', 'p4'].map(hit), [false, false, false], 'not your fight');
  assert.equal(v.soc.side(v.m('p3'), 'p2'), true);
  assert.deepEqual(['p2', 'p3', 'p4'].map(hit), [true, false, false], 'you took a side');
  v.soc.run(v.m('p4')).foe = 'p3';
  assert.equal(hit('p4'), false, 'having helped somebody once doesn\'t make their fights yours');
  v.soc.join(v.m('p2'), 'follows');
  assert.equal(hit('p4'), v.soc.run(v.m('p4')).foe === 'p2', 'only those who go for your group');
  v.soc.run(v.m('p5')).foe = 'p1';
  assert.equal(hit('p5'), true, 'they go for you');
  const w = village(3);
  w.quiet();
  Object.assign(w.m('p2').bonds.p1, { relation: 'friendly', trust: 80, attachment: 60 });
  w.soc.attack(w.m('p2'));
  assert.equal(w.soc.spares('p1', 'p2'), false);
  assert.equal(w.m('p2').bonds.p1.relation, 'hostile');
  assert.deepEqual(w.soc.state.log.map((e) => e.kind), ['betrayal']);
  assert.match(w.g.said.join(), /trusted you/);
  w.soc.hurt('p2', 'p1', true, w.m('p2'));
  assert.equal(w.soc.state.log.length, 1, 'the first hit is not news anymore');
  delete w.m('p3').bonds.p1;
  w.soc.attack(w.m('p3'));
  assert.equal(w.soc.spares('p1', 'p3'), false);
});

test('the clever wait for the right moment, and fools do not', () => {
  // p2 wants p3 dead, while p4 and p5 stand around.
  const hunt = (iq: number, crowd: number, secs: number) => {
    const v = village(5);
    v.quiet();
    const { x, y } = v.m('p3');
    ['p4', 'p5'].forEach((id, i) => Object.assign(v.m(id), { x: x + (i < crowd ? 30 : 9000), y, hero: 0 }));
    Object.assign(v.m('p2'), { iq, slots: [{ id: 'sword', ammo: 0 }] });
    v.plan('p2', step('hunt', { who: 'p3', why: 'game' }));
    v.soc.state.minds.forEach((m) => { if (m.id !== 'p2') m.plan = [step('investigate', { who: 'nobody', until: 1440 })]; });
    let began = false;
    for (let t = 0; t < secs && !began; t += TICK) {
      v.run(TICK);
      Object.assign(v.m('p3'), { x, y });
      ['p4', 'p5'].slice(0, crowd).forEach((id) => Object.assign(v.m(id), { x: x + 30, y }));
      began = v.soc.run(v.m('p2')).foe === 'p3';
    }
    return { v, began };
  };
  assert.equal(hunt(60, 2, 5).began, true, 'a fool attacks in front of everybody');
  assert.equal(hunt(100, 1, 5).began, true, 'one witness is fine');
  const waits = hunt(100, 2, 5);
  assert.equal(waits.began, false);
  assert.match(waits.v.soc.status(waits.v.m('p2')), /waiting for the right moment/);
  assert.notEqual(waits.v.m('p2').bonds.p3.relation, 'hostile', 'and gives nothing away');
  assert.equal(hunt(100, 2, 90).began, true, 'until they run out of patience');
  assert.equal(hunt(140, 1, 150).began, false, 'the clever never do');
  assert.equal(hunt(140, 0, 5).began, true, 'nobody is looking');
  const v = village(5);
  v.quiet();
  v.m('p2').iq = 150;
  v.soc.run(v.m('p3')).foe = 'p2';
  assert.equal(v.soc.dares(v.m('p2'), 'p3'), true, 'fighting back never waits');
});

test('the clever see through lies', () => {
  const lies = { start: { says: '?', options: [{ say: 'It was not me.', to: 'ok', effect: { trust: 10 }, act: null, found: 'no', claim: 'innocent' as const }] } };
  const caught = (iq: number, guilty = true) => {
    let n = 0;
    for (let i = 0; i < 60; i++) {
      const v = village(3, undefined, i + 1);
      v.m('p2').iq = iq;
      if (guilty) v.soc.killed('p3', 'p1', 'sword', { x: 0, y: 0 });
      const before = v.m('p2').bonds.p1.trust;
      const yes = v.soc.answer(v.m('p2'), 'start', 0, lies);
      if (yes) n++;
      assert.equal(v.m('p2').bonds.p1.trust < before, yes);
      assert.equal(v.soc.state.log.some((e) => e.kind === 'lie'), guilty);
    }
    return n;
  };
  assert.equal(caught(180, false), 0, 'the truth is never a lie');
  const [dim, sharp] = [caught(65), caught(145)];
  assert.ok(dim < 15 && sharp > 25 && sharp < 60, `${dim} and ${sharp}`);
});

test('IQ is asked for once, in the setup or on a later morning', () => {
  const v = village(3);
  const { state } = v.soc;
  assert.match(writeSetup(state, v.config, 'p1'), /"iq":100/);
  assert.match(writeLetter(state, v.config, 'p1', 1), /Only needed for c2, c3\./);
  applySetup(state, readSetup(JSON.stringify({ setup: true, characters: { c2: { iq: 141, lines: { cover: 'Mine!' } } } }), state, v.config));
  assert.deepEqual([v.m('p2').iq, v.m('p2').rated, v.m('p2').lines.cover, v.m('p3').rated], [141, true, 'Mine!', false]);
  assert.match(writeLetter(state, v.config, 'p1', 1), /Only needed for c3\./);
  applyReply(state, readReply(JSON.stringify({ day: 1, characters: { c2: day({ iq: 60 }), c3: day({ iq: 900 }) } }), state, v.config, 1), 1);
  assert.deepEqual([v.m('p2').iq, v.m('p3').iq], [141, 180]);
  assert.doesNotMatch(writeLetter(state, v.config, 'p1', 2), /"iq"/);
  const clever = (description: string) => natureOf({ ...newCharacter(), id: 'x', description }, 1).iq;
  assert.ok(clever('a genius detective') > clever('a baker') && clever('a baker') > clever('dumb as a rock'));
});

test('how you leave somebody matters', () => {
  const leave = (harsh: boolean) => {
    const v = village(3);
    v.quiet();
    const m = v.m('p2');
    Object.assign(m.bonds.p1, { relation: 'friendly', trust: 70, attachment: 50, aggression: 10 });
    m.withPlayer = 'follows';
    v.soc.breakOff(m, harsh);
    assert.equal(m.withPlayer, null);
    return m;
  };
  const [kind, cruel] = [leave(false), leave(true)];
  assert.equal(kind.bonds.p1.relation, 'friendly');
  assert.equal(cruel.bonds.p1.relation, 'neutral');
  assert.ok(cruel.bonds.p1.trust < kind.bonds.p1.trust - 20 && cruel.bonds.p1.aggression > kind.bonds.p1.aggression);
  assert.match(cruel.today.map((n) => n.text).join(), /done with them/);
});

test('people talk differently in a fight, and can be stopped or joined', () => {
  const v = village(5);
  v.quiet();
  assert.deepEqual(v.soc.mood(v.m('p2')), { at: 'start', other: null });
  v.m('p2').bonds.p3.relation = 'hostile';
  v.soc.hurt('p3', 'p2', true, v.m('p3'));
  v.soc.hurt('p2', 'p3', true, v.m('p2'));
  v.run(0.25);
  assert.deepEqual(v.soc.mood(v.m('p2')), { at: 'attacking', other: 'p3' });
  assert.deepEqual(v.soc.mood(v.m('p3')), { at: 'attacked', other: 'p2' });
  assert.equal(v.soc.mood(v.m('p4')).at, 'start');
  Object.assign(v.m('p2').bonds.p1, { trust: 90, attachment: 60, relation: 'friendly' });
  const before = v.m('p3').bonds.p1.trust;
  assert.equal(v.soc.standDown(v.m('p2'), 'p3'), true, 'a close friend listens');
  assert.ok(v.m('p3').bonds.p1.trust > before, 'and the other one is grateful');
  v.run(30);
  assert.deepEqual([v.soc.mood(v.m('p2')).at, v.soc.mood(v.m('p3')).at], ['start', 'start'], 'it stays quiet');
  assert.equal(v.m('p2').bonds.p3.relation, 'neutral');

  // Somebody who can't stand you doesn't listen, however often you ask.
  const w = village(4);
  w.quiet();
  w.soc.hurt('p3', 'p2', true, w.m('p3'));
  w.soc.provoke(w.m('p2'), 'p3');
  Object.assign(w.m('p2').bonds.p1, { trust: 0, guilt: 80 });
  for (let i = 0; i < 20; i++) assert.equal(w.soc.standDown(w.m('p2'), 'p3'), false);
  // Taking the side of the one being attacked.
  Object.assign(w.player, { x: w.m('p3').x + 50, y: w.m('p3').y, weapon: 'sword' });
  assert.equal(w.soc.side(w.m('p3'), 'p2'), true);
  assert.equal(w.m('p3').bonds.p1.relation, 'friendly');
  assert.equal(w.m('p2').bonds.p1.relation, 'hostile');
  w.soc.hurt('p2', 'p1', true, w.m('p2'));
  assert.equal(w.m('p3').bonds.p1.guilt, 0, 'helping is no crime');
  assert.equal(w.m('p4').bonds.p1.guilt, 0, 'not to anyone who saw how it started, either');
  w.soc.killed('p2', 'p1', 'sword', w.m('p2'));
  w.soc.state.stains = ['p2'];
  w.run(2);
  assert.equal(w.m('p3').bonds.p1.relation, 'friendly');
  assert.ok(w.m('p3').bonds.p1.guilt < 20, `${w.m('p3').bonds.p1.guilt}`);
  w.m('p4').bonds.p1.guilt = 90;
  assert.equal(w.soc.side(w.m('p4'), 'p3'), false, 'nobody teams up with a known killer');
});

test('a fight you stopped stays stopped, and the group stays together', () => {
  const setup = () => {
    const v = village(6);
    v.quiet();
    const ids = ['p2', 'p3', 'p4'];
    const at = v.m('p5');
    Object.assign(v.player, { x: at.x + 60, y: at.y + 60 });
    v.m('p2').withPlayer = 'leads';
    for (const id of ids) {
      const m = v.m(id);
      Object.assign(m, { x: at.x + 50, y: at.y, hp: 100 });
      if (id !== 'p2') m.party = 'p2';
      for (const o of ['p1', ...ids]) if (m.bonds[o]) Object.assign(m.bonds[o], { relation: 'friendly', trust: 100, attachment: 60, guilt: 0, aggression: 0 });
      Object.assign(m.bonds.p5, { relation: 'hostile', attachment: 5 });
    }
    // All three go for the same person.
    for (const id of ids) v.soc.hurt('p5', id, true, at);
    for (const id of ids) Object.assign(v.soc.run(v.m(id)), { foe: 'p5', foeT: 25 });
    assert.deepEqual(ids.map((id) => v.soc.after(id)), ['p5', 'p5', 'p5']);
    return { v, ids, at };
  };
  const { v, ids, at } = setup();
  const calm = (id: string) => { for (let i = 0; i < 40 && !v.soc.standDown(v.m(id), 'p5'); i++) v.soc.run(v.m(id)).deaf = null; };
  calm('p2');
  // The others go on for a while, and hit and get hit. That doesn't pull anybody back in.
  v.soc.hurt('p5', 'p3', true, at);
  v.soc.run(at).foe = 'p3';
  v.soc.hurt('p3', 'p5', true, at);
  v.soc.hurt('p2', 'p5', true, at); // a swing meant for p3
  assert.equal(v.soc.after('p2'), null);
  calm('p3');
  v.soc.hurt('p5', 'p4', true, at);
  calm('p4');
  v.run(200);
  assert.deepEqual([...ids, 'p5'].map((id) => v.soc.after(id)), [null, null, null, null], 'nobody starts again');
  assert.ok(v.m('p5'), 'and they live');
  // Whoever they spared goes after a friend of theirs later on: that is a new fight, and it counts.
  v.soc.run(at).foe = 'p3';
  v.soc.hurt('p3', 'p5', true, at);
  assert.equal(v.soc.after('p2'), 'p5');
  Object.assign(v.soc.run(v.m('p2')), { foe: null, foeT: 0 });
  // Being attacked on purpose is another matter as well.
  v.soc.run(at).foe = 'p2';
  v.soc.hurt('p2', 'p5', true, at);
  assert.equal(v.soc.after('p2'), 'p5');

  // If it does end in a death, those who fought alongside don't walk out over it, and those who didn't wait for the campfire.
  for (const stopped of [false, true]) {
    const w = setup();
    if (stopped) for (const id of ['p3', 'p4']) while (!w.v.soc.standDown(w.v.m(id), 'p5')) w.v.soc.run(w.v.m(id)).deaf = null;
    w.v.soc.killed('p5', 'p2', 'sword', w.at);
    w.v.run(20);
    assert.deepEqual(['p3', 'p4'].map((id) => w.v.m(id).party), ['p2', 'p2']);
    assert.equal(w.v.m('p3').bonds.p2.guilt > 50, stopped, 'it only counts against the killer for those who had stopped');
  }
});

test('people know what they were told about the dead', () => {
  const t = (s: string, own = false) => { const r = tells(s, 'Wilhelm', 'Kaito Momota', own); return `${r.dead ? 'dead' : ''}${r.killer ? '+who' : ''}`; };
  assert.equal(t('Kaito decided to tell everyone he meets that he killed Wilhelm.'), 'dead+who');
  assert.equal(t('It got quiet, because Kaito had beaten Wilhelm to death.'), 'dead+who');
  assert.equal(t('Wilhelm was killed by Kaito.'), 'dead+who');
  assert.equal(t('I killed Wilhelm.', true), 'dead+who');
  assert.equal(t('I found Wilhelm\u2019s body by the mine.'), 'dead');
  assert.equal(t('Wilhelm is dead.'), 'dead');
  assert.equal(t('I know who\'s dead. It\'s Wilhelm.'), 'dead');
  for (const s of ['Epstein talked Kaito out of killing Wilhelm.', 'Is Wilhelm dead?', 'I would have killed Wilhelm.', 'Kaito wants to kill Wilhelm.', 'Kaito never killed Wilhelm.', 'Wilhelm looked tired.', 'If Wilhelm died, we would know.']) assert.equal(t(s), '', s);

  // Told at the fire on one day, and finding the body on the next.
  const v = village(6);
  v.quiet();
  const [a, b] = [v.m('p2'), v.m('p3')];
  for (const m of v.soc.state.minds) Object.assign(m, { x: m.x + 20000 });
  v.soc.killed('p5', 'p4', 'sword', { x: a.x - 20000, y: a.y }, 'over');
  const name = v.soc.name('p5');
  v.soc.overheard(['p2'], [{ who: 'p4', text: `I killed ${name}.` }]);
  assert.ok(a.dead.includes('p5') && !a.bonds.p5 && a.when.p5);
  assert.ok(!b.dead.includes('p5'), 'nobody told them');
  const mind = a.mind;
  Object.assign(a, { x: v.soc.state.bodies[0].x, y: v.soc.state.bodies[0].y, curiosity: 100 });
  v.g.said.length = 0;
  v.run(1);
  assert.ok(v.g.said.some((s) => s.startsWith('p2: So this is where')), v.g.said.join());
  assert.ok(mind - a.mind < 5, 'no second shock');
  assert.equal(v.soc.run(a).detour, null, 'nothing left to find out');
  assert.equal(a.cases.length, 0);
});

test('an old body makes nobody suspect whoever walks past today', () => {
  for (const old of [false, true]) {
    const v = village(6);
    v.quiet();
    const [m, o] = [v.m('p2'), v.m('p3')];
    const at = { x: m.x, y: m.y };
    for (const x of v.soc.state.minds) x.x += 20000;
    v.soc.killed('p5', 'p4', 'dagger', at);
    if (old) { v.g.day = 2; v.g.minutes = 700; }
    Object.assign(o, { x: at.x + 90, y: at.y });
    Object.assign(m, { x: at.x + 40, y: at.y, curiosity: 0 });
    v.run(1);
    assert.ok(m.dead.includes('p5'));
    assert.equal(Math.floor(m.when.p5.at / 1440), 1, 'they can tell which day it was');
    assert.equal(m.bonds.p3.guilt > 0, !old);
  }
});

test('a suspect is asked first, unless it is a hothead who suspects them', () => {
  const setup = (mind = 100, seed = 1) => {
    const v = village(6, () => 'A calm, ordinary person', seed);
    v.quiet();
    const [m, o] = [v.m('p2'), v.m('p3')];
    v.soc.killed('p5', null, null, m); // somebody is dead, and p3 had nothing to do with it
    for (const x of ['p4', 'p6']) v.m(x).x += 20000;
    Object.assign(o, { x: m.x + 200, y: m.y, moral: 80 });
    Object.assign(m, { mind, moral: 60 });
    Object.assign(v.soc.state.bodies[0], { by: 'p4', weapon: 'dagger' });
    m.noticed = m.noticed.concat('clue:p3:p5');
    m.dead = ['p5'];
    Object.assign(m.bonds.p3, { relation: 'hostile', guilt: 88, trust: 40, aggression: 10 });
    return { v, m, o };
  };
  let [cleared, attacked] = [0, 0];
  for (let seed = 1; seed <= 30; seed++) {
    const { v, m } = setup(100, seed);
    v.run(12);
    assert.ok(m.noticed.includes('confront:p3:1'), 'they went and asked');
    if (v.soc.after('p2') === 'p3' || v.soc.after('p3') === 'p2') attacked++;
    else if (m.bonds.p3?.guilt <= 20) cleared++;
  }
  assert.ok(cleared > 15 && attacked < 8, `${cleared} cleared, ${attacked} attacked`);
  const lost = setup(15);
  lost.v.run(6);
  assert.ok(!lost.m.noticed.includes('confront:p3:1'));
  assert.equal(lost.v.soc.after('p2'), 'p3', 'somebody who is falling apart just attacks');

  // You get asked as well, and what you say decides how it goes on.
  const { v, m, o } = setup();
  o.x += 20000;
  Object.assign(v.player, { x: m.x + 150, y: m.y });
  m.noticed.push('clue:p1:p5');
  Object.assign(m.bonds.p1, { relation: 'hostile', guilt: 88, trust: 40, aggression: 10 });
  v.run(6);
  assert.equal(v.g.talks[0]?.about, 'murder');
  assert.equal(v.soc.after('p2'), null);
});

test('nobody who is being attacked asks you to stop helping them', () => {
  for (const agreed of [true, false]) for (let seed = 1; seed <= 8; seed++) {
    const v = village(4, undefined, seed);
    v.quiet();
    const [kaito, tanaka] = [v.m('p2'), v.m('p3')];
    Object.assign(v.player, { x: kaito.x + 60, y: kaito.y, weapon: 'sword' });
    Object.assign(kaito, { hero: 100, moral: 70, withPlayer: 'leads' });
    Object.assign(kaito.bonds.p1, { relation: 'friendly', attachment: 90, trust: 90 });
    Object.assign(kaito.bonds.p3, { relation: 'friendly', attachment: 42, trust: 44 }); // they were friends until now
    // The other one is on the way, and hasn't hit anybody yet.
    tanaka.bonds.p2.relation = 'hostile';
    Object.assign(v.soc.run(tanaka), { foe: 'p2', foeT: 25 });
    assert.equal(v.soc.mood(kaito).at, 'attacked');
    if (agreed) {
      assert.equal(v.soc.side(kaito, 'p3'), true);
      assert.equal(v.soc.after('p2'), 'p3', 'they know who they are up against');
    }
    v.soc.attack(tanaka);
    v.soc.hurt('p3', 'p1', true, tanaka);
    assert.equal(v.soc.run(kaito).peace, null);
    v.run(3);
    assert.deepEqual(v.g.steps, []);
    assert.equal(kaito.bonds.p1.guilt, 0, 'helping is no crime');
    assert.equal(v.soc.after('p2'), 'p3');
  }
  // Whoever only defends themselves hasn't started anything, so attacking them is still wrong.
  const v = village(4);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y });
  v.soc.hurt('p3', 'p2', true, v.m('p3'));
  v.soc.hurt('p3', 'p1', true, v.m('p3'));
  assert.ok(v.m('p4').bonds.p1.guilt > 0);
});

test('the first creature shakes people, once', () => {
  const v = village(3);
  v.quiet();
  let near: string | null = null;
  v.host.creature = (m) => (m.id === 'p2' ? near : null);
  v.run(1);
  assert.equal(v.soc.mood(v.m('p2')).at, 'start');
  near = 'ant lion';
  v.run(3);
  assert.deepEqual([v.m('p2').met, v.m('p2').shaken, v.soc.mood(v.m('p2')).at], [['ant lion'], 'ant lion', 'first_creature']);
  assert.equal(v.g.said.filter((s) => /What IS that/.test(s)).length, 1);
  assert.match(v.m('p2').today[0].text, /first time: an ant lion/);
  v.m('p2').shaken = null; // talked about it
  near = 'wolf';
  v.run(10);
  assert.deepEqual([v.m('p2').met, v.soc.mood(v.m('p2')).at], [['ant lion', 'wolf'], 'start']);
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 1), /Has seen these creatures here: ant lion, wolf\./);
});

test('every built-in scene hangs together, and Claude can write its own', () => {
  const v = village(3);
  v.m('p2').shaken = 'wolf';
  for (const id of SCENES) {
    for (const nerve of [10, 50, 90]) {
      const talk = sceneOf(id, nerve, { ...stranger(), guilt: nerve });
      const problems: string[] = [];
      assert.ok(readTalk({ start: { says: 'x' }, ...talk }, (p) => problems.push(p))![id]);
      assert.deepEqual(problems, []);
      for (const n of Object.values(talk)) for (const t of [n.says, ...n.options.map((o) => o.say)]) assert.doesNotMatch(fill(t, 'Bo', v.m('p2')), /[{}]/);
    }
  }
  for (const nerve of [10, 50, 90]) for (const d of [1, 5]) assert.ok(musings(d, nerve, 'tundra').length > 3);
  const talk = { start: { says: 'Hi.', options: [] }, attacking: { says: '{other} dies!', options: [{ say: 'Stop!', act: 'stand_down', to: 'start', refused: 'no' }] }, no: { says: 'No.', options: [] } };
  const r = readReply(JSON.stringify({ day: 1, characters: { c2: day({ talk, musings: ['Where is my dog?', 7, ''], lines: { busy: 'Not now!' } }) } }), v.soc.state, v.config, 1);
  applyReply(v.soc.state, r, 1);
  assert.deepEqual(v.m('p2').talk.attacking.options[0], { say: 'Stop!', to: 'start', effect: {}, act: 'stand_down', found: 'no' });
  assert.deepEqual([v.m('p2').musings, v.m('p2').lines.busy], [['Where is my dog?'], 'Not now!']);
  const text = writeLetter(v.soc.state, v.config, 'p1', 1);
  assert.match(text, /hardly seems like Earth/);
  assert.match(text, /Hasn't seen any of the creatures/);
});

test('contestants can make long speeches, shown a page at a time', () => {
  const speech = Array.from({ length: 6 }, (_, i) => `Paragraph ${i}. ${'I had a dog, you know. "Good dog!" people said. '.repeat(4 + i * 2)}`.trim()).join('\n\n');
  assert.ok(speech.length > 2000);
  const v = village(3);
  const r = readReply(JSON.stringify({ day: 1, characters: { c2: day({ talk: { start: { says: speech, options: [] } } }) } }), v.soc.state, v.config, 1);
  applyReply(v.soc.state, r, 1);
  assert.equal(v.m('p2').talk.start.says, speech, 'nothing is cut');
  const words = (t: string) => t.split(/\s+/).join(' ');
  for (const t of [speech, 'Hi.', 'word '.repeat(400).trim(), 'x'.repeat(1000)]) {
    const pages = pagesOf(t);
    assert.ok(pages.every((p) => p.length > 0 && p.length <= 420));
    assert.equal(words(pages.join(' ')).replaceAll(' ', ''), words(t).replaceAll(' ', ''), 'nothing is lost');
  }
  assert.deepEqual(pagesOf('Hi.\n\nBye.'), ['Hi.\n\nBye.']);
  assert.ok(pagesOf(speech).every((p) => /[.!?"]$/.test(p)), 'pages end with a sentence');
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 2), /run to several paragraphs[^\n]*with \\n\\n inside/);
});

test('the tower key stays on a body until it is searched, and a killer takes it', () => {
  const v = village(5);
  v.quiet();
  v.soc.state.key = 'p3';
  v.soc.killed('p3', 'p1', 'sword', { x: v.m('p2').x, y: v.m('p2').y });
  assert.equal(v.soc.state.key, 'p3', 'still on the body');
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5'])!.key, 'p3', 'in saves too');
  v.soc.examine(v.m('p2'), v.soc.state.bodies[0]);
  assert.equal(v.soc.state.key, 'p2');
  v.soc.killed('p2', 'p4', 'dagger', { x: v.m('p4').x, y: v.m('p4').y });
  assert.equal(v.soc.state.key, 'p4', 'contestants take it from whoever they kill');
});

test('contestants search bodies for the key and ask people for it', () => {
  const near = (n: number) => {
    const v = village(n);
    v.quiet();
    v.g.story.gate = true;
    v.env.walled = false;
    v.soc.nav.reset();
    return v;
  };
  const v = near(4);
  v.soc.state.key = 'p3';
  v.soc.killed('p3', 'p1', 'sword', { x: v.m('p2').x + 150, y: v.m('p2').y });
  v.plan('p2', step('progress', { until: 1400 }));
  v.run(30);
  assert.equal(v.soc.state.key, 'p2');
  v.run(200);
  assert.equal(v.soc.state.tower, true, 'and opens the tower with it');

  // Somebody they get along with hands it over, somebody else keeps it.
  for (const trust of [90, 40]) {
    const w = near(3);
    w.soc.state.key = 'p3';
    w.m('p2').holder = 'p3';
    w.m('p3').bonds.p2.trust = trust;
    w.plan('p2', step('progress', { until: 1400 }));
    w.run(5);
    assert.equal(w.soc.state.key, trust === 90 ? 'p2' : 'p3');
    assert.ok(w.g.said.some((t) => /key to the tower/.test(t)));
    if (trust === 40) assert.equal(w.m('p2').holder, 'p3', 'and they remember who has it');
  }

  // You get asked too, once a day.
  const w = near(2);
  w.g.story.hasKey = true;
  Object.assign(w.player, { x: w.m('p2').x + 60, y: w.m('p2').y });
  w.m('p2').holder = 'p1';
  w.plan('p2', step('progress', { until: 1400 }));
  w.run(20);
  assert.deepEqual(w.g.talks.map((s) => s.about), ['key']);
  assert.ok(!opener(w.m('p2'), 'key', 1).start.options.some((o) => /keeping it/.test(o.say)));
  for (const known of [true, false]) assert.ok(readTalk(opener(w.m('p2'), 'key', 1, { has: true, known }), (p) => assert.fail(p)));
});

test('asking about the key gets an answer that depends on trust', () => {
  const v = village(4);
  v.quiet();
  v.soc.state.key = 'p2';
  const { key_unknown: unknown, key_dodge: dodge } = v.m('p2').lines;
  v.m('p2').bonds.p1.trust = 40;
  assert.equal(v.soc.askKey(v.m('p2')).line, unknown, 'they lie');
  assert.equal(v.soc.askKey(v.m('p4')).line, unknown, 'which sounds just like the truth');
  assert.deepEqual(v.soc.state.log.map((e) => [e.kind, e.who[0]]), [['lie', 'p2']]);
  Object.assign(v.m('p2').bonds.p1, { trust: 70, relation: 'friendly' });
  assert.match(v.soc.askKey(v.m('p2')).line, /I have it/);
  assert.equal(v.soc.state.key, 'p2');
  v.m('p3').holder = 'p2';
  assert.equal(v.soc.askKey(v.m('p3')).line, dodge, 'strangers get no names');
  Object.assign(v.m('p3').bonds.p1, { trust: 70, relation: 'friendly' });
  assert.match(v.soc.askKey(v.m('p3')).line, /P2 has it/);
  Object.assign(v.m('p3').bonds.p2, { relation: 'friendly', attachment: 60 });
  assert.equal(v.soc.askKey(v.m('p3')).line, unknown, 'nobody gives up a friend');
  Object.assign(v.m('p2').bonds.p1, { trust: 80, attachment: 60, relation: 'friendly' });
  assert.equal(v.soc.askKey(v.m('p2')).gives, true);
  assert.equal(v.soc.state.key, null);
});

/** Three people in a row with nothing in between, and p1 out of the way. */
function brawl(hero: number, seed = 1) {
  const v = village(4, undefined, seed);
  v.quiet();
  const { x, y } = v.m('p2');
  Object.assign(v.m('p3'), { x: x + 50, y });
  Object.assign(v.m('p4'), { x: x + 150, y });
  v.m('p4').hero = hero;
  return v;
}

test('what they shout when you hit them depends on what they thought of you', () => {
  const cry = (set: (m: Mind) => void) => {
    const v = village(3);
    v.quiet();
    set(v.m('p2'));
    v.soc.hurt('p2', 'p1', true, v.m('p2'));
    return v.g.said[0].slice(4);
  };
  const { lines } = village(2).m('p2');
  assert.equal(cry(() => {}), lines.provoked);
  assert.equal(cry((m) => { m.bonds.p1.attachment = 60; }), lines.betrayed);
  assert.equal(cry((m) => { m.bonds.p1.trust = 10; }), lines.expected);
});

test('talking somebody down depends on who they are and how they felt before the fight', () => {
  const calm = (description: string, bond: Partial<Mind['bonds'][string]>, needs?: { trust?: number; attachment?: number }) => {
    const v = village(3, () => description);
    v.quiet();
    Object.assign(v.m('p2').bonds.p1, bond);
    v.soc.hurt('p2', 'p1', true, v.m('p2'));
    assert.deepEqual(v.soc.mood(v.m('p2')), { at: 'you_attacked', other: null });
    const yes = v.soc.calm(v.m('p2'), needs);
    assert.equal(v.m('p2').bonds.p1.relation === 'hostile', !yes);
    assert.equal(v.soc.run(v.m('p2')).foe, yes ? null : 'p1');
    assert.equal(v.soc.calm(v.m('p2'), {}), yes ? true : false, 'a refusal is final for this fight');
    return yes;
  };
  assert.equal(calm('A gentle soul', { trust: 70, attachment: 50 }), true);
  assert.equal(calm('A ruthless, violent killer', { trust: 20, attachment: 0, guilt: 40 }), false);
  assert.equal(calm('', { trust: 60 }, { trust: 50 }), true, 'the blow itself doesn\'t count against you');
  assert.equal(calm('', { trust: 60 }, { trust: 50, attachment: 100 }), false);

  const v = village(3);
  v.quiet();
  v.soc.clash('p2', 'p1');
  assert.equal(v.soc.mood(v.m('p2')).at, 'attacking_you');
  v.m('p2').hp = 10;
  v.player.weapon = 'rifle';
  assert.equal(v.soc.scare(v.m('p2')), 'runs');
  assert.ok(v.soc.run(v.m('p2')).flee > 0);
});

test('a threat only ends a fight they started, and only the timid and the hurt run from it', () => {
  const fight = (description: string, start: 'p1' | 'p2', hp = 100) => {
    const v = village(3, () => description);
    v.quiet();
    if (start === 'p1') v.soc.hurt('p2', 'p1', true, v.m('p2'));
    else v.soc.clash('p2', 'p1');
    v.m('p2').hp = hp;
    v.player.weapon = 'rifle';
    return v;
  };
  const mine = fight('', 'p1', 10);
  const before = structuredClone(mine.m('p2'));
  assert.equal(mine.soc.scare(mine.m('p2')), null);
  assert.deepEqual([mine.soc.run(mine.m('p2')).foe, mine.m('p2')], ['p1', before], 'it is only talk');
  const steady = fight('', 'p2', 60);
  assert.ok(steady.soc.nerve(steady.m('p2')) >= 40);
  assert.equal(steady.soc.scare(steady.m('p2')), 'yields');
  assert.deepEqual([steady.soc.run(steady.m('p2')).foe, steady.soc.run(steady.m('p2')).flee, steady.soc.mood(steady.m('p2')).at], [null, 0, 'after_fight']);
  const brave = fight('A ruthless, fearless, violent killer', 'p2');
  brave.player.weapon = 'fists';
  assert.equal(brave.soc.scare(brave.m('p2')), false);
  assert.equal(brave.soc.run(brave.m('p2')).foe, 'p1');
});

test('what happened to the world comes first, once, and is no scene of its own', () => {
  const v = village(4);
  assert.equal(v.soc.news(v.m('p2')), null);
  v.soc.omen('ship');
  v.m('p2').scenes = { ship: { says: 'Look up!', options: [] } };
  assert.deepEqual([v.soc.news(v.m('p2')), v.soc.news(v.m('p2'))], ['Look up!', null]);
  assert.ok(v.soc.news(v.m('p3'))!.length > 10);
  for (const id of ['dead_zone', 'ship', 'grate_open', 'grate_open_killer'] as const) assert.deepEqual(sceneOf(id, 50)[id].options, []);
});

test('heroes talk people out of fights, and others make them worse or walk on', () => {
  const ends = (hero: number) => {
    let [talked, stepped, attacked] = [0, 0, 0];
    for (let i = 1; i <= 40; i++) {
      const v = brawl(hero, i);
      v.m('p4').bonds.p2.aggression = 60;
      v.soc.clash('p2', 'p3');
      v.run(14);
      if (v.g.said.includes(`p4: ${v.m('p4')?.lines.hero}`)) stepped++;
      if (v.m('p4')?.today.some((n) => /^Talked P2 out/.test(n.text))) {
        talked++;
        assert.notEqual(v.soc.run(v.m('p2')).foe, 'p3');
      }
      if (v.m('p4')?.today.some((n) => /^Used the chance/.test(n.text))) attacked++;
    }
    return { talked, stepped, attacked };
  };
  const [good, bad] = [ends(100), ends(0)];
  assert.ok(good.stepped > 25 && good.talked > 5 && good.talked < good.stepped, JSON.stringify(good));
  assert.equal(good.attacked, 0);
  assert.equal(bad.stepped, 0);
  assert.ok(bad.attacked > 3 && bad.attacked < 35, JSON.stringify(bad));
});

test('a hero comes between you and whoever you attack', () => {
  const v = brawl(100);
  const { x, y } = v.m('p3');
  Object.assign(v.player, { x: x + 20, y });
  v.soc.hurt('p3', 'p1', true, v.m('p3'));
  v.run(4);
  assert.deepEqual(v.g.steps[0], ['p4', 'p3']);
  v.soc.backDown(v.m('p4'), 'p3');
  assert.equal(v.soc.run(v.m('p3')).foe, null);
  v.soc.hurt('p3', 'p1', true, v.m('p3'));
  v.m('p4').hero = 90;
  v.soc.nerve = () => 90;
  v.soc.defied(v.m('p4'), 'p3');
  assert.equal(v.soc.run(v.m('p4')).foe, 'p1', 'and fights you when you won\'t listen');
});

test('people help against creatures, or use the moment', () => {
  const v = brawl(100);
  const w = brawl(0);
  for (const x of [v, w]) {
    const f = new World(0, 0).add({ name: 'x', team: 5, x: 0, y: 0 });
    Object.assign(x.host, { prey: () => ['p2'], fighter: (id: string) => (id === 'p4' ? Object.assign(f, { x: x.m('p4').x, y: x.m('p4').y, slots: x.m('p4').slots }) : null), threat: (id: string) => (id === 'p2' ? f : null) });
  }
  let hurt = false;
  Object.assign(v.host, { wounded: () => hurt });
  v.run(1);
  assert.equal(v.soc.run(v.m('p4')).help, null, 'nobody comes running before anything has happened');
  hurt = true;
  v.run(1);
  assert.equal(v.soc.run(v.m('p4')).help?.id, 'p2');
  for (let h = 0; h < 40 && !w.soc.sly('p4'); h++) {
    w.g.minutes = 480 + h * 20;
    w.m('p4').noticed = [];
    w.m('p4').bonds.p2.aggression = 80;
    w.run(TICK);
  }
  assert.equal(w.soc.run(w.m('p4')).foe, 'p2');
  assert.equal(w.soc.sly('p4'), true, 'and the creature lets them');
});

const reply = (events: unknown) => ({ day: 1, events, characters: { c2: day({ hero: 77 }) } });
const scene = { start: { lines: [[null, 'It is quiet.'], ['c2', 'Don\'t move.'], ['c1', 'I am the player.']], options: [{ say: 'Stop.', to: 'end' }] }, end: { lines: [['c3', 'Thanks.']], then: [{ do: 'bond', who: 'c3', to: 'c1', effect: { trust: 90 } }, { do: 'kill', who: 'c1', by: 'c2' }, { do: 'fight', who: 'c2', to: 'c1' }] } };

test('Claude\'s events are asked for, checked, applied and saved', () => {
  const v = village(4);
  const places = placesOf(over, false);
  assert.ok(places.includes('grass') && !places.some((p) => (p as string) === 'white'));
  const prompt = writeLetter(v.soc.state, v.config, 'p1', 1, undefined, places);
  assert.match(prompt, /exactly \d events?/);
  assert.match(prompt, /"hero":40/);
  const good = { title: 'Held up', memory: 'It happened.', place: 'grass', from: '09:00', cast: ['c2', 'c3'], scene };
  const r = readReply(JSON.stringify(reply([good, { ...good, cast: ['c1'] }, { ...good, scene: {} }])), v.soc.state, v.config, 1, 'p1');
  assert.equal(r.events.length, 1);
  assert.equal(r.problems.length, 2, r.problems.join());
  assert.match(prompt, /runs into at a certain time of the day/);
  assert.doesNotMatch(prompt.slice(prompt.indexOf('\n\nEVENTS\n')), /"place", one of: "grass"|"finds"/);
  assert.deepEqual(r.events[0].scene.start.lines.map((l) => l.who), [null, 'p2'], 'the player never speaks');
  assert.deepEqual(r.events[0].scene.end.then.map((t) => [t.do, t.who, t.to]), [['bond', 'p3', 'p1'], ['fight', 'p2', 'p1']]);
  assert.equal(r.events[0].scene.end.then[0].effect.trust, 40);
  applyReply(v.soc.state, r, 1);
  assert.equal(v.m('p2').hero, 77);
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4'], 'p1')!.events, JSON.parse(JSON.stringify(v.soc.state.events)));
  assert.doesNotMatch(writeLetter(v.soc.state, v.config, 'p1', 1, undefined, places), /exactly \d events?/, 'only once a day');
  assert.ok(readReply(JSON.stringify({ day: 1, characters: { c2: day({}) } }), v.soc.state, v.config, 1).events.length === 0, 'replies without events still work');
});

test('events happen at their time wherever you are, with people who are free', () => {
  const v = village(4);
  v.quiet();
  const p = over.start;
  const e = { title: 't', memory: 'We met.', from: 600, cast: ['p2', 'p3'], scene: { start: { lines: [{ who: 'p2', says: 'Hi.' }], options: [], then: [] } } } satisfies GameEvent;
  v.soc.state.events = [e];
  assert.equal(v.soc.eventAt(p, () => false), null, 'too early');
  v.g.minutes = 605;
  assert.equal(v.soc.eventAt(p, () => false), e);
  assert.equal(v.soc.eventAt({ x: 1e6, y: 1e6 }, () => false), e, 'the place doesn\'t matter');
  const here = v.host.player;
  v.host.player = () => ({ ...here(), zone: 'in:1.2:0' });
  assert.equal(v.soc.eventAt(p, () => false), e, 'not even indoors');
  v.host.player = () => ({ ...here(), zone: 'depths:1' });
  assert.equal(v.soc.eventAt(p, () => false), null, 'nobody turns up deep underground');
  v.host.player = here;
  assert.equal(v.soc.eventAt(p, (m) => m.id === 'p3'), null, 'somebody is on screen');
  v.g.minutes = 625;
  assert.equal(v.soc.eventAt(p, (m) => m.id === 'p3'), e, 'after a while that doesn\'t matter');
  v.m('p3').withPlayer = 'follows';
  assert.equal(v.soc.eventAt(p, () => false), null);
  v.m('p3').withPlayer = null;
  v.soc.recall(e, ['Hello!']);
  assert.ok(v.m('p2').today.some((n) => /We met/.test(n.text)) && v.m('p3').today.some((n) => /Hello!/.test(n.text)));
  v.soc.clash('p2', 'p3');
  assert.equal(v.soc.eventAt(p, () => false), null, 'somebody is fighting');
  v.soc.killed('p3', 'p2', 'fists', p);
  assert.equal(v.soc.eventAt(p, () => false), null, 'somebody is dead');

  const all = () => true;
  assert.equal(stageAt(p, 3, all, all, 0)!.spots.length, 3);
  assert.equal(stageAt(p, 3, () => false, all, 0), null);
});

test('the built-in events all hang together', () => {
  const v = village(5);
  v.m('p2').bonds.p3.relation = 'hostile';
  const titles = new Set<string>();
  for (let seed = 0; seed < 40; seed++) {
    for (const e of plotsFor(new Rng(seed), v.soc.state.minds, (id) => v.soc.name(id), 'p1', 3)) {
      titles.add(e.title);
      const again = readEvent(JSON.parse(JSON.stringify(e)), (x) => (typeof x === 'string' && /^p[1-5]$/.test(x) ? x : null), (x) => x as number, 'p1', (why) => assert.fail(why));
      assert.deepEqual(again, e, 'nothing in it gets dropped');
      for (const n of Object.values(e.scene)) for (const o of n.options) assert.ok(o.to && e.scene[o.to]);
    }
  }
  assert.equal(titles.size, 10);
  for (let day = 1; day < 7; day++) assert.ok(peril(day + 1) > peril(day));
  const danger = (day: number) => /about (\d+)% of being a real threat/.exec(writeLetter(v.soc.state, v.config, 'p1', day, undefined, placesOf(over, true)))?.[1];
  assert.deepEqual([1, 4, 7].map(danger), ['5', '45', '75']);
  // They are spread over the day, and the worst of it comes late.
  for (let day = 1; day < 7; day++) for (let seed = 0; seed < 20; seed++) {
    const times = plotsFor(new Rng(seed), v.soc.state.minds, (id) => v.soc.name(id), 'p1', day).map((e) => e.from);
    assert.ok(times.length >= 3 && times.every((at, i) => at >= 570 && at <= 1350 && (!i || at >= times[i - 1] + 90 || at === 1350)), times.join());
  }
});

test('the dream tells everyone how many are left, and some go looking for the missing', () => {
  const v = village(5);
  v.quiet();
  assert.doesNotMatch(writeLetter(v.soc.state, v.config, 'p1', 1), /Somebody is missing/);
  v.player.x = 1e6;
  const at = { x: v.m('p2').x + 900, y: v.m('p2').y };
  v.soc.killed('p5', null, null, { x: 1e6, y: 0 });
  v.g.day = 2;
  v.g.minutes = 480;
  v.soc.dawn(SEED);
  assert.equal(v.soc.state.alive, 4);
  const prompt = writeLetter(v.soc.state, v.config, 'p1', 2);
  assert.equal(prompt.match(/only 4 are left, themselves included\. So 1 of the people/g)?.length, 3);
  assert.match(prompt, /"do":"search"/);
  assert.equal(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5'])!.alive, 4);

  // The one who looks where they last saw p5 finds the body, and is done looking.
  v.quiet();
  Object.assign(v.soc.state.bodies[0], at);
  v.m('p2').seen.p5 = { ...at, t: 0 };
  v.plan('p2', step('search'), step('bunker', { until: 1440 }));
  v.run(30);
  assert.ok(v.m('p2').dead.includes('p5') && v.soc.state.bodies[0].examined.includes('p2'));
  v.run(5);
  assert.equal(v.m('p2').step, 1);

  const searchers = (curiosity: number) => {
    let n = 0;
    for (let seed = 0; seed < 30; seed++) {
      const m = village(5).m('p2');
      Object.assign(m, { asked: true, curiosity });
      instinct(m, { ...newCharacter(), id: 'p2' }, seed, 2, 'p1', [], 4);
      if (m.plan.some((s) => s.do === 'search')) n++;
    }
    return n;
  };
  assert.equal(searchers(0), 0);
  assert.equal(searchers(100), 30);

  const cast = [{ ...newCharacter(), name: 'Boss' }];
  const words = dreamLines(3, 7, 2, cast).map((l) => l.text).join(' ');
  assert.match(words, /7 of you are left.*2 fewer/);
  assert.ok(dreamLines(13, 2, 0, cast).every((l) => !l.who), 'by then they are gone');
});

test('scenes that come wrapped in an object of their own are read as well', () => {
  const v = village(2);
  const end = { says: 'So be it.', options: [] };
  const wrap = (says: string) => ({ says, options: [{ say: 'Sorry.', act: 'make_up', to: 'ok', refused: 'no' }] });
  const read = (scenes: unknown) => readSetup(JSON.stringify({ setup: true, characters: { c2: { lines: {}, scenes } } }), v.soc.state, v.config);
  const r = read({ attacked: { attacked: wrap('Ow!'), ok: end, no: end }, scared_off: { start: wrap('No!'), ok: { says: 'Fine.', options: [] }, no: end }, ship: end });
  assert.deepEqual(r.problems, []);
  const { scenes } = r.people.p2;
  assert.deepEqual([scenes.attacked.says, scenes.scared_off.says, scenes.ship.says], ['Ow!', 'No!', 'So be it.']);
  const [a, b] = [scenes.attacked.options[0], scenes.scared_off.options[0]];
  assert.deepEqual([scenes[a.to!].says, scenes[a.found!].says, scenes[b.to!].says], ['So be it.', 'So be it.', 'Fine.']);
  const many = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`n${i}`, end]));
  assert.equal(Object.keys(read({ ...many, attacked: end }).people.p2.scenes).length, 91);
});

test('what never changes is written once, and stays', () => {
  const v = village(4);
  const { state } = v.soc;
  const first = writeSetup(state, v.config, 'p1', undefined, placesOf(over, false));
  for (const part of [/"curiosity"/, /"breaks"/, /"key_unknown"/, /"after_fight"/, /"scared_off"/, /"make_up"/, /named setup\.json/, /exactly these characters: c2, c3, c4\./]) assert.match(first, part);
  assert.equal(first.match(/^- "attacked"/gm)?.length, 1);
  assert.match(first, /"seat"/);
  assert.doesNotMatch(writeLetter(state, v.config, 'p1', 1), /"seat"|seat_beg/, 'the daily reply stays as short as it was');
  const person = { curiosity: 91, breaks: 'end', seat: 'grab', lines: { away: 'Shoo!' }, scenes: { scared_off: { says: 'No!', options: [{ say: 'Sorry.', act: 'make_up', to: 'ok', refused: 'nope' }] }, ok: { says: 'Fine.', options: [] }, nope: { says: 'Never.', options: [] } } };
  const r = readSetup(JSON.stringify({ setup: true, notes: [{ title: 'N', text: 'Rain.', place: 'grass' }], characters: { c2: person, c3: { ...person, scenes: 7 }, c1: person } }), state, v.config);
  assert.deepEqual([Object.keys(r.people), r.problems.length, r.notes.length], [['p2', 'p3'], 2, 1]);
  applySetup(state, r);
  assert.deepEqual(unset(state).map((m) => m.id), ['p4']);
  assert.match(writeSetup(state, v.config, 'p1', undefined, placesOf(over, false)), /exactly these characters: c4\./);
  // A night and a daily plan leave it alone.
  v.g.day = 2;
  v.soc.dawn(SEED);
  applyReply(state, readReply(JSON.stringify({ day: 2, characters: { c2: { plan: [{ do: 'bunker' }], talk: { start: { says: 'Hi.' } } } } }), state, v.config, 2, 'p1'), 2);
  const again = readSociety(JSON.parse(JSON.stringify(state)), ['p1', 'p2', 'p3', 'p4'], 'p1')!.minds[0];
  assert.equal(again.seat, 'grab');
  assert.deepEqual([again.set, again.curiosity, again.breaks, again.lines.away, again.scenes.scared_off.says], [true, 91, 'end', 'Shoo!', 'No!']);
  assert.equal(v.soc.scene(v.m('p2'), 'scared_off').scared_off.says, 'No!');
  assert.throws(() => readReply(JSON.stringify({ setup: true, characters: {} }), state, v.config, 2), /personality/);
  assert.throws(() => readSetup(JSON.stringify({ day: 2, characters: {} }), state, v.config), /plan for a day/);
});

test('nobody chats as usual after a fight', () => {
  const start = () => {
    const v = village(3);
    v.quiet();
    Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y, weapon: 'shotgun' });
    v.soc.hurt('p2', 'p1', true, v.m('p2'));
    return v;
  };
  const v = start();
  assert.equal(v.soc.mood(v.m('p2')).at, 'you_attacked');
  v.m('p2').hp = 10;
  Object.assign(v.soc.began.get(v.soc.duel('p2', 'p1'))!, { by: 'p2' }); // as if it had been them
  assert.equal(v.soc.scare(v.m('p2')), 'runs');
  assert.equal(v.soc.mood(v.m('p2')).at, 'scared_off');
  assert.equal(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3'])!.minds[0].after?.how, 'scared', 'saves remember');
  v.m('p2').hp = 100;
  v.run(10);
  Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y });
  v.run(1);
  assert.equal(v.soc.doing(v.m('p2')), 'running away', 'coming after them scares them again');
  assert.equal(v.soc.makeUp(v.m('p2')), false, 'a stranger who threatened them gets nothing');
  v.m('p2').bonds.p1.attachment = 100;
  assert.equal(v.soc.makeUp(v.m('p2')), false, 'and only one try');
  v.g.day = 2;
  v.g.minutes = 480;
  v.soc.dawn(SEED);
  assert.equal(v.m('p2').after, null);

  const w = start();
  w.m('p2').bonds.p1.attachment = 70;
  assert.equal(w.soc.calm(w.m('p2'), {}), true);
  assert.equal(w.soc.mood(w.m('p2')).at, 'after_fight');
  assert.equal(w.soc.makeUp(w.m('p2')), true);
  assert.equal(w.soc.mood(w.m('p2')).at, 'start');
});

test('daily talks are short', () => {
  for (let seed = 0; seed < 20; seed++) {
    const m = village(3).m('p2');
    instinct(m, { ...newCharacter(), id: 'p2' }, seed, 1 + (seed % 4), 'p1', []);
    assert.equal(m.talk.start.options.length, 2);
  }
});

test('the truth comes out at the end', () => {
  const v = village(5);
  v.quiet();
  v.m('p2').bonds.p3.guilt = 80;
  v.m('p4').bonds.p5.relation = v.m('p5').bonds.p4.relation = 'friendly';
  v.run(6);
  v.soc.hurt('p5', 'p4', true, v.m('p5'));
  v.soc.killed('p5', 'p4', 'dagger', v.m('p5'));
  const { state } = v.soc;
  assert.deepEqual(state.log.map((e) => [e.kind, e.seen]), [['blame', false], ['betrayal', false], ['kill', false]]);
  v.run(6);
  assert.equal(state.log.filter((e) => e.kind === 'blame').length, 1, 'said once');
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(state)), ['p1', 'p2', 'p3', 'p4', 'p5'])!.log, state.log);

  const end = makeEnding(state, v.config, 'p1', { title: 'You died', text: 'A wolf.', day: 1, minutes: 600 }, ['p5'], { day: 1, at: 600, kind: 'death', text: 'P1 died.', who: ['p1'], seen: true });
  assert.deepEqual(end.alive, ['p2', 'p3', 'p4']);
  assert.match(end.fates.p5, /P4 killed P5 with a dagger/);
  assert.match(end.fates.p4, /killed one person/);
  assert.match(end.prompt, /P2 became sure that P3 was a killer\. P3 hadn't killed anybody\. \(The player never saw this\.\)/);
  assert.match(end.prompt, /epilogue\.json/);
  assert.equal(state.log.length, 3, 'going back leaves no trace');
  const words = readEpilogue(`Here: ${JSON.stringify({ epilogue: true, ending: 'So it goes.', epilogues: { c1: 'Gone.', c4: 'Never slept again.', c9: 'x' } })}`, v.config);
  assert.deepEqual(words, { whole: 'So it goes.', epilogues: { p1: 'Gone.', p4: 'Never slept again.' }, scenes: [] });
  Object.assign(end, words);
  assert.deepEqual(readEnding(JSON.parse(JSON.stringify(end)), ['p1', 'p2', 'p3', 'p4', 'p5']), end);
  assert.throws(() => readEpilogue('{"day":1}', v.config), /epilogues/);
  // The world is ending, and the epilogue has to know.
  const jumped = makeEnding(state, v.config, 'p1', { title: 'You jumped', text: 'Down.', day: 8, minutes: 600 }, ['p5'], null, ['Host: Goodbye.']);
  assert.match(jumped.prompt, /WHAT IS LEFT OF THE WORLD[^]*The player jumped into the abyss[^]*Host: Goodbye\.[^]*# EVERYONE WHO ENTERED/);
  const old = { ...jumped, prompt: jumped.prompt.replace(/# WHAT IS LEFT OF THE WORLD[^]*?(?=# EVERYONE WHO ENTERED)/, '') };
  assert.doesNotMatch(old.prompt, /world is ending/);
  const read = readEnding(old, ['p1', 'p2', 'p3', 'p4', 'p5'])!.prompt;
  assert.match(read, /The world is ending[^]*The player jumped/);
  assert.equal(readEnding({ ...old, prompt: read }, [])!.prompt, read, 'only once');
  const older = village(3);
  older.soc.killed('p3', 'p2', 'bow', older.m('p3'));
  older.soc.state.log = [];
  older.soc.catchUp();
  assert.match(older.soc.state.log[0].text, /P2 killed P3 with a bow/);
});

test('bad replies are refused with a reason', () => {
  const v = village(3);
  const read = (t: string) => () => readReply(t, v.soc.state, v.config, 2);
  assert.throws(read('I can\'t do that.'), /no JSON/);
  assert.throws(read('{"day":2,"characters":{"c2":{"plan":['), /cut off|isn't valid/);
  assert.throws(read('{"day":2,"characters":{"c2":{"plan":[{"do":"bunker"}'), /cut off/);
  assert.throws(read('{"day":1,"characters":{}}'), /for day 1/);
  assert.throws(read('{"hello":1}'), /characters/);
  assert.throws(read(JSON.stringify({ day: 2, characters: { c1: day(), c77: day() } })), /Nothing/);
  assert.equal(readTalk({ hello: { says: 'x', options: [] } }), null);
  assert.equal(readTalk({ start: { says: 'x', options: [{ say: 'y', to: 'constructor' }] } })!.start.options[0].to, null);
});

test('saves carry the contestants, and saves from before them still load', () => {
  const v = village(3);
  const now = {
    day: 1, minutes: 500, zone: 'over', pickups: [], taken: [], killed: [], visited: [], society: v.soc.state,
    player: { x: 0, y: 0, hp: 100, slots: [{ id: 'fists' as const, ammo: 0 }], slot: 0, infected: null, cures: 0 },
  };
  const config = { ...v.config };
  config.others = config.others.map((o) => ({ ...o, name: 'Host' }));
  const save: Save = { id: 'i', name: 's', config, playerId: 'p1', seed: 1, seenIntro: true, now, dayStart: { ...now, society: undefined }, updatedAt: 0 };
  const back = fromFile('save', toFile('save', save));
  assert.deepEqual(back.now!.society, JSON.parse(JSON.stringify(v.soc.state)));
  assert.equal(back.dayStart!.society, undefined);
  const odd = JSON.parse(JSON.stringify(v.soc.state)) as { minds: Partial<Mind>[] };
  Object.assign(odd.minds[0], { hp: 'lots', slots: [{ id: 'nuke' }], bonds: { p1: { relation: 'spouse' }, zz: stranger() }, plan: 7 });
  const fixed = readSociety(odd, ['p1', 'p2', 'p3'])!.minds[0];
  assert.deepEqual([fixed.hp, fixed.slots, fixed.bonds, fixed.plan], [100, [{ id: 'fists', ammo: 0 }], {}, []]);
});

test('two people the player can hear talk line by line', () => {
  const v = village(4);
  v.quiet();
  Object.assign(v.m('p3'), { x: v.m('p2').x + 60, y: v.m('p2').y });
  Object.assign(v.player, { x: v.m('p2').x + 200, y: v.m('p2').y });
  for (const id of ['p2', 'p3']) wants(v.m(id), {});
  for (const [x, y] of [['p2', 'p3'], ['p3', 'p2']]) Object.assign(v.m(x), { independence: 20 }).bonds[y].trust = 60;
  const [f, g] = ['p2', 'p3'].map((id) => ({ x: v.m(id).x, y: v.m(id).y, slots: v.m(id).slots, slot: 0, facing: 0 }));
  v.host.fighter = (id) => (id === 'p2' ? f : id === 'p3' ? g : null) as ReturnType<Host['fighter']>;
  v.soc.meet(v.m('p2'), v.m('p3'), step('approach', { who: 'p3', about: 'ally', outcome: 'accept' }));
  assert.ok(v.soc.chatting('p2') && v.soc.chatting('p3'));
  assert.ok(v.soc.sly('p2') && v.soc.sly('p3'), 'nothing attacks them meanwhile');
  v.run(1);
  assert.equal(v.g.said.length, 1);
  assert.equal(v.soc.crew('p2').length, 1, 'not before they are done');
  v.run(60);
  assert.ok(v.g.said.length >= 4);
  assert.ok(!v.soc.chatting('p2'));
  assert.deepEqual(v.soc.crew('p2').sort(), ['p2', 'p3']);
  assert.equal(v.m('p2').bonds.p3.relation, 'neutral', 'that doesn\'t make them friends');
});

test('people are questioned about a death, and may take it badly', () => {
  const v = village(5);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y });
  v.soc.killed('p5', 'p3', 'dagger', { x: v.m('p2').x + 9000, y: v.m('p2').y });
  assert.deepEqual(v.soc.askable(v.m('p2')), [], 'not before you know about it');
  v.soc.learn('p5');
  assert.deepEqual(v.soc.askable(v.m('p2')), ['p5']);
  assert.ok(!v.soc.questions(v.m('p2'), 'p5').includes('weapon'), 'you have not looked at the body');
  v.soc.state.bodies[0].examined.push('p1');
  assert.ok(v.soc.questions(v.m('p2'), 'p5').includes('weapon'));
  const answer = v.soc.question(v.m('p2'), 'p5', 'where');
  assert.ok(answer.says.length > 5 && answer.shock, 'it is news to them');
  const trust = v.m('p2').bonds.p1.trust;
  v.soc.question(v.m('p2'), 'p5', 'accused');
  assert.ok(v.m('p2').bonds.p1.trust < trust);
});

test('morality only ever sinks overnight, faster every day, within limits', () => {
  const v = village(4);
  v.quiet();
  v.soc.crow.state.dead = true;
  let before = v.m('p2').moral;
  for (let day = 2; day <= 7; day++) {
    v.g.day = day;
    v.g.minutes = 480;
    v.soc.dawn(SEED);
    const [min, max] = decay(day);
    const lost = before - v.m('p2').moral;
    assert.ok(v.m('p2').moral === 0 || (lost >= min - 0.01 && lost <= max + 0.01), `day ${day}: ${lost} not in ${min}..${max}`);
    before = v.m('p2').moral;
  }
  assert.ok(decay(7)[0] > decay(2)[1]);
});

test('the campfire: prompt, reply, built-in talk and what comes of it', () => {
  const v = village(5);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y });
  for (const id of ['p2', 'p3']) {
    Object.assign(v.m(id).bonds.p1, { trust: 80, attachment: 40, relation: 'friendly' });
    Object.assign(v.m(id), { x: v.player.x, y: v.player.y });
    assert.equal(v.soc.tag(id, 'follows').yes, true);
  }
  v.g.day = 2;
  const party = { members: v.soc.band(), leader: v.soc.leader()?.id ?? 'p1', player: 'p1' };
  assert.deepEqual(party.members.map((m) => m.id).sort(), ['p2', 'p3']);
  assert.equal(party.leader, 'p1');
  const prompt = writeCamp(v.soc.state, v.config, party, 2);
  assert.match(prompt, /THE PLAYER LEADS/);
  assert.ok(prompt.length < 22000, `${prompt.length}`);
  const code = (id: string) => codeOf(v.config, id);
  const reply = JSON.stringify({ campfire: 2, memory: 'They argued about the dark.', scene: {
    start: { lines: [[null, 'A fire.'], [code('p2'), 'Well.']], options: [{ say: 'Go.', to: 'end' }, { say: 'Stay.', to: 'end' }] },
    end: { lines: [[code('p3'), 'I am out.']], then: [{ do: 'leave', who: code('p3') }, { do: 'idea', who: code('p2'), goal: 'weapon', text: 'Find weapons.' }, { do: 'idea', who: code('p2'), goal: 'dance', text: 'No.' }, { do: 'back', who: code('p2') }, { do: 'kill', who: code('p2'), to: code('p3') }] },
  } });
  const camp = readCampReply(`Here you go:\n\`\`\`json\n${reply}\n\`\`\``, v.config, party, 2);
  assert.equal(camp.scene.start.lines[1].who, 'p2');
  assert.deepEqual(camp.scene.end.then.map((t) => t.do), ['leave', 'idea', 'back'], 'nobody dies at the fire');
  assert.throws(() => readCampReply(reply, v.config, party, 3), /night before day 2/);
  v.soc.gathered(camp.memory, ['Stay.'], camp.scene.end.then);
  assert.equal(v.m('p3').withPlayer, null);
  assert.equal(v.m('p2').withPlayer, 'follows');
  assert.deepEqual(v.soc.state.ideas.map((i) => [i.who, i.goal, i.backed]), [['p2', 'weapon', true]]);
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5'])!.ideas, v.soc.state.ideas);
  const trust = () => v.m('p2').bonds.p1.trust;
  v.m('p2').bonds.p1.trust = 60;
  v.soc.did('supplies');
  assert.equal(trust(), 60);
  v.soc.did('weapon');
  const after = trust();
  assert.ok(after > 62 && after < 66, 'listening pays off');
  v.soc.did('weapon');
  assert.equal(trust(), after, 'once');
  v.soc.gathered('', [], [{ do: 'idea', who: 'p2', to: null, effect: {}, goal: 'peace', text: 'Leave them alone.' }]);
  v.soc.hurt('p4', 'p1', true, v.m('p4'));
  assert.equal(v.soc.state.ideas[0].state, 'broken');
  assert.ok(trust() < 70, 'going against it does not');

  // Every built-in talk can be played to its end, with or without bad blood, whoever leads.
  for (const leader of ['p1', 'p2']) for (const sour of [null, ['p2', 'p3'], ['p3', 'p2'], ['p3', 'p1'], ['p2', 'p1']]) {
    const w = village(5);
    if (sour) w.m(sour[0]).bonds[sour[1]].guilt = 80;
    const members = [w.m('p2'), w.m('p3')];
    const found = grievances({ members, leader, player: 'p1' });
    assert.deepEqual(found.map((g) => [g.m.id, g.id]), sour ? [sour] : [], 'strangers are not at odds');
    const talk = plainCamp(w.soc.state, { members, leader, player: 'p1' }, 2, (id) => w.soc.name(id), (m) => w.soc.nerve(m), new Rng(3));
    const walk = (name: string, deep: number, left: string[]): void => {
      assert.ok(deep < 12, 'it ends');
      const node = talk.scene[name];
      assert.ok(node, `${name} exists`);
      for (const l of node.lines) assert.ok(!l.who || !left.includes(l.who), `${l.who} speaks after leaving in ${name}`);
      const gone = [...left, ...node.then.filter((t) => t.do === 'leave').map((t) => t.who)];
      for (const o of node.options) walk(o.to!, deep + 1, gone);
    };
    walk('start', 0, []);
    const leaves = Object.values(talk.scene).some((n) => n.then.some((t) => t.do === 'leave'));
    assert.equal(leaves, !!sour, 'nobody leaves without a reason');
    if (!sour) {
      const count = (...names: string[]) => names.reduce((n, k) => n + (talk.scene[k]?.lines.length ?? 0), 0);
      assert.ok(count('start', 'warm', 'chat') >= count('after', 'plan', 'do0'), 'at least half is just talking');
    }
    const text = writeCamp(w.soc.state, w.config, { members, leader, player: 'p1' }, 2);
    assert.equal(/THERE IS TENSION/.test(text), !!sour);
    assert.equal(/Nobody here holds anything serious/.test(text), !sour);
  }
});

test('whoever has a way into the tower climbs it, and only calls the ship late in the week', () => {
  for (const day of [2, 5]) {
    const v = village(3);
    v.quiet();
    v.g.day = day;
    v.g.story.gate = true;
    v.env.walled = false;
    v.soc.nav.reset();
    v.soc.state.tower = true;
    const door = over.portals.find((p) => over.buildings.get(p.zone.split(':')[1])?.kind === 'tower')!;
    Object.assign(v.m('p2'), { x: door.x, y: door.y + 120, food: 100, water: 100, temp: 0 });
    v.plan('p2', step('progress'), step('bunker', { until: 1440 }));
    const seen = new Set<string>();
    for (let i = 0; i < 120; i++) {
      v.run(0.5);
      if (v.m('p2').inside) seen.add(v.m('p2').inside!);
    }
    assert.ok([...seen].some((z) => z.endsWith(':top')), `went to ${[...seen]}`);
    assert.deepEqual(v.g.summoned, day >= 5 ? ['p2'] : []);
  }
});

test('somebody who leads you goes through a door only together with you', () => {
  const v = village(3);
  v.quiet();
  const door = over.portals.find((p) => ['home', 'house'].includes(over.buildings.get(p.zone.split(':')[1])?.kind ?? ''))!;
  const m = v.m('p2');
  Object.assign(m, { x: door.x, y: door.y + 60 });
  Object.assign(v.player, { x: door.x + 60, y: door.y + 80 });
  Object.assign(m.bonds.p1, { trust: 90, attachment: 60, relation: 'friendly' });
  assert.ok(v.soc.tag('p2', 'leads').yes);
  const asked: (string | null)[] = [];
  v.host.lead = (_, zone) => { asked.push(zone); if (asked.length > 3) v.player.zone = zone ?? 'over'; return asked.length > 3; };
  v.plan('p2', step('bunker', { until: 1200 }), step('bunker', { until: 1200 }));
  let inside = false;
  for (let i = 0; i < 80; i++) {
    v.run(0.5);
    if (m.inside) {
      inside = true;
      assert.ok(asked.length > 3);
    }
  }
  assert.ok(inside);
  assert.equal(m.withPlayer, 'leads', 'and stays with you');
});

test('agreeing to stick together really puts you in the same group', () => {
  const near = () => {
    const v = village(5);
    v.quiet();
    Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y });
    return v;
  };
  const a = near();
  assert.match(a.soc.join(a.m('p2')), /tagging along with P2/, 'whoever offers takes the lead');
  assert.equal(a.m('p2').withPlayer, 'leads');
  assert.match(a.soc.join(a.m('p3')), /joins your group/);
  assert.deepEqual([a.m('p3').party, a.soc.band().map((m) => m.id)], ['p2', ['p2', 'p3']]);
  assert.ok(a.soc.together('p3', 'p1') && a.soc.together('p3', 'p2') && !a.soc.together('p4', 'p1'));
  assert.equal(a.soc.join(a.m('p3')), '', 'nothing new the second time');
  const b = near();
  b.soc.join(b.m('p2'), 'follows');
  assert.match(b.soc.join(b.m('p3')), /P3 is following you/, 'you already have a group');
  // Somebody who follows another contestant brings you to them, along with everybody else there.
  const c = near();
  for (const id of ['p3', 'p4']) Object.assign(c.m(id), { party: 'p2' });
  assert.match(c.soc.join(c.m('p3')), /tagging along with P2/);
  assert.deepEqual(c.soc.band().map((m) => m.id).sort(), ['p2', 'p3', 'p4']);
});

test('everybody in your group is still there for the campfire in the morning', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const v = village(5, undefined, seed);
    v.quiet();
    v.soc.join(v.m('p2'), 'leads');
    for (const id of ['p3', 'p4']) Object.assign(v.m(id), { party: 'p2', moral: 70 });
    v.m('p2').moral = 70;
    v.g.day = 2;
    v.g.minutes = 480;
    v.soc.crow.state.dead = true; // nobody gets taken
    v.soc.dawn(seed);
    assert.deepEqual(v.soc.band().map((m) => m.id).sort(), ['p2', 'p3', 'p4']);
  }
});

test('whoever leads you waits inside until you can come along', () => {
  const v = village(3);
  v.quiet();
  const m = v.m('p2');
  v.soc.join(m, 'leads');
  m.inside = v.player.zone = 'in:x';
  v.m('p3').party = 'p2';
  v.m('p3').inside = 'in:x';
  let free = false;
  v.host.lead = () => free;
  v.plan('p2', step('bunker', { until: 481 }), step('explore'));
  v.run(5);
  assert.equal(m.inside, 'in:x');
  free = true;
  v.run(1);
  assert.deepEqual([m.inside, v.m('p3').inside], [null, null], 'and the rest of the group comes too');
});

test('nobody denies a killing you watched', () => {
  const v = village(5);
  v.quiet();
  const at = { x: v.m('p2').x, y: v.m('p2').y };
  Object.assign(v.player, { x: at.x + 60, y: at.y });
  v.soc.killed('p5', 'p2', 'dagger', at);
  assert.deepEqual(v.soc.questions(v.m('p2'), 'p5'), ['accused']);
  assert.ok(v.soc.questions(v.m('p3'), 'p5').length > 1, 'the others can be asked as before');
  for (const [moral, tries] of [[10, 5], [50, 5], [80, 5]]) {
    v.m('p2').moral = moral;
    for (let i = 0; i < tries; i++) assert.doesNotMatch(v.soc.question(v.m('p2'), 'p5', 'accused').says, /wasn't me|no idea|Drop it/);
  }
  assert.ok(!v.soc.state.log.some((e) => e.kind === 'lie'));
  assert.deepEqual(v.soc.askable(v.m('p2')), []);
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 2), /The player watched them kill c5 P5/);
  assert.ok(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5'])!.bodies[0].saw.includes('p1'));
});

test('contestants leave notes near where they slept', () => {
  const v = village(4);
  v.soc.settleNotes(SEED);
  const { state } = v.soc;
  const before = state.notes.length;
  const reply = JSON.stringify({ day: 2, notes: [{ by: 'c3', title: 'A page', text: 'I am P3. I saw P4 run.' }, { by: 'c1', title: 'Yours', text: 'No.' }], characters: { c2: day({}) } });
  for (let i = 0; i < 2; i++) applyReply(state, readReply(reply, state, v.config, 2, 'p1'), 2);
  assert.equal(state.lore, false, 'the ones about this place stay');
  assert.equal(state.notes.length, before + 1);
  v.soc.settleNotes(SEED);
  const n = state.notes.filter((x) => x.by === 'p3');
  assert.equal(n.length, 1, 'only once');
  assert.ok(dist({ x: n[0].x!, y: n[0].y! }, v.m('p3')) < 900);
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(state)), ['p1', 'p2', 'p3', 'p4'])!.notes, state.notes);
  // Without Claude they write about what they really know.
  state.ask = false;
  v.m('p2').met = ['wolf'];
  v.g.day = 2;
  v.soc.dawn(SEED);
  const own = state.notes.find((x) => x.by === 'p2');
  assert.match(own!.text, /P2[^]*wolf/);
});

test('campfire talks get longer with the group', () => {
  const sizes = [1, 2, 4, 6].map((n) => {
    const v = village(8);
    v.quiet();
    v.soc.join(v.m('p2'), 'follows');
    for (let i = 3; i < 2 + n; i++) v.soc.join(v.m(`p${i}`), 'follows');
    const party = { members: v.soc.band(), leader: 'p1', player: 'p1' };
    assert.equal(party.members.length, n);
    assert.match(writeCamp(v.soc.state, v.config, party, 2), new RegExp(`around ${lengthOf(n).join(' to ')} lines`));
    const talk = plainCamp(v.soc.state, party, 2, (id) => v.soc.name(id), (m) => v.soc.nerve(m), new Rng(4));
    return Object.values(talk.scene).reduce((s, x) => s + x.lines.length, 0);
  });
  assert.ok(sizes[3] > sizes[1] && lengthOf(6)[0] > lengthOf(2)[1], sizes.join());
});

test('people remember what they have told the player', () => {
  const v = village(5);
  v.quiet();
  const [m, other] = [v.m('p2'), v.m('p3')];
  Object.assign(v.player, { x: m.x + 60, y: m.y });
  Object.assign(m.bonds.p1, { relation: 'friendly', trust: 80, attachment: 60 });
  m.holder = 'p4';
  const first = v.soc.askKey(m).line;
  assert.match(first, /P4 has it/);
  assert.match(v.soc.askKey(m).line, /told you/, 'the second time it is no news');
  assert.equal(v.soc.state.heard.filter((x) => x.about === 'key:p4').length, 1);
  v.soc.hear('p3', '"Somebody was at my bag last night."');
  v.soc.replied('p3', 'It wasn\'t me.');
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 1), /Has already told the player:\n- Day 1, that P4 has the key/);
  v.soc.join(m, 'follows');
  v.g.day = 2;
  const prompt = writeCamp(v.soc.state, v.config, { members: v.soc.band(), leader: 'p1', player: 'p1' }, 2);
  assert.match(prompt, /Has already told the player:\n- Day 1, that P4 has the key/);
  assert.match(prompt, /WHAT THE PLAYER ALREADY KNOWS[^]*From c3 P3, day 1: "Somebody was at my bag last night\." The player answered: "It wasn't me\."/);
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5'])!.heard, v.soc.state.heard);
  assert.ok(other);
});

test('loners may leave at the campfire, as friends, and nobody walks off during the day', () => {
  const crew = (independence: number, attachment = 30) => {
    const v = village(5);
    v.quiet();
    for (const id of ['p2', 'p3']) {
      Object.assign(v.m(id), { x: v.player.x, y: v.player.y });
      v.soc.join(v.m(id), 'follows');
      Object.assign(v.m(id).bonds.p1, { trust: 60, attachment });
      wants(v.m(id), {}).independence = 10;
    }
    v.m('p2').independence = independence;
    v.g.day = 3;
    return v;
  };
  const nights = (v: ReturnType<typeof crew>) => Array.from({ length: 200 }, (_, seed) => v.soc.restless(seed)).filter((x) => x.includes('p2')).length;
  assert.equal(nights(crew(20)), 0);
  assert.equal(nights(crew(60)), 0);
  assert.equal(nights(crew(98)), 200, 'nothing about it is a roll of the dice');
  assert.equal(nights(crew(98, 95)), 0, 'it is harder to leave somebody you like');
  // Whoever is there for a reason stays, however much they like to be alone.
  const busy = crew(98);
  wants(busy.m('p2'), { survive: 'major' }, { moral: 60, nerve: 80 });
  for (const id of ['p1', 'p3']) busy.m('p2').views[id] = seems({ sharp: 70, good: 70 });
  assert.equal(nights(busy), 0);
  busy.m('p2').views.p1 = seems({ good: 5 });
  assert.equal(nights(busy), 200, 'unless the group is no good for that anymore');
  assert.equal(busy.soc.content(busy.m('p2')).who, 'p1');
  // Trust alone doesn't end it before the evening.
  const day = crew(95);
  Object.assign(day.player, { x: day.m('p4').x, y: day.m('p4').y });
  day.m('p2').bonds.p1.trust = 5;
  day.run(3);
  assert.equal(day.m('p2').withPlayer, 'follows');
  // The built-in talk, both ways.
  for (const [answer, fond] of [['bye', 30], ['asked', 95]] as const) {
    const v = crew(70, fond);
    v.m('p2').bonds.p1.trust = 80;
    const party = { members: v.soc.band(), leader: 'p1', player: 'p1', restless: ['p2'] };
    assert.match(writeCamp(v.soc.state, v.config, { ...party, reasons: { p2: { ok: false, why: 'aim', who: 'p1', miss: 10 } } }, 3), /c2 \(c1 gets in the way of what they want to do here\) has been thinking about going off alone/);
    const talk = plainCamp(v.soc.state, party, 3, (id) => v.soc.name(id), (m) => v.soc.nerve(m), new Rng(1));
    assert.equal(talk.scene.after.options[0].to, 'alone');
    v.soc.gathered(talk.memory, [], talk.scene[answer].then, ['p2']);
    const m = v.m('p2');
    assert.equal(m.withPlayer, answer === 'bye' ? null : 'follows');
    if (answer === 'bye') {
      assert.equal(m.bonds.p1.relation, 'friendly');
      assert.ok(m.bonds.p1.trust >= 80, 'no hard feelings');
      m.bonds.p1.attachment = 60;
      v.g.minutes = 839;
      const early = v.soc.tag('p2', 'follows');
      assert.equal(early.yes, false, 'they want the morning to themselves');
      assert.match(early.line, /afternoon/);
      v.g.minutes = 840;
      assert.equal(v.soc.tag('p2', 'follows').yes, true, 'from 2 PM on they can be asked again');
    } else assert.ok(m.independence! < 70);
  }
  // Claude can only move it a little.
  const v = crew(50);
  const reply = JSON.stringify({ day: 3, characters: { c2: { ...day3(), independence: 100 }, c3: { ...day3(), alone: true } } });
  for (let i = 0; i < 2; i++) applyReply(v.soc.state, readReply(reply, v.soc.state, v.config, 3, 'p1'), 3);
  assert.equal(v.m('p2').independence, 65);
});
const day3 = () => ({ plan: [{ do: 'explore', count: 2 }], talk: { start: { says: 'Hm.', options: [] } } });

test('some scenes happen to the whole group, and only while it is complete', () => {
  const v = village(7);
  v.quiet();
  for (const id of ['p2', 'p3']) v.soc.join(v.m(id), 'follows');
  const scene = { start: { lines: [['c2', 'Stop.'], ['c3', 'Why?'], ['c5', 'Because of me.']], options: [] } };
  const event = (title: string, cast: string[], more = {}) => ({ title, memory: 'x', place: 'grass', cast, scene, ...more });
  const letter = writeLetter(v.soc.state, v.config, 'p1', 1, undefined, placesOf(over, false));
  assert.match(letter, /TRAVELS WITH A GROUP: c2, c3\. Every one of today's events/);
  assert.doesNotMatch(letter.slice(letter.indexOf('\n\nEVENTS\n')), /"place":"\.\.\.","from"|"finds"/, 'nothing about places');
  assert.ok(!writeLetter(village(4).soc.state, v.config, 'p1', 1, undefined, placesOf(over, false)).includes('TRAVELS WITH A GROUP'));
  const reply = JSON.stringify({ day: 1, events: [event('All', ['c2', 'c5'], { group: true }), event('Others', ['c4', 'c5'])], characters: { c4: day3() } });
  applyReply(v.soc.state, readReply(reply, v.soc.state, v.config, 1, 'p1'), 1);
  const [all, others] = v.soc.state.events;
  assert.deepEqual([[...all.cast].sort(), all.group], [['p2', 'p3', 'p5'], ['p2', 'p3']], 'everybody is in it');
  assert.deepEqual(others.group, ['p2', 'p3'], 'even if Claude forgets about it');
  const spot = over.hexes.hexes.find((q) => q.biome === 'grass')!;
  const gather = () => { for (const m of v.soc.band()) Object.assign(m, { x: spot.x + 50, y: spot.y, inside: null }); };
  const at = () => v.soc.eventAt({ x: 1e6, y: 1e6 }, () => false)?.title ?? null;
  assert.ok(all.from >= 540);
  gather();
  v.g.minutes = all.from - 1;
  assert.equal(at(), null, 'not yet');
  v.g.minutes = all.from + 21;
  assert.equal(at(), 'All');
  v.soc.state.events = [all];
  const threat = v.host.threat;
  v.host.threat = (id) => (id === 'p3' ? {} as never : null);
  assert.equal(at(), null, 'it waits for the fight to end');
  v.host.threat = threat;
  assert.equal(at(), 'All');
  v.soc.join(v.m('p4'), 'follows');
  gather();
  assert.equal(at(), 'All', 'one more doesn\'t matter');
  v.soc.breakOff(v.m('p3'));
  assert.equal(at(), null, 'without everybody it doesn\'t happen, and nothing else takes its place');
  assert.deepEqual(v.soc.state.events, []);
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), v.config.contestants.map((c) => c.id), 'p1')!.events, v.soc.state.events);
  // Nearly all of them have somebody from outside in them, unless nobody is left.
  assert.match(letter, /1 to 3 contestants from outside the group/);
  const lonely = village(3);
  for (const id of ['p2', 'p3']) lonely.soc.join(lonely.m(id), 'follows');
  assert.match(writeLetter(lonely.soc.state, lonely.config, 'p1', 1, undefined, placesOf(over, false)), /Nobody outside the group is left/);
  const both = Array.from({ length: 400 }, (_, seed) => plotsFor(new Rng(seed), v.soc.state.minds, (id) => v.soc.name(id), 'p1', 4, ['p2', 'p4'])).flat().filter((e) => e.group);
  const share = both.filter((e) => e.cast.length > 2).length / both.length;
  assert.ok(share > 0.86 && share < 0.94, `${share}`);
  // The made-up ones.
  for (let seed = 1; seed < 40; seed++) {
    const plots = plotsFor(new Rng(seed), v.soc.state.minds, (id) => v.soc.name(id), 'p1', 4, ['p2', 'p4']);
    const mine = plots.filter((e) => e.group);
    assert.ok(mine.length >= 4 && mine.length <= 5 && plots.length === mine.length, `${mine.length}`);
    for (const e of plots) {
      assert.equal(['p2', 'p4'].every((id) => e.cast.includes(id)), !!e.group);
      for (const n of Object.values(e.scene)) for (const l of n.lines) assert.ok(!l.who || e.cast.includes(l.who));
    }
  }
});

test('the group at the fire wonders who has died and does not know who is out there', () => {
  const v = village(6);
  v.quiet();
  v.soc.join(v.m('p2'), 'leads');
  v.soc.join(v.m('p3'));
  const party = { members: v.soc.band(), leader: 'p2', player: 'p1' };
  assert.equal(party.members.length, 2);
  const region = () => 'in the forest';
  const write = () => writeCamp(v.soc.state, v.config, party, 2, region);
  Object.assign(v.m('p2').bonds.p4, { relation: 'friendly', attachment: 66 });
  v.m('p2').seen = { p4: { x: 0, y: 0, t: 1440 + 700, with: 1440 + 600 } };
  v.m('p3').dead.push('p6');
  delete v.m('p3').bonds.p6;
  // Four are left, and three sit here: p4 or p5.
  v.soc.state.alive = 4;
  const text = write();
  assert.match(text, /1 of these 2 must be dead/);
  assert.match(text, /P4: c2 P2 is on friendly terms with them, and travelled in the same group with them until day 1, 10:00 AM, and last saw them on day 1, 11:40 AM, in the forest\./);
  assert.match(text, /P5: nobody here can say/);
  assert.match(text, /SOMEBODY HAS DIED/);
  assert.doesNotMatch(text.split("# WHO ISN'T HERE")[1].split('\n#')[0], /P6/, 'one of them knows');
  const plain = JSON.stringify(plainCamp(v.soc.state, party, 2, (id) => v.soc.name(id), (m) => v.soc.nerve(m), new Rng(2)));
  assert.match(plain, /What if it's P4/);
  assert.match(plain, /look for P5 first and ask what happened to P4/);
  // Nobody else is left, or nobody is missing.
  v.soc.state.alive = 3;
  assert.match(write(), /all of these must be dead/);
  v.soc.state.alive = 5;
  assert.match(write(), /All of these are still alive/);
  assert.doesNotMatch(write(), /SOMEBODY HAS DIED/);
  // Who travelled with whom is remembered after they part.
  Object.assign(v.m('p3'), { x: v.m('p2').x + 40, y: v.m('p2').y });
  v.run(3);
  const until = v.m('p2').seen.p3.with;
  assert.ok(until);
  v.soc.breakOff(v.m('p3'));
  Object.assign(v.m('p2').bonds.p3, { relation: 'neutral' });
  v.m('p3').party = null;
  v.g.minutes += 60;
  v.run(3);
  assert.equal(v.m('p2').seen.p3?.with, until);
  assert.equal(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])!.minds.find((m) => m.id === 'p2')!.seen.p3.with, until);
});

test('a dead companion is still remembered as one', () => {
  const v = village(5);
  v.quiet();
  v.soc.join(v.m('p2'), 'leads');
  v.soc.join(v.m('p3'));
  for (const [i, id] of ['p2', 'p3', 'p4'].entries()) Object.assign(v.m(id), { x: v.m('p2').x + i * 40, y: v.m('p2').y });
  Object.assign(v.m('p2').bonds.p3, { attachment: 45 });
  v.run(6);
  v.soc.breakOff(v.m('p3'));
  Object.assign(v.m('p3'), { party: null });
  v.run(6);
  const notes = (id: string) => [...v.m(id).past, ...v.m(id).today].map((n) => n.text).join(' ');
  assert.match(notes('p2'), /Stopped travelling together with P3\./);
  v.soc.hurt('p2', 'p3', true, v.m('p2'));
  v.soc.killed('p3', 'p1', 'sword', v.m('p2'));
  assert.match(notes('p2'), /Saw P1 kill P3, who had started it by attacking them/);
  assert.match(v.soc.state.log.at(-1)!.text, /started it by attacking P2/);
  assert.equal(v.m('p2').lost.p3.attachment > 0 && v.m('p2').lost.p3.with !== undefined, true);
  const party = { members: v.soc.band(), leader: 'p2', player: 'p1' };
  const text = writeCamp(v.soc.state, v.config, party, 2);
  assert.match(text, /P3 \(they think on day 1\) \[[a-z]+ to them at the end, attachment \d+, travelled in the same group until day 1/);
  assert.match(text, /A former companion/);
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5'])!.minds.find((m) => m.id === 'p2')!.lost, v.m('p2').lost);
});

test('scenes of the group also happen down in the depths', () => {
  const v = village(4);
  v.quiet();
  v.g.story.opened = true;
  v.soc.join(v.m('p2'), 'follows');
  const e = { title: 'T', memory: 'M', group: ['p2'], from: v.host.minutes(), cast: ['p2'], scene: { start: { lines: [], then: [], options: [] } } } as any;
  v.soc.state.events = [e];
  const p = { x: 0, y: 0 };
  const at = (zone: string, inside: string | null) => {
    const me = { ...v.host.player(), zone };
    Object.assign(v.host, { player: () => me });
    v.m('p2').inside = inside;
    return v.soc.eventAt(p, () => false);
  };
  assert.equal(at('depths:2', 'depths:2'), e);
  assert.equal(at('depths:2', 'depths:1'), null, 'still on the stairs');
  for (const n of [1, 3, 5]) {
    const tunnel = (q: { x: number; y: number }) => Math.abs(q.y) < 45;
    const spots = squeeze(p, n, tunnel, () => true)?.spots;
    assert.ok(spots && spots.length === n && spots.every(tunnel));
  }
});

test('whoever is down in the depths stays there after a talk', () => {
  const setup = (...steps: Step[]) => {
    const v = village(4);
    v.quiet();
    v.g.story.opened = true;
    for (const id of ['p2', 'p3']) Object.assign(v.m(id), { inside: 'depths:3', food: 90, water: 90, foods: 1, drinks: 1 });
    v.plan('p3', step('descend'));
    v.plan('p2', ...steps, step('descend'));
    return v;
  };
  const v = setup(step('approach', { who: 'p3', about: 'murder' }), step('gather', { what: 'lowest' }));
  v.run(60);
  assert.deepEqual([v.m('p2').step, v.m('p2').inside, v.m('p3').inside], [2, 'depths:3', 'depths:3']);
  // Somebody one level up is worth the stairs, somebody outside isn't.
  const w = setup(step('approach', { who: 'p3', about: 'murder' }));
  w.m('p3').inside = 'depths:2';
  w.plan('p3', step('bunker', { until: 1440 }));
  w.run(12);
  assert.equal(w.m('p2').step, 1);
  assert.ok(w.m('p2').inside?.startsWith('depths'));
  const x = setup(step('approach', { who: 'p4', about: 'ally' }));
  x.run(5);
  assert.deepEqual([x.m('p2').step, x.m('p2').inside], [1, 'depths:3']);
  // Thirst is.
  const y = setup(step('gather', { what: 'water' }));
  Object.assign(y.m('p2'), { water: 20, drinks: 0 });
  y.run(15);
  assert.equal(y.m('p2').inside, null);
});

test('they walk to the door while somebody can see them', () => {
  const v = village(3);
  v.quiet();
  const house = over.portals.find((p) => over.buildings.get(p.zone.split(':')[1])?.kind === 'house')!;
  const m = v.m('p2');
  const go = (moves: boolean) => {
    const f = { x: 0, y: 0, slots: m.slots, slot: 0, infected: null, hp: 100 };
    Object.assign(m, { x: house.x, y: house.y, inside: house.zone, food: 100, water: 100 });
    v.plan('p2', step('explore', { until: 1 }), step('bunker', { until: 1440 }));
    Object.assign(v.host, { fighter: (id: string) => (id === 'p2' && m.inside ? f : null), door: () => ({ x: 300, y: 0 }) });
    let secs = 0;
    for (; m.inside && secs < 60; secs += TICK) {
      v.run(TICK);
      if (moves) f.x += 15;
    }
    return { secs, x: f.x };
  };
  assert.ok(go(true).x > 250, 'all the way');
  const stuck = go(false);
  assert.ok(stuck.secs > 4 && stuck.secs < 8, `gave up after ${stuck.secs}`);
});

test('the campfire knows how the plans of the day went', () => {
  const v = village(6);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x, y: v.m('p2').y });
  v.soc.join(v.m('p2'), 'follows');
  v.soc.gathered('', [], [{ do: 'idea', who: 'p2', to: null, effect: {}, goal: 'recruit', text: 'Get somebody else to join.' }]);
  const night = () => {
    const party = { members: v.soc.band(), leader: v.soc.leader()?.id ?? 'p1', player: 'p1' };
    return { prompt: writeCamp(v.soc.state, v.config, party, v.g.day), plain: JSON.stringify(plainCamp(v.soc.state, party, v.g.day, (id) => v.soc.name(id), (m) => v.soc.nerve(m), new Rng(2)).scene.back ?? null) };
  };
  wants(v.m('p4'), {});
  Object.assign(v.m('p4').bonds.p1, { trust: 0 });
  assert.equal(v.soc.tag('p4', 'follows').yes, false);
  v.g.day = 2;
  v.soc.dawn(SEED);
  const first = night();
  assert.match(first.prompt, /P2 suggested: Get somebody else to join\.[^\n]*didn't fully come off\. What happened: [^\n]*P4 didn't want to travel with the group, and said: /);
  assert.match(first.plain, /Get somebody else to join[^]*P4 didn't want to travel with the group, and said: /);
  // Nobody even tried.
  v.soc.gathered('', [], [{ do: 'idea', who: 'p2', to: null, effect: {}, goal: 'weapon', text: 'Find weapons.' }]);
  v.g.day = 3;
  v.soc.dawn(SEED);
  assert.match(night().prompt, /Find weapons\.[^\n]*Nobody even tried/);
  // Somebody else leads, and has a plan of their own.
  const w = village(6);
  w.quiet();
  w.soc.join(w.m('p2'), 'leads');
  w.soc.gathered('', [], [{ do: 'plan', who: 'p2', to: null, effect: {}, text: 'We look for P3.' }]);
  Object.assign(w.player, { x: w.m('p2').x, y: w.m('p2').y });
  Object.assign(w.m('p3'), { x: w.m('p2').x + 40, y: w.m('p2').y });
  w.m('p3').bonds.p2.trust = 0;
  w.plan('p2', step('approach', { who: 'p3', about: 'ally' }), step('hunt', { who: 'p4', until: 1000 }), step('gather', { what: 'food' }));
  w.run(3);
  assert.equal(w.m('p2').plan[0].end, 'P3 refused');
  w.g.day = 2;
  w.soc.dawn(SEED);
  const party = { members: w.soc.band(), leader: 'p2', player: 'p1' };
  const prompt = writeCamp(w.soc.state, w.config, party, 2);
  assert.match(prompt, /it was settled: We look for P3\./);
  assert.match(prompt, /talk to P3 and get them to join: P3 refused/);
  assert.match(prompt, /kill P4: [^\n]*wouldn't admit/);
  assert.match(prompt, /find food: Never got around to it/);
  const said = JSON.stringify(plainCamp(w.soc.state, party, 2, (id) => w.soc.name(id), (m) => w.soc.nerve(m), new Rng(2)).scene);
  assert.ok(said.includes('P3 refused') && !said.includes('kill P4'));
});

test('contestants don\'t get caught at borders', () => {
  const env = new ZoneEnv(over);
  env.walled = true;
  const nav = new Nav(env, over);
  const shut = (p: Vec) => { const hex = over.hexes.at(p.x, p.y); return !hex || hex.biome === 'white' || over.sealed.has(hex.index); };
  const spots = over.arrive.filter((p) => !shut(p));
  for (const a of spots) {
    for (const b of spots) {
      const s = nav.search(a, b);
      while (!s.done) s.run(500);
      for (const [i, q] of s.path.entries()) {
        const from = i ? s.path[i - 1] : a;
        const n = Math.ceil(dist(from, q) / 30);
        for (let k = 0; k <= n; k++) assert.ok(!shut({ x: from.x + ((q.x - from.x) * k) / n, y: from.y + ((q.y - from.y) * k) / n }), 'no path cuts across the white or the wall');
      }
    }
  }
  // Somebody they could never get to isn't worth walking into a wall for.
  const v = village(4);
  v.quiet();
  const hex = over.hexes.hexes.find((q) => q.biome === 'white')!;
  Object.assign(v.player, { x: hex.x, y: hex.y });
  v.m('p2').seen.p1 = { x: hex.x, y: hex.y, t: 1440 + 480 };
  v.plan('p2', step('approach', { who: 'p1' }));
  const at = { x: v.m('p2').x, y: v.m('p2').y };
  v.run(20);
  const r = v.soc.run(v.m('p2'));
  assert.ok(!r.dest || !shut(r.dest));
  assert.ok(dist(at, v.m('p2')) > 0);
});

const oneLeader = (v: ReturnType<typeof village>) => {
  const { minds } = v.soc.state;
  assert.ok(minds.filter((m) => m.withPlayer === 'leads').length <= 1);
  for (const m of minds) {
    const lead = m.party && v.m(m.party);
    if (lead) assert.ok(!lead.party && lead.withPlayer !== 'follows', `${m.id} follows ${lead.id}, who follows somebody else`);
    if (v.soc.leader()) assert.notEqual(m.withPlayer, 'follows');
  }
};

test('leaders decide who joins, and every group has one leader', () => {
  const near = (n = 7) => {
    const v = village(n);
    v.quiet();
    Object.assign(v.player, { x: v.m('p2').x + 60, y: v.m('p2').y });
    for (const m of v.soc.state.minds) {
      wants(m, {}).independence = 50;
      Object.assign(m.bonds.p1, { trust: 70, attachment: 40, relation: 'friendly' });
      if (m.bonds.p2) m.bonds.p2.trust = 60;
    }
    return v;
  };
  // You follow p2, and p3 would come along.
  for (const [trust, yes] of [[60, true], [0, false]] as const) {
    const v = near();
    v.soc.join(v.m('p2'), 'leads');
    v.m('p2').bonds.p3.trust = trust;
    if (!yes) Object.assign(v.m('p2').bonds.p1, { trust: 45, attachment: 0 });
    const r = v.soc.tag('p3', 'follows');
    assert.equal(r.yes, yes);
    assert.deepEqual(r.voices.map((x) => x.id), ['p2'], 'p2 is asked either way');
    assert.equal(v.m('p3').party, yes ? 'p2' : null);
    oneLeader(v);
  }
  // Your word counts for something, and the leader isn't bothered if they say no themselves.
  const a = near();
  a.soc.join(a.m('p2'), 'leads');
  Object.assign(a.m('p2').bonds.p3, { trust: 30 });
  a.m('p2').bonds.p1.trust = 20;
  const against = a.soc.lets(a.m('p2'), 'p3');
  assert.deepEqual([against.ok, against.why], [false, 'cold']);
  assert.equal(a.soc.vouched(a.m('p2'), against, 'p1', 'p3'), false);
  a.m('p2').bonds.p1.trust = 95;
  assert.equal(a.soc.vouched(a.m('p2'), against, 'p1', 'p3'), true);
  // So does a follower's, but only for somebody they really want there.
  a.m('p4').party = 'p2';
  Object.assign(a.m('p2').bonds.p4, { trust: 90, attachment: 50 });
  assert.equal(a.soc.vouched(a.m('p2'), against, 'p4', 'p3'), false);
  a.m('p4').bonds.p3.attachment = 40;
  assert.equal(a.soc.vouched(a.m('p2'), against, 'p4', 'p3'), true);
  Object.assign(a.m('p2').bonds.p3, { relation: 'hostile' });
  assert.equal(a.soc.vouched(a.m('p2'), a.soc.lets(a.m('p2'), 'p3'), 'p1', 'p3'), false, 'nobody can talk them into that');
  Object.assign(a.m('p3').bonds.p2, { relation: 'hostile' });
  assert.deepEqual([a.soc.tag('p3', 'follows').yes, a.soc.tag('p3', 'follows').voices.length], [false, 0]);
  // Somebody from another group asks their own leader first.
  for (const [independence, yes] of [[30, true], [100, false]] as const) {
    const v = near();
    v.m('p4').bonds.p1.attachment = 10; // not somebody who would plead for you
    for (const id of ['p4', 'p5']) v.m(id).party = 'p3';
    Object.assign(v.m('p3'), { independence });
    Object.assign(v.m('p3').bonds.p1, { trust: 55, attachment: 15 });
    v.soc.join(v.m('p2'), 'follows');
    const r = v.soc.tag('p4', 'follows');
    assert.equal(r.yes, yes);
    assert.match(r.line, /ask P3/);
    assert.deepEqual(v.soc.band().map((m) => m.id).sort(), yes ? ['p2', 'p3', 'p4', 'p5'] : ['p2']);
    if (yes) assert.ok(v.soc.band().every((m) => m.withPlayer === 'follows' && !m.party), 'you lead them all');
    else assert.equal(v.m('p4').party, 'p3');
    oneLeader(v);
  }
  // Two groups with leaders of their own.
  const b = near(8);
  b.m('p5').party = 'p2';
  b.soc.join(b.m('p2'), 'leads');
  b.m('p4').party = 'p3';
  Object.assign(b.m('p2').bonds.p3, { trust: 70, attachment: 30 });
  Object.assign(b.m('p3').bonds.p2, { trust: 70, attachment: 30 });
  Object.assign(b.m('p4').bonds.p2, { relation: 'hostile' });
  b.m('p3').independence = 20;
  const r = b.soc.tag('p3', 'follows');
  assert.ok(r.yes);
  assert.deepEqual(r.voices.map((x) => x.id), ['p2'], 'the leader who stays the leader decides');
  assert.equal(b.soc.leader()?.id, 'p2');
  assert.deepEqual([b.m('p3').party, b.m('p4').party, b.m('p5').party], ['p2', null, 'p2'], 'nobody is made to follow an enemy');
  oneLeader(b);
  // Tagging along with somebody brings your own people.
  const c = near();
  c.soc.join(c.m('p2'), 'follows');
  assert.ok(c.soc.tag('p3', 'leads').yes);
  assert.deepEqual([c.soc.leader()?.id, c.m('p2').party, c.m('p2').withPlayer], ['p3', 'p3', null]);
  oneLeader(c);
  // Two groups can become one under either leader, as long as the other one wants that.
  for (const [how, likes] of [['follows', true], ['leads', true], ['leads', false]] as const) {
    const d = near();
    d.soc.join(d.m('p2'), 'follows');
    d.m('p4').party = 'p3';
    Object.assign(d.m('p3').bonds.p1, likes ? { trust: 70, attachment: 30 } : { relation: 'hostile' });
    Object.assign(d.m('p4').bonds.p1, { trust: 70, attachment: 30 });
    const got = d.soc.tag('p4', how);
    assert.equal(got.yes, likes);
    assert.deepEqual(d.soc.band().map((m) => m.id).sort(), likes ? ['p2', 'p3', 'p4'] : ['p2']);
    assert.equal(d.soc.leader()?.id ?? 'p1', how === 'leads' && likes ? 'p3' : 'p1');
    assert.equal(d.m('p2').today.some((n) => n.text.startsWith('Their group joined up')), how === 'leads' && likes);
    oneLeader(d);
  }
  // With somebody else in charge of the player's group, that one has to want it as well.
  for (const likes of [true, false]) {
    const e = near();
    e.soc.join(e.m('p2'), 'leads');
    Object.assign(e.m('p2').bonds.p3, likes ? { trust: 70, attachment: 30 } : { relation: 'hostile' });
    Object.assign(e.m('p3').bonds.p2, { trust: 70, attachment: 30 });
    Object.assign(e.m('p3').bonds.p1, { trust: 70, attachment: 30 });
    const got = e.soc.tag('p3', 'leads');
    assert.deepEqual([got.yes, e.soc.leader()?.id, got.voices[0]?.id], likes ? [true, 'p3', undefined] : [false, 'p2', 'p2']);
    oneLeader(e);
  }
  // Chains and circles in older saves get sorted out.
  const d = near(8);
  Object.assign(d.m('p2'), { withPlayer: 'leads' });
  Object.assign(d.m('p3'), { withPlayer: 'follows' });
  d.m('p4').party = 'p3';
  Object.assign(d.m('p5'), { party: 'p6' });
  Object.assign(d.m('p6'), { party: 'p7' });
  Object.assign(d.m('p7'), { party: 'p6' });
  d.run(0.25);
  oneLeader(d);
  assert.deepEqual([d.m('p3').party, d.m('p4').party], ['p2', 'p2']);
});

test('groups of contestants merge behind one leader, and bring newcomers to you', () => {
  const make = () => {
    const v = village(7);
    v.quiet();
    for (const m of v.soc.state.minds) {
      wants(m, {}).independence = 40;
      for (const b of Object.values(m.bonds)) Object.assign(b, { trust: 70, attachment: 40 });
    }
    return v;
  };
  const v = make();
  v.m('p3').party = 'p2';
  v.m('p5').party = 'p4';
  v.soc.meet(v.m('p3'), v.m('p5'), step('approach', { who: 'p5', about: 'ally', outcome: 'accept' }));
  oneLeader(v);
  assert.equal(v.soc.crew('p2').length, 4);
  const w = make();
  w.m('p3').party = 'p2';
  w.m('p2').bonds.p4.trust = 0;
  w.m('p2').bonds.p4.attachment = 0;
  Object.assign(w.m('p2').bonds.p3, { trust: 45, attachment: 10 });
  w.soc.meet(w.m('p3'), w.m('p4'), step('approach', { who: 'p4', about: 'ally', outcome: 'accept' }));
  assert.deepEqual([w.m('p3').party, w.m('p4').party], ['p2', null], 'their leader was against it');
  // You lead, so you are the one to ask.
  const x = make();
  x.soc.join(x.m('p2'), 'follows');
  x.soc.meet(x.m('p4'), x.m('p2'), step('approach', { who: 'p2', about: 'ally', outcome: 'accept' }));
  assert.equal(x.m('p4').party, null);
  assert.ok(x.m('p4').plan.some((s) => s.who === 'p1' && s.about === 'ally'));
});

test('nobody strays far from whoever they follow', () => {
  const v = village(4);
  v.quiet();
  const [m, p] = [v.m('p2'), v.player];
  Object.assign(p, { x: m.x, y: m.y });
  v.soc.join(m, 'follows');
  Object.assign(m, { x: p.x + 330, y: p.y });
  const r = v.soc.run(m);
  Object.assign(v.m('p3'), { x: m.x + 250, y: m.y });
  Object.assign(r, { foe: 'p3', foeT: 30 });
  m.x = p.x + 660;
  v.run(0.25);
  assert.equal(r.foe, 'p3', 'still on the screen');
  m.x = p.x + 720;
  v.run(0.25);
  assert.equal(r.foe, null, 'lets them go');
  Object.assign(v.m('p3'), { x: p.x + 5000 });
  v.run(5);
  assert.ok(dist(m, p) < 200, `${dist(m, p)}`);
  assert.ok(!v.soc.tug('p2', { x: p.x + 600, y: p.y }));
  assert.ok(beyond({ x: 0, y: 400 }, { x: 0, y: 0 }) > 0, 'the screen isn\'t as high as it is wide');
  v.host.reach = () => ({ x: 900, y: 380 });
  assert.equal(beyond({ x: 800, y: 0 }, { x: 0, y: 0 }, v.host.reach()), 0);
  assert.ok(!v.soc.tug('p2', { x: p.x + 200, y: p.y }));
  // A contestant following another one keeps up as well.
  Object.assign(v.m('p3'), { x: over.start.x, y: over.start.y });
  v.soc.moved(v.m('p3'));
  v.m('p4').party = 'p3';
  Object.assign(v.m('p4'), { x: v.m('p3').x + 700, y: v.m('p3').y });
  v.run(8);
  assert.ok(dist(v.m('p3'), v.m('p4')) < 380);
});

test('being liked takes days', () => {
  const v = village(3);
  v.quiet();
  const m = v.m('p2');
  const talk = { start: { says: 'Hm.', options: Array.from({ length: 8 }, (_, i) => ({ say: `Nice ${i}`, to: null, effect: { trust: 30, attachment: 30 }, act: null, found: null })) } };
  const sum = () => m.bonds.p1.trust + m.bonds.p1.attachment;
  const before = sum();
  talk.start.options.forEach((_, i) => v.soc.answer(m, 'start', i, talk));
  const first = sum() - before;
  assert.ok(first > 7 && first < 11, `${first}`);
  assert.ok(m.bonds.p1.relation === 'neutral');
  v.g.day = 2;
  v.soc.answer(m, 'start', 0, talk);
  assert.ok(sum() - before > first, 'and tomorrow is another day');
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3'], 'p1')!.minds[0].charm, m.charm);
  // Claude can't change that overnight, except for people who know each other from before.
  const bonds = (day: number) => readReply(JSON.stringify({ day, characters: { c3: { ...day3(), bonds: { c1: ['friendly', 80, 95, 0, 0] } } } }), v.soc.state, v.config, day, 'p1');
  for (let i = 0; i < 2; i++) applyReply(v.soc.state, bonds(2), 2);
  assert.deepEqual([v.m('p3').bonds.p1.trust, v.m('p3').bonds.p1.attachment], [55, 10]);
  v.m('p3').planned = 0;
  applyReply(v.soc.state, bonds(1), 1);
  assert.equal(v.m('p3').bonds.p1.trust, 95);
});

test('the scenes are spread over the day', () => {
  const e = (from: number, group = true) => ({ title: 't', memory: '', from, cast: ['p2'], scene: {}, ...(group ? { group: ['p2'] } : {}) }) as GameEvent;
  const out = schedule([e(0), e(0, false), e(600), e(610)]);
  const times = out.map((x) => x.from).sort((a, b) => a - b);
  assert.ok(times[0] >= 540 && times.every((at, i) => !i || at - times[i - 1] >= 90), times.join());
  assert.deepEqual(schedule(out), out);
});

test('ant lions are given a wide berth', () => {
  for (const hurt of [false, true]) {
    const v = village(3);
    v.quiet();
    const m = v.m('p2');
    Object.assign(m, { x: 0, y: 0 });
    const world = new World(1e6, 1e6);
    world.env = { clear: () => true, cast: () => 1, depth: () => 0, drift: () => ({ x: 0, y: 0 }), confine: () => {} } as never;
    const lion = wake(world, { id: 'l', x: 300, y: 0, kind: 'antlion' }, () => 0.5);
    lion.me.hidden = false;
    const me = wake(world, { id: 'c:p2', x: 0, y: 0, kind: 'contestant' }, () => 0.5, 'sword');
    me.me.hp = hurt ? 30 : 100;
    v.host.threat = (id) => (id === 'p2' && dist(me.me, lion.me) < 460 ? lion.me : null);
    v.host.danger = () => false;
    const r = v.soc.run(m);
    r.path = [{ x: 900, y: 0 }];
    let close = 1e9;
    for (let t = 0; t < 8; t += 1 / 60) {
      const intents = new Map([[me.me.id, v.soc.intent('p2', world, me.brain!, 1 / 60, [])]]);
      world.step(1 / 60, intents);
      if (t > 1.5) close = Math.min(close, dist(me.me, lion.me));
    }
    assert.ok(close > 330 && me.me.x > 500, `goes around it: ${close}, ${me.me.x}`);
    assert.equal(lion.me.hp, lion.me.maxHp);
    // Something else that is after them still gets fought.
    const wolf = wake(world, { id: 'w', x: me.me.x + 60, y: me.me.y, kind: 'wolf' }, () => 0.5);
    v.host.hunters = (id) => (id === 'p2' ? [lion.me, wolf.me] : []);
    v.host.threat = (id) => (id === 'p2' ? lion.me : null);
    v.soc.intent('p2', world, me.brain!, 1 / 60, []);
    assert.equal(r.strike, 0);
  }
  // Nobody runs up to one to save somebody either.
  const v = village(4);
  v.quiet();
  const [a, b] = [v.m('p2'), v.m('p3')];
  const at = over.arrive[over.hexes.hexes.findIndex((q) => q.biome === 'grass')];
  Object.assign(a, { hero: 100, hp: 100, x: at.x, y: at.y });
  Object.assign(b, { x: a.x + 200, y: a.y });
  a.bonds.p3.relation = 'friendly';
  for (const kind of ['antlion', 'wolf'] as const) {
    const world = new World(1e6, 1e6);
    const beast = wake(world, { id: 'b', x: b.x + 100, y: b.y, kind }, () => 0.5).me;
    beast.hidden = false;
    const people = new Map([a, b].map((m) => [m.id, wake(world, { id: `c:${m.id}`, x: m.x, y: m.y, kind: 'contestant' }, () => 0.5).me]));
    Object.assign(v.host, { fighter: (id: string) => people.get(id) ?? null, prey: () => ['p3'], wounded: () => true, threat: (id: string) => (id === 'p3' ? beast : null), hunters: (id: string) => (id === 'p3' ? [beast] : []) });
    v.run(1.5);
    assert.equal(!!v.soc.run(a).help, kind === 'wolf', kind);
  }
});

test('whoever looks for a cure goes through the houses, and after zombies that are close', () => {
  const setup = () => {
    const v = village(3);
    v.quiet();
    const m = v.m('p2');
    const at = over.arrive[over.hexes.hexes.findIndex((q) => q.biome === 'newtown')];
    Object.assign(m, { ...at, food: 100, water: 100, foods: 5, drinks: 5, hp: 100, mind: 100 });
    m.slots[0] = { ...m.slots[0], id: 'sword' };
    m.bonds.p1.attachment = 100;
    return { v, m, at };
  };
  // For the player: they go in together, and the cure changes hands right away.
  const a = setup();
  Object.assign(a.m, { withPlayer: 'leads', hero: 100, moral: 100 });
  Object.assign(a.v.player, a.at);
  const been: string[] = [];
  const given: string[] = [];
  let sick: number | null = 150;
  a.v.host.needs = () => ({ food: 100, water: 100, temp: 0, mind: 100, hp: 100, infected: sick, own: [] });
  a.v.host.hand = (_, want) => { given.push(want); sick = null; };
  a.v.host.lead = (_, zone) => { a.v.player.zone = zone ?? 'over'; if (zone) been.push(zone); return true; };
  for (let t = 0; t < 200 && sick !== null; t++) {
    a.v.run(1);
    if (a.v.player.zone === 'over') Object.assign(a.v.player, { x: a.m.x, y: a.m.y });
  }
  assert.deepEqual(given, ['cure']);
  assert.ok(been.length > 1 && been.every((z) => z.startsWith('in:')), been.join());

  // A zombie nearby may carry one. One that is far away isn't worth the walk.
  for (const far of [false, true]) {
    const b = setup();
    const slain: string[] = [];
    b.v.host.sick = () => (slain.length ? [] : [{ id: 'z', kind: 'zombie', x: b.at.x + (far ? 2600 : 250), y: b.at.y }]);
    b.v.host.slain = (id) => slain.push(id);
    b.m.infected = 190;
    b.v.run(25);
    assert.deepEqual(slain, far ? [] : ['z']);
  }
});

test('whoever leads you wakes up in the same building, and takes you outside with them', () => {
  const v = village(4);
  const m = v.m('p2');
  const home = over.portals.find((p) => over.buildings.get(p.zone.split(':')[1])?.kind === 'house')!;
  const upstairs = home.zone.replace(/0$/, '1');
  Object.assign(m, { x: home.x, y: home.y, inside: home.zone, withPlayer: 'leads' });
  Object.assign(v.m('p3'), { x: home.x, y: home.y, inside: home.zone });
  Object.assign(v.player, { x: 0, y: 0, zone: upstairs });
  const led: (string | null)[] = [];
  v.host.lead = (_, zone) => { led.push(zone); v.player.zone = zone ?? 'over'; return true; };
  v.g.day = 2;
  v.g.minutes = 480;
  v.soc.dawn(SEED);
  assert.equal(m.inside, upstairs);
  assert.equal(v.m('p3').inside, null, 'strangers start the day outside');
  v.plan('p2', step('gather', { what: 'food', until: 1200 }), step('bunker', { until: 1440 }));
  v.run(3);
  assert.deepEqual([m.inside, led], [upstairs, []], 'not right away');
  v.run(4);
  assert.deepEqual([m.inside, led, v.player.zone], [null, [null], 'over']);
});

test('the heartbeat only tells them the area, and they search the rest themselves', () => {
  const area = (biome: string) => over.hexes.hexes.findIndex((q) => q.biome === biome);
  const doors = (hex: number, kind: RegExp) => over.portals.filter((p) => over.hexes.locate(p.x, p.y).hex.index === hex && kind.test(p.zone));
  const setup = (biome: string, from: number, why: 'game' | 'grudge' | null = null, zone: string | null = null) => {
    const v = village(4);
    v.quiet();
    const hex = area(biome);
    const mid = over.arrive[hex];
    const [m, o] = [v.m('p2'), v.m('p3')];
    Object.assign(m, { x: mid.x + from, y: mid.y, water: 100, food: 100, foods: 9, drinks: 9, moral: 50 });
    Object.assign(v.m('p4'), { x: -90000 });
    const door = over.portals.find((p) => p.zone === zone);
    Object.assign(o, { x: door?.x ?? mid.x - 700, y: door?.y ?? mid.y, inside: zone, food: 100, water: 100, foods: 9, drinks: 9 });
    o.plan = [step('bunker', { until: 1440 })];
    v.soc.run(o).chat = 'p2'; // stays put
    v.plan('p2', why ? step('hunt', { who: 'p3', why }) : step('approach', { who: 'p3', about: 'pester' }), step('bunker', { until: 1440 }));
    const been = new Set<string>();
    const go = (secs: number, until: () => boolean = () => false) => {
      for (let t = 0; t < secs && !until(); t += TICK) {
        Object.assign(m, { hp: Math.max(m.hp, 90), food: 100, water: 100, mind: 100, temp: 0 });
        v.run(TICK);
        if (m.inside) been.add(m.inside);
      }
    };
    return { v, m, o, been, go, hex };
  };

  // Too far away to see: no straight line to them, only the area.
  const a = setup('grass', 0);
  a.go(TICK * 2);
  assert.ok(dist(a.v.soc.run(a.m).dest!, a.o) > 100);
  assert.equal(a.v.soc.run(a.m).comb?.hex, a.hex);
  assert.equal(a.v.soc.run(a.m).comb?.indoors, false);
  // They jog there, also with the player in tow, and whoever follows them keeps up when they run.
  const pace = (id: string) => (a.v.soc as unknown as { pace: (m: unknown) => number }).pace(a.v.m(id));
  const r = a.v.soc.run(a.m);
  const jog = pace('p2');
  a.m.withPlayer = 'leads';
  assert.equal(pace('p2'), jog);
  r.jog = undefined;
  assert.ok(Math.abs(jog / pace('p2') - 1.4) < 0.01);
  Object.assign(a.v.m('p4'), { party: 'p2', x: a.m.x - 300, y: a.m.y });
  r.chase = a.v.soc.clock;
  assert.equal(pace('p4'), pace('p2'));
  Object.assign(a.v.m('p4'), { party: null, x: -90000 });
  Object.assign(r, { chase: undefined });
  a.m.withPlayer = null;

  // In one of the houses: they go through them until they are in the right one.
  const homes = doors(area('newtown'), /^in:/);
  const b = setup('newtown', 0, null, [...homes].sort((p, q) => dist(p, over.arrive[area('newtown')]) - dist(q, over.arrive[area('newtown')]))[4].zone);
  b.go(400, () => b.m.step > 0);
  assert.equal(b.m.step, 1, 'found them');
  assert.ok(b.been.size > 1 && [...b.been].every((z) => z.startsWith('in:')), [...b.been].join());

  // Nobody goes in with the creatures for a chat, or for the sake of the game. A grudge is something else, and even then it comes last.
  for (const why of [null, 'game', 'grudge'] as const) {
    const c = setup('tundra', 0, why, doors(area('tundra'), /^base:/)[0].zone);
    c.m.slots[0] = { ...c.m.slots[0], id: 'sword' };
    if (why === 'grudge') c.m.bonds.p3.aggression = 80;
    const storm = (c.v.soc as unknown as { storm: (...x: unknown[]) => boolean });
    const raids: number[] = [];
    storm.storm = () => { raids.push(c.v.soc.run(c.m).comb!.tried.size); return false; };
    c.go(150);
    assert.equal(raids.length > 0, why === 'grudge', String(why));
    if (raids.length) assert.ok(raids[0] >= 4, 'looks around outside first');
  }
});

/** p2 and p3 out in the open with creatures around, simulated blow by blow. `on` says who each creature is after. */
function melee(kinds: ('knight' | 'wolf')[], on: string[], seed = 1) {
  const v = village(4, undefined, seed);
  v.quiet();
  const rng = new Rng(seed);
  const world = new World(1e6, 1e6);
  world.env = { clear: () => true, cast: () => 1, depth: () => 0, drift: () => ({ x: 0, y: 0 }), confine: () => {} } as never;
  const o = over.start;
  const roll = () => rng.next();
  const people = new Map(['p2', 'p3'].map((id, i) => [id, wake(world, { id: `c:${id}`, x: o.x, y: o.y + i * 80, kind: 'contestant' }, roll, 'sword')] as const));
  for (const [id, e] of people) Object.assign(v.m(id), { x: e.me.x, y: e.me.y, slots: e.me.slots, moral: 60, hero: 40, iq: 100 });
  Object.assign(v.m('p4'), { x: o.x + 9000 });
  const beasts = kinds.map((kind, i) => Object.assign(wake(world, { id: `e${i}`, x: o.x + 150, y: o.y + i * 60, kind }, roll), { on: on[i] ?? on[0] }));
  for (const b of beasts) b.brain!.alert = true;
  const packs = new Map([...people.keys()].map((id) => [id, Object.assign(new Squad(), { brains: beasts.filter((b) => b.on === id).map((b) => b.brain!) })] as const));
  const after = (id: string) => beasts.filter((b) => b.on === id && b.me.state !== 'dead' && dist(b.me, people.get(id)!.me) < 450).map((b) => b.me);
  Object.assign(v.host, {
    fighter: (id: string) => people.get(id)?.me ?? null, hunters: (id: string) => (people.has(id) ? after(id) : []),
    threat: (id: string) => (people.has(id) ? after(id).sort((a, b) => dist(a, people.get(id)!.me) - dist(b, people.get(id)!.me))[0] ?? null : null),
    prey: () => ['p2', 'p3'].filter((id) => after(id).length), danger: () => false,
  });
  v.soc.nerve = () => 50;
  const play = (secs: number) => {
    for (let t = 0; t < secs * 60; t++) {
      const alive = [...people].filter(([, e]) => e.me.state !== 'dead');
      if (t % 15 === 0) {
        for (const [id, e] of alive) v.soc.sync(v.m(id), e.me);
        v.soc.tick();
        for (let k = 0; k < 15; k++) v.soc.think();
      }
      const intents = new Map(alive.map(([id, e]) => [e.me.id, v.soc.intent(id, world, e.brain!, 1 / 60, [])]));
      for (const [id, e] of alive) {
        const q = packs.get(id)!;
        q.coordinate(e.me, 1 / 60);
        for (const b of q.brains) intents.set(b.me.id, b.think(world, e.me, q.brains, 1 / 60, q.trail));
      }
      world.step(1 / 60, intents);
      for (const [id, e] of alive) packs.get(id)!.observe(world, e.me, world.events);
    }
  };
  return { ...v, people, beasts, play, me: (id: string) => people.get(id)!.me };
}

test('people run from what is too much for them, even from wolves', () => {
  let died = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const v = melee(['knight', 'knight', 'knight'], ['p2'], seed);
    v.play(60);
    if (v.me('p2').state === 'dead') died++;
  }
  assert.ok(died <= 3, `${died} of 20 died`);
  const w = melee(['wolf'], ['p2']);
  w.me('p2').hp = 25;
  let dashes = 0;
  let far = 0;
  w.soc.wary = () => 1;
  for (let k = 0; k < 36; k++) {
    w.play(0.25);
    if (w.me('p2').state === 'roll') dashes++;
    far = Math.max(far, dist(w.me('p2'), w.beasts[0].me));
  }
  assert.ok(dashes > 3, `they dash away: ${dashes}`);
  assert.ok(far > 330, `and leave a wolf behind: ${far}`);
});

test('whoever helps gives up when it goes badly, and friends run together', () => {
  const start = (friends: boolean, hero: number, hp: number, kind: 'knight' | 'wolf' = 'knight') => {
    const v = melee([kind, kind], ['p3']);
    Object.assign(v.m('p2'), { hero });
    if (friends) for (const [a, b] of [['p2', 'p3'], ['p3', 'p2']]) Object.assign(v.m(a).bonds[b], { relation: 'friendly', attachment: 40 });
    v.soc.run(v.m('p2')).help = { id: 'p3', t: 25 };
    v.me('p2').hp = hp;
    v.play(0.3);
    return v;
  };
  const fled = (v: ReturnType<typeof start>, id: string) => v.soc.run(v.m(id)).fled;
  assert.ok(!fled(start(false, 40, 100), 'p2'), 'healthy people keep helping');
  const pals = start(true, 40, 35);
  assert.ok(fled(pals, 'p2') && fled(pals, 'p3'), 'both of them leave');
  const other = start(false, 20, 30);
  assert.ok(fled(other, 'p2') && !fled(other, 'p3'));
  const v = melee(['knight', 'knight'], ['p3']);
  const all = v.beasts.map((b) => b.me);
  const m = v.m('p2');
  m.hp = 40;
  const [low, high] = [10, 95].map((hero) => { m.hero = hero; return v.soc.dread(m, all, 'p3'); });
  assert.ok(high < low - 30, 'heroes hold out longer');
});

test('whoever helps leaves once the other one has got away, unless something keeps them', () => {
  const after = (far: boolean, kind: 'knight' | 'wolf' = 'knight', more: (v: ReturnType<typeof melee>) => void = () => {}) => {
    const v = melee([kind], ['p2']); // it has turned on the one who helps
    Object.assign(v.soc.run(v.m('p2')), { help: { id: 'p3', t: 25 }, guard: 'p3' });
    if (far) v.me('p3').x -= 700;
    more(v);
    v.play(0.3);
    return v.soc.run(v.m('p2'));
  };
  assert.ok(!after(false).fled, 'not while the other one is still close to it');
  const gone = after(true);
  assert.ok(gone.fled && gone.flee > 0 && !gone.guard && !gone.help);
  assert.ok(after(true, 'wolf').fled, 'even if it is faster');
  assert.ok(!after(true, 'knight', (v) => { v.beasts[0].me.hp = v.beasts[0].me.maxHp * 0.2; }).fled, 'it is almost dead');
  assert.ok(!after(true, 'knight', (v) => {
    v.m('p2').plan = [step('progress')];
    v.m('p2').step = 0;
    v.host.quest = () => ({ kind: 'marked', at: v.beasts[0].me });
  }).fled, 'it carries what they need');
  assert.ok(!after(true, 'knight', (v) => { v.soc.run(v.m('p2')).guard = null; v.soc.run(v.m('p2')).help = null; }).fled, 'their own fights are theirs to finish');
});

test('whether somebody needs saving depends on how many are after them, and whether they could just run', () => {
  const plight = (kinds: ('knight' | 'wolf')[], hp = 100) => {
    const v = melee(kinds, ['p3']);
    v.m('p3').hp = hp;
    return v.soc.plight(v.m('p2'), 'p3');
  };
  assert.ok(plight(['wolf']) < 0, 'one wolf is nothing you can\'t get away from, however fast it is');
  assert.ok(plight(['wolf', 'wolf']) > plight(['wolf']), 'more of them need more help');
  assert.ok(plight(['knight'], 30) > plight(['knight']));
  assert.ok(plight(Array(6).fill('knight')) < plight(['knight', 'knight']) , 'until it is hopeless');
});

test('luck sides with whoever the game is running out of', () => {
  const wins = (few: number, many: number) => {
    let n = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const v = village(8, undefined, seed * 7919);
      v.quiet();
      for (const m of v.soc.state.minds) Object.assign(m, { moral: many, hero: many });
      Object.assign(v.m('p2'), { moral: few, hero: few });
      // Two against one, and everybody hits equally hard until somebody drops.
      const hp: Record<string, number> = { p2: 100, p3: 100, p4: 100 };
      for (const id of ['p3', 'p4']) v.soc.run(v.m(id)).foe = 'p2';
      while (hp.p2 > 0 && hp.p3 > 0) {
        for (const id of ['p3', 'p4']) hp.p2 -= 5 * v.soc.edge(id, 'p2');
        hp.p3 -= 5 * v.soc.edge('p2', 'p3');
      }
      if (hp.p2 > 0) n++;
    }
    return n / 60;
  };
  const [villain, saint] = [wins(5, 75), wins(55, 5)];
  assert.ok(villain > 0.5 && villain < 1, `one villain among good people: ${villain}`);
  assert.ok(saint > 0.5 && saint < 1, `one decent person among monsters: ${saint}`);
  assert.equal(wins(50, 50), 0, 'and otherwise two beat one');
  assert.equal(village(4).soc.edge('p1', 'p2'), 1, 'the player gets no help');
});

test('creatures only shake those who have never seen the like', () => {
  const v = village(4, (i) => (i === 2 ? 'A wizard who hunts demons for a living.' : 'Works at a bank.'));
  v.quiet();
  v.host.creature = () => 'zombie';
  v.soc.dawn(SEED);
  v.run(0.25);
  const [a, b] = [v.m('p2'), v.m('p3')];
  const odd = [a, b].find((m) => m.unfazed)!;
  const plain = [a, b].find((m) => !m.unfazed)!;
  assert.deepEqual([odd.shaken, plain.shaken], [null, 'zombie']);
  assert.equal(v.soc.mood(odd).at, 'start');
  assert.equal(v.soc.mood(plain).at, 'first_creature');
  assert.ok(odd.mind > plain.mind);
  // Claude knows better, once.
  const code = `c${v.config.contestants.findIndex((c) => c.id === plain.id) + 1}`;
  const letter = writeLetter(v.soc.state, v.config, 'p1', 1);
  assert.match(letter, /"unfazed":false/);
  const reply = (unfazed: boolean) => readReply(JSON.stringify({ day: 1, characters: { [code]: { ...day3(), unfazed } } }), v.soc.state, v.config, 1, 'p1');
  applyReply(v.soc.state, reply(true), 1);
  assert.deepEqual([plain.unfazed, plain.shaken], [true, null]);
  applyReply(v.soc.state, reply(false), 1);
  assert.equal(plain.unfazed, true);
});

test('whoever left and came back may leave again the same night', () => {
  const v = village(4);
  v.quiet();
  Object.assign(v.player, { x: v.m('p2').x, y: v.m('p2').y });
  const m = v.m('p2');
  v.soc.join(m, 'follows');
  wants(m, {}).independence = 97;
  Object.assign(m.bonds.p1, { trust: 60, attachment: 20 });
  v.g.day = 2;
  const nights = () => Array.from({ length: 100 }, (_, s) => v.soc.restless(s)).filter((x) => x.length).length;
  assert.equal(nights(), 0, 'nobody joins only to leave right away');
  m.noticed.push('solo:1');
  assert.ok(nights() > 0);
});

test('what came out at the campfire stays with everybody who was there, as one short entry', () => {
  const v = village(3);
  for (const id of ['p2', 'p3']) Object.assign(v.m(id), { withPlayer: 'follows' });
  const party = { members: [v.m('p2'), v.m('p3')], leader: 'p1', player: 'p1' };
  const code = (id: string) => codeOf(v.config, id);
  const camp = readCampReply(JSON.stringify({ campfire: 2, memory: 'They sat close to the fire.', scene: { start: { lines: [[code('p2'), 'It was me who took it.']], then: [{ do: 'recall', text: 'P2 admitted to a theft.' }] } } }), v.config, party, 2);
  v.g.day = 2;
  v.soc.gathered(camp.memory, ['I see.'], camp.scene.start.then);
  for (const id of ['p2', 'p3']) assert.deepEqual(v.m(id).past.map((n) => n.text), ['They sat close to the fire. P2 admitted to a theft.']);
});

// ---------- the plane ----------

test('whoever comes across the wreck can hunt for its parts and fix it', () => {
  const v = village(3);
  v.quiet();
  const at = over.plane!;
  const m = v.m('p2');
  Object.assign(v.host, { guards: () => 0 });
  assert.doesNotMatch(writeLetter(v.soc.state, v.config, 'p1', 1, undefined, placesOf(over, true)), /"do":"salvage"/, 'nobody knows about it yet');
  Object.assign(m, { x: at.x + 300, y: at.y + 200, planned: 1 });
  v.run(1);
  assert.deepEqual(m.wreck?.missing, [...PART_IDS]);
  assert.equal(v.m('p3').wreck, null);
  const letter = writeLetter(v.soc.state, v.config, 'p1', 1, [m], placesOf(over, true));
  assert.match(letter, /"do":"salvage"/);
  assert.match(letter, /Has found an old plane/);
  assert.equal(m.plan[0].do, 'investigate', 'Claude decides tomorrow');

  const { part, zone } = over.parts.find((p) => !over.sealed.has(over.camps.find((c) => c.id === p.zone)!.hex))!;
  const camp = over.camps.find((c) => c.id === zone)!;
  v.plan('p2', step('salvage', { part, where: siteOf(over, camp) as Step['where'] }), step('repair'), step('bunker', { until: 1440 }));
  Object.assign(m, { x: camp.x + 100, y: camp.y + 60 });
  v.run(40);
  assert.ok(v.g.taken.has(`part.${part}`));
  assert.deepEqual([...m.wreck!.parts, ...v.g.story.plane.parts], [part]);
  Object.assign(m, { x: at.x + 200, y: at.y + 200 });
  v.run(15);
  assert.deepEqual(v.g.story.plane.parts, [part]);
  assert.equal(m.wreck!.missing.length, 2);
  assert.equal(v.soc.menders().length, 0);

  v.g.story.plane.parts = [...PART_IDS];
  m.wreck!.missing = [];
  v.plan('p2', step('repair'));
  Object.assign(m, { x: at.x + 200, y: at.y + 200, inside: null });
  v.run(8);
  assert.deepEqual(v.soc.menders().map((x) => x.id), ['p2']);
  let gone = '';
  Object.assign(v.host, { flew: (id: string) => { gone = id; v.g.story.plane.state = 'gone'; } });
  v.g.story.plane.state = 'ready';
  v.soc.mended([m]);
  v.run(130);
  assert.equal(gone, 'p2');
});

test('looking in the wrong place finds nothing, and guards can kill', () => {
  const v = village(3);
  v.quiet();
  const m = v.m('p2');
  const { part, zone } = over.parts[0];
  const wrong = over.camps.find((c) => !over.parts.some((p) => p.zone === c.id) && !over.sealed.has(c.hex) && c.faction !== 'deep')!;
  assert.notEqual(wrong.id, zone);
  Object.assign(v.host, { guards: () => 0 });
  m.wreck = { missing: [...PART_IDS], parts: [], searched: [] };
  v.plan('p2', step('salvage', { part, where: siteOf(over, wrong) as Step['where'] }), step('bunker', { until: 1440 }));
  Object.assign(m, { x: wrong.x + 60, y: wrong.y + 60 });
  v.run(40);
  assert.deepEqual([m.wreck.parts, m.wreck.searched.map((x) => x.id)], [[], [wrong.id]]);
  const spilled: string[] = [];
  Object.assign(v.host, { guards: () => 60, spill: (parts: string[]) => spilled.push(...parts) });
  const [first, other] = PART_IDS;
  m.wreck = { missing: [...PART_IDS], parts: [first], searched: [] };
  for (let i = 0; i < 40 && v.soc.mind('p2'); i++) {
    m.hp = 5;
    Object.assign(m, { x: wrong.x + 60, y: wrong.y + 60, inside: null });
    v.plan('p2', step('salvage', { part: other, where: siteOf(over, wrong) as Step['where'] }), step('bunker', { until: 1440 }));
    m.wreck.searched = [];
    v.run(130); // hurt as they are, they rest at the door first
  }
  assert.ok(v.g.dead.includes('p2'));
  assert.deepEqual(spilled, [first]);
});

test('what somebody knows about the plane survives a save, and a reply can send them after a part', () => {
  const v = village(3);
  const wreck = { missing: [...PART_IDS].slice(1), parts: [PART_IDS[1]], searched: [{ id: 'base:3', place: 'tundra' }] };
  v.m('p2').wreck = wreck;
  const who = v.config.contestants.map((c) => c.id);
  const back = readSociety(JSON.parse(JSON.stringify(v.soc.state)), who)!;
  assert.deepEqual(back.minds.find((m) => m.id === 'p2')!.wreck, wreck);
  const s = readStep({ do: 'salvage', what: 'fuel', where: 'oldtown' }, () => null, () => null)!;
  assert.deepEqual([s.part, s.where], ['fuel', 'oldtown']);
  assert.equal(readStep(JSON.parse(JSON.stringify(s)), () => null, () => null)!.part, 'fuel');
});

/** The plane runs, and p2 fixed it. */
function hangar(n: number, more: Partial<Mind> = {}) {
  const v = village(n);
  v.quiet();
  const at = over.plane!;
  const flown: string[][] = [];
  const talks: Step[] = [];

  Object.assign(v.host, { flew: (id: string) => { flown.push([id, ...v.soc.riders(v.m(id)).map((m) => m.id)]); v.g.story.plane.state = 'gone'; }, approach: (_: string, s: Step) => { talks.push(s); return true; } });
  v.g.story.plane = { parts: [...PART_IDS], work: 1, state: 'ready', seen: false };
  v.soc.state.minds.forEach((m, i) => Object.assign(m, { x: at.x + 1500 + i * 60, y: at.y + 300, moral: 60, hero: 40, iq: 110, independence: 50 }));
  for (const m of v.soc.state.minds) v.plan(m.id, step('explore', { count: 20 }));
  Object.assign(v.m('p2'), { x: at.x + 60, y: at.y + 90, ...more });
  v.soc.mended([v.m('p2')]);
  const until = (secs: number) => {
    let t = 0;
    for (; t < secs && !flown.length; t++) v.run(1);
    return t;
  };
  return { ...v, at, flown, talks, until };
}

test('how long a pilot waits, and who gets a seat, depends on who they are', () => {
  const cold = hangar(3, { moral: 10 });
  const kind = hangar(3, { moral: 90, hero: 90 });
  for (const v of [cold, kind]) {
    Object.assign(v.m('p3'), { x: v.at.x + 120, y: v.at.y + 100 });
    v.plan('p3', step('board'));
  }
  const [a, b] = [cold.until(200), kind.until(200)];
  assert.ok(a < 25 && b > 80, `${a} and ${b}`);
  assert.deepEqual(cold.flown, [['p2']]);
  assert.deepEqual(kind.flown, [['p2', 'p3']]);
});

test('slow pilots tell everybody, others only fetch those they care about', () => {
  const slow = hangar(5, { iq: 80 });
  slow.until(150);
  assert.ok(slow.soc.crew('p2').length >= 3, `only ${slow.soc.crew('p2').length} came along`);
  assert.ok(slow.soc.crew('p2').every((id) => id === 'p2' || slow.m(id).party === 'p2'), 'the pilot leads');
  const smart = hangar(5);
  Object.assign(smart.m('p2').bonds.p4, { attachment: 70, trust: 70, relation: 'friendly' });
  smart.until(200);
  assert.deepEqual(smart.flown, [['p2', 'p4']]);
});

test('a pilot offers the player a seat, and waits once if asked to', () => {
  const v = hangar(3);
  Object.assign(v.player, { x: v.at.x + 300, y: v.at.y + 200 });
  v.run(5);
  assert.equal(v.talks.length, 1);
  const talk = v.talks[0].talk!;
  assert.deepEqual(talk.start.options.map((o) => o.act), ['fly', 'wait', null]);
  v.soc.holdOn(v.m('p2'));
  v.run(40);
  assert.equal(v.talks.length, 1);
  v.run(10);
  assert.deepEqual(v.talks[1].talk!.start.options.map((o) => o.act), ['fly', null]);
  assert.ok(v.until(120) < 120);
});

/** p2 has the plane, and the others all stand next to it. */
function crowd(n: number, each: Partial<Mind> = {}) {
  const v = hangar(n);
  for (const m of v.soc.state.minds) {
    if (m.id === 'p2') continue;
    Object.assign(m, { x: v.at.x + 120, y: v.at.y + 100 + Number(m.id.slice(1)) * 12, seat: 'accept', moral: 80, ...each });
    v.plan(m.id, step('board'));
  }
  return v;
}

test('with more people than seats, whoever the pilot likes least stays behind and remembers it', () => {
  const v = crowd(6);
  for (const id of ['p3', 'p4', 'p5']) v.m('p2').bonds[id].attachment = 40;
  assert.deepEqual(v.soc.seating(v.m('p2'), false).left, ['p6']);
  v.until(120);
  assert.equal(v.flown.length, 1);
  assert.ok(!v.flown[0].includes('p6'));
  assert.ok(v.m('p6').noticed.includes('noseat'));
  v.soc.abandoned(v.flown[0]);
  assert.ok(v.m('p6').today.some((x) => /left them behind/.test(x.text)));
});

test('somebody gives up their seat for a person they love', () => {
  const v = crowd(6);
  for (const id of ['p3', 'p4', 'p5']) v.m('p2').bonds[id].attachment = 40;
  Object.assign(v.m('p4').bonds.p6, { attachment: 90, relation: 'friendly' });
  v.m('p4').lines.seat_give = 'Live for me.';
  const { aboard, left } = v.soc.seating(v.m('p2'), false);
  const { lines } = v.soc.plea('p2', aboard, left);
  assert.ok(aboard.includes('p6') && !aboard.includes('p4'));
  assert.deepEqual(lines[0], { id: 'p4', text: 'P6. Live for me.' }, 'in the words from the setup');
});

test('a fight over a seat splits people by character, and always comes to an end', () => {
  const v = crowd(6);
  Object.assign(v.m('p2'), { hero: 90, moral: 90 });
  Object.assign(v.m('p4').bonds.p3, { attachment: 80, relation: 'friendly' });
  Object.assign(v.m('p5').bonds.p6, { attachment: 80, relation: 'friendly' });
  for (const id of ['p4', 'p5']) Object.assign(v.m(id), { hero: 10, moral: 30 });
  v.soc.nerve = () => 60;
  v.soc.startRow('p6', 'p3');
  assert.deepEqual([...v.soc.row!.sides].sort(), [['p2', 'stop'], ['p3', 'target'], ['p4', 'target'], ['p5', 'by'], ['p6', 'by']]);
  assert.equal(v.soc.after('p5'), 'p3');
  for (let t = 0; t < 45 && v.soc.row; t++) {
    assert.equal(v.flown.length, 0, 'nobody takes off in the middle of it');
    v.run(1);
  }
  assert.equal(v.soc.row, null);
  for (const m of v.soc.state.minds) assert.equal(v.soc.after(m.id), null, `${m.id} still fights`);
  assert.ok(v.until(200) < 200, 'and then the plane leaves');
});

test('whoever takes the plane from its pilot flies it', () => {
  const v = crowd(4);
  v.soc.startRow('p3', 'p2');
  v.m('p2').hp = 20;
  v.run(1);
  assert.ok(v.m('p3').noticed.includes('built') && !v.m('p2').noticed.includes('built'));
  v.until(150);
  assert.equal(v.flown[0]?.[0], 'p3');
});

test('the player can lose a seat, win one, or give it away', () => {
  const v = crowd(6);
  Object.assign(v.player, { x: v.at.x + 50, y: v.at.y + 90, hp: 100 });
  const pilot = v.m('p2');
  for (const id of ['p3', 'p4', 'p5']) pilot.bonds[id].attachment = 40;
  assert.ok(v.soc.seating(pilot, true).left.includes('p1'));
  v.soc.startRow('p1', 'p3');
  v.m('p3').hp = 20;
  v.run(1);
  assert.equal(v.soc.row, null);
  assert.ok(v.soc.seating(pilot, true).aboard.includes('p1'), 'they won it');
  v.soc.forgo('p6');
  assert.ok(v.soc.playerOut && v.soc.seating(pilot, false).aboard.includes('p6'));
  const w = crowd(4);
  Object.assign(w.player, { x: w.at.x + 50, y: w.at.y + 90, hp: 10 });
  w.soc.startRow('p3', 'p1');
  w.run(1);
  assert.ok(w.soc.row === null && w.soc.playerOut);
});

test('people join somebody who has a way out, and so do their leaders', () => {
  const v = village(4);
  v.quiet();
  for (const id of ['p2', 'p3']) wants(v.m(id), {}).bonds.p1.trust = id === 'p2' ? 42 : 25;
  assert.equal(v.soc.tag('p2', 'follows').yes, false);

  v.m('p3').bonds.p1.trust = 25;
  assert.equal(v.soc.lets(v.m('p3'), 'p1').ok, false);
  v.g.story.opened = 'few';
  assert.equal(v.soc.way('p1'), 'depths');
  assert.equal(v.soc.lets(v.m('p3'), 'p1').ok, true);
  v.g.story.opened = null;
  v.g.story.plane = { parts: [...PART_IDS], work: 1, state: 'ready', seen: true };
  assert.equal(v.soc.way('p1'), 'plane');
  Object.assign(v.m('p4').bonds.p1, { guilt: 100, trust: 10 });
  Object.assign(v.m('p4'), { mixes: 5 }).views.p1 = seems({ good: 20 });
  assert.equal(v.soc.tag('p4', 'follows').yes, false, 'nobody gets into a plane with a killer');
  const { yes, line } = v.soc.tag('p2', 'follows');
  assert.equal(yes, true);
  assert.match(line, /plane/);
  assert.equal(v.m('p2').withPlayer, 'follows');
});

/** p2 leads p3 and p4, somewhere without anything to distract them. */
function party(n = 5, seed = 1) {
  const v = village(n, undefined, seed);
  v.quiet();
  const [a, b, c] = [v.m('p2'), v.m('p3'), v.m('p4')];
  Object.assign(a, { moral: 70, hero: 60 });
  for (const m of [b, c]) {
    m.party = 'p2';
    for (const [x, y] of [[m, a], [a, m]]) Object.assign(x.bonds[y.id], { relation: 'friendly', trust: 80, attachment: 60 });
  }
  return { ...v, a, b, c };
}

test('a leader shares food, drinks, medicine and a kind word', () => {
  const v = party();
  Object.assign(v.a, { foods: 1, drinks: 1, cures: 1, medkits: 1 });
  Object.assign(v.b, { food: 28, infected: 100, hp: 30 });
  Object.assign(v.c, { water: 28, mind: 24 });
  v.run(12);
  assert.equal(v.b.infected, null);
  assert.ok(v.b.food > 40 && v.b.hp > 80, `${v.b.food} ${v.b.hp}`);
  assert.ok(v.c.water > 45 && v.c.mind > 30, `${v.c.water} ${v.c.mind}`);
  assert.deepEqual([v.a.foods, v.a.drinks, v.a.cures, v.a.medkits], [0, 0, 0, 0]);
});

test('what a leader is busy with counts, unless it is about somebody they love', () => {
  const { a } = party();
  a.plan = [step('hunt', { who: 'p5', why: 'grudge' })];
  a.moral = 45;
  const like = (attachment: number) => Object.assign(a.bonds.p3, { attachment, trust: 60 });
  like(20);
  assert.equal(busy(a, 'p3', true, true), true, 'the hunt comes first');
  assert.equal(busy(a, 'p3', true, false), false, 'handing something over is no trouble');
  like(85);
  assert.equal(busy(a, 'p3', true, true), false, 'they drop everything');
  Object.assign(a, { moral: 5, hero: 0 });
  like(0);
  assert.equal(busy(a, 'p3', false, false), true, 'some people only look after themselves');
});

test('a leader goes looking when somebody is about to die, or lets them down', () => {
  const v = party();
  v.b.water = 12;
  v.run(3);
  assert.equal(v.soc.run(v.a).need?.for, 'p3');
  const w = party();
  Object.assign(w.a, { moral: 0, hero: 0 });
  Object.assign(w.a.bonds.p3, { attachment: 0, trust: 30 });
  const { trust } = w.b.bonds.p2;
  w.b.water = 12;
  w.run(2);
  assert.ok(!w.soc.run(w.a).need?.for && w.b.bonds.p2.trust < trust);
});

test('hunger, thirst and infection kill, and the group blames whoever leads it', () => {
  const v = party();
  Object.assign(v.b, { infected: 0.5 });
  const { trust } = v.c.bonds.p2;
  v.run(1);
  assert.ok(!v.m('p3'));
  assert.equal(v.soc.state.bodies[0].cause, 'infection');
  assert.ok(v.c.bonds.p2.trust < trust - 10);
  assert.equal(readSociety(JSON.parse(JSON.stringify(v.soc.state)), v.config.contestants.map((c) => c.id))!.bodies[0].cause, 'infection');
  const w = village(3);
  w.quiet();
  Object.assign(w.m('p2'), { food: 0, hp: 1, noticed: Array.from({ length: 12 }, (_, i) => `gave up:food:1:${i}`) });
  w.run(4);
  assert.match(w.soc.state.log.map((e) => e.text).join(' '), /starved to death/);
});

test('neglect comes up at the campfire when the player leads', () => {
  const v = village(4);
  v.quiet();
  for (const id of ['p2', 'p3']) {
    Object.assign(v.m(id), { withPlayer: 'follows' });
    Object.assign(v.m(id).bonds.p1, { relation: 'friendly', trust: 65, attachment: 20 });
  }
  v.soc.letDown(v.m('p2'), 'p1', 'cure');
  v.m('p2').infected = 0.5;
  v.run(1);
  const why = () => grievances({ members: [v.m('p3')], leader: 'p1', player: 'p1' }).map((g) => g.why);
  assert.deepEqual(why(), ['neglect']);
  v.soc.gathered('', [], []);
  assert.deepEqual(why(), v.m('p3').bonds.p1.trust < 20 ? ['doubt'] : []);
});

test('somebody who wants to talk catches up with whoever keeps walking', () => {
  const v = village(3);
  v.quiet();
  const [a, b] = [v.m('p2'), v.m('p3')];
  v.plan('p2', step('approach', { who: 'p3', about: 'pester', until: 1440 }));
  Object.assign(b, { x: a.x + 700 });
  let t = 0;
  for (; t < 40 && a.step === 0; t += TICK) {
    b.x += 215 * TICK * 0.9;
    if (over.hexes.at(b.x, b.y)?.biome !== 'grass') b.x -= 1200;
    v.run(TICK);
  }
  assert.ok(t < 20, `${t}`);
});

test('without an alliance the scenes of the group are over', () => {
  const v = village(6);
  v.quiet();
  v.soc.join(v.m('p2'), 'follows');
  v.soc.plot(SEED);
  assert.ok(v.soc.state.events.length >= 4 && v.soc.state.events.every((e) => e.group));
  v.soc.breakOff(v.m('p2'));
  v.g.minutes = 1300;
  assert.equal(v.soc.eventAt(over.start, () => false), null);
});

test('leaders get you out of the heat and the cold, and remind you of what you carry', () => {
  for (const [biome, temp] of [['desert', 80], ['tundra', -80]] as const) {
    const at = over.arrive[over.hexes.hexes.findIndex((q) => q.biome === biome && !over.sealed.has(q.index))] ?? null;
    if (!at) continue;
    const you = { food: 100, water: 100, mind: 100, hp: 100, infected: null, temp, own: [] as Want[] };
    const setup = () => {
      const v = village(3);
      v.quiet();
      v.host.needs = () => you;
      Object.assign(v.m('p2'), { withPlayer: 'leads', x: at.x, y: at.y, moral: 70 });
      Object.assign(v.player, { x: at.x, y: at.y });
      return v;
    };
    const v = setup();
    const said = () => v.g.said.join(' ');
    you.temp = temp * 0.8;
    v.run(1.5);
    assert.match(said(), /P1.*for long/, `${biome}: says something early`);
    assert.ok(!v.soc.run(v.m('p2')).need);
    you.temp = temp;
    for (let t = 0; t < 45; t += 1) {
      v.run(1);
      Object.assign(v.player, { x: v.m('p2').x, y: v.m('p2').y });
    }
    const m = v.m('p2');
    const near = [...over.fires, ...over.water.map((w) => w.shallow)].some((p) => dist(p, m) < 1200);
    assert.ok(over.hexes.at(m.x, m.y)!.biome !== biome || near, biome);
    const w = setup();
    you.own = [biome === 'desert' ? 'cool' : 'warmth'];
    w.run(1.5);
    assert.match(w.g.said.join(' '), biome === 'desert' ? /Drink something/ : /Light your torch/);
    assert.ok(!w.soc.run(w.m('p2')).need);
  }
});

test('looking at a body together doesn\'t turn a group against each other', () => {
  const start = (relation: 'neutral' | 'hostile', grouped: boolean) => {
    const v = village(6);
    v.quiet();
    const at = over.arrive[over.hexes.hexes.findIndex((q) => q.biome === 'grass')];
    Object.assign(v.player, { x: at.x, y: at.y });
    const [a, b] = [v.m('p2'), v.m('p3')];
    for (const m of [a, b]) {
      Object.assign(m, { x: at.x + 50, y: at.y, inside: null, curiosity: 100, slots: [{ id: 'sword', ammo: 0 }] });
      if (grouped) v.soc.join(m, 'follows');
    }
    a.bonds.p3.relation = relation;
    a.bonds.p3.guilt = 40;
    v.run(1); // they have seen each other
    b.stains.push('p6');
    v.soc.killed('p6', 'p5', 'sword', { x: at.x + 5000, y: at.y }, 'over'); // out of their sight
    Object.assign(v.soc.state.bodies[0], { x: at.x + 200, y: at.y });
    return { v, a, b };
  };
  const { v, a } = start('neutral', true);
  assert.deepEqual([...v.soc.state.bodies[0].crews![0]].sort(), ['p1', 'p2', 'p3']);
  v.run(30);
  assert.ok(v.soc.state.bodies[0].examined.includes('p2'));
  assert.equal(a.bonds.p3.guilt, 40, 'they were together the whole time');
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), v.config.contestants.map((c) => c.id), 'p1')!.bodies[0].crews, v.soc.state.bodies[0].crews);
  const strangers = start('neutral', false);
  strangers.v.run(30);
  assert.ok(strangers.a.bonds.p3.guilt > 80, 'anybody else is still a suspect');
  // Bad blood doesn't stop at the edge of a group.
  const angry = start('hostile', true);
  let fought = false;
  for (let t = 0; t < 120 && !fought; t++) {
    angry.v.run(1);
    fought = angry.v.soc.after('p2') === 'p3';
  }
  assert.ok(fought);
  angry.v.soc.hurt('p3', 'p2', true, angry.b);
  assert.equal(angry.v.soc.after('p3'), 'p2', 'but they defend themselves');
});

test('somebody who puts up with evil respects a killer, and somebody who can\'t turns on them', () => {
  const see = (tolerance: number, moral: number, love = 0) => {
    const v = village(3);
    Object.assign(v.m('p2'), { tolerance, moral, withPlayer: 'follows', hero: 0 });
    v.m('p2').bonds.p3.attachment = love;
    const at = { x: v.m('p2').x + 40, y: v.m('p2').y };
    Object.assign(v.player, at);
    v.soc.hurt('p3', 'p1', true, at);
    v.soc.killed('p3', 'p1', 'sword', at);
    return { m: v.m('p2'), b: v.m('p2').bonds.p1, said: v.g.said };
  };
  const evil = see(90, 10);
  assert.ok(evil.b.trust > stranger().trust && evil.b.guilt < 20 && evil.b.relation !== 'hostile');
  assert.equal(evil.m.withPlayer, 'follows');
  assert.ok(evil.m.past.concat(evil.m.today).some((n) => n.text.startsWith('Respects')));
  const righteous = see(5, 10); // just as evil, but can't stand it in anybody else
  assert.equal(righteous.b.relation, 'hostile');
  assert.equal(righteous.m.withPlayer, null);
  const between = see(65, 50);
  assert.ok(between.b.relation !== 'hostile' && between.b.trust < stranger().trust);
  assert.equal(between.m.withPlayer, 'follows');
  assert.equal(see(90, 10, 90).b.relation, 'hostile', 'not when it was somebody they loved');
});

test('the tolerance for evil is asked for once and never changes', () => {
  const v = village(3);
  const { state } = v.soc;
  assert.match(writeLetter(state, v.config, 'p1', 2), /"tolerance":30/);
  const reply = (tolerance: number) => JSON.stringify({ setup: true, characters: { c2: { tolerance, lines: { cover: 'Mine!' } }, c3: { tolerance: 20, lines: { cover: 'Mine!' } } } });
  applySetup(state, readSetup(reply(88), state, v.config));
  applySetup(state, readSetup(reply(10), state, v.config));
  assert.equal(v.m('p2').tolerance, 88);
  const letter = writeLetter(state, v.config, 'p1', 2);
  assert.doesNotMatch(letter, /"tolerance":30/);
  assert.match(letter, /Tolerance for evil in others 88\./);
  const c = (description: string) => natureOf({ ...newCharacter(), id: 'x', description }, 0).tolerance;
  assert.ok(c('An evil, ruthless man') > c('A shop clerk') && c('An evil, ruthless man who punishes the unworthy in the name of justice') < 60);
});

test('somebody with blood on them goes and washes it off', () => {
  const v = village(3);
  v.quiet();
  const w = over.water[0].shallow;
  const m = v.m('p2');
  Object.assign(m, { x: w.x + w.r * 1.15 + 250, y: w.y, iq: 110, stains: ['p2'] });
  v.plan('p2', step('investigate', { who: 'nobody', until: 1440 }));
  v.run(6);
  assert.ok(!v.g.said.some((s) => s.includes('blood off me')), 'their own blood doesn\'t bother them that much');
  Object.assign(m, { x: w.x + w.r * 1.15 + 250, y: w.y, inside: null, stains: ['p2', 'p3'] });
  let went = false;
  for (let i = 0; i < 60 && m.stains.length; i++) {
    v.run(1);
    went ||= v.g.said.some((s) => s.includes('blood off me'));
  }
  assert.deepEqual(m.stains, []);
  assert.ok(went && m.today.concat(m.past).some((n) => n.text.startsWith('Washed')));
});

test('you can join whoever attacks somebody, and your allies come along', () => {
  const v = village(4);
  v.quiet();
  const [attacker, victim, ally] = ['p2', 'p3', 'p4'].map(v.m);
  // What Claude wrote only lets you talk them out of it.
  attacker.scenes = { attacking: { says: 'Out of my way!', options: [{ say: 'Stop!', to: 'ok', effect: {}, act: 'stand_down', found: null }] }, ok: { says: 'Fine.', options: [] } };
  for (const m of [attacker, victim, ally]) Object.assign(m, { inside: null, x: victim.x, y: victim.y });
  Object.assign(v.player, { x: victim.x + 60, y: victim.y });
  Object.assign(ally.bonds.p1, { relation: 'friendly', trust: 80, attachment: 50 });
  ally.withPlayer = 'follows';
  ally.tolerance = 20;
  v.soc.hurt('p3', 'p2', true, victim);
  Object.assign(v.soc.run(attacker), { foe: 'p3', foeT: 25 });
  assert.equal(v.soc.mood(attacker).at, 'attacking');
  const talk = v.soc.scene(attacker, 'attacking');
  assert.deepEqual(talk.attacking.options.map((o) => o.act), ['stand_down', 'side']);
  assert.ok(talk[talk.attacking.options[1].to!] && talk[talk.attacking.options[1].found!]);
  assert.equal(attacker.scenes.attacking.options.length, 1, 'what was written stays as it is');
  const before = { ...attacker.bonds.p1 };
  assert.equal(v.soc.side(attacker, 'p3'), true);
  assert.equal(attacker.bonds.p1.relation, 'friendly');
  assert.ok(attacker.bonds.p1.trust > before.trust && attacker.bonds.p1.attachment > before.attachment);
  assert.equal(victim.bonds.p1.relation, 'hostile');
  v.soc.hurt('p3', 'p1', true, victim);
  assert.equal(v.soc.after('p4'), 'p3', 'your ally helps');
  assert.equal(v.soc.after('p2'), 'p3');
  const close = attacker.bonds.p1.attachment;
  v.soc.killed('p3', 'p1', 'sword', victim);
  assert.ok(attacker.bonds.p1.attachment > close && attacker.bonds.p1.guilt < 20, 'doing it together brings you closer');
});

test('whoever ends up in the white walks out of it', () => {
  const white = over.hexes.hexes.filter((h) => h.biome === 'white');
  assert.ok(white.length);
  for (const day of [1, 4]) for (const follows of [false, true]) for (const hex of white) for (let k = 0; k < 12; k++) {
    const v = village(3);
    v.g.day = day;
    v.quiet();
    const m = v.m('p2');
    const r = holesAt(over, day, 480).find((h) => dist(h, hex) < 1)!.r + 100;
    const at = { x: hex.x + Math.cos(k) * r, y: hex.y + Math.sin(k) * r };
    if (over.hexes.at(at.x, at.y)?.biome !== 'white' || !v.env.standable(at.x, at.y)) continue;
    Object.assign(m, { ...at, inside: null, withPlayer: follows ? 'follows' : null });
    if (follows) Object.assign(v.player, { x: at.x + 40, y: at.y }); // standing in there with them
    for (let s = 0; s < 60 && over.hexes.at(m.x, m.y)?.biome === 'white'; s++) v.run(1);
    assert.ok(v.soc.state.minds.includes(m), 'without falling into the hole');
    assert.notEqual(over.hexes.at(m.x, m.y)?.biome, 'white', `day ${day}, ${follows}, ${k}`);
  }
});

test('contestants hold still when something moves under the water, and swim on afterwards', () => {
  const deep = over.water.find((q) => q.deep)!.deep!;
  const env = new ZoneEnv(over);
  // A long way through open water: no rocks and no whirlpool.
  const lines = Array.from({ length: 48 * 14 }, (_, i) => {
    const [a, off] = [((i % 48) * Math.PI) / 24, (Math.floor(i / 48) / 14) * deep.r];
    const at = (d: number) => ({ x: deep.x + Math.cos(a) * off - Math.sin(a) * d, y: deep.y + Math.sin(a) * off + Math.cos(a) * d });
    return Array.from({ length: 25 }, (_, k) => at((k - 12) * 40));
  });
  const line = lines.find((l) => env.clear(l[0], l[24]) && l.every((p) => env.depth(p.x, p.y) === 2 && env.standable(p.x, p.y) && !Math.hypot(env.drift(p.x, p.y).x, env.drift(p.x, p.y).y)))!;
  assert.ok(line);
  const [from, to] = [line[0], line[24]];
  const swim = (seed: number, iq: number, aware: boolean) => {
    const v = village(3, undefined, seed);
    v.quiet();
    const m = v.m('p2');
    Object.assign(m, { ...from, iq, inside: null });
    const world = new World(0, 0, new ZoneEnv(over));
    const me = wake(world, { id: 'c:p2', ...from, kind: 'contestant' }, () => 0.5, 'sword');
    const rng = new Rng(seed);
    const sea = new Hazards(() => rng.next());
    v.host.fighter = (id) => (id === 'p2' ? me.me : null);
    if (aware) v.host.below = () => sea.shadow;
    const r = v.soc.run(m);
    let t = 0;
    let laps = 0; // there and back again
    for (let n = 0; t < 600 && me.me.state !== 'dead' && laps < 6; n++, t += 1 / 60) {
      const goal = laps % 2 ? from : to;
      if (dist(me.me, goal) < 60) laps++;
      if (n % Math.round(TICK * 60) === 0) v.soc.tick();
      r.path = [{ ...goal }];
      world.step(1 / 60, new Map([[me.me.id, v.soc.intent('p2', world, me.brain!, 1 / 60, [])]]));
      sea.step(world, me.me, 1 / 60, noDangers(), { x0: 0, y0: 0, x1: 1, y1: 1 });
    }
    return { dead: me.me.state === 'dead', there: laps === 6, t: Math.round(t), laps, said: v.g.said };
  };
  const seeds = Array.from({ length: 8 }, (_, i) => i + 1);
  assert.ok(seeds.filter((s) => swim(s, 100, false).dead).length >= 5, 'it is dangerous for whoever just goes on');
  for (const iq of [60, 100, 150]) for (const s of seeds) {
    const x = swim(s, iq, true);
    assert.ok(!x.dead && x.there, `iq ${iq}, seed ${s}: ${JSON.stringify(x)}`);
  }
});

test('whoever is asked to join looks at the whole group', () => {
  const set = (b: Bond, trust: number, extra: Partial<Bond> = {}) => Object.assign(b, stranger(), { trust, ...extra });
  const ask = (you: number, other: number, extra: Partial<Bond> = {}) => {
    const v = village(4);
    v.quiet();
    for (const id of ['p2', 'p3']) Object.assign(wants(v.m(id), {}), { ...over.start, inside: null, independence: 50, mixes: 10 });
    v.soc.join(v.m('p2'), 'follows');
    set(v.m('p3').bonds.p1, you);
    set(v.m('p3').bonds.p2, other, extra);
    return { v, ...v.soc.tag('p3', 'follows') };
  };
  assert.equal(ask(66, 45).yes, true, 'a stranger in the group doesn\'t matter');
  const put = ask(66, 10, { guilt: 95, aggression: 40 });
  assert.equal(put.yes, false);
  assert.match(put.line, new RegExp(put.v.soc.name('p2')));
  assert.equal(ask(40, 45).yes, false);
  assert.equal(ask(5, 95, { attachment: 80, relation: 'friendly' }).yes, false, 'but who asks still counts most');

  // Among themselves too, even if it was planned differently this morning.
  for (const awful of [false, true]) {
    const v = village(4);
    v.quiet();
    Object.assign(v.m('p3'), { party: 'p2' });
    for (const m of v.soc.state.minds) wants(m, {}, { mixes: 10, independence: 40 });
    set(v.m('p3').bonds.p2, 70, { relation: 'friendly' });
    set(v.m('p2').bonds.p3, 70, { relation: 'friendly' });
    set(v.m('p4').bonds.p2, 70);
    set(v.m('p2').bonds.p4, 70);
    set(v.m('p4').bonds.p3, awful ? 5 : 45, awful ? { guilt: 95 } : {});
    v.soc.meet(v.m('p2'), v.m('p4'), { ...step('approach', { who: 'p4', about: 'ally', outcome: 'accept', line: 'Join us.', reply: 'Gladly.' }) });
    v.run(1);
    assert.equal(v.soc.crew('p4').includes('p2'), !awful);
  }

  // Asked out of the blue, somebody can still say no because of who is there. Once they said yes in a conversation, they come.
  const v = village(4);
  v.soc.join(v.m('p2'), 'follows');
  Object.assign(v.m('p3').bonds.p2, { relation: 'hostile' });
  assert.equal(v.soc.tag('p3', 'follows').yes, false);
  // A save from when that yes didn't count: the topic that leads to it can be brought up again, and nothing else can.
  const line = (say: string, to: string | null, act: 'ally' | null = null) => ({ say, to, effect: {}, act, found: null });
  v.m('p3').talk = { start: { says: 'Hey.', options: [line('Come with us.', 'come'), line('How are you?', null)] }, come: { says: 'Is she there?', options: [line('She is.', 'in', 'ally')] }, in: { says: 'Then I\'m in.', options: [] } };
  v.m('p3').spent = ['Come with us.', 'How are you?'];
  v.soc.catchUp();
  assert.deepEqual(v.m('p3').spent, ['How are you?']);
  assert.match(v.soc.join(v.m('p3')), /P3 is following you/);
  assert.equal(v.m('p3').withPlayer, 'follows');
  assert.equal(v.m('p3').bonds.p2.relation, 'neutral');
  // Their own leader is against it, so they come alone. And whoever leads your group has to put up with them.
  const w = village(5);
  Object.assign(w.m('p3'), { party: 'p2' });
  Object.assign(w.m('p2').bonds.p1, { relation: 'hostile' });
  w.soc.join(w.m('p3'), 'follows');
  assert.deepEqual(w.soc.band().map((m) => m.id), ['p3']);
  const x = village(5);
  x.soc.join(x.m('p2'), 'leads');
  Object.assign(x.m('p2').bonds.p3, { relation: 'hostile', guilt: 95 });
  assert.match(x.soc.join(x.m('p3')), /joins your group/);
  assert.deepEqual(x.soc.band().map((m) => m.id), ['p2', 'p3']);
});

test('a way out makes people come along for now, whether they trust you or not', () => {
  const ask = (opened: 'few' | null, change: Partial<Bond> = {}) => {
    const v = village(4);
    v.quiet();
    v.g.day = 5;
    for (const id of ['p2', 'p3']) Object.assign(wants(v.m(id), {}), { ...over.start, inside: null, independence: 45 });
    v.soc.join(v.m('p2'), 'follows');
    v.g.story.opened = opened;
    Object.assign(v.m('p3').bonds.p1, stranger(), { trust: 18, guilt: 22, aggression: 44 }, change);
    Object.assign(v.m('p3').bonds.p2, stranger(), { trust: 5, guilt: 32, aggression: 58 });
    return { v, ...v.soc.tag('p3', 'follows') };
  };
  const nights = (v: ReturnType<typeof village>) => Array.from({ length: 200 }, (_, s) => v.soc.restless(s)).filter((x) => x.includes('p3')).length;
  assert.equal(ask(null).yes, false);
  assert.equal(ask('few', { relation: 'hostile', guilt: 90 }).yes, false, 'enemies still say no');
  const { v, yes, line } = ask('few');
  assert.equal(yes, true);
  assert.match(line, /For now/);
  assert.equal(v.m('p3').withPlayer, 'follows');
  v.run(60);
  assert.equal(v.m('p3').withPlayer, 'follows', 'they stay for the day');
  v.g.day++;
  assert.ok(nights(v) > 60 && nights(v) < 140, `about every second night they think about leaving: ${nights(v)}`);
  const party = { members: v.soc.band(), leader: 'p1', player: 'p1', restless: ['p3'], passing: ['p3'] };
  assert.match(writeCamp(v.soc.state, v.config, party, 6), /only because there is a way out/);
  assert.match(writeCamp(v.soc.state, v.config, party, 6), /wonders whether staying/);
  // It comes up at the fire every night, also when they mean to stay.
  const stays = writeCamp(v.soc.state, v.config, { ...party, restless: [] }, 6);
  assert.match(stays, /only because there is a way out/);
  assert.match(stays, /don't leave tonight/);
  assert.doesNotMatch(writeCamp(v.soc.state, v.config, { ...party, restless: [], passing: [] }, 6), /only because there is a way out/);
  // The built-in talk brings it up too.
  Object.assign(v.m('p3').bonds.p2, stranger());
  for (const id of ['p1', 'p3']) Object.assign(v.m('p2').bonds[id], stranger(), { trust: 60 });
  Object.assign(v.m('p3').bonds.p1, { trust: 15, aggression: 20 });
  const talk = (restless: string[]) => plainCamp(v.soc.state, { ...party, restless }, 6, (id) => v.soc.name(id), (m) => v.soc.nerve(m), new Rng(1)).scene;
  assert.match(talk(['p3']).alone.lines[0].says, /way out/);
  assert.equal(talk([]).alone, undefined);
  assert.ok(talk([]).after.lines.some((l) => l.who === 'p3' && /way out|same door/.test(l.says)));
  Object.assign(v.m('p3').bonds.p1, { trust: 90, attachment: 50, guilt: 0, aggression: 0 });
  assert.equal(v.soc.passing(v.m('p3')), false, 'by now they trust you');
});

test('friends join a fight when it starts, not when somebody gets hit', () => {
  const near = () => {
    const v = village(5);
    v.quiet();
    ['p1', 'p2', 'p3', 'p4', 'p5'].forEach((id, i) => {
      const at = { x: over.start.x + i * 45, y: over.start.y };
      if (id === 'p1') Object.assign(v.player, at);
      else Object.assign(v.m(id), { ...at, inside: null, hero: 0, moral: 80, bonds: Object.fromEntries(Object.entries(v.m(id).bonds).map(([k]) => [k, stranger()])) });
    });
    friends(v, 'p2', 'p1');
    return v;
  };
  // You start it.
  const v = near();
  v.soc.join(v.m('p2'), 'follows');
  v.soc.attack(v.m('p3'));
  v.run(TICK);
  assert.equal(v.soc.after('p2'), 'p3');
  assert.equal(v.soc.after('p4'), null, 'strangers stay out of it');
  // Joining you doesn't mean that they approve.
  const guilt = v.m('p2').bonds.p1.guilt;
  v.soc.hurt('p3', 'p1', true, v.m('p3'));
  assert.ok(v.m('p2').bonds.p1.guilt > guilt, 'you still attacked somebody who did nothing');

  // They start it.
  const w = near();
  w.soc.run(w.m('p3')).foe = 'p1';
  w.soc.run(w.m('p3')).foeT = 25;
  w.run(TICK);
  assert.equal(w.soc.after('p2'), 'p3');

  // The other side has allies as well, and a friend of both goes for neither.
  const u = near();
  u.soc.join(u.m('p2'), 'follows');
  friends(u, 'p4', 'p3');
  for (const id of ['p1', 'p3']) friends(u, 'p5', id);
  u.soc.attack(u.m('p3'));
  u.run(TICK);
  assert.deepEqual(['p2', 'p4'].map((id) => u.soc.after(id)), ['p3', 'p1']);
  assert.ok(!['p1', 'p3'].includes(u.soc.after('p5') ?? ''));

  // Nobody runs over because of something they can't see.
  const x = near();
  Object.assign(x.m('p2'), { x: x.m('p2').x + 3000 });
  x.soc.attack(x.m('p3'));
  x.run(TICK);
  assert.equal(x.soc.after('p2'), null);
});

/** Somebody who decides, and people as they see them. Everything is average unless it says otherwise. */
const judge = (more: Partial<Omit<Judge, 'goals'>> = {}, goals: Partial<Goals> = { survive: 'major' }): Judge =>
  ({ sharp: 50, moral: 60, violent: 20, nerve: 50, mixes: 70, patience: 50, tolerance: 30, independence: 40, ...more, goals: { survive: 'none', save: 'none', own: 'none', ...goals } });
let count = 0;
const body = (view: Partial<View> = {}, more: Partial<Person> = {}): Person =>
  ({ id: `x${count++}`, view: seems(view), trust: 45, attachment: 0, guilt: 0, aggression: 0, hostile: false, friendly: false, ...more });
const [saint, killer, ace, fool] = [{ good: 80 }, { good: 20, violent: 80 }, { sharp: 80, skill: 80 }, { sharp: 25, skill: 25 }];

test('leaders who want to survive let in whoever is of use to them', () => {
  const why = (j: Judge, o: Person, rest: Person[] = []) => admits(j, o, rest).why;
  const wise = { sharp: 75 };
  assert.equal(why(judge(wise), body({ ...saint, ...ace })), null);
  assert.equal(why(judge(wise), body({ ...saint, ...fool })), 'useless');
  assert.equal(why(judge(wise), body({ good: 60, violent: 80, sharp: 62, skill: 62 })), 'violent');
  assert.equal(why(judge(wise), body({ good: 60, violent: 80, ...ace })), null, 'really good people may be dangerous');
  assert.equal(why(judge(wise), body({ good: 25, sharp: 75 })), null, 'somebody clever and evil is better watched');
  assert.equal(why(judge({ ...wise, mixes: 0 }), body({ good: 25, sharp: 75 })), 'evil', 'unless they can\'t stand to be near them');
  const cold = { sharp: 75, moral: 20 };
  assert.equal(why(judge(cold), body({ ...ace, good: 45 })), null);
  assert.equal(why(judge(cold), body(ace)), 'wolves', 'half of two would be decent and clever');
  assert.equal(why(judge(cold), body({ ...ace, violent: 80, good: 20 })), 'violent');
  assert.equal(why(judge(cold), body({ ...fool, violent: 80, good: 20 })), null, 'muscle');
  assert.equal(why(judge(cold), body(fool)), null, 'a pawn');
  assert.equal(why(judge(cold), body(fool), [body(fool), body(fool)]), 'useless', 'two are enough');
  assert.equal(why(judge({ ...cold, moral: 20 }), body({ ...ace, good: 80 }), [body(saint)]), 'wolves');
  assert.equal(why(judge({ ...cold, nerve: 90 }), body({ ...ace, good: 80 }), [body(saint)]), null, 'bold ones risk it');
  assert.equal(why(judge(), body(killer)), 'violent');
  assert.equal(why(judge({ moral: 20 }), body(fool)), 'useless');
  assert.equal(why(judge({ moral: 20 }), body(ace), [body(), body(), body()]), 'crowd');
});

test('whoever is asked goes by who is in the group', () => {
  const why = (j: Judge, lead: Person, rest: Person[] = [], t = {}) => joins(j, lead, rest, t).why;
  const wise = judge({ sharp: 75 });
  assert.equal(why(wise, body(saint), [body(saint)]), null);
  assert.equal(why(wise, body({ good: 30 }), [body(saint)]), 'shady');
  assert.equal(why(judge({ sharp: 75, nerve: 90 }), body({ good: 30, ...ace }), [body(ace)]), null);
  assert.equal(why(wise, body(saint), [body(saint), body(saint), body(saint)]), 'crowd');
  assert.equal(why(wise, body(saint), [body(saint), body(saint), body(saint)], { stay: true }), null, 'it takes more to leave than not to join');
  assert.equal(why(judge(), body(saint), [body(killer), body(killer)]), 'shady');
  const low = judge({ moral: 20 });
  assert.equal(why(low, body({}, { trust: 30 })), 'cold');
  assert.equal(why(low, body({}, { trust: 60 })), null);
  const pal = () => body({}, { trust: 60, friendly: true });
  assert.equal(why(low, pal(), [pal(), pal(), pal()]), 'crowd', 'too many to get rid of');
  assert.equal(why(judge({}, { save: 'major' }), body(saint), [body(killer), body(killer)]), 'shady');
  // A way out counts for more than any plan, but not for more than an enemy.
  assert.equal(why(low, body({}, { trust: 10 }), [], { out: true }), null);
  assert.equal(why(low, body({}, { hostile: true }), [], { out: true }), 'hostile');
});

test('a goal of their own needs people who fit it, and somebody without goals goes by liking', () => {
  const own = judge({}, { own: 'major' });
  assert.equal(admits(own, body({ align: 70 }), []).ok, true);
  assert.equal(admits(own, body({ align: 20 }), []).why, 'aim');
  assert.equal(admits(own, body({ align: 20, ...ace }), []).ok, true);
  assert.equal(admits({ ...own, patience: 90 }, body({ align: 20 }, { attachment: 40 }), []).ok, true, 'people they like may get in the way a little');
  assert.equal(joins({ ...own, patience: 90 }, body({ align: 20 }, { attachment: 40 }), []).why, 'aim');
  const idle = judge({}, {});
  assert.equal(joins(idle, body({}, { trust: 60 }), []).ok, true);
  assert.equal(joins(idle, body({}, { trust: 30 }), []).why, 'cold');
  assert.equal(joins({ ...idle, independence: 95 }, body({}, { trust: 60 }), []).why, 'alone');
  assert.equal(joins(judge({ independence: 95 }), body(saint), []).ok, true, 'with a real plan that doesn\'t matter');
  const cruel = judge({ moral: 10, violent: 90, tolerance: 80 }, {});
  assert.equal(joins(cruel, body(saint, { trust: 70 }), []).why, 'tame');
  assert.equal(joins({ ...cruel, tolerance: 20 }, body(saint, { trust: 70 }), []).ok, true);
});

test('a first talk leaves an impression, and clever people without morals hide theirs', () => {
  const v = village(4);
  v.quiet();
  Object.assign(v.m('p2'), { iq: 140 });
  Object.assign(v.m('p3'), { iq: 135, moral: 5 });
  Object.assign(v.m('p4'), { iq: 70, moral: 5 });
  for (const id of ['p3', 'p4']) v.soc.impress(v.m('p2'), id);
  const [sly, dull] = ['p3', 'p4'].map((id) => v.m('p2').views[id]);
  assert.ok(sly.met && sly.sharp > dull.sharp + 25);
  assert.ok(sly.good > dull.good + 10);
  const once = { ...sly };
  v.soc.impress(v.m('p2'), 'p3');
  assert.deepEqual(v.m('p2').views.p3, once, 'once a day');
  const read = readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4'], 'p1')!;
  assert.equal(Math.round(read.minds[0].views.p3.sharp), Math.round(once.sharp));
});

test('older games know allies as friends', () => {
  const v = village(3);
  const old = JSON.parse(JSON.stringify(v.soc.state));
  old.minds[0].bonds.p1.relation = 'ally';
  for (const k of ['mixes', 'nerve', 'patience', 'goals', 'aim', 'views']) delete old.minds[0][k];
  const m = readSociety(old, ['p1', 'p2', 'p3'], 'p1')!.minds[0];
  assert.deepEqual([m.bonds.p1.relation, m.goals, m.nerve, m.views], ['friendly', null, null, {}]);
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 1), /"nerve"[^]*Only needed for c2, c3/);
});

test('a character who was written before a stat existed only gets that one', () => {
  const id = (s: unknown) => String(s);
  const w = { ...readStats({ iq: 120, morality: 33, tolerance: 20, curiosity: 1, independence: 2, unfazed: false, breaks: 'run', seat: 'beg' }, id), version: 1 };
  const need = gaps(w, ['a', 'b']);
  assert.deepEqual([[...need.stats].sort(), need.thinks], [['aim', 'cope', 'goals', 'mixes', 'nerve', 'patience'], ['a', 'b']]);
  const got = readStats({ iq: 80, morality: 90, nerve: 70, mixes: 30, patience: 40, cope: 50, goals: { survive: 'major', save: 'none', own: 'none' }, thinks: { a: [45, 0, 60, 50, 55, 35, 50], b: [1, 2] } }, id);
  const next = filled(w, got, ['a', 'b']);
  assert.deepEqual([next.iq, next.moral, next.nerve, next.version], [120, 33, 70, VERSION], 'the rest stays, also when it was changed by hand');
  assert.deepEqual([next.thinks.a.sharp, gaps(next, ['a', 'b'])], [60, { stats: [], thinks: ['b'] }], 'an incomplete opinion is asked for again');
  assert.deepEqual(gaps(next, ['a', 'c']).thinks, ['c'], 'so is one about somebody new');
  assert.ok(Object.values(SINCE).every((n) => n <= VERSION));
});

test('when two people claim a group, everybody picks a side in turn', () => {
  const same = <T>(l: T[]) => l;
  // c goes wherever d isn't, d only likes one of them, e likes both, f likes neither.
  const likes: Record<string, [number, number]> = { c: [0, 0], d: [-20, 20], e: [30, 20], f: [-30, -30] };
  const rift = (favoured: string, joins: (id: string, lead: string, others: string[]) => boolean = () => false) =>
    takeSides({ a: 'a', b: 'b', favoured, joins, likes: (id, lead) => likes[id][lead === 'a' ? 0 : 1], shuffle: same }, ['c', 'd', 'e', 'f']);
  assert.deepEqual(rift('a', (id, _, others) => id === 'c' && others.includes('d')), { sides: { a: ['c', 'e'], b: ['d'] }, alone: ['f'] } satisfies object, 'liking the old leader out of habit is enough for somebody who feels nothing');
  assert.deepEqual(rift('a', (id, lead) => id === 'f' && lead === 'b').sides.b, ['f', 'd'], 'who only fits into one group goes first');
  likes.e = [20, 23];
  assert.ok(rift('a').sides.a.includes('e') && rift('b').sides.b.includes('e'), 'habit tips the scales');
  likes.c = [-3, -9];
  assert.ok(rift('a').sides.a.includes('c'));
});

test('a group can break in two over who leads it, or change hands', () => {
  const v = village(7);
  v.quiet();
  for (const m of v.soc.state.minds) Object.assign(m, { x: v.player.x, y: v.player.y });
  const ids = ['p2', 'p3', 'p4', 'p5', 'p6'];
  const group = () => { for (const id of ids) Object.assign(v.m(id), { withPlayer: 'follows', party: null }); };
  group();
  for (const id of ids) for (const b of Object.values(v.m(id).bonds)) Object.assign(b, { trust: 90, attachment: 60, relation: 'friendly', guilt: 0, aggression: 0 });
  assert.ok(Array.from({ length: 40 }, (_, s) => v.soc.rival(s)).every((x) => !x), 'nobody takes over what they are happy with');
  Object.assign(v.m('p2'), { nerve: 90, independence: 80 });
  Object.assign(v.m('p2').bonds.p1, { trust: 15, attachment: -20, relation: 'neutral' });
  const nights = Array.from({ length: 100 }, (_, s) => v.soc.rival(s)?.id);
  assert.ok(nights.filter((x) => x === 'p2').length > 30 && nights.some((x) => !x), 'somebody who isn\'t does, on some nights');
  for (const id of ['p3', 'p4']) Object.assign(v.m(id).bonds.p1, { trust: 5, attachment: -60, relation: 'neutral' });
  for (const id of ['p5', 'p6']) Object.assign(v.m(id).bonds.p2, { trust: 5, attachment: -60, relation: 'neutral' });
  for (const id of ids) wants(v.m(id), {});
  const { sides } = v.soc.split('p1', 'p2', 'p1');
  assert.deepEqual([sides.p1.sort(), sides.p2.sort()], [['p5', 'p6'], ['p3', 'p4']]);
  assert.deepEqual([v.soc.crew('p1').sort(), v.soc.crew('p2').sort()], [['p1', 'p5', 'p6'], ['p2', 'p3', 'p4']]);
  group();
  v.soc.handOver('p1', 'p2');
  assert.equal(v.soc.leader()?.id, 'p2');
  assert.equal(v.soc.band().length, 5, 'nobody is lost when it is handed over');
  v.soc.split('p2', 'p1', 'p2');
  assert.equal(v.soc.leader(), null);
  assert.ok(!v.soc.band().includes(v.m('p2')), 'the player can claim it, too');
});

test('a mind wears down in the long run, and that shows', () => {
  const late = (cope: number, out = false) => {
    const v = village(4);
    v.quiet();
    v.m('p2').cope = cope;
    v.soc.crow.state.dead = true;
    if (out) v.soc.omen('grate');
    for (let day = 2; day <= 7; day++) { v.g.day = day; v.g.minutes = 480; v.soc.dawn(SEED); }
    return v.m('p2');
  };
  const [hard, soft, hopeful] = [late(95), late(5), late(5, true)];
  assert.ok(hard.deep > soft.deep + 25 && hard.moral > soft.moral, `${hard.deep} ${soft.deep}`);
  assert.ok(hopeful.deep > soft.deep + 25, 'a way out holds them together');
  assert.ok(reins({ ...hard, moral: 50, deep: 0 }) < 20 && reins({ ...hard, moral: 50, deep: 100 }) === 50);
  assert.ok(soft.image !== null && soft.image >= 0 && soft.image <= 100);
  const v = village(4);
  const m = v.m('p2');
  m.image = 77;
  const prompt = writeLetter(v.soc.state, v.config, 'p1', 2);
  assert.match(prompt, /Believes the others trust them: 77[^]*"cope" \(0 to 100\)/);
  const reply = readReply(JSON.stringify({ day: 2, characters: { c2: { image: 12, cope: 88, plan: [{ do: 'bunker' }] } } }), v.soc.state, v.config, 2);
  applyReply(v.soc.state, reply, 2);
  assert.deepEqual([m.image, m.cope], [12, 88]);
  const saved = readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4'], 'p1')!.minds[0];
  assert.deepEqual([saved.image, saved.cope, saved.deep], [12, 88, m.deep]);
  const { deep: _, cope: __, image: ___, ...old } = JSON.parse(JSON.stringify(m));
  assert.equal(readSociety({ minds: [old] }, ['p1', 'p2', 'p3', 'p4'], 'p1')!.minds[0].deep, 100, 'older saves start fresh');
});

test('the day after nobody died, somebody is taken, and can be saved', () => {
  const set = () => {
    const v = village(8);
    v.quiet();
    for (const id of ['p2', 'p3', 'p4']) Object.assign(v.m(id), { withPlayer: 'follows' });
    for (const id of ['p5', 'p6', 'p7', 'p8']) v.soc.state.minds = v.soc.state.minds.filter((m) => m.id !== id);
    v.g.day = 2;
    v.soc.dawn(SEED);
    return v;
  };
  const v = set();
  const { crow } = v.soc;
  const t = crow.state.taken!;
  assert.ok(t && ['p2', 'p3', 'p4'].includes(t.who) && t.head === 'p1' && !t.marks.length);
  assert.ok(!v.soc.band().some((m) => m.id === t.who) && v.soc.band().length === 2);
  const at = { x: v.m(t.who).x, y: v.m(t.who).y };
  v.run(60);
  assert.deepEqual({ x: v.m(t.who).x, y: v.m(t.who).y }, at, 'they stay where he put them');
  const members = v.soc.band();
  const camp = writeCamp(v.soc.state, v.config, { members, leader: 'p1', player: 'p1' }, 2, (p) => v.soc.region(p));
  assert.match(camp, /SOMEBODY IS MISSING[^]*Nobody has any idea/);
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 2, v.soc.state.minds, placesOf(over, false)), /SOMEBODY DISAPPEARED[^]*"relief"/);
  const saved = readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'], 'p1')!;
  assert.deepEqual(saved.crow, crow.state);
  const before = v.m(t.who).bonds.p1.trust;
  const mate = members.find((m) => m.id !== t.who)!;
  Object.assign(mate.bonds[t.who], { trust: 90, attachment: 80 });
  const liked = mate.bonds.p1.trust;
  crow.free(['p1']);
  assert.ok(v.m(t.who).bonds.p1.trust > before && mate.bonds.p1.trust > liked);
  assert.equal(v.soc.band().length, 3, 'back where they belong');
  assert.equal(crow.settled(mate.id, 2), 'saved');

  const late = set();
  const { who } = late.soc.crow.state.taken!;
  late.soc.crow.dusk();
  assert.equal(late.soc.mind(who), undefined);
  assert.equal(late.soc.state.bodies.find((b) => b.id === who)?.cause, 'crow');
  late.g.day = 3;
  late.soc.dawn(SEED);
  assert.equal(late.soc.crow.state.taken, null, 'somebody died, so he stays away');
  const over2 = set();
  over2.soc.crow.dusk();
  over2.g.day = 3;
  over2.soc.crow.state.dead = true;
  over2.soc.state.log = [];
  over2.soc.dawn(SEED);
  assert.equal(over2.soc.crow.state.taken, null, 'once he is dead, it is over');
});

test('people on their own leave word, and others may come by', () => {
  const v = village(5);
  v.quiet();
  v.g.day = 2;
  v.soc.crow.dawn(SEED);
  const t = v.soc.crow.state.taken!;
  assert.ok(t.head === null && t.marks.length === 5 && t.marks.every((p) => v.env.standable(p.x, p.y)));
  const good = v.soc.state.minds.find((m) => m.id !== t.who)!;
  Object.assign(good, { moral: 100, nerve: 100, hp: 100, x: t.x + 50, y: t.y });
  Object.assign(good.bonds[t.who], { trust: 90, attachment: 90, relation: 'friendly' });
  assert.ok(v.soc.crow.brave(good, t.who) && !v.soc.crow.brave({ ...good, moral: 0, bonds: { [t.who]: { ...good.bonds[t.who], attachment: -80, trust: 5 } } }, t.who));
  t.guarded = false;
  v.soc.crow.passersby();
  assert.equal(v.soc.crow.state.taken, null);
  assert.ok(v.m(t.who).bonds[good.id].trust > 60);
});

test('the machine only lets one of two live, and whoever decides is remembered for it', () => {
  let traps = 0;
  for (let s = 1; s <= 60; s++) {
    const v = village(8, undefined, s);
    v.g.day = 5;
    v.soc.state.log.push({ day: 4, kind: 'death', text: '', who: [] } as never);
    for (const id of ['p2', 'p3', 'p4']) Object.assign(v.m(id), { withPlayer: 'follows' });
    v.soc.crow.dawn(s);
    const { trap } = v.soc.crow.state;
    if (!trap) continue;
    traps++;
    const [a, b] = trap.held.map((c) => c.who);
    const cast = v.soc.crow.cast(s)!;
    assert.ok(cast.there.includes('p1') && !cast.there.includes(a) && !cast.there.includes(b));
    if (trap.held.every((c) => c.head === 'p1')) assert.equal(cast.by, 'p1', 'two from your own group are yours to decide about');
    const both = s % 4 === 0;
    v.soc.crow.pulled(cast.by, both ? null : a, cast.there, { x: 0, y: 0 });
    assert.equal(!!v.soc.mind(a), !both);
    assert.equal(v.soc.mind(b), undefined);
    assert.equal(v.soc.crow.state.trap, null);
  }
  assert.ok(traps > 8 && traps < 30, `${traps} of 60`);
});

test('when he finds the fire, everybody ends up somewhere else', () => {
  let dead = 0;
  for (let s = 1; s <= 40; s++) {
    const v = village(7, undefined, s);
    for (const m of v.soc.state.minds) m.withPlayer = 'follows';
    const r = v.soc.crow.scatter(s);
    if (r.dead) dead++;
    assert.ok(r.groups.every((g) => g.length >= 1 && g.length <= 3) && r.groups.flat().length === 7 - (r.dead ? 1 : 0));
    assert.deepEqual(v.soc.crew('p1').sort(), ['p1', ...r.mine].sort());
    assert.ok(v.env.standable(r.at.x, r.at.y));
  }
  assert.ok(dead > 3 && dead < 20, `${dead}`);
});

test('five hits drive him off, whatever they are made with', () => {
  const w = new World(2000, 2000);
  const spawn = { id: 'crow:out', x: 500, y: 500, kind: 'crow' as const };
  const { me } = wake(w, spawn, () => 0.3);
  Object.assign(me, { counted: true, hp: 5, maxHp: 5 });
  const you = w.add({ name: 'you', team: 1, x: 560, y: 500, slots: [{ id: 'sword', ammo: 0 }] });
  let n = 0;
  for (let t = 0; t < 30 && me.hp > 0; t += 1 / 60) {
    you.x = me.x + 60; you.y = me.y; you.facing = Math.PI;
    const had = me.hp;
    w.step(1 / 60, new Map([[you.id, { ...idleIntent(Math.PI), attack: 'thrust' as const }]]));
    if (me.hp < had) { n++; assert.equal(had - me.hp, 1); }
  }
  assert.equal(n, 5);
});

test('his lair is under the tunnels', () => {
  const tunnels = makeZone(SEED, over, 'tunnels')!;
  const hole = tunnels.portals.find((p) => p.zone === 'lair')!;
  const env2 = new ZoneEnv(tunnels);
  assert.ok(hole && env2.standable(hole.x, hole.y));
  const room = makeZone(SEED, over, 'lair')!;
  assert.ok(room.spawns.some((s) => s.kind === 'crow') && room.portals[0].zone === 'tunnels');
  const env3 = new ZoneEnv(room);
  for (const p of [...room.spawns, ...room.loot, ...room.portals]) assert.ok(env3.standable(p.x, p.y));
  assert.ok(env3.clear(room.portals[0], room.spawns[0]));
});

test('the fewer people are left, the fewer events there are', () => {
  for (const [alive, least, most] of [[9, 4, 5], [7, 4, 5], [6, 4, 4], [5, 3, 3], [4, 2, 2], [3, 1, 1], [2, 1, 1]]) {
    const v = village(alive);
    const places = placesOf(over, true);
    for (const group of [[], ['p2']]) for (let s = 0; s < 40; s++) {
      const n = plotsFor(new Rng(s), v.soc.state.minds, (id) => v.soc.name(id), 'p1', 1 + (s % 6), group).length;
      assert.ok(n <= most && n >= 1, `${alive} alive, ${group.length ? 'with' : 'without'} a group: ${n}`);
      if (!group.length && s % 6 === 0) assert.ok(n >= least);
    }
    assert.match(writeLetter(v.soc.state, v.config, 'p1', 3, undefined, places), least === most ? new RegExp(`exactly ${most} event`) : /4 or 5 events/);
  }
});

test('walking out on a group that somebody else leads hands it back to them, not to the player', () => {
  const v = village(5);
  for (const m of v.soc.state.minds) for (const b of Object.values(m.bonds)) Object.assign(b, { relation: 'friendly', trust: 80, attachment: 70 });
  v.m('p2').withPlayer = 'leads';
  v.m('p3').party = v.m('p4').party = 'p2';
  const told: string[] = [];
  v.host.tell = (t) => told.push(t);
  v.soc.quit();
  assert.ok(!told.some((t) => t.startsWith('You lead')), told.join(' / '));
  assert.deepEqual(v.soc.crew('p2').sort(), ['p2', 'p3', 'p4']);
  assert.deepEqual(v.soc.band(), []);
});

test('nobody follows their leader through a door from the other end of the map', () => {
  const v = village(4);
  v.quiet();
  const door = over.portals.find((p) => p.zone.startsWith('in:') && over.buildings.get(p.zone.split(':')[1])?.kind === 'house')!;
  Object.assign(v.m('p2'), { x: door.x, y: door.y });
  Object.assign(v.m('p3'), { x: door.x + 60, y: door.y, party: 'p2' });
  Object.assign(v.m('p4'), { x: door.x + 3000, y: door.y, party: 'p2' });
  (v.soc as unknown as { enter(m: Mind, zone: string): boolean }).enter(v.m('p2'), door.zone);
  assert.deepEqual(['p2', 'p3', 'p4'].map((id) => v.m(id).inside), [door.zone, door.zone, null]);
});

test('somebody who picks up a gun in the middle of a swing stops swinging', () => {
  const v = village(3);
  const m = v.m('p2');
  m.slots = [{ id: 'sword', ammo: 0 }];
  const world = new World(9000, 9000);
  const f = world.add({ name: 'p2', team: 5, x: 300, y: 300, slots: m.slots });
  world.step(1 / 120, new Map([[f.id, { ...idleIntent(0), attack: 'slash' }]]));
  assert.equal(f.state, 'attack');
  v.host.fighter = (id: string) => (id === 'p2' ? f : null);
  (v.soc as unknown as { arm(m: Mind, w: string): void }).arm(m, 'pistol');
  assert.equal(f.slots[f.slot].id, 'pistol');
  for (let i = 0; i < 60; i++) world.step(1 / 120, new Map());
  assert.equal(f.state, 'idle');
});

test('attachment goes below a stranger, down to hatred, and survives a save and Claude\'s reply', () => {
  const b = stranger();
  for (let i = 0; i < 9; i++) nudge(b, { attachment: -25, trust: -25 });
  assert.deepEqual([b.attachment, b.trust], [-100, 0]);
  nudge(b, { attachment: 10 });
  assert.ok(b.attachment > -100 && b.attachment <= -94); // no easier to win back than a stranger
  assert.equal(readBond(['neutral', -80, 20, 0, 30])!.attachment, -80);
  assert.equal(readBond({ relation: 'neutral', attachment: -300, trust: -5, guilt: 0, aggression: 0 })!.attachment, -100);
  const friend = { ...stranger(), relation: 'friendly' as const, trust: 60, attachment: -10 };
  nudge(friend, { attachment: -20 });
  assert.equal(friend.relation, 'neutral');
});

test('losing somebody they hated never lifts or breaks anybody, and hurts less than losing a stranger', () => {
  const left = (attachment: number) => {
    const v = village(4);
    v.m('p2').bonds.p3.attachment = attachment;
    v.m('p2').mind = 80;
    (v.soc as unknown as { mourn(m: Mind, dead: string): number }).mourn(v.m('p2'), 'p3');
    return v.m('p2').mind;
  };
  const [hated, unknown, loved] = [left(-100), left(0), left(80)];
  assert.ok(hated < 80 && hated > unknown && unknown > loved, [hated, unknown, loved].join());
});

test('only attachment can be negative in what Claude writes about first impressions', () => {
  const got = readStats({ thinks: { a: [-20, -80, 50, 50, -5, 35, 50] } }, (x) => x).thinks.a;
  assert.deepEqual([got.trust, got.attachment, got.good], [0, -80, 0]);
});

test('the campfire prompt lists the deaths each person knows about, and hearing it there counts for the player', () => {
  const v = village(5);
  v.quiet();
  for (const id of ['p2', 'p3']) v.m(id).withPlayer = 'follows';
  v.g.player = { ...v.g.player, x: 0, y: 0 };
  Object.assign(v.m('p5'), { x: 9000, y: 9000 });
  v.soc.killed('p5', null, null, v.m('p5'));
  v.m('p2').dead.push('p5');
  const party = { members: v.soc.band(), leader: 'p1', player: 'p1' };
  const write = () => writeCamp(v.soc.state, v.config, party, 2);
  const aware = () => /EACH OF THEM KNOWS ABOUT\n.*\n([^#]*)/.exec(write())![1].split('\n\n')[0].split('\n');
  assert.deepEqual(aware(), ['- The player: none', '- c2 P2: c5 P5', '- c3 P3: none']);
  v.soc.overheard(['p3'], [{ who: 'p2', text: 'P5 is dead.' }]);
  assert.ok(v.soc.state.known.includes('p5') && v.m('p3').dead.includes('p5'));
  assert.ok(!v.soc.state.bodies[0].found.includes('p1'), 'they can still come across the body');
  v.soc.state.bodies[0].found.push('p1');
  assert.deepEqual(aware(), ['- The player: c5 P5 (has seen the body)', '- c2 P2: c5 P5', '- c3 P3: c5 P5']);
});

test('a death counts as told when only the last name is used', () => {
  assert.equal(tells('Doakes is dead.', 'James Doakes', null).dead, true);
  assert.equal(tells('Doakeson is dead.', 'James Doakes', null).dead, false);
});

test('somebody who has seen a body tells you where it is, and it goes on the map', () => {
  const v = village(6);
  v.quiet();
  v.soc.killed('p5', 'p4', 'sword', over.start);
  const body = v.soc.state.bodies[0];
  Object.assign(body, { found: ['p2', 'p4', 'p6'], saw: [], marked: undefined });
  v.soc.learn('p5');
  const ask = (id: string) => v.soc.question(v.m(id), 'p5', 'body').says;
  assert.match(ask('p3'), /only heard/);
  assert.match(ask('p4'), /never saw a body/); // who did it won't lead you there
  Object.assign(v.m('p6').bonds.p1, { trust: 5 });
  v.m('p6').withPlayer = 'follows'; // travelling together doesn't mean they trust you
  assert.match(ask('p6'), /yourself/);
  assert.ok(!body.marked);
  assert.ok(v.soc.questions(v.m('p2'), 'p5').includes('body'));
  assert.match(ask('p2'), /It's in the .*map/);
  assert.equal(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])!.bodies[0].marked, true);
  assert.ok(!v.soc.questions(v.m('p3'), 'p5').includes('body'), 'it is on the map already');
  Object.assign(body, { marked: undefined, found: ['p1'] });
  assert.ok(!v.soc.questions(v.m('p3'), 'p5').includes('body'), 'you have seen it yourself');
});

test('a death that came up around the fire is known to the player, also in older saves', () => {
  const v = village(4);
  v.soc.killed('p4', null, null, { x: -9000, y: -9000 });
  v.soc.state.known = [];
  v.m('p2').withPlayer = 'follows';
  v.m('p2').past.push({ day: 1, at: 1430, text: 'They sat around a fire after finding P4 dead.', weight: 7 });
  v.host.player = () => { throw new Error('there is no player yet while a save is loading'); };
  v.soc.catchUp();
  assert.deepEqual(v.soc.state.known, ['p4']);
});

test('asking for the key counts as trying, and trying is not the same as ignoring', () => {
  const night = (act: (v: ReturnType<typeof village>) => void) => {
    const v = village(5);
    v.quiet();
    v.m('p2').withPlayer = 'follows';
    Object.assign(v.m('p2').bonds.p1, { trust: 50, attachment: 10 });
    v.soc.state.key = 'p4';
    v.soc.state.ideas = [{ who: 'p2', goal: 'tower', to: null, text: 'Get the key from P4.', backed: false, count: 0, state: 'open' }];
    act(v);
    v.g.day = 2;
    (v.soc as unknown as { settleIdeas(): void }).settleIdeas();
    const party = { members: v.soc.band(), leader: 'p1', player: 'p1' };
    return { trust: v.m('p2').bonds.p1.trust, past: v.m('p2').past.map((n) => n.text).join(' '), noticed: v.m('p2').noticed.join(), prompt: writeCamp(v.soc.state, v.config, party, 2) };
  };
  const asked = night((v) => assert.equal(v.soc.askKey(v.m('p4')).gives, false));
  assert.ok(asked.trust > 50);
  assert.match(asked.past, /tried to do what they had suggested/);
  assert.doesNotMatch(asked.noticed, /ignored:/);
  assert.match(asked.prompt, /It was tried, but it didn't fully come off\. What happened: asked P4 about the key to the tower, and the answer was/);
  const nothing = night(() => {});
  assert.ok(nothing.trust < 50);
  assert.match(nothing.past, /ignored their suggestion/);
  assert.match(nothing.prompt, /Nobody even tried/);
});

test('everybody in a big group sits at the fire', () => {
  const v = village(14);
  for (let i = 2; i <= 12; i++) v.m(`p${i}`).withPlayer = 'follows';
  const text = writeCamp(v.soc.state, v.config, { members: v.soc.band(), leader: 'p1', player: 'p1' }, 2);
  assert.match(text, /In it: c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12 and the player/);
  assert.doesNotMatch(/# WHO ISN'T HERE[^#]*/.exec(text)?.[0] ?? '', /- c12 /);
  assert.match(text, /speaks, at least once/);
});

test('the talk at the fire knows whom the player questioned, and what they said', () => {
  const v = village(6);
  v.quiet();
  Object.assign(v.m('p3'), { withPlayer: 'follows', x: -89900, y: 0 });
  Object.assign(v.m('p4'), { withPlayer: 'follows', x: 9000, y: 9000 });
  v.soc.killed('p6', 'p5', 'pistol', { x: 50, y: 0 });
  v.soc.learn('p6');
  v.m('p2').answers = { p6: { where: 'I was asleep in a barn.', who: 'No idea.', weapon: 'What pistol?', accused: 'Not me.' } };
  delete v.m('p2').bonds.p6;
  v.soc.question(v.m('p2'), 'p6', 'where');
  const text = () => writeCamp(v.soc.state, v.config, { members: v.soc.band(), leader: 'p1', player: 'p1' }, 2);
  assert.match(text(), /# WHO THE PLAYER QUESTIONED[\s\S]*Day 1, c2 \S+ about the death of c6 \S+\. Close enough to hear it: c3\.\n {2}- Where they were when it happened: "I was asleep in a barn\."/);
  assert.ok(v.m('p2').today.some((n) => /questioned them about the death of/.test(n.text)));
  // A save from before this was written down.
  v.soc.state.asked = [];
  v.soc.catchUp();
  assert.equal(v.soc.state.asked.length, 1);
  assert.match(text(), /It isn't known who else heard it\.\n {2}- Where they were when it happened: "I was asleep in a barn\."/);
});

test('a group of eleven can run into two others, and reading the same day again only brings back what has not happened', () => {
  const v = village(16);
  for (let i = 2; i <= 12; i++) v.m(`p${i}`).withPlayer = 'follows';
  const cast = Array.from({ length: 13 }, (_, i) => `c${i + 2}`);
  const event = (title: string, at: string) => ({ title, memory: `${title} happened.`, group: true, at, cast, scene: { start: { lines: [['c14', 'Everybody, stop.']] } } });
  const reply = () => readReply(JSON.stringify({ day: 1, events: [event('First', '10:00'), event('Second', '15:00')], characters: { c2: { plan: [{ do: 'bunker' }] } } }), v.soc.state, v.config, 1, 'p1');
  applyReply(v.soc.state, reply(), 1);
  const titles = () => v.soc.state.events.map((e) => e.title).join();
  assert.equal(titles(), 'First,Second');
  const back = readSociety(JSON.parse(JSON.stringify(v.soc.state)), v.config.contestants.map((c) => c.id), 'p1')!;
  assert.deepEqual([back.events[0].cast.length, back.events[0].group!.length], [13, 11]);
  v.soc.state.events = v.soc.state.events.filter((e) => e.title !== 'First'); // it has been played
  applyReply(v.soc.state, reply(), 1);
  assert.equal(titles(), 'Second');
  assert.equal(stageAt({ x: 0, y: 0 }, 13, () => true, () => true, 0)!.spots.length, 13);
});

test('all twenty can be in one group', () => {
  const v = village(20);
  for (let i = 2; i <= 20; i++) v.m(`p${i}`).withPlayer = 'follows';
  const ids = Array.from({ length: 19 }, (_, i) => `c${i + 2}`);
  const everyone = ids.map((c) => ({ do: 'bond', who: c, to: 'c1', effect: { trust: 3 } }));
  const event = { title: 'Everybody', memory: 'All of them were there.', group: true, at: '12:00', cast: ids, scene: { start: { lines: ids.map((c) => [c, 'Here.']), drawn: ids, then: everyone } } };
  const r = readReply(JSON.stringify({ day: 1, events: [event], characters: { c2: { plan: [{ do: 'bunker' }] } } }), v.soc.state, v.config, 1, 'p1');
  applyReply(v.soc.state, r, 1);
  const back = readSociety(JSON.parse(JSON.stringify(v.soc.state)), v.config.contestants.map((c) => c.id), 'p1')!;
  const [e] = back.events;
  assert.deepEqual([back.minds.length, e.cast.length, e.group!.length, e.scene.start.lines.length, e.scene.start.drawn?.length, e.scene.start.then.length], [20 - 1, 19, 19, 19, 19, 19]);
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 2, undefined, placesOf(over, false)), /Nobody outside the group is left who could be in them/);
  const party = { members: v.soc.band(), leader: 'p1', player: 'p1' };
  const text = writeCamp(v.soc.state, v.config, party, 2);
  assert.doesNotMatch(text, /# WHO ISN'T HERE/);
  const camp = readCampReply(JSON.stringify({ campfire: 2, memory: 'All of them.', scene: { start: { lines: ids.map((c) => [c, 'Good night.']), then: everyone } } }), v.config, party, 2);
  assert.deepEqual([camp.scene.start.lines.length, camp.scene.start.then.length], [19, 19]);
  assert.ok(plainCamp(v.soc.state, party, 2, (id) => v.soc.name(id), () => 50, new Rng(1)).scene.start.lines.length);
  for (let n = 2; n <= 20; n++) {
    const { spots } = stageAt({ x: 0, y: 0 }, n, () => true, () => true, 0)!;
    assert.equal(spots.length, n);
    assert.ok(spots.every((a, i) => spots.every((b, k) => i === k || Math.hypot(a.x - b.x, a.y - b.y) > 50)), `${n} people stand on each other`);
  }
});

test('the group remembers who turned it down, and because of whom', () => {
  const v = village(6);
  v.quiet();
  for (const id of ['p2', 'p3']) Object.assign(v.m(id), { withPlayer: 'follows', x: v.player.x + 30, y: v.player.y });
  Object.assign(v.m('p5'), { withPlayer: 'follows', x: 9000, y: 9000 });
  wants(v.m('p4'), {});
  Object.assign(v.m('p4').bonds.p1, { trust: 90, attachment: 40 });
  Object.assign(v.m('p4').bonds.p3, { relation: 'hostile', trust: 0, attachment: -60 });
  const before = JSON.stringify(v.soc.state.refused);
  assert.equal(before, '[]');
  const { yes, line } = v.soc.tag('p4', 'follows');
  assert.equal(yes, false);
  assert.match(line, /P3/);
  v.soc.tag('p4', 'follows');
  assert.deepEqual(v.soc.state.refused, [{ day: 1, of: 'p4', by: 'p4', about: 'p3', says: line, near: ['p2', 'p3'] }], 'asking twice changes nothing');
  const past = (id: string) => [...v.m(id).past, ...v.m(id).today].map((n) => n.text).join('\n');
  assert.match(past('p2'), /P4 didn't want to travel with the group because of P3\. What was said/);
  assert.match(past('p3'), /because of them\. What was said/);
  assert.doesNotMatch(past('p5'), /P4 didn't want/, 'too far away to hear it');
  const camp = () => /# WHO DIDN'T WANT TO JOIN[^#]*/.exec(writeCamp(v.soc.state, v.config, { members: v.soc.band(), leader: 'p1', player: 'p1' }, 2))?.[0] ?? '';
  assert.match(camp(), /- Day 1, c4 P4: "[^\n]*P3[^\n]*" That was because of c3 P3, who is still in the group\. Close enough to hear it: c2, c3\./);
  const back = readSociety(JSON.parse(JSON.stringify(v.soc.state)), v.config.contestants.map((c) => c.id), 'p1')!;
  assert.deepEqual(back.refused, v.soc.state.refused);
  // Saves from before this was written down: what p4 remembers is enough.
  v.soc.state.refused = [];
  const { player } = v.host;
  v.host.player = () => { throw new Error('there is no player yet while a save is loading'); };
  v.soc.catchUp();
  v.host.player = player;
  assert.deepEqual(v.soc.state.refused, [{ day: 1, of: 'p4', by: 'p4', about: 'p3', says: line, near: null }]);
  v.m('p3').withPlayer = null;
  assert.match(camp(), /who isn't in the group anymore/);
  v.m('p4').withPlayer = 'follows';
  assert.equal(camp(), '', 'they came along after all');
});

test('the way to the tower goes on step by step, and the campfire follows it', () => {
  const s = { ...freshStory() };
  const has = { access: false, ours: false, lies: false };
  const order = [towerStep(s, has)];
  const then = (change: Partial<typeof s>, now: Partial<typeof has> = {}) => { Object.assign(s, change); Object.assign(has, now); order.push(towerStep(s, has)); };
  then({ hasKey: true }, { access: true });
  then({ gate: true });
  then({ entered: true });
  then({ studied: true, marked: { id: 'x', kind: 'wolf', x: 0, y: 0 } });
  then({ marked: null }, { lies: true });
  then({}, { lies: false });
  then({}, { ours: true });
  then({ ship: true }, { ours: false });
  then({ opened: 'laser' });
  assert.deepEqual(order, [...STEPS]);
  // Saves from before the roof was written down are as far as the papers say.
  assert.equal(towerStep({ ...freshStory(), studied: true, marked: { id: 'x', kind: 'wolf', x: 0, y: 0 } }, { access: true, ours: false, lies: false }), 'hunt');

  const v = village(6);
  v.quiet();
  for (const id of ['p2', 'p3']) Object.assign(v.m(id), { withPlayer: 'follows', x: v.player.x + 30, y: v.player.y });
  const party = (tower: (typeof STEPS)[number]) => ({ members: v.soc.band(), leader: 'p1', player: 'p1', tower });
  for (const step of STEPS) {
    const text = writeCamp(v.soc.state, v.config, party(step), 2);
    assert.ok(text.includes(`What comes next is to ${TOWER[step].next}.`) && text.includes(`which is to ${TOWER[step].next})`), step);
    const plain = JSON.stringify(plainCamp(v.soc.state, party(step), 2, (id) => v.soc.name(id), () => 50, new Rng(1)).scene);
    assert.ok(step === 'key' || plain.includes(TOWER[step].next), step);
  }
  // An idea about the tower counts, also when it was filed under looking around. One that isn't about the tower doesn't.
  v.soc.gathered('', [], [
    { do: 'idea', who: 'p2', to: null, effect: {}, goal: 'explore', text: 'Look around, and find out more about the tower.' },
    { do: 'idea', who: 'p3', to: null, effect: {}, goal: 'explore', text: 'Look around in the desert.' },
  ]);
  v.soc.strode('killed the creature that carried the beacon', 'p3');
  assert.deepEqual(v.soc.state.ideas.map((i) => i.state), ['done', 'open']);
  const past = (id: string) => [...v.m(id).past, ...v.m(id).today].map((n) => n.text).join('\n');
  assert.match(past('p2'), /P3 killed the creature that carried the beacon\./);
  assert.match(past('p3'), /^Killed the creature that carried the beacon\.$/m);
});

test('when the leader has nothing for somebody, it goes around the group until somebody gives', () => {
  for (const led of [false, true]) {
    const v = village(8);
    v.quiet();
    v.host.needs = () => null;
    if (led) v.soc.join(v.m('p5'), 'leads');
    for (const [id, x] of [['p2', 0], ['p3', 30], ['p4', 60], ['p5', 90]] as const) {
      if (id !== 'p5' || !led) Object.assign(v.m(id), led ? { party: 'p5', withPlayer: null } : id === 'p5' ? {} : { withPlayer: 'follows' });
      Object.assign(v.m(id), { x: v.player.x + x, y: v.player.y, moral: 60, hp: 100, food: 100, water: 100, mind: 100, temp: 0 });
    }
    const [sick, mean, kind] = [v.m('p2'), v.m('p3'), v.m('p4')];
    Object.assign(sick, { infected: 150 });
    Object.assign(mean, { cures: 1, moral: 5 });
    Object.assign(mean.bonds.p2, { attachment: -60, trust: 10 });
    Object.assign(kind, { cures: 1 });
    const before = sick.bonds.p3.attachment;
    if (!led) {
      assert.equal(v.soc.share('p2', 'cure'), 'wait', 'the nearest one is asked first');
      assert.equal(sick.infected, 150);
      assert.equal(v.soc.share('p2', 'cure'), 'wait', 'the next one takes a moment');
      v.soc.tick();
      (v.soc as unknown as { declined: number }).declined = -Infinity;
      assert.equal(v.soc.share('p2', 'cure'), 'helped');
    } else v.run(8);
    assert.deepEqual([sick.infected, mean.cures, kind.cures], [null, 1, 0], String(led));
    assert.ok(sick.bonds.p3.attachment < before);
    assert.match(sick.today.map((n) => n.text).join('\n'), /P3 had a cure when they needed it/);
  }
  // Nobody wants to: everybody is asked once, and then it is up to the player.
  const w = village(4);
  w.quiet();
  Object.assign(w.m('p2'), { withPlayer: 'follows', infected: 150, x: w.player.x, y: 0 });
  Object.assign(w.m('p3'), { withPlayer: 'follows', cures: 1, x: w.player.x + 20, y: 0 });
  w.m('p3').bonds.p2.relation = 'hostile';
  assert.deepEqual([w.soc.share('p2', 'cure'), w.soc.share('p2', 'cure')], ['wait', 'none']);
});

test('people who travel with the player leave what lies around indoors to them', () => {
  const look = (change: Partial<Mind>, item: 'cure' | 'bread', follows = true) => {
    const v = village(4);
    const m = v.m('p2');
    Object.assign(m, { inside: 'in:x:0', withPlayer: follows ? 'follows' : null, slots: [{ id: 'sword', ammo: 0 }] }, change);
    v.host.stock = () => [{ id: 'l1', x: 0, y: 0, item }];
    (v.soc as unknown as { rummage(m: Mind, r: unknown): void }).rummage(m, { ...v.soc.run(m), foe: null, room: { t: 0 } });
    return v.g.taken.has('l1');
  };
  assert.equal(look({}, 'cure'), false);
  assert.equal(look({}, 'bread'), false);
  assert.equal(look({ infected: 100 }, 'cure'), true, 'they need it right now');
  assert.equal(look({ food: 10 }, 'bread'), true);
  assert.equal(look({}, 'cure', false), true, 'everybody else takes what they can');
});

test('whoever wakes up hating you stays in the group until the campfire, or until they strike', () => {
  const v = village(6);
  v.quiet();
  v.g.day = 2;
  for (const id of ['p2', 'p3']) { v.soc.join(v.m(id), 'follows'); Object.assign(v.m(id), { x: v.player.x + 30, y: v.player.y }); }
  const reply = JSON.stringify({ day: 2, characters: { c2: { ...day3(), bonds: { c1: ['hostile', -20, 12, 0, 95] } }, c4: { ...day3(), bonds: { c1: ['hostile', -20, 12, 0, 95] } } } });
  applyReply(v.soc.state, readReply(reply, v.soc.state, v.config, 2, 'p1'), 2);
  assert.deepEqual([v.m('p2').bonds.p1.relation, v.m('p2').bonds.p1.aggression], ['neutral', 75]);
  assert.equal(v.m('p4').bonds.p1.relation, 'hostile', 'everybody else shows it');
  v.run(3);
  assert.equal(v.m('p2').withPlayer, 'follows');
  // A save from before that, with the morning already in it.
  Object.assign(v.m('p2').bonds.p1, { relation: 'hostile', aggression: 95 });
  v.soc.catchUp();
  v.run(3);
  assert.equal(v.m('p2').withPlayer, 'follows');
  assert.match(writeLetter(v.soc.state, v.config, 'p1', 3), /secretly hates them/);
});

test('other fires can be seen at night, and who sits there decides how it goes', () => {
  const v = village(6);
  v.m('p3').party = 'p2';
  v.m('p4').party = 'p2';
  const fires = firesOf(v.soc);
  assert.deepEqual(fires.map((f) => [f.lead, f.members.map((m) => m.id).sort()]), [['p2', ['p2', 'p3', 'p4']]], 'the others are alone, and alone there is no fire');
  const moods = () => new Set(Array.from({ length: 30 }, (_, i) => welcome(v.soc, fires[0], new Rng(i))));
  for (const m of fires[0].members) Object.assign(m.bonds.p1, { attachment: 60, trust: 80 });
  assert.deepEqual([...moods()], ['warm']);
  v.m('p3').bonds.p1.relation = 'hostile';
  assert.deepEqual([...moods()], ['hostile'], 'one is enough');
  v.soc.killed('p6', 'p5', 'bow', v.m('p6'));
  v.m('p4').dead.push('p6');
  v.soc.state.known = [];
  assert.equal(gossip(v.soc, fires[0], new Rng(1)).dead, 'p6');
});

test('somebody can be found at a place that means something to them', () => {
  const v = village(4);
  const kinds = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const h = hauntFor(v.m('p2'), new Rng(i), over, v.env, 3, [], (p) => !!over.hexes.at(p.x, p.y));
    if (!h) continue;
    kinds.add(h.kind);
    assert.ok(v.env.standable(h.x, h.y) && v.env.depth(h.x, h.y) === 0);
  }
  assert.ok(kinds.size >= 3, [...kinds].join());
  v.soc.killed('p3', null, null, { x: v.m('p2').x, y: v.m('p2').y });
  v.m('p2').lost.p3 = { attachment: 50, relation: 'friendly' } as never;
  const at = hauntFor(v.m('p2'), new Rng(1), over, v.env, 3, v.soc.state.bodies, () => true)!;
  assert.deepEqual([at.kind, at.about], ['body', 'p3'], 'the dead come first');
  for (const kind of HAUNTS) {
    const talk = hauntTalk({ ...at, kind }, v.m('p2'), (id) => v.soc.name(id));
    for (const n of Object.values(talk)) for (const o of n.options) assert.ok(o.to === null || talk[o.to], `${kind}: ${o.to}`);
  }
  // The morning there is over at some point, and it survives a save.
  v.m('p2').haunt = at;
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(v.soc.state)), ['p1', 'p2', 'p3', 'p4'])!.minds.find((m) => m.id === 'p2')!.haunt, at);
  v.g.minutes = 900;
  v.run(3);
  assert.equal(v.m('p2').haunt, null);
});

test('whoever flies away is not dead, and the news travels', () => {
  const v = village(6);
  v.soc.crow.state.dead = true;
  Object.assign(v.m('p2'), { aim: 'Get home to the cat.', goals: { survive: 'minor', save: 'none', own: 'major' } });
  Object.assign(v.m('p5'), { x: v.m('p2').x + 5000 });
  v.soc.left('p2', { x: v.m('p2').x, y: v.m('p2').y }, ['p2']);
  const { state } = v.soc;
  assert.equal(state.bodies.length, 0);
  assert.ok(v.m('p3').dead.includes('p2') && !v.m('p5').dead.includes('p2'));
  assert.match(writeLetter(state, v.config, 'p1', 2), /got out alive in the plane[^\n]*c2 P2/);
  assert.deepEqual(v.soc.spread(v.m('p3'), v.m('p5')), ['p2']);
  assert.deepEqual(v.soc.spread(v.m('p3'), v.m('p5')), [], 'once');
  v.soc.record('event', 'P2 took the plane and flew into the white.', ['p2']);
  const end = makeEnding(state, v.config, 'p1', { title: 'You jumped', text: '', day: 7, minutes: 600 }, ['p2']);
  assert.ok(end.alive.includes('p2'));
  assert.match(end.fates.p2, /They got out/);
  assert.match(end.prompt, /a goal of their own major: Get home to the cat\./, 'what they were after in here is not lost');
  assert.deepEqual(readSociety(JSON.parse(JSON.stringify(state)), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])!.away, ['p2']);
});

test('the last scene is written for whoever is there', () => {
  const v = village(4);
  const hosts = [{ ...newCharacter(), id: 'h', name: 'Host' }];
  v.m('p3').bonds.p1.relation = 'hostile';
  v.m('p4').bonds.p1.attachment = 60;
  const there = v.soc.summoned();
  const duels = v.soc.grudges(there);
  assert.deepEqual(duels, [{ by: 'p3', to: 'p1' }]);
  const all = ['p1', 'p2', 'p3', 'p4'];
  const ask = askForAbyss({ how: 'boss', hosts, there, duels }, v.soc.state, v.config, 'p1', all, 7, 900);
  assert.match(ask, /c3 P3 attacks c1 P1, while the people behind the game attack everybody/);
  assert.match(ask, /"choices", "jump" and "stay" include exactly these: c2, c3, c4/);
  assert.match(askForFlight([v.m('p2')], [v.m('p3')], v.soc.state, v.config, 'p1', all, 7, 900), /On board besides them: c2 P2\. Left behind alive: c3 P3/);
  const s = readLast(JSON.stringify({ finale: 'abyss', before: [['h1', 'Hi.'], [null, 'Dark.'], ['c9', 'x']], choices: { c2: 'jump', c3: 'fly' }, jump: { c2: 'Wait!' }, stay: {}, jumped: [[null, 'Down.']], stayed: [['c2', 'Up.']] }), 'abyss', v.config, hosts);
  assert.ok(s.kind === 'abyss');
  assert.deepEqual([s.before.map((l) => l.who), s.choices, s.jump], [['h', null], { p2: 'jump' }, { p2: 'Wait!' }]);
  assert.throws(() => readLast('{"finale":"plane"}', 'abyss', v.config, hosts), /right file/);
  assert.throws(() => readLast('{"finale":"plane","flight":[]}', 'plane', v.config, hosts), /missing/);
  assert.equal(leapOf(v.m('p4'), 'p1'), 'with');
  const plain = plainAbyss(there, 'p1', [], duels, (id) => v.soc.name(id));
  assert.ok(there.every((m) => plain.jump[m.id] && plain.stay[m.id] && plain.choices[m.id]));
  assert.ok(plainFlight([], []).forest.length > 2);
});

test('a goal that was reached gets a scene of its own', () => {
  const v = village(3);
  const e = readEpilogue(JSON.stringify({ epilogue: true, ending: '', epilogues: { c2: 'Fine.' }, scenes: [{ title: 'Home', who: ['c2', 'c3'], lines: [['c2', 'Hello?'], [null, 'The cat looks up.'], ['c8', 'x']] }, { title: 'Empty', who: [], lines: [['c2', 'x']] }] }), v.config);
  assert.deepEqual(e.scenes, [{ title: 'Home', who: ['p2', 'p3'], lines: [{ who: 'p2', text: 'Hello?' }, { who: null, text: 'The cat looks up.' }] }]);
});

test('late in the week an event of the group costs somebody their life', () => {
  const v = village(6);
  for (let i = 0; i < 12; i++) {
    const kills = (day: number) => plotsFor(new Rng(i), v.soc.state.minds, (id) => v.soc.name(id), 'p1', day, ['p2', 'p3', 'p4']).filter((e) => Object.values(e.scene).some((n) => n.then.some((t) => t.do === 'kill'))).length;
    assert.equal(kills(3), 0);
    assert.equal(kills(6), 1);
  }
});

test('people who travel together talk, and think differently of each other afterwards', () => {
  const v = village(4);
  v.soc.crow.state.dead = true;
  v.m('p3').party = 'p2';
  for (const [a, b] of [['p2', 'p3'], ['p3', 'p2']]) Object.assign(v.m(a).bonds[b], { trust: 75, attachment: 30 });
  const before = JSON.stringify([v.m('p2').bonds.p3, v.m('p3').bonds.p2]);
  v.quiet();
  v.run(12);
  assert.notEqual(JSON.stringify([v.m('p2').bonds.p3, v.m('p3').bonds.p2]), before);
});

test('a fight goes on into the white and past the edge of the map, and then they come back', () => {
  const v = village(3);
  v.soc.crow.state.dead = true;
  const white = over.hexes.hexes.filter((h) => h.biome === 'white');
  const dry = (a: Vec, b: Vec) => [0, 0.25, 0.5, 0.75, 1].every((k) => v.env.standable(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k)) && v.env.clear(a, b);
  const walk = (from: Vec, to: Vec) => {
    Object.assign(v.m('p2'), { x: from.x, y: from.y });
    const r = v.soc.run(v.m('p2'));
    Object.assign(r, { foe: 'p3', foeT: 99, dest: { ...to }, path: [], search: null, aim: null });
    (v.soc as unknown as { route: (m: Mind, run: typeof r) => void }).route(v.m('p2'), r);
    return r;
  };
  let tried = 0;
  for (const h of white) for (let k = 0; k < 24 && !tried; k++) {
    const at = (d: number) => ({ x: h.x + Math.cos(k * 0.26) * d, y: h.y + Math.sin(k * 0.26) * d });
    for (let d = 300; d < 3000; d += 40) {
      const [a, b] = [at(d + 90), at(d)];
      if (over.hexes.at(a.x, a.y)?.biome === 'white' || over.hexes.at(b.x, b.y)?.biome !== 'white' || !over.hexes.at(a.x, a.y) || !dry(a, b)) continue;
      assert.deepEqual(walk(a, b).path, [b]);
      tried++;
      break;
    }
  }
  assert.ok(tried, 'somewhere the border is open');
  // Past the edge of the map.
  const far = Array.from({ length: 400 }, (_, i) => ({ x: over.start.x + 60 * i, y: over.start.y }));
  const i = far.findIndex((p) => !over.hexes.at(p.x, p.y));
  const r = walk(far[i], far[i + 2]);
  assert.equal(r.foe, 'p3');
  assert.deepEqual(r.path, [far[i + 2]]);
  Object.assign(r, { foe: null, dest: null });
  (v.soc as unknown as { route: (m: Mind, run: typeof r) => void }).route(v.m('p2'), r);
  assert.ok(over.hexes.at(r.path[0].x, r.path[0].y), 'back onto the map');
});
