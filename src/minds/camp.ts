// The talk around the campfire at night: a prompt for Claude, the check of its reply, and a shorter built-in version.
import type { Config } from '../data/types.ts';
import type { Rng } from '../world/rng.ts';
import { FILE, PLACE, VOICE, changes, codeOf, entrants, idOf, parse, sheet, world } from './letter.ts';
import { isObj, readCamp } from './mind.ts';
import type { Camp, EventNode, Mind, Result, SocietyState, Wish } from './mind.ts';

export interface Party { members: Mind[]; leader: string; player: string }

/** A real reason to be at odds with somebody: what they did, open anger, or no trust left. Being strangers isn't one. */
interface Grievance { m: Mind; id: string; why: 'deed' | 'anger' | 'doubt'; weight: number }
export function grievances({ members, player }: Party): Grievance[] {
  return members.flatMap((m) => [player, ...members.map((o) => o.id)].flatMap((id): Grievance[] => {
    const b = m.bonds[id];
    if (!b || id === m.id) return [];
    const near = b.attachment * 0.4; // people forgive those they love a lot
    const saw = m.noticed.includes(`unjust:${id}`) && m.moral > 35;
    const why = b.guilt - near >= (saw ? 25 : 45) ? 'deed' : b.relation === 'hostile' || b.aggression - near >= 55 ? 'anger' : b.trust < 20 ? 'doubt' : null;
    return why ? [{ m, id, why, weight: b.guilt + b.aggression - b.trust - near }] : [];
  })).sort((x, y) => y.weight - x.weight);
}

