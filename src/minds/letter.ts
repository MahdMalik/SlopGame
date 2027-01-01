// The daily letter: one prompt to paste into Claude, and the reply turned back into plans.
import { DAY_END, DAY_START, clockText, hostsOf } from '../data/types.ts';
import type { Character, Config } from '../data/types.ts';
import { captives, missingText } from './crow.ts';
import { HAUNT_TEXT } from './haunts.ts';
import { holdBack, BARS, BREAKS, LINES, OUTCOMES, TAKES, bandOf, burden, decay, hopeful, isObj, heldAgainst, missing, readAlign, readAnswers, readBond, readEvent, readLines, readMusings, readNotes, readScenes, readStep, readTalk, readTaste, schedule, stranger, toll } from './mind.ts';
import type { Act, Answers, Bond, EventPlace, GameEvent, LineId, LoreNote, Camp, Mind, SocietyState, Step, Talk } from './mind.ts';
import { LEVELS, unknown } from './party.ts';
import { VIEWS, filled, gaps, lacking, readStats, takeThoughts } from './stats.ts';
import type { Gaps, StatKey, Stats } from './stats.ts';
import { eventsFor } from './events.ts';
import { openingNotes, openingRules, openingShape, readOpening } from './opening.ts';
import { BASES } from '../world/bases.ts';
import { PART_NAMES } from '../world/zone.ts';
import type { BiomeId } from '../world/biomes.ts';
import { ALL_WEAPONS } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import { Rng } from '../world/rng.ts';

const DAILY_ACTS: Act[] = ['ally', 'give_food', 'give_key', 'search', 'fight', 'leave'];
const SWAY = 30; // the most one answer can move a bar

const DRIFT = 15; // the most somebody's independence can move in one night

export interface Day extends Omit<Stats, 'thinks' | 'seat'> { hero: number | null; image: number | null; align: Record<string, number>; bonds: Record<string, Bond>; plan: Step[]; talk: Talk; lines: Record<LineId, string>; musings: string[]; relief: string; alone: boolean; answers: Record<string, Answers> }
interface Reply { days: Record<string, Day>; events: GameEvent[]; notes: LoreNote[]; problems: string[] }

/** What Claude writes once: everything that stays the same all game. */
export interface Setup extends Stats { lines: Record<LineId, string>; scenes: Talk; taste: WeaponId[] }
/** The same, kept with a character for later games. full: it was written for a game with a player, so nothing is missing. */
export interface Writing extends Setup { full: boolean; version: number }
export interface SetupReply { people: Record<string, Setup>; notes: LoreNote[]; intro: Camp | null; problems: string[] }

/** Short names for everyone, because two contestants can share a name. */
export const codeOf = (config: Config, id: string) => `c${config.contestants.findIndex((c) => c.id === id) + 1}`;
export const idOf = (config: Config) => (v: unknown) => {
  const n = typeof v === 'string' ? /^c(\d+)$/i.exec(v.trim()) : null;
  return n ? config.contestants[Number(n[1]) - 1]?.id ?? null : null;
};

export const PLACE = `WHERE THEY ARE
Until yesterday each of them was living their own life, whatever that looked like. Then they suddenly woke up here, among strangers, and were told to kill each other. The place hardly seems like Earth: snow lies right next to desert, towns stand empty, a white fog swallows whole regions, and creatures that shouldn't exist walk around. The creatures belong to sides that hate each other as much as they hate people: the undead, the mutants, the forest wolves, the tundra wolves, the knights and the many-armed things from the sea. Each side has homes underground, sends out patrols and raids, and takes the homes of others. Nobody knows where they are, how they got here or why it was them. It colours how they talk, but people under strain mostly talk about what is in front of them, so don't explain it in every line. They are confused, homesick, in denial, furious or fascinated, whichever fits the person, and now and then a small, concrete thing from the life they were pulled out of slips out. It changes over the days: shock at first, then coping, going numb or falling apart. It never becomes normal. The exception are the creatures: somebody whose own story is full of monsters, magic or horrors has seen things like that before, and takes them the way their past suggests.
Every night they all have the same dream: they stand on top of a tower with whoever is running this, who tells them how many contestants are still alive, but never who. They remember it in the morning.`;

const SEEING = `HOW THEY SEE EACH OTHER
A relationship is one of:
- friendly: likes them, and is more ready to help
- neutral: ignores them
- hostile: attacks on sight
Behind it are four secret bars from 0 to 100, except that attachment starts at -100:
- attachment: how much this person means to them. 100 is somebody whose death would break them, 0 is a stranger who leaves them cold, and -100 is somebody they absolutely hate and would be glad to see dead
- trust: how sure they are that this person won't kill them. 0 is complete distrust, 45 is a stranger, and 100 is blind faith
- guilt: how likely they think it is that this person has been killing contestants
- aggression: how likely they are to turn on this person. High for low trust with high guilt, or for an easy target they feel nothing for. Some people snap as the days go by.
Travelling together is something else. A group is a matter of use, not of friendship: people also stay with somebody they don't trust, for example because it is safer to have a dangerous person where they can see them. Nobody in a group owes the others anything. Whether they stand up for each other depends on how much they like them, and any of them can turn on another at any time.
Everybody has a tolerance for evil in others from 0 to 100, which never changes and is separate from their own morality. For somebody with a high one, a killing is no reason for guilt, distrust or hostility by itself, and may even earn respect, unless they loved the victim. The game keeps their guilt bars low. Somebody with a low one doesn't get over it, even if they have done the same.
Bars move by a believable amount from day to day. Killing somebody they love needs a very good reason.`;

const SPEECH = `What a contestant says in "says" is normally short, but there is no need to cut it down when they have a lot to say, for example when they are explaining something or telling the player what they know. It can then run to several paragraphs (up to 4000 characters), separated with \\n\\n inside the text. Don't make it long for its own sake.`;

export const VOICE = `HOW TO WRITE WHAT PEOPLE SAY
This matters most, and it is the easiest to get wrong. It should read like something a real person says out loud to somebody standing in front of them, not like a quote.
- Answer first. What somebody says has to follow from the line just before it. If the player asks something, they answer, dodge, or get annoyed at the question. They don't jump to a clever remark next to the subject.
- Most lines should be plain. Don't end every speech on a punchline, a twist, a moral or a mysterious half sentence. At most one line per conversation may be that kind of line, and many conversations need none.
- One thought at a time, in connected sentences. Avoid strings of clipped fragments ("Ten. Not nine. Ten."), "not X, but Y", lists of three, and comparisons nobody would come up with while talking.
- Give everybody something they want from the talk: food, company, news, to be left alone, to find out if they can trust you. Let that steer it, and let it be possible to tell.
- A character is more than their most famous trait. Use a catchphrase, a verbal tic or a reference to their own story rarely, about once a day. Voice comes from how long their sentences are, which words they choose, what they notice and what they avoid saying.
- Say things that make sense to somebody who only knows what the player knows. If they bring up a person, a place or something that happened, make clear what they mean.
- Feelings show in what they do with the talk: they change the subject, repeat themselves, get short, or say too much. They rarely name the feeling.
- The player's options are things a normal person would say, each with a different intention, and not just a cue for the next good line. They should work for any kind of player.
Before you finish, read each conversation once as if you were saying it out loud, and rewrite whatever sounds written.`;

const INTRO = `You are playing the contestants of a battle royale video game. Each morning you decide how every contestant below feels and what they plan to do that day. The game acts it out. Stay true to each character's description and to what they have been through. People can be kind, petty, scared, funny or cruel. Not everyone should behave the same way, and they only know what is written under their own name. Their sanity runs from 0 to 100, and the lower it is, the more it should show in how they talk and what they plan.
Never forget what this is. They were all put here to kill each other. After seven days at most four of them can leave, everybody knows it, and nobody is coming to help. It should be felt in what they plan, in what they say, and in what they leave unsaid. They count who is left, wonder who will be the one to do it, keep an eye on hands and weapons, and make friends knowing that they may have to break it off. In the first days most still hope it won't come to that. By the middle of the week that hope is wearing thin. In the last days people who would never have hurt anybody are thinking about it, and some do it, sometimes to the person closest to them.`;

const MORALS = `MORALITY
Everybody has a morality from 0 to 100: how much is left in them that keeps them from killing to get out of here. At 100 they would rather die than hurt somebody innocent. Around 50 they would do it if they felt they had to. Near 0 they do whatever gets them out, even to those they love. It sinks every night, faster as the week goes on, and seeing a body, being attacked or having killed takes more of it. You decide how much last night cost each of them, within the range on their sheet: those who are holding on to who they were lose less, and those who have been through terrible things, or were never very kind, lose more. Then let it show: the lower it is, the less relationships protect anybody, the more they plan hunts, betrayals and traps, and the easier they find an excuse.

THE MIND IN THE LONG RUN
Next to their sanity, which a quiet hour can bring back, everybody has a long-term mind from 0 to 100 that only ever sinks. The game takes care of the number. It doesn't make them break. It wears them thin: the lower it is, the more they misjudge others, forget themselves, see threats where there are none, and do harm they never planned. Somebody with a low one can turn on people even though their morality is still fairly high. How fast it sinks depends on how well they cope: hardened people hardly change, and for others this week is the worst thing that ever happened to them. Whoever knows of a way out that is within reach holds together better.`;

const IMAGE = `WHAT THEY THINK THE OTHERS SEE IN THEM
Everybody has an image of how they come across, from 0 (sure that the others have seen through them, or take them for a monster) to 100 (sure that everybody trusts them). It is a belief, and it can be wrong in both directions. Somebody who thinks they are still trusted hides what they do, and keeps up the act in front of others. Somebody who thinks their name is ruined anyway has nothing left to hide, and may strike in front of witnesses if they have the nerve.`;

const INDEPENDENCE = `INDEPENDENCE
Everybody has an independence from 0 to 100: how much they want to go their own way instead of staying with others. Near 0 they can't stand being alone. Around 50 they stay as long as it does them good. Near 100 company is something they put up with. It is about temperament and not about hostility, so somebody very independent can be fond of the people they leave behind. It can move a little from day to day with what they went through. Being betrayed, ignored or held back raises it, and being rescued, understood or frightened of the dark lowers it, but the same thing can also push two people in opposite directions.
Whoever travels with the player only leaves around the campfire at night, where the game lets it happen. Don't have them announce it, threaten it or do it during the day. The only exception is something so terrible that it can't wait.`;

