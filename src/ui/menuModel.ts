/** Pure view models behind the menus: no DOM, so every rule here is unit-tested headlessly. */

import { CORE_WEAPONS, EVOLVED_WEAPONS, PASSIVE_RELICS, type AtlasCategory, type PassiveId, type WeaponId } from '../contracts/index.ts';
import { SHRINE_BLESSING_ROSTER, type HeroDefinition, type PerkOffer, type ShrineBlessingId, type SimState } from '../sim/index.ts';

export type PerkTone = 'weapon' | 'relic' | 'evolution' | 'supply';

export interface PerkPips {
  readonly filled: number;
  readonly max: number;
}

export interface PerkSynergy {
  /** `ready` means this pick completes the pair: the next chest evolves the weapon. */
  readonly ready: boolean;
  readonly label: string;
  readonly detail: string;
  readonly iconKey: string | null;
}

export interface PerkCardModel {
  readonly tone: PerkTone;
  readonly banner: string;
  readonly pips: PerkPips | null;
  readonly chips: readonly string[];
  readonly note: string | null;
  readonly synergy: PerkSynergy | null;
  readonly gilded: boolean;
  readonly gildedTag: string | null;
}

const CHIP_RULES: readonly (readonly [RegExp, (m: RegExpExecArray) => readonly string[]])[] = [
  // "DMG 10  AMT 1" (a brand new weapon) -> two absolute chips
  [/^DMG (\d+)\s+AMT (\d+)$/, (m) => [`${m[1]} DMG`, `${m[2]} PROJ`]],
  [/^CD -(\d+)MS$/, (m) => [`-${trimNumber(Number(m[1]) / 1000)}S COOLDOWN`]],
  [/^CD ([\d.]+)S$/, (m) => [`${trimNumber(Number(m[1]))}S COOLDOWN`]],
  [/^(HEAL|GOLD) (\+\d+)(?: HP)?$/, (m) => [`${m[2]} ${m[1] === 'HEAL' ? 'HP' : 'GOLD'}`]],
  // "DMG +5 (15)", "AREA +10%", "MAX HP +20%" -> sign first, so the gain reads at a glance
  [/^([A-Z ]+?) ([+-][\d.]+(?:%|S|\/S)?)(?: \(\d+\))?$/, (m) => [`${m[2]} ${m[1]}`]],
  [/^([A-Z ]+?) ([\d.]+S)$/, (m) => [`${m[2]} ${m[1]}`]],
];

