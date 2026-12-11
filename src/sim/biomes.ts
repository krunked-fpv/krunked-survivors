import { deepFreeze } from '../contracts/index.ts';

export type BiomeId = 'ashwood_courtyard' | 'ember_sanctum' | 'dusk_iron_moor';

export type BiomeTileVariant = 'base' | 'tile_ember' | 'tile_moor';

export interface BiomeEnemyTemplate {
  readonly spriteKey: string;
  readonly name: string;
  readonly hpMul: number;
  readonly spdMul: number;
}

export interface BiomePropAnchor {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly breakable: boolean;
  readonly fire: boolean;
  readonly size: 16 | 32;
  readonly r: number;
}

export interface BiomePropChoice {
  readonly key: string;
  readonly fire: boolean;
  readonly size: 16 | 32;
  readonly r: number;
}

export interface BiomeDefinition {
  readonly id: BiomeId;
  readonly stageNumber: 1 | 2 | 3;
  readonly stageRoman: 'I' | 'II' | 'III';
  readonly stageHpMul: number;
  readonly stageSpdMul: number;
  readonly stageKbResBonus: number;
  readonly name: string;
  readonly shortName: string;
  readonly subtitle: string;
  readonly victoryEyebrow: string;
  readonly treasuryLabel: string;
  readonly tileVariant: BiomeTileVariant;
  readonly bgDeep: string;
  readonly tileFallbackPrimary: string;
  readonly tileFallbackSecondary: string;
  readonly accentHex: string;
  readonly lightColor: string;
  readonly lightSecondaryColor: string;
  readonly curbRgba: string;
  readonly vignetteRgba: string;
  readonly swatches: readonly [string, string, string];
  readonly bossSpriteKey: string;
  readonly bossName: string;
  readonly heavyWardenSpriteKey: string;
  readonly heavyWardenName: string;
  readonly swarmers: readonly BiomeEnemyTemplate[];
  readonly standards: readonly BiomeEnemyTemplate[];
  readonly elites: readonly BiomeEnemyTemplate[];
  readonly openingProps: readonly BiomePropAnchor[];
  readonly breakableProps: readonly BiomePropChoice[];
  readonly decorProps: readonly BiomePropChoice[];
}

