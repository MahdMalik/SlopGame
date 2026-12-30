// The creatures' own war. Bases send out guards, patrols and raids, and take each other's homes.
// Everything here is only numbers on the map. The scene turns whoever is near the player into real fighters.
import { FACTIONS, FACTION_IDS, POWER } from './factions.ts';
import type { FactionId } from './factions.ts';
import { clamp, dist } from './geometry.ts';
import type { Vec } from './geometry.ts';
import type { Camp } from '../world/bases.ts';
import type { Overworld } from '../world/overworld.ts';

export const FULL = 14; // how many a base holds, not counting its leader
const PACE = 165; // pixels per second on the march
export const QUIET_DAYS = 2; // until then nobody sets foot in the grasslands on purpose
const STRAY = 0.08; // how often a patrol looks around there afterwards
const GUARDS = 3;
const REGROW = 4; // new ones each morning, as long as there is a leader
const MAX_RAIDS = 4;
const NEAR = 0.6; // how often a raid goes past the player if one can
const SKIRMISH = 420; // bands this close to each other fight
const MAX_BANDS = 60;
const MAX_NEWS = 30;

export interface Hold { id: string; owner: FactionId | null; men: number; chief: boolean }
export type Job = 'guard' | 'patrol' | 'raid' | 'hunt' | 'home';
export interface Band {
  id: number; faction: FactionId; home: string; men: number; x: number; y: number;
  job: Job;
  target: string | null; // the base it is after, or going back to
  to: Vec;
  wait: number; // seconds it stays where it is
  legs: number; // places a patrol still visits
}
export interface News { day: number; at: number; text: string }
export interface WarState { holds: Hold[]; bands: Band[]; n: number; wait: number; news: News[]; out: FactionId[] }

export function freshWar(over: Overworld): WarState {
  return { holds: over.camps.map((c) => ({ id: c.id, owner: c.faction, men: 11, chief: true })), bands: [], n: 1, wait: 40, news: [], out: [] };
}

/** Reads the war out of a save. Anything that doesn't fit this map is dropped. */
export function readWar(v: unknown, over: Overworld): WarState {
  const fresh = freshWar(over);
  if (!v || typeof v !== 'object') return fresh;
  const o = v as Record<string, unknown>;
  const list = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter((y) => y && typeof y === 'object') : []);
  const num = (x: unknown, lo: number, hi: number, or: number) => (typeof x === 'number' && Number.isFinite(x) ? clamp(x, lo, hi) : or);
  const side = (x: unknown) => FACTION_IDS.find((f) => f === x) ?? null;
  const camp = (x: unknown) => over.camps.find((c) => c.id === x)?.id ?? null;
  const seen = list(o.holds);
  return {
    holds: fresh.holds.map((h) => {
      const s = seen.find((x) => x.id === h.id);
      return s ? { id: h.id, owner: side(s.owner), men: Math.round(num(s.men, 0, FULL, 0)), chief: s.chief === true } : h;
    }),
    bands: list(o.bands).slice(0, MAX_BANDS).flatMap((b): Band[] => {
      const [faction, home] = [side(b.faction), camp(b.home)];
      const job = (['guard', 'patrol', 'raid', 'hunt', 'home'] as const).find((j) => j === b.job);
      const to = (b.to ?? {}) as Record<string, unknown>;
      if (!faction || !home || !job) return [];
      return [{ id: num(b.id, 1, 1e9, 1), faction, home, job, men: Math.round(num(b.men, 1, FULL, 1)), x: num(b.x, -1e6, 1e6, 0), y: num(b.y, -1e6, 1e6, 0),
        target: camp(b.target), to: { x: num(to.x, -1e6, 1e6, 0), y: num(to.y, -1e6, 1e6, 0) }, wait: num(b.wait, 0, 600, 0), legs: num(b.legs, 0, 9, 0) }];
    }),
    n: num(o.n, 1, 1e9, 1), wait: num(o.wait, 0, 600, 30),
    news: list(o.news).slice(-MAX_NEWS).filter((x) => typeof x.text === 'string').map((x) => ({ day: num(x.day, 1, 999, 1), at: num(x.at, 0, 1440, 480), text: String(x.text).slice(0, 200) })),
    out: FACTION_IDS.filter((f) => Array.isArray(o.out) && o.out.includes(f)),
  };
}

