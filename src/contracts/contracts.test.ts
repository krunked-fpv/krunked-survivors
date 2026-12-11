import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  BALANCE_ORACLE,
  CORE_WEAPONS,
  DEFAULT_EMPTY_ATLAS_MANIFEST,
  DISPLAY_CONTRACT,
  EVOLVED_WEAPONS,
  FPS_CAPS,
  FPS_CAP_LIST,
  INPUT_CONTRACT,
  JUICE_CURVES,
  PALETTE,
  PASSIVE_RELICS,
  SIM_BOUNDARY_CONTRACT,
  SPRITE_DIMENSIONS,
  WAVE_TIMELINE,
  applyRadialDeadzone,
  captureGamepadDriftBaseline,
  checkSimModuleSource,
  computeEnemyHp,
  computeIntegerBackingScale,
  createRestoredInputState,
  fpsCapToFrameMs,
  getEvolutionLevelStats,
  getWaveForTimeSec,
  getWeaponLevelStats,
  hasSprite,
  isDisallowedGrassGreenHex,
  isValidSpriteSize,
  lerpTransform,
  resolveChestItemCount,
  snapshotPrevTransform,
  xpRequiredForNextLevel,
  type AtlasManifest,
  type WeaponId,
} from './index.ts';

describe('Wave 0 balance oracle contract', () => {
  it('deeply freezes top-level oracle and contract structures', () => {
    assert.equal(Object.isFrozen(BALANCE_ORACLE), true);
    assert.equal(Object.isFrozen(WAVE_TIMELINE), true);
    assert.equal(Object.isFrozen(WAVE_TIMELINE[0]), true);
    assert.equal(Object.isFrozen(CORE_WEAPONS.arc_whip.levels), true);
    assert.equal(Object.isFrozen(EVOLVED_WEAPONS.crimson_lash.levels), true);
    assert.equal(Object.isFrozen(EVOLVED_WEAPONS.crimson_lash.levels[7]), true);
    assert.equal(Object.isFrozen(JUICE_CURVES.xpGemTiers), true);
    assert.equal(Object.isFrozen(DISPLAY_CONTRACT), true);
    assert.equal(Object.isFrozen(PALETTE), true);
    assert.equal(Object.isFrozen(INPUT_CONTRACT.gamepad), true);
    assert.equal(Object.isFrozen(SIM_BOUNDARY_CONTRACT), true);
    assert.equal(Object.isFrozen(SIM_BOUNDARY_CONTRACT.determinism), true);
    assert.equal(Object.isFrozen(SIM_BOUNDARY_CONTRACT.forbiddenGlobalsAndApis), true);
  });

  it('covers minutes 0..30 with bounded intervals, caps, and knockback resistance', () => {
    assert.equal(WAVE_TIMELINE.length, 31);
    WAVE_TIMELINE.forEach((wave, index) => {
      assert.equal(wave.minute, index);
      assert.equal(wave.timestampSec, index * 60);
      assert.ok(wave.spawnIntervalMs >= 100);
      assert.ok(wave.minActiveCap >= 1 && wave.minActiveCap <= 300);
      assert.ok(wave.maxActiveCap >= wave.minActiveCap && wave.maxActiveCap <= 300);
      assert.ok(wave.knockbackResistance >= 0 && wave.knockbackResistance <= 1);
    });

    assert.equal(getWaveForTimeSec(0).minute, 0);
    assert.equal(getWaveForTimeSec(599).minute, 9);
    assert.equal(getWaveForTimeSec(600).minute, 10);
    assert.equal(getWaveForTimeSec(9999).minute, 30);

    const m30 = WAVE_TIMELINE[30]!;
    assert.equal(m30.elitesAndBosses.length, 1);
    assert.equal(m30.elitesAndBosses[0]!.role, 'overtime_warden');
    assert.equal(m30.elitesAndBosses[0]!.knockbackImmune, true);
    assert.equal(computeEnemyHp(15, 20, true), 3000);
    assert.equal(computeEnemyHp(50, 20, false), 500);
  });

  it('defines 8 core weapons (Lv1-8), 8 unique passives, and 8 unique 1:1 evolutions (Lv1-8)', () => {
    const weaponIds = Object.keys(CORE_WEAPONS) as WeaponId[];
    const passiveIds = Object.keys(PASSIVE_RELICS);
    const evolutionIds = Object.keys(EVOLVED_WEAPONS);

    assert.equal(weaponIds.length, 8);
    assert.equal(passiveIds.length, 8);
    assert.equal(evolutionIds.length, 8);

    const seenPassives = new Set<string>();
    const seenEvolutions = new Set<string>();

    for (const id of weaponIds) {
      const weapon = CORE_WEAPONS[id];
      assert.equal(weapon.levels.length, 8, `${id} must define levels 1..8`);
      assert.ok(PASSIVE_RELICS[weapon.pairedPassiveId], `${id} passive missing`);
      const evo = EVOLVED_WEAPONS[weapon.evolutionId];
      assert.ok(evo, `${id} evolution missing`);
      assert.equal(evo.baseWeaponId, id);
      assert.equal(evo.requiresPassiveId, weapon.pairedPassiveId);
      assert.equal(evo.levels.length, 8, `${evo.id} must define levels 1..8`);
      assert.equal(Object.isFrozen(evo.levels), true);
      assert.deepEqual(evo.stats, evo.levels[0], `${evo.id}.stats must mirror levels[0]`);

      seenPassives.add(weapon.pairedPassiveId);
      seenEvolutions.add(weapon.evolutionId);

      weapon.levels.forEach((pt, idx) => {
        assert.equal(pt.level, idx + 1);
        assert.equal(Math.round(pt.powerUnits * 10), pt.damage);
        assert.ok(pt.cooldownMs > 0);
        assert.ok(pt.amount >= 1);
        assert.ok(pt.areaMul > 0);
        assert.ok(pt.speedMul > 0);
        assert.ok(pt.durationMs >= 0);
        assert.ok(pt.knockback >= 0);
        assert.ok(pt.pierce === -1 || pt.pierce >= 1);
      });

      evo.levels.forEach((pt, idx) => {
        assert.equal(pt.level, idx + 1);
        assert.equal(Object.isFrozen(pt), true);
        assert.equal(Math.round(pt.powerUnits * 10), pt.damage, `${evo.id} Lv${pt.level} damage mismatch`);
        assert.ok(pt.cooldownMs > 0);
        assert.ok(pt.amount >= 1);
        assert.ok(pt.areaMul > 0);
        assert.ok(pt.speedMul > 0);
        assert.ok(pt.durationMs >= 0);
        assert.ok(pt.knockback >= 0);
        assert.ok(pt.pierce === -1 || pt.pierce >= 1);
        if (idx > 0) {
          const prev = evo.levels[idx - 1]!;
          assert.ok(pt.powerUnits >= prev.powerUnits, `${evo.id} Lv${pt.level} power regressed`);
          assert.ok(pt.damage >= prev.damage, `${evo.id} Lv${pt.level} damage regressed`);
          assert.ok(pt.cooldownMs <= prev.cooldownMs, `${evo.id} Lv${pt.level} cooldown regressed`);
          assert.ok(pt.amount >= prev.amount, `${evo.id} Lv${pt.level} amount regressed`);
          assert.ok(pt.areaMul >= prev.areaMul, `${evo.id} Lv${pt.level} area regressed`);
          assert.ok(pt.speedMul >= prev.speedMul, `${evo.id} Lv${pt.level} speed regressed`);
          assert.ok(pt.durationMs >= prev.durationMs, `${evo.id} Lv${pt.level} duration regressed`);
          assert.ok(pt.knockback >= prev.knockback, `${evo.id} Lv${pt.level} knockback regressed`);
          assert.ok(
            pt.freezeDurationMs >= prev.freezeDurationMs,
            `${evo.id} Lv${pt.level} freezeDuration regressed`,
          );
          assert.ok(
            (prev.pierce === -1 && pt.pierce === -1) || (prev.pierce >= 1 && pt.pierce >= prev.pierce),
            `${evo.id} Lv${pt.level} pierce regressed`,
          );
        }
      });

      assert.equal(getEvolutionLevelStats(evo.id, 0).level, 1);
      assert.equal(getEvolutionLevelStats(evo.id, 8).level, 8);
      assert.equal(getEvolutionLevelStats(evo.id, 99).level, 8);
    }

    assert.equal(seenPassives.size, 8);
    assert.equal(seenEvolutions.size, 8);
    assert.equal(getWeaponLevelStats('homing_bolt', 1).pierce, 1);
    assert.equal(getWeaponLevelStats('homing_bolt', 8).pierce, 2);
    assert.equal(getEvolutionLevelStats('starfall_barrage', 1).pierce, 2);
    assert.equal(getEvolutionLevelStats('starfall_barrage', 8).pierce, 5);
    assert.equal(getEvolutionLevelStats('absolute_zero', 8).freezeDurationMs, 9500);
    assert.deepEqual([...PASSIVE_RELICS.lodestone_ring.perLevelDeltas], [0.5, 0.33, 0.25, 0.2, 0.33]);
  });

  it('enforces juice, XP curve, gem-merge (>200), hit-flash, hit-stop, and chest jackpot bounds', () => {
    assert.equal(JUICE_CURVES.gemClusterMerge.floorThreshold, 200);
    assert.ok(JUICE_CURVES.gemClusterMerge.targetActiveAfterMerge < 200);
    assert.deepEqual([...JUICE_CURVES.hitFlash.extractedDurationsMs], [30, 60, 120]);
    assert.ok(JUICE_CURVES.hitStop.maxFreezeMsPerSecond <= 100);
    assert.ok(JUICE_CURVES.magnet.pullAccelerationPxPerSec2 > 0);
    assert.ok(JUICE_CURVES.magnet.baseRadiusLogicalPx > 0);

    assert.equal(xpRequiredForNextLevel(1), 5);
    assert.equal(xpRequiredForNextLevel(2), 15);
    assert.ok(xpRequiredForNextLevel(20) > xpRequiredForNextLevel(19) + 500);
    assert.ok(xpRequiredForNextLevel(40) > xpRequiredForNextLevel(39) + 2000);

    assert.equal(resolveChestItemCount(0.01, 'standard_late', 1), 5);
    assert.equal(resolveChestItemCount(0.08, 'standard_late', 1), 3);
    assert.equal(resolveChestItemCount(0.5, 'standard_late', 1), 1);
    assert.equal(resolveChestItemCount(0.01, 'tutorial_m01', 5), 1);
    assert.equal(resolveChestItemCount(0.2, 'standard_late', 3), 3);
  });
});

