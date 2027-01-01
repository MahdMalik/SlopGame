// Who travels with whom. Nobody asks "why should I let them in", only "why not": every check below is a reason to say no,
// and somebody is in when none of them applies. All of it goes by what they believe about each other, right or wrong.
import { clamp } from '../sim/geometry.ts';

/** How much something matters to somebody. */
export const LEVELS = ['none', 'minor', 'major'] as const;
type Level = (typeof LEVELS)[number];
/** What somebody wants here: to get out alive, to keep the others alive, and something of their own that has nothing to do with the game. */
export interface Goals { survive: Level; save: Level; own: Level }

/** What somebody takes another person for, from 0 to 100. */
export interface View {
  sharp: number; // clever
  skill: number; // gets things done
  good: number; // moral
  violent: number;
  align: number; // whether what this person wants helps or disturbs their own goal. 50 does neither
  met: boolean; // they have talked
}
export const unknown = (): View => ({ sharp: 50, skill: 50, good: 55, violent: 35, align: 50, met: false });
export const sharpOf = (iq: number) => clamp(50 + (iq - 100) * 1.25, 0, 100);

/** Whoever has to decide. */
export interface Judge {
  sharp: number; moral: number; violent: number;
  nerve: number; // how readily they put themselves at risk
  mixes: number; // how willing they are to be around people they think are evil
  patience: number; // how much they let others get in the way of what they want
  tolerance: number; // how little evil in others bothers them
  independence: number;
  goals: Goals;
}
/** Somebody else, the way whoever decides sees them. */
export interface Person { id: string; view: View; trust: number; attachment: number; guilt: number; aggression: number; hostile: boolean; friendly: boolean }

const WHYS_NOT = ['hostile', 'evil', 'tame', 'useless', 'violent', 'shady', 'wolves', 'aim', 'crowd', 'alone', 'cold'] as const;
type WhyNot = (typeof WHYS_NOT)[number];
/** `miss` is how far they are from saying yes. Somebody they listen to can make up for that. */
export interface Verdict { ok: boolean; why: WhyNot | null; who: string | null; miss: number }

/** `out`: there is a way to leave this place, which outweighs every plan. `stay`: they are in already, and it takes more to make them go. */
export interface Terms { out?: boolean; stay?: boolean }

const YES: Verdict = { ok: true, why: null, who: null, miss: 0 };
const no = (why: WhyNot, who: string | null, miss: number): Verdict => ({ ok: false, why, who, miss });

/** How good they think somebody is, with everything they hold against them. */
export const worth = (p: Person) => clamp(p.view.good - p.guilt * 0.5, 0, 100);
const wits = (p: Person) => Math.max(p.view.sharp, p.view.skill);
/** How much they like and trust somebody. A stranger is around 0. */
export const liking = (p: Person) => p.attachment * 0.6 + (p.trust - 45) * 0.6 - p.guilt * 0.4 - p.aggression * 0.2;

/** The goals that count: only the most important ones. Somebody without any morals doesn't care about saving anybody. */
export function ranked(j: Judge): { top: Level; goals: (keyof Goals)[] } {
  const all: Goals = { ...j.goals, save: j.moral < 35 ? 'none' : j.goals.save };
  const top = [...LEVELS].reverse().find((l) => Object.values(all).includes(l))!;
  return { top, goals: top === 'none' ? [] : (['survive', 'save', 'own'] as const).filter((g) => all[g] === top) };
}

/** What both sides of the question have in common. */
function lens(j: Judge, t: Terms) {
  const { top, goals } = ranked(j);
  const ease = (top === 'minor' ? 15 : 0) + (t.stay ? 12 : 0); // plans that hardly matter are quickly satisfied
  return {
    top, goals, ease, clever: j.sharp >= 56, decent: j.moral >= 50, fierce: j.violent >= 60, bold: j.nerve >= 65 - ease,
    able: (p: Person) => wits(p) >= 60 - ease,
    smart: (p: Person) => p.view.sharp >= 60,
    moral: (p: Person) => worth(p) >= 50 - ease,
    bad: (p: Person) => worth(p) < 35,
    violent: (p: Person) => p.view.violent >= 60 + ease,
    share: (need: number) => need * (1 - ease / 60),
  };
}
type Lens = ReturnType<typeof lens>;

