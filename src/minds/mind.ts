// What a contestant knows, feels and plans. Everything here is plain data, so it can go in a save.
// The checks at the bottom rebuild it field by field. Save files and replies pasted in from Claude both go through them.
import { ALL_WEAPONS } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import type { Slot } from '../sim/world.ts';
import { clamp } from '../sim/geometry.ts';
import type { Vec } from '../sim/geometry.ts';
import { BIOME_IDS } from '../world/biomes.ts';
import { PART_IDS } from '../world/zone.ts';
import { FATES } from './care.ts';
import type { Fate } from './care.ts';
import { readCrow } from './crow.ts';
import { readHaunt } from './haunts.ts';
import type { Haunt } from './haunts.ts';
import type { Crow } from './crow.ts';
import type { PartId } from '../world/zone.ts';
import { LEVELS, unknown } from './party.ts';
import type { Goals, View } from './party.ts';

/** Friendlies help, neutrals ignore each other, and hostiles attack on sight. Who travels with whom is another matter: that is what `party` and `withPlayer` say. */
const RELATIONS = ['friendly', 'neutral', 'hostile'] as const;
type Relation = (typeof RELATIONS)[number];

export const BARS = ['attachment', 'trust', 'guilt', 'aggression'] as const;
export type Bar = (typeof BARS)[number];
/** How one contestant sees another. The bars run from 0 to 100, except that attachment goes down to -100 for hatred, and nobody else can see them. */
export type Bond = { relation: Relation } & Record<Bar, number>;
/** The lowest a bar can go. Nobody matters less than a stranger on the other bars, but somebody can be hated. */
export const lowest = (k: string) => (k === 'attachment' ? -100 : 0);
export const stranger = (): Bond => ({ relation: 'neutral', attachment: 0, trust: 45, guilt: 0, aggression: 10 });

export const GOALS = ['investigate', 'hunt', 'gather', 'explore', 'approach', 'progress', 'bunker', 'search', 'descend', 'board', 'salvage', 'repair'] as const;
const WHYS = ['justice', 'game', 'grudge'] as const;
const TOPICS = ['murder', 'item', 'ally', 'pester', 'key'] as const;
const SUPPLIES = ['weapon', 'food', 'water', 'lowest'] as const;
export const OUTCOMES = ['accept', 'refuse', 'accept_fight', 'refuse_fight'] as const;
const ACTS = ['ally', 'give_food', 'search', 'fight', 'leave', 'stand_down', 'side', 'give_key', 'calm', 'scare', 'back_down', 'make_up', 'fly', 'wait'] as const;
export type Act = (typeof ACTS)[number];

/** Things the player can say that may be a lie: that they killed nobody, that they don't have the key, or something that is a lie whatever happened. */
const CLAIMS = ['innocent', 'no_key', 'false'] as const;
export type Claim = (typeof CLAIMS)[number];

export interface Choice {
  say: string;
  to: string | null; // the next node, or null to end the talk
  effect: Partial<Record<Bar, number>>;
  act: Act | null;
  needs?: Partial<Record<Bar, number>>; // what it takes to calm them down: at least this much attachment and trust, at most this much guilt and aggression
  found: string | null; // where a search leads if you carry a murder weapon, where asking for something leads if they refuse, or where a lie leads if they see through it
  claim?: Claim; // what the player says is true. The game knows whether it is
  lie?: true; // the player knows better. Only the built-in talks can tell
}
export interface TalkNode { says: string; options: Choice[] }
/** A conversation. It opens at the node called "start". */
export type Talk = Record<string, TalkNode>;

/** One item of a day's plan. It ends when it is done, when `until` passes, or after `count` times. */
export interface Step {
  do: (typeof GOALS)[number];
  who: string | null; // the body, the prey or the person to approach
  why: (typeof WHYS)[number] | null;
  about: (typeof TOPICS)[number] | null;
  what: (typeof SUPPLIES)[number] | null;
  outcome: (typeof OUTCOMES)[number] | null; // how approaching another contestant goes
  line: string;
  reply: string;
  talk: Talk | null; // what happens when they approach the player
  says: { who: string; text: string }[] | null; // what the two of them say when they approach another contestant
  until: number | null; // minutes on the clock
  count: number | null;
  end?: string; // what came of it
  part?: PartId; // what they want for the plane
  where?: EventPlace; // where they expect it to be. They can be wrong
}
/** What somebody knows about the plane, once they have come across it. */
export interface Wreck {
  missing: PartId[]; // what it lacked when they last stood in front of it
  parts: PartId[]; // what they carry for it
  searched: { id: string; place: string }[]; // the bases they have been through
}

export const IQ = [55, 180] as const; // the lowest and the highest
/** What somebody does first when there is no seat left for them: stay behind, beg for one, or fight for one. */
export const TAKES = ['accept', 'beg', 'grab'] as const;
export type Take = (typeof TAKES)[number];

export const LINES = {
  threat: 'Prepare to die!', join_yes: 'Alright. Lead the way.', join_no: 'No. I work alone.', lead_yes: 'Fine. Keep up.', lead_no: 'I don\'t want you behind me.',
  goodbye: 'So that\'s it, then. Watch your back.', dumped: 'Wow. Fine. Forget I ever helped you.', out: 'You killed them. I\'m out.', body: 'Is that\u2026 a body?', ignore: 'Not my problem.',
  creature: 'What IS that thing?!', busy: 'A bit busy right now!',
  betrayed: 'You?! I trusted you!', provoked: 'What did I ever do to you?!', expected: 'I knew you\'d try this.', hurt: 'Stop\u2026 please\u2026',
  hero: 'Stop it! Both of you!', assist: 'Hang on, I\'ve got you!', cover: 'I\'ll keep it off you!',
  away: 'Stay away from me!', done: 'I\'ve got nothing else to say today.', key_dodge: 'Why do you want to know that?', key_unknown: 'No idea. I wish I knew.',
  seat_stay: 'Go. Before I change my mind.', seat_beg: 'Please. Don\'t leave me here.', seat_take: 'No. That seat is mine.', seat_give: 'Take my seat. Don\'t argue. Just go.', seat_stop: 'Stop it! Not like this!',
} as const;
export type LineId = keyof typeof LINES;

interface Note { day: number; at: number; text: string; weight: number }
interface Sighting extends Vec { t: number; with?: number } // t counts minutes since day 0. with: when they last travelled in the same group
/** What somebody who died was to them at the end. */
interface Loss { relation: Relation; attachment: number; with?: number }

