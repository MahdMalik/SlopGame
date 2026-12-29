// Runs the contestants' day. Everyone follows their plan and reacts to what they see, wherever they are on the map.
// Near the player they are real fighters, moved by `intent`. Far away they glide along their path, and fights are dice.
import type { Character, Config, Story } from '../data/types.ts';
import { angleTo, clamp, dist } from '../sim/geometry.ts';
import type { Vec } from '../sim/geometry.ts';
import { FOODS } from '../sim/survival.ts';
import { ALL_WEAPONS, isGun } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import { idleIntent } from '../sim/world.ts';
import type { Fighter, Intent, World } from '../sim/world.ts';
import type { Brain } from '../sim/ai.ts';
import type { ZoneEnv } from '../world/env.ts';
import { Nav } from '../world/nav.ts';
import type { Search } from '../world/nav.ts';
import type { Overworld } from '../world/overworld.ts';
import { blobRadius } from '../world/zone.ts';
import type { Loot } from '../world/zone.ts';
import { instinct, natureOf } from './instinct.ts';
import { a as an, musings } from './scenes.ts';
import type { SceneId } from './scenes.ts';
import { LINES, nudge, remember, sleepOn, stranger, willing } from './mind.ts';
import type { Body, LineId, Mind, SocietyState, Step, Talk } from './mind.ts';

export const TICK = 0.25; // seconds between decisions
export const WALK = 215;
const SIGHT = 460;
const FAR_POWER: Record<WeaponId, number> = { fists: 3, dagger: 5, sword: 7, spear: 6, bow: 6, pistol: 9, shotgun: 9, rifle: 11 };
const RANK: WeaponId[] = ['fists', 'dagger', 'spear', 'sword', 'bow', 'pistol', 'shotgun', 'rifle'];
const SHELTERS = ['home', 'bar', 'house', 'hut', 'shack', 'office'];

/** The player, as everyone else sees them. */
export interface PlayerView extends Vec { id: string; zone: string; alive: boolean; hidden: boolean; weapon: WeaponId }

/** What the society needs from the game around it. */
export interface Host {
  day: () => number;
  minutes: () => number;
  player: () => PlayerView;
  story: () => Story;
  taken: () => Set<string>;
  /** Holes, craters and dead ground. */
  danger: (p: Vec) => boolean;
  /** Dead ground that is here or close behind. */
  dying: (p: Vec) => boolean;
  refuge: (p: Vec) => Vec;
  /** The fighter of a contestant near the player. */
  fighter: (id: string) => Fighter | null;
  /** An enemy that is after them, or after somebody they stand with. */
  threat: (id: string) => Fighter | null;
  /** A creature they can see, by name. */
  creature: (m: Mind) => string | null;
  shout: (id: string, text: string) => void;
  tell: (text: string) => void;
  died: (id: string, at: Vec) => void;
  /** They walked up to the player to talk. False when the player is busy. */
  approach: (id: string, step: Step) => boolean;
  openGate: (id: string) => void;
}

interface Run {
  dest: Vec | null;
  path: Vec[];
  aim: Vec | null; // what the path leads to
  search: Search | null;
  foe: string | null;
  foeT: number;
  flee: number; // seconds left
  tired: number;
  hold: number;
  spot: Vec | null;
  loot: string | null;
  given: Set<string>; // loot they couldn't reach
  count: number;
  detour: string | null;
  was: Vec;
  stuck: number;
  saidT: number;
  strike: number; // since they last fought
  deaf: string | null; // the fight they won't be talked out of
}
const freshRun = (m: Vec): Run => ({
  dest: null, path: [], aim: null, search: null, foe: null, foeT: 0, flee: 0, tired: 0, hold: 0, spot: null, loot: null, given: new Set(), count: 0,
  detour: null, was: { x: m.x, y: m.y }, stuck: 0, saidT: 0, strike: 99, deaf: null,
});

export function freshSociety(config: Config, player: string, at: (id: string) => Vec, fallen: string[], key: string | null, seed: number, day = 1): SocietyState {
  const alive = config.contestants.filter((c) => !fallen.includes(c.id));
  const minds = alive.filter((c) => c.id !== player).map((c): Mind => {
    const { x, y } = at(c.id);
    const m: Mind = {
      id: c.id, x, y, inside: null, hp: 100, food: 100, water: 100, mind: 100, foods: 0, slots: [{ id: 'fists', ammo: 0 }], curiosity: 50, asked: false,
      bonds: Object.fromEntries(alive.filter((o) => o.id !== c.id).map((o) => [o.id, stranger()])), dead: [...fallen],
      cases: [], seen: {}, noticed: [], stains: [], plan: [], step: 0, talk: {}, lines: { ...LINES }, musings: [], met: [], shaken: null, today: [], past: [], withPlayer: null, party: null, planned: 0, holder: null,
    };
    instinct(m, c, seed, day, player, []);
    return m;
  });
  return { minds, bodies: [], stains: [], cases: [], key: key && !fallen.includes(key) ? key : null, tower: false, ask: true };
}

export class Society {
  state: SocietyState;
  private over: Overworld;
  private env: ZoneEnv;
  private host: Host;
  private config: Config;
  private rng: () => number;
  nav: Nav;
  private runs = new Map<string, Run>();
  /** Who started it, for fights that are still going. */
  private began = new Map<string, { by: string; t: number }>();
  private clock = 0;
  private hush = 4; // seconds until somebody may mutter something again

  constructor(state: SocietyState, over: Overworld, env: ZoneEnv, config: Config, host: Host, rng: () => number = Math.random) {
    this.state = state;
    this.over = over;
    this.env = env;
    this.config = config;
    this.host = host;
    this.rng = rng;
    this.nav = new Nav(env, over, host.danger);
  }

  // ---------- looking things up ----------

  mind(id: string) { return this.state.minds.find((m) => m.id === id); }
  who(id: string): Character { return this.config.contestants.find((c) => c.id === id)!; }
  name(id: string) { return this.who(id)?.name ?? 'somebody'; }
  run(m: Mind): Run {
    let r = this.runs.get(m.id);
    if (!r) this.runs.set(m.id, r = freshRun(m));
    return r;
  }
  private now() { return this.host.day() * 1440 + this.host.minutes(); }
  private note(m: Mind, text: string, weight: number) { remember(m, this.host.day(), this.host.minutes(), text, weight); }
  private once(m: Mind, key: string) {
    if (m.noticed.includes(key)) return false;
    m.noticed.push(key);
    if (m.noticed.length > 250) m.noticed.shift();
    return true;
  }

  zoneOf(m: Mind) {
    return m.inside ?? 'over';
  }

  /** Following the player around somewhere that isn't outside. */
  private along(m: Mind) {
    return m.withPlayer === 'follows' && !!m.inside && this.host.player().zone === m.inside;
  }

  private sees(a: Vec, b: Vec) { return this.env.cast(a, b) >= 1; }

  private weapon(m: Mind): WeaponId {
    const f = this.host.fighter(m.id);
    return f ? f.slots[f.slot].id : (m.slots[1] && m.slots[1].ammo > 0 ? m.slots[1] : m.slots[0]).id;
  }

