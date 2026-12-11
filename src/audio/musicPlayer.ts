import type { BiomeId } from '../sim/biomes.ts';
import { HARMONICS, type WaveName } from './dsp.ts';
import { StepScheduler } from './scheduler.ts';
import { SONGS, type DrumId, type InstrumentId, type MelodicInstrument, type NoteEvent } from './songs.ts';
import { STEPS_PER_BAR, midiToHz } from './theory.ts';
import type { VoiceBudget } from './voiceBudget.ts';

export const MAX_MUSIC_VOICES = 34;

const LOOKAHEAD_SEC = 0.18;
const START_DELAY_SEC = 0.12;
const CROSSFADE_TAU_SEC = 0.16;
const RETIRE_SEC = 1.6;
const STEPS_PER_BEAT = 4;
/** Plucks ring for this many decay constants, then a short release closes them without a click. */
const PLUCK_TAUS = 3;

interface Patch {
  readonly wave: WaveName;
  readonly gain: number;
  readonly cutoff: number;
  readonly cutoffEnd: number;
  readonly attack: number;
  /** Pluck decay constant; `0` sustains for the note length, then releases. */
  readonly tau: number;
  readonly release: number;
  /** Detuned pair width in cents (`0` = single oscillator). */
  readonly detune: number;
  /** Adds an inharmonic bell partial. */
  readonly partial?: number;
  readonly vibrato?: boolean;
  readonly pan: number;
  readonly send: number;
}

const PATCHES: Readonly<Record<MelodicInstrument, Patch>> = {
  bass: { wave: 'bass', gain: 0.4, cutoff: 1500, cutoffEnd: 420, attack: 0.004, tau: 0, release: 0.05, detune: 0, pan: 0, send: 0 },
  harpsi: { wave: 'harpsi', gain: 0.17, cutoff: 4600, cutoffEnd: 1500, attack: 0.002, tau: 0.11, release: 0.05, detune: 0, pan: -0.28, send: 0.16 },
  bell: { wave: 'glass', gain: 0.2, cutoff: 5200, cutoffEnd: 2400, attack: 0.002, tau: 0.26, release: 0.05, detune: 0, partial: 2.76, pan: 0.26, send: 0.34 },
  organ: { wave: 'organ', gain: 0.1, cutoff: 1900, cutoffEnd: 1500, attack: 0.07, tau: 0, release: 0.16, detune: 0, pan: 0, send: 0.1 },
  lead: { wave: 'reed', gain: 0.2, cutoff: 3000, cutoffEnd: 1900, attack: 0.02, tau: 0, release: 0.12, detune: 11, vibrato: true, pan: 0.08, send: 0.28 },
  stab: { wave: 'brass', gain: 0.2, cutoff: 2300, cutoffEnd: 520, attack: 0.006, tau: 0.075, release: 0.05, detune: 0, pan: 0, send: 0.06 },
  drone: { wave: 'organ', gain: 0.14, cutoff: 700, cutoffEnd: 420, attack: 0.12, tau: 0, release: 0.2, detune: 0, pan: 0, send: 0 },
};

const DRUM_MIX: Readonly<Record<DrumId, { readonly gain: number; readonly pan: number; readonly sec: number }>> = {
  kick: { gain: 0.62, pan: 0, sec: 0.32 },
  snare: { gain: 0.34, pan: 0.04, sec: 0.24 },
  hat: { gain: 0.11, pan: 0.22, sec: 0.09 },
  tom: { gain: 0.4, pan: -0.16, sec: 0.36 },
  crash: { gain: 0.13, pan: -0.2, sec: 1.3 },
};

function isDrum(inst: InstrumentId): inst is DrumId {
  return inst in DRUM_MIX;
}

/** Simultaneous source nodes one note occupies in the voice budget. */
export function noteCost(note: NoteEvent): number {
  if (isDrum(note.inst)) return 1;
  const patch = PATCHES[note.inst];
  return (patch.detune > 0 ? 2 : 1) + (patch.partial ? 1 : 0);
}

export function noteDurationSec(note: NoteEvent, stepSec: number): number {
  if (isDrum(note.inst)) return DRUM_MIX[note.inst].sec;
  const patch = PATCHES[note.inst];
  return patch.tau > 0 ? patch.attack + patch.tau * PLUCK_TAUS + patch.release : note.len * stepSec + patch.release;
}

export interface MusicPlayerDeps {
  readonly ctx: BaseAudioContext;
  readonly out: AudioNode;
  readonly budget: VoiceBudget;
  readonly drumBuffer: (id: DrumId) => AudioBuffer;
}

