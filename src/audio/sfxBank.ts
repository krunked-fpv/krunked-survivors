/**
 * Every effect in the game as a recipe over `Pcm`. `renderSfx()` is pure and
 * deterministic; the engine renders each id once (pre-warmed on idle slices).
 */
import type { SimAudioCue } from '../sim/types.ts';
import { Pcm } from './dsp.ts';
import type { DrumId } from './songs.ts';
import { midiToHz, noteToMidi } from './theory.ts';

export type UiAudioCue =
  | 'ui_hover'
  | 'ui_select'
  | 'ui_back'
  | 'ui_armory_buy'
  | 'ui_armory_refund'
  | 'ui_reroll'
  | 'gameover'
  | 'victory';
export type SfxId = SimAudioCue | UiAudioCue;

export interface SfxSpec {
  readonly seconds: number;
  readonly gain: number;
  readonly cooldownSec: number;
  /** Stretches each cooldown by a random share up to this, so a horde rattles instead of buzzing at one rate. */
  readonly cooldownSpread?: number;
  /** 0 weapon casts, 1 hits, 2 kills/crits/rewards, 3 player-critical/elites/UI, 4 chest/boss/endings. */
  readonly priority: 0 | 1 | 2 | 3 | 4;
  /** Auto-fired weapon cast: background texture, humanized and ducked by `CueFeel`. */
  readonly cast?: boolean;
  /** Random pitch spread in semitones so repeats never machine-gun. */
  readonly jitter?: number;
  /** Retuned from D to the active song's tonic. */
  readonly tuned?: boolean;
  /** Plays at a random one of these semitone offsets instead of `jitter`, so a tuned chime stays in key. */
  readonly rungs?: readonly number[];
  /** Number of alternate takes `build` can render (default 1). */
  readonly variants?: number;
  readonly build: (p: Pcm, variant: number) => void;
}

/** MIDI pitch (D4, 293.7 Hz) the warm XP marimba ticks render at; playback rate moves gently up the ladder. */
export const XP_RENDER_MIDI = 62;
/** Shared minimum retrigger window (70 ms) across all XP gem tiers so magnet vacuums ripple smoothly. */
export const XP_COOLDOWN_SEC = 0.07;
/** Low-pass ceiling baked into rendered XP buffers so highs stay rolled off under ~1.8 kHz at top streak pitch. */
export const XP_LOWPASS_CUTOFF_HZ = 1200;
/** Pitch class (D) that `tuned` effects are authored in. */
export const TUNED_TONIC_MIDI = 74;

const hz = (note: string): number => midiToHz(noteToMidi(note));
const midis = (notes: string): number[] => notes.split(' ').map(noteToMidi);
const XP_HZ = midiToHz(XP_RENDER_MIDI);

/** Accelerating anticipation arpeggio; returns the time at which the payoff should land. */
function anticipation(p: Pcm, notes: string, firstGap: number, lastGap: number): number {
  const list = notes.split(' ');
  let t = 0.01;
  list.forEach((note, i) => {
    const k = i / Math.max(1, list.length - 1);
    p.tone({ at: t, dur: 0.2, wave: 'harpsi', hz: hz(note), gain: 0.3 + 0.25 * k, tau: 0.06, filter: 'lp', cutoff: 2600 + 2200 * k });
    p.bell(t, hz(note) * 2, 0.16 + 0.12 * k, 0.07);
    t += firstGap + (lastGap - firstGap) * k;
  });
  return t;
}

function riser(p: Pcm, dur: number): void {
  p.noise({ dur, gain: 0.2, attack: dur * 0.92, filter: 'bp', cutoff: 500, cutoffEnd: 4200, q: 1.1, trem: [17, 0.6] });
  p.tone({ dur, hz: 60, hzEnd: 240, gain: 0.2, attack: dur * 0.9, wave: 'warm' });
}

function impact(p: Pcm, at: number, gain: number): void {
  p.tone({ at, dur: 0.6, hz: 120, hzEnd: 42, glide: 0.18, gain, tau: 0.16 });
  p.noise({ at, dur: 0.9, gain: gain * 0.3, tau: 0.22, filter: 'hp', cutoff: 3200 });
}

function sparkle(p: Pcm, at: number, notes: string, gap: number, gain: number): void {
  notes.split(' ').forEach((note, i) => p.bell(at + i * gap, hz(note), gain, 0.16));
}

function metal(p: Pcm, at: number, base: number, gain: number, tau: number): void {
  [1, 1.49, 2.27, 3.13].forEach((r, i) =>
    p.tone({ at, dur: tau * 5, hz: base * r, gain: gain / (i + 1.2), attack: 0.001, tau: tau / (1 + i * 0.35) }),
  );
}

function embers(p: Pcm, count: number, spanSec: number, gain: number): void {
  for (let i = 0; i < count; i += 1) {
    const at = 0.01 + (spanSec * ((i * 0.618) % 1));
    p.noise({ at, dur: 0.03, gain: gain * (0.5 + ((i * 0.37) % 0.5)), attack: 0.0008, tau: 0.005, filter: 'bp', cutoff: 1400 + ((i * 771) % 1700), q: 1.6 });
  }
}

function coinPing(p: Pcm, at: number, note: string, gain: number): void {
  p.tone({ at, dur: 0.3, wave: 'glass', hz: hz(note), gain, attack: 0.001, tau: 0.07 });
}

/** Rounded glass note: rings like a chime with the ice-pick partials filtered off. */
function warmChime(p: Pcm, at: number, note: string, gain: number, tau: number): void {
  p.tone({ at, dur: tau * 5, wave: 'glass', hz: hz(note), gain, attack: 0.002, tau, filter: 'lp', cutoff: 3400, cutoffEnd: 1800 });
}

