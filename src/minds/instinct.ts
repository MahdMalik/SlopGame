// The built-in rules. They give everyone a sensible day when there is no plan from Claude.
import type { Character } from '../data/types.ts';
import { Rng } from '../world/rng.ts';
import { ALL_WEAPONS } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import { IQ, LINES, burden, decay, erosion, missing, nudge, reins } from './mind.ts';
import type { Body, Break, Mind, SocietyState, Step, Talk, Wreck } from './mind.ts';
import type { Goals } from './party.ts';

const TIMID = /scared|afraid|shy|coward|nervous|timid|anxious|hide|quiet|gentle|calm|peace/i;
const FIERCE = /fight|box|brave|loud|angry|violent|cruel|kill|ruthless|win|dangerous|psycho|evil|aggress|hate/i;
const NOSY = /curious|detective|nosy|clever|smart|list|journal|doctor|scien|investigat|careful|observ|justice/i;
const COLD = /selfish|lazy|cold|indifferent|bored|loner|alone|apath/i;

const SOLO = /loner|alone|lone wolf|solitary|independent|reclusive|recluse|hermit|introvert|aloof|on (?:his|her|their) own|self-(?:reliant|sufficient)|distant|rebel|wander|drifter|free spirit|trusts? (?:nobody|no one|no-one)/i;
const CLINGY = /loyal|friendly|team|outgoing|sociable|social|caring|clingy|needy|family|leader|devoted|protective|cheerful|extrovert|lonely/i;

// Somebody with a past like this doesn't lose their mind over a zombie.
const STRANGE = /monster|demon|devil|magic|wizard|witch|sorcer|vampire|werewol|ghost|ghoul|cursed?\b|jujutsu|alchem|dragon|\belf\b|\belves\b|dwarf|\borcs?\b|samurai|ninja|knight|super ?(?:hero|villain|power|human|natural)|cyborg|android|robot|alien|spaceship|outer space|galax|nanomachine|mutant|goddess|immortal|undead|zombie|apocalyp|fantasy|\bmage\b|dungeon|eldritch|another (?:world|dimension)/i;

const KIND = /kind|protect|help|hero|brave|justice|caring|honou?r|loyal|teacher|nurse|doctor|gentle|good/i;
const CRUEL = /cruel|evil|ruthless|psycho|selfish|greedy|hate/i;

const RIGHTEOUS = /righteous|justice|just world|honou?r|judg|\bpur(?:e|ity|ge)|holy|vigilante|divine|punish|\bsins?\b|police|\bcops?\b|principle/i;

const CLEVER = /clever|smart|genius|brilliant|intelligen|detective|doctor|scien|professor|engineer|strateg|calculat|mastermind|cunning/i;
const DIM = /stupid|dumb|dim-?wit|idiot|simple-minded|slow-witted|airhead|naive|gullible|not (?:very |too )?(?:bright|smart)|childish/i;

/** How much somebody wants to get out by themselves, whatever it takes, from 0 to 100. Only counts until Claude plans for them. */
export function restless(m: Mind, nature: Nature, day: number) {
  const free = nature.independence - 50, bold = nature.nerve - 50, clever = m.iq - 100;
  return Math.max(3, Math.min(80, 14 + free * 0.4 + bold * 0.6 + clever * 0.4 - (nature.hero - 40) * 0.2 + day * 3));
}
/** Getting the plane to fly, for somebody who has found it. */
export function escape(w: Wreck): Step[] {
  const wanted = w.missing.filter((p) => !w.parts.includes(p));
  return [...wanted.slice(0, 1).map((part) => step('salvage', { part, until: 1140 })), step('repair', { until: 1290 })];
}

