import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LANDSCAPE_BASE_HEIGHT,
  LANDSCAPE_BASE_WIDTH,
  LANDSCAPE_MAX_WIDTH,
  PORTRAIT_BASE_WIDTH,
  computeAdaptiveViewport,
} from './viewport.ts';
import { layoutDamageNumbers, quantizeToBackingGrid } from './renderer.ts';
import {
  DEFAULT_ARMORY_RANKS,
  computeOffscreenSpawnPoint,
  createSeededRng,
  startRun,
  stepSim,
  type DamageNumberEntity,
} from '../sim/index.ts';
import { INITIAL_GAMEPAD_BASELINE, INITIAL_TOUCH_THUMBSTICK, type InputSnapshot } from '../contracts/index.ts';

const IDLE_INPUT: InputSnapshot = {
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

const DESKTOPS = [[800, 450], [1280, 720], [1920, 800], [1920, 1080], [2560, 1080], [3440, 1440], [3840, 2160], [5120, 1440]] as const;
const TOUCH_SCREENS = [[320, 568], [360, 740], [390, 844], [844, 390], [568, 320], [1200, 800], [1920, 1200]] as const;

describe('top-right HUD buttons', () => {
  it('grow with the canvas HUD instead of staying a fixed CSS size', () => {
    for (const [w, h] of DESKTOPS) {
      const vp = computeAdaptiveViewport(w, h, 1);
      const { heightCss, widthCss, pixelCss } = vp.hudButtons;
      const hudScale = Math.min(w / vp.logicalWidth, h / vp.logicalHeight);
      assert.ok(heightCss >= 36 && widthCss >= heightCss, `${w}x${h}: ${widthCss}x${heightCss}`);
      // The LV plate is 13 logical px tall: a button must never read smaller than it
      assert.ok(heightCss >= 1.4 * 13 * hudScale, `${w}x${h}: ${heightCss}px button beside a ${13 * hudScale}px plate`);
      assert.ok(pixelCss >= hudScale, `${w}x${h}: lettering is finer than the HUD's`);
    }
  });

  it('keep a 48px thumb target on every touch screen', () => {
    for (const [w, h] of TOUCH_SCREENS) {
      const { heightCss, widthCss } = computeAdaptiveViewport(w, h, 2, {}, true).hudButtons;
      assert.ok(heightCss >= 48 && widthCss >= 48, `${w}x${h}: ${widthCss}x${heightCss}`);
    }
  });

  it('fit the longest label inside the frame', () => {
    for (const [w, h] of [...DESKTOPS, ...TOUCH_SCREENS]) {
      for (const touch of [false, true]) {
        const { widthCss, heightCss, pixelCss } = computeAdaptiveViewport(w, h, 1, {}, touch).hudButtons;
        assert.ok(14 * pixelCss <= widthCss - 12 && 6 * pixelCss <= heightCss - 12, `${w}x${h}: ${pixelCss}px lettering in ${widthCss}x${heightCss}`);
      }
    }
  });

  it('start below the notch and leave room for the stat plates underneath', () => {
    const vp = computeAdaptiveViewport(390, 844, 3, { top: 59, right: 12 }, true);
    const { topCss, rightCss, heightCss, bottomLogical } = vp.hudButtons;
    assert.ok(topCss >= 59, `top ${topCss}`);
    assert.ok(rightCss >= 12, `right ${rightCss}`);
    assert.ok(bottomLogical * (vp.cssHeight / vp.logicalHeight) >= topCss + heightCss);
  });

  it('never reach off the left half of a narrow phone', () => {
    for (const [w, h] of TOUCH_SCREENS) {
      const vp = computeAdaptiveViewport(w, h, 2, {}, true);
      // Timer plaque (about 50 px) still fits between the weapon slots (78 px) and the buttons
      assert.ok(vp.hudButtons.leftLogical >= 78 + 50 + 8, `${w}x${h}: ${vp.hudButtons.leftLogical}`);
    }
  });
});

describe('Adaptive full-bleed 1x pixel viewport math', () => {
  it('resolves 1280x720 desktop landscape to crisp 640x360 with integer scale 2', () => {
    const vp = computeAdaptiveViewport(1280, 720, 1);
    assert.equal(vp.logicalWidth, LANDSCAPE_BASE_WIDTH);
    assert.equal(vp.logicalHeight, LANDSCAPE_BASE_HEIGHT);
    assert.equal(vp.backingScale, 2);
    assert.equal(vp.isPortrait, false);
    assert.equal(vp.cssWidth, 1280);
    assert.equal(vp.cssHeight, 720);
    // +78% visible battlefield area over Wave 1 480x270
    assert.ok((vp.logicalWidth * vp.logicalHeight) / (480 * 270) > 1.77);
  });

  it('expands or trims landscape width for non-16:9 aspect ratios without letterboxing', () => {
    const tablet = computeAdaptiveViewport(1024, 768, 2);
    assert.equal(tablet.isPortrait, false);
    assert.equal(tablet.logicalHeight, 360);
    assert.equal(tablet.logicalWidth, 480);
    assert.equal(tablet.backingScale, 4);

    const wide = computeAdaptiveViewport(1680, 720, 1);
    assert.equal(wide.isPortrait, false);
    assert.equal(wide.logicalHeight, 360);
    assert.equal(wide.logicalWidth, 840);
    assert.equal(wide.backingScale, 2);
  });

  it('seals Backlog #1: ultrawide (1920x800, 21:9, 32:9) preserves exact 1x square pixels (0% aspect distortion) & off-screen spawns', () => {
    const ultrawides = [
      [1920, 800, 864],
      [2560, 1080, 854],
      [3440, 1440, 860],
      [5120, 1440, 1280],
    ] as const;
    for (const [cssW, cssH, expectedW] of ultrawides) {
      const vp = computeAdaptiveViewport(cssW, cssH, 1);
      assert.equal(vp.isPortrait, false);
      assert.equal(vp.logicalHeight, LANDSCAPE_BASE_HEIGHT);
      assert.equal(vp.logicalWidth, expectedW);
      assert.ok(vp.logicalWidth <= LANDSCAPE_MAX_WIDTH);
      const cssAspect = cssW / cssH;
      const logicalAspect = vp.logicalWidth / vp.logicalHeight;
      const distortionPct = (Math.abs(cssAspect - logicalAspect) / cssAspect) * 100;
      assert.ok(distortionPct < 0.25, `${cssW}x${cssH} distortion ${distortionPct.toFixed(3)}% must be ~0%`);

      // Off-screen spawns must land strictly outside the wider active viewport
      const mockState = {
        player: { x: 0, y: 0 },
        viewWidth: vp.logicalWidth,
        viewHeight: vp.logicalHeight,
      } as unknown as Parameters<typeof computeOffscreenSpawnPoint>[0];
      for (let s = 0; s < 16; s += 1) {
        const pt = computeOffscreenSpawnPoint(mockState, (s / 16) * Math.PI * 2, 12);
        const outOfBounds: boolean = Math.abs(pt.x) >= vp.logicalWidth * 0.5 || Math.abs(pt.y) >= vp.logicalHeight * 0.5;
        assert.equal(outOfBounds, true, `${cssW}x${cssH} spawn (${pt.x}, ${pt.y}) landed inside active viewport`);
      }
    }
  });

  it('resolves 390x844 iPhone portrait to full-bleed square-pixel ~320x692 with zero dock void', () => {
    const vp = computeAdaptiveViewport(390, 844, 3, { top: 59, bottom: 34 });
    assert.equal(vp.isPortrait, true);
    assert.equal(vp.logicalWidth, PORTRAIT_BASE_WIDTH);
    assert.equal(vp.logicalHeight, 692);
    assert.equal(vp.cssWidth, 390);
    assert.equal(vp.cssHeight, 844);
    assert.equal(vp.backingScale, 3);
    assert.ok(vp.safeTopLogical >= 45 && vp.safeTopLogical <= 52);
    assert.ok(vp.safeBottomLogical >= 24 && vp.safeBottomLogical <= 32);

    const aspectCss = vp.cssHeight / vp.cssWidth;
    const aspectLogical = vp.logicalHeight / vp.logicalWidth;
    assert.ok(Math.abs(aspectCss - aspectLogical) < 0.02, 'logical portrait pixels must remain square');
  });

  it('clamps integer backing scale strictly within 1..4 on extreme densities', () => {
    const tiny = computeAdaptiveViewport(320, 568, 0.5);
    assert.equal(tiny.backingScale, 1);
    const retina = computeAdaptiveViewport(3840, 2160, 2);
    assert.equal(retina.logicalWidth, 640);
    assert.equal(retina.logicalHeight, 360);
    assert.equal(retina.backingScale, 4);
  });

  it('rounds safe-area insets upward so iPhone Dynamic Island never clips the top XP bar', () => {
    const vp = computeAdaptiveViewport(390, 844, 3, { top: 59, bottom: 34 });
    assert.ok(vp.safeTopLogical >= (59 * vp.logicalHeight) / vp.cssHeight);
    assert.ok(vp.safeBottomLogical >= (34 * vp.logicalHeight) / vp.cssHeight);
  });

  it('quantizes coordinates strictly to the integer display backing grid', () => {
    assert.equal(quantizeToBackingGrid(10.3, 1), 10);
    assert.equal(quantizeToBackingGrid(10.3, 2), 10.5);
    assert.equal(quantizeToBackingGrid(10.62, 4), 10.5);
    assert.equal(quantizeToBackingGrid(10.74, 4), 10.75);
  });

  it('stacks FROST/CRIT/CURSE status labels cleanly above simultaneous damage numerals with zero overlap', () => {
    const mk = (id: number, text: string, tier: DamageNumberEntity['tier'], isStatus: boolean, x = 0, y = 0): DamageNumberEntity => ({
      id,
      entityId: 7,
      isStatus,
      prevX: x,
      prevY: y,
      x,
      y,
      vx: 0,
      vy: 0,
      text,
      tier,
      ageSec: 0.05,
      lifetimeSec: 0.7,
    });
    const entries = [
      mk(1, '45', 'normal', false, 100, 100),
      mk(2, 'FROST', 'frost', true, 100, 100),
      mk(3, '90!', 'crit', false, 100, 100),
      mk(4, 'CURSE', 'curse', true, 100, 100),
    ];
    const placed = layoutDamageNumbers(entries, 0.5, 0, 0, 48, 640, 360, 0);
    assert.equal(placed.length, 4);
    for (let i = 0; i < placed.length; i += 1) {
      const a = placed[i]!;
      assert.ok(a.y >= 48, `${a.text} intruded above hudTopSafe`);
      for (let j = i + 1; j < placed.length; j += 1) {
        const b = placed[j]!;
        const overlap =
          a.x < b.x + b.width &&
          a.x + a.width > b.x &&
          a.y < b.y + b.height &&
          a.y + a.height > b.y;
        assert.equal(overlap, false, `floating combat text overlap between ${a.text} and ${b.text}`);
      }
    }
    const frost = placed.find((p) => p.text === 'FROST')!;
    const num45 = placed.find((p) => p.text === '45')!;
    assert.ok(frost.y + frost.height <= num45.y, 'FROST status label must sit above numeral 45');
  });

  it('spring-pops crit and multi-kill callouts at integer 2x scale clamped strictly inside viewport margins', () => {
    const entries: DamageNumberEntity[] = [
      {
        id: 10,
        entityId: -1,
        isStatus: true,
        prevX: 5,
        prevY: 120,
        x: 5,
        y: 120,
        vx: 0,
        vy: 0,
        text: 'x12!',
        tier: 'crit',
        ageSec: 0.08,
        lifetimeSec: 0.9,
      },
      {
        id: 11,
        entityId: 4,
        isStatus: false,
        prevX: 638,
        prevY: 160,
        x: 638,
        y: 160,
        vx: 0,
        vy: 0,
        text: '142!',
        tier: 'crit',
        ageSec: 0.06,
        lifetimeSec: 0.8,
      },
    ];
    const placed = layoutDamageNumbers(entries, 1, 0, 0, 48, 640, 360, 0);
    assert.equal(placed.length, 2);
    for (const item of placed) {
      assert.equal(item.scale, 2, `${item.text} must pop at integer scale 2`);
      assert.ok(item.x >= 8 && item.x + item.width <= 640 - 8, `${item.text} escaped horizontal margins`);
      assert.ok(item.y >= 48 && item.y <= 360 - 14, `${item.text} escaped vertical margins`);
    }
  });

  it('floats REVIVED! clearly above the lethal damage numeral for its whole lifetime (no "-2REVIVED!" merge)', () => {
    const rng = createSeededRng(10005);
    const state = startRun('lantern_knight', rng, 'ashwood_courtyard', 640, 360, {
      ...DEFAULT_ARMORY_RANKS,
      death_defiance: 1,
    });
    state.player.weapons = [];
    state.player.hp = 5;
    state.damageNumbers = [];
    const killer = { ...state.enemies[0]!, id: 99999, category: 'standard' as const, hp: 500, maxHp: 500 };
    killer.x = killer.prevX = state.player.x;
    killer.y = killer.prevY = state.player.y;
    killer.contactDamage = 23;
    state.enemies = [killer];

    // 1px dark outlines on both runs need >= 4px of box clearance to leave a visible gap between glyphs.
    const MIN_VISIBLE_GAP_PX = 4;
    let framesChecked = 0;
    for (let t = 0; t < 48; t += 1) {
      stepSim(state, IDLE_INPUT, 1 / 60, rng);
      const placed = layoutDamageNumbers(state.damageNumbers, 1, state.player.x - 320, state.player.y - 180, 48, 640, 360, 0);
      const numeral = placed.find((p) => p.text === '-23');
      const revived = placed.find((p) => p.text === 'REVIVED!');
      if (t === 0) {
        assert.equal(state.player.revivalsUsed, 1, 'lethal contact must trigger Death Defiance');
        assert.ok(numeral && revived, 'both the lethal numeral and REVIVED! must render on the revival frame');
      }
      if (!numeral || !revived) continue;
      framesChecked += 1;
      const gap = numeral.y - (revived.y + revived.height);
      assert.ok(gap >= MIN_VISIBLE_GAP_PX, `tick ${t}: REVIVED! sits ${gap}px above -23 (needs >= ${MIN_VISIBLE_GAP_PX}px)`);
    }
    assert.ok(framesChecked >= 30, `expected both labels across most of their lifetime, saw ${framesChecked} frames`);
  });
});
