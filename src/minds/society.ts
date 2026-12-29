// Runs the contestants' day. Everyone follows their plan and reacts to what they see, wherever they are on the map.
// Near the player they are real fighters, moved by `intent`. Far away they glide along their path, and fights are dice.
import type { Character, Config, Story } from '../data/types.ts';
import { angleTo, clamp, dist } from '../sim/geometry.ts';
import type { Vec } from '../sim/geometry.ts';
import { FOODS } from '../sim/survival.ts';
import { ALL_WEAPONS, isGun } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import { idleIntent } from '../sim/world.ts';
import { BIOMES } from '../world/biomes.ts';
import type { Fighter, Intent, Slot, World } from '../sim/world.ts';
import type { Brain } from '../sim/ai.ts';
import type { ZoneEnv } from '../world/env.ts';
import { Nav } from '../world/nav.ts';
import type { Search } from '../world/nav.ts';
import type { Overworld } from '../world/overworld.ts';
import { blobRadius } from '../world/zone.ts';
import type { Loot } from '../world/zone.ts';
import { instinct, natureOf, step } from './instinct.ts';
import { a as an, fill, musings, sceneOf } from './scenes.ts';
import { isAt, placesOf, plotsFor } from './events.ts';
import { builtInNotes, diary, noteSpot, spotNear } from './notes.ts';
import { chatter } from './chatter.ts';
import { Rng } from '../world/rng.ts';
import type { SceneId } from './scenes.ts';
import { ENOUGH, LINES, MORAL_GAIN, bandOf, missing, nudge, toll, remember, sleepOn, stranger, willing } from './mind.ts';
import { grievances } from './camp.ts';
import type { Body, Bond, Choice, Claim, Entry, GameEvent, Idea, LineId, Mind, Omen, Result, Review, SocietyState, Step, Talk, Wish } from './mind.ts';

export const TICK = 0.25; // seconds between decisions
export const WALK = 215;
const SIGHT = 460;
const FAR_POWER: Record<WeaponId, number> = { fists: 3, dagger: 5, sword: 7, spear: 6, bow: 6, pistol: 9, shotgun: 9, rifle: 11 };
const RANK: WeaponId[] = ['fists', 'dagger', 'spear', 'sword', 'bow', 'pistol', 'shotgun', 'rifle'];
const NEEDS = 2; // how much faster than once every half hour they get hungry and thirsty
const SUMMON_DAY = 5; // before this, whoever climbs the tower gets away unnoticed
const SOLO_UNTIL = 840; // 14:00. Whoever left at the campfire wants at least the morning to themselves
const GONE = 4200; // this far past the edge of the map there is no way back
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
  /** Leaves somebody's weapons on the ground. */
  drop: (slots: Slot[], at: Vec & { zone: string }) => void;
  /** Everyone near the player that a creature is after, the player included. */
  prey: () => string[];
  /** Somebody steps in while you attack `other`. False when it isn't the moment. */
  stepIn: (id: string, other: string) => boolean;
  /** An enemy that is after them, or after somebody they stand with. Works for the player too. */
  threat: (id: string) => Fighter | null;
  /** A creature they can see, by name. */
  creature: (m: Mind) => string | null;
  shout: (id: string, text: string) => void;
  tell: (text: string) => void;
  died: (id: string, at: Vec) => void;
  /** They walked up to the player to talk. False when the player is busy. */
  approach: (id: string, step: Step) => boolean;
  openGate: (id: string) => void;
  /** Takes the player through a door behind the contestant they tag along with. Null leads outside. False when they can't come. */
  lead: (id: string, zone: string | null) => boolean;
  /** What lies around in a building or tunnel. */
  stock: (zone: string) => Loot[];
  /** They set off whatever is at the top of the tower. */
  summon: (id: string) => void;
  /** They ran off the map and won't be seen again. */
  lost: (id: string) => void;
}

/** What the player can ask about a death. */
export type Question = 'where' | 'who' | 'weapon' | 'accused';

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
  met: boolean; // came close to whoever this step is about
  detour: string | null;
  was: Vec;
  stuck: number;
  mark: Vec & { t: number; to: Vec | null }; // where they last got anywhere, how long ago, and where they wanted to go
  saidT: number;
  strike: number; // since they last fought
  deaf: string | null; // the fight they won't be talked out of
  sly: boolean; // attacking somebody a creature is after, without the creature minding
  before: { id: string; bond: Bond } | null; // how they felt about who they are fighting, before the fight
  hits: number; // taken from the player in this fight
  peace: { by: string; other: string; stage: number; t: number; talk: Talk; pick: Choice | null } | null; // a fight they are trying to stop
  wait: { a: string; b: string; t: number } | null; // a fight they are waiting to see the end of
  help: { id: string; t: number } | null; // somebody they are saving from a creature
  stalk: { id: string; t: number; on: number } | null; // somebody they want to attack, but not here. t is how long they have waited, on when they last did
  bold: string | null; // who they have waited for long enough, and will attack anyway
  covering: number; // seconds until they may say again that they are helping you
  listen: number; // seconds they hold still, because somebody is talking to them
  chat: string | null; // who they are talking to, out loud
  need: { what: 'food' | 'water' | 'warmth' | 'rest'; t: number; count: number; hold: number } | null; // something that can't wait for the plan
  regroup: boolean; // walking back to the player, after a fight pulled them away
  room: { to: Vec | null; t: number }; // walking around indoors
}
const freshRun = (m: Vec): Run => ({
  dest: null, path: [], aim: null, search: null, foe: null, foeT: 0, flee: 0, tired: 0, hold: 0, spot: null, loot: null, given: new Set(), count: 0, met: false,
  detour: null, was: { x: m.x, y: m.y }, stuck: 0, mark: { x: m.x, y: m.y, t: 0, to: null }, saidT: 0, strike: 99, deaf: null,
  sly: false, before: null, hits: 0, peace: null, wait: null, help: null, stalk: null, bold: null, covering: 0, listen: 0, chat: null, need: null, regroup: false, room: { to: null, t: 1 },
});

