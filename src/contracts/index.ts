/**
 * Frozen Wave 0 Core Contracts for Krunked Survivors.
 *
 * All downstream simulation (`src/sim/`), rendering, atlas loading, UI theming,
 * audio, and input subsystems MUST consume these locked definitions instead of
 * re-declaring local constants or ad-hoc schemas.
 *
 * `src/sim/` and `src/contracts/` are pure deterministic modules governed by
 * `SIM_BOUNDARY_CONTRACT`: they may import only from `src/sim/` and
 * `src/contracts/` and MUST NOT depend on rendering, UI/DOM, audio, wall-clock
 * time, ambient timers, network APIs, or uncontrolled randomness.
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

// ---------------------------------------------------------------------------
// 5. Deterministic Simulation Layer Boundary Contract (src/sim/)
// ---------------------------------------------------------------------------

export type SimForbiddenCategory =
  | 'rendering'
  | 'ui'
  | 'audio'
  | 'wall_clock'
  | 'randomness'
  | 'storage_network'
  | 'environment';

export interface SimForbiddenApiRule {
  readonly id: string;
  readonly category: SimForbiddenCategory;
  readonly symbol: string;
  readonly pattern: string;
}

/**
 * Injected deterministic PRNG contract required for all randomness inside `src/sim/`.
 * Ambient entropy (`Math.random`, `crypto`) is forbidden by `SIM_BOUNDARY_CONTRACT`.
 */
export interface SeededRng {
  readonly seed: number;
  /** Returns a deterministic float in `[0, 1)`. */
  nextFloat(): number;
  /** Returns a deterministic integer in `[minInclusive, maxExclusive)`. */
  nextInt(minInclusive: number, maxExclusive: number): number;
  /** Serializes current internal generator state for replay/checkpoint verification. */
  getState(): number;
}

/** Canonical pure fixed-step signature for downstream `src/sim/` entrypoints. */
export type SimStepFn<TState> = (
  state: TState,
  input: Readonly<InputSnapshot>,
  dtSec: number,
  rng: SeededRng,
) => TState;

export interface SimBoundaryViolation {
  readonly file: string;
  readonly kind: 'forbidden_import' | 'forbidden_api';
  readonly category: string;
  readonly symbol: string;
  readonly line: number;
}

