import {
  DISPLAY_CONTRACT,
  FPS_CAP_LIST,
  INPUT_CONTRACT,
  fpsCapToFrameMs,
  type FpsCap,
  type InputSnapshot,
  type PassiveId,
  type Point2D,
  type WeaponId,
} from './contracts/index.ts';
import { createEmptyLoadedAtlas, loadRuntimeAtlas, type LoadedAtlas } from './assets/atlas.ts';
import { createBrowserAudio, type AudioDebugInfo } from './audio/audioEngine.ts';
import { createInputManager } from './input/inputManager.ts';
import { renderFrame, type RenderInterpolationSnapshot } from './render/renderer.ts';
import { computeAdaptiveViewport, type AdaptiveViewportMetrics, type SafeAreaInsetsCss } from './render/viewport.ts';
import {
  applyPerkChoice,
  applyPlaytestCommand,
  applyShrineBlessingChoice,
  bankCompletedRun,
  createInitialState,
  createSeededRng,
  dismissChestReveal,
  grantMetaGold,
  grantPassiveToPlayer,
  grantWeaponToPlayer,
  loadMetaVault,
  openChestReveal,
  purchaseArmoryUpgrade,
  refundAllArmoryUpgrades,
  readLatestMetaVault,
  rerollPerkOffers,
  commitMetaVault,
  META_VAULT_STORAGE_KEY,
  setSimViewport,
  setTitleBiome,
  startRun,
  stepSim,
  type ArmoryUpgradeId,
  type BiomeId,
  type GameMode,
  type HeroId,
  type MetaVault,
  type MetaVaultWriteError,
  type MetaVaultWriteResult,
  type MetaVaultStorage,
  type PlaytestCommand,
  type SimState,
  type SpikeWaveEventKind,
  type WaveDirectorPhase,
} from './sim/index.ts';
import { createAudioControlRow } from './ui/audioControls.ts';
import { createOverlayController } from './ui/overlays.ts';
import { createPlaytestDrawer } from './ui/PlaytestDrawer.ts';
import { installPixelTypeface } from './ui/pixelTypeface.ts';
import { buildQaFullState, type QaButtonSnapshot, type QaFullStateSnapshot } from './ui/qaState.ts';
import { installChrome } from './ui/uiChrome.ts';

installPixelTypeface();
installChrome();

const rawViewport = document.getElementById('viewport');
const rawCanvas = document.getElementById('game-canvas');
const stickEl = document.getElementById('touch-stick');
const stickKnobEl = document.getElementById('touch-stick-knob');
const hudActionsEl = document.getElementById('hud-top-actions');
const btnHudPause = document.getElementById('btn-hud-pause');
const btnHudTools = document.getElementById('btn-hud-tools');
const btnHudAudio = document.getElementById('btn-hud-audio');
const hudAudioPopoverEl = document.getElementById('hud-audio-popover');
const safeProbeEl = document.getElementById('safe-area-probe');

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
let state: SimState = createInitialState('lantern_knight', rng.seed, 'ashwood_courtyard');
let viewport: AdaptiveViewportMetrics = computeAdaptiveViewport(window.innerWidth || 1280, window.innerHeight || 720, window.devicePixelRatio || 1);

function resolveMetaStorage(): MetaVaultStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const metaStorage = resolveMetaStorage();
let metaVault: MetaVault = loadMetaVault(metaStorage);
let runBanked = false;

/** Re-reads the latest persisted vault (another tab may have banked or spent Gold since boot). */
function refreshMetaVault(): MetaVault {
  metaVault = readLatestMetaVault(metaStorage, metaVault);
  return metaVault;
}

type VaultWriteAction = 'bank' | 'buy' | 'refund' | 'gold';

const VAULT_WRITE_ACTION_TEXT: Readonly<Record<VaultWriteAction, string>> = {
  bank: 'RUN GOLD NOT BANKED',
  buy: 'UPGRADE NOT SAVED',
  refund: 'REFUND NOT SAVED',
  gold: 'GOLD NOT SAVED',
};

const VAULT_WRITE_ERROR_TEXT: Readonly<Record<MetaVaultWriteError, string>> = {
  quota_exceeded: 'STORAGE FULL',
  storage_blocked: 'STORAGE BLOCKED',
  write_failed: 'SAVE FAILED',
  storage_unavailable: 'NO SAVE SLOT',
};

let sessionOnlyNoticeShown = false;

/**
 * Applies a vault delta on top of the latest persisted vault so concurrent tabs never overwrite each other.
 * A rejected localStorage write is rolled back to the persisted vault and surfaced as a non-blocking notice;
 * with no storage at all the change lives for this session only (announced once).
 */
function commitMeta(action: VaultWriteAction, mutate: (latest: MetaVault) => MetaVault): MetaVaultWriteResult {
  const result = commitMetaVault(metaStorage, metaVault, mutate);
  metaVault = result.vault;
  if (!result.ok && result.error) {
    if (result.error === 'storage_unavailable') {
      if (!sessionOnlyNoticeShown) {
        sessionOnlyNoticeShown = true;
        overlays.showNotice('NO SAVE SLOT - PROGRESS LASTS THIS SESSION');
      }
    } else {
      overlays.showNotice(`${VAULT_WRITE_ERROR_TEXT[result.error]} - ${VAULT_WRITE_ACTION_TEXT[action]}`);
    }
  }
  return result;
}