export interface Route { done: boolean; path: Vec[]; run(n: number): number }
export interface Ground {
  route(from: Vec, to: Vec): Route;
  /** Which side of the wall of light a spot is on. Null means nobody can be there anymore. */
  side(p: Vec): string | null;
  now(): { day: number; minutes: number };
  /** The scene is showing these as real fighters, so they are none of our business. */
  real(id: number): boolean;
  /** The base the player is in. Fights there are real too. */
  inside(): string | null;
  /** Where the player is, if they are outside. Some raids come past there, so that there is something to see. */
  eye?(): Vec | null;
  tell(text: string, at: Vec): void;
  rng(): number;
}

export class War {
  state: WarState;
  private over: Overworld;
  private g: Ground;
  private routes = new Map<number, { r: Route; leg: number }>();

  constructor(over: Overworld, state: WarState, ground: Ground) {
    this.over = over;
    this.state = state;
    this.g = ground;
  }

  camp(id: string): Camp { return this.over.camps.find((c) => c.id === id)!; }
  hold(id: string): Hold { return this.state.holds.find((h) => h.id === id)!; }
  band(id: number): Band | undefined { return this.state.bands.find((b) => b.id === id); }
  kindOf(f: FactionId, k: number) { return FACTIONS[f].kinds[k % FACTIONS[f].kinds.length]; }

  /** Where a band is heading right now: the next bend on its way. Null when it is staying put. */
  heading(b: Band): Vec | null {
    const r = this.routes.get(b.id);
    if (!r?.r.done || b.wait > 0) return null;
    while (r.leg < r.r.path.length - 1 && dist(b, r.r.path[r.leg]) < 90) r.leg++;
    return r.r.path[r.leg] ?? null;
  }

  private might(f: FactionId) {
    const { kinds } = FACTIONS[f];
    return kinds.reduce((n, k) => n + (POWER[k] ?? 1), 0) / kinds.length;
  }

  private report(text: string, at: Vec, loud = true) {
    const { day, minutes } = this.g.now();
    this.state.news.push({ day, at: Math.round(minutes), text });
    this.state.news = this.state.news.slice(-MAX_NEWS);
    if (loud) this.g.tell(text, at);
  }

  /** The base can still be reached, and isn't swallowed by dead ground. */
  private open(c: Camp) { return this.g.side(c) !== null; }

  private muster(h: Hold, men: number, job: Job, to: Vec, target: string | null, legs = 0): Band | null {
    if (men < 1 || this.state.bands.length >= MAX_BANDS || !h.owner) return null;
    const c = this.camp(h.id);
    h.men -= men;
    const b: Band = { id: this.state.n++, faction: h.owner, home: h.id, men, x: c.x, y: c.y, job, target, to: { x: to.x, y: to.y }, wait: 0, legs };
    this.state.bands.push(b);
    return b;
  }

  private send(b: Band, job: Job, to: Vec, target: string | null) {
    Object.assign(b, { job, target, to: { x: to.x, y: to.y }, wait: 0 });
    this.routes.delete(b.id);
  }

  /** Everybody nearby hears something worth looking at. */
  rally(at: Vec, count = 2) {
    const near = this.state.holds.filter((h) => h.owner && h.men >= 5 && this.g.side(this.camp(h.id)) === this.g.side(at) && this.open(this.camp(h.id)))
      .sort((a, b) => dist(this.camp(a.id), at) - dist(this.camp(b.id), at)).slice(0, count);
    for (const h of near) this.muster(h, Math.min(5, Math.ceil(h.men / 2)), 'hunt', at, null);
    return near.length;
  }

  /** Somebody of theirs fell in a real fight. */
  lostFromBand(id: number) {
    const b = this.band(id);
    if (b && --b.men < 1) this.disband(b);
  }

