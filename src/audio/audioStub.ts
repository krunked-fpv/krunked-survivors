import type { SimAudioCue } from '../sim/index.ts';

/**
 * First-gesture Web Audio unlock stub with lightweight clean-room retro synth ticks.
 * Zero external audio assets; safe no-op in headless or restricted Safari/Tesla contexts.
 */
export interface AudioEngine {
  unlock(): void;
  isUnlocked(): boolean;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  playCues(cues: readonly SimAudioCue[]): void;
}

type AudioCtor = typeof AudioContext;

export function createAudioStub(): AudioEngine {
  let ctx: AudioContext | null = null;
  let unlocked = false;
  let muted = false;
  let xpPitchStep = 0;
  let lastXpMs = 0;

  function unlock(): void {
    if (unlocked && ctx && ctx.state === 'running') {
      return;
    }
    const win = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
    const Ctor = win.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) {
      unlocked = true;
      return;
    }
    try {
      const instance = ctx ?? new Ctor();
      ctx = instance;
      if (instance.state === 'suspended') {
        void instance.resume();
      }
      unlocked = true;
    } catch {
      unlocked = false;
    }
  }

  function tone(freq: number, endFreq: number, durSec: number, type: OscillatorType, gainPeak: number): void {
    if (!ctx || muted || ctx.state !== 'running') {
      return;
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durSec);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durSec + 0.01);
  }

  function playCue(cue: SimAudioCue): void {
    switch (cue) {
      case 'whip':
        tone(340, 110, 0.09, 'sawtooth', 0.028);
        break;
      case 'bolt':
        tone(640, 420, 0.06, 'triangle', 0.025);
        break;
      case 'cleaver':
        tone(280, 190, 0.08, 'square', 0.018);
        break;
      case 'blade':
        tone(460, 580, 0.09, 'triangle', 0.018);
        break;
      case 'strike':
        tone(520, 95, 0.14, 'sawtooth', 0.032);
        break;
      case 'frost':
        tone(820, 390, 0.16, 'sine', 0.03);
        break;
      case 'hit':
        tone(175, 95, 0.035, 'square', 0.014);
        break;
      case 'crit':
        tone(420, 210, 0.065, 'sawtooth', 0.025);
        break;
      case 'kill':
        tone(220, 82, 0.07, 'triangle', 0.024);
        break;
      case 'xp': {
        const nowMs = performance.now();
        xpPitchStep = nowMs - lastXpMs < 420 ? Math.min(10, xpPitchStep + 1) : 0;
        lastXpMs = nowMs;
        const base = 520 * Math.pow(1.06, xpPitchStep);
        tone(base, base * 1.25, 0.055, 'sine', 0.024);
        break;
      }
      case 'levelup':
        tone(440, 660, 0.14, 'triangle', 0.04);
        break;
      case 'chest':
        tone(523, 1046, 0.24, 'triangle', 0.045);
        break;
      case 'hurt':
        tone(140, 62, 0.12, 'sawtooth', 0.04);
        break;
      case 'prop_break':
        tone(200, 90, 0.08, 'square', 0.02);
        break;
      case 'boss':
        tone(110, 58, 0.34, 'sawtooth', 0.045);
        break;
      default:
        break;
    }
  }

  return {
    unlock,
    isUnlocked: () => unlocked,
    setMuted: (value: boolean) => {
      muted = value;
    },
    isMuted: () => muted,
    playCues(cues: readonly SimAudioCue[]) {
      if (!unlocked || muted || cues.length === 0) {
        return;
      }
      for (let i = 0; i < cues.length; i += 1) {
        playCue(cues[i]!);
      }
    },
  };
}
