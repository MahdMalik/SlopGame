import { getSong, put, putSong } from '../data/storage.ts';
import { fileName, readFile, toFile } from '../data/transfer.ts';
import type { Kind, Tracks } from '../data/transfer.ts';
import type { Config, Save, SavedCharacter } from '../data/types.ts';
import { button, h } from './dom.ts';

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result as string);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

export function exportButton(kind: Kind, item: Config | Save | SavedCharacter) {
  return button('Export', async () => {
    const music = 'config' in item ? item.config.world.music : 'world' in item ? item.world.music : {};
    const tracks: Tracks = {};
    for (const t of Object.values(music)) {
      const song = await getSong(t.id);
      if (song) tracks[t.id] = await dataUrl(song);
    }
    const url = URL.createObjectURL(new Blob([toFile(kind, item, tracks)], { type: 'application/json' }));
    h('a', { href: url, download: fileName(kind, item.name) }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
}

/** The import button, its hidden file picker and a place for messages. Accepts several files at once. */
export function importButton(kind: Kind, refresh: () => Promise<void>): HTMLElement[] {
  const status = h('p', { class: 'error', role: 'alert' });
  const input = h('input', {
    type: 'file', accept: '.json,application/json', multiple: true, hidden: true,
    onchange: async () => {
      const problems: string[] = [];
      let added = 0;
      for (const file of input.files ?? []) {
        try {
          const text = await file.text();
          const { item, tracks } = readFile(kind, text);
          for (const [id, data] of Object.entries(tracks)) await putSong(id, await (await fetch(data)).blob());
          if ('config' in item) await put('saves', item);
          else if ('world' in item) await put('configs', item);
          else await put('characters', item);
          added++;
        } catch (e) {
          problems.push(`${file.name}: ${(e as Error)?.message ?? 'could not be saved'}`);
        }
      }
      input.value = ''; // lets the same file be picked again
      if (added) await refresh();
      // Refreshing redraws the page, so write to whichever message line is showing now.
      const line = document.querySelector<HTMLElement>('footer .error') ?? status;
      line.textContent = problems.join(' ');
    },
  });
  return [button('Import', () => input.click()), input, status];
}
