import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { INPUT_CONTRACT } from '../contracts/index.ts';
import { createInputManager, type InputManager } from './inputManager.ts';

type Listener = (event: unknown) => void;

class FakeTarget {
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: Record<string, unknown> = {}): void {
    const payload = {
      preventDefault() {
        // noop
      },
      ...event,
    };
    for (const listener of Array.from(this.listeners.get(type) ?? [])) {
      listener(payload);
    }
  }
}

class FakeHTMLElement extends FakeTarget {
  blurred = false;
  blur(): void {
    this.blurred = true;
  }
  setPointerCapture(_pointerId: number): void {
    // noop
  }
}

function makePad(axes: [number, number], index = 0, pressed: readonly number[] = []): Gamepad {
  return {
    id: `Synthetic Pad ${index}`,
    index,
    connected: true,
    mapping: 'standard',
    axes: [axes[0], axes[1], 0, 0],
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: 0 })),
    timestamp: 0,
    hapticActuators: [],
    vibrationActuator: null,
  } as unknown as Gamepad;
}

interface Harness {
  win: FakeTarget & { innerWidth: number };
  viewport: FakeHTMLElement;
  overlayEl: FakeHTMLElement;
  manager: InputManager;
  setGameplayActive: (active: boolean) => void;
  gestures: () => number;
  setPads: (pads: (Gamepad | null)[]) => void;
  cleanup: () => void;
}

const activeCleanups: (() => void)[] = [];

function createHarness(): Harness {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevHTMLElement = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const win = Object.assign(new FakeTarget(), { innerWidth: 390 });
  const viewport = new FakeHTMLElement();
  const overlayEl = new FakeHTMLElement();
  const canvas = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 270 }),
  } as unknown as HTMLCanvasElement;

  let gameplayActive = true;
  let gestures = 0;
  let pads: (Gamepad | null)[] = [];

  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHTMLElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', {
    value: { activeElement: overlayEl },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: { getGamepads: () => pads },
    configurable: true,
    writable: true,
  });

  const manager = createInputManager(
    viewport as unknown as HTMLElement,
    canvas,
    {
      isGameplayActive: () => gameplayActive,
      isOverlayTarget: (target) => target === (overlayEl as unknown as EventTarget),
      onTogglePause: () => {
        gameplayActive = !gameplayActive;
      },
      onToggleDrawer: () => {
        // noop
      },
      onMenuNav: () => {
        // noop
      },
      onFirstGesture: () => {
        gestures += 1;
      },
    },
  );

  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    manager.destroy();
    const restore = (key: string, desc: PropertyDescriptor | undefined): void => {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    };
    restore('window', prevWindow);
    restore('document', prevDocument);
    restore('HTMLElement', prevHTMLElement);
    restore('navigator', prevNavigator);
  };
  activeCleanups.push(cleanup);

  return {
    win,
    viewport,
    overlayEl,
    manager,
    gestures: () => gestures,
    setGameplayActive: (active) => {
      gameplayActive = active;
    },
    setPads: (nextPads) => {
      pads = nextPads;
    },
    cleanup,
  };
}

afterEach(() => {
  while (activeCleanups.length > 0) {
    activeCleanups.pop()?.();
  }
});