/** Warm, low-passed glassy-marimba pickup tick (zero inharmonic bell partials). */
function xpChime(p: Pcm, ratios: readonly number[], gap: number, tau: number): void {
  ratios.forEach((r, i) => {
    const at = i * gap;
    const amp = 0.72 / (1 + i * 0.28);
    const freq = XP_HZ * r;
    p.tone({
      at,
      dur: tau * 4.2,
      wave: 'sine',
      hz: freq,
      gain: amp,
      attack: 0.0025,
      tau,
      filter: 'lp',
      cutoff: XP_LOWPASS_CUTOFF_HZ,
      cutoffEnd: 620,
    });
    p.tone({
      at,
      dur: tau * 1.9,
      wave: 'glass',
      hz: freq * 2,
      gain: amp * 0.14,
      attack: 0.002,
      tau: tau * 0.32,
      filter: 'lp',
      cutoff: XP_LOWPASS_CUTOFF_HZ,
      cutoffEnd: 650,
    });
    p.noise({
      at,
      dur: 0.012,
      gain: amp * 0.09,
      attack: 0.001,
      tau: 0.0028,
      filter: 'lp',
      cutoff: 980,
    });
  });
}

export const SFX_BANK: Readonly<Record<SfxId, SfxSpec>> = {
  // --- Weapon casts ---------------------------------------------------------
  // Whisper-soft breath and cloth. These fire on a clock for the whole run, so nothing here may whistle,
  // chirp, or ring: the payoff belongs to the impacts below.
  whip: {
    seconds: 0.22, gain: 0.085, cooldownSec: 0.07, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.1, gain: 0.8, attack: 0.045, tau: 0.02, filter: 'bp', cutoff: 420, cutoffEnd: 1300, q: 0.7 });
      p.noise({ at: 0.05, dur: 0.09, gain: 0.75, attack: 0.004, tau: 0.022, filter: 'lp', cutoff: 1500, cutoffEnd: 500 });
      p.tone({ at: 0.05, dur: 0.15, hz: 130, hzEnd: 62, glide: 0.08, gain: 0.5, tau: 0.04 });
    },
  },
  whip_evo: {
    seconds: 0.34, gain: 0.075, cooldownSec: 0.09, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.1, gain: 0.7, attack: 0.045, tau: 0.02, filter: 'bp', cutoff: 380, cutoffEnd: 1400, q: 0.7 });
      for (const at of [0.05, 0.13]) {
        p.noise({ at, dur: 0.11, gain: 0.8, attack: 0.005, tau: 0.026, filter: 'lp', cutoff: 1400, cutoffEnd: 420 });
      }
      p.tone({ at: 0.05, dur: 0.24, hz: 120, hzEnd: 48, glide: 0.14, gain: 0.7, tau: 0.07 });
    },
  },
  bolt: {
    seconds: 0.18, gain: 0.095, cooldownSec: 0.06, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.15, gain: 1, attack: 0.016, tau: 0.028, filter: 'bp', cutoff: 1250, cutoffEnd: 520, q: 0.6 });
      p.tone({ dur: 0.1, hz: 210, hzEnd: 130, gain: 0.3, attack: 0.008, tau: 0.03 });
    },
  },
  bolt_evo: {
    seconds: 0.3, gain: 0.085, cooldownSec: 0.085, priority: 0, cast: true,
    build: (p) => {
      [1150, 1400, 950].forEach((cutoff, i) =>
        p.noise({ at: i * 0.045, dur: 0.15, gain: 0.8 - i * 0.12, attack: 0.014, tau: 0.03, filter: 'bp', cutoff, cutoffEnd: cutoff * 0.4, q: 0.6 }),
      );
      p.tone({ dur: 0.2, hz: 185, hzEnd: 105, gain: 0.35, attack: 0.01, tau: 0.06 });
    },
  },
  blade: {
    seconds: 0.26, gain: 0.07, cooldownSec: 0.4, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.24, gain: 1, attack: 0.07, tau: 0.05, filter: 'bp', cutoff: 520, cutoffEnd: 1300, q: 0.7 });
      p.tone({ at: 0.03, dur: 0.18, hz: 175, hzEnd: 120, gain: 0.25, attack: 0.03, tau: 0.05 });
    },
  },
  blade_evo: {
    seconds: 0.42, gain: 0.065, cooldownSec: 0.4, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.4, gain: 1, attack: 0.09, tau: 0.1, filter: 'bp', cutoff: 420, cutoffEnd: 1300, q: 0.7, trem: [11, 0.5] });
      p.tone({ at: 0.04, dur: 0.3, hz: 140, hzEnd: 88, gain: 0.4, attack: 0.04, tau: 0.09 });
    },
  },
  cleaver: {
    seconds: 0.36, gain: 0.075, cooldownSec: 0.09, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.32, gain: 1, attack: 0.06, tau: 0.12, filter: 'bp', cutoff: 380, cutoffEnd: 1000, q: 0.8, trem: [13, 0.7] });
      p.tone({ dur: 0.28, hz: 150, hzEnd: 90, gain: 0.35, attack: 0.03, tau: 0.1, trem: [13, 0.5] });
    },
  },
  cleaver_evo: {
    seconds: 0.5, gain: 0.07, cooldownSec: 0.1, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.44, gain: 1, attack: 0.07, tau: 0.17, filter: 'bp', cutoff: 300, cutoffEnd: 1000, q: 0.8, trem: [10, 0.7] });
      p.tone({ dur: 0.42, hz: 108, hzEnd: 58, gain: 0.5, attack: 0.03, tau: 0.16, trem: [10, 0.4] });
    },
  },
  strike: {
    seconds: 0.55, gain: 0.08, cooldownSec: 0.1, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.08, gain: 0.6, attack: 0.004, tau: 0.02, filter: 'bp', cutoff: 1600, cutoffEnd: 700, q: 0.6 });
      p.noise({ dur: 0.52, gain: 1, attack: 0.012, tau: 0.14, filter: 'lp', cutoff: 900, cutoffEnd: 140, trem: [11, 0.35] });
      p.tone({ dur: 0.45, hz: 84, hzEnd: 40, gain: 0.5, tau: 0.14 });
    },
  },
  strike_evo: {
    seconds: 0.8, gain: 0.065, cooldownSec: 0.12, priority: 0, cast: true,
    build: (p) => {
      for (const at of [0.002, 0.11]) {
        p.noise({ at, dur: 0.09, gain: 0.6, attack: 0.004, tau: 0.024, filter: 'bp', cutoff: 1500, cutoffEnd: 600, q: 0.6 });
        p.noise({ at, dur: 0.62, gain: 0.9, attack: 0.012, tau: 0.17, filter: 'lp', cutoff: 850, cutoffEnd: 120, trem: [9, 0.35] });
      }
      p.tone({ at: 0.1, dur: 0.6, hz: 78, hzEnd: 34, gain: 0.7, tau: 0.2 });
    },
  },
  frost: {
    seconds: 0.5, gain: 0.06, cooldownSec: 0.28, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.45, gain: 1, attack: 0.05, tau: 0.09, filter: 'bp', cutoff: 1000, cutoffEnd: 560, q: 0.7, trem: [23, 0.5] });
      p.noise({ dur: 0.3, gain: 0.5, attack: 0.02, tau: 0.07, filter: 'lp', cutoff: 420 });
    },
  },
  frost_evo: {
    seconds: 0.75, gain: 0.07, cooldownSec: 0.32, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.7, gain: 1, attack: 0.06, tau: 0.14, filter: 'bp', cutoff: 1300, cutoffEnd: 520, q: 0.5, trem: [19, 0.5] });
      p.noise({ dur: 0.45, gain: 0.5, attack: 0.02, tau: 0.1, filter: 'lp', cutoff: 380 });
      p.tone({ dur: 0.4, hz: 150, hzEnd: 70, gain: 0.45, attack: 0.02, tau: 0.11 });
    },
  },
  aura: {
    seconds: 0.5, gain: 0.065, cooldownSec: 0.35, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.45, gain: 0.8, attack: 0.07, tau: 0.1, filter: 'bp', cutoff: 420, cutoffEnd: 260, q: 0.7 });
      p.tone({ dur: 0.45, hz: 128, hzEnd: 104, gain: 0.5, attack: 0.05, tau: 0.12 });
    },
  },
  aura_evo: {
    seconds: 0.7, gain: 0.065, cooldownSec: 0.35, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.65, gain: 0.9, attack: 0.09, tau: 0.15, filter: 'bp', cutoff: 560, cutoffEnd: 280, q: 0.6, trem: [7, 0.3] });
      p.tone({ dur: 0.6, hz: 104, hzEnd: 82, gain: 0.6, attack: 0.06, tau: 0.17 });
    },
  },
  cinder: {
    seconds: 0.42, gain: 0.08, cooldownSec: 0.16, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.38, gain: 0.9, attack: 0.05, tau: 0.1, filter: 'lp', cutoff: 420, cutoffEnd: 1000, q: 0.7 });
      embers(p, 8, 0.32, 0.5);
    },
  },
  cinder_evo: {
    seconds: 0.62, gain: 0.07, cooldownSec: 0.16, priority: 0, cast: true,
    build: (p) => {
      p.noise({ dur: 0.58, gain: 1, attack: 0.04, tau: 0.16, filter: 'lp', cutoff: 360, cutoffEnd: 1200, q: 0.7, trem: [13, 0.35] });
      embers(p, 14, 0.5, 0.5);
      p.tone({ dur: 0.36, hz: 92, hzEnd: 46, gain: 0.5, tau: 0.11 });
    },
  },

  // --- Impacts -------------------------------------------------------------
  hit: {
    seconds: 0.14, gain: 0.38, cooldownSec: 0.07, cooldownSpread: 0.7, priority: 1, jitter: 4, variants: 3,
    build: (p, variant) => {
      const { body, bite } = [{ body: 205, bite: 1500 }, { body: 180, bite: 1200 }, { body: 232, bite: 1850 }][variant]!;
      p.noise({ dur: 0.06, gain: 1, attack: 0.001, tau: 0.018, filter: 'bp', cutoff: bite, cutoffEnd: bite * 0.45, q: 0.7 });
      p.noise({ at: 0.003, dur: 0.09, gain: 0.5, attack: 0.002, tau: 0.02, filter: 'lp', cutoff: 520 });
      p.tone({ dur: 0.12, wave: 'warm', hz: body, hzEnd: 78, gain: 0.8, tau: 0.032 });
    },
  },
  blade_hit: {
    seconds: 0.14, gain: 0.2, cooldownSec: 0.13, cooldownSpread: 0.5, priority: 1, jitter: 3,
    build: (p) => {
      metal(p, 0, 620, 0.4, 0.016);
      p.noise({ dur: 0.06, gain: 0.8, attack: 0.001, tau: 0.012, filter: 'bp', cutoff: 1500, cutoffEnd: 700, q: 0.7 });
      p.tone({ dur: 0.1, hz: 190, hzEnd: 90, gain: 0.6, tau: 0.025 });
    },
  },
  cleaver_hit: {
    seconds: 0.2, gain: 0.3, cooldownSec: 0.1, cooldownSpread: 0.4, priority: 1, jitter: 2.5,
    build: (p) => {
      p.noise({ dur: 0.08, gain: 0.8, attack: 0.001, tau: 0.02, filter: 'lp', cutoff: 2600, cutoffEnd: 500 });
      metal(p, 0.002, 640, 0.45, 0.035);
      p.tone({ dur: 0.16, hz: 165, hzEnd: 58, glide: 0.06, gain: 0.9, tau: 0.045 });
    },
  },
  // The key-locked sparkle over a short thud; `rungs` picks its note from the biome's minor pentatonic
  crit: {
    seconds: 0.42, gain: 0.3, cooldownSec: 0.1, cooldownSpread: 0.6, priority: 2, tuned: true, rungs: [0, 3, 5, 7],
    build: (p) => {
      p.noise({ dur: 0.05, gain: 0.5, attack: 0.001, tau: 0.011, filter: 'bp', cutoff: 1500, cutoffEnd: 700, q: 0.8 });
      p.tone({ dur: 0.1, hz: 190, hzEnd: 70, gain: 0.55, tau: 0.03 });
      warmChime(p, 0.004, 'A5', 0.55, 0.06);
      warmChime(p, 0.03, 'D6', 0.45, 0.08);
      warmChime(p, 0.055, 'A6', 0.14, 0.05);
    },
  },
  // Bubble-wrap: a quick upward pop over a low knock, with a little shatter behind it
  kill: {
    seconds: 0.22, gain: 0.46, cooldownSec: 0.065, cooldownSpread: 0.6, priority: 2, jitter: 3, variants: 3,
    build: (p, variant) => {
      const pop = [430, 510, 365][variant]!;
      p.tone({ dur: 0.08, hz: pop, hzEnd: pop * 2, glide: 0.04, gain: 0.9, attack: 0.0015, tau: 0.02 });
      for (const [at, g] of [[0.004, 0.6], [0.03, 0.4], [0.058, 0.25]] as const) {
        p.noise({ at, dur: 0.05, gain: g, attack: 0.001, tau: 0.011, filter: 'bp', cutoff: 1900 + pop, cutoffEnd: 1100, q: 0.8 });
      }
      p.tone({ dur: 0.18, wave: 'warm', hz: 195, hzEnd: 58, gain: 0.9, tau: 0.045 });
    },
  },
  kill_elite: {
    seconds: 0.75, gain: 0.56, cooldownSec: 0.12, priority: 3, tuned: true,
    build: (p) => {
      p.tone({ dur: 0.45, hz: 135, hzEnd: 40, glide: 0.18, gain: 1, tau: 0.13 });
      p.tone({ dur: 0.2, wave: 'warm', hz: 230, hzEnd: 70, gain: 0.5, tau: 0.06 });
      p.noise({ dur: 0.16, gain: 0.7, attack: 0.001, tau: 0.035, filter: 'lp', cutoff: 2600, cutoffEnd: 500 });
      p.tone({ dur: 0.09, hz: 400, hzEnd: 800, glide: 0.045, gain: 0.7, attack: 0.0015, tau: 0.024 });
      ['D5', 'A5', 'D6'].forEach((note, i) => warmChime(p, 0.05 + i * 0.05, note, 0.36 - i * 0.06, 0.12));
      p.echo(0.09, 0.25, 0.25);
    },
  },
  // Three rising reel ticks; the engine climbs the whole figure while bursts keep coming
  multi_kill: {
    seconds: 0.42, gain: 0.18, cooldownSec: 0.45, cooldownSpread: 0.8, priority: 2, tuned: true,
    build: (p) => {
      ['D5', 'F5', 'A5'].forEach((note, i) => {
        const at = 0.004 + i * 0.055;
        warmChime(p, at, note, 0.5 + i * 0.12, 0.05);
        p.noise({ at, dur: 0.02, gain: 0.16, attack: 0.001, tau: 0.004, filter: 'bp', cutoff: 1800, q: 0.9 });
      });
    },
  },
  hurt: {
    seconds: 0.36, gain: 0.46, cooldownSec: 0.18, priority: 3, jitter: 0.4,
    build: (p) => {
      p.tone({ dur: 0.32, hz: 165, hzEnd: 46, glide: 0.16, gain: 1, tau: 0.09 });
      p.tone({ dur: 0.22, wave: 'reed', hz: 116, hzEnd: 78, detune: 40, gain: 0.45, tau: 0.06, filter: 'lp', cutoff: 620 });
      p.noise({ dur: 0.1, gain: 0.5, tau: 0.03, filter: 'lp', cutoff: 900, cutoffEnd: 240 });
    },
  },
  prop_break: {
    seconds: 0.32, gain: 0.26, cooldownSec: 0.07, priority: 2, jitter: 1.5,
    build: (p) => {
      [0, 0.02, 0.048, 0.085, 0.13].forEach((at, i) =>
        p.noise({ at, dur: 0.05, gain: 1 - i * 0.15, attack: 0.0008, tau: 0.014, filter: 'bp', cutoff: 900 + ((i * 530) % 1100), q: 1.4 }),
      );
      p.tone({ dur: 0.14, wave: 'warm', hz: 260, hzEnd: 110, gain: 0.7, tau: 0.035 });
      p.tone({ at: 0.06, dur: 0.1, wave: 'warm', hz: 390, hzEnd: 210, gain: 0.35, tau: 0.02 });
    },
  },
  prop_break_fire: {
    seconds: 0.55, gain: 0.28, cooldownSec: 0.07, priority: 2, jitter: 1,
    build: (p) => {
      p.noise({ dur: 0.07, gain: 0.8, attack: 0.0008, tau: 0.018, filter: 'bp', cutoff: 1500, q: 0.9 });
      metal(p, 0, 520, 0.5, 0.08);
      [1870, 2490, 3320].forEach((f, i) => p.bell(0.012 + i * 0.024, f, 0.18, 0.06));
      p.noise({ at: 0.02, dur: 0.48, gain: 0.4, attack: 0.04, tau: 0.12, filter: 'lp', cutoff: 1800, cutoffEnd: 400 });
      embers(p, 8, 0.4, 0.5);
    },
  },

  // --- Pickups & progression ----------------------------------------------
  xp: { seconds: 0.2, gain: 0.13, cooldownSec: XP_COOLDOWN_SEC, priority: 2, build: (p) => xpChime(p, [1], 0, 0.045) },
  xp_amber: { seconds: 0.26, gain: 0.145, cooldownSec: XP_COOLDOWN_SEC, priority: 2, build: (p) => xpChime(p, [1, 1.5], 0.014, 0.056) },
  xp_violet: {
    seconds: 0.34, gain: 0.158, cooldownSec: XP_COOLDOWN_SEC, priority: 2,
    build: (p) => {
      xpChime(p, [1, 1.1892, 1.5], 0.016, 0.068);
      p.tone({ dur: 0.24, wave: 'warm', hz: XP_HZ * 0.5, detune: 10, gain: 0.24, attack: 0.004, tau: 0.065, filter: 'lp', cutoff: 900 });
    },
  },
  xp_prismatic: {
    seconds: 0.48, gain: 0.17, cooldownSec: XP_COOLDOWN_SEC, priority: 2,
    build: (p) => {
      xpChime(p, [0.75, 1, 1.1892, 1.5], 0.022, 0.09);
      p.tone({ dur: 0.36, wave: 'warm', hz: XP_HZ * 0.5, detune: 12, gain: 0.3, attack: 0.005, tau: 0.095, filter: 'lp', cutoff: 850 });
      p.echo(0.085, 0.28, 0.22);
    },
  },
  levelup: {
    seconds: 1, gain: 0.34, cooldownSec: 0.3, priority: 3, tuned: true,
    build: (p) => {
      ['D5', 'F5', 'A5', 'D6'].forEach((n, i) => {
        const at = i * 0.062;
        p.tone({ at, dur: 0.22, wave: 'brass', hz: hz(n), detune: 9, gain: 0.5, attack: 0.006, tau: 0.08, filter: 'lp', cutoff: 3400, cutoffEnd: 1400 });
        p.bell(at, hz(n) * 2, 0.16, 0.1);
      });
      p.chord(0.25, 0.5, midis('D5 A5 D6'), 0.6, 3000);
      p.echo(0.11, 0.35, 0.3);
    },
  },
  pickup_gold: {
    seconds: 0.36, gain: 0.26, cooldownSec: 0.08, priority: 2, tuned: true,
    build: (p) => {
      coinPing(p, 0, 'A5', 0.6);
      coinPing(p, 0.055, 'D6', 0.8);
    },
  },
  pickup_meat: {
    seconds: 0.55, gain: 0.3, cooldownSec: 0.15, priority: 2, tuned: true,
    build: (p) => {
      ['D4', 'F#4', 'A4', 'D5'].forEach((n, i) =>
        p.tone({ at: i * 0.05, dur: 0.3, wave: 'warm', hz: hz(n), detune: 8, gain: 0.7, attack: 0.008, tau: 0.1, filter: 'lp', cutoff: 1800 }),
      );
      p.bell(0.2, hz('F#5'), 0.2, 0.1);
    },
  },
  pickup_magnet: {
    seconds: 0.9, gain: 0.32, cooldownSec: 0.3, priority: 3, tuned: true,
    build: (p) => {
      p.tone({ at: 0.002, dur: 0.54, wave: 'warm', hz: 220, hzEnd: 1760, detune: 16, gain: 0.52, attack: 0.03, tau: 0.34, vibrato: [11, 36], filter: 'lp', cutoff: 1400, cutoffEnd: 4000 });
      p.noise({ at: 0.004, dur: 0.52, gain: 0.22, attack: 0.36, filter: 'bp', cutoff: 620, cutoffEnd: 3800, q: 1.4 });
      (['D5', 'F5', 'A5', 'D6', 'F6'] as const).forEach((note, i) => {
        const at = 0.012 + i * (0.088 - i * 0.009);
        warmChime(p, at, note, 0.36 + i * 0.05, 0.055);
      });
      sparkle(p, 0.42, 'D6 F6 A6 D7', 0.045, 0.36);
      p.echo(0.07, 0.32, 0.26);
    },
  },
  pickup_stopwatch: {
    seconds: 1.05, gain: 0.3, cooldownSec: 0.3, priority: 3, tuned: true,
    build: (p) => {
      [0.002, 0.09, 0.18].forEach((at, i) => {
        p.noise({ at, dur: 0.03, gain: 0.58, attack: 0.0008, tau: 0.005, filter: 'bp', cutoff: i % 2 ? 2100 : 2900, q: 3 });
        p.tone({ at, dur: 0.042, hz: i % 2 ? 900 : 1200, gain: 0.36, tau: 0.01 });
      });
      (['A6', 'F6', 'D6', 'A5'] as const).forEach((note, i) => {
        warmChime(p, 0.24 + i * 0.068, note, 0.42 - i * 0.04, 0.13);
      });
      p.tone({ at: 0.24, dur: 0.62, wave: 'warm', hz: 440, hzEnd: 147, gain: 0.38, tau: 0.22, filter: 'lp', cutoff: 2000, cutoffEnd: 600 });
      p.echo(0.08, 0.36, 0.3);
    },
  },
  pickup_rosary: {
    seconds: 1.5, gain: 0.4, cooldownSec: 0.4, priority: 3, tuned: true,
    build: (p) => {
      p.noise({ dur: 0.16, gain: 0.35, attack: 0.15, filter: 'bp', cutoff: 800, cutoffEnd: 4000, q: 1 });
      p.chord(0.15, 1.1, midis('D4 A4 D5 F#5'), 0.9, 2800);
      impact(p, 0.15, 0.6);
      sparkle(p, 0.17, 'D6 F#6 A6', 0.05, 0.35);
      p.echo(0.13, 0.35, 0.3);
    },
  },
  // Warm crystalline shimmer tuned to the active biome key (low-passed tail, zero shrill buzz)
  shrine_activate: {
    seconds: 1.15, gain: 0.32, cooldownSec: 0.35, priority: 3, tuned: true,
    build: (p) => {
      p.noise({ dur: 0.28, gain: 0.22, attack: 0.015, tau: 0.09, filter: 'lp', cutoff: 1100, cutoffEnd: 260 });
      p.tone({ at: 0.005, dur: 0.72, wave: 'warm', hz: hz('D4'), detune: 6, gain: 0.48, attack: 0.018, tau: 0.26, filter: 'lp', cutoff: 1400, cutoffEnd: 580 });
      p.tone({ at: 0.02, dur: 0.68, wave: 'warm', hz: hz('A4'), detune: -6, gain: 0.34, attack: 0.022, tau: 0.24, filter: 'lp', cutoff: 1600, cutoffEnd: 680 });
      ['D5', 'F5', 'A5', 'C6', 'D6'].forEach((note, i) => {
        warmChime(p, 0.01 + i * 0.052, note, 0.44 - i * 0.04, 0.15 + i * 0.018);
      });
      p.echo(0.11, 0.3, 0.25);
    },
  },
  // Casino brass + golden coin shimmer when Gold Fever ignites
  gold_fever: {
    seconds: 1.05, gain: 0.3, cooldownSec: 0.45, priority: 3, tuned: true,
    build: (p) => {
      p.tone({ at: 0.002, dur: 0.46, wave: 'brass', hz: hz('D4'), detune: 8, gain: 0.56, attack: 0.006, tau: 0.15, filter: 'lp', cutoff: 2600, cutoffEnd: 900 });
      p.tone({ at: 0.005, dur: 0.42, wave: 'warm', hz: hz('A4'), detune: -7, gain: 0.42, attack: 0.008, tau: 0.14, filter: 'lp', cutoff: 2400, cutoffEnd: 1000 });
      (['D5', 'F#5', 'A5', 'D6', 'F#6'] as const).forEach((note, i) => {
        const at = 0.004 + i * 0.054;
        coinPing(p, at, note, 0.54 - i * 0.04);
        warmChime(p, at + 0.012, note, 0.32, 0.09);
      });
      p.chord(0.24, 0.52, midis('D5 F#5 A5'), 0.46, 2600);
      p.echo(0.095, 0.28, 0.24);
    },
  },
  // Cathedral bronze bell toll + rising golden defiance chord on Death Defiance Revival
  revival: {
    seconds: 1.65, gain: 0.42, cooldownSec: 0.8, priority: 4, tuned: true,
    build: (p) => {
      p.tone({ at: 0.003, dur: 0.68, hz: 146.8, hzEnd: 58, glide: 0.2, gain: 0.92, attack: 0.003, tau: 0.18 });
      p.bell(0.005, hz('D4'), 0.62, 0.28);
      metal(p, 0.006, 440, 0.4, 0.1);
      p.chord(0.14, 0.96, midis('D4 A4 D5 F#5 A5'), 0.84, 3000);
      (['D5', 'F#5', 'A5', 'D6'] as const).forEach((note, i) => {
        warmChime(p, 0.18 + i * 0.068, note, 0.44 - i * 0.04, 0.16);
      });
      p.echo(0.11, 0.3, 0.24);
    },
  },

  // --- Treasure cascade ----------------------------------------------------
  chest_drop: {
    seconds: 0.9, gain: 0.28, cooldownSec: 0.4, priority: 3, tuned: true,
    build: (p) => {
      impact(p, 0.002, 0.5);
      sparkle(p, 0.04, 'A5 D6 F6 A6', 0.07, 0.4);
      p.echo(0.1, 0.35, 0.3);
    },
  },
  chest_1: {
    seconds: 1.25, gain: 0.38, cooldownSec: 0.4, priority: 4, tuned: true,
    build: (p) => {
      const t = anticipation(p, 'D5 F5 A5 C6', 0.085, 0.07);
      p.chord(t, 0.5, midis('D5 F#5 A5'), 0.55, 3000);
      sparkle(p, t, 'D6 F#6 A6', 0.04, 0.45);
      p.tone({ at: t, dur: 0.3, hz: 147, hzEnd: 98, gain: 0.4, tau: 0.09 });
      p.echo(0.11, 0.35, 0.3);
    },
  },
  chest_3: {
    seconds: 2.4, gain: 0.46, cooldownSec: 0.4, priority: 4, tuned: true,
    build: (p) => {
      const t = anticipation(p, 'D5 F5 A5 D6 C6 D6 F6', 0.085, 0.055);
      riser(p, t);
      p.chord(t, 0.15, midis('Bb3 D4 F4 Bb4'), 0.9, 3000);
      p.chord(t + 0.17, 0.15, midis('C4 E4 G4 C5'), 0.95, 3200);
      p.chord(t + 0.34, 1.1, midis('D4 F#4 A4 D5'), 1.1, 3600);
      impact(p, t + 0.34, 0.8);
      sparkle(p, t + 0.36, 'D6 F#6 A6 D7', 0.07, 0.34);
      p.echo(0.12, 0.35, 0.28);
    },
  },
  chest_5: {
    seconds: 3.9, gain: 0.54, cooldownSec: 0.4, priority: 4, tuned: true,
    build: (p) => {
      const t = anticipation(p, 'D5 F5 A5 D6 C5 E5 G5 C6 D5 F#5 A5 D6', 0.085, 0.045);
      riser(p, t);
      p.chord(t, 0.3, midis('Bb2 Bb3 D4 F4 Bb4'), 1, 3000);
      impact(p, t, 0.55);
      p.chord(t + 0.32, 0.3, midis('C3 C4 E4 G4 C5'), 1.05, 3300);
      impact(p, t + 0.32, 0.6);
      p.chord(t + 0.64, 2.1, midis('D3 D4 F#4 A4 D5 F#5'), 1.3, 3900);
      impact(p, t + 0.64, 1.1);
      sparkle(p, t + 0.68, 'D6 F#6 A6 D7 A6 F#6 D6 F#6 A6 D7', 0.085, 0.34);
      p.echo(0.13, 0.4, 0.3);
    },
  },
  chest_evo: {
    seconds: 4.5, gain: 0.58, cooldownSec: 0.4, priority: 4, tuned: true,
    build: (p) => {
      const t = anticipation(p, 'D4 A4 D5 F5 E4 B4 E5 G5 F4 C5 F5 A5 D6 F#6', 0.08, 0.042);
      riser(p, t);
      p.chord(t, 0.3, midis('G2 G3 Bb3 D4 G4'), 1, 2800);
      impact(p, t, 0.6);
      p.chord(t + 0.32, 0.22, midis('Bb2 Bb3 D4 F4 Bb4'), 1, 3100);
      p.chord(t + 0.56, 0.22, midis('C3 C4 E4 G4 C5'), 1.05, 3400);
      p.chord(t + 0.8, 2.5, midis('D3 A3 D4 F#4 A4 D5 A5'), 1.4, 4200);
      impact(p, t + 0.8, 1.2);
      impact(p, t + 1.04, 0.7);
      sparkle(p, t + 0.84, 'D6 A6 F#6 D7 A6 D6 F#6 A6 D7 F#6 A6 D7', 0.09, 0.36);
      p.echo(0.14, 0.42, 0.32);
    },
  },

  // --- Bosses & endings ----------------------------------------------------
  boss: {
    seconds: 3.2, gain: 0.62, cooldownSec: 1.2, priority: 4, tuned: true,
    build: (p) => {
      impact(p, 0.01, 1.1);
      for (const [note, g] of [['D2', 0.8], ['A2', 0.5], ['D3', 0.55], ['G#3', 0.4], ['D4', 0.3]] as const) {
        p.tone({ at: 0.01, dur: 2.9, wave: 'organ', hz: hz(note), detune: 12, gain: g, attack: 0.03, tau: 1.2, release: 0.6, filter: 'lp', cutoff: 1500, cutoffEnd: 500 });
      }
      for (const note of ['A3', 'D3']) {
        p.tone({ at: 0.28, dur: 1.5, wave: 'brass', hz: hz(note) * 1.06, hzEnd: hz(note) * 0.94, glide: 0.9, detune: 16, gain: 0.5, attack: 0.05, tau: 0.6, release: 0.4, filter: 'lp', cutoff: 2200, cutoffEnd: 500 });
      }
      p.bell(0.9, hz('D4'), 0.4, 0.7);
      p.noise({ at: 0.01, dur: 2.4, gain: 0.3, tau: 0.8, filter: 'lp', cutoff: 320, cutoffEnd: 90 });
      p.echo(0.17, 0.4, 0.3);
    },
  },
  boss_kill: {
    seconds: 2.4, gain: 0.52, cooldownSec: 0.8, priority: 4, tuned: true,
    build: (p) => {
      impact(p, 0.005, 1.2);
      p.chord(0.02, 0.28, midis('G3 Bb3 D4'), 0.8, 2400);
      p.chord(0.32, 1.5, midis('D3 A3 D4 F#4 A4'), 1.1, 3200);
      impact(p, 0.32, 0.8);
      sparkle(p, 0.36, 'A5 D6 F#6 A6 D7', 0.08, 0.32);
      p.echo(0.14, 0.38, 0.3);
    },
  },
  gameover: {
    seconds: 3, gain: 0.5, cooldownSec: 1, priority: 4, tuned: true,
    build: (p) => {
      [['D4 F4 A4', 0], ['C4 Eb4 G4', 0.42], ['Bb3 D4 F4', 0.84], ['D3 A3 D4 F4', 1.26]].forEach(([notes, at], i) =>
        p.chord(at as number, i === 3 ? 1.5 : 0.46, midis(notes as string), 0.9, 1500),
      );
      impact(p, 1.26, 0.7);
      p.bell(1.3, hz('D4'), 0.3, 0.6);
      p.echo(0.16, 0.4, 0.3);
    },
  },
  victory: {
    seconds: 3.6, gain: 0.54, cooldownSec: 1, priority: 4, tuned: true,
    build: (p) => {
      p.chord(0.01, 0.15, midis('D4 F#4 A4 D5'), 0.9, 3000);
      p.chord(0.19, 0.15, midis('D4 F#4 A4 D5'), 0.9, 3000);
      p.chord(0.37, 0.34, midis('G3 B3 D4 G4 B4'), 1, 3200);
      p.chord(0.74, 0.34, midis('A3 C#4 E4 A4 C#5'), 1.05, 3400);
      p.chord(1.12, 2, midis('D3 A3 D4 F#4 A4 D5 F#5'), 1.3, 3800);
      impact(p, 1.12, 1);
      sparkle(p, 1.16, 'D6 F#6 A6 D7 F#6 A6 D7', 0.1, 0.34);
      p.echo(0.14, 0.4, 0.3);
    },
  },

  // --- Interface -----------------------------------------------------------
  ui_hover: {
    seconds: 0.06, gain: 0.1, cooldownSec: 0.04, priority: 3,
    build: (p) => void p.tone({ dur: 0.05, wave: 'warm', hz: hz('A5'), gain: 1, tau: 0.011 }),
  },
  ui_select: {
    seconds: 0.18, gain: 0.2, cooldownSec: 0.06, priority: 3,
    build: (p) => {
      p.noise({ dur: 0.02, gain: 0.25, attack: 0.0008, tau: 0.004, filter: 'bp', cutoff: 2400, q: 1 });
      p.tone({ dur: 0.07, wave: 'warm', hz: hz('D5'), gain: 0.8, tau: 0.022 });
      p.tone({ at: 0.05, dur: 0.12, wave: 'warm', hz: hz('A5'), gain: 0.9, tau: 0.03 });
    },
  },
  ui_back: {
    seconds: 0.18, gain: 0.18, cooldownSec: 0.06, priority: 3,
    build: (p) => {
      p.tone({ dur: 0.07, wave: 'warm', hz: hz('A4'), gain: 0.8, tau: 0.022 });
      p.tone({ at: 0.05, dur: 0.12, wave: 'warm', hz: hz('D4'), gain: 0.9, tau: 0.03 });
    },
  },
  ui_armory_buy: {
    seconds: 0.4, gain: 0.26, cooldownSec: 0.06, priority: 3,
    build: (p) => {
      metal(p, 0.002, 740, 0.36, 0.028);
      p.tone({ at: 0.003, dur: 0.14, wave: 'warm', hz: hz('A4'), gain: 0.48, tau: 0.038 });
      coinPing(p, 0.004, 'A5', 0.62);
      coinPing(p, 0.064, 'E6', 0.82);
    },
  },
  ui_armory_refund: {
    seconds: 0.56, gain: 0.26, cooldownSec: 0.1, priority: 3,
    build: (p) => {
      p.tone({ at: 0.002, dur: 0.15, wave: 'warm', hz: hz('F5'), hzEnd: hz('D5'), glide: 0.08, gain: 0.52, tau: 0.04 });
      metal(p, 0.014, 580, 0.26, 0.03);
      (['D6', 'B5', 'A5', 'F#5'] as const).forEach((note, i) => {
        coinPing(p, 0.005 + i * 0.062, note, 0.6 - i * 0.06);
      });
    },
  },
  ui_reroll: {
    seconds: 0.36, gain: 0.24, cooldownSec: 0.08, priority: 3,
    build: (p) => {
      [0.002, 0.038, 0.074].forEach((at, i) => {
        p.noise({ at, dur: 0.042, gain: 0.62 - i * 0.1, attack: 0.001, tau: 0.012, filter: 'bp', cutoff: 1400 + i * 380, q: 1.3 });
      });
      warmChime(p, 0.008, 'E5', 0.48, 0.045);
      warmChime(p, 0.094, 'B5', 0.64, 0.062);
    },
  },
};