/** True when the vault change actually took effect (durably saved, or session-only because storage is absent). */
function vaultChangeApplied(result: MetaVaultWriteResult): boolean {
  return result.ok || result.error === 'storage_unavailable';
}

window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === META_VAULT_STORAGE_KEY) {
    refreshMetaVault();
    overlays.sync(state, atlas);
  }
});

function bankCompletedRunIfNeeded(): void {
  if (runBanked || (state.mode !== 'gameover' && state.mode !== 'victory')) {
    return;
  }
  runBanked = true;
  const summary = {
    goldEarned: state.gold,
    elapsedSec: state.elapsedSec,
    kills: state.kills,
    biomeId: state.biomeId,
    victory: state.mode === 'victory',
  } as const;
  commitMeta('bank', (latest) => bankCompletedRun(latest, summary));
}

function buyArmoryUpgradeLatest(upgradeId: ArmoryUpgradeId): boolean {
  let purchased = false;
  const result = commitMeta('buy', (latest) => {
    const res = purchaseArmoryUpgrade(latest, upgradeId);
    purchased = res.purchased;
    return res.vault;
  });
  return purchased && vaultChangeApplied(result);
}

function refundArmoryLatest(): number {
  let refundedGold = 0;
  const result = commitMeta('refund', (latest) => {
    const res = refundAllArmoryUpgrades(latest);
    refundedGold = res.refundedGold;
    return res.vault;
  });
  return vaultChangeApplied(result) ? refundedGold : 0;
}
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
let inputPollCount = 0;
let renderFrameCount = 0;
let consoleErrorCount = 0;
let lastSafeKey = '';

// Track runtime console/page errors cleanly for read-only window.__KRUNKED_QA__ telemetry.
const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]): void => {
  consoleErrorCount += 1;
  originalConsoleError(...args);
};
window.addEventListener('error', () => {
  consoleErrorCount += 1;
});
window.addEventListener('unhandledrejection', () => {
  consoleErrorCount += 1;
});
let lastRenderSnapshot: RenderInterpolationSnapshot = {
  tick: 0,
  alpha: 0,
  backingScale: viewport.backingScale,
  player: { x: 0, y: 0, backingX: 0, backingY: 0, screenX: 0, screenY: 0 },
  camera: { x: 0, y: 0, backingX: 0, backingY: 0 },
  projectiles: [],
};

const audio = createBrowserAudio();
const audioControlCallbacks = {
  onToggleMute: () => audio.toggleMuted(),
  onCycleMusic: () => audio.cycleMusic(),
  onCycleSfx: () => audio.cycleSfx(),
};
const pauseAudioRow = createAudioControlRow(audioControlCallbacks);
const hudAudioRow = createAudioControlRow(audioControlCallbacks);
hudAudioPopoverEl?.append(hudAudioRow.element);

function syncAudioControls(): void {
  const settings = audio.getSettings();
  pauseAudioRow.update(settings);
  hudAudioRow.update(settings);
  const silent = settings.muted || (settings.music <= 0 && settings.sfx <= 0);
  btnHudAudio?.classList.toggle('is-off', silent);
}

function isBossActive(): boolean {
  for (let i = 0; i < state.enemies.length; i += 1) {
    const enemy = state.enemies[i]!;
    if (enemy.category === 'boss' && enemy.hp > 0) return true;
  }
  return false;
}

/** Plays the cues a menu action emits outside the fixed tick (which clears the queue as it starts). */
function withCues<T>(action: () => T): T {
  state.audioCues = [];
  const result = action();
  audio.playCues(state.audioCues);
  state.audioCues = [];
  return result;
}

const HUD_AUDIO_IDLE_MS = 4000;
let hudAudioCloseTimer = 0;

function setHudAudioOpen(open: boolean): void {
  if (!hudAudioPopoverEl) return;
  hudAudioPopoverEl.hidden = !open;
  btnHudAudio?.setAttribute('aria-expanded', open ? 'true' : 'false');
  window.clearTimeout(hudAudioCloseTimer);
  if (open) hudAudioCloseTimer = window.setTimeout(() => setHudAudioOpen(false), HUD_AUDIO_IDLE_MS);
}

function currentFpsCap(): FpsCap {
  return FPS_CAP_LIST[fpsCapIndex] ?? DISPLAY_CONTRACT.defaultFpsCap;
}

function readSafeAreaInsetsCss(): SafeAreaInsetsCss {
  if (!safeProbeEl) {
    return {};
  }
  const style = window.getComputedStyle(safeProbeEl);
  return {
    top: Number.parseFloat(style.paddingTop) || 0,
    right: Number.parseFloat(style.paddingRight) || 0,
    bottom: Number.parseFloat(style.paddingBottom) || 0,
    left: Number.parseFloat(style.paddingLeft) || 0,
  };
}

