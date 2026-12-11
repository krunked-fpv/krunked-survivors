/**
 * Public audio facade: procedural SFX + biome soundtrack behind one polyphony
 * budget, one master limiter, and an unlock path that survives iOS Safari.
 */
import type { BiomeId } from '../sim/biomes.ts';
import type { GameMode, SimAudioCue } from '../sim/types.ts';
import { CueFeel } from './cueFeel.ts';
import { PCM_RATE, type Pcm } from './dsp.ts';
import { Mixer } from './mixer.ts';
import { MAX_MUSIC_VOICES, MusicPlayer } from './musicPlayer.ts';
import {
  loadAudioSettings,
  nextAudioLevel,
  nextMusicLevel,
  saveAudioSettings,
  type AudioSettings,
  type AudioSettingsStorage,
} from './settings.ts';
import { SFX_BANK, SFX_IDS, TUNED_TONIC_MIDI, XP_RENDER_MIDI, prepareSfx, renderDrum, sfxVariants, type SfxId } from './sfxBank.ts';
import { SONGS, type DrumId } from './songs.ts';
import { MultiKillLadder, XpLadder, semitonesToRate } from './theory.ts';
import { VoiceBudget } from './voiceBudget.ts';

/** Ceiling on simultaneous source nodes across SFX and music. */
export const MAX_VOICES = 56;
export const MAX_SFX_VOICES = 18;
/** Shifts XP pickup base pitch one octave below the active song's tonic (out of the piercing upper register). */
export const XP_OCTAVE_OFFSET = -12;

const PUMP_INTERVAL_MS = 40;
const HIDE_FADE_MS = 140;
const STEAL_FADE_SEC = 0.035;
/** SFX + music + fading steals add up to `MAX_VOICES`, so a horde can never starve the band. */
const MAX_STEAL_TAILS = MAX_VOICES - MAX_SFX_VOICES - MAX_MUSIC_VOICES;
const PREWARM_SLICE_MS = 4;
const PREWARM_GAP_MS = 24;
/** Rendered first so the opening seconds of a run never synthesize on demand. */
const PREWARM_FIRST: readonly SfxId[] = ['ui_hover', 'ui_select', 'hit', 'kill', 'xp', 'crit', 'multi_kill', 'kill_elite', 'whip', 'bolt', 'blade', 'hurt'];
/** Anything that tells the player a blow landed. */
const IMPACT_CUES: ReadonlySet<SimAudioCue> = new Set(['hit', 'crit', 'kill', 'kill_elite', 'blade_hit', 'cleaver_hit', 'boss_kill']);

export interface AudioEngineDeps {
  readonly createContext: () => AudioContext | null;
  readonly storage: AudioSettingsStorage | null;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  /** Wall clock in milliseconds (pre-warm time slicing only). */
  readonly now: () => number;
  readonly random: () => number;
}

export interface AudioDebugInfo {
  readonly contextState: string;
  readonly song: BiomeId | null;
  readonly bossLayer: boolean;
  readonly voices: number;
  readonly peakVoices: number;
  readonly stolen: number;
  readonly droppedByCap: number;
  readonly droppedByCooldown: number;
  readonly prewarmed: number;
  readonly settings: AudioSettings;
}

export interface AudioEngine {
  /** Call from any user gesture; creates/resumes the context as needed. */
  unlock(): void;
  isUnlocked(): boolean;
  playCues(cues: readonly SimAudioCue[]): void;
  playSfx(id: SfxId): void;
  /** Cheap per-frame sync: picks song, ducking, boss layer, and end-of-run stings. */
  syncScene(mode: GameMode, biomeId: BiomeId, bossActive: boolean): void;
  setPageHidden(hidden: boolean): void;
  getSettings(): AudioSettings;
  toggleMuted(): void;
  cycleMusic(): void;
  cycleSfx(): void;
  onSettingsChange(listener: (settings: AudioSettings) => void): void;
  /** Renders the SFX bank across idle slices. */
  prewarm(): void;
  getDebugInfo(): AudioDebugInfo;
}

interface Rig {
  readonly ctx: AudioContext;
  readonly mixer: Mixer;
  readonly music: MusicPlayer;
  readonly budget: VoiceBudget;
}

