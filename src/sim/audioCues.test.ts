import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CORE_WEAPONS,
  DISPLAY_CONTRACT,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  type InputSnapshot,
  type SeededRng,
  type WeaponId,
} from '../contracts/index.ts';
import {
  applyPerkChoice,
  applyPlaytestCommand,
  createSeededRng,
  dismissChestReveal,
  grantPassiveToPlayer,
  grantWeaponToPlayer,
  openChestReveal,
  startRun,
  stepSim,
  type SimState,
} from './index.ts';
import type { EnemyEntity, PickupKind, SimAudioCue, WeaponAudioCue, XpGemEntity, XpGemVisualTier } from './types.ts';

const IDLE: InputSnapshot = {
  moveX: 0,
  moveY: 0,
  facingX: 1,
  facingY: 0,
  source: 'none',
  pausePressed: false,
  confirmPressed: false,
  heldKeys: [],
  thumbstick: INITIAL_TOUCH_THUMBSTICK,
  gamepadBaseline: INITIAL_GAMEPAD_BASELINE,
};

interface Run {
  readonly state: SimState;
  readonly rng: SeededRng;
}

/** A run with nothing around that could emit unrelated cues. */
function quietRun(): Run {
  const rng = createSeededRng(77);
  const state = startRun('lantern_knight', rng);
  state.enemies = [];
  state.props = [];
  state.player.weapons = [];
  state.godMode = true;
  state.audioCues = [];
  return { state, rng };
}

/** Steps the sim while topping up unkillable targets, collecting every cue heard. */
function listen({ state, rng }: Run, ticks: number): Set<SimAudioCue> {
  const heard = new Set<SimAudioCue>();
  for (let t = 0; t < ticks; t += 1) {
    if (state.mode !== 'playing') state.mode = 'playing';
    stepSim(state, IDLE, DISPLAY_CONTRACT.fixedTickDtSec, rng);
    for (const cue of state.audioCues) heard.add(cue);
  }
  return heard;
}

function dropGem(state: SimState, tier: XpGemVisualTier, value: number): void {
  const { x, y } = state.player;
  const gem: XpGemEntity = {
    id: state.nextEntityId++,
    x,
    y: y - 4,
    prevX: x,
    prevY: y - 4,
    value,
    tier,
    spriteKey: 'pickup.xp_cyan',
    spawnTick: 0,
    magnetState: 'idle',
    magnetTimerSec: 0,
    pullSpeed: 0,
    hopDirX: 0,
    hopDirY: 0,
    bobOffset: 0,
  };
  state.gems.push(gem);
}

const WEAPON_CUES: Readonly<Record<WeaponId, WeaponAudioCue>> = {
  arc_whip: 'whip',
  homing_bolt: 'bolt',
  orbit_blades: 'blade',
  boomerang_cleaver: 'cleaver',
  storm_strike: 'strike',
  frost_nova: 'frost',
  ward_aura: 'aura',
  cinder_trail: 'cinder',
};

/** Grunts one whip swing away, each dying to a single hit, and nothing else in the arena. */
function pack(run: Run, count: number, patch: Partial<EnemyEntity> = {}): void {
  const { state, rng } = run;
  applyPlaytestCommand(state, { type: 'spawn_boss' }, rng);
  const boss = state.enemies[0]!;
  state.enemies = Array.from({ length: count }, (_, i) => ({
    ...boss,
    id: state.nextEntityId++,
    category: 'standard' as const,
    bossRole: null,
    isElite: false,
    chestProfile: null,
    hp: 1,
    x: state.player.x + 24 + i * 3,
    y: state.player.y,
    ...patch,
  }));
  state.player.faceRight = true;
  state.wave.globalFreezeSec = 99;
  state.wave.spawnTimerSec = 999;
  state.wave.propSpawnTimerSec = 999;
  state.audioCues = [];
}