function syncHudActionButtons(): void {
  if (!hudActionsEl) return;
  const visible = state.mode === 'playing';
  hudActionsEl.classList.toggle('is-visible', visible);
  if (!visible && hudAudioPopoverEl && !hudAudioPopoverEl.hidden) setHudAudioOpen(false);
  hudActionsEl.setAttribute('aria-hidden', visible ? 'false' : 'true');
}

/** Any touch digitizer (phones, tablets, Tesla, touch laptops) earns thumb-sized HUD buttons. */
const touchQuery = window.matchMedia('(any-pointer: coarse)');

function placeHudButtons(): void {
  if (!hudActionsEl) return;
  const { widthCss, heightCss, gapCss, topCss, rightCss, pixelCss, frameCss } = viewport.hudButtons;
  const vars = { w: widthCss, h: heightCss, gap: gapCss, top: topCss, right: rightCss, px: pixelCss, frame: frameCss };
  for (const [name, value] of Object.entries(vars)) hudActionsEl.style.setProperty(`--hud-${name}`, `${value}px`);
}

function resizeCanvas(): void {
  const vw = Math.max(1, viewportEl.clientWidth || window.innerWidth);
  const vh = Math.max(1, viewportEl.clientHeight || window.innerHeight);
  const insets = readSafeAreaInsetsCss();
  lastSafeKey = `${insets.top ?? 0}:${insets.right ?? 0}:${insets.bottom ?? 0}:${insets.left ?? 0}:${vw}:${vh}:${window.devicePixelRatio || 1}`;
  viewport = computeAdaptiveViewport(vw, vh, window.devicePixelRatio || 1, insets, touchQuery.matches);
  setSimViewport(state, viewport.logicalWidth, viewport.logicalHeight);

  canvasElement.width = viewport.logicalWidth * viewport.backingScale;
  canvasElement.height = viewport.logicalHeight * viewport.backingScale;
  canvasElement.style.width = `${viewport.cssWidth}px`;
  canvasElement.style.height = `${viewport.cssHeight}px`;

  context.setTransform(viewport.backingScale, 0, 0, viewport.backingScale, 0, 0);
  context.imageSmoothingEnabled = DISPLAY_CONTRACT.imageSmoothingEnabled;
  viewportEl.classList.toggle('is-playing', state.mode !== 'title');
  viewportEl.classList.toggle('is-portrait', viewport.isPortrait);
  placeHudButtons();
  syncHudActionButtons();
}

function launchHeroRun(heroId: HeroId, biomeId?: BiomeId, seed?: number): void {
  const chosenBiome = biomeId ?? overlays.getSelectedBiome();
  const nextSeed = seed ?? ((state.seed + 7919) >>> 0);
  rng = createSeededRng(nextSeed);
  runBanked = false;
  overlays.setArmoryOpen(false);
  state = startRun(heroId, rng, chosenBiome, viewport.logicalWidth, viewport.logicalHeight, refreshMetaVault().ranks);
  overlays.setSelectedHero(heroId);
  overlays.setSelectedBiome(chosenBiome);
  accumulatorSec = 0;
  resizeCanvas();
  inputManager.restoreAfterInterrupt();
  overlays.sync(state, atlas);
}

function togglePause(): void {
  if (overlays.isArmoryOpen()) {
    overlays.setArmoryOpen(false);
    audio.playSfx('ui_back');
    return;
  }
  if (state.mode === 'playing') {
    state.mode = 'paused';
    syncHudActionButtons();
    overlays.sync(state, atlas);
  } else if (state.mode === 'paused') {
    state.mode = 'playing';
    accumulatorSec = 0;
    inputManager.restoreAfterInterrupt();
    lastPolledInput = inputManager.poll();
    syncHudActionButtons();
    overlays.sync(state, atlas);
  } else if (state.mode === 'chest') {
    withCues(() => dismissChestReveal(state, rng));
    inputManager.restoreAfterInterrupt();
    lastPolledInput = inputManager.poll();
    syncHudActionButtons();
    overlays.sync(state, atlas);
  }
}

const drawer = createPlaytestDrawer(document.body, {
  onCommand(cmd: PlaytestCommand) {
    withCues(() => applyPlaytestCommand(state, cmd, rng));
    if (cmd.type === 'switch_biome') {
      overlays.setSelectedBiome(cmd.biomeId);
    }
    bankCompletedRunIfNeeded();
    syncHudActionButtons();
    overlays.sync(state, atlas);
    pushDrawerTelemetry();
  },
  onAddMetaGold(amount: number) {
    const inLiveRun = !runBanked && state.mode !== 'title' && state.mode !== 'gameover' && state.mode !== 'victory';
    if (inLiveRun) {
      // Live run: credit run gold only; it is banked exactly once when the run ends.
      withCues(() => applyPlaytestCommand(state, { type: 'add_gold', amount }, rng));
    } else {
      commitMeta('gold', (latest) => grantMetaGold(latest, amount));
    }
    audio.playSfx('ui_armory_buy');
    syncHudActionButtons();
    overlays.sync(state, atlas);
    pushDrawerTelemetry();
  },
  onCycleFpsCap() {
    fpsCapIndex = (fpsCapIndex + 1) % FPS_CAP_LIST.length;
    pushDrawerTelemetry();
  },
  onToggleMute() {
    audio.toggleMuted();
  },
  onClose() {
    // Mandatory post-F9-close guardrail: restore live mouse/touch/keyboard immediately on frame 1
    inputManager.restoreAfterInterrupt();
    pollInputNow();
  },
});