const RULES = (leads: boolean, trouble: string[]) => `THE SCENE
It is the end of the day, and the group below has made camp. They sit around a small fire before they sleep. Write that talk as a scene for a visual novel: about 30 to 45 lines in total along any path, so that it takes 3 to 4 minutes to read.
- Everybody in the group speaks, more than once. They interrupt, disagree, joke, go quiet and come back to things. Somebody who has little to say says little.
- At least half of the scene is just people talking to each other: what happened to them today, who died, what this place does to them, who they were before, small things that have nothing to do with surviving, what they think of each other. What to do tomorrow gets half of it at most. It comes up on its own, usually later on, and it is a conversation too, not a meeting where one after another presents a proposal.
- They only know what is on their own sheet and what the others say out loud here. They may keep things to themselves, or lie.
- The player sits with them, and never speaks or acts by themself. Give the player 1 or 2 moments to choose something that matters, and perhaps 1 or 2 small ones where the options only change the next few lines and then come back together. Everything else is lines without options, so that the scene stays short enough to write.
- ${leads ? 'THE PLAYER LEADS this group. The others can suggest what could be done tomorrow. They don\'t have to agree with each other. These are only suggestions: the player can do whatever they like tomorrow, and nobody may write as if something had been promised or decided. The player can say which idea they like, or that they will see tomorrow.' : 'The leader is one of your characters. The others may try to influence what the leader decides for tomorrow, and the player can too. By the end the leader has settled on something concrete.'}
${trouble.length ? `- THERE IS TENSION, and these are the only reasons for it:
${trouble.join('\n')}
  Let it show as strongly as the numbers and memories on the sheets justify. It may stay at a remark, become an argument, or end with somebody walking out during or after the scene. Whoever speaks up says what it is really about. If two people can't go on together, the leader has to decide who stays and who goes. ${leads ? 'That is the player, so make it one of their choices.' : 'The leader may even decide that the player has to go.'} Nobody else has a reason to quarrel or leave.`
    : '- Nobody here holds anything serious against anybody else. So there is no big argument, no accusation, no ultimatum, and nobody leaves the group or threatens to. Don\'t invent a conflict to make the scene more exciting. Small disagreements, teasing, fear, grief and worries about what is coming are fine. A quiet, warm or sad evening is a good scene.'}`;

const SHAPE = (day: number, cast: string[], leader: string, player: string, leads: boolean) => `${FILE(`campfire-${day}.json`)}
{"campfire":${day},"memory":"...","scene":{"start":{"lines":[[null,"..."],["${cast[0]}","..."],["${cast[1] ?? cast[0]}","..."]],"options":[{"say":"...","to":"one"},{"say":"...","to":"two"}]},"one":{"lines":[["${cast[0]}","..."]],"options":[{"say":"...","to":"end"}]},"two":{"lines":[["${cast[0]}","..."]],"options":[{"say":"...","to":"end"}]},"end":{"lines":[["${cast[0]}","..."]]${leads ? '' : `,"then":[{"do":"plan","who":"${leader}","text":"..."}]`}}}}
- "scene" is an object of named nodes, opening at "start". A node has "lines", a list of [who, what they say], in order. Use null as who for narration, which describes what the player sees. Use at most 4 "options" per node, each with "say" (under 160 characters) and "to". A node without options ends the scene.
- "then" on a node lists what comes of it: {"do":"bond","who":"${cast[0]}","to":"${player}","effect":{"trust":10}} changes how somebody sees somebody else (attachment, trust, guilt or aggression, from -30 to 30). {"do":"leave","who":"${cast[0]}"} means they leave the group for good, and it can be ${player} when the others throw the player out. ${leads ? `{"do":"idea","who":"${cast[0]}","goal":"...","text":"..."} is what somebody suggests for tomorrow, in one sentence. Put it on the node where they bring it up. The game checks whether the player does it: that wins trust, and ignoring it costs some. "goal" is what the game looks for: "supplies" (find food), "weapon" (find a weapon), "explore" (go to new places), "tower" (get hold of its key, or get inside), "investigate" (examine a body), "recruit" (get somebody new to join), "peace" (attack nobody who didn\'t start it) or "hunt" (kill the person in "to"). At most one per person, only from people who are staying, and ideas that pull in different directions are good. {"do":"back","who":"${cast[0]}"} means the player has just said they like that person\'s idea. Breaking that hurts more than ignoring it. The player never has to back one.` : `{"do":"plan","who":"${leader}","text":"..."} is what the leader will do tomorrow, in one sentence. Every path should end with a plan.`}
- "memory" is one or two sentences that everybody here will remember about this night. Leave out anything that depends on the player's choices.
- Only these speak: ${cast.join(', ')}.
- Write compact JSON without indentation or line breaks.`;

export function writeCamp(state: SocietyState, config: Config, p: Party, day: number): string {
  const code = (id: string) => codeOf(config, id);
  const who = (id: string) => config.contestants.find((c) => c.id === id)!;
  const crimes = state.log.filter((e) => e.day === day - 1 && ['kill', 'betrayal', 'fight', 'peace'].includes(e.kind) && e.who[0] === p.player).map((e) => `- ${e.text}`);
  return [
    `You are writing one scene of a battle royale video game: the talk of a small group around their campfire. At most four people can leave this place alive after seven days, and all of them know it. Stay true to each character's description and to what they have been through.\n\n${PLACE}\n\n${VOICE}`,
    `# THE GAME\nIt is the night after day ${day - 1} of 7. ${state.alive ?? state.minds.length + 1} contestants are alive, and all of them know that number from a dream.${changes(state)} ${world(config)}`,
    `# EVERYONE WHO ENTERED\n${entrants(config, p.player)}`,
    `# THE GROUP\nLed by ${code(p.leader)} ${who(p.leader).name}${p.leader === p.player ? ', the player' : ''}. In it: ${p.members.map((m) => code(m.id)).join(', ')} and the player.\nThe player, ${who(p.player).name}: ${who(p.player).description.trim() || 'no description'}${crimes.length ? `\nWhat the player did today. The others only know about it if it is on their own sheet:\n${crimes.join('\n')}` : ''}\n\n${p.members.map((m) => sheet(m, who(m.id), config, state)).join('\n\n')}`,
    RULES(p.leader === p.player, grievances(p).slice(0, 5).map((g) => `  - ${code(g.m.id)} ${{ deed: 'can\'t get past what they know or believe about', anger: 'is openly angry with', doubt: 'has no trust left in' }[g.why]} ${code(g.id)}.`)), SHAPE(day, p.members.map((m) => code(m.id)), code(p.leader), code(p.player), p.leader === p.player),
  ].join('\n\n');
}

/** Throws with a message for the player when the reply can't be used. */
export function readCampReply(text: string, config: Config, p: Party, day: number): Camp {
  const { raw } = parse(text);
  if (!isObj(raw) || raw.campfire === undefined) throw new Error('That isn\'t a campfire scene. Is it the right file or text?');
  if (raw.campfire !== day) throw new Error(`That campfire scene is for ${typeof raw.campfire === 'number' ? `the night before day ${raw.campfire}` : 'an unknown night'}. This is the night before day ${day}.`);
  const camp = readCamp(raw, p.members.map((m) => m.id), idOf(config), p.player);
  if (!camp) throw new Error('There is no scene in that reply. Ask Claude to send it again.');
  return camp;
}

