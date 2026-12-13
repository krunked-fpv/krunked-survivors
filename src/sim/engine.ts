import {
  BASE_HERO_STATS,
  CHEST_JACKPOT_PROFILES,
  CORE_WEAPONS,
  DESTRUCTIBLE_SPAWN_ORACLE,
  DISPLAY_CONTRACT,
  EVOLVED_WEAPONS,
  JUICE_CURVES,
  PALETTE,
  PASSIVE_RELICS,
  RUN_PACING_TUNING,
  UNIT_SCALE,
  computeEnemyHp,
  computeRunXpToNext,
  getWaveForTimeSec,
  getWeaponLevelStats,
  resolveChestItemCount,
  snapshotPrevTransform,
  type BossRole,
  type ChestItemCount,
  type ChestProfileId,
  type EnemyArchetype,
  type InputSnapshot,
  type InterpolatedTransform,
  type PassiveId,
  type SeededRng,
  type WavePressureFloorSpec,
  type WeaponId,
} from '../contracts/index.ts';
import {
  SPIKE_WAVE_LABELS,
  WAVE_DIRECTOR_BANNER_SEC,
  WAVE_DIRECTOR_ROTATION,
  computeWaveDirectorCyclePlan,
  getBiomeById,
  type BiomeDefinition,
  type BiomeId,
} from './biomes.ts';
import { getHeroById, type HeroId } from './heroes.ts';
import { computeMetaBonuses, type ArmoryUpgradeId } from './meta.ts';
import { createSeededRng, hashCoords2D } from './rng.ts';
import {
  SHRINE_AMBUSH_BASE_PACK,
  SHRINE_AMBUSH_MAX_PACK,
  SHRINE_AMBUSH_RADIUS_MAX_PX,
  SHRINE_AMBUSH_RADIUS_MIN_PX,
  SHRINE_BEACON_MAX_DIST_PX,
  SHRINE_CHARGE_DURATION_SEC,
  SHRINE_CHARGE_RADIUS_PX,
  SHRINE_DECAY_SPEED_RATIO,
  SHRINE_DEFAULT_CRIT_MULTIPLIER,
  SHRINE_FIRST_MAX_DIST_PX,
  SHRINE_FIRST_MIN_DIST_PX,
  SHRINE_MAX_BOONS_PER_RUN,
  SHRINE_MIN_SPACING_PX,
  SHRINE_NEARBY_TARGET_COUNT,
  SHRINE_PEDESTAL_RADIUS_PX,
  SHRINE_SHOCKWAVE_IMPULSE_PX,
  SHRINE_SHOCKWAVE_RADIUS_PX,
  SHRINE_SPAWN_MAX_DIST_PX,
  SHRINE_SPAWN_MIN_DIST_PX,
  SHRINE_TRIBUTE_GOLD,
  SHRINE_TRIBUTE_HEAL_RATIO,
  getShrineBlessingById,
  rollShrineBlessingOffers,
} from './shrines.ts';
import type {
  ActiveSpikeWaveState,
  ChestRevealState,
  ChestRewardEntry,
  ChestSpriteTier,
  DamageNumberTier,
  EnemyEntity,
  EnemyProjectileEntity,
  EnemyTierCategory,
  GildedBonusKind,
  GroundHazardEntity,
  PerkOffer,
  PickupKind,
  PlayerState,
  PlaytestCommand,
  RunicShrineEntity,
  ScheduledSwarmEvent,
  ShrineBlessingId,
  SimAudioCue,
  SimState,
  SpikeWaveEventKind,
  VfxParticleEntity,
  WeaponRunStats,
  WeaponSlotState,
  WorldPropEntity,
  XpGemEntity,
  XpGemVisualTier,
} from './types.ts';
import { stepProjectiles, stepWeapons, type WeaponCombatHooks } from './weapons.ts';

const MAX_DAMAGE_NUMBERS = 96;
const MAX_PARTICLES = 220;
const MAX_JUICE_PARTICLES = 180;
const SPATIAL_CELL_PX = 28;
const DEFAULT_VIEW_WIDTH = 640;
const DEFAULT_VIEW_HEIGHT = 360;
const SPAWN_MARGIN_X = 40;
const SPAWN_MARGIN_TOP = 36;
const SPAWN_MARGIN_BOTTOM = 52;
const ALL_WEAPON_IDS: readonly WeaponId[] = Object.keys(CORE_WEAPONS) as WeaponId[];
const ALL_PASSIVE_IDS: readonly PassiveId[] = Object.keys(PASSIVE_RELICS) as PassiveId[];

/**
 * Active stage victory clock in seconds (`30:00`), anchored directly to frozen
 * `UNIT_SCALE.stageTimeLimitSec` (`1800s`) so the full minute 0–15 parity window
 * and late-game waves remain reachable during live play.
 */
export const STAGE_VICTORY_TIME_SEC = UNIT_SCALE.stageTimeLimitSec;

const RING_ENCIRCLEMENT_COUNT = 16;
const PERIODIC_RING_DISABLED_SEC = 1e9;
const PERIODIC_RING_DURATION_SEC = 24;
const RING_MEMBER_SPEED_MUL = 1.18;
const PERIODIC_RING_HP_MUL = 1.65;
const SWARM_RUSH_PACK_SIZE = 6;
const TIMED_SURGE_PACK_SIZE = 12;
const SWARM_TIMER_EPS = 1e-9;
const MAX_GROUND_HAZARDS = 24;

export const MAX_COOLDOWN_REDUCTION = RUN_PACING_TUNING.maxCooldownReduction;
export const MIN_COOLDOWN_MUL = RUN_PACING_TUNING.minCooldownMul;
export const HEX_HAZARD_FLASH_SEC = 0.3;

export const ARCHER_TELEGRAPH_SEC = 0.65;
export const ARCHER_ARROW_SPEED_PX = 118;
export const ARCHER_COOLDOWN_SEC = 3.4;
const ARCHER_MIN_RANGE_PX = 44;
const ARCHER_MAX_RANGE_PX = 235;
const ARCHER_ARROW_RADIUS_PX = 3;
const ARCHER_ARROW_LIFETIME_SEC = 2.6;
const MAX_ENEMY_PROJECTILES = 28;

export const GILDED_ROLL_BASE_CHANCE = RUN_PACING_TUNING.gildedRollBaseChance;
export const GILDED_ROLL_MAX_CHANCE = RUN_PACING_TUNING.gildedRollMaxChance;

/** Linear player movement response multipliers anchored to 60 Hz fixed ticks. */
export const PLAYER_ACCEL_RATE_MUL = 26;
export const PLAYER_REVERSE_ACCEL_MUL = 1.75;
/** Full-speed halt completes in ~2.5 fixed ticks (<= 3 ticks), eliminating exponential drift. */
export const PLAYER_STOP_DECEL_MUL = 24;

/** Tight camera follow snap with micro-deadband (logical px) to eliminate idle micro-jitter. */
export const CAMERA_DEADBAND_PX = 1.25;
export const CAMERA_FOLLOW_SNAP_RATE = 30;

/** Stage 1 base speed parity factors against `WAVE_TIMELINE` logical px/s. */
export const ENEMY_SPEED_PARITY_MUL = 0.88;
export const BOSS_SPEED_PARITY_MUL = 0.85;

/** Player contact survivability anchored directly to frozen oracle stats (180 ms i-frames, 0 base regen, no radial hurt shield). */
export const PLAYER_CONTACT_INVULN_SEC = BASE_HERO_STATS.contactInvulnMs / 1000;
export const PLAYER_BASE_REGEN_PER_SEC = BASE_HERO_STATS.baseRegenPerSec;
export const PLAYER_BASE_PICKUP_RADIUS_PX = 42;
export const CONTACT_PUSHBACK_RADIUS_PX = 0;
export const CONTACT_PUSHBACK_IMPULSE_PX = 0;
export const ROSARY_BASE_DROP_CHANCE = 0.04;
export const ROSARY_MAX_DROP_CHANCE = 0.07;
export const ROSARY_FLASH_SEC = 0.32;
export const ROAST_HEAL_AMOUNT = 35;

/** Snappy outward anticipation recoil duration before XP gems whip inward (~110 ms, synced with JUICE_CURVES). */
export const XP_SLINGSHOT_HOP_SEC = JUICE_CURVES.magnet.anticipationHopDurationMs / 1000;
/** Vacuum Magnet pull floor: speed >= captureDist / 1.45 so full-map gems land well inside 2.0 s (incl. the pop). */
export const VACUUM_PULL_BUDGET_SEC = 1.45;
/** Non-boss Freeze Clock duration and shatter crit bonus. */
export const FREEZE_CLOCK_DURATION_SEC = 5.5;
export const FREEZE_CLOCK_SHATTER_CRIT_BONUS = 0.35;
/** Gold Fever casino burst duration and pouch multiplier. */
export const GOLD_FEVER_DURATION_SEC = 7.0;
export const GOLD_FEVER_POUCH_MUL = 2.0;
/** Crimson hurt vignette duration on player damage. */
export const HURT_VIGNETTE_DURATION_SEC = 0.38;
/** Death Defiance Revival burst parameters. */
export const REVIVAL_INVULN_SEC = 1.8;
export const REVIVAL_HP_RESTORE_RATIO = 0.5;
export const REVIVAL_SHOCKWAVE_RADIUS_PX = 148;
export const REVIVAL_FLASH_SEC = 0.42;
/** World-px lift of the REVIVED! callout anchor above the hero (clears the 2x-popped lethal damage numeral). */
const REVIVED_CALLOUT_LIFT_PX = 32;
/**
 * Budgeted 2-3 fixed-tick micro hit-stop durations (never used on swarmer kills). Every request is hard-capped
 * at HIT_STOP_MAX_MS (3 ticks @ 60 Hz) so no event can queue the legacy 65-120 ms (4-7 tick) freezes.
 */
export const HIT_STOP_MAX_MS = 50;
export const HIT_STOP_ELITE_KILL_MS = 35;
export const HIT_STOP_BOSS_KILL_MS = 50;
export const HIT_STOP_ROSARY_MS = 45;
export const HIT_STOP_REVIVAL_MS = 50;
export const HIT_STOP_EVOLUTION_MS = 50;

export interface WaveOnboardingScaling {
  readonly speedMul: number;
  readonly hpMul: number;
  readonly damageMul: number;
  readonly intervalMul: number;
}

/** Returns minute-scaled HP, knockback-resistance, contact-damage, speed, and interval floors for `elapsedSec`. */
export function getWavePressureProfile(elapsedSec: number): WavePressureFloorSpec {
  const minute = Math.max(0, Math.floor(Number.isFinite(elapsedSec) ? elapsedSec / 60 : 0));
  const table = RUN_PACING_TUNING.wavePressureFloors;
  if (minute < table.length) {
    return table[minute]!;
  }
  const tail = table[table.length - 1]!;
  const extraMinutes = minute - tail.minute;
  const contactDamage = Math.min(
    RUN_PACING_TUNING.maxContactDamageFloor,
    tail.contactDamage + extraMinutes * RUN_PACING_TUNING.lateContactDamageStepPerMin,
  );
  return { ...tail, minute, contactDamage };
}

/** Clean minute-scaled contact damage floor (`Min 0: 7`, `Min 2: 12`, `Min 5: 18`, `Min 8+: 24+`). */
export function getScaledContactDamage(elapsedSec: number): number {
  return getWavePressureProfile(elapsedSec).contactDamage;
}

/** Smooth per-minute speed and spawn cadence multipliers backed by `getWavePressureProfile`. */
export function getWaveOnboardingScaling(elapsedSec: number): WaveOnboardingScaling {
  const profile = getWavePressureProfile(elapsedSec);
  return {
    speedMul: profile.speedMul,
    hpMul: 1.0,
    damageMul: 1.0,
    intervalMul: profile.intervalMul,
  };
}

/** Computes the hard-capped cooldown multiplier (`>= 0.45`, i.e., `<= 55%` total Cooldown Reduction). */
export function computeCappedCooldownMul(rawCooldownDelta: number): number {
  const safeDelta = Number.isFinite(rawCooldownDelta) ? rawCooldownDelta : 0;
  const totalCdr = Math.min(MAX_COOLDOWN_REDUCTION, Math.max(0, -safeDelta));
  return Math.max(MIN_COOLDOWN_MUL, 1 - totalCdr);
}

/** Effective probability that an eligible level-up offer upgrades into a GILDED high-roll card (modestly Luck-scaled). */
export function computeGildedRollChance(luckMul: number): number {
  const luck = Number.isFinite(luckMul) ? Math.max(0.5, luckMul) : 1;
  const luckFactor = 1 + (luck - 1) * RUN_PACING_TUNING.gildedRollLuckScale;
  return Math.max(0, Math.min(GILDED_ROLL_MAX_CHANCE, GILDED_ROLL_BASE_CHANCE * luckFactor));
}

/** Computes Vanguard Wave armored knockback resistance strictly within `[0.75, 0.90]` across minutes & stages. */
export function computeVanguardKnockbackResistance(elapsedSec: number, biome: Readonly<BiomeDefinition>): number {
  const minuteFrac = Math.min(1, Math.max(0, (Number.isFinite(elapsedSec) ? elapsedSec : 0) / 900));
  const raw =
    biome.waveDirector.vanguardKbResBase +
    minuteFrac * (biome.waveDirector.vanguardKbResMax - biome.waveDirector.vanguardKbResBase);
  return Math.max(0.75, Math.min(0.9, raw));
}

/** Computes Hex Barrage telegraph countdown duration strictly within `[1.0, 1.2]` seconds. */
export function computeHexBarrageWindupSec(elapsedSec: number, biome: Readonly<BiomeDefinition>): number {
  const minuteFrac = Math.min(1, Math.max(0, (Number.isFinite(elapsedSec) ? elapsedSec : 0) / 900));
  return Math.max(1.0, Math.min(1.2, biome.waveDirector.hexWindupBaseSec - minuteFrac * 0.14));
}

/** Computes Ring Encirclement closing speed multiplier escalating strictly across minutes & stages. */
export function computeRingClosingSpeedMul(elapsedSec: number, biome: Readonly<BiomeDefinition>): number {
  const minuteFrac = Math.min(1, Math.max(0, (Number.isFinite(elapsedSec) ? elapsedSec : 0) / 900));
  return 1.12 + minuteFrac * 0.48 + biome.waveDirector.ringCloseSpeedBonus;
}

function ensureWeaponStats(state: SimState, weaponId: WeaponId): WeaponRunStats {
  let entry = state.weaponStats[weaponId];
  if (!entry) {
    entry = { damage: 0, kills: 0 };
    state.weaponStats[weaponId] = entry;
  }
  return entry;
}

/** Fixed-step camera follow helper snapping pre-tick transform before advancing. */
export function stepCameraFollow(
  camera: InterpolatedTransform,
  targetX: number,
  targetY: number,
  dtSec: number,
): void {
  snapshotPrevTransform(camera);
  const dx = targetX - camera.x;
  const dy = targetY - camera.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= CAMERA_DEADBAND_PX) {
    return;
  }
  const excess = dist - CAMERA_DEADBAND_PX;
  if (excess < 0.08) {
    const snap = excess / dist;
    camera.x += dx * snap;
    camera.y += dy * snap;
    return;
  }
  const blend = 1 - Math.exp(-CAMERA_FOLLOW_SNAP_RATE * dtSec);
  const step = excess * blend;
  camera.x += (dx / dist) * step;
  camera.y += (dy / dist) * step;
}

export const MAX_KNOCKBACK_SPEED_PX =
  JUICE_CURVES.knockback.maxDisplacementLogicalPx * JUICE_CURVES.knockback.decayRatePerSec;
const RECOIL_DECAY_PER_SEC = 48;

function snapshotAllMovableTransforms(state: SimState): void {
  snapshotPrevTransform(state.player);
  snapshotPrevTransform(state.camera);
  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    snapshotPrevTransform(e);
    e.prevRecoilX = e.recoilX;
    e.prevRecoilY = e.recoilY;
  }
  for (let i = 0; i < state.projectiles.length; i += 1) {
    snapshotPrevTransform(state.projectiles[i]!);
  }
  for (let i = 0; i < state.enemyProjectiles.length; i += 1) {
    snapshotPrevTransform(state.enemyProjectiles[i]!);
  }
  for (let i = 0; i < state.gems.length; i += 1) {
    snapshotPrevTransform(state.gems[i]!);
  }
  for (let i = 0; i < state.pickups.length; i += 1) {
    snapshotPrevTransform(state.pickups[i]!);
  }
  for (let i = 0; i < state.chests.length; i += 1) {
    snapshotPrevTransform(state.chests[i]!);
  }
}

/** Updates the logical viewport bounds used for aspect-adaptive offscreen spawning. */
export function setSimViewport(state: SimState, logicalWidth: number, logicalHeight: number): void {
  state.viewWidth = Number.isFinite(logicalWidth) ? Math.max(160, Math.round(logicalWidth)) : DEFAULT_VIEW_WIDTH;
  state.viewHeight = Number.isFinite(logicalHeight) ? Math.max(180, Math.round(logicalHeight)) : DEFAULT_VIEW_HEIGHT;
  // If resized before the first simulation tick (e.g. tall portrait launch), push any opening spawn strictly offscreen.
  if (state.tick === 0 && state.enemies.length > 0) {
    const halfW = Math.max(160, state.viewWidth * 0.5);
    const halfH = Math.max(180, state.viewHeight * 0.5);
    for (let i = 0; i < state.enemies.length; i += 1) {
      const e = state.enemies[i]!;
      const dx = e.x - state.player.x;
      const dy = e.y - state.player.y;
      const offX = Math.abs(dx) >= halfW + SPAWN_MARGIN_X;
      const offTop = dy <= -(halfH + SPAWN_MARGIN_TOP);
      const offBottom = dy >= halfH + SPAWN_MARGIN_BOTTOM;
      if (!offX && !offTop && !offBottom) {
        const ang = dx === 0 && dy === 0 ? (Math.PI * 2 * i) / state.enemies.length : Math.atan2(dy, dx);
        const pos = computeOffscreenSpawnPoint(state, ang, 8 + (i % 4) * 8);
        e.x = pos.x;
        e.y = pos.y;
        snapshotPrevTransform(e);
      }
    }
  }
}

/** Projects a direction angle strictly outside the active logical viewport plus sprite margin. */
export function computeOffscreenSpawnPoint(
  state: Readonly<Pick<SimState, 'player' | 'viewWidth' | 'viewHeight'>>,
  angle: number,
  extraDist = 0,
): { readonly x: number; readonly y: number } {
  const halfW = Math.max(160, state.viewWidth * 0.5);
  const halfH = Math.max(180, state.viewHeight * 0.5);
  const pad = Math.max(0, extraDist);
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const boundX = halfW + SPAWN_MARGIN_X + pad;
  const boundY = (dy >= 0 ? halfH + SPAWN_MARGIN_BOTTOM : halfH + SPAWN_MARGIN_TOP) + pad;
  const tx = Math.abs(dx) > 1e-6 ? boundX / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const ty = Math.abs(dy) > 1e-6 ? boundY / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  return {
    x: state.player.x + dx * t,
    y: state.player.y + dy * t,
  };
}

function findPairedWeaponForPassive(passiveId: PassiveId): WeaponId | null {
  for (let i = 0; i < ALL_WEAPON_IDS.length; i += 1) {
    const wid = ALL_WEAPON_IDS[i]!;
    if (CORE_WEAPONS[wid].pairedPassiveId === passiveId) {
      return wid;
    }
  }
  return null;
}

function allocId(state: SimState): number {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  return id;
}

/** One tick of a full evolved loadout plus loot and kills; anything past this is inaudible anyway. */
const MAX_CUES_PER_TICK = 24;

function emitCue(state: SimState, cue: SimAudioCue): void {
  if (state.audioCues.length < MAX_CUES_PER_TICK && !state.audioCues.includes(cue)) {
    state.audioCues.push(cue);
  }
}

/** This many weapon kills inside the window (0.5 s at 60 Hz) ring the multi-kill payoff, then the count starts over. */
const MULTI_KILL_COUNT = 4;
const MULTI_KILL_WINDOW_TICKS = 30;

function emitKillCues(state: SimState, enemy: EnemyEntity, wasCrit: boolean): void {
  emitCue(state, enemy.isElite ? 'kill_elite' : 'kill');
  if (wasCrit) {
    emitCue(state, 'crit');
  }
  const recent = state.recentKillTicks;
  recent.push(state.tick);
  while (state.tick - recent[0]! > MULTI_KILL_WINDOW_TICKS) {
    recent.shift();
  }
  if (recent.length >= MULTI_KILL_COUNT) {
    recent.length = 0;
    emitCue(state, 'multi_kill');
  }
  state.multiKillStreak += 1;
  state.multiKillStreakTimerSec = 0.9;
  const streak = state.multiKillStreak;
  if (
    streak === 5 ||
    streak === 8 ||
    streak === 12 ||
    streak === 16 ||
    streak === 20 ||
    (streak >= 25 && streak % 5 === 0)
  ) {
    pushCosmeticCallout(state, enemy.x, enemy.y - enemy.radius - 6, `x${streak}!`, 'crit', true);
  }
}

/** Deterministic cosmetic floating callout that consumes zero gameplay PRNG draws. */
function pushCosmeticCallout(
  state: SimState,
  x: number,
  y: number,
  text: string,
  tier: DamageNumberTier,
  isStatus = true,
): void {
  if (state.damageNumbers.length >= MAX_DAMAGE_NUMBERS) {
    state.damageNumbers.shift();
  }
  const h = hashCoords2D(state.tick, state.damageNumbers.length + 1, 919);
  const jitterX = (((h & 15) / 15) * 2 - 1) * 4;
  const spawnX = x + jitterX;
  const spawnY = y - (isStatus ? 18 : 10);
  const cosmeticId = -(state.tick * 128 + state.damageNumbers.length + 1);
  state.damageNumbers.push({
    id: cosmeticId,
    entityId: 0,
    isStatus,
    prevX: spawnX,
    prevY: spawnY,
    x: spawnX,
    y: spawnY,
    vx: (((h >>> 4) & 7) - 3.5) * 2.4,
    vy: -44,
    text,
    tier,
    ageSec: 0,
    lifetimeSec: 0.78,
  });
}

function pushJuiceParticle(state: SimState, particle: VfxParticleEntity): void {
  if (state.juiceParticles.length >= MAX_JUICE_PARTICLES) {
    state.juiceParticles.shift();
  }
  state.juiceParticles.push(particle);
}

/** Deterministic cosmetic 1x pixel sparkle burst that consumes zero gameplay PRNG draws and never alters `state.particles.length`. */
function pushDeterministicSparks(
  state: SimState,
  x: number,
  y: number,
  count: number,
  colors: readonly string[],
  speedMin: number,
  speedMax: number,
  lifetimeSec: number,
  salt: number,
): void {
  for (let i = 0; i < count; i += 1) {
    const h = hashCoords2D(state.tick + i * 17, Math.round(x) ^ Math.round(y), salt + i * 31);
    const ang = ((h & 1023) / 1024) * Math.PI * 2;
    const frac = ((h >>> 10) & 255) / 256;
    const spd = speedMin + frac * (speedMax - speedMin);
    const color = colors[i % colors.length] ?? PALETTE.textPrimary;
    pushJuiceParticle(state, {
      prevX: x,
      prevY: y,
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - 12,
      size: ((h >>> 18) & 3) === 0 ? 2 : 1,
      color,
      prevAgeSec: 0,
      ageSec: 0,
      lifetimeSec: lifetimeSec * (0.75 + (((h >>> 20) & 31) / 32) * 0.45),
      kind: 'pixel',
      spriteKey: null,
      maxRadius: 0,
    });
  }
}

/**
 * Shared kill-accounting hook for Gold Fever: every enemy kill path (weapon hits & DoTs, Rosary wipes,
 * Revival shockwaves, debug kill-all) routes through here so active Fever always showers bonus Gold.
 * Deterministic (zero PRNG draws).
 */
function awardGoldFeverKill(state: SimState, enemy: Readonly<EnemyEntity>): void {
  if (state.goldFeverSec <= 0) {
    return;
  }
  const rawFeverCoin = enemy.category === 'boss' ? 25 : enemy.isElite ? 8 : enemy.category === 'standard' ? 3 : 2;
  const feverCoins = Math.max(1, scaleGoldGain(state, rawFeverCoin));
  state.gold += feverCoins;
  state.goldFeverCoinsEarned += feverCoins;
  pushDeterministicSparks(
    state,
    enemy.x,
    enemy.y - 6,
    enemy.isElite ? 6 : 3,
    ['#ffd166', PALETTE.accentAmberBright, PALETTE.accentAmber],
    32,
    92,
    0.36,
    701,
  );
}

/** Quantized directional camera kick impulse (clamped to <= 4.5 logical px). */
function applyCameraKick(state: SimState, dirX: number, dirY: number, magPx: number): void {
  const len = Math.hypot(dirX, dirY);
  const nx = len > 1e-4 ? dirX / len : -state.player.facingX || 1;
  const ny = len > 1e-4 ? dirY / len : -state.player.facingY;
  state.camKickX += nx * magPx;
  state.camKickY += ny * magPx;
  const curMag = Math.hypot(state.camKickX, state.camKickY);
  if (curMag > 4.5) {
    const clamp = 4.5 / curMag;
    state.camKickX *= clamp;
    state.camKickY *= clamp;
  }
}

