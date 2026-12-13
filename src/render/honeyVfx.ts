/**
 * Wave 3 Visual Honey helpers strictly aligned to the unified 1x square-pixel grid.
 *
 * Guardrails:
 * - Zero canvas radial/linear blur gradients, zero shadowBlur, zero per-frame allocations.
 * - All lighting pools, shafts, vignettes, beacons, starbursts, motes, and rune rings
 *   are emitted as crisp pixel-stepped `fillRect` geometry (`imageSmoothingEnabled = false`).
 * - Strictly anti-green palette compliant across all three biomes.
 */

import { PALETTE } from '../contracts/index.ts';
import {
  SHRINE_BEACON_MAX_DIST_PX,
  hashCoords2D,
  type BiomeDefinition,
  type BiomeId,
  type ChestEntity,
  type EnemyEntity,
  type GroundHazardEntity,
  type ProjectileEntity,
  type RunicShrineEntity,
  type SimState,
  type WorldPickupEntity,
  type WorldPropEntity,
  type XpGemEntity,
} from '../sim/index.ts';

interface EnemyHitBurstRecord {
  startSec: number;
  crit: boolean;
}

const BOSS_BANNER_DURATION_SEC = 3.2;
const BOSS_SHOCKWAVE_DURATION_SEC = 1.45;
const HIT_BURST_DURATION_SEC = 0.095;
const MAX_TRACKED_HIT_BURSTS = 160;

const bossFirstSeenSec = new Map<number, number>();
const enemyHitBursts = new Map<number, EnemyHitBurstRecord>();
const activeBossIds = new Set<number>();
const activeEnemyIds = new Set<number>();
let lastTrackedTick = -1;
let lastTrackedSeed = -1;
let lastTrackedBiome: BiomeId | '' = '';

function resetTracking(): void {
  bossFirstSeenSec.clear();
  enemyHitBursts.clear();
}

/**
 * Synchronizes lightweight render-only VFX timers (boss entrance ripples and fresh
 * enemy hit starburst decay) with the current simulation state without mutating `src/sim/`.
 */
export function syncHoneyVfxFrame(state: Readonly<SimState>): void {
  if (
    state.tick < lastTrackedTick ||
    state.seed !== lastTrackedSeed ||
    state.biomeId !== lastTrackedBiome ||
    state.mode === 'title'
  ) {
    resetTracking();
  }
  lastTrackedTick = state.tick;
  lastTrackedSeed = state.seed;
  lastTrackedBiome = state.biomeId;

  activeBossIds.clear();
  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    if (e.hp <= 0) continue;
    if (e.category === 'boss') {
      activeBossIds.add(e.id);
      if (!bossFirstSeenSec.has(e.id)) {
        const awakenBanner = `${e.name.toUpperCase()} AWAKENS`;
        const bannerOffset =
          state.bannerTimerSec > 0 && state.bannerText === awakenBanner
            ? Math.max(0, BOSS_BANNER_DURATION_SEC - state.bannerTimerSec)
            : 0;
        bossFirstSeenSec.set(e.id, Math.max(0, state.elapsedSec - bannerOffset));
      }
    }
    if (e.hitWhiteTicks > 0) {
      const existing = enemyHitBursts.get(e.id);
      if (!existing || state.elapsedSec - existing.startSec >= 0.03) {
        if (enemyHitBursts.size < MAX_TRACKED_HIT_BURSTS || existing) {
          enemyHitBursts.set(e.id, { startSec: state.elapsedSec, crit: e.hitFlashCrit });
        }
      } else if (e.hitFlashCrit) {
        existing.crit = true;
      }
    }
  }

  for (const id of bossFirstSeenSec.keys()) {
    if (!activeBossIds.has(id)) {
      bossFirstSeenSec.delete(id);
    }
  }

  if (enemyHitBursts.size > 0) {
    activeEnemyIds.clear();
    for (let i = 0; i < state.enemies.length; i += 1) {
      activeEnemyIds.add(state.enemies[i]!.id);
    }
    for (const [id, rec] of enemyHitBursts) {
      if (!activeEnemyIds.has(id) || state.elapsedSec - rec.startSec > HIT_BURST_DURATION_SEC) {
        enemyHitBursts.delete(id);
      }
    }
  }
}

/** Crisp pixel-stepped horizontal scanline ellipse (zero radial gradients or soft blur). */
export function drawQuantizedLightPool(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  alpha: number,
  step = 2,
  ditherRim = false,
): void {
  if (alpha <= 0.004 || rx < 2 || ry < 1) return;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.fillStyle = color;
  const x0 = Math.round(cx);
  const y0 = Math.round(cy);
  const s = step > 1 ? 2 : 1;
  const invRy = 1 / Math.max(1, ry);
  for (let dy = -ry; dy <= ry; dy += s) {
    const ny = dy * invRy;
    const radial = 1 - ny * ny;
    if (radial <= 0) continue;
    const rawSpan = Math.floor(rx * Math.sqrt(radial));
    const span = rawSpan - (rawSpan % s);
    if (span < s) continue;
    ctx.fillRect(x0 - span, y0 + dy, span * 2, s);
    if (ditherRim && ((Math.abs(dy) / s) & 1) === 0 && span >= s * 3) {
      ctx.fillRect(x0 - span - s, y0 + dy, s, s);
      ctx.fillRect(x0 + span, y0 + dy, s, s);
    }
  }
  ctx.globalAlpha = prev;
}

/** Crisp rotating integer-snapped elliptical pixel rune ring with optional cardinal ticks. */
function drawQuantizedEllipseRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  alpha: number,
  thickness: number,
  dashed: boolean,
  phaseOffsetRad: number,
  ratioY = 0.72,
): void {
  const r = Math.round(radius);
  if (r < 3 || alpha <= 0.004) return;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.fillStyle = color;
  const steps = Math.max(20, Math.min(180, r * 3));
  const x0 = Math.round(cx);
  const y0 = Math.round(cy);
  for (let i = 0; i < steps; i += 1) {
    if (dashed && Math.floor(i / 3) % 2 === 1) continue;
    const ang = phaseOffsetRad + (Math.PI * 2 * i) / steps;
    const px = x0 + Math.round(Math.cos(ang) * r);
    const py = y0 + Math.round(Math.sin(ang) * r * ratioY);
    ctx.fillRect(px, py, thickness, thickness);
  }
  ctx.globalAlpha = prev;
}

/** Crisp clockwise integer-snapped elliptical pixel arc for Runic Shrine charge rings. */
function drawQuantizedEllipseArc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ratioY: number,
  startRad: number,
  fraction: number,
  color: string,
  alpha: number,
  thickness: number,
): void {
  const clamped = Math.max(0, Math.min(1, fraction));
  const r = Math.round(radius);
  if (r < 3 || clamped <= 0.002 || alpha <= 0.004) return;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.fillStyle = color;
  const totalSteps = Math.max(28, Math.min(220, r * 4));
  const arcSteps = Math.max(1, Math.round(totalSteps * clamped));
  const x0 = Math.round(cx);
  const y0 = Math.round(cy);
  const offset = thickness > 1 ? -Math.floor(thickness / 2) : 0;
  for (let i = 0; i <= arcSteps; i += 1) {
    const ang = startRad + (Math.PI * 2 * i) / totalSteps;
    const px = x0 + Math.round(Math.cos(ang) * r) + offset;
    const py = y0 + Math.round(Math.sin(ang) * r * ratioY) + offset;
    ctx.fillRect(px, py, thickness, thickness);
  }
  ctx.globalAlpha = prev;
}

const SHRINE_RING_RATIO_Y = 0.78;
const HEX_RING_RATIO_Y = 0.78;

/**
 * Ground-layer crisp 1x pixel-stepped concentric rune warning circle for HEX BARRAGE hazards.
 * Draws a pulsing crimson/amber outer perimeter ring + expanding inner countdown fill ring,
 * transitioning into an incandescent pixel blast flash on detonation (zero mixels, zero blur).
 */
export function drawHexHazardGround(
  ctx: CanvasRenderingContext2D,
  hazard: Readonly<GroundHazardEntity>,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
  tick: number,
  timeSec: number,
): void {
  const sx = Math.round(hazard.x - qCamX);
  const sy = Math.round(hazard.y - qCamY);
  const r = Math.max(8, Math.round(hazard.radius));
  const ry = Math.max(6, Math.round(r * HEX_RING_RATIO_Y));
  if (sx < -r - 18 || sx > viewW + r + 18 || sy < -ry - 18 || sy > viewH + ry + 18) {
    return;
  }

  const prev = ctx.globalAlpha;

  if (hazard.detonated) {
    if (hazard.detonateFlashSec <= 0) {
      return;
    }
    const f = Math.max(
      0,
      Math.min(1, 1 - hazard.detonateFlashSec / Math.max(0.01, hazard.detonateFlashDurationSec)),
    );
    const fade = 1 - f;
    const blastR = r + Math.round(f * 8);
    const blastRy = Math.max(6, Math.round(blastR * HEX_RING_RATIO_Y));

    // Scorched detonation ember bed + early incandescent flash core
    drawQuantizedLightPool(ctx, sx, sy, blastR, blastRy, '#5e141e', fade * 0.42, 2, true);
    if (f < 0.45) {
      const coreFade = 1 - f / 0.45;
      drawQuantizedLightPool(ctx, sx, sy, Math.round(r * 0.85), Math.round(ry * 0.85), PALETTE.accentAmber, coreFade * 0.56, 2, true);
      drawQuantizedLightPool(ctx, sx, sy, Math.round(r * 0.48), Math.round(ry * 0.48), '#ffd18c', coreFade * 0.65, 2, false);
    }
    drawQuantizedEllipseRing(ctx, sx, sy, blastR, PALETTE.accentEmber, fade * 0.96, 2, false, 0, HEX_RING_RATIO_Y);
    drawQuantizedEllipseRing(
      ctx,
      sx,
      sy,
      Math.max(5, blastR - 3),
      f < 0.35 ? PALETTE.textPrimary : PALETTE.accentAmberBright,
      fade * 0.9,
      1,
      false,
      0,
      HEX_RING_RATIO_Y,
    );
    ctx.globalAlpha = prev;
    return;
  }

  const progress = Math.max(
    0,
    Math.min(1, 1 - hazard.remainingWindupSec / Math.max(0.01, hazard.windupSec)),
  );
  const urgent = progress >= 0.72;
  const pulseDiv = urgent ? 4 : 8;
  const pulseOn = (Math.floor((tick + hazard.id * 3) / pulseDiv) & 1) === 0;

  // 1. Dark crimson ground warning bed
  drawQuantizedLightPool(ctx, sx, sy, r, ry, '#4e1019', 0.22 + progress * 0.18, 2, true);

  // 2. Filling inner countdown disc & expanding crisp inner pixel ring
  const innerR = Math.max(4, Math.round(4 + (r - 5) * progress));
  const innerRy = Math.max(3, Math.round(innerR * HEX_RING_RATIO_Y));
  drawQuantizedLightPool(
    ctx,
    sx,
    sy,
    innerR,
    innerRy,
    urgent ? PALETTE.accentAmber : PALETTE.accentEmber,
    0.14 + progress * 0.22,
    2,
    true,
  );
  drawQuantizedEllipseRing(
    ctx,
    sx,
    sy,
    innerR,
    progress > 0.86 ? PALETTE.textPrimary : urgent ? PALETTE.accentAmberBright : PALETTE.accentAmber,
    0.94,
    2,
    false,
    0,
    HEX_RING_RATIO_Y,
  );

  // 3. Dark contrast cradle + pulsing crimson/amber outer perimeter warning ring
  const outerColor = urgent
    ? pulseOn
      ? PALETTE.accentAmberBright
      : PALETTE.accentEmber
    : pulseOn
      ? PALETTE.accentEmber
      : PALETTE.accentAmber;
  drawQuantizedEllipseRing(ctx, sx, sy, r + 1, '#090b13', 0.78, 1, false, 0, HEX_RING_RATIO_Y);
  drawQuantizedEllipseRing(
    ctx,
    sx,
    sy,
    r,
    outerColor,
    urgent ? 0.98 : 0.88,
    urgent && pulseOn ? 2 : 1,
    false,
    0,
    HEX_RING_RATIO_Y,
  );
  drawQuantizedEllipseRing(
    ctx,
    sx,
    sy,
    Math.max(5, r - 3),
    pulseOn ? PALETTE.accentAmber : PALETTE.accentEmber,
    0.58,
    1,
    true,
    -(timeSec * 1.45 + hazard.id),
    HEX_RING_RATIO_Y,
  );

  // 4. Eight crisp integer-snapped rune diamond pips around outer perimeter + center crosshair
  const rot = timeSec * 0.65 + (hazard.id % 8) * 0.35;
  for (let i = 0; i < 8; i += 1) {
    const ang = rot + (Math.PI * 2 * i) / 8;
    const px = sx + Math.round(Math.cos(ang) * r);
    const py = sy + Math.round(Math.sin(ang) * r * HEX_RING_RATIO_Y);
    const cardinal = (i & 1) === 0;
    ctx.globalAlpha = prev * (cardinal ? 0.96 : 0.72);
    ctx.fillStyle = cardinal ? PALETTE.accentAmberBright : PALETTE.accentEmber;
    ctx.fillRect(px - 1, py, 3, 1);
    ctx.fillRect(px, py - 1, 1, 3);
    if (cardinal) {
      ctx.fillStyle = PALETTE.textPrimary;
      ctx.fillRect(px, py, 1, 1);
    }
  }

  ctx.globalAlpha = prev * (pulseOn ? 0.95 : 0.68);
  ctx.fillStyle = urgent ? PALETTE.textPrimary : PALETTE.accentAmberBright;
  ctx.fillRect(sx - 3, sy, 7, 1);
  ctx.fillRect(sx, sy - 2, 1, 5);
  ctx.fillStyle = PALETTE.accentEmber;
  ctx.fillRect(sx - 1, sy - 1, 3, 3);
  ctx.fillStyle = PALETTE.textPrimary;
  ctx.fillRect(sx, sy, 1, 1);

  ctx.globalAlpha = prev;
}