const PLANS = `WHAT THEY CAN PLAN (3 to 6 steps, in order. Walking to another region takes 1 to 2 hours on the clock, and most steps take 2 to 4)
- {"do":"investigate","who":"c2"} examine the body of somebody they know is dead
- {"do":"search"} look for the body of somebody who must have died without them knowing. Only for characters whose sheet says somebody is missing. Whether they would do that depends on their curiosity, on how much they care and on how scared they are, so many won't
- {"do":"hunt","who":"c2","why":"justice" | "game" | "grudge"}
  They don't strike the moment they find them. The game lets them follow their target until the moment suits somebody of their IQ: clever people wait until nobody else can see it, average ones accept a single witness, and only fools attack in front of a crowd. Don't let anybody of ordinary intelligence start hunting right after the game begins without a very good reason
- {"do":"gather","what":"weapon" | "food" | "water" | "lowest","count":2}
- {"do":"explore","count":2} walk to that many new places
- {"do":"approach","who":"c2","about":"murder" | "item" | "ally" | "pester" | "key", ...} "key" asks for the key to the tower
- {"do":"progress"} work towards the tower: drop the wall around downtown, then find the key. From day 5 on they also look into how to call what lives in the clouds: an abandoned home downtown explains it, and a creature carries what it takes. One person carries it, and it stays on their body when they die. They search bodies and ask people for it
- {"do":"bunker"} hide indoors
- {"do":"descend"} go down into the depths under the grasslands and wait at the bottom. Only once the grate is open. The game says so if it is
- {"do":"board"} go to the plane that somebody repaired, to ask for a seat or to take it for themselves. Only once an engine has been heard. The game says so if it has. It can't carry everybody, and nobody knows how many it does carry until they stand in front of it
They also have a body to look after. The game makes them stop for food, water, warmth or rest when one of those gets too low, so only plan for it when it matters to the story. Everybody carries a single weapon and only swaps it for one they like better.
A contestant who settled on a plan around the campfire keeps to it today, unless they were lying. When the player leads the group, ideas from the campfire were only suggestions: the player decides, and the game itself keeps track of whether they listened. How somebody feels about being listened to or ignored depends on who they are.
Every step can have "until":"14:30" (24-hour clock, days run from 08:00 to 24:00). A step ends when it is done, at that time, or after "count" times.
Approaching ANOTHER CONTESTANT: decide how it goes. Add "outcome": ${OUTCOMES.map((o) => `"${o}"`).join(' | ')}, "line" (what they say) and "reply" (the answer they get). When the conversation is worth hearing, use "says" instead of those two: a list of 3 to 6 short lines in the order they are spoken, each as [who, what they say]. The player may be standing close enough to listen in. When it is about teaming up ("ally"), the game decides from their goals and from what they take each other for whether it comes to that, so write it so that it fits what their sheets say.
They can also approach somebody from their own group, to win them over, warn them about a third person, apologise or stir up trouble. People who travel together have plans with and against each other that have nothing to do with the player.
Approaching THE PLAYER: never decide what the player does. Add "talk", a conversation written for that moment. All of its options answer what this character came to say. The game adds the option to walk away, and holds it against the player if the matter was important.`;

/** Only once there is a way out for somebody. */
const WAY_OUT = `A WAY OUT CHANGES MINDS
There is a way to leave now. Whoever can offer somebody a place on the way out is hard to turn down: most people would go along, also those who would have said no yesterday, and people who lead a group think the same way about letting somebody in who brings it. Not trusting them is no reason to say no, and neither are most plans: for now it seems better to be with others than alone, and they can still leave at night. What stands against it is hatred, something terrible they did, or that there aren't enough seats. It also makes people think about who they would take along, and who they would leave behind.`;

/** Only for days on which somebody knows about the plane. */
const PLANE = (places: EventPlace[]) => {
  const homes = places.flatMap((p) => (p === 'castle' ? ['"castle" (the dungeon under it)'] : BASES[p as BiomeId] ? [`"${p}" (${BASES[p as BiomeId]!.name.replace(/^The /, 'the ')})`] : []));
  return `THE PLANE
Some of them have come across an old plane that came down here long ago. Their sheet says so, and nobody else knows about it. For those who do, two more steps are possible:
- {"do":"salvage","what":"propeller" | "fuel" | "battery","where":"..."} look for one of the missing parts. Creatures dragged each of them into one of their homes underground. ${homes.length ? `"where" is one of these: ${homes.join(', ')}. ` : ''}The character doesn't know which one it is, so choose where somebody like them would expect to find such a thing, judging by what kind of place it is, and not where they have already searched. They can be wrong. These homes are guarded, and going in can wound or kill them, so weapons and company matter
- {"do":"repair"} bring what they have found to the plane and fit it. Once nothing is missing, they put it back together. That is loud, and it draws in creatures and people. When it runs, it is theirs to take
- {"do":"board"} for whoever got it to run: the game has them wait at the plane for as long as suits them, offer the player a seat, fetch the people they care about, and then take off. Slow-witted ones run around telling everybody first. Leave it out only if they no longer want to fly. The game settles who gets a seat, so don't write anything about that. Nobody can tell how many it carries before it runs, so nobody names a number or argues about it until an engine has been heard
Finding the plane doesn't mean that they want it. Decide for each of them whether this is something they would do: whether they believe it could work, whether they dare to go into those homes, whether they could leave the others behind, and whether they have something more important to do. For many the answer is no, and then the plane doesn't appear in their plan. Nobody knows what lies behind the white. They may keep it a secret, or tell somebody they trust. Hardly anybody finds more than one part in a day.`;
};

const TALKS = `CONVERSATIONS
An object of named nodes, opening at "start". Each node has "says" and "options" for the player. An option has "say", "to" (the next node, or null to end it), and optionally "effect" (changes to attachment, trust, guilt or aggression, from -30 to 30) and "act": ${DAILY_ACTS.map((a) => `"${a}"`).join(' | ')}.
- Keep them small. "start" offers 1 or 2 things to talk about, and each opens one short path of 1 to 3 nodes with at most 2 options per node. The paths don't cross or lead back to "start". Everything the player brings up at "start" can only be brought up once that day, so let each path say what it has to say and then end.
- Add a third option at "start" only if something happened that this character would certainly raise with the player.
- "search" checks the player for a murder weapon this contestant knows about. "to" is where it goes if they are clean, "found" is where it goes if they are not.
- "give_food" hands over the player's food. "give_key" hands over the key to the tower. The game hides both when the player doesn't have them. "ally" means that the two of them travel together from this moment on, and the game takes care of it. They always join then, so what follows has to be a yes. Put it on every option where the player agrees to come along, to take them along or to team up, and never on a mere truce or on a promise for later. "fight" starts a fight.
- An option that may be a lie gets a "claim": "innocent" (the player says they haven't killed anybody), "no_key" (the player says they don't have the key to the tower) or "false" (something that is untrue whatever happened, such as a made-up story). The game knows the truth, and a clever or distrustful character may see through it: "to" is where it goes if they believe it, "refused" is where it goes if they notice the lie. In "refused", let them react to being lied to. The "effect" only counts when it is believed.
- Who has the key to the tower is a secret worth killing for. Nobody mentions it unasked. The game handles the player asking about it, tagging along, fights and what comes after a fight, so leave all of that out.
${SPEECH}
Suspicious answers raise guilt, kind ones raise trust. Liking somebody takes days, not one good talk. Most kind answers are worth 1 to 6, and only something that really means a lot to this character is worth more than 10. Being nice isn't enough: guarded or bitter people hardly move, some are put off by friendliness, and an answer that doesn't suit this character costs trust even when it was meant well.
- What a sheet lists under "Has already told the player" has been said. They both know it, so nobody presents it as news again or acts as if the player had never heard it. They can build on it, refer back to it or add what is new since then.`;

const SETUP = `You are preparing the contestants of a battle royale video game. You do this once, before the game starts. Every morning after this you will decide what they do that day, in another chat. Now you only write what stays the same all game: who they are under pressure. Stay true to each character's description. People can be kind, petty, scared, funny or cruel, and no two should sound alike.`;

const REST = `You are preparing a battle royale video game. You do this once, before the game starts. Every morning after this you will decide what the contestants do that day, in another chat. Stay true to each character's description. People can be kind, petty, scared, funny or cruel, and no two should sound alike.`;

const BREAKING = `WHEN SOMEBODY'S MIND GIVES OUT
Everybody has a sanity from 0 to 100. Fear, violence, loss and time in this place wear it down. At 0 they break for good, and the game takes over from there. You decide in advance how each of them would break, in "breaks":
- "rampage": they attack everyone they see, friends included
- "run": they run off the map into the fog and never come back
- "end": they go off alone and take their own life. Never describe how, not even in hints
Choose what follows from who they are and what they have been through, not what is most dramatic. All three should be possible in a group like this.`;

