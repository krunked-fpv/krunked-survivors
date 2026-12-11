import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GameMode } from '../sim/types.ts';
import { MAX_VOICES, XP_OCTAVE_OFFSET, createAudioEngine, type AudioEngine } from './audioEngine.ts';
import { PCM_RATE } from './dsp.ts';
import { MODE_MIX, softLimit } from './mixer.ts';
import { AUDIO_SETTINGS_KEY, type AudioSettingsStorage } from './settings.ts';
import { SFX_BANK, SFX_IDS, TUNED_TONIC_MIDI, XP_COOLDOWN_SEC, XP_RENDER_MIDI, type SfxId } from './sfxBank.ts';
import { SONGS } from './songs.ts';
import { XP_LADDER_SEMITONES } from './theory.ts';
import { FakeAudioContext, type FakeNode } from './testing/fakeAudioContext.ts';

interface Rig {
  readonly ctx: FakeAudioContext;
  readonly engine: AudioEngine;
  readonly created: () => number;
  /** Advances the audio clock and runs the scheduler pump plus due timeouts. */
  advance: (sec: number) => void;
}

function rig(opts: { storage?: AudioSettingsStorage | null; noContext?: boolean; random?: () => number } = {}): Rig {
  const ctx = new FakeAudioContext();
  let created = 0;
  let pump: (() => void) | null = null;
  const timeouts: { at: number; fn: () => void }[] = [];
  let wall = 0;
  const engine = createAudioEngine({
    createContext: () => {
      created += 1;
      return opts.noContext ? null : (ctx as unknown as AudioContext);
    },
    storage: opts.storage ?? null,
    setInterval: (fn) => { pump = fn; return 1; },
    setTimeout: (fn, ms) => { timeouts.push({ at: wall + ms / 1000, fn }); return timeouts.length; },
    now: () => wall * 1000,
    random: opts.random ?? (() => 0.5),
  });
  return {
    ctx,
    engine,
    created: () => created,
    advance(sec) {
      for (let t = 0; t < sec - 1e-9; t += 0.04) {
        wall += 0.04;
        if (ctx.state === 'running') ctx.currentTime += 0.04;
        for (const item of timeouts.splice(0)) {
          if (item.at <= wall) item.fn();
          else timeouts.push(item);
        }
        pump?.();
      }
    },
  };
}

const scene = (engine: AudioEngine, mode: GameMode, bossActive = false, biomeId: 'ashwood_courtyard' | 'ember_sanctum' | 'dusk_iron_moor' = 'ashwood_courtyard'): void =>
  engine.syncScene(mode, biomeId, bossActive);

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

const last = <T>(items: readonly T[]): T => items[items.length - 1]!;
/** Total gain a source passes through on its way to the SFX bus. */
function voiceGain(src: FakeNode): number {
  let gain = 1;
  for (let node = src.connected[0] as FakeNode | undefined; node; node = node.connected[0] as FakeNode | undefined) {
    if (node.gain.events.length > 0) break;
    gain *= node.gain.value;
  }
  return gain;
}
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 0x100000000;
  };
}
const shaped = (n: FakeNode): boolean => n.gain.events.some((e) => e.kind === 'target');

describe('audio unlock', () => {
  it('never creates or resumes a context before a user gesture', () => {
    const r = rig();
    scene(r.engine, 'playing');
    r.engine.playCues(['hit', 'xp']);
    assert.equal(r.created(), 0);
    assert.equal(r.engine.isUnlocked(), false);
    r.engine.unlock();
    assert.equal(r.created(), 1);
    assert.equal(r.ctx.resumeCalls, 1);
    assert.equal(r.engine.isUnlocked(), true);
  });

  it('re-resumes an iOS "interrupted" context on the next gesture without rebuilding it', () => {
    const r = rig();
    r.engine.unlock();
    r.ctx.state = 'interrupted';
    r.engine.unlock();
    assert.equal(r.created(), 1);
    assert.equal(r.ctx.resumeCalls, 2);
    r.engine.unlock();
    assert.equal(r.ctx.resumeCalls, 2, 'already running: no redundant resume');
  });

  it('swallows rejected resume() promises', async () => {
    const r = rig();
    r.ctx.resumeRejects = true;
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown): void => { unhandled.push(err); };
    process.on('unhandledRejection', onUnhandled);
    r.engine.unlock();
    await settle();
    await settle();
    process.off('unhandledRejection', onUnhandled);
    assert.deepEqual(unhandled, []);
  });

  it('is a safe no-op without Web Audio support', () => {
    const r = rig({ noContext: true });
    r.engine.unlock();
    scene(r.engine, 'playing');
    assert.doesNotThrow(() => r.engine.playCues([...SFX_IDS].slice(0, 4) as never));
    r.advance(1);
  });
});

