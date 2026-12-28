import * as Phaser from 'phaser';
import { put } from '../data/storage.ts';
import { DAY_END, DAY_START, LAST_DAY, clockText } from '../data/types.ts';
import { oneOfEach } from '../data/types.ts';
import type { Pickup, Save, Snapshot } from '../data/types.ts';
import { Brain, STYLE_NAMES, Squad } from '../sim/ai.ts';
import type { StyleName } from '../sim/ai.ts';
import { angleTo, clamp, dist, wrap } from '../sim/geometry.ts';
import type { Seg } from '../sim/geometry.ts';
import { ALL_WEAPONS, BOW, GUNS, isGun, isMelee } from '../sim/weapons.ts';
import type { AttackKind, WeaponId } from '../sim/weapons.ts';
import { METER_MAX, RADIUS, World, attackOf, idleIntent, phaseOf, weaponOf, weaponSeg } from '../sim/world.ts';
import type { Fighter, Intent, SimEvent } from '../sim/world.ts';
import { Controls, bindingText } from '../input.ts';
import type { Action } from '../input.ts';
import { controlsView } from '../ui/controls.ts';
import { button, h, show, ui } from '../ui/dom.ts';
import { fitImage, loadPortraits } from './CutsceneScene.ts';
import type { SceneData } from './CutsceneScene.ts';

const MAP_W = 1400;
const MAP_H = 1000;
const STEP = 1 / 120;
const MINUTES_PER_SECOND = 1; // a full day lasts 16 real minutes
const SPAWN_EVERY = 8;
const MAX_ENEMIES = 4;
const PLAYER_TEAM = 0;
const ENEMY_TEAM = 1;

const STYLE_COLORS: Record<StyleName, number> = {
  aggressive: 0xc8473a, punisher: 0x8e5bb5, turtle: 0x4f8a5b, circler: 0x3d9aa8,
  duelist: 0xd0a63a, trickster: 0xd06aa0, opportunist: 0x7d8794, berserker: 0x8a2320,
};
const TURN_SPEED = 11; // radians per second when aiming with keys

interface Foe { brain: Brain; label: Phaser.GameObjects.Text }

export class GameScene extends Phaser.Scene {
  private save!: Save;
  private quit!: () => void;
  private world!: World;
  private squad!: Squad;
  private player!: Fighter;
  private playerImg!: Phaser.GameObjects.Image;
  private foes: Foe[] = [];
  private pickups: { data: Pickup; label: Phaser.GameObjects.Text }[] = [];
  private under!: Phaser.GameObjects.Graphics;
  private over!: Phaser.GameObjects.Graphics;
  private night!: Phaser.GameObjects.Rectangle;
  private beams: { seg: Seg; ttl: number }[] = [];
  private controls!: Controls;
  private aim = 0;
  private day = 1;
  private minutes = DAY_START;
  private acc = 0;
  private spawnT = 0;
  private spawned = 0;
  private spawning = true;
  private paused = false;
  private pressed: AttackKind | null = null;
  private rollPressed = false;
  private note = '';
  private noteT = 0;
  private hud: Record<string, HTMLElement> = {};

  init(data: SceneData) {
    this.save = data.save;
    this.quit = data.quit;
  }

  preload() {
    loadPortraits(this, this.save);
  }

  create() {
    this.under = this.add.graphics().setDepth(2);
    this.over = this.add.graphics().setDepth(20);
    this.night = this.add.rectangle(MAP_W / 2, MAP_H / 2, MAP_W * 3, MAP_H * 3, 0x0a1030, 0).setDepth(30);
    this.drawGround();
    this.placeCharacters();
    this.playerImg = fitImage(this.add.image(0, 0, this.save.playerId), 48).setDepth(10);

    this.controls = new Controls(this.game.canvas, {
      active: () => !this.paused && this.player.state !== 'dead',
      press: (a) => this.onPress(a),
      escape: () => (this.paused ? this.resume() : this.pause()),
    });
    this.events.once('shutdown', () => this.controls.destroy());
    this.events.once('destroy', () => this.controls.destroy());
    this.input.on('wheel', () => { if (!this.paused) this.swap(); });
    const onBlur = () => { if (!this.paused) this.pause(); };
    this.game.events.on('blur', onBlur);
    this.events.once('shutdown', () => this.game.events.off('blur', onBlur));

    this.buildHud();
    const fresh = !this.save.now;
    this.restore(this.save.now ?? this.firstMorning());
    if (fresh) this.checkpoint();
    const fit = () => this.cameras.main.setZoom(Math.max(1, this.scale.height / 760));
    fit();
    this.scale.on('resize', fit);
    this.events.once('shutdown', () => this.scale.off('resize', fit));
    this.cameras.main.setBounds(-120, -120, MAP_W + 240, MAP_H + 240).startFollow(this.playerImg, true, 0.15, 0.15).fadeIn(400);
    if (import.meta.env.DEV) (window as unknown as { scene: GameScene }).scene = this;
  }

