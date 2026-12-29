// Where each faction lives. A base is one big cave with a hall at the back, where its leader and the best loot are.
import type { Vec } from '../sim/geometry.ts';
import { FACTIONS } from '../sim/factions.ts';
import type { FactionId } from '../sim/factions.ts';
import type { BiomeId } from './biomes.ts';
import { crooked, walkZone } from './interiors.ts';
import type { Overworld } from './overworld.ts';
import { Rng } from './rng.ts';
import { Builder, connect } from './zone.ts';
import type { LootId, PartId, Walk, Zone } from './zone.ts';

export interface Camp {
  id: string; // the zone it is
  faction: FactionId; // who it belonged to at first
  hex: number;
  name: string;
  door: string; // the portal that leads to it from outside
  x: number; y: number; // in front of that door
}

interface Theme { faction: FactionId; name: string; label: string; floor: string; tint: string; dark: number; decor: [string, number, number][] }
export const BASES: Partial<Record<BiomeId, Theme>> = {
  desert: { faction: 'dead', name: 'The buried necropolis', label: 'Go down into the necropolis', floor: '#1f170b', tint: '#8d7343', dark: 0.6, decor: [['sarcophagus', 50, 84], ['urn', 40, 40], ['bones', 44, 34]] },
  newtown: { faction: 'dead', name: 'The storm drains', label: 'Climb down into the storm drains', floor: '#0f1214', tint: '#4c5559', dark: 0.65, decor: [['bones', 44, 34], ['barrel', 36, 36], ['crate', 44, 44]] },
  oldtown: { faction: 'mutants', name: 'The slag pits', label: 'Climb down into the slag pits', floor: '#160d09', tint: '#5f4334', dark: 0.55, decor: [['barrel', 36, 36], ['crate', 44, 44], ['cage', 74, 54]] },
  downtown: { faction: 'mutants', name: 'The buried car park', label: 'Go down into the car park', floor: '#101113', tint: '#53565a', dark: 0.55, decor: [['crate', 44, 44], ['barrel', 36, 36], ['rubble', 60, 50]] },
  forest: { faction: 'wolves', name: 'The great den', label: 'Crawl into the den', floor: '#120f0a', tint: '#54452f', dark: 0.6, decor: [['bones', 44, 34], ['bones', 44, 34], ['log', 90, 26]] },
  tundra: { faction: 'tundra', name: 'The frozen lair', label: 'Slide down into the lair', floor: '#0d1922', tint: '#547083', dark: 0.5, decor: [['crystal', 34, 40], ['crystal', 34, 40], ['bones', 44, 34]] },
  ocean: { faction: 'deep', name: 'The drowned grotto', label: 'Take a deep breath and dive', floor: '#04131d', tint: '#1d5570', dark: 0.5, decor: [['coral', 44, 46], ['coral', 44, 46], ['bones', 44, 34]] },
};
export const DUNGEON = 'The castle dungeon';
/** Where somebody would think of looking for each part, best guess first. The game mostly agrees with them. */
export const LIKELY: Record<PartId, (BiomeId | 'castle')[]> = {
  fuel: ['oldtown', 'downtown', 'newtown'], battery: ['newtown', 'downtown', 'oldtown'], propeller: ['castle', 'tundra', 'desert', 'forest'],
};
/** What kind of place a base is, the way a plan names it. */
export const siteOf = (over: Overworld, c: Camp) => (c.id.startsWith('in:') ? 'castle' : over.hexes.hexes[c.hex].biome);

const HOARD: Record<FactionId, Partial<Record<LootId, number>>> = {
  dead: { cure: 3, medkit: 2, sword: 1 }, mutants: { grenade: 3, shotgun: 2, rifle: 2 }, wolves: { medkit: 2, bow: 2, beartrap: 2 },
  tundra: { medkit: 2, spear: 2, torch: 1 }, knights: { sword: 2, spear: 2, medkit: 2 }, deep: { mine: 2, cure: 2, canteen: 1 },
};
const STORES: Partial<Record<LootId, number>> = { jerky: 3, beans: 3, soda: 3, bread: 2, medkit: 1, cure: 1, grenade: 2, mine: 1, beartrap: 2 };

