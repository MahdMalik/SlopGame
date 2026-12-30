// The scene the game opens with: everybody wakes up, hears the rules and meets the others. Claude writes it together with the personalities.
import { SURVIVORS, hostsOf } from '../data/types.ts';
import type { Config } from '../data/types.ts';
import { readIntro } from './mind.ts';
import type { Camp, EventNode, Result } from './mind.ts';

/** Contestants are c1, c2 and so on, and whoever runs this is h1, h2 and so on. */
const codes = (config: Config) => new Map([...config.contestants.map((c, i): [string, string] => [`c${i + 1}`, c.id]), ...hostsOf(config).map((o, i): [string, string] => [`h${i + 1}`, o.id])]);

/** How many lines the scene should have, going by how many contestants can speak. A little more than a talk around the campfire. */
export const openingLength = (people: number): [number, number] => {
  const n = Math.min(8, Math.max(1, people));
  return [20 + n * 8, 30 + n * 10];
};

export function openingRules(config: Config, player: string | null): string {
  const all = codes(config);
  const codeOf = (id: string) => [...all].find(([, x]) => x === id)![0];
  const hosts = hostsOf(config);
  const speakers = config.contestants.filter((c) => c.id !== player);
  const me = config.contestants.find((c) => c.id === player);
  return `THE OPENING SCENE
The one thing you write that isn't about any day of the game: the scene it opens with, in "intro". It introduces the game and the people in it, so it should make a player curious about every one of them. Write it as a scene for a visual novel, around ${openingLength(speakers.length).join(' to ')} lines in total along any path.
Who runs this: ${hosts.map((o) => `${codeOf(o.id)} ${o.name}`).join(', ')}.${me ? ` The player is ${codeOf(me.id)} ${me.name}: ${me.description.trim() || 'no description'}` : ''}
- It begins as they come to in a clearing in the grasslands, all in the same place, with no idea how they got there. They take in where they are and who else is there. Only people who know each other from before, because they come from the same story, recognise each other.
- Then whoever runs this walks in. The game shows that with their first line, so nobody speaks about them as if they were there before that. They welcome everybody in their own way and explain the rules, and the others interrupt, protest, ask or go silent. By the end of it these are clear, and no other rules are made up: they have seven days to kill each other, until ${SURVIVORS} or fewer are left. Whoever is left may go down into the depths, the caves beneath this place, and that is where it ends. What happens if more are alive after day seven is left open, as a threat. Everybody starts with bare hands and has to find anything better. Keep the explanation to a fifth of the scene, and don't let them come back after it.
- The rest belongs to the contestants. The news sinks in, and they find out who they are dealing with. They say who they are when it comes up, each the way that person would: openly, reluctantly, boasting, joking, with a lie, or only because somebody asked. Don't go around the circle with one introduction after another, and let nobody recite their description. What somebody asks, notices or gets angry about says more.
- Towards the end it turns to what now. Some may want to stay together, others would rather go alone, look around first, or trust nobody here. That follows from who is standing there, and they don't have to agree. Let it settle somewhere definite, with everybody setting out to have a look at this place in the groups, pairs or alone that came out of it. The game itself starts right after, with everybody on their own feet and nobody bound to anything.
- Nearly everybody speaks, and most more than once. Whoever would stay silent in a moment like this may, but then the narration shows what they do instead.
- Nobody is attacked, hurt or killed yet, nobody has a weapon, and nobody has seen any of the creatures.
${me ? `- The player stands among them, and never speaks or acts by themself. The others can turn to them. Give the player 2 or 3 moments with "options": what they say about themself, how they take the news or somebody there, and what they mean to do now. The options lead to a few different lines and then come back together, so that the scene stays short enough to write.` : '- Nobody plays, somebody only watches. So there are no "options" that say anything. Write the scene as one node.'}`;
}

export function openingShape(config: Config, player: string | null): string {
  const all = codes(config);
  const c = [...all].filter(([code, id]) => code.startsWith('c') && id !== player).map(([code]) => code);
  const [a, b] = [c[0] ?? 'h1', c[1] ?? c[0] ?? 'h1'];
  const me = [...all].find(([, id]) => id === player)?.[0];
  return me ? `"intro":{"memory":"...","scene":{"start":{"lines":[[null,"..."],["${a}","..."],["h1","..."]],"options":[{"say":"...","to":"one"},{"say":"...","to":"two"}]},"one":{"lines":[["${b}","..."]],"then":[{"do":"bond","who":"${b}","to":"${me}","effect":{"trust":5}}],"options":[{"say":"...","to":"end"}]},"two":{"lines":[["${b}","..."]],"options":[{"say":"...","to":"end"}]},"end":{"lines":[["${a}","..."]],"then":[{"do":"leave","who":"${a}"}]}}},`
    : `"intro":{"memory":"...","scene":{"start":{"lines":[[null,"..."],["${a}","..."],["h1","..."]],"then":[{"do":"leave","who":"${a}"}]}}},`;
}