/** A shorter talk for the nights without Claude, made from what really happened. */
export function plainCamp(state: SocietyState, p: Party, day: number, name: (id: string) => string, nerve: (m: Mind) => number, rng: Rng): Camp {
  const { members, leader, player } = p;
  const pick = <T>(list: readonly T[]) => rng.pick([...list]);
  const lead = members.find((m) => m.id === leader) ?? null;
  const say = (who: string | null, says: string) => ({ who, says });
  const node = (lines: EventNode['lines'], options: EventNode['options'] = [], then: Result[] = []): EventNode => ({ lines, options, then });
  const speaker = (i: number) => members[i % members.length];
  const open: EventNode['lines'] = [say(null, pick(['The fire has burned down to a glow. Everybody is tired, and nobody is asleep.', 'You found enough dry wood for a small fire. For a while nobody says anything.', 'Somebody got a fire going. The dark behind it feels very close.']))];
  const [a, b] = [speaker(0), speaker(1)];
  const left = state.alive ?? state.minds.length + 1;
  const dead = [...new Set(members.flatMap((m) => m.dead))].filter((id) => state.bodies.some((x) => x.id === id && x.day === day - 1));
  if (dead.length) {
    const teller = members.find((m) => m.dead.includes(dead[0]))!;
    open.push(say(teller.id, `I keep thinking about ${name(dead[0])}.${teller.cases.some((c) => c.victim === dead[0]) ? ' That wasn\'t one of those creatures. A person did that.' : ''}`));
    const other = members.find((m) => m !== teller);
    if (other) open.push(say(other.id, other.dead.includes(dead[0]) ? 'So do I. Yesterday they were walking around, same as us.' : `Wait. ${name(dead[0])} is dead? When were you going to tell me?`));
  } else open.push(say(a.id, pick(['Quiet day. I don\'t trust quiet days.', 'I kept waiting for something to jump out at us the whole way here.'])));
  open.push(say(b.id, left > 4 ? `He says there are ${left} of us left. Only four get out. I can do that sum, and I wish I couldn't.` : `${left} of us. That's few enough. It could be over soon.`));
  if (members.length > 2) open.push(say(speaker(2).id, pick(['Can we not count people tonight? Please?', 'There are enough of us around this fire that somebody has to say it. This can\'t all work out.'])));
  const worn = [...members].sort((x, y) => x.mind - y.mind)[0];
  if (worn.mind < 60) open.push(say(worn.id, 'I haven\'t slept properly in days. Every time I close my eyes I hear something moving out there.'));
  if (state.omens.some((o) => o.what === 'dead_zone')) open.push(say(a.id, 'The white is still growing. We can\'t stay here much longer.'));
  open.push(say(null, `${name(b.id)} pokes at the fire, then looks at you.`), say(b.id, pick(['And you? You\'ve been quiet. How are you holding up?', 'You haven\'t said much. Are you alright?'])));

  const scene: Camp['scene'] = {
    start: node(open, [{ say: 'I\'m tired. But I\'m glad you\'re here.', to: 'warm' }, { say: 'Don\'t worry about me.', to: 'cool' }]),
    warm: node([say(b.id, nerve(b) < 45 ? 'Me too. I don\'t think I\'d still be here on my own.' : 'Don\'t get sentimental on me. ...Same here.'), say(null, 'Nobody says it, but everybody moves a little closer to the fire.')], [{ say: '(Go on)', to: 'chat' }], members.map((m): Result => ({ do: 'bond', who: m.id, to: player, effect: { attachment: 5, trust: 3 } }))),
    cool: node([say(b.id, 'Somebody has to. But fine, I won\'t ask again tonight.')], [{ say: '(Go on)', to: 'chat' }]),
  };

  // Just talking. What they say depends on who starts it.
  const talks: [string, string, string][] = [
    ['I keep trying to remember what I had for breakfast on the last normal day. I can\'t. Isn\'t that stupid?', 'No. I keep thinking about my own bed. Just the bed. That\'s all I want.', 'For a while, everybody thinks of something small that they miss.'],
    ['Do you hear that? No birds. There are never any birds here.', 'Thanks. Now that\'s all I\'m going to notice.', 'You all listen for a moment. There really is nothing.'],
    ['Do you think somebody out there is looking for us?', 'I like to think so. I don\'t say it out loud much, because then I start doing the maths.', 'Nobody has a better answer.'],
    ['If we get out, nobody is going to believe a word of this.', 'Good. I\'m not planning to tell anybody.', 'It isn\'t very funny, but somebody laughs anyway.'],
    ['My feet hurt so much that I\'ve stopped being scared of anything else.', 'Take your shoes off, then. Not that close to the fire!', 'It is the most normal thing anybody has said all day.'],
    ['I used to hate camping, you know.', 'And now?', 'The look on their face is answer enough.'],
  ];
  const chat = rng.shuffle([...talks]).slice(0, 2).flatMap(([first, reply, end], i) => {
    const [x, y] = [speaker(i + 2), speaker(i + 3)];
    return x === y ? [say(x.id, first), say(null, end)] : [say(x.id, first), say(y.id, reply), say(null, end)];
  });
  scene.chat = node(chat, [{ say: '(Go on)', to: 'after' }]);

  // Whoever has had enough of somebody says so here. Without a real reason, nobody does.
  const sour = grievances(p)[0];
  const wishes: [string, string, Wish][] = [
    ...(members.some((m) => m.food < 45 && !m.foods) ? [['We need food. I can\'t think straight anymore.', 'look for food and water first', 'supplies'] as [string, string, Wish]] : []),
    ...(members.some((m) => m.slots.every((s) => s.id === 'fists') && m.taste[0] !== 'fists') ? [['Some of us are still walking around with nothing in our hands. That has to change.', 'find weapons for everybody', 'weapon'] as [string, string, Wish]] : []),
    ...(!state.tower ? [['I want to know what\'s at the top of that tower. If there\'s a way out, somebody made sure it was locked.', 'find a way into the tower', 'tower'] as [string, string, Wish]] : []),
    ['We keep our heads down and stay away from the others. Let them do it to each other.', 'stay out of sight and leave the others alone', 'peace'],
    ['We should go and look around. Somebody has to know more than we do.', 'explore, and talk to whoever they meet', 'explore'],
  ];
  const ideas = wishes.slice(0, 2);
  const plan = (text: string): Result => ({ do: 'plan', who: leader, to: null, effect: {}, text: `Tomorrow the group will ${text}.` });

  if (sour) {
    const { m, id, why } = sour;
    const target = id === player ? 'you' : name(id);
    const accused = members.find((o) => o.id === id);
    const quarrel = [say(m.id, why === 'deed' ? (id === player ? 'No. I can\'t sit here and pretend. I know what you did, and I can\'t stop thinking about it.' : `I can't do this. I can't sleep next to ${target}. Not after what I know.`)
      : why === 'anger' ? (id === player ? 'I\'m sick of pretending that we get along. We don\'t.' : `I've had enough of ${target}. I'm not going to smile about it anymore.`)
        : id === player ? 'I have to be honest. I don\'t trust you anymore. Not at all.' : `I have to be honest. I don't trust ${target} anymore. Not at all.`),
      ...(accused ? [say(accused.id, 'If you have something to say, say it to my face.')] : []), say(null, 'The fire cracks. Nobody else says a word.')];
    if (id === leader) {
      scene.after = node([...quarrel, say(m.id, pick(['I\'m leaving. Don\'t follow me.', 'I\'ll take my chances alone. That tells you something, doesn\'t it?'])), say(null, `${name(m.id)} takes their things and walks into the dark.`)], [{ say: '(Go on)', to: 'plan' }], [{ do: 'leave', who: m.id, to: null, effect: {} }]);
    } else if (leader === player) {
      scene.after = node([...quarrel, say(m.id, `You lead this group. So it's up to you. It's ${target} or me.`)], [{ say: `${target} has to go.`, to: 'out' }, { say: `Then you should go, ${name(m.id)}.`, to: 'go' }, { say: 'Nobody goes. We need each other.', to: 'stay' }]);
      scene.out = node([say(id, 'Really? After all that? ...Fine. I hope it was worth it.'), say(null, `${target} doesn't look back.`)], [{ say: '(Go on)', to: 'plan' }], [{ do: 'leave', who: id, to: null, effect: {} }, { do: 'bond', who: m.id, to: player, effect: { trust: 12 } }, { do: 'bond', who: id, to: player, effect: { trust: -25, aggression: 15 } }]);
      scene.go = node([say(m.id, 'So that\'s how it is. Remember this when it\'s your turn.')], [{ say: '(Go on)', to: 'plan' }], [{ do: 'leave', who: m.id, to: null, effect: {} }, { do: 'bond', who: m.id, to: player, effect: { trust: -20, aggression: 10 } }]);
      scene.stay = node([say(m.id, 'One more night. But I\'m sleeping with one eye open.'), ...(accused ? [say(accused.id, 'That makes two of us.')] : [])], [{ say: '(Go on)', to: 'plan' }], [{ do: 'bond', who: m.id, to: player, effect: { trust: -6 } }]);
    } else {
      // A contestant leads, and picks whoever means more to them.
      const worth = (x: string) => (x === m.id ? lead!.bonds[m.id] : lead!.bonds[x]);
      const value = (x: string) => (worth(x) ? worth(x).trust + worth(x).attachment - worth(x).guilt : 0);
      const loser = m === lead ? id : value(id) < value(m.id) ? id : m.id;
      const gone = loser === player ? 'You' : name(loser);
      scene.after = node([...quarrel, say(leader, m === lead ? `${id === player ? 'You' : target} can't stay. I've made up my mind.` : loser === player ? 'I\'m sorry. I can\'t keep this group together with you in it. You have to go.' : `${gone}, it's better if you go. I don't like it either.`),
        ...(loser === player ? [say(null, 'You take your things. Nobody stops you.')] : [say(loser, 'Unbelievable.'), say(null, `${gone} walks off without another word.`)])], loser === player ? [] : [{ say: '(Go on)', to: 'plan' }], [{ do: 'leave', who: loser, to: null, effect: {} }]);
    }
  }
  scene.after ??= node([say(a.id, pick(['So. What do we do when the sun comes up?', 'Alright. We need a plan. I\'m not walking around blind again.']))], [{ say: '(Go on)', to: 'plan' }]);
  // Only those who are certain to still be there talk about tomorrow.
  const stay = members.filter((m) => m.id === leader || (m !== sour?.m && m.id !== sour?.id));
  if (leader === player) ideas.length = Math.min(ideas.length, Math.max(1, stay.length)); // one idea each
  const voice = (i: number) => (stay.length ? stay[i % stay.length].id : null);
  const voices = ideas.flatMap(([text], i) => (voice(i + 1) ? [say(voice(i + 1), text)] : []));
  if (leader === player) {
    scene.plan = node([...voices, stay.length ? say(voice(0), 'Just ideas. It\'s your call, and you can still change your mind tomorrow.') : say(null, 'That leaves the question of tomorrow. It is up to you.')], [...ideas.map(([, text], i) => ({ say: `I like the idea to ${text.replace('they meet', 'we meet')}.`, to: `do${i}` })), { say: 'We\'ll see tomorrow.', to: 'open' }], ideas.flatMap(([, text, goal], i): Result[] => (stay.length > i ? [{ do: 'idea', who: voice(i + 1)!, to: null, effect: {}, goal, text: `${text[0].toUpperCase()}${text.slice(1).replace('they meet', 'we meet')}.` }] : [])));
    scene.open = node([...(stay.length ? [say(voice(0), 'Fair enough. We\'re with you either way.')] : []), say(null, 'One after another they lie down. Somebody keeps the fire going.')]);
    ideas.forEach(([, text], i) => { scene[`do${i}`] = node([...(stay.length ? [say(voice(i + 1), 'Good. That\'s what I would do.')] : []), say(null, 'One after another they lie down. Somebody keeps the fire going.')], [], stay.length > i ? [{ do: 'back', who: voice(i + 1)!, to: null, effect: {} }, { do: 'bond', who: voice(i + 1)!, to: player, effect: { trust: 3 } }] : []); });
  } else {
    const [mine, theirs] = ideas;
    scene.plan = node([...voices.filter((v) => v.who !== leader), say(leader, 'I\'ve heard you. What do you think?')], [mine, theirs].map(([, text], i) => ({ say: `I think we should ${text.replace('they meet', 'we meet')}.`, to: `do${i}` })));
    ideas.forEach(([, text], i) => { scene[`do${i}`] = node([say(leader, `Alright. Tomorrow we ${text.replace('they meet', 'we meet')}. Get some sleep.`), say(null, 'One after another they lie down. Somebody keeps the fire going.')], [], [plan(text)]); });
  }
  return { memory: `The group sat around a campfire and talked about ${dead.length ? `the death of ${name(dead[0])} and ` : ''}what to do next.`, scene };
}
