import * as Phaser from 'phaser';
import { list, put } from '../data/storage.ts';
import { remember } from '../data/cast.ts';
import { DAY_END, DAY_START, LAST_DAY, MAX_DAY, MAX_STUFF, SURVIVORS, clockText, SPECTATOR, completed, freshStory, intoWorld, oneOfEach, hostsOf, CLOCK } from '../data/types.ts';
import { TOWER, towerStep } from '../minds/quest.ts';
import type { Character, Pickup, Save, Snapshot, Story, Stuff } from '../data/types.ts';
import { CANTEEN, FOODS, FOOD_IDS, MEDKIT, SIP, SODA, TORCH_TIME, TWO_HANDED, drink, eat, emptyBag, freshVitals, rest, stepVitals } from '../sim/survival.ts';
import type { Bag, FoodId, Vitals } from '../sim/survival.ts';
import { AGGRO, Brain, Squad, keepClear, shun } from '../sim/ai.ts';
import { AWARE, around, share } from '../sim/battle.ts';
import type { Hunter } from '../sim/battle.ts';
import { opener, smallTalk } from '../minds/instinct.ts';
import { makeEnding } from '../minds/ending.ts';
import { FATE_TEXT, STATE_TEXT, WANT_TEXT, lacks } from '../minds/care.ts';
import type { Want } from '../minds/care.ts';
import { BREAKS, nudge, readSociety, serves } from '../minds/mind.ts';
import type { Body, Bond, Break, Camp, Entry, EventNode, GameEvent, LoreNote, Mind, Result, Step, Talk } from '../minds/mind.ts';
import { placesOf, squeeze, stageAt } from '../minds/events.ts';
import { fill, pagesOf } from '../minds/scenes.ts';
import { RUN, SEATS, Society, TICK, beyond, freshSociety } from '../minds/society.ts';
import type { Quest } from '../minds/society.ts';
import { letterView } from '../ui/letter.ts';
import { waiting } from '../minds/letter.ts';
import { plainOpening } from '../minds/opening.ts';
import type { Opening } from './OpeningScene.ts';
import { exchangeView } from '../ui/exchange.ts';
import { campfireView } from '../ui/campfire.ts';
import { trapView } from '../ui/trap.ts';
import { hauntTalk } from '../minds/haunts.ts';
import { firesOf, gossip, welcome } from '../minds/visit.ts';
import type { Fire } from '../minds/visit.ts';
import { CROW_HITS, TRAP_TIME } from '../minds/crow.ts';
import { plainCamp, readCampReply, writeCamp } from '../minds/camp.ts';
import { KINDS, TOUGH, leaves, wake } from '../sim/enemies.ts';
import { FACTIONS, factionOf } from '../sim/factions.ts';
import { QUIET_DAYS, War, readWar, standings } from '../sim/war.ts';
import type { Band } from '../sim/war.ts';
import type { Awake } from '../sim/enemies.ts';
import { angleTo, clamp, dist, wrap } from '../sim/geometry.ts';
import type { Seg, Vec } from '../sim/geometry.ts';
import { EDGE, Hazards, noDangers } from '../sim/hazards.ts';
import type { Dangers } from '../sim/hazards.ts';
import { ALL_WEAPONS, GEAR_IDS, GEAR_NAMES, GUNS, THROW, isGun, isMelee } from '../sim/weapons.ts';
import type { AttackKind, GearId } from '../sim/weapons.ts';
import { INFECTION_TIME, World, idleIntent, isTold, weaponOf } from '../sim/world.ts';
import type { Cause, Fighter, Intent, SimEvent, Slot } from '../sim/world.ts';
import { BIOMES, PLAYER_SPEED } from '../world/biomes.ts';
import type { BiomeId, PlaceId } from '../world/biomes.ts';
import { CRATER, DOOM_DAY, MAX_CRATERS, Ship, VANISH_DAY, deadDepth, deadZone } from '../world/doom.ts';
import type { Blast } from '../world/doom.ts';
import { Rng } from '../world/rng.ts';
import { ZoneEnv, indoorWay } from '../world/env.ts';
import { TUNNEL_SCALE, makeZone, placeOf } from '../world/interiors.ts';
import { holesAt, makeOverworld } from '../world/overworld.ts';
import type { Overworld } from '../world/overworld.ts';
import type { Box } from '../world/grid.ts';
import { PART_IDS, PART_NAMES } from '../world/zone.ts';
import type { Feature, Solid, Loot, LootId, PartId, Portal, Spawn, Zone } from '../world/zone.ts';
import { drawAnglers, drawArrow, drawBanner, drawBlast, drawBlood, drawBoom, drawEnemy, drawGadget, drawHelp, drawMark, drawRopes, drawFighter, drawFlame, drawHazards, drawItem, drawNote, drawRipples, drawShip, drawSkull } from '../render/actors.ts';
import { Ground } from '../render/ground.ts';
import { Light } from '../render/light.ts';
import type { Shade } from '../render/light.ts';
import { DEAD_GROUND, GROUND } from '../render/paint.ts';
import { Music } from '../music.ts';
import { Sound, shotOf } from '../sound.ts';
import type { SoundId } from '../sound.ts';
import { endingView } from '../ui/ending.ts';
import { Controls, bindingText } from '../input.ts';
import type { Action } from '../input.ts';
import { controlsView } from '../ui/controls.ts';
import { button, h, dialogue, show, ui } from '../ui/dom.ts';
import { fitImage, loadPortraits } from './OpeningScene.ts';
import type { SceneData } from './OpeningScene.ts';
import { askForAbyss, askForFlight, leapOf, plainAbyss, plainFlight, readLast } from '../minds/last.ts';
import type { Abyss, AbyssScene, Duel, LastScene, Said } from '../minds/last.ts';
import { aloneLines, dreamLines, finaleLines, finaleOf, flightLines, masterminds } from './finale.ts';
import type { Line } from './finale.ts';

const STEP = 1 / 120;
const SPAWN_EVERY = 10; // the debug spawner
const MAX_SPAWNED = 4;
const PLAYER_TEAM = 0;
const SUPER_SPEED = 6; // times normal, for the debug key
const TURN_SPEED = 11; // radians per second when aiming with keys
// Enemies only run near you. They wake up well off screen and doze off again, keeping their wounds, once you are far away.
const WAKE = 1250;
const SLEEP = 1700;

const FOG_TIME = 45; // seconds on dead ground before it swallows you, once the map is dying
const NEAR_FOE = 450; // enemies this close wear your mind down
const HOLE_SIGHT = 2800;
const NOTICE = 0.25; // seconds until people notice that the ship is aiming at the ground near them
const TALK_RANGE = 75;
const SHOUT_RANGE = 260; // somebody you are fighting can hear you from further away
const EVENT_GAP = 30; // seconds between two events
const GHOST_SPEED = 1100; // the camera of somebody who only watches
const MAX_DROPS = 110; // weapons lying around on the whole map
const BREATH = 15; // seconds you can stay under water
const REPAIR = 50; // seconds of work on the plane, alone
const BODILESS: Cause[] = ['fall', 'tentacle', 'kraken', 'sinkhole', 'crater', 'burn', 'laser', 'angler']; // deaths that leave nothing behind
const BEAT_TIME = 4; // seconds the arrows of the hourly heartbeat stay
const BEAT_DRIFT = 0.35; // how far off they can point, in radians. About 20 degrees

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
  hunger: 'You starved.',
  thirst: 'You died of thirst.',
  cold: 'You froze solid.',
  mind: 'Your mind gave out. You went insane.',
  burn: 'The dead land reached the walls. Everything went white.',
  laser: 'The sky opened, and there was only light.',
  blast: 'The explosion got you.',
  drowned: 'You ran out of air.',
  crater: 'The crater was much deeper than it looked. The fall killed you.',
};

interface Item { id: string | null; item: LootId; slot: Slot | null; x: number; y: number; label: Phaser.GameObjects.Text; drop: Pickup | null; stuff: Stuff | null }
const label = (item: LootId) => PART_NAMES[item as PartId] ?? GEAR_NAMES[item as GearId] ?? item;

export class GameScene extends Phaser.Scene {
  private save!: Save;
  private quit!: () => void;
  private over!: Overworld;
  private zone!: Zone;
  private env!: ZoneEnv;
  private world!: World;
  private squad!: Squad;
  /** Enemies fight in packs, one for each person they are after. The player's is `squad`. */
  private packs = new Map<number, Squad>();
  private society!: Society;
  private overEnv!: ZoneEnv; // the rules outside, for everyone who is there while you aren't
  private societyT = 0;
  private eventT = 12; // seconds until an event may happen
  private white: { x: number; y: number; r: number }[] = [];
  private bubbles = new Map<string, { text: Phaser.GameObjects.Text; t: number }>();
  private remains: { body: Vec; parts: Phaser.GameObjects.GameObject[] }[] = [];
  private hazards!: Hazards;
  private ground: Ground | null = null;
  private light!: Light;
  private music!: Music;
  private sfx!: Sound;
  private walked: Vec & { d: number; beat: number } = { x: 0, y: 0, d: 0, beat: 0 }; // for footsteps and the heartbeat
  private last: Entry | null = null; // how you died, while the screen that says so is open
  private player!: Fighter;
  private playerImg!: Phaser.GameObjects.Image;
  private people: Phaser.GameObjects.GameObject[] = [];
  private faces = new Map<string, { img: Phaser.GameObjects.Image; label: Phaser.GameObjects.Text }>();
  private hosts: Phaser.GameObjects.Image[] = []; // the masterminds, waiting at the bottom
  private vitals: Vitals = freshVitals();
  private bag: Bag = emptyBag();
  private story: Story = freshStory();
  private ship = new Ship();
  private fog = 0; // 0 to 1
  private foes = 0;
  private wall: Vec[][] = []; // the outline of the wall around downtown
  private pits: { x: number; y: number; r: number; crater: true }[] = []; // craters near you
  private blight!: Light;
  private scripted = false; // dialogue or an ending is on screen
  private talkNext: (() => void) | null = null;
  private met = false;
  private dreaming = false;
  private bed: [string, Vec] | null = null; // where you are really sleeping
  private wakeUp: (() => void) | null = null;
  private boss = false;
  private war!: War;
  private hull: { paint: Feature | null; solid: Solid | null } | null = null; // the plane, when it stands there
  private way: Vec[] = []; // how raiders get from the door to the hall
  private real = new Set<number>(); // bands that are fighters right now
  private rows = 0; // makes the ids of a base's garrison unique
  private fresh = false; // a restored moment: what lies around in the old world doesn't count
  private booms: { x: number; y: number; r: number; t: number }[] = [];
  private armed = new Set<string>(); // creatures that already threw their grenade
  private breath = 1;
  private fixing = false;
  private hammered = 0; // the last day you heard somebody else work on the plane
  private noiseT = 0;
  private aloneT = 0;
  private warned = 0;
  private touchedWall = false;
  private awake = new Map<string, Awake>();
  private asleep = new Map<string, Awake>();
  private lowered = new Set<number>(); // fighters who hold their weapon down because they are talking
  private stocks = new Map<string, Loot[]>();
  private hunters = 0; // everything that is after you, seen or not
  /** Who a creature went for first, and how much everybody has hurt it since. */
  private swaps = new Map<number, number>(); // when a creature may change its mind again
  private grudges = new Map<number, { prey: number | null; by: Map<number, number> }>();
  private helpers: Record<number, Set<number>> = {}; // everybody who landed a hit on a creature
  private careT = 0;
  private gifts: { by: string; to: string; want: Want; t: number }[] = []; // on their way from one hand to the other
  private asked = new Map<string, number>(); // when you last heard about what somebody needs
  private heard = new Set<number>(); // raids you know about
  private wounds = new Map<number, Set<string>>(); // and everybody that creature has hurt
  private struck = new Map<string, number[]>(); // when creatures last hit somebody
  private rallied = false; // your friends saw that you need help, and keep at it until nothing is after you
  private items: Item[] = [];
  private drops: Pickup[] = [];
  private taken = new Set<string>();
  private killed = new Set<string>();
  private visited = new Set<number>();
  private cures = 0;
  private medkits = 0;
  private hour = -1; // the last hour that started, for the heartbeat
  private beat: { t: number; marks: (Vec | null)[]; again: boolean } | null = null; // where the arrows point. Null means right here
  private felt = false; // the heartbeat has been explained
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
  private ring: Loot[] = []; // the debug items around the start
  private fast = false;
  private lastWords: string[] = [];
  private scene2: AbyssScene | null = null; // what happens at the abyss
  private settling = false; // the last fights are on
  private fogged = new Map<string, number>(); // how long somebody has been standing on dead ground
  private gone: string[] = []; // who has just left in the plane with you
  private lastTitle = '';
  private calm = 0; // seconds without anybody fighting down there
  private lost: { how: Break; t: number; dark: number; still: number; at: Vec; brain: Brain | null } | null = null; // your mind is gone, and this is how it ends
  private follow: string | null = null; // who the camera stays with while you watch
  private told = false; // you have been told that it's over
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
    // Saves from before an update miss whatever was added since.
    const ids = this.save.config.contestants.map((c) => c.id);
    for (const s of new Set([this.save.now, this.save.dayStart])) if (s?.society) s.society = readSociety(s.society, ids, this.save.playerId) ?? undefined;
    this.over = makeOverworld(this.save.seed, this.save.config.world);
    this.ring = this.over.loot.filter((l) => l.id.startsWith('start.'));
    this.placeRing();
    this.overEnv = new ZoneEnv(this.over);
    this.scatterArms();
    this.pit = this.add.graphics().setDepth(1);
    this.under = this.add.graphics().setDepth(2);
    this.top = this.add.graphics().setDepth(20);
    this.light = new Light(this);
    this.blight = new Light(this, 'blight', 1);
    this.wall = [...this.over.sealed].map((i) => this.over.hexes.outline(this.over.hexes.hexes[i]));
    this.glow = this.add.graphics().setDepth(31);
    this.music = new Music(this.save.config.world.music);
    this.sfx = new Sound();
    this.playerImg = fitImage(this.add.image(0, 0, this.watching ? this.save.config.contestants[0].id : this.save.playerId), 48).setDepth(10);

