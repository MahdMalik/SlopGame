// What a contestant knows, feels and plans. Everything here is plain data, so it can go in a save.
// The checks at the bottom rebuild it field by field. Save files and replies pasted in from Claude both go through them.
import { ALL_WEAPONS } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import type { Slot } from '../sim/world.ts';
import { clamp } from '../sim/geometry.ts';
import type { Vec } from '../sim/geometry.ts';

/** Allies stick together, friendlies help, neutrals ignore each other, and hostiles attack on sight. */
export const RELATIONS = ['ally', 'friendly', 'neutral', 'hostile'] as const;
export type Relation = (typeof RELATIONS)[number];

export const BARS = ['attachment', 'trust', 'guilt', 'aggression'] as const;
export type Bar = (typeof BARS)[number];
/** How one contestant sees another. The bars run from 0 to 100, and nobody else can see them. */
export type Bond = { relation: Relation } & Record<Bar, number>;
export const stranger = (): Bond => ({ relation: 'neutral', attachment: 0, trust: 45, guilt: 0, aggression: 10 });

export const GOALS = ['investigate', 'hunt', 'gather', 'explore', 'approach', 'progress', 'bunker'] as const;
export const WHYS = ['justice', 'game', 'grudge'] as const;
export const TOPICS = ['murder', 'item', 'ally', 'pester', 'key'] as const;
export const SUPPLIES = ['weapon', 'food', 'water', 'lowest'] as const;
export const OUTCOMES = ['accept', 'refuse', 'accept_fight', 'refuse_fight'] as const;
export const ACTS = ['ally', 'give_food', 'search', 'fight', 'leave', 'stand_down', 'side', 'give_key'] as const;
export type Act = (typeof ACTS)[number];

export interface Choice {
  say: string;
  to: string | null; // the next node, or null to end the talk
  effect: Partial<Record<Bar, number>>;
  act: Act | null;
  found: string | null; // where a search leads if you carry a murder weapon, or where asking for something leads if they refuse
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
  until: number | null; // minutes on the clock
  count: number | null;
}

export const LINES = {
  threat: 'Prepare to die!', join_yes: 'Alright. Lead the way.', join_no: 'No. I work alone.', lead_yes: 'Fine. Keep up.', lead_no: 'I don\'t want you behind me.',
  goodbye: 'So that\'s it, then. Watch your back.', out: 'You killed them. I\'m out.', body: 'Is that\u2026 a body?', ignore: 'Not my problem.',
  creature: 'What IS that thing?!', busy: 'A bit busy right now!',
} as const;
export type LineId = keyof typeof LINES;

export interface Note { day: number; at: number; text: string; weight: number }
export interface Sighting extends Vec { t: number } // t counts minutes since day 0

export interface Mind {
  id: string;
  x: number; y: number;
  inside: string | null; // the zone they are bunkered down in
  hp: number;
  food: number; water: number; mind: number;
  foods: number;
  slots: Slot[];
  /** How likely they are to look into a body they come across. */
  curiosity: number;
  asked: boolean; // Claude has decided the curiosity
  bonds: Record<string, Bond>; // everyone they think is alive
  dead: string[]; // everyone they know is dead
  cases: { victim: string; weapon: WeaponId }[]; // murder weapons they know about
  seen: Record<string, Sighting>;
  noticed: string[]; // clues that already counted
  stains: string[]; // whose blood is on them
  plan: Step[];
  step: number;
  talk: Talk;
  lines: Record<LineId, string>;
  musings: string[]; // what Claude has them mutter today
  met: string[]; // the kinds of creature they have seen
  shaken: string | null; // the first one, until they have talked about it
  today: Note[];
  past: Note[];
  withPlayer: 'follows' | 'leads' | null;
  party: string | null; // the contestant they follow
  planned: number; // the last day Claude planned for them
  holder: string | null; // who they think has the key to the tower
}

