// Sound effects, made on the spot with Web Audio. There are no sound files.
import type { WeaponId } from './sim/weapons.ts';

export type SoundId = 'boom' | 'snap' | 'grab' | 'horn' | 'engine' | 'swing' | 'thrust' | 'tell' | 'hit' | 'hurt' | 'block' | 'parry' | 'clash' | 'broken' | 'empty' | 'roll' | 'death' | 'toll'
  | 'bow' | 'pistol' | 'shotgun' | 'rifle' | 'pickup' | 'key' | 'eat' | 'drink' | 'door' | 'page' | 'talk' | 'infected' | 'cure' | 'mad' | 'gate' | 'blast' | 'step' | 'heart' | 'torch' | 'bell';

const STORE = 'slopgame-sound';
const REACH = 1000; // how far away you can still hear something
const GAP: Partial<Record<SoundId, number>> = { step: 0.1, toll: 1, talk: 0.05 };

const loadVolume = () => {
  try {
    const v = Number(localStorage.getItem(STORE) ?? 0.7);
    return v >= 0 && v <= 1 ? v : 0.7;
  } catch {
    return 0.7;
  }
};

export const shotOf = (w: WeaponId): SoundId => (w === 'bow' || w === 'shotgun' || w === 'rifle' ? w : 'pistol');

export class Sound {
  volume = loadVolume();
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private hiss: AudioBuffer | null = null;
  private last = new Map<SoundId, number>();

  setVolume(v: number) {
    this.volume = v;
    try { localStorage.setItem(STORE, String(v)); } catch { /* only for this session then */ }
    if (this.out) this.out.gain.value = v;
  }