/** For the scenes that can happen on any day. Without a player only the ones between contestants matter. */
const SCENE_RULES = (player: boolean) => `SCENES
What a character says when the player talks to them at a special moment, in "scenes". It is an object of named nodes. Each node has "says" and "options" for the player, as many as it says below and no more. An option has "say", "to" (the next node, or null to end it), and optionally "effect" (changes to attachment, trust, guilt or aggression, from -30 to 30) and "act". Every node name is used once per character, so name the smaller nodes after their scene, and there is no "start".
These can happen on any day, with anybody. You don't know yet what will have happened by then, so don't refer to particular events, and don't assume that they are close to the player. Write {other} for the name of the other contestant and {creature} for the kind of creature.
${player ? `- "first_creature": they have just seen a creature for the first time, and it shook them. 2 options, each with a short answer. Leave it out for everybody who is "unfazed".
- "you_attacked": the player has started hitting them, and wants to say something in the middle of the fight. Exactly 2 options: one with the act "calm", which explains or excuses what the player did, and one without an act that threatens or taunts them. The threat changes nothing, because the player started this and they can't just walk away. It only gets an answer.
- "attacking_you": they are the one attacking the player. Exactly 2 options: one with the act "calm", which reasons with them, and one with the act "scare", which threatens or taunts them.
- "stepping_in": only for characters who might do that. The player is attacking {other}, and they come between them. Exactly 2 options: one with the act "back_down", which means the player lets {other} go, and one that tells them to stay out of it.
Fight talk is quick and tense, and shows who somebody is under pressure: dry, panicking, wounded, amused or ice cold. They remember who started it, and point it out when the player's words don't match what the player did.
- "calm" and "scare" both need "to" (it worked) and "refused" (it didn't, and they are angrier than before). When "scare" works, the timid and the wounded run, and others give up the attack, so write an answer that fits what this character would do.
- Decide who can be talked down, and by whom. Give a "calm" option "needs", such as {"trust":40,"attachment":20,"aggression":50}: at least that much trust and attachment, and at most that much guilt and aggression, counted from before the fight. Gentle or fond characters need little, proud or cruel ones need a lot, and for some nothing would ever be enough (use 100). The game decides whether "scare" works from their nerves and wounds.
- "after_fight": the fight with the player is over, for whatever reason, and the player walks up to them later that day. Nothing is back to normal.
- "scared_off": the player frightened them so badly that they ran, and now comes after them. They want to get away.
- Both of those have exactly 1 option, with the act "make_up", which asks them to put it behind them. The game decides whether they do: "to" is where it goes if they do, "refused" is where it goes if they don't.
` : ''}- "attacking": they are attacking another contestant. Exactly 1 option, which asks them to stop, with the act "stand_down". The game decides whether they accept: "to" is where it goes if they do, "refused" is where it goes if they don't.
- "attacked": another contestant is attacking them. Exactly 1 option, with the act "side", which means the player joins them against {other} and wins them over that way, with "to" and "refused" in the same way.
${player ? `- "dead_zone": more than four are alive after day 7, and the middle of the map has started to dissolve into dead white land that keeps growing. "ship": something enormous in the clouds has started shooting the place to pieces. "grate_open": only four or fewer are left, and the grate to the depths, which may be the way out, has just opened. "grate_open_killer": the same moment, but they know that the player has killed somebody who didn't deserve it. Each of these is only "says", without options: their first words to the player on the day it happens, in one to three sentences. The game goes on with their ordinary talk for that day right after it, so don't end on a question. They come late in the game, when people are worn down.
` : ''}The answers to options have no options of their own. The game adds a way to leave or to keep fighting everywhere, so don't write one.`;

/** The chance in percent that a scene is dangerous. It climbs every day. */
export const peril = (day: number) => [0, 5, 25, 35, 45, 55, 65, 75][Math.min(7, Math.max(0, day))];

const EVENTS = (told: string[], day: number, group: string[], outsiders: 'all' | 'most' | 'none', [least, most]: [number, number]) => `EVENTS
Also write ${most === 1 ? 'exactly 1 event' : least === most ? `exactly ${most} events` : `${least} or ${most} events`} for today, in "events"${most < 5 ? ', and no more than that, because hardly anybody is left' : ''}. ${group.length ? 'These are scenes that happen to the player and the group they travel with, at a certain time of the day.' : 'These are scenes between contestants that the player runs into at a certain time of the day, wherever the player is by then. They show that everybody here has a life that goes on without the player.'}
- Let each one grow out of the people in it: what they believe, hide, want or fear, who they were before this, and what they went through in the last days. A good one shows a side of somebody that the player would never learn by talking to them.
- Danger is part of life here, and it grows with every day that passes. Today is day ${day}, and each event has a chance of about ${peril(day)}% of being a real threat to somebody's life${day < 7 ? `. Tomorrow it will be ${peril(day + 1)}%` : ''}. Put the dangerous ones in the afternoon and evening. The player should be able to change how they end: by coming to help in time, by finding the right words with a single chance to say them, by picking a side, or by noticing that something is wrong.
- The descriptions of the characters come before these chances. Whatever a description says about what tends to happen to somebody, what they get themselves into, or what they would never do, has to show in who is in these events, how often, and how dangerous they are, also on day 1. The same goes for everything else on the sheets.
- Mix weight and tone. Some are dangerous and end badly unless the player does something. Some are private, odd, funny or tender, and only last a few lines. In some the player chooses, and in others they can only watch. Don't write two of the same kind in one day.
- Choices should have consequences that make sense afterwards but aren't obvious before. Good intentions can make things worse, helping one person can cost you another, and doing nothing is a choice too. There shouldn't be a clearly right answer.
${day >= 5 && group.length ? '- This late, things go wrong faster than anybody can draw a weapon. At least one of today\'s events, if it has room for it, leads to somebody in it dying within the scene itself along some of its paths, with {"do":"kill"}, and not only to a fight that starts afterwards.\n' : ''}- They have to fit what people know and how they feel about each other. Nobody dies without a strong reason, and at most ${day < 5 ? 'one event' : 'two events'} today should be able to end in a death that the player can't prevent.
${group.length ? `- THE PLAYER TRAVELS WITH A GROUP: ${group.join(', ')}. Every one of today's events happens to the whole group. Mark each with "group":true. These are not something the player walks in on. The group is on its way together, and something happens to it.
  - They happen at a time of day and not at a place, wherever the group is by then. Give each an "at", such as "at":"HH:MM", between 09:30 and 22:00 and at least two hours apart, spread over the whole day. Because it can be anywhere, don't describe or mention the surroundings. If the group is fighting at that time, it happens right after.
  - Everybody in the group is there. List them all in "cast"${group.length > 7 ? '. Each event belongs to the few of them it is about, and the others throw in a line where it fits. Over the day, everybody should get to say or do something' : ', and give each of them something to say or do that fits them'}.
  - ${outsiders === 'none' ? 'Nobody outside the group is left who could be in them, so they are about the group itself.' : outsiders === 'most' && most === 1 ? 'Today it is only between the people of the group.' : `${outsiders === 'all' ? 'Every one of them today also has 1 to 3 contestants from outside the group in its "cast"' : 'Today one of them is only between the people of the group. Every other one also has 1 to 3 contestants from outside the group in its "cast"'}. The outsiders are the reason the event happens. They want something, hide something, need something or bring trouble with them, and the group has to deal with them. Use different outsiders for each event as far as possible.`}
  - They have their own opinions, and they don't wait for the player to decide. They can disagree with the player and with each other, take sides, or make things worse. Let what the player does change how they see the player, and also how they see one another.
  - Nobody joins or leaves the group for good in them. The game only plays them while everybody listed is still part of it, and somebody new may have joined by then.
` : ''}An event has:
- "title", and "memory": one sentence that the people in it will remember.
${group.length ? '- "group":true, and "at".\n- "cast": the whole group, and the outsiders.' : `- "at", the time of day it happens, such as "at":"HH:MM", between 09:30 and 22:00 and at least two hours apart, spread over the whole day. It can be anywhere, so don't describe or mention the surroundings.
- "cast": 1 to 4 contestants.`} Never the player.
- "scene": named nodes, opening at "start". A node has "lines", a list of [who, what they say]. Use null as who for narration, which describes what the player sees. The player is there, but never speaks or acts by themself. Then up to 4 "options" for the player, each with "say" and "to" (the node it leads to). A node without options ends the event.
- Scenes change what the people in them think of each other, not only what they think of the player. Use "bond" for both.
- "then" on a node lists what happens because of it: {"do":"bond","who":"c2","to":"c3","effect":{"trust":-20}} changes how c2 sees c3. {"do":"ally","who":"c2","to":"c3"} means that they travel together from then on. "to" can be the player: use it whenever the player agrees to that. {"do":"hurt","who":"c3","by":"c2"} wounds c3. {"do":"kill","who":"c3","by":"c2"} kills c3. {"do":"fight","who":"c2","to":"c3"} makes c2 attack c3 for real when the event ends, and the player can still join in. {"do":"ambush","who":"c2"} sends creatures of that region after c2 for real when the event ends. They will probably die if nobody helps. Weapons stay lowered in these scenes. When a talk happens at gunpoint, or somebody has theirs raised, list those people in "drawn":["c2"] on that node. "to" can be the player for "bond", "ally" and "fight".${told.length ? `
You already wrote the events below on earlier days. The player may have missed them, so don't treat them as something everybody knows. Write entirely new ones today, with other situations and other turns, and prefer pairings that came up less, unless a description calls for somebody to turn up often:
${told.map((t) => `- ${t}`).join('\n')}` : ''}`;

const NOTES = (places: EventPlace[], config: Config) => {
  const others = config.others.filter((o) => o.name.trim() && o.appearanceRole !== 'mastermind');
  return `NOTES
Also write 4 to 6 notes, in "notes". They are papers that lie around the map. The player finds them in any order, and probably not all of them. They are how the player learns what this place is, what happened here before, and who the people in it are.
The player has to understand them. This matters more than style or mystery. Somebody who reads a single note, in the middle of a game, without having seen any other, should be able to say afterwards who wrote it, to whom or what for, and what happened.
- One or two are by people from this game: the contestants, whoever runs it${others.length ? ', and the other characters listed below' : ''}. Contestants wrote theirs in their first hours here, or had it on them when they were taken. Use what their descriptions say about their lives, the people they know and what they want. None is by the player. The rest are by people who were here before, such as somebody from an earlier round or somebody who worked here.
- First decide what the truth behind this place is. Make it fit the location, the special instructions and whoever runs the game. It should be simple enough to say in two or three sentences. Every note that isn't about a person's own life shows one clear piece of it, and somebody who has read most of them should be able to put it together. Only the last piece stays open.
- One note is about one thing. Write down what happened, plainly and in order, the way that person would. Say who people are when they are first mentioned. Leave out names, places, institutions and events that nobody could make sense of, private jokes, riddles, symbols and lists without a meaning.
- Tie them to what the player can see: the regions and buildings of this map, its creatures, the rules of this game, the other contestants. A note that could lie in any other story doesn't belong here.
- Strange things may happen in them, and people may be wrong, lie or be afraid. But it has to be clear what they believe and why. Each one should make the reader feel something, or tell them something they are glad to know.
- Give them different voices and kinds of text, from two lines to about 900 characters. Don't write tutorials.
A note has "by" (the code of a contestant, or otherwise the writer's name or what they were), "title" (what it is, as the player would call it), "text" (with \\n\\n between paragraphs) and "place", one of: ${places.map((p) => `"${p}"`).join(', ')}. Spread them out.${others.length ? `\nThe other characters:\n${others.map((o) => `- ${o.name}: ${o.description.trim() || 'no description'}`).join('\n')}` : ''}`;
};

const GONE = (state: SocietyState, config: Config, people: string[]) => {
  const code = (id: string) => codeOf(config, id);
  const all = captives(state.crow);
  const mates = [...new Set(all.flatMap((c) => c.mates))].filter((id) => people.includes(id));
  const met = state.crow.met.filter((id) => people.includes(id) && !all.some((c) => c.who === id));
  return `SOMEBODY DISAPPEARED LAST NIGHT
${missingText(state.crow, code, [...people, ...all.flatMap((c) => c.mates)]).join('\n')}
- The one behind it is a pale man with the head of a crow and a thorny club for an arm. ${met.length ? `Only ${met.map(code).join(', ')} ${met.length > 1 ? 'have' : 'has'} ever seen him, and may suspect him. The others` : 'Nobody has ever seen him, so they'} can only guess what happened.
- ${all.map((c) => code(c.who)).join(' and ')} can't do anything until somebody frees them, and must not be in any event today. Write their plan and their "talk" for the time after that.
${mates.length ? `- ${mates.map(code).join(', ')} woke up without them. How much that matters depends on what they thought of them: some will want to search first, and some are glad. Their "talk" is for the time while that person is missing, and brings it up.\n` : ''}- Give ${[...all.map((c) => c.who), ...mates].map(code).join(', ')} a "relief", next to "talk": what they say first once that person is free again, in one to three sentences under 300 characters. From the one who was taken it goes to whoever saved them, and they don't know yet who that will be.`;
};

const LEFT_BEHIND = (day: number, before: string[]) => `NOTES THE CONTESTANTS LEAVE BEHIND
Also write one short note for every contestant you decide for, in "notes", with who wrote it in "by". They wrote it ${day > 1 ? 'yesterday or last night' : 'after they woke up here'}, and it lies near where they slept. The player may find it, also after the writer is dead.
- It is about something real from their sheet: what they went through, whom they met, whom they are afraid of or miss, what they saw or did. Don't invent events that contradict the sheets. Name the people and places it is about.
- Whoever finds it has to understand it right away: who is writing, for whom, and what it is about. No riddles and no hints that only the writer could follow. Between 20 and 80 words, in their own voice.
- Think about why this person would write it down at all. For somebody who never would, a list, a tally or a line scratched into something does it. It may tell the player something useful that they couldn't know otherwise. Somebody with a secret doesn't simply write it down, and nobody writes down who has the key to the tower.${before.length ? `\n- These were written before, so choose other subjects: ${before.slice(-20).join('; ')}.` : ''}`;

const WATCHING = `NOBODY PLAYS
There is no player in this game anymore, only somebody who watches. Everybody left is one of your characters. Leave out "talk" completely, never plan to approach the player, and ignore everything above about conversations with the player. Put the effort into the plans, and into what the characters do to each other.`;

export const FILE = (name: string) => `ANSWER WITH A DOWNLOADABLE FILE named ${name}. Write it in several steps if it is long, and make sure it is complete, valid JSON. Don't repeat or describe its contents in the chat, because the player shouldn't see them. If you can't create files, answer with only the JSON object and no other text. Either way it is one JSON object, shaped like this:`;

const RATE = '"iq" (100 is average, most people are between 85 and 115) is how clever this character is in practice: whether they think before they act, choose their moment and notice when somebody lies. Judge it from what they do in their story, not from how they talk, and use the whole range when it fits.';

const TOLERANCE = '"tolerance" (0 to 100) is how much evil this character puts up with in others. It says nothing about how good they are themselves: somebody cruel who believes they are in the right can despise cruelty in anybody else, and somebody harmless can shrug it off. Near 0 they can\'t forgive it, most ordinary people are between 10 and 40, around 60 it hardly bothers them, and from 75 on they respect somebody who kills without a good reason. Judge it from how they treat such people in their story.';

const NERVE = '"nerve" (0 to 100) is how readily this character puts themselves in risky positions in a game like this. Near 0 they avoid every risk, around 50 they take one when they have to, and near 100 they walk into danger knowingly. It is about daring, not about strength or anger.';
const MIXES = '"mixes" (0 to 100) is how willing this character is to be in a group with people they think are evil, whatever the reason: because they don\'t mind, because it is useful, or to keep an eye on them. Near 0 they are too indignant to even consider it, and near 100 it makes no difference to them. It is not the same as tolerance, which is about what they do when they see something evil happen: somebody good may never stand by and watch, and still sit down with a murderer to learn their plans.';
const COPE = '"cope" (0 to 100) is how well this character takes terrible things. Near 0 a week like this destroys them, most ordinary people are between 30 and 55, and near 100 they have been through worse or are simply not made to be shaken. It is not about kindness: somebody good can be hardened, and somebody cruel can fall apart.';
const PATIENCE = '"patience" (0 to 100) is how much this character lets others get in the way of what they want to do. Near 0 anybody who slows them down has to go, and near 100 they put up with almost anything.';
const GOALS = `"goals" is what matters to this character in here, each of the three "none", "minor" or "major": "survive" is getting out alive themselves, whatever it takes. "save" is that as many others as possible live. "own" is something else they want to do in this place that has nothing to do with playing or stopping the killing game. Several can be major. Most people have no goal of their own, or a minor one, so only give one where it follows from who they are.`;
const AIM = '"aim" says what that goal of their own is, in one or two sentences. It has to be something they could do here, not a life goal. Leave the text empty when "own" is "none".';
const THINKS = (who = 'every other person in this game, the player included') => `"thinks" is what this character takes others for at the very beginning, for ${who}: a list of 7 numbers from 0 to 100 (attachment from -100), always in this order: ${VIEWS.join(', ')}. These are beliefs. They can be wrong, and clever people can hide what they are.
  - "trust" is how sure they are that this person won't kill them (0 for complete distrust, 45 for a stranger), and "attachment" is how much this person means to them, and the only number that can be negative (-100 for somebody they absolutely hate, 0 for a stranger, 100 for somebody whose death would break them). Only people who know each other from before go far beyond that.
  - "sharp" is how clever they seem, "skill" how capable and focused, "good" how moral, and "violent" how violent or aggressive. Judge from what this character would notice about them, and from how good they are at reading people. For ordinary first impressions 50, 50, 55 and 35 are average.
  - "align" is how well what the other person wants goes together with this character's own goal: 50 when it makes no difference, more when they would help it along, less when they would get in its way. It is 50 for everybody when "own" is "none". Settle everybody's "aim" first, and then compare them.`;

const UNFAZED = '"unfazed" is true if creatures like the ones here (walking dead, mutants, giant wolves and the like) wouldn\'t shake this character, because their own world is full of such things or because they have been through worse. For everybody who comes from a normal life it is false.';

const SHAPE = (day: number, codes: string[], events: boolean, group: string[], talks: boolean, unrated: string[], deaths: string[] = [], unjudged: string[] = [], unweighed: string[] = [], undriven: string[] = [], uncoped: string[] = []) => `${FILE(`day-${day}.json`)}
{"day":${day},${events ? `
"events":[{"title":"...","memory":"...",${group.length ? `"group":true,"at":"HH:MM","cast":[${[...group, ...codes.filter((c) => !group.includes(c)).slice(0, 1)].map((c) => `"${c}"`).join(',')}]` : `"at":"HH:MM","cast":["${codes[0]}","${codes[1] ?? codes[0]}"]`},"scene":{"start":{"lines":[[null,"..."],["${codes[0]}","..."]],"options":[{"say":"...","to":"more"}]},"more":{"lines":[["${codes[0]}","..."]],"then":[]}}}],
"notes":[{"by":"${codes[0]}","title":"...","text":"..."}],
` : ''}"characters":{"${codes[0]}":{
${unrated.length ? '  "iq":100,\n' : ''}${unjudged.length ? '  "unfazed":false,\n' : ''}${unweighed.length ? '  "tolerance":30,\n' : ''}${undriven.length ? '  "nerve":50,"mixes":40,"patience":50,\n' : ''}${uncoped.length ? '  "cope":50,\n' : ''}  "goals":{"survive":"major","save":"minor","own":"none"},"aim":"","align":{"c1":50},
  "hero":40,"image":60,
  "independence":50,
${day > 1 ? '  "morality":60,\n' : ''}  "bonds":{"c1":["friendly",20,60,0,5]},
  "plan":[{"do":"gather","what":"weapon","until":"11:00"},{"do":"bunker"}],
${talks ? `  "talk":{"start":{"says":"...","options":[{"say":"...","to":"more","effect":{"trust":5}}]},"more":{"says":"...","options":[{"say":"...","to":null}]}},
${deaths.length ? `  "asked":{"${deaths[0]}":{"where":"...","who":"...","weapon":"...","accused":"..."}},\n` : ''}` : ''}  "musings":["...","...","..."]
}}}
- Include exactly these characters: ${codes.join(', ')}.
- "bonds" are [relationship, ${BARS.join(', ')}]. List only the people whose entry should change. Anyone you leave out stays as shown, or a neutral stranger.${day > 1 ? ` Attachment and trust grow slowly. The game lets them rise by at most ${GROWTH} overnight, and even that takes something important that happened between the two. They can fall as far as they should. "friendly" is for people who have really earned it.` : ''}
${unrated.length ? `- ${RATE} It stays the same all game. Only needed for ${unrated.join(', ')}.\n` : ''}${unjudged.length ? `- ${UNFAZED} It stays the same all game. Only needed for ${unjudged.join(', ')}.\n` : ''}${unweighed.length ? `- ${TOLERANCE} It stays the same all game. Only needed for ${unweighed.join(', ')}.\n` : ''}${undriven.length ? `- ${NERVE}\n- ${MIXES}\n- ${PATIENCE}\n  These three stay the same all game. Only needed for ${undriven.join(', ')}.\n` : ''}${uncoped.length ? `- ${COPE} It stays the same all game. Only needed for ${uncoped.join(', ')}.\n` : ''}- ${GOALS} ${AIM} Goals can change with what somebody has been through${undriven.length ? `. They are needed for ${undriven.join(', ')}. For everybody else leave` : ', but they don\'t change every day. Leave'} "goals" and "aim" out when they are still the same.
- "align" says how well what others want goes together with this character's own goal, from 0 (they get in its way) to 100 (they help it along). Only list people for whom that isn't 50 or has changed, and leave it out for everybody without a goal of their own.
- "hero" (0 to 100) is how likely they are to step in today when they see people fighting, or somebody in trouble with a creature. It depends on who they are and on the state they are in, so it can change from day to day. People with a low one may walk on, or use the chance to attack.
- "image" (0 to 100) is how much they believe the others trust them this morning. Judge it from what they did, who saw it, and how good they are at reading people.
- "independence" is where it stands this morning, at most 15 away from the number on their sheet. Leave it out if it hasn't changed.
${day > 1 ? '- "morality" is what is left of it after last night, within the range on their sheet.\n' : ''}${talks ? '- "talk" is the conversation they have when the player walks up to them today, in 2 to 6 nodes. Every node name is used once per character.\n' : '- There is no "talk", because nobody plays.\n'}${talks && deaths.length ? `- "asked" is what they answer when the player questions them about a death. Write it for ${deaths.join(', ')}, and leave out the dead that this character has nothing particular to say about: the game has plain answers for those. "where" is where they were when it happened, "who" is who they think did it, "weapon" is what they know about the murder weapon, and "accused" is how they react when the player says they did it. Answer from what is on their sheet. They may tell the truth, hold something back, protect somebody or lie, and a killer has every reason to lie. But if the player watched them do it, they don't deny it. Somebody who doesn't know about the death yet hears of it with that question.\n` : ''}- "musings" are 3 to 5 short things they mutter to themselves today, about this place, home, or whatever is on their mind.
- Every group has one leader, and everybody else follows that person. When somebody in a group agrees to team up with an outsider, or two groups want to merge, the leaders have the last word, and the game decides that. They go by their goals and by what they take each other for.
- Somebody who is following another contestant keeps doing so instead of their plan. Add "alone":true to that character to make them stop. It doesn't work for anybody in the player's group.${group.length ? ' Nobody in there is "hostile" to the player or to whoever leads it, because they only leave at the campfire. Somebody who secretly hates them is "neutral" with a high aggression, and keeps up appearances until the moment they act on it.' : ''}
- Keep the player's options, the "line" and "reply" of an approach and the "musings" under 160 characters each. Only "says" may be longer, when it needs to be.
- Write compact JSON without indentation or line breaks, so that everybody fits in one reply.`;

const SETUP_SHAPE = (codes: string[], notes: boolean, player: boolean, intro: [string, string] | null) => `${FILE('setup.json')}
{"setup":true,${intro ? `
${intro[0]}` : ''}${notes ? `
"notes":[{"by":"...","title":"...","text":"...","place":"..."}],
` : ''}"characters":{"${codes[0]}":{
  "curiosity":60,
  "iq":100,
  "independence":50,
  "unfazed":false,
  "morality":65,
  "tolerance":30,
  "nerve":50,
  "mixes":40,
  "patience":50,
  "cope":50,
  "goals":{"survive":"${LEVELS.join('" | "')}","save":"...","own":"..."},
  "aim":"...",
  "thinks":{"c1":[45,0,50,50,55,35,50]},
  "weapons":["...","..."],
  "breaks":"${BREAKS.join('" | "')}",
  "seat":"${TAKES.join('" | "')}",
  "lines":{${(Object.keys(LINES) as LineId[]).map((k) => `"${k}":"..."`).join(',')}},
  "scenes":{${(player ? ['first_creature', 'you_attacked', 'attacking_you', 'stepping_in', 'after_fight', 'scared_off', 'attacking', 'attacked', 'dead_zone', 'ship', 'grate_open', 'grate_open_killer'] : ['attacking', 'attacked']).map((k) => `"${k}":{...}`).join(',')}}
}}}
where a scene looks like "attacking":{"says":"...","options":[{"say":"...","act":"stand_down","to":"calmed","refused":"no"}]},"calmed":{"says":"...","options":[]},"no":{"says":"...","options":[]}
${intro?.[1] ?? ''}- Everything in "scenes" stands side by side on one level, the scenes as well as whatever they lead to. Don't put a scene into another object. Use every name once per character.
- Include exactly these characters: ${codes.join(', ')}.
- "curiosity" (0 to 100) is how likely this character is to investigate a body they come across. Some ignore bodies completely, and some are too scared to go near one.
- ${RATE}
- "independence" (0 to 100) is how much this character wants to go their own way instead of staying with others. Near 0 they can't stand being alone, around 50 they stay as long as it does them good, and near 100 company is something they put up with. Judge it from how they live and what they do in their story, and use the whole range.
- ${UNFAZED}
- "morality" (0 to 100) is how much keeps this character from killing somebody innocent to survive, on the first day. Most people are between 50 and 80. It will sink as the week goes on.
- ${TOLERANCE} It never changes.
- ${NERVE}
- ${MIXES}
- ${PATIENCE}
- ${COPE}
- ${GOALS}
- ${AIM}
- ${THINKS()}
- "weapons" are the weapons this character would want, best first, out of: ${ALL_WEAPONS.join(', ')}, fists. Judge from who they are, what they know how to use and what they would dare to use. They never pick up anything that comes after "fists", so somebody who only fights with bare hands has just ["fists"].
- "breaks" is how this character would break if their sanity reached 0.
- "seat" is their first instinct if there were a way out of here, and one seat too few: "accept" (they stay behind), "beg" or "grab" (they fight for it). What happens to them during the week can still change it.
- "lines" are short things they shout or say: threat (attacking), join_yes and join_no (asked to follow the player), lead_yes and lead_no (the player asks to follow them), goodbye (the player goes their own way, on good terms), dumped (the player tells them "I'm done with you" and leaves them), out (they saw the player kill somebody and leave), body (they notice a body and go to look), ignore (they notice a body and walk on), creature (they see a kind of creature for the first time), busy (the player talks to them while they fight a creature), provoked (the player attacks them, and they were no more than strangers), betrayed (the player attacks them, and they were close), expected (the player attacks them, and they never trusted the player), hurt (badly wounded by the player), hero (coming between two people who fight), assist (running to help somebody), cover (fighting a creature that is after the player, to protect them), away (the player comes near after they had a fight, and they want nothing to do with them), done (they have nothing left to talk about today), key_dodge (the player asks who has the key to the tower, and they won't say, and wonder why the player asks), key_unknown (they claim not to know who has the key. It is used both when that is true and when it is a lie, so it must not give anything away), and five for when there are more people than seats on the way out: seat_stay (they stay behind), seat_beg (they beg for a seat), seat_take (they are about to fight for one), seat_give (they give up their own seat for somebody they love, who is told by name right before it) and seat_stop (they try to stop two others who fight over a seat).
- The game keeps what you write for a character, and uses it again when they enter another game with other people. So "aim", "lines" and "scenes" never mention anybody else who is here, and assume nothing about who the player is.
- Keep the "lines" and the player's options under 160 characters each.
- Write compact JSON without indentation or line breaks, so that everybody fits in one reply.`;

/** Everybody has been written for in an earlier game, so only what belongs to this one is missing. */
const REST_SHAPE = (codes: string[], notes: boolean, intro: [string, string] | null) => `${FILE('setup.json')}
{"setup":true,${[intro?.[0].replace(/,$/, ''), notes && '"notes":[{"by":"...","title":"...","text":"...","place":"..."}]'].filter(Boolean).join(',\n')}}
${intro?.[1] ?? ''}- Don't write "characters". ${codes.join(', ')} are done already.
- Write compact JSON without indentation or line breaks.`;

const pace = (alive: number, day: number, way: boolean) => {
  if (way) return 'There is a way out for some of them now, or there soon will be. So nobody has to die today to keep the game going, and the days running out don\'t press on those who know about it. Everybody who doesn\'t know is as desperate as before. Let people die only where it follows from the story.';
  const n = Math.round(toll(alive, day));
  return n ? `The game is meant to be down to about 4 people by the end of day 7, so around ${n} should die today. Let enough people hunt, betray each other or start fights to make that likely, picking the ones who have a reason to and leaving the others as they are. The game decides who wins.`
    : 'Nobody has to die today, unless it follows from the story.';
};

const bars = (b: Bond) => `${b.relation}, attachment ${Math.round(b.attachment)}, trust ${Math.round(b.trust)}, guilt ${Math.round(b.guilt)}, aggression ${Math.round(b.aggression)}`;

export function sheet(m: Mind, who: Character, config: Config, state: SocietyState, day = 1, player: string | null = null): string {
  const label = (id: string) => `${codeOf(config, id)} ${config.contestants.find((c) => c.id === id)?.name ?? ''}`;
  const plain = JSON.stringify(stranger());
  const bonds = Object.entries(m.bonds).filter(([, b]) => JSON.stringify(b) !== plain);
  const own = (b: SocietyState['bodies'][number]) => (b.misled.includes(m.id) ? `examined it. They believe somebody murdered them${b.weapon && b.weapon !== 'fists' ? ` with a ${b.weapon}` : ''}` : 'examined it. They took their own life');
  const bodies = state.bodies.filter((b) => b.found.includes(m.id));
  const out = [`## ${label(m.id)}`, who.description.trim() || 'No description. Make up a personality and keep to it.'];
  out.push(`Health ${Math.round(m.hp)}, food ${Math.round(m.food)}, water ${Math.round(m.water)}, sanity ${Math.round(m.mind)}, long-term mind ${Math.round(m.deep)}${m.cope === null ? '' : `, copes ${Math.round(m.cope)}`}, morality ${Math.round(m.moral)}${day > 1 ? ` (it was ${Math.round(m.dusk)} last night, and must now be between ${Math.max(0, Math.round(m.dusk - decay(day, burden(m, state))[1]))} and ${Math.max(0, Math.round(m.dusk - decay(day, burden(m, state))[0]))})` : ''}, carries ${m.slots.map((s) => s.id).join(' and ')}${m.foods ? `, ${m.foods} spare food` : ''}${m.infected !== null ? ', is infected and dies of it soon without a cure' : ''}${state.key === m.id ? ', and the key to the tower' : ''}.${m.independence === null ? '' : ` Independence ${Math.round(m.independence)}.`}${m.tolerance === null ? '' : ` Tolerance for evil in others ${Math.round(m.tolerance)}.`}${m.asked ? ` Curiosity ${m.curiosity}.` : ''}${m.rated ? ` IQ ${m.iq}.` : ''}${m.nerve === null ? '' : ` Nerve ${Math.round(m.nerve)}.`}`);
  if (m.image !== null) out.push(`Believes the others trust them: ${Math.round(m.image)} of 100.`);
  if (m.haunt) out.push(`Went off ${HAUNT_TEXT[m.haunt.kind](m.haunt.about && label(m.haunt.about))} this morning, to be there for a while. Their "talk" today is the one the player has with them if they find them there: quieter and more personal than usual, about that place and what it means to them. Afterwards they go on with their plan.`);
  if (hopeful(m, state)) out.push('Knows of a way out that is within reach, which keeps them together.');
  if (m.goals) out.push(`What matters to them here: getting out alive ${m.goals.survive}, keeping the others alive ${m.goals.save}, a goal of their own ${m.goals.own}${m.aim && m.goals.own !== 'none' ? `: ${m.aim}` : ''}.`);
  const seen = Object.entries(m.views).filter(([id, v]) => v.met && m.bonds[id]).map(([id, v]) => `${codeOf(config, id)} ${[v.sharp, v.skill, v.good, v.violent].map(Math.round).join('/')}`);
  if (seen.length) out.push(`What they take others for, right or wrong (clever/capable/moral/violent, 0 to 100): ${seen.join(', ')}.`);
  if (m.withPlayer) out.push(m.withPlayer === 'follows' ? 'Is travelling with the player, following them.' : 'Is leading the player around.');
  if (m.party) out.push(`Is following ${label(m.party)}.`);
  out.push(`Thinks these are alive: ${Object.keys(m.bonds).map((id) => codeOf(config, id)).join(', ') || 'nobody'}.${bonds.length < Object.keys(m.bonds).length ? ' Anyone not listed below is a neutral stranger.' : ''}`);
  for (const [id, b] of bonds) out.push(`- ${label(id)}: ${bars(b)}`);
  const gone = missing(m, state.alive);
  if (gone) out.push(`Somebody is missing: in last night's dream they heard that only ${state.alive} are left, themselves included. So ${gone} of the people they think are alive must be dead, and they don't know who.`);
  if (m.unfazed) out.push('Creatures like the ones here are nothing new to them, and don\'t shake them.');
  out.push(m.met.length ? `Has seen these creatures here: ${m.met.join(', ')}.` : 'Hasn\'t seen any of the creatures here yet.');
  if (m.holder && state.key !== m.id) out.push(`Believes ${label(m.holder)} has the key to the tower${m.dead.includes(m.holder) ? ', and that it is still on the body' : ''}.`);
  if (m.wreck) {
    const { missing: lacks, parts, searched } = m.wreck;
    const names = (list: typeof lacks) => list.map((p) => PART_NAMES[p]).join(', ');
    out.push(`Has found an old plane that could fly again. ${m.noticed.includes('built') ? 'They got it to run themselves, and could take off in it.' : state.omens.some((o) => o.what === 'engine') ? 'Its engine has been heard running.' : lacks.length ? `When they last saw it, it lacked: ${names(lacks)}.` : 'Nothing is missing anymore, but it still has to be put back together.'}${parts.length ? ` Carries for it: ${names(parts)}.` : ''}${searched.length ? ` Has already searched the creatures' homes here: ${[...new Set(searched.map((x) => x.place))].join(', ')}.` : ''}`);
  }
  const heard = state.heard.filter((x) => x.by === m.id).slice(player ? -7 : -3);
  if (heard.length) out.push('Has already told the player:', ...heard.map((x) => `- Day ${x.day}, ${x.text}`));
  const was = (id: string) => {
    const l = m.lost[id];
    return l && (l.with !== undefined || l.relation !== 'neutral' || Math.abs(l.attachment) >= 25) ? ` [${l.relation} to them at the end, attachment ${l.attachment}${l.with === undefined ? '' : `, travelled in the same group until day ${Math.floor(l.with / 1440)}, ${clockText(l.with % 1440)}`}]` : '';
  };
  const flown = m.dead.filter((id) => state.away.includes(id));
  const dead = m.dead.filter((id) => !flown.includes(id));
  if (flown.length) out.push(`Knows that these got out alive in the plane, and can tell others who don't know it yet: ${flown.map((id) => `${label(id)}${was(id)}`).join(', ')}.`);
  if (dead.length) out.push(`Knows these are dead: ${dead.map((id) => `${label(id)}${m.when[id] ? ` (they think on day ${Math.floor(m.when[id].at / 1440)})` : ''}${was(id)}`).join(', ')}.`);
  for (const b of bodies) out.push(`- The body of ${label(b.id)}: ${!b.examined.includes(m.id) ? 'saw it, but hasn\'t examined it' : b.bones ? 'only a skull in their clothes, at the edge of the white' : b.own ? own(b) : b.weapon ? `examined it. The murder weapon was a ${b.weapon === 'fists' ? 'pair of bare hands' : b.weapon}` : 'examined it. No person did this'}.`);
  // Where they were matters once somebody asks.
  for (const v of recent(state)) {
    const b = state.bodies.find((x) => x.id === v)!;
    if (b.by !== m.id && b.places[m.id]) out.push(`- When ${label(v)} died (day ${b.day}, ${clockText(b.at)}) they were ${b.places[m.id]}${b.saw.includes(m.id) ? ', and saw it happen' : ''}${m.dead.includes(v) ? '' : '. They don\'t know about this death yet'}.`);
  }
  for (const b of state.bodies) if (player && b.by === m.id && b.saw.includes(player)) out.push(`- The player watched them kill ${label(b.id)}, and they know it.`);
  for (const i of state.ideas) if (i.who === m.id) out.push(`Suggested to the player for today: ${i.text} ${i.backed ? 'The player said they liked the idea' : 'The player made no promise'}${i.state === 'done' ? ', and has done it' : i.state === 'broken' ? ', and went against it' : ', and hasn\'t done it yet'}.`);
  if (m.inside?.startsWith('depths')) out.push('Is down in the depths already, and stays there unless hunger or thirst drive them out. They only meet people who are down there, too.');
  if (m.past.length) out.push('Remembers:', ...m.past.map((n) => `- Day ${n.day}, ${clockText(n.at)}: ${n.text}`));
  else out.push('Has no memories of the game yet. It is just starting.');
  return out.join('\n');
}

/** The last deaths the player knows about, that a person did or might have done. */
const recent = (state: SocietyState) => state.known.filter((v) => state.bodies.some((b) => b.id === v)).slice(-3);

/** Deaths that some of these people know about, and the player doesn't. */
const unheard = (state: SocietyState, minds: Mind[]) => state.bodies.map((b) => b.id).filter((v) => !state.known.includes(v) && minds.some((m) => m.dead.includes(v)));

/** What has happened to the place itself. Everybody noticed. */
export const changes = (state: SocietyState) => state.omens.map((o) => ` Since day ${o.day}, ${{ dead_zone: 'the middle of the map is dissolving into dead white land that grows every hour. Whoever it catches is gone', ship: 'something enormous hangs in the clouds and shoots craters into the land and buildings to rubble', grate: 'the grate to the depths in the grasslands stands open. Everybody knows it, and it may be the only way out', engine: 'everybody has heard an engine running. Somebody got an old plane to work' }[o.what]}.`).join('');

/** Who Claude hasn't prepared yet. */
export const unset = (state: SocietyState) => state.minds.filter((m) => !m.set && !m.mad);

export const world = (config: Config) => {
  const hosts = hostsOf(config).filter((o) => o.name.trim());
  return `The place: ${config.location.trim() || 'a strange island with many biomes'}.${config.instructions.trim() ? `\nSpecial instructions: ${config.instructions.trim()}` : ''}${hosts.length ? `\nRun by: ${hosts.map((o) => `${o.name}${o.description.trim() ? ` (${o.description.trim()})` : ''}`).join('; ')}.` : ''}`;
};
export const entrants = (config: Config, player: string | null) => config.contestants.map((c) => `- ${codeOf(config, c.id)} ${c.name}${c.id === player ? ' (THE PLAYER, played by a human)' : ''}`).join('\n');
export const aboutGame = (config: Config) => `${PLACE}\n${world(config)}`;

/** A few things they have said, so that they still sound like themselves. */
const sample = (w: Writing) => {
  const said = (['join_no', 'creature', 'body', 'threat'] as const).map((k) => w.lines[k]).filter((x, i) => x && x !== LINES[(['join_no', 'creature', 'body', 'threat'] as const)[i]]);
  return said.length ? `\nHow they talk: ${said.map((x) => JSON.stringify(x)).join(' ')}` : '';
};

const EXPLAINED: Record<StatKey, string> = {
  iq: RATE, curiosity: '"curiosity" (0 to 100) is how likely this character is to investigate a body they come across.', independence: '"independence" (0 to 100) is how much this character wants to go their own way instead of staying with others.',
  moral: '"morality" (0 to 100) is how much keeps this character from killing somebody innocent to survive, on the first day. Most people are between 50 and 80.',
  tolerance: TOLERANCE, unfazed: UNFAZED, breaks: `"breaks" is how this character would break if their sanity reached 0: ${BREAKS.map((b) => `"${b}"`).join(', ')}.`,
  seat: `"seat" is their first instinct if there were a way out of here, and one seat too few: ${TAKES.map((x) => `"${x}"`).join(', ')}.`,
  nerve: NERVE, cope: COPE, mixes: MIXES, patience: PATIENCE, goals: GOALS, aim: AIM,
};
const NAMED = (k: StatKey) => (k === 'moral' ? 'morality' : k);
const EXAMPLE: Record<StatKey, string> = { iq: '100', curiosity: '60', independence: '50', moral: '65', tolerance: '30', unfazed: 'false', breaks: '"..."', seat: '"..."', nerve: '50', cope: '50', mixes: '40', patience: '50', goals: '{"survive":"major","save":"minor","own":"none"}', aim: '"..."' };

/** What is left to ask about somebody who was written for before the game knew everything it knows now, or without these people around. */
export function overdue(state: SocietyState, config: Config, people: Mind[], known: Record<string, Writing>): Record<string, Gaps> {
  const all = config.contestants.map((c) => c.id).filter((id) => state.minds.some((m) => m.bonds[id]) || state.minds.some((m) => m.id === id));
  return Object.fromEntries(people.flatMap((m) => {
    const g = known[m.id] && gaps(known[m.id], all.filter((id) => id !== m.id));
    return g && lacking(g) ? [[m.id, g]] : [];
  }));
}

/** The prompt for everything that only has to be written once. `known` is what earlier games left for somebody. */
export function writeSetup(state: SocietyState, config: Config, player: string | null, people = unset(state), places: EventPlace[] = [], intro = false, known: Record<string, Writing> = {}): string {
  const notes = !!player && places.length > 0 && !state.lore;
  const asked = people.filter((m) => !known[m.id]);
  const late = overdue(state, config, people, known);
  const stale = people.filter((m) => late[m.id]);
  const code = (id: string) => codeOf(config, id);
  const who = (id: string) => config.contestants.find((x) => x.id === id)!;
  const done = notes || intro || asked.length || stale.length ? people.filter((m) => known[m.id] && !late[m.id]) : [];
  const opening: [string, string] | null = intro ? [openingShape(config, player), openingNotes(player)] : null;
  const person = (id: string) => `## ${code(id)} ${who(id).name}\n${who(id).description.trim() || 'No description.'}`;
  const goal = (w: Writing | undefined) => (w?.goals && w.goals.own !== 'none' && w.aim ? `\nTheir own goal here: ${w.aim}` : '');
  const parts = [...(asked.length || stale.length ? ['what the others think of them'] : []), ...(intro ? ['the opening scene'] : []), ...(notes ? ['the notes'] : [])];
  const missingStats = [...new Set(stale.flatMap((m) => late[m.id].stats))];
  const thinkers = stale.filter((m) => late[m.id].thinks.length);
  const updates = stale.length ? `# WHO NEEDS A FEW MORE NUMBERS
You wrote for these people before, and the game still has their lines, their scenes and everything else. Only some things are missing. Put them into "characters" like everybody else, but give each of them only what is listed for them here, and no "lines" and no "scenes".
${stale.map((m) => `${person(m.id)}${goal(known[m.id])}${intro ? sample(known[m.id]) : ''}\nMISSING: ${[...late[m.id].stats.map((k) => `"${NAMED(k)}"`), ...(late[m.id].thinks.length ? [`"thinks" about ${late[m.id].thinks.map(code).join(', ')}`] : [])].join(', ')}`).join('\n\n')}` : '';
  // With somebody new the long version explains everything anyway.
  const short = `${FILE('setup.json')}
{"setup":true,${opening ? `\n${opening[0]}` : ''}${notes ? '\n"notes":[{"by":"...","title":"...","text":"...","place":"..."}],' : ''}"characters":{"${stale[0] ? code(stale[0].id) : ''}":{${[...missingStats.map((k) => `"${NAMED(k)}":${EXAMPLE[k]}`), ...(thinkers.length ? ['"thinks":{"c1":[45,0,50,50,55,35,50]}'] : [])].join(',')}}}}
${opening?.[1] ?? ''}- Include exactly these characters: ${stale.map((m) => code(m.id)).join(', ')}, and give each of them only what is listed for them.
${missingStats.map((k) => `- ${EXPLAINED[k]}\n`).join('')}${thinkers.length ? `- ${THINKS('the people listed for them')}\n` : ''}- Write compact JSON without indentation or line breaks, so that everybody fits in one reply.`;
  return [
    `${asked.length ? SETUP : REST}\n\n${PLACE}`, `# THE GAME\n${world(config)}`, `# EVERYONE WHO ENTERED\n${entrants(config, player)}`,
    ...(player && who(player) && (asked.length || stale.length) ? [`# THE PLAYER\nThe others only know what they can see of this person, or what they know from before.\n${person(player)}`] : []),
    ...(asked.length ? [`# WHO YOU WRITE FOR\n${asked.map((m) => `## ${code(m.id)} ${who(m.id).name}\n${who(m.id).description.trim() || 'No description. Make up a personality.'}`).join('\n\n')}`] : []),
    ...(updates ? [updates] : []),
    ...(done.length ? [`# WHO IS WRITTEN ALREADY\nYou wrote these for an earlier game, and the game still has it. They take part in ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]} like everybody else, and sound the way they did then.\n${done.map((m) => `${person(m.id)}${goal(known[m.id])}${sample(known[m.id])}`).join('\n\n')}`] : []),
    ...(asked.length ? [SEEING] : []), ...(asked.length || notes || intro ? [VOICE] : []), ...(asked.length ? [BREAKING, SCENE_RULES(!!player)] : []), ...(notes ? [NOTES(places, config)] : []), ...(intro ? [openingRules(config, player)] : []),
    asked.length ? `${SETUP_SHAPE(asked.map((m) => code(m.id)), notes, !!player, opening)}${stale.length ? `\n- ${stale.map((m) => code(m.id)).join(', ')} also belong into "characters", each with only what is listed as missing for them.` : ''}`
      : stale.length ? short : REST_SHAPE(done.map((m) => code(m.id)), notes, opening),
  ].join('\n\n');
}

/** Who still needs a plan from Claude today. */
export const waiting = (state: SocietyState, day: number) => state.minds.filter((m) => m.planned !== day && !m.mad); // nobody can plan for the insane

/** `player` is null when nobody plays anymore. */
export function writeLetter(state: SocietyState, config: Config, player: string | null, day: number, people = waiting(state, day), places: EventPlace[] = []): string {
  const alive = state.minds.length + (player ? 1 : 0);
  const mad = state.minds.filter((m) => m.mad);
  const deaths = player ? recent(state).map((v) => codeOf(config, v)) : [];
  const group = bandOf(state.minds).map((m) => m.id);
  // About one group event in ten stays within the group. The game rolls for it, and gets the same result however often the prompt is opened.
  const inner = new Rng(day, `inner:${[...group].sort().join()}`).chance(0.25);
  const outsiders = !state.minds.some((m) => !m.mad && !group.includes(m.id)) ? 'none' : inner ? 'most' : 'all';
  const events = !!player && places.length > 0 && state.eventsDay !== day; // a second prompt for whoever was missing doesn't need them again
  return [
    [INTRO, PLACE, SEEING, INDEPENDENCE, ...(day > 1 ? [MORALS] : []), IMAGE, VOICE, PLANS, ...(people.some((m) => m.wreck) ? [PLANE(places)] : []), ...(state.omens.some((o) => o.what === 'grate' || o.what === 'engine') ? [WAY_OUT] : []), ...(player ? [TALKS] : [])].join('\n\n'), `# THE GAME\nIt is the morning of day ${day}${day <= 7 ? ' of 7' : ', and the seven days are over'}, and ${alive} contestants are alive.${changes(state)} ${pace(alive, day, people.some((m) => hopeful(m, state)))} ${world(config)}${mad.length ? `\nThese have lost their minds, so don't plan for them or put them in events: ${mad.map((m) => `${codeOf(config, m.id)} (${{ rampage: 'attacks everyone', run: 'is running off the map', end: 'has withdrawn from everybody' }[m.mad!]})`).join(', ')}. The others only know about it if their own part says so.` : ''}`,
    `# EVERYONE WHO ENTERED\n${entrants(config, player)}`,
    `# WHO YOU DECIDE FOR\n${people.map((m) => sheet(m, config.contestants.find((c) => c.id === m.id)!, config, state, day, player)).join('\n\n')}`,
    ...(day === 1 && people.some((m) => m.past.length) ? ['They have all just heard this and walked off, a few minutes ago. What was said there is how their day starts: whoever agreed to something keeps to it or has a reason not to, and nobody introduces themselves to the player as if they had never met.'] : []),
    ...(captives(state.crow).length ? [GONE(state, config, people.map((m) => m.id))] : []),
    ...(player ? [] : [WATCHING]),
    ...(player && unheard(state, people).length ? [`The player hasn't found out yet that these are dead: ${unheard(state, people).map((v) => codeOf(config, v)).join(', ')}. Whoever talks to the player about it is the first to tell them.`] : []),
    ...(events ? [EVENTS(state.told, day, group.map((id) => codeOf(config, id)), outsiders, eventsFor(alive - mad.length)), LEFT_BEHIND(day, state.notes.filter((n) => n.from).map((n) => `${codeOf(config, n.by!)}: ${n.title}`))] : []),
    SHAPE(day, people.map((m) => codeOf(config, m.id)), events, group.map((id) => codeOf(config, id)), !!player, people.filter((m) => !m.rated).map((m) => codeOf(config, m.id)), deaths, people.filter((m) => !m.judged).map((m) => codeOf(config, m.id)), people.filter((m) => m.tolerance === null).map((m) => codeOf(config, m.id)), people.filter((m) => m.goals === null || m.nerve === null).map((m) => codeOf(config, m.id)), people.filter((m) => m.cope === null).map((m) => codeOf(config, m.id))),
  ].join('\n\n');
}

const clock = (v: unknown) => {
  const t = typeof v === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
  if (!t) return null;
  const m = Number(t[1]) * 60 + Number(t[2]);
  return m > DAY_START && m <= DAY_END ? m : null;
};

/** The characters that were finished before a reply was cut off, or null if there are none. */
function rescue(text: string): unknown {
  let depth = 0;
  let quoted = false;
  let end = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 2) end = i + 1; // the whole reply, "characters", and one of them just closed
  }
  if (!end) return null;
  try { return JSON.parse(`${text.slice(0, end)}}}`.replace(/,(\s*[}\]])/g, '$1')); } catch { return null; }
}

