import { deepFreeze, PALETTE, type AtlasCategory, type SeededRng } from '../contracts/index.ts';
import type { ShrineBlessingId, ShrineBlessingOffer, SimState } from './types.ts';

/** Generous minimum distance between any two Runic Shrines (active or spent). */
export const SHRINE_MIN_SPACING_PX = 900;
/** Distance ring for the guaranteed opening shrine so the beacon leads players early. */
export const SHRINE_FIRST_MIN_DIST_PX = 460;
export const SHRINE_FIRST_MAX_DIST_PX = 580;
/** Max world distance at which the subtle off-screen cyan pixel arrow points to an uncharged shrine. */
export const SHRINE_BEACON_MAX_DIST_PX = 1400;
/** Solid pedestal push-out radius matching the 32x32 rune obelisk prop footprint. */
export const SHRINE_PEDESTAL_RADIUS_PX = 10;
/** Hold-the-ring charge circle radius in logical pixels. */
export const SHRINE_CHARGE_RADIUS_PX = 52;
/** Seconds spent inside the circle required to charge a shrine from 0% to 100%. */
export const SHRINE_CHARGE_DURATION_SEC = 2.5;
/** Charge decay multiplier while standing outside the circle (0.35x of fill rate). */
export const SHRINE_DECAY_SPEED_RATIO = 0.35;
/** Shockwave radius clearing nearby non-boss foes on shrine completion. */
export const SHRINE_SHOCKWAVE_RADIUS_PX = 132;
/** Outward knockback velocity impulse applied to non-boss foes on completion. */
export const SHRINE_SHOCKWAVE_IMPULSE_PX = 290;
/** Fallback crit multiplier when Swift Stride enables crits on weapons with baseline `critMultiplier <= 1`. */
export const SHRINE_DEFAULT_CRIT_MULTIPLIER = 1.5;
/** Target number of uncharged shrines maintained within beacon range as the hero explores. */
export const SHRINE_NEARBY_TARGET_COUNT = 2;
export const SHRINE_SPAWN_MIN_DIST_PX = 920;
export const SHRINE_SPAWN_MAX_DIST_PX = 1360;
/** Hard cap on permanent shrine boons claimable during a single run so shrine hunting stays meaningful without runaway stacking. */
export const SHRINE_MAX_BOONS_PER_RUN = 6;
/** Maximum stacks of any individual blessing offered by live Runic Shrine rolls. */
export const SHRINE_MAX_STACKS_PER_BLESSING = 2;
/** Local ambush pack triggered upon stepping into an uncharged shrine's 52px ring. */
export const SHRINE_AMBUSH_BASE_PACK = 6;
export const SHRINE_AMBUSH_MAX_PACK = 10;
export const SHRINE_AMBUSH_RADIUS_MIN_PX = 112;
export const SHRINE_AMBUSH_RADIUS_MAX_PX = 148;
/** Fallback gold & heal tribute if a residual shrine is activated after hitting `SHRINE_MAX_BOONS_PER_RUN`. */
export const SHRINE_TRIBUTE_GOLD = 75;
export const SHRINE_TRIBUTE_HEAL_RATIO = 0.25;

export interface ShrineBlessingDefinition {
  readonly id: ShrineBlessingId;
  readonly title: string;
  readonly iconKey: string;
  readonly iconCategory: AtlasCategory;
  readonly accentHex: string;
  readonly cursed: boolean;
  readonly chips: readonly string[];
  readonly drawbackChip: string | null;
  readonly note: string;
  readonly mightBonus: number;
  readonly cooldownDelta: number;
  readonly areaBonus: number;
  readonly pickupRadiusBonus: number;
  readonly maxHpBonus: number;
  readonly healMaxHpRatio: number;
  readonly moveSpeedBonus: number;
  readonly critChanceBonus: number;
  readonly xpGainBonus: number;
  readonly goldGainBonus: number;
  readonly enemySpeedBonus: number;
}

