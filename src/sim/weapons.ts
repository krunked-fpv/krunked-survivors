import {
  CORE_WEAPONS,
  EVOLVED_WEAPONS,
  JUICE_CURVES,
  PALETTE,
  RUN_PACING_TUNING,
  getEvolutionLevelStats,
  getWeaponLevelStats,
  snapshotPrevTransform,
  type SeededRng,
  type WeaponId,
  type WeaponLevelCurvePoint,
} from '../contracts/index.ts';
import type {
  EnemyEntity,
  ProjectileEntity,
  SimAudioCue,
  SimState,
  VfxParticleEntity,
  WeaponSlotState,
  WorldPropEntity,
} from './types.ts';

function makeParticle(
  x: number,
  y: number,
  vx: number,
  vy: number,
  size: number,
  color: string,
  lifetimeSec: number,
  kind: VfxParticleEntity['kind'],
  spriteKey: string | null,
  maxRadius: number,
): VfxParticleEntity {
  return {
    prevX: x,
    prevY: y,
    x,
    y,
    vx,
    vy,
    size,
    color,
    prevAgeSec: 0,
    ageSec: 0,
    lifetimeSec,
    kind,
    spriteKey,
    maxRadius,
  };
}

function countWeaponProjectiles(state: Readonly<SimState>, weaponId: WeaponId): number {
  let total = 0;
  for (let i = 0; i < state.projectiles.length; i += 1) {
    if (state.projectiles[i]!.weaponId === weaponId) {
      total += 1;
    }
  }
  return total;
}

export const WALKABLE_TILE_SIZE = 16;

/**
 * Returns true when the discrete `16x16` world tile cell `(tx, ty)` is unobstructed
 * by solid non-breakable stone landmarks so ground flames stay clipped strictly to walkable tiles.
 */
export function isWalkableTileCell(
  props: readonly Readonly<Pick<WorldPropEntity, 'x' | 'y' | 'radius' | 'breakable'>>[],
  tx: number,
  ty: number,
): boolean {
  const cx = tx * WALKABLE_TILE_SIZE + WALKABLE_TILE_SIZE * 0.5;
  const cy = ty * WALKABLE_TILE_SIZE + WALKABLE_TILE_SIZE * 0.5;
  for (let i = 0; i < props.length; i += 1) {
    const prop = props[i]!;
    if (prop.breakable) continue;
    const blockR = Math.max(8, prop.radius);
    const dx = cx - prop.x;
    const dy = cy - (prop.y - 4);
    if (dx * dx + dy * dy < blockR * blockR) {
      return false;
    }
  }
  return true;
}

function snapToWalkableTileCenter(
  props: readonly WorldPropEntity[],
  rawX: number,
  rawY: number,
): { readonly x: number; readonly y: number } {
  const baseTx = Math.floor(rawX / WALKABLE_TILE_SIZE);
  const baseTy = Math.floor(rawY / WALKABLE_TILE_SIZE);
  if (isWalkableTileCell(props, baseTx, baseTy)) {
    return {
      x: baseTx * WALKABLE_TILE_SIZE + WALKABLE_TILE_SIZE * 0.5,
      y: baseTy * WALKABLE_TILE_SIZE + WALKABLE_TILE_SIZE * 0.5,
    };
  }
  for (let ring = 1; ring <= 3; ring += 1) {
    for (let oy = -ring; oy <= ring; oy += 1) {
      for (let ox = -ring; ox <= ring; ox += 1) {
        if (Math.abs(ox) !== ring && Math.abs(oy) !== ring) continue;
        if (isWalkableTileCell(props, baseTx + ox, baseTy + oy)) {
          return {
            x: (baseTx + ox) * WALKABLE_TILE_SIZE + WALKABLE_TILE_SIZE * 0.5,
            y: (baseTy + oy) * WALKABLE_TILE_SIZE + WALKABLE_TILE_SIZE * 0.5,
          };
        }
      }
    }
  }
  return { x: Math.round(rawX), y: Math.round(rawY) };
}

const STARTER_KNOCKBACK_MUL = 1.0;
const ORBIT_BASE_ANGULAR_SPEED = 4.65;

/**
 * Superlinear damage multiplier rewarding focused Lv 6-8 spikes, Evolutions, and paired-relic resonance.
 * Core Lv 1-5 weapons stay strictly at `1.0x` so scattered low-level builds gain no free floor buff.
 * Base mastery and paired resonance combine additively to prevent early multiplicative runaway.
 */
export function getWeaponMasteryMultiplier(
  level: number,
  evolved: boolean,
  hasPairedPassive: boolean,
): number {
  const clamped = Math.max(1, Math.min(8, Math.floor(level)));
  const base = evolved
    ? RUN_PACING_TUNING.evoMasteryBaseMul + (clamped - 1) * RUN_PACING_TUNING.evoMasteryStepPerLevel
    : (RUN_PACING_TUNING.coreMasteryDamageMul[clamped - 1] ?? 1);
  const resonanceBonus =
    hasPairedPassive && (evolved || clamped >= RUN_PACING_TUNING.pairedSynergyResonanceMinLevel)
      ? RUN_PACING_TUNING.pairedSynergyResonanceMul - 1
      : 0;
  return base + resonanceBonus;
}

