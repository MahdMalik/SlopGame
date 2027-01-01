// Runs the contestants' day. Everyone follows their plan and reacts to what they see, wherever they are on the map.
// Near the player they are real fighters, moved by `intent`. Far away they glide along their path, and fights are dice.
import type { Character, Config, Story } from '../data/types.ts';
import { POWER } from '../sim/factions.ts';
import { angleTo, clamp, dist } from '../sim/geometry.ts';
import type { Vec } from '../sim/geometry.ts';
import { FOODS, MEDKIT, SODA } from '../sim/survival.ts';
import { ALL_WEAPONS, isGun } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import { INFECTION_TIME, idleIntent, lower } from '../sim/world.ts';
import { BIOMES } from '../world/biomes.ts';
import type { BiomeId } from '../world/biomes.ts';
import type { Fighter, Intent, Slot, World } from '../sim/world.ts';
import type { Brain } from '../sim/ai.ts';
import type { ZoneEnv } from '../world/env.ts';
import { Nav } from '../world/nav.ts';
import type { Search } from '../world/nav.ts';
import type { Overworld } from '../world/overworld.ts';
import { blobRadius } from '../world/zone.ts';
import { PART_IDS, PART_NAMES } from '../world/zone.ts';
import type { Loot, LootId, PartId } from '../world/zone.ts';
import { escape, instinct, natureOf, restless, step } from './instinct.ts';
import { LIKELY, siteOf } from '../world/bases.ts';
import type { Camp } from '../world/bases.ts';
import { a as an, fill, joinable, musings, sceneOf } from './scenes.ts';
import { placesOf, plotsFor } from './events.ts';
import { builtInNotes, diary, noteSpot, spotNear } from './notes.ts';
import { chatter, confrontation } from './chatter.ts';
import { tells } from './hearsay.ts';
import { Rng } from '../world/rng.ts';
import type { SceneId } from './scenes.ts';
import { wantsOf, burden, reins, holdBack, playerIn, ENOUGH, LINES, MORAL_GAIN, QUESTIONS, bandOf, missing, nudge, toll, remember, scornOf, serves, sleepOn, stranger, warmth } from './mind.ts';
import { takeSides } from './split.ts';
import { Mauler, freshCrow } from './crow.ts';
import { HAUNT_CHANCE, HAUNT_TEXT, hauntFor } from './haunts.ts';
import { admits, excuse, joins, liking, sharpOf, unknown } from './party.ts';
import type { Judge, Person, Terms, Verdict, View } from './party.ts';
import { grievances } from './camp.ts';
import { FATE_TEXT, busy, carries, isFood, lacks, pack, relieve, spares, handOver, willing } from './care.ts';
import type { Body as Shape, Fate, Want } from './care.ts';
import { SAYS, fondness, gives, heed, own, stance, take } from './seats.ts';
import type { Stance } from './seats.ts';
import type { Body, Bond, Choice, Claim, Entry, GameEvent, Idea, LineId, Mind, Omen, Question, Result, Review, SocietyState, Step, Talk, Wish } from './mind.ts';

export const TICK = 0.25; // seconds between decisions
const WALK = 215;
/** What a leader says about somebody joining. `theirs` is the leader of the ones who were asked. */
export interface Voice { id: string; line: string; theirs: boolean }

/** How far anybody can stray from whoever they follow, to the side and up or down: as far as the screen shows. This is for when nobody says how big it is. */
const TETHER: Vec = { x: 675, y: 380 };
/** How far somebody is past the edge of the screen, with the other one in the middle of it. */
export const beyond = (a: Vec, b: Vec, reach = TETHER) => Math.max(0, Math.abs(a.x - b.x) - reach.x, Math.abs(a.y - b.y) - reach.y);
const AWED = ['Huh. Didn\'t think you had it in you.', 'Clean work. I\'ll remember that.', 'Finally, somebody who gets how this place works.'];
const WORDS = 0.6; // talk is cheap, and counts for less than what you do
const FIRESIDE = 1430; // when they remember having sat around the fire
const CHARM = 9; // the most that talking can win somebody over in a day, trust and attachment together
const BEYOND = 500; // how far off the map somebody still follows whoever they are fighting
const HURRY = 1.5; // how much faster people walk who have fallen behind
const REGROW = 0.3; // how much of the food and drink that was taken lies around again the next morning
export const RUN = 235; // the speed of a contestant on the screen
const JOG = 1.4; // and while they search for somebody
const CHASE = 1.75; // how much faster they are while they catch up with somebody they want something from
const WASTE = 0.55; // health lost per second to hunger, thirst, cold or heat, once there is nothing left to give
const SIGHT = 460;
const CLEAR = 450; // this far from every creature, somebody has got away
const FAR_POWER: Record<WeaponId, number> = { fists: 3, tentacle: 7, thorn: 10, dagger: 5, sword: 7, spear: 6, bow: 6, pistol: 9, shotgun: 9, rifle: 11 };
const DANGER = 0.3; // how much of everybody left should be a danger to the others
const NEST_REACH = 400; // how far an ant lion can see
const isNest = (f: Fighter | null) => f?.species === 'antlion';
const RANK: WeaponId[] = ['fists', 'dagger', 'spear', 'sword', 'bow', 'pistol', 'shotgun', 'rifle'];
const NEEDS = 2; // how much faster than once every half hour they get hungry and thirsty
export const SEATS = 3; // in the plane, besides the pilot's
const SLOW = 92; // below this IQ, somebody with a running plane tells everybody about it first
const WRECK_SIGHT = 520; // a plane is hard to miss
const SUMMON_DAY = 5; // before this, whoever climbs the tower gets away unnoticed
const SOLO_UNTIL = 840; // 14:00. Whoever left at the campfire wants at least the morning to themselves
const GONE = 4200; // this far past the edge of the map there is no way back
const SHELTERS = ['home', 'bar', 'house', 'hut', 'shack', 'office'];
const LOOK = 3; // seconds they take to look around a floor while they search for somebody

/** The player, as everyone else sees them. */
export interface PlayerView extends Vec { id: string; zone: string; alive: boolean; hidden: boolean; weapon: WeaponId; hp?: number; map?: Vec /* where that is on the map, also from indoors */ }

/** The note downtown, the creature it leads to, and what that creature carries. "none": somebody else is ahead of them. */
export interface Quest { kind: 'study' | 'marked' | 'beacon' | 'none'; at: Vec }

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
  /** Only the holes, and not the dead ground around them. */
  pit?: (p: Vec) => boolean;
  refuge: (p: Vec) => Vec;
  /** The fighter of a contestant near the player. */
  fighter: (id: string) => Fighter | null;
  /** In front of the last chamber of the depths. Null anywhere else, or when nobody sees it. */
  edge?: (zone: string) => Vec | null;
  /** Where somebody has to walk to get from the zone the player is in to another one. Null for the outside. */
  door?: (from: string, to: string | null, near: Vec) => Vec | null;
  /** Half the size of what the screen shows. */
  reach?: () => Vec;
  /** Leaves somebody's weapons on the ground. */
  drop: (slots: Slot[], at: Vec & { zone: string }) => void;
  /** Everyone near the player that a creature is after, the player included. */
  prey: () => string[];
  /** Somebody steps in while you attack `other`. False when it isn't the moment. */
  stepIn: (id: string, other: string) => boolean;
  /** The thing that listens in deep water, and how close it is to taking somebody, from 0 to 1. */
  below?: () => (Vec & { level: number }) | null;
  /** An enemy that is after them, or after somebody they stand with. Works for the player too. */
  threat: (id: string) => Fighter | null;
  /** Every creature that is after this very person. */
  hunters?: (id: string) => Fighter[];
  /** Whether those have hurt them badly enough for somebody to step in. */
  wounded?: (id: string) => boolean;
  /** A creature they can see, by name. */
  creature: (m: Mind) => string | null;
  /** How the player is doing, and what they carry something against themselves. Null when there is no player. */
  needs?: () => (Shape & { own: Want[] }) | null;
  /** The player's leader gives them something. */
  hand?: (by: string, want: Want) => void;
  /** Somebody in the player's group gave one of the others something, or used it themselves. */
  passed?: (by: string, to: string, want: Want) => void;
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
  /** What they still have to do before the top of the tower is worth climbing. Null when nothing is in the way. */
  quest?: (id: string) => Quest | null;
  /** They did it, as far as anybody can tell. */
  quested?: (id: string, kind: Quest['kind']) => void;
  /** They left in the plane, without the player. */
  flew?: (id: string, aboard: string[]) => void;
  /** How many creatures guard a base. */
  guards?: (zone: string) => number;
  /** They killed some of them. */
  thin?: (zone: string, men: number) => void;
  /** Parts of the plane fall to the ground. */
  spill?: (parts: PartId[], at: Vec) => void;
  /** They pick one of those up. False when it isn't there anymore. */
  pocket?: (item: LootId, near?: Vec) => boolean;
  /** Every living zombie and mummy in a zone. */
  sick?: (zone: string) => (Vec & { id: string; kind: string })[];
  /** They killed one of them, far from the player. */
  slain?: (id: string) => void;
  /** Somebody who had been tied up is free again. */
  freed?: (who: string, by: string[]) => void;
  /** They ran off the map and won't be seen again. */
  lost: (id: string) => void;
}

/** What the player can ask about a death. */

/** All that the hourly heartbeat gives away about somebody: which area they are in, and whether they have a roof over their head. */
interface Pulse { hex: number; indoors: boolean; t: number }
/** A place to look for somebody. Without zones it is out in the open. */
interface Nook extends Vec { key: string; zones: string[]; grim: boolean }

interface Run {
  comb?: { who: string; hex: number; indoors: boolean; tried: Set<string>; at: Nook | null; t: number } | null; // searching an area for somebody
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
  calm?: Record<string, number>; // when they were talked out of fighting somebody
  quiz?: { id: string; t: number } | null; // somebody they suspect, and want to hear out first
  sly: boolean; // attacking somebody a creature is after, without the creature minding
  before: { id: string; bond: Bond } | null; // how they felt about who they are fighting, before the fight
  hits: number; // taken from the player in this fight
  peace: { by: string; other: string; stage: number; t: number; talk: Talk; pick: Choice | null } | null; // a fight they are trying to stop
  wait: { a: string; b: string; t: number } | null; // a fight they are waiting to see the end of
  help: { id: string; t: number } | null; // somebody they are saving from a creature
  guard?: string | null; // who they are fighting creatures for
  beset?: { t: number; stand: boolean } | null; // creatures are after them: when that was last so, and whether they chose to fight
  from?: string | null; // the person they are running from
  ran?: number; // when they last turned and ran from creatures
  fled: boolean; // it is creatures they are running from
  stalk: { id: string; t: number; on: number } | null; // somebody they want to attack, but not here. t is how long they have waited, on when they last did
  bold: string | null; // who they have waited for long enough, and will attack anyway
  covering: number; // seconds until they may say again that they are helping you
  listen: number; // seconds they hold still, because somebody is talking to them
  chat: string | null; // who they are talking to, out loud
  need: { what: 'food' | 'water' | 'warmth' | 'cool' | 'rest' | 'cure' | 'wash'; for?: string; t: number; count: number; hold: number; sat?: number /* how long they have been resting */; game?: string /* the creature they are after */ } | null; // something that can't wait for the plan
  luck: { on: boolean; t: number } | null; // whether this fight is tilted their way, and when they last fought
  still?: number; // when they last kept quiet in deep water
  regroup: boolean; // walking back to the player, after a fight pulled them away
  room: { to: Vec | null; t: number; goal?: Vec | null; path?: { end: Vec; way: Vec[] }; lost?: { end: Vec; t: number } }; // walking around indoors. lost: no way there was found, and when
  owed?: string | null; // what they went to get for somebody, until it is handed over
  rise?: number; // seconds since they wanted to go outside
  door?: { to: string | null; at: number; t: number; still: number; was: Vec; done: boolean } | null; // on their way to a door or some stairs, where the player can see it
  bound?: boolean; // done in here, and on their way out
  mend?: number; // when they last worked on the plane
  jog?: number; // when they were last on their way to a place to look for somebody
  chase?: number; // when they were last walking after somebody
}
const WHY: Record<Want, string> = { cure: 'infected', medkit: 'badly hurt', water: 'thirst', cool: 'the heat', warmth: 'the cold', food: 'hunger', mind: 'close to losing their mind' };
/** A way through the rooms of a building, or nothing if there is none. */
function aisle(from: Vec, to: Vec, clear: (a: Vec, b: Vec) => boolean, STEP = 36): Vec[] {
  const at = (i: number, j: number) => ({ x: from.x + i * STEP, y: from.y + j * STEP });
  const came = new Map<string, string | null>([['0,0', null]]);
  const queue: [number, number][] = [[0, 0]];
  for (let n = 0; n < queue.length && n < 5000; n++) {
    const [i, j] = queue[n];
    const here = at(i, j);
    if (dist(here, to) < STEP * 2 && clear(here, to)) {
      const way = [to];
      for (let k: string | null = `${i},${j}`; k && k !== '0,0'; k = came.get(k)!) {
        const [x, y] = k.split(',').map(Number);
        way.unshift(at(x, y));
      }
      return way;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const key = `${i + di},${j + dj}`;
      if (came.has(key) || !clear(here, at(i + di, j + dj))) continue;
      came.set(key, `${i},${j}`);
      queue.push([i + di, j + dj]);
    }
  }
  return STEP > 20 ? aisle(from, to, clear, 17) : []; // some gaps are too narrow for big steps
}
const freshRun = (m: Vec): Run => ({
  dest: null, path: [], aim: null, search: null, foe: null, foeT: 0, flee: 0, tired: 0, hold: 0, spot: null, loot: null, given: new Set(), count: 0, met: false,
  detour: null, was: { x: m.x, y: m.y }, stuck: 0, mark: { x: m.x, y: m.y, t: 0, to: null }, saidT: 0, strike: 99, deaf: null,
  sly: false, before: null, hits: 0, peace: null, wait: null, help: null, fled: false, stalk: null, bold: null, covering: 0, listen: 0, chat: null, need: null, luck: null, regroup: false, room: { to: null, t: 1 },
});

export function freshSociety(config: Config, player: string, at: (id: string) => Vec, fallen: string[], key: string | null, seed: number, day = 1): SocietyState {
  const alive = config.contestants.filter((c) => !fallen.includes(c.id));
  const minds = alive.filter((c) => c.id !== player).map((c): Mind => {
    const { x, y } = at(c.id);
    const m: Mind = {
      id: c.id, x, y, inside: null, hp: 100, food: 100, water: 100, mind: 100, foods: 0, drinks: 0, cures: 0, medkits: 0, infected: null, slots: [{ id: 'fists', ammo: 0 }], independence: null, tolerance: null, mixes: null, nerve: null, patience: null, goals: null, aim: '', views: {}, deep: 100, cope: null, image: null, unfazed: false, judged: false, review: [], curiosity: 50, asked: false, iq: 100, rated: false, set: false, scenes: {}, spent: [], after: null, hero: 40, seat: null, breaks: 'run', mad: null,
      bonds: Object.fromEntries(alive.filter((o) => o.id !== c.id).map((o) => [o.id, stranger()])), dead: [...fallen], temp: 0, moral: 60, dusk: 60, gained: 0, charm: [0, 0], taste: [], answers: {},
      cases: [], when: {}, seen: {}, lost: {}, noticed: [], stains: [], plan: [], step: 0, talk: {}, lines: { ...LINES }, musings: [], relief: '', haunt: null, met: [], shaken: null, today: [], past: [], withPlayer: null, party: null, planned: 0, holder: null, wreck: null,
    };
    instinct(m, c, seed, day, player, []);
    return m;
  });
  return { crow: freshCrow(), away: [], gone: {}, minds, bodies: [], stains: [], cases: [], key: key && !fallen.includes(key) ? key : null, tower: false, ask: true, events: [], eventsDay: 0, told: [], alive: null, notes: [], lore: false, log: [], known: [], omens: [], ideas: [], agreed: null, last: { agreed: null, ideas: [] }, efforts: [], heard: [], asked: [], refused: [], camp: null };
}


export class Society {
  state: SocietyState;
  over: Overworld;
  env: ZoneEnv;
  host: Host;
  private config: Config;
  rng: () => number;
  nav: Nav;
  crow: Mauler;
  private runs = new Map<string, Run>();
  /** Who started it, for fights that are still going. */
  private began = new Map<string, { by: string; t: number; since: number; asked?: boolean /* the other one was after them already */ }>();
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
  private pulse = new Map<string, Pulse>(); // what the last heartbeat gave away
  private felt = -1; // the hour of that
  private doors = new Map<number, Nook[]>(); // by area
  private declined = -Infinity; // when somebody last refused to share
  private early = new Map<string, { to: string; t: number }>(); // who joined a fight before anybody was hit, against whom (`who|foe`), and for whose sake
  private social = -1; // when people last had time for each other
  private hush = 4; // seconds until somebody may mutter something again

  constructor(state: SocietyState, over: Overworld, env: ZoneEnv, config: Config, host: Host, rng: () => number = Math.random) {
    this.state = state;
    this.over = over;
    this.env = env;
    this.config = config;
    this.host = host;
    this.rng = rng;
    this.nav = new Nav(env, over, host.danger);
    this.crow = new Mauler(this);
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
  note(m: Mind, text: string, weight: number) { remember(m, this.host.day(), this.host.minutes(), text, weight); }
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
    for (const m of this.state.minds) {
      const nature = natureOf(this.who(m.id), 0);
      m.independence ??= nature.independence;
      if (!m.judged) m.unfazed = nature.unfazed;
      if (m.unfazed) m.shaken = null;
    }
    // What somebody has been told since then counts as well.
    for (const m of this.state.minds) this.overheard([m.id], [...[...m.past, ...m.today].map((n) => n.text), ...this.state.heard.filter((x) => x.by === m.id).map((x) => x.text)].map((text) => ({ who: null, text })), true);
    const { log, bodies, known } = this.state;
    // Whatever was said around the fire, the player heard it too. The player isn't anywhere yet, so nothing here can ask where they are.
    for (const m of this.band()) for (const b of bodies) if (!known.includes(b.id) && m.past.some((n) => n.at === FIRESIDE && tells(n.text, this.name(b.id), null).dead)) known.push(b.id);
    // Questions asked before the game wrote them down. What was said is only left when it was written in advance.
    if (!this.state.asked.length) {
      for (const m of this.state.minds) for (const n of m.noticed) {
        const [kind, day, victim, q] = n.split(':');
        const which = QUESTIONS.find((x) => x === q);
        if (kind === 'ask' && which && bodies.some((b) => b.id === victim)) this.state.asked.push({ day: Number(day), of: m.id, victim, q: which, says: which === 'body' ? '' : m.answers[victim]?.[which] ?? '', near: null });
      }
    }
    // People who didn't want to come along, from before the game wrote that down. They remember what they said.
    if (!this.state.refused.length) {
      const player = playerIn(this.state);
      const heads = [...(player ? [player] : []), ...this.band().map((m) => m.id)];
      for (const m of this.state.minds) if (!m.withPlayer) for (const n of [...m.past, ...m.today]) {
        const [, whom, says] = /^Didn't want to (?:travel|join up) with (.+?)\. "(.+)"$/.exec(n.text) ?? [];
        if (!says || !heads.some((id) => this.name(id) === whom)) continue;
        const about = heads.find((id) => this.name(id) !== whom && says.includes(this.name(id))) ?? null;
        this.state.refused.push({ day: n.day, of: m.id, by: m.id, about, says, near: null });
      }
    }
    holdBack(this.state);
    // Somebody said yes today and was turned away anyway, from before a yes counted. That can be brought up again.
    const day = this.host.day();
    for (const m of this.state.minds) {
      if (m.withPlayer || m.party || !this.state.refused.some((x) => x.day === day && x.of === m.id)) continue;
      const leads = (node: string | null, seen: string[] = []): boolean => !!node && !seen.includes(node) && !!m.talk[node]?.options.some((o) => o.act === 'ally' || leads(o.to, [...seen, node]));
      m.spent = m.spent.filter((say) => !m.talk.start?.options.some((o) => o.say === say && (o.act === 'ally' || leads(o.to, ['start']))));
    }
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
    return joinable(m.scenes[id] ? m.scenes : m.talk[id] ? m.talk : sceneOf(id, this.nerve(m), why), id, this.nerve(m));
  }

  once(m: Mind, key: string) {
    if (m.noticed.includes(key)) return false;
    m.noticed.push(key);
    if (m.noticed.length > 250) m.noticed.shift();
    return true;
  }

  /** How much of a crime they hold against whoever did it, from 1 to 0. Nobody shrugs it off when it was somebody they loved. */
  private scorn(m: Mind, loss = 0) {
    return scornOf((m.tolerance ?? natureOf(this.who(m.id), 0).tolerance) - loss * (loss < 0 ? 0.3 : 0.8)); // few tears for somebody they hated
  }
  /** Something that speaks against somebody. It only counts as much as they care about such things. */
  private blame(m: Mind, b: Bond, guilt: number, trust: number, loss = 0) {
    const k = this.scorn(m, loss);
    nudge(b, { guilt: guilt * k, trust: trust * k });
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
    const all = this.state.minds.filter((m) => !this.crow.holds(m.id)).map((m) => ({ id: m.id, x: m.x, y: m.y, zone: this.zoneOf(m), weapon: this.weapon(m), stains: m.stains }));
    return p.alive && !p.hidden ? [...all, { id: p.id, x: p.x, y: p.y, zone: p.zone, weapon: p.weapon, stains: this.state.stains }] : all;
  }

  say(m: Mind, line: LineId | string, every = 6) {
    const r = this.run(m);
    if (m.mad || r.saidT > 0) return;
    r.saidT = every;
    this.host.shout(m.id, line in LINES ? m.lines[line as LineId] : line);
  }

  // ---------- the day ----------

  /** Overnight somebody puts out new food and drink. They want a fight, not a famine. */
  regrow() {
    const taken = this.host.taken();
    for (const l of this.over.loot) if (taken.has(l.id) && (isFood(l.item) || l.item === 'soda') && this.rng() < REGROW) taken.delete(l.id);
  }

  /** Morning. Memories settle, bars drift, and everyone gets a plan from the built-in rules until Claude's arrives. */
  dawn(seed: number) {
    this.mates = null; // the night is a matter for the campfire
    // A new day, a new chance for a seat.
    this.row = null;
    for (const m of this.state.minds) m.noticed = m.noticed.filter((n) => !['noseat', 'seat', 'seatwon', 'gave'].includes(n));
    const day = this.host.day();
    const player = this.host.player().id;
    for (const m of this.state.minds) m.review = this.reviewOf(m);
    this.runs.clear();
    this.chats = [];
    this.began.clear();
    const group = this.band(); // they are about to sit down at a fire together, so nobody wanders off before that
    this.settleIdeas();
    this.state.alive = this.state.minds.length + (this.host.player().alive ? 1 : 0);
    for (const m of this.state.minds) {
      sleepOn(m);
      // Whoever slept in the same building as the player wakes up next to them.
      const { zone } = this.host.player();
      const roof = (z: string) => z.split(':').slice(0, 2).join(':');
      if (m.inside && zone !== 'over' && group.includes(m) && roof(m.inside) === roof(zone)) m.inside = zone;
      else if (m.withPlayer !== 'follows' && !m.inside?.startsWith('depths')) m.inside = null;
      m.answers = {};
      m.relief = '';
      m.haunt = null;
      m.temp = 0;
      m.shaken = m.after = null;
      m.spent = [];
      m.hp = 100;
      if (m.infected !== null) m.infected = INFECTION_TIME;
      if (m.mad) { // sleep doesn't help anymore
        Object.assign(m, { plan: [], step: 0, party: null, inside: null });
        continue;
      }
      // A night on your own makes you used to it. A mind that is giving out wants somebody around.
      this.loosen(m, (group.includes(m) || m.party ? -1 : 2) - (m.mind < 35 ? 4 : 0));
      m.mind = Math.min(100, m.mind + 26);
      const lead = m.party && this.mind(m.party);
      if (!lead || m.bonds[lead.id]?.relation === 'hostile') m.party = null;
      if (m.party && !group.includes(m) && this.crew(m.id).some((id) => m.bonds[id]?.relation === 'hostile' || this.mind(id)?.bonds[m.id]?.relation === 'hostile')) m.party = null;
      instinct(m, this.who(m.id), seed, day, player, this.state.bodies, this.state.alive, this.heat(), (id) => !this.crew(m.id).includes(id) && this.lets(m, id).ok, this.state.omens);
      this.reflect(m);
      if (m.noticed.includes('built') && !m.party && m.withPlayer !== 'follows' && this.host.story().plane.state === 'ready') m.plan.unshift(step('board'));
      if (m.inside?.startsWith('depths') || this.state.omens.some((o) => o.what === 'grate')) m.plan.unshift(step('descend'));
      // With nothing left to hold them back, some turn on the people sleeping next to them. They smile at the fire first.
      if (reins(m) < 18 && m.withPlayer && (m.bonds[player]?.attachment ?? 0) < 70 && this.rng() < 0.25) {
        m.plan.unshift(step('hunt', { who: player, why: 'game', until: 1200 }));
      }
      // In the morning they think about whether this is still any good to them. With blood on their mind they go alone.
      if (m.party && !group.includes(m) && (m.plan.some((s) => s.do === 'hunt') || !this.content(m).ok)) m.party = null;
    }
    this.crow.dawn(seed);
    this.brood(seed);
    const sat = new Set<string>();
    for (const m of this.state.minds) {
      const lead = this.head(m);
      if (m.mad || sat.has(lead)) continue;
      sat.add(lead);
      this.mingle(m, 2);
    }
    this.plot(seed);
    if (!this.state.ask && day > 1) {
      const rng = new Rng(seed, `diary:${day}`);
      const written = rng.shuffle(this.state.minds.filter((m) => !m.mad && !this.crow.holds(m.id))).map((m) => diary(m, day, (id) => this.name(id), rng)).filter((n) => !!n);
      this.state.notes.push(...written);
      this.settleNotes(seed);
    }
  }

  /** Now and then somebody spends the morning at a place that means something to them, and whoever is with them comes along. */
  private brood(seed: number) {
    const day = this.host.day();
    if (day < 2) return;
    const band = this.band();
    for (const m of this.state.minds) {
      if (m.mad || band.includes(m) || m.inside || this.crow.holds(m.id) || m.plan.some((s) => s.do === 'hunt' || s.do === 'descend' || s.do === 'board')) continue;
      const rng = new Rng(seed, `haunt:${day}:${m.id}`);
      if (!rng.chance(HAUNT_CHANCE) || this.crew(m.id).some((id) => this.mind(id)?.haunt)) continue;
      const sealed = (p: Vec) => this.over.sealed.has(this.over.hexes.at(p.x, p.y)?.index ?? -1);
      const h = hauntFor(m, rng, this.over, this.env, day, this.state.bodies, (p) => !!this.over.hexes.at(p.x, p.y) && !this.host.danger(p) && !this.host.dying(p) && (this.host.story().gate || sealed(p) === sealed(m)));
      if (!h) continue;
      const head = this.mind(this.head(m)) ?? m;
      head.haunt = h;
      if (head !== m) m.haunt = { ...h };
      for (const id of this.crew(m.id)) {
        const o = this.mind(id);
        if (!o) continue;
        Object.assign(o, { x: h.x + (o === head ? 0 : 50), y: h.y + (o === head ? 0 : 20), inside: null });
        this.moved(o);
        this.note(o, `Spent the early morning ${HAUNT_TEXT[h.kind](h.about && this.name(h.about))}${o === m ? ', because they needed to be there' : `, because ${this.name(m.id)} wanted to be there`}.`, 5);
      }
    }
  }
  /** They have been found there, or had enough of it, and go on with their day. */
  unhaunt(m: Mind) { for (const id of this.crew(m.id)) { const o = this.mind(id); if (o) o.haunt = null; } }

  /** People who travel together talk, whether the player hears it or not. Most of it brings them closer, and some of it does the opposite. */
  private mingle(lead: Mind, rounds = 1) {
    const crew = this.crew(lead.id).flatMap((id) => this.mind(id) ?? []).filter((m) => !m.mad && !this.crow.holds(m.id));
    if (crew.length < 2) return;
    for (let i = 0; i < rounds * Math.ceil(crew.length / 2); i++) {
      const a = crew[Math.floor(this.rng() * crew.length)];
      const b = crew.filter((m) => m !== a)[Math.floor(this.rng() * (crew.length - 1))];
      this.spread(a, b);
      this.spread(b, a);
      if (!a.bonds[b.id] || !b.bonds[a.id]) continue;
      // Similar consciences get along. So do people who put up with more.
      const apart = Math.abs(a.moral - b.moral) - ((a.tolerance ?? 40) + (b.tolerance ?? 40)) * 0.3;
      const goes = (liking(this.personOf(a, b.id)) + liking(this.personOf(b, a.id))) * 0.2 - apart * 0.5 + (Math.min(a.mind, b.mind) - 50) * 0.15 + this.rng() * 50 - 12;
      const n = clamp(goes * 0.25, -8, 9);
      for (const [x, y] of [[a, b], [b, a]]) nudge(x.bonds[y.id], n > 0 ? { attachment: n, trust: n * 0.8 } : { attachment: n, trust: n * 0.8, aggression: -n * 0.5 });
      if (Math.abs(n) > 5) for (const [x, y] of [[a, b], [b, a]]) this.note(x, n > 0 ? `Had a long talk with ${this.name(y.id)}, and likes them better for it.` : `Got into an argument with ${this.name(y.id)} over something small, and it still bothers them.`, 3);
    }
  }

  /** Today's scenes. Claude's replace these when they arrive. */
  plot(seed: number) {
    const day = this.host.day();
    this.state.events = plotsFor(new Rng(seed, `events:${day}`), this.state.minds.filter((m) => !m.mad && !this.crow.holds(m.id)), (id) => this.name(id), this.host.player().id, day, this.band().map((m) => m.id));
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
    this.feel();
    this.hush -= TICK;
    this.untangle();
    this.converse();
    if (this.row) this.quarrel();
    this.closing();
    if (Math.floor(this.clock / 5) !== Math.floor((this.clock - TICK) / 5)) {
      this.misjudge();
      this.partings();
      this.crow.passersby();
      const hour = Math.floor(this.host.minutes() / 120);
      if (hour !== this.social) {
        this.social = hour;
        for (const m of [...this.state.minds]) if (!m.mad && (m.withPlayer === 'leads' || (!m.withPlayer && !m.party))) this.mingle(m);
        const mine = this.band();
        if (!this.leader() && mine.length > 1) this.mingle(mine[0]);
      }
    }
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
      if (this.crow.holds(m.id)) { // tied up, and out of everything
        Object.assign(r, { dest: null, foe: null, flee: 0, help: null });
        continue;
      }
      if (f) this.sync(m, f);
      this.live(m, r, f);
      if (!this.state.minds.includes(m)) continue; // this place got them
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
    m.infected = f.infected;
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
    if ((m.water < 45 || m.temp > 58) && m.drinks > 0) {
      m.drinks--;
      relieve(m, 'water', SODA);
    }
    if (m.hp < 45 && m.medkits > 0 && r.strike > 2) {
      m.medkits--;
      relieve(m, 'medkit', MEDKIT);
      if (f) f.hp = m.hp;
    }
    if (m.infected !== null) {
      if (m.cures > 0) {
        m.cures--;
        m.infected = null;
        if (f) f.infected = null;
        if (this.crew(m.id).includes(this.host.player().id)) this.host.passed?.(m.id, m.id, 'cure');
      } else if (!f && (m.infected -= TICK) <= 0) return this.perish(m, 'infection');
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
      else if (this.haven(m)) m.mind = Math.min(100, m.mind + TICK * 1.2);
    }
    const biome = m.inside ? null : this.over.hexes.at(m.x, m.y)?.biome;
    const wet = !m.inside && (f ? f.depth > 0 : this.env.depth(m.x, m.y) > 0);
    const fire = biome === 'tundra' && this.over.fires.some((q) => dist(q, m) < 150);
    if (biome === 'desert' && !wet) m.temp = Math.min(100, m.temp + TICK * 0.9);
    else if (biome === 'tundra' && !fire) m.temp = Math.max(-100, m.temp - TICK * 0.8);
    else m.temp = m.temp > 0 ? Math.max(0, m.temp - TICK * (wet ? 12 : 3)) : Math.min(0, m.temp + TICK * 3);
    if (!m.mad && (m.food <= 0 || m.water <= 0 || Math.abs(m.temp) >= 95)) {
      m.hp -= TICK * WASTE;
      if (m.hp <= 0) return this.perish(m, m.water <= 0 ? 'thirst' : m.food <= 0 ? 'hunger' : m.temp < 0 ? 'cold' : 'heat');
      if (f) f.hp = Math.min(f.hp, m.hp);
    } else if (r.strike > 8) {
      m.hp = Math.min(100, m.hp + TICK * 0.5);
      if (f) f.hp = Math.max(f.hp, m.hp);
    }
    if (m.stains.length && !m.inside && (f ? f.depth > 0 : this.env.depth(m.x, m.y) > 0)) {
      if (m.stains.some((x) => x !== m.id)) this.note(m, 'Washed the blood off in the water.', 3);
      m.stains = [];
    }
    // Being taken somewhere nobody would hear them makes anyone nervous.
    const b = m.bonds[this.host.player().id];
    if (b && b.trust > 30 && this.along(m) && this.host.player().zone !== 'void') nudge(b, { trust: -TICK * 0.1 });
  }