/** Whether somebody is simply too evil to be around. Too much indignation to even think about keeping an eye on them. */
function repelled(j: Judge, p: Person, t: Terms, leads: boolean): Verdict | null {
  if (p.hostile) return no('hostile', p.id, 999);
  const over = 100 - worth(p) - (45 + j.mixes * 0.6 + (leads ? 0 : 8) + (t.stay ? 10 : 0) + (t.out ? 25 : 0));
  return over > 0 ? no('evil', p.id, 20 + over) : null;
}

/** Cruel people without much to lose have no use for the harmless, unless they are the kind who can't stand cruelty in others. */
function bored(j: Judge, l: Lens, p: Person): Verdict | null {
  if (j.goals.survive === 'major' || !l.fierce || l.decent || j.tolerance < 50) return null;
  return !l.able(p) || (l.moral(p) && !l.violent(p)) ? no('tame', p.id, 18) : null;
}

/** Whether somebody fits in with a goal of their own: they want something similar, or they are of use. */
const fits = (l: Lens, p: Person) => p.view.align >= 50 - l.ease || wits(p) >= (p.view.align < 25 ? 70 : 60) - l.ease;

/** The more people they already have around them, the less it matters that they like to be alone. */
const solitary = (j: Judge, p: Person, limit: number, size: number, each: number) => {
  const over = j.independence + size * each - Math.max(0, liking(p)) * 0.5 - limit;
  return over > 0 ? no('alone', p.id, 10 + over) : null;
};

/** Whether a leader lets somebody in. `rest` is everybody else who would be in the group then, without the two of them. */
export function admits(j: Judge, o: Person, rest: Person[], t: Terms = {}): Verdict {
  const l = lens(j, t);
  const size = rest.length + 2;
  const stop = repelled(j, o, t, true);
  if (stop) return stop;
  if (t.out) return YES;
  const dull = bored(j, l, o);
  if (dull) return dull;
  const all = [o, ...rest];
  const risky = all.filter((p) => !l.moral(p)).length + (l.decent ? 0 : 1);
  for (const goal of l.goals) {
    if (goal === 'survive') {
      if (l.clever && l.decent) {
        const watch = l.smart(o) && l.bad(o); // better to have that one where they can see them
        if (!watch && l.violent(o) && wits(o) < 78 - l.ease) return no('violent', o.id, 20);
        if (!watch && !l.able(o)) return no('useless', o.id, 14);
        if (l.smart(o) && !l.moral(o) && l.violent(o) && risky / size >= 0.5 && !l.bold) return no('wolves', o.id, 22);
      } else if (l.clever) {
        const pawns = rest.filter((p) => !l.able(p)).length;
        const useful = l.able(o) && !l.violent(o);
        const pawn = !l.able(o) && pawns < 2 && size - 1 < 4;
        const thug = l.violent(o) && o.view.sharp < (l.fierce ? 60 : 50) + l.ease;
        if (!useful && !pawn && !thug) return no(l.violent(o) ? 'violent' : 'useless', o.id, 16);
        const sheep = all.filter((p) => worth(p) >= 50 + l.ease).length;
        if (l.smart(o) && worth(o) >= 50 + l.ease && sheep / size >= 0.5 && !l.bold) return no('wolves', o.id, 20);
      } else if (l.decent) {
        if (l.violent(o)) return no('violent', o.id, 20);
        if (!l.moral(o)) return no('shady', o.id, 18);
      } else {
        if (!l.able(o) && !l.violent(o)) return no('useless', o.id, 14);
        if (size - 1 >= 4) return no('crowd', null, 14);
      }
    } else if (goal === 'save') {
      if (!l.clever) {
        if (!l.moral(o) && (l.bad(o) || !l.able(o))) return no('shady', o.id, 18);
      } else if (all.filter((p) => l.bad(p) || l.violent(p)).length / size > 0.5 && !l.bold) return no('wolves', o.id, 22);
    } else if (!fits(l, o)) {
      // They would only be in the way. A decent person still doesn't leave somebody out there alone lightly.
      const heart = liking(o) + (l.decent ? (worth(o) - 50) * 0.5 : 0) + j.patience;
      if (heart < 60 - l.ease) return no('aim', o.id, 60 - l.ease - heart);
    }
  }
  if (l.top === 'major') return YES;
  if (l.top === 'none' && liking(o) < -4 - l.ease) return no('cold', o.id, 12);
  return solitary(j, o, 80, rest.length, -8) ?? YES;
}

