import * as Phaser from 'phaser';
import { hostsOf } from '../data/types.ts';
import type { Character, Save } from '../data/types.ts';
import { portraitOf } from '../data/portraits.ts';
import { pagesOf } from '../minds/scenes.ts';
import type { Camp, EventNode, Result } from '../minds/mind.ts';
import { button, dialogue, h } from '../ui/dom.ts';

export interface SceneData { save: Save; quit: () => void }

export interface Opening {
  save: Save;
  camp: Camp;
  stage: HTMLElement; // where the dialogue goes
  sound: (who: string | null) => void;
  done: (camp: Camp, said: string[], results: Result[]) => void;
}

type Page = { who: string | null; text: string };

export function loadPortraits(scene: Phaser.Scene, save: Save) {
  for (const c of [...save.config.contestants, ...save.config.others]) {
    if (!scene.textures.exists(c.id)) scene.load.image(c.id, portraitOf(c));
  }
}

export function fitImage(img: Phaser.GameObjects.Image, size: number) {
  return img.setScale(size / Math.max(img.width, img.height));
}

// The scene is laid out on a fixed stage, and the camera zooms to fit it.
const STAGE_W = 900;
const STAGE_H = 640;

/** The opening: everybody stands in a clearing, and whoever runs this walks in with their first line. */
export class OpeningScene extends Phaser.Scene {
  private info!: Opening;
  private node!: EventNode;
  private pages: Page[] = [];
  private page = 0;
  private shown = 0;
  private state: 'idle' | 'line' | 'choice' | 'over' = 'idle'; // idle while somebody walks in
  private lastChoice = 0;
  private actors = new Map<string, Phaser.GameObjects.Container>();
  private hosts: Phaser.GameObjects.Container[] = [];
  private arrived = false;
  private said: string[] = [];
  private results: Result[] = [];

  init(data: Opening) {
    this.info = data;
    this.state = 'idle';
    this.actors.clear();
    this.arrived = false;
    this.said = [];
    this.results = [];
  }

  preload() {
    loadPortraits(this, this.info.save);
  }

  create() {
    const { config, playerId } = this.info.save;
    const hosts = hostsOf(config);
    const player = config.contestants.find((c) => c.id === playerId); // nobody when you only watch
    const crowd = config.contestants.filter((c) => c !== player);
    const n = config.contestants.length;

    this.drawClearing();
    // Contestants stand in curved rows facing the host, with you in the middle of the front row.
    // Rows stay in the upper part of the stage so the dialogue box never covers anyone.
    const perRow = 7;
    const standing = [...crowd];
    if (player) standing.splice(Math.floor(Math.min(perRow, n) / 2), 0, player);
    standing.forEach((c, i) => {
      const row = Math.floor(i / perRow);
      const inRow = Math.min(perRow, n - row * perRow);
      const k = inRow === 1 ? 0 : (i % perRow) / (inRow - 1) - 0.5;
      const spread = Math.min(620, inRow * 110);
      this.actor(c, STAGE_W / 2 + k * spread, 238 + row * 84 - Math.abs(k * spread) * 0.08, c === player);
    });

    this.hosts = hosts.map((o, i) => this.actor(o, STAGE_W / 2 + (i - (hosts.length - 1) / 2) * 90, -90));

    const cam = this.cameras.main;
    const fit = () => {
      cam.setZoom(Math.min(this.scale.width / STAGE_W, this.scale.height / STAGE_H));
      cam.centerOn(STAGE_W / 2, STAGE_H / 2);
    };
    fit();
    this.scale.on('resize', fit);
    this.events.once('shutdown', () => this.scale.off('resize', fit));
    cam.fadeIn(700);

    this.input.keyboard!.on('keydown-SPACE', () => this.advance());
    this.input.keyboard!.on('keydown-ENTER', () => this.advance());
    this.input.keyboard!.on('keydown-ESC', () => this.finish());
    this.time.delayedCall(700, () => this.open(this.info.camp.scene.start));
  }

  private actor(c: Character, x: number, y: number, isPlayer = false) {
    const shadow = this.add.ellipse(0, 26, 40, 12, 0x000000, 0.3);
    const img = fitImage(this.add.image(0, 0, c.id), 58);
    const name = this.add.text(0, 32, isPlayer ? `${c.name} (you)` : c.name, {
      fontSize: '13px', color: isPlayer ? '#ffd68a' : '#ece2d0', stroke: '#000', strokeThickness: 3, resolution: 2,
    }).setOrigin(0.5, 0);
    const actor = this.add.container(x, y, [shadow, img, name]);
    this.actors.set(c.id, actor);
    return actor;
  }

