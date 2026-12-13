import { DISPLAY_CONTRACT } from '../contracts/index.ts';

export const LANDSCAPE_BASE_WIDTH = 640;
export const LANDSCAPE_BASE_HEIGHT = 360;
export const LANDSCAPE_MIN_WIDTH = 480;
export const LANDSCAPE_MAX_WIDTH = 1440;
export const PORTRAIT_BASE_WIDTH = 320;

export interface AdaptiveViewportMetrics {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly backingScale: number;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly isPortrait: boolean;
  readonly safeTopLogical: number;
  readonly safeBottomLogical: number;
  readonly safeLeftLogical: number;
  readonly safeRightLogical: number;
  readonly hudButtons: HudButtonMetrics;
}

/** Placement of the top-right SND / F9 / pause row, sized from the same scale as the canvas HUD. */
export interface HudButtonMetrics {
  readonly widthCss: number;
  readonly heightCss: number;
  readonly gapCss: number;
  readonly topCss: number;
  readonly rightCss: number;
  /** CSS px per art pixel of lettering. */
  readonly pixelCss: number;
  /** Border thickness of the iron frame, a whole number of CSS px per art pixel. */
  readonly frameCss: number;
  /** Canvas px the row occupies, so the canvas HUD can stay clear of it. */
  readonly leftLogical: number;
  readonly bottomLogical: number;
}

/** Canvas HUD insets shared with the DOM buttons: the XP bar's clearance and the side margin. */
export const HUD_TOP_LOGICAL = 10;
export const HUD_EDGE_LOGICAL = 6;
/** Below this width the HUD stacks into its narrow phone layout. */
export const HUD_COMPACT_WIDTH = 460;

const HUD_BUTTON_COUNT = 3;
const HUD_FRAME_ART_PX = 5;
const HUD_BUTTON_LOGICAL = 20;
const HUD_BUTTON_MIN_CSS = 36;
const HUD_BUTTON_MIN_TOUCH_CSS = 48;
/** "SND" in the pixel typeface, plus the frame's clearance on both sides. */
const HUD_LABEL_ART_PX = 14;
const HUD_LABEL_PAD_CSS = 12;

export interface SafeAreaInsetsCss {
  readonly top?: number;
  readonly bottom?: number;
  readonly left?: number;
  readonly right?: number;
}

