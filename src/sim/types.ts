import type {
  AtlasCategory,
  BossRole,
  ChestItemCount,
  ChestProfileId,
  EnemyArchetype,
  EvolutionId,
  InterpolatedTransform,
  PassiveId,
  SwarmEventKind,
  WeaponId,
} from '../contracts/index.ts';
import type { BiomeId } from './biomes.ts';
import type { HeroId } from './heroes.ts';

export type GameMode = 'title' | 'playing' | 'paused' | 'level_up' | 'chest' | 'shrine_blessing' | 'gameover' | 'victory';

export type ShrineBlessingId =
  | 'oath_of_might'
  | 'chrono_pulse'
  | 'arcane_reach'
  | 'sanctuary_blood'
  | 'swift_stride'
  | 'gilded_harvest'
  | 'cursed_bargain';

export type EnemyTierCategory = Extract<AtlasCategory, 'swarmer' | 'standard' | 'elite' | 'boss'>;

export type DamageNumberTier = 'normal' | 'crit' | 'frost' | 'curse' | 'heal';

export type XpGemVisualTier = 'shard' | 'diamond' | 'prism' | 'vault_cluster';

export type PickupKind = 'gold_pouch' | 'roast' | 'magnet' | 'stopwatch' | 'rosary';

/** Run ledger for one source of kills (a weapon, or the Rosary). */
export interface WeaponRunStats {
  /** Total effective (non-overkill) HP damage dealt by this source during the current run. */
  damage: number;
  /** Total enemies defeated by this source during the current run. */
  kills: number;
}

export type ChestSpriteTier = 'chest.wood' | 'chest.iron' | 'chest.royal' | 'chest.arcane';

export type WeaponAudioCue = 'whip' | 'bolt' | 'blade' | 'cleaver' | 'strike' | 'frost' | 'aura' | 'cinder';

/** Semantic sound events emitted by the sim (names only; `src/audio/` owns how they sound). */
export type SimAudioCue =
  | WeaponAudioCue
  | `${WeaponAudioCue}_evo`
  | 'blade_hit'
  | 'cleaver_hit'
  | 'hit'
  | 'crit'
  | 'kill'
  | 'kill_elite'
  | 'multi_kill'
  | 'xp'
  | 'xp_amber'
  | 'xp_violet'
  | 'xp_prismatic'
  | 'levelup'
  | 'chest_drop'
  | 'chest_1'
  | 'chest_3'
  | 'chest_5'
  | 'chest_evo'
  | 'hurt'
  | 'prop_break'
  | 'prop_break_fire'
  | 'pickup_gold'
  | 'pickup_meat'
  | 'pickup_magnet'
  | 'pickup_stopwatch'
  | 'pickup_rosary'
  | 'shrine_activate'
  | 'gold_fever'
  | 'revival'
  | 'boss'
  | 'boss_kill';

export interface WeaponSlotState {
  weaponId: WeaponId;
  level: number;
  evolvedId: EvolutionId | null;
  cooldownSec: number;
  pendingRepeats: number;
  volleyTotal: number;
  repeatIntervalSec: number;
  repeatTimerSec: number;
  orbitPhase: number;
  orbitActiveSec: number;
}

export interface PassiveSlotState {
  passiveId: PassiveId;
  level: number;
}

export interface PlayerState extends InterpolatedTransform {
  vx: number;
  vy: number;
  facingX: number;
  facingY: number;
  faceRight: boolean;
  hp: number;
  maxHp: number;
  xp: number;
  xpToNext: number;
  level: number;
  invulnSec: number;
  hitFlashSec: number;
  walkPhase: number;
  dustTimerSec: number;
  regenAccum: number;
  moveSpeedMul: number;
  mightMul: number;
  cooldownMul: number;
  areaMul: number;
  durationMul: number;
  luckMul: number;
  bonusAmount: number;
  gildedMightBonus: number;
  gildedAreaBonus: number;
  gildedAmountBonus: number;
  shrineMightBonus: number;
  shrineCooldownDelta: number;
  shrineAreaBonus: number;
  shrinePickupRadiusBonus: number;
  shrineMaxHpBonus: number;
  shrineMoveSpeedBonus: number;
  metaMightBonus: number;
  metaMaxHpBonus: number;
  metaArmor: number;
  metaMoveSpeedBonus: number;
  metaCooldownDelta: number;
  metaPickupRadiusBonus: number;
  rerollsLeft: number;
  revivalsLeft: number;
  revivalsUsed: number;
  critChanceBonus: number;
  xpGainMul: number;
  goldGainMul: number;
  shrineBlessings: Partial<Record<ShrineBlessingId, number>>;
  regenPerSec: number;
  pickupRadius: number;
  cursedStrikes: boolean;
  weapons: WeaponSlotState[];
  passives: PassiveSlotState[];
}