/** Something that lies in a certain base because the plane needs it. */
export const partsIn = (over: Overworld, zone: string) => over.parts.filter((p) => p.zone === zone).map((p) => p.part);

export function base(seed: number, over: Overworld, camp: Camp): Zone {
  const { id, faction } = camp;
  const theme = BASES[over.hexes.hexes[camp.hex].biome]!;
  const b = new Builder();
  const rng = new Rng(seed, id);
  const wet = faction === 'deep';
  const hall = { x: rng.range(-250, 250), y: -1560, r: 320 };
  const rooms: (Vec & { r: number })[] = [{ x: 0, y: 0, r: 125 }];
  for (let t = 0; rooms.length < 9 && t < 500; t++) {
    const p = { x: rng.range(-1000, 1000), y: rng.range(-1080, -260), r: rng.range(110, 175) };
    if (rooms.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > p.r + q.r + 90)) rooms.push(p);
  }
  const all = [...rooms, hall];
  const walks: Walk[] = all.map((r) => ({ x1: r.x, y1: r.y, x2: r.x + 1, y2: r.y, r: r.r }));
  for (const [i, j] of connect(rng, all, 3)) walks.push(...crooked(rng, all[i], all[j], 50, 45));
  let n = 0;
  const kinds = FACTIONS[faction].kinds;
  const post = (x: number, y: number, chief = false) => b.spawns.push({ id: `${id}.${n++}`, x, y, kind: kinds[n % kinds.length], ...(chief ? { chief } : {}) });
  post(hall.x, hall.y - 90, true);
  for (const a of [0.5, 2.6, 1.2, 1.9]) post(hall.x + Math.cos(a) * 190, hall.y + Math.sin(a) * 190);
  rooms.slice(1).forEach((r, i) => {
    post(r.x + rng.range(-50, 50), r.y + rng.range(-50, 50));
    if (i % 2) post(r.x + rng.range(-60, 60), r.y + rng.range(-60, 60));
    if (rng.chance(0.55)) b.loot.push({ id: `${id}.l${i}`, x: r.x + r.r * 0.45, y: r.y - r.r * 0.35, item: rng.weighted(STORES) });
  });
  for (const r of all) {
    for (let k = r === hall ? 9 : 3; k > 0; k--) {
      const [k2, w, h] = rng.pick(theme.decor);
      const a = rng.range(0, Math.PI * 2);
      const d = r.r * 0.82;
      const at = { x: r.x + Math.cos(a) * d, y: r.y + Math.sin(a) * d };
      if (Math.hypot(at.x, at.y) > 90) b.paint({ k: k2, ...at, w, h, z: 5, v: rng.next() });
    }
  }
  b.paint({ k: 'throne', x: hall.x, y: hall.y - 230, w: 120, h: 90, z: 5, c: `#${FACTIONS[faction].color.toString(16).padStart(6, '0')}` });
  const prizes: LootId[] = [rng.weighted(HOARD[faction]), rng.weighted(HOARD[faction]), rng.weighted({ grenade: 2, medkit: 2, mine: 1 }), ...partsIn(over, id)];
  prizes.forEach((item, i) => {
    const part = over.parts.some((p) => p.part === item);
    b.loot.push({ id: part ? `part.${item}` : `${id}.h${i}`, x: hall.x + (i - (prizes.length - 1) / 2) * 62, y: hall.y - 150, item });
  });
  b.portals.push({ id: 'out', x: 0, y: 0, label: wet ? 'Swim back up' : 'Climb back out', zone: 'over', at: camp.door });
  b.paint({ k: 'ladder', x: 0, y: 0, w: 40, h: 56, z: 4 });
  // Under water, every other room still has air under its ceiling, and so do the way in and the hall.
  const air = wet ? [...rooms.filter((_, i) => i % 2 === 0), hall].map((r) => ({ x: r.x, y: r.y, r: r.r * 0.72 })) : undefined;
  for (const p of air ?? []) b.paint({ k: 'airpocket', x: p.x, y: p.y, w: p.r * 2, h: p.r * 2, z: 3 });
  return walkZone(b, walks, id, theme.name, { dark: theme.dark, floor: theme.floor, tint: theme.tint, biome: over.hexes.hexes[camp.hex].biome, camp: id, ...(air ? { air } : {}) });
}
