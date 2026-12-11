import type { SeededRng } from '../contracts/index.ts';

/**
 * Deterministic Mulberry32 PRNG satisfying `SeededRng` from `src/contracts/`.
 * Zero ambient entropy; serializable internal 32-bit state for exact replay.
 */
export function createSeededRng(initialSeed: number): SeededRng {
  const normalizedSeed = (initialSeed >>> 0) || 0x9e3779b9;
  let state = normalizedSeed;

  return {
    seed: normalizedSeed,
    nextFloat(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    nextInt(minInclusive: number, maxExclusive: number): number {
      const lo = Math.ceil(minInclusive);
      const hi = Math.floor(maxExclusive);
      if (hi <= lo) {
        return lo;
      }
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const frac = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      return lo + Math.floor(frac * (hi - lo));
    },
    getState(): number {
      return state >>> 0;
    },
  };
}

/** Deterministic integer spatial hash in `[0, 0xffffffff]` for seamless tile and decor variance. */
export function hashCoords2D(ix: number, iy: number, seed = 1337): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