export type EnemyWaveRole = 'normal' | 'stampede' | 'vanguard' | 'ring' | 'shrine_ambush';

export type WaveDirectorPhase = 'breather' | 'buildup' | 'spike';

export type SpikeWaveEventKind =
  | 'swarm_stampede'
  | 'vanguard_wave'
  | 'ring_encirclement'
  | 'hex_barrage';

export interface ActiveSpikeWaveState {
  readonly kind: SpikeWaveEventKind;
  readonly label: string;
  readonly cycleIndex: number;
  readonly stageNumber: 1 | 2 | 3;
  readonly intensity: number;
  elapsedSec: number;
  durationSec: number;
  salvosFired: number;
  salvoTotal: number;
  nextSalvoTimerSec: number;
  bannerTimerSec: number;
  bannerDurationSec: number;
}

export interface GroundHazardEntity {
  id: number;
  kind: 'hex_rune';
  x: number;
  y: number;
  radius: number;
  windupSec: number;
  remainingWindupSec: number;
  damage: number;
  detonated: boolean;
  detonateFlashSec: number;
  detonateFlashDurationSec: number;
  hitPlayer: boolean;
}

export interface EnemyEntity extends InterpolatedTransform {
  id: number;
  spriteKey: string;
  category: EnemyTierCategory;
  name: string;
  bossRole: BossRole | null;
  isElite: boolean;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  contactDamage: number;
  knockbackRes: number;
  xpReward: number;
  chestProfile: ChestProfileId | null;
  kbVx: number;
  kbVy: number;
  prevRecoilX: number;
  prevRecoilY: number;
  recoilX: number;
  recoilY: number;
  faceRight: boolean;
  hitFlashSec: number;
  hitFlashCrit: boolean;
  hitWhiteTicks: number;
  freezeSec: number;
  despawnSec: number;
  walkPhase: number;
  rangedCooldownSec: number;
  telegraphSec: number;
  aimX: number;
  aimY: number;
  isRingMember: boolean;
  waveRole: EnemyWaveRole;
  stampedeVx: number;
  stampedeVy: number;
  stampedeSec: number;
  ringSpeedMul: number;
}

export interface EnemyProjectileEntity extends InterpolatedTransform {
  id: number;
  vx: number;
  vy: number;
  angle: number;
  radius: number;
  damage: number;
  ageSec: number;
  lifetimeSec: number;
}

export type ProjectileKind =
  | 'whip_slash'
  | 'homing_bolt'
  | 'orbit_blade'
  | 'boomerang_cleaver'
  | 'storm_bolt'
  | 'frost_pulse'
  | 'ward_ring'
  | 'cinder_zone';

export interface ProjectileEntity extends InterpolatedTransform {
  id: number;
  kind: ProjectileKind;
  weaponId: WeaponId;
  evolved: boolean;
  vx: number;
  vy: number;
  accelX: number;
  accelY: number;
  angle: number;
  orbitRadius: number;
  orbitAngle: number;
  orbitSpeed: number;
  radius: number;
  halfW: number;
  halfH: number;
  damage: number;
  critChance: number;
  critMultiplier: number;
  knockback: number;
  freezeSec: number;
  pierceLeft: number;
  ageSec: number;
  lifetimeSec: number;
  tickIntervalSec: number;
  faceRight: boolean;
  cursed: boolean;
  aftershockTimerSec: number;
  lifestealLeft: number;
  shatterRatio: number;
  followsPlayer: boolean;
  hitCooldowns: Record<number, number>;
}

