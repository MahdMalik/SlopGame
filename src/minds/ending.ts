// The end of the game: everything that really happened, and what became of everyone.
import { clockText } from '../data/types.ts';
import type { Config } from '../data/types.ts';
import { isObj, readLog, wantsOf } from './mind.ts';
import type { Entry, SocietyState } from './mind.ts';
import { FILE, aboutGame, codeOf, entrants, idOf, parse } from './letter.ts';

export interface Ending {
  title: string;
  text: string;
  day: number;
  minutes: number;
  alive: string[];
  log: Entry[];
  fates: Record<string, string>; // what the game itself can say about everyone
  prompt: string; // asks Claude for the epilogues
  whole: string; // Claude's closing words, or nothing yet
  epilogues: Record<string, string>; // Claude's words about each of them
  scenes: LastOne[]; // for those who got what they came for
}
/** A scene of its own for whoever reached a major goal. */
export interface LastOne { title: string; who: string[]; lines: { who: string | null; text: string }[] }

export const KIND_NAMES: Record<Entry['kind'], string> = {
  kill: 'Kill', death: 'Death', betrayal: 'Betrayal', breakdown: 'Breakdown', lie: 'Lie', blame: 'Wrong suspicion', plot: 'Secret plan', fight: 'Attack', bond: 'Alliance', peace: 'Peace', key: 'Tower', event: 'Scene',
};

const OUTSIDE = '# WHAT IS LEFT OF THE WORLD';
/** What the masterminds say at the bottom of the depths, and what it means for whoever is still alive. `said` is the last talk of the game, word for word. */
function outside(title: string, said: string[]): string {
  const how = title === 'You jumped' ? 'The player jumped into the abyss.'
    : title === 'You turned around' ? 'The player stood at the abyss, turned around and stayed in the dying world.'
    : title === 'You flew away' ? 'The player flew away. There was only dead white land below the plane, until it came to a forest that nothing has ever touched. They landed there, and may live there for the rest of their lives. They never learned what happened to the world.'
    : title === 'One seat too many' ? 'The player was pushed out of the plane over the white. Whoever stayed on it flew on over dead land until they came to a forest that nothing has ever touched.'
    : '';
  return `${OUTSIDE}
- The world is ending, and nobody can stop it. Fewer than thirty humans are left in it. The people behind the game knew that and wanted some fun before the end. There is no prize, no rescue, and nobody who comes looking.
- The only way out of this world is the abyss at the bottom of the depths. It has no bottom, and nobody knows where it leads. Everyone who is still alive on the map has to choose: jump, or stay until the end.
- Whoever flew away in the plane found a forest beyond the dead land, and can live there.${how ? `\n- ${how}` : ''}
- So nobody simply goes home. The epilogue has to take the end of the world into account, for everyone who is still alive. Whoever stays lives out what is left of it. Whoever jumps may come out in another world, perhaps even the one they were taken from, but then say that they jumped, and let it matter that they left a dying world behind. How that is possible can stay a mystery.
- The dead can be missed in the world they were taken from, if theirs is clearly a different one. That world doesn't have to be ending, but nobody there knows what happened.
- Only those who heard it know that the world is ending. If the player never got to the bottom, the player never found out.${said.length ? `\n\nThe last conversation of the game, word for word:\n${said.join('\n')}` : ''}`;
}

/** The prompt for the epilogue. Older saves asked without a word about the end of the world. */
export function withWorld({ title, prompt }: Pick<Ending, 'title' | 'prompt'>): string {
  return prompt.includes(OUTSIDE) ? prompt : prompt.replace('\n\n# EVERYONE WHO ENTERED', (x) => `\n\n${outside(title, [])}${x}`);
}

const when = (e: Entry) => `Day ${e.day}, ${clockText(e.at)}`;

function fate(id: string, state: SocietyState, config: Config, log: Entry[], alive: boolean): string {
  const flown = state.away.includes(id) && [...log].reverse().find((e) => e.kind === 'event' && e.who.includes(id) && /\bplane\b/.test(e.text));
  const name = (x: string) => config.contestants.find((c) => c.id === x)?.name || 'somebody';
  const kills = log.filter((e) => e.kind === 'kill' && e.who[0] === id).length;
  const did = kills ? ` They killed ${kills === 1 ? 'one person' : `${kills} people`}.` : '';
  if (flown) return `${when(flown)}: ${flown.text} They got out.${did}`;
  if (!alive) {
    const last = [...log].reverse().find((e) => (e.kind === 'kill' && e.who[1] === id) || (e.kind === 'death' && e.who[0] === id));
    return `${last ? `${when(last)}: ${last.text}` : 'They didn\'t make it.'}${did}`;
  }
  const m = state.minds.find((x) => x.id === id);
  const leapt = [...log].reverse().find((e) => e.who[0] === id && e.text.endsWith('jumped into the abyss.')) ? ' They jumped into the abyss.' : '';
  if (!m) return `They were alive when it ended.${leapt}${did}`;
  if (m.mad) return `They were still alive when it ended, but there was nobody left behind their eyes.${did}`;
  const [dear] = Object.entries(m.bonds).sort((a, b) => b[1].attachment - a[1].attachment);
  const [foe] = Object.entries(m.bonds).sort((a, b) => b[1].guilt + b[1].aggression - a[1].guilt - a[1].aggression);
  return `They were alive when it ended.${leapt}${did}${dear && dear[1].attachment >= 25 ? ` ${name(dear[0])} mattered most to them.` : ''}${foe && foe[1].relation === 'hostile' ? ` They never made peace with ${name(foe[0])}.` : ''}`;
}

