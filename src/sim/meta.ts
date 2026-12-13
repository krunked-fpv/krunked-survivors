import { deepFreeze } from '../contracts/index.ts';
import { BIOME_ROSTER, type BiomeId } from './biomes.ts';

export type ArmoryUpgradeId =
  | 'might'
  | 'max_vitality'
  | 'iron_skin'
  | 'swiftness'
  | 'arcane_haste'
  | 'magnetism'
  | 'reroll_seal'
  | 'death_defiance';

export interface ArmoryUpgradeSpec {
  readonly id: ArmoryUpgradeId;
  readonly name: string;
  readonly shortEffect: string;
  readonly perRankLabel: string;
  readonly maxRank: number;
  readonly costs: readonly number[];
  readonly iconKey: string;
  readonly accentHex: string;
}

export type ArmoryRanks = Readonly<Record<ArmoryUpgradeId, number>>;

export interface MetaRecords {
  readonly bestTimeSec: number;
  readonly bestKills: number;
  readonly totalRuns: number;
  readonly clearedBiomes: readonly BiomeId[];
}

export interface MetaVault {
  readonly version: 1;
  readonly gold: number;
  readonly spentGold: number;
  readonly ranks: ArmoryRanks;
  readonly records: MetaRecords;
}

export interface MetaBonuses {
  readonly mightBonus: number;
  readonly maxHpBonus: number;
  readonly armorFlat: number;
  readonly moveSpeedBonus: number;
  readonly cooldownDelta: number;
  readonly pickupRadiusBonus: number;
  readonly rerollsPerRun: number;
  readonly revivalsPerRun: number;
}

export interface MetaVaultStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RunBankSummary {
  readonly goldEarned: number;
  readonly elapsedSec: number;
  readonly kills: number;
  readonly biomeId: BiomeId;
  readonly victory: boolean;
}

export const META_VAULT_STORAGE_KEY = 'krunked.meta.v1';
export const META_VAULT_VERSION = 1 as const;
export const BASE_FREE_REROLLS_PER_RUN = 1;

export const ARMORY_UPGRADES: readonly ArmoryUpgradeSpec[] = deepFreeze([
  {
    id: 'might',
    name: 'Might',
    shortEffect: '+5% DAMAGE',
    perRankLabel: '+5% MIGHT / RANK',
    maxRank: 5,
    costs: [120, 260, 480, 820, 1300],
    iconKey: 'icon.evo.aegis_gyre',
    accentHex: '#f4a259',
  },
  {
    id: 'max_vitality',
    name: 'Max Vitality',
    shortEffect: '+15 MAX HP',
    perRankLabel: '+15 MAX HP / RANK',
    maxRank: 5,
    costs: [100, 220, 400, 680, 1080],
    iconKey: 'icon.passive.vital_vessel',
    accentHex: '#e05a4f',
  },
  {
    id: 'iron_skin',
    name: 'Iron Skin',
    shortEffect: '-1 DMG TAKEN',
    perRankLabel: '-1 HIT DMG (MIN 1)',
    maxRank: 3,
    costs: [180, 420, 800],
    iconKey: 'icon.weapon.ward_aura',
    accentHex: '#a3aac2',
  },
  {
    id: 'swiftness',
    name: 'Swiftness',
    shortEffect: '+5% SPEED',
    perRankLabel: '+5% MOVE SPD / RANK',
    maxRank: 3,
    costs: [150, 360, 720],
    iconKey: 'icon.armory.swiftness',
    accentHex: '#7ec8e3',
  },
  {
    id: 'arcane_haste',
    name: 'Arcane Haste',
    shortEffect: '-4% COOLDOWN',
    perRankLabel: '+4% CDR (55% CAP)',
    maxRank: 3,
    costs: [220, 520, 980],
    iconKey: 'icon.passive.chrono_tome',
    accentHex: '#9b8afb',
  },
  {
    id: 'magnetism',
    name: 'Magnetism',
    shortEffect: '+18% PICKUP',
    perRankLabel: '+18% PICKUP / RANK',
    maxRank: 3,
    costs: [140, 340, 660],
    iconKey: 'icon.passive.lodestone_ring',
    accentHex: '#69b7d6',
  },
  {
    id: 'reroll_seal',
    name: 'Reroll Seal',
    shortEffect: '+1 REROLL',
    perRankLabel: '+1 REROLL / RUN',
    maxRank: 3,
    costs: [200, 460, 880],
    iconKey: 'icon.passive.gilded_die',
    accentHex: '#ffd166',
  },
  {
    id: 'death_defiance',
    name: 'Death Defiance',
    shortEffect: '+1 REVIVAL',
    perRankLabel: 'REVIVE 50% HP ONCE',
    maxRank: 1,
    costs: [900],
    iconKey: 'icon.passive.ember_heart',
    accentHex: '#ffd18c',
  },
]);

