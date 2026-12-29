// The daily letter: one prompt to paste into Claude, and the reply turned back into plans.
import { DAY_END, DAY_START, clockText, hostsOf } from '../data/types.ts';
import type { Character, Config } from '../data/types.ts';
import { ACTS, BARS, BREAKS, LINES, OUTCOMES, isObj, missing, readBond, readEvent, readLines, readMusings, readNotes, readStep, readTalk, stranger, toll } from './mind.ts';
import type { Bond, Break, EventPlace, GameEvent, LineId, LoreNote, Mind, SocietyState, Step, Talk } from './mind.ts';
import { placeName } from './events.ts';

const SWAY = 30; // the most one answer can move a bar

export interface Day { curiosity: number | null; hero: number | null; breaks: Break | null; bonds: Record<string, Bond>; plan: Step[]; talk: Talk; lines: Record<LineId, string>; musings: string[]; alone: boolean }
export interface Reply { days: Record<string, Day>; events: GameEvent[]; notes: LoreNote[]; problems: string[] }

/** Short names for everyone, because two contestants can share a name. */
export const codeOf = (config: Config, id: string) => `c${config.contestants.findIndex((c) => c.id === id) + 1}`;
const idOf = (config: Config) => (v: unknown) => {
  const n = typeof v === 'string' ? /^c(\d+)$/i.exec(v.trim()) : null;
  return n ? config.contestants[Number(n[1]) - 1]?.id ?? null : null;
};

