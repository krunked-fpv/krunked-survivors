import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ARMORY_SWIFTNESS_ICON_KEY,
  GILDED_DIE_ICON_GRID,
  GILDED_DIE_ICON_PALETTE,
  getPassiveIconKey,
} from '../assets/atlas.ts';
import {
  CORE_WEAPONS,
  PASSIVE_RELICS,
  createRestoredInputState,
  hasSprite,
  isDisallowedGrassGreenHex,
  type AtlasManifest,
  type PassiveId,
  type WeaponId,
} from '../contracts/index.ts';
import {
  ARMORY_UPGRADES,
  HERO_ROSTER,
  applyShrineBlessing,
  createSeededRng,
  rollPerkOffers,
  startRun,
  stepSim,
  triggerRosaryWipe,
  type PerkOffer,
} from '../sim/index.ts';
import {
  describePerk,
  formatClock,
  formatCount,
  heroBadges,
  summarizeRun,
  summarizeShrineBlessings,
  toStatChips,
} from './menuModel.ts';

const WEAPON_IDS = Object.keys(CORE_WEAPONS) as WeaponId[];
const PASSIVE_IDS = Object.keys(PASSIVE_RELICS) as PassiveId[];

/** Every offer the real sim can roll across many builds. */
function rollEveryOffer(): PerkOffer[] {
  const seen = new Map<string, PerkOffer>();
  for (let seed = 1; seed <= 600; seed += 1) {
    const rng = createSeededRng(seed);
    const state = startRun(HERO_ROSTER[seed % HERO_ROSTER.length]!.id, rng);
    const maxed = seed % 5 === 0;
    const take = maxed ? 6 : seed % 6;
    state.player.weapons = WEAPON_IDS.map((_, i) => WEAPON_IDS[(i + seed) % WEAPON_IDS.length]!)
      .slice(0, Math.max(1, take))
      .map((weaponId, i) => ({
        ...state.player.weapons[0]!,
        weaponId,
        level: maxed ? 8 : 1 + ((seed + i) % 8),
        evolvedId: seed % 7 === 0 ? CORE_WEAPONS[weaponId].evolutionId : null,
      }));
    state.player.passives = PASSIVE_IDS.map((_, i) => PASSIVE_IDS[(i + seed) % PASSIVE_IDS.length]!)
      .slice(0, take)
      .map((passiveId, i) => {
        const max = PASSIVE_RELICS[passiveId].maxLevel;
        return { passiveId, level: maxed ? max : 1 + ((seed + i) % max) };
      });
    for (const offer of rollPerkOffers(state, rng)) {
      seen.set(`${offer.id}:${offer.currentLevel}:${offer.synergyTag}:${offer.deltaLines.join('|')}`, offer);
    }
  }
  return [...seen.values()];
}

describe('perk cards', () => {
  it('puts a readable stat chip on every offer the sim can roll', () => {
    const offers = rollEveryOffer();
    assert.deepEqual([...new Set(offers.map((o) => o.kind))].sort(), ['evolution', 'gold_heal', 'passive', 'weapon']);
    for (const offer of offers) {
      const model = describePerk(offer);
      const where = `${offer.id} ${offer.deltaLines.join(' | ')}`;
      assert.ok(model.chips.length > 0, `no chips: ${where}`);
      for (const chip of model.chips) {
        assert.match(chip, /\d/, where);
        assert.ok(chip.length <= 18, `chip "${chip}" is too long: ${where}`);
      }
      if (model.pips) {
        assert.ok(model.pips.filled >= 0 && model.pips.filled < model.pips.max, `pips ${JSON.stringify(model.pips)}: ${where}`);
      } else {
        assert.equal(offer.kind, 'gold_heal');
      }
    }
  });

  it('names the paired weapon exactly when the sim flags an evolution as ready', () => {
    const ready = rollEveryOffer().filter((o) => o.synergyTag?.startsWith('EVO READY') && o.kind !== 'evolution');
    assert.ok(ready.length > 0);
    for (const offer of ready) {
      const { synergy } = describePerk(offer);
      const weapon = WEAPON_IDS.map((id) => CORE_WEAPONS[id]).find((w) => w.id === offer.targetId || w.pairedPassiveId === offer.targetId)!;
      assert.equal(synergy?.ready, true);
      assert.equal(synergy.label, 'EVOLUTION READY');
      assert.ok(synergy.detail.startsWith(weapon.name.toUpperCase()), synergy.detail);
    }
  });

  it('leads each gain with its number', () => {
    assert.deepEqual(toStatChips('DMG +5 (15)'), ['+5 DMG']);
    assert.deepEqual(toStatChips('AREA +10%'), ['+10% AREA']);
    assert.deepEqual(toStatChips('CD -150MS'), ['-0.15S COOLDOWN']);
    assert.deepEqual(toStatChips('CD 4.50S'), ['4.5S COOLDOWN']);
    assert.deepEqual(toStatChips('DMG 15  AMT 2'), ['15 DMG', '2 PROJ']);
    assert.deepEqual(toStatChips('HEAL +30 HP'), ['+30 HP']);
    assert.deepEqual(toStatChips('LEVELS +2'), ['+2 LEVELS']);
    assert.deepEqual(toStatChips('PROJ +2'), ['+2 PROJ']);
    assert.deepEqual(toStatChips('MIGHT +30%'), ['+30% MIGHT']);
    assert.deepEqual(toStatChips('RESTORE VIGOR'), []);
  });

  it('tags GILDED lucky high-roll offers with LUCKY ROLL! and keeps bonus chips readable', () => {
    const offers = rollEveryOffer();
    const gilded = offers.filter((o) => o.gilded);
    assert.ok(gilded.length > 0, 'expected gilded perk offers in roll pool');
    const bonusKinds = new Set(gilded.map((o) => o.gildedBonus?.kind));
    assert.deepEqual([...bonusKinds].sort(), ['bonus_amount', 'double_level', 'power_surge']);
    for (const offer of gilded) {
      const model = describePerk(offer);
      assert.equal(model.gilded, true);
      assert.equal(model.gildedTag, 'LUCKY ROLL!');
    }
    for (const offer of offers.filter((o) => !o.gilded)) {
      const model = describePerk(offer);
      assert.equal(model.gilded, false);
      assert.equal(model.gildedTag, null);
    }
  });
});

