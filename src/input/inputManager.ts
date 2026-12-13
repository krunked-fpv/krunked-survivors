import {
  DISPLAY_CONTRACT,
  INITIAL_GAMEPAD_BASELINE,
  INITIAL_TOUCH_THUMBSTICK,
  INPUT_CONTRACT,
  applyRadialDeadzone,
  captureGamepadDriftBaseline,
  createRestoredInputState,
  sampleKeyboardMoveVector,
  type GamepadDriftBaseline,
  type InputSnapshot,
  type InputSource,
  type Point2D,
  type TouchThumbstickState,
} from '../contracts/index.ts';

export type MenuNavAction = 'left' | 'right' | 'up' | 'down' | 'confirm' | 'cancel' | 'reroll' | 'slot1' | 'slot2' | 'slot3';

export interface InputCallbacks {
  readonly isGameplayActive: () => boolean;
  readonly isOverlayTarget: (target: EventTarget | null) => boolean;
  readonly onTogglePause: () => void;
  readonly onToggleDrawer: () => void;
  readonly onMenuNav: (action: MenuNavAction) => void;
  readonly onFirstGesture: () => void;
  readonly getLogicalSize?: () => { readonly width: number; readonly height: number };
}

export interface InputManager {
  poll(): InputSnapshot;
  restoreAfterInterrupt(): void;
  getSource(): InputSource;
  getMouseLogical(): Point2D | null;
  getThumbstick(): TouchThumbstickState;
  setVirtualTouch(active: boolean, originX: number, originY: number, currentX: number, currentY: number): void;
  destroy(): void;
}

const TOP_RIGHT_HOTSPOT_PX = 76;
const TRIPLE_TAP_WINDOW_MS = 680;
const PAUSE_CHIP_LOGICAL = { x: 454, y: 10, w: 22, h: 14 } as const;

