// The morning screen. The first time Claude writes everybody's personality, and after that a plan for each day.
import { applyReply, applySetup, codeOf, overdue, readReply, readSetup, unset, waiting, writeLetter, writeSetup } from '../minds/letter.ts';
import type { Setup, SetupReply, Writing } from '../minds/letter.ts';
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
  again?: boolean; // read today's reply once more, although everybody has a plan
  anew?: boolean; // don't use what earlier games left for anybody
  /** Called with what Claude wrote for people, to keep it with them for other games. */
  keep: (people: Record<string, Setup>) => void;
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
    const next = letterView({ ...l, again: false });
    if (problems.length || missed.length) {
      next.querySelector('.letter')!.append(h('div', { class: 'dim' }, h('p', {}, 'Used, but some parts were skipped:'),
        h('ul', {}, ...problems.slice(0, 8).map((p) => h('li', {}, p)), missed.length > 0 && h('li', {}, `${still}: ${missed.join(', ')}. Copy the new prompt to finish them, or skip to use the built-in version for them.`))));
    }
    return next;
  };

  const all = unset(state);
  // Whoever has been in a game before brings along what Claude wrote for them then.
  const known: Record<string, Writing> = Object.fromEntries(all.flatMap((m) => {
    const w = config.contestants.find((c) => c.id === m.id)?.writing;
    return w && !l.anew && (w.full || !l.player) ? [[m.id, w]] : [];
  }));
  const missing = all.filter((m) => !known[m.id]);
  const late = Object.keys(overdue(state, config, all, known)); // written before the game knew everything it does now, or without these people around
  const first = !!opening && all.length === sane; // the opening is only written together with everybody
  const settle = (reply: SetupReply) => {
    applySetup(state, reply);
    l.used((s) => applySetup(s, reply));
  };
  const old = (): SetupReply => ({ people: known, notes: [], intro: null, problems: [] });
  if (all.length && (l.skipSetup || (!missing.length && !late.length && !first))) {
    if (Object.keys(known).length) settle(old());
  } else if (all.length) {
    const raw = all;
    const done = sane - raw.length;
    const view: HTMLElement = exchangeView({
      title: 'Meet the contestants',
      intro: `This happens once per game. ${missing.length ? `Claude writes how ${missing.map((m) => nameOf(m.id)).join(', ')} talk and act under pressure${l.player && !state.lore ? ', and the notes that lie around the map' : ''}.${first ? ' It also writes the scene the game opens with, where they all meet.' : ''} Your characters remember it for other games.`
        : `Everybody here has been written for before.${first || (l.player && !state.lore) ? ` Claude only writes ${[first && 'the scene where they all meet', l.player && !state.lore && 'the notes that lie around the map'].filter(Boolean).join(' and ')}.` : ''}`}${late.length ? ` For ${late.map(nameOf).join(', ')} it only adds the numbers that are still missing, and what they think of each other.` : ''}${missing.length && missing.length < raw.length ? ` Already written in earlier games: ${raw.length - missing.length}.` : ''} The daily prompts after this are shorter.${done ? ` ${done} of ${sane} done.` : ''}`,
      prompt: writeSetup(state, config, l.player, raw, l.places, first, known), sample: '{"setup":true\u2026',
      use: (text) => {
        const r = readSetup(text, state, config, l.player, known);
        settle({ ...r, people: { ...known, ...r.people } });
        l.keep(r.people);
        if (r.intro) opening?.found(r.intro);
        else if (first) r.problems.unshift('There is no opening scene in it, so you will see the built-in one.');
        return after(r.problems, missing.filter((m) => !r.people[m.id]).map((m) => codeOf(config, m.id)), 'Still missing');
      },
      below: [h('div', { class: 'actions' }, button(opening ? 'Skip this, use the built-in version' : `Skip this, go to day ${day}`, () => {
        if (opening) {
          if (Object.keys(known).length) settle(old());
          return opening.play();
        }
        const next = letterView({ ...l, skipSetup: true });
        view.replaceWith(next);
        next.querySelector<HTMLButtonElement>('button')?.focus();
      }), Object.keys(known).length > 0 && button('Write everybody anew', () => view.replaceWith(letterView({ ...l, anew: true })))), quiet],
    });
    return view;
  }

  if (opening) {
    return h('div', { class: 'overlay scroll' }, h('div', { class: 'letter' }, h('h1', {}, 'Everybody is here'), h('p', {}, 'The contestants are ready. First you all wake up and meet each other. After that comes the plan for day 1.'),
      h('div', { class: 'actions' }, button('Begin', opening.play, 'primary'))));
  }

  const people = l.again ? state.minds.filter((m) => !m.mad) : waiting(state, day);
  if (!people.length) {
    const view: HTMLElement = h('div', { class: 'overlay scroll' }, h('div', { class: 'letter' }, h('h1', {}, `Day ${day}`), h('p', {}, sane ? 'Claude has planned everyone\'s day.' : 'There is nobody left to plan for.'),
      h('div', { class: 'actions' }, button('Start the day', l.close, 'primary'), sane > 0 && button('Read today\'s reply again', () => view.replaceWith(letterView({ ...l, again: true }))))));
    return view;
  }
  const done = sane - people.length;
  return exchangeView({
    title: `Morning of day ${day}`,
    intro: l.again ? `Paste or load the reply for day ${day} once more, for example because parts of it were skipped. Everybody starts their plan over, and events that already happened don't come back.` : `Claude can decide how ${people.map((m) => nameOf(m.id)).join(', ')} will spend the day.${done ? ` ${done} of ${sane} done.` : ''}`,
    prompt: writeLetter(state, config, l.player, day, people, l.places), sample: '{"day":\u2026',
    use: (text) => {
      if (/"setup"\s*:\s*true/.test(text)) { // the personalities once more, for example because something was skipped the first time
        const s = readSetup(text, state, config);
        applySetup(state, s);
        l.used((x) => applySetup(x, s));
        l.keep(s.people);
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