export const openingNotes = (player: string | null) => `- "intro" is the opening scene. "scene" is an object of named nodes, opening at "start". A node has "lines", a list of [who, what they say], in order. Use null as who for narration, which describes what can be seen. Each line is one thing said, normally under 300 characters.${player ? ' A node can have up to 4 "options", each with "say" (under 160 characters) and "to". A node without options ends the scene. The player never speaks in "lines".' : ''}
- "then" on a node lists what comes of it: "bond" changes how one contestant sees another (attachment, trust, guilt or aggression, from -12 to 12). It is a first impression, so use it sparingly. "leave" shows somebody walking off once the lines of that node are over, and they say nothing after it. Whoever runs this needs one too, on the node where they go. {"do":"recall","text":"..."} is one short sentence about something said there that everybody will still think about later, such as who agreed to stay together, naming the people. At most 4 along any path.
- "memory" is two or three sentences, using names, that all of them will remember about this: how they met and who set out with whom. Leave out what depends on the player's choices. That goes into "recall".
`;

/** Null when there is no scene in it that can be played. */
export function readOpening(v: unknown, config: Config, player: string | null): Camp | null {
  const all = codes(config);
  const who = (x: unknown) => (typeof x === 'string' ? all.get(x.trim().toLowerCase()) ?? null : null);
  return readIntro(v, [...all.values()], who, player);
}

/** The built-in version, for when Claude hasn't written one. */
export function plainOpening(config: Config, player: string | null): Camp {
  const host = hostsOf(config)[0];
  const crowd = config.contestants.filter((c) => c.id !== player);
  const at = (i: number) => crowd[i % Math.max(1, crowd.length)] ?? host;
  const say = (who: string | null, says: string) => ({ who, says });
  const node = (lines: EventNode['lines'], options: EventNode['options'] = [], then: Result[] = []): EventNode => ({ lines, options, then });
  const hello = [
    (n: string) => `I'm ${n}. I don't know what else to say. An hour ago I was at home.`,
    (n: string) => `${n}. And before anybody asks: no, I don't remember how I got here either.`,
    (n: string) => `My name is ${n}. I would rather not hurt anybody, if that is alright with the rest of you.`,
    (n: string) => `${n}. That's all you need to know for now.`,
  ];
  const lines = [
    say(null, `Grass. A grey sky. A ring of strangers, all getting to their feet at the same time${player ? ' as you' : ''}.`),
    say(at(0).id, 'Where... are we? Who are all these people?'),
    say(host.id, `Good morning, contestants! I am ${host.name}, and I have gone to a lot of trouble to collect all ${config.contestants.length} of you.`),
    say(host.id, 'Welcome to the battle royale. The rules are simple, so please try to keep up.'),
    say(host.id, `You have seven days to kill each other, until ${SURVIVORS} or fewer of you are left.`),
    say(at(1).id, 'Kill each other?! You can\'t be serious!'),
    say(host.id, 'Whoever is left may head down into the depths, the caves beneath this place. That is where this ends.'),
    say(host.id, `And if more than ${SURVIVORS} of you are still breathing after day seven? I'll... leave that to you to find out.`),
    say(host.id, 'You each get your fists. Anything better, you will have to find. Have fun!'),
    ...(crowd.length ? [say(null, 'For a while nobody moves.'), ...crowd.slice(0, 4).map((c, i) => say(c.id, hello[i](c.name)))] : []),
  ];
  const out = [say(null, 'One after another, everybody walks off to see what this place is.')];
  const leave = crowd.map((c): Result => ({ do: 'leave', who: c.id, to: null, effect: {} }));
  const memory = `Woke up in a clearing among strangers. ${host.name} told them that they have seven days to kill each other. Then everybody went off to look around.`;
  if (!player || !crowd.length) return { memory, scene: { start: node([...lines, ...out], [], leave) } };
  return { memory, scene: {
    start: node([...lines, say(at(2).id, 'So what do we do now?')], [{ say: 'We should help each other. Nobody has to die here.', to: 'together' }, { say: 'Look around first. We don\'t even know where we are.', to: 'look' }, { say: 'I\'m better off on my own.', to: 'alone' }]),
    together: node([say(at(2).id, 'I want to believe that. Let\'s see who still thinks so tonight.'), ...out], [], leave),
    look: node([say(at(2).id, 'That\'s the first sensible thing I\'ve heard today.'), ...out], [], leave),
    alone: node([say(at(2).id, 'Suit yourself. Just remember that everybody here heard you say it.'), ...out], [], leave),
  } };
}
