import {
  CORE_WEAPONS,
  EVOLVED_WEAPONS,
  JUICE_CURVES,
  PALETTE,
  getEvolutionLevelStats,
  getWeaponLevelStats,
  type SeededRng,
  type WeaponLevelCurvePoint,
} from '../contracts/index.ts';
import type {
  EnemyEntity,
  ProjectileEntity,
  SimAudioCue,
  SimState,
  WeaponSlotState,
} from './types.ts';

export interface WeaponCombatHooks {
  readonly damageEnemy: (
    state: SimState,
    enemy: EnemyEntity,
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
  const { stats, critChance, critMultiplier, lifesteal } = resolveSlotCurve(slot);
  const dmg = Math.max(0, Math.round(stats.damage * player.mightMul));
  const area = stats.areaMul * player.areaMul;
  const speedMul = stats.speedMul;
  const durMul = player.durationMul;
  const evo = slot.evolvedId !== null;
  const freezeSec = (stats.freezeDurationMs / 1000) * durMul;

  switch (slot.weaponId) {
    case 'arc_whip': {
      const flip = repeatIndex % 2 === 1;
      const right = flip ? !player.faceRight : player.faceRight;
      const dir = right ? 1 : -1;
      const halfW = Math.round(34 * area);
      const halfH = Math.round(11 * area);
      const offsetY = repeatIndex >= 2 ? -10 * (repeatIndex - 1) : -2 - (repeatIndex % 2) * 5;
      const sx = player.x + dir * (halfW + 4);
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
        stats.knockback,
        freezeSec,
        -1,
        0.19,
      );
      proj.faceRight = right;
      proj.halfW = halfW;
      proj.halfH = halfH;
      proj.radius = halfW;
      proj.tickIntervalSec = 1;
      state.projectiles.push(proj);
      hooks.emitCue(state, 'whip');
      if (lifesteal > 0 && repeatIndex === 0) {
        hooks.healPlayer(state, lifesteal);
      }
      break;
    }
    case 'homing_bolt': {
      const target = findNearestEnemy(state, player.x, player.y, 230, repeatIndex);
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
      const speed = 158 * speedMul;
      const proj = makeBaseProjectile(
        state,
        slot,
        'homing_bolt',
        player.x + (dx / len) * 6,
        player.y - 6 + (dy / len) * 6,
        dmg,
        critChance + 0.08,
        1.75,
        stats.knockback,
        freezeSec,
        stats.pierce,
        1.8,
      );
      proj.vx = (dx / len) * speed;
      proj.vy = (dy / len) * speed;
      proj.angle = Math.atan2(dy, dx);
      proj.radius = Math.max(4, Math.round(5 * area));
      proj.tickIntervalSec = 0.28;
      state.projectiles.push(proj);
      hooks.emitCue(state, 'bolt');
      break;
    }
    case 'boomerang_cleaver': {
      const target = findNearestEnemy(state, player.x, player.y, 210, repeatIndex);
      let ang = Math.atan2(player.facingY, player.facingX || (player.faceRight ? 1 : -1));
      if (target) {
        ang = Math.atan2(target.y - player.y, target.x - player.x);
      } else {
        ang += repeatIndex * 0.48;
      }
      const launchSpeed = 148 * speedMul;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const proj = makeBaseProjectile(
        state,
        slot,
        'boomerang_cleaver',
        player.x,
        player.y - 6,
        dmg,
        critChance + 0.12,
        critMultiplier > 1 ? critMultiplier : 1.8,
        stats.knockback,
        freezeSec,
        -1,
        2.35,
      );
      proj.vx = dx * launchSpeed;
      proj.vy = dy * launchSpeed;
      proj.accelX = -dx * launchSpeed * 1.45;
      proj.accelY = -dy * launchSpeed * 1.45;
      proj.radius = Math.max(7, Math.round(8 * area));
      proj.tickIntervalSec = 0.34;
      state.projectiles.push(proj);
      hooks.emitCue(state, 'cleaver');
      break;
    }
    case 'storm_strike': {
      let tx = player.x + (rng.nextFloat() * 2 - 1) * 165;
      let ty = player.y + (rng.nextFloat() * 2 - 1) * 95;
      if (state.enemies.length > 0) {
        const picked = state.enemies[rng.nextInt(0, state.enemies.length)]!;
        tx = picked.x;
        ty = picked.y;
      }
      const radius = Math.round(16 * Math.min(2.6, Math.sqrt(area)));
      const proj = makeBaseProjectile(
        state,
        slot,
        'storm_bolt',
        tx,
        ty,
        dmg,
        0.15,
        1.9,
        stats.knockback,
        freezeSec,
        -1,
        0.24,
      );
      proj.radius = radius;
      proj.tickIntervalSec = 1;
      state.projectiles.push(proj);
      state.particles.push({
        x: tx,
        y: ty - 4,
        vx: 0,
        vy: 0,
        size: 20,
        color: PALETTE.accentFrost,
        ageSec: 0,
        lifetimeSec: 0.22,
        kind: 'sprite_burst',
        spriteKey: 'pickup.vfx_shock_cyan',
        maxRadius: radius,
      });
      hooks.emitCue(state, 'strike');
      break;
    }
    case 'frost_nova': {
      const radius = Math.round(78 * area);
      const proj = makeBaseProjectile(
        state,
        slot,
        'frost_pulse',
        player.x,
        player.y - 4,
        evo ? 12 : 4,
        0,
        1,
        0.2,
        Math.max(1.8, freezeSec),
        -1,
        0.34,
      );
      proj.radius = radius;
      proj.tickIntervalSec = 1;
      state.projectiles.push(proj);
      state.particles.push({
        x: player.x,
        y: player.y - 4,
        vx: 0,
        vy: 0,
        size: 1,
        color: PALETTE.accentFrost,
        ageSec: 0,
        lifetimeSec: 0.34,
        kind: 'ring',
        spriteKey: null,
        maxRadius: radius,
      });
      hooks.emitCue(state, 'frost');
      break;
    }
    case 'ward_aura': {
      const radius = Math.round(34 * Math.min(2.3, area));
      const proj = makeBaseProjectile(
        state,
        slot,
        'ward_ring',
        player.x,
        player.y - 4,
        dmg,
        0,
        1,
        0.35,
        0,
        -1,
        0.26,
      );
      proj.radius = radius;
      proj.tickIntervalSec = 1;
      state.projectiles.push(proj);
      state.particles.push({
        x: player.x,
        y: player.y - 4,
        vx: 0,
        vy: 0,
        size: 1,
        color: evo ? PALETTE.accentAmberBright : PALETTE.accentAmber,
        ageSec: 0,
        lifetimeSec: 0.26,
        kind: 'ring',
        spriteKey: null,
        maxRadius: radius,
      });
      hooks.emitCue(state, 'aura');
      break;
    }
    case 'cinder_trail': {
      const ang = rng.nextFloat() * Math.PI * 2;
      const dist = 36 + rng.nextFloat() * 58;
      const tx = player.x + Math.cos(ang) * dist;
      const ty = player.y + Math.sin(ang) * dist * 0.72;
      const durSec = Math.max(1.6, (stats.durationMs / 1000) * durMul);
      const proj = makeBaseProjectile(
        state,
        slot,
        'cinder_zone',
        tx,
        ty,
        dmg,
        0.08,
        1.6,
        0,
        0,
        -1,
        durSec,
      );
      proj.radius = Math.round(18 * area);
      proj.tickIntervalSec = 0.42;
      state.projectiles.push(proj);
      state.particles.push({
        x: tx,
        y: ty,
        vx: 0,
        vy: -4,
        size: 20,
        color: PALETTE.accentAmber,
        ageSec: 0,
        lifetimeSec: 0.24,
        kind: 'sprite_burst',
        spriteKey: 'pickup.vfx_burst_fire',
        maxRadius: proj.radius,
      });
      hooks.emitCue(state, 'cinder');
      break;
    }
    case 'orbit_blades':
      // Spawned as a full simultaneous ring in stepWeapons
      break;
  }
}