/** What somebody does when their mind gives out: attack everything, run off the map, or take their own life. */
export const BREAKS = ['rampage', 'run', 'end'] as const;
export type Break = (typeof BREAKS)[number];

/** How a fight with the player ended: they were scared off, they made a deal, or it just stopped. */
const AFTERS = ['scared', 'truce', 'fight'] as const;
export interface After { how: (typeof AFTERS)[number]; tried: boolean } // tried: the player has already asked for forgiveness

const LOG_KINDS = ['kill', 'death', 'betrayal', 'breakdown', 'lie', 'blame', 'plot', 'fight', 'bond', 'peace', 'key', 'event'] as const;
/** Something that really happened, whoever knows about it. `who` starts with the one who did it. */
export interface Entry { day: number; at: number; kind: (typeof LOG_KINDS)[number]; text: string; who: string[]; seen: boolean }

/** What the player gets to hear when they ask about somebody's death. */
export interface Answers { where: string; who: string; weapon: string; accused: string }

export interface Mind {
  id: string;
  x: number; y: number;
  inside: string | null; // the zone they are bunkered down in
  hp: number;
  food: number; water: number; mind: number;
  /** The mind in the long run. It only ever sinks. Low, it makes them do harm without meaning to, but it never breaks them like the other one. */
  deep: number;
  cope: number | null; // how well they take what happens here. Decides how fast `deep` and `moral` sink. Null until Claude has decided it
  image: number | null; // how much they think the others trust them, from 0 to 100. They can be wrong
  temp: number; // like the player's: -100 is frozen, 100 as hot as it gets
  /** 100 would never hurt anybody, 0 does whatever it takes. It wears away as the days go by. */
  moral: number;
  dusk: number; // what it was before last night
  charm: [number, number]; // the day the player last won them over with words, and by how much
  gained: number; // how much of it seeing something good has given back today
  taste: WeaponId[]; // the weapons they like, best first. Nothing after "fists" interests them
  foods: number;
  drinks: number;
  cures: number;
  medkits: number;
  infected: number | null; // seconds left
  slots: Slot[];
  /** 0 can't bear to be alone, 100 only puts up with company. Null until somebody has decided it. */
  independence: number | null;
  /** How much evil in others they put up with, whatever they do themselves. 0 can't stand it, 100 respects it. Never changes. Null until Claude has decided it. */
  tolerance: number | null;
  /** How willing they are to be around people they think are evil, for whatever reason. Tolerance is about what they do when they see it happen. */
  mixes: number | null;
  nerve: number | null; // how readily they put themselves at risk
  patience: number | null; // how much they let others get in the way of what they want
  goals: Goals | null; // null until Claude has decided them, like the three above
  aim: string; // what they want here besides the game, if anything
  views: Record<string, View>; // what they take the others for
  review: Review[]; // what became of yesterday's plan
  /** How likely they are to look into a body they come across. */
  curiosity: number;
  unfazed: boolean; // creatures are nothing new to them
  judged: boolean; // Claude has decided that
  asked: boolean; // Claude has decided the curiosity
  /** 100 is average. Decides how carefully they pick the moment for an attack, and whether they see through a lie. */
  iq: number;
  rated: boolean; // Claude has decided the IQ
  set: boolean; // Claude has written everything that stays the same all game
  scenes: Talk; // what they say when something is going on. Opens at the names in SCENES
  spent: string[]; // what the player has already brought up today
  after: After | null; // there was a fight with the player today, and they haven't forgotten
  /** How likely they are to step in when they see a fight. Set anew every day. */
  hero: number;
  breaks: Break; // what would happen if their mind reached zero
  seat: Take | null; // their first instinct, if Claude has decided it. What they have been through can still change it
  mad: Break | null; // it did
  bonds: Record<string, Bond>; // everyone they think is alive
  dead: string[]; // everyone they know is dead
  cases: { victim: string; weapon: WeaponId }[]; // murder weapons they know about
  when: Record<string, { at: number; sure: number }>; // when they think each of the dead died. sure: 1 told, 2 found, 3 examined, 4 saw it
  seen: Record<string, Sighting>;
  lost: Record<string, Loss>;
  noticed: string[]; // clues that already counted
  stains: string[]; // whose blood is on them
  plan: Step[];
  step: number;
  talk: Talk;
  answers: Record<string, Answers>; // what Claude has them say about a death, by victim
  lines: Record<LineId, string>;
  musings: string[]; // what Claude has them mutter today
  met: string[]; // the kinds of creature they have seen
  haunt: Haunt | null; // the place they went to this morning to be alone
  relief: string; // what they say first once somebody who was taken is free again. Claude writes it for that day
  shaken: string | null; // the first one, until they have talked about it
  today: Note[];
  past: Note[];
  withPlayer: 'follows' | 'leads' | null;
  party: string | null; // the contestant they follow
  planned: number; // the last day Claude planned for them
  holder: string | null; // who they think has the key to the tower
  wreck: Wreck | null; // null until they find the plane
}

/** One thing somebody set out to do, and how that went. */
export interface Review { what: string; how: string; dark: boolean } // dark: nothing they would tell the others

export interface Body extends Vec {
  id: string;
  by: string | null;
  weapon: WeaponId | null; // null when no person did it
  zone: string;
  day: number; at: number;
  found: string[];
  examined: string[];
  bones: boolean; // only a skull and their clothes, at the edge of the white. That is where the fog spits people out
  own: boolean; // they took their own life. `weapon` is only what they had on them
  cause?: Fate | null; // what this place did to them
  misled: string[]; // who examined it and took it for a murder
  crews?: string[][]; // who was together when it happened, so they know that none of them did it
  places: Record<string, string>; // where everybody else was when it happened
  saw: string[]; // who saw it happen
  marked?: boolean; // somebody told the player where it is, so it is on the map
}

