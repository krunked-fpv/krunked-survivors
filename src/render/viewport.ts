import { DISPLAY_CONTRACT } from '../contracts/index.ts';

export const LANDSCAPE_BASE_WIDTH = 640;
export const LANDSCAPE_BASE_HEIGHT = 360;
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
}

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

/**
 * Computes full-bleed aspect-adaptive 1x pixel canvas metrics with square logical
 * pixels and a clamped integer backing-store multiplier (`1..4`):
 * - Desktop / Tesla 16:9 landscape resolves cleanly to `640x360` (+78% area over `480x270`).
 * - Non-16:9 landscape locks height at `360` and expands/contracts width (`480..800`) to fill edge-to-edge.
 * - Mobile portrait locks width at `320` and extends height to match the real display aspect ratio
 *   (e.g., `320x692` on `390x844` iPhone) so the live arena covers 100% of the screen with zero black dock.
 */
export function computeAdaptiveViewport(
  viewportCssWidth: number,
  viewportCssHeight: number,
  devicePixelRatio = 1,
  safeInsets: SafeAreaInsetsCss = {},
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
      : clamp(roundEven(rawW), 480, 800);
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

  return {
    logicalWidth,
    logicalHeight,
    backingScale,
    cssWidth,
    cssHeight,
    isPortrait,
    safeTopLogical: Math.round(safeTopCss * scaleToLogicalY),
    safeBottomLogical: Math.round(safeBottomCss * scaleToLogicalY),
    safeLeftLogical: Math.round(safeLeftCss * scaleToLogicalX),
    safeRightLogical: Math.round(safeRightCss * scaleToLogicalX),
  };
}
