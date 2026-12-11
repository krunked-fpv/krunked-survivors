import {
  DEFAULT_EMPTY_ATLAS_MANIFEST,
  hasSprite,
  type AtlasCategory,
  type AtlasManifest,
  type AtlasManifestEntry,
} from '../contracts/index.ts';

export type SpriteVariant = 'base' | 'flash_white' | 'flash_crit' | 'frozen' | 'elite';

export interface LoadedAtlas {
  readonly manifest: AtlasManifest;
  readonly ready: boolean;
  readonly spriteCount: number;
  readonly variants: Readonly<Record<SpriteVariant, HTMLCanvasElement | null>>;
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
    },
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
    },
  };
}

export interface DrawSpriteOptions {
  readonly flipX?: boolean;
  readonly variant?: SpriteVariant;
  readonly quarterTurns?: 0 | 1 | 2 | 3;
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
  const rx = Math.round(x);
  const ry = Math.round(y);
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