/**
 * Combines Hero/Shrine/Gilded Might and weapon Mastery/Resonance in one additive stat bucket:
 * `1 + (playerMightMul - 1) + (masteryMul - 1)`. Prevents runaway pre-Min-6 exponential nesting
 * while preserving strong `3x-5x` evolved late-game builds.
 */
export function computeEffectiveWeaponDamageMul(playerMightMul: number, masteryMul: number): number {
  const mightDelta = Number.isFinite(playerMightMul) ? playerMightMul - 1 : 0;
  const masteryDelta = Number.isFinite(masteryMul) ? masteryMul - 1 : 0;
  return Math.max(0.25, 1 + mightDelta + masteryDelta);
}

/**
 * Combines weapon curve area and player Area (Prism Lens + Shrine + Gilded) in one additive bucket:
 * `1 + (weaponAreaMul - 1) + (playerAreaMul - 1)`.
 */
export function computeEffectiveWeaponAreaMul(weaponAreaMul: number, playerAreaMul: number): number {
  const weaponDelta = Number.isFinite(weaponAreaMul) ? weaponAreaMul - 1 : 0;
  const playerDelta = Number.isFinite(playerAreaMul) ? playerAreaMul - 1 : 0;
  return Math.max(0.5, 1 + weaponDelta + playerDelta);
}

/**
 * Returns Orbit Blades active duration and post-expiry cooldown downtime in seconds.
 * Core Lv 1-5 rings carry clear downtime so low-level Orbit Blades aren't a permanent shield;
 * downtime tightens at Lv 7-8 and drops to `0` once evolved into `Aegis Gyre`.
 */
export function getOrbitBladeCycleSec(
  level: number,
  evolved: boolean,
  durationMul: number,
  cooldownMul: number,
): { readonly activeSec: number; readonly offSec: number } {
  const dur = Math.max(0.25, durationMul);
  const cd = Math.max(RUN_PACING_TUNING.minCooldownMul, cooldownMul);
  if (evolved) {
    const evoStats = getEvolutionLevelStats('aegis_gyre', level);
    return { activeSec: Math.max(0.5, (evoStats.durationMs / 1000) * dur), offSec: 0 };
  }
  const table = RUN_PACING_TUNING.orbitBladesCycleSec;
  const idx = Math.max(0, Math.min(table.length - 1, Math.floor(level) - 1));
  const entry = table[idx]!;
  return {
    activeSec: entry.activeSec * dur,
    offSec: Math.max(0.1, entry.offSec * cd),
  };
}

function slotHasPairedPassive(state: Readonly<SimState>, weaponId: WeaponId): boolean {
  const pairedId = CORE_WEAPONS[weaponId].pairedPassiveId;
  for (let i = 0; i < state.player.passives.length; i += 1) {
    if (state.player.passives[i]!.passiveId === pairedId) {
      return true;
    }
  }
  return false;
}

export interface WeaponCombatHooks {
  readonly damageEnemy: (
    state: SimState,
    enemy: EnemyEntity,
    weaponId: WeaponId,
    rawDamage: number,
    critChance: number,
    critMul: number,
    kbX: number,
    kbY: number,
    kbStrength: number,
    freezeSec: number,
    cursed: boolean,
    rng: SeededRng,
  ) => void;
  readonly damagePropAt: (state: SimState, x: number, y: number, radius: number, dmg: number, rng: SeededRng) => void;
  readonly emitCue: (state: SimState, cue: SimAudioCue) => void;
  readonly healPlayer: (state: SimState, amount: number) => void;
}

export function resolveSlotCurve(slot: WeaponSlotState): {
  readonly stats: WeaponLevelCurvePoint;
  readonly critChance: number;
  readonly critMultiplier: number;
  readonly poolLimit: number;
  readonly continuousOrbit: boolean;
  readonly followsPlayer: boolean;
  readonly doubleStrikeDelaySec: number;
  readonly shatterHpRatio: number;
  readonly lifesteal: number;
} {
  if (slot.evolvedId) {
    const evo = EVOLVED_WEAPONS[slot.evolvedId];
    return {
      stats: getEvolutionLevelStats(slot.evolvedId, slot.level),
      critChance: evo.critChance,
      critMultiplier: evo.critMultiplier,
      poolLimit: evo.poolLimit,
      continuousOrbit: evo.traits.continuousOrbit,
      followsPlayer: evo.traits.followsPlayer,
      doubleStrikeDelaySec: evo.traits.doubleStrikeDelayMs / 1000,
      shatterHpRatio: evo.traits.shatterHpRatio,
      lifesteal: evo.traits.lifestealPerProc,
    };
  }
  const core = CORE_WEAPONS[slot.weaponId];
  return {
    stats: getWeaponLevelStats(slot.weaponId, slot.level),
    critChance: core.critChance,
    critMultiplier: core.critMultiplier,
    poolLimit: core.poolLimit,
    continuousOrbit: false,
    followsPlayer: false,
    doubleStrikeDelaySec: 0,
    shatterHpRatio: 0,
    lifesteal: 0,
  };
}

