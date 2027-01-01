// Fights with more than two sides to them: who is around, and who goes for whom.
import { AGGRO, LEASH } from './ai.ts';
import type { Brain } from './ai.ts';
import { dist } from './geometry.ts';
import type { Fighter } from './world.ts';

/** How far around itself a fighter keeps track of the others. */
export const AWARE = 320;
const KEEP = 60; // how much better somebody else has to be before it lets go of who it is after
const CROWD = 160; // how much one creature too many on the same person counts, in distance

/** Everyone close enough to matter, nearest first. */
export function around<T>(me: Fighter, others: T[], of: (o: T) => Fighter, range = AWARE): T[] {
  const out: { o: T; d: number }[] = [];
  for (const o of others) {
    const f = of(o);
    if (f === me || f.state === 'dead' || f.hidden) continue;
    const d = dist(f, me);
    if (d < range) out.push({ o, d });
  }
  return out.sort((a, b) => a.d - b.d).map((x) => x.o);
}

export interface Hunter {
  brain: Brain;
  prey: Fighter | null; // who it is after now
  settled: boolean; // changed its mind only a moment ago
  enemy?: (f: Fighter) => boolean; // not one of its own
  anger: (f: Fighter) => number; // how much that person has hurt it lately
}

/**
 * Who each creature goes for. They like whoever is close and whoever hurts them, but they also share people out
 * between them, so standing behind a friend doesn't keep you safe. Gives back only those who change their mind.
 */
export function share(hunters: Hunter[], people: Fighter[], sees: (a: Fighter, b: Fighter) => boolean): Map<Brain, Fighter> {
  const load = new Map<number, number>(); // how many are on each person already
  const hunting = hunters.filter((h) => h.prey && h.brain.alert);
  for (const h of hunting) load.set(h.prey!.id, (load.get(h.prey!.id) ?? 0) + 1);
  const changed = new Map<Brain, Fighter>();
  for (const h of hunters) {
    const { me } = h.brain;
    const chasing = !!h.prey && h.brain.alert && dist(h.prey, me) < LEASH;
    if (chasing && h.settled) continue;
    const near = people.filter((f) => f !== me && (!h.enemy || h.enemy(f)) && dist(f, me) < ((chasing && f === h.prey) || h.anger(f) > 1 ? LEASH : AGGRO));
    if (!near.length || (near.length === 1 && near[0] === h.prey)) continue;
    const pack = hunting.filter((o) => dist(o.brain.me, me) < LEASH).length + (chasing ? 0 : 1);
    const fair = pack / near.length;
    const score = (f: Fighter) => {
      const others = (load.get(f.id) ?? 0) - (chasing && f === h.prey ? 1 : 0);
      return dist(f, me) - Math.min(420, h.anger(f) * 9) + CROWD * Math.max(0, others + 1 - fair) - (1 - f.hp / f.maxHp) * 30 - (chasing && f === h.prey ? KEEP : 0);
    };
    const ranked = near.map((f) => ({ f, s: score(f) })).sort((a, b) => a.s - b.s);
    // While it is after somebody, it only turns to people it can see or feel.
    const next = ranked.find(({ f }) => !chasing || f === h.prey || h.anger(f) > 1 || sees(me, f))?.f;
    if (!next || next === h.prey) continue;
    if (chasing) {
      load.set(h.prey!.id, load.get(h.prey!.id)! - 1);
      load.set(next.id, (load.get(next.id) ?? 0) + 1);
    }
    changed.set(h.brain, next);
  }
  return changed;
}