export const ARMORY_UPGRADE_IDS: readonly ArmoryUpgradeId[] = deepFreeze(
  ARMORY_UPGRADES.map((spec) => spec.id),
);

export const DEFAULT_ARMORY_RANKS: ArmoryRanks = deepFreeze({
  might: 0,
  max_vitality: 0,
  iron_skin: 0,
  swiftness: 0,
  arcane_haste: 0,
  magnetism: 0,
  reroll_seal: 0,
  death_defiance: 0,
});

const VALID_BIOME_IDS: ReadonlySet<string> = new Set(BIOME_ROSTER.map((b) => b.id));

export function getArmoryUpgradeDef(id: ArmoryUpgradeId): ArmoryUpgradeSpec {
  return ARMORY_UPGRADES.find((item) => item.id === id) ?? ARMORY_UPGRADES[0]!;
}

export function getNextArmoryUpgradeCost(id: ArmoryUpgradeId, currentRank: number): number | null {
  const def = getArmoryUpgradeDef(id);
  const rank = Math.max(0, Math.floor(Number.isFinite(currentRank) ? currentRank : 0));
  if (rank >= def.maxRank) {
    return null;
  }
  return def.costs[rank] ?? null;
}

export function computeArmoryTotalCostForRank(id: ArmoryUpgradeId, rank: number): number {
  const def = getArmoryUpgradeDef(id);
  const clamped = Math.max(0, Math.min(def.maxRank, Math.floor(Number.isFinite(rank) ? rank : 0)));
  let total = 0;
  for (let i = 0; i < clamped; i += 1) {
    total += def.costs[i] ?? 0;
  }
  return total;
}

export function computeTotalSpentGold(ranks: Readonly<Partial<Record<ArmoryUpgradeId, number>>>): number {
  let total = 0;
  for (let i = 0; i < ARMORY_UPGRADES.length; i += 1) {
    const spec = ARMORY_UPGRADES[i]!;
    total += computeArmoryTotalCostForRank(spec.id, ranks[spec.id] ?? 0);
  }
  return total;
}

export function sanitizeArmoryRanks(raw: unknown): ArmoryRanks {
  const rec = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const next: Record<ArmoryUpgradeId, number> = {
    might: 0,
    max_vitality: 0,
    iron_skin: 0,
    swiftness: 0,
    arcane_haste: 0,
    magnetism: 0,
    reroll_seal: 0,
    death_defiance: 0,
  };
  for (let i = 0; i < ARMORY_UPGRADES.length; i += 1) {
    const spec = ARMORY_UPGRADES[i]!;
    const v = rec[spec.id];
    if (typeof v === 'number' && Number.isFinite(v)) {
      next[spec.id] = Math.max(0, Math.min(spec.maxRank, Math.floor(v)));
    }
  }
  return next;
}

export function createDefaultMetaVault(): MetaVault {
  return {
    version: META_VAULT_VERSION,
    gold: 0,
    spentGold: 0,
    ranks: { ...DEFAULT_ARMORY_RANKS },
    records: {
      bestTimeSec: 0,
      bestKills: 0,
      totalRuns: 0,
      clearedBiomes: [],
    },
  };
}

export function computeMetaBonuses(ranks?: Readonly<Partial<Record<ArmoryUpgradeId, number>>>): MetaBonuses {
  const safe = sanitizeArmoryRanks(ranks);
  return {
    mightBonus: safe.might * 0.05,
    maxHpBonus: safe.max_vitality * 15,
    armorFlat: safe.iron_skin,
    moveSpeedBonus: safe.swiftness * 0.05,
    cooldownDelta: -safe.arcane_haste * 0.04,
    pickupRadiusBonus: safe.magnetism * 0.18,
    rerollsPerRun: BASE_FREE_REROLLS_PER_RUN + safe.reroll_seal,
    revivalsPerRun: safe.death_defiance,
  };
}