function findNearestEnemy(state: SimState, x: number, y: number, maxRange: number, skipIndex = 0): EnemyEntity | null {
  const maxDistSq = maxRange * maxRange;
  const candidates: { enemy: EnemyEntity; distSq: number }[] = [];
  for (let i = 0; i < state.enemies.length; i += 1) {
    const enemy = state.enemies[i]!;
    if (enemy.hp <= 0) {
      continue;
    }
    const dx = enemy.x - x;
    const dy = enemy.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 <= maxDistSq) {
      candidates.push({ enemy, distSq: d2 });
    }
  }
  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((a, b) => a.distSq - b.distSq || a.enemy.id - b.enemy.id);
  return candidates[skipIndex % candidates.length]!.enemy;
}

function makeBaseProjectile(
  state: SimState,
  slot: WeaponSlotState,
  kind: ProjectileEntity['kind'],
  x: number,
  y: number,
  damage: number,
  critChance: number,
  critMultiplier: number,
  knockback: number,
  freezeSec: number,
  pierceLeft: number,
  lifetimeSec: number,
): ProjectileEntity {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  return {
    id,
    kind,
    weaponId: slot.weaponId,
    evolved: slot.evolvedId !== null,
    prevX: x,
    prevY: y,
    x,
    y,
    vx: 0,
    vy: 0,
    accelX: 0,
    accelY: 0,
    angle: 0,
    orbitRadius: 0,
    orbitAngle: 0,
    orbitSpeed: 0,
    radius: 6,
    halfW: 0,
    halfH: 0,
    damage,
    critChance,
    critMultiplier,
    knockback,
    freezeSec,
    pierceLeft,
    ageSec: 0,
    lifetimeSec,
    tickIntervalSec: 0.35,
    faceRight: state.player.faceRight,
    cursed: state.player.cursedStrikes,
    aftershockTimerSec: 0,
    lifestealLeft: 0,
    shatterRatio: 0,
    followsPlayer: false,
    hitCooldowns: {},
  };
}

