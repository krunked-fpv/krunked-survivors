/**
 * Crisp integer-aligned 5px-tall pixel bitmap font for HUD labels, timers,
 * badges, banners, and crit-tiered floating damage numerals.
 * Zero blurry system monospace inside the frozen 480x270 1x canvas.
 */

export const PIXEL_GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '0': ['0110', '1001', '1011', '1101', '1001', '0110'],
  '1': ['010', '110', '010', '010', '010', '111'],
  '2': ['0110', '1001', '0010', '0100', '1000', '1111'],
  '3': ['1110', '0001', '0110', '0001', '0001', '1110'],
  '4': ['1001', '1001', '1111', '0001', '0001', '0001'],
  '5': ['1111', '1000', '1110', '0001', '0001', '1110'],
  '6': ['0111', '1000', '1110', '1001', '1001', '0110'],
  '7': ['1111', '0001', '0010', '0100', '0100', '0100'],
  '8': ['0110', '1001', '0110', '1001', '1001', '0110'],
  '9': ['0110', '1001', '0111', '0001', '0010', '1100'],
  A: ['0110', '1001', '1001', '1111', '1001', '1001'],
  B: ['1110', '1001', '1110', '1001', '1001', '1110'],
  C: ['0111', '1000', '1000', '1000', '1000', '0111'],
  D: ['1110', '1001', '1001', '1001', '1001', '1110'],
  E: ['1111', '1000', '1110', '1000', '1000', '1111'],
  F: ['1111', '1000', '1110', '1000', '1000', '1000'],
  G: ['0111', '1000', '1011', '1001', '1001', '0110'],
  H: ['1001', '1001', '1111', '1001', '1001', '1001'],
  I: ['111', '010', '010', '010', '010', '111'],
  J: ['0111', '0010', '0010', '0010', '1010', '0100'],
  K: ['1001', '1010', '1100', '1010', '1001', '1001'],
  L: ['1000', '1000', '1000', '1000', '1000', '1111'],
  M: ['10001', '11011', '10101', '10001', '10001', '10001'],
  N: ['1001', '1101', '1011', '1001', '1001', '1001'],
  O: ['0110', '1001', '1001', '1001', '1001', '0110'],
  P: ['1110', '1001', '1001', '1110', '1000', '1000'],
  Q: ['0110', '1001', '1001', '1011', '0110', '0001'],
  R: ['1110', '1001', '1001', '1110', '1010', '1001'],
  S: ['0111', '1000', '0110', '0001', '0001', '1110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100'],
  U: ['1001', '1001', '1001', '1001', '1001', '0110'],
  V: ['10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '11011', '10001'],
  X: ['1001', '1001', '0110', '0110', '1001', '1001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100'],
  Z: ['1111', '0001', '0010', '0100', '1000', '1111'],
  ':': ['0', '1', '0', '0', '1', '0'],
  '.': ['0', '0', '0', '0', '0', '1'],
  ',': ['0', '0', '0', '0', '1', '1'],
  '!': ['1', '1', '1', '1', '0', '1'],
  '+': ['000', '010', '111', '010', '000', '000'],
  '-': ['000', '000', '111', '000', '000', '000'],
  '/': ['001', '001', '010', '010', '100', '100'],
  '%': ['101', '001', '010', '010', '100', '101'],
  '(': ['01', '10', '10', '10', '10', '01'],
  ')': ['10', '01', '01', '01', '01', '10'],
  '>': ['100', '010', '001', '010', '100', '000'],
  '<': ['001', '010', '100', '010', '001', '000'],
  '[': ['11', '10', '10', '10', '10', '11'],
  ']': ['11', '01', '01', '01', '01', '11'],
  '|': ['1', '1', '1', '1', '1', '1'],
  '&': ['01100', '10010', '01100', '10101', '10010', '01101'],
  "'": ['1', '1', '0', '0', '0', '0'],
  '#': ['01010', '11111', '01010', '01010', '11111', '01010'],
  '?': ['1110', '0001', '0110', '0100', '0000', '0100'],
  '=': ['000', '111', '000', '111', '000', '000'],
  '*': ['000', '101', '010', '101', '000', '000'],
  '·': ['00', '00', '11', '11', '00', '00'],
  ' ': ['00', '00', '00', '00', '00', '00'],
};

export const PIXEL_FONT_HEIGHT = 6;

// Reusable 1-byte coverage bitmap for deduplicated semi-transparent pixel outlines
// (eliminates double-alpha cross-hatch seams during late fade with zero per-frame allocations).
let outlineMask = new Uint8Array(256 * 24);

function acquireOutlineMask(width: number, height: number): Uint8Array {
  const needed = width * height;
  if (needed > outlineMask.length) {
    outlineMask = new Uint8Array(needed);
  } else {
    outlineMask.fill(0, 0, needed);
  }
  return outlineMask;
}

