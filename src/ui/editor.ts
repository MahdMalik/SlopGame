import { dropUnusedSongs, list, put, putSong } from '../data/storage.ts';
import { BIOMES, BIOME_IDS, CROSSINGS, MAX_BIOMES, MIN_BIOMES, PLACES, defaultWorld, secondsAcross } from '../world/biomes.ts';
import type { MusicId, PlaceId } from '../world/biomes.ts';
import { copyOf, drawCast, isBlank } from '../data/cast.ts';
import { portraitOf } from '../data/portraits.ts';
import { MAX_CONTESTANTS, MAX_OTHERS, ROLES, hostsOf, newCharacter, newId, newOutsider } from '../data/types.ts';
import type { Character, Config, Outsider, Role, SavedCharacter } from '../data/types.ts';
import { button, h, show } from './dom.ts';
import { personForm } from './person.ts';

const MAX_SONG = 20 * 1024 * 1024;

export function editConfig(original: Config, back: () => void) {
  const config = structuredClone(original);
  let dirty = false;
  const touch = () => { dirty = true; };
  const error = h('p', { class: 'error', role: 'alert' });
  const contestants = h('div', { class: 'people' });
  const others = h('div', { class: 'people' });
  const music = h('div', { class: 'music' });
  let pool: SavedCharacter[] = []; // the characters you keep outside of configs
  let picking: Character[] | null = null; // the list somebody saved is being added to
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

  const taken = () => [...config.contestants, ...config.others].map((c) => c.id);

  function person(c: Character, from: Character[], extra: Node[] = []) {
    const status = h('span', { class: 'dim', role: 'status' });
    const known = pool.some((p) => p.id === c.id);
    const keep = button(known ? 'Update in my characters' : 'Save to my characters', async () => {
      if (!c.name.trim()) {
        status.textContent = 'Give them a name first.';
        return;
      }
      try {
        const saved = { ...copyOf(c), updatedAt: 0 };
        await put('characters', saved);
        pool = [saved, ...pool.filter((p) => p.id !== c.id)];
        keep.textContent = 'Update in my characters';
        status.textContent = 'Saved.';
        size();
      } catch (e) {
        status.textContent = `Couldn't save: ${(e as Error)?.message ?? 'storage failed'}`;
      }
    });
    return personForm(c, {
      touch: () => { touch(); status.textContent = ''; }, error, extra,
      actions: [keep, button('Remove', () => { from.splice(from.indexOf(c), 1); touch(); draw(); }, 'danger'), status],
    });
  }

  /** Everybody you saved who isn't in this config yet. One click adds them. */
  function picker(to: Character[], full: boolean, wrap: (c: Character) => Character): Node[] {
    if (picking !== to || full) return full ? [] : [button('Add from my characters', () => { picking = to; draw(); })];
    const free = pool.filter((c) => !taken().includes(c.id));
    return [h('div', { class: 'picker' },
      h('p', { class: 'dim' }, free.length ? 'Click somebody to add them.' : pool.length ? 'Everybody you saved is already in this config.' : 'You have no saved characters yet. Save one with the button below their description, or make them under Characters in the main menu.'),
      free.length > 0 && h('div', { class: 'cast' }, ...free.map((c) => h('button', {
        type: 'button', class: 'pick', title: c.description,
        onclick: () => {
          to.splice(0, to.length, ...to.filter((x) => !isBlank(x) || to === config.others), wrap(copyOf(c)));
          touch();
          draw();
        },
      }, h('img', { src: portraitOf(c), alt: '' }), c.name))),
      button('Done', () => { picking = null; draw(); }))];
  }

  const free = () => pool.filter((c) => !config.others.some((o) => o.id === c.id)).length;
  const count = h('span', { class: 'dim', role: 'status' });
  const size = () => { count.textContent = `${free()} saved to pick from`; };
  function randomCast() {
    const n = Math.round(Number(amount.value));
    if (!(n >= 1 && n <= MAX_CONTESTANTS)) {
      count.textContent = `Pick a number from 1 to ${MAX_CONTESTANTS}.`;
      return;
    }
    const lost = config.contestants.filter((c) => !isBlank(c) && !pool.some((p) => p.id === c.id));
    if (lost.length && !window.confirm(`This replaces the contestants below. ${lost.map((c) => c.name.trim() || 'Somebody without a name').join(', ')} ${lost.length > 1 ? 'aren\'t' : 'isn\'t'} in your characters and would be gone. Go on?`)) return;
    const cast = drawCast(pool, n, config.others.map((o) => o.id));
    if (!cast.length) {
      count.textContent = 'You have no saved characters to pick from yet.';
      return;
    }
    config.contestants.splice(0, config.contestants.length, ...cast);
    touch();
    draw();
    if (cast.length < n) count.textContent = `You only have ${cast.length} to pick from, so all of them are in.`;
  }

  function draw() {
    contestants.replaceChildren(
      h('h2', {}, `Contestants (${config.contestants.length} of ${MAX_CONTESTANTS})`),
      h('div', { class: 'random' }, h('label', { for: 'cast-size' }, 'Random cast of'), amount, button('Pick from my characters', randomCast), count),
      h('p', { class: 'dim' }, 'This replaces the contestants below. Afterwards you can still add, change and remove people.'),
      ...config.contestants.map((c) => person(c, config.contestants)));
    size();
    const full = config.contestants.length >= MAX_CONTESTANTS;
    contestants.append(...(full ? [] : [button('Add new contestant', () => { config.contestants.push(newCharacter()); touch(); draw(); })]),
      ...picker(config.contestants, full, (c) => c));
    others.replaceChildren(
      h('h2', {}, `Other characters (${config.others.length} of ${MAX_OTHERS})`),
      h('p', { class: 'dim' }, 'They are not part of the battle royale. The appearance role is how they act. The true role is what they are really up to. At least one needs the mastermind appearance role, because they host the opening.'),
      ...config.others.map((c) => person(c, config.others, [
        roleSelect('Appearance role', c.appearanceRole, (r) => { c.appearanceRole = r; }),
        roleSelect('True role', c.trueRole, (r) => { c.trueRole = r; }),
      ])));
    const crowded = config.others.length >= MAX_OTHERS;
    others.append(...(crowded ? [] : [button('Add new character', () => { config.others.push(newOutsider()); touch(); draw(); })]),
      ...picker(config.others, crowded, (c): Outsider => ({ ...newOutsider(), ...c })));
  }

  async function save() {
    const everyone = [...config.contestants, ...config.others];
    const problem = !config.name.trim() ? 'Give the config a name.'
      : !config.contestants.length ? 'Add at least one contestant.'
        : everyone.some((c) => !c.name.trim()) ? 'Every character needs a name.'
          : !hostsOf(config).length ? 'Give at least one other character the mastermind appearance role. They host the opening.' : '';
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

  draw();
  void list('characters').then((all) => { pool = all; draw(); });
  drawMusic();
  show(h('main', { class: 'page' },
    h('h1', {}, original.updatedAt ? 'Edit config' : 'New config'),
    field('Config name', config.name, (v) => { config.name = v; }, { max: 60 }),
    contestants,
    others,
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
      button('Cancel', () => { if (!dirty || window.confirm('Discard your changes?')) back(); }), error)));
  window.scrollTo(0, 0);
}
