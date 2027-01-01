// Walking up to somebody else's campfire in the middle of the night. Some people make room, and some reach for a knife.
import { liking } from './party.ts';
import type { Mind } from './mind.ts';
import type { Society } from './society.ts';
import type { Rng } from '../world/rng.ts';

export type Mood = 'warm' | 'wary' | 'hostile';
export interface Fire { lead: string; members: Mind[] }

/** Every other group that sits around a fire tonight. */
export function firesOf(soc: Society): Fire[] {
  const mine = soc.crew(soc.host.player().id);
  const out: Fire[] = [];
  for (const m of soc.state.minds) {
    if (m.mad || mine.includes(m.id) || soc.crow.holds(m.id) || m.inside?.startsWith('depths') || out.some((f) => f.members.includes(m))) continue;
    const members = soc.crew(m.id).flatMap((id) => soc.mind(id) ?? []);
    if (members.length > 1) out.push({ lead: soc.headOf(m), members });
  }
  return out;
}

/** How they take it when the player steps out of the dark. The leader counts most, and one person who hates the player is enough to spoil it. */
export function welcome(soc: Society, f: Fire, rng: Rng): Mood {
  const player = soc.host.player().id;
  const of = (m: Mind) => liking(soc.personOf(m, player));
  const lead = soc.mind(f.lead)!;
  const worst = Math.min(...f.members.map(of));
  const foe = f.members.some((m) => m.bonds[player]?.relation === 'hostile' || (m.bonds[player]?.aggression ?? 0) > 70);
  const mean = f.members.reduce((n, m) => n + of(m), 0) / f.members.length;
  const score = of(lead) * 0.6 + mean * 0.4 + rng.range(-12, 12) + (soc.state.stains.length ? -15 : 0) + Math.min(0, worst + 10) * 0.5;
  if (foe || score < -14) return 'hostile';
  return score > 8 ? 'warm' : 'wary';
}

/** Something one of them knows and would tell a guest. */
export function gossip(soc: Society, f: Fire, rng: Rng): { by: Mind; text: string; dead: string | null } {
  const player = soc.host.player().id;
  const all = rng.shuffle([...f.members]);
  for (const m of all) {
    const dead = m.dead.find((id) => !soc.state.known.includes(id) && soc.state.bodies.some((b) => b.id === id));
    if (dead) return { by: m, dead, text: `You haven't heard? ${soc.name(dead)} is dead. I don't know more than that, and I wish I didn't know that either.` };
  }
  for (const m of all) {
    const [id, b] = Object.entries(m.bonds).filter(([x]) => x !== player && !f.members.some((o) => o.id === x)).sort((x, y) => y[1].guilt - x[1].guilt)[0] ?? [];
    if (id && b && b.guilt >= 30) return { by: m, dead: null, text: `If you run into ${soc.name(id)}, keep your distance. I can't prove anything, but I wouldn't turn my back on them.` };
  }
  return { by: all[0], dead: null, text: 'We\'ve seen nothing and nobody all day. I used to think that was good news.' };
}
