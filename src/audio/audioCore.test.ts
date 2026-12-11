import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StepScheduler } from './scheduler.ts';
import {
  AUDIO_SETTINGS_KEY,
  AUDIO_SETTINGS_V2_KEY,
  DEFAULT_AUDIO_SETTINGS,
  LEGACY_AUDIO_SETTINGS_KEY,
  loadAudioSettings,
  nextAudioLevel,
  nextMusicLevel,
  saveAudioSettings,
} from './settings.ts';
import { XP_LADDER_RESET_SEC, XP_LADDER_SEMITONES, XpLadder, chordTones, midiToHz, noteToMidi, parseMelody } from './theory.ts';
import { VoiceBudget } from './voiceBudget.ts';

function memoryStorage(initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe('XP pitch ladder', () => {
  it('climbs a minor pentatonic ladder one rung per rapid pickup', () => {
    const ladder = new XpLadder();
    const climbed = XP_LADDER_SEMITONES.map((_, i) => ladder.next(i * 0.05).semitones);
    assert.deepEqual(climbed, [...XP_LADDER_SEMITONES]);
    for (const semi of XP_LADDER_SEMITONES) {
      assert.ok([0, 3, 5, 7, 10].includes(semi % 12), `semitone ${semi} leaves the minor pentatonic`);
    }
  });

  it('caps at a shimmer that never exceeds the top rung', () => {
    const ladder = new XpLadder();
    const top = XP_LADDER_SEMITONES[XP_LADDER_SEMITONES.length - 1]!;
    const seen = new Set<number>();
    for (let i = 0; i < 400; i += 1) {
      const rung = ladder.next(i * 0.05);
      assert.ok(rung.semitones <= top);
      if (i >= XP_LADDER_SEMITONES.length) {
        assert.equal(rung.shimmer, true);
        seen.add(rung.semitones);
      } else {
        assert.equal(rung.shimmer, false);
      }
    }
    assert.ok(seen.size >= 2, 'top shimmer should sparkle between rungs, not drone on one pitch');
  });

  it('resets to the bottom rung only after the idle window elapses', () => {
    const ladder = new XpLadder();
    ladder.next(0);
    assert.equal(ladder.next(XP_LADDER_RESET_SEC - 0.01).semitones, XP_LADDER_SEMITONES[1]);
    assert.equal(ladder.next(2 * XP_LADDER_RESET_SEC + 0.01).semitones, XP_LADDER_SEMITONES[0]);
  });

  it('touch() keeps a streak alive without climbing (cooldown-rejected pickups)', () => {
    const ladder = new XpLadder();
    ladder.next(0);
    ladder.touch(0.3);
    ladder.touch(0.6);
    assert.equal(ladder.next(0.9).semitones, XP_LADDER_SEMITONES[1]);
  });
});

describe('music theory helpers', () => {
  it('converts notes and chords', () => {
    assert.equal(noteToMidi('A4'), 69);
    assert.equal(noteToMidi('C#5'), 73);
    assert.equal(noteToMidi('Eb4'), 63);
    assert.equal(Math.round(midiToHz(69)), 440);
    assert.deepEqual(chordTones('Dm', 50, 4), [50, 53, 57, 62]);
    assert.deepEqual(chordTones('A7', 45, 4), [45, 49, 52, 55]);
  });

  it('parses melodies into absolute steps and rejects bars that are not 16 steps', () => {
    assert.deepEqual(parseMelody('D5:12 -:4 | E5:16'), [
      { step: 0, midi: 74, len: 12 },
      { step: 16, midi: 76, len: 16 },
    ]);
    assert.throws(() => parseMelody('D5:12 | E5:16'), /bar 1/);
  });
});

describe('voice budget', () => {
  const req = (id: string, nowSec: number, extra: Record<string, unknown> = {}) => ({
    id,
    pool: 'sfx' as const,
    priority: 1,
    cooldownSec: 0,
    nowSec,
    durSec: 1,
    ...extra,
  });

  it('enforces per-id cooldowns independently', () => {
    const b = new VoiceBudget({ maxTotal: 10, maxSfx: 10, maxMusic: 10 });
    assert.ok(b.request(req('hit', 0, { cooldownSec: 0.05 })));
    assert.equal(b.request(req('hit', 0.04, { cooldownSec: 0.05 })), null);
    assert.ok(b.request(req('crit', 0.04, { cooldownSec: 0.05 })));
    assert.ok(b.request(req('hit', 0.051, { cooldownSec: 0.05 })));
  });

  it('never exceeds the cap and recovers as voices expire', () => {
    const b = new VoiceBudget({ maxTotal: 6, maxSfx: 4, maxMusic: 6 });
    let granted = 0;
    for (let i = 0; i < 50; i += 1) if (b.request(req(`s${i}`, 0))) granted += 1;
    assert.equal(granted, 4);
    assert.equal(b.activeCount(0), 4);
    assert.equal(b.activeCount(1.01), 0);
    assert.ok(b.request(req('later', 1.01)));
  });

  it('steals the lowest-priority voice for an important cue, never an equal one', () => {
    const b = new VoiceBudget({ maxTotal: 2, maxSfx: 2, maxMusic: 2 });
    const stopped: string[] = [];
    b.request(req('hit', 0, { priority: 0 }))!.stop = () => stopped.push('hit');
    b.request(req('bolt', 0, { priority: 1 }))!.stop = () => stopped.push('bolt');
    assert.ok(b.request(req('chest', 0, { priority: 4 })));
    assert.deepEqual(stopped, ['hit']);
    assert.equal(b.request(req('bolt2', 0, { priority: 1 })), null);
    assert.equal(b.activeCount(0), 2);
  });

  it('caps music and effects together and never lets effects steal music', () => {
    const b = new VoiceBudget({ maxTotal: 4, maxSfx: 4, maxMusic: 3 });
    for (let i = 0; i < 5; i += 1) b.request(req('m', 0, { pool: 'music', priority: 0 }));
    assert.equal(b.activeCount(0, 'music'), 3);
    assert.ok(b.request(req('a', 0, { priority: 4 })));
    assert.equal(b.request(req('b', 0, { priority: 4 })), null);
    assert.equal(b.activeCount(0), 4);
  });

  it('limits how many stolen voices may still be fading out at once', () => {
    const b = new VoiceBudget({ maxTotal: 2, maxSfx: 2, maxMusic: 2, stealTailSec: 0.04, maxStealTails: 1 });
    const ask = (id: string, priority: number, nowSec: number) => b.request({ id, pool: 'sfx', priority, cooldownSec: 0, nowSec, durSec: 1 });
    ask('a', 0, 0);
    ask('b', 0, 0);
    assert.ok(ask('c', 2, 0.01));
    assert.equal(ask('d', 2, 0.02), null, 'one tail is still ringing');
    assert.ok(ask('d', 2, 0.06));
  });

  it('counts look-ahead music against the moment it sounds, not when it was scheduled', () => {
    const b = new VoiceBudget({ maxTotal: 1, maxSfx: 1, maxMusic: 1 });
    const note = (startSec: number) => b.request({ id: 'm', pool: 'music', priority: 0, cooldownSec: 0, nowSec: 0, startSec, durSec: 0.1 });
    assert.ok(note(0));
    assert.equal(note(0.05), null);
    assert.ok(note(0.15));
    assert.equal(b.activeCount(0), 1);
  });

  it('counts multi-source voices by cost and does not start a cooldown for rejected requests', () => {
    const b = new VoiceBudget({ maxTotal: 3, maxSfx: 3, maxMusic: 3 });
    assert.ok(b.request(req('pair', 0, { cost: 2 })));
    assert.equal(b.request(req('big', 0, { cost: 2, cooldownSec: 5 })), null);
    assert.ok(b.request(req('big', 1.1, { cost: 2, cooldownSec: 5 })));
  });
});

describe('lookahead step scheduler', () => {
  it('is drift-free: every step lands on origin + n * stepDuration', () => {
    const times: number[] = [];
    const s = new StepScheduler({ bpm: 132, lookaheadSec: 0.18, onStep: (_step, t) => times.push(t) });
    s.start(1);
    for (let now = 1; now < 120; now += 0.041) s.pump(now);
    const dur = 60 / 132 / 4;
    assert.ok(times.length > 1000);
    times.forEach((t, i) => assert.ok(Math.abs(t - (1 + i * dur)) < 1e-9, `step ${i} drifted`));
  });

  it('never schedules beyond the lookahead window', () => {
    let last = 0;
    const s = new StepScheduler({ bpm: 140, lookaheadSec: 0.18, onStep: (_step, t) => { last = t; } });
    s.start(0);
    for (let now = 0; now < 5; now += 0.04) {
      s.pump(now);
      assert.ok(last < now + 0.18);
    }
  });

  it('resumes after a stall at the same musical step without bursting missed notes', () => {
    const steps: Array<[number, number]> = [];
    const s = new StepScheduler({ bpm: 120, lookaheadSec: 0.2, onStep: (step, t) => steps.push([step, t]) });
    s.start(0);
    s.pump(0);
    const before = steps.length;
    s.pump(30);
    assert.ok(steps.length - before <= 3, `burst of ${steps.length - before} steps`);
    assert.equal(steps[before]![0], before, 'musical position should be preserved');
    assert.ok(steps[before]![1] >= 30);
  });

  it('does nothing while stopped', () => {
    let n = 0;
    const s = new StepScheduler({ bpm: 120, lookaheadSec: 0.2, onStep: () => { n += 1; } });
    s.pump(5);
    s.start(5);
    s.stop();
    s.pump(6);
    assert.equal(n, 0);
  });
});

describe('audio settings persistence', () => {
  it('starts music at 20% under full-level effects', () => {
    assert.deepEqual(loadAudioSettings(memoryStorage()), { muted: false, music: 0.2, sfx: 1 });
  });

  it('lifts an untouched 10% default to 20%, keeping mute and effects', () => {
    for (const muted of [true, false]) {
      const storage = memoryStorage({ [AUDIO_SETTINGS_V2_KEY]: JSON.stringify({ muted, music: 0.1, sfx: 0.33 }) });
      assert.deepEqual(loadAudioSettings(storage), { muted, music: 0.2, sfx: 0.33 });
    }
  });

  it('leaves every music level a player picked alone, including off', () => {
    for (const music of [0, 0.33, 0.66, 1]) {
      const storage = memoryStorage({ [AUDIO_SETTINGS_V2_KEY]: JSON.stringify({ muted: true, music, sfx: 0.66 }) });
      assert.deepEqual(loadAudioSettings(storage), { muted: true, music, sfx: 0.66 });
    }
  });

  it('lifts the default only once: dropping back to 10% afterwards sticks', () => {
    const storage = memoryStorage({ [AUDIO_SETTINGS_V2_KEY]: '{"muted":false,"music":0.1,"sfx":1}' });
    saveAudioSettings(storage, { ...loadAudioSettings(storage), music: 0.1 });
    assert.equal(loadAudioSettings(storage).music, 0.1);
  });

  it('prefers the newer save when both old ones exist', () => {
    const storage = memoryStorage({
      [LEGACY_AUDIO_SETTINGS_KEY]: '{"muted":true,"music":1,"sfx":0}',
      [AUDIO_SETTINGS_V2_KEY]: '{"muted":false,"music":0.66,"sfx":1}',
    });
    assert.deepEqual(loadAudioSettings(storage), { muted: false, music: 0.66, sfx: 1 });
  });

  it('moves the oldest saves off the loud default, keeping mute and effects', () => {
    for (const music of [1, 0.66, 0.33]) {
      const storage = memoryStorage({ [LEGACY_AUDIO_SETTINGS_KEY]: JSON.stringify({ muted: true, music, sfx: 0.33 }) });
      assert.deepEqual(loadAudioSettings(storage), { muted: true, music: 0.2, sfx: 0.33 });
    }
  });

  it('never turns music back on for a player who had switched it off', () => {
    const storage = memoryStorage({ [LEGACY_AUDIO_SETTINGS_KEY]: '{"muted":false,"music":0,"sfx":1}' });
    assert.equal(loadAudioSettings(storage).music, 0);
  });

  it('migrates once: a level picked after the update sticks', () => {
    const storage = memoryStorage({ [LEGACY_AUDIO_SETTINGS_KEY]: '{"muted":false,"music":1,"sfx":1}' });
    saveAudioSettings(storage, { ...loadAudioSettings(storage), music: 0.66 });
    assert.equal(loadAudioSettings(storage).music, 0.66);
  });

  it('round-trips through storage', () => {
    const storage = memoryStorage();
    saveAudioSettings(storage, { muted: true, music: 0.33, sfx: 0.66 });
    assert.deepEqual(loadAudioSettings(storage), { muted: true, music: 0.33, sfx: 0.66 });
  });

  it('falls back to defaults on missing, corrupt, or hostile values', () => {
    assert.deepEqual(loadAudioSettings(null), DEFAULT_AUDIO_SETTINGS);
    assert.deepEqual(loadAudioSettings(memoryStorage({ [AUDIO_SETTINGS_KEY]: '{oops' })), DEFAULT_AUDIO_SETTINGS);
    assert.deepEqual(loadAudioSettings(memoryStorage({ [AUDIO_SETTINGS_KEY]: 'null' })), DEFAULT_AUDIO_SETTINGS);
    assert.deepEqual(
      loadAudioSettings(memoryStorage({ [AUDIO_SETTINGS_KEY]: '{"muted":"yes","music":99,"sfx":null}' })),
      { muted: false, music: 1, sfx: DEFAULT_AUDIO_SETTINGS.sfx },
    );
  });

  it('survives storage that throws (Safari private mode)', () => {
    const hostile = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
    };
    assert.deepEqual(loadAudioSettings(hostile), DEFAULT_AUDIO_SETTINGS);
    assert.doesNotThrow(() => saveAudioSettings(hostile, DEFAULT_AUDIO_SETTINGS));
  });

  it('cycles levels down to off and back to full', () => {
    assert.equal(nextAudioLevel(1), 0.66);
    assert.equal(nextAudioLevel(0.66), 0.33);
    assert.equal(nextAudioLevel(0.33), 0);
    assert.equal(nextAudioLevel(0), 1);
  });

  it('steps music up from its quiet default so the first tap is never a jump to full or to silence', () => {
    assert.deepEqual([0.2, 0.33, 0.66, 1, 0, 0.1].map(nextMusicLevel), [0.33, 0.66, 1, 0, 0.1, 0.2]);
  });
});
