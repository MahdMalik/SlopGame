// The last scene of the game: Claude writes it once it is clear who is there, and it pauses for the fights and for the choice in the middle.
import { clockText } from '../data/types.ts';
import type { Character, Config } from '../data/types.ts';
import { isObj } from './mind.ts';
import type { Mind, SocietyState } from './mind.ts';
import { FILE, VOICE, aboutGame, codeOf, entrants, parse } from './letter.ts';
import { sheets, timeline } from './ending.ts';

export interface Said { who: string | null; text: string }
export const LEAPS = ['jump', 'stay', 'with'] as const;
/** with: they do whatever the player does. */
export type Leap = (typeof LEAPS)[number];
export interface AbyssScene { kind: 'abyss'; before: Said[]; choices: Record<string, Leap>; jump: Record<string, string>; stay: Record<string, string>; jumped: Said[]; stayed: Said[] }
export interface PlaneScene { kind: 'plane'; flight: Said[]; forest: Said[] }
export type LastScene = AbyssScene | PlaneScene;

/** Somebody who will fight somebody else as soon as the talking is over. */
export interface Duel { by: string; to: string }
export interface Abyss { how: 'truth' | 'parting' | 'boss' | 'dead'; hosts: Character[]; there: Mind[]; duels: Duel[] }

const hostCode = (i: number) => `h${i + 1}`;
const LINES = 'a list of [who, what they say] in the order they are spoken. "who" is a code, or null for narration, which describes what the player sees in one or two sentences';

const HOW: Record<Abyss['how'], string> = {
  truth: 'The people behind the game are waiting for whoever makes it down here. They are calm. They explain what this was: there is no prize, the world is ending anyway, fewer than thirty humans are left in it, and they wanted some fun before the end. When the talk is over they say goodbye and let themselves fall into the abyss, before the player chooses.',
  parting: 'The seven days are over, and something out of the clouds is shooting the place to pieces. The people behind the game are still here and have given up on it. When the talk is over they let themselves fall into the abyss, before the player chooses.',
  boss: 'Somebody called the thing in the clouds while the game was still running, and it has ruined everything for the people behind the game. They are furious. When the talk is over they attack, and everybody here has to get through them.',
  dead: 'It is long past the seventh day. The people behind the game are lying dead by the edge, and nothing here says what killed them. Nobody explains anything.',
};

const shared = (config: Config, state: SocietyState, player: string, alive: string[], day: number, minutes: number) => [
  `# WHO ENTERED\n${entrants(config, player)}`,
  `# WHERE THEY STAND NOW\nIt is day ${day}, ${clockText(minutes)}.\n\n${sheets(config, state, player, alive)}`,
  `# WHAT REALLY HAPPENED\nNot everybody knows all of this. What somebody knows is what they remember, and what they were there for.\n${timeline(state.log, player) || 'Hardly anything was written down.'}`,
  VOICE,
];
const CARE = `- Let it pay off what happened between these people all week: debts, lies, grudges, promises, and what they wanted here. The player never speaks by themself, so the others talk to them and about them.
- Only people who are present speak. The dead don't come back, and nobody new appears.
- Somebody whose goal comes true here, or can't come true anymore, should show that they know it.`;

export function askForAbyss(a: Abyss, state: SocietyState, config: Config, player: string, alive: string[], day: number, minutes: number): string {
  const label = (id: string) => `${codeOf(config, id)} ${config.contestants.find((c) => c.id === id)?.name ?? ''}`;
  const here = a.there.map((m) => codeOf(config, m.id));
  const some = here[0] ?? 'c2';
  return [
    `A battle royale video game has reached its last scene. You write it, and the game plays it, with the fights and the player's last choice in the middle.\n\n${aboutGame(config)}`,
    `# THE SITUATION
The player has reached the bottom of the depths: a huge dark chamber with an abyss in it that has no floor. Nobody knows where it leads. Jumping into it is the only way to leave this world, and staying means living out whatever is left of it.
${HOW[a.how]}
${a.hosts.length ? `The people behind the game: ${a.hosts.map((h, i) => `${hostCode(i)} ${h.name} (${h.description.trim() || 'no description'})`).join('; ')}.` : ''}
Contestants who are here besides the player: ${a.there.map((m) => `${label(m.id)}${m.withPlayer || m.party === player ? ' (came with the player)' : ' (got here on their own)'}`).join(', ') || 'nobody'}.
${a.duels.length ? `As soon as the first part is over, fights break out: ${a.duels.map((d) => `${label(d.by)} attacks ${label(d.to)}`).join('; ')}${a.how === 'boss' ? ', while the people behind the game attack everybody' : ''}. Build up to that.` : a.how === 'boss' ? 'As soon as the first part is over, the people behind the game attack everybody.' : 'Nobody here is about to attack anybody, so don\'t write a fight.'}
The game decides who survives the fights, so nobody is hurt or dies in anything you write. Lines of people who didn't make it are left out. Nothing may depend on a single person still being there.`,
    ...shared(config, state, player, alive, day, minutes),
    `# WHAT TO WRITE
- "before": what is said from the moment the player walks in until the fights or, without any, until the choice. 8 to 20 lines. ${LINES}.
- "choices": what each contestant here does in the end: "jump", "stay", or "with" for whoever does what the player does. Decide by who they are, what they want and what the week made of them.
- "jump": what each contestant here says when the player is about to jump, before it happens: somebody may come along, try to stop them, or not care. One to three sentences each, by code. It has to fit their choice.
- "stay": the same for when the player turns away from the edge.
- "jumped": the closing scene if the player jumped, 4 to 10 lines. Whoever stays behind is left at the edge. Don't show where the abyss leads, only what the fall is like.
- "stayed": the closing scene if the player stayed, 4 to 10 lines, with whoever jumps anyway, and whoever climbs back up with the player into a world that is ending.
${CARE}`,
    `${FILE('finale.json')}\n{"finale":"abyss","before":[["${a.hosts.length && a.how !== 'dead' ? 'h1' : some}","..."],[null,"..."]],"choices":{"${some}":"with"},"jump":{"${some}":"..."},"stay":{"${some}":"..."},"jumped":[[null,"..."]],"stayed":[[null,"..."]]}\n- ${here.length ? `"choices", "jump" and "stay" include exactly these: ${here.join(', ')}.` : 'Nobody else is here, so "choices", "jump" and "stay" stay empty.'}\n- Write compact JSON without indentation.`,
  ].join('\n\n');
}

