import {
  DISPLAY_CONTRACT,
  FPS_CAP_LIST,
  INPUT_CONTRACT,
  computeIntegerBackingScale,
  fpsCapToFrameMs,
  type FpsCap,
  type InputSnapshot,
  type Point2D,
} from './contracts/index.ts';
import { createEmptyLoadedAtlas, loadRuntimeAtlas, type LoadedAtlas } from './assets/atlas.ts';
import { createAudioStub } from './audio/audioStub.ts';
import { createInputManager } from './input/inputManager.ts';
import { renderFrame } from './render/renderer.ts';
import {
  applyPerkChoice,
  applyPlaytestCommand,
  createInitialState,
  createSeededRng,
  dismissChestReveal,
  getHeroById,
  startRun,
  stepSim,
  type HeroId,
  type PlaytestCommand,
  type SimState,
} from './sim/index.ts';
import { createOverlayController } from './ui/overlays.ts';
import { createPlaytestDrawer } from './ui/PlaytestDrawer.ts';

const rawViewport = document.getElementById('viewport');
const rawCanvas = document.getElementById('game-canvas');
const stickEl = document.getElementById('touch-stick');
const stickKnobEl = document.getElementById('touch-stick-knob');
const portraitGuideEl = document.getElementById('portrait-guide');
const portraitHeroTag = document.getElementById('portrait-hero-tag');
const btnPortraitPause = document.getElementById('btn-portrait-pause');
const btnPortraitTools = document.getElementById('btn-portrait-tools');

if (!(rawViewport instanceof HTMLElement) || !(rawCanvas instanceof HTMLCanvasElement)) {
  throw new Error('Missing #viewport or #game-canvas boot mount elements.');
}
const viewportEl: HTMLElement = rawViewport;
const canvasElement: HTMLCanvasElement = rawCanvas;

const rawContext = canvasElement.getContext('2d', { alpha: false });
if (!rawContext) {
  throw new Error('Unable to acquire 2D canvas rendering context.');
}
const context: CanvasRenderingContext2D = rawContext;

let atlas: LoadedAtlas = createEmptyLoadedAtlas();
let rng = createSeededRng(20261210);
let state: SimState = createInitialState('lantern_knight', rng.seed);
let backingScale = 1;
let fpsCapIndex = FPS_CAP_LIST.indexOf(DISPLAY_CONTRACT.defaultFpsCap);
if (fpsCapIndex < 0) fpsCapIndex = 1;

let accumulatorSec = 0;
let lastRafMs = performance.now();
let lastRenderMs = lastRafMs;
let titleDriftSec = 0;

// Telemetry rolling window
let telemetryTimerSec = 0;
let framesInWindow = 0;
let ticksInWindow = 0;
let measuredRenderFps = 60;
let measuredSimHz = 60;
let lastPolledInput: InputSnapshot | null = null;

const audio = createAudioStub();

function currentFpsCap(): FpsCap {
  return FPS_CAP_LIST[fpsCapIndex] ?? DISPLAY_CONTRACT.defaultFpsCap;
}

function resizeCanvas(): void {
  const vw = Math.max(1, viewportEl.clientWidth);
  const vh = Math.max(1, viewportEl.clientHeight);
  const portraitMode = vh > vw * 1.25;
  const availH = portraitMode && state.mode !== 'title' ? Math.floor(vh * 0.52) : vh;

  backingScale = computeIntegerBackingScale(vw, availH, window.devicePixelRatio || 1);
  canvasElement.width = DISPLAY_CONTRACT.logicalWidth * backingScale;
  canvasElement.height = DISPLAY_CONTRACT.logicalHeight * backingScale;

  const fit = Math.min(vw / DISPLAY_CONTRACT.logicalWidth, availH / DISPLAY_CONTRACT.logicalHeight);
  canvasElement.style.width = `${Math.max(1, Math.floor(DISPLAY_CONTRACT.logicalWidth * fit))}px`;
  canvasElement.style.height = `${Math.max(1, Math.floor(DISPLAY_CONTRACT.logicalHeight * fit))}px`;

  context.setTransform(backingScale, 0, 0, backingScale, 0, 0);
  context.imageSmoothingEnabled = DISPLAY_CONTRACT.imageSmoothingEnabled;
  viewportEl.classList.toggle('is-playing', state.mode !== 'title');
}

