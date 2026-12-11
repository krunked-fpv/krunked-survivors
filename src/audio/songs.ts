/**
 * Original procedural scores for the three biomes. Pure data: each song compiles
 * to per-sixteenth note tables (base + boss intensity layer) consumed by `MusicPlayer`.
 *
 * House style is slow, dark synth: half-time drums, a low bass pulse, held minor pads that breathe on
 * the beat, and a lead that never hurries. Nothing in a base layer plays above A4.
 */
import type { BiomeId } from '../sim/biomes.ts';
import { STEPS_PER_BAR, chordTones, noteToMidi, parseMelody } from './theory.ts';

export type MelodicInstrument = 'bass' | 'pad' | 'pulse' | 'toll' | 'lead' | 'stab' | 'drone';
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
const PAD_FLOOR = 43;
const PULSE_FLOOR = 45;
const TOLL_FLOOR = 55;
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

  /** Holds the bar's triad. */
  pad(bar: number, vel: number): void {
    for (const midi of chordTones(this.chord(bar), PAD_FLOOR, 3)) {
      this.add('base', bar, 0, 'pad', midi, STEPS_PER_BAR, vel);
    }
  }

  /** One distant low bell on the chord root. */
  toll(bar: number, step: number, vel: number): void {
    const [root = TOLL_FLOOR] = chordTones(this.chord(bar), TOLL_FLOOR, 1);
    this.add('base', bar, step, 'toll', root, 8, vel);
  }

  melody(source: string, startBar: number, fromBar: number, toBar: number, inst: MelodicInstrument, vel: number): void {
    for (const n of parseMelody(source)) {
      const bar = Math.floor(n.step / STEPS_PER_BAR);
      if (bar < fromBar || bar >= toBar) continue;
      this.add('base', startBar + bar, n.step % STEPS_PER_BAR, inst, n.midi, n.len, vel);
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
// Stage 1 — D minor, 132 BPM: syncopated bass under a slow, sighing lead
// ---------------------------------------------------------------------------
const ASHWOOD_THEME = `
  -:16 | D4:16 | -:16 | F4:8 E4:8 | -:16 | D4:16 | -:16 | D4:8 Bb3:8 |
  A3:16 | -:16 | F4:16 | E4:8 D4:8 | Eb4:16 | -:8 G4:8 | E4:16 | C4:8 A3:8`;

function buildAshwood(): SongDef {
  const b = new SongBuilder('Dm Dm Dm Dm Bb Bb Gm Gm Dm Dm Dm Dm Eb Eb Am Am');
  for (let bar = 0; bar < SONG_BARS; bar += 1) {
    const second = bar >= FORM_BARS;
    const breakdown = second && bar < FORM_BARS + 4;
    b.pad(bar, 0.85);
    b.bass(bar, breakdown ? 'R.....R.R.....R.' : 'R..R..R...R.R...', 0.9, 2);
    b.arp(bar, 'pulse', second ? '0..1..2...1..2..' : '0...1...2...1...', PULSE_FLOOR, breakdown ? 0.5 : 0.7, 2);
    if (bar % 4 === 2) b.toll(bar, 8, 0.7);
    b.drum(bar, 'hat', '..o...o...o...o.');
    if (breakdown) {
      b.drum(bar, 'kick', 'x...............');
    } else {
      b.drum(bar, 'kick', bar % 2 === 0 ? 'X.....x...x.....' : 'X.....x.........');
      b.drum(bar, 'snare', isFill(bar) ? '........X.....o.' : '........X.......');
    }
    if (bar % FORM_BARS === 0) b.drum(bar, 'crash', 'o');
    b.bossOstinato(bar, bar % 4 === 3 ? '0.0.1.0.3.1.6.5.' : '0.0.1.0.0.0.1.0.', 50, 0.85);
    b.drum(bar, 'tom', 'x.ox..xox.ox.xxX', 'boss');
    b.bossDrone(bar, 38, 0.7);
  }
  b.melody(ASHWOOD_THEME, 0, 8, 16, 'lead', 0.7);
  b.melody(ASHWOOD_THEME, FORM_BARS, 0, 16, 'lead', 0.75);
  return b.build('ashwood_courtyard', 'Moonlit Vigil', 132, 'D5');
}

// ---------------------------------------------------------------------------
// Stage 2 — C minor, 124 BPM: heartbeat kick, eighth-note pulse bass, tolling bell
// ---------------------------------------------------------------------------
const SANCTUM_THEME = `
  -:16 | G4:16 | -:16 | Eb4:8 D4:8 | C4:16 | -:16 | Ab4:16 | F4:16 |
  -:16 | Eb4:16 | Db4:16 | -:8 F4:8 | Ab4:16 | G4:8 F4:8 | D4:16 | -:16`;

function buildSanctum(): SongDef {
  const b = new SongBuilder('Cm Cm Cm Cm Ab Ab Fm Fm Cm Cm Db Db Fm Fm Gm Gm');
  for (let bar = 0; bar < SONG_BARS; bar += 1) {
    const second = bar >= FORM_BARS;
    const hushed = !second && bar < 4;
    b.pad(bar, 1);
    b.bass(bar, isFill(bar) ? 'R.R.R.R.R.5.R.R.' : 'R.R.R.R.R.R.R.R.', 0.75, 1.4);
    b.drum(bar, 'kick', hushed ? 'X..x............' : 'X..x....X..o....');
    if (!hushed) {
      b.drum(bar, 'snare', isFill(bar) ? '........x.....o.' : '........x.......');
      b.drum(bar, 'hat', second ? '..o...o...o...o.' : '......o.......o.');
    }
    if (second) b.arp(bar, 'pulse', '0.....1...2.....', PULSE_FLOOR, 0.5, 2);
    if (bar % 2 === 0) b.toll(bar, 0, 0.8);
    if (bar % FORM_BARS === 0) b.drum(bar, 'crash', 'o');
    b.drum(bar, 'tom', bar % 2 === 0 ? 'X..x..x.X..x..x.' : 'X..x..x.x.x.xxXx', 'boss');
    b.bossOstinato(bar, bar % 4 === 3 ? '0..0..1.0..6..5.' : '0..0..1.0..0..1.', 48, 0.9);
    b.drum(bar, 'hat', '....x.......x...', 'boss');
    b.bossDrone(bar, 36, 0.8);
  }
  b.melody(SANCTUM_THEME, 0, 4, 16, 'lead', 0.65);
  b.melody(SANCTUM_THEME, FORM_BARS, 0, 16, 'lead', 0.75);
  return b.build('ember_sanctum', 'Ember Choir', 124, 'C5');
}

// ---------------------------------------------------------------------------
// Stage 3 — E minor, 140 BPM: muted gallop over half-time drums
// ---------------------------------------------------------------------------
const MOOR_THEME = `
  E4:16 | -:16 | G4:8 F#4:8 | E4:16 | -:16 | E4:8 G4:8 | A4:16 | -:16 |
  B3:16 | -:8 E4:8 | F4:16 | A4:8 G4:8 | E4:16 | C4:16 | D4:8 F#4:8 | B3:16`;

function buildMoor(): SongDef {
  const b = new SongBuilder('Em Em Em Em C C Am Am Em Em F F Am Am Bm Bm');
  for (let bar = 0; bar < SONG_BARS; bar += 1) {
    const second = bar >= FORM_BARS;
    const ride = second && bar < FORM_BARS + 4;
    b.pad(bar, 0.85);
    b.bass(bar, isFill(bar) ? 'R.RRR.RRR.RR5.R.' : 'R.RRR.RRR.RRR.R.', 0.8, 0.9);
    b.drum(bar, 'hat', '..o...o...o...o.');
    b.drum(bar, 'kick', ride ? 'X...............' : 'X.......x.x.....');
    if (!ride) b.drum(bar, 'snare', isFill(bar) ? '........X.....oo' : '........X.......');
    if (second) b.arp(bar, 'pulse', '....1.......2...', PULSE_FLOOR, 0.6, 2);
    if (bar % 4 === 0) b.toll(bar, 0, 0.7);
    if (bar % FORM_BARS === 0) b.drum(bar, 'crash', 'o');
    b.bossOstinato(bar, bar % 4 === 3 ? '0.001.003.006.55' : '0.000.001.000.11', 52, 0.82);
    b.drum(bar, 'tom', 'x.xxx.xxx.xxX.XX', 'boss');
    b.bossDrone(bar, 40, 0.7);
  }
  b.melody(MOOR_THEME, 0, 4, 16, 'lead', 0.7);
  b.melody(MOOR_THEME, FORM_BARS, 0, 16, 'lead', 0.75);
  return b.build('dusk_iron_moor', 'Iron Gallop', 140, 'E5');
}

export const SONGS: Readonly<Record<BiomeId, SongDef>> = {
  ashwood_courtyard: buildAshwood(),
  ember_sanctum: buildSanctum(),
  dusk_iron_moor: buildMoor(),
};