  private drawClearing() {
    const r = new Phaser.Math.RandomDataGenerator([String(this.info.save.seed)]);
    const g = this.add.graphics();
    g.fillStyle(0x38412f).fillRect(-1500, -1500, 4000, 4000);
    g.fillStyle(0x5a5140).fillRect(STAGE_W / 2 - 55, -1500, 110, 1600);
    g.fillStyle(0x5a5140).fillEllipse(STAGE_W / 2, 270, 860, 560);
    g.fillStyle(0x665c48).fillEllipse(STAGE_W / 2, 270, 780, 490);
    for (let i = 0; i < 260; i++) {
      const x = r.between(-500, STAGE_W + 500);
      const y = r.between(-200, STAGE_H + 200);
      const inside = ((x - STAGE_W / 2) / 440) ** 2 + ((y - 270) / 290) ** 2 < 1;
      if (inside || Math.abs(x - STAGE_W / 2) < 65) continue;
      g.lineStyle(2, 0x59664a).lineBetween(x, y, x - 2, y - 7).lineBetween(x + 3, y, x + 5, y - 6);
    }
  }

  private open(node: EventNode) {
    if (this.state === 'over') return;
    this.node = node;
    this.results.push(...node.then);
    this.pages = node.lines.flatMap((l) => pagesOf(l.says).map((text) => ({ who: l.who, text })));
    this.page = -1;
    this.next();
  }

  /** The hosts come in once, all together. */
  private arrive(then: () => void) {
    this.arrived = true;
    this.state = 'idle';
    this.info.stage.replaceChildren();
    this.tweens.add({ targets: this.hosts, y: 100, duration: 1900, onComplete: then });
    // A little hop on each step as they walk in.
    for (const c of this.hosts) this.hop(c, 6);
  }

  private hop(c: Phaser.GameObjects.Container, repeat = 0) {
    this.tweens.add({ targets: c.list[1], y: { from: 0, to: -8 }, yoyo: true, duration: 137, repeat, ease: 'Sine.out' });
  }

  /** Whoever leaves walks out of the clearing, away from the middle. The hosts go back the way they came. */
  private walkOff(id: string, i: number) {
    const c = this.actors.get(id);
    if (!c) return;
    this.actors.delete(id);
    const host = this.hosts.includes(c);
    const side = host ? 0 : c.x < STAGE_W / 2 ? -1 : 1;
    this.tweens.add({ targets: c, x: c.x + side * 520, y: host ? -160 : c.y + 60, alpha: 0, duration: 2600, delay: i * 130, onComplete: () => c.destroy() });
    this.hop(c, 9);
  }

  private advance() {
    if (this.state !== 'line' || this.time.now - this.lastChoice < 150) return;
    const { length } = this.pages[this.page].text;
    if (this.shown < length) this.shown = length;
    else this.next();
  }

  private next() {
    if (this.state === 'over') return;
    const page = this.pages[this.page + 1];
    if (!page) return this.endNode();
    if (!this.arrived && this.hosts.some((c) => c === this.actors.get(page.who ?? ''))) return this.arrive(() => this.next());
    this.page++;
    this.shown = 0;
    this.state = 'line';
    this.draw(page, h('p', { id: 'line', class: 'says' }), h('span', { class: 'dim' }, 'Click to continue, Esc to skip'));
    this.info.sound(page.who);
    const actor = this.actors.get(page.who ?? '');
    for (const [id, c] of this.actors) c.setAlpha(!actor || id === page.who ? 1 : 0.55);
    if (actor) this.hop(actor);
  }

  private draw(page: Page | undefined, ...content: HTMLElement[]) {
    const { config } = this.info.save;
    const who = [...config.contestants, ...config.others].find((c) => c.id === page?.who);
    // Clicking anywhere goes on. The buttons take care of themselves.
    this.info.stage.replaceChildren(h('div', { class: 'talk', onclick: (e: Event) => { if (!(e.target as Element).closest('button')) this.advance(); } }, dialogue(who, ...content)));
  }

  private endNode() {
    const { options, then } = this.node;
    const { scene } = this.info.camp;
    const go = () => {
      then.filter((t) => t.do === 'leave').forEach((t, i) => this.walkOff(t.who, i));
    };
    if (!options.length) {
      go();
      return this.finish(then.some((t) => t.do === 'leave') ? 2000 : 300);
    }
    this.state = 'choice';
    const last = this.pages.at(-1);
    this.draw(last, h('p', { class: 'says' }, last?.text ?? '\u2026'), h('div', { class: 'answers' }, ...options.map((o) => button(o.say, () => {
      if (this.state !== 'choice') return;
      this.lastChoice = this.time.now;
      if (options.length > 1) this.said.push(o.say);
      go();
      const to = o.to ? scene[o.to] : null;
      if (to) this.open(to);
      else this.finish();
    }))));
  }

  update(_t: number, dt: number) {
    if (this.state !== 'line') return;
    this.shown += dt * 0.045;
    const el = document.getElementById('line');
    const { text } = this.pages[this.page];
    if (el) el.textContent = text.slice(0, Math.floor(this.shown));
    if (this.shown >= text.length && this.page === this.pages.length - 1 && this.node.options.length) this.endNode(); // straight to the answers
  }

  private finish(wait = 0) {
    if (this.state === 'over') return;
    this.state = 'over';
    this.info.stage.replaceChildren();
    for (const c of this.actors.values()) c.setAlpha(1);
    this.time.delayedCall(wait, () => {
      this.cameras.main.fadeOut(500);
      this.cameras.main.once('camerafadeoutcomplete', () => this.info.done(this.info.camp, this.said, this.results));
    });
  }
}
