/**
 * Per-trigger variation, so nothing that repeats in combat ever sounds like a
 * loop: pitch that never lands twice, rotating takes, and weapon casts that sink
 * into the background the longer they tick along.
 */

/** Weapon casts play up to this far above or below their recorded pitch. */
export const CAST_PITCH_SPREAD = 0.14;
/** Consecutive plays differ by at least this share of the cue's pitch spread. */
const MIN_STEP_SHARE = 0.25;
const CAST_GAIN_SPREAD_DB = 2;
const CAST_CUTOFF_HZ = 2400;
/** Cast brightness wanders this many octaves either side of `CAST_CUTOFF_HZ`. */
const CAST_CUTOFF_OCTAVES = 0.6;

/** Gain for the 1st, 2nd, 3rd... back-to-back cast of one weapon; the last value holds. */
export const CAST_STREAK_GAIN: readonly number[] = [1, 1, 0.7, 0.62, 0.55];
/** A lull this long ends the streak; just past the slowest weapon's 4.5 s cooldown. */
const CAST_STREAK_RESET_SEC = 5;
/** With no hit landed for this long, a steady loop is ticking at nothing... */
export const WHIFF_AFTER_SEC = 1.2;
/** ...so it drops by this much again. */
export const WHIFF_GAIN = 0.5;

export interface CastVoicing {
  readonly rate: number;
  readonly gain: number;
  readonly cutoffHz: number;
}

export class CueFeel {
  private readonly random: () => number;
  private readonly lastRate = new Map<string, number>();
  private readonly lastPick = new Map<string, number>();
  private readonly streaks = new Map<string, { count: number; lastSec: number }>();
  private lastLandedSec = Number.NEGATIVE_INFINITY;

  constructor(random: () => number) {
    this.random = random;
  }

  /** Call whenever something gets hit, whether or not the hit was audible. */
  landed(nowSec: number): void {
    this.lastLandedSec = nowSec;
  }

  /** Playback rate within `1 +/- spread`, always a clear step away from the last one for `key`. */
  rate(key: string, spread: number): number {
    const step = spread * MIN_STEP_SHARE;
    const last = this.lastRate.get(key);
    let rate = 1 + this.swing() * spread;
    if (last !== undefined && Math.abs(rate - last) < step) rate = last > 1 ? last - step : last + step;
    this.lastRate.set(key, rate);
    return rate;
  }

  /** Index below `count`, never the same twice running (unless there is only one). */
  pick(key: string, count: number): number {
    let index = Math.min(count - 1, Math.floor(this.random() * count));
    if (index === this.lastPick.get(key)) index = (index + 1) % count;
    this.lastPick.set(key, index);
    return index;
  }

  cast(weapon: string, nowSec: number): CastVoicing {
    const prev = this.streaks.get(weapon);
    const count = prev && nowSec - prev.lastSec <= CAST_STREAK_RESET_SEC ? prev.count + 1 : 0;
    this.streaks.set(weapon, { count, lastSec: nowSec });
    let gain = CAST_STREAK_GAIN[Math.min(count, CAST_STREAK_GAIN.length - 1)]!;
    if (gain < 1 && nowSec - this.lastLandedSec > WHIFF_AFTER_SEC) gain *= WHIFF_GAIN;
    return {
      rate: this.rate(weapon, CAST_PITCH_SPREAD),
      gain: gain * Math.pow(10, (this.swing() * CAST_GAIN_SPREAD_DB) / 20),
      cutoffHz: CAST_CUTOFF_HZ * Math.pow(2, this.swing() * CAST_CUTOFF_OCTAVES),
    };
  }

  private swing(): number {
    return this.random() * 2 - 1;
  }
}