function classifyXpGem(value: number): { readonly tier: XpGemVisualTier; readonly spriteKey: string } {
  const rounded = Math.max(1, Math.round(value));
  if (rounded >= 50) {
    return { tier: 'vault_cluster', spriteKey: 'pickup.xp_prismatic' };
  }
  if (rounded >= 10) {
    return { tier: 'prism', spriteKey: 'pickup.xp_violet' };
  }
  if (rounded >= 2) {
    return { tier: 'diamond', spriteKey: 'pickup.xp_amber' };
  }
  return { tier: 'shard', spriteKey: 'pickup.xp_cyan' };
}

const XP_TIER_CUES: Readonly<Record<XpGemVisualTier, SimAudioCue>> = {
  shard: 'xp',
  diamond: 'xp_amber',
  prism: 'xp_violet',
  vault_cluster: 'xp_prismatic',
};
const XP_TIER_RANK: Readonly<Record<XpGemVisualTier, number>> = { shard: 0, diamond: 1, prism: 2, vault_cluster: 3 };

const CHEST_FANFARE_CUES: Readonly<Record<ChestItemCount, SimAudioCue>> = { 1: 'chest_1', 3: 'chest_3', 5: 'chest_5' };

function chestSpriteForCount(count: ChestItemCount, canEvolve: boolean): ChestSpriteTier {
  if (count >= 5) {
    return 'chest.royal';
  }
  if (count === 3) {
    return canEvolve ? 'chest.arcane' : 'chest.iron';
  }
  return canEvolve ? 'chest.arcane' : 'chest.wood';
}

function createInitialWeaponSlot(weaponId: WeaponId): WeaponSlotState {
  return {
    weaponId,
    level: 1,
    evolvedId: null,
    // Snappy opening salvo so Wave 1 action clicks right away
    cooldownSec: weaponId === 'orbit_blades' ? 0.1 : 0.25,
    pendingRepeats: 0,
    volleyTotal: 0,
    repeatIntervalSec: 0,
    repeatTimerSec: 0,
    orbitPhase: 0,
    orbitActiveSec: 0,
  };
}

function createPlayer(
  heroId: HeroId,
  metaRanks?: Readonly<Partial<Record<ArmoryUpgradeId, number>>>,
): PlayerState {
  const hero = getHeroById(heroId);
  const meta = computeMetaBonuses(metaRanks);
  const baseMaxHp = hero.maxHp + meta.maxHpBonus;
  return {
    prevX: 0,
    prevY: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facingX: 1,
    facingY: 0,
    faceRight: true,
    hp: baseMaxHp,
    maxHp: baseMaxHp,
    xp: 0,
    xpToNext: computeRunXpToNext(1),
    level: 1,
    invulnSec: 0,
    hitFlashSec: 0,
    walkPhase: 0,
    dustTimerSec: 0,
    regenAccum: 0,
    moveSpeedMul: hero.speedMul + meta.moveSpeedBonus,
    mightMul: hero.mightMul + meta.mightBonus,
    cooldownMul: computeCappedCooldownMul(meta.cooldownDelta),
    areaMul: BASE_HERO_STATS.areaMul,
    durationMul: BASE_HERO_STATS.durationMul,
    luckMul: hero.luckMul,
    bonusAmount: BASE_HERO_STATS.bonusAmount,
    gildedMightBonus: 0,
    gildedAreaBonus: 0,
    gildedAmountBonus: 0,
    shrineMightBonus: 0,
    shrineCooldownDelta: 0,
    shrineAreaBonus: 0,
    shrinePickupRadiusBonus: 0,
    shrineMaxHpBonus: 0,
    shrineMoveSpeedBonus: 0,
    metaMightBonus: meta.mightBonus,
    metaMaxHpBonus: meta.maxHpBonus,
    metaArmor: meta.armorFlat,
    metaMoveSpeedBonus: meta.moveSpeedBonus,
    metaCooldownDelta: meta.cooldownDelta,
    metaPickupRadiusBonus: meta.pickupRadiusBonus,
    rerollsLeft: meta.rerollsPerRun,
    revivalsLeft: meta.revivalsPerRun,
    revivalsUsed: 0,
    critChanceBonus: 0,
    xpGainMul: 1,
    goldGainMul: 1,
    shrineBlessings: {},
    regenPerSec: BASE_HERO_STATS.baseRegenPerSec + PLAYER_BASE_REGEN_PER_SEC,
    pickupRadius: PLAYER_BASE_PICKUP_RADIUS_PX * (1 + meta.pickupRadiusBonus),
    cursedStrikes: hero.cursedStrikes,
    weapons: [createInitialWeaponSlot(hero.starterWeapon)],
    passives: [],
  };
}

function recalcPassiveDerivedStats(state: SimState): void {
  const hero = getHeroById(state.heroId);
  const p = state.player;
  const oldMax = p.maxHp;

  let maxHpBonus = 0;
  let cdDelta = 0;
  let durBonus = 0;
  let luckBonus = 0;
  let amountBonus = 0;
  let areaBonus = 0;
  let regenBonus = 0;
  let magnetMul = 1;

  for (let i = 0; i < p.passives.length; i += 1) {
    const slot = p.passives[i]!;
    const spec = PASSIVE_RELICS[slot.passiveId];
    for (let lv = 0; lv < slot.level && lv < spec.perLevelDeltas.length; lv += 1) {
      const delta = spec.perLevelDeltas[lv]!;
      switch (spec.stat) {
        case 'maxHp':
          maxHpBonus += delta;
          break;
        case 'cooldown':
          cdDelta += delta;
          break;
        case 'duration':
          durBonus += delta;
          break;
        case 'luck':
          luckBonus += delta;
          break;
        case 'amount':
          amountBonus += delta;
          break;
        case 'area':
          areaBonus += delta;
          break;
        case 'regen':
          regenBonus += delta;
          break;
        case 'magnet':
          magnetMul *= 1 + delta;
          break;
      }
    }
  }

  p.maxHp = Math.round(hero.maxHp * (1 + maxHpBonus)) + p.shrineMaxHpBonus + p.metaMaxHpBonus;
  if (p.maxHp > oldMax) {
    p.hp = Math.min(p.maxHp, p.hp + (p.maxHp - oldMax));
  }
  p.moveSpeedMul = hero.speedMul + p.shrineMoveSpeedBonus + p.metaMoveSpeedBonus;
  // Additive stat buckets prevent exponential compounding across Hero / Passive / Shrine / Gilded / Armory sources.
  p.mightMul = hero.mightMul + p.gildedMightBonus + p.shrineMightBonus + p.metaMightBonus;
  p.cooldownMul = computeCappedCooldownMul(cdDelta + p.shrineCooldownDelta + p.metaCooldownDelta);
  p.durationMul = 1 + durBonus;
  p.luckMul = hero.luckMul + luckBonus;
  p.bonusAmount = Math.round(amountBonus) + p.gildedAmountBonus;
  p.areaMul = 1 + areaBonus + p.gildedAreaBonus + p.shrineAreaBonus;
  p.regenPerSec = BASE_HERO_STATS.baseRegenPerSec + PLAYER_BASE_REGEN_PER_SEC + regenBonus;
  p.pickupRadius = PLAYER_BASE_PICKUP_RADIUS_PX * (magnetMul + p.shrinePickupRadiusBonus + p.metaPickupRadiusBonus);
}

function scaleGoldGain(state: Readonly<Pick<SimState, 'player'>>, rawGold: number): number {
  return Math.max(0, Math.round(rawGold * state.player.goldGainMul));
}

function resumeNextOverlayOrPlay(state: SimState, rng: SeededRng): void {
  if (state.pendingShrineBlessings > 0) {
    state.shrineOffers = rollShrineBlessingOffers(state, rng);
    state.mode = 'shrine_blessing';
  } else if (state.pendingLevelUps > 0) {
    state.perkOffers = rollPerkOffers(state, rng);
    state.mode = 'level_up';
    emitCue(state, 'levelup');
  } else {
    state.mode = 'playing';
  }
}

/** Applies one stack of a permanent Runic Shrine blessing to the active run state. */
export function applyShrineBlessing(state: SimState, id: ShrineBlessingId): void {
  const def = getShrineBlessingById(id);
  const p = state.player;
  const hpBefore = p.hp;
  p.shrineBlessings[id] = (p.shrineBlessings[id] ?? 0) + 1;
  p.shrineMightBonus += def.mightBonus;
  p.shrineCooldownDelta += def.cooldownDelta;
  p.shrineAreaBonus += def.areaBonus;
  p.shrinePickupRadiusBonus += def.pickupRadiusBonus;
  p.shrineMaxHpBonus += def.maxHpBonus;
  p.shrineMoveSpeedBonus += def.moveSpeedBonus;
  p.critChanceBonus += def.critChanceBonus;
  p.xpGainMul += def.xpGainBonus;
  p.goldGainMul += def.goldGainBonus;
  state.enemySpeedMul += def.enemySpeedBonus;
  recalcPassiveDerivedStats(state);
  if (def.healMaxHpRatio > 0) {
    const restore = Math.round(p.maxHp * def.healMaxHpRatio);
    p.hp = Math.min(p.maxHp, hpBefore + restore);
  }
}

export function applyShrineBlessingChoice(state: SimState, index: number, rng: SeededRng): boolean {
  if (state.mode !== 'shrine_blessing') {
    return false;
  }
  const offer = state.shrineOffers[index];
  if (!offer) {
    return false;
  }
  applyShrineBlessing(state, offer.id);
  state.bannerText = `${offer.title.toUpperCase()} GRANTED`;
  state.bannerTimerSec = 1.8;
  state.pendingShrineBlessings = Math.max(0, state.pendingShrineBlessings - 1);
  state.shrineOffers = [];
  resumeNextOverlayOrPlay(state, rng);
  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
  return true;
}

function pushDamageNumber(
  state: SimState,
  x: number,
  y: number,
  text: string,
  tier: DamageNumberTier,
  rng: SeededRng,
  entityId = 0,
  isStatus = false,
): void {
  if (state.damageNumbers.length >= MAX_DAMAGE_NUMBERS) {
    state.damageNumbers.shift();
  }
  let sameEntityStack = 0;
  if (entityId > 0) {
    for (let i = state.damageNumbers.length - 1; i >= 0; i -= 1) {
      const existing = state.damageNumbers[i]!;
      if (existing.entityId === entityId && existing.isStatus === isStatus && existing.ageSec < 0.34) {
        sameEntityStack += 1;
      }
    }
  }
  const staggerX = sameEntityStack > 0 ? (sameEntityStack % 2 === 1 ? -1 : 1) * (4 + Math.min(2, sameEntityStack) * 2) : 0;
  const jitterX = (rng.nextFloat() * 2 - 1) * (isStatus ? 2.5 : 4.5);
  const spawnX = x + jitterX + staggerX;
  // Keep status callouts (FROST, CRIT, CURSE, etc.) elevated vertically above simultaneous damage numerals
  const spawnY = y - (isStatus ? 22 : 10) - sameEntityStack * 9;
  state.damageNumbers.push({
    id: allocId(state),
    entityId,
    isStatus,
    prevX: spawnX,
    prevY: spawnY,
    x: spawnX,
    y: spawnY,
    vx: isStatus ? (rng.nextFloat() * 2 - 1) * 6 : (rng.nextFloat() * 2 - 1) * 14,
    vy: isStatus ? -26 : tier === 'crit' ? -52 : -36,
    text,
    tier,
    ageSec: 0,
    lifetimeSec: isStatus ? 0.68 : tier === 'crit' ? 0.78 : 0.62,
  });
}

function pushPixelBurst(
  state: SimState,
  x: number,
  y: number,
  count: number,
  colors: readonly string[],
  speedMin: number,
  speedMax: number,
  lifetimeSec: number,
  rng: SeededRng,
): void {
  for (let i = 0; i < count; i += 1) {
    if (state.particles.length >= MAX_PARTICLES) {
      state.particles.shift();
    }
    const ang = rng.nextFloat() * Math.PI * 2;
    const spd = speedMin + rng.nextFloat() * (speedMax - speedMin);
    const color = colors[i % colors.length] ?? PALETTE.textPrimary;
    state.particles.push({
      prevX: x,
      prevY: y,
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - 10,
      size: rng.nextFloat() < 0.45 ? 2 : 1,
      color,
      prevAgeSec: 0,
      ageSec: 0,
      lifetimeSec: lifetimeSec * (0.75 + rng.nextFloat() * 0.45),
      kind: 'pixel',
      spriteKey: null,
      maxRadius: 0,
    });
  }
}

function requestHitStop(state: SimState, durationMs: number): void {
  if (durationMs <= 0) {
    return;
  }
  const cfg = JUICE_CURVES.hitStop;
  const hs = state.hitStop;
  if (hs.cooldownSec > 0) {
    return;
  }
  const budgetLeft = cfg.maxFreezeMsPerSecond - hs.windowUsedMs;
  if (budgetLeft < 8) {
    return;
  }
  const appliedMs = Math.min(durationMs, budgetLeft, HIT_STOP_MAX_MS);
  hs.remainingSec = Math.min(HIT_STOP_MAX_MS / 1000, Math.max(hs.remainingSec, appliedMs / 1000));
  hs.windowUsedMs += appliedMs;
  hs.cooldownSec = cfg.minCooldownBetweenFreezesMs / 1000;
}

function spawnXpGem(state: SimState, x: number, y: number, value: number, rng: SeededRng): void {
  const { tier, spriteKey } = classifyXpGem(value);
  const ox = (rng.nextFloat() * 2 - 1) * 5;
  const oy = (rng.nextFloat() * 2 - 1) * 4;
  state.gems.push({
    id: allocId(state),
    prevX: x + ox,
    prevY: y + oy,
    x: x + ox,
    y: y + oy,
    value: Math.max(1, Math.round(value)),
    tier,
    spriteKey,
    spawnTick: state.tick,
    magnetState: 'idle',
    magnetTimerSec: 0,
    pullSpeed: JUICE_CURVES.magnet.initialPullSpeedPxPerSec,
    hopDirX: 0,
    hopDirY: 0,
    bobOffset: rng.nextFloat() * Math.PI * 2,
  });
}

function spawnPickup(state: SimState, x: number, y: number, kind: PickupKind, value: number, rng: SeededRng): void {
  const spriteKey = `pickup.${kind}`;
  state.pickups.push({
    id: allocId(state),
    prevX: x,
    prevY: y,
    x,
    y,
    kind,
    spriteKey,
    value,
    bobOffset: rng.nextFloat() * Math.PI * 2,
  });
}

export function spawnChestAt(
  state: SimState,
  x: number,
  y: number,
  profileId: ChestProfileId,
  forcedCount: ChestItemCount | null,
  rng: SeededRng,
): void {
  const previewCount = forcedCount ?? 1;
  const canEvolve = CHEST_JACKPOT_PROFILES[profileId].canEvolve;
  state.chests.push({
    id: allocId(state),
    prevX: x,
    prevY: y,
    x,
    y,
    spriteKey: chestSpriteForCount(previewCount, canEvolve),
    profileId,
    forcedCount,
    bobOffset: rng.nextFloat() * Math.PI * 2,
  });
}

function spawnEnemyAt(
  state: SimState,
  archetype: EnemyArchetype,
  x: number,
  y: number,
  rng: SeededRng,
): EnemyEntity {
  const wave = getWaveForTimeSec(state.elapsedSec);
  const biome = getBiomeById(state.biomeId);

  let spriteKey = 'enemy.bat';
  let category: EnemyTierCategory = 'swarmer';
  let name = 'Dusk Bat';
  let radius = 6;
  let hpMul = 1;
  let spdMul = 1;
  let isElite = false;

  if (archetype === 'swarmer') {
    const picked = biome.swarmers[rng.nextInt(0, biome.swarmers.length)]!;
    spriteKey = picked.spriteKey;
    name = picked.name;
    hpMul = picked.hpMul;
    spdMul = picked.spdMul;
    category = 'swarmer';
    radius = 6;
  } else if (archetype === 'standard') {
    const picked = biome.standards[rng.nextInt(0, biome.standards.length)]!;
    spriteKey = picked.spriteKey;
    name = picked.name;
    hpMul = picked.hpMul;
    spdMul = picked.spdMul;
    category = 'standard';
    radius = 8;
  } else {
    const picked = biome.elites[rng.nextInt(0, biome.elites.length)]!;
    spriteKey = picked.spriteKey;
    name = picked.name;
    category = 'elite';
    radius = 12;
    hpMul = archetype === 'mini_boss' ? picked.hpMul * 1.45 : picked.hpMul;
    spdMul = picked.spdMul;
    isElite = true;
  }

  const pressure = getWavePressureProfile(state.elapsedSec);
  const baseHp = Math.max(pressure.hpFloor, Math.round(wave.avgBaseHpPoints || 5));
  const maxHp = Math.max(3, Math.round(baseHp * hpMul * biome.stageHpMul));
  const baseSpd = wave.logicalSpeedPxPerSec > 0 ? wave.logicalSpeedPxPerSec : 46;
  const rawEnemySpeed = baseSpd * spdMul * biome.stageSpdMul * ENEMY_SPEED_PARITY_MUL * pressure.speedMul;
  const ambientSpeedCap = BASE_HERO_STATS.moveSpeedLogicalPxPerSec * (0.82 + (biome.stageNumber - 1) * 0.06);
  const stageContactRamp = Math.max(0, Math.min(1, (state.elapsedSec - 120) / 240));
  const stageContactTarget = biome.stageNumber === 1 ? 1.0 : biome.stageNumber === 2 ? 1.18 : 1.34;
  const stageContactMul = 1 + (stageContactTarget - 1) * stageContactRamp;
  const kbRes = Math.max(0, Math.min(1, Math.max(wave.knockbackResistance, pressure.kbResFloor) + biome.stageKbResBonus));
  const enemy: EnemyEntity = {
    id: allocId(state),
    prevX: x,
    prevY: y,
    x,
    y,
    spriteKey,
    category,
    name,
    bossRole: null,
    isElite,
    radius,
    hp: maxHp,
    maxHp,
    speed: Math.min(rawEnemySpeed, ambientSpeedCap),
    contactDamage: Math.round(Math.max(pressure.contactDamage, Math.round(wave.contactDamage || 0)) * stageContactMul),
    knockbackRes: kbRes,
    xpReward: Math.max(1, Math.round(wave.avgXpReward || 1)),
    chestProfile: null,
    kbVx: 0,
    kbVy: 0,
    prevRecoilX: 0,
    prevRecoilY: 0,
    recoilX: 0,
    recoilY: 0,
    faceRight: state.player.x >= x,
    hitFlashSec: 0,
    hitFlashCrit: false,
    hitWhiteTicks: 0,
    freezeSec: 0,
    despawnSec: 0,
    walkPhase: rng.nextFloat() * Math.PI * 2,
    rangedCooldownSec: spriteKey === 'enemy.skeleton_archer' ? 1.2 + rng.nextFloat() * 1.4 : 0,
    telegraphSec: 0,
    aimX: 1,
    aimY: 0,
    isRingMember: false,
    waveRole: 'normal',
    stampedeVx: 0,
    stampedeVy: 0,
    stampedeSec: 0,
    ringSpeedMul: RING_MEMBER_SPEED_MUL,
  };
  state.enemies.push(enemy);
  return enemy;
}

function spawnEnemyByArchetype(
  state: SimState,
  archetype: EnemyArchetype,
  angle: number,
  distance: number,
  rng: SeededRng,
): EnemyEntity {
  const x = state.player.x + Math.cos(angle) * distance;
  const y = state.player.y + Math.sin(angle) * distance * 0.68;
  return spawnEnemyAt(state, archetype, x, y, rng);
}

function spawnEnemyOffscreen(
  state: SimState,
  archetype: EnemyArchetype,
  angle: number,
  extraDist: number,
  rng: SeededRng,
): EnemyEntity {
  const pos = computeOffscreenSpawnPoint(state, angle, extraDist);
  return spawnEnemyAt(state, archetype, pos.x, pos.y, rng);
}

export function spawnBossEntity(
  state: SimState,
  role: BossRole,
  baseHpUnits: number,
  scalesWithPlayerLevel: boolean,
  speedPx: number,
  contactDamage: number,
  knockbackRes: number,
  xpReward: number,
  chestProfile: ChestProfileId | null,
  rng: SeededRng,
  offscreen = false,
): EnemyEntity {
  const biome = getBiomeById(state.biomeId);
  const ang = rng.nextFloat() * Math.PI * 2;
  const dist = 175;
  const offPos = offscreen ? computeOffscreenSpawnPoint(state, ang, 16) : null;
  const x = offPos ? offPos.x : state.player.x + Math.cos(ang) * dist;
  const y = offPos ? offPos.y : state.player.y + Math.sin(ang) * dist * 0.56;

  let spriteKey = biome.bossSpriteKey;
  let category: EnemyTierCategory = 'boss';
  let name = biome.bossName;
  let radius = 17;

  if (role === 'field_elite') {
    const elite = biome.elites[rng.nextInt(0, biome.elites.length)]!;
    spriteKey = elite.spriteKey;
    category = 'elite';
    name = elite.name;
    radius = 13;
  } else if (role === 'heavy_warden') {
    spriteKey = biome.heavyWardenSpriteKey;
    category = 'boss';
    name = biome.heavyWardenName;
    radius = 17;
  } else if (role === 'overtime_warden') {
    spriteKey = 'enemy.crimson_moon_matriarch';
    category = 'boss';
    name = 'Overtime Matriarch';
    radius = 18;
  }

  const rawMaxHp = computeEnemyHp(baseHpUnits, state.player.level, scalesWithPlayerLevel, biome.stageHpMul);
  const bossScaleMul =
    role === 'stage_boss'
      ? RUN_PACING_TUNING.stageBossMin10HpMul +
        Math.max(0, Math.min(1.5, (state.elapsedSec - 600) / 300)) * RUN_PACING_TUNING.stageBossMin15ExtraHpMul
      : role === 'heavy_warden'
        ? RUN_PACING_TUNING.heavyWardenHpMul
        : 1;
  const maxHp = Math.max(1, Math.round(rawMaxHp * bossScaleMul));
  const clampedKbRes = Math.max(0, Math.min(1, knockbackRes + biome.stageKbResBonus));
  const rawSpeed = Math.max(24, speedPx * biome.stageSpdMul * BOSS_SPEED_PARITY_MUL);
  // Keep knockback-immune Stage Bosses strictly kitable (76-86% of base hero move speed across Stages 1-3)
  // while leaving the Min 30 Overtime Warden uncapped.
  const stageBossSpeedCap = BASE_HERO_STATS.moveSpeedLogicalPxPerSec * (0.76 + (biome.stageNumber - 1) * 0.05);
  const bossSpeed = role === 'stage_boss' ? Math.min(rawSpeed, stageBossSpeedCap) : rawSpeed;
  const stageContactRamp = Math.max(0, Math.min(1, (state.elapsedSec - 120) / 240));
  const stageContactTarget = biome.stageNumber === 1 ? 1.0 : biome.stageNumber === 2 ? 1.18 : 1.34;
  const stageContactMul = 1 + (stageContactTarget - 1) * stageContactRamp;
  const boss: EnemyEntity = {
    id: allocId(state),
    prevX: x,
    prevY: y,
    x,
    y,
    spriteKey,
    category,
    name,
    bossRole: role,
    isElite: true,
    radius,
    hp: maxHp,
    maxHp,
    speed: bossSpeed,
    contactDamage:
      role === 'overtime_warden'
        ? contactDamage
        : Math.round(Math.max(contactDamage, getScaledContactDamage(state.elapsedSec)) * stageContactMul),
    knockbackRes: clampedKbRes,
    xpReward,
    chestProfile: chestProfile ?? 'standard_late',
    kbVx: 0,
    kbVy: 0,
    prevRecoilX: 0,
    prevRecoilY: 0,
    recoilX: 0,
    recoilY: 0,
    faceRight: state.player.x >= x,
    hitFlashSec: 0,
    hitFlashCrit: false,
    hitWhiteTicks: 0,
    freezeSec: 0,
    despawnSec: 0,
    walkPhase: 0,
    rangedCooldownSec: 0,
    telegraphSec: 0,
    aimX: 1,
    aimY: 0,
    isRingMember: false,
    waveRole: 'normal',
    stampedeVx: 0,
    stampedeVy: 0,
    stampedeSec: 0,
    ringSpeedMul: RING_MEMBER_SPEED_MUL,
  };
  state.enemies.push(boss);
  if (category === 'boss') {
    state.bannerText = `${name.toUpperCase()} AWAKENS`;
    state.bannerTimerSec = 3.2;
    emitCue(state, 'boss');
  }
  return boss;
}

