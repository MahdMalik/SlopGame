import test from 'node:test';
import assert from 'node:assert/strict';
import { fileName, fromFile, readFile, toFile } from '../src/data/transfer.ts';
import { intoWorld, newCharacter, newConfig, oneOfEach } from '../src/data/types.ts';
import type { Config, Save, Snapshot } from '../src/data/types.ts';
import { bind, defaults, keyName } from '../src/input.ts';
import { World } from '../src/sim/world.ts';

function sample(): Config {
  const c = newConfig();
  c.name = 'Café: day/1';
  c.contestants = [{ ...newCharacter(), name: 'Mara', image: 'data:image/png;base64,iVBORw0KGgo=' }, { ...newCharacter(), name: 'Jonas' }];
  c.others[0].name = 'Host';
  c.instructions = 'Otto snaps on day 3 <b>"!"</b>';
  return c;
}
const moment = (): Snapshot => ({
  day: 3, minutes: 700, zone: 'in:4.12:-1', taken: ['start.cure'], killed: ['2.5'], visited: [0, 4],
  player: { x: 10, y: 20, hp: 55, slots: [{ id: 'spear', ammo: 0 }, { id: 'rifle', ammo: 2 }], slot: 1, infected: 200, cures: 2, medkits: 1 },
  pickups: [{ weapon: { id: 'bow', ammo: 0 }, x: 1, y: 2, zone: 'over' }],
});
function sampleSave(): Save {
  const config = sample();
  return { id: 'old', name: 'Run', config, playerId: config.contestants[1].id, seed: 5, seenIntro: true, now: moment(), dayStart: moment(), updatedAt: 9 };
}

test('configs and saves survive a round trip under a new id', () => {
  const c = sample();
  const c2 = fromFile('config', toFile('config', c));
  assert.notEqual(c2.id, c.id);
  assert.deepEqual({ ...c2, id: 0, updatedAt: 0 }, { ...c, id: 0, updatedAt: 0 });
  const s = sampleSave();
  const s2 = fromFile('save', toFile('save', s));
  assert.notEqual(s2.id, s.id);
  assert.deepEqual([s2.now, s2.dayStart, s2.playerId, s2.name], [s.now, s.dayStart, s.playerId, s.name]);
  const fresh = fromFile('save', toFile('save', { ...s, now: null, dayStart: null, seenIntro: false }));
  assert.equal(fresh.now, null);
});

