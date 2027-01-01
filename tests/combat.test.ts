import test from 'node:test';
import assert from 'node:assert/strict';
import { MELEE, TELL, totalTime } from '../src/sim/weapons.ts';
import type { WeaponId } from '../src/sim/weapons.ts';
import { World, idleIntent } from '../src/sim/world.ts';
import type { Fighter, Intent, SimEvent } from '../src/sim/world.ts';

const DT = 1 / 120;

function duel(gap = 50, wa: WeaponId = 'dagger', wb: WeaponId = 'dagger') {
  const w = new World(1000, 1000);
  const slot = (id: WeaponId) => [{ id, ammo: 5 }];
  const a = w.add({ name: 'a', team: 0, x: 500, y: 500, slots: slot(wa) });
  const b = w.add({ name: 'b', team: 1, x: 500 + gap, y: 500, slots: slot(wb) });
  const run = (secs: number, fn: (t: number) => { a?: Partial<Intent>; b?: Partial<Intent> }) => {
    const log: SimEvent[] = [];
    for (let i = 0; i < Math.round(secs / DT); i++) {
      const o = fn(i * DT);
      w.step(DT, new Map([
        [a.id, { ...idleIntent(0), ...o.a }],
        [b.id, { ...idleIntent(Math.PI), ...o.b }],
      ]));
      log.push(...w.events);
    }
    return log;
  };
  return { w, a, b, run };
}
const once = (t: number, at = 0) => Math.abs(t - at) < DT / 2;
const types = (l: SimEvent[]) => l.map((e) => e.type);

test('weapon stats keep the order from the design doc', () => {
  const { dagger: k, sword: s, spear: p } = MELEE;
  const down = (v: number[]) => assert.deepEqual(v, [...v].sort((a, b) => b - a));
  down([s.slash.damage, p.thrust.damage, k.thrust.damage, k.slash.damage, p.slash.damage]);
  for (const kind of ['thrust', 'slash'] as const) {
    down([totalTime(p[kind]), totalTime(s[kind]), totalTime(k[kind])]);
    down([p[kind].range, s[kind].range, k[kind].range]);
  }
  for (const m of [k, s, p]) {
    assert.ok(totalTime(m.thrust) < totalTime(m.slash));
    assert.ok(m.thrust.range > m.slash.range);
  }
});

test('a thrust hits once, damages and knocks back', () => {
  const { b, run } = duel();
  const log = run(0.6, (t) => ({ a: { attack: once(t) ? 'thrust' : null } }));
  assert.equal(log.filter((e) => e.type === 'hit').length, 1);
  assert.equal(b.hp, 85);
  assert.ok(b.x > 560);
});

test('held block: the attacker is back on their feet first, and the blocker cannot hit back yet', () => {
  const { a, b, run } = duel();
  const log = run(0.55, (t) => ({ a: { attack: once(t, 0.3) ? 'thrust' : null }, b: { block: true } }));
  assert.ok(types(log).includes('blocked'));
  assert.equal(b.hp, 100);
  assert.equal(a.state, 'idle');
  assert.equal(b.state, 'block');
  assert.ok(b.attackLock > 0);
});

test('blocking only covers the front', () => {
  const { b, run } = duel();
  run(0.6, (t) => ({ a: { attack: once(t, 0.3) ? 'thrust' : null }, b: { block: true, aim: 0 } }));
  assert.equal(b.hp, 85);
});

test('well timed tap parries, mistimed tap gets punished', () => {
  const good = duel();
  const l1 = good.run(0.4, (t) => ({ a: { attack: once(t) ? 'thrust' : null }, b: { block: t > 0.06 && t < 0.2 } }));
  assert.ok(types(l1).includes('parried'));
  assert.equal(good.a.state, 'stun');
  assert.equal(good.b.state, 'idle');
  const bad = duel();
  bad.run(0.6, (t) => ({ a: { attack: once(t, 0.1) ? 'thrust' : null }, b: { block: t < 0.08 } }));
  assert.equal(bad.b.hp, 85);
});

test('simultaneous attacks clash without damage', () => {
  const { a, b, run } = duel(70);
  const log = run(0.3, (t) => ({ a: { attack: once(t) ? 'thrust' : null }, b: { attack: once(t) ? 'thrust' : null } }));
  assert.ok(types(log).includes('clash'));
  assert.deepEqual([a.hp, b.hp], [100, 100]);
});

test('guard meter breaks under pressure', () => {
  const { a, b, run } = duel(70, 'sword');
  const log = run(5, (t) => {
    a.x = b.x - 60;
    return { a: { attack: 'slash' }, b: { block: true } };
  });
  assert.ok(types(log).includes('broken'));
});

test('can roll straight out of a block, and rolls have no iframes', () => {
  const { b, run } = duel(40);
  const log = run(0.4, (t) => ({ a: { attack: once(t, 0.2) ? 'thrust' : null }, b: { block: true, roll: once(t, 0.26) ? 0.6 : null } }));
  assert.ok(types(log).includes('roll'));
  assert.ok(b.hp < 100);
});