const HANDS: [RegExp, WeaponId[]][] = [
  [/\bfists?\b|box(?:er|ing)|punch|brawl|martial art|karate|wrestl|bare hands/i, ['fists']],
  [/\bguns?\b|soldier|police|\bcops?\b|shoot|gangster|military|veteran|pistol|outlaw|cowboy|mafia/i, ['pistol', 'rifle', 'shotgun']],
  [/sniper|hunter|marksman|rifle/i, ['rifle', 'bow']],
  [/sword|samurai|knight|fencing|fencer|pirate|warrior|katana/i, ['sword']],
  [/thief|assassin|sneak|knife|knives|dagger|chef|butcher|surgeon|ninja/i, ['dagger']],
  [/archer|\bbow\b|scout|\belf\b|forest/i, ['bow']],
  [/spear|fisher|harpoon|lance/i, ['spear']],
];
/** The weapons somebody like this would pick, best first. */
function tasteOf(c: Character, seed: number): WeaponId[] {
  const rng = new Rng(seed, `taste:${c.id}`);
  const liked = HANDS.flatMap(([r, list]) => (r.test(c.description) ? list : []));
  if (liked[0] === 'fists') return ['fists'];
  return [...new Set([...liked, ...rng.shuffle([...ALL_WEAPONS]), 'fists' as const])];
}

interface Nature { moral: number; iq: number; curiosity: number; nerve: number; snap: number; hero: number; breaks: Break; independence: number; tolerance: number; mixes: number; patience: number; cope: number; goals: Goals; unfazed: boolean }
/** A rough reading of somebody's description, the same every time. */
export function natureOf(c: Character, seed: number): Nature {
  const rng = new Rng(seed, `nature:${c.id}`);
  const has = (r: RegExp) => (r.test(c.description) ? 1 : 0);
  const fit = (v: number) => Math.round(Math.max(3, Math.min(97, v)));
  const nature = {
    moral: fit(new Rng(seed, `moral:${c.id}`).range(52, 80) + 16 * has(KIND) - 34 * has(CRUEL) - 10 * has(COLD)),
    // Rolled apart from the rest, so everyone else about them stays as it was.
    iq: Math.round(Math.max(IQ[0], Math.min(IQ[1], new Rng(seed, `iq:${c.id}`).range(88, 114) + 28 * has(CLEVER) - 24 * has(DIM)))),
    curiosity: fit(rng.range(35, 65) + 28 * has(NOSY) - 26 * has(TIMID) - 24 * has(COLD)),
    nerve: fit(rng.range(35, 65) + 25 * has(FIERCE) - 25 * has(TIMID)),
    snap: fit(rng.range(5, 45) + 30 * has(FIERCE)),
    hero: fit(rng.range(12, 52) + 32 * has(KIND) - 28 * has(CRUEL) - 18 * has(COLD) - 12 * has(TIMID)),
  };
  const [rampage, run, end] = [1 + 1.6 * has(FIERCE) + has(CRUEL), 1 + 1.4 * has(TIMID), 0.7 + 0.5 * has(COLD)];
  const roll = rng.next() * (rampage + run + end);
  const independence = fit(new Rng(seed, `alone:${c.id}`).range(25, 60) + 32 * has(SOLO) - 18 * has(CLINGY) - 10 * has(TIMID) + 8 * has(COLD));
  const tolerance = fit(new Rng(seed, `tolerance:${c.id}`).range(15, 42) + 45 * has(CRUEL) + 14 * has(COLD) - 10 * has(KIND) - 45 * has(RIGHTEOUS));
  const mixes = fit(new Rng(seed, `mixes:${c.id}`).range(25, 60) + 30 * has(CRUEL) + 15 * has(COLD) + 10 * has(CLEVER) - 35 * has(RIGHTEOUS) - 8 * has(TIMID));
  const patience = fit(new Rng(seed, `patience:${c.id}`).range(30, 65) + 14 * has(KIND) - 16 * has(COLD) - 14 * has(CRUEL) - 12 * has(SOLO));
  const cope = fit(new Rng(seed, `cope:${c.id}`).range(30, 60) + 14 * has(FIERCE) + 14 * has(COLD) + 12 * has(CRUEL) + 14 * has(STRANGE) - 20 * has(TIMID));
  // Without Claude nobody has anything in mind here but the game itself.
  const goals: Goals = { survive: has(KIND) && !has(TIMID) && nature.nerve >= 55 ? 'minor' : 'major', save: nature.moral >= 72 && nature.hero >= 45 ? 'major' : nature.moral >= 55 ? 'minor' : 'none', own: 'none' };
  return { ...nature, independence, tolerance, mixes, patience, cope, goals, unfazed: has(STRANGE) > 0, breaks: roll < rampage ? 'rampage' : roll < rampage + run ? 'run' : 'end' };
}

