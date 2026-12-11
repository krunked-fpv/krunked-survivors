/**
 * Builds a real TrueType font in memory from the HUD's own bitmap glyphs, so every DOM label
 * shares the arena's pixel lettering with native wrapping, color, and accessibility.
 * No font file, no network, no data URI. One art pixel = font-size / 8: use multiples of 8px.
 */

import { PIXEL_GLYPHS } from '../render/pixelFont.ts';

export const PIXEL_FAMILY = 'Krunked Pixel';

/** Font units per art pixel; the em square is 8 art pixels tall. */
const UNIT = 100;
const EM = 8 * UNIT;
const ASCENT = 7 * UNIT;
const DESCENT = 1 * UNIT;
const CAP_ROWS = 6;

type Point = readonly [number, number];

/** Extra code points that reuse an existing glyph. */
const ALIASES: Readonly<Record<string, string>> = {
  ' ': ' ',
  '’': "'",
  '–': '-',
  '—': '-',
  '→': '>',
};

/**
 * Traces a bitmap glyph into closed clockwise outlines (counters come out counter-clockwise),
 * with y pointing up and the baseline at 0. Merged outlines leave no seams between pixels.
 */
export function traceGlyphOutlines(rows: readonly string[]): Point[][] {
  const height = rows.length;
  const filled = (x: number, y: number): boolean => rows[height - 1 - y]?.charCodeAt(x) === 49;
  const key = (x: number, y: number): string => `${x},${y}`;
  const edges = new Map<string, Point[]>();
  const addEdge = (x0: number, y0: number, x1: number, y1: number): void => {
    const from = key(x0, y0);
    const list = edges.get(from);
    if (list) list.push([x1, y1]);
    else edges.set(from, [[x1, y1]]);
  };

  for (let y = 0; y < height; y += 1) {
    const width = rows[height - 1 - y]!.length;
    for (let x = 0; x < width; x += 1) {
      if (!filled(x, y)) continue;
      if (!filled(x, y + 1)) addEdge(x, y + 1, x + 1, y + 1);
      if (!filled(x + 1, y)) addEdge(x + 1, y + 1, x + 1, y);
      if (!filled(x, y - 1)) addEdge(x + 1, y, x, y);
      if (!filled(x - 1, y)) addEdge(x, y, x, y + 1);
    }
  }

  const outlines: Point[][] = [];
  for (const [startKey, starts] of edges) {
    while (starts.length > 0) {
      const [sx, sy] = startKey.split(',').map(Number) as [number, number];
      const loop: Point[] = [[sx, sy]];
      let prev: Point = [sx, sy];
      let cur = starts.pop()!;
      while (cur[0] !== sx || cur[1] !== sy) {
        loop.push(cur);
        const options = edges.get(key(cur[0], cur[1]))!;
        // At a diagonal touch, turn right so the two pixels stay separate outlines
        const rightX = cur[0] + (cur[1] - prev[1]);
        const rightY = cur[1] - (cur[0] - prev[0]);
        const right = options.findIndex(([ox, oy]) => ox === rightX && oy === rightY);
        const next = options.splice(right >= 0 ? right : 0, 1)[0]!;
        prev = cur;
        cur = next;
      }
      outlines.push(
        loop.filter((pt, i) => {
          const before = loop[(i + loop.length - 1) % loop.length]!;
          const after = loop[(i + 1) % loop.length]!;
          const straight = (before[0] === pt[0] && pt[0] === after[0]) || (before[1] === pt[1] && pt[1] === after[1]);
          return !straight;
        }),
      );
    }
  }
  return outlines;
}

class ByteWriter {
  readonly bytes: number[] = [];

  u8(...values: number[]): this {
    for (const v of values) this.bytes.push(v & 0xff);
    return this;
  }

  u16(...values: number[]): this {
    for (const v of values) this.bytes.push((v >> 8) & 0xff, v & 0xff);
    return this;
  }

  u32(...values: number[]): this {
    for (const v of values) this.u16(Math.floor(v / 0x10000) & 0xffff, v & 0xffff);
    return this;
  }

