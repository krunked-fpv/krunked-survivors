/**
 * Clean-Room Gameplay & Juice Math Oracle (Wave 0 Frozen Contract).
 *
 * All identifiers, weapon/relic titles, evolutions, and enemy tiers are 100%
 * original. Numeric curves preserve survivor-horde pacing ratios calibrated to
 * our unified 480x270 (1x pixel grid, 0.375x of 1280x720) logical space.
 *
 * Conventions:
 * - `pierce: -1` indicates infinite penetration / full-sweep hitbox coverage.
 * - `knockbackResistance` is normalized to `[0, 1]` (`0` = full knockback, `1` = immune).
 * - `frost_nova` is normalized to a full 8-level curve with 1:1 passive evolution pairing
 *   (`prism_lens` -> `absolute_zero`) for uniform progression UI handling.
 * - `lodestone_ring` preserves compounding multipliers `[0.5, 0.33, 0.25, 0.2, 0.33]`
 *   yielding clean total pickup radii of `1.5x, 2.0x, 2.5x, 3.0x, 4.0x`.
 * - Each entry in `EVOLVED_WEAPONS` stores its unlock baseline at `levels[0]`
 *   (aliased as `stats` for single-tier compatibility) followed by deterministic
 *   clean-room mastery curve points across levels 1–8 for uniform scaling.
 */

/** Recursively applies `Object.freeze` to lock runtime contracts against mutation. */
export function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

export type EnemyArchetype = 'swarmer' | 'standard' | 'heavy_elite' | 'mini_boss' | 'apex_warden';

export type BossRole = 'field_elite' | 'heavy_warden' | 'stage_boss' | 'overtime_warden';

export type SwarmEventKind = 'swarm_rush' | 'ring_encirclement' | 'timed_surge';

export type ChestProfileId =
  | 'tutorial_m01'
  | 'early_elite'
  | 'early_boss'
  | 'mid_elite'
  | 'mid_boss_pre_evo'
  | 'standard_late';

export type ChestItemCount = 1 | 3 | 5;

export interface SwarmEventSpec {
  readonly kind: SwarmEventKind;
  readonly delayMs: number;
  readonly durationMs: number;
  readonly repeat: number;
  readonly chancePct: number;
}

export interface BossSpawnSpec {
  readonly role: BossRole;
  readonly baseHpUnits: number;
  readonly scalesWithPlayerLevel: boolean;
  readonly speedRefUnits: number;
  readonly logicalSpeedPxPerSec: number;
  readonly contactDamage: number;
  readonly knockbackResistance: number;
  readonly knockbackImmune: boolean;
  readonly xpReward: number;
  readonly scaleMul: number;
}

export interface WaveMinuteSpec {
  readonly minute: number;
  readonly timestampSec: number;
  readonly spawnIntervalMs: number;
  readonly minActiveCap: number;
  readonly maxActiveCap: number;
  readonly avgBaseHpUnits: number;
  readonly avgBaseHpPoints: number;
  readonly speedRefUnits: number;
  readonly logicalSpeedPxPerSec: number;
  readonly contactDamage: number;
  readonly knockbackResistance: number;
  readonly avgXpReward: number;
  readonly archetypeMix: readonly EnemyArchetype[];
  readonly swarmEvents: readonly SwarmEventSpec[];
  readonly elitesAndBosses: readonly BossSpawnSpec[];
  readonly chestProfileId: ChestProfileId | null;
}

export type WeaponId =
  | 'arc_whip'
  | 'homing_bolt'
  | 'orbit_blades'
  | 'boomerang_cleaver'
  | 'storm_strike'
  | 'frost_nova'
  | 'ward_aura'
  | 'cinder_trail';

export type PassiveId =
  | 'vital_vessel'
  | 'chrono_tome'
  | 'stasis_coil'
  | 'gilded_die'
  | 'echo_prism'
  | 'prism_lens'
  | 'ember_heart'
  | 'lodestone_ring';

export type EvolutionId =
  | 'crimson_lash'
  | 'starfall_barrage'
  | 'aegis_gyre'
  | 'eclipse_disc'
  | 'tempest_spire'
  | 'absolute_zero'
  | 'sanctum_pulse'
  | 'inferno_wake';

export type WeaponDeliveryPattern =
  | 'horizontal_slash'
  | 'nearest_projectile'
  | 'orbital_ring'
  | 'returning_boomerang'
  | 'random_sky_strike'
  | 'sweeping_freeze_pulse'
  | 'proximity_aura'
  | 'lobbed_ground_zone';

export type PassiveStatKey =
  | 'maxHp'
  | 'cooldown'
  | 'duration'
  | 'luck'
  | 'amount'
  | 'area'
  | 'regen'
  | 'magnet';

export type PassiveStackMode = 'additive' | 'multiplicative';

export interface WeaponLevelCurvePoint {
  readonly level: number;
  readonly powerUnits: number;
  readonly damage: number;
  readonly cooldownMs: number;
  readonly repeatIntervalMs: number;
  readonly hitboxDelayMs: number;
  readonly amount: number;
  readonly areaMul: number;
  readonly speedMul: number;
  readonly pierce: number;
  readonly durationMs: number;
  readonly knockback: number;
  readonly freezeDurationMs: number;
}

export interface CoreWeaponSpec {
  readonly id: WeaponId;
  readonly name: string;
  readonly delivery: WeaponDeliveryPattern;
  readonly rarityWeight: number;
  readonly poolLimit: number;
  readonly critChance: number;
  readonly critMultiplier: number;
  readonly pairedPassiveId: PassiveId;
  readonly evolutionId: EvolutionId;
  readonly levels: readonly WeaponLevelCurvePoint[];
}

export interface PassiveRelicSpec {
  readonly id: PassiveId;
  readonly name: string;
  readonly stat: PassiveStatKey;
  readonly stackMode: PassiveStackMode;
  readonly maxLevel: number;
  readonly rarityWeight: number;
  readonly perLevelDeltas: readonly number[];
}

export interface EvolutionTraitFlags {
  readonly lifestealPerProc: number;
  readonly continuousOrbit: boolean;
  readonly followsPlayer: boolean;
  readonly doubleStrikeDelayMs: number;
  readonly shatterHpRatio: number;
}

export interface EvolvedWeaponSpec {
  readonly id: EvolutionId;
  readonly name: string;
  readonly baseWeaponId: WeaponId;
  readonly requiresPassiveId: PassiveId;
  readonly poolLimit: number;
  readonly critChance: number;
  readonly critMultiplier: number;
  /** Unlock baseline stats (identical to `levels[0]`). */
  readonly stats: WeaponLevelCurvePoint;
  /** Cumulative level 1–8 cooldown, amount, area, speed, pierce, duration, and knockback curve. */
  readonly levels: readonly WeaponLevelCurvePoint[];
  readonly traits: EvolutionTraitFlags;
}

export interface XpGemTierSpec {
  readonly tier: 'shard' | 'diamond' | 'prism' | 'vault_cluster';
  readonly minXp: number;
  readonly defaultXp: number;
  readonly maxXp: number | null;
  readonly spriteSizePx: 16;
  readonly paletteToken: 'xpShard' | 'xpDiamond' | 'xpPrism' | 'xpVault';
}

export interface ChestJackpotTierSpec {
  readonly id: ChestProfileId;
  readonly oneItemBaseWeight: number;
  readonly threeItemChancePct: number;
  readonly fiveItemChancePct: number;
  readonly canEvolve: boolean;
  readonly earliestMinute: number;
}

export const UNIT_SCALE = deepFreeze({
  hpUnitToPoints: 10,
  powerUnitToDamage: 10,
  stageTimeLimitSec: 1800,
  stagePlayerSpeedMul: 1.1,
  stageEnemySpeedMul: 1.1,
  refSpeedToLogicalPxMul: 0.375,
  startingSpawns: 10,
  globalActiveEnemyCap: 300,
  inverseHpGrowthPerMinute: 0.05,
  inverseSpeedGrowthPerMinute: 0.005,
});

export const BASE_HERO_STATS = deepFreeze({
  maxHp: 100,
  vanguardMaxHp: 120,
  baseArmor: 0,
  baseRegenPerSec: 0,
  moveSpeedRefUnits: 138,
  moveSpeedLogicalPxPerSec: 56.9,
  moveSpeedMul: 1,
  mightMul: 1,
  cooldownMul: 1,
  areaMul: 1,
  projectileSpeedMul: 1,
  durationMul: 1,
  bonusAmount: 0,
  luckMul: 1,
  growthMul: 1,
  greedMul: 1,
  curseMul: 1,
  pickupRadiusLogicalPx: 30,
  contactInvulnMs: 180,
  hitboxRadiusLogicalPx: 6,
  maxWeaponSlots: 6,
  maxPassiveSlots: 6,
});

export const DESTRUCTIBLE_SPAWN_ORACLE = deepFreeze({
  intervalMs: 1000,
  baseChancePct: 10,
  maxChancePct: 50,
  maxActive: 10,
});

export const CHEST_JACKPOT_PROFILES: Readonly<Record<ChestProfileId, ChestJackpotTierSpec>> =
  deepFreeze({
    tutorial_m01: {
      id: 'tutorial_m01',
      oneItemBaseWeight: 30,
      threeItemChancePct: 0,
      fiveItemChancePct: 0,
      canEvolve: true,
      earliestMinute: 1,
    },
    early_elite: {
      id: 'early_elite',
      oneItemBaseWeight: 40,
      threeItemChancePct: 5,
      fiveItemChancePct: 0,
      canEvolve: false,
      earliestMinute: 3,
    },
    early_boss: {
      id: 'early_boss',
      oneItemBaseWeight: 100,
      threeItemChancePct: 5,
      fiveItemChancePct: 1,
      canEvolve: false,
      earliestMinute: 5,
    },
    mid_boss_pre_evo: {
      id: 'mid_boss_pre_evo',
      oneItemBaseWeight: 50,
      threeItemChancePct: 10,
      fiveItemChancePct: 3,
      canEvolve: true,
      earliestMinute: 7,
    },
    mid_elite: {
      id: 'mid_elite',
      oneItemBaseWeight: 50,
      threeItemChancePct: 5,
      fiveItemChancePct: 1,
      canEvolve: true,
      earliestMinute: 12,
    },
    standard_late: {
      id: 'standard_late',
      oneItemBaseWeight: 100,
      threeItemChancePct: 10,
      fiveItemChancePct: 3,
      canEvolve: true,
      earliestMinute: 10,
    },
  });