  lostFromBase(id: string, chief: boolean) {
    const h = this.hold(id);
    if (chief) h.chief = false;
    else h.men = Math.max(0, h.men - 1);
    if (!h.owner || h.men || h.chief) return;
    const was = h.owner;
    // Whoever is fighting for it right now has it. Otherwise it stands empty.
    const raid = this.state.bands.find((b) => b.job === 'raid' && b.target === id && b.faction !== was && dist(b, this.camp(id)) < 200);
    if (raid) this.capture(raid, h);
    else {
      h.owner = null;
      this.report(`Nobody is left in ${this.camp(id).name.replace(/^The /, 'the ')}. It stands empty.`, this.camp(id));
      this.fall(was);
    }
  }

  private disband(b: Band) {
    this.state.bands = this.state.bands.filter((x) => x !== b);
    this.routes.delete(b.id);
    this.fall(b.faction);
  }

  private capture(b: Band, h: Hold) {
    const was = h.owner;
    Object.assign(h, { owner: b.faction, men: Math.min(FULL, b.men), chief: true });
    this.state.bands = this.state.bands.filter((x) => x !== b);
    this.routes.delete(b.id);
    this.report(was ? `${FACTIONS[b.faction].name} took ${this.camp(h.id).name.replace(/^The /, 'the ')} from the ${FACTIONS[was].short}.` : `${FACTIONS[b.faction].name} moved into ${this.camp(h.id).name.replace(/^The /, 'the ')}.`, this.camp(h.id));
    if (was) this.fall(was);
  }

  /** A side without a base or anybody left is out of the war. */
  private fall(f: FactionId) {
    const { state } = this;
    if (state.out.includes(f) || state.holds.some((h) => h.owner === f) || state.bands.some((b) => b.faction === f)) return;
    state.out.push(f);
    this.report(`${FACTIONS[f].name} have lost everything. They are out of the fight.`, this.over.middle);
    const left = [...new Set(state.holds.flatMap((h) => h.owner ?? []))];
    if (left.length === 1) this.report(`${FACTIONS[left[0]].name} have won the war of the creatures.`, this.over.middle);
  }

  /** A new day: whoever still has a leader grows back. */
  dawn() {
    for (const h of this.state.holds) if (h.owner && h.chief) h.men = Math.min(FULL, h.men + REGROW);
    // A base without a leader finds a new one if enough of them are left.
    for (const h of this.state.holds) if (h.owner && !h.chief && h.men >= 5) Object.assign(h, { chief: true, men: h.men - 1 });
  }

  tick(dt: number) {
    const { state, g } = this;
    let budget = 260;
    for (const b of [...state.bands]) {
      if (g.side(b) === null && !g.real(b.id)) {
        this.disband(b); // the dead ground got them
        continue;
      }
      if (b.job !== 'guard' && budget > 0) {
        let r = this.routes.get(b.id);
        if (!r) this.routes.set(b.id, r = { r: g.route(b, b.to), leg: 0 });
        if (!r.r.done) budget -= r.r.run(budget);
      }
      if (b.wait > 0) b.wait -= dt;
      if (b.job === 'guard') continue;
      if (!g.real(b.id)) this.walk(b, dt);
      if (this.there(b)) this.arrive(b, dt);
    }
    this.skirmish(dt);
    this.post();
    state.wait -= dt;
    if (state.wait > 0) return;
    state.wait = 28 + g.rng() * 28;
    this.plot();
  }

  private walk(b: Band, dt: number) {
    let left = PACE * dt;
    for (let i = 0; i < 6 && left > 0; i++) {
      const to = this.heading(b);
      if (!to) return;
      const d = dist(b, to);
      const step = Math.min(left, d);
      if (d > 0.5) {
        b.x += ((to.x - b.x) / d) * step;
        b.y += ((to.y - b.y) / d) * step;
      }
      left -= Math.max(step, 1);
    }
  }

  private there(b: Band) {
    const r = this.routes.get(b.id);
    if (!r?.r.done) return false;
    const end = r.r.path[r.r.path.length - 1];
    return !end || dist(b, end) < 110;
  }