  tag(text: string): this {
    for (let i = 0; i < 4; i += 1) this.u8(text.charCodeAt(i));
    return this;
  }

  pad4(): this {
    while (this.bytes.length % 4 !== 0) this.bytes.push(0);
    return this;
  }
}

interface FontGlyph {
  readonly advance: number;
  readonly xMin: number;
  readonly xMax: number;
  readonly points: number;
  readonly contours: number;
  readonly data: readonly number[];
}

function encodeGlyph(rows: readonly string[]): FontGlyph {
  const advance = ((rows[0]?.length ?? 2) + 1) * UNIT;
  const outlines = traceGlyphOutlines(rows);
  if (outlines.length === 0) return { advance, xMin: 0, xMax: 0, points: 0, contours: 0, data: [] };

  const flat = outlines.flat().map(([x, y]) => [x * UNIT, y * UNIT] as const);
  const xs = flat.map((pt) => pt[0]);
  const ys = flat.map((pt) => pt[1]);
  const out = new ByteWriter();
  out.u16(outlines.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  let last = -1;
  for (const outline of outlines) {
    last += outline.length;
    out.u16(last);
  }
  out.u16(0);
  for (let i = 0; i < flat.length; i += 1) out.u8(1);
  for (const axis of [0, 1] as const) {
    let prev = 0;
    for (const pt of flat) {
      out.u16(pt[axis] - prev);
      prev = pt[axis];
    }
  }
  out.pad4();
  return {
    advance,
    xMin: Math.min(...xs),
    xMax: Math.max(...xs),
    points: flat.length,
    contours: outlines.length,
    data: out.bytes,
  };
}

function checksum(bytes: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum =
      (sum +
        (bytes[i] ?? 0) * 0x1000000 +
        (bytes[i + 1] ?? 0) * 0x10000 +
        (bytes[i + 2] ?? 0) * 0x100 +
        (bytes[i + 3] ?? 0)) %
      0x100000000;
  }
  return sum;
}

