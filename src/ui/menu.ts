import { list, put, remove } from '../data/storage.ts';
import { portraitOf, tungGodPortrait } from '../data/portraits.ts';
import { clockText, newCharacter, newConfig, newId, newOutsider, SPECTATOR } from '../data/types.ts';
import type { Config, Save } from '../data/types.ts';
import { button, h, show } from './dom.ts';
import { controlsView } from './controls.ts';
import { endingView } from './ending.ts';
import { unsaved, withWritings } from '../data/cast.ts';
import { charactersView } from './characters.ts';
import { editConfig } from './editor.ts';
import { exportButton, importButton } from './files.ts';

let startGame: (save: Save) => void;
export function initMenu(start: (save: Save) => void) {
  startGame = start;
  mainMenu();
}

const page = (title: string, ...body: (Node | false)[]) => {
  show(h('main', { class: 'page' }, h('h1', {}, title), ...body));
  window.scrollTo(0, 0);
};

export function mainMenu() {
  const crowd = h('span', { class: 'crowd' });
  const amount = h('span', { class: 'dim' }, 'Make the people who play');
  void list('characters').then((all) => {
    if (!all.length) return;
    amount.textContent = `${all.length} in your collection`;
    crowd.replaceChildren(...all.slice(0, 7).map((c) => h('img', { src: portraitOf(c), alt: '' })));
  });
  show(
    h('main', { class: 'title' },
      h('h1', {}, 'SLOPGAME'),
      h('p', {}, 'Seven days. Four survivors. One Tung God.'),
      h('nav', {},
        button('Create game', createGame, 'primary'),
        button('Load game', loadGame),
        h('button', { type: 'button', class: 'roster-link', onclick: () => void charactersView(mainMenu) }, crowd, h('strong', {}, 'Characters'), amount),
        button('Configs', () => configs()),
        button('Controls', () => show(h('main', { class: 'page' }, controlsView(mainMenu)))))),
  );
}

function sampleConfig(): Config {
  const c = newConfig();
  c.name = 'Sample cast';
  c.location = 'A foggy village in a pine valley, with a church, a market and a mine.';
  c.contestants = [
    ['Mara', 'Calm and practical. Would rather hide than fight.'],
    ['Jonas', 'Loud, brave and bad at plans.'],
    ['Ivy', 'Polite to your face. Keeps a list.'],
    ['Bram', 'Retired boxer who misses it.'],
    ['Suki', 'Treats everything like a game she can win.'],
    ['Otto', 'Scared of everyone, which makes him dangerous.'],
  ].map(([name, description]) => ({ ...newCharacter(), name, description }));
  c.others = [
    { ...newOutsider('mastermind'), name: 'The Tung God', description: 'A wooden god with a bat. Loves drama.', image: tungGodPortrait() },
    { ...newOutsider(), name: 'Father Elm', description: 'Offers tea to every contestant.', trueRole: 'mastermind' },
  ];
  return c;
}

async function addSample() {
  const c = sampleConfig();
  for (const p of unsaved([c], await list('characters'))) await put('characters', p);
  await put('configs', c);
}

function confirmDelete(what: string, store: 'configs' | 'saves', id: string, then: () => void) {
  if (window.confirm(`Delete "${what}"? This can't be undone.`)) void remove(store, id).then(then);
}

const faces = (c: Config) =>
  h('div', { class: 'faces' }, ...c.contestants.slice(0, 8).map((p) => h('img', { src: portraitOf(p), alt: p.name, title: p.name })),
    c.contestants.length > 8 && h('span', {}, `+${c.contestants.length - 8}`));

function configCard(c: Config, back: () => void, pick?: () => void) {
  return h('article', { class: 'card' },
    h('div', { class: 'grow' }, h('h2', {}, c.name),
      h('p', {}, `${c.contestants.length} contestants, ${c.others.length} others`), faces(c)),
    h('div', { class: 'actions' },
      pick && button('Use this', pick, 'primary'),
      button('View or edit', () => editConfig(c, back)),
      !pick && exportButton('config', c),
      !pick && button('Delete', () => confirmDelete(c.name, 'configs', c.id, back), 'danger')));
}