export const SIM_BOUNDARY_CONTRACT = deepFreeze({
  simRootDir: 'src/sim' as const,
  contractsRootDir: 'src/contracts' as const,
  allowedImportRoots: ['src/sim', 'src/contracts'] as const,
  allowExternalBareImports: false as const,
  forbiddenImportRoots: [
    'src/render',
    'src/renderer',
    'src/ui',
    'src/hud',
    'src/audio',
    'src/sfx',
    'src/input',
    'src/assets',
    'src/atlas',
    'src/platform',
    'src/main',
  ] as const,
  forbiddenImportSpecifiers: [
    'vite',
    'node:fs',
    'node:path',
    'node:child_process',
    'node:crypto',
    'node:http',
    'node:https',
    'node:net',
    'node:os',
    'node:perf_hooks',
    'node:process',
    'node:timers',
    'fs',
    'path',
    'child_process',
    'crypto',
    'http',
    'https',
    'net',
    'os',
    'perf_hooks',
    'process',
    'timers',
  ] as const,
  forbiddenGlobalsAndApis: [
    // Rendering
    { id: 'html_canvas', category: 'rendering', symbol: 'HTMLCanvasElement', pattern: '\\bHTMLCanvasElement\\b' },
    { id: 'offscreen_canvas', category: 'rendering', symbol: 'OffscreenCanvas', pattern: '\\bOffscreenCanvas\\b' },
    { id: 'canvas_2d_ctx', category: 'rendering', symbol: 'CanvasRenderingContext2D', pattern: '\\bCanvasRenderingContext2D\\b' },
    { id: 'webgl_ctx', category: 'rendering', symbol: 'WebGLRenderingContext', pattern: '\\bWebGLRenderingContext\\b' },
    { id: 'webgl2_ctx', category: 'rendering', symbol: 'WebGL2RenderingContext', pattern: '\\bWebGL2RenderingContext\\b' },
    { id: 'raf', category: 'rendering', symbol: 'requestAnimationFrame', pattern: '\\brequestAnimationFrame\\b' },
    { id: 'caf', category: 'rendering', symbol: 'cancelAnimationFrame', pattern: '\\bcancelAnimationFrame\\b' },
    { id: 'dom_image', category: 'rendering', symbol: 'Image', pattern: '\\bImage\\b' },
    { id: 'image_bitmap', category: 'rendering', symbol: 'createImageBitmap', pattern: '\\bcreateImageBitmap\\b' },
    // UI & DOM
    { id: 'window', category: 'ui', symbol: 'window', pattern: '\\bwindow\\b' },
    { id: 'window_type', category: 'ui', symbol: 'Window', pattern: '\\bWindow\\b' },
    { id: 'document', category: 'ui', symbol: 'document', pattern: '\\bdocument\\b' },
    { id: 'document_type', category: 'ui', symbol: 'Document', pattern: '\\bDocument\\b' },
    { id: 'navigator', category: 'ui', symbol: 'navigator', pattern: '\\bnavigator\\b' },
    { id: 'html_element', category: 'ui', symbol: 'HTMLElement', pattern: '\\bHTMLElement\\b' },
    { id: 'svg_element', category: 'ui', symbol: 'SVGElement', pattern: '\\bSVGElement\\b' },
    { id: 'dom_element', category: 'ui', symbol: 'Element', pattern: '\\bElement\\b' },
    { id: 'dom_parser', category: 'ui', symbol: 'DOMParser', pattern: '\\bDOMParser\\b' },
    { id: 'alert', category: 'ui', symbol: 'alert', pattern: '\\balert\\b' },
    { id: 'confirm', category: 'ui', symbol: 'confirm', pattern: '\\bconfirm\\b' },
    { id: 'prompt', category: 'ui', symbol: 'prompt', pattern: '\\bprompt\\b' },
    // Audio
    { id: 'html_audio_ctor', category: 'audio', symbol: 'Audio', pattern: '\\bAudio\\b' },
    { id: 'audio_context', category: 'audio', symbol: 'AudioContext', pattern: '\\bAudioContext\\b' },
    { id: 'webkit_audio_context', category: 'audio', symbol: 'webkitAudioContext', pattern: '\\bwebkitAudioContext\\b' },
    { id: 'offline_audio_context', category: 'audio', symbol: 'OfflineAudioContext', pattern: '\\bOfflineAudioContext\\b' },
    { id: 'html_audio_element', category: 'audio', symbol: 'HTMLAudioElement', pattern: '\\bHTMLAudioElement\\b' },
    { id: 'speech_synthesis', category: 'audio', symbol: 'speechSynthesis', pattern: '\\bspeechSynthesis\\b' },
    // Wall-clock time & ambient timers
    { id: 'date_clock', category: 'wall_clock', symbol: 'Date', pattern: '\\bDate\\b' },
    { id: 'performance_clock', category: 'wall_clock', symbol: 'performance', pattern: '\\bperformance\\b' },
    { id: 'set_timeout', category: 'wall_clock', symbol: 'setTimeout', pattern: '\\bsetTimeout\\b' },
    { id: 'clear_timeout', category: 'wall_clock', symbol: 'clearTimeout', pattern: '\\bclearTimeout\\b' },
    { id: 'set_interval', category: 'wall_clock', symbol: 'setInterval', pattern: '\\bsetInterval\\b' },
    { id: 'clear_interval', category: 'wall_clock', symbol: 'clearInterval', pattern: '\\bclearInterval\\b' },
    { id: 'queue_microtask', category: 'wall_clock', symbol: 'queueMicrotask', pattern: '\\bqueueMicrotask\\b' },
    // Uncontrolled randomness
    { id: 'math_random', category: 'randomness', symbol: 'Math.random', pattern: '\\bMath\\s*\\.\\s*random\\b' },
    { id: 'web_crypto', category: 'randomness', symbol: 'crypto', pattern: '\\bcrypto\\b' },
    // Storage & network
    { id: 'local_storage', category: 'storage_network', symbol: 'localStorage', pattern: '\\blocalStorage\\b' },
    { id: 'session_storage', category: 'storage_network', symbol: 'sessionStorage', pattern: '\\bsessionStorage\\b' },
    { id: 'indexed_db', category: 'storage_network', symbol: 'indexedDB', pattern: '\\bindexedDB\\b' },
    { id: 'fetch_api', category: 'storage_network', symbol: 'fetch', pattern: '\\bfetch\\b' },
    { id: 'xhr_api', category: 'storage_network', symbol: 'XMLHttpRequest', pattern: '\\bXMLHttpRequest\\b' },
    { id: 'websocket_api', category: 'storage_network', symbol: 'WebSocket', pattern: '\\bWebSocket\\b' },
    { id: 'event_source_api', category: 'storage_network', symbol: 'EventSource', pattern: '\\bEventSource\\b' },
    // Ambient escape hatches
    { id: 'global_this', category: 'environment', symbol: 'globalThis', pattern: '\\bglobalThis\\b' },
    { id: 'process_global', category: 'environment', symbol: 'process', pattern: '\\bprocess\\b' },
  ] as readonly SimForbiddenApiRule[],
  determinism: {
    fixedTimestepOnly: true as const,
    fixedTickDtSec: DISPLAY_CONTRACT.fixedTickDtSec,
    rngInjectionRequired: true as const,
    inputSnapshotInjectionRequired: true as const,
    noRenderingDependencies: true as const,
    noUiDependencies: true as const,
    noAudioDependencies: true as const,
    noWallClockReads: true as const,
    noUncontrolledRandomness: true as const,
    snapshotPrevTransformsBeforeTick: true as const,
    headlessNodeExecutable: true as const,
  },
});