describe('sound effects', () => {
  it('plays one buffer source per cue and honours cooldowns', () => {
    const r = rig();
    r.engine.unlock();
    r.engine.playCues(['whip', 'strike']);
    assert.equal(r.ctx.started('buffer').length, 2);
    r.engine.playCues(['whip']);
    assert.equal(r.ctx.started('buffer').length, 2, 'same-instant repeat is throttled');
  });

  it('drops the generic hit tick when a kill or crit already lands that frame', () => {
    const r = rig();
    r.engine.unlock();
    r.engine.playCues(['hit', 'kill']);
    assert.equal(r.ctx.started('buffer').length, 1);
  });

  it('XP ticks climb gently along the capped warm ladder, share a cooldown across tiers, and reset after idling', () => {
    assert.equal(XP_OCTAVE_OFFSET, -12);
    assert.equal(XP_RENDER_MIDI, 62);
    assert.ok(XP_COOLDOWN_SEC >= 0.065 && XP_COOLDOWN_SEC <= 0.075, `cooldown ${XP_COOLDOWN_SEC}`);
    assert.ok(XP_LADDER_SEMITONES[XP_LADDER_SEMITONES.length - 1]! <= 7, 'streak climb must stay <= 7 semitones');

    const r = rig();
    r.engine.unlock();
    const rates: number[] = [];
    for (let i = 0; i < XP_LADDER_SEMITONES.length; i += 1) {
      r.engine.playCues(['xp']);
      rates.push(last(r.ctx.started('buffer')).playbackRate.value);
      r.ctx.currentTime += XP_COOLDOWN_SEC + 0.005;
    }
    assert.ok(Math.abs(rates[0]! - 1) < 1e-6, `Ashwood base XP tick should sit at D4 (rate 1.0), got ${rates[0]}`);
    for (let i = 1; i < rates.length; i += 1) assert.ok(rates[i]! > rates[i - 1]!, `${rates}`);
    const maxClimbRatio = Math.pow(2, 7 / 12);
    assert.ok(rates[rates.length - 1]! <= rates[0]! * maxClimbRatio + 1e-6, `top rate ${rates[rates.length - 1]} exceeds +7st`);

    // Cross-tier XP triggers inside the shared 70 ms window are coalesced into the velvet ripple
    const beforeBurst = r.ctx.started('buffer').length;
    r.engine.playCues(['xp']);
    r.ctx.currentTime += 0.05;
    r.engine.playCues(['xp_amber']);
    r.ctx.currentTime += 0.015;
    r.engine.playCues(['xp_violet']);
    assert.equal(r.ctx.started('buffer').length, beforeBurst + 1, 'mixed XP tiers must share minimum cooldown');

    r.ctx.currentTime += 0.5;
    r.engine.playCues(['xp_prismatic']);
    assert.equal(last(r.ctx.started('buffer')).playbackRate.value, rates[0]);
  });

  it('a 10 second all-cues-every-tick horde stays under the global voice cap', () => {
    const r = rig();
    r.engine.unlock();
    scene(r.engine, 'playing', true);
    let worst = 0;
    for (let tick = 0; tick < 600; tick += 1) {
      r.engine.playCues(SFX_IDS.filter((id) => !id.startsWith('ui_') && id !== 'gameover' && id !== 'victory') as never);
      if (tick % 3 === 0) r.advance(0.04);
      worst = Math.max(worst, r.ctx.liveSources().length);
    }
    assert.ok(worst > 10, 'horde should actually be audible');
    assert.ok(worst <= MAX_VOICES, `${worst} live sources exceeds ${MAX_VOICES}`);
    assert.ok(r.engine.getDebugInfo().peakVoices <= MAX_VOICES);
  });

  it('disconnects finished voices so Safari can collect them', () => {
    const r = rig();
    r.engine.unlock();
    r.engine.playCues(['whip']);
    const src = r.ctx.started('buffer')[0]!;
    src.onended!();
    assert.equal(src.connected.length, 0);
  });
});