/** `dead` is everyone who is gone, and `last` is how the player died, if that is what ended it. */
export function makeEnding(state: SocietyState, config: Config, player: string | null, end: Pick<Ending, 'title' | 'text' | 'day' | 'minutes'>, dead: string[], last: Entry | null = null, said: string[] = []): Ending {
  const log = structuredClone([...state.log, ...(last ? [last] : [])]);
  const alive = config.contestants.map((c) => c.id).filter((id) => (!dead.includes(id) || state.away.includes(id)) && !(last && id === player));
  const out: Ending = { ...end, alive, log, fates: Object.fromEntries(config.contestants.map((c) => [c.id, fate(c.id, state, config, log, alive.includes(c.id))])), prompt: '', whole: '', epilogues: {}, scenes: [] };
  out.prompt = askForEpilogues(out, state, config, player, said);
  return out;
}

/** Everybody who entered: who they were, what they wanted, and where they stand. */
export function sheets(config: Config, state: SocietyState, player: string | null, alive: string[], fates: Record<string, string> = {}): string {
  const label = (id: string) => `${codeOf(config, id)} ${config.contestants.find((c) => c.id === id)?.name ?? ''}`;
  const people = config.contestants.map((c) => {
    const m = state.minds.find((x) => x.id === c.id);
    const bonds = m && !m.mad ? Object.entries(m.bonds).filter(([, b]) => b.relation !== 'neutral' || Math.abs(b.attachment) >= 25 || b.guilt >= 40).map(([id, b]) => `${label(id)} (${b.relation}, attachment ${Math.round(b.attachment)}, trust ${Math.round(b.trust)}, suspects them of killing ${Math.round(b.guilt)})`) : [];
    const wants = m ? wantsOf(m) : state.gone[c.id] ?? '';
    return [`## ${label(c.id)}${c.id === player ? ' (THE PLAYER)' : ''}, ${state.away.includes(c.id) ? 'got out in the plane' : alive.includes(c.id) ? 'alive' : 'dead'}`, `Who they were before all this: ${c.description.trim() || 'No description.'}`, ...(fates[c.id] ? [`What happened to them here: ${fates[c.id]}`] : []),
      ...(bonds.length ? [`How they see the others at the end: ${bonds.join('; ')}.`] : []), ...(wants ? [wants] : [])].join('\n');
  });
  return people.join('\n\n');
}

/** Everything that happened, in order. The small stuff goes first when the week was long. */
export function timeline(log: Entry[], player: string | null): string {
  const minor = log.length > 220 ? ['fight', 'plot'] : [];
  return log.filter((e) => !minor.includes(e.kind)).map((e) => `- ${when(e)}, ${KIND_NAMES[e.kind].toLowerCase()}: ${e.text}${player && !e.seen ? ' (The player never saw this.)' : ''}`).join('\n');
}