  /** Everyone living, the player included. */
  private people(): (Vec & { id: string; zone: string; weapon: WeaponId; stains: string[] })[] {
    const p = this.host.player();
    const all = this.state.minds.map((m) => ({ id: m.id, x: m.x, y: m.y, zone: this.zoneOf(m), weapon: this.weapon(m), stains: m.stains }));
    return p.alive && !p.hidden ? [...all, { id: p.id, x: p.x, y: p.y, zone: p.zone, weapon: p.weapon, stains: this.state.stains }] : all;
  }

  say(m: Mind, line: LineId | string, every = 6) {
    const r = this.run(m);
    if (r.saidT > 0) return;
    r.saidT = every;
    this.host.shout(m.id, line in LINES ? m.lines[line as LineId] : line);
  }

  // ---------- the day ----------

  /** Morning. Memories settle, bars drift, and everyone gets a plan from the built-in rules until Claude's arrives. */
  dawn(seed: number) {
    const day = this.host.day();
    const player = this.host.player().id;
    this.runs.clear();
    this.began.clear();
    for (const m of this.state.minds) {
      sleepOn(m);
      if (m.withPlayer !== 'follows') m.inside = null;
      m.shaken = null;
      m.hp = 100;
      m.mind = Math.min(100, m.mind + 30);
      const lead = m.party && this.mind(m.party);
      if (!lead || m.bonds[lead.id]?.relation !== 'ally') m.party = null;
      instinct(m, this.who(m.id), seed, day, player, this.state.bodies);
      // Nobody follows somebody else forever, least of all with blood on their mind.
      if (m.party && (m.plan.some((s) => s.do === 'hunt') || this.rng() < 0.4)) m.party = null;
    }
  }

  /** Decisions for everyone. Call it every TICK seconds. */
  tick() {
    this.clock += TICK;
    this.hush -= TICK;
    for (const m of [...this.state.minds]) {
      if (!this.state.minds.includes(m)) continue; // killed earlier in this same tick
      const r = this.run(m);
      const f = this.host.fighter(m.id);
      if (f) this.sync(m, f);
      this.live(m, r, f);
      if (!m.inside) this.look(m);
      this.startle(m);
      if (f) this.muse(m, r, f);
      this.choose(m, r);
      this.route(m, r);
      if (!f && !m.inside) this.glide(m, r);
    }
  }

  /** Indoors, x and y stay at the door they went in by. */
  sync(m: Mind, f: Fighter) {
    if (!m.inside) Object.assign(m, { x: f.x, y: f.y });
    m.hp = clamp(f.hp, 1, 100);
    m.slots = f.slots;
  }

  /** Pathfinding for this frame. Kept small, so nobody notices it. */
  think(budget = 220) {
    for (const r of this.runs.values()) {
      if (!r.search) continue;
      budget -= r.search.run(budget);
      if (!r.search.done) return;
      r.path = r.search.path;
      r.search = null;
    }
  }

  private live(m: Mind, r: Run, f: Fighter | null) {
    m.food = clamp(m.food - TICK * 0.05, 0, 100);
    m.water = clamp(m.water - TICK * 0.07, 0, 100);
    if (m.food < 50 && m.foods > 0) {
      m.foods--;
      m.food = Math.min(100, m.food + FOODS.bread);
    }
    r.saidT -= TICK;
    r.tired -= TICK;
    r.flee -= TICK;
    r.strike += TICK;
    if (r.strike > 8) {
      m.hp = Math.min(100, m.hp + TICK * 0.5);
      if (f) f.hp = Math.max(f.hp, m.hp);
    }
    if (m.stains.length && !m.inside && (f ? f.depth > 0 : this.env.depth(m.x, m.y) > 0)) m.stains = [];
    // Being taken somewhere nobody would hear them makes anyone nervous.
    const b = m.bonds[this.host.player().id];
    if (b && b.trust > 30 && this.along(m) && this.host.player().zone !== 'void') nudge(b, { trust: -TICK * 0.1 });
  }

  // ---------- noticing ----------

  private look(m: Mind) {
    const p = this.host.player();
    for (const o of this.people()) {
      if (o.id === m.id || o.zone !== 'over' || dist(o, m) > SIGHT) continue;
      const b = m.bonds[o.id];
      if (!b || !this.sees(m, o)) continue;
      m.seen[o.id] = { x: Math.round(o.x), y: Math.round(o.y), t: Math.round(this.now()) };
      const close = dist(o, m) < 280;
      const day = this.host.day();
      if (dist(o, m) < 200 && o.id === this.keeper() && m.holder !== o.id && this.once(m, `glint:${o.id}:${day}`) && this.rng() < 0.4) {
        m.holder = o.id;
        this.note(m, `Noticed that ${this.name(o.id)} carries the key to the tower.`, 6);
      }
      if (close && o.stains.some((s) => s !== o.id) && this.once(m, `blood:${o.id}:${day}`)) {
        nudge(b, { guilt: 14, trust: -6 });
        this.note(m, `${this.name(o.id)} had blood on them that didn't look like their own.`, 3);
      }
      const known = m.cases.find((c) => c.weapon === o.weapon && c.victim !== o.id);
      if (close && known && this.once(m, `weapon:${o.id}:${known.victim}`)) {
        nudge(b, { guilt: 35, trust: -18 });
        this.note(m, `${this.name(o.id)} carries a ${o.weapon}, the same kind of weapon that killed ${this.name(known.victim)}.`, 5);
        if (o.id !== p.id || p.alive) this.say(m, `Where did you get that ${o.weapon}?`);
      }
    }
    for (const body of this.state.bodies) {
      if (body.zone === 'over' && !body.found.includes(m.id) && dist(body, m) < 300 && this.sees(m, body)) this.discover(m, body);
    }
  }

  /** Seeing a kind of creature for the first time. */
  private startle(m: Mind) {
    const c = this.host.creature(m);
    if (!c || m.met.includes(c)) return;
    const first = !m.met.length;
    m.met.push(c);
    m.mind = clamp(m.mind - (first ? 8 : 3), 0, 100);
    if (first) m.shaken = c;
    this.note(m, first ? `Saw a creature here for the first time: ${an(c)}. Nothing like it should exist.` : `Saw ${an(c)} for the first time.`, first ? 6 : 3);
    this.say(m, 'creature');
  }

  nerve(m: Mind) { return natureOf(this.who(m.id), 0).nerve; }

  /** Thinking out loud about where they are. One at a time, and only where you can hear it. */
  private muse(m: Mind, r: Run, f: Fighter) {
    const p = this.host.player();
    if (this.hush > 0 || r.foe || r.flee > 0 || dist(f, p) > 520 || this.rng() > 0.02 || this.host.threat(m.id)) return;
    const biome = m.inside ? null : this.over.hexes.at(m.x, m.y)?.biome ?? null;
    const all = [...m.musings, ...musings(this.host.day(), this.nerve(m), biome)].filter((t) => !m.noticed.includes(`muse:${t}`));
    // Claude's own lines come first.
    const text = m.musings.find((t) => all.includes(t)) ?? all[Math.floor(this.rng() * all.length)];
    if (!text || r.saidT > 0) return;
    this.once(m, `muse:${text}`);
    this.hush = 9;
    this.say(m, text);
  }

  /** Learning that somebody is dead, however it happens. */
  private mourn(m: Mind, dead: string) {
    const b = m.bonds[dead];
    if (!m.dead.includes(dead)) m.dead.push(dead);
    delete m.bonds[dead];
    delete m.seen[dead];
    if (m.party === dead) m.party = null;
    const loss = b?.attachment ?? 0;
    m.mind = clamp(m.mind - 6 - loss * 0.6, 0, 100);
    return loss;
  }

