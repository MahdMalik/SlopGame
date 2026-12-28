// Enemy AI. Each enemy has a Brain with its own playstyle and its own Memory of the player.
// Memory only fills from things that enemy saw, so a fresh enemy knows nothing.
// The Squad hands out attack turns and flanking positions. It never shares memories.
import { BOW, GUNS, MELEE, isGun, isMelee } from './weapons.ts';
import type { AttackKind, WeaponId } from './weapons.ts';
import { angleTo, clamp, dist, pointSegDist, wrap } from './geometry.ts';
import { RADIUS, attackOf, idleIntent, phaseOf, weaponOf } from './world.ts';
import type { Fighter, Intent, SimEvent, World } from './world.ts';

export interface Style {
  aggression: number; // how quickly it attacks again
  block: number;
  parry: number;
  roll: number;
  feint: number;
  circle: number; // how much it orbits, and rolls while orbiting
  patience: number; // waits for a mistake instead of starting
  punish: number; // how reliably it jumps on a mistake
}

export const STYLES = {
  aggressive: { aggression: 1, block: 0.25, parry: 0.1, roll: 0.2, feint: 0.1, circle: 0.1, patience: 0, punish: 0.7 },
  punisher: { aggression: 0.3, block: 0.3, parry: 0.15, roll: 0.35, feint: 0.15, circle: 0.3, patience: 0.8, punish: 1 },
  turtle: { aggression: 0.3, block: 1, parry: 0.15, roll: 0.05, feint: 0, circle: 0.1, patience: 0.5, punish: 0.6 },
  circler: { aggression: 0.55, block: 0.1, parry: 0.05, roll: 0.8, feint: 0.1, circle: 1, patience: 0.2, punish: 0.7 },
  duelist: { aggression: 0.45, block: 0.2, parry: 0.9, roll: 0.15, feint: 0.25, circle: 0.35, patience: 0.5, punish: 0.9 },
  trickster: { aggression: 0.7, block: 0.2, parry: 0.15, roll: 0.35, feint: 0.75, circle: 0.4, patience: 0.2, punish: 0.7 },
  opportunist: { aggression: 0.35, block: 0.25, parry: 0.05, roll: 0.5, feint: 0.1, circle: 0.5, patience: 0.9, punish: 0.9 },
  berserker: { aggression: 0.7, block: 0.1, parry: 0.05, roll: 0.15, feint: 0, circle: 0.1, patience: 0, punish: 0.8 },
} satisfies Record<string, Style>;
export type StyleName = keyof typeof STYLES;
export const STYLE_NAMES = Object.keys(STYLES) as StyleName[];

const GROUPS = {
  response: ['block', 'parry', 'roll', 'counter', 'none'],
  attack: ['thrust', 'slash', 'ranged'],
  rollDir: ['left', 'right', 'back', 'forward'],
  rhythm: ['chain', 'single'],
} as const;
type Group = keyof typeof GROUPS;

/** Habits this one enemy has seen. Old observations fade, so changing your habits works. */
export class Memory {
  private counts: Record<Group, Record<string, number>> = { response: {}, attack: {}, rollDir: {}, rhythm: {} };

  note<G extends Group>(group: G, what: (typeof GROUPS)[G][number]) {
    const c: Record<string, number> = this.counts[group];
    for (const k in c) c[k] *= 0.88;
    c[what] = (c[what] ?? 0) + 1;
  }

  seen(group: Group) {
    return Object.values(this.counts[group]).reduce((a, b) => a + b, 0);
  }

  /** 0 when it has seen nothing (or the habit is no more common than chance), up to about 1 for a strong habit. */
  habit<G extends Group>(group: G, what: (typeof GROUPS)[G][number]) {
    const total = this.seen(group);
    if (!total) return 0;
    const chance = 1 / GROUPS[group].length;
    const share = ((this.counts[group] as Record<string, number>)[what] ?? 0) / total;
    return clamp((share - chance) / (1 - chance), 0, 1) * (total / (total + 2));
  }

