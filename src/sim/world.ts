// Combat rules, with no rendering. The player and the AI drive fighters through the same Intent.
import { BLASTS, BOW, CHIP, GRASP, GUNS, MELEE, SPIT, THROW, TRAP, isGun, isMelee, windupOf } from './weapons.ts';
import type { AttackKind, GearId, MeleeAttack, WeaponId } from './weapons.ts';
import { clamp, dist, pointSegDist, segDist, wrap } from './geometry.ts';
import type { Seg, Vec } from './geometry.ts';

export const RADIUS = 16;
const PARRY_WINDOW = 0.15;
const ASSIST_WINDOW = 0.25; // yours. Everybody else has to be quicker
export const METER_MAX = 100;
export const INFECTION_TIME = 200; // seconds from a zombie hit to turning. Shorter than a day, because every morning starts it over
const WATER_SPEED = [1, 0.75, 0.45]; // dry, wading, swimming
const TOLD_NEAR = 260; // attacks from this close to the player are announced (see TELL)
const TOLD_TURN = 4; // radians per second an announced attack still follows its target
const TOLD_SET = 0.15; // and this long before it lands, it stops following
const COMMIT = 0.35; // this far into an announced wind-up, hitting them no longer stops it. Block, parry or get out of the way
const TAP = 0.2; // releasing block sooner than this counts as a parry attempt
const ROLL_TIME = 0.28; // a "roll" is a dash: you can swing and shoot on the way
const ROLL_SPEED = 540;
const FOE_ROLL_SPEED = 440; // enemies near the player, so that you can see them coming
const ROLL_COOLDOWN = 0.45;
const STUN = { hit: 0.16, clash: 0.4, rebound: 0.14, whiff: 0.32, parried: 0.85, broken: 1.2, grabbed: GRASP.time + 0.1, snared: 2.6 };
const LOCKED = 0.5; // how long a blocked hit keeps the blocker from hitting back. Longer than the next swing takes, so pressure pays off
const ASSIST_GUARD = 0.6; // your guard takes less wear

type StunKind = keyof typeof STUN;
type State = 'idle' | 'attack' | 'roll' | 'block' | 'draw' | 'stun' | 'dead';
/** 0 is dry ground, 1 is shallow enough to wade, 2 means swimming. */
export type Depth = 0 | 1 | 2;
/** Things that kill without a weapon. */
export type Cause = 'tentacle' | 'kraken' | 'sinkhole' | 'fall' | 'icicle' | 'infection' | 'angler'
  | 'hunger' | 'thirst' | 'cold' | 'mind' | 'burn' | 'laser' | 'crater' | 'blast' | 'drowned';

/** The ground the fight happens on. Without one, the world is an empty box. */
export interface Env {
  /** Pushes a fighter out of walls. px, py is where it stood before moving. */
  confine(f: Fighter, px: number, py: number): void;
  depth(x: number, y: number): Depth;
  drift(x: number, y: number): Vec;
  /** How far a shot gets before something solid stops it, from 0 to 1. */
  cast(a: Vec, b: Vec): number;
  /** Whether somebody could walk straight from a to b. */
  clear(a: Vec, b: Vec): boolean;
}

export interface Slot { id: WeaponId; ammo: number }

export interface Intent {
  mx: number;
  my: number;
  aim: number;
  attack: AttackKind | null; // pressed this step; also fires guns
  hold: boolean; // bow: held to draw, released to shoot
  block: boolean; // held
  roll: number | null; // direction, pressed this step
}

export const idleIntent = (aim = 0): Intent =>
  ({ mx: 0, my: 0, aim, attack: null, hold: false, block: false, roll: null });