/** Where a scene can happen: anywhere in a biome, or close to a building of some kind. */
export const EVENT_PLACES = [...BIOME_IDS.filter((b) => b !== 'white'), 'tower', 'castle', 'pyramid', 'bar', 'shack', 'office', 'home', 'hut', 'house'] as const;
export type EventPlace = (typeof EVENT_PLACES)[number];
const RESULTS = ['bond', 'ally', 'hurt', 'kill', 'fight', 'ambush'] as const;
/** Around the campfire people can also walk out, or settle on a plan. */
const CAMP_RESULTS = ['bond', 'leave', 'plan', 'idea', 'back', 'tell', 'recall'] as const;
/** In the opening scene people only meet, and walk off at the end. */
const INTRO_RESULTS = ['bond', 'leave', 'recall'] as const;
/** What somebody can suggest to a player who leads, so that the game can tell whether it was done. */
const WISHES = ['supplies', 'weapon', 'explore', 'tower', 'investigate', 'recruit', 'peace', 'hunt'] as const;
export type Wish = (typeof WISHES)[number];
/** How often it has to happen before it counts. */
/** Whether doing something for one goal is also what an idea was about. An idea to find out more about the tower is about the tower, whatever it was filed under. */
export const serves = (i: Pick<Idea, 'goal' | 'text'>, goal: Wish) => i.goal === goal || (goal === 'tower' && i.goal === 'explore' && /\b(tower|beacon|depths)\b/i.test(i.text));
export const ENOUGH: Record<Wish, number> = { supplies: 3, weapon: 1, explore: 2, tower: 1, investigate: 1, recruit: 1, peace: 1, hunt: 1 };
/** A suggestion for today. `backed` when the player said they liked it, so ignoring it hurts more. */
export interface Idea { who: string; goal: Wish; to: string | null; text: string; backed: boolean; count: number; state: 'open' | 'done' | 'broken' }
/** What a scene changes. `to` is who it is aimed at, or whoever did it for `hurt` and `kill`. An ambush is creatures coming for `who`, for real. */
export interface Result { do: (typeof RESULTS)[number] | (typeof CAMP_RESULTS)[number]; who: string; to: string | null; effect: Partial<Record<Bar, number>>; text?: string; goal?: Wish; friendly?: true }
/** Something the player got to hear from somebody. `about` marks what it gives away, so they don't tell it twice as if it were new. */
export interface Heard { day: number; by: string; text: string; about: string | null }
/** A question the player asked somebody about a death. `near` is who else in the group heard the answer, or null when nobody can say anymore. */
export const QUESTIONS = ['body', 'where', 'who', 'weapon', 'accused'] as const;
export type Question = (typeof QUESTIONS)[number];
export interface Asked { day: number; of: string; victim: string; q: Question; says: string; near: string[] | null }
/** Somebody didn't want to travel with the player's group. `by` is who said no, `about` the person in the group it was because of, `near` as above. */
export interface Refusal { day: number; of: string; by: string; about: string | null; says: string; near: string[] | null }
/** Something the player's group tried today, whether it worked or not. */
interface Effort { day: number; goal: Wish; text: string; times: number }
export interface EventNode {
  lines: { who: string | null; says: string }[]; // null is the narrator
  options: { say: string; to: string | null }[]; // none when you only watch
  then: Result[];
  drawn?: string[]; // who has a weapon raised
}
/** A scene you walk in on. It opens at the node called "start". */
export interface GameEvent {
  title: string;
  memory: string; // what the people in it remember
  from: number; // the time of day it happens at, wherever the player is by then
  cast: string[];
  scene: Record<string, EventNode>;
  group?: string[]; // everybody who travelled with the player when it was written. It only happens while all of them still do
}

/** The talk around the fire at night. */
export interface Camp { memory: string; scene: Record<string, EventNode> }

/** What has happened to the world itself, and when. */
const OMENS = ['dead_zone', 'ship', 'grate', 'engine'] as const;
export type Omen = (typeof OMENS)[number];

/** Something to read, somewhere on the map. `by` is a contestant's id, or simply what the writer is called. `from` is where a contestant was when they left it. */
export interface LoreNote { title: string; text: string; place: EventPlace | null; x: number | null; y: number | null; read: boolean; by: string | null; from: { x: number; y: number } | null }

export interface SocietyState {
  minds: Mind[];
  bodies: Body[];
  stains: string[]; // blood on the player
  cases: { victim: string; weapon: WeaponId }[]; // murders the player committed
  key: string | null; // who carries the tower key, when it isn't you. It stays on them when they die, until somebody searches the body
  tower: boolean; // somebody unlocked it
  ask: boolean; // offer the prompt every morning
  events: GameEvent[]; // what can still happen today
  eventsDay: number; // the last day Claude wrote them
  told: string[]; // every event Claude has written so far, so it doesn't write the same one twice
  alive: number | null; // how many were left last night. Everybody hears it in the dream
  notes: LoreNote[];
  lore: boolean; // Claude wrote them
  log: Entry[]; // the whole truth, for when the game is over
  known: string[]; // the deaths the player can ask about
  omens: { what: Omen; day: number; at: number }[];
  ideas: Idea[]; // what the group suggested to the player for today
  agreed: string | null; // what the leader settled on for today
  last: { agreed: string | null; ideas: Idea[] }; // the same for yesterday, to talk about at the fire
  efforts: Effort[];
  heard: Heard[];
  asked: Asked[];
  refused: Refusal[];
  crow: Crow;
  away: string[]; // who got out in the plane. They count as gone, but not as dead
  gone: Record<string, string>; // what those who are gone wanted here and remembered, for the end
  camp: number | null; // the morning before which the party still has to sit around the fire
}

/** Everybody travelling with the player, directly or behind somebody who does. The leader comes first if it isn't the player. */
export function bandOf(minds: Mind[]): Mind[] {
  const all = minds.filter((m) => m.withPlayer && !m.mad);
  for (const m of all) all.push(...minds.filter((o) => o.party === m.id && !o.mad && !all.includes(o)));
  return all.sort((a, b) => Number(b.withPlayer === 'leads') - Number(a.withPlayer === 'leads'));
}

/** What somebody was after here, and what stayed with them. */
export function wantsOf(m: Mind): string {
  const g = m.goals;
  const notes = [...m.past, ...m.today.filter((n) => n.weight >= 5)].slice(-10).map((n) => `- Day ${n.day}: ${n.text}`);
  return [g ? `What mattered to them in here: getting out alive ${g.survive}, keeping the others alive ${g.save}, a goal of their own ${g.own}${m.aim && g.own !== 'none' ? `: ${m.aim}` : ''}.` : '', ...(notes.length ? ['Remembers:', ...notes] : [])].filter(Boolean).join('\n');
}

/** How many people they think are alive who can't be, going by the number in the dream. */
export const missing = (m: Mind, alive: number | null) => (alive === null ? 0 : Math.max(0, Object.keys(m.bonds).length + 1 - alive));

