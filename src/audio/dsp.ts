/**
 * Tiny offline PCM synthesizer. Every effect is rendered once into a Float32Array
 * (pure math, no Web Audio) and then played as a single buffer source, which keeps
 * dense hordes cheap on iPhone Safari and Tesla Chromium.
 */
import { midiToHz } from './theory.ts';

export const PCM_RATE = 32000;

const TABLE_SIZE = 2048;

/** Harmonic recipes (amplitude per partial). Band-limited by construction: no raw square/saw buzz. */
export const HARMONICS = {
  sine: [1],
  warm: [1, 0.42, 0.2, 0.1, 0.05],
  reed: [1, 0.1, 0.5, 0.08, 0.26, 0.05, 0.12],
  brass: [1, 0.85, 0.7, 0.55, 0.42, 0.3, 0.22, 0.15, 0.1],
  organ: [1, 0.55, 0.3, 0.35, 0.02, 0.18, 0.01, 0.12],
  glass: [1, 0.12, 0.3, 0.02, 0.08],
  harpsi: [1, 0.72, 0.56, 0.48, 0.4, 0.34, 0.28, 0.22, 0.17, 0.13, 0.1, 0.08],
  bass: [1, 0.55, 0.34, 0.2, 0.13, 0.08, 0.05],
} as const;

export type WaveName = keyof typeof HARMONICS;

const tables = new Map<WaveName, Float32Array>();

