// The numbers behind a character: what Claude decides once and keeps with them for later games, and what they make of each other at first.
// Everything here is null until Claude has decided it. Nothing is ever made up in its place.
import { clamp } from '../sim/geometry.ts';
import { BREAKS, IQ, TAKES, isObj, lowest, readGoals } from './mind.ts';
import type { Break, Mind, Take } from './mind.ts';
import type { Goals } from './party.ts';

/** What somebody thinks of another person when a game begins, from 0 to 100. Attachment starts at -100, which is hatred. */
export const VIEWS = ['trust', 'attachment', 'sharp', 'skill', 'good', 'violent', 'align'] as const;
export type ViewKey = (typeof VIEWS)[number];
export type Thought = Record<ViewKey, number>;

export interface Stats {
  iq: number | null; curiosity: number | null; independence: number | null; moral: number | null; tolerance: number | null;
  mixes: number | null; nerve: number | null; patience: number | null; cope: number | null; unfazed: boolean | null; breaks: Break | null; seat: Take | null;
  goals: Goals | null; aim: string | null;
  thinks: Record<string, Thought>; // by the id of the other character
}
export type StatKey = Exclude<keyof Stats, 'thinks'>;

/**
 * Goes up whenever a stat is added or starts to mean something else. Characters who were written before that get only
 * what they lack, and keep the rest. To have a stat decided again for everybody, give it the new number in SINCE.
 */
export const VERSION = 3;
/** Since which version each stat has meant what it means now. */
export const SINCE: Record<StatKey | 'thinks', number> = {
  iq: 1, curiosity: 1, independence: 1, moral: 1, unfazed: 1, breaks: 1, seat: 1, tolerance: 1,
  mixes: 2, nerve: 2, patience: 2, goals: 2, aim: 2, thinks: 2, cope: 3,
};
const STAT_KEYS = (Object.keys(SINCE) as (StatKey | 'thinks')[]).filter((k): k is StatKey => k !== 'thinks');

/** Older games stored less. What they don't have counts as not decided yet. */
export function upgraded<T extends Stats & { version: number }>(w: T): T {
  const blank = Object.fromEntries(STAT_KEYS.map((k) => [k, null]));
  return { ...blank, ...w, thinks: w.thinks ?? {}, version: w.version ?? 1 };
}

export interface Gaps { stats: StatKey[]; thinks: string[] }
/** What a character still needs from Claude before a game with these people. */
export function gaps(w: Stats & { version: number }, others: string[]): Gaps {
  const old = (k: StatKey | 'thinks') => w.version < SINCE[k];
  const pointless = (k: StatKey) => k === 'aim' && w.goals?.own === 'none' && !old('goals'); // nothing to describe
  return { stats: STAT_KEYS.filter((k) => (w[k] === null || old(k)) && !pointless(k)), thinks: others.filter((id) => old('thinks') || !w.thinks[id]) };
}
export const lacking = (g: Gaps) => g.stats.length + g.thinks.length > 0;

/** Adds what was missing. Whatever was there already stays, also when somebody has changed it by hand. */
export function filled<T extends Stats & { version: number }>(w: T, got: Stats, others: string[]): T {
  const need = gaps(w, others);
  const out = structuredClone(w);
  for (const k of need.stats) if (got[k] !== null) Object.assign(out, { [k]: got[k] });
  for (const id of need.thinks) if (got.thinks[id]) out.thinks[id] = { ...got.thinks[id] };
  // Something that is still old has to stay marked as old.
  const left = [...need.stats.filter((k) => got[k] === null && w[k] !== null), ...(need.thinks.some((id) => w.thinks[id] && !got.thinks[id]) ? ['thinks' as const] : [])];
  if (!left.some((k) => w.version < SINCE[k])) {
    out.version = VERSION;
    // Old opinions about people who aren't here now would look new. They are asked for again when those people are.
    if (w.version < SINCE.thinks) for (const id of Object.keys(out.thinks)) if (!others.includes(id)) delete out.thinks[id];
  }
  return out;
}

const share = (v: unknown, lo = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, lo, 100)) : null);
const readIq = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, IQ[0], IQ[1])) : null);

/** Claude writes these as short lists, files as objects. Null unless every number is there. */
function readThought(v: unknown): Thought | null {
  const all = VIEWS.map((k, i) => share(Array.isArray(v) ? v[i] : isObj(v) ? v[k] : null, lowest(k)));
  return all.every((n) => n !== null) ? Object.fromEntries(VIEWS.map((k, i) => [k, all[i]])) as Thought : null;
}

/** `who` turns whatever stands for a person into their id. */
export function readStats(v: Record<string, unknown>, who: (v: string) => string | null): Stats {
  const thinks = isObj(v.thinks) ? Object.entries(v.thinks).slice(0, 300) : [];
  const goals = readGoals(v.goals);
  return {
    iq: readIq(v.iq), curiosity: share(v.curiosity), independence: share(v.independence), moral: share(v.moral ?? v.morality), tolerance: share(v.tolerance),
    mixes: share(v.mixes), nerve: share(v.nerve), patience: share(v.patience), cope: share(v.cope), unfazed: typeof v.unfazed === 'boolean' ? v.unfazed : null,
    breaks: BREAKS.find((b) => b === v.breaks) ?? null, seat: TAKES.find((t) => t === v.seat) ?? null,
    goals, aim: typeof v.aim === 'string' ? v.aim.trim().slice(0, 400) : goals?.own === 'none' ? '' : null,
    thinks: Object.fromEntries(thinks.flatMap(([k, t]) => { const [id, x] = [who(k), readThought(t)]; return id && x ? [[id, x]] : []; })),
  };
}

/** The first opinions become what they start the game with. Later on only what they have no opinion about yet is filled in. */
export function takeThoughts(m: Mind, thinks: Record<string, Thought>, fresh: boolean) {
  for (const [id, t] of Object.entries(thinks)) {
    const b = m.bonds[id];
    if (!b || (!fresh && m.views[id]?.met)) continue;
    m.views[id] = { sharp: t.sharp, skill: t.skill, good: t.good, violent: t.violent, align: t.align, met: true };
    if (fresh) Object.assign(b, { trust: t.trust, attachment: t.attachment, relation: t.trust >= 65 && t.attachment >= 25 ? 'friendly' : 'neutral' });
  }
}
