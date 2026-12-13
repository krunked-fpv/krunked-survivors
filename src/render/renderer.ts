import {
  BASE_HERO_STATS,
  DISPLAY_CONTRACT,
  PALETTE,
  hasSprite,
  lerpTransform,
  type AtlasCategory,
} from '../contracts/index.ts';
import { drawAtlasSprite, getPassiveIconKey, type LoadedAtlas, type SpriteVariant } from '../assets/atlas.ts';
import {
  FREEZE_CLOCK_DURATION_SEC,
  REVIVAL_FLASH_SEC,
  ROSARY_FLASH_SEC,
  WALKABLE_TILE_SIZE,
  computeEffectiveWeaponAreaMul,
  getBiomeById,
  getHeroById,
  hashCoords2D,
  isWalkableTileCell,
  pickBiomeTileKey,
  resolveSlotCurve,
  type ActiveSpikeWaveState,
  type BiomeDefinition,
  type DamageNumberEntity,
  type DamageNumberTier,
  type EnemyEntity,
  type ProjectileEntity,
  type ProjectileKind,
  type SimState,
  type SpikeWaveEventKind,
} from '../sim/index.ts';
import { drawPixelText, measurePixelText } from './pixelFont.ts';
import {
  drawBiomeForegroundAtmosphere,
  drawBiomeGroundAtmosphere,
  drawBoltGlowAndMuzzle,
  drawBossGroundPresence,
  drawChestBeaconBack,
  drawChestBeaconFront,
  drawCinderAmbientSpill,
  drawEnemyHitStarburst,
  drawFreezeClockBorder,
  drawFrozenCrystalGlints,
  drawGemFloorGlint,
  drawGemSpecularTwinkle,
  drawHexHazardBurst,
  drawHexHazardGround,
  drawNearestShrineBeacon,
  drawOffscreenChestBeacons,
  drawPickupSpecularTwinkle,
  drawPlayerHurtVignette,
  drawPlayerLanternPool,
  drawPropLightPool,
  drawPropUpperGlowAndMotes,
  drawRevivalAura,
  drawRunicShrineGround,
  drawRunicShrineUpper,
  drawSparkleGlint,
  drawSpinningWeaponGlint,
  drawStormStrikeFlash,
  drawVanguardGroundRing,
  drawWhipCastFlash,
  syncHoneyVfxFrame,
} from './honeyVfx.ts';
import { HUD_COMPACT_WIDTH, HUD_EDGE_LOGICAL, HUD_TOP_LOGICAL, type AdaptiveViewportMetrics } from './viewport.ts';

const TILE = WALKABLE_TILE_SIZE;
const GOLDEN_ANGLE = 2.399963229728653;
const FROST_CLUSTER_DX = 118;
const FROST_CLUSTER_DY = 86;
const placedDamageIdSet = new Set<number>();

/** Snaps a logical coordinate strictly onto the integer display-scaled backing grid (zero mixels). */
export function quantizeToBackingGrid(value: number, backingScale: number): number {
  const q = Number.isFinite(backingScale) && backingScale > 1 ? Math.round(backingScale) : 1;
  return Math.round(value * q) / q;
}

export interface InterpolatedRenderCoord {
  readonly x: number;
  readonly y: number;
  readonly backingX: number;
  readonly backingY: number;
  readonly screenX: number;
  readonly screenY: number;
}

export interface RenderInterpolationSnapshot {
  readonly tick: number;
  readonly alpha: number;
  readonly backingScale: number;
  readonly player: InterpolatedRenderCoord;
  readonly camera: {
    readonly x: number;
    readonly y: number;
    readonly backingX: number;
    readonly backingY: number;
  };
  readonly projectiles: readonly (InterpolatedRenderCoord & {
    readonly id: number;
    readonly kind: ProjectileKind;
  })[];
}

export interface PlacedDamageNumber {
  readonly id: number;
  readonly entityId: number;
  readonly isStatus: boolean;
  readonly text: string;
  readonly tier: DamageNumberTier;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly alpha: number;
  readonly outlineAlpha: number;
}

/** Crisp stepped pixel oval contact shadow glued to the actor's backing-grid foot anchor. */
function drawContactShadow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  backingScale = 1,
): void {
  const x = quantizeToBackingGrid(cx, backingScale);
  const y = quantizeToBackingGrid(cy, backingScale);
  const w = Math.max(4, Math.round(rx));
  const h = Math.max(2, Math.round(ry));
  ctx.fillStyle = 'rgba(7, 9, 16, 0.56)';
  ctx.fillRect(x - w, y - Math.floor(h / 2), w * 2, Math.max(1, h));
  if (w >= 5) {
    ctx.fillRect(x - (w - 2), y - Math.floor(h / 2) - 1, (w - 2) * 2, 1);
    ctx.fillRect(x - (w - 2), y + Math.ceil(h / 2), (w - 2) * 2, 1);
  }
}

/** Crisp integer pixel-stepped warm lantern floor pool (zero soft blur circles). */
function drawSteppedLightPatch(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  alpha: number,
): void {
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.fillStyle = color;
  const x0 = Math.round(cx);
  const y0 = Math.round(cy);
  for (let dy = -ry; dy <= ry; dy += 2) {
    const t = dy / Math.max(1, ry);
    const span = Math.floor(rx * Math.sqrt(Math.max(0, 1 - t * t)));
    if (span >= 2) {
      const snappedSpan = span - (span % 2);
      ctx.fillRect(x0 - snappedSpan, y0 + dy, snappedSpan * 2, 2);
    }
  }
  ctx.globalAlpha = prev;
}

/** Midpoint integer-pixel elliptical ring stroke for crisp retro expanding pulses. */
function drawPixelRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  alpha: number,
  thickness = 1,
  dashed = false,
): void {
  const r = Math.round(radius);
  if (r < 2) return;
  const x0 = Math.round(cx);
  const y0 = Math.round(cy);
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.fillStyle = color;
  const steps = Math.max(16, r * 4);
  for (let i = 0; i < steps; i += 1) {
    if (dashed && Math.floor(i / 3) % 2 === 1) continue;
    const ang = (Math.PI * 2 * i) / steps;
    const px = x0 + Math.round(Math.cos(ang) * r);
    const py = y0 + Math.round(Math.sin(ang) * r * 0.78);
    ctx.fillRect(px, py, thickness, thickness);
  }
  ctx.globalAlpha = prev;
}

function drawPanelPatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  borderColor: string = PALETTE.hudBorder,
  bgColor = 'rgba(14, 16, 26, 0.88)',
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  ctx.fillStyle = '#070910';
  ctx.fillRect(rx, ry + 1, rw, rh);
  ctx.fillStyle = bgColor;
  ctx.fillRect(rx, ry, rw, rh);
  ctx.fillStyle = borderColor;
  ctx.fillRect(rx, ry, rw, 1);
  ctx.fillRect(rx, ry + rh - 1, rw, 1);
  ctx.fillRect(rx, ry, 1, rh);
  ctx.fillRect(rx + rw - 1, ry, 1, rh);
}

function drawMicroSkull(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = PALETTE.textPrimary;
  ctx.fillRect(x + 1, y, 4, 4);
  ctx.fillRect(x, y + 1, 6, 2);
  ctx.fillRect(x + 2, y + 4, 2, 1);
  ctx.fillStyle = '#0e101a';
  ctx.fillRect(x + 1, y + 2, 1, 1);
  ctx.fillRect(x + 4, y + 2, 1, 1);
}

function drawMicroCoin(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = PALETTE.accentAmberDeep;
  ctx.fillRect(x + 1, y, 3, 5);
  ctx.fillRect(x, y + 1, 5, 3);
  ctx.fillStyle = PALETTE.accentAmber;
  ctx.fillRect(x + 1, y + 1, 3, 3);
  ctx.fillStyle = PALETTE.accentAmberBright;
  ctx.fillRect(x + 1, y + 1, 1, 2);
}

function drawMicroFrost(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = '#4ea8b8';
  ctx.fillRect(x + 2, y, 1, 5);
  ctx.fillRect(x, y + 2, 5, 1);
  ctx.fillStyle = PALETTE.accentFrost;
  ctx.fillRect(x + 1, y + 1, 3, 3);
  ctx.fillStyle = '#eef0f7';
  ctx.fillRect(x + 2, y + 2, 1, 1);
}

function drawGroundFloor(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedAtlas,
  biome: BiomeDefinition,
  camX: number,
  camY: number,
  viewW: number,
  viewH: number,
  backingScale: number,
): void {
  ctx.fillStyle = biome.bgDeep;
  ctx.fillRect(0, 0, viewW, viewH);

  const qCamX = quantizeToBackingGrid(camX, backingScale);
  const qCamY = quantizeToBackingGrid(camY, backingScale);
  const startTx = Math.floor(qCamX / TILE) - 1;
  const startTy = Math.floor(qCamY / TILE) - 1;
  const endTx = startTx + Math.ceil(viewW / TILE) + 2;
  const endTy = startTy + Math.ceil(viewH / TILE) + 2;

  for (let ty = startTy; ty <= endTy; ty += 1) {
    const sy = ty * TILE - qCamY;
    for (let tx = startTx; tx <= endTx; tx += 1) {
      const sx = tx * TILE - qCamX;
      const h = hashCoords2D(tx, ty, 4099);
      const key = pickBiomeTileKey(biome.id, tx, ty, h);
      if (!drawAtlasSprite(ctx, atlas, key, 'tile', sx, sy, { variant: biome.tileVariant, backingScale })) {
        const checker = ((tx + ty) & 1) === 0;
        ctx.fillStyle = checker ? biome.tileFallbackPrimary : biome.tileFallbackSecondary;
        ctx.fillRect(sx, sy, TILE, TILE);
      }

      if (biome.id === 'ashwood_courtyard') {
        if (Math.abs(tx) === 1 || Math.abs(ty) === 1) {
          ctx.fillStyle = biome.curbRgba;
          if (tx === -1) ctx.fillRect(sx, sy, 1, TILE);
          if (tx === 1) ctx.fillRect(sx + TILE - 1, sy, 1, TILE);
          if (ty === -1) ctx.fillRect(sx, sy, TILE, 1);
          if (ty === 1) ctx.fillRect(sx, sy + TILE - 1, TILE, 1);
        }
      } else if (biome.id === 'ember_sanctum') {
        // Oxidized copper-teal sanctuary border seams + bronze accent rivets
        if (ty === -2) {
          ctx.fillStyle = 'rgba(204, 118, 56, 0.36)';
          ctx.fillRect(sx, sy, TILE, 1);
          ctx.fillStyle = biome.curbRgba;
          ctx.fillRect(sx, sy + 2, TILE, 1);
        } else if (ty === 2) {
          ctx.fillStyle = 'rgba(204, 118, 56, 0.36)';
          ctx.fillRect(sx, sy + TILE - 1, TILE, 1);
          ctx.fillStyle = biome.curbRgba;
          ctx.fillRect(sx, sy + TILE - 3, TILE, 1);
        }
        if (Math.abs(tx) % 4 === 0 && ty === 0) {
          ctx.fillStyle = 'rgba(232, 122, 61, 0.32)';
          ctx.fillRect(sx + 6, sy + 7, 4, 2);
          ctx.fillRect(sx + 7, sy + 6, 2, 4);
        }
      } else {
        // Dusk Iron Moor subtle cobble road edge and wind-blown rust leaf pixels
        const laneCenter = Math.round(Math.sin(tx * 0.22) * 1.4);
        if (ty === laneCenter - 1) {
          ctx.fillStyle = biome.curbRgba;
          ctx.fillRect(sx, sy, TILE, 1);
        } else if (ty === laneCenter + 1) {
          ctx.fillStyle = biome.curbRgba;
          ctx.fillRect(sx, sy + TILE - 1, TILE, 1);
        }
        const leafRoll = h % 19;
        if (leafRoll === 0 || leafRoll === 7) {
          const lx = (h >> 3) % 12;
          const ly = (h >> 7) % 12;
          ctx.fillStyle = leafRoll === 0 ? '#b65438' : '#8d412d';
          ctx.fillRect(sx + lx + 2, sy + ly + 2, 2, 1);
        }
      }
    }
  }
}

