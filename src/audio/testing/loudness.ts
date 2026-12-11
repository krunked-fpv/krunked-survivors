/** Offline loudness and tone measurements for headless tests (never imported by the app). */
import { PCM_RATE } from '../dsp.ts';

const toDb = (power: number): number => 10 * Math.log10(Math.max(1e-12, power));

/** IEC 61672 A-weighting as a power ratio: how much of a frequency the ear actually registers. */
function aWeight(hz: number): number {
  const f2 = hz * hz;
  const amp = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return (amp * 1.2589) ** 2;
}

/** Hann-windowed power per bin, bins `1..size/2`. */
function powerSpectrum(pcm: Float32Array, at: number, size: number): Float64Array {
  const bins = new Float64Array(size / 2);
  const frame = Float64Array.from({ length: size }, (_, i) => (pcm[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1))));
  for (let k = 1; k <= bins.length; k += 1) {
    const step = (2 * Math.PI * k) / size;
    const coeff = 2 * Math.cos(step);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < size; i += 1) {
      const s0 = frame[i]! + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    bins[k - 1] = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  }
  return bins;
}

const FRAME = 1024;
const binHz = (index: number): number => ((index + 1) * PCM_RATE) / FRAME;

function bandPower(bins: Float64Array, weight: (hz: number, index: number) => number): number {
  let sum = 0;
  for (let i = 0; i < bins.length; i += 1) sum += bins[i]! * weight(binHz(i), i);
  return sum;
}

export interface CueLevel {
  /** RMS of the loudest 50 ms, in dBFS after the cue's gain. */
  readonly rmsDb: number;
  /** The same moment weighted by what the ear hears. */
  readonly heardDb: number;
}

/** How loud a rendered cue gets at its loudest moment. */
export function cueLevel(pcm: Float32Array, gain: number): CueLevel {
  const win = Math.round(0.05 * PCM_RATE);
  let best = 0;
  let at = 0;
  for (let s = 0; s < Math.max(1, pcm.length - win / 2); s += 160) {
    let e = 0;
    for (let i = 0; i < win; i += 1) e += (pcm[s + i] ?? 0) ** 2;
    if (e > best) {
      best = e;
      at = s;
    }
  }
  const bins = powerSpectrum(pcm, at, FRAME);
  const heard = bandPower(bins, aWeight) / Math.max(1e-12, bandPower(bins, () => 1));
  const power = (best / win) * gain * gain;
  return { rmsDb: toDb(power), heardDb: toDb(power * heard) };
}

/**
 * Largest share of any audible frame held by three neighbouring bins above 600 Hz.
 * Breath and noise stay low; a whistle, chirp, or siren approaches 1.
 */
export function whistleShare(pcm: Float32Array): number {
  const frames: Float64Array[] = [];
  for (let s = 0; s < Math.max(1, pcm.length - FRAME / 2); s += FRAME / 2) frames.push(powerSpectrum(pcm, s, FRAME));
  const totals = frames.map((bins) => bandPower(bins, () => 1));
  const floor = Math.max(...totals) * 0.01;
  let worst = 0;
  frames.forEach((bins, f) => {
    if (totals[f]! < floor) return;
    for (let i = 0; i + 2 < bins.length; i += 1) {
      if (binHz(i) < 600) continue;
      worst = Math.max(worst, (bins[i]! + bins[i + 1]! + bins[i + 2]!) / totals[f]!);
    }
  });
  return worst;
}

/** Energy (per unit gain) between two frequencies over `[fromSec, toSec]`. */
export function bandEnergy(pcm: Float32Array, loHz: number, hiHz: number, fromSec = 0, toSec = Number.POSITIVE_INFINITY): number {
  let sum = 0;
  const end = Math.min(pcm.length, toSec * PCM_RATE);
  for (let s = Math.round(fromSec * PCM_RATE); s < end; s += FRAME) {
    sum += bandPower(powerSpectrum(pcm, s, FRAME), (hz) => (hz >= loHz && hz < hiHz ? 1 : 0));
  }
  return sum;
}