const RULES = `You are playing the contestants of a battle royale video game. Each morning you decide how every contestant below feels and what they plan to do that day. The game acts it out. Stay true to each character's description and to what they have been through. People can be kind, petty, scared, funny or cruel. Not everyone should behave the same way, and they only know what is written under their own name.

WHERE THEY ARE
Until yesterday they were ordinary people living ordinary lives. Then they suddenly woke up here, among strangers, and were told to kill each other. The place hardly seems like Earth: snow lies right next to desert, towns stand empty, a white fog swallows whole regions, and creatures that shouldn't exist walk around. Nobody knows where they are, how they got here or why it was them. Let that show in everything they say. They are confused, homesick, in denial, furious or fascinated, whichever fits the person, and they mention the lives they were pulled out of. It changes over the days: shock at first, then coping, going numb or falling apart. It never becomes normal.
Every night they all have the same dream: they stand on top of a tower with whoever is running this, who tells them how many contestants are still alive, but never who. They remember it in the morning.

HOW THEY SEE EACH OTHER
A relationship is one of:
- ally: sticks with them and follows them
- friendly: helps if they see them attacked, but doesn't follow
- neutral: ignores them
- hostile: attacks on sight
Behind it are four secret bars from 0 to 100:
- attachment: how much their death would hurt
- trust: how sure they are that this person won't kill them
- guilt: how likely they think it is that this person has been killing contestants
- aggression: how likely they are to turn on this person. High for low trust with high guilt, or for an easy target they feel nothing for. Some people snap as the days go by.
Bars move by a believable amount from day to day. Killing somebody they love needs a very good reason.

WHEN SOMEBODY'S MIND GIVES OUT
Everybody has a sanity from 0 to 100. Fear, violence, loss and time in this place wear it down. At 0 they break for good, and the game takes over from there. You decide in advance how each of them would break, in "breaks":
- "rampage": they attack everyone they see, friends included
- "run": they run off the map into the fog and never come back
- "end": they go off alone and take their own life. Never describe how, not even in hints
Choose what follows from who they are and what they have been through, not what is most dramatic. All three should be possible in a group like this. The lower somebody's sanity is, the more it should show in how they talk and what they plan.

WHAT THEY CAN PLAN (3 to 6 steps, in order. Walking to another region takes 1 to 2 hours on the clock, and most steps take 2 to 4)
- {"do":"investigate","who":"c2"} examine the body of somebody they know is dead
- {"do":"search"} look for the body of somebody who must have died without them knowing. Only for characters whose sheet says somebody is missing. Whether they would do that depends on their curiosity, on how much they care and on how scared they are, so many won't
- {"do":"hunt","who":"c2","why":"justice" | "game" | "grudge"}
- {"do":"gather","what":"weapon" | "food" | "water" | "lowest","count":2}
- {"do":"explore","count":2} walk to that many new places
- {"do":"approach","who":"c2","about":"murder" | "item" | "ally" | "pester" | "key", ...} "key" asks for the key to the tower
- {"do":"progress"} work towards the tower: drop the wall around downtown, then find the key. One person carries it, and it stays on their body when they die. They search bodies and ask people for it
- {"do":"bunker"} hide indoors
Every step can have "until":"14:30" (24-hour clock, days run from 08:00 to 24:00). A step ends when it is done, at that time, or after "count" times.
Approaching ANOTHER CONTESTANT: decide how it goes. Add "outcome": ${OUTCOMES.map((o) => `"${o}"`).join(' | ')}, "line" (what they say) and "reply" (the answer they get).
Approaching THE PLAYER: never decide what the player does. Add "talk", a conversation written for that moment.

CONVERSATIONS
An object of named nodes, opening at "start". Each node has "says" and up to 4 "options" for the player. An option has "say", "to" (the next node, or null to end it), and optionally "effect" (changes to attachment, trust, guilt or aggression, from -30 to 30) and "act": ${ACTS.map((a) => `"${a}"`).join(' | ')}.
- "search" checks the player for a murder weapon this contestant knows about. "to" is where it goes if they are clean, "found" is where it goes if they are not.
- "give_food" hands over the player's food. "give_key" hands over the key to the tower. The game hides both when the player doesn't have them. "ally" makes them allies. "fight" starts a fight.
- "stand_down" asks them to stop attacking the person they are fighting. "side" means the player joins them against that person and becomes their ally. The game decides whether they accept: "to" is where it goes if they do, "refused" is where it goes if they don't.
Besides "start", a character's own "talk" can open at these nodes when the player talks to them at such a moment:
- "first_creature": they have just seen a creature for the first time, and it shook them. Only for characters who haven't seen one yet.
- "attacking": they are attacking another contestant. Offer the player a way to make them stand down.
- "attacked": another contestant is attacking them. Offer the player a way to side with them.
- "you_attacked": the player has started hitting them, and wants to say something in the middle of the fight.
- "attacking_you": they are the one attacking the player.
- "stepping_in": only for characters with a "hero" of 50 or more. The player is attacking {other}, and they come between them. One option should have the act "back_down", which means the player lets {other} go.
Fight talk is quick and tense, and shows who somebody is under pressure: dry, panicking, wounded, amused or ice cold. Open with a remark that fits how they feel about the player. Give the player 3 or 4 very different things to say, such as reasoning, threatening, mocking or egging them on, and give each its own short answer. Most answers change nothing, and that is fine. They remember who started it, and point it out when the player's words don't match what the player did.
- "calm" is an attempt to talk them out of the fight, and "scare" an attempt to frighten them off. Both need "to" (it worked) and "refused" (it didn't, and they are angrier than before). Offer each at most once per fight node.
- Decide who can be talked down, and by whom. Give a "calm" option "needs", such as {"trust":40,"attachment":20,"aggression":50}: at least that much trust and attachment, and at most that much guilt and aggression, counted from before the fight. Gentle or fond characters need little, proud or cruel ones need a lot, and for some nothing would ever be enough (use 100). The game decides whether "scare" works from their nerves and wounds.
You don't know yet who or what it will be, so write {other} for that contestant's name and {creature} for the kind of creature.
What a contestant says in "says" is normally short, but there is no need to cut it down when they have a lot to say, for example when they are explaining something or telling the player what they know. It can then run to several paragraphs (up to 4000 characters), separated with \\n\\n inside the text. Don't make it long for its own sake.
Suspicious answers raise guilt, kind ones raise trust. The game adds the options about tagging along by itself, so leave those out.`;