describe('hero badges', () => {
  it('splits every roster stat tag into two value and label pairs', () => {
    for (const hero of HERO_ROSTER) {
      const badges = heroBadges(hero);
      assert.equal(badges.length, 2, hero.id);
      for (const badge of badges) assert.ok(/\d/.test(badge.value) && badge.label.length > 0, hero.statTag);
    }
  });
});

describe('run ledger', () => {
  function ledgerState() {
    const state = startRun('lantern_knight', createSeededRng(7));
    const slot = state.player.weapons[0]!;
    state.player.weapons = [
      { ...slot, weaponId: 'arc_whip', level: 2, evolvedId: CORE_WEAPONS.arc_whip.evolutionId },
      { ...slot, weaponId: 'frost_nova', level: 4, evolvedId: null },
      { ...slot, weaponId: 'homing_bolt', level: 3, evolvedId: null },
    ];
    return state;
  }

  it('ranks weapons by damage with meters relative to the best', () => {
    const state = ledgerState();
    state.weaponStats = { arc_whip: { damage: 250, kills: 4 }, homing_bolt: { damage: 750, kills: 9 } };
    const rows = summarizeRun(state);
    assert.deepEqual(rows.map((r) => [r.id, r.kills]), [['homing_bolt', 9], ['arc_whip', 4], ['frost_nova', 0]]);
    assert.deepEqual(rows.map((r) => r.meter), [1, 250 / 750, 0]);
    assert.deepEqual(rows.map((r) => r.share), [0.75, 0.25, 0]);
  });

  it('shows an evolved weapon under its evolved name and icon', () => {
    const row = summarizeRun(ledgerState()).find((r) => r.id === 'arc_whip')!;
    assert.equal(row.name, 'Crimson Lash');
    assert.equal(row.iconKey, 'icon.evo.crimson_lash');
  });

  it('lists the Rosary among the weapons once it has killed, ranked and shared like any other source', () => {
    const state = ledgerState();
    state.weaponStats = { arc_whip: { damage: 250, kills: 4 }, homing_bolt: { damage: 750, kills: 9 } };
    assert.ok(!summarizeRun(state).some((r) => r.id === 'rosary'), 'no purge yet');

    state.rosaryStats = { damage: 500, kills: 12 };
    const rows = summarizeRun(state);
    assert.deepEqual(rows.map((r) => r.id), ['homing_bolt', 'rosary', 'arc_whip', 'frost_nova']);
    const rosary = rows[1]!;
    assert.deepEqual([rosary.name, rosary.level, rosary.kills, rosary.share], ['Rosary', null, 12, 500 / 1500]);
    assert.equal(rosary.control, false);
  });

  it('adds up to the total kill count of a real run with a purge in it', () => {
    const rng = createSeededRng(4242);
    const state = startRun('lantern_knight', rng);
    state.godMode = true;
    const input = createRestoredInputState(new Set(), { x: 1, y: 0 });
    for (let tick = 0; tick < 3000; tick += 1) {
      if (state.mode !== 'playing') state.mode = 'playing';
      stepSim(state, input, 1 / 60, rng);
      if (tick % 900 === 899) triggerRosaryWipe(state, rng);
    }
    const rows = summarizeRun(state);
    assert.ok(rows.some((r) => r.id === 'rosary' && r.kills > 0));
    assert.equal(rows.reduce((sum, r) => sum + r.kills, 0), state.kills);
  });

  it('marks only damage-free weapons as control, and survives a run with no hits', () => {
    const rows = summarizeRun(ledgerState());
    assert.deepEqual(rows.filter((r) => r.control).map((r) => r.id), ['frost_nova']);
    for (const row of rows) assert.ok(Number.isFinite(row.meter) && Number.isFinite(row.share));
  });
});