describe('createInputManager interrupt recovery & gamepad drift calibration', () => {
  it('preserves an active touch drag on frame 1 and tracks subsequent moves after F9/pause recovery', () => {
    const h = createHarness();

    h.viewport.emit('pointerdown', {
      pointerType: 'touch',
      pointerId: 7,
      clientX: 120,
      clientY: 500,
      target: h.viewport,
    });
    h.win.emit('pointermove', {
      pointerType: 'touch',
      pointerId: 7,
      clientX: 172,
      clientY: 500,
      target: h.viewport,
    });

    const before = h.manager.poll();
    assert.equal(before.source, 'touch');
    assert.ok(before.moveX > 0.9);

    // Pause, close overlay / resume, and immediately poll without lifting finger 7
    h.setGameplayActive(false);
    h.setGameplayActive(true);
    h.manager.restoreAfterInterrupt();

    const frame1 = h.manager.poll();
    assert.equal(frame1.source, 'touch');
    assert.equal(frame1.thumbstick.active, true);
    assert.equal(frame1.thumbstick.pointerId, 7);
    assert.ok(frame1.moveX > 0.9);

    // Subsequent pointermove from the same finger continues driving movement immediately
    h.win.emit('pointermove', {
      pointerType: 'touch',
      pointerId: 7,
      clientX: 68,
      clientY: 500,
      target: h.viewport,
    });
    const steered = h.manager.poll();
    assert.equal(steered.source, 'touch');
    assert.ok(steered.moveX < -0.9);
  });

  it('clears the touch drag if lifted during pause and ignores residual overlay touch moves', () => {
    const h = createHarness();

    h.viewport.emit('pointerdown', {
      pointerType: 'touch',
      pointerId: 3,
      clientX: 100,
      clientY: 480,
      target: h.viewport,
    });
    h.win.emit('pointermove', {
      pointerType: 'touch',
      pointerId: 3,
      clientX: 160,
      clientY: 480,
      target: h.viewport,
    });

    // Release while paused; a second touch begins on the Resume overlay button
    h.setGameplayActive(false);
    h.win.emit('pointerup', { pointerType: 'touch', pointerId: 3, target: h.viewport });
    h.win.emit('pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 200, clientY: 300, target: h.overlayEl });
    h.setGameplayActive(true);
    h.manager.restoreAfterInterrupt();

    // Residual movement from the overlay tap pointer after closing must not engage the thumbstick
    h.win.emit('pointermove', { pointerType: 'touch', pointerId: 4, clientX: 240, clientY: 300, target: h.viewport });
    const snap = h.manager.poll();
    assert.equal(snap.thumbstick.active, false);
    assert.equal(snap.moveX, 0);
    assert.equal(snap.moveY, 0);
  });

  it('clears held touch on window blur and promotes a playfield touch started right before resume', () => {
    const h = createHarness();

    h.viewport.emit('pointerdown', {
      pointerType: 'touch',
      pointerId: 11,
      clientX: 140,
      clientY: 520,
      target: h.viewport,
    });
    h.win.emit('pointermove', {
      pointerType: 'touch',
      pointerId: 11,
      clientX: 192,
      clientY: 520,
      target: h.viewport,
    });
    h.win.emit('blur');
    assert.equal(h.manager.poll().thumbstick.active, false);

    // Touch down on exposed playfield while paused, drag, then resume
    h.setGameplayActive(false);
    h.viewport.emit('pointerdown', {
      pointerType: 'touch',
      pointerId: 12,
      clientX: 100,
      clientY: 520,
      target: h.viewport,
    });
    h.win.emit('pointermove', {
      pointerType: 'touch',
      pointerId: 12,
      clientX: 100,
      clientY: 468,
      target: h.viewport,
    });
    h.setGameplayActive(true);
    h.manager.restoreAfterInterrupt();
    const resumed = h.manager.poll();
    assert.equal(resumed.source, 'touch');
    assert.ok(resumed.moveY < -0.9);
  });

  it('does not capture held or diagonal-edge stick positions as drift baseline and calibrates once resting stably', () => {
    const h = createHarness();

    // Diagonal right at (0.18, 0.18) exceeds radial deadzone (~0.2546 > 0.22) and must never lock as baseline
    h.setPads([makePad([0.18, 0.18])]);
    for (let i = 0; i < INPUT_CONTRACT.gamepad.driftCalibrationFrames + 2; i += 1) {
      const snap = h.manager.poll();
      assert.equal(snap.gamepadBaseline.calibrated, false);
    }

    // Releasing straight to center produces zero residual output immediately
    h.setPads([makePad([0, 0])]);
    const centered = h.manager.poll();
    assert.equal(centered.moveX, 0);
    assert.equal(centered.moveY, 0);

    // One axis hard-held while the other sits inside 0.18 after interrupt recovery must also stay uncalibrated
    h.manager.restoreAfterInterrupt();
    h.setPads([makePad([0.9, 0.15])]);
    const heldAfterResume = h.manager.poll();
    assert.equal(heldAfterResume.gamepadBaseline.calibrated, false);
    assert.equal(heldAfterResume.source, 'gamepad');
    assert.ok(heldAfterResume.moveX > 0.8);

    // Releasing to a genuinely drifted resting point (0.12, -0.09) produces no phantom movement and locks on frame 6
    h.setPads([makePad([0.12, -0.09])]);
    for (let i = 1; i < INPUT_CONTRACT.gamepad.driftCalibrationFrames; i += 1) {
      const settling = h.manager.poll();
      assert.equal(settling.gamepadBaseline.calibrated, false);
      assert.equal(settling.moveX, 0);
      assert.equal(settling.moveY, 0);
    }
    const calibrated = h.manager.poll();
    assert.equal(calibrated.gamepadBaseline.calibrated, true);
    assert.ok(Math.abs(calibrated.gamepadBaseline.offsetX - 0.12) < 1e-6);
    assert.ok(Math.abs(calibrated.gamepadBaseline.offsetY - -0.09) < 1e-6);
    assert.ok(Math.hypot(calibrated.gamepadBaseline.offsetX, calibrated.gamepadBaseline.offsetY) <= INPUT_CONTRACT.gamepad.maxRestingAxisOffset);

    // Centering a pad calibrated to genuine drift remains strictly inside deadzone
    h.setPads([makePad([0, 0])]);
    const backToZero = h.manager.poll();
    assert.equal(backToZero.moveX, 0);
    assert.equal(backToZero.moveY, 0);
  });

  it('reports any fresh gamepad button press as an audio-unlock gesture, once per press', () => {
    const h = createHarness();
    const shoulder = 5;
    h.setPads([makePad([0, 0])]);
    h.manager.poll();
    assert.equal(h.gestures(), 0);
    h.setPads([makePad([0, 0], 0, [shoulder])]);
    h.manager.poll();
    h.manager.poll();
    assert.equal(h.gestures(), 1);
  });

  it('rejects a slowly drifting sweep across the resting band until the stick stabilizes', () => {
    const h = createHarness();
    const sweep: [number, number][] = [
      [0.0, 0],
      [0.02, 0],
      [0.04, 0],
      [0.06, 0],
      [0.08, 0],
      [0.1, 0],
      [0.12, 0],
    ];
    for (const axes of sweep) {
      h.setPads([makePad(axes)]);
      assert.equal(h.manager.poll().gamepadBaseline.calibrated, false);
    }
  });
});