  private discover(m: Mind, body: Body) {
    body.found.push(m.id);
    if (m.dead.includes(body.id)) return;
    const loss = this.mourn(m, body.id);
    this.note(m, `Found the body of ${this.name(body.id)}.${loss > 50 ? ' It broke their heart.' : ''}`, loss > 50 ? 8 : 6);
    const now = this.now();
    for (const [id, s] of Object.entries(m.seen)) {
      // Whoever was around is worth a second look.
      if (!m.bonds[id] || now - s.t > 120 || dist(s, body) > 700) continue;
      nudge(m.bonds[id], { guilt: now - s.t < 3 ? 16 : 10, trust: -5 });
      this.note(m, `${this.name(id)} was close to where ${this.name(body.id)} died.`, 4);
    }
    const r = this.run(m);
    const nosy = m.curiosity + (loss > 50 ? 35 : 0);
    if (r.foe || this.rng() * 100 >= nosy) {
      this.say(m, 'ignore');
      this.note(m, `Walked past ${this.name(body.id)}'s body without looking closer.`, 2);
      return;
    }
    this.say(m, 'body');
    r.detour = body.id;
    if (m.withPlayer === 'follows' && this.rng() * 100 < m.curiosity * 0.5) this.part(m, null);
  }

  /** Looking closely at a body gives away what killed them. */
  examine(m: Mind, body: Body) {
    if (!body.examined.includes(m.id)) body.examined.push(m.id);
    const name = this.name(body.id);
    if (this.state.key === body.id) {
      this.state.key = m.id;
      this.note(m, `Found the key to the tower on ${name}'s body.`, 8);
    }
    if (m.holder === body.id) m.holder = null;
    if (!body.weapon) {
      this.say(m, 'No person did this.');
      this.note(m, `Examined ${name}'s body. No person did this.`, 4);
      return;
    }
    const how = body.weapon === 'fists' ? 'beaten to death with bare hands' : `killed with a ${body.weapon}`;
    if (body.weapon !== 'fists') m.cases.push({ victim: body.id, weapon: body.weapon });
    this.say(m, `${name} was ${how}\u2026`);
    this.note(m, `Examined ${name}'s body: ${how}.`, 6);
  }

  // ---------- things that happen ----------

  private pair(a: string, b: string) { return [a, b].sort().join('|'); }

  /** Who hit first. A fight is forgotten after a while. */
  private aggressor(by: string, victim: string) {
    const k = this.pair(by, victim);
    const f = this.began.get(k);
    if (f && this.clock - f.t < 40) {
      f.t = this.clock;
      return f.by;
    }
    this.began.set(k, { by, t: this.clock });
    return by;
  }

  /** Whether somebody started a fight that is still going, with anyone but `not`. Hitting them is helping, then. */
  private provoked(id: string, not: string) {
    return [...this.began].some(([k, f]) => f.by === id && this.clock - f.t < 40 && k !== this.pair(id, not));
  }

  private witnesses(at: Vec, zone: string, not: string[]) {
    return this.state.minds.filter((m) => {
      if (not.includes(m.id) || this.zoneOf(m) !== zone) return false;
      if (zone === 'over') return dist(m, at) < SIGHT + 60 && this.sees(m, at);
      const f = this.host.fighter(m.id);
      return !!f && dist(f, at) < SIGHT + 60;
    });
  }

  /** One person hit another. */
  hurt(victim: string, by: string, melee: boolean, at: Vec, zone = 'over') {
    const player = this.host.player().id;
    const stain = (id: string, whose: string) => {
      const list = id === player ? this.state.stains : this.mind(id)?.stains;
      if (list && !list.includes(whose)) list.push(whose);
    };
    stain(victim, victim);
    if (melee && this.rng() < 0.55) stain(by, victim);
    const first = this.aggressor(by, victim);
    const v = this.mind(victim);
    if (v) this.run(v).strike = 0;
    const a = this.mind(by);
    if (a) this.run(a).strike = 0;
    if (v?.bonds[by] && first === by) {
      const b = v.bonds[by];
      nudge(b, { trust: -40, aggression: 35, attachment: -15 });
      b.relation = 'hostile';
      this.note(v, `${this.name(by)} attacked them.`, 7);
      if (v.withPlayer && by === player) this.part(v, null);
      if (v.party === by) v.party = null;
    }
    if (v) this.fight(v, by);
    for (const w of this.witnesses(at, zone, [by, victim])) {
      this.once(w, `blood:${by}:${this.host.day()}`); // no mystery where that came from
      const toA = w.bonds[first];
      const other = first === by ? victim : by;
      const toV = w.bonds[other];
      if (this.run(w).foe === other || this.provoked(other, first)) {
        if (this.once(w, `help:${first}:${other}:${this.host.day()}`)) {
          if (toA && this.run(w).foe === other) nudge(toA, { trust: 6 });
          this.note(w, `Saw ${this.name(first)} step in against ${this.name(other)}, who was in a fight already.`, 4);
        }
      } else if (this.once(w, `assault:${first}:${other}:${this.host.day()}`)) {
        if (toA) nudge(toA, { guilt: 18, trust: -12 });
        this.note(w, `Saw ${this.name(first)} attack ${this.name(other)}.`, 5);
      }
      // Friends help, unless both of them are friends.
      const side = (b: typeof toA) => (b ? { ally: 2, friendly: 1, neutral: 0, hostile: -1 }[b.relation] : 0);
      if (side(toV) > 0 && side(toV) > side(toA) && toA) {
        toA.relation = 'hostile';
        this.fight(w, first);
      } else if (side(toA) === 2 && side(toV) <= 0 && toV) this.fight(w, other);
    }
  }

  private fight(m: Mind, foe: string) {
    const r = this.run(m);
    if (r.flee > 0) return;
    if (r.foe !== foe && r.foe && r.foeT > 0) return;
    if (r.foe !== foe) r.deaf = null;
    r.foe = foe;
    r.foeT = 25;
  }

