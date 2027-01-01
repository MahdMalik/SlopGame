// Enemy AI. Each enemy has a Brain with its own playstyle and its own Memory of the player.
// Memory only fills from things that enemy saw, so a fresh enemy knows nothing.
// The Squad hands out attack turns and flanking positions. It never shares memories.
import { BLASTS, BOW, GUNS, MELEE, THROW, isGun, isMelee, windupOf } from './weapons.ts';
import type { AttackKind, WeaponId } from './weapons.ts';
import { angleTo, clamp, dist, pointSegDist, wrap } from './geometry.ts';
import { RADIUS, attackOf, idleIntent, isTold, phaseOf, weaponOf } from './world.ts';
import type { Fighter, Intent, SimEvent, World } from './world.ts';
import type { Vec } from './geometry.ts';

/** Enemies notice you inside this range (and only if they can see you)... */
export const AGGRO = 430;
/** ...and give up the moment you are farther away than this. A little wider, so they don't flicker at the edge. */
export const LEASH = 560;

interface Style {
  aggression: number; // how quickly it attacks again
  block: number;
  parry: number;
  roll: number;
  feint: number;
  circle: number; // how much it orbits, and rolls while orbiting
  patience: number; // waits for a mistake instead of starting
  punish: number; // how reliably it jumps on a mistake
}

const STYLES = {
  aggressive: { aggression: 1, block: 0.25, parry: 0.1, roll: 0.2, feint: 0.1, circle: 0.1, patience: 0, punish: 0.7 },
  punisher: { aggression: 0.3, block: 0.3, parry: 0.15, roll: 0.35, feint: 0.15, circle: 0.3, patience: 0.8, punish: 1 },
  turtle: { aggression: 0.3, block: 1, parry: 0.15, roll: 0.05, feint: 0, circle: 0.1, patience: 0.5, punish: 0.6 },
  circler: { aggression: 0.55, block: 0.1, parry: 0.05, roll: 0.8, feint: 0.1, circle: 1, patience: 0.2, punish: 0.7 },
  duelist: { aggression: 0.45, block: 0.2, parry: 0.9, roll: 0.15, feint: 0.25, circle: 0.35, patience: 0.5, punish: 0.9 },
  trickster: { aggression: 0.7, block: 0.2, parry: 0.15, roll: 0.35, feint: 0.75, circle: 0.4, patience: 0.2, punish: 0.7 },
  opportunist: { aggression: 0.35, block: 0.25, parry: 0.05, roll: 0.5, feint: 0.1, circle: 0.5, patience: 0.9, punish: 0.9 },
  berserker: { aggression: 0.7, block: 0.1, parry: 0.05, roll: 0.15, feint: 0, circle: 0.1, patience: 0, punish: 0.8 },
  // Not people: zombies just walk at you, wolves dart in and out.
  shambler: { aggression: 0.5, block: 0, parry: 0, roll: 0, feint: 0, circle: 0, patience: 0, punish: 0.3 },
  hunter: { aggression: 0.75, block: 0, parry: 0, roll: 0.5, feint: 0, circle: 0.8, patience: 0.1, punish: 0.9 },
  // Tentacles: grabs from afar, swats whatever gets close.
  grabber: { aggression: 0.6, block: 0, parry: 0, roll: 0, feint: 0, circle: 0.4, patience: 0.2, punish: 0.6 },
} satisfies Record<string, Style>;
export type StyleName = keyof typeof STYLES;
/** The styles people fight with. */
export const STYLE_NAMES = (Object.keys(STYLES) as StyleName[]).filter((s) => !['shambler', 'hunter', 'grabber'].includes(s));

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

}

const REACH_PAD = RADIUS - 6;
const reachOf = (w: WeaponId, kind: AttackKind) => (isMelee(w) ? MELEE[w][kind].range + REACH_PAD : 0);

