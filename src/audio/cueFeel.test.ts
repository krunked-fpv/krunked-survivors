import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CAST_PITCH_SPREAD, CueFeel } from './cueFeel.ts';

/** Small deterministic noise source so runs are repeatable. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 0x100000000;
  };
}
const stuck = (): number => 0.5;

describe('weapon cast humanization', () => {
  it('jitters pitch within +/-10-16% and never repeats the last rate', () => {
    assert.ok(CAST_PITCH_SPREAD >= 0.1 && CAST_PITCH_SPREAD <= 0.16, `spread ${CAST_PITCH_SPREAD}`);
    const feel = new CueFeel(seeded(7));
    const rates = Array.from({ length: 300 }, (_, i) => feel.cast('bolt', i * 1.2).rate);
    for (let i = 0; i < rates.length; i += 1) {
      assert.ok(rates[i]! >= 1 - CAST_PITCH_SPREAD - 1e-9 && rates[i]! <= 1 + CAST_PITCH_SPREAD + 1e-9, `rate ${rates[i]}`);
      if (i > 0) assert.ok(Math.abs(rates[i]! - rates[i - 1]!) > 0.02, `casts ${i - 1} and ${i} sound the same: ${rates[i]}`);
    }
    assert.ok(Math.max(...rates) - Math.min(...rates) > CAST_PITCH_SPREAD * 1.5, 'the whole spread gets used');
  });

  it('still moves the pitch when the random source is stuck', () => {
    const feel = new CueFeel(stuck);
    const rates = Array.from({ length: 10 }, (_, i) => feel.cast('whip', i).rate);
    for (let i = 1; i < rates.length; i += 1) assert.notEqual(rates[i], rates[i - 1]);
  });

  it('varies loudness by up to 2 dB either way, and brightness', () => {
    const feel = new CueFeel(seeded(3));
    // Spaced past any streak so only the random variance is left
    const casts = Array.from({ length: 200 }, (_, i) => feel.cast('bolt', i * 60));
    const dbs = casts.map((c) => 20 * Math.log10(c.gain));
    assert.ok(Math.max(...dbs) <= 2.001 && Math.min(...dbs) >= -2.001, `${Math.min(...dbs)}..${Math.max(...dbs)} dB`);
    assert.ok(Math.max(...dbs) - Math.min(...dbs) > 3);
    const cutoffs = casts.map((c) => c.cutoffHz);
    assert.ok(Math.max(...cutoffs) <= 4200 && Math.min(...cutoffs) >= 1200, `${Math.min(...cutoffs)}..${Math.max(...cutoffs)} Hz`);
    assert.ok(Math.max(...cutoffs) > Math.min(...cutoffs) * 1.5);
  });
});

describe('steady-fire attenuation', () => {
  const BOLT_SEC = 1.2;
  const run = (hits: boolean, count = 8): number[] => {
    const feel = new CueFeel(stuck);
    return Array.from({ length: count }, (_, i) => {
      if (hits) feel.landed(i * BOLT_SEC + 0.5 - BOLT_SEC);
      return feel.cast('bolt', i * BOLT_SEC).gain;
    });
  };

  it('plays two casts in full, then ducks 30-45% and stays there', () => {
    const gains = run(true);
    assert.equal(gains[0], 1);
    assert.equal(gains[1], 1);
    for (const g of gains.slice(2)) assert.ok(g <= 0.7 + 1e-9 && g >= 0.55 - 1e-9, `${gains}`);
    assert.ok(gains[7]! < gains[2]!, 'the duck deepens as the loop goes on');
  });

  it('gets much quieter when nothing has been hit for 1.2 s', () => {
    const hitting = run(true);
    const whiffing = run(false);
    assert.ok(whiffing[7]! <= hitting[7]! * 0.6, `${whiffing[7]} vs ${hitting[7]}`);
    assert.ok(whiffing[7]! > 0, 'a whisper, not a dropout');
  });

  it('comes back to full after a lull', () => {
    const feel = new CueFeel(stuck);
    for (let i = 0; i < 6; i += 1) feel.cast('bolt', i * BOLT_SEC);
    assert.equal(feel.cast('bolt', 60).gain, 1);
  });

  it('counts each weapon on its own', () => {
    const feel = new CueFeel(stuck);
    for (let i = 0; i < 6; i += 1) feel.cast('bolt', i * BOLT_SEC);
    assert.equal(feel.cast('whip', 6 * BOLT_SEC).gain, 1);
  });

  it('covers even the slowest auto-cast (4.5 s)', () => {
    const feel = new CueFeel(stuck);
    for (let i = 0; i < 3; i += 1) feel.cast('strike', i * 4.5);
    assert.ok(feel.cast('strike', 13.5).gain < 0.7);
  });
});

describe('variant picking', () => {
  it('never picks the same variant twice running', () => {
    for (const random of [stuck, seeded(11), () => 0, () => 0.999999]) {
      const feel = new CueFeel(random);
      let last = -1;
      for (let i = 0; i < 60; i += 1) {
        const v = feel.pick('hit', 3);
        assert.ok(v >= 0 && v < 3 && v !== last);
        last = v;
      }
    }
  });
  it('a lone variant is always 0', () => {
    const feel = new CueFeel(stuck);
    assert.deepEqual([feel.pick('x', 1), feel.pick('x', 1)], [0, 0]);
  });
});
