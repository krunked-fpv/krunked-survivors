import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EVOLVED_WEAPONS } from '../contracts/index.ts';
import { BIOME_ROSTER } from '../sim/biomes.ts';
import { PCM_RATE } from './dsp.ts';
import {
  DRUM_IDS,
  SFX_BANK,
  SFX_IDS,
  XP_COOLDOWN_SEC,
  XP_LOWPASS_CUTOFF_HZ,
  renderDrum,
  renderSfx,
  type SfxId,
} from './sfxBank.ts';
import { MODE_MIX } from './mixer.ts';
import { MAX_MUSIC_VOICES, PATCHES, isDrum, noteCost, noteDurationSec } from './musicPlayer.ts';
import { SONGS, type NoteEvent, type SongDef } from './songs.ts';

function barHits(song: SongDef, bar: number, inst: NoteEvent['inst']): number[] {
  const hits: number[] = [];
  for (let s = 0; s < 16; s += 1) {
    if (song.base[bar * 16 + s]!.some((n) => n.inst === inst)) hits.push(s);
  }
  return hits;
}

describe('biome soundtrack', () => {
  it('gives every biome its own groove at the specified tempo', () => {
    assert.deepEqual(
      BIOME_ROSTER.map((b) => SONGS[b.id].bpm),
      [132, 124, 140],
    );
    const signatures = new Set(BIOME_ROSTER.map((b) => JSON.stringify(SONGS[b.id].base.slice(0, 64))));
    assert.equal(signatures.size, 3);
  });

  for (const biome of BIOME_ROSTER) {
    const song = SONGS[biome.id];
    it(`${song.title}: well-formed, in-range, and fits the music voice cap with the boss layer on`, () => {
      assert.equal(song.base.length, song.bars * 16);
      assert.equal(song.boss.length, song.base.length);
      const stepSec = 60 / song.bpm / 4;
      const sounding: { end: number; cost: number }[] = [];
      for (let i = 0; i < song.base.length; i += 1) {
        const all = [...song.base[i]!, ...song.boss[i]!];
        for (const n of all) {
          assert.ok(n.midi >= 24 && n.midi <= 96, `step ${i} ${n.inst} midi ${n.midi}`);
          assert.ok(n.vel > 0 && n.vel <= 1 && n.len > 0);
          sounding.push({ end: i * stepSec + noteDurationSec(n, stepSec), cost: noteCost(n) });
        }
        const live = sounding.filter((v) => v.end > i * stepSec).reduce((sum, v) => sum + v.cost, 0);
        assert.ok(live <= MAX_MUSIC_VOICES, `step ${i} needs ${live} voices`);
      }
    });

    it(`${song.title}: boss layer adds drive in every bar`, () => {
      for (let bar = 0; bar < song.bars; bar += 1) {
        const added = song.boss.slice(bar * 16, bar * 16 + 16).flat().length;
        assert.ok(added >= 8, `bar ${bar} boss layer only adds ${added} notes`);
      }
    });
  }

  for (const biome of BIOME_ROSTER) {
    const song = SONGS[biome.id];
    const pitched = song.base.flat().filter((n) => !isDrum(n.inst));

    it(`${song.title}: broods over a held pad and a bass pulse in every bar`, () => {
      for (let bar = 0; bar < song.bars; bar += 1) {
        const held = song.base[bar * 16]!.filter((n) => n.inst === 'pad' && n.len >= 14);
        assert.ok(held.length >= 3, `bar ${bar} holds ${held.length} pad notes`);
        assert.ok(barHits(song, bar, 'bass').length >= 4, `bar ${bar} has no bass pulse`);
      }
    });

    it(`${song.title}: stays out of the chirpy register`, () => {
      for (const n of pitched) assert.ok(n.midi <= 69, `${n.inst} midi ${n.midi} is above A4`);
      const bright = pitched.filter((n) => n.midi >= 60).length / song.bars;
      assert.ok(bright <= 3, `${bright.toFixed(1)} notes above middle C per bar`);
      const hats = song.base.flat().filter((n) => n.inst === 'hat').length / song.bars;
      assert.ok(hats <= 8, `${hats.toFixed(1)} hats per bar`);
    });

    it(`${song.title}: lead lines move at walking pace, never as a run`, () => {
      const steps = song.base.flatMap((notes, step) => (notes.some((n) => n.inst === 'lead') ? [step] : []));
      assert.ok(steps.length > 0);
      steps.slice(1).forEach((step, i) => assert.ok(step - steps[i]! >= 8, `lead hurries at step ${step}`));
    });
  }

  it('every instrument is low-passed dark, and the music bus rolls off the top end', () => {
    for (const [name, patch] of Object.entries(PATCHES)) {
      assert.ok(Math.max(patch.cutoff, patch.cutoffEnd) <= 1300, `${name} opens to ${patch.cutoff} Hz`);
    }
    assert.ok(MODE_MIX.playing.cutoffHz <= 6000);
    for (const mode of ['title', 'paused', 'level_up', 'chest', 'gameover', 'victory'] as const) {
      assert.ok(MODE_MIX[mode].cutoffHz < MODE_MIX.playing.cutoffHz, `${mode} should sit further back than play`);
    }
  });

  it('Sanctum pulses an eighth-note bass', () => {
    assert.ok(barHits(SONGS.ember_sanctum, 0, 'bass').length >= 7);
  });

  it('Iron Moor gallops (eighth + two sixteenths) under a lead', () => {
    const song = SONGS.dusk_iron_moor;
    const bass = barHits(song, 0, 'bass');
    for (const s of [0, 2, 3, 4, 6, 7, 8, 10, 11]) assert.ok(bass.includes(s), `gallop step ${s}`);
    assert.ok(!bass.includes(1) && !bass.includes(5));
    assert.ok(song.base.flat().some((n) => n.inst === 'lead'));
  });
});