function isShrineSpotClear(
  shrines: readonly Readonly<Pick<RunicShrineEntity, 'x' | 'y'>>[],
  x: number,
  y: number,
  minSpacingPx = SHRINE_MIN_SPACING_PX,
): boolean {
  const minSq = minSpacingPx * minSpacingPx;
  for (let i = 0; i < shrines.length; i += 1) {
    const s = shrines[i]!;
    const dx = s.x - x;
    const dy = s.y - y;
    if (dx * dx + dy * dy < minSq) {
      return false;
    }
  }
  return true;
}

function pushRunicShrine(state: SimState, rawX: number, rawY: number): RunicShrineEntity {
  const x = Math.round(rawX);
  const y = Math.round(rawY);
  // Keep random decorative stone landmarks from clipping directly into the obelisk base.
  state.props = state.props.filter((prop) => {
    const dx = prop.x - x;
    const dy = prop.y - y;
    return dx * dx + dy * dy >= 28 * 28;
  });
  const shrine: RunicShrineEntity = {
    id: state.nextShrineId,
    x,
    y,
    radius: SHRINE_PEDESTAL_RADIUS_PX,
    chargeRadius: SHRINE_CHARGE_RADIUS_PX,
    chargeProgress: 0,
    charging: false,
    ambushTriggered: false,
    spent: false,
  };
  state.nextShrineId += 1;
  // Retain all shrines spawned during a run so spent state and landmark spacing stay permanent when backtracking.
  state.shrines.push(shrine);
  return shrine;
}

/** Streams generously spaced Runic Shrines ahead of exploration across all biomes using a dedicated seeded stream. */
export function maintainRunicShrines(state: SimState): void {
  if (state.shrinesClaimed >= SHRINE_MAX_BOONS_PER_RUN) {
    return;
  }
  const px = state.player.x;
  const py = state.player.y;
  const beaconSq = SHRINE_BEACON_MAX_DIST_PX * SHRINE_BEACON_MAX_DIST_PX;
  const playerClearSq = SHRINE_FIRST_MIN_DIST_PX * SHRINE_FIRST_MIN_DIST_PX;
  let nearbyUncharged = 0;
  for (let i = 0; i < state.shrines.length; i += 1) {
    const s = state.shrines[i]!;
    if (s.spent) continue;
    const dx = s.x - px;
    const dy = s.y - py;
    if (dx * dx + dy * dy <= beaconSq) {
      nearbyUncharged += 1;
    }
  }
  if (nearbyUncharged >= SHRINE_NEARBY_TARGET_COUNT) {
    return;
  }
  const shrineRng = createSeededRng(state.shrineRngState);
  while (nearbyUncharged < SHRINE_NEARBY_TARGET_COUNT) {
    let placed = false;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const ang = shrineRng.nextFloat() * Math.PI * 2;
      const dist = SHRINE_SPAWN_MIN_DIST_PX + shrineRng.nextFloat() * (SHRINE_SPAWN_MAX_DIST_PX - SHRINE_SPAWN_MIN_DIST_PX);
      const cx = Math.round(px + Math.cos(ang) * dist);
      const cy = Math.round(py + Math.sin(ang) * dist);
      const pdx = cx - px;
      const pdy = cy - py;
      if (pdx * pdx + pdy * pdy < playerClearSq) continue;
      if (!isShrineSpotClear(state.shrines, cx, cy, SHRINE_MIN_SPACING_PX)) continue;
      pushRunicShrine(state, cx, cy);
      nearbyUncharged += 1;
      placed = true;
      break;
    }
    if (!placed) {
      break;
    }
  }
  state.shrineRngState = shrineRng.getState();
}

function seedRunicShrines(state: SimState, originX: number, originY: number): void {
  state.shrines = [];
  const shrineRng = createSeededRng(hashCoords2D(state.seed, getBiomeById(state.biomeId).stageNumber, 0x51a7e91d));
  const firstAng = shrineRng.nextFloat() * Math.PI * 2;
  const firstDist = SHRINE_FIRST_MIN_DIST_PX + shrineRng.nextFloat() * (SHRINE_FIRST_MAX_DIST_PX - SHRINE_FIRST_MIN_DIST_PX);
  pushRunicShrine(state, originX + Math.cos(firstAng) * firstDist, originY + Math.sin(firstAng) * firstDist);
  state.shrineRngState = shrineRng.getState();
  maintainRunicShrines(state);
}

/** Playtest-only placement bypassing landmark spacing so testers can charge a shrine immediately. */
export function spawnRunicShrineNearPlayer(state: SimState): RunicShrineEntity {
  const dir = state.player.faceRight ? 1 : -1;
  const shrine = pushRunicShrine(state, state.player.x + dir * 32, state.player.y);
  state.bannerText = 'RUNIC SHRINE SUMMONED';
  state.bannerTimerSec = 1.6;
  return shrine;
}

/** Spawns a local ambush pack encircling a Runic Shrine when the hero steps into its charge ring. */
function triggerShrineAmbush(state: SimState, shrine: RunicShrineEntity, rng: SeededRng): number {
  if (shrine.ambushTriggered || shrine.spent) {
    return 0;
  }
  shrine.ambushTriggered = true;
  const biome = getBiomeById(state.biomeId);
  const minuteTier = Math.floor(state.elapsedSec / 240);
  const packCount = Math.min(
    SHRINE_AMBUSH_MAX_PACK,
    SHRINE_AMBUSH_BASE_PACK + minuteTier + (biome.stageNumber - 1),
  );
  const heavyCount = state.elapsedSec >= 300 ? 2 : 1;
  const baseAng = rng.nextFloat() * Math.PI * 2;
  let spawnedCount = 0;

  for (let i = 0; i < packCount && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; i += 1) {
    const ang = baseAng + (Math.PI * 2 * i) / packCount + (rng.nextFloat() - 0.5) * 0.22;
    const dist =
      SHRINE_AMBUSH_RADIUS_MIN_PX + rng.nextFloat() * (SHRINE_AMBUSH_RADIUS_MAX_PX - SHRINE_AMBUSH_RADIUS_MIN_PX);
    const ex = shrine.x + Math.cos(ang) * dist;
    const ey = shrine.y + Math.sin(ang) * dist * 0.78;
    const isHeavy = i < heavyCount;
    const arch: EnemyArchetype = isHeavy ? 'heavy_elite' : i % 3 === 0 ? 'swarmer' : 'standard';
    const enemy = spawnEnemyAt(state, arch, ex, ey, rng);
    enemy.waveRole = 'shrine_ambush';
    enemy.despawnSec = 26;
    enemy.speed *= isHeavy ? 1.04 : 1.1;
    if (isHeavy) {
      enemy.knockbackRes = Math.max(enemy.knockbackRes, 0.65);
    }
    spawnedCount += 1;
  }

  state.particles.push({
    prevX: shrine.x,
    prevY: shrine.y - 2,
    x: shrine.x,
    y: shrine.y - 2,
    vx: 0,
    vy: 0,
    size: 2,
    color: PALETTE.accentEmber,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.36,
    kind: 'ring',
    spriteKey: null,
    maxRadius: SHRINE_CHARGE_RADIUS_PX + 24,
  });
  pushPixelBurst(
    state,
    shrine.x,
    shrine.y - 10,
    12,
    [PALETTE.accentEmber, PALETTE.accentAmberBright, PALETTE.accentFrost],
    34,
    92,
    0.38,
    rng,
  );
  if (!state.wave.activeSpike?.bannerTimerSec && state.bannerTimerSec <= 0) {
    state.bannerText = 'SHRINE AMBUSH!';
    state.bannerTimerSec = 1.6;
  }
  return spawnedCount;
}

function activateRunicShrine(state: SimState, shrine: RunicShrineEntity, rng: SeededRng): void {
  if (shrine.spent) {
    return;
  }
  shrine.spent = true;
  shrine.charging = false;
  shrine.chargeProgress = 1;

  // Clear nearby non-boss foes radially outward from the obelisk for safe resume headroom.
  const radiusSq = SHRINE_SHOCKWAVE_RADIUS_PX * SHRINE_SHOCKWAVE_RADIUS_PX;
  const shockMaxKb = Math.max(MAX_KNOCKBACK_SPEED_PX, SHRINE_SHOCKWAVE_IMPULSE_PX);
  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    if (e.hp <= 0 || e.category === 'boss') continue;
    const dx = e.x - shrine.x;
    const dy = e.y - shrine.y;
    const d2 = dx * dx + dy * dy;
    if (d2 > radiusSq) continue;
    const dist = Math.sqrt(d2);
    const nx = dist > 1e-4 ? dx / dist : 1;
    const ny = dist > 1e-4 ? dy / dist : 0;
    const falloff = 0.65 + 0.35 * (1 - dist / SHRINE_SHOCKWAVE_RADIUS_PX);
    const resistFactor = Math.max(0.45, 1 - e.knockbackRes);
    const impulse = SHRINE_SHOCKWAVE_IMPULSE_PX * falloff * resistFactor;
    e.kbVx += nx * impulse;
    e.kbVy += ny * impulse;
    const kbSpeed = Math.hypot(e.kbVx, e.kbVy);
    if (kbSpeed > shockMaxKb) {
      const clamp = shockMaxKb / kbSpeed;
      e.kbVx *= clamp;
      e.kbVy *= clamp;
    }
    e.hitFlashSec = Math.max(e.hitFlashSec, 0.06);
    e.hitFlashCrit = false;
  }

  state.particles.push(
    {
      prevX: shrine.x,
      prevY: shrine.y - 2,
      x: shrine.x,
      y: shrine.y - 2,
      vx: 0,
      vy: 0,
      size: 2,
      color: PALETTE.accentFrost,
      prevAgeSec: 0,
      ageSec: 0,
      lifetimeSec: 0.42,
      kind: 'ring',
      spriteKey: null,
      maxRadius: SHRINE_SHOCKWAVE_RADIUS_PX,
    },
    {
      prevX: shrine.x,
      prevY: shrine.y - 2,
      x: shrine.x,
      y: shrine.y - 2,
      vx: 0,
      vy: 0,
      size: 1,
      color: PALETTE.textPrimary,
      prevAgeSec: 0,
      ageSec: 0,
      lifetimeSec: 0.32,
      kind: 'ring',
      spriteKey: null,
      maxRadius: Math.round(SHRINE_SHOCKWAVE_RADIUS_PX * 0.72),
    },
    {
      prevX: shrine.x,
      prevY: shrine.y - 16,
      x: shrine.x,
      y: shrine.y - 16,
      vx: 0,
      vy: -6,
      size: 20,
      color: PALETTE.accentFrost,
      prevAgeSec: 0,
      ageSec: 0,
      lifetimeSec: 0.42,
      kind: 'sprite_burst',
      spriteKey: 'pickup.vfx_shock_cyan',
      maxRadius: 32,
    },
  );
  pushPixelBurst(
    state,
    shrine.x,
    shrine.y - 10,
    24,
    [PALETTE.textPrimary, '#b4e6f7', PALETTE.accentFrost, PALETTE.accentArcane],
    44,
    132,
    0.52,
    rng,
  );
  state.screenShakeSec = Math.max(state.screenShakeSec, 0.2);
  state.screenShakeMag = Math.max(state.screenShakeMag, 2);
  emitCue(state, 'shrine_activate');

  if (state.shrinesClaimed >= SHRINE_MAX_BOONS_PER_RUN) {
    const tributeGold = scaleGoldGain(state, SHRINE_TRIBUTE_GOLD);
    state.gold += tributeGold;
    combatHooks.healPlayer(state, Math.round(state.player.maxHp * SHRINE_TRIBUTE_HEAL_RATIO));
    state.bannerText = `SHRINE TRIBUTE +${tributeGold}G`;
    state.bannerTimerSec = 1.8;
    return;
  }

  state.shrinesClaimed += 1;
  state.pendingShrineBlessings += 1;
  if (state.mode === 'playing') {
    for (let i = 0; i < state.shrines.length; i += 1) {
      state.shrines[i]!.charging = false;
    }
    state.shrineOffers = rollShrineBlessingOffers(state, rng);
    state.mode = 'shrine_blessing';
  }
}

function stepRunicShrines(state: SimState, dtSec: number, rng: SeededRng): void {
  const px = state.player.x;
  const py = state.player.y;
  const fillStep = dtSec / SHRINE_CHARGE_DURATION_SEC;
  const decayStep = fillStep * SHRINE_DECAY_SPEED_RATIO;

  for (let i = 0; i < state.shrines.length; i += 1) {
    const shrine = state.shrines[i]!;
    if (shrine.spent) {
      shrine.charging = false;
      continue;
    }
    const dx = px - shrine.x;
    const dy = py - shrine.y;
    const inside = dx * dx + dy * dy <= shrine.chargeRadius * shrine.chargeRadius;
    if (inside) {
      if (!shrine.ambushTriggered && shrine.chargeProgress < 0.95) {
        triggerShrineAmbush(state, shrine, rng);
      }
      shrine.charging = true;
      shrine.chargeProgress = Math.min(1, shrine.chargeProgress + fillStep);
      if ((state.tick + shrine.id) % 4 === 0 && state.particles.length < MAX_PARTICLES - 10) {
        const mh = hashCoords2D(state.tick, shrine.id, 733);
        const ang = ((mh & 1023) / 1024) * Math.PI * 2;
        const rad = 10 + (((mh >>> 10) & 255) / 256) * (shrine.chargeRadius - 12);
        const mx = shrine.x + Math.cos(ang) * rad;
        const my = shrine.y + Math.sin(ang) * rad * 0.78;
        const colorRoll = (mh >>> 18) % 10;
        state.particles.push({
          prevX: mx,
          prevY: my,
          x: mx,
          y: my,
          vx: (shrine.x - mx) * 0.28,
          vy: -20 - ((mh >>> 22) & 15),
          size: (mh & 3) === 0 ? 2 : 1,
          color: colorRoll < 3 ? PALETTE.textPrimary : colorRoll < 8 ? '#b4e6f7' : PALETTE.accentFrost,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.46,
          kind: 'pixel',
          spriteKey: null,
          maxRadius: 0,
        });
      }
      if (shrine.chargeProgress >= 1 - 1e-6) {
        activateRunicShrine(state, shrine, rng);
        return;
      }
    } else {
      shrine.charging = false;
      if (shrine.chargeProgress > 0) {
        shrine.chargeProgress = Math.max(0, shrine.chargeProgress - decayStep);
      }
    }
  }
}

function seedBiomeProps(state: SimState, originX = 0, originY = 0): void {
  const biome = getBiomeById(state.biomeId);
  state.props = [];
  for (let i = 0; i < biome.openingProps.length; i += 1) {
    const a = biome.openingProps[i]!;
    state.props.push({
      id: allocId(state),
      spriteKey: a.key,
      x: Math.round(originX + a.x),
      y: Math.round(originY + a.y),
      radius: a.r,
      breakable: a.breakable,
      emitsFire: a.fire,
      hp: 15,
      maxHp: 15,
      hitFlashSec: 0,
      sizePx: a.size,
    });
  }
}

function maintainPerimeterProps(state: SimState, dtSec: number, rng: SeededRng): void {
  const biome = getBiomeById(state.biomeId);
  const px = state.player.x;
  const py = state.player.y;
  // Cull far-away props so active list stays lean across 640x360, ultrawide, and tall portrait viewports
  const extraHalfW = Math.max(0, state.viewWidth * 0.5 - DEFAULT_VIEW_WIDTH * 0.5);
  const propCullDist = 580 + extraHalfW;
  state.props = state.props.filter((prop) => Math.hypot(prop.x - px, prop.y - py) < propCullDist);

  let breakableCount = 0;
  for (let i = 0; i < state.props.length; i += 1) {
    const prop = state.props[i]!;
    if (prop.hitFlashSec > 0) {
      prop.hitFlashSec = Math.max(0, prop.hitFlashSec - dtSec);
    }
    if (prop.breakable) {
      breakableCount += 1;
    }
    if (prop.emitsFire && state.particles.length < MAX_PARTICLES - 12) {
      if ((state.tick + prop.id * 7) % 16 === 0) {
        const fx = prop.x + (rng.nextFloat() * 2 - 1) * 3;
        const fy = prop.y - (prop.spriteKey === 'prop.lamppost' ? 23 : 17);
        state.particles.push({
          prevX: fx,
          prevY: fy,
          x: fx,
          y: fy,
          vx: (rng.nextFloat() * 2 - 1) * 6,
          vy: -12 - rng.nextFloat() * 10,
          size: 1,
          color: rng.nextFloat() < 0.55 ? biome.lightSecondaryColor : biome.lightColor,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.45,
          kind: 'pixel',
          spriteKey: null,
          maxRadius: 0,
        });
      }
    }
  }

  state.wave.propSpawnTimerSec -= dtSec;
  if (state.wave.propSpawnTimerSec <= 0) {
    state.wave.propSpawnTimerSec = DESTRUCTIBLE_SPAWN_ORACLE.intervalMs / 1000;
    if (breakableCount < DESTRUCTIBLE_SPAWN_ORACLE.maxActive) {
      const ang = rng.nextFloat() * Math.PI * 2;
      const dist = 260 + extraHalfW + rng.nextFloat() * 120;
      const nx = Math.round(px + Math.cos(ang) * dist);
      const ny = Math.round(py + Math.sin(ang) * dist * 0.72);
      if (isShrineSpotClear(state.shrines, nx, ny, 28)) {
        const pick = hashCoords2D(nx, ny, state.seed) % biome.breakableProps.length;
        const spec = biome.breakableProps[pick]!;
        state.props.push({
          id: allocId(state),
          spriteKey: spec.key,
          x: nx,
          y: ny,
          radius: spec.r,
          breakable: true,
          emitsFire: spec.fire,
          hp: 15,
          maxHp: 15,
          hitFlashSec: 0,
          sizePx: spec.size,
        });
      }
    }
    if (state.props.length < 22) {
      const ang = rng.nextFloat() * Math.PI * 2;
      const dist = 320 + extraHalfW + rng.nextFloat() * 120;
      const nx = Math.round(px + Math.cos(ang) * dist);
      const ny = Math.round(py + Math.sin(ang) * dist * 0.72);
      const chosen = biome.decorProps[rng.nextInt(0, biome.decorProps.length)]!;
      if (isShrineSpotClear(state.shrines, nx, ny, 28)) {
        state.props.push({
          id: allocId(state),
          spriteKey: chosen.key,
          x: nx,
          y: ny,
          radius: chosen.r,
          breakable: false,
          emitsFire: chosen.fire,
          hp: 999,
          maxHp: 999,
          hitFlashSec: 0,
          sizePx: chosen.size,
        });
      }
    }
  }
}

function describeWeaponDelta(weaponId: WeaponId, currentLevel: number): string[] {
  const next = getWeaponLevelStats(weaponId, currentLevel + 1);
  if (currentLevel === 0) {
    if (next.damage === 0 && next.freezeDurationMs > 0) {
      return [`FREEZE ${(next.freezeDurationMs / 1000).toFixed(1)}S`, `CD ${(next.cooldownMs / 1000).toFixed(2)}S`];
    }
    return [`DMG ${next.damage}  AMT ${next.amount}`, `CD ${(next.cooldownMs / 1000).toFixed(2)}S`];
  }
  const prev = getWeaponLevelStats(weaponId, currentLevel);
  const lines: string[] = [];
  if (next.damage > prev.damage) {
    lines.push(`DMG +${next.damage - prev.damage} (${next.damage})`);
  }
  if (next.amount > prev.amount) {
    lines.push(`PROJ +${next.amount - prev.amount} (${next.amount})`);
  }
  if (next.cooldownMs < prev.cooldownMs) {
    lines.push(`CD -${prev.cooldownMs - next.cooldownMs}MS`);
  }
  if (next.areaMul > prev.areaMul) {
    lines.push(`AREA +${Math.round((next.areaMul - prev.areaMul) * 100)}%`);
  }
  if (next.speedMul > prev.speedMul) {
    lines.push(`SPD +${Math.round((next.speedMul - prev.speedMul) * 100)}%`);
  }
  if (next.pierce > prev.pierce && prev.pierce > 0) {
    lines.push(`PIERCE +${next.pierce - prev.pierce}`);
  }
  if (next.durationMs > prev.durationMs) {
    lines.push(`DUR +${((next.durationMs - prev.durationMs) / 1000).toFixed(1)}S`);
  }
  if (next.freezeDurationMs > prev.freezeDurationMs && next.damage === 0) {
    lines.unshift(`FREEZE +${((next.freezeDurationMs - prev.freezeDurationMs) / 1000).toFixed(1)}S`);
  }
  if (lines.length === 0) {
    lines.push(`POWER LV ${currentLevel + 1}`);
  }
  return lines.slice(0, 2);
}

function describePassiveDelta(passiveId: PassiveId, currentLevel: number): string[] {
  const spec = PASSIVE_RELICS[passiveId];
  const delta = spec.perLevelDeltas[Math.min(currentLevel, spec.perLevelDeltas.length - 1)] ?? 0;
  switch (spec.stat) {
    case 'maxHp':
      return [`MAX HP +${Math.round(delta * 100)}%`, 'HEALS GAINED HP'];
    case 'cooldown':
      return [`COOLDOWN ${Math.round(delta * 100)}%`, 'FASTER VOLLEYS'];
    case 'duration':
      return [`DURATION +${Math.round(delta * 100)}%`, 'LONGER EFFECTS'];
    case 'luck':
      return [`LUCK +${Math.round(delta * 100)}%`, 'BETTER CHESTS'];
    case 'amount':
      return [`AMOUNT +${delta}`, 'EXTRA PROJECTILE'];
    case 'area':
      return [`AREA +${Math.round(delta * 100)}%`, 'WIDER STRIKES'];
    case 'regen':
      return [`REGEN +${delta.toFixed(1)}/S`, 'STEADY RECOVERY'];
    case 'magnet':
      return [`PICKUP +${Math.round(delta * 100)}%`, 'WIDER VACUUM'];
  }
}

const GILDED_ACCENT_HEX = '#ffd166';

function maybeGildPerkOffer(offer: PerkOffer, luckMul: number, rng: SeededRng): PerkOffer {
  if (offer.kind === 'gold_heal') {
    return offer;
  }
  if (rng.nextFloat() >= computeGildedRollChance(luckMul)) {
    return offer;
  }
  const maxLevel = offer.kind === 'passive' ? PASSIVE_RELICS[offer.targetId as PassiveId].maxLevel : 8;
  const canDouble = offer.currentLevel + 2 <= maxLevel;
  const roll = rng.nextFloat();
  let kind: GildedBonusKind;
  if (canDouble && roll < 0.45) {
    kind = 'double_level';
  } else if (roll < (canDouble ? 0.68 : 0.35)) {
    kind = 'bonus_amount';
  } else {
    kind = 'power_surge';
  }

  if (kind === 'double_level') {
    const nextLevel = offer.currentLevel + 2;
    const badge =
      offer.kind === 'evolution'
        ? `EVO LV ${nextLevel}`
        : offer.currentLevel === 0
          ? `GILDED LV ${nextLevel}`
          : `LV ${offer.currentLevel} -> ${nextLevel}`;
    const synergyTag =
      offer.kind === 'weapon' && nextLevel === 8 && offer.synergyTag !== null
        ? `EVO READY: ${EVOLVED_WEAPONS[CORE_WEAPONS[offer.targetId as WeaponId].evolutionId].name.toUpperCase()}`
        : offer.synergyTag;
    return {
      ...offer,
      badge,
      nextLevel,
      deltaLines: [...offer.deltaLines, 'LEVELS +2'],
      accentHex: GILDED_ACCENT_HEX,
      synergyTag,
      gilded: true,
      gildedBonus: { kind, label: '+2 LEVELS' },
    };
  }
  if (kind === 'bonus_amount') {
    const bonus = RUN_PACING_TUNING.gildedBonusProjectiles;
    return {
      ...offer,
      deltaLines: [...offer.deltaLines, `PROJ +${bonus}`],
      accentHex: GILDED_ACCENT_HEX,
      gilded: true,
      gildedBonus: { kind, label: `+${bonus} PROJECTILES` },
    };
  }
  const mightPct = Math.round(RUN_PACING_TUNING.gildedMightSurge * 100);
  const areaPct = Math.round(RUN_PACING_TUNING.gildedAreaSurge * 100);
  return {
    ...offer,
    deltaLines: [...offer.deltaLines, `MIGHT +${mightPct}%`, `AREA +${areaPct}%`],
    accentHex: GILDED_ACCENT_HEX,
    gilded: true,
    gildedBonus: { kind, label: `+${mightPct}% MIGHT & AREA` },
  };
}