function launchHeroRun(heroId: HeroId, seed?: number): void {
  const nextSeed = seed ?? ((state.seed + 7919) >>> 0);
  rng = createSeededRng(nextSeed);
  state = startRun(heroId, rng);
  accumulatorSec = 0;
  if (portraitHeroTag) {
    portraitHeroTag.textContent = `${getHeroById(heroId).name.toUpperCase()} · 480X270`;
  }
  resizeCanvas();
  inputManager.restoreAfterInterrupt();
  overlays.sync(state, atlas);
}

function togglePause(): void {
  if (state.mode === 'playing') {
    state.mode = 'paused';
    overlays.sync(state, atlas);
  } else if (state.mode === 'paused') {
    state.mode = 'playing';
    accumulatorSec = 0;
    inputManager.restoreAfterInterrupt();
    overlays.sync(state, atlas);
  } else if (state.mode === 'chest') {
    dismissChestReveal(state, rng);
    inputManager.restoreAfterInterrupt();
    overlays.sync(state, atlas);
  }
}

const drawer = createPlaytestDrawer(document.body, {
  onCommand(cmd: PlaytestCommand) {
    applyPlaytestCommand(state, cmd, rng);
    audio.playCues(state.audioCues);
    overlays.sync(state, atlas);
    pushDrawerTelemetry();
  },
  onCycleFpsCap() {
    fpsCapIndex = (fpsCapIndex + 1) % FPS_CAP_LIST.length;
    pushDrawerTelemetry();
  },
  onClose() {
    // Mandatory post-F9-close guardrail: restore live mouse/touch/keyboard immediately on frame 1
    inputManager.restoreAfterInterrupt();
    lastPolledInput = inputManager.poll();
  },
});

const overlays = createOverlayController(document.body, {
  onSelectHero(heroId) {
    state.heroId = heroId;
  },
  onStartRun(heroId) {
    launchHeroRun(heroId);
  },
  onChoosePerk(index) {
    if (applyPerkChoice(state, index, rng)) {
      inputManager.restoreAfterInterrupt();
      overlays.sync(state, atlas);
    }
  },
  onDismissChest() {
    if (dismissChestReveal(state, rng)) {
      inputManager.restoreAfterInterrupt();
      overlays.sync(state, atlas);
    }
  },
  onResume() {
    if (state.mode === 'paused') {
      state.mode = 'playing';
      accumulatorSec = 0;
      inputManager.restoreAfterInterrupt();
      overlays.sync(state, atlas);
    }
  },
  onReturnTitle() {
    state = createInitialState(overlays.getSelectedHero(), rng.seed);
    resizeCanvas();
    overlays.sync(state, atlas);
  },
  onOpenDrawer() {
    drawer.setOpen(true);
    pushDrawerTelemetry();
  },
});

const inputManager = createInputManager(viewportEl, canvasElement, {
  isGameplayActive: () => state.mode === 'playing',
  isOverlayTarget: (target) =>
    drawer.containsTarget(target) ||
    overlays.containsTarget(target) ||
    (target instanceof HTMLElement && target.closest('.portrait-deck-bar') !== null),
  onTogglePause: togglePause,
  onToggleDrawer: () => {
    const nowOpen = drawer.toggle();
    if (nowOpen) {
      pushDrawerTelemetry();
    }
  },
  onMenuNav: (action) => {
    overlays.handleNav(action, state);
    overlays.sync(state, atlas);
  },
  onFirstGesture: () => {
    audio.unlock();
  },
});

btnPortraitPause?.addEventListener('click', () => {
  audio.unlock();
  togglePause();
});
btnPortraitTools?.addEventListener('click', () => {
  audio.unlock();
  const opened = drawer.toggle();
  if (opened) pushDrawerTelemetry();
});

function syncTouchStickVisual(): void {
  if (!stickEl || !stickKnobEl) return;
  const stick = inputManager.getThumbstick();
  const visible = stick.active && state.mode === 'playing';
  stickEl.classList.toggle('is-active', visible);
  if (portraitGuideEl) {
    portraitGuideEl.style.opacity = visible ? '0' : '0.55';
  }
  if (!visible) return;
  stickEl.style.left = `${Math.round(stick.originX)}px`;
  stickEl.style.top = `${Math.round(stick.originY)}px`;
  const dx = stick.currentX - stick.originX;
  const dy = stick.currentY - stick.originY;
  const maxR = INPUT_CONTRACT.touch.outerRadiusCssPx - INPUT_CONTRACT.touch.knobRadiusCssPx * 0.45;
  const dist = Math.hypot(dx, dy);
  const scale = dist > maxR && dist > 0 ? maxR / dist : 1;
  stickKnobEl.style.transform = `translate(${Math.round(dx * scale)}px, ${Math.round(dy * scale)}px)`;
}