  private arrive(b: Band, dt: number) {
    const { g } = this;
    if (b.job === 'home') {
      const h = b.target ? this.hold(b.target) : null;
      if (h?.owner !== b.faction) this.astray(b);
      else if (!g.real(b.id)) {
        h.men = Math.min(FULL, h.men + b.men);
        this.state.bands = this.state.bands.filter((x) => x !== b);
        this.routes.delete(b.id);
      }
    } else if (b.job === 'raid') this.assault(b, dt);
    else if (b.wait > 0) return;
    else if (b.legs > 0) {
      b.legs--;
      const to = this.beat(b);
      this.send(b, b.job, to, null);
      b.wait = 6 + g.rng() * 10;
    } else this.astray(b);
  }

  /** Somewhere to look around. Knights go anywhere, everybody else stays around home. */
  private beat(b: Band): Vec {
    const c = this.camp(b.home);
    const { hexes } = this.over.hexes;
    const late = this.g.now().day > QUIET_DAYS;
    if (late && this.g.rng() < STRAY) {
      const grass = hexes.filter((h) => h.biome === 'grass' && g_ok(this.g.side(this.over.arrive[h.index]), this.g.side(b)))[0];
      if (grass) return this.over.arrive[grass.index];
    }
    if (b.faction === 'knights') {
      const open = hexes.filter((h) => h.biome !== 'white' && h.biome !== 'grass' && g_ok(this.g.side(this.over.arrive[h.index]), this.g.side(b)));
      const h = open[Math.floor(this.g.rng() * open.length)];
      if (h) return this.over.arrive[h.index];
    }
    for (let i = 0; i < 12; i++) {
      const a = this.g.rng() * Math.PI * 2;
      const p = { x: c.x + Math.cos(a) * 1300, y: c.y + Math.sin(a) * 1300 };
      if (this.over.hexes.at(p.x, p.y)?.index === c.hex) return p;
    }
    return { x: c.x, y: c.y };
  }

  /** Goes home, or wherever home is now. Without one, they try to take one. */
  private astray(b: Band) {
    const side = this.g.side(b);
    const mine = this.state.holds.filter((h) => this.g.side(this.camp(h.id)) === side && this.open(this.camp(h.id)));
    const near = (list: Hold[]) => list.sort((x, y) => dist(this.camp(x.id), b) - dist(this.camp(y.id), b))[0];
    const home = this.hold(b.home).owner === b.faction && mine.includes(this.hold(b.home)) ? this.hold(b.home) : near(mine.filter((h) => h.owner === b.faction));
    if (home) {
      b.home = home.id;
      this.send(b, 'home', this.camp(home.id), home.id);
      return;
    }
    const prey = near(mine.filter((h) => h.owner !== b.faction));
    if (prey) this.send(b, 'raid', this.camp(prey.id), prey.id);
    else this.disband(b);
  }

  private assault(b: Band, dt: number) {
    const h = this.hold(b.target!);
    const c = this.camp(h.id);
    if (h.owner === b.faction) {
      this.send(b, 'home', c, h.id);
      return;
    }
    if (this.g.real(b.id)) return;
    if (this.state.bands.some((o) => o.job === 'guard' && o.home === h.id && o.faction !== b.faction)) return; // still busy at the door
    if (this.g.inside() === h.id) return; // the scene lets them in, and they fight for real
    if (!h.owner || (h.men < 1 && !h.chief)) {
      this.capture(b, h);
      return;
    }
    const them = this.might(h.owner);
    const us = this.might(b.faction);
    const inside = (h.men + (h.chief ? 3 : 0)) * them * 1.15; // they know their way around
    if (this.g.rng() < (inside / us) * 0.045 * dt) b.men--;
    if (this.g.rng() < ((b.men * us) / them) * 0.05 * dt) {
      if (h.men > 0) h.men--;
      else h.chief = false;
    }
    if (b.men < 1) {
      this.report(`The ${FACTIONS[h.owner].short} held ${c.name.replace(/^The /, 'the ')} against the ${FACTIONS[b.faction].short}.`, c, false);
      this.disband(b);
    } else if (b.men <= 2 && h.men > 5) this.astray(b); // they give up
  }