export class Brain {
  me: Fighter;
  styleName: StyleName;
  style: Style;
  memory = new Memory();
  alert = false;
  private stepOut = false; // leaves with a dash once its swing is done
  hasToken = false;
  slotAngle = 0;
  /** Set while lining up a gun shot, so the scene can draw a warning line. */
  aiming: number | null = null;
  lastPlan = '';
  /** Everybody it could be fighting, and everybody on its side, who is close by. Refreshed a few times a second. */
  foes: Fighter[] = [];
  mates: Brain[] = [];
  backup = 0; // friends who don't have a brain here: the player
  private focus: Fighter | null = null; // somebody else it has to deal with first
  private focusUntil = 0;
  private lookT = 0;
  private rng: () => number;
  private cooldown = 0.6;
  private spin: 1 | -1;
  private spinT = 0;
  private reaction: { at: number; until: number; act: 'block' | 'roll' | 'back'; aim: number; from?: Fighter } | null = null; // `from` is who to face while blocking
  private feintUntil = 0;
  private willFeint = false;
  private aimT = 0;
  private aimAngle = 0;
  private drawWait = 0;
  private considered = new Set<number>();
  private lastPunish = 0;
  /** Where it lives. Enemies with a home wait there until you come close, and go back when they lose you. */
  home: Vec | null = null;
  /** Something is listening in the water, so keep still. Set by the scene, and only smart enemies care. */
  hush = false;
  /** Somewhere it has been sent. It goes there, and only stops for enemies. */
  march: Vec | null = null;
  private graspCd = 0.8;
  private mindless: boolean;
  private beast: boolean; // can't block
  los = true; // nothing solid between it and the player
  private senseT = 0;
  private wanderT = 0;
  private wanderTo: Vec | null = null;
  private detour = 0;
  private crumb: Vec | null = null;
  private was: Vec;
  private wanted = 0;
  /** 0 to 1: how sure it is that you are backing away while you fight, to make it walk into your hits. */
  kited = 0;
  private lungeUntil = 0; // committed to getting in close
  private stalled = 0; // how long it has been hanging back
  private pounceUntil = 0; // a pouncing animal doesn't flinch
  private weighed = -9; // which of your swings it last decided about
  private burst = 0;
  private burstCd = 1;
  private pace: number;

  constructor(me: Fighter, styleName: StyleName, rng: () => number = Math.random) {
    this.me = me;
    this.styleName = styleName;
    this.style = STYLES[styleName];
    this.rng = rng;
    this.spin = rng() < 0.5 ? 1 : -1;
    this.mindless = styleName === 'shambler';
    this.beast = this.mindless || styleName === 'hunter' || styleName === 'grabber';
    this.was = { x: me.x, y: me.y };
    this.pace = me.speed;
    this.senseT = rng() * 0.15;
  }

  /** Drops the chase, but keeps what it learned. */
  forget() {
    this.focus = null;
    this.alert = false;
    this.hasToken = false;
    this.reaction = null;
    this.aiming = null;
    this.crumb = null;
    this.wanderT = 0;
    this.kited = 0;
    this.me.speed = this.pace;
    this.me.armored = false;
  }

  canSee(p: Fighter) {
    if (p.hidden) return false;
    const d = dist(this.me, p);
    return this.los && (d < 150 || (d < AGGRO && Math.abs(wrap(angleTo(this.me, p) - this.me.facing)) < 1.75));
  }

  /** The player started something this enemy can see. Reactions happen after a human-like delay. */
  onPlayerAttack(p: Fighter, now: number) {
    const m = this.me;
    const atk = attackOf(p);
    if (this.mindless || !atk || (m.state !== 'idle' && m.state !== 'block' && m.state !== 'draw')) return;
    const reach = atk.range + RADIUS + 22;
    const off = Math.abs(wrap(angleTo(p, m) - p.facing));
    if (dist(m, p) > reach || off > atk.arc / 2 + 0.5) return;

    const s = this.style;
    const mem = this.memory;
    const chain = mem.habit('rhythm', 'chain');
    const w = {
      block: this.beast ? 0 : (s.block + 0.3 * chain) * (this.outnumbered ? 1.3 : 1),
      // Mashing is the easiest thing to parry, so everyone learns to do it.
      parry: this.beast ? 0 : s.parry * (1 + mem.habit('attack', p.kind)) + 1.6 * chain,
      roll: ((this.beast ? s.roll : s.roll * 1.5 + 0.2) + 0.3 * mem.habit('attack', 'thrust')) * (this.outnumbered ? 1.3 : 1), // sidestep a predictable thrust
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
      this.reaction = { at, until: at + 0.21, act: 'block', aim: 0, from: p };
    } else {
      const side = this.rng() < 0.5 ? 1 : -1;
      const aim = angleTo(p, m) + (act === 'roll' ? side * 1.2 : 0);
      this.reaction = { at, until: at + (act === 'block' ? 0.35 + s.block * 0.5 : 0.3), act, aim, from: p };
    }
  }

