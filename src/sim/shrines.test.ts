import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DISPLAY_CONTRACT,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  RUN_PACING_TUNING,
  type InputSnapshot,
} from '../contracts/index.ts';
import {
  BIOME_ROSTER,
  SHRINE_BLESSING_ROSTER,
  SHRINE_CHARGE_DURATION_SEC,
  SHRINE_CHARGE_RADIUS_PX,
  SHRINE_DECAY_SPEED_RATIO,
  SHRINE_DEFAULT_CRIT_MULTIPLIER,
  SHRINE_FIRST_MAX_DIST_PX,
  SHRINE_FIRST_MIN_DIST_PX,
  SHRINE_MIN_SPACING_PX,
  applyPlaytestCommand,
  applyShrineBlessing,
  applyShrineBlessingChoice,
  createSeededRng,
  dismissChestReveal,
  grantWeaponToPlayer,
  maintainRunicShrines,
  openChestReveal,
  rollShrineBlessingOffers,
  startRun,
  stepSim,
} from './index.ts';

const DT = DISPLAY_CONTRACT.fixedTickDtSec;

const IDLE: InputSnapshot = {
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
};

function makeCleanRun(seed = 1337) {
  const rng = createSeededRng(seed);
  const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
  state.enemies = [];
  state.props = [];
  state.shrines = [];
  state.player.weapons = [];
  state.godMode = true;
  state.wave.spawnTimerSec = 999;
  state.wave.propSpawnTimerSec = 999;
  state.wave.periodicRingTimerSec = 999;
  state.audioCues = [];
  return { state, rng };
}

