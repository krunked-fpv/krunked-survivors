/**
 * Gothic-arcade chrome baked at runtime from code: stepped-chamfer iron and brass 9-slice frames,
 * obsidian masonry, dithered vignettes, and small ornaments. Everything is authored on the 1x art
 * grid and shown at 2 CSS px per art pixel, matching the arena at 1280x720.
 */

const ART_PX_CSS = 2;
/** Frames bake oversized so a browser that ignores `pixelated` on border images still looks crisp. */
const BAKE = 4;

const INK = '#07080d';
const IRON = '#59617e';
const BRASS = '#c98a3a';

type Rgb = readonly [number, number, number];

function parseHex(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Blends `a` toward `b` by `t`. */
function mix(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  const hex = ca.map((v, i) => Math.round(v + (cb[i]! - v) * t).toString(16).padStart(2, '0'));
  return `#${hex.join('')}`;
}

function alpha(hex: string, a: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function createArt(w: number, h: number, scale: number, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(scale, scale);
    paint(ctx);
  }
  return canvas;
}

/** One art pixel of frame, lit from the top left. */
interface Ring {
  readonly lit: string;
  readonly shade: string;
}

interface FrameSpec {
  /** Border thickness in art pixels; must cover every ring and the chamfer. */
  readonly slice: number;
  /** Corner cut in art pixels, stepped one pixel at a time. */
  readonly chamfer: number;
  readonly rings: readonly Ring[];
  /** Paints inside the rings, out to the padding box. */
  readonly fill: string;
  /** Rivet center, in art pixels from each corner. */
  readonly rivet?: { readonly at: number; readonly color: string };
}

const flat = (color: string): Ring => ({ lit: color, shade: color });
const bevel = (color: string, lift = 0.4, drop = 0.6): Ring => ({ lit: mix(color, '#ffffff', lift), shade: mix(color, INK, drop) });

function bakeFrame(spec: FrameSpec): string {
  const size = spec.slice * 2 + 2;
  const canvas = createArt(size, size, BAKE, (ctx) => {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const fromRight = size - 1 - x;
        const fromBottom = size - 1 - y;
        const cx = Math.min(x, fromRight);
        const cy = Math.min(y, fromBottom);
        const ring = Math.min(cx, cy, cx + cy - spec.chamfer);
        if (ring < 0) continue;
        const edge = spec.rings[ring];
        ctx.fillStyle = edge ? (Math.min(x, y) < Math.min(fromRight, fromBottom) ? edge.lit : edge.shade) : spec.fill;
        ctx.fillRect(x, y, 1, 1);
      }
    }
    const { rivet } = spec;
    if (rivet) {
      for (const rx of [rivet.at, size - 1 - rivet.at]) {
        for (const ry of [rivet.at, size - 1 - rivet.at]) {
          ctx.fillStyle = INK;
          ctx.fillRect(rx - 2, ry - 1, 5, 3);
          ctx.fillRect(rx - 1, ry - 2, 3, 5);
          ctx.fillStyle = rivet.color;
          ctx.fillRect(rx - 1, ry - 1, 3, 3);
          ctx.fillStyle = mix(rivet.color, '#ffffff', 0.6);
          ctx.fillRect(rx - 1, ry - 1, 2, 1);
          ctx.fillStyle = mix(rivet.color, INK, 0.5);
          ctx.fillRect(rx, ry + 1, 2, 1);
        }
      }
    }
  });
  return `url("${canvas.toDataURL()}") ${spec.slice * BAKE} / ${spec.slice * ART_PX_CSS}px stretch`;
}

const frameCache = new Map<string, string>();

function cachedFrame(key: string, spec: () => FrameSpec): string {
  let value = frameCache.get(key);
  if (value === undefined) {
    value = bakeFrame(spec());
    frameCache.set(key, value);
  }
  return value;
}