  // ---------- setup ----------

  private rng() {
    return new Phaser.Math.RandomDataGenerator([String(this.save.seed)]);
  }

  private drawGround() {
    const r = this.rng();
    const g = this.add.graphics().setDepth(0);
    g.fillStyle(0x38412f).fillRect(0, 0, MAP_W, MAP_H);
    for (let i = 0; i < 40; i++) {
      g.fillStyle(r.pick([0x3f4934, 0x323a2a]), 0.7)
        .fillEllipse(r.between(60, MAP_W - 60), r.between(60, MAP_H - 60), r.between(60, 220), r.between(40, 130));
    }
    for (let i = 0; i < 260; i++) {
      const x = r.between(8, MAP_W - 8);
      const y = r.between(12, MAP_H - 4);
      g.lineStyle(2, 0x59664a, 0.7).lineBetween(x, y, x - 2, y - 6).lineBetween(x + 3, y, x + 5, y - 5);
    }
  }

  /** Everyone else in the config stands around the edges. They can't be talked to yet. */
  private placeCharacters() {
    const r = this.rng();
    const people = [...this.save.config.contestants, ...this.save.config.others].filter((c) => c.id !== this.save.playerId);
    people.forEach((c, i) => {
      const a = (i / people.length) * Math.PI * 2 + r.realInRange(-0.06, 0.06);
      const x = MAP_W / 2 + Math.cos(a) * MAP_W * r.realInRange(0.38, 0.45);
      const y = MAP_H / 2 + Math.sin(a) * MAP_H * r.realInRange(0.36, 0.43);
      fitImage(this.add.image(x, y, c.id), 56).setDepth(5);
      this.add.text(x, y + 32, c.name, { fontSize: '13px', color: '#ece2d0', stroke: '#000', strokeThickness: 3, resolution: 2 }).setOrigin(0.5, 0).setDepth(5);
    });
  }

  private firstMorning(): Snapshot {
    const pickups = ALL_WEAPONS.map((id, i) => {
      const a = (i / ALL_WEAPONS.length) * Math.PI * 2 - Math.PI / 2;
      return {
        weapon: { id, ammo: isGun(id) ? GUNS[id].ammo : 0 },
        x: MAP_W / 2 + Math.cos(a) * 170, y: MAP_H / 2 + Math.sin(a) * 170,
      };
    });
    return {
      day: 1, minutes: DAY_START, pickups,
      player: { x: MAP_W / 2, y: MAP_H / 2, hp: 100, slots: [{ id: 'dagger', ammo: 0 }], slot: 0 },
    };
  }

  private snapshot(): Snapshot {
    const { x, y, hp, slots, slot } = this.player;
    return structuredClone({
      day: this.day, minutes: this.minutes, player: { x, y, hp, slots, slot }, pickups: this.pickups.map((p) => p.data),
    });
  }