  /** The strongest habit, for the debug label. */
  summary(): string {
    let best = '';
    let top = 0.3;
    for (const g of ['response', 'attack'] as const) {
      for (const k of GROUPS[g]) {
        const v = this.habit(g, k as never);
        if (v > top && k !== 'none') {
          top = v;
          best = g === 'response' ? `you ${k}` : `you use ${k}`;
        }
      }
    }
    return best;
  }
}

const REACH_PAD = RADIUS - 6;
const reachOf = (w: WeaponId, kind: AttackKind) => (isMelee(w) ? MELEE[w][kind].range + REACH_PAD : 0);

export class Brain {
  me: Fighter;
  styleName: StyleName;
  style: Style;
  memory = new Memory();
  alert = false;
  hasToken = false;
  slotAngle = 0;
  /** Set while lining up a gun shot, so the scene can draw a warning line. */
  aiming: number | null = null;
  lastPlan = '';
  private rng: () => number;
  private cooldown = 0.6;
  private spin: 1 | -1;
  private spinT = 0;
  private reaction: { at: number; until: number; act: 'block' | 'roll' | 'back'; aim: number } | null = null;
  private feintUntil = 0;
  private willFeint = false;
  private aimT = 0;
  private aimAngle = 0;
  private drawWait = 0;
  private considered = new Set<number>();
  private lastPunish = 0;

  constructor(me: Fighter, styleName: StyleName, rng: () => number = Math.random) {
    this.me = me;
    this.styleName = styleName;
    this.style = STYLES[styleName];
    this.rng = rng;
    this.spin = rng() < 0.5 ? 1 : -1;
  }

  canSee(p: Fighter) {
    const d = dist(this.me, p);
    return d < 150 || (d < 430 && Math.abs(wrap(angleTo(this.me, p) - this.me.facing)) < 1.75);
  }

  /** The player started something this enemy can see. Reactions happen after a human-like delay. */
  onPlayerAttack(p: Fighter, now: number) {
    const m = this.me;
    const atk = attackOf(p);
    if (!atk || (m.state !== 'idle' && m.state !== 'block' && m.state !== 'draw')) return;
    const reach = atk.range + RADIUS + 22;
    const off = Math.abs(wrap(angleTo(p, m) - p.facing));
    if (dist(m, p) > reach || off > atk.arc / 2 + 0.5) return;

    const s = this.style;
    const mem = this.memory;
    const chain = mem.habit('rhythm', 'chain');
    const w = {
      block: s.block + 0.3 * chain,
      // Mashing is the easiest thing to parry, so everyone learns to do it.
      parry: s.parry * (1 + mem.habit('attack', p.kind)) + 1.6 * chain,
      roll: s.roll + 0.3 * mem.habit('attack', 'thrust'), // sidestep a predictable thrust
      back: 0.15 + 0.35 * mem.habit('attack', 'slash'), // slashes are short, so give ground
      none: 0.45 / (1 + 0.4 * mem.seen('attack')), // sharpens up as it watches you
    };
    let pick = this.rng() * (w.block + w.parry + w.roll + w.back + w.none);
    let act: keyof typeof w = 'none';
    for (const k of Object.keys(w) as (keyof typeof w)[]) {
      pick -= w[k];
      if (pick <= 0) { act = k; break; }
    }
    if (act === 'none') return;
    // Knowing which attack you like lets it read the swing sooner.
    const delay = 0.2 - 0.09 * mem.habit('attack', p.kind) + (this.rng() - 0.5) * 0.06;
    let at = now + delay;
    if (act === 'parry') {
      const jitter = (this.rng() - 0.5) * 0.16 * (1 - 0.6 * Math.max(chain, mem.habit('attack', p.kind)));
      at = Math.max(at, now + atk.windup - 0.03 + jitter);
      this.reaction = { at, until: at + 0.21, act: 'block', aim: 0 };
    } else {
      const side = this.rng() < 0.5 ? 1 : -1;
      const aim = angleTo(p, m) + (act === 'roll' ? side * 1.2 : 0);
      this.reaction = { at, until: at + (act === 'block' ? 0.35 + s.block * 0.5 : 0.3), act, aim };
    }
  }