describe('kill payoffs', () => {
  const swing = (count: number, patch: Partial<EnemyEntity> = {}): Set<SimAudioCue> => {
    const run = quietRun();
    grantWeaponToPlayer(run.state, 'arc_whip', 1);
    pack(run, count, patch);
    const heard = listen(run, 20);
    assert.equal(run.state.kills, count, 'the swing should clear the pack');
    return heard;
  };

  it('normal kills pop; elite kills get their own cue', () => {
    const normal = swing(1);
    assert.ok(normal.has('kill') && !normal.has('kill_elite'), [...normal].join());
    const elite = swing(1, { isElite: true, category: 'elite' });
    assert.ok(elite.has('kill_elite') && !elite.has('kill'), [...elite].join());
  });

  it('boss kills add the elite punch under the boss fanfare', () => {
    const heard = swing(1, { isElite: true, category: 'boss' });
    assert.ok(heard.has('kill_elite') && heard.has('boss_kill'), [...heard].join());
  });

  it('a lethal crit still sparkles', () => {
    const both = Array.from({ length: 40 }, (_, seed) => {
      const run: Run = { state: startRun('lantern_knight', createSeededRng(seed)), rng: createSeededRng(seed) };
      Object.assign(run.state, { enemies: [], props: [], godMode: true });
      run.state.player.weapons = [];
      grantWeaponToPlayer(run.state, 'arc_whip', 1);
      run.state.player.luckMul = 8;
      pack(run, 1);
      const heard = listen(run, 60);
      return heard.has('kill') && heard.has('crit');
    });
    assert.ok(both.some(Boolean), 'no lethal crit chimed in 40 runs');
  });

  it('four kills inside half a second pay out; three do not', () => {
    assert.ok(!swing(3).has('multi_kill'));
    assert.ok(swing(4).has('multi_kill'));
  });

  it('kills spread over more than half a second do not pay out', () => {
    const run = quietRun();
    for (let i = 0; i < 5; i += 1) {
      run.state.player.weapons = [];
      grantWeaponToPlayer(run.state, 'arc_whip', 1);
      pack(run, 1);
      assert.ok(!listen(run, 14).has('multi_kill'));
    }
    assert.equal(run.state.kills, 5);
  });

  it('each payout needs four fresh kills', () => {
    const run = quietRun();
    grantWeaponToPlayer(run.state, 'arc_whip', 1);
    pack(run, 7);
    let payouts = 0;
    for (let t = 0; t < 20; t += 1) if (listen(run, 1).has('multi_kill')) payouts += 1;
    assert.equal(run.state.kills, 7);
    assert.equal(payouts, 1);
  });

  it('streak bookkeeping stays out of the state hash', () => {
    const a = quietRun();
    const b = quietRun();
    b.state.recentKillTicks = [1, 2, 3];
    stepSim(a.state, IDLE, DISPLAY_CONTRACT.fixedTickDtSec, a.rng);
    stepSim(b.state, IDLE, DISPLAY_CONTRACT.fixedTickDtSec, b.rng);
    assert.equal(a.state.lastStateHash, b.state.lastStateHash);
  });
});