const EVENTS = (places: EventPlace[]) => `EVENTS
Also write 4 to 8 events for today, in "events". These are scenes between contestants that the player walks in on when they reach a place. They show that everybody here has a life that goes on without the player.
- Let each one grow out of the people in it: what they believe, hide, want or fear, who they were before this, and what they went through in the last days. A good one shows a side of somebody that the player would never learn by talking to them.
- Mix weight and tone. Some are dangerous and end badly unless the player does something. Some are private, odd, funny or tender, and only last a few lines. In some the player chooses, and in others they can only watch. Don't write two of the same kind in one day.
- Choices should have consequences that make sense afterwards but aren't obvious before. Good intentions can make things worse, helping one person can cost you another, and doing nothing is a choice too. There shouldn't be a clearly right answer.
- They have to fit what people know and how they feel about each other. Nobody dies without a strong reason, and at most one event a day should be able to kill somebody.
An event has:
- "title", and "memory": one sentence that the people in it will remember.
- "place", one of: ${places.map((p) => `"${p}"${placeName(p) === p ? '' : ` (${placeName(p)})`}`).join(', ')}. Spread them out.
- "from" and "until", if it only fits a part of the day.
- "cast": 1 to 4 contestants. Never the player.
- "scene": named nodes, opening at "start". A node has "lines", a list of [who, what they say]. Use null as who for narration, which describes what the player sees. The player is there, but never speaks or acts by themself. Then up to 4 "options" for the player, each with "say" and "to" (the node it leads to). A node without options ends the event.
- "then" on a node lists what happens because of it: {"do":"bond","who":"c2","to":"c3","effect":{"trust":-20}} changes how c2 sees c3. {"do":"ally","who":"c2","to":"c3"}. {"do":"hurt","who":"c3","by":"c2"} wounds c3. {"do":"kill","who":"c3","by":"c2"} kills c3. {"do":"fight","who":"c2","to":"c3"} makes c2 attack c3 for real when the event ends, and the player can still join in. "to" can be the player for "bond", "ally" and "fight".`;

const NOTES = (places: EventPlace[]) => `NOTES
The game is just starting, so also write 8 to 15 notes, in "notes". They are papers, scribbles and records that lie around the map. The player finds them in any order, and probably not all of them. Together they widen the world and hint at what happened here, and at what this game really is.
- First decide for yourself what the truth behind this place is. Make it fit the location, the special instructions and whoever runs the game. Never state it anywhere, and don't let any single note explain it.
- Each note was written by one particular person, for a reason of their own and for a reader of their own. It can be anybody: people who lived or worked here long before, somebody who only passed through, people from an earlier round, one of today's contestants, or whoever runs this. They don't know that they are leaving clues.
- Everybody knows only their own small corner. They explain what they see with their trade, their faith, their loyalties or their fears, and they are often wrong. Two notes may contradict each other.
- They take their own world for granted. They mention people, places, institutions and events that they don't explain, so that a much bigger history can be felt behind the page. Let a few of those names and events come back in other notes, seen from another side.
- Start from something ordinary and personal, and let what is wrong here come in through the side door. Be specific, and rather understate than exaggerate. What the writer avoids saying is often the best part.
- Vary the kind of text, the voice, the education and the age of the writer, how old the note is, and the length: from two lines to about 1500 characters. No two should feel alike. Don't write instructions or hints for playing the game.
A note has "title" (what it is, as the player would call it), "text" (with \\n\\n between paragraphs) and "place", one of: ${places.map((p) => `"${p}"`).join(', ')}. Spread them out.`;

const WATCHING = `NOBODY PLAYS
There is no player in this game anymore, only somebody who watches. Everybody left is one of your characters. Leave out "talk" completely, never plan to approach the player, and ignore everything above about conversations with the player. Put the effort into the plans, and into what the characters do to each other.`;

