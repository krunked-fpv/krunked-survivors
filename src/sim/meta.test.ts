import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BASE_HERO_STATS,
  CORE_WEAPONS,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  PASSIVE_RELICS,
  type InputSnapshot,
  type PassiveId,
  type WeaponId,
} from '../contracts/index.ts';
import {
  ARMORY_UPGRADES,
  BASE_FREE_REROLLS_PER_RUN,
  DEFAULT_ARMORY_RANKS,
  HIT_STOP_BOSS_KILL_MS,
  HIT_STOP_ELITE_KILL_MS,
  HIT_STOP_EVOLUTION_MS,
  HIT_STOP_MAX_MS,
  HIT_STOP_REVIVAL_MS,
  HIT_STOP_ROSARY_MS,
  MAX_KNOCKBACK_SPEED_PX,
  META_VAULT_STORAGE_KEY,
  applyPerkChoice,
  applyPlaytestCommand,
  bankCompletedRun,
  commitMetaVault,
  computeMetaBonuses,
  computeTotalSpentGold,
  createDefaultMetaVault,
  createSeededRng,
  dismissChestReveal,
  getNextArmoryUpgradeCost,
  grantMetaGold,
  grantPassiveToPlayer,
  grantWeaponToPlayer,
  loadMetaVault,
  openChestReveal,
  parseMetaVault,
  purchaseArmoryUpgrade,
  refundAllArmoryUpgrades,
  rerollPerkOffers,
  saveMetaVault,
  startRun,
  stepSim,
  triggerFreezeClock,
  triggerGoldFever,
  triggerRosaryWipe,
  triggerVacuumMagnet,
  type EnemyEntity,
  type MetaVaultStorage,
  type XpGemEntity,
} from './index.ts';

function makeIdleInput(): InputSnapshot {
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
  };
}

