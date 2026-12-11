/**
 * Original procedural scores for the three biomes. Pure data: each song compiles
 * to per-sixteenth note tables (base + boss intensity layer) consumed by `MusicPlayer`.
 */
import type { BiomeId } from '../sim/biomes.ts';
import { STEPS_PER_BAR, chordTones, noteToMidi, parseMelody } from './theory.ts';

export type MelodicInstrument = 'bass' | 'harpsi' | 'bell' | 'organ' | 'lead' | 'stab' | 'drone';
export type DrumId = 'kick' | 'snare' | 'hat' | 'tom' | 'crash';
export type InstrumentId = MelodicInstrument | DrumId;

export interface NoteEvent {
  readonly inst: InstrumentId;
  readonly midi: number;
  /** Duration in sixteenth steps. */
  readonly len: number;
  readonly vel: number;
}

export interface SongDef {
  readonly id: BiomeId;
  readonly title: string;
  readonly bpm: number;
  /** Tonic pitch used to tune SFX (XP ladder, boss cadence) to the active groove. */
  readonly tonicMidi: number;
  readonly bars: number;
  readonly base: readonly (readonly NoteEvent[])[];
  readonly boss: readonly (readonly NoteEvent[])[];
}

const DRUM_MIDI = 60;
const DRUM_VEL: Readonly<Record<string, number>> = { X: 1, x: 0.68, o: 0.36 };
const BASS_FLOOR = 33;
/** 16-bar progression played as two contrasting passes. */
const FORM_BARS = 16;
const SONG_BARS = FORM_BARS * 2;

type Layer = 'base' | 'boss';

class SongBuilder {
  readonly base: NoteEvent[][] = Array.from({ length: SONG_BARS * STEPS_PER_BAR }, () => []);
  readonly boss: NoteEvent[][] = Array.from({ length: SONG_BARS * STEPS_PER_BAR }, () => []);
  private readonly chords: readonly string[];

  constructor(chords: string) {
    this.chords = chords.trim().split(/\s+/);
    if (this.chords.length !== FORM_BARS) throw new Error(`Expected ${FORM_BARS} chords`);
  }

  private chord(bar: number): string {
    return this.chords[bar % FORM_BARS]!;
  }

  private add(layer: Layer, bar: number, step: number, inst: InstrumentId, midi: number, len: number, vel: number): void {
    this[layer][bar * STEPS_PER_BAR + step]!.push({ inst, midi, len, vel });
  }

  drum(bar: number, inst: DrumId, pattern: string, layer: Layer = 'base'): void {
    for (let s = 0; s < STEPS_PER_BAR; s += 1) {
      const vel = DRUM_VEL[pattern[s] ?? '.'];
      if (vel !== undefined) this.add(layer, bar, s, inst, DRUM_MIDI, 1, vel);
    }
  }

  /** `R` root, `O` octave, `5` fifth, `.` rest. */
  bass(bar: number, pattern: string, vel: number, len: number): void {
    const [root = BASS_FLOOR, , fifth = BASS_FLOOR + 7] = chordTones(this.chord(bar), BASS_FLOOR, 3);
    const pitch: Readonly<Record<string, number>> = { R: root, O: root + 12, '5': fifth };
    for (let s = 0; s < STEPS_PER_BAR; s += 1) {
      const midi = pitch[pattern[s] ?? '.'];
      if (midi !== undefined) this.add('base', bar, s, 'bass', midi, len, s % 4 === 0 ? vel : vel * 0.82);
    }
  }

  /** Digits index ascending chord tones; `.` rests. */
  arp(bar: number, inst: MelodicInstrument, pattern: string, floor: number, vel: number, len: number): void {
    const tones = chordTones(this.chord(bar), floor, 6);
    for (let s = 0; s < STEPS_PER_BAR; s += 1) {
      const midi = tones[Number.parseInt(pattern[s] ?? '', 10)];
      if (midi !== undefined) this.add('base', bar, s, inst, midi, len, s % 4 === 0 ? vel : vel * 0.74);
    }
  }

  pad(bar: number, floor: number, count: number, vel: number): void {
    for (const midi of chordTones(this.chord(bar), floor, count)) {
      this.add('base', bar, 0, 'organ', midi, STEPS_PER_BAR, vel);
    }
  }

  melody(source: string, startBar: number, fromBar: number, toBar: number, inst: MelodicInstrument, vel: number, transpose = 0): void {
    for (const n of parseMelody(source)) {
      const bar = Math.floor(n.step / STEPS_PER_BAR);
      if (bar < fromBar || bar >= toBar) continue;
      this.add('base', startBar + bar, n.step % STEPS_PER_BAR, inst, n.midi + transpose, n.len, vel);
    }
  }

  /** Semitone offsets over a pedal tonic: `0` root, `1` flat-two, `6` tritone, `c` octave. */
  bossOstinato(bar: number, pattern: string, pedalMidi: number, vel: number): void {
    for (let s = 0; s < STEPS_PER_BAR; s += 1) {
      const semis = Number.parseInt(pattern[s] ?? '', 13);
      if (Number.isFinite(semis)) this.add('boss', bar, s, 'stab', pedalMidi + semis, 1.5, s % 4 === 0 ? vel : vel * 0.75);
    }
  }