/** Whether somebody comes along when they are asked. `rest` is everybody in that group besides its leader and themselves. */
export function joins(j: Judge, lead: Person, rest: Person[], t: Terms = {}): Verdict {
  const l = lens(j, t);
  const group = [lead, ...rest];
  const n = group.length;
  const room = t.stay ? 2 : 0;
  for (const p of group) {
    const stop = repelled(j, p, t, p === lead);
    if (stop) return stop;
  }
  if (t.out) return YES;
  const dull = bored(j, l, lead);
  if (dull) return dull;
  // Whoever decides counts too when it is about how many of them are decent.
  const decent = (group.filter(l.moral).length + (l.decent ? 1 : 0)) / (n + 1);
  const shadiest = [...group].sort((a, b) => worth(a) - worth(b))[0].id;
  const daring = clamp((j.nerve + l.ease - 50) / 40, 0, 1);
  for (const goal of l.goals) {
    if (goal === 'survive') {
      if (l.clever && l.decent) {
        const safe = l.moral(lead) && decent >= l.share(0.5) && n < 4 + room;
        const close = l.bold && group.filter(l.able).length / n >= l.share(0.5) && group.filter(l.bad).length <= 4;
        if (!safe && !close) return !l.moral(lead) ? no('shady', lead.id, 18) : n >= 4 + room ? no('crowd', null, 14) : no('wolves', shadiest, 20);
      } else if (l.clever) {
        const slower = group.filter((p) => p.view.sharp < j.sharp);
        const need = l.share(2 / 3 - daring / 6);
        if (n >= 4) {
          if (slower.filter(l.moral).length / n < need && !(j.nerve >= 60 - l.ease && slower.length / n >= need)) return no('wolves', null, 18);
        } else if (!group.some(l.able) && !(n === 3 && slower.length === n && l.bold)) return no('useless', lead.id, 14);
      } else if (l.decent) {
        if (n > 4 + room) return no('crowd', null, 14);
        if (decent < l.share(2 / 3)) return no('shady', shadiest, 18);
      } else {
        if (lead.trust < 50 - l.ease) return no('cold', lead.id, 50 - l.ease - lead.trust + 8);
        if (group.filter((p) => p.friendly || p.attachment >= 25).length > 3 + room) return no('crowd', null, 12); // they would have to get rid of all of them one day
      }
    } else if (goal === 'save') {
      const need = l.share(2 / 3) * (l.clever ? 1 - daring : 1);
      if (decent < need) return no('shady', shadiest, 18);
      if (!l.moral(lead) && !(l.clever && l.bold)) return no('shady', lead.id, 18);
    } else if (!fits(l, lead)) return no('aim', lead.id, 16);
  }
  if (l.top === 'major') return YES;
  if (l.top === 'none' && liking(lead) < 4 - l.ease) return no('cold', lead.id, 12);
  return solitary(j, lead, 70 + l.ease, n - 1, 4) ?? YES;
}

/** What they say about it. `name` is whoever it is about, or null when that is the person they are talking to. */
export function excuse(why: WhyNot, name: string | null, joining: boolean): string {
  const [who, is, has] = name ? [name, 'is', 'has'] : ['you', 'are', 'have'];
  const Who = name ?? 'You';
  return {
    hostile: `After everything ${who} did? Never.`,
    evil: name ? `I won't be anywhere near ${who}. Not with what I think of them.` : 'I know what kind of person you are. I won\'t be anywhere near you.',
    tame: `${Who} ${has} no bite. I'd be bored to death.`,
    useless: joining ? 'I don\'t see how that keeps me alive any longer.' : `I need people who can handle this place. I don't see that in ${who}.`,
    violent: `${Who} ${is} one bad moment away from hurting somebody.`,
    shady: joining && name ? `I don't like the company. ${name} worries me.` : `I don't think ${who} ${is} a good person. Sorry.`,
    wolves: joining ? 'I\'ve looked at who is in there, and I don\'t like how that would end.' : `With ${who} in here, I couldn't be sure which side has the upper hand.`,
    aim: 'I have something to do here, and this would only get in the way.',
    crowd: 'That\'s too many people for me.',
    alone: 'I\'m better off on my own.',
    cold: `I don't trust ${who} enough for that.`,
  }[why];
}

/** The same as a reason, for the prompts. */
export const REASONS: Record<WhyNot, string> = {
  hostile: 'is their enemy', evil: 'is somebody they find too evil to be around', tame: 'is too harmless for their taste', useless: 'doesn\'t help them survive',
  violent: 'seems too violent', shady: 'doesn\'t seem to be a good person', wolves: 'the balance between decent and dangerous people in the group worries them', aim: 'gets in the way of what they want to do here',
  crowd: 'the group has become too big for them', alone: 'they would rather be alone', cold: 'is somebody they don\'t trust enough',
};
