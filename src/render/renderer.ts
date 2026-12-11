import {
  DISPLAY_CONTRACT,
  PALETTE,
  hasSprite,
  lerpTransform,
  type AtlasCategory,
} from '../contracts/index.ts';
import { drawAtlasSprite, type LoadedAtlas, type SpriteVariant } from '../assets/atlas.ts';
import {
  getHeroById,
  hashCoords2D,
  type DamageNumberTier,
  type EnemyEntity,
  type ProjectileEntity,
  type SimState,
} from '../sim/index.ts';
import { drawPixelText, measurePixelText } from './pixelFont.ts';

const W = DISPLAY_CONTRACT.logicalWidth;
const H = DISPLAY_CONTRACT.logicalHeight;
const HALF_W = W / 2;
const HALF_H = H / 2;
const TILE = 16;

function pickCourtyardTileKey(tx: number, ty: number): string {
  // Subtle framed cross-walkway radiating out from courtyard origin sanctum
  const onCross = Math.abs(tx) <= 1 || Math.abs(ty) <= 1;
  const h = hashCoords2D(tx, ty, 4099) % 1000;
  if (onCross) {
    if (tx === 0 && ty === 0) return 'tile.grate_d';
    if (h < 580) return 'tile.flagstone_a';
    if (h < 840) return 'tile.ashwood_flag';
    if (h < 960) return 'tile.flagstone_b';
    return 'tile.dusk_stone';
  }
  if (h < 460) return 'tile.flagstone_a';
  if (h < 700) return 'tile.ashwood_flag';
  if (h < 835) return 'tile.flagstone_b';
  if (h < 915) return 'tile.cobble_c';
  if (h < 962) return 'tile.dusk_stone';
  if (h < 988) return 'tile.ash_leaves';
  if (h < 996) return 'tile.obsidian_slab';
  return 'tile.grate_d';
}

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

/** Crisp integer pixel-stepped warm lantern floor ring (zero soft blur circles). */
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

/** Midpoint integer-pixel ring stroke for crisp retro expanding pulses. */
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
  camX: number,
  camY: number,
): void {
  ctx.fillStyle = PALETTE.bgDeep;
  ctx.fillRect(0, 0, W, H);

  const startTx = Math.floor(camX / TILE) - 1;
  const startTy = Math.floor(camY / TILE) - 1;
  const endTx = startTx + Math.ceil(W / TILE) + 2;
  const endTy = startTy + Math.ceil(H / TILE) + 2;

  for (let ty = startTy; ty <= endTy; ty += 1) {
    const sy = Math.round(ty * TILE - camY);
    for (let tx = startTx; tx <= endTx; tx += 1) {
      const sx = Math.round(tx * TILE - camX);
      const key = pickCourtyardTileKey(tx, ty);
      if (!drawAtlasSprite(ctx, atlas, key, 'tile', sx, sy)) {
        const checker = ((tx + ty) & 1) === 0;
        ctx.fillStyle = checker ? PALETTE.tilePrimary : PALETTE.tileSecondary;
        ctx.fillRect(sx, sy, TILE, TILE);
      }
      // Faint recessed curb seam framing the courtyard cross-walkway
      if (Math.abs(tx) === 1 || Math.abs(ty) === 1) {
        ctx.fillStyle = 'rgba(11, 13, 22, 0.24)';
        if (tx === -1) ctx.fillRect(sx, sy, 1, TILE);
        if (tx === 1) ctx.fillRect(sx + TILE - 1, sy, 1, TILE);
        if (ty === -1) ctx.fillRect(sx, sy, TILE, 1);
        if (ty === 1) ctx.fillRect(sx, sy + TILE - 1, TILE, 1);
      }
    }
  }
}