const overlays = createOverlayController(document.body, {
  onSelectHero(heroId) {
    state.heroId = heroId;
  },
  onSelectBiome(biomeId) {
    setTitleBiome(state, biomeId);
  },
  onStartRun(heroId, biomeId) {
    launchHeroRun(heroId, biomeId);
  },
  onChoosePerk(index) {
    if (withCues(() => applyPerkChoice(state, index, rng))) {
      inputManager.restoreAfterInterrupt();
      if (state.mode === 'playing') lastPolledInput = inputManager.poll();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
  },
  onRerollPerks() {
    const ok = rerollPerkOffers(state, rng);
    if (ok) {
      audio.playSfx('ui_reroll');
      overlays.sync(state, atlas);
    }
    return ok;
  },
  onChooseShrineBlessing(index) {
    if (withCues(() => applyShrineBlessingChoice(state, index, rng))) {
      inputManager.restoreAfterInterrupt();
      if (state.mode === 'playing') lastPolledInput = inputManager.poll();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
  },
  onDismissChest() {
    if (withCues(() => dismissChestReveal(state, rng))) {
      inputManager.restoreAfterInterrupt();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
  },
  onResume() {
    if (state.mode === 'paused') {
      state.mode = 'playing';
      accumulatorSec = 0;
      inputManager.restoreAfterInterrupt();
      lastPolledInput = inputManager.poll();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
  },
  onReturnTitle() {
    overlays.setArmoryOpen(false);
    runBanked = false;
    state = createInitialState(overlays.getSelectedHero(), rng.seed, overlays.getSelectedBiome(), refreshMetaVault().ranks);
    resizeCanvas();
    overlays.sync(state, atlas);
  },
  onOpenDrawer() {
    drawer.setOpen(true);
    pushDrawerTelemetry();
  },
  getMetaVault: () => metaVault,
  onBuyArmoryUpgrade(upgradeId: ArmoryUpgradeId) {
    if (buyArmoryUpgradeLatest(upgradeId)) {
      audio.playSfx('ui_armory_buy');
      return true;
    }
    return false;
  },
  onRefundArmory() {
    if (refundArmoryLatest() > 0) {
      audio.playSfx('ui_armory_refund');
      return true;
    }
    return false;
  },
  audioControls: pauseAudioRow.element,
});

audio.onSettingsChange(() => {
  syncAudioControls();
  // Audible confirmation, at the new level, for every unmute and level tap
  audio.playSfx('ui_select');
  pushDrawerTelemetry();
});
syncAudioControls();

const inputManager = createInputManager(viewportEl, canvasElement, {
  isGameplayActive: () => state.mode === 'playing',
  isOverlayTarget: (target) =>
    drawer.containsTarget(target) ||
    overlays.containsTarget(target) ||
    (target instanceof HTMLElement && target.closest('#hud-top-actions') !== null),
  getLogicalSize: () => ({ width: viewport.logicalWidth, height: viewport.logicalHeight }),
  onTogglePause: togglePause,
  onToggleDrawer: () => {
    const nowOpen = drawer.toggle();
    if (nowOpen) {
      pushDrawerTelemetry();
    }
  },
  onMenuNav: (action) => {
    const moved = action === 'left' || action === 'right' || action === 'up' || action === 'down';
    if (action !== 'reroll') {
      audio.playSfx(moved ? 'ui_hover' : action === 'cancel' ? 'ui_back' : 'ui_select');
    }
    overlays.handleNav(action, state);
    syncHudActionButtons();
    overlays.sync(state, atlas);
  },
  onFirstGesture: () => {
    audio.unlock();
  },
});

btnHudPause?.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
});
btnHudTools?.addEventListener('pointerdown', (event) => {
  event.stopPropagation();
});
btnHudPause?.addEventListener('click', (event) => {
  event.stopPropagation();
  audio.unlock();
  togglePause();
  btnHudPause.blur();
});
btnHudTools?.addEventListener('click', (event) => {
  event.stopPropagation();
  audio.unlock();
  const opened = drawer.toggle();
  if (opened) pushDrawerTelemetry();
  btnHudTools.blur();
});

btnHudAudio?.addEventListener('click', (event) => {
  event.stopPropagation();
  setHudAudioOpen(hudAudioPopoverEl?.hidden ?? false);
  btnHudAudio.blur();
});
for (const el of [btnHudAudio, hudAudioPopoverEl]) {
  el?.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });
}
hudAudioPopoverEl?.addEventListener('click', () => {
  // Each tap restarts the idle countdown
  setHudAudioOpen(true);
});