/** Minute-by-minute (0..30) stage wave pacing timeline extracted cleanly from reference ratios. */
export const WAVE_TIMELINE: readonly WaveMinuteSpec[] = deepFreeze([
  { minute: 0, timestampSec: 0, spawnIntervalMs: 1000, minActiveCap: 15, maxActiveCap: 30, avgBaseHpUnits: 0.5, avgBaseHpPoints: 5, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 5, knockbackResistance: 0, avgXpReward: 1, archetypeMix: ['swarmer'], swarmEvents: [], elitesAndBosses: [], chestProfileId: null },
  { minute: 1, timestampSec: 60, spawnIntervalMs: 1000, minActiveCap: 30, maxActiveCap: 38, avgBaseHpUnits: 0.55, avgBaseHpPoints: 5.5, speedRefUnits: 120, logicalSpeedPxPerSec: 49.5, contactDamage: 7.5, knockbackResistance: 0.1, avgXpReward: 1, archetypeMix: ['standard', 'swarmer'], swarmEvents: [], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'tutorial_m01' },
  { minute: 2, timestampSec: 120, spawnIntervalMs: 500, minActiveCap: 50, maxActiveCap: 62, avgBaseHpUnits: 0.37, avgBaseHpPoints: 3.7, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 5, knockbackResistance: 0, avgXpReward: 1, archetypeMix: ['swarmer'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 5000, durationMs: 0, repeat: 2, chancePct: 100 }], elitesAndBosses: [], chestProfileId: null },
  { minute: 3, timestampSec: 180, spawnIntervalMs: 250, minActiveCap: 40, maxActiveCap: 50, avgBaseHpUnits: 1.5, avgBaseHpPoints: 15, speedRefUnits: 100, logicalSpeedPxPerSec: 41.25, contactDamage: 10, knockbackResistance: 0, avgXpReward: 2, archetypeMix: ['standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 5000, durationMs: 0, repeat: 1, chancePct: 10 }], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'early_elite' },
  { minute: 4, timestampSec: 240, spawnIntervalMs: 500, minActiveCap: 30, maxActiveCap: 38, avgBaseHpUnits: 1.25, avgBaseHpPoints: 12.5, speedRefUnits: 150, logicalSpeedPxPerSec: 61.88, contactDamage: 7.5, knockbackResistance: 0.5, avgXpReward: 1.75, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 5000, durationMs: 0, repeat: 1, chancePct: 10 }], elitesAndBosses: [], chestProfileId: null },
  { minute: 5, timestampSec: 300, spawnIntervalMs: 1000, minActiveCap: 10, maxActiveCap: 30, avgBaseHpUnits: 15, avgBaseHpPoints: 150, speedRefUnits: 100, logicalSpeedPxPerSec: 41.25, contactDamage: 10, knockbackResistance: 0.7, avgXpReward: 2.5, archetypeMix: ['heavy_elite'], swarmEvents: [{ kind: 'ring_encirclement', delayMs: 0, durationMs: 30000, repeat: 0, chancePct: 0 }], elitesAndBosses: [{ role: 'heavy_warden', baseHpUnits: 50, scalesWithPlayerLevel: false, speedRefUnits: 80, logicalSpeedPxPerSec: 33, contactDamage: 20, knockbackResistance: 1, knockbackImmune: true, xpReward: 3, scaleMul: 1 }], chestProfileId: 'early_boss' },
  { minute: 6, timestampSec: 360, spawnIntervalMs: 500, minActiveCap: 20, maxActiveCap: 30, avgBaseHpUnits: 8, avgBaseHpPoints: 80, speedRefUnits: 100, logicalSpeedPxPerSec: 41.25, contactDamage: 10, knockbackResistance: 0.45, avgXpReward: 1.75, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 5000, durationMs: 0, repeat: 1, chancePct: 10 }], elitesAndBosses: [], chestProfileId: null },
  { minute: 7, timestampSec: 420, spawnIntervalMs: 500, minActiveCap: 80, maxActiveCap: 100, avgBaseHpUnits: 2.67, avgBaseHpPoints: 26.7, speedRefUnits: 126.7, logicalSpeedPxPerSec: 52.26, contactDamage: 6.7, knockbackResistance: 0.233, avgXpReward: 1.5, archetypeMix: ['standard', 'swarmer'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 5000, durationMs: 0, repeat: 5, chancePct: 80 }], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'mid_boss_pre_evo' },
  { minute: 8, timestampSec: 480, spawnIntervalMs: 1500, minActiveCap: 100, maxActiveCap: 125, avgBaseHpUnits: 1, avgBaseHpPoints: 10, speedRefUnits: 100, logicalSpeedPxPerSec: 41.25, contactDamage: 10, knockbackResistance: 0.2, avgXpReward: 1, archetypeMix: ['standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 15000, durationMs: 0, repeat: 2, chancePct: 80 }], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 27, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0.9, knockbackImmune: false, xpReward: 2.5, scaleMul: 1 }], chestProfileId: null },
  { minute: 9, timestampSec: 540, spawnIntervalMs: 500, minActiveCap: 30, maxActiveCap: 38, avgBaseHpUnits: 14, avgBaseHpPoints: 140, speedRefUnits: 120, logicalSpeedPxPerSec: 49.5, contactDamage: 10, knockbackResistance: 0.55, avgXpReward: 1.75, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 15000, durationMs: 0, repeat: 2, chancePct: 70 }], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'mid_boss_pre_evo' },
  { minute: 10, timestampSec: 600, spawnIntervalMs: 500, minActiveCap: 10, maxActiveCap: 30, avgBaseHpUnits: 11, avgBaseHpPoints: 110, speedRefUnits: 100, logicalSpeedPxPerSec: 41.25, contactDamage: 10, knockbackResistance: 0.7, avgXpReward: 2.5, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [{ kind: 'ring_encirclement', delayMs: 0, durationMs: 0, repeat: 0, chancePct: 100 }], elitesAndBosses: [{ role: 'stage_boss', baseHpUnits: 15, scalesWithPlayerLevel: true, speedRefUnits: 160, logicalSpeedPxPerSec: 66, contactDamage: 20, knockbackResistance: 1, knockbackImmune: true, xpReward: 50, scaleMul: 1.5 }], chestProfileId: 'standard_late' },
  { minute: 11, timestampSec: 660, spawnIntervalMs: 100, minActiveCap: 300, maxActiveCap: 300, avgBaseHpUnits: 1.5, avgBaseHpPoints: 15, speedRefUnits: 100, logicalSpeedPxPerSec: 41.25, contactDamage: 10, knockbackResistance: 0, avgXpReward: 2, archetypeMix: ['standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 5000, durationMs: 0, repeat: 1, chancePct: 10 }], elitesAndBosses: [], chestProfileId: null },
  { minute: 12, timestampSec: 720, spawnIntervalMs: 250, minActiveCap: 20, maxActiveCap: 30, avgBaseHpUnits: 6.83, avgBaseHpPoints: 68.3, speedRefUnits: 143.3, logicalSpeedPxPerSec: 59.11, contactDamage: 9.7, knockbackResistance: 0.4, avgXpReward: 1.83, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 5000, durationMs: 0, repeat: 1, chancePct: 10 }], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'mid_elite' },
  { minute: 13, timestampSec: 780, spawnIntervalMs: 500, minActiveCap: 150, maxActiveCap: 188, avgBaseHpUnits: 6.67, avgBaseHpPoints: 66.7, speedRefUnits: 176.7, logicalSpeedPxPerSec: 72.89, contactDamage: 8, knockbackResistance: 0.733, avgXpReward: 1.67, archetypeMix: ['heavy_elite'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 1200, durationMs: 0, repeat: 20, chancePct: 70 }, { kind: 'swarm_rush', delayMs: 2300, durationMs: 0, repeat: 20, chancePct: 70 }], elitesAndBosses: [], chestProfileId: null },
  { minute: 14, timestampSec: 840, spawnIntervalMs: 100, minActiveCap: 20, maxActiveCap: 30, avgBaseHpUnits: 22.5, avgBaseHpPoints: 225, speedRefUnits: 135, logicalSpeedPxPerSec: 55.69, contactDamage: 12, knockbackResistance: 0.55, avgXpReward: 2.25, archetypeMix: ['heavy_elite'], swarmEvents: [], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'standard_late' },
  { minute: 15, timestampSec: 900, spawnIntervalMs: 100, minActiveCap: 100, maxActiveCap: 125, avgBaseHpUnits: 20, avgBaseHpPoints: 200, speedRefUnits: 123.3, logicalSpeedPxPerSec: 50.86, contactDamage: 11.3, knockbackResistance: 0.6, avgXpReward: 2.33, archetypeMix: ['heavy_elite'], swarmEvents: [{ kind: 'ring_encirclement', delayMs: 0, durationMs: 0, repeat: 0, chancePct: 80 }], elitesAndBosses: [{ role: 'stage_boss', baseHpUnits: 20, scalesWithPlayerLevel: true, speedRefUnits: 130, logicalSpeedPxPerSec: 53.62, contactDamage: 20, knockbackResistance: 0.9, knockbackImmune: false, xpReward: 30, scaleMul: 1.5 }], chestProfileId: 'standard_late' },
  { minute: 16, timestampSec: 960, spawnIntervalMs: 100, minActiveCap: 100, maxActiveCap: 125, avgBaseHpUnits: 24, avgBaseHpPoints: 240, speedRefUnits: 93.3, logicalSpeedPxPerSec: 38.49, contactDamage: 13.3, knockbackResistance: 0.8, avgXpReward: 2.67, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'mid_elite' },
  { minute: 17, timestampSec: 1020, spawnIntervalMs: 1000, minActiveCap: 20, maxActiveCap: 30, avgBaseHpUnits: 50, avgBaseHpPoints: 500, speedRefUnits: 80, logicalSpeedPxPerSec: 33, contactDamage: 20, knockbackResistance: 1, avgXpReward: 3, archetypeMix: ['heavy_elite'], swarmEvents: [], elitesAndBosses: [], chestProfileId: null },
  { minute: 18, timestampSec: 1080, spawnIntervalMs: 500, minActiveCap: 60, maxActiveCap: 75, avgBaseHpUnits: 28.5, avgBaseHpPoints: 285, speedRefUnits: 90, logicalSpeedPxPerSec: 37.13, contactDamage: 15, knockbackResistance: 0.85, avgXpReward: 2.75, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'standard_late' },
  { minute: 19, timestampSec: 1140, spawnIntervalMs: 500, minActiveCap: 100, maxActiveCap: 125, avgBaseHpUnits: 28.5, avgBaseHpPoints: 285, speedRefUnits: 90, logicalSpeedPxPerSec: 37.13, contactDamage: 15, knockbackResistance: 0.85, avgXpReward: 2.75, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [], elitesAndBosses: [], chestProfileId: null },
  { minute: 20, timestampSec: 1200, spawnIntervalMs: 100, minActiveCap: 100, maxActiveCap: 125, avgBaseHpUnits: 30.67, avgBaseHpPoints: 306.7, speedRefUnits: 106.7, logicalSpeedPxPerSec: 44.01, contactDamage: 13.3, knockbackResistance: 0.867, avgXpReward: 2.67, archetypeMix: ['heavy_elite'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 1200, durationMs: 0, repeat: 20, chancePct: 70 }, { kind: 'swarm_rush', delayMs: 2300, durationMs: 0, repeat: 20, chancePct: 70 }], elitesAndBosses: [{ role: 'stage_boss', baseHpUnits: 25, scalesWithPlayerLevel: true, speedRefUnits: 80, logicalSpeedPxPerSec: 33, contactDamage: 20, knockbackResistance: 1, knockbackImmune: true, xpReward: 25, scaleMul: 1.5 }], chestProfileId: 'standard_late' },
  { minute: 21, timestampSec: 1260, spawnIntervalMs: 100, minActiveCap: 300, maxActiveCap: 300, avgBaseHpUnits: 3, avgBaseHpPoints: 30, speedRefUnits: 20, logicalSpeedPxPerSec: 8.25, contactDamage: 1, knockbackResistance: 0, avgXpReward: 2, archetypeMix: ['standard'], swarmEvents: [], elitesAndBosses: [{ role: 'heavy_warden', baseHpUnits: 50, scalesWithPlayerLevel: false, speedRefUnits: 80, logicalSpeedPxPerSec: 33, contactDamage: 20, knockbackResistance: 1, knockbackImmune: true, xpReward: 3, scaleMul: 1 }], chestProfileId: null },
  { minute: 22, timestampSec: 1320, spawnIntervalMs: 100, minActiveCap: 200, maxActiveCap: 250, avgBaseHpUnits: 26.5, avgBaseHpPoints: 265, speedRefUnits: 50, logicalSpeedPxPerSec: 20.63, contactDamage: 10.5, knockbackResistance: 0.5, avgXpReward: 2.5, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'standard_late' },
  { minute: 23, timestampSec: 1380, spawnIntervalMs: 100, minActiveCap: 300, maxActiveCap: 300, avgBaseHpUnits: 26.5, avgBaseHpPoints: 265, speedRefUnits: 50, logicalSpeedPxPerSec: 20.63, contactDamage: 10.5, knockbackResistance: 0.5, avgXpReward: 2.5, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'standard_late' },
  { minute: 24, timestampSec: 1440, spawnIntervalMs: 100, minActiveCap: 300, maxActiveCap: 300, avgBaseHpUnits: 26.5, avgBaseHpPoints: 265, speedRefUnits: 50, logicalSpeedPxPerSec: 20.63, contactDamage: 10.5, knockbackResistance: 0.5, avgXpReward: 2.5, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [], elitesAndBosses: [{ role: 'heavy_warden', baseHpUnits: 50, scalesWithPlayerLevel: false, speedRefUnits: 80, logicalSpeedPxPerSec: 33, contactDamage: 20, knockbackResistance: 1, knockbackImmune: true, xpReward: 3, scaleMul: 1 }], chestProfileId: null },
  { minute: 25, timestampSec: 1500, spawnIntervalMs: 100, minActiveCap: 100, maxActiveCap: 125, avgBaseHpUnits: 50, avgBaseHpPoints: 500, speedRefUnits: 80, logicalSpeedPxPerSec: 33, contactDamage: 20, knockbackResistance: 1, avgXpReward: 3, archetypeMix: ['heavy_elite'], swarmEvents: [{ kind: 'ring_encirclement', delayMs: 10000, durationMs: 10000, repeat: 5, chancePct: 100 }], elitesAndBosses: [{ role: 'stage_boss', baseHpUnits: 15, scalesWithPlayerLevel: true, speedRefUnits: 160, logicalSpeedPxPerSec: 66, contactDamage: 30, knockbackResistance: 1, knockbackImmune: true, xpReward: 50, scaleMul: 1.5 }], chestProfileId: 'standard_late' },
  { minute: 26, timestampSec: 1560, spawnIntervalMs: 100, minActiveCap: 150, maxActiveCap: 188, avgBaseHpUnits: 26.5, avgBaseHpPoints: 265, speedRefUnits: 50, logicalSpeedPxPerSec: 20.63, contactDamage: 10.5, knockbackResistance: 0.5, avgXpReward: 2.5, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [], elitesAndBosses: [], chestProfileId: null },
  { minute: 27, timestampSec: 1620, spawnIntervalMs: 100, minActiveCap: 300, maxActiveCap: 300, avgBaseHpUnits: 24, avgBaseHpPoints: 240, speedRefUnits: 93.3, logicalSpeedPxPerSec: 38.49, contactDamage: 13.3, knockbackResistance: 0.8, avgXpReward: 2.67, archetypeMix: ['heavy_elite', 'standard'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 0, durationMs: 0, repeat: 0, chancePct: 100 }, { kind: 'swarm_rush', delayMs: 3000, durationMs: 0, repeat: 19, chancePct: 100 }], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'standard_late' },
  { minute: 28, timestampSec: 1680, spawnIntervalMs: 100, minActiveCap: 300, maxActiveCap: 300, avgBaseHpUnits: 16, avgBaseHpPoints: 160, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0.45, avgXpReward: 16.25, archetypeMix: ['heavy_elite', 'mini_boss'], swarmEvents: [], elitesAndBosses: [], chestProfileId: null },
  { minute: 29, timestampSec: 1740, spawnIntervalMs: 100, minActiveCap: 300, maxActiveCap: 300, avgBaseHpUnits: 5, avgBaseHpPoints: 50, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, avgXpReward: 30, archetypeMix: ['mini_boss'], swarmEvents: [{ kind: 'swarm_rush', delayMs: 0, durationMs: 0, repeat: 0, chancePct: 100 }, { kind: 'swarm_rush', delayMs: 3000, durationMs: 0, repeat: 19, chancePct: 100 }], elitesAndBosses: [{ role: 'field_elite', baseHpUnits: 5, scalesWithPlayerLevel: false, speedRefUnits: 140, logicalSpeedPxPerSec: 57.75, contactDamage: 10, knockbackResistance: 0, knockbackImmune: false, xpReward: 30, scaleMul: 1 }], chestProfileId: 'standard_late' },
  { minute: 30, timestampSec: 1800, spawnIntervalMs: 10000, minActiveCap: 1, maxActiveCap: 1, avgBaseHpUnits: 0, avgBaseHpPoints: 0, speedRefUnits: 0, logicalSpeedPxPerSec: 0, contactDamage: 0, knockbackResistance: 1, avgXpReward: 0, archetypeMix: [], swarmEvents: [{ kind: 'timed_surge', delayMs: 0, durationMs: 0, repeat: 0, chancePct: 100 }], elitesAndBosses: [{ role: 'overtime_warden', baseHpUnits: 65535, scalesWithPlayerLevel: true, speedRefUnits: 1200, logicalSpeedPxPerSec: 495, contactDamage: 65535, knockbackResistance: 1, knockbackImmune: true, xpReward: 0, scaleMul: 1.5 }], chestProfileId: null },
]);

