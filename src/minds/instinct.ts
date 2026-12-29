// The built-in rules. They give everyone a sensible day when there is no plan from Claude.
import type { Character } from '../data/types.ts';
import { Rng } from '../world/rng.ts';
import { LINES, nudge } from './mind.ts';
import type { Body, Mind, Step, Talk } from './mind.ts';

const TIMID = /scared|afraid|shy|coward|nervous|timid|anxious|hide|quiet|gentle|calm|peace/i;
const FIERCE = /fight|box|brave|loud|angry|violent|cruel|kill|ruthless|win|dangerous|psycho|evil|aggress|hate/i;
const NOSY = /curious|detective|nosy|clever|smart|list|journal|doctor|scien|investigat|careful|observ|justice/i;
const COLD = /selfish|lazy|cold|indifferent|bored|loner|alone|apath/i;

export interface Nature { curiosity: number; nerve: number; snap: number }
/** A rough reading of somebody's description, the same every time. */
export function natureOf(c: Character, seed: number): Nature {
  const rng = new Rng(seed, `nature:${c.id}`);
  const has = (r: RegExp) => (r.test(c.description) ? 1 : 0);
  const fit = (v: number) => Math.round(Math.max(3, Math.min(97, v)));
  return {
    curiosity: fit(rng.range(35, 65) + 28 * has(NOSY) - 26 * has(TIMID) - 24 * has(COLD)),
    nerve: fit(rng.range(35, 65) + 25 * has(FIERCE) - 25 * has(TIMID)),
    snap: fit(rng.range(5, 45) + 30 * has(FIERCE)),
  };
}

export const step = (goal: Step['do'], more: Partial<Step> = {}): Step =>
  ({ do: goal, who: null, why: null, about: null, what: null, outcome: null, line: '', reply: '', talk: null, until: null, count: null, ...more });

/** What they say when you talk to them, by how they feel about you. */
export function smallTalk(m: Mind, player: string): Talk {
  const relation = m.bonds[player]?.relation ?? 'neutral';
  const opening = {
    ally: 'Good, you\'re still standing. What do you need?', friendly: 'Oh, it\'s you. Everything alright?',
    neutral: 'That\'s close enough. What do you want?', hostile: 'You\'ve got some nerve talking to me.',
  }[relation];
  return {
    start: { says: opening, options: [
      { say: 'How are you holding up?', to: 'feelings', effect: { attachment: 8, trust: 6 }, act: null, found: null },
      { say: 'Seen anything strange?', to: 'news', effect: { trust: 3 }, act: null, found: null },
      { say: 'You look like an easy target.', to: 'threat', effect: { trust: -25, aggression: 20 }, act: null, found: null },
    ] },
    feelings: { says: m.mind < 50 ? 'Badly. I keep seeing their face.' : m.food < 40 ? 'Hungry. You wouldn\'t have any food?' : 'Still breathing. That counts for something here.', options: [
      { say: 'Here, take some food.', to: 'thanks', effect: { attachment: 14, trust: 14 }, act: 'give_food', found: null },
      { say: 'We\'ll get through this.', to: null, effect: { attachment: 6, trust: 5 }, act: null, found: null },
    ] },
    news: { says: m.cases.length ? 'Somebody here is a killer. I\'ve seen what they left behind.' : 'Everything here is strange. Stay out of the white.', options: [
      { say: 'It wasn\'t me.', to: 'doubt', effect: m.cases.length ? { guilt: 5 } : { guilt: 12, trust: -4 }, act: null, found: null },
      { say: 'Thanks. I\'ll be careful.', to: null, effect: { trust: 4 }, act: null, found: null },
    ] },
    doubt: { says: 'I didn\'t say it was. Funny that you brought it up. Let me see your weapon.', options: [
      { say: 'Fine, look.', to: 'clean', found: 'caught', effect: {}, act: 'search' },
      { say: 'No.', to: null, effect: { guilt: 15, trust: -12 }, act: null, found: null },
    ] },
    clean: { says: 'Alright. That isn\'t it.', options: [{ say: 'Told you.', to: null, effect: { guilt: -15, trust: 10 }, act: null, found: null }] },
    caught: { says: 'That\'s the one. It was you.', options: [
      { say: 'I can explain.', to: null, effect: { guilt: 45, trust: -40 }, act: null, found: null },
      { say: 'And you\'re next.', to: null, effect: { guilt: 60, aggression: 60 }, act: 'fight', found: null },
    ] },
    thanks: { says: 'You\'d share that? I won\'t forget it.', options: [{ say: 'Take care.', to: null, effect: {}, act: 'leave', found: null }] },
    threat: { says: 'Say that again and one of us doesn\'t walk away.', options: [
      { say: 'I was joking.', to: null, effect: { trust: 4, aggression: -5 }, act: null, found: null },
      { say: 'Then let\'s find out.', to: null, effect: { aggression: 60 }, act: 'fight', found: null },
    ] },
  };
}

