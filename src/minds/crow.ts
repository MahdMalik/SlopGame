// The Crow Mauler: he takes people on the day after nobody died, finds campfires, and leaves a machine behind that only lets one of two people live.
import type { Vec } from '../sim/geometry.ts';
import { clamp, dist } from '../sim/geometry.ts';
import { Rng } from '../world/rng.ts';
import type { Fate } from './care.ts';
import type { Mind } from './mind.ts';
import { step } from './instinct.ts';
import { nudge } from './mind.ts';
import { liking } from './party.ts';
import type { Society } from './society.ts';

/** Somebody who isn't free to go anywhere, and whom they belonged to before. */
export interface Captive { who: string; head: string | null; mates: string[] }
export interface Taken extends Captive, Vec { day: number; guarded: boolean; hits: number; marks: Vec[] }
export interface Trap { day: number; at: number; held: [Captive, Captive] }
export interface Crow {
  dead: boolean;
  met: string[]; // who has seen him, and would know his work
  taken: Taken | null;
  trap: Trap | null;
  done: { day: number; who: string; mates: string[]; saved: boolean }[]; // how it ended, newest last
}
export const freshCrow = (): Crow => ({ dead: false, met: [], taken: null, trap: null, done: [] });
export const CROW_HITS = 5;
export const TRAP_DAY = 5;
export const TRAP_TIME = 15; // seconds to pick a lever
const TRAP_CHANCE = 0.3;
const RAID_CHANCE = 0.1; // that he finds your fire
const RAID_KILLS = 0.25;
const NEAR = 300; // how close somebody has to come to see what is going on

export function readCrow(v: unknown, ids: string[]): Crow {
  const out = freshCrow();
  if (!v || typeof v !== 'object') return out;
  const o = v as Partial<Crow>;
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  const at = (x: unknown): x is Vec => !!x && num((x as Vec).x) && num((x as Vec).y);
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => ids.includes(y)) : []);
  const captive = (x: unknown): Captive | null => {
    const c = x as Partial<Captive> | null;
    return c && ids.includes(c.who!) ? { who: c.who!, head: ids.includes(c.head!) ? c.head! : null, mates: list(c.mates) } : null;
  };
  out.dead = o.dead === true;
  out.met = list(o.met);
  const t = captive(o.taken);
  if (t && at(o.taken) && num(o.taken.day)) {
    out.taken = { ...t, x: o.taken.x, y: o.taken.y, day: o.taken.day, guarded: o.taken.guarded !== false, hits: num(o.taken.hits) ? clamp(Math.round(o.taken.hits), 1, CROW_HITS) : CROW_HITS, marks: Array.isArray(o.taken.marks) ? o.taken.marks.filter(at).slice(0, 5) : [] };
  }
  const held = Array.isArray(o.trap?.held) ? o.trap.held.map(captive) : [];
  if (held[0] && held[1] && num(o.trap!.day) && num(o.trap!.at)) out.trap = { day: o.trap!.day, at: o.trap!.at, held: [held[0], held[1]] };
  for (const d of Array.isArray(o.done) ? o.done.slice(-8) : []) if (d && num(d.day) && typeof d.who === 'string') out.done.push({ day: d.day, who: d.who, mates: list(d.mates), saved: d.saved === true });
  return out;
}

export const captives = (c: Crow) => [...(c.taken ? [c.taken] : []), ...(c.trap?.held ?? [])];

/** What he does, and what comes of it. The scene shows it. */
export class Mauler {
  private soc: Society;
  constructor(soc: Society) { this.soc = soc; }

  get state(): Crow { return this.soc.state.crow; }
  holds(id: string) { return captives(this.state).some((c) => c.who === id); }
  knows(id: string) { return this.state.met.includes(id); }
  meet(id: string) { if (!this.knows(id)) this.state.met.push(id); }

  /** Everybody who could vanish tonight: not the player, and nobody that others follow. */
  private loose(): Mind[] {
    const player = this.soc.host.player().id;
    const lead = this.soc.leader()?.id ?? player;
    return this.soc.state.minds.filter((m) => !m.mad && m.id !== lead && !m.inside?.startsWith('depths') && !this.holds(m.id) && !this.soc.state.minds.some((o) => o.party === m.id));
  }

  /** Takes somebody out of their group for now, and remembers where they belong. */
  private seize(m: Mind): Captive {
    const { soc } = this;
    const crew = soc.crew(m.id);
    const head = crew.length > 1 ? soc.headOf(m) : null;
    Object.assign(m, { withPlayer: null, party: null, inside: null });
    soc.moved(m);
    return { who: m.id, head, mates: crew.filter((id) => id !== m.id) };
  }