/**
 * Renders Cinder Trail / Inferno Wake as organic, staggered pixel-stepped flame clusters
 * over a phase-perturbed coal puddle, clipped strictly to unobstructed walkable `16x16` tiles.
 */
function drawWalkableCinderZone(
  ctx: CanvasRenderingContext2D,
  state: Readonly<SimState>,
  pr: ProjectileEntity,
  alpha: number,
  camX: number,
  camY: number,
  viewW: number,
  viewH: number,
  backingScale: number,
): void {
  const pos = lerpTransform(pr, alpha, false);
  const qCamX = quantizeToBackingGrid(camX, backingScale);
  const qCamY = quantizeToBackingGrid(camY, backingScale);
  const cx = quantizeToBackingGrid(pos.x - qCamX, backingScale);
  const cy = quantizeToBackingGrid(pos.y - qCamY, backingScale);
  const r = pr.radius;
  const ry = Math.max(10, Math.round(r * 0.74));
  if (cx + r + 10 < 0 || cx - r - 10 > viewW || cy + ry + 10 < 0 || cy - ry - 12 > viewH) {
    return;
  }

  const minTx = Math.floor((pos.x - r - 4) / TILE);
  const maxTx = Math.floor((pos.x + r + 4) / TILE);
  const minTy = Math.floor((pos.y - ry - 10) / TILE);
  const maxTy = Math.floor((pos.y + ry + 4) / TILE);

  ctx.save();
  ctx.beginPath();
  let walkableCount = 0;
  for (let ty = minTy; ty <= maxTy; ty += 1) {
    const sy = ty * TILE - qCamY;
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      if (!isWalkableTileCell(state.props, tx, ty)) continue;
      ctx.rect(tx * TILE - qCamX, sy, TILE, TILE);
      walkableCount += 1;
    }
  }
  if (walkableCount === 0) {
    ctx.restore();
    return;
  }
  ctx.clip();

  const interpAge = pr.ageSec + (alpha - 1) * DISPLAY_CONTRACT.fixedTickDtSec;
  const lifeLeft = Math.max(0, 1 - Math.max(0, interpAge) / Math.max(0.01, pr.lifetimeSec));
  const fadeIn = Math.min(1, pr.ageSec / 0.14);
  const alphaFade = fadeIn * (lifeLeft < 0.24 ? lifeLeft / 0.24 : 1);
  const seedHash = hashCoords2D(pr.id, pr.evolved ? 97 : 41, 1337);
  const seedPhase = (seedHash % 360) * (Math.PI / 180);
  const animStep = Math.floor(state.tick / 5);
  const prevAlpha = ctx.globalAlpha;

  // 1. Irregular organic phase-modulated pixel-stepped charred scorch & ember bed
  const drawOrganicBed = (
    scaleX: number,
    scaleY: number,
    wobblePhase: number,
    wobbleAmp: number,
    color: string,
    bedAlpha: number,
  ): void => {
    const rxBed = Math.max(4, Math.round(r * scaleX));
    const ryBed = Math.max(3, Math.round(ry * scaleY));
    ctx.globalAlpha = prevAlpha * alphaFade * bedAlpha;
    ctx.fillStyle = color;
    for (let dy = -ryBed; dy <= ryBed; dy += 2) {
      const ny = dy / Math.max(1, ryBed);
      const baseHalf = rxBed * Math.sqrt(Math.max(0, 1 - ny * ny));
      if (baseHalf < 2) continue;
      const leftMod =
        1 +
        Math.sin(ny * 3.7 + wobblePhase) * wobbleAmp +
        Math.cos(ny * 6.5 - wobblePhase * 1.4) * (wobbleAmp * 0.55);
      const rightMod =
        1 +
        Math.sin(ny * 4.1 - wobblePhase * 1.2 + 1.3) * wobbleAmp +
        Math.cos(ny * 7.1 + wobblePhase * 0.9) * (wobbleAmp * 0.5);
      const shift = Math.round(Math.sin(ny * 2.9 + seedPhase) * 2);
      const leftSpan = Math.max(1, Math.round((baseHalf * leftMod) / 2) * 2);
      const rightSpan = Math.max(1, Math.round((baseHalf * rightMod) / 2) * 2);
      ctx.fillRect(cx + shift - leftSpan, cy + dy, leftSpan + rightSpan, 2);
    }
  };

  drawOrganicBed(1.02, 1.0, seedPhase, 0.2, '#2a0e12', 0.34);
  drawOrganicBed(0.84, 0.82, seedPhase + 1.1, 0.22, pr.evolved ? '#a93424' : '#8f261f', 0.48);
  drawOrganicBed(0.6, 0.58, seedPhase + 2.4 + (animStep & 1) * 0.12, 0.24, pr.evolved ? PALETTE.accentAmberDeep : '#c84727', 0.58);

  // 2. Staggered glowing coal veins & cracked ember flecks scattered non-uniformly
  const fleckCount = Math.max(6, Math.min(16, Math.round(r * 0.38)));
  ctx.globalAlpha = prevAlpha * alphaFade * 0.68;
  for (let i = 0; i < fleckCount; i += 1) {
    const h = hashCoords2D(pr.id, i, 613);
    const frac = Math.sqrt((i + 0.45) / fleckCount);
    const ang = seedPhase + i * GOLDEN_ANGLE + ((h % 11) - 5) * 0.04;
    const fx = Math.round(Math.cos(ang) * r * frac * 0.78);
    const fy = Math.round(Math.sin(ang) * ry * frac * 0.76);
    const fw = 2 + (h % 3);
    const flickerOn = ((animStep + h) & 3) !== 0;
    ctx.fillStyle = flickerOn ? (pr.evolved ? PALETTE.accentAmber : '#df5d31') : '#6e1d1a';
    ctx.fillRect(cx + fx - 1, cy + fy, fw, (h & 4) === 0 ? 1 : 2);
  }

  // 3. Golden-angle staggered organic pixel flame clusters (sorted back-to-front by Y)
  const clusterCount = Math.max(8, Math.min(20, Math.round(r * 0.44)));
  const clusters: { lx: number; ly: number; core: boolean; h: number }[] = [];
  for (let i = 0; i < clusterCount; i += 1) {
    const h = hashCoords2D(pr.id, i, 991);
    const frac = Math.sqrt((i + 0.3) / clusterCount);
    const ang = seedPhase * 0.7 + i * GOLDEN_ANGLE + ((h % 13) - 6) * 0.05;
    const edgeWobble = 0.82 + (h % 5) * 0.055;
    clusters.push({
      lx: Math.round(Math.cos(ang) * r * frac * edgeWobble),
      ly: Math.round(Math.sin(ang) * ry * frac * edgeWobble),
      core: frac < 0.56,
      h,
    });
  }
  clusters.sort((a, b) => a.ly - b.ly);

  ctx.globalAlpha = prevAlpha * alphaFade * 0.94;
  for (let i = 0; i < clusters.length; i += 1) {
    const cl = clusters[i]!;
    const speedDiv = (cl.h & 1) === 0 ? 5 : 6;
    const phase = (Math.floor(state.tick / speedDiv) + cl.h) & 3;
    const baseHeight = cl.core ? 6 : 4;
    const fh = baseHeight + (phase === 1 ? 3 : phase === 2 ? 2 : phase === 0 ? 1 : 0);
    const sway = phase === 1 ? 1 : phase === 3 ? -1 : 0;
    const bx = cx + cl.lx;
    const by = cy + cl.ly;

    // Rounded organic flame seat (4px core / 3px outer tapering cleanly upward)
    const baseW = cl.core ? 4 : 3;
    ctx.fillStyle = pr.evolved ? PALETTE.accentEmber : '#d94e2a';
    ctx.fillRect(bx - Math.floor(baseW / 2), by - 2, baseW, 3);
    if (cl.core && (cl.h & 2) === 0) {
      const side = (cl.h & 4) === 0 ? -2 : 2;
      ctx.fillRect(bx + side, by - 4 + (phase & 1), 2, 3);
    }

    // Mid tapered tongue
    ctx.fillStyle = PALETTE.accentAmber;
    ctx.fillRect(bx - 1, by - Math.max(3, fh - 2), 2, Math.max(2, fh - 2));
    ctx.fillRect(bx + sway, by - fh, 1, 2);

    // Incandescent core pixel
    ctx.fillStyle = pr.evolved ? PALETTE.accentFrost : PALETTE.accentAmberBright;
    ctx.fillRect(bx, by - Math.max(2, Math.floor(fh * 0.45)), cl.core ? 2 : 1, cl.core ? 2 : 1);

    // Detached rising 1px ember spark at peak flicker phase
    if (phase === 1 || (cl.core && phase === 2)) {
      ctx.fillStyle = pr.evolved ? PALETTE.accentAmberBright : PALETTE.accentAmber;
      ctx.fillRect(bx + sway, by - fh - 2 - (phase === 1 ? 1 : 0), 1, 1);
    }
  }

  ctx.globalAlpha = prevAlpha;
  ctx.restore();
}