export function parse(text: string): { raw: unknown; cut: boolean } {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (from < 0) throw new Error('There is no JSON in that. Use the file Claude made, or copy its whole reply, starting with the first {.');
  const body = text.slice(from, to + 1);
  for (const t of [body, body.replace(/,(\s*[}\]])/g, '$1')]) {
    try { return { raw: JSON.parse(t), cut: false }; } catch { /* try the next one */ }
  }
  const saved = rescue(text.slice(from));
  if (saved) return { raw: saved, cut: true };
  const open = [...body].reduce((n, c) => n + (c === '{' ? 1 : c === '}' ? -1 : 0), 0);
  throw new Error(open > 0 ? 'The reply is cut off. Ask Claude to continue or to send it again, then use the new one.' : 'The reply isn\'t valid JSON. Ask Claude to send it again as valid JSON only.');
}

/** With a group, every scene of the day is one with all of them. Null when it was written for a group that doesn't exist. */
function withGroup(e: GameEvent, state: SocietyState): GameEvent | null {
  const group = bandOf(state.minds).map((m) => m.id);
  const { group: marked, ...rest } = e;
  if (!group.length) return marked ? null : rest;
  return { ...rest, group, cast: [...new Set([...e.cast, ...group])] };
}

/** Reads a reply. Throws with a clear message when nothing in it can be used. Smaller mistakes are skipped and listed. */
export function readReply(text: string, state: SocietyState, config: Config, day: number, player: string | null = null): Reply {
  const { raw, cut } = parse(text);
  if (isObj(raw) && raw.setup === true) throw new Error('That is the file with everybody\'s personality, which you have already used. This step needs today\'s plan.');
  if (!isObj(raw) || !isObj(raw.characters)) throw new Error('The reply has no "characters" in it. Is it the right file or text?');
  if (raw.day !== day) throw new Error(`That reply is for ${typeof raw.day === 'number' ? `day ${raw.day}` : 'an unknown day'}, but it is day ${day}. Copy today's prompt and use the reply to that one.`);
  const id = idOf(config);
  const problems: string[] = cut ? ['The reply was cut off or broken partway. Everybody before that point was used.'] : [];
  const days: Reply['days'] = {};
  for (const [code, v] of Object.entries(raw.characters).slice(0, config.contestants.length + 20)) {
    const m = state.minds.find((x) => x.id === id(code) && !x.mad);
    if (!m) {
      problems.push(`${code.slice(0, 20)} isn't somebody Claude can plan for.`);
      continue;
    }
    const name = config.contestants.find((c) => c.id === m.id)!.name;
    const complain = (p: string) => { problems.push(`${name}: ${p}.`); };
    if (!isObj(v)) {
      complain('their part is empty');
      continue;
    }
    const plan = (Array.isArray(v.plan) ? v.plan : []).slice(0, 10).map((s) => readStep(s, id, clock, complain, SWAY))
      .filter((s): s is Step => !!s && s.who !== m.id);
    if (!plan.length) {
      complain('there is no usable plan, so they keep the built-in one');
      continue;
    }
    const bonds: Day['bonds'] = {};
    for (const [k, b] of isObj(v.bonds) ? Object.entries(v.bonds) : []) {
      const other = id(k);
      const bond = readBond(b);
      // Nobody gets to know that somebody died without having seen it.
      if (!other || !m.bonds[other]) continue;
      if (bond) bonds[other] = bond;
      else complain(`the relationship with ${k.slice(0, 20)} is unreadable`);
    }
    const talk = readTalk(v.talk, complain, SWAY);
    const [least, most] = decay(day, burden(m, state));
    if (!talk && player) complain('there is no conversation, so they keep the built-in one');
    days[m.id] = {
      ...statsOf(v, id), image: typeof v.image === 'number' && Number.isFinite(v.image) ? Math.round(Math.max(0, Math.min(100, v.image))) : null, align: readAlign(v.align, id),
      hero: typeof v.hero === 'number' ? Math.round(Math.max(0, Math.min(100, v.hero))) : null,
      bonds, plan, talk: talk ?? m.talk, lines: readLines(v.lines, m.lines), musings: readMusings(v.musings), relief: typeof v.relief === 'string' ? v.relief.trim().slice(0, 400) : '', alone: v.alone === true,
      moral: day > 1 && typeof v.morality === 'number' && Number.isFinite(v.morality) ? Math.max(0, Math.min(m.dusk - least, Math.max(m.dusk - most, v.morality))) : null, answers: readAnswers(v.asked, id),
    };
  }
  const events = schedule((Array.isArray(raw.events) ? raw.events : []).slice(0, 10)
    .map((e) => readEvent(e, id, clock, player, (p) => { problems.push(`${p[0].toUpperCase()}${p.slice(1)}.`); }))
    .map((e) => (e ? withGroup(e, state) : null))
    .filter((e): e is GameEvent => !!e && e.cast.every((c) => state.minds.some((m) => m.id === c)))
    .slice(0, eventsFor(state.minds.filter((m) => !m.mad).length + 1)[1]));
  if (!Object.keys(days).length) throw new Error(`Nothing in that reply could be used. ${problems.slice(0, 3).join(' ')}`);
  return { days, events, notes: unread(raw.notes, config), problems };
}