  private spot(rng: Rng, far: Vec[] = []): Vec {
    const { over, host } = this.soc;
    const open = over.hexes.hexes.filter((q) => q.biome !== 'white' && q.biome !== 'ocean' && (host.story().gate || !over.sealed.has(q.index))).map((q) => over.arrive[q.index])
      .filter((p) => !host.danger(p) && !host.dying(p));
    const all = open.length ? open : [host.refuge(over.start)];
    for (let i = 0; i < 40; i++) {
      const base = rng.pick(all);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(0, 700);
      const p = { x: Math.round(base.x + Math.cos(a) * d), y: Math.round(base.y + Math.sin(a) * d) };
      if (this.soc.env.standable(p.x, p.y) && !host.danger(p) && !host.dying(p) && far.every((q) => dist(p, q) > 1100)) return p;
    }
    return { ...rng.pick(all) };
  }

  /** The end of a day: whoever wasn't found in time. Call it while it is still that day. */
  dusk() {
    const { taken, trap } = this.state;
    if (taken) this.slain(taken, { x: taken.x, y: taken.y }, 'crow');
    if (trap) for (const c of trap.held) this.slain(c, this.soc.mind(c.who) ?? { x: 0, y: 0 }, 'trap');
    Object.assign(this.state, { taken: null, trap: null });
  }

  private slain(c: Captive, at: Vec, how: Fate) {
    if (!this.soc.mind(c.who)) return;
    const spot = { x: at.x, y: at.y };
    this.soc.killed(c.who, null, null, spot, 'over', true, false, how);
    this.soc.host.died(c.who, spot);
  }

  /** The night before a day. Somebody may be gone when the others sit down at the fire. */
  dawn(seed: number) {
    const { soc } = this;
    const day = soc.host.day();
    if (this.state.taken ? this.state.taken.day < day : (this.state.trap?.day ?? day) < day) this.dusk();
    if (this.state.dead || this.state.taken || day < 2) return;
    const rng = new Rng(seed, `crow:${day}`);
    if (!soc.state.log.some((e) => e.day === day - 1 && (e.kind === 'kill' || e.kind === 'death'))) {
      const m = rng.shuffle(this.loose())[0];
      if (m) {
        const at = this.spot(rng, [soc.host.player()]);
        const c = this.seize(m);
        const marks: Vec[] = [];
        while (!c.head && marks.length < 5) marks.push(this.spot(rng, marks.length < 3 ? [at, ...marks] : []));
        Object.assign(m, { ...at });
        this.state.taken = { ...c, ...at, day, guarded: true, hits: CROW_HITS, marks };
        this.meet(m.id);
        soc.note(m, 'Was dragged out of their sleep by a pale man with the head of a crow. He tied them up in the open and sat down next to them, and waited.', 9);
        soc.record('event', `The Crow Mauler took ${soc.name(m.id)} in the night.`, [m.id], at);
        this.missed(c, soc.region(at));
      }
    }
    if (day >= TRAP_DAY && !this.state.trap && rng.chance(TRAP_CHANCE)) {
      const two = rng.shuffle(this.loose()).slice(0, 2);
      if (two.length < 2) return;
      const held = two.map((m) => {
        const at = this.spot(rng, []);
        const c = this.seize(m);
        Object.assign(m, { ...at });
        this.missed(c, null);
        return c;
      }) as [Captive, Captive];
      this.state.trap = { day, at: Math.round(rng.range(600, 1080)), held };
    }
  }

  /** Those who slept next to them notice. */
  private missed(c: Captive, where: string | null) {
    const { soc } = this;
    const name = soc.name(c.who);
    for (const id of c.mates) {
      const m = soc.mind(id);
      if (!m) continue;
      const care = m.bonds[c.who]?.attachment ?? 0;
      soc.note(m, `${name} was gone in the morning. Their things were still there, and there were drag marks in the ground${where ? `, leading towards ${where}` : ''}.${this.knows(id) ? ' They have seen the crow-headed man before, and think that it was him.' : ' Nobody saw who or what did it.'}`, 8);
      soc.strain(m, 2 + Math.max(0, care) * 0.06);
      // The one who decides where a group goes sends it out to look.
      if (!m.withPlayer && soc.headOf(m) === id && care >= 10 && m.moral > 25) m.plan.unshift(step('approach', { who: c.who, until: 1320 }));
    }
  }