function normalizeRepoRelPath(rawPath: string): string {
  const slashes = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const srcIndex = slashes.lastIndexOf('/src/');
  if (srcIndex >= 0) {
    return slashes.slice(srcIndex + 1);
  }
  return slashes;
}

function resolvePosixRelative(fromFile: string, specifier: string): string | null {
  const cleanSpec = specifier.split(/[?#]/, 1)[0] ?? '';
  const baseParts = fromFile.split('/');
  baseParts.pop();
  for (const segment of cleanSpec.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (baseParts.length === 0) {
        return null;
      }
      baseParts.pop();
    } else {
      baseParts.push(segment);
    }
  }
  return baseParts.join('/');
}

function matchesRootPrefix(normalizedPath: string, root: string): boolean {
  const withoutExt = normalizedPath.replace(/\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/, '');
  return (
    normalizedPath === root ||
    normalizedPath.startsWith(`${root}/`) ||
    withoutExt === root ||
    withoutExt.startsWith(`${root}/`)
  );
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

function canStartRegexLiteral(lastNonWs: string): boolean {
  return (
    lastNonWs === '' ||
    lastNonWs === '(' ||
    lastNonWs === '[' ||
    lastNonWs === '{' ||
    lastNonWs === ',' ||
    lastNonWs === ';' ||
    lastNonWs === ':' ||
    lastNonWs === '=' ||
    lastNonWs === '!' ||
    lastNonWs === '?' ||
    lastNonWs === '&' ||
    lastNonWs === '|' ||
    lastNonWs === '^' ||
    lastNonWs === '~' ||
    lastNonWs === '+' ||
    lastNonWs === '-' ||
    lastNonWs === '*' ||
    lastNonWs === '%' ||
    lastNonWs === '<' ||
    lastNonWs === '>'
  );
}

function stripCommentsAndMaskStrings(source: string): {
  withoutComments: string;
  masked: string;
} {
  const withoutComments: string[] = [];
  const masked: string[] = [];
  const templateBraceDepths: number[] = [];
  let braceDepth = 0;
  let lastNonWs = '';
  let i = 0;

  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1] ?? '';

    if (ch === '/' && next === '/') {
      withoutComments.push(' ', ' ');
      masked.push(' ', ' ');
      i += 2;
      while (i < source.length && source[i] !== '\n') {
        withoutComments.push(' ');
        masked.push(' ');
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      withoutComments.push(' ', ' ');
      masked.push(' ', ' ');
      i += 2;
      while (i < source.length) {
        const cur = source[i]!;
        if (cur === '*' && source[i + 1] === '/') {
          withoutComments.push(' ', ' ');
          masked.push(' ', ' ');
          i += 2;
          break;
        }
        const replacement = cur === '\n' ? '\n' : ' ';
        withoutComments.push(replacement);
        masked.push(replacement);
        i += 1;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      withoutComments.push(quote);
      masked.push(quote);
      i += 1;
      while (i < source.length) {
        const cur = source[i]!;
        withoutComments.push(cur);
        masked.push(cur === '\n' ? '\n' : cur === quote ? quote : ' ');
        i += 1;
        if (cur === '\\' && i < source.length) {
          const esc = source[i]!;
          withoutComments.push(esc);
          masked.push(esc === '\n' ? '\n' : ' ');
          i += 1;
          continue;
        }
        if (cur === quote) {
          break;
        }
      }
      lastNonWs = quote;
      continue;
    }

    if (ch === '`') {
      withoutComments.push('`');
      masked.push('`');
      i += 1;
      while (i < source.length) {
        const cur = source[i]!;
        if (cur === '\\' && i + 1 < source.length) {
          const esc = source[i + 1]!;
          withoutComments.push(cur, esc);
          masked.push(' ', esc === '\n' ? '\n' : ' ');
          i += 2;
          continue;
        }
        if (cur === '$' && source[i + 1] === '{') {
          templateBraceDepths.push(braceDepth);
          braceDepth += 1;
          withoutComments.push('$', '{');
          masked.push(' ', '{');
          i += 2;
          lastNonWs = '{';
          break;
        }
        withoutComments.push(cur);
        masked.push(cur === '\n' ? '\n' : cur === '`' ? '`' : ' ');
        i += 1;
        if (cur === '`') {
          lastNonWs = '`';
          break;
        }
      }
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      if (
        templateBraceDepths.length > 0 &&
        templateBraceDepths[templateBraceDepths.length - 1] === braceDepth
      ) {
        templateBraceDepths.pop();
        withoutComments.push('}');
        masked.push('}');
        i += 1;
        while (i < source.length) {
          const cur = source[i]!;
          if (cur === '\\' && i + 1 < source.length) {
            const esc = source[i + 1]!;
            withoutComments.push(cur, esc);
            masked.push(' ', esc === '\n' ? '\n' : ' ');
            i += 2;
            continue;
          }
          if (cur === '$' && source[i + 1] === '{') {
            templateBraceDepths.push(braceDepth);
            braceDepth += 1;
            withoutComments.push('$', '{');
            masked.push(' ', '{');
            i += 2;
            lastNonWs = '{';
            break;
          }
          withoutComments.push(cur);
          masked.push(cur === '\n' ? '\n' : cur === '`' ? '`' : ' ');
          i += 1;
          if (cur === '`') {
            lastNonWs = '`';
            break;
          }
        }
        continue;
      }
    }

    if (ch === '/' && canStartRegexLiteral(lastNonWs)) {
      withoutComments.push('/');
      masked.push('/');
      i += 1;
      let inClass = false;
      while (i < source.length) {
        const cur = source[i]!;
        withoutComments.push(cur);
        masked.push(cur === '\n' ? '\n' : cur === '/' && !inClass ? '/' : ' ');
        i += 1;
        if (cur === '\\' && i < source.length) {
          const esc = source[i]!;
          withoutComments.push(esc);
          masked.push(esc === '\n' ? '\n' : ' ');
          i += 1;
          continue;
        }
        if (cur === '[') {
          inClass = true;
        } else if (cur === ']') {
          inClass = false;
        } else if (cur === '/' && !inClass) {
          break;
        } else if (cur === '\n') {
          break;
        }
      }
      lastNonWs = '/';
      continue;
    }

    withoutComments.push(ch);
    masked.push(ch);
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
      lastNonWs = ch;
    }
    i += 1;
  }

  return {
    withoutComments: withoutComments.join(''),
    masked: masked.join(''),
  };
}

function classifyForbiddenImport(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const resolved = resolvePosixRelative(fromFile, specifier);
    if (resolved === null) {
      return 'boundary_escape';
    }
    for (const forbiddenRoot of SIM_BOUNDARY_CONTRACT.forbiddenImportRoots) {
      if (matchesRootPrefix(resolved, forbiddenRoot)) {
        return `forbidden_layer:${forbiddenRoot}`;
      }
    }
    const allowed = SIM_BOUNDARY_CONTRACT.allowedImportRoots.some((root) =>
      matchesRootPrefix(resolved, root),
    );
    return allowed ? null : 'boundary_escape';
  }
  if ((SIM_BOUNDARY_CONTRACT.forbiddenImportSpecifiers as readonly string[]).includes(specifier)) {
    return 'forbidden_runtime_module';
  }
  if (specifier.startsWith('node:')) {
    return 'forbidden_runtime_module';
  }
  return SIM_BOUNDARY_CONTRACT.allowExternalBareImports ? null : 'forbidden_external_import';
}