  /** `far` is the distance to the listener. `pitch` 1 is normal. */
  play(id: SoundId, far = 0, pitch = 1) {
    const near = 1 - far / REACH;
    if (!this.volume || near <= 0) return;
    try {
      if (!this.ctx) this.open();
      const ctx = this.ctx!;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {}); // refused until the first click
      if (ctx.state !== 'running') return;
      const now = ctx.currentTime;
      if (now - (this.last.get(id) ?? -9) < (GAP[id] ?? 0.04)) return;
      this.last.set(id, now);
      const bus = ctx.createGain();
      bus.gain.value = near * near;
      bus.connect(this.out!);
      this.make(id, bus, now, pitch * (0.95 + Math.random() * 0.1));
      setTimeout(() => bus.disconnect(), 5000);
    } catch {
      // No sound is better than no game.
    }
  }

  destroy() {
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.volume = 0;
  }

  private open() {
    const ctx = this.ctx = new AudioContext();
    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    const limit = ctx.createDynamicsCompressor(); // a big fight shouldn't crackle
    this.out.connect(limit).connect(ctx.destination);
    this.hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  private make(id: SoundId, bus: GainNode, now: number, p: number) {
    const ctx = this.ctx!;
    const fade = (loud: number, at: number, secs: number, rise: number) => {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(loud, at + rise);
      g.gain.exponentialRampToValueAtTime(0.0001, at + rise + secs);
      g.connect(bus);
      return g;
    };
    const tone = (type: OscillatorType, from: number, to: number, secs: number, loud: number, wait = 0, rise = 0.004) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(from * p, now + wait);
      o.frequency.exponentialRampToValueAtTime(to * p, now + wait + secs);
      o.connect(fade(loud, now + wait, secs, rise));
      o.start(now + wait);
      o.stop(now + wait + secs + rise + 0.05);
    };
    const noise = (type: BiquadFilterType, from: number, to: number, secs: number, loud: number, wait = 0, rise = 0.003, q = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = this.hiss;
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.Q.value = q;
      f.frequency.setValueAtTime(from * p, now + wait);
      f.frequency.exponentialRampToValueAtTime(to * p, now + wait + secs);
      s.connect(f).connect(fade(loud, now + wait, secs, rise));
      s.start(now + wait, Math.random());
      s.stop(now + wait + secs + rise + 0.05);
    };
    const sounds: Record<SoundId, () => void> = {
      swing: () => noise('bandpass', 1100, 350, 0.15, 0.35, 0, 0.03),
      thrust: () => noise('bandpass', 1900, 800, 0.1, 0.3, 0, 0.02),
      tell: () => { tone('triangle', 420, 700, 0.12, 0.13, 0, 0.02); noise('bandpass', 700, 1500, 0.16, 0.14, 0, 0.05); },
      hit: () => { noise('lowpass', 1200, 200, 0.12, 0.7); tone('sine', 170, 60, 0.13, 0.6); },
      hurt: () => { noise('lowpass', 900, 150, 0.16, 0.8); tone('sawtooth', 240, 90, 0.2, 0.28); },
      block: () => { noise('highpass', 2000, 1200, 0.06, 0.3); tone('square', 330, 190, 0.09, 0.16); },
      boom: () => { noise('lowpass', 2600, 70, 0.9, 1); tone('sine', 110, 26, 0.7, 0.8); noise('bandpass', 700, 200, 1.1, 0.2, 0.15); },
      snap: () => { noise('highpass', 2500, 1500, 0.05, 0.5); tone('square', 900, 260, 0.09, 0.22); tone('triangle', 1500, 1300, 0.2, 0.15, 0.03); },
      grab: () => { noise('lowpass', 700, 260, 0.3, 0.6, 0, 0.05); tone('sine', 120, 210, 0.28, 0.35, 0, 0.05); },
      horn: () => { for (const [f, l] of [[147, 0.16], [220, 0.1], [294, 0.05]]) tone('sawtooth', f, f * 0.98, 1.6, l, 0, 0.25); },
      engine: () => { for (let i = 0; i < 9; i++) tone('sawtooth', 62 + i * 3, 48 + i * 3, 0.12, 0.2, i * 0.11, 0.02); noise('lowpass', 320, 220, 1, 0.3, 0, 0.1); },
      parry: () => { tone('triangle', 1900, 1750, 0.45, 0.35); tone('sine', 2850, 2800, 0.3, 0.16); noise('highpass', 4000, 3000, 0.04, 0.3); },
      clash: () => { tone('triangle', 1250, 1100, 0.25, 0.3); tone('square', 1720, 1600, 0.12, 0.07); noise('highpass', 3000, 2000, 0.05, 0.3); },
      broken: () => { noise('lowpass', 2600, 250, 0.3, 0.6); tone('sawtooth', 420, 70, 0.3, 0.25); },
      empty: () => { tone('square', 900, 700, 0.02, 0.12); tone('square', 600, 500, 0.02, 0.12, 0.06); },
      roll: () => noise('lowpass', 500, 180, 0.24, 0.4, 0, 0.06),
      death: () => { tone('sine', 190, 42, 0.55, 0.5); noise('lowpass', 600, 90, 0.35, 0.5, 0.08); },
      toll: () => { for (const [f, l] of [[98, 0.4], [196, 0.18], [233, 0.12], [294, 0.07]]) tone('sine', f, f * 0.995, 2.6, l, 0, 0.01); },
      bow: () => { tone('triangle', 260, 120, 0.12, 0.35); noise('bandpass', 2400, 900, 0.14, 0.25, 0.02); },
      pistol: () => { noise('lowpass', 5200, 300, 0.2, 0.8); tone('square', 210, 50, 0.1, 0.3); },
      shotgun: () => { noise('lowpass', 3800, 160, 0.38, 1); tone('sine', 130, 34, 0.3, 0.7); },
      rifle: () => { noise('lowpass', 7500, 260, 0.28, 0.9); tone('sawtooth', 320, 45, 0.13, 0.35); noise('bandpass', 900, 300, 0.5, 0.12, 0.12); },
      pickup: () => { tone('triangle', 520, 540, 0.07, 0.22); tone('triangle', 780, 800, 0.1, 0.22, 0.06); },
      key: () => { [880, 1175, 1568, 2093].forEach((f, i) => tone('sine', f, f, 0.5, 0.17, i * 0.08)); },
      eat: () => { for (const t of [0, 0.13, 0.27]) noise('bandpass', 1400, 700, 0.06, 0.5, t, 0.004, 2); },
      drink: () => { for (const t of [0, 0.16, 0.32]) tone('sine', 260, 520, 0.09, 0.25, t, 0.02); },
      door: () => { noise('lowpass', 420, 110, 0.2, 0.7); tone('sine', 95, 60, 0.18, 0.4); tone('sawtooth', 210, 260, 0.16, 0.03, 0.1, 0.04); },
      page: () => { noise('highpass', 2600, 4200, 0.13, 0.16, 0, 0.04); noise('highpass', 3600, 2200, 0.1, 0.12, 0.15, 0.03); },
      talk: () => tone('triangle', 230, 205, 0.06, 0.2),
      infected: () => { tone('sawtooth', 130, 98, 0.8, 0.2, 0, 0.05); tone('sawtooth', 138, 92, 0.8, 0.2, 0, 0.05); },
      cure: () => [392, 494, 587].forEach((f, i) => tone('sine', f, f, 0.35, 0.2, i * 0.09, 0.02)),
      mad: () => { for (const f of [146, 155, 207, 220]) tone('sawtooth', f, f * 0.7, 2.2, 0.09, 0, 0.5); noise('bandpass', 300, 1800, 2, 0.12, 0, 0.8, 4); },
      gate: () => { tone('sawtooth', 240, 36, 1.8, 0.2, 0, 0.1); tone('sine', 480, 60, 1.6, 0.25, 0, 0.1); },
      blast: () => { noise('lowpass', 2600, 50, 1.3, 1); tone('sine', 85, 24, 1.1, 0.9); },
      step: () => noise('lowpass', 520, 210, 0.045, 0.13),
      heart: () => { tone('sine', 62, 44, 0.12, 0.6); tone('sine', 56, 40, 0.14, 0.45, 0.2); },
      torch: () => noise('bandpass', 500, 1500, 0.45, 0.4, 0, 0.12),
      bell: () => { for (const [f, l] of [[523, 0.14], [784, 0.08], [1046, 0.05]]) tone('sine', f, f, 1.6, l, 0, 0.01); },
    };
    sounds[id]();
  }
}