function pushDrawerTelemetry(): void {
  drawer.update({
    renderFps: measuredRenderFps,
    simHz: measuredSimHz,
    enemies: state.enemies.length,
    gems: state.gems.length,
    inputMode: inputManager.getSource(),
    godMode: state.godMode,
    fpsCap: currentFpsCap(),
    minute: Math.floor(state.elapsedSec / 60),
    tick: state.tick,
    stateHash: state.lastStateHash,
  });
}

function stepFixed(dtSec: number, countForTelemetry = true): void {
  lastPolledInput = inputManager.poll();
  stepSim(state, lastPolledInput, dtSec, rng);
  if (state.audioCues.length > 0) {
    audio.playCues(state.audioCues);
  }
  if (countForTelemetry) {
    ticksInWindow += 1;
  }
}

function frame(nowMs: number): void {
  const rawDeltaSec = Math.max(0, (nowMs - lastRafMs) / 1000);
  lastRafMs = nowMs;
  const deltaSec = Math.min(DISPLAY_CONTRACT.maxFrameDeltaSec, rawDeltaSec);

  if (state.mode === 'title') {
    titleDriftSec += deltaSec;
  }

  accumulatorSec += deltaSec;
  while (accumulatorSec >= DISPLAY_CONTRACT.fixedTickDtSec) {
    stepFixed(DISPLAY_CONTRACT.fixedTickDtSec);
    accumulatorSec -= DISPLAY_CONTRACT.fixedTickDtSec;
  }

  const minFrameMs = fpsCapToFrameMs(currentFpsCap());
  const shouldRender = minFrameMs <= 0 || nowMs - lastRenderMs >= minFrameMs - 0.5;
  if (shouldRender) {
    lastRenderMs = nowMs;
    context.setTransform(backingScale, 0, 0, backingScale, 0, 0);
    renderFrame(context, atlas, state, accumulatorSec / DISPLAY_CONTRACT.fixedTickDtSec, titleDriftSec);
    overlays.sync(state, atlas);
    syncTouchStickVisual();
    framesInWindow += 1;
  }

  telemetryTimerSec += rawDeltaSec;
  if (telemetryTimerSec >= 0.35) {
    measuredRenderFps = framesInWindow / telemetryTimerSec;
    measuredSimHz = ticksInWindow / telemetryTimerSec;
    framesInWindow = 0;
    ticksInWindow = 0;
    telemetryTimerSec = 0;
    pushDrawerTelemetry();
  }

  window.requestAnimationFrame(frame);
}

interface KrunkedDebugBridge {
  getSnapshot: () => {
    mode: SimState['mode'];
    tick: number;
    elapsedSec: number;
    heroId: HeroId;
    hash: string;
    player: {
      x: number;
      y: number;
      vx: number;
      vy: number;
      hp: number;
      maxHp: number;
      level: number;
      xp: number;
      xpToNext: number;
      faceRight: boolean;
      facingX: number;
      facingY: number;
      weapons: { weaponId: string; level: number; evolvedId: string | null }[];
      passives: { passiveId: string; level: number }[];
    };
    enemies: number;
    gems: number;
    chests: number;
    projectiles: number;
    damageNumbers: number;
    kills: number;
    gold: number;
    godMode: boolean;
    drawerOpen: boolean;
    fpsCap: FpsCap;
    renderFps: number;
    simHz: number;
    inputMode: string;
    mouseLogical: Point2D | null;
    lastInputSource: string;
    atlasReady: boolean;
    spriteCount: number;
    audioUnlocked: boolean;
  };
  selectHero: (heroId: HeroId) => void;
  startRun: (heroId: HeroId, seed?: number) => void;
  toggleDrawer: (open?: boolean) => boolean;
  setPaused: (paused: boolean) => void;
  command: (cmd: PlaytestCommand) => void;
  choosePerk: (index: number) => boolean;
  dismissChest: () => boolean;
  stepTicks: (count: number) => void;
  setVirtualTouch: (active: boolean, ox: number, oy: number, cx: number, cy: number) => void;
  grantWeapon: (weaponId: SimState['player']['weapons'][number]['weaponId'], level?: number) => void;
}

