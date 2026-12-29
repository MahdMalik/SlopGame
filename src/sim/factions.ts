// The creatures' own battle royale: who belongs together. Everybody else is an enemy.
import type { EnemyKind } from '../world/zone.ts';

export const FACTIONS = {
  dead: { name: 'The undead', short: 'undead', chief: 'the first of the dead', color: 0x8fae5a, kinds: ['zombie', 'zombie', 'mummy'] },
  mutants: { name: 'The mutants', short: 'mutants', chief: 'mutant warlord', color: 0xd8702f, kinds: ['mutant', 'mutant', 'modern'] },
  wolves: { name: 'The forest wolves', short: 'forest wolves', chief: 'forest alpha', color: 0x8a8f98, kinds: ['wolf'] },
  tundra: { name: 'The tundra wolves', short: 'tundra wolves', chief: 'tundra alpha', color: 0xbfe6f5, kinds: ['direwolf'] },
  knights: { name: 'The knights', short: 'knights', chief: 'knight commander', color: 0xe0b93a, kinds: ['knight'] },
  deep: { name: 'The deep ones', short: 'deep ones', chief: 'mother of the deep', color: 0x9a55a8, kinds: ['octopus'] },
} as const satisfies Record<string, { name: string; short: string; chief: string; color: number; kinds: readonly EnemyKind[] }>;
export type FactionId = keyof typeof FACTIONS;
export const FACTION_IDS = Object.keys(FACTIONS) as FactionId[];

const OF: Partial<Record<EnemyKind, FactionId>> = {
  zombie: 'dead', mummy: 'dead', mutant: 'mutants', modern: 'mutants', wolf: 'wolves', direwolf: 'tundra', knight: 'knights', octopus: 'deep',
};
/** Null for ant lions and people, who fight for nobody but themselves. */
export const factionOf = (kind: EnemyKind): FactionId | null => OF[kind] ?? null;
/** Fighters on the same team never hurt each other. */
export const teamOf = (f: FactionId) => 10 + FACTION_IDS.indexOf(f);
/** What one of them is worth in a fight nobody sees. */
export const POWER: Partial<Record<EnemyKind, number>> = { zombie: 1, mummy: 1.05, wolf: 1.15, direwolf: 1.7, mutant: 1.35, modern: 1.6, knight: 1.9, octopus: 1.75 };