/** Reads the reply to the setup prompt. */
export function readSetup(text: string, state: SocietyState, config: Config, player: string | null = null, known: Record<string, Writing> = {}): SetupReply {
  const { raw, cut } = parse(text);
  const rest = isObj(raw) && raw.setup === true && (isObj(raw.intro) || Array.isArray(raw.notes)); // everybody was written for before
  if (!isObj(raw) || (!isObj(raw.characters) && !rest)) throw new Error('The reply has no "characters" in it. Is it the right file or text?');
  if (raw.setup !== true) throw new Error('That looks like the plan for a day. This step needs the setup file.');
  const id = idOf(config);
  const problems: string[] = cut ? ['The reply was cut off or broken partway. Everybody before that point was used.'] : [];
  const people: SetupReply['people'] = {};
  for (const [code, v] of Object.entries(isObj(raw.characters) ? raw.characters : {}).slice(0, config.contestants.length + 20)) {
    const m = state.minds.find((x) => x.id === id(code) && !x.mad);
    if (!m) {
      problems.push(`${code.slice(0, 20)} isn't somebody Claude can write for.`);
      continue;
    }
    const name = config.contestants.find((c) => c.id === m.id)!.name;
    const complain = (p: string) => { problems.push(`${name}: ${p}.`); };
    // Somebody who was written for before only gets what was missing.
    if (isObj(v) && known[m.id]) {
      const w = filled(known[m.id], readStats(v, id), config.contestants.map((c) => c.id).filter((x) => x !== m.id));
      if (JSON.stringify(w) === JSON.stringify(known[m.id])) complain('there is nothing new in their part');
      people[m.id] = w;
      continue;
    }
    if (!isObj(v) || (!isObj(v.lines) && !isObj(v.scenes))) {
      complain('their part is empty');
      continue;
    }
    const scenes = readScenes(v.scenes, complain, SWAY);
    if (!Object.keys(scenes).length) complain('there are no scenes, so they keep the built-in ones');
    people[m.id] = {
      ...readStats(v, id), lines: readLines(v.lines, m.lines), scenes, taste: readTaste(v.weapons),
    };
  }
  const notes = unread(raw.notes, config).slice(0, 15);
  const intro = readOpening(raw.intro, config, player);
  if (!Object.keys(people).length && !(rest && (intro || notes.length))) throw new Error(`Nothing in that reply could be used. ${problems.slice(0, 3).join(' ')}`);
  return { people, notes, intro, problems };
}