describe('weapon casts', () => {
  /** Fires one weapon on a steady loop; `after` says what each cast leads to. */
  const loop = (opts: { count?: number; periodSec?: number; random?: () => number; cue?: SfxId; with?: readonly SfxId[]; after?: readonly SfxId[] } = {}) => {
    const { count = 12, periodSec = 1.2, cue = 'bolt', after = [] } = opts;
    const r = rig(opts.random ? { random: opts.random } : {});
    r.engine.unlock();
    const casts: FakeNode[] = [];
    for (let i = 0; i < count; i += 1) {
      const before = r.ctx.started('buffer').length;
      r.engine.playCues([cue, ...(opts.with ?? [])] as never);
      // Whatever else played, the cast is the voice that runs through its own tone filter
      const cast = r.ctx.started('buffer').slice(before).find((n) => (n.connected[0] as FakeNode).kind === 'biquad');
      assert.ok(cast, `cast ${i} was not heard`);
      casts.push(cast);
      r.ctx.currentTime += 0.5;
      if (after.length > 0) r.engine.playCues(after as never);
      r.ctx.currentTime += periodSec - 0.5;
    }
    return casts;
  };

  it('never repeats itself: pitch, loudness, and brightness all move between casts', () => {
    for (const cue of ['bolt', 'whip', 'frost_evo'] as const) {
      const casts = loop({ cue, random: seeded(21), count: 30 });
      const rates = casts.map((c) => c.playbackRate.value);
      for (let i = 1; i < rates.length; i += 1) assert.ok(Math.abs(rates[i]! - rates[i - 1]!) > 0.02, `${cue} ${i}`);
      for (const rate of rates) assert.ok(rate >= 0.84 && rate <= 1.16, `${cue} rate ${rate}`);
      assert.ok(Math.max(...rates) - Math.min(...rates) > 0.2, `${cue} barely moves`);
      assert.ok(new Set(casts.map((c) => voiceGain(c).toFixed(4))).size > 20, `${cue} gain`);
      assert.ok(new Set(casts.map((c) => (c.connected[0] as FakeNode).frequency.value.toFixed(0))).size > 20, `${cue} brightness`);
    }
  });

  it('duck after two steady casts, and fall further when they hit nothing', () => {
    const landing = loop({ after: ['hit'] }).map(voiceGain);
    const missing = loop().map(voiceGain);
    assert.equal(landing[0], SFX_BANK.bolt.gain);
    assert.equal(landing[1], SFX_BANK.bolt.gain);
    for (const g of landing.slice(2)) assert.ok(g <= landing[0]! * 0.71 && g >= landing[0]! * 0.54, `${landing}`);
    assert.ok(missing[11]! <= landing[11]! * 0.6, `${missing[11]} vs ${landing[11]}`);
  });

  it('a whip that connects on every slow swing does not count as missing', () => {
    const swings = loop({ cue: 'whip', periodSec: 1.35, with: ['hit'] }).map(voiceGain);
    assert.ok(swings[11]! >= SFX_BANK.whip.gain * 0.54, `${swings}`);
  });

  it('a throttled hit still counts as a hit', () => {
    const gains = loop({ cue: 'whip', periodSec: 1.35, with: ['hit', 'kill'] }).map(voiceGain);
    assert.ok(gains[11]! >= SFX_BANK.whip.gain * 0.54, `${gains}`);
  });

  it('a weapon and its evolution share one cadence', () => {
    const r = rig();
    r.engine.unlock();
    for (const cue of ['bolt', 'bolt', 'bolt_evo'] as const) {
      r.engine.playCues(['hit', cue]);
      r.ctx.currentTime += 1;
    }
    assert.ok(voiceGain(last(r.ctx.started('buffer'))) < SFX_BANK.bolt_evo.gain * 0.75);
  });

  it('disconnects the whole cast chain when it ends', () => {
    const cast = loop({ count: 1 })[0]!;
    const filter = cast.connected[0] as FakeNode;
    const gain = filter.connected[0] as FakeNode;
    cast.onended!();
    assert.deepEqual([cast.connected, filter.connected, gain.connected], [[], [], []]);
  });

  it('a full volley of casts still leaves room for the kill', () => {
    const r = rig();
    r.engine.unlock();
    const casts = SFX_IDS.filter((id) => SFX_BANK[id].priority === 0);
    r.engine.playCues([...casts, 'kill', 'hit', 'crit'] as never);
    const buffers = new Set(r.ctx.started('buffer').map((n) => voiceGain(n)));
    assert.ok(buffers.has(SFX_BANK.kill.gain) && buffers.has(SFX_BANK.crit.gain));
  });
});