function roundEven(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function computeHudButtons(
  scaleX: number,
  scaleY: number,
  logicalWidth: number,
  safeTopLogical: number,
  safeRightLogical: number,
  touch: boolean,
): HudButtonMetrics {
  const scale = Math.min(scaleX, scaleY);
  const compact = logicalWidth < HUD_COMPACT_WIDTH;
  const heightCss = Math.max(touch ? HUD_BUTTON_MIN_TOUCH_CSS : HUD_BUTTON_MIN_CSS, Math.round(HUD_BUTTON_LOGICAL * scale));
  const widthCss = compact ? Math.max(heightCss, HUD_LABEL_ART_PX * 2 + HUD_LABEL_PAD_CSS) : Math.round(heightCss * 1.6);
  const gapCss = Math.max(4, Math.round((compact ? 2 : 3) * scale));
  const topCss = Math.ceil((safeTopLogical + HUD_TOP_LOGICAL) * scaleY);
  const rightCss = Math.ceil((safeRightLogical + HUD_EDGE_LOGICAL) * scaleX);
  const pixelCss = Math.max(2, Math.min(Math.floor(heightCss / 13), Math.floor((widthCss - HUD_LABEL_PAD_CSS) / HUD_LABEL_ART_PX)));
  const rowCss = widthCss * HUD_BUTTON_COUNT + gapCss * (HUD_BUTTON_COUNT - 1);
  return {
    widthCss,
    heightCss,
    gapCss,
    topCss,
    rightCss,
    pixelCss,
    frameCss: HUD_FRAME_ART_PX * Math.max(2, Math.round(scale)),
    leftLogical: Math.floor(logicalWidth - (rightCss + rowCss) / scaleX),
    bottomLogical: Math.ceil((topCss + heightCss) / scaleY),
  };
}

/**
 * Computes full-bleed aspect-adaptive 1x pixel canvas metrics with square logical
 * pixels and a clamped integer backing-store multiplier (`1..4`):
 * - Desktop / Tesla 16:9 landscape resolves cleanly to `640x360` (+78% area over `480x270`).
 * - Non-16:9 and ultrawide landscape locks height at `360` and expands/contracts width (`480..1440`)
 *   to fill edge-to-edge with exact square 1x pixels (`0%` aspect distortion up to 4:1 / 32:9).
 * - Mobile portrait locks width at `320` and extends height to match the real display aspect ratio
 *   (e.g., `320x692` on `390x844` iPhone) so the live arena covers 100% of the screen with zero black dock.
 */
export function computeAdaptiveViewport(
  viewportCssWidth: number,
  viewportCssHeight: number,
  devicePixelRatio = 1,
  safeInsets: SafeAreaInsetsCss = {},
  touch = false,
): AdaptiveViewportMetrics {
  const cssWidth = Math.max(1, Math.round(Number.isFinite(viewportCssWidth) ? viewportCssWidth : LANDSCAPE_BASE_WIDTH));
  const cssHeight = Math.max(1, Math.round(Number.isFinite(viewportCssHeight) ? viewportCssHeight : LANDSCAPE_BASE_HEIGHT));
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const isPortrait = cssHeight > cssWidth;

  let logicalWidth: number;
  let logicalHeight: number;

  if (isPortrait) {
    const tallRatio = cssHeight / cssWidth;
    logicalWidth = PORTRAIT_BASE_WIDTH;
    logicalHeight = clamp(roundEven(PORTRAIT_BASE_WIDTH * tallRatio), 360, 820);
  } else {
    const wideRatio = cssWidth / cssHeight;
    logicalHeight = LANDSCAPE_BASE_HEIGHT;
    const rawW = LANDSCAPE_BASE_HEIGHT * wideRatio;
    logicalWidth = Math.abs(rawW - LANDSCAPE_BASE_WIDTH) <= 2
      ? LANDSCAPE_BASE_WIDTH
      : clamp(roundEven(rawW), LANDSCAPE_MIN_WIDTH, LANDSCAPE_MAX_WIDTH);
  }

  const fitX = Math.floor((cssWidth * dpr) / logicalWidth);
  const fitY = Math.floor((cssHeight * dpr) / logicalHeight);
  const rawScale = Math.min(fitX, fitY);
  const backingScale = clamp(
    rawScale,
    DISPLAY_CONTRACT.minIntegerScale,
    DISPLAY_CONTRACT.maxIntegerScale,
  );

  const scaleToLogicalX = logicalWidth / cssWidth;
  const scaleToLogicalY = logicalHeight / cssHeight;
  const safeTopCss = Math.max(0, safeInsets.top ?? 0);
  const safeBottomCss = Math.max(0, safeInsets.bottom ?? 0);
  const safeLeftCss = Math.max(0, safeInsets.left ?? 0);
  const safeRightCss = Math.max(0, safeInsets.right ?? 0);

  const safeTopLogical = Math.ceil(safeTopCss * scaleToLogicalY);
  const safeRightLogical = Math.ceil(safeRightCss * scaleToLogicalX);

  return {
    logicalWidth,
    logicalHeight,
    backingScale,
    cssWidth,
    cssHeight,
    isPortrait,
    safeTopLogical,
    safeBottomLogical: Math.ceil(safeBottomCss * scaleToLogicalY),
    safeLeftLogical: Math.ceil(safeLeftCss * scaleToLogicalX),
    safeRightLogical,
    hudButtons: computeHudButtons(1 / scaleToLogicalX, 1 / scaleToLogicalY, logicalWidth, safeTopLogical, safeRightLogical, touch),
  };
}
