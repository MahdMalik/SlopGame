// The characters you keep: the one place where people are made and changed. Configs only pick from them.
import { list, put, remove } from '../data/storage.ts';
import { portraitOf } from '../data/portraits.ts';
import { refresh, unsaved } from '../data/cast.ts';
import { newCharacter } from '../data/types.ts';
import type { SavedCharacter } from '../data/types.ts';
import { button, h, show } from './dom.ts';
import { exportButton, importButton } from './files.ts';
import { personForm } from './person.ts';
import { dynamicsView, statsForm } from './stats.ts';

export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export async function charactersView(back: () => void, leave = 'Back') {
  const again = () => charactersView(back, leave);
  const [all, configs] = await Promise.all([list('characters'), list('configs')]);
  all.sort(byName);
  const more = unsaved(configs, all);
  const grid = h('div', { class: 'roster' });
  const draw = (search = '') => {
    const found = all.filter((c) => `${c.name} ${c.description}`.toLowerCase().includes(search.trim().toLowerCase()));
    grid.replaceChildren(
      h('button', { type: 'button', class: 'hero new', onclick: () => editCharacter({ ...newCharacter(), updatedAt: 0 }, again) }, h('span', { class: 'plus' }, '+'), h('strong', {}, 'New character')),
      ...found.map((c) => h('button', { type: 'button', class: 'hero', onclick: () => editCharacter(c, again) },
        h('img', { src: portraitOf(c), alt: '' }), h('strong', {}, c.name), h('span', { class: 'dim brief' }, c.description.trim() || 'No description'),
        c.writing && h('span', { class: 'ready', title: 'Claude has written for them. New games use it again.' }, 'Written'))));
  };
  draw();
  show(h('main', { class: 'page wide' },
    h('h1', {}, 'Characters'),
    h('p', { class: 'dim' }, `${all.length ? `${all.length} ${all.length === 1 ? 'person' : 'people'}, ${all.filter((c) => c.writing).length} written by Claude. ` : ''}Everybody who can be in a game is made here, and a config picks from them. What Claude writes for somebody in a game stays with them for the next one.`),
    all.length > 8 && h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search characters', oninput: (e: Event) => draw((e.target as HTMLInputElement).value) }),
    grid,
    h('footer', {},
      button(leave, back, leave === 'Back' ? '' : 'primary'),
      more.length > 0 && button(`Add ${more.length} from my configs`, async () => {
        for (const c of more) await put('characters', c);
        await again();
      }),
      all.length > 1 && button('Character dynamics', () => void dynamicsView(again)),
      ...importButton('character', again))));
  window.scrollTo(0, 0);
}

function editCharacter(original: SavedCharacter, back: () => void) {
  const c = structuredClone(original);
  const known = original.updatedAt > 0;
  let dirty = false;
  const error = h('p', { class: 'error', role: 'alert' });
  const save = async () => {
    error.textContent = c.name.trim() ? '' : 'Give the character a name.';
    if (error.textContent) return;
    const changed = c.name.trim() !== original.name.trim() || c.description.trim() !== original.description.trim();
    if (c.writing && changed && !window.confirm(`Claude wrote for ${original.name} before you changed them. Keep using it?\n\nOK keeps it. Cancel lets Claude write it anew in the next game, and what the others think of them.`)) delete c.writing;
    try {
      await put('characters', c);
      // Whoever starts over is somebody new to the others as well.
      if (original.writing && !c.writing) {
        for (const o of await list('characters')) if (o.writing?.thinks?.[c.id]) {
          delete o.writing.thinks[c.id];
          await put('characters', o);
        }
      }
      for (const k of refresh(await list('configs'), c)) await put('configs', k);
      back();
    } catch (e) {
      error.textContent = `Couldn't save: ${(e as Error)?.message ?? 'storage failed'}`;
    }
  };
  const written = h('section', { class: 'written' });
  const drawWritten = () => {
    written.replaceChildren(h('h2', {}, 'Written by Claude'), h('p', { class: 'dim' }, c.writing
      ? 'How they talk, fight and break is kept, so new games don\'t have to ask Claude for it.' : 'Nothing yet. The first game they are in asks Claude, and keeps the answer here.'));
    if (known) written.append(h('p', { class: 'dim' }, 'If Claude got something wrong, correct it here. Whatever isn\'t set yet is asked for before their next new game.'), statsForm(c.writing, () => { dirty = true; }));
    written.append(button(`What they and others think of each other`, () => {
      if (!dirty || window.confirm('Discard your changes to this character?')) void dynamicsView(back, c.id);
    }));
    if (c.writing) written.append(button('Forget it all, and write anew next time', () => { delete c.writing; dirty = true; drawWritten(); }));
  };
  drawWritten();
  show(h('main', { class: 'page big' }, h('h1', {}, known ? original.name : 'New character'),
    personForm(c, { touch: () => { dirty = true; }, error }),
    known && written,
    h('p', { class: 'dim' }, 'Changes also reach the configs that use this character. Games you have already started stay as they are.'),
    h('footer', {}, button('Save character', () => void save(), 'primary'),
      button('Cancel', () => { if (!dirty || window.confirm('Discard your changes?')) back(); }),
      known && exportButton('character', original),
      known && button('Delete', () => {
        if (window.confirm(`Delete "${original.name}"? This can't be undone. Configs that use them keep their copy.`)) void remove('characters', c.id).then(back);
      }, 'danger'), error)));
  window.scrollTo(0, 0);
}