  private restore(from: Snapshot) {
    const s = oneOfEach(structuredClone(from));
    this.foes.forEach((f) => f.label.destroy());
    this.pickups.forEach((p) => p.label.destroy());
    this.foes = [];
    this.beams = [];
    this.world = new World(MAP_W, MAP_H);
    this.squad = new Squad();
    this.day = s.day;
    this.minutes = s.minutes;
    const me = this.save.config.contestants.find((c) => c.id === this.save.playerId)!;
    this.player = this.world.add({ name: me.name, team: PLAYER_TEAM, x: s.player.x, y: s.player.y, slots: s.player.slots });
    this.player.hp = s.player.hp;
    this.player.slot = s.player.slot;
    this.pickups = [];
    s.pickups.forEach((p) => this.addPickup(p));
    this.spawnT = 3;
    this.spawned = 0;
    this.acc = 0;
    this.playerImg.setPosition(this.player.x, this.player.y);
  }

  // ---------- saving and time ----------

  private async store() {
    try {
      await put('saves', this.save);
      return true;
    } catch {
      this.say("Couldn't save the game");
      return false;
    }
  }

  /** Marks this moment as where dying sends you. */
  private checkpoint() {
    this.save.dayStart = this.snapshot();
    this.save.now = this.save.dayStart;
    void this.store();
  }

  private saveNow() {
    this.save.now = this.snapshot();
    return this.store();
  }

  private endDay() {
    if (this.day >= LAST_DAY) {
      this.paused = true;
      this.overlay('Day 7 is over', "The other contestants can't fight yet, so nobody wins or loses for now.",
        button('Replay day 7', () => this.rewind(), 'primary'), button('Quit to menu', this.quit));
      return;
    }
    this.day++;
    this.minutes = DAY_START;
    this.player.hp = this.player.maxHp;
    this.checkpoint();
    this.cameras.main.fadeIn(900);
    this.say(`Day ${this.day}. You slept until 8:00 AM.`);
  }

  private rewind() {
    this.restore(this.save.dayStart!);
    this.save.now = this.save.dayStart;
    void this.store();
    this.resume();
    this.cameras.main.fadeIn(600);
  }

  // ---------- overlays ----------

  private buildHud() {
    const make = (cls: string) => h('div', { class: cls });
    this.hud = {
      clock: make('clock'), help: make('help'), slots: make('slots'), note: make('note'),
      hp: h('i'), guard: h('i'), hpText: h('span'), overlay: h('div'),
    };
    show(h('div', { class: 'hud' },
      this.hud.clock,
      this.hud.help,
      h('div', { class: 'vitals' }, this.hud.hpText, h('div', { class: 'bar' }, this.hud.hp), h('div', { class: 'bar guard' }, this.hud.guard)),
      this.hud.slots, this.hud.note), this.hud.overlay);
    this.updateHelp();
  }

  private updateHelp() {
    const { settings } = this.controls;
    const k = (a: Action) => bindingText(settings, a);
    const aiming = settings.aim === 'keys' ? `${k('aimUp')}, ${k('aimLeft')}, ${k('aimDown')}, ${k('aimRight')}: aim` : 'Mouse: aim';
    this.hud.help.replaceChildren(...[
      `${k('up')}, ${k('left')}, ${k('down')}, ${k('right')}: move`, aiming,
      `${k('thrust')}: thrust or shoot, hold to draw a bow`, `${k('slash')}: slash`,
      `${k('block')}: hold to block, tap to parry`, `${k('roll')}: roll`, `${k('pickup')}: pick up or trade`,
      `${k('swap')} or wheel: swap weapon and gun`, 'Esc: pause and save',
      `${k('spawner')}: spawner, ${k('heal')}: heal (debug)`,
    ].map((t) => h('div', {}, t)));
  }

  private overlay(title: string, text: string, ...buttons: HTMLElement[]) {
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay' }, h('h1', {}, title), h('p', {}, text), ...buttons));
    ui().querySelector<HTMLButtonElement>('.overlay button')?.focus();
  }

  private pause() {
    if (this.player.state === 'dead') return;
    this.paused = true;
    this.controls.release();
    this.overlay('Paused', `Day ${this.day}, ${clockText(this.minutes)}`,
      button('Resume', () => this.resume(), 'primary'),
      button('Save', async () => { if (await this.saveNow()) this.say('Saved'); }),
      button('Controls', () => {
        this.hud.overlay.replaceChildren(h('div', { class: 'overlay scroll' }, controlsView(() => {
          this.controls.reload();
          this.updateHelp();
          this.pause();
        })));
      }),
      button('Save and quit', async () => { if (await this.saveNow()) this.quit(); }));
  }