describe('combat payoffs', () => {
  it('a lethal crit plays both the pop and the chime', () => {
    const r = rig();
    r.engine.unlock();
    r.engine.playCues(['hit', 'kill', 'crit']);
    assert.equal(r.ctx.started('buffer').length, 2);
  });

  it('falls back to the hit when the kill that frame is throttled', () => {
    const r = rig();
    r.engine.unlock();
    r.engine.playCues(['kill']);
    r.engine.playCues(['hit', 'kill']);
    assert.equal(r.ctx.started('buffer').length, 2, 'the frame must not go silent');
  });

  for (const [cue, seconds, least] of [['hit', 10, 60], ['kill', 10, 60], ['crit', 10, 40], ['multi_kill', 60, 60]] as const) {
    it(`nonstop ${cue} cues land irregularly, never as a fixed-rate buzz`, () => {
      const r = rig({ random: seeded(5) });
      r.engine.unlock();
      const times: number[] = [];
      for (let tick = 0; tick < seconds * 60; tick += 1) {
        const before = r.ctx.started('buffer').length;
        r.engine.playCues([cue]);
        if (r.ctx.started('buffer').length > before) times.push(tick);
        r.ctx.currentTime += 1 / 60;
      }
      const gaps = times.slice(1).map((time, i) => time - times[i]!);
      assert.ok(times.length >= least && times.length <= seconds * 13, `${times.length} in ${seconds} s`);
      const commonest = Math.max(...[...new Set(gaps)].map((g) => gaps.filter((x) => x === g).length));
      assert.ok(commonest < gaps.length * 0.7, `${commonest} of ${gaps.length} gaps are identical`);
    });
  }

  it('consecutive hits and kills differ in pitch and take', () => {
    for (const cue of ['hit', 'kill'] as const) {
      const r = rig({ random: seeded(9) });
      r.engine.unlock();
      for (let i = 0; i < 20; i += 1) {
        r.engine.playCues([cue]);
        r.ctx.currentTime += 0.4;
      }
      const voices = r.ctx.started('buffer');
      assert.equal(voices.length, 20);
      for (let i = 1; i < voices.length; i += 1) {
        assert.notEqual(voices[i]!.buffer, voices[i - 1]!.buffer, `${cue} take ${i}`);
        assert.notEqual(voices[i]!.playbackRate.value, voices[i - 1]!.playbackRate.value, `${cue} pitch ${i}`);
      }
    }
  });

  it('crit and multi-kill chimes stay on the minor pentatonic of every biome', () => {
    for (const biome of ['ashwood_courtyard', 'ember_sanctum', 'dusk_iron_moor'] as const) {
      const r = rig({ random: seeded(13) });
      r.engine.unlock();
      scene(r.engine, 'playing', false, biome);
      for (let i = 0; i < 24; i += 1) {
        r.engine.playCues([i % 2 ? 'crit' : 'multi_kill']);
        r.ctx.currentTime += 0.5;
      }
      const voices = r.ctx.started('buffer');
      assert.equal(voices.length, 24);
      for (const v of voices) {
        const semis = 12 * Math.log2(v.playbackRate.value) - (SONGS[biome].tonicMidi - TUNED_TONIC_MIDI);
        assert.ok(Math.abs(semis - Math.round(semis)) < 1e-6, `${biome}: ${semis} is between keys`);
        assert.ok([0, 3, 5, 7, 10].includes(Math.round(semis) % 12) && semis > -0.01, `${biome}: ${semis} is off the scale`);
      }
    }
  });

  it('back-to-back multi-kills rise, level off at a ceiling, and reset after a lull', () => {
    const r = rig();
    r.engine.unlock();
    const burst = (): FakeNode => {
      r.engine.playCues(['multi_kill']);
      r.ctx.currentTime += 0.9;
      return last(r.ctx.started('buffer'));
    };
    const run = Array.from({ length: 30 }, burst);
    const rates = run.map((n) => n.playbackRate.value);
    for (let i = 1; i < 4; i += 1) assert.ok(rates[i]! > rates[i - 1]!, `${rates}`);
    assert.ok(Math.max(...rates) <= rates[0]! * 2 + 1e-9, 'never climbs past an octave');
    assert.ok(voiceGain(last(run)) < voiceGain(run[0]!), 'an endless streak settles back instead of nagging');
    r.ctx.currentTime += 5;
    assert.equal(burst().playbackRate.value, rates[0]);
  });
});