const SHAPE = (day: number, first: boolean, codes: string[], events: boolean, notes: boolean, talks: boolean) => `ANSWER WITH A DOWNLOADABLE FILE named day-${day}.json. Write it in several steps if it is long, and make sure it is complete, valid JSON. Don't repeat or describe its contents in the chat, because the player shouldn't see them. If you can't create files, answer with only the JSON object and no other text. Either way it is one JSON object, shaped like this:
{"day":${day},${events ? `
"events":[{"title":"...","memory":"...","place":"...","from":"10:00","until":"18:00","cast":["${codes[0]}","${codes[1] ?? codes[0]}"],"scene":{"start":{"lines":[[null,"..."],["${codes[0]}","..."]],"options":[{"say":"...","to":"more"}]},"more":{"lines":[["${codes[0]}","..."]],"then":[]}}}],
` : ''}${notes ? `"notes":[{"title":"...","text":"...","place":"..."}],
` : ''}"characters":{"${codes[0]}":{
${first ? '  "curiosity":60,\n' : ''}  "hero":40,
  "breaks":"${BREAKS.join('" | "')}",
  "bonds":{"c1":["friendly",20,60,0,5]},
  "plan":[{"do":"gather","what":"weapon","until":"11:00"},{"do":"bunker"}],
${talks ? `  "talk":{"start":{"says":"...","options":[{"say":"...","to":"more","effect":{"trust":5}}]},"more":{"says":"...","options":[{"say":"...","to":null}]}},
` : ''}  "lines":{${(Object.keys(LINES) as LineId[]).map((k) => `"${k}":"..."`).join(',')}},
  "musings":["...","...","..."]
}}}
- Include exactly these characters: ${codes.join(', ')}.
- "bonds" are [relationship, ${BARS.join(', ')}]. List only the people whose entry should change. ${first ? 'Anyone you leave out starts as a neutral stranger.' : 'Anyone you leave out stays as shown.'}
${first ? '- "curiosity" (0 to 100) is how likely this character is to investigate a body they come across. It is decided once and stays for the whole game. Some ignore bodies completely, and some are too scared to go near one.\n' : ''}- "hero" (0 to 100) is how likely they are to step in today when they see people fighting, or somebody in trouble with a creature. It depends on who they are and on the state they are in, so it can change from day to day. People with a low one may walk on, or use the chance to attack.
${talks ? '' : '- There is no "talk", because nobody plays.\n'}- "breaks" is how this character would break if their sanity reached 0 today. It can change with what they go through.
- "talk" is the conversation they have when the player walks up to them today, in 3 to 6 nodes. Then add "attacking", "attacked", "you_attacked" and "attacking_you" (and "first_creature" if they haven't seen one yet, and "stepping_in" if "hero" is 50 or more), each with the few short nodes it needs. For example: "attacking":{"says":"Stay back! {other} deserves this!","options":[{"say":"Stop!","act":"stand_down","to":"calm","refused":"no"}]}. Every node name is used once per character.
- "musings" are 3 to 5 short things they mutter to themselves today, about this place, home, or whatever is on their mind.
- "lines" are short things they shout: threat (attacking), join_yes and join_no (asked to follow the player), lead_yes and lead_no (the player asks to follow them), goodbye (the player leaves them), out (they saw the player kill somebody and leave), body (they notice a body and go to look), ignore (they notice a body and walk on), creature (they see a kind of creature for the first time), busy (the player talks to them while they fight a creature), provoked (the player attacks them, and they were no more than strangers), betrayed (the player attacks them, and they were close), expected (the player attacks them, and they never trusted the player), hurt (badly wounded by the player), hero (coming between two people who fight), assist (running to help somebody).
- Somebody who is following another contestant keeps doing so instead of their plan. Add "alone":true to that character to make them stop.
- Keep the player's options, the "line" and "reply" of an approach, the "lines" and the "musings" under 160 characters each. Only "says" may be longer, when it needs to be.
- Write compact JSON without indentation or line breaks, so that everybody fits in one reply.`;

const pace = (alive: number, day: number) => {
  const n = Math.round(toll(alive, day));
  return n ? `The game is meant to be down to about 4 people by the end of day 7, so around ${n} should die today. Let enough people hunt, betray each other or start fights to make that likely, picking the ones who have a reason to and leaving the others as they are. The game decides who wins.`
    : 'Nobody has to die today, unless it follows from the story.';
};

const bars = (b: Bond) => `${b.relation}, attachment ${Math.round(b.attachment)}, trust ${Math.round(b.trust)}, guilt ${Math.round(b.guilt)}, aggression ${Math.round(b.aggression)}`;

