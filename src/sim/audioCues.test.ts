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
import type { PickupKind, SimAudioCue, WeaponAudioCue, XpGemEntity, XpGemVisualTier } from './types.ts';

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