function makeEnemy(overrides: Partial<EnemyEntity>): EnemyEntity {
  const x = overrides.x ?? 80;
  const y = overrides.y ?? 0;
  return {
    id: overrides.id ?? 1,
    spriteKey: overrides.spriteKey ?? 'enemy.grave_knight',
    category: overrides.category ?? 'standard',
    name: overrides.name ?? 'Grave Knight',
    bossRole: overrides.bossRole ?? null,
    isElite: overrides.isElite ?? false,
    radius: overrides.radius ?? 9,
    prevX: overrides.prevX ?? x,
    prevY: overrides.prevY ?? y,
    x,
    y,
    hp: overrides.hp ?? 100,
    maxHp: overrides.maxHp ?? 100,
    speed: overrides.speed ?? 50,
    contactDamage: overrides.contactDamage ?? 10,
    knockbackRes: overrides.knockbackRes ?? 0,
    xpReward: overrides.xpReward ?? 4,
    chestProfile: overrides.chestProfile ?? null,
    kbVx: overrides.kbVx ?? 0,
    kbVy: overrides.kbVy ?? 0,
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

function makeGem(id: number, x: number, y: number, value = 2): XpGemEntity {
  return {
    id,
    prevX: x,
    prevY: y,
    x,
    y,
    value,
    tier: 'shard',
    spriteKey: 'pickup.xp_shard',
    spawnTick: 0,
    magnetState: 'idle',
    magnetTimerSec: 0,
    pullSpeed: 0,
    hopDirX: 1,
    hopDirY: 0,
    bobOffset: id,
  };
}

function makeMemoryStorage(): MetaVaultStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('Persistent Armory vault & meta progression', () => {
  it('defines all 8 upgrades with exact max ranks and escalating gold costs', () => {
    assert.equal(ARMORY_UPGRADES.length, 8);
    const byId = new Map(ARMORY_UPGRADES.map((u) => [u.id, u]));
    assert.equal(byId.get('might')?.maxRank, 5);
    assert.equal(byId.get('max_vitality')?.maxRank, 5);
    assert.equal(byId.get('iron_skin')?.maxRank, 3);
    assert.equal(byId.get('swiftness')?.maxRank, 3);
    assert.equal(byId.get('arcane_haste')?.maxRank, 3);
    assert.equal(byId.get('magnetism')?.maxRank, 3);
    assert.equal(byId.get('reroll_seal')?.maxRank, 3);
    assert.equal(byId.get('death_defiance')?.maxRank, 1);
    for (const spec of ARMORY_UPGRADES) {
      assert.equal(spec.costs.length, spec.maxRank);
      for (let i = 1; i < spec.costs.length; i += 1) {
        assert.ok(spec.costs[i]! > spec.costs[i - 1]!, `${spec.id} costs must escalate`);
      }
    }
  });

  it('persists, recovers safely from corrupted JSON, buys upgrades, and refunds 100% gold', () => {
    const storage = makeMemoryStorage();
    storage.setItem(META_VAULT_STORAGE_KEY, '{corrupt json!!!');
    const recovered = loadMetaVault(storage);
    assert.equal(recovered.gold, 0);
    assert.deepEqual(recovered.ranks, DEFAULT_ARMORY_RANKS);

    const sanitized = parseMetaVault(
      JSON.stringify({
        version: 1,
        gold: -50,
        ranks: { might: 99, iron_skin: -4, death_defiance: 3 },
        records: { bestTimeSec: 185, bestKills: 420, totalRuns: 3, clearedBiomes: ['ashwood_courtyard', 'fake_stage'] },
      }),
    );
    assert.equal(sanitized.gold, 0);
    assert.equal(sanitized.ranks.might, 5);
    assert.equal(sanitized.ranks.iron_skin, 0);
    assert.equal(sanitized.ranks.death_defiance, 1);
    assert.deepEqual(sanitized.records.clearedBiomes, ['ashwood_courtyard']);

    let vault = grantMetaGold(createDefaultMetaVault(), 2500);
    const costMight1 = getNextArmoryUpgradeCost('might', 0)!;
    const buy1 = purchaseArmoryUpgrade(vault, 'might');
    assert.equal(buy1.purchased, true);
    assert.equal(buy1.cost, costMight1);
    vault = buy1.vault;

    const buy2 = purchaseArmoryUpgrade(vault, 'death_defiance');
    assert.equal(buy2.purchased, true);
    vault = buy2.vault;
    const buy2Dup = purchaseArmoryUpgrade(vault, 'death_defiance');
    assert.equal(buy2Dup.purchased, false);

    saveMetaVault(storage, vault);
    const reloaded = loadMetaVault(storage);
    assert.equal(reloaded.gold, vault.gold);
    assert.equal(reloaded.ranks.might, 1);
    assert.equal(reloaded.ranks.death_defiance, 1);
    assert.equal(reloaded.spentGold, computeTotalSpentGold(reloaded.ranks));

    const refund = refundAllArmoryUpgrades(reloaded);
    assert.equal(refund.refundedGold, costMight1 + 900);
    assert.equal(refund.vault.gold, 2500);
    assert.equal(refund.vault.spentGold, 0);
    assert.deepEqual(refund.vault.ranks, DEFAULT_ARMORY_RANKS);
  });

  it('banks gold and run records on Fallen and Victory, granting stage crests only on Victory', () => {
    let vault = createDefaultMetaVault();
    vault = bankCompletedRun(vault, {
      goldEarned: 175,
      elapsedSec: 210,
      kills: 340,
      biomeId: 'ashwood_courtyard',
      victory: false,
    });
    assert.equal(vault.gold, 175);
    assert.equal(vault.records.totalRuns, 1);
    assert.equal(vault.records.bestTimeSec, 210);
    assert.equal(vault.records.bestKills, 340);
    assert.deepEqual(vault.records.clearedBiomes, []);

    vault = bankCompletedRun(vault, {
      goldEarned: 425,
      elapsedSec: 600,
      kills: 980,
      biomeId: 'ashwood_courtyard',
      victory: true,
    });
    assert.equal(vault.gold, 600);
    assert.equal(vault.records.totalRuns, 2);
    assert.equal(vault.records.bestTimeSec, 600);
    assert.equal(vault.records.bestKills, 980);
    assert.deepEqual(vault.records.clearedBiomes, ['ashwood_courtyard']);
  });
});

describe('Armory bonuses, 55% CDR cap, Revival, and Level-Up Rerolls', () => {
  it('applies all 8 Armory bonuses cleanly while strictly respecting the 55% hard CDR cap', () => {
    const maxedRanks = {
      might: 5,
      max_vitality: 5,
      iron_skin: 3,
      swiftness: 3,
      arcane_haste: 3,
      magnetism: 3,
      reroll_seal: 3,
      death_defiance: 1,
    } as const;

    const bonuses = computeMetaBonuses(maxedRanks);
    assert.ok(Math.abs(bonuses.mightBonus - 0.25) < 1e-9);
    assert.equal(bonuses.maxHpBonus, 75);
    assert.equal(bonuses.armorFlat, 3);
    assert.ok(Math.abs(bonuses.moveSpeedBonus - 0.15) < 1e-9);
    assert.ok(Math.abs(bonuses.cooldownDelta - -0.12) < 1e-9);
    assert.ok(Math.abs(bonuses.pickupRadiusBonus - 0.54) < 1e-9);
    assert.equal(bonuses.rerollsPerRun, BASE_FREE_REROLLS_PER_RUN + 3);
    assert.equal(bonuses.revivalsPerRun, 1);

    const freshRng = createSeededRng(101);
    const fresh = startRun('lantern_knight', freshRng, 'ashwood_courtyard');
    assert.equal(fresh.player.rerollsLeft, BASE_FREE_REROLLS_PER_RUN);
    assert.equal(fresh.player.revivalsLeft, 0);

    const metaRng = createSeededRng(101);
    const upgraded = startRun('lantern_knight', metaRng, 'ashwood_courtyard', 640, 360, maxedRanks);
    assert.equal(upgraded.player.maxHp, fresh.player.maxHp + 75);
    assert.equal(upgraded.player.hp, upgraded.player.maxHp);
    assert.equal(upgraded.player.metaArmor, 3);
    assert.ok(upgraded.player.mightMul > fresh.player.mightMul + 0.24);
    assert.ok(upgraded.player.moveSpeedMul > fresh.player.moveSpeedMul + 0.14);
    assert.ok(upgraded.player.pickupRadius > fresh.player.pickupRadius * 1.5);
    assert.equal(upgraded.player.rerollsLeft, 4);
    assert.equal(upgraded.player.revivalsLeft, 1);

    // Stack max Chrono Tome + max Arcane Haste + extra haste shrine -> still cannot breach 55% CDR cap!
    upgraded.player.shrineBlessings.chrono_pulse = 5;
    upgraded.player.shrineCooldownDelta = -0.4;
    grantPassiveToPlayer(upgraded, 'chrono_tome', 5);
    const minMul = 1 - 0.55;
    assert.ok(
      upgraded.player.cooldownMul >= minMul - 1e-9,
      `cooldownMul ${upgraded.player.cooldownMul} breached 55% CDR cap (${minMul})`,
    );
    assert.ok(BASE_HERO_STATS.maxWeaponSlots === 6);
  });

  it('triggers Death Defiance Revival once on fatal damage with 50% HP, 1.8s invuln, knockback, and revival cue', () => {
    const rng = createSeededRng(202);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, {
      ...DEFAULT_ARMORY_RANKS,
      death_defiance: 1,
    });
    assert.equal(state.player.revivalsLeft, 1);

    state.player.hp = 1;
    state.enemies.push(
      makeEnemy({
        id: 999,
        x: state.player.x + 2,
        y: state.player.y,
        hp: 200,
        maxHp: 200,
        contactDamage: 50,
      }),
    );

    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.mode, 'playing', 'Revival must keep run alive');
    assert.equal(state.player.revivalsLeft, 0);
    assert.equal(state.player.revivalsUsed, 1);
    assert.equal(state.player.hp, Math.round(state.player.maxHp * 0.5));
    assert.ok(state.player.invulnSec >= 1.75, `expected ~1.8s invuln, got ${state.player.invulnSec}`);
    assert.ok(state.audioCues.includes('revival'), 'must emit revival audio cue');
    assert.ok(state.revivalFlashSec > 0);
    assert.ok(state.hitStop.remainingSec >= 0.035 && state.hitStop.remainingSec <= 0.06, 'revival must trigger budgeted micro hit-stop');

    const surviving = state.enemies.find((e) => e.id === 999);
    if (surviving) {
      assert.ok(surviving.hp < 200, 'revival shockwave must damage nearby enemies');
      assert.ok(Math.hypot(surviving.kbVx, surviving.kbVy) > 100, 'revival shockwave must impart strong knockback velocity');
      for (let t = 0; t < 12; t += 1) {
        stepSim(state, makeIdleInput(), 1 / 60, rng);
      }
      assert.ok(Math.hypot(surviving.x - state.player.x, surviving.y - state.player.y) > 20, 'revival shockwave must fling enemy away');
    }

    // Second fatal hit with 0 revivals left must end the run
    state.hitStop.remainingSec = 0;
    state.player.invulnSec = 0;
    state.player.hp = 1;
    state.enemies[0]!.x = state.player.x + 1;
    state.enemies[0]!.y = state.player.y;
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.mode, 'gameover');
  });

  it('rerolls Level-Up perk offers into fresh non-duplicate cards and respects reroll count', () => {
    const rng = createSeededRng(303);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, {
      ...DEFAULT_ARMORY_RANKS,
      reroll_seal: 1,
    });
    assert.equal(state.player.rerollsLeft, 2);

    applyPlaytestCommand(state, { type: 'force_level_up' }, rng);
    assert.equal(state.mode, 'level_up');
    const firstIds = state.perkOffers.map((o) => o.id);
    assert.equal(firstIds.length, 3);

    const ok1 = rerollPerkOffers(state, rng);
    assert.equal(ok1, true);
    assert.equal(state.player.rerollsLeft, 1);
    const secondIds = state.perkOffers.map((o) => o.id);
    assert.equal(secondIds.length, 3);
    assert.equal(new Set(secondIds).size, 3, 'rerolled offers must be distinct');
    const overlap = secondIds.filter((id) => firstIds.includes(id));
    assert.equal(overlap.length, 0, 'reroll should avoid repeating the previous 3 cards when pool permits');

    assert.equal(rerollPerkOffers(state, rng), true);
    assert.equal(state.player.rerollsLeft, 0);
    assert.equal(rerollPerkOffers(state, rng), false, 'cannot reroll with 0 rerolls left');
  });
});