function askForEpilogues(end: Ending, state: SocietyState, config: Config, player: string | null, said: string[]): string {
  const notes = state.lore ? state.notes : [];
  return [
    `A battle royale video game has just ended. You write the epilogue: what the week did to these people, and what became of them. Everything below really happened in the game, including what nobody in it ever found out.\n\n${aboutGame(config)}`,
    `# HOW IT ENDED\nDay ${end.day}, ${clockText(end.minutes)}. ${end.title}. ${end.text}${player ? '\nThat part is about the player.' : ' Nobody played. Somebody only watched.'}`,
    outside(end.title, said),
    `# EVERYONE WHO ENTERED\n${entrants(config, player)}`,
    `# HOW THEY ENDED UP\n${sheets(config, state, player, end.alive, end.fates)}`,
    `# WHAT REALLY HAPPENED\n${timeline(end.log, player) || 'Hardly anything was written down.'}`,
    ...(notes.length ? [`# NOTES THAT LAY AROUND\nYou wrote these at the start, with a truth behind this place in mind.\n${notes.map((n) => `## ${n.title}${n.by ? `, by ${config.contestants.find((c) => c.id === n.by)?.name ?? n.by}` : ''}\n${n.text}`).join('\n\n')}`] : []),
    `# WHAT TO WRITE
- "ending": the closing words of the story, in 2 or 3 short paragraphs separated with \\n\\n.${notes.length ? ' Let it bring together what the notes hinted at, without explaining everything.' : ''}
- "epilogues": one for every contestant, the dead and the player included, in 2 to 4 sentences each. For the living, tell what happened to them afterwards, and whether they stayed or jumped. For the dead, tell what they left behind, who misses them, or what nobody ever learned about them.
- "scenes": one for everybody who reached something here that mattered to them as a "major" goal, and only for them. Look at what really happened to decide that: wanting it, or nearly getting it, isn't enough, and the dead can have reached theirs, too. If several of them did, put those who belong together into one scene, and write at most 4. Each has a "title", "who" (the codes of the people it is for), and "lines": 6 to 16 of them, each [who, what they say], with null for narration. Show them afterwards, with what they won and what it cost them. If nobody reached theirs, leave the list empty.
- Keep two things apart: a description says who somebody was before all this, and what mattered to them in here is a different matter. Whoever they were after in their old life isn't who they were after here, unless it is written above.
- Stay true to who they were and to what is written above. Don't contradict it, and don't bring anybody back. Use what stayed hidden: somebody who was blamed for nothing, a lie that worked, a plan that never came to anything.
- Not everybody gets the same tone or the same kind of ending. Some are quiet, some bitter, some funny, some kind. Leave a few questions open.
- If somebody took their own life, treat it with care and never describe how.`,
    `${FILE('epilogue.json')}\n{"epilogue":true,"ending":"...","epilogues":{${config.contestants.slice(0, 2).map((c) => `"${codeOf(config, c.id)}":"..."`).join(',')}},"scenes":[{"title":"...","who":["c1"],"lines":[["c1","..."],[null,"..."]]}]}\n- "epilogues" includes exactly these: ${config.contestants.map((c) => codeOf(config, c.id)).join(', ')}.\n- Write compact JSON without indentation.`,
  ].join('\n\n');
}

function readScenes(v: unknown, who: (x: unknown) => string | null): LastOne[] {
  return (Array.isArray(v) ? v : []).slice(0, 6).filter(isObj).flatMap((s): LastOne[] => {
    const lines = (Array.isArray(s.lines) ? s.lines : []).slice(0, 40).flatMap((l: unknown) => {
      const [by, text] = Array.isArray(l) ? l : isObj(l) ? [l.who, l.text] : [];
      const id = by === null ? null : who(by);
      return typeof text === 'string' && text.trim() && (by === null || id) ? [{ who: id, text: text.trim().slice(0, 1500) }] : [];
    });
    const people = (Array.isArray(s.who) ? s.who : []).flatMap((x: unknown) => who(x) ?? []);
    return lines.length && people.length ? [{ title: typeof s.title === 'string' ? s.title.slice(0, 120) : 'Afterwards', who: people, lines }] : [];
  });
}

export function readEpilogue(text: string, config: Config): Pick<Ending, 'whole' | 'epilogues' | 'scenes'> {
  const { raw } = parse(text);
  if (!isObj(raw) || !isObj(raw.epilogues)) throw new Error('The reply has no "epilogues" in it. Is it the right file or text?');
  const given = raw.epilogues;
  const epilogues = Object.fromEntries(config.contestants.flatMap((c) => {
    const said = given[codeOf(config, c.id)];
    return typeof said === 'string' && said.trim() ? [[c.id, said.trim().slice(0, 3000)]] : [];
  }));
  if (!Object.keys(epilogues).length) throw new Error('None of those epilogues belong to anybody in this game.');
  return { whole: typeof raw.ending === 'string' ? raw.ending.trim().slice(0, 6000) : '', epilogues, scenes: readScenes(raw.scenes, idOf(config)) };
}

/** Reads an ending out of a save. Null when there is none. */
export function readEnding(v: unknown, ids: string[]): Ending | null {
  if (!isObj(v) || typeof v.title !== 'string') return null;
  const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
  const num = (x: unknown, or: number, max: number) => (typeof x === 'number' && x >= 0 && x <= max ? x : or);
  const words = (x: unknown) => Object.fromEntries(ids.flatMap((id) => (isObj(x) && Object.hasOwn(x, id) && typeof x[id] === 'string' ? [[id, str(x[id], 3000)]] : [])));
  return {
    title: str(v.title, 200), text: str(v.text, 1000), day: Math.max(1, Math.round(num(v.day, 1, 999))), minutes: num(v.minutes, 480, 1440),
    alive: Array.isArray(v.alive) ? ids.filter((id) => (v.alive as unknown[]).includes(id)) : [], log: readLog(v.log), fates: words(v.fates),
    prompt: withWorld({ title: str(v.title, 200), prompt: str(v.prompt, 400000) }), whole: str(v.whole, 6000), epilogues: words(v.epilogues), scenes: readScenes(v.scenes, (x) => ids.find((id) => id === x) ?? null),
  };
}