function isPropertyAccessOrKeyAt(source: string, index: number, length: number): boolean {
  let before = index - 1;
  while (before >= 0 && (source[before] === ' ' || source[before] === '\t')) {
    before -= 1;
  }
  if (before >= 0 && source[before] === '.') {
    return true;
  }
  let after = index + length;
  while (after < source.length && (source[after] === ' ' || source[after] === '\t')) {
    after += 1;
  }
  if (after < source.length && source[after] === '?') {
    after += 1;
    while (after < source.length && (source[after] === ' ' || source[after] === '\t')) {
      after += 1;
    }
  }
  if (after < source.length && source[after] === ':') {
    let prevSig = index - 1;
    while (
      prevSig >= 0 &&
      (source[prevSig] === ' ' ||
        source[prevSig] === '\t' ||
        source[prevSig] === '\r' ||
        source[prevSig] === '\n')
    ) {
      prevSig -= 1;
    }
    const prevCh = prevSig >= 0 ? source[prevSig]! : '';
    const prevWord = source.slice(Math.max(0, prevSig - 7), prevSig + 1);
    if (prevCh === '{' || prevCh === ',' || prevCh === ';' || /\breadonly$/.test(prevWord)) {
      return true;
    }
  }
  return false;
}

/**
 * Static verifier enforcing `SIM_BOUNDARY_CONTRACT` against a runtime module
 * located under `src/sim/` or `src/contracts/`. Uses Safari-14-safe scanning
 * (no RegExp lookbehind) and ignores comments and non-interpolated string text.
 */
