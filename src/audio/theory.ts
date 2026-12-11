/** Pure tuning helpers: no Web Audio, fully unit-testable in headless Node. */

const PITCH_CLASS: Readonly<Record<string, number>> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

const CHORD_INTERVALS: Readonly<Record<string, readonly number[]>> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim: [0, 3, 6],
};

export const STEPS_PER_BAR = 16;

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function semitonesToRate(semitones: number): number {
  return Math.pow(2, semitones / 12);
}

export function noteToMidi(note: string): number {
  const match = /^([A-G][#b]?)(-?\d)$/.exec(note);
  const pc = match ? PITCH_CLASS[match[1]!] : undefined;
  if (!match || pc === undefined) {
    throw new Error(`Unknown note "${note}"`);
  }
  return (Number(match[2]) + 1) * 12 + pc;
}

/** Ascending tones of a chord symbol, starting from the lowest root at or above `floorMidi`. */
export function chordTones(symbol: string, floorMidi: number, count: number): number[] {
  const match = /^([A-G][#b]?)(m7b5|dim|m|7|)$/.exec(symbol);
  const rootPc = match ? PITCH_CLASS[match[1]!] : undefined;
  const intervals = match ? CHORD_INTERVALS[match[2]!] : undefined;
  if (rootPc === undefined || !intervals) {
    throw new Error(`Unknown chord "${symbol}"`);
  }
  const root = floorMidi + ((((rootPc - floorMidi) % 12) + 12) % 12);
  return Array.from(
    { length: count },
    (_, i) => root + intervals[i % intervals.length]! + 12 * Math.floor(i / intervals.length),
  );
}

export interface MelodyNote {
  readonly step: number;
  readonly midi: number;
  readonly len: number;
}

/** Parses `"D5:6 F5:2 -:8 | ..."` (note:sixteenths, `-` rests, `|` bar lines). */
export function parseMelody(source: string): MelodyNote[] {
  const notes: MelodyNote[] = [];
  source.split('|').forEach((bar, barIndex) => {
    let cursor = 0;
    for (const token of bar.trim().split(/\s+/)) {
      const [name = '', lenText = ''] = token.split(':');
      const len = Number(lenText);
      if (name !== '-') {
        notes.push({ step: barIndex * STEPS_PER_BAR + cursor, midi: noteToMidi(name), len });
      }
      cursor += len;
    }
    if (cursor !== STEPS_PER_BAR) {
      throw new Error(`Melody bar ${barIndex + 1} spans ${cursor} steps, expected ${STEPS_PER_BAR}`);
    }
  });
  return notes;
}

/** Warm minor-pentatonic rungs (capped at +7 semitones) climbed gently by rapid gem pickups. */
export const XP_LADDER_SEMITONES: readonly number[] = [0, 3, 5, 7];
export const XP_LADDER_RESET_SEC = 0.35;
const XP_SHIMMER_SEMITONES: readonly number[] = [5, 7, 3];

/** Back-to-back multi-kills climb an octave of the same scale, then idle around its top. */
const MULTI_KILL_SEMITONES: readonly number[] = [0, 3, 5, 7, 10, 12];
const MULTI_KILL_SHIMMER_SEMITONES: readonly number[] = [7, 10, 5];
const MULTI_KILL_RESET_SEC = 1.6;

export interface LadderRung {
  readonly semitones: number;
  /** Past the top rung: callers play these softer. */
  readonly shimmer: boolean;
}

/** Climbs one rung per quick repeat, then circles the shimmer rungs until a lull resets it. */
class PitchLadder {
  private count = 0;
  private lastSec = Number.NEGATIVE_INFINITY;
  private readonly rungs: readonly number[];
  private readonly shimmer: readonly number[];
  private readonly resetSec: number;

  constructor(rungs: readonly number[], shimmer: readonly number[], resetSec: number) {
    this.rungs = rungs;
    this.shimmer = shimmer;
    this.resetSec = resetSec;
  }

  /** Extends the streak without climbing (pickup heard during the chime cooldown). */
  touch(nowSec: number): void {
    if (nowSec - this.lastSec > this.resetSec) {
      this.count = 0;
    }
    this.lastSec = nowSec;
  }

  next(nowSec: number): LadderRung {
    this.touch(nowSec);
    const index = this.count;
    this.count += 1;
    const rung = this.rungs[index];
    if (rung !== undefined) {
      return { semitones: rung, shimmer: false };
    }
    const spin = (index - this.rungs.length) % this.shimmer.length;
    return { semitones: this.shimmer[spin]!, shimmer: true };
  }
}

export class XpLadder extends PitchLadder {
  constructor() {
    super(XP_LADDER_SEMITONES, XP_SHIMMER_SEMITONES, XP_LADDER_RESET_SEC);
  }
}

export class MultiKillLadder extends PitchLadder {
  constructor() {
    super(MULTI_KILL_SEMITONES, MULTI_KILL_SHIMMER_SEMITONES, MULTI_KILL_RESET_SEC);
  }
}