  /** `trail` is where the player has recently been, newest last. It lets enemies follow around corners. */
  think(world: World, p: Fighter, allies: Brain[], dt: number, trail: Vec[] = []): Intent {
    this.sense(world, p, dt, trail);
    const now = this.attend(world, p);
    const near = this.mates.length ? this.mates : allies;
    let out: Intent;
    if (now === p) out = this.decide(world, p, near, dt);
    else {
      // Whoever is at its throat can't wait for a turn, and is in plain sight.
      const { los, crumb } = this;
      Object.assign(this, { los: true, crumb: null, hasToken: true });
      this.slotAngle = angleTo(now, this.me);
      out = this.decide(world, now, near, dt);
      Object.assign(this, { los, crumb });
    }
    if (this.beast) out.block = false;
    if (this.hush && !this.mindless && !this.beast) {
      out.mx = out.my = 0;
      out.attack = null;
      out.hold = false;
      out.roll = null;
      this.lastPlan = 'keep quiet';
    }
    this.wanted = Math.hypot(out.mx, out.my);
    return out;
  }

  /** More of them than of us, right here. */
  private get outnumbered() { return this.foes.length > this.mates.length + this.backup + 1; }

  /** Somebody it wasn't watching got a hit in. It turns on them, if they are close enough. */
  struck(by: Fighter, now: number) {
    if (by.state === 'dead' || dist(by, this.me) > 170) return;
    this.focus = by;
    this.focusUntil = now + 0.9;
  }

  /** Who needs dealing with right now: usually its target, but not while somebody else stands next to it. */
  private attend(world: World, p: Fighter): Fighter {
    const m = this.me;
    const now = world.time;
    const { focus } = this;
    if (focus && (focus === p || focus.state === 'dead' || focus.hidden || dist(focus, m) > 190)) this.focus = null;
    if (!this.alert || m.state === 'attack' || now < this.focusUntil || now < this.lookT) return this.focus ?? p;
    this.lookT = now + 0.15;
    const w = weaponOf(m);
    const reach = isMelee(w) ? reachOf(w, 'thrust') + 30 : 110;
    const urgency = (f: Fighter) => {
      const phase = phaseOf(f);
      const swinging = (phase === 'windup' || phase === 'active') && Math.abs(wrap(angleTo(f, m) - f.facing)) < 0.9;
      return dist(f, m) - (this.opening(f) ? 60 : 0) - (swinging ? 45 : 0) - (f === p ? 50 : 0) - (f === this.focus ? 25 : 0);
    };
    let best = p;
    let top = urgency(p);
    for (const f of this.foes) {
      if (f === p || f.state === 'dead' || f.hidden || dist(f, m) > reach) continue;
      const u = urgency(f);
      if (u < top) [best, top] = [f, u];
    }
    if (best !== (this.focus ?? p)) this.focusUntil = now + 0.5;
    this.focus = best === p ? null : best;
    return best;
  }

  /** The nearest other one it has to keep an eye on while it fights `p`. */
  private second(p: Fighter): Fighter | null {
    return this.foes.find((f) => f !== p && f.state !== 'dead' && !f.hidden && dist(f, this.me) < 260) ?? null;
  }

  private sense(world: World, p: Fighter, dt: number, trail: Vec[]) {
    this.senseT -= dt;
    this.detour -= dt;
    if (this.senseT > 0) return;
    this.senseT = 0.15;
    const m = this.me;
    const d = dist(m, p);
    if (this.alert && this.home && (d > LEASH || p.hidden)) this.forget();
    this.los = d < LEASH + 40 && world.sees(m, p);
    if (!this.alert || !world.env) return;
    // Pushing against something without getting anywhere means the straight way is blocked.
    const w = weaponOf(m);
    const near = d < (isMelee(w) ? reachOf(w, 'thrust') : 60);
    if (this.wanted > 0.5 && !near && m.state === 'idle' && dist(m, this.was) < 4) this.detour = 1.5;
    this.was = { x: m.x, y: m.y };
    this.crumb = null;
    if (this.los && this.detour <= 0) return;
    // Walk to the freshest footprint that can be reached in a straight line.
    for (let i = trail.length - 1; i >= 0; i--) {
      if (dist(trail[i], m) > 24 && dist(trail[i], m) < 700 && world.env.clear(m, trail[i])) {
        this.crumb = trail[i];
        break;
      }
    }
  }