export function measurePixelText(text: string, scale = 1): number {
  const s = Math.max(1, Math.round(scale));
  const upper = text.toUpperCase();
  let width = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const ch = upper[i]!;
    const glyph = PIXEL_GLYPHS[ch] ?? PIXEL_GLYPHS[' ']!;
    width += (glyph[0]?.length ?? 2) * s;
    if (i + 1 < upper.length) {
      width += s;
    }
  }
  return width;
}

export interface PixelTextOptions {
  readonly color: string;
  readonly scale?: number;
  readonly align?: 'left' | 'center' | 'right';
  readonly outlineColor?: string;
  readonly alpha?: number;
  readonly outlineAlpha?: number;
  readonly shadowOnly?: boolean;
}

export function drawPixelText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: PixelTextOptions,
): void {
  const s = Math.max(1, Math.round(options.scale ?? 1));
  const upper = text.toUpperCase();
  const totalW = measurePixelText(upper, s);
  let startX = Math.round(x);
  if (options.align === 'center') {
    startX = Math.round(x - totalW / 2);
  } else if (options.align === 'right') {
    startX = Math.round(x - totalW);
  }
  const startY = Math.round(y);
  const fillAlpha = options.alpha ?? 1;
  const strokeAlpha = options.outlineAlpha ?? fillAlpha;
  const prevAlpha = ctx.globalAlpha;

  if (options.outlineColor && strokeAlpha > 0.01 && totalW > 0) {
    const ox = 1;
    const oy = 1;
    const extraDrop = !options.shadowOnly && s >= 2 ? 1 : 0;
    const padRight = options.shadowOnly ? s : 1;
    const padBottom = options.shadowOnly ? s : 1 + extraDrop;
    const bufW = ox + totalW + padRight;
    const bufH = oy + PIXEL_FONT_HEIGHT * s + padBottom;
    const mask = acquireOutlineMask(bufW, bufH);

    const markRect = (rx: number, ry: number, rw: number, rh: number, val: number): void => {
      const yEnd = ry + rh;
      const xEnd = rx + rw;
      for (let my = ry; my < yEnd; my += 1) {
        const rowOff = my * bufW;
        for (let mx = rx; mx < xEnd; mx += 1) {
          mask[rowOff + mx] = val;
        }
      }
    };

    let cursorX = ox;
    for (let i = 0; i < upper.length; i += 1) {
      const glyph = PIXEL_GLYPHS[upper[i]!] ?? PIXEL_GLYPHS[' ']!;
      const gw = glyph[0]?.length ?? 2;
      for (let row = 0; row < glyph.length; row += 1) {
        const line = glyph[row]!;
        for (let col = 0; col < gw; col += 1) {
          if (line.charCodeAt(col) !== 49) continue;
          const px = cursorX + col * s;
          const py = oy + row * s;
          if (options.shadowOnly) {
            markRect(px, py + s, s * 2, s, 1);
          } else {
            markRect(px - 1, py, s + 2, s, 1);
            markRect(px, py - 1, s, s + 2 + extraDrop, 1);
          }
        }
      }
      cursorX += (gw + 1) * s;
    }

    ctx.globalAlpha = prevAlpha * strokeAlpha;
    ctx.fillStyle = options.outlineColor;
    const baseDrawX = startX - ox;
    const baseDrawY = startY - oy;
    for (let my = 0; my < bufH; my += 1) {
      const rowOff = my * bufW;
      let mx = 0;
      while (mx < bufW) {
        if (mask[rowOff + mx] !== 1) {
          mx += 1;
          continue;
        }
        const spanStart = mx;
        mx += 1;
        while (mx < bufW && mask[rowOff + mx] === 1) {
          mx += 1;
        }
        ctx.fillRect(baseDrawX + spanStart, baseDrawY + my, mx - spanStart, 1);
      }
    }
  }

  if (fillAlpha > 0.01) {
    ctx.globalAlpha = prevAlpha * fillAlpha;
    ctx.fillStyle = options.color;
    let cursorX = startX;
    for (let i = 0; i < upper.length; i += 1) {
      const glyph = PIXEL_GLYPHS[upper[i]!] ?? PIXEL_GLYPHS[' ']!;
      const gw = glyph[0]?.length ?? 2;
      for (let row = 0; row < glyph.length; row += 1) {
        const line = glyph[row]!;
        for (let col = 0; col < gw; col += 1) {
          if (line.charCodeAt(col) === 49) {
            ctx.fillRect(cursorX + col * s, startY + row * s, s, s);
          }
        }
      }
      cursorX += (gw + 1) * s;
    }
  }

  ctx.globalAlpha = prevAlpha;
}
