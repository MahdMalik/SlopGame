export const BIOMES = {
  grass: 'Grasslands', oldtown: 'Old town', newtown: 'New town', downtown: 'Downtown', ocean: 'Ocean',
  desert: 'Desert', forest: 'Forest', tundra: 'Tundra', white: 'Pure white',
} as const;
export type BiomeId = keyof typeof BIOMES;
export const BIOME_IDS = Object.keys(BIOMES) as BiomeId[];

/** Places with music of their own. Without a track they keep the music of the biome they are in. */
export const PLACES = {
  tower: 'Tower', castle: 'Castle', dungeon: 'Castle dungeon', caverns: 'Ice caverns', tunnels: 'Underground tunnels', pyramid: 'Pyramid',
  home: 'Ordinary house (safe)', bar: 'Bar (safe)', oasis: 'Oasis (safe)', depths: 'The depths', dream: 'Night dream on the tower',
} as const;
export type PlaceId = keyof typeof PLACES;
export type MusicId = BiomeId | PlaceId;
export const MUSIC_IDS = [...BIOME_IDS, ...Object.keys(PLACES)] as MusicId[];

export interface Track { id: string; name: string }
export interface WorldOptions {
  /** How many biomes. Null rolls 9 to 12. Nine is one of each. */
  biomes: number | null;
  /** Width of a biome, in seconds at the original walking speed. All are the same size, or the hexagons wouldn't fit together. */
  crossing: number;
  music: Partial<Record<MusicId, Track>>;
  /** Set once the size has been chosen (or updated) since the normal map was halved. */
  halved?: true;
}
export const MIN_BIOMES = 4;
export const MAX_BIOMES = 16;
export const CROSSINGS = [20, 30, 45, 60, 90];
export const defaultWorld = (): WorldOptions => ({ biomes: 9, crossing: 30, music: {}, halved: true });

const OLD_SPEED = 190;
export const PLAYER_SPEED = OLD_SPEED * 1.3;
export const biomeWidth = (crossing: number) => crossing * OLD_SPEED;
export const secondsAcross = (crossing: number) => Math.round(biomeWidth(crossing) / PLAYER_SPEED);

/** Configs from before the map was halved kept the old normal size. Not for saves: their world must stay as it is. */
export function halve(w: WorldOptions) {
  if (!w.halved && w.crossing === 60) w.crossing = 30;
  w.halved = true;
}
