import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LANDSCAPE_BASE_HEIGHT,
  LANDSCAPE_BASE_WIDTH,
  PORTRAIT_BASE_WIDTH,
  computeAdaptiveViewport,
} from './viewport.ts';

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
    assert.equal(wide.logicalWidth, 800);
    assert.equal(wide.backingScale, 2);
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
});