/** Serializes the glyph set into a complete TrueType font. Lowercase reuses the capitals. */
export function buildPixelTypeface(glyphs: Readonly<Record<string, readonly string[]>> = PIXEL_GLYPHS): ArrayBuffer {
  const encoded: FontGlyph[] = [encodeGlyph(['0000', '0000', '0000', '0000', '0000', '0000'])];
  const gidByCode = new Map<number, number>();
  for (const [char, rows] of Object.entries(glyphs)) {
    const gid = encoded.length;
    encoded.push(encodeGlyph(rows));
    gidByCode.set(char.codePointAt(0)!, gid);
    const lower = char.toLowerCase();
    if (lower !== char) gidByCode.set(lower.codePointAt(0)!, gid);
  }
  for (const [alias, target] of Object.entries(ALIASES)) {
    const gid = gidByCode.get(target.codePointAt(0)!);
    if (gid !== undefined) gidByCode.set(alias.codePointAt(0)!, gid);
  }
  const codes = [...gidByCode.keys()].sort((a, b) => a - b);
  const maxAdvance = Math.max(...encoded.map((g) => g.advance));
  const maxX = Math.max(...encoded.map((g) => g.xMax));

  const glyf = new ByteWriter();
  const loca = new ByteWriter().u32(0);
  const hmtx = new ByteWriter();
  for (const glyph of encoded) {
    glyf.bytes.push(...glyph.data);
    loca.u32(glyf.bytes.length);
    hmtx.u16(glyph.advance, glyph.xMin);
  }

  const segCount = codes.length + 1;
  const pow = Math.floor(Math.log2(segCount));
  const searchRange = 2 * 2 ** pow;
  const cmap = new ByteWriter().u16(0, 1, 3, 1).u32(12);
  cmap.u16(4, 16 + segCount * 8, 0, segCount * 2, searchRange, pow, segCount * 2 - searchRange);
  cmap.u16(...codes, 0xffff).u16(0).u16(...codes, 0xffff);
  cmap.u16(...codes.map((code) => gidByCode.get(code)! - code), 1);
  for (let i = 0; i < segCount; i += 1) cmap.u16(0);

  const head = new ByteWriter().u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5).u16(0x000b, EM);
  head.u32(0, 0, 0, 0).u16(0, 0, maxX, CAP_ROWS * UNIT, 0, 8, 2, 1, 0);

  const hhea = new ByteWriter().u32(0x00010000).u16(ASCENT, -DESCENT, 0, maxAdvance, 0, 0, maxX, 1, 0, 0, 0, 0, 0, 0, 0);
  hhea.u16(encoded.length);

  const maxp = new ByteWriter().u32(0x00010000).u16(encoded.length);
  maxp.u16(Math.max(...encoded.map((g) => g.points)), Math.max(...encoded.map((g) => g.contours)));
  maxp.u16(0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0);

  const os2 = new ByteWriter().u16(4, 5 * UNIT, 400, 5, 0);
  os2.u16(EM / 2, EM / 2, 0, 0, EM / 2, EM / 2, 0, 0, UNIT, 3 * UNIT, 0);
  for (let i = 0; i < 10; i += 1) os2.u8(0);
  os2.u32(1, 0, 0, 0).tag('KRNK').u16(0x0040, codes[0]!, codes[codes.length - 1]!);
  os2.u16(ASCENT, -DESCENT, 0, ASCENT, DESCENT).u32(1, 0).u16(CAP_ROWS * UNIT, CAP_ROWS * UNIT, 0, 32, 0);

  const nameEntries: readonly (readonly [number, string])[] = [
    [1, PIXEL_FAMILY],
    [2, 'Regular'],
    [4, PIXEL_FAMILY],
    [6, 'KrunkedPixel-Regular'],
  ];
  const name = new ByteWriter().u16(0, nameEntries.length, 6 + nameEntries.length * 12);
  const nameText = new ByteWriter();
  for (const [id, text] of nameEntries) {
    name.u16(3, 1, 0x409, id, text.length * 2, nameText.bytes.length);
    for (const ch of text) nameText.u16(ch.charCodeAt(0));
  }
  name.bytes.push(...nameText.bytes);

  const post = new ByteWriter().u32(0x00030000, 0).u16(0, 0).u32(0, 0, 0, 0, 0);

  const tables: readonly (readonly [string, ByteWriter])[] = [
    ['OS/2', os2],
    ['cmap', cmap],
    ['glyf', glyf],
    ['head', head],
    ['hhea', hhea],
    ['hmtx', hmtx],
    ['loca', loca],
    ['maxp', maxp],
    ['name', name],
    ['post', post],
  ];
  const tablePow = Math.floor(Math.log2(tables.length));
  const tableRange = 16 * 2 ** tablePow;
  const file = new ByteWriter().u32(0x00010000).u16(tables.length, tableRange, tablePow, tables.length * 16 - tableRange);
  const body = new ByteWriter();
  const bodyStart = 12 + tables.length * 16;
  let headOffset = 0;
  for (const [tag, table] of tables) {
    const length = table.bytes.length;
    if (tag === 'head') headOffset = bodyStart + body.bytes.length;
    file.tag(tag).u32(checksum(table.bytes), bodyStart + body.bytes.length, length);
    body.bytes.push(...table.pad4().bytes);
  }
  file.bytes.push(...body.bytes);

  const buffer = new Uint8Array(file.bytes).buffer;
  const adjustment = (0xb1b0afba - checksum(file.bytes) + 0x100000000) % 0x100000000;
  new DataView(buffer).setUint32(headOffset + 8, adjustment);
  return buffer;
}

/** Registers the typeface for every DOM label. Safe to call once at boot. */
export function installPixelTypeface(): void {
  if (typeof FontFace !== 'function') return;
  // The full weight range stops browsers from smearing a synthetic bold over the pixels
  const face = new FontFace(PIXEL_FAMILY, buildPixelTypeface(), { weight: '100 900' });
  document.fonts.add(face);
  face.load().catch((err: unknown) => {
    console.warn('[ui] pixel typeface unavailable, using the system monospace fallback:', err);
  });
}
