import { getSong } from './data/storage.ts';
import type { BiomeId, MusicId, PlaceId, Track } from './world/biomes.ts';

const VOLUME = 0.6;
const FADE = 1.5; // seconds

/** Plays the music of the place or biome you are in, fading between tracks. */
export class Music {
  private tracks: Partial<Record<MusicId, Track>>;
  private players = new Map<string, HTMLAudioElement>();
  private loading = new Set<string>();
  private current: string | null = null;
  private stopped = false;

  constructor(tracks: Partial<Record<MusicId, Track>>) {
    this.tracks = tracks;
  }

  play(biome: BiomeId | null, place: PlaceId | null) {
    // The dream borrows the tower's track, but never the music of the land below.
    const track = place === 'dream' ? this.tracks.dream ?? this.tracks.tower : (place && this.tracks[place]) ?? (biome && this.tracks[biome]);
    this.current = track?.id ?? null;
    if (this.current && !this.players.has(this.current)) void this.load(this.current);
  }

  private async load(id: string) {
    if (this.loading.has(id)) return;
    this.loading.add(id);
    const blob = await getSong(id).catch(() => null);
    if (!blob || this.stopped) return;
    const a = new Audio(URL.createObjectURL(blob));
    a.loop = true;
    a.volume = 0;
    this.players.set(id, a);
  }

  update(dt: number, paused: boolean) {
    for (const [id, a] of this.players) {
      const goal = id === this.current && !paused ? VOLUME : 0;
      if (goal && a.paused && !a.error) a.play().catch(() => {}); // refused until the first click; the next frame tries again
      const step = (VOLUME * dt) / FADE;
      a.volume = Math.max(0, Math.min(1, goal > a.volume ? Math.min(goal, a.volume + step) : Math.max(goal, a.volume - step)));
      if (!goal && a.volume === 0 && !a.paused) a.pause();
    }
  }

  destroy() {
    this.stopped = true;
    for (const a of this.players.values()) {
      a.pause();
      URL.revokeObjectURL(a.src);
    }
    this.players.clear();
  }
}
