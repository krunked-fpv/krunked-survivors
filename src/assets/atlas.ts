import {
  DEFAULT_EMPTY_ATLAS_MANIFEST,
  hasSprite,
  type AtlasCategory,
  type AtlasManifest,
  type AtlasManifestEntry,
  type PassiveId,
} from '../contracts/index.ts';

export type SpriteVariant =
  | 'base'
  | 'flash_white'
  | 'flash_crit'
  | 'frozen'
  | 'elite'
  | 'shrine_spent'
  | 'tile_ember'
  | 'tile_moor';

/** Canonical runtime-extracted `20x20` winged-boot icon key for the Armory Swiftness upgrade. */
export const ARMORY_SWIFTNESS_ICON_KEY = 'icon.armory.swiftness';

/** Canonical distinct `20x20` atlas icon key per passive relic. */
export const PASSIVE_ICON_KEYS: Readonly<Record<PassiveId, string>> = Object.freeze({
  vital_vessel: 'icon.passive.vital_vessel',
  chrono_tome: 'icon.passive.chrono_tome',
  stasis_coil: 'icon.passive.stasis_coil',
  gilded_die: 'icon.passive.gilded_die',
  echo_prism: 'icon.passive.echo_prism',
  prism_lens: 'icon.passive.prism_lens',
  ember_heart: 'icon.passive.ember_heart',
  lodestone_ring: 'icon.passive.lodestone_ring',
});

export function getPassiveIconKey(passiveId: PassiveId): string {
  return PASSIVE_ICON_KEYS[passiveId];
}

export const GILDED_DIE_ICON_PALETTE: Readonly<Record<string, string>> = Object.freeze({
  K: '#0e101a',
  d: '#6e3418',
  b: '#a85a24',
  g: '#e0912f',
  G: '#f4a259',
  y: '#ffd18c',
  h: '#fff4d2',
  p: '#24110b',
  r: '#9c1f30',
});

/**
 * Clean-room 20x20 beveled gilded die painted over `icon.passive.gilded_die`'s
 * slot at atlas load (the legacy packed PNG cell at 348,102 holds a winged boot).
 */
export const GILDED_DIE_ICON_GRID: readonly string[] = Object.freeze([
  '....................',
  '.....KKKKKKKKKKKKKK.',
  '....KhhhhhhhhhhhhgGK',
  '...KhhyyyyppyyyyGgbK',
  '..KhhhyyyyyyyyyGggbK',
  '.KKKKKKKKKKKKKKgbgbK',
  '.KGGGGGGGGGGGGKbpgbK',
  '.KGhyyyyyyyyyGKbpgbK',
  '.KGyppyyyyppyGKbgbdK',
  '.KGyppyyyyppyGKbgbdK',
  '.KGyyyyyyyyyyGKbgbdK',
  '.KGyyyypryyyyGKbgbdK',
  '.KGyyyyrpyyyyGKbpgbK',
  '.KGyyyyyyyyyyGKbpgbK',
  '.KGyppyyyyppyGKbgdK.',
  '.KGyppyyyyppyGKbdK..',
  '.KGyyyyyyyyyGGKdK...',
  '.KGGGGGGGGGGGGKK....',
  '.KKKKKKKKKKKKKK.....',
  '....................',
]);

function paintGildedDieIcon(ctx: CanvasRenderingContext2D, dx: number, dy: number): void {
  ctx.clearRect(dx, dy, 20, 20);
  for (let row = 0; row < GILDED_DIE_ICON_GRID.length; row += 1) {
    const line = GILDED_DIE_ICON_GRID[row]!;
    for (let col = 0; col < line.length; col += 1) {
      const ch = line[col]!;
      const hex = GILDED_DIE_ICON_PALETTE[ch];
      if (!hex) continue;
      ctx.fillStyle = hex;
      ctx.fillRect(dx + col, dy + row, 1, 1);
    }
  }
}

export interface LoadedAtlas {
  readonly manifest: AtlasManifest;
  readonly ready: boolean;
  readonly spriteCount: number;
  readonly variants: Readonly<Record<SpriteVariant, HTMLCanvasElement | null>>;
  readonly customIcons: Readonly<Record<string, HTMLCanvasElement>>;
}