describe('Runic Shrines', () => {
  it('removes passive prop.rune_obelisk clutter from openingProps and decorProps in every biome', () => {
    for (const biome of BIOME_ROSTER) {
      assert.equal(
        biome.openingProps.some((p) => p.key === 'prop.rune_obelisk'),
        false,
        `${biome.id} openingProps still includes prop.rune_obelisk`,
      );
      assert.equal(
        biome.decorProps.some((p) => p.key === 'prop.rune_obelisk'),
        false,
        `${biome.id} decorProps still includes prop.rune_obelisk`,
      );
    }
  });

  it('spawns the first shrine 450-600px from origin and maintains >= 750px minimum spacing across all 3 biomes', () => {
    for (const biome of BIOME_ROSTER) {
      for (const seed of [11, 2026, 9001]) {
        const rng = createSeededRng(seed);
        const state = startRun('lantern_knight', rng, biome.id);
        assert.ok(state.shrines.length >= 2, `${biome.id} seed ${seed} should seed initial shrines`);
        const firstDist = Math.hypot(state.shrines[0]!.x, state.shrines[0]!.y);
        assert.ok(
          firstDist >= Math.max(450, SHRINE_FIRST_MIN_DIST_PX) - 1 &&
            firstDist <= Math.min(600, SHRINE_FIRST_MAX_DIST_PX) + 1,
          `${biome.id} seed ${seed} first shrine dist ${firstDist.toFixed(1)} outside 450-600px`,
        );

        // Stream additional shrines while roaming far across all four quadrants.
        const waypoints: readonly (readonly [number, number])[] = [
          [900, 0],
          [1800, 700],
          [600, 1900],
          [-1100, 1300],
          [-1900, -400],
          [0, -1800],
        ];
        for (const [wx, wy] of waypoints) {
          state.player.x = wx;
          state.player.y = wy;
          maintainRunicShrines(state);
        }

        assert.ok(state.shrines.length >= 6, `${biome.id} should stream shrines during exploration`);
        for (let i = 0; i < state.shrines.length; i += 1) {
          for (let j = i + 1; j < state.shrines.length; j += 1) {
            const a = state.shrines[i]!;
            const b = state.shrines[j]!;
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            assert.ok(
              dist >= 750 && dist >= SHRINE_MIN_SPACING_PX - 1,
              `${biome.id} seed ${seed} shrines ${a.id} & ${b.id} too close: ${dist.toFixed(1)}px`,
            );
          }
        }
      }
    }
  });

  it('charges over 2.5s inside the 52px ring, gently decays at 0.35x outside, and opens 3 unique blessings', () => {
    const { state, rng } = makeCleanRun(42);
    applyPlaytestCommand(state, { type: 'spawn_runic_shrine' }, rng);
    assert.equal(state.shrines.length, 1);
    const shrine = state.shrines[0]!;
    assert.equal(shrine.chargeRadius, SHRINE_CHARGE_RADIUS_PX);
    assert.equal(shrine.spent, false);

    // Charge halfway inside the ring (1.25s = 75 ticks at 60 Hz).
    state.player.x = shrine.x + 28;
    state.player.y = shrine.y;
    for (let t = 0; t < 75; t += 1) {
      stepSim(state, IDLE, DT, rng);
    }
    assert.equal(state.mode, 'playing');
    assert.equal(shrine.charging, true);
    assert.ok(Math.abs(shrine.chargeProgress - 0.5) < 0.015, `expected ~0.5 progress, got ${shrine.chargeProgress}`);

    // Step outside for 1.0s (60 ticks); expect 0.35x gentle decay (not instant reset).
    const beforeDecay = shrine.chargeProgress;
    state.player.x = shrine.x + SHRINE_CHARGE_RADIUS_PX + 24;
    for (let t = 0; t < 60; t += 1) {
      stepSim(state, IDLE, DT, rng);
    }
    const expectedDecay = (1.0 * SHRINE_DECAY_SPEED_RATIO) / SHRINE_CHARGE_DURATION_SEC;
    assert.equal(shrine.charging, false);
    assert.ok(shrine.chargeProgress > 0.3, 'stepping outside must decay gently rather than reset');
    assert.ok(
      Math.abs(beforeDecay - shrine.chargeProgress - expectedDecay) < 0.015,
      `expected decay ~${expectedDecay.toFixed(3)}, got ${(beforeDecay - shrine.chargeProgress).toFixed(3)}`,
    );

    // Re-enter and charge to completion.
    state.player.x = shrine.x + 24;
    const expectedTicksLeft = Math.ceil(((1 - shrine.chargeProgress) * SHRINE_CHARGE_DURATION_SEC) / DT) + 1;
    let sawCue = false;
    for (let t = 0; t < expectedTicksLeft; t += 1) {
      const next = stepSim(state, IDLE, DT, rng);
      if (next.audioCues.includes('shrine_activate')) sawCue = true;
      if (next.mode === 'shrine_blessing') break;
    }
    assert.equal(state.mode, 'shrine_blessing');
    assert.equal(shrine.spent, true);
    assert.equal(shrine.chargeProgress, 1);
    assert.equal(sawCue, true);
    assert.equal(state.shrineOffers.length, 3);
    assert.equal(new Set(state.shrineOffers.map((o) => o.id)).size, 3);
  });

  it('fires a knockback shockwave pushing nearby non-boss foes while leaving bosses untouched', () => {
    const { state, rng } = makeCleanRun(99);
    applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
    const boss = state.enemies[0]!;
    const grunt = {
      ...boss,
      id: state.nextEntityId++,
      category: 'standard' as const,
      bossRole: null,
      isElite: false,
      knockbackRes: 0,
      speed: 0,
      x: 68,
      y: 0,
      prevX: 68,
      prevY: 0,
    };
    boss.speed = 0;
    boss.x = -58;
    boss.y = 0;
    boss.prevX = -58;
    boss.prevY = 0;
    state.enemies = [boss, grunt];

    const shrine = {
      id: state.nextEntityId++,
      x: 32,
      y: 0,
      radius: 10,
      chargeRadius: SHRINE_CHARGE_RADIUS_PX,
      chargeProgress: 0.995,
      charging: true,
      ambushTriggered: false,
      spent: false,
    };
    state.shrines = [shrine];
    state.player.x = 12;
    state.player.y = 0;

    stepSim(state, IDLE, DT, rng);
    assert.equal(state.mode, 'shrine_blessing');
    assert.ok(grunt.kbVx > 80, `expected outward knockback on non-boss enemy, got kbVx=${grunt.kbVx}`);
    assert.equal(boss.kbVx, 0, 'boss must not be knocked back by shrine shockwave');
    assert.equal(boss.kbVy, 0, 'boss must not be knocked back by shrine shockwave');
    assert.ok(state.particles.some((p) => p.kind === 'ring' && p.maxRadius >= 120));

    // Choosing a blessing resumes play and integrates the shockwave displacement.
    const xBeforeResume = grunt.x;
    assert.equal(applyShrineBlessingChoice(state, 0, rng), true);
    assert.equal(state.mode, 'playing');
    for (let t = 0; t < 12; t += 1) {
      stepSim(state, IDLE, DT, rng);
    }
    assert.ok(grunt.x > xBeforeResume + 10, `expected grunt knocked outward, ${xBeforeResume} -> ${grunt.x}`);
  });

  it('enforces spent-state idempotency so a completed shrine can never activate twice', () => {
    const { state, rng } = makeCleanRun(321);
    state.shrines = [
      {
        id: state.nextEntityId++,
        x: 30,
        y: 0,
        radius: 10,
        chargeRadius: SHRINE_CHARGE_RADIUS_PX,
        chargeProgress: 1,
        charging: false,
        ambushTriggered: false,
        spent: false,
      },
    ];
    state.player.x = 10;
    state.player.y = 0;
    stepSim(state, IDLE, DT, rng);
    assert.equal(state.mode, 'shrine_blessing');
    assert.equal(applyShrineBlessingChoice(state, 1, rng), true);
    assert.equal(state.mode, 'playing');
    assert.equal(state.shrines[0]!.spent, true);

    // Stand inside the spent ring for 4 full seconds; nothing retriggers.
    for (let t = 0; t < 240; t += 1) {
      stepSim(state, IDLE, DT, rng);
      assert.equal(state.mode, 'playing');
      assert.equal(state.audioCues.includes('shrine_activate'), false);
    }
    assert.equal(state.shrines[0]!.spent, true);
    assert.equal(state.shrines[0]!.charging, false);
  });

  it('retains spent shrines and landmark spacing after streaming more than 64 shrines and backtracking', () => {
    const rng = createSeededRng(2027);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.enemies = [];
    state.player.weapons = [];
    state.godMode = true;
    state.wave.spawnTimerSec = 999;
    state.wave.propSpawnTimerSec = 999;
    state.wave.periodicRingTimerSec = 999;

    const first = state.shrines[0]!;
    const initialSnapshot = state.shrines.map((s) => ({ id: s.id, x: s.x, y: s.y }));
    first.chargeProgress = 1;
    state.player.x = first.x + 20;
    state.player.y = first.y;
    stepSim(state, IDLE, DT, rng);
    assert.equal(state.mode, 'shrine_blessing');
    assert.equal(applyShrineBlessingChoice(state, 0, rng), true);
    assert.equal(first.spent, true);
    for (const s of state.shrines) {
      s.spent = true;
    }

    // Stream far past the former 64-shrine tracking cap.
    for (let step = 1; step <= 160 && state.shrines.length <= 80; step += 1) {
      state.player.x = step * 900;
      state.player.y = (step % 2) * 450;
      maintainRunicShrines(state);
    }
    assert.ok(state.shrines.length > 80, `expected > 80 tracked shrines, got ${state.shrines.length}`);

    // Backtrack to the origin and trigger shrine maintenance around the spent opening landmarks.
    state.player.x = 0;
    state.player.y = 0;
    maintainRunicShrines(state);
    state.player.x = first.x + 20;
    state.player.y = first.y;
    maintainRunicShrines(state);

    for (const orig of initialSnapshot) {
      const retained = state.shrines.find((s) => s.id === orig.id);
      assert.ok(retained, `initial shrine ${orig.id} was evicted`);
      assert.equal(retained.x, orig.x);
      assert.equal(retained.y, orig.y);
      assert.equal(retained.spent, true);
    }

    // Confirm every pair across the entire run still satisfies minimum spacing.
    for (let i = 0; i < state.shrines.length; i += 1) {
      for (let j = i + 1; j < state.shrines.length; j += 1) {
        const a = state.shrines[i]!;
        const b = state.shrines[j]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        assert.ok(
          dist >= SHRINE_MIN_SPACING_PX,
          `shrines ${a.id} & ${b.id} violated spacing after backtracking: ${dist.toFixed(1)}px`,
        );
      }
    }

    // Standing in the returned-to spent shrine still does not reactivate it.
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, IDLE, DT, rng);
      assert.equal(state.mode, 'playing');
    }
  });

  it('applies and stacks all 7 permanent Runic Shrine blessings cleanly', () => {
    assert.equal(SHRINE_BLESSING_ROSTER.length, 7);

    // 1. Oath of Might (+15% Damage, stackable)
    {
      const { state } = makeCleanRun(1);
      const baseMight = state.player.mightMul;
      applyShrineBlessing(state, 'oath_of_might');
      applyShrineBlessing(state, 'oath_of_might');
      assert.ok(Math.abs(state.player.mightMul - (baseMight + 0.3)) < 1e-6);
      assert.equal(state.player.shrineBlessings.oath_of_might, 2);
    }

    // 2. Chrono Pulse (-10% Weapon Cooldown, respects floor)
    {
      const { state } = makeCleanRun(2);
      applyShrineBlessing(state, 'chrono_pulse');
      assert.ok(Math.abs(state.player.cooldownMul - 0.9) < 1e-6);
      for (let i = 0; i < 12; i += 1) applyShrineBlessing(state, 'chrono_pulse');
      assert.equal(state.player.cooldownMul, RUN_PACING_TUNING.minCooldownMul);
    }

    // 3. Arcane Reach (+18% Area & +25% Pickup Radius)
    {
      const { state } = makeCleanRun(3);
      const baseArea = state.player.areaMul;
      const basePickup = state.player.pickupRadius;
      applyShrineBlessing(state, 'arcane_reach');
      assert.ok(Math.abs(state.player.areaMul - (baseArea + 0.18)) < 1e-6);
      assert.ok(Math.abs(state.player.pickupRadius - basePickup * 1.25) < 1e-6);
    }

    // 4. Sanctuary Blood (+25 Max HP & Restore 40% HP)
    {
      const { state } = makeCleanRun(4);
      const baseMax = state.player.maxHp;
      state.player.hp = 40;
      applyShrineBlessing(state, 'sanctuary_blood');
      assert.equal(state.player.maxHp, baseMax + 25);
      assert.equal(state.player.hp, 40 + Math.round((baseMax + 25) * 0.4));
    }

    // 5. Swift Stride (+12% Move Speed & +10% Crit Chance)
    {
      const { state, rng } = makeCleanRun(5);
      const baseSpeed = state.player.moveSpeedMul;
      applyShrineBlessing(state, 'swift_stride');
      assert.ok(Math.abs(state.player.moveSpeedMul - (baseSpeed + 0.12)) < 1e-6);
      assert.ok(Math.abs(state.player.critChanceBonus - 0.1) < 1e-6);
      // Verify critChanceBonus actively raises crit rate on weapons with 0 base crit (Ward Aura).
      for (let i = 0; i < 7; i += 1) applyShrineBlessing(state, 'swift_stride');
      grantWeaponToPlayer(state, 'ward_aura', 1);
      applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
      const dummy = state.enemies[0]!;
      dummy.x = state.player.x + 12;
      dummy.y = state.player.y;
      dummy.hp = 99999;
      dummy.maxHp = 99999;
      dummy.speed = 0;
      let sawCrit = false;
      let critHitDmg = 0;
      for (let t = 0; t < 240; t += 1) {
        const hpBefore = dummy.hp;
        stepSim(state, IDLE, DT, rng);
        if (state.audioCues.includes('crit')) {
          sawCrit = true;
          critHitDmg = hpBefore - dummy.hp;
          break;
        }
      }
      assert.equal(sawCrit, true, 'Swift Stride critChanceBonus should produce real combat crits');
      const expectedCritDmg = Math.round(5 * SHRINE_DEFAULT_CRIT_MULTIPLIER);
      assert.equal(critHitDmg, expectedCritDmg, `expected ${expectedCritDmg} crit damage on Lv1 Ward Aura, got ${critHitDmg}`);
    }

    // 6. Gilded Harvest (+20% XP Gain & +40% Gold)
    {
      const { state, rng } = makeCleanRun(6);
      state.player.xpToNext = 9999;
      applyShrineBlessing(state, 'gilded_harvest');
      assert.ok(Math.abs(state.player.xpGainMul - 1.2) < 1e-6);
      assert.ok(Math.abs(state.player.goldGainMul - 1.4) < 1e-6);
      state.gems.push({
        id: state.nextEntityId++,
        prevX: 0,
        prevY: -4,
        x: 0,
        y: -4,
        value: 10,
        tier: 'prism',
        spriteKey: 'pickup.xp_violet',
        spawnTick: 0,
        magnetState: 'idle',
        magnetTimerSec: 0,
        pullSpeed: 0,
        hopDirX: 0,
        hopDirY: 0,
        bobOffset: 0,
      });
      state.pickups.push({
        id: state.nextEntityId++,
        prevX: 0,
        prevY: -4,
        x: 0,
        y: -4,
        kind: 'gold_pouch',
        spriteKey: 'pickup.gold_pouch',
        value: 10,
        bobOffset: 0,
      });
      stepSim(state, IDLE, DT, rng);
      assert.ok(Math.abs(state.player.xp - 12) < 1e-6);
      assert.equal(state.gold, 14);

      const baseRun = makeCleanRun(60);
      const gildedRun = makeCleanRun(60);
      applyShrineBlessing(gildedRun.state, 'gilded_harvest');
      const baseChest = openChestReveal(baseRun.state, 'standard_late', 1, baseRun.rng);
      const gildedChest = openChestReveal(gildedRun.state, 'standard_late', 1, gildedRun.rng);
      assert.equal(gildedChest.totalGold, Math.round(baseChest.totalGold * 1.4));
    }

    // 7. Cursed Bargain (+28% Damage, +12% Enemy Speed)
    {
      const baseRun = makeCleanRun(7);
      const cursedRun = makeCleanRun(7);
      applyShrineBlessing(cursedRun.state, 'cursed_bargain');
      assert.ok(Math.abs(cursedRun.state.player.mightMul - (baseRun.state.player.mightMul + 0.28)) < 1e-6);
      assert.ok(Math.abs(cursedRun.state.enemySpeedMul - 1.12) < 1e-6);
      for (const run of [baseRun, cursedRun]) {
        applyPlaytestCommand(run.state, { type: 'spawn_boss' }, run.rng);
        const e = run.state.enemies[0]!;
        e.x = 200;
        e.y = 0;
        e.prevX = 200;
        e.prevY = 0;
        e.speed = 50;
        stepSim(run.state, IDLE, DT, run.rng);
      }
      const baseDelta = 200 - baseRun.state.enemies[0]!.x;
      const cursedDelta = 200 - cursedRun.state.enemies[0]!.x;
      assert.ok(Math.abs(cursedDelta / baseDelta - 1.12) < 1e-4);
    }

    // Rolling offers stays deterministic and unique.
    const a = makeCleanRun(555);
    const b = makeCleanRun(555);
    assert.deepEqual(rollShrineBlessingOffers(a.state, a.rng), rollShrineBlessingOffers(b.state, b.rng));

    // Dismissing a chest into a queued shrine blessing keeps rngState synced with the injected RNG.
    const queued = makeCleanRun(777);
    openChestReveal(queued.state, 'standard_late', 1, queued.rng);
    queued.state.pendingShrineBlessings = 1;
    assert.equal(dismissChestReveal(queued.state, queued.rng), true);
    assert.equal(queued.state.mode, 'shrine_blessing');
    assert.equal(queued.state.shrineOffers.length, 3);
    assert.equal(queued.state.rngState, queued.rng.getState());
  });
});
