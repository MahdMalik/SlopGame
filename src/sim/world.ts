// Combat rules, with no rendering. The player and the AI drive fighters through the same Intent.
import { BOW, GUNS, MELEE, isGun, isMelee } from './weapons.ts';
import type { AttackKind, MeleeAttack, WeaponId } from './weapons.ts';
import { clamp, pointSegDist, segDist } from './geometry.ts';
import type { Seg } from './geometry.ts';

export const RADIUS = 16;
export const PARRY_WINDOW = 0.15;
export const METER_MAX = 100;
const TAP = 0.2; // releasing block sooner than this counts as a parry attempt
const ROLL_TIME = 0.28;
const ROLL_SPEED = 540;
const ROLL_COOLDOWN = 0.45;
const STUN = { hit: 0.16, clash: 0.4, whiff: 0.32, parried: 0.85, broken: 1.2 };

export type StunKind = keyof typeof STUN;
export type State = 'idle' | 'attack' | 'roll' | 'block' | 'draw' | 'stun' | 'dead';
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
  hit: Set<number>;
  stun: StunKind;
  stunFor: number;
  rollDir: number;
  rollCd: number;
  gunCd: number;
  attackLock: number;
  meter: number;
  meterRest: number;
  buffered: AttackKind | null;
  bufferT: number;
  guardT: number; // how long the block button has been held
  guardSpent: boolean; // a parry uses up the press until the button is released
}

export interface Arrow {
  id: number; owner: number; team: number;
  x: number; y: number; vx: number; vy: number; life: number;
}

export type SimEvent =
  | { type: 'attack'; id: number; kind: AttackKind }
  | { type: 'shot'; id: number }
  | { type: 'beam'; id: number; seg: Seg }
  | { type: 'empty'; id: number }
  | { type: 'roll'; id: number; dir: number }
  | { type: 'guard'; id: number }
  | { type: 'hit'; id: number; by: number; damage: number; x: number; y: number }
  | { type: 'blocked' | 'parried'; id: number; by: number; x: number; y: number }
  | { type: 'clash'; id: number; by: number; x: number; y: number }
  | { type: 'broken'; id: number; by: number }
  | { type: 'death'; id: number; by: number };

export const weaponOf = (f: Fighter) => f.slots[f.slot].id;

export function attackOf(f: Fighter): MeleeAttack | null {
  const w = weaponOf(f);
  return isMelee(w) ? MELEE[w][f.kind] : null;
}

export function phaseOf(f: Fighter): 'windup' | 'active' | 'recover' | null {
  if (f.state !== 'attack') return null;
  const a = attackOf(f)!;
  return f.t < a.windup ? 'windup' : f.t < a.windup + a.active ? 'active' : 'recover';
}