/** Upper-layer crisp detonation flash burst & starburst when a HEX BARRAGE rune detonates. */
export function drawHexHazardBurst(
  ctx: CanvasRenderingContext2D,
  hazard: Readonly<GroundHazardEntity>,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
): void {
  if (!hazard.detonated || hazard.detonateFlashSec <= 0) {
    return;
  }
  const sx = Math.round(hazard.x - qCamX);
  const sy = Math.round(hazard.y - qCamY);
  const r = Math.max(8, Math.round(hazard.radius));
  if (sx < -r - 24 || sx > viewW + r + 24 || sy < -64 || sy > viewH + r + 24) {
    return;
  }

  const f = Math.max(
    0,
    Math.min(1, 1 - hazard.detonateFlashSec / Math.max(0.01, hazard.detonateFlashDurationSec)),
  );
  const fade = 1 - f;
  const prev = ctx.globalAlpha;

  // Brief gothic crimson/amber energy pillar on initial detonation frames
  if (f < 0.48) {
    const colFade = 1 - f / 0.48;
    const colH = Math.round(28 + r * 0.9);
    const outerW = Math.max(6, Math.round(r * 0.48 * colFade));
    const innerW = Math.max(2, Math.round(outerW * 0.45));
    ctx.fillStyle = PALETTE.accentEmber;
    ctx.globalAlpha = prev * colFade * 0.45;
    ctx.fillRect(sx - (outerW >> 1), sy - colH, outerW, colH);
    ctx.fillStyle = PALETTE.accentAmberBright;
    ctx.globalAlpha = prev * colFade * 0.72;
    ctx.fillRect(sx - (innerW >> 1), sy - colH, innerW, colH);
    ctx.fillStyle = PALETTE.textPrimary;
    ctx.globalAlpha = prev * colFade * 0.88;
    ctx.fillRect(sx, sy - Math.round(colH * 0.85), 1, Math.round(colH * 0.85));
  }

  // Crisp 8-point starburst pop centered on the rune blast
  const arm = Math.round((10 + r * 0.25) * (0.55 + fade * 0.45));
  const diag = Math.round(arm * 0.55 * fade);
  drawPixelStarburst(
    ctx,
    sx,
    sy - 3,
    arm,
    diag,
    f < 0.3 ? PALETTE.accentAmberBright : PALETTE.accentEmber,
    PALETTE.textPrimary,
    fade * 0.96,
  );
  ctx.globalAlpha = prev;
}

/** Crisp 1x iron-crimson ground signifier beneath knockback-resistant VANGUARD WAVE enemies. */
export function drawVanguardGroundRing(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  tick: number,
  timeSec: number,
): void {
  const x0 = Math.round(sx);
  const y0 = Math.round(sy);
  const pulse = (Math.floor(tick / 12) & 1) === 0 ? 1 : 0;
  const r = 14 + pulse;
  const prev = ctx.globalAlpha;

  drawQuantizedEllipseRing(ctx, x0, y0, r + 1, '#090b13', 0.65, 1, false, 0, 0.7);
  drawQuantizedEllipseRing(ctx, x0, y0, r, PALETTE.accentEmber, 0.82, 1, false, 0, 0.7);
  drawQuantizedEllipseRing(ctx, x0, y0, r - 2, PALETTE.accentAmberBright, 0.45, 1, true, timeSec * 0.6, 0.7);
  ctx.globalAlpha = prev * 0.9;
  ctx.fillStyle = PALETTE.accentAmberBright;
  ctx.fillRect(x0 - r, y0, 2, 1);
  ctx.fillRect(x0 + r - 1, y0, 2, 1);
  ctx.fillRect(x0, y0 - Math.round(r * 0.7), 1, 2);
  ctx.fillRect(x0, y0 + Math.round(r * 0.7) - 1, 1, 2);
  ctx.globalAlpha = prev;
}