// UI ticks for every menu, HUD, and drawer button. Hover is mouse-only: touch has no hover.
function buttonUnder(target: EventTarget | null): HTMLButtonElement | null {
  return target instanceof Element ? target.closest('button') : null;
}
document.addEventListener(
  'pointerover',
  (event) => {
    if (event.pointerType !== 'mouse') return;
    const button = buttonUnder(event.target);
    if (button && button !== buttonUnder(event.relatedTarget)) audio.playSfx('ui_hover');
  },
  { passive: true },
);
document.addEventListener(
  'click',
  (event) => {
    const btn = buttonUnder(event.target);
    if (!btn) return;
    if (btn.classList.contains('armory-card') || btn.id === 'btn-armory-refund' || btn.id === 'btn-reroll-perks') {
      return;
    }
    audio.playSfx('ui_select');
  },
  { capture: true, passive: true },
);

function syncTouchStickVisual(): void {
  if (!stickEl || !stickKnobEl) return;
  const stick = inputManager.getThumbstick();
  const visible = stick.active && state.mode === 'playing';
  stickEl.classList.toggle('is-active', visible);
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
    muted: audio.getSettings().muted,
    biomeId: state.biomeId,
    minute: Math.floor(state.elapsedSec / 60),
    tick: state.tick,
    stateHash: state.lastStateHash,
  });
}

function pollInputNow(): InputSnapshot {
  inputPollCount += 1;
  lastPolledInput = inputManager.poll();
  return lastPolledInput;
}

function stepFixed(dtSec: number, countForTelemetry = true, prePolled?: InputSnapshot): void {
  const input = prePolled ?? pollInputNow();
  stepSim(state, input, dtSec, rng);
  bankCompletedRunIfNeeded();
  if (state.audioCues.length > 0) {
    audio.playCues(state.audioCues);
  }
  if (countForTelemetry) {
    ticksInWindow += 1;
  }
}

function checkSafeAreaDrift(): void {
  const vw = Math.max(1, viewportEl.clientWidth || window.innerWidth);
  const vh = Math.max(1, viewportEl.clientHeight || window.innerHeight);
  const insets = readSafeAreaInsetsCss();
  const nextKey = `${insets.top ?? 0}:${insets.right ?? 0}:${insets.bottom ?? 0}:${insets.left ?? 0}:${vw}:${vh}:${window.devicePixelRatio || 1}`;
  if (nextKey !== lastSafeKey) {
    resizeCanvas();
  }
}

function renderWithAlpha(alpha: number): RenderInterpolationSnapshot {
  context.setTransform(viewport.backingScale, 0, 0, viewport.backingScale, 0, 0);
  lastRenderSnapshot = renderFrame(context, atlas, state, alpha, titleDriftSec, viewport);
  return lastRenderSnapshot;
}