/** Selectable card frame. Hot frames gain a stepped two-pixel halo instead of a soft glow. */
function cardFrame(accent: string, hot: boolean): string {
  return cachedFrame(`card:${accent}:${hot}`, () => ({
    slice: 7,
    chamfer: 5,
    rings: [
      flat(hot ? alpha(accent, 0.28) : 'rgba(0, 0, 0, 0)'),
      flat(hot ? alpha(accent, 0.6) : 'rgba(0, 0, 0, 0)'),
      flat(INK),
      hot ? bevel(accent, 0.5, 0.35) : bevel(IRON, 0.15, 0.5),
      hot ? bevel(accent, 0.1, 0.65) : bevel(mix(IRON, INK, 0.45), 0.05, 0.5),
      flat(INK),
    ],
    fill: '#12141f',
  }));
}

function buttonFrame(metal: string, face: string, pressed: boolean): string {
  const edge = bevel(metal, 0.55, 0.45);
  return cachedFrame(`btn:${metal}:${pressed}`, () => ({
    slice: 5,
    chamfer: 3,
    rings: [flat(INK), pressed ? { lit: edge.shade, shade: edge.lit } : edge, bevel(metal, 0.1, 0.35)],
    fill: face,
  }));
}

function panelFrame(): string {
  return cachedFrame('panel', () => ({
    slice: 11,
    chamfer: 6,
    rings: [
      flat(INK),
      bevel(IRON, 0.35, 0.45),
      bevel(mix(IRON, INK, 0.35), 0.08, 0.35),
      bevel(mix(IRON, INK, 0.5), 0.02, 0.35),
      flat(INK),
      bevel(BRASS, 0.45, 0.4),
      flat(INK),
    ],
    fill: '#14161f',
    rivet: { at: 6, color: BRASS },
  }));
}

/** Recessed socket: shading flips so the cut reads as carved into the stone. */
function wellFrame(accent: string): string {
  return cachedFrame(`well:${accent}`, () => ({
    slice: 4,
    chamfer: 2,
    rings: [flat(INK), { lit: mix(accent, INK, 0.62), shade: mix(accent, '#ffffff', 0.08) }, flat(INK)],
    fill: '#0a0b12',
  }));
}

/** Points an element's `--frame`, `--frame-hot`, and `--well` at accent-tinted chrome. */
export function tintChrome(el: HTMLElement, accent: string): void {
  el.style.setProperty('--accent', accent);
  el.style.setProperty('--frame-hot', cardFrame(accent, true));
  el.style.setProperty('--well', wellFrame(accent));
}

function hash2(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return (n ^ (n >>> 16)) >>> 0;
}

/** 32x32 seamless obsidian ashlar: staggered blocks, chiselled seams, sparse glints. */
function bakeStone(base: string): string {
  const canvas = createArt(32, 32, ART_PX_CSS, (ctx) => {
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        const course = y >> 4;
        const bx = (x + course * 16) % 32;
        const block = hash2(course, bx >> 5) % 3;
        const roll = hash2(x, y) % 100;
        const row = y % 16;
        let tone = 0.03 + block * 0.012 + (roll < 9 ? 0.035 : roll > 93 ? -0.06 : 0);
        if (row === 0 || bx === 0) tone = -0.45;
        else if (row === 1 || bx === 1) tone = 0.09;
        ctx.fillStyle = tone >= 0 ? mix(base, '#8f97b8', tone) : mix(base, INK, -tone);
        ctx.fillRect(x, y, 1, 1);
      }
    }
  });
  return `url("${canvas.toDataURL()}")`;
}

const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