export function createAudioEngine(deps: AudioEngineDeps): AudioEngine {
  let rig: Rig | null = null;
  let gestured = false;
  let hidden = false;
  let pumping = false;
  let settings = loadAudioSettings(deps.storage);
  let mode: GameMode = 'title';
  let biomeId: BiomeId = 'ashwood_courtyard';
  let bossActive = false;
  const xpLadder = new XpLadder();
  const multiKillLadder = new MultiKillLadder();
  const feel = new CueFeel(deps.random);
  /** Randomized cooldown stretch each `cooldownSpread` cue drew when it last played. */
  const cooldownMul = new Map<SfxId, number>();
  const listeners: ((settings: AudioSettings) => void)[] = [];
  const pcmCache = new Map<string, Float32Array>();
  const buffers = new Map<string, AudioBuffer>();

  // ---- PCM / buffers -----------------------------------------------------

  const takeKey = (id: SfxId, variant: number): string => (variant === 0 ? id : `${id}#${variant}`);

  function pcmFor(id: SfxId, variant: number): Float32Array {
    const key = takeKey(id, variant);
    let pcm = pcmCache.get(key);
    if (!pcm) {
      pcm = prepareSfx(id, variant).finish();
      pcmCache.set(key, pcm);
    }
    return pcm;
  }

  function bufferFor(ctx: BaseAudioContext, key: string, render: () => Float32Array): AudioBuffer {
    let buffer = buffers.get(key);
    if (!buffer) {
      const pcm = render();
      buffer = ctx.createBuffer(1, pcm.length, PCM_RATE);
      buffer.getChannelData(0).set(pcm);
      buffers.set(key, buffer);
    }
    return buffer;
  }

  function prewarm(): void {
    const queue = [...new Set([...PREWARM_FIRST, ...SFX_IDS])].flatMap((id) =>
      Array.from({ length: sfxVariants(id) }, (_, variant) => ({ id, variant })),
    );
    let job: { readonly key: string; readonly pcm: Pcm } | null = null;
    const slice = (): void => {
      const deadline = deps.now() + PREWARM_SLICE_MS;
      do {
        if (!job) {
          const take = queue.shift();
          if (take === undefined) return;
          const key = takeKey(take.id, take.variant);
          if (pcmCache.has(key)) continue;
          job = { key, pcm: prepareSfx(take.id, take.variant) };
        }
        if (!job.pcm.step()) {
          // A gameplay cue may have rendered this take on demand meanwhile
          if (!pcmCache.has(job.key)) pcmCache.set(job.key, job.pcm.finish());
          job = null;
        }
      } while (deps.now() < deadline);
      deps.setTimeout(slice, PREWARM_GAP_MS);
    };
    deps.setTimeout(slice, PREWARM_GAP_MS);
  }

  // ---- Context lifecycle -------------------------------------------------

  function buildRig(): Rig | null {
    const ctx = deps.createContext();
    if (!ctx) return null;
    buffers.clear();
    const mixer = new Mixer(ctx);
    const budget = new VoiceBudget({
      maxTotal: MAX_VOICES,
      maxSfx: MAX_SFX_VOICES,
      maxMusic: MAX_MUSIC_VOICES,
      stealTailSec: STEAL_FADE_SEC,
      maxStealTails: MAX_STEAL_TAILS,
    });
    const music = new MusicPlayer({
      ctx,
      out: mixer.musicIn,
      budget,
      drumBuffer: (id: DrumId) => bufferFor(ctx, `drum:${id}`, () => renderDrum(id)),
    });
    mixer.setLevels(settings.music, settings.sfx);
    mixer.setMaster(!settings.muted);
    mixer.setMode(mode);
    music.setBoss(bossActive);
    ctx.onstatechange = () => {
      if (ctx.state === 'running' && !hidden) mixer.setMaster(!settings.muted);
    };
    return { ctx, mixer, music, budget };
  }

  function resumeContext(ctx: AudioContext): void {
    try {
      // Must run synchronously inside the gesture for iOS; rejection just means "try next gesture"
      void Promise.resolve(ctx.resume()).catch(() => undefined);
    } catch {
      // Legacy webkitAudioContext can throw instead of rejecting
    }
  }

  function unlock(): void {
    gestured = true;
    if (hidden) return;
    if (!rig || rig.ctx.state === 'closed') {
      try {
        rig = buildRig();
      } catch {
        rig = null;
      }
      if (!rig) return;
    }
    if (!pumping) {
      pumping = true;
      deps.setInterval(pump, PUMP_INTERVAL_MS);
    }
    if (rig.ctx.state === 'running') return;
    resumeContext(rig.ctx);
    // A one-sample blip inside the gesture is what actually opens the output on older iOS
    try {
      const blip = rig.ctx.createBufferSource();
      blip.buffer = rig.ctx.createBuffer(1, 1, 22050);
      blip.connect(rig.ctx.destination);
      blip.start(0);
    } catch {
      // Non-fatal: resume() alone is enough everywhere else
    }
  }

  function setPageHidden(next: boolean): void {
    if (hidden === next) return;
    hidden = next;
    const r = rig;
    if (!r) return;
    if (hidden) {
      r.mixer.setMaster(false);
      deps.setTimeout(() => {
        if (hidden && r.ctx.state === 'running') {
          void Promise.resolve(r.ctx.suspend()).catch(() => undefined);
        }
      }, HIDE_FADE_MS);
    } else {
      if (r.ctx.state !== 'running') resumeContext(r.ctx);
      r.mixer.setMaster(!settings.muted);
    }
  }

  function pump(): void {
    if (!rig || hidden || rig.ctx.state !== 'running' || settings.muted || settings.music <= 0) return;
    rig.music.play(biomeId);
    rig.music.pump();
  }

  // ---- Playback ----------------------------------------------------------

  /** Plays one effect; returns `false` if it was throttled or there is nothing to play it on. */
  function playSfx(id: SfxId): boolean {
    if (!rig || hidden || rig.ctx.state !== 'running' || settings.muted || settings.sfx <= 0) return false;
    const { ctx, budget, mixer } = rig;
    const spec = SFX_BANK[id];
    const now = ctx.currentTime;
    const isXp = id.startsWith('xp');
    const ticket = budget.request({
      id,
      cooldownKey: isXp ? 'xp' : id,
      pool: 'sfx',
      priority: spec.priority,
      cooldownSec: spec.cooldownSec * (cooldownMul.get(id) ?? 1),
      nowSec: now,
      // Downward biome tonic transposition and pitch jitter stretch playback past rendered length
      durSec: spec.seconds * (isXp ? 1.35 : 1.2),
    });
    if (!ticket) {
      if (isXp) xpLadder.touch(now);
      return false;
    }
    if (spec.cooldownSpread) cooldownMul.set(id, 1 + deps.random() * spec.cooldownSpread);

    const tonic = SONGS[biomeId].tonicMidi;
    let rate = 1;
    let level = spec.gain;
    let cutoffHz: number | null = null;
    if (isXp) {
      const rung = xpLadder.next(now);
      rate = semitonesToRate(tonic + XP_OCTAVE_OFFSET + rung.semitones - XP_RENDER_MIDI);
      if (rung.shimmer) level *= 0.78;
    } else if (spec.cast) {
      // A weapon and its evolution are one loop to the player's ear
      const voicing = feel.cast(id.replace('_evo', ''), now);
      rate = voicing.rate;
      level *= voicing.gain;
      cutoffHz = voicing.cutoffHz;
    } else {
      let semitones = spec.tuned ? tonic - TUNED_TONIC_MIDI : 0;
      if (spec.rungs) semitones += spec.rungs[feel.pick(`${id}:rung`, spec.rungs.length)]!;
      if (id === 'multi_kill') {
        const rung = multiKillLadder.next(now);
        semitones += rung.semitones;
        if (rung.shimmer) level *= 0.6;
      }
      rate = semitonesToRate(semitones);
      if (spec.jitter) rate *= feel.rate(id, semitonesToRate(spec.jitter / 2) - 1);
    }

    const variant = feel.pick(id, sfxVariants(id));
    const src = ctx.createBufferSource();
    src.buffer = bufferFor(ctx, takeKey(id, variant), () => pcmFor(id, variant));
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = level;
    let tone: BiquadFilterNode | null = null;
    if (cutoffHz !== null) {
      tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = cutoffHz;
      tone.Q.value = 0.5;
      src.connect(tone);
      tone.connect(gain);
    } else {
      src.connect(gain);
    }
    gain.connect(mixer.sfxIn);
    src.onended = () => {
      src.disconnect();
      tone?.disconnect();
      gain.disconnect();
    };
    src.start(now);
    ticket.stop = () => {
      const t = ctx.currentTime;
      gain.gain.setTargetAtTime(0, t, STEAL_FADE_SEC / 6);
      src.stop(t + STEAL_FADE_SEC);
    };
    if (spec.priority === 4) mixer.dipMusic(spec.seconds * 0.6);
    return true;
  }

  /** Impacts first: they claim voices ahead of the casts, and tell the casts whether anything is being hit. */
  function playCues(cues: readonly SimAudioCue[]): void {
    if (cues.length === 0) return;
    let bigImpact = false;
    for (const cue of cues) {
      if (rig && IMPACT_CUES.has(cue)) feel.landed(rig.ctx.currentTime);
      if (cue === 'hit' || SFX_BANK[cue].cast) continue;
      const played = playSfx(cue);
      if (played && (cue === 'kill' || cue === 'kill_elite' || cue === 'crit')) bigImpact = true;
    }
    // The plain thud is redundant under a kill or crit, but covers for one that was throttled
    if (!bigImpact && cues.includes('hit')) playSfx('hit');
    for (const cue of cues) if (SFX_BANK[cue].cast) playSfx(cue);
  }

  // ---- Scene & settings --------------------------------------------------

  function syncScene(nextMode: GameMode, nextBiome: BiomeId, nextBoss: boolean): void {
    biomeId = nextBiome;
    if (nextBoss !== bossActive) {
      bossActive = nextBoss;
      rig?.music.setBoss(bossActive);
    }
    if (nextMode !== mode) {
      const prev = mode;
      mode = nextMode;
      rig?.mixer.setMode(mode);
      if (mode === 'gameover' || mode === 'victory') playSfx(mode);
      else if (mode === 'paused') playSfx('ui_back');
      else if (prev === 'paused') playSfx('ui_select');
    }
  }

  function applySettings(patch: Partial<AudioSettings>): void {
    settings = { ...settings, ...patch };
    saveAudioSettings(deps.storage, settings);
    if (rig) {
      rig.mixer.setLevels(settings.music, settings.sfx);
      rig.mixer.setMaster(!settings.muted && !hidden);
    }
    for (const listener of listeners) listener(settings);
  }

  return {
    unlock,
    isUnlocked: () => gestured,
    playCues,
    playSfx: (id) => void playSfx(id),
    syncScene,
    setPageHidden,
    getSettings: () => settings,
    toggleMuted: () => applySettings({ muted: !settings.muted }),
    cycleMusic: () => applySettings({ music: nextMusicLevel(settings.music) }),
    cycleSfx: () => applySettings({ sfx: nextAudioLevel(settings.sfx) }),
    onSettingsChange: (listener) => {
      listeners.push(listener);
    },
    prewarm,
    getDebugInfo: () => ({
      contextState: rig?.ctx.state ?? 'none',
      song: rig?.music.songId ?? null,
      bossLayer: rig?.music.bossLayerOn ?? false,
      voices: rig ? rig.budget.activeCount(rig.ctx.currentTime) : 0,
      peakVoices: rig?.budget.peak ?? 0,
      stolen: rig?.budget.stolen ?? 0,
      droppedByCap: rig?.budget.droppedByCap ?? 0,
      droppedByCooldown: rig?.budget.droppedByCooldown ?? 0,
      prewarmed: pcmCache.size,
      settings,
    }),
  };
}

type LegacyAudioWindow = Window & { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };

function resolveStorage(): AudioSettingsStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Wires the engine to the real browser: gesture unlock, tab visibility, and persistence. */
export function createBrowserAudio(): AudioEngine {
  const engine = createAudioEngine({
    createContext: () => {
      const win = window as LegacyAudioWindow;
      const Ctor = win.AudioContext ?? win.webkitAudioContext;
      return Ctor ? new Ctor() : null;
    },
    storage: resolveStorage(),
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    now: () => performance.now(),
    random: Math.random,
  });

  // Touch `pointerdown`/`touchstart` do not count as activation on every WebKit/Chromium
  // build, so also listen to the release events. Kept for the page lifetime: iOS can
  // re-interrupt the context at any time (calls, Siri, lock screen).
  for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'keydown']) {
    window.addEventListener(type, () => engine.unlock(), { capture: true, passive: true });
  }
  const syncVisibility = (): void => engine.setPageHidden(document.visibilityState === 'hidden');
  document.addEventListener('visibilitychange', syncVisibility);
  window.addEventListener('pagehide', () => engine.setPageHidden(true));
  window.addEventListener('pageshow', syncVisibility);
  engine.prewarm();
  return engine;
}