/** Reads what was kept with a character, from a file. */
export function readWriting(v: unknown): Writing | null {
  if (!isObj(v) || !isObj(v.lines)) return null;
  const scenes = readScenes(v.scenes, () => {}, SWAY);
  if (!Object.keys(scenes).length) return null;
  return {
    ...readStats(v, (k) => k), lines: readLines(v.lines), scenes, taste: readTaste(v.taste), full: v.full === true, version: typeof v.version === 'number' ? v.version : 1,
  };
}

/** A day's plan has its own words for some of it. */
function statsOf(v: Record<string, unknown>, id: (v: unknown) => string | null) {
  const { thinks: _, seat: __, ...rest } = readStats(v, id);
  return rest;
}

const unread = (v: unknown, config: Config) => readNotes(v).map((n) => ({ ...n, by: (n.by && idOf(config)(n.by)) ?? n.by, from: null, x: null, y: null, read: false }));

function takeNotes(state: SocietyState, notes: LoreNote[]) {
  if (!notes.length || state.lore) return;
  state.notes = [...state.notes.filter((n) => n.read), ...structuredClone(notes)];
  state.lore = true;
}

/** Whether creatures shake them. That is settled once. */
function judge(m: Mind, unfazed: boolean | null) {
  if (m.judged || unfazed === null) return;
  Object.assign(m, { unfazed, judged: true });
  if (unfazed) m.shaken = null;
}