  bossDrone(bar: number, pedalMidi: number, vel: number): void {
    this.add('boss', bar, 0, 'drone', pedalMidi, STEPS_PER_BAR, vel);
    this.add('boss', bar, 0, 'drone', pedalMidi + (bar % 4 === 3 ? 6 : 7), STEPS_PER_BAR, vel * 0.8);
  }

  build(id: BiomeId, title: string, bpm: number, tonic: string): SongDef {
    return { id, title, bpm, tonicMidi: noteToMidi(tonic), bars: SONG_BARS, base: this.base, boss: this.boss };
  }
}

const isFill = (bar: number): boolean => bar % 8 === 7;

// ---------------------------------------------------------------------------
// Stage 1 — D minor, 132 BPM: driving bass, running harpsichord, bell/lead theme
// ---------------------------------------------------------------------------
const ASHWOOD_THEME = `
  D5:6 F5:2 E5:4 A4:4 | F5:2 E5:2 D5:4 C#5:2 D5:2 E5:4 | F5:6 D5:2 Bb4:4 D5:4 | E5:6 G5:2 E5:4 C5:4 |
  Bb5:4 A5:2 G5:2 D5:8 | A5:4 F5:4 D5:4 F5:4 | G5:4 Eb5:4 Bb4:4 Eb5:4 | E5:4 C#5:4 E5:2 G5:2 A5:4 |
  F5:12 G5:4 | A5:8 F5:4 C5:4 | Bb5:6 A5:2 G5:4 Bb5:4 | A5:12 F5:4 |
  G5:6 Bb5:2 G5:4 Eb5:4 | F5:6 D5:2 F5:4 Bb5:4 | Bb5:4 G5:4 E5:4 G5:4 | A5:6 G5:2 E5:4 C#5:4`;

function buildAshwood(): SongDef {
  const b = new SongBuilder('Dm Dm Bb C Gm Dm Eb A7 Bb F Gm Dm Eb Bb Em7b5 A7');
  for (let bar = 0; bar < SONG_BARS; bar += 1) {
    const second = bar >= FORM_BARS;
    const breakdown = second && bar < FORM_BARS + 4;
    b.bass(bar, breakdown ? 'R.....O.R.....5.' : 'R.RR..O.R.RR.5O.', 0.95, 1.4);
    b.arp(bar, 'harpsi', second ? '0213243120314232' : '0212321202124232', 62, breakdown ? 0.55 : 0.7, 2);
    if (bar % FORM_BARS >= 8) b.pad(bar, 57, 3, 0.4);
    b.drum(bar, 'hat', breakdown ? '..x...x...x...x.' : 'o.X.o.X.o.X.o.Xo');
    if (!breakdown) {
      b.drum(bar, 'kick', bar % 2 === 0 ? 'X...x...X...x.x.' : 'X...x..oX...x...');
      b.drum(bar, 'snare', isFill(bar) ? '....X..o....XxXx' : '....X.......X..o');
    }
    if (bar % 8 === 0) b.drum(bar, 'crash', 'x');
    b.bossOstinato(bar, bar % 4 === 3 ? '0.0.1.0.3.1.6.5.' : '0.0.1.0.0.0.1.0.', 50, 0.85);
    b.drum(bar, 'tom', 'x.ox..xox.ox.xxX', 'boss');
    b.bossDrone(bar, 38, 0.7);
  }
  b.melody(ASHWOOD_THEME, 0, 0, 8, 'bell', 0.85);
  b.melody(ASHWOOD_THEME, 0, 8, 16, 'lead', 0.8);
  b.melody(ASHWOOD_THEME, FORM_BARS, 0, 16, 'lead', 0.72);
  b.melody(ASHWOOD_THEME, FORM_BARS, 8, 16, 'bell', 0.4, 12);
  return b.build('ashwood_courtyard', 'Moonlit Vigil', 132, 'D5');
}

// ---------------------------------------------------------------------------
// Stage 2 — C minor, 124 BPM: cathedral organ, brooding pulse bass, bell answers
// ---------------------------------------------------------------------------
const SANCTUM_BELLS = `
  -:4 G5:3 Eb5:3 C5:6 | -:4 Ab5:3 Eb5:3 C5:6 | -:4 F5:3 Ab5:3 C6:6 | B5:6 G5:4 D5:6 |
  -:4 Eb5:3 G5:3 C6:6 | Bb5:6 G5:4 Eb5:6 | -:4 Ab5:3 F5:3 Db5:6 | D5:4 G5:4 B5:8 |
  C6:6 Ab5:4 F5:6 | Eb6:6 C6:4 G5:6 | F5:3 Ab5:3 Db6:6 C6:4 | C6:8 Ab5:4 Eb5:4 |
  F5:6 G5:2 Ab5:4 C6:4 | G5:8 Eb5:4 C5:4 | D5:4 F5:4 Ab5:4 B5:4 | D6:6 B5:4 G5:6`;