function sheet(m: Mind, who: Character, config: Config, state: SocietyState): string {
  const label = (id: string) => `${codeOf(config, id)} ${config.contestants.find((c) => c.id === id)?.name ?? ''}`;
  const plain = JSON.stringify(stranger());
  const bonds = Object.entries(m.bonds).filter(([, b]) => JSON.stringify(b) !== plain);
  const own = (b: SocietyState['bodies'][number]) => (b.misled.includes(m.id) ? `examined it. They believe somebody murdered them${b.weapon && b.weapon !== 'fists' ? ` with a ${b.weapon}` : ''}` : 'examined it. They took their own life');
  const bodies = state.bodies.filter((b) => b.found.includes(m.id));
  const out = [`## ${label(m.id)}`, who.description.trim() || 'No description. Make up a personality and keep to it.'];
  out.push(`Health ${Math.round(m.hp)}, food ${Math.round(m.food)}, water ${Math.round(m.water)}, sanity ${Math.round(m.mind)}, carries ${m.slots.map((s) => s.id).join(' and ')}${m.foods ? `, ${m.foods} spare food` : ''}${state.key === m.id ? ', and the key to the tower' : ''}.${m.asked ? ` Curiosity ${m.curiosity}.` : ''}`);
  if (m.withPlayer) out.push(m.withPlayer === 'follows' ? 'Is travelling with the player, following them.' : 'Is leading the player around.');
  if (m.party) out.push(`Is following ${label(m.party)}.`);
  out.push(`Thinks these are alive: ${Object.keys(m.bonds).map((id) => codeOf(config, id)).join(', ') || 'nobody'}.${bonds.length < Object.keys(m.bonds).length ? ' Anyone not listed below is a neutral stranger.' : ''}`);
  for (const [id, b] of bonds) out.push(`- ${label(id)}: ${bars(b)}`);
  const gone = missing(m, state.alive);
  if (gone) out.push(`Somebody is missing: in last night's dream they heard that only ${state.alive} are left, themselves included. So ${gone} of the people they think are alive must be dead, and they don't know who.`);
  out.push(m.met.length ? `Has seen these creatures here: ${m.met.join(', ')}.` : 'Hasn\'t seen any of the creatures here yet.');
  if (m.holder && state.key !== m.id) out.push(`Believes ${label(m.holder)} has the key to the tower${m.dead.includes(m.holder) ? ', and that it is still on the body' : ''}.`);
  if (m.dead.length) out.push(`Knows these are dead: ${m.dead.map(label).join(', ')}.`);
  for (const b of bodies) out.push(`- The body of ${label(b.id)}: ${!b.examined.includes(m.id) ? 'saw it, but hasn\'t examined it' : b.bones ? 'only a skull in their clothes, at the edge of the white' : b.own ? own(b) : b.weapon ? `examined it. The murder weapon was a ${b.weapon === 'fists' ? 'pair of bare hands' : b.weapon}` : 'examined it. No person did this'}.`);
  if (m.past.length) out.push('Remembers:', ...m.past.map((n) => `- Day ${n.day}, ${clockText(n.at)}: ${n.text}`));
  else out.push('Has no memories of the game yet. It is just starting.');
  return out.join('\n');
}

/** Who still needs a plan from Claude today. */
export const waiting = (state: SocietyState, day: number) => state.minds.filter((m) => m.planned !== day && !m.mad); // nobody can plan for the insane