describe('sim audio cues', () => {
  for (const [weaponId, cue] of Object.entries(WEAPON_CUES) as [WeaponId, WeaponAudioCue][]) {
    it(`${weaponId}: base and evolved forms announce themselves differently`, () => {
      const base = quietRun();
      grantWeaponToPlayer(base.state, weaponId, 1);
      base.state.wave.globalFreezeSec = 99;
      const baseHeard = listen(base, 200);
      assert.ok(baseHeard.has(cue), [...baseHeard].join());
      assert.ok(!baseHeard.has(`${cue}_evo`));

      const evolved = quietRun();
      grantWeaponToPlayer(evolved.state, weaponId, 8).evolvedId = CORE_WEAPONS[weaponId].evolutionId;
      evolved.state.wave.globalFreezeSec = 99;
      const evoHeard = listen(evolved, 200);
      assert.ok(evoHeard.has(`${cue}_evo`), [...evoHeard].join());
      assert.ok(!evoHeard.has(cue));
    });
  }

  it('blades and cleavers bite audibly on contact', () => {
    for (const [weaponId, cue] of [['orbit_blades', 'blade_hit'], ['boomerang_cleaver', 'cleaver_hit']] as const) {
      const run = quietRun();
      applyPlaytestCommand(run.state, { type: 'spawn_boss' }, run.rng);
      const boss = run.state.enemies[0]!;
      boss.x = run.state.player.x + 30;
      boss.y = run.state.player.y;
      run.state.wave.globalFreezeSec = 99;
      grantWeaponToPlayer(run.state, weaponId, 8);
      const heard = listen(run, 240);
      assert.ok(heard.has(cue), `${weaponId}: ${[...heard].join()}`);
    }
  });

  it('XP chimes follow the richest gem collected that tick', () => {
    const tiers = [['shard', 1, 'xp'], ['diamond', 3, 'xp_amber'], ['prism', 12, 'xp_violet'], ['vault_cluster', 60, 'xp_prismatic']] as const;
    for (const [tier, value, cue] of tiers) {
      const run = quietRun();
      run.state.player.xpToNext = 9999;
      dropGem(run.state, 'shard', 1);
      dropGem(run.state, tier, value);
      dropGem(run.state, 'shard', 1);
      const heard = [...listen(run, 1)].filter((c) => c.startsWith('xp'));
      assert.deepEqual(heard, [cue]);
    }
  });

  it('each pickup has its own sting', () => {
    const expected: Readonly<Record<PickupKind, SimAudioCue>> = {
      gold_pouch: 'pickup_gold',
      roast: 'pickup_meat',
      magnet: 'pickup_magnet',
      stopwatch: 'pickup_stopwatch',
      rosary: 'pickup_rosary',
    };
    for (const [kind, cue] of Object.entries(expected) as [PickupKind, SimAudioCue][]) {
      const run = quietRun();
      const { x, y } = run.state.player;
      run.state.pickups.push({ id: 9999, kind, spriteKey: '', value: 5, x, y, prevX: x, prevY: y, bobOffset: 0 });
      assert.ok(listen(run, 1).has(cue), kind);
    }
  });

  it('chest fanfares scale with the jackpot and evolutions always get the grand one', () => {
    for (const count of [1, 3, 5] as const) {
      const run = quietRun();
      openChestReveal(run.state, 'standard_late', count, run.rng);
      assert.deepEqual(run.state.audioCues, [`chest_${count}`]);
    }
    const run = quietRun();
    grantWeaponToPlayer(run.state, 'arc_whip', 8);
    grantPassiveToPlayer(run.state, CORE_WEAPONS.arc_whip.pairedPassiveId, 1);
    const reveal = openChestReveal(run.state, 'standard_late', 1, run.rng);
    assert.ok(reveal.hasEvolution);
    assert.deepEqual(run.state.audioCues, ['chest_evo']);
  });

  it('stacked level-ups ring again for every card screen', () => {
    const run = quietRun();
    applyPlaytestCommand(run.state, { type: 'force_level_up' }, run.rng);
    run.state.pendingLevelUps = 2;
    run.state.audioCues = [];
    assert.ok(applyPerkChoice(run.state, 0, run.rng));
    assert.equal(run.state.mode, 'level_up');
    assert.deepEqual(run.state.audioCues, ['levelup']);

    const chest = quietRun();
    openChestReveal(chest.state, 'standard_late', 1, chest.rng);
    chest.state.pendingLevelUps = 1;
    chest.state.audioCues = [];
    assert.ok(dismissChestReveal(chest.state, chest.rng));
    assert.deepEqual(chest.state.audioCues, ['levelup']);
  });

  it('bosses get an awakening and a death cue', () => {
    const run = quietRun();
    applyPlaytestCommand(run.state, { type: 'spawn_boss' }, run.rng);
    assert.ok(run.state.audioCues.includes('boss'));
    const boss = run.state.enemies.find((e) => e.category === 'boss')!;
    boss.hp = 1;
    boss.x = run.state.player.x + 40;
    boss.y = run.state.player.y;
    run.state.wave.globalFreezeSec = 99;
    grantWeaponToPlayer(run.state, 'arc_whip', 8);
    const heard = listen(run, 180);
    assert.ok(heard.has('boss_kill'), [...heard].join());
  });

  it('the screen wipe plays the rosary sting, plus the boss death when one was on screen', () => {
    const run = quietRun();
    applyPlaytestCommand(run.state, { type: 'spawn_boss' }, run.rng);
    run.state.audioCues = [];
    applyPlaytestCommand(run.state, { type: 'kill_all' }, run.rng);
    assert.ok(run.state.audioCues.includes('pickup_rosary'));
    assert.ok(run.state.audioCues.includes('boss_kill'));
  });

  it('base Frost Nova 0-damage freeze pulse never fires the combat hit crunch cue', () => {
    const run = quietRun();
    grantWeaponToPlayer(run.state, 'frost_nova', 1);
    pack(run, 4, { hp: 50, maxHp: 50 });
    run.state.wave.globalFreezeSec = 0;
    for (const enemy of run.state.enemies) enemy.speed = 0;
    const heard = listen(run, 30);
    assert.ok(heard.has('frost'), `expected frost cast cue, got ${[...heard].join()}`);
    assert.equal(heard.has('hit'), false, `0-damage freeze pulse must not emit hit cue: ${[...heard].join()}`);
    assert.equal(heard.has('crit'), false, `0-damage freeze pulse must not emit crit cue: ${[...heard].join()}`);
    assert.ok(run.state.enemies.every((e) => e.freezeSec > 0), 'enemies should still be frozen');

    const evoRun = quietRun();
    grantWeaponToPlayer(evoRun.state, 'frost_nova', 8).evolvedId = CORE_WEAPONS.frost_nova.evolutionId;
    pack(evoRun, 2, { hp: 500, maxHp: 500 });
    evoRun.state.wave.globalFreezeSec = 0;
    for (const enemy of evoRun.state.enemies) enemy.speed = 0;
    const evoHeard = listen(evoRun, 60);
    assert.ok(evoHeard.has('frost_evo'), `expected frost_evo cue, got ${[...evoHeard].join()}`);
    assert.ok(evoHeard.has('hit') || evoHeard.has('kill'), `damaging Absolute Zero shatter should emit impact audio`);
  });

  it('braziers burst differently from crates', () => {
    for (const emitsFire of [true, false]) {
      const run = quietRun();
      const { x, y } = run.state.player;
      run.state.props = [{ id: 1, spriteKey: '', x: x + 30, y, radius: 8, breakable: true, emitsFire, hp: 1, maxHp: 1, hitFlashSec: 0, sizePx: 16 }];
      grantWeaponToPlayer(run.state, 'arc_whip', 8);
      run.state.player.faceRight = true;
      const heard = listen(run, 90);
      assert.equal(heard.has('prop_break_fire'), emitsFire, [...heard].join());
      assert.equal(heard.has('prop_break'), !emitsFire);
    }
  });
});
