import { FPS_CAPS, type ChestItemCount, type FpsCap, type InputSource } from '../contracts/index.ts';
import type { PlaytestCommand } from '../sim/index.ts';

export interface PlaytestTelemetry {
  readonly renderFps: number;
  readonly simHz: number;
  readonly enemies: number;
  readonly gems: number;
  readonly inputMode: InputSource;
  readonly godMode: boolean;
  readonly fpsCap: FpsCap;
  readonly minute: number;
  readonly tick: number;
  readonly stateHash: string;
}

export interface PlaytestDrawerCallbacks {
  readonly onCommand: (cmd: PlaytestCommand) => void;
  readonly onCycleFpsCap: () => void;
  readonly onClose: () => void;
}

export interface PlaytestDrawerController {
  readonly element: HTMLElement;
  isOpen(): boolean;
  setOpen(open: boolean): void;
  toggle(): boolean;
  update(telemetry: PlaytestTelemetry): void;
  containsTarget(target: EventTarget | null): boolean;
}

function formatFpsCap(cap: FpsCap): string {
  return cap === FPS_CAPS.UNCAPPED ? 'UNCAPPED' : `${cap} FPS`;
}

export function createPlaytestDrawer(
  mount: HTMLElement,
  callbacks: PlaytestDrawerCallbacks,
): PlaytestDrawerController {
  const root = document.createElement('aside');
  root.id = 'playtest-drawer';
  root.className = 'playtest-drawer';
  root.setAttribute('aria-label', 'Playtest Debug Drawer');
  root.setAttribute('aria-hidden', 'true');
  root.hidden = true;
  root.style.pointerEvents = 'none';

  root.innerHTML = `
    <div class="pt-head">
      <span class="pt-title">PLAYTEST <span class="pt-key">F9</span></span>
      <button type="button" class="pt-close" data-action="close" aria-label="Close Playtest Drawer">X</button>
    </div>
    <div class="pt-grid">
      <div class="pt-stat"><span>RENDER FPS</span><strong data-field="renderFps">60</strong></div>
      <div class="pt-stat"><span>SIM HZ</span><strong data-field="simHz">60</strong></div>
      <div class="pt-stat"><span>ENEMIES</span><strong data-field="enemies">0</strong></div>
      <div class="pt-stat"><span>GEMS</span><strong data-field="gems">0</strong></div>
      <div class="pt-stat pt-wide"><span>INPUT MODE</span><strong data-field="inputMode">none</strong></div>
      <div class="pt-stat pt-wide"><span>MIN / HASH</span><strong data-field="meta">M00 · 00000000</strong></div>
    </div>
    <div class="pt-section">
      <button type="button" class="pt-btn pt-toggle" data-action="god-mode">GOD MODE: OFF</button>
      <button type="button" class="pt-btn pt-accent" data-action="level-up">FORCE LEVEL UP</button>
    </div>
    <div class="pt-label">SPAWN CHEST</div>
    <div class="pt-row-3">
      <button type="button" class="pt-btn" data-action="chest" data-count="1">1 ITEM</button>
      <button type="button" class="pt-btn" data-action="chest" data-count="3">3 ITEM</button>
      <button type="button" class="pt-btn pt-accent" data-action="chest" data-count="5">5 ITEM</button>
    </div>
    <div class="pt-label">WARP TIMELINE</div>
    <div class="pt-row-3">
      <button type="button" class="pt-btn" data-action="warp" data-min="1">+1M</button>
      <button type="button" class="pt-btn" data-action="warp" data-min="5">+5M</button>
      <button type="button" class="pt-btn pt-danger" data-action="boss">BOSS</button>
    </div>
    <div class="pt-section">
      <button type="button" class="pt-btn pt-danger" data-action="kill-all">KILL ALL ENEMIES</button>
      <button type="button" class="pt-btn" data-action="fps-cap">FPS CAP: 60 FPS</button>
    </div>
  `;

  mount.appendChild(root);

  const elRenderFps = root.querySelector('[data-field="renderFps"]') as HTMLElement;
  const elSimHz = root.querySelector('[data-field="simHz"]') as HTMLElement;
  const elEnemies = root.querySelector('[data-field="enemies"]') as HTMLElement;
  const elGems = root.querySelector('[data-field="gems"]') as HTMLElement;
  const elInputMode = root.querySelector('[data-field="inputMode"]') as HTMLElement;
  const elMeta = root.querySelector('[data-field="meta"]') as HTMLElement;
  const btnGod = root.querySelector('[data-action="god-mode"]') as HTMLButtonElement;
  const btnFps = root.querySelector('[data-action="fps-cap"]') as HTMLButtonElement;

  let open = false;

  const setOpen = (next: boolean): void => {
    if (open === next) return;
    open = next;
    root.hidden = !open;
    root.setAttribute('aria-hidden', open ? 'false' : 'true');
    root.style.pointerEvents = open ? 'auto' : 'none';
    if (!open) {
      if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      callbacks.onClose();
    }
  };

  root.addEventListener('click', (event) => {
    const target = event.target instanceof HTMLElement ? event.target.closest('button') : null;
    if (!target) return;
    const action = target.dataset['action'];
    if (action === 'close') {
      setOpen(false);
    } else if (action === 'god-mode') {
      callbacks.onCommand({ type: 'toggle_god_mode' });
    } else if (action === 'level-up') {
      callbacks.onCommand({ type: 'force_level_up' });
    } else if (action === 'chest') {
      const countNum = Number(target.dataset['count']);
      const count: ChestItemCount = countNum === 5 ? 5 : countNum === 3 ? 3 : 1;
      callbacks.onCommand({ type: 'spawn_chest', count });
    } else if (action === 'warp') {
      const deltaMinutes = Number(target.dataset['min']) || 1;
      callbacks.onCommand({ type: 'warp_minute', deltaMinutes });
    } else if (action === 'boss') {
      callbacks.onCommand({ type: 'spawn_boss' });
    } else if (action === 'kill-all') {
      callbacks.onCommand({ type: 'kill_all' });
    } else if (action === 'fps-cap') {
      callbacks.onCycleFpsCap();
    }
    target.blur();
  });

  // Prevent canvas touch/mouse fallthrough while interacting with drawer controls
  root.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });

  return {
    element: root,
    isOpen: () => open,
    setOpen,
    toggle: () => {
      setOpen(!open);
      return open;
    },
    update(telemetry: PlaytestTelemetry) {
      if (!open) return;
      elRenderFps.textContent = String(Math.round(telemetry.renderFps));
      elSimHz.textContent = String(Math.round(telemetry.simHz));
      elEnemies.textContent = String(telemetry.enemies);
      elGems.textContent = String(telemetry.gems);
      elInputMode.textContent = telemetry.inputMode.toUpperCase();
      elMeta.textContent = `M${String(telemetry.minute).padStart(2, '0')} · ${telemetry.stateHash}`;
      btnGod.textContent = telemetry.godMode ? 'GOD MODE: ON' : 'GOD MODE: OFF';
      btnGod.classList.toggle('is-on', telemetry.godMode);
      btnFps.textContent = `FPS CAP: ${formatFpsCap(telemetry.fpsCap)}`;
    },
    containsTarget(target: EventTarget | null) {
      return open && target instanceof Node && root.contains(target);
    },
  };
}