export interface Fighter {
  id: number;
  team: number;
  name: string;
  x: number; y: number;
  vx: number; vy: number; // velocity chosen by the fighter
  kx: number; ky: number; // knockback, decays
  facing: number;
  speed: number;
  hp: number; maxHp: number;
  slots: Slot[];
  slot: number;
  state: State;
  t: number; // time in current state
  kind: AttackKind;
  windup: number; // of the attack under way. Longer than the weapon needs when it is announced
  hit: Set<number>;
  stun: StunKind;
  stunFor: number;
  rollDir: number;
  rollCd: number;
  dash: number; // seconds of the dash left, even while attacking out of it
  gunCd: number;
  attackLock: number;
  meter: number;
  meterRest: number;
  buffered: AttackKind | null;
  bufferT: number;
  guardT: number; // how long the block button has been held
  guardSpent: boolean; // a parry uses up the press until the button is released
  species: string; // what it is: person, zombie, wolf...
  power: number; // multiplies melee damage
  infectious: boolean;
  infected: number | null; // seconds left before turning
  fixed: boolean; // rooted to the spot
  armored: boolean; // hits don't stagger it
  hidden: boolean; // underground, so nothing can touch it
  unbound: boolean; // may leave the map. Whatever lives out there lets them pass
  noise: number; // recent noise, decays
  depth: Depth;
  lowered?: boolean; // hangs at their side while they talk. Only for show
  stout?: boolean; // nothing makes it flinch
  counted?: boolean; // every hit takes exactly one point of health, whatever it was
  grace?: number; // until when it can't be hit again
  big?: boolean; // leads the others, and looks like it
  assist?: boolean; // the player: a longer parry, and a guard that holds longer
  let?: number; // seconds of guard left after letting go of the button too early
  tough: number; // multiplies what monsters and falling things do to it. Below 1 it rarely gets infected either
}

/** How often a hit from a zombie or a mummy infects. */
export const INFECT_CHANCE = 0.2;
/** Contestants hit creatures harder than each other. */
const MIGHT = 1.35;

export interface Arrow {
  id: number; owner: number; team: number;
  x: number; y: number; vx: number; vy: number; life: number;
  damage: number; spit: boolean;
}

/** Something lying around or flying through the air that is about to hurt somebody. */
export interface Gadget extends Vec {
  kind: GearId;
  zone: string;
  owner: string | null; // the person who put it there. The world only cares about the fighter below
  by: number;
  team: number;
  t: number;
  vx: number; vy: number;
}

export type SimEvent =
  | { type: 'boom'; id: number; x: number; y: number; r: number }
  | { type: 'snap' | 'grab' | 'bite'; id: number; by: number; x: number; y: number }
  | { type: 'attack'; id: number; kind: AttackKind }
  | { type: 'swing'; id: number; kind: AttackKind } // an announced attack comes down
  | { type: 'shot'; id: number }
  | { type: 'beam'; id: number; seg: Seg }
  | { type: 'empty'; id: number }
  | { type: 'roll'; id: number; dir: number }
  | { type: 'guard'; id: number }
  | { type: 'hit'; id: number; by: number; damage: number; x: number; y: number }
  | { type: 'blocked' | 'parried'; id: number; by: number; x: number; y: number }
  | { type: 'clash'; id: number; by: number; x: number; y: number }
  | { type: 'broken'; id: number; by: number }
  | { type: 'infected'; id: number }
  | { type: 'death'; id: number; by: number; cause?: Cause };

const PEOPLE = ['person', 'contestant'];
const solid = (f: Fighter) => f.state !== 'dead' && !f.hidden;
const canParry = (f: Fighter) => weaponOf(f) !== 'fists';
export const weaponOf = (f: Fighter) => f.slots[f.slot].id;
export const parryWindow = (f: Fighter) => (f.assist ? ASSIST_WINDOW : PARRY_WINDOW);

export function attackOf(f: Fighter): MeleeAttack | null {
  const w = weaponOf(f);
  if (!isMelee(w)) return null;
  const a = MELEE[w][f.kind];
  return f.windup > a.windup ? { ...a, windup: f.windup } : a;
}

/** Ends a swing or a drawn bow. Has to come before every change of weapon, because the new one may not have that attack at all. */
export function lower(f: Fighter) {
  if (f.state === 'attack' || f.state === 'draw') Object.assign(f, { state: 'idle', t: 0 });
}

/** Whether the attack under way gives the player extra time to react. */
export const isTold = (f: Fighter) => {
  const w = weaponOf(f);
  return f.state === 'attack' && isMelee(w) && f.windup > MELEE[w][f.kind].windup;
};

export function phaseOf(f: Fighter): 'windup' | 'active' | 'recover' | null {
  if (f.state !== 'attack') return null;
  const a = attackOf(f)!;
  return f.t < a.windup ? 'windup' : f.t < a.windup + a.active ? 'active' : 'recover';
}

function guardSeg(f: Fighter): Seg {
  const cx = f.x + Math.cos(f.facing) * 23;
  const cy = f.y + Math.sin(f.facing) * 23;
  const px = -Math.sin(f.facing) * 21;
  const py = Math.cos(f.facing) * 21;
  return { x1: cx - px, y1: cy - py, x2: cx + px, y2: cy + py };
}