/** Eight original core weapon archetypes with cumulative levels 1-8 stats. */
export const CORE_WEAPONS: Readonly<Record<WeaponId, CoreWeaponSpec>> = deepFreeze({
  arc_whip: {
    id: 'arc_whip',
    name: 'Arc Whip',
    delivery: 'horizontal_slash',
    rarityWeight: 100,
    poolLimit: 30,
    critChance: 0.2,
    critMultiplier: 2,
    pairedPassiveId: 'vital_vessel',
    evolutionId: 'crimson_lash',
    levels: [
      { level: 1, powerUnits: 1.2, damage: 12, cooldownMs: 1300, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 2, powerUnits: 1.6, damage: 16, cooldownMs: 1250, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.05, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 3, powerUnits: 2.0, damage: 20, cooldownMs: 1200, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.1, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 4, powerUnits: 2.5, damage: 25, cooldownMs: 1150, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.15, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.3, freezeDurationMs: 0 },
      { level: 5, powerUnits: 2.9, damage: 29, cooldownMs: 1100, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.2, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.3, freezeDurationMs: 0 },
      { level: 6, powerUnits: 3.4, damage: 34, cooldownMs: 1100, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.25, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.3, freezeDurationMs: 0 },
      { level: 7, powerUnits: 3.7, damage: 37, cooldownMs: 1050, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.3, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.4, freezeDurationMs: 0 },
      { level: 8, powerUnits: 4, damage: 40, cooldownMs: 1050, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.35, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.4, freezeDurationMs: 0 },
    ],
  },
  homing_bolt: {
    id: 'homing_bolt',
    name: 'Homing Bolt',
    delivery: 'nearest_projectile',
    rarityWeight: 100,
    poolLimit: 60,
    critChance: 0,
    critMultiplier: 1,
    pairedPassiveId: 'chrono_tome',
    evolutionId: 'starfall_barrage',
    levels: [
      { level: 1, powerUnits: 1.4, damage: 14, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1.15, pierce: 1, durationMs: 0, knockback: 1.1, freezeDurationMs: 0 },
      { level: 2, powerUnits: 1.6, damage: 16, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1, speedMul: 1.15, pierce: 1, durationMs: 0, knockback: 1.1, freezeDurationMs: 0 },
      { level: 3, powerUnits: 1.8, damage: 18, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1, speedMul: 1.18, pierce: 1, durationMs: 0, knockback: 1.1, freezeDurationMs: 0 },
      { level: 4, powerUnits: 2.0, damage: 20, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 3, areaMul: 1.05, speedMul: 1.18, pierce: 1, durationMs: 0, knockback: 1.1, freezeDurationMs: 0 },
      { level: 5, powerUnits: 2.2, damage: 22, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 3, areaMul: 1.05, speedMul: 1.2, pierce: 1, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 6, powerUnits: 2.4, damage: 24, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 3, areaMul: 1.05, speedMul: 1.2, pierce: 2, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 7, powerUnits: 2.7, damage: 27, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 4, areaMul: 1.1, speedMul: 1.22, pierce: 2, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 8, powerUnits: 3.0, damage: 30, cooldownMs: 1000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 4, areaMul: 1.1, speedMul: 1.25, pierce: 2, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
    ],
  },
  orbit_blades: {
    id: 'orbit_blades',
    name: 'Orbit Blades',
    delivery: 'orbital_ring',
    rarityWeight: 80,
    poolLimit: 50,
    critChance: 0,
    critMultiplier: 1,
    pairedPassiveId: 'stasis_coil',
    evolutionId: 'aegis_gyre',
    levels: [
      { level: 1, powerUnits: 1, damage: 10, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 3000, knockback: 2, freezeDurationMs: 0 },
      { level: 2, powerUnits: 1.5, damage: 15, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 2, areaMul: 1.05, speedMul: 1.1, pierce: -1, durationMs: 3000, knockback: 2, freezeDurationMs: 0 },
      { level: 3, powerUnits: 2.0, damage: 20, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 3, areaMul: 1.2, speedMul: 1.3, pierce: -1, durationMs: 3000, knockback: 2, freezeDurationMs: 0 },
      { level: 4, powerUnits: 2.5, damage: 25, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 3, areaMul: 1.25, speedMul: 1.35, pierce: -1, durationMs: 3500, knockback: 2, freezeDurationMs: 0 },
      { level: 5, powerUnits: 3.0, damage: 30, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 3, areaMul: 1.3, speedMul: 1.4, pierce: -1, durationMs: 3500, knockback: 2, freezeDurationMs: 0 },
      { level: 6, powerUnits: 3.5, damage: 35, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 4, areaMul: 1.45, speedMul: 1.6, pierce: -1, durationMs: 3500, knockback: 2, freezeDurationMs: 0 },
      { level: 7, powerUnits: 4.0, damage: 40, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 4, areaMul: 1.5, speedMul: 1.6, pierce: -1, durationMs: 4000, knockback: 2, freezeDurationMs: 0 },
      { level: 8, powerUnits: 4.5, damage: 45, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 4, areaMul: 1.5, speedMul: 1.6, pierce: -1, durationMs: 4000, knockback: 2, freezeDurationMs: 0 },
    ],
  },
  boomerang_cleaver: {
    id: 'boomerang_cleaver',
    name: 'Boomerang Cleaver',
    delivery: 'returning_boomerang',
    rarityWeight: 80,
    poolLimit: 100,
    critChance: 0,
    critMultiplier: 1,
    pairedPassiveId: 'gilded_die',
    evolutionId: 'eclipse_disc',
    levels: [
      { level: 1, powerUnits: 0.9, damage: 9, cooldownMs: 2000, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 2, powerUnits: 1.2, damage: 12, cooldownMs: 1850, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 1, areaMul: 1.05, speedMul: 1.1, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 3, powerUnits: 1.5, damage: 15, cooldownMs: 1850, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.1, speedMul: 1.25, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 4, powerUnits: 1.8, damage: 18, cooldownMs: 1850, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.15, speedMul: 1.25, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 5, powerUnits: 2.1, damage: 21, cooldownMs: 1850, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.15, speedMul: 1.35, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 6, powerUnits: 2.4, damage: 24, cooldownMs: 1850, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 2, areaMul: 1.2, speedMul: 1.5, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 7, powerUnits: 2.7, damage: 27, cooldownMs: 1850, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 3, areaMul: 1.2, speedMul: 1.5, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 8, powerUnits: 3.0, damage: 30, cooldownMs: 1850, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 3, areaMul: 1.25, speedMul: 1.5, pierce: -1, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
    ],
  },
  storm_strike: {
    id: 'storm_strike',
    name: 'Storm Strike',
    delivery: 'random_sky_strike',
    rarityWeight: 80,
    poolLimit: 50,
    critChance: 0,
    critMultiplier: 1,
    pairedPassiveId: 'echo_prism',
    evolutionId: 'tempest_spire',
    levels: [
      { level: 1, powerUnits: 2.2, damage: 22, cooldownMs: 2800, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 2, areaMul: 1.35, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.6, freezeDurationMs: 0 },
      { level: 2, powerUnits: 2.8, damage: 28, cooldownMs: 2700, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 3, areaMul: 1.45, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.6, freezeDurationMs: 0 },
      { level: 3, powerUnits: 3.4, damage: 34, cooldownMs: 2600, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 3, areaMul: 2, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.7, freezeDurationMs: 0 },
      { level: 4, powerUnits: 4.0, damage: 40, cooldownMs: 2500, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 4, areaMul: 2, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.7, freezeDurationMs: 0 },
      { level: 5, powerUnits: 4.4, damage: 44, cooldownMs: 2450, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 4, areaMul: 2.8, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.8, freezeDurationMs: 0 },
      { level: 6, powerUnits: 5.0, damage: 50, cooldownMs: 2400, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 5, areaMul: 3, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.8, freezeDurationMs: 0 },
      { level: 7, powerUnits: 5.6, damage: 56, cooldownMs: 2350, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 5, areaMul: 3.6, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.9, freezeDurationMs: 0 },
      { level: 8, powerUnits: 6.2, damage: 62, cooldownMs: 2300, repeatIntervalMs: 50, hitboxDelayMs: 0, amount: 6, areaMul: 4, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.0, freezeDurationMs: 0 },
    ],
  },
  frost_nova: {
    id: 'frost_nova',
    name: 'Frost Nova',
    delivery: 'sweeping_freeze_pulse',
    rarityWeight: 70,
    poolLimit: 10,
    critChance: 0,
    critMultiplier: 1,
    pairedPassiveId: 'prism_lens',
    evolutionId: 'absolute_zero',
    levels: [
      { level: 1, powerUnits: 0, damage: 0, cooldownMs: 2000, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 2000, knockback: 0, freezeDurationMs: 2000 },
      { level: 2, powerUnits: 0, damage: 0, cooldownMs: 2000, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 3000, knockback: 0, freezeDurationMs: 3000 },
      { level: 3, powerUnits: 0, damage: 0, cooldownMs: 1500, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 3000, knockback: 0, freezeDurationMs: 3000 },
      { level: 4, powerUnits: 0, damage: 0, cooldownMs: 1500, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 4000, knockback: 0, freezeDurationMs: 4000 },
      { level: 5, powerUnits: 0, damage: 0, cooldownMs: 1500, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 5000, knockback: 0, freezeDurationMs: 5000 },
      { level: 6, powerUnits: 0, damage: 0, cooldownMs: 1000, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 5000, knockback: 0, freezeDurationMs: 5000 },
      { level: 7, powerUnits: 0, damage: 0, cooldownMs: 1000, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 6000, knockback: 0, freezeDurationMs: 6000 },
      { level: 8, powerUnits: 0, damage: 0, cooldownMs: 1000, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.2, speedMul: 1, pierce: -1, durationMs: 7000, knockback: 0, freezeDurationMs: 7000 },
    ],
  },
  ward_aura: {
    id: 'ward_aura',
    name: 'Ward Aura',
    delivery: 'proximity_aura',
    rarityWeight: 70,
    poolLimit: 50,
    critChance: 0,
    critMultiplier: 1,
    pairedPassiveId: 'ember_heart',
    evolutionId: 'sanctum_pulse',
    levels: [
      { level: 1, powerUnits: 0.5, damage: 5, cooldownMs: 850, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.25, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.45, freezeDurationMs: 0 },
      { level: 2, powerUnits: 0.8, damage: 8, cooldownMs: 800, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.45, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.5, freezeDurationMs: 0 },
      { level: 3, powerUnits: 1.0, damage: 10, cooldownMs: 760, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.55, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.55, freezeDurationMs: 0 },
      { level: 4, powerUnits: 1.2, damage: 12, cooldownMs: 720, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.65, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.6, freezeDurationMs: 0 },
      { level: 5, powerUnits: 1.3, damage: 13, cooldownMs: 680, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.75, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.65, freezeDurationMs: 0 },
      { level: 6, powerUnits: 1.4, damage: 14, cooldownMs: 650, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.85, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.7, freezeDurationMs: 0 },
      { level: 7, powerUnits: 1.5, damage: 15, cooldownMs: 620, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.95, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.75, freezeDurationMs: 0 },
      { level: 8, powerUnits: 1.5, damage: 15, cooldownMs: 600, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 2.05, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.85, freezeDurationMs: 0 },
    ],
  },
  cinder_trail: {
    id: 'cinder_trail',
    name: 'Cinder Trail',
    delivery: 'lobbed_ground_zone',
    rarityWeight: 100,
    poolLimit: 20,
    critChance: 0,
    critMultiplier: 1,
    pairedPassiveId: 'lodestone_ring',
    evolutionId: 'inferno_wake',
    levels: [
      { level: 1, powerUnits: 1.6, damage: 16, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 1, areaMul: 1.2, speedMul: 1, pierce: -1, durationMs: 2800, knockback: 0, freezeDurationMs: 0 },
      { level: 2, powerUnits: 2.0, damage: 20, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 2, areaMul: 1.35, speedMul: 1, pierce: -1, durationMs: 3000, knockback: 0, freezeDurationMs: 0 },
      { level: 3, powerUnits: 2.5, damage: 25, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 2, areaMul: 1.45, speedMul: 1, pierce: -1, durationMs: 3100, knockback: 0, freezeDurationMs: 0 },
      { level: 4, powerUnits: 2.9, damage: 29, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 3, areaMul: 1.55, speedMul: 1, pierce: -1, durationMs: 3200, knockback: 0, freezeDurationMs: 0 },
      { level: 5, powerUnits: 3.4, damage: 34, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 3, areaMul: 1.65, speedMul: 1, pierce: -1, durationMs: 3300, knockback: 0, freezeDurationMs: 0 },
      { level: 6, powerUnits: 3.8, damage: 38, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 4, areaMul: 1.75, speedMul: 1, pierce: -1, durationMs: 3400, knockback: 0, freezeDurationMs: 0 },
      { level: 7, powerUnits: 4.2, damage: 42, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 4, areaMul: 1.85, speedMul: 1, pierce: -1, durationMs: 3500, knockback: 0, freezeDurationMs: 0 },
      { level: 8, powerUnits: 4.6, damage: 46, cooldownMs: 4500, repeatIntervalMs: 300, hitboxDelayMs: 500, amount: 4, areaMul: 1.95, speedMul: 1, pierce: -1, durationMs: 3600, knockback: 0, freezeDurationMs: 0 },
    ],
  },
});

/** Eight original passive relics paired 1:1 with `CORE_WEAPONS`. */
export const PASSIVE_RELICS: Readonly<Record<PassiveId, PassiveRelicSpec>> = deepFreeze({
  vital_vessel: { id: 'vital_vessel', name: 'Vital Vessel', stat: 'maxHp', stackMode: 'additive', maxLevel: 5, rarityWeight: 90, perLevelDeltas: [0.2, 0.2, 0.2, 0.2, 0.2] },
  chrono_tome: { id: 'chrono_tome', name: 'Chrono Tome', stat: 'cooldown', stackMode: 'additive', maxLevel: 5, rarityWeight: 50, perLevelDeltas: [-0.08, -0.08, -0.08, -0.08, -0.08] },
  stasis_coil: { id: 'stasis_coil', name: 'Stasis Coil', stat: 'duration', stackMode: 'additive', maxLevel: 5, rarityWeight: 100, perLevelDeltas: [0.1, 0.1, 0.1, 0.1, 0.1] },
  gilded_die: { id: 'gilded_die', name: 'Gilded Die', stat: 'luck', stackMode: 'additive', maxLevel: 5, rarityWeight: 100, perLevelDeltas: [0.1, 0.1, 0.1, 0.1, 0.1] },
  echo_prism: { id: 'echo_prism', name: 'Echo Prism', stat: 'amount', stackMode: 'additive', maxLevel: 2, rarityWeight: 50, perLevelDeltas: [1, 1] },
  prism_lens: { id: 'prism_lens', name: 'Prism Lens', stat: 'area', stackMode: 'additive', maxLevel: 5, rarityWeight: 100, perLevelDeltas: [0.1, 0.1, 0.1, 0.1, 0.1] },
  ember_heart: { id: 'ember_heart', name: 'Ember Heart', stat: 'regen', stackMode: 'additive', maxLevel: 5, rarityWeight: 90, perLevelDeltas: [0.2, 0.2, 0.2, 0.2, 0.2] },
  lodestone_ring: { id: 'lodestone_ring', name: 'Lodestone Ring', stat: 'magnet', stackMode: 'multiplicative', maxLevel: 5, rarityWeight: 100, perLevelDeltas: [0.5, 0.33, 0.25, 0.2, 0.33] },
});

function makeEvolvedWeaponSpec(
  spec: Omit<EvolvedWeaponSpec, 'stats'>,
): EvolvedWeaponSpec {
  return {
    ...spec,
    stats: spec.levels[0]!,
  };
}

/**
 * Eight original evolved weapons unlocked when a core weapon hits Lv8 with its paired relic.
 * `levels[0]` (also exposed as `stats`) locks the unlock baseline; `levels[1..7]` provide
 * clean-room level 2–8 mastery progression across every frozen combat stat axis.
 */
export const EVOLVED_WEAPONS: Readonly<Record<EvolutionId, EvolvedWeaponSpec>> = deepFreeze({
  crimson_lash: makeEvolvedWeaponSpec({
    id: 'crimson_lash',
    name: 'Crimson Lash',
    baseWeaponId: 'arc_whip',
    requiresPassiveId: 'vital_vessel',
    poolLimit: 30,
    critChance: 0.1,
    critMultiplier: 2,
    levels: [
      { level: 1, powerUnits: 6.2, damage: 62, cooldownMs: 1100, repeatIntervalMs: 90, hitboxDelayMs: 0, amount: 2, areaMul: 1.4, speedMul: 1, pierce: -1, durationMs: 0, knockback: 1.4, freezeDurationMs: 0 },
      { level: 2, powerUnits: 7.0, damage: 70, cooldownMs: 1050, repeatIntervalMs: 90, hitboxDelayMs: 0, amount: 3, areaMul: 1.45, speedMul: 1.05, pierce: -1, durationMs: 0, knockback: 1.5, freezeDurationMs: 0 },
      { level: 3, powerUnits: 7.8, damage: 78, cooldownMs: 1000, repeatIntervalMs: 85, hitboxDelayMs: 0, amount: 3, areaMul: 1.5, speedMul: 1.05, pierce: -1, durationMs: 0, knockback: 1.6, freezeDurationMs: 0 },
      { level: 4, powerUnits: 8.6, damage: 86, cooldownMs: 950, repeatIntervalMs: 85, hitboxDelayMs: 0, amount: 4, areaMul: 1.55, speedMul: 1.1, pierce: -1, durationMs: 0, knockback: 1.7, freezeDurationMs: 0 },
      { level: 5, powerUnits: 9.5, damage: 95, cooldownMs: 900, repeatIntervalMs: 80, hitboxDelayMs: 0, amount: 4, areaMul: 1.6, speedMul: 1.15, pierce: -1, durationMs: 0, knockback: 1.8, freezeDurationMs: 0 },
      { level: 6, powerUnits: 10.4, damage: 104, cooldownMs: 850, repeatIntervalMs: 80, hitboxDelayMs: 0, amount: 4, areaMul: 1.65, speedMul: 1.15, pierce: -1, durationMs: 0, knockback: 1.9, freezeDurationMs: 0 },
      { level: 7, powerUnits: 11.4, damage: 114, cooldownMs: 800, repeatIntervalMs: 75, hitboxDelayMs: 0, amount: 5, areaMul: 1.7, speedMul: 1.2, pierce: -1, durationMs: 0, knockback: 2.0, freezeDurationMs: 0 },
      { level: 8, powerUnits: 12.4, damage: 124, cooldownMs: 750, repeatIntervalMs: 70, hitboxDelayMs: 0, amount: 5, areaMul: 1.8, speedMul: 1.25, pierce: -1, durationMs: 0, knockback: 2.2, freezeDurationMs: 0 },
    ],
    traits: { lifestealPerProc: 5, continuousOrbit: false, followsPlayer: false, doubleStrikeDelayMs: 0, shatterHpRatio: 0 },
  }),
  starfall_barrage: makeEvolvedWeaponSpec({
    id: 'starfall_barrage',
    name: 'Starfall Barrage',
    baseWeaponId: 'homing_bolt',
    requiresPassiveId: 'chrono_tome',
    poolLimit: 60,
    critChance: 0,
    critMultiplier: 1,
    levels: [
      { level: 1, powerUnits: 1.8, damage: 18, cooldownMs: 500, repeatIntervalMs: 100, hitboxDelayMs: 0, amount: 4, areaMul: 1, speedMul: 2, pierce: 2, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 2, powerUnits: 1.9, damage: 19, cooldownMs: 495, repeatIntervalMs: 95, hitboxDelayMs: 0, amount: 4, areaMul: 1.05, speedMul: 2.05, pierce: 2, durationMs: 0, knockback: 1, freezeDurationMs: 0 },
      { level: 3, powerUnits: 2.1, damage: 21, cooldownMs: 485, repeatIntervalMs: 90, hitboxDelayMs: 0, amount: 4, areaMul: 1.05, speedMul: 2.1, pierce: 3, durationMs: 0, knockback: 1.1, freezeDurationMs: 0 },
      { level: 4, powerUnits: 2.3, damage: 23, cooldownMs: 475, repeatIntervalMs: 85, hitboxDelayMs: 0, amount: 5, areaMul: 1.1, speedMul: 2.15, pierce: 3, durationMs: 0, knockback: 1.1, freezeDurationMs: 0 },
      { level: 5, powerUnits: 2.5, damage: 25, cooldownMs: 460, repeatIntervalMs: 80, hitboxDelayMs: 0, amount: 5, areaMul: 1.15, speedMul: 2.2, pierce: 3, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 6, powerUnits: 2.8, damage: 28, cooldownMs: 445, repeatIntervalMs: 75, hitboxDelayMs: 0, amount: 5, areaMul: 1.15, speedMul: 2.3, pierce: 4, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
      { level: 7, powerUnits: 3.1, damage: 31, cooldownMs: 430, repeatIntervalMs: 70, hitboxDelayMs: 0, amount: 6, areaMul: 1.2, speedMul: 2.4, pierce: 4, durationMs: 0, knockback: 1.3, freezeDurationMs: 0 },
      { level: 8, powerUnits: 3.4, damage: 34, cooldownMs: 415, repeatIntervalMs: 65, hitboxDelayMs: 0, amount: 6, areaMul: 1.25, speedMul: 2.5, pierce: 5, durationMs: 0, knockback: 1.4, freezeDurationMs: 0 },
    ],
    traits: { lifestealPerProc: 0, continuousOrbit: false, followsPlayer: false, doubleStrikeDelayMs: 0, shatterHpRatio: 0 },
  }),
  aegis_gyre: makeEvolvedWeaponSpec({
    id: 'aegis_gyre',
    name: 'Aegis Gyre',
    baseWeaponId: 'orbit_blades',
    requiresPassiveId: 'stasis_coil',
    poolLimit: 50,
    critChance: 0,
    critMultiplier: 1,
    levels: [
      { level: 1, powerUnits: 3, damage: 30, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 1700, amount: 4, areaMul: 1.75, speedMul: 1.5, pierce: -1, durationMs: 3000, knockback: 4, freezeDurationMs: 0 },
      { level: 2, powerUnits: 3.5, damage: 35, cooldownMs: 2900, repeatIntervalMs: 0, hitboxDelayMs: 1650, amount: 5, areaMul: 1.8, speedMul: 1.6, pierce: -1, durationMs: 3250, knockback: 4.2, freezeDurationMs: 0 },
      { level: 3, powerUnits: 4, damage: 40, cooldownMs: 2800, repeatIntervalMs: 0, hitboxDelayMs: 1600, amount: 5, areaMul: 1.85, speedMul: 1.7, pierce: -1, durationMs: 3500, knockback: 4.4, freezeDurationMs: 0 },
      { level: 4, powerUnits: 4.5, damage: 45, cooldownMs: 2700, repeatIntervalMs: 0, hitboxDelayMs: 1550, amount: 6, areaMul: 1.9, speedMul: 1.8, pierce: -1, durationMs: 3750, knockback: 4.6, freezeDurationMs: 0 },
      { level: 5, powerUnits: 5, damage: 50, cooldownMs: 2600, repeatIntervalMs: 0, hitboxDelayMs: 1500, amount: 6, areaMul: 2, speedMul: 1.9, pierce: -1, durationMs: 4000, knockback: 4.8, freezeDurationMs: 0 },
      { level: 6, powerUnits: 5.5, damage: 55, cooldownMs: 2500, repeatIntervalMs: 0, hitboxDelayMs: 1450, amount: 7, areaMul: 2.05, speedMul: 2, pierce: -1, durationMs: 4250, knockback: 5, freezeDurationMs: 0 },
      { level: 7, powerUnits: 6, damage: 60, cooldownMs: 2400, repeatIntervalMs: 0, hitboxDelayMs: 1400, amount: 7, areaMul: 2.15, speedMul: 2.1, pierce: -1, durationMs: 4500, knockback: 5.2, freezeDurationMs: 0 },
      { level: 8, powerUnits: 6.5, damage: 65, cooldownMs: 2300, repeatIntervalMs: 0, hitboxDelayMs: 1350, amount: 8, areaMul: 2.25, speedMul: 2.2, pierce: -1, durationMs: 4750, knockback: 5.5, freezeDurationMs: 0 },
    ],
    traits: { lifestealPerProc: 0, continuousOrbit: true, followsPlayer: true, doubleStrikeDelayMs: 0, shatterHpRatio: 0 },
  }),
  eclipse_disc: makeEvolvedWeaponSpec({
    id: 'eclipse_disc',
    name: 'Eclipse Disc',
    baseWeaponId: 'boomerang_cleaver',
    requiresPassiveId: 'gilded_die',
    poolLimit: 20,
    critChance: 0.1,
    critMultiplier: 2.5,
    levels: [
      { level: 1, powerUnits: 8.5, damage: 85, cooldownMs: 2200, repeatIntervalMs: 300, hitboxDelayMs: 0, amount: 2, areaMul: 1.3, speedMul: 2, pierce: -1, durationMs: 0, knockback: 6, freezeDurationMs: 0 },
      { level: 2, powerUnits: 9.4, damage: 94, cooldownMs: 2100, repeatIntervalMs: 280, hitboxDelayMs: 0, amount: 2, areaMul: 1.35, speedMul: 2.05, pierce: -1, durationMs: 0, knockback: 6.2, freezeDurationMs: 0 },
      { level: 3, powerUnits: 10.2, damage: 102, cooldownMs: 2000, repeatIntervalMs: 260, hitboxDelayMs: 0, amount: 3, areaMul: 1.4, speedMul: 2.1, pierce: -1, durationMs: 0, knockback: 6.5, freezeDurationMs: 0 },
      { level: 4, powerUnits: 11.1, damage: 111, cooldownMs: 1900, repeatIntervalMs: 240, hitboxDelayMs: 0, amount: 3, areaMul: 1.45, speedMul: 2.2, pierce: -1, durationMs: 0, knockback: 6.7, freezeDurationMs: 0 },
      { level: 5, powerUnits: 12.0, damage: 120, cooldownMs: 1800, repeatIntervalMs: 220, hitboxDelayMs: 0, amount: 3, areaMul: 1.5, speedMul: 2.25, pierce: -1, durationMs: 0, knockback: 7, freezeDurationMs: 0 },
      { level: 6, powerUnits: 13.0, damage: 130, cooldownMs: 1700, repeatIntervalMs: 200, hitboxDelayMs: 0, amount: 4, areaMul: 1.55, speedMul: 2.35, pierce: -1, durationMs: 0, knockback: 7.3, freezeDurationMs: 0 },
      { level: 7, powerUnits: 14.0, damage: 140, cooldownMs: 1600, repeatIntervalMs: 180, hitboxDelayMs: 0, amount: 4, areaMul: 1.6, speedMul: 2.4, pierce: -1, durationMs: 0, knockback: 7.6, freezeDurationMs: 0 },
      { level: 8, powerUnits: 15.0, damage: 150, cooldownMs: 1500, repeatIntervalMs: 160, hitboxDelayMs: 0, amount: 5, areaMul: 1.7, speedMul: 2.5, pierce: -1, durationMs: 0, knockback: 8, freezeDurationMs: 0 },
    ],
    traits: { lifestealPerProc: 0, continuousOrbit: false, followsPlayer: false, doubleStrikeDelayMs: 0, shatterHpRatio: 0 },
  }),
  tempest_spire: makeEvolvedWeaponSpec({
    id: 'tempest_spire',
    name: 'Tempest Spire',
    baseWeaponId: 'storm_strike',
    requiresPassiveId: 'echo_prism',
    poolLimit: 70,
    critChance: 0,
    critMultiplier: 1,
    levels: [
      { level: 1, powerUnits: 6.5, damage: 65, cooldownMs: 4500, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 6, areaMul: 4, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.4, freezeDurationMs: 0 },
      { level: 2, powerUnits: 8.2, damage: 82, cooldownMs: 3000, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 7, areaMul: 4.2, speedMul: 1, pierce: -1, durationMs: 0, knockback: 0.5, freezeDurationMs: 0 },
      { level: 3, powerUnits: 9.8, damage: 98, cooldownMs: 2550, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 7, areaMul: 4.4, speedMul: 1.05, pierce: -1, durationMs: 0, knockback: 0.6, freezeDurationMs: 0 },
      { level: 4, powerUnits: 11.0, damage: 110, cooldownMs: 2350, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 8, areaMul: 4.6, speedMul: 1.05, pierce: -1, durationMs: 0, knockback: 0.7, freezeDurationMs: 0 },
      { level: 5, powerUnits: 12.2, damage: 122, cooldownMs: 2200, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 8, areaMul: 4.8, speedMul: 1.1, pierce: -1, durationMs: 0, knockback: 0.8, freezeDurationMs: 0 },
      { level: 6, powerUnits: 13.4, damage: 134, cooldownMs: 2050, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 9, areaMul: 5, speedMul: 1.1, pierce: -1, durationMs: 0, knockback: 0.9, freezeDurationMs: 0 },
      { level: 7, powerUnits: 14.6, damage: 146, cooldownMs: 1900, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 9, areaMul: 5.2, speedMul: 1.15, pierce: -1, durationMs: 0, knockback: 1.0, freezeDurationMs: 0 },
      { level: 8, powerUnits: 16.0, damage: 160, cooldownMs: 1750, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 10, areaMul: 5.5, speedMul: 1.2, pierce: -1, durationMs: 0, knockback: 1.2, freezeDurationMs: 0 },
    ],
    traits: { lifestealPerProc: 0, continuousOrbit: false, followsPlayer: false, doubleStrikeDelayMs: 450, shatterHpRatio: 0 },
  }),
  absolute_zero: makeEvolvedWeaponSpec({
    id: 'absolute_zero',
    name: 'Absolute Zero',
    baseWeaponId: 'frost_nova',
    requiresPassiveId: 'prism_lens',
    poolLimit: 10,
    critChance: 0,
    critMultiplier: 1,
    levels: [
      { level: 1, powerUnits: 0, damage: 0, cooldownMs: 1000, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1, speedMul: 1, pierce: -1, durationMs: 6000, knockback: 0, freezeDurationMs: 6000 },
      { level: 2, powerUnits: 0, damage: 0, cooldownMs: 950, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.1, speedMul: 1.05, pierce: -1, durationMs: 6500, knockback: 0, freezeDurationMs: 6500 },
      { level: 3, powerUnits: 0, damage: 0, cooldownMs: 900, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 1.2, speedMul: 1.05, pierce: -1, durationMs: 7000, knockback: 0, freezeDurationMs: 7000 },
      { level: 4, powerUnits: 0, damage: 0, cooldownMs: 850, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 2, areaMul: 1.25, speedMul: 1.1, pierce: -1, durationMs: 7500, knockback: 0, freezeDurationMs: 7500 },
      { level: 5, powerUnits: 0, damage: 0, cooldownMs: 800, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 2, areaMul: 1.35, speedMul: 1.15, pierce: -1, durationMs: 8000, knockback: 0, freezeDurationMs: 8000 },
      { level: 6, powerUnits: 0, damage: 0, cooldownMs: 750, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 2, areaMul: 1.45, speedMul: 1.15, pierce: -1, durationMs: 8500, knockback: 0, freezeDurationMs: 8500 },
      { level: 7, powerUnits: 0, damage: 0, cooldownMs: 700, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 2, areaMul: 1.55, speedMul: 1.2, pierce: -1, durationMs: 9000, knockback: 0, freezeDurationMs: 9000 },
      { level: 8, powerUnits: 0, damage: 0, cooldownMs: 650, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 3, areaMul: 1.65, speedMul: 1.25, pierce: -1, durationMs: 9500, knockback: 0, freezeDurationMs: 9500 },
    ],
    traits: { lifestealPerProc: 0, continuousOrbit: false, followsPlayer: false, doubleStrikeDelayMs: 0, shatterHpRatio: 0.5 },
  }),
  sanctum_pulse: makeEvolvedWeaponSpec({
    id: 'sanctum_pulse',
    name: 'Sanctum Pulse',
    baseWeaponId: 'ward_aura',
    requiresPassiveId: 'ember_heart',
    poolLimit: 50,
    critChance: 0,
    critMultiplier: 1,
    levels: [
      { level: 1, powerUnits: 4.6, damage: 46, cooldownMs: 780, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 3.1, speedMul: 1, pierce: -1, durationMs: 1300, knockback: 0.7, freezeDurationMs: 0 },
      { level: 2, powerUnits: 5.2, damage: 52, cooldownMs: 740, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 3.25, speedMul: 1, pierce: -1, durationMs: 1400, knockback: 0.8, freezeDurationMs: 0 },
      { level: 3, powerUnits: 5.8, damage: 58, cooldownMs: 700, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 3.4, speedMul: 1, pierce: -1, durationMs: 1500, knockback: 1.0, freezeDurationMs: 0 },
      { level: 4, powerUnits: 6.5, damage: 65, cooldownMs: 660, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 3.55, speedMul: 1.05, pierce: -1, durationMs: 1600, knockback: 1.1, freezeDurationMs: 0 },
      { level: 5, powerUnits: 7.2, damage: 72, cooldownMs: 620, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 3.7, speedMul: 1.05, pierce: -1, durationMs: 1700, knockback: 1.3, freezeDurationMs: 0 },
      { level: 6, powerUnits: 8.0, damage: 80, cooldownMs: 580, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 3.85, speedMul: 1.1, pierce: -1, durationMs: 1800, knockback: 1.4, freezeDurationMs: 0 },
      { level: 7, powerUnits: 8.8, damage: 88, cooldownMs: 540, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 4.0, speedMul: 1.1, pierce: -1, durationMs: 1900, knockback: 1.6, freezeDurationMs: 0 },
      { level: 8, powerUnits: 9.6, damage: 96, cooldownMs: 500, repeatIntervalMs: 0, hitboxDelayMs: 0, amount: 1, areaMul: 4.2, speedMul: 1.15, pierce: -1, durationMs: 2000, knockback: 1.8, freezeDurationMs: 0 },
    ],
    traits: { lifestealPerProc: 2, continuousOrbit: false, followsPlayer: true, doubleStrikeDelayMs: 0, shatterHpRatio: 0 },
  }),
  inferno_wake: makeEvolvedWeaponSpec({
    id: 'inferno_wake',
    name: 'Inferno Wake',
    baseWeaponId: 'cinder_trail',
    requiresPassiveId: 'lodestone_ring',
    poolLimit: 30,
    critChance: 0,
    critMultiplier: 1,
    levels: [
      { level: 1, powerUnits: 4.0, damage: 40, cooldownMs: 3400, repeatIntervalMs: 280, hitboxDelayMs: 440, amount: 4, areaMul: 2.1, speedMul: 1, pierce: -1, durationMs: 4000, knockback: 0.4, freezeDurationMs: 0 },
      { level: 2, powerUnits: 4.5, damage: 45, cooldownMs: 3250, repeatIntervalMs: 270, hitboxDelayMs: 420, amount: 4, areaMul: 2.2, speedMul: 1.05, pierce: -1, durationMs: 4200, knockback: 0.45, freezeDurationMs: 0 },
      { level: 3, powerUnits: 5.0, damage: 50, cooldownMs: 3100, repeatIntervalMs: 260, hitboxDelayMs: 400, amount: 5, areaMul: 2.3, speedMul: 1.05, pierce: -1, durationMs: 4400, knockback: 0.5, freezeDurationMs: 0 },
      { level: 4, powerUnits: 5.5, damage: 55, cooldownMs: 2950, repeatIntervalMs: 250, hitboxDelayMs: 380, amount: 5, areaMul: 2.4, speedMul: 1.1, pierce: -1, durationMs: 4600, knockback: 0.55, freezeDurationMs: 0 },
      { level: 5, powerUnits: 6.0, damage: 60, cooldownMs: 2800, repeatIntervalMs: 240, hitboxDelayMs: 360, amount: 6, areaMul: 2.55, speedMul: 1.15, pierce: -1, durationMs: 4800, knockback: 0.6, freezeDurationMs: 0 },
      { level: 6, powerUnits: 6.6, damage: 66, cooldownMs: 2650, repeatIntervalMs: 230, hitboxDelayMs: 340, amount: 6, areaMul: 2.7, speedMul: 1.15, pierce: -1, durationMs: 5000, knockback: 0.65, freezeDurationMs: 0 },
      { level: 7, powerUnits: 7.2, damage: 72, cooldownMs: 2500, repeatIntervalMs: 220, hitboxDelayMs: 320, amount: 7, areaMul: 2.85, speedMul: 1.2, pierce: -1, durationMs: 5200, knockback: 0.7, freezeDurationMs: 0 },
      { level: 8, powerUnits: 7.8, damage: 78, cooldownMs: 2400, repeatIntervalMs: 210, hitboxDelayMs: 300, amount: 8, areaMul: 3.0, speedMul: 1.25, pierce: -1, durationMs: 5400, knockback: 0.8, freezeDurationMs: 0 },
    ],
    traits: { lifestealPerProc: 0, continuousOrbit: false, followsPlayer: true, doubleStrikeDelayMs: 0, shatterHpRatio: 0 },
  }),
});

export const JUICE_CURVES = deepFreeze({
  xpGemTiers: [
    { tier: 'shard', minXp: 1, defaultXp: 1, maxXp: 1.99, spriteSizePx: 16, paletteToken: 'xpShard' },
    { tier: 'diamond', minXp: 2, defaultXp: 2, maxXp: 9.99, spriteSizePx: 16, paletteToken: 'xpDiamond' },
    { tier: 'prism', minXp: 10, defaultXp: 10, maxXp: 49.99, spriteSizePx: 16, paletteToken: 'xpPrism' },
    { tier: 'vault_cluster', minXp: 50, defaultXp: 50, maxXp: null, spriteSizePx: 16, paletteToken: 'xpVault' },
  ] as readonly XpGemTierSpec[],
  magnet: {
    baseRadiusLogicalPx: 30,
    anticipationHopDurationMs: 95,
    anticipationHopSpeedPxPerSec: -58,
    initialPullSpeedPxPerSec: 110,
    pullAccelerationPxPerSec2: 680,
    maxPullSpeedPxPerSec: 420,
    collectSnapRadiusLogicalPx: 7,
    screenVacuumPullSpeedPxPerSec: 360,
  },
  gemClusterMerge: {
    floorThreshold: 200,
    targetActiveAfterMerge: 180,
    mergeStrategy: 'oldest_offscreen_into_vault_gem' as const,
    maxVaultGemValue: 100_000,
    preserveMagnetizedGems: true,
  },
  levelXpCurve: {
    level1Xp: 5,
    earlyTierEndLevel: 19,
    earlyStepPerLevel: 10,
    midTierStartLevel: 20,
    midTierEndLevel: 39,
    midStepPerLevel: 13,
    midMilestoneBonusAt20: 600,
    lateTierStartLevel: 40,
    lateStepPerLevel: 16,
    lateMilestoneBonusAt40: 2400,
  },
  hitFlash: {
    extractedDurationsMs: [30, 60, 120] as const,
    microMs: 30,
    standardMs: 60,
    heavyCritMs: 120,
    standardTintToken: 'hitFlashLight' as const,
    critTintToken: 'hitFlashCrit' as const,
  },
  hitStop: {
    normalHitMs: 0,
    critHitMs: 16,
    eliteKillMs: 32,
    bossKillMs: 65,
    evolutionTriggerMs: 120,
    maxFreezeMsPerSecond: 100,
    minCooldownBetweenFreezesMs: 180,
  },
  knockback: {
    baseImpulseLogicalPxPerSec: 68,
    decayRatePerSec: 12,
    maxDisplacementLogicalPx: 22,
  },
  chestJackpotWeights: CHEST_JACKPOT_PROFILES,
  defaultChestMultiWeightsNormalized: {
    oneItemPct: 87,
    threeItemPct: 10,
    fiveItemPct: 3,
    luckScalesBonusTiers: true,
    maxCombinedBonusChancePct: 75,
  },
});

export const BALANCE_ORACLE = deepFreeze({
  unitScale: UNIT_SCALE,
  baseHeroStats: BASE_HERO_STATS,
  destructibles: DESTRUCTIBLE_SPAWN_ORACLE,
  waves: WAVE_TIMELINE,
  weapons: CORE_WEAPONS,
  passives: PASSIVE_RELICS,
  evolutions: EVOLVED_WEAPONS,
  juice: JUICE_CURVES,
});

/** Returns the wave specification governing `elapsedSec`, clamped to `[0, 30]` minutes. */
export function getWaveForTimeSec(elapsedSec: number): WaveMinuteSpec {
  const clampedSec = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const minuteIndex = Math.min(WAVE_TIMELINE.length - 1, Math.floor(clampedSec / 60));
  return WAVE_TIMELINE[minuteIndex]!;
}

/** Returns cumulative stats for a core weapon at level `1..8` (clamped). */
export function getWeaponLevelStats(weaponId: WeaponId, level: number): WeaponLevelCurvePoint {
  const spec = CORE_WEAPONS[weaponId];
  const idx = Math.max(0, Math.min(spec.levels.length - 1, Math.floor(level) - 1));
  return spec.levels[idx]!;
}

/** Returns cumulative stats for an evolved weapon at level `1..8` (clamped). */
export function getEvolutionLevelStats(
  evolutionId: EvolutionId,
  level: number,
): WeaponLevelCurvePoint {
  const spec = EVOLVED_WEAPONS[evolutionId];
  const idx = Math.max(0, Math.min(spec.levels.length - 1, Math.floor(level) - 1));
  return spec.levels[idx]!;
}

/** Converts unit HP to hit points, scaling linearly with player level for flagged bosses. */
export function computeEnemyHp(
  baseHpUnits: number,
  playerLevel: number,
  scalesWithPlayerLevel: boolean,
  stageHpMul = 1,
): number {
  const lvl = Math.max(1, Math.floor(playerLevel));
  const raw = baseHpUnits * UNIT_SCALE.hpUnitToPoints * stageHpMul;
  return Math.max(1, Math.round(scalesWithPlayerLevel ? raw * lvl : raw));
}

/** Computes incremental XP needed to advance from `level` (`>= 1`) to `level + 1`. */
export function xpRequiredForNextLevel(level: number): number {
  const lvl = Math.max(1, Math.floor(level));
  const c = JUICE_CURVES.levelXpCurve;
  if (lvl === 1) {
    return c.level1Xp;
  }
  if (lvl <= c.earlyTierEndLevel) {
    return c.level1Xp + (lvl - 1) * c.earlyStepPerLevel;
  }
  const baseAt20 = c.level1Xp + (c.earlyTierEndLevel - 1) * c.earlyStepPerLevel + c.midStepPerLevel;
  if (lvl <= c.midTierEndLevel) {
    const milestone = lvl === c.midTierStartLevel ? c.midMilestoneBonusAt20 : 0;
    return baseAt20 + (lvl - c.midTierStartLevel) * c.midStepPerLevel + milestone;
  }
  const baseAt40 =
    baseAt20 + (c.midTierEndLevel - c.midTierStartLevel) * c.midStepPerLevel + c.lateStepPerLevel;
  const milestone = lvl === c.lateTierStartLevel ? c.lateMilestoneBonusAt40 : 0;
  return baseAt40 + (lvl - c.lateTierStartLevel) * c.lateStepPerLevel + milestone;
}

export interface OrbitBladeCycleSpec {
  readonly activeSec: number;
  readonly offSec: number;
}

export interface WavePressureFloorSpec {
  readonly minute: number;
  readonly hpFloor: number;
  readonly kbResFloor: number;
  readonly contactDamage: number;
  readonly speedMul: number;
  readonly intervalMul: number;
}

/**
 * Live-run pacing overlays layered cleanly above the frozen Wave 0 raw oracle tables.
 * Tightens the unfocused early floor (Min 0-6) while rewarding focused synergy,
 * evolutions (starting at Min 7 chests), and Luck-scaled Gilded high-rolls.
 */
export const RUN_PACING_TUNING = deepFreeze({
  /** Breathed early incremental XP curve targeting Lv.2 around 00:18-00:26, Lv.5-7 at 02:45, and Evo1 at Min 7-10. */
  earlyRunXpThresholds: [16, 22, 36, 80, 116, 150, 184, 218, 252, 286] as readonly number[],
  earlyRunStepAfterTable: 30,
  lateRunXpStepMid: 42,
  lateRunXpStepHigh: 60,
  /** Smooth monotonic per-minute wave pressure floors from Min 0 through Min 15+ (damage climbs +2/min past Min 15). */
  wavePressureFloors: [
    { minute: 0, hpFloor: 6, kbResFloor: 0.0, contactDamage: 7, speedMul: 0.53, intervalMul: 0.88 },
    { minute: 1, hpFloor: 8, kbResFloor: 0.08, contactDamage: 9, speedMul: 0.67, intervalMul: 0.86 },
    { minute: 2, hpFloor: 13, kbResFloor: 0.14, contactDamage: 12, speedMul: 0.74, intervalMul: 0.84 },
    { minute: 3, hpFloor: 19, kbResFloor: 0.21, contactDamage: 14, speedMul: 0.79, intervalMul: 0.82 },
    { minute: 4, hpFloor: 30, kbResFloor: 0.28, contactDamage: 16, speedMul: 0.82, intervalMul: 0.8 },
    { minute: 5, hpFloor: 55, kbResFloor: 0.34, contactDamage: 18, speedMul: 0.85, intervalMul: 0.78 },
    { minute: 6, hpFloor: 92, kbResFloor: 0.38, contactDamage: 22, speedMul: 0.87, intervalMul: 0.76 },
    { minute: 7, hpFloor: 128, kbResFloor: 0.42, contactDamage: 24, speedMul: 0.89, intervalMul: 0.74 },
    { minute: 8, hpFloor: 164, kbResFloor: 0.44, contactDamage: 24, speedMul: 0.91, intervalMul: 0.72 },
    { minute: 9, hpFloor: 206, kbResFloor: 0.46, contactDamage: 28, speedMul: 0.93, intervalMul: 0.7 },
    { minute: 10, hpFloor: 250, kbResFloor: 0.48, contactDamage: 30, speedMul: 0.95, intervalMul: 0.68 },
    { minute: 11, hpFloor: 270, kbResFloor: 0.5, contactDamage: 32, speedMul: 0.97, intervalMul: 0.7 },
    { minute: 12, hpFloor: 315, kbResFloor: 0.52, contactDamage: 34, speedMul: 0.99, intervalMul: 0.68 },
    { minute: 13, hpFloor: 370, kbResFloor: 0.54, contactDamage: 36, speedMul: 1.01, intervalMul: 0.66 },
    { minute: 14, hpFloor: 430, kbResFloor: 0.56, contactDamage: 38, speedMul: 1.03, intervalMul: 0.64 },
    { minute: 15, hpFloor: 495, kbResFloor: 0.58, contactDamage: 40, speedMul: 1.05, intervalMul: 0.62 },
  ] as readonly WavePressureFloorSpec[],
  lateContactDamageStepPerMin: 2,
  maxContactDamageFloor: 48,
  /** Live-run Stage Boss & Heavy Warden HP multipliers targeting 20-45s on-curve TTKs without mutating frozen Wave 0 computeEnemyHp. */
  heavyWardenHpMul: 2.0,
  stageBossMin10HpMul: 7.6,
  stageBossMin15ExtraHpMul: 0.32,
  /** Authentic active/cooldown cadence for core Orbit Blades Lv 1-8 (Aegis Gyre evolution is continuous). */
  orbitBladesCycleSec: [
    { activeSec: 2.8, offSec: 2.4 },
    { activeSec: 3.0, offSec: 1.8 },
    { activeSec: 3.2, offSec: 1.4 },
    { activeSec: 3.4, offSec: 1.1 },
    { activeSec: 3.6, offSec: 0.9 },
    { activeSec: 3.8, offSec: 0.7 },
    { activeSec: 4.0, offSec: 0.5 },
    { activeSec: 4.2, offSec: 0.25 },
  ] as readonly OrbitBladeCycleSpec[],
  /** Core weapon mastery multiplier spikes (Lv 1-5 unchanged at 1.0x so unfocused scatter gets no free lift). */
  coreMasteryDamageMul: [1, 1, 1, 1, 1, 1.25, 1.5, 1.85] as readonly number[],
  evoMasteryBaseMul: 2.25,
  evoMasteryStepPerLevel: 0.3,
  pairedSynergyResonanceMinLevel: 5,
  pairedSynergyResonanceMul: 1.22,
  /** Hard 55% total Cooldown Reduction cap across passives, shrines, and Gilded perks (`cooldownMul >= 0.45`). */
  maxCooldownReduction: 0.55,
  minCooldownMul: 0.45,
  /** Lucky GILDED high-roll level-up card odds (9% base, modest Luck scaling, capped at 22%). */
  gildedRollBaseChance: 0.09,
  gildedRollLuckScale: 0.5,
  gildedRollMaxChance: 0.22,
  gildedMightSurge: 0.3,
  gildedAreaSurge: 0.3,
  gildedBonusProjectiles: 2,
});

/** Computes incremental XP needed during a live run while leaving frozen `xpRequiredForNextLevel` untouched. */
export function computeRunXpToNext(level: number): number {
  const lvl = Math.max(1, Math.floor(level));
  const table = RUN_PACING_TUNING.earlyRunXpThresholds;
  if (lvl <= table.length) {
    return table[lvl - 1]!;
  }
  const c = JUICE_CURVES.levelXpCurve;
  const lastTable = table[table.length - 1]!;
  if (lvl <= c.earlyTierEndLevel) {
    return lastTable + (lvl - table.length) * RUN_PACING_TUNING.earlyRunStepAfterTable;
  }
  const at19 = lastTable + (c.earlyTierEndLevel - table.length) * RUN_PACING_TUNING.earlyRunStepAfterTable;
  if (lvl <= 29) {
    return at19 + (lvl - c.earlyTierEndLevel) * RUN_PACING_TUNING.lateRunXpStepMid;
  }
  const at29 = at19 + (29 - c.earlyTierEndLevel) * RUN_PACING_TUNING.lateRunXpStepMid;
  return at29 + (lvl - 29) * RUN_PACING_TUNING.lateRunXpStepHigh;
}

/**
 * Resolves a chest jackpot count (`1`, `3`, or `5`) given a uniform roll in `[0, 1)`.
 * Five-item and three-item chances scale proportionally with `luckMul` and cap below 100%.
 */
export function resolveChestItemCount(
  roll01: number,
  profileId: ChestProfileId = 'standard_late',
  luckMul = 1,
): ChestItemCount {
  const profile = CHEST_JACKPOT_PROFILES[profileId];
  const luck = Number.isFinite(luckMul) ? Math.max(0.1, luckMul) : 1;
  const r = Number.isFinite(roll01) ? Math.max(0, Math.min(0.999999, roll01)) : 0.999999;
  const maxBonus = JUICE_CURVES.defaultChestMultiWeightsNormalized.maxCombinedBonusChancePct / 100;
  const rawFive = (profile.fiveItemChancePct / 100) * luck;
  const rawThree = (profile.threeItemChancePct / 100) * luck;
  const totalBonus = rawFive + rawThree;
  const scale = totalBonus > maxBonus && totalBonus > 0 ? maxBonus / totalBonus : 1;
  const fiveCutoff = rawFive * scale;
  const threeCutoff = fiveCutoff + rawThree * scale;
  if (r < fiveCutoff) {
    return 5;
  }
  if (r < threeCutoff) {
    return 3;
  }
  return 1;
}