/** One running song: own gain (for crossfades), boss bus, echo send, and scheduler. */
class SongVoice {
  readonly id: BiomeId;
  readonly scheduler: StepScheduler;
  bossOn = false;
  retireAtSec = Number.POSITIVE_INFINITY;
  private readonly deps: MusicPlayerDeps;
  private readonly waves: ReadonlyMap<WaveName, PeriodicWave>;
  private readonly songGain: GainNode;
  private readonly bossGain: GainNode;
  private readonly echoIn: GainNode;
  private readonly echoTail: readonly AudioNode[];
  private readonly lfo: OscillatorNode;
  private readonly lfoDepth: GainNode;
  private readonly buses = new Map<string, GainNode>();

  constructor(id: BiomeId, deps: MusicPlayerDeps, waves: ReadonlyMap<WaveName, PeriodicWave>, isBossActive: () => boolean) {
    this.id = id;
    this.deps = deps;
    this.waves = waves;
    const { ctx, out } = deps;
    const song = SONGS[id];

    this.songGain = ctx.createGain();
    this.songGain.connect(out);
    this.bossGain = ctx.createGain();
    this.bossGain.gain.value = 0;
    this.bossGain.connect(this.songGain);

    // Tempo-synced dotted-eighth echo: cheap cathedral space without a convolver
    this.echoIn = ctx.createGain();
    const delay = ctx.createDelay(1);
    delay.delayTime.value = (60 / song.bpm / 4) * 3;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 2200;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.34;
    this.echoIn.connect(delay);
    delay.connect(damp);
    damp.connect(feedback);
    feedback.connect(delay);
    damp.connect(this.songGain);
    this.echoTail = [delay, damp, feedback];

    this.lfo = ctx.createOscillator();
    this.lfo.frequency.value = 5.2;
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 9;
    this.lfo.connect(this.lfoDepth);
    this.lfo.start(ctx.currentTime);

    this.scheduler = new StepScheduler({
      bpm: song.bpm,
      lookaheadSec: LOOKAHEAD_SEC,
      onStep: (step, timeSec) => {
        // Boss layer enters on the beat and leaves immediately (the kill sting covers the seam)
        if (!this.bossOn && isBossActive() && step % STEPS_PER_BEAT === 0) this.setBossOn(true, timeSec);
        const index = step % (song.bars * STEPS_PER_BAR);
        this.playAll(song.base[index]!, timeSec, this.songGain);
        if (this.bossOn) this.playAll(song.boss[index]!, timeSec, this.bossGain);
      },
    });
    this.scheduler.start(ctx.currentTime + START_DELAY_SEC);
  }

  setBossOn(on: boolean, atSec: number): void {
    if (this.bossOn === on) return;
    this.bossOn = on;
    const gain = this.bossGain.gain;
    gain.cancelScheduledValues(atSec);
    gain.setTargetAtTime(on ? 1 : 0, atSec, on ? 0.12 : 0.22);
  }

  fadeOut(nowSec: number): void {
    this.scheduler.stop();
    this.songGain.gain.setTargetAtTime(0, nowSec, CROSSFADE_TAU_SEC);
    this.retireAtSec = nowSec + RETIRE_SEC;
  }

  dispose(): void {
    this.lfo.stop();
    for (const node of [this.lfo, this.lfoDepth, this.songGain, this.bossGain, this.echoIn, ...this.echoTail]) node.disconnect();
    for (const bus of this.buses.values()) bus.disconnect();
  }