/** Where the weapon is right now. The same segment is used for hits and for drawing. */
export function weaponSeg(f: Fighter): Seg {
  if (f.state === 'block') return guardSeg(f);
  let angle = f.facing;
  let from = 14;
  const w = weaponOf(f);
  let to = isMelee(w) ? 14 + (MELEE[w].thrust.range - 14) * 0.6 : 36;
  const a = attackOf(f);
  if (f.state === 'attack' && a) {
    const p = clamp((f.t - a.windup) / a.active, 0, 1);
    const back = clamp((f.t - a.windup - a.active) / a.recover, 0, 1);
    if (f.kind === 'slash') {
      angle += a.arc * (p - 0.5) * (1 - back);
      to = a.range;
    } else {
      const pull = clamp(f.t / a.windup, 0, 1);
      from = f.t < a.windup ? 14 - 12 * pull : 14;
      const reach = Math.min(1, p * 1.5);
      to = f.t < a.windup ? to - 12 * pull : to + (a.range - to) * reach * (1 - back);
    }
  } else if (f.state === 'stun') {
    angle += 0.9;
  }
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x1: f.x + c * from, y1: f.y + s * from, x2: f.x + c * to, y2: f.y + s * to };
}

export class World {
  width: number;
  height: number;
  time = 0;
  roll: () => number = Math.random; // for what is left to chance
  fighters: Fighter[] = [];
  arrows: Arrow[] = [];
  gadgets: Gadget[] = [];
  grabs: { by: number; to: number; t: number }[] = [];
  events: SimEvent[] = [];
  env: Env | null;
  /** People choose who they fight. Says when an attack should pass somebody by. */
  spares: ((a: Fighter, b: Fighter) => boolean) | null = null;
  /** The same for whatever somebody threw or laid, also when they are long gone. `owner` is the person. */
  harmless: ((owner: string, b: Fighter) => boolean) | null = null;
  private nextId = 1;

  constructor(width: number, height: number, env: Env | null = null) {
    this.env = env;
    this.width = width;
    this.height = height;
  }

  add(opts: {
    name: string; team: number; x: number; y: number; hp?: number; speed?: number; slots?: Slot[];
    species?: string; power?: number; infectious?: boolean; fixed?: boolean;
  }): Fighter {
    const hp = opts.hp ?? 100;
    const f: Fighter = {
      id: this.nextId++, team: opts.team, name: opts.name, x: opts.x, y: opts.y,
      vx: 0, vy: 0, kx: 0, ky: 0, facing: 0, speed: opts.speed ?? 190, hp, maxHp: hp,
      slots: opts.slots ?? [{ id: 'fists', ammo: 0 }], slot: 0, state: 'idle', t: 0, kind: 'thrust', windup: 0,
      hit: new Set(), stun: 'hit', stunFor: 0, rollDir: 0, rollCd: 0, dash: 0, gunCd: 0, attackLock: 0,
      meter: 0, meterRest: 0, buffered: null, bufferT: 0, guardT: 0, guardSpent: false,
      species: opts.species ?? 'person', power: opts.power ?? 1, infectious: opts.infectious ?? false, infected: null,
      fixed: opts.fixed ?? false, armored: false, hidden: false, unbound: false, noise: 0, depth: 0, tough: 1,
    };
    this.fighters.push(f);
    return f;
  }

  get(id: number) {
    return this.fighters.find((f) => f.id === id);
  }

  switchTo(f: Fighter, slot: number) {
    if (f.state === 'idle' && slot >= 0 && slot < f.slots.length) f.slot = slot;
  }

  /**
   * Equips a weapon and returns whatever it replaced. Everyone carries one weapon (slot 0)
   * and at most one gun (slot 1). Fists are what you have when slot 0 is empty. A second copy of the same gun just adds its ammo.
   */
  give(f: Fighter, id: WeaponId, ammo = isGun(id) ? GUNS[id].ammo : 0): Slot | null {
    lower(f);
    const at = isGun(id) ? 1 : 0;
    const old = f.slots[at] ?? null;
    f.slot = at;
    if (old?.id === id) {
      old.ammo += ammo;
      return null;
    }
    f.slots[at] = { id, ammo };
    return old?.id === 'fists' ? null : old;
  }

  step(dt: number, intents: Map<number, Intent>) {
    this.time += dt;
    this.events = [];
    for (const f of this.fighters) {
      if (f.state !== 'dead') this.advance(f, intents.get(f.id) ?? idleIntent(f.facing), dt);
    }
    this.separate();
    this.resolveMelee();
    this.stepGrabs(dt);
    this.stepArrows(dt);
    this.stepGadgets(dt);
  }

