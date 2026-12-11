/**
 * Frozen Wave 0 Core Contracts for Krunked Survivors.
 *
 * All downstream simulation, rendering, atlas loading, UI theming, and input
 * subsystems MUST consume these locked definitions instead of re-declaring
 * local constants or ad-hoc schemas.
 */

import { deepFreeze } from './balanceOracle.ts';

export * from './balanceOracle.ts';

export const CONTRACT_VERSION = '0.1.0-wave0' as const;

// ---------------------------------------------------------------------------
// 1. Unified 1x Pixel Grid & Display Timing Contract
// ---------------------------------------------------------------------------

export const FPS_CAPS = deepFreeze({
  FPS_30: 30,
  FPS_60: 60,
  FPS_90: 90,
  FPS_120: 120,
  UNCAPPED: 0,
} as const);

export type FpsCap = (typeof FPS_CAPS)[keyof typeof FPS_CAPS];

export const FPS_CAP_LIST: readonly FpsCap[] = deepFreeze([
  FPS_CAPS.FPS_30,
  FPS_CAPS.FPS_60,
  FPS_CAPS.FPS_90,
  FPS_CAPS.FPS_120,
  FPS_CAPS.UNCAPPED,
]);

export const DISPLAY_CONTRACT = deepFreeze({
  logicalWidth: 480,
  logicalHeight: 270,
  aspectRatio: 480 / 270,
  pixelGrid: 1,
  imageSmoothingEnabled: false as const,
  minIntegerScale: 1,
  maxIntegerScale: 4,
  fixedTickHz: 60,
  fixedTickDtSec: 1 / 60,
  maxFrameDeltaSec: 0.1,
  refToLogicalScale: 0.375,
  defaultFpsCap: FPS_CAPS.FPS_60,
});

export interface InterpolatedTransform {
  prevX: number;
  prevY: number;
  x: number;
  y: number;
}

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

/** Captures pre-tick world position for fixed-step render interpolation. */
export function snapshotPrevTransform(target: InterpolatedTransform): void {
  target.prevX = target.x;
  target.prevY = target.y;
}

/**
 * Interpolates between pre-tick and current logical positions.
 * `alpha` is clamped to `[0, 1]`. Enable `snapToPixel` when drawing onto the
 * unified `1x` integer pixel canvas to prevent shimmer/subpixel crawl.
 */
export function lerpTransform(
  transform: Readonly<InterpolatedTransform>,
  alpha: number,
  snapToPixel = true,
): Point2D {
  const t = alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
  const rx = transform.prevX + (transform.x - transform.prevX) * t;
  const ry = transform.prevY + (transform.y - transform.prevY) * t;
  return snapToPixel ? { x: Math.round(rx), y: Math.round(ry) } : { x: rx, y: ry };
}

/**
 * Computes the clamped integer backing-store multiplier (`1..4`) for crisp pixel
 * upscaling across mobile Safari, Tesla Chromium, and desktop displays.
 */
export function computeIntegerBackingScale(
  viewportCssWidth: number,
  viewportCssHeight: number,
  devicePixelRatio = 1,
): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const safeW = Math.max(1, viewportCssWidth * dpr);
  const safeH = Math.max(1, viewportCssHeight * dpr);
  const fitX = Math.floor(safeW / DISPLAY_CONTRACT.logicalWidth);
  const fitY = Math.floor(safeH / DISPLAY_CONTRACT.logicalHeight);
  const fit = Math.min(fitX, fitY);
  return Math.max(
    DISPLAY_CONTRACT.minIntegerScale,
    Math.min(DISPLAY_CONTRACT.maxIntegerScale, fit),
  );
}

/** Returns minimum frame duration in milliseconds for the chosen FPS cap (0 when uncapped). */
export function fpsCapToFrameMs(cap: FpsCap): number {
  return cap === FPS_CAPS.UNCAPPED ? 0 : 1000 / cap;
}

// ---------------------------------------------------------------------------
// 2. Sprite Dimension Grid & Atlas Capability-Gate Schema
// ---------------------------------------------------------------------------

export type AtlasCategory =
  | 'hero'
  | 'hero_portrait'
  | 'swarmer'
  | 'standard'
  | 'elite'
  | 'boss'
  | 'icon'
  | 'pickup'
  | 'chest'
  | 'tile'
  | 'prop';