  private resume() {
    if (this.player.state === 'dead') return;
    this.paused = false;
    this.pressed = null;
    this.rollPressed = false;
    this.controls.reload();
    this.updateHelp();
    this.hud.overlay.replaceChildren();
  }

  private say(text: string) {
    this.note = text;
    this.noteT = 2.5;
  }

  // ---------- play ----------

  private swap() {
    this.world.switchTo(this.player, 1 - this.player.slot);
  }

  private onPress(action: Action) {
    if (action === 'thrust' || action === 'slash') this.pressed = action;
    else if (action === 'roll') this.rollPressed = true;
    else if (action === 'pickup') this.pickUp();
    else if (action === 'weapon') this.world.switchTo(this.player, 0);
    else if (action === 'gun') this.world.switchTo(this.player, 1);
    else if (action === 'swap') this.swap();
    else if (action === 'heal') {
      this.player.hp = this.player.maxHp;
      this.say('Healed (debug)');
    } else if (action === 'spawner') {
      this.spawning = !this.spawning;
      this.say(this.spawning ? 'Enemy spawner on' : 'Enemy spawner off');
    }
  }

  private nearestPickup() {
    return this.pickups.filter((p) => dist(p.data, this.player) < 48)
      .sort((a, b) => dist(a.data, this.player) - dist(b.data, this.player))[0];
  }

  private pickUp() {
    const p = this.nearestPickup();
    // Swapping mid-swing would change the attack halfway through.
    if (!p || this.player.state !== 'idle') return;
    const { id, ammo } = p.data.weapon;
    if (!isGun(id) && this.player.slots[0].id === id) {
      this.say(`You already have a ${id}`);
      return;
    }
    const old = this.world.give(this.player, id, ammo);
    p.label.destroy();
    this.pickups.splice(this.pickups.indexOf(p), 1);
    if (old) this.addPickup({ weapon: old, x: p.data.x, y: p.data.y });
    this.say(old ? `Swapped your ${old.id} for the ${id}` : `Picked up the ${id}`);
  }

  private addPickup(data: Pickup) {
    this.pickups.push({
      data,
      label: this.add.text(data.x, data.y + 16, data.weapon.id, { fontSize: '12px', color: '#f1d9a6', stroke: '#000', strokeThickness: 3, resolution: 2 })
        .setOrigin(0.5, 0).setDepth(3),
    });
  }

  private spawnEnemy() {
    const weapon: WeaponId = ALL_WEAPONS[this.spawned++ % ALL_WEAPONS.length];
    const style = Phaser.Utils.Array.GetRandom(STYLE_NAMES);
    // Comes in from the edge farthest from the player.
    const x = this.player.x < MAP_W / 2 ? MAP_W - 30 : 30;
    const f = this.world.add({ name: style, team: ENEMY_TEAM, x, y: Phaser.Math.Between(60, MAP_H - 60), hp: 70, speed: 175 });
    f.facing = angleTo(f, this.player);
    if (weapon !== 'dagger') this.world.give(f, weapon);
    const brain = new Brain(f, style);
    this.squad.brains.push(brain);
    const label = this.add.text(f.x, f.y, '', { fontSize: '11px', align: 'center', color: '#fff', stroke: '#000', strokeThickness: 3, resolution: 2 })
      .setOrigin(0.5, 1).setDepth(21);
    this.foes.push({ brain, label });
  }

  private playerIntent(): Intent {
    const c = this.controls;
    const axis = (neg: Action, pos: Action) => Number(c.held(pos)) - Number(c.held(neg));
    if (c.settings.aim === 'keys') {
      // Turns smoothly towards the held direction. Let go partway to face anywhere in between.
      const ax = axis('aimLeft', 'aimRight');
      const ay = axis('aimUp', 'aimDown');
      if (ax || ay) this.aim += clamp(wrap(Math.atan2(ay, ax) - this.aim), -TURN_SPEED * STEP, TURN_SPEED * STEP);
    } else {
      const ptr = this.input.activePointer;
      this.aim = angleTo(this.player, this.cameras.main.getWorldPoint(ptr.x, ptr.y));
    }
    const i = idleIntent(this.aim);
    i.mx = axis('left', 'right');
    i.my = axis('up', 'down');
    i.block = c.held('block');
    i.hold = c.held('thrust');
    i.attack = this.pressed;
    // Rolls follow your movement keys, or the way you're aiming when you stand still.
    if (this.rollPressed) i.roll = i.mx || i.my ? Math.atan2(i.my, i.mx) : i.aim;
    this.pressed = null;
    this.rollPressed = false;
    return i;
  }