export interface Body extends Vec {
  id: string;
  by: string | null;
  weapon: WeaponId | null; // null when no person did it
  zone: string;
  day: number; at: number;
  found: string[];
  examined: string[];
}

export interface SocietyState {
  minds: Mind[];
  bodies: Body[];
  stains: string[]; // blood on the player
  cases: { victim: string; weapon: WeaponId }[]; // murders the player committed
  key: string | null; // who carries the tower key, when it isn't you. It stays on them when they die, until somebody searches the body
  tower: boolean; // somebody unlocked it
  ask: boolean; // offer the prompt every morning
}

/** Moves a bar and lets the relationship follow it. */
export function nudge(b: Bond, change: Partial<Record<Bar, number>>) {
  for (const k of BARS) b[k] = clamp(b[k] + (change[k] ?? 0), 0, 100);
  if ((b.aggression >= 85 && b.attachment < 60) || (b.guilt >= 85 && b.attachment < 70)) b.relation = 'hostile';
  else if (b.relation === 'hostile') {
    if (b.guilt < 45 && b.aggression < 45 && b.trust > 50) b.relation = 'neutral';
  } else if (b.relation === 'neutral') {
    if (b.trust >= 65 && b.attachment >= 25) b.relation = 'friendly';
  } else if (b.trust < 25) b.relation = 'neutral';
}

/** Whether they would go somewhere with this person right now. */
export function willing(b: Bond | undefined) {
  if (!b || b.relation === 'hostile') return false;
  const bonus = { ally: 30, friendly: 10, neutral: 0 }[b.relation];
  return b.trust * 0.6 + b.attachment * 0.5 - b.guilt * 0.5 - b.aggression * 0.3 + bonus >= 35;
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
export function readTalk(v: unknown, complain: Complain = () => {}, limit = 60): Talk | null {
  const nodes = entries(v, 40).filter((e): e is [string, Raw] => isObj(e[1]) && !!text(e[1].says, SPEECH));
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
        const effect: Choice['effect'] = {};
        for (const b of BARS) if (isObj(o.effect) && typeof o.effect[b] === 'number') effect[b] = num(o.effect[b], -limit, limit, 0);
        return { say: text(o.say, 200), to: goto(o.to), effect, act: oneOf(o.act, ACTS), found: goto(o.found ?? o.refused) };
      }),
    };
  }
  return { ...talk };
}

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
    until: clock(v.until), count: typeof v.count === 'number' ? Math.round(num(v.count, 1, 20, 1)) : null,
  };
  if (!s.who && (goal === 'investigate' || goal === 'hunt' || goal === 'approach')) {
    complain(`"${goal}" doesn't say who`);
    return null;
  }
  return s;
}

export function readBond(v: unknown): Bond | null {
  // Claude writes these as short lists, saves as objects.
  const [relation, ...bars] = Array.isArray(v) ? v : isObj(v) ? [v.relation, ...BARS.map((b) => v[b])] : [];
  const r = oneOf(relation, RELATIONS);
  if (!r) return null;
  const base = stranger();
  const [attachment, trust, guilt, aggression] = BARS.map((b, i) => num(bars[i], 0, 100, base[b]));
  return { relation: r, attachment, trust, guilt, aggression };
}

export function readLines(v: unknown, before: Record<LineId, string> = LINES): Record<LineId, string> {
  const raw = isObj(v) ? v : {};
  return Object.fromEntries((Object.keys(LINES) as LineId[]).map((k) => [k, text(raw[k], 160) || before[k]])) as Record<LineId, string>;
}

export const readMusings = (v: unknown) => list(v, 8).map((x) => text(x, 160)).filter(Boolean);