export function guardSeg(f: Fighter): Seg {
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
  fighters: Fighter[] = [];
  arrows: Arrow[] = [];
  events: SimEvent[] = [];
  private nextId = 1;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  add(opts: { name: string; team: number; x: number; y: number; hp?: number; speed?: number; slots?: Slot[] }): Fighter {
    const hp = opts.hp ?? 100;
    const f: Fighter = {
      id: this.nextId++, team: opts.team, name: opts.name, x: opts.x, y: opts.y,
      vx: 0, vy: 0, kx: 0, ky: 0, facing: 0, speed: opts.speed ?? 190, hp, maxHp: hp,
      slots: opts.slots ?? [{ id: 'dagger', ammo: 0 }], slot: 0, state: 'idle', t: 0, kind: 'thrust',
      hit: new Set(), stun: 'hit', stunFor: 0, rollDir: 0, rollCd: 0, gunCd: 0, attackLock: 0,
      meter: 0, meterRest: 0, buffered: null, bufferT: 0, guardT: 0, guardSpent: false,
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
   * and at most one gun (slot 1). A second copy of the same gun just adds its ammo.
   */
  give(f: Fighter, id: WeaponId, ammo = isGun(id) ? GUNS[id].ammo : 0): Slot | null {
    const at = isGun(id) ? 1 : 0;
    const old = f.slots[at] ?? null;
    f.slot = at;
    if (old?.id === id) {
      old.ammo += ammo;
      return null;
    }
    f.slots[at] = { id, ammo };
    return old;
  }

  step(dt: number, intents: Map<number, Intent>) {
    this.time += dt;
    this.events = [];
    for (const f of this.fighters) {
      if (f.state !== 'dead') this.advance(f, intents.get(f.id) ?? idleIntent(f.facing), dt);
    }
    this.separate();
    this.resolveMelee();
    this.stepArrows(dt);
  }

  private enter(f: Fighter, state: State) {
    f.state = state;
    f.t = 0;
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
    f.rollCd -= dt;
    f.gunCd -= dt;
    f.attackLock -= dt;
    f.meterRest -= dt;
    f.bufferT -= dt;
    if (f.meterRest <= 0) f.meter = Math.max(0, f.meter - (f.state === 'block' ? 8 : 26) * dt);
    const guard = i.block && !f.guardSpent;
    if (i.attack) {
      f.buffered = i.attack;
      f.bufferT = 0.15;
    } else if (f.bufferT <= 0) f.buffered = null;

    if (f.state === 'stun' && f.t >= f.stunFor) this.enter(f, 'idle');
    if (f.state === 'roll' && f.t >= ROLL_TIME) {
      this.enter(f, 'idle');
      f.rollCd = ROLL_COOLDOWN;
    }
    const atk = f.state === 'attack' ? attackOf(f) : null;
    if (atk && f.t >= atk.windup + atk.active + atk.recover) this.enter(f, 'idle');

    if (f.state === 'idle' || f.state === 'block' || f.state === 'draw') {
      f.facing = i.aim;
      const w = weaponOf(f);
      if (i.roll !== null && f.rollCd <= 0) {
        this.enter(f, 'roll');
        f.rollDir = i.roll;
        this.events.push({ type: 'roll', id: f.id, dir: i.roll });
      } else if (f.state === 'block') {
        if (!guard) {
          if (f.guardT < TAP) this.stunFighter(f, 'whiff');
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
      } else if (f.attackLock <= 0) {
        if (w === 'bow') {
          if (i.hold) this.enter(f, 'draw');
        } else if (f.buffered) {
          if (isMelee(w)) {
            f.kind = f.buffered;
            f.hit.clear();
            this.enter(f, 'attack');
            this.events.push({ type: 'attack', id: f.id, kind: f.kind });
          } else if (f.gunCd <= 0) this.shootGun(f);
          f.buffered = null;
        }
      }
    } else if (atk && f.state === 'attack' && f.t < atk.windup * 0.7 && guard) {
      // Blocking early in the windup cancels the attack, which is how feints work.
      this.enter(f, 'block');
      this.events.push({ type: 'guard', id: f.id });
    }

    f.guardT = i.block ? f.guardT + dt : 0;
    if (!i.block) f.guardSpent = false;

    const slow = { idle: 1, block: 0.45, draw: 0.45, attack: 0.35, stun: 0, roll: 0, dead: 0 }[f.state];
    const len = Math.max(1, Math.hypot(i.mx, i.my));
    f.vx = (i.mx / len) * f.speed * slow;
    f.vy = (i.my / len) * f.speed * slow;
    if (f.state === 'roll') {
      f.vx = Math.cos(f.rollDir) * ROLL_SPEED;
      f.vy = Math.sin(f.rollDir) * ROLL_SPEED;
    }
    f.x += (f.vx + f.kx) * dt;
    f.y += (f.vy + f.ky) * dt;
    const decay = Math.exp(-9 * dt);
    f.kx *= decay;
    f.ky *= decay;
    this.confine(f);
  }

  private confine(f: Fighter) {
    f.x = clamp(f.x, RADIUS, this.width - RADIUS);
    f.y = clamp(f.y, RADIUS, this.height - RADIUS);
  }

  private separate() {
    const live = this.fighters.filter((f) => f.state !== 'dead');
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i];
        const b = live[j];
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 0.01;
        const push = (RADIUS * 2 - d) / 2;
        if (push <= 0) continue;
        const nx = (b.x - a.x) / d || 1;
        const ny = (b.y - a.y) / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        this.confine(a);
        this.confine(b);
      }
    }
  }

  private hurt(f: Fighter, by: number, damage: number, angle: number, knockback: number, stagger = true) {
    f.hp -= damage;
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
    f.meterRest = 1;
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
        if (a.team === b.team || a.state !== 'attack' || b.state !== 'attack') continue;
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
        if (b.team === a.team || b.state === 'dead' || a.hit.has(b.id)) continue;
        if (b.state === 'block' && segDist(seg, guardSeg(b)) < 5) {
          a.hit.add(b.id);
          this.guardContact(a, b, atk);
          break;
        }
        if (pointSegDist(b.x, b.y, seg) < RADIUS) {
          a.hit.add(b.id);
          hits.push([a, b, atk]);
        }
      }
    }
    for (const [a, b, atk] of hits) {
      if (b.state !== 'dead') this.hurt(b, a.id, atk.damage, Math.atan2(b.y - a.y, b.x - a.x), atk.knockback);
    }
  }

  private guardContact(a: Fighter, b: Fighter, atk: MeleeAttack) {
    const g = guardSeg(b);
    const at = { x: (g.x1 + g.x2) / 2, y: (g.y1 + g.y2) / 2 };
    if (b.guardT <= PARRY_WINDOW) {
      this.stunFighter(a, 'parried');
      b.guardSpent = true;
      this.enter(b, 'idle');
      this.events.push({ type: 'parried', id: b.id, by: a.id, ...at });
      return;
    }
    // Double stun: the attacker staggers and the blocker keeps blocking but can't attack yet.
    this.stunFighter(a, 'clash');
    b.attackLock = STUN.clash;
    this.events.push({ type: 'blocked', id: b.id, by: a.id, ...at });
    this.loadMeter(b, atk.damage * 1.5, a.id);
  }

  private shootArrow(f: Fighter) {
    this.arrows.push({
      id: this.nextId++, owner: f.id, team: f.team, life: BOW.life,
      x: f.x + Math.cos(f.facing) * 20, y: f.y + Math.sin(f.facing) * 20,
      vx: Math.cos(f.facing) * BOW.speed, vy: Math.sin(f.facing) * BOW.speed,
    });
    this.events.push({ type: 'shot', id: f.id });
  }

  private stepArrows(dt: number) {
    for (const a of this.arrows) {
      const seg = { x1: a.x, y1: a.y, x2: a.x + a.vx * dt, y2: a.y + a.vy * dt };
      a.x = seg.x2;
      a.y = seg.y2;
      a.life -= dt;
      if (a.x < 0 || a.y < 0 || a.x > this.width || a.y > this.height) a.life = 0;
      for (const f of this.fighters) {
        if (f.team === a.team || f.state === 'dead' || a.life <= 0) continue;
        const angle = Math.atan2(a.vy, a.vx);
        if (f.state === 'block' && segDist(seg, guardSeg(f)) < 5) {
          a.life = 0;
          if (f.guardT <= PARRY_WINDOW) {
            f.guardSpent = true;
            this.enter(f, 'idle');
            this.events.push({ type: 'parried', id: f.id, by: a.owner, x: a.x, y: a.y });
          } else {
            this.events.push({ type: 'blocked', id: f.id, by: a.owner, x: a.x, y: a.y });
            this.hurt(f, a.owner, BOW.damage / 2, angle, 60, false);
            if (f.hp > 0) this.loadMeter(f, 15, a.owner);
          }
        } else if (pointSegDist(f.x, f.y, seg) < RADIUS) {
          a.life = 0;
          this.hurt(f, a.owner, BOW.damage, angle, BOW.knockback);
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
    this.events.push({ type: 'shot', id: f.id });
    for (let p = 0; p < gun.pellets; p++) {
      const angle = f.facing + (gun.pellets > 1 ? gun.spread * (p / (gun.pellets - 1) - 0.5) : 0);
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      let reach = gun.range;
      let target: Fighter | null = null;
      for (const b of this.fighters) {
        if (b.team === f.team || b.state === 'dead') continue;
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
