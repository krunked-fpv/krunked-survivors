import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CORE_WEAPONS,
  DISPLAY_CONTRACT,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  RUN_PACING_TUNING,
  type InputSnapshot,
} from '../contracts/index.ts';
import {
  BIOME_ROSTER,
  GILDED_ROLL_BASE_CHANCE,
  GILDED_ROLL_MAX_CHANCE,
  MAX_COOLDOWN_REDUCTION,
  MIN_COOLDOWN_MUL,
  SHRINE_AMBUSH_BASE_PACK,
  SHRINE_AMBUSH_MAX_PACK,
  SHRINE_CHARGE_RADIUS_PX,
  SHRINE_MAX_BOONS_PER_RUN,
  SHRINE_MAX_STACKS_PER_BLESSING,
  SPIKE_WAVE_LABELS,
  WAVE_DIRECTOR_BANNER_SEC,
  applyPlaytestCommand,
  applyShrineBlessing,
  applyShrineBlessingChoice,
  computeCappedCooldownMul,
  computeEffectiveWeaponAreaMul,
  computeEffectiveWeaponDamageMul,
  computeGildedRollChance,
  computeHexBarrageWindupSec,
  computeRingClosingSpeedMul,
  computeStateHash,
  computeVanguardKnockbackResistance,
  computeWaveDirectorCyclePlan,
  computeWaveDirectorIntensity,
  createSeededRng,
  dismissChestReveal,
  getBiomeById,
  getWeaponMasteryMultiplier,
  grantPassiveToPlayer,
  grantWeaponToPlayer,
  maintainRunicShrines,
  openChestReveal,
  rollShrineBlessingOffers,
  startRun,
  stepSim,
  triggerSpikeWave,
  type SpikeWaveEventKind,
} from './index.ts';

const DT = DISPLAY_CONTRACT.fixedTickDtSec;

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

function makeCleanRun(seed = 4242, biomeId: 'ashwood_courtyard' | 'ember_sanctum' | 'dusk_iron_moor' = 'ashwood_courtyard') {
  const rng = createSeededRng(seed);
  const state = startRun('lantern_knight', rng, biomeId, 640, 360);
  state.enemies = [];
  state.props = [];
  state.shrines = [];
  state.groundHazards = [];
  state.player.weapons = [];
  state.wave.spawnTimerSec = 999;
  state.wave.propSpawnTimerSec = 999;
  return { state, rng };
}

