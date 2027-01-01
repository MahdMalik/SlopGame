// The night scene: everybody in your group around a fire, one line at a time.
import type { Character } from '../data/types.ts';
import type { Camp, EventNode, Result } from '../minds/mind.ts';
import { pagesOf } from '../minds/scenes.ts';
import { portraitOf } from '../data/portraits.ts';
import { button, dialogue, h } from './dom.ts';

interface Fire {
  camp: Camp;
  people: Character[]; // the player included
  you: string;
  sound: (who: string | null) => void;
  done: (results: Result[], said: string[], lines: { who: string | null; text: string }[]) => void; // `lines` is everything that was said out loud
}

const GROUND = 0.5; // where the trees end and the ground begins, as a share of the height
const FIRE = 0.62;

/** Where somebody sits: along both sides of the fire, further back towards the middle, and always with their feet on the ground. */
function seatOf(i: number, n: number): { x: number; y: number; size: number; depth: number } {
  const left = Math.ceil(n / 2);
  const [side, k, count] = i < left ? [-1, i, left] : [1, n - 1 - i, n - left];
  // k counts from the outside in. The gap in the middle keeps everybody clear of the flames.
  const back = count === 1 ? 0.35 : k / (count - 1);
  const depth = 1 - back;
  // A big group needs two rows, and whoever sits behind looks out between those in front.
  if (n > 8) {
    const near = 1 - (k % 2);
    return { x: 50 + side * (11 + depth * (n > 14 ? 35 : 34)), y: (GROUND + 0.03 + near * 0.14 + depth * 0.05) * 100, size: (n > 14 ? 0.62 : 0.72) + near * 0.14, depth: near };
  }
  return { x: 50 + side * (15 + depth * (n > 6 ? 27 : 21)), y: (GROUND + 0.05 + depth * 0.14) * 100, size: (0.78 + depth * 0.27) * (n > 6 ? 0.88 : 1), depth };
}