describe('mix headroom', () => {
  it('a full horde + kill streak + boss layer + music at maximum never reaches 0 dB', () => {
    const data: Record<string, string> = { [AUDIO_SETTINGS_KEY]: '{"muted":false,"music":1,"sfx":1}' };
    const r = rig({ random: seeded(99), storage: { getItem: (k) => data[k] ?? null, setItem: () => undefined } });
    r.engine.unlock();
    scene(r.engine, 'playing', true);
    r.advance(0.4);
    const combat = SFX_IDS.filter((id) => !/^(ui_|gameover|victory)/.test(id));
    for (let tick = 0; tick < 360; tick += 1) {
      r.engine.playCues(combat as never);
      r.ctx.currentTime += 1 / 60;
      if (tick % 2 === 0) r.advance(0.04);
    }
    const seconds = 8;
    const mix = new Float32Array(Math.ceil(seconds * PCM_RATE));
    const pathGain = (src: FakeNode): number => {
      let g = 1;
      for (let n = src.connected[0] as FakeNode | undefined; n && n.kind !== 'compressor'; n = n.connected[0] as FakeNode | undefined) {
        // A finished note's envelope reads 0: use its loudest point. Every other bus sits where it was last sent.
        if (n.kind === 'gain') g *= n.gain.value || Math.max(...n.gain.events.map((e) => e.value));
      }
      return g;
    };
    for (const src of [...r.ctx.started('buffer'), ...r.ctx.started('osc')]) {
      const from = Math.round(src.startAt * PCM_RATE);
      const to = Math.min(mix.length, Math.round(src.stopAt * PCM_RATE));
      const g = pathGain(src);
      const rate = src.playbackRate.value;
      const step = (2 * Math.PI * src.frequency.value) / PCM_RATE;
      for (let i = from; i < to; i += 1) {
        const x = src.kind === 'osc' ? Math.sin((i - from) * step) : (src.buffer!.data[Math.floor((i - from) * rate)] ?? 0);
        mix[i] = mix[i]! + x * g;
      }
    }
    let raw = 0;
    let out = 0;
    for (const x of mix) {
      assert.ok(Number.isFinite(x));
      raw = Math.max(raw, Math.abs(x));
      out = Math.max(out, Math.abs(softLimit(x)));
    }
    assert.ok(raw > 0.8, `the stress mix should actually be loud, got ${raw.toFixed(2)}`);
    // The limiter curve is drawn over +/-4 (+12 dBFS); anything past that would be a hard clip
    assert.ok(raw < 4, `raw mix peaks at ${raw.toFixed(2)}, outside the limiter's range`);
    assert.ok(out < 1, `output peaks at ${out}`);
  });
});

