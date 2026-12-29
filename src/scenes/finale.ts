// What waits at the bottom of the depths, depending on how and when you got there.
import type { Character, Config, Story } from '../data/types.ts';
import { LAST_DAY, hostsOf } from '../data/types.ts';
import { VANISH_DAY } from '../world/doom.ts';

export interface Line { who: Character | null; text: string }
/** truth: the usual ending. parting: the ship broke in after day 7. boss: it broke in too early. dead: nobody is left to ask. */
export type Finale = 'truth' | 'parting' | 'boss' | 'dead';

/** The real ones, whatever they pretended to be. */
export function masterminds(c: Config) {
  const real = c.others.filter((o) => o.trueRole === 'mastermind');
  return real.length ? real : hostsOf(c);
}

export function finaleOf(day: number, opened: Story['opened']): Finale {
  if (day >= VANISH_DAY) return 'dead';
  if (opened !== 'laser') return 'truth';
  return day > LAST_DAY ? 'parting' : 'boss';
}

export function finaleLines(kind: Finale, cast: Character[]): Line[] {
  const a = cast[0];
  const b = cast[1] ?? a;
  if (kind === 'truth') {
    return [
      { who: a, text: 'So somebody made it all the way down. Congratulations. Truly.' },
      { who: b, text: "You'll want your prize. There isn't one. The world is ending anyway." },
      { who: a, text: 'There are fewer than thirty humans left in it, and you have met most of them this week.' },
      { who: b, text: 'We wanted to have some fun before the end. That is all this ever was.' },
      { who: a, text: 'It was a good game. Goodbye.' },
    ];
  }
  if (kind === 'parting') {
    return [
      { who: a, text: 'Oh. You. And you brought the sky down with you.' },
      { who: b, text: "Too late to matter. It's all yours now." },
    ];
  }
  if (kind === 'boss') {
    return [
      { who: a, text: 'You called THEM? Do you have any idea what you have done?' },
      { who: b, text: 'We had days left. DAYS. You ruined the game.' },
      { who: a, text: 'Fine. Then you lose it here.' },
    ];
  }
  return [
    { who: null, text: 'Nobody greets you. The ones who ran all of this are lying by the edge.' },
    { who: null, text: 'They have been dead for a while. Nothing here says what killed them.' },
  ];
}