  private bus(inst: InstrumentId, layer: GainNode): GainNode {
    const key = `${layer === this.bossGain ? 'boss' : 'base'}:${inst}`;
    const cached = this.buses.get(key);
    if (cached) return cached;
    const { ctx } = this.deps;
    const node = ctx.createGain();
    const pan = isDrum(inst) ? DRUM_MIX[inst].pan : PATCHES[inst].pan;
    // StereoPanner arrived in Safari 14.1; older WebKit simply stays centered
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      node.connect(panner);
      panner.connect(layer);
    } else {
      node.connect(layer);
    }
    const send = isDrum(inst) ? 0 : PATCHES[inst].send;
    if (send > 0) {
      const sendGain = ctx.createGain();
      sendGain.gain.value = send;
      node.connect(sendGain);
      sendGain.connect(this.echoIn);
    }
    this.buses.set(key, node);
    return node;
  }

  private playAll(notes: readonly NoteEvent[], timeSec: number, layer: GainNode): void {
    for (let i = 0; i < notes.length; i += 1) this.playNote(notes[i]!, timeSec, layer);
  }

  private playNote(note: NoteEvent, timeSec: number, layer: GainNode): void {
    const { ctx, budget } = this.deps;
    const now = ctx.currentTime;
    const t = Math.max(now, timeSec);
    const durSec = noteDurationSec(note, this.scheduler.stepSec);
    const ticket = budget.request({
      id: 'music',
      pool: 'music',
      priority: 0,
      cooldownSec: 0,
      nowSec: now,
      startSec: t,
      durSec,
      cost: noteCost(note),
    });
    if (!ticket) return;
    const out = this.bus(note.inst, layer);
    if (isDrum(note.inst)) this.playDrum(note.inst, note.vel, t, out);
    else this.playTone(PATCHES[note.inst], note, t, durSec, out);
  }

  private playDrum(id: DrumId, vel: number, t: number, out: AudioNode): void {
    const { ctx, drumBuffer } = this.deps;
    const src = ctx.createBufferSource();
    src.buffer = drumBuffer(id);
    const gain = ctx.createGain();
    gain.gain.value = vel * DRUM_MIX[id].gain;
    src.connect(gain);
    gain.connect(out);
    src.onended = () => {
      src.disconnect();
      gain.disconnect();
    };
    src.start(t);
  }

  private playTone(patch: Patch, note: NoteEvent, t: number, durSec: number, out: AudioNode): void {
    const { ctx } = this.deps;
    const hz = midiToHz(note.midi);
    const end = t + durSec;
    const peak = patch.gain * note.vel;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(patch.cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(patch.cutoffEnd, t + Math.min(durSec, 0.35));
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + patch.attack);
    if (patch.tau > 0) {
      amp.gain.setTargetAtTime(0, t + patch.attack, patch.tau);
      amp.gain.setTargetAtTime(0, end - patch.release, patch.release / 5);
    } else {
      amp.gain.setValueAtTime(peak, Math.max(t + patch.attack, end - patch.release));
      amp.gain.linearRampToValueAtTime(0, end);
    }
    filter.connect(amp);
    amp.connect(out);

    const oscillators: OscillatorNode[] = [];
    const trims: GainNode[] = [];
    const addOsc = (freq: number, cents: number, wave: PeriodicWave | null, level: number): void => {
      const osc = ctx.createOscillator();
      if (wave) osc.setPeriodicWave(wave);
      osc.frequency.value = freq;
      osc.detune.value = cents;
      if (patch.vibrato) this.lfoDepth.connect(osc.detune);
      if (level === 1) {
        osc.connect(filter);
      } else {
        const trim = ctx.createGain();
        trim.gain.value = level;
        osc.connect(trim);
        trim.connect(filter);
        trims.push(trim);
      }
      osc.start(t);
      osc.stop(end);
      oscillators.push(osc);
    };
    const wave = this.waves.get(patch.wave) ?? null;
    if (patch.detune > 0) {
      addOsc(hz, -patch.detune / 2, wave, 0.55);
      addOsc(hz, patch.detune / 2, wave, 0.55);
    } else {
      addOsc(hz, 0, wave, 1);
    }
    if (patch.partial) addOsc(hz * patch.partial, 0, null, 0.16);

    oscillators[0]!.onended = () => {
      for (const osc of oscillators) {
        // Unhook the shared vibrato LFO too, or the dead oscillator stays referenced
        if (patch.vibrato) {
          try {
            this.lfoDepth.disconnect(osc.detune);
          } catch {
            // Already torn down with the song
          }
        }
        osc.disconnect();
      }
      for (const trim of trims) trim.disconnect();
      filter.disconnect();
      amp.disconnect();
    };
  }
}

export class MusicPlayer {
  private readonly deps: MusicPlayerDeps;
  private readonly waves = new Map<WaveName, PeriodicWave>();
  private current: SongVoice | null = null;
  private retired: SongVoice[] = [];
  private bossActive = false;

  constructor(deps: MusicPlayerDeps) {
    this.deps = deps;
    for (const patch of Object.values(PATCHES)) {
      if (this.waves.has(patch.wave)) continue;
      const amps = HARMONICS[patch.wave];
      const real = new Float32Array(amps.length + 1);
      const imag = new Float32Array(amps.length + 1);
      amps.forEach((a, i) => {
        imag[i + 1] = a;
      });
      this.waves.set(patch.wave, deps.ctx.createPeriodicWave(real, imag));
    }
  }

  get songId(): BiomeId | null {
    return this.current?.id ?? null;
  }

  get bossLayerOn(): boolean {
    return this.current?.bossOn ?? false;
  }

  play(id: BiomeId): void {
    if (this.current?.id === id) return;
    if (this.current) {
      this.current.fadeOut(this.deps.ctx.currentTime);
      this.retired.push(this.current);
    }
    this.current = new SongVoice(id, this.deps, this.waves, () => this.bossActive);
  }

  setBoss(active: boolean): void {
    this.bossActive = active;
    if (!active) this.current?.setBossOn(false, this.deps.ctx.currentTime);
  }

  pump(): void {
    const now = this.deps.ctx.currentTime;
    this.current?.scheduler.pump(now);
    if (this.retired.length > 0) {
      for (const voice of this.retired) if (now >= voice.retireAtSec) voice.dispose();
      this.retired = this.retired.filter((voice) => now < voice.retireAtSec);
    }
  }
}