/** How much of their morality the night before this day costs, at least and at most. */
export const decay = (day: number, toll = 1): [number, number] => {
  const n = [0, 0, 2, 3, 5, 7, 10, 13][Math.min(7, Math.max(0, day))] * toll;
  return [Math.round(n * 0.6), Math.round(n * 1.6)];
};
/** How hard the nights are on somebody: less on the hardened, and on those who know of a way out. */
export const burden = (m: Mind, state: Pick<SocietyState, 'omens'>) => (1.5 - (m.cope ?? 50) / 100) * (hopeful(m, state) ? 0.4 : 1);
/** What the night before this day takes from somebody's mind in the long run. */
export const erosion = (day: number) => [0, 0, 5, 7, 10, 14, 19, 25][Math.min(7, Math.max(0, day))];
/** Whether somebody knows of a way out that only has to be taken: the depths are open, or the plane has everything it needs. */
export const hopeful = (m: Mind, state: Pick<SocietyState, 'omens'>) =>
  state.omens.some((o) => o.what === 'grate' || o.what === 'engine') || !!m.inside?.startsWith('depths') || m.noticed.includes('built') || (!!m.wreck && m.wreck.missing.every((p) => m.wreck!.parts.includes(p)));
/** What is left to hold somebody back. A worn-out mind lets go of it as well, whatever they still believe in. */
export const reins = (m: Mind) => clamp(m.moral - (100 - m.deep) * 0.4, 0, 100);
export const MORAL_GAIN = 6; // the most a day can give back

const LEFT = 1; // what the pace aims for. Aiming lower than the four or so who should be left keeps things moving to the end
/** How many people should die today to get there in time. */
export const toll = (alive: number, day: number) => Math.max(0, alive - LEFT) / Math.max(1, 8 - day);

const EASE = 0.6; // how much of what should make somebody like you gets through, before it wears off
/** What a kind word or deed is really worth. The closer two people are already, the less it adds. */
export const warmth = (now: number, gain: number) => gain * EASE * (1 - Math.max(0, now) / 140);

/** How much of a crime somebody holds against whoever did it, from 1 (all of it) down to 0 (nothing, they respect it). */
export const scornOf = (tolerance: number) => clamp((75 - tolerance) / 30, 0, 1);
/** The most guilt that somebody like this ever holds against anybody. */
export const heldAgainst = (tolerance: number, guilt: number) => Math.min(guilt, 20 + 80 * scornOf(tolerance));

/** Moves a bar and lets the relationship follow it. Being liked takes time, and losing it doesn't. */
/** Whoever is known, but is neither one of the others nor dead, is the player. This also works while a save is still loading. */
export const playerIn = (s: SocietyState) => s.minds.flatMap((m) => Object.keys(m.bonds)).find((id) => !s.minds.some((m) => m.id === id) && !s.bodies.some((b) => b.id === id));

/** Whoever wakes up in the player's group hating the player or its leader keeps that to themselves. They only leave at the campfire, or when they strike. */
export function holdBack(s: SocietyState) {
  const bosses = [playerIn(s), s.minds.find((m) => m.withPlayer === 'leads')?.id];
  for (const m of bandOf(s.minds)) for (const id of bosses) {
    const b = !m.mad && id ? m.bonds[id] : null;
    if (b?.relation === 'hostile') Object.assign(b, { relation: 'neutral', aggression: Math.min(b.aggression, 75) });
  }
}

export function nudge(b: Bond, change: Partial<Record<Bar, number>>) {
  for (const k of BARS) {
    const by = change[k] ?? 0;
    b[k] = clamp(b[k] + (by > 0 && (k === 'trust' || k === 'attachment') ? warmth(b[k], by) : by), lowest(k), 100);
  }
  if ((b.aggression >= 85 && b.attachment < 60) || ((change.guilt ?? 0) > 0 && b.guilt >= 85 && b.attachment < 70)) b.relation = 'hostile';
  else if (b.relation === 'hostile') {
    if (b.guilt < 45 && b.aggression < 45 && b.trust > 50) b.relation = 'neutral';
  } else if (b.relation === 'neutral') {
    if (b.trust >= 65 && b.attachment >= 25) b.relation = 'friendly';
  } else if (b.trust < 25 || b.attachment <= -25) b.relation = 'neutral';
}

export function remember(m: Mind, day: number, at: number, text: string, weight: number) {
  if (m.today.some((n) => n.text === text && at - n.at < 60)) return;
  m.today.push({ day, at: Math.round(at), text, weight });
  if (m.today.length <= 40) return;
  const least = Math.min(...m.today.map((n) => n.weight));
  m.today.splice(m.today.findIndex((n) => n.weight === least), 1);
}

/** Night: only what mattered stays. */
export function sleepOn(m: Mind) {
  const kept = [...m.today].sort((a, b) => b.weight - a.weight).slice(0, 5).filter((n) => n.weight > 1);
  m.past = [...m.past, ...kept.sort((a, b) => a.at - b.at)];
  while (m.past.length > 18) {
    const least = Math.min(...m.past.map((n) => n.weight));
    m.past.splice(m.past.findIndex((n) => n.weight === least), 1);
  }
  m.today = [];
}

// ---------- checks ----------

type Raw = Record<string, unknown>;
export const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const text = (v: unknown, max: number, or = '') => (typeof v === 'string' ? v.trim().slice(0, max) : or);
const num = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : or);
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | null => all.find((x) => x === v) ?? null;
const entries = (v: unknown, max: number) => (isObj(v) ? Object.entries(v).slice(0, max) : []);

/** Turns whatever a reference to a person looks like into an id, or null. */
export type Who = (v: unknown) => string | null;
type Complain = (problem: string) => void;

/** The longest thing anybody can say in one go. */
const SPEECH = 5000;