function drawProjectile(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedAtlas,
  p: ProjectileEntity,
  camX: number,
  camY: number,
  alpha: number,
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
        const thick = u > 0.25 && u < 0.88 ? 4 : 2;
        ctx.fillStyle = outer;
        ctx.fillRect(bx - Math.floor(segW / 2), sy + arcY - Math.floor(thick / 2) - 1, segW, thick + 2);
        ctx.fillStyle = mid;
        ctx.fillRect(bx - Math.floor(segW / 2), sy + arcY - Math.floor(thick / 2), segW, thick);
        if (u > 0.18) {
          ctx.fillStyle = core;
          ctx.fillRect(bx - Math.floor(segW / 2), sy + arcY, segW, Math.max(1, thick - 2));
        }
      }
      // Crisp trailing pixel tip sparks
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
      for (let k = 3; k >= 1; k -= 1) {
        const tx = Math.round(sx - nx * k * 4);
        const ty = Math.round(sy - ny * k * 4);
        const sz = k === 1 ? 3 : k === 2 ? 2 : 1;
        ctx.fillStyle = k === 3 ? tailColor : bodyColor;
        ctx.fillRect(tx - Math.floor(sz / 2), ty - Math.floor(sz / 2), sz, sz);
      }
      // Crisp dark-bordered glowing pixel arrowhead diamond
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
      if (!drawAtlasSprite(ctx, atlas, key, 'icon', sx, sy, { quarterTurns: quarter })) {
        break;
      }
      break;
    }
    case 'boomerang_cleaver': {
      const quarter = (Math.floor(p.ageSec * 18) & 3) as 0 | 1 | 2 | 3;
      const key = p.evolved ? 'icon.evo.eclipse_disc' : 'icon.weapon.boomerang_cleaver';
      drawAtlasSprite(ctx, atlas, key, 'icon', sx, sy, { quarterTurns: quarter });
      break;
    }
    case 'storm_bolt': {
      const fade = 1 - t;
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = fade;
      let curX = sx;
      for (let y = 0; y < sy; y += 8) {
        const jitter = ((hashCoords2D(p.id, y, 71) % 7) - 3) * 2;
        const nextX = y + 8 >= sy ? sx : sx + jitter;
        const segX = Math.min(curX, nextX);
        const segW = Math.abs(nextX - curX) + 3;
        ctx.fillStyle = p.evolved ? PALETTE.accentArcane : PALETTE.accentFrost;
        ctx.fillRect(segX - 1, y, segW + 2, 8);
        ctx.fillStyle = PALETTE.textPrimary;
        ctx.fillRect(segX, y, Math.max(2, segW - 1), 8);
        curX = nextX;
      }
      ctx.globalAlpha = prevA;
      break;
    }
    case 'frost_pulse':
    case 'ward_ring':
    case 'cinder_zone':
      // Rendered as crisp stepped ground rings in background layer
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

