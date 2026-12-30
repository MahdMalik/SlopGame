// The characters you keep. Any config can use them.
import { list, put, remove } from '../data/storage.ts';
import { portraitOf } from '../data/portraits.ts';
import { unsaved } from '../data/cast.ts';
import { newCharacter } from '../data/types.ts';
import type { SavedCharacter } from '../data/types.ts';
import { button, h, show } from './dom.ts';
import { exportButton, importButton } from './files.ts';
import { personForm } from './person.ts';

export async function charactersView(back: () => void) {
  const again = () => charactersView(back);
  const [all, configs] = await Promise.all([list('characters'), list('configs')]);
  const more = unsaved(configs, all);
  show(h('main', { class: 'page' },
    h('h1', {}, 'Characters'),
    h('p', { class: 'dim' }, 'Your collection. When you make a config, you can add anybody from here, or let the game pick a random cast. A config gets its own copy, so changing somebody here doesn\'t change configs that already use them.'),
    ...all.map((c) => h('article', { class: 'card' },
      h('img', { class: 'face', src: portraitOf(c), alt: '' }),
      h('div', { class: 'grow' }, h('h2', {}, c.name), h('p', { class: 'dim brief' }, c.description.trim() || 'No description')),
      h('div', { class: 'actions' },
        button('Edit', () => editCharacter(c, again)),
        exportButton('character', c),
        button('Delete', () => {
          if (window.confirm(`Delete "${c.name}"? This can't be undone. Configs that use them keep their copy.`)) void remove('characters', c.id).then(again);
        }, 'danger')))),
    !all.length && h('p', {}, 'No characters yet. Make one, or bring in the ones from your configs.'),
    h('footer', {},
      button('New character', () => editCharacter({ ...newCharacter(), updatedAt: 0 }, again), 'primary'),
      more.length > 0 && button(`Add ${more.length} from my configs`, async () => {
        for (const c of more) await put('characters', c);
        await again();
      }),
      ...importButton('character', again),
      button('Back', back))));
  window.scrollTo(0, 0);
}

function editCharacter(original: SavedCharacter, back: () => void) {
  const c = structuredClone(original);
  let dirty = false;
  const error = h('p', { class: 'error', role: 'alert' });
  const save = async () => {
    error.textContent = c.name.trim() ? '' : 'Give the character a name.';
    if (error.textContent) return;
    try {
      await put('characters', c);
      back();
    } catch (e) {
      error.textContent = `Couldn't save: ${(e as Error)?.message ?? 'storage failed'}`;
    }
  };
  show(h('main', { class: 'page' }, h('h1', {}, original.updatedAt ? 'Edit character' : 'New character'),
    personForm(c, { touch: () => { dirty = true; }, error }),
    h('footer', {}, button('Save character', () => void save(), 'primary'),
      button('Cancel', () => { if (!dirty || window.confirm('Discard your changes?')) back(); }), error)));
  window.scrollTo(0, 0);
}
