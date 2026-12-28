import * as Phaser from 'phaser';
import { put } from '../data/storage.ts';
import { DAY_END, DAY_START, LAST_DAY, clockText, intoWorld, oneOfEach } from '../data/types.ts';
import type { Pickup, Save, Snapshot } from '../data/types.ts';
import { Squad } from '../sim/ai.ts';
import { wake } from '../sim/enemies.ts';
import type { Awake } from '../sim/enemies.ts';
import { angleTo, clamp, dist, wrap } from '../sim/geometry.ts';
import type { Seg, Vec } from '../sim/geometry.ts';
import { EDGE, Hazards, noDangers } from '../sim/hazards.ts';
import type { Dangers } from '../sim/hazards.ts';
import { ALL_WEAPONS, GUNS, isGun } from '../sim/weapons.ts';
import type { AttackKind } from '../sim/weapons.ts';
import { INFECTION_TIME, World, idleIntent, weaponOf } from '../sim/world.ts';
import type { Cause, Fighter, Intent, SimEvent, Slot } from '../sim/world.ts';
import { BIOMES, PLAYER_SPEED } from '../world/biomes.ts';
import type { BiomeId } from '../world/biomes.ts';
import { ZoneEnv } from '../world/env.ts';
import { TUNNEL_SCALE, makeZone, placeOf } from '../world/interiors.ts';
import { holesAt, makeOverworld } from '../world/overworld.ts';
import type { Overworld } from '../world/overworld.ts';
import type { Box } from '../world/grid.ts';
import type { LootId, Portal, Spawn, Zone } from '../world/zone.ts';
import { drawAnglers, drawArrow, drawCure, drawEnemy, drawFighter, drawHazards, drawRipples, drawWeapon } from '../render/actors.ts';
import { Ground } from '../render/ground.ts';
import { Light } from '../render/light.ts';
import type { Shade } from '../render/light.ts';
import { GROUND } from '../render/paint.ts';
import { Music } from '../music.ts';
import { Controls, bindingText } from '../input.ts';
import type { Action } from '../input.ts';
import { controlsView } from '../ui/controls.ts';
import { button, h, show, ui } from '../ui/dom.ts';
import { fitImage, loadPortraits } from './CutsceneScene.ts';
import type { SceneData } from './CutsceneScene.ts';

const STEP = 1 / 120;
const MINUTES_PER_SECOND = 1; // a full day lasts 16 real minutes
const SPAWN_EVERY = 8; // the debug spawner
const MAX_SPAWNED = 4;
const PLAYER_TEAM = 0;
const SUPER_SPEED = 6; // times normal, for the debug key
const TURN_SPEED = 11; // radians per second when aiming with keys
// Enemies only run near you. They wake up well off screen and doze off again, keeping their wounds, once you are far away.
const WAKE = 1250;
const SLEEP = 1700;

const DEAD_LAND = 'This area seems entirely devoid of life. What happened here? Is something preventing life from existing?';
const TOO_FAR = 'You went too far.';
const DEATHS: Record<Cause, string> = {
  fall: 'There was no end\u2026 you kept falling.',
  tentacle: 'Something reached down from the sky and took you.',
  kraken: 'You made too much noise. Something in the deep heard it.',
  sinkhole: 'The sinkhole pulled you under.',
  icicle: 'A falling icicle got you.',
  infection: 'The infection won. You turned.',
  angler: 'The light was not a light.',
};

interface Item { id: string | null; item: LootId; slot: Slot | null; x: number; y: number; label: Phaser.GameObjects.Text; drop: Pickup | null }

export class GameScene extends Phaser.Scene {
  private save!: Save;
  private quit!: () => void;
  private over!: Overworld;
  private zone!: Zone;
  private env!: ZoneEnv;
  private world!: World;
  private squad!: Squad;
  private hazards!: Hazards;
  private ground: Ground | null = null;
  private light!: Light;
  private music!: Music;
  private player!: Fighter;
  private playerImg!: Phaser.GameObjects.Image;
  private people: Phaser.GameObjects.GameObject[] = [];
  private awake = new Map<string, Awake>();
  private asleep = new Map<string, Awake>();
  private labels = new Map<string, Phaser.GameObjects.Text>();
  private items: Item[] = [];
  private drops: Pickup[] = [];
  private taken = new Set<string>();
  private killed = new Set<string>();
  private visited = new Set<number>();
  private cures = 0;
  private pit!: Phaser.GameObjects.Graphics;
  private under!: Phaser.GameObjects.Graphics;
  private top!: Phaser.GameObjects.Graphics;
  private glow!: Phaser.GameObjects.Graphics;
  private beams: { seg: Seg; ttl: number }[] = [];
  private cam: Vec = { x: 0, y: 0 };
  private controls!: Controls;
  private aim = 0;
  private day = 1;
  private minutes = DAY_START;
  private acc = 0;
  private wakeT = 0;
  private spawnT = 0;
  private spawned = 0;
  private spawning = false;
  private fast = false;
  private paused = false;
  private mapOpen = false;
  private moving = false; // between two zones
  private outside = false;
  private pressed: AttackKind | null = null;
  private rollPressed = false;
  private note = '';
  private noteT = 0;
  private flavourT = 0;
  private hud: Record<string, HTMLElement> = {};