function trimNumber(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** Rewrites a sim delta line into stat chips. Lines without a number are flavor, not stats. */
export function toStatChips(line: string): readonly string[] {
  for (const [rule, build] of CHIP_RULES) {
    const match = rule.exec(line);
    if (match) return build(match);
  }
  return /\d/.test(line) ? [line] : [];
}

function describeSynergy(offer: PerkOffer): PerkSynergy | null {
  if (!offer.synergyTag) return null;
  const weaponId =
    offer.kind === 'passive'
      ? (Object.keys(CORE_WEAPONS) as WeaponId[]).find((id) => CORE_WEAPONS[id].pairedPassiveId === offer.targetId)
      : (offer.targetId as WeaponId);
  if (!weaponId) return null;
  const weapon = CORE_WEAPONS[weaponId];
  const evolution = EVOLVED_WEAPONS[weapon.evolutionId].name.toUpperCase();
  const weaponName = weapon.name.toUpperCase();
  const iconKey = offer.synergyIconKey;

  if (offer.kind === 'evolution') return null;
  if (offer.synergyTag.startsWith('EVO READY')) {
    return { ready: true, label: 'EVOLUTION READY', detail: `${weaponName} > ${evolution}`, iconKey };
  }
  if (offer.kind === 'passive') {
    return { ready: false, label: 'EVOLVES', detail: weaponName, iconKey };
  }
  return { ready: false, label: 'PAIRS WITH', detail: PASSIVE_RELICS[weapon.pairedPassiveId].name.toUpperCase(), iconKey };
}

function describePips(offer: PerkOffer): PerkPips | null {
  if (offer.kind === 'gold_heal') return null;
  const max = offer.kind === 'passive' ? PASSIVE_RELICS[offer.targetId as PassiveId].maxLevel : 8;
  return { filled: offer.currentLevel, max };
}

const BANNERS: Readonly<Record<PerkOffer['kind'], readonly [PerkTone, string]>> = {
  weapon: ['weapon', 'WEAPON'],
  passive: ['relic', 'RELIC'],
  evolution: ['evolution', 'EVOLVED'],
  gold_heal: ['supply', 'SUPPLY'],
};

export function describePerk(offer: PerkOffer): PerkCardModel {
  const [tone, banner] = BANNERS[offer.kind];
  const isNew = offer.currentLevel === 0 && offer.kind !== 'gold_heal';
  const chips =
    offer.kind === 'evolution'
      ? [`RANK ${offer.nextLevel}`, ...offer.deltaLines.slice(2).flatMap((line) => toStatChips(line))]
      : offer.deltaLines.flatMap((line) => toStatChips(line));
  const note = offer.deltaLines.find((line) => toStatChips(line).length === 0 && !/\d/.test(line)) ?? null;
  return {
    tone,
    banner: isNew ? `NEW ${banner}` : banner,
    pips: describePips(offer),
    chips,
    note,
    synergy: describeSynergy(offer),
    gilded: offer.gilded,
    gildedTag: offer.gilded ? 'LUCKY ROLL!' : null,
  };
}

export interface HeroBadge {
  readonly value: string;
  readonly label: string;
}

/** Two headline stats per hero, from the roster's own stat tag. */
export function heroBadges(hero: HeroDefinition): readonly HeroBadge[] {
  return hero.statTag.split(/\s{2,}/).map((part) => {
    const [value = part, ...label] = part.split(' ');
    return { value, label: label.join(' ') };
  });
}

export interface RunSummaryRow {
  readonly id: WeaponId | 'rosary';
  readonly name: string;
  readonly iconKey: string;
  readonly iconCategory: AtlasCategory;
  readonly evolved: boolean;
  /** `null` for sources that never level (the Rosary). */
  readonly level: number | null;
  readonly damage: number;
  readonly kills: number;
  /** A pure control weapon (Frost Nova line): it freezes, so a damage figure would mislead. */
  readonly control: boolean;
  /** Meter length relative to the top source, `0..1`. */
  readonly meter: number;
  /** Share of all damage this run, `0..1`. */
  readonly share: number;
}

/** Damage ledger for the run summary, biggest contributor first. Kills add up to the run's total. */
export function summarizeRun(state: Pick<SimState, 'weaponStats' | 'rosaryStats' | 'player'>): readonly RunSummaryRow[] {
  const sources: Omit<RunSummaryRow, 'meter' | 'share'>[] = state.player.weapons.map((slot) => {
    const stats = state.weaponStats[slot.weaponId] ?? { damage: 0, kills: 0 };
    const damage = Math.round(stats.damage);
    return {
      id: slot.weaponId,
      name: slot.evolvedId ? EVOLVED_WEAPONS[slot.evolvedId].name : CORE_WEAPONS[slot.weaponId].name,
      iconKey: slot.evolvedId ? `icon.evo.${slot.evolvedId}` : `icon.weapon.${slot.weaponId}`,
      iconCategory: 'icon',
      evolved: slot.evolvedId !== null,
      level: slot.level,
      damage,
      kills: stats.kills,
      control: damage === 0 && CORE_WEAPONS[slot.weaponId].levels.every((level) => level.damage === 0),
    };
  });
  const { rosaryStats } = state;
  if (rosaryStats.kills > 0) {
    sources.push({
      id: 'rosary',
      name: 'Rosary',
      iconKey: 'pickup.rosary',
      iconCategory: 'pickup',
      evolved: false,
      level: null,
      damage: Math.round(rosaryStats.damage),
      kills: rosaryStats.kills,
      control: false,
    });
  }
  sources.sort((a, b) => b.damage - a.damage || b.kills - a.kills);
  const top = Math.max(1, sources[0]?.damage ?? 0);
  const total = Math.max(1, sources.reduce((sum, row) => sum + row.damage, 0));
  return sources.map((row) => ({ ...row, meter: row.damage / top, share: row.damage / total }));
}

/** `950`, `1240`, `48.2K`, `1.3M`. No separators: a one-pixel comma reads as a decimal point. */
export function formatCount(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n < 10_000) return String(n);
  if (n < 999_950) return `${(n / 1000).toFixed(1)}K`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export interface ShrineBlessingChip {
  readonly id: ShrineBlessingId;
  readonly label: string;
  readonly stacks: number;
  readonly cursed: boolean;
}

/** Active permanent Runic Shrine blessings formatted as compact chips for Pause and Run Summary. */
export function summarizeShrineBlessings(
  state: Readonly<{ readonly player: Readonly<Pick<SimState['player'], 'shrineBlessings'>> }>,
): readonly ShrineBlessingChip[] {
  const chips: ShrineBlessingChip[] = [];
  for (const def of SHRINE_BLESSING_ROSTER) {
    const stacks = state.player.shrineBlessings[def.id] ?? 0;
    if (stacks <= 0) continue;
    chips.push({
      id: def.id,
      label: stacks > 1 ? `${def.title.toUpperCase()} x${stacks}` : def.title.toUpperCase(),
      stacks,
      cursed: def.cursed,
    });
  }
  return chips;
}