function buildSanctum(): SongDef {
  const b = new SongBuilder('Cm Ab Fm G Cm Eb Db G Fm Cm Db Ab Fm Cm Ddim G');
  for (let bar = 0; bar < SONG_BARS; bar += 1) {
    const second = bar >= FORM_BARS;
    const hushed = !second && bar < 4;
    b.pad(bar, second ? 55 : 52, second && bar % FORM_BARS >= 8 ? 4 : 3, 0.8);
    b.bass(bar, isFill(bar) ? 'R.R.R.R.R.5.R.O.' : 'R.R.R.R.R.R.R.R.', 0.8, 1.2);
    b.drum(bar, 'kick', hushed ? 'X.........x.....' : 'X.....x...X.....');
    if (!hushed) {
      b.drum(bar, 'snare', isFill(bar) ? '........X...x.xx' : '........X.......');
      b.drum(bar, 'hat', second ? 'x.o.x.o.x.o.x.ox' : '..x...x...x...xo');
    }
    if (second) b.arp(bar, 'harpsi', '0.1.2.3.4.3.2.1.', 60, 0.34, 2);
    if (bar % 8 === 0) b.drum(bar, 'crash', 'o');
    b.drum(bar, 'tom', bar % 2 === 0 ? 'X..x..x.X..x..x.' : 'X..x..x.x.x.xxXx', 'boss');
    b.bossOstinato(bar, bar % 4 === 3 ? '0..0..1.0..6..5.' : '0..0..1.0..0..1.', 48, 0.9);
    b.drum(bar, 'hat', 'o.x.o.x.o.x.o.x.', 'boss');
    b.bossDrone(bar, 36, 0.8);
  }
  b.melody(SANCTUM_BELLS, 0, 0, 16, 'bell', 0.9);
  b.melody(SANCTUM_BELLS, FORM_BARS, 0, 16, 'bell', 0.8);
  b.melody(SANCTUM_BELLS, FORM_BARS, 8, 16, 'lead', 0.42, -12);
  return b.build('ember_sanctum', 'Ember Choir', 124, 'C5');
}

// ---------------------------------------------------------------------------
// Stage 3 — E minor, 140 BPM: galloping bass, melancholic lead, sixteenth hats
// ---------------------------------------------------------------------------
const MOOR_THEME = `
  E5:8 G5:4 F#5:4 | B4:8 -:2 D5:2 E5:4 | G5:8 E5:4 C5:4 | A5:6 G5:2 F#5:8 |
  C6:6 B5:2 A5:8 | B5:6 A5:2 G5:4 E5:4 | A5:6 C6:2 A5:4 F5:4 | F#5:6 D#5:2 B4:4 D#5:4 |
  E5:6 G5:2 C6:8 | B5:8 G5:4 D5:4 | C6:4 B5:4 A5:4 E5:4 | G5:12 F#5:4 |
  E5:4 G5:4 C6:4 E6:4 | D6:6 C6:2 A5:4 F#5:4 | C6:6 B5:2 A5:4 C6:4 | B5:8 A5:4 D#5:4`;

function buildMoor(): SongDef {
  const b = new SongBuilder('Em Em C D Am Em F B7 C G Am Em C D Am B7');
  for (let bar = 0; bar < SONG_BARS; bar += 1) {
    const second = bar >= FORM_BARS;
    const ride = second && bar < FORM_BARS + 4;
    b.bass(bar, isFill(bar) ? 'R.RRR.RRR.RR5.OO' : 'R.RRR.RRR.RRR.RO', 0.95, 0.9);
    b.drum(bar, 'hat', 'XoxoXoxoXoxoXoxx');
    b.drum(bar, 'kick', ride ? 'X.......X.......' : 'X..xX..xX..xX.x.');
    if (!ride) b.drum(bar, 'snare', isFill(bar) ? '....X..o..x.XxXX' : '....X..o....X...');
    if (bar % FORM_BARS >= 8) b.pad(bar, 55, 3, 0.42);
    if (second) b.arp(bar, 'harpsi', '..1.2...3.2.1...', 64, 0.5, 2);
    if (bar % 8 === 0) b.drum(bar, 'crash', 'x');
    b.bossOstinato(bar, bar % 4 === 3 ? '0.001.003.006.55' : '0.000.001.000.11', 52, 0.82);
    b.drum(bar, 'tom', 'x.xxx.xxx.xxX.XX', 'boss');
    b.bossDrone(bar, 40, 0.7);
  }
  b.melody(MOOR_THEME, 0, 0, 16, 'lead', 0.85);
  b.melody(MOOR_THEME, FORM_BARS, 4, 16, 'lead', 0.8);
  b.melody(MOOR_THEME, FORM_BARS, 0, 16, 'bell', 0.45);
  return b.build('dusk_iron_moor', 'Iron Gallop', 140, 'E5');
}

export const SONGS: Readonly<Record<BiomeId, SongDef>> = {
  ashwood_courtyard: buildAshwood(),
  ember_sanctum: buildSanctum(),
  dusk_iron_moor: buildMoor(),
};