/** `limit` is the most one answer can move a bar. */
export function readTalk(v: unknown, complain: Complain = () => {}, limit = 60, most = 60): Talk | null {
  const nodes = entries(v, most).filter((e): e is [string, Raw] => isObj(e[1]) && !!text(e[1].says, SPEECH));
  const names = new Set(nodes.map(([k]) => k));
  if (!names.has('start')) {
    if (v !== undefined && v !== null) complain('a conversation has no "start"');
    return null;
  }
  const goto = (x: unknown) => {
    if (typeof x !== 'string' || !x) return null;
    if (names.has(x)) return x;
    complain(`a conversation points to "${x.slice(0, 30)}", which doesn't exist`);
    return null;
  };
  const talk: Talk = Object.create(null) as Talk;
  for (const [k, n] of nodes) {
    talk[k] = {
      says: text(n.says, SPEECH),
      options: list(n.options, 6).filter(isObj).filter((o) => text(o.say, 200)).map((o) => {
        const c: Choice = { say: text(o.say, 200), to: goto(o.to), effect: effects(o.effect, limit), act: oneOf(o.act, ACTS), found: goto(o.found ?? o.refused) };
        const needs = effects(o.needs, 100);
        const claim = oneOf(o.claim, CLAIMS);
        return { ...c, ...(Object.keys(needs).length ? { needs } : {}), ...(claim ? { claim } : {}), ...(o.lie === true ? { lie: true as const } : {}) };
      }),
    };
  }
  return { ...talk };
}

/** Claude sometimes puts each scene with everything that follows into an object of its own. This lays them all out next to each other. */
function unwrap(v: Raw): Raw {
  const flat: Raw = {};
  for (const [scene, x] of Object.entries(v)) {
    if (!isObj(x) || 'says' in x) {
      if (scene !== 'start') flat[scene] = x;
      continue;
    }
    // Two scenes may use the same name for different things, so each keeps its own.
    const name = (n: unknown) => (typeof n !== 'string' || !isObj(x[n]) ? n : n === scene || (n === 'start' && !isObj(x[scene])) ? scene : `${scene}/${n}`);
    for (const [n, node] of Object.entries(x)) {
      if (!isObj(node)) continue;
      flat[name(n) as string] = { ...node, options: list(node.options, 6).map((o) => (isObj(o) ? { ...o, to: name(o.to), found: name(o.found ?? o.refused) } : o)) };
    }
  }
  return flat;
}

/** Scenes that open at their own names, so there is no "start". */
export function readScenes(v: unknown, complain: Complain = () => {}, limit = 60): Talk {
  if (!isObj(v)) return {};
  const { start: _, ...rest } = readTalk({ start: { says: '-', options: [] }, ...unwrap(v) }, complain, limit, 200) ?? {};
  return rest;
}

export const readLog = (v: unknown): Entry[] => list(v, 600).filter(isObj).flatMap((e) => {
  const kind = oneOf(e.kind, LOG_KINDS);
  const said = text(e.text, 600);
  return kind && said ? [{ day: Math.round(num(e.day, 1, 999, 1)), at: num(e.at, 0, 1440, 480), kind, text: said, who: list(e.who, 6).filter((x): x is string => typeof x === 'string'), seen: e.seen === true }] : [];
});

const readSays = (v: unknown, who: Who) => {
  const said = list(v, 12).flatMap((l) => {
    const [by, words] = Array.isArray(l) ? l : isObj(l) ? [l.who, l.text] : [];
    const id = who(by);
    return id && text(words, 300) ? [{ who: id, text: text(words, 300) }] : [];
  });
  return said.length ? said : null;
};

const readWreck = (v: unknown): Wreck | null => {
  if (!isObj(v)) return null;
  const parts = (x: unknown) => PART_IDS.filter((p) => Array.isArray(x) && x.includes(p));
  return { missing: parts(v.missing), parts: parts(v.parts), searched: list(v.searched, 60).filter(isObj).map((x) => ({ id: text(x.id, 60), place: text(x.place, 40) })).filter((x) => x.id) };
};

/** Null when the step makes no sense. `clock` reads the time it ends. */
export function readStep(v: unknown, who: Who, clock: (v: unknown) => number | null, complain: Complain = () => {}, limit = 60): Step | null {
  if (!isObj(v)) return null;
  const goal = oneOf(v.do, GOALS);
  if (!goal) {
    complain(`"${text(v.do, 30, 'nothing')}" isn't something they can do`);
    return null;
  }
  const s: Step = {
    do: goal, who: who(v.who), why: oneOf(v.why, WHYS), about: oneOf(v.about, TOPICS), what: oneOf(v.what, SUPPLIES), outcome: oneOf(v.outcome, OUTCOMES),
    line: text(v.line, 200), reply: text(v.reply, 200), talk: goal === 'approach' ? readTalk(v.talk, complain, limit) : null,
    says: goal === 'approach' ? readSays(v.says, who) : null,
    until: clock(v.until), count: typeof v.count === 'number' ? Math.round(num(v.count, 1, 20, 1)) : null,
    ...(text(v.end, 200) ? { end: text(v.end, 200) } : {}),
  };
  if (goal === 'salvage') {
    // Claude names the part with "what", like everything else that can be fetched.
    const part = oneOf(v.part ?? v.what, PART_IDS);
    const where = oneOf(v.where, EVENT_PLACES);
    Object.assign(s, part && { part }, where && { where });
  }
  if (!s.who && (goal === 'investigate' || goal === 'hunt' || goal === 'approach')) {
    complain(`"${goal}" doesn't say who`);
    return null;
  }
  return s;
}

export function readBond(v: unknown): Bond | null {
  // Claude writes these as short lists, saves as objects.
  const [relation, ...bars] = Array.isArray(v) ? v : isObj(v) ? [v.relation, ...BARS.map((b) => v[b])] : [];
  const r = relation === 'ally' ? 'friendly' : oneOf(relation, RELATIONS); // there used to be allies
  if (!r) return null;
  const base = stranger();
  const [attachment, trust, guilt, aggression] = BARS.map((b, i) => num(bars[i], lowest(b), 100, base[b]));
  return { relation: r, attachment, trust, guilt, aggression };
}

export function readLines(v: unknown, before: Record<LineId, string> = LINES): Record<LineId, string> {
  const raw = isObj(v) ? v : {};
  return Object.fromEntries((Object.keys(LINES) as LineId[]).map((k) => [k, text(raw[k], 160) || before[k]])) as Record<LineId, string>;
}

const effects = (v: unknown, limit: number) => {
  const effect: Partial<Record<Bar, number>> = {};
  for (const b of BARS) if (isObj(v) && typeof v[b] === 'number') effect[b] = num(v[b], -limit, limit, 0);
  return effect;
};