export function createEmptyLoadedAtlas(): LoadedAtlas {
  return {
    manifest: DEFAULT_EMPTY_ATLAS_MANIFEST,
    ready: false,
    spriteCount: 0,
    variants: {
      base: null,
      flash_white: null,
      flash_crit: null,
      frozen: null,
      elite: null,
      shrine_spent: null,
      tile_ember: null,
      tile_moor: null,
    },
    customIcons: Object.freeze({}),
  };
}

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Failed to create offscreen 2D canvas for sprite atlas variant.');
  }
  ctx.imageSmoothingEnabled = false;
  return { canvas, ctx };
}

function bakeSolidSilhouette(src: ImageData, r: number, g: number, b: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(src.width, src.height);
  const out = ctx.createImageData(src.width, src.height);
  const s = src.data;
  const d = out.data;
  for (let i = 0; i < s.length; i += 4) {
    const a = (s[i + 3] ?? 0) >= 128 ? 255 : 0;
    if (a === 255) {
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

function bakeFrozenTint(src: ImageData): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(src.width, src.height);
  const out = ctx.createImageData(src.width, src.height);
  const s = src.data;
  const d = out.data;
  for (let i = 0; i < s.length; i += 4) {
    if ((s[i + 3] ?? 0) >= 128) {
      const lum = ((s[i] ?? 0) * 0.299 + (s[i + 1] ?? 0) * 0.587 + (s[i + 2] ?? 0) * 0.114) / 255;
      d[i] = Math.min(255, Math.round(70 + lum * 135));
      d[i + 1] = Math.min(255, Math.round(158 + lum * 90));
      d[i + 2] = Math.min(255, Math.round(212 + lum * 43));
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

function bakeEliteVariant(src: ImageData, entries: readonly AtlasManifestEntry[]): HTMLCanvasElement {
  const { width, height } = src;
  const { canvas, ctx } = makeCanvas(width, height);
  const out = new ImageData(new Uint8ClampedArray(src.data), width, height);
  const s = src.data;
  const d = out.data;

  // Add subtle warm gold 1px pixel rim inside each actor frame plus faint warm specular push
  for (let eIdx = 0; eIdx < entries.length; eIdx += 1) {
    const entry = entries[eIdx]!;
    if (entry.category !== 'elite' && entry.category !== 'boss' && entry.category !== 'standard') {
      continue;
    }
    const { x: fx, y: fy, w: fw, h: fh } = entry.frame;
    for (let ly = 0; ly < fh; ly += 1) {
      const py = fy + ly;
      for (let lx = 0; lx < fw; lx += 1) {
        const px = fx + lx;
        const idx = (py * width + px) * 4;
        if ((s[idx + 3] ?? 0) >= 128) {
          d[idx] = Math.min(255, Math.round((s[idx] ?? 0) * 1.12 + 12));
          d[idx + 1] = Math.min(255, Math.round((s[idx + 1] ?? 0) * 1.03 + 5));
          d[idx + 2] = Math.max(0, Math.round((s[idx + 2] ?? 0) * 0.94));
          d[idx + 3] = 255;
          continue;
        }
        const hasOpaqueNeighbor =
          (lx > 0 && (s[(py * width + px - 1) * 4 + 3] ?? 0) >= 128) ||
          (lx + 1 < fw && (s[(py * width + px + 1) * 4 + 3] ?? 0) >= 128) ||
          (ly > 0 && (s[((py - 1) * width + px) * 4 + 3] ?? 0) >= 128) ||
          (ly + 1 < fh && (s[((py + 1) * width + px) * 4 + 3] ?? 0) >= 128);
        if (hasOpaqueNeighbor) {
          d[idx] = 244;
          d[idx + 1] = 162;
          d[idx + 2] = 89;
          d[idx + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

/** Weathered desaturated stone variant for spent Runic Shrines with extinguished cyan runes. */
function bakeShrineSpentVariant(src: ImageData, entries: readonly AtlasManifestEntry[]): HTMLCanvasElement {
  const { width, height } = src;
  const { canvas, ctx } = makeCanvas(width, height);
  const out = new ImageData(new Uint8ClampedArray(src.data), width, height);
  const s = src.data;
  const d = out.data;

  for (let eIdx = 0; eIdx < entries.length; eIdx += 1) {
    const entry = entries[eIdx]!;
    if (entry.key !== 'prop.rune_obelisk') continue;
    const { x: fx, y: fy, w: fw, h: fh } = entry.frame;
    for (let ly = 0; ly < fh; ly += 1) {
      const py = fy + ly;
      for (let lx = 0; lx < fw; lx += 1) {
        const px = fx + lx;
        const idx = (py * width + px) * 4;
        if ((s[idx + 3] ?? 0) < 128) continue;
        const sr = s[idx] ?? 0;
        const sg = s[idx + 1] ?? 0;
        const sb = s[idx + 2] ?? 0;
        const isGlowingRune = sb > sr + 22 && (sg > 110 || sb > 140);
        if (isGlowingRune) {
          d[idx] = 34;
          d[idx + 1] = 39;
          d[idx + 2] = 52;
        } else {
          const lum = sr * 0.299 + sg * 0.587 + sb * 0.114;
          const muted = Math.round(lum * 0.68);
          d[idx] = Math.max(12, muted - 2);
          d[idx + 1] = Math.max(14, muted);
          d[idx + 2] = Math.min(255, Math.max(18, muted + 6));
        }
        d[idx + 3] = 255;
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

const EMBER_TEAL_TILES = new Set(['tile.cobble_c', 'tile.grate_d', 'tile.ashwood_flag']);
const EMBER_ASH_TILES = new Set(['tile.dusk_stone', 'tile.ash_leaves']);
const MOOR_PLUM_TILES = new Set(['tile.dusk_stone', 'tile.cobble_c', 'tile.grate_d']);
const MOOR_RUST_TILES = new Set(['tile.ash_leaves', 'tile.obsidian_slab']);

function bakeBiomeTileVariant(
  src: ImageData,
  entries: readonly AtlasManifestEntry[],
  mode: 'ember' | 'moor',
): HTMLCanvasElement {
  const { width, height } = src;
  const { canvas, ctx } = makeCanvas(width, height);
  const out = new ImageData(new Uint8ClampedArray(src.data), width, height);
  const s = src.data;
  const d = out.data;

  for (let eIdx = 0; eIdx < entries.length; eIdx += 1) {
    const entry = entries[eIdx]!;
    if (entry.category !== 'tile') {
      continue;
    }
    const { x: fx, y: fy, w: fw, h: fh } = entry.frame;
    for (let ly = 0; ly < fh; ly += 1) {
      const py = fy + ly;
      for (let lx = 0; lx < fw; lx += 1) {
        const px = fx + lx;
        const idx = (py * width + px) * 4;
        if ((s[idx + 3] ?? 0) < 128) continue;
        const sr = s[idx] ?? 0;
        const sg = s[idx + 1] ?? 0;
        const sb = s[idx + 2] ?? 0;
        const lum = Math.max(0, Math.min(1, (sr * 0.299 + sg * 0.587 + sb * 0.114) / 255));
        const norm = Math.max(0, Math.min(1, (lum - 0.08) / 0.34));
        const isWarmFleck = sr > sb + 16 && sr > 68;

        if (mode === 'ember') {
          if (isWarmFleck) {
            d[idx] = 148;
            d[idx + 1] = 66;
            d[idx + 2] = 36;
          } else if (EMBER_TEAL_TILES.has(entry.key)) {
            // Oxidized copper-teal sanctuary stonework (strictly blue >= green, anti-green safe)
            d[idx] = Math.round(18 + norm * 30);
            d[idx + 1] = Math.round(37 + norm * 46);
            d[idx + 2] = Math.round(45 + norm * 52);
          } else if (EMBER_ASH_TILES.has(entry.key)) {
            d[idx] = Math.round(36 + norm * 40);
            d[idx + 1] = Math.round(25 + norm * 28);
            d[idx + 2] = Math.round(26 + norm * 26);
          } else {
            // Warm charcoal basalt stone
            d[idx] = Math.round(25 + norm * 34);
            d[idx + 1] = Math.round(21 + norm * 28);
            d[idx + 2] = Math.round(27 + norm * 32);
          }
        } else {
          // Dusk Iron Moor: dark umber earth, plum-slate stone, rust-leaf gravel
          if (MOOR_RUST_TILES.has(entry.key)) {
            const leafHash = ((lx * 43 + ly * 89 + fx * 13) & 127);
            if (isWarmFleck || leafHash === 7 || leafHash === 53) {
              d[idx] = leafHash % 2 === 0 ? 136 : 108;
              d[idx + 1] = leafHash % 2 === 0 ? 60 : 46;
              d[idx + 2] = 36;
            } else {
              d[idx] = Math.round(34 + norm * 34);
              d[idx + 1] = Math.round(24 + norm * 25);
              d[idx + 2] = Math.round(22 + norm * 23);
            }
          } else if (MOOR_PLUM_TILES.has(entry.key)) {
            d[idx] = Math.round(40 + norm * 40);
            d[idx + 1] = Math.round(31 + norm * 30);
            d[idx + 2] = Math.round(52 + norm * 46);
          } else {
            d[idx] = Math.round(42 + norm * 42);
            d[idx + 1] = Math.round(30 + norm * 30);
            d[idx + 2] = Math.round(24 + norm * 24);
          }
        }
        d[idx + 3] = 255;
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load sprite sheet: ${url}`));
    img.src = url;
  });
}

function buildOrderedSpritesMap(
  rawSprites: Readonly<Record<string, AtlasManifestEntry>>,
): Record<string, AtlasManifestEntry> {
  const ordered: Record<string, AtlasManifestEntry> = {};
  const keys = Object.keys(rawSprites);
  const baseKeys = keys.filter((k) => !k.startsWith('icon.evo.'));
  const variantKeys = keys.filter((k) => k.startsWith('icon.evo.'));

  // Register base weapons and entities strictly before derived/evolved keys; never overwrite
  for (const key of baseKeys) {
    const entry = rawSprites[key];
    if (entry && ordered[key] === undefined) {
      ordered[key] = entry;
    }
  }
  for (const key of variantKeys) {
    const entry = rawSprites[key];
    if (entry && ordered[key] === undefined) {
      ordered[key] = entry;
    }
  }
  return ordered;
}

export async function loadRuntimeAtlas(basePath = './art'): Promise<LoadedAtlas> {
  const response = await fetch(`${basePath}/manifest.json`, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Atlas manifest HTTP ${response.status}`);
  }
  const raw = (await response.json()) as AtlasManifest;
  const img = await loadImage(`${basePath}/atlas_main.png`);
  const sheetMeta = raw.sheets['main'];
  const matchesBounds =
    sheetMeta !== undefined &&
    img.naturalWidth === sheetMeta.width &&
    img.naturalHeight === sheetMeta.height;

  if (!matchesBounds) {
    return createEmptyLoadedAtlas();
  }

  const orderedSprites = buildOrderedSpritesMap(raw.sprites);
  const manifest: AtlasManifest = {
    schemaVersion: 1,
    pixelGrid: 1,
    sheets: {
      main: {
        width: img.naturalWidth,
        height: img.naturalHeight,
        ready: true,
      },
    },
    sprites: orderedSprites,
  };

  const { canvas: baseCanvas, ctx: baseCtx } = makeCanvas(img.naturalWidth, img.naturalHeight);
  baseCtx.drawImage(img, 0, 0);
  const customIcons: Record<string, HTMLCanvasElement> = {};
  const gildedEntry = orderedSprites[PASSIVE_ICON_KEYS.gilded_die];
  if (gildedEntry && gildedEntry.frame.w === 20 && gildedEntry.frame.h === 20) {
    // Preserve the packed 20x20 winged-boot icon for Armory Swiftness before patching Gilded Die.
    const { canvas: bootCanvas, ctx: bootCtx } = makeCanvas(20, 20);
    bootCtx.drawImage(
      baseCanvas,
      gildedEntry.frame.x,
      gildedEntry.frame.y,
      20,
      20,
      0,
      0,
      20,
      20,
    );
    customIcons[ARMORY_SWIFTNESS_ICON_KEY] = bootCanvas;
    paintGildedDieIcon(baseCtx, gildedEntry.frame.x, gildedEntry.frame.y);
  }
  const pixels = baseCtx.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
  const entries = Object.values(orderedSprites);

  return {
    manifest,
    ready: true,
    spriteCount: entries.length,
    variants: {
      base: baseCanvas,
      flash_white: bakeSolidSilhouette(pixels, 244, 246, 251),
      flash_crit: bakeSolidSilhouette(pixels, 255, 209, 140),
      frozen: bakeFrozenTint(pixels),
      elite: bakeEliteVariant(pixels, entries),
      shrine_spent: bakeShrineSpentVariant(pixels, entries),
      tile_ember: bakeBiomeTileVariant(pixels, entries, 'ember'),
      tile_moor: bakeBiomeTileVariant(pixels, entries, 'moor'),
    },
    customIcons: Object.freeze(customIcons),
  };
}

export interface DrawSpriteOptions {
  readonly flipX?: boolean;
  readonly variant?: SpriteVariant;
  readonly quarterTurns?: 0 | 1 | 2 | 3;
  /** Integer backing-store scale multiplier for zero-mixel sub-tick alignment. */
  readonly backingScale?: number;
}

/**
 * Capability-gated 1x pixel draw helper. Never draws without passing `hasSprite()`.
 */
export function drawAtlasSprite(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedAtlas,
  key: string,
  expectedCategory: AtlasCategory,
  x: number,
  y: number,
  options: DrawSpriteOptions = {},
): boolean {
  const customIcon = expectedCategory === 'icon' ? atlas.customIcons[key] : undefined;
  if (customIcon) {
    const w = customIcon.width;
    const h = customIcon.height;
    const q = options.backingScale && options.backingScale > 1 ? Math.round(options.backingScale) : 1;
    const rx = Math.round(x * q) / q;
    const ry = Math.round(y * q) / q;
    const ox = Math.round(w * 0.5);
    const oy = Math.round(h * 0.5);
    const turns = options.quarterTurns ?? 0;

    ctx.imageSmoothingEnabled = false;
    if (!options.flipX && turns === 0) {
      ctx.drawImage(customIcon, 0, 0, w, h, rx - ox, ry - oy, w, h);
      return true;
    }

    ctx.save();
    ctx.translate(rx, ry);
    if (turns !== 0) {
      ctx.rotate((turns * Math.PI) / 2);
    }
    if (options.flipX) {
      ctx.scale(-1, 1);
    }
    ctx.drawImage(customIcon, 0, 0, w, h, -ox, -oy, w, h);
    ctx.restore();
    return true;
  }
  if (!hasSprite(atlas.manifest, key, expectedCategory)) {
    return false;
  }
  const variant: SpriteVariant = options.variant ?? 'base';
  const source = atlas.variants[variant] ?? atlas.variants.base;
  if (!source) {
    return false;
  }
  const entry = atlas.manifest.sprites[key]!;
  const { x: sx, y: sy, w, h } = entry.frame;
  const q = options.backingScale && options.backingScale > 1 ? Math.round(options.backingScale) : 1;
  const rx = Math.round(x * q) / q;
  const ry = Math.round(y * q) / q;
  const ox = Math.round(w * entry.anchorX);
  const oy = Math.round(h * entry.anchorY);
  const turns = options.quarterTurns ?? 0;

  ctx.imageSmoothingEnabled = false;
  if (!options.flipX && turns === 0) {
    ctx.drawImage(source, sx, sy, w, h, rx - ox, ry - oy, w, h);
    return true;
  }

  ctx.save();
  ctx.translate(rx, ry);
  if (turns !== 0) {
    ctx.rotate((turns * Math.PI) / 2);
  }
  if (options.flipX) {
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, sx, sy, w, h, -ox, -oy, w, h);
  ctx.restore();
  return true;
}

/**
 * Draws a native atlas entry cleanly into an overlay `<canvas>` without data URIs
 * or blurry resampling. Supports optional integer crop top (for bottom-anchored busts).
 */
export function blitAtlasEntryToCanvas(
  canvas: HTMLCanvasElement,
  atlas: LoadedAtlas,
  key: string,
  expectedCategory: AtlasCategory,
  cropTopPx = 0,
): boolean {
  const customIcon = expectedCategory === 'icon' ? atlas.customIcons[key] : undefined;
  if (customIcon) {
    const w = customIcon.width;
    const h = customIcon.height;
    const sy = Math.max(0, Math.min(h - 1, cropTopPx));
    const sh = h - sy;
    canvas.width = w;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return false;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, sh);
    ctx.drawImage(customIcon, 0, sy, w, sh, 0, 0, w, sh);
    return true;
  }
  if (!hasSprite(atlas.manifest, key, expectedCategory)) {
    return false;
  }
  const source = atlas.variants.base;
  if (!source) {
    return false;
  }
  const entry = atlas.manifest.sprites[key]!;
  const { x, y, w, h } = entry.frame;
  const sy = y + Math.max(0, Math.min(h - 1, cropTopPx));
  const sh = h - (sy - y);
  canvas.width = w;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return false;
  }
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, w, sh);
  ctx.drawImage(source, x, sy, w, sh, 0, 0, w, sh);
  return true;
}