function frame(nowMs: number): void {
  const rawDeltaSec = Math.max(0, (nowMs - lastRafMs) / 1000);
  lastRafMs = nowMs;
  const deltaSec = Math.min(DISPLAY_CONTRACT.maxFrameDeltaSec, rawDeltaSec);

  checkSafeAreaDrift();
  audio.syncScene(state.mode, state.biomeId, isBossActive());

  // Poll floating touch thumbstick, pointer, keyboard, and gamepad at full render rate (90/120/uncapped Hz)
  const freshInput = pollInputNow();
  syncTouchStickVisual();

  if (state.mode === 'title') {
    titleDriftSec += deltaSec;
  }

  accumulatorSec += deltaSec;
  let stepIndex = 0;
  while (accumulatorSec >= DISPLAY_CONTRACT.fixedTickDtSec) {
    stepFixed(DISPLAY_CONTRACT.fixedTickDtSec, true, stepIndex === 0 ? freshInput : undefined);
    accumulatorSec -= DISPLAY_CONTRACT.fixedTickDtSec;
    stepIndex += 1;
  }

  const minFrameMs = fpsCapToFrameMs(currentFpsCap());
  const elapsedRenderMs = nowMs - lastRenderMs;
  const shouldRender = minFrameMs <= 0 || elapsedRenderMs >= minFrameMs - 0.5;
  if (shouldRender) {
    lastRenderMs =
      minFrameMs > 0 && elapsedRenderMs <= 250
        ? nowMs - Math.max(0, Math.min(elapsedRenderMs - minFrameMs, minFrameMs * 0.5))
        : nowMs;
    renderWithAlpha(accumulatorSec / DISPLAY_CONTRACT.fixedTickDtSec);
    renderFrameCount += 1;
    syncHudActionButtons();
    overlays.sync(state, atlas);
    syncTouchStickVisual();
    framesInWindow += 1;
  }

  telemetryTimerSec += Math.min(0.25, rawDeltaSec);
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
    biomeId: BiomeId;
    viewport: AdaptiveViewportMetrics;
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
      shrineBlessings: Partial<Record<string, number>>;
    };
    shrines: { id: number; x: number; y: number; chargeRadius: number; chargeProgress: number; charging: boolean; ambushTriggered: boolean; spent: boolean }[];
    shrinesClaimed: number;
    waveDirector: {
      phase: WaveDirectorPhase;
      cycleIndex: number;
      phaseTimerSec: number;
      activeSpike: {
        kind: SpikeWaveEventKind;
        label: string;
        elapsedSec: number;
        durationSec: number;
        bannerTimerSec: number;
        salvosFired: number;
        salvoTotal: number;
      } | null;
    };
    groundHazards: {
      id: number;
      x: number;
      y: number;
      radius: number;
      windupSec: number;
      remainingWindupSec: number;
      detonated: boolean;
      detonateFlashSec: number;
      hitPlayer: boolean;
    }[];
    stats: { mightMul: number; areaMul: number; cooldownMul: number };
    bosses: { name: string; spriteKey: string; x: number; y: number; hp: number }[];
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
    inputPollCount: number;
    renderFrameCount: number;
    render: RenderInterpolationSnapshot;
    inputMode: string;
    mouseLogical: Point2D | null;
    lastInputSource: string;
    atlasReady: boolean;
    spriteCount: number;
    audioUnlocked: boolean;
    audio: AudioDebugInfo;
  };
  selectHero: (heroId: HeroId) => void;
  selectBiome: (biomeId: BiomeId) => void;
  startRun: (heroId: HeroId, seed?: number, biomeId?: BiomeId) => void;
  toggleDrawer: (open?: boolean) => boolean;
  setPaused: (paused: boolean) => void;
  command: (cmd: PlaytestCommand) => void;
  choosePerk: (index: number) => boolean;
  chooseShrineBlessing: (index: number) => boolean;
  openChestNow: (count?: 1 | 3 | 5) => void;
  dismissChest: () => boolean;
  positionBossNearPlayer: (offsetX: number, offsetY: number) => void;
  stepTicks: (count: number) => void;
  advanceRenderFrame: (deltaMs: number) => RenderInterpolationSnapshot;
  setFpsCap: (cap: FpsCap) => FpsCap;
  cycleFpsCap: () => FpsCap;
  setVirtualTouch: (active: boolean, ox: number, oy: number, cx: number, cy: number) => void;
  grantWeapon: (weaponId: WeaponId, level?: number) => void;
  grantPassive: (passiveId: PassiveId, level?: number) => void;
  openArmory: (open: boolean) => void;
  getMetaVault: () => MetaVault;
  grantMetaGold: (amount: number) => MetaVault;
  buyArmoryUpgrade: (upgradeId: ArmoryUpgradeId) => boolean;
  refundArmory: () => number;
  rerollPerks: () => boolean;
}