const readSlots = (v: unknown): Slot[] => {
  const all = list(v, 2).filter(isObj).map((s) => ({ id: oneOf(s.id, [...ALL_WEAPONS, 'fists'] as const), ammo: num(s.ammo, 0, 999, 0) }));
  const good = all.filter((s): s is Slot => !!s.id);
  return good.length === all.length && good.length ? good : [{ id: 'fists', ammo: 0 }];
};
const notes = (v: unknown): Note[] => list(v, 60).filter(isObj).map((n) => ({ day: num(n.day, 1, 999, 1), at: num(n.at, 0, 1440, 480), text: text(n.text, 300), weight: num(n.weight, 0, 9, 1) })).filter((n) => n.text);
const position = (v: unknown) => num(v, -1e6, 1e6, 0);
const casesOf = (v: unknown, who: Who) => list(v, 60).filter(isObj).flatMap((c) => {
  const victim = who(c.victim);
  const weapon = oneOf(c.weapon, [...ALL_WEAPONS, 'fists'] as const);
  return victim && weapon ? [{ victim, weapon }] : [];
});

/** Reads the contestants out of a save. Anything odd falls back to something harmless. Null when there is nothing to use. */
export function readSociety(v: unknown, ids: string[]): SocietyState | null {
  if (!isObj(v) || !Array.isArray(v.minds)) return null;
  const who: Who = (x) => (typeof x === 'string' && ids.includes(x) ? x : null);
  const people = (x: unknown) => [...new Set(list(x, 60).map(who).filter((i): i is string => !!i))];
  const minutes = (x: unknown) => (typeof x === 'number' ? num(x, 0, 1440, 1440) : null);
  const minds = list(v.minds, 20).filter(isObj).flatMap((m): Mind[] => {
    const id = who(m.id);
    if (!id) return [];
    const plan = list(m.plan, 12).map((s) => readStep(s, who, minutes)).filter((s): s is Step => !!s);
    return [{
      id, x: position(m.x), y: position(m.y), inside: text(m.inside, 60) || null, hp: num(m.hp, 1, 100, 100),
      food: num(m.food, 0, 100, 100), water: num(m.water, 0, 100, 100), mind: num(m.mind, 0, 100, 100), foods: Math.round(num(m.foods, 0, 99, 0)), slots: readSlots(m.slots),
      curiosity: num(m.curiosity, 0, 100, 50), asked: m.asked === true,
      bonds: Object.fromEntries(entries(m.bonds, 30).flatMap(([k, b]) => { const bond = readBond(b); return who(k) && k !== id && bond ? [[k, bond]] : []; })),
      dead: people(m.dead), cases: casesOf(m.cases, who),
      seen: Object.fromEntries(entries(m.seen, 30).flatMap(([k, s]) => (who(k) && isObj(s) ? [[k, { x: position(s.x), y: position(s.y), t: num(s.t, 0, 1e7, 0) }]] : []))),
      noticed: list(m.noticed, 300).map((n) => text(n, 300)), stains: people(m.stains), plan, step: Math.round(num(m.step, 0, 99, 0)),
      talk: readTalk(m.talk) ?? { start: { says: '\u2026', options: [] } }, lines: readLines(m.lines),
      musings: readMusings(m.musings), met: list(m.met, 20).map((x) => text(x, 40)).filter(Boolean), shaken: text(m.shaken, 40) || null, today: notes(m.today), past: notes(m.past),
      withPlayer: oneOf(m.withPlayer, ['follows', 'leads'] as const), party: who(m.party), planned: num(m.planned, 0, 999, 0), holder: who(m.holder),
    }];
  });
  return {
    minds: minds.filter((m, i) => minds.findIndex((o) => o.id === m.id) === i),
    bodies: list(v.bodies, 20).filter(isObj).flatMap((b) => {
      const id = who(b.id);
      return id ? [{ id, by: who(b.by), weapon: oneOf(b.weapon, [...ALL_WEAPONS, 'fists'] as const), x: position(b.x), y: position(b.y), zone: text(b.zone, 60) || 'over', day: num(b.day, 1, 999, 1), at: num(b.at, 0, 1440, 480), found: people(b.found), examined: people(b.examined) }] : [];
    }),
    stains: people(v.stains), cases: casesOf(v.cases, who), key: who(v.key), tower: v.tower === true, ask: v.ask !== false,
  };
}
