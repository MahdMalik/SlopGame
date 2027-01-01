// The talk around the campfire at night: a prompt for Claude, the check of its reply, and a shorter built-in version.
import { clockText } from '../data/types.ts';
import type { Config } from '../data/types.ts';
import { Rng } from '../world/rng.ts';
import { captives } from './crow.ts';
import { FILE, PLACE, VOICE, changes, codeOf, entrants, idOf, parse, sheet, world } from './letter.ts';
import { isObj, readCamp, serves } from './mind.ts';
import { REASONS, excuse } from './party.ts';
import { TOWER } from './quest.ts';
import type { TowerStep } from './quest.ts';
import type { Verdict } from './party.ts';
import type { Camp, EventNode, Mind, Result, SocietyState, Wish } from './mind.ts';

/** `restless` is who may want to go their own way tonight, without a quarrel, and `reasons` is why. `passing` are those among them who only came along because there is a way out. */
interface Party { members: Mind[]; leader: string; player: string; restless?: string[]; passing?: string[]; reasons?: Record<string, Verdict>; tower?: TowerStep }

/** Everybody who isn't at the fire and whom nobody here knows to be dead, and how many of them must be, going by the number in the dream. */
function absent(state: SocietyState, { members, player }: Party): { ids: string[]; lost: number } {
  const here = [player, ...members.map((m) => m.id)];
  const ids = [...new Set(members.flatMap((m) => Object.keys(m.bonds)))].filter((id) => !here.includes(id) && !members.some((m) => m.dead.includes(id)));
  return { ids, lost: state.alive === null ? 0 : Math.max(0, Math.min(ids.length, ids.length + here.length - state.alive)) };
}

/** A real reason to be at odds with somebody: what they did, open anger, somebody who died in their care, or no trust left. Being strangers isn't one. */
interface Grievance { m: Mind; id: string; why: 'deed' | 'anger' | 'neglect' | 'doubt'; weight: number }
export function grievances({ members, player }: Party): Grievance[] {
  return members.flatMap((m) => [player, ...members.map((o) => o.id)].flatMap((id): Grievance[] => {
    const b = m.bonds[id];
    if (!b || id === m.id) return [];
    const near = b.attachment * 0.4; // people forgive those they love a lot
    const saw = m.noticed.includes(`unjust:${id}`) && m.moral > 35;
    const why = b.guilt - near >= (saw ? 25 : 45) ? 'deed' : b.relation === 'hostile' || b.aggression - near >= 55 ? 'anger' : m.noticed.includes(`neglect:${id}`) && b.trust + near < 75 ? 'neglect' : b.trust < 12 ? 'doubt' : null;
    return why ? [{ m, id, why, weight: b.guilt + b.aggression - b.trust - near }] : [];
  })).sort((x, y) => y.weight - x.weight);
}

/** Whether there is anything the player could say tonight to settle something. Half the time there isn't. The same answer all night. */
const mendable = (p: Party, day: number, what: string) => new Rng(day, `mend:${what}:${p.members.map((m) => m.id).sort().join()}`).chance(0.5);

/** What can start a quarrel at the fire. That somebody who only came for the way out trusts nobody is no news. */
const quarrels = (p: Party) => grievances(p).filter((g) => !(g.why === 'doubt' && p.passing?.includes(g.m.id)));

/** How many lines a talk should have. More people have more to say. */
export const lengthOf = (members: number): [number, number] => {
  const n = Math.min(6, Math.max(1, members));
  return [22 + n * 9, 32 + n * 12];
};