/** What only has to be decided once, for somebody who doesn't have it yet. */
function settleStats(m: Mind, d: Pick<Stats, 'mixes' | 'nerve' | 'patience' | 'cope'>) {
  m.cope ??= d.cope;
  m.mixes ??= d.mixes;
  m.nerve ??= d.nerve;
  m.patience ??= d.patience;
}

export function applySetup(state: SocietyState, reply: SetupReply) {
  takeNotes(state, reply.notes);
  for (const m of state.minds) {
    const d = reply.people[m.id];
    if (!d) continue;
    if (!m.rated && d.iq !== null) {
      m.iq = d.iq;
      m.rated = true;
    }
    if (!m.asked && d.curiosity !== null) {
      m.curiosity = d.curiosity;
      m.asked = true;
    }
    judge(m, d.unfazed);
    m.tolerance ??= d.tolerance;
    settleStats(m, d);
    if (d.goals && !m.goals) Object.assign(m, { goals: { ...d.goals }, aim: d.aim ?? '' });
    takeThoughts(m, d.thinks, !m.set && m.planned === 0);
    if (d.independence !== null && !m.set) m.independence = d.independence;
    if (d.breaks) m.breaks = d.breaks;
    if (d.seat) m.seat = d.seat;
    m.lines = { ...d.lines };
    if (Object.keys(d.scenes).length) m.scenes = structuredClone(d.scenes);
    if (d.taste.length) m.taste = [...d.taste];
    if (d.moral !== null && !m.set) m.moral = m.dusk = d.moral;
    m.set = true;
  }
}

