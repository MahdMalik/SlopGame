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

/** The dream between two days. They only ever give the number. */
export function dreamLines(day: number, left: number, died: number, cast: Character[]): Line[] {
  if (day >= VANISH_DAY || !cast.length) {
    return [{ who: null, text: 'You dream of the tower. Nobody is waiting for you this time.' }, { who: null, text: `Somebody has scratched a number into the stone. ${left}.` }];
  }
  const a = cast[0];
  const b = cast[1] ?? a;
  const count = left === 1 ? 'One. Only you.' : `${left} of you are left.`;
  return [
    { who: null, text: day === 1 ? 'You fall asleep. Then you are standing on top of the tower, and you are not alone.' : 'The tower again. The same wind that you can\'t feel.' },
    { who: a, text: day === 1 ? 'Don\'t bother screaming. You\'re asleep. Everybody is, and everybody is standing right here.' : ['You came back. You always do.', 'Beautiful, isn\'t it? From up here you can\'t even hear them.', 'Sleep well? No. I suppose not.'][day % 3] },
    { who: b, text: count },
    { who: a, text: left === 1 ? 'What will you do with all that quiet?' : !died ? 'The same as yesterday. How very polite of you all.' : died === 1 ? 'One fewer than yesterday. I won\'t say who. Where would the fun be in that?' : `${died} fewer than yesterday. I won't say who. Where would the fun be in that?` },
    { who: b, text: day === LAST_DAY ? 'That was the last of the seven days. And yet, here you are.' : day > LAST_DAY ? 'You should have been finished by now.' : 'Wake up. They all heard it too.' },
  ];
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

/** The plane gets off the ground. It doesn't get away. */
export function flightLines(aboard: Character[], traitor: Character | null, left: string[]): Line[] {
  const a = aboard.find((c) => c !== traitor) ?? null;
  const out: Line[] = [
    { who: null, text: 'The wheels leave the ground. You had forgotten how small a place can get.' },
    ...(left.length ? [{ who: null, text: `Down there ${left.length === 1 ? `${left[0]} is running after you, and gets` : 'somebody is running after you, and they get'} smaller too.` }] : []),
    ...(a ? [{ who: a, text: 'We\'re out. We\'re actually out. Don\'t say anything, just\u2026 don\'t say anything yet.' }] : []),
    { who: null, text: 'Then the white. No sky, no ground. Only the engine, and the needle of the fuel gauge.' },
  ];
  if (traitor) {
    out.push({ who: traitor, text: 'I did the sums, you know. There\'s fuel for a lot longer with less weight.' }, { who: null, text: 'You hear the door before you understand what they mean.' });
    return out;
  }
  out.push({ who: null, text: 'After an hour, or a day, the fog tears open. There is land down there. Snow, right next to a desert. And a tower.' },
    a ? { who: a, text: 'No. No, no. We flew straight. I watched the compass the whole time.' } : { who: null, text: 'You flew straight. You watched the compass the whole time.' },
    { who: null, text: 'In the grass, people are lying in a ring. You know every one of them. One of them is you.' });
  return out;
}

/** What the last one alive gets to hear. */
export function aloneLines(cast: Character[], kills: number, others: number): Line[] {
  if (!cast.length) return [{ who: null, text: 'There is nobody else left. You wait for somebody to say something about it.' }, { who: null, text: 'Nobody does.' }];
  const a = cast[0];
  const b = cast[1] ?? a;
  return [
    { who: null, text: 'Somebody is clapping, slowly, right behind you.' },
    { who: a, text: 'And then there was one. We had a bet on you, you know.' },
    { who: b, text: !kills ? 'And you never killed anybody. You only outlived them. I can\'t decide whether that\'s better or worse.' : kills >= others ? 'Every last one of them, with your own hands. Even I looked away once or twice.' : kills === 1 ? 'Only one of them was your doing. The others managed that by themselves.' : `${kills} of them were yours. The rest did it to each other. You were all so quick to learn.` },
    { who: a, text: 'You will want to go home now. Everybody asks about that. But look around: this is what is left of home.' },
    { who: b, text: 'There is an opening on our side of the game, though. There always is, after a winner.' },
  ];
}