const TIMID_LINES: Partial<Mind['lines']> = {
  ignore: 'N-no. I\'m not going near that.', away: 'N-no! Leave me alone!', dumped: 'Oh. I... I thought we were okay.', provoked: 'Ow! W-what did I do?!', betrayed: 'You said you were my friend!', expected: 'I knew it. I knew it, I knew it!',
  hero: 'P-please stop! Both of you!', assist: 'I\'m coming! Oh no, I\'m coming!', cover: 'I\'m helping! I\'m really doing this!', hurt: 'Please, I don\'t want to die!',
};
const BOLD_LINES: Partial<Mind['lines']> = {
  away: 'Back off. I mean it.', dumped: 'You\'re done with me? Say that again when you need help.', provoked: 'Oh, you picked the wrong one.', betrayed: 'You. Of all people, YOU.', expected: 'Finally showing your true face.', hero: 'Break it up! NOW!', assist: 'Need a hand? You\'ve got one!', cover: 'This one\'s mine! Watch your side!', hurt: 'Is that\u2026 all you\'ve got?',
};

export const step = (goal: Step['do'], more: Partial<Step> = {}): Step =>
  ({ do: goal, who: null, why: null, about: null, what: null, outcome: null, line: '', reply: '', talk: null, says: null, until: null, count: null, ...more });