/** Persistent rotating pixel rune ring while Ward Aura / Sanctum Pulse is equipped. */
function drawPersistentWardAura(
  ctx: CanvasRenderingContext2D,
  state: Readonly<SimState>,
  psx: number,
  psy: number,
): void {
  const slot = state.player.weapons.find((w) => w.weaponId === 'ward_aura');
  if (!slot) return;
  const evo = slot.evolvedId !== null;
  const { stats } = resolveSlotCurve(slot);
  const area = computeEffectiveWeaponAreaMul(stats.areaMul, state.player.areaMul);
  const baseRadius = Math.round(36 * Math.min(2.6, Math.sqrt(area) * 1.12));
  const pulseProj = state.projectiles.find((p) => p.kind === 'ward_ring');
  const pulseBoost = pulseProj ? Math.round((1 - pulseProj.ageSec / Math.max(0.01, pulseProj.lifetimeSec)) * 3) : 0;
  const breathe = (state.tick & 16) === 0 ? 0 : 1;
  const radius = baseRadius + pulseBoost + breathe;
  const ringColor = evo ? PALETTE.accentAmberBright : PALETTE.accentAmber;

  drawSteppedLightPatch(
    ctx,
    psx,
    psy,
    radius,
    Math.round(radius * 0.78),
    evo ? PALETTE.accentAmberBright : PALETTE.accentArcane,
    pulseProj ? 0.14 : 0.065,
  );
  drawPixelRing(ctx, psx, psy, radius, ringColor, pulseProj ? 0.82 : 0.42, 1, false);
  drawPixelRing(ctx, psx, psy, Math.max(8, radius - 5), evo ? PALETTE.accentEmber : PALETTE.accentFrost, pulseProj ? 0.55 : 0.24, 1, true);

  // 8 crisp orbiting rune diamonds snapped strictly to integer pixels
  const prevA = ctx.globalAlpha;
  ctx.globalAlpha = prevA * (pulseProj ? 0.92 : 0.62);
  const rot = state.elapsedSec * (evo ? 1.55 : 0.95);
  const glyphCount = evo ? 12 : 8;
  for (let i = 0; i < glyphCount; i += 1) {
    const ang = rot + (Math.PI * 2 * i) / glyphCount;
    const gx = Math.round(psx + Math.cos(ang) * (radius - 2));
    const gy = Math.round(psy + Math.sin(ang) * (radius - 2) * 0.78);
    ctx.fillStyle = i % 2 === 0 ? ringColor : PALETTE.textPrimary;
    ctx.fillRect(gx - 1, gy, 3, 1);
    ctx.fillRect(gx, gy - 1, 1, 3);
  }
  ctx.globalAlpha = prevA;
}

function drawProjectile(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedAtlas,
  p: ProjectileEntity,
  qCamX: number,
  qCamY: number,
  alpha: number,
  viewW: number,
  viewH: number,
  backingScale: number,
): InterpolatedRenderCoord & { readonly id: number; readonly kind: ProjectileKind } {
  const pos = lerpTransform(p, alpha, false);
  const sx = quantizeToBackingGrid(pos.x - qCamX, backingScale);
  const sy = quantizeToBackingGrid(pos.y - qCamY, backingScale);
  const coord = {
    id: p.id,
    kind: p.kind,
    x: pos.x,
    y: pos.y,
    backingX: Math.round(pos.x * backingScale),
    backingY: Math.round(pos.y * backingScale),
    screenX: sx,
    screenY: sy,
  };
  const interpAge = Math.max(0, p.ageSec + (alpha - 1) * DISPLAY_CONTRACT.fixedTickDtSec);
  const t = Math.min(1, interpAge / Math.max(0.01, p.lifetimeSec));

  switch (p.kind) {
    case 'whip_slash': {
      const dir = p.faceRight ? 1 : -1;
      const hw = p.halfW;
      const outer = p.evolved ? PALETTE.accentEmber : '#4f83f1';
      const mid = p.evolved ? PALETTE.accentAmber : PALETTE.accentFrost;
      const core = p.evolved ? PALETTE.accentAmberBright : PALETTE.textPrimary;
      const sweep = Math.min(1, t * 2.8);
      const fade = t > 0.58 ? Math.max(0, 1 - (t - 0.58) / 0.42) : 1;
      drawWhipCastFlash(ctx, sx, sy, hw, dir, sweep, t, p.evolved);
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = fade;
      const segments = 14;
      for (let i = 0; i < segments; i += 1) {
        const u = i / (segments - 1);
        if (u > sweep) break;
        const bx = sx + dir * Math.round((u * 2 - 1) * hw);
        const arcY = Math.round(Math.sin(u * Math.PI) * -7);
        const segW = Math.max(4, Math.ceil((hw * 2) / segments) + 1);
        const thick = u > 0.25 && u < 0.88 ? (p.evolved ? 5 : 4) : 2;
        ctx.fillStyle = outer;
        ctx.fillRect(bx - Math.floor(segW / 2), sy + arcY - Math.floor(thick / 2) - 1, segW, thick + 2);
        ctx.fillStyle = mid;
        ctx.fillRect(bx - Math.floor(segW / 2), sy + arcY - Math.floor(thick / 2), segW, thick);
        if (u > 0.18) {
          ctx.fillStyle = core;
          ctx.fillRect(bx - Math.floor(segW / 2), sy + arcY, segW, Math.max(1, thick - 2));
        }
      }
      const tipX = sx + dir * Math.round((sweep * 2 - 1) * hw);
      ctx.fillStyle = core;
      ctx.fillRect(tipX, sy - 4, 2, 2);
      ctx.fillRect(tipX - dir * 5, sy - 8, 1, 1);
      ctx.fillRect(tipX + dir * 2, sy + 2, 1, 1);
      ctx.globalAlpha = prevA;
      break;
    }
    case 'homing_bolt': {
      const spd = Math.hypot(p.vx, p.vy) || 1;
      const nx = p.vx / spd;
      const ny = p.vy / spd;
      drawBoltGlowAndMuzzle(ctx, sx, sy, nx, ny, interpAge, p.evolved);
      const tailColor = p.evolved ? PALETTE.accentAmber : '#4f83f1';
      const bodyColor = p.evolved ? PALETTE.accentAmberBright : PALETTE.accentFrost;
      for (let k = p.evolved ? 4 : 3; k >= 1; k -= 1) {
        const tx = Math.round(sx - nx * k * 4);
        const ty = Math.round(sy - ny * k * 4);
        const sz = k === 1 ? 3 : k === 2 ? 2 : 1;
        ctx.fillStyle = k >= 3 ? tailColor : bodyColor;
        ctx.fillRect(tx - Math.floor(sz / 2), ty - Math.floor(sz / 2), sz, sz);
      }
      ctx.fillStyle = '#0e101a';
      ctx.fillRect(sx - 3, sy - 2, 6, 4);
      ctx.fillRect(sx - 2, sy - 3, 4, 6);
      ctx.fillStyle = bodyColor;
      ctx.fillRect(sx - 2, sy - 1, 4, 2);
      ctx.fillRect(sx - 1, sy - 2, 2, 4);
      ctx.fillStyle = PALETTE.textPrimary;
      ctx.fillRect(sx - 1, sy - 1, 2, 2);
      break;
    }
    case 'orbit_blade': {
      const quarter = (Math.floor(p.ageSec * 14) & 3) as 0 | 1 | 2 | 3;
      const key = p.evolved ? 'icon.evo.aegis_gyre' : 'icon.weapon.orbit_blades';
      drawSpinningWeaponGlint(ctx, sx, sy, p, true);
      if (p.evolved) {
        drawPixelRing(ctx, sx, sy, 9, PALETTE.accentAmberBright, 0.48, 1, true);
      }
      drawAtlasSprite(ctx, atlas, key, 'icon', sx, sy, { quarterTurns: quarter, backingScale });
      break;
    }
    case 'boomerang_cleaver': {
      const quarter = (Math.floor(p.ageSec * 18) & 3) as 0 | 1 | 2 | 3;
      const key = p.evolved ? 'icon.evo.eclipse_disc' : 'icon.weapon.boomerang_cleaver';
      drawSpinningWeaponGlint(ctx, sx, sy, p, false);
      if (p.evolved) {
        drawPixelRing(ctx, sx, sy, 10, PALETTE.accentArcane, 0.62, 1, false);
      }
      drawAtlasSprite(ctx, atlas, key, 'icon', sx, sy, { quarterTurns: quarter, backingScale });
      break;
    }
    case 'storm_bolt': {
      if (sx < -40 || sx > viewW + 40) break;
      if (p.ageSec > 0.26) {
        // Pending Tempest Spire second sky-strike crackling ground telegraph
        if (p.aftershockTimerSec > 0) {
          drawPixelRing(ctx, sx, sy, Math.round(p.radius * 0.9), PALETTE.accentArcane, 0.72, 1, true);
          drawPixelRing(ctx, sx, sy, Math.round(p.radius * 0.45), PALETTE.accentAmberBright, 0.8, 1, false);
        }
        break;
      }
      const strikeT = Math.min(1, p.ageSec / 0.26);
      const fade = 1 - strikeT;
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = fade;
      const haloColor = p.evolved ? PALETTE.accentArcane : PALETTE.accentFrost;
      const midColor = p.evolved ? PALETTE.accentAmberBright : '#bae6fd';
      drawSteppedLightPatch(ctx, sx, sy, p.radius, Math.round(p.radius * 0.72), haloColor, 0.34);
      let curX = sx;
      const targetY = Math.min(viewH + 16, Math.max(0, sy));
      for (let y = 0; y < targetY; y += 8) {
        const h = hashCoords2D(p.id, y, 71);
        const jitter = ((h % 9) - 4) * 2;
        const nextX = y + 8 >= targetY ? sx : sx + jitter;
        const segX = Math.min(curX, nextX);
        const segW = Math.abs(nextX - curX) + (p.evolved ? 4 : 3);
        ctx.fillStyle = haloColor;
        ctx.fillRect(segX - 2, y, segW + 4, 8);
        ctx.fillStyle = midColor;
        ctx.fillRect(segX - 1, y, segW + 2, 8);
        ctx.fillStyle = PALETTE.textPrimary;
        ctx.fillRect(segX, y, Math.max(2, segW - 1), 8);
        // Secondary crisp pixel lightning fork branch
        if (y > 24 && y < targetY - 24 && h % 5 === 0) {
          const branchDir = h % 2 === 0 ? 1 : -1;
          ctx.fillStyle = haloColor;
          ctx.fillRect(nextX + branchDir * 3, y + 3, 6, 2);
          ctx.fillRect(nextX + branchDir * 8, y + 6, 4, 2);
        }
        curX = nextX;
      }
      drawPixelRing(ctx, sx, sy, Math.round(p.radius * (0.45 + strikeT * 0.55)), midColor, 0.9, 2, false);
      ctx.globalAlpha = prevA;
      drawStormStrikeFlash(ctx, sx, sy, p.radius, strikeT, p.evolved);
      break;
    }
    case 'frost_pulse': {
      const fade = Math.max(0, 1 - t);
      const curR = Math.max(10, Math.round(p.radius * (0.2 + t * 0.8)));
      drawSteppedLightPatch(ctx, sx, sy, curR, Math.round(curR * 0.78), PALETTE.accentFrost, fade * 0.14);
      drawPixelRing(ctx, sx, sy, curR, PALETTE.accentFrost, fade * 0.92, 2, false);
      drawPixelRing(ctx, sx, sy, Math.max(6, curR - 6), PALETTE.textPrimary, fade * 0.65, 1, true);
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = prevA * fade;
      const spikes = p.evolved ? 12 : 8;
      for (let i = 0; i < spikes; i += 1) {
        const ang = (Math.PI * 2 * i) / spikes + t * 0.35;
        const ix = Math.round(sx + Math.cos(ang) * curR);
        const iy = Math.round(sy + Math.sin(ang) * curR * 0.78);
        ctx.fillStyle = PALETTE.textPrimary;
        ctx.fillRect(ix - 2, iy, 5, 1);
        ctx.fillRect(ix, iy - 2, 1, 5);
        ctx.fillStyle = PALETTE.accentFrost;
        ctx.fillRect(ix - 1, iy - 1, 3, 3);
        if (curR >= 22) {
          const trailAng = ang - 0.18;
          const tx = Math.round(sx + Math.cos(trailAng) * (curR - 11));
          const ty = Math.round(sy + Math.sin(trailAng) * (curR - 11) * 0.78);
          ctx.fillStyle = '#bae6fd';
          ctx.fillRect(tx, ty, 1, 1);
        }
      }
      ctx.globalAlpha = prevA;
      break;
    }
    case 'ward_ring':
    case 'cinder_zone':
      // Rendered in grounded floor layer beneath entities
      break;
  }
  return coord;
}

