// A player who only walks backwards and hits whatever comes into range. Shared by the tests and by hand tuning.
import { World, idleIntent } from '../src/sim/world.ts';
import { Squad } from '../src/sim/ai.ts';
import { KINDS, wake } from '../src/sim/enemies.ts';
import { MELEE } from '../src/sim/weapons.ts';
import type { WeaponId } from '../src/sim/weapons.ts';
import { angleTo, dist } from '../src/sim/geometry.ts';
import { PLAYER_SPEED } from '../src/world/biomes.ts';
import type { EnemyKind } from '../src/world/zone.ts';
import { Rng } from '../src/world/rng.ts';

const DT = 1 / 120;
/** How the fight went: hits taken by each side in up to `secs` seconds. */
export function kite(kind: EnemyKind, seed: number, mine: 'sword' | 'dagger' | 'spear' = 'sword', count = 1, secs = 40) {
  const r = new Rng(seed, 'kite');
  const rng = () => r.next();
  const w = new World(6000, 6000);
  const p = w.add({ name: 'p', team: 0, x: 3000, y: 3000, speed: PLAYER_SPEED, slots: [{ id: mine, ammo: 0 }] });
  p.assist = true;
  const squad = new Squad();
  for (let i = 0; i < count; i++) {
    const melee = KINDS[kind].weapons.filter((x) => x in MELEE);
    const e = wake(w, { id: `${i}`, x: 3200, y: 2960 + i * 60, kind }, rng, melee[Math.floor(rng() * melee.length)] as WeaponId);
    e.brain!.home = null;
    e.brain!.alert = true;
    squad.brains.push(e.brain!);
  }
  const start = [...squad.brains];
  let dealt = 0;
  let taken = 0;
  let t = 0;
  const reach = MELEE[mine].thrust.range + 12;
  for (; t < secs && p.state !== 'dead' && start.some((b) => b.me.state !== 'dead'); t += DT) {
    squad.coordinate(p, DT);
    const intents = new Map(squad.brains.map((b) => [b.me.id, b.think(w, p, squad.brains, DT, squad.trail)]));
    const foe = start.map((b) => b.me).filter((f) => f.state !== 'dead').sort((a, b) => dist(a, p) - dist(b, p))[0];
    const aim = foe ? angleTo(p, foe) : 0;
    const d = foe ? dist(p, foe) : 999;
    // Waits for the enemy to be about to come into range, then hits it while backing off. Turns along the edge of the field.
    const back = d < reach + 8;
    let a = aim + Math.PI;
    if (Math.hypot(p.x - 3000, p.y - 3000) > 2500) a = angleTo(p, { x: 3000, y: 3000 });
    intents.set(p.id, { ...idleIntent(aim), mx: back ? Math.cos(a) : 0, my: back ? Math.sin(a) : 0, attack: d < reach && p.state === 'idle' ? 'thrust' : null });
    w.step(DT, intents);
    squad.observe(w, p, w.events);
    for (const e of w.events) if (e.type === 'hit') e.id === p.id ? taken++ : dealt++;
  }
  return { dealt, taken, t, won: start.every((b) => b.me.state === 'dead'), lost: p.state === 'dead', hp: p.hp, plans: start.map((b) => b.lastPlan) };
}