  init(data: SceneData) {
    this.save = data.save;
    this.quit = data.quit;
  }

  preload() {
    loadPortraits(this, this.save);
  }

  create() {
    this.over = makeOverworld(this.save.seed, this.save.config.world);
    this.pit = this.add.graphics().setDepth(1);
    this.under = this.add.graphics().setDepth(2);
    this.top = this.add.graphics().setDepth(20);
    this.light = new Light(this);
    this.glow = this.add.graphics().setDepth(31);
    this.music = new Music(this.save.config.world.music);
    this.playerImg = fitImage(this.add.image(0, 0, this.save.playerId), 48).setDepth(10);

    this.controls = new Controls(this.game.canvas, {
      active: () => (!this.paused || this.mapOpen) && !this.moving && this.player.state !== 'dead',
      press: (a) => this.onPress(a),
      escape: () => { if (!this.moving) (this.paused ? this.resume() : this.pause()); },
    });
    this.input.on('wheel', () => { if (!this.paused) this.swap(); });
    const onBlur = () => { if (!this.paused && !this.moving) this.pause(); };
    this.game.events.on('blur', onBlur);
    const fit = () => this.cameras.main.setZoom(Math.max(1, this.scale.height / 760));
    this.scale.on('resize', fit);
    let done = false;
    const cleanUp = () => {
      if (done) return;
      done = true;
      this.controls.destroy();
      this.music.destroy();
      this.game.events.off('blur', onBlur);
      this.scale.off('resize', fit);
    };
    this.events.once('shutdown', cleanUp);
    this.events.once('destroy', cleanUp);

    this.buildHud();
    fit();
    const fresh = !this.save.now;
    this.restore(this.save.now ?? this.firstMorning());
    if (fresh) this.checkpoint();
    this.cameras.main.fadeIn(400);
    if (import.meta.env.DEV) (window as unknown as { scene: GameScene }).scene = this;
  }

  // ---------- zones ----------

  /** Everyone else in the config stands around the start. They can't be talked to yet. */
  private placePeople() {
    const { start } = this.over;
    const people = [...this.save.config.contestants, ...this.save.config.others].filter((c) => c.id !== this.save.playerId);
    people.forEach((c, i) => {
      const a = (i / people.length) * Math.PI * 2 + 0.2;
      const x = start.x + Math.cos(a) * (i % 2 ? 420 : 360);
      const y = start.y + Math.sin(a) * (i % 2 ? 330 : 280);
      this.people.push(fitImage(this.add.image(x, y, c.id), 56).setDepth(5),
        this.add.text(x, y + 32, c.name, { fontSize: '13px', color: '#ece2d0', stroke: '#000', strokeThickness: 3, resolution: 2 }).setOrigin(0.5, 0).setDepth(5));
    });
  }

  /** Moves the player into a zone and sets it up. */
  private enterZone(id: string, at: Vec | string) {
    const zone = makeZone(this.save.seed, this.over, id) ?? this.over;
    this.zone = zone;
    this.env = new ZoneEnv(zone);
    let spot: Vec = typeof at === 'string' ? zone.portals.find((p) => p.id === at) ?? this.over.start : at;
    if (id !== zone.id) spot = this.over.start;
    if (!this.env.standable(spot.x, spot.y, 3)) spot = zone.portals.find((p) => !p.locked) ?? this.over.start;
    if (zone === this.over) spot = this.outOfHoles(spot);

    this.world = new World(0, 0, this.env);
    const old = this.player;
    const f = this.world.add({ name: old.name, team: PLAYER_TEAM, x: spot.x, y: spot.y, slots: old.slots, speed: this.pace() });
    Object.assign(f, { hp: old.hp, slot: old.slot, infected: old.infected, facing: old.facing, meter: old.meter });
    this.player = f;
    this.squad = new Squad();
    this.hazards = new Hazards();
    if (zone.id === 'void') this.hazards.enterVoid(spot);
    this.awake.clear();
    this.asleep.clear();
    this.labels.forEach((l) => l.destroy());
    this.labels.clear();
    this.beams = [];
    this.items.forEach((i) => i.label.destroy());
    this.items = [];
    for (const l of zone.loot) if (!this.taken.has(l.id)) this.addItem(l.item, null, l, l.id);
    for (const d of this.drops) if (d.zone === zone.id) this.addItem(d.weapon.id as LootId, d.weapon, d, null, d);
    this.people.forEach((p) => p.destroy());
    this.people = [];
    if (zone === this.over) this.placePeople();
    this.ground?.destroy();
    this.ground = new Ground(this, zone, this.over);
    this.wakeT = 0;
    this.spawnT = 3;
    this.outside = false;
    this.cam = { x: f.x, y: f.y };
    this.playerImg.setPosition(f.x, f.y);
  }