export interface SpriteSizeSpec {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly allowedVariants?: readonly Readonly<{ width: number; height: number }>[];
}

export const SPRITE_DIMENSIONS: Readonly<Record<AtlasCategory, SpriteSizeSpec>> = deepFreeze({
  hero: { width: 24, height: 24, minWidth: 24, maxWidth: 24, minHeight: 24, maxHeight: 24 },
  hero_portrait: { width: 64, height: 64, minWidth: 64, maxWidth: 64, minHeight: 64, maxHeight: 64 },
  swarmer: { width: 16, height: 16, minWidth: 16, maxWidth: 16, minHeight: 16, maxHeight: 16 },
  standard: { width: 24, height: 24, minWidth: 24, maxWidth: 24, minHeight: 24, maxHeight: 24 },
  elite: { width: 32, height: 32, minWidth: 32, maxWidth: 32, minHeight: 32, maxHeight: 32 },
  boss: { width: 48, height: 48, minWidth: 48, maxWidth: 48, minHeight: 48, maxHeight: 48 },
  icon: { width: 20, height: 20, minWidth: 20, maxWidth: 20, minHeight: 20, maxHeight: 20 },
  pickup: { width: 16, height: 16, minWidth: 16, maxWidth: 24, minHeight: 16, maxHeight: 24 },
  chest: { width: 24, height: 24, minWidth: 16, maxWidth: 24, minHeight: 16, maxHeight: 24 },
  tile: { width: 16, height: 16, minWidth: 16, maxWidth: 16, minHeight: 16, maxHeight: 16 },
  prop: {
    width: 32,
    height: 32,
    minWidth: 16,
    maxWidth: 32,
    minHeight: 16,
    maxHeight: 32,
    allowedVariants: [
      { width: 16, height: 16 },
      { width: 32, height: 32 },
    ],
  },
});

export interface AtlasFrameRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface AtlasManifestEntry {
  readonly key: string;
  readonly sheet: string;
  readonly category: AtlasCategory;
  readonly frame: AtlasFrameRect;
  readonly frames: number;
  readonly anchorX: number;
  readonly anchorY: number;
}

export interface AtlasManifest {
  readonly schemaVersion: 1;
  readonly pixelGrid: 1;
  readonly sheets: Readonly<Record<string, Readonly<{ width: number; height: number; ready: boolean }>>>;
  readonly sprites: Readonly<Record<string, AtlasManifestEntry>>;
}

export const DEFAULT_EMPTY_ATLAS_MANIFEST: AtlasManifest = deepFreeze({
  schemaVersion: 1,
  pixelGrid: 1,
  sheets: {},
  sprites: {},
});

/** Validates that a frame's native pixel dimensions conform to its atlas category spec. */
export function isValidSpriteSize(category: AtlasCategory, width: number, height: number): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return false;
  }
  const spec = SPRITE_DIMENSIONS[category];
  if (spec.allowedVariants) {
    return spec.allowedVariants.some((v) => v.width === width && v.height === height);
  }
  return (
    width >= spec.minWidth &&
    width <= spec.maxWidth &&
    height >= spec.minHeight &&
    height <= spec.maxHeight
  );
}

/**
 * Capability gate checked before issuing a textured draw call.
 * Returns `true` only when the sprite exists, its backing sheet is marked ready,
 * its rect lies strictly inside sheet bounds, and its pixel dimensions obey
 * `SPRITE_DIMENSIONS` (and optional `expectedCategory`).
 */
export function hasSprite(
  manifest: AtlasManifest | null | undefined,
  key: string,
  expectedCategory?: AtlasCategory,
): boolean {
  if (!manifest || !key) {
    return false;
  }
  const entry = manifest.sprites[key];
  if (!entry) {
    return false;
  }
  if (expectedCategory !== undefined && entry.category !== expectedCategory) {
    return false;
  }
  const sheet = manifest.sheets[entry.sheet];
  if (!sheet || !sheet.ready || sheet.width <= 0 || sheet.height <= 0) {
    return false;
  }
  const { x, y, w, h } = entry.frame;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || entry.frames < 1) {
    return false;
  }
  if (!isValidSpriteSize(entry.category, w, h)) {
    return false;
  }
  return x + w * entry.frames <= sheet.width && y + h <= sheet.height;
}

// ---------------------------------------------------------------------------
// 3. Anti-Green Default Palette Tokens (Obsidian-Indigo Slate & Warm Amber)
// ---------------------------------------------------------------------------

