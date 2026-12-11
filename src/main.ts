import {
  BASE_HERO_STATS,
  CONTRACT_VERSION,
  DEFAULT_EMPTY_ATLAS_MANIFEST,
  DISPLAY_CONTRACT,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  INPUT_CONTRACT,
  PALETTE,
  applyRadialDeadzone,
  captureGamepadDriftBaseline,
  computeIntegerBackingScale,
  createRestoredInputState,
  hasSprite,
  lerpTransform,
  sampleKeyboardMoveVector,
  snapshotPrevTransform,
  type GamepadDriftBaseline,
  type InputSnapshot,
  type InterpolatedTransform,
  type TouchThumbstickState,
} from './contracts/index.ts';

const rawCanvas = document.getElementById('game-canvas');
const metricsElement = document.getElementById('hud-metrics');

if (!(rawCanvas instanceof HTMLCanvasElement)) {
  throw new Error('Missing #game-canvas boot mount element.');
}
const canvasElement: HTMLCanvasElement = rawCanvas;

const rawContext = canvasElement.getContext('2d', { alpha: false });
if (!rawContext) {
  throw new Error('Unable to acquire 2D canvas rendering context.');
}
const context: CanvasRenderingContext2D = rawContext;

const heldKeys = new Set<string>();
let thumbstick: TouchThumbstickState = INITIAL_TOUCH_THUMBSTICK;
let gamepadBaseline: GamepadDriftBaseline = INITIAL_GAMEPAD_BASELINE;
let paused = false;
let backingScale = 1;
let accumulatorSec = 0;
let lastTimestampMs = performance.now();

const anchor: InterpolatedTransform = {
  prevX: DISPLAY_CONTRACT.logicalWidth / 2,
  prevY: DISPLAY_CONTRACT.logicalHeight / 2,
  x: DISPLAY_CONTRACT.logicalWidth / 2,
  y: DISPLAY_CONTRACT.logicalHeight / 2,
};

let input: InputSnapshot = {
  moveX: 0,
  moveY: 0,
  facingX: 1,
  facingY: 0,
  source: 'none',
  pausePressed: false,
  confirmPressed: false,
  heldKeys: [],
  thumbstick,
  gamepadBaseline,
};

function resizeCanvas(): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  backingScale = computeIntegerBackingScale(vw, vh, window.devicePixelRatio || 1);
  canvasElement.width = DISPLAY_CONTRACT.logicalWidth * backingScale;
  canvasElement.height = DISPLAY_CONTRACT.logicalHeight * backingScale;

  const cssFit = Math.min(vw / DISPLAY_CONTRACT.logicalWidth, vh / DISPLAY_CONTRACT.logicalHeight);
  const integerCssFit = Math.floor(cssFit);
  const cssScale = integerCssFit >= 1 ? integerCssFit : cssFit;
  canvasElement.style.width = `${Math.floor(DISPLAY_CONTRACT.logicalWidth * cssScale)}px`;
  canvasElement.style.height = `${Math.floor(DISPLAY_CONTRACT.logicalHeight * cssScale)}px`;

  context.setTransform(backingScale, 0, 0, backingScale, 0, 0);
  context.imageSmoothingEnabled = DISPLAY_CONTRACT.imageSmoothingEnabled;

  if (metricsElement) {
    metricsElement.textContent = `${DISPLAY_CONTRACT.logicalWidth}x${DISPLAY_CONTRACT.logicalHeight} @${backingScale}x`;
  }
}

function restoreInputAfterInterrupt(): void {
  thumbstick = INITIAL_TOUCH_THUMBSTICK;
  input = createRestoredInputState(
    heldKeys,
    { x: input.facingX, y: input.facingY },
    INITIAL_GAMEPAD_BASELINE,
  );
  gamepadBaseline = input.gamepadBaseline;
}

