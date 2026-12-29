import * as Phaser from 'phaser';
import { hostsOf } from '../data/types.ts';
import type { Character, Save } from '../data/types.ts';
import { portraitOf } from '../data/portraits.ts';
import { put } from '../data/storage.ts';
import { h, show } from '../ui/dom.ts';

export interface SceneData { save: Save; quit: () => void }

export function loadPortraits(scene: Phaser.Scene, save: Save) {
  for (const c of [...save.config.contestants, ...save.config.others]) scene.load.image(c.id, portraitOf(c));
}

export function fitImage(img: Phaser.GameObjects.Image, size: number) {
  return img.setScale(size / Math.max(img.width, img.height));
}

// The scene is laid out on a fixed stage, and the camera zooms to fit it.
const STAGE_W = 900;
const STAGE_H = 640;

export class CutsceneScene extends Phaser.Scene {
  private info!: SceneData;
  private lines: { who: Character; text: string }[] = [];
  private line = -1;
  private shown = 0;
  private leaving = false;

  init(data: SceneData) {
    this.info = data;
    this.line = -1;
    this.leaving = false;
  }

  preload() {
    loadPortraits(this, this.info.save);
  }

  create() {
    const { config, playerId } = this.info.save;
    const hosts = hostsOf(config);
    const player = config.contestants.find((c) => c.id === playerId); // nobody when you only watch
    const crowd = config.contestants.filter((c) => c !== player);
    const host = hosts[0];
    const n = config.contestants.length;
    const nervous = crowd[0] ?? player!;
    const angry = crowd[1] ?? nervous;
    this.lines = [
      { who: nervous, text: 'Where... are we? Who are all these people?' },
      { who: host, text: `Good morning, contestants! I am ${host.name}, and I have gone to a lot of trouble to collect all ${n} of you.` },
      { who: host, text: 'Welcome to the battle royale. The rules are simple, so please try to keep up.' },
      { who: host, text: 'You have seven days to kill each other, until four or fewer of you are left.' },
      { who: angry, text: 'Kill each other?! You can\'t be serious!' },
      { who: host, text: 'Whoever is left may head down into the depths, the caves beneath this place. That is where this ends.' },
      { who: host, text: 'And if more than four of you are still breathing after day seven? I\'ll.... leave that to you to find out.' },
      { who: host, text: 'You each get your fists. Anything better, you will have to find. Have fun!' },
    ];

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
      this.actor(c, STAGE_W / 2 + k * spread, 238 + row * 84 - Math.abs(k) * 50, c === player);
    });

    const cast = hosts.map((o, i) => this.actor(o, STAGE_W / 2 + (i - (hosts.length - 1) / 2) * 90, -60));
    this.tweens.add({ targets: cast, y: 100, duration: 2200, delay: 700, onComplete: () => this.next() });
    // A little hop on each step as they walk in.
    for (const c of cast) {
      this.tweens.add({ targets: c.list[1], y: '-=7', yoyo: true, duration: 137, repeat: 7, delay: 700, ease: 'Sine.out' });
    }

    const cam = this.cameras.main;
    const fit = () => {
      cam.setZoom(Math.min(this.scale.width / STAGE_W, this.scale.height / STAGE_H));
      cam.centerOn(STAGE_W / 2, STAGE_H / 2);
    };
    fit();
    this.scale.on('resize', fit);
    this.events.once('shutdown', () => this.scale.off('resize', fit));
    cam.fadeIn(700);

    this.input.on('pointerdown', () => this.advance());
    this.input.keyboard!.on('keydown-SPACE', () => this.advance());
    this.input.keyboard!.on('keydown-ENTER', () => this.advance());
    this.input.keyboard!.on('keydown-ESC', () => this.finish());
  }

  private actor(c: Character, x: number, y: number, isPlayer = false) {
    const shadow = this.add.ellipse(0, 26, 40, 12, 0x000000, 0.3);
    const img = fitImage(this.add.image(0, 0, c.id), 58);
    const name = this.add.text(0, 32, isPlayer ? `${c.name} (you)` : c.name, {
      fontSize: '13px', color: isPlayer ? '#ffd68a' : '#ece2d0', stroke: '#000', strokeThickness: 3, resolution: 2,
    }).setOrigin(0.5, 0);
    return this.add.container(x, y, [shadow, img, name]);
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

  private advance() {
    if (this.line < 0 || this.leaving) return;
    if (this.shown < this.lines[this.line].text.length) this.shown = this.lines[this.line].text.length;
    else this.next();
  }

  private next() {
    if (this.leaving) return;
    this.line++;
    this.shown = 0;
    if (this.line >= this.lines.length) return this.finish();
    const { who } = this.lines[this.line];
    show(h('div', { class: 'dialogue' },
      h('img', { src: portraitOf(who), alt: '' }),
      h('div', {}, h('h2', {}, who.name), h('p', { id: 'line' })),
      h('span', { class: 'dim' }, 'Click to continue, Esc to skip')));
  }

  update(_t: number, dt: number) {
    if (this.line < 0 || this.leaving) return;
    this.shown += dt * 0.045;
    const el = document.getElementById('line');
    if (el) el.textContent = this.lines[this.line].text.slice(0, Math.floor(this.shown));
  }

  private finish() {
    if (this.leaving) return;
    this.leaving = true;
    show();
    this.info.save.seenIntro = true;
    void put('saves', this.info.save);
    this.cameras.main.fadeOut(500);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start('game', this.info));
  }
}