export const SFX_IDS = Object.keys(SFX_BANK) as readonly SfxId[];
export const CAST_IDS: readonly SfxId[] = SFX_IDS.filter((id) => SFX_BANK[id].cast);

/** How many alternate takes of an effect exist. */
export function sfxVariants(id: SfxId): number {
  return SFX_BANK[id].variants ?? 1;
}

/** Queues an effect's layers for incremental rendering (`step()` until false, then `finish()`). */
export function prepareSfx(id: SfxId, variant = 0): Pcm {
  const spec = SFX_BANK[id];
  const pcm = new Pcm(spec.seconds);
  spec.build(pcm, variant);
  return pcm;
}

export function renderSfx(id: SfxId, variant = 0): Float32Array {
  return prepareSfx(id, variant).finish();
}

const DRUMS: Readonly<Record<DrumId, { readonly seconds: number; readonly build: (p: Pcm) => void }>> = {
  kick: {
    seconds: 0.32,
    build: (p) => {
      p.tone({ dur: 0.3, hz: 165, hzEnd: 47, glide: 0.075, gain: 1, attack: 0.001, tau: 0.09 });
      p.noise({ dur: 0.02, gain: 0.3, attack: 0.0008, tau: 0.004, filter: 'lp', cutoff: 2600 });
    },
  },
  snare: {
    seconds: 0.24,
    build: (p) => {
      p.noise({ dur: 0.22, gain: 0.9, attack: 0.001, tau: 0.05, filter: 'bp', cutoff: 2100, q: 0.5 });
      p.tone({ dur: 0.12, hz: 235, hzEnd: 165, gain: 0.6, tau: 0.035 });
    },
  },
  hat: {
    seconds: 0.09,
    build: (p) => void p.noise({ dur: 0.08, gain: 1, attack: 0.001, tau: 0.017, filter: 'hp', cutoff: 6200 }),
  },
  tom: {
    seconds: 0.36,
    build: (p) => {
      p.tone({ dur: 0.34, hz: 150, hzEnd: 68, glide: 0.16, gain: 1, attack: 0.001, tau: 0.1 });
      p.noise({ dur: 0.04, gain: 0.25, attack: 0.001, tau: 0.01, filter: 'lp', cutoff: 1400 });
    },
  },
  crash: {
    seconds: 1.3,
    build: (p) => {
      p.noise({ dur: 1.25, gain: 1, attack: 0.002, tau: 0.32, filter: 'hp', cutoff: 3600 });
      p.noise({ dur: 0.5, gain: 0.4, attack: 0.002, tau: 0.12, filter: 'bp', cutoff: 5200, q: 0.8 });
    },
  },
};

export const DRUM_IDS = Object.keys(DRUMS) as readonly DrumId[];

export function renderDrum(id: DrumId): Float32Array {
  const pcm = new Pcm(DRUMS[id].seconds);
  DRUMS[id].build(pcm);
  return pcm.finish(1.05);
}