/** `player` is null when nobody plays anymore. */
export function writeLetter(state: SocietyState, config: Config, player: string | null, day: number, people = waiting(state, day), places: EventPlace[] = []): string {
  const first = people.some((m) => !m.asked);
  const alive = state.minds.length + (player ? 1 : 0);
  const mad = state.minds.filter((m) => m.mad);
  const notes = !!player && places.length > 0 && !state.lore;
  const events = !!player && places.length > 0 && state.eventsDay !== day; // a second prompt for whoever was missing doesn't need them again
  const cast = config.contestants.map((c) => `- ${codeOf(config, c.id)} ${c.name}${c.id === player ? ' (THE PLAYER, played by a human)' : ''}`);
  return [
    RULES, `# THE GAME\nIt is the morning of day ${day}, and ${alive} contestants are alive. ${pace(alive, day)} The place: ${config.location.trim() || 'a strange island with many biomes'}.${config.instructions.trim() ? `\nSpecial instructions: ${config.instructions.trim()}` : ''}${hostsOf(config).some((o) => o.name.trim()) ? `\nRun by: ${hostsOf(config).filter((o) => o.name.trim()).map((o) => `${o.name}${o.description.trim() ? ` (${o.description.trim()})` : ''}`).join('; ')}.` : ''}${mad.length ? `\nThese have lost their minds, so don't plan for them or put them in events: ${mad.map((m) => `${codeOf(config, m.id)} (${{ rampage: 'attacks everyone', run: 'is running off the map', end: 'has withdrawn from everybody' }[m.mad!]})`).join(', ')}. The others only know about it if their own part says so.` : ''}`,
    `# EVERYONE WHO ENTERED\n${cast.join('\n')}`,
    `# WHO YOU DECIDE FOR\n${people.map((m) => sheet(m, config.contestants.find((c) => c.id === m.id)!, config, state)).join('\n\n')}`,
    ...(player ? [] : [WATCHING]),
    ...(events ? [EVENTS(places)] : []),
    ...(notes ? [NOTES(places)] : []),
    SHAPE(day, first, people.map((m) => codeOf(config, m.id)), events, notes, !!player),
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

function parse(text: string): { raw: unknown; cut: boolean } {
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

/** Reads a reply. Throws with a clear message when nothing in it can be used. Smaller mistakes are skipped and listed. */
export function readReply(text: string, state: SocietyState, config: Config, day: number, player: string | null = null): Reply {
  const { raw, cut } = parse(text);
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
    if (!talk && player) complain('there is no conversation, so they keep the built-in one');
    days[m.id] = {
      curiosity: typeof v.curiosity === 'number' ? Math.round(Math.max(0, Math.min(100, v.curiosity))) : null,
      hero: typeof v.hero === 'number' ? Math.round(Math.max(0, Math.min(100, v.hero))) : null,
      breaks: BREAKS.find((b) => b === v.breaks) ?? null,
      bonds, plan, talk: talk ?? m.talk, lines: readLines(v.lines, m.lines), musings: readMusings(v.musings), alone: v.alone === true,
    };
  }
  const events = (Array.isArray(raw.events) ? raw.events : []).slice(0, 10)
    .map((e) => readEvent(e, id, clock, player, (p) => { problems.push(`${p[0].toUpperCase()}${p.slice(1)}.`); }))
    .filter((e): e is GameEvent => !!e && e.cast.every((c) => state.minds.some((m) => m.id === c)));
  if (!Object.keys(days).length) throw new Error(`Nothing in that reply could be used. ${problems.slice(0, 3).join(' ')}`);
  return { days, events, notes: readNotes(raw.notes).map((n) => ({ ...n, x: null, y: null, read: false })), problems };
}

/** Puts a reply into effect. Curiosity only counts the first time. */
export function applyReply(state: SocietyState, reply: Reply, day: number) {
  if (reply.events.length) {
    state.events = structuredClone(reply.events);
    state.eventsDay = day;
  }
  if (reply.notes.length && !state.lore) {
    state.notes = [...state.notes.filter((n) => n.read), ...structuredClone(reply.notes)];
    state.lore = true;
  }
  for (const m of state.minds) {
    const d = reply.days[m.id];
    if (!d) continue;
    if (!m.asked && d.curiosity !== null) {
      m.curiosity = d.curiosity;
      m.asked = true;
    }
    if (d.hero !== null) m.hero = d.hero;
    if (d.breaks) m.breaks = d.breaks;
    for (const [id, b] of Object.entries(d.bonds)) if (m.bonds[id]) m.bonds[id] = { ...b };
    m.plan = structuredClone(d.plan);
    m.step = 0;
    m.talk = structuredClone(d.talk);
    m.lines = { ...d.lines };
    m.musings = [...d.musings];
    m.planned = day;
    if (d.alone) m.party = null;
  }
}