describe('Wave 0 display, atlas, palette, and input contracts', () => {
  it('locks the 480x270 1x pixel grid, integer scale 1..4, FPS caps, and interpolation hooks', () => {
    assert.equal(DISPLAY_CONTRACT.logicalWidth, 480);
    assert.equal(DISPLAY_CONTRACT.logicalHeight, 270);
    assert.equal(DISPLAY_CONTRACT.imageSmoothingEnabled, false);
    assert.equal(computeIntegerBackingScale(320, 180, 1), 1);
    assert.equal(computeIntegerBackingScale(960, 540, 1), 2);
    assert.equal(computeIntegerBackingScale(1920, 1080, 1), 4);
    assert.equal(computeIntegerBackingScale(3840, 2160, 2), 4);

    assert.deepEqual([...FPS_CAP_LIST], [30, 60, 90, 120, 0]);
    assert.equal(fpsCapToFrameMs(FPS_CAPS.UNCAPPED), 0);
    assert.ok(Math.abs(fpsCapToFrameMs(FPS_CAPS.FPS_60) - 16.6667) < 0.01);

    const tr = { prevX: 0, prevY: 0, x: 10, y: 20 };
    snapshotPrevTransform(tr);
    tr.x = 20;
    tr.y = 30;
    assert.deepEqual(lerpTransform(tr, 0.5, true), { x: 15, y: 25 });
    assert.deepEqual(lerpTransform(tr, 0.25, false), { x: 12.5, y: 22.5 });
  });

  it('enforces sprite dimensions and hasSprite capability gating', () => {
    assert.equal(SPRITE_DIMENSIONS.hero.width, 24);
    assert.equal(SPRITE_DIMENSIONS.hero_portrait.width, 64);
    assert.equal(SPRITE_DIMENSIONS.swarmer.width, 16);
    assert.equal(SPRITE_DIMENSIONS.standard.width, 24);
    assert.equal(SPRITE_DIMENSIONS.elite.width, 32);
    assert.equal(SPRITE_DIMENSIONS.boss.width, 48);
    assert.equal(SPRITE_DIMENSIONS.icon.width, 20);
    assert.equal(isValidSpriteSize('pickup', 20, 20), true);
    assert.equal(isValidSpriteSize('prop', 16, 16), true);
    assert.equal(isValidSpriteSize('prop', 32, 32), true);
    assert.equal(isValidSpriteSize('prop', 24, 24), false);

    assert.equal(hasSprite(DEFAULT_EMPTY_ATLAS_MANIFEST, 'hero.vanguard.idle'), false);

    const manifest: AtlasManifest = {
      schemaVersion: 1,
      pixelGrid: 1,
      sheets: {
        core: { width: 128, height: 128, ready: true },
        pending: { width: 128, height: 128, ready: false },
      },
      sprites: {
        'hero.idle': {
          key: 'hero.idle',
          sheet: 'core',
          category: 'hero',
          frame: { x: 0, y: 0, w: 24, h: 24 },
          frames: 4,
          anchorX: 0.5,
          anchorY: 0.5,
        },
        'hero.oob': {
          key: 'hero.oob',
          sheet: 'core',
          category: 'hero',
          frame: { x: 112, y: 0, w: 24, h: 24 },
          frames: 2,
          anchorX: 0.5,
          anchorY: 0.5,
        },
        'hero.loading': {
          key: 'hero.loading',
          sheet: 'pending',
          category: 'hero',
          frame: { x: 0, y: 0, w: 24, h: 24 },
          frames: 1,
          anchorX: 0.5,
          anchorY: 0.5,
        },
      },
    };

    assert.equal(hasSprite(manifest, 'hero.idle', 'hero'), true);
    assert.equal(hasSprite(manifest, 'hero.idle', 'boss'), false);
    assert.equal(hasSprite(manifest, 'hero.oob', 'hero'), false);
    assert.equal(hasSprite(manifest, 'hero.loading', 'hero'), false);
  });

  it('keeps the entire default palette free of neon or grass green', () => {
    assert.equal(PALETTE.bgDeep, '#181b28');
    assert.equal(PALETTE.bgSurface, '#232738');
    assert.equal(PALETTE.accentAmber, '#f4a259');
    assert.equal(isDisallowedGrassGreenHex('#39ff14'), true);
    assert.equal(isDisallowedGrassGreenHex('#2ea043'), true);

    for (const [token, value] of Object.entries(PALETTE)) {
      assert.equal(isDisallowedGrassGreenHex(value), false, `palette token ${token}=${value} violates anti-green contract`);
    }
  });

  it('applies 0.22 gamepad deadzone, drift guard, touch rules, and frame-1 resume restoration', () => {
    assert.equal(INPUT_CONTRACT.gamepad.deadzone, 0.22);
    assert.equal(INPUT_CONTRACT.touch.touchAction, 'none');
    assert.equal(INPUT_CONTRACT.touch.viewportFit, 'cover');
    assert.deepEqual([...INPUT_CONTRACT.touch.supportedOrientations], ['portrait', 'landscape']);

    const baseline = captureGamepadDriftBaseline(0.14, -0.1);
    assert.equal(baseline.calibrated, true);
    assert.deepEqual(applyRadialDeadzone(0.16, -0.09, 0.22, baseline), { x: 0, y: 0 });

    const tilted = applyRadialDeadzone(0.95, -0.1, 0.22, baseline);
    assert.ok(tilted.x > 0.7);

    // Intentional hard tilt during boot must not be captured as resting drift
    const heldDuringBoot = captureGamepadDriftBaseline(0.9, 0);
    assert.equal(heldDuringBoot.offsetX, 0);

    // Post-F9 / pause frame-1 restoration preserves held movement keys while stripping Pause/F9 latches
    const restored = createRestoredInputState(new Set(['KeyW', 'KeyD', 'F9', 'Escape']), { x: -1, y: 0 });
    assert.equal(restored.source, 'keyboard');
    assert.equal(restored.pausePressed, false);
    assert.equal(restored.confirmPressed, false);
    assert.equal(restored.thumbstick.active, false);
    assert.ok(restored.moveX > 0.7 && restored.moveY < -0.7);
    assert.equal(restored.heldKeys.includes('F9'), false);
    assert.equal(restored.heldKeys.includes('Escape'), false);
  });

  it('enforces the deterministic src/sim and src/contracts purity boundary', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const oracleSource = readFileSync(path.join(dir, 'balanceOracle.ts'), 'utf8');
    const indexSource = readFileSync(path.join(dir, 'index.ts'), 'utf8');
    assert.deepEqual(checkSimModuleSource('src/contracts/balanceOracle.ts', oracleSource), []);
    assert.deepEqual(checkSimModuleSource('src/contracts/index.ts', indexSource), []);

    const cleanSim = `
      import { getWaveForTimeSec, type InputSnapshot, type SeededRng } from '../contracts/index.ts';
      import { advanceTimers } from './timers.ts';
      // Comments referencing window, document, AudioContext, Date.now(), Math.random() are ignored.
      export const NOTE = 'window performance.now() Math.random()';
      export function step(dtSec: number, input: InputSnapshot, rng: SeededRng, state: { readonly window: number; confirm?: boolean }) {
        const cfg = { confirm: input.confirmPressed };
        const wave = getWaveForTimeSec(state.window + dtSec + (cfg.confirm ? 0 : 0));
        return advanceTimers(wave.spawnIntervalMs, input.moveX, rng.nextFloat());
      }
    `;
    assert.deepEqual(checkSimModuleSource('src/sim/step.ts', cleanSim), []);

    const impureImports = `
      import { draw } from '../render/canvas.ts';
      import { hud } from '../ui/hud.ts';
      import { play } from '../audio/sfx.ts';
      import '../main.ts';
      import fs from 'node:fs';
      import pkg from 'some-external-pkg';
      export const load = (p: string) => import(p);
      export { draw, hud, play, fs, pkg };
    `;
    const importViolations = checkSimModuleSource('src/sim/badImports.ts', impureImports);
    const importSymbols = importViolations.map((v) => v.symbol);
    assert.ok(importSymbols.includes('../render/canvas.ts'));
    assert.ok(importSymbols.includes('../ui/hud.ts'));
    assert.ok(importSymbols.includes('../audio/sfx.ts'));
    assert.ok(importSymbols.includes('../main.ts'));
    assert.ok(importSymbols.includes('node:fs'));
    assert.ok(importSymbols.includes('some-external-pkg'));
    assert.ok(importViolations.some((v) => v.category === 'dynamic_import'));

    const impureApis = [
      'const a = requestAnimationFrame(() => {});',
      'const b = document.getElementById("x");',
      'const c = window.innerWidth;',
      'const d = new AudioContext();',
      'const e = Date.now();',
      'const f = new Date();',
      'const g = performance.now();',
      'const h = setTimeout(() => {}, 10);',
      'const i = Math.random();',
      'const j = crypto.randomUUID();',
      'const k = fetch("/api");',
      'const l = globalThis;',
      'const m = `roll=${Math.random()}`;',
    ].join('\n');
    const apiViolations = checkSimModuleSource('src/sim/badApis.ts', impureApis);
    const categories = new Set(apiViolations.map((v) => v.category));
    for (const required of [
      'rendering',
      'ui',
      'audio',
      'wall_clock',
      'randomness',
      'storage_network',
      'environment',
    ]) {
      assert.equal(categories.has(required), true, `expected violation category: ${required}`);
    }
    assert.equal(
      apiViolations.filter((v) => v.symbol === 'Math.random').length,
      2,
      'must catch both direct and template-interpolated Math.random()',
    );
  });

  it('maintains strict clean-room isolation in contract source files', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const combined =
      readFileSync(path.join(dir, 'balanceOracle.ts'), 'utf8') +
      '\n' +
      readFileSync(path.join(dir, 'index.ts'), 'utf8');
    // Segmented literals keep the test file free of raw retail markers.
    const forbidden = [
      ['pon', 'cle'].join(''),
      ['ste', 'am'].join(''),
      ['steam', 'apps'].join(''),
      ['vampire', 'survivors'].join(''),
      ['forest', 'texturepacked'].join(''),
      ['resources', '.assets'].join(''),
    ];
    for (const marker of forbidden) {
      assert.equal(combined.toLowerCase().includes(marker), false, `unexpected marker: ${marker}`);
    }
  });
});