export function canPurchaseArmoryUpgrade(vault: Readonly<MetaVault>, id: ArmoryUpgradeId): boolean {
  const rank = vault.ranks[id] ?? 0;
  const cost = getNextArmoryUpgradeCost(id, rank);
  return cost !== null && vault.gold >= cost;
}

export function purchaseArmoryUpgrade(
  vault: Readonly<MetaVault>,
  id: ArmoryUpgradeId,
): { readonly vault: MetaVault; readonly purchased: boolean; readonly cost: number } {
  const rank = vault.ranks[id] ?? 0;
  const cost = getNextArmoryUpgradeCost(id, rank);
  if (cost === null || vault.gold < cost) {
    return { vault, purchased: false, cost: 0 };
  }
  const nextRanks: ArmoryRanks = {
    ...vault.ranks,
    [id]: rank + 1,
  };
  const nextVault: MetaVault = {
    ...vault,
    gold: vault.gold - cost,
    spentGold: computeTotalSpentGold(nextRanks),
    ranks: nextRanks,
  };
  return { vault: nextVault, purchased: true, cost };
}

export function refundAllArmoryUpgrades(
  vault: Readonly<MetaVault>,
): { readonly vault: MetaVault; readonly refundedGold: number } {
  const refundedGold = computeTotalSpentGold(vault.ranks);
  if (refundedGold <= 0) {
    return { vault, refundedGold: 0 };
  }
  const nextVault: MetaVault = {
    ...vault,
    gold: vault.gold + refundedGold,
    spentGold: 0,
    ranks: { ...DEFAULT_ARMORY_RANKS },
  };
  return { vault: nextVault, refundedGold };
}

export function grantMetaGold(vault: Readonly<MetaVault>, amount: number): MetaVault {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  if (safeAmount <= 0) {
    return vault;
  }
  return {
    ...vault,
    gold: vault.gold + safeAmount,
  };
}

export function bankCompletedRun(vault: Readonly<MetaVault>, summary: Readonly<RunBankSummary>): MetaVault {
  const earned = Number.isFinite(summary.goldEarned) ? Math.max(0, Math.round(summary.goldEarned)) : 0;
  const timeSec = Number.isFinite(summary.elapsedSec) ? Math.max(0, Math.round(summary.elapsedSec)) : 0;
  const kills = Number.isFinite(summary.kills) ? Math.max(0, Math.round(summary.kills)) : 0;
  const clearedSet = new Set<BiomeId>(vault.records.clearedBiomes);
  if (summary.victory && VALID_BIOME_IDS.has(summary.biomeId)) {
    clearedSet.add(summary.biomeId);
  }
  return {
    ...vault,
    gold: vault.gold + earned,
    records: {
      bestTimeSec: Math.max(vault.records.bestTimeSec, timeSec),
      bestKills: Math.max(vault.records.bestKills, kills),
      totalRuns: vault.records.totalRuns + 1,
      clearedBiomes: BIOME_ROSTER.map((b) => b.id).filter((id) => clearedSet.has(id)),
    },
  };
}

function sanitizeNonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function parseMetaVault(raw: string | null): MetaVault {
  if (!raw) {
    return createDefaultMetaVault();
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return createDefaultMetaVault();
    }
    const obj = parsed as Record<string, unknown>;
    if (obj['version'] !== META_VAULT_VERSION) {
      return createDefaultMetaVault();
    }
    const ranks = sanitizeArmoryRanks(obj['ranks']);
    const recRaw =
      typeof obj['records'] === 'object' && obj['records'] !== null
        ? (obj['records'] as Record<string, unknown>)
        : {};
    const clearedRaw = Array.isArray(recRaw['clearedBiomes']) ? recRaw['clearedBiomes'] : [];
    const clearedSet = new Set<BiomeId>();
    for (let i = 0; i < clearedRaw.length; i += 1) {
      const candidate = clearedRaw[i];
      if (typeof candidate === 'string' && VALID_BIOME_IDS.has(candidate)) {
        clearedSet.add(candidate as BiomeId);
      }
    }
    return {
      version: META_VAULT_VERSION,
      gold: sanitizeNonNegInt(obj['gold']),
      spentGold: computeTotalSpentGold(ranks),
      ranks,
      records: {
        bestTimeSec: sanitizeNonNegInt(recRaw['bestTimeSec']),
        bestKills: sanitizeNonNegInt(recRaw['bestKills']),
        totalRuns: sanitizeNonNegInt(recRaw['totalRuns']),
        clearedBiomes: BIOME_ROSTER.map((b) => b.id).filter((id) => clearedSet.has(id)),
      },
    };
  } catch {
    return createDefaultMetaVault();
  }
}

