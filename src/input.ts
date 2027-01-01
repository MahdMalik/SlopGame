// Key bindings and the live state of the keys while playing.
// A binding is a KeyboardEvent.code such as "KeyW", or "Mouse0" style for mouse buttons.
export const ACTIONS = {
  up: 'Move up', left: 'Move left', down: 'Move down', right: 'Move right',
  thrust: 'Thrust, shoot, draw bow', slash: 'Slash', block: 'Block and parry', roll: 'Dash',
  pickup: 'Pick up, trade or enter', talk: 'Talk to somebody', weapon: 'Use weapon', gun: 'Use gun', swap: 'Swap weapon and gun',
  cure: 'Take a cure', medkit: 'Use a medkit', eat: 'Eat', drink: 'Drink', torch: 'Hold or put away the torch',
  grenade: 'Throw a grenade', mine: 'Lay a mine', trap: 'Set a bear trap', map: 'Map', party: 'How your group is doing',
  aimUp: 'Aim up', aimLeft: 'Aim left', aimDown: 'Aim down', aimRight: 'Aim right',
  spawner: 'Enemy spawner on or off (cheat)', heal: 'Full heal (cheat)', fast: 'Super speed on or off (cheat)', skip: 'Skip to the next morning (cheat)',
} as const;
export type Action = keyof typeof ACTIONS;
export const ACTION_NAMES = Object.keys(ACTIONS) as Action[];

/** Two keys per action. An empty string means unbound. */
type Pair = [string, string];
interface Settings {
  aim: 'mouse' | 'keys';
  keys: Record<Action, Pair>;
}

export const defaults = (): Settings => ({
  aim: 'mouse',
  keys: {
    up: ['KeyW', ''], left: ['KeyA', ''], down: ['KeyS', ''], right: ['KeyD', ''],
    thrust: ['Mouse0', 'KeyF'], slash: ['Mouse2', 'KeyR'], block: ['ShiftLeft', 'ShiftRight'], roll: ['Space', ''],
    pickup: ['KeyE', ''], talk: ['KeyB', ''], weapon: ['Digit1', ''], gun: ['Digit2', ''], swap: ['KeyQ', ''],
    cure: ['KeyC', ''], medkit: ['Digit3', ''], eat: ['KeyX', ''], drink: ['KeyZ', ''], torch: ['KeyV', ''],
    grenade: ['Digit4', ''], mine: ['Digit5', ''], trap: ['Digit6', ''], map: ['KeyM', ''], party: ['KeyP', ''],
    aimUp: ['ArrowUp', ''], aimLeft: ['ArrowLeft', ''], aimDown: ['ArrowDown', ''], aimRight: ['ArrowRight', ''],
    spawner: ['KeyT', ''], heal: ['KeyH', ''], fast: ['KeyG', ''], skip: ['KeyN', ''],
  },
});

const STORE = 'slopgame-controls';

export function loadSettings(): Settings {
  const s = defaults();
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Settings>;
    if (raw.aim === 'keys') s.aim = 'keys';
    for (const a of ACTION_NAMES) {
      const pair = raw.keys?.[a];
      if (Array.isArray(pair) && pair.length === 2 && pair.every((k) => typeof k === 'string')) s.keys[a] = pair;
    }
    // Actions added since these settings were saved don't get a key you already use for something else.
    if (raw.keys) {
      for (const a of ACTION_NAMES) {
        if (raw.keys[a]) continue;
        s.keys[a] = s.keys[a].map((k) => (ACTION_NAMES.some((b) => b !== a && raw.keys![b]?.includes(k)) ? '' : k)) as Pair;
      }
    }
  } catch {
    // Unreadable settings fall back to the defaults.
  }
  return s;
}

export const saveSettings = (s: Settings) => localStorage.setItem(STORE, JSON.stringify(s));

/** Binds a key and takes it away from any other action. Returns the action that lost it, if any. */
export function bind(s: Settings, action: Action, index: 0 | 1, code: string): Action | null {
  let lost: Action | null = null;
  for (const a of ACTION_NAMES) {
    s.keys[a].forEach((k, i) => {
      if (!code || k !== code || (a === action && i === index)) return;
      s.keys[a][i] = '';
      if (a !== action) lost = a;
    });
  }
  s.keys[action][index] = code;
  return lost;
}

export function keyName(code: string): string {
  if (!code) return 'Not set';
  if (code.startsWith('Mouse')) {
    return ['Left click', 'Middle click', 'Right click'][Number(code.slice(5))] ?? `Mouse ${Number(code.slice(5)) + 1}`;
  }
  if (code.startsWith('Arrow')) return `${code.slice(5)} arrow`;
  const side = /^(Shift|Control|Alt|Meta)(Left|Right)$/.exec(code);
  if (side) return `${side[2]} ${side[1]}`;
  return code.replace(/^(Key|Digit)/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}

export const bindingText = (s: Settings, a: Action) => s.keys[a].filter(Boolean).map(keyName).join(' or ') || 'Not set';

interface Hooks {
  active: () => boolean; // false while paused, so menus get their keys back
  press: (a: Action) => void;
  escape: () => void;
}

export class Controls {
  settings = loadSettings();
  private down = new Set<string>();
  private off = new AbortController();
  private hooks: Hooks;

  constructor(canvas: HTMLCanvasElement, hooks: Hooks) {
    this.hooks = hooks;
    const { signal } = this.off;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        if (!e.repeat) hooks.escape();
      } else this.press(e.code, e, e.repeat);
    }, { signal });
    window.addEventListener('keyup', (e) => this.down.delete(e.code), { signal });
    canvas.addEventListener('mousedown', (e) => this.press(`Mouse${e.button}`, e, false), { signal });
    window.addEventListener('mouseup', (e) => {
      if (this.down.delete(`Mouse${e.button}`)) e.preventDefault(); // stops side buttons leaving the page
    }, { signal });
    window.addEventListener('blur', () => this.release(), { signal });
  }

  private press(code: string, e: Event, repeat: boolean) {
    if (!this.hooks.active()) return;
    const actions = ACTION_NAMES.filter((a) => this.settings.keys[a].includes(code));
    if (!actions.length) return;
    e.preventDefault();
    if (repeat) return;
    this.down.add(code);
    actions.forEach((a) => this.hooks.press(a));
  }

  held(a: Action) {
    return this.settings.keys[a].some((k) => this.down.has(k));
  }

  release() {
    this.down.clear();
  }

  reload() {
    this.release();
    this.settings = loadSettings();
  }

  destroy() {
    this.off.abort();
  }
}