    this.controls = new Controls(this.game.canvas, {
      active: () => (!this.paused || this.mapOpen) && !this.moving && this.player.state !== 'dead',
      press: (a) => this.onPress(a),
      escape: () => {
        if (this.scripted) this.talkNext?.();
        else if (!this.moving) (this.paused ? this.resume() : this.pause());
      },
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
      this.sfx.destroy();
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
    const { state } = this.society;
    if (!this.save.seenIntro) this.openLetter();
    else if (state.camp === this.day) this.nightfall();
    // The day hasn't started yet, so you left while the prompt for it was open.
    else if (state.ask && this.minutes === DAY_START && waiting(state, this.day).length && (!this.watching || this.alive() > 1)) this.openLetter();
    this.cameras.main.fadeIn(400);
    if (import.meta.env.DEV) (window as unknown as { scene: GameScene }).scene = this;
  }

  /** Extra weapons all over the map, since the others take so many. */
  private scatterArms() {
    const { over } = this;
    const rng = new Rng(this.save.seed, 'arms');
    const open = over.hexes.hexes.filter((q) => q.biome !== 'white');
    for (let i = 0; i < 14; i++) {
      const hex = open[i % open.length];
      for (let t = 0; t < 30; t++) {
        const at = { x: hex.x + rng.range(-0.8, 0.8) * over.hexes.inner, y: hex.y + rng.range(-0.8, 0.8) * over.hexes.inner };
        if (over.hexes.at(at.x, at.y) !== hex || !this.overEnv.standable(at.x, at.y, 6) || this.overEnv.depth(at.x, at.y) > 0) continue;
        over.loot.push({ id: `arms.${i}`, item: rng.pick([...ALL_WEAPONS]), x: at.x, y: at.y });
        break;
      }
    }
  }

  /** Takes something out of your mind. */
  private shock(amount: number) {
    if (!this.watching && !this.lost) this.vitals.mind = Math.max(0, this.vitals.mind - amount);
  }

  /** Whether you only look on: from the start, or because you died and stayed. */
  private get watching() {
    return this.save.playerId === SPECTATOR || this.story.fallen.includes(this.save.playerId);
  }

  // ---------- zones ----------

  /** Everyone else in the config, and where they stand around the start. */
  private everyone(): (Vec & { who: Character })[] {
    const { start } = this.over;
    const people = [...this.save.config.contestants, ...this.save.config.others].filter((c) => c.id !== this.save.playerId);
    return people.map((who, i) => {
      const a = (i / people.length) * Math.PI * 2 + 0.2;
      return { who, x: start.x + Math.cos(a) * (i % 2 ? 420 : 360), y: start.y + Math.sin(a) * (i % 2 ? 330 : 280) };
    });
  }

  private isContestant(id: string) {
    return this.save.config.contestants.some((c) => c.id === id);
  }

  /** Contestants who are in the same place as you, awake or not. */
  private rivals(): Spawn[] {
    const trapped = this.society.state.crow.trap?.held.map((c) => c.who) ?? [];
    return this.society.state.minds.filter((m) => this.society.zoneOf(m) === this.zone.id && !trapped.includes(m.id))
      .map((m) => ({ id: `c:${m.id}`, ...(m.inside ? this.indoorSpot(m) : { x: m.x, y: m.y }), kind: 'contestant' }));
  }

  /** Where somebody stands in a building or tunnel: next to you if they came with you, otherwise near the way in. */
  private indoorSpot(m: Mind): Vec {
    const from = this.society.from.get(m.id);
    const near = m.withPlayer ? this.player : this.zone.portals.find((p) => p.zone === from) ?? this.zone.portals[0] ?? this.player;
    for (const r of [60, 90, 40]) {
      for (let k = 0; k < 8; k++) {
        const p = { x: near.x + Math.cos(k * 0.8) * r, y: near.y + Math.sin(k * 0.8) * r };
        if (this.env.standable(p.x, p.y) && this.env.clear(near, p)) return p;
      }
    }
    return { x: near.x, y: near.y };
  }

  private alive() {
    return this.save.config.contestants.length - this.story.fallen.length;
  }

  /** The contestant who carries the key to the tower. Null if you are the only one there is. */
  private keyHolder(): Character | null {
    const all = this.save.config.contestants.filter((c) => c.id !== this.save.playerId);
    return all.length ? new Rng(this.save.seed, 'key').pick(all) : null;
  }

  /** The others only watch. The masterminds leave for the depths once those are open. */
  private placePeople() {
    const gone = this.story.opened ? masterminds(this.save.config) : [];
    this.everyone().filter((p) => !this.isContestant(p.who.id) && !gone.some((g) => g.id === p.who.id)).forEach(({ who: c, x, y }) => {
      this.people.push(fitImage(this.add.image(x, y, c.id), 56).setDepth(5),
        this.add.text(x, y + 32, c.name, { fontSize: '13px', color: '#ece2d0', stroke: '#000', strokeThickness: 3, resolution: 2 }).setOrigin(0.5, 0).setDepth(5));
    });
  }

  /** Moves the player into a zone and sets it up. */
  private enterZone(id: string, at: Vec | string) {
    const zone = makeZone(this.save.seed, this.over, id) ?? this.over;
    if (!this.fresh) this.stow();
    this.fresh = false;
    this.bringFriends(zone);
    this.zone = zone;
    this.env = new ZoneEnv(zone);
    this.env.walled = this.overEnv.walled = !this.story.gate;
    let spot: Vec = typeof at === 'string' ? zone.portals.find((p) => p.id === at) ?? this.over.start : at;
    if (id !== zone.id) spot = this.over.start;
    if (!this.watching && !this.env.standable(spot.x, spot.y, 3)) spot = zone.portals.filter((p) => !p.locked).sort((a, b) => dist(a, spot) - dist(b, spot))[0] ?? this.over.start;
    if (zone === this.over && !this.watching) spot = this.outOfHoles(spot);

    this.world = new World(0, 0, this.env);
    const old = this.player;
    const f = this.world.add({ name: old.name, team: PLAYER_TEAM, x: spot.x, y: spot.y, slots: old.slots, speed: this.pace() });
    f.assist = true;
    Object.assign(f, { hp: old.hp, slot: old.slot, infected: old.infected, facing: old.facing, meter: old.meter });
    this.player = f;
    if (this.watching) { // only a camera, so nothing can see or touch it
      f.hidden = true;
      this.world.fighters = [];
    }
    for (const m of this.society.state.minds) {
      if (!m.withPlayer || zone !== this.over || !m.inside) continue;
      m.inside = null;
      Object.assign(m, { x: spot.x, y: spot.y });
    }
    this.world.spares = (a, b) => {
      const [x, y] = [this.personOf(a), this.personOf(b)];
      if (!x !== !y) return this.society.sly((x ?? y)!); // they leave the creature alone, and it leaves them alone
      return !!x && !!y && this.society.spares(x, y);
    };
    this.world.harmless = (owner, f) => {
      const id = this.personOf(f);
      return !!id && id !== owner && this.society.spares(owner, id) && this.society.after(id) !== owner;
    };
    this.world.edge = (by, to) => {
      const [a, b] = [this.world.get(by), this.world.get(to)].map((x) => x && this.personOf(x));
      return a && b ? this.society.edge(a, b) : 1;
    };
    this.squad = new Squad();
    this.packs = new Map([[f.id, this.squad]]);
    this.hazards = new Hazards();
    this.fog = 0;
    this.foes = 0;
    this.met = this.boss = this.settling = false;
    this.faces.forEach((x) => { x.img.destroy(); x.label.destroy(); });
    this.faces.clear();
    this.hosts.forEach((x) => x.destroy());
    this.hosts = [];
    if (zone.abyss) this.placeHosts();
    if (zone.id.endsWith(':top') && !this.dreaming) {
      if (!this.story.entered) {
        this.story.entered = true;
        this.society.strode(this.over.study ? 'climbed to the roof of the tower, and found an empty socket and a cable that leads down to a building' : 'climbed to the roof of the tower');
      }
      if (!this.over.study) this.callShip();
      else if (!this.story.ship && this.story.beacon !== this.save.playerId) this.flavour('Nothing up here but wind. In the middle of the roof there is a socket, as if something belongs in it. The cable that runs from it leads down to one of the buildings.');
    }
    this.breath = 1;
    this.fixing = false;
    this.booms = [];
    this.lowered.clear();
    this.helpers = {};
    for (const key of this.armed) if (!key.startsWith('c:')) this.armed.delete(key); // people keep count for the whole day
    this.real.clear();
    this.way = [];
    if (zone.camp) this.garrison(zone);
    if (zone.id === 'void') this.hazards.enterVoid(spot);
    this.awake.clear();
    this.asleep.clear();
    this.grudges.clear();
    this.wounds.clear();
    this.struck.clear();
    this.rallied = false;
    this.swaps.clear();
    this.beams = [];
    this.items.forEach((i) => i.label.destroy());
    this.items = [];
    for (const l of zone.loot) if (!this.taken.has(l.id)) this.addItem(l.item, null, l, l.id);
    for (const d of this.drops) if (d.zone === zone.id) this.addItem(d.weapon.id, d.weapon, d, null, d);
    for (const s of this.story.stuff) if (s.zone === zone.id) this.addItem(s.item, null, s, null, null, s);
    for (const l of this.story.laid) {
      if (l.zone !== zone.id) continue;
      const mine = l.owner === this.save.playerId && !this.watching;
      this.world.gadgets.push({ kind: l.kind, zone: l.zone, owner: l.owner, by: mine ? f.id : -1, team: mine ? PLAYER_TEAM : -1, t: 9, x: l.x, y: l.y, vx: 0, vy: 0 });
    }
    if (this.story.keyAt?.zone === zone.id) this.addItem('key', null, this.story.keyAt, null);
    this.people.forEach((p) => p.destroy());
    this.people = [];
    if (zone === this.over) this.placePeople();
    this.ground?.destroy();
    this.ground = new Ground(this, zone, this.over);
    this.layBodies();
    this.wakeT = 0;
    this.spawnT = 3;
    this.outside = false;
    this.cam = { x: f.x, y: f.y };
    this.playerImg.setPosition(f.x, f.y);
  }

  /** Mines and traps stay where they are when you leave. */
  private stow() {
    if (!this.world || !this.zone) return;
    this.story.laid = [...this.story.laid.filter((l) => l.zone !== this.zone.id),
      ...this.world.gadgets.flatMap((g) => (g.kind === 'grenade' ? [] : [{ kind: g.kind, zone: g.zone, owner: g.owner, x: g.x, y: g.y }]))].slice(-200);
  }

  // ---------- the creatures' war ----------

  /** Fills a base with whoever holds it. */
  private garrison(zone: Zone) {
    const hold = this.war.hold(zone.id);
    const posts = zone.spawns;
    zone.spawns = [];
    if (!hold.owner || this.day >= VANISH_DAY) return;
    const row = ++this.rows;
    const post = (k: number, chief = false) => {
      const at = posts[chief ? 0 : 1 + (k % (posts.length - 1))];
      const off = k >= posts.length - 1 ? 34 : 0;
      const spot = this.env.standable(at.x + off, at.y) ? { x: at.x + off, y: at.y } : { x: at.x, y: at.y };
      zone.spawns.push({ id: `hold:${row}.${chief ? 'chief' : k}`, ...spot, kind: chief ? FACTIONS[hold.owner!].kinds[0] : this.war.kindOf(hold.owner!, k), ...(chief ? { chief } : {}) });
    };
    if (hold.chief) post(0, true);
    for (let k = 0; k < hold.men; k++) post(k);
  }

  private wage(state: unknown) {
    this.war = new War(this.over, readWar(state, this.over), {
      // The grasslands stay quiet for the first two days, and later nobody goes through them without a reason.
      route: (a, b) => this.society.nav.search(a, b, (p) => (this.over.hexes.at(p.x, p.y)?.biome !== 'grass' ? 1 : this.day <= QUIET_DAYS ? 40 : 2.5)),
      side: (p) => {
        if (this.deadAt(p) > 0) return null;
        return this.overEnv.walled && this.over.sealed.has(this.over.hexes.at(p.x, p.y)?.index ?? -1) ? 'in' : 'out';
      },
      now: () => ({ day: this.day, minutes: this.minutes }),
      real: (id) => this.real.has(id),
      inside: () => (this.zone.camp ? this.zone.id : null),
      eye: () => (this.zone === this.over ? this.player : null),
      tell: (text) => {
        this.say(text, 4);
        this.noise('horn');
      },
      rng: Math.random,
    });
  }

  /** Bands close to you are real fighters. Everybody else is a number on the map. */
  private bands() {
    const p = this.player;
    const outside = this.zone === this.over;
    if (outside) {
      for (const b of this.war.state.bands) {
        if (b.job !== 'raid' || !b.target || this.heard.has(b.id) || dist(b, p) > 1500 || dist(b, this.war.camp(b.target)) < 400) continue;
        this.heard.add(b.id);
        this.noise('horn');
      }
    }
    const members = (id: number) => [...this.awake].filter(([k]) => k.startsWith(`war:${id}:`)).map(([, e]) => e);
    const gone = (b: Band) => { // in through the door of a base
      const at = b.target && this.war.camp(b.target);
      return !!at && (b.job === 'raid' || b.job === 'home') && dist(b, at) < 170;
    };
    for (const b of [...this.war.state.bands]) {
      const mine = members(b.id);
      if (mine.length) {
        if (outside) {
          b.x = mine.reduce((n, e) => n + e.me.x, 0) / mine.length;
          b.y = mine.reduce((n, e) => n + e.me.y, 0) / mine.length;
        }
        const busy = mine.some((e) => e.brain!.alert);
        const far = mine.every((e) => dist(e.me, p) > SLEEP);
        if (outside && (far || (!busy && gone(b)))) {
          for (const e of mine) this.dismiss(e.spawn.id);
          this.real.delete(b.id);
          continue;
        }
        const to = outside ? this.war.heading(b) : null;
        const end = this.way[this.way.length - 1];
        const done = !outside && end && mine.find((e) => !e.brain!.alert && dist(e.me, end) < 130);
        const rest = done && this.zone.spawns.filter((s) => dist(this.awake.get(s.id)?.me ?? s, done.me) > 160).sort((x, y) => dist(x, done.me) - dist(y, done.me))[0];
        if (done && rest) this.way = indoorWay(this.env, done.me, this.awake.get(rest.id)?.me ?? rest); // on to the next room
        for (const e of mine) {
          e.brain!.march = outside ? to : this.ahead(e.me);
          if (outside && !to && b.job !== 'guard') e.brain!.home = { x: b.x, y: b.y };
        }
        continue;
      }
      if (this.day >= VANISH_DAY) continue;
      let at: Vec | null = null;
      if (outside && dist(b, p) < WAKE && !gone(b)) at = b;
      else if (this.zone.camp && b.job === 'raid' && b.target === this.zone.id && gone(b)) {
        // They followed the noise in here, or came for the same thing as you.
        at = this.zone.portals[0];
        const goal = this.zone.spawns.find((s) => s.chief) ?? this.zone.spawns[0];
        this.way = goal ? indoorWay(this.env, at, goal) : [];
        this.say(`${FACTIONS[b.faction].name} are storming in!`, 4);
        this.noise('horn');
      }
      if (!at) continue;
      if (outside && this.deadAt(at) > 0) continue;
      for (let k = 0; k < b.men; k++) {
        let spot: Vec = { x: at.x, y: at.y }; // only the place: `at` can be the band itself, which has an id of its own
        for (let t = 0; t < 14; t++) {
          const a = k * 2.4 + t * 0.9;
          const r = 26 + k * 15 + t * 9;
          const q = { x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r };
          if (!this.env.standable(q.x, q.y) || !this.env.clear(at, q)) continue;
          spot = q;
          break;
        }
        const e = wake(this.world, { id: `war:${b.id}:${k}`, ...spot, kind: this.war.kindOf(b.faction, k) });
        this.enlist(e);
      }
      this.real.add(b.id);
    }
    for (const id of this.real) if (!members(id).length) this.real.delete(id);
  }

  /** The farthest spot on the way to the hall that somebody can walk straight to. */
  private ahead(me: Fighter): Vec | null {
    const { way } = this;
    let near = 0;
    way.forEach((p, i) => { if (dist(p, me) < dist(way[near], me)) near = i; });
    for (let i = Math.min(way.length - 1, near + 7); i > near; i--) if (this.env.clear(me, way[i])) return way[i];
    return dist(way[near] ?? me, me) > 30 ? way[near] : null;
  }

  /** One of the creatures at war fell, wherever that was. */
  private casualty(key: string, e: Awake) {
    const [what, id] = key.split(':');
    const { camp } = this.zone;
    const before = camp && this.war.hold(camp).owner;
    if (what === 'war' && this.war.band(Number(id))) this.war.lostFromBand(Number(id));
    else if (camp) {
      this.war.lostFromBase(camp, !!e.spawn.chief);
      this.zone.spawns = this.zone.spawns.filter((s) => s.id !== key);
    }
    const now = camp && this.war.hold(camp).owner;
    if (!camp || !now || now === before) return;
    // The attackers won in front of your eyes. One of them takes over.
    const next = [...this.awake].find(([k, x]) => k.startsWith('war:') && x.me.state !== 'dead' && factionOf(x.spawn.kind) === now)?.[1];
    if (!next) return;
    next.spawn = { ...next.spawn, chief: true };
    next.me.big = true;
    next.me.name = FACTIONS[now].chief;
    next.me.hp = next.me.maxHp *= 2;
    const hold = this.war.hold(camp);
    hold.men = Math.max(0, hold.men - 1);
  }

  /** Modern mutants carry a grenade now and then, and so do some people. */
  private lob() {
    for (const [key, e] of this.awake) {
      const person = key.startsWith('c:') ? key.slice(2) : null;
      if ((!person && e.spawn.kind !== 'modern') || !e.brain || e.me.state !== 'idle' || this.armed.has(key)) continue;
      // Whether they have one is decided once a day for people, and once for each creature.
      const has = new Rng(this.save.seed, `lob:${key}:${person ? this.day : 0}`).next() < (person ? (this.day > 1 ? 0.25 : 0) : 0.35);
      if (!has) {
        this.armed.add(key);
        continue;
      }
      let to: Fighter | undefined;
      if (person) {
        const foe = this.society.after(person);
        to = foe === this.save.playerId ? this.player : foe ? this.awake.get(`c:${foe}`)?.me : this.threatTo(person) ?? undefined;
      } else if (e.brain.alert) {
        const id = [...this.packs].find(([, q]) => q.brains.includes(e.brain!))?.[0];
        to = id === undefined ? undefined : this.world.get(id);
      }
      if (!to || to.state === 'dead' || to.hidden) continue;
      const d = dist(to, e.me);
      if (d < 190 || d > THROW.range || !this.world.sees(e.me, to) || Math.random() > 0.2) continue;
      if (this.world.fighters.some((f) => f !== to && f !== e.me && f.state !== 'dead' && dist(f, to!) < 150 && (f.team === e.me.team || (person && this.world.spares?.(e.me, f))))) continue;
      this.armed.add(key);
      this.world.place(e.me, 'grenade', this.zone.id, person, to);
      this.noise('swing', e.me);
      if (dist(to, this.player) < 200) this.say('Grenade!');
    }
  }

  // ---------- things to throw and lay ----------

  private useGear(kind: GearId) {
    const { gear } = this.bag;
    const p = this.player;
    if (!gear[kind]) return this.say(`You don't have a ${GEAR_NAMES[kind]}`);
    if ((p.state !== 'idle' && p.state !== 'roll') || p.depth === 2) return;
    gear[kind]--;
    let at: Vec = p;
    if (kind === 'grenade') {
      const ptr = this.input.activePointer;
      const far = this.controls.settings.aim === 'keys' ? 270 : dist(p, this.cameras.main.getWorldPoint(ptr.x, ptr.y));
      const d = clamp(far, 60, THROW.range);
      at = { x: p.x + Math.cos(this.aim) * d, y: p.y + Math.sin(this.aim) * d };
    }
    this.world.place(p, kind, this.zone.id, this.save.playerId, at);
    this.noise(kind === 'grenade' ? 'swing' : 'clash');
    if (kind !== 'grenade') this.say(`You ${kind === 'mine' ? 'laid a mine' : 'set a bear trap'}. It won't go off for you`);
  }

  /** Leaves something on the ground that stays there. */
  private leaveItem(item: LootId, at: Vec, zone = this.zone.id) {
    const s: Stuff = { item, x: Math.round(at.x), y: Math.round(at.y), zone };
    this.story.stuff.push(s);
    while (this.story.stuff.length > MAX_STUFF) {
      const old = this.story.stuff.find((x) => x.item !== 'beacon' && !PART_IDS.includes(x.item as PartId));
      if (!old) break;
      this.forget(old);
    }
    if (zone === this.zone.id) this.addItem(item, null, s, null, null, s);
  }

  private forget(s: Stuff | Pickup) {
    this.story.stuff = this.story.stuff.filter((x) => x !== s);
    this.drops = this.drops.filter((x) => x !== s);
    this.items = this.items.filter((i) => {
      if (i.stuff !== s && i.drop !== s) return true;
      i.label.destroy();
      return false;
    });
  }

  // ---------- the tower and the plane ----------

  /** Picks the creature that carries the beacon. */
  private mark() {
    const { over, story } = this;
    const from = this.mapSpot();
    const open = over.spawns.filter((s) => s.kind !== 'antlion' && s.kind !== 'octopus' && !this.killed.has(s.id) && this.deadAt(s) <= 0 && !this.awake.has(s.id));
    const good = open.filter((s) => dist(s, from) > 2500 && dist(s, from) < 11000);
    const list = good.length ? good : open;
    const s = list[Math.floor(Math.random() * list.length)];
    if (s) {
      story.marked = { id: s.id, kind: s.kind, x: s.x, y: s.y };
      this.asleep.delete(s.id);
    } else this.leaveItem('beacon', this.refuge(from), 'over'); // nothing is left to carry it
  }

  private readDesk() {
    const you = this.save.playerId;
    const first = !this.story.studied;
    if (first) {
      this.story.studied = true;
      this.mark();
      this.society.record('key', `${this.society.name(you)} found out how to call what lives in the clouds.`, [you]);
      this.society.strode('found out what the tower is for, and that a creature carries the beacon it needs');
    }
    const m = this.story.marked;
    const where = m ? BIOMES[this.over.hexes.locate(m.x, m.y).hex.biome].toLowerCase() : null;
    this.readNote({ title: 'Log of the signal keeper', by: null, place: null, x: null, y: null, read: true, from: null,
      text: `Night 211. The tower isn't a lookout. It's an antenna. The socket on the roof wants the beacon, and without it you can climb up there and wave your arms all you like. They don't look down for one person.\n\nNight 214. I plugged it in for four seconds. The clouds moved. I pulled it out again and I haven't slept since.\n\nNight 219. It's gone. One of those things got in while I was hiding under the bed. It took the beacon and nothing else, as if it liked the humming. I put a tracer in the casing long ago, so I can see it walk around on my map all night.\n\nIf you are reading this and you still want to be seen by them: follow the tracer. ${m ? `(The dot on the map is a ${KINDS[m.kind].name}, last seen here: ${where}. You copy it onto your own map.)` : this.story.beacon || this.story.ship ? '(The dot on the map has stopped moving.)' : '(The dot on the map doesn\'t move anymore. Whatever carried it has dropped it. You copy the spot onto your own map.)'}` });
  }

  /** What the player's group has to do next for the tower. */
  private towerStep() {
    const { beacon, hasKey, stuff } = this.story;
    return towerStep(this.story, { access: hasKey || this.keyNear(), ours: !!beacon && (beacon === this.save.playerId || !!this.society.mind(beacon)?.withPlayer), lies: stuff.some((s) => s.item === 'beacon') });
  }

  /** What another contestant still has to do for the tower. */
  private quest(id: string): Quest | null {
    const { story, over } = this;
    if (!over.study || story.beacon === id) return null;
    const none: Quest = { kind: 'none', at: over.start };
    if (story.ship || story.beacon) return none;
    if (!story.studied) {
      const door = over.portals.find((p) => p.zone === over.study);
      return door ? { kind: 'study', at: door } : none;
    }
    if (story.marked) {
      const e = this.awake.get(story.marked.id);
      return { kind: 'marked', at: e ? e.me : story.marked };
    }
    const lies = story.stuff.find((s) => s.item === 'beacon' && s.zone === 'over');
    return lies ? { kind: 'beacon', at: lies } : none;
  }

  private quested(id: string, kind: Quest['kind']) {
    const { story } = this;
    const m = this.society.mind(id);
    if (kind === 'study' && !story.studied) {
      story.studied = true;
      this.mark();
      this.society.record('key', `${this.society.name(id)} found out how to call what lives in the clouds.`, [id]);
    } else if (kind === 'marked' && story.marked && !this.awake.has(story.marked.id)) { // close to you they really have to fight it
      if (Math.random() < 0.55) {
        this.killed.add(story.marked.id);
        story.marked = null;
        story.beacon = id;
        this.society.record('key', `${this.society.name(id)} took the beacon from a creature.`, [id]);
      } else if (m) m.hp = Math.max(10, m.hp - 35);
    } else if (kind === 'beacon') {
      const s = story.stuff.find((x) => x.item === 'beacon');
      if (!s) return;
      this.forget(s);
      story.beacon = id;
      this.society.record('key', `${this.society.name(id)} found the beacon for the tower.`, [id]);
    }
  }

  /** Something to do at the wreck. */
  private atPlane(): { text: string; use: () => void } | null {
    const at = this.over.plane;
    const { plane, carrying } = this.story;
    if (!at || this.zone !== this.over || plane.state === 'gone' || dist(at, this.player) > 135) return null;
    const missing = PART_IDS.filter((p) => !plane.parts.includes(p));
    const fits = carrying.filter((p) => missing.includes(p));
    if (fits.length) {
      return { text: `fit the ${PART_NAMES[fits[0]]} to the plane`, use: () => {
        plane.seen = true;
        plane.parts.push(fits[0]);
        this.story.carrying = carrying.filter((p) => p !== fits[0]);
        this.noise('clash');
        const left = missing.length - 1;
        this.say(left ? `It fits. Still missing: ${missing.filter((p) => p !== fits[0]).map((p) => PART_NAMES[p]).join(', ')}` : 'Everything is there. Now it has to be put back together', 4);
      } };
    }
    if (missing.length) {
      return { text: 'look at the plane', use: () => {
        plane.seen = true;
        const where = missing.map((p) => `the ${PART_NAMES[p]} (${this.partAt(p)?.where ?? 'somebody has taken it'})`);
        this.flavour(`An old plane. It could fly again, but creatures have carried parts of it into their homes. The tracks are still there. Missing: ${where.join(', ')}. Every part is marked on the map.`);
      } };
    }
    if (plane.state === 'ready') return { text: 'climb into the plane', use: () => this.boardPlane() };
    if (this.fixing) return null;
    return { text: plane.work > 0 ? 'go on repairing the plane' : 'repair the plane (this will be loud)', use: () => {
      this.fixing = true;
      this.noiseT = 4;
      this.say('Stay close to the plane until it is done', 4);
    } };
  }

  /** Where a part of the plane is right now, with the way in if it is indoors. Null while somebody carries it. */
  private partAt(part: PartId): { at: Vec; where: string } | null {
    const lies = this.story.stuff.find((s) => s.item === part);
    if (lies) {
      const at = lies.zone === 'over' ? lies : this.doorstep(lies.zone);
      return at && { at, where: 'somebody dropped it' };
    }
    if (this.taken.has(`part.${part}`)) return null;
    const zone = this.over.parts.find((q) => q.part === part)?.zone;
    if (!zone) return null;
    if (zone === 'over') {
      const at = this.over.loot.find((l) => l.id === `part.${part}`);
      return at ? { at, where: 'somewhere close by' } : null;
    }
    const camp = this.war.camp(zone);
    const biome = BIOMES[this.over.hexes.hexes[camp.hex].biome].toLowerCase();
    return { at: camp, where: `${camp.name.toLowerCase()}, ${zone.startsWith('in:') ? 'below the castle' : biome === 'ocean' ? 'at the bottom of the ocean' : `an entrance in the ground in the ${biome}`}` };
  }

  /** Hammering, and an engine that coughs. Everything around hears it. */
  private repair() {
    const { plane } = this.story;
    const at = this.over.plane;
    if (!at || plane.state !== 'broken') return;
    if (this.fixing && (this.zone !== this.over || dist(at, this.player) > 230)) {
      this.fixing = false;
      this.say('You stopped working on the plane');
    }
    const others = this.society.menders();
    if (!this.fixing && !others.length) return;
    const hands = this.society.state.minds.filter((m) => others.includes(m) || (this.fixing && m.withPlayer && !m.inside && dist(m, at) < 400)).length - (this.fixing ? 0 : 1);
    plane.work = Math.min(1, plane.work + ((1 + 0.4 * Math.min(3, hands)) * 0.25) / REPAIR);
    this.noiseT -= 0.25;
    if (this.noiseT <= 0) {
      this.noiseT = 15;
      const here = this.zone === this.over && dist(at, this.player) < 1500;
      this.noise(plane.work > 0.5 ? 'engine' : 'clash', this.fixing ? null : at);
      const coming = this.war.rally(at, plane.work > 0.5 ? 2 : 1);
      if (this.fixing && coming) this.say('Something heard that. They are coming', 4);
      else if (!this.fixing && this.hammered !== this.day) {
        this.hammered = this.day;
        this.say(here ? 'Somebody is hammering on metal close by' : 'Far away, somebody is hammering on metal', 4);
      }
      // Close to you the creatures really have to get there.
      if (coming && !here) for (const m of others) if (!this.awake.has(`c:${m.id}`) && Math.random() < 0.5) this.society.harried(m);
    }
    if (plane.work < 1) return;
    plane.state = 'ready';
    if (!this.fixing) {
      const names = others.map((m) => this.society.name(m.id));
      this.noise('engine');
      this.society.omen('engine');
      this.society.flock(at);
      this.society.mended(others);
      this.society.record('event', `${names.join(' and ')} got the old plane to work.`, others.map((m) => m.id));
      this.flavour(`${this.watching ? names.join(' and ') : 'Somebody'} got an engine to run. It coughs, catches, and roars, and the whole map must have heard it. Whoever that is won't wait for long.`);
      return;
    }
    this.fixing = false;
    this.noise('engine');
    this.society.omen('engine');
    this.society.flock(this.over.plane!);
    this.society.record('event', `${this.society.name(this.save.playerId)} got the old plane to work.`, [this.save.playerId]);
    this.flavour('The engine catches, coughs, and runs. They must have heard it on the whole map. Others may want a seat, and not all of them will ask.');
  }

  /** Whoever stands at the plane and has nothing against you. */
  private passengers(): Mind[] {
    return this.society.state.minds.filter((m) => !m.mad && !m.inside && !m.noticed.includes('noseat') && dist(this.awake.get(`c:${m.id}`)?.me ?? m, this.over.plane!) < 420 && m.bonds[this.save.playerId]?.relation !== 'hostile'
      && (m.withPlayer || m.party || m.plan[m.step]?.do === 'board')).sort((a, b) => Number(!!b.withPlayer) - Number(!!a.withPlayer));
  }

  private boardPlane() {
    if (this.society.row) return this.say('Not while they are fighting over it');
    if (this.hunters > 0) return this.say('Not while something is after you');
    const pilot = this.society.state.minds.find((m) => m.noticed.includes('built') && this.passengers().includes(m));
    if (pilot) return this.society.playerOut ? this.say('You have given up your seat') : this.askSeat(pilot);
    this.pickSeats(this.passengers().slice(0, SEATS).map((m) => m.id));
  }

  /** It is your plane, so you decide who gets a seat. */
  private pickSeats(chosen: string[]) {
    const all = this.passengers().map((m) => m.id);
    const aboard = chosen.filter((id) => all.includes(id));
    const names = (list: string[]) => list.map((id) => this.society.name(id)).join(', ');
    this.paused = true;
    this.controls.release();
    const toggle = (id: string) => {
      if (aboard.includes(id)) this.pickSeats(aboard.filter((x) => x !== id));
      else if (aboard.length < SEATS) this.pickSeats([...aboard, id]);
    };
    this.overlay('The plane', `The engine is running. ${all.length ? `There are ${SEATS} seats besides yours, and ${names(all)} want${all.length > 1 ? '' : 's'} to come. Choose who does.` : 'Nobody is here to come with you.'} There is no telling what lies behind the white, and there is only fuel for one try.`,
      ...all.map((id) => {
        const b = button(`${aboard.includes(id) ? '\u2713 ' : ''}${this.society.name(id)}: ${aboard.includes(id) ? 'comes along' : 'stays here'}`, () => toggle(id));
        b.disabled = !aboard.includes(id) && aboard.length >= SEATS;
        return b;
      }),
      button(aboard.length ? `Take off with ${names(aboard)}` : 'Take off alone', () => this.launch(aboard, all.filter((id) => !aboard.includes(id))), 'primary'),
      button('Not yet', () => this.resume()));
  }

  private speech(lines: { id: string; text: string }[]): Line[] {
    return lines.map((l) => ({ who: this.save.config.contestants.find((c) => c.id === l.id) ?? null, text: l.text }));
  }

  /** The others hear what you decided. Unless somebody won't stand for it, you take off. */
  private launch(aboard: string[], left: string[]) {
    const { society } = this;
    const { lines, begs, grab } = society.plea(this.save.playerId, aboard, left);
    this.hud.overlay.replaceChildren();
    this.talk(this.speech(lines.filter((l) => !begs.includes(l.id))), () => {
      this.scripted = false;
      if (grab) {
        this.resume();
        society.startRow(grab.by, grab.target);
        return;
      }
      const plead = (i: number) => {
        const m = society.mind(begs[i] ?? '');
        if (!m) return this.fly(aboard.map((id) => society.mind(id)).filter((x): x is Mind => !!x));
        this.answer(m.id, lines.find((l) => l.id === m.id)!.text, [
          ['There is no seat for you. I\'m sorry.', () => plead(i + 1)],
          [aboard.length < SEATS ? 'Alright. Get in.' : 'Alright. Somebody else has to stay, then.', () => {
            if (aboard.length >= SEATS) return this.pickSeats(aboard);
            aboard.push(m.id);
            plead(i + 1);
          }],
        ]);
      };
      plead(0);
    });
  }

  /** Somebody says something, and you have to answer. */
  private answer(id: string, says: string, options: [string, () => void][]) {
    this.paused = true;
    this.controls.release();
    this.noise('talk', null, this.voice(id));
    this.hud.overlay.replaceChildren(h('div', { class: 'talk choices' }, dialogue(this.society.who(id), h('p', { class: 'says' }, says), h('div', { class: 'answers' }, ...options.map(([text, go]) => button(text, go))))));
    this.hud.overlay.querySelector('button')?.focus();
  }

  /** It is somebody else's plane, and they decide. You can still beg, make room, argue or fight. */
  private askSeat(pilot: Mind, tried: string[] = []) {
    const { society } = this;
    const me = this.save.playerId;
    const { aboard, left } = society.seating(pilot, true);
    const name = (id: string) => society.name(id);
    const both = (ids: string[]) => ids.map(name).join(' and ');
    const go = () => this.fly([pilot, ...aboard.filter((id) => id !== me).map((id) => society.mind(id)!)]);
    const again = (what: string) => {
      const said = society.spoken;
      society.spoken = [];
      this.talk(this.speech(said), () => {
        this.scripted = false;
        if (society.row) this.resume();
        else this.askSeat(pilot, [...tried, what]);
      });
    };
    const others = aboard.filter((id) => id !== me);
    const quit = (to: string | null) => {
      society.forgo(to);
      this.resume();
    };
    if (aboard.includes(me)) {
      if (!left.length) return go();
      return this.answer(pilot.id, `We can't take everybody. There is no seat for ${both(left)}.`, [
        ['Then we go without them.', () => {
          const { lines, grab } = society.plea(pilot.id, aboard, left);
          this.talk(this.speech(lines), () => {
            this.scripted = false;
            if (!grab) return go();
            this.resume();
            society.startRow(grab.by, grab.target);
          });
        }],
        ...left.slice(0, 2).map((id): [string, () => void] => [`${name(id)} can have my seat.`, () => quit(id)]),
        ...(tried.includes('swap') ? [] : others.slice(-2).map((id): [string, () => void] => [`Leave ${name(id)} here, and take ${name(left[0])}.`, () => {
          const yes = society.swap(pilot, id, left[0]);
          society.spoken.unshift({ id: pilot.id, text: yes ? `...Fine. ${name(id)}, you heard it.` : `No. ${name(id)} is coming. That isn't yours to decide.` });
          again('swap');
        }])),
        ['Wait. Not yet.', () => this.resume()],
      ]);
    }
    this.answer(pilot.id, `It's full. ${both(aboard)} ${aboard.length > 1 ? 'have' : 'has'} the seats. I'm sorry.`, [
      ...(tried.includes('beg') ? [] : [['Please. Don\'t leave me here.', () => {
        const yes = society.beseech(pilot);
        society.spoken.unshift(yes ?? { id: pilot.id, text: 'I can\'t. There is nothing I can do. Don\'t look at me like that.' });
        again('beg');
      }] as [string, () => void]]),
      ['Then go. Get out of here.', () => quit(null)],
      ...others.slice(-2).map((id): [string, () => void] => [`[Attack] I'm taking ${name(id)}'s seat.`, () => {
        this.resume();
        society.startRow(me, id);
      }]),
      ['Wait. Not yet.', () => this.resume()],
    ]);
  }

  private fly(aboard: Mind[]) {
    const you = this.save.playerId;
    const who = aboard.map((m) => this.save.config.contestants.find((c) => c.id === m.id)!);
    const traitor = aboard.find((m) => m.moral < 28);
    const rest = this.society.state.minds.filter((m) => !aboard.includes(m));
    const left = rest.filter((m) => m.withPlayer || this.passengers().includes(m)).map((m) => this.society.name(m.id));
    this.story.plane.state = 'gone';
    this.placePlane();
    this.noise('engine');
    this.society.record('event', `${this.society.name(you)} took off in the plane${aboard.length ? ` with ${aboard.map((m) => this.society.name(m.id)).join(' and ')}` : ', alone'}.`, [you, ...aboard.map((m) => m.id)]);
    this.hud.overlay.replaceChildren();
    this.paused = this.scripted = true;
    this.cameras.main.flash(3500, 255, 255, 255);
    const cruel = traitor && this.save.config.contestants.find((c) => c.id === traitor.id)!;
    if (cruel) {
      this.talk(this.closing(flightLines(who, cruel, left)), () => {
        this.paused = this.scripted = true;
        this.gone = [you, ...aboard.map((m) => m.id)];
        this.end('One seat too many', `${cruel.name} never wanted to share. The door was open for only a moment, and the plane went on without you.`);
      });
      return;
    }
    this.askLast('plane', () => askForFlight(aboard, rest, this.society.state, this.save.config, you, this.living(), this.day, this.minutes), plainFlight(aboard, left), (scene) => {
      if (scene.kind !== 'plane') return;
      this.talk(this.closing(this.cues(scene.flight)), () => {
        this.cameras.main.flash(2500, 120, 170, 110);
        this.talk(this.closing(this.cues(scene.forest), true), () => {
          this.paused = this.scripted = true;
          this.gone = [you, ...aboard.map((m) => m.id)];
          this.end('You flew away', `${rest.length ? `Behind you, ${rest.length === 1 ? `${this.society.name(rest[0].id)} was` : `${rest.length} people were`} still alive. ` : ''}Beyond the dead land there was a forest that nothing had ever touched. Nobody came after you, and nobody ever told you what happened to the world.`);
        });
      });
    });
  }

  /** You are out of the story, and the map goes on without you. */
  private lookBack() {
    const out = this.gone;
    const you = this.save.playerId;
    const at = { ...this.over.plane! };
    const pushed = out.length > 0 && this.lastTitle === 'One seat too many';
    this.gone = [];
    for (const m of this.society.state.minds) if (!out.includes(m.id)) this.society.part(m, null);
    if (this.story.hasKey) {
      this.story.hasKey = false;
      this.story.keyAt = { ...at, zone: 'over' };
    }
    if (pushed) this.swallowed(you, at);
    for (const id of out) if (!this.story.fallen.includes(id)) this.contestantDied(id, at, null, false, null, out);
    this.society.grounded();
    this.society.abandoned(out);
    this.society.self = null;
    this.lastWords = [];
    this.follow = null;
    this.hud.overlay.replaceChildren();
    this.curtain(() => this.enterZone('over', at), () => {
      this.scripted = false;
      this.resume();
    });
  }

  /** Somebody took the plane while you were away. */
  private stolen(id: string, riders: string[]) {
    const { plane } = this.story;
    if (plane.state !== 'ready') return;
    plane.state = 'gone';
    this.placePlane();
    this.noise('engine');
    // Whoever travels with them gets in too.
    const aboard = [id, ...riders];
    const names = aboard.map((x) => this.society.name(x)).join(' and ');
    this.society.record('event', `${names} took the plane and flew into the white.`, aboard);
    for (const x of aboard) this.contestantDied(x, { ...this.over.plane! }, null, false, null, aboard);
    this.society.grounded();
    this.society.abandoned(aboard);
    this.flavour(`An engine howls. The plane climbs over the map, turns towards the white, and goes in. ${names} got out${this.watching ? '' : ' without you'}. You never hear it come down.`);
  }

  /** Everybody else is dead. */
  private crown() {
    this.story.crowned = true;
    const kills = this.society.state.log.filter((e) => e.kind === 'kill' && e.who[0] === this.save.playerId).length;
    const cast = this.day >= VANISH_DAY ? [] : hostsOf(this.save.config);
    this.talk(this.closing(aloneLines(cast, kills, this.save.config.contestants.length - 1)), () => {
      this.paused = this.scripted = true;
      this.overlay('The last one', 'You are the only one left. That is what winning looks like. Do you take your prize?',
        button('Take the prize', () => this.end('You won', cast.length
          ? `They shake your hand. They give you new clothes, and a list of names, and a chair at the edge of the grass. In the morning a new ring of people wakes up. One of them looks right at you and asks what is going on. You hear yourself start the speech.`
          : 'Nobody comes to give it to you. You sit down in the grass where it started, and count the places where the others stood.'), 'primary'),
        button('Refuse, and keep going', () => {
          this.scripted = false;
          this.resume();
          this.flavour('"As you like," says the wind, or somebody in it. "It is all yours." It is very quiet now.');
        }));
    });
  }

  /** Companions come through the door with you. Somebody you follow waits outside, unless they went in first. */
  private bringFriends(to: Zone) {
    if (!this.zone || this.dreaming) return;
    for (const m of this.society.state.minds) {
      const e = this.awake.get(`c:${m.id}`);
      if (e && this.society.zoneOf(m) === this.zone.id) this.society.sync(m, e.me);
      if (to === this.over || to === this.zone) continue;
      // Nobody follows you into the void, and whoever is too far behind can't. They wait outside until you are back.
      if (m.withPlayer === 'follows' && to.id !== 'void' && (e || m.inside)) m.inside = to.id;
    }
  }

  private pace() {
    return PLAYER_SPEED * (this.fast ? SUPER_SPEED : 1);
  }

  // ---------- the endgame ----------

  private dead() {
    return deadZone(this.over, this.day, this.minutes);
  }

  /** How far inside spreading dead ground a spot on the map is. `ahead` looks that many minutes into the future. */
  private deadAt(p: Vec, ahead = 0) {
    return deadDepth(this.over, deadZone(this.over, this.day, this.minutes + ahead), p.x, p.y);
  }

  /** The outside spot that decides whether the dead land has reached the place you are in. Null for places it can't touch. */
  private doorstep(id = this.zone.id): Vec | null {
    const [kind, which] = id.split(':');
    if (kind === 'cave') return this.over.portals.find((p) => p.id === `c:${which}`) ?? null;
    if (kind === 'base') return this.war.camp(id) ?? null;
    const b = kind === 'in' ? this.over.buildings.get(which) : undefined;
    return b && b.kind !== 'tower' ? b : null;
  }

  private tunnelsSealed() {
    return this.over.tunnelDoors.every((d) => this.deadAt(d) > 0);
  }

  /** Why a way in or out can't be used right now, if it can't. */
  private lockOf(p: Portal): string | null {
    if (p.locked) return p.locked;
    if (p.id === 'depths' && !this.story.opened) return `A heavy grate. It opens when ${SURVIVORS} or fewer contestants are left. ${this.society.state.alive ? `Last night there were ${this.society.state.alive}.` : 'Nobody has told you yet how many there are.'}`;
    if (this.zone === this.over || this.zone.id === 'tunnels') {
      const door = this.over.tunnelDoors.find((d) => d.id === p.id);
      if (door && this.deadAt(door) > 0) return 'The tunnel has caved in. It will never open again.';
      if (door && !this.story.gate && this.over.sealed.has(Number(door.id.slice(2)))) return 'Light blocks the ladder. The wall around downtown reaches down here too.';
    }
    if (this.zone !== this.over) return null;
    const [kind, which] = p.zone.split(':');
    if (kind === 'in' && this.story.ruins.includes(which)) return 'There is nothing left to enter.';
    const step = this.doorstep(p.zone);
    if (step && this.deadAt(step) > 0) return 'There is only white light behind it.';
    if (kind === 'in' && this.over.buildings.get(which)?.kind === 'tower' && !this.story.hasKey && !this.keyNear()) {
      // Somebody who died today without you noticing doesn't get given away here.
      const { bodies, known } = this.society.state;
      if (bodies.some((b) => b.day === this.day && !known.includes(b.id))) return 'Locked. One of the other contestants should have the key.';
      return this.story.keyAt ? 'Locked. The key fell where its owner died.' : this.society.mind(this.society.state.key ?? '') ? 'Locked. One of the other contestants has the key.' : 'Locked. Whoever had the key is dead. It must still be on the body.';
    }
    return null;
  }

  private openDepths(how: NonNullable<Story['opened']>) {
    if (this.story.opened) return;
    this.story.opened = how;
    this.society.omen('grate');
    this.society.rush();
    this.flavour(how === 'laser' ? 'The beam tore the grate off the depths. The way down is open.'
      : how === 'late' ? 'Every sound has stopped. Every enemy is gone. In the grasslands, the way down stands open.'
        : 'Somewhere in the grasslands, a grate slides open.');
    if (this.zone === this.over) {
      this.people.forEach((x) => x.destroy());
      this.people = [];
      this.placePeople();
    }
  }

  /** The tower is open, nobody ever had a key, or a companion can unlock it. */
  private keyNear() {
    const { key, tower, minds } = this.society.state;
    return tower || (!key && !this.story.keyAt) || minds.some((m) => m.id === key && m.withPlayer);
  }

  private contestantDied(id: string, at: Vec, by: Fighter | null = null, trace = true, killer = by && this.personOf(by), flew: string[] | null = null) {
    if (this.story.fallen.includes(id)) return;
    const you = id === this.save.playerId;
    const here = (you || this.awake.has(`c:${id}`)) && this.zone.id !== 'void';
    this.dismiss(`c:${id}`);
    if (flew) this.society.left(id, at, flew);
    else if (you || this.society.mind(id)) this.society.killed(id, killer, killer && by ? weaponOf(by) : null, at, here ? this.zone.id : 'over', trace);
    this.layBodies();
    this.story.fallen.push(id);
    const who = this.save.config.contestants.find((c) => c.id === id)!;
    const left = this.alive();
    const saw = you || this.watching || killer === this.save.playerId || (here && dist(at, this.player) < 700);
    const cause = this.society.state.bodies.find((b) => b.id === id)?.cause;
    const dead = `${who.name} ${flew ? 'got away' : cause ? FATE_TEXT[cause] : 'is dead'}`;
    if (saw && !you && !flew) this.shock(killer === this.save.playerId ? 10 : 8);
    // Nobody hears about a death they didn't see. The dream at night has the number.
    const report = (text: string) => { if (saw) this.say(this.watching ? `${text}. ${left} left.` : text); };
    if (saw && !flew) this.noise('toll');
    // The key stays on the body until somebody searches it. Without a body to reach, it falls somewhere safe.
    const { state } = this.society;
    const spot = here && this.zone !== this.over ? at : this.outOfHoles(this.over.hexes.at(at.x, at.y) ? at : this.over.arrive[this.over.hexes.locate(at.x, at.y).hex.index]);
    if (state.key === id && state.bodies.some((b) => b.id === id) && dist(spot, at) < 5) {
      report(`${dead}. Something metal glints on the body`);
    } else if (state.key === id) {
      state.key = null;
      this.story.keyAt = { x: spot.x, y: spot.y, zone: here ? this.zone.id : 'over' };
      if (this.zone.id === this.story.keyAt.zone) this.addItem('key', null, this.story.keyAt, null);
      report(`${dead}, and dropped a key`);
    } else report(dead);
    if (this.story.beacon === id) {
      this.story.beacon = null;
      this.leaveItem('beacon', { x: spot.x + 30, y: spot.y + 20 }, here ? this.zone.id : 'over');
    }
    if (you && this.story.carrying.length) {
      const parts = this.story.carrying;
      this.story.carrying = [];
      this.spill(parts, spot, here ? this.zone.id : 'over');
    }
    if (left <= SURVIVORS) this.openDepths('few');
  }

  /** Parts of the plane fall where somebody died. They matter too much to end up out of reach. */
  private spill(parts: PartId[], at: Vec, zone = 'over') {
    const spot = zone !== 'over' ? at : this.outOfHoles(this.over.hexes.at(at.x, at.y) ? at : this.over.arrive[this.over.hexes.locate(at.x, at.y).hex.index]);
    parts.forEach((p, i) => this.leaveItem(p, { x: spot.x - 30 + i * 28, y: spot.y + 24 }, zone));
  }

  private callShip(by = '') {
    if (this.story.ship) return;
    this.story.ship = true;
    this.society.omen('ship');
    this.flavour(`${by ? `${by} reached the top of the tower. ` : ''}Something enormous hangs in the clouds. It has noticed that there are still survivors.`);
  }

  /** Everything the dying map does, a few times per second. */
  private doom() {
    const near = (p: Vec) => dist(p, this.player) < HOLE_SIGHT;
    this.pits = this.zone === this.over ? this.story.craters.filter(near).map((c) => ({ x: c.x, y: c.y, r: CRATER, crater: true })) : [];
    if (this.day >= VANISH_DAY) this.openDepths('late');
    else if (this.alive() <= SURVIVORS) this.openDepths('few');
    for (const m of [...this.society.state.minds]) {
      if (m.withPlayer && m.inside && m.inside === this.zone.id) continue; // they share your fate instead
      const ruined = m.inside && this.story.ruins.includes(m.inside.split(':')[1]);
      // The fog takes as long with them as it does with you.
      const fog = this.deadAt(m) > 0 && !m.inside ? (this.fogged.get(m.id) ?? 0) + 0.25 : 0;
      if (fog) this.fogged.set(m.id, fog);
      else this.fogged.delete(m.id);
      const step = m.inside ? this.doorstep(m.inside) : null;
      if (ruined || this.white.some((q) => dist(q, m) < q.r) || fog > FOG_TIME || (step && !m.inside!.startsWith('depths') && this.deadAt(step) > 40)) this.lose(m);
    }
    const { story } = this;
    const lies = story.stuff.find((s) => s.item === 'beacon' && s.zone !== this.zone.id);
    const door = lies && (lies.zone === 'over' ? lies : this.doorstep(lies.zone));
    if (lies && door && this.deadAt(door) > 0) { // the white never takes it for good
      this.forget(lies);
      this.leaveItem('beacon', this.refuge(door), 'over');
    }
    if (story.marked && !this.awake.has(story.marked.id) && (this.day >= VANISH_DAY || this.deadAt(story.marked) > 0)) {
      const at = this.refuge(story.marked);
      story.marked = null;
      this.leaveItem('beacon', at, 'over');
    }
    if (this.over.plane && story.plane.state !== 'gone' && this.deadAt(this.over.plane) > 0) {
      story.plane.state = 'gone';
      this.fixing = false;
      this.placePlane();
      this.society.grounded();
    }
    if (this.watching) {
      this.foes = 0;
      if (this.alive() <= 1 && !this.told) this.lastOne();
      return;
    }
    if (this.dead()) {
      const step = this.doorstep();
      if (step && this.deadAt(step) > 0) {
        this.world.slay(this.player, 'burn');
        this.whiteOut();
        this.die(undefined, 'burn');
      }
      if (this.zone.id === 'tunnels' && !this.met && this.tunnelsSealed()) {
        this.met = true;
        this.flavour('Far away, the last opening caves in. There is no way out anymore. Nobody knows you are down here.');
      }
    }
    const p = this.player;
    const after = this.squad.brains.filter((b) => b.alert && b.me.state !== 'dead' && dist(b.me, p) < 900).length
      + [...this.awake].filter(([k, e]) => k.startsWith('c:') && e.me.state !== 'dead' && dist(e.me, p) < 600 && this.society.after(k.slice(2)) === this.save.playerId).length;
    this.foes = [...this.awake.values()].filter((e) => e.spawn.kind !== 'contestant' && !e.me.hidden && dist(e.me, p) < NEAR_FOE && this.world.sees(p, e.me)).length;
    this.hunters = Math.max(this.foes, after);
  }

  /** Your mind is gone. One of three things happens, and two of them you get to watch. */
  private crack() {
    const p = this.player;
    const how = this.zone.id === 'void' ? 'end' : BREAKS[Math.floor(Math.random() * BREAKS.length)];
    if (this.bag.torch) this.bag.torch.held = false;
    this.noise('mad');
    const { name } = this.society.who(this.save.playerId);
    this.society.record('breakdown', `${name}'s mind gave out.${{ rampage: ' They turned on everyone.', run: ' They ran for the edge of the map.', end: '' }[how]}`, [this.save.playerId]);
    if (how === 'end') {
      this.lost = { how, t: 0, dark: 0, still: 0, at: { x: this.player.x, y: this.player.y }, brain: null };
      this.world.slay(p, 'mind');
      this.die(undefined, 'mind');
      return;
    }
    const begin = () => {
      this.lost = { how, t: 0, dark: 0, still: 0, at: { x: this.player.x, y: this.player.y }, brain: null };
      this.society.possess(how);
      this.flavour(how === 'rampage' ? 'Something in you gives way. Your hands no longer listen to you. Everyone has to die.' : 'Something in you gives way. Your legs start running, and you can\'t make them stop.');
    };
    if (this.zone === this.over) begin();
    else this.curtain(() => { this.enterZone('over', this.doorstep() ?? { ...this.mapSpot() }); begin(); }, () => {}); // nothing to see in here
  }

  /** Keeps count of how long it has been going on, and ends it when it has gone on long enough. */
  private unravel() {
    const { lost } = this;
    const p = this.player;
    if (!lost || p.state === 'dead') return;
    lost.t += STEP;
    if (this.zone.id === 'void') lost.dark += STEP;
    // Walled in, there is nowhere to run.
    lost.still = dist(p, lost.at) < 150 ? lost.still + STEP : 0;
    if (!lost.still) lost.at = { x: p.x, y: p.y };
    if (lost.dark < 5 && lost.t < (lost.how === 'run' ? 150 : 100) && (lost.how !== 'run' || lost.still < 15)) return;
    this.world.slay(this.player, 'mind');
    this.die(undefined, 'mind');
  }

  /** What you do while you aren't yourself. */
  private lostIntent(): Intent {
    const p = this.player;
    const lost = this.lost!;
    p.unbound = lost.how === 'run';
    if (lost.brain?.me !== p) lost.brain = new Brain(p, 'aggressive');
    const i = this.society.intent(this.save.playerId, this.world, lost.brain!, STEP, []);
    this.aim = i.aim;
    return i;
  }

  /** Nothing is left to watch, more or less. */
  private lastOne() {
    this.told = true;
    const last = this.society.state.minds[0];
    this.paused = true;
    this.controls.release();
    this.overlay(last ? `Only ${this.society.name(last.id)} is left` : 'Nobody is left', `Day ${this.day}, ${clockText(this.minutes)}. ${last ? 'All the others are dead.' : 'The place is quiet again.'}`,
      button('See what really happened', () => this.reveal('The game ran out of people', last ? `Only ${this.society.name(last.id)} was left.` : 'Nobody was left.', () => this.lastOne()), 'primary'),
      button('Keep watching', () => this.resume()),
      button('Quit to menu', async () => { if (await this.saveNow()) this.quit(); }));
  }

  /** You are dead, and the others go on without you. */
  private stayAsGhost(by: Fighter | undefined, killer: string | null, cause: Cause | undefined) {
    const me = this.save.playerId;
    const p = this.player;
    const at = { x: p.x, y: p.y };
    const spot = { ...this.mapSpot() };
    if (this.story.hasKey) {
      this.story.hasKey = false;
      this.society.state.key = me;
    }
    for (const m of this.society.state.minds) this.society.part(m, null);
    if (this.zone.id === 'void') this.swallowed(me, at);
    else this.contestantDied(me, at, by ?? null, !(cause && BODILESS.includes(cause)), killer);
    if (this.lost?.how === 'end') {
      const body = this.society.state.bodies.find((b) => b.id === me);
      if (body) Object.assign(body, { own: true, weapon: weaponOf(p) });
    }
    this.lost = this.last = this.society.self = null;
    this.lastWords = [];
    Object.assign(p, { hp: p.maxHp, infected: null });
    if (this.bag.torch) Object.assign(this.bag.torch, { held: false, lit: 0 });
    this.follow = null;
    this.hud.overlay.replaceChildren();
    this.curtain(() => this.enterZone('over', spot), () => this.resume());
  }

  /** The fog keeps whoever goes too far, and what is left of them turns up beside the hole in the white. */
  private swallowed(id: string, at: Vec) {
    const spot = this.boneSpot(id);
    this.contestantDied(id, spot ?? at, null, !!spot);
    const body = this.society.state.bodies.find((b) => b.id === id);
    if (!body) return;
    Object.assign(body, { bones: true, zone: 'over' });
    this.layBodies();
  }

  /** Beside the hole, where it won't reach before the next morning. */
  private boneSpot(id: string): Vec | null {
    const rng = new Rng(this.save.seed, `bones:${id}`);
    const holes = holesAt(this.over, this.day, DAY_END);
    if (!holes.length) return null;
    const hole = rng.pick(holes);
    const a = rng.next() * Math.PI * 2;
    for (let k = 0; k < 60; k++) {
      const turn = a + (k % 2 ? 1 : -1) * k * 0.055;
      const q = { x: Math.round(hole.x + Math.cos(turn) * (hole.r + 75)), y: Math.round(hole.y + Math.sin(turn) * (hole.r + 75)) };
      if (this.over.hexes.at(q.x, q.y) && this.overEnv.standable(q.x, q.y) && !this.society.state.bodies.some((b) => b.id !== id && dist(b, q) < 80)) return q;
    }
    return null;
  }

  /** A contestant dies without a fight. */
  private lose(m: Mind) {
    this.contestantDied(m.id, { x: m.x, y: m.y }, null, false);
  }

  private whiteOut() {
    this.cameras.main.flash(2600, 255, 255, 255);
  }

  private land(b: Blast) {
    const outside = this.zone === this.over;
    if (outside) this.noise('blast', { x: this.player.x + (b.x - this.player.x) / 3, y: this.player.y + (b.y - this.player.y) / 3 }); // heard from further away than anything else
    if (outside && dist(b, this.player) < 1500) this.cameras.main.shake(260, 0.009);
    if (b.hits === 'depths') return this.openDepths('laser');
    if (b.hits === 'building') {
      this.story.ruins.push(b.id!);
      if (this.zone.id.startsWith(`in:${b.id}:`)) {
        this.world.slay(this.player, 'laser');
        this.whiteOut();
        return this.die(undefined, 'laser');
      }
    } else if (this.story.craters.length < MAX_CRATERS) {
      this.story.craters.push({ x: Math.round(b.x), y: Math.round(b.y) });
      if (outside && dist(b, this.player) < HOLE_SIGHT) this.pits.push({ x: b.x, y: b.y, r: CRATER, crater: true });
    }
    // Whoever is close by has moved since their place was last written down.
    for (const m of [...this.society.state.minds]) if (!m.inside && dist((outside && this.awake.get(`c:${m.id}`)?.me) || m, b) < CRATER) this.lose(m);
    if (!outside) return;
    for (const f of [...this.world.fighters]) {
      if (f.state === 'dead' || dist(f, b) > CRATER) continue;
      this.world.slay(f, 'laser');
      if (f === this.player) this.die(undefined, 'laser');
      else this.enemyDied(f.id);
    }
  }

  /** Whether you stand in the oasis, or in a building nothing can follow you into. */
  private inHaven() {
    return this.zone.haven || (this.zone === this.over && this.over.safe.some((s) => dist(s, this.player) < s.r));
  }

  private byFire() {
    return this.zone.fires.some((f) => dist(f, this.player) < 150);
  }

  private survive() {
    const p = this.player;
    if (p.state === 'dead') return;
    const { torch } = this.bag;
    if (torch?.held && torch.lit > 0) {
      torch.lit -= STEP;
      if (p.depth === 2 || torch.lit <= 0) {
        torch.lit = 0;
        this.say('Your torch went out');
      }
    }
    const { id } = this.zone;
    const ground = this.zone === this.over ? this.biome() : null;
    const deep = this.zone === this.over ? Math.max(this.out(p.x, p.y), this.deadAt(p)) : 0;
    // Once the map is dying, the fog finds you on dead ground however far in you are.
    const foggy = this.day >= DOOM_DAY && deep > 0;
    this.fog = clamp(this.fog + (foggy ? STEP / FOG_TIME : -STEP / 12), 0, 1);
    const gone = stepVitals(this.vitals, STEP, {
      climate: ground === 'desert' ? 1 : ground === 'tundra' || id.startsWith('cave') ? -1 : 0,
      wet: p.depth > 0, fire: this.byFire(), torch: !!torch?.held && torch.lit > 0,
      foes: this.hunters, dread: id === 'void' ? 2 : deep > 0 ? 1 : 0, haven: this.inHaven(), wear: this.wear(),
    });
    if (this.zone.air) {
      this.breath = clamp(this.breath + (p.depth > 0 ? -STEP / BREATH : STEP / 2), 0, 1);
      if (!this.breath) {
        this.world.harm(p, 14 * STEP, 'drowned');
        if (p.hp <= 0) return this.die(undefined, 'drowned'); // the next step forgets what happened before it
      }
    }
    if (gone === 'mind') return this.crack();
    if (gone) {
      this.world.slay(p, gone);
      this.die(undefined, gone);
      return;
    }
    // One warning each time something gets low.
    const v = this.vitals;
    const low = [v.food < 25, v.thirst < 25, v.mind < 25, v.temp < -60, v.temp >= 100].reduce((n, on, i) => n | (on ? 1 << i : 0), 0);
    const fresh = low & ~this.warned;
    this.warned = low;
    const text = ['You are starving', 'You are badly thirsty', 'Your mind is slipping. Get away from them', 'You are freezing. Find a fire', 'You are overheating. Drink or find water'];
    if (fresh) this.say(text[Math.floor(Math.log2(fresh))]);
  }

  /** Just being here wears you down, more every day. Being alone in the dark is worse, and company helps. */
  private wear() {
    const company = [...this.awake].some(([k, e]) => k.startsWith('c:') && dist(e.me, this.player) < 260 && !!this.society.mind(k.slice(2))?.withPlayer);
    const night = this.zone === this.over && this.minutes > 1200 ? 0.06 : 0;
    return (0.05 + 0.012 * Math.min(8, this.day) + (company ? 0 : night)) * (company ? 0.6 : 1);
  }

  /** What you see around you: the dead, and things that shouldn't exist. */
  private witness() {
    if (this.watching || this.lost || this.player.state === 'dead') return;
    const p = this.player;
    for (const b of this.society.state.bodies) {
      if (b.zone !== this.zone.id || dist(b, p) > 190 || b.found.includes(this.save.playerId) || b.id === this.save.playerId) continue;
      b.found.push(this.save.playerId); // having heard about it is not the same
      this.society.learn(b.id);
      this.shock(7);
      this.say(`You found the body of ${this.society.name(b.id)}`);
    }
  }

  // ---------- the bottom ----------

  private placeHosts() {
    const { abyss } = this.zone;
    const cast = masterminds(this.save.config);
    const gone = this.day >= VANISH_DAY;
    cast.forEach((c, i) => {
      const x = abyss!.x + (i - (cast.length - 1) / 2) * 90;
      const y = abyss!.y + abyss!.r + 60;
      this.hosts.push(fitImage(this.add.image(x, y, c.id), 62).setDepth(6).setRotation(gone ? 1.5 : 0).setAlpha(gone ? 0.6 : 1));
    });
  }

  /** You walked into the last chamber. Whoever is still alive and in their right mind has come down here, too. */
  private meet() {
    this.met = true;
    const { society, save } = this;
    const how = finaleOf(this.day, this.story.opened);
    const cast = masterminds(save.config);
    const there = society.summoned();
    this.assemble(there);
    const abyss: Abyss = { how, hosts: cast, there, duels: society.grudges(there) };
    const opening = finaleLines(how, cast).map((l) => ({ who: l.who?.id ?? null, text: l.text }));
    const plain = plainAbyss(there, save.playerId, opening, abyss.duels, (id) => society.name(id));
    this.askLast('abyss', () => askForAbyss(abyss, society.state, save.config, save.playerId, this.living(), this.day, this.minutes), plain, (scene) => {
      if (scene.kind !== 'abyss') return;
      this.scene2 = scene;
      this.talk(this.closing(this.cues(scene.before)), () => {
        if (how === 'boss') this.startBoss(cast);
        if (how === 'boss' || how === 'dead') this.showdown(abyss.duels);
        else this.leap(() => this.showdown(abyss.duels));
      });
    });
  }

  private living() { return this.save.config.contestants.map((c) => c.id).filter((id) => !this.story.fallen.includes(id)); }

  /** Everybody finds a place around the edge. Those who came with you stand next to you. */
  private assemble(there: Mind[]) {
    const { abyss } = this.zone;
    const taken: Vec[] = [this.player, ...this.hosts];
    const open = (p: Vec) => this.env.standable(p.x, p.y) && taken.every((q) => dist(p, q) > 52);
    for (const m of there) {
      const friend = this.society.band().includes(m);
      let spot: Vec = { x: this.player.x, y: this.player.y };
      for (let k = 0; k < 400; k++) {
        const a = Math.PI * (0.08 + 0.84 * Math.random());
        const r = abyss!.r + 110 + Math.random() * 330;
        const p = friend && k < 200 ? { x: this.player.x + (Math.random() - 0.5) * 260, y: this.player.y + (Math.random() - 0.5) * 200 } : { x: abyss!.x + Math.cos(a) * r, y: abyss!.y + Math.sin(a) * r };
        if (!open(p) || (!friend && dist(p, this.player) < 170)) continue;
        spot = p;
        break;
      }
      taken.push(spot);
      this.moveTo(m, { ...spot, inside: this.zone.id });
      this.wakePerson({ id: `c:${m.id}`, ...spot, kind: 'contestant' });
      const e = this.awake.get(`c:${m.id}`);
      if (e) e.me.facing = angleTo(spot, abyss!);
    }
    this.draw();
  }

  /** The prompt for the last scene. Without Claude, a simpler one plays. */
  private askLast(kind: LastScene['kind'], prompt: () => string, plain: LastScene, go: (s: LastScene) => void) {
    const hosts = masterminds(this.save.config);
    const { scene } = this.story;
    if (scene?.kind === kind && scene.day === this.day) { // it has been here before
      try { return go(readLast(scene.text, kind, this.save.config, hosts)); } catch { this.story.scene = null; }
    }
    this.paused = this.scripted = true;
    this.mapOpen = false;
    this.talkNext = null;
    this.controls.release();
    const start = (s: LastScene) => {
      this.hud.overlay.replaceChildren();
      go(s);
    };
    this.hud.overlay.replaceChildren(exchangeView({
      title: 'The last scene', prompt: prompt(), sample: `{"finale":"${kind}"\u2026`,
      intro: kind === 'abyss' ? 'This is the bottom. Claude can write what happens here, for everyone who made it.' : 'The plane is in the air. Claude can write where it takes you.',
      use: (text) => {
        const s = readLast(text, kind, this.save.config, hosts);
        this.story.scene = { kind, day: this.day, text: text.slice(0, 200000) };
        queueMicrotask(() => start(s)); // once this screen is out of the way
        return h('div', { class: 'overlay' }, h('p', {}, '\u2026'));
      },
      below: [h('div', { class: 'actions' }, button('Go on without Claude', () => start(plain)))],
    }));
    this.hud.overlay.querySelector('button')?.focus({ preventScroll: true });
  }

  /** Turns written lines into something that can be shown. Whoever didn't make it stays silent. */
  private cues(lines: Said[]): Line[] {
    const { contestants, others } = this.save.config;
    return lines.flatMap((l): Line[] => {
      if (!l.who) return [{ who: null, text: l.text }];
      const c = contestants.find((x) => x.id === l.who);
      if (c && (c.id === this.save.playerId || !this.society.mind(c.id))) return [];
      const who = c ?? others.find((x) => x.id === l.who);
      return who ? [{ who, text: l.text }] : [];
    });
  }

  /** Whatever is still open between anybody gets settled here. The choice comes once it is quiet. */
  private showdown(duels: Duel[]) {
    this.calm = duels.length || this.boss ? 0 : 99;
    if (!duels.length && !this.boss) return this.choose();
    this.settling = true;
    this.scripted = false;
    this.resume();
    for (const d of duels) {
      if (d.to === this.save.playerId || this.society.mind(d.to)) this.society.clash(d.by, d.to);
    }
    this.say(this.boss ? 'They are coming for everybody' : 'It ends here, one way or another', 4);
  }

  /** Whether it has been quiet around the abyss for long enough. */
  private settled() {
    if (this.boss && ![...this.awake.keys()].some((k) => k.startsWith('boss'))) this.boss = false;
    const ids = [...this.awake.keys()].filter((k) => k.startsWith('c:')).map((k) => k.slice(2));
    this.calm = this.boss || this.society.raging(ids) ? 0 : this.calm + 0.25;
    return this.calm > 3;
  }

  /** Remembers the last talk of the game, for the epilogue. */
  private closing(lines: Line[], more = false): Line[] {
    this.lastWords = (more ? this.lastWords : []).concat(lines.map((l) => (l.who ? `${l.who.name || 'A voice'}: ${l.text}` : l.text)));
    return lines;
  }

  private startBoss(cast: Character[]) {
    this.hosts.forEach((img, i) => {
      const e = wake(this.world, { id: `boss:${cast[i].id}`, x: img.x, y: img.y + 40, kind: 'mastermind' });
      e.me.name = cast[i].name;
      e.brain!.home = null;
      e.brain!.alert = true;
      this.enlist(e);
      img.destroy();
    });
    this.hosts = [];
    this.boss = true;
  }

  private leap(done: () => void) {
    const { abyss } = this.zone;
    this.hosts.forEach((img, i) => this.tweens.add({
      targets: img, x: abyss!.x, y: abyss!.y, scale: 0, angle: 200, delay: i * 260, duration: 900, ease: 'Quad.in',
    }));
    this.time.delayedCall(1300 + this.hosts.length * 260, done);
  }

  /** Everybody blips a little differently. */
  private voice(id: string) { return 0.7 + new Rng(0, `voice:${id}`).next() * 0.9; }

  /** Shows dialogue, one line at a time, with everything else stopped. */
  private talk(lines: Line[], done: () => void) {
    this.paused = this.scripted = true;
    this.mapOpen = false;
    this.controls.release();
    let i = -1;
    const next = () => {
      const line = lines[++i];
      if (!line) {
        this.talkNext = null;
        this.hud.overlay.replaceChildren();
        done();
        return;
      }
      this.noise(line.who ? 'talk' : 'bell', null, line.who ? this.voice(line.who.id) : 1);
      const more = button('Continue', () => {}); // the click bubbles up to the whole screen
      this.hud.overlay.replaceChildren(h('div', { class: 'talk', onclick: next }, dialogue(line.who, h('p', {}, line.text), more)));
      more.focus();
    };
    this.talkNext = next;
    next();
  }

  private choose() {
    this.settling = false;
    const there = this.society.state.minds.filter((m) => m.inside === this.zone.id && !m.mad);
    this.paused = this.scripted = true;
    this.controls.release();
    const names = there.map((m) => this.society.name(m.id)).join(', ').replace(/, ([^,]*)$/, ' and $1');
    this.overlay('The edge', `It is quiet. The abyss has no bottom, and nobody knows where it leads.${there.length ? ` ${names} ${there.length > 1 ? 'are' : 'is'} standing here with you, and will have to choose, too.` : ''} Do you jump?`,
      button('Step up to the edge, and jump', () => this.decide(true, there), 'primary'),
      button('Turn around, and live out what is left', () => this.decide(false, there)));
  }

  /** The others have something to say about it before it happens, and you can still change your mind. */
  private decide(jump: boolean, there: Mind[]) {
    const scene = this.scene2!;
    const words = jump ? scene.jump : scene.stay;
    const lines = this.cues(there.flatMap((m) => (words[m.id] ? [{ who: m.id, text: words[m.id] }] : [])));
    this.hud.overlay.replaceChildren();
    const sure = () => this.overlay('The edge', jump ? 'One more step.' : 'The way up is behind you.',
      button(jump ? 'Jump' : 'Walk away', () => {
        this.hud.overlay.replaceChildren();
        this.closing(lines, true);
        this.part2(jump, there);
      }, 'primary'),
      button('Wait', () => this.choose()));
    if (!lines.length) return sure();
    this.talk(lines, () => {
      this.paused = this.scripted = true;
      sure();
    });
  }

  /** Everybody does what they decided to do, and the scene goes on from there. */
  private part2(jump: boolean, there: Mind[]) {
    const scene = this.scene2!;
    const { society } = this;
    const you = this.save.playerId;
    const { abyss } = this.zone;
    const does = (m: Mind) => { const c = scene.choices[m.id] ?? leapOf(m, you); return c === 'with' ? jump : c === 'jump'; };
    const leapers = there.filter(does);
    society.record('event', `${society.name(you)} ${jump ? 'jumped into the abyss.' : 'turned around at the abyss, and stayed.'}`, [you]);
    for (const m of there) society.record('event', `${society.name(m.id)} ${does(m) ? 'jumped into the abyss.' : 'stayed behind at the edge of the abyss.'}`, [m.id]);
    leapers.forEach((m, i) => {
      const e = this.awake.get(`c:${m.id}`);
      if (!e) return;
      this.tweens.add({ targets: e.me, x: abyss!.x, y: abyss!.y, delay: 250 + i * 350, duration: 900, ease: 'Quad.in', onComplete: () => this.dismiss(`c:${m.id}`) });
    });
    const after = () => this.talk(this.closing(this.cues(jump ? scene.jumped : scene.stayed), true), () => {
      this.paused = this.scripted = true;
      if (jump) this.end('You jumped', `The light above gets smaller, and then it is gone.${leapers.length ? ` You are not falling alone.` : ''}`);
      else this.end('You turned around', 'The world is still ending. You climb back up into it anyway.');
    });
    if (jump) this.leapSelf(after);
    else this.time.delayedCall(leapers.length ? 1200 + leapers.length * 350 : 200, after);
  }

  private leapSelf(done: () => void) {
    const { abyss } = this.zone;
    const from = { x: this.player.x, y: this.player.y, s: 1 };
    this.tweens.add({
      targets: from, x: abyss!.x, y: abyss!.y, s: 0, duration: 1100, ease: 'Quad.in',
      onUpdate: () => { Object.assign(this.player, { x: from.x, y: from.y }); this.playerImg.setAlpha(from.s); },
      onComplete: done,
    });
  }

  private end(title: string, text: string) {
    this.lastTitle = title;
    const left = this.gone.length ? this.society.state.minds.filter((m) => !this.gone.includes(m.id)).length : 0;
    this.overlay(title, `${text} The end, for now.`,
      button('See what really happened', () => this.reveal(title, text, () => this.end(title, text)), 'primary'),
      left > 0 && button(left > 1 ? `Watch what happens to the ${left} who stayed` : 'Watch what happens to the one who stayed', () => this.lookBack()),
      button('Quit to menu', this.quit),
      button('Go back to this morning', () => this.rewind()));
  }

  /** The whole truth about this game, and everybody's epilogue. */
  private reveal(title: string, text: string, back: () => void) {
    const { save } = this;
    this.paused = true;
    this.controls.release();
    const old = save.ending;
    const now = { title, text, day: this.day, minutes: Math.round(this.minutes) };
    // Looking twice must not throw away what Claude wrote.
    const same = old && old.title === title && old.day === now.day && old.minutes === now.minutes;
    const ending = same ? old : makeEnding(this.society.state, save.config, save.playerId === SPECTATOR ? null : save.playerId, now, this.story.fallen, this.last, this.lastWords);
    save.ending = ending;
    void this.store();
    this.hud.overlay.replaceChildren(endingView({
      ending, config: save.config, player: save.playerId, changed: () => void this.store(),
      buttons: () => [button('Back', back), button('Quit to menu', this.quit)],
    }));
    this.hud.overlay.querySelector('button')?.focus({ preventScroll: true });
  }

  /** Fades to black, changes zone, and fades back in. */
  private travel(zone: string, at: Vec | string) {
    if (this.moving) return;
    this.moving = true;
    this.noise('door');
    this.controls.release();
    const from = this.zone.id;
    const cam = this.cameras.main;
    cam.fadeOut(240);
    cam.once('camerafadeoutcomplete', () => {
      this.enterZone(zone, at);
      if (!this.story.entered && this.over.buildings.get(zone.split(':')[1])?.kind === 'tower') this.society.did('tower', null, 'got into the tower');
      else if (zone.startsWith('depths') && !from.startsWith('depths')) this.society.strode('went down into the depths');
      this.draw();
      cam.fadeIn(280);
      this.moving = false;
      if (zone !== 'over') this.say(this.zone.name);
    });
  }

  private holes() {
    return this.zone === this.over ? [...holesAt(this.over, this.day, this.minutes), ...this.pits] : [];
  }

  /** The hole can swallow a doorway. Coming out of one puts you at its edge instead of in it. */
  private outOfHoles(p: Vec): Vec {
    for (const hole of [...holesAt(this.over, this.day, this.minutes), ...this.story.craters.map((c) => ({ ...c, r: CRATER }))]) {
      if (dist(hole, p) > hole.r + 30) continue;
      const a = angleTo(hole, p);
      for (let k = 0; k < 40; k++) {
        const turn = a + (k % 2 ? 1 : -1) * k * 0.06;
        const q = { x: hole.x + Math.cos(turn) * (hole.r + 90), y: hole.y + Math.sin(turn) * (hole.r + 90) };
        if (this.over.hexes.at(q.x, q.y) && this.overEnv.standable(q.x, q.y)) return q;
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
      player: { x, y, hp: 100, slots: [{ id: 'fists', ammo: 0 }], slot: 0, infected: null, cures: 0, medkits: 0 },
      vitals: freshVitals(), bag: emptyBag(), story: freshStory(),
    };
  }

  private snapshot(): Snapshot {
    this.stow();
    for (const m of this.society.state.minds) {
      const e = this.awake.get(`c:${m.id}`);
      if (e && this.society.zoneOf(m) === this.zone.id) this.society.sync(m, e.me);
    }
    const { x, y, hp, slots, slot, infected } = this.player;
    return structuredClone({
      day: this.day, minutes: this.minutes, zone: this.zone.id, player: { x, y, hp, slots, slot, infected, cures: this.cures, medkits: this.medkits },
      pickups: this.drops, taken: [...this.taken], killed: [...this.killed], visited: [...this.visited],
      vitals: this.vitals, bag: this.bag, story: this.story, society: this.society.state, war: this.war.state,
    });
  }

  private restore(from: Snapshot) {
    const s = completed(oneOfEach(intoWorld(structuredClone(from), this.over.start)), this.over.sealed);
    this.vitals = s.vitals;
    this.bag = s.bag;
    this.story = s.story;
    this.ship = new Ship();
    this.pits = [];
    this.warned = 0;
    this.scripted = this.told = false;
    this.lost = this.last = null;
    this.lastWords = [];
    this.follow = null;
    this.talkNext = null;
    this.cameras.main.flashEffect.reset(); // the white of the last death
    this.day = s.day;
    this.minutes = s.minutes;
    this.drops = s.pickups;
    this.taken = new Set(s.taken);
    this.killed = new Set(s.killed);
    this.visited = new Set(s.visited);
    this.cures = s.player.cures;
    this.medkits = s.player.medkits ?? 0;
    this.hour = -1;
    this.beat = null;
    // None of this has happened yet.
    this.asked.clear();
    this.gifts = [];
    this.heard.clear();
    this.armed.clear();
    this.hammered = 0;
    const me = this.save.config.contestants.find((c) => c.id === this.save.playerId) ?? { name: 'Spectator' };
    // A stand-in, so entering the zone has somebody to move.
    this.player = new World(0, 0).add({ name: me.name, team: PLAYER_TEAM, x: 0, y: 0, slots: s.player.slots });
    Object.assign(this.player, { hp: s.player.hp, slot: s.player.slot, infected: s.player.infected });
    this.acc = 0;
    this.awake.clear(); // or their old selves would overwrite the restored ones
    this.gather(s);
    this.wage(s.war);
    this.fresh = true;
    this.placePlane();
    this.flavour('');
    this.enterZone(s.zone, { x: s.player.x, y: s.player.y });
    if (!s.society) this.society.plot(this.save.seed);
    this.updateHelp();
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

  /** Midnight. Everything that changes overnight happens behind a black screen, and then you dream. */
  private endDay() {
    if (this.day >= MAX_DAY || this.moving) return;
    const day = this.day;
    const { alive: before, bodies } = this.society.state;
    // Older saves don't have last night's number.
    const count = before ?? (day === 1 ? this.save.config.contestants.length : this.alive() + bodies.filter((b) => b.day === day).length);
    this.paused = this.scripted = true;
    this.mapOpen = false;
    this.talkNext = null;
    if (this.watching) {
      let morning = () => {};
      this.curtain(() => { morning = this.newDay(); }, () => {
        this.scripted = false;
        this.resume();
        morning();
        if (this.society.state.ask && this.alive() > 1) this.openLetter();
      });
      return;
    }
    this.curtain(() => {
      const wake = this.newDay();
      this.dream(true);
      this.wakeUp = wake;
    }, () => {
      const left = this.alive();
      this.talk(dreamLines(day, left, Math.max(0, count - left), hostsOf(this.save.config)), () => {
        this.scripted = this.paused = true;
        this.curtain(() => {
          this.dream(false);
          this.wakeUp?.();
        }, () => {
          this.scripted = false;
          this.resume();
          this.nightfall();
        });
      });
    });
  }

  /** After the dream: the talk around the fire if you travel with somebody, and then the plans for the day. */
  private nightfall() {
    const { society } = this;
    const { state } = society;
    const letter = () => { if (state.ask) this.openLetter(); };
    const members = society.band();
    if (state.camp !== this.day || this.watching) {
      state.camp = null;
      return letter();
    }
    if (!members.length) return this.stroll(letter);
    this.paused = this.scripted = true;
    this.controls.release();
    const restless = society.restless(this.save.seed).filter((id) => members.some((m) => m.id === id));
    const party = { members, leader: society.leader()?.id ?? this.save.playerId, player: this.save.playerId, restless, passing: members.filter((m) => society.passing(m)).map((m) => m.id),
      reasons: Object.fromEntries(members.filter((m) => restless.includes(m.id)).map((m) => [m.id, society.content(m, true)])), tower: this.towerStep() };
    const people = [...members.map((m) => society.who(m.id))];
    people.splice(Math.ceil(people.length / 2), 0, society.who(this.save.playerId));
    const over = () => {
      this.scripted = false;
      this.talkNext = null;
      this.hud.overlay.replaceChildren();
      this.resume();
      // Somebody may have left, so the scenes for the group have to be about whoever is still in it.
      if (state.eventsDay !== this.day) society.plot(this.save.seed);
      // Dying brings you back to the morning after this talk, not to before it.
      if (this.save.dayStart?.day === this.day) this.checkpoint();
      this.stroll(letter);
    };
    const play = (camp: Camp) => {
      const fire = campfireView({
        camp, people, you: this.save.playerId, sound: (who) => this.noise(who ? 'talk' : 'page', null, who ? this.voice(who) : 1),
        done: (results, said, lines) => {
          society.overheard(members.map((m) => m.id), lines);
          society.gathered(camp.memory, said, results, restless);
          this.vitals.mind = Math.min(100, this.vitals.mind + 10);
          this.succession(() => this.intruder(over));
        },
      });
      this.talkNext = () => fire.next();
      return fire.el;
    };
    const plain = () => plainCamp(state, party, this.day, (id) => society.name(id), (m) => society.nerve(m), new Rng(this.save.seed, `camp:${this.day}`));
    const set = (el: HTMLElement) => {
      this.hud.overlay.replaceChildren(el);
      el.querySelector('button')?.focus();
    };
    if (!state.ask) return set(play(plain()));
    this.talkNext = null;
    set(exchangeView({
      title: 'Around the campfire',
      intro: `Before you sleep, you sit by the fire with ${members.map((m) => society.name(m.id)).join(', ')}. Claude can write what you talk about. ${party.leader === party.player ? 'You lead, so what they want to do tomorrow is only a suggestion, but they will notice whether you listen.' : 'It decides what your group does tomorrow.'} Somebody may also leave.`,
      prompt: writeCamp(state, this.save.config, party, this.day, (at) => society.region(at)), sample: '{"campfire":\u2026',
      use: (text) => play(readCampReply(text, this.save.config, party, this.day)),
      below: [h('div', { class: 'actions' }, button('Skip, use a built-in talk', () => set(play(plain()))), button('No campfire tonight', () => {
        state.camp = null;
        over();
      }))],
    }));
  }

  /** One more exchange at the fire, without Claude. `answers` belong to the last line. */
  private atFire(lines: [string | null, string][], answers: [string, () => void][], circle: Mind[] = this.society.band()) {
    const { society } = this;
    const you = this.save.playerId;
    const people = circle.map((m) => society.who(m.id));
    people.splice(Math.ceil(people.length / 2), 0, society.who(you));
    for (const [id] of lines) if (id && !people.some((c) => c.id === id)) people.push(society.who(id));
    const fire = campfireView({
      camp: { memory: '', scene: { start: { lines: lines.map(([who, says]) => ({ who, says })), options: answers.map(([say], i) => ({ say, to: `${i}` })), then: [] },
        ...Object.fromEntries(answers.map((_, i) => [`${i}`, { lines: [], options: [], then: [] }])) } },
      people, you, sound: (who) => this.noise(who ? 'talk' : 'page', null, who ? this.voice(who) : 1),
      done: (_, said) => (answers.find(([say]) => say === said[0]) ?? answers[0])[1](),
    });
    this.talkNext = () => fire.next();
    this.hud.overlay.replaceChildren(fire.el);
    fire.el.querySelector('button')?.focus();
  }

  /** Somebody else has a fire tonight, and you can see it from where you are. */
  private stroll(then: () => void) {
    const { society } = this;
    society.state.camp = null;
    const rng = new Rng(this.save.seed, `stroll:${this.day}`);
    const fires = rng.shuffle(firesOf(society)).slice(0, 3);
    if (!fires.length || society.crow.state.taken?.who === this.save.playerId) return then();
    this.paused = this.scripted = true;
    this.controls.release();
    const over = () => {
      this.scripted = false;
      this.talkNext = null;
      this.hud.overlay.replaceChildren();
      this.resume();
      if (society.state.eventsDay !== this.day) society.plot(this.save.seed);
      if (this.save.dayStart?.day === this.day) this.checkpoint();
      then();
    };
    const where = (f: Fire) => society.region(society.mind(f.lead)!);
    this.atFire([[null, `${society.band().length ? 'The others have gone to sleep. ' : ''}${fires.length > 1 ? `There are ${fires.length} other fires out there tonight` : 'There is another fire out there tonight'}, small and far away. You can't see who is sitting there.`]],
      [...fires.map((f): [string, () => void] => [`Walk over to the fire ${where(f)}`, () => this.callOn(f, rng, over)]), ['Stay where you are, and sleep', over]]);
  }

  /** You step out of the dark, and they decide what to make of that. */
  private callOn(f: Fire, rng: Rng, over: () => void) {
    const { society } = this;
    const you = this.save.playerId;
    const lead = society.mind(f.lead)!;
    const mood = welcome(society, f, rng);
    const second = f.members.find((m) => m !== lead)!;
    const all = (effect: Partial<Bond>) => { for (const m of f.members) { const b = m.bonds[you]; if (b) nudge(b, effect); } };
    const keep = (text: string) => { for (const m of f.members) society.note(m, text, 6); };
    const at = (lines: [string | null, string][], answers: [string, () => void][]) => this.atFire(lines, answers, f.members);
    const end = (lines: [string | null, string][]) => at(lines, [['Go to sleep', over]]);
    const me = society.name(you);
    const names = f.members.map((m) => society.name(m.id)).join(', ').replace(/, ([^,]*)$/, ' and $1');
    const beaten = (text: string) => {
      this.player.hp = Math.max(25, this.player.hp - 35);
      this.shock(10);
      this.noise('hurt');
      const lost = this.medkits > 0 ? 'medkit' : this.cures > 0 ? 'cure' : null;
      if (lost === 'medkit') this.medkits--;
      else if (lost) this.cures--;
      keep(`${me} came to their fire in the night, and they beat them and chased them off.`);
      all({ aggression: 8, trust: -8 });
      end([[null, text], [null, `You get away, but not before somebody hits you from behind.${lost ? ` Later you notice that a ${lost} is missing.` : ''}`]]);
    };
    const arrive: [string | null, string] = [null, `It is ${names}. They hear you long before you get there, and everybody is on their feet when you step into the light.`];
    const join = () => {
      const { yes, line } = society.tag(lead.id, 'leads');
      if (!yes) return end([[lead.id, line || 'No. You can warm your hands, but that\'s all.'], [null, 'Nobody says anything after that. You finish warming your hands, and go back the way you came.']]);
      Object.assign(this.vitals, { mind: Math.min(100, this.vitals.mind + 8) });
      for (const m of society.band()) this.moveTo(m, { x: this.player.x + 40, y: this.player.y + 30, inside: this.zone === this.over ? null : this.zone.id });
      end([[lead.id, line], [null, 'They make room for you. In the morning, they leave with you.']]);
    };
    const sit = () => {
      all({ attachment: 7, trust: 6 });
      keep(`${me} came to their fire in the night, and they sat and talked for a while.`);
      this.vitals.mind = Math.min(100, this.vitals.mind + 10);
      const g = gossip(society, f, rng);
      if (g.dead && !society.state.known.includes(g.dead)) society.state.known.push(g.dead);
      const last: [string, () => void][] = [['Could I come with you?', join], ['Thank you for the fire. Good night.', () => end([[second.id, 'Good night. Watch where you step.'], [null, 'The dark feels a little less dark on the way back.']])]];
      at([[null, 'They make room between them. For a while it is almost a normal evening.'], [second.id, 'So. How are you still alive? No, really. I\'m collecting ideas.'], [g.by.id, g.text]], last);
    };
    if (mood === 'hostile') {
      return at([arrive, [lead.id, rng.pick(['You have some nerve, coming here. Give me one reason.', 'Look who it is. Did you think we would offer you a seat?'])]], [
        ['I came to apologise.', () => {
          const ok = (lead.bonds[you]?.trust ?? 0) + lead.moral * 0.5 + rng.range(-20, 20) > 45;
          if (!ok) return beaten('Somebody laughs. It isn\'t a nice laugh.');
          all({ aggression: -18, guilt: -10, trust: 6 });
          keep(`${me} came to their fire in the night, apologised, and left again.`);
          end([[lead.id, '...Fine. You said it. Now go, before I change my mind.'], [null, 'You walk backwards until you are out of the light.']]);
        }],
        ['You could use one more person. Admit it.', () => beaten('That was the wrong thing to say. They come around the fire from both sides.')],
        ['[Turn around and run]', () => {
          if (rng.chance(0.3)) return beaten('You run, but one of them is faster.');
          end([[null, 'You run until the light behind you is as small as a star. Nobody comes after you.']]);
        }],
      ]);
    }
    const ask = (lines: [string | null, string][]) => at(lines, [
      ['I saw the fire. I only want to sit for a moment.', () => {
        if (mood === 'warm' || rng.chance(0.6)) return sit();
        end([[lead.id, 'No. Sorry. We don\'t know what you want, and it\'s late. Go back to where you came from.'], [null, 'They watch you until you are gone.']]);
      }],
      ['I have news you should hear. What do you have?', () => {
        const g = gossip(society, f, rng);
        if (mood === 'wary' && rng.chance(0.35)) return end([[lead.id, 'We\'re not buying. Good night.']]);
        if (g.dead && !society.state.known.includes(g.dead)) society.state.known.push(g.dead);
        all({ trust: 4 });
        keep(`${me} came to their fire in the night to trade news.`);
        at([[lead.id, 'Alright. You first.'], [null, 'You tell them what you have seen today.'], [g.by.id, g.text]], [['Could I come with you?', join], ['That helps. Good night.', over]]);
      }],
      ['Could I travel with you?', join],
      ['Give me some of your food, and I\'ll leave you alone.', () => {
        if (rng.range(0, 100) > society.nerve(lead) + f.members.length * 12) {
          all({ trust: -25, aggression: 20, guilt: 10, attachment: -12 });
          keep(`${me} came to their fire in the night and threatened them until they gave up some of their food.`);
          this.bag.sodas++;
          this.bag.foods.beans++;
          return end([[second.id, 'Give it to them. Just give it to them, it isn\'t worth it.'], [null, 'You leave with a can of beans and a soda, and with fewer friends than before.']]);
        }
        all({ trust: -20, aggression: 15, attachment: -10 });
        beaten('They look at each other. There are more of them than of you, and they have just noticed that, too.');
      }],
    ]);
    ask([arrive, [lead.id, mood === 'warm' ? rng.pick(['Oh, it\'s only you. Put that down, everybody. Sit, sit.', 'You scared us half to death! Come here, into the warmth.']) : rng.pick(['That\'s close enough. What do you want?', 'Stop there. Hands where we can see them.'])]]);
  }

  /** The fire can be seen from far away, also by him. */
  private intruder(done: () => void) {
    const { society } = this;
    const { crow } = society;
    if (!crow.raids(this.save.seed)) return done();
    const known = crow.knows(this.save.playerId);
    const names = new Map(society.band().map((m) => [m.id, society.name(m.id)]));
    this.noise('mad');
    this.atFire([[null, 'A branch snaps behind you. Everybody stops talking.'], [null, `${known ? 'The Crow Mauler' : 'A pale man with the head of a crow'} steps into the light of the fire. One of his arms is a club full of thorns, and he raises it.`]], [['Run!', () => {
      const { dead, at, mine } = crow.scatter(this.save.seed);
      this.hud.overlay.replaceChildren();
      this.curtain(() => this.enterZone('over', at), () => {
        const list = mine.map((id) => names.get(id)).join(' and ');
        this.talk([...(dead ? [{ who: null, text: `The club comes down before anybody is on their feet. ${names.get(dead)} doesn't get up again. There was nothing you could have done.` }] : []),
          { who: null, text: 'Everybody runs in a different direction. You run until you can\'t hear him anymore, and then you keep running.' },
          { who: null, text: `When you finally stop, you don't know where you are. ${list ? `Only ${list} ${mine.length > 1 ? 'are' : 'is'} still with you.` : 'You are alone.'}` }], done);
      });
    }]]);
  }

  /** Before everybody sleeps, somebody may want to lead the group themselves. That can be you. */
  private succession(done: () => void) {
    const { society } = this;
    const you = this.save.playerId;
    const name = (id: string) => (id === you ? 'you' : society.name(id));
    const Name = (id: string) => (id === you ? 'You' : society.name(id));
    const members = society.band();
    const old = society.leader()?.id ?? you;
    const rival = members.length ? society.rival(this.save.seed) : null;
    // Who went where, once it is settled.
    const apart = (now: string, favoured: string, choice: string | null) => {
      const { sides, alone } = society.split(old, now, favoured, choice);
      if (!choice && old !== you && now !== you) alone.unshift(you);
      const list = (ids: string[]) => (ids.length ? ids.map(name).join(', ').replace(/, ([^,]*)$/, ' and $1') : 'nobody');
      this.atFire([[null, `One after another they get up. With ${name(old)}: ${list(sides[old])}. With ${name(now)}: ${list(sides[now])}.${alone.length ? ` ${list(alone).replace(/^you/, 'You')} ${alone.length > 1 || alone[0] === you ? 'go' : 'goes'} with neither of them.` : ''}`],
        [null, 'By the time it is quiet again, there is more than one fire among the trees.']], [['Go to sleep', done]]);
    };
    /** You belong to neither of the two, so you have to choose as well. */
    const choose = (now: string, favoured: string, lines: [string | null, string][]) => {
      if (old === you || now === you) return this.atFire(lines, [['(Go on)', () => apart(now, favoured, null)]]);
      this.atFire(lines, [[`[Stand with ${society.name(old)}]`, () => apart(now, favoured, old)], [`[Stand with ${society.name(now)}]`, () => apart(now, favoured, now)], ['[Go with neither of them]', () => apart(now, favoured, null)]]);
    };
    const settle = (now: string, gives: boolean) => {
      if (!gives) return choose(now, old, [[old === you ? null : old, old === you ? 'You don\'t move. Everybody looks from one of you to the other.' : 'No. I brought us this far, and I\'m not handing it over.'], [now === you ? null : now, now === you ? 'So be it. Whoever wants to come with you has to say so now.' : 'Then I\'m going, and whoever wants to can come with me.'], [null, 'Nobody is asleep anymore. Everybody has to choose.']]);
      society.handOver(old, now);
      const kept: [string | null, string] = [null, `${Name(now)} ${now === you ? 'lead' : 'leads'} the group now.`];
      if (now === you) {
        return this.atFire([[old, 'Fine. Maybe it\'s better that way. They\'re yours.'], kept], [['Thank you. We still need you here.', done], ['You should go, though.', () => choose(now, now, [[old, 'You take my group, and then you throw me out of it? Let\'s see who comes with me.']])]]);
      }
      if (!society.expels(now, old)) return this.atFire([...(old === you ? [] : [[old, 'Fine. I\'m tired of it anyway. They\'re yours.'] as [string, string]]), [now, 'Good. Then get some sleep, all of you.'], kept], [['Go to sleep', done]]);
      choose(now, now, [[now, `Good. And now that it's mine to decide: ${old === you ? 'you' : society.name(old)}, I don't want you here anymore. Take your things.`], [null, 'That wakes everybody up.']]);
    };
    if (rival) {
      const claim: [string | null, string][] = [[null, `The fire has almost burned down when ${society.name(rival.id)} gets up again.`],
        [rival.id, `I can't go on like this. ${old === you ? 'You\'ve' : `${society.name(old)} has`} been leading us for long enough, and look at where that got us. I should be the one who decides from now on.`]];
      if (old === you) return this.atFire(claim, [['No. I lead this group.', () => settle(rival.id, false)], ['Alright. You lead.', () => settle(rival.id, true)]]);
      return this.atFire(claim, [['(Go on)', () => settle(rival.id, society.yields(society.mind(old)!, rival.id))]]);
    }
    if (old === you || !members.length) return done();
    this.atFire([[null, `The talk is over, and the others are getting ready to sleep. ${society.name(old)} still leads this group.`]], [['Go to sleep', done],
      ['[Get up] I should be leading this group.', () => settle(you, society.yields(society.mind(old)!, you))]]);
  }

  /** Puts you on the tower with the masterminds, or takes you back to where you sleep. Nothing about it is real. */
  private dream(on: boolean) {
    this.game.canvas.classList.toggle('dream', on);
    this.hud.clock.parentElement!.classList.toggle('dream', on);
    this.dreaming = true;
    const tower = [...this.over.buildings.values()].find((b) => b.kind === 'tower');
    if (on) {
      this.bed = [this.zone.id, { x: this.player.x, y: this.player.y }];
      if (tower) this.enterZone(`in:${tower.id}:top`, 'down');
      const cast = this.day > VANISH_DAY ? [] : hostsOf(this.save.config);
      const p = this.player;
      cast.forEach((c, i) => this.hosts.push(fitImage(this.add.image(p.x + (i - (cast.length - 1) / 2) * 80, p.y - 95, c.id), 60).setDepth(6)));
      p.facing = this.aim = -Math.PI / 2;
      this.cam = { x: p.x, y: p.y + 60 };
      this.items.forEach((i) => i.label.destroy());
      this.items = [];
    } else {
      if (this.bed) this.enterZone(...this.bed);
      this.dreaming = false;
    }
  }

  /** Overnight changes. Gives back what to say once you are awake. */
  private newDay(): () => void {
    // Walled in underground: no fresh start, or every morning would begin somewhere without a way out.
    const buried = this.zone.id === 'tunnels' && this.tunnelsSealed();
    const [zone, at] = this.dawnSpot();
    this.society.crow.dusk(); // it is still yesterday, and whoever wasn't found in time isn't there anymore
    this.day++;
    this.minutes = DAY_START;
    this.armed.clear();
    this.killed.clear(); // the dead are replaced overnight
    this.war.dawn();
    this.society.regrow();
    if (!buried) {
      this.player.hp = this.player.maxHp;
      // Dying always sends you back to this moment, so it has to be one you can survive.
      if (this.player.infected !== null) this.player.infected = INFECTION_TIME;
      rest(this.vitals);
    }
    this.enterZone(zone, at);
    this.society.dawn(this.save.seed);
    // The hole grows, and pushes the bones ahead of it.
    for (const b of this.society.state.bodies) if (b.bones) Object.assign(b, this.boneSpot(b.id));
    this.layBodies();
    if (this.day === DOOM_DAY) this.society.omen('dead_zone');
    this.society.state.camp = !this.watching && (this.society.band().length || firesOf(this.society).length) ? this.day : null;
    this.doom();
    if (this.watching && this.save.playerId !== SPECTATOR) void this.saveNow(); // the morning you died on stays, in case you want it back
    else if (!buried) this.checkpoint();
    const morning = this.day;
    return () => {
      this.say(this.watching ? `Day ${morning}` : buried ? `Day ${morning}. It is still dark, and there is still no way out.` : `Day ${morning}. You slept until 8:00 AM.`);
      if (morning === DOOM_DAY) this.flavour('The seven days are over. In the middle of the map, the land has begun to die, and it is spreading.');
    };
  }

  /** Where you wake up: where you are, unless that place is about to be gone. */
  private dawnSpot(): [string, Vec] {
    const { id } = this.zone;
    const here = { x: this.player.x, y: this.player.y };
    const SOON = 60; // minutes
    if (id === 'lair') { // nobody sleeps in there
      const hole = makeZone(this.save.seed, this.over, 'tunnels')!.portals.find((p) => p.id === 'lair')!;
      return ['tunnels', { x: hole.x + 1, y: hole.y }];
    }
    if (this.zone !== this.over) {
      const step = this.doorstep();
      return step && this.deadAt(step, SOON) > 0 ? ['over', this.refuge(step)] : [id, here];
    }
    const { hex, out } = this.over.hexes.locate(here.x, here.y);
    let p = out > 0 ? this.over.arrive[hex.index] : here;
    for (const s of this.over.sinkholes) {
      if (dist(s, p) > s.r) continue;
      const a = angleTo(s, p);
      p = { x: s.x + Math.cos(a) * (s.r + 40), y: s.y + Math.sin(a) * (s.r + 40) };
    }
    return ['over', this.deadAt(p, SOON) > 0 ? this.refuge(p) : p];
  }

  /** The nearest spot the dead land won't reach soon. The edge of the pit always is one. */
  private refuge(from: Vec): Vec {
    const { over } = this;
    const spots = over.hexes.hexes.filter((q) => q.biome !== 'white' && (this.story.gate || !over.sealed.has(q.index))).map((q) => over.arrive[q.index])
      .filter((p) => this.deadAt(p, 60) <= 0).sort((a, b) => dist(a, from) - dist(b, from));
    return spots[0] ?? { x: over.pit.x, y: over.pit.y + 90 };
  }

  private rewind() {
    this.scripted = false;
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
      clock: make('clock'), place: make('place'), sick: make('sick'), help: make('help'), slots: make('slots'), note: make('note'), flavour: make('flavour'), company: make('company'), watch: make('watch'),
      hp: h('i'), guard: h('i'), hpText: h('span'), overlay: h('div'), food: h('i'), thirst: h('i'), mind: h('i'), temp: h('i'),
    };
    show(h('div', { class: 'hud' },
      this.hud.clock, this.hud.place, this.hud.sick, this.hud.company,
      this.hud.help, this.hud.flavour, this.hud.watch,
      h('div', { class: 'vitals' }, this.hud.hpText, h('div', { class: 'bar' }, this.hud.hp), h('div', { class: 'bar guard' }, this.hud.guard),
        h('div', { class: 'needs' }, ...([['food', 'Food'], ['thirst', 'Thirst'], ['mind', 'Mind'], ['temp', 'Temp']] as const).flatMap(([k, label]) => [
          h('span', {}, label), h('div', { class: `bar ${k}` }, this.hud[k])]))),
      this.hud.slots, this.hud.note), this.hud.overlay);
    this.updateHelp();
  }

  private updateHelp() {
    const { settings } = this.controls;
    const k = (a: Action) => bindingText(settings, a);
    this.hud.clock.parentElement!.classList.toggle('watching', this.watching);
    if (this.watching) {
      this.hud.help.replaceChildren(...[`${k('up')}, ${k('left')}, ${k('down')}, ${k('right')}: look around`, 'Click a name: follow them', `${k('swap')}: follow the next one`, `${k('map')}: map, Esc: pause and save`, `${k('fast')}: move faster, ${k('skip')}: next morning`].map((t) => h('div', {}, t)));
      return;
    }
    const aiming = settings.aim === 'keys' ? `${k('aimUp')}, ${k('aimLeft')}, ${k('aimDown')}, ${k('aimRight')}: aim` : 'Mouse: aim';
    this.hud.help.replaceChildren(...[
      `${k('up')}, ${k('left')}, ${k('down')}, ${k('right')}: move`, aiming,
      `${k('thrust')}: thrust or shoot, hold to draw a bow`, `${k('slash')}: slash`,
      `${k('block')}: hold to block, tap to parry`, `${k('roll')}: dash, you can attack during it`, `${k('grenade')}: grenade, ${k('mine')}: mine, ${k('trap')}: bear trap`, `${k('pickup')}: pick up, trade or enter`, `${k('talk')}: talk to somebody`,
      `${k('swap')} or wheel: swap weapon and gun`, `${k('eat')}: eat, ${k('drink')}: drink, ${k('torch')}: torch`, `${k('cure')}: take a cure, ${k('medkit')}: use a medkit`, `${k('map')}: map, ${k('party')}: your group`, 'Esc: pause and save',
      ...(this.save.cheats ? [`Cheats: ${k('heal')}: full heal, ${k('fast')}: super speed, ${k('skip')}: next morning, ${k('spawner')}: spawner`] : []),
    ].map((t) => h('div', {}, t)));
  }

  private overlay(title: string, text: string, ...buttons: (HTMLElement | false)[]) {
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay' }, h('h1', {}, title), h('p', {}, text), ...buttons));
    ui().querySelector<HTMLButtonElement>('.overlay button')?.focus();
  }

  /** Everything you have picked up and read so far. */
  private openNotes() {
    const read = this.society.state.notes.filter((n) => n.read);
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay scroll' }, h('h1', {}, 'Notes'),
      ...read.map((n) => this.paper(n)), button('Back', () => this.pause(), 'primary')));
    this.hud.overlay.querySelector('button')?.focus({ preventScroll: true });
  }

