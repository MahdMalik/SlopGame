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

export const button = (label: string, onclick: () => void, cls = '') =>
  h('button', { type: 'button', class: cls, onclick }, label);