/** Trees, stars and embers. Stops by itself once it is off the page. */
function paint(canvas: HTMLCanvasElement) {
  const g = canvas.getContext('2d')!;
  const rnd = (i: number) => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
  let seen = false;
  const frame = (ms: number) => {
    if (canvas.isConnected) seen = true;
    else if (seen) return;
    const t = ms / 1000;
    const w = canvas.width = canvas.clientWidth || 1;
    const hh = canvas.height = canvas.clientHeight || 1;
    const [fx, fy] = [w / 2, hh * FIRE];
    const sky = g.createLinearGradient(0, 0, 0, hh);
    sky.addColorStop(0, '#070912'); sky.addColorStop(GROUND - 0.01, '#10131f'); sky.addColorStop(GROUND + 0.01, '#17170f'); sky.addColorStop(1, '#0a0a07');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, hh);
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(235,235,255,${0.25 + 0.45 * Math.abs(Math.sin(t * (0.3 + rnd(i)) + i))})`;
      g.fillRect(rnd(i) * w, rnd(i + 200) * hh * 0.42, 2, 2);
    }
    for (let i = 0; i < 26; i++) {
      const x = (i + rnd(i + 50) * 0.8) * (w / 25);
      const tall = hh * (0.18 + rnd(i + 90) * 0.24);
      g.fillStyle = i % 2 ? '#0b0e0b' : '#0e120e';
      g.beginPath();
      const foot = hh * (GROUND + 0.01);
      g.moveTo(x - tall * 0.2, foot); g.lineTo(x, foot - tall); g.lineTo(x + tall * 0.2, foot);
      g.fill();
    }
    const flick = 1 + Math.sin(t * 9) * 0.03 + Math.sin(t * 23) * 0.02;
    const glow = g.createRadialGradient(fx, fy, 10, fx, fy, Math.min(w, hh) * 0.75 * flick);
    glow.addColorStop(0, 'rgba(255,170,80,.55)'); glow.addColorStop(0.35, 'rgba(210,100,40,.22)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, hh);
    g.lineCap = 'round';
    g.lineWidth = 13;
    for (const [a, b, c] of [[-46, 14, '#4a2f1c'], [46, 14, '#3a2415'], [-30, 22, '#5b3a22']] as const) {
      g.strokeStyle = c;
      g.beginPath(); g.moveTo(fx + a, fy + b); g.lineTo(fx - a * 0.7, fy + 2); g.stroke();
    }
    for (const [size, color] of [[1, '#d8541f'], [0.72, '#f08a2c'], [0.42, '#ffd977']] as const) {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(fx - 34 * size, fy + 6);
      for (let k = -2; k <= 2; k++) {
        const top = (95 - Math.abs(k) * 26) * size * (1 + Math.sin(t * 8 + k * 2.1 + size * 4) * 0.18);
        g.quadraticCurveTo(fx + (k * 15 - 8) * size, fy - top * 0.5, fx + (k * 14 + Math.sin(t * 6 + k) * 5) * size, fy - top);
        g.quadraticCurveTo(fx + (k * 15 + 8) * size, fy - top * 0.35, fx + (k * 15 + 10) * size, fy - 8);
      }
      g.lineTo(fx + 34 * size, fy + 6);
      g.fill();
    }
    for (let i = 0; i < 16; i++) {
      const life = (t * (0.18 + rnd(i) * 0.2) + rnd(i + 30)) % 1;
      g.fillStyle = `rgba(255,${150 + Math.round(rnd(i) * 80)},80,${1 - life})`;
      g.fillRect(fx + Math.sin(life * 7 + i) * (14 + life * 50), fy - 30 - life * hh * 0.4, 3, 3);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function campfireView(f: Fire): { el: HTMLElement; next: () => void } {
  const canvas = h('canvas', {});
  paint(canvas);
  const n = f.people.length;
  const seats = f.people.map((c, i) => {
    const seat = seatOf(i, n);
    const el = h('figure', {}, h('img', { src: portraitOf(c), alt: '' }), h('figcaption', {}, c.id === f.you ? `${c.name} (you)` : c.name));
    el.style.left = `${seat.x}%`;
    el.style.top = `${seat.y}%`;
    el.style.zIndex = String(1 + Math.round(seat.depth * 8));
    el.style.setProperty('--size', seat.size.toFixed(2));
    return { id: c.id, el };
  });
  const slot = h('div', {});
  const el = h('div', { class: 'talk choices campfire' }, canvas, ...seats.map((s) => s.el), slot);
  let next = () => {};
  const said: string[] = [];
  const results: Result[] = [];
  const gone = new Set<string>();
  let leaving: string[] = []; // once their last lines are over
  const show = (who: string | null, text: string, answers: [string, () => void][]) => {
    f.sound(who);
    for (const s of seats) s.el.className = gone.has(s.id) ? 'left' : who === s.id ? 'on' : who ? 'off' : '';
    slot.replaceChildren(dialogue(f.people.find((c) => c.id === who), h('p', { class: 'says' }, text), h('div', { class: 'answers' }, ...answers.map(([t, go]) => button(t, go)))));
    slot.querySelector('button')?.focus();
    next = answers.length === 1 ? answers[0][1] : () => {}; // Escape never chooses for you
  };
  const lines: { who: string | null; text: string }[] = [];
  const finish = () => f.done(results, said, lines);
  const open = (node: EventNode) => {
    results.push(...node.then);
    lines.push(...node.lines.map((l) => ({ who: l.who, text: l.says })));
    leaving.forEach((id) => gone.add(id));
    leaving = node.then.filter((t) => t.do === 'leave').map((t) => t.who);
    const pages = node.lines.flatMap((l) => pagesOf(l.says).map((text) => ({ who: l.who, text })));
    const options = node.options.map((o): [string, () => void] => [o.say, () => {
      if (node.options.length > 1) said.push(o.say);
      const to = o.to ? f.camp.scene[o.to] : null;
      if (to) open(to);
      else finish();
    }]);
    const line = (i: number) => {
      const last = i === pages.length - 1;
      show(pages[i].who, pages[i].text, !last ? [['Continue', () => line(i + 1)]] : options.length ? options : [['Go to sleep', finish]]);
    };
    if (pages.length) line(0);
    else if (options.length) show(null, '\u2026', options);
    else finish();
  };
  open(f.camp.scene.start);
  return { el, next: () => next() };
}