function waveTable(name: WaveName): Float32Array {
  const cached = tables.get(name);
  if (cached) return cached;
  const table = new Float32Array(TABLE_SIZE + 1);
  let peak = 0;
  for (let i = 0; i < TABLE_SIZE; i += 1) {
    let v = 0;
    HARMONICS[name].forEach((amp, h) => {
      v += amp * Math.sin((2 * Math.PI * (h + 1) * i) / TABLE_SIZE);
    });
    table[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < TABLE_SIZE; i += 1) table[i] = table[i]! / peak;
  table[TABLE_SIZE] = table[0]!;
  tables.set(name, table);
  return table;
}

export interface LayerSpec {
  readonly at?: number;
  readonly dur: number;
  readonly gain: number;
  readonly attack?: number;
  /** Exponential decay time constant after the attack; omit to sustain. */
  readonly tau?: number;
  readonly release?: number;
  readonly filter?: 'lp' | 'hp' | 'bp';
  readonly cutoff?: number;
  readonly cutoffEnd?: number;
  readonly q?: number;
  /** Amplitude tremolo `[hz, depth 0..1]`. */
  readonly trem?: readonly [number, number];
}

export interface ToneSpec extends LayerSpec {
  readonly wave?: WaveName;
  readonly hz: number;
  readonly hzEnd?: number;
  readonly glide?: number;
  /** Adds a second voice detuned by this many cents for width. */
  readonly detune?: number;
  readonly vibrato?: readonly [number, number];
}

/**
 * Layers are queued and rendered one `step()` at a time so multi-second fanfares
 * can be pre-warmed across idle slices without ever hitching a frame.
 */
export class Pcm {
  readonly data: Float32Array;
  private readonly queue: (() => void)[] = [];
  private cursor = 0;
  private noiseSeed = 0x2f6e2b1;

  constructor(seconds: number) {
    this.data = new Float32Array(Math.ceil(seconds * PCM_RATE));
  }

  tone(spec: ToneSpec): this {
    const voices = spec.detune ? [-spec.detune / 2, spec.detune / 2] : [0];
    for (const cents of voices) this.queue.push(() => {
      const table = waveTable(spec.wave ?? 'sine');
      const hz0 = spec.hz * Math.pow(2, cents / 1200);
      const ratio = (spec.hzEnd ?? spec.hz) / spec.hz;
      const glide = spec.glide ?? spec.dur;
      let phase = cents > 0 ? 0.31 : 0;
      let inc = 0;
      this.layer(spec, spec.gain / voices.length, (i, t) => {
        // Pitch is updated at control rate; phase stays sample-accurate
        if ((i & 15) === 0) {
          let hz = ratio === 1 ? hz0 : hz0 * Math.pow(ratio, Math.min(1, t / glide));
          if (spec.vibrato) hz *= Math.pow(2, (Math.sin(2 * Math.PI * spec.vibrato[0] * t) * spec.vibrato[1]) / 1200);
          inc = hz / PCM_RATE;
        }
        phase += inc;
        phase -= Math.floor(phase);
        const x = phase * TABLE_SIZE;
        const k = x | 0;
        const a = table[k]!;
        return a + (table[k + 1]! - a) * (x - k);
      });
    });
    return this;
  }

  noise(spec: LayerSpec): this {
    this.noiseSeed = (Math.imul(this.noiseSeed, 1664525) + 1013904223) | 0;
    let s = this.noiseSeed || 1;
    this.queue.push(() =>
      this.layer(spec, spec.gain, () => {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        return s / 0x80000000;
      }),
    );
    return this;
  }

  /** Inharmonic struck-glass / bell partials. */
  bell(at: number, hz: number, gain: number, tau: number): this {
    const partials: readonly (readonly [number, number, number])[] = [
      [1, 1, 1],
      [2, 0.32, 0.62],
      [2.76, 0.2, 0.36],
      [5.4, 0.06, 0.16],
    ];
    for (const [ratio, amp, decay] of partials) {
      if (hz * ratio > PCM_RATE * 0.45) continue;
      const t = tau * decay;
      this.tone({ at, dur: t * 6, hz: hz * ratio, gain: gain * amp, attack: 0.0015, tau: t });
    }
    return this;
  }

  /** Brass + organ chord stab with a filter bloom, the core of every fanfare. */
  chord(at: number, dur: number, midis: readonly number[], gain: number, bright = 3200): this {
    const each = gain / Math.sqrt(midis.length);
    for (const midi of midis) {
      const hz = midiToHz(midi);
      this.tone({ at, dur, wave: 'brass', hz, detune: 9, gain: each, attack: 0.018, tau: dur * 0.7, release: dur * 0.25, filter: 'lp', cutoff: bright, cutoffEnd: bright * 0.4, q: 0.8 });
      this.tone({ at, dur, wave: 'organ', hz, gain: each * 0.4, attack: 0.04, tau: dur * 0.8, release: dur * 0.25 });
    }
    return this;
  }

  /** Renders the next queued layer; returns `false` once everything is mixed. */
  step(): boolean {
    const job = this.queue[this.cursor];
    if (!job) return false;
    this.cursor += 1;
    job();
    return true;
  }

  /** Damped feedback echo baked into the sample (zero runtime reverb cost). */
  echo(timeSec: number, feedback: number, mix: number): this {
    this.queue.push(() => {
      const d = Math.round(timeSec * PCM_RATE);
      const line = new Float32Array(d);
      let lp = 0;
      for (let i = 0; i < this.data.length; i += 1) {
        const slot = i % d;
        lp += (line[slot]! - lp) * 0.45;
        const dry = this.data[i]!;
        line[slot] = dry + lp * feedback;
        this.data[i] = dry + lp * mix;
      }
    });
    return this;
  }

  /** Warm saturation, peak normalization, and click-free edges. */
  finish(drive = 1.2): Float32Array {
    while (this.step()) {
      // Mix any layers an incremental pre-warm has not reached yet
    }
    let peak = 1e-6;
    for (const x of this.data) peak = Math.max(peak, Math.abs(x));
    const norm = Math.tanh(drive);
    const fade = Math.min(this.data.length, Math.round(0.012 * PCM_RATE));
    for (let i = 0; i < this.data.length; i += 1) {
      const edge = Math.min(1, (this.data.length - 1 - i) / fade);
      this.data[i] = (Math.tanh((this.data[i]! / peak) * drive) / norm) * 0.92 * edge;
    }
    return this.data;
  }

  private layer(spec: LayerSpec, gain: number, sample: (i: number, t: number) => number): void {
    const start = Math.round((spec.at ?? 0) * PCM_RATE);
    const n = Math.min(Math.round(spec.dur * PCM_RATE), this.data.length - start);
    const attack = spec.attack ?? 0.002;
    const release = Math.max(0.004, spec.release ?? Math.min(0.02, spec.dur * 0.25));
    const decay = spec.tau ? Math.exp(-1 / (spec.tau * PCM_RATE)) : 1;
    let level = 1;
    let ic1 = 0;
    let ic2 = 0;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;
    const k = 1 / (spec.q ?? 0.71);
    const c0 = spec.cutoff ?? 1000;
    const cRatio = (spec.cutoffEnd ?? c0) / c0;
    for (let i = 0; i < n; i += 1) {
      const t = i / PCM_RATE;
      let x = sample(i, t);
      if (spec.filter) {
        if ((i & 31) === 0) {
          // Topology-preserving SVF: stable under fast cutoff sweeps
          const fc = Math.min(PCM_RATE * 0.45, c0 * Math.pow(cRatio, t / spec.dur));
          const g = Math.tan((Math.PI * fc) / PCM_RATE);
          a1 = 1 / (1 + g * (g + k));
          a2 = g * a1;
          a3 = g * a2;
        }
        const v3 = x - ic2;
        const v1 = a1 * ic1 + a2 * v3;
        const v2 = ic2 + a2 * ic1 + a3 * v3;
        ic1 = 2 * v1 - ic1;
        ic2 = 2 * v2 - ic2;
        x = spec.filter === 'lp' ? v2 : spec.filter === 'bp' ? v1 * k : x - k * v1 - v2;
      }
      let env = gain;
      if (t < attack) env *= t / attack;
      else {
        env *= level;
        level *= decay;
      }
      const left = (n - i) / PCM_RATE;
      if (left < release) env *= left / release;
      if (spec.trem) env *= 1 - spec.trem[1] * (0.5 + 0.5 * Math.cos(2 * Math.PI * spec.trem[0] * t));
      this.data[start + i] = this.data[start + i]! + x * env;
    }
  }
}