function fireSingleRepeat(
  state: SimState,
  slot: WeaponSlotState,
  repeatIndex: number,
  rng: SeededRng,
  hooks: WeaponCombatHooks,
): void {
  const player = state.player;
  const {
    stats,
    critChance,
    critMultiplier,
    poolLimit,
    followsPlayer,
    doubleStrikeDelaySec,
    shatterHpRatio,
    lifesteal,
  } = resolveSlotCurve(slot);
  if (countWeaponProjectiles(state, slot.weaponId) >= poolLimit) {
    return;
  }
  const evo = slot.evolvedId !== null;
  const masteryMul = getWeaponMasteryMultiplier(slot.level, evo, slotHasPairedPassive(state, slot.weaponId));
  const dmg = Math.max(0, Math.round(stats.damage * computeEffectiveWeaponDamageMul(player.mightMul, masteryMul)));
  const area = computeEffectiveWeaponAreaMul(stats.areaMul, player.areaMul);
  const speedMul = stats.speedMul;
  const durMul = player.durationMul;
  const freezeSec = (stats.freezeDurationMs / 1000) * durMul;

  switch (slot.weaponId) {
    case 'arc_whip': {
      const flip = repeatIndex % 2 === 1;
      const halfW = Math.round(42 * area);
      const halfH = Math.round((evo ? 18 : 14) * area);
      let baseRight = player.faceRight;
      if (repeatIndex === 0 && stats.amount + player.bonusAmount === 1) {
        const reachX = halfW * 2 + 16;
        const reachY = halfH + 34;
        let hasAhead = false;
        let hasBehind = false;
        for (let i = 0; i < state.enemies.length; i += 1) {
          const e = state.enemies[i]!;
          if (e.hp <= 0) continue;
          const dx = e.x - player.x;
          const dy = Math.abs(e.y - e.radius * 0.55 - player.y);
          if (dy > reachY || Math.abs(dx) > reachX) continue;
          if ((baseRight && dx >= -4) || (!baseRight && dx <= 4)) {
            hasAhead = true;
            break;
          }
          hasBehind = true;
        }
        if (!hasAhead && hasBehind) {
          baseRight = !baseRight;
        }
      }
      const right = flip ? !baseRight : baseRight;
      const dir = right ? 1 : -1;
      const offsetY = repeatIndex >= 2 ? -10 * (repeatIndex - 1) : -2 - (repeatIndex % 2) * 5;
      // Overlap hero center slightly so bats hugging the sprite never slip into a melee blind spot
      const sx = player.x + dir * (halfW - 4);
      const sy = player.y + offsetY;
      const proj = makeBaseProjectile(
        state,
        slot,
        'whip_slash',
        sx,
        sy,
        dmg,
        critChance,
        critMultiplier,
        stats.knockback * STARTER_KNOCKBACK_MUL,
        freezeSec,
        -1,
        0.21,
      );
      proj.faceRight = right;
      proj.halfW = halfW;
      proj.halfH = halfH;
      proj.radius = halfW;
      proj.tickIntervalSec = 1;
      proj.lifestealLeft = repeatIndex === 0 ? lifesteal : 0;
      state.projectiles.push(proj);
      hooks.emitCue(state, evo ? 'whip_evo' : 'whip');
      break;
    }
    case 'homing_bolt': {
      const target = findNearestEnemy(state, player.x, player.y, 330, repeatIndex);
      let dx = player.facingX || (player.faceRight ? 1 : -1);
      let dy = player.facingY;
      if (target) {
        dx = target.x - player.x;
        dy = target.y - player.y;
      } else {
        const spread = (repeatIndex - 0.5) * 0.24;
        const baseAng = Math.atan2(dy, dx) + spread;
        dx = Math.cos(baseAng);
        dy = Math.sin(baseAng);
      }
      const len = Math.hypot(dx, dy) || 1;
      const speed = 185 * speedMul;
      const proj = makeBaseProjectile(
        state,
        slot,
        'homing_bolt',
        player.x + (dx / len) * 6,
        player.y - 6 + (dy / len) * 6,
        dmg,
        critChance,
        critMultiplier,
        stats.knockback * STARTER_KNOCKBACK_MUL,
        freezeSec,
        stats.pierce,
        1.85,
      );
      proj.vx = (dx / len) * speed;
      proj.vy = (dy / len) * speed;
      proj.angle = Math.atan2(dy, dx);
      proj.radius = Math.max(5, Math.round(5.5 * area));
      proj.tickIntervalSec = 0.28;
      state.projectiles.push(proj);
      hooks.emitCue(state, evo ? 'bolt_evo' : 'bolt');
      break;
    }
    case 'boomerang_cleaver': {
      const target = findNearestEnemy(state, player.x, player.y, 320, repeatIndex);
      let ang = Math.atan2(player.facingY, player.facingX || (player.faceRight ? 1 : -1));
      if (target) {
        ang = Math.atan2(target.y - player.y, target.x - player.x);
      } else {
        ang += repeatIndex * 0.48;
      }
      const launchSpeed = 178 * speedMul;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const proj = makeBaseProjectile(
        state,
        slot,
        'boomerang_cleaver',
        player.x,
        player.y - 6,
        dmg,
        critChance,
        critMultiplier,
        stats.knockback * STARTER_KNOCKBACK_MUL,
        freezeSec,
        -1,
        2.55,
      );
      proj.vx = dx * launchSpeed;
      proj.vy = dy * launchSpeed;
      proj.accelX = -dx * launchSpeed * 1.12;
      proj.accelY = -dy * launchSpeed * 1.12;
      proj.radius = Math.max(8, Math.round(9 * area));
      proj.tickIntervalSec = evo ? 0.36 : 0.42;
      state.projectiles.push(proj);
      hooks.emitCue(state, evo ? 'cleaver_evo' : 'cleaver');
      break;
    }
    case 'storm_strike': {
      let tx = player.x + (rng.nextFloat() * 2 - 1) * 240;
      let ty = player.y + (rng.nextFloat() * 2 - 1) * 132;
      if (repeatIndex < 2) {
        const closeTarget = findNearestEnemy(state, player.x, player.y, 155, repeatIndex);
        if (closeTarget) {
          tx = closeTarget.x;
          ty = closeTarget.y;
        }
      } else {
        const nearby = state.enemies.filter(
          (e) => e.hp > 0 && Math.abs(e.x - player.x) <= 295 && Math.abs(e.y - player.y) <= 165,
        );
        if (nearby.length > 0) {
          const picked = nearby[rng.nextInt(0, nearby.length)]!;
          tx = picked.x;
          ty = picked.y;
        } else if (state.enemies.length > 0) {
          const picked = state.enemies[rng.nextInt(0, state.enemies.length)]!;
          tx = picked.x;
          ty = picked.y;
        }
      }
      const radius = Math.round(18 * Math.min(evo ? 3.8 : 2.7, Math.sqrt(area)));
      const proj = makeBaseProjectile(
        state,
        slot,
        'storm_bolt',
        tx,
        ty,
        dmg,
        critChance,
        critMultiplier,
        stats.knockback,
        freezeSec,
        -1,
        doubleStrikeDelaySec > 0 ? doubleStrikeDelaySec + 0.08 : 0.28,
      );
      proj.radius = radius;
      proj.tickIntervalSec = 1;
      proj.aftershockTimerSec = doubleStrikeDelaySec;
      state.projectiles.push(proj);
      state.particles.push(
        makeParticle(
          tx,
          ty - 4,
          0,
          0,
          20,
          evo ? PALETTE.accentArcane : PALETTE.accentFrost,
          0.24,
          'sprite_burst',
          'pickup.vfx_shock_cyan',
          radius,
        ),
        makeParticle(
          tx,
          ty,
          0,
          0,
          1,
          evo ? PALETTE.accentArcane : PALETTE.accentFrost,
          0.26,
          'ring',
          null,
          radius,
        ),
      );
      hooks.emitCue(state, evo ? 'strike_evo' : 'strike');
      break;
    }
    case 'frost_nova': {
      const radius = Math.round((evo ? 108 : 88) * area);
      // Prevent Lv 1-5 360-degree pulse from permanently stunlocking melee packs while standing AFK;
      // freeze uptime ramps with level and hits full oracle duration + shatter on Absolute Zero evolution.
      const coreFreezeScale = evo ? 1 : 0.45 + (Math.max(1, Math.min(8, slot.level)) - 1) * 0.055;
      const appliedFreezeSec = evo ? Math.max(2.0, freezeSec) : Math.max(0.75, freezeSec * coreFreezeScale);
      const proj = makeBaseProjectile(
        state,
        slot,
        'frost_pulse',
        player.x,
        player.y - 4,
        dmg,
        0,
        1,
        stats.knockback,
        appliedFreezeSec,
        -1,
        0.38,
      );
      proj.radius = radius;
      proj.tickIntervalSec = 1;
      proj.shatterRatio = shatterHpRatio;
      state.projectiles.push(proj);
      state.particles.push(
        makeParticle(player.x, player.y - 4, 0, 0, 1, PALETTE.accentFrost, 0.38, 'ring', null, radius),
      );
      if (evo) {
        state.particles.push(
          makeParticle(
            player.x,
            player.y - 4,
            0,
            0,
            1,
            PALETTE.textPrimary,
            0.3,
            'ring',
            null,
            Math.round(radius * 0.72),
          ),
        );
      }
      hooks.emitCue(state, evo ? 'frost_evo' : 'frost');
      break;
    }
    case 'ward_aura': {
      const radius = Math.round((evo ? 46 : 44) * Math.min(evo ? 3.3 : 2.6, Math.sqrt(area) * 1.12));
      const proj = makeBaseProjectile(
        state,
        slot,
        'ward_ring',
        player.x,
        player.y - 4,
        dmg,
        0,
        1,
        Math.max(0.15, stats.knockback),
        0,
        -1,
        0.32,
      );
      proj.radius = radius;
      proj.tickIntervalSec = 1;
      proj.lifestealLeft = lifesteal;
      proj.followsPlayer = true;
      state.projectiles.push(proj);
      state.particles.push(
        makeParticle(
          player.x,
          player.y - 4,
          0,
          0,
          1,
          evo ? PALETTE.accentAmberBright : PALETTE.accentAmber,
          0.32,
          'ring',
          null,
          radius,
        ),
      );
      hooks.emitCue(state, evo ? 'aura_evo' : 'aura');
      break;
    }
    case 'cinder_trail': {
      let rawX: number;
      let rawY: number;
      const aimed = repeatIndex === 0 ? findNearestEnemy(state, player.x, player.y, 105, 0) : null;
      if (aimed) {
        rawX = aimed.x;
        rawY = aimed.y;
      } else {
        const ang = rng.nextFloat() * Math.PI * 2;
        const dist = followsPlayer ? 30 + rng.nextFloat() * 44 : 38 + rng.nextFloat() * 68;
        rawX = player.x + Math.cos(ang) * dist;
        rawY = player.y + Math.sin(ang) * dist * 0.72;
      }
      const snapped = snapToWalkableTileCenter(state.props, rawX, rawY);
      const durSec = Math.max(1.8, (stats.durationMs / 1000) * durMul);
      const proj = makeBaseProjectile(
        state,
        slot,
        'cinder_zone',
        snapped.x,
        snapped.y,
        dmg,
        critChance,
        critMultiplier,
        stats.knockback,
        0,
        -1,
        durSec,
      );
      proj.radius = Math.round(20 * Math.min(evo ? 3.1 : 2.4, Math.sqrt(area) * 1.1));
      proj.tickIntervalSec = Math.max(0.28, stats.hitboxDelayMs / 1000);
      proj.followsPlayer = followsPlayer;
      state.projectiles.push(proj);
      state.particles.push(
        makeParticle(
          snapped.x,
          snapped.y,
          0,
          -4,
          20,
          evo ? PALETTE.accentAmberBright : PALETTE.accentAmber,
          0.24,
          'sprite_burst',
          'pickup.vfx_burst_fire',
          proj.radius,
        ),
      );
      hooks.emitCue(state, evo ? 'cinder_evo' : 'cinder');
      break;
    }
    case 'orbit_blades':
      // Spawned as a full simultaneous ring in stepWeapons
      break;
  }
}