export const PALETTE = deepFreeze({
  bgDeep: '#181b28',
  bgSurface: '#232738',
  bgElevated: '#2e344b',
  tilePrimary: '#1c2030',
  tileSecondary: '#232738',
  gridLine: '#2b3044',
  borderSubtle: '#3c435e',
  hudInkSolid: '#0e101a',
  hudInkBackdrop: 'rgba(14, 16, 26, 0.84)',
  hudBorder: '#454d6b',
  textPrimary: '#eef0f7',
  textMuted: '#9aa3be',
  accentAmber: '#f4a259',
  accentAmberBright: '#ffd18c',
  accentAmberDeep: '#c86d2d',
  accentEmber: '#e05a4f',
  accentFrost: '#7ec8e3',
  accentArcane: '#9b8afb',
  xpShard: '#69b7d6',
  xpDiamond: '#4f83f1',
  xpPrism: '#f4a259',
  xpVault: '#e05a4f',
  hpFill: '#d94f4f',
  hpTrack: '#2c1b24',
  hitFlashLight: '#f4f6fb',
  hitFlashCrit: '#f4a259',
});

export type PaletteToken = keyof typeof PALETTE;

/** Returns true if a `#rrggbb` color falls in the disallowed neon/grass-green band. */
export function isDisallowedGrassGreenHex(color: string): boolean {
  const match = /^#([0-9a-fA-F]{6})$/.exec(color.trim());
  if (!match || !match[1]) {
    return false;
  }
  const intVal = Number.parseInt(match[1], 16);
  const r = (intVal >> 16) & 0xff;
  const g = (intVal >> 8) & 0xff;
  const b = intVal & 0xff;
  // Flag bright or clearly green-dominant hues (neon lime or saturated grass green)
  return g >= 110 && g > r + 24 && g > b + 24;
}

// ---------------------------------------------------------------------------
// 4. Multi-Device Input & Post-F9 / Pause Restoration Contract
// ---------------------------------------------------------------------------

export type InputSource = 'none' | 'keyboard' | 'touch' | 'gamepad' | 'mouse';

export const INPUT_CONTRACT = deepFreeze({
  keyboard: {
    up: ['KeyW', 'ArrowUp'],
    down: ['KeyS', 'ArrowDown'],
    left: ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    pause: ['Escape', 'KeyP'],
    confirm: ['Enter', 'Space'],
    capture: ['F9'],
  },
  touch: {
    mode: 'dynamic_floating_thumbstick' as const,
    touchAction: 'none' as const,
    viewportFit: 'cover' as const,
    useSafeAreaInsets: true,
    supportedOrientations: ['portrait', 'landscape'] as const,
    outerRadiusCssPx: 52,
    knobRadiusCssPx: 22,
    deadzoneRatio: 0.14,
    recenterOnRelease: true,
    preventDefaultOnTouch: true,
  },
  gamepad: {
    deadzone: 0.22,
    driftGuardEnabled: true,
    driftCalibrationFrames: 6,
    maxRestingAxisOffset: 0.18,
    driftRecenterEpsilon: 0.03,
    leftStickXAxis: 0,
    leftStickYAxis: 1,
  },
  mouse: {
    followWhilePressed: true,
    minDragRadiusLogicalPx: 6,
    yieldToKeyboardOrGamepad: true,
  },
  recovery: {
    restoreOnFrame1AfterPause: true,
    restoreOnFrame1AfterF9: true,
    resyncHeldKeysOnResume: true,
    clearLatchedEdgesOnResume: true,
    rebaselineGamepadOnResume: true,
  },
});

export interface GamepadDriftBaseline {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly calibrated: boolean;
}

export interface TouchThumbstickState {
  readonly active: boolean;
  readonly pointerId: number | null;
  readonly originX: number;
  readonly originY: number;
  readonly currentX: number;
  readonly currentY: number;
}

export interface InputSnapshot {
  readonly moveX: number;
  readonly moveY: number;
  readonly facingX: number;
  readonly facingY: number;
  readonly source: InputSource;
  readonly pausePressed: boolean;
  readonly confirmPressed: boolean;
  readonly heldKeys: readonly string[];
  readonly thumbstick: TouchThumbstickState;
  readonly gamepadBaseline: GamepadDriftBaseline;
}