  /** Kills outright, for everything that isn't a weapon. */
  slay(f: Fighter, cause: Cause) {
    if (f.state === 'dead') return;
    f.hp = 0;
    this.enter(f, 'dead');
    this.events.push({ type: 'death', id: f.id, by: 0, cause });
  }

  /** Damage from the surroundings. */
  harm(f: Fighter, damage: number, cause: Cause) {
    if (f.state === 'dead') return;
    if (f.hp <= damage) this.slay(f, cause);
    else this.hurt(f, 0, damage, 0, 0);
  }

  sees(a: Vec, b: Vec) {
    return !this.env || this.env.cast(a, b) >= 1;
  }

  private foes(a: Fighter | undefined, team: number, b: Fighter) {
    return b.team !== team && !(a && this.spares?.(a, b));
  }

  private enter(f: Fighter, state: State) {
    f.state = state;
    f.t = 0;
    if (state === 'stun' || state === 'dead') f.dash = f.let = 0;
  }

  private stunFighter(f: Fighter, kind: StunKind) {
    // A hit must not shorten a longer stun already running.
    if (f.state === 'stun' && f.stunFor - f.t > STUN[kind]) return;
    this.enter(f, 'stun');
    f.stun = kind;
    f.stunFor = STUN[kind];
  }

  private advance(f: Fighter, i: Intent, dt: number) {
    f.t += dt;
    f.dash = Math.max(0, f.dash - dt);
    f.rollCd -= dt;
    f.gunCd -= dt;
    f.attackLock -= dt;
    f.meterRest -= dt;
    f.bufferT -= dt;
    f.noise *= Math.exp(-0.8 * dt);
    f.depth = this.env?.depth(f.x, f.y) ?? 0;
    const native = f.species === 'octopus'; // at home in the water
    const swimming = f.depth === 2 && !native;
    if (native) f.noise = 0;
    if (swimming) f.dash = 0;
    // Letting go too early still guards until the moment for a parry is over.
    if (f.assist && f.state === 'block' && !i.block && !f.let && !f.guardSpent && f.guardT < ASSIST_WINDOW && canParry(f)) f.let = ASSIST_WINDOW - f.guardT;
    const early = !!f.let;
    if (f.let) f.let = Math.max(0, f.let - dt);
    const holding = i.block || (!!f.let && f.state === 'block');
    if (f.infected !== null && (f.infected -= dt) <= 0) return this.slay(f, 'infection');
    if (f.meterRest <= 0) f.meter = Math.max(0, f.meter - (f.state === 'block' ? 8 : 26) * dt);
    const guard = holding && !f.guardSpent;
    if (i.attack) {
      f.buffered = i.attack;
      f.bufferT = 0.15;
    } else if (f.bufferT <= 0) f.buffered = null;

    if (f.state === 'stun' && f.t >= f.stunFor) this.enter(f, 'idle');
    if (f.state === 'roll' && (f.t >= ROLL_TIME || swimming)) {
      this.enter(f, 'idle');
      f.rollCd = ROLL_COOLDOWN;
    }
    const atk = f.state === 'attack' ? attackOf(f) : null;
    if (atk && isTold(f)) {
      if (f.t < atk.windup - TOLD_SET) f.facing = wrap(f.facing + clamp(wrap(i.aim - f.facing), -TOLD_TURN * dt, TOLD_TURN * dt));
      if (f.t >= atk.windup && f.t - dt < atk.windup) this.events.push({ type: 'swing', id: f.id, kind: f.kind });
    }
    if (atk && f.t >= atk.windup + atk.active + atk.recover) this.enter(f, 'idle');

    if (f.state === 'idle' || f.state === 'block' || f.state === 'draw') {
      f.facing = i.aim;
      const w = weaponOf(f);
      if (i.roll !== null && f.rollCd <= 0 && !swimming) {
        this.enter(f, 'roll');
        f.dash = ROLL_TIME;
        f.rollDir = i.roll;
        this.events.push({ type: 'roll', id: f.id, dir: i.roll });
      } else if (f.state === 'block') {
        if (!guard) {
          if ((f.guardT < TAP || early) && canParry(f)) this.stunFighter(f, f.assist ? 'hit' : 'whiff');
          else this.enter(f, 'idle');
        }
      } else if (guard) {
        this.enter(f, 'block');
        this.events.push({ type: 'guard', id: f.id });
      } else if (f.state === 'draw') {
        if (!i.hold) {
          if (f.t >= BOW.drawTime) this.shootArrow(f);
          this.enter(f, 'idle');
        }
      } else this.begin(f, i, w);
    } else if (f.state === 'roll') {
      f.facing = i.aim;
      this.begin(f, i, weaponOf(f));
      if (f.state !== 'roll') f.rollCd = f.dash + ROLL_COOLDOWN; // the dash goes on underneath the attack
    } else if (atk && f.state === 'attack' && f.t < atk.windup * 0.7 && guard) {
      // Blocking early in the windup cancels the attack, which is how feints work.
      this.enter(f, 'block');
      this.events.push({ type: 'guard', id: f.id });
    }

    f.guardT = holding ? f.guardT + dt : 0;
    if (!i.block) f.guardSpent = false;

    const pounce = f.armored && isTold(f) && f.t < f.windup; // an animal runs into its bite
    const slow = { idle: 1, block: 0.45, draw: 0.45, attack: pounce ? 1 : 0.35, stun: 0, roll: 0, dead: 0 }[f.state];
    const len = Math.max(1, Math.hypot(i.mx, i.my));
    f.vx = (i.mx / len) * f.speed * slow;
    f.vy = (i.my / len) * f.speed * slow;
    if (f.dash > 0) {
      const speed = this.tells(f) ? FOE_ROLL_SPEED : ROLL_SPEED;
      f.vx = Math.cos(f.rollDir) * speed;
      f.vy = Math.sin(f.rollDir) * speed;
    }
    if (f.fixed) {
      f.kx = f.ky = f.vx = f.vy = 0;
      return;
    }
    const wade = native ? 1 : WATER_SPEED[f.depth];
    f.vx *= wade;
    f.vy *= wade;
    if (f.depth && !native && Math.hypot(f.vx, f.vy) > 5) f.noise += 0.65 * dt;
    const pull = this.env?.drift(f.x, f.y) ?? { x: 0, y: 0 };
    const mx = (f.vx + f.kx + pull.x) * dt;
    const my = (f.vy + f.ky + pull.y) * dt;
    const decay = Math.exp(-9 * dt);
    f.kx *= decay;
    f.ky *= decay;
    // Moves in small steps, so nothing is ever fast enough to end up inside or past a wall.
    const steps = Math.max(1, Math.ceil(Math.hypot(mx, my) / (RADIUS / 2)));
    for (let k = 0; k < steps; k++) {
      const { x, y } = f;
      f.x += mx / steps;
      f.y += my / steps;
      this.confine(f, x, y);
    }
  }