function pollInput(): void {
  const kb = sampleKeyboardMoveVector(heldKeys);
  if (kb.x !== 0 || kb.y !== 0) {
    input = {
      ...input,
      moveX: kb.x,
      moveY: kb.y,
      facingX: kb.x,
      facingY: kb.y,
      source: 'keyboard',
      heldKeys: Array.from(heldKeys),
    };
    return;
  }

  if (thumbstick.active) {
    const dx = thumbstick.currentX - thumbstick.originX;
    const dy = thumbstick.currentY - thumbstick.originY;
    const maxR = INPUT_CONTRACT.touch.outerRadiusCssPx;
    const clamped = applyRadialDeadzone(dx / maxR, dy / maxR, INPUT_CONTRACT.touch.deadzoneRatio);
    input = {
      ...input,
      moveX: clamped.x,
      moveY: clamped.y,
      facingX: clamped.x !== 0 || clamped.y !== 0 ? clamped.x : input.facingX,
      facingY: clamped.x !== 0 || clamped.y !== 0 ? clamped.y : input.facingY,
      source: clamped.x !== 0 || clamped.y !== 0 ? 'touch' : 'none',
      thumbstick,
    };
    return;
  }

  const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  const primary = pads.find((pad): pad is Gamepad => pad !== null && pad.connected);
  if (primary) {
    const rawX = primary.axes[INPUT_CONTRACT.gamepad.leftStickXAxis] ?? 0;
    const rawY = primary.axes[INPUT_CONTRACT.gamepad.leftStickYAxis] ?? 0;
    if (!gamepadBaseline.calibrated) {
      gamepadBaseline = captureGamepadDriftBaseline(rawX, rawY);
    }
    const stick = applyRadialDeadzone(rawX, rawY, INPUT_CONTRACT.gamepad.deadzone, gamepadBaseline);
    if (stick.x !== 0 || stick.y !== 0) {
      input = {
        ...input,
        moveX: stick.x,
        moveY: stick.y,
        facingX: stick.x,
        facingY: stick.y,
        source: 'gamepad',
        gamepadBaseline,
      };
      return;
    }
  }

  input = {
    ...input,
    moveX: 0,
    moveY: 0,
    source: 'none',
    heldKeys: Array.from(heldKeys),
  };
}

function stepFixed(dtSec: number): void {
  snapshotPrevTransform(anchor);
  if (paused) {
    return;
  }
  pollInput();
  const speed = BASE_HERO_STATS.moveSpeedLogicalPxPerSec;
  anchor.x = Math.max(16, Math.min(DISPLAY_CONTRACT.logicalWidth - 16, anchor.x + input.moveX * speed * dtSec));
  anchor.y = Math.max(16, Math.min(DISPLAY_CONTRACT.logicalHeight - 16, anchor.y + input.moveY * speed * dtSec));
}