export const BIOME_ROSTER: readonly BiomeDefinition[] = deepFreeze([
  {
    id: 'ashwood_courtyard',
    stageNumber: 1,
    stageRoman: 'I',
    stageHpMul: 1.0,
    stageSpdMul: 1.0,
    stageKbResBonus: 0,
    name: 'Moonlit Ashwood Courtyard',
    shortName: 'Ashwood',
    subtitle: 'Obsidian flagstones · Amber braziers',
    victoryEyebrow: 'DAWN OVER ASHWOOD',
    treasuryLabel: 'ASHWOOD TREASURY',
    tileVariant: 'base',
    bgDeep: '#181b28',
    tileFallbackPrimary: '#1c2030',
    tileFallbackSecondary: '#232738',
    accentHex: '#f4a259',
    lightColor: '#f4a259',
    lightSecondaryColor: '#ffd18c',
    curbRgba: 'rgba(11, 13, 22, 0.28)',
    vignetteRgba: 'rgba(10, 12, 22, 0.28)',
    swatches: ['#1c2030', '#2b3044', '#f4a259'],
    bossSpriteKey: 'enemy.ashwood_necrolord',
    bossName: 'Ashwood Necrolord',
    heavyWardenSpriteKey: 'enemy.cathedral_warden',
    heavyWardenName: 'Cathedral Warden',
    swarmers: [
      { spriteKey: 'enemy.bat', name: 'Dusk Bat', hpMul: 1.0, spdMul: 1.04 },
      { spriteKey: 'enemy.spider', name: 'Crypt Spider', hpMul: 1.0, spdMul: 0.94 },
      { spriteKey: 'enemy.rat', name: 'Ash Rat', hpMul: 0.95, spdMul: 0.99 },
    ],
    standards: [
      { spriteKey: 'enemy.ghoul', name: 'Pale Ghoul', hpMul: 1.15, spdMul: 1.0 },
      { spriteKey: 'enemy.skeleton_archer', name: 'Bone Marksman', hpMul: 1.05, spdMul: 1.0 },
      { spriteKey: 'enemy.wraith', name: 'Moon Wraith', hpMul: 0.95, spdMul: 1.1 },
      { spriteKey: 'enemy.halberd_guard', name: 'Crypt Halberdier', hpMul: 1.25, spdMul: 0.92 },
    ],
    elites: [
      { spriteKey: 'enemy.gargoyle', name: 'Stone Gargoyle', hpMul: 1.35, spdMul: 0.88 },
      { spriteKey: 'enemy.iron_brute', name: 'Iron Executioner', hpMul: 1.45, spdMul: 0.85 },
    ],
    openingProps: [
      { key: 'prop.brazier', x: -102, y: -56, breakable: true, fire: true, size: 32, r: 9 },
      { key: 'prop.brazier', x: 102, y: -56, breakable: true, fire: true, size: 32, r: 9 },
      { key: 'prop.brazier', x: -102, y: 62, breakable: true, fire: true, size: 32, r: 9 },
      { key: 'prop.brazier', x: 102, y: 62, breakable: true, fire: true, size: 32, r: 9 },
      { key: 'prop.crates', x: -168, y: 12, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.crates', x: 168, y: -8, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.candelabra', x: -48, y: -104, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: 52, y: 104, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.gravestone', x: 0, y: -132, breakable: false, fire: false, size: 32, r: 10 },
      { key: 'prop.gravestone', x: -206, y: -86, breakable: false, fire: false, size: 32, r: 9 },
      { key: 'prop.gravestone', x: 208, y: 84, breakable: false, fire: false, size: 32, r: 9 },
      { key: 'prop.lamppost', x: 186, y: -96, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.lamppost', x: -188, y: 94, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.well', x: -264, y: -12, breakable: false, fire: false, size: 32, r: 12 },
      { key: 'prop.gargoyle_statue', x: 262, y: 16, breakable: false, fire: false, size: 32, r: 10 },
      { key: 'prop.sarcophagus', x: 0, y: 154, breakable: false, fire: false, size: 32, r: 13 },
    ],
    breakableProps: [
      { key: 'prop.brazier', fire: true, size: 32, r: 9 },
      { key: 'prop.crates', fire: false, size: 16, r: 8 },
      { key: 'prop.candelabra', fire: true, size: 32, r: 7 },
    ],
    decorProps: [
      { key: 'prop.gravestone', fire: false, size: 32, r: 9 },
      { key: 'prop.gargoyle_statue', fire: false, size: 32, r: 10 },
      { key: 'prop.lamppost', fire: true, size: 32, r: 6 },
      { key: 'prop.gargoyle_statue', fire: false, size: 32, r: 10 },
    ],
  },
  {
    id: 'ember_sanctum',
    stageNumber: 2,
    stageRoman: 'II',
    stageHpMul: 1.15,
    stageSpdMul: 1.04,
    stageKbResBonus: 0.05,
    name: 'Ember Sanctum',
    shortName: 'Sanctum',
    subtitle: 'Charcoal stone · Oxidized copper-teal',
    victoryEyebrow: 'SANCTUM RECLAIMED',
    treasuryLabel: 'SANCTUM RELIQUARY',
    tileVariant: 'tile_ember',
    bgDeep: '#1a171d',
    tileFallbackPrimary: '#242028',
    tileFallbackSecondary: '#203b42',
    accentHex: '#4ea8b8',
    lightColor: '#e87a3d',
    lightSecondaryColor: '#56b4c4',
    curbRgba: 'rgba(86, 180, 196, 0.22)',
    vignetteRgba: 'rgba(18, 12, 16, 0.34)',
    swatches: ['#252028', '#254a52', '#e87a3d'],
    bossSpriteKey: 'enemy.cathedral_warden',
    bossName: 'Cathedral Warden',
    heavyWardenSpriteKey: 'enemy.ashwood_necrolord',
    heavyWardenName: 'Ashwood Necrolord',
    swarmers: [
      { spriteKey: 'enemy.bat', name: 'Cinder Bat', hpMul: 1.08, spdMul: 1.05 },
      { spriteKey: 'enemy.spider', name: 'Vault Weaver', hpMul: 1.05, spdMul: 0.98 },
    ],
    standards: [
      { spriteKey: 'enemy.halberd_guard', name: 'Sanctum Halberdier', hpMul: 1.32, spdMul: 0.92 },
      { spriteKey: 'enemy.skeleton_archer', name: 'Reliquary Archer', hpMul: 1.1, spdMul: 1.02 },
      { spriteKey: 'enemy.wraith', name: 'Teal Choir Wraith', hpMul: 1.0, spdMul: 1.14 },
      { spriteKey: 'enemy.ghoul', name: 'Charred Penitent', hpMul: 1.18, spdMul: 1.0 },
    ],
    elites: [
      { spriteKey: 'enemy.gargoyle', name: 'Gargoyle Sentinel', hpMul: 1.45, spdMul: 0.9 },
      { spriteKey: 'enemy.iron_brute', name: 'Copper Juggernaut', hpMul: 1.55, spdMul: 0.86 },
    ],
    openingProps: [
      { key: 'prop.candelabra', x: -88, y: -58, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: 88, y: -58, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: -88, y: 62, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: 88, y: 62, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: -192, y: -58, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: 192, y: -58, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: -192, y: 62, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.candelabra', x: 192, y: 62, breakable: true, fire: true, size: 32, r: 7 },
      { key: 'prop.gargoyle_statue', x: -140, y: -96, breakable: false, fire: false, size: 32, r: 10 },
      { key: 'prop.gargoyle_statue', x: 140, y: -96, breakable: false, fire: false, size: 32, r: 10 },
      { key: 'prop.gargoyle_statue', x: -140, y: 100, breakable: false, fire: false, size: 32, r: 10 },
      { key: 'prop.gargoyle_statue', x: 140, y: 100, breakable: false, fire: false, size: 32, r: 10 },
      { key: 'prop.sarcophagus', x: -248, y: 0, breakable: false, fire: false, size: 32, r: 13 },
      { key: 'prop.sarcophagus', x: 248, y: 0, breakable: false, fire: false, size: 32, r: 13 },
      { key: 'prop.sarcophagus', x: 0, y: -124, breakable: false, fire: false, size: 32, r: 13 },
      { key: 'prop.sarcophagus', x: 0, y: 132, breakable: false, fire: false, size: 32, r: 13 },
      { key: 'prop.brazier', x: -48, y: -120, breakable: true, fire: true, size: 32, r: 9 },
      { key: 'prop.brazier', x: 48, y: -120, breakable: true, fire: true, size: 32, r: 9 },
    ],
    breakableProps: [
      { key: 'prop.candelabra', fire: true, size: 32, r: 7 },
      { key: 'prop.brazier', fire: true, size: 32, r: 9 },
    ],
    decorProps: [
      { key: 'prop.sarcophagus', fire: false, size: 32, r: 13 },
      { key: 'prop.gargoyle_statue', fire: false, size: 32, r: 10 },
      { key: 'prop.gargoyle_statue', fire: false, size: 32, r: 10 },
    ],
  },
  {
    id: 'dusk_iron_moor',
    stageNumber: 3,
    stageRoman: 'III',
    stageHpMul: 1.25,
    stageSpdMul: 1.08,
    stageKbResBonus: 0.1,
    name: 'Dusk Iron Moor',
    shortName: 'Iron Moor',
    subtitle: 'Umber earth · Plum-slate stone',
    victoryEyebrow: 'CRIMSON MOON SHATTERED',
    treasuryLabel: 'MOORLAND COFFERS',
    tileVariant: 'tile_moor',
    bgDeep: '#1d161b',
    tileFallbackPrimary: '#2f2420',
    tileFallbackSecondary: '#34293f',
    accentHex: '#e05a4f',
    lightColor: '#f4a259',
    lightSecondaryColor: '#e05a4f',
    curbRgba: 'rgba(164, 74, 50, 0.24)',
    vignetteRgba: 'rgba(24, 11, 18, 0.34)',
    swatches: ['#362822', '#392d46', '#b85439'],
    bossSpriteKey: 'enemy.crimson_moon_matriarch',
    bossName: 'Crimson Moon Matriarch',
    heavyWardenSpriteKey: 'enemy.cathedral_warden',
    heavyWardenName: 'Cathedral Warden',
    swarmers: [
      { spriteKey: 'enemy.rat', name: 'Moor Rat', hpMul: 1.05, spdMul: 1.04 },
      { spriteKey: 'enemy.spider', name: 'Briar Spider', hpMul: 1.08, spdMul: 1.0 },
      { spriteKey: 'enemy.bat', name: 'Blood Bat', hpMul: 1.04, spdMul: 1.08 },
    ],
    standards: [
      { spriteKey: 'enemy.bone_hound', name: 'Ashen Hound', hpMul: 1.14, spdMul: 1.16 },
      { spriteKey: 'enemy.ghoul', name: 'Moor Ghoul', hpMul: 1.22, spdMul: 1.04 },
      { spriteKey: 'enemy.wraith', name: 'Crimson Wraith', hpMul: 1.06, spdMul: 1.15 },
      { spriteKey: 'enemy.halberd_guard', name: 'Iron Watchman', hpMul: 1.34, spdMul: 0.94 },
    ],
    elites: [
      { spriteKey: 'enemy.iron_brute', name: 'Iron Executioner', hpMul: 1.55, spdMul: 0.9 },
      { spriteKey: 'enemy.gargoyle', name: 'Moor Gargoyle', hpMul: 1.48, spdMul: 0.92 },
    ],
    openingProps: [
      { key: 'prop.lamppost', x: -112, y: -54, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.lamppost', x: 112, y: -54, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.lamppost', x: -112, y: 66, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.lamppost', x: 112, y: 66, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.lamppost', x: -232, y: -54, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.lamppost', x: 232, y: 66, breakable: false, fire: true, size: 32, r: 6 },
      { key: 'prop.crates', x: -78, y: -44, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.crates', x: 144, y: -42, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.crates', x: -148, y: 54, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.crates', x: 82, y: 74, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.crates', x: -204, y: 12, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.crates', x: 204, y: -14, breakable: true, fire: false, size: 16, r: 8 },
      { key: 'prop.well', x: -166, y: -98, breakable: false, fire: false, size: 32, r: 12 },
      { key: 'prop.well', x: 174, y: 108, breakable: false, fire: false, size: 32, r: 12 },
      { key: 'prop.well', x: 0, y: -128, breakable: false, fire: false, size: 32, r: 12 },
      { key: 'prop.gravestone', x: 46, y: -118, breakable: false, fire: false, size: 32, r: 9 },
      { key: 'prop.gravestone', x: -64, y: 124, breakable: false, fire: false, size: 32, r: 9 },
      { key: 'prop.brazier', x: 24, y: 126, breakable: true, fire: true, size: 32, r: 9 },
    ],
    breakableProps: [
      { key: 'prop.crates', fire: false, size: 16, r: 8 },
      { key: 'prop.crates', fire: false, size: 16, r: 8 },
      { key: 'prop.brazier', fire: true, size: 32, r: 9 },
    ],
    decorProps: [
      { key: 'prop.lamppost', fire: true, size: 32, r: 6 },
      { key: 'prop.well', fire: false, size: 32, r: 12 },
      { key: 'prop.gravestone', fire: false, size: 32, r: 9 },
    ],
  },
]);

export function getBiomeById(id: BiomeId): BiomeDefinition {
  return BIOME_ROSTER.find((b) => b.id === id) ?? BIOME_ROSTER[0]!;
}

export function getBiomeByStageNumber(stage: 1 | 2 | 3): BiomeDefinition {
  return BIOME_ROSTER[stage - 1] ?? BIOME_ROSTER[0]!;
}

/** Deterministic tile choice per biome (`hashVal` expected non-negative integer). */
export function pickBiomeTileKey(biomeId: BiomeId, tx: number, ty: number, hashVal: number): string {
  const h = Math.abs(hashVal) % 1000;
  if (biomeId === 'ember_sanctum') {
    const onNave = Math.abs(ty) <= 2 || Math.abs(tx) <= 1;
    const isTrim = Math.abs(ty) === 2 || Math.abs(tx) === 1;
    const checker = ((tx + ty) & 1) === 0;
    if (tx === 0 && ty === 0) return 'tile.grate_d';
    if (isTrim) return checker ? 'tile.cobble_c' : 'tile.ashwood_flag';
    if (onNave) {
      if (Math.abs(tx) % 6 === 0 && ty === 0) return 'tile.grate_d';
      return checker ? 'tile.cobble_c' : h < 650 ? 'tile.ashwood_flag' : 'tile.grate_d';
    }
    if (h < 420) return 'tile.obsidian_slab';
    if (h < 720) return 'tile.flagstone_a';
    if (h < 880) return 'tile.flagstone_b';
    if (h < 955) return 'tile.ash_leaves';
    return 'tile.dusk_stone';
  }

  if (biomeId === 'dusk_iron_moor') {
    const laneCenter = Math.round(Math.sin(tx * 0.22) * 1.4);
    const onRoad = Math.abs(ty - laneCenter) <= 1 || Math.abs(tx) <= 1;
    if (onRoad) {
      if (h < 520) return 'tile.dusk_stone';
      if (h < 840) return 'tile.cobble_c';
      if (h < 950) return 'tile.ash_leaves';
      return 'tile.grate_d';
    }
    if (h < 390) return 'tile.flagstone_a';
    if (h < 680) return 'tile.flagstone_b';
    if (h < 870) return 'tile.ash_leaves';
    if (h < 955) return 'tile.ashwood_flag';
    return 'tile.obsidian_slab';
  }

  // Default Stage 1: Moonlit Ashwood Courtyard
  const onCross = Math.abs(tx) <= 1 || Math.abs(ty) <= 1;
  if (onCross) {
    if (tx === 0 && ty === 0) return 'tile.grate_d';
    if (h < 580) return 'tile.flagstone_a';
    if (h < 840) return 'tile.ashwood_flag';
    if (h < 960) return 'tile.flagstone_b';
    return 'tile.dusk_stone';
  }
  if (h < 460) return 'tile.flagstone_a';
  if (h < 700) return 'tile.ashwood_flag';
  if (h < 835) return 'tile.flagstone_b';
  if (h < 915) return 'tile.cobble_c';
  if (h < 962) return 'tile.dusk_stone';
  if (h < 988) return 'tile.ash_leaves';
  if (h < 996) return 'tile.obsidian_slab';
  return 'tile.grate_d';
}