export function serializeMetaVault(vault: Readonly<MetaVault>): string {
  return JSON.stringify(vault);
}

export function loadMetaVault(storage: MetaVaultStorage | null): MetaVault {
  try {
    return parseMetaVault(storage?.getItem(META_VAULT_STORAGE_KEY) ?? null);
  } catch {
    return createDefaultMetaVault();
  }
}

/**
 * Reads the freshest persisted vault (another tab may have banked or spent Gold since this tab booted),
 * falling back to the caller's cached copy only when storage is unavailable or empty.
 */
export function readLatestMetaVault(storage: MetaVaultStorage | null, cached: Readonly<MetaVault>): MetaVault {
  if (!storage) {
    return cached;
  }
  let raw: string | null;
  try {
    raw = storage.getItem(META_VAULT_STORAGE_KEY);
  } catch {
    return cached;
  }
  return raw === null ? cached : parseMetaVault(raw);
}

/** Why a vault write did not reach persistent storage. */
export type MetaVaultWriteError =
  /** `localStorage` is inaccessible (sandboxed iframe / disabled storage): progress lives for this session only. */
  | 'storage_unavailable'
  /** `QuotaExceededError` (storage full, or Safari private mode's 0-byte quota). */
  | 'quota_exceeded'
  /** `SecurityError`: the browser refused storage access. */
  | 'storage_blocked'
  /** Any other `setItem` exception. */
  | 'write_failed';

/**
 * Explicit persistence outcome. `ok` is true only when the vault is durably stored (or nothing needed writing).
 * `vault` is the copy callers must adopt: on a rejected write it is the last persisted vault (the change is rolled
 * back, never silently pretended), and with no storage at all it is the session-only in-memory result.
 */
export interface MetaVaultWriteResult {
  readonly ok: boolean;
  readonly vault: MetaVault;
  readonly error: MetaVaultWriteError | null;
}

function classifyStorageWriteError(err: unknown): MetaVaultWriteError {
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
  const code = typeof err === 'object' && err !== null && 'code' in err ? (err as { code: unknown }).code : undefined;
  // 22 = legacy QUOTA_EXCEEDED_ERR, 1014 = Firefox NS_ERROR_DOM_QUOTA_REACHED
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014) {
    return 'quota_exceeded';
  }
  if (name === 'SecurityError' || code === 18) {
    return 'storage_blocked';
  }
  return 'write_failed';
}

/**
 * Read-modify-write against the latest persisted vault so additive deltas (banked run Gold, records,
 * Armory purchases / refunds) from multiple open tabs merge instead of a stale tab overwriting newer data.
 * `mutate` must express its change relative to `latest` (e.g. `bankCompletedRun(latest, summary)`).
 *
 * If storage rejects the write, the result rolls back to `latest` (what is actually persisted) with `ok: false`,
 * so a Gold credit, purchase or refund is never reported as saved when it was not.
 */
export function commitMetaVault(
  storage: MetaVaultStorage | null,
  cached: Readonly<MetaVault>,
  mutate: (latest: Readonly<MetaVault>) => MetaVault,
): MetaVaultWriteResult {
  const latest = readLatestMetaVault(storage, cached);
  const next = mutate(latest);
  if (next === latest) {
    return { ok: true, vault: latest, error: null };
  }
  const written = saveMetaVault(storage, next);
  if (written.ok || written.error === 'storage_unavailable') {
    return written;
  }
  return { ok: false, vault: latest, error: written.error };
}

export function saveMetaVault(storage: MetaVaultStorage | null, vault: Readonly<MetaVault>): MetaVaultWriteResult {
  if (!storage) {
    return { ok: false, vault, error: 'storage_unavailable' };
  }
  try {
    storage.setItem(META_VAULT_STORAGE_KEY, serializeMetaVault(vault));
    return { ok: true, vault, error: null };
  } catch (err) {
    return { ok: false, vault, error: classifyStorageWriteError(err) };
  }
}