export function rollPerkOffers(
  state: SimState,
  rng: SeededRng,
  excludeIds?: ReadonlySet<string>,
): PerkOffer[] {
  const p = state.player;
  const pool: { offer: PerkOffer; weight: number }[] = [];

  for (let i = 0; i < ALL_WEAPON_IDS.length; i += 1) {
    const wid = ALL_WEAPON_IDS[i]!;
    const spec = CORE_WEAPONS[wid];
    const owned = p.weapons.find((w) => w.weaponId === wid);
    const pairedPassiveSpec = PASSIVE_RELICS[spec.pairedPassiveId];
    const hasPairedPassive = p.passives.some((item) => item.passiveId === spec.pairedPassiveId);
    const weaponSynergyTag = hasPairedPassive
      ? owned && owned.level === 7
        ? `EVO READY: ${EVOLVED_WEAPONS[spec.evolutionId].name.toUpperCase()}`
        : `SYN: ${pairedPassiveSpec.name.toUpperCase()}`
      : null;
    const weaponSynergyIcon = hasPairedPassive ? `icon.passive.${spec.pairedPassiveId}` : null;

    if (owned) {
      if (owned.evolvedId) {
        if (owned.level < 8) {
          const evoSpec = EVOLVED_WEAPONS[owned.evolvedId];
          pool.push({
            offer: {
              id: `evo:${owned.evolvedId}`,
              kind: 'evolution',
              targetId: wid,
              title: evoSpec.name,
              badge: `EVO LV ${owned.level + 1}`,
              iconKey: `icon.evo.${owned.evolvedId}`,
              currentLevel: owned.level,
              nextLevel: owned.level + 1,
              deltaLines: ['EVOLVED MASTERY', `RANK ${owned.level} -> ${owned.level + 1}`],
              accentHex: PALETTE.accentAmberBright,
              synergyTag: `FROM ${spec.name.toUpperCase()}`,
              synergyIconKey: `icon.passive.${spec.pairedPassiveId}`,
              gilded: false,
              gildedBonus: null,
            },
            weight: 120,
          });
        }
      } else if (owned.level < 8) {
        const focusBoost = owned.level >= 3 ? (owned.level - 2) * 0.25 : 0;
        pool.push({
          offer: {
            id: `wpn:${wid}`,
            kind: 'weapon',
            targetId: wid,
            title: spec.name,
            badge: `LV ${owned.level} -> ${owned.level + 1}`,
            iconKey: `icon.weapon.${wid}`,
            currentLevel: owned.level,
            nextLevel: owned.level + 1,
            deltaLines: describeWeaponDelta(wid, owned.level),
            accentHex: PALETTE.accentAmber,
            synergyTag: weaponSynergyTag,
            synergyIconKey: weaponSynergyIcon,
            gilded: false,
            gildedBonus: null,
          },
          weight: spec.rarityWeight * (1.45 + focusBoost),
        });
      }
    } else if (p.weapons.length < BASE_HERO_STATS.maxWeaponSlots) {
      pool.push({
        offer: {
          id: `wpn:${wid}`,
          kind: 'weapon',
          targetId: wid,
          title: spec.name,
          badge: 'NEW WEAPON',
          iconKey: `icon.weapon.${wid}`,
          currentLevel: 0,
          nextLevel: 1,
          deltaLines: describeWeaponDelta(wid, 0),
          accentHex: PALETTE.accentFrost,
          synergyTag: weaponSynergyTag,
          synergyIconKey: weaponSynergyIcon,
          gilded: false,
          gildedBonus: null,
        },
        weight: spec.rarityWeight * (hasPairedPassive ? 1.25 : 1.0),
      });
    }
  }

  for (let i = 0; i < ALL_PASSIVE_IDS.length; i += 1) {
    const pid = ALL_PASSIVE_IDS[i]!;
    const spec = PASSIVE_RELICS[pid];
    const owned = p.passives.find((item) => item.passiveId === pid);
    const curLv = owned ? owned.level : 0;
    if (curLv >= spec.maxLevel) {
      continue;
    }
    if (!owned && p.passives.length >= BASE_HERO_STATS.maxPassiveSlots) {
      continue;
    }
    const pairedWid = findPairedWeaponForPassive(pid);
    const ownedPairedWeapon = pairedWid
      ? p.weapons.find((w) => w.weaponId === pairedWid && !w.evolvedId)
      : undefined;
    const passiveSynergyTag = ownedPairedWeapon && pairedWid
      ? ownedPairedWeapon.level >= 8
        ? `EVO READY: ${EVOLVED_WEAPONS[CORE_WEAPONS[pairedWid].evolutionId].name.toUpperCase()}`
        : `EVOLVES ${CORE_WEAPONS[pairedWid].name.toUpperCase()}`
      : null;
    const passiveSynergyIcon = ownedPairedWeapon && pairedWid ? `icon.weapon.${pairedWid}` : null;
    const passiveSynergyWeight = ownedPairedWeapon
      ? !owned && ownedPairedWeapon.level >= 5
        ? 2.1
        : 1.35
      : 1.0;
    pool.push({
      offer: {
        id: `pas:${pid}`,
        kind: 'passive',
        targetId: pid,
        title: spec.name,
        badge: curLv === 0 ? 'NEW RELIC' : `LV ${curLv} -> ${curLv + 1}`,
        iconKey: `icon.passive.${pid}`,
        currentLevel: curLv,
        nextLevel: curLv + 1,
        deltaLines: describePassiveDelta(pid, curLv),
        accentHex: passiveSynergyTag ? PALETTE.accentAmberBright : PALETTE.accentArcane,
        synergyTag: passiveSynergyTag,
        synergyIconKey: passiveSynergyIcon,
        gilded: false,
        gildedBonus: null,
      },
      weight: spec.rarityWeight * (owned ? 1.25 : 0.95) * passiveSynergyWeight,
    });
  }

  const drawFromPool = (source: { offer: PerkOffer; weight: number }[], picked: PerkOffer[], limit = 3): void => {
    while (picked.length < limit && source.length > 0) {
      let totalW = 0;
      for (let i = 0; i < source.length; i += 1) {
        totalW += source[i]!.weight;
      }
      let roll = rng.nextFloat() * totalW;
      let chosenIdx = 0;
      for (let i = 0; i < source.length; i += 1) {
        roll -= source[i]!.weight;
        if (roll <= 0) {
          chosenIdx = i;
          break;
        }
      }
      picked.push(maybeGildPerkOffer(source[chosenIdx]!.offer, p.luckMul, rng));
      source.splice(chosenIdx, 1);
    }
  };

  const picked: PerkOffer[] = [];
  if (excludeIds && excludeIds.size > 0) {
    const freshPool = pool.filter((entry) => !excludeIds.has(entry.offer.id));
    const fallbackPool = pool.filter((entry) => excludeIds.has(entry.offer.id));
    drawFromPool(freshPool, picked);
    // When nothing fresh was dealt, reserve at least one slot for a new supply card so a
    // reroll can never hand back the identical 3-card set.
    drawFromPool(fallbackPool, picked, picked.length === 0 ? 2 : 3);
  } else {
    drawFromPool(pool, picked);
  }

  // Distinct supply fallbacks (never two identical cards per hand; reroll rotates to unseen supplies).
  const usedIds = new Set(picked.map((offer) => offer.id));
  const supplyOrder = [
    ...SUPPLY_PERKS.filter((spec) => !excludeIds?.has(spec.id)),
    ...SUPPLY_PERKS.filter((spec) => excludeIds?.has(spec.id)),
  ];
  for (let i = 0; i < supplyOrder.length && picked.length < 3; i += 1) {
    const spec = supplyOrder[i]!;
    if (usedIds.has(spec.id)) continue;
    usedIds.add(spec.id);
    picked.push(buildSupplyOffer(spec));
  }

  return picked;
}

interface SupplyPerkSpec {
  readonly id: string;
  readonly targetId: string;
  readonly title: string;
  readonly heal: number;
  readonly gold: number;
  readonly iconKey: string;
  readonly deltaLines: readonly string[];
}

/** Ordered supply catalog for exhausted / fully upgraded builds (first entries keep the classic Roast / Pouch values). */
export const SUPPLY_PERKS: readonly SupplyPerkSpec[] = Object.freeze([
  { id: 'sup:roast', targetId: 'roast', title: 'Courtyard Roast', heal: 30, gold: 0, iconKey: 'icon.passive.vital_vessel', deltaLines: ['HEAL +30 HP', 'RESTORE VIGOR'] },
  { id: 'sup:pouch', targetId: 'gold', title: 'Gilded Pouch', heal: 0, gold: 25, iconKey: 'icon.passive.gilded_die', deltaLines: ['GOLD +25', 'TREASURY SPOILS'] },
  { id: 'sup:coffer', targetId: 'coffer', title: 'Reliquary Coffer', heal: 0, gold: 45, iconKey: 'icon.passive.gilded_die', deltaLines: ['GOLD +45', 'SEALED TITHE'] },
  { id: 'sup:feast', targetId: 'feast', title: 'Abbey Feast', heal: 50, gold: 0, iconKey: 'icon.passive.ember_heart', deltaLines: ['HEAL +50 HP', 'HEARTY RATIONS'] },
  { id: 'sup:tithe', targetId: 'tithe', title: 'Cathedral Tithe', heal: 0, gold: 70, iconKey: 'icon.passive.gilded_die', deltaLines: ['GOLD +70', 'OFFERING PLATE'] },
  { id: 'sup:draught', targetId: 'draught', title: 'Moonwell Draught', heal: 20, gold: 20, iconKey: 'icon.passive.vital_vessel', deltaLines: ['HEAL +20 HP', 'GOLD +20'] },
]);

function buildSupplyOffer(spec: SupplyPerkSpec): PerkOffer {
  return {
    id: spec.id,
    kind: 'gold_heal',
    targetId: spec.targetId,
    title: spec.title,
    badge: 'SUPPLY',
    iconKey: spec.iconKey,
    currentLevel: 0,
    nextLevel: 1,
    deltaLines: spec.deltaLines,
    accentHex: PALETTE.accentAmberBright,
    synergyTag: null,
    synergyIconKey: null,
    gilded: false,
    gildedBonus: null,
  };
}

export function applyPerkChoice(state: SimState, index: number, rng: SeededRng): boolean {
  if (state.mode !== 'level_up') {
    return false;
  }
  const offer = state.perkOffers[index];
  if (!offer) {
    return false;
  }
  const p = state.player;
  const levelGain = offer.gilded && offer.gildedBonus?.kind === 'double_level' ? 2 : 1;
  if (offer.kind === 'weapon') {
    const wid = offer.targetId as WeaponId;
    const owned = p.weapons.find((w) => w.weaponId === wid);
    if (owned) {
      if (!owned.evolvedId) {
        owned.level = Math.min(8, owned.level + levelGain);
        owned.cooldownSec = Math.min(owned.cooldownSec, 0.15);
      }
    } else if (p.weapons.length < BASE_HERO_STATS.maxWeaponSlots) {
      const slot = createInitialWeaponSlot(wid);
      slot.level = Math.min(8, levelGain);
      p.weapons.push(slot);
      ensureWeaponStats(state, wid);
    }
  } else if (offer.kind === 'evolution') {
    const wid = offer.targetId as WeaponId;
    const owned = p.weapons.find((w) => w.weaponId === wid);
    if (owned && owned.evolvedId) {
      owned.level = Math.min(8, owned.level + levelGain);
    }
  } else if (offer.kind === 'passive') {
    const pid = offer.targetId as PassiveId;
    const spec = PASSIVE_RELICS[pid];
    const owned = p.passives.find((item) => item.passiveId === pid);
    if (owned) {
      owned.level = Math.min(spec.maxLevel, owned.level + levelGain);
    } else if (p.passives.length < BASE_HERO_STATS.maxPassiveSlots) {
      p.passives.push({ passiveId: pid, level: Math.min(spec.maxLevel, levelGain) });
    }
    recalcPassiveDerivedStats(state);
  } else {
    const supply = SUPPLY_PERKS.find((spec) => spec.targetId === offer.targetId) ?? SUPPLY_PERKS[1]!;
    if (supply.heal > 0) {
      p.hp = Math.min(p.maxHp, p.hp + supply.heal);
    }
    if (supply.gold > 0) {
      state.gold += scaleGoldGain(state, supply.gold);
    }
  }

  if (offer.gilded && offer.gildedBonus) {
    if (offer.gildedBonus.kind === 'bonus_amount') {
      p.gildedAmountBonus += RUN_PACING_TUNING.gildedBonusProjectiles;
      recalcPassiveDerivedStats(state);
    } else if (offer.gildedBonus.kind === 'power_surge') {
      p.gildedMightBonus += RUN_PACING_TUNING.gildedMightSurge;
      p.gildedAreaBonus += RUN_PACING_TUNING.gildedAreaSurge;
      recalcPassiveDerivedStats(state);
    }
    state.bannerText = `LUCKY ROLL! ${offer.gildedBonus.label}`;
    state.bannerTimerSec = 1.6;
  }

  state.pendingLevelUps = Math.max(0, state.pendingLevelUps - 1);
  state.perkOffers = [];
  resumeNextOverlayOrPlay(state, rng);
  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
  return true;
}

/** Consumes 1 Level-Up Reroll to deal a fresh non-duplicate set of 3 perk cards (keeping Gilded eligibility). */
export function rerollPerkOffers(state: SimState, rng: SeededRng): boolean {
  if (state.mode !== 'level_up' || state.player.rerollsLeft <= 0) {
    return false;
  }
  const previousIds = new Set(state.perkOffers.map((offer) => offer.id));
  state.player.rerollsLeft -= 1;
  state.perkOffers = rollPerkOffers(state, rng, previousIds);
  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
  return true;
}

export function openChestReveal(
  state: SimState,
  profileId: ChestProfileId,
  forcedCount: ChestItemCount | null,
  rng: SeededRng,
): ChestRevealState {
  const count = forcedCount ?? resolveChestItemCount(rng.nextFloat(), profileId, state.player.luckMul);
  const canEvolve = forcedCount !== null || CHEST_JACKPOT_PROFILES[profileId].canEvolve;
  const rewards: ChestRewardEntry[] = [];
  const evolvedThisChest = new Set<WeaponId>();
  let totalGold = 0;

  const findEligibleEvolutions = (): WeaponSlotState[] => {
    if (!canEvolve) return [];
    const p = state.player;
    return p.weapons.filter((slot) => {
      if (slot.evolvedId !== null || slot.level < 8) {
        return false;
      }
      const core = CORE_WEAPONS[slot.weaponId];
      return p.passives.some((pas) => pas.passiveId === core.pairedPassiveId);
    });
  };

  const biome = getBiomeById(state.biomeId);
  for (let i = 0; i < count; i += 1) {
    const goldBonus = scaleGoldGain(state, 15 + rng.nextInt(5, 22) * (count === 5 ? 2 : 1));
    totalGold += goldBonus;
    const p = state.player;
    const remainingSlots = count - i;
    const eligibleEvos = findEligibleEvolutions();

    // Reserve climactic final slot(s) for Weapon Evolutions so base upgrades (e.g. Lv 6 -> 7 -> 8) land chronologically first
    if (eligibleEvos.length > 0 && remainingSlots <= eligibleEvos.length) {
      const evoCandidate = eligibleEvos[0]!;
      const core = CORE_WEAPONS[evoCandidate.weaponId];
      const passive = PASSIVE_RELICS[core.pairedPassiveId];
      const evo = EVOLVED_WEAPONS[core.evolutionId];
      evoCandidate.evolvedId = evo.id;
      evoCandidate.level = 1;
      evoCandidate.cooldownSec = 0.05;
      evoCandidate.pendingRepeats = 0;
      evoCandidate.volleyTotal = 0;
      evoCandidate.repeatIntervalSec = 0;
      evoCandidate.repeatTimerSec = 0;
      evoCandidate.orbitActiveSec = 0;
      evolvedThisChest.add(evoCandidate.weaponId);
      rewards.push({
        title: evo.name,
        subtitle: `EVOLVED FROM ${core.name.toUpperCase()}`,
        iconKey: `icon.evo.${evo.id}`,
        badge: 'EVOLUTION!',
        accentHex: PALETTE.accentAmberBright,
        goldBonus,
        isEvolution: true,
        evolutionFormula: `${core.name.toUpperCase()} LV.8 + ${passive.name.toUpperCase()}`,
      });
      requestHitStop(state, HIT_STOP_EVOLUTION_MS);
      applyCameraKick(state, state.player.facingX, state.player.facingY, 3);
      pushJuiceParticle(state, {
        prevX: state.player.x,
        prevY: state.player.y - 6,
        x: state.player.x,
        y: state.player.y - 6,
        vx: 0,
        vy: 0,
        size: 2,
        color: PALETTE.accentAmberBright,
        prevAgeSec: 0,
        ageSec: 0,
        lifetimeSec: 0.44,
        kind: 'ring',
        spriteKey: null,
        maxRadius: 72,
      });
      continue;
    }

    // Upgrade non-evolved base weapons strictly before evolved mastery; never roll base upgrades for an evolved weapon
    const upgradeBaseWeapon = p.weapons.find((w) => w.evolvedId === null && w.level < 8);
    if (upgradeBaseWeapon) {
      upgradeBaseWeapon.level += 1;
      rewards.push({
        title: CORE_WEAPONS[upgradeBaseWeapon.weaponId].name,
        subtitle: `UPGRADED TO LV ${upgradeBaseWeapon.level}`,
        iconKey: `icon.weapon.${upgradeBaseWeapon.weaponId}`,
        badge: `LV ${upgradeBaseWeapon.level}`,
        accentHex: PALETTE.accentAmber,
        goldBonus,
        isEvolution: false,
        evolutionFormula: null,
      });
      continue;
    }

    const upgradePassive = p.passives.find((pas) => pas.level < PASSIVE_RELICS[pas.passiveId].maxLevel);
    if (upgradePassive) {
      upgradePassive.level += 1;
      recalcPassiveDerivedStats(state);
      const spec = PASSIVE_RELICS[upgradePassive.passiveId];
      rewards.push({
        title: spec.name,
        subtitle: `RELIC RANK LV ${upgradePassive.level}`,
        iconKey: `icon.passive.${upgradePassive.passiveId}`,
        badge: `LV ${upgradePassive.level}`,
        accentHex: PALETTE.accentArcane,
        goldBonus,
        isEvolution: false,
        evolutionFormula: null,
      });
      continue;
    }

    const upgradeEvolvedWeapon = p.weapons.find(
      (w) => w.evolvedId !== null && !evolvedThisChest.has(w.weaponId) && w.level < 8,
    );
    if (upgradeEvolvedWeapon && upgradeEvolvedWeapon.evolvedId) {
      upgradeEvolvedWeapon.level += 1;
      rewards.push({
        title: EVOLVED_WEAPONS[upgradeEvolvedWeapon.evolvedId].name,
        subtitle: `EVOLVED MASTERY LV ${upgradeEvolvedWeapon.level}`,
        iconKey: `icon.evo.${upgradeEvolvedWeapon.evolvedId}`,
        badge: `EVO ${upgradeEvolvedWeapon.level}`,
        accentHex: PALETTE.accentAmberBright,
        goldBonus,
        isEvolution: false,
        evolutionFormula: null,
      });
      continue;
    }

    // Unlock a missing core weapon across the full 8-weapon roster or grant coin spoils
    const missing = ALL_WEAPON_IDS.find((wid) => !p.weapons.some((w) => w.weaponId === wid));
    if (missing && p.weapons.length < BASE_HERO_STATS.maxWeaponSlots) {
      p.weapons.push(createInitialWeaponSlot(missing));
      ensureWeaponStats(state, missing);
      rewards.push({
        title: CORE_WEAPONS[missing].name,
        subtitle: 'ADDED TO ARSENAL',
        iconKey: `icon.weapon.${missing}`,
        badge: 'NEW!',
        accentHex: PALETTE.accentFrost,
        goldBonus,
        isEvolution: false,
        evolutionFormula: null,
      });
    } else {
      const extraGold = scaleGoldGain(state, count === 5 ? 60 : 35);
      totalGold += extraGold;
      rewards.push({
        title: 'Royal Coin Spoils',
        subtitle: biome.treasuryLabel,
        iconKey: 'icon.passive.gilded_die',
        badge: `+${extraGold + goldBonus}G`,
        accentHex: PALETTE.accentAmberBright,
        goldBonus: extraGold + goldBonus,
        isEvolution: false,
        evolutionFormula: null,
      });
    }
  }

  const hasEvolution = rewards.some((r) => r.isEvolution);
  state.gold += totalGold;
  if (count >= 3) {
    triggerGoldFever(state, rng, false);
    state.goldFeverCoinsEarned += totalGold;
  }
  const reveal: ChestRevealState = {
    tierSprite: hasEvolution ? 'chest.arcane' : chestSpriteForCount(count, canEvolve),
    count,
    rewards,
    totalGold,
    openAgeSec: 0,
    hasEvolution,
  };
  state.chestReveal = reveal;
  state.mode = 'chest';
  emitCue(state, hasEvolution ? 'chest_evo' : CHEST_FANFARE_CUES[count]);
  const burstCount = count === 5 ? 46 : count === 3 ? 28 : 16;
  pushPixelBurst(
    state,
    state.player.x,
    state.player.y - 8,
    burstCount,
    hasEvolution
      ? [PALETTE.accentAmberBright, PALETTE.accentArcane, PALETTE.accentFrost, PALETTE.textPrimary]
      : [PALETTE.accentAmberBright, PALETTE.accentAmber, PALETTE.accentFrost, PALETTE.textPrimary],
    38,
    count === 5 ? 148 : 112,
    count === 5 ? 0.78 : 0.56,
    rng,
  );
  state.particles.push({
    prevX: state.player.x,
    prevY: state.player.y - 14,
    x: state.player.x,
    y: state.player.y - 14,
    vx: 0,
    vy: -8,
    size: 20,
    color: PALETTE.accentAmberBright,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.48,
    kind: 'sprite_burst',
    spriteKey: 'pickup.vfx_spark_gold',
    maxRadius: 28,
  });
  if (count >= 3 || hasEvolution) {
    state.particles.push({
      prevX: state.player.x - 16,
      prevY: state.player.y - 10,
      x: state.player.x - 16,
      y: state.player.y - 10,
      vx: -18,
      vy: -22,
      size: 20,
      color: PALETTE.accentAmber,
      prevAgeSec: 0,
      ageSec: 0,
      lifetimeSec: 0.55,
      kind: 'sprite_burst',
      spriteKey: 'pickup.vfx_coins',
      maxRadius: 24,
    });
    state.particles.push({
      prevX: state.player.x + 16,
      prevY: state.player.y - 10,
      x: state.player.x + 16,
      y: state.player.y - 10,
      vx: 18,
      vy: -22,
      size: 20,
      color: PALETTE.accentAmber,
      prevAgeSec: 0,
      ageSec: 0,
      lifetimeSec: 0.55,
      kind: 'sprite_burst',
      spriteKey: 'pickup.vfx_coins',
      maxRadius: 24,
    });
  }
  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
  return reveal;
}

export function dismissChestReveal(state: SimState, rng: SeededRng): boolean {
  if (state.mode !== 'chest') {
    return false;
  }
  const triggeredFever = (state.chestReveal?.count ?? 1) >= 3;
  state.chestReveal = null;
  // The evolution/chest punch already landed while the modal was open; never replay it as a live-sim freeze.
  state.hitStop.remainingSec = 0;
  resumeNextOverlayOrPlay(state, rng);
  if (triggeredFever && state.goldFeverSec > 0) {
    emitCue(state, 'gold_fever');
  }
  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
  return true;
}

function awardXp(state: SimState, amount: number, cue: SimAudioCue, rng: SeededRng): void {
  const p = state.player;
  p.xp += amount * p.xpGainMul;
  emitCue(state, cue);
  while (p.xp >= p.xpToNext) {
    p.xp -= p.xpToNext;
    p.level += 1;
    p.xpToNext = computeRunXpToNext(p.level);
    state.pendingLevelUps += 1;
  }
  if (state.pendingLevelUps > 0 && state.mode === 'playing') {
    state.perkOffers = rollPerkOffers(state, rng);
    state.mode = 'level_up';
    emitCue(state, 'levelup');
  }
}

