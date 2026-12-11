import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import {
  CORE_WEAPONS,
  DISPLAY_CONTRACT,
  EVOLVED_WEAPONS,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  JUICE_CURVES,
  PASSIVE_RELICS,
  UNIT_SCALE,
  WAVE_TIMELINE,
  hasSprite,
  isDisallowedGrassGreenHex,
  xpRequiredForNextLevel,
  type AtlasManifest,
  type InputSnapshot,
  type PassiveId,
  type WeaponId,
} from '../contracts/index.ts';
import {
  BIOME_ROSTER,
  BOSS_SPEED_PARITY_MUL,
  CAMERA_DEADBAND_PX,
  ENEMY_SPEED_PARITY_MUL,
  HERO_ROSTER,
  PLAYER_BASE_REGEN_PER_SEC,
  PLAYER_CONTACT_INVULN_SEC,
  ROAST_HEAL_AMOUNT,
  STAGE_VICTORY_TIME_SEC,
  applyPerkChoice,
  applyPlaytestCommand,
  computeOffscreenSpawnPoint,
  computeStateHash,
  createSeededRng,
  dismissChestReveal,
  enforceFloorGemClusterMerge,
  grantPassiveToPlayer,
  grantWeaponToPlayer,
  isWalkableTileCell,
  openChestReveal,
  rollPerkOffers,
  setSimViewport,
  startRun,
  stepCameraFollow,
  stepSim,
  triggerRosaryWipe,
  type BiomeId,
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

  it('maps each stage boss to its verified 48x48 atlas coordinates', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const manifest = JSON.parse(
      readFileSync(path.resolve(dir, '../../public/art/manifest.json'), 'utf8'),
    ) as AtlasManifest;

    assert.deepEqual(manifest.sprites['enemy.ashwood_necrolord']?.frame, { x: 366, y: 2, w: 48, h: 48 });
    assert.deepEqual(manifest.sprites['enemy.cathedral_warden']?.frame, { x: 316, y: 2, w: 48, h: 48 });
    assert.deepEqual(manifest.sprites['enemy.crimson_moon_matriarch']?.frame, { x: 266, y: 2, w: 48, h: 48 });
    for (const biome of BIOME_ROSTER) {
      assert.equal(hasSprite(manifest, biome.bossSpriteKey, 'boss'), true);
    }
  });

  it('activates all 8 core weapons including storm_strike, frost_nova chill, ward_aura, and cinder_trail walkable clipping', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const allWeapons = Object.keys(CORE_WEAPONS) as WeaponId[];
    assert.equal(allWeapons.length, 8);

    for (const wid of allWeapons) {
      const rng = createSeededRng(2026);
      const state = startRun('lantern_knight', rng);
      state.player.weapons = [];
      grantWeaponToPlayer(state, wid, 3);
      state.props = [{ id: 99, spriteKey: 'prop.rune_obelisk', x: 8, y: 8, radius: 12, breakable: false, emitsFire: false, hp: 999, maxHp: 999, hitFlashSec: 0, sizePx: 32 }];
      const target = state.enemies[0]!;
      target.x = 26;
      target.y = 0;
      target.prevX = 26;
      target.prevY = 0;
      target.hp = 120;
      target.maxHp = 120;
      target.speed = 0;
      state.enemies = [target];
      state.godMode = true;

      let sawProjectile = false;
      let affectedEnemy = false;
      for (let i = 0; i < 180; i += 1) {
        stepSim(state, makeInput({ facingX: 1, facingY: 0 }), dt, rng);
        if (state.projectiles.some((p) => p.weaponId === wid)) {
          sawProjectile = true;
        }
        if (wid === 'cinder_trail') {
          for (const p of state.projectiles) {
            if (p.kind === 'cinder_zone') {
              assert.equal(
                isWalkableTileCell(state.props, Math.floor(p.x / 16), Math.floor(p.y / 16)),
                true,
                'cinder_zone must snap strictly onto a walkable tile cell',
              );
              affectedEnemy = true;
            }
          }
        }
        if (target.hp < 120 || target.freezeSec > 0) {
          affectedEnemy = true;
        }
        if (sawProjectile && affectedEnemy) break;
      }
      assert.equal(sawProjectile, true, `expected ${wid} to emit projectile/zone`);
      assert.equal(affectedEnemy, true, `expected ${wid} to damage, freeze, or deploy walkable flames`);
    }

    // Non-breakable stone landmark occupies tile (0, 0) while open neighbor (3, 3) remains walkable
    const solidProps = [{ x: 8, y: 8, radius: 12, breakable: false }];
    assert.equal(isWalkableTileCell(solidProps, 0, 0), false);
    assert.equal(isWalkableTileCell(solidProps, 3, 3), true);
  });

  it('evolves all 8 Lv.8 weapons with their 8 paired passives through treasure chests and surfaces evolution traits', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const allWeapons = Object.keys(CORE_WEAPONS) as WeaponId[];
    const allPassives = Object.keys(PASSIVE_RELICS) as PassiveId[];
    assert.equal(allPassives.length, 8);
    assert.equal(Object.keys(EVOLVED_WEAPONS).length, 8);

    for (const wid of allWeapons) {
      const core = CORE_WEAPONS[wid];
      const rng = createSeededRng(7007);
      const state = startRun('lantern_knight', rng);
      state.player.weapons = [];
      state.player.passives = [];
      grantWeaponToPlayer(state, wid, 8);
      grantPassiveToPlayer(state, core.pairedPassiveId, 1);

      const reveal = openChestReveal(state, 'standard_late', 3, rng);
      assert.equal(reveal.hasEvolution, true, `expected chest to trigger evolution for ${wid}`);
      const lastReward = reveal.rewards[reveal.rewards.length - 1];
      assert.equal(lastReward?.isEvolution, true, `expected ${wid} evolution to land in final climactic slot`);
      assert.equal(lastReward?.iconKey, `icon.evo.${core.evolutionId}`);
      assert.equal(state.player.weapons[0]?.evolvedId, core.evolutionId);
      dismissChestReveal(state, rng);
    }

    // Verify Absolute Zero shatter damage + Tempest Spire delayed aftershock
    const rngAz = createSeededRng(88);
    const stAz = startRun('lantern_knight', rngAz);
    stAz.player.weapons = [];
    grantWeaponToPlayer(stAz, 'frost_nova', 8);
    grantPassiveToPlayer(stAz, 'prism_lens', 1);
    openChestReveal(stAz, 'standard_late', 1, rngAz);
    dismissChestReveal(stAz, rngAz);
    const enemy = stAz.enemies[0]!;
    enemy.x = 24;
    enemy.y = 0;
    enemy.hp = 200;
    enemy.maxHp = 200;
    enemy.speed = 0;
    stAz.enemies = [enemy];
    stAz.godMode = true;
    for (let i = 0; i < 40; i += 1) {
      stepSim(stAz, makeInput(), dt, rngAz);
    }
    assert.ok(enemy.freezeSec > 0 && enemy.hp <= 100, 'Absolute Zero should freeze and shatter half enemy HP');

    // Verify Tempest Spire triggers its delayed double-strike aftershock
    const rngTs = createSeededRng(99);
    const stTs = startRun('lantern_knight', rngTs);
    stTs.player.weapons = [];
    grantWeaponToPlayer(stTs, 'storm_strike', 8);
    grantPassiveToPlayer(stTs, 'echo_prism', 1);
    openChestReveal(stTs, 'standard_late', 1, rngTs);
    dismissChestReveal(stTs, rngTs);
    const seenStrikeIds = new Set<number>();
    stTs.godMode = true;
    for (let i = 0; i < 60; i += 1) {
      stepSim(stTs, makeInput(), dt, rngTs);
      for (const proj of stTs.projectiles) {
        if (proj.kind === 'storm_bolt') {
          seenStrikeIds.add(proj.id);
        }
      }
    }
    assert.ok(seenStrikeIds.size >= 8, `expected Tempest Spire double-strikes, saw ${seenStrikeIds.size}`);

    // Verify synergy badge appears on Level-Up card for relic paired with owned Lv.8 weapon
    const rngSyn = createSeededRng(101);
    const stSyn = startRun('lantern_knight', rngSyn);
    stSyn.player.weapons = [];
    for (const wid of allWeapons.slice(0, 6)) {
      grantWeaponToPlayer(stSyn, wid, 8);
    }
    for (const pid of allPassives) {
      if (pid !== 'vital_vessel' && stSyn.player.passives.length < 5) {
        grantPassiveToPlayer(stSyn, pid, PASSIVE_RELICS[pid].maxLevel);
      }
    }
    grantPassiveToPlayer(stSyn, 'vital_vessel', 1);
    const offers = rollPerkOffers(stSyn, rngSyn);
    const vesselOffer = offers.find((o) => o.targetId === 'vital_vessel');
    assert.ok(vesselOffer?.synergyTag?.includes('CRIMSON LASH'), 'paired relic offer must advertise synergy badge');
  });

  it('supports all 3 anti-green biomes, stage bosses, and wave-2 playtest drawer commands', () => {
    assert.equal(BIOME_ROSTER.length, 3);
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const manifest = JSON.parse(
      readFileSync(path.resolve(dir, '../../public/art/manifest.json'), 'utf8'),
    ) as AtlasManifest;

    for (const biome of BIOME_ROSTER) {
      for (const hex of [biome.bgDeep, biome.tileFallbackPrimary, biome.tileFallbackSecondary, biome.accentHex, ...biome.swatches]) {
        assert.equal(isDisallowedGrassGreenHex(hex), false, `${biome.id} color ${hex} tripped anti-green rule`);
      }
      const rng = createSeededRng(303);
      const state = startRun('lantern_knight', rng, biome.id);
      assert.equal(state.biomeId, biome.id);
      assert.ok(state.props.length >= 16);
      for (const prop of state.props) {
        assert.equal(hasSprite(manifest, prop.spriteKey, 'prop'), true, `missing prop sprite ${prop.spriteKey}`);
      }
      applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
      const boss = state.enemies.find((e) => e.category === 'boss');
      assert.equal(boss?.name, biome.bossName);
      assert.equal(boss?.spriteKey, biome.bossSpriteKey);
    }

    const rng = createSeededRng(404);
    const state = startRun('dusk_gunslinger', rng);
    applyPlaytestCommand(state, { type: 'switch_biome', biomeId: 'ember_sanctum' }, rng);
    assert.equal(state.biomeId, 'ember_sanctum');
    applyPlaytestCommand(state, { type: 'switch_biome', biomeId: 'dusk_iron_moor' }, rng);
    assert.equal(state.biomeId, 'dusk_iron_moor');
    applyPlaytestCommand(state, { type: 'max_weapon_and_relic' }, rng);
    assert.equal(state.player.weapons[0]?.level, 8);
    assert.ok(state.player.passives.some((p) => p.passiveId === 'chrono_tome'));
    applyPlaytestCommand(state, { type: 'spawn_evolution_chest', count: 5 }, rng);
    assert.equal(state.chests.length, 1);
    assert.equal(state.chests[0]?.spriteKey, 'chest.arcane');
  });

  it('aligns stage victory with frozen UNIT_SCALE.stageTimeLimitSec so live minutes 11-15 remain reachable', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    assert.equal(UNIT_SCALE.stageTimeLimitSec, 1800);
    assert.equal(STAGE_VICTORY_TIME_SEC, 1800);

    // Minutes 11 through 15 stay in active playing mode and fire their oracle milestones
    for (const minute of [11, 12, 13, 14, 15]) {
      const mRng = createSeededRng(1200 + minute);
      const mState = startRun('lantern_knight', mRng);
      mState.godMode = true;
      mState.enemies = [];
      mState.player.weapons = [];
      mState.elapsedSec = minute * 60 - dt * 0.5;
      mState.wave.lastMinuteTriggered = minute - 1;
      stepSim(mState, makeInput(), dt, mRng);
      assert.equal(mState.mode, 'playing', `minute ${minute} must remain playable`);
      assert.equal(mState.wave.lastMinuteTriggered, minute);
      const spec = WAVE_TIMELINE[minute]!;
      const delayedCount = spec.swarmEvents.filter((ev) => ev.delayMs > 0).length;
      assert.equal(mState.wave.scheduledEvents.length, delayedCount, `minute ${minute} scheduled swarm count`);
      if (minute === 15) {
        assert.ok(mState.enemies.some((e) => e.bossRole === 'stage_boss'), 'minute 15 stage boss must spawn');
      }
    }

    const rng = createSeededRng(1212);
    const state = startRun('lantern_knight', rng);
    state.godMode = true;
    state.elapsedSec = STAGE_VICTORY_TIME_SEC - dt * 0.5;
    state.wave.lastMinuteTriggered = Math.floor(state.elapsedSec / 60);

    stepSim(state, makeInput(), dt, rng);
    assert.equal(state.mode, 'victory');
    assert.ok(state.elapsedSec >= STAGE_VICTORY_TIME_SEC);

    const warpRng = createSeededRng(1313);
    const warpState = startRun('lantern_knight', warpRng);
    applyPlaytestCommand(warpState, { type: 'warp_minute', deltaMinutes: 35 }, warpRng);
    assert.equal(warpState.elapsedSec, STAGE_VICTORY_TIME_SEC);
  });

  it('executes oracle swarm event delays, repeats, concurrent tracks, and ring encirclement duration TTLs', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;

    // Minute 2: swarm_rush { delayMs: 5000, repeat: 2, chancePct: 100 } -> 3 bursts at +5s, +10s, +15s
    const rushRng = createSeededRng(5202);
    const rushState = startRun('lantern_knight', rushRng);
    rushState.godMode = true;
    rushState.enemies = [];
    rushState.player.weapons = [];
    rushState.elapsedSec = 120;
    rushState.wave.lastMinuteTriggered = 1;
    rushState.wave.spawnTimerSec = 999;

    const triggerOffsets: number[] = [];
    for (let tick = 0; tick <= 960; tick += 1) {
      rushState.wave.spawnTimerSec = 999;
      const beforeCount = rushState.enemies.length;
      stepSim(rushState, makeInput(), dt, rushRng);
      if (rushState.enemies.length > beforeCount) {
        triggerOffsets.push(tick);
      }
    }
    assert.deepEqual(triggerOffsets, [300, 600, 900], `expected minute-2 rush ticks at +5/10/15s, got ${triggerOffsets}`);
    assert.equal(rushState.wave.scheduledEvents.length, 0);

    // Minute 5: ring_encirclement { delayMs: 0, durationMs: 30000, repeat: 0, chancePct: 0 }
    const ringRng = createSeededRng(5205);
    const ringState = startRun('lantern_knight', ringRng);
    ringState.godMode = true;
    ringState.enemies = [];
    ringState.player.weapons = [];
    ringState.elapsedSec = 300;
    ringState.wave.lastMinuteTriggered = 4;
    ringState.wave.spawnTimerSec = 999;
    stepSim(ringState, makeInput(), dt, ringRng);

    const ringIds = new Set(ringState.enemies.filter((e) => e.bossRole === null).map((e) => e.id));
    assert.equal(ringIds.size, 16, 'expected 16 offscreen encirclement enemies at minute 5');
    for (let tick = 1; tick < 1799; tick += 1) {
      ringState.wave.spawnTimerSec = 999;
      stepSim(ringState, makeInput(), dt, ringRng);
    }
    assert.equal(
      ringState.enemies.filter((e) => ringIds.has(e.id)).length,
      16,
      'ring enemies must remain active until full 30000 ms duration elapses',
    );
    ringState.wave.spawnTimerSec = 999;
    stepSim(ringState, makeInput(), dt, ringRng);
    assert.equal(
      ringState.enemies.filter((e) => ringIds.has(e.id)).length,
      0,
      'ring enemies must despawn cleanly after 30000 ms duration',
    );
    assert.equal(ringState.kills, 0, 'despawning ring enemies must not award kill credit');
    assert.equal(ringState.gems.length, 0, 'despawning ring enemies must not drop XP gems');
    assert.ok(ringState.enemies.some((e) => e.bossRole === 'heavy_warden'), 'minute-5 warden boss must persist');

    // Minute 13: dual concurrent swarm_rush schedules preserved without clobbering timers
    const dualRng = createSeededRng(5213);
    const dualState = startRun('lantern_knight', dualRng);
    dualState.godMode = true;
    dualState.enemies = [];
    dualState.player.weapons = [];
    dualState.elapsedSec = 780;
    dualState.wave.lastMinuteTriggered = 12;
    stepSim(dualState, makeInput(), dt, dualRng);
    assert.deepEqual(
      dualState.wave.scheduledEvents.map((ev) => ({ delaySec: ev.delaySec, triggers: ev.triggersRemaining })),
      [
        { delaySec: 1.2, triggers: 21 },
        { delaySec: 2.3, triggers: 21 },
      ],
    );
  });

  it('keeps weapon cooldown ticks independent of volley repeats and starts orbit_blades cooldown on launch', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;

    const recordSpawnTicks = (weaponId: WeaponId, level: number, evolvedPassive: PassiveId | null, totalTicks: number) => {
      const rng = createSeededRng(6100 + level);
      const state = startRun('lantern_knight', rng);
      state.godMode = true;
      state.enemies = [];
      state.player.weapons = [];
      state.player.passives = [];
      grantWeaponToPlayer(state, weaponId, level);
      if (evolvedPassive) {
        grantPassiveToPlayer(state, evolvedPassive, 1);
        openChestReveal(state, 'standard_late', 1, rng);
        dismissChestReveal(state, rng);
        state.hitStop.remainingSec = 0;
        state.player.weapons[0]!.cooldownSec = 0.05;
      } else {
        state.player.weapons[0]!.cooldownSec = 0.05;
      }
      const seen = new Set<number>();
      const spawnTicks: number[] = [];
      for (let tick = 1; tick <= totalTicks; tick += 1) {
        state.wave.spawnTimerSec = 999;
        stepSim(state, makeInput(), dt, rng);
        for (const proj of state.projectiles) {
          if (proj.weaponId === weaponId && !seen.has(proj.id)) {
            seen.add(proj.id);
            spawnTicks.push(tick);
          }
        }
      }
      return spawnTicks;
    };

    // homing_bolt Lv8: cooldownMs=1000 (60 ticks), amount=4, repeatIntervalMs=100 (6 ticks)
    const boltTicks = recordSpawnTicks('homing_bolt', 8, null, 200);
    assert.deepEqual(boltTicks.slice(0, 12), [3, 9, 15, 21, 63, 69, 75, 81, 123, 129, 135, 141]);

    // cinder_trail Lv8: cooldownMs=4500 (270 ticks), amount=4, repeatIntervalMs=300 (18 ticks)
    const cinderTicks = recordSpawnTicks('cinder_trail', 8, null, 340);
    assert.deepEqual(cinderTicks.slice(0, 8), [3, 21, 39, 57, 273, 291, 309, 327]);

    // tempest_spire Lv1: cooldownMs=4500 (270 ticks), amount=6 (+1 Echo Prism = 7), repeatIntervalMs=0 (simultaneous)
    const spireTicks = recordSpawnTicks('storm_strike', 8, 'echo_prism', 280);
    assert.deepEqual(spireTicks.slice(0, 7), [3, 3, 3, 3, 3, 3, 3]);
    assert.deepEqual(spireTicks.slice(14, 21), [273, 273, 273, 273, 273, 273, 273]);

    // starfall_barrage Lv1: cooldownMs=500 * 0.92 (1 Chrono Tome) = 460 ms (27.6 ticks), amount=4, repeatIntervalMs=100 (6 ticks)
    const starTicks = recordSpawnTicks('homing_bolt', 8, 'chrono_tome', 180);
    const volleyStarts = [starTicks[0]!, starTicks[4]!, starTicks[8]!, starTicks[12]!, starTicks[16]!];
    const avgVolleyMs = ((volleyStarts[4]! - volleyStarts[0]!) / 4) * dt * 1000;
    assert.ok(Math.abs(avgVolleyMs - 460) <= 5, `expected starfall_barrage volley avg ~460 ms, got ${avgVolleyMs.toFixed(2)} ms`);

    // orbit_blades Lv1 (3000 ms cd / 3000 ms dur) & Lv8 (3000 ms cd / 4000 ms dur): re-launches every 180 ticks
    const orbitLv1 = recordSpawnTicks('orbit_blades', 1, null, 380);
    assert.deepEqual(orbitLv1, [3, 183, 363]);
    const orbitLv8 = recordSpawnTicks('orbit_blades', 8, null, 380);
    assert.deepEqual(orbitLv8, [3, 3, 3, 3, 183, 183, 183, 183, 363, 363, 363, 363]);
  });

  it('spawns periodic enemies, rushes, rings, and recycled stragglers outside landscape and portrait viewports', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const viewports = [
      { width: 640, height: 360 },
      { width: 800, height: 360 },
      { width: 320, height: 692 },
      { width: 320, height: 820 },
    ] as const;

    const assertStrictlyOffscreen = (
      x: number,
      y: number,
      px: number,
      py: number,
      width: number,
      height: number,
      label: string,
    ) => {
      const halfW = width * 0.5;
      const halfH = height * 0.5;
      const offX = Math.abs(x - px) >= halfW + 16;
      const offTop = y - py <= -(halfH + 16);
      const offBottom = y - py >= halfH + 32;
      assert.ok(
        offX || offTop || offBottom,
        `${label} spawned inside ${width}x${height} viewport at offset (${(x - px).toFixed(1)}, ${(y - py).toFixed(1)})`,
      );
    };

    for (const vp of viewports) {
      const rng = createSeededRng(4400 + vp.width + vp.height);
      const state = startRun('lantern_knight', rng);
      setSimViewport(state, vp.width, vp.height);
      state.godMode = true;
      state.enemies = [];
      state.player.weapons = [];
      state.wave.rushRemaining = 12;
      state.wave.rushTimerSec = 0;

      // Dense angular sweep on helper
      for (let i = 0; i < 64; i += 1) {
        const ang = (Math.PI * 2 * i) / 64;
        const pos = computeOffscreenSpawnPoint(state, ang, 0);
        assertStrictlyOffscreen(pos.x, pos.y, state.player.x, state.player.y, vp.width, vp.height, 'perimeter helper');
      }

      // Live stepSpawning for ordinary waves + swarm rush
      const seen = new Set<number>();
      for (let t = 0; t < 240; t += 1) {
        stepSim(state, makeInput(), dt, rng);
        for (const enemy of state.enemies) {
          if (!seen.has(enemy.id)) {
            seen.add(enemy.id);
            assertStrictlyOffscreen(
              enemy.prevX,
              enemy.prevY,
              state.player.x,
              state.player.y,
              vp.width,
              vp.height,
              'stepSpawning enemy',
            );
          }
        }
      }
      assert.ok(seen.size >= 16, `expected >=16 spawned enemies for ${vp.width}x${vp.height}, got ${seen.size}`);

      // Minute 5 ring encirclement and milestone boss also enter strictly from offscreen
      state.enemies = [];
      state.elapsedSec = 300 - dt * 0.5;
      state.wave.lastMinuteTriggered = 4;
      stepSim(state, makeInput(), dt, rng);
      assert.ok(state.enemies.length >= 16, `expected minute-5 encirclement + boss for ${vp.width}x${vp.height}`);
      for (const enemy of state.enemies) {
        assertStrictlyOffscreen(
          enemy.prevX,
          enemy.prevY,
          state.player.x,
          state.player.y,
          vp.width,
          vp.height,
          `minute-5 ${enemy.category}`,
        );
      }

      // Straggler recycle wraps strictly offscreen without teleporting into view
      const straggler = state.enemies.find((e) => e.category !== 'boss')!;
      straggler.x = state.player.x + vp.width + vp.height + 500;
      straggler.y = state.player.y;
      straggler.prevX = straggler.x;
      straggler.prevY = straggler.y;
      stepSim(state, makeInput(), dt, rng);
      assertStrictlyOffscreen(
        straggler.x,
        straggler.y,
        state.player.x,
        state.player.y,
        vp.width,
        vp.height,
        'recycled straggler',
      );
    }
  });

  it('halts full-speed heroes in 2-3 fixed sim ticks with zero exponential drift and tight camera micro-deadband', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    for (const hero of HERO_ROSTER) {
      const rng = createSeededRng(20261);
      const state = startRun(hero.id, rng);
      state.enemies = [];
      for (let i = 0; i < 12; i += 1) {
        stepSim(state, makeInput({ moveX: 1, facingX: 1, source: 'keyboard' }), dt, rng);
      }
      assert.ok(state.player.vx > 55, `expected ${hero.id} at top speed`);
      assert.ok(state.camera.x > state.camera.prevX, 'camera should track moving hero with distinct prevX/x');
      assert.ok(state.player.x - state.camera.x < 4.5, 'camera follow lag must remain crisp and tight');

      // Release input: still decelerating on tick 1, fully halted at exact 0 by tick 3
      stepSim(state, makeInput(), dt, rng);
      assert.ok(state.player.vx > 0, `${hero.id} should smoothly ramp down across 2-3 ticks`);
      stepSim(state, makeInput(), dt, rng);
      stepSim(state, makeInput(), dt, rng);
      assert.equal(state.player.vx, 0, `${hero.id} failed to halt within 3 sim ticks`);
      assert.equal(state.player.vy, 0, `${hero.id} residual vy drift after 3 sim ticks`);
    }

    // Camera micro-deadband absorbs tiny jitter without moving
    const cam = { prevX: 10, prevY: 10, x: 10, y: 10 };
    stepCameraFollow(cam, 10 + CAMERA_DEADBAND_PX * 0.8, 10, dt);
    assert.equal(cam.x, 10);
    assert.equal(cam.prevX, 10);
    stepCameraFollow(cam, 10 + CAMERA_DEADBAND_PX + 2, 10, dt);
    assert.ok(cam.x > cam.prevX, 'camera must move once player exits micro-deadband');
  });

  it('snapshots interpolation transforms for particles, damage numbers, hit-recoil, and hit-white flash', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const rng = createSeededRng(31415);
    const state = startRun('lantern_knight', rng);
    state.godMode = true;
    state.player.weapons = [];
    grantWeaponToPlayer(state, 'frost_nova', 8);
    grantPassiveToPlayer(state, 'prism_lens', 1);
    openChestReveal(state, 'standard_late', 1, rng);
    dismissChestReveal(state, rng);

    const enemy = state.enemies[0]!;
    enemy.x = 24;
    enemy.y = 0;
    enemy.prevX = 24;
    enemy.prevY = 0;
    enemy.hp = 200;
    enemy.maxHp = 200;
    enemy.speed = 0;
    state.enemies = [enemy];

    let sawWhiteTick = false;
    let clearedWhiteTick = false;
    for (let i = 0; i < 30; i += 1) {
      stepSim(state, makeInput(), dt, rng);
      if (enemy.hitWhiteTicks === 1) {
        sawWhiteTick = true;
        assert.ok(Math.hypot(enemy.recoilX, enemy.recoilY) > 0, 'expected hit-recoil impulse on strike');
      } else if (sawWhiteTick && enemy.hitWhiteTicks === 0) {
        clearedWhiteTick = true;
        break;
      }
    }
    assert.equal(sawWhiteTick, true, 'expected 1 full rendered tick of pure solid-white hit flash');
    assert.equal(clearedWhiteTick, true, 'expected hitWhiteTicks to clear on the following tick');

    // Absolute Zero emits both damage numeral and FROST status label strictly stacked above it
    const frostLabel = state.damageNumbers.find((d) => d.isStatus && d.text === 'FROST');
    const dmgNum = state.damageNumbers.find((d) => !d.isStatus && d.entityId === enemy.id);
    assert.ok(frostLabel && dmgNum, 'expected simultaneous FROST label and shatter damage numeral');
    assert.ok(frostLabel.y < dmgNum.y, 'FROST status label must spawn strictly above simultaneous damage numeral');
    assert.ok(frostLabel.prevY !== frostLabel.y || dmgNum.prevY !== dmgNum.y, 'damage numbers must snapshot prevY');

    // Hit-stop freezes movable entity prev/current deltas cleanly
    state.hitStop.remainingSec = dt * 2;
    stepSim(state, makeInput({ moveX: 1, source: 'keyboard' }), dt, rng);
    assert.equal(state.player.prevX, state.player.x);
    assert.equal(state.camera.prevX, state.camera.x);
    assert.equal(enemy.prevX, enemy.x);
    assert.equal(enemy.prevRecoilX, enemy.recoilX);
  });

  it('orders multi-item chest rewards chronologically with evolutions in the final slot(s) and never rolls base upgrades once evolved', () => {
    const rng = createSeededRng(8080);
    const state = startRun('lantern_knight', rng);
    state.player.weapons = [];
    state.player.passives = [];
    grantWeaponToPlayer(state, 'arc_whip', 6);
    grantPassiveToPlayer(state, 'vital_vessel', 1);

    const reveal = openChestReveal(state, 'standard_late', 3, rng);
    assert.equal(reveal.rewards.length, 3);
    assert.equal(reveal.rewards[0]?.badge, 'LV 7');
    assert.equal(reveal.rewards[0]?.iconKey, 'icon.weapon.arc_whip');
    assert.equal(reveal.rewards[1]?.badge, 'LV 8');
    assert.equal(reveal.rewards[1]?.iconKey, 'icon.weapon.arc_whip');
    assert.equal(reveal.rewards[2]?.isEvolution, true);
    assert.equal(reveal.rewards[2]?.badge, 'EVOLUTION!');
    assert.equal(reveal.rewards[2]?.iconKey, 'icon.evo.crimson_lash');
    dismissChestReveal(state, rng);

    // Subsequent chests & level-up offers must NEVER roll a base arc_whip upgrade once evolved
    const followUp = openChestReveal(state, 'standard_late', 5, rng);
    for (const reward of followUp.rewards) {
      assert.notEqual(reward.iconKey, 'icon.weapon.arc_whip', 'already-evolved weapon must never roll base upgrade');
    }
    dismissChestReveal(state, rng);
    const offers = rollPerkOffers(state, rng);
    for (const offer of offers) {
      assert.equal(offer.kind === 'weapon' && offer.targetId === 'arc_whip', false);
    }

    // Two eligible evolutions in a 5-item chest both land strictly in the final 2 slots (#4 and #5)
    const rng2 = createSeededRng(8081);
    const st2 = startRun('lantern_knight', rng2);
    st2.player.weapons = [];
    st2.player.passives = [];
    grantWeaponToPlayer(st2, 'arc_whip', 8);
    grantWeaponToPlayer(st2, 'homing_bolt', 8);
    grantPassiveToPlayer(st2, 'vital_vessel', 1);
    grantPassiveToPlayer(st2, 'chrono_tome', 1);
    const reveal5 = openChestReveal(st2, 'standard_late', 5, rng2);
    assert.deepEqual(
      reveal5.rewards.map((r) => r.isEvolution),
      [false, false, false, true, true],
    );

    // Non-forced pre-evolution profile respects CHEST_JACKPOT_PROFILES.early_boss.canEvolve === false
    const rng3 = createSeededRng(8082);
    const st3 = startRun('lantern_knight', rng3);
    st3.player.weapons = [];
    st3.player.passives = [];
    grantWeaponToPlayer(st3, 'arc_whip', 8);
    grantPassiveToPlayer(st3, 'vital_vessel', 1);
    const preEvo = openChestReveal(st3, 'early_boss', null, rng3);
    assert.equal(preEvo.hasEvolution, false);
  });

  it('matches balanceOracle parity for biome scaling, weapon crit/tick/pool limits, XP curve, and Crimson Lash on-hit lifesteal', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    // Early Lv.1-10 XP curve exact match
    assert.deepEqual(
      Array.from({ length: 10 }, (_, idx) => xpRequiredForNextLevel(idx + 1)),
      [5, 15, 25, 35, 45, 55, 65, 75, 85, 95],
    );

    // Monotonic biome stage scaling anchored at Ashwood 1.0x
    const [ash, ember, moor] = BIOME_ROSTER;
    assert.ok(ash && ember && moor);
    assert.equal(ash.stageHpMul, 1.0);
    assert.ok(ember.stageHpMul > ash.stageHpMul && moor.stageHpMul > ember.stageHpMul);
    assert.ok(ember.stageSpdMul > ash.stageSpdMul && moor.stageSpdMul > ember.stageSpdMul);
    assert.ok(ember.stageKbResBonus > ash.stageKbResBonus && moor.stageKbResBonus > ember.stageKbResBonus);
    assert.ok(ENEMY_SPEED_PARITY_MUL >= 0.85 && BOSS_SPEED_PARITY_MUL >= 0.85);

    // Weapon critChance/critMultiplier & cinder_trail hitboxDelayMs match balanceOracle
    const rng = createSeededRng(9090);
    const state = startRun('lantern_knight', rng);
    state.godMode = true;
    state.enemies = [];
    state.player.weapons = [];
    grantWeaponToPlayer(state, 'homing_bolt', 1);
    grantWeaponToPlayer(state, 'cinder_trail', 1);
    for (let i = 0; i < 6; i += 1) {
      stepSim(state, makeInput(), dt, rng);
    }
    const bolt = state.projectiles.find((p) => p.kind === 'homing_bolt');
    const cinder = state.projectiles.find((p) => p.kind === 'cinder_zone');
    assert.equal(bolt?.critChance, CORE_WEAPONS.homing_bolt.critChance);
    assert.equal(bolt?.critMultiplier, CORE_WEAPONS.homing_bolt.critMultiplier);
    assert.equal(cinder?.critChance, CORE_WEAPONS.cinder_trail.critChance);
    assert.equal(cinder?.tickIntervalSec, CORE_WEAPONS.cinder_trail.levels[0]!.hitboxDelayMs / 1000);

    // Crimson Lash does not heal when swinging in empty air; heals only on striking an enemy
    const rngLife = createSeededRng(9091);
    const stLife = startRun('lantern_knight', rngLife);
    stLife.player.weapons = [];
    stLife.enemies = [];
    grantWeaponToPlayer(stLife, 'arc_whip', 8);
    grantPassiveToPlayer(stLife, 'vital_vessel', 1);
    openChestReveal(stLife, 'standard_late', 1, rngLife);
    dismissChestReveal(stLife, rngLife);
    stLife.player.hp = 60;
    for (let i = 0; i < 15; i += 1) {
      stepSim(stLife, makeInput(), dt, rngLife);
    }
    assert.equal(stLife.player.hp, 60, 'Crimson Lash must not lifesteal without hitting a target');

    // Viewport-adaptive gem merge avoids treating visible portrait gems (y=240) as offscreen
    const rngGem = createSeededRng(9092);
    const stGem = startRun('lantern_knight', rngGem);
    setSimViewport(stGem, 320, 692);
    stGem.gems = [];
    stGem.gems.push({
      id: 1,
      prevX: 0,
      prevY: 240,
      x: 0,
      y: 240,
      value: 5,
      tier: 'diamond',
      spriteKey: 'pickup.xp_amber',
      spawnTick: 0,
      magnetState: 'idle',
      magnetTimerSec: 0,
      pullSpeed: JUICE_CURVES.magnet.initialPullSpeedPxPerSec,
      hopDirX: 0,
      hopDirY: 0,
      bobOffset: 0,
    });
    for (let i = 0; i < 210; i += 1) {
      stGem.gems.push({
        id: 2 + i,
        prevX: 0,
        prevY: 460 + i,
        x: 0,
        y: 460 + i,
        value: 1,
        tier: 'shard',
        spriteKey: 'pickup.xp_cyan',
        spawnTick: 1 + i,
        magnetState: 'idle',
        magnetTimerSec: 0,
        pullSpeed: JUICE_CURVES.magnet.initialPullSpeedPxPerSec,
        hopDirX: 0,
        hopDirY: 0,
        bobOffset: 0,
      });
    }
    assert.equal(enforceFloorGemClusterMerge(stGem), true);
    assert.ok(stGem.gems.some((g) => g.id === 1), 'onscreen portrait gem must not be merged ahead of offscreen gems');
  });

  it('spawns the initial starting ring as swarmers strictly outside landscape and portrait viewports', () => {
    const viewports = [
      { width: 640, height: 360 },
      { width: 800, height: 360 },
      { width: 320, height: 692 },
      { width: 320, height: 820 },
    ] as const;

    const assertOffscreen = (
      x: number,
      y: number,
      px: number,
      py: number,
      width: number,
      height: number,
      label: string,
    ) => {
      const offX = Math.abs(x - px) >= width * 0.5 + 32;
      const offTop = y - py <= -(height * 0.5 + 32);
      const offBottom = y - py >= height * 0.5 + 48;
      assert.ok(
        offX || offTop || offBottom,
        `${label} inside ${width}x${height} viewport at (${(x - px).toFixed(1)}, ${(y - py).toFixed(1)})`,
      );
    };

    for (const vp of viewports) {
      const direct = startRun('lantern_knight', createSeededRng(1001 + vp.width), 'ashwood_courtyard', vp.width, vp.height);
      assert.equal(direct.enemies.length, UNIT_SCALE.startingSpawns);
      for (const e of direct.enemies) {
        assert.equal(e.category, 'swarmer', 'Minute 0 opening ring should contain swarmers only');
        assertOffscreen(e.x, e.y, direct.player.x, direct.player.y, vp.width, vp.height, 'direct startRun');
      }

      const resized = startRun('lantern_knight', createSeededRng(2002 + vp.height), 'ashwood_courtyard');
      setSimViewport(resized, vp.width, vp.height);
      for (const e of resized.enemies) {
        assertOffscreen(e.x, e.y, resized.player.x, resized.player.y, vp.width, vp.height, 'tick-0 resized startRun');
      }
    }
  });

  it('enforces 350ms global contact i-frames, radial non-boss pushback, Minute 0-1 chip damage, and natural regen', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const rng = createSeededRng(5150);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    assert.equal(state.godMode, false);
    assert.equal(PLAYER_CONTACT_INVULN_SEC, 0.35);
    assert.equal(PLAYER_BASE_REGEN_PER_SEC, 0.25);

    const template = state.enemies[0]!;
    assert.ok(template.contactDamage >= 3 && template.contactDamage <= 5, `Min 0 dmg=${template.contactDamage}`);

    // Minute 1 spawned enemy contact damage also stays in the 3-5 chip range
    const m1Rng = createSeededRng(5151);
    const m1 = startRun('lantern_knight', m1Rng, 'ashwood_courtyard');
    m1.godMode = true;
    m1.enemies = [];
    m1.player.weapons = [];
    m1.elapsedSec = 65;
    m1.wave.lastMinuteTriggered = 1;
    m1.wave.spawnTimerSec = 0;
    stepSim(m1, makeInput(), dt, m1Rng);
    assert.ok(m1.enemies.length > 0);
    for (const e of m1.enemies) {
      assert.ok(e.contactDamage >= 3 && e.contactDamage <= 5, `Min 1 dmg=${e.contactDamage}`);
    }

    // Five overlapping swarmers deal only a single hit and are pushed radially outward
    state.player.weapons = [];
    const startHp = state.player.hp;
    const overlap = Array.from({ length: 5 }, (_, idx) => ({
      ...template,
      id: 900 + idx,
      prevX: idx === 0 ? 0 : Math.cos(idx) * 2,
      prevY: idx === 0 ? 0 : Math.sin(idx) * 2,
      x: idx === 0 ? 0 : Math.cos(idx) * 2,
      y: idx === 0 ? 0 : Math.sin(idx) * 2,
      kbVx: 0,
      kbVy: 0,
      speed: 0,
    }));
    state.enemies = overlap;
    stepSim(state, makeInput(), dt, rng);
    assert.equal(state.player.hp, startHp - template.contactDamage);
    assert.equal(state.player.invulnSec, PLAYER_CONTACT_INVULN_SEC);
    for (const e of overlap) {
      assert.ok(Math.hypot(e.kbVx, e.kbVy) > 20, `expected outward radial pushback for enemy ${e.id}`);
    }

    // Remaining ~300 ms inside the i-frame window absorbs sustained contact without stacking damage
    const afterFirstHitHp = state.player.hp;
    for (let tick = 0; tick < 18; tick += 1) {
      overlap[0]!.x = state.player.x;
      overlap[0]!.y = state.player.y;
      stepSim(state, makeInput(), dt, rng);
    }
    assert.equal(state.player.hp, afterFirstHitHp);

    // Boss contact still respects immunity from radial pushback
    applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
    const boss = state.enemies.find((e) => e.category === 'boss')!;
    boss.x = state.player.x;
    boss.y = state.player.y;
    boss.speed = 0;
    boss.kbVx = 0;
    boss.kbVy = 0;
    state.enemies = [boss];
    state.player.invulnSec = 0;
    stepSim(state, makeInput(), dt, rng);
    assert.equal(boss.kbVx, 0);
    assert.equal(boss.kbVy, 0);

    // Natural 0.25 HP/s base recovery restores +1 HP over ~4 seconds
    state.enemies = [];
    state.player.hp = 80;
    state.player.regenAccum = 0;
    for (let tick = 0; tick < 245; tick += 1) {
      stepSim(state, makeInput(), dt, rng);
    }
    assert.equal(state.player.hp, 81);
  });

  it('wires packed pickup.rosary rare drop, Roast Meat healing drops, non-boss screen wipe, and per-weapon run stats', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const manifest = JSON.parse(
      readFileSync(path.resolve(dir, '../../public/art/manifest.json'), 'utf8'),
    ) as AtlasManifest;
    assert.equal(hasSprite(manifest, 'pickup.rosary', 'pickup'), true);

    // Seeded breakable prop drops emit both generous Roast Meat (+35 HP) and rare Rosary pickups
    let sawRoast = false;
    let sawRosary = false;
    for (let seed = 1; seed <= 200 && (!sawRoast || !sawRosary); seed += 1) {
      const pRng = createSeededRng(seed);
      const pState = startRun('lantern_knight', pRng);
      pState.godMode = true;
      pState.enemies = [];
      pState.player.hp = Math.round(pState.player.maxHp * 0.6);
      pState.props = [
        { id: 1, spriteKey: 'prop.crates', x: 28, y: 0, radius: 8, breakable: true, emitsFire: false, hp: 1, maxHp: 1, hitFlashSec: 0, sizePx: 16 },
      ];
      for (let tick = 0; tick < 30 && pState.props.length > 0; tick += 1) {
        stepSim(pState, makeInput({ facingX: 1, facingY: 0 }), dt, pRng);
      }
      for (const item of pState.pickups) {
        if (item.kind === 'roast' && item.value === ROAST_HEAL_AMOUNT) sawRoast = true;
        if (item.kind === 'rosary' && item.spriteKey === 'pickup.rosary') sawRosary = true;
      }
    }
    assert.equal(sawRoast, true, 'expected breakable props to drop Roast Meat healing pickup');
    assert.equal(sawRosary, true, 'expected breakable props to drop rare Rosary pickup');

    // Per-weapon stats record effective non-overkill damage and kills accurately
    const rng = createSeededRng(6262);
    const state = startRun('dusk_gunslinger', rng);
    state.godMode = true;
    state.player.weapons = [];
    state.weaponStats = {};
    grantWeaponToPlayer(state, 'homing_bolt', 1);
    const dummy = { ...state.enemies[0]!, id: 700, x: 40, y: 0, prevX: 40, prevY: 0, hp: 20, maxHp: 20, speed: 0, chestProfile: null };
    state.enemies = [dummy];
    for (let tick = 0; tick < 180 && dummy.hp > 0; tick += 1) {
      state.wave.spawnTimerSec = 999;
      stepSim(state, makeInput({ facingX: 1, facingY: 0 }), dt, rng);
    }
    assert.equal(dummy.hp <= 0, true);
    assert.deepEqual(state.weaponStats.homing_bolt, { damage: 20, kills: 1 });

    // Collecting Rosary clears onscreen non-boss foes (dropping gems & elite chest) while sparing offscreen foes & bosses
    const killsBefore = state.kills;
    const gemsBefore = state.gems.length;
    const onscreenSwarmer = { ...dummy, id: 701, x: 60, y: 10, prevX: 60, prevY: 10, hp: 12, maxHp: 12, category: 'swarmer' as const, xpReward: 3 };
    const onscreenElite = { ...dummy, id: 702, x: -80, y: 20, prevX: -80, prevY: 20, hp: 50, maxHp: 50, category: 'elite' as const, isElite: true, xpReward: 30, chestProfile: 'tutorial_m01' as const };
    const offscreenSwarmer = { ...dummy, id: 703, x: state.player.x + 620, y: 0, prevX: state.player.x + 620, prevY: 0, hp: 12, maxHp: 12, category: 'swarmer' as const };
    state.enemies = [onscreenSwarmer, onscreenElite, offscreenSwarmer];
    applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
    const boss = state.enemies.find((e) => e.category === 'boss')!;
    boss.x = state.player.x + 70;
    boss.y = state.player.y;
    state.player.weapons = [];
    state.pickups.push({
      id: 9999,
      kind: 'rosary',
      spriteKey: 'pickup.rosary',
      value: 1,
      prevX: state.player.x,
      prevY: state.player.y,
      x: state.player.x,
      y: state.player.y,
      bobOffset: 0,
    });
    state.wave.spawnTimerSec = 999;
    stepSim(state, makeInput(), dt, rng);
    assert.equal(state.kills, killsBefore + 2);
    assert.equal(state.gems.length, gemsBefore + 2);
    assert.equal(state.chests.length, 1);
    assert.deepEqual(
      state.enemies.map((e) => e.id).sort((a, b) => a - b),
      [offscreenSwarmer.id, boss.id].sort((a, b) => a - b),
    );
    assert.ok(state.screenFlashSec > 0);
    assert.ok(state.audioCues.includes('pickup_rosary'));
    assert.deepEqual(state.weaponStats.homing_bolt, { damage: 20, kills: 1 }, 'Rosary wipe must not credit weapon kills');
    assert.deepEqual(state.rosaryStats, { damage: 62, kills: 2 }, 'the purge keeps its own ledger of kills and HP removed');

    // Direct helper call on a clear viewport returns 0 while keeping flash & cue active
    state.enemies = [];
    state.audioCues = [];
    state.screenFlashSec = 0;
    assert.equal(triggerRosaryWipe(state, rng), 0);
    assert.ok(state.screenFlashSec > 0);
    assert.ok(state.audioCues.includes('pickup_rosary'));

    // Fresh run resets weapon stats cleanly
    const fresh = startRun('lantern_knight', createSeededRng(6263));
    assert.deepEqual(fresh.weaponStats, { arc_whip: { damage: 0, kills: 0 } });
    assert.deepEqual(fresh.rosaryStats, { damage: 0, kills: 0 });
  });

  it('survives 120s NO-GOD-MODE kiting soak (>90s alive, Lv.4+, 60+ kills) for all 4 heroes on Stage 1 and Stages 2-3', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const scenarios: readonly { readonly heroId: (typeof HERO_ROSTER)[number]['id']; readonly biomeId: BiomeId }[] = [
      ...HERO_ROSTER.map((hero) => ({ heroId: hero.id, biomeId: 'ashwood_courtyard' as BiomeId })),
      { heroId: 'lantern_knight', biomeId: 'ember_sanctum' },
      { heroId: 'lantern_knight', biomeId: 'dusk_iron_moor' },
    ];

    for (const { heroId, biomeId } of scenarios) {
      const rng = createSeededRng(20261210);
      const state = startRun(heroId, rng, biomeId, 640, 360);
      assert.equal(state.godMode, false);

      let guard = 0;
      while (state.elapsedSec < 120 && guard < 120 * 60 + 200) {
        guard += 1;
        if (state.mode === 'level_up') {
          applyPerkChoice(state, 0, rng);
          continue;
        }
        if (state.mode === 'chest') {
          dismissChestReveal(state, rng);
          continue;
        }
        if (state.mode !== 'playing') {
          break;
        }
        let cx = 0;
        let cy = 0;
        let weightSum = 0;
        for (let i = 0; i < state.enemies.length; i += 1) {
          const e = state.enemies[i]!;
          const dx = e.x - state.player.x;
          const dy = e.y - state.player.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 40) {
            const w = 1 / Math.max(8, dist);
            cx += dx * w;
            cy += dy * w;
            weightSum += w;
          }
        }
        let moveX = 0;
        let moveY = 0;
        if (weightSum > 0) {
          const len = Math.hypot(cx, cy) || 1;
          moveX = -cx / len;
          moveY = -cy / len;
        } else if (state.gems.length > 0) {
          let best = state.gems[0]!;
          let bestDist = Number.POSITIVE_INFINITY;
          for (let i = 0; i < state.gems.length; i += 1) {
            const g = state.gems[i]!;
            const d = Math.hypot(g.x - state.player.x, g.y - state.player.y);
            if (d < bestDist) {
              bestDist = d;
              best = g;
            }
          }
          const inv = 1 / (bestDist || 1);
          moveX = (best.x - state.player.x) * inv;
          moveY = (best.y - state.player.y) * inv;
        }
        const moving = moveX !== 0 || moveY !== 0;
        stepSim(
          state,
          makeInput({
            moveX,
            moveY,
            facingX: moving ? moveX : state.player.facingX,
            facingY: moveY,
            source: moving ? 'keyboard' : 'none',
          }),
          dt,
          rng,
        );
      }

      assert.equal(state.godMode, false);
      assert.ok(
        state.elapsedSec > 90 && state.mode !== 'gameover',
        `${heroId} on ${biomeId} died early at ${state.elapsedSec.toFixed(1)}s`,
      );
      assert.ok(
        state.player.level >= 4,
        `${heroId} on ${biomeId} reached only Lv.${state.player.level} (kills=${state.kills})`,
      );
      assert.ok(
        state.kills >= 60,
        `${heroId} on ${biomeId} achieved only ${state.kills} kills (Lv.${state.player.level})`,
      );
      const trackedDamage = Object.values(state.weaponStats).reduce((sum, entry) => sum + (entry?.damage ?? 0), 0);
      assert.ok(trackedDamage > 0, `${heroId} on ${biomeId} missing per-weapon damage stats`);
    }
  });

  it('survives at least 12s AFK on Stage 1 with GOD MODE OFF and zero upgrades across viewports', () => {
    const dt = DISPLAY_CONTRACT.fixedTickDtSec;
    const runs = [
      ...HERO_ROSTER.map((hero) => ({ heroId: hero.id, width: 640, height: 360 })),
      { heroId: 'lantern_knight' as const, width: 320, height: 692 },
    ];
    for (const { heroId, width, height } of runs) {
      const rng = createSeededRng(20261210);
      const state = startRun(heroId, rng, 'ashwood_courtyard', width, height);
      assert.equal(state.godMode, false);
      for (let tick = 0; tick < 15 * 60; tick += 1) {
        if (state.mode === 'level_up') {
          // Dismiss without selecting an upgrade so survival cannot hinge on pausing or free perks
          state.pendingLevelUps = 0;
          state.perkOffers = [];
          state.mode = 'playing';
        }
        stepSim(state, makeInput(), dt, rng);
        if (state.mode === 'gameover') {
          break;
        }
      }
      assert.ok(
        state.elapsedSec >= 12,
        `AFK ${heroId} (${width}x${height}) died at ${state.elapsedSec.toFixed(2)}s (< 12s)`,
      );
    }
  });
});
