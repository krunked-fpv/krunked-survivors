import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import {
  DISPLAY_CONTRACT,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  JUICE_CURVES,
  hasSprite,
  type AtlasManifest,
  type InputSnapshot,
} from '../contracts/index.ts';
import {
  HERO_ROSTER,
  applyPerkChoice,
  applyPlaytestCommand,
  computeStateHash,
  createSeededRng,
  dismissChestReveal,
  enforceFloorGemClusterMerge,
  openChestReveal,
  startRun,
  stepSim,
} from './index.ts';

function makeInput(overrides: Partial<InputSnapshot> = {}): InputSnapshot {
  return {
    moveX: 0,
    moveY: 0,
    facingX: 1,
    facingY: 0,
    source: 'none',
    pausePressed: false,
    confirmPressed: false,
    heldKeys: [],
    thumbstick: INITIAL_TOUCH_THUMBSTICK,
    gamepadBaseline: INITIAL_GAMEPAD_BASELINE,
    ...overrides,
  };
}

describe('Wave 1 deterministic simulation', () => {
  it('produces identical state hashes across identical seeded replays', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const runReplay = () => {
      const rng = createSeededRng(424242);
      const state = startRun('lantern_knight', rng);
      for (let t = 0; t < 300; t += 1) {
        const moveX = t < 120 ? 1 : t < 200 ? 0 : -0.707;
        const moveY = t < 120 ? 0.25 : t < 200 ? 0 : 0.707;
        stepSim(
          state,
          makeInput({ moveX, moveY, facingX: moveX || 1, facingY: moveY, source: moveX ? 'keyboard' : 'none' }),
          dt,
          rng,
        );
        if (state.mode === 'level_up') {
          applyPerkChoice(state, 0, rng);
        }
      }
      return { hash: computeStateHash(state), x: state.player.x, y: state.player.y, kills: state.kills };
    };

    const a = runReplay();
    const b = runReplay();
    assert.deepEqual(a, b);
  });

  it('brings player velocity crisply to zero on stop and spawns footstep dust', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const rng = createSeededRng(77);
    const state = startRun('dusk_gunslinger', rng);
    state.enemies = [];

    for (let i = 0; i < 30; i += 1) {
      stepSim(state, makeInput({ moveX: 1, facingX: 1, source: 'keyboard' }), dt, rng);
    }
    assert.ok(state.player.vx > 45);
    assert.ok(state.particles.length > 0, 'expected footstep dust specks while moving');

    for (let i = 0; i < 15; i += 1) {
      stepSim(state, makeInput(), dt, rng);
    }
    assert.equal(state.player.vx, 0);
    assert.equal(state.player.vy, 0);
  });

  it('fires all 4 hero starter weapons and damages nearby enemies', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    for (const hero of HERO_ROSTER) {
      const rng = createSeededRng(9001);
      const state = startRun(hero.id, rng);
      const target = state.enemies[0]!;
      target.x = 28;
      target.y = 0;
      target.prevX = 28;
      target.prevY = 0;
      target.hp = 80;
      target.maxHp = 80;
      target.speed = 0;
      state.enemies = [target];
      state.godMode = true;

      let damaged = false;
      for (let i = 0; i < 180; i += 1) {
        stepSim(state, makeInput({ facingX: 1, facingY: 0 }), dt, rng);
        if (target.hp < 80) {
          damaged = true;
          break;
        }
      }
      assert.equal(damaged, true, `expected ${hero.id} starter weapon (${hero.starterWeapon}) to damage enemy`);
    }
  });

  it('merges >200 floor XP gems down to <=180 into a vault cluster while preserving magnetized gems', () => {
    const rng = createSeededRng(1234);
    const state = startRun('lantern_knight', rng);
    state.gems = [];

    let totalBefore = 0;
    for (let i = 0; i < 235; i += 1) {
      const magnetized = i < 10;
      const val = 2;
      totalBefore += val;
      state.gems.push({
        id: 1000 + i,
        prevX: 400 + i,
        prevY: 400,
        x: magnetized ? 18 : 400 + i,
        y: magnetized ? 0 : 400,
        value: val,
        tier: 'diamond',
        spriteKey: 'pickup.xp_amber',
        spawnTick: i,
        magnetState: magnetized ? 'pull' : 'idle',
        magnetTimerSec: 0,
        pullSpeed: JUICE_CURVES.magnet.initialPullSpeedPxPerSec,
        hopDirX: 0,
        hopDirY: 0,
        bobOffset: 0,
      });
    }

    const merged = enforceFloorGemClusterMerge(state);
    assert.equal(merged, true);
    assert.ok(state.gems.length <= JUICE_CURVES.gemClusterMerge.targetActiveAfterMerge);
    const totalAfter = state.gems.reduce((acc, g) => acc + g.value, 0);
    assert.equal(totalAfter, totalBefore);
    const magCount = state.gems.filter((g) => g.magnetState === 'pull').length;
    assert.equal(magCount, 10, 'magnetized gems must never be hijacked by floor merge');
    assert.ok(state.gems.some((g) => g.tier === 'vault_cluster'));
  });

  it('supports playtest warp, boss spawn, force level-up, perk deltas, and 1/3/5 chests', () => {
    const rng = createSeededRng(555);
    const state = startRun('plague_alchemist', rng);

    applyPlaytestCommand(state, { type: 'warp_minute', deltaMinutes: 5 }, rng);
    assert.equal(Math.floor(state.elapsedSec / 60), 5);
    assert.ok(state.enemies.some((e) => e.category === 'boss'));

    applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
    assert.ok(state.enemies.some((e) => e.name === 'Ashwood Necrolord'));

    applyPlaytestCommand(state, { type: 'force_level_up' }, rng);
    assert.equal(state.mode, 'level_up');
    assert.equal(state.perkOffers.length, 3);
    assert.equal(applyPerkChoice(state, 0, rng), true);
    assert.equal(state.mode, 'playing');

    const reveal5 = openChestReveal(state, 'standard_late', 5, rng);
    assert.equal(reveal5.count, 5);
    assert.equal(reveal5.rewards.length, 5);
    assert.equal(state.mode, 'chest');
    assert.equal(dismissChestReveal(state, rng), true);
    assert.equal(state.mode, 'playing');

    applyPlaytestCommand(state, { type: 'kill_all' }, rng);
    assert.equal(state.enemies.length, 0);
  });

  it('packs a valid 8-bit RGBA binary-alpha atlas matching contracts and base-before-variants ordering', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const artDir = path.resolve(dir, '../../public/art');
    const manifest = JSON.parse(readFileSync(path.join(artDir, 'manifest.json'), 'utf8')) as AtlasManifest;
    const keys = Object.keys(manifest.sprites);
    assert.ok(keys.length >= 60, `expected >=60 packed sprites, got ${keys.length}`);

    for (const key of keys) {
      const entry = manifest.sprites[key]!;
      assert.equal(hasSprite(manifest, key, entry.category), true, `invalid manifest entry: ${key}`);
    }

    // Verify all base weapons are registered strictly before any evolved weapon key
    const lastBaseIdx = Math.max(...keys.map((k, i) => (k.startsWith('icon.weapon.') ? i : -1)));
    const firstEvoIdx = Math.min(...keys.map((k, i) => (k.startsWith('icon.evo.') ? i : keys.length)));
    assert.ok(lastBaseIdx >= 0 && lastBaseIdx < firstEvoIdx, 'base weapon icons must precede evolved variants');

    // Verify PNG header (8-bit RGBA, colorType=6), size < 700 KB, and strict binary alpha [0, 255]
    const png = readFileSync(path.join(artDir, 'atlas_main.png'));
    assert.ok(png.length < 700 * 1024);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.equal(png[24], 8);
    assert.equal(png[25], 6);

    const idatChunks: Buffer[] = [];
    let offset = 8;
    while (offset < png.length) {
      const len = png.readUInt32BE(offset);
      const tag = png.subarray(offset + 4, offset + 8).toString('ascii');
      if (tag === 'IDAT') {
        idatChunks.push(png.subarray(offset + 8, offset + 8 + len));
      }
      offset += 12 + len;
    }
    const raw = inflateSync(Buffer.concat(idatChunks));
    const stride = 1 + width * 4;
    for (let y = 0; y < height; y += 1) {
      const rowFilter = raw[y * stride];
      assert.equal(rowFilter, 0);
      for (let x = 0; x < width; x += 1) {
        const alpha = raw[y * stride + 1 + x * 4 + 3];
        assert.ok(alpha === 0 || alpha === 255, `semi-transparent alpha=${alpha} at (${x},${y})`);
      }
    }
  });
});