export function enforceFloorGemClusterMerge(state: SimState): boolean {
  const cfg = JUICE_CURVES.gemClusterMerge;
  if (state.gems.length <= cfg.floorThreshold) {
    return false;
  }
  const px = state.player.x;
  const py = state.player.y;
  const halfW = Math.max(160, state.viewWidth * 0.5) + 14;
  const halfH = Math.max(180, state.viewHeight * 0.5) + 14;

  const candidates: XpGemEntity[] = [];
  for (let i = 0; i < state.gems.length; i += 1) {
    const gem = state.gems[i]!;
    if (cfg.preserveMagnetizedGems && gem.magnetState !== 'idle') {
      continue;
    }
    const offscreen = Math.abs(gem.x - px) > halfW || Math.abs(gem.y - py) > halfH;
    if (offscreen) {
      candidates.push(gem);
    }
  }

  // If even onscreen unmagnetized idle gems push total past cap, fold oldest idle gems furthest from player
  const needToRemove = state.gems.length - cfg.targetActiveAfterMerge + 1;
  if (candidates.length < needToRemove) {
    for (let i = 0; i < state.gems.length; i += 1) {
      const gem = state.gems[i]!;
      if (cfg.preserveMagnetizedGems && gem.magnetState !== 'idle') {
        continue;
      }
      if (!candidates.includes(gem)) {
        candidates.push(gem);
      }
    }
  }
  if (candidates.length < 2) {
    return false;
  }

  candidates.sort((a, b) => {
    const aOff = Math.abs(a.x - px) > halfW || Math.abs(a.y - py) > halfH ? 0 : 1;
    const bOff = Math.abs(b.x - px) > halfW || Math.abs(b.y - py) > halfH ? 0 : 1;
    if (aOff !== bOff) {
      return aOff - bOff;
    }
    return a.spawnTick - b.spawnTick || a.id - b.id;
  });

  const batchCount = Math.min(candidates.length, Math.max(2, needToRemove));
  const mergeIds = new Set<number>();
  let sumXp = 0;
  const anchor = candidates[0]!;
  for (let i = 0; i < batchCount; i += 1) {
    const g = candidates[i]!;
    mergeIds.add(g.id);
    sumXp += g.value;
  }
  const cappedXp = Math.min(cfg.maxVaultGemValue, sumXp);
  const classified = classifyXpGem(Math.max(50, cappedXp));
  state.gems = state.gems.filter((g) => !mergeIds.has(g.id));
  state.gems.push({
    id: allocId(state),
    prevX: anchor.x,
    prevY: anchor.y,
    x: anchor.x,
    y: anchor.y,
    value: cappedXp,
    tier: classified.tier,
    spriteKey: classified.spriteKey,
    spawnTick: state.tick,
    magnetState: 'idle',
    magnetTimerSec: 0,
    pullSpeed: JUICE_CURVES.magnet.initialPullSpeedPxPerSec,
    hopDirX: 0,
    hopDirY: 0,
    bobOffset: 0,
  });
  state.mergedGemEvents += 1;
  return true;
}

const combatHooks: WeaponCombatHooks = {
  damageEnemy(state, enemy, weaponId, rawDamage, critChance, critMul, kbX, kbY, kbStrength, freezeSec, cursed, rng) {
    if (enemy.hp <= 0) {
      return;
    }
    const prevHp = enemy.hp;
    if (freezeSec > 0) {
      enemy.freezeSec = Math.max(enemy.freezeSec, freezeSec * (enemy.category === 'boss' ? 0.35 : 1));
    }
    const freezeClockShatter =
      state.wave.freezeClockSec > 0 &&
      enemy.category !== 'boss' &&
      (enemy.freezeSec > 0 || state.wave.freezeClockSec > 0);
    const baseEffectiveCrit =
      rawDamage > 0
        ? Math.min(0.75, critChance * (0.85 + 0.15 * state.player.luckMul) + state.player.critChanceBonus)
        : 0;
    const baseIsCrit = rawDamage > 0 && baseEffectiveCrit > 0 && rng.nextFloat() < baseEffectiveCrit;
    const shatterBonusCrit =
      rawDamage > 0 &&
      freezeClockShatter &&
      !baseIsCrit &&
      (hashCoords2D(state.tick, enemy.id, 977) % 1000) / 1000 < FREEZE_CLOCK_SHATTER_CRIT_BONUS;
    const isCrit = baseIsCrit || shatterBonusCrit;
    const effectiveCritMul = critMul > 1 ? critMul : SHRINE_DEFAULT_CRIT_MULTIPLIER;
    const finalDmg = Math.max(
      rawDamage > 0 ? 1 : 0,
      Math.round(rawDamage * (isCrit ? effectiveCritMul : 1)),
    );

    enemy.hp -= finalDmg;
    const weaponEntry = ensureWeaponStats(state, weaponId);
    if (finalDmg > 0) {
      weaponEntry.damage += Math.min(prevHp, finalDmg);
    }
    enemy.hitFlashCrit = isCrit;
    // Set to 2 so stepEnemies (which runs later this same tick) leaves 1 full rendered tick of pure solid white
    enemy.hitWhiteTicks = 2;
    enemy.hitFlashSec = (isCrit ? JUICE_CURVES.hitFlash.heavyCritMs : JUICE_CURVES.hitFlash.standardMs) / 1000;

    // Freeze Clock statues still bank weapon knockback (clamped below); stepEnemies holds them in place and
    // releases the stored impulse the moment time resumes, so the lock never erases crowd-control space.
    const kbFactor = Math.max(0, 1 - enemy.knockbackRes);
    if (kbFactor > 0 && kbStrength > 0) {
      enemy.kbVx += kbX * kbStrength * kbFactor;
      enemy.kbVy += kbY * kbStrength * kbFactor;
      const kbSpeed = Math.hypot(enemy.kbVx, enemy.kbVy);
      if (kbSpeed > MAX_KNOCKBACK_SPEED_PX) {
        const clampScale = MAX_KNOCKBACK_SPEED_PX / kbSpeed;
        enemy.kbVx *= clampScale;
        enemy.kbVy *= clampScale;
      }
    }
    const recoilMag = enemy.category === 'boss' ? 0.8 : isCrit ? 2.4 : 1.5;
    enemy.recoilX = Math.max(-3.5, Math.min(3.5, enemy.recoilX + kbX * recoilMag));
    enemy.recoilY = Math.max(-3.5, Math.min(3.5, enemy.recoilY + kbY * recoilMag));

    const tier: DamageNumberTier =
      freezeSec > 0 && !isCrit
        ? 'frost'
        : isCrit
          ? 'crit'
          : cursed
            ? 'curse'
            : 'normal';

    if (finalDmg > 0) {
      pushDamageNumber(
        state,
        enemy.x,
        enemy.y - enemy.radius,
        isCrit ? `${finalDmg}!` : `${finalDmg}`,
        tier,
        rng,
        enemy.id,
        false,
      );
    }
    if (freezeSec > 0) {
      const hasRecentFrost = state.damageNumbers.some(
        (dn) => dn.entityId === enemy.id && dn.isStatus && dn.text === 'FROST' && dn.ageSec < 0.36,
      );
      if (!hasRecentFrost) {
        pushDamageNumber(state, enemy.x, enemy.y - enemy.radius, 'FROST', 'frost', rng, enemy.id, true);
      }
    }

    pushPixelBurst(
      state,
      enemy.x,
      enemy.y - enemy.radius * 0.5,
      isCrit ? 6 : 3,
      tier === 'frost'
        ? [PALETTE.accentFrost, PALETTE.textPrimary]
        : tier === 'curse'
          ? [PALETTE.accentArcane, PALETTE.textPrimary]
          : isCrit
            ? [PALETTE.accentAmberBright, PALETTE.accentAmber]
            : [PALETTE.textPrimary, PALETTE.borderSubtle],
      26,
      isCrit ? 78 : 54,
      0.24,
      rng,
    );

    if (enemy.hp <= 0) {
      state.kills += 1;
      weaponEntry.kills += 1;
      spawnXpGem(state, enemy.x, enemy.y, enemy.xpReward, rng);
      if (rng.nextFloat() < 0.08 * state.player.luckMul) {
        spawnPickup(state, enemy.x + 6, enemy.y, 'gold_pouch', 5 + rng.nextInt(1, 8), rng);
      }
      if (enemy.chestProfile) {
        spawnChestAt(state, enemy.x, enemy.y, enemy.chestProfile, null, rng);
      }
      // Rare elite Vacuum Magnet drop from mid-run onward (deterministic hash; zero PRNG & zero nextEntityId perturbation)
      if (
        enemy.isElite &&
        enemy.category === 'elite' &&
        state.elapsedSec >= 180 &&
        hashCoords2D(state.tick, enemy.id, 557) % 100 < 5
      ) {
        const bobOffset = ((hashCoords2D(enemy.id, state.tick, 563) & 1023) / 1024) * Math.PI * 2;
        state.pickups.push({
          id: -(state.tick * 16 + (enemy.id & 15) + 1),
          kind: 'magnet',
          spriteKey: 'pickup.magnet',
          prevX: enemy.x - 8,
          prevY: enemy.y + 3,
          x: enemy.x - 8,
          y: enemy.y + 3,
          value: 1,
          bobOffset,
        });
      }
      awardGoldFeverKill(state, enemy);
      if (enemy.category === 'boss') {
        requestHitStop(state, HIT_STOP_BOSS_KILL_MS);
        applyCameraKick(state, kbX, kbY, 4.0);
        state.screenShakeSec = Math.max(state.screenShakeSec, 0.28);
        state.screenShakeMag = Math.max(state.screenShakeMag, 3);
        state.particles.push({
          prevX: enemy.x,
          prevY: enemy.y - 16,
          x: enemy.x,
          y: enemy.y - 16,
          vx: 0,
          vy: 0,
          size: 20,
          color: PALETTE.accentAmberBright,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.35,
          kind: 'sprite_burst',
          spriteKey: 'pickup.vfx_spark_gold',
          maxRadius: 24,
        });
        pushJuiceParticle(state, {
          prevX: enemy.x,
          prevY: enemy.y - 8,
          x: enemy.x,
          y: enemy.y - 8,
          vx: 0,
          vy: 0,
          size: 2,
          color: PALETTE.accentEmber,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.42,
          kind: 'ring',
          spriteKey: null,
          maxRadius: 68,
        });
        pushJuiceParticle(state, {
          prevX: enemy.x,
          prevY: enemy.y - 8,
          x: enemy.x,
          y: enemy.y - 8,
          vx: 0,
          vy: 0,
          size: 2,
          color: PALETTE.accentAmberBright,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.34,
          kind: 'ring',
          spriteKey: null,
          maxRadius: 44,
        });
        emitCue(state, 'boss_kill');
      } else if (enemy.isElite) {
        requestHitStop(state, HIT_STOP_ELITE_KILL_MS);
        applyCameraKick(state, kbX, kbY, 2.2);
        state.screenShakeSec = Math.max(state.screenShakeSec, 0.16);
        state.screenShakeMag = Math.max(state.screenShakeMag, 2);
        pushJuiceParticle(state, {
          prevX: enemy.x,
          prevY: enemy.y - 6,
          x: enemy.x,
          y: enemy.y - 6,
          vx: 0,
          vy: 0,
          size: 2,
          color: PALETTE.accentAmberBright,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.3,
          kind: 'ring',
          spriteKey: null,
          maxRadius: 34,
        });
        pushJuiceParticle(state, {
          prevX: enemy.x,
          prevY: enemy.y - 12,
          x: enemy.x,
          y: enemy.y - 12,
          vx: 0,
          vy: 0,
          size: 20,
          color: PALETTE.accentAmber,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.28,
          kind: 'sprite_burst',
          spriteKey: 'pickup.vfx_spark_gold',
          maxRadius: 20,
        });
      } else if (enemy.category === 'standard') {
        pushJuiceParticle(state, {
          prevX: enemy.x,
          prevY: enemy.y - 5,
          x: enemy.x,
          y: enemy.y - 5,
          vx: 0,
          vy: 0,
          size: 1,
          color: PALETTE.accentAmber,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.16,
          kind: 'ring',
          spriteKey: null,
          maxRadius: 12,
        });
      }
      // Tier-scaled tactile 1x pixel ash/spark/ember death pop (swarmer < standard < elite < boss)
      pushPixelBurst(
        state,
        enemy.x,
        enemy.y - 6,
        enemy.category === 'boss' ? 20 : 6,
        enemy.isElite
          ? [PALETTE.accentAmber, PALETTE.accentArcane, PALETTE.textPrimary]
          : [PALETTE.accentArcane, PALETTE.textMuted, PALETTE.bgElevated],
        22,
        enemy.category === 'boss' ? 115 : 64,
        0.34,
        rng,
      );
      const extraDeathSparks =
        enemy.category === 'boss' ? 10 : enemy.isElite ? 10 : enemy.category === 'standard' ? 4 : 0;
      if (extraDeathSparks > 0) {
        pushDeterministicSparks(
          state,
          enemy.x,
          enemy.y - 6,
          extraDeathSparks,
          enemy.category === 'boss'
            ? [PALETTE.accentAmberBright, PALETTE.accentEmber, PALETTE.textPrimary]
            : enemy.isElite
              ? [PALETTE.accentAmberBright, PALETTE.accentEmber, PALETTE.accentArcane]
              : [PALETTE.accentAmber, PALETTE.textMuted, PALETTE.accentEmber],
          30,
          enemy.category === 'boss' ? 140 : enemy.isElite ? 104 : 76,
          0.36,
          613,
        );
      }
      emitKillCues(state, enemy, isCrit);
    } else if (isCrit) {
      requestHitStop(state, JUICE_CURVES.hitStop.critHitMs);
      emitCue(state, 'crit');
    } else if (finalDmg > 0) {
      emitCue(state, 'hit');
    }
  },
  damagePropAt(state, x, y, radius, dmg, rng) {
    const survivors: WorldPropEntity[] = [];
    for (let i = 0; i < state.props.length; i += 1) {
      const prop = state.props[i]!;
      if (!prop.breakable || prop.hitFlashSec > 0.08) {
        survivors.push(prop);
        continue;
      }
      const dx = prop.x - x;
      const dy = prop.y - 6 - y;
      const rr = prop.radius + radius;
      if (dx * dx + dy * dy > rr * rr) {
        survivors.push(prop);
        continue;
      }
      prop.hp -= dmg;
      prop.hitFlashSec = 0.14;
      if (prop.hp <= 0) {
        emitCue(state, prop.emitsFire ? 'prop_break_fire' : 'prop_break');
        pushPixelBurst(
          state,
          prop.x,
          prop.y - 8,
          9,
          prop.emitsFire
            ? [PALETTE.accentAmberBright, PALETTE.accentAmber, PALETTE.accentEmber]
            : [PALETTE.accentAmberDeep, PALETTE.accentAmber, PALETTE.textMuted],
          28,
          76,
          0.36,
          rng,
        );
        const roll = rng.nextFloat();
        const rosaryChance = Math.min(ROSARY_MAX_DROP_CHANCE, ROSARY_BASE_DROP_CHANCE * state.player.luckMul);
        const roastChance = state.player.hp < state.player.maxHp * 0.85 ? 0.44 : 0.14;
        if (roll < rosaryChance) {
          spawnPickup(state, prop.x, prop.y, 'rosary', 1, rng);
        } else if (roll < rosaryChance + roastChance) {
          spawnPickup(state, prop.x, prop.y, 'roast', ROAST_HEAL_AMOUNT, rng);
        } else if (roll < rosaryChance + roastChance + 0.2) {
          spawnPickup(state, prop.x, prop.y, 'gold_pouch', 12, rng);
        } else if (roll < rosaryChance + roastChance + 0.31) {
          spawnPickup(state, prop.x, prop.y, 'magnet', 1, rng);
        } else if (roll < rosaryChance + roastChance + 0.39) {
          spawnPickup(state, prop.x, prop.y, 'stopwatch', FREEZE_CLOCK_DURATION_SEC, rng);
        } else {
          spawnXpGem(state, prop.x, prop.y, 6, rng);
        }
        continue;
      }
      survivors.push(prop);
    }
    state.props = survivors;
  },
  emitCue,
  healPlayer(state, amount) {
    const p = state.player;
    const before = p.hp;
    p.hp = Math.min(p.maxHp, p.hp + amount);
    const gained = Math.round(p.hp - before);
    if (gained > 0) {
      if (state.damageNumbers.length >= MAX_DAMAGE_NUMBERS) {
        state.damageNumbers.shift();
      }
      state.damageNumbers.push({
        id: allocId(state),
        entityId: -1,
        isStatus: false,
        prevX: p.x,
        prevY: p.y - 18,
        x: p.x,
        y: p.y - 18,
        vx: 0,
        vy: -24,
        text: `+${gained}`,
        tier: 'heal',
        ageSec: 0,
        lifetimeSec: 0.65,
      });
    }
  },
};

function executeSwarmEvent(state: SimState, ev: Readonly<ScheduledSwarmEvent>, rng: SeededRng): void {
  const shouldFire = ev.chancePct <= 0 || ev.chancePct >= 100 || rng.nextFloat() * 100 < ev.chancePct;
  if (!shouldFire) {
    return;
  }
  if (ev.kind === 'ring_encirclement') {
    const biome = getBiomeById(state.biomeId);
    const ringCap = BASE_HERO_STATS.moveSpeedLogicalPxPerSec * (0.76 + (biome.stageNumber - 1) * 0.05);
    for (let k = 0; k < RING_ENCIRCLEMENT_COUNT && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; k += 1) {
      const ang = (Math.PI * 2 * k) / RING_ENCIRCLEMENT_COUNT;
      const spawned = spawnEnemyOffscreen(state, ev.archetype, ang, 12, rng);
      spawned.despawnSec = ev.durationSec;
      spawned.isRingMember = true;
      spawned.knockbackRes = Math.min(spawned.knockbackRes, 0.45 + biome.stageKbResBonus);
      spawned.speed = Math.min(spawned.speed, ringCap / RING_MEMBER_SPEED_MUL);
    }
  } else if (ev.kind === 'swarm_rush') {
    const baseAng = rng.nextFloat() * Math.PI * 2;
    for (let k = 0; k < SWARM_RUSH_PACK_SIZE && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; k += 1) {
      const ang = baseAng + (rng.nextFloat() - 0.5) * 0.55;
      const spawned = spawnEnemyOffscreen(state, ev.archetype, ang, rng.nextFloat() * 36, rng);
      spawned.despawnSec = ev.durationSec;
    }
  } else if (ev.kind === 'timed_surge') {
    for (let k = 0; k < TIMED_SURGE_PACK_SIZE && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; k += 1) {
      const ang = (Math.PI * 2 * k) / TIMED_SURGE_PACK_SIZE;
      const spawned = spawnEnemyOffscreen(state, ev.archetype, ang, 16, rng);
      spawned.despawnSec = ev.durationSec;
    }
  }
}

function stepScheduledSwarmEvents(state: SimState, dtSec: number, rng: SeededRng): void {
  const events = state.wave.scheduledEvents;
  if (events.length === 0) {
    return;
  }
  const active: ScheduledSwarmEvent[] = [];
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]!;
    ev.timerSec -= dtSec;
    while (ev.triggersRemaining > 0 && ev.timerSec <= SWARM_TIMER_EPS) {
      executeSwarmEvent(state, ev, rng);
      ev.triggersRemaining -= 1;
      if (ev.triggersRemaining > 0) {
        ev.timerSec += ev.delaySec;
      }
    }
    if (ev.triggersRemaining > 0) {
      active.push(ev);
    }
  }
  state.wave.scheduledEvents = active;
}

function triggerMinuteMilestones(state: SimState, minute: number, rng: SeededRng): void {
  const wave = getWaveForTimeSec(minute * 60);
  const victoryMinute = Math.floor(STAGE_VICTORY_TIME_SEC / 60);
  if (minute > 0 && minute < victoryMinute) {
    state.bannerText = `MINUTE ${String(minute).padStart(2, '0')} HORDE`;
    state.bannerTimerSec = 2.0;
  }
  for (let i = 0; i < wave.elitesAndBosses.length; i += 1) {
    const spec = wave.elitesAndBosses[i]!;
    spawnBossEntity(
      state,
      spec.role,
      spec.baseHpUnits,
      spec.scalesWithPlayerLevel,
      spec.logicalSpeedPxPerSec,
      spec.contactDamage,
      spec.knockbackResistance,
      spec.xpReward,
      wave.chestProfileId,
      rng,
      true,
    );
  }
  state.wave.scheduledEvents = [];
  const defaultArch = wave.archetypeMix[0] ?? 'standard';
  for (let i = 0; i < wave.swarmEvents.length; i += 1) {
    const ev = wave.swarmEvents[i]!;
    const delaySec = Math.max(0, ev.delayMs / 1000);
    const durationSec = Math.max(0, ev.durationMs / 1000);
    const entry: ScheduledSwarmEvent = {
      kind: ev.kind,
      archetype: defaultArch,
      delaySec: delaySec > 0 ? delaySec : DISPLAY_CONTRACT.fixedTickDtSec,
      timerSec: delaySec,
      durationSec,
      triggersRemaining: Math.max(1, ev.repeat + 1),
      chancePct: ev.chancePct,
    };
    if (delaySec <= 0) {
      executeSwarmEvent(state, entry, rng);
      entry.triggersRemaining -= 1;
      if (entry.triggersRemaining > 0) {
        entry.timerSec = entry.delaySec;
        state.wave.scheduledEvents.push(entry);
      }
    } else {
      state.wave.scheduledEvents.push(entry);
    }
  }
}

function spawnSwarmStampedeSalvo(
  state: SimState,
  salvoIndex: number,
  intensity: number,
  rng: SeededRng,
): void {
  const biome = getBiomeById(state.biomeId);
  const wave = getWaveForTimeSec(state.elapsedSec);
  const pressure = getWavePressureProfile(state.elapsedSec);
  const minuteFrac = Math.min(1, Math.max(0, state.elapsedSec / 900));
  const baseAng = (salvoIndex * Math.PI * 0.78 + rng.nextFloat() * 0.55) % (Math.PI * 2);
  const perpX = -Math.sin(baseAng);
  const perpY = Math.cos(baseAng);
  const dirX = -Math.cos(baseAng);
  const dirY = -Math.sin(baseAng);
  const count = Math.min(14, Math.max(6, Math.round(5 + intensity * 2.2)));
  const baseSpd = wave.logicalSpeedPxPerSec > 0 ? wave.logicalSpeedPxPerSec : 52;
  const ambientSpd = baseSpd * biome.stageSpdMul * ENEMY_SPEED_PARITY_MUL * pressure.speedMul;
  const minFloorSpd = 50 + minuteFrac * 28;
  const stampedeSpeed = Math.max(
    minFloorSpd,
    ambientSpd * (1.52 + Math.min(0.28, Math.max(0, intensity - 1) * 0.18)),
  );
  const anchor = computeOffscreenSpawnPoint(state, baseAng, 14);

  for (let i = 0; i < count && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; i += 1) {
    const frac = count > 1 ? i / (count - 1) - 0.5 : 0;
    const lateral = frac * 76 + (rng.nextFloat() - 0.5) * 8;
    const depth = (i % 3) * 12 + rng.nextFloat() * 8;
    const sx = anchor.x + perpX * lateral - dirX * depth;
    const sy = anchor.y + perpY * lateral - dirY * depth;
    const arch: EnemyArchetype = state.elapsedSec >= 480 && i % 3 === 0 ? 'standard' : 'swarmer';
    const spawned = spawnEnemyAt(state, arch, sx, sy, rng);
    spawned.waveRole = 'stampede';
    spawned.speed = stampedeSpeed;
    spawned.stampedeVx = dirX * stampedeSpeed;
    spawned.stampedeVy = dirY * stampedeSpeed;
    spawned.stampedeSec = 5.5;
    spawned.despawnSec = 8.5;
    spawned.knockbackRes = Math.min(0.28, spawned.knockbackRes);
  }
}

function spawnVanguardWaveSalvo(
  state: SimState,
  salvoIndex: number,
  intensity: number,
  rng: SeededRng,
): void {
  const biome = getBiomeById(state.biomeId);
  const baseAng = (salvoIndex * Math.PI + rng.nextFloat() * 0.9) % (Math.PI * 2);
  const count = Math.min(9, Math.max(4, Math.round(3.5 + intensity * 1.8)));
  const vanguardKbRes = computeVanguardKnockbackResistance(state.elapsedSec, biome);
  const hpBoost = 1.35 + Math.min(0.65, Math.max(0, intensity - 1) * 0.36);
  const speedBoost = 1.06 + Math.min(0.18, Math.max(0, intensity - 1) * 0.1);

  for (let i = 0; i < count && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; i += 1) {
    const spread = count > 1 ? (i / (count - 1) - 0.5) * 0.85 : 0;
    const ang = baseAng + spread;
    const spawned = spawnEnemyOffscreen(state, 'heavy_elite', ang, 10 + (i % 2) * 14, rng);
    spawned.waveRole = 'vanguard';
    spawned.isElite = true;
    spawned.chestProfile = null;
    spawned.knockbackRes = vanguardKbRes;
    spawned.maxHp = Math.max(spawned.maxHp, Math.round(spawned.maxHp * hpBoost));
    spawned.hp = spawned.maxHp;
    spawned.speed = Math.max(38, spawned.speed * speedBoost);
    spawned.despawnSec = 26;
  }
}

function spawnRingEncirclementWave(state: SimState, intensity: number, rng: SeededRng): void {
  const biome = getBiomeById(state.biomeId);
  const count = Math.min(24, Math.max(16, Math.round(15 + Math.max(0, intensity - 1) * 3.8)));
  const arch: EnemyArchetype = state.elapsedSec >= 360 || biome.stageNumber >= 2 ? 'heavy_elite' : 'standard';
  const closingMul = computeRingClosingSpeedMul(state.elapsedSec, biome);
  const minuteFrac = Math.min(1, Math.max(0, state.elapsedSec / 900));
  const ringKbRes = Math.min(0.55, 0.25 + minuteFrac * 0.2 + biome.stageKbResBonus);
  const ringSpeedCap = BASE_HERO_STATS.moveSpeedLogicalPxPerSec * (0.78 + (biome.stageNumber - 1) * 0.05);

  for (let k = 0; k < count && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; k += 1) {
    const ang = (Math.PI * 2 * k) / count;
    const spawned = spawnEnemyOffscreen(state, arch, ang, 12, rng);
    spawned.waveRole = 'ring';
    spawned.isRingMember = true;
    spawned.ringSpeedMul = closingMul;
    spawned.speed = Math.min(spawned.speed, ringSpeedCap / Math.max(1, closingMul));
    spawned.maxHp = Math.round(spawned.maxHp * 1.2);
    spawned.hp = spawned.maxHp;
    spawned.knockbackRes = Math.min(0.6, Math.max(spawned.knockbackRes, ringKbRes));
    spawned.despawnSec = 22;
  }
}