const debugBridge: KrunkedDebugBridge = {
  getSnapshot() {
    return {
      mode: state.mode,
      tick: state.tick,
      elapsedSec: state.elapsedSec,
      heroId: state.heroId,
      biomeId: state.biomeId,
      viewport,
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
        shrineBlessings: { ...state.player.shrineBlessings },
      },
      shrines: state.shrines.map((s) => ({
        id: s.id,
        x: s.x,
        y: s.y,
        chargeRadius: s.chargeRadius,
        chargeProgress: s.chargeProgress,
        charging: s.charging,
        ambushTriggered: s.ambushTriggered,
        spent: s.spent,
      })),
      shrinesClaimed: state.shrinesClaimed,
      waveDirector: {
        phase: state.wave.directorPhase,
        cycleIndex: state.wave.directorCycleIndex,
        phaseTimerSec: state.wave.directorPhaseTimerSec,
        activeSpike: state.wave.activeSpike
          ? {
              kind: state.wave.activeSpike.kind,
              label: state.wave.activeSpike.label,
              elapsedSec: state.wave.activeSpike.elapsedSec,
              durationSec: state.wave.activeSpike.durationSec,
              bannerTimerSec: state.wave.activeSpike.bannerTimerSec,
              salvosFired: state.wave.activeSpike.salvosFired,
              salvoTotal: state.wave.activeSpike.salvoTotal,
            }
          : null,
      },
      groundHazards: state.groundHazards.map((h) => ({
        id: h.id,
        x: h.x,
        y: h.y,
        radius: h.radius,
        windupSec: h.windupSec,
        remainingWindupSec: h.remainingWindupSec,
        detonated: h.detonated,
        detonateFlashSec: h.detonateFlashSec,
        hitPlayer: h.hitPlayer,
      })),
      stats: {
        mightMul: state.player.mightMul,
        areaMul: state.player.areaMul,
        cooldownMul: state.player.cooldownMul,
      },
      bosses: state.enemies
        .filter((e) => e.category === 'boss')
        .map((e) => ({ name: e.name, spriteKey: e.spriteKey, x: e.x, y: e.y, hp: e.hp })),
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
      inputPollCount,
      renderFrameCount,
      render: lastRenderSnapshot,
      inputMode: inputManager.getSource(),
      mouseLogical: inputManager.getMouseLogical(),
      lastInputSource: lastPolledInput?.source ?? 'none',
      atlasReady: atlas.ready,
      spriteCount: atlas.spriteCount,
      audioUnlocked: audio.isUnlocked(),
      audio: audio.getDebugInfo(),
    };
  },
  selectHero(heroId) {
    overlays.setSelectedHero(heroId);
    state.heroId = heroId;
    overlays.sync(state, atlas);
  },
  selectBiome(biomeId) {
    overlays.setSelectedBiome(biomeId);
    setTitleBiome(state, biomeId);
    overlays.sync(state, atlas);
  },
  startRun(heroId, seed, biomeId) {
    launchHeroRun(heroId, biomeId, seed);
  },
  toggleDrawer(open) {
    const next = open === undefined ? drawer.toggle() : (drawer.setOpen(open), drawer.isOpen());
    if (next) pushDrawerTelemetry();
    return next;
  },
  setPaused(paused) {
    if (paused && state.mode === 'playing') {
      state.mode = 'paused';
      syncHudActionButtons();
      overlays.sync(state, atlas);
    } else if (!paused && state.mode === 'paused') {
      state.mode = 'playing';
      accumulatorSec = 0;
      inputManager.restoreAfterInterrupt();
      pollInputNow();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
  },
  command(cmd) {
    withCues(() => applyPlaytestCommand(state, cmd, rng));
    if (cmd.type === 'switch_biome') {
      overlays.setSelectedBiome(cmd.biomeId);
    }
    syncHudActionButtons();
    overlays.sync(state, atlas);
    pushDrawerTelemetry();
  },
  choosePerk(index) {
    const ok = withCues(() => applyPerkChoice(state, index, rng));
    if (ok) {
      inputManager.restoreAfterInterrupt();
      if (state.mode === 'playing') lastPolledInput = inputManager.poll();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
    return ok;
  },
  chooseShrineBlessing(index) {
    const ok = withCues(() => applyShrineBlessingChoice(state, index, rng));
    if (ok) {
      inputManager.restoreAfterInterrupt();
      if (state.mode === 'playing') lastPolledInput = inputManager.poll();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
    return ok;
  },
  openChestNow(count = 3) {
    withCues(() => openChestReveal(state, 'standard_late', count, rng));
    syncHudActionButtons();
    overlays.sync(state, atlas);
  },
  dismissChest() {
    const ok = withCues(() => dismissChestReveal(state, rng));
    if (ok) {
      inputManager.restoreAfterInterrupt();
      syncHudActionButtons();
      overlays.sync(state, atlas);
    }
    return ok;
  },
  positionBossNearPlayer(offsetX, offsetY) {
    const boss = state.enemies.find((e) => e.category === 'boss');
    if (boss) {
      boss.x = state.player.x + offsetX;
      boss.y = state.player.y + offsetY;
      boss.prevX = boss.x;
      boss.prevY = boss.y;
      boss.faceRight = state.player.x >= boss.x;
    }
  },
  stepTicks(count) {
    const steps = Math.max(0, Math.min(6000, Math.floor(count)));
    for (let i = 0; i < steps; i += 1) {
      stepFixed(DISPLAY_CONTRACT.fixedTickDtSec, false);
    }
    accumulatorSec = 0;
    renderWithAlpha(0);
    syncHudActionButtons();
    overlays.sync(state, atlas);
    syncTouchStickVisual();
    pushDrawerTelemetry();
  },
  advanceRenderFrame(deltaMs) {
    const clampedSec = Math.min(DISPLAY_CONTRACT.maxFrameDeltaSec, Math.max(0, deltaMs / 1000));
    const freshInput = pollInputNow();
    accumulatorSec += clampedSec;
    let stepIndex = 0;
    while (accumulatorSec >= DISPLAY_CONTRACT.fixedTickDtSec) {
      stepFixed(DISPLAY_CONTRACT.fixedTickDtSec, false, stepIndex === 0 ? freshInput : undefined);
      accumulatorSec -= DISPLAY_CONTRACT.fixedTickDtSec;
      stepIndex += 1;
    }
    return renderWithAlpha(accumulatorSec / DISPLAY_CONTRACT.fixedTickDtSec);
  },
  setFpsCap(cap) {
    const idx = FPS_CAP_LIST.indexOf(cap);
    if (idx >= 0) {
      fpsCapIndex = idx;
      pushDrawerTelemetry();
    }
    return currentFpsCap();
  },
  cycleFpsCap() {
    fpsCapIndex = (fpsCapIndex + 1) % FPS_CAP_LIST.length;
    pushDrawerTelemetry();
    return currentFpsCap();
  },
  setVirtualTouch(active, ox, oy, cx, cy) {
    inputManager.setVirtualTouch(active, ox, oy, cx, cy);
    syncTouchStickVisual();
  },
  grantWeapon(weaponId, level = 1) {
    grantWeaponToPlayer(state, weaponId, level);
  },
  grantPassive(passiveId, level = 1) {
    grantPassiveToPlayer(state, passiveId, level);
  },
  openArmory(open) {
    if (open) refreshMetaVault();
    overlays.setArmoryOpen(open);
    overlays.sync(state, atlas);
  },
  getMetaVault() {
    return refreshMetaVault();
  },
  grantMetaGold(amount) {
    commitMeta('gold', (latest) => grantMetaGold(latest, amount));
    overlays.sync(state, atlas);
    return metaVault;
  },
  buyArmoryUpgrade(upgradeId) {
    const purchased = buyArmoryUpgradeLatest(upgradeId);
    if (purchased) overlays.sync(state, atlas);
    return purchased;
  },
  refundArmory() {
    const refundedGold = refundArmoryLatest();
    if (refundedGold > 0) overlays.sync(state, atlas);
    return refundedGold;
  },
  rerollPerks() {
    const ok = rerollPerkOffers(state, rng);
    if (ok) {
      overlays.sync(state, atlas);
    }
    return ok;
  },
};

function selectorForButton(btn: HTMLButtonElement): string {
  if (btn.id) return `#${btn.id}`;
  const upgradeId = btn.dataset['upgradeId'];
  if (upgradeId) return `button[data-upgrade-id="${upgradeId}"]`;
  const perkIndex = btn.dataset['perkIndex'];
  if (perkIndex !== undefined) return `button[data-perk-index="${perkIndex}"]`;
  const shrineIndex = btn.dataset['shrineIndex'];
  if (shrineIndex !== undefined) return `button[data-shrine-index="${shrineIndex}"]`;
  const heroId = btn.dataset['heroId'];
  if (heroId) return `button[data-hero-id="${heroId}"]`;
  const biomeId = btn.dataset['biomeId'];
  if (biomeId) return `button[data-biome-id="${biomeId}"]`;
  const act = btn.dataset['act'];
  if (act) return `button[data-act="${act}"]`;
  const action = btn.dataset['action'];
  if (action) return `button[data-action="${action}"]`;
  return 'button';
}

function collectInteractiveButtons(): QaButtonSnapshot[] {
  const buttons: QaButtonSnapshot[] = [];
  const candidates = document.querySelectorAll<HTMLButtonElement>(
    '#ui-overlay-layer.is-visible button, #hud-top-actions.is-visible button, #playtest-drawer:not([hidden]) button',
  );
  for (let i = 0; i < candidates.length; i += 1) {
    const btn = candidates[i]!;
    if (btn.disabled || btn.closest('[hidden]') || btn.closest('[aria-hidden="true"]')) {
      continue;
    }
    const style = window.getComputedStyle(btn);
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
      continue;
    }
    const rect = btn.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      continue;
    }
    const rawLabel = (btn.getAttribute('aria-label') || btn.textContent || btn.dataset['act'] || btn.id || '').trim();
    const label = rawLabel.replace(/\s+/g, ' ');
    buttons.push({ selector: selectorForButton(btn), label });
  }
  return buttons;
}

