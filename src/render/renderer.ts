import {
  BASE_HERO_STATS,
  DISPLAY_CONTRACT,
  PALETTE,
  hasSprite,
  lerpTransform,
  type AtlasCategory,
} from '../contracts/index.ts';
import { drawAtlasSprite, type LoadedAtlas, type SpriteVariant } from '../assets/atlas.ts';
import {
  WALKABLE_TILE_SIZE,
  getBiomeById,
  getHeroById,
  hashCoords2D,
  isWalkableTileCell,
  pickBiomeTileKey,
  resolveSlotCurve,
  type BiomeDefinition,
  type DamageNumberTier,
  type EnemyEntity,
  type ProjectileEntity,
  type SimState,
} from '../sim/index.ts';
import { drawPixelText, measurePixelText } from './pixelFont.ts';
import type { AdaptiveViewportMetrics } from './viewport.ts';

const TILE = WALKABLE_TILE_SIZE;

/** Crisp stepped pixel oval contact shadow (no blurry radial gradients). */
function drawContactShadow(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number): void {
  const x = Math.round(cx);
  const y = Math.round(cy);
  const w = Math.max(4, Math.round(rx));
  const h = Math.max(2, Math.round(ry));
  ctx.fillStyle = 'rgba(7, 9, 16, 0.54)';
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

function drawGroundFloor(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedAtlas,
  biome: BiomeDefinition,
  camX: number,
  camY: number,
  viewW: number,
  viewH: number,
): void {
  ctx.fillStyle = biome.bgDeep;
  ctx.fillRect(0, 0, viewW, viewH);

  const startTx = Math.floor(camX / TILE) - 1;
  const startTy = Math.floor(camY / TILE) - 1;
  const endTx = startTx + Math.ceil(viewW / TILE) + 2;
  const endTy = startTy + Math.ceil(viewH / TILE) + 2;

  for (let ty = startTy; ty <= endTy; ty += 1) {
    const sy = Math.round(ty * TILE - camY);
    for (let tx = startTx; tx <= endTx; tx += 1) {
      const sx = Math.round(tx * TILE - camX);
      const h = hashCoords2D(tx, ty, 4099);
      const key = pickBiomeTileKey(biome.id, tx, ty, h);
      if (!drawAtlasSprite(ctx, atlas, key, 'tile', sx, sy, { variant: biome.tileVariant })) {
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
 * Renders Cinder Trail / Inferno Wake ground flames clipped strictly to discrete
 * walkable `16x16` tile cells unobstructed by non-breakable stone landmarks.
 */
function drawWalkableCinderZone(
  ctx: CanvasRenderingContext2D,
  state: Readonly<SimState>,
  pr: ProjectileEntity,
  camX: number,
  camY: number,
  viewW: number,
  viewH: number,
): void {
  const r = pr.radius;
  const ry = Math.max(10, Math.round(r * 0.76));
  const minTx = Math.floor((pr.x - r) / TILE);
  const maxTx = Math.floor((pr.x + r) / TILE);
  const minTy = Math.floor((pr.y - ry) / TILE);
  const maxTy = Math.floor((pr.y + ry) / TILE);
  const lifeLeft = Math.max(0, 1 - pr.ageSec / Math.max(0.01, pr.lifetimeSec));
  const alphaFade = lifeLeft < 0.22 ? lifeLeft / 0.22 : 1;
  const animStep = Math.floor(state.tick / 6);

  const prevAlpha = ctx.globalAlpha;
  for (let ty = minTy; ty <= maxTy; ty += 1) {
    const sy = Math.round(ty * TILE - camY);
    if (sy + TILE < 0 || sy > viewH) continue;
    const cellCenterY = ty * TILE + TILE * 0.5;
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      const sx = Math.round(tx * TILE - camX);
      if (sx + TILE < 0 || sx > viewW) continue;
      if (!isWalkableTileCell(state.props, tx, ty)) continue;
      const cellCenterX = tx * TILE + TILE * 0.5;
      const nx = (cellCenterX - pr.x) / Math.max(1, r);
      const ny = (cellCenterY - pr.y) / Math.max(1, ry);
      const distNormSq = nx * nx + ny * ny;
      if (distNormSq > 1.04) continue;

      const cellHash = hashCoords2D(tx, ty, pr.id * 31 + 17);
      const edgeTile = distNormSq > 0.56;
      const pad = edgeTile ? 3 : 1;

      // Subtle charred scorch & ember seam confined strictly inside this 16x16 walkable tile rect
      ctx.globalAlpha = prevAlpha * alphaFade * (edgeTile ? 0.24 : 0.36);
      ctx.fillStyle = '#2a0e12';
      ctx.fillRect(sx + pad, sy + pad + 1, TILE - pad * 2, TILE - pad * 2 - 1);

      ctx.globalAlpha = prevAlpha * alphaFade * (edgeTile ? 0.36 : 0.52);
      ctx.fillStyle = pr.evolved ? '#b83b28' : '#9c2c23';
      ctx.fillRect(sx + pad + 1, sy + pad + 3, TILE - (pad + 1) * 2, TILE - (pad + 2) * 2);
      ctx.fillRect(sx + pad + 2, sy + pad + 1, TILE - (pad + 2) * 2, TILE - (pad + 1) * 2);

      // Flickering ember crust flecks strictly inside tile bounds
      ctx.globalAlpha = prevAlpha * alphaFade * (edgeTile ? 0.48 : 0.68);
      ctx.fillStyle = pr.evolved ? PALETTE.accentAmber : '#d9532f';
      const crustY = 4 + (cellHash % 5);
      ctx.fillRect(sx + 2 + (cellHash % 3), sy + crustY, 4, 2);
      ctx.fillRect(sx + 8 + ((cellHash >> 2) % 3), sy + Math.min(12, crustY + 4), 4, 2);

      // 3 crisp tapered multi-tone pixel flame tongues clipped strictly to [sx+1..sx+15, sy+1..sy+15]
      ctx.globalAlpha = prevAlpha * alphaFade * 0.94;
      const flameCount = edgeTile ? 2 : 3;
      for (let f = 0; f < flameCount; f += 1) {
        const fx = 2 + ((cellHash + f * 5) % 10);
        const phase = (animStep + cellHash + f * 3) & 3;
        const fh = phase === 0 ? 5 : phase === 1 ? 8 : phase === 2 ? 6 : 4;
        const baseY = 9 + ((cellHash >> (f + 1)) % 6);
        const topY = Math.max(1, baseY - fh);
        const drawH = Math.max(2, baseY - topY);
        const sway = phase === 1 ? 1 : phase === 3 ? -1 : 0;
        const tipX = Math.max(1, Math.min(TILE - 2, fx + 1 + sway));
        // Outer ember body (3px base tapering to 1px tip)
        ctx.fillStyle = pr.evolved ? PALETTE.accentEmber : '#d9532f';
        ctx.fillRect(sx + fx, sy + Math.max(topY + 2, baseY - 3), 3, Math.min(3, drawH));
        // Mid flame tongue
        ctx.fillStyle = PALETTE.accentAmber;
        ctx.fillRect(sx + fx, sy + Math.max(topY + 1, baseY - fh + 1), 2, Math.max(2, drawH - 1));
        ctx.fillRect(sx + tipX, sy + topY, 1, 2);
        // Incandescent core pixel
        ctx.fillStyle = pr.evolved ? PALETTE.accentFrost : PALETTE.accentAmberBright;
        ctx.fillRect(sx + fx + 1, sy + Math.max(topY + 1, baseY - 2), 1, Math.max(1, Math.min(2, drawH - 2)));
      }
    }
  }
  ctx.globalAlpha = prevAlpha;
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
  const area = stats.areaMul * state.player.areaMul;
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
  camX: number,
  camY: number,
  alpha: number,
  viewW: number,
  viewH: number,
): void {
  const pos = lerpTransform(p, alpha, true);
  const sx = Math.round(pos.x - camX);
  const sy = Math.round(pos.y - camY);
  const t = Math.min(1, p.ageSec / Math.max(0.01, p.lifetimeSec));

  switch (p.kind) {
    case 'whip_slash': {
      const dir = p.faceRight ? 1 : -1;
      const hw = p.halfW;
      const outer = p.evolved ? PALETTE.accentEmber : '#4f83f1';
      const mid = p.evolved ? PALETTE.accentAmber : PALETTE.accentFrost;
      const core = p.evolved ? PALETTE.accentAmberBright : PALETTE.textPrimary;
      const sweep = Math.min(1, t * 2.8);
      const fade = t > 0.58 ? Math.max(0, 1 - (t - 0.58) / 0.42) : 1;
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
      if (p.evolved) {
        drawPixelRing(ctx, sx, sy, 9, PALETTE.accentAmberBright, 0.48, 1, true);
      }
      drawAtlasSprite(ctx, atlas, key, 'icon', sx, sy, { quarterTurns: quarter });
      break;
    }
    case 'boomerang_cleaver': {
      const quarter = (Math.floor(p.ageSec * 18) & 3) as 0 | 1 | 2 | 3;
      const key = p.evolved ? 'icon.evo.eclipse_disc' : 'icon.weapon.boomerang_cleaver';
      if (p.evolved) {
        drawPixelRing(ctx, sx, sy, 10, PALETTE.accentArcane, 0.62, 1, false);
      }
      drawAtlasSprite(ctx, atlas, key, 'icon', sx, sy, { quarterTurns: quarter });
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
      }
      ctx.globalAlpha = prevA;
      break;
    }
    case 'ward_ring':
    case 'cinder_zone':
      // Rendered in grounded floor layer beneath entities
      break;
  }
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

function drawDamageNumbers(
  ctx: CanvasRenderingContext2D,
  state: Readonly<SimState>,
  camX: number,
  camY: number,
  hudTopSafe: number,
  viewW: number,
  viewH: number,
  safeBottom: number,
): void {
  const marginX = 8;
  const maxY = viewH - 14 - safeBottom;
  for (let i = 0; i < state.damageNumbers.length; i += 1) {
    const n = state.damageNumbers[i]!;
    const progress = Math.min(1, n.ageSec / Math.max(0.01, n.lifetimeSec));
    const popScale = n.tier === 'crit' && progress < 0.24 ? 2 : 1;
    const popLift = progress < 0.14 ? Math.round(Math.sin((progress / 0.14) * Math.PI * 0.5) * 4) : 4;
    const fade = progress < 0.62 ? 1 : Math.max(0, 1 - (progress - 0.62) / 0.38);
    const outlineAlpha = Math.pow(fade, 1.45);

    const textW = measurePixelText(n.text, popScale);
    const rawX = Math.round(n.x - camX - textW / 2);
    const rawY = Math.round(n.y - camY - popLift);
    const clampedX = Math.max(marginX, Math.min(viewW - marginX - textW, rawX));
    const clampedY = Math.max(hudTopSafe, Math.min(maxY, rawY));

    drawPixelText(ctx, n.text, clampedX, clampedY, {
      color: damageColorForTier(n.tier),
      scale: popScale,
      outlineColor: '#090b13',
      alpha: fade,
      outlineAlpha,
    });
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

function computeHudTopSafe(state: Readonly<SimState>, safeTop: number): number {
  const hasBoss = findActiveBoss(state) !== null;
  const hasBanner = state.bannerTimerSec > 0 && Boolean(state.bannerText) && state.mode === 'playing';
  if (hasBoss && hasBanner) return safeTop + 66;
  if (hasBoss || hasBanner) return safeTop + 52;
  return safeTop + 40;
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
  const compact = W < 460;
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

  const topY = xpY + xpH + 4;

  // 2. Centered crisp timer plaque (`MM:SS`)
  const clock = formatClock(state.elapsedSec);
  const clockW = measurePixelText(clock, 2);
  const plaqueW = clockW + 14;
  const plaqueX = Math.round((W - plaqueW) / 2);
  drawPanelPatch(ctx, plaqueX, topY, plaqueW, 18, PALETTE.hudBorder);
  ctx.fillStyle = biome.accentHex;
  ctx.fillRect(plaqueX + 1, topY + 1, 2, 1);
  ctx.fillRect(plaqueX + plaqueW - 3, topY + 1, 2, 1);
  drawPixelText(ctx, clock, HALF_W, topY + 3, {
    color: PALETTE.textPrimary,
    scale: 2,
    align: 'center',
    outlineColor: '#070910',
  });

  // 3. Top-left 6 Weapon + 6 Passive HUD slots (exact 20x20 native atlas icons)
  const slotSize = 22;
  const slotGap = 2;
  const cols = compact ? 3 : BASE_HERO_STATS.maxWeaponSlots;
  const slotStartX = 6 + safeLeft;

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
      drawAtlasSprite(ctx, atlas, `icon.passive.${pas.passiveId}`, 'icon', sx + 11, sy + 11);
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

  // 4. Top-right telemetry patches positioned cleanly clear of floating Pause & Tools buttons
  const rightEdge = W - 6 - safeRight;
  const telemetryTop = compact ? topY + 26 : topY + 19;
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
  drawPanelPatch(ctx, statX, goldY, statW, 13, '#2f354d');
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
    const bw = Math.min(236, W - (compact ? 16 : 220));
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
  } else if (!state.bannerTimerSec || !state.bannerText) {
    const stageTag = `${biome.stageRoman} ${biome.shortName.toUpperCase()}`;
    drawPixelText(ctx, stageTag, HALF_W, topY + 21, {
      color: biome.accentHex,
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
      alpha: 0.78,
    });
  }

  // 6. Brief zone / milestone announcement banner
  if (state.bannerTimerSec > 0 && state.bannerText && state.mode === 'playing') {
    const fade = state.bannerTimerSec < 0.45 ? state.bannerTimerSec / 0.45 : 1;
    const prevA = ctx.globalAlpha;
    ctx.globalAlpha = fade;
    const tw = measurePixelText(state.bannerText, 1);
    const by = boss ? (compact ? hudTopSafe : topY + 37) : topY + 23;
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
): void {
  ctx.imageSmoothingEnabled = DISPLAY_CONTRACT.imageSmoothingEnabled;

  const W = viewport.logicalWidth;
  const H = viewport.logicalHeight;
  const HALF_W = W / 2;
  const HALF_H = H / 2;
  const biome = getBiomeById(state.biomeId);

  const p = state.player;
  const playerPos = lerpTransform(p, alpha, true);
  let shakeX = 0;
  let shakeY = 0;
  if (state.screenShakeSec > 0 && state.mode === 'playing') {
    const mag = Math.max(1, Math.round(state.screenShakeMag));
    shakeX = ((state.tick * 7) % 3) - 1;
    shakeY = ((state.tick * 13) % 3) - 1;
    shakeX *= mag;
    shakeY *= mag;
  }

  const focusX = state.mode === 'title' ? Math.sin(titleDriftSec * 0.22) * 52 : playerPos.x;
  const focusY = state.mode === 'title' ? Math.cos(titleDriftSec * 0.16) * 26 : playerPos.y;
  const camX = Math.round(focusX - HALF_W + shakeX);
  const camY = Math.round(focusY - HALF_H + shakeY);

  // 1. Biome-themed seamless 1x pixel tiled arena floor
  drawGroundFloor(ctx, atlas, biome, camX, camY, W, H);

  // 2. Crisp pixel-stepped ambient light pools under fire props + player
  const flicker = (state.tick & 8) === 0 ? 0 : 2;
  for (let i = 0; i < state.props.length; i += 1) {
    const prop = state.props[i]!;
    if (!prop.emitsFire) continue;
    const sx = prop.x - camX;
    const sy = prop.y - camY - 2;
    if (sx < -52 || sx > W + 52 || sy < -52 || sy > H + 52) continue;
    drawSteppedLightPatch(ctx, sx, sy, 32 + flicker, 20 + Math.floor(flicker / 2), biome.lightColor, 0.068);
    drawSteppedLightPatch(ctx, sx, sy, 16 + flicker, 11, biome.lightSecondaryColor, 0.075);
  }
  if (state.mode !== 'title') {
    const psx = playerPos.x - camX;
    const psy = playerPos.y - camY - 2;
    drawSteppedLightPatch(ctx, psx, psy, 32, 22, biome.accentHex, 0.045);
    drawPersistentWardAura(ctx, state, psx, psy);
  }

  // 3. Faint dashed orbit guide while Orbit Blades are active + walkable-tile-clipped Cinder zones
  const hasOrbit = state.projectiles.find((pr) => pr.kind === 'orbit_blade');
  if (hasOrbit) {
    drawPixelRing(
      ctx,
      playerPos.x - camX,
      playerPos.y - camY - 5,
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
      drawWalkableCinderZone(ctx, state, pr, camX, camY, W, H);
    }
  }

  // 4. Y-sorted entities & props for clean 2.5D readability
  const queue: RenderableItem[] = [];

  for (let i = 0; i < state.gems.length; i += 1) {
    const g = state.gems[i]!;
    const gp = lerpTransform(g, alpha, true);
    const sx = gp.x - camX;
    const sy = gp.y - camY;
    if (sx < -16 || sx > W + 16 || sy < -16 || sy > H + 16) continue;
    const bob = Math.round(Math.sin(state.elapsedSec * 5.2 + g.bobOffset));
    queue.push({
      sortY: gp.y - 2,
      draw: () => {
        drawContactShadow(ctx, sx, sy + 4, g.tier === 'vault_cluster' ? 6 : 3, 2);
        drawAtlasSprite(ctx, atlas, g.spriteKey, 'pickup', sx, sy + bob);
        if (g.tier === 'vault_cluster' && (state.tick & 4) === 0) {
          ctx.fillStyle = PALETTE.textPrimary;
          ctx.fillRect(sx - 5, sy - 6 + bob, 1, 1);
          ctx.fillRect(sx + 5, sy - 4 + bob, 1, 1);
        }
      },
    });
  }

  for (let i = 0; i < state.pickups.length; i += 1) {
    const item = state.pickups[i]!;
    const ip = lerpTransform(item, alpha, true);
    const sx = ip.x - camX;
    const sy = ip.y - camY;
    if (sx < -18 || sx > W + 18 || sy < -18 || sy > H + 18) continue;
    const bob = Math.round(Math.sin(state.elapsedSec * 4.5 + item.bobOffset));
    queue.push({
      sortY: ip.y - 1,
      draw: () => {
        drawContactShadow(ctx, sx, sy + 5, 5, 2);
        drawAtlasSprite(ctx, atlas, item.spriteKey, 'pickup', sx, sy + bob);
      },
    });
  }

  for (let i = 0; i < state.chests.length; i += 1) {
    const chest = state.chests[i]!;
    const cp = lerpTransform(chest, alpha, true);
    const sx = cp.x - camX;
    const sy = cp.y - camY;
    if (sx < -24 || sx > W + 24 || sy < -24 || sy > H + 24) continue;
    const pulse = (state.tick & 8) === 0 ? 1 : 0;
    queue.push({
      sortY: cp.y,
      draw: () => {
        drawSteppedLightPatch(
          ctx,
          sx,
          sy - 2,
          18,
          11,
          chest.spriteKey === 'chest.arcane' ? PALETTE.accentArcane : PALETTE.accentAmberBright,
          0.18,
        );
        drawContactShadow(ctx, sx, sy + 1, 10, 3);
        drawAtlasSprite(ctx, atlas, chest.spriteKey, 'chest', sx, sy - pulse);
      },
    });
  }

  for (let i = 0; i < state.props.length; i += 1) {
    const prop = state.props[i]!;
    const sx = Math.round(prop.x - camX);
    const sy = Math.round(prop.y - camY);
    if (sx < -36 || sx > W + 36 || sy < -36 || sy > H + 36) continue;
    queue.push({
      sortY: prop.y,
      draw: () => {
        drawContactShadow(ctx, sx, sy + 1, prop.radius + 1, 3);
        const variant: SpriteVariant = prop.hitFlashSec > 0 ? 'flash_white' : 'base';
        drawAtlasSprite(ctx, atlas, prop.spriteKey, 'prop', sx, sy, { variant });
      },
    });
  }

  for (let i = 0; i < state.enemies.length; i += 1) {
    const e = state.enemies[i]!;
    const ep = lerpTransform(e, alpha, true);
    const sx = ep.x - camX;
    const sy = ep.y - camY;
    if (sx < -44 || sx > W + 44 || sy < -56 || sy > H + 44) continue;
    const isFrozen = e.freezeSec > 0 || state.wave.globalFreezeSec > 0;
    const bobAmp = isFrozen ? 0 : e.category === 'boss' ? 1 : 2;
    const bob = -Math.round(Math.abs(Math.sin(e.walkPhase)) * bobAmp);
    queue.push({
      sortY: ep.y,
      draw: () => {
        const shadowRx = e.category === 'boss' ? 16 : e.category === 'elite' ? 12 : e.category === 'standard' ? 8 : 6;
        if (e.category === 'boss') {
          drawSteppedLightPatch(ctx, sx, sy, 24, 15, biome.accentHex, 0.14);
          drawPixelRing(ctx, sx, sy, 20, PALETTE.accentEmber, 0.72, 1, false);
        } else if (e.isElite) {
          drawPixelRing(ctx, sx, sy, 13, PALETTE.accentAmber, 0.48, 1, true);
        }
        drawContactShadow(ctx, sx, sy + 1, shadowRx, e.category === 'boss' ? 5 : 3);
        const variant: SpriteVariant =
          e.hitFlashSec > 0
            ? e.hitFlashCrit
              ? 'flash_crit'
              : 'flash_white'
            : isFrozen
              ? 'frozen'
              : e.isElite && e.category !== 'boss'
                ? 'elite'
                : 'base';
        drawAtlasSprite(ctx, atlas, e.spriteKey, e.category as AtlasCategory, sx, sy + bob, {
          flipX: !e.faceRight,
          variant,
        });
        if (isFrozen) {
          // Crisp cyan chill crystal pips beneath & flanking frozen foes
          ctx.fillStyle = PALETTE.accentFrost;
          ctx.fillRect(sx - shadowRx + 1, sy - 1, 2, 2);
          ctx.fillRect(sx + shadowRx - 3, sy - 2, 2, 2);
          ctx.fillStyle = PALETTE.textPrimary;
          ctx.fillRect(sx - shadowRx + 2, sy - 10, 1, 1);
          ctx.fillRect(sx + shadowRx - 2, sy - 7, 1, 1);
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
    const sx = playerPos.x - camX;
    const sy = playerPos.y - camY;
    const bob = -Math.round(Math.abs(Math.sin(p.walkPhase)) * 1.6);
    queue.push({
      sortY: playerPos.y,
      draw: () => {
        drawContactShadow(ctx, sx, sy + 1, 9, 3);
        const variant: SpriteVariant = p.hitFlashSec > 0 ? 'flash_white' : 'base';
        drawAtlasSprite(ctx, atlas, hero.spriteKey, 'hero', sx, sy + bob, {
          flipX: !p.faceRight,
          variant,
        });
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
  for (let i = 0; i < state.projectiles.length; i += 1) {
    drawProjectile(ctx, atlas, state.projectiles[i]!, camX, camY, alpha, W, H);
  }

  // 6. Crisp pixel particles & atlas sprite burst VFX
  for (let i = 0; i < state.particles.length; i += 1) {
    const fx = state.particles[i]!;
    const t = Math.min(1, fx.ageSec / Math.max(0.01, fx.lifetimeSec));
    const sx = Math.round(fx.x - camX);
    const sy = Math.round(fx.y - camY);
    if (fx.kind === 'ring') {
      drawPixelRing(ctx, sx, sy, Math.max(4, fx.maxRadius * t), fx.color, Math.max(0, 1 - t), 2);
    } else if (fx.kind === 'sprite_burst' && fx.spriteKey) {
      if (hasSprite(atlas.manifest, fx.spriteKey, 'pickup')) {
        const prevA = ctx.globalAlpha;
        ctx.globalAlpha = t > 0.65 ? (1 - t) / 0.35 : 1;
        drawAtlasSprite(ctx, atlas, fx.spriteKey, 'pickup', sx, sy);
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

  // 7. Subtle stepped biome edge border vignette
  ctx.fillStyle = biome.vignetteRgba;
  ctx.fillRect(0, 0, W, 6);
  ctx.fillRect(0, H - 8, W, 8);
  ctx.fillRect(0, 0, 6, H);
  ctx.fillRect(W - 6, 0, 6, H);

  if (state.mode === 'title') {
    return;
  }

  // 8. Clamped, HUD-dodging floating damage numbers beneath crisp in-canvas pixel HUD
  const hudTopSafe = computeHudTopSafe(state, viewport.safeTopLogical);
  drawDamageNumbers(ctx, state, camX, camY, hudTopSafe, W, H, viewport.safeBottomLogical);
  drawHud(ctx, atlas, state, biome, viewport);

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
}