function spawnSingleHexHazardAt(state: SimState, x: number, y: number): GroundHazardEntity {
  const biome = getBiomeById(state.biomeId);
  const minuteFrac = Math.min(1, Math.max(0, state.elapsedSec / 900));
  const windupSec = computeHexBarrageWindupSec(state.elapsedSec, biome);
  const radius = Math.min(32, Math.round(26 + minuteFrac * 4 + (biome.stageNumber - 1)));
  const hpScaled = Math.round(state.player.maxHp * (0.24 + minuteFrac * 0.08));
  const flatFloor = 26 + Math.floor(state.elapsedSec / 180) * 4;
  const damage = Math.round(Math.max(flatFloor, hpScaled) * biome.waveDirector.hexDamageMul);
  if (state.groundHazards.length >= MAX_GROUND_HAZARDS) {
    state.groundHazards.shift();
  }
  const hazard: GroundHazardEntity = {
    id: allocId(state),
    kind: 'hex_rune',
    x: Math.round(x),
    y: Math.round(y),
    radius,
    windupSec,
    remainingWindupSec: windupSec,
    damage,
    detonated: false,
    detonateFlashSec: 0,
    detonateFlashDurationSec: HEX_HAZARD_FLASH_SEC,
    hitPlayer: false,
  };
  state.groundHazards.push(hazard);
  return hazard;
}

function spawnHexBarrageSalvo(
  state: SimState,
  _salvoIndex: number,
  intensity: number,
  rng: SeededRng,
): void {
  const placed: { readonly x: number; readonly y: number }[] = [
    { x: Math.round(state.player.x), y: Math.round(state.player.y) },
  ];
  const extraCount = Math.min(3, Math.max(1, Math.floor(1 + Math.max(0, intensity - 1.1) * 1.4)));
  // Keep a clean forward escape corridor along the player's current heading so active kiting dodges reliably
  const heading = Math.atan2(
    Math.hypot(state.player.vx, state.player.vy) > 4 ? state.player.vy : state.player.facingY,
    Math.hypot(state.player.vx, state.player.vy) > 4 ? state.player.vx : state.player.facingX || 1,
  );
  for (let k = 0; k < extraCount; k += 1) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const arcSpread = 0.55 + ((k + 0.5) / extraCount) * 0.9 + (rng.nextFloat() - 0.5) * 0.25 + attempt * 0.14;
      const ang = heading + Math.PI * (0.45 + (arcSpread % 1.1));
      const dist = 62 + rng.nextFloat() * 34;
      const cx = Math.round(state.player.x + Math.cos(ang) * dist);
      const cy = Math.round(state.player.y + Math.sin(ang) * dist * 0.8);
      const tooClose = placed.some((pt) => Math.hypot(pt.x - cx, pt.y - cy) < 48);
      if (!tooClose) {
        placed.push({ x: cx, y: cy });
        break;
      }
    }
  }

  for (let i = 0; i < placed.length; i += 1) {
    const pt = placed[i]!;
    spawnSingleHexHazardAt(state, pt.x, pt.y);
  }
}

function computeSalvoIntervalSec(kind: SpikeWaveEventKind, elapsedSec: number): number {
  const minuteFrac = Math.min(1, Math.max(0, elapsedSec / 900));
  switch (kind) {
    case 'swarm_stampede':
      return Math.max(1.75, 2.25 - minuteFrac * 0.35);
    case 'vanguard_wave':
      return 2.8;
    case 'hex_barrage':
      return Math.max(1.05, 1.38 - minuteFrac * 0.25);
    case 'ring_encirclement':
    default:
      return 0;
  }
}

function fireSpikeWaveSalvo(
  state: SimState,
  kind: SpikeWaveEventKind,
  salvoIndex: number,
  intensity: number,
  rng: SeededRng,
): void {
  switch (kind) {
    case 'swarm_stampede':
      spawnSwarmStampedeSalvo(state, salvoIndex, intensity, rng);
      break;
    case 'vanguard_wave':
      spawnVanguardWaveSalvo(state, salvoIndex, intensity, rng);
      break;
    case 'ring_encirclement':
      spawnRingEncirclementWave(state, intensity, rng);
      break;
    case 'hex_barrage':
      spawnHexBarrageSalvo(state, salvoIndex, intensity, rng);
      break;
  }
}

/** Triggers a choreographed Threat Spike Wave immediately (scheduled by Wave Director or F9 QA trigger). */
export function triggerSpikeWave(
  state: SimState,
  kind: SpikeWaveEventKind | undefined,
  rng: SeededRng,
): ActiveSpikeWaveState {
  const biome = getBiomeById(state.biomeId);
  const plan = computeWaveDirectorCyclePlan(state.wave.directorCycleIndex, state.elapsedSec, biome);
  const resolvedKind =
    kind ?? WAVE_DIRECTOR_ROTATION[state.wave.directorNextSpikeIndex % WAVE_DIRECTOR_ROTATION.length]!;
  if (kind === undefined) {
    state.wave.directorNextSpikeIndex += 1;
  }
  const intensity = plan.intensity;
  const salvoIntervalSec = computeSalvoIntervalSec(resolvedKind, state.elapsedSec);
  const salvoTotal =
    resolvedKind === 'ring_encirclement'
      ? 1
      : resolvedKind === 'vanguard_wave'
        ? 2
        : resolvedKind === 'swarm_stampede'
          ? Math.min(4, Math.max(2, Math.round(1.8 + intensity * 0.9)))
          : Math.min(8, Math.max(5, Math.round(4.4 + intensity * 1.4)));
  const minDurationForSalvos = salvoTotal > 1 ? (salvoTotal - 1) * salvoIntervalSec + 2.2 : plan.spikeDurationSec;
  const durationSec = Math.round(Math.max(plan.spikeDurationSec, minDurationForSalvos) * 10) / 10;

  const active: ActiveSpikeWaveState = {
    kind: resolvedKind,
    label: SPIKE_WAVE_LABELS[resolvedKind],
    cycleIndex: state.wave.directorCycleIndex,
    stageNumber: biome.stageNumber,
    intensity,
    elapsedSec: 0,
    durationSec,
    salvosFired: 1,
    salvoTotal,
    nextSalvoTimerSec: salvoTotal > 1 ? salvoIntervalSec : 0,
    bannerTimerSec: WAVE_DIRECTOR_BANNER_SEC,
    bannerDurationSec: WAVE_DIRECTOR_BANNER_SEC,
  };

  state.wave.directorPhase = 'spike';
  state.wave.directorPhaseTimerSec = durationSec;
  state.wave.directorPhaseDurationSec = durationSec;
  state.wave.activeSpike = active;
  fireSpikeWaveSalvo(state, resolvedKind, 0, intensity, rng);
  return active;
}

function stepWaveDirector(state: SimState, dtSec: number, rng: SeededRng): void {
  if (state.elapsedSec >= STAGE_VICTORY_TIME_SEC) {
    return;
  }
  const spike = state.wave.activeSpike;
  if (spike) {
    spike.elapsedSec += dtSec;
    if (spike.bannerTimerSec > 0) {
      spike.bannerTimerSec = Math.max(0, spike.bannerTimerSec - dtSec);
    }
    if (spike.salvosFired < spike.salvoTotal) {
      spike.nextSalvoTimerSec -= dtSec;
      const interval = Math.max(0.2, computeSalvoIntervalSec(spike.kind, state.elapsedSec));
      while (spike.salvosFired < spike.salvoTotal && spike.nextSalvoTimerSec <= SWARM_TIMER_EPS) {
        fireSpikeWaveSalvo(state, spike.kind, spike.salvosFired, spike.intensity, rng);
        spike.salvosFired += 1;
        if (spike.salvosFired < spike.salvoTotal) {
          spike.nextSalvoTimerSec += interval;
        }
      }
    }
  }

  // Anti-AFK stationary Hex Pulse: past Min 1, camping in one spot for >=6s triggers a crisp telegraphed Hex Rune
  // even between full HEX BARRAGE spikes, killing stand-still screensaver runs regardless of close-range DPS.
  if (state.elapsedSec >= 60) {
    const movedSq =
      (state.player.x - state.wave.stationaryAnchorX) ** 2 +
      (state.player.y - state.wave.stationaryAnchorY) ** 2;
    if (movedSq >= 22 * 22) {
      state.wave.stationaryAnchorX = state.player.x;
      state.wave.stationaryAnchorY = state.player.y;
      state.wave.stationarySec = 0;
      state.wave.stationaryHexCooldownSec = 0;
    } else {
      state.wave.stationarySec += dtSec;
      if (state.wave.stationarySec >= 6.0 && state.wave.activeSpike?.kind !== 'hex_barrage') {
        state.wave.stationaryHexCooldownSec -= dtSec;
        if (state.wave.stationaryHexCooldownSec <= SWARM_TIMER_EPS) {
          spawnSingleHexHazardAt(state, state.player.x, state.player.y);
          state.wave.stationaryHexCooldownSec = 3.6;
        }
      }
    }
  } else {
    state.wave.stationaryAnchorX = state.player.x;
    state.wave.stationaryAnchorY = state.player.y;
    state.wave.stationarySec = 0;
    state.wave.stationaryHexCooldownSec = 0;
  }

  state.wave.directorPhaseTimerSec -= dtSec;
  if (state.wave.directorPhaseTimerSec > SWARM_TIMER_EPS) {
    return;
  }

  const biome = getBiomeById(state.biomeId);
  if (state.wave.directorPhase === 'breather') {
    const plan = computeWaveDirectorCyclePlan(state.wave.directorCycleIndex, state.elapsedSec, biome);
    state.wave.directorPhase = 'buildup';
    state.wave.directorPhaseTimerSec = plan.buildupSec;
    state.wave.directorPhaseDurationSec = plan.buildupSec;
  } else if (state.wave.directorPhase === 'buildup') {
    triggerSpikeWave(state, undefined, rng);
  } else {
    state.wave.activeSpike = null;
    state.wave.directorCycleIndex += 1;
    const nextPlan = computeWaveDirectorCyclePlan(state.wave.directorCycleIndex, state.elapsedSec, biome);
    state.wave.directorPhase = 'breather';
    state.wave.directorPhaseTimerSec = nextPlan.breatherSec;
    state.wave.directorPhaseDurationSec = nextPlan.breatherSec;
  }
}

function stepGroundHazards(state: SimState, dtSec: number, rng: SeededRng): void {
  if (state.groundHazards.length === 0) {
    return;
  }
  const player = state.player;
  const keep: GroundHazardEntity[] = [];

  for (let i = 0; i < state.groundHazards.length; i += 1) {
    const h = state.groundHazards[i]!;
    if (!h.detonated) {
      h.remainingWindupSec -= dtSec;
      if (h.remainingWindupSec <= SWARM_TIMER_EPS) {
        h.remainingWindupSec = 0;
        h.detonated = true;
        h.detonateFlashSec = h.detonateFlashDurationSec;

        const dx = player.x - h.x;
        const dy = player.y - h.y;
        const hitR = h.radius + BASE_HERO_STATS.hitboxRadiusLogicalPx;
        if (dx * dx + dy * dy <= hitR * hitR) {
          if (damagePlayer(state, h.damage, rng)) {
            h.hitPlayer = true;
          }
        }
        state.particles.push({
          prevX: h.x,
          prevY: h.y,
          x: h.x,
          y: h.y,
          vx: 0,
          vy: 0,
          size: 2,
          color: PALETTE.accentEmber,
          prevAgeSec: 0,
          ageSec: 0,
          lifetimeSec: 0.28,
          kind: 'ring',
          spriteKey: null,
          maxRadius: Math.round(h.radius * 1.25),
        });
        pushPixelBurst(
          state,
          h.x,
          h.y - 2,
          10,
          [PALETTE.accentEmber, PALETTE.accentAmber, PALETTE.accentAmberBright, PALETTE.textPrimary],
          32,
          96,
          0.3,
          rng,
        );
        state.screenShakeSec = Math.max(state.screenShakeSec, 0.12);
        state.screenShakeMag = Math.max(state.screenShakeMag, 2);
        emitCue(state, 'prop_break_fire');
        keep.push(h);
        if (state.mode === 'gameover') {
          state.groundHazards = keep;
          return;
        }
        continue;
      }
      keep.push(h);
      continue;
    }

    h.detonateFlashSec -= dtSec;
    if (h.detonateFlashSec > SWARM_TIMER_EPS) {
      keep.push(h);
    }
  }

  state.groundHazards = keep;
}

function stepPeriodicEncirclement(state: SimState, dtSec: number, rng: SeededRng): void {
  if (state.elapsedSec >= STAGE_VICTORY_TIME_SEC) {
    return;
  }
  state.wave.periodicRingTimerSec -= dtSec;
  if (state.wave.periodicRingTimerSec > SWARM_TIMER_EPS) {
    return;
  }
  state.wave.periodicRingTimerSec = PERIODIC_RING_DISABLED_SEC;
  const biome = getBiomeById(state.biomeId);
  const archetype: EnemyArchetype = state.elapsedSec >= 240 ? 'heavy_elite' : 'standard';
  const count = state.elapsedSec >= 240 ? 16 : 12;
  const closingMul = computeRingClosingSpeedMul(state.elapsedSec, biome);
  for (let k = 0; k < count && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; k += 1) {
    const ang = (Math.PI * 2 * k) / count;
    const spawned = spawnEnemyOffscreen(state, archetype, ang, 12, rng);
    spawned.hp *= PERIODIC_RING_HP_MUL;
    spawned.maxHp = spawned.hp;
    spawned.despawnSec = PERIODIC_RING_DURATION_SEC;
    spawned.isRingMember = true;
    spawned.waveRole = 'ring';
    spawned.ringSpeedMul = closingMul;
  }
  if (!state.wave.activeSpike?.bannerTimerSec && state.bannerTimerSec <= 0) {
    state.bannerText = 'ENCIRCLEMENT!';
    state.bannerTimerSec = 1.6;
  }
}

function stepSpawning(state: SimState, dtSec: number, rng: SeededRng): void {
  stepScheduledSwarmEvents(state, dtSec, rng);
  stepPeriodicEncirclement(state, dtSec, rng);
  stepWaveDirector(state, dtSec, rng);

  const maxWaveMinute = Math.min(30, Math.floor(STAGE_VICTORY_TIME_SEC / 60));
  const minute = Math.min(maxWaveMinute, Math.floor(state.elapsedSec / 60));
  if (minute > state.wave.lastMinuteTriggered && minute * 60 < STAGE_VICTORY_TIME_SEC) {
    state.wave.lastMinuteTriggered = minute;
    triggerMinuteMilestones(state, minute, rng);
  }

  const wave = getWaveForTimeSec(state.elapsedSec);
  const mix = wave.archetypeMix;
  if (mix.length === 0) {
    return;
  }

  if (state.wave.rushRemaining > 0 && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap) {
    state.wave.rushTimerSec -= dtSec;
    if (state.wave.rushTimerSec <= 0) {
      state.wave.rushTimerSec = 0.14;
      state.wave.rushRemaining -= 1;
      const ang = rng.nextFloat() * Math.PI * 2;
      spawnEnemyOffscreen(state, mix[0]!, ang, rng.nextFloat() * 44, rng);
    }
  }

  state.wave.spawnTimerSec -= dtSec;
  if (state.wave.spawnTimerSec <= 0) {
    const onboarding = getWaveOnboardingScaling(state.elapsedSec);
    // Modulate ambient trickle cadence by the Breather -> Build-Up -> Threat Spike Wave cycle
    // (preserving 1.0x pacing during the initial 20s opening breather window).
    let phaseIntervalMul = 1.0;
    let phaseCapMul = 1.0;
    if (state.wave.directorPhase === 'breather' && state.wave.directorCycleIndex > 0) {
      phaseIntervalMul = 1.38;
      phaseCapMul = 0.78;
    } else if (state.wave.directorPhase === 'buildup') {
      const denom = Math.max(0.1, state.wave.directorPhaseDurationSec);
      const buildupT = Math.max(0, Math.min(1, 1 - state.wave.directorPhaseTimerSec / denom));
      phaseIntervalMul = 1.0 - buildupT * 0.3;
      phaseCapMul = 1.0 + buildupT * 0.14;
    } else if (state.wave.directorPhase === 'spike') {
      phaseIntervalMul = 0.85;
      phaseCapMul = 1.12;
    }
    const baseInterval = Math.max(0.1, (wave.spawnIntervalMs / 1000) * onboarding.intervalMul * phaseIntervalMul);
    const effectiveMinCap = Math.max(6, Math.round(wave.minActiveCap * phaseCapMul));
    const effectiveMaxCap = Math.min(UNIT_SCALE.globalActiveEnemyCap, Math.max(effectiveMinCap, Math.round(wave.maxActiveCap * phaseCapMul)));
    state.wave.spawnTimerSec = state.enemies.length < effectiveMinCap ? baseInterval * 0.55 : baseInterval;
    if (state.enemies.length < effectiveMaxCap) {
      const batch =
        effectiveMinCap >= 100 && state.enemies.length < effectiveMinCap * 0.6
          ? 3
          : state.enemies.length < effectiveMinCap
            ? 2
            : 1;
      for (let b = 0; b < batch && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; b += 1) {
        const arch = mix[rng.nextInt(0, mix.length)]!;
        const ang = rng.nextFloat() * Math.PI * 2;
        spawnEnemyOffscreen(state, arch, ang, rng.nextFloat() * 52, rng);
      }
    }
  }
}

function triggerDeathDefianceRevival(state: SimState, rng: SeededRng): void {
  const player = state.player;
  player.revivalsLeft = Math.max(0, player.revivalsLeft - 1);
  player.revivalsUsed += 1;
  player.hp = Math.max(1, Math.round(player.maxHp * REVIVAL_HP_RESTORE_RATIO));
  player.invulnSec = REVIVAL_INVULN_SEC;
  player.hitFlashSec = 0.22;

  const radiusSq = REVIVAL_SHOCKWAVE_RADIUS_PX * REVIVAL_SHOCKWAVE_RADIUS_PX;
  const shockDmg = Math.max(35, Math.round(player.maxHp * 0.45));
  const shockMaxKb = Math.max(MAX_KNOCKBACK_SPEED_PX, 440);
  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    if (e.hp <= 0) continue;
    const dx = e.x - player.x;
    const dy = e.y - player.y;
    const d2 = dx * dx + dy * dy;
    if (d2 > radiusSq) continue;
    const dist = Math.sqrt(d2);
    const nx = dist > 1e-4 ? dx / dist : 1;
    const ny = dist > 1e-4 ? dy / dist : 0;
    const dealt = e.category === 'boss' ? Math.round(shockDmg * 0.5) : shockDmg;
    e.hp -= dealt;
    e.hitWhiteTicks = 2;
    e.hitFlashSec = 0.14;
    e.hitFlashCrit = true;
    if (e.category !== 'boss') {
      const falloff = 0.72 + 0.28 * (1 - dist / REVIVAL_SHOCKWAVE_RADIUS_PX);
      const resistFactor = Math.max(0.55, 1 - e.knockbackRes);
      const impulse = 440 * falloff * resistFactor;
      e.kbVx += nx * impulse;
      e.kbVy += ny * impulse;
      const kbSpeed = Math.hypot(e.kbVx, e.kbVy);
      if (kbSpeed > shockMaxKb) {
        const clamp = shockMaxKb / kbSpeed;
        e.kbVx *= clamp;
        e.kbVy *= clamp;
      }
    }
    if (e.hp <= 0) {
      state.kills += 1;
      state.rosaryStats.kills += 1;
      state.rosaryStats.damage += dealt;
      awardGoldFeverKill(state, e);
      spawnXpGem(state, e.x, e.y, e.xpReward, rng);
      if (e.chestProfile) {
        spawnChestAt(state, e.x, e.y, e.chestProfile, null, rng);
      }
      pushDeterministicSparks(
        state,
        e.x,
        e.y - 6,
        8,
        ['#ffd166', PALETTE.accentAmberBright, PALETTE.textPrimary],
        34,
        104,
        0.36,
        823,
      );
    }
  }
  state.enemyProjectiles = [];

  requestHitStop(state, HIT_STOP_REVIVAL_MS);
  applyCameraKick(state, 0, -1, 3.2);
  state.screenShakeSec = Math.max(state.screenShakeSec, 0.3);
  state.screenShakeMag = Math.max(state.screenShakeMag, 3);
  state.screenFlashSec = REVIVAL_FLASH_SEC;
  state.screenFlashColor = PALETTE.accentAmberBright;
  state.revivalFlashSec = 0.78;
  pushJuiceParticle(state, {
    prevX: player.x,
    prevY: player.y - 4,
    x: player.x,
    y: player.y - 4,
    vx: 0,
    vy: 0,
    size: 2,
    color: '#ffd166',
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.46,
    kind: 'ring',
    spriteKey: null,
    maxRadius: REVIVAL_SHOCKWAVE_RADIUS_PX,
  });
  pushJuiceParticle(state, {
    prevX: player.x,
    prevY: player.y - 4,
    x: player.x,
    y: player.y - 4,
    vx: 0,
    vy: 0,
    size: 2,
    color: PALETTE.textPrimary,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.34,
    kind: 'ring',
    spriteKey: null,
    maxRadius: Math.round(REVIVAL_SHOCKWAVE_RADIUS_PX * 0.65),
  });
  pushJuiceParticle(state, {
    prevX: player.x,
    prevY: player.y - 12,
    x: player.x,
    y: player.y - 12,
    vx: 0,
    vy: -8,
    size: 20,
    color: PALETTE.accentAmberBright,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.48,
    kind: 'sprite_burst',
    spriteKey: 'pickup.vfx_spark_gold',
    maxRadius: 32,
  });
  pushDeterministicSparks(
    state,
    player.x,
    player.y - 6,
    26,
    [PALETTE.textPrimary, '#ffd166', PALETTE.accentAmberBright, PALETTE.accentAmber],
    46,
    148,
    0.52,
    829,
  );
  // Anchor REVIVED! a full popped-numeral height (2x scale = 14px + lift) above the lethal `-N` that damagePlayer
  // spawns at player.y - 22, so the two outlined labels never butt together into "-2REVIVED!". Zero PRNG draws.
  pushCosmeticCallout(state, player.x, player.y - REVIVED_CALLOUT_LIFT_PX, 'REVIVED!', 'crit', true);
  state.bannerText = 'DEATH DEFIED!';
  state.bannerTimerSec = 2.0;
  emitCue(state, 'revival');
}

function damagePlayer(state: SimState, rawDamage: number, rng: SeededRng): boolean {
  const player = state.player;
  if (state.godMode || player.invulnSec > 0 || player.hp <= 0) {
    return false;
  }
  const dmg = Math.max(1, Math.round(rawDamage) - player.metaArmor);
  player.hp = Math.max(0, player.hp - dmg);
  player.invulnSec = PLAYER_CONTACT_INVULN_SEC;
  player.hitFlashSec = JUICE_CURVES.hitFlash.standardMs / 1000;
  state.hurtVignetteSec = HURT_VIGNETTE_DURATION_SEC;
  state.screenShakeSec = 0.16;
  state.screenShakeMag = 2;
  applyCameraKick(state, -player.facingX, -player.facingY, 2.0);
  emitCue(state, 'hurt');
  pushDamageNumber(state, player.x, player.y - 12, `-${dmg}`, 'crit', rng);
  if (player.hp <= 0) {
    if (player.revivalsLeft > 0) {
      triggerDeathDefianceRevival(state, rng);
    } else {
      state.mode = 'gameover';
    }
  }
  return true;
}

function stepEnemyProjectiles(state: SimState, dtSec: number, rng: SeededRng): void {
  if (state.enemyProjectiles.length === 0) {
    return;
  }
  const player = state.player;
  const timeFrozen = state.wave.globalFreezeSec > 0 || state.wave.freezeClockSec > 0;
  const keep: EnemyProjectileEntity[] = [];

  for (let i = 0; i < state.enemyProjectiles.length; i += 1) {
    const proj = state.enemyProjectiles[i]!;
    // Suspended arrows are fully time-stopped: neither position nor lifetime advances while frozen.
    if (!timeFrozen) {
      proj.ageSec += dtSec;
      if (proj.ageSec >= proj.lifetimeSec) {
        continue;
      }
      proj.x += proj.vx * dtSec;
      proj.y += proj.vy * dtSec;
    }
    const dx = player.x - proj.x;
    const dy = player.y - 4 - proj.y;
    const hitR = BASE_HERO_STATS.hitboxRadiusLogicalPx + proj.radius - 1;
    if (dx * dx + dy * dy <= hitR * hitR) {
      if (state.godMode) {
        continue;
      }
      if (damagePlayer(state, proj.damage, rng)) {
        if (state.mode === 'gameover') {
          state.enemyProjectiles = keep;
          return;
        }
        continue;
      }
    }
    keep.push(proj);
  }
  state.enemyProjectiles = keep;
}

