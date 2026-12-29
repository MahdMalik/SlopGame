import test from 'node:test';
import assert from 'node:assert/strict';
import { World, idleIntent } from '../src/sim/world.ts';
import type { Fighter, Intent } from '../src/sim/world.ts';
import { Brain, Squad } from '../src/sim/ai.ts';
import type { StyleName } from '../src/sim/ai.ts';
import { around, share } from '../src/sim/battle.ts';
import type { Hunter } from '../src/sim/battle.ts';
import { angleTo, dist } from '../src/sim/geometry.ts';

const DT = 1 / 120;
function seeded(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}
const person = (w: World, x: number, y: number, hp = 100) => w.add({ name: 'p', team: 0, x, y, hp, slots: [{ id: 'sword', ammo: 0 }] });
function creature(w: World, x: number, y: number, style: StyleName = 'aggressive', seed = 1) {
  const b = new Brain(w.add({ name: 'c', team: 1, x, y, speed: 175, slots: [{ id: 'sword', ammo: 0 }] }), style, seeded(seed));
  b.alert = true;
  return b;
}
const hunter = (brain: Brain, prey: Fighter | null, anger: (f: Fighter) => number = () => 0, settled = false): Hunter => ({ brain, prey, settled, anger });
const all = () => true;

test('creatures share people out instead of all chasing the closest', () => {
  const w = new World(1000, 800);
  const [front, back] = [person(w, 500, 400), person(w, 420, 400)];
  const pack = [0, 1, 2, 3].map((i) => creature(w, 620, 340 + i * 40));
  const moved = share(pack.map((b) => hunter(b, front)), [front, back], all);
  assert.equal(moved.size, 2);
  for (const f of moved.values()) assert.equal(f, back);
  // Once it is even, nobody swaps back and forth.
  assert.equal(share(pack.map((b) => hunter(b, moved.get(b) ?? front)), [front, back], all).size, 0);
});

test('a lone creature sticks to its target until somebody hurts it', () => {
  const w = new World(1000, 800);
  const [a, b] = [person(w, 500, 400), person(w, 560, 480)];
  const c = creature(w, 580, 400);
  assert.equal(share([hunter(c, a)], [a, b], all).size, 0);
  const angry = (f: Fighter) => (f === b ? 30 : 0);
  assert.equal(share([hunter(c, a, angry)], [a, b], all).get(c), b);
  assert.equal(share([hunter(c, a, angry, true)], [a, b], all).size, 0, 'not right after it last changed its mind');
});

test('awareness lists the living in range, nearest first', () => {
  const w = new World(2000, 800);
  const me = person(w, 100, 100);
  const [far, near, , dead, hidden] = [person(w, 300, 100), person(w, 150, 100), person(w, 900, 100), person(w, 120, 100), person(w, 130, 100)];
  dead.state = 'dead';
  hidden.hidden = true;
  assert.deepEqual(around(me, w.fighters, (f) => f), [near, far]);
});

/** One friend holds the creature's attention from the front while the other hits it from behind. */
function backstab(aware: boolean, seed: number) {
  const w = new World(1000, 800);
  const [tank, rogue] = [person(w, 500, 400, 500), person(w, 640, 400, 500)];
  const c = creature(w, 560, 400, 'aggressive', seed);
  c.me.hp = c.me.maxHp = 400;
  const squad = new Squad();
  squad.brains.push(c);
  for (let t = 0; t < 12 && c.me.state !== 'dead'; t += DT) {
    c.foes = aware ? around(c.me, [tank, rogue], (f) => f) : [];
    squad.coordinate(tank, DT);
    const go = (f: Fighter): Intent => {
      const a = angleTo(f, c.me);
      const near = dist(f, c.me) < 60;
      return { ...idleIntent(a), mx: near ? 0 : Math.cos(a), my: near ? 0 : Math.sin(a), attack: near && f === rogue && f.state === 'idle' ? 'thrust' : null };
    };
    w.step(DT, new Map([[tank.id, go(tank)], [rogue.id, go(rogue)], [c.me.id, c.think(w, tank, squad.brains, DT)]]));
    squad.observe(w, tank, w.events);
    if (aware) for (const e of w.events) if (e.type === 'hit' && e.id === c.me.id) c.struck(w.get(e.by)!, w.time);
  }
  return 500 - rogue.hp;
}

test('hitting something from behind while a friend holds it is no longer free', () => {
  let [before, after] = [0, 0];
  for (let s = 1; s <= 12; s++) {
    before += backstab(false, s * 77);
    after += backstab(true, s * 77);
  }
  assert.ok(after > before + 100, `${after} against ${before}`);
});
