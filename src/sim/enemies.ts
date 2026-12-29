// What each kind of enemy is made of, and how it comes to life.
import { angleTo, clamp, dist } from './geometry.ts';
import { ALL_WEAPONS, SPIT, isGun } from './weapons.ts';
import type { WeaponId } from './weapons.ts';
import { Brain, STYLE_NAMES } from './ai.ts';
import type { StyleName } from './ai.ts';
import { idleIntent } from './world.ts';
import type { Fighter, Intent, World } from './world.ts';
import type { EnemyKind, Spawn } from '../world/zone.ts';

interface Kind {
  name: string; // "The ___ got you"
  hp: number;
  speed: number;
  power?: number;
  infectious?: boolean;
  weapons: readonly WeaponId[];
  styles: readonly StyleName[];
}
const BLADES = ['dagger', 'sword', 'spear', 'bow'] as const;
export const KINDS: Record<EnemyKind, Kind> = {
  mutant: { name: 'mutant', hp: 70, speed: 175, weapons: BLADES, styles: STYLE_NAMES },
  modern: { name: 'modern mutant', hp: 75, speed: 175, weapons: ALL_WEAPONS, styles: STYLE_NAMES },
  zombie: { name: 'zombie', hp: 55, speed: 120, infectious: true, weapons: ['fists'], styles: ['shambler'] },
  mummy: { name: 'mummy', hp: 55, speed: 120, infectious: true, weapons: ['fists'], styles: ['shambler'] },
  wolf: { name: 'wolf', hp: 45, speed: 306, weapons: ['fists'], styles: ['hunter'] },
  direwolf: { name: 'tundra wolf', hp: 90, speed: 312, power: 1.8, weapons: ['fists'], styles: ['hunter'] },
  knight: { name: 'undead knight', hp: 110, speed: 150, power: 1.15, weapons: ['sword', 'sword', 'spear', 'spear', 'dagger'], styles: ['turtle', 'duelist', 'punisher', 'aggressive'] },
  antlion: { name: 'ant lion', hp: 60, speed: 0, weapons: ['fists'], styles: ['shambler'] },
  // Other people in the battle royale. The society decides what they do.
  contestant: { name: 'contestant', hp: 100, speed: 235, weapons: ['fists'], styles: STYLE_NAMES },
  mastermind: { name: 'mastermind', hp: 240, speed: 215, power: 1.25, weapons: ['sword', 'spear'], styles: ['duelist', 'trickster', 'aggressive', 'punisher'] },
};

const ENEMY_TEAM = 1;
const ANTLION_TEAM = 2; // it eats anything, not just you
const CONTESTANT_TEAM = 3;
const TOUGH = 0.22; // contestants shouldn't fall to every wolf they meet

/** Buried until something walks by, then it rises and spits. */
export class Antlion {
  me: Fighter;
  up = 0; // 0 is buried, 1 is fully out
  private cooldown = 0.8;

  constructor(me: Fighter) {
    this.me = me;
    me.hidden = true;
  }

  think(world: World, dt: number): Intent {
    const m = this.me;
    const prey = world.fighters
      .filter((f) => f.team !== m.team && f.state !== 'dead' && !f.hidden && dist(f, m) < 400 && world.sees(m, f))
      .sort((a, b) => dist(a, m) - dist(b, m))[0];
    this.up = clamp(this.up + (prey ? dt / 0.7 : -dt / 1.2), 0, 1);
    m.hidden = this.up < 0.5;
    if (!prey) return idleIntent(m.facing);
    const flight = dist(m, prey) / SPIT.speed;
    const aim = angleTo(m, { x: prey.x + prey.vx * flight * 0.6, y: prey.y + prey.vy * flight * 0.6 });
    this.cooldown -= dt;
    if (this.up >= 1 && this.cooldown <= 0 && m.state === 'idle') {
      m.facing = aim;
      world.shootArrow(m, true);
      this.cooldown = 1.3;
    }
    return idleIntent(aim);
  }
}

export interface Awake { spawn: Spawn; me: Fighter; brain: Brain | null; antlion: Antlion | null }

/** The spawn decides the kind; the weapon and playstyle are rolled each time. */
export function wake(world: World, spawn: Spawn, rng: () => number = Math.random, weapon?: WeaponId): Awake {
  const k = KINDS[spawn.kind];
  const pick = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  const lion = spawn.kind === 'antlion';
  const w = weapon ?? pick(k.weapons);
  const me = world.add({
    name: k.name, team: lion ? ANTLION_TEAM : spawn.kind === 'contestant' ? CONTESTANT_TEAM : ENEMY_TEAM, x: spawn.x, y: spawn.y, hp: k.hp, speed: k.speed, species: spawn.kind,
    power: k.power, infectious: k.infectious, fixed: lion,
    // Gunners keep a dagger for when somebody gets close or the ammo runs out.
    slots: [{ id: isGun(w) ? 'dagger' : w, ammo: 0 }],
  });
  if (isGun(w)) world.give(me, w);
  me.facing = rng() * Math.PI * 2 - Math.PI;
  if (lion) return { spawn, me, brain: null, antlion: new Antlion(me) };
  const brain = new Brain(me, pick(k.styles), rng);
  brain.los = false; // until it has looked
  if (spawn.kind === 'contestant') {
    me.team = CONTESTANT_TEAM + me.id; // everyone for themselves
    me.tough = TOUGH;
  } else brain.home = { x: spawn.x, y: spawn.y };
  return { spawn, me, brain, antlion: null };
}