function stepEnemies(state: SimState, dtSec: number, rng: SeededRng): void {
  const player = state.player;
  const globalFrozen = state.wave.globalFreezeSec > 0;
  const decay = Math.exp(-JUICE_CURVES.knockback.decayRatePerSec * dtSec);
  const live: EnemyEntity[] = [];

  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    if (e.hp <= 0) {
      continue;
    }
    if (e.despawnSec > 0) {
      e.despawnSec -= dtSec;
      if (e.despawnSec <= SWARM_TIMER_EPS) {
        continue;
      }
    }
    snapshotPrevTransform(e);
    e.prevRecoilX = e.recoilX;
    e.prevRecoilY = e.recoilY;
    const recoilMag = Math.hypot(e.recoilX, e.recoilY);
    if (recoilMag > 0) {
      const nextMag = Math.max(0, recoilMag - RECOIL_DECAY_PER_SEC * dtSec);
      const scale = nextMag / recoilMag;
      e.recoilX *= scale;
      e.recoilY *= scale;
    }
    if (e.hitWhiteTicks > 0) {
      e.hitWhiteTicks -= 1;
    }
    if (e.hitFlashSec > 0) {
      e.hitFlashSec = Math.max(0, e.hitFlashSec - dtSec);
    }
    if (e.freezeSec > 0) {
      e.freezeSec = Math.max(0, e.freezeSec - dtSec);
    }

    const dx = player.x - e.x;
    const dy = player.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;

    // Recycle stragglers very far behind player back onto the offscreen viewport perimeter
    const recycleDist = Math.hypot(
      Math.max(160, state.viewWidth * 0.5) + 140,
      Math.max(180, state.viewHeight * 0.5) + 140,
    );
    if (dist > recycleDist && e.category !== 'boss' && !(e.waveRole === 'stampede' && e.stampedeSec > 0)) {
      const wrapAng = rng.nextFloat() * Math.PI * 2;
      const wrapPos = computeOffscreenSpawnPoint(state, wrapAng, 20 + rng.nextFloat() * 28);
      e.x = wrapPos.x;
      e.y = wrapPos.y;
      snapshotPrevTransform(e);
      live.push(e);
      continue;
    }

    const frozenByClock = state.wave.freezeClockSec > 0 && e.category !== 'boss';
    const frozen = globalFrozen || frozenByClock || e.freezeSec > 0;
    if (!frozen) {
      let drawingBow = false;
      if (e.spriteKey === 'enemy.skeleton_archer') {
        if (e.telegraphSec > 0) {
          drawingBow = true;
          e.telegraphSec -= dtSec;
          if (Math.abs(e.aimX) > 0.05) {
            e.faceRight = e.aimX >= 0;
          }
          if (e.telegraphSec <= 0) {
            e.telegraphSec = 0;
            e.rangedCooldownSec = ARCHER_COOLDOWN_SEC;
            if (state.enemyProjectiles.length < MAX_ENEMY_PROJECTILES) {
              const ax = e.x + e.aimX * 6;
              const ay = e.y - 6 + e.aimY * 6;
              state.enemyProjectiles.push({
                id: allocId(state),
                prevX: ax,
                prevY: ay,
                x: ax,
                y: ay,
                vx: e.aimX * ARCHER_ARROW_SPEED_PX,
                vy: e.aimY * ARCHER_ARROW_SPEED_PX,
                angle: Math.atan2(e.aimY, e.aimX),
                radius: ARCHER_ARROW_RADIUS_PX,
                damage: Math.max(6, Math.round(e.contactDamage * 0.74)),
                ageSec: 0,
                lifetimeSec: ARCHER_ARROW_LIFETIME_SEC,
              });
            }
          }
        } else {
          if (e.rangedCooldownSec > 0) {
            e.rangedCooldownSec = Math.max(0, e.rangedCooldownSec - dtSec);
          }
          if (
            e.rangedCooldownSec <= 0 &&
            dist >= ARCHER_MIN_RANGE_PX &&
            dist <= ARCHER_MAX_RANGE_PX &&
            state.enemyProjectiles.length < MAX_ENEMY_PROJECTILES
          ) {
            // Lock unit aim vector at draw start so lateral kiting reliably sidesteps incoming arrows
            const aimDy = dy - 4;
            const aimLen = Math.hypot(dx, aimDy) || 1;
            e.aimX = dx / aimLen;
            e.aimY = aimDy / aimLen;
            e.telegraphSec = ARCHER_TELEGRAPH_SEC;
            drawingBow = true;
          }
        }
      }
      if (!drawingBow) {
        if (e.stampedeSec > 0) {
          e.stampedeSec = Math.max(0, e.stampedeSec - dtSec);
          e.x += e.stampedeVx * state.enemySpeedMul * dtSec;
          e.y += e.stampedeVy * state.enemySpeedMul * dtSec;
          if (Math.abs(e.stampedeVx) > 1.5) {
            e.faceRight = e.stampedeVx >= 0;
          }
          e.walkPhase += dtSec * 14.5;
        } else {
          const ringMul = e.ringSpeedMul > 0 ? e.ringSpeedMul : RING_MEMBER_SPEED_MUL;
          const moveSpd = (e.isRingMember ? e.speed * ringMul : e.speed) * state.enemySpeedMul;
          e.x += (dx / dist) * moveSpd * dtSec;
          e.y += (dy / dist) * moveSpd * dtSec;
          if (Math.abs(dx) > 1.5) {
            e.faceRight = dx >= 0;
          }
          e.walkPhase += dtSec * (e.category === 'swarmer' ? 12.5 : e.category === 'boss' ? 6.5 : 9.2);
        }
      }
    }

    // Time-stopped statues never slide: knockback velocity is banked (no integration, no decay) and released on thaw.
    if (!globalFrozen && !frozenByClock) {
      e.x += e.kbVx * dtSec;
      e.y += e.kbVy * dtSec;
      e.kbVx *= decay;
      e.kbVy *= decay;
      if (Math.abs(e.kbVx) < 0.5) e.kbVx = 0;
      if (Math.abs(e.kbVy) < 0.5) e.kbVy = 0;
    }

    live.push(e);
  }

  state.enemies = live;

  // Freeze Clock / global stopwatch freezes lock enemies as statues: crowd separation never displaces them.
  const isClockFrozen = (e: Readonly<EnemyEntity>): boolean =>
    globalFrozen || (state.wave.freezeClockSec > 0 && e.category !== 'boss');

  // Fixed uniform spatial hash for fast O(n) crowd separation (300-enemy budget safe)
  const grid = new Map<number, EnemyEntity[]>();
  for (let i = 0; i < live.length; i += 1) {
    const e = live[i]!;
    const cx = Math.floor(e.x / SPATIAL_CELL_PX);
    const cy = Math.floor(e.y / SPATIAL_CELL_PX);
    const key = ((cx + 32768) << 16) ^ ((cy + 32768) & 0xffff);
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(e);
  }

  for (let i = 0; i < live.length; i += 1) {
    const a = live[i]!;
    const cx = Math.floor(a.x / SPATIAL_CELL_PX);
    const cy = Math.floor(a.y / SPATIAL_CELL_PX);
    for (let oy = -1; oy <= 1; oy += 1) {
      for (let ox = -1; ox <= 1; ox += 1) {
        const key = ((cx + ox + 32768) << 16) ^ ((cy + oy + 32768) & 0xffff);
        const bucket = grid.get(key);
        if (!bucket) {
          continue;
        }
        for (let j = 0; j < bucket.length; j += 1) {
          const b = bucket[j]!;
          if (b.id <= a.id) {
            continue;
          }
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const minDist = a.radius + b.radius - 1;
          const d2 = dx * dx + dy * dy;
          if (d2 >= minDist * minDist) {
            continue;
          }
          const d = Math.sqrt(d2) || 0.5;
          const push = (minDist - d) * 0.36;
          const nx = dx / d;
          const ny = dy / d;
          if (a.category !== 'boss' && !isClockFrozen(a)) {
            a.x -= nx * push;
            a.y -= ny * push;
          }
          if (b.category !== 'boss' && !isClockFrozen(b)) {
            b.x += nx * push;
            b.y += ny * push;
          }
        }
      }
    }

    // Contact damage check against player (no free radial pushback pulse)
    const aFrozen = isClockFrozen(a) || a.freezeSec > 0;
    if (!state.godMode && player.invulnSec <= 0 && a.hp > 0 && !aFrozen) {
      const pdx = player.x - a.x;
      const pdy = player.y - a.y;
      const pr = BASE_HERO_STATS.hitboxRadiusLogicalPx + a.radius - 2;
      if (pdx * pdx + pdy * pdy <= pr * pr) {
        damagePlayer(state, a.contactDamage, rng);
        if (state.mode === 'gameover') {
          return;
        }
      }
    }
  }
}

/** Wipes all living non-boss enemies inside the active viewport and triggers the silver Rosary flash. */
export function triggerRosaryWipe(state: SimState, rng: SeededRng): number {
  const px = state.player.x;
  const py = state.player.y;
  const halfW = Math.max(160, state.viewWidth * 0.5) + 16;
  const halfH = Math.max(180, state.viewHeight * 0.5) + 16;
  const remaining: EnemyEntity[] = [];
  let wiped = 0;

  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    const onScreen = Math.abs(e.x - px) <= halfW && Math.abs(e.y - py) <= halfH;
    if (e.hp > 0 && e.category !== 'boss' && onScreen) {
      state.rosaryStats.damage += e.hp;
      state.rosaryStats.kills += 1;
      e.hp = 0;
      wiped += 1;
      state.kills += 1;
      awardGoldFeverKill(state, e);
      spawnXpGem(state, e.x, e.y, e.xpReward, rng);
      if (e.chestProfile) {
        spawnChestAt(state, e.x, e.y, e.chestProfile, null, rng);
      }
      pushPixelBurst(state, e.x, e.y - 6, 4, [PALETTE.textPrimary, PALETTE.accentFrost], 24, 68, 0.28, rng);
      continue;
    }
    remaining.push(e);
  }

  state.enemies = remaining;
  state.enemyProjectiles = state.enemyProjectiles.filter(
    (proj) => Math.abs(proj.x - px) > halfW || Math.abs(proj.y - py) > halfH,
  );
  enforceFloorGemClusterMerge(state);
  requestHitStop(state, HIT_STOP_ROSARY_MS);
  applyCameraKick(state, state.player.facingX, state.player.facingY, 3.0);
  state.screenFlashSec = ROSARY_FLASH_SEC;
  state.screenFlashColor = PALETTE.textPrimary;
  state.screenShakeSec = Math.max(state.screenShakeSec, 0.22);
  state.screenShakeMag = Math.max(state.screenShakeMag, 3);
  state.particles.push({
    prevX: px,
    prevY: py - 4,
    x: px,
    y: py - 4,
    vx: 0,
    vy: 0,
    size: 1,
    color: PALETTE.textPrimary,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.34,
    kind: 'ring',
    spriteKey: null,
    maxRadius: Math.round(Math.hypot(halfW, halfH)),
  });
  state.bannerText = 'ROSARY PURGE!';
  state.bannerTimerSec = 1.6;
  emitCue(state, 'pickup_rosary');
  if (wiped > 0) {
    emitCue(state, 'kill');
  }
  return wiped;
}

/** Pulls 100% of floor XP gems across the entire arena toward the hero in a rapid ~2s zipper cascade. */
export function triggerVacuumMagnet(state: SimState, _rng?: SeededRng): number {
  const player = state.player;
  const mag = JUICE_CURVES.magnet;
  let pulled = 0;
  for (let i = 0; i < state.gems.length; i += 1) {
    const gem = state.gems[i]!;
    const dx = player.x - gem.x;
    const dy = player.y - 4 - gem.y;
    const dist = Math.hypot(dx, dy) || 1;
    // Distance-proportional speed floor: every gem (even 2,500+ px arena-edge gems) arrives
    // inside VACUUM_PULL_BUDGET_SEC after its outward anticipation pop, accelerating from there.
    const targetSpeed = Math.max(mag.screenVacuumPullSpeedPxPerSec, dist / VACUUM_PULL_BUDGET_SEC);
    if (gem.magnetState === 'idle') {
      gem.magnetState = 'hop';
      gem.magnetTimerSec = XP_SLINGSHOT_HOP_SEC;
      gem.hopDirX = dx / dist;
      gem.hopDirY = dy / dist;
    }
    gem.pullSpeed = Math.max(gem.pullSpeed, targetSpeed);
    pulled += 1;
  }
  pushJuiceParticle(state, {
    prevX: player.x,
    prevY: player.y - 4,
    x: player.x,
    y: player.y - 4,
    vx: 0,
    vy: 0,
    size: 2,
    color: PALETTE.accentFrost,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.42,
    kind: 'ring',
    spriteKey: null,
    maxRadius: 96,
  });
  pushDeterministicSparks(
    state,
    player.x,
    player.y - 4,
    14,
    [PALETTE.accentFrost, PALETTE.accentAmberBright, PALETTE.textPrimary],
    38,
    108,
    0.4,
    739,
  );
  state.bannerText = 'MAGNET VACUUM!';
  state.bannerTimerSec = 1.5;
  emitCue(state, 'pickup_magnet');
  return pulled;
}

/** Freezes all living non-boss enemies for 5.5s with icy-cyan tint & +35% shatter crit bonus. */
export function triggerFreezeClock(
  state: SimState,
  _rng?: SeededRng,
  durationSec = FREEZE_CLOCK_DURATION_SEC,
): number {
  const dur = Math.max(0.5, durationSec);
  state.wave.freezeClockSec = Math.max(state.wave.freezeClockSec, dur);
  let frozenCount = 0;
  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    if (e.hp <= 0 || e.category === 'boss') continue;
    e.freezeSec = Math.max(e.freezeSec, dur);
    frozenCount += 1;
  }
  pushJuiceParticle(state, {
    prevX: state.player.x,
    prevY: state.player.y - 4,
    x: state.player.x,
    y: state.player.y - 4,
    vx: 0,
    vy: 0,
    size: 2,
    color: PALETTE.accentFrost,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.44,
    kind: 'ring',
    spriteKey: null,
    maxRadius: 112,
  });
  pushDeterministicSparks(
    state,
    state.player.x,
    state.player.y - 4,
    16,
    [PALETTE.accentFrost, '#bae6fd', PALETTE.textPrimary],
    36,
    112,
    0.42,
    751,
  );
  state.bannerText = 'TIME FROZEN!';
  state.bannerTimerSec = 1.5;
  emitCue(state, 'pickup_stopwatch');
  return frozenCount;
}

/** Activates the 7s Gold Fever casino streak (animated HUD ticker + bonus kill coins). */
export function triggerGoldFever(
  state: SimState,
  _rng?: SeededRng,
  emitAudio = true,
  durationSec = GOLD_FEVER_DURATION_SEC,
): void {
  const dur = Math.max(1, durationSec);
  if (state.goldFeverSec <= 0) {
    state.goldFeverCoinsEarned = 0;
  }
  state.goldFeverSec = Math.max(state.goldFeverSec, dur);
  state.goldFeverDurationSec = Math.max(state.goldFeverDurationSec, dur);
  pushJuiceParticle(state, {
    prevX: state.player.x,
    prevY: state.player.y - 4,
    x: state.player.x,
    y: state.player.y - 4,
    vx: 0,
    vy: 0,
    size: 2,
    color: '#ffd166',
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec: 0.36,
    kind: 'ring',
    spriteKey: null,
    maxRadius: 58,
  });
  pushDeterministicSparks(
    state,
    state.player.x,
    state.player.y - 6,
    12,
    ['#ffd166', PALETTE.accentAmberBright, PALETTE.accentAmber],
    34,
    98,
    0.42,
    769,
  );
  if (emitAudio) {
    emitCue(state, 'gold_fever');
  }
}

function stepLoot(state: SimState, dtSec: number, rng: SeededRng): void {
  const player = state.player;
  const mag = JUICE_CURVES.magnet;
  const magnetRadiusSq = player.pickupRadius * player.pickupRadius;
  const snapSq = mag.collectSnapRadiusLogicalPx * mag.collectSnapRadiusLogicalPx;
  const hopSec = XP_SLINGSHOT_HOP_SEC;

  let collectedXp = 0;
  let collectedGemCount = 0;
  let richestTier: XpGemVisualTier = 'shard';
  const collect = (gem: Readonly<XpGemEntity>): void => {
    collectedXp += gem.value;
    collectedGemCount += 1;
    if (XP_TIER_RANK[gem.tier] > XP_TIER_RANK[richestTier]) richestTier = gem.tier;
  };
  const remainingGems: XpGemEntity[] = [];
  for (let i = 0; i < state.gems.length; i += 1) {
    const g = state.gems[i]!;
    snapshotPrevTransform(g);
    const dx = player.x - g.x;
    const dy = player.y - 4 - g.y;
    const d2 = dx * dx + dy * dy;

    if (d2 <= snapSq) {
      collect(g);
      continue;
    }
    if (g.magnetState === 'idle' && d2 <= magnetRadiusSq) {
      const d = Math.sqrt(d2) || 1;
      g.magnetState = 'hop';
      g.magnetTimerSec = hopSec;
      g.hopDirX = dx / d;
      g.hopDirY = dy / d;
      g.pullSpeed = mag.initialPullSpeedPxPerSec;
    }

    if (g.magnetState === 'hop') {
      g.x += g.hopDirX * mag.anticipationHopSpeedPxPerSec * dtSec;
      g.y += g.hopDirY * mag.anticipationHopSpeedPxPerSec * dtSec;
      g.magnetTimerSec -= dtSec;
      if (g.magnetTimerSec <= 0) {
        g.magnetState = 'pull';
      }
    } else if (g.magnetState === 'pull') {
      const d = Math.sqrt(d2) || 1;
      const pullCap = Math.max(mag.maxPullSpeedPxPerSec, g.pullSpeed);
      g.pullSpeed = Math.min(pullCap, g.pullSpeed + mag.pullAccelerationPxPerSec2 * dtSec);
      const stepDist = g.pullSpeed * dtSec;
      if (stepDist >= d) {
        collect(g);
        continue;
      }
      g.x += (dx / d) * stepDist;
      g.y += (dy / d) * stepDist;
    }

    remainingGems.push(g);
  }
  state.gems = remainingGems;
  enforceFloorGemClusterMerge(state);

  if (collectedXp > 0) {
    const sparkPaletteByTier: Readonly<Record<XpGemVisualTier, readonly string[]>> = {
      shard: [PALETTE.xpShard, PALETTE.accentFrost, PALETTE.textPrimary],
      diamond: [PALETTE.xpDiamond, PALETTE.accentFrost, PALETTE.textPrimary],
      prism: [PALETTE.accentAmberBright, PALETTE.accentArcane, PALETTE.textPrimary],
      vault_cluster: ['#ffd166', PALETTE.accentEmber, PALETTE.textPrimary],
    };
    const sparkColors = sparkPaletteByTier[richestTier];
    pushDeterministicSparks(
      state,
      player.x,
      player.y - 6,
      Math.min(6, 2 + Math.min(4, collectedGemCount)),
      sparkColors,
      24,
      74,
      0.26,
      787,
    );
    awardXp(state, collectedXp, XP_TIER_CUES[richestTier], rng);
  }

  // World pickups
  const keepPickups = [];
  for (let i = 0; i < state.pickups.length; i += 1) {
    const item = state.pickups[i]!;
    snapshotPrevTransform(item);
    const dx = player.x - item.x;
    const dy = player.y - 4 - item.y;
    const d = Math.hypot(dx, dy);
    if (d <= 12) {
      if (item.kind === 'gold_pouch') {
        // Common pouches only pay out (x2 while a chest-earned Fever is already live); GOLD FEVER! itself is
        // reserved for 3-/5-item Treasure Chests so it stays a genuine jackpot moment.
        const feverActive = state.goldFeverSec > 0;
        const gainedGold = scaleGoldGain(state, Math.round(item.value * (feverActive ? GOLD_FEVER_POUCH_MUL : 1)));
        state.gold += gainedGold;
        if (feverActive) {
          state.goldFeverCoinsEarned += gainedGold;
        }
        pushDamageNumber(state, item.x, item.y - 8, `+${gainedGold}G`, 'crit', rng);
        emitCue(state, 'pickup_gold');
      } else if (item.kind === 'roast') {
        combatHooks.healPlayer(state, item.value);
        emitCue(state, 'pickup_meat');
      } else if (item.kind === 'magnet') {
        triggerVacuumMagnet(state, rng);
      } else if (item.kind === 'stopwatch') {
        triggerFreezeClock(state, rng, Math.max(FREEZE_CLOCK_DURATION_SEC, item.value));
      } else if (item.kind === 'rosary') {
        triggerRosaryWipe(state, rng);
      }
      continue;
    }
    if (d < player.pickupRadius) {
      const inv = 1 / (d || 1);
      item.x += dx * inv * 135 * dtSec;
      item.y += dy * inv * 135 * dtSec;
    }
    keepPickups.push(item);
  }
  state.pickups = keepPickups;

  // Treasure chests
  if (state.mode === 'playing') {
    for (let i = 0; i < state.chests.length; i += 1) {
      const chest = state.chests[i]!;
      snapshotPrevTransform(chest);
      const dx = player.x - chest.x;
      const dy = player.y - chest.y;
      if (dx * dx + dy * dy <= 16 * 16) {
        state.chests.splice(i, 1);
        openChestReveal(state, chest.profileId, chest.forcedCount, rng);
        break;
      }
    }
  }
}

function stepCosmetics(state: SimState, dtSec: number): void {
  const keepDmg = [];
  for (let i = 0; i < state.damageNumbers.length; i += 1) {
    const n = state.damageNumbers[i]!;
    snapshotPrevTransform(n);
    n.ageSec += dtSec;
    if (n.ageSec >= n.lifetimeSec) {
      continue;
    }
    n.x += n.vx * dtSec;
    n.y += n.vy * dtSec;
    n.vy += (n.isStatus ? 34 : 88) * dtSec;
    n.vx *= 0.94;
    keepDmg.push(n);
  }
  state.damageNumbers = keepDmg;

  const keepFx = [];
  for (let i = 0; i < state.particles.length; i += 1) {
    const fx = state.particles[i]!;
    snapshotPrevTransform(fx);
    fx.prevAgeSec = fx.ageSec;
    fx.ageSec += dtSec;
    if (fx.ageSec >= fx.lifetimeSec) {
      continue;
    }
    fx.x += fx.vx * dtSec;
    fx.y += fx.vy * dtSec;
    fx.vx *= 0.92;
    fx.vy *= 0.92;
    keepFx.push(fx);
  }
  state.particles = keepFx;

  const keepJuice = [];
  for (let i = 0; i < state.juiceParticles.length; i += 1) {
    const fx = state.juiceParticles[i]!;
    snapshotPrevTransform(fx);
    fx.prevAgeSec = fx.ageSec;
    fx.ageSec += dtSec;
    if (fx.ageSec >= fx.lifetimeSec) {
      continue;
    }
    fx.x += fx.vx * dtSec;
    fx.y += fx.vy * dtSec;
    fx.vx *= 0.92;
    fx.vy *= 0.92;
    keepJuice.push(fx);
  }
  state.juiceParticles = keepJuice;
}

export function computeStateHash(state: Readonly<SimState>): string {
  let h = 2166136261 >>> 0;
  const mix = (v: number): void => {
    h ^= v | 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(state.tick);
  mix(Math.round(state.elapsedSec * 1000));
  mix(state.mode.length);
  mix(state.mode.charCodeAt(0));
  mix(getBiomeById(state.biomeId).stageNumber);
  mix(state.rngState);
  mix(state.shrineRngState);
  mix(Math.round(state.player.x * 16));
  mix(Math.round(state.player.y * 16));
  mix(Math.round(state.player.hp * 10));
  mix(state.player.level);
  mix(Math.round(state.player.xp * 10));
  mix(state.kills);
  mix(state.gold);
  mix(state.enemies.length);
  let exSum = 0;
  let eySum = 0;
  let ehpSum = 0;
  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    exSum = (exSum + Math.round(e.x * 8)) | 0;
    eySum = (eySum + Math.round(e.y * 8)) | 0;
    ehpSum = (ehpSum + Math.round(e.hp)) | 0;
  }
  mix(exSum);
  mix(eySum);
  mix(ehpSum);
  mix(state.gems.length);
  let gemXp = 0;
  for (let i = 0; i < state.gems.length; i += 1) {
    gemXp = (gemXp + state.gems[i]!.value) | 0;
  }
  mix(gemXp);
  mix(state.projectiles.length);
  mix(state.enemyProjectiles.length);
  mix(state.groundHazards.length);
  mix(Math.round(state.player.mightMul * 100));
  mix(Math.round(state.player.areaMul * 100));
  mix(Math.round(state.player.moveSpeedMul * 100));
  mix(Math.round(state.player.cooldownMul * 100));
  mix(Math.round(state.player.critChanceBonus * 100));
  mix(Math.round(state.player.xpGainMul * 100));
  mix(Math.round(state.player.goldGainMul * 100));
  mix(Math.round(state.enemySpeedMul * 100));
  mix(state.player.bonusAmount);
  mix(state.player.rerollsLeft);
  mix(state.player.revivalsLeft);
  mix(Math.round(state.goldFeverSec * 100));
  mix(Math.round(state.wave.freezeClockSec * 100));
  mix(state.chests.length);
  mix(state.shrines.length);
  mix(state.shrinesClaimed);
  let spentShrines = 0;
  for (let i = 0; i < state.shrines.length; i += 1) {
    if (state.shrines[i]!.spent) spentShrines += 1;
  }
  mix(spentShrines);
  mix(state.wave.scheduledEvents.length);
  mix(state.wave.directorCycleIndex);
  mix(state.wave.directorPhase.length);
  mix(state.wave.activeSpike ? state.wave.activeSpike.salvosFired + 1 : 0);
  return h.toString(16).padStart(8, '0');
}