function drawDamageNumbers(ctx: CanvasRenderingContext2D, state: SimState, camX: number, camY: number, hudTopSafe: number): void {
  const marginX = 8;
  const maxY = H - 14;
  for (let i = 0; i < state.damageNumbers.length; i += 1) {
    const n = state.damageNumbers[i]!;
    const progress = Math.min(1, n.ageSec / Math.max(0.01, n.lifetimeSec));
    // Crisp spring-pop vertical recoil + integer scale accent for crits at early peak
    const popScale = n.tier === 'crit' && progress < 0.24 ? 2 : 1;
    const popLift = progress < 0.14 ? Math.round(Math.sin((progress / 0.14) * Math.PI * 0.5) * 4) : 4;
    // Smooth late-fade with outline dissipating slightly faster to prevent muddy dark fringes
    const fade = progress < 0.62 ? 1 : Math.max(0, 1 - (progress - 0.62) / 0.38);
    const outlineAlpha = Math.pow(fade, 1.45);

    const textW = measurePixelText(n.text, popScale);
    const rawX = Math.round(n.x - camX - textW / 2);
    const rawY = Math.round(n.y - camY - popLift);
    const clampedX = Math.max(marginX, Math.min(W - marginX - textW, rawX));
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

function findActiveBoss(state: SimState): EnemyEntity | null {
  for (let i = state.enemies.length - 1; i >= 0; i -= 1) {
    const e = state.enemies[i]!;
    if (e.category === 'boss' && e.hp > 0) {
      return e;
    }
  }
  return null;
}

function computeHudTopSafe(state: Readonly<SimState>): number {
  const hasBoss = findActiveBoss(state) !== null;
  const hasBanner = state.bannerTimerSec > 0 && Boolean(state.bannerText) && state.mode === 'playing';
  if (hasBoss && hasBanner) return 64;
  if (hasBoss || hasBanner) return 50;
  return 38;
}

function drawHud(ctx: CanvasRenderingContext2D, atlas: LoadedAtlas, state: SimState): number {
  const p = state.player;

  // 1. Full-width top XP bar (6px tall, crisp stepped cyan-azure gleam)
  const xpH = 6;
  ctx.fillStyle = '#090b13';
  ctx.fillRect(0, 0, W, xpH);
  const xpRatio = Math.max(0, Math.min(1, p.xp / Math.max(1, p.xpToNext)));
  const fillW = Math.round((W - 2) * xpRatio);
  if (fillW > 0) {
    ctx.fillStyle = PALETTE.xpDiamond;
    ctx.fillRect(1, 1, fillW, xpH - 2);
    ctx.fillStyle = PALETTE.accentFrost;
    ctx.fillRect(1, 1, fillW, 1);
    if (fillW >= 3) {
      ctx.fillStyle = PALETTE.textPrimary;
      ctx.fillRect(fillW - 1, 1, 2, xpH - 2);
    }
  }
  ctx.fillStyle = PALETTE.hudBorder;
  ctx.fillRect(0, xpH, W, 1);

  // 2. Centered crisp timer plaque (`MM:SS`)
  const clock = formatClock(state.elapsedSec);
  const clockW = measurePixelText(clock, 2);
  const plaqueW = clockW + 14;
  const plaqueX = Math.round((W - plaqueW) / 2);
  const plaqueY = 10;
  drawPanelPatch(ctx, plaqueX, plaqueY, plaqueW, 18, PALETTE.hudBorder);
  // Subtle warm amber top corner ticks
  ctx.fillStyle = PALETTE.accentAmber;
  ctx.fillRect(plaqueX + 1, plaqueY + 1, 2, 1);
  ctx.fillRect(plaqueX + plaqueW - 3, plaqueY + 1, 2, 1);
  drawPixelText(ctx, clock, HALF_W, plaqueY + 3, {
    color: PALETTE.textPrimary,
    scale: 2,
    align: 'center',
    outlineColor: '#070910',
  });

  // 3. Top-left compact weapon & passive slot grid (exact native 20x20 icons!)
  const slotSize = 22;
  const slotGap = 2;
  const slotStartX = 6;
  const slotStartY = 10;
  for (let i = 0; i < 4; i += 1) {
    const sx = slotStartX + i * (slotSize + slotGap);
    const slot = p.weapons[i];
    const border = slot?.evolvedId
      ? PALETTE.accentAmberBright
      : slot
        ? PALETTE.accentAmber
        : '#2b3044';
    drawPanelPatch(ctx, sx, slotStartY, slotSize, slotSize, border, slot ? 'rgba(14,16,26,0.9)' : 'rgba(14,16,26,0.52)');
    if (slot) {
      const iconKey = slot.evolvedId ? `icon.evo.${slot.evolvedId}` : `icon.weapon.${slot.weaponId}`;
      drawAtlasSprite(ctx, atlas, iconKey, 'icon', sx + 11, slotStartY + 11);
      const tag = slot.evolvedId ? `E${slot.level}` : `${slot.level}`;
      drawPixelText(ctx, tag, sx + slotSize - 2, slotStartY + slotSize - 7, {
        color: slot.evolvedId ? PALETTE.accentAmberBright : PALETTE.textPrimary,
        scale: 1,
        align: 'right',
        outlineColor: '#070910',
      });
    }
  }
  // Extra weapon slots 5-6 if unlocked
  for (let i = 4; i < p.weapons.length; i += 1) {
    const sx = slotStartX + i * (slotSize + slotGap);
    const slot = p.weapons[i]!;
    drawPanelPatch(ctx, sx, slotStartY, slotSize, slotSize, PALETTE.accentAmber);
    const iconKey = slot.evolvedId ? `icon.evo.${slot.evolvedId}` : `icon.weapon.${slot.weaponId}`;
    drawAtlasSprite(ctx, atlas, iconKey, 'icon', sx + 11, slotStartY + 11);
    drawPixelText(ctx, `${slot.level}`, sx + slotSize - 2, slotStartY + slotSize - 7, {
      color: PALETTE.textPrimary,
      scale: 1,
      align: 'right',
      outlineColor: '#070910',
    });
  }

  // Passive relics strip (compact row right below weapon slots when collected)
  let leftBottom = slotStartY + slotSize + 3;
  if (p.passives.length > 0) {
    for (let i = 0; i < p.passives.length; i += 1) {
      const pas = p.passives[i]!;
      const sx = slotStartX + i * (slotSize + slotGap);
      drawPanelPatch(ctx, sx, leftBottom, slotSize, slotSize, PALETTE.accentArcane);
      drawAtlasSprite(ctx, atlas, `icon.passive.${pas.passiveId}`, 'icon', sx + 11, leftBottom + 11);
      drawPixelText(ctx, `${pas.level}`, sx + slotSize - 2, leftBottom + slotSize - 7, {
        color: '#c4b5fd',
        scale: 1,
        align: 'right',
        outlineColor: '#070910',
      });
    }
    leftBottom += slotSize + 3;
  }

  // Compact HP readout strip below slots
  const hpBarW = 94;
  const hpBarH = 10;
  drawPanelPatch(ctx, slotStartX, leftBottom, hpBarW, hpBarH, state.godMode ? PALETTE.accentAmberBright : PALETTE.hudBorder);
  const hpRatio = Math.max(0, Math.min(1, p.hp / Math.max(1, p.maxHp)));
  ctx.fillStyle = PALETTE.hpTrack;
  ctx.fillRect(slotStartX + 1, leftBottom + 1, hpBarW - 2, hpBarH - 2);
  ctx.fillStyle = state.godMode ? PALETTE.accentAmber : PALETTE.hpFill;
  ctx.fillRect(slotStartX + 1, leftBottom + 1, Math.round((hpBarW - 2) * hpRatio), hpBarH - 2);
  const hpLabel = state.godMode ? 'GOD MODE' : `HP ${Math.ceil(p.hp)}/${p.maxHp}`;
  drawPixelText(ctx, hpLabel, slotStartX + hpBarW / 2, leftBottom + 2, {
    color: PALETTE.textPrimary,
    scale: 1,
    align: 'center',
    outlineColor: '#070910',
  });

  // 4. Top-right telemetry patches: LV, KILLS, GOLD, and tappable Pause chip (`II`)
  const pauseW = 20;
  const pauseX = W - pauseW - 6;
  const topY = 10;
  drawPanelPatch(ctx, pauseX, topY, pauseW, 14, PALETTE.hudBorder);
  ctx.fillStyle = PALETTE.textPrimary;
  ctx.fillRect(pauseX + 7, topY + 4, 2, 6);
  ctx.fillRect(pauseX + 11, topY + 4, 2, 6);

  const lvText = `LV ${p.level}`;
  const lvW = measurePixelText(lvText, 1) + 10;
  const lvX = pauseX - lvW - 3;
  drawPanelPatch(ctx, lvX, topY, lvW, 14, PALETTE.accentFrost);
  drawPixelText(ctx, lvText, lvX + lvW / 2, topY + 4, {
    color: PALETTE.accentFrost,
    scale: 1,
    align: 'center',
    outlineColor: '#070910',
  });

  const killText = String(state.kills);
  const goldText = String(state.gold);
  const statW = Math.max(measurePixelText(killText, 1), measurePixelText(goldText, 1)) + 16;
  const statX = W - statW - 6;
  const statY = topY + 17;
  drawPanelPatch(ctx, statX, statY, statW, 13, '#2f354d');
  drawMicroSkull(ctx, statX + 4, statY + 4);
  drawPixelText(ctx, killText, statX + statW - 4, statY + 4, {
    color: PALETTE.textPrimary,
    scale: 1,
    align: 'right',
    outlineColor: '#070910',
  });

  const goldY = statY + 15;
  drawPanelPatch(ctx, statX, goldY, statW, 13, '#2f354d');
  drawMicroCoin(ctx, statX + 4, goldY + 4);
  drawPixelText(ctx, goldText, statX + statW - 4, goldY + 4, {
    color: PALETTE.accentAmberBright,
    scale: 1,
    align: 'right',
    outlineColor: '#070910',
  });

  // 5. Boss HP bar if an active boss stalks the courtyard
  let hudTopSafe = 38;
  const boss = findActiveBoss(state);
  if (boss) {
    const bw = 200;
    const bh = 8;
    const bx = Math.round((W - bw) / 2);
    const by = 33;
    drawPanelPatch(ctx, bx - 1, by - 1, bw + 2, bh + 2, PALETTE.accentAmber);
    ctx.fillStyle = '#241019';
    ctx.fillRect(bx, by, bw, bh);
    const ratio = Math.max(0, Math.min(1, boss.hp / Math.max(1, boss.maxHp)));
    ctx.fillStyle = PALETTE.accentEmber;
    ctx.fillRect(bx, by, Math.round(bw * ratio), bh);
    ctx.fillStyle = '#ff8b7b';
    ctx.fillRect(bx, by, Math.round(bw * ratio), 1);
    drawPixelText(ctx, boss.name, HALF_W, by + 1, {
      color: PALETTE.textPrimary,
      scale: 1,
      align: 'center',
      outlineColor: '#070910',
    });
    hudTopSafe = 50;
  }

  // 6. Brief zone / milestone announcement banner
  if (state.bannerTimerSec > 0 && state.bannerText && state.mode === 'playing') {
    const fade = state.bannerTimerSec < 0.45 ? state.bannerTimerSec / 0.45 : 1;
    const prevA = ctx.globalAlpha;
    ctx.globalAlpha = fade;
    const tw = measurePixelText(state.bannerText, 1);
    const by = boss ? 46 : 33;
    drawPanelPatch(ctx, HALF_W - tw / 2 - 8, by, tw + 16, 13, PALETTE.accentAmber, 'rgba(14,16,26,0.82)');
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
): void {
  ctx.imageSmoothingEnabled = DISPLAY_CONTRACT.imageSmoothingEnabled;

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

  const focusX = state.mode === 'title' ? Math.sin(titleDriftSec * 0.22) * 44 : playerPos.x;
  const focusY = state.mode === 'title' ? Math.cos(titleDriftSec * 0.16) * 24 : playerPos.y;
  const camX = Math.round(focusX - HALF_W + shakeX);
  const camY = Math.round(focusY - HALF_H + shakeY);

  // 1. Seamless dark indigo-slate Moonlit Ashwood Courtyard tiles
  drawGroundFloor(ctx, atlas, camX, camY);

  // 2. Crisp pixel-stepped ambient lantern pools (under fire props + player)
  const flicker = (state.tick & 8) === 0 ? 0 : 2;
  for (let i = 0; i < state.props.length; i += 1) {
    const prop = state.props[i]!;
    if (!prop.emitsFire) continue;
    const sx = prop.x - camX;
    const sy = prop.y - camY - 2;
    if (sx < -48 || sx > W + 48 || sy < -48 || sy > H + 48) continue;
    drawSteppedLightPatch(ctx, sx, sy, 28 + flicker, 18 + Math.floor(flicker / 2), PALETTE.accentAmber, 0.055);
    drawSteppedLightPatch(ctx, sx, sy, 15 + flicker, 10, PALETTE.accentAmberBright, 0.065);
  }
  if (state.mode !== 'title') {
    const psx = playerPos.x - camX;
    const psy = playerPos.y - camY - 2;
    drawSteppedLightPatch(ctx, psx, psy, 30, 20, PALETTE.accentFrost, 0.04);
  }

  // 3. Faint dashed orbit path guide while Orbit Blades are active + ground zones
  const hasOrbit = state.projectiles.find((pr) => pr.kind === 'orbit_blade');
  if (hasOrbit) {
    drawPixelRing(
      ctx,
      playerPos.x - camX,
      playerPos.y - camY - 5,
      hasOrbit.orbitRadius,
      hasOrbit.evolved ? PALETTE.accentAmber : PALETTE.accentArcane,
      0.24,
      1,
      true,
    );
  }
  for (let i = 0; i < state.projectiles.length; i += 1) {
    const pr = state.projectiles[i]!;
    if (pr.kind === 'cinder_zone') {
      const sx = pr.x - camX;
      const sy = pr.y - camY;
      drawSteppedLightPatch(ctx, sx, sy, pr.radius, Math.round(pr.radius * 0.72), PALETTE.accentEmber, 0.24);
      drawPixelRing(ctx, sx, sy, pr.radius, PALETTE.accentAmber, 0.65, 1, true);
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
        drawSteppedLightPatch(ctx, sx, sy - 2, 16, 10, PALETTE.accentAmberBright, 0.14);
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
    if (sx < -40 || sx > W + 40 || sy < -52 || sy > H + 40) continue;
    const bobAmp = e.category === 'swarmer' ? 2 : e.category === 'boss' ? 1 : 2;
    const bob = -Math.round(Math.abs(Math.sin(e.walkPhase)) * bobAmp);
    queue.push({
      sortY: ep.y,
      draw: () => {
        const shadowRx = e.category === 'boss' ? 16 : e.category === 'elite' ? 12 : e.category === 'standard' ? 8 : 6;
        if (e.category === 'boss') {
          drawPixelRing(ctx, sx, sy, 19, PALETTE.accentEmber, 0.62, 1, false);
        } else if (e.isElite) {
          drawPixelRing(ctx, sx, sy, 13, PALETTE.accentAmber, 0.45, 1, true);
        }
        drawContactShadow(ctx, sx, sy + 1, shadowRx, e.category === 'boss' ? 5 : 3);
        const variant: SpriteVariant =
          e.hitFlashSec > 0
            ? e.hitFlashCrit
              ? 'flash_crit'
              : 'flash_white'
            : e.freezeSec > 0 || state.wave.globalFreezeSec > 0
              ? 'frozen'
              : e.isElite && e.category !== 'boss'
                ? 'elite'
                : 'base';
        drawAtlasSprite(ctx, atlas, e.spriteKey, e.category as AtlasCategory, sx, sy + bob, {
          flipX: !e.faceRight,
          variant,
        });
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
        // Crisp grounded world-space player HP gauge tucked neatly beneath shadow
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

  // 5. Crisp pixel-stepped weapon projectiles & pulses
  for (let i = 0; i < state.projectiles.length; i += 1) {
    drawProjectile(ctx, atlas, state.projectiles[i]!, camX, camY, alpha);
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

  // 7. Subtle stepped indigo edge border vignette framing the courtyard
  ctx.fillStyle = 'rgba(10, 12, 22, 0.28)';
  ctx.fillRect(0, 0, W, 6);
  ctx.fillRect(0, H - 8, W, 8);
  ctx.fillRect(0, 0, 6, H);
  ctx.fillRect(W - 6, 0, 6, H);

  if (state.mode === 'title') {
    return;
  }

  // 8. Clamped, HUD-dodging floating damage numbers beneath crisp in-canvas pixel HUD
  const hudTopSafe = computeHudTopSafe(state);
  drawDamageNumbers(ctx, state, camX, camY, hudTopSafe);
  drawHud(ctx, atlas, state);

  // Brief unobtrusive controls prompt at run start
  if (state.mode === 'playing' && state.elapsedSec < 5.5) {
    const fade = state.elapsedSec > 4.2 ? Math.max(0, (5.5 - state.elapsedSec) / 1.3) : 0.85;
    drawPixelText(ctx, 'WASD / DRAG / STICK   ESC PAUSE   F9 TOOLS', 8, H - 12, {
      color: PALETTE.textMuted,
      scale: 1,
      outlineColor: '#070910',
      alpha: fade,
    });
  }
}