  /** Somebody comes along while he sits there with his victim. The player doesn't see this one. */
  passersby() {
    const { soc } = this;
    const t = this.state.taken;
    if (!t || soc.host.fighter(t.who)) return;
    const day = soc.host.day();
    for (const m of [...soc.state.minds]) {
      if (m.mad || m.inside || this.holds(m.id) || m.withPlayer === 'follows' || dist(m, t) > NEAR || !soc.once(m, `crow:${day}`)) continue;
      const first = !this.knows(m.id);
      if (t.guarded) this.meet(m.id);
      if (!this.brave(m, t.who)) {
        soc.note(m, `Came across ${soc.name(t.who)}, tied up${t.guarded ? ' next to a pale man with the head of a crow' : ' and alone'}, and walked away.`, 7);
        if (t.guarded && first) soc.strain(m, 5);
        continue;
      }
      if (!t.guarded) return this.free([m.id]);
      const crew = soc.crew(m.id).flatMap((id) => soc.mind(id) ?? []).filter((o) => o === m || dist(o, m) < 500);
      const odds = 0.1 + crew.length * 0.12 + (m.hp - 60) * 0.003 + (m.slots.some((s) => s.id !== 'fists') ? 0.15 : 0);
      if (soc.rng() < odds) return this.free(crew.map((o) => o.id));
      soc.record('fight', `${soc.name(m.id)} tried to save ${soc.name(t.who)} from the Crow Mauler and lost.`, [m.id, t.who], t);
      if (soc.rng() < 0.35) {
        this.slain({ who: m.id, head: null, mates: [] }, m, 'crow');
        continue;
      }
      m.hp = Math.max(8, m.hp - 45);
      soc.strain(m, 8);
      soc.note(m, `Tried to free ${soc.name(t.who)} from a pale man with the head of a crow, and was beaten badly. They only just got away.`, 9);
    }
  }

  /** Whether somebody risks their neck for a victim. */
  brave(m: Mind, who: string): boolean {
    const b = m.bonds[who];
    if (!b || b.relation === 'hostile') return false;
    return m.moral * 0.5 + liking(this.soc.personOf(m, who)) * 0.9 + this.soc.nerve(m) * 0.25 > 48;
  }

  /** The victim is free again. Everybody who was in their group looks at the rescuers in a new light. */
  free(by: string[]) {
    const { soc } = this;
    const t = this.state.taken;
    const m = t && soc.mind(t.who);
    this.state.taken = null;
    if (!t || !m) return;
    Object.assign(m, { x: t.x, y: t.y });
    const names = by.map((id) => soc.name(id)).join(' and ');
    for (const id of by) {
      const b = m.bonds[id];
      if (b) nudge(b, { trust: 38, attachment: 30, guilt: -25, aggression: -30 });
      const r = soc.mind(id);
      if (r?.bonds[m.id]) nudge(r.bonds[m.id], { trust: 12, attachment: 10 });
      if (r) soc.note(r, `Saved ${soc.name(m.id)}, who had been tied up in the open${t.guarded ? ' and guarded by a pale man with the head of a crow' : ''}.`, 9);
      if (r) soc.sway(r, 3);
    }
    soc.note(m, `${names} came and saved them. They will not forget that.`, 10);
    this.ended(t, true);
    this.judged(t, by, true);
    this.back(m, t);
    soc.record('bond', `${names} saved ${soc.name(m.id)} from the Crow Mauler.`, [...by, m.id], t);
    soc.host.freed?.(m.id, by);
  }

  private ended(c: Captive, saved: boolean) {
    this.state.done = [...this.state.done, { day: this.soc.host.day(), who: c.who, mates: c.mates, saved }].slice(-8);
  }
  /** Whether what this morning's talk of somebody was about is over by now: one of them was missing, and has been found or is dead. */
  settled(id: string, day: number): 'saved' | 'dead' | null {
    const d = this.state.done.filter((x) => x.day === day && x.mates.includes(id));
    return !d.length ? null : d.some((x) => x.saved) ? 'saved' : 'dead';
  }

  /** What the others in the group make of it, going by what they thought of the victim. Some would rather have been rid of them. */
  private judged(c: Captive, by: string[], lived: boolean) {
    const { soc } = this;
    for (const id of c.mates) {
      const o = soc.mind(id);
      if (!o || by.includes(id)) continue;
      const b = o.bonds[c.who];
      const like = b ? liking(soc.personOf(o, c.who)) : 0;
      const glad = like >= 0 ? 6 + Math.min(14, like * 0.4) + o.moral * 0.06 : o.moral > 45 ? 4 : Math.max(-14, like * 0.4);
      for (const r of by) if (o.bonds[r]) nudge(o.bonds[r], lived ? { trust: glad, attachment: glad * 0.8 } : { trust: -glad, attachment: -glad * 0.5, guilt: Math.max(0, glad) * 1.2 });
    }
  }

