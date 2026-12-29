// Scenes the player can walk in on: where they happen, and the ones the game makes up when Claude hasn't written any.
import type { Vec } from '../sim/geometry.ts';
import { BIOMES } from '../world/biomes.ts';
import type { BiomeId } from '../world/biomes.ts';
import type { Overworld } from '../world/overworld.ts';
import type { Rng } from '../world/rng.ts';
import type { EventNode, EventPlace, GameEvent, Mind, Result } from './mind.ts';
import { EVENT_PLACES } from './mind.ts';

const NEAR = 650; // how close to a building counts as being there

/** What Claude gets told each place is. */
export const placeName = (p: EventPlace) => (p in BIOMES ? BIOMES[p as BiomeId].toLowerCase()
  : `outside ${{ tower: 'the tower', castle: 'the castle', pyramid: 'the pyramid', bar: 'a bar', shack: 'a forest shack', office: 'an office building', home: 'an ordinary modern house', hut: 'a wooden hut', house: 'an old stone house' }[p as string]}`);

/** The places on this map that can be reached today. */
export function placesOf(over: Overworld, gate: boolean): EventPlace[] {
  const open = over.hexes.hexes.filter((q) => gate || !over.sealed.has(q.index));
  const found = new Set<string>(open.map((q) => q.biome));
  for (const b of over.buildings.values()) {
    const hex = over.hexes.at(b.x, b.y);
    if (hex && open.includes(hex)) found.add(b.kind);
  }
  return EVENT_PLACES.filter((p) => found.has(p));
}

export function isAt(over: Overworld, place: EventPlace, p: Vec): boolean {
  if (place in BIOMES) {
    const { hex, out } = over.hexes.locate(p.x, p.y);
    return hex.biome === place && out < -150;
  }
  return [...over.buildings.values()].some((b) => b.kind === place && Math.hypot(Math.max(0, Math.abs(p.x - b.x) - b.w / 2), Math.max(0, Math.abs(p.y - b.y) - b.h / 2)) < NEAR);
}

/** The nearest spot where a scene at this place could happen, out of those that `ok` allows. */
export function nearestPlace(over: Overworld, place: EventPlace, p: Vec, ok: (q: Vec, hex: number) => boolean): Vec | null {
  const spots = place in BIOMES ? over.hexes.hexes.filter((q) => q.biome === place).map((q) => ({ x: q.x, y: q.y, hex: q.index }))
    : [...over.buildings.values()].filter((b) => b.kind === place).map((b) => ({ x: b.x, y: b.y, hex: over.hexes.at(b.x, b.y)?.index ?? -1 }));
  const s = spots.filter((q) => ok(q, q.hex)).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
  return s ? { x: s.x, y: s.y } : null;
}

const node = (lines: [string | null, string][], options: EventNode['options'] = [], then: Result[] = []): EventNode => ({ lines: lines.map(([who, says]) => ({ who, says })), options, then });
const bond = (who: string, to: string, effect: Result['effect']): Result => ({ do: 'bond', who, to, effect });
const fight = (who: string, to: string): Result => ({ do: 'fight', who, to, effect: {} });
const ambush = (who: string): Result => ({ do: 'ambush', who, to: null, effect: {} });
type Plot = Pick<GameEvent, 'title' | 'memory' | 'scene'>;