test('bad files are refused with a clear message', () => {
  const edit = (fn: (s: any) => void) => {
    const f = JSON.parse(toFile('save', sampleSave()));
    fn(f);
    return () => fromFile('save', JSON.stringify(f));
  };
  for (const junk of ['', 'nope', 'null', '[]', '{}']) assert.throws(() => fromFile('config', junk), /isn't a SlopGame file/);
  assert.throws(() => fromFile('config', toFile('save', sampleSave())), /This is a save/);
  assert.throws(() => fromFile('save', toFile('config', sample())), /This is a config/);
  assert.throws(edit((f) => { f.version = 99; }), /newer version/);
  assert.throws(edit((f) => { f.item.playerId = 'x'; }), /not one of the contestants/);
  assert.throws(edit((f) => { f.item.now.player.slots[0].id = 'nuke'; }), /weapon is unknown/);
  assert.throws(edit((f) => { f.item.now.minutes = 'noon'; }), /time is wrong/);
  assert.throws(edit((f) => { f.item.dayStart = null; }), /progress is missing/);
  assert.throws(edit((f) => { f.item.config.contestants[0].image = 'https://example.com/a.png'; }), /picture/);
  assert.throws(edit((f) => { f.item.config.others[0].trueRole = 'toString'; }), /role/);
  assert.throws(edit((f) => { f.item.config.others = []; }), /mastermind/);
  assert.throws(edit((f) => { f.item.config.contestants = Array(21).fill(f.item.config.contestants[0]); }), /contestant list/);
});

test('files from before there was a world still load', () => {
  const f = JSON.parse(toFile('save', sampleSave()));
  f.version = 1;
  delete f.tracks;
  delete f.item.config.world;
  for (const s of [f.item.now, f.item.dayStart]) {
    for (const k of ['zone', 'taken', 'killed', 'visited']) delete s[k];
    for (const k of ['infected', 'cures', 'medkits']) delete s.player[k];
    delete s.pickups[0].zone;
  }
  const s = fromFile('save', JSON.stringify(f));
  assert.equal(s.config.world.biomes, 9);
  const moved = intoWorld(s.now!, { x: 5000, y: 6000 });
  assert.deepEqual([moved.zone, moved.player.x, moved.player.y, moved.day, moved.player.hp], ['over', 5000, 6000, 3, 55]);
  assert.deepEqual(moved.player.slots.map((x) => x.id), ['spear', 'rifle']);
  assert.equal(intoWorld(moment(), { x: 0, y: 0 }).zone, 'in:4.12:-1');
});

test('music travels inside the file and world settings are checked', () => {
  const c = sample();
  c.world = { biomes: null, crossing: 30, music: { ocean: { id: 'a', name: 'sea.mp3' }, desert: { id: 'a', name: 'sea.mp3' }, forest: { id: 'gone', name: 'x.mp3' } } };
  const data = 'data:audio/mpeg;base64,SUQz';
  const { item, tracks } = readFile('config', toFile('config', c, { a: data }));
  assert.equal(item.world.music.forest, undefined);
  assert.notEqual(item.world.music.ocean!.id, 'a');
  assert.deepEqual(tracks, { [item.world.music.ocean!.id]: data });
  assert.equal(item.world.music.desert!.id, item.world.music.ocean!.id);
  assert.throws(() => readFile('config', toFile('config', c, { a: 'https://example.com/a.mp3' })), /music track is unreadable/);
  assert.throws(() => readFile('config', toFile('config', { ...c, world: { ...c.world, crossing: 1 } })), /biome size/);
  assert.throws(() => readFile('config', toFile('config', { ...c, world: { ...c.world, biomes: 400 } })), /number of biomes/);
});

test('file names are safe', () => {
  assert.equal(fileName('config', 'Café: day/1'), 'Café-day-1.config.json');
  assert.equal(fileName('save', '../..'), 'save.save.json');
});

test('everyone holds one weapon and one gun', () => {
  const w = new World(100, 100);
  const f = w.add({ name: 'f', team: 0, x: 50, y: 50 });
  assert.equal(w.give(f, 'spear'), null);
  assert.equal(w.give(f, 'pistol'), null);
  assert.equal(w.give(f, 'pistol'), null);
  assert.equal(f.slots[1].ammo, 12);
  assert.deepEqual(w.give(f, 'rifle'), { id: 'pistol', ammo: 12 });
  assert.equal(w.give(f, 'bow')?.id, 'spear');
  assert.deepEqual(f.slots.map((s) => s.id), ['bow', 'rifle']);
});

test('old saves with a full bag drop the extras on the ground', () => {
  const s = moment();
  s.player.slots = [{ id: 'dagger', ammo: 0 }, { id: 'sword', ammo: 0 }, { id: 'pistol', ammo: 1 }, { id: 'rifle', ammo: 3 }];
  s.player.slot = 1;
  const out = oneOfEach(s);
  assert.deepEqual(out.player.slots.map((x) => x.id), ['sword', 'pistol']);
  assert.equal(out.player.slot, 0);
  assert.deepEqual(out.pickups.map((p) => p.weapon.id), ['bow', 'dagger', 'rifle']);
  const same = moment();
  assert.deepEqual(oneOfEach(structuredClone(same)), same);
});

test('binding a key takes it from whatever had it', () => {
  const s = defaults();
  assert.equal(bind(s, 'roll', 0, 'KeyE'), 'pickup');
  assert.deepEqual([s.keys.roll, s.keys.pickup], [['KeyE', ''], ['', '']]);
  assert.equal(bind(s, 'roll', 1, 'KeyE'), null);
  assert.deepEqual(s.keys.roll, ['', 'KeyE']);
  bind(s, 'roll', 1, '');
  assert.deepEqual(s.keys.roll, ['', '']);
  assert.deepEqual(['KeyW', 'Digit1', 'Mouse2', 'ArrowUp', 'ShiftLeft', 'BracketLeft', ''].map(keyName),
    ['W', '1', 'Right click', 'Up arrow', 'Left Shift', 'Bracket Left', 'Not set']);
});

test('old configs move to the halved map once, saves keep their world', () => {
  const c = sample();
  c.world = { biomes: 9, crossing: 60, music: {} };
  assert.equal(fromFile('config', toFile('config', c)).world.crossing, 30);
  c.world.halved = true; // picked since then
  assert.equal(fromFile('config', toFile('config', c)).world.crossing, 60);
  const s = sampleSave();
  s.config.world = { biomes: 9, crossing: 60, music: {} };
  assert.equal(fromFile('save', toFile('save', s)).config.world.crossing, 60);
});

test('special place music survives a file round trip', () => {
  const c = sample();
  c.world.music = { dungeon: { id: 'a', name: 'deep.mp3' } };
  const { item, tracks } = readFile('config', toFile('config', c, { a: 'data:audio/mpeg;base64,SUQz' }));
  assert.equal(item.world.music.dungeon!.name, 'deep.mp3');
  assert.equal(Object.keys(tracks).length, 1);
});

test('a save made with almost no health left can be imported again', () => {
  const s = sampleSave();
  s.now!.player.hp = 0.4;
  assert.equal(fromFile('save', toFile('save', s)).now!.player.hp, 1);
});