export function createInputManager(
  viewportEl: HTMLElement,
  canvasEl: HTMLCanvasElement,
  callbacks: InputCallbacks,
): InputManager {
  const heldKeys = new Set<string>();
  let thumbstick: TouchThumbstickState = INITIAL_TOUCH_THUMBSTICK;
  let pendingTouch: TouchThumbstickState | null = null;
  const overlayTouchPointerIds = new Set<number>();
  let gamepadBaseline: GamepadDriftBaseline = INITIAL_GAMEPAD_BASELINE;
  let activeGamepadIndex: number | null = null;
  let calibAnchorX = 0;
  let calibAnchorY = 0;
  let calibSumX = 0;
  let calibSumY = 0;
  let calibCount = 0;
  let lastSource: InputSource = 'none';
  let lastFacing: Point2D = { x: 1, y: 0 };

  let mouseClient: Point2D | null = null;
  let mouseLogical: Point2D | null = null;
  let mouseDown = false;
  let mouseMovedFresh = false;
  let mouseAimSeq = 0;

  // Edge tracking for gamepad menu buttons/axes
  let prevPadConfirm = false;
  let prevPadCancel = false;
  let prevPadReroll = false;
  let prevPadStart = false;
  let prevPadAnyButton = false;
  let prevPadDirX = 0;
  let prevPadDirY = 0;

  // Triple-tap top-right corner touch detector for toggling Playtest Drawer
  const cornerTapTimes: number[] = [];

  function currentLogicalSize(): { readonly width: number; readonly height: number } {
    if (callbacks.getLogicalSize) {
      const size = callbacks.getLogicalSize();
      return {
        width: Math.max(1, size.width),
        height: Math.max(1, size.height),
      };
    }
    return {
      width: DISPLAY_CONTRACT.logicalWidth,
      height: DISPLAY_CONTRACT.logicalHeight,
    };
  }

  function clientToLogical(clientX: number, clientY: number): Point2D {
    const rect = canvasEl.getBoundingClientRect();
    const safeW = Math.max(1, rect.width);
    const safeH = Math.max(1, rect.height);
    const logical = currentLogicalSize();
    return {
      x: ((clientX - rect.left) / safeW) * logical.width,
      y: ((clientY - rect.top) / safeH) * logical.height,
    };
  }

  function updateMouseCoords(clientX: number, clientY: number): void {
    mouseClient = { x: clientX, y: clientY };
    const logical = clientToLogical(clientX, clientY);
    mouseLogical = logical;
    const size = currentLogicalSize();
    const dx = logical.x - size.width * 0.5;
    const dy = logical.y - size.height * 0.5;
    const mag = Math.hypot(dx, dy);
    if (mag >= 1) {
      lastFacing = { x: dx / mag, y: dy / mag };
    }
    mouseMovedFresh = true;
    mouseAimSeq += 1;
    if (callbacks.isGameplayActive()) {
      lastSource = 'mouse';
    }
  }

  function handleCornerTripleTap(clientX: number, clientY: number): boolean {
    const inCorner = clientX >= window.innerWidth - TOP_RIGHT_HOTSPOT_PX && clientY <= TOP_RIGHT_HOTSPOT_PX;
    if (!inCorner) {
      return false;
    }
    const now = performance.now();
    cornerTapTimes.push(now);
    while (cornerTapTimes.length > 0 && now - cornerTapTimes[0]! > TRIPLE_TAP_WINDOW_MS) {
      cornerTapTimes.shift();
    }
    if (cornerTapTimes.length >= 3) {
      cornerTapTimes.length = 0;
      callbacks.onToggleDrawer();
      return true;
    }
    return false;
  }

  function sampleThumbstick(stick: TouchThumbstickState): Point2D {
    const dx = stick.currentX - stick.originX;
    const dy = stick.currentY - stick.originY;
    const maxR = INPUT_CONTRACT.touch.outerRadiusCssPx;
    return applyRadialDeadzone(dx / maxR, dy / maxR, INPUT_CONTRACT.touch.deadzoneRatio);
  }

  function resetGamepadCalibration(nextBaseline: GamepadDriftBaseline = INITIAL_GAMEPAD_BASELINE): void {
    gamepadBaseline = nextBaseline;
    calibAnchorX = 0;
    calibAnchorY = 0;
    calibSumX = 0;
    calibSumY = 0;
    calibCount = 0;
  }

  function updateGamepadCalibration(rawX: number, rawY: number): void {
    if (!INPUT_CONTRACT.gamepad.driftGuardEnabled || gamepadBaseline.calibrated) {
      return;
    }
    const maxOffset = Math.min(
      INPUT_CONTRACT.gamepad.maxRestingAxisOffset,
      INPUT_CONTRACT.gamepad.deadzone,
    );
    const rawMag = Math.hypot(rawX, rawY);
    // Wait until the stick settles radially inside the resting band so held diagonals never poison calibration.
    if (!Number.isFinite(rawMag) || rawMag > maxOffset) {
      calibCount = 0;
      calibSumX = 0;
      calibSumY = 0;
      return;
    }
    const epsilon = INPUT_CONTRACT.gamepad.driftRecenterEpsilon;
    if (calibCount === 0 || Math.hypot(rawX - calibAnchorX, rawY - calibAnchorY) > epsilon) {
      calibAnchorX = rawX;
      calibAnchorY = rawY;
      calibSumX = rawX;
      calibSumY = rawY;
      calibCount = 1;
    } else {
      calibSumX += rawX;
      calibSumY += rawY;
      calibCount += 1;
    }
    if (calibCount >= INPUT_CONTRACT.gamepad.driftCalibrationFrames) {
      let avgX = calibSumX / calibCount;
      let avgY = calibSumY / calibCount;
      const avgMag = Math.hypot(avgX, avgY);
      if (avgMag > maxOffset && avgMag > 0) {
        const scale = maxOffset / avgMag;
        avgX *= scale;
        avgY *= scale;
      }
      const axisLimit = INPUT_CONTRACT.gamepad.maxRestingAxisOffset;
      if (Math.abs(avgX) > axisLimit) avgX = Math.sign(avgX) * axisLimit;
      if (Math.abs(avgY) > axisLimit) avgY = Math.sign(avgY) * axisLimit;
      gamepadBaseline = captureGamepadDriftBaseline(avgX, avgY);
      calibCount = 0;
      calibSumX = 0;
      calibSumY = 0;
    }
  }

  function isInsidePauseChip(logical: Point2D): boolean {
    const size = currentLogicalSize();
    const chipX = size.width - (DISPLAY_CONTRACT.logicalWidth - PAUSE_CHIP_LOGICAL.x);
    return (
      logical.x >= chipX &&
      logical.x <= chipX + PAUSE_CHIP_LOGICAL.w &&
      logical.y >= PAUSE_CHIP_LOGICAL.y &&
      logical.y <= PAUSE_CHIP_LOGICAL.y + PAUSE_CHIP_LOGICAL.h
    );
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    callbacks.onFirstGesture();
    if ((INPUT_CONTRACT.keyboard.capture as readonly string[]).includes(event.code)) {
      event.preventDefault();
      if (!event.repeat) {
        callbacks.onToggleDrawer();
      }
      return;
    }

    if ((INPUT_CONTRACT.keyboard.pause as readonly string[]).includes(event.code)) {
      event.preventDefault();
      if (!event.repeat) {
        callbacks.onTogglePause();
      }
      return;
    }

    if (
      event.code === 'ArrowUp' ||
      event.code === 'ArrowDown' ||
      event.code === 'ArrowLeft' ||
      event.code === 'ArrowRight' ||
      event.code === 'Space'
    ) {
      event.preventDefault();
    }

    if (!callbacks.isGameplayActive()) {
      if (event.repeat) {
        return;
      }
      if ((INPUT_CONTRACT.keyboard.left as readonly string[]).includes(event.code)) {
        callbacks.onMenuNav('left');
      } else if ((INPUT_CONTRACT.keyboard.right as readonly string[]).includes(event.code)) {
        callbacks.onMenuNav('right');
      } else if ((INPUT_CONTRACT.keyboard.up as readonly string[]).includes(event.code)) {
        callbacks.onMenuNav('up');
      } else if ((INPUT_CONTRACT.keyboard.down as readonly string[]).includes(event.code)) {
        callbacks.onMenuNav('down');
      } else if ((INPUT_CONTRACT.keyboard.confirm as readonly string[]).includes(event.code)) {
        callbacks.onMenuNav('confirm');
      } else if (event.code === 'KeyR') {
        callbacks.onMenuNav('reroll');
      } else if (event.code === 'Digit1') {
        callbacks.onMenuNav('slot1');
      } else if (event.code === 'Digit2') {
        callbacks.onMenuNav('slot2');
      } else if (event.code === 'Digit3') {
        callbacks.onMenuNav('slot3');
      }
      return;
    }

    heldKeys.add(event.code);
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    heldKeys.delete(event.code);
  };

  const onPointerDown = (event: PointerEvent): void => {
    callbacks.onFirstGesture();
    if (event.pointerType === 'touch') {
      if (handleCornerTripleTap(event.clientX, event.clientY)) {
        overlayTouchPointerIds.add(event.pointerId);
        event.preventDefault();
        return;
      }
      if (callbacks.isOverlayTarget(event.target)) {
        overlayTouchPointerIds.add(event.pointerId);
        return;
      }
      if (!callbacks.isGameplayActive()) {
        if (!thumbstick.active && !pendingTouch) {
          pendingTouch = {
            active: true,
            pointerId: event.pointerId,
            originX: event.clientX,
            originY: event.clientY,
            currentX: event.clientX,
            currentY: event.clientY,
          };
        }
        return;
      }
      const logical = clientToLogical(event.clientX, event.clientY);
      if (isInsidePauseChip(logical)) {
        overlayTouchPointerIds.add(event.pointerId);
        event.preventDefault();
        callbacks.onTogglePause();
        return;
      }
      if (thumbstick.active && thumbstick.pointerId !== event.pointerId) {
        return;
      }
      event.preventDefault();
      if (typeof viewportEl.setPointerCapture === 'function') {
        try {
          viewportEl.setPointerCapture(event.pointerId);
        } catch {
          // Ignore synthetic pointer events without an active OS capture pointer
        }
      }
      pendingTouch = null;
      thumbstick = {
        active: true,
        pointerId: event.pointerId,
        originX: event.clientX,
        originY: event.clientY,
        currentX: event.clientX,
        currentY: event.clientY,
      };
      lastSource = 'touch';
      return;
    }

    if (event.pointerType === 'mouse' && event.button === 0) {
      if (callbacks.isOverlayTarget(event.target) || !callbacks.isGameplayActive()) {
        mouseDown = false;
        return;
      }
      const logical = clientToLogical(event.clientX, event.clientY);
      if (isInsidePauseChip(logical)) {
        callbacks.onTogglePause();
        return;
      }
      mouseDown = true;
      updateMouseCoords(event.clientX, event.clientY);
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      if (overlayTouchPointerIds.has(event.pointerId)) {
        return;
      }
      if (thumbstick.active) {
        if (thumbstick.pointerId !== event.pointerId) {
          return;
        }
        if (callbacks.isGameplayActive()) {
          event.preventDefault();
        }
        thumbstick = {
          ...thumbstick,
          currentX: event.clientX,
          currentY: event.clientY,
        };
        return;
      }
      if (pendingTouch && pendingTouch.pointerId === event.pointerId) {
        pendingTouch = {
          ...pendingTouch,
          currentX: event.clientX,
          currentY: event.clientY,
        };
        if (callbacks.isGameplayActive() && !callbacks.isOverlayTarget(event.target)) {
          event.preventDefault();
          thumbstick = pendingTouch;
          pendingTouch = null;
          lastSource = 'touch';
        }
        return;
      }
      if (!callbacks.isGameplayActive() || callbacks.isOverlayTarget(event.target)) {
        return;
      }
      event.preventDefault();
      thumbstick = {
        active: true,
        pointerId: event.pointerId,
        originX: event.clientX,
        originY: event.clientY,
        currentX: event.clientX,
        currentY: event.clientY,
      };
      lastSource = 'touch';
      return;
    }
    if (event.pointerType === 'mouse') {
      if (!callbacks.isGameplayActive() && callbacks.isOverlayTarget(event.target)) {
        return;
      }
      if (callbacks.isOverlayTarget(event.target) && !mouseDown) {
        return;
      }
      if (callbacks.isGameplayActive() && (event.buttons & 1) === 1 && !callbacks.isOverlayTarget(event.target)) {
        mouseDown = true;
      }
      updateMouseCoords(event.clientX, event.clientY);
    }
  };

  const onMouseMove = (event: MouseEvent): void => {
    if (!callbacks.isGameplayActive()) {
      return;
    }
    if (callbacks.isOverlayTarget(event.target) && !mouseDown) {
      return;
    }
    updateMouseCoords(event.clientX, event.clientY);
  };

  const onPointerRelease = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      overlayTouchPointerIds.delete(event.pointerId);
      if (thumbstick.pointerId === event.pointerId) {
        thumbstick = INITIAL_TOUCH_THUMBSTICK;
      }
      if (pendingTouch?.pointerId === event.pointerId) {
        pendingTouch = null;
      }
    } else if (event.pointerType === 'mouse') {
      mouseDown = false;
    }
  };

  const onMouseUp = (): void => {
    mouseDown = false;
  };

  const onBlur = (): void => {
    heldKeys.clear();
    mouseDown = false;
    thumbstick = INITIAL_TOUCH_THUMBSTICK;
    pendingTouch = null;
    overlayTouchPointerIds.clear();
    restoreAfterInterrupt();
  };

  const restoreAfterInterrupt = (): void => {
    // Blur focused drawer/overlay buttons so keyboard & mouse return immediately to playfield
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    mouseDown = false;
    const prevSource = lastSource;
    const restored = createRestoredInputState(heldKeys, lastFacing, INITIAL_GAMEPAD_BASELINE);
    resetGamepadCalibration(restored.gamepadBaseline);
    if (!thumbstick.active && pendingTouch && callbacks.isGameplayActive()) {
      thumbstick = pendingTouch;
      pendingTouch = null;
    }
    lastFacing = { x: restored.facingX, y: restored.facingY };
    if (restored.source === 'keyboard') {
      lastSource = 'keyboard';
      mouseMovedFresh = false;
    } else if (thumbstick.active && callbacks.isGameplayActive()) {
      // Preserve an active playfield thumb drag so touch recovers immediately on frame 1 after F9/pause closes
      const stickMove = sampleThumbstick(thumbstick);
      if (stickMove.x !== 0 || stickMove.y !== 0) {
        lastFacing = stickMove;
      }
      lastSource = 'touch';
      mouseMovedFresh = false;
    } else if (prevSource === 'mouse' && mouseClient && callbacks.isGameplayActive()) {
      // Immediately keep live mouse control warm on frame 1 after F9/pause closes
      mouseLogical = clientToLogical(mouseClient.x, mouseClient.y);
      lastSource = 'mouse';
      mouseMovedFresh = true;
    } else if (mouseClient && callbacks.isGameplayActive()) {
      // Keep logical mouse projection warm for the very next mouse event post-interrupt
      mouseLogical = clientToLogical(mouseClient.x, mouseClient.y);
      lastSource = 'none';
      mouseMovedFresh = false;
    } else {
      lastSource = 'none';
      mouseMovedFresh = false;
    }
  };

  function pollGamepad(): { move: Point2D; active: boolean } {
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const primary = Array.from(pads).find((pad): pad is Gamepad => pad !== null && pad.connected);
    if (!primary) {
      activeGamepadIndex = null;
      resetGamepadCalibration();
      prevPadConfirm = false;
      prevPadCancel = false;
      prevPadReroll = false;
      prevPadStart = false;
      prevPadAnyButton = false;
      prevPadDirX = 0;
      prevPadDirY = 0;
      return { move: { x: 0, y: 0 }, active: false };
    }

    if (primary.index !== activeGamepadIndex) {
      activeGamepadIndex = primary.index;
      resetGamepadCalibration();
    }

    const rawX = primary.axes[INPUT_CONTRACT.gamepad.leftStickXAxis] ?? 0;
    const rawY = primary.axes[INPUT_CONTRACT.gamepad.leftStickYAxis] ?? 0;
    updateGamepadCalibration(rawX, rawY);

    const startDown = Boolean(primary.buttons[9]?.pressed);
    const confirmDown = Boolean(primary.buttons[0]?.pressed);
    const cancelDown = Boolean(primary.buttons[1]?.pressed);
    const rerollDown = Boolean(primary.buttons[2]?.pressed);
    const anyDown = primary.buttons.some((button) => button.pressed);
    if (anyDown && !prevPadAnyButton) {
      callbacks.onFirstGesture();
    }
    prevPadAnyButton = anyDown;
    if (startDown && !prevPadStart) {
      callbacks.onTogglePause();
    }

    const stick = applyRadialDeadzone(rawX, rawY, INPUT_CONTRACT.gamepad.deadzone, gamepadBaseline);
    const dLeft = primary.buttons[14]?.pressed ? 1 : 0;
    const dRight = primary.buttons[15]?.pressed ? 1 : 0;
    const dUp = primary.buttons[12]?.pressed ? 1 : 0;
    const dDown = primary.buttons[13]?.pressed ? 1 : 0;
    const moveX = dRight - dLeft !== 0 ? dRight - dLeft : stick.x;
    const moveY = dDown - dUp !== 0 ? dDown - dUp : stick.y;
    const dirX = moveX > 0.45 ? 1 : moveX < -0.45 ? -1 : 0;
    const dirY = moveY > 0.45 ? 1 : moveY < -0.45 ? -1 : 0;

    if (!callbacks.isGameplayActive()) {
      if (dirX !== 0 && dirX !== prevPadDirX) {
        callbacks.onMenuNav(dirX > 0 ? 'right' : 'left');
      }
      if (dirY !== 0 && dirY !== prevPadDirY) {
        callbacks.onMenuNav(dirY > 0 ? 'down' : 'up');
      }
      if (confirmDown && !prevPadConfirm) {
        callbacks.onMenuNav('confirm');
      }
      if (cancelDown && !prevPadCancel) {
        callbacks.onMenuNav('cancel');
      }
      if (rerollDown && !prevPadReroll) {
        callbacks.onMenuNav('reroll');
      }
    }

    prevPadStart = startDown;
    prevPadConfirm = confirmDown;
    prevPadCancel = cancelDown;
    prevPadReroll = rerollDown;
    prevPadDirX = dirX;
    prevPadDirY = dirY;

    const mag = Math.hypot(moveX, moveY);
    if (mag > 0) {
      const norm = mag > 1 ? 1 / mag : 1;
      return { move: { x: moveX * norm, y: moveY * norm }, active: true };
    }
    return { move: { x: 0, y: 0 }, active: false };
  }

  function poll(): InputSnapshot {
    const pad = pollGamepad();
    const kb = sampleKeyboardMoveVector(heldKeys);

    if (kb.x !== 0 || kb.y !== 0) {
      lastFacing = kb;
      lastSource = 'keyboard';
      mouseMovedFresh = false;
      return {
        moveX: kb.x,
        moveY: kb.y,
        facingX: lastFacing.x,
        facingY: lastFacing.y,
        source: 'keyboard',
        pausePressed: false,
        confirmPressed: false,
        heldKeys: Array.from(heldKeys),
        thumbstick,
        gamepadBaseline,
      };
    }

    if (thumbstick.active) {
      const clamped = sampleThumbstick(thumbstick);
      const moving = clamped.x !== 0 || clamped.y !== 0;
      if (moving) {
        lastFacing = clamped;
      }
      lastSource = 'touch';
      mouseMovedFresh = false;
      return {
        moveX: clamped.x,
        moveY: clamped.y,
        facingX: lastFacing.x,
        facingY: lastFacing.y,
        source: 'touch',
        pausePressed: false,
        confirmPressed: false,
        heldKeys: [],
        thumbstick,
        gamepadBaseline,
      };
    }

    // Idle drifting gamepad stays filtered out above deadzone so it never hijacks mouse or touch
    if (pad.active) {
      lastFacing = pad.move;
      lastSource = 'gamepad';
      mouseMovedFresh = false;
      return {
        moveX: pad.move.x,
        moveY: pad.move.y,
        facingX: lastFacing.x,
        facingY: lastFacing.y,
        source: 'gamepad',
        pausePressed: false,
        confirmPressed: false,
        heldKeys: [],
        thumbstick,
        gamepadBaseline,
      };
    }

    if (mouseLogical && (mouseDown || mouseMovedFresh)) {
      const size = currentLogicalSize();
      const dx = mouseLogical.x - size.width * 0.5;
      const dy = mouseLogical.y - size.height * 0.5;
      const dist = Math.hypot(dx, dy);
      if (dist >= 1) {
        lastFacing = { x: dx / dist, y: dy / dist };
      }
      lastSource = 'mouse';
      const shouldMove = mouseDown && dist >= INPUT_CONTRACT.mouse.minDragRadiusLogicalPx;
      const speedScale = shouldMove ? Math.min(1, dist / 28) : 0;
      return {
        moveX: shouldMove && dist > 0 ? (dx / dist) * speedScale : 0,
        moveY: shouldMove && dist > 0 ? (dy / dist) * speedScale : 0,
        facingX: lastFacing.x,
        facingY: lastFacing.y,
        source: 'mouse',
        pausePressed: false,
        confirmPressed: false,
        heldKeys: [],
        thumbstick,
        gamepadBaseline,
      };
    }

    void mouseAimSeq;
    return {
      moveX: 0,
      moveY: 0,
      facingX: lastFacing.x,
      facingY: lastFacing.y,
      source: lastSource,
      pausePressed: false,
      confirmPressed: false,
      heldKeys: Array.from(heldKeys),
      thumbstick,
      gamepadBaseline,
    };
  }

  const onGlobalPointerDown = (event: PointerEvent): void => {
    callbacks.onFirstGesture();
    if (event.pointerType === 'touch' && callbacks.isOverlayTarget(event.target)) {
      overlayTouchPointerIds.add(event.pointerId);
    }
  };

  const onGlobalFirstGesture = (): void => {
    callbacks.onFirstGesture();
  };

  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('pointerdown', onGlobalPointerDown, { capture: true, passive: true });
  window.addEventListener('touchstart', onGlobalFirstGesture, { capture: true, passive: true });
  viewportEl.addEventListener('pointerdown', onPointerDown, { passive: false });
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('pointerup', onPointerRelease);
  window.addEventListener('pointercancel', onPointerRelease);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', restoreAfterInterrupt);

  return {
    poll,
    restoreAfterInterrupt,
    getSource: () => lastSource,
    getMouseLogical: () => mouseLogical,
    getThumbstick: () => thumbstick,
    setVirtualTouch(active, originX, originY, currentX, currentY) {
      thumbstick = active
        ? { active: true, pointerId: 999, originX, originY, currentX, currentY }
        : INITIAL_TOUCH_THUMBSTICK;
      if (active) {
        lastSource = 'touch';
      }
    },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onGlobalPointerDown, { capture: true });
      window.removeEventListener('touchstart', onGlobalFirstGesture, { capture: true });
      viewportEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('pointerup', onPointerRelease);
      window.removeEventListener('pointercancel', onPointerRelease);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', restoreAfterInterrupt);
    },
  };
}