export interface XpGemEntity extends InterpolatedTransform {
  id: number;
  value: number;
  tier: XpGemVisualTier;
  spriteKey: string;
  spawnTick: number;
  magnetState: 'idle' | 'hop' | 'pull';
  magnetTimerSec: number;
  pullSpeed: number;
  hopDirX: number;
  hopDirY: number;
  bobOffset: number;
}

export interface WorldPickupEntity extends InterpolatedTransform {
  id: number;
  kind: PickupKind;
  spriteKey: string;
  value: number;
  bobOffset: number;
}

export interface ChestEntity extends InterpolatedTransform {
  id: number;
  spriteKey: ChestSpriteTier;
  profileId: ChestProfileId;
  forcedCount: ChestItemCount | null;
  bobOffset: number;
}

export interface WorldPropEntity {
  id: number;
  spriteKey: string;
  x: number;
  y: number;
  radius: number;
  breakable: boolean;
  emitsFire: boolean;
  hp: number;
  maxHp: number;
  hitFlashSec: number;
  sizePx: 16 | 32;
}

export interface RunicShrineEntity {
  id: number;
  x: number;
  y: number;
  radius: number;
  chargeRadius: number;
  /** Normalized fill progress in `[0, 1]`. */
  chargeProgress: number;
  charging: boolean;
  /** True once stepping inside the charge ring has triggered this shrine's local ambush pack. */
  ambushTriggered: boolean;
  /** Permanently set once activated so a shrine can never trigger twice. */
  spent: boolean;
}

export interface ShrineBlessingOffer {
  readonly id: ShrineBlessingId;
  readonly title: string;
  readonly iconKey: string;
  readonly iconCategory: AtlasCategory;
  readonly accentHex: string;
  readonly cursed: boolean;
  readonly currentStacks: number;
  readonly chips: readonly string[];
  readonly drawbackChip: string | null;
  readonly note: string;
}

export interface DamageNumberEntity extends InterpolatedTransform {
  id: number;
  entityId: number;
  isStatus: boolean;
  vx: number;
  vy: number;
  text: string;
  tier: DamageNumberTier;
  ageSec: number;
  lifetimeSec: number;
}

export interface VfxParticleEntity extends InterpolatedTransform {
  vx: number;
  vy: number;
  size: number;
  color: string;
  prevAgeSec: number;
  ageSec: number;
  lifetimeSec: number;
  kind: 'pixel' | 'ring' | 'sprite_burst';
  spriteKey: string | null;
  maxRadius: number;
}

export type GildedBonusKind = 'double_level' | 'bonus_amount' | 'power_surge';

export interface GildedRollSpec {
  readonly kind: GildedBonusKind;
  readonly label: string;
}

export interface PerkOffer {
  readonly id: string;
  readonly kind: 'weapon' | 'passive' | 'evolution' | 'gold_heal';
  readonly targetId: string;
  readonly title: string;
  readonly badge: string;
  readonly iconKey: string;
  readonly currentLevel: number;
  readonly nextLevel: number;
  readonly deltaLines: readonly string[];
  readonly accentHex: string;
  readonly synergyTag: string | null;
  readonly synergyIconKey: string | null;
  readonly gilded: boolean;
  readonly gildedBonus: GildedRollSpec | null;
}

export interface ChestRewardEntry {
  readonly title: string;
  readonly subtitle: string;
  readonly iconKey: string;
  readonly badge: string;
  readonly accentHex: string;
  readonly goldBonus: number;
  readonly isEvolution: boolean;
  readonly evolutionFormula: string | null;
}

export interface ChestRevealState {
  readonly tierSprite: ChestSpriteTier;
  readonly count: ChestItemCount;
  readonly rewards: readonly ChestRewardEntry[];
  readonly totalGold: number;
  readonly openAgeSec: number;
  readonly hasEvolution: boolean;
}

export interface ScheduledSwarmEvent {
  kind: SwarmEventKind;
  archetype: EnemyArchetype;
  delaySec: number;
  timerSec: number;
  durationSec: number;
  triggersRemaining: number;
  chancePct: number;
}