  /** Somebody died. `by` is whoever did it, or null for monsters and accidents. Some deaths leave nothing behind. */
  killed(victim: string, by: string | null, weapon: WeaponId | null, at: Vec, zone = 'over', trace = true) {
    const player = this.host.player().id;
    const first = by ? this.began.get(this.pair(by, victim))?.by ?? by : null;
    const fair = first !== by || (!!by && this.provoked(victim, by)); // the dead one had it coming
    const seen = this.witnesses(at, zone, [victim, by ?? '']);
    const v = this.mind(victim);
    this.state.minds = this.state.minds.filter((m) => m.id !== victim);
    this.runs.delete(victim);
    const body: Body = { id: victim, by, weapon: by ? weapon : null, x: Math.round(at.x), y: Math.round(at.y), zone, day: this.host.day(), at: Math.round(this.host.minutes()), found: [], examined: [] };
    if (trace) this.state.bodies.push(body);
    if (by === player && weapon && weapon !== 'fists') this.state.cases.push({ victim, weapon });
    const killer = by ? this.mind(by) : null;
    if (killer) {
      this.mourn(killer, victim);
      body.found.push(killer.id);
      this.note(killer, `Killed ${this.name(victim)}${weapon && weapon !== 'fists' ? ` with a ${weapon}` : ''}.`, 9);
      if (this.state.key === victim) {
        this.state.key = killer.id;
        this.note(killer, `Took the key to the tower from ${this.name(victim)}.`, 8);
      }
      if (killer.holder === victim) killer.holder = null;
      const r = this.run(killer);
      if (r.foe === victim) r.foe = null;
    }
    for (const w of seen) {
      const before = w.bonds[victim]?.relation;
      const loss = this.mourn(w, victim);
      body.found.push(w.id);
      const r = this.run(w);
      if (r.foe === victim) r.foe = null;
      if (!by) {
        this.note(w, `Saw ${this.name(victim)} die. No person did it.`, 6);
        continue;
      }
      // They saw who did it, so the weapon tells them nothing new about that person.
      this.once(w, `weapon:${by}:${victim}`);
      if (weapon && weapon !== 'fists' && !fair) w.cases.push({ victim, weapon });
      this.note(w, `Saw ${this.name(by)} kill ${this.name(victim)}${fair ? ', who had started it' : ''}.${loss > 50 ? ' They loved them.' : ''}`, 9);
      const b = w.bonds[by];
      if (!b) continue;
      if (before === 'hostile' || (fair && loss < 40)) {
        // Rid of somebody dangerous.
        nudge(b, { trust: before === 'hostile' ? 12 : 0, guilt: 6 });
        continue;
      }
      nudge(b, { guilt: 70, trust: -45, attachment: -10 });
      if (loss > 50) {
        b.relation = 'hostile';
        this.fight(w, by);
      }
      if (by === player && w.withPlayer) {
        this.part(w, 'out');
        if (b.relation === 'ally') b.relation = 'neutral';
      }
      if (w.party === by) w.party = null;
    }
    if (killer && v) {
      // Saving somebody from an attacker is not forgotten.
      for (const w of seen) if (w.bonds[killer.id] && first === victim) nudge(w.bonds[killer.id], { trust: 6 });
    }
  }

  /** Somebody dealt with an enemy that was after this contestant. */
  saved(id: string, by: string) {
    const m = this.mind(id);
    const b = m?.bonds[by];
    if (!m || !b || id === by) return;
    nudge(b, { trust: 9, attachment: 7, aggression: -8, guilt: -4 });
    if (b.relation === 'neutral' && b.guilt < 50) b.relation = 'friendly';
    if (this.once(m, `saved:${by}:${this.host.day()}`)) {
      this.note(m, `${this.name(by)} saved them from a monster.`, 5);
      this.say(m, 'Thanks. I owe you one.');
    }
  }

  // ---------- together ----------

  /** The player asks to travel together. */
  tag(id: string, how: 'follows' | 'leads') {
    const m = this.mind(id)!;
    const player = this.host.player().id;
    const b = m.bonds[player];
    const yes = willing(b);
    if (yes) {
      this.ally(m, player);
      m.withPlayer = how;
      m.party = null;
      this.note(m, how === 'follows' ? `Started following ${this.name(player)}.` : `Let ${this.name(player)} tag along.`, 5);
    } else if (b) this.note(m, `Turned ${this.name(player)} down when they asked to travel together.`, 2);
    return { yes, line: m.lines[how === 'follows' ? (yes ? 'join_yes' : 'join_no') : (yes ? 'lead_yes' : 'lead_no')] };
  }

  ally(m: Mind, other: string) {
    const b = m.bonds[other];
    if (!b) return;
    nudge(b, { attachment: 5, trust: 5 });
    b.relation = 'ally';
  }

  /** They stop travelling with the player. */
  part(m: Mind, line: LineId | null) {
    if (!m.withPlayer) return;
    m.withPlayer = null;
    this.run(m).saidT = 0;
    if (line) this.say(m, line);
    this.note(m, `Stopped travelling with ${this.name(this.host.player().id)}.`, 4);
    this.host.tell(`${this.name(m.id)} is no longer travelling with you`);
  }

  /** The alliance ends, without a fight. */
  breakOff(m: Mind) {
    const player = this.host.player().id;
    const b = m.bonds[player];
    this.part(m, null);
    if (!b) return;
    nudge(b, { trust: -20, attachment: -10 });
    if (b.relation !== 'hostile') b.relation = 'neutral';
    this.note(m, `${this.name(player)} ended their alliance.`, 5);
  }

  // ---------- in the middle of something ----------

  /** What is going on with somebody the player wants to talk to. `other` is the contestant they are fighting. */
  mood(m: Mind): { at: SceneId | 'busy' | 'start'; other: string | null } {
    const r = this.run(m);
    const after = this.state.minds.find((o) => o !== m && this.run(o).foe === m.id && this.zoneOf(o) === this.zoneOf(m) && dist(o, m) < 900);
    const other = r.foe && r.foe !== this.host.player().id ? r.foe : after?.id ?? null;
    if (other) {
      const f = this.began.get(this.pair(m.id, other));
      const by = f && this.clock - f.t < 40 ? f.by : r.foe === other ? m.id : other;
      return { at: by === m.id ? 'attacking' : 'attacked', other };
    }
    const [me, enemy] = [this.host.fighter(m.id), this.host.threat(m.id)];
    if (me && enemy && dist(me, enemy) < 350) return { at: 'busy', other: null };
    return { at: m.shaken ? 'first_creature' : 'start', other: null };
  }

  /** Too busy for a conversation. */
  brush(m: Mind) {
    this.run(m).saidT = 0;
    this.say(m, 'busy', 2);
  }