export const SHRINE_BLESSING_ROSTER: readonly ShrineBlessingDefinition[] = deepFreeze([
  {
    id: 'oath_of_might',
    title: 'Oath of Might',
    iconKey: 'icon.passive.echo_prism',
    iconCategory: 'icon',
    accentHex: PALETTE.accentFrost,
    cursed: false,
    chips: ['+15% DAMAGE'],
    drawbackChip: null,
    note: 'Carve deeper with every strike.',
    mightBonus: 0.15,
    cooldownDelta: 0,
    areaBonus: 0,
    pickupRadiusBonus: 0,
    maxHpBonus: 0,
    healMaxHpRatio: 0,
    moveSpeedBonus: 0,
    critChanceBonus: 0,
    xpGainBonus: 0,
    goldGainBonus: 0,
    enemySpeedBonus: 0,
  },
  {
    id: 'chrono_pulse',
    title: 'Chrono Pulse',
    iconKey: 'icon.passive.stasis_coil',
    iconCategory: 'icon',
    accentHex: PALETTE.accentFrost,
    cursed: false,
    chips: ['-10% COOLDOWN'],
    drawbackChip: null,
    note: 'Tighten the cadence of every weapon.',
    mightBonus: 0,
    cooldownDelta: -0.1,
    areaBonus: 0,
    pickupRadiusBonus: 0,
    maxHpBonus: 0,
    healMaxHpRatio: 0,
    moveSpeedBonus: 0,
    critChanceBonus: 0,
    xpGainBonus: 0,
    goldGainBonus: 0,
    enemySpeedBonus: 0,
  },
  {
    id: 'arcane_reach',
    title: 'Arcane Reach',
    iconKey: 'icon.passive.prism_lens',
    iconCategory: 'icon',
    accentHex: PALETTE.accentFrost,
    cursed: false,
    chips: ['+18% AREA', '+25% PICKUP'],
    drawbackChip: null,
    note: 'Wider sweeps and a farther pull.',
    mightBonus: 0,
    cooldownDelta: 0,
    areaBonus: 0.18,
    pickupRadiusBonus: 0.25,
    maxHpBonus: 0,
    healMaxHpRatio: 0,
    moveSpeedBonus: 0,
    critChanceBonus: 0,
    xpGainBonus: 0,
    goldGainBonus: 0,
    enemySpeedBonus: 0,
  },
  {
    id: 'sanctuary_blood',
    title: 'Sanctuary Blood',
    iconKey: 'icon.passive.vital_vessel',
    iconCategory: 'icon',
    accentHex: PALETTE.accentFrost,
    cursed: false,
    chips: ['+25 MAX HP', 'HEAL 40% HP'],
    drawbackChip: null,
    note: 'Fortify flesh and mend grave wounds.',
    mightBonus: 0,
    cooldownDelta: 0,
    areaBonus: 0,
    pickupRadiusBonus: 0,
    maxHpBonus: 25,
    healMaxHpRatio: 0.4,
    moveSpeedBonus: 0,
    critChanceBonus: 0,
    xpGainBonus: 0,
    goldGainBonus: 0,
    enemySpeedBonus: 0,
  },
  {
    id: 'swift_stride',
    title: 'Swift Stride',
    iconKey: 'icon.weapon.storm_strike',
    iconCategory: 'icon',
    accentHex: PALETTE.accentFrost,
    cursed: false,
    chips: ['+12% SPEED', '+10% CRIT'],
    drawbackChip: null,
    note: 'Outpace the pack and strike its seams.',
    mightBonus: 0,
    cooldownDelta: 0,
    areaBonus: 0,
    pickupRadiusBonus: 0,
    maxHpBonus: 0,
    healMaxHpRatio: 0,
    moveSpeedBonus: 0.12,
    critChanceBonus: 0.1,
    xpGainBonus: 0,
    goldGainBonus: 0,
    enemySpeedBonus: 0,
  },
  {
    id: 'gilded_harvest',
    title: 'Gilded Harvest',
    iconKey: 'icon.passive.gilded_die',
    iconCategory: 'icon',
    accentHex: PALETTE.accentAmberBright,
    cursed: false,
    chips: ['+20% XP GAIN', '+40% GOLD'],
    drawbackChip: null,
    note: 'Draw richer spoils from every soul.',
    mightBonus: 0,
    cooldownDelta: 0,
    areaBonus: 0,
    pickupRadiusBonus: 0,
    maxHpBonus: 0,
    healMaxHpRatio: 0,
    moveSpeedBonus: 0,
    critChanceBonus: 0,
    xpGainBonus: 0.2,
    goldGainBonus: 0.4,
    enemySpeedBonus: 0,
  },
  {
    id: 'cursed_bargain',
    title: 'Cursed Bargain',
    iconKey: 'icon.passive.lodestone_ring',
    iconCategory: 'icon',
    accentHex: PALETTE.accentEmber,
    cursed: true,
    chips: ['+28% DAMAGE'],
    drawbackChip: '+12% ENEMY SPD',
    note: 'Sign in ash: power paid in haste.',
    mightBonus: 0.28,
    cooldownDelta: 0,
    areaBonus: 0,
    pickupRadiusBonus: 0,
    maxHpBonus: 0,
    healMaxHpRatio: 0,
    moveSpeedBonus: 0,
    critChanceBonus: 0,
    xpGainBonus: 0,
    goldGainBonus: 0,
    enemySpeedBonus: 0.12,
  },
]);

export function getShrineBlessingById(id: ShrineBlessingId): ShrineBlessingDefinition {
  return SHRINE_BLESSING_ROSTER.find((b) => b.id === id) ?? SHRINE_BLESSING_ROSTER[0]!;
}

/** Deterministically deals 3 distinct permanent blessings from the 7-boon pool, respecting stack caps. */
export function rollShrineBlessingOffers(
  state: Readonly<Pick<SimState, 'player'>>,
  rng: SeededRng,
): ShrineBlessingOffer[] {
  const uncapped = SHRINE_BLESSING_ROSTER.filter(
    (def) => (state.player.shrineBlessings[def.id] ?? 0) < SHRINE_MAX_STACKS_PER_BLESSING,
  );
  const pool = uncapped.length >= 3 ? [...uncapped] : [...SHRINE_BLESSING_ROSTER];
  const offers: ShrineBlessingOffer[] = [];
  while (offers.length < 3 && pool.length > 0) {
    const idx = rng.nextInt(0, pool.length);
    const def = pool.splice(idx, 1)[0]!;
    const currentStacks = state.player.shrineBlessings[def.id] ?? 0;
    offers.push({
      id: def.id,
      title: def.title,
      iconKey: def.iconKey,
      iconCategory: def.iconCategory,
      accentHex: def.accentHex,
      cursed: def.cursed,
      currentStacks,
      chips: def.chips,
      drawbackChip: def.drawbackChip,
      note: def.note,
    });
  }
  return offers;
}