  think(world: World, p: Fighter, allies: Brain[], dt: number): Intent {
    const m = this.me;
    const now = world.time;
    const toP = angleTo(m, p);
    const d = dist(m, p);
    const out = idleIntent(toP);
    this.cooldown -= dt;
    this.spinT -= dt;
    this.aiming = null;
    if (m.state === 'dead' || p.state === 'dead') return out;
    if (!this.alert) {
      // Wander in the player's rough direction until it notices something.
      out.mx = Math.cos(toP) * 0.6;
      out.my = Math.sin(toP) * 0.6;
      this.lastPlan = 'searching';
      return out;
    }
    if (this.spinT <= 0) {
      this.spinT = 1 + this.rng() * 2;
      if (this.rng() < 0.5) this.spin = this.spin === 1 ? -1 : 1;
    }

    if (now < this.feintUntil) {
      out.block = true;
      this.lastPlan = 'feint';
      return out;
    }
    if (m.state === 'attack') {
      if (this.willFeint && m.t > attackOf(m)!.windup * 0.4) {
        this.willFeint = false;
        this.feintUntil = now + 0.24;
        this.cooldown = 0.1; // the real attack follows quickly
        out.block = true;
      }
      return out;
    }

    const dodge = this.dodgeArrow(world, out);
    if (dodge) return dodge;

    if (this.reaction && now >= this.reaction.at) {
      const r = this.reaction;
      if (now > r.until) this.reaction = null;
      else {
        this.lastPlan = r.act;
        if (r.act === 'block') out.block = true;
        else {
          out.mx = Math.cos(r.aim);
          out.my = Math.sin(r.aim);
          if (r.act === 'roll') {
            out.roll = r.aim;
            this.reaction = null;
          }
        }
        return out;
      }
    }
    if (m.state === 'stun' || m.state === 'roll') return out;

    const w = weaponOf(m);
    if (isGun(w) || w === 'bow') return this.thinkRanged(world, p, allies, out, d, dt);
    // Swap back to a ranged weapon once there is room again.
    const ranged = m.slots.findIndex((s) => s.id === 'bow' || (isGun(s.id) && s.ammo > 0));
    if (ranged >= 0 && d > 210) world.switchTo(m, ranged);
    return this.thinkMelee(world, p, allies, out, d, toP);
  }

  private dodgeArrow(world: World, out: Intent): Intent | null {
    const m = this.me;
    for (const a of world.arrows) {
      if (a.team === m.team || this.considered.has(a.id)) continue;
      const gap = Math.hypot(m.x - a.x, m.y - a.y);
      if (gap > 230) continue;
      const path = { x1: a.x, y1: a.y, x2: a.x + a.vx, y2: a.y + a.vy };
      if (pointSegDist(m.x, m.y, path) > RADIUS + 6) continue;
      this.considered.add(a.id); // one decision per arrow
      const from = Math.atan2(-a.vy, -a.vx);
      const r = this.rng() * (this.style.roll + this.style.block + 0.5);
      if (r < this.style.roll) {
        out.roll = from + (Math.PI / 2) * this.spin;
        return out;
      }
      if (r < this.style.roll + this.style.block) {
        this.reaction = { at: world.time, until: world.time + gap / BOW.speed + 0.15, act: 'block', aim: from };
      }
    }
    return null;
  }