export function askForFlight(aboard: Mind[], behind: Mind[], state: SocietyState, config: Config, player: string, alive: string[], day: number, minutes: number): string {
  const label = (id: string) => `${codeOf(config, id)} ${config.contestants.find((c) => c.id === id)?.name ?? ''}`;
  const list = (ids: Mind[]) => ids.map((m) => label(m.id)).join(', ') || 'nobody';
  return [
    `A battle royale video game has reached its last scene. You write it, and the game plays it.\n\n${aboutGame(config)}`,
    `# THE SITUATION
The player has just taken off in an old plane that was repaired here. On board besides them: ${list(aboard)}. Left behind alive: ${list(behind)}. Nobody on board ever finds out what becomes of those.
They fly away from the map, and there is nothing but dead white land below them, for hours, much longer than the fuel should last. No cities, no roads, no sea, and nobody on the radio. Then they come to a forest that nothing has ever touched, and land there. It is calm, and there is water and everything else one needs. It may be where they live for the rest of their lives. Nobody comes to explain anything: what happened to the world is a question they ask, and it stays open.`,
    ...shared(config, state, player, alive, day, minutes),
    `# WHAT TO WRITE
- "flight": from the moment the wheels leave the ground until somebody sees the forest, 8 to 18 lines. Relief at first, then what they left behind, then the white that doesn't end. ${LINES}.
- "forest": the landing and the first evening there, 8 to 18 lines, ending on a quiet note.
${CARE}${aboard.length ? '' : '\n- The player is alone, so most of it is narration.'}`,
    `${FILE('finale.json')}\n{"finale":"plane","flight":[["${aboard[0] ? codeOf(config, aboard[0].id) : 'c2'}","..."],[null,"..."]],"forest":[[null,"..."]]}\n- Write compact JSON without indentation.`,
  ].join('\n\n');
}

/** Reads what Claude wrote. Throws when it can't be used. */
export function readLast(text: string, want: LastScene['kind'], config: Config, hosts: Character[]): LastScene {
  const { raw } = parse(text);
  if (!isObj(raw) || raw.finale !== want) throw new Error(`The reply isn't the last scene ${want === 'abyss' ? 'at the abyss' : 'in the plane'}. Is it the right file or text?`);
  const who = (v: unknown): string | null | undefined => {
    if (v === null || v === '') return null;
    const n = typeof v === 'string' ? /^([ch])(\d+)$/i.exec(v.trim()) : null;
    return n ? (n[1].toLowerCase() === 'h' ? hosts : config.contestants)[Number(n[2]) - 1]?.id : undefined;
  };
  const lines = (v: unknown): Said[] => (Array.isArray(v) ? v : []).slice(0, 60).flatMap((l): Said[] => {
    if (!Array.isArray(l) || typeof l[1] !== 'string' || !l[1].trim()) return [];
    const id = who(l[0]);
    return id === undefined ? [] : [{ who: id, text: l[1].trim().slice(0, 1500) }];
  });
  const each = (v: unknown) => (isObj(v) ? Object.entries(v) : []).flatMap(([k, x]) => { const id = who(k); return id && typeof x === 'string' && x.trim() ? [[id, x.trim().slice(0, 800)] as const] : []; });
  if (want === 'plane') {
    const out: PlaneScene = { kind: 'plane', flight: lines(raw.flight), forest: lines(raw.forest) };
    if (!out.flight.length || !out.forest.length) throw new Error('A part of the scene is missing. Ask Claude for the whole file.');
    return out;
  }
  const out: AbyssScene = {
    kind: 'abyss', before: lines(raw.before), jumped: lines(raw.jumped), stayed: lines(raw.stayed), jump: Object.fromEntries(each(raw.jump)), stay: Object.fromEntries(each(raw.stay)),
    choices: Object.fromEntries(each(raw.choices).flatMap(([id, x]) => { const c = LEAPS.find((l) => l === x); return c ? [[id, c]] : []; })),
  };
  if (!out.before.length || !out.jumped.length || !out.stayed.length) throw new Error('A part of the scene is missing. Ask Claude for the whole file.');
  return out;
}