  /** Back to whoever they were with, if there is still somebody to go back to. */
  private back(m: Mind, c: Captive) {
    const { soc } = this;
    const player = soc.host.player();
    soc.moved(m);
    const head = c.head ?? null;
    if (!head || (head !== player.id && !soc.mind(head))) return;
    const now = head === player.id ? player.id : soc.headOf(soc.mind(head)!);
    if (now !== m.id && now === player.id && player.alive && m.bonds[player.id]?.relation !== 'hostile') Object.assign(m, { withPlayer: 'follows', party: null });
    else if (now !== m.id && m.bonds[now] && m.bonds[now].relation !== 'hostile') m.party = now;
    soc.forgetCrew();
  }

  // ---------- the machine ----------

  /** The one that should be played out now, and who stands in front of it. */
  trapDue(): Trap | null {
    const { trap } = this.state;
    return trap && this.soc.host.minutes() >= trap.at ? trap : null;
  }

  /** Who stands in front of the machine, and who of them has to decide. */
  cast(seed: number): { by: string; there: string[] } | null {
    const { soc } = this;
    const t = this.state.trap;
    if (!t) return null;
    const rng = new Rng(seed, `trap:${t.day}`);
    const player = soc.host.player().id;
    const mine = soc.crew(player);
    const boss = soc.leader()?.id ?? player;
    const heads = [...new Set(t.held.flatMap((c) => {
      const h = c.head && (c.head === player ? boss : soc.mind(c.head) ? soc.headOf(soc.mind(c.head)!) : null);
      return h ? [h] : [];
    }))];
    let by: string;
    if (!heads.length) {
      // Two people who were on their own: whoever else comes along.
      const others = soc.state.minds.filter((m) => !m.mad && !this.holds(m.id) && !mine.includes(m.id) && !m.inside?.startsWith('depths'));
      const other = others.length ? soc.headOf(rng.pick(others)) : player;
      by = rng.chance(0.5) ? player : other;
      return { by, there: [...new Set([...mine, ...(other === player ? [] : soc.crew(other))])] };
    }
    if (heads.length === 1) by = heads[0] === boss ? boss : rng.chance(0.5) ? heads[0] : player;
    else by = rng.pick(heads);
    return { by, there: [...new Set([...mine, ...heads.flatMap((h) => soc.crew(h))])] };
  }

  /** What a contestant does with the levers: one of the two, or nothing. */
  pick(by: string, rng: () => number): string | null {
    const { soc } = this;
    const m = soc.mind(by);
    const t = this.state.trap;
    if (!m || !t) return null;
    const worth = t.held.map((c) => ({ id: c.who, n: (m.bonds[c.who] ? liking(soc.personOf(m, c.who)) : 0) + (c.mates.includes(by) ? 20 : 0) + rng() * 20 })).sort((a, b) => b.n - a.n);
    if (worth[0].n < -15 && m.moral < 35) return null; // as far as they are concerned, both can go
    return rng() < (100 - soc.nerve(m)) * 0.0015 + (100 - m.deep) * 0.001 ? null : worth[0].id;
  }

  /** The machine has done what it does. `saved` is null when nobody touched a lever in time. */
  pulled(by: string, saved: string | null, there: string[], at: Vec) {
    const { soc } = this;
    const t = this.state.trap;
    if (!t) return;
    const dead = t.held.filter((c) => c.who !== saved);
    const lucky = t.held.find((c) => c.who === saved);
    this.state.trap = null;
    for (const c of t.held) {
      const m = soc.mind(c.who);
      if (m) Object.assign(m, { x: at.x, y: at.y, inside: null });
    }
    const gone = dead.map((c) => soc.name(c.who)).join(' and ');
    const what = saved ? `${soc.name(by)} pulled the lever that saved ${soc.name(saved)}, and ${gone} died in the machine.` : `${soc.name(by)} couldn't choose in time, and ${gone} both died in the machine.`;
    for (const id of new Set([...there, ...t.held.map((c) => c.who)])) {
      const m = soc.mind(id);
      if (!m) continue;
      soc.note(m, what, 9);
      soc.strain(m, id === by ? 14 : 7);
      for (const c of dead) {
        const like = m.bonds[c.who] && id !== by ? liking(soc.personOf(m, c.who)) : 0;
        if (like > 0 && m.bonds[by]) nudge(m.bonds[by], { trust: -Math.min(25, like * 0.6), guilt: Math.min(25, like * 0.5), aggression: Math.min(20, like * 0.4) });
      }
    }
    for (const c of t.held) this.ended(c, c.who === saved);
    for (const c of dead) this.judged(c, [by], false);
    for (const c of dead) this.slain(c, at, 'trap');
    const m = lucky && soc.mind(lucky.who);
    if (m && lucky) {
      if (m.bonds[by]) nudge(m.bonds[by], { trust: 32, attachment: 26, guilt: -15, aggression: -25 });
      this.judged(lucky, [by], true);
      this.back(m, lucky);
    }
    soc.record('event', what, [by, ...t.held.map((c) => c.who)], at);
  }