  /** Bands that run into each other out of sight. */
  private skirmish(dt: number) {
    const { bands } = this.state;
    for (const a of bands) {
      for (const b of bands) {
        if (a.id >= b.id || a.faction === b.faction || a.men < 1 || b.men < 1 || dist(a, b) > SKIRMISH || this.g.real(a.id) || this.g.real(b.id)) continue;
        const [x, y] = [this.might(a.faction), this.might(b.faction)];
        if (this.g.rng() < ((b.men * y) / x) * 0.07 * dt) a.men--;
        if (this.g.rng() < ((a.men * x) / y) * 0.07 * dt) b.men--;
      }
    }
    for (const b of bands.filter((x) => x.men < 1)) this.disband(b);
  }

  /** Every base keeps a few at the door, and a patrol on its ground. */
  private post() {
    for (const h of this.state.holds) {
      if (!h.owner || !this.open(this.camp(h.id))) continue;
      const mine = this.state.bands.filter((b) => b.home === h.id && b.faction === h.owner);
      const guard = mine.find((b) => b.job === 'guard');
      if (!guard && h.men > GUARDS + 2) this.muster(h, GUARDS, 'guard', this.camp(h.id), h.id);
      if (!mine.some((b) => b.job === 'patrol' || b.job === 'home') && h.men >= 7) {
        const b = this.muster(h, 2, 'patrol', this.camp(h.id), null, 3);
        if (b) b.to = this.beat(b);
      }
    }
  }

  /** The raid that would come closest to a spot, if any would pass it at all. */
  private passing(ready: Hold[], at: Vec): { from: Hold; prey: Hold } | null {
    let best: { from: Hold; prey: Hold } | null = null;
    let low = 2200;
    for (const from of ready) {
      const a = this.camp(from.id);
      for (const prey of this.state.holds) {
        const b = this.camp(prey.id);
        if (prey === from || prey.owner === from.owner || this.g.side(b) !== this.g.side(a) || this.g.side(a) !== this.g.side(at) || !this.open(b)) continue;
        const len = dist(a, b) || 1;
        const t = Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / (len * len)));
        const d = dist(at, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        // They need time to get there, and the player won't wait forever.
        if (len * t > 9000 || d + len * t * 0.05 > low) continue;
        low = d + len * t * 0.05;
        best = { from, prey };
      }
    }
    return best;
  }

  /** Picks somebody strong enough to attack somebody else. */
  private plot() {
    const { state, g } = this;
    if (state.bands.filter((b) => b.job === 'raid').length >= MAX_RAIDS) return;
    const ready = state.holds.filter((h) => h.owner && h.chief && h.men >= 6 && this.open(this.camp(h.id)));
    const eye = g.rng() < NEAR ? g.eye?.() ?? null : null;
    const near = eye && this.passing(ready, eye);
    const from = near ? near.from : ready[Math.floor(g.rng() * ready.length)];
    if (!from) return;
    const c = this.camp(from.id);
    const side = g.side(c);
    const prey = near ? near.prey : state.holds.filter((h) => h.owner !== from.owner && g.side(this.camp(h.id)) === side && this.open(this.camp(h.id)))
      .map((h) => ({ h, s: dist(this.camp(h.id), c) + h.men * 260 + g.rng() * 2500 })).sort((x, y) => x.s - y.s)[0]?.h;
    if (!prey) return;
    this.muster(from, Math.ceil(from.men * 0.72), 'raid', this.camp(prey.id), prey.id);
    this.report(`${FACTIONS[from.owner!].name} are marching on ${this.camp(prey.id).name.replace(/^The /, 'the ')}.`, c, false);
  }
}

const g_ok = (a: string | null, b: string | null) => a !== null && a === b;

/** One line about who holds what, for people who keep an eye on it. */
export function standings(over: Overworld, s: WarState): { faction: FactionId; bases: string[]; out: boolean }[] {
  const here = [...new Set(over.camps.map((c) => c.faction))];
  return here.map((faction) => ({ faction, bases: s.holds.filter((h) => h.owner === faction).map((h) => over.camps.find((c) => c.id === h.id)!.name), out: s.out.includes(faction) }));
}
