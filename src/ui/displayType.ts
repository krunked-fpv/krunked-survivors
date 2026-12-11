/**
 * Original blackletter-flavored pixel display face: heavy 3px stems, slab bars, and stems that
 * end in dagger points. Lettering is painted into 1x canvases with a stepped metal ramp, then
 * scaled by whole CSS pixels, so headers read as struck metal and never blur.
 */

const DISPLAY_GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ['...XXX...', '..XXXXX..', '.XXX.XXX.', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXXXXXXXX', 'XXXXXXXXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', '.X.....X.'],
  B: ['XXXXXXX.', 'XXXXXXXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XX.', 'XXXXXX..', 'XXX..XX.', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXXXXXXX', '.XXXXXX.'],
  C: ['..XXXXX.', '.XXXXXXX', 'XXX...XX', 'XXX...X.', 'XXX.....', 'XXX.....', 'XXX.....', 'XXX.....', 'XXX...X.', 'XXX...XX', '.XXXXXXX', '..XXXXX.'],
  D: ['XXXXXX..', 'XXXXXXX.', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXXXXXX.', '.XXXXX..'],
  E: ['XXXXXXXX', 'XXXXXXXX', 'XXX...XX', 'XXX....X', 'XXX..X..', 'XXXXXX..', 'XXXXXX..', 'XXX..X..', 'XXX....X', 'XXX...XX', 'XXXXXXXX', '.XXXXXX.'],
  F: ['XXXXXXXX', 'XXXXXXXX', 'XXX...XX', 'XXX....X', 'XXX..X..', 'XXXXXX..', 'XXXXXX..', 'XXX..X..', 'XXX.....', 'XXX.....', 'XXX.....', '.X......'],
  G: ['..XXXXX.', '.XXXXXXX', 'XXX...XX', 'XXX...X.', 'XXX.....', 'XXX.XXXX', 'XXX.XXXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', '.XXXXXXX', '..XXXX.X'],
  H: ['.XX...XX.', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXXXXXXXX', 'XXXXXXXXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', '.X.....X.'],
  I: ['XXXXX', '.XXX.', '.XXX.', '.XXX.', '.XXX.', '.XXX.', '.XXX.', '.XXX.', '.XXX.', '.XXX.', 'XXXXX', '..X..'],
  J: ['...XXXXX', '.....XXX', '.....XXX', '.....XXX', '.....XXX', '.....XXX', '.....XXX', '.X...XXX', 'XX...XXX', 'XXX..XXX', 'XXXXXXX.', '.XXXXX..'],
  K: ['.XX...XXX', 'XXX..XXX.', 'XXX.XXX..', 'XXXXXX...', 'XXXXX....', 'XXXXX....', 'XXXXXX...', 'XXX.XXX..', 'XXX..XXX.', 'XXX..XXX.', 'XXX...XXX', '.X.....X.'],
  L: ['.XX.....', 'XXX.....', 'XXX.....', 'XXX.....', 'XXX.....', 'XXX.....', 'XXX.....', 'XXX....X', 'XXX...XX', 'XXX...XX', 'XXXXXXXX', 'XXXXXXX.'],
  M: ['.XX.....XX.', 'XXXX...XXXX', 'XXXXX.XXXXX', 'XXXXXXXXXXX', 'XXX.XXX.XXX', 'XXX.XXX.XXX', 'XXX..X..XXX', 'XXX.....XXX', 'XXX.....XXX', 'XXX.....XXX', 'XXX.....XXX', '.X.......X.'],
  N: ['.XX....XX.', 'XXXX...XXX', 'XXXXX..XXX', 'XXXXXX.XXX', 'XXX.XXXXXX', 'XXX..XXXXX', 'XXX...XXXX', 'XXX....XXX', 'XXX....XXX', 'XXX....XXX', 'XXX....XXX', '.X......X.'],
  O: ['..XXXXX..', '.XXXXXXX.', 'XXX...XXX', 'XXX...XXX', 'XXX.X.XXX', 'XXX.X.XXX', 'XXX.X.XXX', 'XXX.X.XXX', 'XXX...XXX', 'XXX...XXX', '.XXXXXXX.', '..XXXXX..'],
  P: ['XXXXXXX.', 'XXXXXXXX', 'XXX..XXX', 'XXX..XXX', 'XXX..XXX', 'XXXXXXXX', 'XXXXXXX.', 'XXX.....', 'XXX.....', 'XXX.....', 'XXX.....', '.X......'],
  Q: ['..XXXXX..', '.XXXXXXX.', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX.X.XXX', 'XXX.XXXXX', 'XXX..XXX.', '.XXXXXXXX', '..XXXX.XX'],
  R: ['XXXXXXX..', 'XXXXXXXX.', 'XXX..XXX.', 'XXX..XXX.', 'XXX..XXX.', 'XXXXXXX..', 'XXXXXX...', 'XXX.XXX..', 'XXX..XXX.', 'XXX..XXX.', 'XXX...XXX', '.X.....X.'],
  S: ['.XXXXXX.', 'XXXXXXXX', 'XXX...XX', 'XXX....X', 'XXXX....', '.XXXXXX.', '..XXXXXX', '....XXXX', 'X....XXX', 'XX...XXX', 'XXXXXXXX', '.XXXXXX.'],
  T: ['XXXXXXXXX', 'XXXXXXXXX', 'XX.XXX.XX', 'X..XXX..X', '...XXX...', '...XXX...', '...XXX...', '...XXX...', '...XXX...', '...XXX...', '...XXX...', '....X....'],
  U: ['.XX...XX.', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', '.XXXXXXX.', '..XXXXX..'],
  V: ['.XX...XX.', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', 'XXX...XXX', '.XXX.XXX.', '.XXX.XXX.', '..XXXXX..', '...XXX...', '....X....'],
  W: ['.XX.......XX.', 'XXX...X...XXX', 'XXX..XXX..XXX', 'XXX..XXX..XXX', 'XXX..XXX..XXX', 'XXX..XXX..XXX', 'XXX..XXX..XXX', 'XXX.XXXXX.XXX', 'XXXXXXXXXXXXX', '.XXXXX.XXXXX.', '..XXX...XXX..', '...X.....X...'],
  X: ['XXX...XXX', 'XXX...XXX', '.XXX.XXX.', '.XXX.XXX.', '..XXXXX..', '...XXX...', '...XXX...', '..XXXXX..', '.XXX.XXX.', '.XXX.XXX.', 'XXX...XXX', '.X.....X.'],
  Y: ['.XX...XX.', 'XXX...XXX', 'XXX...XXX', '.XXX.XXX.', '.XXX.XXX.', '..XXXXX..', '...XXX...', '...XXX...', '...XXX...', '...XXX...', '...XXX...', '....X....'],
  Z: ['XXXXXXXX', 'XXXXXXXX', 'XX...XXX', 'X...XXX.', '....XXX.', '...XXX..', '..XXX...', '.XXX....', '.XXX...X', 'XXX...XX', 'XXXXXXXX', 'XXXXXXXX'],
  '!': ['XXX', 'XXX', 'XXX', 'XXX', 'XXX', 'XXX', '.X.', '.X.', '...', '.X.', 'XXX', '.X.'],
};

const ROWS = 12;

export type DisplayMetal = 'brass' | 'bone' | 'crimson' | 'gold' | 'frost' | 'ink';

interface MetalStyle {
  /** Face color per band, top to bottom. */
  readonly ramp: readonly string[];
  /** Struck highlight along every upward-facing edge. */
  readonly edge: string;
  readonly side: string;
  readonly outline: string | null;
  /** Depth of the extruded side wall, in art pixels. */
  readonly depth: number;
}

const METALS: Readonly<Record<DisplayMetal, MetalStyle>> = {
  brass: { ramp: ['#ffdc94', '#ffc266', '#f0993f', '#c96c2b', '#92451f'], edge: '#fff4d2', side: '#4a1d16', outline: '#07080d', depth: 2 },
  bone: { ramp: ['#f4f1e8', '#e2dfdc', '#bfc2cf', '#8f96ae', '#626a88'], edge: '#ffffff', side: '#262b3d', outline: '#07080d', depth: 1 },
  crimson: { ramp: ['#ff8f76', '#f2594d', '#d1353b', '#9c1f30', '#651325'], edge: '#ffd3bd', side: '#310a15', outline: '#07080d', depth: 2 },
  gold: { ramp: ['#fff3b8', '#ffdf7c', '#ffc24d', '#e0912f', '#a85f22'], edge: '#ffffff', side: '#4d2712', outline: '#07080d', depth: 2 },
  frost: { ramp: ['#e0f6ff', '#b4e6f7', '#7ec8e3', '#4b93bd', '#326592'], edge: '#ffffff', side: '#132339', outline: '#07080d', depth: 2 },
  ink: { ramp: ['#3b170c', '#34140b', '#2d110a', '#260e09', '#1f0b08'], edge: '#1a0806', side: '#ffd999', outline: null, depth: 1 },
};

/** Paints one word; the canvas is sized in art pixels and scaled by `--ds` (CSS px per art px). */
function paintWord(word: string, metal: DisplayMetal): HTMLCanvasElement {
  const style = METALS[metal];
  const glyphs = [...word.toUpperCase()].map((ch) => DISPLAY_GLYPHS[ch]).filter((g) => g !== undefined);
  const pad = style.outline ? 1 : 0;
  const textW = glyphs.reduce((sum, g) => sum + g[0]!.length + 1, -1);
  const w = Math.max(1, textW + pad * 2);
  const h = ROWS + style.depth + pad * 2;

  const face = new Uint8Array(w * h);
  let penX = pad;
  for (const glyph of glyphs) {
    for (let row = 0; row < ROWS; row += 1) {
      const line = glyph[row]!;
      for (let col = 0; col < line.length; col += 1) {
        if (line[col] === 'X') face[(row + pad) * w + penX + col] = 1;
      }
    }
    penX += glyph[0]!.length + 1;
  }
  const isFace = (x: number, y: number): boolean => x >= 0 && x < w && y >= 0 && y < h && face[y * w + x] === 1;
  const isSolid = (x: number, y: number): boolean => {
    for (let d = 0; d <= style.depth; d += 1) {
      if (isFace(x, y - d)) return true;
    }
    return false;
  };

  const canvas = document.createElement('canvas');
  canvas.className = 'pixel-art dt-word';
  canvas.width = w;
  canvas.height = h;
  canvas.style.setProperty('--w', String(w));
  canvas.style.setProperty('--h', String(h));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let color: string | null = null;
      if (isFace(x, y)) {
        const row = y - pad;
        // Sparse hash flecks push a pixel one band darker: worn, hand-struck metal
        const fleck = row > 2 && (x * 37 + y * 101 + x * y * 7) % 13 === 0 ? 1 : 0;
        const band = Math.min(style.ramp.length - 1, Math.floor((row / ROWS) * style.ramp.length) + fleck);
        color = isFace(x, y - 1) ? style.ramp[band]! : style.edge;
        if (row > ROWS / 2 && !isFace(x, y - 1)) color = style.ramp[Math.max(0, band - 1)]!;
      } else if (isSolid(x, y)) {
        color = style.side;
      } else if (style.outline) {
        outer: for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (isSolid(x + dx, y + dy)) {
              color = style.outline;
              break outer;
            }
          }
        }
      }
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  return canvas;
}

/** Fills `host` with display lettering, one canvas per word so long headers wrap on phones. */
export function setDisplayText(host: HTMLElement, text: string, metal: DisplayMetal): void {
  host.textContent = '';
  host.classList.add('dt');
  const label = document.createElement('span');
  label.className = 'sr-only';
  label.textContent = text;
  host.append(label, ...text.split(' ').map((word) => {
    const canvas = paintWord(word, metal);
    canvas.setAttribute('aria-hidden', 'true');
    return canvas;
  }));
}