/** Ordered-dither vignette: the dark edge breaks into arcade pixels instead of a smooth gradient. */
export function bakeVignette(cssWidth: number, cssHeight: number, color: string, centerAlpha: number, edgeAlpha: number): string {
  const cell = 4;
  const w = Math.max(1, Math.ceil(cssWidth / cell));
  const h = Math.max(1, Math.ceil(cssHeight / cell));
  const [r, g, b] = parseHex(color);
  const levels = 5;
  const canvas = createArt(w, h, 1, (ctx) => {
    const image = ctx.createImageData(w, h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const nx = (x / w - 0.5) * 2;
        const ny = (y / h - 0.46) * 2;
        const dist = Math.min(1, Math.max(0, (Math.hypot(nx, ny) - 0.35) / 0.85));
        const dithered = Math.floor(dist * levels + (BAYER_4[(y & 3) * 4 + (x & 3)]! + 0.5) / 16) / levels;
        const i = (y * w + x) * 4;
        image.data[i] = r;
        image.data[i + 1] = g;
        image.data[i + 2] = b;
        image.data[i + 3] = Math.round(255 * (centerAlpha + (edgeAlpha - centerAlpha) * Math.min(1, dithered)));
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  return `url("${canvas.toDataURL()}")`;
}

const SKULL = [
  '..XXXXXXX..',
  '.XXXXXXXXX.',
  'XXXXXXXXXXX',
  'XXXXXXXXXXX',
  'X...XXX...X',
  'X.o.XXX.o.X',
  'X...XXX...X',
  'XXXXX.XXXXX',
  '.XXX...XXX.',
  '..XXXXXXX..',
  '..X.X.X.X..',
  '..X.X.X.X..',
];

/** Small bone skull used for kills, boss crests, and the title ornament. */
export function createSkull(eye = '#e05a4f'): HTMLCanvasElement {
  const w = SKULL[0]!.length;
  const canvas = createArt(w + 2, SKULL.length + 2, 1, (ctx) => {
    ctx.fillStyle = INK;
    SKULL.forEach((line, y) => {
      for (let x = 0; x < w; x += 1) {
        if (line[x] !== '.' || (y > 2 && y < 9)) ctx.fillRect(x, y, 3, 3);
      }
    });
    SKULL.forEach((line, y) => {
      for (let x = 0; x < w; x += 1) {
        const ch = line[x];
        if (ch === '.') continue;
        ctx.fillStyle = ch === 'o' ? eye : y < 2 ? '#ffffff' : y < 8 ? '#e2dfdc' : '#a5a9bd';
        ctx.fillRect(x + 1, y + 1, 1, 1);
      }
    });
  });
  canvas.className = 'pixel-art k-skull';
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

/** Tapering brass spear rule; pair two around a skull for the crest. */
export function createSpearRule(flip: boolean): HTMLCanvasElement {
  const w = 96;
  const canvas = createArt(w, 7, 1, (ctx) => {
    if (flip) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.fillStyle = INK;
    ctx.fillRect(4, 2, w - 4, 3);
    ctx.fillRect(w - 14, 0, 9, 7);
    ctx.fillStyle = BRASS;
    ctx.fillRect(6, 3, w - 6, 1);
    ctx.fillStyle = '#ffd78a';
    ctx.fillRect(w / 2, 3, w / 2, 1);
    ctx.fillRect(w - 10, 1, 1, 5);
    ctx.fillRect(w - 12, 3, 5, 1);
    ctx.fillRect(w - 11, 2, 3, 3);
    ctx.fillStyle = '#7a4a1e';
    ctx.fillRect(w - 10, 5, 1, 1);
    ctx.fillRect(0, 3, 6, 1);
  });
  canvas.className = 'pixel-art k-spear';
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

/** Publishes the shared chrome as CSS variables. Call once at boot, before any menu renders. */
export function installChrome(root: HTMLElement = document.documentElement): void {
  const vars: Readonly<Record<string, string>> = {
    '--fr-panel': panelFrame(),
    '--frame': cardFrame(IRON, false),
    '--frame-hot': cardFrame('#f4a259', true),
    '--well': wellFrame(IRON),
    '--btn-brass': buttonFrame('#d98c3c', '#f0a34a', false),
    '--btn-brass-down': buttonFrame('#d98c3c', '#f0a34a', true),
    '--btn-iron': buttonFrame('#4d5573', '#232738', false),
    '--btn-iron-down': buttonFrame('#4d5573', '#232738', true),
    '--tex-stone': bakeStone('#14161f'),
  };
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
}
