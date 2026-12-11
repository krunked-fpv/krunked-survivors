/**
 * Crisp integer-aligned 5px-tall pixel bitmap font for HUD labels, timers,
 * badges, banners, and crit-tiered floating damage numerals.
 * Zero blurry system monospace inside the frozen 480x270 1x canvas.
 */

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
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
  ' ': ['00', '00', '00', '00', '00', '00'],
};

export const PIXEL_FONT_HEIGHT = 6;

export function measurePixelText(text: string, scale = 1): number {
  const s = Math.max(1, Math.round(scale));
  const upper = text.toUpperCase();
  let width = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const ch = upper[i]!;
    const glyph = GLYPHS[ch] ?? GLYPHS[' ']!;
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

  if (options.outlineColor && strokeAlpha > 0.01) {
    ctx.globalAlpha = prevAlpha * strokeAlpha;
    ctx.fillStyle = options.outlineColor;
    let cursorX = startX;
    for (let i = 0; i < upper.length; i += 1) {
      const glyph = GLYPHS[upper[i]!] ?? GLYPHS[' ']!;
      const gw = glyph[0]?.length ?? 2;
      for (let row = 0; row < glyph.length; row += 1) {
        const line = glyph[row]!;
        for (let col = 0; col < gw; col += 1) {
          if (line.charCodeAt(col) !== 49) continue;
          const px = cursorX + col * s;
          const py = startY + row * s;
          if (options.shadowOnly) {
            ctx.fillRect(px, py + s, s, s);
            ctx.fillRect(px + s, py + s, s, s);
          } else {
            ctx.fillRect(px - 1, py, s + 2, s);
            ctx.fillRect(px, py - 1, s, s + 2);
          }
        }
      }
      cursorX += (gw + 1) * s;
    }
  }

  if (fillAlpha > 0.01) {
    ctx.globalAlpha = prevAlpha * fillAlpha;
    ctx.fillStyle = options.color;
    let cursorX = startX;
    for (let i = 0; i < upper.length; i += 1) {
      const glyph = GLYPHS[upper[i]!] ?? GLYPHS[' ']!;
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