async function configs() {
  const all = await list('configs');
  page('Configs',
    ...all.map((c) => configCard(c, configs)),
    !all.length && h('p', {}, 'No configs yet. Make one, or start from the sample cast.'),
    h('footer', {},
      button('New config', () => editConfig(newConfig(), configs), 'primary'),
      button('Add sample cast', () => void addSample().then(configs)),
      ...importButton('config', configs),
      button('Back', mainMenu)));
}

async function createGame() {
  const all = await list('configs');
  page('Pick a config',
    ...all.map((c) => configCard(c, createGame, () => pickPlayer(c))),
    !all.length && h('p', {}, 'You need a config first. Make one, or start from the sample cast.'),
    h('footer', {},
      button('New config', () => editConfig(newConfig(), createGame), all.length ? '' : 'primary'),
      button('Add sample cast', () => void addSample().then(createGame)),
      button('Back', mainMenu)));
}

function pickPlayer(config: Config) {
  const name = h('input', { value: config.name, maxLength: 60, id: 'save-name' });
  const items = h('input', { type: 'checkbox', checked: true, disabled: true });
  const spawner = h('input', { type: 'checkbox', disabled: true });
  const cheats = h('input', { type: 'checkbox', onchange: () => { items.disabled = spawner.disabled = !cheats.checked; } });
  let begun = false; // a double click must not start two games
  const begin = async (playerId: string) => {
    if (begun) return;
    begun = true;
    const save: Save = {
      id: newId(), name: name.value.trim() || config.name, config: { ...structuredClone(config), contestants: withWritings(config.contestants, await list('characters')) }, playerId,
      seed: Math.floor(Math.random() * 2 ** 31), seenIntro: false, now: null, dayStart: null,
      cheats: cheats.checked, startItems: cheats.checked && items.checked, spawner: cheats.checked && spawner.checked, updatedAt: 0,
    };
    try {
      await put('saves', save);
    } catch (e) {
      begun = false;
      return window.alert(`Couldn't save: ${(e as Error)?.message ?? 'storage failed'}`);
    }
    startGame(save);
  };
  page('Who are you?',
    h('label', { for: 'save-name' }, 'Save name', name),
    h('label', { class: 'check' }, cheats, 'Cheats: full heal, super speed, skipping days and jumping on the map. You can only choose this now'),
    h('label', { class: 'check sub' }, items, 'Starting items: every weapon and some supplies in a ring around the start'),
    h('label', { class: 'check sub' }, spawner, 'Enemy spawner: enemies keep appearing near you'),
    h('div', { class: 'cast' }, ...config.contestants.map((c) =>
      h('button', {
        type: 'button', class: 'pick', title: c.description,
        onclick: () => void begin(c.id),
      }, h('img', { src: portraitOf(c), alt: '' }), c.name))),
    h('footer', {}, button('Nobody, just spectate', () => void begin(SPECTATOR)), button('Back', createGame)));
}

async function loadGame() {
  const all = await list('saves');
  page('Load game',
    ...all.map((s) => {
      const me = s.config.contestants.find((c) => c.id === s.playerId);
      return h('article', { class: 'card' },
        h('img', { class: 'face', src: portraitOf(me ?? s.config.contestants[0]), alt: '' }),
        h('div', { class: 'grow' }, h('h2', {}, s.name),
          h('p', {}, `${me?.name ?? 'Spectating'}, ${s.now ? `day ${s.now.day}, ${clockText(s.now.minutes)}` : 'not started'}`),
          h('p', { class: 'dim' }, `Saved ${new Date(s.updatedAt).toLocaleString()}`)),
        h('div', { class: 'actions' },
          button('Load', () => startGame(s), 'primary'),
          s.ending && button('Read the ending', () => {
            show(endingView({ ending: s.ending!, config: s.config, player: s.playerId, changed: () => void put('saves', s), buttons: () => [button('Back', () => void loadGame())] }));
          }),
          exportButton('save', s),
          button('Delete', () => confirmDelete(s.name, 'saves', s.id, loadGame), 'danger')));
    }),
    !all.length && h('p', {}, 'No saves yet.'),
    h('footer', {}, ...importButton('save', loadGame), button('Back', mainMenu)));
}
