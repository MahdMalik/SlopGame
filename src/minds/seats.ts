// More people than seats: how everybody takes it, and whose side they are on when somebody won't take it.
import { LINES } from './mind.ts';
import type { LineId, Mind, Take } from './mind.ts';

/** What somebody does while two others fight over a seat. */
export type Stance = 'by' | 'target' | 'stop' | 'out';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** How much they'd want to have somebody with them, from about -100 to 200. */
export function fondness(m: Mind, id: string): number {
  const b = m.bonds[id];
  if (!b) return 0;
  return b.attachment + b.trust * 0.5 - b.guilt * 0.5 - b.aggression * 0.4 + { ally: 40, friendly: 15, neutral: 0, hostile: -80 }[b.relation];
}

/** How likely they are to fight for a seat, from 0 to 80. Being fond of whoever is on board holds them back. */
export function greed(m: Mind, nerve: number, aboard: string[]): number {
  if (m.hp < 45) return 0;
  const dear = Math.max(0, ...aboard.map((id) => m.bonds[id]?.attachment ?? 0));
  return clamp((60 - m.moral) * 0.9 + (nerve - 50) * 0.6 + (50 - m.hero) * 0.5 - dear * 0.5 + 8 + { grab: 35, beg: -5, accept: -25, none: 0 }[m.seat ?? 'none'], 0, 80);
}

export function take(m: Mind, nerve: number, aboard: string[], roll: () => number): Take {
  if (roll() * 100 < greed(m, nerve, aboard)) return 'grab';
  return roll() * 100 < clamp(85 - nerve * 0.6 - m.hero * 0.3 + (m.mind < 40 ? 20 : 0) + { grab: 0, beg: 45, accept: -35, none: 0 }[m.seat ?? 'none'], 5, 95) ? 'beg' : 'accept';
}

/** Whether they would stay behind so that somebody else can go. */
export function gives(m: Mind, to: string): boolean {
  const b = m.bonds[to];
  if (!b || b.relation === 'hostile') return false;
  return b.attachment >= 80 || (b.attachment >= 50 && m.hero + m.moral >= 90);
}

/** Whoever keeps a cool head tries to end it, and the timid stay out of it. The rest help whoever they'd rather sit next to. */
export function stance(m: Mind, nerve: number, by: string, target: string): Stance {
  if (m.hp < 40) return 'out';
  const lean = fondness(m, by) - fondness(m, target);
  const calm = m.hero * 0.6 + m.moral * 0.4;
  if (calm >= 58 && Math.abs(lean) < 90) return 'stop';
  if (nerve < 40 || Math.abs(lean) < 15) return 'out';
  return lean > 0 ? 'by' : 'target';
}

/** The chance that it can be talked down, from 0 to 85. */
export function heed(by: Mind, target: string, stoppers: Mind[]): number {
  if (!stoppers.length) return 0;
  const word = Math.max(...stoppers.map((s) => s.hero * 0.3 + fondness(by, s.id) * 0.3));
  return clamp(15 + stoppers.length * 15 + word + by.moral * 0.2 - (by.bonds[target]?.aggression ?? 0) * 0.2, 5, 85);
}

/** Their own words, if somebody has written some for them. */
export const own = (m: Mind, id: LineId) => (m.lines[id] === LINES[id] ? null : m.lines[id]);

export const SAYS = {
  accept: ['Go. Before I change my mind.', 'It was never going to be me, was it? ...Go.', 'Then go. Tell somebody about this place.'],
  beg: ['Please. I\'ll sit on the floor. I\'ll hold on to the wing. Don\'t leave me here.', 'You can\'t leave me here! Please, I don\'t want to die in this place!'],
  grab: ['No. I\'m not staying here. That seat is mine.', 'Somebody is staying behind, and it isn\'t me.'],
  give: ['Take my seat, {name}. Don\'t argue. Just go.', '{name} goes. I\'m staying. That\'s that.'],
  stop: ['Stop it! Not like this!', 'Are you listening to yourselves? Put that down!'],
  out: ['I\'m not part of this.', 'Leave me out of it.'],
  side: ['I\'m with {name}!', 'You heard {name}. Get away from the plane!'],
  heeded: ['...What am I doing? Fine. Go. Just go.', 'Alright! Alright. I\'m done.'],
  beaten: ['Enough! Take it. Take the damn seat.', 'Stop, stop! You can have it!'],
};