  /** The player is stuck and can be hit for free. */
  private opening(p: Fighter) {
    if (p.state === 'stun') return p.stun !== 'hit' && p.stunFor - p.t > 0.12;
    if (p.state === 'draw') return true;
    if (phaseOf(p) === 'recover') return true;
    // Once it knows you roll a lot, the gap before your next roll is the opening.
    if (p.rollCd > 0.08 && this.memory.habit('response', 'roll') > 0.3) return true;
    return p.state === 'roll' && p.t > 0.16 - 0.08 * this.memory.habit('response', 'roll');
  }

  /** Steers around the player instead of through them. */
  private orbit(p: Fighter, allies: Brain[], out: Intent, radius: number, angle: number) {
    const m = this.me;
    const cur = angleTo(p, m);
    const radial = clamp((radius - dist(m, p)) / 30, -1, 1);
    const swing = clamp(wrap(angle - cur) * 1.6, -1, 1);
    out.mx = Math.cos(cur) * radial - Math.sin(cur) * swing;
    out.my = Math.sin(cur) * radial + Math.cos(cur) * swing;
    for (const a of allies) {
      const gap = dist(a.me, m);
      if (a === this || a.me.state === 'dead' || gap > 60) continue;
      out.mx += ((m.x - a.me.x) / (gap || 1)) * 0.8;
      out.my += ((m.y - a.me.y) / (gap || 1)) * 0.8;
    }
    if (Math.hypot(out.mx, out.my) < 0.12) out.mx = out.my = 0;
  }

  private pickKind(p: Fighter, w: WeaponId, d: number): AttackKind {
    if (!isMelee(w) || d > reachOf(w, 'slash')) return 'thrust';
    const mem = this.memory;
    let slash = MELEE[w].slash.damage / (MELEE[w].slash.damage + MELEE[w].thrust.damage);
    slash += 0.4 * mem.habit('response', 'roll'); // wide swings catch rollers
    slash -= 0.4 * mem.habit('response', 'counter'); // quick stabs beat counterattacks
    if (p.state === 'block') slash = MELEE[w].slash.damage > MELEE[w].thrust.damage ? 1 : 0;
    return this.rng() < slash ? 'slash' : 'thrust';
  }

