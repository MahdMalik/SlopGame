// A screen that trades with Claude: copy a prompt, bring back the file it makes.
import { button, h } from './dom.ts';

interface Exchange {
  title: string;
  intro: string;
  prompt: string;
  sample: string; // the start of a reply, as a hint in the text box
  /** Uses a reply and gives the screen to show next. Throws with a message for the player when it can't. */
  use: (text: string) => HTMLElement;
  below: (Node | false)[];
}

export function exchangeView(x: Exchange): HTMLElement {
  const box = h('div', { class: 'overlay scroll' });
  const status = h('p', { class: 'dim', role: 'status' });
  const shown = h('textarea', { rows: 6, readOnly: true, value: x.prompt, id: 'letter-prompt' });
  const reply = h('textarea', { rows: 7, id: 'letter-reply', placeholder: x.sample });
  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.className = bad ? 'error' : 'dim';
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(x.prompt);
      say('Copied. Paste it into a new chat on claude.ai, then bring back the file it makes.');
    } catch {
      details.open = true;
      shown.focus();
      shown.select();
      say('Copying was blocked. The prompt is selected, so press Ctrl+C.', true);
    }
  };
  const use = (text: string) => {
    try {
      const next = x.use(text);
      box.replaceWith(next);
      next.querySelector<HTMLButtonElement>('button')?.focus();
    } catch (e) {
      say(e instanceof Error ? e.message : 'That reply can\'t be used.', true);
    }
  };
  const take = async (file: File) => {
    if (file.size > 5e6) return say(`${file.name} is too big to be a reply.`, true);
    try {
      const text = await file.text();
      if (box.isConnected) use(text);
    } catch {
      say(`${file.name} can't be read.`, true);
    }
  };
  // The whole screen takes the file: a near miss would make the browser leave the game to open it.
  box.addEventListener('dragover', (e) => {
    e.preventDefault();
    box.classList.add('dropping');
  });
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget as Node | null)) box.classList.remove('dropping'); });
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('dropping');
    const file = e.dataTransfer?.files[0];
    if (file) void take(file);
  });
  const picker = h('input', {
    type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true, id: 'letter-file',
    onchange: () => {
      const file = picker.files?.[0];
      if (file) void take(file);
      picker.value = ''; // lets the same file be picked again
    },
  });
  const details = h('details', {}, h('summary', {}, 'Show the prompt'), shown);
  box.append(h('div', { class: 'letter' },
    h('h1', {}, x.title), h('p', {}, x.intro),
    h('ol', {},
      h('li', {}, 'Copy the prompt and paste it into a new chat on claude.ai.'),
      h('li', {}, 'Download the file it makes, then choose it here or drop it anywhere on this screen. It contains spoilers, so don\'t open it.')),
    h('div', { class: 'actions' }, button('Copy prompt', () => void copy(), 'primary'), button('Choose file', () => picker.click(), 'primary'), picker),
    status, details,
    h('details', {}, h('summary', {}, 'No file? Paste the reply as text'),
      h('label', { for: 'letter-reply' }, 'Claude\'s reply', reply),
      h('div', { class: 'actions' }, button('Use reply', () => use(reply.value)))),
    ...x.below.filter((n): n is Node => !!n)));
  return box;
}
