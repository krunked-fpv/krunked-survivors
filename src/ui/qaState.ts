import type { SimState } from '../sim/index.ts';

export interface QaButtonSnapshot {
  readonly selector: string;
  readonly label: string;
}

export interface QaPlayerSnapshot {
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly level: number;
  readonly revivalsLeft: number;
}

export interface QaEnemySnapshot {
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly isBoss: boolean;
  readonly isElite: boolean;
}

export interface QaHazardSnapshot {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly remainingSec: number;
}

export interface QaPickupSnapshot {
  readonly x: number;
  readonly y: number;
  readonly kind: string;
}

export interface QaShrineSnapshot {
  readonly x: number;
  readonly y: number;
  readonly charged: boolean;
  readonly progress: number;
}

export interface QaFullStateSnapshot {
  readonly screen: string;
  readonly godMode: boolean;
  readonly timeSec: number;
  readonly level: number;
  readonly kills: number;
  readonly gold: number;
  readonly goldFeverActive: boolean;
  readonly player: QaPlayerSnapshot;
  readonly enemies: readonly QaEnemySnapshot[];
  readonly hazards: readonly QaHazardSnapshot[];
  readonly pickups: readonly QaPickupSnapshot[];
  readonly shrines: readonly QaShrineSnapshot[];
  readonly interactiveButtons: readonly QaButtonSnapshot[];
}

const MAX_QA_ENEMIES = 40;
const MAX_QA_PICKUPS = 30;
const MAX_PRIORITY_PICKUPS = 15;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Pure, deeply-frozen read-only entity state snapshot exposed via
 * `window.__KRUNKED_QA__.getState()` for automated 3-layer playtest bots.
 */
export function buildQaFullState(
  state: Readonly<SimState>,
  screen: string,
  interactiveButtons: readonly QaButtonSnapshot[] = [],
): Readonly<QaFullStateSnapshot> {
  const px = state.player.x;
  const py = state.player.y;

  const enemyEntries = state.enemies
    .filter((e) => e.hp > 0)
    .map((e) => {
      const dx = e.x - px;
      const dy = e.y - py;
      return {
        distSq: dx * dx + dy * dy,
        snap: Object.freeze<QaEnemySnapshot>({
          x: round2(e.x),
          y: round2(e.y),
          hp: round2(e.hp),
          maxHp: round2(e.maxHp),
          isBoss: e.category === 'boss',
          isElite: e.isElite,
        }),
      };
    });
  enemyEntries.sort((a, b) => a.distSq - b.distSq);
  const enemies = Object.freeze(enemyEntries.slice(0, MAX_QA_ENEMIES).map((entry) => entry.snap));

  const hazards = Object.freeze(
    state.groundHazards
      .filter((h) => !h.detonated && h.remainingWindupSec > 0)
      .slice()
      .sort((a, b) => a.remainingWindupSec - b.remainingWindupSec)
      .map((h) =>
        Object.freeze<QaHazardSnapshot>({
          x: round2(h.x),
          y: round2(h.y),
          radius: round2(h.radius),
          remainingSec: round2(h.remainingWindupSec),
        }),
      ),
  );

  // Prioritize chests & floor specials (magnet, stopwatch, gold pouch, roast, rosary)
  // so nearby XP gems never hide high-value tactical pickups, then fill up to 30 with nearest gems.
  const specialPickups: { distSq: number; snap: QaPickupSnapshot }[] = [];
  for (let i = 0; i < state.chests.length; i += 1) {
    const chest = state.chests[i]!;
    const dx = chest.x - px;
    const dy = chest.y - py;
    specialPickups.push({
      distSq: dx * dx + dy * dy,
      snap: Object.freeze<QaPickupSnapshot>({
        x: round2(chest.x),
        y: round2(chest.y),
        kind: 'chest',
      }),
    });
  }
  for (let i = 0; i < state.pickups.length; i += 1) {
    const item = state.pickups[i]!;
    const dx = item.x - px;
    const dy = item.y - py;
    specialPickups.push({
      distSq: dx * dx + dy * dy,
      snap: Object.freeze<QaPickupSnapshot>({
        x: round2(item.x),
        y: round2(item.y),
        kind: item.kind,
      }),
    });
  }
  specialPickups.sort((a, b) => a.distSq - b.distSq);
  const chosenSpecial = specialPickups.slice(0, MAX_PRIORITY_PICKUPS);

  const gemPickups: { distSq: number; snap: QaPickupSnapshot }[] = [];
  for (let i = 0; i < state.gems.length; i += 1) {
    const g = state.gems[i]!;
    const dx = g.x - px;
    const dy = g.y - py;
    gemPickups.push({
      distSq: dx * dx + dy * dy,
      snap: Object.freeze<QaPickupSnapshot>({
        x: round2(g.x),
        y: round2(g.y),
        kind: `xp_${g.tier}`,
      }),
    });
  }
  gemPickups.sort((a, b) => a.distSq - b.distSq);
  const chosenGems = gemPickups.slice(0, Math.max(0, MAX_QA_PICKUPS - chosenSpecial.length));
  const combinedPickups = [...chosenSpecial, ...chosenGems];
  combinedPickups.sort((a, b) => a.distSq - b.distSq);
  const pickups = Object.freeze(combinedPickups.map((entry) => entry.snap));

  const shrines = Object.freeze(
    state.shrines.map((s) =>
      Object.freeze<QaShrineSnapshot>({
        x: round2(s.x),
        y: round2(s.y),
        charged: s.spent,
        progress: Math.round(s.chargeProgress * 1000) / 1000,
      }),
    ),
  );

  const frozenButtons = Object.freeze(
    interactiveButtons.map((btn) =>
      Object.freeze<QaButtonSnapshot>({
        selector: btn.selector,
        label: btn.label,
      }),
    ),
  );

  return Object.freeze<QaFullStateSnapshot>({
    screen,
    godMode: Boolean(state.godMode),
    timeSec: round2(state.elapsedSec),
    level: state.player.level,
    kills: state.kills,
    gold: state.gold,
    goldFeverActive: state.goldFeverSec > 0,
    player: Object.freeze<QaPlayerSnapshot>({
      x: round2(px),
      y: round2(py),
      hp: round2(state.player.hp),
      maxHp: round2(state.player.maxHp),
      level: state.player.level,
      revivalsLeft: state.player.revivalsLeft,
    }),
    enemies,
    hazards,
    pickups,
    shrines,
    interactiveButtons: frozenButtons,
  });
}