const debugBridge: KrunkedDebugBridge = {
  getSnapshot() {
    return {
      mode: state.mode,
      tick: state.tick,
      elapsedSec: state.elapsedSec,
      heroId: state.heroId,
      hash: state.lastStateHash,
      player: {
        x: state.player.x,
        y: state.player.y,
        vx: state.player.vx,
        vy: state.player.vy,
        hp: state.player.hp,
        maxHp: state.player.maxHp,
        level: state.player.level,
        xp: state.player.xp,
        xpToNext: state.player.xpToNext,
        faceRight: state.player.faceRight,
        facingX: state.player.facingX,
        facingY: state.player.facingY,
        weapons: state.player.weapons.map((w) => ({ weaponId: w.weaponId, level: w.level, evolvedId: w.evolvedId })),
        passives: state.player.passives.map((p) => ({ passiveId: p.passiveId, level: p.level })),
      },
      enemies: state.enemies.length,
      gems: state.gems.length,
      chests: state.chests.length,
      projectiles: state.projectiles.length,
      damageNumbers: state.damageNumbers.length,
      kills: state.kills,
      gold: state.gold,
      godMode: state.godMode,
      drawerOpen: drawer.isOpen(),
      fpsCap: currentFpsCap(),
      renderFps: Math.round(measuredRenderFps),
      simHz: Math.round(measuredSimHz),
      inputMode: inputManager.getSource(),
      mouseLogical: inputManager.getMouseLogical(),
      lastInputSource: lastPolledInput?.source ?? 'none',
      atlasReady: atlas.ready,
      spriteCount: atlas.spriteCount,
      audioUnlocked: audio.isUnlocked(),
    };
  },
  selectHero(heroId) {
    overlays.setSelectedHero(heroId);
    state.heroId = heroId;
    overlays.sync(state, atlas);
  },
  startRun(heroId, seed) {
    overlays.setSelectedHero(heroId);
    launchHeroRun(heroId, seed);
  },
  toggleDrawer(open) {
    const next = open === undefined ? drawer.toggle() : (drawer.setOpen(open), drawer.isOpen());
    if (next) pushDrawerTelemetry();
    return next;
  },
  setPaused(paused) {
    if (paused && state.mode === 'playing') {
      state.mode = 'paused';
      overlays.sync(state, atlas);
    } else if (!paused && state.mode === 'paused') {
      state.mode = 'playing';
      accumulatorSec = 0;
      inputManager.restoreAfterInterrupt();
      overlays.sync(state, atlas);
    }
  },
  command(cmd) {
    applyPlaytestCommand(state, cmd, rng);
    overlays.sync(state, atlas);
    pushDrawerTelemetry();
  },
  choosePerk(index) {
    const ok = applyPerkChoice(state, index, rng);
    if (ok) {
      inputManager.restoreAfterInterrupt();
      overlays.sync(state, atlas);
    }
    return ok;
  },
  dismissChest() {
    const ok = dismissChestReveal(state, rng);
    if (ok) {
      inputManager.restoreAfterInterrupt();
      overlays.sync(state, atlas);
    }
    return ok;
  },
  stepTicks(count) {
    const steps = Math.max(0, Math.min(6000, Math.floor(count)));
    for (let i = 0; i < steps; i += 1) {
      stepFixed(DISPLAY_CONTRACT.fixedTickDtSec, false);
    }
    context.setTransform(backingScale, 0, 0, backingScale, 0, 0);
    renderFrame(context, atlas, state, 0, titleDriftSec);
    overlays.sync(state, atlas);
    syncTouchStickVisual();
    pushDrawerTelemetry();
  },
  setVirtualTouch(active, ox, oy, cx, cy) {
    inputManager.setVirtualTouch(active, ox, oy, cx, cy);
    syncTouchStickVisual();
  },
  grantWeapon(weaponId, level = 1) {
    const existing = state.player.weapons.find((w) => w.weaponId === weaponId);
    if (existing) {
      existing.level = Math.max(1, Math.min(8, level));
      existing.cooldownSec = 0.02;
    } else {
      state.player.weapons.push({
        weaponId,
        level: Math.max(1, Math.min(8, level)),
        evolvedId: null,
        cooldownSec: 0.02,
        pendingRepeats: 0,
        repeatTimerSec: 0,
        orbitPhase: 0,
        orbitActiveSec: 0,
      });
    }
  },
};

(window as Window & { __KRUNKED_DEBUG__?: KrunkedDebugBridge }).__KRUNKED_DEBUG__ = debugBridge;

window.addEventListener('resize', resizeCanvas);
resizeCanvas();
overlays.sync(state, atlas);

void loadRuntimeAtlas('./art')
  .then((loaded) => {
    atlas = loaded;
    overlays.sync(state, atlas);
  })
  .catch((err) => {
    console.error('[atlas] failed to load runtime atlas:', err);
  });

window.requestAnimationFrame(frame);
