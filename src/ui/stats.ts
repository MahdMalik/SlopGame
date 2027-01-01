// What Claude decided about a character, to look at and to correct. What isn't decided yet is shown as such and can't be changed:
// the game asks Claude for it the next time it is needed.
import { list, put } from '../data/storage.ts';
import type { SavedCharacter } from '../data/types.ts';
import { portraitOf } from '../data/portraits.ts';
import type { Writing } from '../minds/letter.ts';
import { BREAKS, IQ, TAKES, lowest } from '../minds/mind.ts';
import { LEVELS } from '../minds/party.ts';
import type { Goals } from '../minds/party.ts';
import { SINCE, VIEWS } from '../minds/stats.ts';
import type { StatKey, Thought, ViewKey } from '../minds/stats.ts';
import { button, h, show } from './dom.ts';

type NumberKey = 'iq' | 'moral' | 'nerve' | 'curiosity' | 'independence' | 'tolerance' | 'mixes' | 'patience' | 'cope';
const NUMBERS: [NumberKey, string, string][] = [
  ['iq', 'IQ', `${IQ[0]} to ${IQ[1]}. 100 is average.`],
  ['moral', 'Morality', 'What keeps them from killing somebody innocent. This is where it starts, and it sinks during the week.'],
  ['nerve', 'Ballsiness', 'How readily they put themselves at risk.'],
  ['curiosity', 'Curiosity', 'How likely they are to look into a body they find.'],
  ['independence', 'Independence', 'How much they would rather go their own way than be in a group.'],
  ['tolerance', 'Tolerance for seeing evil', 'Low: they step in, or think less of whoever does it. High: it doesn\'t bother them.'],
  ['mixes', 'Willing to be around evil people', 'Whether they would travel with somebody they think is evil, for whatever reason.'],
  ['patience', 'Patience with interference', 'How much they let others get in the way of what they want.'],
  ['cope', 'Ability to cope', 'How well they take what happens here. The higher it is, the slower their morality and their long-term mind sink.'],
];
const GOALS: [keyof Goals, string][] = [['survive', 'Getting out alive'], ['save', 'Saving as many as possible'], ['own', 'Something of their own']];
const BREAK_NAMES: Record<(typeof BREAKS)[number], string> = { rampage: 'Attacks everybody', run: 'Runs into the fog', end: 'Gives up on life' };
const TAKE_NAMES: Record<(typeof TAKES)[number], string> = { accept: 'Accepts it', beg: 'Begs for a seat', grab: 'Takes one by force' };
const VIEW_NAMES: Record<ViewKey, [string, string]> = {
  trust: ['Trust', '0: sure that this person will kill them. 45 is a stranger. 100: would trust them with their life.'],
  attachment: ['Attachment', 'How much this person means to them. -100: they hate their guts. 0 is a stranger. 100: losing them would break them.'],
  sharp: ['Seems clever', '0: a complete fool. 50 is average.'], skill: ['Seems competent and focused', '0: useless. 50 is average.'],
  good: ['Seems moral', '0: pure evil. 50 is average.'], violent: ['Seems violent', '0: wouldn\'t hurt a fly. 50 is average.'],
  align: ['Goals fit together', 'Below 50 they get in the way of each other\'s plans, above 50 they help. 50 makes no difference.'],
};

const row = (label: string, hint: string, control: Node | null, old = false) => h('div', { class: 'stat' },
  h('div', {}, h('strong', {}, label), hint && h('span', { class: 'dim' }, hint)),
  control ?? h('span', { class: 'dim unset' }, 'Not set yet'),
  old && !!control && h('span', { class: 'dim' }, 'Will be decided anew, its meaning has changed'));

function slider(label: string, value: number, [lo, hi]: readonly [number, number], set: (n: number) => void) {
  const range = h('input', { type: 'range', min: lo, max: hi, step: 1, 'aria-label': label });
  const box = h('input', { type: 'number', min: lo, max: hi, step: 1, 'aria-label': `${label}, as a number` });
  range.value = box.value = String(value);
  range.addEventListener('input', () => { box.value = range.value; set(Number(range.value)); });
  box.addEventListener('input', () => {
    const n = Math.round(Number(box.value));
    if (box.value.trim() === '' || !(n >= lo && n <= hi)) return;
    range.value = String(n);
    set(n);
  });
  // Whatever can't be used goes back to what counts.
  box.addEventListener('change', () => { box.value = range.value; });
  return h('div', { class: 'slider' }, range, box);
}

function select<T extends string>(label: string, value: T, options: readonly T[], names: Record<T, string>, set: (v: T) => void) {
  const el = h('select', { 'aria-label': label, onchange: () => set(el.value as T) }, ...options.map((o) => h('option', { value: o }, names[o])));
  el.value = value;
  return el;
}