  /** This place killed them, and nobody else. */
  private perish(m: Mind, how: Fate) {
    const f = this.host.fighter(m.id);
    const at = { x: f?.x ?? m.x, y: f?.y ?? m.y };
    this.killed(m.id, null, null, at, f ? this.zoneOf(m) : 'over', true, false, how);
    this.host.died(m.id, at);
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
    m.deep = clamp(m.deep - amount * 0.12 * burden(m, this.state), 0, 100); // and some of it stays
  }

  /** Overnight they ask themselves what the others think of them. The cleverer they are, the closer they come to it. */
  private reflect(m: Mind) {
    const views = this.state.minds.flatMap((o) => (o !== m && !o.mad && o.bonds[m.id]?.trust !== undefined ? [o.bonds[m.id]] : []));
    const real = views.length ? views.reduce((n, b) => n + b.trust - b.guilt * 0.6, 0) / views.length + 12 : 55;
    const off = (this.rng() - 0.5) * clamp(80 - (m.iq - 70) * 0.7, 12, 90);
    m.image = clamp(m.image === null ? real + off : m.image + (real + off - m.image) * 0.4, 0, 100);
  }

  /** A worn-out mind slips now and then: nothing breaks for good, but somebody pays for it. */
  private slip(m: Mind) {
    if (m.mad || this.run(m).foe || this.run(m).peace || this.rng() > ((40 - m.deep) / 40) * 0.3) return;
    const near = this.nearCrew(m).filter((o) => o !== m);
    const o = near[Math.floor(this.rng() * near.length)];
    if (o && m.bonds[o.id] && o.bonds[m.id] && this.rng() < 0.6) {
      this.say(m, [`Why is ${this.name(o.id)} looking at me like that? WHY?`, `I heard you, ${this.name(o.id)}. I heard what you said about me.`, `Don't touch my things, ${this.name(o.id)}! I know it was you!`][Math.floor(this.rng() * 3)], 0);
      nudge(m.bonds[o.id], { trust: -8, aggression: 6 });
      nudge(o.bonds[m.id], { trust: -7, attachment: -3 });
      this.strain(o, 2);
      this.note(m, `Was sure for a moment that ${this.name(o.id)} was plotting against them, and shouted at them.`, 5);
      this.note(o, `${this.name(m.id)} shouted at them over something that never happened.`, 5);
    } else if (m.foods + m.drinks > 0) {
      this.say(m, 'It\'s poisoned. All of it. They poisoned all of it.', 0);
      m.foods = m.drinks = 0;
      this.note(m, 'Was sure that their food was poisoned, and threw it all away.', 5);
      for (const x of near) if (x.bonds[m.id]) {
        nudge(x.bonds[m.id], { trust: -4 });
        this.note(x, `Watched ${this.name(m.id)} throw away all the food they had.`, 4);
      }
    } else {
      this.say(m, 'Where was I going? I was going somewhere.', 0);
      Object.assign(this.run(m), { dest: null, spot: null, hold: 0 });
      this.attendTo(this.run(m), 'rest');
    }
  }

  /** A home, a bar or the oasis, where nothing can get at anybody. */
  private haven(m: Mind) {
    if (!m.inside) return this.over.safe.some((s) => dist(s, m) < s.r);
    const [kind, id] = m.inside.split(':');
    return kind === 'in' && ['home', 'bar'].includes(this.over.buildings.get(id)?.kind ?? '');
  }
  /** On the way to one of those. True while there is somewhere left to go. */
  private retire(m: Mind, r: Run): boolean {
    if (this.haven(m) || m.inside) return false;
    const door = this.over.portals.filter((p) => {
      const [kind, id] = p.zone.split(':');
      return kind === 'in' && ['home', 'bar'].includes(this.over.buildings.get(id)?.kind ?? '') && !this.host.story().ruins.includes(id) && !r.given.has(p.id) && dist(p, m) < 5000 && this.reachable(m, p);
    }).sort((a, b) => dist(a, m) - dist(b, m))[0];
    const oasis = this.over.safe.filter((s) => dist(s, m) < (door ? dist(door, m) : 5000) && this.reachable(m, s)).sort((a, b) => dist(a, m) - dist(b, m))[0];
    const to = oasis ?? door;
    if (!to) return false;
    r.dest = { x: to.x, y: to.y };
    if (!oasis && dist(door, m) < 60) {
      r.dest = null;
      this.enter(m, door.zone);
    } else if (r.stuck > 6) {
      if (oasis) return false;
      r.given.add(door.id);
      r.stuck = 0;
    }
    return true;
  }

  /** Their mind gives out. What that looks like was decided by who they are, and there is no way back from it. */
  breakDown(m: Mind) {
    const player = this.host.player().id;
    const r = this.run(m);
    const f = this.host.fighter(m.id);
    const near = !!f && this.zoneOf(m) === this.host.player().zone;
    this.neglected(m, null);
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
    this.began.delete(this.duel(m.id, player));
  }