  private thinkMelee(world: World, p: Fighter, allies: Brain[], out: Intent, d: number, toP: number): Intent {
    const m = this.me;
    const s = this.style;
    const mem = this.memory;
    const w = weaponOf(m);
    const reach = reachOf(w, 'thrust');
    const facingMe = Math.abs(wrap(angleTo(p, m) - p.facing)) < 1;
    const guarded = p.state === 'block' && facingMe;
    const rage = this.styleName === 'berserker' ? 1 - m.hp / m.maxHp : 0;

    // 1. Jump on mistakes. This ignores attack turns.
    if (this.opening(p) && world.time - this.lastPunish > 0.5) {
      if (d < reach && this.cooldown < 0.5) {
        this.lastPunish = world.time;
        if (this.rng() < s.punish) return this.strike(out, this.pickKind(p, w, d), p, false, 'punish');
      } else if (d < reach + 90 && p.state === 'stun' && p.stun !== 'whiff' && m.rollCd <= 0 && this.rng() < s.punish * 0.08) {
        out.roll = toP;
        this.lastPlan = 'dash in';
        return out;
      }
    }

    if (p.state === 'roll' && m.rollCd <= 0 && d < reach + 170 && this.rng() < mem.habit('response', 'roll') * 0.12) {
      // Chase the roll to where it will end.
      const left = Math.max(0, 0.28 - p.t);
      out.roll = Math.atan2(p.y + p.vy * left - m.y, p.x + p.vx * left - m.x);
      this.lastPlan = 'chase roll';
      return out;
    }

    // 2. Hold a position just outside the player's reach, spread around them by the Squad.
    const pw = weaponOf(p);
    const danger = isMelee(pw) ? reachOf(pw, 'thrust') + 24 : 90;
    const hold = Math.max(reach + 20, danger) + s.patience * 25;
    // Only a lone enemy circles freely. In a group, holding the flank matters more.
    const roam = this.slotAngle + this.spin * s.circle * (allies.length > 1 ? 0.25 : 0.9);

    if (this.hasToken && this.cooldown <= 0) {
      // Against a raised guard, go around it rather than into it.
      if (guarded && s.circle + s.punish > 0.9 && p.meter < 55 && m.rollCd <= 0 && this.rng() < 0.02) {
        out.roll = toP + this.spin * 0.75;
        this.lastPlan = 'roll past guard';
        return out;
      }
      const midSwing = facingMe && (phaseOf(p) === 'windup' || phaseOf(p) === 'active');
      if (d <= reach - 4 && !midSwing) {
        const counters = mem.habit('response', 'counter');
        if (counters > 0.3 && this.rng() < counters * 0.6) {
          // You always swing back, so step in, let you miss, then punish.
          this.cooldown = 0.45;
          this.reaction = { at: world.time, until: world.time + 0.3, act: 'back', aim: angleTo(p, m) };
          this.lastPlan = 'bait';
          return out;
        }
        const guards = Math.max(mem.habit('response', 'block'), mem.habit('response', 'parry'));
        const feint = this.rng() < s.feint * 0.5 + 0.55 * guards + 0.3 * mem.habit('response', 'roll');
        return this.strike(out, this.pickKind(p, w, d), p, feint, feint ? 'feint' : 'attack');
      }
      this.orbit(p, allies, out, reach - 14, guarded ? p.facing + this.spin * 2.2 : angleTo(p, m));
      this.lastPlan = guarded ? 'flank guard' : 'close in';
      return out;
    }

    this.orbit(p, allies, out, hold, roam);
    this.lastPlan = 'circle';
    if (s.circle > 0.7 && m.rollCd <= 0 && d < hold + 60 && this.rng() < 0.006) {
      out.roll = angleTo(p, m) + (Math.PI / 2) * this.spin;
    } else if (s.block > 0.7 && d < danger + 10 && facingMe && this.rng() < 0.7) {
      out.block = true; // turtles advance behind their guard
      this.lastPlan = 'guard';
    }
    // Reading a spammer: get the guard up before the next swing starts.
    if (d < danger && facingMe && mem.habit('rhythm', 'chain') > 0.35 && s.block + s.parry > 0.4) out.block = true;
    if (m.state === 'block' && m.t < 0.22) out.block = true; // don't fumble the guard by letting go early
    this.cooldown -= rage * 0.008;
    return out;
  }

  private strike(out: Intent, kind: AttackKind, p: Fighter, feint: boolean, plan: string): Intent {
    const m = this.me;
    const mem = this.memory;
    // Aim where the player is going. Known rollers get led in their favourite direction.
    let lead = 0;
    if (feint === false && p.state !== 'stun') {
      const speed = Math.hypot(p.vx, p.vy);
      const windup = MELEE[weaponOf(m) as 'sword']?.[kind].windup ?? 0;
      if (speed > 20) {
        lead = wrap(Math.atan2(p.y + p.vy * windup * 0.6 - m.y, p.x + p.vx * windup * 0.6 - m.x) - out.aim);
      } else lead = 0.25 * (mem.habit('rollDir', 'right') - mem.habit('rollDir', 'left'));
    }
    out.aim += clamp(lead, -0.6, 0.6);
    out.attack = kind;
    this.willFeint = feint;
    this.cooldown = (1.5 - this.style.aggression) * (0.6 + this.rng() * 0.6);
    this.lastPlan = plan;
    return out;
  }