/** All the numbers of one character. Changes go straight into `w`. */
export function statsForm(w: Writing | undefined, touch: () => void): HTMLElement {
  const old = (k: StatKey) => !!w && w.version < SINCE[k];
  const change = <K extends StatKey>(k: K) => (v: Writing[K]) => { w![k] = v; touch(); };
  const level = { none: 'Doesn\'t matter', minor: 'Minor', major: 'Major' };
  return h('div', { class: 'stats' },
    ...NUMBERS.map(([k, label, hint]) => row(label, hint, w && w[k] !== null ? slider(label, w[k]!, k === 'iq' ? IQ : [0, 100], change(k)) : null, old(k))),
    ...GOALS.map(([k, label]) => row(`Goal: ${label.toLowerCase()}`, '', w?.goals ? select(label, w.goals[k], LEVELS, level, (v) => { w.goals![k] = v; touch(); }) : null, old('goals'))),
    row('What their own goal is', '', w && w.aim !== null ? h('textarea', { value: w.aim, rows: 2, maxLength: 400, 'aria-label': 'What their own goal is', placeholder: 'None', oninput: (e: Event) => change('aim')((e.target as HTMLTextAreaElement).value) }) : null, old('aim')),
    row('Creatures don\'t shake them', '', w && w.unfazed !== null ? select('Creatures don\'t shake them', w.unfazed ? 'yes' : 'no', ['yes', 'no'] as const, { yes: 'Yes', no: 'No' }, (v) => change('unfazed')(v === 'yes')) : null, old('unfazed')),
    row('When their mind gives out', '', w?.breaks ? select('When their mind gives out', w.breaks, BREAKS, BREAK_NAMES, change('breaks')) : null, old('breaks')),
    row('One seat too few', '', w?.seat ? select('One seat too few', w.seat, TAKES, TAKE_NAMES, change('seat')) : null, old('seat')));
}

/** Pick two characters, and see what each of them makes of the other when a game begins. */
export async function dynamicsView(back: () => void, first?: string) {
  const all = (await list('characters')).sort((a, b) => a.name.localeCompare(b.name));
  const changed = new Set<SavedCharacter>();
  const picked = [all.find((c) => c.id === first) ?? all[0], null] as (SavedCharacter | null)[];
  picked[1] = all.find((c) => c !== picked[0] && (picked[0]?.writing?.thinks[c.id] || c.writing?.thinks[picked[0]?.id ?? ''])) ?? all.find((c) => c !== picked[0]) ?? null;
  const sides = h('div', { class: 'dynamics' });
  const error = h('p', { class: 'error', role: 'alert' });
  const side = (a: SavedCharacter, b: SavedCharacter) => {
    const t: Thought | undefined = a.writing?.thinks[b.id];
    return h('section', {}, h('h2', {}, `What ${a.name} thinks of ${b.name}`),
      !t && h('p', { class: 'dim' }, `Not set yet. Claude decides it before the first game with both of them in it${a.writing ? '' : `, together with everything else about ${a.name}`}.`),
      t && a.writing!.version < SINCE.thinks && h('p', { class: 'dim' }, 'This will be decided anew before their next game, because its meaning has changed.'),
      h('div', { class: 'stats' }, ...VIEWS.map((k) => row(...VIEW_NAMES[k], t ? slider(VIEW_NAMES[k][0], t[k], [lowest(k), 100], (n) => { t[k] = n; changed.add(a); }) : null))));
  };
  const draw = () => {
    const [a, b] = picked;
    sides.replaceChildren(...(a && b && a !== b ? [side(a, b), side(b, a)] : [h('p', { class: 'dim' }, 'Pick two different characters.')]));
  };
  const chooser = (i: 0 | 1) => {
    const img = h('img', { src: picked[i] ? portraitOf(picked[i]!) : '', alt: '' });
    const el = h('select', { 'aria-label': i ? 'Second character' : 'First character', onchange: () => {
      picked[i] = all.find((c) => c.id === el.value)!;
      img.src = portraitOf(picked[i]!);
      draw();
    } }, ...all.map((c) => h('option', { value: c.id }, c.name)));
    if (picked[i]) el.value = picked[i]!.id;
    return h('div', { class: 'chooser' }, img, el);
  };
  const save = async () => {
    try {
      for (const c of changed) await put('characters', c);
      back();
    } catch (e) {
      error.textContent = `Couldn't save: ${(e as Error)?.message ?? 'storage failed'}`;
    }
  };
  if (all.length > 1) draw();
  show(h('main', { class: 'page wide' }, h('h1', {}, 'Character dynamics'),
    h('p', { class: 'dim' }, 'What two people make of each other when a game begins. These are beliefs, so they can be wrong. Changes count for new games, and games you have already started stay as they are.'),
    ...(all.length > 1 ? [h('div', { class: 'choosers' }, chooser(0), h('span', {}, 'and'), chooser(1)), sides] : [h('p', {}, 'You need at least two characters for this.')]),
    h('footer', {}, all.length > 1 && button('Save', () => void save(), 'primary'),
      button(all.length > 1 ? 'Cancel' : 'Back', () => { if (!changed.size || window.confirm('Discard your changes?')) back(); }), error)));
  window.scrollTo(0, 0);
}