  /** Whether the player is close enough to be hit by this one, and so gets a warning. */
  private tells(f: Fighter) {
    return !f.assist && this.fighters.some((b) => b.assist && solid(b) && dist(b, f) < TOLD_NEAR && this.foes(f, f.team, b));
  }

  /** Starts an attack if one was asked for. */
  private begin(f: Fighter, i: Intent, w: WeaponId) {
    if (f.attackLock > 0) return;
    if (w === 'bow') {
      if (i.hold) this.enter(f, 'draw');
      return;
    }
    if (!f.buffered) return;
    if (isMelee(w)) {
      f.kind = f.buffered;
      f.windup = windupOf(w, f.kind, this.tells(f), f.dash > 0 || f.rollCd > 0);
      f.hit.clear();
      this.enter(f, 'attack');
      f.noise += 1;
      this.events.push({ type: 'attack', id: f.id, kind: f.kind });
    } else if (f.gunCd <= 0) this.shootGun(f);
    f.buffered = null;
  }

  private confine(f: Fighter, px: number, py: number) {
    if (this.env) return this.env.confine(f, px, py);
    f.x = clamp(f.x, RADIUS, this.width - RADIUS);
    f.y = clamp(f.y, RADIUS, this.height - RADIUS);
  }

  private separate() {
    const live = this.fighters.filter(solid);
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i];
        const b = live[j];
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 0.01;
        const push = (RADIUS * 2 - d) / 2;
        if (push <= 0) continue;
        const nx = (b.x - a.x) / d || 1;
        const ny = (b.y - a.y) / d;
        const move = (f: Fighter, by: number) => {
          if (f.fixed) return;
          const { x, y } = f;
          f.x += nx * by;
          f.y += ny * by;
          this.confine(f, x, y);
        };
        move(a, -push);
        move(b, push);
      }
    }
  }

  /** Lets the game tilt a fight: how much of its damage a hit does. */
  edge?: (by: number, to: number) => number;

  private hurt(f: Fighter, by: number, damage: number, angle: number, knockback: number, stagger = true) {
    if (f.tough < 1 && !PEOPLE.includes(this.get(by)?.species ?? '')) damage *= f.tough;
    else if (!PEOPLE.includes(f.species) && (this.get(by)?.tough ?? 1) < 1) damage *= MIGHT;
    damage *= this.edge?.(by, f.id) ?? 1;
    if (f.counted && damage > 0) {
      if ((f.grace ?? 0) > this.time) return;
      f.grace = this.time + 0.8;
      damage = 1;
    }
    f.hp -= damage;
    if (f.armored || f.stout || (isTold(f) && f.t < f.windup && f.t > f.windup * COMMIT)) {
      knockback *= 0.2;
      stagger = false;
    }
    f.kx += Math.cos(angle) * knockback;
    f.ky += Math.sin(angle) * knockback;
    this.events.push({ type: 'hit', id: f.id, by, damage, x: f.x, y: f.y });
    if (f.hp <= 0) {
      f.hp = 0;
      this.enter(f, 'dead');
      this.events.push({ type: 'death', id: f.id, by });
    } else if (stagger) this.stunFighter(f, 'hit');
  }

  private loadMeter(f: Fighter, amount: number, by: number) {
    f.meter += amount;
    f.meterRest = 1.2;
    if (f.meter < METER_MAX) return;
    f.meter = 0;
    this.stunFighter(f, 'broken');
    this.events.push({ type: 'broken', id: f.id, by });
  }

  private resolveMelee() {
    const swinging = () => this.fighters.filter((f) => phaseOf(f) === 'active');
    // Weapon against weapon first, so a clash always beats a trade.
    const act = swinging();
    for (let i = 0; i < act.length; i++) {
      for (let j = i + 1; j < act.length; j++) {
        const a = act[i];
        const b = act[j];
        if (!this.foes(a, a.team, b) || !this.foes(b, b.team, a) || a.state !== 'attack' || b.state !== 'attack') continue;
        if (a.hit.has(b.id) || b.hit.has(a.id)) continue; // one of them got through already
        const sa = weaponSeg(a);
        const sb = weaponSeg(b);
        if (segDist(sa, sb) > 6) continue;
        this.stunFighter(a, 'clash');
        this.stunFighter(b, 'clash');
        this.events.push({ type: 'clash', id: a.id, by: b.id, x: (sa.x2 + sb.x2) / 2, y: (sa.y2 + sb.y2) / 2 });
      }
    }
    // Collect contacts before applying them, so two hits on the same step both count.
    const hits: [Fighter, Fighter, MeleeAttack][] = [];
    for (const a of swinging()) {
      const seg = weaponSeg(a);
      const atk = attackOf(a)!;
      for (const b of this.fighters) {
        if (!solid(b) || a.hit.has(b.id) || !this.foes(a, a.team, b)) continue;
        if (b.state === 'block' && segDist(seg, guardSeg(b)) < 5) {
          a.hit.add(b.id);
          this.guardContact(a, b, atk);
          break;
        }
        if (pointSegDist(b.x, b.y, seg) < RADIUS) {
          if (!this.sees(a, b)) continue; // no hitting through walls
          a.hit.add(b.id);
          hits.push([a, b, atk]);
        }
      }
    }
    for (const [a, b, atk] of hits) {
      if (b.state === 'dead') continue;
      this.hurt(b, a.id, Math.round(atk.damage * a.power), Math.atan2(b.y - a.y, b.x - a.x), atk.knockback);
      if (weaponOf(a) === 'tentacle' && a.kind === 'thrust' && b.hp > 0 && !b.fixed && !this.grabs.some((g) => g.to === b.id)) {
        b.armored = false;
        this.stunFighter(b, 'grabbed');
        this.grabs.push({ by: a.id, to: b.id, t: 0 });
        this.events.push({ type: 'grab', id: b.id, by: a.id, x: b.x, y: b.y });
      }
      if (a.infectious && PEOPLE.includes(b.species) && b.infected === null && b.hp > 0 && this.roll() < INFECT_CHANCE * (b.tough < 1 ? 0.4 : 1)) {
        b.infected = INFECTION_TIME;
        this.events.push({ type: 'infected', id: b.id });
      }
    }
  }

  /** Whoever a tentacle got hold of is dragged in and bitten. */
  private stepGrabs(dt: number) {
    this.grabs = this.grabs.filter((g) => {
      const [a, b] = [this.get(g.by), this.get(g.to)];
      const held = b?.state === 'stun' && b.stun === 'grabbed';
      if (!a || !b || a.state === 'dead' || a.state === 'stun' || !held) {
        if (held) this.enter(b!, 'idle');
        return false;
      }
      g.t += dt;
      const d = dist(a, b);
      if (d > GRASP.near && g.t < GRASP.time) {
        const { x, y } = b;
        b.x += ((a.x - x) / d) * GRASP.pull * dt;
        b.y += ((a.y - y) / d) * GRASP.pull * dt;
        this.confine(b, x, y);
        return true;
      }
      this.enter(b, 'idle');
      if (d < GRASP.near * 1.6) {
        this.hurt(b, a.id, Math.round(GRASP.bite * a.power), Math.atan2(b.y - a.y, b.x - a.x), 160);
        this.events.push({ type: 'bite', id: b.id, by: a.id, x: b.x, y: b.y });
      }
      return false;
    });
  }

  /** Throws a grenade at a spot, or leaves a mine or a trap where somebody stands. */
  place(f: Fighter, kind: GearId, zone: string, owner: string | null, at: Vec = f): Gadget {
    const d = dist(f, at);
    const k = kind === 'grenade' ? Math.min(1, THROW.range / (d || 1)) / THROW.flight : 0;
    const g: Gadget = { kind, zone, owner, by: f.id, team: f.team, t: 0, x: f.x, y: f.y, vx: (at.x - f.x) * k, vy: (at.y - f.y) * k };
    this.gadgets.push(g);
    return g;
  }

  private stepGadgets(dt: number) {
    const spent = new Set<Gadget>();
    for (const g of [...this.gadgets]) {
      g.t += dt;
      const owner = this.get(g.by);
      const on = (r: number) => this.fighters.find((f) => solid(f) && !f.fixed && dist(f, g) < r && this.foes(owner, g.team, f) && !this.passes(g, f));
      if (g.kind === 'grenade') {
        if (g.t < THROW.flight) {
          const to = { x: g.x + g.vx * dt, y: g.y + g.vy * dt };
          if (this.sees(g, to)) Object.assign(g, to);
          else g.vx = g.vy = 0;
        }
        if (g.t < THROW.fuse) continue;
      } else {
        const who = g.t > TRAP.arm && on(g.kind === 'mine' ? 30 : 20);
        if (!who) continue;
        if (g.kind === 'beartrap') {
          spent.add(g);
          this.hurt(who, g.by, TRAP.damage, 0, 0, false);
          this.events.push({ type: 'snap', id: who.id, by: g.by, x: g.x, y: g.y });
          if (who.hp > 0) {
            Object.assign(who, { x: g.x, y: g.y, kx: 0, ky: 0 });
            this.stunFighter(who, 'snared');
          }
          continue;
        }
      }
      spent.add(g);
      this.explode(g, BLASTS[g.kind].r, BLASTS[g.kind].damage);
    }
    if (spent.size) this.gadgets = this.gadgets.filter((g) => !spent.has(g));
  }

  private passes(g: Gadget, f: Fighter) { return !!g.owner && !!this.harmless?.(g.owner, f); }

  /** Hurts everybody who isn't behind something, whoever threw it included. Only people they have no fight with are safe. */
  private explode(g: Gadget, r: number, damage: number) {
    this.events.push({ type: 'boom', id: g.by, x: g.x, y: g.y, r });
    for (const f of this.fighters) {
      const d = dist(f, g);
      if (!solid(f) || d > r + RADIUS || !this.sees(g, f) || this.passes(g, f)) continue;
      const k = 1 - 0.65 * clamp(d / r, 0, 1);
      this.hurt(f, g.by, Math.round(damage * k), Math.atan2(f.y - g.y, f.x - g.x), 700 * k);
    }
    // One mine sets off the next.
    for (const o of this.gadgets) if (o !== g && o.kind === 'mine' && dist(o, g) < r) Object.assign(o, { kind: 'grenade', t: THROW.fuse - 0.12 });
  }

  private guardContact(a: Fighter, b: Fighter, atk: MeleeAttack) {
    const g = guardSeg(b);
    const at = { x: (g.x1 + g.x2) / 2, y: (g.y1 + g.y2) / 2 };
    if (b.guardT <= parryWindow(b) && canParry(b)) {
      this.stunFighter(a, 'parried');
      b.guardSpent = true;
      this.enter(b, 'idle');
      this.events.push({ type: 'parried', id: b.id, by: a.id, ...at });
      return;
    }
    // The attacker bounces off and can swing again before the blocker can hit back. Only your own guard staggers them for longer.
    this.stunFighter(a, b.assist ? 'clash' : 'rebound');
    b.attackLock = b.assist ? STUN.clash : LOCKED;
    this.events.push({ type: 'blocked', id: b.id, by: a.id, ...at });
    if (weaponOf(b) === 'fists') {
      this.hurt(b, a.id, Math.max(1, Math.round(atk.damage * a.power * CHIP)), Math.atan2(b.y - a.y, b.x - a.x), 60, false);
      if (b.hp <= 0) return;
    }
    // Quick weapons wear a guard down too: three to five hits, whatever you hold.
    this.loadMeter(b, (atk.damage * a.power * 1.2 + 10) * (b.assist ? ASSIST_GUARD : 1), a.id);
  }

  shootArrow(f: Fighter, spit = false) {
    const speed = spit ? SPIT.speed : BOW.speed;
    f.noise += 1;
    this.arrows.push({
      id: this.nextId++, owner: f.id, team: f.team, life: spit ? SPIT.life : BOW.life, damage: spit ? SPIT.damage : BOW.damage, spit,
      x: f.x + Math.cos(f.facing) * 20, y: f.y + Math.sin(f.facing) * 20,
      vx: Math.cos(f.facing) * speed, vy: Math.sin(f.facing) * speed,
    });
    this.events.push({ type: 'shot', id: f.id });
  }

  private stepArrows(dt: number) {
    for (const a of this.arrows) {
      const owner = this.get(a.owner);
      const seg = { x1: a.x, y1: a.y, x2: a.x + a.vx * dt, y2: a.y + a.vy * dt };
      a.x = seg.x2;
      a.y = seg.y2;
      a.life -= dt;
      if (this.env ? !this.sees({ x: seg.x1, y: seg.y1 }, a) : a.x < 0 || a.y < 0 || a.x > this.width || a.y > this.height) a.life = 0;
      for (const f of this.fighters) {
        if (!solid(f) || a.life <= 0 || !this.foes(owner, a.team, f)) continue;
        const angle = Math.atan2(a.vy, a.vx);
        if (f.state === 'block' && segDist(seg, guardSeg(f)) < 5) {
          a.life = 0;
          if (f.guardT <= parryWindow(f) && canParry(f)) {
            f.guardSpent = true;
            this.enter(f, 'idle');
            this.events.push({ type: 'parried', id: f.id, by: a.owner, x: a.x, y: a.y });
          } else {
            this.events.push({ type: 'blocked', id: f.id, by: a.owner, x: a.x, y: a.y });
            this.hurt(f, a.owner, a.damage / 2, angle, 60, false);
            if (f.hp > 0) this.loadMeter(f, 15, a.owner);
          }
        } else if (pointSegDist(f.x, f.y, seg) < RADIUS) {
          a.life = 0;
          this.hurt(f, a.owner, a.damage, angle, BOW.knockback);
        }
      }
    }
    this.arrows = this.arrows.filter((a) => a.life > 0);
  }

  private shootGun(f: Fighter) {
    const slot = f.slots[f.slot];
    if (!isGun(slot.id)) return;
    if (slot.ammo <= 0) {
      this.events.push({ type: 'empty', id: f.id });
      return;
    }
    const gun = GUNS[slot.id];
    slot.ammo--;
    f.gunCd = gun.cooldown;
    f.noise += 3;
    this.events.push({ type: 'shot', id: f.id });
    for (let p = 0; p < gun.pellets; p++) {
      const angle = f.facing + (gun.pellets > 1 ? gun.spread * (p / (gun.pellets - 1) - 0.5) : 0);
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const end = { x: f.x + c * gun.range, y: f.y + s * gun.range };
      let reach = gun.range * (this.env?.cast(f, end) ?? 1);
      let target: Fighter | null = null;
      for (const b of this.fighters) {
        if (!solid(b) || !this.foes(f, f.team, b)) continue;
        const along = (b.x - f.x) * c + (b.y - f.y) * s;
        const off = Math.abs((b.y - f.y) * c - (b.x - f.x) * s);
        if (along > 0 && along < reach && off < RADIUS) {
          reach = along;
          target = b;
        }
      }
      this.events.push({ type: 'beam', id: f.id, seg: { x1: f.x + c * 20, y1: f.y + s * 20, x2: f.x + c * reach, y2: f.y + s * reach } });
      if (target) this.hurt(target, f.id, gun.damage, angle, 220 / gun.pellets);
    }
  }
}