/** What somebody does at the edge when nobody has written it. */
export function leapOf(m: Mind, player: string): Leap {
  const b = m.bonds[player];
  if (m.withPlayer || (b && b.attachment >= 35 && b.relation !== 'hostile')) return 'with';
  return m.deep < 40 || (m.nerve ?? 50) >= 60 ? 'jump' : 'stay';
}

/** The scene without Claude. `opening` is what the hosts always say. */
export function plainAbyss(there: Mind[], player: string, opening: Said[], duels: Duel[], name: (id: string) => string): AbyssScene {
  const choices = Object.fromEntries(there.map((m) => [m.id, leapOf(m, player)]));
  const friends = there.filter((m) => !duels.some((d) => d.by === m.id));
  const before: Said[] = [
    ...(there.length ? [{ who: null, text: `You are not the only one who made it. ${there.map((m) => name(m.id)).join(', ').replace(/, ([^,]*)$/, ' and $1')} ${there.length > 1 ? 'are' : 'is'} here, too.` }] : []),
    ...opening,
    ...(friends[0] ? [{ who: friends[0].id, text: 'So that\'s it? That\'s what all of them died for?' }] : []),
    ...duels.slice(0, 3).map((d) => ({ who: d.by, text: `${d.to === player ? 'You' : name(d.to)}. I didn't come all the way down here to let you walk out.` })),
  ];
  return {
    kind: 'abyss', before, choices,
    jump: Object.fromEntries(there.map((m) => [m.id, choices[m.id] === 'with' ? 'Then I\'m going with you. Don\'t argue. Count to three, and we go.' : choices[m.id] === 'jump' ? 'I was going to, anyway. See you down there. Or not.' : (m.bonds[player]?.attachment ?? 0) >= 15 ? 'Wait, don\'t do it! You don\'t know what\'s down there. Nobody does!' : 'It\'s your life. I\'m staying where there is a floor.'])),
    stay: Object.fromEntries(there.map((m) => [m.id, choices[m.id] === 'with' ? 'Good. I didn\'t want to say it, but my knees have been shaking this whole time.' : choices[m.id] === 'jump' ? 'You\'re really going back up there? To what? No. I\'m done with this place.' : 'Yes. Let\'s go. I don\'t want to look at that hole any longer.'])),
    jumped: [{ who: null, text: 'The light above gets smaller, and then it is gone.' }, { who: null, text: 'There is no wind. After a while you can\'t tell whether you are falling at all. For the first time in days, nothing is chasing you.' }],
    stayed: [{ who: null, text: 'You turn your back to it, and nothing pulls at you. It is a long way up.' }, { who: null, text: 'At the top it is morning. There is almost nobody left, and almost nothing left to fight over. The sky still has a few days in it.' }],
  };
}

export function plainFlight(aboard: Mind[], behind: string[]): PlaneScene {
  const [a, b = a] = aboard;
  const say = (m: Mind | undefined, text: string): Said[] => (m ? [{ who: m.id, text }] : []);
  return {
    kind: 'plane',
    flight: [
      { who: null, text: 'The wheels leave the ground. You had forgotten how small a place can get.' },
      ...(behind.length ? [{ who: null, text: `Down there ${behind.length === 1 ? `${behind[0]} is running after you, and gets` : 'somebody is running after you, and they get'} smaller too.` }] : []),
      ...say(a, 'We\'re out. We\'re actually out. Don\'t say anything, just\u2026 don\'t say anything yet.'),
      { who: null, text: 'Then the white. Dead land from one edge of the world to the other, without a road, a light or a river.' },
      ...say(b, 'There should be a coast by now. Or a town. There has to be something.'),
      { who: null, text: 'The needle of the fuel gauge has been standing on empty since noon. The engine doesn\'t seem to know.' },
      ...say(a, 'What happened to everything?'),
      { who: null, text: 'Nobody has an answer. You stop looking down. And then there is a green line in front of you, where there can\'t be one.' },
    ],
    forest: [
      { who: null, text: 'You land in a meadow. When the engine stops, there are birds.' },
      ...say(b, 'Trees. Just trees. No one has ever been here, have they?'),
      { who: null, text: 'There is a stream, and it tastes of nothing but water. There are berries, and no tracks that you don\'t know.' },
      ...say(a, 'We could build something. Over there, where it\'s flat. I mean, if we\'re staying. Are we staying?'),
      { who: null, text: 'In the evening you make a fire, and nothing comes to look at it. You keep listening for a while longer. You will do that for years.' },
      { who: null, text: 'You never find out what happened to the world. But it is quiet here, and tomorrow there is a lot to do.' },
    ],
  };
}