function spawnOrbitRing(state: SimState, slot: WeaponSlotState, hooks: WeaponCombatHooks): void {
  const player = state.player;
  const { stats, critChance, critMultiplier } = resolveSlotCurve(slot);
  const count = Math.max(1, stats.amount + player.bonusAmount);
  const radius = Math.round(34 * stats.areaMul * player.areaMul);
  const durSec = Math.max(2.2, (stats.durationMs / 1000) * player.durationMul);
  const angularSpeed = 3.55 * stats.speedMul;
  const dmg = Math.max(1, Math.round(stats.damage * player.mightMul));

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
      critChance + 0.08,
      critMultiplier > 1 ? critMultiplier : 1.75,
      stats.knockback,
      0,
      -1,
      durSec,
    );
    proj.orbitRadius = radius;
    proj.orbitAngle = startAngle;
    proj.orbitSpeed = angularSpeed;
    proj.radius = Math.max(7, Math.round(8 * stats.areaMul));
    proj.tickIntervalSec = 0.42;
    state.projectiles.push(proj);
  }
  slot.orbitActiveSec = durSec;
  hooks.emitCue(state, 'blade');
}

export function stepWeapons(
  state: SimState,
  dtSec: number,
  rng: SeededRng,
  hooks: WeaponCombatHooks,
): void {
  const player = state.player;
  const cdMul = Math.max(0.35, player.cooldownMul);

  for (let i = 0; i < player.weapons.length; i += 1) {
    const slot = player.weapons[i]!;
    const { stats, continuousOrbit } = resolveSlotCurve(slot);
    slot.orbitPhase += dtSec * 3.1 * stats.speedMul;

    if (slot.weaponId === 'orbit_blades') {
      if (slot.orbitActiveSec > 0) {
        slot.orbitActiveSec -= dtSec;
        if (slot.orbitActiveSec <= 0 && continuousOrbit) {
          spawnOrbitRing(state, slot, hooks);
        }
      } else {
        slot.cooldownSec -= dtSec;
        if (slot.cooldownSec <= 0) {
          spawnOrbitRing(state, slot, hooks);
          slot.cooldownSec = continuousOrbit ? 0.05 : (stats.cooldownMs / 1000) * cdMul * 0.52;
        }
      }
      continue;
    }

    if (slot.pendingRepeats > 0) {
      slot.repeatTimerSec -= dtSec;
      if (slot.repeatTimerSec <= 0) {
        const total = Math.max(1, stats.amount + player.bonusAmount);
        const idx = total - slot.pendingRepeats;
        fireSingleRepeat(state, slot, idx, rng, hooks);
        slot.pendingRepeats -= 1;
        slot.repeatTimerSec = Math.max(0.06, stats.repeatIntervalMs / 1000);
      }
      continue;
    }

    slot.cooldownSec -= dtSec;
    if (slot.cooldownSec <= 0) {
      const total = Math.max(1, stats.amount + player.bonusAmount);
      fireSingleRepeat(state, slot, 0, rng, hooks);
      slot.pendingRepeats = total - 1;
      slot.repeatTimerSec = Math.max(0.06, stats.repeatIntervalMs / 1000);
      slot.cooldownSec = Math.max(0.22, (stats.cooldownMs / 1000) * cdMul);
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
    p.prevX = p.x;
    p.prevY = p.y;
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
      p.x = player.x + dir * (p.halfW + 4);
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
      // Gentle homing curve toward nearest enemy ahead
      const target = findNearestEnemy(state, p.x, p.y, 120, 0);
      if (target) {
        const spd = Math.hypot(p.vx, p.vy) || 150;
        const tx = target.x - p.x;
        const ty = target.y - 4 - p.y;
        const tlen = Math.hypot(tx, ty) || 1;
        const blend = Math.min(1, dtSec * 4.2);
        const nx = p.vx / spd + ((tx / tlen) - p.vx / spd) * blend;
        const ny = p.vy / spd + ((ty / tlen) - p.vy / spd) * blend;
        const nlen = Math.hypot(nx, ny) || 1;
        p.vx = (nx / nlen) * spd;
        p.vy = (ny / nlen) * spd;
        p.angle = Math.atan2(p.vy, p.vx);
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
    } else if (p.kind === 'frost_pulse' || p.kind === 'ward_ring') {
      p.x = player.x;
      p.y = player.y - 4;
    } else if (p.kind === 'cinder_zone' && state.tick % 9 === 0 && state.particles.length < 180) {
      const ang = rng.nextFloat() * Math.PI * 2;
      const dist = rng.nextFloat() * p.radius * 0.78;
      state.particles.push({
        x: p.x + Math.cos(ang) * dist,
        y: p.y + Math.sin(ang) * dist * 0.7,
        vx: (rng.nextFloat() - 0.5) * 10,
        vy: -16 - rng.nextFloat() * 14,
        size: rng.nextFloat() < 0.5 ? 1 : 2,
        color: rng.nextFloat() < 0.5 ? PALETTE.accentAmber : PALETTE.accentEmber,
        ageSec: 0,
        lifetimeSec: 0.34,
        kind: 'pixel',
        spriteKey: null,
        maxRadius: 0,
      });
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
      hooks.damageEnemy(
        state,
        e,
        p.damage,
        p.critChance,
        p.critMultiplier,
        kdx / klen,
        kdy / klen,
        kbMag,
        p.freezeSec,
        p.cursed && (p.kind === 'orbit_blade' || rng.nextFloat() < 0.35),
        rng,
      );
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