  /** The player loses control. Friends let go of them, and from here on `intent` moves them. */
  possess(how: 'rampage' | 'run') {
    const { id, x, y } = this.host.player();
    this.scatter();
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
    if (b.relation === 'friendly') b.relation = 'neutral';
    if (w.party === mad) w.party = null;
    b.trust = Math.min(b.trust, 5);
    this.strain(w, 6 + Math.max(0, b.attachment) * 0.15);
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
    this.spy(m);
    for (const o of this.people()) {
      if (o.id === m.id || o.zone !== 'over' || dist(o, m) > SIGHT) continue;
      const b = m.bonds[o.id];
      if (!b || !this.sees(m, o)) continue;
      const along = this.together(m.id, o.id) && this.now() - (m.seen[o.id]?.t ?? -Infinity) < 30; // they were there when it happened
      const since = this.crew(m.id).includes(o.id) ? Math.round(this.now()) : m.seen[o.id]?.with;
      m.seen[o.id] = { x: Math.round(o.x), y: Math.round(o.y), t: Math.round(this.now()), ...(since === undefined ? {} : { with: since }) };
      const mad = this.madness(o.id);
      if (mad) {
        if (mad === 'rampage') this.against(m, o.id, null);
        else if (this.once(m, `mad:${o.id}`)) {
          this.strain(m, 3 + Math.max(0, b.attachment) * 0.1);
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
      if (close && !along && o.stains.some((s) => s !== o.id) && this.once(m, `blood:${o.id}:${day}`)) {
        this.blame(m, b, 14, -6);
        this.note(m, `${this.name(o.id)} had blood on them that didn't look like their own.`, 3);
      }
      const known = m.cases.find((c) => c.weapon === o.weapon && c.victim !== o.id && !this.vouches(m, o.id, c.victim));
      if (close && known && this.once(m, `weapon:${o.id}:${known.victim}`)) {
        const old = Math.floor((m.when[known.victim]?.at ?? this.now()) / 1440) < day; // weapons change hands
        this.blame(m, b, old ? 18 : 35, old ? -9 : -18, m.lost[known.victim]?.attachment);
        this.once(m, `clue:${o.id}:${known.victim}`);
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
    if (m.unfazed) { // where they come from, this is a normal day
      this.note(m, `Saw ${an(c)} here. They have seen stranger things.`, 2);
      this.say(m, m.lines.creature === LINES.creature ? 'I\'ve seen worse.' : 'creature');
      return;
    }
    this.strain(m, first ? 10 : 5);
    if (first) m.shaken = c;
    this.note(m, first ? `Saw a creature here for the first time: ${an(c)}. Nothing like it should exist.` : `Saw ${an(c)} for the first time.`, first ? 6 : 3);
    this.say(m, 'creature');
  }

  nerve(m: Mind) { return m.nerve ?? natureOf(this.who(m.id), 0).nerve; }

  // ---------- what they take each other for ----------

  view(m: Mind, id: string): View { return (m.views[id] ??= unknown()); }

  /** Something they saw changes what they take somebody for. */
  private see(m: Mind, id: string, change: Partial<Record<'sharp' | 'skill' | 'good' | 'violent', number>>) {
    if (!m.bonds[id]) return;
    const v = this.view(m, id);
    for (const k of ['sharp', 'skill', 'good', 'violent'] as const) v[k] = clamp(v[k] + (change[k] ?? 0), 0, 100);
  }

  /** How violent somebody really is. */
  private violence(m: Mind) { return clamp(natureOf(this.who(m.id), 0).snap * 0.95 + Math.max(0, 50 - reins(m)) * 0.4, 0, 100); }

  /** What somebody comes across as. Clever people without morals know how to hide that. */
  private aura(id: string) {
    const o = this.mind(id);
    const armed = (w: WeaponId) => (w === 'fists' ? 0 : 8);
    if (!o) return { sharp: 58, skill: 55 + armed(this.host.player().weapon), good: 62 - Math.min(20, this.state.stains.filter((s) => s !== id).length * 10), violent: 32 };
    const sharp = sharpOf(o.iq);
    const mask = sharp >= 60 && o.moral < 50 ? 0.6 : 0;
    return { sharp, skill: clamp(sharp * 0.5 + this.nerve(o) * 0.45 + armed(this.weapon(o)), 0, 100), good: o.moral + (50 - o.moral) * mask, violent: this.violence(o) * (1 - mask) };
  }

  /** Talking to somebody. The first time makes an impression, and after that once a day it gets a little closer to the truth. */
  impress(m: Mind, id: string) {
    if (!m.bonds[id] || m.mad || this.madness(id)) return;
    const v = this.view(m, id);
    if (!this.once(m, `talked:${id}:${this.host.day()}`)) return;
    const real = this.aura(id);
    const rng = new Rng(0, `first:${m.id}:${id}`);
    const off = v.met ? 0 : clamp(26 - sharpOf(m.iq) * 0.25, 4, 24); // the cleverer they are, the closer they get
    for (const k of ['sharp', 'skill', 'good', 'violent'] as const) {
      const base = { sharp: 50, skill: 50, good: 55, violent: 35 }[k];
      const seen = v[k] - base; // what they already saw this person do still counts
      v[k] = clamp(v.met ? v[k] + (real[k] - v[k]) * 0.15 : real[k] + seen + rng.range(-off, off), 0, 100);
    }
    v.met = true;
  }

  goals(m: Mind) { return m.goals ?? natureOf(this.who(m.id), 0).goals; }

  private judgeOf(m: Mind): Judge {
    const n = natureOf(this.who(m.id), 0);
    return { sharp: sharpOf(m.iq), moral: m.moral, violent: this.violence(m), nerve: this.nerve(m), mixes: m.mixes ?? n.mixes, patience: m.patience ?? n.patience, tolerance: m.tolerance ?? n.tolerance, independence: m.independence ?? n.independence, goals: this.goals(m) };
  }

  personOf(m: Mind, id: string): Person {
    const b = m.bonds[id] ?? stranger();
    return { id, view: this.view(m, id), trust: b.trust, attachment: b.attachment, guilt: b.guilt, aggression: b.aggression, hostile: b.relation === 'hostile', friendly: b.relation === 'friendly' };
  }

  /** Whether a leader would let somebody into their group, together with everybody who is with that person. */
  lets(lead: Mind, other: string, plain = false): Verdict {
    const rest = [...new Set([...this.crew(lead.id), ...this.crew(other)])].filter((id) => id !== lead.id && id !== other);
    const person = this.personOf(lead, other);
    const v = admits(this.judgeOf(lead), person, rest.map((id) => this.personOf(lead, id)), { out: !plain && this.hope(other, lead) });
    // Sharing a way out is another matter once the seats run out. Not everybody can count, though.
    if (v.ok && this.way(lead.id) === 'plane' && rest.length + 2 > SEATS + 1 && lead.iq >= SLOW && liking(person) < 15) return { ok: false, why: 'crowd', who: null, miss: 18 };
    return v;
  }

  /** Whether somebody would go along with a leader and everybody who is with them already. */
  comes(m: Mind, lead: string, terms: Terms = {}, plain = false): Verdict {
    const own = this.crew(m.id);
    const rest = this.crew(lead).filter((id) => id !== lead && id !== m.id && (terms.stay || !own.includes(id)));
    return joins(this.judgeOf(m), this.personOf(m, lead), rest.map((id) => this.personOf(m, id)), { ...terms, out: !plain && (terms.stay ? this.way(lead) !== null : this.hope(lead, m)) });
  }

  /** Whether being in their group still makes sense to somebody. */
  content(m: Mind, plain = false): Verdict {
    const lead = this.head(m);
    return lead === m.id ? { ok: true, why: null, who: null, miss: 0 } : this.comes(m, lead, { stay: true }, plain);
  }

  /** Somebody in the group speaks up for a person the leader doesn't want. It works if the leader likes them more than they mind that person. */
  private vouched(lead: Mind, v: Verdict, asker: string, about: string): boolean {
    if (v.ok) return true;
    if (asker === lead.id || asker === about) return false;
    const b = this.mind(asker)?.bonds[about];
    if (this.mind(asker) && !(b && (b.relation === 'friendly' || b.attachment >= 25))) return false; // they have to really want it
    return liking(this.personOf(lead, asker)) > v.miss;
  }
  /** Why not, in their own words. */
  private why(v: Verdict, other: string, joining: boolean) { return v.why ? excuse(v.why, v.who && v.who !== other ? this.name(v.who) : null, joining) : ''; }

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

  /** Whether they know who killed somebody, and don't have to wonder about it. */
  private solved(m: Mind, victim: string) { return m.noticed.includes(`killer:${victim}`); }
  private solve(m: Mind, victim: string) {
    this.once(m, `killer:${victim}`);
    m.cases = m.cases.filter((c) => c.victim !== victim);
  }

  /** When they think somebody died. Seeing it beats a close look at the body, which beats finding it, which beats being told. */
  private date(m: Mind, victim: string, how: 1 | 2 | 3 | 4, last = 0) {
    const body = this.state.bodies.find((b) => b.id === victim);
    const old = m.when[victim];
    if (!body || (old && old.sure >= how)) return;
    const off = [0, 180, 150, 25, 0][how] * clamp((150 - m.iq) / 50, 0.3, 1.6) * (this.rng() * 2 - 1);
    // Everybody can tell a fresh body from an old one, so the day is right.
    const at = clamp(body.day * 1440 + body.at + off, body.day * 1440 + 480, Math.min(this.now(), body.day * 1440 + 1440));
    m.when[victim] = { at: Math.round(Math.min(this.now(), Math.max(at, last))), sure: how };
  }

  /** Somebody says that a person is dead, and perhaps who did it. `quiet` for what they heard long ago. */
  private told(m: Mind, victim: string, killer: boolean, quiet = false) {
    if (m.id === victim) return;
    if (!m.dead.includes(victim)) {
      const last = m.seen[victim]?.t;
      if (quiet) {
        m.dead.push(victim);
        this.keep(m, victim);
        delete m.bonds[victim];
        delete m.seen[victim];
      } else {
        this.mourn(m, victim);
        this.note(m, `Heard that ${this.name(victim)} is dead.`, 6);
      }
      this.date(m, victim, 1, last);
    }
    if (killer) this.solve(m, victim);
  }

  /** Everybody here hears what is said, the player included, and learns from it who is dead. `quiet` is for what was said long ago. */
  overheard(ids: string[], lines: { who: string | null; text: string }[], quiet = false) {
    for (const body of this.state.bodies) {
      const by = body.by && this.name(body.by);
      const heard = lines.map((l) => tells(l.text, this.name(body.id), by, !!l.who && l.who === body.by));
      if (!heard.some((h) => h.dead)) continue;
      if (!quiet) this.learn(body.id);
      for (const id of ids) {
        const m = this.mind(id);
        if (m) this.told(m, body.id, heard.some((h) => h.killer), quiet);
      }
    }
  }

  /** What the dead one was to them doesn't disappear with the bond. */
  private keep(m: Mind, dead: string) {
    const b = m.bonds[dead];
    if (!b) return;
    const last = m.seen[dead]?.with;
    m.lost[dead] = { relation: b.relation, attachment: Math.round(b.attachment), ...(last === undefined ? {} : { with: last }) };
  }

  /** Who travelled with whom a moment ago. */
  private mates: Map<string, string[]> | null = null;
  /** Everybody remembers when their group came apart, whatever the reason was. */
  private partings() {
    const player = this.host.player().id;
    const now = new Map(this.state.minds.filter((m) => !m.mad).map((m) => [m.id, this.crew(m.id)]));
    for (const [id, old] of this.mates ?? []) {
      const m = this.mind(id);
      const crew = now.get(id);
      if (!m || !crew) continue;
      const gone = old.filter((x) => x !== player && now.has(x) && !crew.includes(x) && !m.dead.includes(x));
      if (gone.length) this.note(m, `Stopped travelling together with ${gone.map((x) => this.name(x)).join(' and ')}.`, 6);
    }
    this.mates = now;
  }

  /** Whom somebody went after first, in the words of `m`. */
  private aimed(id: string, by: string, m: Mind | null): string {
    const fresh = [...this.began].filter(([k, f]) => f.by === id && k.split('|').includes(id) && this.clock - f.t < 40).map(([k]) => k.split('|').find((x) => x !== id)!);
    const at = fresh.find((x) => x !== by) ?? fresh[0];
    return at ? ` by attacking ${at === m?.id ? 'them' : this.name(at)}` : '';
  }

  /** Learning that somebody is dead, however it happens. */
  private mourn(m: Mind, dead: string) {
    const b = m.bonds[dead];
    if (!m.dead.includes(dead)) m.dead.push(dead);
    this.keep(m, dead);
    delete m.bonds[dead];
    delete m.seen[dead];
    if (m.party === dead) m.party = null;
    const loss = b?.attachment ?? 0;
    this.strain(m, Math.max(2, 7 + loss * (loss < 0 ? 0.05 : 0.6)));
    return loss;
  }

  /** Everybody who is with their group right now, group by group. Whoever killed somebody wasn't really with anyone. */
  private groups(killer: string | null): string[][] {
    const all = this.people();
    const left = new Set(all.map((o) => o.id).filter((id) => id !== killer));
    return all.flatMap((o) => {
      if (!left.has(o.id)) return [];
      const crew = this.crew(o.id);
      const here = all.filter((x) => left.has(x.id) && crew.includes(x.id) && x.zone === o.zone && dist(x, o) < 900).map((x) => x.id);
      here.forEach((id) => left.delete(id));
      return here.length > 1 ? [here] : [];
    });
  }

  /** Whether `m` knows that somebody can't have done it, because they were together at the time. */
  private vouches(m: Mind, id: string, victim: string) {
    return !!this.state.bodies.find((b) => b.id === victim)?.crews?.some((c) => c.includes(m.id) && c.includes(id));
  }

  private discover(m: Mind, body: Body) {
    body.found.push(m.id);
    if (m.dead.includes(body.id)) {
      // No surprise, but it is something else to see it.
      const name = this.name(body.id);
      this.date(m, body.id, 2);
      this.strain(m, 3);
      this.note(m, `Came across the body of ${name}. They already knew.`, 4);
      this.say(m, this.solved(m, body.id) ? `So this is where ${name} died\u2026` : `${name}\u2026 so it's true.`);
      if (!this.solved(m, body.id) && !this.run(m).foe && this.rng() * 100 < m.curiosity) this.run(m).detour = body.id;
      return;
    }
    const last = m.seen[body.id]?.t;
    const loss = this.mourn(m, body.id);
    this.date(m, body.id, 2, last);
    this.sway(m, body.by ? -5 : -2);
    this.note(m, `Found the body of ${this.name(body.id)}.${loss > 50 ? ' It broke their heart.' : ''}`, loss > 50 ? 8 : 6);
    const died = m.when[body.id]?.at ?? this.now();
    for (const [id, s] of Object.entries(m.seen)) {
      // Whoever was around when it happened is worth a second look. Somebody who walks past the day after isn't.
      if (!m.bonds[id] || Math.abs(s.t - died) > 120 || dist(s, body) > 700 || this.together(m.id, id)) continue; // their own group came here with them
      this.blame(m, m.bonds[id], Math.abs(s.t - died) < 30 ? 16 : 10, -5, m.lost[body.id]?.attachment);
      this.once(m, `clue:${id}:${body.id}`);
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
    this.date(m, body.id, 3);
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
    if (body.cause) {
      this.say(m, `${name} ${FATE_TEXT[body.cause]}\u2026`);
      this.note(m, `Examined ${name}'s body. They ${FATE_TEXT[body.cause]}.`, 5);
      return;
    }
    if (!body.weapon) {
      this.say(m, 'No person did this.');
      this.note(m, `Examined ${name}'s body. No person did this.`, 4);
      return;
    }
    const how = body.weapon === 'fists' ? 'beaten to death with bare hands' : `killed with a ${body.weapon}`;
    if (body.weapon !== 'fists' && !this.solved(m, body.id)) m.cases.push({ victim: body.id, weapon: body.weapon });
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
      if (m.bonds[id] && dist(s, body) < 700 && Math.abs(s.t - (m.when[body.id]?.at ?? this.now())) < 180 && !this.together(m.id, id)) this.blame(m, m.bonds[id], 14, -6, m.lost[body.id]?.attachment);
    }
  }

  // ---------- things that happen ----------

  private duel(a: string, b: string) { return [a, b].sort().join('|'); }

  /** Who hit first. A fight is forgotten after a while. */
  private aggressor(by: string, victim: string) {
    const k = this.duel(by, victim);
    const f = this.began.get(k);
    if (f && this.clock - f.t < 40) {
      f.t = this.clock;
      return f.by;
    }
    const v = this.mind(victim);
    this.began.set(k, { by, t: this.clock, since: this.clock, asked: !!v && this.run(v).foe === by });
    return by;
  }

  /** Whether they are going for somebody other than `not`, who did nothing to them or theirs. The first blow doesn't have to land for everybody to see it. */
  private charging(id: string, not: string) {
    const foe = this.after(id);
    if (!foe || foe === not) return false;
    const f = this.began.get(this.duel(id, foe));
    if (f && this.clock - f.t < 40) return f.by === id;
    return ![...this.began.values()].some((x) => x.by === foe && this.clock - x.t < 40);
  }

  /** Remembers whom they were going for, before they turn around to face `not`. */
  private pin(id: string, not: string) {
    const foe = this.after(id);
    if (foe && this.charging(id, not)) this.began.set(this.duel(id, foe), { by: id, t: this.clock, since: this.clock });
  }

  /** Whether somebody started a fight that is still going, with anyone but `not`. Hitting them is helping, then. */
  private provoked(id: string, not: string) {
    return [...this.began].some(([k, f]) => f.by === id && this.clock - f.t < 40 && k !== this.duel(id, not)) || this.charging(id, not);
  }

  /** Whether they went for `foe` only because `friend` was about to fight them. */
  private joined(who: string, foe: string, friend: string) {
    const e = this.early.get(`${who}|${foe}`);
    return !!e && e.to === friend && this.clock - e.t < 40;
  }

  /** How much somebody means to them when it comes to a fight. */
  private care(w: Mind, id: string) {
    const b = w.bonds[id];
    return b ? b.attachment * 0.7 + (b.trust - 45) * 0.5 + { friendly: 15, neutral: 0, hostile: -80 }[b.relation] - b.guilt * 0.4 - b.aggression * 0.2 : -99;
  }
  /** Whether they stand up for somebody. Being in the same group helps a little, but what counts is how much they like them, and what kind of person they are. */
  private defends(w: Mind, id: string, against: string) {
    const care = this.care(w, id);
    return care > this.care(w, against) + 5 && care + w.hero * 0.4 + (this.together(w.id, id) ? 10 : 0) >= 45;
  }

  /** Somebody openly goes for somebody else. Friends on either side don't wait for the first blow to land. */
  private standBy(first: string, other: string, at: Vec, zone: string) {
    if (this.madness(first) || this.madness(other)) return;
    if (this.row && [first, other].every((id) => this.row!.sides.has(id))) return;
    for (const w of this.witnesses(at, zone, [first, other])) {
      const r = this.run(w);
      const [toA, toV] = [w.bonds[first], w.bonds[other]];
      if (r.foe || r.flee > 0 || r.peace || r.wait || !toA || !toV || this.atPeace(w, first) || this.atPeace(w, other)) continue;
      const foe = this.defends(w, other, first) ? first : this.together(w.id, first) && toV.relation !== 'friendly' && this.defends(w, first, other) && this.backs(w, first, toV) ? other : null;
      if (!foe || this.early.has(`${w.id}|${foe}`)) continue;
      this.early.set(`${w.id}|${foe}`, { to: foe === first ? other : first, t: this.clock });
      this.say(w, 'assist');
      this.fight(w, foe);
    }
  }

  /** Whether a friend helps somebody who started it. A decent person wants a reason, unless it is the player who asks. */
  private backs(w: Mind, first: string, toV: Bond) {
    return first === this.host.player().id || !this.cool(w) || w.moral < 50 || toV.relation === 'hostile' || toV.guilt >= 30 || toV.aggression >= 40;
  }

  /** Looks for people who are closing in on each other. */
  private closing() {
    for (const [k, e] of this.early) if (this.clock - e.t >= 40) this.early.delete(k);
    for (const m of [...this.state.minds]) {
      const { foe } = this.run(m);
      if (!foe || m.mad || [...this.early.keys()].includes(`${m.id}|${foe}`)) continue;
      const o = this.people().find((x) => x.id === foe);
      if (!o || o.zone !== this.zoneOf(m)) continue;
      const at = this.host.fighter(m.id) ?? m;
      if (dist(at, o) > 380 || (o.zone === 'over' && !this.sees(at, o))) continue;
      const f = this.began.get(this.duel(m.id, foe));
      const by = f && this.clock - f.t < 40 ? f.by : this.after(foe) === m.id ? null : m.id;
      if (by) this.standBy(by, by === foe ? m.id : foe, at, o.zone);
    }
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
    const v = this.mind(victim);
    const a = this.mind(by);
    if (v && this.atPeace(v, by)) {
      if (a && this.run(a).foe !== victim) return; // meant for somebody else, so the peace holds
      this.unspare(v, by);
    }
    const fresh = !this.fighting(by, victim, 40);
    const first = this.aggressor(by, victim);
    this.pin(victim, by);
    if (v) this.run(v).strike = 0;
    if (v && by === player) this.cry(v, by, fresh && first === by);
    if (a) this.run(a).strike = 0;
    const other = by === player ? v : victim === player ? a : null;
    if (other && !other.mad && (!other.after || other.after.how === 'truce')) other.after = { how: 'fight', tried: false };
    if (fresh && first === by) {
      if (by === player && !this.madness(victim)) this.brokePeace();
      const trusted = v?.bonds[by]?.relation;
      const broken = trusted === 'friendly';
      this.record(broken ? 'betrayal' : 'fight', `${this.name(by)} ${broken ? `turned on ${this.name(victim)}, who trusted them` : `attacked ${this.name(victim)}`}.`, [by, victim], { x: at.x, y: at.y, zone });
    }
    const trusted = v?.bonds[by]?.relation === 'friendly';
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
    if (this.row && [by, victim].every((id) => this.row!.sides.has(id))) return; // everybody there has made up their mind already
    const mad = this.madness(by) === 'rampage' ? by : this.madness(victim) === 'rampage' ? victim : null;
    for (const w of this.witnesses(at, zone, [by, victim])) {
      if (mad) {
        this.once(w, `blood:${by}:${this.host.day()}`);
        this.against(w, mad, mad === by ? victim : by);
        continue;
      }
      this.once(w, `blood:${by}:${this.host.day()}`); // no mystery where that came from
      const other = first === by ? victim : by;
      if (this.atPeace(w, first) || this.atPeace(w, other)) {
        if (!this.roused(w, first, other)) continue; // they are done with this fight, whoever else goes on
        this.unspare(w, first);
      }
      const toA = w.bonds[first];
      const toV = w.bonds[other];
      if ((this.run(w).foe === other && !this.joined(w.id, other, first)) || this.provoked(other, first)) {
        if (this.once(w, `help:${first}:${other}:${this.host.day()}`)) {
          if (toA && this.run(w).foe === other) nudge(toA, { trust: 6 });
          this.note(w, `Saw ${this.name(first)} step in against ${this.name(other)}, who was in a fight already.`, 4);
          this.sway(w, 2);
          this.see(w, first, { good: 6, skill: 6 });
        }
      } else if (this.once(w, `assault:${first}:${other}:${this.host.day()}`)) {
        if (toA) this.blame(w, toA, 18, -12, toV?.attachment);
        this.see(w, first, { good: -12, violent: 18, skill: 3 });
        this.sway(w, -2);
        this.note(w, `Saw ${this.name(first)} attack ${this.name(other)}.`, 5);
      }
      // Friends help, unless both of them are friends.
      const r = this.run(w);
      if (r.peace || r.wait) continue;
      if (toV && (this.after(other) === w.id || (this.fighting(other, w.id, 40) && this.began.get(this.duel(other, w.id))!.by === other))) { // that one was coming for them, so this is help
        this.fight(w, other);
        continue;
      }
      if (toA && this.defends(w, other, first)) {
        toA.relation = 'hostile';
        if (!r.foe) this.say(w, 'assist');
        this.fight(w, first);
      } else if (toV && toV.relation !== 'friendly' && this.together(w.id, first) && this.defends(w, first, other) && this.backs(w, first, toV)) this.fight(w, other);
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
    const f = this.began.get(this.duel(a, b));
    return !!f && this.clock - f.t < secs;
  }

  /** Somebody without a side sees a fight. Heroes try to end it, and others see a chance. Decided once per fight. */
  private judge(m: Mind, by: string, other: string) {
    if (!this.once(m, `judge:${this.duel(by, other)}:${this.host.day()}:${Math.floor(this.host.minutes() / 120)}`)) return;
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
    // Somebody they respect for it isn't the one they go for, now or afterwards.
    const awed = !this.scorn(m, toV.attachment);
    const target = !awed && toA.aggression > toV.aggression ? by : other;
    if (awed || this.rng() < 0.5) this.ambush(m, target);
    else r.wait = { a: by, b: other, t: 45 };
  }

  /** How likely they are to make somebody else's trouble worse, from 0 to 100. */
  private malice(m: Mind, ...bonds: Bond[]) {
    const { snap } = natureOf(this.who(m.id), 0);
    return clamp(snap * 0.25 + (Math.max(...bonds.map((b) => b.aggression)) - 10) * 0.6 + (45 - reins(m)) * 0.5, 0, 75) * (1 - m.hero / 120);
  }

  private ambush(m: Mind, target: string) {
    const b = m.bonds[target];
    if (!b || (m.noticed.includes(`awed:${target}`) && b.aggression < 50)) return; // they think too much of them
    if (!this.dares(m, target)) return; // a clever one lets it pass while others are looking
    // An opening, not a feud: they let go when the moment has passed.
    nudge(b, { aggression: 6 });
    if (target === this.host.player().id) this.part(m, null);
    this.note(m, `Used the chance to attack ${this.name(target)} while they were busy.`, 6);
    this.fight(m, target);
    this.say(m, 'threat');
  }

  /** Seeing somebody in trouble with a creature: help them, use the moment, or walk on. */
  private spot(m: Mind, r: Run) {
    if (r.foe || r.flee > 0 || r.peace || r.wait || r.help || m.hp < 45 || this.prey.includes(m.id)) return;
    for (const id of this.prey) {
      if (this.madness(id)) continue;
      const b = m.bonds[id];
      const o = b && this.people().find((x) => x.id === id);
      if (!o || o.zone !== 'over' || dist(o, m) > SIGHT || !this.sees(m, o)) continue;
      if (this.trapped(id)) { // nobody has to go near that. They only have to get away from it
        if (b.relation === 'friendly' && this.once(m, `spits:${this.host.day()}:${Math.floor(this.host.minutes() / 60)}`)) this.say(m, ['Get away from that thing! It can\'t follow you!', 'Keep moving! It can\'t leave its hole!'][Math.floor(this.rng() * 2)]);
        continue;
      }
      if (this.host.wounded && !this.host.wounded(id)) continue; // nothing has happened yet
      if (!this.once(m, `prey:${id}:${this.host.day()}:${Math.floor(this.host.minutes() / 60)}`)) continue;
      const care = m.hero + b.attachment * 0.5 + { friendly: 30, neutral: 0, hostile: -60 }[b.relation] + (this.together(m.id, id) ? 20 : 0) - b.aggression * 0.3 + this.plight(m, id);
      if (this.rng() * 100 < care) {
        r.help = { id, t: 25 };
        r.guard = id;
        this.say(m, 'assist');
        this.note(m, `Ran to help ${this.name(id)} against a creature.`, 5);
      } else if (b.relation !== 'friendly' && this.rng() * 100 < this.malice(m, b)) this.ambush(m, id);
      return;
    }
  }

  /** Whether the only thing after somebody sits in the ground and can't move. */
  private trapped(id: string) {
    const all = this.hunting(id);
    return all.length > 0 && all.every(isNest);
  }

  /** Everything that is after them. */
  private hunting(id: string): Fighter[] {
    const one = this.host.threat(id);
    return this.host.hunters?.(id) ?? (one ? [one] : []);
  }
  /** Whoever keeps dashing gets away even from a wolf. There is no point in running from bullets. */
  private outruns(enemies: Fighter[]) { return enemies.every((e) => !e.slots.some((s) => isGun(s.id) && s.ammo > 0)); }
  private peril(enemies: Fighter[]) {
    return enemies.reduce((n, e) => n + (POWER[e.species as keyof typeof POWER] ?? 1) * (0.4 + (0.6 * e.hp) / e.maxHp) * (e.big ? 2 : 1), 0);
  }
  private healthOf(id: string) {
    const p = this.host.player();
    return id === p.id ? p.hp ?? 100 : this.mind(id)?.hp ?? 100;
  }
  private might(id: string) {
    const p = this.host.player();
    const o = id === p.id ? null : this.mind(id);
    const weapon = o ? this.weapon(o) : p.weapon;
    return (weapon === 'fists' ? 2 : 2.7) * (0.3 + (0.7 * this.healthOf(id)) / 100);
  }

  /** How much somebody needs saving, and whether that could work. Above 0 makes it more likely. */
  plight(m: Mind, id: string): number {
    const enemies = this.hunting(id);
    if (!enemies.length) return 0;
    const hp = this.healthOf(id);
    const need = Math.min(30, (enemies.length - 1) * 12) + (hp < 40 ? 20 : 0) + (this.outruns(enemies) ? (hp > 50 ? -25 : -10) : 20);
    const risk = Math.max(0, this.peril(enemies) / (this.might(m.id) + this.might(id)) - 1) * 45 * (1.2 - m.hero / 125);
    return need - Math.min(70, risk);
  }

  /** How badly they want to get away from a fight with creatures. Above 0 they go. `ward` is who they are doing it for. */
  dread(m: Mind, enemies: Fighter[], ward: string | null): number {
    const odds = this.peril(enemies) / (this.might(m.id) + (ward ? this.might(ward) : 0));
    let want = (55 - m.hp) * 1.5 + clamp(odds - 1, -0.5, 1.5) * 30 + (50 - this.nerve(m)) * 0.5 - 4;
    const b = ward ? m.bonds[ward] : null;
    if (!ward || !b) return want;
    want += (m.iq - 100) * 0.15 - (m.hero - 40) * 0.5 - (m.moral - 50) * 0.15;
    const free = this.outruns(this.hunting(ward));
    // With a friend who can still run, both of them just leave. One who can't is hard to walk away from.
    if (this.together(m.id, ward) || (b.relation === 'friendly' && b.attachment >= 40)) want += free ? 25 : -b.attachment * 0.3;
    else want += (free ? 10 : 0) - b.attachment * 0.3;
    return want + (this.healthOf(ward) > 60 ? 10 : free ? 0 : -15);
  }

  /** Whoever they fought for has got away. Then they go too, unless something keeps them there. */
  private relieved(m: Mind, r: Run): boolean {
    if (!r.guard || m.mad || r.foe || r.flee > 0) return false;
    const p = this.host.player();
    const ward = r.guard === p.id ? (p.alive ? p : null) : this.mind(r.guard);
    const mine = this.hunting(m.id);
    const left = ward && this.hunting(ward.id).length > 0;
    if (!ward || !this.host.fighter(m.id) || (!left && !mine.length)) {
      if (!left) r.guard = null; // nothing to get away from
      return false;
    }
    const here = (ward === p ? p.zone : this.zoneOf(ward as Mind)) === this.zoneOf(m);
    if (left || (here && mine.some((e) => dist(e, ward) < CLEAR)) || this.stays(m, ward.id, mine)) return false;
    Object.assign(r, { guard: null, help: null });
    this.speak(m, ['They made it. Time to go!', 'That\'s enough. I\'m out of here!'][Math.floor(this.rng() * 2)]);
    if (m.withPlayer === 'follows' && ward === p && here) {
      r.regroup = true; // straight back to the player
      return false;
    }
    this.escape(m, r, mine.sort((a, b) => dist(a, m) - dist(b, m))[0]);
    r.fled = true;
    r.ran = this.clock;
    return true;
  }

  /** What makes somebody finish a fight they could walk away from. */
  private stays(m: Mind, ward: string, enemies: Fighter[]) {
    if (enemies.every((e) => e.hp < e.maxHp * 0.25)) return true; // almost done
    if (this.prey.some((id) => {
      const o = id !== m.id && id !== ward && this.people().find((x) => x.id === id);
      return o && o.zone === this.zoneOf(m) && dist(o, m) < SIGHT && (this.together(m.id, id) || m.bonds[id]?.relation === 'friendly');
    })) return true; // somebody else still needs them
    const quest = m.plan[m.step]?.do === 'progress' ? this.host.quest?.(m.id) : null;
    return quest?.kind === 'marked' && enemies.some((e) => dist(e, quest.at) < 40); // it carries what they came for
  }

  /** Creatures they didn't go looking for. Decided once, when it starts: some draw their weapon, and some would rather be somewhere else. */
  private stumbles(m: Mind, r: Run, mine: Fighter[]): boolean {
    const met = !!r.beset && this.clock - r.beset.t < 6;
    r.beset = { t: this.clock, stand: met && r.beset!.stand };
    if (met) return !r.beset.stand && this.clock - (r.ran ?? -99) > 9;
    // Nobody walks into a base by accident, and whoever travels with the player or helps somebody has a reason to be there.
    r.beset.stand = m.inside !== null || m.withPlayer === 'follows' || !!r.guard || !!r.need?.game || this.stays(m, m.id, mine) || this.rng() >= this.wary(m, mine);
    return !r.beset.stand;
  }

  /** How likely they are to run from creatures they stumble into, from 0 to 1. */
  wary(m: Mind, enemies: Fighter[]): number {
    const { nerve, snap } = natureOf(this.who(m.id), 0);
    const odds = this.peril(enemies) / this.might(m.id);
    return clamp(0.55 + (odds - 1) * 0.3 + (50 - nerve) * 0.006 + (70 - m.hp) * 0.005 - (snap - 30) * 0.004, 0.08, 0.92);
  }

  /** Whether a fight with creatures has become too much, for themselves or for somebody they are helping. */
  private outmatched(m: Mind, r: Run): boolean {
    if (m.mad || r.foe || r.flee > 0 || !this.host.fighter(m.id)) return false;
    const me = this.host.player().id;
    const mine = this.hunting(m.id).filter((e) => !isNest(e));
    const beside = !mine.length && m.withPlayer && this.host.threat(m.id) ? me : null;
    const ward = r.help?.id ?? beside;
    const all = [...new Set([...mine, ...(ward ? this.hunting(ward).filter((e) => !isNest(e)) : [])])];
    if (!all.length) return false;
    // Whatever is faster and still at their heels after all that running has to be fought, for a while at least.
    if (this.clock - (r.ran ?? -99) < 21 && mine.some((e) => dist(e, m) < 220 && (e.speed > RUN || !this.outruns([e])))) return false;
    const near = all.sort((a, b) => dist(a, m) - dist(b, m))[0];
    const off = mine.length > 0 && this.stumbles(m, r, mine);
    if (!off && (dist(near, m) > 330 || this.dread(m, all, ward) <= 0)) return false;
    const o = ward ? this.mind(ward) : null;
    const pals = !!ward && (this.together(m.id, ward) || m.bonds[ward]?.relation === 'friendly');
    r.help = null;
    this.escape(m, r, near);
    r.fled = true;
    r.ran = this.clock;
    this.speak(m, (off ? ['Not today!', 'Nope. I\'m leaving!'] : pals ? ['Let\'s get out of here!', 'Forget them, run!', 'We can\'t win this. Come on!'] : ward ? ['I can\'t. I\'m sorry!', 'There\'s nothing more I can do!'] : ['No, no, no. I\'m out of here!', 'Too much. Way too much!'])[Math.floor(this.rng() * (pals && !off ? 3 : 2))]);
    if (!ward) return true;
    this.note(m, `Was hurt while helping ${this.name(ward)} against creatures, and ${pals ? 'got both of them to run' : 'ran'}.`, 5);
    if (!o) return true;
    if (pals && !o.mad && !this.run(o).foe) {
      const q = this.run(o);
      this.escape(o, q, near);
      Object.assign(q, { dest: r.dest, help: null, fled: true }); // the same way, so they stay together
    } else if (!pals && o.bonds[m.id]) nudge(o.bonds[m.id], { trust: -6 });
    return true;
  }

  /** Backing off from creatures where there is no path to follow: inside, or while staying near the player. */
  private retreat(f: Fighter, from: Fighter[], world: World): Intent {
    const out = idleIntent(f.facing);
    const near = from.filter((e) => dist(e, f) < 460);
    if (!near.length) return out;
    let best = -Infinity;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const p = { x: f.x + Math.cos(a) * 70, y: f.y + Math.sin(a) * 70 };
      if (!world.env?.clear(f, p) || (f.depth === 0 && this.host.danger(p))) continue;
      const score = near.reduce((n, e) => n - 1e4 / Math.max(20, dist(e, p)), 0) + Math.cos(a - Math.atan2(f.vy, f.vx)) * 6;
      if (score <= best) continue;
      best = score;
      Object.assign(out, { aim: a, mx: Math.cos(a), my: Math.sin(a) });
    }
    return out;
  }

  chatting(id: string) { return this.chats.some((c) => c.a === id || c.b === id); }
  /** Whether two people stand on the same side. */
  together(a: string, b: string): boolean {
    const player = this.host.player().id;
    if (b === player) {
      const m = this.mind(a);
      return !!m && this.head(m) === (this.leader()?.id ?? player);
    }
    const [x, y] = [this.mind(a), this.mind(b)];
    return !!x && !!y && this.head(x) === this.head(y);
  }
  /** Who they are fighting. */
  after(id: string) { const m = this.mind(id); return m ? this.run(m).foe : null; }

  /** Whether creatures leave them alone for now, because they are after the same person. */
  sly(id: string) {
    const m = this.mind(id);
    const r = m && this.run(m);
    if (this.crow.holds(id)) return true;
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
    if (r.dest) r.chase = this.clock;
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
      this.began.delete(this.duel(a.id, other));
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
    if (!m.withPlayer && m.hero >= 50 && this.nerve(m) > 35) this.fight(m, player);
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
    this.began.delete(this.duel(id, player));
    for (const x of this.state.minds) {
      const foe = this.run(x).foe;
      const [mine, yours] = [x.bonds[id]?.relation, x.bonds[player]?.relation];
      if (foe === player && mine === 'friendly') this.settle(x, player);
      if (foe === id && yours === 'friendly') this.settle(x, id);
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
      ? b.trust >= (needs.trust ?? 0) && b.attachment >= (needs.attachment ?? -100) && b.guilt <= (needs.guilt ?? 100) && b.aggression <= (needs.aggression ?? 100)
      : b.trust * 0.5 + b.attachment * 0.6 - b.guilt * 0.4 - b.aggression * 0.3 + { friendly: 12, neutral: 0, hostile: -10 }[b.relation] - Math.max(0, r.hits - 1) * 4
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

  /**
   * The player tries to frighten them. The hurt and the timid run, and others who give in lower their weapon.
   * Null when the player started the fight: then they have nothing to back out of, and it is only talk.
   */
  scare(m: Mind): 'runs' | 'yields' | false | null {
    const p = this.host.player();
    const r = this.run(m);
    if (this.mood(m).at === 'you_attacked') return null;
    if (r.deaf === p.id) return false;
    const armed = p.weapon === 'fists' ? -10 : isGun(p.weapon) ? 18 : 8;
    if (20 + armed + (100 - m.hp) * 0.6 < this.nerve(m) * 0.9) {
      r.deaf = p.id;
      if (m.bonds[p.id]) nudge(m.bonds[p.id], { aggression: 10 });
      this.note(m, `${this.name(p.id)} tried to scare them in a fight. It didn't work.`, 3);
      return false;
    }
    if (this.nerve(m) >= 40 && m.hp >= 50) {
      this.settle(m, p.id);
      this.truce(m.id);
      m.after = { how: 'fight', tried: false };
      this.note(m, `They attacked ${this.name(p.id)}, who frightened them into giving up.`, 6);
      this.record('peace', `${this.name(p.id)} frightened ${this.name(m.id)} into giving up their attack.`, [p.id, m.id]);
      return 'yields';
    }
    this.note(m, `${this.name(p.id)} scared them off in a fight.`, 6);
    this.record('peace', `${this.name(p.id)} scared ${this.name(m.id)} off.`, [p.id, m.id]);
    m.after = { how: 'scared', tried: false };
    this.escape(m, r, p);
    return 'runs';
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
    if (!o || h.t <= 0 || !this.host.threat(h.id) || this.trapped(h.id)) {
      r.help = null;
      return false;
    }
    r.dest = dist(o, m) > 110 ? { x: o.x, y: o.y } : null;
    return true;
  }

  // ---------- scenes ----------

  /** The scene that is due, if everyone in it is free and nobody would have to appear out of thin air. */
  eventAt(p: Vec, visible: (m: Mind) => boolean): GameEvent | null {
    const now = this.host.minutes();
    const group = this.band().map((m) => m.id);
    this.prune(group);
    const { id: you, zone } = this.host.player();
    if (this.host.threat(you)) return null;
    // They go by the clock. They only wait for a fight to end, and after a while nobody has to be in the right spot anymore.
    const due = this.state.events.filter((e) => now >= e.from).sort((a, b) => Number(!!b.group) - Number(!!a.group) || a.from - b.from);
    // Strangers turn up outside and in houses, and not deep underground.
    return due.find((e) => (!!e.group || zone === 'over' || zone.startsWith('in:')) && this.complete(e, group) && e.cast.every((id) => {
      const m = this.mind(id);
      const r = m && this.run(m);
      if (!r || m.mad || this.crow.holds(id) || r.foe || r.flee > 0 || r.peace || r.chat || this.host.threat(id)) return false;
      return now >= e.from + 20 || (group.includes(id) ? this.zoneOf(m) === this.host.player().zone && (!!m.inside || dist(m, p) < 900) : !visible(m));
    })) ?? null;
  }

  /** A scene is about the people in it. When one of them has died, lost their mind or left the group, it doesn't happen at all. */
  private prune(group: string[]) {
    const now = this.host.minutes();
    this.state.events = this.state.events.filter((e) => e.cast.every((id) => this.mind(id) && !this.mind(id)!.mad) && (!e.group || now < e.from || this.complete(e, group)));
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

  /** A scene is over. They were just talking, so for a while nobody starts anything unless the scene itself did. */
  dismissed(cast: string[]) {
    for (const id of cast) {
      const m = this.mind(id);
      if (m) this.run(m).tired = Math.max(this.run(m).tired, 40);
    }
  }

  /** A scene ends in a fight. */
  clash(who: string, to: string) {
    const m = this.mind(who);
    const b = m?.bonds[to];
    if (!m || !b) return;
    this.began.set(this.duel(who, to), { by: who, t: this.clock, since: this.clock });
    const start = (x: Mind, foe: string) => {
      this.unspare(x, foe);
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
    Object.assign(r, { peace: null, wait: null, help: null, quiz: null });
    r.foe = foe;
    r.foeT = 25;
    r.bold = null;
  }

  /** Somebody died. `by` is whoever did it, or null for monsters and accidents. Some deaths leave nothing behind. */
  killed(victim: string, by: string | null, weapon: WeaponId | null, at: Vec, zone = 'over', trace = true, own = false, how: Fate | null = null) {
    const player = this.host.player().id;
    const first = by ? this.began.get(this.duel(by, victim))?.by ?? by : null;
    const fair = first !== by || (!!by && this.provoked(victim, by)); // the dead one had it coming
    const seen = this.witnesses(at, zone, [victim, by ?? '']);
    const v = this.mind(victim);
    const mad = this.madness(victim) === 'rampage';
    const cause = by || own ? null : how ?? (v && v.infected !== null && v.infected < 1 ? 'infection' : null);
    if (v && cause && cause !== 'crow' && cause !== 'trap') this.neglected(v, cause);
    if (v) this.orphan(v);
    if (v) this.state.gone[victim] = wantsOf(v);
    if (v?.wreck?.parts.length) this.host.spill?.(v.wreck.parts, at);
    this.state.minds = this.state.minds.filter((m) => m.id !== victim);
    this.runs.delete(victim);
    const body: Body = { id: victim, by, weapon: by || own ? weapon : null, x: Math.round(at.x), y: Math.round(at.y), zone, day: this.host.day(), at: Math.round(this.host.minutes()), found: [], examined: [], bones: false, own, cause, misled: [], saw: seen.map((w) => w.id),
      crews: this.groups(by),
      places: Object.fromEntries([...this.state.minds.map((m) => [m.id, this.whereabouts(m)])]) };
    const p = this.host.player();
    if (by === player || (p.zone === zone && dist(p, at) < 700)) {
      this.learn(victim);
      body.found.push(player);
    }
    if (by !== player && p.alive && !p.hidden && p.zone === zone && dist(p, at) < 700 && (zone !== 'over' || this.sees(p, at))) body.saw.push(player);
    if (by === player) this.did('hunt', victim);
    this.state.ideas = this.state.ideas.filter((i) => i.who !== victim && (i.to !== victim || i.state !== 'open'));
    if (v && trace) this.host.drop(v.slots, body);
    if (trace) this.state.bodies.push(body);
    if (by === player && weapon && weapon !== 'fists') this.state.cases.push({ victim, weapon });
    const lost = this.madness(victim);
    this.record(by ? 'kill' : 'death', by ? `${this.name(by)} killed ${this.name(victim)}${weapon && weapon !== 'fists' ? ` with a ${weapon}` : ''}${mad ? ', who had lost their mind' : fair ? `, who had started it${this.aimed(victim, by, null)}` : ''}.`
      : own ? `${this.name(victim)} took their own life.` : lost === 'run' ? `${this.name(victim)} ran into the white and never came back.` : `${this.name(victim)} ${cause ? FATE_TEXT[cause] : 'died. No person did it'}.`,
      by ? [by, victim] : [victim], { x: at.x, y: at.y, zone });
    const killer = by ? this.mind(by) : null;
    if (killer) {
      this.mourn(killer, victim);
      this.date(killer, victim, 4);
      this.solve(killer, victim);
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
      this.date(w, victim, 4);
      if (by) this.solve(w, victim);
      body.found.push(w.id);
      const r = this.run(w);
      const joined = r.foe === victim || (this.fighting(w.id, victim, 40) && !this.atPeace(w, victim)); // they were fighting them too
      if (r.foe === victim) r.foe = null;
      if (!by) {
        if (own) body.examined.push(w.id);
        this.note(w, own ? `Saw that ${this.name(victim)} took their own life.` : cause ? `Was there when ${this.name(victim)} ${FATE_TEXT[cause]}.` : `Saw ${this.name(victim)} die. No person did it.`, 6);
        this.strain(w, 6);
        continue;
      }
      // They saw who did it, so the weapon tells them nothing new about that person.
      this.once(w, `weapon:${by}:${victim}`);
      this.strain(w, 8);
      this.sway(w, mad ? -1 : -5);
      const scorn = this.scorn(w, loss);
      if (!fair && !mad && scorn >= 0.5) this.once(w, `unjust:${by}`);
      if (weapon && weapon !== 'fists' && !fair && !mad) w.cases.push({ victim, weapon });
      this.note(w, `Saw ${this.name(by)} kill ${this.name(victim)}${mad ? ', who had lost their mind' : fair ? `, who had started it${this.aimed(victim, by, w)}` : ''}.${loss > 50 ? ' They loved them.' : ''}`, 9);
      const b = w.bonds[by];
      if (!b) continue;
      if (mad || joined || before === 'hostile' || (fair && loss < 40)) {
        // Rid of somebody dangerous.
        nudge(b, { trust: before === 'hostile' ? 12 : 0, guilt: 6, attachment: joined && !mad ? 6 : 0 }); // it brings people together
        continue;
      }
      this.see(w, by, { good: -30, violent: 25, skill: 12 });
      const comrade = by !== player && this.together(w.id, by);
      nudge(b, { guilt: 70 * scorn, trust: -45 * scorn, attachment: -10 * scorn });
      if (!scorn) {
        // The kind who thinks more of somebody for it.
        nudge(b, { trust: 10, attachment: 8, aggression: -10 });
        this.once(w, `awed:${by}`);
        this.note(w, `Respects ${this.name(by)} for killing ${this.name(victim)} without a second thought.`, 6);
        if (by === player && w.bonds[by].relation !== 'hostile') this.say(w, AWED[Math.floor(this.rng() * AWED.length)]);
        continue;
      }
      if (loss > 50) {
        b.relation = 'hostile';
        this.fight(w, by);
      } else if (comrade && b.relation === 'hostile') b.relation = 'neutral'; // it comes up at the campfire
      if (scorn < 0.5) continue; // not nice, but not their business either
      if (by === player && w.withPlayer) {
        this.part(w, 'out');
        if (b.relation === 'friendly') b.relation = 'neutral';
      }
      if (w.party === by && !comrade) w.party = null;
    }
    if (killer && v) {
      // Saving somebody from an attacker is not forgotten.
      for (const w of seen) if (w.bonds[killer.id] && first === victim) nudge(w.bonds[killer.id], { trust: 6 });
    }
  }

  /** Somebody flew away. Whoever stood there knows that they made it, and everybody else only notices that they are gone. */
  left(id: string, at: Vec, riders: string[]) {
    const v = this.mind(id);
    this.state.away.push(id);
    if (!this.state.known.includes(id) && id !== this.host.player().id) this.state.known.push(id);
    if (v) {
      this.orphan(v);
      this.state.gone[id] = wantsOf(v);
      for (const m of this.state.minds) if (m.party === id) m.party = null;
    }
    this.state.minds = this.state.minds.filter((m) => m.id !== id);
    this.runs.delete(id);
    this.state.ideas = this.state.ideas.filter((i) => i.who !== id && (i.to !== id || i.state !== 'open'));
    for (const w of this.state.minds) if (!w.inside && !riders.includes(w.id) && dist(w, at) < 900) this.aloft(w, id);
  }
  private aloft(m: Mind, id: string) {
    if (m.dead.includes(id) || m.id === id) return false;
    m.dead.push(id);
    this.keep(m, id);
    delete m.bonds[id];
    delete m.seen[id];
    return true;
  }
  /** Who somebody knows got out in the plane, that the other one doesn't. `null` is the player. */
  flown(from: Mind | null, to: Mind | null): string[] {
    return this.state.away.filter((id) => id !== to?.id && (from ? from.dead : this.state.known).includes(id) && !(to ? to.dead : this.state.known).includes(id));
  }
  /** They hear about it. */
  spread(from: Mind | null, to: Mind) {
    const ids = this.flown(from, to).filter((id) => this.aloft(to, id));
    if (ids.length) this.note(to, `Heard from ${this.name(from?.id ?? this.host.player().id)} that ${ids.map((id) => this.name(id)).join(' and ')} got out of here alive, in a plane.`, 7);
    return ids;
  }

  /** Everybody who is still sane comes to the bottom for the end of it, and stays there. */
  summoned(): Mind[] {
    const all = this.state.minds.filter((m) => !m.mad && !this.crow.holds(m.id));
    for (const m of all) Object.assign(m, { plan: [step('descend')], step: 0, haunt: null });
    return all;
  }
  /** Who goes for whom once the talking is over. Everybody picks the one they hate most. */
  grudges(there: Mind[]): { by: string; to: string }[] {
    const player = this.host.player().id;
    return there.flatMap((m) => {
      const foe = Object.entries(m.bonds).filter(([id, b]) => (id === player || there.some((o) => o.id === id)) && !this.together(m.id, id) && (b.relation === 'hostile' || b.aggression >= 75)).sort((a, b) => b[1].aggression - a[1].aggression)[0];
      return foe ? [{ by: m.id, to: foe[0] }] : [];
    }).filter((d, i, all) => !all.slice(0, i).some((o) => o.by === d.to && o.to === d.by));
  }
  /** Whether anybody is still fighting somebody. */
  raging(there: string[]) { return there.some((id) => { const m = this.mind(id); return !!m && !!this.run(m).foe; }); }

  /** Roughly where somebody is, the way they would put it later. */
  private whereabouts(m: Mind) {
    return m.inside ? 'indoors' : this.region(m);
  }
  region(at: Vec): string {
    const biome = this.over.hexes.at(at.x, at.y)?.biome;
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

  /** The first thing they say on the day the world changed, before the talk goes on as usual. Only once. */
  news(m: Mind): string | null {
    const today = this.state.omens.filter((o) => o.day === this.host.day()).map((o) => o.what);
    const player = this.host.player().id;
    const grim = m.noticed.includes(`unjust:${player}`) || (m.bonds[player]?.guilt ?? 0) >= 65;
    const id = today.includes('grate') && this.state.minds.length + 1 <= 4 ? (grim ? 'grate_open_killer' : 'grate_open') : today.includes('ship') ? 'ship' : today.includes('dead_zone') ? 'dead_zone' : null;
    if (!id || !this.once(m, `omen:${id}`)) return null;
    return this.scene(m, id)[id].says;
  }

  /** Somebody dealt with an enemy that was after this contestant. */
  saved(id: string, by: string) {
    const m = this.mind(id);
    const b = m?.bonds[by];
    if (!m || !b || id === by || m.mad || this.madness(by)) return;
    nudge(b, { trust: 13, attachment: 12, aggression: -8, guilt: -4 });
    this.see(m, by, { good: 10, skill: 10 });
    if (b.relation === 'neutral' && b.guilt < 50 && b.trust >= 55 && b.attachment >= 12) b.relation = 'friendly';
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

  /** Whether somebody only travels with the player because there is a way out. That ends once they have come to trust them. */
  passing(m: Mind): boolean {
    return m.noticed.includes('fornow') && this.head(m) !== m.id && !this.content(m, true).ok;
  }

  /** Who doubts tonight that being in this group is any good for them. The same answer all night. */
  restless(seed: number): string[] {
    const day = this.host.day();
    const player = this.host.player().id;
    const members = this.band();
    const sour = grievances({ members, leader: this.leader()?.id ?? player, player }).map((g) => g.m.id);
    return members.filter((m) => {
      if (!m.bonds[player] || this.turning(m) || m.withPlayer === 'leads') return false;
      if (this.passing(m)) return new Rng(seed, `passing:${day}:${m.id}`).next() < (this.way(player) === 'plane' ? 0.25 : 0.5);
      if (sour.includes(m.id)) return false; // they have something else to say
      // Nobody joins for the first time only to leave the same evening. Whoever comes and goes anyway may.
      if (m.noticed.includes(`joined:${day - 1}`) && !m.noticed.includes(`solo:${day - 1}`)) return false;
      return !this.content(m).ok;
    }).sort((a, b) => this.content(b, true).miss - this.content(a, true).miss).slice(0, members.length > 4 ? 2 : 1).map((m) => m.id);
  }
  /** The contestant who leads the player's group, or null when the player does. */
  leader(): Mind | null { return this.state.minds.find((m) => m.withPlayer === 'leads') ?? null; }

  /** Whoever leads the player's group is gone. The rest stay with the player if they like them well enough. */
  private orphan(lead: Mind) {
    const mine = lead.withPlayer === 'leads';
    const rest = this.state.minds.filter((m) => m !== lead && m.party === lead.id);
    if (!mine) return;
    const player = this.host.player().id;
    const stay = rest.filter((m) => this.comes(m, player, { stay: true }).ok);
    for (const m of stay) Object.assign(m, { party: null, withPlayer: 'follows' });
    if (stay.length) this.host.tell(`You lead the group now: ${stay.map((m) => this.name(m.id)).join(', ')}`);
  }

  /** Everybody is only tied to the player for a moment, so that the leader leaving hands the group over to nobody. */
  private scatter() {
    for (const m of this.band()) if (m.withPlayer !== 'leads') Object.assign(m, { withPlayer: 'follows', party: null });
  }

  /** What everybody takes with them from the opening scene. `said` is what the player chose. */
  introduced(memory: string, said: string[], results: Result[]) {
    const at = 480; // 8:00
    const points = [...new Set(results.flatMap((t) => (t.do === 'recall' && t.text ? [t.text] : [])))].slice(0, 5);
    const player = this.host.player().id;
    const mine = said.map((t) => `${this.name(player)} said: "${t}"`);
    const all = [memory, ...points, ...mine].filter(Boolean).join(' ').slice(0, 1000);
    for (const m of this.state.minds) if (all) m.past.push({ day: 1, at, text: all, weight: 8 });
    for (const t of results) {
      const b = t.do === 'bond' && t.to ? this.mind(t.who)?.bonds[t.to] : null;
      // Only a first impression, however strongly it was written.
      if (b) nudge(b, Object.fromEntries(Object.entries(t.effect).map(([k, v]) => [k, clamp(v, -12, 12)])));
    }
  }

  /** What the talk around the fire changes. `said` is what the player chose. */
  gathered(memory: string, said: string[], results: Result[], restless: string[] = []) {
    this.mates = null;
    const day = this.host.day();
    const player = this.host.player().id;
    const group = this.band();
    const free = !this.leader(); // the player leads, and isn't bound to anything
    this.overheard(group.map((m) => m.id), [memory, ...results.map((t) => t.text ?? '')].map((text) => ({ who: null, text })));
    const points = results.flatMap((t) => (t.do === 'recall' && t.text ? [t.text] : [])).slice(0, 6);
    const keep = (m: Mind, text: string, weight = 7) => m.past.push({ day: day - 1, at: FIRESIDE, text: text.slice(0, 300), weight });
    for (const m of group) {
      // One entry for the whole night, so that a few campfires don't push out everything else.
      const night = [memory.slice(0, 300), ...new Set(points)].filter(Boolean).join(' ').slice(0, 2000);
      if (night) m.past.push({ day: day - 1, at: FIRESIDE, text: night, weight: points.length ? 8 : 7 });
      for (const t of points.length ? [] : said) keep(m, `Around the campfire ${this.name(player)} said: "${t}"`, 5);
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
    for (const m of group) m.noticed = m.noticed.filter((n) => !n.startsWith('neglect:') && !n.startsWith('refused:')); // it has been said
    this.state.ideas = this.state.ideas.filter((i) => this.mind(i.who)?.withPlayer === 'follows' && (!i.to || this.mind(i.to)));
    this.state.camp = null;
  }

  /** The player did something that somebody may have suggested. */
  did(goal: Wish, to: string | null = null, text = '') {
    this.tried(goal, text || { supplies: 'found something to eat', weapon: 'found a weapon', explore: 'reached a region they hadn\'t seen before', tower: 'got closer to the tower', investigate: `examined ${to ? `the body of ${this.name(to)}` : 'a body'}`, recruit: to ? `${this.name(to)} was asked to come along, and said yes` : 'somebody joined', peace: '', hunt: to ? `${this.name(this.host.player().id)} killed ${this.name(to)}` : 'killed somebody' }[goal]);
    for (const i of this.state.ideas) {
      if (!serves(i, goal) || i.state !== 'open' || i.goal === 'peace' || (i.to && i.to !== to) || ++i.count < ENOUGH[goal]) continue;
      this.judged(i, true);
    }
  }

  /** The player got a step further on the way to the tower. Everybody who travels with them hears of it, also those who are still on the stairs. */
  strode(text: string, by = this.host.player().id) {
    const p = this.host.player();
    for (const m of this.band()) {
      if (this.host.story().hasKey) m.holder = p.id;
      this.note(m, `${m.id === by ? `${text[0].toUpperCase()}${text.slice(1)}` : `${this.name(by)} ${text}`}.`, 5);
    }
    this.did('tower', null, text);
  }

  /** The player went against somebody's wish to leave the others in peace. */
  private brokePeace() {
    for (const i of this.state.ideas) if (i.goal === 'peace' && i.state === 'open') this.judged(i, false);
  }

  /** Night: what nobody even tried counts as ignored, and keeping the peace counts as done. */
  private settleIdeas() {
    for (const i of this.state.ideas) {
      if (i.state !== 'open') continue;
      const tried = i.count > 0 || this.state.efforts.some((e) => e.day === this.host.day() - 1 && serves(i, e.goal) && (!i.to || e.text.includes(this.name(i.to))));
      if (i.goal !== 'peace' && tried) this.sawTry(i);
      else this.judged(i, i.goal === 'peace', true);
    }
    this.state.last = { agreed: this.state.agreed, ideas: this.state.ideas };
    this.state.ideas = [];
    this.state.agreed = null;
  }

  /** It came to nothing, but the player did try. That isn't the same as being ignored. */
  private sawTry(i: Idea) {
    i.state = 'broken';
    const m = this.mind(i.who);
    const b = m?.bonds[this.host.player().id];
    if (!m || !b || m.withPlayer !== 'follows') return;
    nudge(b, { trust: 3 });
    m.past.push({ day: this.host.day() - 1, at: 1420, text: `${this.name(this.host.player().id)} tried to do what they had suggested, but it didn't work out: ${i.text}`, weight: 6 });
    this.host.tell(`${this.name(m.id)} saw that you tried`);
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
      this.record('bond', `${names} left the group to go their own way, on good terms.`, [id, player]);
      return;
    }
    keep(m, 'Left the group at the campfire.');
    this.loosen(m, 5);
    if (m.withPlayer) this.breakOff(m);
    m.party = null;
    for (const o of [player, ...group.map((x) => x.id)]) if (m.bonds[o]?.relation === 'friendly') m.bonds[o].relation = 'neutral';
    for (const o of group) if (o !== m && o.bonds[id]?.relation === 'friendly') o.bonds[id].relation = 'neutral';
    this.record('bond', `${names} walked out on the group around the campfire.`, [id, player]);
  }

  // ---------- who leads ----------

  /** Somebody at the fire who would rather lead this group themselves, or null. The same answer all night. */
  rival(seed: number): Mind | null {
    const player = this.host.player().id;
    const lead = this.leader()?.id ?? player;
    const day = this.host.day();
    const members = this.band();
    if (members.length < 2 || new Rng(seed, `rival:${day}`).next() < 0.5) return null;
    const claim = (m: Mind) => {
      const b = m.bonds[lead];
      if (!b || m.id === lead || m.mad || this.passing(m) || m.noticed.includes(`joined:${day - 1}`)) return 0;
      const sour = (this.content(m).ok ? 0 : 14) + Math.max(0, 50 - b.trust) * 0.5 + b.guilt * 0.25 + b.aggression * 0.2 + (m.noticed.includes(`neglect:${lead}`) ? 15 : 0) - Math.max(0, b.attachment) * 0.4;
      // Nobody takes over something they are happy with. Being many makes it harder to agree with one person.
      return sour <= 0 ? 0 : sour + (this.nerve(m) - 50) * 0.5 + ((m.independence ?? 50) - 50) * 0.25 + (m.iq - 100) * 0.2 + (members.length - 3) * 4;
    };
    const [first] = members.map((m) => ({ m, c: claim(m) })).sort((x, y) => y.c - x.c);
    return first.c >= 18 ? first.m : null;
  }

  /** Whether a contestant who leads hands it over when somebody asks for it. */
  yields(lead: Mind, to: string): boolean {
    const b = lead.bonds[to];
    return !!b && b.relation !== 'hostile' && liking(this.personOf(lead, to)) * 0.8 + (50 - this.nerve(lead)) * 0.5 + (50 - (lead.independence ?? 50)) * 0.4 > 8;
  }
  /** Whether whoever has just taken over wants the old leader gone. */
  expels(now: string, old: string): boolean {
    const m = this.mind(now);
    return !!m && liking(this.personOf(m, old)) < -12;
  }

  /**
   * Two people claim the group, and everybody has to choose. `favoured` is who they are used to. `choice` is whom the player follows
   * when the player is neither of them, or null for nobody. Gives back who went where.
   */
  split(old: string, now: string, favoured: string, choice: string | null = null): { sides: Record<string, string[]>; alone: string[] } {
    const player = this.host.player().id;
    const all = [player, ...this.band().map((m) => m.id)];
    const out = takeSides({
      a: old, b: now, favoured,
      joins: (id, lead, others) => {
        const [m, l] = [this.mind(id)!, this.mind(lead)];
        const rest = others.filter((x) => x !== id);
        return joins(this.judgeOf(m), this.personOf(m, lead), rest.map((x) => this.personOf(m, x)), {}).ok
          && (!l || admits(this.judgeOf(l), this.personOf(l, id), rest.map((x) => this.personOf(l, x)), {}).ok);
      },
      likes: (id, lead) => liking(this.personOf(this.mind(id)!, lead)),
      shuffle: (list) => {
        for (let i = list.length - 1; i > 0; i--) {
          const k = Math.floor(this.rng() * (i + 1));
          [list[i], list[k]] = [list[k], list[i]];
        }
        return list;
      },
    }, all.filter((id) => id !== player), choice ? { [player]: choice } : {});
    this.mates = null;
    for (const id of all) if (id !== player) Object.assign(this.mind(id)!, { withPlayer: null, party: null });
    for (const lead of [old, now]) {
      const mine = out.sides[lead];
      const along = lead === player || mine.includes(player);
      const top = this.mind(lead);
      if (top && along) top.withPlayer = 'leads';
      for (const id of mine) if (id !== player) Object.assign(this.mind(id)!, lead === player ? { withPlayer: 'follows' } : { party: lead });
    }
    for (const id of out.alone) {
      const m = this.mind(id)!;
      this.once(m, `solo:${this.host.day()}`);
      this.fireside(m, `${this.name(old)} and ${this.name(now)} fought over who leads the group, and it fell apart. They didn't go with either of them.`);
    }
    for (const [lead, other] of [[old, now], [now, old]]) {
      const top = this.mind(lead);
      if (top?.bonds[other]) nudge(top.bonds[other], { trust: -14, aggression: 12 });
      if (top) this.fireside(top, `${lead === now ? `Claimed the group that ${this.name(old)} led` : `${this.name(now)} claimed the group they led`}, and it broke in two. ${out.sides[lead].length ? `${out.sides[lead].map((x) => this.name(x)).join(', ')} came with them.` : 'Nobody came with them.'}`);
      for (const id of out.sides[lead]) {
        const m = this.mind(id);
        if (!m) continue;
        if (m.bonds[lead]) nudge(m.bonds[lead], { trust: 5, attachment: 3 });
        if (m.bonds[other]) nudge(m.bonds[other], { trust: -8, aggression: 4 });
        if (top?.bonds[id]) nudge(top.bonds[id], { trust: 8, attachment: 5 });
        const them = this.mind(other)?.bonds[id];
        if (them) nudge(them, { trust: -10, attachment: -5 });
        this.fireside(m, `The group broke in two, and they chose ${this.name(lead)} over ${this.name(other)}.`);
      }
    }
    this.record('bond', `${this.name(now)} challenged ${this.name(old)} for the group, and it broke apart.`, [now, old]);
    this.state.ideas = this.state.ideas.filter((i) => this.mind(i.who)?.withPlayer === 'follows');
    this.state.agreed = null;
    return out;
  }

  /** Somebody gives up the group without a fight, and everybody stays. */
  handOver(old: string, now: string) {
    const player = this.host.player().id;
    const all = this.band().map((m) => m.id);
    this.mates = null;
    for (const id of all) Object.assign(this.mind(id)!, now === player ? { withPlayer: 'follows', party: null } : id === now ? { withPlayer: 'leads', party: null } : { withPlayer: null, party: now });
    for (const id of all) {
      const m = this.mind(id)!;
      this.fireside(m, `${this.name(now)} leads the group from now on. ${this.name(old)} gave it up without a fight.`);
      if (id === now && m.bonds[old]) nudge(m.bonds[old], { trust: 8, attachment: 4 });
    }
    this.record('bond', `${this.name(old)} handed the group over to ${this.name(now)}.`, [old, now]);
    if (old === player) this.state.ideas = [];
    this.state.agreed = null;
  }
  private fireside(m: Mind, text: string) { m.past.push({ day: this.host.day() - 1, at: FIRESIDE, text: text.slice(0, 300), weight: 8 }); }

  /** The player walks out on the whole group. Somebody else has to lead it. */
  quit(harsh = false) {
    const group = this.band();
    const lead = this.leader() ?? [...group].sort((a, b) => b.iq * 0.4 + this.nerve(b) - a.iq * 0.4 - this.nerve(a))[0];
    if (!lead) return;
    this.scatter();
    for (const m of group) {
      this.breakOff(m, harsh);
      if (m === lead) continue;
      m.party = m.bonds[lead.id] && m.bonds[lead.id].relation !== 'hostile' ? lead.id : null;
    }
    lead.party = null;
    if (group.length > 1) this.host.tell(`${this.name(lead.id)} leads the group from here`);
  }

  /** The player asks to travel together. */
  tag(id: string, how: 'follows' | 'leads') {
    const m = this.mind(id)!;
    const player = this.host.player().id;
    this.impress(m, player);
    const before = this.hope(player, m) && !this.comes(m, this.leader()?.id ?? player, {}, true).ok;
    const promised = this.way(player);
    const fickle = m.noticed.includes(`solo:${this.host.day()}`) && this.host.minutes() < SOLO_UNTIL && !this.hope(player, m);
    const early = fickle && this.agreed(m, how, true).v.ok;
    const { ok, news, voices, reason } = early ? { ok: false, news: '', voices: [] as Voice[], reason: '' } : this.unite(m, how, true);
    if (!ok) {
      if (early) this.turned(m, m, null, 'I only just set out on my own. Give me until the afternoon, then ask me again.');
      if (!voices.length) this.note(m, `Turned ${this.name(player)} down when they asked to travel together${reason ? `. What they said: "${reason}"` : '.'}`, 2);
    }
    const line = early ? 'I only just set out on my own. Give me until the afternoon, then ask me again.'
      : voices.some((x) => x.theirs) ? `I'd be up for that. But it isn't my decision. I have to ask ${this.name(voices.find((x) => x.theirs)!.id)}.`
        : reason || (ok && before && how === 'follows' ? ((m.bonds[player]?.trust ?? 45) < 40 ? 'I don\'t trust you. But there\'s a way out now, and I\'d rather not be alone until then. So I\'m coming. For now.' : promised === 'plane' ? 'You have a plane? One that flies? ...Then I\'m coming with you.' : 'A way out of here? ...Alright. I\'m with you.')
          : m.lines[how === 'follows' ? (ok || voices.length ? 'join_yes' : 'join_no') : (ok || voices.length ? 'lead_yes' : 'lead_no')]);
    return { yes: ok, news, voices, line };
  }

  /** Somebody didn't want to travel together, or the one who leads them didn't. Everybody close enough heard why, above all whoever it was because of. */
  private turned(m: Mind, by: Mind, about: string | null, says: string) {
    const day = this.host.day();
    const p = this.host.player();
    const near = this.band().filter((o) => o !== m && (o.inside ?? 'over') === p.zone && dist(o, p) < 600).map((o) => o.id);
    const no = by === m ? `${this.name(m.id)} didn't want to travel with the group` : `${this.name(m.id)} would have travelled with the group, but ${this.name(by.id)}, who leads ${by.withPlayer ? 'it' : 'them'}, was against it`;
    this.tried('recruit', `${no}, and said: "${says.replace(/\.$/, '')}"`);
    if (this.state.refused.some((x) => x.day === day && x.of === m.id && x.by === by.id && x.says === says)) return;
    this.state.refused.push({ day, of: m.id, by: by.id, about, says, near });
    if (this.state.refused.length > 50) this.state.refused.shift();
    if (by === m) this.hear(m.id, `when asked to travel together: "${says}"`);
    for (const id of near) if (id !== by.id) this.note(this.mind(id)!, `${no}${id === about ? ' because of them' : about ? ` because of ${this.name(about)}` : ''}. What was said: "${says}"`, id === about ? 5 : 4);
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

  headOf(m: Mind) { return this.head(m); }
  /** Groups have changed in a way that isn't anybody walking out. */
  forgetCrew() { this.mates = null; }
  /** Takes somebody out of every group without a word. */
  detach(m: Mind) {
    this.orphan(m);
    Object.assign(m, { withPlayer: null, party: null });
    this.mates = null;
  }

  /** Everybody in the same group as somebody, themselves included. The player counts too. */
  crew(id: string): string[] {
    const player = this.host.player().id;
    const band = this.band().map((m) => m.id);
    if (id === player || band.includes(id)) return [player, ...band];
    const m = this.mind(id);
    if (!m) return [id];
    const head = this.head(m);
    return this.state.minds.filter((o) => o === m || (!o.mad && this.head(o) === head)).map((o) => o.id);
  }

  /** Nobody follows somebody who follows somebody else. Every group has one leader, and the rest are right behind them. */
  private untangle() {
    const led = this.leader();
    for (const m of this.band()) {
      if (m === led) m.party = null;
      else if (!led) Object.assign(m, { withPlayer: 'follows', party: null });
      else if (m.bonds[led.id]) Object.assign(m, { withPlayer: null, party: led.id });
      else Object.assign(m, { withPlayer: null, party: null });
    }
    for (const m of this.state.minds) {
      if (!m.party || m.withPlayer) continue;
      const top = this.mind(this.head(m));
      if (!top || top === m) continue;
      top.party = null; // they may have been following each other in a circle
      m.party = m.bonds[top.id] ? top.id : null;
    }
  }

  /** Puts people into one group behind one leader. Gives back whoever wants nothing to do with that. */
  private gatherBehind(lead: string, ids: string[]): Mind[] {
    const player = this.host.player().id;
    const top = this.mind(lead);
    const old = this.crew(lead);
    const out: Mind[] = [];
    for (const id of ids) {
      const m = this.mind(id);
      if (!m || m.mad || id === lead) continue;
      const never = !m.bonds[lead] || m.bonds[lead].relation === 'hostile' || top?.bonds[id]?.relation === 'hostile' || (ids.includes(player) && m.bonds[player]?.relation === 'hostile');
      if (never) {
        out.push(m);
        Object.assign(m, { party: null, withPlayer: null });
        this.note(m, `Didn't want to be in a group led by ${this.name(lead)}, and went their own way.`, 5);
        continue;
      }
      if (!this.crew(lead).includes(id)) {
        this.partner(m, lead);
        if (top) this.partner(top, id);
      }
      Object.assign(m, lead === player ? { withPlayer: 'follows', party: null } : { withPlayer: null, party: lead });
    }
    if (top) {
      const along = ids.includes(player);
      Object.assign(top, { party: null, withPlayer: along ? 'leads' : null });
      if (along && !old.includes(player)) this.partner(top, player);
    }
    return out;
  }

  /** The way out that somebody's group could take right now, and take others along on. */
  way(id: string): 'plane' | 'depths' | null {
    const story = this.host.story();
    if (story.plane.state === 'ready') {
      const crew = this.crew(id);
      const pilots = this.state.minds.filter((m) => !m.mad && m.noticed.includes('built'));
      if (pilots.some((m) => crew.includes(m.id))) return 'plane';
      // The player can offer it as long as it isn't somebody else's.
      if (!pilots.length && story.plane.seen && crew.includes(this.host.player().id)) return 'plane';
    }
    return story.opened ? 'depths' : null;
  }

  /** Whether somebody offers a way out that has a place for this person too. Almost everybody says yes to that, for now. */
  hope(by: string, m: Mind): boolean {
    const crew = this.crew(by);
    const way = crew.includes(m.id) ? null : this.way(by);
    return way === 'depths' || (way === 'plane' && (crew.length + this.crew(m.id).length <= SEATS + 1 || m.iq < SLOW));
  }

  /** Which of two leaders ends up leading everybody: the one with more people behind them who is less willing to be told what to do. */
  private chief(a: Mind, b: Mind): Mind {
    const weight = (m: Mind) => (m.independence ?? 50) + this.crew(m.id).length * 7 + this.nerve(m) * 0.3;
    return weight(b) > weight(a) ? b : a;
  }

  /**
   * Who would lead everybody if the player and somebody else travelled together, and whether whoever has to agree does.
   * Somebody alone decides for themselves. Whoever follows somebody can only put in a word with their leader. When two groups
   * become one, the leader who stays the leader decides about the other. `asked`: false when it was their own idea.
   * When the player asks to tag along, the other side leads, and whoever leads the player's group so far has to want that too.
   */
  private agreed(m: Mind, how: 'follows' | 'leads' | null, asked: boolean): { lead: string; judge: Mind; about: string; v: Verdict } {
    const player = this.host.player().id;
    const led = this.leader();
    const boss = this.mind(this.head(m)) ?? m;
    const mine = this.crew(player).length;
    const merge = this.crew(m.id).length > 1;
    const yields = asked && how === 'leads';
    const lead = led && !yields ? (merge ? this.chief(led, boss).id : led.id) : (how ?? (mine > 1 ? 'follows' : 'leads')) === 'follows' ? player : boss.id;
    const by = (judge: Mind, about: string, asker: string, v: Verdict) => ({ lead, judge, about, v: this.vouched(judge, v, asker, about) ? { ...v, ok: true } : v });
    // Somebody who offers it themselves has made up their mind, unless there is a person in the group they can't be around.
    const own = (v: Verdict): Verdict => (v.why === 'hostile' || v.why === 'evil' ? v : { ok: true, why: null, who: null, miss: 0 });
    if (led && yields) {
      const mine = by(led, boss.id, player, this.comes(led, boss.id));
      if (!mine.v.ok) return mine;
    }
    if (lead === boss.id) return by(boss, led?.id ?? player, m.id, asked || boss !== m ? this.lets(boss, led?.id ?? player) : own(this.lets(boss, led?.id ?? player)));
    if (!merge || lead === player) {
      const v = this.comes(boss, lead);
      const first = by(boss, lead, m.id, asked || boss !== m ? v : own(v));
      if (!first.v.ok || lead === player) return first;
    }
    const last = by(led!, boss.id, player, this.lets(led!, boss.id));
    return boss.bonds[led!.id]?.relation === 'hostile' ? by(boss, led!.id, m.id, this.comes(boss, led!.id)) : last;
  }

  /**
   * The player and somebody else want to travel together. Afterwards there is one group with one leader. Without `how`
   * whoever offers takes the lead, unless the player has a group already.
   */
  private unite(m: Mind, how: 'follows' | 'leads' | null, asked: boolean): { ok: boolean; news: string; voices: Voice[]; reason: string } {
    const player = this.host.player().id;
    const voices: Voice[] = [];
    const mine = this.crew(player);
    if (mine.includes(m.id)) return { ok: true, news: '', voices, reason: '' };
    const led = this.leader();
    const theirs = this.crew(m.id);
    const boss = this.mind(this.head(m)) ?? m;
    const merge = theirs.length > 1;
    for (const x of [boss, m]) this.impress(x, led?.id ?? player);
    if (led) this.impress(led, boss.id);
    // They already said yes out loud, so that is settled, whoever else is in the group.
    if (!asked) for (const id of mine) for (const b of [m.bonds[id], this.mind(id)?.bonds[m.id]]) if (b?.relation === 'hostile') b.relation = 'neutral';
    const deal = this.agreed(m, how, asked);
    const { lead, judge, about } = deal;
    if (!asked && !deal.v.ok && judge === boss && boss !== m) {
      // Their own leader is against it, so they come without them.
      m.party = null;
      this.note(m, `Left the group of ${this.name(boss.id)} to travel with ${this.name(player)}.`, 5);
      this.note(boss, `${this.name(m.id)} left their group to travel with ${this.name(player)}.`, 5);
      return this.unite(m, how, false);
    }
    const v = asked ? deal.v : { ...deal.v, ok: true };
    if (!v.ok) {
      const reason = this.why(v, about, lead !== judge.id);
      this.note(judge, `Didn't want ${merge || judge !== m ? `to join up with ${this.name(about)}` : `to travel with ${this.name(about)}`}. "${reason}"`, 4);
      this.turned(m, judge, v.who && v.who !== about ? v.who : null, reason);
      if (judge === m) return { ok: false, news: '', voices, reason };
      voices.push({ id: judge.id, theirs: judge !== led, line: `No. ${reason}` });
      return { ok: false, news: `${this.name(judge.id)} is against it`, voices, reason: '' };
    }
    if (judge !== m) voices.push({ id: judge.id, theirs: judge !== led, line: v.why ? `I don't like it. But if it matters that much to ${judge === led ? 'you' : `${this.name(m.id)}`}, fine.` : merge ? 'All of us together? ...Alright. More eyes, more hands.' : 'I don\'t see why not. Come on, then.' });
    const all = [...new Set([...mine, ...theirs])];
    // Those who wouldn't have come along without a way out. They may change their minds at night.
    const forNow = theirs.flatMap((id) => this.mind(id) ?? []).filter((x) => x.id !== lead && this.hope(player, x) && !this.comes(x, lead, {}, true).ok);
    this.partner(m, player);
    const out = this.gatherBehind(lead, all);
    for (const id of theirs) {
      const x = this.mind(id);
      if (!x || out.includes(x)) continue;
      this.once(x, `joined:${this.host.day()}`);
      x.noticed = x.noticed.filter((n) => n !== 'fornow');
      if (forNow.includes(x)) {
        x.noticed.push('fornow');
        this.note(x, `Wouldn't normally travel with ${this.name(player)}. Went along because there is a way out, and it seemed better to be with others for now.`, 6);
      }
      this.note(x, lead === player ? `Started following ${this.name(player)}.` : id === lead ? `Let ${this.name(player)} tag along.` : `${merge ? 'Their group joined up with' : 'Joined the group of'} ${this.name(player)}${lead === boss.id ? '' : ` and ${this.name(lead)}`}.`, 5);
    }
    // The player's own people have somebody new in charge.
    if (lead !== player && lead !== led?.id) for (const id of mine) {
      const x = this.mind(id);
      if (x && !out.includes(x)) this.note(x, `Their group joined up with the one of ${this.name(lead)}, who leads everybody now.`, 5);
    }
    if ((led && !(asked && how === 'leads')) || lead === player) this.did('recruit', m.id);
    if (out.length) this.host.tell(`${out.map((x) => this.name(x.id)).join(', ')} won't go along with this`);
    const names = theirs.filter((id) => !out.some((x) => x.id === id)).map((id) => this.name(id)).join(', ');
    const news = merge && (led || mine.length > 1) ? `The groups are one now. ${lead === player ? 'You lead' : `${this.name(lead)} leads`} everybody`
      : lead === player ? `${names} ${merge ? 'are' : 'is'} following you` : led && lead === led.id ? `${names} joins your group` : `${mine.length > 1 ? 'You are all' : 'You are'} tagging along with ${this.name(lead)}`;
    return { ok: true, news, voices, reason: '' };
  }

  /** The player and somebody else agreed to stick together in a conversation or a scene. Nobody takes that back. Gives back what to tell the player. */
  join(m: Mind, how: 'follows' | 'leads' | null = null): string {
    if (m.mad || !m.bonds[this.host.player().id]) return '';
    return this.unite(m, how, false).news;
  }

  /** Who would lead if two contestants travelled together, and whether whoever has to agree does. */
  private deal(m: Mind, o: Mind): { lead: string; judge: Mind; about: string; v: Verdict } | null {
    const player = this.host.player().id;
    const [a, b] = [this.head(m), this.head(o)];
    if (a === b) return null;
    const by = (lead: string, judge: Mind, about: string, asker: string, v: Verdict) => ({ lead, judge, about, v: this.vouched(judge, v, asker, about) ? { ...v, ok: true } : v });
    if (b === player) return { lead: player, judge: o, about: m.id, v: { ok: o.bonds[m.id]?.relation !== 'hostile', why: 'hostile', who: m.id, miss: 999 } }; // the player decides
    const y = this.mind(b)!;
    if (a === player) return by(player, y, player, o.id, this.comes(y, player));
    const x = this.mind(a)!;
    const [mine, theirs] = [this.crew(m.id).length, this.crew(o.id).length];
    const pilot = this.host.story().plane.state === 'ready' ? [x, y].find((z) => z.noticed.includes('built')) : null; // nobody else knows how to fly it
    const lead = pilot ?? (mine === 1 && theirs > 1 ? y : theirs === 1 ? x : this.chief(x, y));
    if (lead === y) return by(y.id, y, x.id, o.id, this.lets(y, x.id));
    if (theirs === 1 || y.bonds[x.id]?.relation === 'hostile') {
      const v = this.comes(y, x.id);
      if (!v.ok || x === m) return by(x.id, y, x.id, o.id, v);
    }
    return by(x.id, x, y.id, m.id, this.lets(x, y.id));
  }

  /** Two contestants want to stick together. Their leaders decide, and in the player's own group that is the player. */
  private team(m: Mind, o: Mind, s: Step) {
    const player = this.host.player().id;
    const d = this.deal(m, o);
    if (!d) return;
    if (this.head(m) === player || this.head(o) === player) {
      const x = this.head(m) === player ? o : m;
      this.say(x, `I have to talk to ${this.name(player)} first.`);
      x.plan.splice(x.step + 1, 0, { ...s, do: 'approach', who: player, about: 'ally', outcome: null, line: '', reply: '', talk: null, says: null, end: undefined, until: Math.min(1440, this.host.minutes() + 90) });
      return;
    }
    if (!d.v.ok) {
      s.end = `${this.name(d.judge.id)}, who leads the group, was against it`;
      this.say(d.judge, `No. ${this.why(d.v, d.about, d.lead !== d.judge.id)}`);
      for (const z of [m, o]) this.note(z, `${this.name(m.id)} and ${this.name(o.id)} wanted to stick together, but ${this.name(d.judge.id)} was against it.`, 5);
      return;
    }
    this.merge(m, o, d.lead);
  }

  /** Puts two contestants and everybody who is with them into one group. */
  private merge(m: Mind, o: Mind, lead: string) {
    const player = this.host.player().id;
    const all = [...new Set([...this.crew(m.id), ...this.crew(o.id)])];
    const old = this.crew(player);
    const out = this.gatherBehind(lead, all);
    if (!all.includes(player)) return;
    const fresh = all.filter((id) => !old.includes(id) && !out.some((z) => z.id === id));
    for (const id of fresh) this.once(this.mind(id)!, `joined:${this.host.day()}`);
    this.host.tell(fresh.length > 1 ? `The groups are one now. ${this.name(lead)} leads everybody` : `${fresh.map((id) => this.name(id)).join(', ')} joins your group`);
  }

  /** A scene ends with two contestants teaming up. Nobody joins or leaves the player's group that way. */
  pair(m: Mind, other: string) {
    const o = this.mind(other);
    if (!o || m.mad || o.mad || !m.bonds[other] || !o.bonds[m.id]) return;
    for (const [x, y] of [[m, o], [o, m]]) if (x.bonds[y.id].relation === 'hostile') x.bonds[y.id].relation = 'neutral';
    const band = this.band();
    if (band.includes(m) || band.includes(o)) {
      this.partner(m, other);
      this.partner(o, m.id);
    } else if (this.head(m) !== this.head(o)) this.merge(m, o, this.deal(m, o)!.lead);
  }

  /** Agreeing to travel together brings people a little closer. It doesn't make them friends, and nobody owes the other anything. */
  private partner(m: Mind, other: string) {
    const b = m.bonds[other];
    if (!b || !this.once(m, `partner:${other}:${this.host.day()}`)) return;
    nudge(b, { attachment: 4, trust: 4 });
    const pair = [m.id, other].sort();
    if (!this.mind(other)?.noticed.includes(`partner:${m.id}:${this.host.day()}`)) this.record('bond', `${this.name(pair[0])} and ${this.name(pair[1])} teamed up.`, pair, this.spotOf(m));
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
    const allied = this.band().includes(m);
    this.part(m, null);
    if (!b) return;
    nudge(b, harsh ? { trust: -30, attachment: -25, aggression: 25 } : { trust: -5, attachment: -3 });
    if (b.relation !== 'hostile') {
      if (harsh) b.relation = 'neutral';
    }
    if (harsh) this.strain(m, 4);
    this.note(m, harsh ? `${this.name(player)} told them they were done with them, and walked out${allied ? ' on them' : ''}.` : `${this.name(player)} stopped travelling with them, on good terms.`, harsh ? 7 : 5);
    if (allied) this.record('bond', `${this.name(player)} stopped travelling with ${this.name(m.id)}${harsh ? ', and was cruel about it' : ' on good terms'}.`, [player, m.id]);
  }

  // ---------- in the middle of something ----------

  /** What is going on with somebody the player wants to talk to. `other` is the contestant they are fighting. */
  mood(m: Mind): { at: SceneId | 'busy' | 'start' | 'mad'; other: string | null } {
    if (m.mad) return { at: 'mad', other: null };
    const r = this.run(m);
    const player = this.host.player().id;
    if (r.chat) return { at: 'busy', other: null };
    if (r.foe === player) return { at: this.began.get(this.duel(m.id, player))?.by === player ? 'you_attacked' : 'attacking_you', other: null };
    const after = this.state.minds.find((o) => o !== m && this.run(o).foe === m.id && this.zoneOf(o) === this.zoneOf(m) && dist(o, m) < 900);
    const other = r.foe ? r.foe : after?.id ?? null;
    if (other) {
      const f = this.began.get(this.duel(m.id, other));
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

  /** They won't even stop to listen. */
  snub(m: Mind) {
    this.run(m).saidT = 0;
    this.say(m, 'away', 2);
  }

  /** The player asks them to stop attacking somebody. They get asked once per fight. */
  standDown(m: Mind, other: string): boolean {
    const r = this.run(m);
    const player = this.host.player().id;
    const b = m.bonds[player];
    if (!b || r.deaf === other) return false;
    const likes = b.trust * 0.6 + b.attachment * 0.5 - b.guilt * 0.4 + { friendly: 25, neutral: 0, hostile: -60 }[b.relation] + (m.withPlayer ? 10 : 0);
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
    this.began.delete(this.duel(m.id, other));
    return true;
  }

  /** Whether they were talked out of fighting this person today. Then it takes an attack on them, or a new one on a friend, to bring it back. */
  private atPeace(m: Mind, other: string) { return m.noticed.includes(`spare:${other}:${this.host.day()}`); }
  /** Somebody they had made their peace with goes after a friend of theirs. The fight they walked away from doesn't count, nor one the friend started. */
  private roused(w: Mind, by: string, friend: string) {
    const f = this.began.get(this.duel(by, friend));
    const made = this.run(w).calm?.[by] ?? -Infinity;
    const rank = (id: string) => ['hostile', 'neutral', 'friendly'].indexOf(w.bonds[id]?.relation ?? 'hostile');
    if (!f || f.by !== by || f.asked || f.since <= made || this.clock - made < 10) return false;
    return rank(friend) >= 2 && rank(friend) > rank(by);
  }
  private unspare(m: Mind, other: string) {
    const key = `spare:${other}:${this.host.day()}`;
    m.noticed = m.noticed.filter((n) => n !== key);
  }

  /** Lets go of a fight, and of the reasons for it. */
  private settle(m: Mind, other: string) {
    const r = this.run(m);
    const s = m.plan[m.step];
    if (r.foe === other) Object.assign(r, { foe: null, foeT: 0, dest: null, path: [], aim: null, search: null });
    Object.assign(r, { flee: 0, tired: 90, deaf: null, before: null });
    this.once(m, `spare:${other}:${this.host.day()}`);
    r.quiz = null;
    (r.calm ??= {})[other] = this.clock;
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
    b.relation = 'friendly';
    m.after = null;
    this.note(m, `${this.name(player)} took their side against ${this.name(other)}.`, 7);
    const o = this.mind(other);
    // They count on it now, so they fight too, and don't have second thoughts about it.
    if (o && m.bonds[other]) {
      if (this.after(other) === m.id) m.bonds[other].relation = 'hostile';
      this.unspare(m, other);
      this.fight(m, other);
    }
    if (!o?.bonds[player]) return true;
    nudge(o.bonds[player], { trust: -40, aggression: 35, attachment: -15 });
    o.bonds[player].relation = 'hostile';
    if (o.withPlayer) this.part(o, 'goodbye');
    this.note(o, `${this.name(player)} sided with ${this.name(m.id)} against them.`, 6);
    return true;
  }

  // ---------- deciding ----------

  /** Where the person is whom they follow, as long as both are outside. */
  private tied(m: Mind): Vec | null {
    if (m.mad || m.inside || this.turning(m)) return null;
    if (m.withPlayer === 'follows') {
      const p = this.host.player();
      return p.alive && p.zone === 'over' ? p : null;
    }
    const lead = m.party && !m.withPlayer ? this.mind(m.party) : null;
    return lead && !lead.inside && !lead.mad ? lead : null;
  }

  private stray(a: Vec, b: Vec) { return beyond(a, b, this.host.reach?.()); }

  /** The same rope the player is on: where it pulls somebody who has strayed too far. Never through a wall or over a hole. */
  tug(id: string, f: Vec): Vec | null {
    const m = this.mind(id);
    if (m && this.quiet(this.run(m))) return null; // being dragged through the water makes as much noise as swimming
    const lead = m && this.tied(m);
    if (!lead) return null;
    const at = this.host.fighter(m.party ?? '') ?? lead;
    const d = dist(at, f);
    const off = this.stray(at, f);
    if (!off || off > 520 || !this.straight(f, at)) return null;
    for (let k = 40; k < d; k += 40) if (this.host.danger({ x: f.x + ((at.x - f.x) * k) / d, y: f.y + ((at.y - f.y) * k) / d })) return null;
    return { x: at.x, y: at.y };
  }

  /** Whoever strays too far from their leader drops what they are doing and catches up. */
  private heel(m: Mind, r: Run) {
    const lead = this.tied(m);
    if (!lead || !this.stray(lead, m)) return;
    const foe = r.foe ? this.people().find((o) => o.id === r.foe) : null;
    if (foe && dist(foe, m) < 110) return; // nobody turns their back on that
    if (r.foe || r.flee > 0) r.tired = Math.max(r.tired, 5);
    Object.assign(r, { foe: null, flee: 0, need: null, detour: null, peace: null, wait: null, help: null, stalk: null, quiz: null });
  }

  private choose(m: Mind, r: Run) {
    const p = this.host.player();
    if (!this.along(m) && this.host.dying(m) && !(r.foe && this.host.fighter(m.id))) { // in a fight, nobody looks at the ground
      if (!this.leave(m)) return;
      r.foe = null;
      if (!r.spot || this.host.dying(r.spot)) r.spot = this.host.refuge(m);
      r.dest = r.spot;
      return;
    }
    if (isNest(this.host.threat(m.id))) {
      this.interrupt(m.id); // other creatures leave people alone who are talking, but those things don't care
      if (this.once(m, `nest:${this.host.day()}:${Math.floor(this.host.minutes() / 60)}`)) this.say(m, (['There\'s something in the ground!', 'Watch the ground! It spits!', 'Not one of those again.'])[Math.floor(this.rng() * 3)]);
    }
    if (r.chat) {
      r.dest = null;
      return;
    }
    if (m.withPlayer) {
      const b = m.bonds[p.id];
      if (!b || b.relation === 'hostile') this.part(m, 'goodbye'); // anything less than that waits for the campfire
    }
    this.heel(m, r);
    r.room.goal = null;
    if (this.relieved(m, r) || this.outmatched(m, r)) return;
    if (m.inside ? this.indoors(m, r) : this.combat(m, r)) return;
    if (r.flee > 0) return;
    if (m.haunt) {
      if (this.host.minutes() > m.haunt.until || this.host.danger(m) || m.withPlayer || this.hunting(m.id).length) this.unhaunt(m);
      else {
        r.dest = dist(m, m.haunt) > 60 ? { x: m.haunt.x, y: m.haunt.y } : null;
        return;
      }
    }
    if (r.bound) {
      r.dest = null;
      if (!m.inside || m.withPlayer === 'follows' || m.party || this.leave(m)) r.bound = false;
      return;
    }
    if (Math.floor(this.clock) !== Math.floor(this.clock - TICK)) {
      this.scavenge(m);
      if (this.head(m) === m.id) this.tend(m, r);
    }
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
      else if (lead.withPlayer === 'leads' && m.bonds[p.id]?.relation === 'hostile') {
        m.party = null;
        this.host.tell(`${this.name(m.id)} is no longer travelling with you`);
      } else {
        const to = lead.inside && dist(m, lead) < 260 ? lead.inside : null;
        if (to !== m.inside && this.through(m, to)) this.move(m, to);
        r.dest = dist(m, lead) > 100 ? { x: lead.x, y: lead.y } : null;
        return;
      }
    }
    const s = m.plan[m.step];
    if (!s) {
      m.plan.push({ do: this.deep(m) ? 'descend' : this.host.minutes() > 1260 ? 'bunker' : 'explore', who: null, why: null, about: null, what: null, outcome: null, line: '', reply: '', talk: null, says: null, until: null, count: 1 });
      while (m.plan.length > 12) {
        m.plan.shift();
        m.step--;
      }
      return;
    }
    if (this.deep(m) && this.remain(m, r, s)) return;
    // Woke up indoors, and what they want to do is somewhere else.
    if (m.inside && this.outward(m, s)) {
      r.dest = null;
      r.rise = (r.rise ?? 0) + TICK;
      if (m.withPlayer !== 'leads' || r.rise > 5) this.leave(m);
      return;
    }
    r.rise = 0;
    const over = s.until !== null && this.host.minutes() >= s.until;
    if (!over && !this.act(m, r, s)) return;
    if (!this.deep(m) && !this.leave(m)) r.bound = true; // the step is over, but they still have to walk out, or wait for whoever tags along
    s.end ??= this.outcome(m, s, over);
    m.step++;
    Object.assign(r, { dest: null, spot: null, loot: null, count: 0, hold: 0, met: false });
  }

  /** Down where the way out is. Nobody leaves there without a good reason. */
  private deep(m: Mind) { return !!m.inside?.startsWith('depths') && !!this.host.story().opened; }

  /** Keeps to the depths with a step that was meant for outside. True while that settles it. */
  private remain(m: Mind, r: Run, s: Step): boolean {
    if (s.until !== null && this.host.minutes() >= s.until) return false;
    const done = (end: string) => {
      s.end ??= end;
      m.step++;
      Object.assign(r, { dest: null, spot: null, loot: null, count: 0, hold: 0, met: false });
      return true;
    };
    if (s.do === 'approach' || s.do === 'hunt') {
      const o = this.people().find((x) => x.id === s.who);
      if (!o || o.zone === m.inside) return false;
      const [here, there] = [m.inside!, o.zone].map((z) => Number(/^depths:(\d)$/.exec(z)?.[1] ?? 0));
      if (!there) return s.do === 'approach' && done('They weren\'t down in the depths');
      r.dest = null;
      if ((r.hold += TICK) > 8 && this.enter(m, `depths:${here + Math.sign(there - here)}`)) r.hold = 0;
      return true;
    }
    if (!['gather', 'explore', 'search', 'investigate'].includes(s.do)) return false;
    // Hunger and thirst are a good reason.
    if (s.do === 'gather' && ((m.food < 35 && !m.foods) || (m.water < 35 && !m.drinks))) return false;
    r.dest = null;
    return (r.hold += TICK) < (this.host.fighter(m.id) ? 2 : 20) || done('Stayed in the depths instead, close to the way out');
  }

  /** Whether a step of the plan has nothing to do with the place they are in. */
  private outward(m: Mind, s: Step) {
    const deep = m.inside!.startsWith('depths');
    if (s.do === 'descend') return !deep;
    if (s.do === 'progress') return this.over.buildings.get(m.inside!.split(':')[1])?.kind !== 'tower';
    return !['bunker', 'approach', 'hunt', 'salvage'].includes(s.do);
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
    if (s.do === 'repair') return this.host.story().plane.state === 'ready' ? 'It runs' : m.wreck?.missing.length ? `It still lacks the ${m.wreck.missing.map((p) => PART_NAMES[p]).join(' and the ')}` : 'It isn\'t finished yet';
    if (s.do === 'salvage') return s.part && m.wreck?.parts.includes(s.part) ? 'Has it now' : late ? 'There wasn\'t enough time for it' : 'Came back without it';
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
        : s.do === 'hunt' ? `kill ${who}` : s.do === 'investigate' ? `find out how ${who} died` : s.do === 'search' ? 'find out who is missing' : s.do === 'progress' ? 'get into the tower' : s.do === 'salvage' ? `find the ${s.part ? PART_NAMES[s.part] : 'missing parts'} for the plane` : s.do === 'repair' ? 'get the plane to fly' : s.do === 'board' ? 'get away in the plane' : s.do === 'descend' ? 'go down into the depths'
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

  /** Where they were before they came in here, so that they turn up at the right door. */
  readonly from = new Map<string, string>();
  private move(m: Mind, zone: string | null) {
    if (m.inside === zone) return;
    this.from.set(m.id, m.inside ?? 'over');
    m.inside = zone;
    Object.assign(this.run(m), { door: null, bound: false });
  }

  /** Walks to the door or the stairs while the player can see them. True once they are there, if they got stuck, or if nobody is looking. */
  private through(m: Mind, to: string | null): boolean {
    const r = this.run(m);
    const f = m.inside && !m.mad ? this.host.fighter(m.id) : null;
    const at = f && this.host.door?.(m.inside!, to, f);
    if (!f || !at) return true;
    if (!r.door || r.door.to !== to || this.clock - r.door.at > 2) r.door = { to, at: this.clock, t: 0, still: 0, was: { x: f.x, y: f.y }, done: false };
    const d = r.door;
    d.at = this.clock;
    r.room.goal = { x: at.x, y: at.y };
    if (d.done || dist(f, at) < 48) return d.done = true;
    if (this.host.threat(m.id)) return false; // first things first
    d.t += TICK;
    d.still = dist(f, d.was) > 30 ? 0 : d.still + TICK;
    if (!d.still) d.was = { x: f.x, y: f.y };
    return d.done = d.still > 5 || d.t > 20 + dist(f, at) / 40; // whoever finds no way stands still, too
  }

  /** Through a door. Whoever leads the player takes them along. False when they have to wait for them. */
  private enter(m: Mind, zone: string): boolean {
    if (!this.through(m, zone) || (m.withPlayer === 'leads' && !this.host.lead(m.id, zone))) return false;
    const from = m.inside;
    this.move(m, zone);
    // Whoever isn't there yet comes in later, see `choose`.
    for (const o of this.state.minds) if (o.party === m.id && (m.withPlayer || (o.inside === from && (from || dist(o, m) < 260) && this.through(o, zone)))) this.move(o, zone);
    return true;
  }

  /** Back outside, together with the player if they lead them. False when they have to wait. */
  private leave(m: Mind): boolean {
    if (!m.inside) return true;
    if (!this.through(m, null) || (m.withPlayer === 'leads' && this.host.player().zone === m.inside && !this.host.lead(m.id, null))) return false;
    for (const o of this.state.minds) if (o.party === m.id && o.inside === m.inside && (m.withPlayer || this.through(o, null))) this.move(o, null);
    this.move(m, null);
    return true;
  }

  /** Hunger, thirst, cold, heat or a mind close to giving out come before any plan. True while they deal with it. */
  private lacking(m: Mind, r: Run): boolean {
    const grave = m.infected !== null || m.water < 10 || m.food < 10;
    const searching = !!m.inside && !!r.spot && (r.need?.what === 'cure' || r.need?.what === 'food'); // that is what they went in for
    if (m.inside && !searching) {
      if (!grave || m.withPlayer || m.party) return false;
      if (!this.leave(m)) return true; // that can't wait until they feel like going out
    }
    const follows = m.withPlayer === 'follows' || !!m.party;
    if (!r.need) {
      if (this.clock < 5 || r.tired > 80) return false;
      const what = m.infected !== null && !follows ? 'cure' : m.temp > 70 && !follows ? 'cool' : m.temp < -70 ? 'warmth' : m.water < 25 || m.temp > 70 ? 'water' : m.food < 25 && !m.foods ? 'food' : m.mind < 22 && !m.withPlayer && !m.noticed.includes(`rest:${this.host.day()}`) ? 'rest' : this.dirty(m, r) ? 'wash' : null;
      if (!what || m.noticed.includes(this.dropped(what, grave))) return false;
      // Somebody who follows only leaves for something close by.
      if (follows && (what === 'cure' || what === 'cool' || what === 'rest' || what === 'warmth' || (what !== 'wash' && !this.closeBy(m, what)))) return false;
      this.attendTo(r, what);
      this.say(m, { water: 'I need water. Now.', cool: 'This heat is killing me. I have to get out of it.', food: 'I can\'t go on without food.', warmth: 'I have to get out of this cold.', rest: 'I need to sit down. Just for a moment.', cure: 'It got into my blood. There has to be a cure somewhere.', wash: 'I have to get this blood off me.' }[what]);
    }
    const q = r.need!;
    q.t += TICK;
    let done = q.t > (q.what === 'cure' ? 150 : 70) || (!!q.for && !this.crew(m.id).includes(q.for));
    if (done) this.once(m, this.dropped(q.what, grave));
    else if (q.what === 'rest') {
      if (q.hold >= 0 && q.t < 55 && this.retire(m, r)) return true;
      r.dest = null;
      if ((q.sat = (q.sat ?? 0) + TICK) >= 14) {
        if (!q.for) this.once(m, `rest:${this.host.day()}`);
        for (const o of this.nearCrew(m)) o.mind = Math.min(100, o.mind + 18);
        done = true;
      }
    } else if (q.what === 'warmth') {
      done = this.shelter(m, r, 'tundra', this.over.fires.filter((p) => this.reachable(m, p)));
    } else if (q.what === 'cool') {
      done = this.shelter(m, r, 'desert', this.shores(m, r));
    } else if (q.what === 'cure') done = this.forage(m, r, (i) => i === 'cure');
    else if (q.what === 'water' || q.what === 'wash') done = this.gather(m, r, step('gather', { what: 'water' }));
    else done = this.forage(m, r, isFood);
    if (done) {
      if (q.for && (q.what === 'cure' ? m.cures > 0 && m.infected === null : q.what === 'food' ? m.foods > 0 : q.what === 'water' && m.drinks > 0)) {
        r.owed = `${q.for}:${q.what}`;
        m.noticed = m.noticed.filter((n) => !n.startsWith(`passed:${r.owed}:`)); // now there is something to give
      }
      if (q.t < 1) this.once(m, this.dropped(q.what, grave)); // there is nothing to be had
      Object.assign(r, { dest: null, spot: null, loot: null, count: q.count, hold: q.hold, stuck: 0, need: null });
      return false;
    }
    return true;
  }

  /** Whether they have somebody else's blood on them, and water near enough to do something about it. Those who think ahead go further. */
  private dirty(m: Mind, r: Run): boolean {
    if (r.strike < 10 || !m.stains.some((s) => s !== m.id)) return false;
    const far = m.withPlayer === 'follows' || m.party ? 500 : m.withPlayer ? 1200 : m.iq < 85 ? 1200 : 4000;
    const shore = this.shores(m, r)[0];
    return !!shore && dist(shore, m) < far;
  }

  /** The closest spots where they can get into the water. */
  private shores(m: Mind, r: Run): Vec[] {
    return this.over.water.map((w) => {
      const a = Math.atan2(m.y - w.shallow.y, m.x - w.shallow.x);
      const k = blobRadius(w.shallow, a) - 30;
      return { x: w.shallow.x + Math.cos(a) * k, y: w.shallow.y + Math.sin(a) * k };
    }).filter((q) => this.reachable(m, q) && !r.given.has(`shore:${Math.round(q.x / 400)}:${Math.round(q.y / 400)}`)).sort((a, b) => dist(a, m) - dist(b, m));
  }

  /** Gets themselves, or whoever they do it for, out of the heat or the cold, and waits there until it is over. */
  private shelter(m: Mind, r: Run, from: BiomeId, relief: Vec[]): boolean {
    const { hexes } = this.over.hexes;
    const id = r.need?.for;
    const temps = [m.temp, (id && (this.mind(id) ?? (id === this.host.player().id ? this.host.needs?.() : null))?.temp) || 0];
    if (temps.every((t) => Math.abs(t) < 15)) return true;
    r.spot ??= [...relief, ...this.over.arrive.filter((p, i) => hexes[i].biome !== from && !['tundra', 'desert', 'white'].includes(hexes[i].biome) && this.reachable(m, p))].sort((a, b) => dist(a, m) - dist(b, m))[0] ?? null;
    // Out of it is out of it, wherever they were heading.
    const safe = this.over.hexes.at(m.x, m.y)?.biome !== from && this.over.hexes.locate(m.x, m.y).out < -120;
    r.dest = safe || (r.spot && dist(r.spot, m) < 40) ? null : r.spot;
    if (r.stuck > 6 && r.spot) {
      r.given.add(`shore:${Math.round(r.spot.x / 400)}:${Math.round(r.spot.y / 400)}`);
      Object.assign(r, { spot: null, stuck: 0 });
    }
    return !r.spot && !safe;
  }

  /** Under what name they remember that they looked for this in vain. When it is a matter of life and death they try again later. */
  private dropped(what: string, grave: boolean) { return `gave up:${what}:${this.host.day()}${grave ? `:${Math.floor(this.host.minutes() / 150)}` : ''}`; }

  private attendTo(r: Run, what: NonNullable<Run['need']>['what'], who?: string) {
    r.need = { what, for: who, t: 0, count: r.count, hold: r.hold };
    Object.assign(r, { dest: null, spot: null, loot: null, count: 0, hold: 0, stuck: 0 });
  }

  /** Everybody of their group who is right there, themselves included. */
  private nearCrew(m: Mind): Mind[] {
    return this.crew(m.id).flatMap((id) => this.mind(id) ?? []).filter((o) => o === m || (!o.mad && this.zoneOf(o) === this.zoneOf(m) && dist(o, m) < 450));
  }

  /** Looks for something that mostly lies around indoors, one house after the other. Zombies and mummies sometimes carry a cure, so those are fair game when they are close. True when they have it, or run out of places. */
  private forage(m: Mind, r: Run, wanted: (item: LootId) => boolean): boolean {
    const taken = this.host.taken();
    const open = (q: Vec) => !this.host.danger(q) && this.reachable(m, q);
    const cure = r.need?.what === 'cure';
    if (m.inside) return this.ransack(m, r, wanted);
    const drop = cure ? this.host.story().stuff.find((s) => s.zone === 'over' && wanted(s.item) && dist(s, m) < 600 && open(s) && !r.given.has(`stuff:${s.x}:${s.y}`)) : null;
    if (drop) {
      r.dest = { x: drop.x, y: drop.y };
      if (dist(m, drop) > 60 && r.stuck < 5) return false;
      r.given.add(`stuff:${drop.x}:${drop.y}`);
      r.stuck = 0;
      if (dist(m, drop) > 60 || !this.host.pocket?.(drop.item, drop)) return false;
      pack(m, drop.item);
      return true;
    }
    if (r.need?.game) return this.stalk(m, r, r.need.game);
    if (!r.spot) {
      const lying = this.over.loot.filter((l) => wanted(l.item) && !taken.has(l.id) && !r.given.has(l.id) && dist(l, m) < 3500 && open(l)).sort((a, b) => dist(a, m) - dist(b, m))[0];
      const door = lying ?? this.over.portals.filter((p) => {
        const [kind, id] = p.zone.split(':');
        const house = kind === 'in' ? this.over.buildings.get(id)?.kind : undefined;
        // Nobody keeps medicine in a hut.
        return !!house && (SHELTERS.includes(house) || house === 'study') && !(cure && house === 'hut') && !this.host.story().ruins.includes(id) && !r.given.has(p.id) && dist(p, m) < 9000 && open(p);
      }).sort((a, b) => dist(a, m) - dist(b, m))[0];
      const armed = m.taste[0] === 'fists' || this.weapon(m) !== 'fists';
      const sick = cure && armed && m.hp >= 50 ? (this.host.sick?.('over') ?? []).filter((q) => !r.given.has(q.id) && dist(q, m) < 1800 && open(q)).sort((a, b) => dist(a, m) - dist(b, m))[0] : undefined;
      if (sick && (!door || dist(sick, m) < dist(door, m) + 400)) {
        Object.assign(r, { hold: 0, stuck: 0 });
        r.need!.game = sick.id;
        if (r.need!.for && this.once(m, `drops:${this.host.day()}`)) this.say(m, 'Some of those things carry a cure. Let\'s get them!');
        return false;
      }
      if (!door) return true;
      Object.assign(r, { spot: { x: door.x, y: door.y }, loot: door.id, hold: 0, stuck: 0 });
    }
    r.dest = r.spot;
    if (dist(m, r.spot!) > 60 && r.stuck < 5) return false;
    let got = false;
    if (dist(m, r.spot!) < 130) {
      const zone = this.over.portals.find((p) => p.id === r.loot)?.zone;
      if (zone) {
        r.dest = null;
        if (this.enter(m, zone)) {
          r.hold = 0;
          return false;
        }
        if ((r.hold += TICK) < 12) return false; // whoever tags along can't come right now
      } else got = this.pick(m, this.over.loot.filter((l) => l.id === r.loot), wanted);
    }
    this.moveOn(r);
    return got;
  }

  /** Done with this place. */
  private moveOn(r: Run) {
    if (r.loot) r.given.add(r.loot);
    Object.assign(r, { spot: null, loot: null, dest: null, stuck: 0, hold: 0 });
  }

  private pick(m: Mind, list: Loot[], wanted: (item: LootId) => boolean): boolean {
    const taken = this.host.taken();
    let got = false;
    for (const l of list) {
      if (taken.has(l.id) || !carries(m, l.item)) continue;
      taken.add(l.id);
      pack(m, l.item);
      got ||= wanted(l.item);
    }
    return got;
  }

  /** Inside one of the houses: floor by floor, and on to the next one. */
  private ransack(m: Mind, r: Run, wanted: (item: LootId) => boolean): boolean {
    const here = m.inside!;
    const p = this.host.player();
    const leads = m.withPlayer === 'leads';
    r.dest = null;
    if (!r.door || this.clock - r.door.at > 1) r.hold += TICK;
    const out = () => {
      if (this.leave(m)) this.moveOn(r);
      return false;
    };
    const zones = this.floors(here);
    if (!r.spot || !zones.length) return out();
    if (leads && p.zone !== here) {
      // Went back outside, or up the stairs on their own.
      if (p.zone !== 'over' && r.hold < 15) this.host.lead(m.id, here);
      return p.zone === 'over' || r.hold >= 15 ? out() : false;
    }
    const f = this.host.fighter(m.id);
    if (f) {
      const near = <T extends Vec>(list: T[]) => list.sort((a, b) => dist(a, f) - dist(b, f))[0];
      if (r.need?.what === 'cure') {
        const sick = near(this.host.sick?.(here) ?? []);
        if (sick && m.hp >= 40 && r.hold < 25) {
          r.room.goal = { x: sick.x, y: sick.y };
          return false;
        }
        const drop = near(this.host.story().stuff.filter((s) => s.zone === here && wanted(s.item)));
        if (drop && r.hold < 35) {
          r.room.goal = { x: drop.x, y: drop.y };
          if (dist(f, drop) > 60 || !this.host.pocket?.(drop.item, drop)) return false;
          pack(m, drop.item);
          return true;
        }
      }
      const taken = this.host.taken();
      const loot = near(this.host.stock(here).filter((l) => !taken.has(l.id) && wanted(l.item) && carries(m, l.item)));
      if (loot) {
        r.room.goal = { x: loot.x, y: loot.y };
        if (dist(f, loot) > 60 && r.hold < 45) return false;
        return this.pick(m, [loot], wanted);
      }
    }
    if (r.hold < LOOK) return false;
    // Whoever travels with the player leaves everything else to them.
    if (!f && this.pick(m, this.host.stock(here), wanted)) return true;
    const next = zones[zones.indexOf(here) + 1];
    if (!next || r.hold > 60) return out();
    if (this.enter(m, next)) r.hold = 0;
    return false;
  }

  /** After a zombie or a mummy, for what it might carry. */
  private stalk(m: Mind, r: Run, id: string): boolean {
    const q = this.host.sick?.('over').find((x) => x.id === id);
    const quit = () => {
      r.given.add(id);
      Object.assign(r, { dest: null, hold: 0, stuck: 0 });
      r.need!.game = undefined;
      return false;
    };
    if (!q || r.stuck > 6 || m.hp < 35 || !this.reachable(m, q)) return quit();
    r.dest = { x: q.x, y: q.y };
    if (this.host.fighter(m.id) || dist(m, q) > 60) return false; // on the screen it is a real fight
    r.dest = null;
    if ((r.hold += TICK) < 5) return false;
    m.hp -= 5 + this.rng() * 15;
    this.host.slain?.(id);
    quit();
    if (this.rng() >= (q.kind === 'mummy' ? 0.15 : 0.05)) return false;
    pack(m, 'cure');
    return true;
  }

  /** Whatever useful lies at their feet goes into their pockets. Whoever is with the player leaves it to them. */
  private scavenge(m: Mind) {
    if (m.inside || m.mad || this.crew(m.id).includes(this.host.player().id)) return;
    const taken = this.host.taken();
    for (const l of this.over.loot) {
      if (Math.abs(l.x - m.x) > 130 || Math.abs(l.y - m.y) > 130 || taken.has(l.id) || !carries(m, l.item)) continue;
      taken.add(l.id);
      pack(m, l.item);
      return;
    }
  }

  /** A leader keeps an eye on the others. They share what they have, and go looking for the rest when it gets dire, unless something matters more to them. */
  private tend(m: Mind, r: Run) {
    if (m.mad || r.foe || r.flee > 0 || r.help || r.peace) return;
    const player = this.host.player();
    // Whoever they like best comes first.
    const crew = this.crew(m.id).sort((a, b) => (m.bonds[b]?.attachment ?? 0) - (m.bonds[a]?.attachment ?? 0));
    for (const id of crew) {
      if (id === m.id) { // the others look after them, too
        for (const want of lacks(m)) if (!spares(m, want) && this.share(id, want) !== 'none') return;
        continue;
      }
      const o = this.mind(id);
      const you = id === player.id ? this.host.needs?.() ?? null : null;
      const s: Shape | null = o ?? you;
      const at = o ?? player;
      if (!s || o?.mad || (o ? this.zoneOf(o) : player.zone) !== this.zoneOf(m) || dist(at, m) > 450) continue;
      const grave = lacks(s, true);
      for (const want of lacks(s)) {
        const turn = `:${id}:${want}:${this.host.day()}:${Math.floor(this.host.minutes() / 150)}`;
        if (m.noticed.includes(`cared${turn}`) || m.noticed.includes(`passed${turn}`)) continue;
        const dire = grave.includes(want);
        if (you?.own.includes(want)) { // they only have to use it
          this.once(m, `cared${turn}`);
          this.say(m, { food: 'You have food on you. Eat something.', water: 'Drink something, before you fall over.', cool: 'You\'re burning up. Drink something.', warmth: 'You\'re shaking. Light your torch.', medkit: 'You\'re bleeding everywhere. Use that medkit.', cure: 'You have a cure. What are you waiting for? Take it!', mind: '' }[want]);
          return;
        }
        const has = spares(m, want);
        if (!has) {
          const got = this.share(id, want);
          if (got === 'helped') this.once(m, `cared${turn}`);
          if (got !== 'none') return;
        }
        if (!has && !dire && (want === 'cool' || want === 'warmth') && this.once(m, `saw${turn}`)) {
          this.say(m, want === 'cool' ? `${this.name(id)}, you don't look good. We can't stay in this heat for long.` : `${this.name(id)}, your lips are blue. We can't stay out here for long.`);
          continue;
        }
        if (!has && (!dire || r.need || want === 'medkit')) continue; // wounds close on their own
        const owed = has && r.owed === `${id}:${want}`;
        if (owed) r.owed = null;
        if (!owed && busy(m, id, dire, !has)) {
          this.once(m, `passed${turn}`);
          if (!dire) continue;
          this.say(m, ['There is no time for that now. Keep up.', 'You\'ll have to hold on. This is more important.', 'We all have problems. We keep going.'][Math.floor(this.rng() * 3)]);
          this.note(m, `Saw that ${this.name(id)} was in a bad way (${WHY[want]}), and put something else first.`, 5);
          if (o) this.letDown(o, m.id, want);
          return;
        }
        if (has) {
          this.once(m, `cared${turn}`);
          this.supply(m, id, want);
          return;
        }
        if (!this.leave(m)) { // nothing can be done about it in here
          r.bound = true;
          continue;
        }
        this.once(m, `passed${turn}`);
        this.attendTo(r, want === 'mind' ? 'rest' : want as 'food' | 'water' | 'warmth' | 'cool' | 'cure', id);
        const name = this.name(id);
        this.say(m, { food: `${name} needs food. We look for some, now.`, water: `${name} needs water. This way.`, cool: `${name} can't take this heat anymore. Follow me, we get out of here.`, cure: `${name} needs a cure. Come on, hurry!`, warmth: `${name} is freezing. We have to get out of here.`, mind: `${name} can't go on like this. We find somewhere safe and sit down.`, medkit: '' }[want]);
        this.note(m, `Dropped everything to help ${name}, who was in a bad way (${WHY[want]}).`, 5);
        if (o) this.note(o, `${this.name(m.id)} dropped everything to help them.`, 6);
        return;
      }
    }
  }

  /** Gives something they have to somebody in their group. */
  private supply(m: Mind, id: string, want: Want) {
    const amount = handOver(m, want);
    this.say(m, { food: 'Here, eat something. You need it more than I do.', water: 'Drink this. Slowly.', cool: 'You\'re burning up. Here, drink this.', medkit: 'Hold still. Let me patch you up.', cure: 'Take this. Quickly.', mind: 'Hey. Look at me. We get through this together.', warmth: '' }[want]);
    const o = this.mind(id);
    if (!o) return this.host.hand?.(m.id, want);
    this.helped(o, m.id, want, amount);
    if (this.crew(id).includes(this.host.player().id)) this.host.passed?.(m.id, id, want);
  }

  /** Who in the group has something for somebody, is close enough to hand it over, and hasn't been asked yet. The nearest comes first. */
  private donors(id: string, want: Want): Mind[] {
    const p = this.host.player();
    const o = this.mind(id);
    const at = o ?? p;
    const zone = o ? this.zoneOf(o) : p.zone;
    const boss = o ? this.head(o) : this.leader()?.id ?? p.id;
    return this.crew(id).flatMap((x) => this.mind(x) ?? []).filter((m) => {
      const r = this.run(m);
      return m.id !== id && m.id !== boss && !m.mad && !r.foe && r.flee <= 0 && spares(m, want) && this.zoneOf(m) === zone && dist(m, at) < 450 && !m.noticed.includes(this.request(id, want));
    }).sort((a, b) => dist(a, at) - dist(b, at));
  }
  private request(id: string, want: Want) { return `asked:${id}:${want}:${this.host.day()}:${Math.floor(this.host.minutes() / 150)}`; }

  /** Whoever leads them has nothing for them, so it goes around the group: one after the other, until somebody gives them something. */
  share(id: string, want: Want): 'helped' | 'wait' | 'none' {
    const [m] = this.donors(id, want);
    if (!m) return 'none';
    if (this.clock - this.declined < 2.5 && this.clock >= this.declined) return 'wait'; // the last answer has to sink in
    this.once(m, this.request(id, want));
    const o = this.mind(id);
    const shape = o ?? this.host.needs?.();
    if (willing(m, id, !!shape && lacks(shape, true).includes(want))) {
      this.supply(m, id, want);
      return 'helped';
    }
    this.declined = this.clock;
    this.run(m).saidT = 0; // everybody should hear that
    const thing = { food: 'food', water: 'something to drink', cool: 'something to drink', medkit: 'a medkit', cure: 'a cure', warmth: '', mind: '' }[want];
    this.say(m, [`I have ${thing}. I'm not giving it to ${this.name(id)}.`, `For ${this.name(id)}? No. Ask somebody else.`, 'I need what I have. Sorry. Or not.'][Math.floor(this.rng() * 3)]);
    if (this.crew(id).includes(this.host.player().id)) this.host.tell(`${this.name(m.id)} has ${thing}, but won't give it to ${this.name(id)}`);
    this.note(m, `Had ${thing} when ${this.name(id)} needed it (${WHY[want]}), and kept it.`, 4);
    const b = o?.bonds[m.id];
    if (!o || !b) return 'wait';
    nudge(b, { trust: -8, attachment: -8 });
    this.see(o, m.id, { good: -6 });
    this.note(o, `${this.name(m.id)} had ${thing} when they needed it (${WHY[want]}), and wouldn't give it to them.`, 6);
    return 'wait';
  }

  /** Whether it comes down to the player, who doesn't lead them: nobody else in the group has anything for them, or wants to give it. */
  unmet(m: Mind, want: Want): boolean {
    const boss = this.mind(this.head(m));
    return !(boss && boss !== m && spares(boss, want)) && !this.donors(m.id, want).length;
  }

  /** Somebody in the group got what they needed, from `by`. */
  helped(m: Mind, by: string, want: Want, amount: number) {
    relieve(m, want, amount);
    const f = this.host.fighter(m.id);
    if (f) Object.assign(f, { hp: want === 'medkit' ? m.hp : f.hp, infected: m.infected });
    const b = m.bonds[by];
    if (b) nudge(b, want === 'cure' || want === 'medkit' ? { trust: 10, attachment: 8, guilt: -5 } : { trust: 5, attachment: 4 });
    this.see(m, by, { good: 7 });
    this.note(m, `${this.name(by)} looked after them when they were in a bad way (${WHY[want]}).`, want === 'cure' ? 8 : 5);
  }

  /** Whoever leads them saw what they needed, and didn't care enough. */
  letDown(m: Mind, by: string, want: Want) {
    this.once(m, `refused:${by}`);
    const b = m.bonds[by];
    if (b) nudge(b, { trust: -7, attachment: -4 });
    this.see(m, by, { good: -7 });
    this.loosen(m, 3);
    this.note(m, `${this.name(by)} saw that they were in a bad way (${WHY[want]}), and did nothing about it.`, 6);
  }

  /** Somebody in a group fell to something that others could have prevented. The rest look at whoever leads them. */
  private neglected(v: Mind, how: Fate | null) {
    const boss = this.head(v);
    if (boss === v.id || v.mad) return;
    const player = this.host.player().id;
    const ignored = v.noticed.includes(`refused:${boss}`);
    const what = `${this.name(v.id)} ${how ? FATE_TEXT[how] : 'lost their mind'}`;
    const upset: string[] = [];
    for (const id of this.crew(v.id)) {
      const o = this.mind(id);
      const b = o?.bonds[boss];
      if (!o || !b || o === v || id === boss) continue;
      nudge(b, ignored ? { trust: -30, attachment: -12, guilt: 25 } : { trust: -18, attachment: -6, guilt: 10 });
      this.once(o, `neglect:${boss}`);
      this.loosen(o, 5);
      this.note(o, `${what} while ${this.name(boss)} led the group${ignored ? ', and had known that they needed help' : ''}. They hold that against ${this.name(boss)}.`, 8);
      upset.push(id);
      // With the player around, that is something for the campfire.
      if (o.party !== boss || o.withPlayer || this.leader()?.id === boss || this.rng() > (ignored ? 0.75 : 0.4)) continue;
      o.party = null;
      if (b.relation === 'friendly') b.relation = 'neutral';
      this.say(o, 'You were supposed to look after us. I\'m done following you.');
      this.record('bond', `${this.name(id)} left ${this.name(boss)}'s group after ${what}.`, [id, boss], this.spotOf(o));
    }
    const lead = this.mind(boss);
    if (lead) {
      this.strain(lead, 8);
      this.note(lead, `${what} while they led the group.`, 8);
    } else if (boss === player && upset.length) this.host.tell(`${what}. ${upset.map((id) => this.name(id)).join(', ')} blame${upset.length > 1 ? '' : 's'} you`);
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

  /** Whoever is with the player leaves what lies around to them, apart from what they need right now. */
  private urgent(m: Mind, item: LootId): boolean {
    if (!carries(m, item)) return this.weapon(m) === 'fists' && this.better(m, item as WeaponId);
    if (item === 'cure') {
      const you = this.host.needs?.();
      return m.infected !== null && !m.cures && !(you && you.infected !== null && !you.own.includes('cure'));
    }
    return item === 'medkit' ? m.hp < 45 && !m.medkits : isFood(item) ? m.food < 30 && !m.foods : m.water < 30 && !m.drinks;
  }

  /** Taking what they can use from the room they are in. */
  private rummage(m: Mind, r: Run) {
    r.room.t -= TICK;
    if (!m.inside || r.foe || r.room.t > 0) return;
    r.room.t = 4 + this.rng() * 4;
    const taken = this.host.taken();
    const ours = this.crew(m.id).includes(this.host.player().id);
    const loot = this.host.stock(m.inside).find((l) => !taken.has(l.id) && (ours ? this.urgent(m, l.item) : carries(m, l.item) || this.better(m, l.item as WeaponId)));
    if (!loot) return;
    taken.add(loot.id);
    if (carries(m, loot.item)) pack(m, loot.item);
    else this.arm(m, loot.item as WeaponId);
  }

  /** How many people may see them attack somebody. Fools don't care, and the clever want nobody to know. */
  private audience(m: Mind) {
    // Whoever thinks that everybody has seen through them anyway doesn't hide it. How many may watch is a matter of nerve.
    const shameless = (m.image ?? 60) < 30 ? 1 + Math.floor(this.nerve(m) / 15) : 0;
    return Math.max(shameless, m.iq < 72 ? Infinity : m.iq < 90 ? 2 : m.iq < 115 ? 1 : 0);
  }

  /** Everyone who would see `m` do something to `id` right now, and might hold it against them. */
  private onlookers(m: Mind, id: string) {
    const target = this.people().find((o) => o.id === id);
    if (!target) return [];
    return this.people().filter((o) => {
      if (o.id === id || o.id === m.id || o.zone !== this.zoneOf(m) || this.madness(o.id)) return false;
      const b = this.mind(o.id)?.bonds;
      if (b && (b[id]?.relation === 'hostile' || (b[m.id]?.relation === 'friendly' && b[id]?.relation !== 'friendly'))) return false; // they'd be glad, or they'd keep quiet
      return [m, target].some((p) => dist(p, o) < SIGHT + 60 && (o.zone !== 'over' || this.sees(o, p)));
    });
  }

  /** Whether this is the moment to attack somebody. Defending themselves never has to wait. */
  dares(m: Mind, id: string): boolean {
    const o = this.mind(id);
    if (m.mad || this.madness(id) || (o && this.run(o).foe === m.id)) return true;
    const f = this.began.get(this.duel(m.id, id));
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
    if (!r.foe && r.flee <= 0 && this.wonder(m, r, all)) return true;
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
      // Being in the same group doesn't protect anybody.
      const near = all.filter((o) => o.id !== fear && m.bonds[o.id]?.relation === 'hostile' && !this.atPeace(m, o.id) && dist(o, m) < 420 && this.sees(m, o)).sort((a, b) => dist(a, m) - dist(b, m))[0];
      if (near) {
        if (m.hp > 35 || m.bonds[near.id].aggression > 85) {
          if (!this.stalked(m, r, near.id, near)) return r.stalk !== null;
          this.fight(m, near.id);
          this.say(m, 'threat');
        } else this.escape(m, r, near);
      }
    }
    if (r.fled && r.flee > 0 && r.dest && dist(r.dest, m) < 300) {
      // Got that far already, and something is still coming: on to the next place.
      const near = this.hunting(m.id).sort((a, b) => dist(a, m) - dist(b, m))[0];
      const { flee } = r;
      if (near) this.escape(m, r, near);
      r.flee = flee;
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

  /** Not a hothead, not cruel, and still thinking straight. */
  private cool(m: Mind) { return !m.mad && m.mind >= 30 && reins(m) >= 20 && natureOf(this.who(m.id), 0).snap < 50; }

  /** Whether they, or somebody they are with, have asked this person already today. */
  private asked(m: Mind, id: string) {
    const key = `confront:${id}:${this.host.day()}`;
    return m.noticed.includes(key) || this.crew(m.id).some((x) => this.mind(x)?.noticed.includes(key));
  }

  /** Suspecting somebody isn't the same as wanting them dead. They go over and ask. True while they are at it. */
  private wonder(m: Mind, r: Run, all: (Vec & { id: string })[]): boolean {
    const doubts = (id: string) => {
      const b = m.bonds[id];
      if (!b || b.aggression >= 70 || (b.relation === 'friendly' && b.attachment >= 40) || this.atPeace(m, id) || this.asked(m, id) || this.fighting(m.id, id, 60) || this.madness(id)) return false;
      if (this.mind(id)?.bonds[m.id]?.relation === 'hostile') return false;
      return b.relation === 'hostile' ? b.guilt >= 60 : b.guilt >= 45 && this.nerve(m) > 35 && m.noticed.some((n) => n.startsWith(`clue:${id}:`));
    };
    if (!r.quiz) {
      if (r.tired > 0 || r.chat || m.hp < 35 || !this.cool(m)) return false;
      const o = all.find((x) => dist(x, m) < 420 && doubts(x.id) && !this.together(m.id, x.id) && this.sees(m, x));
      if (!o) return false;
      r.quiz = { id: o.id, t: 0 };
    }
    const { quiz } = r;
    const o = all.find((x) => x.id === quiz.id);
    quiz.t += TICK;
    if (!o || quiz.t > 25 || dist(o, m) > 700 || !doubts(quiz.id)) {
      r.quiz = null;
      r.tired = Math.max(r.tired, 20);
      return false;
    }
    r.dest = dist(o, m) > 85 ? { x: o.x, y: o.y } : null;
    if (r.dest) {
      r.chase = this.clock;
      return true;
    }
    const suspect = this.mind(o.id);
    if (suspect && (this.run(suspect).foe || this.run(suspect).chat)) return true;
    const b = m.bonds[o.id];
    if (suspect) {
      this.once(m, `confront:${o.id}:${this.host.day()}`);
      r.quiz = null;
      this.confront(m, suspect);
      return true;
    }
    const was = b.relation;
    if (was === 'hostile') b.relation = 'neutral';
    if (!this.host.approach(m.id, step('approach', { who: o.id, about: 'murder' }))) {
      b.relation = was;
      return true;
    }
    // What you say now decides it, for everybody they are with.
    for (const x of this.crew(m.id).map((id) => this.mind(id))) {
      const c = x?.bonds[o.id];
      if (!x || !c || (x !== m && c.aggression >= 70)) continue;
      c.guilt = Math.min(c.guilt, 70);
      if (c.relation === 'hostile') c.relation = 'neutral';
    }
    this.once(m, `confront:${o.id}:${this.host.day()}`);
    r.quiz = null;
    return true;
  }

  /** Asking somebody to their face whether they killed a person. What they answer depends on what they did, and on who they are. */
  private confront(m: Mind, o: Mind) {
    const b = m.bonds[o.id];
    const roll = () => this.rng() * 100;
    const mine = this.state.bodies.filter((x) => m.dead.includes(x.id));
    const body = mine.find((x) => x.by === o.id && this.solved(m, x.id)) ?? [...mine].reverse().find((x) => m.noticed.includes(`clue:${o.id}:${x.id}`)) ?? mine.find((x) => x.id === this.topicOf(m)?.id);
    if (!b || !body) {
      if (b?.relation === 'hostile') this.settle(m, o.id);
      return;
    }
    const known = body.by === o.id && this.solved(m, body.id);
    const did = body.by === o.id;
    const name = this.name(body.id);
    const fair = did && this.state.log.some((e) => e.kind === 'kill' && e.who[0] === o.id && e.who[1] === body.id && /started it|lost their mind/.test(e.text));
    const honest = did && (known || roll() < o.moral * 0.9 - 20);
    const alibi = !did && this.vouches(m, o.id, body.id);
    const sure = !did ? alibi || roll() < 55 + b.trust * 0.35 + (m.iq - 100) * 0.4 - b.aggression * 0.3
      : honest ? roll() < (fair ? 75 : b.trust * 0.4 + b.attachment * 0.6 - 10) : !this.seesThrough(m, o.id);
    const { nerve, snap } = natureOf(this.who(m.id), 0);
    const attack = !sure && this.dares(m, o.id) && roll() < nerve * 0.35 + snap * 0.6 - 15 + (honest ? m.hero * 0.25 : 0) + (m.mind < 45 ? 15 : 0);
    const weapon = m.cases.find((c) => c.victim === body.id && c.weapon === this.weapon(o))?.weapon ?? null;
    const lines = confrontation({ name, weapon, known, honest, fair, sure, attack, pick: (list) => list[Math.floor(this.rng() * list.length)] });
    const done = () => this.answered(m, o, body.id, { did, honest, sure, attack });
    const [f, g] = [this.host.fighter(m.id), this.host.fighter(o.id)];
    if (f && g && dist(f, this.host.player()) < 750 && !this.host.threat(m.id) && !this.host.threat(o.id)) {
      this.run(m).chat = o.id;
      this.run(o).chat = m.id;
      this.chats.push({ a: m.id, b: o.id, lines: lines.map((text, i) => ({ who: i % 2 ? o.id : m.id, text })), i: 0, t: 0, done });
    } else done();
  }

  /** They have heard the answer. Whoever is with them goes along with it. */
  private answered(m: Mind, o: Mind, victim: string, { did, honest, sure, attack }: { did: boolean; honest: boolean; sure: boolean; attack: boolean }) {
    const [name, who] = [this.name(victim), this.name(o.id)];
    this.told(o, victim, false);
    if (did && !honest) this.record('lie', `${who} lied to ${this.name(m.id)} about the death of ${name}.`, [o.id, m.id], this.spotOf(o));
    this.note(o, `${this.name(m.id)} asked them to their face whether they killed ${name}. ${honest ? 'They admitted it' : 'They denied it'}.`, 6);
    if (o.bonds[m.id]) nudge(o.bonds[m.id], { trust: -4, aggression: sure ? 0 : 6 });
    const heard = this.crew(m.id).map((id) => this.mind(id)).filter((x): x is Mind => !!x && x !== o && !!x.bonds[o.id] && (x === m || (dist(x, m) < 500 && this.zoneOf(x) === this.zoneOf(m))));
    for (const x of heard) {
      const b = x.bonds[o.id];
      if (honest) this.told(x, victim, true);
      if (x !== m && b.aggression >= 70) continue; // that isn't about this
      this.note(x, `${x === m ? 'Asked' : `Heard ${this.name(m.id)} ask`} ${who} whether they killed ${name}. ${honest ? 'They admitted it' : 'They denied it'}, and ${sure ? honest ? 'it was easier to understand than expected' : 'it sounded true' : honest ? 'there was no excuse for it' : 'it sounded like a lie'}.`, 6);
      if (attack) continue;
      if (sure) {
        b.guilt = Math.min(b.guilt, honest ? 45 : 20);
        nudge(b, { trust: 6 });
      } else nudge(b, { trust: -8 });
      this.settle(x, o.id); // for today they leave it at that
    }
    if (attack) {
      this.turnOn(m, o.id);
      this.fight(m, o.id);
    }
  }

  private escape(m: Mind, r: Run, from: Vec & { id?: unknown }) {
    r.foe = null;
    r.from = typeof from.id === 'string' ? from.id : null;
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

  /** Where somebody stands, from -1 (they protect others) to 1 (a danger to everybody). It follows what they are like now, so it shifts over the week. */
  private menace(m: Mind) {
    if (m.mad) return m.mad === 'rampage' ? 1 : 0;
    const s = m.plan[m.step];
    const after = s?.do === 'hunt' && s.why !== 'justice' ? 0.4 : 0;
    // Everybody slips a little every night. That counts, but only by half, or by the middle of the week they would all be villains.
    const good = (x: Mind) => x.moral * 0.6 + x.hero * 0.4;
    const usual = this.state.minds.reduce((n, x) => n + good(x), 0) / Math.max(1, this.state.minds.length);
    return clamp(((50 + usual) / 2 - good(m)) / 30 + after, -1, 1);
  }

  /** Which side the game needs more of, from 1 (dangerous people are running out) to -1 (they are taking over). */
  private balance() {
    const all = this.state.minds;
    const share = all.reduce((n, m) => n + Math.max(0, this.menace(m) - 0.4) / 0.6, 0) / Math.max(1, all.length); // only those who really are
    return clamp((DANGER - share) / (share < DANGER ? DANGER : 0.4), -1, 1);
  }

  /** Whether luck is on somebody's side in this fight. Rolled once per fight, and only ever for the side that is running out. */
  private lucky(m: Mind) {
    const r = this.run(m);
    if (!r.luck || this.clock - r.luck.t > 20) {
      // Compared to the others as well: late in the week nobody is a saint, and the last decent one still counts.
      const own = this.menace(m);
      const most = this.state.minds.reduce((n, x) => n + this.menace(x), 0) / this.state.minds.length;
      const need = this.balance();
      const fit = need * (need > 0 ? Math.max(own, own - most) : Math.min(own, own - most));
      r.luck = { on: this.rng() < 0.9 * Math.sqrt(clamp(fit, 0, 1)), t: 0 };
    }
    r.luck.t = this.clock;
    return r.luck.on;
  }

  /** How hard a contestant hits another one. It keeps some good and some dangerous people around. Fights with the player are never tilted. */
  edge(by: string, to: string) {
    const [a, b] = [this.mind(by), this.mind(to)];
    if (!a || !b) return 1;
    const [mine, theirs] = [this.lucky(a), this.lucky(b)];
    if (mine === theirs) return 1;
    // Whoever is outnumbered needs more of it.
    return mine ? 1.5 : 0.6 / Math.max(1, this.state.minds.filter((o) => this.run(o).foe === to).length) ** 0.8;
  }

  /** A fight nobody is there to watch. Most end with somebody running away. */
  private brawl(m: Mind, r: Run, id: string) {
    const foe = this.mind(id);
    if (!foe || foe.inside) return;
    const weapon = this.weapon(m);
    foe.hp -= (weapon === m.taste[0] ? FAR_POWER[weapon] + (weapon === 'fists' ? 4 : 1) : FAR_POWER[weapon]) * this.rng() * 1.6 * TICK * 2 * this.edge(m.id, id);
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
    if (s.do === 'board') return this.board(m, r);
    if (s.do === 'salvage') return this.salvage(m, r, s);
    if (s.do === 'repair') return this.mend(m, r);
    if (s.do === 'investigate') {
      const body = this.state.bodies.find((b) => b.id === s.who);
      return !body || body.zone !== 'over' || !m.dead.includes(body.id) || body.examined.includes(m.id) || this.inspect(m, r, body);
    }
    if (s.do === 'search') return this.seek(m, r);
    if (s.do === 'explore') return this.wander(m, r) && ++r.count >= (s.count ?? 2);
    // Hunting and approaching both start with finding them.
    if (!m.bonds[s.who!]) return true;
    if (s.do === 'hunt' && this.atPeace(m, s.who!)) return true; // not today
    if (s.do === 'approach' && m.bonds[s.who!].relation === 'hostile') return true;
    const room = m.inside && this.people().find((o) => o.id === s.who && o.zone === m.inside);
    if (room) return this.corner(m, r, s, room);
    const at = m.inside ? null : this.find(m, s.who!);
    if (!at) {
      this.comb(m, r, s.who!, this.frantic(m, s));
      return false;
    }
    r.dest = at;
    const d = dist(at, m);
    if (!this.spotted(m, s.who!)) { // only where they were last seen
      r.jog = this.clock;
      return false;
    }
    if (d < 420) r.met = true;
    if (d > 110) r.chase = this.clock; // they can see them, and hurry
    if (s.do === 'hunt') {
      const prey = this.name(s.who!);
      this.record('plot', `${this.name(m.id)} set out to kill ${prey}${s.why ? { justice: ', for what they had done', game: ' to get closer to winning', grudge: ' over a grudge' }[s.why] : ''}.`, [m.id], undefined, true);
      if (d < 420) {
        if (r.tired > 0) r.dest = d > 300 ? at : null;
        if (r.tired > 0 || !this.stalked(m, r, s.who!, at)) return false;
        this.turnOn(m, s.who!);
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

  /** Somebody they set out to kill is right in front of them. */
  private turnOn(m: Mind, id: string) {
    const b = m.bonds[id];
    if (b.relation === 'friendly' || this.together(m.id, id)) this.record('betrayal', `${this.name(m.id)} turned on ${this.name(id)}, who used to be on their side.`, [m.id, id], this.spotOf(m));
    b.relation = 'hostile';
    b.aggression = Math.max(80, b.aggression);
    if (!this.turning(m)) return;
    this.part(m, null); // the one thing nobody waits for the campfire with
    m.party = null;
  }

  // ---------- searching for somebody ----------

  /** Once an hour everybody feels where the others are, only much more roughly than the player does. */
  private feel() {
    const hour = this.host.day() * 24 + Math.floor(this.host.minutes() / 60);
    if (hour === this.felt) return;
    this.felt = hour;
    this.pulse.clear();
    const t = this.now();
    const add = (id: string, at: Vec, zone: string) => this.pulse.set(id, { hex: this.over.hexes.locate(at.x, at.y).hex.index, indoors: zone !== 'over', t });
    for (const m of this.state.minds) add(m.id, m, this.zoneOf(m));
    const p = this.host.player();
    if (p.alive && p.zone !== 'void') add(p.id, p.map ?? p, p.zone);
    for (const m of this.state.minds) if (m.deep < 40) this.slip(m);
    for (const m of this.state.minds) if (m.deep < 40) this.slip(m);
  }

  /** Somebody they can see right now, out in the open. */
  private spotted(m: Mind, id: string) {
    if (m.inside) return null;
    return this.people().find((o) => o.id === id && o.zone === 'over' && dist(o, m) < SIGHT && (dist(o, m) < 60 || this.sees(m, o)) && this.reachable(m, o)) ?? null;
  }

  /** Whether they want to find somebody so badly that they would even look among the creatures. */
  private frantic(m: Mind, s: Step): boolean {
    const b = m.bonds[s.who!];
    if (!b || m.hp < 60 || m.withPlayer === 'leads' || this.weapon(m) === 'fists') return false;
    if (s.do === 'hunt') return b.aggression >= 85 || ((s.why === 'justice' || s.why === 'grudge') && Math.max(b.guilt, b.aggression) >= 65);
    return b.attachment >= 75;
  }

  /** Every floor of the building a zone belongs to. */
  private floors(zone: string): string[] {
    const [kind, id] = zone.split(':');
    const b = kind === 'in' ? this.over.buildings.get(id) : undefined;
    return b ? [...Array.from({ length: b.floors }, (_, n) => `in:${id}:${n}`), ...(b.basement ? [`in:${id}:-1`] : [])] : [];
  }

  /** The doors in an area. */
  private doorsIn(hex: number): Nook[] {
    if (!this.doors.size) {
      for (const p of this.over.portals) {
        const [kind, id] = p.zone.split(':');
        if (kind === 'depths') continue; // nobody goes down there after somebody else
        const b = kind === 'in' ? this.over.buildings.get(id) : undefined;
        const zones = b && b.kind !== 'tower' ? this.floors(p.zone) : [p.zone];
        const at = this.over.hexes.locate(p.x, p.y).hex.index;
        this.doors.set(at, [...(this.doors.get(at) ?? []), { key: p.id, x: p.x, y: p.y, zones, grim: !b || !(SHELTERS.includes(b.kind) || b.kind === 'study') }]);
      }
    }
    return this.doors.get(hex) ?? [];
  }

  /** Where they look next. What they felt decides whether that is inside or outside first, and where creatures live comes last, if at all. */
  private nook(m: Mind, c: NonNullable<Run['comb']>, frantic: boolean): Nook | null {
    const near = (list: Nook[]) => list.filter((q) => !c.tried.has(q.key) && this.reachable(m, q)).sort((a, b) => dist(a, m) - dist(b, m))[0];
    const doors = this.doorsIn(c.hex).filter((q) => !this.host.story().ruins.includes(q.zones[0].split(':')[1]));
    const mid = this.over.arrive[c.hex];
    const open = [mid, ...Array.from({ length: 6 }, (_, i) => ({ x: mid.x + Math.cos((i * Math.PI) / 3) * 560, y: mid.y + Math.sin((i * Math.PI) / 3) * 560 }))]
      .map((p, i): Nook => ({ ...p, key: `open:${i}`, zones: [], grim: false })).filter((p) => this.over.hexes.at(p.x, p.y)?.index === c.hex && this.env.standable(p.x, p.y));
    const safe = doors.filter((q) => !q.grim);
    const [first, second] = c.indoors ? [safe, open] : [open, safe];
    return near(first) ?? near(second) ?? (c.indoors && frantic ? near(doors.filter((q) => q.grim)) : null) ?? null;
  }

  /** Searches the area somebody was felt in, one place after the other. True whenever they are done with one. */
  private comb(m: Mind, r: Run, id: string, frantic = false): boolean {
    const hint = this.pulse.get(id);
    if (!hint) return this.leave(m) && this.wander(m, r);
    if (r.comb?.who !== id || r.comb.hex !== hint.hex || r.comb.indoors !== hint.indoors) r.comb = { who: id, hex: hint.hex, indoors: hint.indoors, tried: new Set(), at: null, t: 0 };
    const c = r.comb;
    const done = () => {
      if (c.at) c.tried.add(c.at.key);
      Object.assign(c, { at: null, t: 0 });
      r.stuck = 0;
      return true;
    };
    if (m.inside) {
      r.dest = null;
      const zones = c.at?.zones ?? [];
      const i = zones.indexOf(m.inside);
      if (i >= 0 && (c.t += TICK) < LOOK) return false;
      if (i >= 0 && i + 1 < zones.length) {
        if (this.enter(m, zones[i + 1])) c.t = 0;
        return false;
      }
      return this.leave(m) && i >= 0 && done();
    }
    c.at ??= this.nook(m, c, frantic);
    const { at } = c;
    if (!at) {
      c.tried.clear(); // all over again
      return this.wander(m, r);
    }
    r.dest = { x: at.x, y: at.y };
    r.jog = this.clock;
    if (r.stuck > 6) return done();
    if (dist(m, at) > (at.zones.length ? 60 : 130)) return false;
    if (!at.zones.length) return done();
    r.dest = null;
    if (!at.grim || this.host.player().zone === at.zones[0]) {
      if (this.enter(m, at.zones[0])) c.t = 0;
      return false;
    }
    if ((c.t += TICK) < 10) return false;
    const won = this.storm(m, at.zones[0], [m, ...this.state.minds.filter((o) => o.party === m.id && dist(o, m) < 400)]);
    const o = this.mind(id);
    const there = won && !!o?.inside && at.zones.includes(o.inside);
    if (!won && this.state.minds.includes(m)) this.note(m, `Looked for ${this.name(id)} where the creatures live, and was driven out.`, 5);
    if (there) return !this.enter(m, o!.inside!);
    return done();
  }

  /** In the same room as whoever they were looking for. */
  private corner(m: Mind, r: Run, s: Step, o: PlayerView | (Vec & { id: string; zone: string })): boolean {
    const p = this.host.player();
    const id = s.who!;
    r.met = true;
    r.dest = null;
    if (p.zone === m.inside) {
      // The player is in here, so it really happens.
      const f = this.host.fighter(m.id);
      const g = o.id === p.id ? p : this.host.fighter(id);
      if (!f || !g) return false;
      if (s.do === 'hunt') {
        const ready = r.tired <= 0 && this.stalked(m, r, id, o);
        r.dest = null;
        if (!ready) return false;
        this.turnOn(m, id);
        this.fight(m, id);
        return false;
      }
      r.room.goal = dist(f, g) > 70 ? { x: g.x, y: g.y } : null;
      if (dist(f, g) > 100 && (o.id === p.id || (r.hold += TICK) < 12)) return false;
      r.hold = 0;
      if (o.id === p.id) return this.host.approach(m.id, s);
      this.meet(m, this.mind(id)!, s);
      return true;
    }
    const other = this.mind(id);
    if (!other) return true;
    if (s.do !== 'hunt') {
      this.meet(m, other, s);
      return true;
    }
    const ready = r.tired <= 0 && this.stalked(m, r, id, o);
    r.dest = null;
    if (!ready) return false;
    // Out through the door, both of them. That hiding place is no good anymore.
    const at = { x: m.x, y: m.y };
    if (!this.leave(this.mind(other.party ?? '') ?? other)) return false;
    other.inside = null;
    Object.assign(other, at);
    const q = this.run(other);
    if (q.loot) q.given.add(q.loot);
    Object.assign(q, { spot: null, loot: null, dest: null, path: [] });
    this.leave(m);
    this.turnOn(m, id);
    this.fight(m, id);
    return false;
  }

  /** Where somebody is, as far as this contestant can tell. Null when they have no idea. */
  private find(m: Mind, id: string): Vec | null {
    const o = this.spotted(m, id);
    if (o) return { x: o.x, y: o.y };
    const last = m.seen[id];
    if (!last) return null;
    // They have felt them somewhere else since.
    const hint = this.pulse.get(id);
    if (hint && hint.t > last.t && (hint.indoors || hint.hex !== this.over.hexes.locate(last.x, last.y).hex.index)) return null;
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
        const shores = this.shores(m, r);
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
      for (const o of new Set([m, ...this.nearCrew(m)])) {
        if (o.stains.some((x) => x !== o.id)) this.note(o, 'Washed the blood off in the water.', 3);
        Object.assign(o, { water: 100, temp: Math.min(o.temp, 0), stains: [] });
      }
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
    const f = this.host.fighter(m.id);
    const { x, y } = f ?? m;
    if (f) lower(f);
    this.host.drop(m.slots, { x, y, zone: this.zoneOf(m) });
    m.slots.splice(0, m.slots.length, ...(isGun(w) ? [{ id: 'fists' as const, ammo: 0 }, slot] : [slot]));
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
    const quest = this.state.tower && this.host.day() >= SUMMON_DAY ? this.host.quest?.(m.id) : null;
    if (quest) {
      if (quest.kind === 'none') return true;
      const there = go(quest.at, { study: 75, marked: 190, beacon: 60 }[quest.kind]);
      if (there === null) return true;
      if (!there || !wait({ study: 20, marked: 14, beacon: 1 }[quest.kind])) return false;
      m.noticed = m.noticed.filter((x) => x !== 'climbed'); // now there is a reason to go up again
      this.note(m, { study: 'Read in an abandoned home downtown how to call whatever lives in the clouds. A creature carries what it takes.', marked: 'Went after the creature that carries the beacon.', beacon: 'Found the beacon for the tower.' }[quest.kind], 7);
      this.host.quested?.(m.id, quest.kind);
      return false;
    }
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
      if (this.host.day() >= SUMMON_DAY && !this.host.quest?.(m.id)) {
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
      const f = this.host.fighter(m.id);
      if (at[1] === '3') {
        // Waits at the entrance of the last chamber. What happens in there is for everyone to decide on their own.
        const last = f && this.host.edge?.(m.inside);
        r.room.goal = last && dist(f, last) > (r.met ? 90 : 60) ? { x: last.x, y: last.y } : null;
        if (last) r.met = !r.room.goal;
        return false;
      }
      if (r.hold < (f ? 3 : 22) || !this.enter(m, `depths:${Number(at[1]) + 1}`)) return false;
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
      const dear = Object.entries(m.bonds).filter(([, b]) => b.relation === 'friendly' || (b.trust >= 58 && b.guilt < 30)).sort((a, b) => b[1].attachment + b[1].trust - a[1].attachment - a[1].trust)[0];
      const next = [...(dear ? [step('approach', { who: dear[0], about: 'ally', until: this.host.minutes() + 150 })] : []), step('descend')];
      m.plan.splice(m.step, m.plan.length, ...next);
      Object.assign(this.run(m), { dest: null, spot: null, loot: null, count: 0, hold: 0 });
      this.leave(m);
      this.note(m, 'The way down into the depths opened. It might be the way out.', 8);
    }
  }

  /** The plane works. Some want a seat in it, others want it for themselves. */
  flock(at: Vec) {
    const near = this.state.minds.filter((m) => !m.mad && !m.party && !m.withPlayer && !m.inside && dist(m, at) < 15000).sort((a, b) => dist(a, at) - dist(b, at));
    for (const m of near.filter((x) => !x.noticed.includes('built')).slice(0, 5)) {
      m.plan.splice(m.step, m.plan.length, step('board'));
      Object.assign(this.run(m), { dest: null, spot: null, loot: null, count: 0, hold: 0 });
      this.note(m, 'Heard an engine running somewhere. Somebody got a plane to work.', 8);
    }
  }

  /** Comes across the wreck, or something that belongs to it. */
  private spy(m: Mind) {
    const at = this.over.plane;
    const { plane, stuff } = this.host.story();
    if (!at || plane.state === 'gone' || dist(m, at) > WRECK_SIGHT && !m.wreck) return;
    const lacks = PART_IDS.filter((p) => !plane.parts.includes(p));
    if (!m.wreck) {
      m.wreck = { missing: lacks, parts: [], searched: [] };
      this.note(m, `Found an old plane that came down long ago.${lacks.length ? ' Creatures have carried parts of it away. With those it might fly again.' : ''}`, 8);
      if (plane.state === 'ready') return;
      this.say(m, m.moral < 35 ? 'A plane... Nobody else needs to know about this.' : 'Is that a plane? If somebody could fix it...');
      // Claude decides tomorrow what they make of it. Whoever acts on instinct makes up their mind right here.
      const day = this.host.day();
      if (m.planned !== day && !m.party && m.withPlayer !== 'follows' && this.rng() * 100 < restless(m, natureOf(this.who(m.id), 0), day)) {
        m.plan.splice(m.step, 0, ...escape(m.wreck));
        Object.assign(this.run(m), { dest: null, spot: null, loot: null, count: 0, hold: 0, met: false });
      }
      return;
    }
    if (dist(m, at) < 300) m.wreck.missing = lacks;
    if (m.withPlayer || this.run(m).foe || !(m.wreck.parts.length || m.plan.slice(m.step).some((s) => s.do === 'salvage' || s.do === 'repair'))) return;
    for (const s of stuff) {
      const part = PART_IDS.find((p) => p === s.item);
      if (part && s.zone === 'over' && dist(s, m) < 260 && this.host.pocket?.(part)) {
        this.carry(m, [part]);
        return;
      }
    }
  }

  private carry(m: Mind, parts: PartId[], from = '') {
    m.wreck!.parts.push(...parts);
    const what = parts.map((p) => PART_NAMES[p]).join(' and the ');
    this.note(m, `Found the ${what} for the plane${from && ` in ${from}`}.`, 8);
    this.record('event', `${this.name(m.id)} got hold of the ${what} for the old plane.`, [m.id], this.spotOf(m));
  }

  /** The base they would try next: where the plan says, or where such a thing is most likely to be. */
  private lair(w: NonNullable<Mind['wreck']>, part: PartId, m: Mind, where?: string): Camp | null {
    const rank = (c: Camp) => {
      const i = LIKELY[part].findIndex((x) => x === siteOf(this.over, c));
      return i < 0 ? 9 : i;
    };
    const open = this.over.camps.filter((c) => !w.searched.some((x) => x.id === c.id) && (this.host.story().gate || !this.over.sealed.has(c.hex)) && !this.host.danger(c));
    const named = open.filter((c) => siteOf(this.over, c) === where);
    // They only go somewhere else if the plan didn't say where.
    return (where ? named : open).sort((a, b) => rank(a) - rank(b) || dist(a, m) - dist(b, m))[0] ?? null;
  }

  /** Into a base for a part of the plane. Far from the player's eyes, so it comes down to luck, arms and company. */
  private salvage(m: Mind, r: Run, s: Step): boolean {
    const w = m.wreck;
    const { plane } = this.host.story();
    if (!w || plane.state !== 'broken' || r.stuck > 12) return true;
    s.part ??= w.missing.find((p) => !w.parts.includes(p));
    const { part } = s;
    if (!part || w.parts.includes(part) || !w.missing.includes(part)) return true;
    const camp = this.lair(w, part, m, s.where);
    // On a map with few bases some of it just lies around.
    const loose = this.over.parts.some((p) => p.part === part && p.zone === 'over') && !this.host.taken().has(`part.${part}`) ? this.over.loot.find((l) => l.id === `part.${part}`) : null;
    if (m.inside && (loose || m.inside !== camp?.id)) {
      this.leave(m);
      return false;
    }
    if (loose) {
      r.dest = { x: loose.x, y: loose.y };
      if (dist(m, loose) > 60) return false;
      this.host.taken().add(loose.id);
      this.carry(m, [part]);
      return true;
    }
    if (!camp) return true;
    if (!m.inside) {
      r.dest = { x: camp.x, y: camp.y };
      if (dist(m, camp) > 80) return false;
      if (m.withPlayer) { // together it is a real fight, and you're the one to lead it
        this.say(m, `The ${PART_NAMES[part]} could be down there. You go first.`);
        return true;
      }
      if (this.host.player().zone === camp.id) return false; // somebody is busy down there
      r.hold = 0;
      this.enter(m, camp.id);
      return false;
    }
    r.dest = null;
    r.hold += TICK;
    // Nobody goes in there hurt if they can catch their breath first.
    if (r.hold < 18 || (m.hp < 75 && r.hold < 120) || this.host.player().zone === camp.id) return false;
    r.hold = 0;
    return this.raid(m, camp, w);
  }

  /** Going in where the creatures live. Far from the player's eyes, so it comes down to luck, arms and company. Not everybody comes back. */
  private storm(m: Mind, zone: string, crew: Mind[]): boolean {
    const camp = this.over.camps.some((c) => c.id === zone); // the castle too
    const men = camp ? this.host.guards?.(zone) ?? 0 : 5;
    const power = crew.reduce((sum, o) => sum + FAR_POWER[this.weapon(o)] * (0.4 + o.hp / 165), 0);
    const won = !men || this.rng() < clamp(0.3 + (power - men * 0.9) * 0.05 + (m.iq - 100) / 300, 0.05, 0.85);
    this.leave(m);
    if (men && camp) this.host.thin?.(zone, Math.min(men, won ? 2 : 1));
    for (const o of crew) {
      this.strain(o, men ? 4 : 1);
      if (men) o.hp -= won ? 10 + this.rng() * 30 : 30 + this.rng() * 45;
      if (o.hp > 0) continue;
      const at = { x: m.x, y: m.y };
      this.killed(o.id, null, null, at);
      this.host.died(o.id, at);
    }
    return won && this.state.minds.includes(m);
  }

  private raid(m: Mind, camp: Camp, w: NonNullable<Mind['wreck']>): boolean {
    const place = camp.name.replace(/^The /, 'the ');
    const crew = [m, ...this.state.minds.filter((o) => o.party === m.id && o.inside === camp.id)];
    const won = this.storm(m, camp.id, crew);
    if (!this.state.minds.includes(m)) return true;
    if (!won) {
      this.note(m, `Went into ${place} for a part of the plane, and was driven out.`, 6);
      return true;
    }
    // Whatever belongs to the plane comes along, also what they weren't looking for.
    const taken = this.host.taken();
    const here = this.over.parts.filter((p) => p.zone === camp.id && !taken.has(`part.${p.part}`)).map((p) => p.part);
    w.searched.push({ id: camp.id, place: siteOf(this.over, camp) });
    if (!here.length) {
      this.note(m, `Searched ${place} for parts of the plane. There was nothing.`, 5);
      return true;
    }
    for (const p of here) taken.add(`part.${p}`);
    this.carry(m, here, place);
    return true;
  }

  /** Fits what they carry, and puts the plane together once nothing is missing. The scene does the hammering, see `menders`. */
  private mend(m: Mind, r: Run): boolean {
    const at = this.over.plane;
    const { plane } = this.host.story();
    const w = m.wreck;
    if (!at || !w || plane.state !== 'broken' || r.stuck > 12 || (w.missing.some((p) => !w.parts.includes(p)) && !w.parts.length)) return true;
    if (m.inside) {
      this.leave(m);
      return false;
    }
    const k = this.state.minds.indexOf(m);
    r.dest = { x: at.x + Math.cos(k * 1.3) * 90, y: at.y + 50 + Math.abs(Math.sin(k * 1.3)) * 50 };
    if (dist(m, at) > 190) return false;
    if (dist(m, r.dest) < 40) r.dest = null;
    const fits = w.parts.filter((p) => !plane.parts.includes(p));
    if (fits.length) {
      plane.parts.push(...fits);
      const what = fits.map((p) => PART_NAMES[p]).join(' and the ');
      this.note(m, `Fitted the ${what} to the plane.`, 7);
      this.record('event', `${this.name(m.id)} fitted the ${what} to the old plane.`, [m.id], this.spotOf(m));
    }
    w.parts = [];
    w.missing = PART_IDS.filter((p) => !plane.parts.includes(p));
    if (w.missing.length) return true;
    r.mend = this.clock;
    return false;
  }

  /** Who is working on the plane right now. */
  menders() { return this.state.minds.filter((m) => !m.mad && !m.inside && this.clock - (this.run(m).mend ?? -9) < 1 && !this.run(m).foe); }

  /** It runs, and it was their work. They won't wait around for anybody's permission. */
  mended(ms: Mind[]) {
    for (const m of ms) this.note(m, 'Got the old plane to work.', 9);
    // Whoever leads the group decides what happens with it.
    for (const m of new Set(ms.map((x) => this.mind(this.head(x))))) {
      if (!m || m.withPlayer === 'follows') continue;
      this.once(m, 'built');
      m.plan.splice(m.step, m.plan.length, step('board'));
      Object.assign(this.run(m), { dest: null, spot: null, loot: null, count: 0, hold: 0 });
    }
  }

  /** The noise brought creatures, and nobody is there to see how it goes. */
  harried(m: Mind) {
    m.hp -= 8 + this.rng() * 30;
    this.strain(m, 2);
    if (m.hp > 0) return;
    const at = { x: m.x, y: m.y };
    this.killed(m.id, null, null, at);
    this.host.died(m.id, at);
  }

  /** The plane is gone, and everything about it with it. */
  grounded() { for (const m of this.state.minds) m.wreck = null; }

  /** What kind of pilot they are. Cold ones just go, slow ones tell everybody first, and the others wait and fetch those they care about. */
  private temper(m: Mind): 'cold' | 'slow' | 'kind' {
    return m.moral < 30 || ((m.independence ?? 50) >= 75 && m.hero < 40) ? 'cold' : m.iq < SLOW ? 'slow' : 'kind';
  }

  /** Somebody they still want to tell about the plane. `at` is null when they'd have to go looking. */
  private missed(m: Mind, slow: boolean): { id: string; at: Vec | null } | null {
    const crew = this.crew(m.id);
    const p = this.host.player();
    const plane = this.over.plane!;
    const all = Object.entries(m.bonds).filter(([id, b]) => {
      if (b.relation === 'hostile' || crew.includes(id) || m.noticed.includes(`told:${id}`) || !(slow || (b.relation === 'friendly' && b.trust >= 70) || b.attachment >= 40)) return false;
      const o = this.mind(id);
      if (!o) return id === p.id && p.alive;
      return !o.mad && !(o.plan[o.step]?.do === 'board' && dist(o, plane) < 500);
    }).map(([id]) => {
      // Slow ones shout so loudly about it that sooner or later somebody shouts back. The others know where to look for a friend.
      const o = this.people().find((x) => x.id === id && x.zone === 'over' && dist(x, m) < (slow ? 6000 : 3500) && this.reachable(m, x));
      return { id, at: this.find(m, id) ?? (o ? { x: o.x, y: o.y } : null) };
    });
    const seen = all.filter((x) => x.at).sort((a, b) => dist(a.at!, m) - dist(b.at!, m))[0];
    return seen ?? (slow ? all[0] ?? null : null);
  }

  /** What they say to the player about it, next to the plane or somewhere else. */
  private offer(m: Mind, here: boolean): Talk {
    const slow = this.temper(m) === 'slow', cold = this.temper(m) === 'cold';
    const b = m.bonds[this.host.player().id];
    const close = !!b && (b.relation === 'friendly' || b.attachment >= 40);
    const crowded = here && !!this.seating(m, true).left.length;
    const no: Choice = { say: 'Go without me.', to: 'no', effect: {}, act: null, found: null };
    const nodes = { no: { says: close ? 'You\'re sure? ...Then take care of yourself. Please.' : cold ? 'Your choice.' : 'Alright. Good luck down here.', options: [] } };
    if (!here) {
      return { ...nodes, yes: { says: slow ? 'Yes! It\'s that way. I think. No, that way!' : 'Good. Stay close, and don\'t tell anybody else.', options: [] }, start: {
        says: slow ? 'There you are! I fixed a plane! A real one! I\'m telling everybody. Do you want to come?' : 'I was looking for you. I got that old plane to run, and I\'m not leaving without asking you. Come with me.',
        options: [{ say: 'I\'m coming.', to: 'yes', effect: { trust: 6, attachment: 5 }, act: 'ally', found: null }, no] } };
    }
    return { ...nodes, wait: { says: slow ? 'Okay! I\'ll just sit here. Loudly.' : 'Not long. Everybody on this map has heard the engine.', options: [] }, start: {
      says: crowded ? (slow ? 'It flies! But I counted, and then I counted again, and there are more of us than seats.' : 'It runs. But there are more of us here than seats.') : slow ? 'It flies! I mean, it will. Probably. Get in!' : cold ? 'I have a seat left. I\'ll only say it once.' : close ? 'It runs. I kept a seat for you. Let\'s go home, wherever that is.' : 'It runs, and there is a seat left. Do you want it?',
      options: [{ say: crowded ? 'So who gets to go?' : 'Let\'s get out of here.', to: null, effect: {}, act: 'fly', found: null },
        ...(m.noticed.includes('waited') ? [] : [{ say: 'Give me a moment.', to: 'wait', effect: {}, act: 'wait' as const, found: null }]), no] } };
  }

  /** The player isn't ready yet. They only fall for that once. */
  holdOn(m: Mind) {
    this.once(m, 'waited');
    m.noticed = m.noticed.filter((x) => x !== 'offered');
    this.run(m).hold = -45;
  }

  // ---------- more people than seats ----------

  /** A fight over a seat. It is over as soon as it is clear who gets it, and nobody has to die for that. */
  row: { by: string; target: string; sides: Map<string, Stance>; t: number; tried: boolean } | null = null;
  /** The player has given up on a seat, or lost it. Until the next day. */
  grounding = 0;
  /** The day on which the player won a fight for a seat. */
  private earned = 0;
  get playerOut() { return this.grounding === this.host.day(); }

  /** Who gets to come along, and who stands there without a seat. Whoever is with the pilot comes first, then whoever they like best. */
  seating(m: Mind, withPlayer: boolean): { aboard: string[]; left: string[] } {
    const at = this.over.plane!;
    const me = this.host.player().id;
    const cold = this.temper(m) === 'cold';
    const all = this.state.minds.filter((o) => o !== m && !o.mad && !o.inside && !o.noticed.includes('noseat') && dist(o, at) < 500
      && (o.party === m.id || o.withPlayer === 'follows' || (o.plan[o.step]?.do === 'board' && !o.party))).map((o) => o.id);
    const rank = (id: string) => fondness(m, id) + (this.mind(id)?.party === m.id || (id === me && m.withPlayer) ? 100 : 0) + (this.mind(id)?.noticed.includes('seatwon') || (id === me && this.earned === this.host.day()) ? 500 : 0);
    // People who came with the player only get in if the player does.
    const able = [...all.filter((id) => withPlayer || this.mind(id)!.withPlayer !== 'follows'), ...(withPlayer ? [me] : [])]
      .filter((id) => m.bonds[id] && (m.bonds[id].relation !== 'hostile' || rank(id) >= 400) && this.mind(id)?.bonds[m.id]?.relation !== 'hostile' && (!cold || rank(id) >= 40 || id === me));
    const aboard = able.sort((a, b) => rank(b) - rank(a)).slice(0, SEATS);
    return { aboard, left: [...all, ...(withPlayer ? [me] : [])].filter((id) => !aboard.includes(id)) };
  }
  riders(m: Mind): Mind[] { return this.seating(m, false).aboard.map((id) => this.mind(id)!); }

  private line(list: readonly string[], name = '') { return list[Math.floor(this.rng() * list.length)].replaceAll('{name}', name); }

  /** They stay on the ground, whatever happens. */
  private stay(m: Mind) {
    this.once(m, 'noseat');
    if (m.plan[m.step]?.do === 'board') m.plan.splice(m.step, m.plan.length, step('explore', { count: 20 }), step('bunker', { until: 1440 }));
  }

  /**
   * Everybody hears that there aren't enough seats. Whoever has one may give it to somebody they love, and whoever has none
   * takes it, begs, or won't have it. Both lists change along. Everybody only does this once, so it can be asked again after a fight.
   */
  plea(pilot: string, aboard: string[], left: string[]): { lines: { id: string; text: string }[]; begs: string[]; grab: { by: string; target: string } | null } {
    const me = this.host.player().id;
    const lines: { id: string; text: string }[] = [];
    const begs: string[] = [];
    for (const id of [...aboard]) {
      const x = this.mind(id);
      const to = x && [...left].filter((y) => !(y === me && this.playerOut) && gives(x, y)).sort((a, b) => fondness(x, b) - fondness(x, a))[0];
      if (!x || !to || !this.once(x, 'gave')) continue;
      aboard.splice(aboard.indexOf(id), 1, to);
      left.splice(left.indexOf(to), 1);
      this.gave(x, to);
      lines.push({ id, text: this.giving(x, to) });
    }
    for (const id of [...left]) {
      const x = this.mind(id);
      if (!x || !this.once(x, 'seat')) continue;
      const how = take(x, this.nerve(x), [...aboard, pilot], () => this.rng());
      lines.push({ id, text: own(x, ({ accept: 'seat_stay', beg: 'seat_beg', grab: 'seat_take' } as const)[how]) ?? this.line(SAYS[how]) });
      if (how === 'accept') {
        this.note(x, 'There was no seat left for them in the plane. They let the others go.', 7);
        this.stay(x);
      } else if (how === 'beg') begs.push(id);
      else {
        const target = [...aboard, pilot].sort((a, b) => fondness(x, a) - fondness(x, b))[0];
        return { lines, begs, grab: { by: id, target } };
      }
    }
    return { lines, begs, grab: null };
  }

  private giving(x: Mind, to: string) {
    const words = own(x, 'seat_give');
    return words ? `${this.name(to)}. ${words}` : this.line(SAYS.give, this.name(to));
  }
  private gave(x: Mind, to: string) {
    this.stay(x);
    this.note(x, `Gave their seat in the plane to ${this.name(to)}.`, 9);
    this.sway(x, 6);
    const o = this.mind(to);
    if (o?.bonds[x.id]) nudge(o.bonds[x.id], { attachment: 25, trust: 25 });
    if (o) this.note(o, `${this.name(x.id)} gave them their seat in the plane.`, 9);
    this.record('bond', `${this.name(x.id)} gave up their seat in the plane for ${this.name(to)}.`, [x.id, to]);
  }

  /** The player gives their seat to somebody, or just stays. */
  forgo(to: string | null) {
    this.grounding = this.host.day();
    const me = this.host.player().id;
    const o = to && this.mind(to);
    if (!o) return;
    o.noticed = o.noticed.filter((x) => x !== 'noseat');
    if (o.bonds[me]) {
      nudge(o.bonds[me], { attachment: 30, trust: 35, guilt: -30 });
      if (o.bonds[me].relation === 'hostile') o.bonds[me].relation = 'neutral';
    }
    this.once(o, 'seatwon'); // it is theirs now, whatever the pilot thinks of them
    this.note(o, `${this.name(me)} gave them their seat in the plane.`, 9);
    this.record('bond', `${this.name(me)} gave up their seat in the plane for ${this.name(o.id)}.`, [me, o.id]);
  }

  /** The player asks the pilot to leave somebody behind for somebody else. That one hears it too. */
  swap(pilot: Mind, out: string, into: string): boolean {
    const me = this.host.player().id;
    const x = this.mind(out);
    const word = (pilot.bonds[me]?.trust ?? 0) * 0.4 + (pilot.bonds[me]?.attachment ?? 0) * 0.4;
    const yes = !!x && x.party !== pilot.id && fondness(pilot, out) - fondness(pilot, into) < word;
    if (x?.bonds[me]) {
      nudge(x.bonds[me], { trust: -40, aggression: 35, attachment: -20 });
      this.note(x, `${this.name(me)} wanted them left behind, so that ${this.name(into)} could have the seat.`, 9);
    }
    if (yes) this.unseat(x!, into);
    return yes;
  }

  /** Whether begging gets the player a seat: from somebody who loves them, or because the pilot can't bear to leave them. */
  beseech(pilot: Mind): { id: string; text: string } | null {
    const me = this.host.player().id;
    const { aboard } = this.seating(pilot, true);
    const giver = aboard.map((id) => this.mind(id)).find((x) => x && gives(x, me));
    if (giver) {
      this.gave(giver, me);
      return { id: giver.id, text: this.giving(giver, me) };
    }
    const last = this.mind(aboard[aboard.length - 1] ?? '');
    if (!last || last.noticed.includes('seatwon') || fondness(pilot, me) + pilot.hero * 0.5 < fondness(pilot, last.id) + 15) return null;
    this.unseat(last, me);
    return { id: pilot.id, text: `...I can't leave you here. ${this.name(last.id)}, I'm sorry.` };
  }

  /** Somebody loses the seat they already had. They get to say something about that. */
  private unseat(x: Mind, into: string) {
    x.noticed = x.noticed.filter((n) => n !== 'seat');
    const out = this.plea(into, [], [x.id]);
    this.stay(x);
    this.spoken = out.lines;
    if (out.grab) this.startRow(x.id, into);
  }
  /** What was said about the last decision, for the player to read. */
  spoken: { id: string; text: string }[] = [];

  /** Somebody fights for a seat. Everybody else there makes up their mind about it right away. */
  startRow(by: string, target: string) {
    const at = this.over.plane!;
    const sides = new Map<string, Stance>([[by, 'by'], [target, 'target']]);
    this.row = { by, target, sides, t: 0, tried: false };
    const [x, y] = [this.mind(by), this.mind(target)];
    const me = this.host.player().id;
    this.record('fight', `${this.name(by)} fought ${this.name(target)} for a seat in the plane.`, [by, target], at);
    if (x) {
      x.noticed = x.noticed.filter((n) => n !== 'noseat');
      x.party = null;
      if (x.withPlayer) this.part(x, null);
      this.sway(x, -8);
    }
    for (const o of this.state.minds) {
      if (sides.has(o.id) || o.mad || o.inside || dist(o, at) > 600) continue;
      const how = stance(o, this.nerve(o), by, target);
      sides.set(o.id, how);
      const r = this.run(o);
      r.saidT = 0;
      this.say(o, (how === 'stop' && own(o, 'seat_stop')) || this.line(SAYS[how === 'by' || how === 'target' ? 'side' : how], how === 'by' ? this.name(by) : this.name(target)));
      if (how === 'by') this.press(o, target);
      else if (how === 'target') this.press(o, by);
    }
    if (x) this.press(x, target);
    if (y) this.press(y, by);
    this.began.set(this.duel(by, target), { by, t: this.clock, since: this.clock });
    if (by === me && y?.bonds[me]) nudge(y.bonds[me], { trust: -30, aggression: 25 });
  }
  private press(m: Mind, foe: string) {
    Object.assign(this.run(m), { flee: 0, tired: 0, foe: null, peace: null, wait: null, help: null });
    this.fight(m, foe);
  }

  /** Watches a fight over a seat until it is decided: somebody is beaten, runs, dies, or listens to reason. */
  private quarrel() {
    const q = this.row!;
    q.t += TICK;
    const p = this.host.player();
    const hp = (id: string) => (id === p.id ? (p.alive ? p.hp ?? 100 : 0) : this.mind(id)?.hp ?? 0);
    const floor = (id: string) => (id === p.id ? 25 : 35);
    const [x, y] = [this.mind(q.by), this.mind(q.target)];
    if (hp(q.by) < floor(q.by)) return this.endRow(q.by);
    if (hp(q.target) < floor(q.target)) return this.endRow(q.target);
    // Whoever runs has given it up. That goes for the player too.
    const away = (id: string) => (id === p.id ? p.zone !== 'over' || dist(p, this.over.plane!) > 1300 : this.run(this.mind(id)!).flee > 0);
    if (away(q.by)) return this.endRow(q.by);
    if (away(q.target)) return this.endRow(q.target);
    if (q.t > 1.5 && (x ?? y)) {
      const quit = (m: Mind | null | undefined, foe: string) => !!m && this.run(m).foe !== foe;
      // Somebody ended it: the player talked to them, or let them go.
      if (quit(x, q.target) && (y ? quit(y, q.by) : true)) return this.endRow(q.by, true);
      if (!x && quit(y, q.by)) return this.endRow(q.by, true);
    }
    for (const [id, how] of q.sides) {
      const m = this.mind(id);
      if (!m || how === 'out' || how === 'stop') continue;
      if (id !== q.by && id !== q.target && m.hp < 40) { // it isn't their seat
        q.sides.set(id, 'out');
        this.run(m).foe = null;
        continue;
      }
      const r = this.run(m);
      const foe = how === 'by' ? q.target : q.by;
      if (r.foe === foe) r.foeT = 6;
    }
    if (q.t > 5 && !q.tried) {
      q.tried = true;
      const calm = [...q.sides].filter(([, how]) => how === 'stop').map(([id]) => this.mind(id)).filter((m): m is Mind => !!m);
      if (x && this.rng() * 100 < heed(x, q.target, calm)) {
        for (const c of calm) this.note(c, `Talked ${this.name(q.by)} out of fighting for a seat in the plane.`, 6);
        return this.endRow(q.by, true);
      }
      if (!x && calm.length && y) { // the player gets to hear it, and to answer
        if (!this.host.stepIn(calm[0].id, q.target)) q.tried = q.t > 15;
      }
    }
    if (q.t > 40) this.endRow(hp(q.by) <= hp(q.target) ? q.by : q.target);
  }

  /** It is decided. Everybody lowers their weapons, and whoever lost has no seat. */
  private endRow(loser: string, talked = false) {
    const q = this.row!;
    this.row = null;
    const me = this.host.player().id;
    const winner = loser === q.by ? q.target : q.by;
    const ids = [...q.sides].filter(([, how]) => how === 'by' || how === 'target').map(([id]) => id);
    for (const a of ids) for (const b of ids) {
      this.began.delete(this.duel(a, b));
      const m = this.mind(a);
      if (m && a !== b && q.sides.get(a) !== q.sides.get(b)) this.settle(m, b);
    }
    const [l, w] = [this.mind(loser), this.mind(winner)];
    if (l) {
      const flew = l.noticed.includes('built');
      l.noticed = l.noticed.filter((n) => n !== 'built');
      this.stay(l);
      this.run(l).saidT = 0;
      this.say(l, this.line(talked ? SAYS.heeded : SAYS.beaten));
      if (l.withPlayer) this.part(l, null);
      l.party = null;
      const b = l.bonds[winner];
      if (b && !talked) nudge(b, { trust: -30, aggression: 40, attachment: -20 });
      this.note(l, talked ? `Fought ${this.name(winner)} for a seat in the plane, and was talked out of it.` : `Lost their seat in the plane to ${this.name(winner)} in a fight.`, 9);
      if (!talked) {
        const from = winner === me ? this.host.player() : w;
        if (from) this.escape(l, this.run(l), from);
      }
      // Beating the pilot means that the plane is theirs.
      if (flew && w) this.seize(w);
    } else if (loser === me) {
      this.grounding = this.host.day();
      this.host.tell(talked ? 'You let it go. The seat isn\'t yours' : `${this.name(winner)} has beaten you to it. There is no seat for you anymore`);
      const mine = !this.state.minds.some((m) => m.noticed.includes('built'));
      if (w && mine && !talked) this.seize(w);
    }
    if (winner === me) this.earned = this.host.day();
    if (w && winner === q.by) {
      w.noticed = w.noticed.filter((n) => n !== 'noseat');
      this.once(w, 'seatwon');
      if (!w.noticed.includes('built')) w.plan.splice(w.step, w.plan.length, step('board'));
      this.note(w, `Fought ${this.name(loser)} for a seat in the plane, and won.`, 8);
    }
    // The pilot needs to think again about who comes along.
    for (const m of this.state.minds) {
      if (!m.noticed.includes('built')) continue;
      m.noticed = m.noticed.filter((n) => n !== 'offered');
      this.run(m).hold = 0;
    }
  }
  private seize(m: Mind) {
    this.once(m, 'built');
    m.plan.splice(m.step, m.plan.length, step('board'));
    Object.assign(this.run(m), { dest: null, spot: null, hold: 0, count: 999 });
    this.record('event', `${this.name(m.id)} took the plane for themselves.`, [m.id]);
  }

  /** The plane left without them. */
  abandoned(by: string[]) {
    const at = this.over.plane!;
    const names = by.map((id) => this.name(id)).join(' and ');
    for (const m of this.state.minds) {
      m.noticed = m.noticed.filter((n) => !['noseat', 'seat', 'seatwon', 'gave', 'built', 'offered'].includes(n));
      if (by.includes(m.id) || m.mad || m.inside || dist(m, at) > 900) continue;
      this.note(m, `Watched the plane take off without them. ${names} left them behind.`, 9);
      this.strain(m, 8);
      this.loosen(m, 5);
    }
  }

  /** They have a plane that runs. Who they are decides whether anybody else gets to know, and how long they wait. */
  private pilot(m: Mind, r: Run, at: Vec): boolean {
    const kind = this.temper(m);
    const p = this.host.player();
    const slow = kind === 'slow';
    if (kind !== 'cold' && !m.withPlayer && this.host.minutes() < 1290 && r.count < (slow ? 170 : 75) && (slow || this.crew(m.id).length <= SEATS)) {
      const next = this.missed(m, slow);
      if (next) {
        r.count += TICK;
        r.hold = 0;
        if (this.once(m, 'fetching')) this.record('plot', slow ? `${this.name(m.id)} left the running plane behind to tell everybody about it.` : `${this.name(m.id)} went to fetch ${this.name(next.id)} before taking off.`, [m.id], undefined, true);
        if (!next.at) {
          this.wander(m, r);
          return false;
        }
        r.dest = next.at;
        if (r.stuck > 6) {
          this.once(m, `told:${next.id}`);
          r.stuck = 0;
        }
        if (dist(m, next.at) > 85) return false;
        r.dest = null;
        if (next.id === p.id) {
          if (this.host.approach(m.id, step('approach', { who: p.id, about: 'ally', talk: this.offer(m, false) }))) this.once(m, `told:${p.id}`);
          return false;
        }
        this.once(m, `told:${next.id}`);
        const o = this.mind(next.id)!;
        const yes = this.deal(m, o)?.v.ok ?? true;
        this.meet(m, o, step('approach', { who: o.id, about: 'ally', outcome: yes ? 'accept' : 'refuse', line: slow ? 'I fixed a plane! Do you want to come? Everybody can come!' : 'I have a plane that runs. Come with me, right now.', reply: yes ? 'A plane? ...Yes. Yes, of course I\'m coming.' : 'With you? No. I\'d rather stay here.' }));
        return false;
      }
    }
    const k = this.state.minds.indexOf(m);
    r.dest = { x: at.x + Math.cos(k * 1.3) * 110, y: at.y + 50 + Math.abs(Math.sin(k * 1.3)) * 60 };
    if (dist(m, at) > 190) return false;
    if (dist(m, r.dest) < 40) r.dest = null;
    if (this.row) return false; // nobody takes off in the middle of that
    r.hold += TICK;
    const bond = m.bonds[p.id];
    if (p.alive && p.zone === 'over' && dist(p, at) < 700 && bond && !this.playerOut) {
      const invites = bond.relation !== 'hostile' && (kind !== 'cold' || bond.relation !== 'neutral' || !!m.withPlayer);
      if (!invites) {
        if (this.once(m, 'plane')) this.say(m, bond.relation === 'hostile' ? 'Stay back! It\'s mine!' : 'I fixed it, and I\'m leaving. Don\'t try to stop me.');
      } else if (r.hold >= 0 && !m.noticed.includes('offered') && this.host.approach(m.id, step('approach', { who: p.id, about: 'ally', talk: this.offer(m, true) }))) this.once(m, 'offered');
    }
    // The kinder they are, the longer they hope that somebody still comes.
    const patience = kind === 'cold' ? 12 : 30 + (m.hero + m.moral) * 0.4;
    const seats = this.seating(m, false);
    const full = seats.aboard.length >= SEATS;
    if (r.hold < (full ? Math.min(patience, 15) : patience)) return false;
    const { lines, grab } = this.plea(m.id, seats.aboard, seats.left);
    for (const l of lines) {
      const o = this.mind(l.id);
      if (!o) continue;
      this.run(o).saidT = 0;
      this.say(o, l.text);
    }
    if (grab) this.startRow(grab.by, grab.target);
    if (lines.length) { // long enough to hear them out
      r.hold = Math.max(0, (full ? Math.min(patience, 15) : patience) - 5);
      return false;
    }
    if (m.withPlayer) {
      this.say(m, 'I can\'t wait any longer. I\'m sorry.');
      this.part(m, null);
    }
    this.host.flew?.(m.id, seats.aboard);
    return true;
  }

  /** To the plane. They wait for whoever fixed it, but not all of them wait for long. */
  private board(m: Mind, r: Run): boolean {
    const at = this.over.plane;
    if (!at || this.host.story().plane.state !== 'ready' || r.stuck > 12) return true;
    if (m.inside) {
      this.leave(m);
      return false;
    }
    if (m.noticed.includes('noseat')) return true;
    if (m.noticed.includes('built')) return this.pilot(m, r, at);
    const k = this.state.minds.indexOf(m); // everybody stands in a place of their own
    r.dest = { x: at.x + Math.cos(k * 1.3) * 110, y: at.y + 50 + Math.abs(Math.sin(k * 1.3)) * 60 };
    if (dist(m, at) > 190) return false;
    if (dist(m, r.dest) < 40) r.dest = null;
    const p = this.host.player();
    const bond = m.bonds[p.id];
    const pilots = this.state.minds.filter((o) => o !== m && !o.mad && o.noticed.includes('built'));
    if (pilots.some((o) => !o.inside && dist(o, at) < 500)) { // it is up to them now
      r.hold = 0;
      if (this.once(m, 'plane')) this.say(m, m.moral < 35 ? 'Nice plane. Shame if it left without me.' : 'Is there room for one more? Please.');
      return false;
    }
    if (p.alive && p.zone === 'over' && dist(p, at) < 700) {
      r.hold = 0;
      if (this.once(m, 'plane')) this.say(m, bond?.relation === 'hostile' ? 'That plane is mine.' : reins(m) < 35 ? 'How many does it carry? Fewer than you think, I bet.' : 'Is there room for one more? Please.');
      return false;
    }
    r.hold += TICK;
    if (r.hold < 40) return false;
    if (reins(m) >= (pilots.length ? 35 : 50) && bond?.relation !== 'hostile') return r.hold > 160;
    this.host.flew?.(m.id, this.state.minds.filter((o) => o.party === m.id && !o.inside && dist(o, at) < 500).slice(0, SEATS).map((o) => o.id));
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
    if (!next) {
      const area = (id: string) => dist(this.over.arrive[this.pulse.get(id)?.hex ?? 0], m);
      return this.comb(m, r, r.comb && open.includes(r.comb.who) ? r.comb.who : open.sort((a, b) => area(a) - area(b))[0]) && ++r.count >= 10;
    }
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

  /** The player asks about the key. Whatever comes of it, they have tried. */
  askKey(m: Mind): { line: string; gives: boolean } {
    const before = this.state.efforts.reduce((n, e) => n + e.times, 0);
    const got = this.keyAnswer(m);
    if (!got.gives && this.state.efforts.reduce((n, e) => n + e.times, 0) === before) this.tried('tower', `asked ${this.name(m.id)} about the key to the tower, and the answer was: "${got.line.slice(0, 90)}"`);
    return got;
  }

  /** Only somebody who trusts them says anything useful. Everyone else dodges, or lies. */
  private keyAnswer(m: Mind): { line: string; gives: boolean } {
    const player = this.host.player().id;
    const b = m.bonds[player];
    const trust = b?.trust ?? 0;
    const close = b?.relation === 'friendly' && trust >= 60;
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
      if (close && trust >= 65 && (this.band().includes(m) || (b?.attachment ?? 0) >= 50)) {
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
    if (theirs && theirs.attachment >= 35 && theirs.attachment >= (b?.attachment ?? 0)) return lie(`They were protecting ${holder}.`);
    if (again) return { line: `I told you, ${holder} has it. As far as I know, nothing has changed.`, gives: false };
    tell();
    return { line: `${holder} has it. I saw it on them. You didn't hear that from me.`, gives: false };
  }

  /** One contestant walks up to another. How it goes was decided this morning, unless things have changed since. */
  meet(m: Mind, o: Mind, s: Step) {
    this.spread(m, o);
    this.spread(o, m);
    const [mine, theirs] = [m.bonds[o.id], o.bonds[m.id]];
    if (!mine || !theirs) return;
    if (o.mad) {
      this.note(m, `Tried to talk to ${this.name(o.id)}, but nothing gets through to them anymore.`, 5);
      s.end = 'Nothing gets through to them anymore';
      return;
    }
    for (const [x, y] of [[m, o], [o, m]]) this.impress(x, y.id);
    const likes = theirs.trust - theirs.guilt * 0.6 - theirs.aggression * 0.4 > 28;
    let how: string = s.outcome ?? (theirs.relation === 'hostile' ? 'refuse_fight' : likes ? 'accept' : 'refuse');
    // Teaming up follows from who they are. Whatever was planned this morning, it only counts if somebody is after a fight.
    const d = s.about === 'ally' ? this.deal(m, o) : null;
    const put = d && !d.v.ok && d.judge === o ? this.why(d.v, d.about, d.lead !== o.id) : null;
    if (s.about === 'ally' && !how.endsWith('fight')) how = put ? 'refuse' : 'accept';
    const changed = !!s.outcome && s.outcome.startsWith('accept') !== how.startsWith('accept'); // then what they were going to say doesn't fit anymore
    if (theirs.relation === 'hostile') how = 'refuse_fight';
    const has = this.state.key === o.id;
    if (s.about === 'key') {
      // Nobody gives it away lightly, and somebody who hasn't got it can only say so.
      if (!s.outcome && how !== 'refuse_fight') how = (has ? theirs.trust > 62 && theirs.aggression < 40 : likes) ? 'accept' : 'refuse';
    }
    // A name is a secret too. It takes more than being polite to get one.
    const knows = !has && !!o.holder && o.holder !== m.id;
    const tells = knows && how.startsWith('accept') && theirs.trust >= 60;
    const yes = how.startsWith('accept');
    const told = has ? (yes ? 'Here. Open it for all of us.' : 'It\'s mine. Back off.') : tells && o.holder ? `${this.name(o.holder)} has it.` : 'I don\'t have it.';
    const pick = <T>(list: readonly T[]) => list[Math.floor(this.rng() * list.length)];
    const victim = s.about === 'murder' ? this.topicOf(m) : null;
    const reply = changed ? put ?? '' : s.reply || (put ?? '');
    const own = changed ? [] : s.says?.filter((l) => l.who === m.id || l.who === o.id) ?? [];
    const lines = own.length > 1 ? own : chatter(s.about, { day: this.host.day(), line: s.line, reply: reply || (s.about === 'key' ? told : ''), yes, cold: mine.aggression > 45, victim: victim?.name ?? null, weapon: victim?.weapon ?? null, pick })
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
    this.say(o, reply || lines[1].text, 3);
    this.agree(m, o, s, { how, has, knows, tells });
  }

  /** The death somebody wants to talk about: the last one they know of that a person did. */
  topicOf(m: Mind): { id: string; name: string; weapon: string | null } | null {
    const body = [...this.state.bodies].reverse().find((b) => m.dead.includes(b.id) && b.by !== m.id && !this.solved(m, b.id) && !(b.own && !b.misled.includes(m.id)));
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
      this.team(m, o, s);
    }
    // Somebody to talk to is worth a lot out here.
    if (yes) for (const x of [m, o]) if (this.once(x, `company:${this.host.day()}`)) x.mind = Math.min(100, x.mind + 5);
    if (yes && s.about === 'item') this.sway(m, 2);
    if (yes && s.about === 'item' && o.foods > 0) {
      o.foods--;
      m.foods++;
    }
    if (s.about === 'key') {
      if (has && yes && this.state.key === o.id) {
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
    if (s.about === 'murder') {
      if (yes) nudge(mine, { guilt: -10 });
      else this.blame(m, mine, 14, 0);
      const about = this.topicOf(m);
      if (about && about.id !== o.id) this.told(o, about.id, false);
    }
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
    // The paths don't cover the white. For a fight, or to be alone for a while, people go in there anyway.
    const drawn = m !== this.self && !m.inside && !m.mad && (r.foe || m.haunt) ? r.dest ?? m : null;
    const f = this.host.fighter(m.id);
    if (f && m.mad !== 'run') f.unbound = !m.inside && (!!r.foe || this.outside(m)); // a fight doesn't end at the edge of the map
    if (drawn && (this.barren(m) || this.barren(drawn)) && this.env.clear(m, drawn) && this.firm(m, drawn)) {
      Object.assign(r, { search: null, aim: r.dest && { ...r.dest }, path: r.dest ? [{ ...r.dest }] : [], was: { x: m.x, y: m.y } });
      return;
    }
    if (m !== this.self && !m.inside && !m.mad && this.outside(m)) { // straight back onto the map
      const back = this.over.arrive[this.over.hexes.locate(m.x, m.y).hex.index];
      Object.assign(r, { search: null, aim: null, stuck: 0, path: [{ x: back.x, y: back.y }], was: { x: m.x, y: m.y } });
      return;
    }
    if (m !== this.self && !m.inside && m.mad !== 'run' && this.inWhite(m)) {
      const next = r.path[r.path.length - 1];
      if (dist(m, r.was) < 6 && !r.chat && r.listen <= 0) r.stuck += TICK;
      else r.stuck = 0;
      r.was = { x: m.x, y: m.y };
      if (next && !this.inWhite(next) && r.stuck < 3 && !r.search) return;
      const out = this.wayOut(m, r.dest ?? this.tied(m));
      Object.assign(r, { search: null, aim: null, stuck: 0, path: out ? [out] : this.around(m) });
      return;
    }
    // Nobody in their right mind, or on a rampage, chases somebody off the edge of the map.
    if (r.dest && m !== this.self && m.mad !== 'run' && !this.over.hexes.at(r.dest.x, r.dest.y)) Object.assign(r, { foe: null, dest: null });
    if (this.quiet(r)) { // they are waiting on purpose, and go on the same way afterwards
      r.was = { x: m.x, y: m.y };
      r.mark.t = 0;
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
    if (dist(m, r.dest) < 500 && !lost && this.direct(m, r.dest)) r.path = [{ ...r.dest }];
    else r.search = this.nav.search(m, r.dest);
  }

  private outside(p: Vec) { return !this.over.hexes.at(p.x, p.y); }
  /** Ground without any paths: the white, the dead land, and whatever lies beyond the map. */
  private barren(p: Vec) { return this.inWhite(p) || this.outside(p) || this.host.danger(p); }
  /** No hole between two spots, and not too far out either. */
  private firm(a: Vec, b: Vec) {
    const pit = this.host.pit ?? this.host.danger;
    const n = Math.max(1, Math.ceil(dist(a, b) / 40));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n })).every((p) => !pit(p) && this.over.hexes.locate(p.x, p.y).out < BEYOND);
  }
  private inWhite(p: Vec) { return this.over.hexes.at(p.x, p.y)?.biome === 'white'; }

  /** No hole and no edge of the map between two spots, for walking through the white next to somebody. */
  private dry(a: Vec, b: Vec) {
    const n = Math.ceil(dist(a, b) / 40);
    return Array.from({ length: n }, (_, i) => ({ x: a.x + ((b.x - a.x) * (i + 1)) / n, y: a.y + ((b.y - a.y) * (i + 1)) / n })).every((p) => !!this.over.hexes.at(p.x, p.y) && !this.host.danger(p));
  }

  /** The paths don't cover the white, so whoever ends up in there walks straight out of it, around the hole, and rather on the side they want to go to. */
  private wayOut(m: Mind, goal: Vec | null): Vec | null {
    const bad = (p: Vec) => this.host.danger(p);
    let best: Vec | null = null;
    let least = Infinity;
    for (let k = 0; k < 48; k++) {
      const [dx, dy] = [Math.cos((k * Math.PI) / 24), Math.sin((k * Math.PI) / 24)];
      let safe = !bad(m); // whoever stands in danger may walk out of it, but nobody walks into it
      for (let d = 45; d < 9000; d += 45) {
        const p = { x: m.x + dx * d, y: m.y + dy * d };
        const hex = this.over.hexes.at(p.x, p.y);
        const risky = bad(p);
        if (!hex || (risky && safe)) break;
        safe ||= !risky;
        if (hex.biome === 'white' || risky) continue;
        if (this.env.walled && this.over.sealed.has(hex.index)) break;
        const on = { x: p.x + dx * 70, y: p.y + dy * 70 }; // a few steps past the border
        const to = !this.inWhite(on) && this.env.standable(on.x, on.y) && !bad(on) ? on : p;
        if (!this.env.standable(to.x, to.y) || !this.env.clear(m, to)) continue;
        const cost = d + (goal ? dist(to, goal) * 0.4 : 0);
        if (cost < least) [best, least] = [to, cost];
        break;
      }
    }
    return best;
  }

  /** The shortest way out of the white for when something is in the way of every straight line. */
  private around(m: Mind): Vec[] {
    const step = 90;
    const bad = (p: Vec) => this.host.danger(p);
    const todo: { p: Vec; i: number; j: number; from: number; risky: boolean }[] = [{ p: { x: m.x, y: m.y }, i: 0, j: 0, from: -1, risky: bad(m) }];
    const seen = new Set(['0,0']);
    for (let n = 0; n < todo.length && n < 6000; n++) {
      const at = todo[n];
      const hex = this.over.hexes.at(at.p.x, at.p.y);
      if (n && hex?.biome !== 'white' && !at.risky) {
        const path: Vec[] = [];
        for (let k = n; k > 0; k = todo[k].from) path.unshift(todo[k].p);
        return path;
      }
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const [i, j] = [at.i + di, at.j + dj];
        const p = { x: m.x + i * step, y: m.y + j * step };
        const over = this.over.hexes.at(p.x, p.y);
        if (!over || seen.has(`${i},${j}`) || (this.env.walled && this.over.sealed.has(over.index))) continue;
        const risky = bad(p);
        if ((risky && !at.risky) || !this.env.standable(p.x, p.y) || !this.env.clear(at.p, p)) continue;
        seen.add(`${i},${j}`);
        todo.push({ p, i, j, from: n, risky });
      }
    }
    return [];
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

  /** A straight walk that doesn't lead into a hole either. Whoever already stands in danger isn't picky. */
  private direct(a: Vec, b: Vec) { return this.straight(a, b) && (this.host.danger(a) || this.dry(a, b)); }

  /** Whether they are after somebody who keeps walking away from them. Fights are something else. */
  private chasing(r: Run) { return !r.foe && r.flee <= 0 && !!r.dest && this.clock - (r.chase ?? -9) <= TICK; }

  /** Whether they are on their way to look for somebody. */
  private jogging(r: Run) { return !r.foe && r.flee <= 0 && !!r.dest && this.clock - (r.jog ?? -9) <= TICK; }

  /** How much faster than usual they are. Whoever falls behind somebody who runs has to run as well. */
  private haste(m: Mind, r: Run) {
    if (this.chasing(r)) return CHASE;
    const lead = this.tied(m);
    if (!lead || dist(lead, m) <= 180) return this.jogging(r) ? JOG : 1;
    const o = m.party ? this.mind(m.party) : null;
    return o && this.chasing(this.run(o)) ? CHASE : HURRY;
  }

  private pace(m: Mind) {
    return WALK * this.haste(m, this.run(m)) * [1, 0.75, 0.45][this.env.depth(m.x, m.y)];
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

  /** What a contestant near the player does this step. Whoever has something at their heels dashes whenever they can. */
  intent(id: string, world: World, brain: Brain, dt: number, trail: Vec[]): Intent {
    const out = this.moves(id, world, brain, dt, trail);
    const m = this.self?.id === id ? this.self : this.mind(id)!;
    const r = this.run(m);
    const f = brain.me;
    if (this.hushed(m, r, f)) return Object.assign(out, { mx: 0, my: 0, attack: null, hold: false, roll: null });
    if (m.mad || out.roll !== null || out.attack || f.state !== 'idle' || f.rollCd > 0 || Math.hypot(out.mx, out.my) < 0.5 || !(r.flee > 0 || (r.regroup && this.hunting(id).length))) return out;
    const person = r.from ? this.target(r.from, world) : null;
    // From creatures they keep it up until they are really gone. Easing off early only lets a wolf catch up.
    if (!(r.fled && r.flee > 0) && ![...this.hunting(id), ...(person ? [person] : [])].some((e) => dist(e, f) < 400)) return out;
    const a = Math.atan2(out.my, out.mx);
    const end = { x: f.x + Math.cos(a) * 155, y: f.y + Math.sin(a) * 155 };
    if (world.env?.clear(f, end) && (m.inside || !this.host.danger(end))) out.roll = a;
    return out;
  }

  private quiet(r: Run) { return this.clock - (r.still ?? -9) <= TICK * 2; }

  /** Something under the water goes for whoever makes noise, so they don't move until it is gone. The clever ones notice it sooner. */
  private hushed(m: Mind, r: Run, f: Fighter): boolean {
    const s = m.mad || m.inside || f.depth !== 2 ? null : this.host.below?.();
    if (!s || dist(s, f) > 550 || (!this.quiet(r) && s.level < clamp(0.4 - (m.iq - 55) * 0.0035, 0.05, 0.4))) return false;
    const pull = this.env.drift(f.x, f.y);
    if (Math.hypot(pull.x, pull.y) > 40) return false; // a whirlpool would have them first
    r.still = this.clock;
    if (this.once(m, `deep:${this.host.day()}:${Math.floor(this.host.minutes() / 120)}`)) this.say(m, ['Don\'t move. There\'s something under us.', 'Something\'s down there. Hold still!', 'Stop. Not a sound. It\'s right below.'][Math.floor(this.rng() * 3)]);
    return true;
  }

  /** Where they go and what they fight, before any dashing. `local` is the zone they are standing in, and `trail` the player's footprints. */
  private moves(id: string, world: World, brain: Brain, dt: number, trail: Vec[]): Intent {
    const m = this.self?.id === id ? this.self : this.mind(id)!;
    const r = this.run(m);
    const f = brain.me;
    if (r.listen > 0) return idleIntent(f.facing);
    if (r.chat) {
      const other = this.host.fighter(r.chat);
      return idleIntent(other ? angleTo(f, other) : f.facing);
    }
    // Those things in the ground can't move, so nobody goes near them. Whatever else is after them comes first.
    const threat = this.host.threat(id);
    const nest = isNest(threat) && !m.mad ? threat : null;
    const near = nest ? [...this.hunting(id), ...(m.withPlayer && (this.host.wounded?.(this.host.player().id) ?? true) ? this.hunting(this.host.player().id) : [])].filter((e) => !isNest(e) && dist(e, f) < 450).sort((a, b) => dist(a, f) - dist(b, f))[0] ?? null : threat;
    const aid = r.help ? this.host.threat(r.help.id) : null;
    const enemy = near ?? (isNest(aid) && !m.mad ? null : aid);
    const foe = r.foe === this.host.player().id || (r.foe && r.flee <= 0) ? this.target(r.foe!, world) : null;
    // Somebody on a rampage doesn't tell people and creatures apart.
    const prey = m.mad !== 'rampage' ? null : world.fighters.filter((o) => o !== f && o.state !== 'dead' && !o.hidden && dist(o, f) < 520 && world.sees(f, o)).sort((a, b) => dist(a, f) - dist(b, f))[0] ?? null;
    const mark = m.mad ? prey : foe && (!enemy || dist(foe, f) < dist(enemy, f) + 120) ? foe : enemy;
    // Whoever follows you fights by your side. They don't let a fight drag them away from you.
    const lead = this.host.player();
    const strayed = m.withPlayer === 'follows' && !m.mad && !r.foe && !m.inside && lead.alive && (r.regroup ? dist(lead, f) > 170 : this.stray(lead, f) > 0);
    r.regroup = strayed;
    const free = !strayed || f.state !== 'idle' || (!!mark && dist(mark, f) < 60);
    if (mark && free && (r.flee <= 0 || prey) && dist(mark, f) < 520 && world.sees(f, mark)) {
      r.strike = 0;
      brain.alert = true;
      brain.home = null;
      brain.hasToken = true;
      f.speed = RUN;
      if (mark !== foe && !m.mad) this.cover(m, r, mark);
      return brain.think(world, mark, [], dt);
    }
    if (r.flee <= 0) r.fled = false;
    if (r.fled && !strayed && !r.foe) {
      const from = [...new Set([...this.hunting(id), ...(m.withPlayer ? this.hunting(lead.id) : [])])];
      // First of all away from them. The way to somewhere safe can wait until there is some room.
      if (m.inside || m.withPlayer || !r.path.length || from.some((e) => dist(e, f) < 200)) {
        f.speed = RUN;
        return this.retreat(f, from, world);
      }
    }
    const leading = this.tied(m);
    const behind = !!leading && dist(leading, f) > 180;
    const chasing = this.chasing(r);
    f.speed = RUN * this.haste(m, r);
    const out = idleIntent(f.facing);
    let to: Vec | null = null;
    if (strayed || (m.withPlayer === 'follows' && !r.foe && !r.detour && !r.peace && !r.wait && !r.help)) {
      const p = this.host.player();
      if (dist(p, f) > 100) {
        // Outside there are places nobody follows into. They wait at the edge of those instead of running into it.
        const out = !m.inside;
        const can = (q: Vec) => !!world.env?.clear(f, q) && (!out || this.direct(f, q) || (this.inWhite(f) && this.dry(f, q)));
        to = can(p) ? p : null;
        // A hole may have opened in the middle of the footprints. When they lead nowhere, the path goes around it.
        const cut = out && r.stuck > 2 && r.path.length > 0;
        for (let i = trail.length - 1; !to && !cut && i >= 0; i--) if (dist(trail[i], f) > 30 && can(trail[i])) to = trail[i];
        while (!to && r.path.length && dist(f, r.path[0]) < 34) r.path.shift();
        to ??= r.path[0] ?? (out && !this.reachable(f, p) ? null : p); // in the white, that path leads out of it
      }
    } else if (m.inside) to = this.roam(r, f, world, dt);
    else {
      while (r.path.length && dist(f, r.path[0]) < (r.path.length > 1 ? 34 : 18)) r.path.shift();
      if (r.path.length > 1 && r.stuck < 1 && this.rng() < 0.05 && this.direct(f, r.path[1])) r.path.shift();
      to = r.path[0] ?? null;
    }
    if (nest) return this.skirt(f, nest, to, world);
    if (!to) return out;
    out.aim = angleTo(f, to);
    const risky = (p: Vec) => (r.foe && this.host.pit ? this.host.pit(p) : this.host.danger(p));
    if (!m.inside && m.mad !== 'run' && !risky(f)) {
      // Along the edge of a hole, unless that leads nowhere.
      const way = [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1, 1.5, -1.5].map((t) => out.aim + t).find((a) => !risky({ x: f.x + Math.cos(a) * 50, y: f.y + Math.sin(a) * 50 }));
      if (way === undefined) {
        r.aim = null; // ask for another way
        return out;
      }
      out.aim = way;
    }
    // A little sideways when something is in the way.
    const slip = r.stuck > 0.6 ? Math.sin(this.clock * 3 + f.id) * 1.2 : 0;
    const hurry = r.flee > 0 || r.foe || m.mad || behind || chasing || m.withPlayer === 'follows' ? 1 : 0.8;
    out.mx = Math.cos(out.aim + slip) * hurry;
    out.my = Math.sin(out.aim + slip) * hurry;
    return out;
  }

  /** Around something that can't move, out of its reach, and on to where they were going. */
  private skirt(f: Fighter, nest: Vec, to: Vec | null, world: World): Intent {
    const away = angleTo(nest, f);
    const near = clamp((NEST_REACH + 30 - dist(nest, f)) / 120, 0, 1);
    const on = to ? angleTo(f, to) : away;
    const side = Math.sin(on - away) < 0 ? -1 : 1;
    const past = to && Math.cos(on - away) > 0 ? on : away + (Math.PI / 2) * side; // it isn't in the way, or they go around
    const mix = { x: Math.cos(past) * (to ? 1 : 0) + Math.cos(away) * near * 1.5, y: Math.sin(past) * (to ? 1 : 0) + Math.sin(away) * near * 1.5 };
    const out = idleIntent(angleTo(f, nest));
    const n = Math.hypot(mix.x, mix.y);
    if (n < 0.05) return out;
    const a = Math.atan2(mix.y, mix.x);
    const can = (q: number) => {
      const p = { x: f.x + Math.cos(q) * 60, y: f.y + Math.sin(q) * 60 };
      return !!world.env?.clear(f, p) && !this.host.danger(p);
    };
    const way = [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8].map((t) => a + t).find(can);
    if (way === undefined) return out;
    out.aim = way;
    out.mx = Math.cos(way);
    out.my = Math.sin(way);
    return out;
  }

  /** Looking around a room, a few steps at a time. */
  private roam(r: Run, f: Fighter, world: World, dt: number): Vec | null {
    const { room } = r;
    room.t -= dt * 0.2;
    if (room.goal) {
      const { goal } = room;
      if (!world.env || world.env.clear(f, goal)) return dist(f, goal) > 14 ? goal : null;
      if (room.lost && dist(room.lost.end, goal) < 80 && this.clock - room.lost.t < 3) return room.to = null; // no use in asking again right away
      if (!room.path || dist(room.path.end, goal) > 80) {
        room.path = { end: goal, way: aisle(f, goal, (a, b) => world.env!.clear(a, b)) };
        if (!room.path.way.length) room.lost = { end: goal, t: this.clock };
      }
      const { way } = room.path;
      while (way.length && dist(f, way[0]) < 14) way.shift();
      while (way.length > 1 && world.env.clear(f, way[1])) way.shift();
      if (way.length && world.env.clear(f, way[0])) return way[0];
      room.path = undefined; // pushed off course
    }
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
    if (this.hunting(p.id).includes(enemy)) r.guard = p.id;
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
    if (this.crow.holds(b)) return true;
    if (this.madness(a) === 'rampage') return false;
    if (m) return this.run(m).foe !== b;
    const o = this.mind(b);
    if (a !== player || !o || o.mad === 'rampage' || this.run(o).foe === player) return false;
    const crew = this.crew(player);
    const mine = (x: Mind) => crew.includes(x.id);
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
    if (r.need) return { food: 'desperate for food', wash: 'going to wash off the blood', water: 'desperate for water', cool: 'getting out of the heat', warmth: 'trying to get warm', rest: 'pulling themselves together', cure: 'searching for a cure' }[r.need.what] + (r.need.for ? `, for ${this.name(r.need.for)}` : '');
    if (r.detour) return 'looking at a body';
    if (m.inside?.startsWith('depths')) return 'down in the depths';
    if (m.party) return `following ${this.name(m.party)}`;
    if (m.inside) return 'hiding indoors';
    if (!s) return 'thinking';
    return {
      investigate: 'examining a body', hunt: `hunting ${who}`, gather: s.what === 'lowest' || !s.what ? 'looking for supplies' : `looking for ${s.what === 'weapon' ? 'a weapon' : s.what}`,
      explore: 'exploring', approach: `looking for ${who} to talk`, progress: 'trying to get into the tower', bunker: 'looking for a place to hide', search: 'searching for a body', descend: 'heading down into the depths', board: 'going to the plane', salvage: s.part ? `looking for the ${PART_NAMES[s.part]}` : 'looking for plane parts', repair: 'working on the plane',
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
    if (body && !body.marked && !body.found.includes(player)) all.unshift('body');
    return all.filter((q) => !m.noticed.includes(`ask:${this.host.day()}:${victim}:${q}`));
  }

  /** Roughly where a body lies, for somebody who has to find it. */
  private siteOf(body: Body): string {
    if (body.zone === 'over') return body.bones ? 'at the edge of the white' : this.region(body);
    if (body.zone.startsWith('depths')) return 'down in the depths';
    const door = this.over.portals.find((p) => p.zone === body.zone);
    return `${body.zone.startsWith('cave') ? 'in a cave' : body.zone.startsWith('base') ? 'in one of the creatures\' homes' : 'inside a building'}${door ? `, ${this.region(door)}` : ''}`;
  }

  /** What somebody says about a death. It may be the truth, a dodge or a lie. `shock` is set when they hear about it for the first time. */
  question(m: Mind, victim: string, q: Question): { says: string; shock: string | null; fight: boolean } {
    const r = this.reply(m, victim, q);
    const day = this.host.day();
    const p = this.host.player();
    const { asked } = this.state;
    if (!asked.some((x) => x.day === day && x.of === m.id && x.victim === victim)) this.note(m, `${this.name(p.id)} questioned them about the death of ${this.name(victim)}.`, 4);
    const near = this.band().filter((o) => o !== m && (o.inside ?? 'over') === p.zone && dist(o, p) < 600).map((o) => o.id);
    asked.push({ day, of: m.id, victim, q, says: r.says.replace(/\s+/g, ' ').slice(0, 400), near });
    if (asked.length > 80) asked.shift();
    return r;
  }
  private reply(m: Mind, victim: string, q: Question): { says: string; shock: string | null; fight: boolean } {
    const player = this.host.player().id;
    const name = this.name(victim);
    const b = m.bonds[player];
    const body = this.state.bodies.find((x) => x.id === victim);
    this.tried('investigate', `asked ${this.name(m.id)} about the death of ${name}`);
    const written = q === 'body' ? '' : m.answers[victim]?.[q];
    let shock: string | null = null;
    this.once(m, `ask:${this.host.day()}:${victim}:${q}`);
    if (m.bonds[victim]) {
      const last = m.seen[victim]?.t;
      const loss = this.mourn(m, victim);
      this.date(m, victim, 1, last);
      this.note(m, `${this.name(player)} told them that ${name} is dead.`, loss > 50 ? 8 : 6);
      shock = loss > 50 ? `${name}? No. No, you're lying. ...You're not lying.` : `${name} is dead? I didn't know.`;
    }
    const did = !!body && body.by === m.id;
    const saw = !!body?.saw.includes(m.id) && !did;
    const close = !!b && (b.relation === 'friendly' || b.trust >= 55);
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
      if (q === 'body') {
        if (!body) return 'There\'s nothing left to find.';
        if (did) return lie('How should I know? I never saw a body.');
        if (!saw && !body.found.includes(m.id)) return 'I don\'t know. I only heard about it.';
        if (!close && (b?.trust ?? 0) < 35) return 'Why do you want to know that? Look for it yourself.';
        body.marked = true;
        return `It's ${this.siteOf(body)}. Give me your map, I'll show you.`;
      }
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
        const friend = (m.bonds[body.by]?.relation === 'friendly' && this.together(m.id, body.by)) || (m.bonds[body.by]?.attachment ?? 0) > (b?.attachment ?? 0) + 25;
        if (friend) return lie('It was over so fast. I didn\'t see a face.');
        return close || (b?.trust ?? 0) >= 40 ? `It was ${this.name(body.by)}. I saw it with my own eyes.` : 'I know who it was. I just don\'t know if I should tell you.';
      }
      if (suspect === player) return close ? 'I don\'t want to think it was you.' : 'Honestly? I thought it was you.';
      return suspect && (b?.trust ?? 0) >= 35 ? `I can't prove it. But I don't like the way ${this.name(suspect)} has been acting.` : 'I don\'t know. I look at everybody differently now.';
    };
    const says = written || tell();
    if (written && did && !caught) lie('');
    this.hear(m.id, q === 'body' ? `when asked where the body of ${name} is: "${says}"` : `when asked ${{ where: 'where they were', who: 'who did it', weapon: 'about the weapon', accused: 'whether it was them' }[q]} when ${name} died: "${says}"`);
    let fight = false;
    if (b) {
      if (q === 'accused') {
        nudge(b, did ? { trust: -14, aggression: 24 } : { trust: b.relation === 'friendly' ? -14 : -9, aggression: 9, attachment: -4 });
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
    const [effect, text]: [Parameters<typeof nudge>[1], string] = about === 'murder' ? [{ guilt: 18 * this.scorn(m), trust: -12 * this.scorn(m) }, 'walked off when they asked about a death. That looked like guilt']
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
    const trusted = b.relation === 'friendly' || this.band().includes(m);
    this.pin(m.id, p.id);
    this.tried('hunt', `${this.name(p.id)} attacked ${this.name(m.id)}`);
    this.began.set(this.duel(p.id, m.id), { by: p.id, t: this.clock, since: this.clock });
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
  replanned() {
    this.runs.clear();
    this.chats = [];
  }

  /** Whether they notice that somebody is lying to them. It takes a sharp mind, or good reasons to doubt. */
  private seesThrough(m: Mind, liar: string) {
    const b = m.bonds[liar];
    const doubt = b ? b.guilt * 0.35 + b.aggression * 0.1 - b.trust * 0.3 - (b.relation === 'friendly' ? 10 : 0) : 0;
    return this.rng() * 100 < clamp(32 + (m.iq - 100) * 0.9 + doubt, 3, 95);
  }

  /** Whether what the player claims is untrue. */
  private untrue(claim: Claim) {
    const player = this.host.player().id;
    return claim === 'false' || (claim === 'no_key' ? this.host.story().hasKey : this.state.log.some((e) => e.kind === 'kill' && e.who[0] === player));
  }

  /** Kind words only get you so far in a day. */
  private sweet(m: Mind, b: Bond, effect: Choice['effect']): Choice['effect'] {
    if (m.charm[0] !== this.host.day()) m.charm = [this.host.day(), 0];
    const out = { ...effect };
    for (const k of ['trust', 'attachment'] as const) {
      const by = (effect[k] ?? 0) * WORDS;
      if (by <= 0) continue;
      const worth = warmth(b[k], by);
      const left = Math.max(0, CHARM - m.charm[1]);
      out[k] = worth > left ? (by * left) / worth : by;
      m.charm[1] += Math.min(worth, left);
    }
    return out;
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
    this.impress(m, player);
    if (!b || !this.once(m, `say:${this.host.day()}:${node}:${o.say}`)) return caught;
    if (!caught && o.effect.trust) this.see(m, player, { good: clamp(o.effect.trust * 0.3, -8, 5) });
    if (lying) {
      this.record('lie', `${this.name(player)} told ${this.name(m.id)} ${o.claim === 'no_key' ? 'they didn\'t have the key. They did' : o.claim === 'innocent' ? 'they hadn\'t killed anybody. They had' : `"${o.say}" It was a lie`}. ${caught ? 'It didn\'t work' : 'They were believed'}.`, [player, m.id]);
    }
    if (caught) {
      nudge(b, { trust: -22, attachment: -5, guilt: o.claim === 'innocent' ? 25 : 6 });
      if (o.claim === 'no_key') m.holder = player;
      this.note(m, `Caught ${this.name(player)} lying to them${o.claim === 'no_key' ? ' about the key to the tower' : o.claim === 'innocent' ? ' about not having killed anybody' : ''}.`, 7);
      return true;
    }
    const gift = o.act === 'give_food' || o.act === 'give_key';
    nudge(b, gift ? o.effect : this.sweet(m, b, o.effect));
    if (o.lie) this.record('lie', `${this.name(player)} told ${this.name(m.id)} they didn't have the key. They did.`, [player, m.id]);
    return false;
  }
}