function spawnOrbitRing(
  state: SimState,
  slot: WeaponSlotState,
  cdMul: number,
  hooks: WeaponCombatHooks,
): void {
  const player = state.player;
  const evo = slot.evolvedId !== null;
  const { stats, critChance, critMultiplier } = resolveSlotCurve(slot);
  const cycle = getOrbitBladeCycleSec(slot.level, evo, player.durationMul, cdMul);
  const count = Math.max(1, stats.amount + player.bonusAmount);
  const effectiveArea = computeEffectiveWeaponAreaMul(stats.areaMul, player.areaMul);
  const radius = Math.round((evo ? 40 : slot.level <= 1 ? 39 : 34) * effectiveArea);
  const durSec = cycle.activeSec;
  const angularSpeed = ORBIT_BASE_ANGULAR_SPEED * stats.speedMul;
  const masteryMul = getWeaponMasteryMultiplier(slot.level, evo, slotHasPairedPassive(state, slot.weaponId));
  const dmg = Math.max(1, Math.round(stats.damage * computeEffectiveWeaponDamageMul(player.mightMul, masteryMul)));

  // Clear previous ring belonging to this slot before launching fresh blades
  state.projectiles = state.projectiles.filter((p) => p.kind !== 'orbit_blade');

  for (let i = 0; i < count; i += 1) {
    const startAngle = slot.orbitPhase + (Math.PI * 2 * i) / count;
    const bx = player.x + Math.cos(startAngle) * radius;
    const by = player.y - 5 + Math.sin(startAngle) * radius;
    const proj = makeBaseProjectile(
      state,
      slot,
      'orbit_blade',
      bx,
      by,
      dmg,
      critChance,
      critMultiplier,
      stats.knockback,
      0,
      -1,
      durSec,
    );
    proj.orbitRadius = radius;
    proj.orbitAngle = startAngle;
    proj.orbitSpeed = angularSpeed;
    proj.radius = Math.max(13, Math.round(13 * effectiveArea));
    proj.tickIntervalSec = evo ? 0.34 : 0.3;
    state.projectiles.push(proj);
  }
  slot.orbitActiveSec = durSec;
  slot.cooldownSec = cycle.offSec;
  hooks.emitCue(state, evo ? 'blade_evo' : 'blade');
}