export function grantWeaponToPlayer(state: SimState, weaponId: WeaponId, level = 1): WeaponSlotState {
  const clampedLv = Math.max(1, Math.min(8, Math.floor(level)));
  const existing = state.player.weapons.find((w) => w.weaponId === weaponId);
  if (existing) {
    existing.evolvedId = null;
    existing.level = clampedLv;
    existing.cooldownSec = 0.02;
    existing.pendingRepeats = 0;
    existing.volleyTotal = 0;
    existing.repeatIntervalSec = 0;
    existing.repeatTimerSec = 0;
    existing.orbitActiveSec = 0;
    return existing;
  }
  const slot = createInitialWeaponSlot(weaponId);
  slot.level = clampedLv;
  slot.cooldownSec = 0.02;
  state.player.weapons.push(slot);
  ensureWeaponStats(state, weaponId);
  return slot;
}

export function grantPassiveToPlayer(state: SimState, passiveId: PassiveId, level = 1): void {
  const spec = PASSIVE_RELICS[passiveId];
  const clampedLv = Math.max(1, Math.min(spec.maxLevel, Math.floor(level)));
  const existing = state.player.passives.find((item) => item.passiveId === passiveId);
  if (existing) {
    existing.level = clampedLv;
  } else {
    if (state.player.passives.length >= BASE_HERO_STATS.maxPassiveSlots) {
      const pairedSet = new Set(state.player.weapons.map((w) => CORE_WEAPONS[w.weaponId].pairedPassiveId));
      let replaceIdx = state.player.passives.length - 1;
      for (let i = state.player.passives.length - 1; i >= 0; i -= 1) {
        if (!pairedSet.has(state.player.passives[i]!.passiveId)) {
          replaceIdx = i;
          break;
        }
      }
      state.player.passives[replaceIdx] = { passiveId, level: clampedLv };
    } else {
      state.player.passives.push({ passiveId, level: clampedLv });
    }
  }
  recalcPassiveDerivedStats(state);
}

export function setTitleBiome(state: SimState, biomeId: BiomeId): void {
  if (state.biomeId === biomeId) return;
  state.biomeId = biomeId;
  seedBiomeProps(state, 0, 0);
  state.lastStateHash = computeStateHash(state);
}

export function createInitialState(
  heroId: HeroId = 'lantern_knight',
  seed = 20261210,
  biomeId: BiomeId = 'ashwood_courtyard',
  metaRanks?: Readonly<Partial<Record<ArmoryUpgradeId, number>>>,
): SimState {
  const state: SimState = {
    mode: 'title',
    tick: 0,
    seed,
    rngState: seed >>> 0,
    shrineRngState: hashCoords2D(seed, getBiomeById(biomeId).stageNumber, 0x51a7e91d),
    elapsedSec: 0,
    viewWidth: DEFAULT_VIEW_WIDTH,
    viewHeight: DEFAULT_VIEW_HEIGHT,
    heroId,
    biomeId,
    nextEntityId: 1,
    nextShrineId: 1,
    kills: 0,
    gold: 0,
    pendingLevelUps: 0,
    pendingShrineBlessings: 0,
    shrinesClaimed: 0,
    enemySpeedMul: 1,
    godMode: false,
    screenShakeSec: 0,
    screenShakeMag: 0,
    camKickX: 0,
    camKickY: 0,
    hurtVignetteSec: 0,
    revivalFlashSec: 0,
    screenFlashSec: 0,
    screenFlashColor: PALETTE.textPrimary,
    goldFeverSec: 0,
    goldFeverDurationSec: GOLD_FEVER_DURATION_SEC,
    goldFeverCoinsEarned: 0,
    weaponStats: {},
    rosaryStats: { damage: 0, kills: 0 },
    bannerText: '',
    bannerTimerSec: 0,
    camera: { prevX: 0, prevY: 0, x: 0, y: 0 },
    player: createPlayer(heroId, metaRanks),
    enemies: [],
    projectiles: [],
    enemyProjectiles: [],
    groundHazards: [],
    gems: [],
    pickups: [],
    chests: [],
    props: [],
    shrines: [],
    damageNumbers: [],
    particles: [],
    juiceParticles: [],
    perkOffers: [],
    shrineOffers: [],
    chestReveal: null,
    wave: {
      lastMinuteTriggered: 0,
      spawnTimerSec: 0.45,
      propSpawnTimerSec: 1.8,
      rushRemaining: 0,
      rushTimerSec: 0,
      scheduledEvents: [],
      periodicRingTimerSec: PERIODIC_RING_DISABLED_SEC,
      globalFreezeSec: 0,
      freezeClockSec: 0,
      directorPhase: 'breather',
      directorPhaseTimerSec: computeWaveDirectorCyclePlan(0, 0, getBiomeById(biomeId)).breatherSec,
      directorPhaseDurationSec: computeWaveDirectorCyclePlan(0, 0, getBiomeById(biomeId)).breatherSec,
      directorCycleIndex: 0,
      directorNextSpikeIndex: 0,
      activeSpike: null,
      stationaryAnchorX: 0,
      stationaryAnchorY: 0,
      stationarySec: 0,
      stationaryHexCooldownSec: 0,
    },
    hitStop: {
      remainingSec: 0,
      cooldownSec: 0,
      windowUsedMs: 0,
      windowResetSec: 1,
    },
    audioCues: [],
    recentKillTicks: [],
    multiKillStreak: 0,
    multiKillStreakTimerSec: 0,
    lastStateHash: '00000000',
    mergedGemEvents: 0,
  };
  const starter = state.player.weapons[0];
  if (starter) {
    ensureWeaponStats(state, starter.weaponId);
  }
  seedBiomeProps(state, 0, 0);
  state.lastStateHash = computeStateHash(state);
  return state;
}

export function startRun(
  heroId: HeroId,
  rng: SeededRng,
  biomeId: BiomeId = 'ashwood_courtyard',
  viewWidth = DEFAULT_VIEW_WIDTH,
  viewHeight = DEFAULT_VIEW_HEIGHT,
  metaRanks?: Readonly<Partial<Record<ArmoryUpgradeId, number>>>,
): SimState {
  const state = createInitialState(heroId, rng.seed, biomeId, metaRanks);
  setSimViewport(state, viewWidth, viewHeight);
  const biome = getBiomeById(biomeId);
  state.mode = 'playing';
  state.bannerText = biome.name.toUpperCase();
  state.bannerTimerSec = 2.4;

  // Starting ring of Minute 0 swarmers anchored strictly outside the active viewport perimeter
  for (let i = 0; i < UNIT_SCALE.startingSpawns; i += 1) {
    const ang = (Math.PI * 2 * i) / UNIT_SCALE.startingSpawns + (rng.nextFloat() - 0.5) * 0.25;
    spawnEnemyOffscreen(state, 'swarmer', ang, 8 + rng.nextFloat() * 34, rng);
  }
  seedRunicShrines(state, 0, 0);
  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
  return state;
}

export function applyPlaytestCommand(state: SimState, cmd: PlaytestCommand, rng: SeededRng): void {
  switch (cmd.type) {
    case 'toggle_god_mode':
      state.godMode = !state.godMode;
      break;
    case 'set_god_mode':
      state.godMode = cmd.enabled;
      break;
    case 'force_level_up':
      if (state.mode === 'playing' || state.mode === 'paused') {
        state.player.level += 1;
        state.player.xp = 0;
        state.player.xpToNext = computeRunXpToNext(state.player.level);
        state.pendingLevelUps += 1;
        state.perkOffers = rollPerkOffers(state, rng);
        state.mode = 'level_up';
        emitCue(state, 'levelup');
      }
      break;
    case 'spawn_chest':
      if (state.mode === 'playing' || state.mode === 'paused') {
        const dir = state.player.faceRight ? 1 : -1;
        spawnChestAt(state, state.player.x + dir * 28, state.player.y + 4, 'standard_late', cmd.count, rng);
      }
      break;
    case 'warp_minute': {
      const targetSec = Math.min(STAGE_VICTORY_TIME_SEC, Math.max(0, state.elapsedSec + cmd.deltaMinutes * 60));
      state.elapsedSec = targetSec;
      const maxWaveMinute = Math.min(30, Math.floor(STAGE_VICTORY_TIME_SEC / 60));
      const minute = Math.min(maxWaveMinute, Math.floor(state.elapsedSec / 60));
      state.wave.lastMinuteTriggered = minute;
      if (targetSec < STAGE_VICTORY_TIME_SEC) {
        const biome = getBiomeById(state.biomeId);
        const syncedCycle = Math.floor(targetSec / 68);
        const syncedPlan = computeWaveDirectorCyclePlan(syncedCycle, targetSec, biome);
        state.wave.directorCycleIndex = syncedCycle;
        state.wave.directorNextSpikeIndex = syncedCycle;
        state.wave.directorPhase = 'buildup';
        state.wave.directorPhaseTimerSec = Math.max(12, syncedPlan.buildupSec * 0.5);
        state.wave.directorPhaseDurationSec = syncedPlan.buildupSec;
        state.wave.activeSpike = null;
        state.groundHazards = [];
        triggerMinuteMilestones(state, minute, rng);
        // Populate wave pack around player so warp feels instant
        const wave = getWaveForTimeSec(state.elapsedSec);
        const arch = wave.archetypeMix[0] ?? 'standard';
        for (let i = 0; i < 8 && state.enemies.length < UNIT_SCALE.globalActiveEnemyCap; i += 1) {
          const ang = (Math.PI * 2 * i) / 8 + rng.nextFloat() * 0.2;
          spawnEnemyByArchetype(state, arch, ang, 145 + rng.nextFloat() * 42, rng);
        }
      }
      break;
    }
    case 'spawn_boss':
      if (state.mode === 'playing' || state.mode === 'paused') {
        spawnBossEntity(state, 'stage_boss', 15, true, 60, 20, 0.92, 60, 'standard_late', rng);
      }
      break;
    case 'kill_all':
      for (let i = 0; i < state.enemies.length; i += 1) {
        const e = state.enemies[i]!;
        if (e.hp <= 0) continue;
        e.hp = 0;
        if (e.category === 'boss') emitCue(state, 'boss_kill');
        state.kills += 1;
        awardGoldFeverKill(state, e);
        spawnXpGem(state, e.x, e.y, e.xpReward, rng);
        pushPixelBurst(state, e.x, e.y - 6, 4, [PALETTE.accentFrost, PALETTE.textPrimary], 22, 60, 0.26, rng);
      }
      state.enemies = [];
      state.enemyProjectiles = [];
      state.groundHazards = [];
      enforceFloorGemClusterMerge(state);
      emitCue(state, 'pickup_rosary');
      emitCue(state, 'kill');
      break;
    case 'rosary_purge':
      triggerRosaryWipe(state, rng);
      break;
    case 'switch_biome': {
      const biome = getBiomeById(cmd.biomeId);
      state.biomeId = biome.id;
      state.groundHazards = [];
      seedBiomeProps(state, state.player.x, state.player.y);
      seedRunicShrines(state, state.player.x, state.player.y);
      for (let i = 0; i < state.enemies.length; i += 1) {
        const e = state.enemies[i]!;
        if (e.bossRole === 'stage_boss') {
          e.spriteKey = biome.bossSpriteKey;
          e.name = biome.bossName;
        }
      }
      state.bannerText = `STAGE ${biome.stageRoman}: ${biome.name.toUpperCase()}`;
      state.bannerTimerSec = 2.4;
      break;
    }
    case 'max_weapon_and_relic': {
      const targetSlot = cmd.weaponId
        ? grantWeaponToPlayer(state, cmd.weaponId, 8)
        : (state.player.weapons.find((w) => !w.evolvedId) ?? grantWeaponToPlayer(state, 'arc_whip', 8));
      targetSlot.level = 8;
      targetSlot.evolvedId = null;
      const core = CORE_WEAPONS[targetSlot.weaponId];
      grantPassiveToPlayer(state, core.pairedPassiveId, Math.max(1, state.player.passives.find((p) => p.passiveId === core.pairedPassiveId)?.level ?? 1));
      const passive = PASSIVE_RELICS[core.pairedPassiveId];
      state.bannerText = `EVO READY: ${core.name.toUpperCase()} + ${passive.name.toUpperCase()}`;
      state.bannerTimerSec = 2.6;
      emitCue(state, 'levelup');
      break;
    }
    case 'spawn_evolution_chest': {
      if (state.mode === 'playing' || state.mode === 'paused') {
        const dir = state.player.faceRight ? 1 : -1;
        spawnChestAt(state, state.player.x + dir * 26, state.player.y + 2, 'standard_late', cmd.count ?? 3, rng);
        const latest = state.chests[state.chests.length - 1];
        if (latest) {
          latest.spriteKey = 'chest.arcane';
        }
        state.bannerText = 'EVOLUTION CHEST APPEARED!';
        state.bannerTimerSec = 2.0;
        emitCue(state, 'chest_drop');
      }
      break;
    }
    case 'spawn_runic_shrine':
      if (state.mode === 'playing' || state.mode === 'paused') {
        spawnRunicShrineNearPlayer(state);
      }
      break;
    case 'trigger_spike_wave':
      if (state.mode === 'playing' || state.mode === 'paused') {
        triggerSpikeWave(state, cmd.kind, rng);
      }
      break;
    case 'add_gold': {
      const gained = Math.max(0, Math.round(cmd.amount));
      if (gained > 0) {
        state.gold += gained;
        emitCue(state, 'pickup_gold');
      }
      break;
    }
    case 'trigger_vacuum_fever':
      if (state.mode === 'playing' || state.mode === 'paused') {
        if (state.gems.length < 14) {
          for (let i = 0; i < 16; i += 1) {
            const ang = (Math.PI * 2 * i) / 16;
            const dist = 78 + (i % 4) * 38;
            const tierVal = i % 5 === 0 ? 12 : i % 2 === 0 ? 3 : 1;
            spawnXpGem(
              state,
              state.player.x + Math.cos(ang) * dist,
              state.player.y + Math.sin(ang) * dist * 0.72,
              tierVal,
              rng,
            );
          }
        }
        triggerVacuumMagnet(state, rng);
        triggerGoldFever(state, rng, true);
      }
      break;
    case 'trigger_freeze_clock':
      if (state.mode === 'playing' || state.mode === 'paused') {
        triggerFreezeClock(state, rng, FREEZE_CLOCK_DURATION_SEC);
      }
      break;
  }
  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
}

/** Canonical pure fixed-timestep update function (60 Hz). */
export function stepSim(
  state: SimState,
  input: Readonly<InputSnapshot>,
  dtSec: number,
  rng: SeededRng,
): SimState {
  state.audioCues = [];

  if (state.mode === 'chest' && state.chestReveal) {
    state.chestReveal = {
      ...state.chestReveal,
      openAgeSec: state.chestReveal.openAgeSec + dtSec,
    };
    stepCosmetics(state, dtSec);
    return state;
  }

  if (state.mode !== 'playing') {
    return state;
  }

  state.tick += 1;
  if (state.bannerTimerSec > 0) {
    state.bannerTimerSec = Math.max(0, state.bannerTimerSec - dtSec);
  }
  if (state.screenShakeSec > 0) {
    state.screenShakeSec = Math.max(0, state.screenShakeSec - dtSec);
  }
  if (state.camKickX !== 0 || state.camKickY !== 0) {
    const kickDecay = Math.exp(-26 * dtSec);
    state.camKickX *= kickDecay;
    state.camKickY *= kickDecay;
    if (Math.hypot(state.camKickX, state.camKickY) < 0.08) {
      state.camKickX = 0;
      state.camKickY = 0;
    }
  }
  if (state.hurtVignetteSec > 0) {
    state.hurtVignetteSec = Math.max(0, state.hurtVignetteSec - dtSec);
  }
  if (state.revivalFlashSec > 0) {
    state.revivalFlashSec = Math.max(0, state.revivalFlashSec - dtSec);
  }
  if (state.screenFlashSec > 0) {
    state.screenFlashSec = Math.max(0, state.screenFlashSec - dtSec);
  }
  if (state.multiKillStreakTimerSec > 0) {
    state.multiKillStreakTimerSec = Math.max(0, state.multiKillStreakTimerSec - dtSec);
    if (state.multiKillStreakTimerSec <= 0) {
      state.multiKillStreak = 0;
    }
  }

  // Rolling 1-second hit-stop freeze budget
  const hs = state.hitStop;
  hs.windowResetSec -= dtSec;
  if (hs.windowResetSec <= 0) {
    hs.windowResetSec = 1;
    hs.windowUsedMs = 0;
  }
  if (hs.cooldownSec > 0) {
    hs.cooldownSec = Math.max(0, hs.cooldownSec - dtSec);
  }
  if (hs.remainingSec > 0) {
    // Round to the nearest whole fixed tick (half-tick epsilon): 35 ms -> 2 ticks, 45-50 ms -> 3 ticks, and float
    // residue (e.g. 0.05 - 3 * (1/60)) can never leak an extra frozen tick.
    const nextRemaining = hs.remainingSec - dtSec;
    hs.remainingSec = nextRemaining <= dtSec * 0.5 ? 0 : nextRemaining;
    snapshotAllMovableTransforms(state);
    stepCosmetics(state, dtSec * 0.35);
    state.rngState = rng.getState();
    state.lastStateHash = computeStateHash(state);
    return state;
  }

  state.elapsedSec += dtSec;
  if (state.wave.globalFreezeSec > 0) {
    state.wave.globalFreezeSec = Math.max(0, state.wave.globalFreezeSec - dtSec);
  }
  if (state.wave.freezeClockSec > 0) {
    state.wave.freezeClockSec = Math.max(0, state.wave.freezeClockSec - dtSec);
  }
  if (state.goldFeverSec > 0) {
    state.goldFeverSec = Math.max(0, state.goldFeverSec - dtSec);
  }

  // Linear arcade acceleration and 2-3 sim-tick stop traction (zero exponential ice-skating drift)
  const p = state.player;
  snapshotPrevTransform(p);
  const topSpeed = BASE_HERO_STATS.moveSpeedLogicalPxPerSec * p.moveSpeedMul;
  const moveMag = Math.hypot(input.moveX, input.moveY);
  const clampedX = moveMag > 1 ? input.moveX / moveMag : input.moveX;
  const clampedY = moveMag > 1 ? input.moveY / moveMag : input.moveY;
  const targetVx = clampedX * topSpeed;
  const targetVy = clampedY * topSpeed;
  const hasMove = moveMag > 0.01;
  if (hasMove) {
    const dvx = targetVx - p.vx;
    const dvy = targetVy - p.vy;
    const dvMag = Math.hypot(dvx, dvy);
    const reversing = p.vx * targetVx + p.vy * targetVy < 0;
    const maxDelta = topSpeed * PLAYER_ACCEL_RATE_MUL * (reversing ? PLAYER_REVERSE_ACCEL_MUL : 1) * dtSec;
    if (dvMag <= maxDelta || dvMag === 0) {
      p.vx = targetVx;
      p.vy = targetVy;
    } else {
      const ratio = maxDelta / dvMag;
      p.vx += dvx * ratio;
      p.vy += dvy * ratio;
    }
  } else {
    const curMag = Math.hypot(p.vx, p.vy);
    const maxStop = topSpeed * PLAYER_STOP_DECEL_MUL * dtSec;
    if (curMag <= maxStop || curMag === 0) {
      p.vx = 0;
      p.vy = 0;
    } else {
      const keep = (curMag - maxStop) / curMag;
      p.vx *= keep;
      p.vy *= keep;
    }
  }
  p.x += p.vx * dtSec;
  p.y += p.vy * dtSec;

  // Keep facing live whenever input updates facing (supports mouse aim & keyboard/touch flip)
  if (Math.hypot(input.facingX, input.facingY) > 0.01) {
    p.facingX = input.facingX;
    p.facingY = input.facingY;
    if (Math.abs(input.facingX) > 0.05) {
      p.faceRight = input.facingX >= 0;
    }
  }

  const curSpeed = Math.hypot(p.vx, p.vy);
  if (curSpeed > 8) {
    p.walkPhase += dtSec * 12.2 * (curSpeed / Math.max(1, topSpeed));
    p.dustTimerSec -= dtSec;
    if (p.dustTimerSec <= 0 && state.particles.length < MAX_PARTICLES) {
      p.dustTimerSec = 0.12;
      const trailX = curSpeed > 0 ? -(p.vx / curSpeed) * 3 : 0;
      const dx = p.x + trailX + (rng.nextFloat() * 2 - 1) * 2.5;
      const dy = p.y + (rng.nextFloat() - 0.3) * 1.5;
      state.particles.push({
        prevX: dx,
        prevY: dy,
        x: dx,
        y: dy,
        vx: -p.vx * 0.14 + (rng.nextFloat() - 0.5) * 7,
        vy: -4 - rng.nextFloat() * 5,
        size: rng.nextFloat() < 0.68 ? 1 : 2,
        color: rng.nextFloat() < 0.65 ? PALETTE.textMuted : PALETTE.borderSubtle,
        prevAgeSec: 0,
        ageSec: 0,
        lifetimeSec: 0.25,
        kind: 'pixel',
        spriteKey: null,
        maxRadius: 0,
      });
    }
  } else {
    p.walkPhase = 0;
    p.dustTimerSec = 0.04;
  }

  // Soft circular push-out against solid non-breakable stone landmarks and Runic Shrine pedestals
  for (let i = 0; i < state.props.length; i += 1) {
    const prop = state.props[i]!;
    if (prop.breakable) continue;
    const dx = p.x - prop.x;
    const dy = p.y - prop.y;
    const minDist = prop.radius + BASE_HERO_STATS.hitboxRadiusLogicalPx;
    const d2 = dx * dx + dy * dy;
    if (d2 < minDist * minDist) {
      const d = Math.sqrt(d2) || 0.5;
      p.x = prop.x + (dx / d) * minDist;
      p.y = prop.y + (dy / d) * minDist;
    }
  }
  for (let i = 0; i < state.shrines.length; i += 1) {
    const shrine = state.shrines[i]!;
    const dx = p.x - shrine.x;
    const dy = p.y - shrine.y;
    const minDist = shrine.radius + BASE_HERO_STATS.hitboxRadiusLogicalPx;
    const d2 = dx * dx + dy * dy;
    if (d2 < minDist * minDist) {
      const d = Math.sqrt(d2) || 0.5;
      p.x = shrine.x + (dx / d) * minDist;
      p.y = shrine.y + (dy / d) * minDist;
    }
  }

  stepCameraFollow(state.camera, p.x, p.y, dtSec);

  if (p.invulnSec > 0) p.invulnSec = Math.max(0, p.invulnSec - dtSec);
  if (p.hitFlashSec > 0) p.hitFlashSec = Math.max(0, p.hitFlashSec - dtSec);
  if (p.regenPerSec > 0 && p.hp > 0 && p.hp < p.maxHp) {
    p.regenAccum += p.regenPerSec * dtSec;
    if (p.regenAccum >= 1) {
      const whole = Math.floor(p.regenAccum);
      p.regenAccum -= whole;
      p.hp = Math.min(p.maxHp, p.hp + whole);
    }
  }

  maintainPerimeterProps(state, dtSec, rng);
  if (state.tick % 30 === 0) {
    maintainRunicShrines(state);
  }
  stepSpawning(state, dtSec, rng);
  stepWeapons(state, dtSec, rng, combatHooks);
  stepProjectiles(state, dtSec, rng, combatHooks);
  stepEnemies(state, dtSec, rng);
  if (state.mode === 'playing') {
    stepEnemyProjectiles(state, dtSec, rng);
  }
  if (state.mode === 'playing') {
    stepGroundHazards(state, dtSec, rng);
  }
  if (state.mode === 'playing') {
    stepLoot(state, dtSec, rng);
  }
  if (state.mode === 'playing') {
    stepRunicShrines(state, dtSec, rng);
  }
  stepCosmetics(state, dtSec);

  if (state.mode === 'playing' && state.elapsedSec >= STAGE_VICTORY_TIME_SEC) {
    state.mode = 'victory';
  }

  state.rngState = rng.getState();
  state.lastStateHash = computeStateHash(state);
  return state;
}