/** Asking the player something when they walk up on their own. */
export function opener(m: Mind, about: Step['about'], player: string): Talk {
  if (about === 'murder') {
    return {
      start: { says: 'I found a body. Where were you when it happened?', options: [
        { say: 'Nowhere near it.', to: 'show', effect: { guilt: 4 }, act: null, found: null },
        { say: 'Who died?', to: 'show', effect: { trust: 5 }, act: null, found: null },
        { say: 'Why? Are you scared?', to: null, effect: { guilt: 25, trust: -15 }, act: null, found: null },
      ] },
      show: { says: 'Then you won\'t mind showing me what you carry.', options: [
        { say: 'Go ahead.', to: 'clean', found: 'caught', effect: {}, act: 'search' },
        { say: 'I do mind.', to: null, effect: { guilt: 20, trust: -12 }, act: null, found: null },
      ] },
      clean: { says: 'Not a match. Sorry. I had to know.', options: [{ say: 'I understand.', to: null, effect: { guilt: -20, trust: 12 }, act: null, found: null }] },
      caught: { says: 'That\'s what killed them. Get away from me!', options: [{ say: 'Wait!', to: null, effect: { guilt: 60, trust: -50 }, act: null, found: null }] },
    };
  }
  if (about === 'item') {
    return { start: { says: 'I haven\'t eaten. Do you have anything to spare?', options: [
      { say: 'Here.', to: 'thanks', effect: { attachment: 15, trust: 15 }, act: 'give_food', found: null },
      { say: 'Sorry, no.', to: null, effect: { trust: -3 }, act: null, found: null },
    ] }, thanks: { says: 'Thank you. Really.', options: [{ say: 'Stay safe.', to: null, effect: {}, act: 'leave', found: null }] } };
  }
  if (about === 'ally') {
    return { start: { says: 'We\'d last longer together. What do you say?', options: [
      { say: 'Deal.', to: null, effect: { trust: 15, attachment: 12 }, act: 'ally', found: null },
      { say: 'Not now.', to: null, effect: { trust: -4 }, act: null, found: null },
    ] } };
  }
  return smallTalk(m, player);
}

/** A full day without Claude: bars drift, then a plan and something to say. */
export function instinct(m: Mind, who: Character, seed: number, day: number, player: string, bodies: Body[]) {
  const nature = natureOf(who, seed);
  const rng = new Rng(seed, `day:${day}:${m.id}`);
  if (!m.asked) m.curiosity = nature.curiosity;
  for (const b of Object.values(m.bonds)) {
    // The longer this goes on, the closer some of them get to snapping.
    if (day > 2) nudge(b, { aggression: (nature.snap / 100) * (b.relation === 'ally' ? 3 : 9) + (m.mind < 40 ? 5 : 0), attachment: b.relation === 'ally' ? 4 : 0 });
  }
  const others = Object.entries(m.bonds);
  const plan: Step[] = [];
  if (m.slots.every((s) => s.id === 'fists')) plan.push(step('gather', { what: 'weapon', until: 720 }));
  const body = bodies.find((b) => m.dead.includes(b.id) && !b.examined.includes(m.id));
  if (body && rng.next() * 100 < m.curiosity) plan.push(step('investigate', { who: body.id, until: 840 }));
  plan.push(step('gather', { what: 'lowest', count: 2, until: 960 }));
  const enemy = others.filter(([, b]) => b.relation === 'hostile').sort((a, b) => b[1].guilt + b[1].aggression - a[1].guilt - a[1].aggression)[0];
  if (enemy && nature.nerve > 40) plan.push(step('hunt', { who: enemy[0], why: enemy[1].guilt > 60 ? 'justice' : 'grudge', until: 1140 }));
  else if (day > 1 && nature.snap > 38 && others.length && rng.chance(Math.min(0.16, 0.08 + day * 0.03))) plan.push(step('hunt', { who: rng.pick(others)[0], why: 'game', until: 1140 }));
  const calm = others.filter(([, b]) => b.relation !== 'hostile');
  if (calm.length && rng.chance(0.75)) {
    const suspect = [...calm].sort((a, b) => b[1].guilt - a[1].guilt)[0];
    const [id, bond] = m.cases.length && suspect[1].guilt > 10 ? suspect : rng.pick(calm);
    const about = m.cases.length && bond.guilt > 10 ? 'murder' : m.food < 45 && !m.foods ? 'item' : bond.trust > 50 || rng.chance(0.35) ? 'ally' : 'pester';
    plan.push(step('approach', { who: id, about, until: 1200 }));
  }
  if (nature.nerve > 45 && rng.chance(0.4)) plan.push(step('progress', { until: 1200 }));
  plan.push(step('gather', { what: 'lowest', until: 1080 }), step('explore', { count: 20, until: rng.int(1170, 1290) }), step('bunker', { until: 1440 }));
  m.plan = plan;
  m.step = 0;
  m.talk = smallTalk(m, player);
  if (m.planned === 0) m.lines = { ...LINES, ignore: nature.nerve < 40 ? 'N-no. I\'m not going near that.' : LINES.ignore };
}