  private paper(n: LoreNote) {
    const by = n.by && this.society.author(n.by);
    return h('article', { class: 'paper' }, h('h2', {}, n.title), ...(by ? [h('h3', {}, `Written by ${by}`)] : []), h('p', {}, n.text));
  }

  private readNote(n: LoreNote) {
    this.paused = this.scripted = true;
    this.controls.release();
    const close = () => {
      this.talkNext = null;
      this.scripted = false;
      this.resume();
    };
    this.talkNext = close;
    n.read = true;
    this.noise('page');
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay reading' }, this.paper(n), button('Put it back', close, 'primary')));
    this.hud.overlay.querySelector('button')?.focus();
  }

  private pause() {
    if (this.player.state === 'dead') return;
    this.paused = true;
    this.mapOpen = false;
    this.controls.release();
    this.overlay('Paused', `Day ${this.day}, ${clockText(this.minutes)}`,
      button('Resume', () => this.resume(), 'primary'),
      button('Plan the day with Claude', () => this.openLetter()),
      this.watching && button('End the story and see everything', () => this.reveal('You stopped watching', 'The others went on without anybody looking.', () => this.pause())),
      this.society.state.notes.some((n) => n.read) && button('Notes you found', () => this.openNotes()),
      this.watching && this.save.playerId !== SPECTATOR && button(`Go back to day ${this.save.dayStart?.day ?? 1}, alive`, () => this.rewind()),
      !this.watching && this.society.band().length > 0 && button('How your group is doing', () => this.openParty()),
      button('Controls', () => {
        this.hud.overlay.replaceChildren(h('div', { class: 'overlay scroll' }, controlsView(() => {
          this.controls.reload();
          this.updateHelp();
          this.pause();
        })));
      }),
      this.volumeSlider(),
      !!this.save.cheats && button(`Starting items: ${this.save.startItems === false ? 'off' : 'on'}`, () => {
        this.toggleRing();
        this.pause();
      }),
      !!this.save.cheats && !this.watching && button(`Enemy spawner: ${this.save.spawner ? 'on' : 'off'}`, () => {
        this.save.spawner = !this.save.spawner;
        this.pause();
      }),
      !this.watching && !!this.save.dayStart && button(`Go back to 8:00 AM on day ${this.save.dayStart.day}`, () => this.askBack()),
      button('Quit to menu', () => this.askQuit()));
  }

