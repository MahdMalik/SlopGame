// What really happened: the epilogues, and a timeline with everything the player never saw.
import { portraitOf } from '../data/portraits.ts';
import { SPECTATOR, clockText } from '../data/types.ts';
import type { Config } from '../data/types.ts';
import { KIND_NAMES, readEpilogue, withWorld } from '../minds/ending.ts';
import type { Ending, LastOne } from '../minds/ending.ts';
import { button, dialogue, h } from './dom.ts';
import { exchangeView } from './exchange.ts';

interface View {
  ending: Ending;
  config: Config;
  player: string;
  /** Called after Claude's epilogues went into the ending. */
  changed: () => void;
  buttons: () => HTMLElement[];
}

export function endingView(v: View): HTMLElement {
  const { ending, config } = v;
  const box = h('div', { class: 'overlay scroll' });
  const written = Object.keys(ending.epilogues).length > 0;
  const hidden = h('input', { type: 'checkbox', onchange: () => draw() });
  const minor = h('input', { type: 'checkbox', onchange: () => draw() });
  const line = h('div', { class: 'timeline' });
  const ask = () => box.replaceWith(exchangeView({
    title: 'The epilogue', intro: 'Claude can write how the story ends, and what became of everyone.', prompt: withWorld(ending), sample: '{"epilogue":true\u2026',
    use: (text) => {
      Object.assign(ending, readEpilogue(text, config));
      v.changed();
      return endingView(v);
    },
    below: [h('div', { class: 'actions' }, button('Back', () => {
      document.querySelector('.overlay.scroll')?.replaceWith(endingView(v));
    }))],
  }));
  /** Plays one of their scenes, a line at a time. */
  const watch = (s: LastOne) => {
    let i = -1;
    const stage = h('div', { class: 'talk', onclick: () => next() });
    const next = () => {
      const l = s.lines[++i];
      if (!l) return stage.replaceWith(endingView(v));
      const more = button(i === s.lines.length - 1 ? 'The end' : 'Continue', () => {}); // the click bubbles up
      stage.replaceChildren(dialogue(config.contestants.find((c) => c.id === l.who) ?? null, h('p', { class: 'says' }, l.text), more));
      more.focus();
    };
    box.replaceWith(stage);
    next();
  };
  const draw = () => {
    const all = ending.log.filter((e) => (!hidden.checked || !e.seen) && (minor.checked || (e.kind !== 'fight' && e.kind !== 'plot')));
    const days = [...new Set(all.map((e) => e.day))].sort((a, b) => a - b);
    line.replaceChildren(...days.flatMap((d) => [h('h3', {}, `Day ${d}`), h('ol', {}, ...all.filter((e) => e.day === d).map((e) => h('li', { class: `${e.kind}${e.seen ? '' : ' unseen'}` },
      h('time', {}, clockText(e.at)), h('b', {}, KIND_NAMES[e.kind]), h('span', {}, e.text, !e.seen && h('i', {}, v.player === SPECTATOR ? 'Off screen' : 'You never saw this')))))]),
    !all.length && h('p', { class: 'dim' }, ending.log.length ? 'Nothing like that happened.' : 'Nothing was written down in this game.') || '');
  };
  draw();
  box.append(h('div', { class: 'ending' },
    h('h1', {}, 'What really happened'),
    h('p', {}, `${ending.title}. ${ending.text}`),
    ending.whole && h('p', { class: 'whole' }, ending.whole),
    h('div', { class: 'actions' }, ending.prompt && button(written ? 'Ask Claude for another epilogue' : 'Let Claude write the epilogue', ask, written ? '' : 'primary'), ...v.buttons()),
    ...(ending.scenes?.length ? [h('h2', {}, 'They got what they came for'), h('div', { class: 'actions' }, ...ending.scenes.map((s) => button(`${s.title} (${s.who.map((id) => config.contestants.find((c) => c.id === id)?.name ?? '').join(', ')})`, () => watch(s), 'primary')))] : []),
    h('h2', {}, 'Everyone'),
    h('div', { class: 'fates' }, ...config.contestants.map((c) => {
      const alive = ending.alive.includes(c.id);
      return h('article', { class: alive ? '' : 'gone' }, h('img', { src: portraitOf(c), alt: '' }), h('div', {},
        h('h3', {}, c.name, c.id === v.player && ' (you)'), h('p', { class: 'dim' }, ending.fates[c.id]), ending.epilogues[c.id] && h('p', {}, ending.epilogues[c.id])));
    })),
    h('h2', {}, 'Timeline'),
    h('div', { class: 'actions' }, h('label', { class: 'check' }, hidden, v.player === SPECTATOR ? 'Only what was off screen' : 'Only what you never saw'), h('label', { class: 'check' }, minor, 'Also show attacks and secret plans')),
    line));
  return box;
}
