// Scenes that happen around the player: how everybody is placed, and the ones the game makes up when Claude hasn't written any.
import type { Vec } from '../sim/geometry.ts';
import { BIOMES } from '../world/biomes.ts';
import type { Overworld } from '../world/overworld.ts';
import type { Rng } from '../world/rng.ts';
import type { EventNode, EventPlace, GameEvent, Mind, Result } from './mind.ts';
import { EVENT_PLACES, schedule } from './mind.ts';

const NEAR = 650; // how close to a building counts as being there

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

const node = (lines: [string | null, string][], options: EventNode['options'] = [], then: Result[] = []): EventNode => ({ lines: lines.map(([who, says]) => ({ who, says })), options, then });
const bond = (who: string, to: string, effect: Result['effect']): Result => ({ do: 'bond', who, to, effect });
const fight = (who: string, to: string): Result => ({ do: 'fight', who, to, effect: {} });
const kill = (who: string): Result => ({ do: 'kill', who, to: null, effect: {} });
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
      hide: node([[null, 'They shake hands and leave in different directions.']], [], [bond(a, b, { trust: 12, attachment: 8 }), bond(b, a, { trust: 12, attachment: 8 })]),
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
    const calm = node([[a, '\u2026Put yours down first.'], [b, 'Together. On three.'], [null, 'Neither of them counts. But both weapons come down.']], [], [bond(a, me, { trust: 14, attachment: 8 }), bond(b, me, { trust: 14, attachment: 8 }), bond(a, b, { aggression: -20 }), bond(b, a, { aggression: -20 })]);
    const burst = node([[b, 'Did you hear that? They\'re in on it!'], [a, 'That\'s it. That\'s IT!']], [], [bond(a, me, { trust: -8 }), fight(a, b)]);
    return {
      title: 'One wrong word', memory: `${A} and ${B} had weapons at each other's throats. Somebody had one chance to talk them down.`,
      scene: {
        start: { ...node([[null, `${A} and ${B} are a step apart, and neither of them blinks.`], [a, 'I heard you last night. I heard what you said about me.'], [b, 'You heard nothing. Lower it. Lower it, or I swear\u2026'], [null, 'There is time to say one thing.']], [
          { say: `${A}. Look at me, not at them.`, to: 'name' }, { say: 'Whoever moves first, I\'m on the other one\'s side.', to: 'gun' }, { say: 'If one of you dies here, he wins.', to: 'dead' },
        ]), drawn: [a, b] },
        name: right === 'name' ? calm : burst, gun: right === 'gun' ? calm : burst, dead: right === 'dead' ? calm : burst,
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

type GroupPlot = { least: number; other?: true; grim?: true; late?: true; write: (group: string[], names: (id: string) => string, me: string, other: string) => Plot };
const all = (group: string[], to: string, effect: Result['effect']) => group.filter((id) => id !== to).map((id) => bond(id, to, effect));
/** Everybody who hasn't had a line yet adds one, so that nobody only stands around. */
const chorus = (group: string[], used: number, lines: string[]): [string, string][] => group.slice(used).map((id, i) => [id, lines[i % lines.length]]);

const WITHIN = 0.1; // the share of group scenes without anybody from outside

/** Made-up scenes for the player and everybody travelling with them. */
const GROUP_PLOTS: GroupPlot[] = [
  { least: 2, write: ([a, b, ...rest], names, me) => ({
    title: 'Which way', memory: `${names(a)} and ${names(b)} argued about which way the group should go.`,
    scene: {
      start: node([[null, 'The group has come to a stop.'], [a, 'We go around. I don\'t like how quiet it is ahead.'], [b, 'Around takes an hour. We\'ll be out of water by then.'], ...chorus(rest, 0, ['Can we please decide before something finds us?', 'I don\'t care which way. I just don\'t want to stand here.', 'You two sound like my parents.'])], [
        { say: 'We go around.', to: 'a' }, { say: 'Straight ahead.', to: 'b' }, { say: 'You two sort it out. We\'re waiting.', to: 'wait' },
      ]),
      a: node([[a, 'Thank you.'], [b, 'Fine. But when we\'re thirsty, I\'ll remember whose idea it was.']], [], [bond(a, me, { trust: 7, attachment: 3 }), bond(b, me, { trust: -4 }), bond(b, a, { trust: -3, aggression: 4 })]),
      b: node([[b, 'Finally. Somebody with sense.'], [a, 'If something jumps out at us, I\'m standing behind you.']], [], [bond(b, me, { trust: 7, attachment: 3 }), bond(a, me, { trust: -4 }), bond(a, b, { trust: -3, aggression: 4 })]),
      wait: node([[a, 'Alright. Half and half. We go straight until the first strange noise.'], [b, '...I can live with that.']], [], [bond(a, b, { trust: 6, attachment: 4 }), bond(b, a, { trust: 6, attachment: 4 }), bond(a, me, { trust: -1 })]),
    },
  }) },
  { least: 1, write: ([a, ...rest], names, me) => ({
    title: 'A short break', memory: `The group stopped for a moment, and ${names(a)} talked about home.`,
    scene: {
      start: node([[null, `${names(a)} sits down without asking anybody, and takes off a shoe.`], [a, 'Two minutes. I\'ve had a stone in there since this morning.'], ...chorus(rest, 0, ['Two minutes sounds good.', 'I wasn\'t going to say it, but I\'m glad somebody did.', 'I\'ll keep an eye out. Sit.']), [a, 'At home I\'d be complaining about work right now. I\'d pay money to complain about work.']], [
        { say: 'What would you be complaining about?', to: 'ask' }, { say: 'Two minutes. Then we move.', to: 'move' },
      ]),
      ask: node([[a, 'My boss. The coffee. The chair that only goes down. It was all so stupid, and I\'d take it back in a second.'], [null, 'For a moment nobody is in a hurry.']], [], all([a, ...rest], me, { attachment: 7, trust: 4 })),
      move: node([[a, 'Yes, yes. I\'m coming.']], [], [bond(a, me, { trust: 2 })]),
    },
  }) },
  { least: 1, other: true, write: ([a, ...rest], names, me, x) => ({
    title: 'Somebody behind us', memory: `${names(x)} had been following the group, and got caught.`,
    scene: {
      start: node([[a, 'Don\'t turn around. Somebody has been behind us for a while.'], [null, `When you do, ${names(x)} is standing there with both hands where everybody can see them.`], [x, 'I wasn\'t going to do anything! I only thought that behind a group is safer than alone.'], ...chorus(rest, 0, ['That\'s what I would say, too.', 'They look half starved. Look at them.', 'How long have you been there?'])], [
        { say: 'You could have just said hello.', to: 'kind' }, { say: 'Turn around and walk. Now.', to: 'hard' }, { say: `${names(a)}, what do you think?`, to: 'ask' },
      ]),
      kind: node([[x, '...Hello.'], [a, 'I still don\'t like it. But fine.'], [x, 'I\'ll keep my distance. Thank you. I mean it.']], [], [bond(x, me, { trust: 14, attachment: 10 }), bond(a, me, { trust: -3 })]),
      hard: node([[x, 'Alright! Alright. I\'m going.'], [a, 'Better this way. We don\'t know what they wanted.']], [], [bond(x, me, { trust: -12, aggression: 8 }), bond(a, me, { trust: 5 })]),
      ask: node([[a, 'Me? I think if they wanted to hurt us, they\'ve had an hour to do it.'], [x, 'That\'s... yes. Exactly.']], [], [bond(a, me, { trust: 6, attachment: 5 }), bond(x, a, { trust: 12, attachment: 8 }), bond(x, me, { trust: 4 })]),
    },
  }) },
  { least: 2, write: ([a, b, ...rest], names, me) => ({
    title: 'One can left', memory: `${names(a)} had kept food from the group, and ${names(b)} found out.`,
    scene: {
      start: node([[b, `Is that a can in your jacket, ${names(a)}?`], [a, 'It\'s the last one. I was going to tell you all tonight.'], [b, 'Tonight. Sure.'], ...chorus(rest, 0, ['We said we would share. All of us said that.', 'Can we not do this over one can?', 'I would have hidden it, too. I\'m only being honest.'])], [
        { say: 'It\'s one can. Let it go.', to: 'calm' }, { say: 'We share, or this doesn\'t work.', to: 'share' }, { say: 'Keep it. You found it.', to: 'keep' },
      ]),
      calm: node([[b, 'It isn\'t about the can. But alright.'], [a, 'I should have said something. Sorry.']], [], [bond(a, me, { trust: 6, attachment: 4 }), bond(b, a, { trust: -4 })]),
      share: node([[a, 'You\'re right. Here. Everybody gets a spoonful.'], [null, 'It is cold, and it tastes of tin. Nobody leaves anything.']], [], [...all([b, ...rest], me, { trust: 6, attachment: 3 }), bond(a, me, { trust: -3 }), bond(b, a, { trust: 3 })]),
      keep: node([[a, 'I... thanks.'], [b, 'Good to know how this works.']], [], [bond(a, me, { trust: 10, attachment: 8 }), ...all([b, ...rest], me, { trust: -5 }), bond(b, a, { trust: -8, aggression: 6 })]),
    },
  }) },
  { least: 1, other: true, write: ([a, ...rest], names, me, x) => ({
    title: 'A fair trade', memory: `${names(x)} offered the group news about the others in return for company.`,
    scene: {
      start: node([[null, `${names(x)} is sitting by the way, as if they had been waiting for somebody.`], [x, 'I know where two of the others slept last night. I\'ll tell you, if I can walk with you for a bit. Only until I\'ve calmed down.'], [a, 'Calmed down from what?'], [x, 'I\'d rather not say.'], ...chorus(rest, 0, ['That is a strange way to ask for help.', 'I\'d like to hear the part they\'d rather not say.', 'They\'re shaking. Look at their hands.'])], [
        { say: 'Walk with us. You don\'t have to pay for it.', to: 'free' }, { say: 'First you tell us what happened.', to: 'press' }, { say: 'We don\'t need your news.', to: 'no' },
      ]),
      free: node([[x, '...I didn\'t think anybody here still said things like that.'], [a, 'Neither did I. Come on, then.'], [null, `${names(x)} walks beside you for a while, and then nods and goes their own way.`]], [], [bond(x, me, { trust: 14, attachment: 14 }), bond(a, me, { attachment: 4 })]),
      press: node([[x, 'I saw something in the fog that had my mother\'s voice. Are you happy now?'], [a, 'We shouldn\'t have asked.']], [], [bond(x, me, { trust: -4, attachment: 4 }), bond(a, x, { trust: 5, attachment: 8 })]),
      no: node([[x, 'Fine. Then you\'ll find out about them the hard way.'], [a, 'What did they mean by that?']], [], [bond(x, me, { trust: -9, attachment: -4 }), bond(a, me, { trust: -3 })]),
    },
  }) },
  { least: 1, other: true, write: ([a, ...rest], names, me, x) => ({
    title: 'Is this yours?', memory: `${names(x)} accused ${names(a)} of having taken something from their camp.`,
    scene: {
      start: node([[x, `You. ${names(a)}. You were at my camp this morning.`], [a, 'I was with them this morning. Ask anybody.'], [x, 'My blanket is gone, and there were footprints your size. Don\'t tell me I\'m imagining things.'], ...chorus(rest, 0, ['They were with us. The whole time. I think.', 'All this for a blanket?', 'Nights are cold. I would be angry, too.'])], [
        { say: `${names(a)} was with us. You have the wrong person.`, to: 'cover' }, { say: `${names(a)}, is there something you want to tell us?`, to: 'doubt' }, { say: 'We can help you look for it.', to: 'help' },
      ]),
      cover: node([[x, 'Of course you would say that.'], [a, 'Thanks. I mean it.']], [], [bond(a, me, { trust: 9, attachment: 7 }), bond(x, me, { trust: -9 }), bond(x, a, { trust: -12, aggression: 10 })]),
      doubt: node([[a, 'Seriously? You believe them over me?'], [x, 'At least one of you can think.']], [], [bond(a, me, { trust: -11, attachment: -4 }), bond(x, me, { trust: 8 })]),
      help: node([[null, 'It takes a while. The blanket is hanging in a bush, not thirty steps from where they slept. The wind had it.'], [x, '...I\'d like to go now, please.'], [a, 'Hey. It\'s alright. It could have been any of us.']], [], [bond(x, me, { trust: 12, attachment: 8 }), bond(x, a, { trust: 8, attachment: 5 }), bond(a, x, { trust: 4 })]),
    },
  }) },
  { least: 1, other: true, write: ([a, ...rest], names, me, x) => ({
    title: 'Too many of you', memory: `${names(x)} ran into the group and thought that they had come to kill them.`,
    scene: {
      start: { ...node([[null, `${names(x)} comes around a corner, sees all of you, and stops dead.`], [x, 'No. No, stay there. All of you. I know what a group that size is for.'], [a, 'We\'re only passing through.'], [x, 'That\'s what I would say if I had friends with me!'], ...chorus(rest, 0, ['Nobody make a sudden move.', 'Do we look that dangerous?', 'Easy. Easy.'])], [
        { say: 'Everybody, put your hands down and step back.', to: 'back' }, { say: 'If we wanted that, you\'d be dead already.', to: 'cold' }, { say: 'Go. Nobody will follow you.', to: 'go' },
      ]), drawn: [x] },
      back: node([[null, 'One after another, you all take a few steps back. It feels silly, and it works.'], [x, 'Okay. ...Okay. I\'m sorry. I haven\'t slept.']], [], [bond(x, me, { trust: 14, attachment: 7, aggression: -10 }), bond(a, me, { trust: 3 })]),
      cold: node([[x, 'I\'ll remember that you said that.'], [a, 'That could have gone better.']], [], [bond(x, me, { trust: -14, aggression: 14 }), bond(a, me, { trust: -4 })]),
      go: node([[null, `${names(x)} walks backwards until you can't make out their face anymore.`]], [], [bond(x, me, { trust: 5 })]),
    },
  }) },
  { least: 1, other: true, write: ([a, ...rest], names, me, x) => ({
    title: 'One of you', memory: `${names(x)} tried to talk ${names(a)} into leaving the group.`,
    scene: {
      start: node([[x, `${names(a)}! There you are. Can I talk to you? Alone?`], [a, 'You can say it in front of them.'], [x, 'Alright. Only four get out. Count the people standing around you, and then tell me who they are going to drop first.'], ...chorus(rest, 0, ['That\'s a nasty thing to say.', 'Is that what you think of us?', 'And who are you planning to drop?'])], [
        { say: 'Nobody here gets dropped.', to: 'promise' }, { say: `Let ${names(a)} answer that.`, to: 'let' }, { say: 'You should leave.', to: 'out' },
      ]),
      promise: node([[x, 'You can\'t promise that, and you know it.'], [a, 'Maybe not. I still liked hearing it.']], [], [bond(a, me, { trust: 8, attachment: 8 }), bond(x, me, { trust: -4 })]),
      let: node([[a, 'I\'ve counted, too. I do it every night. I\'m staying anyway.'], [x, 'Then I hope you\'re right about them.']], [], [bond(a, me, { trust: 6, attachment: 4 }), bond(x, a, { attachment: 5 }), bond(x, me, { trust: 3 })]),
      out: node([[x, 'I\'m going. But notice that nobody answered my question.'], [null, 'Nobody says anything for a while after that.']], [], [bond(x, me, { trust: -9, aggression: 6 }), bond(a, me, { trust: -5 })]),
    },
  }) },
  { least: 1, other: true, grim: true, write: ([a, ...rest], names, me, x) => ({
    title: 'Not alone', memory: `${names(x)} ran towards the group with creatures right behind them.`,
    scene: {
      start: node([[null, `Somebody is running towards you. It is ${names(x)}, and they aren't alone.`], [x, 'HELP! Please, they won\'t stop!'], [a, 'They\'re leading them straight to us!'], ...chorus(rest, 0, ['We can\'t just stand here!', 'Then we run, too. Now!', 'How many are there?'])], [
        { say: 'Get behind us!', to: 'save' }, { say: 'Turn around! Lead them away!', to: 'away' },
      ]),
      save: node([[x, 'Thank you, thank you, thank you...'], [a, 'Thank us when it\'s over!']], [], [bond(x, me, { trust: 16, attachment: 14 }), bond(a, me, { trust: -2 }), ambush(x)]),
      away: node([[x, 'Are you serious?! I can\'t! I can\'t run anymore!']], [], [bond(x, me, { trust: -22, aggression: 14 }), bond(a, me, { trust: -3 }), ambush(x)]),
    },
  }) },
  { least: 1, grim: true, write: ([a, ...rest], names, me) => ({
    title: 'They were waiting for us', memory: `Something ambushed the group, and it went for ${names(a)} first.`,
    scene: {
      start: node([[a, 'Stop. Did you hear that?'], ...chorus(rest, 0, ['Hear what?', 'I heard it, too.', 'Please tell me that was one of you.']), [null, 'It has gone completely silent. Then something moves, much closer than it should be.']], [
        { say: 'Stand together! Backs to each other!', to: 'close' }, { say: `${names(a)}, get behind me!`, to: 'shield' }, { say: 'Everybody run!', to: 'run' },
      ]),
      close: node([[a, 'I\'ve got your left side. Don\'t you dare step away!']], [], [...all([a, ...rest], me, { trust: 6, attachment: 3 }), ambush(a)]),
      shield: node([[a, 'You\'re out of your mind. ...Thank you.']], [], [bond(a, me, { trust: 12, attachment: 12 }), ambush(a)]),
      run: node([[a, 'Wait! WAIT FOR ME!']], [], [bond(a, me, { trust: -12, attachment: -4 }), ambush(a)]),
    },
  }) },
  { least: 2, grim: true, late: true, write: ([a, b, ...rest], names, me) => ({
    title: 'The ground gives way', memory: `The ground broke open under ${names(a)} and ${names(b)}.`,
    scene: {
      start: node([[null, `There is a sound like ice breaking. Then there is a crack in the ground, as deep as a house, and ${names(a)} and ${names(b)} are hanging from its edge.`], [a, 'Help! HELP! I can\'t hold on!'], [b, 'I\'m slipping! Please!'], ...chorus(rest, 0, ['It\'s still breaking! Get back!', 'I can\'t reach them!', 'Do something!'])], [
        { say: `[Grab ${names(a)}]`, to: 'a' }, { say: `[Grab ${names(b)}]`, to: 'b' }, { say: '[Try to hold both of them]', to: 'both' },
      ]),
      a: node([[a, 'I\'ve got you. I\'ve got you. Pull!'], [null, `When you look up again, ${names(b)} isn't there anymore.`], [a, '...They looked right at you. You know that, don\'t you?']], [], [bond(a, me, { trust: 18, attachment: 18 }), ...all(rest, me, { trust: -2 }), kill(b)]),
      b: node([[null, `You pull, and ${names(b)} comes up over the edge. Behind them a hand lets go.`], [b, `${names(a)}? ...${names(a)}!`]], [], [bond(b, me, { trust: 18, attachment: 18 }), ...all(rest, me, { trust: -2 }), kill(a)]),
      both: node([[null, 'For a moment you have both of them. Then the edge breaks under your knees.'], [b, 'You can\'t. Look at me. You can\'t hold us both.'], [null, `${names(b)} lets go before you can answer.`]], [], [bond(a, me, { trust: 14, attachment: 14 }), ...all(rest, me, { trust: 8, attachment: 6 }), kill(b)]),
    },
  }) },
];

/** How many scenes a day has, at least and at most. The fewer people are left, the player included, the quieter it gets. */
export const eventsFor = (alive: number): [number, number] => (alive >= 7 ? [4, 5] : alive === 6 ? [4, 4] : alive === 5 ? [3, 3] : alive === 4 ? [2, 2] : [1, 1]);

/** A day's worth of scenes without Claude. `group` is everybody who travels with the player. */
export function plotsFor(rng: Rng, everybody: Mind[], names: (id: string) => string, player: string, day: number, group: string[] = []): GameEvent[] {
  const minds = group.length ? everybody.filter((m) => !group.includes(m.id)) : everybody;
  const out: GameEvent[] = [];
  // It gets worse: nothing deadly on the first day, and more of it every day after that, mostly later in the day.
  const grim = day < 2 ? 0 : day < 3 ? 1 : day < 5 ? 2 : 3;
  const [least, most] = eventsFor(everybody.length + 1);
  const mean = least === 1 && grim ? Number(rng.chance(grim / 4)) : Math.min(grim, least - 1);
  const plots = [...rng.shuffle(PLOTS.filter((p) => p.grim && p.cast <= minds.length)).slice(0, mean), ...rng.shuffle(PLOTS.filter((p) => !p.grim && p.cast <= minds.length))]; // more than needed, because not every one of them fits everybody
  if (group.length) {
    // With a group, everything that happens today happens to all of them.
    const many = rng.int(least, most);
    plots.length = 0;
    const fits = rng.shuffle(GROUP_PLOTS.filter((p) => group.length >= p.least && (!p.other || minds.length) && (!p.grim || day > 1) && (!p.late || day >= 5)))
      .sort((x, y) => Number(!!y.late) - Number(!!x.late)); // late in the week, one of them costs somebody their life
    // Different people each time, and nobody who would rather attack than talk, as far as there is a choice.
    const calm = rng.shuffle([...minds]).sort((x, y) => Number(x.bonds[player]?.relation === 'hostile') - Number(y.bonds[player]?.relation === 'hostile'));
    for (let i = 0; i < many; i++) {
      const fatal = i === many - 1 && !!fits[0]?.late;
      const within = fatal || !minds.length || rng.chance(WITHIN);
      const at = Math.max(0, fits.findIndex((p) => !p.other === within && !!p.late === fatal));
      const [p] = fits.splice(at, 1);
      if (!p) break;
      const order = rng.shuffle([...group]);
      const other = p.other ? calm[i % calm.length].id : '';
      const hour = 570 + Math.round((i * 780) / many) + rng.int(0, 60);
      out.push({ ...p.write(order, names, player, other), from: p.grim ? Math.max(day < 5 ? 840 : 660, hour) : hour, cast: [...order, ...(other ? [other] : [])], group: [...group] });
    }
  }
  const alone: { e: GameEvent; grim: boolean }[] = [];
  for (const p of plots) {
    if (alone.length >= least) break;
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
    alone.push({ e: { ...p.write(cast, cast.map(names), player, luck), from: 0, cast }, grim: !!p.grim });
  }
  // Spread over the day, with the worst of it at the end.
  alone.sort((a, b) => Number(a.grim) - Number(b.grim)).forEach(({ e, grim: bad }, i, { length }) => {
    const hour = 570 + Math.round((i * 780) / length) + rng.int(0, 60);
    out.push({ ...e, from: bad ? Math.max(day < 3 ? 1020 : day < 5 ? 840 : 660, hour) : hour });
  });
  return schedule(out);
}

/** Where everyone stands: in a small ring, somewhere open that the player can see. Null when there is no room. */
export function stageAt(from: Vec, n: number, open: (p: Vec) => boolean, clear: (a: Vec, b: Vec) => boolean, turn: number): { middle: Vec; spots: Vec[] } | null {
  // Room for everybody. A crowd stands in two circles, or it wouldn't fit on the screen.
  const inner = n > 10 ? Math.round(n * 0.35) : 0;
  const outer = n - inner;
  const ring = Math.max(62, inner ? 150 : 0, outer * (inner ? 12 : 15));
  for (const far of [190, 230, 160, 280].map((d) => d + ring - 62)) {
    for (let k = 0; k < 16; k++) {
      const a = turn + (k * Math.PI) / 8;
      const middle = { x: from.x + Math.cos(a) * far, y: from.y + Math.sin(a) * far };
      const spots = n === 1 ? [middle] : Array.from({ length: n }, (_, i) => {
        const back = i >= inner; // whoever comes first has the most to say, and stands in front
        const b = a + Math.PI / 2 + ((back ? i - inner : i) * Math.PI * 2) / (back ? outer : inner);
        const r = back ? ring : ring / 2;
        return { x: middle.x + Math.cos(b) * r, y: middle.y + Math.sin(b) * r };
      });
      if (open(middle) && clear(from, middle) && spots.every((s) => open(s) && clear(middle, s))) return { middle, spots };
    }
  }
  return null;
}

/** Where there is no room for a circle, such as in a tunnel, they stand wherever they fit. */
export function squeeze(from: Vec, n: number, open: (p: Vec) => boolean, clear: (a: Vec, b: Vec) => boolean): { middle: Vec; spots: Vec[] } | null {
  const spots: Vec[] = [];
  for (const far of [70, 110, 150, 190, 230, 270]) {
    for (let k = 0; k < 24 && spots.length < n; k++) {
      const a = (k * Math.PI) / 12;
      const p = { x: from.x + Math.cos(a) * far, y: from.y + Math.sin(a) * far };
      if (spots.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 55) && open(p) && clear(from, p)) spots.push(p);
    }
  }
  if (spots.length < n) return null;
  return { spots, middle: { x: spots.reduce((t, p) => t + p.x, 0) / n, y: spots.reduce((t, p) => t + p.y, 0) / n } };
}