/** Everything a made-up scene can be about. `me` is the player. */
const PLOTS: { cast: number; grim?: true; write: (ids: string[], names: string[], me: string, luck: number) => Plot }[] = [
  { cast: 2, write: ([a, b], [A, B], me) => ({
    title: 'Hands up', memory: `${A} held ${B} up and demanded everything they had.`,
    scene: {
      start: node([[null, `${A} has ${B} backed up against nothing at all, hands in the air.`], [a, 'Everything you\'ve got. On the ground. I won\'t ask twice.'], [b, 'I don\'t have anything! Look at me!'], [a, 'You. Keep walking. This isn\'t about you.']], [
        { say: 'Let them go.', to: 'stop' }, { say: 'You don\'t look like a killer to me.', to: 'soft' }, { say: 'Keep walking.', to: 'walk' },
      ]),
      stop: node([[a, 'Or what? You had your chance to stay out of it.']], [], [bond(b, me, { trust: 18, attachment: 14 }), fight(a, me)]),
      soft: node([[a, '\u2026No. I\'m not. I\'m just hungry.'], [null, `${B} doesn't wait to hear the rest.`]], [], [bond(b, me, { trust: 12, attachment: 8 }), bond(a, me, { trust: 6 }), bond(b, a, { trust: -20 })]),
      walk: node([[b, 'You\'re just going to leave? Hey! HEY!']], [], [bond(b, me, { trust: -16, attachment: -8 }), bond(b, a, { trust: -30, aggression: 25 })]),
    },
  }) },
  { cast: 2, write: ([a, b], [A, B], me) => ({
    title: 'A quiet meeting', memory: `${A} and ${B} met in secret, and somebody nearly overheard them.`,
    scene: {
      start: node([[a, 'Nobody followed you?'], [b, 'Nobody. So? Did you think about it?'], [a, 'All night. If it comes down to the last few, I want it to be us.'], [b, 'Then we don\'t tell anyone. Not a word.']], [
        { say: 'Step out of hiding.', to: 'seen' }, { say: 'Stay hidden.', to: 'hide' },
      ]),
      seen: node([[b, 'How long have you been standing there?!'], [a, 'Long enough, from the look of it.']], [], [bond(a, me, { trust: -12, aggression: 8 }), bond(b, me, { trust: -12, aggression: 8 }), { do: 'ally', who: a, to: b, effect: {} }]),
      hide: node([[null, 'They shake hands and leave in different directions.']], [], [{ do: 'ally', who: a, to: b, effect: {} }]),
    },
  }) },
  { cast: 3, write: ([a, b, c], [A, B, C]) => ({
    title: 'Three lost people', memory: `${A}, ${B} and ${C} ran into each other and compared notes.`,
    scene: { start: node([[a, 'Whoa! Easy. I\'m only passing through.'], [b, 'That\'s what everyone says.'], [c, 'Has either of you found an edge? An end to this place?'], [a, 'I walked for hours. It just turns into white.'], [b, '\u2026I was hoping it was only me.'], [null, 'None of them wants to be the first to turn their back.']], [], [bond(a, c, { trust: 6 }), bond(b, c, { trust: 5 }), bond(c, a, { trust: 6 })]) },
  }) },
  { cast: 2, write: ([a, b], [A, B], me) => ({
    title: 'Who took it?', memory: `${A} accused ${B} of stealing their food.`,
    scene: {
      start: node([[a, 'It was in my bag last night. Now it isn\'t.'], [b, 'And it had to be me? Of course it had to be me.'], [a, 'You were the only one there!']], [
        { say: 'Side with the accuser.', to: 'a' }, { say: 'Side with the accused.', to: 'b' }, { say: 'Say it was you.', to: 'me' },
      ]),
      a: node([[b, 'Fine. Believe what you want. Both of you.']], [], [bond(b, me, { trust: -15 }), bond(a, me, { trust: 10, attachment: 5 }), bond(b, a, { trust: -20, aggression: 15 })]),
      b: node([[a, 'So you\'re in on it together. I should have known.']], [], [bond(a, me, { trust: -15, guilt: 6 }), bond(b, me, { trust: 12, attachment: 8 }), bond(a, b, { trust: -20, aggression: 15 })]),
      me: node([[a, 'You.'], [b, '\u2026You didn\'t have to do that.']], [], [bond(a, me, { trust: -25, aggression: 18 }), bond(b, me, { trust: 15, attachment: 20 })]),
    },
  }) },
  { cast: 1, write: ([a], [A], me) => ({
    title: 'Nobody listening', memory: `${A} talked to somebody who wasn't there. Someone saw it.`,
    scene: {
      start: node([[null, `${A} is sitting on the ground, talking to nobody.`], [a, 'And then you said the soup needed salt. It didn\'t. It never did.'], [a, '\u2026I\'d eat it now. Salt and all.']], [
        { say: 'Sit down next to them.', to: 'sit' }, { say: 'Leave them alone.', to: 'go' },
      ]),
      sit: node([[a, 'You heard that. Great.'], [a, '\u2026Thanks for not saying anything.']], [], [bond(a, me, { trust: 12, attachment: 18 })]),
      go: node([[null, 'You step on a branch. The talking stops. It doesn\'t start again until you are far away.']]),
    },
  }) },
  { cast: 2, write: ([a, b], [A, B]) => ({
    title: 'It ends here', memory: `${A} came to settle things with ${B}.`,
    scene: { start: node([[a, `I've been looking for you, ${B}.`], [b, 'Then you found me. Now what?'], [a, 'Now I sleep better tonight.']], [], [fight(a, b)]) },
  }) },
  { cast: 1, grim: true, write: ([a], [A], me) => ({
    title: 'Surrounded', memory: `Creatures surrounded ${A}, and somebody saw it happen.`,
    scene: {
      start: node([[null, `${A} is turning in circles. Something is moving on every side of them.`], [a, 'No, no, no. There\'s more of them. There\'s more of them!']], [
        { say: 'Run to them.', to: 'run' }, { say: 'Stay where you are.', to: 'stay' },
      ]),
      run: node([[a, 'You came back for me? Then watch my back, they\'re coming!']], [], [bond(a, me, { trust: 12, attachment: 10 }), ambush(a)]),
      stay: node([[a, 'I can see you! Don\'t just stand there! HELP ME!']], [], [bond(a, me, { trust: -10 }), ambush(a)]),
    },
  }) },
  { cast: 2, grim: true, write: ([a, b], [A, B], me, luck) => {
    const right = ['name', 'gun', 'dead'][Math.floor(luck * 3)];
    const calm = (id: string) => node([[a, '\u2026Put yours down first.'], [b, 'Together. On three.'], [null, 'Neither of them counts. But both weapons come down.']], [], [bond(a, me, { trust: 14, attachment: 8 }), bond(b, me, { trust: 14, attachment: 8 }), bond(a, b, { aggression: -20 }), bond(b, a, { aggression: -20 })].filter(() => id));
    const burst = node([[b, 'Did you hear that? They\'re in on it!'], [a, 'That\'s it. That\'s IT!']], [], [bond(a, me, { trust: -8 }), fight(a, b)]);
    return {
      title: 'One wrong word', memory: `${A} and ${B} had weapons at each other's throats. Somebody had one chance to talk them down.`,
      scene: {
        start: { ...node([[null, `${A} and ${B} are a step apart, and neither of them blinks.`], [a, 'I heard you last night. I heard what you said about me.'], [b, 'You heard nothing. Lower it. Lower it, or I swear\u2026'], [null, 'There is time to say one thing.']], [
          { say: `${A}. Look at me, not at them.`, to: 'name' }, { say: 'Whoever moves first, I\'m on the other one\'s side.', to: 'gun' }, { say: 'If one of you dies here, he wins.', to: 'dead' },
        ]), drawn: [a, b] },
        name: right === 'name' ? calm(a) : burst, gun: right === 'gun' ? calm(a) : burst, dead: right === 'dead' ? calm(a) : burst,
      },
    };
  } },
  { cast: 2, grim: true, write: ([a, b], [A, B], me) => ({
    title: 'The one on the ground', memory: `${A} pretended to be hurt while ${B} waited for whoever came to help.`,
    scene: {
      start: node([[null, `${A} is lying on the ground, holding their side.`], [a, 'Please. I can\'t get up. I can\'t feel my leg.']], [
        { say: 'Help them up.', to: 'help' }, { say: 'Where is the blood?', to: 'blood' },
      ]),
      help: node([[a, 'Closer. A bit closer.'], [b, 'That\'s far enough. Nothing personal.']], [], [fight(b, me)]),
      blood: node([[a, '\u2026Told you we should have used some.'], [b, 'Forget it. This one isn\'t worth the trouble.']], [], [bond(a, me, { trust: -6, aggression: 8 }), bond(b, me, { trust: -6, aggression: 8 })]),
    },
  }) },
  { cast: 2, grim: true, write: ([a, b], [A, B], me) => ({
    title: 'Too loud', memory: `${A} and ${B} were arguing so loudly that it drew creatures to them.`,
    scene: {
      start: node([[a, 'You said this way was clear!'], [b, 'It WAS clear! Will you keep your voice down?'], [null, 'Behind them, something answers.']], [
        { say: 'Get down!', to: 'warn' }, { say: 'Say nothing.', to: 'quiet' },
      ]),
      warn: node([[b, 'Behind us! Move, MOVE!']], [], [bond(a, me, { trust: 10, attachment: 6 }), bond(b, me, { trust: 10, attachment: 6 }), ambush(a), ambush(b)]),
      quiet: node([[a, 'What was that?'], [b, 'You. You saw it coming, and you just stood there!']], [], [bond(b, me, { trust: -14, aggression: 8 }), ambush(a), ambush(b)]),
    },
  }) },
];