export interface WaveTrackerState {
  lastMinuteTriggered: number;
  spawnTimerSec: number;
  propSpawnTimerSec: number;
  rushRemaining: number;
  rushTimerSec: number;
  scheduledEvents: ScheduledSwarmEvent[];
  periodicRingTimerSec: number;
  globalFreezeSec: number;
  freezeClockSec: number;
  directorPhase: WaveDirectorPhase;
  directorPhaseTimerSec: number;
  directorPhaseDurationSec: number;
  directorCycleIndex: number;
  directorNextSpikeIndex: number;
  activeSpike: ActiveSpikeWaveState | null;
  stationaryAnchorX: number;
  stationaryAnchorY: number;
  stationarySec: number;
  stationaryHexCooldownSec: number;
}

export interface HitStopState {
  remainingSec: number;
  cooldownSec: number;
  windowUsedMs: number;
  windowResetSec: number;
}

export interface SimState {
  mode: GameMode;
  tick: number;
  seed: number;
  rngState: number;
  shrineRngState: number;
  elapsedSec: number;
  viewWidth: number;
  viewHeight: number;
  heroId: HeroId;
  biomeId: BiomeId;
  nextEntityId: number;
  nextShrineId: number;
  kills: number;
  gold: number;
  pendingLevelUps: number;
  pendingShrineBlessings: number;
  shrinesClaimed: number;
  enemySpeedMul: number;
  godMode: boolean;
  screenShakeSec: number;
  screenShakeMag: number;
  camKickX: number;
  camKickY: number;
  hurtVignetteSec: number;
  revivalFlashSec: number;
  screenFlashSec: number;
  screenFlashColor: string;
  goldFeverSec: number;
  goldFeverDurationSec: number;
  goldFeverCoinsEarned: number;
  weaponStats: Partial<Record<WeaponId, WeaponRunStats>>;
  /** Rosary purges, kept apart from the weapons so the run summary adds up to `kills`. */
  rosaryStats: WeaponRunStats;
  bannerText: string;
  bannerTimerSec: number;
  camera: InterpolatedTransform;
  player: PlayerState;
  enemies: EnemyEntity[];
  projectiles: ProjectileEntity[];
  enemyProjectiles: EnemyProjectileEntity[];
  groundHazards: GroundHazardEntity[];
  gems: XpGemEntity[];
  pickups: WorldPickupEntity[];
  chests: ChestEntity[];
  props: WorldPropEntity[];
  shrines: RunicShrineEntity[];
  damageNumbers: DamageNumberEntity[];
  particles: VfxParticleEntity[];
  /** Dedicated cosmetic juice particles (death pops, pickup sparkles, fever/revival/vacuum rings) isolated from gameplay particle cap. */
  juiceParticles: VfxParticleEntity[];
  perkOffers: PerkOffer[];
  shrineOffers: ShrineBlessingOffer[];
  chestReveal: ChestRevealState | null;
  wave: WaveTrackerState;
  hitStop: HitStopState;
  audioCues: SimAudioCue[];
  /** Ticks of the latest weapon kills not yet spent on a `multi_kill` cue (audio only, outside the state hash). */
  recentKillTicks: number[];
  /** Rolling multi-kill callout streak counter & decay timer (cosmetic, outside the state hash). */
  multiKillStreak: number;
  multiKillStreakTimerSec: number;
  lastStateHash: string;
  mergedGemEvents: number;
}

export type PlaytestCommand =
  | { readonly type: 'toggle_god_mode' }
  | { readonly type: 'set_god_mode'; readonly enabled: boolean }
  | { readonly type: 'force_level_up' }
  | { readonly type: 'spawn_chest'; readonly count: ChestItemCount }
  | { readonly type: 'warp_minute'; readonly deltaMinutes: number }
  | { readonly type: 'spawn_boss' }
  | { readonly type: 'kill_all' }
  | { readonly type: 'rosary_purge' }
  | { readonly type: 'switch_biome'; readonly biomeId: BiomeId }
  | { readonly type: 'max_weapon_and_relic'; readonly weaponId?: WeaponId }
  | { readonly type: 'spawn_evolution_chest'; readonly count?: ChestItemCount }
  | { readonly type: 'spawn_runic_shrine' }
  | { readonly type: 'trigger_spike_wave'; readonly kind?: SpikeWaveEventKind }
  | { readonly type: 'add_gold'; readonly amount: number }
  | { readonly type: 'trigger_vacuum_fever' }
  | { readonly type: 'trigger_freeze_clock' };
