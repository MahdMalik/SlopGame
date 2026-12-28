import { ACTIONS, ACTION_NAMES, bind, defaults, keyName, loadSettings, saveSettings } from '../input.ts';
import type { Action } from '../input.ts';
import { button, h } from './dom.ts';

/** The controls page. Used from the main menu and from the pause screen. Changes save right away. */
export function controlsView(done: () => void): HTMLElement {
  let settings = loadSettings();
  let stop: (() => void) | null = null; // cancels the key capture in progress
  const table = h('div', { class: 'keys' });
  const status = h('p', { role: 'status' });

  function capture(action: Action, index: 0 | 1, el: HTMLButtonElement) {
    stop?.();
    el.textContent = 'Press a key';
    el.classList.add('primary');
    status.textContent = 'Press a key or mouse button. Esc cancels, Backspace clears.';
    const off = new AbortController();
    const opts = { capture: true, signal: off.signal };
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const finish = (code: string | null) => {
      stop?.();
      if (code === null) return;
      const lost = bind(settings, action, index, code);
      saveSettings(settings);
      draw();
      status.textContent = lost ? `${keyName(code)} was taken from "${ACTIONS[lost]}".` : '';
      table.querySelector<HTMLButtonElement>(`[data-key="${action}${index}"]`)?.focus();
    };
    stop = () => {
      stop = null;
      off.abort();
      status.textContent = '';
      draw();
    };
    window.addEventListener('keydown', (e) => {
      swallow(e);
      if (!e.repeat) finish(e.code === 'Escape' ? null : e.code === 'Backspace' ? '' : e.code);
    }, opts);
    window.addEventListener('mousedown', (e) => {
      swallow(e);
      const code = `Mouse${e.button}`;
      // The click that ends this mousedown would otherwise press whatever is under the cursor.
      const eat = new AbortController();
      for (const type of ['click', 'auxclick', 'contextmenu', 'mouseup']) {
        window.addEventListener(type, (ev) => {
          swallow(ev);
          if (type === 'mouseup') setTimeout(() => eat.abort(), 50);
        }, { capture: true, signal: eat.signal });
      }
      finish(code);
    }, opts);
  }

  function draw() {
    table.replaceChildren(
      h('strong', {}, 'Action'), h('strong', {}, 'Main'), h('strong', {}, 'Alternate'),
      ...ACTION_NAMES.flatMap((a) => [
        h('span', {}, ACTIONS[a]),
        ...([0, 1] as const).map((i) => {
          const code = settings.keys[a][i];
          const el = button(keyName(code), () => capture(a, i, el), code ? '' : 'unset');
          el.dataset.key = `${a}${i}`;
          el.setAttribute('aria-label', `${ACTIONS[a]}, ${i ? 'alternate' : 'main'}: ${keyName(code)}`);
          return el;
        }),
      ]));
    aim.value = settings.aim;
  }

  const aim = h('select', {
    onchange: () => {
      settings.aim = aim.value === 'keys' ? 'keys' : 'mouse';
      saveSettings(settings);
    },
  }, h('option', { value: 'mouse' }, 'Mouse cursor'), h('option', { value: 'keys' }, 'Keys (the four Aim keys below)'));
  draw();

  return h('div', { class: 'controls' },
    h('h1', {}, 'Controls'),
    h('label', {}, 'Aim with', aim),
    table,
    h('footer', {},
      button('Back', () => { stop?.(); done(); }, 'primary'),
      button('Reset to defaults', () => {
        stop?.();
        settings = defaults();
        saveSettings(settings);
        draw();
        status.textContent = 'Controls reset.';
      }),
      status));
}