describe('Floor-loot cascades: XP slingshot, Vacuum Magnet, Freeze Clock, Gold Fever & Hit-Stop', () => {
  it('pulls 100% of floor XP gems across the entire arena via Vacuum Magnet within 2 seconds', () => {
    const rng = createSeededRng(404);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.gems = [];
    const farOffsets = [
      [620, 0],
      [-580, 260],
      [0, -640],
      [480, 480],
      [-710, -220],
    ] as const;
    for (let i = 0; i < farOffsets.length; i += 1) {
      const [ox, oy] = farOffsets[i]!;
      state.gems.push(makeGem(100 + i, state.player.x + ox, state.player.y + oy, 2));
    }

    const startXp = state.player.xp;
    triggerVacuumMagnet(state);
    assert.ok(state.gems.every((g) => g.magnetState === 'hop'), 'all arena gems must immediately engage the vacuum anticipation pop');

    for (let t = 0; t < 120; t += 1) {
      if (state.mode !== 'playing') break;
      stepSim(state, makeIdleInput(), 1 / 60, rng);
    }
    assert.equal(state.gems.length, 0, '100% of far arena gems must be vacuumed within 2.0s');
    assert.ok(state.player.xp > startXp || state.player.level > 1);
  });

  it('gives pickup-radius XP gems a snappy outward slingshot recoil hop before whipping inward', () => {
    const rng = createSeededRng(405);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.gems = [makeGem(1, state.player.x + 24, state.player.y - 4, 2)];
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.gems.length, 1);
    assert.equal(state.gems[0]!.magnetState, 'hop', 'gem entering pickup radius must begin outward slingshot hop');
    assert.ok(state.gems[0]!.x > state.player.x + 24, 'gem must recoil outward away from hero during anticipation hop');
    for (let t = 0; t < 30; t += 1) {
      if (state.mode !== 'playing' || (state.gems as readonly unknown[]).length === 0) break;
      stepSim(state, makeIdleInput(), 1 / 60, rng);
    }
    assert.equal((state.gems as readonly unknown[]).length, 0, 'slingshot gem must whip inward and collect');
  });

  it('freezes non-boss enemies for 5.5s with Freeze Clock while leaving bosses mobile', () => {
    const rng = createSeededRng(505);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.player.weapons = [];
    state.enemies = [
      makeEnemy({ id: 1, category: 'standard', x: 120, y: 0, hp: 200, maxHp: 200, speed: 60 }),
      makeEnemy({
        id: 2,
        category: 'boss',
        name: 'Hollow Warden',
        spriteKey: 'boss.hollow_warden',
        bossRole: 'stage_boss',
        isElite: true,
        radius: 18,
        x: 180,
        y: 0,
        hp: 1500,
        maxHp: 1500,
        speed: 55,
        knockbackRes: 0.9,
      }),
    ];

    triggerFreezeClock(state);
    assert.equal(state.wave.freezeClockSec, 5.5);

    const stdStartX = state.enemies[0]!.x;
    const bossStartX = state.enemies[1]!.x;
    for (let t = 0; t < 20; t += 1) {
      stepSim(state, makeIdleInput(), 1 / 60, rng);
    }
    assert.equal(state.enemies[0]!.x, stdStartX, 'non-boss enemy must stay frozen in place');
    assert.ok(state.enemies[1]!.x < bossStartX - 8, 'boss enemy must remain mobile during Freeze Clock');
  });

  it('activates 7s Gold Fever from 3-item chests and showers bonus gold on kills without triggering hit-stop on swarmers', () => {
    const rng = createSeededRng(606);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    openChestReveal(state, 'standard_late', 3, rng);
    assert.equal(state.goldFeverSec, 7);
    assert.deepEqual(state.audioCues, ['chest_3']);

    dismissChestReveal(state, rng);
    assert.ok(state.audioCues.includes('gold_fever'), 'dismissing 3-item chest must trigger gold_fever cue');

    triggerGoldFever(state);
    const goldBefore = state.gold;
    state.enemies = [
      makeEnemy({
        id: 77,
        category: 'swarmer',
        name: 'Ash Bat',
        spriteKey: 'enemy.ash_bat',
        x: state.player.x + 28,
        y: state.player.y,
        hp: 1,
        maxHp: 1,
        speed: 10,
        contactDamage: 4,
      }),
    ];
    state.player.weapons[0]!.cooldownSec = 0;

    let hitStopSeen = false;
    for (let t = 0; t < 15; t += 1) {
      stepSim(state, makeIdleInput(), 1 / 60, rng);
      if (state.hitStop.remainingSec > 0) hitStopSeen = true;
    }
    assert.equal(hitStopSeen, false, 'standard swarmer kills must NEVER trigger hit-stop');
    assert.ok(state.gold > goldBefore, 'Gold Fever kills must shower bonus gold into run gold');
    assert.ok(state.goldFeverCoinsEarned > 0);
  });

  it('common gold_pouch drops pay crisp bonus Gold + coin clink but never start GOLD FEVER! (chests only)', () => {
    const rng = createSeededRng(607);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.enemies = [];
    state.player.weapons = [];
    const dropPouch = (value: number): void => {
      state.pickups.push({
        id: state.nextEntityId++,
        prevX: state.player.x,
        prevY: state.player.y - 4,
        x: state.player.x,
        y: state.player.y - 4,
        kind: 'gold_pouch',
        spriteKey: 'pickup.gold_pouch',
        value,
        bobOffset: 0,
      });
    };

    dropPouch(10);
    const goldBefore = state.gold;
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.gold - goldBefore, 10, 'pouch pays its face value outside Fever');
    assert.equal(state.goldFeverSec, 0, 'a common pouch must NOT trigger Gold Fever');
    assert.ok(state.audioCues.includes('pickup_gold'), 'pouch still plays its coin clink');
    assert.ok(!state.audioCues.includes('gold_fever'));
    assert.equal(state.goldFeverCoinsEarned, 0);

    // A 3-item Treasure Chest is the jackpot that lights Fever; pouches grabbed during it pay double.
    openChestReveal(state, 'standard_late', 3, rng);
    dismissChestReveal(state, rng);
    assert.ok(state.goldFeverSec > 0, '3-item chest must start Gold Fever');
    const feverEarnedBefore = state.goldFeverCoinsEarned;
    const goldDuringFever = state.gold;
    dropPouch(10);
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.gold - goldDuringFever, 20, 'pouch pays x2 while a chest-earned Fever is live');
    assert.equal(state.goldFeverCoinsEarned - feverEarnedBefore, 20);
  });
});

