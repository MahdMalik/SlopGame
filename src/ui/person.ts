// The form for one character: picture, name and description.
import { importPortrait, portraitOf } from '../data/portraits.ts';
import type { Character } from '../data/types.ts';
import { h } from './dom.ts';

export function personForm(c: Character, opts: { touch: () => void; error: HTMLElement; extra?: Node[]; actions?: Node[] }): HTMLElement {
  const { touch, error } = opts;
  const img = h('img', { src: portraitOf(c), alt: 'Portrait' });
  const upload = h('input', {
    type: 'file', accept: 'image/*',
    onchange: async () => {
      const file = upload.files?.[0];
      if (!file) return;
      try {
        c.image = await importPortrait(file);
        img.src = c.image;
        error.textContent = '';
        touch();
      } catch (e) {
        error.textContent = (e as Error).message;
      }
    },
  });
  const name = h('input', {
    value: c.name, maxLength: 40,
    oninput: () => {
      c.name = name.value;
      if (!c.image) img.src = portraitOf(c);
      touch();
    },
  });
  const description = h('textarea', { value: c.description, rows: 3, maxLength: 5000, oninput: () => { c.description = description.value; touch(); } });
  return h('section', { class: 'person' },
    h('label', { class: 'portrait', title: 'Upload a picture' }, img, h('span', {}, 'Upload picture'), upload),
    h('div', { class: 'grow' }, h('label', {}, 'Name', name), h('label', {}, 'Personality and description', description), ...(opts.extra ?? []),
      !!opts.actions?.length && h('div', { class: 'actions' }, ...opts.actions)));
}