const WEAPON_TIMER_EPS = 1e-9;

export function stepWeapons(
  state: SimState,
  dtSec: number,
  rng: SeededRng,
  hooks: WeaponCombatHooks,
): void {
  const player = state.player;
  const cdMul = Math.max(RUN_PACING_TUNING.minCooldownMul, player.cooldownMul);

  for (let i = 0; i < player.weapons.length; i += 1) {
    const slot = player.weapons[i]!;
    const { stats, continuousOrbit } = resolveSlotCurve(slot);
    const cooldownPeriodSec = Math.max(0.1, (stats.cooldownMs / 1000) * cdMul);
    slot.orbitPhase += dtSec * ORBIT_BASE_ANGULAR_SPEED * stats.speedMul;

    if (slot.weaponId === 'orbit_blades') {
      if (slot.orbitActiveSec > WEAPON_TIMER_EPS) {
        slot.orbitActiveSec = Math.max(0, slot.orbitActiveSec - dtSec);
        if (continuousOrbit && slot.orbitActiveSec <= WEAPON_TIMER_EPS) {
          spawnOrbitRing(state, slot, cdMul, hooks);
        }
        continue;
      }
      slot.cooldownSec -= dtSec;
      if (slot.cooldownSec <= WEAPON_TIMER_EPS) {
        spawnOrbitRing(state, slot, cdMul, hooks);
      }
      continue;
    }

    if (slot.pendingRepeats > 0) {
      slot.repeatTimerSec -= dtSec;
      while (slot.pendingRepeats > 0 && slot.repeatTimerSec <= WEAPON_TIMER_EPS) {
        const idx = Math.max(0, slot.volleyTotal - slot.pendingRepeats);
        fireSingleRepeat(state, slot, idx, rng, hooks);
        slot.pendingRepeats -= 1;
        if (slot.pendingRepeats > 0) {
          slot.repeatTimerSec += slot.repeatIntervalSec;
        } else {
          slot.repeatTimerSec = 0;
        }
      }
    }

    slot.cooldownSec -= dtSec;
    if (slot.cooldownSec <= WEAPON_TIMER_EPS) {
      while (slot.pendingRepeats > 0) {
        const idx = Math.max(0, slot.volleyTotal - slot.pendingRepeats);
        fireSingleRepeat(state, slot, idx, rng, hooks);
        slot.pendingRepeats -= 1;
      }
      const total = Math.max(1, stats.amount + player.bonusAmount);
      const repeatDelaySec = stats.repeatIntervalMs <= 0 ? 0 : stats.repeatIntervalMs / 1000;
      if (repeatDelaySec <= 0) {
        for (let k = 0; k < total; k += 1) {
          fireSingleRepeat(state, slot, k, rng, hooks);
        }
        slot.pendingRepeats = 0;
        slot.volleyTotal = 0;
        slot.repeatIntervalSec = 0;
        slot.repeatTimerSec = 0;
      } else {
        fireSingleRepeat(state, slot, 0, rng, hooks);
        slot.pendingRepeats = total - 1;
        slot.volleyTotal = total;
        slot.repeatIntervalSec = repeatDelaySec;
        slot.repeatTimerSec = total > 1 ? repeatDelaySec : 0;
      }
      slot.cooldownSec = Math.max(WEAPON_TIMER_EPS, slot.cooldownSec + cooldownPeriodSec);
    }
  }
}