  private thinkRanged(world: World, p: Fighter, allies: Brain[], out: Intent, d: number, dt: number): Intent {
    const m = this.me;
    const w = weaponOf(m);
    const knife = m.slots.findIndex((s) => isMelee(s.id));
    if ((isGun(w) && m.slots[m.slot].ammo <= 0) || d < 100) {
      if (d < 100 && m.rollCd <= 0 && this.rng() < 0.03 + this.style.roll * 0.05) {
        out.roll = angleTo(p, m);
        this.lastPlan = 'escape';
        return out;
      }
      world.switchTo(m, knife);
      return out; // letting go of the bow here cancels the draw or looses the arrow
    }
    const range = w === 'shotgun' ? 190 : 290;
    this.orbit(p, allies, out, range, angleTo(p, m) + this.spin * (0.25 + this.style.circle * 0.4));
    const aimLine = { x1: m.x, y1: m.y, x2: p.x, y2: p.y };
    const allyInWay = allies.some((a) => a !== this && a.me.state !== 'dead' && pointSegDist(a.me.x, a.me.y, aimLine) < RADIUS + 6);

    if (w === 'bow') {
      const flight = d / BOW.speed;
      const lead = 0.8;
      out.aim = Math.atan2(p.y + p.vy * flight * lead - m.y, p.x + p.vx * flight * lead - m.x);
      if (m.state !== 'draw') {
        out.hold = this.cooldown <= 0;
        this.drawWait = 0.1 + this.rng() * 0.3;
        this.lastPlan = 'strafe';
        return out;
      }
      out.hold = true;
      this.lastPlan = 'draw';
      const ready = m.t > BOW.drawTime + this.drawWait;
      // Rollers get shot at the end of a roll, when they can't roll again.
      const roller = this.memory.habit('response', 'roll') > 0.3;
      const waiting = roller && p.rollCd <= 0 && m.t < BOW.drawTime + 1.6;
      if (ready && !allyInWay && p.state !== 'roll' && !waiting) {
        out.hold = false;
        this.cooldown = 0.5 + (1 - this.style.aggression) * 0.9;
      }
      return out;
    }

    // Guns can't be dodged once fired, so the shot is telegraphed and the aim trails behind you.
    if (this.cooldown > 0 || allyInWay || (isGun(w) && d > GUNS[w].range * 0.9)) {
      this.aimT = 0;
      this.aimAngle = out.aim;
      this.lastPlan = 'line up';
      return out;
    }
    this.aimT += dt;
    if (this.aimT < 0.75) this.aimAngle += clamp(wrap(out.aim - this.aimAngle), -1.5 * dt, 1.5 * dt);
    out.aim = this.aimAngle;
    out.mx *= 0.3;
    out.my *= 0.3;
    this.aiming = this.aimAngle;
    this.lastPlan = 'take aim';
    if (this.aimT > 0.9) {
      out.attack = 'thrust';
      this.aimT = 0;
      this.cooldown = 1.4 + this.rng();
    }
    return out;
  }
}

interface Probe { by: number; until: number }

export class Squad {
  brains: Brain[] = [];
  private probe: Probe | null = null;
  private guardUp = false;
  private lastSwing = -9;
  private front: Brain | null = null;
  private tokenT = 0;