  private askBack() {
    this.overlay('Start this day over?', `Everything that has happened since 8:00 AM on day ${this.save.dayStart!.day} is undone, also in your save.`,
      button('Start the day over', () => this.rewind(), 'danger'), button('Back', () => this.pause(), 'primary'));
  }

  private askQuit() {
    const { now } = this.save;
    this.overlay('Quit to menu?', now ? `The game only saves in the morning. Next time you will be back at ${clockText(now.minutes)} on day ${now.day}.` : 'Everything since the start is lost.',
      button('Quit', () => this.quit(), 'danger'), button('Back', () => this.pause(), 'primary'));
  }

  private volumeSlider() {
    const range = h('input', { type: 'range', min: '0', max: '100', value: String(Math.round(this.sfx.volume * 100)), onchange: () => {
      this.sfx.setVolume(Number(range.value) / 100);
      this.noise('pickup');
    } });
    return h('label', { class: 'volume' }, 'Sound effects', range);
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

  private say(text: string, secs = 2.5) {
    this.note = text;
    this.noteT = secs;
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
    if (id.startsWith('depths')) return this.over.pit;
    if (id === 'tunnels') return { x: this.player.x / TUNNEL_SCALE, y: this.player.y / TUNNEL_SCALE };
    if (id === 'lair') {
      const hole = makeZone(this.save.seed, this.over, 'tunnels')!.portals.find((p) => p.id === 'lair')!;
      return { x: hole.x / TUNNEL_SCALE, y: hole.y / TUNNEL_SCALE };
    }
    const [kind, which] = id.split(':');
    if (kind === 'in') return this.over.buildings.get(which)!;
    if (kind === 'cave') return this.over.hexes.hexes[Number(which)];
    if (kind === 'base') return this.war.camp(id);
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
    const jumps = this.watching || !!this.save.cheats;
    const me = this.mapSpot();
    const { story } = this;
    const marked = story.marked && (this.awake.get(story.marked.id)?.me ?? story.marked);
    const lies = story.stuff.find((s) => s.item === 'beacon');
    const spot = (p: Vec, name: string, fill: string) => svg('g', { 'pointer-events': 'none' },
      svg('path', { d: `M${p.x} ${p.y - 420 * size}l${420 * size} ${420 * size}l${-420 * size} ${420 * size}l${-420 * size} ${-420 * size}Z`, fill, stroke: '#14110f', 'stroke-width': 90 * size }),
      svg('text', { class: 'name', transform: `translate(${p.x} ${p.y - 800 * size}) scale(${size * 0.62})` }, name));
    const sides = standings(this.over, this.war.state);
    const news = this.war.state.news.slice(-3).reverse();
    const map = svg('svg', { viewBox: box, class: 'map', role: 'group', 'aria-label': 'Map' },
      ...hexes.map((q) => {
        const seen = this.watching || this.visited.has(q.index);
        const pts = Array.from({ length: 6 }, (_, i) => {
          const a = ((i * 60 - 30) * Math.PI) / 180;
          return `${q.x + Math.cos(a) * outer},${q.y + Math.sin(a) * outer}`;
        }).join(' ');
        const name = seen ? BIOMES[q.biome] : '?';
        const g = svg('g', { class: `${jumps ? 'jump' : 'spot'}${!seen || ['forest', 'newtown', 'downtown', 'oldtown'].includes(q.biome) ? ' dark' : ''}`, ...(jumps ? { tabindex: 0, role: 'button', 'aria-label': `Jump to ${seen ? name : 'an unknown biome'}` } : {}) },
          svg('polygon', { points: pts, fill: !seen ? '#2a2521' : q.biome === 'ocean' ? '#55a3b5' : GROUND[q.biome] }),
          svg('text', { transform: `translate(${q.x} ${q.y}) scale(${size})` }, name));
        const go = () => {
          this.resume();
          this.follow = null;
          this.travel('over', this.over.arrive[q.index]);
        };
        if (jumps) g.addEventListener('click', go);
        if (jumps) g.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') go(); });
        return g;
      }),
      ...(this.dead() ? [svg('circle', { cx: this.dead()!.x, cy: this.dead()!.y, r: this.dead()!.r, fill: DEAD_GROUND, opacity: 0.85, 'pointer-events': 'none' })] : []),
      ...(this.story.gate ? [] : [...this.over.sealed].filter((i) => this.visited.has(i) || this.touchedWall).map((i) => svg('circle', { cx: hexes[i].x, cy: hexes[i].y, r: inner * 0.94, fill: 'none', stroke: '#7fe0ff', 'stroke-width': 130 * size, 'pointer-events': 'none' }))),
      ...(this.watching ? this.society.state.minds.map((m) => {
        const g = svg('g', { class: 'jump', tabindex: 0, role: 'button', 'aria-label': `Follow ${this.society.name(m.id)}` },
          svg('title', {}, `${this.society.name(m.id)}: ${this.society.status(m)}`),
          svg('circle', { cx: m.x, cy: m.y, r: 330 * size, fill: m.mad ? '#a03bd0' : '#e0a13c', stroke: '#14110f', 'stroke-width': 90 * size }),
          svg('text', { class: 'name', transform: `translate(${m.x} ${m.y - 800 * size}) scale(${size * 0.62})` }, this.society.name(m.id)));
        const go = () => {
          this.resume();
          this.watch(m.id);
        };
        g.addEventListener('click', go);
        g.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') go(); });
        return g;
      }) : []),
      ...this.over.camps.filter((c) => this.watching || this.visited.has(c.hex) || (story.plane.seen && this.over.parts.some((q) => q.zone === c.id))).map((c) => {
        const { owner } = this.war.hold(c.id);
        return svg('g', {}, svg('title', {}, `${c.name}: ${owner ? FACTIONS[owner].name : 'nobody'}`),
          svg('path', { d: `M${c.x - 300 * size} ${c.y + 600 * size}v${-1700 * size}l${1500 * size} ${450 * size}l${-1500 * size} ${450 * size}`, fill: owner ? `#${FACTIONS[owner].color.toString(16).padStart(6, '0')}` : '#8a857c', stroke: '#14110f', 'stroke-width': 90 * size }));
      }),
      ...this.war.state.bands.filter((b) => b.job === 'raid' && b.target && (this.watching || this.heard.has(b.id) || dist(b, me) < 3200)).map((b) => svg('line', { x1: b.x, y1: b.y, x2: this.war.camp(b.target!).x, y2: this.war.camp(b.target!).y, stroke: `#${FACTIONS[b.faction].color.toString(16).padStart(6, '0')}`, 'stroke-width': 70 * size, 'stroke-dasharray': `${260 * size} ${200 * size}`, opacity: 0.8, 'pointer-events': 'none' })),
      ...this.war.state.bands.filter((b) => b.job !== 'guard' && (this.watching || dist(b, me) < 3200)).map((b) => svg('circle', { cx: b.x, cy: b.y, r: (90 + b.men * 14) * size, fill: `#${FACTIONS[b.faction].color.toString(16).padStart(6, '0')}`, stroke: '#14110f', 'stroke-width': 40 * size, 'pointer-events': 'none' })),
      ...(this.over.plane && story.plane.state !== 'gone' && (this.watching || story.plane.seen) ? [spot(this.over.plane, story.plane.state === 'ready' ? 'Plane (it runs)' : 'Plane', '#e9e4d8')] : []),
      ...this.society.state.bodies.filter((b) => b.marked && !b.found.includes(this.save.playerId)).map((b) => {
        const at = b.zone === 'over' ? b : this.doorstep(b.zone) ?? (b.zone.startsWith('depths') ? this.over.portals.find((p) => p.zone.startsWith('depths')) : null);
        return at ? spot(at, `Body of ${this.society.name(b.id)}`, '#b9a7d6') : '';
      }),
      ...(story.plane.seen && story.plane.state === 'broken' ? PART_IDS.filter((p) => !story.plane.parts.includes(p) && !story.carrying.includes(p)).map((p) => {
        const to = this.partAt(p);
        return to ? spot(to.at, { propeller: 'Propeller', fuel: 'Fuel', battery: 'Battery' }[p], '#ff9d4a') : '';
      }) : []),
      ...(marked ? [spot(marked, 'Marked creature', '#ffd56b')] : []),
      ...(lies && story.studied ? [spot(lies.zone === 'over' ? lies : this.doorstep(lies.zone) ?? this.over.start, 'Beacon', '#7fe0ff')] : []),
      svg('circle', { cx: me.x, cy: me.y, r: (this.watching ? 210 : 330) * size, fill: '#c8473a', stroke: '#fff', 'stroke-width': 110 * size, 'pointer-events': 'none' }));
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay' }, h('h1', {}, 'Map'),
      map as unknown as HTMLElement, h('p', { class: 'dim' }, this.watching ? 'The red dot is where you are looking. Click a person to follow them, or a biome to look there.' : jumps ? 'The red dot is you. Click a biome to jump there (cheat).' : 'The red dot is you.'),
      h('p', { class: 'sides' }, ...sides.map((s) => h('span', { style: `color:#${FACTIONS[s.faction].color.toString(16).padStart(6, '0')}` }, `${FACTIONS[s.faction].name}: ${s.out ? 'wiped out' : `${s.bases.length} ${s.bases.length === 1 ? 'base' : 'bases'}`}`))),
      ...news.map((n) => h('p', { class: 'dim' }, `Day ${n.day}, ${clockText(n.at)}: ${n.text}`)),
      button('Close', () => this.resume(), 'primary')));
    ui().querySelector<HTMLButtonElement>('.overlay > button')?.focus();
  }

  // ---------- play ----------

  /** Keeps the camera on somebody. */
  private watch(id: string) {
    const m = this.society.mind(id);
    if (!m) return;
    this.follow = id;
    const far = dist(m, this.player) > 1200;
    Object.assign(this.player, { x: m.x, y: m.y });
    if (far) this.cam = { x: m.x, y: m.y };
    this.wakeT = 0;
  }

  private watchNext() {
    const { minds } = this.society.state;
    if (minds.length) this.watch(minds[(minds.findIndex((m) => m.id === this.follow) + 1) % minds.length].id);
  }

  /** Moves the camera of somebody who only watches, instead of a body. */
  private drift() {
    const c = this.controls;
    const p = this.player;
    const axis = (neg: Action, pos: Action) => Number(c.held(pos)) - Number(c.held(neg));
    const [x, y] = [axis('left', 'right'), axis('up', 'down')];
    if (x || y) this.follow = null;
    const m = this.follow ? this.society.mind(this.follow) : null;
    if (!m) this.follow = null;
    const at = m && (this.awake.get(`c:${m.id}`)?.me ?? m);
    if (at) return void Object.assign(p, { x: at.x, y: at.y });
    const k = ((this.fast ? 3 : 1) * GHOST_SPEED * STEP) / (Math.hypot(x, y) || 1);
    const to = { x: p.x + x * k, y: p.y + y * k };
    if (this.over.hexes.locate(to.x, to.y).out < Math.max(EDGE.void, this.over.hexes.locate(p.x, p.y).out)) Object.assign(p, to);
  }

  private swap() {
    if (this.watching || this.lost) return;
    this.world.switchTo(this.player, 1 - this.player.slot);
  }

  private onPress(action: Action) {
    if (this.mapOpen) {
      if (action === 'map' || action === 'party') this.resume();
      return;
    }
    if (this.lost) return; // you aren't in charge anymore
    if (this.watching) {
      if (action === 'map') this.openMap();
      else if (action === 'swap') this.watchNext();
      else if (action === 'skip') this.endDay();
      else if (action === 'fast') this.fast = !this.fast;
      return;
    }
    if (action === 'thrust' || action === 'slash') this.pressed = action;
    else if (action === 'roll') this.rollPressed = true;
    else if (action === 'pickup') this.interact();
    else if (action === 'talk') this.approachPerson();
    else if (action === 'weapon') this.world.switchTo(this.player, 0);
    else if (action === 'gun') this.world.switchTo(this.player, 1);
    else if (action === 'swap') this.swap();
    else if (action === 'cure') this.takeCure();
    else if (action === 'medkit') this.useMedkit();
    else if (action === 'eat') this.eatSomething();
    else if (action === 'drink') this.drinkSomething();
    else if (action === 'torch') this.toggleTorch();
    else if (action === 'grenade' || action === 'mine') this.useGear(action);
    else if (action === 'trap') this.useGear('beartrap');
    else if (action === 'map') this.openMap();
    else if (action === 'party') this.openParty();
    else if (['heal', 'skip', 'fast', 'spawner'].includes(action) && !this.save.cheats) this.say('Cheats are off in this game');
    else if (action === 'heal') {
      this.player.hp = this.player.maxHp;
      this.player.infected = null;
      this.vitals = freshVitals();
      this.say('Healed, cured, fed and calm (cheat)');
    } else if (action === 'skip') {
      if (this.zone.id === 'void') this.say('There are no mornings here');
      else this.endDay();
    } else if (action === 'fast') {
      this.fast = !this.fast;
      this.player.speed = this.pace();
      this.say(this.fast ? 'Super speed on (cheat)' : 'Super speed off');
    } else if (action === 'spawner') {
      this.save.spawner = !this.save.spawner;
      this.say(this.save.spawner ? 'Enemy spawner on' : 'Enemy spawner off');
    }
  }

  /** Everybody you travel with, and how they are doing. */
  private openParty() {
    const { society } = this;
    const pals = society.band();
    if (!pals.length) return this.say('You are on your own');
    this.paused = this.mapOpen = true; // closes the same way as the map
    this.controls.release();
    const bar = (name: string, value: number, cls: string) => [h('span', {}, name), h('div', { class: `bar ${cls}${value < 25 ? ' low' : ''}`, title: `${Math.round(value)} of 100` }, h('i', { style: `width:${clamp(value, 0, 100)}%` }))];
    const temp = (t: number) => (t > 60 ? 'Overheating' : t > 30 ? 'Hot' : t < -60 ? 'Freezing' : t < -30 ? 'Cold' : '');
    this.hud.overlay.replaceChildren(h('div', { class: 'overlay' }, h('h1', {}, 'Your group'),
      h('div', { class: 'party' }, ...pals.map((m) => h('section', {},
        h('strong', {}, society.name(m.id)),
        h('span', { class: 'dim' }, [m.withPlayer === 'leads' ? 'Leads the group' : m.party ? `Follows ${society.name(m.party)}` : 'Follows you', m.slots.filter((s) => s.id !== 'fists').map((s) => s.id).join(', ') || 'unarmed'].join(', ')),
        h('div', { class: 'needs' }, ...bar('Health', m.hp, 'hp'), ...bar('Food', m.food, 'food'), ...bar('Thirst', m.water, 'thirst'), ...bar('Mind', m.mind, 'mind'), ...bar('Long-term mind', m.deep, 'deep')),
        h('span', { class: 'sick' }, [m.infected === null ? '' : `Infected, ${Math.floor(m.infected / 60)}h ${Math.floor(m.infected % 60)}m left`, temp(m.temp)].filter(Boolean).join('. '))))),
      button('Close', () => this.resume(), 'primary')));
  }

  private takeCure() {
    if (!this.cures) this.say("You don't have a cure");
    else if (this.player.infected === null) this.say("You aren't infected");
    else {
      this.cures--;
      this.player.infected = null;
      this.noise('cure');
      this.say('Cured');
    }
  }

  private useMedkit() {
    const p = this.player;
    if (!this.medkits) this.say("You don't have a medkit");
    else if (p.hp >= p.maxHp) this.say("You aren't hurt");
    else {
      this.medkits--;
      const before = p.hp;
      p.hp = Math.min(p.maxHp, p.hp + MEDKIT);
      this.noise('cure');
      this.float(p.x, p.y - 20, `+${Math.round(p.hp - before)}`, '#8fe08a');
      this.say(p.infected === null ? 'You patched yourself up' : 'You patched yourself up, but you are still infected');
    }
  }

  private eatSomething() {
    if (this.vitals.food > 97) return this.say("You aren't hungry");
    const f = eat(this.vitals, this.bag);
    if (f) this.noise('eat');
    this.say(f ? `You ate the ${f}` : 'You have nothing to eat');
  }

  private drinkSomething() {
    if (this.vitals.thirst > 97 && this.vitals.temp < 20) return this.say("You aren't thirsty");
    if (this.player.depth > 0) return this.drinkHere();
    const from = drink(this.vitals, this.bag);
    if (from) this.noise('drink');
    this.say(from === 'canteen' ? `You drank from the canteen. ${this.bag.canteen} left` : from ? 'You drank a soda' : this.bag.canteen === 0 ? 'The canteen is empty. Fill it at any water' : 'You have nothing to drink. Find some water to stand in');
  }

  /** Straight out of the lake, like everybody else. */
  private drinkHere() {
    this.vitals.thirst = 100;
    this.vitals.temp = Math.min(this.vitals.temp, 0);
    this.noise('drink');
    this.say('You drank your fill');
  }

  private toggleTorch() {
    const { torch } = this.bag;
    if (!torch) return this.say("You don't have a torch");
    torch.held = !torch.held;
    if (!torch.held) this.say('You put the torch away');
    else if (torch.lit > 0) this.say('You hold up the burning torch');
    else this.say(this.byFire() ? `Press ${bindingText(this.controls.settings, 'pickup')} to light it` : 'You hold an unlit torch. Light it at a campfire');
  }

  /** Something here to use with the pick up key, besides items and doors. */
  private nearby(): { text: string; use: () => void } | null {
    if (this.lost) return null;
    const p = this.player;
    const { lever, fires } = this.zone;
    if (lever && !this.story.gate && dist(lever, p) < 60) {
      return { text: 'flick the switch', use: () => {
        this.dropWall('Somewhere far away, a wall of light flickers and falls. The way into downtown is open.');
        this.society.record('key', `${this.society.name(this.save.playerId)} dropped the wall around downtown.`, [this.save.playerId]);
        this.society.strode('found the switch that drops the wall around downtown');
      } };
    }
    if (this.zone.desk && dist(this.zone.desk, p) < 80) return { text: 'read the papers on the desk', use: () => this.readDesk() };
    if (this.zone.id.endsWith(':top') && !this.dreaming && !this.story.ship && this.over.study) {
      const { beacon } = this.story;
      const pal = beacon && this.society.mind(beacon)?.withPlayer ? beacon : null;
      if (beacon === this.save.playerId || pal) {
        return { text: pal ? `have ${this.society.name(pal)} put the beacon into the socket` : 'put the beacon into the socket', use: () => {
          this.story.beacon = null;
          this.noise('gate');
          this.society.record('key', `${this.society.name(this.save.playerId)} lit the beacon on top of the tower.`, [this.save.playerId]);
          this.callShip();
          this.society.strode('put the beacon into the socket on the roof of the tower');
        } };
      }
    }
    const plane = this.atPlane();
    if (plane) return plane;
    const { state } = this.society;
    const { taken } = state.crow;
    if (taken && !taken.guarded && this.zone === this.over && dist(taken, p) < 75) return { text: `untie ${this.society.name(taken.who)}`, use: () => this.society.crow.free([this.save.playerId]) };
    const { keyAt } = this.story;
    // In older saves the key fell next to the body.
    const holds = (b: Body) => state.key === b.id || (!!keyAt && keyAt.zone === b.zone && dist(keyAt, b) < 60);
    const body = state.bodies.find((b) => b.zone === this.zone.id && dist(b, p) < 60 && (!b.examined.includes(this.save.playerId) || holds(b)));
    if (body) {
      const name = this.society.name(body.id);
      return { text: `examine ${name}'s body`, use: () => {
        if (!body.examined.includes(this.save.playerId)) {
          body.examined.push(this.save.playerId);
          this.society.did('investigate', body.id);
        }
        const key = holds(body);
        if (key) {
          state.key = this.story.keyAt = null;
          this.story.hasKey = true;
          this.society.strode(`found the key to the tower on ${this.society.name(body.id)}'s body`);
          this.noise('key');
          this.society.record('key', `${this.society.name(this.save.playerId)} took the key to the tower from ${name}'s body.`, [this.save.playerId]);
        }
        this.flavour(`${body.bones ? `A skull, in ${name}'s clothes. But they ran into the fog, far away from here\u2026` : body.own ? `${name}. Seems they took their own life\u2026` : !body.weapon ? `${name}. No person did this.` : `${name}. ${body.weapon === 'fists' ? 'Beaten to death with bare hands.' : `Killed with a ${body.weapon}.`}${body.by === this.save.playerId ? ' You remember.' : ''}`}${key ? ' You find the key to the tower in their pocket.' : ''}`);
      } };
    }
    const note = this.zone === this.over && state.notes.find((n) => n.x !== null && !n.read && dist({ x: n.x, y: n.y! }, p) < 60);
    if (note) return { text: `read: ${note.title}`, use: () => this.readNote(note) };
    const { torch, canteen } = this.bag;
    if (torch && torch.lit < TORCH_TIME - 15 && fires.some((f) => dist(f, p) < 80)) {
      return { text: 'light your torch', use: () => {
        torch.held = true;
        torch.lit = TORCH_TIME;
        this.noise('torch');
        this.say('Your torch is burning. It keeps the cold away for a while');
      } };
    }
    if (canteen !== null && canteen < CANTEEN && p.depth > 0) {
      return { text: 'fill your canteen', use: () => {
        this.bag.canteen = CANTEEN;
        this.noise('drink');
        this.say('Canteen filled');
      } };
    }
    if (p.depth > 0 && this.vitals.thirst < 80) return { text: 'drink', use: () => this.drinkHere() };
    return null;
  }

  private nearestItem(): Item | undefined {
    return this.items.filter((p) => dist(p, this.player) < 48).sort((a, b) => dist(a, this.player) - dist(b, this.player))[0];
  }

  private nearestPortal(): Portal | undefined {
    return this.zone.portals.filter((p) => dist(p, this.player) < 52).sort((a, b) => dist(a, this.player) - dist(b, this.player))[0];
  }

  private interact() {
    // Things to use come first: once used they stop asking, while an item you can only trade never does.
    const here = this.nearby();
    if (here) return here.use();
    const item = this.nearestItem();
    if (item) return this.pickUp(item);
    const p = this.nearestPortal();
    if (!p) return this.approachPerson();
    const lock = this.lockOf(p);
    const lead = this.society.leader();
    if (lock) this.say(lock);
    else if (lead && this.society.zoneOf(lead) === this.zone.id) this.say(`You are with ${this.society.name(lead.id)}. Talk to them and split up first, or wait until they go`);
    else this.travel(p.zone, p.at);
  }

  private pickUp(p: Item) {
    // Swapping mid-swing would change the attack halfway through.
    if (this.player.state !== 'idle') return;
    let old: Slot | null = null;
    if (p.item === 'cure') {
      this.cures++;
      this.say('Picked up a cure');
    } else if (p.item === 'medkit') {
      this.medkits++;
      this.say(`Picked up a medkit. Press ${bindingText(this.controls.settings, 'medkit')} to use it`);
    } else if (p.item === 'key') {
      this.story.hasKey = true;
      this.society.strode('found the key to the tower');
      this.story.keyAt = null;
      this.society.record('key', `${this.society.name(this.save.playerId)} picked up the key to the tower.`, [this.save.playerId]);
      this.say('Picked up the key to the tower');
    } else if (p.item === 'beacon') {
      this.story.beacon = this.save.playerId;
      this.society.strode('picked up the beacon for the tower');
      this.society.record('key', `${this.society.name(this.save.playerId)} picked up the beacon for the tower.`, [this.save.playerId]);
      this.say('Picked up the beacon. It hums. It belongs on top of the tower', 4);
    } else if (PART_IDS.includes(p.item as PartId)) {
      this.story.carrying.push(p.item as PartId);
      this.story.plane.seen = true;
      this.say(`Picked up the ${label(p.item)}. It belongs to a plane. The map shows where that is`, 4);
    } else if (p.item in GEAR_NAMES) {
      const kind = p.item as GearId;
      this.bag.gear[kind]++;
      this.say(`Picked up a ${label(kind)}. Press ${bindingText(this.controls.settings, kind === 'beartrap' ? 'trap' : kind)} to ${kind === 'grenade' ? 'throw' : 'lay'} it`);
    } else if (p.item === 'torch') {
      if (this.bag.torch) return this.say('You already have a torch');
      this.bag.torch = { lit: 0, held: false };
      this.say('Picked up a torch. Light it at a campfire');
    } else if (p.item === 'canteen') {
      if (this.bag.canteen !== null) return this.say('You already have a canteen');
      this.bag.canteen = CANTEEN;
      this.say('Picked up a full canteen');
    } else if (p.item === 'soda') {
      this.bag.sodas++;
      this.say('Picked up a soda');
    } else if (p.item in FOODS) {
      this.bag.foods[p.item as FoodId]++;
      this.say(`Picked up the ${p.item}`);
      this.society.did('supplies');
    } else {
      const id = p.item as Slot['id'];
      if (!isGun(id) && this.player.slots[0].id === id) {
        this.say(`You already have a ${id}`);
        return;
      }
      old = this.world.give(this.player, id, p.slot?.ammo ?? (isGun(id) ? GUNS[id].ammo : 0));
      this.society.did('weapon', null, `found a ${id}`);
      this.say(old ? `Swapped your ${old.id} for the ${id}` : `Picked up the ${id}`);
    }
    this.noise(p.item === 'key' || p.item === 'beacon' ? 'key' : 'pickup');
    if (p.stuff) this.story.stuff = this.story.stuff.filter((s) => s !== p.stuff);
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

  /** Puts the debug items around the start, or leaves them out. The others can't find them either then. */
  private placeRing() {
    const { over } = this;
    over.loot = over.loot.filter((l) => !this.ring.includes(l));
    if (this.save.startItems !== false) over.loot.push(...this.ring);
  }

  /** The plane is there until somebody leaves in it. */
  private placePlane() {
    const { over } = this;
    this.hull ??= { paint: over.features.all.find((f) => f.k === 'plane') ?? null, solid: over.plane && (over.solids.all.find((s) => s.k === 'line' && Math.abs((s.x1 + s.x2) / 2 - over.plane!.x) < 1 && Math.abs(s.y1 - over.plane!.y + 40) < 1 && s.r === 24) ?? null) };
    const { paint, solid } = this.hull;
    if (!paint || !solid || solid.k !== 'line') return;
    const here = over.features.all.includes(paint);
    if ((this.story.plane.state !== 'gone') === here) return;
    if (here) {
      over.features.remove(paint);
      over.solids.remove(solid);
    } else {
      over.features.add(paint, { x0: paint.x - paint.w / 2, y0: paint.y - paint.h / 2, x1: paint.x + paint.w / 2, y1: paint.y + paint.h / 2 });
      over.solids.add(solid, { x0: solid.x1 - 24, y0: solid.y1 - 24, x1: solid.x2 + 24, y1: solid.y2 + 24 });
    }
  }

  private toggleRing() {
    this.save.startItems = this.save.startItems === false;
    this.placeRing();
    if (this.zone !== this.over) return;
    this.items = this.items.filter((i) => {
      const gone = !!i.id?.startsWith('start.');
      if (gone) i.label.destroy();
      return !gone;
    });
    if (this.save.startItems) for (const l of this.ring) if (!this.taken.has(l.id)) this.addItem(l.item, null, l, l.id);
  }

  private addItem(item: LootId, slot: Slot | null, at: Vec, id: string | null, drop: Pickup | null = null, stuff: Stuff | null = null) {
    this.items.push({
      id, item, slot, x: at.x, y: at.y, drop, stuff,
      label: this.add.text(at.x, at.y + 16, label(item), { fontSize: '12px', color: '#f1d9a6', stroke: '#000', strokeThickness: 3, resolution: 2 })
        .setOrigin(0.5, 0).setDepth(3),
    });
  }

  // ---------- enemies ----------

  /** Wakes enemies near the player and puts far ones to sleep. */
  private rouse() {
    const p = this.player;
    const quiet = this.day >= VANISH_DAY;
    const holes = this.holes();
    const { crow } = this.society.state;
    // He sits next to whoever he took. While he is out there, nobody is home.
    const guard: Spawn[] = crow.taken?.guarded && this.zone === this.over ? [{ id: 'crow:out', x: crow.taken.x + 46, y: crow.taken.y + 8, kind: 'crow' }] : [];
    for (const s of [...(quiet ? [] : this.zone.spawns), ...guard, ...this.rivals()]) {
      if (this.awake.has(s.id) || this.killed.has(s.id)) continue;
      if (s.id === 'crow:lair' && (crow.dead || crow.taken?.guarded)) continue;
      if (s.kind === 'contestant') {
        if (dist(s, p) < WAKE) this.wakePerson(s);
        continue;
      }
      const dozing = this.asleep.get(s.id);
      if (dist(dozing?.me ?? s, p) > WAKE) continue;
      if (this.zone === this.over && (this.deadAt(s) > 0 || holes.some((q) => dist(q, s) < q.r))) continue; // nothing lives there anymore
      if (dozing) {
        this.asleep.delete(s.id);
        this.world.fighters.push(dozing.me);
        this.enlist(dozing);
      } else {
        const e = wake(this.world, s);
        if (s.id === 'crow:out') Object.assign(e.me, { counted: true, maxHp: CROW_HITS, hp: crow.taken!.hits });
        if (s.kind === 'crow') this.sighted(s.id);
        if (s.id === this.story.marked?.id) {
          e.me.hp = e.me.maxHp = Math.round(e.me.maxHp * 1.8);
          this.society.tried('tower', 'went after the creature that carries the beacon');
        }
        this.enlist(e);
      }
    }
    for (const [id, e] of this.awake) {
      const m = id.startsWith('c:') ? this.society.mind(id.slice(2)) : null;
      const left = !!m && this.society.zoneOf(m) !== this.zone.id; // went through a door
      if (id.startsWith('war:') || (!left && (dist(e.me, p) < SLEEP || id.startsWith('boss')))) continue;
      if (m && !left) this.society.sync(m, e.me);
      this.dismiss(id);
      e.brain?.forget();
      if (!id.startsWith('debug') && !id.startsWith('c:')) this.asleep.set(id, e);
    }
    for (const i of this.items) i.label.setVisible(!holes.some((q) => dist(q, i) < q.r));
    this.bands();
  }

  private enlist(e: Awake) {
    this.awake.set(e.spawn.id, e);
    if (e.spawn.chief) e.me.name = FACTIONS[factionOf(e.spawn.kind)!].chief;
    if (e.brain && e.spawn.kind !== 'contestant') this.squad.brains.push(e.brain);
    const [kind, who] = [e.spawn.kind, e.spawn.id.slice(e.spawn.id.indexOf(':') + 1)];
    if (kind !== 'contestant' && kind !== 'mastermind') return;
    const c = [...this.save.config.contestants, ...this.save.config.others].find((x) => x.id === who)!;
    e.me.name = c.name;
    this.faces.set(e.spawn.id, {
      img: fitImage(this.add.image(e.me.x, e.me.y, c.id), 56).setDepth(5),
      label: this.add.text(e.me.x, e.me.y + 32, c.name, { fontSize: '13px', color: '#ece2d0', stroke: '#000', strokeThickness: 3, resolution: 2 }).setOrigin(0.5, 0).setDepth(5),
    });
  }

  private dismiss(id: string) {
    const e = this.awake.get(id);
    if (!e) return;
    this.awake.delete(id);
    for (const q of this.packs.values()) q.brains = q.brains.filter((b) => b !== e.brain);
    this.packs.delete(e.me.id);
    this.bubbles.get(id)?.text.destroy();
    this.bubbles.delete(id);
    this.world.fighters = this.world.fighters.filter((f) => f !== e.me);
    this.grudges.delete(e.me.id);
    this.wounds.delete(e.me.id);
    this.swaps.delete(e.me.id);
    this.faces.get(id)?.img.destroy();
    this.faces.get(id)?.label.destroy();
    this.faces.delete(id);
  }

  private wakePerson(s: Spawn) {
    const m = this.society.mind(s.id.slice(2))!;
    const rng = new Rng(this.save.seed, `style:${m.id}`); // everyone fights their own way
    const e = wake(this.world, s, () => rng.next(), 'fists');
    e.me.slots = m.slots;
    e.me.hp = m.hp;
    e.me.infected = m.infected;
    e.me.unbound = m.mad === 'run';
    this.world.switchTo(e.me, m.slots[1] && m.slots[1].ammo > 0 ? 1 : 0);
    this.enlist(e);
  }

  /** Shares the people nearby out between the enemies. */
  private pickPrey() {
    const p = this.player;
    const people = [...this.awake.values()].filter((e) => e.spawn.kind === 'contestant' && e.me.state !== 'dead' && !this.society.sly(e.spawn.id.slice(2))).map((e) => e.me);
    if (p.state !== 'dead' && !p.hidden) people.push(p);
    // Creatures of different sides hate each other as much as they hate you.
    const beasts = [...this.awake].filter(([k, e]) => e.brain && e.spawn.kind !== 'contestant' && !k.startsWith('boss') && e.me.state !== 'dead' && !e.me.hidden).map(([, e]) => e.me);
    const all = [...people, ...beasts];
    const hunters: Hunter[] = [];
    const time = this.world.time;
    for (const [key, e] of this.awake) {
      const b = e.brain;
      if (!b || e.spawn.kind === 'contestant' || key.startsWith('boss') || e.me.state === 'dead') continue;
      const pack = [...this.packs].find(([, q]) => q.brains.includes(b));
      const prey = (pack && all.find((f) => f.id === pack[0])) || null;
      if (pack && !prey && pack[0] !== p.id) {
        // Whoever it was after is gone or can't be touched right now.
        pack[1].brains = pack[1].brains.filter((x) => x !== b);
        b.forget();
        this.squad.brains.push(b);
      }
      const grudge = this.grudges.get(e.me.id);
      if (grudge) for (const [id, n] of grudge.by) grudge.by.set(id, n * 0.96);
      hunters.push({ brain: b, prey, enemy: (f) => f.team !== e.me.team, settled: time < (this.swaps.get(e.me.id) ?? 0), anger: (f) => grudge?.by.get(f.id) ?? 0 });
      if (!pack) this.squad.brains.push(b); // nobody in particular yet
    }
    for (const [b, next] of share(hunters, all, (x, y) => this.world.sees(x, y))) {
      const chasing = b.alert;
      for (const q of this.packs.values()) if (q.brains.includes(b)) q.brains = q.brains.filter((x) => x !== b);
      b.forget();
      if (chasing) {
        b.alert = true;
        this.swaps.set(b.me.id, time + 1.5);
      }
      if (!this.packs.has(next.id)) this.packs.set(next.id, new Squad());
      this.packs.get(next.id)!.brains.push(b);
    }
    this.lookAround(all);
  }

  /** Tells everybody who fights who else is close by, on both sides. */
  private lookAround(targets: Fighter[]) {
    const all = [...this.awake].filter(([, e]) => e.brain && e.me.state !== 'dead');
    const creatures = all.filter(([k]) => !k.startsWith('c:')).map(([, e]) => e.brain!);
    const angry = creatures.filter((b) => b.alert);
    const nests = this.lions().map((e) => e.me);
    const others = all.filter(([k]) => k.startsWith('c:'));
    for (const b of creatures) {
      if (!b.alert) continue;
      b.foes = around(b.me, targets.filter((f) => f.team !== b.me.team), (f) => f);
      b.mates = around(b.me, angry.filter((x) => x.me.team === b.me.team), (x) => x.me);
    }
    for (const [key, e] of others) {
      const m = this.society.mind(key.slice(2));
      if (!m) continue;
      // People only ever hit creatures and whoever they are fighting.
      const foe = this.society.after(m.id);
      const rival = foe === this.save.playerId ? this.player : foe ? this.awake.get(`c:${foe}`)?.me : null;
      e.brain!.foes = around(e.me, [...angry.map((b) => b.me), ...nests, ...(rival ? [rival] : [])], (f) => f);
      e.brain!.mates = around(e.me, others.filter(([k, o]) => o !== e && this.society.together(m.id, k.slice(2))).map(([, o]) => o.brain!), (b) => b.me);
      e.brain!.backup = this.society.together(m.id, this.save.playerId) && this.player.state !== 'dead' && dist(this.player, e.me) < AWARE ? 1 : 0;
    }
  }

  // ---------- the other contestants ----------

  /** The contestant (or you) behind a fighter, or null for everything else. */
  private personOf(f: Fighter): string | null {
    if (f.id === this.player.id) return this.save.playerId;
    for (const [key, e] of this.awake) if (e.me === f) return key.startsWith('c:') ? key.slice(2) : null;
    return null;
  }

  /** Brings the other contestants to life for a restored moment. */
  private gather(s: { society?: Snapshot['society'] }) {
    const spots = new Map(this.everyone().map((p) => [p.who.id, p]));
    const holder = this.story.hasKey || this.story.keyAt ? null : this.keyHolder()?.id ?? null;
    const state = s.society ?? freshSociety(this.save.config, this.save.playerId, (id) => spots.get(id) ?? this.over.start, this.story.fallen, holder, this.save.seed, this.day);
    this.overEnv.walled = !this.story.gate;
    this.white = holesAt(this.over, this.day, this.minutes);
    const bad = (p: Vec, ahead = 0) => this.white.some((q) => dist(q, p) < q.r + 60) || this.deadAt(p, ahead) > 0;
    this.society = new Society(state, this.over, this.overEnv, this.save.config, {
      day: () => this.day,
      minutes: () => this.minutes,
      player: () => {
        const p = this.player;
        return { id: this.save.playerId, x: p.x, y: p.y, zone: this.zone.id, map: this.mapSpot(), alive: p.state !== 'dead' && !this.watching, hidden: p.hidden, weapon: weaponOf(p), hp: (p.hp / p.maxHp) * 100 };
      },
      story: () => this.story,
      taken: () => this.taken,
      danger: (p) => bad(p) || this.pits.some((q) => dist(q, p) < q.r + 25),
      dying: (p) => this.day >= DOOM_DAY - 1 && bad(p, 70),
      pit: (p) => this.white.some((q) => dist(q, p) < q.r + 40) || this.pits.some((q) => dist(q, p) < q.r + 25),
      below: () => this.hazards.shadow,
      refuge: (p) => this.refuge(p),
      // Whoever has just gone through a door isn't here anymore, and where they stood in the room means nothing outside.
      fighter: (id) => {
        const m = this.society.mind(id);
        return m && this.society.zoneOf(m) !== this.zone.id ? null : this.awake.get(`c:${id}`)?.me ?? null;
      },
      door: (zone, to, near) => {
        if (zone !== this.zone.id) return null;
        const all = [...this.zone.portals].sort((p, q) => dist(p, near) - dist(q, near));
        const straight = all.find((p) => p.zone === (to ?? 'over'));
        // Further up or down, the way out starts with the stairs.
        return straight ?? (to ? null : (zone.startsWith('depths') ? ['up'] : ['down', 'in', 'up']).flatMap((id) => all.filter((p) => p.id === id))[0] ?? null);
      },
      edge: (zone) => (zone === this.zone.id && this.zone.abyss && !this.met ? { x: this.zone.abyss.x, y: this.zone.abyss.y + 600 } : null),
      threat: (id) => this.threatTo(id),
      reach: () => this.reach(),
      hunters: (id) => this.huntersOf(id),
      wounded: (id) => this.inTrouble(id),
      prey: () => [...[...this.packs].filter(([, q]) => q.brains.some((b) => b.alert && b.me.state !== 'dead')).map(([id]) => id), ...this.lions().flatMap((e) => e.antlion!.prey?.id ?? [])].flatMap((id) => {
        const f = this.world.get(id);
        const who = f && f.state !== 'dead' && this.personOf(f);
        return who ? [who] : [];
      }),
      stepIn: (id, other) => this.steppedIn(id, other),
      drop: (slots, at) => this.dropArms(slots, at),
      lead: (id, zone) => this.ledBy(id, zone),
      stock: (zone) => {
        if (zone === this.zone.id) return this.zone.loot;
        if (!this.stocks.has(zone)) this.stocks.set(zone, makeZone(this.save.seed, this.over, zone)?.loot ?? []);
        return this.stocks.get(zone)!;
      },
      summon: (id) => {
        if (this.over.study && this.story.beacon !== id) return;
        this.story.beacon = null;
        this.callShip(this.society.name(id));
      },
      quest: (id) => this.quest(id),
      quested: (id, kind) => this.quested(id, kind),
      flew: (id, aboard) => this.stolen(id, aboard),
      guards: (zone) => {
        const h = this.war.hold(zone);
        return h?.owner ? h.men + (h.chief ? 2 : 0) : 0;
      },
      thin: (zone, men) => { for (let i = 0; i < men; i++) if (this.war.hold(zone)?.men) this.war.lostFromBase(zone, false); },
      spill: (parts, at) => this.spill(parts, at),
      sick: (zone) => {
        const ill = (k: string) => k === 'zombie' || k === 'mummy';
        const up = zone === this.zone.id ? [...this.awake].filter(([, e]) => ill(e.spawn.kind) && e.me.state !== 'dead' && !e.me.hidden).map(([id, e]) => ({ id, x: e.me.x, y: e.me.y, kind: e.spawn.kind as string })) : [];
        const rest = zone === 'over' && this.day < VANISH_DAY ? this.over.spawns.filter((s) => ill(s.kind) && !this.killed.has(s.id) && !this.awake.has(s.id)) : [];
        return [...up, ...rest.map((s) => ({ id: s.id, x: s.x, y: s.y, kind: s.kind as string }))];
      },
      slain: (id) => { this.killed.add(id); },
      pocket: (item, near) => {
        const s = this.story.stuff.find((x) => x.item === item && (near ? x.x === near.x && x.y === near.y : x.zone === 'over'));
        if (s) this.forget(s);
        return !!s;
      },
      creature: (m) => this.creatureBy(m),
      needs: () => this.myNeeds(),
      hand: (by, want) => this.handed(by, want),
      passed: (by, to, want) => this.passed(by, to, want),
      shout: (id, text) => this.shout(id, text),
      tell: (text) => this.say(text),
      died: (id, at) => this.contestantDied(id, at),
      freed: (who, by) => this.released(who, by),
      approach: (id, step) => this.visitedBy(id, step),
      openGate: (id) => this.dropWall(`Somewhere far away, a wall of light flickers and falls. ${this.society.name(id)} got to the switch first.`),
      lost: (id) => {
        const m = this.society.mind(id);
        if (!m) return;
        const { name } = this.society.who(id);
        const saw = this.watching || (this.zone === this.over && dist(m, this.player) < 900);
        this.swallowed(id, { x: m.x, y: m.y });
        if (saw) this.say(`${name} ran into the fog and is gone`);
      },
    });
    this.society.settleNotes(this.save.seed);
    this.society.catchUp();
    this.eventT = 12;
  }

  /** What somebody carried stays on the ground, for anybody who wants it. */
  private dropArms(slots: Slot[], at: Vec & { zone: string }) {
    for (const [i, s] of slots.filter((x) => x.id !== 'fists' && (!isGun(x.id) || x.ammo > 0)).entries()) {
      const drop: Pickup = { weapon: { ...s }, x: at.x + 34 + i * 30, y: at.y + 18, zone: at.zone };
      if (at.zone === this.zone.id && !this.env.standable(drop.x, drop.y)) Object.assign(drop, { x: at.x, y: at.y });
      if (at.zone !== 'over' && at.zone !== this.zone.id) continue; // nobody would ever find it
      this.drops.push(drop);
      if (drop.zone === this.zone.id) this.addItem(s.id as LootId, drop.weapon, drop, null, drop);
    }
  }

  /** The contestant you tag along with goes through a door, and you go too. */
  private ledBy(id: string, zone: string | null): boolean {
    if (zone === this.zone.id || (!zone && this.zone === this.over)) return true;
    const m = this.society.mind(id);
    const f = this.awake.get(`c:${id}`)?.me;
    const p = this.player;
    if (!zone) {
      // Whatever you are doing in there, you don't stay behind.
      if (!m || this.moving || this.paused || this.lost || p.state === 'dead') return false;
      this.say(`You follow ${this.society.name(id)} back outside`);
      // Out of the door they are standing at. The spot itself can be too tight to put anybody down on.
      const door = [...this.over.portals].sort((q, r) => dist(q, m) - dist(r, m))[0];
      this.travel('over', door && dist(door, m) < 250 ? door.id : { x: m.x, y: m.y });
      return true;
    }
    if (!m || !f || this.moving || this.paused || this.lost || p.state !== 'idle' || this.hunters > 0 || beyond(f, p, this.reach()) > 60) return false;
    const door = this.zone.portals.find((q) => q.zone === zone) ?? this.over.portals.find((q) => q.zone === zone);
    if (!door) return false;
    this.say(`You follow ${f.name} inside`);
    this.travel(zone, door.at);
    return true;
  }

  private dropWall(text: string) {
    this.story.gate = true;
    this.env.walled = this.overEnv.walled = false;
    this.society.nav.reset();
    this.noise('gate');
    this.flavour(text);
  }

  /** Whether somebody is losing against creatures. Until then nobody comes running. */
  private inTrouble(id = this.save.playerId) {
    const you = id === this.save.playerId;
    const f = you ? this.player : this.awake.get(`c:${id}`)?.me;
    if (!f || !this.huntersOf(id).length) {
      if (you) this.rallied = false;
      return false;
    }
    const hits = (this.struck.get(id) ?? []).filter((t) => this.world.time - t <= 10);
    this.struck.set(id, hits);
    const now = hits.length >= 3 || f.hp < f.maxHp * 0.25;
    if (you) this.rallied ||= now;
    return now;
  }

  /** The creatures that are after this person and nobody else. */
  private huntersOf(id: string): Fighter[] {
    const you = id === this.save.playerId;
    const me = you ? this.player : this.awake.get(`c:${id}`)?.me;
    if (!me) return [];
    return [...((you ? this.squad : this.packs.get(me.id))?.brains ?? []).filter((b) => b.alert && b.me.state !== 'dead' && dist(b.me, me) < 450).map((b) => b.me),
      ...this.lions().filter((e) => e.antlion!.prey === me).map((e) => e.me)];
  }

  /** The closest enemy that is after them, or after you while they stand with you. */
  private threatTo(id: string): Fighter | null {
    const you = id === this.save.playerId;
    const me = you ? this.player : this.awake.get(`c:${id}`)?.me;
    const m = this.society.mind(id);
    if (!me || (!m && !you)) return null;
    const packs = [this.packs.get(me.id)];
    const relation = m?.bonds[this.save.playerId]?.relation;
    // Friends join your fight once you are in trouble. Before that they only deal with what comes right up to them.
    const pal = !!m?.withPlayer || relation === 'friendly';
    const ours = you || (pal && (this.inTrouble() || this.rallied) && dist(me, this.player) < 450);
    if (ours && !you) packs.push(this.squad);
    const beside = m?.withPlayer && !ours ? this.squad.brains.filter((b) => dist(b.me, me) < 110) : [];
    // What you have left behind is no longer their problem either.
    const near = (q: Squad | undefined) => (q?.brains ?? []).filter((b) => you || q !== this.squad || dist(b.me, this.player) < 450);
    return [...[...packs.flatMap(near), ...beside].filter((b) => b.alert && b.me.state !== 'dead' && dist(b.me, me) < 450).map((b) => b.me),
      // Ant lions spit at whoever is closest, and everybody in their sight can be next.
      ...this.lions().filter((e) => (dist(e.me, me) < 460 || (ours && e.antlion!.prey === this.player && dist(e.me, me) < 500)) && this.world.sees(me, e.me)).map((e) => e.me)]
      .sort((a, b) => dist(a, me) - dist(b, me))[0] ?? null;
  }

  /** Every ant lion that has come out of the ground. */
  private lions() { return [...this.awake.values()].filter((e) => e.antlion && !e.me.hidden && e.me.state !== 'dead'); }

  /** A creature this contestant can see, awake or not. */
  private creatureBy(m: Mind): string | null {
    const me = this.awake.get(`c:${m.id}`)?.me;
    if (me) {
      const e = [...this.awake.values()].find((x) => x.spawn.kind !== 'contestant' && x.spawn.kind !== 'mastermind' && !x.me.hidden && x.me.state !== 'dead' && dist(x.me, me) < 380 && this.world.sees(me, x.me));
      return e ? KINDS[e.spawn.kind].name : null;
    }
    if (m.inside || this.day >= VANISH_DAY) return null;
    const s = this.over.spawns.find((x) => x.kind !== 'antlion' && dist(x, m) < 380 && !this.killed.has(x.id) && this.overEnv.cast(m, x) >= 1);
    return s ? KINDS[s.kind].name : null;
  }

  private shout(id: string, text: string) {
    const key = `c:${id}`;
    if (!this.awake.has(key)) return;
    this.noise('talk', this.awake.get(key)!.me, this.voice(id));
    this.bubbles.get(key)?.text.destroy();
    this.bubbles.set(key, {
      t: 2.5 + text.length * 0.045,
      text: this.add.text(0, 0, text, { fontSize: '14px', color: '#fff8e8', backgroundColor: '#120e0ccc', padding: { x: 8, y: 4 }, align: 'center', wordWrap: { width: 230 }, resolution: 2 }).setOrigin(0.5, 1).setDepth(26),
    });
  }

  /** Puts the dead where they fell. */
  private layBodies() {
    this.remains.forEach((r) => r.parts.forEach((x) => x.destroy()));
    this.remains = this.society.state.bodies.filter((b) => b.zone === this.zone.id).map((body) => ({ body, parts: body.bones ? this.bones(body) : [
      this.add.ellipse(body.x, body.y + 10, 74, 40, 0x6b1512, 0.75).setDepth(1.5),
      fitImage(this.add.image(body.x, body.y, body.id), 52).setDepth(4).setRotation(1.5).setTint(0x9a8f8f),
      this.add.text(body.x, body.y + 30, this.society.name(body.id), { fontSize: '12px', color: '#b9a9a0', stroke: '#000', strokeThickness: 3, resolution: 2 }).setOrigin(0.5, 0).setDepth(4),
    ] }));
  }

  /** A skull on top of what they were wearing. */
  private bones(body: Body): Phaser.GameObjects.GameObject[] {
    const clothes = fitImage(this.add.image(body.x, body.y + 2, body.id), 60).setDepth(4).setTint(0xb8b2ac);
    const { width, height } = clothes;
    clothes.setCrop(0, height * 0.52, width, height * 0.48).setAngle(8);
    const skull = this.add.graphics().setDepth(4.1);
    drawSkull(skull, body.x, body.y - 9);
    return [clothes, skull, this.add.text(body.x, body.y + 34, this.society.name(body.id), { fontSize: '12px', color: '#b9a9a0', stroke: '#000', strokeThickness: 3, resolution: 2 }).setOrigin(0.5, 0).setDepth(4)];
  }

  private nearestPerson(): Mind | null {
    const near = [...this.awake].filter(([k, e]) => k.startsWith('c:') && e.me.state !== 'dead' && dist(e.me, this.player) < (this.society.run(this.society.mind(k.slice(2))!).foe === this.save.playerId ? SHOUT_RANGE : TALK_RANGE))
      .sort((a, b) => dist(a[1].me, this.player) - dist(b[1].me, this.player))[0];
    return (near && this.society.mind(near[0].slice(2))) ?? null;
  }

  private approachPerson() {
    const m = this.nearestPerson();
    if (!m) return;
    const { at, other } = this.society.mood(m);
    if (at === 'mad') return this.unreachable(m);
    if (at === 'busy') return this.society.brush(m); // no time for a talk, and the fight goes on
    if (at === 'you_attacked' || at === 'attacking_you') {
      if (this.player.state === 'dead') return;
      if (this.society.run(m).deaf === this.save.playerId) return this.society.say(m, 'threat'); // you had your chance
      const b = this.society.run(m).before?.bond ?? m.bonds[this.save.playerId];
      return this.converse(m, this.society.scene(m, at, b), '', at);
    }
    if (this.player.state !== 'idle') return;
    if (at === 'start') {
      // The built-in talk follows how they feel about you right now, not how they felt this morning.
      const rng = new Rng(this.save.seed, `talk:${this.day}:${m.id}`);
      const over = this.society.crow.settled(m.id, this.day); // what they wanted to talk about this morning has been decided since
      const { haunt } = m;
      if (haunt) this.society.unhaunt(m); // once you have talked, they go on with their day
      const usual = haunt && (m.planned !== this.day || !Object.keys(m.talk).length) ? hauntTalk(haunt, m, (id) => this.society.name(id)) : m.planned === this.day && !over ? m.talk : smallTalk(m, this.save.playerId, this.day, (l) => rng.pick(l));
      // Something this big comes first. After that it is an ordinary talk, unless they have nothing left to say today.
      const news = this.society.news(m) || (over === 'saved' && m.relief && !m.spent.includes('relief') ? m.relief : '');
      if (news && news === m.relief) m.spent.push('relief');
      const spent = usual.start.options.length > 0 && usual.start.options.every((o) => m.spent.includes(o.say));
      return this.converse(m, usual, news ? [news, ...(spent ? [] : [usual.start.says])].join('\n\n') : '');
    }
    if ((at === 'after_fight' || at === 'scared_off') && m.after?.tried) return this.society.snub(m); // you asked, and they said no
    this.converse(m, this.society.scene(m, at, other ? m.bonds[other] : undefined), '', at, other);
  }

  /** Talking to somebody who has lost their mind. */
  private unreachable(m: Mind) {
    if (this.player.state === 'dead') return;
    const text = m.mad === 'rampage' ? 'You can\'t seem to communicate with them. They seem hell-bent on killing everything they see.'
      : m.mad === 'run' ? 'They pay you no heed. Their eyes look crazed.' : 'They look right through you, as if you had already left.';
    this.talk([{ who: null, text }], () => {
      this.scripted = false;
      this.resume();
    });
  }

  /** Somebody walks up to you. They wait until you have a moment. */
  private visitedBy(id: string, step: Step) {
    const m = this.society.mind(id);
    if (!m || this.lost || this.paused || this.moving || this.foes > 0 || this.player.state !== 'idle' || !this.awake.has(`c:${id}`)) return false;
    const about = step.about === 'murder' ? this.society.topicOf(m) : null;
    if (about) this.society.learn(about.id);
    this.converse(m, step.talk ?? opener(m, step.about, this.day, { has: this.story.hasKey, known: this.story.hasKey && m.holder === this.save.playerId }, about), step.talk ? '' : step.line, 'start', null, step.about ?? 'pester');
    return true;
  }

  /** How you are doing, for whoever leads you. Heat and cold get to you faster than to them, so they notice it earlier. */
  private myNeeds() {
    const { player: p, vitals: v, bag } = this;
    if (p.state === 'dead' || this.watching || this.lost) return null;
    const own: Want[] = [
      ...(FOOD_IDS.some((f) => bag.foods[f]) ? ['food' as const] : []), ...(bag.sodas || bag.canteen ? ['water' as const, 'cool' as const] : []),
      ...(bag.torch?.lit && !bag.torch.held ? ['warmth' as const] : []), ...(this.medkits ? ['medkit' as const] : []), ...(this.cures ? ['cure' as const] : []),
    ];
    return { food: v.food, water: v.thirst, temp: clamp(v.temp * 1.5, -100, 100), mind: v.mind, hp: (p.hp / p.maxHp) * 100, infected: p.infected, own };
  }

  /** Your leader looks after you. */
  private handed(by: string, want: Want) {
    const name = this.society.name(by);
    if (want === 'mind') {
      this.vitals.mind = Math.min(100, this.vitals.mind + 14);
      return this.say(`${name} calms you down`);
    }
    if (want === 'food') this.bag.foods.bread++;
    else if (want === 'water' || want === 'cool') this.bag.sodas++;
    else if (want === 'medkit') this.medkits++;
    else if (want === 'cure') this.cures++;
    this.noise('pickup');
    this.say(`${name} gave you ${{ food: 'some bread', water: 'a soda', cool: 'a soda', medkit: 'a medkit', cure: 'a cure', warmth: '' }[want]}`);
  }

  /** Somebody in your group got help from one of the others. You see it change hands. */
  private passed(by: string, to: string, want: Want) {
    if (want === 'mind' || want === 'warmth') return;
    const [giver, name] = [this.society.name(by), this.society.name(to)];
    const thing = { food: 'some food', water: 'something to drink', cool: 'something to drink', medkit: 'a medkit', cure: 'a cure' }[want];
    const now = { food: '', water: '', cool: ' and is cooling down', medkit: ' and is patched up', cure: ' and isn\'t infected anymore' }[want];
    this.say(by === to ? `${name} took ${thing}${now}` : `${giver} gave ${name} ${thing}.${now ? ` ${name}${now.replace(' and', '')}` : ''}`, 5);
    this.gifts.push({ by, to, want, t: by === to ? 1 : 0 });
  }

  /** What is being handed over right now. */
  private drawGifts(g: Phaser.GameObjects.Graphics, dt: number) {
    this.gifts = this.gifts.filter((x) => {
      const [a, b] = [x.by, x.to].map((id) => this.awake.get(`c:${id}`)?.me);
      if (!a || !b) return false;
      x.t += dt / 0.9;
      if (x.t < 1) {
        drawItem(g, ({ food: 'bread', water: 'soda', cool: 'soda', medkit: 'medkit', cure: 'cure' } as const)[x.want as 'cure'], a.x + (b.x - a.x) * x.t, a.y + (b.y - a.y) * x.t - 26 - Math.sin(x.t * Math.PI) * 30);
        return true;
      }
      this.noise(x.want === 'cure' || x.want === 'medkit' ? 'cure' : 'eat', b);
      this.float(b.x, b.y - 20, { cure: 'CURED', medkit: 'PATCHED UP', food: 'FED', water: 'DRANK', cool: 'COOLED DOWN', warmth: '', mind: '' }[x.want], '#8fe388');
      if (x.by !== x.to) this.shout(x.to, x.want === 'cure' ? 'You saved my life. I mean it.' : 'Thank you.');
      return false;
    });
  }

  /** Something you have that would help, and how much it does. */
  private remedy(want: Want, m: Mind): { what: string; yes: string; use: () => number } | null {
    const { bag } = this;
    if (want === 'food') {
      const have = FOOD_IDS.filter((f) => bag.foods[f]).sort((a, b) => FOODS[a] - FOODS[b]);
      const f = have.find((x) => m.food + FOODS[x] >= 35) ?? have[have.length - 1];
      return f ? { what: `some ${f === 'apple' ? 'fruit' : f}`, yes: `Give them the ${f}`, use: () => { bag.foods[f]--; return FOODS[f]; } } : null;
    }
    if (want === 'water' || want === 'cool') {
      if (bag.canteen) return { what: 'water in your canteen', yes: 'Let them drink', use: () => { bag.canteen!--; return SIP; } };
      return bag.sodas ? { what: 'a soda', yes: 'Give them the soda', use: () => { bag.sodas--; return SODA; } } : null;
    }
    if (want === 'medkit') return this.medkits ? { what: 'a medkit', yes: 'Patch them up', use: () => { this.medkits--; return MEDKIT; } } : null;
    if (want === 'cure') return this.cures ? { what: 'a cure', yes: 'Give them the cure', use: () => { this.cures--; return 0; } } : null;
    if (want === 'warmth') return bag.torch?.lit ? { what: 'a torch', yes: 'Warm them up', use: () => { bag.torch!.lit = Math.max(0, bag.torch!.lit - 40); return 70; } } : null;
    return null; // nothing you can hand over helps against that. They need somewhere safe
  }

  /** You lead them, so whoever is in a bad way looks at you. If you have nothing for them, it goes around the group. */
  private care() {
    const { society, player: p } = this;
    this.careT -= TICK;
    if (this.careT > 0 || this.watching || this.lost || this.moving || this.scripted || this.foes > 0 || this.hunters > 0 || p.state !== 'idle' || p.hidden) return;
    this.careT = 1.5;
    const led = !!society.leader();
    // Somebody who leads you asks around for you. If you lead, they come to you on their own.
    const you = led ? null : this.myNeeds();
    if (you) for (const want of lacks(you)) if (!you.own.includes(want) && society.share(this.save.playerId, want) !== 'none') return;
    const now = this.day * 1440 + this.minutes;
    for (const m of society.band()) {
      const f = this.awake.get(`c:${m.id}`)?.me;
      const r = society.run(m);
      if (!f || f.state !== 'idle' || dist(f, p) > 400 || r.foe || r.flee > 0 || r.chat || r.need) continue;
      const name = society.name(m.id);
      const dire = lacks(m, true);
      for (const want of lacks(m)) {
        const key = `${m.id}:${want}`;
        if (now - (this.asked.get(key) ?? -Infinity) < 160) continue;
        this.asked.set(key, now);
        const has = this.remedy(want, m);
        if (led && (!has || want === 'mind' || !society.unmet(m, want))) { // that is up to whoever leads
          this.asked.delete(key);
          continue;
        }
        if (!has) {
          const got = society.share(m.id, want);
          if (got === 'wait') this.asked.delete(key); // somebody else is next
          if (got !== 'none') return;
          if (want === 'medkit') continue; // that heals on its own, given some peace
          this.say(`${name} is ${STATE_TEXT[want]}${dire.includes(want) ? ' and won\'t last long' : ''}. ${want === 'cool' ? 'Get them to water, or out of the desert' : want === 'warmth' ? 'Get them to a fire, or out of the cold' : want === 'mind' ? 'Bring them somewhere safe: a home, a bar or the oasis' : 'You have nothing that helps, and neither does anybody who would share it'}`, 4);
          return;
        }
        return this.answer(m.id, `${name} isn't looking so good. They need ${WANT_TEXT[want]}. You have ${has.what}. Will you offer it to them?`, [
          [has.yes, () => {
            society.helped(m, this.save.playerId, want, has.use());
            this.noise(want === 'cure' || want === 'medkit' ? 'cure' : 'eat');
            this.resume();
            this.shout(m.id, want === 'cure' ? 'You saved my life. I mean it.' : want === 'mind' ? 'Thank you. I needed that.' : 'Thank you.');
          }],
          ['Not now', () => {
            society.letDown(m, this.save.playerId, want);
            this.resume();
            this.shout(m.id, dire.includes(want) ? 'You\'re just going to watch, then?' : '...Right. Fine.');
          }],
        ]);
      }
    }
  }

  /** Somebody comes between you and whoever you are attacking. */
  private steppedIn(id: string, other: string) {
    const m = this.society.mind(id);
    if (!m || this.paused || this.moving || this.player.state === 'dead' || !this.awake.has(`c:${id}`)) return false;
    this.converse(m, this.society.scene(m, 'stepping_in'), '', 'stepping_in', other);
    return true;
  }

  private lower(...who: (Fighter | undefined)[]) {
    for (const f of who) if (f) this.lowered.add(f.id);
  }

  /** A conversation with choices, like in an RPG. */
  private converse(m: Mind, talk: Talk, greeting = '', entry = 'start', other: string | null = null, visit: Step['about'] = null) {
    const { society } = this;
    const who = society.who(m.id);
    const foe = other && society.name(other);
    const words = { ...m }; // what shook them is about to be forgotten
    const say = (text: string) => fill(text, foe, words);
    const me = this.save.playerId;
    this.paused = this.scripted = true;
    this.controls.release();
    const heated = entry === 'you_attacked' || entry === 'attacking_you';
    const sore = entry === 'after_fight' || entry === 'scared_off';
    let ignored = entry === 'stepping_in'; // until you give in
    const calm = !heated && entry !== 'attacking' && entry !== 'attacked';
    if (calm) this.lower(this.player, this.awake.get(`c:${m.id}`)?.me);
    const close = () => {
      this.lowered.clear();
      this.scripted = false;
      this.resume();
      if (ignored && other) society.defied(m, other);
    };
    const called = visit; // they came to you, so there is something they want
    let owed = !!called;
    const walk = () => {
      close();
      if (owed) society.shrugged(m, visit);
    };
    const fighting = () => heated && society.run(m).foe === me;
    const leave = () => (fighting() ? '(Keep fighting)' : owed ? '(Walk away)' : '(Leave)');
    const page = (says: string, final: [string, () => void][]) => {
      // Long speeches come a page at a time, and the answers wait for the last one.
      const [now, ...rest] = pagesOf(says);
      this.noise('talk', null, this.voice(m.id));
      const answers: typeof final = rest.length ? [['Continue', () => page(rest.join('\n\n'), final)], [leave(), walk]] : final;
      this.talkNext = answers[answers.length - 1][1];
      this.hud.overlay.replaceChildren(h('div', { class: 'talk choices' }, 
        dialogue(who, h('p', { class: 'says' }, now), h('div', { class: 'answers' }, ...answers.map(([text, go]) => button(text, go))))));
      this.hud.overlay.querySelector('button')?.focus();
    };
    // What Claude wrote for them is worth remembering, so that they don't tell you the same thing twice.
    const written = talk === m.talk ? m.planned === this.day : m.plan.some((s) => s.talk === talk);
    const last = (says: string) => page(says, [[fighting() ? 'Keep fighting' : 'Leave', close]]);
    const tag = (how: 'follows' | 'leads') => {
      const { line, news, voices } = society.tag(m.id, how);
      if (news) this.say(news);
      if (!voices.length) return last(line);
      // The leaders have their say, one after another.
      const hear = (i: number) => {
        const v = voices[i];
        const on: [string, () => void] = i < voices.length - 1 ? ['Continue', () => hear(i + 1)] : ['Leave', close];
        this.noise('talk', null, this.voice(v.id));
        this.talkNext = on[1];
        this.hud.overlay.replaceChildren(h('div', { class: 'talk choices' }, dialogue(society.who(v.id), h('p', { class: 'says' }, v.line), h('div', { class: 'answers' }, button(...on)))));
        this.hud.overlay.querySelector('button')?.focus();
      };
      page(line, [['Continue', () => hear(0)]]);
    };
    const open = (name: string) => {
      const node = talk[name];
      if (written && node.says.length > 40) society.hear(m.id, `"${say(node.says)}"`);
      society.overheard([], [{ who: m.id, text: say(node.says) }]);
      // What you bring up yourself can only be brought up once a day.
      const topics = name === 'start' && !visit;
      if (!node.options.length) owed = false; // they have said what they came to say
      const dry = topics && node.options.length > 0 && node.options.every((o) => m.spent.includes(o.say));
      const answers = node.options.map((o, i): [string, () => void] | null => {
        if (topics && m.spent.includes(o.say)) return null;
        const food = FOOD_IDS.find((f) => this.bag.foods[f]);
        if (o.act === 'give_food' && !food) return null;
        if (o.act === 'give_key' && !this.story.hasKey) return null;
        const sort = o.act === 'calm' ? '[Persuade] ' : o.act === 'scare' && entry === 'attacking_you' ? '[Intimidate] ' : '';
        return [sort + say(o.say), () => {
          const caught = society.answer(m, name, i, talk);
          society.overheard([m.id], [{ who: me, text: say(o.say) }]); // you may have told them that somebody is dead
          if (written && node.says.length > 40) society.replied(m.id, say(o.say));
          owed = !!called && !!o.to && !!talk[o.to]?.options.some((x) => x.to);
          if (topics) m.spent.push(o.say);
          if (caught) {
            this.say(`${who.name} doesn't believe you`);
            return o.found ? open(o.found) : last('That\'s a lie, and we both know it.');
          }
          let to = o.to;
          if (o.act === 'give_food') {
            this.bag.foods[food!]--;
            m.foods++;
          } else if (o.act === 'give_key') {
            this.story.hasKey = false;
            society.state.key = m.id;
            m.holder = null;
            this.say(`You gave ${who.name} the key to the tower`);
            society.record('key', `${society.name(me)} gave ${who.name} the key to the tower.`, [me, m.id]);
          } else if (o.act === 'ally') {
            const news = society.join(m);
            if (news) this.say(news);
          } else if (o.act === 'search') {
            const caught = this.player.slots.some((s) => m.cases.some((c) => c.weapon === s.id));
            if (caught) {
              const b = m.bonds[me];
              if (b) b.guilt = Math.min(100, b.guilt + 30);
              to = o.found ?? o.to;
            }
          } else if (other && (o.act === 'stand_down' || o.act === 'side')) {
            const asked = o.act === 'side';
            const yes = asked ? society.side(m, other) : society.standDown(m, other);
            if (yes) this.say(asked ? `${who.name} is glad to have you on their side` : `${who.name} leaves ${foe} alone`);
            to = yes ? o.to : o.found;
            if (!to) return last(asked ? (yes ? 'Then let\'s go!' : 'I don\'t want your help.') : yes ? 'Fine. I\'m done here.' : 'No. Stay out of this.');
          } else if (heated && (o.act === 'calm' || o.act === 'stand_down' || o.act === 'scare')) {
            const yes = o.act === 'scare' ? society.scare(m) : society.calm(m, o.needs);
            // You started it, so a threat is only talk.
            if (yes === null) return o.found ? open(o.found) : close();
            this.say(!yes ? `${who.name} isn't having it` : `${who.name} ${yes === 'runs' ? 'runs from you' : yes === 'yields' ? 'backs down' : 'stops fighting you'}`);
            to = yes ? o.to : o.found;
            if (!to) return last(yes ? 'Fine. We\'re done here.' : 'No.');
          } else if (o.act === 'make_up') {
            const yes = society.makeUp(m);
            this.say(yes ? `${who.name} forgives you` : `${who.name} won't forgive you today`);
            to = yes ? o.to : o.found;
            if (!to) return last(yes ? 'Alright. It\'s behind us.' : m.lines.away);
          } else if (o.act === 'back_down' && ignored && other) {
            ignored = false;
            society.backDown(m, other);
            this.say(`You let ${foe} go`);
          } else if (o.act === 'wait') {
            society.holdOn(m);
          } else if (o.act === 'fly') {
            close();
            if (this.story.plane.state === 'ready' && this.zone === this.over && this.passengers().includes(m)) this.askSeat(m);
            return;
          } else if (o.act === 'fight') {
            ignored = false;
            society.provoke(m, me);
            return close();
          }
          if (to) open(to);
          else close();
        }];
      }).filter((x): x is [string, () => void] => !!x);
      if (name === entry && !other && !heated && !sore && !visit) {
        if (society.askable(m).length) answers.push(['[Interrogate] I want to ask you about a death.', () => pickCase()]);
        const flown = society.flown(null, m);
        if (flown.length) {
          const names = flown.map((id) => society.name(id)).join(' and ');
          answers.push([`${names} got out of here. In a plane. I know it for a fact.`, () => {
            society.spread(null, m);
            if (m.bonds[me]) nudge(m.bonds[me], { trust: 4 });
            last(`Out? As in, really out? ...So they're not dead. They're just not here. I don't know if that makes it better or worse.`);
          }]);
        }
        if (!this.story.hasKey && !society.state.tower) {
          answers.push(['Do you know who has the tower key?', () => {
            const { line, gives } = society.askKey(m);
            if (gives) {
              this.story.hasKey = true;
              this.society.did('tower', null, `got the key to the tower from ${who.name}`);
              this.say(`${who.name} gave you the key to the tower`);
              this.noise('key');
            }
            last(line);
          }]);
        }
        if (m.withPlayer) {
          answers.push(['Let\'s split up for now.', () => {
            society.part(m, null);
            last(m.lines.goodbye);
          }]);
        } else if (!society.band().includes(m)) {
          const way = society.way(me);
          answers.push([way === 'plane' ? 'I have a plane that runs. Come with me.' : way === 'depths' ? 'There is a way out, down in the depths. Come with me.' : 'Wanna tag along?', () => tag('follows')]);
          answers.push([society.band().length ? 'Can we tag along?' : 'Can I tag along?', () => tag('leads')]);
        }
        const group = society.band();
        const led = society.leader();
        const inside = group.includes(m);
        if (inside && !led && group.length > 1) {
          answers.push(['[Leave the group] Keep going without me.', () => {
            society.quit();
            last(m.lines.goodbye);
          }]);
        }
        const verb = m.withPlayer === 'follows' ? 'Kick out' : 'Leave the group';
        const breakUp = (harsh: boolean) => (inside && led ? society.quit(harsh) : society.breakOff(m, harsh));
        if (inside) {
          answers.push([m.withPlayer === 'follows' ? '[Kick out] It\'s better if we go separate ways.' : `[${verb}] Heads up, I'm going my own way now.`, () => {
            breakUp(false);
            last(m.lines.goodbye);
          }]);
        }
        if (inside) {
          answers.push([`[${verb}, hostile] I'm done with you.`, () => {
            breakUp(true);
            last(m.lines.dumped);
          }]);
        }
      }
      if (name === entry && !heated && !ignored) {
        answers.push(['[Attack] Draw your weapon.', () => {
          owed = false;
          society.attack(m);
          close();
        }]);
      }
      page(say(name === entry && greeting ? greeting : dry ? m.lines.done : node.says), [...answers, [leave(), walk]]);
    };
    // Asking about the dead. Who is asked decides what the answer is worth.
    const pickCase = () => {
      const cases = society.askable(m).slice(-6).reverse();
      page('About what?', [...cases.map((v): [string, () => void] => [`The death of ${society.name(v)}.`, () => ask(v, society.caught(m, v) ? 'You were there. What do you want me to say?' : `${society.name(v)}. What do you want to know?`)]), ['(Leave)', close]]);
    };
    const ask = (v: string, says: string) => {
      const name = society.name(v);
      const text = { body: 'I haven\'t seen the body. Where is it?', where: 'Where were you when it happened?', who: 'Who do you think did it?', weapon: `${name} was killed with a ${society.state.bodies.find((b) => b.id === v)?.weapon}. Does that mean anything to you?`, accused: society.caught(m, v) ? `I saw you kill ${name}. Why?` : 'I think it was you.' };
      page(says, [...society.questions(m, v).map((q): [string, () => void] => [text[q], () => {
        const r = society.question(m, v, q);
        if (q === 'body' && society.state.bodies.some((b) => b.id === v && b.marked)) this.say(`The body of ${name} is marked on your map`);
        const reply = r.shock ? `${r.shock}\n\n${r.says}` : r.says;
        if (!r.fight) return ask(v, reply);
        page(reply, [['(Defend yourself)', () => {
          society.provoke(m, me);
          close();
        }]]);
      }]), ['(Leave)', close]]);
    };
    if (!heated && !ignored && !sore) {
      const friend = m.bonds[me]?.relation === 'friendly';
      if (friend && !m.noticed.includes(`chat:${this.day}`)) this.vitals.mind = Math.min(100, this.vitals.mind + 6);
      society.chat(m);
    }
    if (entry === 'first_creature') m.shaken = null;
    open(entry);
  }

  // ---------- events ----------

  /** Now and then, somewhere that fits, you walk in on the others. */
  private maybeEvent() {
    this.eventT -= TICK;
    if (this.watching || this.lost) return;
    const p = this.player;
    if (this.eventT > EVENT_GAP - 8 || this.foes > 0 || p.state !== 'idle' || p.hidden) return;
    const inside = this.zone !== this.over;
    if (inside ? this.zone.id === 'void' || this.dreaming || this.boss || this.met : this.story.ship) return;
    if (this.society.state.minds.some((m) => this.society.run(m).foe === this.save.playerId)) return;
    const { x0, y0, x1, y1 } = this.view();
    const e = this.society.eventAt(p, (m) => !m.inside && m.x > x0 - 60 && m.x < x1 + 60 && m.y > y0 - 60 && m.y < y1 + 60);
    if (!e) return;
    // Craters, the hole and the dead land are outside, and places inside have coordinates of their own.
    const open = (q: Vec) => this.env.standable(q.x, q.y, 4) && this.env.depth(q.x, q.y) === 0
      && (inside || (!this.pits.some((c) => dist(c, q) < c.r + 40) && !this.white.some((c) => dist(c, q) < c.r + 80) && this.deadAt(q, 5) <= 0 && (this.over.hexes.at(q.x, q.y)?.biome ?? 'white') !== 'white')) && ![...this.awake.values()].some((x) => dist(x.me, q) < 45);
    const clear = (a: Vec, b: Vec) => this.env.clear(a, b);
    const stage = stageAt(p, e.cast.length, open, clear, this.aim) ?? (inside || e.cast.length > 8 ? squeeze(p, e.cast.length, open, clear) : null);
    if (!stage) {
      this.eventT = 3; // no room here
      return;
    }
    this.eventT = EVENT_GAP;
    this.society.state.events = this.society.state.events.filter((x) => x !== e);
    this.playEvent(e, stage);
  }

  /** It waits until you have a hand free. Without you, it happens somewhere else. */
  private maybeTrap() {
    const { crow } = this.society;
    if (this.watching || this.lost) {
      const cast = crow.cast(this.save.seed);
      const trap = crow.state.trap!;
      const by = cast && (cast.by !== this.save.playerId ? cast.by : cast.there.find((id) => this.society.mind(id)));
      return by ? crow.pulled(by, crow.pick(by, Math.random), cast.there, this.society.mind(trap.held[0].who) ?? this.over.start) : undefined;
    }
    const { id } = this.zone;
    if (this.player.state !== 'idle' || this.hunters || this.dreaming || this.boss || this.met || this.scripted || this.moving || id === 'void' || id === 'lair' || id.startsWith('depths')) return;
    if (this.society.state.minds.some((m) => this.society.run(m).foe === this.save.playerId)) return;
    this.playTrap();
  }

  /** Fades out, does something nobody should see, and fades back in. */
  private curtain(change: () => void, then: () => void) {
    this.moving = true;
    this.controls.release();
    const cam = this.cameras.main;
    cam.fadeOut(260);
    cam.once('camerafadeoutcomplete', () => {
      change();
      this.draw();
      cam.fadeIn(320);
      this.moving = false;
      then();
    });
  }

  /** Puts a contestant somewhere else, as if they had walked there. */
  private moveTo(m: Mind, at: { x: number; y: number; inside: string | null }) {
    const e = this.awake.get(`c:${m.id}`);
    if (e && this.society.zoneOf(m) === this.zone.id) this.society.sync(m, e.me);
    this.dismiss(`c:${m.id}`);
    this.society.moved(m);
    Object.assign(m, at);
  }

  private playEvent(e: GameEvent, { middle, spots }: { middle: Vec; spots: Vec[] }) {
    const { society } = this;
    const said: string[] = [];
    const spoken: { who: string | null; text: string }[] = [];
    const fights: Result[] = [];
    this.paused = this.scripted = true;
    this.mapOpen = false;
    this.talkNext = null;
    const finish = () => {
      this.talkNext = null;
      this.lowered.clear();
      this.hud.overlay.replaceChildren();
      society.recall(e, said);
      society.overheard(e.cast, [{ who: null, text: e.memory }, ...spoken]);
      // Everybody stays where they are, and goes on from here.
      society.dismissed(e.cast);
      this.scripted = false;
      this.resume();
      for (const f of fights) {
        if (f.do === 'ambush') this.ambush(f.who, fights.filter((x) => x.do === 'ambush').length);
        else society.clash(f.who, f.to!);
      }
    };
    const show = (who: Character | null, text: string, answers: [string, () => void][]) => {
      this.talkNext = answers.length === 1 ? answers[0][1] : null; // Escape never chooses for you
      this.hud.overlay.replaceChildren(h('div', { class: 'talk choices' }, 
        dialogue(who, h('p', { class: 'says' }, text), h('div', { class: 'answers' }, ...answers.map(([t, go]) => button(t, go))))));
      this.hud.overlay.querySelector('button')?.focus();
    };
    const open = (n: EventNode) => {
      // Weapons only come up when somebody is about to use them.
      const rough = n.then.filter((t) => t.do === 'fight' || t.do === 'hurt' || t.do === 'kill').flatMap((t) => [t.who, t.to]);
      const drawn = new Set(n.drawn ?? rough);
      this.lowered.clear();
      if (!drawn.has(this.save.playerId)) this.lower(this.player);
      for (const id of e.cast) if (!drawn.has(id)) this.lower(this.awake.get(`c:${id}`)?.me);
      const options = n.options.map((o): [string, () => void] => [o.say, () => {
        said.push(o.say);
        const next = o.to ? e.scene[o.to] : null;
        if (next) open(next);
        else finish();
      }]);
      const pages = n.lines.flatMap((l) => pagesOf(l.says).map((text) => ({ who: l.who, text })));
      spoken.push(...n.lines.map((l) => ({ who: l.who, text: l.says })));
      const line = (i: number) => {
        const { who, text } = pages[i];
        const last = i === pages.length - 1;
        this.noise(who ? 'talk' : 'page', null, who ? this.voice(who) : 1);
        const after = () => {
          n.then.forEach((t) => this.happen(t, fights));
          finish();
        };
        show(who ? society.who(who) : null, text, !last ? [['Continue', () => line(i + 1)]] : options.length ? options : [['Continue', after]]);
      };
      if (options.length) n.then.forEach((t) => this.happen(t, fights));
      if (pages.length) line(0);
      else if (options.length) show(null, '\u2026', options);
      else {
        n.then.forEach((t) => this.happen(t, fights));
        finish();
      }
    };
    this.curtain(() => {
      e.cast.forEach((id, i) => {
        const m = society.mind(id)!;
        this.moveTo(m, this.zone === this.over ? { ...spots[i], inside: null } : { x: m.x, y: m.y, inside: this.zone.id });
        this.wakePerson({ id: `c:${id}`, ...spots[i], kind: 'contestant' });
        this.awake.get(`c:${id}`)!.me.facing = angleTo(spots[i], e.cast.length > 1 ? middle : this.player);
      });
      this.player.facing = this.aim = angleTo(this.player, middle);
      this.cam = { x: (this.player.x + middle.x) / 2, y: (this.player.y + middle.y) / 2 + 90 };
    }, () => open(e.scene.start));
  }

  /** Creatures come for somebody, and they mean it. */
  private ambush(id: string, victims = 1) {
    const victim = this.awake.get(`c:${id}`);
    if (!victim) return;
    const kind = ({ tundra: 'direwolf', desert: 'mummy', oldtown: 'mutant', newtown: 'zombie', downtown: 'zombie', grass: 'wolf', forest: 'wolf', ocean: 'octopus' } as Record<string, Spawn['kind']>)[this.biome() ?? ''] ?? 'mutant';
    const count = Math.ceil(((kind === 'octopus' || kind === 'direwolf' ? 1 : 2) + (this.day >= 4 ? 1 : 0) + (this.day >= 6 ? 1 : 0)) / victims);
    victim.me.tough = 0.7; // this time they need somebody
    for (let i = 0; i < count; i++) {
      for (let t = 0; t < 24; t++) {
        const a = Math.random() * Math.PI * 2;
        const r = 210 + Math.random() * 90;
        const at = { x: victim.me.x + Math.cos(a) * r, y: victim.me.y + Math.sin(a) * r };
        if (!this.env.standable(at.x, at.y) || dist(at, this.player) < 110 || !this.world.sees(victim.me, at)) continue;
        const e = wake(this.world, { id: `debug:ambush${this.spawned++}`, ...at, kind });
        this.enlist(e);
        this.grudges.set(e.me.id, { prey: victim.me.id, by: new Map([[victim.me.id, 45]]) });
        if (!e.brain) break;
        e.brain.alert = true;
        this.squad.brains = this.squad.brains.filter((b) => b !== e.brain);
        if (!this.packs.has(victim.me.id)) this.packs.set(victim.me.id, new Squad());
        this.packs.get(victim.me.id)!.brains.push(e.brain);
        break;
      }
    }
    this.say(`${victim.me.name} is under attack!`);
  }

  /** What a scene does to the people in it. Fights wait until it is over. */
  private happen(t: Result, fights: Result[]) {
    const { society } = this;
    const m = society.mind(t.who);
    if (!m) return; // already dead
    const b = t.to ? m.bonds[t.to] : undefined;
    const f = this.awake.get(`c:${t.who}`)?.me;
    if (t.do === 'bond' && b) nudge(b, t.effect);
    else if (t.do === 'ally' && t.to === this.save.playerId) {
      const news = society.join(m);
      if (news) this.say(news);
    } else if (t.do === 'ally' && t.to) {
      society.pair(m, t.to);
    } else if ((t.do === 'fight' && b) || t.do === 'ambush') fights.push(t);
    else if (t.do === 'hurt' && f) {
      f.hp = m.hp = Math.max(8, f.hp - 35);
      this.float(f.x, f.y, '-35', '#ffffff');
      if (b) nudge(b, { trust: -30, aggression: 25, attachment: -10 });
    } else if (t.do === 'kill' && f) this.contestantDied(t.who, { x: f.x, y: f.y }, (t.to && this.awake.get(`c:${t.to}`)?.me) || null);
  }

  /** Everybody wakes up and meets. It plays in a scene of its own, on top of this one, and the first day comes after it. */
  private openingScene() {
    const { save, society } = this;
    const player = this.watching ? null : save.playerId;
    const hud = this.hud.clock.parentElement!;
    this.paused = this.scripted = true;
    this.talkNext = null;
    this.hud.overlay.replaceChildren();
    hud.classList.add('dream');
    const data: Opening = {
      save, camp: save.intro ?? plainOpening(save.config, player), stage: this.hud.overlay,
      sound: (who) => this.noise(who ? 'talk' : 'page', null, who ? this.voice(who) : 1),
      done: (camp, said, results) => {
        this.scene.stop('opening');
        this.scene.wake();
        hud.classList.remove('dream');
        this.hud.overlay.replaceChildren();
        society.introduced(camp.memory, said, results);
        save.seenIntro = true;
        delete save.intro;
        this.checkpoint();
        this.cameras.main.fadeIn(400);
        if (society.state.ask) return this.openLetter(true);
        this.scripted = false;
        this.resume();
      },
    };
    this.scene.launch('opening', data);
    this.scene.sleep();
  }

  /** The morning prompt for Claude. */
  private openLetter(skipSetup = false) {
    this.paused = this.scripted = true;
    this.mapOpen = false;
    this.controls.release();
    const close = () => {
      this.scripted = false;
      this.talkNext = null;
      const { dayStart } = this.save;
      if (dayStart?.society) dayStart.society.ask = this.society.state.ask;
      void this.store();
      this.resume();
    };
    const opening = this.save.seenIntro ? null : { found: (intro: Camp) => { this.save.intro = intro; }, play: () => this.openingScene() };
    this.talkNext = opening ? null : close; // Escape would skip the opening for good
    this.hud.overlay.replaceChildren(letterView({
      opening, skipSetup,
      keep: (people) => {
        const full = !this.watching;
        void list('characters').then(async (pool) => { for (const c of remember(people, this.save.config.contestants, pool, full)) await put('characters', c); })
          .catch(() => this.flavour('The characters couldn\'t be updated, so another game will have to ask Claude for them again.'));
      },
      state: this.society.state, config: this.save.config, player: this.watching ? null : this.save.playerId, day: this.day, close, places: placesOf(this.over, this.story.gate),
      used: (change) => {
        this.society.replanned();
        this.society.settleNotes(this.save.seed);
        // Dying brings you back to this morning, and the plans should still be there.
        const { dayStart } = this.save;
        if (dayStart?.society && dayStart.day === this.day) change(dayStart.society);
        void this.store();
      },
    }));
    this.hud.overlay.querySelector('button')?.focus();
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
    // Dashes follow your movement keys, or the way you're aiming when you stand still.
    if (this.rollPressed) i.roll = i.mx || i.my ? Math.atan2(i.my, i.mx) : i.aim;
    // A torch takes one hand, so it goes away when a weapon needs both.
    if (this.bag.torch?.held && TWO_HANDED.includes(weaponOf(this.player))) {
      if (i.attack || i.hold || i.block) {
        this.bag.torch.held = false;
        this.say(`You put the torch away to use the ${weaponOf(this.player)}`);
      }
    }
    this.pressed = null;
    this.rollPressed = false;
    return i;
  }

  /** Half the size of the screen, in the world. Nobody who travels together gets further apart than this. */
  private reach(): Vec {
    const { zoom } = this.cameras.main;
    return { x: Math.min(950, this.scale.width / zoom / 2), y: this.scale.height / zoom / 2 };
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
    if (!this.paused) {
      this.society.think();
      for (const [key, b] of this.bubbles) {
        b.t -= dt;
        if (b.t > 0) continue;
        b.text.destroy();
        this.bubbles.delete(key);
      }
    }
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
      this.booms.forEach((b) => { b.t += dt; });
      this.booms = this.booms.filter((b) => b.t < 0.4);
      const k = 1 - Math.exp(-9 * dt);
      this.cam.x += (this.player.x - this.cam.x) * k;
      this.cam.y += (this.player.y - this.cam.y) * k;
    }
    this.music.play(this.biome(), this.place());
    this.music.update(dt, this.paused && !this.dreaming);
    if (!this.paused && !this.moving) this.footsteps(dt);
    this.draw();
    this.updateHud();
  }

  /** A sound at a place in this zone, or right where you are. */
  private noise(id: SoundId, at: Vec | null = null, pitch = 1) {
    this.sfx.play(id, at ? dist(at, this.player) : 0, pitch);
  }

  private footsteps(dt: number) {
    const { walked, player: p } = this;
    const moved = dist(walked, p);
    Object.assign(walked, { x: p.x, y: p.y });
    if (this.watching || p.state === 'dead') return;
    if (moved < 60 && p.state === 'idle') walked.d += moved; // further than that was a jump to another place
    if (walked.d > 78) {
      walked.d = 0;
      const { x, y } = p;
      const biome = this.zone === this.over ? this.over.hexes.at(x, y)?.biome : null;
      this.noise('step', null, p.depth > 0 ? 0.6 : biome === 'tundra' || biome === 'desert' ? 1.5 : biome === 'grass' || biome === 'forest' ? 1 : 1.9);
    }
    walked.beat -= dt;
    if (walked.beat <= 0 && (this.vitals.mind < 25 || p.hp < 25)) {
      walked.beat = 1.1;
      this.noise('heart');
    }
  }

  private place(): PlaceId | null {
    if (this.dreaming) return 'dream';
    return this.zone === this.over && this.inHaven() ? 'oasis' : placeOf(this.over, this.zone.id);
  }

  private tick() {
    const p = this.player;
    const inVoid = this.zone.id === 'void';
    if (p.state !== 'dead') {
      // Time stands still in the void, or a new day could begin there with no way out.
      if (!inVoid) this.minutes += STEP * CLOCK;
      if (this.lost) this.minutes = Math.min(this.minutes, DAY_END - 1); // no morning comes for you
      if (this.minutes >= DAY_END) {
        this.endDay();
        return;
      }
      if (this.watching) this.drift();
      else this.explore();
      this.wakeT -= STEP;
      if (this.wakeT <= 0) {
        this.wakeT = 0.25;
        this.doom();
        this.rouse();
        if (this.settling && this.settled()) {
          this.choose();
          return;
        }
        if (this.zone.abyss && !this.met && dist(this.zone.abyss, this.player) < 480) {
          this.meet();
          return;
        }
      }
      this.spawnT -= STEP;
      if (this.spawnT <= 0) {
        this.spawnT = SPAWN_EVERY;
        if (this.save.cheats && this.save.spawner && !inVoid && !this.watching) this.spawnTest();
      }
      if (this.story.ship && !inVoid) {
        const { story } = this;
        const landed = this.ship.step(STEP, this.over, this.zone === this.over && !this.watching ? p : null, new Set(story.ruins), !!story.opened);
        const aimed = this.ship.blasts.find((b) => b.id && b.t < STEP * 1.5 && this.zone.id.startsWith(`in:${b.id}:`));
        if (aimed) this.say('The ceiling is starting to glow. Get out!');
        landed.forEach((b) => this.land(b));
      }
      if (this.lost) this.unravel();
      else if (!this.watching) this.survive();
      // In the oasis nothing can touch you, and nothing remembers you.
      p.hidden = this.watching || (this.zone === this.over && this.inHaven());
      if (p.depth > 0 && this.society.state.stains.length) {
        this.society.state.stains = [];
        this.say('The water washes the blood off you');
      }
    }
    const hour = Math.floor(this.minutes / 60);
    if (hour !== this.hour) {
      if (this.hour >= 0 && hour === this.hour + 1 && p.state !== 'dead' && !this.watching && !this.lost && !inVoid) this.heartbeat();
      this.hour = hour;
    }
    if (this.beat) {
      this.beat.t -= STEP;
      if (this.beat.again && this.beat.t < BEAT_TIME - 1) {
        this.beat.again = false;
        this.noise('heart');
      }
      if (this.beat.t <= 0) this.beat = null;
    }
    this.societyT -= STEP;
    if (this.societyT <= 0 && !inVoid) {
      this.societyT = TICK;
      this.white = holesAt(this.over, this.day, this.minutes);
      this.pickPrey();
      for (const [k, e] of this.awake) if (k.startsWith('c:') && e.me.tough > TOUGH && !this.threatTo(k.slice(2))) e.me.tough = TOUGH;
      this.witness();
      this.society.tick();
      this.war.tick(TICK);
      this.lob();
      this.repair();
      this.aloneT = this.save.config.contestants.length > 1 && !this.watching && !this.lost && !this.story.crowned && !this.dreaming && !this.scripted && !this.zone.abyss
        && this.alive() <= 1 && !this.hunters && p.state !== 'dead' ? this.aloneT + TICK : 0;
      if (this.aloneT > 4) return this.crown();
      this.items = this.items.filter((i) => {
        const gone = i.item === 'key' ? !this.story.keyAt : !!i.id && this.taken.has(i.id); // somebody else got there first
        if (gone) i.label.destroy();
        return !gone;
      });
      const { taken } = this.society.state.crow;
      const guard = this.awake.get('crow:out');
      if (taken && guard) taken.hits = Math.max(1, Math.round(guard.me.hp));
      if (!this.paused && this.society.crow.trapDue()) this.maybeTrap();
      if (!this.paused) this.maybeEvent();
      if (!this.paused) this.care();
      if (this.paused) return; // somebody started talking to you
    }
    this.pullAlong();
    const prey = new Map([...this.awake.values()].map((e) => [e.me.id, e.me]));
    prey.set(this.player.id, this.player);
    for (const [id, q] of this.packs) {
      const target = prey.get(id);
      if (target) q.coordinate(target, STEP);
    }
    const intents = new Map<number, Intent>(this.watching ? [] : [[this.player.id, this.lost && this.society.self ? this.lostIntent() : this.playerIntent()]]);
    const { shadow } = this.hazards;
    for (const [id, q] of this.packs) {
      const target = prey.get(id);
      if (!target) continue;
      for (const b of q.brains) {
        b.hush = !!shadow && b.me.depth > 0 && dist(shadow, b.me) < 650;
        intents.set(b.me.id, b.think(this.world, target, q.brains, STEP, q.trail));
      }
    }
    for (const [key, e] of this.awake) {
      if (!key.startsWith('c:') || !e.brain) continue;
      e.brain.aiming = null; // unless they take aim again right now
      intents.set(e.me.id, this.society.intent(key.slice(2), this.world, e.brain, STEP, this.squad.trail));
    }
    for (const e of this.awake.values()) if (e.antlion) intents.set(e.me.id, e.antlion.think(this.world, STEP));
    const perils = this.zone !== this.over ? [] : [...this.holes().map((h) => ({ x: h.x, y: h.y, r: h.r, left: 0 })),
      ...this.ship.blasts.filter((b) => b.hits !== 'depths' && b.t > NOTICE && b.t < b.warn).map((b) => ({ x: b.x, y: b.y, r: CRATER, left: b.warn - b.t }))];
    for (const [key, e] of this.awake) {
      const i = e.brain && intents.get(e.me.id);
      if (!i) continue;
      keepClear(this.world, e.me, i);
      if (key.startsWith('c:') && perils.length && !this.society.mind(key.slice(2))?.mad) shun(this.world, e.me, i, perils, RUN);
    }
    this.world.step(STEP, intents);
    this.hazards.step(this.world, this.player, STEP, this.dangers(), this.view());
    for (const [id, q] of this.packs) {
      const target = prey.get(id);
      if (target) q.observe(this.world, target, this.world.events);
    }
    for (const e of this.world.events) this.react(e);
  }

  /** Once an hour you feel where the others are. Only roughly. */
  private heartbeat() {
    const p = this.player;
    const { zone, society } = this;
    const from = this.mapSpot();
    const marks: (Vec | null)[] = [];
    const mark = (dx: number, dy: number) => {
      const [d, a] = [Math.hypot(dx, dy), Math.atan2(dy, dx) + (Math.random() * 2 - 1) * BEAT_DRIFT];
      marks.push(d < 30 ? null : { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d });
    };
    for (const m of society.state.minds) {
      const their = society.zoneOf(m);
      const near = this.awake.get(`c:${m.id}`)?.me;
      // Another floor of the same building: point at the way there.
      const inside = zone.id.startsWith('in:') && their.startsWith(zone.id.split(':').slice(0, 2).join(':') + ':');
      const stairs = inside ? zone.portals.find((q) => q.zone === their) ?? zone.portals.find((q) => q.zone.startsWith('in:')) : null;
      const at = their === zone.id && near ? near : stairs;
      // Somebody indoors keeps the position of the door they went in by, and so do you.
      if (at) mark(at.x - p.x, at.y - p.y);
      else mark(m.x - from.x, m.y - from.y);
    }
    this.beat = { t: BEAT_TIME, marks, again: true };
    this.noise('heart');
    if (this.felt) return;
    this.felt = true;
    this.flavour('Your heart pounds, and for a moment you feel the others. The arrows show where somebody is.');
  }

  private drawBeat(time: number) {
    if (!this.beat) return;
    const { glow, player: p, beat } = this;
    const fade = Math.min(1, beat.t / 1.2, (BEAT_TIME - beat.t) / 0.2);
    const swell = 1 + 0.12 * Math.max(0, Math.sin(time * 6.3));
    const color = 0x5fe06a;
    const r = 135 * swell;
    for (const at of beat.marks) {
      if (!at) {
        glow.lineStyle(5, color, fade * 0.8).strokeCircle(p.x, p.y, 50);
        continue;
      }
      const a = angleTo(p, at);
      const arrow = (size: number) => [[1, 0], [-0.7, 0.75], [-0.3, 0], [-0.7, -0.75]].map(([u, v]) => ({
        x: p.x + Math.cos(a) * (r + u * size) - Math.sin(a) * v * size, y: p.y + Math.sin(a) * (r + u * size) + Math.cos(a) * v * size,
      })) as Phaser.Math.Vector2[];
      glow.fillStyle(0x14110f, fade * 0.8).fillPoints(arrow(23), true).fillStyle(color, fade).fillPoints(arrow(16), true);
    }
  }

  /** Following somebody means staying close, for you and for everybody else. */
  private pullAlong() {
    for (const [id, { me: f }] of this.awake) {
      const to = id.startsWith('c:') && f.state !== 'dead' && this.zone === this.over ? this.society.tug(id.slice(2), f) : null;
      if (to) this.haul(f, to);
    }
    const m = this.society.state.minds.find((x) => x.withPlayer === 'leads');
    if (!m) return;
    const f = this.awake.get(`c:${m.id}`)?.me;
    if (!f) return; // too far apart after the map jump or super speed. They come and find you
    if (this.player.state !== 'dead') this.haul(this.player, f);
  }

  private haul(p: Fighter, f: Vec) {
    const off = beyond(f, p, this.reach());
    if (!off) return;
    const a = angleTo(p, f);
    const on = { x: p.x + Math.cos(a) * 80, y: p.y + Math.sin(a) * 80 };
    if (this.holes().some((h) => dist(h, on) < h.r + 24 && dist(h, on) < dist(h, p))) return; // not through a hole. They walk around it
    const pull = Math.min(640, off * 5) * 9 * STEP; // enough to keep up with somebody who sprints
    p.kx += Math.cos(a) * pull;
    p.ky += Math.sin(a) * pull;
  }

  /** Notices where the player has got to: new biomes, the dead land, and the point of no return. */
  private explore() {
    if (this.zone !== this.over) return;
    const { x, y } = this.player;
    if (this.env.walled && !this.touchedWall && this.byWall()) {
      this.touchedWall = true;
      this.flavour(`A wall of light, and it won't let you through. A cable runs from it, off towards ${this.over.switchAt!.where}.`);
    }
    const { hex, out } = this.over.hexes.locate(x, y);
    if (out < 0 && !this.visited.has(hex.index)) {
      this.visited.add(hex.index);
      if (this.minutes > DAY_START) this.society.did('explore');
    }
    const dying = this.deadAt(this.player) > 0;
    if ((out > 0 || dying) && !this.outside) {
      this.outside = true;
      this.flavour(DEAD_LAND);
    } else if (out < -200 && !dying) this.outside = false;
    if (out > EDGE.void || this.fog >= 1) {
      // No fade and no jump: the ground, the fog and your position all stay the same. Only the map is gone.
      const { vx, vy, state, t, rollDir } = this.player;
      const cam = { ...this.cam };
      this.enterZone('void', { x, y });
      Object.assign(this.player, { vx, vy, state, t, rollDir });
      this.cam = cam;
      this.flavour(TOO_FAR);
    }
  }

  /** Close enough to touch the wall around downtown. */
  private byWall() {
    const { x, y } = this.player;
    const inside = (a: number, b: number) => { const q = this.over.hexes.at(a, b); return !!q && this.over.sealed.has(q.index); };
    const at = inside(x, y);
    return [[50, 0], [-50, 0], [0, 50], [0, -50]].some(([dx, dy]) => inside(x + dx, y + dy) !== at);
  }

  private dangers(): Dangers {
    const d = noDangers();
    d.void = this.zone.id === 'void';
    d.icicles = this.zone.icicles;
    if (this.zone === this.over) {
      d.out = (x, y) => this.out(x, y);
      d.holes = this.holes();
      d.sinkholes = this.over.sinkholes;
      const dead = this.dead();
      if (dead) d.dead = (x, y) => deadDepth(this.over, dead, x, y);
    }
    return d;
  }

  private hear(e: SimEvent) {
    if (e.type === 'boom') return this.noise('boom', e);
    if (e.type === 'snap' || e.type === 'grab') return this.noise(e.type, e);
    if (e.type === 'bite') return this.noise('eat', e, 0.7);
    const f = this.world.get(e.id);
    if (!f) return;
    const big = f.maxHp > 110 ? 0.7 : 1; // bigger things sound deeper
    if (e.type === 'attack' && isTold(f)) this.noise('tell', f, big);
    else if (e.type === 'attack' || e.type === 'swing') this.noise(e.kind === 'thrust' ? 'thrust' : 'swing', f, big);
    else if (e.type === 'shot') this.noise(shotOf(weaponOf(f)), f);
    else if (e.type === 'hit') this.noise(e.id === this.player.id && !this.watching ? 'hurt' : 'hit', e, big);
    else if (e.type === 'parried') this.noise('parry', e);
    else if (e.type === 'blocked') this.noise('block', e);
    else if (e.type === 'clash') this.noise('clash', e);
    else if (e.type === 'broken' || e.type === 'roll' || e.type === 'empty' || e.type === 'death') this.noise(e.type, f, e.type === 'death' ? big : 1);
    else if (e.type === 'infected' && e.id === this.player.id) this.noise('infected');
  }

  private react(e: SimEvent) {
    this.hear(e);
    if (e.type === 'boom') {
      this.booms.push({ x: e.x, y: e.y, r: e.r, t: 0 });
      const d = dist(e, this.player);
      if (d < 700) this.cameras.main.shake(260, 0.014 * (1 - d / 800));
      if (d < 260) this.shock(5);
    } else if (e.type === 'snap' || e.type === 'grab') {
      this.float(e.x, e.y, e.type === 'snap' ? 'TRAPPED' : 'GRABBED', '#d9a8e8');
      if (e.id === this.player.id && e.type === 'grab') this.shock(4);
    } else if (e.type === 'beam') this.beams.push({ seg: e.seg, ttl: 0.12 });
    else if (e.type === 'hit') {
      this.float(e.x, e.y, `-${Math.ceil(e.damage)}`, e.id === this.player.id ? '#ff8a73' : '#ffffff');
      if (e.id === this.player.id) {
        this.cameras.main.shake(90, 0.004);
        this.shock(1 + e.damage * 0.07);
      }
      const [who, by] = [this.world.get(e.id), this.world.get(e.by)];
      const [victim, doer] = [who && this.personOf(who), by && this.personOf(by)];
      if (victim && by && !doer && e.damage > 0) this.wounds.set(by.id, (this.wounds.get(by.id) ?? new Set()).add(victim));
      if (victim && by && !doer && e.damage > 0) this.struck.set(victim, [...(this.struck.get(victim) ?? []), this.world.time].slice(-3));
      if (victim && doer) this.society.hurt(victim, doer, isMelee(weaponOf(by!)), { x: e.x, y: e.y }, this.zone.id);
      else if (who && by && !victim && by.team !== who.team) this.provoked(who, by, e.damage);
    } else if (e.type === 'infected' && e.id === this.player.id) {
      this.float(this.player.x, this.player.y - 20, 'INFECTED', '#b6d957');
      this.say(this.cures ? `Infected! Press ${bindingText(this.controls.settings, 'cure')} to take a cure` : 'Infected! Find a cure before you turn');
    } else if (e.type === 'infected') {
      const f = this.world.get(e.id);
      const id = f && this.personOf(f);
      if (!id) return;
      this.float(f.x, f.y - 20, 'INFECTED', '#b6d957');
      this.shout(id, 'It got me... I need a cure.');
    } else if (e.type === 'parried') this.float(e.x, e.y, 'PARRY', '#ffe28a');
    else if (e.type === 'blocked') this.float(e.x, e.y, 'BLOCK', '#a9d3ec');
    else if (e.type === 'clash') this.float(e.x, e.y, 'CLASH', '#ffc46b');
    else if (e.type === 'broken') {
      const f = this.world.get(e.id)!;
      this.float(f.x, f.y - 20, 'GUARD BROKEN', '#ff8a73');
    } else if (e.type === 'empty' && e.id === this.player.id) this.say('Out of ammo');
    else if (e.type === 'attack') {
      // Contestants read swings the same way enemies read yours.
      const f = this.world.get(e.id)!;
      if (f === this.player && !this.lost && this.foes === 0) this.missed();
      const person = this.personOf(f);
      for (const x of this.awake.values()) {
        if (!x.brain || x.me === f) continue;
        // Creatures also watch the people they aren't after right now. Their main target is handled by their pack.
        if (x.spawn.kind === 'contestant' || ((person || x.me.team !== f.team) && x.brain.alert && !this.packs.get(f.id)?.brains.includes(x.brain))) x.brain.onPlayerAttack(f, this.world.time);
      }
    } else if (e.type === 'death') {
      if (e.id === this.player.id) this.die(this.world.get(e.by), e.cause);
      else this.enemyDied(e.id, this.world.get(e.by), !e.cause || e.cause === 'infection');
    }
  }

  /** A creature remembers who hurts it, and who it was after when that started. */
  private provoked(creature: Fighter, by: Fighter, damage: number) {
    const e = [...this.awake.values()].find((x) => x.me === creature);
    if (e?.antlion) { // it can't get angry, but whoever it was spitting at remembers this
      (this.helpers[creature.id] ??= new Set()).add(by.id);
      if (!this.grudges.has(creature.id)) this.grudges.set(creature.id, { prey: e.antlion.prey?.id ?? null, by: new Map() });
    }
    if (!e?.brain) return;
    let g = this.grudges.get(creature.id);
    if (!g) {
      const prey = e.brain.alert ? [...this.packs].find(([, q]) => q.brains.includes(e.brain!))?.[0] ?? null : null;
      this.grudges.set(creature.id, g = { prey: prey === by.id ? null : prey, by: new Map() });
    }
    g.by.set(by.id, (g.by.get(by.id) ?? 0) + damage);
    (this.helpers[creature.id] ??= new Set()).add(by.id);
    e.brain.struck(by, this.world.time);
    // Its own kind close by wakes up too, so they can't be picked off one at a time.
    for (const x of this.awake.values()) {
      if (!x.brain || x.brain.alert || x.me.team !== creature.team || dist(x.me, creature) > 240 || dist(x.me, by) > AGGRO || !this.world.sees(x.me, creature)) continue;
      x.brain.alert = true;
      const own = this.packs.get(by.id) ?? new Squad();
      this.packs.set(by.id, own);
      for (const q of this.packs.values()) q.brains = q.brains.filter((b) => b !== x.brain);
      own.brains.push(x.brain);
    }
  }

  /** Explains why a swing passes harmlessly by somebody. */
  private missed() {
    const p = this.player;
    for (const [key, e] of this.awake) {
      if (!key.startsWith('c:') || e.me.state === 'dead' || dist(e.me, p) > 85 || Math.abs(wrap(angleTo(p, e.me) - p.facing)) > 0.6) continue;
      if (this.society.spares(this.save.playerId, key.slice(2))) return this.say(`Talk to ${e.me.name} (${bindingText(this.controls.settings, 'talk')}) to start a fight with them`);
    }
  }

  /** You, and whoever is with you, see him for what he is. */
  private sighted(where: string) {
    const { crow } = this.society;
    const known = crow.knows(this.save.playerId);
    if (this.watching) return;
    for (const id of this.society.crew(this.save.playerId)) crow.meet(id);
    this.noise('mad');
    this.flavour(where === 'crow:lair' ? 'The floor is made of skulls. At the far end, something tall with the head of a crow turns around.'
      : known ? 'The Crow Mauler sits there, next to somebody he has tied up. He is waiting for you.' : 'A pale man with the head of a crow sits in the open. Somebody is tied up next to him. One of his arms is a club full of thorns.');
  }

  /** He has had enough, or he is dead. */
  private crowFell(key: string, e: Awake, by?: Fighter) {
    const { crow } = this.society;
    const heroes = [...new Set([...(by ? [by.id] : []), ...(this.helpers[e.me.id] ?? [])])].flatMap((id) => { const f = this.world.get(id); const who = f && this.personOf(f); return who ? [who] : []; });
    delete this.helpers[e.me.id];
    this.dismiss(key);
    if (key === 'crow:out') {
      this.flavour('The Crow Mauler lets out a scream, and runs. He was hurt, but he isn\'t dead.');
      this.noise('mad');
      crow.free(heroes.length ? heroes : [this.save.playerId]);
      return;
    }
    crow.state.dead = true;
    if (crow.state.taken) crow.state.taken.guarded = false;
    this.noise('toll');
    this.flavour('The Crow Mauler falls onto the skulls, and this time he doesn\'t get up. Whatever he has set up out there already is still waiting.');
    this.society.record('kill', `${heroes.length ? heroes.map((x) => this.society.name(x)).join(' and ') : 'Somebody'} killed the Crow Mauler in his lair.`, heroes);
    for (const id of heroes) { const m = this.society.mind(id); if (m) this.society.note(m, 'Helped to kill the crow-headed man in his lair under the tunnels. He won\'t take anybody anymore.', 9); }
  }

  /** Somebody thanks whoever came for them. */
  private released(who: string, by: string[]) {
    const m = this.society.mind(who);
    if (!m) return;
    const mine = by.includes(this.save.playerId);
    if (this.watching || !(mine || by.some((id) => this.society.mind(id)?.withPlayer) || (this.zone === this.over && dist(m, this.player) < 700))) return;
    this.say(`${this.society.name(who)} is free`);
    const c = this.society.who(who);
    const rest = this.society.band().filter((o) => o.id !== who && o.relief).slice(0, 2);
    this.talk([{ who: c, text: m.relief || (mine ? 'You came. I had stopped believing that anybody would. Thank you. I mean it.' : 'You came for me. All of you. I had stopped believing that anybody would.') },
      ...rest.map((o) => ({ who: this.society.who(o.id), text: o.relief }))], () => {
      this.scripted = false;
      this.resume();
    });
  }

  /** The machine with the two levers, wherever you are by then. */
  private playTrap() {
    const { society } = this;
    const { crow } = society;
    const p = this.player;
    const cast = crow.cast(this.save.seed);
    const trap = crow.state.trap;
    if (!cast || !trap) return;
    this.paused = this.scripted = true;
    this.mapOpen = false;
    this.controls.release();
    const you = this.save.playerId;
    const inside = this.zone !== this.over;
    const two = trap.held.map((c) => society.who(c.who)) as [Character, Character];
    const play = () => {
      const at = { x: p.x, y: p.y };
      // Everybody who is part of it is there.
      cast.there.filter((id) => id !== you).forEach((id, i) => {
        const m = society.mind(id);
        if (!m || (this.awake.has(`c:${id}`) && dist(m, this.player) < 500)) return;
        const a = i * 1.1 + 0.6;
        const q = { x: this.player.x + Math.cos(a) * 95, y: this.player.y + Math.sin(a) * 95 };
        this.moveTo(m, { ...(this.env.standable(q.x, q.y) ? q : at), inside: null });
      });
      const others = cast.there.filter((id) => id !== you && !society.crew(you).includes(id));
      const gone = crow.state.dead;
      const name = society.name(cast.by);
      const view = trapView({
        two, crow: !gone, seconds: TRAP_TIME, mine: cast.by === you, other: name,
        lines: [
          { who: null, text: `${inside ? 'There is a commotion outside, and you go to look. ' : 'Somewhere very close, somebody is screaming. '}Two people are strapped into a machine in the open: ${two[0].name} and ${two[1].name}.` },
          { who: null, text: gone ? 'Nobody else is around. Whoever built this must have set it up a while ago. With a clank, the wheels above them start to turn.' : `${crow.knows(you) ? 'The Crow Mauler' : 'A pale man with the head of a crow'} looks at you, pulls a cord, and runs. The wheels above them start to turn.` },
          ...(others.length ? [{ who: null, text: `You aren't the only one who heard it. ${others.map((id) => society.name(id)).join(', ')} ${others.length > 1 ? 'come' : 'comes'} running from the other side.` }] : []),
          { who: two[0], text: 'Get me out of this! Please! It\'s coming down!' },
          { who: two[1], text: 'The levers! Over there! Hurry!' },
        ],
        pick: () => crow.pick(cast.by, Math.random),
        after: (saved) => {
          const lost = two.filter((c) => c.id !== saved).map((c) => c.name).join(' and ');
          const lucky = two.find((c) => c.id === saved);
          const mine = cast.by === you;
          return lucky ? [{ who: null, text: `${mine ? 'You pull' : `${name} pulls`} the lever. The straps around ${lucky.name} snap open. On the other side, the wheel doesn't stop. ${lost} is dead.` },
            { who: lucky, text: mine ? 'You picked me. You looked at both of us, and you picked me. I... thank you.' : `${name}. You picked me. I won't forget that.` }]
            : [{ who: null, text: `${mine ? 'You stand there' : `${name} stands there`} until it is too late. Both wheels come down. ${lost} are dead.` }];
        },
        sound: (id, who) => this.noise(id, null, who ? this.voice(who) : 1),
        done: (saved) => {
          this.talkNext = null;
          this.hud.overlay.replaceChildren();
          if (!gone) for (const id of cast.there) crow.meet(id);
          const spot = { x: this.player.x + 70, y: this.player.y - 40 };
          crow.pulled(cast.by, saved, cast.there, this.env.standable(spot.x, spot.y) ? spot : this.player);
          this.shock(saved ? 12 : 20);
          this.layBodies();
          this.scripted = false;
          this.resume();
        },
      });
      this.talkNext = () => view.next();
      this.hud.overlay.replaceChildren(view.el);
    };
    const outside = inside ? this.doorstep() ?? this.mapSpot() : null;
    if (!outside) return play();
    this.curtain(() => this.enterZone('over', outside), play);
  }

  private enemyDied(id: number, by?: Fighter, trace = false) {
    for (const [key, e] of this.awake) {
      if (e.me.id !== id) continue;
      if (key === 'crow:out' || key === 'crow:lair') return this.crowFell(key, e, by);
      if (key.startsWith('c:')) {
        const at = { x: e.me.x, y: e.me.y };
        this.contestantDied(key.slice(2), at, by ?? null, trace);
        return;
      }
      // Whoever it was after remembers who helped.
      const prey = this.grudges.get(id)?.prey ?? [...this.packs].find(([, q]) => e.brain && q.brains.includes(e.brain))?.[0];
      const saved = prey !== undefined && this.world.get(prey);
      const who = saved && this.personOf(saved);
      const helped = new Set([...(this.helpers[id] ?? []), ...(by ? [by.id] : [])]);
      delete this.helpers[id];
      const hurt = this.wounds.get(id);
      this.wounds.delete(id);
      for (const h of who ? helped : []) {
        const f = this.world.get(h);
        const hero = f && this.personOf(f);
        if (hero && hero !== who && hurt?.has(who as string)) this.society.saved(who as string, hero);
      }
      if (!key.startsWith('boss')) this.spoils(e);
      if (key.startsWith('war:') || key.startsWith('hold:')) this.casualty(key, e);
      else if (!key.startsWith('debug') && !key.startsWith('boss')) this.killed.add(key);
      if (key === this.story.marked?.id) {
        const mine = !!by && this.personOf(by);
        this.story.marked = null;
        this.leaveItem('beacon', this.zone === this.over ? this.outOfHoles(e.me) : e.me);
        if (mine && (mine === this.save.playerId || this.society.mind(mine)?.withPlayer)) this.society.strode('killed the creature that carried the beacon', mine);
        this.say(mine === this.save.playerId ? 'It dropped the beacon' : 'The marked creature is dead. It dropped the beacon', 4);
        this.noise('key');
      }
      this.dismiss(key);
      return;
    }
  }

  /** What a creature carried is yours to take. */
  private spoils(e: Awake) {
    const { me } = e;
    if (this.zone === this.over && (this.deadAt(me) > 0 || this.pits.some((q) => dist(q, me) < q.r) || this.holes().some((q) => dist(q, me) < q.r))) return;
    const { arms, item } = leaves(e);
    this.dropArms(arms, { x: me.x - 34, y: me.y - 18, zone: this.zone.id });
    while (this.drops.length > MAX_DROPS) this.forget(this.drops[0]);
    if (item) this.leaveItem(item, this.env.standable(me.x - 26, me.y + 10) ? { x: me.x - 26, y: me.y + 10 } : me);
  }

  private die(by?: Fighter, cause?: Cause) {
    if (this.watching) return;
    const killer = (by && this.personOf(by)) ?? null; // they may be long gone when you decide
    const w = by && weaponOf(by);
    const { lost } = this;
    const plain = cause ? DEATHS[cause]
      : by ? `${by.species === 'mastermind' || by.species === 'contestant' ? '' : 'The '}${by.name}${w && w !== 'fists' ? ` with the ${w}` : ''} got you at ${clockText(this.minutes)}.` : `Something got you at ${clockText(this.minutes)}.`;
    // If your mind went first, that is the story to tell.
    const text = !lost ? plain
      : lost.how === 'end' ? 'Your mind gave out, and you took your own life.'
      : lost.how === 'run' ? `Your mind gave out, and you ran. ${this.zone.id === 'void' ? 'You never stopped, and nothing was left to run back to.' : cause === 'mind' ? 'You ran until your heart gave out.' : plain}`
      : `Your mind gave out, and you turned on everyone. ${cause === 'mind' ? 'In the end your body gave out too.' : plain}`;
    const me = this.save.playerId;
    const name = this.society.name(me);
    const armed = w && w !== 'fists' ? ` with a ${w}` : '';
    this.last = {
      day: this.day, at: Math.round(this.minutes), kind: killer ? 'kill' : 'death', who: killer ? [killer, me] : [me], seen: true,
      text: lost?.how === 'end' ? `${name} took their own life.` : killer ? `${this.society.name(killer)} killed ${name}${armed}${lost ? ', who had lost their mind' : ''}.` : `${name} died. (${plain})`,
    };
    const screen = () => this.overlay('You died', text,
      button(`Wake up on day ${this.save.dayStart?.day ?? this.day} at 8:00 AM`, () => this.rewind(), 'primary'),
      button('Stay dead and spectate', () => this.stayAsGhost(by, killer, cause)),
      button('End the story and see everything', () => this.reveal('You died', text, screen)),
      button('Quit to menu', async () => {
        this.save.now = this.save.dayStart;
        if (await this.store()) this.quit();
      }));
    screen();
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
      drawItem(under, i.item, i.x, i.y);
    }

    if (this.zone === this.over) {
      const { taken } = this.society.state.crow;
      for (const q of taken?.marks ?? []) if (dist(q, this.cam) < 1400) drawHelp(under, q.x, q.y);
      if (taken && dist(taken, this.cam) < 1400) drawRopes(top, taken.x, taken.y);
      for (const n of this.society.state.notes) if (n.x !== null && dist({ x: n.x, y: n.y! }, this.cam) < 1400) drawNote(under, n.x, n.y!, n.read, time);
    }

    this.drawEnd(time);
    if (this.bag.torch?.held) {
      // In the free hand, on the other side from the weapon.
      const tx = p.x + Math.cos(p.facing - 1.5) * 30;
      const ty = p.y + Math.sin(p.facing - 1.5) * 30;
      top.lineStyle(5, 0x7a4e2a).lineBetween(tx, ty + 12, tx, ty - 8);
      if (this.bag.torch.lit > 0) drawFlame(glow, tx, ty - 14, time);
    }
    for (const [id, { img, label }] of this.faces) {
      const e = this.awake.get(id)!;
      img.setPosition(e.me.x, e.me.y).setTint(e.me.state === 'stun' && e.me.stun === 'hit' ? 0xff9a8a : 0xffffff);
      label.setPosition(e.me.x, e.me.y + 32);
      const m = id.startsWith('c:') ? this.society.mind(id.slice(2)) : null;
      if (m?.stains.length) drawBlood(top, e.me, m.stains.length);
    }
    if (this.society.state.stains.length && p.state !== 'dead') drawBlood(top, p, this.society.state.stains.length);
    const said: Phaser.GameObjects.Text[] = [];
    for (const [key, b] of this.bubbles) {
      const e = this.awake.get(key);
      b.text.setVisible(!!e); // nobody there anymore to say it
      if (!e) continue;
      let y = e.me.y - 36;
      // Two people talking side by side: the later bubble goes on top.
      for (const o of [...said].sort((m, n) => n.y - m.y)) {
        if (Math.abs(o.x - e.me.x) < (o.width + b.text.width) / 2 && y > o.y - o.height && y - b.text.height < o.y) y = o.y - o.height - 3;
      }
      b.text.setPosition(e.me.x, y);
      said.push(b.text);
    }

    const bob = p.state === 'idle' && !p.depth && Math.hypot(p.vx, p.vy) > 5 ? Math.abs(Math.sin(time * 11)) * 4 : 0;
    this.playerImg.setPosition(p.x, p.y - bob);
    if (!this.scripted) this.playerImg.setAlpha(p.state === 'dead' ? 0.35 : 1);
    this.playerImg.setVisible(!this.watching);
    if (!p.depth && !this.watching) under.fillStyle(0x000000, 0.3).fillEllipse(p.x, p.y + 18, 34, 12);
    for (const f of this.world.fighters) {
      if (!f.dash || f.state === 'dead' || f.hidden) continue;
      const [cx, cy] = [Math.cos(f.rollDir), Math.sin(f.rollDir)];
      for (const k of [-12, 0, 12]) under.lineStyle(4, 0xffffff, 0.35).lineBetween(f.x - cx * 24 - cy * k, f.y - cy * 24 + cx * k, f.x - cx * (62 - Math.abs(k)) - cy * k, f.y - cy * (62 - Math.abs(k)) + cx * k);
    }
    if (this.zone === this.over) {
      for (const c of this.over.camps) {
        if (dist(c, this.cam) > 1500) continue;
        const { owner } = this.war.hold(c.id);
        drawBanner(top, c.x + 62, c.y + 6, owner && FACTIONS[owner].color, time);
      }
    }
    if (this.zone === this.over) {
      // Whoever walks at the front of a raid carries their colours.
      for (const b of this.war.state.bands) {
        const first = b.job === 'raid' && [...this.awake].find(([k, e]) => k.startsWith(`war:${b.id}:`) && e.me.state !== 'dead')?.[1];
        if (first) drawBanner(top, first.me.x - 14, first.me.y + 4, FACTIONS[b.faction].color, time);
      }
    }
    for (const d of this.world.gadgets) drawGadget(d.kind === 'grenade' ? top : under, d, time);
    const target = this.story.marked && this.awake.get(this.story.marked.id);
    if (target) drawMark(top, target.me.x, target.me.y, time);
    for (const b of this.booms) drawBoom(glow, b);
    this.drawGifts(top, this.paused ? 0 : this.game.loop.delta / 1000);
    drawHazards(under, top, this.hazards, time);
    if (!this.watching) drawRipples(top, p, time);
    p.lowered = this.lowered.has(p.id);
    if (p.state !== 'dead' && !this.watching) drawFighter(top, p, time);

    for (const [id, e] of this.awake) {
      e.me.lowered = this.lowered.has(e.me.id) || this.society.chatting(id.slice(2));
      drawEnemy(under, top, e, time);
    }
    for (const a of this.world.arrows) drawArrow(top, a);
    for (const b of this.beams) top.lineStyle(6 * (b.ttl / 0.12), 0xfff0b0).lineBetween(b.seg.x1, b.seg.y1, b.seg.x2, b.seg.y2);
    drawAnglers(glow, this.hazards, p, time);
    this.drawBeat(time);
    this.light.update(view, this.shades());
  }

  /** Dead ground, the wall of light, ruins, and the ship. */
  private drawEnd(time: number) {
    const { under, top, pit, glow, cam } = this;
    const view = this.view();
    const seen = (p: Vec, r: number) => p.x > view.x0 - r && p.x < view.x1 + r && p.y > view.y0 - r && p.y < view.y1 + r;
    const { lever, backdrop, bounds } = this.zone;
    if (lever) {
      const on = this.story.gate;
      under.lineStyle(7, 0xc9ced3).lineBetween(lever.x, lever.y, lever.x + (on ? 16 : -16), lever.y - 20).fillStyle(on ? 0x6fcf7c : 0xc8473a).fillCircle(lever.x + (on ? 16 : -16), lever.y - 20, 7);
    }
    const blasts = this.ship.blasts;
    if (this.zone.id.endsWith(':top')) {
      // From up here you can watch it happen.
      if (!this.dreaming) drawShip(top, cam.x, view.y0 + 90, time);
      const mid = (bounds!.x0 + bounds!.x1) / 2;
      const map = (p: Vec) => ({ x: mid + (p.x - backdrop!.x) * backdrop!.scale, y: bounds!.y0 + (p.y - backdrop!.y) * backdrop!.scale });
      for (const c of this.story.craters) {
        const q = map(c);
        if (seen(q, 30)) pit.fillStyle(0x000000, 0.8).fillCircle(q.x, q.y, CRATER * backdrop!.scale);
      }
      for (const b of blasts) {
        const q = map(b);
        if (seen(q, 1700)) drawBlast(top, b, q.x, q.y, backdrop!.scale);
      }
    }
    if (this.zone !== this.over) return this.blight.update(view, []);

    const dead = this.dead();
    const near = dead && dist(dead, cam) < dead.r + 1000;
    this.blight.update(view, near ? [(x, y) => ({ r: 59, g: 55, b: 52, a: clamp(deadDepth(this.over, dead, x, y) / 70, 0, 0.9) })] : []);
    for (const id of this.story.ruins) {
      const b = this.over.buildings.get(id);
      if (!b || !seen(b, 600)) continue;
      pit.fillStyle(0x17130f, 0.94).fillRect(b.x - b.w / 2 - 10, b.y - b.h / 2 - 10, b.w + 20, b.h + 22);
      for (let i = 0; i < 26; i++) {
        const at = (k: number) => ((Math.sin((i + 1) * k + b.x) * 43758.5) % 1 + 1) % 1;
        pit.fillStyle([0x4a423a, 0x5e554b, 0x2c2621][i % 3]).fillRect(b.x + (at(12.9) - 0.5) * (b.w - 40), b.y + (at(78.2) - 0.5) * (b.h - 40), 18 + at(3.7) * 40, 12 + at(9.1) * 26);
      }
    }
    if (this.story.opened && seen(this.over.pit, 200)) {
      const { x, y } = this.over.pit;
      pit.fillStyle(0x4d4a45).fillEllipse(x, y - 28, 134, 118).fillStyle(0x000000).fillEllipse(x, y - 20, 112, 92);
    }
    if (this.env.walled) {
      for (const pts of this.wall) {
        pts.forEach((a, i) => {
          if (!seen(a, 200)) return;
          const b = pts[(i + 1) % pts.length];
          const k = 0.5 + 0.2 * Math.sin(time * 3 + i);
          top.fillStyle(0x7fe0ff, 0.16 * k * 2).fillPoints([a, b, { x: b.x, y: b.y - 90 }, { x: a.x, y: a.y - 90 }] as Phaser.Math.Vector2[], true);
          top.lineStyle(7, 0x7fe0ff, k).lineBetween(a.x, a.y, b.x, b.y).lineStyle(2, 0xffffff, 0.9).lineBetween(a.x, a.y, b.x, b.y);
          if (i % 3 === 0) top.fillStyle(0x3a424a).fillRect(a.x - 7, a.y - 92, 14, 96);
        });
      }
    }
    for (const b of blasts) if (seen(b, 1700)) drawBlast(glow, b, b.x, b.y);
  }

  /** Darkness, fog and night, from the bottom layer to the top one. */
  private shades(): ((x: number, y: number) => Shade)[] {
    const out: ((x: number, y: number) => Shade)[] = [];
    const p = this.player;
    const { dark, outdoor, fires } = this.zone;
    const lit = this.bag.torch?.held && this.bag.torch.lit > 0 ? 170 : 0;
    if (dark > 0) {
      out.push((x, y) => {
        let a = clamp((Math.hypot(x - p.x, y - p.y) - 130 - lit) / 330, 0, 1);
        for (const f of fires) a = Math.min(a, clamp((Math.hypot(x - f.x, y - f.y) - 80) / 260, 0, 1));
        return { r: 6, g: 5, b: 8, a: dark * a };
      });
    }
    if (outdoor && this.story.ship && this.zone.id !== 'void') out.push(() => ({ r: 120, g: 20, b: 16, a: 0.14 }));
    if (this.fog > 0) out.push((x, y) => ({ r: 122, g: 124, b: 130, a: 0.97 * this.fog * clamp((Math.hypot(x - p.x, y - p.y) + 60) / 430, 0.25, 1) }));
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

  /** Who is left and what they are up to. The buttons stay the same ones, so clicking them always works. */
  private updateWatch() {
    const { minds } = this.society.state;
    const box = this.hud.watch;
    const key = minds.map((m) => m.id).join();
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(h('strong', {}, `${minds.length} left`), ...minds.map((m) => h('button', { type: 'button', onclick: (e: Event) => {
        (e.currentTarget as HTMLElement).blur(); // or the movement keys would press it
        this.watch(m.id);
      } }, h('b', {}, this.society.name(m.id)), h('span'), h('i', { title: 'Health' }), h('i', { class: 'sanity', title: 'Mind' }))));
    }
    minds.forEach((m, i) => {
      const row = box.children[i + 1] as HTMLElement;
      const text = this.society.status(m);
      if (row.children[1].textContent !== text) row.children[1].textContent = text;
      (row.children[2] as HTMLElement).style.width = `${m.hp}%`;
      (row.children[3] as HTMLElement).style.width = `${m.mind}%`;
      row.className = `${m.id === this.follow ? 'on' : ''}${m.mad ? ' mad' : ''}`;
    });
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
    set('clock', inVoid ? '' : `Day ${this.day}${this.day > LAST_DAY ? '' : ` of ${LAST_DAY}`}, ${clockText(this.minutes)}`);
    set('place', this.zone !== this.over ? this.zone.name : this.inHaven() ? 'Oasis' : biome && this.deadAt(p) > 0 ? 'Dead land' : biome ? BIOMES[biome] : '');
    if (this.watching) {
      set('sick', '');
      set('company', '');
      set('note', this.noteT > 0 ? this.note : '');
      this.updateWatch();
      return;
    }
    set('sick', [p.infected === null ? '' : `Infected. You turn in ${Math.floor(p.infected / 60)}h ${Math.floor(p.infected % 60)}m.`,
      this.zone.air && this.breath < 1 ? (this.breath ? `Air left: ${Math.ceil(this.breath * BREATH)}s` : 'You are drowning. Get to a pocket of air') : '',
      this.fixing ? `Repairing the plane: ${Math.floor(this.story.plane.work * 100)}%` : ''].filter(Boolean).join(' '));
    set('hpText', `${p.name}  ${Math.ceil(p.hp)} / ${p.maxHp}`);
    this.hud.hp.style.width = `${(p.hp / p.maxHp) * 100}%`;
    this.hud.guard.style.width = `${100 - p.meter}%`;
    const v = this.vitals;
    for (const k of ['food', 'thirst', 'mind'] as const) {
      this.hud[k].style.width = `${v[k]}%`;
      this.hud[k].parentElement!.classList.toggle('low', v[k] < 25);
    }
    // Temperature grows out from the middle: cold to the left, hot to the right.
    this.hud.temp.style.cssText = `width:${Math.abs(v.temp) / 2}%;margin-left:${v.temp < 0 ? 50 + v.temp / 2 : 50}%;background:${v.temp < 0 ? '#7fc4ea' : '#e8743a'}`;
    this.hud.temp.parentElement!.classList.toggle('low', v.temp < -60 || v.temp >= 100);
    const item = this.nearestItem();
    const portal = this.nearestPortal();
    const e = bindingText(this.controls.settings, 'pickup');
    const here = this.nearby();
    const person = this.nearestPerson();
    const pals = this.society.band();
    // An idea about the tower goes on for as long as there is something left to do.
    const ideas = this.society.state.ideas.filter((i) => this.society.mind(i.who)?.withPlayer === 'follows');
    const quest = ideas.find((i) => serves(i, 'tower'));
    // With many people, saying it once for all of them is enough.
    const many = pals.length > 4 && pals.every((m) => m.withPlayer === 'follows');
    set('company', (many ? `${pals.length} are with you: ` : '') + pals.map((m) => (many ? this.society.name(m.id) : m.withPlayer === 'follows' ? `${this.society.name(m.id)} is with you` : m.withPlayer ? `Tagging along with ${this.society.name(m.id)}` : `${this.society.name(m.id)} is with ${this.society.name(m.party!)}`) + (lacks(m).length ? ` (${lacks(m).map((w) => STATE_TEXT[w]).join(', ')})` : '')).join(', ')
      + ideas.map((i) => `\n${{ open: '\u2022', done: '\u2713', broken: '\u2717' }[i.state]} ${this.society.name(i.who)}: ${i.text}${i === quest ? `\nNext: ${TOWER[this.towerStep()].next}` : ''}`).join(''));
    set('note', this.noteT > 0 ? this.note : this.lost ? '' : here ? `${e}: ${here.text}` : item ? `${e}: pick up the ${label(item.item)}` : portal ? `${e}: ${portal.label.toLowerCase()}` : person ? `${bindingText(this.controls.settings, 'talk')}: talk to ${this.society.name(person.id)}` : '');
    const key = `${p.slots.map((s) => `${s.id}${s.ammo}`).join()}${p.slot}/${this.cures}/${this.medkits}/${JSON.stringify({ ...this.bag, torch: this.bag.torch && [this.bag.torch.held, Math.ceil(this.bag.torch.lit)] })}${this.story.hasKey}${this.story.beacon === this.save.playerId}${this.story.carrying.join()}`;
    if (this.hud.slots.dataset.key !== key) {
      this.hud.slots.dataset.key = key;
      this.hud.slots.replaceChildren(...p.slots.map((s, i) =>
        h('span', { class: i === p.slot ? 'on' : '' }, `${i + 1} ${s.id}${isGun(s.id) ? ` (${s.ammo})` : ''}`)),
      ...(this.cures ? [h('span', {}, `Cures: ${this.cures}`)] : []),
      ...(this.medkits ? [h('span', {}, `Medkits: ${this.medkits}`)] : []),
      ...FOOD_IDS.filter((f) => this.bag.foods[f]).map((f) => h('span', {}, `${f}: ${this.bag.foods[f]}`)),
      ...(this.bag.sodas ? [h('span', {}, `sodas: ${this.bag.sodas}`)] : []),
      ...(this.bag.canteen !== null ? [h('span', {}, `canteen: ${this.bag.canteen} of ${CANTEEN}`)] : []),
      ...(this.bag.torch ? [h('span', { class: this.bag.torch.held ? 'on' : '' }, this.bag.torch.lit > 0 ? `torch: ${Math.ceil(this.bag.torch.lit)}s` : this.bag.torch.held ? 'torch: unlit' : 'torch')] : []),
      ...GEAR_IDS.filter((g) => this.bag.gear[g]).map((g) => h('span', {}, `${bindingText(this.controls.settings, g === 'beartrap' ? 'trap' : g)} ${GEAR_NAMES[g]}: ${this.bag.gear[g]}`)),
      ...this.story.carrying.map((x) => h('span', {}, PART_NAMES[x])),
      ...(this.story.hasKey ? [h('span', {}, 'tower key')] : []),
      ...(this.story.beacon === this.save.playerId ? [h('span', { class: 'on' }, 'beacon')] : []));
    }
  }
}