/** Ground-layer pixel-stepped cyan rune circle and clockwise charging progress arc beneath a Runic Shrine. */
export function drawRunicShrineGround(
  ctx: CanvasRenderingContext2D,
  shrine: Readonly<RunicShrineEntity>,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
  tick: number,
  timeSec: number,
): void {
  const sx = Math.round(shrine.x - qCamX);
  const sy = Math.round(shrine.y - qCamY);
  const outerR = Math.round(shrine.chargeRadius);
  if (sx < -outerR - 16 || sx > viewW + outerR + 16 || sy < -outerR - 16 || sy > viewH + outerR + 16) {
    return;
  }
  if (shrine.spent) {
    // Extinguished weathered stone footprint only; active rune ring is permanently gone.
    drawQuantizedEllipseRing(ctx, sx, sy, 15, '#0b0e18', 0.34, 1, false, 0, 0.66);
    return;
  }

  const h = hashCoords2D(shrine.id, Math.round(shrine.x), 389);
  const stepBeat = (Math.floor((tick + (h & 31)) / 12) + h) & 3;
  const pulse = stepBeat === 1 || stepBeat === 2 ? 2 : 0;
  const progress = Math.max(0, Math.min(1, shrine.chargeProgress));
  const active = shrine.charging;
  const prev = ctx.globalAlpha;

  // Ambient cyan pools under the obelisk plus a subtle expanding quantized charge disc while filling.
  drawQuantizedLightPool(ctx, sx, sy - 1, 34 + pulse, 22 + (pulse >> 1), '#4ea8b8', active ? 0.17 : 0.11, 2, true);
  drawQuantizedLightPool(ctx, sx, sy - 1, 18 + pulse, 12, PALETTE.accentFrost, active ? 0.2 : 0.13, 2, false);
  if (active) {
    drawQuantizedLightPool(ctx, sx, sy, outerR, Math.round(outerR * SHRINE_RING_RATIO_Y), PALETTE.accentFrost, 0.06, 2, false);
  }
  if (progress > 0) {
    const fillR = Math.max(10, Math.round(10 + (outerR - 12) * progress));
    drawQuantizedLightPool(
      ctx,
      sx,
      sy,
      fillR,
      Math.max(8, Math.round(fillR * SHRINE_RING_RATIO_Y)),
      '#56b4c4',
      0.09 + progress * 0.09,
      2,
      true,
    );
  }

  // Dark contrast cradle ring + crisp outer rune perimeter ring aligned with the 52px charge radius.
  drawQuantizedEllipseRing(ctx, sx, sy, outerR + 1, '#090b13', 0.62, 1, false, 0, SHRINE_RING_RATIO_Y);
  drawQuantizedEllipseRing(
    ctx,
    sx,
    sy,
    outerR,
    active ? PALETTE.accentFrost : '#56b4c4',
    active ? 0.88 : 0.68,
    1,
    !active,
    active ? 0 : timeSec * 0.18 + h,
    SHRINE_RING_RATIO_Y,
  );
  drawQuantizedEllipseRing(
    ctx,
    sx,
    sy,
    21,
    active ? '#b4e6f7' : PALETTE.accentArcane,
    active ? 0.56 : 0.38,
    1,
    true,
    -(timeSec * (active ? 0.95 + progress * 1.1 : 0.35) + h),
    0.68,
  );

  // 8 integer-snapped rune diamond pips anchoring the hold circle silhouette.
  const pipRot = timeSec * (active ? 0.42 : 0.14) + (h % 16) * 0.2;
  for (let i = 0; i < 8; i += 1) {
    const ang = pipRot + (Math.PI * 2 * i) / 8;
    const px = sx + Math.round(Math.cos(ang) * outerR);
    const py = sy + Math.round(Math.sin(ang) * outerR * SHRINE_RING_RATIO_Y);
    const cardinal = (i & 1) === 0;
    ctx.globalAlpha = prev * (active ? 0.95 : cardinal ? 0.84 : 0.58);
    ctx.fillStyle = active || cardinal ? '#b4e6f7' : PALETTE.accentFrost;
    ctx.fillRect(px - 1, py, 3, 1);
    ctx.fillRect(px, py - 1, 1, 3);
    if (cardinal) {
      ctx.fillStyle = PALETTE.textPrimary;
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Dual pixel-stepped clockwise progress arcs (outer ring + tight pedestal collar).
  if (progress > 0) {
    const startRad = -Math.PI / 2;
    drawQuantizedEllipseArc(ctx, sx, sy, outerR - 2, SHRINE_RING_RATIO_Y, startRad, progress, '#090b13', 0.55, 3);
    drawQuantizedEllipseArc(
      ctx,
      sx,
      sy,
      outerR - 2,
      SHRINE_RING_RATIO_Y,
      startRad,
      progress,
      active ? '#b4e6f7' : '#56b4c4',
      active ? 0.96 : 0.72,
      2,
    );
    drawQuantizedEllipseArc(ctx, sx, sy, 16, 0.68, startRad, progress, '#090b13', 0.6, 3);
    drawQuantizedEllipseArc(ctx, sx, sy, 16, 0.68, startRad, progress, active ? '#e0f6ff' : PALETTE.accentFrost, active ? 0.95 : 0.7, 2);

    const tipAng = startRad + Math.PI * 2 * progress;
    const tipX = sx + Math.round(Math.cos(tipAng) * (outerR - 2));
    const tipY = sy + Math.round(Math.sin(tipAng) * (outerR - 2) * SHRINE_RING_RATIO_Y);
    drawSparkleGlint(ctx, tipX, tipY, active ? 3 : 2, '#b4e6f7', PALETTE.textPrimary, active ? 0.98 : 0.68);
  }

  ctx.globalAlpha = prev;
}

/** Upper pillar glow and rising pixel rune motes atop an uncharged Runic Shrine. */
export function drawRunicShrineUpper(
  ctx: CanvasRenderingContext2D,
  shrine: Readonly<RunicShrineEntity>,
  sx: number,
  sy: number,
  tick: number,
  timeSec: number,
): void {
  if (shrine.spent) return;
  const h = hashCoords2D(shrine.id, Math.round(shrine.y), 641);
  const pulse = (Math.floor((tick + h) / 7) & 3) === 1 ? 1 : 0;
  const active = shrine.charging;
  const progress = Math.max(0, Math.min(1, shrine.chargeProgress));
  const prev = ctx.globalAlpha;

  drawQuantizedLightPool(
    ctx,
    sx,
    sy - 15,
    (active ? 14 : 11) + pulse,
    (active ? 16 : 13) + pulse,
    active ? '#b4e6f7' : PALETTE.accentFrost,
    active ? 0.24 + progress * 0.08 : 0.16,
    2,
    false,
  );

  const moteCount = active ? 8 : 3;
  for (let i = 0; i < moteCount; i += 1) {
    const speed = active ? 0.85 + (i % 3) * 0.24 + progress * 0.45 : 0.52 + i * 0.08;
    const cycle = posMod(timeSec * speed + ((h + i * 31) % 100) * 0.01, 1);
    const spread = active ? (i < 3 ? 7 : 18) : 6;
    const mx = Math.round(sx + Math.sin(cycle * Math.PI * 2 + i * 2.1 + h) * spread);
    const my = Math.round(sy - 6 - cycle * (active ? 32 : 20));
    const fade = cycle < 0.18 ? cycle / 0.18 : cycle > 0.7 ? (1 - cycle) / 0.3 : 1;
    ctx.globalAlpha = prev * fade * (active ? 0.95 : 0.82);
    ctx.fillStyle = i % 3 === 0 ? '#eef0f7' : i % 2 === 0 ? '#b4e6f7' : '#d8ccff';
    ctx.fillRect(mx, my, 1, active && i % 2 === 0 && cycle < 0.55 ? 2 : 1);
  }

  if (active) {
    const glintR = (Math.floor(tick / 5) & 1) === 0 ? 3 : 2;
    drawSparkleGlint(ctx, sx, sy - 27, glintR, '#b4e6f7', '#eef0f7', 0.92);
  }
  ctx.globalAlpha = prev;
}

/** Subtle off-screen cyan pixel edge chevron pointing toward the nearest uncharged Runic Shrine within range. */
export function drawNearestShrineBeacon(
  ctx: CanvasRenderingContext2D,
  state: Readonly<SimState>,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
  safeTop: number,
  safeRight: number,
  safeBottom: number,
  safeLeft: number,
  tick: number,
): void {
  if (state.mode !== 'playing' || state.shrines.length === 0) return;
  const px = state.player.x;
  const py = state.player.y;
  const maxSq = SHRINE_BEACON_MAX_DIST_PX * SHRINE_BEACON_MAX_DIST_PX;
  let nearest: RunicShrineEntity | null = null;
  let bestSq = maxSq;

  for (let i = 0; i < state.shrines.length; i += 1) {
    const shrine = state.shrines[i]!;
    if (shrine.spent) continue;
    const dx = shrine.x - px;
    const dy = shrine.y - py;
    const d2 = dx * dx + dy * dy;
    if (d2 <= bestSq) {
      bestSq = d2;
      nearest = shrine;
    }
  }
  if (!nearest) return;

  const targetX = nearest.x - qCamX;
  const targetY = nearest.y - 12 - qCamY;
  if (targetX >= 10 && targetX <= viewW - 10 && targetY >= 10 && targetY <= viewH - 10) {
    return;
  }

  const cx = viewW * 0.5;
  const cy = viewH * 0.5;
  const dx = targetX - cx;
  const dy = targetY - cy;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return;
  const ux = dx / len;
  const uy = dy / len;

  const minX = safeLeft + 11;
  const maxX = Math.max(minX + 4, viewW - safeRight - 11);
  const minY = safeTop + 17;
  const maxY = Math.max(minY + 4, viewH - safeBottom - 13);

  const tx = ux > 1e-5 ? (maxX - cx) / ux : ux < -1e-5 ? (minX - cx) / ux : Number.POSITIVE_INFINITY;
  const ty = uy > 1e-5 ? (maxY - cy) / uy : uy < -1e-5 ? (minY - cy) / uy : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  const bx = Math.max(minX, Math.min(maxX, Math.round(cx + ux * t)));
  const by = Math.max(minY, Math.min(maxY, Math.round(cy + uy * t)));

  const dist = Math.sqrt(bestSq);
  const pulse = (Math.floor(tick / 14) & 1) === 0 ? 0.88 : 0.68;
  const closeness = dist < 700 ? 1 : 0.86;
  const perpX = -uy;
  const perpY = ux;
  const tipX = Math.round(bx + ux * 3);
  const tipY = Math.round(by + uy * 3);
  const tailX = Math.round(bx - ux * 2);
  const tailY = Math.round(by - uy * 2);
  const leftX = Math.round(bx - ux * 2 + perpX * 3);
  const leftY = Math.round(by - uy * 2 + perpY * 3);
  const rightX = Math.round(bx - ux * 2 - perpX * 3);
  const rightY = Math.round(by - uy * 2 - perpY * 3);
  const midLX = Math.round(bx + ux * 0.5 + perpX * 1.5);
  const midLY = Math.round(by + uy * 0.5 + perpY * 1.5);
  const midRX = Math.round(bx + ux * 0.5 - perpX * 1.5);
  const midRY = Math.round(by + uy * 0.5 - perpY * 1.5);

  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * pulse * closeness;
  ctx.fillStyle = '#090b13';
  const outlinePts: readonly (readonly [number, number])[] = [
    [tipX, tipY],
    [midLX, midLY],
    [midRX, midRY],
    [leftX, leftY],
    [rightX, rightY],
    [bx, by],
    [tailX, tailY],
  ];
  for (let i = 0; i < outlinePts.length; i += 1) {
    const pt = outlinePts[i]!;
    ctx.fillRect(pt[0] - 1, pt[1] - 1, 3, 3);
  }
  ctx.fillStyle = '#4ea8b8';
  ctx.fillRect(leftX, leftY, 1, 1);
  ctx.fillRect(rightX, rightY, 1, 1);
  ctx.fillRect(tailX, tailY, 1, 1);
  ctx.fillStyle = PALETTE.accentFrost;
  ctx.fillRect(midLX, midLY, 1, 1);
  ctx.fillRect(midRX, midRY, 1, 1);
  ctx.fillRect(bx, by, 1, 1);
  ctx.fillStyle = '#e0f6ff';
  ctx.fillRect(tipX, tipY, 1, 1);
  ctx.globalAlpha = prev;
}

/** Crisp integer `+` jewel specular sparkle glint with incandescent core pixel. */
export function drawSparkleGlint(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  coreColor: string,
  alpha: number,
): void {
  if (radius < 1 || alpha <= 0.01) return;
  const x = Math.round(cx);
  const y = Math.round(cy);
  const r = Math.round(radius);
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.fillStyle = color;
  ctx.fillRect(x - r, y, r * 2 + 1, 1);
  ctx.fillRect(x, y - r, 1, r * 2 + 1);
  ctx.fillStyle = coreColor;
  ctx.fillRect(x, y, 1, 1);
  ctx.globalAlpha = prev;
}

/** Crisp 4- or 8-point pixel-stepped impact/cast starburst (zero rotation smoothing). */
export function drawPixelStarburst(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  armLen: number,
  diagLen: number,
  outerColor: string,
  coreColor: string,
  alpha: number,
): void {
  if (armLen < 2 || alpha <= 0.01) return;
  const x = Math.round(cx);
  const y = Math.round(cy);
  const arm = Math.round(armLen);
  const diag = Math.round(diagLen);
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;

  ctx.fillStyle = outerColor;
  ctx.fillRect(x - arm, y, arm * 2 + 1, 1);
  ctx.fillRect(x, y - arm, 1, arm * 2 + 1);
  if (arm >= 5) {
    const mid = Math.max(1, Math.floor(arm * 0.4));
    ctx.fillRect(x - mid, y - 1, mid * 2 + 1, 3);
    ctx.fillRect(x - 1, y - mid, 3, mid * 2 + 1);
  }
  for (let d = 1; d <= diag; d += 1) {
    ctx.fillRect(x - d, y - d, 1, 1);
    ctx.fillRect(x + d, y - d, 1, 1);
    ctx.fillRect(x - d, y + d, 1, 1);
    ctx.fillRect(x + d, y + d, 1, 1);
  }

  ctx.fillStyle = coreColor;
  const coreArm = Math.max(1, Math.floor(arm * 0.45));
  ctx.fillRect(x - coreArm, y, coreArm * 2 + 1, 1);
  ctx.fillRect(x, y - coreArm, 1, coreArm * 2 + 1);
  if (arm >= 6) {
    ctx.fillRect(x - 1, y - 1, 3, 3);
  }
  ctx.globalAlpha = prev;
}

function posMod(value: number, period: number): number {
  const m = value % period;
  return m < 0 ? m + period : m;
}

/**
 * World-anchored pixel-stepped ground light shafts rendered strictly beneath actors
 * so silhouettes keep maximum contrast while each biome gains architectural depth.
 */
export function drawBiomeGroundAtmosphere(
  ctx: CanvasRenderingContext2D,
  biomeId: BiomeId,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
  timeSec: number,
): void {
  const prev = ctx.globalAlpha;
  const sliceH = 4;

  if (biomeId === 'ember_sanctum') {
    // Diagonal cathedral stained-glass shafts slanting cleanly across the copper-teal nave
    const period = 152;
    const slope = 0.56;
    const baseOffset = -posMod(qCamX - qCamY * slope, period);
    const shimmer = 0.92 + Math.sin(Math.floor(timeSec * 4) * 0.7) * 0.08;

    for (let sxStart = baseOffset - period; sxStart < viewW + period; sxStart += period) {
      const originX = Math.round(sxStart);
      // Outer pale oxidized-teal stained-glass beam
      ctx.fillStyle = '#82d0df';
      ctx.globalAlpha = prev * 0.052 * shimmer;
      for (let y = 0; y < viewH; y += sliceH) {
        const bx = originX + Math.round((y * slope) / 2) * 2;
        if (bx + 42 < 0 || bx > viewW) continue;
        ctx.fillRect(bx, y, 36, sliceH);
      }
      // Inner brighter narrow beam column
      ctx.fillStyle = '#bae6fd';
      ctx.globalAlpha = prev * 0.046 * shimmer;
      for (let y = 0; y < viewH; y += sliceH) {
        const bx = originX + 10 + Math.round((y * slope) / 2) * 2;
        if (bx + 18 < 0 || bx > viewW) continue;
        ctx.fillRect(bx, y, 14, sliceH);
      }
      // Crisp secondary mullion sliver offset beside the main lancet window ray
      ctx.fillStyle = PALETTE.accentAmberBright;
      ctx.globalAlpha = prev * 0.028 * shimmer;
      for (let y = 0; y < viewH; y += sliceH) {
        const bx = originX + 44 + Math.round((y * slope) / 2) * 2;
        if (bx + 8 < 0 || bx > viewW) continue;
        ctx.fillRect(bx, y, 6, sliceH);
      }
    }

    // Subtle warm central aisle floor bounce highlights anchored along the sanctuary nave
    const naveScreenY = Math.round(-qCamY);
    if (naveScreenY > -68 && naveScreenY < viewH + 68) {
      const tileSpan = 152;
      const firstX = -posMod(qCamX + 42, tileSpan);
      for (let ax = firstX - tileSpan; ax < viewW + tileSpan; ax += tileSpan) {
        drawQuantizedLightPool(ctx, ax + 54, naveScreenY, 28, 12, '#8cd3de', 0.055 * shimmer, 2, true);
        drawQuantizedLightPool(ctx, ax + 54, naveScreenY, 14, 6, '#eef0f7', 0.036 * shimmer, 2, false);
      }
    }
  } else if (biomeId === 'ashwood_courtyard') {
    // Broad, whisper-subtle cool silver-indigo moonlight diagonal sweeps across dark flagstones
    const period = 208;
    const slope = 0.44;
    const baseOffset = -posMod(qCamX - qCamY * slope, period);
    ctx.fillStyle = '#a5b8e8';
    for (let sxStart = baseOffset - period; sxStart < viewW + period; sxStart += period) {
      const originX = Math.round(sxStart);
      ctx.globalAlpha = prev * 0.028;
      for (let y = 0; y < viewH; y += sliceH) {
        const bx = originX + Math.round((y * slope) / 2) * 2;
        if (bx + 54 < 0 || bx > viewW) continue;
        ctx.fillRect(bx, y, 48, sliceH);
      }
      ctx.globalAlpha = prev * 0.022;
      for (let y = 0; y < viewH; y += sliceH) {
        const bx = originX + 16 + Math.round((y * slope) / 2) * 2;
        if (bx + 18 < 0 || bx > viewW) continue;
        ctx.fillRect(bx, y, 16, sliceH);
      }
    }
  } else {
    // Dusk Iron Moor: faint diagonal dusk slate-plum low-sun grazing shafts
    const period = 188;
    const slope = -0.62;
    const baseOffset = -posMod(qCamX - qCamY * slope, period);
    ctx.fillStyle = '#9a4f5e';
    ctx.globalAlpha = prev * 0.026;
    for (let sxStart = baseOffset - period; sxStart < viewW + period; sxStart += period) {
      const originX = Math.round(sxStart);
      for (let y = 0; y < viewH; y += sliceH) {
        const bx = originX + Math.round((y * slope) / 2) * 2;
        if (bx + 36 < 0 || bx > viewW) continue;
        ctx.fillRect(bx, y, 32, sliceH);
      }
    }
  }

  ctx.globalAlpha = prev;
}

/**
 * Per-prop flickering 2-step concentric quantized floor light pool for braziers,
 * lampposts, candelabras, and glowing rune obelisks (asynchronously phased per prop).
 */
export function drawPropLightPool(
  ctx: CanvasRenderingContext2D,
  prop: Readonly<WorldPropEntity>,
  biome: Readonly<BiomeDefinition>,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
  tick: number,
): void {
  const isObelisk = prop.spriteKey === 'prop.rune_obelisk';
  if (!prop.emitsFire && !isObelisk) return;

  const sx = prop.x - qCamX;
  const sy = prop.y - qCamY;
  if (sx < -68 || sx > viewW + 68 || sy < -68 || sy > viewH + 68) return;

  const h = hashCoords2D(prop.id, Math.round(prop.x), 271);
  const cadence = prop.spriteKey === 'prop.lamppost' ? 11 : prop.spriteKey === 'prop.candelabra' ? 6 : 7;
  const stepPhase = (Math.floor((tick + (h & 63)) / cadence) + h) & 7;
  const flickerR = stepPhase === 1 || stepPhase === 5 ? 2 : stepPhase === 3 ? -2 : 0;
  const flickerA = stepPhase === 1 || stepPhase === 5 ? 1.12 : stepPhase === 3 ? 0.9 : 1.0;

  if (isObelisk) {
    const obStep = (Math.floor((tick + (h & 31)) / 14) + h) & 3;
    const pulse = obStep === 1 || obStep === 2 ? 2 : 0;
    drawQuantizedLightPool(ctx, sx, sy - 2, 32 + pulse, 19 + (pulse >> 1), '#4ea8b8', 0.13, 2, true);
    drawQuantizedLightPool(ctx, sx, sy - 2, 17 + pulse, 11, '#7ec8e3', 0.14, 2, false);
    drawQuantizedEllipseRing(ctx, sx, sy - 1, 18 + (pulse >> 1), '#9b8afb', 0.48, 1, true, tick * 0.014 + h, 0.64);
    return;
  }

  const warmOuter =
    biome.id === 'ember_sanctum' ? '#e06d34' : biome.id === 'dusk_iron_moor' ? '#e47534' : '#e87d35';
  const warmInner =
    biome.id === 'ember_sanctum' ? '#f4984e' : PALETTE.accentAmber;

  if (prop.spriteKey === 'prop.brazier') {
    const rx = 44 + flickerR;
    const ry = 27 + Math.round(flickerR * 0.5);
    drawQuantizedLightPool(ctx, sx, sy - 3, rx, ry, warmOuter, 0.115 * flickerA, 2, true);
    drawQuantizedLightPool(ctx, sx, sy - 3, 24 + flickerR, 15, warmInner, 0.11 * flickerA, 2, false);
    drawQuantizedLightPool(ctx, sx, sy - 2, 12, 7, '#ffebc2', 0.065 * flickerA, 2, false);
    return;
  }

  if (prop.spriteKey === 'prop.lamppost') {
    const lampFlicker = stepPhase === 3 ? -1 : stepPhase === 5 ? 1 : 0;
    const rx = 40 + lampFlicker * 2;
    const ry = 24 + lampFlicker;
    drawQuantizedLightPool(ctx, sx, sy + 1, rx, ry, warmOuter, 0.105 * flickerA, 2, true);
    drawQuantizedLightPool(ctx, sx, sy + 1, 21 + lampFlicker, 13, warmInner, 0.105 * flickerA, 2, false);
    return;
  }

  if (prop.spriteKey === 'prop.candelabra') {
    const rx = 34 + flickerR;
    const ry = 21 + Math.round(flickerR * 0.5);
    drawQuantizedLightPool(ctx, sx, sy - 2, rx, ry, warmOuter, 0.115 * flickerA, 2, true);
    drawQuantizedLightPool(ctx, sx, sy - 2, 18 + flickerR, 11, warmInner, 0.105 * flickerA, 2, false);
    return;
  }

  drawQuantizedLightPool(ctx, sx, sy - 2, 34 + flickerR, 21, biome.lightColor, 0.1 * flickerA, 2, true);
  drawQuantizedLightPool(ctx, sx, sy - 2, 17 + flickerR, 11, biome.lightSecondaryColor, 0.095 * flickerA, 2, false);
}

/**
 * Flame-crown bloom halos and grounded rising embers/wisps rendered cleanly atop the prop sprite.
 */
export function drawPropUpperGlowAndMotes(
  ctx: CanvasRenderingContext2D,
  prop: Readonly<WorldPropEntity>,
  biomeId: BiomeId,
  sx: number,
  sy: number,
  tick: number,
  timeSec: number,
): void {
  const isObelisk = prop.spriteKey === 'prop.rune_obelisk';
  if (!prop.emitsFire && !isObelisk) return;

  const h = hashCoords2D(prop.id, Math.round(prop.y), 523);
  const pulse = ((Math.floor((tick + h) / 7)) & 3) === 1 ? 1 : 0;
  const prev = ctx.globalAlpha;

  if (isObelisk) {
    drawQuantizedLightPool(ctx, sx, sy - 15, 11 + pulse, 13 + pulse, '#7ec8e3', 0.17, 2, false);
    for (let i = 0; i < 2; i += 1) {
      const cycle = posMod(timeSec * 0.55 + ((h + i * 37) % 100) * 0.01, 1);
      const mx = Math.round(sx + Math.sin(cycle * Math.PI * 2 + i * 2.4 + h) * 6);
      const my = Math.round(sy - 9 - cycle * 19);
      const fade = cycle < 0.2 ? cycle / 0.2 : cycle > 0.72 ? (1 - cycle) / 0.28 : 1;
      ctx.globalAlpha = prev * fade * 0.85;
      ctx.fillStyle = i === 0 ? '#bae6fd' : '#d8ccff';
      ctx.fillRect(mx, my, 1, 1);
    }
    ctx.globalAlpha = prev;
    return;
  }

  if (prop.spriteKey === 'prop.brazier') {
    drawQuantizedLightPool(ctx, sx, sy - 16, 12 + pulse * 2, 9 + pulse, '#f4a259', 0.16, 2, false);
    drawQuantizedLightPool(ctx, sx, sy - 17, 6 + pulse, 5, '#ffd18c', 0.15, 2, false);
    for (let i = 0; i < 3; i += 1) {
      const cycle = posMod(timeSec * (0.72 + i * 0.14) + ((h + i * 29) % 100) * 0.01, 1);
      const drift = biomeId === 'dusk_iron_moor' ? -cycle * 6 : 0;
      const mx = Math.round(sx + ((i - 1) * 3) + Math.sin(cycle * 5.2 + h + i) * 2.5 + drift);
      const my = Math.round(sy - 17 - cycle * 20);
      const fade = cycle > 0.65 ? (1 - cycle) / 0.35 : 0.92;
      ctx.globalAlpha = prev * fade;
      ctx.fillStyle = cycle < 0.35 ? '#fff3d6' : cycle < 0.7 ? '#ffd18c' : '#e05a4f';
      ctx.fillRect(mx, my, 1, 1);
    }
    ctx.globalAlpha = prev;
    return;
  }

  if (prop.spriteKey === 'prop.lamppost') {
    drawQuantizedLightPool(ctx, sx, sy - 22, 11 + pulse, 10 + pulse, '#f4a259', 0.17, 2, true);
    drawQuantizedLightPool(ctx, sx, sy - 22, 5 + pulse, 5, '#ffd18c', 0.18, 2, false);
    drawSparkleGlint(ctx, sx, sy - 22, 2 + pulse, '#ffd18c', '#fff3d6', 0.42);
    const orbit = timeSec * 1.9 + (h % 17);
    const mothX = Math.round(sx + Math.cos(orbit) * 6);
    const mothY = Math.round(sy - 21 + Math.sin(orbit * 1.7) * 3);
    ctx.globalAlpha = prev * 0.68;
    ctx.fillStyle = '#ffd18c';
    ctx.fillRect(mothX, mothY, 1, 1);
    ctx.globalAlpha = prev;
    return;
  }

  if (prop.spriteKey === 'prop.candelabra') {
    drawQuantizedLightPool(ctx, sx, sy - 21, 12 + pulse, 7 + pulse, '#f08a46', 0.17, 2, false);
    drawQuantizedLightPool(ctx, sx, sy - 21, 6 + pulse, 4, '#ffd18c', 0.16, 2, false);
    const sparkCount = biomeId === 'ember_sanctum' ? 3 : 2;
    for (let i = 0; i < sparkCount; i += 1) {
      const cycle = posMod(timeSec * (0.66 + i * 0.16) + ((h + i * 31) % 100) * 0.01, 1);
      const lane = (i - 1) * 4;
      const mx = Math.round(sx + lane + Math.sin(cycle * 4.8 + h + i * 1.9) * 2);
      const my = Math.round(sy - 22 - cycle * 22);
      const fade = cycle > 0.62 ? (1 - cycle) / 0.38 : 0.94;
      ctx.globalAlpha = prev * fade;
      ctx.fillStyle = cycle < 0.3 ? '#fff3d6' : cycle < 0.68 ? '#ffd18c' : '#e87a3d';
      ctx.fillRect(mx, my, i === 0 && cycle < 0.45 ? 2 : 1, 1);
    }
    ctx.globalAlpha = prev;
  }
}

/** Subtle warm dual-step ground lantern aura centered under the active hero. */
export function drawPlayerLanternPool(
  ctx: CanvasRenderingContext2D,
  psx: number,
  psy: number,
  biome: Readonly<BiomeDefinition>,
  tick: number,
): void {
  const breathe = (tick & 16) === 0 ? 0 : 2;
  drawQuantizedLightPool(ctx, psx, psy, 36 + breathe, 23 + (breathe >> 1), biome.accentHex, 0.056, 2, true);
  drawQuantizedLightPool(ctx, psx, psy, 18, 11, PALETTE.accentAmberBright, 0.048, 2, false);
}

/** Soft ambient amber reflection pooled softly beneath walkable-clipped Cinder zones. */
export function drawCinderAmbientSpill(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  evolved: boolean,
  alphaFade: number,
  tick: number,
): void {
  const flick = (tick & 4) === 0 ? 2 : 0;
  const rx = Math.round(radius * 1.18) + flick;
  const ry = Math.max(12, Math.round(radius * 0.86));
  drawQuantizedLightPool(ctx, sx, sy, rx, ry, evolved ? PALETTE.accentAmber : '#e05a4f', 0.085 * alphaFade, 2, true);
}

/** Subtle directional pixel flash & tip glint accompanying crisp weapon casts. */
export function drawWhipCastFlash(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  hw: number,
  dir: number,
  sweep: number,
  t: number,
  evolved: boolean,
): void {
  const fade = t > 0.55 ? Math.max(0, 1 - (t - 0.55) / 0.45) : 1;
  const glowColor = evolved ? PALETTE.accentEmber : '#4f83f1';
  const brightColor = evolved ? PALETTE.accentAmberBright : PALETTE.accentFrost;
  const flashCenterX = sx + dir * Math.round((sweep - 0.55) * hw * 0.65);
  drawQuantizedLightPool(
    ctx,
    flashCenterX,
    sy - 2,
    Math.max(14, Math.round(hw * Math.max(0.35, sweep))),
    evolved ? 12 : 9,
    glowColor,
    fade * (evolved ? 0.2 : 0.15),
    2,
    false,
  );
  // Opening directional cast muzzle burst at the trailing hilt end
  if (t < 0.46) {
    const burstFade = 1 - t / 0.46;
    const originX = sx - dir * Math.round(hw * 0.86);
    drawPixelStarburst(ctx, originX, sy - 1, evolved ? 6 : 5, 2, brightColor, PALETTE.textPrimary, burstFade * 0.88);
  }
  const tipX = sx + dir * Math.round((sweep * 2 - 1) * hw);
  drawSparkleGlint(ctx, tipX, sy - 3, evolved ? 4 : 3, brightColor, PALETTE.textPrimary, fade * 0.92);
}

/** Tight pixel-stepped micro-light halo + opening directional flash for Homing Bolt / Starfall Barrage. */
export function drawBoltGlowAndMuzzle(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  nx: number,
  ny: number,
  interpAge: number,
  evolved: boolean,
): void {
  const outer = evolved ? PALETTE.accentAmber : '#4f83f1';
  const inner = evolved ? PALETTE.accentAmberBright : PALETTE.accentFrost;
  drawQuantizedLightPool(ctx, sx, sy, evolved ? 9 : 7, evolved ? 7 : 5, outer, evolved ? 0.22 : 0.17, 2, false);
  if (interpAge < 0.095) {
    const f = 1 - interpAge / 0.095;
    const mx = sx - nx * 5;
    const my = sy - ny * 5;
    drawPixelStarburst(ctx, mx, my, evolved ? 5 : 4, evolved ? 2 : 1, inner, PALETTE.textPrimary, f * 0.9);
  }
}

/** Subtle light glint & periodic rotating edge twinkle on orbiting blades and boomerang cleavers. */
export function drawSpinningWeaponGlint(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  p: Readonly<ProjectileEntity>,
  isBlade: boolean,
): void {
  const color = p.evolved
    ? isBlade
      ? PALETTE.accentAmberBright
      : PALETTE.accentArcane
    : isBlade
      ? PALETTE.accentFrost
      : '#cbd8f6';
  drawQuantizedLightPool(
    ctx,
    sx,
    sy,
    p.evolved ? 12 : 9,
    p.evolved ? 9 : 7,
    color,
    p.evolved ? 0.18 : 0.11,
    2,
    false,
  );
  const phase = Math.floor(p.ageSec * 14 + p.id) & 3;
  const gx = sx + (phase === 0 ? 4 : phase === 2 ? -4 : 0);
  const gy = sy + (phase === 1 ? 4 : phase === 3 ? -4 : 0);
  drawSparkleGlint(ctx, gx, gy, p.evolved ? 3 : 2, color, PALETTE.textPrimary, p.evolved ? 0.85 : 0.62);
}

/** Touchdown discharge glow + crisp 8-point starburst for Storm Strike / Tempest Spire bolts. */
export function drawStormStrikeFlash(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  strikeT: number,
  evolved: boolean,
): void {
  const fade = Math.max(0, 1 - strikeT);
  const outer = evolved ? PALETTE.accentArcane : PALETTE.accentFrost;
  const inner = evolved ? PALETTE.accentAmberBright : '#eef0f7';
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * fade * 0.12;
  ctx.fillStyle = outer;
  ctx.fillRect(Math.round(sx) - (evolved ? 10 : 7), 0, evolved ? 20 : 14, Math.max(0, Math.round(sy)));
  ctx.globalAlpha = prev;

  drawQuantizedLightPool(ctx, sx, sy, Math.round(radius * 0.52), Math.round(radius * 0.36), inner, fade * 0.38, 2, false);
  if (strikeT < 0.72) {
    const burst = 1 - strikeT / 0.72;
    drawPixelStarburst(
      ctx,
      sx,
      sy - 2,
      Math.round((evolved ? 13 : 10) * (0.65 + burst * 0.35)),
      Math.round((evolved ? 7 : 5) * burst),
      inner,
      PALETTE.textPrimary,
      burst,
    );
  }
}

/** Faint jewel-toned pixel floor glimmer underneath XP gems. */
export function drawGemFloorGlint(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  gem: Readonly<XpGemEntity>,
  tick: number,
): void {
  if (gem.tier === 'vault_cluster') {
    const pulse = (tick & 8) === 0 ? 2 : 0;
    drawQuantizedLightPool(ctx, sx, sy + 2, 13 + pulse, 8, PALETTE.accentEmber, 0.22, 2, true);
    drawQuantizedLightPool(ctx, sx, sy + 2, 7 + pulse, 4, PALETTE.accentAmberBright, 0.2, 2, false);
    return;
  }
  const color =
    gem.tier === 'prism'
      ? PALETTE.xpPrism
      : gem.tier === 'diamond'
        ? PALETTE.xpDiamond
        : PALETTE.xpShard;
  const rx = gem.tier === 'prism' ? 8 : gem.tier === 'diamond' ? 7 : 6;
  const ry = gem.tier === 'prism' ? 5 : 4;
  drawQuantizedLightPool(ctx, sx, sy + 2, rx, ry, color, gem.tier === 'prism' ? 0.16 : 0.11, 2, false);
}

/** Staggered jewel-like specular twinkle winking cleanly across faceted XP gems. */
export function drawGemSpecularTwinkle(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  gem: Readonly<XpGemEntity>,
  bob: number,
  timeSec: number,
): void {
  const h = hashCoords2D(gem.id, gem.value, 811);
  const period = gem.tier === 'vault_cluster' ? 7 : gem.tier === 'prism' ? 11 : 16;
  const slot = (Math.floor(timeSec * 8) + h) % period;
  const isPeak = slot === 0;
  const isGlint = slot === 1 || (gem.tier !== 'shard' && slot === 2);
  if (!isPeak && !isGlint) return;

  const ox = (h & 1) === 0 ? -2 : 2;
  const oy = (h & 2) === 0 ? -3 : -1;
  const tint =
    gem.tier === 'vault_cluster' || gem.tier === 'prism'
      ? PALETTE.accentAmberBright
      : gem.tier === 'diamond'
        ? '#bae6fd'
        : PALETTE.accentFrost;
  const r = gem.tier === 'vault_cluster' ? (isPeak ? 3 : 2) : isPeak ? 2 : 1;
  drawSparkleGlint(ctx, sx + ox, sy + oy + bob, r, tint, PALETTE.textPrimary, isPeak ? 0.96 : 0.68);
  if (gem.tier === 'vault_cluster' && isPeak) {
    drawSparkleGlint(ctx, sx - ox * 2, sy - 5 + bob, 2, PALETTE.accentEmber, PALETTE.textPrimary, 0.85);
  }
}

/** Subtle staggered specular highlight shimmer on floor pickups (gold pouch, magnet, stopwatch, roast). */
export function drawPickupSpecularTwinkle(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  item: Readonly<WorldPickupEntity>,
  bob: number,
  timeSec: number,
): void {
  const h = hashCoords2D(item.id, 17, 947);
  const slot = (Math.floor(timeSec * 7) + h) % 14;
  if (slot > 2) return;
  const ox = slot === 0 ? -3 : 3;
  const oy = slot === 0 ? -4 : -2;
  const tint =
    item.kind === 'rosary'
      ? PALETTE.textPrimary
      : item.kind === 'magnet'
        ? PALETTE.accentFrost
        : PALETTE.accentAmberBright;
  drawSparkleGlint(ctx, sx + ox, sy + oy + bob, slot === 1 ? 2 : 1, tint, PALETTE.textPrimary, slot === 1 ? 0.9 : 0.6);
}

function getChestPalette(spriteKey: ChestEntity['spriteKey']): {
  readonly outer: string;
  readonly inner: string;
  readonly core: string;
} {
  if (spriteKey === 'chest.arcane') {
    return { outer: PALETTE.accentArcane, inner: '#d8ccff', core: '#f6f3ff' };
  }
  if (spriteKey === 'chest.royal') {
    return { outer: PALETTE.accentEmber, inner: PALETTE.accentAmberBright, core: '#fff7e0' };
  }
  return { outer: PALETTE.accentAmber, inner: PALETTE.accentAmberBright, core: '#fff7e0' };
}

/**
 * Unopened Treasure Chest concentric pixel ground halo + subtle tapered vertical pixel
 * beacon beam so dropped coffers remain unmistakable inside late-game horde chaos.
 */
export function drawChestBeaconBack(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  chest: Readonly<ChestEntity>,
  tick: number,
  timeSec: number,
): void {
  const pal = getChestPalette(chest.spriteKey);
  const pulseStep = (Math.floor((tick + chest.id * 5) / 10)) & 3;
  const pulse = pulseStep === 1 || pulseStep === 2 ? 2 : 0;
  const x0 = Math.round(sx);
  const yBase = Math.round(sy - 4);
  const prev = ctx.globalAlpha;

  // 2-step pulsing concentric pixel light pool + crisp dashed beacon ring
  drawQuantizedLightPool(ctx, x0, sy, 26 + pulse, 15 + (pulse >> 1), pal.outer, 0.2, 2, true);
  drawQuantizedLightPool(ctx, x0, sy, 15 + (pulse >> 1), 9, pal.inner, 0.22, 2, false);
  drawQuantizedEllipseRing(ctx, x0, sy, 18 + pulse, pal.inner, 0.56, 1, true, timeSec * 1.15, 0.62);

  // Subtle tapered vertical pixel beacon shaft (6 crisp discrete stepped opacity bands)
  const shimmer = pulseStep === 1 ? 1.16 : pulseStep === 3 ? 0.88 : 1.0;
  const bandHeight = 34;
  const outerWidths = [20, 16, 12, 8, 6, 4] as const;
  const outerAlphas = [0.16, 0.12, 0.088, 0.06, 0.038, 0.022] as const;
  const innerWidths = [8, 6, 4, 4, 2, 2] as const;
  const innerAlphas = [0.25, 0.18, 0.12, 0.08, 0.048, 0.028] as const;

  for (let b = 0; b < outerWidths.length; b += 1) {
    const topY = yBase - (b + 1) * bandHeight;
    if (topY + bandHeight < 0) break;
    const clippedTop = Math.max(0, topY);
    const h = yBase - b * bandHeight - clippedTop;
    if (h <= 0) continue;

    const ow = outerWidths[b]!;
    ctx.fillStyle = pal.outer;
    ctx.globalAlpha = prev * outerAlphas[b]! * shimmer;
    ctx.fillRect(x0 - (ow >> 1), clippedTop, ow, h);

    const iw = innerWidths[b]!;
    ctx.fillStyle = pal.inner;
    ctx.globalAlpha = prev * innerAlphas[b]! * shimmer;
    ctx.fillRect(x0 - (iw >> 1), clippedTop, iw, h);
  }

  // Crisp 1px vertical specular center filament anchoring the beam onto the lid
  const coreH = Math.min(yBase, 118 + pulse * 8);
  if (coreH > 0) {
    ctx.fillStyle = pal.core;
    ctx.globalAlpha = prev * 0.42 * shimmer;
    ctx.fillRect(x0, yBase - coreH, 1, coreH);
  }

  ctx.globalAlpha = prev;
}

/** Rising pixel motes and crisp lid clasp specular sparkles drawn atop an unopened chest. */
export function drawChestBeaconFront(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  chest: Readonly<ChestEntity>,
  pulse: number,
  timeSec: number,
): void {
  const pal = getChestPalette(chest.spriteKey);
  const x0 = Math.round(sx);
  const y0 = Math.round(sy - pulse);
  const prev = ctx.globalAlpha;

  for (let i = 0; i < 4; i += 1) {
    const cycle = posMod(timeSec * (0.48 + i * 0.09) + i * 0.25 + chest.id * 0.17, 1);
    const sway = Math.round(Math.sin(cycle * Math.PI * 2 + i * 1.8) * (4 - cycle * 2));
    const mx = x0 + sway + (i % 2 === 0 ? -2 : 2);
    const my = Math.round(y0 - 8 - cycle * 124);
    if (my < 0) continue;
    const fade = cycle < 0.12 ? cycle / 0.12 : 1 - cycle;
    ctx.globalAlpha = prev * fade * 0.9;
    ctx.fillStyle = i % 2 === 0 ? pal.core : pal.inner;
    ctx.fillRect(mx, my, 1, cycle < 0.35 ? 2 : 1);
  }

  // Alternating jewel-like clasp sparkles across the chest corners
  const glintPhase = Math.floor(timeSec * 6 + chest.id) % 8;
  if (glintPhase <= 2) {
    drawSparkleGlint(ctx, x0 - 6, y0 - 15, glintPhase === 1 ? 3 : 2, pal.inner, pal.core, 0.95);
  } else if (glintPhase >= 4 && glintPhase <= 6) {
    drawSparkleGlint(ctx, x0 + 6, y0 - 13, glintPhase === 5 ? 3 : 2, pal.inner, pal.core, 0.95);
  }
  ctx.globalAlpha = prev;
}

/**
 * High-contrast boss floor presence: 2-step pulsing dark-rimmed pixel aura, dual
 * counter-rotating elliptical rune rings with cardinal diamond glyphs, and a crisp
 * staggered multi-ring pixel shockwave ripple upon awakening.
 */
export function drawBossGroundPresence(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  boss: Readonly<EnemyEntity>,
  biome: Readonly<BiomeDefinition>,
  elapsedSec: number,
  tick: number,
): void {
  const x0 = Math.round(sx);
  const y0 = Math.round(sy);
  const beat = Math.floor(tick / 10) & 3;
  const pulse = beat === 1 || beat === 2 ? 2 : 0;
  const outerR = 26 + pulse;
  const innerR = 19;
  const prev = ctx.globalAlpha;

  // Grounded pixel-stepped aura pool
  drawQuantizedLightPool(ctx, x0, y0, 34 + pulse, 22 + (pulse >> 1), PALETTE.accentEmber, 0.14, 2, true);
  drawQuantizedLightPool(ctx, x0, y0, 21 + pulse, 14, biome.accentHex, 0.15, 2, false);

  // Dark contrast cradle ring so the glowing crimson rune circle stays razor-sharp on any tile
  drawQuantizedEllipseRing(ctx, x0, y0, outerR + 1, '#090b13', 0.62, 1, false, 0, 0.68);
  drawQuantizedEllipseRing(ctx, x0, y0, outerR, PALETTE.accentEmber, 0.86, 1, false, 0, 0.68);
  drawQuantizedEllipseRing(ctx, x0, y0, innerR, PALETTE.accentAmberBright, 0.56, 1, true, -elapsedSec * 0.95, 0.68);

  // 8 orbiting pixel rune diamond sigils + alternating cardinal ticks
  const rot = elapsedSec * 0.72;
  for (let i = 0; i < 8; i += 1) {
    const ang = rot + (Math.PI * 2 * i) / 8;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const rx = x0 + Math.round(cos * (outerR - 1));
    const ry = y0 + Math.round(sin * (outerR - 1) * 0.68);
    const cardinal = (i & 1) === 0;
    ctx.globalAlpha = prev * (cardinal ? 0.94 : 0.72);
    ctx.fillStyle = cardinal ? PALETTE.accentAmberBright : PALETTE.accentEmber;
    ctx.fillRect(rx - 1, ry, 3, 1);
    ctx.fillRect(rx, ry - 1, 1, 3);
    if (cardinal) {
      ctx.fillStyle = PALETTE.textPrimary;
      ctx.fillRect(rx, ry, 1, 1);
      const tx = x0 + Math.round(cos * (outerR + 4));
      const ty = y0 + Math.round(sin * (outerR + 4) * 0.68);
      ctx.fillStyle = PALETTE.accentAmber;
      ctx.fillRect(tx, ty, 1, 1);
    }
  }

  // Dual staggered expanding pixel entrance shockwave ripple
  const firstSeen = bossFirstSeenSec.get(boss.id);
  if (firstSeen !== undefined) {
    const age = elapsedSec - firstSeen;
    if (age >= 0 && age < BOSS_SHOCKWAVE_DURATION_SEC) {
      const p1 = Math.min(1, age / 1.05);
      const ease1 = 1 - (1 - p1) * (1 - p1);
      const fade1 = 1 - p1;
      const r1 = Math.round(24 + ease1 * 76);
      drawQuantizedEllipseRing(ctx, x0, y0, r1, PALETTE.accentEmber, fade1 * 0.88, 2, false, 0, 0.68);
      drawQuantizedEllipseRing(ctx, x0, y0, Math.max(12, r1 - 4), PALETTE.accentAmberBright, fade1 * 0.72, 1, false, 0, 0.68);
      ctx.globalAlpha = prev * fade1 * 0.92;
      ctx.fillStyle = PALETTE.textPrimary;
      for (let i = 0; i < 8; i += 1) {
        const ang = (Math.PI * 2 * i) / 8 + ease1 * 0.45;
        const cx = x0 + Math.round(Math.cos(ang) * r1);
        const cy = y0 + Math.round(Math.sin(ang) * r1 * 0.68);
        ctx.fillRect(cx - 1, cy, 3, 1);
        ctx.fillRect(cx, cy - 1, 1, 3);
      }

      const age2 = age - 0.24;
      if (age2 > 0 && age2 < 1.15) {
        const p2 = Math.min(1, age2 / 1.15);
        const ease2 = 1 - (1 - p2) * (1 - p2);
        const fade2 = 1 - p2;
        const r2 = Math.round(20 + ease2 * 64);
        drawQuantizedEllipseRing(ctx, x0, y0, r2, biome.accentHex, fade2 * 0.78, 1, true, -ease2 * 0.8, 0.68);
      }
    }
  }

  ctx.globalAlpha = prev;
}

/** Crisp 2-stage decaying pixel-stepped impact starburst snapped onto freshly struck enemies. */
export function drawEnemyHitStarburst(
  ctx: CanvasRenderingContext2D,
  drawX: number,
  drawY: number,
  enemy: Readonly<EnemyEntity>,
  elapsedSec: number,
): void {
  const rec = enemyHitBursts.get(enemy.id);
  const isFresh = enemy.hitWhiteTicks > 0;
  if (!rec && !isFresh) return;

  const age = rec ? Math.max(0, elapsedSec - rec.startSec) : 0;
  const t = Math.min(1, age / HIT_BURST_DURATION_SEC);
  const fade = isFresh ? 1 : Math.max(0, 1 - t);
  if (fade <= 0.04) return;

  const crit = (rec?.crit ?? false) || enemy.hitFlashCrit;
  const h = hashCoords2D(enemy.id, Math.round((rec?.startSec ?? elapsedSec) * 30), 677);
  const torsoY = enemy.category === 'boss' ? 24 : enemy.category === 'elite' ? 16 : enemy.category === 'standard' ? 12 : 7;
  const ox = (h % 5) - 2;
  const oy = ((h >> 3) % 5) - 2;
  const cx = drawX + ox;
  const cy = drawY - torsoY + oy;

  const arm = crit ? Math.round(7 + (1 - fade) * 4) : Math.round(5 + (1 - fade) * 2);
  const diag = crit ? Math.round(4 * fade + 1) : isFresh ? 2 : 1;
  const outer = crit ? '#e87a3d' : '#4a9ee8';
  const core = crit ? '#ffd18c' : '#eef0f7';
  drawPixelStarburst(ctx, cx, cy, arm, diag, outer, core, fade * (crit ? 0.98 : 0.9));
}

/** Crisp two-tone ice crystal pips and animated facet shimmer on chilled/frozen enemies. */
export function drawFrozenCrystalGlints(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  shadowRx: number,
  enemy: Readonly<EnemyEntity>,
  timeSec: number,
): void {
  const x0 = Math.round(sx);
  const y0 = Math.round(sy);
  const leftX = x0 - shadowRx + 1;
  const rightX = x0 + shadowRx - 3;
  const h = hashCoords2D(enemy.id, 31, 419);

  // Twin base ice crystal wedges anchored left & right of contact shadow
  ctx.fillStyle = PALETTE.accentFrost;
  ctx.fillRect(leftX, y0 - 2, 2, 3);
  ctx.fillRect(leftX - 1, y0 - 1, 1, 2);
  ctx.fillRect(rightX, y0 - 3, 2, 4);
  ctx.fillRect(rightX + 2, y0 - 1, 1, 2);
  ctx.fillStyle = '#eef0f7';
  ctx.fillRect(leftX, y0 - 2, 1, 1);
  ctx.fillRect(rightX + 1, y0 - 3, 1, 1);

  // Compact twinkling frost diamond glint so chilled foes read instantly without FROST word spam
  const bodyH = enemy.category === 'boss' ? 32 : enemy.category === 'elite' ? 20 : enemy.category === 'standard' ? 14 : 9;
  const twinkle = (Math.floor(timeSec * 6) + h) % 6;
  const gx = (h & 1) === 0 ? x0 - Math.max(3, shadowRx - 2) : x0 + Math.max(3, shadowRx - 2);
  const gy = y0 - bodyH;
  if (twinkle <= 1) {
    drawSparkleGlint(ctx, gx, gy, 2, PALETTE.accentFrost, PALETTE.textPrimary, 0.94);
  } else if (twinkle === 3) {
    drawSparkleGlint(ctx, x0 + (x0 - gx), gy + 3, 1, '#bae6fd', PALETTE.textPrimary, 0.82);
  }
}

/**
 * Pixel-stepped ambient drifting motes (moonlight ash, rising sanctum embers, sweeping
 * moor autumn leaves/sparks) plus corner-weighted pixel-stepped biome mood vignette.
 */
export function drawBiomeForegroundAtmosphere(
  ctx: CanvasRenderingContext2D,
  biomeId: BiomeId,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
  tick: number,
  timeSec: number,
): void {
  const prev = ctx.globalAlpha;

  // 1. World-wrapped deterministic ambient motes (area-scaled for ultrawide, landscape & portrait parity)
  const moteCount = Math.max(16, Math.min(48, Math.round((viewW * viewH) / 7200)));
  for (let i = 0; i < moteCount; i += 1) {
    const h = hashCoords2D(i, 91, biomeId === 'ashwood_courtyard' ? 101 : biomeId === 'ember_sanctum' ? 211 : 307);
    const seedX = h % 1024;
    const seedY = (h >> 8) % 1024;
    const speed = 0.65 + (h % 7) * 0.14;

    if (biomeId === 'ashwood_courtyard') {
      const wx = seedX * 1.1 - timeSec * 7.5 * speed + Math.sin(timeSec * 0.9 + i) * 6;
      const wy = seedY * 1.1 + timeSec * 5.2 * speed;
      const sx = Math.round(posMod(wx - qCamX * 0.85, viewW));
      const sy = Math.round(posMod(wy - qCamY * 0.85, viewH));
      const isMoonDust = (i % 3) !== 0;
      const pulse = (Math.floor(timeSec * 4) + h) % 10;
      if (isMoonDust) {
        ctx.globalAlpha = prev * (pulse === 0 ? 0.72 : 0.34);
        ctx.fillStyle = pulse === 0 ? '#eef0f7' : '#b7c9f2';
        ctx.fillRect(sx, sy, 1, 1);
        if (pulse === 0 && (i & 1) === 0) {
          ctx.globalAlpha = prev * 0.28;
          ctx.fillRect(sx - 1, sy, 3, 1);
          ctx.fillRect(sx, sy - 1, 1, 3);
        }
      } else {
        ctx.globalAlpha = prev * 0.32;
        ctx.fillStyle = '#7e8bad';
        ctx.fillRect(sx, sy, 2, 1);
      }
    } else if (biomeId === 'ember_sanctum') {
      const isEmber = (i % 4) !== 0;
      const wx = seedX * 1.1 + Math.sin(timeSec * (1.2 * speed) + i * 1.7) * 8;
      const wy = seedY * 1.1 - timeSec * (isEmber ? 15 : 6) * speed;
      const sx = Math.round(posMod(wx - qCamX * 0.9, viewW));
      const sy = Math.round(posMod(wy - qCamY * 0.9, viewH));
      const flicker = ((Math.floor(tick / 6) + h) & 3) === 0;
      if (isEmber) {
        ctx.globalAlpha = prev * (flicker ? 0.9 : 0.56);
        ctx.fillStyle = flicker ? '#ffd18c' : (i & 1) === 0 ? '#f4a259' : '#e05a4f';
        ctx.fillRect(sx, sy, 1, flicker && (i % 5) === 0 ? 2 : 1);
      } else {
        ctx.globalAlpha = prev * 0.32;
        ctx.fillStyle = '#8cd3de';
        ctx.fillRect(sx, sy, 1, 1);
      }
    } else {
      // Dusk Iron Moor: wind-blown tumbling autumn rust leaves + rising warm dusk embers
      const isLeaf = (i % 5) <= 2;
      if (isLeaf) {
        const wx = seedX * 1.15 - timeSec * 19 * speed;
        const wy = seedY * 1.1 + timeSec * 8.5 * speed + Math.sin(timeSec * 2.4 + i) * 5;
        const sx = Math.round(posMod(wx - qCamX * 0.9, viewW));
        const sy = Math.round(posMod(wy - qCamY * 0.9, viewH));
        const tumble = (Math.floor(timeSec * 5) + h) & 3;
        ctx.globalAlpha = prev * 0.45;
        ctx.fillStyle = '#1b0d14';
        ctx.fillRect(sx, sy + 2, 2, 1);
        ctx.globalAlpha = prev * 0.84;
        ctx.fillStyle = (i % 3) === 0 ? '#e57f48' : (i % 3) === 1 ? '#c85d3b' : '#b04e32';
        if (tumble === 0 || tumble === 2) {
          ctx.fillRect(sx, sy, 2, 1);
          ctx.fillRect(sx + (tumble === 0 ? 1 : -1), sy + 1, 1, 1);
        } else {
          ctx.fillRect(sx, sy, 1, 2);
          ctx.fillRect(sx + 1, sy, 1, 1);
        }
      } else {
        const wx = seedX * 1.1 - timeSec * 10 * speed + Math.sin(timeSec * 1.7 + i) * 5;
        const wy = seedY * 1.1 - timeSec * 13 * speed;
        const sx = Math.round(posMod(wx - qCamX * 0.9, viewW));
        const sy = Math.round(posMod(wy - qCamY * 0.9, viewH));
        const bright = ((Math.floor(tick / 6) + h) & 3) === 1;
        ctx.globalAlpha = prev * (bright ? 0.88 : 0.54);
        ctx.fillStyle = bright ? '#ffd18c' : '#f08a46';
        ctx.fillRect(sx, sy, 1, 1);
      }
    }
  }

  // 2. Layered pixel-stepped atmospheric edge & corner vignette (zero blurry gradients)
  const compact = viewW < 420;
  const edge1 = compact ? 6 : 10;
  const edge2 = compact ? 14 : 22;
  const edge3 = compact ? 24 : 38;
  const cornerUnit = compact ? 14 : 22;

  const outerHex =
    biomeId === 'ashwood_courtyard' ? '#0b0f22' : biomeId === 'ember_sanctum' ? '#120a10' : '#160a15';
  const midHex =
    biomeId === 'ashwood_courtyard' ? '#131a36' : biomeId === 'ember_sanctum' ? '#1e1017' : '#2b142c';

  const drawFrameBand = (inset: number, thick: number, color: string, alpha: number): void => {
    ctx.fillStyle = color;
    ctx.globalAlpha = prev * alpha;
    const innerW = Math.max(0, viewW - inset * 2);
    const sideH = Math.max(0, viewH - (inset + thick) * 2);
    ctx.fillRect(inset, inset, innerW, thick);
    ctx.fillRect(inset, viewH - inset - thick, innerW, thick);
    if (sideH > 0) {
      ctx.fillRect(inset, inset + thick, thick, sideH);
      ctx.fillRect(viewW - inset - thick, inset + thick, thick, sideH);
    }
  };

  drawFrameBand(0, edge1, outerHex, 0.34);
  drawFrameBand(edge1, edge2 - edge1, midHex, 0.16);
  drawFrameBand(edge2, edge3 - edge2, midHex, 0.065);

  // Discrete stair-stepped corner shadow brackets deepening screen framing
  ctx.fillStyle = outerHex;
  const steps = 4;
  for (let s = 0; s < steps; s += 1) {
    const bw = cornerUnit * (steps - s);
    const bh = compact ? 8 : 10;
    const yTop = s * bh;
    const yBot = viewH - (s + 1) * bh;
    ctx.globalAlpha = prev * (0.18 - s * 0.032);
    ctx.fillRect(0, yTop, bw, bh);
    ctx.fillRect(viewW - bw, yTop, bw, bh);
    ctx.fillRect(0, yBot, bw, bh);
    ctx.fillRect(viewW - bw, yBot, bw, bh);
  }

  // Biome top atmospheric horizon tint bands (stepped integer strips, calm walkable center)
  if (biomeId === 'ashwood_courtyard') {
    ctx.fillStyle = '#9fb4e8';
    ctx.globalAlpha = prev * 0.044;
    ctx.fillRect(0, 0, viewW, 28);
    ctx.globalAlpha = prev * 0.022;
    ctx.fillRect(0, 28, viewW, 26);
  } else if (biomeId === 'dusk_iron_moor') {
    ctx.fillStyle = '#3d1942';
    ctx.globalAlpha = prev * 0.16;
    ctx.fillRect(0, 0, viewW, 24);
    ctx.fillStyle = '#5e243e';
    ctx.globalAlpha = prev * 0.092;
    ctx.fillRect(0, 24, viewW, 26);
    ctx.fillStyle = '#7b333a';
    ctx.globalAlpha = prev * 0.046;
    ctx.fillRect(0, 50, viewW, 24);
  }

  ctx.globalAlpha = prev;
}

/**
 * Unmistakable pulsing golden edge-of-screen gothic chest medallion + solid pixel chevron
 * pointing toward every unopened off-screen Boss/Elite Treasure Chest.
 */
export function drawOffscreenChestBeacons(
  ctx: CanvasRenderingContext2D,
  state: Readonly<SimState>,
  qCamX: number,
  qCamY: number,
  viewW: number,
  viewH: number,
  safeTop: number,
  safeRight: number,
  safeBottom: number,
  safeLeft: number,
  tick: number,
): void {
  if (state.mode !== 'playing' || state.chests.length === 0) return;

  const cx = viewW * 0.5;
  const cy = viewH * 0.5;
  const minX = safeLeft + 18;
  const maxX = Math.max(minX + 8, viewW - safeRight - 18);
  const minY = safeTop + 26;
  const maxY = Math.max(minY + 8, viewH - safeBottom - 18);
  const prev = ctx.globalAlpha;

  for (let i = 0; i < state.chests.length; i += 1) {
    const chest = state.chests[i]!;
    const targetX = chest.x - qCamX;
    const targetY = chest.y - 10 - qCamY;
    if (targetX >= 12 && targetX <= viewW - 12 && targetY >= 12 && targetY <= viewH - 12) {
      continue;
    }

    const dx = targetX - cx;
    const dy = targetY - cy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) continue;
    const ux = dx / len;
    const uy = dy / len;

    const tx = ux > 1e-5 ? (maxX - cx) / ux : ux < -1e-5 ? (minX - cx) / ux : Number.POSITIVE_INFINITY;
    const ty = uy > 1e-5 ? (maxY - cy) / uy : uy < -1e-5 ? (minY - cy) / uy : Number.POSITIVE_INFINITY;
    const t = Math.min(tx, ty);
    const bx = Math.max(minX, Math.min(maxX, Math.round(cx + ux * t)));
    const by = Math.max(minY, Math.min(maxY, Math.round(cy + uy * t)));

    const pal = getChestPalette(chest.spriteKey);
    const isGrand = chest.spriteKey === 'chest.royal' || chest.spriteKey === 'chest.arcane';
    const pulseStep = Math.floor((tick + chest.id * 7) / 8) & 3;
    const pulseBoost = pulseStep === 1 || pulseStep === 2 ? 2 : 0;
    const alpha = pulseStep === 3 ? 0.88 : 1;
    const perpX = -uy;
    const perpY = ux;

    ctx.globalAlpha = prev * alpha;

    // 1. Bold chamfered gothic medallion tucked inward behind the outward chevron
    const mx = Math.max(safeLeft + 12, Math.min(viewW - safeRight - 12, Math.round(bx - ux * 8)));
    const my = Math.max(safeTop + 20, Math.min(viewH - safeBottom - 12, Math.round(by - uy * 8)));

    // Obsidian chamfered backing
    ctx.fillStyle = '#090b13';
    ctx.fillRect(mx - 7, my - 6, 14, 12);
    ctx.fillRect(mx - 8, my - 5, 16, 10);

    // Pulsing golden/tier-matched bevel frame + dark inner well
    ctx.fillStyle = pulseStep === 1 ? pal.core : pal.inner;
    ctx.fillRect(mx - 6, my - 6, 12, 1);
    ctx.fillRect(mx - 6, my + 5, 12, 1);
    ctx.fillStyle = pal.outer;
    ctx.fillRect(mx - 7, my - 5, 1, 10);
    ctx.fillRect(mx + 6, my - 5, 1, 10);
    ctx.fillStyle = '#14111c';
    ctx.fillRect(mx - 6, my - 5, 12, 10);

    // Miniature 10x8 gothic treasure chest emblem centered inside the medallion
    ctx.fillStyle = '#090b13';
    ctx.fillRect(mx - 5, my - 4, 10, 8);
    ctx.fillStyle = pal.inner;
    ctx.fillRect(mx - 4, my - 4, 8, 1);
    ctx.fillStyle = pal.outer;
    ctx.fillRect(mx - 5, my - 3, 10, 3);
    ctx.fillStyle = pal.core;
    ctx.fillRect(mx - 3, my - 3, 3, 1);
    ctx.fillStyle = chest.spriteKey === 'chest.arcane' ? '#4a2966' : PALETTE.accentAmberDeep;
    ctx.fillRect(mx - 5, my, 10, 4);
    ctx.fillStyle = pal.inner;
    ctx.fillRect(mx - 4, my - 3, 1, 7);
    ctx.fillRect(mx + 3, my - 3, 1, 7);
    ctx.fillStyle = '#090b13';
    ctx.fillRect(mx - 5, my, 10, 1);
    ctx.fillStyle = pal.core;
    ctx.fillRect(mx - 1, my - 1, 2, 3);

    // 2. Solid connected filled pixel chevron arrow pointing outward (zero disconnected dots)
    const arrowBase = 2 + pulseBoost;
    ctx.fillStyle = '#090b13';
    for (let s = 0; s <= 6; s += 1) {
      const halfW = Math.round((6 - s) * 0.72);
      const ax = bx + ux * (arrowBase + s);
      const ay = by + uy * (arrowBase + s);
      for (let w = -halfW; w <= halfW; w += 1) {
        const px = Math.round(ax + perpX * w);
        const py = Math.round(ay + perpY * w);
        ctx.fillRect(px - 1, py - 1, 3, 3);
      }
    }
    for (let s = 0; s <= 6; s += 1) {
      const halfW = Math.round((6 - s) * 0.72);
      const ax = bx + ux * (arrowBase + s);
      const ay = by + uy * (arrowBase + s);
      ctx.fillStyle = s >= 5 ? pal.core : s >= 3 ? pal.inner : pal.outer;
      for (let w = -halfW; w <= halfW; w += 1) {
        const px = Math.round(ax + perpX * w);
        const py = Math.round(ay + perpY * w);
        ctx.fillRect(px, py, 2, 2);
      }
    }

    const tipX = Math.round(bx + ux * (arrowBase + 7));
    const tipY = Math.round(by + uy * (arrowBase + 7));
    if (pulseStep === 1 || isGrand) {
      drawSparkleGlint(ctx, tipX, tipY, pulseStep === 1 ? 3 : 2, pal.inner, pal.core, 0.96);
    }
    if (isGrand && (pulseStep === 0 || pulseStep === 2)) {
      drawSparkleGlint(ctx, mx - 6, my - 5, 2, pal.inner, pal.core, 0.92);
    }
  }

  ctx.globalAlpha = prev;
}

/** Crisp pixel-stepped crimson screen-edge hurt vignette on player damage (zero blur). */
export function drawPlayerHurtVignette(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  hurtSec: number,
  maxSec = 0.28,
): void {
  if (hurtSec <= 0) return;
  const f = Math.max(0, Math.min(1, hurtSec / Math.max(0.01, maxSec)));
  const prev = ctx.globalAlpha;
  const compact = viewW < 420;
  const b1 = compact ? 5 : 8;
  const b2 = compact ? 10 : 16;

  const drawBand = (inset: number, thick: number, color: string, alpha: number): void => {
    ctx.fillStyle = color;
    ctx.globalAlpha = prev * alpha;
    const innerW = Math.max(0, viewW - inset * 2);
    const sideH = Math.max(0, viewH - (inset + thick) * 2);
    ctx.fillRect(inset, inset, innerW, thick);
    ctx.fillRect(inset, viewH - inset - thick, innerW, thick);
    if (sideH > 0) {
      ctx.fillRect(inset, inset + thick, thick, sideH);
      ctx.fillRect(viewW - inset - thick, inset + thick, thick, sideH);
    }
  };

  drawBand(0, b1, '#a81c2b', f * 0.48);
  drawBand(b1, b2 - b1, PALETTE.accentEmber, f * 0.22);

  // Corner crimson jagged warning steps
  const cornerW = compact ? 16 : 24;
  ctx.fillStyle = '#c42235';
  for (let s = 0; s < 3; s += 1) {
    const bw = cornerW * (3 - s);
    const bh = 6;
    ctx.globalAlpha = prev * f * (0.28 - s * 0.07);
    ctx.fillRect(0, s * bh, bw, bh);
    ctx.fillRect(viewW - bw, s * bh, bw, bh);
    ctx.fillRect(0, viewH - (s + 1) * bh, bw, bh);
    ctx.fillRect(viewW - bw, viewH - (s + 1) * bh, bw, bh);
  }

  ctx.globalAlpha = prev;
}

/** Crisp pixel-stepped icy-cyan screen frost border while Freeze Clock is active. */
export function drawFreezeClockBorder(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  freezeSec: number,
  tick: number,
): void {
  if (freezeSec <= 0) return;
  const thawWarn = freezeSec < 1.1 ? (Math.floor(tick / 6) % 2 === 0 ? 0.52 : 0.92) : 1;
  const fade = Math.min(1, freezeSec / 0.4) * thawWarn;
  const prev = ctx.globalAlpha;
  const compact = viewW < 420;
  const b1 = compact ? 3 : 4;
  const b2 = compact ? 7 : 10;

  const drawBand = (inset: number, thick: number, color: string, alpha: number): void => {
    ctx.fillStyle = color;
    ctx.globalAlpha = prev * alpha;
    const innerW = Math.max(0, viewW - inset * 2);
    const sideH = Math.max(0, viewH - (inset + thick) * 2);
    ctx.fillRect(inset, inset, innerW, thick);
    ctx.fillRect(inset, viewH - inset - thick, innerW, thick);
    if (sideH > 0) {
      ctx.fillRect(inset, inset + thick, thick, sideH);
      ctx.fillRect(viewW - inset - thick, inset + thick, thick, sideH);
    }
  };

  drawBand(0, b1, '#4ea8b8', 0.44 * fade);
  drawBand(b1, b2 - b1, PALETTE.accentFrost, 0.2 * fade);

  // Corner pixel frost crystals
  const crystal = compact ? 12 : 16;
  ctx.fillStyle = '#e0f6ff';
  ctx.globalAlpha = prev * 0.68 * fade;
  for (let s = 0; s < 3; s += 1) {
    const w = crystal - s * 4;
    const h = 2;
    ctx.fillRect(2, 2 + s * 3, w, h);
    ctx.fillRect(viewW - 2 - w, 2 + s * 3, w, h);
    ctx.fillRect(2, viewH - 4 - s * 3, w, h);
    ctx.fillRect(viewW - 2 - w, viewH - 4 - s * 3, w, h);
  }
  ctx.globalAlpha = prev;
}

/** Golden pixel defiance aura around the hero right after Death Defiance Revival triggers. */
export function drawRevivalAura(
  ctx: CanvasRenderingContext2D,
  psx: number,
  psy: number,
  revivalFlashSec: number,
  tick: number,
): void {
  if (revivalFlashSec <= 0) return;
  const f = Math.max(0, Math.min(1, revivalFlashSec / 1.1));
  const pulse = (Math.floor(tick / 4) & 1) === 0 ? 2 : 0;
  const r = Math.round(24 + (1 - f) * 18) + pulse;
  drawQuantizedLightPool(ctx, psx, psy, r + 6, Math.round((r + 6) * 0.72), PALETTE.accentAmber, f * 0.24, 2, true);
  drawQuantizedLightPool(ctx, psx, psy, Math.round(r * 0.65), Math.round(r * 0.45), PALETTE.accentAmberBright, f * 0.28, 2, false);
  drawQuantizedEllipseRing(ctx, psx, psy, r, PALETTE.accentAmberBright, f * 0.92, 2, false, 0, 0.72);
  drawQuantizedEllipseRing(ctx, psx, psy, Math.max(8, r - 5), '#fff7e0', f * 0.8, 1, true, tick * 0.14, 0.72);
  drawSparkleGlint(ctx, psx, psy - 14, f > 0.5 ? 4 : 3, PALETTE.accentAmberBright, '#fff7e0', f * 0.96);
}
