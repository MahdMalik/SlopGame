// The morning screen: copy today's prompt, paste Claude's reply, or let the built-in rules run the day.
import { applyReply, codeOf, readReply, waiting, writeLetter } from '../minds/letter.ts';
import type { Reply } from '../minds/letter.ts';
import type { EventPlace, SocietyState } from '../minds/mind.ts';
import type { Config } from '../data/types.ts';
import { button, h } from './dom.ts';

interface Letter {
  state: SocietyState;
  config: Config;
  player: string | null; // null when nobody plays anymore
  day: number;
  places: EventPlace[]; // where events can happen
  /** Called with every reply that was used, so the game can save it. */
  used: (reply: Reply) => void;
  close: () => void;
}

export function letterView(l: Letter): HTMLElement {
  const { state, config, day } = l;
  const people = waiting(state, day);
  const names = people.map((m) => config.contestants.find((c) => c.id === m.id)!.name);
  const sane = state.minds.filter((m) => !m.mad).length;
  const done = sane - people.length;
  const box = h('div', { class: 'overlay scroll' });
  let take: (file: File) => unknown = () => {};
  // The whole screen takes the file: a near miss would make the browser leave the game to open it.
  box.addEventListener('dragover', (e) => {
    e.preventDefault();
    box.classList.add('dropping');
  });
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget as Node | null)) box.classList.remove('dropping'); });
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('dropping');
    const file = e.dataTransfer?.files[0];
    if (file) void take(file);
  });
  const finished = !people.length;
  if (finished) {
    box.append(h('div', { class: 'letter' }, h('h1', {}, `Day ${day}`), h('p', {}, sane ? 'Claude has planned everyone\'s day.' : 'There is nobody left to plan for.'),
      h('div', { class: 'actions' }, button('Start the day', l.close, 'primary'))));
    return box;
  }
  const prompt = writeLetter(state, config, l.player, day, people, l.places);
  const status = h('p', { class: 'dim', role: 'status' });
  const shown = h('textarea', { rows: 6, readOnly: true, value: prompt, id: 'letter-prompt' });
  const reply = h('textarea', { rows: 7, id: 'letter-reply', placeholder: '{"day":\u2026' });
  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.className = bad ? 'error' : 'dim';
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      say('Copied. Paste it into a new chat on claude.ai, then bring back the file it makes.');
    } catch {
      details.open = true;
      shown.focus();
      shown.select();
      say('Copying was blocked. The prompt is selected, so press Ctrl+C.', true);
    }
  };
  const use = (text: string) => {
    try {
      const r = readReply(text, state, config, day, l.player);
      applyReply(state, r, day);
      l.used(r);
      const next = letterView(l);
      const missed = people.filter((m) => !r.days[m.id]).map((m) => codeOf(config, m.id));
      if (r.problems.length || missed.length) {
        next.querySelector('.letter')!.append(h('div', { class: 'dim' }, h('p', {}, 'Used, but some parts were skipped:'),
          h('ul', {}, ...r.problems.slice(0, 8).map((p) => h('li', {}, p)), missed.length > 0 && h('li', {}, `Still without a plan: ${missed.join(', ')}. Copy the new prompt to finish them, or skip to use the built-in rules for them.`))));
      }
      box.replaceWith(next);
      next.querySelector<HTMLButtonElement>('button')?.focus();
    } catch (e) {
      say(e instanceof Error ? e.message : 'That reply can\'t be used.', true);
    }
  };
  take = async (file) => {
    if (file.size > 5e6) return say(`${file.name} is too big to be a reply.`, true);
    try {
      const text = await file.text();
      if (box.isConnected) use(text);
    } catch {
      say(`${file.name} can't be read.`, true);
    }
  };
  const picker = h('input', {
    type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true, id: 'letter-file',
    onchange: () => {
      const file = picker.files?.[0];
      if (file) void take(file);
      picker.value = ''; // lets the same file be picked again
    },
  });
  const details = h('details', {}, h('summary', {}, 'Show the prompt'), shown);
  const never = h('input', { type: 'checkbox', checked: !state.ask, onchange: () => { state.ask = !never.checked; } });
  box.append(h('div', { class: 'letter' },
    h('h1', {}, `Morning of day ${day}`),
    h('p', {}, `Claude can decide how ${names.join(', ')} will spend the day.${done ? ` ${done} of ${sane} done.` : ''}`),
    h('ol', {},
      h('li', {}, 'Copy the prompt and paste it into a new chat on claude.ai.'),
      h('li', {}, 'Download the file it makes, then choose it here or drop it anywhere on this screen. It contains spoilers, so don\'t open it.')),
    h('div', { class: 'actions' }, button('Copy prompt', () => void copy(), 'primary'), button('Choose file', () => picker.click(), 'primary'), picker),
    status,
    details,
    h('details', {}, h('summary', {}, 'No file? Paste the reply as text'),
      h('label', { for: 'letter-reply' }, 'Claude\'s reply', reply),
      h('div', { class: 'actions' }, button('Use reply', () => use(reply.value)))),
    h('div', { class: 'actions' }, button('Skip, use built-in rules', l.close)),
    h('label', { class: 'check' }, never, 'Don\'t ask every morning (you can still open this from the pause menu)')));
  return box;
}