  private pace() {
    return PLAYER_SPEED * (this.fast ? SUPER_SPEED : 1);
  }

  /** Fades to black, changes zone, and fades back in. */
  private travel(zone: string, at: Vec | string) {
    if (this.moving) return;
    this.moving = true;
    this.controls.release();
    const cam = this.cameras.main;
    cam.fadeOut(240);
    cam.once('camerafadeoutcomplete', () => {
      this.enterZone(zone, at);
      this.draw();
      cam.fadeIn(280);
      this.moving = false;
      if (zone !== 'over') this.say(this.zone.name);
    });
  }

  private holes() {
    return this.zone === this.over ? holesAt(this.over, this.day, this.minutes) : [];
  }

  /** The hole can swallow a doorway. Coming out of one puts you at its edge instead of in it. */
  private outOfHoles(p: Vec): Vec {
    for (const hole of holesAt(this.over, this.day, this.minutes)) {
      if (dist(hole, p) > hole.r + 30) continue;
      const a = angleTo(hole, p);
      for (let k = 0; k < 40; k++) {
        const turn = a + (k % 2 ? 1 : -1) * k * 0.06;
        const q = { x: hole.x + Math.cos(turn) * (hole.r + 90), y: hole.y + Math.sin(turn) * (hole.r + 90) };
        if (this.over.hexes.at(q.x, q.y) && this.env.standable(q.x, q.y)) return q;
      }
    }
    return p;
  }

  /** How far outside the map a point is. Only the overworld has an outside. */
  private out(x: number, y: number) {
    return this.zone === this.over ? this.over.hexes.locate(x, y).out : -1;
  }

  /** The biome you are in, or the one the building you are in belongs to. */
  private biome(): BiomeId | null {
    if (this.zone !== this.over) return this.zone.biome;
    return this.over.hexes.at(this.player.x, this.player.y)?.biome ?? null;
  }

  // ---------- saving and time ----------

  private firstMorning(): Snapshot {
    const { x, y } = this.over.start;
    return {
      day: 1, minutes: DAY_START, zone: 'over', pickups: [], taken: [], killed: [], visited: [],
      player: { x, y, hp: 100, slots: [{ id: 'fists', ammo: 0 }], slot: 0, infected: null, cures: 0 },
    };
  }

  private snapshot(): Snapshot {
    const { x, y, hp, slots, slot, infected } = this.player;
    return structuredClone({
      day: this.day, minutes: this.minutes, zone: this.zone.id, player: { x, y, hp, slots, slot, infected, cures: this.cures },
      pickups: this.drops, taken: [...this.taken], killed: [...this.killed], visited: [...this.visited],
    });
  }

