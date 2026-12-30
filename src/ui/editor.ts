import { dropUnusedSongs, list, put, putSong } from '../data/storage.ts';
import { BIOMES, BIOME_IDS, CROSSINGS, MAX_BIOMES, MIN_BIOMES, PLACES, defaultWorld, secondsAcross } from '../world/biomes.ts';
import type { MusicId, PlaceId } from '../world/biomes.ts';
import { copyOf, drawCast, isBlank, refresh, unsaved } from '../data/cast.ts';
import { portraitOf } from '../data/portraits.ts';
import { MAX_CONTESTANTS, MAX_OTHERS, ROLES, hostsOf, newId, newOutsider } from '../data/types.ts';
import type { Character, Config, Role, SavedCharacter } from '../data/types.ts';
import { button, h, show } from './dom.ts';
import { byName, charactersView } from './characters.ts';

const MAX_SONG = 20 * 1024 * 1024;

type Zone = 'play' | 'other';
const DRAG = 'application/x-slopgame-character';

export function editConfig(original: Config, back: () => void) {
  const config = structuredClone(original);
  let dirty = false;
  const touch = () => { dirty = true; };
  const error = h('p', { class: 'error', role: 'alert' });
  const contestants = h('section', { class: 'zone' });
  const others = h('section', { class: 'zone' });
  const people = h('div', { class: 'cast' });
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search characters', oninput: () => drawShelf() });
  const status = h('p', { class: 'dim', role: 'status' });
  const say = (text: string) => { status.textContent = text; };
  const seen = new Map<string, number>(); // when each character was last changed
  let aim: Zone = 'play';
  // Older configs started with an empty person in every list.
  config.contestants = config.contestants.filter((c) => !isBlank(c));
  config.others = config.others.filter((c) => !isBlank(c));
  const music = h('div', { class: 'music' });
  const shelf = h('section', { class: 'shelf' });
  let pool: SavedCharacter[] = []; // the characters you keep outside of configs
  const amount = h('input', { type: 'number', min: 1, max: MAX_CONTESTANTS, value: 10, id: 'cast-size' });
  const songs = new Map<string, File>(); // picked but not saved yet

  const field = (label: string, value: string, set: (v: string) => void, opts: { rows?: number; hint?: string; max?: number } = {}) =>
    h('label', {}, label,
      h(opts.rows ? 'textarea' : 'input', {
        value, placeholder: opts.hint ?? '', ...(opts.rows ? { rows: opts.rows } : {}), maxLength: opts.max ?? 5000,
        oninput: (e: Event) => { set((e.target as HTMLInputElement).value); touch(); },
      }));

  const roleSelect = (label: string, value: Role, set: (r: Role) => void) => {
    const sel = h('select', { onchange: () => { set(sel.value as Role); touch(); } },
      ...Object.entries(ROLES).map(([k, text]) => h('option', { value: k }, text)));
    sel.value = value;
    return h('label', {}, label, sel);
  };

  const choice = (label: string, value: string, options: [string, string][], set: (v: string) => void) => {
    const sel = h('select', { onchange: () => { set(sel.value); touch(); } }, ...options.map(([v, text]) => h('option', { value: v }, text)));
    sel.value = value;
    return h('label', {}, label, sel);
  };

  function drawMusic() {
    const row = (b: MusicId, label: string) => {
      const track = config.world.music[b];
      const input = h('input', {
        type: 'file', accept: '.mp3,audio/mpeg,audio/mp3', hidden: true,
        onchange: () => {
          const file = input.files?.[0];
          if (!file) return;
          const problem = !/\.mp3$/i.test(file.name) && file.type !== 'audio/mpeg' ? 'is not an mp3.'
            : file.size > MAX_SONG ? 'is over 20 MB. Pick a smaller file.' : '';
          error.textContent = problem && `${file.name} ${problem}`;
          if (problem) return;
          const id = newId();
          songs.set(id, file);
          config.world.music[b] = { id, name: file.name };
          touch();
          drawMusic();
        },
      });
      return h('div', { class: 'track' }, h('strong', {}, label), h('span', { class: track ? '' : 'dim' }, track?.name ?? 'No music'),
        button(track ? 'Replace mp3' : 'Upload mp3', () => input.click()), input,
        track && button('Remove', () => { delete config.world.music[b]; touch(); drawMusic(); }, 'danger'));
    };
    music.replaceChildren(...BIOME_IDS.map((b) => row(b, BIOMES[b])),
      h('h2', {}, 'Special place music'),
      h('p', { class: 'dim' }, 'Without a track, a place keeps the music of its biome. The tunnels and the depths stay silent. The night dream uses the track of the tower if it has none of its own.'),
      ...(Object.keys(PLACES) as PlaceId[]).map((p) => row(p, PLACES[p])));
  }

  const listOf = (z: Zone): Character[] => (z === 'play' ? config.contestants : config.others);
  const most = (z: Zone) => (z === 'play' ? MAX_CONTESTANTS : MAX_OTHERS);
  const inCast = (id: string) => [...config.contestants, ...config.others].some((c) => c.id === id);

  /** Puts somebody into a list, from the collection or from the other list. */
  function add(id: string, to: Zone) {
    const from = (['play', 'other'] as const).find((z) => listOf(z).some((c) => c.id === id));
    if (from === to) return;
    if (listOf(to).length >= most(to)) return say(`There is only room for ${most(to)} there.`);
    const c = from ? listOf(from).find((x) => x.id === id) : pool.find((x) => x.id === id);
    if (!c) return;
    if (from) take(id);
    if (to === 'play') config.contestants.push(copyOf(c));
    else config.others.push({ ...newOutsider(hostsOf(config).length ? 'friendly' : 'mastermind'), ...copyOf(c) });
    changed(`${c.name} is in.`);
  }
  const take = (id: string) => {
    config.contestants = config.contestants.filter((c) => c.id !== id);
    config.others = config.others.filter((c) => c.id !== id);
  };
  const out = (c: Character) => {
    if (!pool.some((p) => p.id === c.id) && !window.confirm(`${c.name} isn't in your characters, and would be gone. Take them out?`)) return;
    take(c.id);
    changed(`${c.name} is out.`);
  };
  const changed = (text: string) => {
    touch();
    draw();
    say(text);
  };

  const drag = (id: string) => ({
    draggable: true,
    ondragstart: (e: DragEvent) => { e.dataTransfer!.setData(DRAG, id); e.dataTransfer!.effectAllowed = 'move'; },
  });
  /** Lets somebody be dropped on a part of the page. */
  function target(el: HTMLElement, drop: (id: string) => void) {
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes(DRAG)) return;
      e.preventDefault();
      el.classList.add('over');
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove('over'); });
    el.addEventListener('drop', (e) => {
      el.classList.remove('over');
      const id = e.dataTransfer?.getData(DRAG);
      if (!id) return;
      e.preventDefault();
      drop(id);
    });
  }
  target(contestants, (id) => add(id, 'play'));
  target(others, (id) => add(id, 'other'));
  target(shelf, (id) => { const c = [...config.contestants, ...config.others].find((x) => x.id === id); if (c) out(c); });

  function randomCast() {
    const n = Math.round(Number(amount.value));
    if (!(n >= 1 && n <= MAX_CONTESTANTS)) return say(`Pick a number from 1 to ${MAX_CONTESTANTS}.`);
    const lost = config.contestants.filter((c) => !pool.some((p) => p.id === c.id));
    if (lost.length && !window.confirm(`This replaces the contestants. ${lost.map((c) => c.name).join(', ')} ${lost.length > 1 ? 'aren\'t' : 'isn\'t'} in your characters and would be gone. Go on?`)) return;
    const cast = drawCast(pool, n, config.others.map((o) => o.id));
    if (!cast.length) return say('There is nobody to pick from yet.');
    config.contestants = cast;
    changed(cast.length < n ? `You only have ${cast.length} to pick from, so all of them are in.` : 'A new cast is in.');
  }

  const chip = (c: Character, ...extra: Node[]) => h('div', { class: 'chip', title: c.description, ...drag(c.id) },
    h('img', { src: portraitOf(c), alt: '', draggable: false }), h('strong', {}, c.name || 'No name'), ...extra,
    h('button', { type: 'button', class: 'x', 'aria-label': `Take out ${c.name}`, onclick: () => out(c) }, '\u00d7'));

  /** The heading of a list. Clicking it decides where a click in the collection puts somebody. */
  const heading = (z: Zone, text: string) => h('button', { type: 'button', class: 'aim', 'aria-pressed': String(aim === z), onclick: () => { aim = z; draw(); } },
    h('h2', {}, `${text} (${listOf(z).length} of ${most(z)})`), h('span', { class: 'dim' }, aim === z ? 'A click adds here' : 'Click to add here instead'));

  function drawShelf() {
    const free = pool.filter((c) => !inCast(c.id) && c.name.toLowerCase().includes(search.value.trim().toLowerCase()));
    people.replaceChildren(...free.map((c) => h('button', { type: 'button', class: 'pick', title: c.description, onclick: () => add(c.id, aim), ...drag(c.id) },
      h('img', { src: portraitOf(c), alt: '', draggable: false }), c.name)));
    if (!free.length) people.append(h('p', { class: 'dim' }, !pool.length ? 'You have no characters yet. Make some first, then drag them over.' : search.value.trim() ? 'Nobody with that name is left.' : 'Everybody is in.'));
  }

  function draw() {
    drawShelf();
    const strays = unsaved([config], pool);
    contestants.replaceChildren(heading('play', 'Contestants'),
      h('div', { class: 'chips' }, ...config.contestants.map((c) => chip(c)), !config.contestants.length && h('p', { class: 'dim' }, 'Drag people here.')),
      strays.length > 0 && button(`Keep ${strays.length} from this config in Characters`, async () => {
        try {
          for (const c of strays) await put('characters', c);
          await reload();
          say('They are in your characters now.');
        } catch (e) {
          say(`Couldn't save: ${(e as Error)?.message ?? 'storage failed'}`);
        }
      }) || '');
    others.replaceChildren(heading('other', 'Behind the game'),
      h('p', { class: 'dim' }, 'They don\'t take part. The appearance role is how they act, and the true role is what they are really up to. At least one has to appear as a mastermind, to host the opening.'),
      h('div', { class: 'chips' }, ...config.others.map((c) => chip(c, h('div', { class: 'roles' },
        roleSelect('Appears as', c.appearanceRole, (r) => { c.appearanceRole = r; }),
        roleSelect('Really is', c.trueRole, (r) => { c.trueRole = r; })))), !config.others.length && h('p', { class: 'dim' }, 'Drag people here.')));
  }

  const reload = async () => {
    pool = (await list('characters')).sort(byName);
    // Somebody who was changed in the meantime is changed here, too.
    for (const p of pool) if (seen.has(p.id) && p.updatedAt > seen.get(p.id)!) refresh([config], p);
    for (const p of pool) seen.set(p.id, p.updatedAt);
    draw();
  };

  async function save() {
    const everyone = [...config.contestants, ...config.others];
    const problem = !config.name.trim() ? 'Give the config a name.'
      : !config.contestants.length ? 'Add at least one contestant.'
        : everyone.some((c) => !c.name.trim()) ? 'Somebody in it has no name. Take them out, or name them under Characters.'
          : !hostsOf(config).length ? 'Somebody behind the game has to appear as a mastermind. They host the opening.' : '';
    error.textContent = problem;
    if (problem) return;
    try {
      const used = new Set(Object.values(config.world.music).map((t) => t.id));
      for (const [id, file] of songs) if (used.has(id)) await putSong(id, new Blob([file], { type: 'audio/mpeg' }));
      await put('configs', config);
      await dropUnusedSongs();
      back();
    } catch (e) {
      error.textContent = `Couldn't save: ${(e as Error)?.message ?? 'storage failed'}`;
    }
  }

  shelf.append(h('h2', {}, 'Your characters'), search, people,
    button('Make or change characters', () => {
      const y = window.scrollY;
      void charactersView(() => {
        show(page);
        window.scrollTo(0, y);
        void reload();
      }, 'Back to the config');
    }));
  draw();
  void reload();
  drawMusic();
  const page = h('main', { class: 'page wide' },
    h('h1', {}, original.updatedAt ? 'Edit config' : 'New config'),
    field('Config name', config.name, (v) => { config.name = v; }, { max: 60 }),
    h('div', { class: 'random' }, h('label', { for: 'cast-size' }, 'Random cast of'), amount, button('Pick for me', randomCast), status),
    h('div', { class: 'casting' }, shelf, h('div', { class: 'zones' }, contestants, others)),
    h('h2', {}, 'World'),
    choice('Number of biomes', String(config.world.biomes ?? ''), [
      ['9', '9: one of each'], ['', 'Random: 9 to 12'],
      ...Array.from({ length: MAX_BIOMES - MIN_BIOMES + 1 }, (_, i) => i + MIN_BIOMES).filter((n) => n !== 9).map((n): [string, string] => [String(n), String(n)]),
    ], (v) => { config.world.biomes = v ? Number(v) : null; }),
    choice('Biome size', String(config.world.crossing), CROSSINGS.map((s) => [String(s), `${secondsAcross(s)} seconds to walk across${s === defaultWorld().crossing ? ' (normal)' : ''}`]),
      (v) => { config.world.crossing = Number(v); }),
    h('p', { class: 'dim' }, 'The grasslands are always there, once. With fewer than 9 biomes, which others appear is random. With more than 9, some repeat.'),
    field('Location details', config.location, (v) => { config.location = v; },
      { rows: 4, hint: 'A cursed fishing town with a lighthouse and too many fog horns' }),
    field('Special instructions', config.instructions, (v) => { config.instructions = v; },
      { rows: 5, hint: 'Otto loses his mind on day 3. Mara and Ivy team up. The church burns down on day 5.' }),
    h('h2', {}, 'Biome music'),
    music,
    h('footer', {}, button('Save config', () => void save(), 'primary'),
      button('Cancel', () => { if (!dirty || window.confirm('Discard your changes?')) back(); }), error));
  show(page);
  window.scrollTo(0, 0);
}