/** RMS spectral centroid over a Hann window of the loudest 4096-sample region. */
function centroidHz(pcm: Float32Array): number {
  const N = 2048;
  let best = 0;
  let bestE = -1;
  for (let s = 0; s + N <= Math.max(N, pcm.length); s += 512) {
    let e = 0;
    for (let i = 0; i < N; i += 1) e += (pcm[s + i] ?? 0) ** 2;
    if (e > bestE) {
      bestE = e;
      best = s;
    }
  }
  let num = 0;
  let den = 0;
  for (let k = 1; k < N / 2; k += 4) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < N; i += 1) {
      const x = (pcm[best + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
      re += x * Math.cos((2 * Math.PI * k * i) / N);
      im -= x * Math.sin((2 * Math.PI * k * i) / N);
    }
    const p = re * re + im * im;
    num += p * ((k * PCM_RATE) / N);
    den += p;
  }
  return den > 0 ? num / den : 0;
}

describe('procedural SFX bank', () => {
  it('covers every weapon with a base and an evolved cue', () => {
    const weapons = ['whip', 'bolt', 'blade', 'cleaver', 'strike', 'frost', 'aura', 'cinder'] as const;
    assert.equal(weapons.length, Object.keys(EVOLVED_WEAPONS).length);
    for (const w of weapons) {
      assert.ok(SFX_BANK[w], w);
      assert.ok(SFX_BANK[`${w}_evo`], `${w}_evo`);
    }
  });

  for (const id of SFX_IDS) {
    it(`${id}: finite, click-free, not clipped, not harsh`, () => {
      const pcm = renderSfx(id);
      let peak = 0;
      let sum = 0;
      for (const x of pcm) {
        assert.ok(Number.isFinite(x));
        peak = Math.max(peak, Math.abs(x));
        sum += x;
      }
      assert.ok(peak > 0.3 && peak <= 1, `peak ${peak}`);
      assert.ok(Math.abs(sum / pcm.length) < 0.05, `DC offset ${sum / pcm.length}`);
      assert.ok(Math.abs(pcm[0]!) < 0.15, 'starts with a click');
      assert.ok(Math.abs(pcm[pcm.length - 1]!) < 0.01, 'ends with a click');
      const hz = centroidHz(pcm);
      assert.ok(hz < 6500, `spectral centroid ${Math.round(hz)} Hz is harsh`);
      assert.ok(SFX_BANK[id].gain > 0 && SFX_BANK[id].gain <= 1);
    });
  }

  it('renders deterministically', () => {
    assert.deepEqual(renderSfx('whip'), renderSfx('whip'));
  });

  it('every sound is audibly distinct (no two cues share a waveform)', () => {
    const prints = new Set(SFX_IDS.map((id: SfxId) => renderSfx(id).slice(400, 700).join(',')));
    assert.equal(prints.size, SFX_IDS.length);
  });

  it('chest fanfares escalate in length 1 < 3 < 5 <= evolution', () => {
    const len = (id: SfxId): number => renderSfx(id).length;
    assert.ok(len('chest_1') < len('chest_3'));
    assert.ok(len('chest_3') < len('chest_5'));
    assert.ok(len('chest_5') <= len('chest_evo'));
  });

  it('gives high-frequency horde cues a cooldown and never lets them outrank chests or bosses', () => {
    for (const id of ['hit', 'kill', 'crit', 'xp', 'bolt', 'whip', 'blade_hit'] as const) {
      assert.ok(SFX_BANK[id].cooldownSec >= 0.04, id);
      assert.ok(SFX_BANK[id].priority < SFX_BANK.chest_1.priority, id);
      assert.ok(SFX_BANK[id].priority < SFX_BANK.boss.priority, id);
    }
  });

  it('keeps XP pickup ticks warm, low-passed below 1.8 kHz, throttled, and softer than combat hits', () => {
    assert.ok(XP_LOWPASS_CUTOFF_HZ <= 1400, `XP low-pass cutoff ${XP_LOWPASS_CUTOFF_HZ} Hz is too bright`);
    assert.ok(XP_COOLDOWN_SEC >= 0.065 && XP_COOLDOWN_SEC <= 0.075);
    const xpIds = ['xp', 'xp_amber', 'xp_violet', 'xp_prismatic'] as const;
    for (const id of xpIds) {
      const spec = SFX_BANK[id];
      assert.equal(spec.cooldownSec, XP_COOLDOWN_SEC, id);
      assert.ok(spec.gain <= 0.18 && spec.gain < SFX_BANK.whip.gain, `${id} gain ${spec.gain} too loud`);
      const pcm = renderSfx(id);
      const c = centroidHz(pcm);
      assert.ok(c < 1000, `${id} spectral centroid ${Math.round(c)} Hz should stay warm`);
    }
  });

  for (const id of DRUM_IDS) {
    it(`drum ${id}: finite and click-free`, () => {
      const pcm = renderDrum(id);
      assert.ok(pcm.every((x) => Number.isFinite(x) && Math.abs(x) <= 1));
      assert.ok(Math.abs(pcm[pcm.length - 1]!) < 0.01);
    });
  }
});
