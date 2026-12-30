// The morning screen. The first time Claude writes everybody's personality, and after that a plan for each day.
import { applyReply, applySetup, codeOf, readReply, readSetup, unset, waiting, writeLetter, writeSetup } from '../minds/letter.ts';
import type { Camp, EventPlace, SocietyState } from '../minds/mind.ts';
import type { Config } from '../data/types.ts';
import { button, h } from './dom.ts';
import { exchangeView } from './exchange.ts';

interface Letter {
  state: SocietyState;
  config: Config;
  player: string | null; // null when nobody plays anymore
  day: number;
  places: EventPlace[]; // where events can happen
  /** Called with every reply that was used. The change can be made to this morning's save as well. */
  used: (change: (state: SocietyState) => void) => void;
  close: () => void;
  skipSetup?: boolean;
  /** The scene the game opens with comes between the personalities and the first day. Null once it has been played. */
  opening: { found: (intro: Camp) => void; play: () => void } | null;
}

export function letterView(l: Letter): HTMLElement {
  const { state, config, day, opening } = l;
  const nameOf = (id: string) => config.contestants.find((c) => c.id === id)!.name;
  const sane = state.minds.filter((m) => !m.mad).length;
  const never = h('input', { type: 'checkbox', checked: !state.ask, onchange: () => { state.ask = !never.checked; } });
  const quiet = h('label', { class: 'check' }, never, 'Don\'t ask every morning (you can still open this from the pause menu)');
  /** The next screen, with whatever went wrong in the last reply. */
  const after = (problems: string[], missed: string[], still: string) => {
    const next = letterView(l);
    if (problems.length || missed.length) {
      next.querySelector('.letter')!.append(h('div', { class: 'dim' }, h('p', {}, 'Used, but some parts were skipped:'),
        h('ul', {}, ...problems.slice(0, 8).map((p) => h('li', {}, p)), missed.length > 0 && h('li', {}, `${still}: ${missed.join(', ')}. Copy the new prompt to finish them, or skip to use the built-in version for them.`))));
    }
    return next;
  };

  const raw = l.skipSetup ? [] : unset(state);
  if (raw.length) {
    const done = sane - raw.length;
    const first = !!opening && !done; // the opening is only written together with everybody
    const view: HTMLElement = exchangeView({
      title: 'Meet the contestants',
      intro: `This happens once per game. Claude writes how ${raw.map((m) => nameOf(m.id)).join(', ')} talk and act under pressure${l.player && !state.lore ? ', and the notes that lie around the map' : ''}.${first ? ' It also writes the scene the game opens with, where they all meet.' : ''} The daily prompts after this are shorter.${done ? ` ${done} of ${sane} done.` : ''}`,
      prompt: writeSetup(state, config, l.player, raw, l.places, first), sample: '{"setup":true\u2026',
      use: (text) => {
        const r = readSetup(text, state, config, l.player);
        applySetup(state, r);
        if (r.intro) opening?.found(r.intro);
        else if (first) r.problems.unshift('There is no opening scene in it, so you will see the built-in one.');
        l.used((s) => applySetup(s, r));
        return after(r.problems, raw.filter((m) => !r.people[m.id]).map((m) => codeOf(config, m.id)), 'Still missing');
      },
      below: [h('div', { class: 'actions' }, button(opening ? 'Skip this, use the built-in version' : `Skip this, go to day ${day}`, () => {
        if (opening) return opening.play();
        const next = letterView({ ...l, skipSetup: true });
        view.replaceWith(next);
        next.querySelector<HTMLButtonElement>('button')?.focus();
      })), quiet],
    });
    return view;
  }

  if (opening) {
    return h('div', { class: 'overlay scroll' }, h('div', { class: 'letter' }, h('h1', {}, 'Everybody is here'), h('p', {}, 'The contestants are ready. First you all wake up and meet each other. After that comes the plan for day 1.'),
      h('div', { class: 'actions' }, button('Begin', opening.play, 'primary'))));
  }

  const people = waiting(state, day);
  if (!people.length) {
    return h('div', { class: 'overlay scroll' }, h('div', { class: 'letter' }, h('h1', {}, `Day ${day}`), h('p', {}, sane ? 'Claude has planned everyone\'s day.' : 'There is nobody left to plan for.'),
      h('div', { class: 'actions' }, button('Start the day', l.close, 'primary'))));
  }
  const done = sane - people.length;
  return exchangeView({
    title: `Morning of day ${day}`,
    intro: `Claude can decide how ${people.map((m) => nameOf(m.id)).join(', ')} will spend the day.${done ? ` ${done} of ${sane} done.` : ''}`,
    prompt: writeLetter(state, config, l.player, day, people, l.places), sample: '{"day":\u2026',
    use: (text) => {
      if (/"setup"\s*:\s*true/.test(text)) { // the personalities once more, for example because something was skipped the first time
        const s = readSetup(text, state, config);
        applySetup(state, s);
        l.used((x) => applySetup(x, s));
        return after(s.problems, [], '');
      }
      const r = readReply(text, state, config, day, l.player);
      applyReply(state, r, day);
      l.used((s) => applyReply(s, r, day));
      return after(r.problems, people.filter((m) => !r.days[m.id]).map((m) => codeOf(config, m.id)), 'Still without a plan');
    },
    below: [h('div', { class: 'actions' }, button('Skip, use built-in rules', l.close)), quiet],
  });
}
