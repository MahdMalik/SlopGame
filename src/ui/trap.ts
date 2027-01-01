// The machine: two people strapped in, one lever each, and not enough time.
import type { Character } from '../data/types.ts';
import { portraitOf } from '../data/portraits.ts';
import { button, dialogue, h } from './dom.ts';

interface Show {
  two: [Character, Character];
  lines: { who: Character | null; text: string }[]; // before anybody can do something
  crow: boolean; // he is still around to be seen running away
  seconds: number;
  mine: boolean; // whether the levers are yours to pull
  other: string; // who else stands in front of them
  pick: () => string | null; // what they do
  after: (saved: string | null) => { who: Character | null; text: string }[];
  sound: (id: 'talk' | 'tell' | 'gate' | 'heart' | 'page', who?: string) => void;
  done: (saved: string | null) => void;
}

/** Posts, a cogwheel over each head, and a pale figure that runs off to the side. */
function paint(canvas: HTMLCanvasElement, s: { t0: number; crow: boolean; dead: Set<number>; hurry: () => number }) {
  const g = canvas.getContext('2d')!;
  let seen = false;
  const frame = (ms: number) => {
    if (canvas.isConnected) seen = true;
    else if (seen) return;
    const t = (ms - s.t0) / 1000;
    const w = canvas.width = canvas.clientWidth || 1;
    const hh = canvas.height = canvas.clientHeight || 1;
    const sky = g.createLinearGradient(0, 0, 0, hh);
    sky.addColorStop(0, '#0b0c10'); sky.addColorStop(0.62, '#241b1b'); sky.addColorStop(0.63, '#15110e'); sky.addColorStop(1, '#080605');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, hh);
    const floor = hh * 0.63;
    if (s.crow && t < 5) { // long skirt, bare chest, beak, and the club of an arm
      const x = w * 0.5 + t * w * 0.16;
      const y = floor - 8 + Math.sin(t * 11) * 5;
      const k = hh / 620;
      g.save();
      g.translate(x, y);
      g.scale(k, k);
      g.globalAlpha = Math.max(0, 1 - Math.max(0, t - 3.4));
      g.fillStyle = '#4b4a4c';
      g.beginPath(); g.moveTo(-16, -62); g.lineTo(16, -62); g.lineTo(30 + Math.sin(t * 11) * 8, 0); g.lineTo(-34 + Math.sin(t * 11) * 8, 0); g.fill();
      g.fillStyle = '#d9d2c4';
      g.fillRect(-13, -112, 26, 52);
      g.strokeStyle = '#d9d2c4'; g.lineWidth = 7;
      g.beginPath(); g.moveTo(-12, -106); g.lineTo(-30, -78 + Math.sin(t * 11) * 8); g.stroke();
      g.strokeStyle = '#3c2a20'; g.lineWidth = 11;
      g.beginPath(); g.moveTo(12, -106); g.lineTo(52, -52); g.stroke();
      g.lineWidth = 3;
      for (let i = 1; i < 6; i++) { const [px, py] = [12 + i * 7, -106 + i * 9.5]; g.beginPath(); g.moveTo(px - 11, py + 8); g.lineTo(px + 11, py - 8); g.stroke(); }
      g.fillStyle = '#0c0c0f';
      g.beginPath(); g.arc(4, -126, 17, 0, 7); g.fill();
      g.beginPath(); g.moveTo(14, -136); g.lineTo(62, -114); g.lineTo(12, -114); g.fill();
      g.restore();
    }
    const near = s.hurry();
    for (const [i, x] of [[0, w * 0.27], [1, w * 0.73]] as const) {
      const dead = s.dead.has(i);
      g.fillStyle = '#2c2522';
      g.fillRect(x - 92, hh * 0.08, 16, floor - hh * 0.08 + 14);
      g.fillRect(x + 76, hh * 0.08, 16, floor - hh * 0.08 + 14);
      g.fillRect(x - 104, hh * 0.06, 208, 18);
      // It comes down as the time runs out.
      const y = hh * 0.1 + (dead ? hh * 0.3 : near * hh * 0.17);
      g.save();
      g.translate(x, y);
      g.rotate(t * (2 + near * 9) * (i ? -1 : 1));
      g.fillStyle = dead ? '#7c1f18' : '#6d665f';
      g.beginPath();
      for (let k = 0; k < 20; k++) { const a = (k / 20) * Math.PI * 2; const r = k % 2 ? 46 : 60; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      g.fill();
      g.fillStyle = '#201a18';
      g.beginPath(); g.arc(0, 0, 14, 0, 7); g.fill();
      g.restore();
      g.strokeStyle = '#8a7f74'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x, hh * 0.06); g.lineTo(x, y); g.stroke();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function trapView(s: Show): { el: HTMLElement; next: () => void } {
  const canvas = h('canvas', {});
  const dead = new Set<number>();
  let left = 1;
  paint(canvas, { t0: performance.now(), crow: s.crow, dead, hurry: () => 1 - left });
  const figures = s.two.map((c, i) => {
    const el = h('figure', {}, h('img', { src: portraitOf(c), alt: '' }), h('figcaption', {}, c.name));
    el.style.left = i ? '73%' : '27%';
    return el;
  });
  const slot = h('div', {});
  const el = h('div', { class: 'talk choices campfire trap' }, canvas, ...figures, slot);
  let next = () => {};
  let over = false;
  const show = (who: Character | null, text: string, answers: [string, () => void][], extra: HTMLElement | null = null) => {
    slot.replaceChildren(dialogue(who, h('p', { class: 'says' }, text), ...(extra ? [extra] : []), h('div', { class: 'answers' }, ...answers.map(([t, go]) => button(t, go)))));
    slot.querySelector('button')?.focus();
    next = answers.length === 1 ? answers[0][1] : () => {};
  };
  const play = (lines: Show['lines'], then: () => void) => {
    const line = (i: number) => {
      if (i >= lines.length) return then();
      s.sound(lines[i].who ? 'talk' : 'page', lines[i].who?.id);
      show(lines[i].who, lines[i].text, [['Continue', () => line(i + 1)]]);
    };
    line(0);
  };
  const finish = (saved: string | null) => {
    if (over) return;
    over = true;
    left = 1;
    s.two.forEach((c, i) => {
      if (c.id === saved) return;
      dead.add(i);
      figures[i].className = 'off';
    });
    s.sound('gate');
    play(s.after(saved), () => s.done(saved));
  };
  play(s.lines, () => {
    const bar = h('div', { class: 'fuse' }, h('div', {}));
    const names = s.two.map((c) => c.name);
    if (s.mine) show(null, `Two levers, and the wheels are already coming down. One lever for ${names[0]}, one for ${names[1]}. Pulling one locks the other.`, s.two.map((c): [string, () => void] => [`Pull the lever that saves ${c.name}`, () => finish(c.id)]), bar);
    else show(null, `${s.other} stands between the two levers. One is for ${names[0]}, one for ${names[1]}, and pulling one locks the other. This isn't yours to decide.`, [], bar);
    const start = performance.now();
    const length = (s.mine ? s.seconds : 4 + Math.random() * 5) * 1000;
    let beat = 0;
    const tick = () => {
      if (over || !el.isConnected) return;
      const gone = performance.now() - start;
      left = Math.max(0, 1 - gone / (s.seconds * 1000));
      (bar.firstChild as HTMLElement).style.width = `${left * 100}%`;
      if (gone > beat) {
        beat += left < 0.4 ? 500 : 1000;
        s.sound('heart');
      }
      if (gone >= length) return finish(s.mine ? null : s.pick());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return { el, next: () => next() };
}