export const INITIAL_TOUCH_THUMBSTICK: TouchThumbstickState = deepFreeze({
  active: false,
  pointerId: null,
  originX: 0,
  originY: 0,
  currentX: 0,
  currentY: 0,
});

export const INITIAL_GAMEPAD_BASELINE: GamepadDriftBaseline = deepFreeze({
  offsetX: 0,
  offsetY: 0,
  calibrated: false,
});

/**
 * Calibrates a resting gamepad thumbstick offset, clamping within
 * `maxRestingAxisOffset` so holding a stick intentionally during boot cannot
 * permanently neutralize movement.
 */
export function captureGamepadDriftBaseline(rawX: number, rawY: number): GamepadDriftBaseline {
  const limit = INPUT_CONTRACT.gamepad.maxRestingAxisOffset;
  const clampedX = Math.abs(rawX) <= limit ? rawX : 0;
  const clampedY = Math.abs(rawY) <= limit ? rawY : 0;
  return {
    offsetX: clampedX,
    offsetY: clampedY,
    calibrated: true,
  };
}

/**
 * Applies optional resting-axis drift compensation followed by scaled radial
 * deadzone remapping to unit magnitude `[0, 1]`.
 */
export function applyRadialDeadzone(
  rawX: number,
  rawY: number,
  deadzone: number = INPUT_CONTRACT.gamepad.deadzone,
  baseline?: GamepadDriftBaseline,
): Point2D {
  const cx = baseline?.calibrated ? rawX - baseline.offsetX : rawX;
  const cy = baseline?.calibrated ? rawY - baseline.offsetY : rawY;
  const mag = Math.hypot(cx, cy);
  if (mag <= deadzone || !Number.isFinite(mag)) {
    return { x: 0, y: 0 };
  }
  const normalized = Math.min(1, (mag - deadzone) / (1 - deadzone));
  return {
    x: (cx / mag) * normalized,
    y: (cy / mag) * normalized,
  };
}

/** Computes a normalized directional vector from actively held DOM `KeyboardEvent.code` values. */
export function sampleKeyboardMoveVector(heldKeys: ReadonlySet<string>): Point2D {
  const left = INPUT_CONTRACT.keyboard.left.some((code) => heldKeys.has(code)) ? 1 : 0;
  const right = INPUT_CONTRACT.keyboard.right.some((code) => heldKeys.has(code)) ? 1 : 0;
  const up = INPUT_CONTRACT.keyboard.up.some((code) => heldKeys.has(code)) ? 1 : 0;
  const down = INPUT_CONTRACT.keyboard.down.some((code) => heldKeys.has(code)) ? 1 : 0;
  const dx = right - left;
  const dy = down - up;
  if (dx === 0 && dy === 0) {
    return { x: 0, y: 0 };
  }
  const inv = 1 / Math.hypot(dx, dy);
  return { x: dx * inv, y: dy * inv };
}

/**
 * Rebuilds input state on frame 1 after exiting pause or releasing `F9` capture:
 * - Clears edge-triggered `pausePressed` / `confirmPressed` latches and stale touch drags.
 * - Immediately restores directional movement from keys still physically held.
 * - Preserves facing orientation and requests/applies gamepad drift baseline safety.
 */
export function createRestoredInputState(
  currentlyHeldKeys: ReadonlySet<string>,
  lastFacing: Point2D,
  gamepadBaseline: GamepadDriftBaseline = INITIAL_GAMEPAD_BASELINE,
): InputSnapshot {
  const filteredKeys = Array.from(currentlyHeldKeys).filter(
    (code) =>
      !(INPUT_CONTRACT.keyboard.capture as readonly string[]).includes(code) &&
      !(INPUT_CONTRACT.keyboard.pause as readonly string[]).includes(code),
  );
  const move = sampleKeyboardMoveVector(new Set(filteredKeys));
  const hasMove = move.x !== 0 || move.y !== 0;
  return {
    moveX: move.x,
    moveY: move.y,
    facingX: hasMove ? move.x : lastFacing.x || 1,
    facingY: hasMove ? move.y : lastFacing.y,
    source: hasMove ? 'keyboard' : 'none',
    pausePressed: false,
    confirmPressed: false,
    heldKeys: filteredKeys,
    thumbstick: INITIAL_TOUCH_THUMBSTICK,
    gamepadBaseline,
  };
}