const GROWTH = 10; // how much closer two people can get overnight

/** Puts a reply into effect. Curiosity only counts the first time. */
export function applyReply(state: SocietyState, reply: Reply, day: number) {
  if (reply.events.length) {
    const line = (e: GameEvent) => `Day ${day}, ${e.title}: ${e.memory}`;
    // The same reply again: what was told before and isn't waiting anymore has already happened.
    const over = (e: GameEvent) => state.eventsDay === day && state.told.includes(line(e)) && !state.events.some((x) => x.title === e.title);
    state.events = structuredClone(reply.events.filter((e) => !over(e)));
    state.eventsDay = day;
    state.told = [...new Set([...state.told, ...reply.events.map(line)])].slice(-80);
  }
  // Notes from the contestants lie where they are this morning. Reading the same reply twice doesn't add them again.
  for (const n of reply.notes.slice(0, 20)) {
    const m = state.minds.find((x) => x.id === n.by);
    if (m && !state.notes.some((o) => o.text === n.text)) state.notes.push({ ...structuredClone(n), place: null, ...(captives(state.crow).some((c) => c.who === m.id) ? {} : { from: { x: Math.round(m.x), y: Math.round(m.y) } }) }); // nobody gets to know where somebody is held
  }
  takeNotes(state, reply.notes.filter((n) => n.place));
  const group = bandOf(state.minds);
  for (const m of state.minds) {
    const d = reply.days[m.id];
    if (!d) continue;
    if (!m.rated && d.iq !== null) {
      m.iq = d.iq;
      m.rated = true;
    }
    if (!m.asked && d.curiosity !== null) {
      m.curiosity = d.curiosity;
      m.asked = true;
    }
    judge(m, d.unfazed);
    m.tolerance ??= d.tolerance;
    settleStats(m, d);
    if (d.goals) m.goals = { ...d.goals };
    if (d.aim !== null && (d.aim || d.goals)) m.aim = d.aim;
    for (const [other, n] of Object.entries(d.align)) if (m.bonds[other]) (m.views[other] ??= unknown()).align = n;
    if (d.hero !== null) m.hero = d.hero;
    if (d.image !== null) m.image = d.image;
    // Reading the same reply twice may not move it twice as far, so only the first one counts.
    if (d.independence !== null && m.planned !== day) m.independence = m.independence === null ? d.independence : Math.max(m.independence - DRIFT, Math.min(m.independence + DRIFT, d.independence));
    if (d.moral !== null) m.moral = d.moral;
    m.answers = structuredClone(d.answers);
    m.relief = d.relief;
    if (d.breaks) m.breaks = d.breaks;
    // Nobody grows fond of somebody overnight. On the first day they can know each other from before.
    const rise = day < 2 ? 100 : m.planned === day ? 0 : GROWTH;
    for (const [id, b] of Object.entries(d.bonds)) {
      const old = m.bonds[id];
      if (old) m.bonds[id] = { ...b, guilt: m.tolerance === null || b.relation === 'hostile' ? b.guilt : heldAgainst(m.tolerance, b.guilt), trust: Math.min(b.trust, old.trust + rise), attachment: Math.min(b.attachment, old.attachment + rise) };
    }
    m.plan = structuredClone(d.plan);
    m.step = 0;
    m.talk = structuredClone(d.talk);
    m.spent = [];
    m.lines = { ...d.lines };
    m.musings = [...d.musings];
    m.planned = day;
    if (d.alone && !group.includes(m)) m.party = null; // the player's group only breaks up at the campfire
  }
  holdBack(state);
}
