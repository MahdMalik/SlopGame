import { dropUnusedSongs, put, putSong } from '../data/storage.ts';
import { BIOMES, BIOME_IDS, CROSSINGS, MAX_BIOMES, MIN_BIOMES, PLACES, defaultWorld, secondsAcross } from '../world/biomes.ts';
import type { MusicId, PlaceId } from '../world/biomes.ts';
import { importPortrait, portraitOf } from '../data/portraits.ts';
import { MAX_CONTESTANTS, MAX_OTHERS, ROLES, hostsOf, newCharacter, newId, newOutsider } from '../data/types.ts';
import type { Character, Config, Role } from '../data/types.ts';
import { button, h, show } from './dom.ts';

const MAX_SONG = 20 * 1024 * 1024;

export function editConfig(original: Config, back: () => void) {
  const config = structuredClone(original);
  let dirty = false;
  const touch = () => { dirty = true; };
  const error = h('p', { class: 'error', role: 'alert' });
  const contestants = h('div', { class: 'people' });
  const others = h('div', { class: 'people' });
  const music = h('div', { class: 'music' });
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

  function person(c: Character, removeIt: () => void, extra: Node[] = []) {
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
    return h('section', { class: 'person' },
      h('label', { class: 'portrait', title: 'Upload a picture' }, img, h('span', {}, 'Upload picture'), upload),
      h('div', { class: 'grow' },
        field('Name', c.name, (v) => {
          c.name = v;
          if (!c.image) img.src = portraitOf(c);
        }, { max: 40 }),
        field('Personality and description', c.description, (v) => { c.description = v; }, { rows: 3 }),
        ...extra),
      button('Remove', () => { removeIt(); touch(); draw(); }, 'danger'));
  }

  function draw() {
    const drop = (from: Character[], c: Character) => () => { from.splice(from.indexOf(c), 1); };
    contestants.replaceChildren(
      h('h2', {}, `Contestants (${config.contestants.length} of ${MAX_CONTESTANTS})`),
      ...config.contestants.map((c) => person(c, drop(config.contestants, c))));
    if (config.contestants.length < MAX_CONTESTANTS) {
      contestants.append(button('Add contestant', () => { config.contestants.push(newCharacter()); touch(); draw(); }));
    }
    others.replaceChildren(
      h('h2', {}, `Other characters (${config.others.length} of ${MAX_OTHERS})`),
      h('p', { class: 'dim' }, 'They are not part of the battle royale. The appearance role is how they act. The true role is what they are really up to. At least one needs the mastermind appearance role, because they host the opening.'),
      ...config.others.map((c) => person(c, drop(config.others, c), [
        roleSelect('Appearance role', c.appearanceRole, (r) => { c.appearanceRole = r; }),
        roleSelect('True role', c.trueRole, (r) => { c.trueRole = r; }),
      ])));
    if (config.others.length < MAX_OTHERS) {
      others.append(button('Add character', () => {
        config.others.push(newOutsider());
        touch();
        draw();
      }));
    }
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