  private idle(out: Intent, dt: number): Intent {
    const m = this.me;
    if (this.march && dist(m, this.march) > 26) {
      out.aim = angleTo(m, this.march);
      const pace = Math.min(1, 170 / m.speed); // everybody marches at about the same speed
      out.mx = Math.cos(out.aim) * pace;
      out.my = Math.sin(out.aim) * pace;
      this.lastPlan = 'march';
      return out;
    }
    this.wanderT -= dt;
    if (this.wanderT <= 0) {
      this.wanderT = 2 + this.rng() * 4;
      const a = this.rng() * Math.PI * 2;
      const r = 40 + this.rng() * 90;
      const home = this.home!;
      this.wanderTo = dist(m, home) > 160 || this.rng() < 0.5 ? { x: home.x + Math.cos(a) * r, y: home.y + Math.sin(a) * r } : null;
    }
    out.aim = m.facing;
    if (this.wanderTo && dist(m, this.wanderTo) > 8) {
      out.aim = angleTo(m, this.wanderTo);
      out.mx = Math.cos(out.aim) * 0.35;
      out.my = Math.sin(out.aim) * 0.35;
    }
    this.lastPlan = '';
    return out;
  }

  private decide(world: World, p: Fighter, allies: Brain[], dt: number): Intent {
    const m = this.me;
    const now = world.time;
    const toP = angleTo(m, p);
    const d = dist(m, p);
    const out = idleIntent(toP);
    this.cooldown -= dt;
    this.spinT -= dt;
    this.aiming = null;
    if (m.state === 'dead' || p.state === 'dead') return out;
    this.watchRetreat(p, toP, dt);
    m.armored = now < this.pounceUntil;
    if (!this.alert && this.home) return this.idle(out, dt);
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
      } else if (this.kited > 0.3) {
        // Step into the swing, since you are stepping out of it.
        out.mx = Math.cos(toP);
        out.my = Math.sin(toP);
      } else if (isTold(m) && phaseOf(m) === 'windup' && d > 50) {
        out.mx = Math.cos(toP); // you have time to step away, so it keeps coming
        out.my = Math.sin(toP);
      }
      return out;
    }

    if (this.crumb && (m.state === 'idle' || m.state === 'draw')) {
      out.aim = angleTo(m, this.crumb);
      out.mx = Math.cos(out.aim);
      out.my = Math.sin(out.aim);
      this.lastPlan = 'track';
      return out;
    }
    if (this.mindless) return this.shamble(out, d, p, allies, dt);
    if (this.styleName === 'grabber') return this.grapple(out, d, p, allies, dt);

    const dodge = this.dodgeArrow(world, out);
    if (dodge) return dodge;

    if (this.reaction && now >= this.reaction.at) {
      const r = this.reaction;
      if (now > r.until) this.reaction = null;
      else {
        this.lastPlan = r.act;
        if (r.act === 'block') {
          out.block = true;
          if (r.from) out.aim = angleTo(m, r.from);
        } else {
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
    // Swap back to the gun once there is room again.
    const ranged = m.slots.findIndex((s) => isGun(s.id) && s.ammo > 0);
    if (ranged >= 0 && d > 210) world.switchTo(m, ranged);
    return this.thinkMelee(world, p, allies, out, d, toP);
  }

  /** How fast the player is moving away from this enemy. */
  private leaving(p: Fighter, toP: number) {
    return p.vx * Math.cos(toP) + p.vy * Math.sin(toP);
  }

  /** Backing away while still facing it is a trap. Running away with your back turned is not. */
  private watchRetreat(p: Fighter, toP: number, dt: number) {
    const facingMe = Math.abs(wrap(toP + Math.PI - p.facing)) < 1.1;
    const backing = facingMe && p.state !== 'roll' && this.leaving(p, toP) > 45;
    this.kited = clamp(this.kited + (backing ? dt / 0.5 : -dt / 4), 0, 1);
  }

  /** Whether a swing started now would still reach you when it comes out. */
  private lands(p: Fighter, kind: AttackKind, d: number) {
    const w = weaponOf(this.me);
    if (!isMelee(w) || this.kited < 0.3) return true;
    const a = MELEE[w][kind];
    const closing = this.leaving(p, angleTo(this.me, p)) - this.me.speed * 0.35;
    return d + closing * (windupOf(w, kind, !!p.assist, this.me.rollCd > 0) + a.active * 0.5) < reachOf(w, kind);
  }

  /** Straight at you, arms out. If you keep backing away, it waits out of reach and then lurches, too set on you to flinch. */
  private shamble(out: Intent, d: number, p: Fighter, allies: Brain[], dt: number): Intent {
    const m = this.me;
    this.burst -= dt;
    this.burstCd -= dt;
    if (this.kited > 0.4 && this.los && d < 175 && this.burstCd <= 0 && m.state === 'idle') {
      this.burst = 0.55;
      this.burstCd = 1.6 + this.rng() * 1.4;
      this.cooldown = Math.min(this.cooldown, 0);
    }
    m.speed = this.pace * (this.burst > 0 ? 3.4 : 1);
    m.armored = this.burst > 0;
    if (m.state === 'stun') return out;
    if (this.los && d < reachOf(weaponOf(m), 'slash') && this.cooldown <= 0 && this.lands(p, 'slash', d)) return this.strike(out, this.rng() < 0.5 ? 'slash' : 'thrust', p, false, 'claw');
    const wary = this.kited > 0.4 && this.burst <= 0 && isMelee(weaponOf(p));
    this.orbit(p, allies, out, wary ? reachOf(weaponOf(p), 'thrust') + 30 : 34, angleTo(p, m));
    this.lastPlan = 'shamble';
    return out;
  }

  /** Keeps you at arm's length, which is a long way. */
  private grapple(out: Intent, d: number, p: Fighter, allies: Brain[], dt: number): Intent {
    const m = this.me;
    this.graspCd -= dt;
    if (m.state !== 'idle') return out;
    if (this.los && d < reachOf('tentacle', 'slash') - 6 && this.cooldown <= 0) return this.strike(out, 'slash', p, false, 'swat');
    if (this.los && d > 85 && d < reachOf('tentacle', 'thrust') - 12 && this.graspCd <= 0 && this.cooldown <= 0.3) {
      this.graspCd = 3 + this.rng() * 1.6;
      return this.strike(out, 'thrust', p, false, 'grasp');
    }
    this.orbit(p, allies, out, this.graspCd > 1.2 ? 72 : 140, angleTo(p, m) + this.spin * 0.4);
    this.lastPlan = 'loom';
    return out;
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
      const roll = this.style.roll + (this.beast ? 0 : 0.25);
      const r = this.rng() * (roll + this.style.block + 0.5);
      if (r < roll) {
        out.roll = from + (Math.PI / 2) * this.spin;
        return out;
      }
      if (r < roll + this.style.block) {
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
    // One swing for both, if they stand close together.
    const other = this.second(p);
    if (other && dist(other, this.me) < reachOf(w, 'slash') && Math.abs(wrap(angleTo(this.me, other) - angleTo(this.me, p))) < MELEE[w].slash.arc / 2) slash += 0.5;
    return this.rng() < slash ? 'slash' : 'thrust';
  }

  private thinkMelee(world: World, p: Fighter, allies: Brain[], out: Intent, d: number, toP: number): Intent {
    const m = this.me;
    const s = this.style;
    if (this.stepOut && m.state === 'idle') {
      this.stepOut = false;
      if (m.rollCd <= 0 && d < reachOf(weaponOf(m), 'thrust') + 20 && p.state !== 'stun') {
        // Towards its own side, so a group doesn't bunch up.
        const cur = angleTo(p, m);
        const side = allies.length > 1 ? Math.sign(wrap(this.slotAngle - cur)) || this.spin : this.spin;
        out.roll = cur + side * (0.5 + this.rng() * 0.7);
        this.lastPlan = 'dash out';
        return out;
      }
    }
    const mem = this.memory;
    const w = weaponOf(m);
    const reach = reachOf(w, 'thrust');
    const facingMe = Math.abs(wrap(angleTo(p, m) - p.facing)) < 1;
    const guarded = p.state === 'block' && facingMe;
    const rage = this.styleName === 'berserker' ? 1 - m.hp / m.maxHp : 0;

    if (this.kited > 0.35 && facingMe && isMelee(weaponOf(p))) {
      const plan = this.answerKiting(world, p, allies, out, d, toP);
      if (plan) return plan;
    } else this.stalled = Math.max(0, this.stalled - 1 / 480);

    // 1. Jump on mistakes. This ignores attack turns.
    if (this.opening(p) && this.lands(p, 'thrust', d) && world.time - this.lastPunish > 0.5) {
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
    const hold = Math.max(reach + 20, danger) + s.patience * 25 + (this.outnumbered ? 25 : 0);
    // Only a lone enemy circles freely. In a group, holding the flank matters more.
    // Against several it goes where one of them stands in the way of the other, instead of between them.
    const other = this.second(p);
    const roam = other && this.outnumbered ? angleTo(other, p) : this.slotAngle + this.spin * s.circle * (allies.length > 1 ? 0.25 : 0.9);

    if (this.hasToken && this.cooldown <= 0) {
      // Against a raised guard, go around it rather than into it.
      if (guarded && s.circle + s.punish > 0.9 && p.meter < 55 && m.rollCd <= 0 && this.rng() < 0.02) {
        out.roll = toP + this.spin * 0.75;
        this.lastPlan = 'roll past guard';
        return out;
      }
      const midSwing = facingMe && (phaseOf(p) === 'windup' || phaseOf(p) === 'active');
      if (d <= reach - 4 && !midSwing && this.lands(p, 'thrust', d)) {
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
      // Dash over the last stretch instead of walking into the next swing.
      if (!this.beast && !midSwing && m.rollCd <= 0 && d > reach + 18 && d < reach + 170 && this.rng() < 0.006 + 0.012 * s.aggression) {
        out.roll = toP + this.spin * clamp(28 / d, 0, 0.4);
        this.lastPlan = 'dash in';
        return out;
      }
      this.orbit(p, allies, out, reach - 14, guarded ? p.facing + this.spin * 2.2 : angleTo(p, m));
      this.lastPlan = guarded ? 'flank guard' : 'close in';
      return out;
    }

    this.orbit(p, allies, out, hold, roam);
    this.lastPlan = 'circle';
    if ((this.beast ? s.circle > 0.7 : s.circle > 0.2) && m.rollCd <= 0 && d < hold + 60 && this.rng() < 0.007 * s.circle) {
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

  /**
   * You are walking backwards to make it run into your weapon. Chasing is what you want, so it waits just out of
   * reach instead, and comes in when your swing is already on its way, behind its guard, or in one quick dash.
   */
  private answerKiting(world: World, p: Fighter, allies: Brain[], out: Intent, d: number, toP: number): Intent | null {
    const m = this.me;
    const s = this.style;
    const now = world.time;
    const reach = reachOf(weaponOf(m), 'thrust');
    const danger = reachOf(weaponOf(p), 'thrust') + 24;
    if (now < this.lungeUntil) {
      if (d < reach && this.lands(p, 'thrust', d)) {
        this.lungeUntil = 0;
        return this.strike(out, 'thrust', p, false, 'lunge');
      }
      out.mx = Math.cos(toP);
      out.my = Math.sin(toP);
      this.lastPlan = 'lunge';
      return out;
    }
    const dash = () => {
      // A little to one side, so a straight stab misses.
      out.roll = Math.atan2(p.y + p.vy * 0.2 - m.y, p.x + p.vx * 0.2 - m.x) + this.spin * clamp(28 / d, 0, 0.4);
      this.lungeUntil = now + 0.65;
      if (this.beast) this.pounceUntil = now + 0.85;
      this.stalled = 0;
      this.lastPlan = 'dash in';
      return out;
    };
    const canDash = m.rollCd <= 0 && d < reach + 150;
    const swing = p.state === 'attack' ? now - p.t : -9;
    if (phaseOf(p) === 'recover' && Math.abs(swing - this.weighed) > 0.05) {
      // Each swing of yours is one chance: once it is spent, you are slow and can't hit back yet.
      this.weighed = swing;
      if (canDash && this.rng() < 0.15 + 0.35 * s.punish) return dash();
    }
    // A blocked or parried swing leaves you staggered. If that is out of its reach, it dashes.
    if (p.state === 'stun' && p.stun !== 'hit') return d >= reach && canDash ? dash() : null;
    this.stalled += 1 / 120;
    if (canDash && this.stalled > 1.1 + s.patience * 1.5 && this.rng() < 0.004 + 0.012 * s.aggression) return dash();
    if (!this.beast && s.block + s.parry > 0.4 && this.hasToken && m.meter < 45) {
      // Your hit on a raised guard staggers you, which is the way in.
      this.orbit(p, allies, out, reach - 14, angleTo(p, m));
      out.block = d < danger + 6;
      this.lastPlan = 'guard in';
      return out;
    }
    this.orbit(p, allies, out, danger + 14, this.slotAngle + this.spin * s.circle * 0.5);
    this.lastPlan = 'stay back';
    return out;
  }

  private strike(out: Intent, kind: AttackKind, p: Fighter, feint: boolean, plan: string): Intent {
    const m = this.me;
    const mem = this.memory;
    // Aim where the player is going. Known rollers get led in their favourite direction.
    let lead = 0;
    if (feint === false && p.state !== 'stun') {
      const speed = Math.hypot(p.vx, p.vy);
      const w = weaponOf(m);
      const windup = isMelee(w) ? windupOf(w, kind, !!p.assist, m.rollCd > 0) : 0;
      if (speed > 20) {
        lead = wrap(Math.atan2(p.y + p.vy * windup * 0.6 - m.y, p.x + p.vx * windup * 0.6 - m.x) - out.aim);
      } else lead = 0.25 * (mem.habit('rollDir', 'right') - mem.habit('rollDir', 'left'));
    }
    out.aim += clamp(lead, -0.6, 0.6);
    out.attack = kind;
    this.willFeint = feint && !this.beast;
    this.stepOut = !this.beast && !this.mindless && !feint && this.rng() < 0.15 + this.style.roll * 0.6;
    this.cooldown = (1.5 - this.style.aggression) * (0.6 + this.rng() * 0.6);
    this.lastPlan = plan;
    return out;
  }

  private thinkRanged(world: World, p: Fighter, allies: Brain[], out: Intent, d: number, dt: number): Intent {
    const m = this.me;
    const w = weaponOf(m);
    // Archers have nothing else to fall back on, so they lean on rolls much more than gunners.
    if (d < 100 && m.rollCd <= 0 && this.rng() < 0.03 + this.style.roll * 0.05) {
      out.roll = angleTo(p, m) + this.spin * 0.5;
      this.lastPlan = 'escape';
      return out;
    }
    if (isGun(w) && (m.slots[m.slot].ammo <= 0 || d < 100)) {
      world.switchTo(m, 0);
      return out;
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
  /** The player's recent footprints, newest last. */
  trail: Vec[] = [];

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
        // It still can't chase somebody outside its range.
        if (e.type === 'hit' && (!foe.home || dist(foe.me, p) < LEASH)) foe.alert = true;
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
    // Zombies don't take turns.
    const melee = this.brains.filter((b) => b.alert && b.styleName !== 'shambler' && b.styleName !== 'grabber' && isMelee(weaponOf(b.me)));
    this.tokenT -= dt;
    const last = this.trail[this.trail.length - 1];
    if (!last || dist(last, p) > 40) {
      this.trail.push({ x: p.x, y: p.y });
      if (this.trail.length > 60) this.trail.shift();
    }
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

/** A place that kills whoever stands in it, either always (`left` is 0) or in so many seconds. */
export interface Peril extends Vec { r: number; left: number }
/** How far they stay away from the edge of one. Less for a hole, which is already there, so that they fit between two of them. */
const berth = (p: Peril, tight = false) => (tight ? 3 : p.left > 0 ? RADIUS + 14 : 24);
const TURNS = [0, 0.2, -0.2, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2, -2];

/** Out of the way of whatever is about to hit the ground, and around the holes it leaves. Comes before everything else they do. */
export function shun(world: World, f: Fighter, i: Intent, perils: Peril[], pace: number): Intent {
  const near = perils.filter((p) => dist(p, f) < p.r + 420);
  if (!near.length) return i;
  const pits = near.filter((p) => p.left <= 0);
  const at = (a: number, d: number) => ({ x: f.x + Math.cos(a) * d, y: f.y + Math.sin(a) * d });
  const hit = (q: Vec, all: Peril[], tight = false) => all.some((p) => dist(p, q) < p.r + berth(p, tight));
  /** Whether they can go that far without falling into something on the way. Where they stand right now doesn't count. */
  const open = (a: number, d: number, all = pits, tight = false) => {
    for (let k = 20; k < d + 20; k += 20) {
      const q = at(a, Math.min(k, d));
      if (all.some((p) => dist(p, q) < p.r + berth(p, tight) && dist(p, q) < dist(p, f))) return false;
    }
    return true;
  };
  const clear = (a: number, d: number) => !world.env || world.env.clear(f, at(a, d));
  if (hit(f, near)) {
    let best: { a: number; d: number; cost: number } | null = null;
    // Between two craters there may only be room for a narrow way out, and whoever leans on a wall has no clear way anywhere.
    for (let k = 0; k < (best ? 24 : 48); k++) {
      const tight = k >= 24;
      const a = (k / 24) * Math.PI * 2;
      for (let d = 15; d <= 300; d += 15) {
        if (hit(at(a, d), near, tight)) continue;
        // Whoever is running already keeps going that way if it makes little difference.
        const cost = d - (f.vx * Math.cos(a) + f.vy * Math.sin(a)) * 0.12;
        if ((!best || cost < best.cost) && open(a, d, pits, tight) && (tight || clear(a, d))) best = { a, d, cost };
        break;
      }
    }
    if (best) {
      const { a, d } = best;
      f.speed = Math.max(f.speed, pace);
      const dash = f.rollCd <= 0 && f.state === 'idle' && d > 45 && open(a, 160) && clear(a, 160) && !hit(at(a, 160), near);
      return Object.assign(i, { mx: Math.cos(a), my: Math.sin(a), attack: null, hold: false, block: false, roll: dash ? a : null });
    }
  }
  if (i.roll !== null && !open(i.roll, 165, near)) i.roll = null;
  const go = Math.hypot(i.mx, i.my);
  if (go < 0.05) return i;
  const a = Math.atan2(i.my, i.mx);
  const way = TURNS.map((t) => a + t).find((q) => open(q, 45, near));
  return Object.assign(i, way === a ? {} : way === undefined ? { mx: 0, my: 0 } : { mx: Math.cos(way) * go, my: Math.sin(way) * go });
}

/** Whoever threw a grenade stays out of its reach until it has gone off, whatever else they were about to do. */
export function keepClear(world: World, f: Fighter, i: Intent): Intent {
  for (const g of world.gadgets) {
    if (g.kind !== 'grenade' || g.by !== f.id) continue;
    const left = Math.max(0, THROW.flight - g.t);
    const at = { x: g.x + g.vx * left, y: g.y + g.vy * left }; // where it will lie
    const reach = BLASTS.grenade.r + RADIUS + 25;
    const d = dist(f, at);
    const out = angleTo(at, f);
    if (d < reach) {
      const free = [0, 0.7, -0.7, 1.3, -1.3].map((t) => out + t).find((a) => world.sees(f, { x: f.x + Math.cos(a) * 90, y: f.y + Math.sin(a) * 90 })) ?? out;
      Object.assign(i, { mx: Math.cos(free), my: Math.sin(free), attack: null, hold: false, block: false, roll: f.rollCd <= 0 ? free : null });
      continue;
    }
    const inward = -(i.mx * Math.cos(out) + i.my * Math.sin(out));
    if (d < reach + 60 && inward > 0) Object.assign(i, { mx: i.mx + inward * Math.cos(out), my: i.my + inward * Math.sin(out) }); // around it, not into it
    if (i.roll !== null && dist({ x: f.x + Math.cos(i.roll) * 150, y: f.y + Math.sin(i.roll) * 150 }, at) < reach) i.roll = null;
  }
  return i;
}
