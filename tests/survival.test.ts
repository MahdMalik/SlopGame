import test from 'node:test';
import assert from 'node:assert/strict';
import { CANTEEN, drink, eat, emptyBag, freshVitals, rest, stepVitals } from '../src/sim/survival.ts';
import type { Surroundings } from '../src/sim/survival.ts';
import { finaleLines, finaleOf, masterminds } from '../src/scenes/finale.ts';
import { DAY_SECONDS, completed, freshStory, newCharacter, newConfig, newOutsider } from '../src/data/types.ts';
import type { Save, Snapshot } from '../src/data/types.ts';
import { fromFile, toFile } from '../src/data/transfer.ts';

const DT = 1 / 30;
const calm: Surroundings = { climate: 0, wet: false, fire: false, torch: false, foes: 0, dread: 0, haven: false, wear: 0.1 };
/** Seconds until something runs out, and what. */
function last(at: Partial<Surroundings>, from = {}) {
  const v = { ...freshVitals(), ...from };
  for (let t = 0; t < 5000; t += DT) {
    const end = stepVitals(v, DT, { ...calm, ...at });
    if (end) return { end, t };
  }
  return { end: null, t: 5000 };
}

test('without food or drink you make it through one day, but not two', () => {
  assert.equal(last({}).end, 'thirst');
  assert.ok(last({}).t > DAY_SECONDS && last({}).t < DAY_SECONDS * 2);
  assert.equal(last({}, { food: 10 }).end, 'hunger');
});

test('desert heat drains your thirst, and water or a drink cools you', () => {
  const hot = last({ climate: 1 });
  assert.equal(hot.end, 'thirst');
  assert.ok(hot.t < 200, `${hot.t}`);
  const v = { ...freshVitals(), temp: 80, thirst: 40 };
  const bag = { ...emptyBag(), sodas: 1, canteen: 1 };
  assert.equal(drink(v, bag), 'canteen');
  assert.ok(v.temp < 40 && v.thirst > 60);
  assert.deepEqual([bag.canteen, bag.sodas, drink(v, bag), drink(v, bag)], [0, 1, 'soda', null]);
  v.temp = 80;
  for (let t = 0; t < 8; t += DT) stepVitals(v, DT, { ...calm, climate: 1, wet: true });
  assert.equal(v.temp, 0);
});

test('the tundra freezes you, a torch buys time and a fire saves you', () => {
  const [bare, torch] = [last({ climate: -1 }), last({ climate: -1, torch: true })];
  assert.deepEqual([bare.end, torch.end], ['cold', 'cold']);
  assert.ok(bare.t > 50 && torch.t > bare.t * 3);
  assert.notEqual(last({ climate: -1, fire: true }).end, 'cold');
});

test('your mind goes near enemies and in the void, and comes back faster somewhere safe', () => {
  assert.equal(last({ foes: 3 }).end, 'mind');
  assert.ok(last({ dread: 2 }).t < last({ foes: 1 }).t);
  const mend = (at: Partial<Surroundings>) => {
    const v = { ...freshVitals(), mind: 20 };
    for (let t = 0; t < 10; t += DT) stepVitals(v, DT, { ...calm, ...at });
    return v.mind;
  };
  assert.ok(mend({}) < 20, 'it wears down on its own');
  assert.ok(mend({ fire: true }) > 20 && mend({ haven: true }) > mend({ fire: true }));
});

test('eating picks something that fits, and mornings are survivable', () => {
  const bag = emptyBag();
  bag.foods.beans = 1;
  bag.foods.apple = 1;
  const v = { ...freshVitals(), food: 85 };
  assert.deepEqual([eat(v, bag), eat(v, bag), eat(v, bag)], ['apple', 'beans', null]);
  const low = { food: 1, thirst: 1, temp: -99, mind: 1 };
  rest(low);
  assert.ok(low.food > 40 && low.thirst > 40 && low.mind > 40 && low.temp === 0);
});

test('what waits at the bottom depends on the day and on what opened it', () => {
  assert.equal(finaleOf(3, 'few'), 'truth');
  assert.equal(finaleOf(9, 'few'), 'truth');
  assert.equal(finaleOf(7, 'laser'), 'boss');
  assert.equal(finaleOf(8, 'laser'), 'parting');
  assert.equal(finaleOf(13, 'few'), 'dead');
  const c = newConfig();
  c.others = [{ ...newOutsider('mastermind'), name: 'Fake', trueRole: 'friendly' }, { ...newOutsider('friendly'), name: 'Real', trueRole: 'mastermind' }];
  assert.deepEqual(masterminds(c).map((x) => x.name), ['Real']);
  c.others[1].trueRole = 'friendly';
  assert.deepEqual(masterminds(c).map((x) => x.name), ['Fake']);
  for (const k of ['truth', 'parting', 'boss', 'dead'] as const) assert.ok(finaleLines(k, masterminds(c)).length > 1);
});

test('survival and endgame progress travel in save files, and older saves get sensible defaults', () => {
  const config = { ...newConfig(), name: 'c', contestants: [{ ...newCharacter(), name: 'A' }] };
  config.others[0].name = 'H';
  const old: Snapshot = {
    day: 9, minutes: 500, zone: 'over', taken: [], killed: [], visited: [2], pickups: [],
    player: { x: 1, y: 2, hp: 50, slots: [{ id: 'fists', ammo: 0 }], slot: 0, infected: null, cures: 0 },
  };
  const now: Snapshot = {
    ...old, vitals: { food: 10, thirst: 20, temp: -30, mind: 40 },
    bag: { ...emptyBag(), sodas: 2, canteen: CANTEEN, torch: { lit: 30, held: true } },
    story: { ...freshStory(), fallen: ['x'], hasKey: true, opened: 'laser', ship: true, craters: [{ x: 5, y: 6 }], ruins: ['3.1'], keyAt: { x: 1, y: 2, zone: 'over' } },
  };
  const save: Save = { id: 'i', name: 's', config, playerId: config.contestants[0].id, seed: 1, seenIntro: true, now, dayStart: old, updatedAt: 0 };
  const back = fromFile('save', toFile('save', save));
  assert.deepEqual([back.now, back.dayStart], [now, old]);
  const bad = structuredClone(save);
  bad.now!.story!.opened = 'nope' as never;
  assert.throws(() => fromFile('save', toFile('save', bad)), /endgame/);
  assert.equal(completed(old, new Set([2])).story.gate, true, 'never trapped behind the new wall');
  assert.equal(completed(old, new Set([3])).story.gate, false);
});