  /** The player asks them to stop attacking somebody. They get asked once per fight. */
  standDown(m: Mind, other: string): boolean {
    const r = this.run(m);
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b || r.deaf === other) return false;
    const likes = b.trust * 0.6 + b.attachment * 0.5 - b.guilt * 0.4 + { ally: 40, friendly: 15, neutral: 0, hostile: -60 }[b.relation];
    if (this.rng() * 60 > likes + 15 - (m.bonds[other]?.aggression ?? 0) * 0.25) {
      r.deaf = other;
      this.note(m, `${this.name(player)} asked them to leave ${this.name(other)} alone. They refused.`, 3);
      return false;
    }
    this.note(m, `${this.name(player)} talked them out of attacking ${this.name(other)}.`, 6);
    const o = this.mind(other);
    if (o) {
      this.settle(o, m.id);
      if (o.bonds[player]) nudge(o.bonds[player], { trust: 12, attachment: 10, guilt: -6 });
      this.note(o, `${this.name(player)} talked ${this.name(m.id)} out of attacking them.`, 6);
    }
    this.settle(m, other);
    // Whoever had come to help against them can stop as well.
    for (const x of this.state.minds) if (this.run(x).foe === m.id) this.settle(x, m.id);
    this.began.delete(this.pair(m.id, other));
    return true;
  }

  /** Lets go of a fight, and of the reasons for it. */
  private settle(m: Mind, other: string) {
    const r = this.run(m);
    const s = m.plan[m.step];
    if (r.foe === other) Object.assign(r, { foe: null, foeT: 0, dest: null, path: [], aim: null, search: null });
    Object.assign(r, { flee: 0, tired: 90, deaf: null });
    if (s?.do === 'hunt' && s.who === other) {
      m.step++;
      Object.assign(r, { spot: null, loot: null, count: 0, hold: 0 });
    }
    const b = m.bonds[other];
    if (!b) return;
    Object.assign(b, { aggression: Math.min(b.aggression, 40), guilt: Math.min(b.guilt, 70) });
    if (b.relation === 'hostile') b.relation = 'neutral';
  }

  /** The player takes their side in a fight. The other one won't like it. */
  side(m: Mind, other: string): boolean {
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b || b.relation === 'hostile' || b.guilt >= 60) return false;
    nudge(b, { trust: 15, attachment: 12 });
    this.ally(m, player);
    this.note(m, `${this.name(player)} took their side against ${this.name(other)}.`, 7);
    const o = this.mind(other);
    if (!o?.bonds[player]) return true;
    nudge(o.bonds[player], { trust: -40, aggression: 35, attachment: -15 });
    o.bonds[player].relation = 'hostile';
    if (o.withPlayer) this.part(o, 'goodbye');
    this.note(o, `${this.name(player)} sided with ${this.name(m.id)} against them.`, 6);
    return true;
  }

  // ---------- deciding ----------

  private choose(m: Mind, r: Run) {
    const p = this.host.player();
    if (!this.along(m) && this.host.dying(m)) {
      m.inside = null;
      r.foe = null;
      if (!r.spot || this.host.dying(r.spot)) r.spot = this.host.refuge(m);
      r.dest = r.spot;
      return;
    }
    if (m.withPlayer) {
      const b = m.bonds[p.id];
      if (!b || b.relation === 'hostile' || b.trust < 25) this.part(m, 'goodbye');
    }
    if (m.inside ? this.indoors(m, r) : this.combat(m, r)) return;
    if (r.flee > 0) return;
    if (r.detour) {
      const body = this.state.bodies.find((x) => x.id === r.detour);
      if (!body || this.inspect(m, r, body)) r.detour = null;
      return;
    }
    if (m.withPlayer === 'follows') {
      if (!this.along(m)) m.inside = null;
      const d = dist(p, m);
      r.dest = p.zone === 'over' && d > 110 ? { x: p.x, y: p.y } : null;
      return;
    }
    const lead = m.party ? this.mind(m.party) : null;
    if (m.party) {
      if (!lead || !m.bonds[m.party] || m.bonds[m.party].relation === 'hostile') m.party = null;
      else {
        m.inside = lead.inside && dist(m, lead) < 260 ? lead.inside : null;
        r.dest = dist(m, lead) > 100 ? { x: lead.x, y: lead.y } : null;
        return;
      }
    }
    const s = m.plan[m.step];
    if (!s) {
      m.plan.push({ do: this.host.minutes() > 1260 ? 'bunker' : 'explore', who: null, why: null, about: null, what: null, outcome: null, line: '', reply: '', talk: null, until: null, count: 1 });
      while (m.plan.length > 12) {
        m.plan.shift();
        m.step--;
      }
      return;
    }
    const over = s.until !== null && this.host.minutes() >= s.until;
    if (!over && !this.act(m, r, s)) return;
    m.step++;
    m.inside = null;
    Object.assign(r, { dest: null, spot: null, loot: null, count: 0, hold: 0 });
  }

  /** Behind a door only somebody in the same room can be fought. */
  private indoors(m: Mind, r: Run) {
    const p = this.host.player();
    const here = this.host.fighter(m.id) && r.foe && (r.foe === p.id ? p.alive && p.zone === m.inside : this.host.fighter(r.foe));
    if (!here) r.foe = null;
    r.dest = null;
    return !!here;
  }

  /** Fighting and running. True while it decides where they go. */
  private combat(m: Mind, r: Run) {
    const all = this.people().filter((o) => o.zone === 'over' && o.id !== m.id);
    r.foeT -= TICK;
    if (!r.foe && r.flee <= 0 && r.tired <= 0) {
      const near = all.filter((o) => m.bonds[o.id]?.relation === 'hostile' && dist(o, m) < 420 && this.sees(m, o)).sort((a, b) => dist(a, m) - dist(b, m))[0];
      if (near) {
        if (m.hp > 35 || m.bonds[near.id].aggression > 85) {
          this.fight(m, near.id);
          this.say(m, 'threat');
        } else this.escape(m, r, near);
      }
    }
    const foe = r.foe ? all.find((o) => o.id === r.foe) : null;
    if (!foe || dist(foe, m) > 900 || (r.foeT <= 0 && m.bonds[foe.id]?.relation !== 'hostile')) {
      r.foe = null;
      return r.flee > 0;
    }
    const watched = this.host.fighter(m.id) || this.host.fighter(foe.id);
    if (watched && m.hp < 30 && (m.bonds[foe.id]?.aggression ?? 50) < 90) {
      this.escape(m, r, foe);
      return true;
    }
    r.dest = { x: foe.x, y: foe.y };
    if (!watched && foe.id !== this.host.player().id && dist(foe, m) < 90) this.brawl(m, r, foe.id);
    return true;
  }

  private escape(m: Mind, r: Run, from: Vec) {
    r.foe = null;
    r.flee = 9;
    r.tired = 60;
    const a = angleTo(from, m);
    let best: Vec = this.over.arrive[this.over.hexes.locate(m.x, m.y).hex.index];
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 2, -2]) {
      const q = { x: m.x + Math.cos(a + turn) * 1200, y: m.y + Math.sin(a + turn) * 1200 };
      if (!this.over.hexes.at(q.x, q.y) || this.host.danger(q)) continue;
      best = q;
      break;
    }
    r.dest = best;
  }

  /** A fight nobody is there to watch. Most end with somebody running away. */
  private brawl(m: Mind, r: Run, id: string) {
    const foe = this.mind(id);
    if (!foe || foe.inside) return;
    const weapon = this.weapon(m);
    foe.hp -= FAR_POWER[weapon] * this.rng() * 1.6 * TICK * 2;
    this.hurt(id, m.id, !isGun(weapon) && weapon !== 'bow', foe);
    if (foe.hp > 0) {
      if (foe.hp < 35 && this.rng() < 0.05) {
        this.escape(foe, this.run(foe), m);
        Object.assign(r, { foe: null, tired: 90 });
      }
      return;
    }
    const at = { x: foe.x, y: foe.y };
    this.killed(id, m.id, weapon, at);
    this.host.died(id, at);
  }

  private inspect(m: Mind, r: Run, body: Body) {
    if (dist(m, body) > 55) {
      r.dest = { x: body.x, y: body.y };
      // Standing on a spot they can't get closer to counts too.
      return !r.search && r.aim === null && r.stuck > 6;
    }
    r.dest = null;
    r.hold += TICK;
    if (r.hold < 4) return false;
    r.hold = 0;
    this.examine(m, body);
    return true;
  }

  // ---------- plans ----------

  /** Works on one step of the plan. True when it is finished. */
  private act(m: Mind, r: Run, s: Step): boolean {
    if (s.do === 'gather') return this.gather(m, r, s);
    if (s.do === 'bunker') return this.bunker(m, r, s);
    if (s.do === 'progress') return this.progress(m, r);
    if (s.do === 'investigate') {
      const body = this.state.bodies.find((b) => b.id === s.who);
      return !body || body.zone !== 'over' || !m.dead.includes(body.id) || body.examined.includes(m.id) || this.inspect(m, r, body);
    }
    if (s.do === 'explore') return this.wander(m, r) && ++r.count >= (s.count ?? 2);
    // Hunting and approaching both start with finding them.
    if (!m.bonds[s.who!]) return true;
    if (s.do === 'approach' && m.bonds[s.who!].relation === 'hostile') return true;
    const at = this.find(m, s.who!);
    if (!at) {
      this.wander(m, r);
      return false;
    }
    r.dest = at;
    const d = dist(at, m);
    if (s.do === 'hunt') {
      if (d < 420 && r.tired <= 0) {
        m.bonds[s.who!].relation = 'hostile';
        m.bonds[s.who!].aggression = Math.max(80, m.bonds[s.who!].aggression);
        if (m.withPlayer && s.who === this.host.player().id) this.part(m, null);
      }
      return false;
    }
    if (d > 85) return false;
    r.dest = null;
    if (s.who === this.host.player().id) return this.host.approach(m.id, s);
    this.meet(m, this.mind(s.who!)!, s);
    return true;
  }

  /** Where somebody is, as far as this contestant can tell. Null when they have no idea. */
  private find(m: Mind, id: string): Vec | null {
    const o = this.people().find((x) => x.id === id);
    if (o && o.zone === 'over' && dist(o, m) < 1100) return { x: o.x, y: o.y };
    const last = m.seen[id];
    if (!last) return null;
    if (dist(last, m) > 150 && this.now() - last.t < 720) return { x: last.x, y: last.y };
    delete m.seen[id];
    return null;
  }

  /** Walks to somewhere new. True on arrival. */
  private wander(m: Mind, r: Run) {
    if (!r.spot || this.host.danger(r.spot)) {
      const { hexes } = this.over.hexes;
      const open = hexes.filter((q) => q.biome !== 'white' && (this.host.story().gate || !this.over.sealed.has(q.index)) && !this.host.dying(this.over.arrive[q.index]));
      if (!open.length) return true;
      const near = open.map((q) => this.over.arrive[q.index]).sort((a, b) => dist(a, m) - dist(b, m)).slice(0, 5);
      const at = near[Math.floor(this.rng() * near.length)];
      r.spot = { x: at.x + (this.rng() - 0.5) * 300, y: at.y + (this.rng() - 0.5) * 300 };
      if (!this.env.standable(r.spot.x, r.spot.y)) r.spot = { x: at.x, y: at.y };
    }
    r.dest = r.spot;
    if (dist(m, r.spot) > 130 && r.stuck < 5) return false;
    r.spot = null;
    r.stuck = 0;
    return true;
  }

  private gather(m: Mind, r: Run, s: Step): boolean {
    const armed = m.slots.some((x) => x.id !== 'fists');
    const what = s.what && s.what !== 'lowest' ? s.what : !armed ? 'weapon' : m.water < m.food - (m.foods ? 20 : 0) ? 'water' : 'food';
    const got = () => {
      Object.assign(r, { loot: null, spot: null, dest: null, stuck: 0 });
      return ++r.count >= (s.count ?? 1);
    };
    if (what === 'water') {
      if (!r.spot) {
        const shores = this.over.water.map((w) => {
          const a = Math.atan2(m.y - w.shallow.y, m.x - w.shallow.x);
          const k = blobRadius(w.shallow, a) - 30;
          return { x: w.shallow.x + Math.cos(a) * k, y: w.shallow.y + Math.sin(a) * k };
        }).filter((q) => !this.host.danger(q)).sort((a, b) => dist(a, m) - dist(b, m));
        if (!shores.length) return true;
        r.spot = shores[0];
      }
      r.dest = r.spot;
      const wet = this.env.depth(m.x, m.y) > 0;
      if (!wet && dist(m, r.spot) > 70) {
        if (r.stuck < 5) return false;
        if (dist(m, r.spot) > 200) return true; // no way down to it
      }
      m.water = 100;
      m.stains = [];
      return got();
    }
    const taken = this.host.taken();
    const wants = (l: Loot) => (what === 'weapon' ? this.better(m, l.item as WeaponId) : l.item in FOODS);
    const loot = this.over.loot.find((l) => l.id === r.loot && !taken.has(l.id))
      ?? this.over.loot.filter((l) => !taken.has(l.id) && !r.given.has(l.id) && wants(l) && !this.host.danger(l) && (this.host.story().gate || !this.sealed(l)))
        .sort((a, b) => dist(a, m) - dist(b, m))[0];
    if (!loot || dist(loot, m) > 9000) return true;
    r.loot = loot.id;
    r.dest = { x: loot.x, y: loot.y };
    if (dist(loot, m) > 50) {
      if (r.stuck > 5) {
        r.given.add(loot.id);
        Object.assign(r, { loot: null, stuck: 0 });
      }
      return false;
    }
    taken.add(loot.id);
    if (loot.item in FOODS) m.foods++;
    else this.arm(m, loot.item as WeaponId);
    return got();
  }

  private sealed(p: Vec) {
    const hex = this.over.hexes.at(p.x, p.y);
    return !hex || this.over.sealed.has(hex.index);
  }

  private better(m: Mind, w: WeaponId) {
    if (!ALL_WEAPONS.includes(w)) return false;
    return isGun(w) ? !m.slots[1] || m.slots[1].ammo <= 0 : RANK.indexOf(w) > RANK.indexOf(m.slots[0].id);
  }

  private arm(m: Mind, w: WeaponId) {
    const slot = { id: w, ammo: isGun(w) ? { pistol: 6, shotgun: 3, rifle: 3 }[w] : 0 };
    m.slots[isGun(w) ? 1 : 0] = slot;
  }

  private bunker(m: Mind, r: Run, s: Step) {
    if (m.inside) {
      r.count += TICK;
      return s.until === null && r.count > 180;
    }
    if (!r.spot) {
      const door = this.over.portals.filter((p) => {
        const [kind, id] = p.zone.split(':');
        const b = kind === 'in' ? this.over.buildings.get(id) : undefined;
        return b && SHELTERS.includes(b.kind) && !this.host.story().ruins.includes(id) && (this.host.story().gate || !this.sealed(p)) && !r.given.has(p.id);
      }).sort((a, b) => dist(a, m) - dist(b, m))[0];
      if (!door) return s.until === null;
      r.spot = { x: door.x, y: door.y };
      r.loot = door.id;
    }
    r.dest = r.spot;
    if (dist(m, r.spot) < 60) {
      r.dest = null;
      // With company they camp outside instead, so nobody gets locked out.
      if (!m.withPlayer) m.inside = this.over.portals.find((p) => p.id === r.loot)?.zone ?? null;
    } else if (r.stuck > 5) {
      if (r.loot) r.given.add(r.loot);
      Object.assign(r, { spot: null, stuck: 0 });
    }
    return false;
  }

  private progress(m: Mind, r: Run): boolean {
    const story = this.host.story();
    const go = (p: Vec, reach: number) => {
      r.dest = { x: p.x, y: p.y };
      if (r.stuck > 6) return null; // no way there
      return dist(m, p) < reach;
    };
    const wait = (secs: number) => {
      r.dest = null;
      r.hold += TICK;
      if (r.hold < secs) return false;
      r.hold = 0;
      return true;
    };
    if (!story.gate && this.over.switchAt && this.over.sealed.size) {
      const place = this.over.switchAt.zone.split(':');
      const door = this.over.portals.find((p) => p.zone.split(':')[0] === place[0] && p.zone.split(':')[1] === place[1]);
      if (!door) return true;
      const there = go(door, 70);
      if (there === null) return true;
      if (!there || !wait(45)) return false;
      this.note(m, 'Found the switch that drops the wall around downtown.', 6);
      this.host.openGate(m.id);
      return false;
    }
    if (this.state.key !== m.id) {
      if (story.keyAt?.zone !== 'over') return this.seekKey(m, r);
      const there = go(story.keyAt, 50);
      if (there === null) return true;
      if (!there) return false;
      story.keyAt = null;
      this.state.key = m.id;
      this.note(m, 'Picked up the key to the tower.', 7);
      return false;
    }
    const tower = this.over.portals.find((p) => this.over.buildings.get(p.zone.split(':')[1])?.kind === 'tower');
    if (!tower || this.state.tower) return true;
    const there = go(tower, 70);
    if (!there) return there === null;
    this.state.tower = true;
    this.note(m, 'Unlocked the tower.', 7);
    return true;
  }

  /** Who has the key right now, you included. */
  keeper() { return this.state.key ?? (this.host.story().hasKey ? this.host.player().id : null); }

  /** Searches the bodies they know of, then asks around. True when there is nothing left to try today. */
  private seekKey(m: Mind, r: Run): boolean {
    const day = this.host.day();
    const bodies = this.state.bodies.filter((b) => b.zone === 'over' && b.found.includes(m.id) && !b.examined.includes(m.id) && !r.given.has(b.id) && (!m.holder || m.holder === b.id));
    const body = bodies.sort((a, b) => dist(a, m) - dist(b, m))[0];
    if (body) {
      if (this.inspect(m, r, body)) {
        r.given.add(body.id);
        r.stuck = 0;
      }
      return false;
    }
    if (m.holder && !m.bonds[m.holder]) m.holder = null; // dead, and the body is out of reach
    const asked = (id: string) => m.noticed.includes(`key?:${id}:${day}`);
    const open = Object.keys(m.bonds).filter((id) => (!m.holder || id === m.holder) && m.bonds[id].relation !== 'hostile' && !asked(id));
    if (!open.length) return true;
    const next = open.map((id) => ({ id, at: this.find(m, id) })).filter((q): q is { id: string; at: Vec } => !!q.at).sort((a, b) => dist(a.at, m) - dist(b.at, m))[0];
    if (!next) return this.wander(m, r) && ++r.count >= 4;
    r.dest = next.at;
    if (dist(next.at, m) > 85) {
      if (r.stuck > 8) this.once(m, `key?:${next.id}:${day}`); // can't get to them
      return false;
    }
    r.dest = null;
    const ask: Step = { do: 'approach', who: next.id, why: null, about: 'key', what: null, outcome: null, line: '', reply: '', talk: null, until: null, count: null };
    if (next.id === this.host.player().id) {
      r.hold += TICK;
      if (!this.host.approach(m.id, ask) && r.hold < 20) return false; // you're busy
      r.hold = 0;
    } else this.meet(m, this.mind(next.id)!, ask);
    this.once(m, `key?:${next.id}:${day}`);
    return false;
  }

  /** The player asks about the key. They hand it over, admit it, lie, or tell what they know. */
  askKey(m: Mind): { line: string; gives: boolean } {
    const b = m.bonds[this.host.player().id];
    const trust = b?.trust ?? 0;
    if (this.state.key === m.id) {
      if (b?.relation === 'ally' && trust >= 65) {
        this.state.key = null;
        this.note(m, `Gave ${this.name(this.host.player().id)} the key to the tower.`, 7);
        return { line: 'I do. Here, you take it. I trust you with it more than I trust myself.', gives: true };
      }
      if (trust >= 50) return { line: 'I have it, yes. But I\'m not handing it to just anyone. Stick with me for a while, and we\'ll see.', gives: false };
      return { line: 'A key? N-no. Why would I have a key?', gives: false };
    }
    if (trust < 35 || !m.holder) return { line: trust < 35 ? 'If I knew, you\'d be the last person I\'d tell.' : 'I\'ve heard about it, but I don\'t know who has it. If they\'re dead, it must still be on them.', gives: false };
    return { line: m.dead.includes(m.holder) ? `${this.name(m.holder)} had it. I'd check the body.` : `${this.name(m.holder)} has it. I saw it on them.`, gives: false };
  }

  /** One contestant walks up to another. How it goes was decided this morning, unless things have changed since. */
  meet(m: Mind, o: Mind, s: Step) {
    const [mine, theirs] = [m.bonds[o.id], o.bonds[m.id]];
    if (!mine || !theirs) return;
    const likes = theirs.trust - theirs.guilt * 0.6 - theirs.aggression * 0.4 > 28;
    let how = s.outcome ?? (theirs.relation === 'hostile' ? 'refuse_fight' : likes ? 'accept' : 'refuse');
    if (theirs.relation === 'hostile') how = 'refuse_fight';
    const has = this.state.key === o.id;
    if (s.about === 'key') {
      // Nobody gives it away lightly, and somebody who hasn't got it can only say so.
      if (!s.outcome && how !== 'refuse_fight') how = (has ? theirs.trust > 62 && theirs.aggression < 40 : likes) ? 'accept' : 'refuse';
    }
    const told = has ? (how.startsWith('accept') ? 'Here. Open it for all of us.' : 'It\'s mine. Back off.') : how.startsWith('accept') && o.holder && o.holder !== m.id ? `${this.name(o.holder)} has it.` : 'I don\'t have it.';
    const ask = { key: 'I need the key to the tower. Do you have it?', murder: 'Someone was killed. What do you know?', item: 'Can you spare some food?', ally: 'Let\'s stick together.', pester: this.host.day() <= 2 ? 'Do you know where we are?' : 'Hey. Got a minute?' }[s.about ?? 'pester'];
    const yes = how.startsWith('accept');
    this.say(m, s.line || ask, 3);
    this.say(o, s.reply || (s.about === 'key' ? told : yes ? 'Alright.' : 'Leave me alone.'), 3);
    this.note(m, `Approached ${this.name(o.id)} (${s.about ?? 'pester'}). ${yes ? 'They agreed' : 'They refused'}.`, 4);
    this.note(o, `${this.name(m.id)} approached them (${s.about ?? 'pester'}). They ${yes ? 'agreed' : 'refused'}.`, 4);
    for (const b of [mine, theirs]) nudge(b, yes ? { trust: 8, attachment: 7 } : { trust: -6 });
    if (yes && s.about === 'ally') {
      this.ally(m, o.id);
      this.ally(o, m.id);
      if (!o.withPlayer) o.party = m.party === o.id ? null : m.id;
    }
    if (yes && s.about === 'item' && o.foods > 0) {
      o.foods--;
      m.foods++;
    }
    if (s.about === 'key') {
      if (has && yes) {
        this.state.key = m.id;
        m.holder = null;
        this.note(m, `${this.name(o.id)} gave them the key to the tower.`, 8);
        this.note(o, `Gave ${this.name(m.id)} the key to the tower.`, 6);
      } else if (has) {
        m.holder = o.id;
        nudge(mine, { aggression: 14 });
      } else if (m.holder === o.id) m.holder = null;
      else if (yes && o.holder && o.holder !== m.id) m.holder = o.holder;
    }
    if (s.about === 'murder') nudge(mine, { guilt: yes ? -10 : 14 });
    if (how.endsWith('fight')) {
      const starter = how === 'accept_fight' ? m : o; // a betrayal, or an answer
      const target = starter === m ? o : m;
      starter.bonds[target.id].relation = 'hostile';
      starter.bonds[target.id].aggression = Math.max(80, starter.bonds[target.id].aggression);
      m.party = m.party === o.id ? null : m.party;
      o.party = o.party === m.id ? null : o.party;
      this.fight(starter, target.id);
    }
  }

  // ---------- moving ----------

  /** Asks for a path when the destination has moved away from where the current one leads. */
  private route(m: Mind, r: Run) {
    if (dist(m, r.was) < 6 && r.dest && !r.search) r.stuck += TICK;
    else if (r.dest) r.stuck = Math.max(0, r.stuck - TICK * 2);
    r.was = { x: m.x, y: m.y };
    if (!r.dest || m.inside) {
      r.path = [];
      r.aim = null;
      return;
    }
    if (r.search) return;
    const slack = Math.max(60, dist(m, r.dest) * 0.15);
    const lost = r.stuck > 2 && r.stuck % 2 < TICK;
    if (r.aim && dist(r.aim, r.dest) < slack && !lost && (r.path.length || dist(m, r.dest) < 60)) return;
    r.aim = { ...r.dest };
    if (dist(m, r.dest) < 500 && !lost && this.straight(m, r.dest)) r.path = [{ ...r.dest }];
    else r.search = this.nav.search(m, r.dest);
  }

  /** A walk with nothing in the way: no walls, and no corner of the white, the wall of light or the edge of the map. */
  private straight(a: Vec, b: Vec) {
    if (!this.env.clear(a, b)) return false;
    const shut = (p: Vec) => {
      const hex = this.over.hexes.at(p.x, p.y);
      return !hex || hex.biome === 'white' ? null : this.env.walled && this.over.sealed.has(hex.index);
    };
    const n = Math.ceil(dist(a, b) / 40);
    const from = shut(a);
    for (let i = 1; i <= n; i++) if (shut({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }) !== from) return false;
    return from !== null;
  }

  private pace(m: Mind) {
    return WALK * [1, 0.75, 0.45][this.env.depth(m.x, m.y)];
  }

  private glide(m: Mind, r: Run) {
    let left = this.pace(m) * TICK;
    while (left > 0 && r.path.length) {
      const d = dist(m, r.path[0]);
      if (d <= left) {
        m.x = r.path[0].x;
        m.y = r.path[0].y;
        r.path.shift();
        left -= d;
        continue;
      }
      m.x += ((r.path[0].x - m.x) / d) * left;
      m.y += ((r.path[0].y - m.y) / d) * left;
      left = 0;
    }
  }

  /** What a contestant near the player does this step. `local` is the zone they are standing in, and `trail` the player's footprints. */
  intent(id: string, world: World, brain: Brain, dt: number, trail: Vec[]): Intent {
    const m = this.mind(id)!;
    const r = this.run(m);
    const f = brain.me;
    const enemy = this.host.threat(id);
    const foe = r.foe === this.host.player().id || (r.foe && r.flee <= 0) ? this.target(r.foe!, world) : null;
    const mark = foe && (!enemy || dist(foe, f) < dist(enemy, f) + 120) ? foe : enemy;
    if (mark && r.flee <= 0 && dist(mark, f) < 520 && world.sees(f, mark)) {
      r.strike = 0;
      brain.alert = true;
      brain.home = null;
      brain.hasToken = true;
      return brain.think(world, mark, [], dt);
    }
    const out = idleIntent(f.facing);
    let to: Vec | null = null;
    if (m.withPlayer === 'follows' && !r.foe && !r.detour) {
      const p = this.host.player();
      if (dist(p, f) > 100) {
        to = world.env?.clear(f, p) ? p : null;
        for (let i = trail.length - 1; !to && i >= 0; i--) if (dist(trail[i], f) > 30 && world.env?.clear(f, trail[i])) to = trail[i];
        to ??= r.path[0] ?? p;
      }
    } else {
      while (r.path.length && dist(f, r.path[0]) < (r.path.length > 1 ? 34 : 18)) r.path.shift();
      if (r.path.length > 1 && r.stuck < 1 && this.rng() < 0.05 && world.env?.clear(f, r.path[1])) r.path.shift();
      to = r.path[0] ?? null;
    }
    if (!to) return out;
    out.aim = angleTo(f, to);
    const ahead = { x: f.x + Math.cos(out.aim) * 50, y: f.y + Math.sin(out.aim) * 50 };
    if (!m.inside && this.host.danger(ahead) && !this.host.danger(f)) {
      r.aim = null; // ask for another way
      return out;
    }
    // A little sideways when something is in the way.
    const slip = r.stuck > 0.6 ? Math.sin(this.clock * 3 + f.id) * 1.2 : 0;
    const hurry = r.flee > 0 || r.foe || m.withPlayer === 'follows' ? 1 : 0.8;
    out.mx = Math.cos(out.aim + slip) * hurry;
    out.my = Math.sin(out.aim + slip) * hurry;
    return out;
  }

  private target(id: string, world: World): Fighter | null {
    const p = this.host.player();
    if (id !== p.id) return this.host.fighter(id);
    return p.alive && !p.hidden ? world.fighters.find((f) => f.team === 0 && f.state !== 'dead') ?? null : null;
  }

  /** Whether a hit from `a` should pass harmlessly by `b`. Contestants never hit somebody they aren't fighting. */
  spares(a: string, b: string) {
    const player = this.host.player().id;
    const m = this.mind(a);
    if (m) return this.run(m).foe !== b;
    // You can't hurt your allies, unless they have turned on you.
    const friend = this.mind(b);
    return a === player && !!friend && (!!friend.withPlayer || friend.bonds[player]?.relation === 'ally') && this.run(friend).foe !== player;
  }

  /** What they are up to, for the pause screen and for tests. */
  doing(m: Mind) {
    const r = this.run(m);
    return r.flee > 0 ? 'running away' : r.foe ? `fighting ${this.name(r.foe)}` : r.detour ? 'looking at a body' : m.withPlayer ? 'with you' : m.party ? `following ${this.name(m.party)}` : m.plan[m.step]?.do ?? 'nothing';
  }

  /** Just talking helps a little, the first time each day. */
  chat(m: Mind) {
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b || !this.once(m, `chat:${this.host.day()}`)) return;
    nudge(b, { attachment: 4, trust: 2 });
    this.note(m, `Talked with ${this.name(player)}.`, 2);
  }

  /** Words turned into a fight. */
  provoke(m: Mind, by: string) {
    const b = m.bonds[by];
    if (!b) return;
    b.relation = 'hostile';
    this.part(m, null);
    this.note(m, `A talk with ${this.name(by)} turned into a fight.`, 6);
    this.run(m).foe = null;
    this.fight(m, by);
    this.say(m, 'threat');
  }

  /** New plans arrived, so whatever they were walking to doesn't matter anymore. */
  replanned() { this.runs.clear(); }

  /** What talking costs and earns. Each answer only counts once a day. */
  answer(m: Mind, node: string, i: number, talk: Talk) {
    const o = talk[node].options[i];
    const b = m.bonds[this.host.player().id];
    if (!b || !this.once(m, `say:${this.host.day()}:${node}:${o.say}`)) return;
    nudge(b, o.effect);
  }
}
