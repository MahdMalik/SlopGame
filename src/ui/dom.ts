type Child = Node | string | null | undefined | false;
type Props = { class?: string } & Record<string, unknown>;

/** Tiny element builder. Text always goes in as text, so names can't inject HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = String(v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

export const ui = () => document.getElementById('ui')!;
export function show(...nodes: Node[]) {
  ui().replaceChildren(...nodes);
}

/** A dialogue box at the bottom of the screen. Whoever speaks stands at its corner, if they have an uploaded picture. */
export const dialogue = (who: { name: string; image: string | null } | null | undefined, ...content: Child[]) =>
  h('div', { class: 'speaking' }, !!who?.image && h('img', { class: 'sprite', src: who.image, alt: '' }),
    h('div', { class: 'dialogue' }, h('div', { class: 'grow' }, who && h('h2', {}, who.name), ...content)));

export const button = (label: string, onclick: () => void, cls = '') =>
  h('button', { type: 'button', class: cls, onclick }, label);
