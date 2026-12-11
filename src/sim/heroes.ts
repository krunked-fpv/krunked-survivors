import { BASE_HERO_STATS, deepFreeze, type WeaponId } from '../contracts/index.ts';

export type HeroId =
  | 'lantern_knight'
  | 'dusk_gunslinger'
  | 'plague_alchemist'
  | 'hollow_reaper';

export interface HeroDefinition {
  readonly id: HeroId;
  readonly name: string;
  readonly title: string;
  readonly spriteKey: string;
  readonly portraitKey: string;
  readonly starterWeapon: WeaponId;
  readonly accentHex: string;
  readonly maxHp: number;
  readonly speedMul: number;
  readonly mightMul: number;
  readonly luckMul: number;
  readonly cursedStrikes: boolean;
  readonly statTag: string;
  readonly blurb: string;
}

export const HERO_ROSTER: readonly HeroDefinition[] = deepFreeze([
  {
    id: 'lantern_knight',
    name: 'Lantern Knight',
    title: 'Ashwood Vanguard',
    spriteKey: 'hero.lantern_knight',
    portraitKey: 'portrait.lantern_knight',
    starterWeapon: 'arc_whip',
    accentHex: '#f4a259',
    maxHp: BASE_HERO_STATS.vanguardMaxHp,
    speedMul: 1.0,
    mightMul: 1.0,
    luckMul: 1.0,
    cursedStrikes: false,
    statTag: '120 HP  100% SPD',
    blurb: 'Iron oathkeeper who cleaves foes in sweeping horizontal arcs.',
  },
  {
    id: 'dusk_gunslinger',
    name: 'Dusk Gunslinger',
    title: 'Cinder Marksman',
    spriteKey: 'hero.dusk_gunslinger',
    portraitKey: 'portrait.dusk_gunslinger',
    starterWeapon: 'homing_bolt',
    accentHex: '#7ec8e3',
    maxHp: BASE_HERO_STATS.maxHp,
    speedMul: 1.08,
    mightMul: 1.0,
    luckMul: 1.05,
    cursedStrikes: false,
    statTag: '100 HP  108% SPD',
    blurb: 'Fleet tracker whose arcane bolts snap straight to nearby threats.',
  },
  {
    id: 'plague_alchemist',
    name: 'Plague Alchemist',
    title: 'Gilded Apothecary',
    spriteKey: 'hero.plague_alchemist',
    portraitKey: 'portrait.plague_alchemist',
    starterWeapon: 'boomerang_cleaver',
    accentHex: '#ffd18c',
    maxHp: 105,
    speedMul: 1.02,
    mightMul: 1.0,
    luckMul: 1.2,
    cursedStrikes: false,
    statTag: '105 HP  +20% LUCK',
    blurb: 'Shrewd scavenger hurling returning iron cleavers through ranks.',
  },
  {
    id: 'hollow_reaper',
    name: 'Hollow Reaper',
    title: 'Veil Harvester',
    spriteKey: 'hero.hollow_reaper',
    portraitKey: 'portrait.hollow_reaper',
    starterWeapon: 'orbit_blades',
    accentHex: '#9b8afb',
    maxHp: 95,
    speedMul: 1.04,
    mightMul: 1.12,
    luckMul: 1.0,
    cursedStrikes: true,
    statTag: '95 HP   +12% DMG',
    blurb: 'Hex-bound specter guarded by cursed orbiting steel blades.',
  },
]);

export function getHeroById(id: HeroId): HeroDefinition {
  return HERO_ROSTER.find((hero) => hero.id === id) ?? HERO_ROSTER[0]!;
}