describe('Progressive Wave Director, Stat Buckets, CDR Cap, and Shrine Ambush', () => {
  it('schedules all 4 spike wave types across Min 0 -> 15 in Breather -> Build-Up -> Spike cycles (~60-75s) with Stage 1 -> 3 escalation', () => {
    const [stage1, stage2, stage3] = BIOME_ROSTER;
    assert.ok(stage1 && stage2 && stage3);

    // Stage 1 -> 2 -> 3 monotonic intensity & cadence escalation across Min 0 -> 15
    for (const sec of [0, 300, 600, 900]) {
      const i1 = computeWaveDirectorIntensity(sec, stage1);
      const i2 = computeWaveDirectorIntensity(sec, stage2);
      const i3 = computeWaveDirectorIntensity(sec, stage3);
      assert.ok(i1 < i2 && i2 < i3, `expected monotonic stage intensity at ${sec}s: ${i1}, ${i2}, ${i3}`);
    }
    assert.ok(
      computeWaveDirectorIntensity(900, stage1) > computeWaveDirectorIntensity(0, stage1) * 2,
      'Min 15 intensity must escalate cleanly over Min 0',
    );

    // Every choreographed cycle across Min 0 -> 15 sits within ~60-75s for all 3 stages
    for (const biome of BIOME_ROSTER) {
      let elapsed = 0;
      const seen = new Set<SpikeWaveEventKind>();
      for (let cycle = 0; cycle < 13; cycle += 1) {
        const plan = computeWaveDirectorCyclePlan(cycle, elapsed, biome);
        assert.ok(
          plan.totalCycleSec >= 60 && plan.totalCycleSec <= 75,
          `${biome.id} cycle ${cycle} total=${plan.totalCycleSec}s outside 60-75s`,
        );
        seen.add(plan.spikeKind);
        elapsed += plan.totalCycleSec;
      }
      assert.deepEqual(
        [...seen].sort(),
        ['hex_barrage', 'ring_encirclement', 'swarm_stampede', 'vanguard_wave'],
        `${biome.id} must schedule all 4 spike event types`,
      );
    }

    // Live 15-minute simulation transitions through Breather -> Build-Up -> Spike and triggers all 4 events deterministically
    const runDirectorSchedule = (seed: number) => {
      const { state, rng } = makeCleanRun(seed, 'ashwood_courtyard');
      state.godMode = true;
      const phasesSeen = new Set<string>();
      const spikeLog: { kind: SpikeWaveEventKind; sec: number; label: string }[] = [];
      let lastCycle = -1;
      for (let tick = 0; tick < 15 * 60 * 60; tick += 1) {
        state.wave.spawnTimerSec = 999;
        state.enemies.length = Math.min(state.enemies.length, 40);
        stepSim(state, makeInput(), DT, rng);
        phasesSeen.add(state.wave.directorPhase);
        const sp = state.wave.activeSpike;
        if (sp && sp.cycleIndex !== lastCycle) {
          lastCycle = sp.cycleIndex;
          spikeLog.push({ kind: sp.kind, sec: Math.round(state.elapsedSec), label: sp.label });
        }
      }
      return { phasesSeen, spikeLog, hash: computeStateHash(state) };
    };

    const runA = runDirectorSchedule(7711);
    const runB = runDirectorSchedule(7711);
    assert.equal(runA.hash, runB.hash, 'Wave Director 15-minute schedule must be strictly deterministic');
    assert.deepEqual([...runA.phasesSeen].sort(), ['breather', 'buildup', 'spike']);
    assert.ok(runA.spikeLog.length >= 12, `expected >=12 choreographed spikes across 15 min, got ${runA.spikeLog.length}`);
    assert.deepEqual(
      [...new Set(runA.spikeLog.map((s) => s.kind))].sort(),
      ['hex_barrage', 'ring_encirclement', 'swarm_stampede', 'vanguard_wave'],
    );
    for (let i = 1; i < runA.spikeLog.length; i += 1) {
      const gap = runA.spikeLog[i]!.sec - runA.spikeLog[i - 1]!.sec;
      assert.ok(gap >= 60 && gap <= 75, `spike gap #${i} was ${gap}s (expected 60-75s)`);
    }

    // Ring Encirclement closes strictly faster in later minutes & stages
    assert.ok(computeRingClosingSpeedMul(720, stage1) > computeRingClosingSpeedMul(180, stage1) + 0.25);
    assert.ok(computeRingClosingSpeedMul(300, stage3) > computeRingClosingSpeedMul(300, stage1) + 0.2);

    // Swarm Stampede packs launch along cross-arena vectors cutting across the player's coordinates
    const { state: stStamp, rng: rngStamp } = makeCleanRun(901);
    stStamp.godMode = true;
    const spStamp = triggerSpikeWave(stStamp, 'swarm_stampede', rngStamp);
    assert.equal(spStamp.label, SPIKE_WAVE_LABELS.swarm_stampede);
    assert.equal(spStamp.bannerTimerSec, WAVE_DIRECTOR_BANNER_SEC);
    const stampedeEnemies = stStamp.enemies.filter((e) => e.waveRole === 'stampede');
    assert.ok(stampedeEnemies.length >= 6, `expected >=6 stampede enemies, got ${stampedeEnemies.length}`);
    for (const e of stampedeEnemies) {
      assert.ok(e.stampedeSec > 0 && Math.hypot(e.stampedeVx, e.stampedeVy) >= 48);
    }

    // Playtest TRIGGER SPIKE WAVE cycles through scheduled spike waves cleanly
    const { state: stPt, rng: rngPt } = makeCleanRun(902);
    const triggered: SpikeWaveEventKind[] = [];
    for (let i = 0; i < 4; i += 1) {
      applyPlaytestCommand(stPt, { type: 'trigger_spike_wave' }, rngPt);
      assert.ok(stPt.wave.activeSpike !== null);
      triggered.push(stPt.wave.activeSpike!.kind);
    }
    assert.deepEqual([...new Set(triggered)].sort(), [
      'hex_barrage',
      'ring_encirclement',
      'swarm_stampede',
      'vanguard_wave',
    ]);
  });

  it('spawns VANGUARD WAVE armored packs with 75-90% knockback resistance that march through knockback bubbles', () => {
    for (const biome of BIOME_ROSTER) {
      for (const elapsedSec of [0, 360, 900]) {
        const kb = computeVanguardKnockbackResistance(elapsedSec, biome);
        assert.ok(kb >= 0.75 && kb <= 0.9, `${biome.id} @ ${elapsedSec}s kbRes=${kb} outside [0.75, 0.90]`);
      }
    }

    const { state, rng } = makeCleanRun(3030, 'ashwood_courtyard');
    state.godMode = true;
    state.elapsedSec = 360;
    const spike = triggerSpikeWave(state, 'vanguard_wave', rng);
    assert.equal(spike.label, 'VANGUARD WAVE');
    const vanguards = state.enemies.filter((e) => e.waveRole === 'vanguard');
    assert.ok(vanguards.length >= 4, `expected >=4 Vanguard units, got ${vanguards.length}`);
    for (const v of vanguards) {
      assert.ok(v.knockbackRes >= 0.75 && v.knockbackRes <= 0.9, `vanguard kbRes=${v.knockbackRes} outside [0.75, 0.90]`);
    }

    // Compare knockback pushback from Orbit Blades Lv8 against a 0-resist dummy vs a Vanguard unit
    const vanguard = vanguards[0]!;
    vanguard.x = 40;
    vanguard.y = 0;
    vanguard.prevX = 40;
    vanguard.prevY = 0;
    vanguard.hp = 5000;
    vanguard.maxHp = 5000;
    const squishy = {
      ...vanguard,
      id: state.nextEntityId++,
      waveRole: 'normal' as const,
      knockbackRes: 0,
      x: 40,
      y: 0,
      prevX: 40,
      prevY: 0,
    };
    state.enemies = [vanguard, squishy];
    grantWeaponToPlayer(state, 'orbit_blades', 8);

    let vanguardPeakKb = 0;
    let squishyPeakKb = 0;
    for (let tick = 0; tick < 90; tick += 1) {
      state.wave.spawnTimerSec = 999;
      stepSim(state, makeInput(), DT, rng);
      vanguardPeakKb = Math.max(vanguardPeakKb, Math.hypot(vanguard.kbVx, vanguard.kbVy));
      squishyPeakKb = Math.max(squishyPeakKb, Math.hypot(squishy.kbVx, squishy.kbVy));
    }
    assert.ok(squishyPeakKb > 40, `expected strong knockback on 0-resist unit, got ${squishyPeakKb}`);
    assert.ok(
      vanguardPeakKb <= squishyPeakKb * 0.28,
      `expected Vanguard knockback <= 28% of squishy (${vanguardPeakKb.toFixed(1)} vs ${squishyPeakKb.toFixed(1)})`,
    );
    assert.ok(vanguard.x < squishy.x, 'Vanguard must physically march closer through knockback bubble than normal foe');
  });

  it('telegraphs HEX BARRAGE ground hazards (~1.0-1.2s) that hit stationary high-DPS players hard and miss moving players', () => {
    for (const biome of BIOME_ROSTER) {
      for (const sec of [0, 450, 900]) {
        const w = computeHexBarrageWindupSec(sec, biome);
        assert.ok(w >= 1.0 && w <= 1.2, `${biome.id} @ ${sec}s windup=${w} outside [1.0, 1.2]s`);
      }
    }

    const simulateHexTrial = (moveSideways: boolean) => {
      const { state, rng } = makeCleanRun(8088, 'ashwood_courtyard');
      state.godMode = false;
      state.elapsedSec = 240;
      // Arm hero with massive close-range DPS (Orbit Blades + Ward Aura + Frost Nova Lv8) to prove DPS alone cannot save AFK
      grantWeaponToPlayer(state, 'orbit_blades', 8);
      grantWeaponToPlayer(state, 'ward_aura', 8);
      grantWeaponToPlayer(state, 'frost_nova', 8);
      const startHp = state.player.hp;

      const spike = triggerSpikeWave(state, 'hex_barrage', rng);
      assert.equal(spike.label, 'HEX BARRAGE');
      assert.ok(state.groundHazards.length >= 2, 'expected primary + flanking hex hazards');
      const primary = state.groundHazards[0]!;
      assert.equal(primary.x, Math.round(state.player.x));
      assert.equal(primary.y, Math.round(state.player.y));
      assert.ok(primary.windupSec >= 1.0 && primary.windupSec <= 1.2);

      let sawDetonationFlash = false;
      for (let tick = 0; tick < 120; tick += 1) {
        state.wave.spawnTimerSec = 999;
        // Freeze additional salvos so this trial cleanly isolates the first salvo windup -> detonation
        if (state.wave.activeSpike) {
          state.wave.activeSpike.salvosFired = state.wave.activeSpike.salvoTotal;
        }
        const input = moveSideways
          ? makeInput({ moveX: 1, moveY: 0, facingX: 1, facingY: 0, source: 'keyboard' })
          : makeInput();
        stepSim(state, input, DT, rng);
        if (state.groundHazards.some((h) => h.detonated && h.detonateFlashSec > 0)) {
          sawDetonationFlash = true;
        }
      }
      return { startHp, endHp: state.player.hp, sawDetonationFlash };
    };

    const stationary = simulateHexTrial(false);
    assert.equal(stationary.sawDetonationFlash, true, 'expected detonation flash phase');
    assert.ok(
      stationary.endHp <= stationary.startHp - 25,
      `stationary high-DPS player should take hard Hex Barrage damage (${stationary.startHp} -> ${stationary.endHp})`,
    );

    const moving = simulateHexTrial(true);
    assert.equal(moving.sawDetonationFlash, true);
    assert.equal(
      moving.endHp,
      moving.startHp,
      `moving player must sidestep Hex Barrage cleanly (${moving.startHp} -> ${moving.endHp})`,
    );
  });

  it('hard-caps Cooldown Reduction at 55% total across passives and shrines and enforces it on weapon fire cadence', () => {
    assert.equal(MAX_COOLDOWN_REDUCTION, 0.55);
    assert.equal(MIN_COOLDOWN_MUL, 0.45);
    assert.equal(RUN_PACING_TUNING.minCooldownMul, 0.45);
    assert.equal(computeCappedCooldownMul(-0.4), 0.6);
    assert.equal(computeCappedCooldownMul(-0.55), 0.45);
    assert.equal(computeCappedCooldownMul(-1.2), 0.45);

    const { state, rng } = makeCleanRun(5501);
    state.godMode = true;
    grantPassiveToPlayer(state, 'chrono_tome', 5); // -40% CDR
    assert.ok(Math.abs(state.player.cooldownMul - 0.6) < 1e-6);

    applyShrineBlessing(state, 'chrono_pulse'); // -50% total
    assert.ok(Math.abs(state.player.cooldownMul - 0.5) < 1e-6);

    for (let i = 0; i < 6; i += 1) {
      applyShrineBlessing(state, 'chrono_pulse'); // raw -110% total -> clamped to -55%
    }
    assert.equal(state.player.cooldownMul, 0.45);

    // Verify real weapon firing cadence honours the 0.45x floor (homing_bolt Lv8 base 1000ms -> 450ms = 27 ticks)
    grantWeaponToPlayer(state, 'homing_bolt', 8);
    state.player.weapons[0]!.cooldownSec = 0.05;
    const seen = new Set<number>();
    const volleyStartTicks: number[] = [];
    for (let tick = 1; tick <= 160; tick += 1) {
      state.wave.spawnTimerSec = 999;
      stepSim(state, makeInput(), DT, rng);
      for (const p of state.projectiles) {
        if (p.weaponId === 'homing_bolt' && !seen.has(p.id)) {
          seen.add(p.id);
          if ((seen.size - 1) % 4 === 0) {
            volleyStartTicks.push(tick);
          }
        }
      }
    }
    assert.ok(volleyStartTicks.length >= 4, `expected >=4 volleys, got ${volleyStartTicks.length}`);
    const avgPeriodMs = ((volleyStartTicks[3]! - volleyStartTicks[0]!) / 3) * DT * 1000;
    assert.ok(
      avgPeriodMs >= 445 && avgPeriodMs <= 460,
      `expected capped 450ms volley period at 55% CDR, got ${avgPeriodMs.toFixed(1)}ms`,
    );
  });

  it('combines Might, Area, Shrine, Gilded, Mastery, and Resonance in additive stat buckets without exponential runaway', () => {
    // Additive Mastery + Resonance: Core Lv8 (1.85) + Resonance (+0.22) = 2.07 (not 1.85 * 1.22 = 2.257)
    assert.ok(Math.abs(getWeaponMasteryMultiplier(8, false, true) - 2.07) < 1e-6);
    // Additive Might + Mastery: 1 + (mightMul - 1) + (masteryMul - 1)
    assert.ok(Math.abs(computeEffectiveWeaponDamageMul(1.75, 2.07) - 2.82) < 1e-6);
    // Late-game Evolved Lv6 (+2.75) + Resonance (+0.22) + Might 1.9 (+0.90) = 4.87x (strong 3x-5x late-game!)
    const lateEvoMastery = getWeaponMasteryMultiplier(6, true, true);
    const lateTotalMul = computeEffectiveWeaponDamageMul(1.9, lateEvoMastery);
    assert.ok(lateTotalMul >= 3.0 && lateTotalMul <= 5.0, `expected 3x-5x late build mul, got ${lateTotalMul.toFixed(2)}x`);

    // Additive Area: weapon curve 2.0 (+1.0) + player 1.98 (+0.98) = 2.98 (not 2.0 * 1.98 = 3.96)
    assert.ok(Math.abs(computeEffectiveWeaponAreaMul(2.0, 1.98) - 2.98) < 1e-6);

    // End-to-end combat check: Ward Aura Lv8 (base dmg 15, areaMul 2.0) with Shrine + Gilded + Prism Lens uses additive damage
    const { state, rng } = makeCleanRun(6161);
    state.godMode = true;
    grantWeaponToPlayer(state, 'ward_aura', 8);
    grantPassiveToPlayer(state, 'ember_heart', 1); // paired passive -> +0.22 resonance
    grantPassiveToPlayer(state, 'prism_lens', 4); // +0.40 area
    applyShrineBlessing(state, 'oath_of_might'); // +0.15 might
    applyShrineBlessing(state, 'arcane_reach'); // +0.18 area
    state.player.gildedMightBonus = 0.3;
    state.player.gildedAreaBonus = 0.3;
    // Trigger stat recalculation
    grantPassiveToPlayer(state, 'prism_lens', 5); // +0.50 area

    assert.ok(Math.abs(state.player.mightMul - 1.45) < 1e-6);
    assert.ok(Math.abs(state.player.areaMul - 1.98) < 1e-6);

    // Spawn target inside Ward Aura radius and verify exact additive hit damage
    applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
    const dummy = state.enemies[0]!;
    dummy.x = state.player.x + 16;
    dummy.y = state.player.y;
    dummy.hp = 5000;
    dummy.maxHp = 5000;
    dummy.speed = 0;
    state.enemies = [dummy];
    for (let t = 0; t < 30 && dummy.hp === 5000; t += 1) {
      state.wave.spawnTimerSec = 999;
      stepSim(state, makeInput(), DT, rng);
    }
    const dealt = 5000 - dummy.hp;
    // Expected additive damage: 15 * (1 + 0.45 + 0.85 + 0.22) = 15 * 2.52 = 38 (vs old multiplicative 15 * 1.45 * 2.257 = 49)
    assert.equal(dealt, 38, `expected exact additive bucket damage 38, got ${dealt}`);

    // Gilded roll chance dialed cleanly to ~8-10% base with modest Luck scaling
    assert.ok(GILDED_ROLL_BASE_CHANCE >= 0.08 && GILDED_ROLL_BASE_CHANCE <= 0.1, `base=${GILDED_ROLL_BASE_CHANCE}`);
    assert.equal(computeGildedRollChance(1), GILDED_ROLL_BASE_CHANCE);
    assert.ok(computeGildedRollChance(1.5) > GILDED_ROLL_BASE_CHANCE && computeGildedRollChance(1.5) < 0.14);
    assert.equal(computeGildedRollChance(10), GILDED_ROLL_MAX_CHANCE);
    assert.ok(GILDED_ROLL_MAX_CHANCE <= 0.25);

    // Verify evolution still scales strongly using additive buckets
    const evoRun = makeCleanRun(6162);
    evoRun.state.godMode = true;
    grantWeaponToPlayer(evoRun.state, 'arc_whip', 8);
    grantPassiveToPlayer(evoRun.state, CORE_WEAPONS.arc_whip.pairedPassiveId, 1);
    openChestReveal(evoRun.state, 'standard_late', 1, evoRun.rng);
    dismissChestReveal(evoRun.state, evoRun.rng);
    assert.equal(evoRun.state.player.weapons[0]?.evolvedId, 'crimson_lash');
  });

  it('triggers a local Shrine Ambush pack on ring entry and caps permanent shrine boons per run', () => {
    const { state, rng } = makeCleanRun(9191, 'ashwood_courtyard');
    state.godMode = true;
    applyPlaytestCommand(state, { type: 'spawn_runic_shrine' }, rng);
    const shrine = state.shrines[0]!;
    assert.equal(shrine.ambushTriggered, false);
    assert.equal(state.enemies.length, 0);

    // Step inside the 52px charge circle -> ambush triggers immediately once
    state.player.x = shrine.x + 24;
    state.player.y = shrine.y;
    stepSim(state, makeInput(), DT, rng);
    assert.equal(shrine.ambushTriggered, true);
    const ambushers = state.enemies.filter((e) => e.waveRole === 'shrine_ambush');
    assert.ok(
      ambushers.length >= SHRINE_AMBUSH_BASE_PACK && ambushers.length <= SHRINE_AMBUSH_MAX_PACK,
      `expected ${SHRINE_AMBUSH_BASE_PACK}-${SHRINE_AMBUSH_MAX_PACK} shrine ambushers, got ${ambushers.length}`,
    );

    // Stepping out and re-entering does NOT spawn a duplicate ambush pack
    const countAfterFirstEntry = state.enemies.length;
    state.player.x = shrine.x + SHRINE_CHARGE_RADIUS_PX + 30;
    stepSim(state, makeInput(), DT, rng);
    state.player.x = shrine.x + 24;
    stepSim(state, makeInput(), DT, rng);
    assert.equal(state.enemies.length, countAfterFirstEntry);

    // Blessing rolls exclude blessings that already hit SHRINE_MAX_STACKS_PER_BLESSING
    state.player.shrineBlessings.oath_of_might = SHRINE_MAX_STACKS_PER_BLESSING;
    state.player.shrineBlessings.chrono_pulse = SHRINE_MAX_STACKS_PER_BLESSING;
    for (let i = 0; i < 20; i += 1) {
      const offers = rollShrineBlessingOffers(state, rng);
      assert.equal(offers.length, 3);
      assert.equal(offers.some((o) => o.id === 'oath_of_might' || o.id === 'chrono_pulse'), false);
    }

    // Reaching SHRINE_MAX_BOONS_PER_RUN stops new shrine streaming and turns residual shrines into gold/heal tributes
    const capRun = makeCleanRun(9192, 'ashwood_courtyard');
    capRun.state.godMode = true;
    for (let i = 0; i < SHRINE_MAX_BOONS_PER_RUN; i += 1) {
      capRun.state.shrines = [
        {
          id: 500 + i,
          x: 20,
          y: 0,
          radius: 10,
          chargeRadius: SHRINE_CHARGE_RADIUS_PX,
          chargeProgress: 0.995,
          charging: true,
          ambushTriggered: true,
          spent: false,
        },
      ];
      capRun.state.player.x = 0;
      capRun.state.player.y = 0;
      stepSim(capRun.state, makeInput(), DT, capRun.rng);
      assert.equal(capRun.state.mode, 'shrine_blessing');
      assert.equal(applyShrineBlessingChoice(capRun.state, 0, capRun.rng), true);
    }
    assert.equal(capRun.state.shrinesClaimed, SHRINE_MAX_BOONS_PER_RUN);

    const trackedBefore = capRun.state.shrines.length;
    capRun.state.player.x = 4000;
    maintainRunicShrines(capRun.state);
    assert.equal(capRun.state.shrines.length, trackedBefore, 'must stop spawning new shrines after boon cap');

    // Activating a residual shrine past cap yields gold + heal tribute instead of a 7th permanent boon
    capRun.state.player.hp = 50;
    const goldBefore = capRun.state.gold;
    capRun.state.shrines.push({
      id: 999,
      x: 4020,
      y: 0,
      radius: 10,
      chargeRadius: SHRINE_CHARGE_RADIUS_PX,
      chargeProgress: 0.995,
      charging: true,
      ambushTriggered: true,
      spent: false,
    });
    stepSim(capRun.state, makeInput(), DT, capRun.rng);
    assert.equal(capRun.state.mode, 'playing', 'shrine past boon cap must not open blessing overlay');
    assert.equal(capRun.state.shrinesClaimed, SHRINE_MAX_BOONS_PER_RUN);
    assert.ok(capRun.state.gold > goldBefore, 'tribute must grant gold');
    assert.ok(capRun.state.player.hp > 50, 'tribute must restore HP');
  });

  it('fires anti-AFK stationary Hex Pulses during breathers past Min 1 to kill stand-still campers while sparing movers', () => {
    // Stationary camper during a Breather phase past Min 1 gets sniped by Hex Runes and dies even with maxed close-range DPS
    const { state: afk, rng: afkRng } = makeCleanRun(8841, 'ashwood_courtyard');
    afk.godMode = false;
    afk.elapsedSec = 150;
    afk.wave.lastMinuteTriggered = 2;
    afk.wave.directorCycleIndex = 2;
    afk.wave.directorPhase = 'breather';
    afk.wave.directorPhaseTimerSec = 30;
    afk.wave.directorPhaseDurationSec = 30;
    grantWeaponToPlayer(afk, 'orbit_blades', 8);
    grantWeaponToPlayer(afk, 'ward_aura', 8);
    for (let tick = 0; tick < 25 * 60 && afk.mode === 'playing'; tick += 1) {
      afk.wave.spawnTimerSec = 999;
      stepSim(afk, makeInput(), DT, afkRng);
    }
    assert.equal(afk.mode, 'gameover', `stationary breather camper must die to anti-AFK Hex Pulses (hp=${afk.player.hp})`);

    // Actively moving player in the exact same Breather window never triggers stationary Hex Pulses
    const { state: mover, rng: moverRng } = makeCleanRun(8841, 'ashwood_courtyard');
    mover.godMode = false;
    mover.elapsedSec = 150;
    mover.wave.lastMinuteTriggered = 2;
    mover.wave.directorCycleIndex = 2;
    mover.wave.directorPhase = 'breather';
    mover.wave.directorPhaseTimerSec = 30;
    mover.wave.directorPhaseDurationSec = 30;
    let spawnedHazards = 0;
    for (let tick = 0; tick < 15 * 60; tick += 1) {
      mover.wave.spawnTimerSec = 999;
      const ang = tick * 0.04;
      stepSim(
        mover,
        makeInput({ moveX: Math.cos(ang), moveY: Math.sin(ang), facingX: Math.cos(ang), facingY: Math.sin(ang), source: 'keyboard' }),
        DT,
        moverRng,
      );
      spawnedHazards = Math.max(spawnedHazards, mover.groundHazards.length);
    }
    assert.equal(spawnedHazards, 0, 'actively moving player must not trigger stationary Hex Pulses during breather');
    assert.equal(mover.player.hp, mover.player.maxHp);
  });

  it('applies biome stage scaling cleanly to all 3 biomes', () => {
    const ash = getBiomeById('ashwood_courtyard');
    const ember = getBiomeById('ember_sanctum');
    const moor = getBiomeById('dusk_iron_moor');
    assert.ok(ash.waveDirector.cycleDurationMul > ember.waveDirector.cycleDurationMul);
    assert.ok(ember.waveDirector.cycleDurationMul > moor.waveDirector.cycleDurationMul);
    assert.ok(ash.waveDirector.hexDamageMul < ember.waveDirector.hexDamageMul);
    assert.ok(ember.waveDirector.hexDamageMul < moor.waveDirector.hexDamageMul);
  });
});