/** The nodes of an event or a campfire talk. */
function readNodes(v: unknown, cast: string[], who: Who, player: string | null, allowed: readonly Result['do'][], lines = 24, most = 16): Record<string, EventNode> {
  const nodes = entries(v, most).filter((e): e is [string, Raw] => isObj(e[1]));
  const names = new Set(nodes.map(([k]) => k));
  const scene = Object.create(null) as Record<string, EventNode>;
  for (const [k, n] of nodes) {
    const drawn = list(n.drawn, CROWD).map(who).filter((id): id is string => !!id);
    scene[k] = {
      lines: list(n.lines, lines).flatMap((l) => {
        const [by, said] = Array.isArray(l) ? l : isObj(l) ? [l.who, l.says] : [];
        const says = text(said, SPEECH);
        const id = who(by);
        // Somebody who isn't there can't talk. The narrator has no name.
        return says && (id ? cast.includes(id) : by === null || by === undefined || by === '') ? [{ who: id, says }] : [];
      }),
      options: list(n.options, 5).filter(isObj).filter((o) => text(o.say, 200)).map((o) => ({ say: text(o.say, 200), to: typeof o.to === 'string' && names.has(o.to) ? o.to : null })),
      then: list(n.then, CROWD * 2).filter(isObj).flatMap((t): Result[] => {
        const what = oneOf(t.do, allowed);
        if (what === 'recall') return text(t.text, 300) && cast.length ? [{ do: what, who: cast[0], to: null, effect: {}, text: text(t.text, 300) }] : [];
        const id = who(t.who);
        const to = who(t.to ?? t.by);
        if (!what || !id || id === to || (to && to !== player && !cast.includes(to) && what !== 'idea')) return [];
        if (!cast.includes(id) && !((what === 'leave' || what === 'plan') && id === player)) return [];
        if (what === 'plan') return text(t.text, 300) ? [{ do: what, who: id, to: null, effect: {}, text: text(t.text, 300) }] : [];
        if (what === 'idea') {
          const goal = oneOf(t.goal, WISHES);
          return goal && text(t.text, 200) && (goal !== 'hunt' || to) ? [{ do: what, who: id, to: goal === 'hunt' ? to : null, effect: {}, text: text(t.text, 200), goal }] : [];
        }
        if (what === 'back') return [{ do: what, who: id, to: null, effect: {} }];
        if (what === 'tell') return text(t.text, 300) ? [{ do: what, who: id, to: null, effect: {}, text: text(t.text, 300) }] : [];
        if (what === 'leave' || what === 'ambush') return [{ do: what, who: id, to: null, effect: {}, ...(what === 'leave' && t.friendly === true && id !== player ? { friendly: true as const } : {}) }];
        if (to ? to === player && (what === 'kill' || what === 'hurt') : what !== 'kill' && what !== 'hurt') return [];
        return [{ do: what, who: id, to, effect: effects(t.effect, 40) }];
      }),
      ...(Array.isArray(n.drawn) ? { drawn } : {}),
    };
  }
  return { ...scene };
}

/** Gives the day's scenes their time. They need some room between them, and nothing happens right after waking up. */
export function schedule(events: GameEvent[]): GameEvent[] {
  let next = 540;
  const at = new Map([...events].sort((a, b) => a.from - b.from).map((e, i) => {
    const from = Math.min(1350, Math.max(next, e.from || 600 + i * 240));
    next = from + 90;
    return [e, from];
  }));
  return events.map((e) => ({ ...e, from: at.get(e)! }));
}

/** Null when there is nothing to play. */
export function readCamp(v: unknown, cast: string[], who: Who, player: string | null): Camp | null {
  if (!isObj(v)) return null;
  const scene = readNodes(v.scene, cast, who, player, CAMP_RESULTS, 80, 40);
  return scene.start?.lines.length ? { memory: text(v.memory, 400), scene } : null;
}

/** The opening scene. The hosts can speak in it too. Null when there is nothing to play. */
export function readIntro(v: unknown, cast: string[], who: Who, player: string | null): Camp | null {
  if (!isObj(v)) return null;
  const raw = readNodes(isObj(v.scene) ? v.scene : v, cast.filter((id) => id !== player), who, player, INTRO_RESULTS, 130, 40);
  const scene = Object.fromEntries(Object.entries(raw).map(([k, n]) => [k, { ...n, then: n.then.filter((t) => t.who !== player) }]));
  return scene.start?.lines.length ? { memory: text(v.memory, 500), scene } : null;
}

const CROWD = 20; // the player's whole group and whoever they run into, which can be everybody
/** Null when the scene can't be played. The player can be the target of a result, but never speaks or acts here. */
export function readEvent(v: unknown, who: Who, clock: (v: unknown) => number | null, player: string | null, complain: Complain = () => {}): GameEvent | null {
  if (!isObj(v)) return null;
  const title = text(v.title, 80, 'An event') || 'An event';
  const bad = (why: string) => { complain(`the event "${title}" ${why}`); return null; };
  const group = v.group === true ? [] : Array.isArray(v.group) ? list(v.group, CROWD).map(who).filter((id): id is string => !!id) : null;
  const named = list(v.cast, group ? CROWD + 2 : 6);
  const cast = [...new Set(named.map(who).filter((id): id is string => !!id && id !== player))];
  if ((!cast.length && !group) || cast.length > (group ? CROWD : 5) || named.some((x) => !who(x))) return bad('has a cast that doesn\'t work');
  const scene = readNodes(v.scene, cast, who, player, RESULTS, group ? 40 : 24);
  if (!scene.start?.lines.length) return bad('has nothing at "start"');
  return { title, memory: text(v.memory, 300), from: clock(v.at) ?? clock(v.from) ?? 0, cast, scene, ...(group ? { group } : {}) };
}

export const readNotes = (v: unknown): LoreNote[] => list(v, 26).filter(isObj).flatMap((n) => {
  const said = text(n.text, SPEECH);
  const at = (x: unknown) => (typeof x === 'number' ? num(x, -1e6, 1e6, 0) : null);
  return said ? [{ title: text(n.title, 100) || 'A note', text: said, place: oneOf(n.place, EVENT_PLACES), x: at(n.x), y: at(n.y), read: n.read === true, by: text(n.by, 80) || null, from: isObj(n.from) && at(n.from.x) !== null && at(n.from.y) !== null ? { x: at(n.from.x)!, y: at(n.from.y)! } : null }] : [];
});