export function freshSociety(config: Config, player: string, at: (id: string) => Vec, fallen: string[], key: string | null, seed: number, day = 1): SocietyState {
  const alive = config.contestants.filter((c) => !fallen.includes(c.id));
  const minds = alive.filter((c) => c.id !== player).map((c): Mind => {
    const { x, y } = at(c.id);
    const m: Mind = {
      id: c.id, x, y, inside: null, hp: 100, food: 100, water: 100, mind: 100, foods: 0, slots: [{ id: 'fists', ammo: 0 }], independence: null, review: [], curiosity: 50, asked: false, iq: 100, rated: false, set: false, scenes: {}, spent: [], after: null, hero: 40, breaks: 'run', mad: null,
      bonds: Object.fromEntries(alive.filter((o) => o.id !== c.id).map((o) => [o.id, stranger()])), dead: [...fallen], temp: 0, moral: 60, dusk: 60, gained: 0, taste: [], answers: {},
      cases: [], seen: {}, noticed: [], stains: [], plan: [], step: 0, talk: {}, lines: { ...LINES }, musings: [], met: [], shaken: null, today: [], past: [], withPlayer: null, party: null, planned: 0, holder: null,
    };
    instinct(m, c, seed, day, player, []);
    return m;
  });
  return { minds, bodies: [], stains: [], cases: [], key: key && !fallen.includes(key) ? key : null, tower: false, ask: true, events: [], eventsDay: 0, told: [], alive: null, notes: [], lore: false, log: [], known: [], omens: [], ideas: [], agreed: null, last: { agreed: null, ideas: [] }, efforts: [], heard: [], camp: null };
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
  /** How far the game is behind: 1 when people die about as fast as they should. */
  private heat() {
    const start = Math.max(1, this.config.contestants.length - 4) / 7;
    return clamp(toll(this.state.minds.length + (this.host.player().alive ? 1 : 0), this.host.day()) / start, 0.3, 4);
  }
  private prey: string[] = [];
  /** Stands in for the player once their mind is gone, so the same rules steer them. */
  self: Mind | null = null;
  /** Contestants who are talking to each other where the player can hear it. */
  private chats: { a: string; b: string; lines: { who: string; text: string }[]; i: number; t: number; done: () => void }[] = [];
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
  /** How somebody has lost their mind, the player included. */
  private madness(id: string) { return this.self?.id === id ? this.self.mad : this.mind(id)?.mad; }
  who(id: string): Character { return this.config.contestants.find((c) => c.id === id)!; }
  name(id: string) { return this.who(id)?.name ?? 'somebody'; }
  /** Whoever wrote a note, if the player may know. */
  author(by: string) { return this.who(by)?.name ?? by; }
  run(m: Mind): Run {
    let r = this.runs.get(m.id);
    if (!r) this.runs.set(m.id, r = freshRun(m));
    return r;
  }
  private now() { return this.host.day() * 1440 + this.host.minutes(); }
  private note(m: Mind, text: string, weight: number) { remember(m, this.host.day(), this.host.minutes(), text, weight); }
  /** Writes down what really happened, for the end of the game. `at` is where, to know whether the player saw it. */
  record(kind: Entry['kind'], text: string, who: string[], at?: Vec & { zone?: string }, ever = false) {
    const { log } = this.state;
    const day = this.host.day();
    if (log.some((e) => e.text === text && (ever || e.day === day))) return;
    const p = this.host.player();
    const seen = who.includes(p.id) || (!!at && (at.zone ?? 'over') === p.zone && dist(at, p) < 700);
    log.push({ day, at: Math.round(this.host.minutes()), kind, text, who, seen });
    if (log.length > 500) log.splice(Math.max(0, log.findIndex((e) => e.kind === 'plot' || e.kind === 'fight' || e.kind === 'bond')), 1);
  }
  /** Games from before there was a log still have their bodies. */
  catchUp() {
    // Older saves let them carry a weapon and a gun at once.
    for (const m of this.state.minds) {
      const armed = m.slots.filter((x) => x.id !== 'fists');
      if (armed.length > 1) m.slots.splice(0, m.slots.length, ...(isGun(armed[1].id) && armed[1].ammo > 0 ? [{ id: 'fists' as const, ammo: 0 }, armed[1]] : [armed[0]]));
    }
    for (const m of this.state.minds) m.independence ??= natureOf(this.who(m.id), 0).independence;
    const { log, bodies } = this.state;
    if (log.length) return;
    for (const b of bodies) {
      log.push({ day: b.day, at: b.at, kind: b.by ? 'kill' : 'death', who: b.by ? [b.by, b.id] : [b.id], seen: b.by === this.host.player().id,
        text: b.by ? `${this.name(b.by)} killed ${this.name(b.id)}${b.weapon && b.weapon !== 'fists' ? ` with a ${b.weapon}` : ''}.` : b.own ? `${this.name(b.id)} took their own life.` : `${this.name(b.id)} died. No person did it.` });
    }
  }
  private spotOf(m: Mind) { return { x: m.x, y: m.y, zone: this.zoneOf(m) }; }

  /** Some are sure about the wrong person, and nobody tells them. */
  private misjudge() {
    for (const m of this.state.minds) {
      if (m.mad) continue;
      for (const [id, b] of Object.entries(m.bonds)) {
        if (b.guilt < 60 || this.madness(id) || this.state.log.some((e) => e.kind === 'kill' && e.who[0] === id)) continue;
        this.record('blame', `${this.name(m.id)} became sure that ${this.name(id)} was a killer. ${this.name(id)} hadn't killed anybody.`, [m.id, id].filter((x) => x !== this.host.player().id), undefined, true);
      }
    }
  }

  /** What they say at a moment like this: Claude's version if there is one. */
  scene(m: Mind, id: SceneId, why?: Bond): Talk {
    return m.scenes[id] ? m.scenes : m.talk[id] ? m.talk : sceneOf(id, this.nerve(m), why);
  }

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
    if (m.mad || r.saidT > 0) return;
    r.saidT = every;
    this.host.shout(m.id, line in LINES ? m.lines[line as LineId] : line);
  }

  // ---------- the day ----------

  /** Morning. Memories settle, bars drift, and everyone gets a plan from the built-in rules until Claude's arrives. */
  dawn(seed: number) {
    const day = this.host.day();
    const player = this.host.player().id;
    for (const m of this.state.minds) m.review = this.reviewOf(m);
    this.runs.clear();
    this.began.clear();
    const group = this.band(); // they are about to sit down at a fire together, so nobody wanders off before that
    this.settleIdeas();
    this.state.alive = this.state.minds.length + (this.host.player().alive ? 1 : 0);
    for (const m of this.state.minds) {
      sleepOn(m);
      if (m.withPlayer !== 'follows' && !m.inside?.startsWith('depths')) m.inside = null;
      m.answers = {};
      m.temp = 0;
      m.shaken = m.after = null;
      m.spent = [];
      m.hp = 100;
      if (m.mad) { // sleep doesn't help anymore
        Object.assign(m, { plan: [], step: 0, party: null, inside: null });
        continue;
      }
      // A night on your own makes you used to it. A mind that is giving out wants somebody around.
      this.loosen(m, (group.includes(m) || m.party ? -1 : 2) - (m.mind < 35 ? 4 : 0));
      m.mind = Math.min(100, m.mind + 26);
      const lead = m.party && this.mind(m.party);
      if (!lead || (group.includes(m) ? m.bonds[lead.id]?.relation === 'hostile' : m.bonds[lead.id]?.relation !== 'ally')) m.party = null;
      instinct(m, this.who(m.id), seed, day, player, this.state.bodies, this.state.alive, this.heat());
      if (m.inside?.startsWith('depths') || this.state.omens.some((o) => o.what === 'grate')) m.plan.unshift(step('descend'));
      // With nothing left to hold them back, some turn on the people sleeping next to them. They smile at the fire first.
      if (m.moral < 18 && m.withPlayer && (m.bonds[player]?.attachment ?? 0) < 70 && this.rng() < 0.25) {
        m.plan.unshift(step('hunt', { who: player, why: 'game', until: 1200 }));
      }
      // Nobody follows somebody else forever, least of all with blood on their mind.
      if (m.party && !group.includes(m) && (m.plan.some((s) => s.do === 'hunt') || this.rng() < 0.4)) m.party = null;
    }
    this.plot(seed);
    if (!this.state.ask && day > 1) {
      const rng = new Rng(seed, `diary:${day}`);
      const written = rng.shuffle(this.state.minds.filter((m) => !m.mad)).map((m) => diary(m, day, (id) => this.name(id), rng)).filter((n) => !!n).slice(0, 2);
      this.state.notes.push(...written);
      this.settleNotes(seed);
    }
  }

  /** Today's scenes. Claude's replace these when they arrive. */
  plot(seed: number) {
    const day = this.host.day();
    this.state.events = plotsFor(new Rng(seed, `events:${day}`), this.state.minds.filter((m) => !m.mad), (id) => this.name(id), this.host.player().id, placesOf(this.over, this.host.story().gate), day, this.band().map((m) => m.id));
  }

  /** Finds a place for every note that doesn't have one yet. The same note always ends up in the same spot. */
  settleNotes(seed: number) {
    const { state, over, env } = this;
    if (!state.notes.length && !state.lore) state.notes = builtInNotes(new Rng(seed, 'notes'));
    const places = placesOf(over, false);
    for (const n of state.notes) {
      if (n.x !== null) continue;
      const rng = new Rng(seed, `note:${n.title}`);
      const taken = state.notes.filter((o) => o.x !== null).map((o) => ({ x: o.x!, y: o.y! }));
      const near = n.from && spotNear(rng, over, env, n.from, taken);
      if (near) {
        Object.assign(n, near);
        continue;
      }
      for (const place of [n.place, ...rng.shuffle([...places])]) {
        const at = place && places.includes(place) && noteSpot(rng, over, env, place, taken);
        if (!at) continue;
        Object.assign(n, at);
        break;
      }
    }
    state.notes = state.notes.filter((n) => n.x !== null);
  }

  /** Decisions for everyone. Call it every TICK seconds. */
  tick() {
    this.clock += TICK;
    this.prey = this.host.prey();
    this.hush -= TICK;
    this.converse();
    if (Math.floor(this.clock / 5) !== Math.floor((this.clock - TICK) / 5)) this.misjudge();
    if (this.self) {
      const p = this.host.player();
      Object.assign(this.self, { x: p.x, y: p.y });
      this.unhinged(this.self, this.run(this.self));
      this.route(this.self, this.run(this.self));
    }
    for (const m of [...this.state.minds]) {
      if (!this.state.minds.includes(m)) continue; // killed earlier in this same tick
      const r = this.run(m);
      const f = this.host.fighter(m.id);
      if (f) this.sync(m, f);
      this.live(m, r, f);
      if (m.mad) {
        this.unhinged(m, r);
        if (!this.state.minds.includes(m)) continue;
        this.route(m, r);
        if (!f && !m.inside) this.glide(m, r);
        continue;
      }
      if (!m.inside) this.look(m);
      if (f && !m.inside) this.spot(m, r);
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
    m.food = clamp(m.food - TICK * 0.05 * NEEDS, 0, 100);
    m.water = clamp(m.water - TICK * 0.07 * NEEDS, 0, 100);
    if (m.food < 50 && m.foods > 0) {
      m.foods--;
      m.food = Math.min(100, m.food + FOODS.bread);
    }
    r.saidT -= TICK;
    r.tired -= TICK;
    r.flee -= TICK;
    r.strike += TICK;
    r.listen -= TICK;
    r.covering -= TICK;
    if (!m.mad) {
      // This place wears everybody down, and faster every day.
      this.strain(m, TICK * 0.006 * this.host.day());
      if (m.mind <= 0) this.breakDown(m);
    }
    const biome = m.inside ? null : this.over.hexes.at(m.x, m.y)?.biome;
    const wet = !m.inside && (f ? f.depth > 0 : this.env.depth(m.x, m.y) > 0);
    if (biome === 'desert' && !wet) m.temp = Math.min(100, m.temp + TICK * 0.9);
    else if (biome === 'tundra') m.temp = Math.max(-100, m.temp - TICK * 0.8);
    else m.temp = m.temp > 0 ? Math.max(0, m.temp - TICK * (wet ? 12 : 3)) : Math.min(0, m.temp + TICK * 3);
    if (!m.mad && (m.food <= 0 || m.water <= 0 || Math.abs(m.temp) >= 95)) {
      // It wears them down to where anything can finish them.
      const left = Math.max(12, m.hp - TICK * 0.7);
      if (left < m.hp) {
        m.hp = left;
        if (f) f.hp = Math.min(f.hp, left);
      }
    } else if (r.strike > 8) {
      m.hp = Math.min(100, m.hp + TICK * 0.5);
      if (f) f.hp = Math.max(f.hp, m.hp);
    }
    if (m.stains.length && !m.inside && (f ? f.depth > 0 : this.env.depth(m.x, m.y) > 0)) m.stains = [];
    // Being taken somewhere nobody would hear them makes anyone nervous.
    const b = m.bonds[this.host.player().id];
    if (b && b.trust > 30 && this.along(m) && this.host.player().zone !== 'void') nudge(b, { trust: -TICK * 0.1 });
  }

  /** Moves somebody's morals. Good examples only give a little back each day. */
  sway(m: Mind, by: number) {
    if (by > 0) {
      by = Math.min(by, MORAL_GAIN - m.gained);
      m.gained += Math.max(0, by);
    }
    m.moral = clamp(m.moral + by, 0, 100);
  }

  // ---------- losing it ----------

  /** Takes a toll on somebody's mind. The nervous feel it more. */
  strain(m: Mind, amount: number) {
    m.mind = clamp(m.mind - amount * 0.92 * (1.4 - this.nerve(m) * 0.008), 0, 100);
  }

  /** Their mind gives out. What that looks like was decided by who they are, and there is no way back from it. */
  breakDown(m: Mind) {
    const player = this.host.player().id;
    const r = this.run(m);
    const f = this.host.fighter(m.id);
    const near = !!f && this.zoneOf(m) === this.host.player().zone;
    this.part(m, null);
    if (near) this.host.tell(`Something in ${this.name(m.id)} has given way`);
    this.record('breakdown', `${this.name(m.id)}'s mind gave out. ${{ rampage: 'They turned on everyone.', run: 'They ran for the edge of the map.', end: 'They walked off alone.' }[m.breaks]}`, [m.id], this.spotOf(m));
    // Only a rampage in the same room as you stays there.
    if (m.breaks !== 'rampage' || !m.inside || this.host.player().zone !== m.inside) m.inside = null;
    Object.assign(m, { mad: m.breaks, mind: 0, party: null, plan: [], step: 0, shaken: null });
    Object.assign(r, { ...freshRun(m), before: null });
    if (m.mad === 'rampage') for (const b of Object.values(m.bonds)) Object.assign(b, { relation: 'hostile', trust: 0, aggression: 100 });
    if (f && m.mad === 'run') f.unbound = true;
    for (const o of this.state.minds) {
      const q = this.run(o);
      if (o.party === m.id) o.party = null;
      if (m.mad !== 'rampage' && q.foe === m.id && o.bonds[m.id]?.relation !== 'hostile') q.foe = null;
      if (q.help?.id === m.id) q.help = null;
    }
    this.began.delete(this.pair(m.id, player));
  }

  /** The player loses control. Friends let go of them, and from here on `intent` moves them. */
  possess(how: 'rampage' | 'run') {
    const { id, x, y } = this.host.player();
    for (const m of this.state.minds) {
      this.part(m, null);
      const r = this.run(m);
      if (how === 'run' && r.foe === id && m.bonds[id]?.relation !== 'hostile') r.foe = null;
    }
    this.self = freshSociety(this.config, '', () => ({ x, y }), [], null, 0).minds.find((m) => m.id === id)!;
    Object.assign(this.self, { mind: 0, breaks: how, mad: how });
    this.runs.delete(id);
  }

  private unhinged(m: Mind, r: Run) {
    if (m.mad === 'rampage') this.rampage(m, r);
    else if (m.mad === 'run') this.bolt(m, r);
    else this.withdraw(m, r);
  }

  /** Goes for whoever is closest, friend or not, and wanders until there is somebody. */
  private rampage(m: Mind, r: Run) {
    const p = this.host.player();
    if (m.inside) {
      if (p.alive && p.zone === m.inside) {
        r.foe = p.id;
        return;
      }
      m.inside = null;
    }
    // The player always finds somebody, or there would be nothing to see.
    const near = this.people().filter((o) => o.id !== m.id && o.zone === 'over' && (m === this.self || (dist(o, m) < (o.id === r.foe ? 800 : SIGHT) && (o.id === r.foe || this.sees(m, o)))))
      .sort((a, b) => dist(a, m) - dist(b, m))[0];
    r.foe = near?.id ?? null;
    if (!near) {
      this.wander(m, r);
      return;
    }
    r.foeT = 25;
    r.dest = { x: near.x, y: near.y };
    r.spot = null;
    if (m !== this.self && !this.host.fighter(m.id) && !this.host.fighter(near.id) && near.id !== p.id && dist(near, m) < 90) this.brawl(m, r, near.id);
  }

  /** Runs for the closest edge of the map and keeps going. */
  private bolt(m: Mind, r: Run) {
    const { middle, hexes } = this.over;
    const { out } = hexes.locate(m.x, m.y);
    if (out > GONE) return this.host.lost(m.id);
    // The edge has dents, so it only goes straight out from a spot with nothing but emptiness behind it.
    if (r.count || out > 200 || (r.spot && dist(m, r.spot) < 120)) {
      r.stuck = r.count && dist(m, r.was) < 6 ? r.stuck + TICK : 0;
      r.was = { x: m.x, y: m.y };
      if (r.stuck < 3) {
        const a = angleTo(middle, m);
        if (!r.count) Object.assign(r, { count: 1, dest: null, search: null, aim: null, path: [{ x: m.x + Math.cos(a) * 9000, y: m.y + Math.sin(a) * 9000 }] });
        return;
      }
      Object.assign(r, { count: 0, stuck: 6 }); // something is in the way after all
    }
    if (!r.spot || r.stuck > 5) {
      const edges: Vec[] = [];
      for (let i = 0; i < 72; i++) {
        const b = (i / 72) * Math.PI * 2;
        for (let d = this.over.reach; d > 0; d -= 90) {
          const q = { x: middle.x + Math.cos(b) * d, y: middle.y + Math.sin(b) * d };
          const { hex, out: past } = hexes.locate(q.x, q.y);
          if (past > -160) continue;
          if (hex.biome !== 'white' && !this.over.sealed.has(hex.index) && this.env.standable(q.x, q.y) && !this.host.danger(q)) edges.push(q);
          break;
        }
      }
      edges.sort((p, q) => dist(p, m) - dist(q, m));
      r.spot = edges[r.stuck > 5 ? Math.floor(this.rng() * Math.min(8, edges.length)) : 0] ?? null;
      r.stuck = 0;
    }
    r.dest = r.spot;
  }

  /** Wants to be left alone. It only ever happens out of everybody's sight. */
  private withdraw(m: Mind, r: Run) {
    const f = this.host.fighter(m.id);
    const p = this.host.player();
    const near = this.people().filter((o) => o.id !== m.id && o.zone === 'over' && dist(o, m) < SIGHT + 60).sort((a, b) => dist(a, m) - dist(b, m))[0];
    r.hold += TICK;
    if (!f && (!near || r.hold > 60)) {
      const at = { x: m.x, y: m.y };
      this.killed(m.id, null, this.weapon(m), at, 'over', true, true);
      this.host.died(m.id, at);
      return;
    }
    if (r.flee <= 0 || !r.dest || dist(r.dest, m) < 80) this.escape(m, r, f ? p : near ?? p);
  }

  /** Somebody sees a person who attacks everyone. Nobody takes that side, whatever they were to each other. */
  private against(w: Mind, mad: string, other: string | null) {
    const b = w.bonds[mad];
    if (!b || !this.once(w, `mad:${mad}`)) return;
    if (b.relation === 'ally' || b.relation === 'friendly') b.relation = 'neutral';
    if (w.party === mad) w.party = null;
    b.trust = Math.min(b.trust, 5);
    this.strain(w, 6 + b.attachment * 0.15);
    this.note(w, `Saw that ${this.name(mad)} has lost their mind and attacks everyone.`, 8);
    const r = this.run(w);
    if (r.foe || w.hp < 35) return;
    const care = other ? (w.bonds[other]?.attachment ?? 0) * 0.4 : 0;
    if (this.rng() * 100 < w.hero * 0.7 + this.nerve(w) * 0.35 + care - b.attachment * 0.3) {
      if (other) this.say(w, 'assist');
      this.fight(w, mad);
    } else if (this.nerve(w) < 45) {
      const at = this.mind(mad) ?? this.self;
      if (at) this.escape(w, r, at);
    }
  }

  // ---------- noticing ----------

  private look(m: Mind) {
    const p = this.host.player();
    for (const o of this.people()) {
      if (o.id === m.id || o.zone !== 'over' || dist(o, m) > SIGHT) continue;
      const b = m.bonds[o.id];
      if (!b || !this.sees(m, o)) continue;
      m.seen[o.id] = { x: Math.round(o.x), y: Math.round(o.y), t: Math.round(this.now()) };
      const mad = this.madness(o.id);
      if (mad) {
        if (mad === 'rampage') this.against(m, o.id, null);
        else if (this.once(m, `mad:${o.id}`)) {
          if (b.relation === 'ally') b.relation = 'friendly';
          this.strain(m, 3 + b.attachment * 0.1);
          this.note(m, mad === 'run' ? `Saw ${this.name(o.id)} run past with a crazed look, as if nobody else was there.` : `Saw ${this.name(o.id)} walk off alone. They didn't seem to hear anybody.`, 6);
        }
        continue;
      }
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

  /** Plays the conversations near the player, one line at a time. */
  private converse() {
    for (const c of [...this.chats]) {
      const [a, b] = [this.mind(c.a), this.mind(c.b)];
      if (!a || !b || a.mad || b.mad || !this.host.fighter(c.a) || !this.host.fighter(c.b)) {
        this.interrupt(c.a);
        if (a && b && !a.mad && !b.mad) c.done(); // out of your sight it goes on as usual
        continue;
      }
      c.t -= TICK;
      if (c.t > 0) continue;
      const line = c.lines[c.i++];
      if (!line) {
        this.interrupt(c.a);
        c.done();
        continue;
      }
      this.run(line.who === c.a ? a : b).saidT = 0;
      this.say(line.who === c.a ? a : b, line.text, 1);
      c.t = 1.5 + line.text.length * 0.042;
    }
  }

  /** Ends the conversation somebody is in, without anything coming of it. */
  private interrupt(id: string) {
    const c = this.chats.find((x) => x.a === id || x.b === id);
    if (!c) return;
    this.chats = this.chats.filter((x) => x !== c);
    for (const x of [c.a, c.b]) {
      const m = this.mind(x);
      if (m) this.run(m).chat = null;
    }
  }

  /** Seeing a kind of creature for the first time. */
  private startle(m: Mind) {
    const c = this.host.creature(m);
    if (!c || m.met.includes(c)) return;
    const first = !m.met.length;
    m.met.push(c);
    this.strain(m, first ? 10 : 5);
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
    this.strain(m, 7 + loss * 0.6);
    return loss;
  }

  private discover(m: Mind, body: Body) {
    body.found.push(m.id);
    if (m.dead.includes(body.id)) return;
    const loss = this.mourn(m, body.id);
    this.sway(m, body.by ? -5 : -2);
    this.note(m, `Found the body of ${this.name(body.id)}.${loss > 50 ? ' It broke their heart.' : ''}`, loss > 50 ? 8 : 6);
    const now = this.now();
    for (const [id, s] of Object.entries(m.seen)) {
      // Whoever was around is worth a second look.
      if (!m.bonds[id] || now - s.t > 120 || dist(s, body) > 700) continue;
      nudge(m.bonds[id], { guilt: now - s.t < 8 ? 16 : 10, trust: -5 });
      this.note(m, `${this.name(id)} was close to where ${this.name(body.id)} died.`, 4);
    }
    const r = this.run(m);
    const nosy = m.curiosity + (loss > 50 ? 35 : 0) + (m.plan[m.step]?.do === 'search' ? 100 : 0);
    if (r.foe || this.rng() * 100 >= nosy) {
      this.say(m, 'ignore');
      this.note(m, `Walked past ${this.name(body.id)}'s body without looking closer.`, 2);
      return;
    }
    this.say(m, 'body');
    r.detour = body.id;
  }

  /** Looking closely at a body gives away what killed them. */
  examine(m: Mind, body: Body) {
    if (!body.examined.includes(m.id)) body.examined.push(m.id);
    const name = this.name(body.id);
    if (this.state.key === body.id) {
      this.state.key = m.id;
      this.note(m, `Found the key to the tower on ${name}'s body.`, 8);
      this.record('key', `${this.name(m.id)} took the key to the tower from ${name}'s body.`, [m.id], this.spotOf(m));
    }
    if (m.holder === body.id) m.holder = null;
    if (body.bones) {
      this.say(m, `Those are ${name}'s clothes\u2026`);
      this.note(m, `Found a skull in ${name}'s clothes at the edge of the white. Nothing explains how that happened.`, 7);
      this.strain(m, 8);
      return;
    }
    if (body.own) {
      this.examineOwn(m, body, name);
      return;
    }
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

  /** Nobody else did it, but not everybody sees that. Some look for a killer who doesn't exist. */
  private examineOwn(m: Mind, body: Body, name: string) {
    if (this.rng() * 100 < 20 + m.curiosity * 0.6 + (m.iq - 100) * 0.5) {
      this.say(m, `Oh, ${name}\u2026 you did this yourself.`);
      this.note(m, `Examined ${name}'s body. They took their own life.`, 7);
      this.strain(m, 6);
      return;
    }
    if (!body.misled.includes(m.id)) body.misled.push(m.id);
    const armed = body.weapon && body.weapon !== 'fists' ? body.weapon : null;
    if (armed) m.cases.push({ victim: body.id, weapon: armed });
    this.say(m, `Somebody killed ${name}\u2026`);
    this.note(m, `Examined ${name}'s body. Somebody must have killed them${armed ? ` with a ${armed}` : ''}.`, 6);
    for (const [id, s] of Object.entries(m.seen)) {
      if (m.bonds[id] && dist(s, body) < 700 && this.now() - s.t < 180) nudge(m.bonds[id], { guilt: 14, trust: -6 });
    }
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
      if (not.includes(m.id) || m.mad || this.zoneOf(m) !== zone) return false;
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
    const fresh = !this.fighting(by, victim, 40);
    const first = this.aggressor(by, victim);
    const v = this.mind(victim);
    if (v) this.run(v).strike = 0;
    if (v && by === player) this.cry(v, by, fresh && first === by);
    const a = this.mind(by);
    if (a) this.run(a).strike = 0;
    const other = by === player ? v : victim === player ? a : null;
    if (other && !other.mad && (!other.after || other.after.how === 'truce')) other.after = { how: 'fight', tried: false };
    if (fresh && first === by) {
      if (by === player && !this.madness(victim)) this.brokePeace();
      const trusted = v?.bonds[by]?.relation;
      const broken = trusted === 'ally' || trusted === 'friendly';
      this.record(broken ? 'betrayal' : 'fight', `${this.name(by)} ${broken ? `turned on ${this.name(victim)}, who trusted them` : `attacked ${this.name(victim)}`}.`, [by, victim], { x: at.x, y: at.y, zone });
    }
    const trusted = v?.bonds[by]?.relation === 'ally' || v?.bonds[by]?.relation === 'friendly';
    if (v?.bonds[by] && first === by) {
      const b = v.bonds[by];
      nudge(b, { trust: -40, aggression: 35, attachment: -15 });
      b.relation = 'hostile';
      this.note(v, `${this.name(by)} attacked them.`, 7);
      if (fresh) {
        this.strain(v, 7);
        this.sway(v, trusted ? -9 : -6);
        this.loosen(v, trusted ? 9 : 2);
      }
      if (v.withPlayer && by === player) this.part(v, null);
      if (v.party === by) v.party = null;
    }
    if (v) this.fight(v, by);
    const mad = this.madness(by) === 'rampage' ? by : this.madness(victim) === 'rampage' ? victim : null;
    for (const w of this.witnesses(at, zone, [by, victim])) {
      if (mad) {
        this.once(w, `blood:${by}:${this.host.day()}`);
        this.against(w, mad, mad === by ? victim : by);
        continue;
      }
      this.once(w, `blood:${by}:${this.host.day()}`); // no mystery where that came from
      const toA = w.bonds[first];
      const other = first === by ? victim : by;
      const toV = w.bonds[other];
      if (this.run(w).foe === other || this.provoked(other, first)) {
        if (this.once(w, `help:${first}:${other}:${this.host.day()}`)) {
          if (toA && this.run(w).foe === other) nudge(toA, { trust: 6 });
          this.note(w, `Saw ${this.name(first)} step in against ${this.name(other)}, who was in a fight already.`, 4);
          this.sway(w, 2);
        }
      } else if (this.once(w, `assault:${first}:${other}:${this.host.day()}`)) {
        if (toA) nudge(toA, { guilt: 18, trust: -12 });
        this.sway(w, -2);
        this.note(w, `Saw ${this.name(first)} attack ${this.name(other)}.`, 5);
      }
      // Friends help, unless both of them are friends.
      const side = (b: typeof toA) => (b ? { ally: 2, friendly: 1, neutral: 0, hostile: -1 }[b.relation] : 0);
      const r = this.run(w);
      if (r.peace || r.wait) continue;
      if (side(toV) > 0 && side(toV) > side(toA) && toA) {
        toA.relation = 'hostile';
        if (!r.foe) this.say(w, 'assist');
        this.fight(w, first);
      } else if (side(toA) === 2 && side(toV) <= 0 && toV) this.fight(w, other);
      else if (zone === 'over' && !r.foe && !this.provoked(other, first)) this.judge(w, first, other);
    }
  }

  /** What they shout when the player hits them. It depends on what they thought of you a moment ago. */
  private cry(m: Mind, by: string, start: boolean) {
    if (m.mad) return;
    const r = this.run(m);
    const b = m.bonds[by];
    if (start && b) {
      r.before = { id: by, bond: { ...b } };
      r.hits = 0;
      r.saidT = 0;
      this.say(m, b.relation === 'hostile' || b.guilt >= 45 || b.trust < 25 ? 'expected' : b.relation !== 'neutral' || b.attachment >= 35 ? 'betrayed' : 'provoked', 4);
    }
    r.hits++;
    const hp = this.host.fighter(m.id)?.hp ?? m.hp;
    if (hp < 35 && this.once(m, `pain:${this.host.day()}:${Math.floor(this.host.minutes() / 60)}`)) {
      r.saidT = 0;
      this.say(m, 'hurt', 4);
    }
  }

  /** Whether these two have traded blows in the last few seconds. */
  private fighting(a: string, b: string, secs = 12) {
    const f = this.began.get(this.pair(a, b));
    return !!f && this.clock - f.t < secs;
  }

  /** Somebody without a side sees a fight. Heroes try to end it, and others see a chance. Decided once per fight. */
  private judge(m: Mind, by: string, other: string) {
    if (!this.once(m, `judge:${this.pair(by, other)}:${this.host.day()}:${Math.floor(this.host.minutes() / 120)}`)) return;
    const [toA, toV] = [m.bonds[by], m.bonds[other]];
    const r = this.run(m);
    if (!toA || !toV || r.flee > 0 || m.hp < 35) return;
    if (this.rng() * 100 < m.hero) {
      if (toA.relation === 'hostile') {
        this.say(m, 'assist');
        this.fight(m, by);
        return;
      }
      const a = this.mind(by);
      const talk = a ? this.scene(a, 'attacking', a.bonds[other]) : {};
      r.peace = { by, other, stage: 0, t: 0, talk, pick: null };
      this.note(m, `Saw ${this.name(by)} attack ${this.name(other)} and stepped in to stop it.`, 5);
      return;
    }
    if (this.rng() * 100 >= this.malice(m, toA, toV)) return;
    const target = toA.aggression > toV.aggression ? by : other;
    if (this.rng() < 0.5) this.ambush(m, target);
    else r.wait = { a: by, b: other, t: 45 };
  }

  /** How likely they are to make somebody else's trouble worse, from 0 to 100. */
  private malice(m: Mind, ...bonds: Bond[]) {
    const { snap } = natureOf(this.who(m.id), 0);
    return clamp(snap * 0.25 + (Math.max(...bonds.map((b) => b.aggression)) - 10) * 0.6 + (45 - m.moral) * 0.5, 0, 75) * (1 - m.hero / 120);
  }

  private ambush(m: Mind, target: string) {
    const b = m.bonds[target];
    if (!b || !this.dares(m, target)) return; // a clever one lets it pass while others are looking
    // An opening, not a feud: they let go when the moment has passed.
    nudge(b, { aggression: 6 });
    if (target === this.host.player().id) this.part(m, null);
    this.note(m, `Used the chance to attack ${this.name(target)} while they were busy.`, 6);
    this.fight(m, target);
    this.say(m, 'threat');
  }

  /** Seeing somebody in trouble with a creature: help them, use the moment, or walk on. */
  private spot(m: Mind, r: Run) {
    if (r.foe || r.flee > 0 || r.peace || r.wait || r.help || m.hp < 35 || this.prey.includes(m.id)) return;
    for (const id of this.prey) {
      if (this.madness(id)) continue;
      const b = m.bonds[id];
      const o = b && this.people().find((x) => x.id === id);
      if (!o || o.zone !== 'over' || dist(o, m) > SIGHT || !this.sees(m, o)) continue;
      if (!this.once(m, `prey:${id}:${this.host.day()}:${Math.floor(this.host.minutes() / 60)}`)) continue;
      const care = m.hero + b.attachment * 0.5 + { ally: 60, friendly: 25, neutral: 0, hostile: -60 }[b.relation] - b.aggression * 0.3;
      if (this.rng() * 100 < care) {
        r.help = { id, t: 25 };
        this.say(m, 'assist');
        this.note(m, `Ran to help ${this.name(id)} against a creature.`, 5);
      } else if (b.relation !== 'ally' && b.relation !== 'friendly' && this.rng() * 100 < this.malice(m, b)) this.ambush(m, id);
      return;
    }
  }

  chatting(id: string) { return this.chats.some((c) => c.a === id || c.b === id); }
  /** Whether two people stand on the same side. */
  together(a: string, b: string): boolean {
    const player = this.host.player().id;
    if (b === player) {
      const m = this.mind(a);
      return !!m && (this.head(m) === (this.leader()?.id ?? player) || m.bonds[b]?.relation === 'ally');
    }
    const [x, y] = [this.mind(a), this.mind(b)];
    return !!x && !!y && (this.head(x) === this.head(y) || x.bonds[b]?.relation === 'ally');
  }
  /** Who they are fighting. */
  after(id: string) { const m = this.mind(id); return m ? this.run(m).foe : null; }

  /** Whether creatures leave them alone for now, because they are after the same person. */
  sly(id: string) {
    const m = this.mind(id);
    const r = m && this.run(m);
    if (r?.chat) return true; // and nothing bothers people who are talking
    return !!r && r.sly && !!r.foe;
  }

  /** Says something right away, whatever they said before. */
  private speak(m: Mind, text: string) {
    this.run(m).saidT = 0;
    this.say(m, text, 2);
  }

  /** Walks up to a fight and tries to talk the attacker out of it, the way you would. */
  private mediate(m: Mind, r: Run) {
    const q = r.peace!;
    const at = (id: string) => this.people().find((o) => o.id === id && o.zone === 'over');
    const [by, other] = [at(q.by), at(q.other)];
    q.t += TICK;
    const mad = [q.by, q.other].find((id) => this.madness(id));
    if (mad) { // there is nobody left to talk to
      r.peace = null;
      if (this.madness(mad) === 'rampage') this.fight(m, mad);
      return false;
    }
    if (!by || !other || !m.bonds[q.by] || (q.stage === 0 && (q.t > 25 || !this.fighting(q.by, q.other)))) {
      r.peace = null;
      return false;
    }
    r.dest = dist(by, m) > 95 ? { x: by.x, y: by.y } : null;
    if (q.stage === 0) {
      if (dist(by, m) > 135) return true;
      if (q.by === this.host.player().id) {
        if (this.host.stepIn(m.id, q.other)) r.peace = null;
        return true;
      }
      this.speak(m, 'hero');
      Object.assign(q, { stage: 1, t: 0 });
    }
    const a = this.mind(q.by)!;
    const o = this.mind(q.other);
    // Everybody stops to listen while they argue.
    this.run(a).listen = 0.6;
    if (o) this.run(o).listen = 0.6;
    const says = (text: string) => fill(text, this.name(q.other), a);
    if (q.stage === 1 && q.t >= 1.8) {
      this.speak(a, says(q.talk.attacking.says));
      const { options } = q.talk.attacking;
      q.pick = options.find((c) => c.act === 'stand_down') ?? null;
      Object.assign(q, { stage: 2, t: 0 });
    } else if (q.stage === 2 && q.t >= 2.6) {
      this.speak(m, says(q.pick?.say ?? 'Leave them alone.'));
      Object.assign(q, { stage: 3, t: 0 });
    } else if (q.stage === 3 && q.t >= 2.2) this.verdict(m, r, a);
    return true;
  }

  private verdict(m: Mind, r: Run, a: Mind) {
    const { other, pick, talk } = r.peace!;
    const o = this.mind(other);
    const b = a.bonds[m.id];
    const player = this.host.player().id;
    const likes = 35 + m.hero * 0.25 + (b ? b.trust * 0.35 + b.attachment * 0.4 - b.guilt * 0.2 - (b.relation === 'hostile' ? 40 : 0) : 0) - (a.bonds[other]?.aggression ?? 0) * 0.3;
    const yes = this.rng() * 100 < likes;
    const answer = talk[(yes ? pick?.to : pick?.found) ?? '']?.says ?? (yes ? 'Fine. I\'m done here.' : 'No. Stay out of this.');
    this.speak(a, fill(answer, this.name(other), a));
    r.peace = null;
    if (yes) {
      this.settle(a, other);
      if (o) this.settle(o, a.id);
      this.began.delete(this.pair(a.id, other));
      if (o?.bonds[m.id]) nudge(o.bonds[m.id], { trust: 14, attachment: 12, guilt: -6 });
      if (o) this.note(o, `${this.name(m.id)} talked ${this.name(a.id)} out of attacking them.`, 6);
      this.note(m, `Talked ${this.name(a.id)} out of attacking ${this.name(other)}.`, 6);
      this.record('peace', `${this.name(m.id)} talked ${this.name(a.id)} out of killing ${this.name(other)}.`, [m.id, a.id, other], this.spotOf(m));
      this.note(a, `${this.name(m.id)} talked them out of attacking ${this.name(other)}.`, 5);
      if (other === player) this.host.tell(`${this.name(m.id)} talked ${this.name(a.id)} out of attacking you`);
      return;
    }
    this.note(a, `${this.name(m.id)} got in the way of their fight with ${this.name(other)}.`, 4);
    this.note(m, `Couldn't talk ${this.name(a.id)} out of attacking ${this.name(other)}.`, 5);
    if (b) nudge(b, { aggression: 10 });
    if (m.hero >= 50 && this.nerve(m) > 35) this.fight(m, a.id);
  }

  /** The player ignored somebody who stepped in for `other`. */
  defied(m: Mind, other: string) {
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b) return;
    nudge(b, { trust: -10, guilt: 8 });
    this.note(m, `Asked ${this.name(player)} to leave ${this.name(other)} alone. They wouldn't.`, 6);
    if (b.relation !== 'ally' && m.hero >= 50 && this.nerve(m) > 35) this.fight(m, player);
  }

  /** The player lets somebody go. */
  backDown(m: Mind, other: string) {
    const player = this.host.player().id;
    const o = this.mind(other);
    if (o) {
      this.settle(o, player);
      if (o.bonds[m.id]) nudge(o.bonds[m.id], { trust: 14, attachment: 12 });
      this.note(o, `${this.name(m.id)} got ${this.name(player)} to stop attacking them.`, 6);
    }
    this.truce(other);
    if (m.bonds[player]) nudge(m.bonds[player], { trust: 10, guilt: -8 });
    this.note(m, `Got ${this.name(player)} to leave ${this.name(other)} alone.`, 6);
  }

  /** Ends the player's fight with somebody for everyone who had joined in. */
  private truce(id: string) {
    const player = this.host.player().id;
    this.began.delete(this.pair(id, player));
    for (const x of this.state.minds) {
      const foe = this.run(x).foe;
      const [mine, yours] = [x.bonds[id]?.relation, x.bonds[player]?.relation];
      if (foe === player && (mine === 'ally' || mine === 'friendly')) this.settle(x, player);
      if (foe === id && (yours === 'ally' || yours === 'friendly')) this.settle(x, id);
    }
  }

  /** The player tries to talk them out of fighting. It comes down to who they are and what they thought of you before it began. */
  calm(m: Mind, needs?: Choice['needs']): boolean {
    const player = this.host.player().id;
    const r = this.run(m);
    const now = m.bonds[player];
    if (!now || r.deaf === player) return false;
    const b = r.before?.id === player ? r.before.bond : now;
    const passes = needs
      ? b.trust >= (needs.trust ?? 0) && b.attachment >= (needs.attachment ?? 0) && b.guilt <= (needs.guilt ?? 100) && b.aggression <= (needs.aggression ?? 100)
      : b.trust * 0.5 + b.attachment * 0.6 - b.guilt * 0.4 - b.aggression * 0.3 + { ally: 15, friendly: 8, neutral: 0, hostile: -10 }[b.relation] - Math.max(0, r.hits - 1) * 4
        >= 8 + natureOf(this.who(m.id), 0).snap * 0.4;
    if (!passes) {
      r.deaf = player;
      nudge(now, { aggression: 8 });
      this.note(m, `${this.name(player)} tried to talk their way out of a fight with them. It only made them angrier.`, 4);
      return false;
    }
    this.settle(m, player);
    this.truce(m.id);
    m.after = { how: 'truce', tried: false };
    this.note(m, `${this.name(player)} talked them into ending their fight.`, 6);
    this.record('peace', `${this.name(player)} talked ${this.name(m.id)} out of a fight.`, [player, m.id]);
    return true;
  }

  /** The player tries to frighten them off. The hurt and the timid run. */
  scare(m: Mind): boolean {
    const p = this.host.player();
    const r = this.run(m);
    if (r.deaf === p.id) return false;
    const armed = p.weapon === 'fists' ? -10 : isGun(p.weapon) ? 18 : 8;
    if (20 + armed + (100 - m.hp) * 0.6 < this.nerve(m) * 0.9) {
      r.deaf = p.id;
      if (m.bonds[p.id]) nudge(m.bonds[p.id], { aggression: 10 });
      this.note(m, `${this.name(p.id)} tried to scare them in a fight. It didn't work.`, 3);
      return false;
    }
    this.note(m, `${this.name(p.id)} scared them off in a fight.`, 6);
    this.record('peace', `${this.name(p.id)} scared ${this.name(m.id)} off.`, [p.id, m.id]);
    m.after = { how: 'scared', tried: false };
    this.escape(m, r, p);
    return true;
  }

  /** The player asks to put a fight behind them. One try a day. */
  makeUp(m: Mind): boolean {
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b || !m.after || m.after.tried) return false;
    m.after.tried = true;
    const heart = b.trust * 0.6 + b.attachment * 0.6 - b.guilt * 0.3 - b.aggression * 0.2 + { scared: -5, truce: 20, fight: 5 }[m.after.how];
    if (heart < 12) {
      this.note(m, `${this.name(player)} apologised after their fight. They didn't accept it.`, 4);
      return false;
    }
    m.after = null;
    this.settle(m, player);
    this.note(m, `Made up with ${this.name(player)} after their fight.`, 6);
    this.record('peace', `${this.name(m.id)} forgave ${this.name(player)}.`, [m.id, player]);
    return true;
  }

  /** Keeps their distance until one of the two is done, then goes for whoever is left. */
  private lurk(m: Mind, r: Run) {
    const w = r.wait!;
    w.t -= TICK;
    const left = [w.a, w.b].map((id) => this.people().find((o) => o.id === id && o.zone === 'over')).filter((o) => !!o && !!m.bonds[o.id]) as (Vec & { id: string })[];
    if (w.t <= 0 || !left.length || left.every((o) => dist(o, m) > 900)) {
      r.wait = null;
      return false;
    }
    if (left.length === 1 || !this.fighting(w.a, w.b)) {
      r.wait = null;
      this.ambush(m, left.sort((a, b) => m.bonds[b.id].aggression - m.bonds[a.id].aggression)[0].id);
      return true;
    }
    r.dest = dist(left[0], m) > 330 ? { x: left[0].x, y: left[0].y } : null;
    return true;
  }

  /** Stays with somebody a creature is after. The fighting itself happens in `intent`. */
  private rescue(m: Mind, r: Run) {
    const h = r.help!;
    h.t -= TICK;
    const o = this.people().find((x) => x.id === h.id && x.zone === 'over');
    if (!o || h.t <= 0 || !this.host.threat(h.id)) {
      r.help = null;
      return false;
    }
    r.dest = dist(o, m) > 110 ? { x: o.x, y: o.y } : null;
    return true;
  }

  // ---------- scenes ----------

  /** A scene that can happen where the player is right now, if everyone in it is free and out of sight. */
  eventAt(p: Vec, visible: (m: Mind) => boolean): GameEvent | null {
    const now = this.host.minutes();
    const group = this.band().map((m) => m.id);
    return this.state.events.find((e) => now >= e.from && now <= e.until && (isAt(this.over, e.place, p) || (!!e.finds && now >= e.from + 60)) && this.complete(e, group) && e.cast.every((id) => {
      const m = this.mind(id);
      const r = m && this.run(m);
      if (!r || m.mad || r.foe || r.flee > 0 || r.peace || r.chat) return false;
      return group.includes(id) ? !m.inside && dist(m, p) < 700 : !visible(m);
    })) ?? null;
  }

  /** The scenes that could still happen right now, wherever the player goes. */
  openEvents(): GameEvent[] {
    const now = this.host.minutes();
    const group = this.band().map((m) => m.id);
    return this.state.events.filter((e) => now >= e.from && now <= e.until && this.complete(e, group) && e.cast.every((id) => {
      const m = this.mind(id);
      return !!m && !m.mad;
    }));
  }

  /** A scene for the group needs everybody who was in it this morning, and newcomers don't matter. Other scenes are about people elsewhere. */
  private complete(e: GameEvent, group: string[]) {
    return e.group ? e.group.length > 0 && e.group.every((id) => group.includes(id)) : !e.cast.some((id) => group.includes(id));
  }

  /** Forgets where they were going, after they have been moved. */
  moved(m: Mind) { this.runs.delete(m.id); }

  /** What everyone takes away from a scene. */
  recall(e: GameEvent, said: string[]) {
    this.record('event', `${e.title}. ${e.memory}`, [...e.cast, this.host.player().id]);
    for (const id of e.cast) {
      const m = this.mind(id);
      if (!m) continue;
      if (e.memory) this.note(m, e.memory, 6);
      for (const t of said) this.note(m, `${this.name(this.host.player().id)} was there. What they did: "${t}"`, 6);
    }
  }

  /** A scene ends in a fight. */
  clash(who: string, to: string) {
    const m = this.mind(who);
    const b = m?.bonds[to];
    if (!m || !b) return;
    this.began.set(this.pair(who, to), { by: who, t: this.clock });
    const start = (x: Mind, foe: string) => {
      const bond = x.bonds[foe];
      if (!bond) return;
      Object.assign(this.run(x), { foe: null, flee: 0, tired: 0 });
      this.fight(x, foe);
      bond.relation = 'hostile';
      bond.aggression = Math.max(bond.aggression, x === m ? 85 : 50);
    };
    start(m, to);
    const o = this.mind(to);
    if (o) start(o, who);
    this.note(m, `Attacked ${this.name(to)}.`, 7);
  }

  private fight(m: Mind, foe: string) {
    if (m.mad && m.mad !== 'rampage') return;
    const r = this.run(m);
    if (r.chat) this.interrupt(m.id);
    if (r.flee > 0) return;
    if (r.foe !== foe && r.foe && r.foeT > 0) return;
    if (r.foe !== foe) {
      r.deaf = null;
      r.sly = this.prey.includes(foe);
    }
    if (r.before?.id !== foe) Object.assign(r, { before: m.bonds[foe] ? { id: foe, bond: { ...m.bonds[foe] } } : null, hits: 0 });
    Object.assign(r, { peace: null, wait: null, help: null });
    r.foe = foe;
    r.foeT = 25;
    r.bold = null;
  }

  /** Somebody died. `by` is whoever did it, or null for monsters and accidents. Some deaths leave nothing behind. */
  killed(victim: string, by: string | null, weapon: WeaponId | null, at: Vec, zone = 'over', trace = true, own = false) {
    const player = this.host.player().id;
    const first = by ? this.began.get(this.pair(by, victim))?.by ?? by : null;
    const fair = first !== by || (!!by && this.provoked(victim, by)); // the dead one had it coming
    const seen = this.witnesses(at, zone, [victim, by ?? '']);
    const v = this.mind(victim);
    const mad = this.madness(victim) === 'rampage';
    if (v) this.orphan(v);
    this.state.minds = this.state.minds.filter((m) => m.id !== victim);
    this.runs.delete(victim);
    const body: Body = { id: victim, by, weapon: by || own ? weapon : null, x: Math.round(at.x), y: Math.round(at.y), zone, day: this.host.day(), at: Math.round(this.host.minutes()), found: [], examined: [], bones: false, own, misled: [], saw: seen.map((w) => w.id),
      places: Object.fromEntries([...this.state.minds.map((m) => [m.id, this.whereabouts(m)])]) };
    const p = this.host.player();
    if (by === player || (p.zone === zone && dist(p, at) < 700)) this.learn(victim);
    if (by !== player && p.alive && !p.hidden && p.zone === zone && dist(p, at) < 700 && (zone !== 'over' || this.sees(p, at))) body.saw.push(player);
    if (by === player) this.did('hunt', victim);
    this.state.ideas = this.state.ideas.filter((i) => i.who !== victim && (i.to !== victim || i.state !== 'open'));
    if (v && trace) this.host.drop(v.slots, body);
    if (trace) this.state.bodies.push(body);
    if (by === player && weapon && weapon !== 'fists') this.state.cases.push({ victim, weapon });
    const lost = this.madness(victim);
    this.record(by ? 'kill' : 'death', by ? `${this.name(by)} killed ${this.name(victim)}${weapon && weapon !== 'fists' ? ` with a ${weapon}` : ''}${mad ? ', who had lost their mind' : fair ? ', who had started it' : ''}.`
      : own ? `${this.name(victim)} took their own life.` : lost === 'run' ? `${this.name(victim)} ran into the white and never came back.` : `${this.name(victim)} died. No person did it.`,
      by ? [by, victim] : [victim], { x: at.x, y: at.y, zone });
    const killer = by ? this.mind(by) : null;
    if (killer) {
      this.mourn(killer, victim);
      body.found.push(killer.id);
      this.strain(killer, mad ? 5 : 12);
      this.sway(killer, mad ? -2 : fair ? -5 : -12);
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
        if (own) body.examined.push(w.id);
        this.note(w, own ? `Saw that ${this.name(victim)} took their own life.` : `Saw ${this.name(victim)} die. No person did it.`, 6);
        this.strain(w, 6);
        continue;
      }
      // They saw who did it, so the weapon tells them nothing new about that person.
      this.once(w, `weapon:${by}:${victim}`);
      this.strain(w, 8);
      this.sway(w, mad ? -1 : -5);
      if (!fair && !mad) this.once(w, `unjust:${by}`);
      if (weapon && weapon !== 'fists' && !fair && !mad) w.cases.push({ victim, weapon });
      this.note(w, `Saw ${this.name(by)} kill ${this.name(victim)}${mad ? ', who had lost their mind' : fair ? ', who had started it' : ''}.${loss > 50 ? ' They loved them.' : ''}`, 9);
      const b = w.bonds[by];
      if (!b) continue;
      if (mad || before === 'hostile' || (fair && loss < 40)) {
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

  /** Roughly where somebody is, the way they would put it later. */
  private whereabouts(m: Mind) {
    if (m.inside) return 'indoors';
    const biome = this.over.hexes.at(m.x, m.y)?.biome;
    return biome ? `in the ${BIOMES[biome].toLowerCase()}` : 'far out';
  }

  /** The player knows about a death now, and can ask about it. */
  learn(victim: string) {
    if (victim !== this.host.player().id && !this.state.known.includes(victim)) this.state.known.push(victim);
  }

  /** Something happens to the world that everybody notices. */
  omen(what: Omen) {
    if (!this.state.omens.some((o) => o.what === what)) this.state.omens.push({ what, day: this.host.day(), at: Math.round(this.host.minutes()) });
  }

  /** What they open with on the day the world changed, once. */
  news(m: Mind): Talk | null {
    const today = this.state.omens.filter((o) => o.day === this.host.day()).map((o) => o.what);
    const player = this.host.player().id;
    const grim = m.noticed.includes(`unjust:${player}`) || (m.bonds[player]?.guilt ?? 0) >= 65;
    const id = today.includes('grate') && this.state.minds.length + 1 <= 4 ? (grim ? 'grate_open_killer' : 'grate_open') : today.includes('ship') ? 'ship' : today.includes('dead_zone') ? 'dead_zone' : null;
    if (!id || !this.once(m, `omen:${id}`)) return null;
    const talk = this.scene(m, id);
    return { ...talk, start: talk[id] };
  }

  /** Somebody dealt with an enemy that was after this contestant. */
  saved(id: string, by: string) {
    const m = this.mind(id);
    const b = m?.bonds[by];
    if (!m || !b || id === by || m.mad || this.madness(by)) return;
    nudge(b, { trust: 9, attachment: 7, aggression: -8, guilt: -4 });
    if (b.relation === 'neutral' && b.guilt < 50) b.relation = 'friendly';
    if (this.once(m, `kind:${by}:${this.host.day()}`)) this.sway(m, 4);
    if (this.once(m, `saved:${by}:${this.host.day()}`)) {
      this.loosen(m, -4);
      this.note(m, `${this.name(by)} saved them from a monster.`, 5);
      this.say(m, 'Thanks. I owe you one.');
    }
  }

  // ---------- together ----------

  /** Everybody travelling with the player, directly or behind somebody who does. The leader comes first if it isn't the player. */
  band(): Mind[] { return bandOf(this.state.minds); }

  /** Who is thinking about going off alone tonight, without holding anything against anybody. The same answer all night. */
  restless(seed: number): string[] {
    const day = this.host.day();
    const player = this.host.player().id;
    const members = this.band();
    const sour = grievances({ members, leader: this.leader()?.id ?? player, player }).map((g) => g.m.id);
    return members.filter((m) => {
      const b = m.bonds[player];
      if (!b || sour.includes(m.id) || m.noticed.includes(`joined:${day - 1}`) || this.turning(m)) return false; // nobody joins only to leave again the same evening
      const chance = clamp(((m.independence ?? 50) - 35) / 90 - b.attachment / 260, 0, 0.55);
      return new Rng(seed, `restless:${day}:${m.id}`).next() < chance;
    }).sort((a, b) => (b.independence ?? 50) - (a.independence ?? 50)).slice(0, members.length > 4 ? 2 : 1).map((m) => m.id);
  }
  /** The contestant who leads the player's group, or null when the player does. */
  leader(): Mind | null { return this.state.minds.find((m) => m.withPlayer === 'leads') ?? null; }

  /** Whoever leads the player's group is gone. The rest stay with the player if they like them well enough. */
  private orphan(lead: Mind) {
    const mine = lead.withPlayer === 'leads';
    const rest = this.state.minds.filter((m) => m !== lead && m.party === lead.id);
    if (!mine) return;
    const player = this.host.player().id;
    const stay = rest.filter((m) => willing(m.bonds[player]));
    for (const m of stay) Object.assign(m, { party: null, withPlayer: 'follows' });
    if (stay.length) this.host.tell(`You lead the group now: ${stay.map((m) => this.name(m.id)).join(', ')}`);
  }

  /** What the talk around the fire changes. `said` is what the player chose. */
  gathered(memory: string, said: string[], results: Result[], restless: string[] = []) {
    const day = this.host.day();
    const player = this.host.player().id;
    const group = this.band();
    const free = !this.leader(); // the player leads, and isn't bound to anything
    const keep = (m: Mind, text: string, weight = 7) => m.past.push({ day: day - 1, at: 1430, text: text.slice(0, 300), weight });
    for (const m of group) {
      if (memory) keep(m, memory);
      for (const t of said) keep(m, `Around the campfire ${this.name(player)} said: "${t}"`, 5);
      m.mind = Math.min(100, m.mind + 8);
    }
    if (free) this.state.ideas = [];
    this.state.agreed = null;
    for (const t of results) {
      const m = this.mind(t.who);
      const mine = this.state.ideas.find((i) => i.who === t.who);
      if (t.do === 'idea' && free && m && t.goal && !mine) {
        this.state.ideas.push({ who: m.id, goal: t.goal, to: t.to, text: t.text!, backed: false, count: 0, state: 'open' });
        keep(m, `Around the campfire they suggested to ${this.name(player)}: ${t.text}`, 6);
      } else if (t.do === 'back' && mine && m) {
        mine.backed = true;
        keep(m, `${this.name(player)} said they liked that idea.`, 7);
      }
      if (t.do === 'bond' && m && t.to && m.bonds[t.to]) nudge(m.bonds[t.to], t.effect);
      else if (t.do === 'tell' && m && t.text) this.hear(m.id, t.text);
      else if (t.do === 'plan' && t.text) {
        this.state.agreed = t.text;
        for (const o of this.band()) keep(o, free ? `Around the campfire ${this.name(player)} liked a suggestion: ${t.text} Nothing was promised, and ${this.name(player)} decides freely.` : `Around the campfire it was settled: ${t.text}`, 8);
      } else if (t.do === 'leave') this.walkOut(t.who, group, keep, t.friendly && restless.includes(t.who));
    }
    for (const m of this.band()) {
      this.loosen(m, restless.includes(m.id) ? -8 : -1);
      if (restless.includes(m.id)) keep(m, 'Thought about going off alone, and stayed with the group.', 6);
    }
    this.state.ideas = this.state.ideas.filter((i) => this.mind(i.who)?.withPlayer === 'follows' && (!i.to || this.mind(i.to)));
    this.state.camp = null;
  }

  /** The player did something that somebody may have suggested. */
  did(goal: Wish, to: string | null = null, text = '') {
    this.tried(goal, text || { supplies: 'found something to eat', weapon: 'found a weapon', explore: 'reached a region they hadn\'t seen before', tower: 'got closer to the tower', investigate: `examined ${to ? `the body of ${this.name(to)}` : 'a body'}`, recruit: to ? `${this.name(to)} was asked to come along, and said yes` : 'somebody joined', peace: '', hunt: to ? `${this.name(this.host.player().id)} killed ${this.name(to)}` : 'killed somebody' }[goal]);
    for (const i of this.state.ideas) {
      if (i.goal !== goal || i.state !== 'open' || i.goal === 'peace' || (i.to && i.to !== to) || ++i.count < ENOUGH[goal]) continue;
      this.judged(i, true);
    }
  }

  /** The player went against somebody's wish to leave the others in peace. */
  private brokePeace() {
    for (const i of this.state.ideas) if (i.goal === 'peace' && i.state === 'open') this.judged(i, false);
  }

  /** Night: what was never done counts as ignored, and keeping the peace counts as done. */
  private settleIdeas() {
    for (const i of this.state.ideas) if (i.state === 'open') this.judged(i, i.goal === 'peace', true);
    this.state.last = { agreed: this.state.agreed, ideas: this.state.ideas };
    this.state.ideas = [];
    this.state.agreed = null;
  }

  /** Being listened to wins people over. Being ignored costs trust, more every time, and most after a promise. */
  private judged(i: Idea, yes: boolean, late = false) {
    i.state = yes ? 'done' : 'broken';
    const player = this.host.player().id;
    const m = this.mind(i.who);
    const b = m?.bonds[player];
    if (!m || !b || m.withPlayer !== 'follows') return;
    const you = this.name(player);
    const keep = (x: Mind, text: string, weight: number) => {
      if (late) x.past.push({ day: this.host.day() - 1, at: 1420, text, weight });
      else this.note(x, text, weight);
    };
    if (yes) {
      nudge(b, { trust: 10, attachment: 6, guilt: -4 });
      this.loosen(m, -3);
      m.mind = Math.min(100, m.mind + 5);
      keep(m, `${you} did what they had suggested: ${i.text}`, 7);
      if (!late) this.host.shout(m.id, m.iq < 90 ? 'Ha! That was my idea!' : 'You listened to me. Thank you.');
      this.host.tell(`${this.name(m.id)} is glad you listened`);
    } else {
      const before = m.noticed.filter((n) => n.startsWith('ignored:')).length;
      m.noticed.push(`ignored:${this.host.day()}:${i.goal}`);
      nudge(b, { trust: -(i.backed ? 10 : 4) - Math.min(9, before * 3), attachment: i.backed ? -4 : 0 });
      this.loosen(m, i.backed ? 6 : 3);
      keep(m, i.goal === 'peace' ? `${you} attacked somebody${i.backed ? ' after agreeing' : ', although they had asked them'} to leave the others in peace.` : `${you} ${i.backed ? 'said they liked their idea, and then didn\'t do it' : 'ignored their suggestion'}: ${i.text}`, i.backed ? 7 : 5);
      if (!late) this.host.shout(m.id, i.backed ? 'You said we would leave them alone!' : 'I asked you not to do this.');
      this.host.tell(`${this.name(m.id)} ${i.backed ? 'remembers what you said at the campfire' : 'feels ignored'}`);
    }
  }

  private walkOut(id: string, group: Mind[], keep: (m: Mind, text: string) => void, friendly = false) {
    const player = this.host.player().id;
    const names = this.name(id);
    for (const m of group) if (m.id !== id) keep(m, friendly ? `${names} left the group at the campfire to go their own way. They parted as friends.` : `${names} left the group at the campfire.`);
    if (id === player) return this.quit();
    const m = this.mind(id);
    if (!m) return;
    this.once(m, `solo:${this.host.day()}`);
    if (friendly) {
      keep(m, 'Left the group at the campfire to go their own way. They parted as friends.');
      this.part(m, null);
      m.party = null;
      for (const o of [player, ...group.map((x) => x.id)]) if (m.bonds[o]?.relation === 'ally') m.bonds[o].relation = 'friendly';
      for (const o of group) if (o !== m && o.bonds[id]?.relation === 'ally') o.bonds[id].relation = 'friendly';
      this.record('bond', `${names} left the group to go their own way, on good terms.`, [id, player]);
      return;
    }
    keep(m, 'Left the group at the campfire.');
    this.loosen(m, 5);
    if (m.withPlayer) this.breakOff(m);
    m.party = null;
    for (const o of [player, ...group.map((x) => x.id)]) if (m.bonds[o]?.relation === 'ally') m.bonds[o].relation = 'neutral';
    for (const o of group) if (o !== m && o.bonds[id]?.relation === 'ally') o.bonds[id].relation = 'neutral';
    this.record('bond', `${names} walked out on the group around the campfire.`, [id, player]);
  }

  /** The player walks out on the whole group. Somebody else has to lead it. */
  quit(harsh = false) {
    const group = this.band();
    const lead = this.leader() ?? [...group].sort((a, b) => b.iq * 0.4 + this.nerve(b) - a.iq * 0.4 - this.nerve(a))[0];
    if (!lead) return;
    for (const m of group) {
      this.breakOff(m, harsh);
      if (m === lead) continue;
      m.party = m.bonds[lead.id] && m.bonds[lead.id].relation !== 'hostile' ? lead.id : null;
      if (m.party) for (const [a, b] of [[m, lead], [lead, m]]) if (a.bonds[b.id]) a.bonds[b.id].relation = 'ally';
    }
    lead.party = null;
    if (group.length > 1) this.host.tell(`${this.name(lead.id)} leads the group from here`);
  }

  /** The player asks to travel together. */
  tag(id: string, how: 'follows' | 'leads') {
    const m = this.mind(id)!;
    const player = this.host.player().id;
    const b = m.bonds[player];
    const would = willing(b, m.independence);
    const early = would && m.noticed.includes(`solo:${this.host.day()}`) && this.host.minutes() < SOLO_UNTIL;
    const yes = would && !early;
    const news = yes ? this.join(m, how) : '';
    if (!yes) this.tried('recruit', `${this.name(id)} was asked to ${how === 'follows' ? 'come along' : 'take the group along'}, and said no`);
    if (!yes && b) this.note(m, `Turned ${this.name(player)} down when they asked to travel together.`, 2);
    return { yes, news, line: early ? 'I only just set out on my own. Give me until the afternoon, then ask me again.' : m.lines[how === 'follows' ? (yes ? 'join_yes' : 'join_no') : (yes ? 'lead_yes' : 'lead_no')] };
  }

  /** Whoever stands at the head of the group somebody belongs to. That is themselves if they are alone, and can be the player. */
  private head(m: Mind): string {
    const seen = [m];
    for (let x = m; ;) {
      if (x.withPlayer) return this.leader()?.id ?? this.host.player().id;
      const next = x.party ? this.mind(x.party) : null;
      if (!next || seen.includes(next)) return x.id;
      seen.push(x = next);
    }
  }

  /**
   * The player and somebody else agreed to stick together. Without `how` it depends: whoever offers takes the lead,
   * unless the player has a group already. Gives back what to tell the player.
   */
  join(m: Mind, how: 'follows' | 'leads' | null = null): string {
    const player = this.host.player().id;
    if (m.mad || !m.bonds[player]) return '';
    const group = this.band();
    const led = this.leader();
    this.ally(m, player);
    if (group.includes(m)) return '';
    this.once(m, `joined:${this.host.day()}`);
    if (led) {
      if (m.bonds[led.id]?.relation === 'hostile' || led.bonds[m.id]?.relation === 'hostile') return `${this.name(m.id)} is your ally now, but won't travel with ${this.name(led.id)}`;
      this.ally(m, led.id);
      this.ally(led, m.id);
      m.party = led.id;
      this.note(m, `Joined the group of ${this.name(led.id)} and ${this.name(player)}.`, 6);
      this.did('recruit', m.id);
      return `${this.name(m.id)} joins your group`;
    }
    if ((how ?? (group.length ? 'follows' : 'leads')) === 'follows') {
      this.did('recruit', m.id);
      Object.assign(m, { party: null, withPlayer: 'follows' });
      this.note(m, `Started following ${this.name(player)}.`, 5);
      return `${this.name(m.id)} is following you`;
    }
    // Somebody who follows another contestant brings the player along to them.
    const boss = this.mind(this.head(m));
    const top = boss && !boss.mad && boss.bonds[player] && boss.bonds[player].relation !== 'hostile' && dist(boss, m) < 600 ? boss : m;
    if (top !== m) this.ally(top, player);
    Object.assign(top, { party: null, withPlayer: 'leads' });
    this.note(top, `Let ${this.name(player)} tag along.`, 5);
    return `You are tagging along with ${this.name(top.id)}`;
  }

  ally(m: Mind, other: string) {
    const b = m.bonds[other];
    if (!b) return;
    nudge(b, { attachment: 5, trust: 5 });
    if (b.relation !== 'ally') {
      const pair = [m.id, other].sort();
      this.record('bond', `${this.name(pair[0])} and ${this.name(pair[1])} became allies.`, pair, this.spotOf(m));
    }
    b.relation = 'ally';
    if (other === this.host.player().id) m.after = null;
  }

  /** They stop travelling with the player. */
  part(m: Mind, line: LineId | null) {
    if (!m.withPlayer) return;
    this.orphan(m);
    m.withPlayer = null;
    this.run(m).saidT = 0;
    if (line) this.say(m, line);
    this.note(m, `Stopped travelling with ${this.name(this.host.player().id)}.`, 4);
    this.host.tell(`${this.name(m.id)} is no longer travelling with you`);
  }

  /** The player goes their own way, without a fight. On good terms little changes between them. Cruel words are remembered. */
  breakOff(m: Mind, harsh = false) {
    const player = this.host.player().id;
    const b = m.bonds[player];
    this.part(m, null);
    if (!b) return;
    const allied = b.relation === 'ally';
    nudge(b, harsh ? { trust: -30, attachment: -25, aggression: 25 } : { trust: -5, attachment: -3 });
    if (b.relation !== 'hostile') {
      if (harsh) b.relation = 'neutral';
      else if (allied) b.relation = b.trust >= 50 ? 'friendly' : 'neutral';
    }
    if (harsh) this.strain(m, 4);
    this.note(m, harsh ? `${this.name(player)} told them they were done with them, and walked out${allied ? ' on their alliance' : ''}.` : `${this.name(player)} ended their alliance on good terms.`, harsh ? 7 : 5);
    if (allied) this.record('bond', `${this.name(player)} ended the alliance with ${this.name(m.id)}${harsh ? ', and was cruel about it' : ' on good terms'}.`, [player, m.id]);
  }

  // ---------- in the middle of something ----------

  /** What is going on with somebody the player wants to talk to. `other` is the contestant they are fighting. */
  mood(m: Mind): { at: SceneId | 'busy' | 'start' | 'mad'; other: string | null } {
    if (m.mad) return { at: 'mad', other: null };
    const r = this.run(m);
    const player = this.host.player().id;
    if (r.chat) return { at: 'busy', other: null };
    if (r.foe === player) return { at: this.began.get(this.pair(m.id, player))?.by === player ? 'you_attacked' : 'attacking_you', other: null };
    const after = this.state.minds.find((o) => o !== m && this.run(o).foe === m.id && this.zoneOf(o) === this.zoneOf(m) && dist(o, m) < 900);
    const other = r.foe ? r.foe : after?.id ?? null;
    if (other) {
      const f = this.began.get(this.pair(m.id, other));
      const by = f && this.clock - f.t < 40 ? f.by : r.foe === other ? m.id : other;
      return { at: by === m.id ? 'attacking' : 'attacked', other };
    }
    const [me, enemy] = [this.host.fighter(m.id), this.host.threat(m.id)];
    if (me && enemy && dist(me, enemy) < 350) return { at: 'busy', other: null };
    if (m.after) return { at: m.after.how === 'scared' ? 'scared_off' : 'after_fight', other: null };
    return { at: m.shaken ? 'first_creature' : 'start', other: null };
  }

  /** Too busy for a conversation. */
  brush(m: Mind) {
    this.run(m).saidT = 0;
    this.say(m, 'busy', 2);
  }

  /** The player asks them to stop attacking somebody. They get asked once per fight. */
  /** They won't even stop to listen. */
  snub(m: Mind) {
    this.run(m).saidT = 0;
    this.say(m, 'away', 2);
  }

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
    this.record('peace', `${this.name(player)} talked ${this.name(m.id)} out of killing ${this.name(other)}.`, [player, m.id, other]);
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
    Object.assign(r, { flee: 0, tired: 90, deaf: null, before: null });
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
      if (!this.leave(m)) return;
      r.foe = null;
      if (!r.spot || this.host.dying(r.spot)) r.spot = this.host.refuge(m);
      r.dest = r.spot;
      return;
    }
    if (r.chat) {
      r.dest = null;
      return;
    }
    if (m.withPlayer) {
      const b = m.bonds[p.id];
      if (!b || b.relation === 'hostile') this.part(m, 'goodbye'); // anything less than that waits for the campfire
    }
    if (m.inside ? this.indoors(m, r) : this.combat(m, r)) return;
    if (r.flee > 0) return;
    if (this.lacking(m, r)) return;
    if (r.detour) {
      const body = this.state.bodies.find((x) => x.id === r.detour);
      if (!body || this.inspect(m, r, body)) r.detour = null;
      return;
    }
    const turning = this.turning(m);
    if (m.withPlayer === 'follows' && !turning) {
      if (!this.along(m)) m.inside = null;
      const d = dist(p, m);
      r.dest = p.zone === 'over' && d > 110 ? { x: p.x, y: p.y } : null;
      return;
    }
    // Whoever leads the player waits for them at the door.
    if (m.withPlayer === 'leads' && p.zone !== this.zoneOf(m)) {
      r.dest = null;
      return;
    }
    // The two of you got separated, so they come and get you.
    if (m.withPlayer === 'leads' && !m.inside && dist(p, m) > 900) {
      r.dest = { x: p.x, y: p.y };
      return;
    }
    const lead = m.party ? this.mind(m.party) : null;
    if (m.party && !turning) {
      if (!lead || lead.mad || !m.bonds[m.party] || m.bonds[m.party].relation === 'hostile') m.party = null;
      else {
        m.inside = lead.inside && dist(m, lead) < 260 ? lead.inside : null;
        r.dest = dist(m, lead) > 100 ? { x: lead.x, y: lead.y } : null;
        return;
      }
    }
    const s = m.plan[m.step];
    if (!s) {
      m.plan.push({ do: this.host.minutes() > 1260 ? 'bunker' : 'explore', who: null, why: null, about: null, what: null, outcome: null, line: '', reply: '', talk: null, says: null, until: null, count: 1 });
      while (m.plan.length > 12) {
        m.plan.shift();
        m.step--;
      }
      return;
    }
    const over = s.until !== null && this.host.minutes() >= s.until;
    if (!over && !this.act(m, r, s)) return;
    if (!this.leave(m)) return; // whoever tags along can't come right now, so they wait
    s.end ??= this.outcome(m, s, over);
    m.step++;
    Object.assign(r, { dest: null, spot: null, loot: null, count: 0, hold: 0, met: false });
  }

  /** Whether they are about to turn on somebody in the player's group while travelling with it. */
  private turning(m: Mind) {
    const s = m.plan[m.step];
    if (s?.do !== 'hunt' || !s.who || (s.until !== null && this.host.minutes() >= s.until)) return false;
    const group = this.band();
    return group.includes(m) && (s.who === this.host.player().id || group.some((o) => o.id === s.who));
  }

  /** How a step of the plan went, for the talk at night. */
  private outcome(m: Mind, s: Step, late: boolean): string {
    const r = this.run(m);
    if (s.do === 'hunt' || s.do === 'approach' || s.do === 'investigate') {
      if (s.do !== 'investigate' && s.who && !m.bonds[s.who]) return this.state.bodies.some((b) => b.id === s.who && b.by === m.id) ? 'Did it' : 'They were dead before it came to that';
      if (s.do === 'approach' && m.bonds[s.who!]?.relation === 'hostile') return 'By then they were enemies';
      if (late) return r.met ? 'Found them, but the moment was never right' : 'Never found them';
      return 'That worked out';
    }
    if (s.do === 'gather' && !r.count) return late ? 'There wasn\'t enough time for it' : 'There was nothing to be found';
    if (s.do === 'progress') return this.state.tower ? 'The tower is open now' : this.state.key === m.id ? 'Has the key now' : m.holder ? `Got as far as finding out that ${this.name(m.holder)} should have the key` : 'Got no further with it';
    return late && s.do !== 'explore' ? 'There wasn\'t enough time for it' : 'That worked out';
  }

  /** What became of everything they had planned for the day that is over. */
  private reviewOf(m: Mind): Review[] {
    if (m.mad || m.withPlayer === 'follows' || m.party) return []; // they went where the others went
    return m.plan.flatMap((s, i): Review[] => {
      const who = s.who ? this.name(s.who) : '';
      const what = s.do === 'gather' ? `find ${{ weapon: 'a weapon', food: 'food', water: 'water', lowest: 'supplies' }[s.what ?? 'lowest']}`
        : s.do === 'hunt' ? `kill ${who}` : s.do === 'investigate' ? `find out how ${who} died` : s.do === 'search' ? 'find out who is missing' : s.do === 'progress' ? 'get into the tower' : s.do === 'descend' ? 'go down into the depths'
        : s.do === 'approach' ? `talk to ${who}${{ murder: ' about a death', item: ' and ask for supplies', ally: ' and get them to join', pester: '', key: ' about the key to the tower' }[s.about ?? 'pester']}`
        : s.do === 'explore' && (s.count ?? 2) < 10 ? 'see more of this place' : null;
      if (!what) return [];
      return [{ what, how: s.end ?? (i < m.step ? 'That worked out' : i === m.step ? this.outcome(m, s, true) : 'Never got around to it'), dark: s.do === 'hunt' }];
    }).slice(0, 6);
  }

  /** Moves how much somebody wants to go their own way. */
  private loosen(m: Mind, by: number) {
    if (m.independence !== null) m.independence = clamp(m.independence + by, 0, 100);
  }

  // ---------- what the player knows and tried ----------

  /** The player got to hear something from somebody. */
  hear(by: string, text: string, about: string | null = null) {
    const { heard } = this.state;
    const day = this.host.day();
    const clip = text.replace(/\s+/g, ' ').trim();
    const said = clip.length > 320 ? `${clip.slice(0, 317)}...` : clip;
    if (heard.some((x) => x.by === by && x.text.startsWith(said) && (about || x.day === day))) return;
    heard.push({ day, by, text: said, about });
    if (heard.length > 140) heard.splice(Math.max(0, heard.findIndex((x) => !x.about)), 1);
  }
  /** What the player answered to the last thing somebody said. */
  replied(by: string, text: string) {
    const x = this.state.heard.filter((q) => q.by === by && q.day === this.host.day()).pop();
    if (x && !x.about && x.text.length < 420 && !x.text.includes(`"${text}"`)) x.text += ` The player answered: "${text}"`;
  }
  /** Whether somebody has already given this away to the player. */
  gaveAway(by: string, about: string) { return this.state.heard.some((x) => x.by === by && x.about === about); }

  /** Something the player's group tried today, for the talk at night. */
  tried(goal: Wish, text: string) {
    const { efforts } = this.state;
    const day = this.host.day();
    const same = efforts.find((e) => e.day === day && e.text === text);
    if (same) same.times++;
    else efforts.push({ day, goal, text, times: 1 });
    this.state.efforts = efforts.filter((e) => e.day >= day - 1).slice(-40);
  }

  /** Through a door. Whoever leads the player takes them along. False when they have to wait for them. */
  private enter(m: Mind, zone: string): boolean {
    if (m.withPlayer === 'leads' && !this.host.lead(m.id, zone)) return false;
    m.inside = zone;
    for (const o of this.state.minds) if (o.party === m.id) o.inside = zone;
    return true;
  }

  /** Back outside, together with the player if they lead them. False when they have to wait. */
  private leave(m: Mind): boolean {
    if (!m.inside) return true;
    if (m.withPlayer === 'leads' && this.host.player().zone === m.inside && !this.host.lead(m.id, null)) return false;
    for (const o of this.state.minds) if (o.party === m.id && o.inside === m.inside) o.inside = null;
    m.inside = null;
    return true;
  }

  /** Hunger, thirst, cold, heat or a mind close to giving out come before any plan. True while they deal with it. */
  private lacking(m: Mind, r: Run): boolean {
    if (m.inside) return false;
    const follows = m.withPlayer === 'follows' || !!m.party;
    if (!r.need) {
      if (this.clock < 5 || r.tired > 80) return false;
      const what = m.temp > 78 || m.water < 25 ? 'water' : m.temp < -78 ? 'warmth' : m.food < 25 && !m.foods ? 'food' : m.mind < 22 && !m.withPlayer && !m.noticed.includes(`rest:${this.host.day()}`) ? 'rest' : null;
      if (!what || m.noticed.includes(`gave up:${what}:${this.host.day()}`)) return false;
      // Somebody who follows only leaves for something close by.
      if (follows && (what === 'rest' || what === 'warmth' || !this.closeBy(m, what))) return false;
      r.need = { what, t: 0, count: r.count, hold: r.hold };
      Object.assign(r, { dest: null, spot: null, loot: null, count: 0, hold: 0, stuck: 0 });
      this.say(m, { water: 'I need water. Now.', food: 'I can\'t go on without food.', warmth: 'I have to get out of this cold.', rest: 'I need to sit down. Just for a moment.' }[what]);
    }
    const q = r.need;
    q.t += TICK;
    let done = q.t > 70;
    if (done) this.once(m, `gave up:${q.what}:${this.host.day()}`);
    else if (q.what === 'rest') {
      r.dest = null;
      if (q.t >= 14) {
        this.once(m, `rest:${this.host.day()}`);
        m.mind = Math.min(100, m.mind + 18);
        done = true;
      }
    } else if (q.what === 'warmth') {
      const { hexes } = this.over.hexes;
      r.spot ??= this.over.arrive.filter((_, i) => hexes[i].biome !== 'tundra' && hexes[i].biome !== 'white' && (this.host.story().gate || !this.over.sealed.has(i))).sort((a, b) => dist(a, m) - dist(b, m))[0] ?? null;
      r.dest = r.spot;
      done = !r.spot || m.temp > -45;
    } else done = this.gather(m, r, step('gather', { what: q.what }));
    if (done) {
      Object.assign(r, { dest: null, spot: null, loot: null, count: q.count, hold: q.hold, stuck: 0, need: null });
      return false;
    }
    return true;
  }

  private closeBy(m: Mind, what: 'food' | 'water') {
    if (what === 'water') return this.over.water.some((w) => dist(w.shallow, m) - blobRadius(w.shallow, angleTo(w.shallow, m)) < 500);
    const taken = this.host.taken();
    return this.over.loot.some((l) => l.item in FOODS && !taken.has(l.id) && dist(l, m) < 600);
  }

  /** Behind a door only somebody in the same room can be fought. */
  private indoors(m: Mind, r: Run) {
    const p = this.host.player();
    this.rummage(m, r);
    const here = this.host.fighter(m.id) && r.foe && (r.foe === p.id ? p.alive && p.zone === m.inside : this.host.fighter(r.foe));
    if (!here) r.foe = null;
    r.dest = null;
    return !!here;
  }

  /** Taking what they can use from the room they are in. */
  private rummage(m: Mind, r: Run) {
    r.room.t -= TICK;
    if (!m.inside || r.foe || r.room.t > 0) return;
    r.room.t = 4 + this.rng() * 4;
    const taken = this.host.taken();
    const loot = this.host.stock(m.inside).find((l) => !taken.has(l.id) && ((l.item in FOODS && m.foods < 3) || this.better(m, l.item as WeaponId)));
    if (!loot) return;
    taken.add(loot.id);
    if (loot.item in FOODS) m.foods++;
    else this.arm(m, loot.item as WeaponId);
  }

  /** How many people may see them attack somebody. Fools don't care, and the clever want nobody to know. */
  private audience(m: Mind) { return m.iq < 72 ? Infinity : m.iq < 90 ? 2 : m.iq < 115 ? 1 : 0; }

  /** Everyone who would see `m` do something to `id` right now, and might hold it against them. */
  private onlookers(m: Mind, id: string) {
    const target = this.people().find((o) => o.id === id);
    if (!target) return [];
    return this.people().filter((o) => {
      if (o.id === id || o.id === m.id || o.zone !== this.zoneOf(m) || this.madness(o.id)) return false;
      const b = this.mind(o.id)?.bonds;
      if (b && (b[id]?.relation === 'hostile' || (b[m.id]?.relation === 'ally' && b[id]?.relation !== 'ally'))) return false; // they'd be glad, or they'd keep quiet
      return [m, target].some((p) => dist(p, o) < SIGHT + 60 && (o.zone !== 'over' || this.sees(o, p)));
    });
  }

  /** Whether this is the moment to attack somebody. Defending themselves never has to wait. */
  dares(m: Mind, id: string): boolean {
    const o = this.mind(id);
    if (m.mad || this.madness(id) || (o && this.run(o).foe === m.id)) return true;
    const f = this.began.get(this.pair(m.id, id));
    if (f && this.clock - f.t < 40) return true;
    if (this.onlookers(m, id).length > this.audience(m)) return false;
    if (m.iq < 90) return true;
    // Anybody with some sense doesn't go at a sword with bare hands, or start a fight half dead.
    const theirs = this.people().find((x) => x.id === id)?.weapon ?? 'fists';
    return !(this.weapon(m) === 'fists' && m.taste[0] !== 'fists' && theirs !== 'fists') && m.hp >= (m.iq < 115 ? 45 : 65);
  }

  /** Follows somebody from a distance until the moment is right. True when it is. The less clever run out of patience. */
  private stalked(m: Mind, r: Run, id: string, at: Vec): boolean {
    if (r.bold === id || this.dares(m, id)) {
      r.stalk = null;
      return true;
    }
    if (r.stalk?.id !== id || this.clock - r.stalk.on > 30) r.stalk = { id, t: 0, on: this.clock };
    r.stalk.t += this.clock - r.stalk.on;
    r.stalk.on = this.clock;
    r.dest = dist(at, m) > 300 ? { x: at.x, y: at.y } : null;
    if (r.stalk.t < (m.iq < 90 ? 25 : m.iq < 115 ? 60 : 120)) return false;
    r.stalk = null;
    if (m.iq < 115) {
      r.bold = id;
      return true;
    }
    r.tired = 60; // not today, then. They'll try again later
    return false;
  }

  /** Fighting and running. True while it decides where they go. */
  private combat(m: Mind, r: Run) {
    const all = this.people().filter((o) => o.zone === 'over' && o.id !== m.id);
    r.foeT -= TICK;
    if (!r.foe && r.peace) return this.mediate(m, r);
    if (!r.foe && r.wait) return this.lurk(m, r);
    if (!r.foe && r.help) return this.rescue(m, r);
    // Whoever you scared off keeps their distance for the rest of the day.
    const fear = m.after?.how === 'scared' ? this.host.player().id : null;
    const bully = fear && !r.foe && r.flee <= 0 ? all.find((o) => o.id === fear && dist(o, m) < 260 && this.sees(m, o)) : null;
    if (bully) {
      this.escape(m, r, bully);
      r.flee = 5;
      this.say(m, 'away', 20);
      return true;
    }
    if (!r.foe && r.flee <= 0 && r.tired <= 0) {
      const near = all.filter((o) => o.id !== fear && m.bonds[o.id]?.relation === 'hostile' && dist(o, m) < 420 && this.sees(m, o)).sort((a, b) => dist(a, m) - dist(b, m))[0];
      if (near) {
        if (m.hp > 35 || m.bonds[near.id].aggression > 85) {
          if (!this.stalked(m, r, near.id, near)) return r.stalk !== null;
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
    r.dest = r.listen > 0 ? null : { x: foe.x, y: foe.y };
    if (r.listen > 0) return true;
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
    foe.hp -= (weapon === m.taste[0] ? FAR_POWER[weapon] + (weapon === 'fists' ? 4 : 1) : FAR_POWER[weapon]) * this.rng() * 1.6 * TICK * 2;
    this.hurt(id, m.id, !isGun(weapon) && weapon !== 'bow', foe);
    if (foe.hp > 0) {
      if (foe.hp < 35 && this.rng() < 0.05 / Math.max(1, this.heat())) {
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
    if (s.do === 'descend') return this.descend(m, r);
    if (s.do === 'investigate') {
      const body = this.state.bodies.find((b) => b.id === s.who);
      return !body || body.zone !== 'over' || !m.dead.includes(body.id) || body.examined.includes(m.id) || this.inspect(m, r, body);
    }
    if (s.do === 'search') return this.seek(m, r);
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
    if (d < 420) r.met = true;
    if (s.do === 'hunt') {
      const prey = this.name(s.who!);
      this.record('plot', `${this.name(m.id)} set out to kill ${prey}${s.why ? { justice: ', for what they had done', game: ' to get closer to winning', grudge: ' over a grudge' }[s.why] : ''}.`, [m.id], undefined, true);
      if (d < 420) {
        if (r.tired > 0) r.dest = d > 300 ? at : null;
        if (r.tired > 0 || !this.stalked(m, r, s.who!, at)) return false;
        const { relation } = m.bonds[s.who!];
        if (relation === 'ally' || relation === 'friendly') this.record('betrayal', `${this.name(m.id)} turned on ${prey}, who used to be on their side.`, [m.id, s.who!], this.spotOf(m));
        m.bonds[s.who!].relation = 'hostile';
        m.bonds[s.who!].aggression = Math.max(80, m.bonds[s.who!].aggression);
        if (this.turning(m)) { // the one thing nobody waits for the campfire with
          this.part(m, null);
          m.party = null;
        }
      }
      return false;
    }
    // Accusing somebody, asking for the key or setting a trap is best done without an audience.
    const secret = s.about === 'key' || s.about === 'murder' || s.outcome === 'accept_fight';
    if (secret && d < 420 && m.iq >= 90 && this.onlookers(m, s.who!).length > this.audience(m) && (r.hold += TICK) < 30) {
      r.dest = d > 300 ? at : null;
      return false;
    }
    if (d > 85) return false;
    r.dest = null;
    if (s.who === this.host.player().id) return this.host.approach(m.id, s);
    this.meet(m, this.mind(s.who!)!, s);
    return true;
  }

  /** Looks for whoever the dream says is dead. Starts where they last saw people, longest ago first. */
  private seek(m: Mind, r: Run): boolean {
    if (!missing(m, this.state.alive)) return true;
    const [next] = Object.entries(m.seen).filter(([id, s]) => m.bonds[id] && !r.given.has(`seen:${id}`) && this.now() - s.t > 120).sort((a, b) => a[1].t - b[1].t);
    if (!next) {
      this.wander(m, r);
      return false;
    }
    r.dest = { x: next[1].x, y: next[1].y };
    if (dist(m, r.dest) < 130 || r.stuck > 6) {
      r.given.add(`seen:${next[0]}`);
      r.stuck = 0;
    }
    return false;
  }

  /** Where somebody is, as far as this contestant can tell. Null when they have no idea. */
  private find(m: Mind, id: string): Vec | null {
    const o = this.people().find((x) => x.id === id);
    if (o && o.zone === 'over' && dist(o, m) < 1100 && this.reachable(m, o)) return { x: o.x, y: o.y };
    const last = m.seen[id];
    if (!last) return null;
    if (dist(last, m) > 150 && this.now() - last.t < 720 && this.run(m).stuck < 8 && this.reachable(m, last)) return { x: last.x, y: last.y };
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
      if (!this.env.standable(r.spot.x, r.spot.y) || !this.reachable(m, r.spot)) r.spot = { x: at.x, y: at.y };
    }
    r.dest = r.spot;
    if (dist(m, r.spot) > 130 && r.stuck < 5) return false;
    r.spot = null;
    r.stuck = 0;
    return true;
  }

  private gather(m: Mind, r: Run, s: Step): boolean {
    const armed = m.taste[0] === 'fists' || m.slots.some((x) => x.id !== 'fists' && (!isGun(x.id) || x.ammo > 0));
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
        }).filter((q) => this.reachable(m, q) && !r.given.has(`shore:${Math.round(q.x / 400)}:${Math.round(q.y / 400)}`)).sort((a, b) => dist(a, m) - dist(b, m));
        if (!shores.length) return true;
        r.spot = shores[0];
      }
      r.dest = r.spot;
      const wet = this.env.depth(m.x, m.y) > 0;
      if (!wet && dist(m, r.spot) > 70) {
        if (r.stuck < 5) return false;
        if (dist(m, r.spot) > 200) { // no way down to it, so another one
          r.given.add(`shore:${Math.round(r.spot.x / 400)}:${Math.round(r.spot.y / 400)}`);
          Object.assign(r, { spot: null, stuck: 0 });
          return false;
        }
      }
      m.water = 100;
      m.temp = Math.min(m.temp, 0);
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
    const rank = (id: WeaponId) => {
      const i = m.taste.indexOf(id);
      return i >= 0 ? i : m.taste.includes('fists') || id === 'fists' ? 99 : 50 - RANK.indexOf(id);
    };
    const mine = m.slots[1] && m.slots[1].ammo > 0 ? m.slots[1].id : m.slots[0].id;
    return rank(w) < rank(mine);
  }

  /** One weapon at a time. Whatever they had stays behind for somebody else. */
  private arm(m: Mind, w: WeaponId) {
    const slot = { id: w, ammo: isGun(w) ? { pistol: 6, shotgun: 3, rifle: 3 }[w] : 0 };
    const { x, y } = this.host.fighter(m.id) ?? m;
    this.host.drop(m.slots, { x, y, zone: this.zoneOf(m) });
    m.slots.splice(0, m.slots.length, ...(isGun(w) ? [{ id: 'fists' as const, ammo: 0 }, slot] : [slot]));
    const f = this.host.fighter(m.id);
    if (f) f.slot = m.slots.length - 1;
    if (m.withPlayer === 'follows') this.did('weapon');
  }

  private bunker(m: Mind, r: Run, s: Step) {
    if (m.inside) {
      r.count += TICK;
      if (m.withPlayer === 'leads') return r.count > 14 && this.host.minutes() < 1260; // a short stop
      return s.until === null && r.count > 180;
    }
    if (m.withPlayer === 'leads' && this.host.minutes() < 1260 && !r.spot && !this.once(m, `stop:${this.host.day()}:${Math.floor(this.host.minutes() / 180)}`)) return true;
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
      const zone = this.over.portals.find((p) => p.id === r.loot)?.zone;
      if (zone && this.enter(m, zone)) {
        r.count = 0;
        if (m.withPlayer === 'leads') this.say(m, this.host.minutes() > 1200 ? 'We stay in here for the night.' : 'Let\'s get off our feet for a moment, and see what\'s in here.');
      }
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
      this.record('key', `${this.name(m.id)} dropped the wall around downtown.`, [m.id], this.spotOf(m));
      return false;
    }
    if (m.inside) return this.climb(m, r);
    const tower = this.over.portals.find((p) => this.over.buildings.get(p.zone.split(':')[1])?.kind === 'tower');
    if (this.state.tower && tower) {
      if (m.noticed.includes('climbed')) return true;
      const there = go(tower, 70);
      if (there) this.enter(m, tower.zone);
      return there === null;
    }
    if (this.state.key !== m.id) {
      if (story.keyAt?.zone !== 'over') return this.seekKey(m, r);
      const there = go(story.keyAt, 50);
      if (there === null) return true;
      if (!there) return false;
      story.keyAt = null;
      this.state.key = m.id;
      this.note(m, 'Picked up the key to the tower.', 7);
      this.record('key', `${this.name(m.id)} picked up the key to the tower.`, [m.id], this.spotOf(m));
      return false;
    }
    if (!tower) return true;
    const there = go(tower, 70);
    if (!there) return there === null;
    this.state.tower = true;
    this.note(m, 'Unlocked the tower.', 7);
    this.record('key', `${this.name(m.id)} unlocked the tower.`, [m.id], this.spotOf(m));
    this.enter(m, tower.zone);
    return false;
  }

  /** Up the stairs of the tower, and whatever comes after that. True once they are done up there. */
  private climb(m: Mind, r: Run): boolean {
    r.hold += TICK;
    const [kind, id, floor] = m.inside!.split(':');
    if (kind !== 'in' || this.over.buildings.get(id)?.kind !== 'tower') return true;
    if (floor !== 'top') {
      if (r.hold > 14 && this.enter(m, `in:${id}:top`)) r.hold = 0;
      return false;
    }
    if (r.hold < 12) return false;
    r.hold = 0;
    if (this.once(m, 'climbed')) {
      this.record('key', `${this.name(m.id)} reached the top of the tower.`, [m.id]);
      this.strain(m, 8);
      if (this.host.day() >= SUMMON_DAY) {
        this.note(m, 'Reached the top of the tower. Something enormous in the clouds noticed them.', 9);
        this.host.summon(m.id);
      } else this.note(m, 'Reached the top of the tower and saw the whole place from above. Something moved in the clouds, and they fled back down before it noticed them.', 8);
    }
    return true;
  }

  /** The grate is open. Down to the very bottom, where this ends. */
  private descend(m: Mind, r: Run): boolean {
    if (!this.host.story().opened) return true;
    if (m.inside) {
      const at = /^depths:(\d)$/.exec(m.inside);
      if (!at) {
        this.leave(m);
        return false;
      }
      r.hold += TICK;
      if (at[1] === '3' || r.hold < 22 || !this.enter(m, `depths:${Number(at[1]) + 1}`)) return false;
      r.hold = 0;
      if (at[1] === '2') {
        this.note(m, 'Reached the bottom of the depths.', 9);
        this.record('event', `${this.name(m.id)} reached the bottom of the depths.`, [m.id]);
      }
      return false;
    }
    const door = this.over.portals.find((p) => p.id === 'depths');
    if (!door || r.stuck > 12) return true;
    r.dest = { x: door.x, y: door.y };
    if (dist(m, door) > 75 || !this.enter(m, 'depths:1')) return false;
    Object.assign(r, { hold: 0, dest: null });
    this.note(m, 'Went down into the depths.', 8);
    this.record('event', `${this.name(m.id)} went down into the depths.`, [m.id], this.spotOf(m));
    return false;
  }

  /** The way out is open, and everybody drops what they were doing. The ones who like somebody go and get them first. */
  rush() {
    for (const m of this.state.minds) {
      if (m.mad || m.plan.some((s) => s.do === 'descend')) continue;
      const dear = Object.entries(m.bonds).filter(([, b]) => b.relation === 'ally' || b.relation === 'friendly' || (b.trust >= 58 && b.guilt < 30)).sort((a, b) => b[1].attachment + b[1].trust - a[1].attachment - a[1].trust)[0];
      const next = [...(dear ? [step('approach', { who: dear[0], about: 'ally', until: this.host.minutes() + 150 })] : []), step('descend')];
      m.plan.splice(m.step, m.plan.length, ...next);
      Object.assign(this.run(m), { dest: null, spot: null, loot: null, count: 0, hold: 0 });
      this.leave(m);
      this.note(m, 'The way down into the depths opened. It might be the way out.', 8);
    }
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
    const ask: Step = { do: 'approach', who: next.id, why: null, about: 'key', what: null, outcome: null, line: '', reply: '', talk: null, says: null, until: null, count: null };
    if (next.id === this.host.player().id) {
      r.hold += TICK;
      if (!this.host.approach(m.id, ask) && r.hold < 20) return false; // you're busy
      r.hold = 0;
    } else this.meet(m, this.mind(next.id)!, ask);
    this.once(m, `key?:${next.id}:${day}`);
    return false;
  }

  /** The player asks about the key. Only somebody who trusts them says anything useful. Everyone else dodges, or lies. */
  askKey(m: Mind): { line: string; gives: boolean } {
    const player = this.host.player().id;
    const b = m.bonds[player];
    const trust = b?.trust ?? 0;
    const close = b?.relation === 'ally' || (b?.relation === 'friendly' && trust >= 60);
    if (b && !close && this.once(m, `nosy:${this.host.day()}`)) {
      nudge(b, { trust: -3 });
      this.note(m, `${this.name(player)} asked who has the key to the tower.`, 3);
    }
    const lie = (truth: string) => {
      this.hear(m.id, 'that they don\'t know who has the key to the tower. That was a lie', 'key:lie');
      this.record('lie', `${this.name(m.id)} told ${this.name(player)} they knew nothing about the key. ${truth}`, [m.id]);
      return { line: m.lines.key_unknown, gives: false };
    };
    if (this.state.key === m.id) {
      if (b?.relation === 'ally' && trust >= 65) {
        this.state.key = null;
        this.note(m, `Gave ${this.name(player)} the key to the tower.`, 7);
        this.record('key', `${this.name(m.id)} gave ${this.name(player)} the key to the tower.`, [m.id, player]);
        return { line: 'I do. Here, you take it. I trust you with it more than I trust myself.', gives: true };
      }
      const again = this.gaveAway(m.id, `key:${m.id}`);
      if (close) this.hear(m.id, 'that they have the key to the tower themselves', `key:${m.id}`);
      if (close && again) return { line: 'You know I have it. And you know my answer. Not yet.', gives: false };
      if (close) return { line: 'I have it, yes. But I\'m not handing it to just anyone. Stick with me for a while, and we\'ll see.', gives: false };
      return lie('They were carrying it.');
    }
    if (!m.holder) return { line: trust < 35 ? m.lines.key_dodge : m.lines.key_unknown, gives: false };
    if (!close) return { line: m.lines.key_dodge, gives: false };
    const holder = this.name(m.holder);
    const again = this.gaveAway(m.id, `key:${m.holder}`);
    const tell = () => {
      this.hear(m.id, `that ${holder} has the key to the tower${m.dead.includes(m.holder!) ? ', and that it should still be on the body' : ''}`, `key:${m.holder}`);
      this.tried('tower', `found out from ${this.name(m.id)} that ${holder} has the key to the tower`);
    };
    if (m.dead.includes(m.holder)) {
      if (again) return { line: `Like I said, ${holder} had it. It should still be on the body.`, gives: false };
      tell();
    }
    if (m.dead.includes(m.holder)) return { line: `${holder} had it. I'd check the body, if you can stomach it.`, gives: false };
    // Nobody points a finger at a friend unless you mean more to them.
    const theirs = m.bonds[m.holder];
    if (theirs && (theirs.relation === 'ally' || theirs.attachment >= 35) && theirs.attachment >= (b?.attachment ?? 0)) return lie(`They were protecting ${holder}.`);
    if (again) return { line: `I told you, ${holder} has it. As far as I know, nothing has changed.`, gives: false };
    tell();
    return { line: `${holder} has it. I saw it on them. You didn't hear that from me.`, gives: false };
  }

  /** One contestant walks up to another. How it goes was decided this morning, unless things have changed since. */
  meet(m: Mind, o: Mind, s: Step) {
    const [mine, theirs] = [m.bonds[o.id], o.bonds[m.id]];
    if (!mine || !theirs) return;
    if (o.mad) {
      this.note(m, `Tried to talk to ${this.name(o.id)}, but nothing gets through to them anymore.`, 5);
      s.end = 'Nothing gets through to them anymore';
      return;
    }
    const likes = theirs.trust - theirs.guilt * 0.6 - theirs.aggression * 0.4 > 28;
    let how = s.outcome ?? (theirs.relation === 'hostile' ? 'refuse_fight' : likes ? 'accept' : 'refuse');
    if (theirs.relation === 'hostile') how = 'refuse_fight';
    const has = this.state.key === o.id;
    if (s.about === 'key') {
      // Nobody gives it away lightly, and somebody who hasn't got it can only say so.
      if (!s.outcome && how !== 'refuse_fight') how = (has ? theirs.trust > 62 && theirs.aggression < 40 : likes) ? 'accept' : 'refuse';
    }
    // A name is a secret too. It takes more than being polite to get one.
    const knows = !has && !!o.holder && o.holder !== m.id;
    const tells = knows && how.startsWith('accept') && (theirs.relation === 'ally' || theirs.trust >= 60);
    const yes = how.startsWith('accept');
    const told = has ? (yes ? 'Here. Open it for all of us.' : 'It\'s mine. Back off.') : tells && o.holder ? `${this.name(o.holder)} has it.` : 'I don\'t have it.';
    const pick = <T>(list: readonly T[]) => list[Math.floor(this.rng() * list.length)];
    const victim = s.about === 'murder' ? this.topicOf(m) : null;
    const own = s.says?.filter((l) => l.who === m.id || l.who === o.id) ?? [];
    const lines = own.length > 1 ? own : chatter(s.about, { day: this.host.day(), line: s.line, reply: s.reply || (s.about === 'key' ? told : ''), yes, cold: mine.aggression > 45, victim: victim?.name ?? null, weapon: victim?.weapon ?? null, pick })
      .map((text, i) => ({ who: i % 2 ? o.id : m.id, text }));
    // Where the player can hear them, they really talk. Everywhere else only the outcome matters.
    const [f, g] = [this.host.fighter(m.id), this.host.fighter(o.id)];
    if (f && g && dist(f, this.host.player()) < 750 && !this.host.threat(m.id) && !this.host.threat(o.id) && !this.run(o).foe && !this.run(o).chat) {
      this.run(m).chat = o.id;
      this.run(o).chat = m.id;
      this.chats.push({ a: m.id, b: o.id, lines, i: 0, t: 0, done: () => this.agree(m, o, s, { how, has, knows, tells }) });
      return;
    }
    this.say(m, s.line || lines[0].text, 3);
    this.say(o, s.reply || lines[1].text, 3);
    this.agree(m, o, s, { how, has, knows, tells });
  }

  /** The death somebody wants to talk about: the last one they know of that a person did. */
  topicOf(m: Mind): { id: string; name: string; weapon: string | null } | null {
    const body = [...this.state.bodies].reverse().find((b) => m.dead.includes(b.id) && b.by !== m.id && !(b.own && !b.misled.includes(m.id)));
    if (!body) return null;
    return { id: body.id, name: this.name(body.id), weapon: m.cases.find((c) => c.victim === body.id)?.weapon ?? null };
  }

  /** What comes of it when one contestant has talked to another. */
  private agree(m: Mind, o: Mind, s: Step, { how, has, knows, tells }: { how: string; has: boolean; knows: boolean; tells: boolean }) {
    const [mine, theirs] = [m.bonds[o.id], o.bonds[m.id]];
    if (!mine || !theirs) return;
    const yes = how.startsWith('accept');
    s.end = s.about === 'key' ? (has && yes ? `${this.name(o.id)} handed the key over` : tells ? `${this.name(o.id)} said that ${this.name(o.holder!)} has it` : `${this.name(o.id)} said they didn't have it, or wouldn't give it away`) : yes ? `${this.name(o.id)} agreed` : `${this.name(o.id)} refused`;
    if (s.about === 'key' && knows && !tells) this.record('lie', `${this.name(o.id)} knew that ${this.name(o.holder!)} had the key, and kept it from ${this.name(m.id)}.`, [o.id, m.id], this.spotOf(o));
    if (s.about === 'key' && ((has && !how.startsWith('accept')) || (knows && !tells)) && this.seesThrough(m, o.id)) {
      nudge(mine, { trust: -12 });
      this.note(m, `Could tell that ${this.name(o.id)} was hiding something about the key to the tower.`, 6);
    }
    this.note(m, `Approached ${this.name(o.id)} (${s.about ?? 'pester'}). ${yes ? 'They agreed' : 'They refused'}.`, 4);
    this.note(o, `${this.name(m.id)} approached them (${s.about ?? 'pester'}). They ${yes ? 'agreed' : 'refused'}.`, 4);
    for (const b of [mine, theirs]) nudge(b, yes ? { trust: 8, attachment: 7 } : { trust: -6 });
    if (yes && s.about === 'ally') {
      this.ally(m, o.id);
      this.ally(o, m.id);
      // One of them joins the other's group, unless they are in the same one already.
      if (this.head(m) !== this.head(o)) {
        const group = this.band();
        if (!group.includes(o)) o.party = m.id;
        else if (!group.includes(m) && m.bonds[this.host.player().id]?.relation !== 'hostile') {
          this.once(m, `joined:${this.host.day()}`);
          m.party = o.id;
          this.host.tell(`${this.name(m.id)} joins your group`);
        }
      }
    }
    // Somebody to talk to is worth a lot out here.
    if (yes) for (const x of [m, o]) if (this.once(x, `company:${this.host.day()}`)) x.mind = Math.min(100, x.mind + 5);
    if (yes && s.about === 'item') this.sway(m, 2);
    if (yes && s.about === 'item' && o.foods > 0) {
      o.foods--;
      m.foods++;
    }
    if (s.about === 'key') {
      if (has && yes) {
        this.state.key = m.id;
        m.holder = null;
        this.note(m, `${this.name(o.id)} gave them the key to the tower.`, 8);
        this.record('key', `${this.name(o.id)} gave ${this.name(m.id)} the key to the tower.`, [o.id, m.id], this.spotOf(m));
        this.note(o, `Gave ${this.name(m.id)} the key to the tower.`, 6);
      } else if (has) {
        m.holder = o.id;
        nudge(mine, { aggression: 14 });
      } else if (m.holder === o.id) m.holder = null;
      else if (tells) m.holder = o.holder;
    }
    if (s.about === 'murder') nudge(mine, { guilt: yes ? -10 : 14 });
    if (how.endsWith('fight')) {
      const starter = how === 'accept_fight' ? m : o; // a betrayal, or an answer
      const target = starter === m ? o : m;
      starter.bonds[target.id].relation = 'hostile';
      starter.bonds[target.id].aggression = Math.max(80, starter.bonds[target.id].aggression);
      m.party = m.party === o.id ? null : m.party;
      o.party = o.party === m.id ? null : o.party;
      if (starter === o || this.dares(m, o.id)) this.fight(starter, target.id); // or they wait for a better moment
    }
  }

  // ---------- moving ----------

  /** Asks for a path when the destination has moved away from where the current one leads. */
  private route(m: Mind, r: Run) {
    if (m.mad === 'run' && !r.dest) return; // straight ahead
    if (m === this.self && this.over.hexes.at(m.x, m.y)?.biome === 'white') {
      // Only the player ever gets in here, so the paths don't cover it. The closest way out will do.
      const { hexes } = this.over.hexes;
      const out = this.over.arrive.filter((_, i) => hexes[i].biome !== 'white' && (this.host.story().gate || !this.over.sealed.has(i))).sort((a, b) => dist(a, m) - dist(b, m))[0];
      Object.assign(r, { search: null, aim: null, path: out ? [{ ...out }] : [] });
      return;
    }
    if (dist(m, r.was) < 6 && r.dest && !r.search) r.stuck += TICK;
    else if (r.dest) r.stuck = Math.max(0, r.stuck - TICK * 2);
    r.was = { x: m.x, y: m.y };
    // Shuffling back and forth on one spot isn't getting anywhere either.
    if (!r.dest || m.inside || !r.mark.to || dist(r.mark.to, r.dest) > 200 || dist(m, r.mark) > 110) r.mark = { x: m.x, y: m.y, t: 0, to: r.dest && { ...r.dest } };
    else if (dist(m, r.dest) > 70 && !r.search && (r.mark.t += TICK) > 4) r.stuck = Math.max(r.stuck, r.mark.t);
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

  /** Whether there can be a way to a spot from here: not in the white, off the map, in a hole or behind the wall of light. */
  private reachable(m: Vec, p: Vec) {
    const hex = this.over.hexes.at(p.x, p.y);
    if (!hex || hex.biome === 'white' || this.host.danger(p)) return false;
    return !this.env.walled || this.over.sealed.has(hex.index) === this.over.sealed.has(this.over.hexes.locate(m.x, m.y).hex.index);
  }

  /** A walk with nothing in the way: no walls, and no corner of the white, the wall of light or the edge of the map. */
  private straight(a: Vec, b: Vec) {
    if (!this.env.clear(a, b)) return false;
    const shut = (p: Vec) => {
      const hex = this.over.hexes.at(p.x, p.y);
      // Swimming too close to a sinkhole means never getting out again.
      return !hex || hex.biome === 'white' || this.over.sinkholes.some((s) => dist(s, p) < s.r * 0.75) ? null : this.env.walled && this.over.sealed.has(hex.index);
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
    const m = this.self?.id === id ? this.self : this.mind(id)!;
    const r = this.run(m);
    const f = brain.me;
    if (r.listen > 0) return idleIntent(f.facing);
    if (r.chat) {
      const other = this.host.fighter(r.chat);
      return idleIntent(other ? angleTo(f, other) : f.facing);
    }
    const enemy = this.host.threat(id) ?? (r.help ? this.host.threat(r.help.id) : null);
    const foe = r.foe === this.host.player().id || (r.foe && r.flee <= 0) ? this.target(r.foe!, world) : null;
    // Somebody on a rampage doesn't tell people and creatures apart.
    const prey = m.mad !== 'rampage' ? null : world.fighters.filter((o) => o !== f && o.state !== 'dead' && !o.hidden && dist(o, f) < 520 && world.sees(f, o)).sort((a, b) => dist(a, f) - dist(b, f))[0] ?? null;
    const mark = m.mad ? prey : foe && (!enemy || dist(foe, f) < dist(enemy, f) + 120) ? foe : enemy;
    // Whoever follows you fights by your side. They don't let a fight drag them away from you.
    const lead = this.host.player();
    const strayed = m.withPlayer === 'follows' && !m.mad && !r.foe && !m.inside && lead.alive && dist(lead, f) > (r.regroup ? 170 : 300);
    r.regroup = strayed;
    const free = !strayed || f.state !== 'idle' || (!!mark && dist(mark, f) < 60);
    if (mark && free && (r.flee <= 0 || prey) && dist(mark, f) < 520 && world.sees(f, mark)) {
      r.strike = 0;
      brain.alert = true;
      brain.home = null;
      brain.hasToken = true;
      if (mark !== foe && !m.mad) this.cover(m, r, mark);
      return brain.think(world, mark, [], dt);
    }
    const out = idleIntent(f.facing);
    let to: Vec | null = null;
    if (strayed || (m.withPlayer === 'follows' && !r.foe && !r.detour && !r.peace && !r.wait && !r.help)) {
      const p = this.host.player();
      if (dist(p, f) > 100) {
        // Outside there are places nobody follows into. They wait at the edge of those instead of running into it.
        const out = !m.inside;
        const can = (q: Vec) => !!world.env?.clear(f, q) && (!out || this.straight(f, q));
        to = can(p) ? p : null;
        for (let i = trail.length - 1; !to && i >= 0; i--) if (dist(trail[i], f) > 30 && can(trail[i])) to = trail[i];
        while (!to && r.path.length && dist(f, r.path[0]) < 34) r.path.shift();
        to ??= r.path[0] ?? (out && !this.reachable(f, p) ? null : p);
      }
    } else if (m.inside) to = this.roam(r, f, world, dt);
    else {
      while (r.path.length && dist(f, r.path[0]) < (r.path.length > 1 ? 34 : 18)) r.path.shift();
      if (r.path.length > 1 && r.stuck < 1 && this.rng() < 0.05 && this.straight(f, r.path[1])) r.path.shift();
      to = r.path[0] ?? null;
    }
    if (!to) return out;
    out.aim = angleTo(f, to);
    const ahead = { x: f.x + Math.cos(out.aim) * 50, y: f.y + Math.sin(out.aim) * 50 };
    if (!m.inside && m.mad !== 'run' && this.host.danger(ahead) && !this.host.danger(f)) {
      r.aim = null; // ask for another way
      return out;
    }
    // A little sideways when something is in the way.
    const slip = r.stuck > 0.6 ? Math.sin(this.clock * 3 + f.id) * 1.2 : 0;
    const hurry = r.flee > 0 || r.foe || m.mad || m.withPlayer === 'follows' ? 1 : 0.8;
    out.mx = Math.cos(out.aim + slip) * hurry;
    out.my = Math.sin(out.aim + slip) * hurry;
    return out;
  }

  /** Looking around a room, a few steps at a time. */
  private roam(r: Run, f: Fighter, world: World, dt: number): Vec | null {
    const { room } = r;
    room.t -= dt * 0.2;
    if (room.to && dist(f, room.to) > 14 && this.rng() > 0.004) return room.to;
    room.to = null;
    if (this.rng() > (this.host.minutes() > 1200 ? 0.005 : 0.03)) return null; // stands still for a moment, and longer at night
    const a = this.rng() * Math.PI * 2;
    const d = 60 + this.rng() * 140;
    const q = { x: f.x + Math.cos(a) * d, y: f.y + Math.sin(a) * d };
    if (world.env?.clear(f, q)) room.to = q;
    return room.to;
  }

  /** Fighting a creature for the player's sake, and saying so. */
  private cover(m: Mind, r: Run, enemy: Fighter) {
    const p = this.host.player();
    if (r.covering > 0 || r.foe === p.id || (r.help?.id !== p.id && this.host.threat(p.id) !== enemy)) return;
    r.covering = 14;
    this.speak(m, this.once(m, `cover:${this.host.day()}`) ? 'assist' : 'cover');
    this.host.tell(`${this.name(m.id)} is helping you`);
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
    if (this.madness(a) === 'rampage') return false;
    if (m) return this.run(m).foe !== b;
    const o = this.mind(b);
    if (a !== player || !o || o.mad === 'rampage' || this.run(o).foe === player) return false;
    const mine = (x: Mind) => !!x.withPlayer || x.bonds[player]?.relation === 'ally';
    if (mine(o)) return true;
    if (o.mad || o.bonds[player]?.relation === 'hostile') return false;
    // Anybody else is safe from a stray swing, unless they are in a fight with somebody on your side.
    return !this.state.minds.some((x) => x !== o && !x.mad && mine(x) && (this.run(x).foe === b || this.run(o).foe === x.id));
  }

  /** What they are up to, for the pause screen and for tests. */
  doing(m: Mind) {
    const r = this.run(m);
    return r.flee > 0 ? 'running away' : r.foe ? `fighting ${this.name(r.foe)}` : r.detour ? 'looking at a body' : m.withPlayer ? 'with you' : m.party ? `following ${this.name(m.party)}` : m.plan[m.step]?.do ?? 'nothing';
  }

  /** The same in plain words, for whoever is watching. */
  status(m: Mind): string {
    const r = this.run(m);
    const s = m.plan[m.step];
    const who = s?.who ? this.name(s.who) : 'somebody';
    if (m.mad) return m.mad === 'rampage' ? (r.foe ? `insane, attacking ${this.name(r.foe)}` : 'insane, looking for a victim') : m.mad === 'run' ? 'insane, running for the edge' : 'not responding to anybody';
    if (r.flee > 0) return 'running away';
    if (r.foe) return `fighting ${this.name(r.foe)}`;
    if (r.stalk && this.clock - r.stalk.on < 2) return `following ${this.name(r.stalk.id)}, waiting for the right moment`;
    if (r.peace) return 'breaking up a fight';
    if (r.help) return `helping ${this.name(r.help.id)}`;
    if (r.wait) return 'watching a fight from afar';
    if (r.chat) return `talking to ${this.name(r.chat)}`;
    if (r.need) return { food: 'desperate for food', water: 'desperate for water', warmth: 'trying to get warm', rest: 'pulling themselves together' }[r.need.what];
    if (r.detour) return 'looking at a body';
    if (m.inside?.startsWith('depths')) return 'down in the depths';
    if (m.party) return `following ${this.name(m.party)}`;
    if (m.inside) return 'hiding indoors';
    if (!s) return 'thinking';
    return {
      investigate: 'examining a body', hunt: `hunting ${who}`, gather: s.what === 'lowest' || !s.what ? 'looking for supplies' : `looking for ${s.what === 'weapon' ? 'a weapon' : s.what}`,
      explore: 'exploring', approach: `looking for ${who} to talk`, progress: 'trying to get into the tower', bunker: 'looking for a place to hide', search: 'searching for a body', descend: 'heading down into the depths',
    }[s.do];
  }

  // ---------- questions about the dead ----------

  /** The deaths the player can bring up with somebody today. */
  askable(m: Mind): string[] {
    return this.state.known.filter((v) => v !== m.id && this.questions(m, v).length > 0);
  }
  /** Whether the player watched them kill somebody. There is nothing left to deny then. */
  caught(m: Mind, victim: string) {
    const body = this.state.bodies.find((b) => b.id === victim);
    return body?.by === m.id && body.saw.includes(this.host.player().id);
  }
  questions(m: Mind, victim: string): Question[] {
    const player = this.host.player().id;
    const body = this.state.bodies.find((b) => b.id === victim);
    if (this.caught(m, victim)) return m.noticed.includes(`ask:${this.host.day()}:${victim}:accused`) ? [] : ['accused'];
    const all: Question[] = body?.examined.includes(player) && body.weapon && body.weapon !== 'fists' && !body.bones ? ['where', 'who', 'weapon', 'accused'] : ['where', 'who', 'accused'];
    return all.filter((q) => !m.noticed.includes(`ask:${this.host.day()}:${victim}:${q}`));
  }

  /** What somebody says about a death. It may be the truth, a dodge or a lie. `shock` is set when they hear about it for the first time. */
  question(m: Mind, victim: string, q: Question): { says: string; shock: string | null; fight: boolean } {
    const player = this.host.player().id;
    const name = this.name(victim);
    const b = m.bonds[player];
    const body = this.state.bodies.find((x) => x.id === victim);
    const written = m.answers[victim]?.[q];
    let shock: string | null = null;
    this.once(m, `ask:${this.host.day()}:${victim}:${q}`);
    if (m.bonds[victim]) {
      const loss = this.mourn(m, victim);
      this.note(m, `${this.name(player)} told them that ${name} is dead.`, loss > 50 ? 8 : 6);
      shock = loss > 50 ? `${name}? No. No, you're lying. ...You're not lying.` : `${name} is dead? I didn't know.`;
    }
    const did = !!body && body.by === m.id;
    const saw = !!body?.saw.includes(m.id) && !did;
    const close = !!b && (b.relation === 'ally' || b.relation === 'friendly' || b.trust >= 55);
    const lie = (text: string) => {
      this.record('lie', `${this.name(m.id)} lied to ${this.name(player)} about the death of ${name}.`, [m.id]);
      return text;
    };
    const caught = this.caught(m, victim);
    const tell = (): string => {
      if (caught) {
        const nerve = this.nerve(m);
        const pick = (list: string[]) => list[Math.floor(this.rng() * list.length)];
        if (m.moral < 25) return pick(['You saw it. So you know what happens to people who get in my way.', 'Yes. And I slept fine. Only four of us get out, did you forget?']);
        if (nerve < 45) return pick([`I know what you saw. I know. I keep seeing ${name}'s face. Please don't look at me like that.`, 'I... I didn\'t plan it. It was them or me. You have to believe me.']);
        if (m.moral > 60) return pick([`I won't insult you by denying it. I killed ${name}. I have to live with that, however long that is.`, 'You were there. I don\'t have an excuse for you. I\'m still looking for one myself.']);
        return pick(['You saw it, so why ask? It was going to be one of us.', `Yes, I did it. ${name} would have done the same to me, sooner or later.`]);
      }
      const suspect = Object.entries(m.bonds).filter(([id, x]) => id !== victim && x.guilt >= 30).sort((x, y) => y[1].guilt - x[1].guilt)[0]?.[0] ?? null;
      if (q === 'where') {
        const place = body?.places[m.id];
        if (did) return lie(`Far away from there. ${this.nerve(m) < 45 ? 'Why? Why are you asking me that?' : 'Next question.'}`);
        if (saw) return close ? 'I was there. I saw it happen. I wish I hadn\'t.' : 'Close enough to wish I\'d been somewhere else.';
        return place ? `Around then? I was ${place}, I think. Nobody was with me who could tell you.` : 'I couldn\'t tell you. The hours run together out here.';
      }
      if (q === 'weapon') {
        const armed = body?.weapon;
        if (did) return lie(`A ${armed}? Plenty of people carry one of those.`);
        const holder = this.people().find((o) => o.id !== m.id && o.id !== player && o.weapon === armed && m.seen[o.id]);
        if (this.weapon(m) === armed) return `I carry one too, yes. That doesn't make me the one who used it.`;
        return holder && (close || m.bonds[holder.id]?.relation === 'hostile') ? `A ${armed}. ${this.name(holder.id)} has one. I'm not saying anything. I'm just telling you.` : `A ${armed}? I haven't seen anybody with one lately.`;
      }
      if (q === 'accused') {
        if (did && (m.moral < 25 || this.nerve(m) > 78)) return 'And if I did? What are you going to do about it?';
        if (did) return lie('Me? You have no idea what you\'re talking about. Drop it.');
        return b && b.trust >= 60 ? 'You really think that? After everything? It wasn\'t me.' : 'Careful. Say that to the wrong person and you\'re next. It wasn\'t me.';
      }
      if (!body) return 'I only know that they\'re gone.';
      if (did) return lie(suspect && suspect !== player ? `If I had to guess? ${this.name(suspect)}.` : 'How should I know? It could have been anybody.');
      if (body.own && (saw || body.examined.includes(m.id)) && !body.misled.includes(m.id)) return 'Nobody. They did it to themselves.';
      if (!body.by && (saw || body.examined.includes(m.id))) return 'No person did that. One of those things got them.';
      if (saw && body.by === player) return 'You did. I was there. Why would you even ask me that?';
      if (saw && body.by) {
        const friend = m.bonds[body.by]?.relation === 'ally' || (m.bonds[body.by]?.attachment ?? 0) > (b?.attachment ?? 0) + 25;
        if (friend) return lie('It was over so fast. I didn\'t see a face.');
        return close || (b?.trust ?? 0) >= 40 ? `It was ${this.name(body.by)}. I saw it with my own eyes.` : 'I know who it was. I just don\'t know if I should tell you.';
      }
      if (suspect === player) return close ? 'I don\'t want to think it was you.' : 'Honestly? I thought it was you.';
      return suspect && (b?.trust ?? 0) >= 35 ? `I can't prove it. But I don't like the way ${this.name(suspect)} has been acting.` : 'I don\'t know. I look at everybody differently now.';
    };
    const says = written || tell();
    if (written && did && !caught) lie('');
    this.hear(m.id, `when asked ${{ where: 'where they were', who: 'who did it', weapon: 'about the weapon', accused: 'whether it was them' }[q]} when ${name} died: "${says}"`);
    let fight = false;
    if (b) {
      if (q === 'accused') {
        nudge(b, did ? { trust: -14, aggression: 24 } : { trust: b.relation === 'ally' ? -14 : -9, aggression: 9, attachment: -4 });
        this.note(m, caught ? `${this.name(player)} saw them kill ${name}, and asked them why.` : `${this.name(player)} accused them of killing ${name}.`, 6);
        fight = did && m.moral < 35 && this.dares(m, player) && this.rng() < 0.5;
      } else {
        if (this.once(m, `asked:${victim}`)) this.note(m, `${this.name(player)} asked them about the death of ${name}.`, 3);
        if (did) nudge(b, { aggression: 6, trust: -4 });
      }
    }
    return { says, shock, fight };
  }

  /** The player walked away from somebody who had come over to talk. How much that costs depends on what it was about. */
  shrugged(m: Mind, about: Step['about']) {
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b) return;
    const [effect, text]: [Parameters<typeof nudge>[1], string] = about === 'murder' ? [{ guilt: 18, trust: -12 }, 'walked off when they asked about a death. That looked like guilt']
      : about === 'key' ? [{ trust: -8, guilt: 3, aggression: 5 }, 'walked off when they asked about the key to the tower, as if there was something to hide']
      : about === 'item' ? [{ trust: -7, attachment: -5 }, 'walked off when they asked for food']
      : about === 'ally' ? [{ trust: -6, attachment: -7 }, 'walked off when they offered to team up'] : [{ attachment: -2 }, 'walked off in the middle of a talk. It was rude'];
    nudge(b, effect);
    if (about === 'key') m.holder ??= this.rng() < 0.4 ? player : null;
    this.note(m, `${this.name(player)} ${text}.`, about === 'pester' || !about ? 2 : 5);
  }

  /** Just talking helps a little, the first time each day. */
  chat(m: Mind) {
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b || !this.once(m, `chat:${this.host.day()}`)) return;
    nudge(b, { attachment: 4, trust: 2 });
    m.mind = Math.min(100, m.mind + 4);
    this.note(m, `Talked with ${this.name(player)}.`, 2);
  }

  /** Words turned into a fight. */
  provoke(m: Mind, by: string) {
    const b = m.bonds[by];
    if (!b) return;
    b.relation = 'hostile';
    this.part(m, null);
    if (by === this.host.player().id) m.after = { how: 'fight', tried: false };
    this.note(m, `A talk with ${this.name(by)} turned into a fight.`, 6);
    this.run(m).foe = null;
    this.fight(m, by);
    this.say(m, 'threat');
  }

  /** The player openly starts a fight. This is the only way to hurt somebody who isn't in a fight with you or yours. */
  attack(m: Mind) {
    const p = this.host.player();
    const b = (m.bonds[p.id] ??= stranger());
    const trusted = b.relation === 'ally' || b.relation === 'friendly';
    this.began.set(this.pair(p.id, m.id), { by: p.id, t: this.clock });
    this.record(trusted ? 'betrayal' : 'fight', `${this.name(p.id)} ${trusted ? `turned on ${this.name(m.id)}, who trusted them` : `attacked ${this.name(m.id)}`}.`, [p.id, m.id], this.spotOf(m));
    this.cry(m, p.id, true); // what they shout depends on what you were to them until now
    this.run(m).hits = 0;
    nudge(b, { trust: -40, aggression: 35, attachment: -15 });
    b.relation = 'hostile';
    this.part(m, null);
    m.after = { how: 'fight', tried: false };
    this.note(m, `${this.name(p.id)} attacked them.`, 7);
    this.strain(m, 7);
    this.run(m).foe = null;
    this.fight(m, p.id);
  }

  /** New plans arrived, so whatever they were walking to doesn't matter anymore. */
  replanned() { this.runs.clear(); }

  /** Whether they notice that somebody is lying to them. It takes a sharp mind, or good reasons to doubt. */
  private seesThrough(m: Mind, liar: string) {
    const b = m.bonds[liar];
    const doubt = b ? b.guilt * 0.35 + b.aggression * 0.1 - b.trust * 0.3 - (b.relation === 'ally' ? 12 : 0) : 0;
    return this.rng() * 100 < clamp(32 + (m.iq - 100) * 0.9 + doubt, 3, 95);
  }

  /** Whether what the player claims is untrue. */
  private untrue(claim: Claim) {
    const player = this.host.player().id;
    return claim === 'false' || (claim === 'no_key' ? this.host.story().hasKey : this.state.log.some((e) => e.kind === 'kill' && e.who[0] === player));
  }

  /** What talking costs and earns. Each answer only counts once a day. True when they caught the player lying. */
  answer(m: Mind, node: string, i: number, talk: Talk): boolean {
    const o = talk[node].options[i];
    const player = this.host.player().id;
    const b = m.bonds[player];
    const lying = !!o.claim && this.untrue(o.claim);
    // Seeing the key on them, or the killing itself, settles it.
    const known = (o.claim === 'no_key' && m.holder === player) || (o.claim === 'innocent' && !!b && b.guilt >= 90);
    const caught = lying && (known || this.seesThrough(m, player));
    if (!b || !this.once(m, `say:${this.host.day()}:${node}:${o.say}`)) return caught;
    if (lying) {
      this.record('lie', `${this.name(player)} told ${this.name(m.id)} ${o.claim === 'no_key' ? 'they didn\'t have the key. They did' : o.claim === 'innocent' ? 'they hadn\'t killed anybody. They had' : `"${o.say}" It was a lie`}. ${caught ? 'It didn\'t work' : 'They were believed'}.`, [player, m.id]);
    }
    if (caught) {
      nudge(b, { trust: -22, attachment: -5, guilt: o.claim === 'innocent' ? 25 : 6 });
      if (o.claim === 'no_key') m.holder = player;
      this.note(m, `Caught ${this.name(player)} lying to them${o.claim === 'no_key' ? ' about the key to the tower' : o.claim === 'innocent' ? ' about not having killed anybody' : ''}.`, 7);
      return true;
    }
    nudge(b, o.effect);
    if (o.lie) this.record('lie', `${this.name(player)} told ${this.name(m.id)} they didn't have the key. They did.`, [player, m.id]);
    return false;
  }
}