  update(_time: number, deltaMs: number) {
    const dt = Math.min(deltaMs / 1000, 0.1);
    this.noteT -= dt;
    if (!this.paused) {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        this.tick();
        if (this.paused) break;
      }
      this.beams.forEach((b) => { b.ttl -= dt; });
      this.beams = this.beams.filter((b) => b.ttl > 0);
    }
    this.draw();
    this.updateHud();
  }

  private tick() {
    if (this.player.state !== 'dead') {
      this.minutes += STEP * MINUTES_PER_SECOND;
      if (this.minutes >= DAY_END) {
        this.endDay();
        if (this.paused) return;
      }
      this.spawnT -= STEP;
      if (this.spawnT <= 0) {
        this.spawnT = SPAWN_EVERY;
        if (this.spawning && this.foes.length < MAX_ENEMIES) this.spawnEnemy();
      }
    }
    this.squad.coordinate(this.player, STEP);
    const intents = new Map<number, Intent>([[this.player.id, this.playerIntent()]]);
    for (const b of this.squad.brains) intents.set(b.me.id, b.think(this.world, this.player, this.squad.brains, STEP));
    this.world.step(STEP, intents);
    this.squad.observe(this.world, this.player, this.world.events);
    for (const e of this.world.events) this.react(e);
  }

  private react(e: SimEvent) {
    if (e.type === 'beam') this.beams.push({ seg: e.seg, ttl: 0.12 });
    else if (e.type === 'hit') {
      this.float(e.x, e.y, `-${e.damage}`, e.id === this.player.id ? '#ff8a73' : '#ffffff');
      if (e.id === this.player.id) this.cameras.main.shake(90, 0.004);
    } else if (e.type === 'parried') this.float(e.x, e.y, 'PARRY', '#ffe28a');
    else if (e.type === 'blocked') this.float(e.x, e.y, 'BLOCK', '#a9d3ec');
    else if (e.type === 'clash') this.float(e.x, e.y, 'CLASH', '#ffc46b');
    else if (e.type === 'broken') {
      const f = this.world.get(e.id)!;
      this.float(f.x, f.y - 20, 'GUARD BROKEN', '#ff8a73');
    } else if (e.type === 'empty' && e.id === this.player.id) this.say('Out of ammo');
    else if (e.type === 'death') {
      if (e.id === this.player.id) this.die(this.world.get(e.by));
      else this.removeFoe(e.id);
    }
  }

  private removeFoe(id: number) {
    const i = this.foes.findIndex((f) => f.brain.me.id === id);
    if (i >= 0) this.foes.splice(i, 1)[0].label.destroy();
    this.world.fighters = this.world.fighters.filter((f) => f.id !== id);
  }

  private die(by?: Fighter) {
    this.overlay('You died', `${by ? `The ${by.name} one with the ${weaponOf(by)} got you` : 'Something got you'} at ${clockText(this.minutes)}.`,
      button(`Wake up on day ${this.day} at 8:00 AM`, () => this.rewind(), 'primary'),
      button('Quit to menu', async () => {
        this.save.now = this.save.dayStart;
        if (await this.store()) this.quit();
      }));
  }

  private float(x: number, y: number, text: string, color: string) {
    const t = this.add.text(x, y - 18, text, { fontSize: '15px', fontStyle: 'bold', color, stroke: '#000', strokeThickness: 4, resolution: 2 }).setOrigin(0.5).setDepth(25);
    this.tweens.add({ targets: t, y: y - 52, alpha: 0, duration: 750, onComplete: () => t.destroy() });
  }

  // ---------- drawing ----------

  private draw() {
    const { under, over, player } = this;
    under.clear();
    over.clear();
    for (const { data } of this.pickups) {
      under.fillStyle(0x000000, 0.25).fillEllipse(data.x, data.y + 4, 44, 14);
      this.drawWeapon(under, data.weapon.id, { x1: data.x - 16, y1: data.y, x2: data.x + 18, y2: data.y }, 0);
    }

    const bob = player.state === 'idle' && Math.hypot(player.vx, player.vy) > 5 ? Math.abs(Math.sin(this.world.time * 11)) * 4 : 0;
    this.playerImg.setPosition(player.x, player.y - bob);
    this.playerImg.rotation = player.state === 'roll' ? (player.t / 0.28) * Math.PI * 2 * (Math.cos(player.rollDir) < 0 ? -1 : 1) : 0;
    this.playerImg.setAlpha(player.state === 'dead' ? 0.35 : 1);
    under.fillStyle(0x000000, 0.3).fillEllipse(player.x, player.y + 18, 34, 12);
    if (player.state !== 'dead') this.drawFighter(player);

    for (const { brain, label } of this.foes) {
      const f = brain.me;
      const color = STYLE_COLORS[brain.styleName];
      under.fillStyle(0x000000, 0.3).fillEllipse(f.x, f.y + 14, 34, 12);
      under.fillStyle(f.state === 'stun' && f.stun === 'hit' ? 0xffffff : color).fillCircle(f.x, f.y, RADIUS);
      under.lineStyle(2, 0x120e0c).strokeCircle(f.x, f.y, RADIUS);
      for (const side of [-0.45, 0.45]) {
        under.fillStyle(0xfff4d6).fillCircle(f.x + Math.cos(f.facing + side) * 9, f.y + Math.sin(f.facing + side) * 9, 3.2);
      }
      this.drawFighter(f);
      over.fillStyle(0x000000, 0.6).fillRect(f.x - 20, f.y - 29, 40, 5);
      over.fillStyle(0xc8473a).fillRect(f.x - 20, f.y - 29, 40 * (f.hp / f.maxHp), 5);
      if (f.meter > 0) over.fillStyle(0x7fb4d6).fillRect(f.x - 20, f.y - 23, 40 * Math.min(1, f.meter / METER_MAX), 3);
      const knows = brain.memory.summary();
      label.setPosition(f.x, f.y - 31).setText(`${brain.styleName}: ${brain.lastPlan}${knows ? `\nknows ${knows}` : ''}`);
      if (brain.aiming !== null) {
        const len = GUNS[weaponOf(f) as 'pistol']?.range ?? 0;
        over.lineStyle(1.5, 0xff5a43, 0.6).lineBetween(f.x, f.y, f.x + Math.cos(brain.aiming) * len, f.y + Math.sin(brain.aiming) * len);
      }
    }

    for (const a of this.world.arrows) {
      const ang = Math.atan2(a.vy, a.vx);
      over.lineStyle(3, 0xe8d9b5).lineBetween(a.x - Math.cos(ang) * 22, a.y - Math.sin(ang) * 22, a.x, a.y);
    }
    for (const b of this.beams) {
      over.lineStyle(6 * (b.ttl / 0.12), 0xfff0b0).lineBetween(b.seg.x1, b.seg.y1, b.seg.x2, b.seg.y2);
    }
    const hour = this.minutes / 60;
    this.night.setFillStyle(0x0a1030, clamp((hour - 17.5) / 4, 0, 1) * 0.5);
  }

  private drawFighter(f: Fighter) {
    const g = this.over;
    const seg = weaponSeg(f);
    const phase = phaseOf(f);
    const a = attackOf(f);
    if (phase === 'active' && f.kind === 'slash' && a) {
      const p = clamp((f.t - a.windup) / a.active, 0, 1);
      g.fillStyle(0xffffff, 0.22).slice(f.x, f.y, a.range, f.facing - a.arc / 2, f.facing + a.arc * (p - 0.5), false).fillPath();
    }
    if (f.state === 'block') g.lineStyle(9, f.guardT <= 0.15 ? 0xffe28a : 0x7fb4d6, 0.45).lineBetween(seg.x1, seg.y1, seg.x2, seg.y2);
    this.drawWeapon(g, weaponOf(f), seg, f.state === 'draw' ? clamp(f.t / BOW.drawTime, 0, 1) : 0, phase === 'active');
    if (f.state === 'stun' && f.stun !== 'hit') {
      for (let i = 0; i < 3; i++) {
        const t = this.world.time * 6 + (i * Math.PI * 2) / 3;
        g.fillStyle(0xffe28a).fillCircle(f.x + Math.cos(t) * 15, f.y - 22 + Math.sin(t) * 5, 3);
      }
    }
  }

  private drawWeapon(g: Phaser.GameObjects.Graphics, id: WeaponId, s: Seg, draw: number, hot = false) {
    const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
    const c = Math.cos(ang);
    const n = Math.sin(ang);
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    const line = (w: number, color: number, from: number, to: number) =>
      g.lineStyle(w, color).lineBetween(s.x1 + c * len * from, s.y1 + n * len * from, s.x1 + c * len * to, s.y1 + n * len * to);
    const steel = hot ? 0xffffff : 0xcfd6dc;
    if (isMelee(id)) {
      const grip = { dagger: 0.3, sword: 0.2, spear: 0.78 }[id];
      line(id === 'spear' ? 4 : 5, 0x7a4e2a, 0, grip);
      line({ dagger: 5, sword: 7, spear: 7 }[id], steel, grip, 1);
      if (id === 'sword') {
        const x = s.x1 + c * len * grip;
        const y = s.y1 + n * len * grip;
        g.lineStyle(4, 0xe0a13c).lineBetween(x - n * 7, y + c * 7, x + n * 7, y - c * 7);
      }
    } else if (id === 'bow') {
      const mx = (s.x1 + s.x2) / 2;
      const my = (s.y1 + s.y2) / 2;
      g.lineStyle(4, 0xa8713d).beginPath().arc(mx - c * 12, my - n * 12, 20, ang - 1.1, ang + 1.1).strokePath();
      const tip = (k: number) => [mx - c * 12 + Math.cos(ang + k) * 20, my - n * 12 + Math.sin(ang + k) * 20] as const;
      const [ax, ay] = tip(-1.1);
      const [bx, by] = tip(1.1);
      const nx = mx - c * (3 + draw * 16);
      const ny = my - n * (3 + draw * 16);
      g.lineStyle(1.5, 0xf4ead7).lineBetween(ax, ay, nx, ny).lineBetween(bx, by, nx, ny);
      if (draw > 0) g.lineStyle(3, draw >= 1 ? 0xffe28a : 0xe8d9b5).lineBetween(nx, ny, nx + c * 32, ny + n * 32);
    } else {
      const size = { pistol: 0.7, shotgun: 1, rifle: 1.35 }[id];
      line(7, 0x4b3524, 0, 0.35);
      line(id === 'shotgun' ? 8 : 5, 0x8d959c, 0.3, size);
    }
  }

  private updateHud() {
    const p = this.player;
    const set = (k: string, text: string) => {
      if (this.hud[k].textContent !== text) this.hud[k].textContent = text;
    };
    set('clock', `Day ${this.day} of ${LAST_DAY}, ${clockText(this.minutes)}`);
    set('hpText', `${p.name}  ${Math.ceil(p.hp)} / ${p.maxHp}`);
    this.hud.hp.style.width = `${(p.hp / p.maxHp) * 100}%`;
    this.hud.guard.style.width = `${100 - p.meter}%`;
    const near = this.nearestPickup();
    set('note', this.noteT > 0 ? this.note : near ? `E: pick up ${near.data.weapon.id}` : '');
    const key = p.slots.map((s) => `${s.id}${s.ammo}`).join() + p.slot;
    if (this.hud.slots.dataset.key !== key) {
      this.hud.slots.dataset.key = key;
      this.hud.slots.replaceChildren(...p.slots.map((s, i) =>
        h('span', { class: i === p.slot ? 'on' : '' }, `${i + 1} ${s.id}${isGun(s.id) ? ` (${s.ammo})` : ''}`)));
    }
  }
}