export function stepProjectiles(
  state: SimState,
  dtSec: number,
  rng: SeededRng,
  hooks: WeaponCombatHooks,
): void {
  const player = state.player;
  const alive: ProjectileEntity[] = [];

  for (let i = 0; i < state.projectiles.length; i += 1) {
    const p = state.projectiles[i]!;
    snapshotPrevTransform(p);
    p.ageSec += dtSec;
    if (p.ageSec >= p.lifetimeSec) {
      continue;
    }

    // Decay per-target hit re-trigger timers
    for (const idKey of Object.keys(p.hitCooldowns)) {
      const numId = Number(idKey);
      const next = (p.hitCooldowns[numId] ?? 0) - dtSec;
      if (next <= 0) {
        delete p.hitCooldowns[numId];
      } else {
        p.hitCooldowns[numId] = next;
      }
    }

    if (p.kind === 'whip_slash') {
      const dir = p.faceRight ? 1 : -1;
      p.x = player.x + dir * (p.halfW - 4);
      // Slight subtle rise during slash snap
      p.y += dtSec * -4;
    } else if (p.kind === 'orbit_blade') {
      p.orbitAngle += p.orbitSpeed * dtSec;
      p.x = player.x + Math.cos(p.orbitAngle) * p.orbitRadius;
      p.y = player.y - 5 + Math.sin(p.orbitAngle) * p.orbitRadius;
      p.angle = p.orbitAngle + Math.PI / 2;
    } else if (p.kind === 'boomerang_cleaver') {
      p.vx += p.accelX * dtSec;
      p.vy += p.accelY * dtSec;
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.angle += dtSec * 15;
    } else if (p.kind === 'homing_bolt') {
      // Gentle homing curve toward nearest enemy ahead (tighter arc for Starfall Barrage)
      const target = findNearestEnemy(state, p.x, p.y, p.evolved ? 215 : 175, 0);
      if (target) {
        const spd = Math.hypot(p.vx, p.vy) || 180;
        const tx = target.x - p.x;
        const ty = target.y - 4 - p.y;
        const tlen = Math.hypot(tx, ty) || 1;
        const blend = Math.min(1, dtSec * (p.evolved ? 7.2 : 5.6));
        const nx = p.vx / spd + ((tx / tlen) - p.vx / spd) * blend;
        const ny = p.vy / spd + ((ty / tlen) - p.vy / spd) * blend;
        const nlen = Math.hypot(nx, ny) || 1;
        p.vx = (nx / nlen) * spd;
        p.vy = (ny / nlen) * spd;
        p.angle = Math.atan2(p.vy, p.vx);
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
    } else if (p.kind === 'storm_bolt') {
      if (p.aftershockTimerSec > 0) {
        p.aftershockTimerSec -= dtSec;
        if (p.aftershockTimerSec <= 0) {
          p.aftershockTimerSec = 0;
          const afterId = state.nextEntityId;
          state.nextEntityId += 1;
          alive.push({
            ...p,
            id: afterId,
            ageSec: 0,
            lifetimeSec: 0.28,
            radius: Math.round(p.radius * 1.18),
            aftershockTimerSec: 0,
            hitCooldowns: {},
          });
          state.particles.push(
            makeParticle(
              p.x,
              p.y - 4,
              0,
              0,
              20,
              PALETTE.accentArcane,
              0.26,
              'sprite_burst',
              'pickup.vfx_spark_gold',
              Math.round(p.radius * 1.18),
            ),
            makeParticle(
              p.x,
              p.y,
              0,
              0,
              1,
              PALETTE.accentAmberBright,
              0.28,
              'ring',
              null,
              Math.round(p.radius * 1.18),
            ),
          );
          hooks.emitCue(state, p.evolved ? 'strike_evo' : 'strike');
        }
      }
      if (p.ageSec > 0.26) {
        alive.push(p);
        continue;
      }
    } else if (p.kind === 'frost_pulse' || p.kind === 'ward_ring') {
      p.x = player.x;
      p.y = player.y - 4;
    } else if (p.kind === 'cinder_zone') {
      if (p.followsPlayer) {
        const dx = player.x - p.x;
        const dy = player.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 30) {
          const step = Math.min(dist - 28, 32 * dtSec);
          const nextX = p.x + (dx / dist) * step;
          const nextY = p.y + (dy / dist) * step;
          const ntx = Math.floor(nextX / WALKABLE_TILE_SIZE);
          const nty = Math.floor(nextY / WALKABLE_TILE_SIZE);
          if (isWalkableTileCell(state.props, ntx, nty)) {
            p.x = nextX;
            p.y = nextY;
          }
        }
      }
      if (state.tick % 8 === 0 && state.particles.length < 185) {
        const ang = rng.nextFloat() * Math.PI * 2;
        const dist = rng.nextFloat() * p.radius * 0.72;
        const fx = p.x + Math.cos(ang) * dist;
        const fy = p.y + Math.sin(ang) * dist * 0.72;
        if (isWalkableTileCell(state.props, Math.floor(fx / WALKABLE_TILE_SIZE), Math.floor(fy / WALKABLE_TILE_SIZE))) {
          state.particles.push(
            makeParticle(
              fx,
              fy,
              (rng.nextFloat() - 0.5) * 10,
              -16 - rng.nextFloat() * 14,
              rng.nextFloat() < 0.5 ? 1 : 2,
              p.evolved && rng.nextFloat() < 0.35
                ? PALETTE.accentFrost
                : rng.nextFloat() < 0.5
                  ? PALETTE.accentAmber
                  : PALETTE.accentEmber,
              0.34,
              'pixel',
              null,
              0,
            ),
          );
        }
      }
    }

    // Strike breakable courtyard props
    const propHitRadius = p.kind === 'whip_slash' ? Math.max(p.halfH, p.halfW * 0.72) : p.radius;
    if (p.damage > 0 && (p.kind !== 'cinder_zone' || state.tick % 18 === 0)) {
      hooks.damagePropAt(state, p.x, p.y, propHitRadius, p.damage, rng);
    }

    let consumed = false;
    const kbImpulse = JUICE_CURVES.knockback.baseImpulseLogicalPxPerSec;

    for (let j = 0; j < state.enemies.length; j += 1) {
      const e = state.enemies[j]!;
      if (e.hp <= 0 || p.hitCooldowns[e.id] !== undefined) {
        continue;
      }
      const ex = e.x;
      const ey = e.y - e.radius * 0.55;
      let hit = false;
      if (p.kind === 'whip_slash') {
        hit = Math.abs(ex - p.x) <= p.halfW + e.radius && Math.abs(ey - p.y) <= p.halfH + e.radius;
      } else {
        const dx = ex - p.x;
        const dy = ey - p.y;
        const rr = p.radius + e.radius;
        hit = dx * dx + dy * dy <= rr * rr;
      }
      if (!hit) {
        continue;
      }

      const kdx = ex - player.x;
      const kdy = ey - player.y;
      const klen = Math.hypot(kdx, kdy) || 1;
      const kbMag = kbImpulse * Math.min(2.2, p.knockback);
      const hitDamage =
        p.shatterRatio > 0
          ? e.category === 'boss'
            ? Math.max(p.damage, Math.round(e.maxHp * 0.03))
            : Math.max(p.damage, Math.ceil(e.hp * p.shatterRatio))
          : p.damage;
      hooks.damageEnemy(
        state,
        e,
        p.weaponId,
        hitDamage,
        p.critChance,
        p.critMultiplier,
        kdx / klen,
        kdy / klen,
        kbMag,
        p.freezeSec,
        p.cursed && (p.kind === 'orbit_blade' || rng.nextFloat() < 0.35),
        rng,
      );
      if (hitDamage > 0) {
        if (p.kind === 'orbit_blade') hooks.emitCue(state, 'blade_hit');
        else if (p.weaponId === 'boomerang_cleaver') hooks.emitCue(state, 'cleaver_hit');
      }
      if (p.lifestealLeft > 0) {
        hooks.healPlayer(state, p.lifestealLeft);
        p.lifestealLeft = 0;
      }
      p.hitCooldowns[e.id] = p.tickIntervalSec;

      if (p.pierceLeft > 0) {
        p.pierceLeft -= 1;
        if (p.pierceLeft === 0) {
          consumed = true;
          break;
        }
      }
    }

    if (!consumed) {
      alive.push(p);
    }
  }

  state.projectiles = alive;
}