function render(alpha: number): void {
  const { logicalWidth: w, logicalHeight: h } = DISPLAY_CONTRACT;
  context.setTransform(backingScale, 0, 0, backingScale, 0, 0);
  context.imageSmoothingEnabled = DISPLAY_CONTRACT.imageSmoothingEnabled;

  // Obsidian-indigo tiled 16x16 slate background (anti-green default palette)
  context.fillStyle = PALETTE.bgDeep;
  context.fillRect(0, 0, w, h);

  const tile = 16;
  for (let ty = 0; ty < h; ty += tile) {
    for (let tx = 0; tx < w; tx += tile) {
      const checker = ((tx / tile) + (ty / tile)) % 2 === 0;
      context.fillStyle = checker ? PALETTE.tilePrimary : PALETTE.tileSecondary;
      context.fillRect(tx, ty, tile, tile);
      context.fillStyle = PALETTE.gridLine;
      context.fillRect(tx, ty, tile, 1);
      context.fillRect(tx, ty, 1, tile);
    }
  }

  // Capability-gated 24x24 placeholder frame at interpolated logical coordinate
  const pos = lerpTransform(anchor, alpha, true);
  const heroSpriteReady = hasSprite(DEFAULT_EMPTY_ATLAS_MANIFEST, 'hero.vanguard.idle', 'hero');
  if (!heroSpriteReady) {
    const left = pos.x - 12;
    const top = pos.y - 12;
    context.fillStyle = PALETTE.hudInkSolid;
    context.fillRect(left, top, 24, 24);
    context.strokeStyle = PALETTE.accentAmber;
    context.lineWidth = 1;
    context.strokeRect(left + 0.5, top + 0.5, 23, 23);
    context.fillStyle = PALETTE.accentAmber;
    context.fillRect(pos.x - 2, pos.y - 2, 4, 4);
  }

  // Subtle bottom dark-ink contract tag
  context.fillStyle = PALETTE.hudInkSolid;
  context.fillRect(8, h - 22, 168, 14);
  context.strokeStyle = PALETTE.hudBorder;
  context.strokeRect(8.5, h - 21.5, 167, 13);
  context.fillStyle = PALETTE.textMuted;
  context.font = '8px monospace';
  context.fillText(
    `${CONTRACT_VERSION} | ${paused ? 'PAUSED' : 'READY'}`,
    13,
    h - 12,
  );
}

function frame(nowMs: number): void {
  const deltaSec = Math.min(DISPLAY_CONTRACT.maxFrameDeltaSec, Math.max(0, (nowMs - lastTimestampMs) / 1000));
  lastTimestampMs = nowMs;
  accumulatorSec += deltaSec;

  while (accumulatorSec >= DISPLAY_CONTRACT.fixedTickDtSec) {
    stepFixed(DISPLAY_CONTRACT.fixedTickDtSec);
    accumulatorSec -= DISPLAY_CONTRACT.fixedTickDtSec;
  }

  render(accumulatorSec / DISPLAY_CONTRACT.fixedTickDtSec);
  window.requestAnimationFrame(frame);
}

window.addEventListener('keydown', (event) => {
  if ((INPUT_CONTRACT.keyboard.capture as readonly string[]).includes(event.code)) {
    restoreInputAfterInterrupt();
    return;
  }
  if ((INPUT_CONTRACT.keyboard.pause as readonly string[]).includes(event.code) && !event.repeat) {
    paused = !paused;
    if (!paused) {
      restoreInputAfterInterrupt();
    }
    return;
  }
  heldKeys.add(event.code);
});

window.addEventListener('keyup', (event) => {
  heldKeys.delete(event.code);
  if ((INPUT_CONTRACT.keyboard.capture as readonly string[]).includes(event.code)) {
    restoreInputAfterInterrupt();
  }
});

window.addEventListener('blur', () => {
  heldKeys.clear();
  restoreInputAfterInterrupt();
});

window.addEventListener('focus', restoreInputAfterInterrupt);

canvasElement.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch') {
    return;
  }
  event.preventDefault();
  canvasElement.setPointerCapture(event.pointerId);
  thumbstick = {
    active: true,
    pointerId: event.pointerId,
    originX: event.clientX,
    originY: event.clientY,
    currentX: event.clientX,
    currentY: event.clientY,
  };
});

canvasElement.addEventListener('pointermove', (event) => {
  if (!thumbstick.active || thumbstick.pointerId !== event.pointerId) {
    return;
  }
  event.preventDefault();
  thumbstick = {
    ...thumbstick,
    currentX: event.clientX,
    currentY: event.clientY,
  };
});

const releaseTouch = (event: PointerEvent): void => {
  if (thumbstick.pointerId === event.pointerId) {
    thumbstick = INITIAL_TOUCH_THUMBSTICK;
  }
};

canvasElement.addEventListener('pointerup', releaseTouch);
canvasElement.addEventListener('pointercancel', releaseTouch);
window.addEventListener('resize', resizeCanvas);

resizeCanvas();
window.requestAnimationFrame(frame);
