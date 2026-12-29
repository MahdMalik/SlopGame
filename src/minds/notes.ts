// Notes that lie around the map and hint at what happened here. These are used until Claude writes its own.
import type { Vec } from '../sim/geometry.ts';
import { BIOMES } from '../world/biomes.ts';
import type { ZoneEnv } from '../world/env.ts';
import type { Overworld } from '../world/overworld.ts';
import type { Rng } from '../world/rng.ts';
import type { EventPlace, LoreNote, Mind } from './mind.ts';

const BUILT_IN: [string, string][] = [
  ['Surveyor\'s logbook', 'Third week. The instruments agree with each other, which is the worst part.\n\nI paced out the snowfield again. Forty steps from the last drift to the first dune. I stood with one boot in each and my left foot went numb while my right foot burned.\n\nHalvard says the land was never like this, that somebody put it together from pieces. He laughed when he said it. He hasn\'t laughed since we found the seam.'],
  ['Letter, never sent', 'Dear Ilse,\n\nThe pay is as good as they promised, so please stop worrying. We build houses. Good ones, with beds and curtains and a kettle in every kitchen. Nobody has told us who is going to live in them.\n\nYesterday I asked the foreman when the families arrive. He looked at me as if I had said something rude.\n\nI will be home before the harvest. Kiss the little one.'],
  ['Infirmary notes', 'Patient 11 reports the dream again. A tower, a wind he can\'t feel, a voice counting. Prescribed rest.\n\nPatient 14 reports the same dream. So does 15. They have never met.\n\nI have stopped asking what number the voice reaches. I would rather not know whether it matches mine.'],
  ['Page from a ledger', 'Delivered: 20 beds. 20 bowls. 20 pairs of shoes, all sizes.\nReturned: 4 pairs of shoes.\n\nDelivered: 20 beds. 20 bowls. 20 pairs of shoes, all sizes.\nReturned: 3 pairs of shoes.\n\nDelivered: 20 beds.\n\nI asked to be moved to another department.'],
  ['Scratched into a board', 'if you can read this you walked into the white and came back out.\n\ndon\'t do it twice. i did it twice. the second time something came back with me and it is wearing my coat'],
  ['Memo, unsigned', 'To everyone on the evening shift: please stop leaving food out for the ones in the pit. We know you mean well. They are not hungry. They were never hungry. They have simply learned what hungry looks like.'],
  ['A child\'s handwriting', 'Today the sky was the wrong colour again and Mama said not to look. I looked. It looked back but it was nice about it.\n\nMr. Oren from next door went to complain. His house is gone now. Not broken. Just gone, and there is grass, and Mama says there was always grass.'],
  ['Sermon, torn in half', '...and they ask me, was it a punishment? I tell them no. A punishment is for somebody. It has someone in mind.\n\nI climbed down as far as the rope would let me. I called out a prayer, and what came back was the same prayer, one word ahead of me.'],
  ['Watchman\'s book', '02:10. Lights over the old town. Same as always.\n02:40. Lights went out.\n02:41. All the dogs stopped at once.\n03:15. Somebody knocked at the gate and asked, very politely, what year it was. I told him. He thanked me and said he would come back later.'],
  ['Draft of a speech', 'Good morning, contestants. (Too cheerful?)\n\nGood morning, everyone. You must have questions. (No. They will ask them.)\n\nGood morning. I\'m sorry. (Cross this out before anyone sees it.)\n\nGood morning, contestants!'],
];

export const builtInNotes = (rng: Rng): LoreNote[] =>
  rng.shuffle([...BUILT_IN]).map(([title, text]) => ({ title, text, place: null, x: null, y: null, read: false, by: null, from: null }));

