// What each kind of enemy is made of, and how it comes to life.
import { angleTo, clamp, dist } from './geometry.ts';
import { ALL_WEAPONS, SPIT, isGun } from './weapons.ts';
import type { WeaponId } from './weapons.ts';
import { Brain, STYLE_NAMES } from './ai.ts';
import type { StyleName } from './ai.ts';
import { idleIntent } from './world.ts';
import type { Fighter, Intent, Slot, World } from './world.ts';
import type { EnemyKind, LootId, Spawn } from '../world/zone.ts';
import { FACTIONS, factionOf, teamOf } from './factions.ts';

interface Kind {
  name: string; // "The ___ got you"
  hp: number;
  speed: number;
  power?: number;
  infectious?: boolean;
  weapons: readonly WeaponId[];
  styles: readonly StyleName[];
  /** What they may carry besides their weapon, and how often they carry anything. */
  pockets?: [number, Partial<Record<LootId, number>>];
}
const BLADES = ['dagger', 'sword', 'spear', 'bow'] as const;
export const KINDS: Record<EnemyKind, Kind> = {
  mutant: { name: 'mutant', hp: 70, speed: 175, weapons: BLADES, styles: STYLE_NAMES, pockets: [0.35, { jerky: 3, bread: 3, beartrap: 3, medkit: 1 }] },
  modern: { name: 'modern mutant', hp: 75, speed: 175, weapons: ALL_WEAPONS, styles: STYLE_NAMES, pockets: [0.5, { grenade: 4, mine: 2, soda: 2, beans: 2, medkit: 1 }] },
  zombie: { name: 'zombie', hp: 55, speed: 120, infectious: true, weapons: ['fists'], styles: ['shambler'], pockets: [0.25, { soda: 3, beans: 2, bread: 2, cure: 2, medkit: 1 }] },
  mummy: { name: 'mummy', hp: 55, speed: 120, infectious: true, weapons: ['fists'], styles: ['shambler'], pockets: [0.2, { cure: 3, torch: 1 }] },
  wolf: { name: 'wolf', hp: 45, speed: 306, weapons: ['fists'], styles: ['hunter'], pockets: [0.3, { jerky: 1 }] },
  direwolf: { name: 'tundra wolf', hp: 90, speed: 312, power: 1.8, weapons: ['fists'], styles: ['hunter'], pockets: [0.4, { jerky: 1 }] },
  knight: { name: 'knight', hp: 165, speed: 150, power: 1.15, weapons: ['sword', 'sword', 'spear', 'spear', 'dagger'], styles: ['turtle', 'duelist', 'punisher', 'aggressive'], pockets: [0.35, { medkit: 2, bread: 2, beartrap: 1 }] },
  octopus: { name: 'octopus', hp: 100, speed: 128, weapons: ['tentacle'], styles: ['grabber'], pockets: [0.3, { cure: 1, soda: 1, mine: 1 }] },
  crow: { name: 'Crow Mauler', hp: 460, speed: 262, power: 1.15, weapons: ['thorn'], styles: ['aggressive', 'duelist', 'trickster'] },
  antlion: { name: 'ant lion', hp: 60, speed: 0, weapons: ['fists'], styles: ['shambler'] },
  // Other people in the battle royale. The society decides what they do.
  contestant: { name: 'contestant', hp: 100, speed: 235, weapons: ['fists'], styles: STYLE_NAMES },
  mastermind: { name: 'mastermind', hp: 240, speed: 215, power: 1.25, weapons: ['sword', 'spear'], styles: ['duelist', 'trickster', 'aggressive', 'punisher'] },
};

const CROW_TEAM = 3; // everybody is prey
const ANTLION_TEAM = 2; // it eats anything, not just you
const HOST_TEAM = 1;
const CONTESTANT_TEAM = 1000;
export const TOUGH = 0.16; // contestants shouldn't fall to every wolf they meet

/** Buried until something walks by, then it rises and spits. */
class Antlion {
  me: Fighter;
  up = 0; // 0 is buried, 1 is fully out
  prey: Fighter | null = null;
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
    this.prey = prey ?? null;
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

/** Everything somebody leaves behind when they fall: what they held, and now and then something from their pockets. */
export function leaves(e: Awake, rng: () => number = Math.random): { arms: Slot[]; item: LootId | null } {
  const arms = e.me.slots.filter((s) => s.id !== 'fists' && s.id !== 'tentacle' && s.id !== 'thorn' && (!isGun(s.id) || s.ammo > 0)).map((s) => ({ ...s }));
  // Gunners only drop the gun if it still works. The spare dagger is theirs only once that is empty.
  const gun = arms.find((s) => isGun(s.id));
  const [chance, items] = KINDS[e.spawn.kind].pockets ?? [0, {}];
  let item: LootId | null = null;
  if (e.spawn.chief || rng() < chance) {
    const all = Object.entries(items) as [LootId, number][];
    let r = rng() * all.reduce((n, [, w]) => n + w, 0);
    item = all.find(([, w]) => (r -= w) <= 0)?.[0] ?? null;
  }
  return { arms: gun ? [gun] : arms, item };
}

export interface Awake { spawn: Spawn; me: Fighter; brain: Brain | null; antlion: Antlion | null }

/** The spawn decides the kind; the weapon and playstyle are rolled each time. */
export function wake(world: World, spawn: Spawn, rng: () => number = Math.random, weapon?: WeaponId): Awake {
  const k = KINDS[spawn.kind];
  const pick = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  const lion = spawn.kind === 'antlion';
  const w = weapon ?? pick(k.weapons);
  const side = factionOf(spawn.kind);
  const big = spawn.chief ? 2.4 : 1;
  const me = world.add({
    name: spawn.chief && side ? FACTIONS[side].chief : k.name, team: side ? teamOf(side) : lion ? ANTLION_TEAM : spawn.kind === 'crow' ? CROW_TEAM : HOST_TEAM, x: spawn.x, y: spawn.y, hp: k.hp * big, speed: k.speed, species: spawn.kind,
    power: (k.power ?? 1) * (spawn.chief ? 1.3 : 1), infectious: k.infectious, fixed: lion,
    // Gunners keep a dagger for when somebody gets close or the ammo runs out.
    slots: [{ id: isGun(w) ? 'dagger' : w, ammo: 0 }],
  });
  if (isGun(w)) world.give(me, w);
  me.facing = rng() * Math.PI * 2 - Math.PI;
  if (lion) return { spawn, me, brain: null, antlion: new Antlion(me) };
  const brain = new Brain(me, pick(k.styles), rng);
  me.big = !!spawn.chief;
  if (spawn.kind === 'crow') me.stout = true;
  brain.los = false; // until it has looked
  if (spawn.kind === 'contestant') {
    me.team = CONTESTANT_TEAM + me.id; // everyone for themselves
    me.tough = TOUGH;
  } else brain.home = { x: spawn.x, y: spawn.y };
  return { spawn, me, brain, antlion: null };
}