test('arrows: need a full draw, half damage on block, cancelled by a hit', () => {
  const early = duel(300, 'bow');
  early.run(1, (t) => ({ a: { hold: t < 0.3 } }));
  assert.equal(early.b.hp, 100);
  const full = duel(300, 'bow');
  full.run(1.5, (t) => ({ a: { hold: t < 0.7 } }));
  assert.equal(full.b.hp, 80);
  const blocked = duel(300, 'bow');
  blocked.run(1.5, (t) => ({ a: { hold: t < 0.7 }, b: { block: true } }));
  assert.equal(blocked.b.hp, 90);
  const hit = duel(50, 'bow');
  const log = hit.run(0.62, (t) => ({ a: { hold: t < 0.6 }, b: { attack: once(t, 0.2) ? 'thrust' : null } }));
  assert.ok(!types(log).includes('shot'));
});

test('guns go through block and use ammo', () => {
  const { a, b, run } = duel(400, 'pistol');
  run(0.5, (t) => ({ a: { attack: once(t, 0.3) ? 'thrust' : null }, b: { block: true } }));
  assert.equal(b.hp, 70);
  assert.equal(a.slots[0].ammo, 4);
});

test('a parry leaves you free to strike even with block still held', () => {
  const { a, b, run } = duel();
  run(0.75, (t) => ({
    a: { attack: once(t) ? 'thrust' : null },
    b: { block: t > 0.06 && t < 0.3, attack: once(t, 0.32) ? 'thrust' : null },
  }));
  assert.ok(a.hp < 100);
  assert.equal(b.hp, 100);
});

test('attacks near the player are announced, long enough to answer', () => {
  for (const weapon of ['sword', 'spear', 'dagger'] as const) {
    const { b, run } = duel(50, weapon, 'sword');
    b.assist = true;
    let hitAt = 0;
    run(1, (t) => {
      if (!hitAt && b.hp < 100) hitAt = t;
      return { a: { attack: once(t) ? 'thrust' : null } };
    });
    assert.ok(hitAt >= (weapon === 'dagger' ? TELL.quick : TELL.full), `${weapon} landed after ${hitAt}`);
    // Seeing it and only then raising the guard is enough.
    if (weapon === 'dagger') continue;
    const late = duel(50, weapon, 'sword');
    late.b.assist = true;
    const log = late.run(0.7, (t) => ({ a: { attack: once(t) ? 'thrust' : null }, b: { block: t > 0.35 } }));
    assert.equal(late.b.hp, 100);
    assert.ok(types(log).includes('parried'));
  }
});

test('your own attacks, and those between others, are as quick as the weapon', () => {
  const mine = duel(50, 'sword');
  mine.a.assist = true;
  mine.run(0.3, (t) => ({ a: { attack: once(t) ? 'thrust' : null } }));
  assert.ok(mine.b.hp < 100);
  const others = duel(50, 'sword');
  others.run(0.3, (t) => ({ a: { attack: once(t) ? 'thrust' : null } }));
  assert.ok(others.b.hp < 100);
});

test('an attack out of a dash at the player is announced in full, whatever they hold', () => {
  const { b, run } = duel(150, 'dagger', 'sword');
  b.assist = true;
  let landed = 0;
  const log = run(1.2, (t) => {
    if (!landed && b.hp < 100) landed = t;
    return { a: { roll: once(t) ? 0 : null, attack: t > 0.05 && !landed ? 'thrust' : null } };
  });
  assert.ok(types(log).includes('roll'));
  assert.ok(landed > 0.05 + TELL.full && landed < 0.28 + TELL.full, `it starts during the dash and landed after ${landed}`);
});

test('enemies near the player dash a little slower, and nobody else does', () => {
  const far = (player: boolean) => {
    const { a, b, run } = duel(240);
    b.assist = player;
    const x = a.x;
    run(0.4, (t) => ({ a: { roll: once(t) ? 0 : null } }));
    return a.x - x;
  };
  assert.ok(far(true) < far(false) * 0.87);
});

test('an announced attack can be stopped early on, but not at the last moment', () => {
  for (const [at, stops] of [[0, true], [0.2, false]] as const) {
    const { b, run } = duel(60, 'sword', 'dagger');
    b.assist = true;
    run(0.8, (t) => ({ a: { attack: once(t) ? 'thrust' : null }, b: { attack: once(t, at) ? 'thrust' : null } }));
    assert.equal(b.hp === 100, stops, `hit back after ${at}`);
  }
});

test('taking up another weapon ends the swing or the shot that was under way', () => {
  for (const [from, to] of [['sword', 'pistol'], ['bow', 'sword']] as const) {
    const { a, w: world, run } = duel(300, from, 'dagger');
    run(0.05, () => ({ a: { attack: 'slash', hold: true } }));
    assert.notEqual(a.state, 'idle');
    world.give(a, to);
    assert.equal(a.state, 'idle');
    run(0.5, () => ({}));
    assert.equal(world.arrows.length, 0);
  }
});