/** What a contestant might leave behind, from what they really went through. For the days without Claude. */
export function diary(m: Mind, day: number, name: (id: string) => string, rng: Rng): LoreNote | null {
  const lost = m.dead.find((id) => m.past.some((n) => n.day === day - 1 && n.text.includes(name(id))));
  const [worst, bond] = Object.entries(m.bonds).sort((a, b) => b[1].guilt + b[1].aggression - a[1].guilt - a[1].aggression)[0] ?? [];
  const [best, close] = Object.entries(m.bonds).sort((a, b) => b[1].trust + b[1].attachment - a[1].trust - a[1].attachment)[0] ?? [];
  const said = [
    ...(lost ? [`${name(lost)} is dead.${m.cases.some((c) => c.victim === lost) ? ` Somebody killed them with a ${m.cases.find((c) => c.victim === lost)!.weapon}. That was a person, not one of those creatures.` : ' I keep thinking that it could have been me.'}`] : []),
    ...(worst && bond && bond.guilt + bond.aggression >= 50 ? [`If you meet ${name(worst)}, be careful. I have my reasons.`] : []),
    ...(best && close && close.trust >= 60 ? [`${name(best)} has been good to me. If you find this and I'm gone, tell them I meant to come back.`] : []),
    ...(m.met.length && !m.unfazed ? [rng.pick([`I have seen a ${m.met[m.met.length - 1]} here. A real one. Nobody at home would believe me.`, `There was a ${m.met[m.met.length - 1]}. I ran until I couldn't breathe anymore. If you hear one, don't stop to look.`, `Everybody talks about each other, and nobody talks about the ${m.met[m.met.length - 1]} I saw. I can't be the only one.`])] : []),
  ].slice(0, 3);
  if (!said.length) return null;
  const open = rng.pick([`My name is ${name(m.id)}. I'm writing this down in case nobody sees me again.`, `This is ${name(m.id)}, on the night after day ${day - 1}. I can't sleep.`, `If you found this, you're still alive. That's good. I'm ${name(m.id)}.`, `Day ${day - 1} is over, and I'm still here. ${name(m.id)}, in case the name matters to anybody.`]);
  return { title: `${name(m.id)}'s note, day ${day - 1}`, text: [open, ...said].join('\n\n'), place: null, x: null, y: null, read: false, by: m.id, from: { x: Math.round(m.x), y: Math.round(m.y) } };
}

/** Somewhere a short walk from where they were. */
export function spotNear(rng: Rng, over: Overworld, env: ZoneEnv, from: Vec, others: Vec[]): Vec | null {
  for (let i = 0; i < 120; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = rng.range(90, 200 + i * 5);
    const p = { x: Math.round(from.x + Math.cos(a) * r), y: Math.round(from.y + Math.sin(a) * r) };
    const biome = over.hexes.at(p.x, p.y)?.biome;
    if (biome && biome !== 'white' && env.standable(p.x, p.y) && env.depth(p.x, p.y) === 0 && env.clear(from, p) && [...over.portals, ...others].every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 70)) return p;
  }
  return null;
}

/** A spot at a kind of place that can be walked to. Supplies always can, so in the open a note lies near some. */
export function noteSpot(rng: Rng, over: Overworld, env: ZoneEnv, place: EventPlace, others: Vec[]): Vec | null {
  const near: Vec[] = place in BIOMES ? over.loot.filter((l) => over.hexes.at(l.x, l.y)?.biome === place)
    : over.portals.filter((p) => over.buildings.get(p.zone.split(':')[1])?.kind === place);
  if (!near.length) return null;
  for (let i = 0; i < 80; i++) {
    const from = rng.pick(near);
    const a = rng.next() * Math.PI * 2;
    const r = rng.range(90, 190);
    const p = { x: Math.round(from.x + Math.cos(a) * r), y: Math.round(from.y + Math.sin(a) * r) };
    const clear = [...over.portals, ...others].every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 70);
    const biome = over.hexes.at(p.x, p.y)?.biome;
    if (clear && biome && biome !== 'white' && env.standable(p.x, p.y) && env.depth(p.x, p.y) === 0 && env.clear(from, p)) return p;
  }
  return null;
}
