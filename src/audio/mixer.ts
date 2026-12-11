import type { GameMode } from '../sim/types.ts';

export interface MusicMix {
  readonly gain: number;
  /** Low-pass cutoff: menus push the band "behind a door" instead of cutting it. */
  readonly cutoffHz: number;
}

export const MODE_MIX: Readonly<Record<GameMode, MusicMix>> = {
  title: { gain: 0.62, cutoffHz: 2600 },
  playing: { gain: 1, cutoffHz: 5200 },
  paused: { gain: 0.22, cutoffHz: 750 },
  level_up: { gain: 0.4, cutoffHz: 1300 },
  chest: { gain: 0.26, cutoffHz: 1500 },
  shrine_blessing: { gain: 0.36, cutoffHz: 1200 },
  gameover: { gain: 0.16, cutoffHz: 700 },
  victory: { gain: 0.2, cutoffHz: 2000 },
};

const SFX_BUS_GAIN = 1;
const MUSIC_BUS_GAIN = 0.27;
/** Inputs are scaled into the shaper's `[-1, 1]` domain so peaks up to +12 dBFS bend instead of clipping. */
const LIMITER_HEADROOM = 4;
const LIMITER_KNEE = 0.72;
const LIMITER_CEILING = 0.97;

/** Glides a param from wherever it is now; never jumps, so level changes cannot click. */
export function ramp(param: AudioParam, target: number, tauSec: number, nowSec: number): void {
  const from = param.value;
  param.cancelScheduledValues(nowSec);
  param.setValueAtTime(from, nowSec);
  param.setTargetAtTime(target, nowSec, tauSec);
}

/** Transparent below the knee, then bends asymptotically toward the ceiling. Never exceeds it. */
export function softLimit(x: number): number {
  const mag = Math.abs(x);
  if (mag <= LIMITER_KNEE) return x;
  const span = LIMITER_CEILING - LIMITER_KNEE;
  return Math.sign(x) * (LIMITER_KNEE + span * Math.tanh((mag - LIMITER_KNEE) / span));
}

function limiterCurve(): Float32Array<ArrayBuffer> {
  const n = 4097;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) curve[i] = softLimit(((i / (n - 1)) * 2 - 1) * LIMITER_HEADROOM);
  return curve;
}

/**
 * Bus graph:
 *   music -> muffle LP -> duck -> sting dip -> music level --+
 *   sfx -----------------------------------> sfx level ------+-> master -> compressor -> soft limiter -> out
 */
export class Mixer {
  readonly musicIn: BiquadFilterNode;
  readonly sfxIn: GainNode;
  private readonly ctx: BaseAudioContext;
  private readonly duck: GainNode;
  private readonly dip: GainNode;
  private readonly musicLevel: GainNode;
  private readonly master: GainNode;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.musicIn = ctx.createBiquadFilter();
    this.musicIn.type = 'lowpass';
    this.musicIn.frequency.value = MODE_MIX.title.cutoffHz;
    this.musicIn.Q.value = 0.5;
    this.duck = ctx.createGain();
    this.duck.gain.value = MODE_MIX.title.gain;
    this.dip = ctx.createGain();
    this.musicLevel = ctx.createGain();
    this.sfxIn = ctx.createGain();
    this.master = ctx.createGain();

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    const headroom = ctx.createGain();
    headroom.gain.value = 1 / LIMITER_HEADROOM;
    const limiter = ctx.createWaveShaper();
    limiter.curve = limiterCurve();

    this.musicIn.connect(this.duck);
    this.duck.connect(this.dip);
    this.dip.connect(this.musicLevel);
    this.musicLevel.connect(this.master);
    this.sfxIn.connect(this.master);
    this.master.connect(comp);
    comp.connect(headroom);
    headroom.connect(limiter);
    limiter.connect(ctx.destination);
  }

  setLevels(music: number, sfx: number): void {
    const now = this.ctx.currentTime;
    ramp(this.musicLevel.gain, music * MUSIC_BUS_GAIN, 0.04, now);
    ramp(this.sfxIn.gain, sfx * SFX_BUS_GAIN, 0.02, now);
  }

  setMaster(audible: boolean): void {
    ramp(this.master.gain, audible ? 1 : 0, audible ? 0.06 : 0.025, this.ctx.currentTime);
  }

  setMode(mode: GameMode): void {
    const mix = MODE_MIX[mode];
    const now = this.ctx.currentTime;
    const tau = mix.gain < this.duck.gain.value ? 0.1 : 0.28;
    ramp(this.duck.gain, mix.gain, tau, now);
    ramp(this.musicIn.frequency, mix.cutoffHz, tau, now);
  }

  /** Briefly tucks the music under a fanfare or boss sting. */
  dipMusic(holdSec: number): void {
    const now = this.ctx.currentTime;
    ramp(this.dip.gain, 0.45, 0.06, now);
    this.dip.gain.setTargetAtTime(1, now + holdSec, 0.4);
  }
}
