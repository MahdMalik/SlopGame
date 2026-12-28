import { put } from '../data/storage.ts';
import { fileName, fromFile, toFile } from '../data/transfer.ts';
import type { Kind } from '../data/transfer.ts';
import type { Config, Save } from '../data/types.ts';
import { button, h } from './dom.ts';

export function exportButton(kind: Kind, item: Config | Save) {
  return button('Export', () => {
    const url = URL.createObjectURL(new Blob([toFile(kind, item)], { type: 'application/json' }));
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
          if (kind === 'config') await put('configs', fromFile('config', text));
          else await put('saves', fromFile('save', text));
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