/** A day's worth of scenes without Claude. */
export function plotsFor(rng: Rng, minds: Mind[], names: (id: string) => string, player: string, places: EventPlace[], day: number): GameEvent[] {
  const out: GameEvent[] = [];
  if (!places.length) return out;
  // It gets worse: nothing deadly on the first day, and more of it every day after that, mostly later in the day.
  const grim = day < 2 ? 0 : day < 3 ? 1 : day < 5 ? 2 : 3;
  const plots = [...rng.shuffle(PLOTS.filter((p) => p.grim)).slice(0, grim), ...rng.shuffle(PLOTS.filter((p) => !p.grim)).slice(0, 4 - grim)];
  for (const p of plots) {
    // People who can't stand each other settle scores, and everyone else does the talking.
    let cast = rng.shuffle([...minds]).slice(0, p.cast).map((m) => m.id);
    const luck = rng.next();
    const { title } = p.write(cast, cast.map(names), player, luck);
    if (title === 'It ends here') {
      const foe = minds.flatMap((m) => Object.entries(m.bonds).filter(([id, b]) => id !== player && minds.some((o) => o.id === id) && (b.relation === 'hostile' || b.aggression > 50)).map(([id]) => [m.id, id]))[0];
      if (!foe || day < 2) continue;
      cast = foe;
    }
    if (cast.length < p.cast) continue;
    out.push({ ...p.write(cast, cast.map(names), player, luck), place: rng.pick(places), from: p.grim ? (day < 3 ? 1020 : day < 5 ? 840 : 660) : 0, until: 1440, cast, ...(p.grim ? { finds: true } : {}) });
  }
  return out;
}

/** Where everyone stands: in a small ring, somewhere open that the player can see. Null when there is no room. */
export function stageAt(from: Vec, n: number, open: (p: Vec) => boolean, clear: (a: Vec, b: Vec) => boolean, turn: number): { middle: Vec; spots: Vec[] } | null {
  for (const far of [190, 230, 160, 280]) {
    for (let k = 0; k < 16; k++) {
      const a = turn + (k * Math.PI) / 8;
      const middle = { x: from.x + Math.cos(a) * far, y: from.y + Math.sin(a) * far };
      const spots = n === 1 ? [middle] : Array.from({ length: n }, (_, i) => {
        const b = a + Math.PI / 2 + (i * Math.PI * 2) / n;
        return { x: middle.x + Math.cos(b) * 62, y: middle.y + Math.sin(b) * 62 };
      });
      if (open(middle) && clear(from, middle) && spots.every((s) => open(s) && clear(middle, s))) return { middle, spots };
    }
  }
  return null;
}