const maybe = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 100) : null);
/** Null unless all three are there. */
export function readGoals(v: unknown): Goals | null {
  if (!isObj(v)) return null;
  const [survive, save, own] = [oneOf(v.survive, LEVELS), oneOf(v.save, LEVELS), oneOf(v.own, LEVELS)];
  return survive && save && own ? { survive, save, own } : null;
}
const readView = (v: Raw): View => {
  const base = unknown();
  const at = (k: 'sharp' | 'skill' | 'good' | 'violent' | 'align') => num(v[k], 0, 100, base[k]);
  return { sharp: at('sharp'), skill: at('skill'), good: at('good'), violent: at('violent'), align: at('align'), met: v.met === true };
};
/** How well what others want goes together with their own goal, by person. */
export const readAlign = (v: unknown, who: Who): Record<string, number> => Object.fromEntries(entries(v, 30).flatMap(([k, n]) => {
  const id = who(k);
  return id && maybe(n) !== null ? [[id, Math.round(maybe(n)!)]] : [];
}));

export const readTaste = (v: unknown): WeaponId[] => [...new Set(list(v, 12).map((x) => oneOf(typeof x === 'string' ? x.toLowerCase() : x, [...ALL_WEAPONS, 'fists'] as const)).filter((x): x is WeaponId => !!x))];

export const readAnswers = (v: unknown, who: Who): Record<string, Answers> => Object.fromEntries(entries(v, 12).flatMap(([k, a]) => {
  const id = who(k);
  if (!id || !isObj(a)) return [];
  const said = { where: text(a.where, 1200), who: text(a.who, 1200), weapon: text(a.weapon, 1200), accused: text(a.accused, 1200) };
  return Object.values(said).some(Boolean) ? [[id, said]] : [];
}));

export const readMusings = (v: unknown) => list(v, 8).map((x) => text(x, 160)).filter(Boolean);

const readSlots = (v: unknown): Slot[] => {
  const all = list(v, 2).filter(isObj).map((s) => ({ id: oneOf(s.id, [...ALL_WEAPONS, 'fists'] as const), ammo: num(s.ammo, 0, 999, 0) }));
  const good = all.filter((s): s is Slot => !!s.id);
  return good.length === all.length && good.length ? good : [{ id: 'fists', ammo: 0 }];
};
const notes = (v: unknown): Note[] => list(v, 60).filter(isObj).map((n) => ({ day: num(n.day, 1, 999, 1), at: num(n.at, 0, 1440, 480), text: text(n.text, 2000), weight: num(n.weight, 0, 9, 1) })).filter((n) => n.text);
const position = (v: unknown) => num(v, -1e6, 1e6, 0);
const casesOf = (v: unknown, who: Who) => list(v, 60).filter(isObj).flatMap((c) => {
  const victim = who(c.victim);
  const weapon = oneOf(c.weapon, [...ALL_WEAPONS, 'fists'] as const);
  return victim && weapon ? [{ victim, weapon }] : [];
});