function damageColorForTier(tier: DamageNumberTier): string {
  switch (tier) {
    case 'crit':
      return PALETTE.accentAmberBright;
    case 'frost':
      return PALETTE.accentFrost;
    case 'curse':
      return '#c4b5fd';
    case 'heal':
      return '#ffd9a0';
    case 'normal':
    default:
      return PALETTE.textPrimary;
  }
}

function boxesOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  pad = 2,
): boolean {
  return ax < bx + bw + pad && ax + aw + pad > bx && ay < by + bh + pad && ay + ah + pad > by;
}

/**
 * Pure screen-space layout pass for floating combat text.
 * Anchors damage numerals closest to impact, then elevates status callouts
 * (`FROST`, `CRIT`, `CURSE`, etc.) strictly above simultaneous numerals so
 * overlapping glyphs (e.g. `FR45T`) cannot occur.
 */
export function layoutDamageNumbers(
  entries: readonly DamageNumberEntity[],
  alpha: number,
  camX: number,
  camY: number,
  hudTopSafe: number,
  viewW: number,
  viewH: number,
  safeBottom: number,
): PlacedDamageNumber[] {
  const marginX = 8;
  const maxY = viewH - 14 - safeBottom;
  const maxFrostLabels = viewW < 420 ? 1 : 2;
  const ordered = [...entries].sort((a, b) => {
    const aStatus = a.isStatus ? 1 : 0;
    const bStatus = b.isStatus ? 1 : 0;
    if (aStatus !== bStatus) return aStatus - bStatus;
    if (Math.abs(a.ageSec - b.ageSec) > 0.02) return a.ageSec - b.ageSec;
    return b.id - a.id;
  });

  const placed: PlacedDamageNumber[] = [];
  let placedFrostCount = 0;
  for (let i = 0; i < ordered.length; i += 1) {
    const n = ordered[i]!;
    const pos = lerpTransform(n, alpha, false);
    const progress = Math.min(1, n.ageSec / Math.max(0.01, n.lifetimeSec));
    const isFrostWord = n.isStatus && n.text.toUpperCase() === 'FROST';
    const rawX = Math.round(pos.x - camX);
    const rawY = Math.round(pos.y - camY);

    if (isFrostWord) {
      if (placedFrostCount >= maxFrostLabels) continue;
      let crowded = false;
      for (let j = 0; j < placed.length; j += 1) {
        const other = placed[j]!;
        if (
          other.isStatus &&
          other.text.toUpperCase() === 'FROST' &&
          Math.abs(other.x + other.width * 0.5 - rawX) <= FROST_CLUSTER_DX &&
          Math.abs(other.y + other.height * 0.5 - rawY) <= FROST_CLUSTER_DY
        ) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;
    }

    const isMultiKillBanner = n.isStatus && n.text.startsWith('x') && n.text.endsWith('!');
    const isSpringPop = (!n.isStatus && n.tier === 'crit') || isMultiKillBanner;
    const popScale = isSpringPop && progress < (isMultiKillBanner ? 0.42 : 0.32) ? 2 : 1;
    const popLift =
      progress < 0.18
        ? Math.sin((progress / 0.18) * Math.PI * 0.65) * (popScale > 1 ? 8 : 5)
        : popScale > 1
          ? 7
          : 4;
    const rawFade = progress < 0.58 ? 1 : Math.max(0, 1 - (progress - 0.58) / 0.42);
    const fade = rawFade * rawFade * (3 - 2 * rawFade);
    const outlineAlpha = Math.pow(fade, 1.65);

    const textW = measurePixelText(n.text, popScale);
    const textH = 7 * popScale;
    const maxX = Math.max(marginX, viewW - marginX - textW);
    let x = Math.max(marginX, Math.min(maxX, Math.round(pos.x - camX - textW / 2)));
    let y = Math.max(hudTopSafe, Math.min(maxY, Math.round(pos.y - camY - popLift)));

    const pad = 2;
    const collidesAt = (cx: number, cy: number): PlacedDamageNumber | null => {
      for (let j = 0; j < placed.length; j += 1) {
        const other = placed[j]!;
        if (boxesOverlap(cx, cy, textW, textH, other.x, other.y, other.width, other.height, pad)) {
          return other;
        }
      }
      return null;
    };

    // Push upward first so status labels consistently read cleanly above simultaneous numerals
    for (let iter = 0; iter < 16; iter += 1) {
      const hit = collidesAt(x, y);
      if (!hit) break;
      const candidateY = hit.y - textH - pad;
      if (candidateY >= hudTopSafe) {
        y = candidateY;
        continue;
      }
      // If pinned beneath HUD safe band, try alternating horizontal offsets before pushing downward
      let shifted = false;
      for (let step = 1; step <= 4; step += 1) {
        const dir = ((n.id + step) & 1) === 0 ? 1 : -1;
        const candX = Math.max(marginX, Math.min(maxX, x + dir * (hit.width + pad) * step));
        if (!collidesAt(candX, y)) {
          x = candX;
          shifted = true;
          break;
        }
      }
      if (shifted) break;
      const downY = hit.y + hit.height + pad;
      if (downY <= maxY) {
        y = downY;
      } else {
        break;
      }
    }

    if (isFrostWord) {
      placedFrostCount += 1;
    }
    placed.push({
      id: n.id,
      entityId: n.entityId,
      isStatus: n.isStatus,
      text: n.text,
      tier: n.tier,
      x,
      y,
      width: textW,
      height: textH,
      scale: popScale,
      alpha: fade,
      outlineAlpha,
    });
  }

  return placed;
}

function drawDamageNumbers(
  ctx: CanvasRenderingContext2D,
  state: Readonly<SimState>,
  alpha: number,
  camX: number,
  camY: number,
  hudTopSafe: number,
  viewW: number,
  viewH: number,
  safeBottom: number,
): void {
  const placed = layoutDamageNumbers(state.damageNumbers, alpha, camX, camY, hudTopSafe, viewW, viewH, safeBottom);
  placedDamageIdSet.clear();
  for (let i = 0; i < placed.length; i += 1) {
    const item = placed[i]!;
    placedDamageIdSet.add(item.id);
    drawPixelText(ctx, item.text, item.x, item.y, {
      color: damageColorForTier(item.tier),
      scale: item.scale,
      outlineColor: '#090b13',
      alpha: item.alpha,
      outlineAlpha: item.outlineAlpha,
    });
  }
  // Substitute crisp transient frost diamond glints wherever duplicate adjacent FROST popups were condensed
  for (let i = 0; i < state.damageNumbers.length; i += 1) {
    const n = state.damageNumbers[i]!;
    if (!n.isStatus || n.ageSec > 0.32 || placedDamageIdSet.has(n.id) || n.text.toUpperCase() !== 'FROST') {
      continue;
    }
    const pos = lerpTransform(n, alpha, false);
    const gx = Math.round(pos.x - camX);
    const gy = Math.round(pos.y - camY + 6);
    if (gx < 4 || gx > viewW - 4 || gy < hudTopSafe || gy > viewH - 8 - safeBottom) continue;
    const fade = 1 - n.ageSec / 0.32;
    drawSparkleGlint(ctx, gx, gy, fade > 0.45 ? 3 : 2, PALETTE.accentFrost, PALETTE.textPrimary, fade * 0.88);
  }
}

function formatClock(elapsedSec: number): string {
  const total = Math.max(0, Math.floor(elapsedSec));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function findActiveBoss(state: Readonly<SimState>): EnemyEntity | null {
  for (let i = state.enemies.length - 1; i >= 0; i -= 1) {
    const e = state.enemies[i]!;
    if (e.category === 'boss' && e.hp > 0) {
      return e;
    }
  }
  return null;
}

/** Narrow phones have no room beside the button row, so banners drop beneath it. */
function bannerTop(topY: number, viewport: AdaptiveViewportMetrics): number {
  const compact = viewport.logicalWidth < HUD_COMPACT_WIDTH;
  return compact ? Math.max(topY + 23, viewport.hudButtons.bottomLogical + 3) : topY + 23;
}

function getSpikeBannerColors(kind: SpikeWaveEventKind): {
  readonly border: string;
  readonly text: string;
  readonly gem: string;
} {
  switch (kind) {
    case 'hex_barrage':
      return { border: PALETTE.accentEmber, text: PALETTE.accentAmberBright, gem: PALETTE.accentEmber };
    case 'vanguard_wave':
      return { border: PALETTE.accentAmber, text: PALETTE.textPrimary, gem: PALETTE.accentAmberBright };
    case 'ring_encirclement':
      return { border: PALETTE.accentArcane, text: PALETTE.accentAmberBright, gem: PALETTE.accentArcane };
    case 'swarm_stampede':
    default:
      return { border: PALETTE.accentEmber, text: PALETTE.textPrimary, gem: PALETTE.accentAmber };
  }
}

/** Brief, non-intrusive gothic-pixel top banner announcing a Threat Spike Wave (~2.2s fade). */
function drawSpikeWaveBanner(
  ctx: CanvasRenderingContext2D,
  spike: Readonly<ActiveSpikeWaveState>,
  centerX: number,
  by: number,
  maxWidth: number,
): void {
  const total = Math.max(0.2, spike.bannerDurationSec);
  const remaining = Math.max(0, spike.bannerTimerSec);
  const age = total - remaining;
  const fadeIn = age < 0.14 ? age / 0.14 : 1;
  const fadeOut = remaining < 0.55 ? remaining / 0.55 : 1;
  const alpha = Math.max(0, Math.min(1, fadeIn * fadeOut));
  if (alpha <= 0.02) return;

  const colors = getSpikeBannerColors(spike.kind);
  const tw = measurePixelText(spike.label, 1);
  const bw = Math.min(maxWidth, tw + 26);
  const bx = Math.round(centerX - bw / 2);
  const bh = 15;
  const prevA = ctx.globalAlpha;
  ctx.globalAlpha = prevA * alpha;

  // Chamfered gothic obsidian plaque with double-step iron & accent trim
  ctx.fillStyle = '#070910';
  ctx.fillRect(bx - 1, by + 1, bw + 2, bh);
  ctx.fillStyle = 'rgba(11, 13, 22, 0.92)';
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = '#2b3044';
  ctx.fillRect(bx + 1, by + 1, bw - 2, 1);
  ctx.fillRect(bx + 1, by + bh - 2, bw - 2, 1);
  ctx.fillStyle = colors.border;
  ctx.fillRect(bx + 2, by, bw - 4, 1);
  ctx.fillRect(bx + 2, by + bh - 1, bw - 4, 1);
  ctx.fillRect(bx, by + 2, 1, bh - 4);
  ctx.fillRect(bx + bw - 1, by + 2, 1, bh - 4);

  // Corner iron rivets + twin gothic diamond clasps flanking the wave label
  ctx.fillStyle = PALETTE.accentAmberBright;
  ctx.fillRect(bx + 1, by + 1, 1, 1);
  ctx.fillRect(bx + bw - 2, by + 1, 1, 1);
  ctx.fillRect(bx + 1, by + bh - 2, 1, 1);
  ctx.fillRect(bx + bw - 2, by + bh - 2, 1, 1);

  const midY = by + 7;
  const leftGemX = bx + 6;
  const rightGemX = bx + bw - 7;
  ctx.fillStyle = colors.gem;
  ctx.fillRect(leftGemX - 1, midY, 3, 1);
  ctx.fillRect(leftGemX, midY - 1, 1, 3);
  ctx.fillRect(rightGemX - 1, midY, 3, 1);
  ctx.fillRect(rightGemX, midY - 1, 1, 3);
  ctx.fillStyle = PALETTE.textPrimary;
  ctx.fillRect(leftGemX, midY, 1, 1);
  ctx.fillRect(rightGemX, midY, 1, 1);

  // Subtle draining underline bar locked to 1x integer pixels
  const barMax = Math.max(4, bw - 8);
  const barW = Math.max(0, Math.round(barMax * (remaining / total)));
  if (barW > 0) {
    ctx.fillStyle = colors.border;
    ctx.fillRect(Math.round(centerX - barW / 2), by + bh - 2, barW, 1);
  }

  drawPixelText(ctx, spike.label, centerX, by + 4, {
    color: colors.text,
    scale: 1,
    align: 'center',
    outlineColor: '#070910',
  });

  ctx.globalAlpha = prevA;
}

function computeHudTopSafe(state: Readonly<SimState>, viewport: AdaptiveViewportMetrics): number {
  const safeTop = viewport.safeTopLogical;
  const hasBoss = findActiveBoss(state) !== null;
  const hasSpikeBanner =
    state.wave.activeSpike !== null && state.wave.activeSpike.bannerTimerSec > 0 && state.mode === 'playing';
  const hasBanner = hasSpikeBanner || (state.bannerTimerSec > 0 && Boolean(state.bannerText) && state.mode === 'playing');
  const feverExtra = state.goldFeverSec > 0 && state.mode === 'playing' ? 17 : 0;
  const freezeExtra = state.wave.freezeClockSec > 0 && state.mode === 'playing' ? 17 : 0;
  const statusExtra = feverExtra + freezeExtra;
  if (hasBoss && hasBanner) return safeTop + 68 + statusExtra;
  if (hasBoss || hasBanner) return Math.max(safeTop + 52, bannerTop(safeTop + HUD_TOP_LOGICAL, viewport) + 19) + statusExtra;
  return safeTop + 44 + statusExtra;
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedAtlas,
  state: Readonly<SimState>,
  biome: BiomeDefinition,
  viewport: AdaptiveViewportMetrics,
): number {
  const W = viewport.logicalWidth;
  const HALF_W = Math.round(W / 2);
  const safeTop = viewport.safeTopLogical;
  const safeLeft = viewport.safeLeftLogical;
  const safeRight = viewport.safeRightLogical;
  const compact = W < HUD_COMPACT_WIDTH;
  const buttons = viewport.hudButtons;
  const p = state.player;

  // 1. Safe-area header strip (only when inset > 0) + full-width top XP bar (6px tall)
  if (safeTop > 0) {
    ctx.fillStyle = 'rgba(9, 11, 19, 0.72)';
    ctx.fillRect(0, 0, W, safeTop);
  }
  const xpH = 6;
  const xpY = safeTop;
  ctx.fillStyle = '#090b13';
  ctx.fillRect(0, xpY, W, xpH);
  const xpRatio = Math.max(0, Math.min(1, p.xp / Math.max(1, p.xpToNext)));
  const fillW = Math.round((W - 2) * xpRatio);
  if (fillW > 0) {
    ctx.fillStyle = PALETTE.xpDiamond;
    ctx.fillRect(1, xpY + 1, fillW, xpH - 2);
    ctx.fillStyle = PALETTE.accentFrost;
    ctx.fillRect(1, xpY + 1, fillW, 1);
    if (fillW >= 3) {
      ctx.fillStyle = PALETTE.textPrimary;
      ctx.fillRect(fillW - 1, xpY + 1, 2, xpH - 2);
    }
  }
  ctx.fillStyle = PALETTE.hudBorder;
  ctx.fillRect(0, xpY + xpH, W, 1);

  const topY = safeTop + HUD_TOP_LOGICAL;

  // 2. Centered crisp timer plaque (`MM:SS`)
  const clock = formatClock(state.elapsedSec);
  const clockW = measurePixelText(clock, 2);
  const plaqueW = clockW + 14;
  // Narrow phones nudge the clock left rather than tuck it under the buttons
  const plaqueX = Math.min(Math.round((W - plaqueW) / 2), buttons.leftLogical - 4 - plaqueW);
  const clockX = plaqueX + Math.round(plaqueW / 2);
  drawPanelPatch(ctx, plaqueX, topY, plaqueW, 18, PALETTE.hudBorder);
  ctx.fillStyle = biome.accentHex;
  ctx.fillRect(plaqueX + 1, topY + 1, 2, 1);
  ctx.fillRect(plaqueX + plaqueW - 3, topY + 1, 2, 1);
  drawPixelText(ctx, clock, clockX, topY + 3, {
    color: PALETTE.textPrimary,
    scale: 2,
    align: 'center',
    outlineColor: '#070910',
  });

  // 3. Top-left 6 Weapon + 6 Passive HUD slots (exact 20x20 native atlas icons)
  const slotSize = 22;
  const slotGap = 2;
  const cols = compact ? 3 : BASE_HERO_STATS.maxWeaponSlots;
  const slotStartX = HUD_EDGE_LOGICAL + safeLeft;

  for (let i = 0; i < BASE_HERO_STATS.maxWeaponSlots; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const sx = slotStartX + col * (slotSize + slotGap);
    const sy = topY + row * (slotSize + slotGap);
    const slot = p.weapons[i];
    const border = slot?.evolvedId
      ? PALETTE.accentAmberBright
      : slot
        ? PALETTE.accentAmber
        : '#2b3044';
    drawPanelPatch(
      ctx,
      sx,
      sy,
      slotSize,
      slotSize,
      border,
      slot ? 'rgba(14, 16, 26, 0.92)' : 'rgba(14, 16, 26, 0.45)',
    );
    if (slot) {
      const iconKey = slot.evolvedId ? `icon.evo.${slot.evolvedId}` : `icon.weapon.${slot.weaponId}`;
      drawAtlasSprite(ctx, atlas, iconKey, 'icon', sx + 11, sy + 11);
      const tag = slot.evolvedId ? `E${slot.level}` : `${slot.level}`;
      drawPixelText(ctx, tag, sx + slotSize - 2, sy + slotSize - 7, {
        color: slot.evolvedId ? PALETTE.accentAmberBright : PALETTE.textPrimary,
        scale: 1,
        align: 'right',
        outlineColor: '#070910',
      });
    }
  }

  const weaponRows = Math.ceil(BASE_HERO_STATS.maxWeaponSlots / cols);
  const passiveStartY = topY + weaponRows * (slotSize + slotGap) + 1;
  const passiveSlotCount = compact ? (p.passives.length > 3 ? 6 : 3) : BASE_HERO_STATS.maxPassiveSlots;
  for (let i = 0; i < passiveSlotCount; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const sx = slotStartX + col * (slotSize + slotGap);
    const sy = passiveStartY + row * (slotSize + slotGap);
    const pas = p.passives[i];
    drawPanelPatch(
      ctx,
      sx,
      sy,
      slotSize,
      slotSize,
      pas ? PALETTE.accentArcane : '#262b3d',
      pas ? 'rgba(14, 16, 26, 0.9)' : 'rgba(14, 16, 26, 0.36)',
    );
    if (pas) {
      drawAtlasSprite(ctx, atlas, getPassiveIconKey(pas.passiveId), 'icon', sx + 11, sy + 11);
      drawPixelText(ctx, `${pas.level}`, sx + slotSize - 2, sy + slotSize - 7, {
        color: '#c4b5fd',
        scale: 1,
        align: 'right',
        outlineColor: '#070910',
      });
    }
  }

  const passiveRows = Math.ceil(passiveSlotCount / cols);
  const leftBottom = passiveStartY + passiveRows * (slotSize + slotGap) + 2;

  // Compact HP readout strip directly beneath the 6+6 slot block
  const hpBarW = cols * (slotSize + slotGap) - slotGap;
  const hpBarH = 10;
  drawPanelPatch(ctx, slotStartX, leftBottom, hpBarW, hpBarH, state.godMode ? PALETTE.accentAmberBright : PALETTE.hudBorder);
  const hpRatio = Math.max(0, Math.min(1, p.hp / Math.max(1, p.maxHp)));
  ctx.fillStyle = PALETTE.hpTrack;
  ctx.fillRect(slotStartX + 1, leftBottom + 1, hpBarW - 2, hpBarH - 2);
  ctx.fillStyle = state.godMode ? PALETTE.accentAmber : PALETTE.hpFill;
  ctx.fillRect(slotStartX + 1, leftBottom + 1, Math.round((hpBarW - 2) * hpRatio), hpBarH - 2);
  const hpLabel = state.godMode ? 'GOD' : compact ? `${Math.ceil(p.hp)}/${p.maxHp}` : `HP ${Math.ceil(p.hp)}/${p.maxHp}`;
  drawPixelText(ctx, hpLabel, slotStartX + Math.round(hpBarW / 2), leftBottom + 2, {
    color: PALETTE.textPrimary,
    scale: 1,
    align: 'center',
    outlineColor: '#070910',
  });
  // Golden Death Defiance armed revival pip tucked cleanly on the right edge of HP bar
  if (p.revivalsLeft > 0) {
    const rx = slotStartX + hpBarW - 7;
    const ry = leftBottom + 2;
    ctx.fillStyle = '#070910';
    ctx.fillRect(rx - 1, ry, 5, 5);
    ctx.fillStyle = PALETTE.accentAmberBright;
    ctx.fillRect(rx + 1, ry, 1, 5);
    ctx.fillRect(rx - 1, ry + 2, 5, 1);
    ctx.fillStyle = '#fff7e0';
    ctx.fillRect(rx + 1, ry + 2, 1, 1);
  }

  // 4. Top-right telemetry patches, hung directly beneath the SND / F9 / Pause buttons
  const rightEdge = W - HUD_EDGE_LOGICAL - safeRight;
  const telemetryTop = buttons.bottomLogical + 4;
  const lvText = `LV ${p.level}`;
  const killText = String(state.kills);
  const goldText = String(state.gold);
  const statW = Math.max(
    compact ? 54 : 60,
    measurePixelText(lvText, 1) + 12,
    measurePixelText(killText, 1) + 18,
    measurePixelText(goldText, 1) + 18,
  );
  const statX = rightEdge - statW;

  drawPanelPatch(ctx, statX, telemetryTop, statW, 13, PALETTE.accentFrost);
  drawPixelText(ctx, lvText, statX + Math.round(statW / 2), telemetryTop + 4, {
    color: PALETTE.accentFrost,
    scale: 1,
    align: 'center',
    outlineColor: '#070910',
  });

  const killY = telemetryTop + 15;
  drawPanelPatch(ctx, statX, killY, statW, 13, '#2f354d');
  drawMicroSkull(ctx, statX + 4, killY + 4);
  drawPixelText(ctx, killText, statX + statW - 4, killY + 4, {
    color: PALETTE.textPrimary,
    scale: 1,
    align: 'right',
    outlineColor: '#070910',
  });

  const goldY = killY + 15;
  const feverActive = state.goldFeverSec > 0 && state.mode === 'playing';
  const feverBorder = feverActive && (Math.floor(state.tick / 6) & 1) === 0 ? PALETTE.accentAmberBright : feverActive ? PALETTE.accentAmber : '#2f354d';
  drawPanelPatch(ctx, statX, goldY, statW, 13, feverBorder);
  drawMicroCoin(ctx, statX + 4, goldY + 4);
  drawPixelText(ctx, goldText, statX + statW - 4, goldY + 4, {
    color: PALETTE.accentAmberBright,
    scale: 1,
    align: 'right',
    outlineColor: '#070910',
  });

  // 5. Boss HP bar (or quiet stage tag beneath timer plaque when clear)
  let hudTopSafe = topY + 28;
  const boss = findActiveBoss(state);
  if (boss) {
    const bw = compact ? Math.min(236, W - 16) : Math.min(236, W - 220, (buttons.leftLogical - 6 - HALF_W) * 2);
    const bh = 9;
    const bx = Math.round((W - bw) / 2);
    const by = compact ? Math.max(leftBottom + hpBarH + 6, goldY + 18) : topY + 23;
    drawPanelPatch(ctx, bx - 1, by - 1, bw + 2, bh + 2, biome.accentHex);
    ctx.fillStyle = '#241019';
    ctx.fillRect(bx, by, bw, bh);
    const ratio = Math.max(0, Math.min(1, boss.hp / Math.max(1, boss.maxHp)));
    ctx.fillStyle = PALETTE.accentEmber;
    ctx.fillRect(bx, by, Math.round(bw * ratio), bh);
    ctx.fillStyle = '#ff8b7b';
    ctx.fillRect(bx, by, Math.round(bw * ratio), 1);
    drawPixelText(ctx, boss.name, HALF_W, by + 2, {
      color: PALETTE.textPrimary,
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
    });
    hudTopSafe = by + 16;
  } else if (!(state.wave.activeSpike && state.wave.activeSpike.bannerTimerSec > 0) && (!state.bannerTimerSec || !state.bannerText)) {
    const stageTag = `${biome.stageRoman} ${biome.shortName.toUpperCase()}`;
    drawPixelText(ctx, stageTag, clockX, topY + 21, {
      color: biome.accentHex,
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
      alpha: 0.78,
    });
  }

  // 6. Brief Threat Spike Wave banner (gothic-pixel top strip, ~2.2s fade) or milestone banner
  const activeSpike = state.wave.activeSpike;
  if (activeSpike && activeSpike.bannerTimerSec > 0 && state.mode === 'playing') {
    const by = boss ? (compact ? hudTopSafe : topY + 37) : bannerTop(topY, viewport);
    const maxBannerW = compact ? Math.min(W - 12, 174) : Math.min(W - 24, 224);
    drawSpikeWaveBanner(ctx, activeSpike, HALF_W, by, maxBannerW);
    hudTopSafe = by + 18;
  } else if (state.bannerTimerSec > 0 && state.bannerText && state.mode === 'playing') {
    const fade = state.bannerTimerSec < 0.45 ? state.bannerTimerSec / 0.45 : 1;
    const prevA = ctx.globalAlpha;
    ctx.globalAlpha = fade;
    const tw = measurePixelText(state.bannerText, 1);
    const by = boss ? (compact ? hudTopSafe : topY + 37) : bannerTop(topY, viewport);
    const bw = Math.min(W - 12, tw + 16);
    drawPanelPatch(ctx, HALF_W - Math.round(bw / 2), by, bw, 13, biome.accentHex, 'rgba(14, 16, 26, 0.84)');
    drawPixelText(ctx, state.bannerText, HALF_W, by + 4, {
      color: PALETTE.accentAmberBright,
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
    });
    ctx.globalAlpha = prevA;
    hudTopSafe = by + 16;
  }

  // 7. Animated gothic-pixel GOLD FEVER! casino streak bar (strictly 1x integer pixels)
  if (feverActive) {
    const feverRatio = Math.max(0, Math.min(1, state.goldFeverSec / Math.max(0.1, state.goldFeverDurationSec)));
    const feverPulse = (Math.floor(state.tick / 5) & 1) === 0;
    const feverLabel = compact
      ? `FEVER +${state.goldFeverCoinsEarned}G ${state.goldFeverSec.toFixed(1)}S`
      : `GOLD FEVER! +${state.goldFeverCoinsEarned}G ${state.goldFeverSec.toFixed(1)}S`;
    const fw = Math.min(compact ? W - 16 : 204, Math.max(136, measurePixelText(feverLabel, 1) + 28));
    const fh = 15;
    const fx = Math.round(HALF_W - fw / 2);
    const fy = Math.max(
      hudTopSafe + 2,
      compact ? Math.max(leftBottom + hpBarH + 4, goldY + 16, bannerTop(topY, viewport)) : topY + 23,
    );
    const borderCol = feverPulse ? PALETTE.accentAmberBright : PALETTE.accentAmber;
    drawPanelPatch(ctx, fx, fy, fw, fh, borderCol, 'rgba(24, 15, 8, 0.92)');
    // Stepped draining casino gold bar fill inside bottom strip
    const innerW = Math.max(0, fw - 4);
    const fillW = Math.round(innerW * feverRatio);
    ctx.fillStyle = '#2d1c0c';
    ctx.fillRect(fx + 2, fy + fh - 4, innerW, 2);
    if (fillW > 0) {
      ctx.fillStyle = PALETTE.accentAmber;
      ctx.fillRect(fx + 2, fy + fh - 4, fillW, 2);
      ctx.fillStyle = feverPulse ? '#fff7e0' : PALETTE.accentAmberBright;
      ctx.fillRect(fx + 2, fy + fh - 4, fillW, 1);
    }
    drawMicroCoin(ctx, fx + 4, fy + 3);
    drawMicroCoin(ctx, fx + fw - 9, fy + 3);
    drawPixelText(ctx, feverLabel, HALF_W, fy + 3, {
      color: feverPulse ? '#fff7e0' : PALETTE.accentAmberBright,
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
    });
    hudTopSafe = fy + fh + 2;
  }

  // 7b. Crisp icy-cyan Freeze Clock countdown bar with thaw warning flash (< 1.1s)
  const freezeActive = state.wave.freezeClockSec > 0 && state.mode === 'playing';
  if (freezeActive) {
    const freezeRatio = Math.max(0, Math.min(1, state.wave.freezeClockSec / FREEZE_CLOCK_DURATION_SEC));
    const thawWarn = state.wave.freezeClockSec < 1.1;
    const freezePulse = thawWarn ? (Math.floor(state.tick / 4) & 1) === 0 : (Math.floor(state.tick / 8) & 1) === 0;
    const freezeLabel = compact
      ? `FROZEN ${state.wave.freezeClockSec.toFixed(1)}S`
      : `TIME FROZEN ${state.wave.freezeClockSec.toFixed(1)}S`;
    const fw = Math.min(compact ? W - 16 : 188, Math.max(122, measurePixelText(freezeLabel, 1) + 28));
    const fh = 15;
    const fx = Math.round(HALF_W - fw / 2);
    const fy = Math.max(
      hudTopSafe + 2,
      compact ? Math.max(leftBottom + hpBarH + 4, goldY + 16, bannerTop(topY, viewport)) : topY + 23,
    );
    const borderCol = thawWarn
      ? freezePulse
        ? PALETTE.accentAmberBright
        : PALETTE.accentFrost
      : freezePulse
        ? '#e0f6ff'
        : PALETTE.accentFrost;
    drawPanelPatch(ctx, fx, fy, fw, fh, borderCol, 'rgba(10, 20, 32, 0.92)');
    const innerW = Math.max(0, fw - 4);
    const fillW = Math.round(innerW * freezeRatio);
    ctx.fillStyle = '#0d2233';
    ctx.fillRect(fx + 2, fy + fh - 4, innerW, 2);
    if (fillW > 0) {
      ctx.fillStyle = '#4ea8b8';
      ctx.fillRect(fx + 2, fy + fh - 4, fillW, 2);
      ctx.fillStyle = thawWarn && freezePulse ? PALETTE.accentAmberBright : '#e0f6ff';
      ctx.fillRect(fx + 2, fy + fh - 4, fillW, 1);
    }
    drawMicroFrost(ctx, fx + 4, fy + 3);
    drawMicroFrost(ctx, fx + fw - 9, fy + 3);
    drawPixelText(ctx, freezeLabel, HALF_W, fy + 3, {
      color: thawWarn && freezePulse ? PALETTE.accentAmberBright : '#e0f6ff',
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
    });
    hudTopSafe = fy + fh + 2;
  }

  return hudTopSafe;
}

interface RenderableItem {
  readonly sortY: number;
  readonly draw: () => void;
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedAtlas,
  state: Readonly<SimState>,
  alpha: number,
  titleDriftSec: number,
  viewport: AdaptiveViewportMetrics,
): RenderInterpolationSnapshot {
  ctx.imageSmoothingEnabled = DISPLAY_CONTRACT.imageSmoothingEnabled;

  const clampedAlpha = alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
  const scale = Math.max(1, Math.round(viewport.backingScale));
  const W = viewport.logicalWidth;
  const H = viewport.logicalHeight;
  const HALF_W = W / 2;
  const HALF_H = H / 2;
  const biome = getBiomeById(state.biomeId);
  const animTimeSec = state.mode === 'title' ? titleDriftSec : state.elapsedSec;
  syncHoneyVfxFrame(state);

  const p = state.player;
  const playerPos = lerpTransform(p, clampedAlpha, false);
  const camCenter = lerpTransform(state.camera, clampedAlpha, false);
  let shakeX = 0;
  let shakeY = 0;
  if (state.screenShakeSec > 0 && state.mode === 'playing') {
    const mag = Math.max(1, Math.round(state.screenShakeMag));
    shakeX = ((state.tick * 7) % 3) - 1;
    shakeY = ((state.tick * 13) % 3) - 1;
    shakeX *= mag;
    shakeY *= mag;
  }

  const kickX = state.mode === 'playing' ? Math.round(state.camKickX) : 0;
  const kickY = state.mode === 'playing' ? Math.round(state.camKickY) : 0;
  const focusX = state.mode === 'title' ? Math.sin(titleDriftSec * 0.22) * 52 : camCenter.x;
  const focusY = state.mode === 'title' ? Math.cos(titleDriftSec * 0.16) * 26 : camCenter.y;
  const rawCamX = focusX - HALF_W + shakeX + kickX;
  const rawCamY = focusY - HALF_H + shakeY + kickY;
  const qCamX = quantizeToBackingGrid(rawCamX, scale);
  const qCamY = quantizeToBackingGrid(rawCamY, scale);
  const playerScreenX = quantizeToBackingGrid(playerPos.x - qCamX, scale);
  const playerScreenY = quantizeToBackingGrid(playerPos.y - qCamY, scale);

  // 1. Biome-themed seamless 1x pixel tiled arena floor quantized to the integer backing grid
  drawGroundFloor(ctx, atlas, biome, rawCamX, rawCamY, W, H, scale);
  drawBiomeGroundAtmosphere(ctx, biome.id, qCamX, qCamY, W, H, animTimeSec);

  // 2. Crisp pixel-stepped ambient light pools under fire/obelisk props, Runic Shrines + active hero
  for (let i = 0; i < state.props.length; i += 1) {
    drawPropLightPool(ctx, state.props[i]!, biome, qCamX, qCamY, W, H, state.tick);
  }
  for (let i = 0; i < state.shrines.length; i += 1) {
    drawRunicShrineGround(ctx, state.shrines[i]!, qCamX, qCamY, W, H, state.tick, animTimeSec);
  }
  if (state.mode !== 'title') {
    const psx = playerScreenX;
    const psy = playerScreenY - 2;
    drawPlayerLanternPool(ctx, psx, psy, biome, state.tick);
    drawPersistentWardAura(ctx, state, psx, psy);
  }

  // 3. Faint dashed orbit guide while Orbit Blades are active + organic walkable-tile-clipped Cinder zones
  const hasOrbit = state.projectiles.find((pr) => pr.kind === 'orbit_blade');
  if (hasOrbit) {
    drawPixelRing(
      ctx,
      playerScreenX,
      playerScreenY - 5,
      hasOrbit.orbitRadius,
      hasOrbit.evolved ? PALETTE.accentAmberBright : PALETTE.accentArcane,
      hasOrbit.evolved ? 0.36 : 0.24,
      1,
      true,
    );
  }
  for (let i = 0; i < state.projectiles.length; i += 1) {
    const pr = state.projectiles[i]!;
    if (pr.kind === 'cinder_zone') {
      const cp = lerpTransform(pr, clampedAlpha, false);
      const lifeLeft = Math.max(0, 1 - Math.max(0, pr.ageSec) / Math.max(0.01, pr.lifetimeSec));
      const fade = Math.min(1, pr.ageSec / 0.14) * (lifeLeft < 0.24 ? lifeLeft / 0.24 : 1);
      drawCinderAmbientSpill(ctx, cp.x - qCamX, cp.y - qCamY, pr.radius, pr.evolved, fade, state.tick);
      drawWalkableCinderZone(ctx, state, pr, clampedAlpha, rawCamX, rawCamY, W, H, scale);
    }
  }
  for (let i = 0; i < state.groundHazards.length; i += 1) {
    drawHexHazardGround(ctx, state.groundHazards[i]!, qCamX, qCamY, W, H, state.tick, animTimeSec);
  }

  // 4. Y-sorted entities & props for clean 2.5D readability
  const queue: RenderableItem[] = [];

  for (let i = 0; i < state.gems.length; i += 1) {
    const g = state.gems[i]!;
    const gp = lerpTransform(g, clampedAlpha, false);
    const sx = quantizeToBackingGrid(gp.x - qCamX, scale);
    const sy = quantizeToBackingGrid(gp.y - qCamY, scale);
    if (sx < -16 || sx > W + 16 || sy < -16 || sy > H + 16) continue;
    const bob = Math.round(Math.sin(state.elapsedSec * 5.2 + g.bobOffset));
    queue.push({
      sortY: gp.y - 2,
      draw: () => {
        drawGemFloorGlint(ctx, sx, sy, g, state.tick);
        drawContactShadow(ctx, sx, sy + 4, g.tier === 'vault_cluster' ? 6 : 3, 2, scale);
        if (g.magnetState === 'pull') {
          const dgx = g.x - g.prevX;
          const dgy = g.y - g.prevY;
          const spd = Math.hypot(dgx, dgy);
          if (spd > 0.65) {
            const nx = dgx / spd;
            const ny = dgy / spd;
            const streakCol =
              g.tier === 'vault_cluster' || g.tier === 'prism'
                ? PALETTE.accentAmberBright
                : PALETTE.accentFrost;
            const prevA = ctx.globalAlpha;
            ctx.fillStyle = streakCol;
            for (let s = 1; s <= 3; s += 1) {
              ctx.globalAlpha = prevA * (0.72 - s * 0.18);
              ctx.fillRect(Math.round(sx - nx * s * 3), Math.round(sy + bob - ny * s * 3), s === 1 ? 2 : 1, s === 1 ? 2 : 1);
            }
            ctx.globalAlpha = prevA;
          }
        }
        drawAtlasSprite(ctx, atlas, g.spriteKey, 'pickup', sx, sy + bob, { backingScale: scale });
        if (g.magnetState === 'hop') {
          drawSparkleGlint(ctx, sx, sy + bob - 3, 2, PALETTE.accentAmberBright, PALETTE.textPrimary, 0.92);
        } else {
          drawGemSpecularTwinkle(ctx, sx, sy, g, bob, animTimeSec);
        }
      },
    });
  }

  for (let i = 0; i < state.pickups.length; i += 1) {
    const item = state.pickups[i]!;
    const ip = lerpTransform(item, clampedAlpha, false);
    const sx = quantizeToBackingGrid(ip.x - qCamX, scale);
    const sy = quantizeToBackingGrid(ip.y - qCamY, scale);
    if (sx < -18 || sx > W + 18 || sy < -18 || sy > H + 18) continue;
    const bob = Math.round(Math.sin(state.elapsedSec * 4.5 + item.bobOffset));
    queue.push({
      sortY: ip.y - 1,
      draw: () => {
        drawContactShadow(ctx, sx, sy + 5, 5, 2, scale);
        drawAtlasSprite(ctx, atlas, item.spriteKey, 'pickup', sx, sy + bob, { backingScale: scale });
        drawPickupSpecularTwinkle(ctx, sx, sy, item, bob, animTimeSec);
      },
    });
  }

  for (let i = 0; i < state.chests.length; i += 1) {
    const chest = state.chests[i]!;
    const cp = lerpTransform(chest, clampedAlpha, false);
    const sx = quantizeToBackingGrid(cp.x - qCamX, scale);
    const sy = quantizeToBackingGrid(cp.y - qCamY, scale);
    if (sx < -28 || sx > W + 28 || sy < -32 || sy > H + 164) continue;
    const pulse = (state.tick & 8) === 0 ? 1 : 0;
    queue.push({
      sortY: cp.y,
      draw: () => {
        drawChestBeaconBack(ctx, sx, sy, chest, state.tick, animTimeSec);
        drawContactShadow(ctx, sx, sy + 1, 10, 3, scale);
        drawAtlasSprite(ctx, atlas, chest.spriteKey, 'chest', sx, sy - pulse, { backingScale: scale });
        drawChestBeaconFront(ctx, sx, sy, chest, pulse, animTimeSec);
      },
    });
  }

  for (let i = 0; i < state.props.length; i += 1) {
    const prop = state.props[i]!;
    const sx = quantizeToBackingGrid(prop.x - qCamX, scale);
    const sy = quantizeToBackingGrid(prop.y - qCamY, scale);
    if (sx < -36 || sx > W + 36 || sy < -36 || sy > H + 36) continue;
    queue.push({
      sortY: prop.y,
      draw: () => {
        drawContactShadow(ctx, sx, sy + 1, prop.radius + 1, 3, scale);
        const variant: SpriteVariant = prop.hitFlashSec > 0 ? 'flash_white' : 'base';
        drawAtlasSprite(ctx, atlas, prop.spriteKey, 'prop', sx, sy, { variant, backingScale: scale });
        drawPropUpperGlowAndMotes(ctx, prop, biome.id, sx, sy, state.tick, animTimeSec);
      },
    });
  }

  for (let i = 0; i < state.shrines.length; i += 1) {
    const shrine = state.shrines[i]!;
    const sx = quantizeToBackingGrid(shrine.x - qCamX, scale);
    const sy = quantizeToBackingGrid(shrine.y - qCamY, scale);
    if (sx < -40 || sx > W + 40 || sy < -44 || sy > H + 44) continue;
    queue.push({
      sortY: shrine.y,
      draw: () => {
        drawContactShadow(ctx, sx, sy + 1, shrine.radius + 2, 3, scale);
        const variant: SpriteVariant = shrine.spent ? 'shrine_spent' : 'base';
        drawAtlasSprite(ctx, atlas, 'prop.rune_obelisk', 'prop', sx, sy, { variant, backingScale: scale });
        drawRunicShrineUpper(ctx, shrine, sx, sy, state.tick, animTimeSec);
        if (!shrine.spent && shrine.chargeProgress > 0) {
          const pct = `${Math.round(shrine.chargeProgress * 100)}%`;
          drawPixelText(ctx, pct, Math.round(sx), Math.round(sy) - 36, {
            color: shrine.charging ? '#e0f6ff' : PALETTE.accentFrost,
            scale: 1,
            align: 'center',
            outlineColor: '#070910',
          });
        }
      },
    });
  }

  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    const ep = lerpTransform(e, clampedAlpha, false);
    const recoilX = e.prevRecoilX + (e.recoilX - e.prevRecoilX) * clampedAlpha;
    const recoilY = e.prevRecoilY + (e.recoilY - e.prevRecoilY) * clampedAlpha;
    const sx = quantizeToBackingGrid(ep.x - qCamX, scale);
    const sy = quantizeToBackingGrid(ep.y - qCamY, scale);
    const drawX = quantizeToBackingGrid(ep.x + recoilX - qCamX, scale);
    const drawY = quantizeToBackingGrid(ep.y + recoilY - qCamY, scale);
    if (sx < -44 || sx > W + 44 || sy < -56 || sy > H + 44) continue;
    const isFrozen =
      e.freezeSec > 0 ||
      state.wave.globalFreezeSec > 0 ||
      (state.wave.freezeClockSec > 0 && e.category !== 'boss');
    const bobAmp = isFrozen ? 0 : e.category === 'boss' ? 1 : 2;
    const bob = -Math.round(Math.abs(Math.sin(e.walkPhase)) * bobAmp);
    queue.push({
      sortY: ep.y,
      draw: () => {
        const shadowRx = e.category === 'boss' ? 16 : e.category === 'elite' ? 12 : e.category === 'standard' ? 8 : 6;
        if (e.category === 'boss') {
          drawBossGroundPresence(ctx, sx, sy, e, biome, animTimeSec, state.tick);
        } else if (e.waveRole === 'vanguard') {
          drawVanguardGroundRing(ctx, sx, sy, state.tick, animTimeSec);
        } else if (e.isElite) {
          drawPixelRing(ctx, sx, sy, 13, PALETTE.accentAmber, 0.48, 1, true);
        }
        drawContactShadow(ctx, sx, sy + 1, shadowRx, e.category === 'boss' ? 5 : 3, scale);
        const variant: SpriteVariant =
          e.hitWhiteTicks > 0
            ? 'flash_white'
            : e.hitFlashSec > 0
              ? e.hitFlashCrit
                ? 'flash_crit'
                : 'flash_white'
              : isFrozen
                ? 'frozen'
                : e.isElite && e.category !== 'boss'
                  ? 'elite'
                  : 'base';
        drawAtlasSprite(ctx, atlas, e.spriteKey, e.category as AtlasCategory, drawX, drawY + bob, {
          flipX: !e.faceRight,
          variant,
          backingScale: scale,
        });
        if (isFrozen) {
          drawFrozenCrystalGlints(ctx, sx, sy, shadowRx, e, animTimeSec);
        }
        drawEnemyHitStarburst(ctx, drawX, drawY + bob, e, animTimeSec);
        if (e.telegraphSec > 0 && !isFrozen) {
          const pulse = Math.floor(state.tick / 3) % 2 === 0;
          const ox = drawX + Math.round(e.aimX * 5);
          const oy = drawY + bob - 6 + Math.round(e.aimY * 5);
          const prevA = ctx.globalAlpha;
          ctx.globalAlpha = pulse ? 0.9 : 0.45;
          ctx.fillStyle = pulse ? '#ff6b57' : PALETTE.accentAmberBright;
          for (let step = 4; step <= 44; step += 6) {
            ctx.fillRect(Math.round(ox + e.aimX * step), Math.round(oy + e.aimY * step), 2, 1);
          }
          ctx.fillRect(ox - 1, oy - 1, 3, 3);
          ctx.globalAlpha = prevA;
        }
        if (e.isElite && e.category !== 'boss' && e.hp < e.maxHp) {
          const bw = 20;
          const by = sy + 4;
          ctx.fillStyle = '#090b13';
          ctx.fillRect(sx - bw / 2 - 1, by - 1, bw + 2, 4);
          ctx.fillStyle = PALETTE.accentAmber;
          ctx.fillRect(sx - bw / 2, by, Math.max(1, Math.round((bw * e.hp) / e.maxHp)), 2);
        }
      },
    });
  }

  if (state.mode !== 'title') {
    const hero = getHeroById(state.heroId);
    const sx = playerScreenX;
    const sy = playerScreenY;
    const bob = -Math.round(Math.abs(Math.sin(p.walkPhase)) * 1.6);
    queue.push({
      sortY: playerPos.y,
      draw: () => {
        if (state.revivalFlashSec > 0) {
          drawRevivalAura(ctx, sx, sy - 4, state.revivalFlashSec, state.tick);
        }
        drawContactShadow(ctx, sx, sy + 1, 9, 3, scale);
        const variant: SpriteVariant = p.hitFlashSec > 0 ? 'flash_white' : 'base';
        const blinkDim = p.invulnSec > 0 && p.hitFlashSec <= 0 && Math.floor(p.invulnSec * 24) % 2 === 0;
        const prevAlpha = ctx.globalAlpha;
        if (blinkDim) {
          ctx.globalAlpha = prevAlpha * 0.42;
        }
        drawAtlasSprite(ctx, atlas, hero.spriteKey, 'hero', sx, sy + bob, {
          flipX: !p.faceRight,
          variant,
          backingScale: scale,
        });
        ctx.globalAlpha = prevAlpha;
        const bw = 22;
        const bx = sx - bw / 2;
        const by = sy + 5;
        ctx.fillStyle = '#070910';
        ctx.fillRect(bx - 1, by - 1, bw + 2, 4);
        ctx.fillStyle = PALETTE.hpTrack;
        ctx.fillRect(bx, by, bw, 2);
        const ratio = Math.max(0, Math.min(1, p.hp / Math.max(1, p.maxHp)));
        ctx.fillStyle = state.godMode ? PALETTE.accentAmberBright : PALETTE.hpFill;
        ctx.fillRect(bx, by, Math.round(bw * ratio), 2);
      },
    });
  }

  queue.sort((a, b) => a.sortY - b.sortY);
  for (let i = 0; i < queue.length; i += 1) {
    queue[i]!.draw();
  }

  // 5. Crisp pixel-stepped weapon projectiles & sky strikes
  const renderedProjectiles: (InterpolatedRenderCoord & { readonly id: number; readonly kind: ProjectileKind })[] = [];
  for (let i = 0; i < state.projectiles.length; i += 1) {
    const pr = state.projectiles[i]!;
    const coord = drawProjectile(ctx, atlas, pr, qCamX, qCamY, clampedAlpha, W, H, scale);
    if (renderedProjectiles.length < 24) {
      renderedProjectiles.push(coord);
    }
  }

  // 5b. Crisp pixel-stepped enemy archer arrows
  for (let i = 0; i < state.enemyProjectiles.length; i += 1) {
    const ep = state.enemyProjectiles[i]!;
    const pos = lerpTransform(ep, clampedAlpha, false);
    const sx = quantizeToBackingGrid(pos.x - qCamX, scale);
    const sy = quantizeToBackingGrid(pos.y - qCamY, scale);
    if (sx < -16 || sx > W + 16 || sy < -16 || sy > H + 16) continue;
    const spd = Math.hypot(ep.vx, ep.vy) || 1;
    const nx = ep.vx / spd;
    const ny = ep.vy / spd;
    for (let seg = -4; seg <= 2; seg += 1) {
      const px = Math.round(sx + nx * seg);
      const py = Math.round(sy + ny * seg);
      ctx.fillStyle = '#0e101a';
      ctx.fillRect(px - 1, py - 1, 3, 3);
    }
    for (let seg = -4; seg <= 1; seg += 1) {
      const px = Math.round(sx + nx * seg);
      const py = Math.round(sy + ny * seg);
      ctx.fillStyle = seg <= -3 ? '#e05a4f' : PALETTE.textPrimary;
      ctx.fillRect(px, py, 1, 1);
    }
    const tipX = Math.round(sx + nx * 2);
    const tipY = Math.round(sy + ny * 2);
    ctx.fillStyle = '#ff6b57';
    ctx.fillRect(tipX - 1, tipY - 1, 2, 2);
  }

  // 6. Crisp interpolated pixel particles & atlas sprite burst VFX
  const drawParticleList = (list: readonly SimState['particles'][number][]): void => {
    for (let i = 0; i < list.length; i += 1) {
      const fx = list[i]!;
      const fxp = lerpTransform(fx, clampedAlpha, false);
      const fxAge = fx.prevAgeSec + (fx.ageSec - fx.prevAgeSec) * clampedAlpha;
      const t = Math.min(1, Math.max(0, fxAge) / Math.max(0.01, fx.lifetimeSec));
      const sx = quantizeToBackingGrid(fxp.x - qCamX, scale);
      const sy = quantizeToBackingGrid(fxp.y - qCamY, scale);
      if (fx.kind === 'ring') {
        drawPixelRing(ctx, sx, sy, Math.max(4, fx.maxRadius * t), fx.color, Math.max(0, 1 - t), 2);
      } else if (fx.kind === 'sprite_burst' && fx.spriteKey) {
        if (hasSprite(atlas.manifest, fx.spriteKey, 'pickup')) {
          const prevA = ctx.globalAlpha;
          ctx.globalAlpha = t > 0.65 ? (1 - t) / 0.35 : 1;
          drawAtlasSprite(ctx, atlas, fx.spriteKey, 'pickup', sx, sy, { backingScale: scale });
          ctx.globalAlpha = prevA;
        }
      } else {
        const prevA = ctx.globalAlpha;
        ctx.globalAlpha = t > 0.6 ? (1 - t) / 0.4 : 1;
        ctx.fillStyle = fx.color;
        ctx.fillRect(sx, sy, fx.size, fx.size);
        ctx.globalAlpha = prevA;
      }
    }
  };
  drawParticleList(state.particles);
  drawParticleList(state.juiceParticles);

  for (let i = 0; i < state.groundHazards.length; i += 1) {
    drawHexHazardBurst(ctx, state.groundHazards[i]!, qCamX, qCamY, W, H);
  }

  // 7. Ambient biome drifting motes & pixel-stepped atmospheric mood vignette
  drawBiomeForegroundAtmosphere(ctx, biome.id, qCamX, qCamY, W, H, state.tick, animTimeSec);
  if (state.mode === 'playing' && state.wave.freezeClockSec > 0) {
    drawFreezeClockBorder(ctx, W, H, state.wave.freezeClockSec, state.tick);
  }
  if (state.mode === 'playing' && state.hurtVignetteSec > 0) {
    drawPlayerHurtVignette(ctx, W, H, state.hurtVignetteSec);
  }

  if (state.screenFlashSec > 0) {
    const prevAlpha = ctx.globalAlpha;
    const isRosaryWhite = state.screenFlashColor === PALETTE.textPrimary;
    const flashDur = isRosaryWhite ? ROSARY_FLASH_SEC : REVIVAL_FLASH_SEC;
    const maxAlpha = isRosaryWhite ? 0.72 : 0.32;
    const ratio = Math.min(1, state.screenFlashSec / Math.max(0.01, flashDur));
    ctx.globalAlpha = ratio * maxAlpha;
    ctx.fillStyle = state.screenFlashColor;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = prevAlpha;
  }

  const snapshot: RenderInterpolationSnapshot = {
    tick: state.tick,
    alpha: clampedAlpha,
    backingScale: scale,
    player: {
      x: playerPos.x,
      y: playerPos.y,
      backingX: Math.round(playerPos.x * scale),
      backingY: Math.round(playerPos.y * scale),
      screenX: playerScreenX,
      screenY: playerScreenY,
    },
    camera: {
      x: focusX,
      y: focusY,
      backingX: Math.round(focusX * scale),
      backingY: Math.round(focusY * scale),
    },
    projectiles: renderedProjectiles,
  };

  // The run summary is a full-screen moment: no live HUD ghosting behind its headline
  if (state.mode === 'title' || state.mode === 'gameover' || state.mode === 'victory') {
    return snapshot;
  }

  // 8. De-overlapped, HUD-dodging floating damage numbers beneath crisp integer-locked pixel HUD
  const hudTopSafe = computeHudTopSafe(state, viewport);
  drawDamageNumbers(ctx, state, clampedAlpha, qCamX, qCamY, hudTopSafe, W, H, viewport.safeBottomLogical);
  drawHud(ctx, atlas, state, biome, viewport);
  drawNearestShrineBeacon(
    ctx,
    state,
    qCamX,
    qCamY,
    W,
    H,
    viewport.safeTopLogical,
    viewport.safeRightLogical,
    viewport.safeBottomLogical,
    viewport.safeLeftLogical,
    state.tick,
  );
  drawOffscreenChestBeacons(
    ctx,
    state,
    qCamX,
    qCamY,
    W,
    H,
    viewport.safeTopLogical,
    viewport.safeRightLogical,
    viewport.safeBottomLogical,
    viewport.safeLeftLogical,
    state.tick,
  );

  // Brief unobtrusive controls hint at run start
  if (state.mode === 'playing' && state.elapsedSec < 5.5) {
    const fade = state.elapsedSec > 4.2 ? Math.max(0, (5.5 - state.elapsedSec) / 1.3) : 0.85;
    const hint = viewport.isPortrait
      ? 'TOUCH & DRAG ANYWHERE TO MOVE'
      : 'WASD / DRAG / STICK   ESC PAUSE   F9 TOOLS';
    drawPixelText(ctx, hint, Math.round(W / 2), H - 12 - viewport.safeBottomLogical, {
      color: PALETTE.textMuted,
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
      alpha: fade,
    });
  }

  return snapshot;
}