const RULES = (leads: boolean, trouble: string[], members: number, restless: string[], lost: number, fresh: boolean, passing: string[], leaving: string[], open: string[], shut: string[], talk: boolean) => `THE SCENE
It is the end of the day, and the group below has made camp. They sit around a small fire before they sleep. Write that talk as a scene for a visual novel: around ${lengthOf(members).join(' to ')} lines in total along any path, because ${members > 1 ? `${members} people besides the player sit here` : 'only one person sits here with the player'}.
- Let the talk end when it is over, not when the lines are used up. Whatever somebody brings up gets an answer, a reaction or a silence that means something, and nothing important is left hanging in the middle. Then it winds down the way such an evening does. If everything has been said earlier, end it earlier: don't repeat what was said, don't go around in circles, and don't add small talk only to fill it.
- Everybody in the group speaks, ${members > 7 ? 'at least once. With this many people, most of the talk belongs to the few who have the most to say tonight, and the others throw in a remark. They' : 'more than once. They'} interrupt, disagree, joke, go quiet and come back to things. Somebody who has little to say says little.
- At least half of the scene is just people talking to each other: what happened to them today, who died, what this place does to them, who they were before, small things that have nothing to do with surviving, what they think of each other. What to do tomorrow gets half of it at most. It comes up on its own, usually later on, and it is a conversation too, not a meeting where one after another presents a proposal.
- They only know what is on their own sheet and what the others say out loud here. They may keep things to themselves, or lie.
- Only the group sits here. Everybody under "WHO ISN'T HERE" is somewhere else, and nobody knows where. They aren't asleep nearby, they don't turn up, and nobody talks as if they had come along.
${lost ? `- SOMEBODY HAS DIED, AND NOBODY HERE KNOWS WHO. They have all heard the number in the dream, they can see who sits here, and "WHO ISN'T HERE" says who that leaves. It is on their minds, and early in the scene they work it out together as far as it goes. Whoever was close to one of those people, or travelled with them, takes it hardest and won't let it go. They ask the others, the player included, who saw them last, what happened then and who could have done it. The others answer from their own sheets, and may suspect somebody. Nobody states a guess as a fact. If finding out matters to them, it belongs in the plan for tomorrow, starting with whoever out there might know.
` : ''}${fresh ? `- Somebody they know about died today. Whoever travelled with that person or was close to them doesn't just report it. They talk about who that was to them, how it came to this and what they could have done, and it hurts or angers or frightens them, also when the dead one had attacked first. A former companion turning on the group is a shock of its own. Whoever hadn't heard about it yet reacts to the news.
` : ''}- They sit here at the end of the day they planned last night, so what became of those plans comes up. "WHAT BECAME OF TODAY'S PLANS" says what was tried, what worked and what didn't. Let them talk about it the way people do after a long day: what they are glad about, whose fault they think it was, what they make of whoever turned them down, whether it is worth trying again. It has to match what is written there. If nothing was planned or tried, they don't pretend otherwise.
- What a sheet lists under "Has already told the player", and everything under "WHAT THE PLAYER ALREADY KNOWS", is known to the player. Whoever told the player remembers doing so. Nobody reveals it again as if it were new, and nobody acts surprised that the player knows it. They can build on it. The others in the group may not have heard it yet, and for them it can still be news.
- The player sits with them, and never speaks or acts by themself. Give the player 1 or 2 moments to choose something that matters, and perhaps 1 or 2 small ones where the options only change the next few lines and then come back together. Everything else is lines without options, so that the scene stays short enough to write.
- ${leads ? 'THE PLAYER LEADS this group. The others can suggest what could be done tomorrow. They don\'t have to agree with each other. These are only suggestions: the player can do whatever they like tomorrow, and nobody may write as if something had been promised or decided. The player can say which idea they like, or that they will see tomorrow.' : 'The leader is one of your characters. The others may try to influence what the leader decides for tomorrow, and the player can too. By the end the leader has settled on something concrete.'}
${restless.length ? `- ${restless.join(' and ')} ${restless.length > 1 ? 'have' : 'has'} been thinking about going off alone from tomorrow on. What is behind it is written there, and it is about what being in this group does for what they want here, not about a quarrel. Let them bring it up in their own way: openly, or with an excuse if the real reason is one they would rather keep to themselves. The others react to it as people who will miss them, or who are worried. ${open.length ? `For ${open.join(' and ')}, give the player a real choice to let them go or to talk them out of it. Whether that works depends on who they are, on how close they are to the player and on whether what the player says does something about the reason, so not every attempt should.` : ''}${shut.length ? ` ${shut.join(' and ')} ${shut.length > 1 ? 'have' : 'has'} decided already. The player can ask, argue or say goodbye, but nothing changes it, and they leave along every path.` : ''} If they leave, it is on good terms: they say goodbye, and meeting again later would be welcome. Use "friendly":true for that.
` : ''}${passing.length ? `- ${passing.join(' and ')} joined this group only because there is a way out now, without trusting the player: being with others seemed better than being alone. This is the elephant in the room, so it is talked about tonight, honestly or in a roundabout way, whatever suits them. The others have their own opinion about having them here, going by their sheets.${leaving.length ? ` ${leaving.join(' and ')} ${leaving.length > 1 ? 'wonder' : 'wonders'} whether staying is still worth it. Give the player a real choice to win them over or to let them go. Whether they stay depends on who they are and on what the player says. If they go, use {"do":"leave"}, with "friendly":true if they part on good terms.` : ' They stay for now, and don\'t leave tonight.'}
` : ''}${trouble.length ? `- THERE IS TENSION, and these are the only reasons for it:
${trouble.join('\n')}
  ${talk ? 'The player gets one option tonight that could settle it with both of them still there. It only works if it speaks to the real reason.' : 'There is no option tonight that settles it with everybody staying.'} Let it show as strongly as the numbers and memories on the sheets justify. It may stay at a remark, become an argument, or end with somebody walking out during or after the scene. Whoever speaks up says what it is really about. If two people can't go on together, the leader has to decide who stays and who goes. ${leads ? 'That is the player, so make it one of their choices.' : 'The leader may even decide that the player has to go.'} Nobody else has a reason to quarrel${restless.length || leaving.length ? '' : ' or leave'}.`
    : `- Nobody here holds anything serious against anybody else. So there is no big argument, no accusation, no ultimatum, and nobody ${restless.length || leaving.length ? 'else ' : ''}leaves the group or threatens to. Don't invent a conflict to make the scene more exciting. Small disagreements, teasing, fear, grief and worries about what is coming are fine. A quiet, warm or sad evening is a good scene.`}`;

const SHAPE = (day: number, cast: string[], leader: string, player: string, leads: boolean, tower?: TowerStep) => `${FILE(`campfire-${day}.json`)}
{"campfire":${day},"memory":"...","scene":{"start":{"lines":[[null,"..."],["${cast[0]}","..."],["${cast[1] ?? cast[0]}","..."]],"options":[{"say":"...","to":"one"},{"say":"...","to":"two"}]},"one":{"lines":[["${cast[0]}","..."]],"options":[{"say":"...","to":"end"}]},"two":{"lines":[["${cast[0]}","..."]],"options":[{"say":"...","to":"end"}]},"end":{"lines":[["${cast[0]}","..."]]${leads ? '' : `,"then":[{"do":"plan","who":"${leader}","text":"..."}]`}}}}
- "scene" is an object of named nodes, opening at "start". A node has "lines", a list of [who, what they say], in order. Use null as who for narration, which describes what the player sees. Use at most 4 "options" per node, each with "say" (under 160 characters) and "to". A node without options ends the scene.
- What is said tonight also changes how they see each other, whatever the player picks. Put at least one "bond" between two of them on a node that every path goes through, if there are two of them, and more where the player's choices matter for it.
- "then" on a node lists what comes of it: {"do":"bond","who":"${cast[0]}","to":"${player}","effect":{"trust":10}} changes how somebody sees somebody else (attachment, trust, guilt or aggression, from -30 to 30). {"do":"leave","who":"${cast[0]}"} means they leave the group for good, and it can be ${player} when the others throw the player out. Add "friendly":true when they part as friends. {"do":"tell","who":"${cast[0]}","text":"..."} notes down something important that this person has just let the player know for the first time, such as a secret, a suspicion or something they saw, in one short sentence starting with "that". Put it on the node where they say it. ${leads ? `{"do":"idea","who":"${cast[0]}","goal":"...","text":"..."} is what somebody suggests for tomorrow, in one sentence. Put it on the node where they bring it up. The game checks whether the player does it: that wins trust, and ignoring it costs some. "goal" is what the game looks for: "supplies" (find food), "weapon" (find a weapon), "explore" (go to new places), "tower" (${tower ? `the next step there, which is to ${TOWER[tower].next}` : 'get hold of its key, or get inside'}), "investigate" (examine a body), "recruit" (get somebody new to join), "peace" (attack nobody who didn\'t start it) or "hunt" (kill the person in "to"). At most one per person, only from people who are staying, and ideas that pull in different directions are good. {"do":"back","who":"${cast[0]}"} means the player has just said they like that person\'s idea. Breaking that hurts more than ignoring it. The player never has to back one.` : `{"do":"plan","who":"${leader}","text":"..."} is what the leader will do tomorrow, in one sentence. Every path should end with a plan.`}
- "memory" is one or two sentences that everybody here will remember about this night. Leave out anything that depends on the player's choices. Those go into {"do":"recall","text":"..."} in the "then" of a node: one short sentence about the one thing said there that people will still think about days from now, such as a promise, a confession, a quarrel or a decision, naming who said it. Everybody at the fire remembers it. At most 6 along any path, and none for small talk.
- Only these speak: ${cast.join(', ')}.
- Write compact JSON without indentation or line breaks.`;

/** `region` says which part of the map a spot is in. */
const ASKED = { body: 'Where the body is:', where: 'Where they were when it happened:', who: 'Who they think did it:', weapon: 'About the murder weapon:', accused: 'Accused of having done it:' };

export function writeCamp(state: SocietyState, config: Config, p: Party, day: number, region: ((at: { x: number; y: number }) => string) | null = null): string {
  const code = (id: string) => codeOf(config, id);
  const who = (id: string) => config.contestants.find((c) => c.id === id)!;
  const names = (id: string) => `${code(id)} ${who(id).name}`;
  const { ideas, agreed } = state.last;
  const today = state.efforts.filter((e) => e.day === day - 1);
  const rest = today.filter((e) => !ideas.some((i) => serves(i, e.goal)));
  const plans = [
    ...(agreed ? [`- Last night it was settled: ${agreed}`] : []),
    ...ideas.map((i) => {
      const about = today.filter((e) => serves(i, e.goal)).map((e) => e.text);
      return `- ${names(i.who)} suggested: ${i.text} ${i.backed ? 'The player said they liked the idea.' : 'The player made no promise.'} ${i.state === 'done' ? 'It was done.' : i.goal === 'peace' ? 'The player attacked somebody anyway.' : about.length ? 'It was tried, but it didn\'t fully come off.' : 'Nobody even tried.'}${about.length ? ` What happened: ${about.join('; ')}.` : ''}`;
    }),
    ...(rest.length ? [`- What${rest.length < today.length ? ' else' : ''} the group did together today: ${rest.map((e) => `${e.text}${e.times > 1 ? ` (${e.times} times)` : ''}`).join('; ')}.`] : []),
    ...p.members.filter((m) => m.review.length).map((m) => `- What ${names(m.id)} had set out to do, and how it went:\n${m.review.map((x) => `  - ${x.what}: ${x.how}.${x.dark ? ' They wouldn\'t admit this to anybody.' : ''}`).join('\n')}`),
  ];
  const dead = state.known.filter((v) => state.bodies.some((b) => b.id === v));
  const outside = state.heard.filter((x) => !p.members.some((m) => m.id === x.by) && x.about !== 'key:lie').slice(-8);
  const known = [
    ...(dead.length ? [`- These are dead: ${dead.map((v) => { const b = state.bodies.find((x) => x.id === v)!; return `${names(v)}${b.by && b.saw.includes(p.player) ? ` (the player watched ${names(b.by)} do it)` : b.by === p.player ? ' (killed by the player)' : ''}`; }).join(', ')}.`] : []),
    ...outside.map((x) => `- From ${names(x.by)}, day ${x.day}: ${x.text}`),
  ];
  // Everybody at the fire, with the deaths they know about.
  const aware = [{ id: p.player, dead: state.known }, ...p.members].map(({ id, dead: list }) => {
    const all = state.bodies.filter((b) => list.includes(b.id)).map((b) => `${names(b.id)}${b.by === id ? ' (killed them)' : b.saw.includes(id) ? ' (saw it happen)' : b.found.includes(id) ? ' (has seen the body)' : ''}`);
    return `- ${id === p.player ? 'The player' : names(id)}: ${all.join(', ') || 'none'}`;
  });
  // Who was questioned, newest last, one entry for each conversation.
  const talks = new Map<string, typeof state.asked>();
  for (const x of state.asked) talks.set(`${x.day}:${x.of}:${x.victim}`, [...(talks.get(`${x.day}:${x.of}:${x.victim}`) ?? []), x]);
  const asked = [...talks.values()].slice(-10).map((list) => {
    const [x] = list;
    const near = [...new Set(list.flatMap((y) => y.near ?? []))].filter((id) => p.members.some((m) => m.id === id));
    return `- Day ${x.day}, ${names(x.of)} about the death of ${names(x.victim)}. ${list.some((y) => !y.near) ? 'It isn\'t known who else heard it.' : near.length ? `Close enough to hear it: ${near.map(code).join(', ')}.` : 'Nobody else here heard it.'}\n${list.map((y) => `  - ${ASKED[y.q]} ${y.says ? `"${y.says}"` : 'What they answered isn\'t known.'}`).join('\n')}`;
  });
  // Who didn't want to come along, as far as they still could. Only the last thing each of them said counts.
  const here = [p.player, ...p.members.map((m) => m.id)];
  const open = state.refused.filter((x, i, all) => !here.includes(x.of) && !state.known.includes(x.of) && !all.slice(i + 1).some((y) => y.of === x.of)).slice(-6).map((x) => {
    const near = x.near?.filter((id) => here.includes(id));
    return `- Day ${x.day}, ${names(x.of)}${x.by === x.of ? '' : ` would have come, but ${names(x.by)} was against it`}: "${x.says}"${x.about ? ` That was because of ${names(x.about)}, who ${here.includes(x.about) ? 'is still in the group' : 'isn\'t in the group anymore'}.` : ''} ${!near ? 'It isn\'t known who else heard it.' : near.length ? `Close enough to hear it: ${near.map(code).join(', ')}.` : 'Nobody else here heard it.'}`;
  });
  const { ids: away, lost } = absent(state, p);
  const fresh = p.members.some((m) => m.dead.some((v) => state.bodies.some((b) => b.id === v && b.day === day - 1)));
  const time = (t: number) => `day ${Math.floor(t / 1440)}, ${clockText(t % 1440)}`;
  const others = away.map((id) => {
    const facts = p.members.flatMap((m) => {
      const s = m.seen[id];
      const tie = m.bonds[id]?.relation;
      const bits = [
        ...(tie === 'friendly' ? ['is on friendly terms with them'] : []),
        ...(s?.with !== undefined ? [`travelled in the same group with them until ${time(s.with)}`] : []),
        ...(s ? [`last saw them on ${time(s.t)}${region ? `, ${region(s)}` : ''}`] : []),
      ];
      return bits.length ? [`${names(m.id)} ${bits.join(', and ')}`] : [];
    });
    return `- ${names(id)}: ${facts.join('. ') || 'nobody here can say when they last saw them'}.${state.known.includes(id) ? ` The player knows that they ${state.away.includes(id) ? 'got out alive in a plane' : 'are dead'}. The others don\'t.` : ''}`;
  });
  const crimes = state.log.filter((e) => e.day === day - 1 && ['kill', 'betrayal', 'fight', 'peace'].includes(e.kind) && e.who[0] === p.player).map((e) => `- ${e.text}`);
  return [
    `You are writing one scene of a battle royale video game: the talk of a small group around their campfire. At most four people can leave this place alive after seven days, and all of them know it. Stay true to each character's description and to what they have been through.\n\n${PLACE}\n\n${VOICE}`,
    `# THE GAME\nIt is the night after day ${day - 1} of 7. ${state.alive ?? state.minds.length + 1} contestants are alive, and all of them know that number from a dream.${changes(state)} ${world(config)}`,
    `# EVERYONE WHO ENTERED\n${entrants(config, p.player)}`,
    `# THE GROUP\nLed by ${code(p.leader)} ${who(p.leader).name}${p.leader === p.player ? ', the player' : ''}. In it: ${p.members.map((m) => code(m.id)).join(', ')} and the player.\nThe player, ${who(p.player).name}: ${who(p.player).description.trim() || 'no description'}${crimes.length ? `\nWhat the player did today. The others only know about it if it is on their own sheet:\n${crimes.join('\n')}` : ''}\n\n${p.members.map((m) => sheet(m, who(m.id), config, state, 1, p.player)).join('\n\n')}`,
    ...(others.length ? [`# WHO ISN'T HERE\n${lost ? `Counting everybody at the fire, ${lost === others.length ? (lost === 1 ? 'this person must be dead' : 'all of these must be dead') : `${lost} of these ${others.length} must be dead`}. Nobody at the fire has been told who or how, unless it says so here.` : 'All of these are still alive, going by the number in the dream.'}\n${others.join('\n')}`] : []),
    ...(captives(state.crow).some((c) => c.mates.some((id) => here.includes(id))) ? [`# SOMEBODY IS MISSING\n${captives(state.crow).filter((c) => c.mates.some((id) => here.includes(id))).map((c) => `${names(c.who)} belonged to this group${c === state.crow.taken && region ? `, and was dragged off in the direction of ${region(state.crow.taken)}` : ''}.`).join(' ')} They disappeared just now, while nobody was looking: their things are still here, and there are drag marks in the ground. This comes before everything else tonight. What they make of it depends on how much that person meant to them. Going to look for them tomorrow is a plan that can be suggested, with the goal "explore", and somebody may be against it. ${state.crow.met.some((id) => here.includes(id)) ? `Only ${state.crow.met.filter((id) => here.includes(id)).map((id) => (id === p.player ? 'the player' : code(id))).join(', ')} ${state.crow.met.filter((id) => here.includes(id)).length > 1 ? 'have' : 'has'} seen the pale man with the head of a crow before, who takes people, and may suspect him. The others have never heard of him.` : 'Nobody has any idea who or what did it.'}`] : []),
    `# WHAT BECAME OF TODAY'S PLANS\n${plans.join('\n') || 'Nothing had been planned for today, and nothing worth mentioning was tried.'}`,
    ...(p.tower ? [`# HOW FAR THE GROUP HAS COME WITH THE TOWER\n${TOWER[p.tower].known} What comes next is to ${TOWER[p.tower].next}. Whoever wants to go on with it suggests that, and not something that is done already.`] : []),
    `# WHAT THE PLAYER ALREADY KNOWS\nBesides what the people here have told them, which is on their sheets. The others only know that the player knows if they were part of it.\n${known.join('\n') || '- Nothing worth mentioning.'}`,
    ...(asked.length ? [`# WHO THE PLAYER QUESTIONED ABOUT A DEATH\nThis is what they said, and it may have been a lie. Whoever heard it can bring it up. The others only know if somebody tells them, and may well want to know what came of it.\n${asked.join('\n')}`] : []),
    ...(open.length ? [`# WHO DIDN'T WANT TO JOIN\nThe player asked them to travel together, and this is what came back. If it was because of somebody at the fire, that person and whoever wanted the others along have something to say about it.\n${open.join('\n')}`] : []),
    ...(state.bodies.length ? [`# WHICH DEATHS EACH OF THEM KNOWS ABOUT\nThis is complete. A death that isn't on somebody's list is news to them: somebody who knows has to say it out loud first, and then they react to it. The narration doesn't give it away before that, and doesn't claim that people were there when they weren't.\n${aware.join('\n')}`] : []),
    RULES(p.leader === p.player, quarrels(p).slice(0, 5).map((g) => `  - ${code(g.m.id)} ${{ deed: 'can\'t get past what they know or believe about', anger: 'is openly angry with', neglect: 'blames the death or breakdown of somebody in the group, who wasn\'t looked after, on', doubt: 'has no trust left in' }[g.why]} ${code(g.id)}.`), p.members.length, (p.restless ?? []).filter((id) => !p.passing?.includes(id)).map((id) => { const r = p.reasons?.[id]; return `${code(id)}${r?.why ? ` (${r.who ? `${code(r.who)} ` : ''}${REASONS[r.why]})` : ''}`; }), lost, fresh, (p.passing ?? []).map(code), (p.passing ?? []).filter((id) => p.restless?.includes(id)).map(code),
      ...[true, false].map((can) => (p.restless ?? []).filter((id) => !p.passing?.includes(id) && mendable(p, day, id) === can).map(code)) as [string[], string[]], mendable(p, day, 'quarrel')), SHAPE(day, p.members.map((m) => code(m.id)), code(p.leader), code(p.player), p.leader === p.player, p.tower),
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
  const gone = captives(state.crow).filter((c) => [player, ...members.map((m) => m.id)].some((id) => c.mates.includes(id)));
  for (const c of gone) open.push(say(speaker(1).id, `Where is ${name(c.who)}? Their things are still here.`), say(null, 'There are drag marks in the ground. They lead away from the fire, into the dark.'), say([...members].sort((x, y) => (y.bonds[c.who]?.attachment ?? 0) - (x.bonds[c.who]?.attachment ?? 0))[0].id, 'Something took them. Right next to us, and nobody heard a thing.'));
  // Somebody is gone, and they can only guess who.
  const { ids: away, lost } = absent(state, p);
  const near = lost ? members.flatMap((m) => away.filter((id) => m.bonds[id]).map((id) => ({ m, id, care: m.bonds[id].attachment + (m.bonds[id].relation === 'friendly' ? 20 : 0) + (m.seen[id]?.with !== undefined ? 20 : 0) }))).sort((x, y) => y.care - x.care)[0] : undefined;
  if (near) {
    const sure = lost === away.length;
    open.push(say(near.m.id, sure ? `Then ${name(near.id)} is dead. There's nobody else it could be.` : `Somebody is dead, and we don't know who. What if it's ${name(near.id)}?`));
    const other = members.find((m) => m !== near.m);
    const s = other?.seen[near.id];
    if (other) open.push(say(near.m.id, `${name(other.id)}, when did you last see them?`), say(other.id, s ? `On day ${Math.floor(s.t / 1440)}. They were still alive then. I don't know anything after that.` : 'I haven\'t seen them. I wish I could tell you more.'));
  }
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
  const chat = rng.shuffle([...talks]).slice(0, Math.max(2, Math.min(5, members.length))).flatMap(([first, reply, end], i) => {
    const [x, y] = [speaker(i + 2), speaker(i + 3)];
    return x === y ? [say(x.id, first), say(null, end)] : [say(x.id, first), say(y.id, reply), say(null, end)];
  });
  // How the day went, compared to what they had in mind.
  const back: EventNode['lines'] = [];
  for (const i of state.last.ideas.filter((x) => members.some((m) => m.id === x.who)).slice(0, 2)) {
    const tries = state.efforts.filter((e) => e.day === day - 1 && serves(i, e.goal)).slice(-2).map((e) => `${e.text[0].toUpperCase()}${e.text.slice(1)}.`).join(' ');
    back.push(say(i.who, `Last night I said: "${i.text}" ${i.state === 'done' ? pick(['And we really did it. Thank you for listening.', 'We did it. I didn\'t think you would remember.']) : i.goal === 'peace' ? 'So much for that. You went and started a fight.' : tries ? 'At least we tried. It just didn\'t work out.' : pick(['We never got around to it. Maybe tomorrow.', 'We didn\'t even try. I\'m not angry. I only noticed.'])}`));
    if (tries && i.goal === 'recruit') back.push(say(null, tries));
  }
  const boss = lead?.review.filter((x) => !x.dark && x.how !== 'Never got around to it') ?? [];
  if (lead && boss.length) {
    back.push(say(leader, `Let me go through today. ${boss.slice(0, 3).map((x) => `I wanted to ${x.what}. ${x.how}.`).join(' ')}`));
    const other = members.find((m) => m !== lead);
    if (other) back.push(say(other.id, boss.slice(0, 3).some((x) => x.how === 'That worked out' || x.how.endsWith('agreed')) ? 'That is more than I expected from today, honestly.' : 'So not much to show for it. Well, we are all still here.'));
  }
  scene.chat = node(chat, [{ say: '(Go on)', to: back.length ? 'back' : 'after' }]);
  if (back.length) scene.back = node(back, [{ say: '(Go on)', to: 'after' }]);

  // Whoever has had enough of somebody says so here. Without a real reason, nobody does.
  const sour = quarrels(p)[0];
  const ask = away.length > lost ? away.filter((id) => id !== near?.id) : [];
  const further = p.tower ? [[TOWER[p.tower].says, TOWER[p.tower].next, 'tower'] as [string, string, Wish]] : [];
  const going = !!p.tower && p.tower !== 'key'; // what has been started comes before everything else
  const wishes: [string, string, Wish][] = [
    ...gone.map((c): [string, string, Wish] => [`${name(c.who)} is still out there. We have to look for them, before the day is over.`, `look for ${name(c.who)} before it is too late`, 'explore']),
    ...(going ? further : []),
    ...(near && near.care >= 40 && ask.length ? [[`I want to know what happened to ${name(near.id)}. Somebody out there has to know something.`, `look for ${ask.slice(0, 2).map(name).join(' or ')} first and ask what happened to ${name(near.id)}`, 'explore'] as [string, string, Wish]] : []),
    ...(members.some((m) => m.food < 45 && !m.foods) ? [['We need food. I can\'t think straight anymore.', 'look for food and water first', 'supplies'] as [string, string, Wish]] : []),
    ...(members.some((m) => m.slots.every((s) => s.id === 'fists') && m.taste[0] !== 'fists') ? [['Some of us are still walking around with nothing in our hands. That has to change.', 'find weapons for everybody', 'weapon'] as [string, string, Wish]] : []),
    ...(p.tower ? (going ? [] : further) : !state.tower ? [['I want to know what\'s at the top of that tower. If there\'s a way out, somebody made sure it was locked.', 'find a way into the tower', 'tower'] as [string, string, Wish]] : []),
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
        : why === 'neglect' ? (id === player ? 'We followed you. You were supposed to look after us, and now somebody who trusted you is gone.' : `We followed ${target}. They were supposed to look after us, and now somebody who trusted them is gone.`)
        : id === player ? 'I have to be honest. I don\'t trust you anymore. Not at all.' : `I have to be honest. I don't trust ${target} anymore. Not at all.`),
      ...(accused ? [say(accused.id, 'If you have something to say, say it to my face.')] : []), say(null, 'The fire cracks. Nobody else says a word.')];
    if (id === leader) {
      scene.after = node([...quarrel, say(m.id, pick(['I\'m leaving. Don\'t follow me.', 'I\'ll take my chances alone. That tells you something, doesn\'t it?'])), say(null, `${name(m.id)} takes their things and walks into the dark.`)], [{ say: '(Go on)', to: 'plan' }], [{ do: 'leave', who: m.id, to: null, effect: {} }]);
    } else if (leader === player) {
      scene.after = node([...quarrel, say(m.id, `You lead this group. So it's up to you. It's ${target} or me.`)], [{ say: `${target} has to go.`, to: 'out' }, { say: `Then you should go, ${name(m.id)}.`, to: 'go' }, ...(mendable(p, day, 'quarrel') ? [{ say: 'Nobody goes. We need each other.', to: 'stay' }] : [])]);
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
  // Somebody who only came along for the way out doesn't pretend otherwise.
  const guest = members.find((m) => p.passing?.includes(m.id) && !p.restless?.includes(m.id) && m !== sour?.m);
  const aside = guest ? [say(guest.id, pick(['Let\'s not pretend. I\'m here because there\'s a way out, and because it\'s worse alone. That\'s all this is.', 'You all know why I\'m sitting here. I don\'t have to trust anybody to walk through the same door.'])), ...(members.find((m) => m !== guest) ? [say(members.find((m) => m !== guest)!.id, 'At least you say it out loud.')] : [])] : [];
  scene.after ??= node([...aside, say(a.id, pick(['So. What do we do when the sun comes up?', 'Alright. We need a plan. I\'m not walking around blind again.']))], [{ say: '(Go on)', to: 'plan' }]);
  // Somebody who would rather be on their own says so, and nobody has to be angry about it.
  const loner = sour ? undefined : members.find((m) => m.id !== leader && p.restless?.includes(m.id));
  if (loner) {
    const b = loner.bonds[player];
    const reason = p.reasons?.[loner.id];
    const swayed = mendable(p, day, loner.id) && !!b && (b.trust + b.attachment) * 0.6 > 25 + (reason?.miss ?? 15);
    scene.after.options = [{ say: '(Go on)', to: 'alone' }];
    scene.alone = node([say(loner.id, p.passing?.includes(loner.id) ? 'You know why I came along. There\'s a way out, and I didn\'t want to be alone. That doesn\'t mean I trust you. I\'ve been thinking about going on by myself in the morning.' : reason?.why && reason.why !== 'alone' ? `Before we get to tomorrow, there is something I have to say. I'm thinking about going on alone. ${excuse(reason.why, reason.who && reason.who !== player ? name(reason.who) : null, true)}` : pick(['Before we get to tomorrow, there is something I have to say. I think I\'ll go on alone from here. It isn\'t about any of you. I just work better that way.', 'I\'ve been thinking about it all day. I want to look around on my own for a while. You\'ve been good company. That\'s why I\'m telling you, and not just walking off.', 'Don\'t take this the wrong way, but I\'m not made for groups. I\'d like to head out on my own in the morning.']))],
      [{ say: 'Stay. We\'re better off with you.', to: 'asked' }, { say: 'I get it. Look after yourself out there.', to: 'bye' }]);
    scene.asked = swayed ? node([say(loner.id, 'You really mean that, don\'t you? ...Alright. I\'ll stay. For now.')], [{ say: '(Go on)', to: 'plan' }], [{ do: 'bond', who: loner.id, to: player, effect: { attachment: 6, trust: 4 } }])
      : node([say(loner.id, 'That\'s kind of you. It really is. But I\'ve made up my mind. If we run into each other out there, I\'ll be glad to see you.'), say(null, `${name(loner.id)} shakes your hand, picks up their things and walks off along the trees.`)], [{ say: '(Go on)', to: 'plan' }], [{ do: 'bond', who: loner.id, to: player, effect: { attachment: 4 } }, { do: 'leave', who: loner.id, to: null, effect: {}, friendly: true }]);
    scene.bye = node([say(loner.id, 'Thank you for making this easy. You too. Stay alive, alright?'), say(null, `${name(loner.id)} raises a hand once more before the dark swallows them.`)], [{ say: '(Go on)', to: 'plan' }], [{ do: 'bond', who: loner.id, to: player, effect: { attachment: 5, trust: 5 } }, { do: 'leave', who: loner.id, to: null, effect: {}, friendly: true }]);
  }
  // Only those who are certain to still be there talk about tomorrow.
  const stay = members.filter((m) => m.id === leader || (m !== sour?.m && m.id !== sour?.id && m !== loner));
  if (leader === player) ideas.length = Math.min(ideas.length, Math.max(1, stay.length)); // one idea each
  const voice = (i: number) => (stay.length ? stay[i % stay.length].id : null);
  const voices = ideas.flatMap(([text], i) => (voice(i + 1) ? [say(voice(i + 1), text)] : []));
  if (leader === player) {
    scene.plan = node([...voices, stay.length ? say(voice(0), 'Just ideas. It\'s your call, and you can still change your mind tomorrow.') : say(null, 'That leaves the question of tomorrow. It is up to you.')], [...ideas.map(([, text], i) => ({ say: `I like the idea to ${text.replace('they meet', 'we meet')}.`, to: `do${i}` })), { say: 'We\'ll see tomorrow.', to: 'open' }], ideas.flatMap(([, text, goal], i): Result[] => (stay.length > i ? [{ do: 'idea', who: voice(i + 1)!, to: null, effect: {}, goal, text: `${text[0].toUpperCase()}${text.slice(1).replace('they meet', 'we meet')}.` }] : [])));
    scene.open = node([...(stay.length ? [say(voice(0), 'Fair enough. We\'re with you either way.')] : []), say(null, 'One after another they lie down. Somebody keeps the fire going.')]);
    ideas.forEach((_, i) => { scene[`do${i}`] = node([...(stay.length ? [say(voice(i + 1), 'Good. That\'s what I would do.')] : []), say(null, 'One after another they lie down. Somebody keeps the fire going.')], [], stay.length > i ? [{ do: 'back', who: voice(i + 1)!, to: null, effect: {} }, { do: 'bond', who: voice(i + 1)!, to: player, effect: { trust: 3 } }] : []); });
  } else {
    scene.plan = node([...voices.filter((v) => v.who !== leader), say(leader, 'I\'ve heard you. What do you think?')], ideas.map(([, text], i) => ({ say: `I think we should ${text.replace('they meet', 'we meet')}.`, to: `do${i}` })));
    ideas.forEach(([, text], i) => { scene[`do${i}`] = node([say(leader, `Alright. Tomorrow we ${text.replace('they meet', 'we meet')}. Get some sleep.`), say(null, 'One after another they lie down. Somebody keeps the fire going.')], [], [plan(text)]); });
  }
  return { memory: `The group sat around a campfire and talked about ${dead.length ? `the death of ${name(dead[0])} and ` : ''}what to do next.`, scene };
}