export function checkSimModuleSource(
  filePath: string,
  source: string,
): readonly SimBoundaryViolation[] {
  const normalizedFile = normalizeRepoRelPath(filePath);
  const { withoutComments, masked } = stripCommentsAndMaskStrings(source);
  const violations: SimBoundaryViolation[] = [];

  const importPatterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[^;'"`]*?\s+from\s+)?(['"])([^'"\n]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
    /\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
  ];
  const seenImports = new Set<string>();

  for (const regex of importPatterns) {
    let match = regex.exec(withoutComments);
    while (match !== null) {
      const specifier = match[2] ?? '';
      const line = lineNumberAt(withoutComments, match.index);
      const dedupeKey = `${line}:${specifier}`;
      if (!seenImports.has(dedupeKey)) {
        seenImports.add(dedupeKey);
        const category = classifyForbiddenImport(normalizedFile, specifier);
        if (category !== null) {
          violations.push({
            file: normalizedFile,
            kind: 'forbidden_import',
            category,
            symbol: specifier,
            line,
          });
        }
      }
      match = regex.exec(withoutComments);
    }
  }

  const dynamicImportRe = /\b(?:import|require)\s*\(\s*([^'"\s)])/g;
  let dynMatch = dynamicImportRe.exec(withoutComments);
  while (dynMatch !== null) {
    violations.push({
      file: normalizedFile,
      kind: 'forbidden_import',
      category: 'dynamic_import',
      symbol: 'non-literal dynamic import/require',
      line: lineNumberAt(withoutComments, dynMatch.index),
    });
    dynMatch = dynamicImportRe.exec(withoutComments);
  }

  for (const rule of SIM_BOUNDARY_CONTRACT.forbiddenGlobalsAndApis) {
    const regex = new RegExp(rule.pattern, 'g');
    let match = regex.exec(masked);
    while (match !== null) {
      if (!isPropertyAccessOrKeyAt(masked, match.index, match[0].length)) {
        violations.push({
          file: normalizedFile,
          kind: 'forbidden_api',
          category: rule.category,
          symbol: rule.symbol,
          line: lineNumberAt(masked, match.index),
        });
      }
      match = regex.exec(masked);
    }
  }

  return violations;
}