/** Reads the contestants out of a save. Anything odd falls back to something harmless. Null when there is nothing to use. */
export function readSociety(v: unknown, ids: string[], player: string | null = null): SocietyState | null {
  if (!isObj(v) || !Array.isArray(v.minds)) return null;
  const who: Who = (x) => (typeof x === 'string' && ids.includes(x) ? x : null);
  const people = (x: unknown) => [...new Set(list(x, 60).map(who).filter((i): i is string => !!i))];
  const ideas = (x: unknown) => list(x, 20).filter(isObj).flatMap((i): Idea[] => {
    const [goal, by] = [oneOf(i.goal, WISHES), people([i.who])[0]];
    return goal && by ? [{ who: by, goal, to: people([i.to])[0] ?? null, text: text(i.text, 200), backed: i.backed === true, count: num(i.count, 0, 99, 0), state: oneOf(i.state, ['open', 'done', 'broken'] as const) ?? 'open' }] : [];
  });
  const minutes = (x: unknown) => (typeof x === 'number' ? num(x, 0, 1440, 1440) : null);
  const minds = list(v.minds, 20).filter(isObj).flatMap((m): Mind[] => {
    const id = who(m.id);
    if (!id) return [];
    const plan = list(m.plan, 12).map((s) => readStep(s, who, minutes)).filter((s): s is Step => !!s);
    return [{
      id, x: position(m.x), y: position(m.y), inside: text(m.inside, 60) || null, hp: num(m.hp, 1, 100, 100),
      food: num(m.food, 0, 100, 100), water: num(m.water, 0, 100, 100), mind: num(m.mind, 0, 100, 100), temp: num(m.temp, -100, 100, 0),
      deep: num(m.deep, 0, 100, 100), cope: maybe(m.cope), image: maybe(m.image),
      moral: num(m.moral, 0, 100, 60), dusk: num(m.dusk, 0, 100, 60), gained: num(m.gained, 0, 100, 0), charm: Array.isArray(m.charm) ? [num(m.charm[0], 0, 9999, 0), num(m.charm[1], 0, 100, 0)] : [0, 0], taste: readTaste(m.taste), foods: Math.round(num(m.foods, 0, 99, 0)), drinks: Math.round(num(m.drinks, 0, 9, 0)), cures: Math.round(num(m.cures, 0, 9, 0)), medkits: Math.round(num(m.medkits, 0, 9, 0)), infected: typeof m.infected === 'number' ? num(m.infected, 1, 999, 200) : null, slots: readSlots(m.slots),
      independence: typeof m.independence === 'number' ? num(m.independence, 0, 100, 50) : null,
      tolerance: typeof m.tolerance === 'number' ? num(m.tolerance, 0, 100, 30) : null,
      mixes: maybe(m.mixes), nerve: maybe(m.nerve), patience: maybe(m.patience), goals: readGoals(m.goals), aim: text(m.aim, 400),
      views: Object.fromEntries(entries(m.views, 30).flatMap(([k, x]) => (who(k) && isObj(x) ? [[k, readView(x)]] : []))),
      review: list(m.review, 8).filter(isObj).map((x) => ({ what: text(x.what, 200), how: text(x.how, 200), dark: x.dark === true })).filter((x) => x.what),
      unfazed: m.unfazed === true, judged: m.judged === true,
      curiosity: num(m.curiosity, 0, 100, 50), asked: m.asked === true, iq: num(m.iq, IQ[0], IQ[1], 100), rated: m.rated === true, set: m.set === true, scenes: readScenes(m.scenes),
      spent: list(m.spent, 60).map((x) => text(x, 200)).filter(Boolean), after: isObj(m.after) && oneOf(m.after.how, AFTERS) ? { how: oneOf(m.after.how, AFTERS)!, tried: m.after.tried === true } : null, hero: num(m.hero, 0, 100, 40),
      seat: oneOf(m.seat, TAKES), breaks: oneOf(m.breaks, BREAKS) ?? 'run', mad: oneOf(m.mad, BREAKS),
      bonds: Object.fromEntries(entries(m.bonds, 30).flatMap(([k, b]) => { const bond = readBond(b); return who(k) && k !== id && bond ? [[k, bond]] : []; })),
      dead: people(m.dead), cases: casesOf(m.cases, who),
      when: Object.fromEntries(entries(m.when, 30).flatMap(([k, w]) => (who(k) && isObj(w) ? [[k, { at: num(w.at, 0, 1e7, 0), sure: num(w.sure, 1, 4, 1) }]] : []))),
      seen: Object.fromEntries(entries(m.seen, 30).flatMap(([k, s]) => (who(k) && isObj(s) ? [[k, { x: position(s.x), y: position(s.y), t: num(s.t, 0, 1e7, 0), ...(typeof s.with === 'number' ? { with: num(s.with, 0, 1e7, 0) } : {}) }]] : []))),
      lost: Object.fromEntries(entries(m.lost, 30).flatMap(([k, l]) => (who(k) && isObj(l) ? [[k, { relation: l.relation === 'ally' ? 'friendly' : oneOf(l.relation, RELATIONS) ?? 'neutral', attachment: num(l.attachment, lowest('attachment'), 100, 0), ...(typeof l.with === 'number' ? { with: num(l.with, 0, 1e7, 0) } : {}) }]] : []))),
      noticed: list(m.noticed, 300).map((n) => text(n, 300)), stains: people(m.stains), plan, step: Math.round(num(m.step, 0, 99, 0)),
      talk: readTalk(m.talk) ?? { start: { says: '\u2026', options: [] } }, answers: readAnswers(m.answers, who), lines: readLines(m.lines),
      haunt: readHaunt(m.haunt), relief: text(m.relief, 400), musings: readMusings(m.musings), met: list(m.met, 20).map((x) => text(x, 40)).filter(Boolean), shaken: text(m.shaken, 40) || null, today: notes(m.today), past: notes(m.past),
      withPlayer: oneOf(m.withPlayer, ['follows', 'leads'] as const), party: who(m.party), planned: num(m.planned, 0, 999, 0), holder: who(m.holder), wreck: readWreck(m.wreck),
    }];
  });
  return {
    minds: minds.filter((m, i) => minds.findIndex((o) => o.id === m.id) === i),
    bodies: list(v.bodies, 20).filter(isObj).flatMap((b) => {
      const id = who(b.id);
      return id ? [{ id, by: who(b.by), weapon: oneOf(b.weapon, [...ALL_WEAPONS, 'fists'] as const), x: position(b.x), y: position(b.y), zone: text(b.zone, 60) || 'over', day: num(b.day, 1, 999, 1), at: num(b.at, 0, 1440, 480), found: people(b.found), examined: people(b.examined), bones: b.bones === true, own: b.own === true, cause: oneOf(b.cause, FATES), misled: people(b.misled), crews: list(b.crews, 30).map(people), saw: people(b.saw), ...(b.marked === true ? { marked: true } : {}),
        places: Object.fromEntries(entries(b.places, 30).flatMap(([k, p]) => (who(k) && text(p, 60) ? [[k, text(p, 60)]] : []))) }] : [];
    }),
    stains: people(v.stains), cases: casesOf(v.cases, who), key: who(v.key), tower: v.tower === true, ask: v.ask !== false,
    events: schedule(list(v.events, 12).map((e) => readEvent(e, who, minutes, player)).filter((e): e is GameEvent => !!e)),
    eventsDay: num(v.eventsDay, 0, 999, 0), told: list(v.told, 80).map((x) => text(x, 400)).filter(Boolean), alive: typeof v.alive === 'number' ? Math.round(num(v.alive, 0, 20, 0)) : null,
    notes: list(v.notes, 200).flatMap((n) => readNotes([n])), lore: v.lore === true, log: readLog(v.log),
    known: people(v.known), ideas: ideas(v.ideas), agreed: text(v.agreed, 300) || null,
    last: isObj(v.last) ? { agreed: text(v.last.agreed, 300) || null, ideas: ideas(v.last.ideas) } : { agreed: null, ideas: [] },
    efforts: list(v.efforts, 60).filter(isObj).flatMap((e): Effort[] => { const goal = oneOf(e.goal, WISHES); return goal && text(e.text, 400) ? [{ day: num(e.day, 1, 999, 1), goal, text: text(e.text, 400), times: num(e.times, 1, 99, 1) }] : []; }),
    heard: list(v.heard, 150).filter(isObj).flatMap((x): Heard[] => { const by = who(x.by); return by && text(x.text, 500) ? [{ day: num(x.day, 1, 999, 1), by, text: text(x.text, 500), about: text(x.about, 60) || null }] : []; }),
    asked: list(v.asked, 90).filter(isObj).flatMap((x): Asked[] => { const [of, victim, q] = [who(x.of), who(x.victim), oneOf(x.q, QUESTIONS)]; return of && victim && q ? [{ day: num(x.day, 1, 999, 1), of, victim, q, says: text(x.says, 400), near: Array.isArray(x.near) ? list(x.near, 40).flatMap((n) => who(n) ?? []) : null }] : []; }),
    refused: list(v.refused, 60).filter(isObj).flatMap((x): Refusal[] => { const [of, by] = [who(x.of), who(x.by)]; return of && by ? [{ day: num(x.day, 1, 999, 1), of, by, about: who(x.about) ?? null, says: text(x.says, 400), near: Array.isArray(x.near) ? list(x.near, 40).flatMap((n) => who(n) ?? []) : null }] : []; }),
    crow: readCrow(v.crow, ids), away: people(v.away), gone: Object.fromEntries(entries(v.gone, 30).flatMap(([k, x]) => (who(k) && text(x, 4000) ? [[k, text(x, 4000)]] : []))),
    camp: typeof v.camp === 'number' ? num(v.camp, 1, 999, 1) : null,
    omens: list(v.omens, 6).filter(isObj).flatMap((o) => { const what = oneOf(o.what, OMENS); return what ? [{ what, day: num(o.day, 1, 999, 1), at: num(o.at, 0, 1440, 480) }] : []; }),
  };
}