  // ---------- at the fire ----------

  /** Whether he finds the player's fire tonight. The same answer all night. */
  raids(seed: number): boolean {
    const day = this.soc.host.day();
    return !this.state.dead && !this.state.taken && day >= 3 && this.soc.band().length >= 2 && new Rng(seed, `raid:${day}`).chance(RAID_CHANCE);
  }

  /** Everybody runs, and nobody ends up where they meant to. Gives back who didn't make it, and where the player is now and with whom. */
  scatter(seed: number): { dead: string | null; at: Vec; mine: string[]; groups: string[][] } {
    const { soc } = this;
    const rng = new Rng(seed, `scatter:${soc.host.day()}`);
    const player = soc.host.player().id;
    const old = soc.leader()?.id ?? player;
    const all = soc.crew(player);
    all.forEach((id) => this.meet(id));
    let dead: string | null = null;
    if (rng.chance(RAID_KILLS)) {
      dead = rng.pick(all.filter((id) => id !== player));
      const m = soc.mind(dead)!;
      const at = soc.env.standable(m.x, m.y) ? { x: m.x, y: m.y } : { ...soc.over.start };
      soc.detach(m);
      this.slain({ who: dead, head: null, mates: [] }, at, 'crow');
    }
    const left = rng.shuffle(all.filter((id) => id !== dead));
    const groups: string[][] = [];
    while (left.length) groups.push(left.splice(0, rng.int(1, 3)));
    for (const id of all) { const m = soc.mind(id); if (m) Object.assign(m, { withPlayer: null, party: null, inside: null }); }
    const spots: Vec[] = [];
    for (const g of groups) {
      const at = this.spot(rng, spots);
      spots.push(at);
      // Whoever led the group still does, for those who ended up with them. Otherwise the player does, or the first of them.
      const lead = g.includes(old) ? old : g.includes(player) ? player : g[0];
      for (const id of g) {
        const m = soc.mind(id);
        if (!m) continue;
        Object.assign(m, { x: at.x, y: at.y });
        soc.moved(m);
        if (g.includes(player)) Object.assign(m, lead === id ? { withPlayer: 'leads' } : lead === player ? { withPlayer: 'follows' } : { party: lead });
        else if (id !== lead && m.bonds[lead]) m.party = lead;
        soc.note(m, `A pale man with the head of a crow came to the fire in the night. ${dead ? `He killed ${soc.name(dead)}. ` : ''}Everybody ran, and ${g.length > 1 ? `they ended up with ${g.filter((x) => x !== id).map((x) => soc.name(x)).join(' and ')}` : 'they ended up alone'}.`, 9);
        soc.strain(m, 9);
      }
    }
    soc.forgetCrew();
    soc.state.ideas = [];
    soc.state.agreed = null;
    const i = groups.findIndex((g) => g.includes(player));
    soc.record('event', `The Crow Mauler found the campfire, and the group was scattered${dead ? `. ${soc.name(dead)} died` : ''}.`, all);
    return { dead, at: spots[i], mine: groups[i].filter((id) => id !== player), groups };
  }
}

/** What the prompts have to know about somebody who is gone. `who` turns an id into a name Claude understands. */
export function missingText(c: Crow, who: (id: string) => string, among: string[], region: ((at: Vec) => string) | null = null): string[] {
  return captives(c).map((x) => {
    const taken = x === c.taken ? c.taken : null;
    const mates = x.mates.filter((id) => among.includes(id));
    return `- ${who(x.who)} disappeared during the night. ${mates.length ? `${mates.map(who).join(', ')} slept next to them, and found drag marks in the morning${taken && region ? ` that lead towards ${region(taken)}` : ''}.` : 'They were on their own, so nobody has noticed yet.'} They are alive and tied up somewhere, but nobody knows that.`;
  });
}
