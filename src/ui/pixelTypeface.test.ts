import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PIXEL_GLYPHS } from '../render/pixelFont.ts';
import { BIOME_ROSTER, HERO_ROSTER } from '../sim/index.ts';
import { CORE_WEAPONS, EVOLVED_WEAPONS, PASSIVE_RELICS } from '../contracts/index.ts';
import { buildPixelTypeface, traceGlyphOutlines } from './pixelTypeface.ts';

/** Twice the signed area; clockwise loops (y up) are negative, counters positive. */
function signedArea2(loop: readonly (readonly [number, number])[]): number {
  return loop.reduce((sum, [x, y], i) => {
    const [nx, ny] = loop[(i + 1) % loop.length]!;
    return sum + x * ny - nx * y;
  }, 0);
}

function sumWords(view: DataView): number {
  let sum = 0;
  for (let i = 0; i < view.byteLength; i += 4) sum = (sum + view.getUint32(i)) % 0x100000000;
  return sum;
}

function tableOffset(view: DataView, tag: string): number {
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const at = 12 + i * 16;
    const name = String.fromCharCode(...[0, 1, 2, 3].map((k) => view.getUint8(at + k)));
    if (name === tag) return view.getUint32(at + 8);
  }
  throw new Error(`missing table ${tag}`);
}

/** Format 4 lookup, the way a browser resolves a character. */
function glyphIndex(view: DataView, code: number): number {
  const sub = tableOffset(view, 'cmap') + 12;
  const segCount = view.getUint16(sub + 6) / 2;
  for (let i = 0; i < segCount; i += 1) {
    const end = view.getUint16(sub + 14 + i * 2);
    const start = view.getUint16(sub + 16 + segCount * 2 + i * 2);
    if (code > end || code < start) continue;
    return (code + view.getUint16(sub + 16 + segCount * 4 + i * 2)) & 0xffff;
  }
  return 0;
}

describe('pixel typeface', () => {
  it('traces every glyph so the outlines enclose exactly its lit pixels', () => {
    for (const [char, rows] of Object.entries(PIXEL_GLYPHS)) {
      const lit = rows.join('').split('1').length - 1;
      const area2 = traceGlyphOutlines(rows).reduce((sum, loop) => sum + signedArea2(loop), 0);
      assert.equal(0 - area2 / 2, lit, `glyph ${char}`);
    }
  });

  it('winds counters the opposite way so they stay hollow', () => {
    const loops = traceGlyphOutlines(['111', '101', '111']).map(signedArea2).sort((a, b) => a - b);
    assert.deepEqual(loops, [-18, 2]);
  });

  it('keeps diagonal pixels as separate outlines', () => {
    assert.equal(traceGlyphOutlines(['10', '01']).length, 2);
  });

  it('emits a TrueType file whose checksum a browser accepts', () => {
    const view = new DataView(buildPixelTypeface());
    assert.equal(view.getUint32(0), 0x00010000);
    assert.equal(view.byteLength % 4, 0);
    assert.equal(sumWords(view), 0xb1b0afba);
  });

  it('covers every character the rosters can put in a menu, in both cases', () => {
    const view = new DataView(buildPixelTypeface());
    const copy = [
      ...HERO_ROSTER.flatMap((h) => [h.name, h.title, h.statTag]),
      ...BIOME_ROSTER.flatMap((b) => [b.name, b.bossName, b.shortName, b.victoryEyebrow]),
      ...[CORE_WEAPONS, EVOLVED_WEAPONS, PASSIVE_RELICS].flatMap((m) => Object.values(m).map((e) => e.name)),
      'Hero & stage select (F9) 0123456789 +-%.:,!>/',
    ].join('');
    const missing = [...new Set(copy + copy.toLowerCase())].filter((ch) => glyphIndex(view, ch.codePointAt(0)!) === 0);
    assert.deepEqual(missing, []);
  });
});