function stepIdle(state: ReturnType<typeof startRun>, rng: ReturnType<typeof createSeededRng>, ticks: number): void {
  for (let t = 0; t < ticks; t += 1) {
    if (state.mode !== 'playing') break;
    stepSim(state, makeIdleInput(), 1 / 60, rng);
  }
}

function buildFullyMaxedLoadout(state: ReturnType<typeof startRun>): void {
  const weaponIds = (Object.keys(CORE_WEAPONS) as WeaponId[]).slice(0, BASE_HERO_STATS.maxWeaponSlots);
  for (const wid of weaponIds) {
    const slot = grantWeaponToPlayer(state, wid, 8);
    slot.level = 8;
    slot.evolvedId = CORE_WEAPONS[wid].evolutionId;
  }
  const passiveIds = (Object.keys(PASSIVE_RELICS) as PassiveId[]).slice(0, BASE_HERO_STATS.maxPassiveSlots);
  for (const pid of passiveIds) {
    grantPassiveToPlayer(state, pid, PASSIVE_RELICS[pid].maxLevel);
  }
}

describe('Codex Sniper Audit regressions', () => {
  it('multi-tab vault: banking 100 Gold in tab A then 50 Gold in a stale tab B leaves 150 Gold', () => {
    const storage = makeMemoryStorage();
    // Both tabs boot from the same empty save and cache their own copy of the vault.
    const tabA = loadMetaVault(storage);
    const tabB = loadMetaVault(storage);
    const run = { elapsedSec: 120, kills: 50, biomeId: 'ashwood_courtyard' as const, victory: false };

    const afterA = commitMetaVault(storage, tabA, (latest) => bankCompletedRun(latest, { ...run, goldEarned: 100 })).vault;
    assert.equal(afterA.gold, 100);
    // Tab B still holds its stale boot snapshot (gold 0) but must merge onto the persisted vault.
    const afterB = commitMetaVault(storage, tabB, (latest) =>
      bankCompletedRun(latest, { ...run, goldEarned: 50, elapsedSec: 300, kills: 20, victory: true }),
    ).vault;
    assert.equal(afterB.gold, 150, 'both tabs gold must be preserved');
    const persisted = loadMetaVault(storage);
    assert.equal(persisted.gold, 150);
    assert.equal(persisted.records.totalRuns, 2);
    assert.equal(persisted.records.bestTimeSec, 300);
    assert.equal(persisted.records.bestKills, 50);
    assert.deepEqual(persisted.records.clearedBiomes, ['ashwood_courtyard']);

    // Armory purchase from stale tab A spends against the latest 150 Gold, not its cached 100.
    const bought = commitMetaVault(storage, afterA, (latest) => purchaseArmoryUpgrade(latest, 'might').vault).vault;
    assert.equal(bought.gold, 150 - getNextArmoryUpgradeCost('might', 0)!);
    assert.equal(bought.records.totalRuns, 2, 'purchase must not roll back records banked by another tab');
    // Refund from stale tab B refunds what is actually owned in storage (no negative-gold / double-refund exploit).
    const refunded = commitMetaVault(storage, afterB, (latest) => refundAllArmoryUpgrades(latest).vault).vault;
    assert.equal(refunded.gold, 150);
    assert.deepEqual(refunded.ranks, DEFAULT_ARMORY_RANKS);
    const again = commitMetaVault(storage, afterB, (latest) => refundAllArmoryUpgrades(latest).vault).vault;
    assert.equal(again.gold, 150, 'second refund must be a no-op');

    // Storage unavailable: falls back to the in-memory cached vault.
    const offline = commitMetaVault(null, refunded, (latest) => grantMetaGold(latest, 5));
    assert.equal(offline.vault.gold, 155);
    assert.equal(offline.ok, false, 'no storage means nothing was saved: report it, never pretend');
    assert.equal(offline.error, 'storage_unavailable');
  });

  it('vault write failure (QuotaExceededError) on an existing save is reported truthfully and rolls back to the persisted vault', () => {
    const storage = makeMemoryStorage();
    let rejectWrites = false;
    const flaky: MetaVaultStorage = {
      getItem: (key) => storage.getItem(key),
      setItem: (key, value) => {
        if (rejectWrites) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        storage.setItem(key, value);
      },
    };

    // Existing save: 600 Gold + Might rank 1.
    const seeded = saveMetaVault(flaky, grantMetaGold(createDefaultMetaVault(), 600));
    assert.deepEqual([seeded.ok, seeded.error], [true, null]);
    const owned = commitMetaVault(flaky, seeded.vault, (latest) => purchaseArmoryUpgrade(latest, 'might').vault);
    assert.equal(owned.ok, true);
    const persistedRaw = storage.map.get(META_VAULT_STORAGE_KEY);
    const persistedGold = owned.vault.gold;

    rejectWrites = true;
    const tab = loadMetaVault(flaky);
    const run = { elapsedSec: 300, kills: 900, biomeId: 'ashwood_courtyard', victory: false } as const;

    // 1. Banking run Gold
    const banked = commitMetaVault(flaky, tab, (latest) => bankCompletedRun(latest, { ...run, goldEarned: 250 }));
    assert.equal(banked.ok, false, 'banking must not claim success when localStorage rejected the write');
    assert.equal(banked.error, 'quota_exceeded');
    assert.equal(banked.vault.gold, persistedGold, 'failed bank rolls back to the persisted Gold');
    assert.equal(banked.vault.records.totalRuns, 0);

    // 2. Buying an upgrade
    const bought = commitMetaVault(flaky, banked.vault, (latest) => purchaseArmoryUpgrade(latest, 'swiftness').vault);
    assert.equal(bought.ok, false);
    assert.equal(bought.error, 'quota_exceeded');
    assert.equal(bought.vault.ranks.swiftness, 0, 'unsaved purchase must not grant the rank');
    assert.equal(bought.vault.gold, persistedGold, 'unsaved purchase must not spend Gold');

    // 3. Refunding
    const refund = commitMetaVault(flaky, bought.vault, (latest) => refundAllArmoryUpgrades(latest).vault);
    assert.equal(refund.ok, false);
    assert.equal(refund.vault.ranks.might, 1, 'unsaved refund keeps the owned rank');
    assert.equal(refund.vault.gold, persistedGold);

    // 4. Direct save + untouched storage
    const direct = saveMetaVault(flaky, grantMetaGold(tab, 1));
    assert.deepEqual([direct.ok, direct.error], [false, 'quota_exceeded']);
    assert.equal(storage.map.get(META_VAULT_STORAGE_KEY), persistedRaw, 'the existing save is never corrupted');

    // No-op commits (nothing to write) stay ok even while storage is full.
    const noop = commitMetaVault(flaky, tab, (latest) => grantMetaGold(latest, 0));
    assert.equal(noop.ok, true);

    // Security / generic write errors are classified too.
    const blocked = saveMetaVault(
      { getItem: () => null, setItem: () => { throw new DOMException('denied', 'SecurityError'); } },
      tab,
    );
    assert.equal(blocked.error, 'storage_blocked');

    // Storage recovers: the very next commit persists for real.
    rejectWrites = false;
    const retried = commitMetaVault(flaky, refund.vault, (latest) => bankCompletedRun(latest, { ...run, goldEarned: 250 }));
    assert.deepEqual([retried.ok, retried.error], [true, null]);
    assert.equal(loadMetaVault(flaky).gold, persistedGold + 250);
  });

  it('fully maxed build: rerolls never repeat the identical supply set and never deal duplicate cards', () => {
    const rng = createSeededRng(707);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, { ...DEFAULT_ARMORY_RANKS, reroll_seal: 3 });
    buildFullyMaxedLoadout(state);
    applyPlaytestCommand(state, { type: 'force_level_up' }, rng);
    assert.equal(state.mode, 'level_up');
    const sets: string[][] = [state.perkOffers.map((o) => o.id)];
    for (let r = 0; r < 4; r += 1) {
      assert.equal(rerollPerkOffers(state, rng), true);
      sets.push(state.perkOffers.map((o) => o.id));
    }
    for (let i = 0; i < sets.length; i += 1) {
      const ids = sets[i]!;
      const titles = state.perkOffers.map((o) => o.title);
      assert.equal(ids.length, 3);
      assert.equal(new Set(ids).size, 3, `set ${i} has duplicate cards: ${ids.join(', ')}`);
      assert.equal(new Set(titles).size, 3, `duplicate titles: ${titles.join(', ')}`);
      if (i > 0) {
        assert.notDeepEqual([...ids].sort(), [...sets[i - 1]!].sort(), `reroll ${i} returned the identical set ${ids.join(', ')}`);
        assert.equal(ids.filter((id) => sets[i - 1]!.includes(id)).length, 0, 'supply reroll must avoid previous offers');
      }
    }
    // Every supply card applies cleanly.
    const goldBefore = state.gold;
    const hpBefore = (state.player.hp = 10);
    const supplyIdx = state.perkOffers.findIndex((o) => o.kind === 'gold_heal');
    assert.ok(supplyIdx >= 0);
    const chosen = state.perkOffers[supplyIdx]!;
    assert.equal(applyPerkChoice(state, supplyIdx, rng), true);
    assert.ok(state.gold > goldBefore || state.player.hp > hpBefore, `supply ${chosen.id} had no effect`);
  });

  it('rerolling a small pool of exactly 3 excluded offers still changes the hand', () => {
    const rng = createSeededRng(708);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, { ...DEFAULT_ARMORY_RANKS, reroll_seal: 3 });
    buildFullyMaxedLoadout(state);
    // Leave exactly three upgradeable cards in the pool.
    const ups = state.player.weapons.slice(0, 3);
    for (const slot of ups) slot.level = 7;
    applyPlaytestCommand(state, { type: 'force_level_up' }, rng);
    const first = state.perkOffers.map((o) => o.id).sort();
    assert.equal(rerollPerkOffers(state, rng), true);
    const second = state.perkOffers.map((o) => o.id).sort();
    assert.equal(new Set(second).size, 3);
    assert.notDeepEqual(second, first, 'reroll must never return the identical 3-card hand');
  });

  for (const distPx of [880, 2500]) {
    it(`Vacuum Magnet pulls a gem ${distPx} px away into a stationary hero within 2.0s (120 ticks) after an outward pop`, () => {
      const rng = createSeededRng(800 + distPx);
      const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
      state.player.weapons = [];
      state.enemies = [];
      state.gems = [
        makeGem(1, state.player.x + distPx, state.player.y - 4, 2),
        makeGem(2, state.player.x - distPx * 0.6, state.player.y - 4 + distPx * 0.8, 2),
      ];
      triggerVacuumMagnet(state);
      const d0 = Math.hypot(state.gems[0]!.x - state.player.x, state.gems[0]!.y - (state.player.y - 4));
      stepSim(state, makeIdleInput(), 1 / 60, rng);
      const d1 = Math.hypot(state.gems[0]!.x - state.player.x, state.gems[0]!.y - (state.player.y - 4));
      assert.ok(d1 > d0, `vacuum gems must pop outward first (d0=${d0.toFixed(1)} d1=${d1.toFixed(1)})`);
      let ticks = 1;
      while (state.gems.length > 0 && ticks < 120 && state.mode === 'playing') {
        stepSim(state, makeIdleInput(), 1 / 60, rng);
        ticks += 1;
      }
      assert.equal(state.gems.length, 0, `gems at ${distPx}px still on floor after ${ticks} ticks`);
      assert.ok(ticks <= 120);
    });
  }

  it('Freeze Clock locks overlapping frozen enemies at their exact coordinates (no crowd separation drift)', () => {
    const rng = createSeededRng(909);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.player.weapons = [];
    state.enemies = [
      makeEnemy({ id: 1, x: 120, y: 0, hp: 500, maxHp: 500 }),
      makeEnemy({ id: 2, x: 121, y: 0, hp: 500, maxHp: 500 }),
    ];
    triggerFreezeClock(state);
    stepIdle(state, rng, 30);
    assert.deepEqual(
      state.enemies.filter((e) => e.id === 1 || e.id === 2).map((e) => [e.id, e.x, e.y]),
      [
        [1, 120, 0],
        [2, 121, 0],
      ],
    );
  });

  it('Gold Fever awards bonus Gold for Rosary wipe kills', () => {
    const rng = createSeededRng(1001);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.enemies = [
      makeEnemy({ id: 1, x: state.player.x + 40, y: state.player.y }),
      makeEnemy({ id: 2, x: state.player.x - 40, y: state.player.y }),
    ];
    triggerGoldFever(state);
    const goldBefore = state.gold;
    const coinsBefore = state.goldFeverCoinsEarned;
    assert.equal(triggerRosaryWipe(state, rng), 2);
    assert.ok(state.gold >= goldBefore + 2, `rosary fever gold ${state.gold - goldBefore}`);
    assert.equal(state.goldFeverCoinsEarned - coinsBefore, state.gold - goldBefore);

    // Without Fever, Rosary awards no bonus gold.
    const calm = startRun('lantern_knight', createSeededRng(1001), 'ashwood_courtyard');
    calm.enemies = [makeEnemy({ id: 1, x: calm.player.x + 40, y: calm.player.y })];
    const calmGold = calm.gold;
    triggerRosaryWipe(calm, createSeededRng(5));
    assert.equal(calm.gold, calmGold);
  });

  it('Gold Fever awards bonus Gold for Death Defiance Revival shockwave kills', () => {
    const rng = createSeededRng(1002);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, { ...DEFAULT_ARMORY_RANKS, death_defiance: 1 });
    state.player.weapons = [];
    state.player.hp = 1;
    state.enemies = [
      makeEnemy({ id: 1, x: state.player.x + 2, y: state.player.y, hp: 10, maxHp: 10, contactDamage: 40 }),
      makeEnemy({ id: 2, x: state.player.x + 60, y: state.player.y, hp: 10, maxHp: 10 }),
    ];
    triggerGoldFever(state);
    const goldBefore = state.gold;
    const killsBefore = state.kills;
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.player.revivalsUsed, 1);
    const shockKills = state.kills - killsBefore;
    assert.ok(shockKills >= 2, `revival shockwave kills ${shockKills}`);
    assert.ok(state.gold >= goldBefore + shockKills, `revival fever gold ${state.gold - goldBefore}`);
  });

  it('caps every micro hit-stop at <= 55 ms (<= 3 fixed ticks) and resumes instantly after an evolution chest', () => {
    for (const ms of [HIT_STOP_ELITE_KILL_MS, HIT_STOP_BOSS_KILL_MS, HIT_STOP_ROSARY_MS, HIT_STOP_REVIVAL_MS, HIT_STOP_EVOLUTION_MS]) {
      assert.ok(ms >= 35 && ms <= 55, `hit-stop ${ms}ms outside 35-55ms`);
    }
    assert.ok(HIT_STOP_MAX_MS <= 55);

    // Rosary: count frozen ticks.
    const rng = createSeededRng(1101);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard');
    state.enemies = [makeEnemy({ id: 1, x: state.player.x + 30, y: state.player.y })];
    triggerRosaryWipe(state, rng);
    assert.ok(state.hitStop.remainingSec > 0 && state.hitStop.remainingSec <= 0.055 + 1e-9);
    let frozenTicks = 0;
    while (frozenTicks < 20) {
      const before = state.elapsedSec;
      stepSim(state, makeIdleInput(), 1 / 60, rng);
      if (state.elapsedSec !== before) break;
      frozenTicks += 1;
    }
    assert.ok(frozenTicks >= 2 && frozenTicks <= 3, `rosary froze the sim for ${frozenTicks} ticks`);

    // Evolution chest: hit-stop is budgeted and does not leak past the chest modal.
    const evoRng = createSeededRng(1102);
    const evo = startRun('lantern_knight', evoRng, 'ashwood_courtyard');
    applyPlaytestCommand(evo, { type: 'max_weapon_and_relic', weaponId: 'arc_whip' }, evoRng);
    evo.hitStop.remainingSec = 0;
    evo.hitStop.cooldownSec = 0;
    evo.hitStop.windowUsedMs = 0;
    const reveal = openChestReveal(evo, 'standard_late', 1, evoRng);
    assert.ok(reveal.rewards.some((r) => r.isEvolution), 'chest must evolve the maxed weapon');
    assert.ok(evo.hitStop.remainingSec <= 0.055 + 1e-9, `evolution queued ${evo.hitStop.remainingSec * 1000}ms`);
    assert.equal(evo.mode, 'chest');
    assert.equal(dismissChestReveal(evo, evoRng), true);
    assert.equal(evo.mode, 'playing');
    assert.equal(evo.hitStop.remainingSec, 0, 'hit-stop must not leak past the chest modal');
    const t0 = evo.elapsedSec;
    stepSim(evo, makeIdleInput(), 1 / 60, evoRng);
    assert.ok(evo.elapsedSec > t0, 'live sim must resume on the very first tick after closing the chest');
  });

  it('0-rank Armory is perfectly neutral: default ranks and no ranks produce identical fresh runs', () => {
    for (const heroId of ['lantern_knight', 'dusk_gunslinger', 'plague_alchemist', 'hollow_reaper'] as const) {
      const a = startRun(heroId, createSeededRng(77), 'ashwood_courtyard', 640, 360);
      const b = startRun(heroId, createSeededRng(77), 'ashwood_courtyard', 640, 360, DEFAULT_ARMORY_RANKS);
      assert.deepEqual(a.player, b.player);
      assert.equal(a.player.metaArmor, 0);
      assert.equal(a.player.revivalsLeft, 0);
      assert.equal(a.player.cooldownMul, BASE_HERO_STATS.cooldownMul);
      const ra = createSeededRng(77);
      const rb = createSeededRng(77);
      const sa = startRun(heroId, ra, 'ashwood_courtyard', 640, 360);
      const sb = startRun(heroId, rb, 'ashwood_courtyard', 640, 360, DEFAULT_ARMORY_RANKS);
      for (let t = 0; t < 600; t += 1) {
        stepSim(sa, makeIdleInput(), 1 / 60, ra);
        stepSim(sb, makeIdleInput(), 1 / 60, rb);
      }
      assert.equal(sa.lastStateHash, sb.lastStateHash);
    }
  });

  it('Freeze Clock locks non-boss statues in place, banks weapon knockback for thaw, and fully suspends archer arrows (seed 10001)', () => {
    const rng = createSeededRng(10001);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, DEFAULT_ARMORY_RANKS);
    const statue = makeEnemy({
      id: 5001,
      x: state.player.x + 32,
      y: state.player.y,
      hp: 500,
      maxHp: 500,
      knockbackRes: 0,
      kbVx: 140,
      kbVy: -45,
    });
    state.enemies = [statue];
    state.enemyProjectiles = [
      {
        id: 5002,
        prevX: 90,
        prevY: 40,
        x: 90,
        y: 40,
        vx: -118,
        vy: 0,
        angle: Math.PI,
        radius: 3,
        damage: 8,
        ageSec: 0,
        lifetimeSec: 2.6,
      },
    ];

    triggerFreezeClock(state, rng, 5.5);
    // Pre-existing slide is banked, not destroyed: the statue resumes it when time restarts.
    assert.equal(statue.kbVx, 140);
    assert.equal(statue.kbVy, -45);

    const startX = statue.x;
    const startY = statue.y;
    let hitsLanded = 0;
    let lastHp = statue.hp;
    let sawVisualRecoil = false;
    // 3.0s frozen: longer than the 2.6s arrow lifetime, so a decaying-lifetime arrow would have vanished mid-air.
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, makeIdleInput(), 1 / 60, rng);
      if (statue.hp < lastHp) {
        hitsLanded += 1;
        lastHp = statue.hp;
      }
      if (Math.hypot(statue.recoilX, statue.recoilY) > 0.1) {
        sawVisualRecoil = true;
      }
      assert.equal(statue.x, startX, `frozen statue slid on X at tick ${t}: ${statue.x} !== ${startX}`);
      assert.equal(statue.y, startY, `frozen statue slid on Y at tick ${t}: ${statue.y} !== ${startY}`);
      assert.ok(Math.hypot(statue.kbVx, statue.kbVy) <= MAX_KNOCKBACK_SPEED_PX + 1e-9, 'banked knockback stays clamped');
    }
    assert.ok(state.wave.freezeClockSec > 0, 'Freeze Clock must still be running for the suspension assertions');
    assert.ok(hitsLanded >= 1, `expected Arc Whip to strike frozen statue, got ${hitsLanded} hits`);
    assert.equal(sawVisualRecoil, true, 'striking frozen statue must still trigger tactile visual recoil rattle');
    assert.ok(statue.kbVx > 0, `Arc Whip knockback must be banked on the statue (kbVx=${statue.kbVx})`);

    const arrow = state.enemyProjectiles.find((ep) => ep.id === 5002);
    assert.ok(arrow, 'suspended archer arrow must not expire mid-air while Freeze Clock is active');
    assert.equal(arrow.x, 90, 'archer arrow must remain suspended mid-air during Freeze Clock');
    assert.equal(arrow.y, 40);
    assert.equal(arrow.ageSec, 0, 'arrow lifetime must be paused (no ageSec decay) while frozen');

    // Thaw: statue releases its banked impulse (slides away from the hero) and the arrow resumes flight.
    state.wave.freezeClockSec = 0;
    statue.freezeSec = 0;
    state.player.weapons = [];
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.ok(statue.x > startX, `banked knockback must release on thaw (x ${statue.x} vs ${startX})`);
    const flying = state.enemyProjectiles.find((ep) => ep.id === 5002);
    assert.ok(flying && flying.x < 90 && flying.ageSec > 0, 'arrow resumes flight and ageing once time restarts');
  });

  it('Death Defiance Revival ends cleanly on second lethal hit after hit-stop and invuln expire (seed 10005)', () => {
    const rng = createSeededRng(10005);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, {
      ...DEFAULT_ARMORY_RANKS,
      death_defiance: 1,
    });
    state.player.weapons = [];
    state.player.hp = 5;
    state.enemies = [
      makeEnemy({ id: 99999, x: state.player.x, y: state.player.y, hp: 500, maxHp: 500, contactDamage: 30 }),
    ];
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.mode, 'playing');
    assert.equal(state.player.revivalsLeft, 0);
    assert.equal(state.player.revivalsUsed, 1);
    assert.ok(state.hitStop.remainingSec > 0);

    // Let revival hit-stop finish naturally (<= 4 ticks), then clear invuln & place lethal contact
    for (let t = 0; t < 4 && state.hitStop.remainingSec > 0; t += 1) {
      stepSim(state, makeIdleInput(), 1 / 60, rng);
    }
    assert.equal(state.hitStop.remainingSec, 0);
    state.player.invulnSec = 0;
    state.player.hp = 1;
    state.enemies = [
      makeEnemy({ id: 99998, x: state.player.x, y: state.player.y, hp: 500, maxHp: 500, contactDamage: 50 }),
    ];
    stepSim(state, makeIdleInput(), 1 / 60, rng);
    assert.equal(state.mode, 'gameover');
    assert.equal(state.player.hp, 0);
  });
});