/** What they say when you talk to them, by how they feel about you. */
export function smallTalk(m: Mind, player: string, day = 1, pick: (list: string[]) => string = (l) => l[0]): Talk {
  const relation = m.bonds[player]?.relation ?? 'neutral';
  const lost = day <= 2;
  const opening = {
    friendly: m.withPlayer || m.party === player ? 'Good, you\'re still standing. What do you need?' : 'Oh, it\'s you. Everything alright?',
    neutral: lost ? pick(['Wait. Are you real? Do you know where we are?', 'Hey. Stop there. Did you wake up here too?', 'That\'s close enough. I don\'t know you, and I don\'t know this place.']) : 'That\'s close enough. What do you want?', hostile: 'You\'ve got some nerve talking to me.',
  }[relation];
  // Two things to talk about a day. A murder is always one of them.
  const topics = pick(m.cases.length ? ['news feelings', 'news home'] : ['feelings home', 'feelings news', 'home news']);
  return {
    start: { says: opening, options: [
      { say: 'How are you holding up?', to: 'feelings', effect: { attachment: 8, trust: 6 }, act: null, found: null },
      { say: lost ? 'What\'s the last thing you remember?' : 'What do you miss most?', to: 'home', effect: { attachment: 6, trust: 4 }, act: null, found: null },
      { say: 'Seen anything strange?', to: 'news', effect: { trust: 3 }, act: null, found: null },
    ].filter((o) => topics.includes(o.to)) },
    home: { says: lost
      ? pick(['Brushing my teeth. Then grass, a lot of strangers, and somebody going on about a battle royale. That\'s it.', 'Falling asleep on the couch with the TV on. I had plans today. Normal, boring plans.', 'Waiting for the bus. I blinked, and there was no bus. No street, either.', 'Dinner with my family. They must be out of their minds by now.'])
      : pick(['Being bored. I\'d give anything to be bored again.', 'My own bed. And a sky that looks right.', 'My sister\'s awful singing. I keep thinking I hear it.', 'People who don\'t look at me like I\'m about to stab them.']), options: [
      { say: 'Same here. One moment I was home, and then this.', to: 'earth', effect: { attachment: 8, trust: 6 }, act: null, found: null },
      { say: 'Forget home. Focus on staying alive.', to: null, effect: { trust: 2 }, act: null, found: null },
    ] },
    earth: { says: pick(['Does this even feel like Earth to you? Snow next to a desert, and a fog that eats people.', 'I keep looking for a road sign, a plane, anything. There\'s nothing. I don\'t think we\'re on Earth.', 'I tried to work out where we are from the sun. It doesn\'t add up.']), options: [
      { say: 'We\'ll find a way out.', to: null, effect: { attachment: 6, trust: 5 }, act: null, found: null },
      { say: 'Maybe there is no way back.', to: null, effect: { trust: 1 }, act: null, found: null },
    ] },
    feelings: { says: m.mind < 50 ? 'Badly. I keep seeing their face.' : m.food < 40 ? 'Hungry. You wouldn\'t have any food?' : 'Still breathing. That counts for something here.', options: [
      { say: 'Here, take some food.', to: 'thanks', effect: { attachment: 14, trust: 14 }, act: 'give_food', found: null },
      { say: 'We\'ll get through this.', to: null, effect: { attachment: 6, trust: 5 }, act: null, found: null },
    ] },
    news: { says: m.cases.length ? 'Somebody here is a killer. I\'ve seen what they left behind.' : m.met.length ? m.unfazed ? `I ran into a ${m.met[0]}. Nothing I haven\'t seen before, but keep your distance.` : `A ${m.met[0]}, for one. Things like that aren\'t supposed to exist.` : 'You mean besides all of it? Stay out of the white. Things go in and don\'t come out.', options: [
      { say: 'It wasn\'t me.', to: 'doubt', effect: m.cases.length ? { guilt: 5 } : { guilt: 12, trust: -4 }, act: null, found: null, claim: 'innocent' },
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
  };
}

/** Asking the player something when they walk up on their own. */
export function opener(m: Mind, about: Step['about'], day = 1, key: { has: boolean; known: boolean } = { has: false, known: false }, victim: { name: string; weapon: string | null } | null = null): Talk {
  if (about === 'murder') {
    return {
      start: { says: victim ? `${victim.name} is dead.${victim.weapon ? ` Somebody used a ${victim.weapon}.` : ''} Where were you when it happened?` : 'Somebody is dead. Where were you when it happened?', options: [
        { say: 'Nowhere near it.', to: 'show', effect: { guilt: 4 }, act: null, found: null, claim: 'innocent' },
        { say: victim ? `${victim.name}? No...` : 'Who died?', to: 'show', effect: { trust: 5 }, act: null, found: null },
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
  if (about === 'key') {
    return {
      start: { says: key.known ? 'That key you\'re carrying. It opens the tower, doesn\'t it? I need to get in there.' : 'I\'m looking for the key to the tower. It might be our way out of here. Have you seen it?', options: [
        { say: 'Here, take it. Go and open the tower.', to: 'thanks', effect: { attachment: 22, trust: 25 }, act: 'give_key', found: null },
        { say: 'Let\'s get into the tower together.', to: 'together', effect: { attachment: 10, trust: 12 }, act: 'ally', found: null },
        key.known
          ? { say: 'What key? I don\'t have any key.', to: 'liar', effect: { trust: -18, aggression: 12 }, act: null, found: null, lie: true }
          : { say: 'No, I haven\'t seen it.', to: null, effect: { trust: 2 }, act: null, found: 'liar', claim: 'no_key' },
        ...(key.has ? [{ say: 'I have it, and I\'m keeping it.', to: 'mine', effect: { trust: -8, aggression: 14 }, act: null, found: null }] : []),
      ] },
      thanks: { says: 'You\'re just giving it to me? I\'ll open it. For everyone. I promise.', options: [{ say: 'Hurry.', to: null, effect: {}, act: 'leave', found: null }] },
      together: { says: 'Together, then. Whatever is up there, I\'d rather not find out alone.', options: [{ say: 'Agreed.', to: null, effect: {}, act: null, found: null }] },
      liar: { says: key.known ? 'I can see it from here. Don\'t treat me like an idiot.' : 'You looked at your pocket when you said that. You have it, don\'t you?', options: [{ say: 'Drop it.', to: null, effect: { aggression: 5 }, act: null, found: null }, { say: 'Alright. Sorry. I need it myself.', to: null, effect: { trust: 6 }, act: null, found: null }] },
      mine: { says: 'So you\'d let the rest of us rot out here. Good to know.', options: [{ say: 'I\'ll open it when I\'m ready.', to: null, effect: { trust: 3 }, act: null, found: null }] },
    };
  }
  if (about === 'ally') {
    return { start: { says: 'We\'d last longer together. What do you say?', options: [
      { say: 'Deal.', to: null, effect: { trust: 15, attachment: 12 }, act: 'ally', found: null },
      { say: 'Not now.', to: null, effect: { trust: -4 }, act: null, found: null },
    ] } };
  }
  if (day > 2) return m.talk;
  return {
    start: { says: 'Sorry, do you have any idea where we are? I\'ve been walking for ages, and nothing here makes sense.', options: [
      { say: 'No. I woke up here, same as you.', to: 'same', effect: { trust: 8, attachment: 6 }, act: null, found: null },
      { say: 'Nowhere on Earth, I think.', to: 'earth', effect: { trust: 4 }, act: null, found: null },
      { say: 'Leave me alone.', to: null, effect: { trust: -6 }, act: null, found: null },
    ] },
    same: { says: 'Then it isn\'t just me. I was starting to think I\'d lost my mind.', options: [{ say: 'If you have, so have I.', to: null, effect: { attachment: 5, trust: 3 }, act: null, found: null }] },
    earth: { says: 'Don\'t say that. ...I was thinking it too.', options: [{ say: 'Be careful out there.', to: null, effect: { trust: 4 }, act: null, found: null }] },
  };
}

const rng0 = (seed: number, key: string, lo: number, hi: number) => new Rng(seed, key).range(lo, hi);

/** A full day without Claude: bars drift, then a plan and something to say. `wants` says whom they would like to have with them. */
export function instinct(m: Mind, who: Character, seed: number, day: number, player: string, bodies: Body[], alive: number | null = null, heat = 1, wants: (id: string) => boolean = () => true, omens: SocietyState['omens'] = []) {
  const read = natureOf(who, seed);
  const nature = { ...read, nerve: m.nerve ?? read.nerve };
  const rng = new Rng(seed, `day:${day}:${m.id}`);
  if (!m.asked) m.curiosity = nature.curiosity;
  if (!m.rated) m.iq = nature.iq;
  if (!m.judged) m.unfazed = nature.unfazed;
  if (!m.taste.length) m.taste = tasteOf(who, seed);
  m.independence ??= nature.independence;
  // The nights take a bite out of everybody's morals, and it gets bigger.
  if (m.planned === 0 && !m.set && day === 1) m.moral = nature.moral;
  m.dusk = m.moral;
  const weight = burden({ ...m, cope: m.cope ?? read.cope }, { omens });
  const [least, most] = decay(day, weight);
  m.deep = Math.max(0, m.deep - erosion(day) * weight * rng0(seed, `deep:${day}:${m.id}`, 0.8, 1.2));
  m.moral = Math.max(0, m.moral - least - (most - least) * (0.25 + 0.5 * (1 - nature.moral / 100)));
  m.gained = 0;
  const cold = Math.max(0, 50 - reins(m)) / 50; // 0 to 1: how little is left holding them back
  if (m.planned === 0 && !m.set) m.breaks = nature.breaks;
  const close = m.party ?? (m.withPlayer ? player : null);
  for (const [id, b] of Object.entries(m.bonds)) {
    // The longer this goes on, the closer some of them get to snapping.
    if (day > 2) nudge(b, { aggression: (nature.snap / 100) * (b.relation === 'friendly' ? 3 : 9) + (m.mind < 40 ? 5 : 0) + cold * 7, trust: -cold * 5, attachment: id === close && b.relation === 'friendly' ? 4 : 0 });
  }
  const others = Object.entries(m.bonds);
  // Some days they'd save the world, and some days they can barely get up.
  m.hero = Math.round(Math.max(0, Math.min(100, nature.hero + (new Rng(seed, `hero:${day}:${m.id}`).next() - 0.5) * 30 - (m.mind < 40 ? 12 : 0) - cold * 25)));
  const plan: Step[] = [];
  if (m.taste[0] !== 'fists' && m.slots.every((s) => s.id === 'fists')) plan.push(step('gather', { what: 'weapon', until: 720 }));
  const body = bodies.find((b) => m.dead.includes(b.id) && b.found.includes(m.id) && !m.noticed.includes(`killer:${b.id}`) && !b.examined.includes(m.id));
  if (body && rng.next() * 100 < m.curiosity) plan.push(step('investigate', { who: body.id, until: 840 }));
  if (missing(m, alive) && rng.next() * 100 < m.curiosity) plan.push(step('search', { until: 900 }));
  plan.push(step('gather', { what: 'lowest', count: 2, until: 960 }));
  const enemy = others.filter(([, b]) => b.relation === 'hostile').sort((a, b) => b[1].guilt + b[1].aggression - a[1].guilt - a[1].aggression)[0];
  // A suspicion alone is something to ask about first. That happens when they meet.
  if (enemy && nature.nerve > 40 && (enemy[1].aggression >= 60 || nature.snap >= 50 || m.mind < 30 || reins(m) < 20)) plan.push(step('hunt', { who: enemy[0], why: enemy[1].guilt > 60 ? 'justice' : 'grudge', until: 1140 }));
  else if (day > 1 && nature.snap > 38 - heat * 8 - cold * 40 && others.length && rng.chance(Math.min(0.9, 0.22 * heat * (1 + cold)))) plan.push(step('hunt', { who: rng.pick(others.some(([, b]) => b.relation !== 'friendly') && reins(m) > 20 ? others.filter(([, b]) => b.relation !== 'friendly') : others)[0], why: 'game', until: 1140 }));
  const calm = others.filter(([, b]) => b.relation !== 'hostile');
  if (calm.length && rng.chance(0.75)) {
    const suspect = [...calm].sort((a, b) => b[1].guilt - a[1].guilt)[0];
    const [id, bond] = m.cases.length && suspect[1].guilt > 10 ? suspect : rng.pick(calm);
    const about = m.cases.length && bond.guilt > 10 ? 'murder' : m.food < 45 && !m.foods ? 'item' : bond.trust > 50 || rng.chance(0.35) ? 'ally' : 'pester';
    // They only go out of their way for somebody they would really want around.
    const pals = about === 'ally' ? calm.map(([x]) => x).filter(wants) : [];
    plan.push(step('approach', about !== 'ally' || pals.includes(id) ? { who: id, about, until: 1200 } : pals.length ? { who: rng.pick(pals), about, until: 1200 } : { who: id, about: 'pester', until: 1200 }));
  }
  if (m.wreck && rng.next() * 100 < restless(m, nature, day)) plan.push(...escape(m.wreck));
  if ((nature.nerve > 45 && rng.chance(0.4)) || (m.holder && rng.chance(0.7))) plan.push(step('progress', { until: 1200 }));
  plan.push(step('gather', { what: 'lowest', until: 1080 }), step('explore', { count: 20, until: rng.int(1170, 1290) }), step('bunker', { until: 1440 }));
  m.plan = plan;
  m.step = 0;
  m.talk = smallTalk(m, player, day, (l) => rng.pick(l));
  m.musings = [];
  if (m.planned === 0 && !m.set) m.lines = { ...LINES, ...(nature.nerve < 40 ? TIMID_LINES : nature.nerve > 65 ? BOLD_LINES : {}) };
}