interface KrunkedQaTelemetrySnapshot {
  readonly hp: number;
  readonly maxHp: number;
  readonly level: number;
  readonly timeSec: number;
  readonly kills: number;
  readonly biome: BiomeId;
  readonly hero: HeroId;
  readonly activeEnemies: number;
  readonly currentWaveEvent: string | null;
  readonly activeHazards: number;
  readonly shrinesClaimed: number;
  readonly fps: number;
  readonly state: GameMode;
  readonly consoleErrors: number;
  readonly getState: () => Readonly<QaFullStateSnapshot>;
}

function getQaFullState(): Readonly<QaFullStateSnapshot> {
  const screen = overlays.isArmoryOpen() ? 'armory' : state.mode;
  return buildQaFullState(state, screen, collectInteractiveButtons());
}

function getQaTelemetrySnapshot(): Readonly<KrunkedQaTelemetrySnapshot> {
  const snap = {
    hp: state.player.hp,
    maxHp: state.player.maxHp,
    level: state.player.level,
    timeSec: Math.round(state.elapsedSec * 100) / 100,
    kills: state.kills,
    biome: state.biomeId,
    hero: state.heroId,
    activeEnemies: state.enemies.length,
    currentWaveEvent: state.wave.activeSpike ? state.wave.activeSpike.label : null,
    activeHazards: state.groundHazards.length,
    shrinesClaimed: state.shrinesClaimed,
    fps: Math.round(measuredRenderFps),
    state: state.mode,
    consoleErrors: consoleErrorCount,
  } as KrunkedQaTelemetrySnapshot;
  Object.defineProperty(snap, 'getState', {
    value: getQaFullState,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return Object.freeze(snap);
}

(window as Window & { __KRUNKED_DEBUG__?: KrunkedDebugBridge }).__KRUNKED_DEBUG__ = debugBridge;
Object.defineProperty(window, '__KRUNKED_QA__', {
  enumerable: true,
  configurable: false,
  get: getQaTelemetrySnapshot,
});

window.addEventListener('resize', resizeCanvas);
window.addEventListener('orientationchange', resizeCanvas);
window.addEventListener('pageshow', resizeCanvas);
window.visualViewport?.addEventListener('resize', resizeCanvas);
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