describe('music direction', () => {
  it('plays the biome song while running and crossfades on biome change', () => {
    const r = rig();
    r.engine.unlock();
    scene(r.engine, 'playing');
    r.advance(2);
    assert.equal(r.engine.getDebugInfo().song, 'ashwood_courtyard');
    assert.ok(r.ctx.started('osc').length > 10);
    scene(r.engine, 'playing', false, 'dusk_iron_moor');
    r.advance(0.2);
    assert.equal(r.engine.getDebugInfo().song, 'dusk_iron_moor');
  });

  it('layers extra voices while a boss lives and drops them on kill', () => {
    const count = (boss: boolean): number => {
      const r = rig();
      r.engine.unlock();
      scene(r.engine, 'playing', boss);
      r.advance(6);
      return r.ctx.started('osc').length + r.ctx.started('buffer').length;
    };
    assert.ok(count(true) > count(false) * 1.2);

    const r = rig();
    r.engine.unlock();
    scene(r.engine, 'playing', true);
    r.advance(3);
    assert.equal(r.engine.getDebugInfo().bossLayer, true);
    scene(r.engine, 'playing', false);
    r.advance(0.1);
    assert.equal(r.engine.getDebugInfo().bossLayer, false);
  });

  it('ducks with smooth curves in menus and restores full level in play', () => {
    assert.equal(MODE_MIX.playing.gain, 1);
    for (const mode of ['paused', 'level_up', 'chest', 'shrine_blessing', 'gameover', 'victory'] as const) {
      assert.ok(MODE_MIX[mode].gain < 0.5, mode);
      assert.ok(MODE_MIX[mode].gain > 0, `${mode} should duck, not cut`);
    }
    const r = rig();
    r.engine.unlock();
    scene(r.engine, 'playing');
    const before = r.ctx.nodes.filter(shaped).length;
    scene(r.engine, 'level_up');
    const ducked = r.ctx.nodes.find((n) => n.gain.events.some((e) => e.kind === 'target' && e.value === MODE_MIX.level_up.gain));
    assert.ok(ducked, `expected a smoothed duck (had ${before} shaped gains)`);
    scene(r.engine, 'playing');
    assert.equal(last(ducked!.gain.events).value, 1);
    assert.equal(last(ducked!.gain.events).kind, 'target');
  });

  it('suspends when the tab hides and resumes in place without a note burst', () => {
    const r = rig();
    r.engine.unlock();
    scene(r.engine, 'playing');
    r.advance(1);
    r.engine.setPageHidden(true);
    r.advance(0.5);
    assert.equal(r.ctx.suspendCalls, 1);
    assert.equal(r.ctx.state, 'suspended');
    const frozen = r.ctx.nodes.length;
    r.advance(5);
    assert.equal(r.ctx.nodes.length, frozen, 'no synthesis while hidden');
    r.engine.setPageHidden(false);
    assert.equal(r.ctx.state, 'running');
    r.advance(0.04);
    assert.ok(r.ctx.nodes.length - frozen < 60);
  });

  it('a quick hide/show flicker never leaves the context suspended', () => {
    const r = rig();
    r.engine.unlock();
    r.engine.setPageHidden(true);
    r.engine.setPageHidden(false);
    r.advance(1);
    assert.equal(r.ctx.state, 'running');
  });

  it('gestures while hidden do not wake the context', () => {
    const r = rig();
    r.engine.unlock();
    r.engine.setPageHidden(true);
    r.advance(0.5);
    r.engine.unlock();
    assert.equal(r.ctx.state, 'suspended');
  });
});

describe('mute and level controls', () => {
  it('persists and restores across sessions, staying silent when muted', () => {
    const data: Record<string, string> = {};
    const storage: AudioSettingsStorage = {
      getItem: (k) => data[k] ?? null,
      setItem: (k, v) => { data[k] = v; },
    };
    const a = rig({ storage });
    a.engine.toggleMuted();
    a.engine.cycleMusic();
    assert.ok(data[AUDIO_SETTINGS_KEY]);

    const b = rig({ storage });
    assert.deepEqual(b.engine.getSettings(), { muted: true, music: 0.33, sfx: 1 });
    b.engine.unlock();
    scene(b.engine, 'playing', true);
    b.engine.playCues(['whip', 'boss']);
    b.advance(2);
    assert.equal(b.ctx.started('buffer').length + b.ctx.liveSources().length, 0);
    b.engine.toggleMuted();
    b.engine.playCues(['whip']);
    b.advance(1);
    assert.ok(b.ctx.started('buffer').length > 1, 'unmuting restores SFX and music');
  });

  it('music and SFX switch off independently', () => {
    const r = rig();
    r.engine.unlock();
    scene(r.engine, 'playing');
    r.engine.cycleSfx();
    r.engine.cycleSfx();
    r.engine.cycleSfx();
    assert.equal(r.engine.getSettings().sfx, 0);
    r.engine.playCues(['whip']);
    assert.equal(r.ctx.started('buffer').length, 0);
    r.advance(1);
    assert.ok(r.ctx.started('osc').length > 0, 'music keeps playing');
  });

  it('notifies subscribers so HUD, Pause, and F9 buttons stay in sync', () => {
    const r = rig();
    const seen: boolean[] = [];
    r.engine.onSettingsChange((s) => seen.push(s.muted));
    r.engine.toggleMuted();
    r.engine.toggleMuted();
    assert.deepEqual(seen, [true, false]);
  });
});