  /** Turns what just happened into memories, but only for enemies that could see it. */
  observe(world: World, p: Fighter, events: SimEvent[]) {
    const now = world.time;
    const near = this.brains.filter((b) => b.me.state !== 'dead' && b.canSee(p));
    const witness = (fn: (m: Memory) => void) => near.forEach((b) => fn(b.memory));
    const answer = (what: 'block' | 'parry' | 'roll' | 'counter' | 'none') => {
      if (!this.probe) return;
      this.probe = null;
      witness((m) => m.note('response', what));
    };
    for (const e of events) {
      const foe = this.brains.find((b) => b.me.id === e.id);
      if (foe) {
        if (e.type === 'attack' && !this.probe) {
          const a = attackOf(foe.me);
          if (a && dist(foe.me, p) < a.range + RADIUS + 30) {
            this.probe = { by: e.id, until: now + a.windup + a.active + 0.1 };
            this.guardUp = p.state === 'block';
          }
        }
        // Being hit wakes it up even if it wasn't looking.
        if (e.type === 'hit') foe.alert = true;
        continue;
      }
      if (e.id !== p.id && !('by' in e && e.by === p.id)) continue;
      if (e.id === p.id) {
        if (e.type === 'attack') {
          witness((m) => {
            m.note('attack', e.kind);
            m.note('rhythm', now - this.lastSwing < 0.75 ? 'chain' : 'single');
          });
          this.lastSwing = now;
          answer('counter');
          near.forEach((b) => b.onPlayerAttack(p, now));
        } else if (e.type === 'shot') witness((m) => m.note('attack', 'ranged'));
        else if (e.type === 'roll') {
          near.forEach((b) => {
            const rel = wrap(e.dir - angleTo(p, b.me));
            const side = Math.abs(rel) < 0.8 ? 'forward' : Math.abs(rel) > 2.35 ? 'back' : rel > 0 ? 'left' : 'right';
            b.memory.note('rollDir', side);
          });
          answer('roll');
        } else if (e.type === 'guard') this.guardUp = true;
        else if (e.type === 'parried') answer('parry');
        else if (e.type === 'blocked') answer('block');
        else if (e.type === 'hit') answer(this.guardUp ? 'block' : 'none');
      }
    }
    if (this.probe && now > this.probe.until) answer(this.guardUp ? 'block' : 'none');
    for (const b of this.brains) if (!b.alert && b.canSee(p)) b.alert = true;
  }

  /** Decides who may attack and where everyone else stands. */
  coordinate(p: Fighter, dt: number) {
    this.brains = this.brains.filter((b) => b.me.state !== 'dead');
    const melee = this.brains.filter((b) => b.alert && isMelee(weaponOf(b.me)));
    this.tokenT -= dt;
    if (!melee.length) return;
    if (!this.front || !melee.includes(this.front) || this.tokenT <= 0) {
      // The boldest enemy that is close takes the front and holds your attention.
      const score = (b: Brain) => b.style.aggression - b.style.patience * 0.5 - dist(b.me, p) / 300;
      this.front = melee.reduce((a, b) => (score(b) > score(a) ? b : a));
      this.tokenT = 3;
    }
    const base = angleTo(p, this.front.me);
    this.front.slotAngle = base;
    // Everyone else fans out around the far side, keeping their current order so paths don't cross.
    const rest = melee.filter((b) => b !== this.front)
      .map((b) => ({ b, a: (wrap(angleTo(p, b.me) - base) + Math.PI * 2) % (Math.PI * 2) }))
      .sort((x, y) => x.a - y.a);
    rest.forEach(({ b }, i) => { b.slotAngle = base + ((i + 1) * Math.PI * 2) / (rest.length + 1); });

    const turns = melee.length >= 4 ? 2 : 1;
    let given = 0;
    for (const b of melee) b.hasToken = false;
    const swinging = melee.filter((b) => b.me.state === 'attack');
    given += swinging.length;
    const busy = p.state === 'block' || p.state === 'attack' || p.state === 'stun';
    const order = [...melee].sort((a, b) => this.priority(b, p, busy) - this.priority(a, p, busy));
    for (const b of order) {
      const behind = Math.abs(wrap(angleTo(p, b.me) - p.facing)) > 1.7;
      // A flanker may join in when you are busy with somebody else.
      const pincer = behind && busy && swinging.length < 2;
      if (given < turns || pincer) {
        b.hasToken = true;
        if (b.me.state !== 'attack') given++;
      }
    }
  }

  private priority(b: Brain, p: Fighter, busy: boolean) {
    const behind = Math.abs(wrap(angleTo(p, b.me) - p.facing)) > 1.7;
    return b.style.aggression - b.style.patience * 0.4 + (behind && busy ? 1.5 : 0) - dist(b.me, p) / 250 + (b === this.front ? 0.3 : 0);
  }
}