describe('formatting', () => {
  it('keeps counts exact below ten thousand and compact above', () => {
    assert.deepEqual([0, 950, 7733, 9999, 10_000, 48_240, 999_949, 1_250_000].map(formatCount), [
      '0', '950', '7733', '9999', '10.0K', '48.2K', '999.9K', '1.3M',
    ]);
  });

  it('formats a clock past the hour mark', () => {
    assert.deepEqual([0, 59.9, 606, 3661].map(formatClock), ['00:00', '00:59', '10:06', '61:01']);
  });
});

describe('relic icons & shrine blessing chips', () => {
  it('maps every passive relic to a distinct icon sprite ID and unique 20x20 atlas rect', () => {
    const manifestPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/art/manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AtlasManifest;
    const seenKeys = new Set<string>();
    const seenFrames = new Set<string>();
    for (const passiveId of PASSIVE_IDS) {
      const key = getPassiveIconKey(passiveId);
      assert.equal(seenKeys.has(key), false, `duplicate relic icon key ${key}`);
      seenKeys.add(key);
      assert.equal(hasSprite(manifest, key, 'icon'), true, `missing or invalid atlas icon ${key}`);
      const frame = manifest.sprites[key]!.frame;
      const rectKey = `${frame.x},${frame.y},${frame.w},${frame.h}`;
      assert.equal(seenFrames.has(rectKey), false, `relic ${passiveId} shares atlas rect ${rectKey}`);
      seenFrames.add(rectKey);
    }
    assert.equal(seenKeys.size, PASSIVE_IDS.length);
  });

  it('defines a valid anti-green 20x20 clean-room bitmap override for Gilded Die', () => {
    assert.equal(GILDED_DIE_ICON_GRID.length, 20);
    let pipPixels = 0;
    let goldPixels = 0;
    for (const row of GILDED_DIE_ICON_GRID) {
      assert.equal(row.length, 20, `expected 20-px row, got ${row.length}: "${row}"`);
      for (const ch of row) {
        if (ch === '.') continue;
        const hex = GILDED_DIE_ICON_PALETTE[ch];
        assert.ok(hex, `unknown gilded die palette key "${ch}"`);
        assert.equal(isDisallowedGrassGreenHex(hex), false, `disallowed green ${hex}`);
        if (ch === 'p' || ch === 'r') pipPixels += 1;
        if (ch === 'g' || ch === 'G' || ch === 'y' || ch === 'h') goldPixels += 1;
      }
    }
    assert.ok(pipPixels >= 20, `expected visible die pips, got ${pipPixels}`);
    assert.ok(goldPixels >= 80, `expected bright gilded die faces, got ${goldPixels}`);
  });

  it('formats active Runic Shrine blessings with stack counts and cursed tags', () => {
    const state = startRun('lantern_knight', createSeededRng(19));
    assert.deepEqual(summarizeShrineBlessings(state), []);
    applyShrineBlessing(state, 'oath_of_might');
    applyShrineBlessing(state, 'oath_of_might');
    applyShrineBlessing(state, 'cursed_bargain');
    assert.deepEqual(
      summarizeShrineBlessings(state).map((c) => [c.id, c.label, c.stacks, c.cursed]),
      [
        ['oath_of_might', 'OATH OF MIGHT x2', 2, false],
        ['cursed_bargain', 'CURSED BARGAIN', 1, true],
      ],
    );
  });

  it('gives every Armory upgrade a unique, valid 20x20 icon including the winged boot for Swiftness', () => {
    const manifestPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/art/manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AtlasManifest;
    const seen = new Set<string>();
    const byId = new Map(ARMORY_UPGRADES.map((u) => [u.id, u]));
    assert.equal(byId.get('swiftness')?.iconKey, ARMORY_SWIFTNESS_ICON_KEY);
    assert.equal(byId.get('might')?.iconKey, 'icon.evo.aegis_gyre');
    // The 20x20 winged boot source cell lives at icon.passive.gilded_die before runtime patching.
    const bootSource = manifest.sprites['icon.passive.gilded_die']?.frame;
    assert.deepEqual(bootSource ? [bootSource.w, bootSource.h] : null, [20, 20]);

    for (const spec of ARMORY_UPGRADES) {
      assert.equal(seen.has(spec.iconKey), false, `duplicate armory icon key ${spec.iconKey}`);
      seen.add(spec.iconKey);
      if (spec.iconKey !== ARMORY_SWIFTNESS_ICON_KEY) {
        assert.equal(hasSprite(manifest, spec.iconKey, 'icon'), true, `invalid armory icon ${spec.iconKey}`);
      }
    }
  });

  it('keeps every menus.css font-size strictly aligned to the 8px bitmap typeface grid', () => {
    const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), './menus.css');
    const css = readFileSync(cssPath, 'utf8');
    const bad: string[] = [];
    for (const match of css.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      const px = Number(match[1]);
      if (!Number.isInteger(px) || px % 8 !== 0) {
        bad.push(`${match[0]}`);
      }
    }
    assert.deepEqual(bad, [], `non-8px font-size rules found in menus.css: ${bad.join(', ')}`);
  });
});
