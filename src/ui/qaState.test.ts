import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSeededRng, startRun, type EnemyEntity } from '../sim/index.ts';
import { buildQaFullState } from './qaState.ts';

function makeEnemy(id: number, x: number, y: number, hp: number, category: EnemyEntity['category'], isElite: boolean): EnemyEntity {
  return {
    id,
    spriteKey: 'enemy.ash_bat',
    category,
    name: 'Ash Bat',
    bossRole: category === 'boss' ? 'stage_boss' : null,
    isElite,
    radius: 8,
    prevX: x,
    prevY: y,
    x,
    y,
    hp,
    maxHp: 30,
    speed: 40,
    contactDamage: 5,
    knockbackRes: 0,
    xpReward: 1,
    chestProfile: null,
    kbVx: 0,
    kbVy: 0,
    prevRecoilX: 0,
    prevRecoilY: 0,
    recoilX: 0,
    recoilY: 0,
    faceRight: false,
    hitFlashSec: 0,
    hitFlashCrit: false,
    hitWhiteTicks: 0,
    freezeSec: 0,
    despawnSec: 60,
    walkPhase: 0,
    rangedCooldownSec: 99,
    telegraphSec: 0,
    aimX: -1,
    aimY: 0,
    isRingMember: false,
    waveRole: 'normal',
    stampedeVx: 0,
    stampedeVy: 0,
    stampedeSec: 0,
    ringSpeedMul: 1,
  };
}

describe('window.__KRUNKED_QA__.getState() read-only entity schema', () => {
  it('returns the exact deeply-frozen schema with top-40 nearest enemies, active hazards, prioritized top-30 pickups, shrines, and buttons', () => {
    const rng = createSeededRng(707);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.gold = 345;
    state.kills = 89;
    state.goldFeverSec = 4.2;
    state.player.revivalsLeft = 1;

    // Seed 55 enemies (50 living + 5 dead) at increasing distances
    state.enemies = [];
    for (let i = 0; i < 55; i += 1) {
      state.enemies.push(
        makeEnemy(
          i + 1,
          state.player.x + (55 - i) * 10,
          state.player.y,
          i < 5 ? 0 : 25,
          i === 2 ? 'boss' : i === 5 ? 'elite' : 'swarmer',
          i === 2 || i === 5,
        ),
      );
    }

    // Seed 1 active hazard and 1 already-detonated hazard
    state.groundHazards = [
      {
        id: 1,
        kind: 'hex_rune',
        x: 50,
        y: -20,
        radius: 36,
        windupSec: 1.5,
        remainingWindupSec: 0.75,
        damage: 18,
        detonated: false,
        detonateFlashSec: 0,
        detonateFlashDurationSec: 0.35,
        hitPlayer: false,
      },
      {
        id: 2,
        kind: 'hex_rune',
        x: 90,
        y: 10,
        radius: 36,
        windupSec: 1.5,
        remainingWindupSec: 0,
        damage: 18,
        detonated: true,
        detonateFlashSec: 0.2,
        detonateFlashDurationSec: 0.35,
        hitPlayer: false,
      },
    ];

    // Seed 35 nearby XP gems + 1 farther magnet + 1 chest
    state.gems = [];
    for (let i = 0; i < 35; i += 1) {
      state.gems.push({
        id: i + 1,
        prevX: state.player.x + 12 + i,
        prevY: state.player.y,
        x: state.player.x + 12 + i,
        y: state.player.y,
        value: 1,
        tier: 'shard',
        spriteKey: 'pickup.xp_shard',
        spawnTick: 0,
        magnetState: 'idle',
        magnetTimerSec: 0,
        pullSpeed: 0,
        hopDirX: 1,
        hopDirY: 0,
        bobOffset: 0,
      });
    }
    state.pickups = [
      {
        id: 1,
        kind: 'magnet',
        spriteKey: 'pickup.magnet',
        value: 1,
        prevX: state.player.x + 250,
        prevY: state.player.y,
        x: state.player.x + 250,
        y: state.player.y,
        bobOffset: 0,
      },
    ];
    state.chests = [
      {
        id: 1,
        spriteKey: 'chest.royal',
        profileId: 'standard_late',
        forcedCount: 3,
        prevX: state.player.x - 300,
        prevY: state.player.y,
        x: state.player.x - 300,
        y: state.player.y,
        bobOffset: 0,
      },
    ];

    state.shrines = [
      {
        id: 1,
        x: 120,
        y: 80,
        radius: 14,
        chargeRadius: 52,
        chargeProgress: 0.5,
        charging: true,
        ambushTriggered: false,
        spent: false,
      },
    ];

    const qa = buildQaFullState(state, 'playing', [{ selector: '#btn-hud-pause', label: 'PAUSE' }]);
    assert.equal(qa.screen, 'playing');
    assert.equal(qa.godMode, false);
    assert.equal(qa.level, state.player.level);
    assert.equal(qa.kills, 89);
    assert.equal(qa.gold, 345);
    assert.equal(qa.goldFeverActive, true);
    assert.equal(qa.player.revivalsLeft, 1);

    // Top-40 nearest living enemies sorted ascending by distance
    assert.equal(qa.enemies.length, 40);
    for (let i = 1; i < qa.enemies.length; i += 1) {
      const prevD = Math.hypot(qa.enemies[i - 1]!.x - qa.player.x, qa.enemies[i - 1]!.y - qa.player.y);
      const curD = Math.hypot(qa.enemies[i]!.x - qa.player.x, qa.enemies[i]!.y - qa.player.y);
      assert.ok(curD >= prevD, 'enemies must be sorted nearest-first');
    }

    // Only active undetonated hazard exposed
    assert.equal(qa.hazards.length, 1);
    assert.equal(qa.hazards[0]!.remainingSec, 0.75);

    // Top-30 pickups include prioritized magnet & chest even when 35 gems are closer
    assert.equal(qa.pickups.length, 30);
    assert.ok(qa.pickups.some((p) => p.kind === 'magnet'), 'magnet must be present in pickups');
    assert.ok(qa.pickups.some((p) => p.kind === 'chest'), 'chest must be present in pickups');

    assert.equal(qa.shrines.length, 1);
    assert.equal(qa.shrines[0]!.charged, false);
    assert.equal(qa.shrines[0]!.progress, 0.5);
    assert.deepEqual(qa.interactiveButtons, [{ selector: '#btn-hud-pause', label: 'PAUSE' }]);

    // Deeply frozen immutability check
    assert.equal(Object.isFrozen(qa), true);
    assert.equal(Object.isFrozen(qa.player), true);
    assert.equal(Object.isFrozen(qa.enemies), true);
    assert.equal(Object.isFrozen(qa.enemies[0]), true);
    assert.equal(Object.isFrozen(qa.hazards), true);
    assert.equal(Object.isFrozen(qa.pickups), true);
    assert.equal(Object.isFrozen(qa.shrines), true);
    assert.equal(Object.isFrozen(qa.interactiveButtons), true);
    assert.throws(() => {
      (qa.player as { hp: number }).hp = 99999;
    }, TypeError);
  });
});