  private restore(from: Snapshot) {
    const s = oneOfEach(intoWorld(structuredClone(from), this.over.start));
    this.day = s.day;
    this.minutes = s.minutes;
    this.drops = s.pickups;
    this.taken = new Set(s.taken);
    this.killed = new Set(s.killed);
    this.visited = new Set(s.visited);
    this.cures = s.player.cures;
    const me = this.save.config.contestants.find((c) => c.id === this.save.playerId)!;
    // A stand-in, so entering the zone has somebody to move.
    this.player = new World(0, 0).add({ name: me.name, team: PLAYER_TEAM, x: 0, y: 0, slots: s.player.slots });
    Object.assign(this.player, { hp: s.player.hp, slot: s.player.slot, infected: s.player.infected });
    this.acc = 0;
    this.flavour('');
    this.enterZone(s.zone, { x: s.player.x, y: s.player.y });
  }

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
    this.killed.clear(); // the dead are replaced overnight
    this.player.hp = this.player.maxHp;
    // Dying always sends you back to this moment, so it has to be one you can survive.
    if (this.player.infected !== null) this.player.infected = INFECTION_TIME;
    this.enterZone(this.zone.id, this.safeSpot());
    this.checkpoint();
    this.cameras.main.fadeIn(900);
    this.say(`Day ${this.day}. You slept until 8:00 AM.`);
  }

  private safeSpot(): Vec {
    const p = { x: this.player.x, y: this.player.y };
    if (this.zone !== this.over) return p;
    const { hex, out } = this.over.hexes.locate(p.x, p.y);
    if (out > 0) return this.over.arrive[hex.index];
    for (const s of this.over.sinkholes) {
      if (dist(s, p) > s.r) continue;
      const a = angleTo(s, p);
      return { x: s.x + Math.cos(a) * (s.r + 40), y: s.y + Math.sin(a) * (s.r + 40) };
    }
    return p;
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
      clock: make('clock'), place: make('place'), sick: make('sick'), help: make('help'), slots: make('slots'), note: make('note'), flavour: make('flavour'),
      hp: h('i'), guard: h('i'), hpText: h('span'), overlay: h('div'),
    };
    show(h('div', { class: 'hud' },
      this.hud.clock, this.hud.place, this.hud.sick,
      this.hud.help, this.hud.flavour,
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
      `${k('block')}: hold to block, tap to parry`, `${k('roll')}: roll`, `${k('pickup')}: pick up, trade or enter`,
      `${k('swap')} or wheel: swap weapon and gun`, `${k('cure')}: take a cure`, `${k('map')}: map`, 'Esc: pause and save',
      `${k('spawner')}: spawner, ${k('heal')}: heal, ${k('fast')}: super speed (debug)`,
    ].map((t) => h('div', {}, t)));
  }

  private overlay(title: string, text: string, ...buttons: HTMLElement[]) {
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay' }, h('h1', {}, title), h('p', {}, text), ...buttons));
    ui().querySelector<HTMLButtonElement>('.overlay button')?.focus();
  }

  private pause() {
    if (this.player.state === 'dead') return;
    this.paused = true;
    this.mapOpen = false;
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
    this.mapOpen = false;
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

  /** Slow, centred text for the strange places. */
  private flavour(text: string) {
    this.hud.flavour.classList.toggle('on', !!text);
    if (text) this.hud.flavour.textContent = text;
    this.flavourT = 7;
  }

  /** Where the player is on the big map, even when indoors or underground. */
  private mapSpot(): Vec {
    const { id } = this.zone;
    if (id === 'tunnels') return { x: this.player.x / TUNNEL_SCALE, y: this.player.y / TUNNEL_SCALE };
    const [kind, which] = id.split(':');
    if (kind === 'in') return this.over.buildings.get(which)!;
    if (kind === 'cave') return this.over.hexes.hexes[Number(which)];
    return this.player;
  }

  private openMap() {
    if (this.zone.id === 'void') {
      this.say('The map makes no sense here');
      return;
    }
    this.paused = true;
    this.mapOpen = true;
    this.controls.release();
    const { hexes, outer, inner } = this.over.hexes;
    const svg = (tag: string, attrs: Record<string, string | number>, ...kids: (Node | string)[]) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      el.append(...kids);
      return el;
    };
    const xs = hexes.map((q) => q.x);
    const ys = hexes.map((q) => q.y);
    const [x0, y0] = [Math.min(...xs) - inner * 1.05, Math.min(...ys) - outer * 1.05];
    const box = `${x0} ${y0} ${Math.max(...xs) + inner * 1.05 - x0} ${Math.max(...ys) + outer * 1.05 - y0}`;
    const size = inner / 5700; // text and lines are sized for normal biomes
    const me = this.mapSpot();
    const map = svg('svg', { viewBox: box, class: 'map', role: 'group', 'aria-label': 'Map' },
      ...hexes.map((q) => {
        const seen = this.visited.has(q.index);
        const pts = Array.from({ length: 6 }, (_, i) => {
          const a = ((i * 60 - 30) * Math.PI) / 180;
          return `${q.x + Math.cos(a) * outer},${q.y + Math.sin(a) * outer}`;
        }).join(' ');
        const name = seen ? BIOMES[q.biome] : '?';
        const g = svg('g', { class: `jump${!seen || ['forest', 'newtown', 'downtown', 'oldtown'].includes(q.biome) ? ' dark' : ''}`, tabindex: 0, role: 'button', 'aria-label': `Jump to ${seen ? name : 'an unknown biome'}` },
          svg('polygon', { points: pts, fill: !seen ? '#2a2521' : q.biome === 'ocean' ? '#55a3b5' : GROUND[q.biome] }),
          svg('text', { transform: `translate(${q.x} ${q.y}) scale(${size})` }, name));
        const go = () => {
          this.resume();
          this.travel('over', this.over.arrive[q.index]);
        };
        g.addEventListener('click', go);
        g.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') go(); });
        return g;
      }),
      svg('circle', { cx: me.x, cy: me.y, r: 330 * size, fill: '#c8473a', stroke: '#fff', 'stroke-width': 110 * size }));
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay' }, h('h1', {}, 'Map'),
      map as unknown as HTMLElement, h('p', { class: 'dim' }, 'The red dot is you. Click a biome to jump there (debug).'),
      button('Close', () => this.resume(), 'primary')));
    ui().querySelector<HTMLButtonElement>('.overlay > button')?.focus();
  }

  // ---------- play ----------

  private swap() {
    this.world.switchTo(this.player, 1 - this.player.slot);
  }

  private onPress(action: Action) {
    if (this.mapOpen) {
      if (action === 'map') this.resume();
      return;
    }
    if (action === 'thrust' || action === 'slash') this.pressed = action;
    else if (action === 'roll') this.rollPressed = true;
    else if (action === 'pickup') this.interact();
    else if (action === 'weapon') this.world.switchTo(this.player, 0);
    else if (action === 'gun') this.world.switchTo(this.player, 1);
    else if (action === 'swap') this.swap();
    else if (action === 'cure') this.takeCure();
    else if (action === 'map') this.openMap();
    else if (action === 'heal') {
      this.player.hp = this.player.maxHp;
      this.player.infected = null;
      this.say('Healed and cured (debug)');
    } else if (action === 'fast') {
      this.fast = !this.fast;
      this.player.speed = this.pace();
      this.say(this.fast ? 'Super speed on (debug)' : 'Super speed off');
    } else if (action === 'spawner') {
      this.spawning = !this.spawning;
      this.say(this.spawning ? 'Enemy spawner on' : 'Enemy spawner off');
    }
  }

  private takeCure() {
    if (!this.cures) this.say("You don't have a cure");
    else if (this.player.infected === null) this.say("You aren't infected");
    else {
      this.cures--;
      this.player.infected = null;
      this.say('Cured');
    }
  }

  private nearestItem(): Item | undefined {
    return this.items.filter((p) => dist(p, this.player) < 48).sort((a, b) => dist(a, this.player) - dist(b, this.player))[0];
  }

  private nearestPortal(): Portal | undefined {
    return this.zone.portals.filter((p) => dist(p, this.player) < 52).sort((a, b) => dist(a, this.player) - dist(b, this.player))[0];
  }

  private interact() {
    const item = this.nearestItem();
    if (item) return this.pickUp(item);
    const p = this.nearestPortal();
    if (!p) return;
    if (p.locked) this.say(p.locked);
    else this.travel(p.zone, p.at);
  }

  private pickUp(p: Item) {
    // Swapping mid-swing would change the attack halfway through.
    if (this.player.state !== 'idle') return;
    let old: Slot | null = null;
    if (p.item === 'cure') {
      this.cures++;
      this.say('Picked up a cure');
    } else {
      const id = p.item;
      if (!isGun(id) && this.player.slots[0].id === id) {
        this.say(`You already have a ${id}`);
        return;
      }
      old = this.world.give(this.player, id, p.slot?.ammo ?? (isGun(id) ? GUNS[id].ammo : 0));
      this.say(old ? `Swapped your ${old.id} for the ${id}` : `Picked up the ${id}`);
    }
    p.label.destroy();
    this.items.splice(this.items.indexOf(p), 1);
    if (p.id) this.taken.add(p.id);
    if (p.drop) this.drops.splice(this.drops.indexOf(p.drop), 1);
    if (old) {
      const drop: Pickup = { weapon: old, x: p.x, y: p.y, zone: this.zone.id };
      this.drops.push(drop);
      this.addItem(old.id as LootId, old, drop, null, drop);
    }
  }

  private addItem(item: LootId, slot: Slot | null, at: Vec, id: string | null, drop: Pickup | null = null) {
    this.items.push({
      id, item, slot, x: at.x, y: at.y, drop,
      label: this.add.text(at.x, at.y + 16, item, { fontSize: '12px', color: '#f1d9a6', stroke: '#000', strokeThickness: 3, resolution: 2 })
        .setOrigin(0.5, 0).setDepth(3),
    });
  }

  // ---------- enemies ----------

  /** Wakes enemies near the player and puts far ones to sleep. */
  private rouse() {
    const p = this.player;
    for (const s of this.zone.spawns) {
      if (this.awake.has(s.id) || this.killed.has(s.id)) continue;
      const dozing = this.asleep.get(s.id);
      if (dist(dozing?.me ?? s, p) > WAKE) continue;
      if (dozing) {
        this.asleep.delete(s.id);
        this.world.fighters.push(dozing.me);
        this.enlist(dozing);
      } else this.enlist(wake(this.world, s));
    }
    for (const [id, e] of this.awake) {
      if (dist(e.me, p) < SLEEP) continue;
      this.dismiss(id);
      e.brain?.forget();
      if (!id.startsWith('debug')) this.asleep.set(id, e);
    }
    const holes = this.holes();
    for (const i of this.items) i.label.setVisible(!holes.some((q) => dist(q, i) < q.r));
  }

  private enlist(e: Awake) {
    this.awake.set(e.spawn.id, e);
    if (e.brain) this.squad.brains.push(e.brain);
  }

  private dismiss(id: string) {
    const e = this.awake.get(id);
    if (!e) return;
    this.awake.delete(id);
    this.squad.brains = this.squad.brains.filter((b) => b !== e.brain);
    this.world.fighters = this.world.fighters.filter((f) => f !== e.me);
    this.labels.get(id)?.destroy();
    this.labels.delete(id);
  }

  /** The debug spawner: works through every weapon, close enough to notice you. */
  private spawnTest() {
    if ([...this.awake.keys()].filter((k) => k.startsWith('debug')).length >= MAX_SPAWNED) return;
    for (let t = 0; t < 30; t++) {
      const a = Math.random() * Math.PI * 2;
      const at = { x: this.player.x + Math.cos(a) * 340, y: this.player.y + Math.sin(a) * 340 };
      if (!this.env.standable(at.x, at.y) || !this.world.sees(this.player, at)) continue;
      const spawn: Spawn = { id: `debug${this.spawned}`, ...at, kind: 'modern' };
      const e = wake(this.world, spawn, Math.random, ALL_WEAPONS[this.spawned++ % ALL_WEAPONS.length]);
      e.me.facing = angleTo(e.me, this.player);
      this.enlist(e);
      return;
    }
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

  private view(): Box {
    const { zoom } = this.cameras.main;
    const w = this.scale.width / zoom / 2;
    const hh = this.scale.height / zoom / 2;
    return { x0: this.cam.x - w, y0: this.cam.y - hh, x1: this.cam.x + w, y1: this.cam.y + hh };
  }

  update(_time: number, deltaMs: number) {
    const dt = Math.min(deltaMs / 1000, 0.1);
    this.noteT -= dt;
    this.flavourT -= dt;
    if (this.flavourT <= 0) this.hud.flavour.classList.remove('on');
    if (!this.paused && !this.moving) {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        this.tick();
        if (this.paused || this.moving) break;
      }
      this.beams.forEach((b) => { b.ttl -= dt; });
      this.beams = this.beams.filter((b) => b.ttl > 0);
      const k = 1 - Math.exp(-9 * dt);
      this.cam.x += (this.player.x - this.cam.x) * k;
      this.cam.y += (this.player.y - this.cam.y) * k;
    }
    this.music.play(this.biome(), placeOf(this.over, this.zone.id));
    this.music.update(dt, this.paused);
    this.draw();
    this.updateHud();
  }

  private tick() {
    const p = this.player;
    const inVoid = this.zone.id === 'void';
    if (p.state !== 'dead') {
      // Time stands still in the void, or a new day could begin there with no way out.
      if (!inVoid) this.minutes += STEP * MINUTES_PER_SECOND;
      if (this.minutes >= DAY_END) {
        this.endDay();
        return;
      }
      this.explore();
      this.wakeT -= STEP;
      if (this.wakeT <= 0) {
        this.wakeT = 0.25;
        this.rouse();
      }
      this.spawnT -= STEP;
      if (this.spawnT <= 0) {
        this.spawnT = SPAWN_EVERY;
        if (this.spawning && !inVoid) this.spawnTest();
      }
    }
    this.squad.coordinate(this.player, STEP);
    const intents = new Map<number, Intent>([[this.player.id, this.playerIntent()]]);
    const { shadow } = this.hazards;
    for (const b of this.squad.brains) {
      b.hush = !!shadow && b.me.depth > 0 && dist(shadow, b.me) < 650;
      intents.set(b.me.id, b.think(this.world, this.player, this.squad.brains, STEP, this.squad.trail));
    }
    for (const e of this.awake.values()) if (e.antlion) intents.set(e.me.id, e.antlion.think(this.world, STEP));
    this.world.step(STEP, intents);
    this.hazards.step(this.world, this.player, STEP, this.dangers(), this.view());
    this.squad.observe(this.world, this.player, this.world.events);
    for (const e of this.world.events) this.react(e);
  }

  /** Notices where the player has got to: new biomes, the dead land, and the point of no return. */
  private explore() {
    if (this.zone !== this.over) return;
    const { x, y } = this.player;
    const { hex, out } = this.over.hexes.locate(x, y);
    if (out < 0) this.visited.add(hex.index);
    if (out > 0 && !this.outside) {
      this.outside = true;
      this.flavour(DEAD_LAND);
    } else if (out < -200) this.outside = false;
    if (out > EDGE.void) {
      // No fade and no jump: the ground, the fog and your position all stay the same. Only the map is gone.
      const { vx, vy, state, t, rollDir } = this.player;
      const cam = { ...this.cam };
      this.enterZone('void', { x, y });
      Object.assign(this.player, { vx, vy, state, t, rollDir });
      this.cam = cam;
      this.flavour(TOO_FAR);
    }
  }

  private dangers(): Dangers {
    const d = noDangers();
    d.void = this.zone.id === 'void';
    d.icicles = this.zone.icicles;
    if (this.zone === this.over) {
      d.out = (x, y) => this.out(x, y);
      d.holes = this.holes();
      d.sinkholes = this.over.sinkholes;
    }
    return d;
  }

  private react(e: SimEvent) {
    if (e.type === 'beam') this.beams.push({ seg: e.seg, ttl: 0.12 });
    else if (e.type === 'hit') {
      this.float(e.x, e.y, `-${Math.ceil(e.damage)}`, e.id === this.player.id ? '#ff8a73' : '#ffffff');
      if (e.id === this.player.id) this.cameras.main.shake(90, 0.004);
    } else if (e.type === 'infected' && e.id === this.player.id) {
      this.float(this.player.x, this.player.y - 20, 'INFECTED', '#b6d957');
      this.say(this.cures ? `Infected! Press ${bindingText(this.controls.settings, 'cure')} to take a cure` : 'Infected! Find a cure before you turn');
    } else if (e.type === 'parried') this.float(e.x, e.y, 'PARRY', '#ffe28a');
    else if (e.type === 'blocked') this.float(e.x, e.y, 'BLOCK', '#a9d3ec');
    else if (e.type === 'clash') this.float(e.x, e.y, 'CLASH', '#ffc46b');
    else if (e.type === 'broken') {
      const f = this.world.get(e.id)!;
      this.float(f.x, f.y - 20, 'GUARD BROKEN', '#ff8a73');
    } else if (e.type === 'empty' && e.id === this.player.id) this.say('Out of ammo');
    else if (e.type === 'death') {
      if (e.id === this.player.id) this.die(this.world.get(e.by), e.cause);
      else this.enemyDied(e.id);
    }
  }

  private enemyDied(id: number) {
    for (const [key, e] of this.awake) {
      if (e.me.id !== id) continue;
      if (!key.startsWith('debug')) this.killed.add(key);
      this.dismiss(key);
      return;
    }
  }

  private die(by?: Fighter, cause?: Cause) {
    const w = by && weaponOf(by);
    const text = cause ? DEATHS[cause]
      : by ? `The ${by.name}${w && w !== 'fists' ? ` with the ${w}` : ''} got you at ${clockText(this.minutes)}.` : `Something got you at ${clockText(this.minutes)}.`;
    this.overlay('You died', text,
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
    const { under, top, pit, glow, player: p } = this;
    const time = this.world.time;
    const view = this.view();
    this.cameras.main.centerOn(this.cam.x, this.cam.y);
    this.ground!.update(view, p, this.holes());
    for (const g of [under, top, pit, glow]) g.clear();

    for (const hole of this.holes()) {
      if (dist(hole, this.cam) > hole.r + 1600) continue;
      for (const [grow, color] of [[26, 0xd9d9de], [14, 0x9a9aa4], [5, 0x3a3a42], [0, 0x000000]]) pit.fillStyle(color).fillCircle(hole.x, hole.y, hole.r + grow);
    }
    for (const i of this.items) {
      if (!i.label.visible || dist(i, this.cam) > 1400) continue;
      under.fillStyle(0x000000, 0.25).fillEllipse(i.x, i.y + 6, 44, 14);
      if (i.item === 'cure') drawCure(under, i.x, i.y);
      else drawWeapon(under, i.item, { x1: i.x - 16, y1: i.y, x2: i.x + 18, y2: i.y }, 0);
    }

    const bob = p.state === 'idle' && !p.depth && Math.hypot(p.vx, p.vy) > 5 ? Math.abs(Math.sin(time * 11)) * 4 : 0;
    this.playerImg.setPosition(p.x, p.y - bob);
    this.playerImg.rotation = p.state === 'roll' ? (p.t / 0.28) * Math.PI * 2 * (Math.cos(p.rollDir) < 0 ? -1 : 1) : 0;
    this.playerImg.setAlpha(p.state === 'dead' ? 0.35 : 1);
    if (!p.depth) under.fillStyle(0x000000, 0.3).fillEllipse(p.x, p.y + 18, 34, 12);
    drawHazards(under, top, this.hazards, time);
    drawRipples(top, p, time);
    if (p.state !== 'dead') drawFighter(top, p, time);

    for (const [id, e] of this.awake) {
      drawEnemy(under, top, e, time);
      this.drawLabel(id, e);
    }
    for (const a of this.world.arrows) drawArrow(top, a);
    for (const b of this.beams) top.lineStyle(6 * (b.ttl / 0.12), 0xfff0b0).lineBetween(b.seg.x1, b.seg.y1, b.seg.x2, b.seg.y2);
    drawAnglers(glow, this.hazards, p, time);
    this.light.update(view, this.shades());
  }

  /** What each fighter is thinking, for testing the AI. */
  private drawLabel(id: string, e: Awake) {
    let label = this.labels.get(id);
    const b = e.brain;
    const show = !!b?.alert && b.styleName !== 'shambler' && b.styleName !== 'hunter';
    if (!show) {
      label?.setVisible(false);
      return;
    }
    if (!label) {
      label = this.add.text(0, 0, '', { fontSize: '11px', align: 'center', color: '#fff', stroke: '#000', strokeThickness: 3, resolution: 2 }).setOrigin(0.5, 1).setDepth(21);
      this.labels.set(id, label);
    }
    const knows = b.memory.summary();
    const text = `${b.styleName}: ${b.lastPlan}${knows ? `\nknows ${knows}` : ''}`;
    label.setVisible(true).setPosition(e.me.x, e.me.y - 31);
    if (label.text !== text) label.setText(text);
  }

  /** Darkness, fog and night, from the bottom layer to the top one. */
  private shades(): ((x: number, y: number) => Shade)[] {
    const out: ((x: number, y: number) => Shade)[] = [];
    const p = this.player;
    const { dark, outdoor } = this.zone;
    if (dark > 0) out.push((x, y) => ({ r: 6, g: 5, b: 8, a: dark * clamp((Math.hypot(x - p.x, y - p.y) - 130) / 330, 0, 1) }));
    const night = outdoor ? clamp((this.minutes / 60 - 17.5) / 4, 0, 1) * 0.5 : 0;
    if (night > 0) out.push(() => ({ r: 10, g: 16, b: 48, a: night }));
    const inVoid = this.zone.id === 'void';
    if (inVoid || this.out(p.x, p.y) > -1200) {
      const thick = (x: number, y: number) => (inVoid ? 1 : clamp(this.out(x, y) / 3600, 0, 1));
      if (inVoid || thick(p.x, p.y) > 0 || this.out(p.x, p.y) > -1200) {
        out.push((x, y) => ({ r: 122, g: 124, b: 130, a: 0.95 * thick(x, y) * clamp((Math.hypot(x - p.x, y - p.y) + 60) / 430, 0.2, 1) }));
      }
    }
    if (inVoid) out.push((x, y) => ({ r: 0, g: 0, b: 0, a: this.hazards.darkness(x, y) }));
    return out;
  }

  private updateHud() {
    const p = this.player;
    const set = (k: string, text: string) => {
      if (this.hud[k].textContent !== text) this.hud[k].textContent = text;
    };
    const inVoid = this.zone.id === 'void';
    const biome = this.biome();
    // Fully dark means a blank screen, health bar included.
    this.hud.clock.parentElement!.classList.toggle('blind', inVoid && p.state !== 'dead' && this.hazards.darkness(p.x, p.y) > 0.95);
    set('clock', inVoid ? '' : `Day ${this.day} of ${LAST_DAY}, ${clockText(this.minutes)}`);
    set('place', this.zone !== this.over ? this.zone.name : biome ? BIOMES[biome] : '');
    set('sick', p.infected === null ? '' : `Infected. You turn in ${Math.floor(p.infected / 60)}h ${Math.floor(p.infected % 60)}m.`);
    set('hpText', `${p.name}  ${Math.ceil(p.hp)} / ${p.maxHp}`);
    this.hud.hp.style.width = `${(p.hp / p.maxHp) * 100}%`;
    this.hud.guard.style.width = `${100 - p.meter}%`;
    const item = this.nearestItem();
    const portal = this.nearestPortal();
    const e = bindingText(this.controls.settings, 'pickup');
    set('note', this.noteT > 0 ? this.note : item ? `${e}: pick up the ${item.item}` : portal ? `${e}: ${portal.label.toLowerCase()}` : '');
    const key = `${p.slots.map((s) => `${s.id}${s.ammo}`).join()}${p.slot}/${this.cures}`;
    if (this.hud.slots.dataset.key !== key) {
      this.hud.slots.dataset.key = key;
      this.hud.slots.replaceChildren(...p.slots.map((s, i) =>
        h('span', { class: i === p.slot ? 'on' : '' }, `${i + 1} ${s.id}${isGun(s.id) ? ` (${s.ammo})` : ''}`)),
      ...(this.cures ? [h('span', {}, `Cures: ${this.cures}`)] : []));
    }
  }
}
