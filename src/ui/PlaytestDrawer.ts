import { FPS_CAPS, type ChestItemCount, type FpsCap, type InputSource } from '../contracts/index.ts';
import type { BiomeId, PlaytestCommand } from '../sim/index.ts';

export interface PlaytestTelemetry {
  readonly renderFps: number;
  readonly simHz: number;
  readonly enemies: number;
  readonly gems: number;
  readonly inputMode: InputSource;
  readonly godMode: boolean;
  readonly fpsCap: FpsCap;
  readonly muted: boolean;
  readonly biomeId: BiomeId;
  readonly minute: number;
  readonly tick: number;
  readonly stateHash: string;
}

export interface PlaytestDrawerCallbacks {
  readonly onCommand: (cmd: PlaytestCommand) => void;
  readonly onAddMetaGold?: (amount: number) => void;
  readonly onCycleFpsCap: () => void;
  readonly onToggleMute: () => void;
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
      <div class="pt-stat pt-wide"><span>INPUT MODE</span><strong data-field="inputMode">NONE</strong></div>
      <div class="pt-stat pt-wide"><span>MIN / HASH</span><strong data-field="meta">M00 · 00000000</strong></div>
    </div>
    <button type="button" class="pt-btn" data-action="audio-mute">SOUND: ON</button>
    <div class="pt-label">SWITCH BIOME (1/2/3)</div>
    <div class="pt-row-3">
      <button type="button" class="pt-btn" data-action="biome" data-biome="ashwood_courtyard">1 ASH</button>
      <button type="button" class="pt-btn" data-action="biome" data-biome="ember_sanctum">2 EMBER</button>
      <button type="button" class="pt-btn" data-action="biome" data-biome="dusk_iron_moor">3 MOOR</button>
    </div>
    <div class="pt-section">
      <button type="button" class="pt-btn pt-toggle" data-action="god-mode">GOD MODE: OFF</button>
      <button type="button" class="pt-btn pt-accent" data-action="level-up">FORCE LEVEL UP</button>
      <button type="button" class="pt-btn pt-accent" data-action="spawn-shrine">SPAWN RUNIC SHRINE</button>
      <button type="button" class="pt-btn pt-danger" data-action="trigger-spike-wave">TRIGGER SPIKE WAVE</button>
    </div>
    <div class="pt-label">EVOLUTION LAB</div>
    <div class="pt-section">
      <button type="button" class="pt-btn pt-accent" data-action="max-pair">MAX WEAPON + PAIR RELIC</button>
      <button type="button" class="pt-btn pt-accent" data-action="evo-chest">SPAWN EVOLUTION CHEST</button>
    </div>
    <div class="pt-label">LOOT & ARMORY</div>
    <div class="pt-row-2">
      <button type="button" class="pt-btn pt-accent" data-action="add-meta-gold">+2500 GOLD</button>
      <button type="button" class="pt-btn pt-accent" data-action="vacuum-fever">VACUUM / FEVER</button>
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
  const btnMute = root.querySelector('[data-action="audio-mute"]') as HTMLButtonElement;
  const biomeButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-action="biome"]'));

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
    } else if (action === 'biome') {
      const bid = target.dataset['biome'] as BiomeId | undefined;
      if (bid === 'ashwood_courtyard' || bid === 'ember_sanctum' || bid === 'dusk_iron_moor') {
        callbacks.onCommand({ type: 'switch_biome', biomeId: bid });
      }
    } else if (action === 'god-mode') {
      callbacks.onCommand({ type: 'toggle_god_mode' });
    } else if (action === 'level-up') {
      callbacks.onCommand({ type: 'force_level_up' });
    } else if (action === 'spawn-shrine') {
      callbacks.onCommand({ type: 'spawn_runic_shrine' });
    } else if (action === 'trigger-spike-wave') {
      callbacks.onCommand({ type: 'trigger_spike_wave' });
    } else if (action === 'max-pair') {
      callbacks.onCommand({ type: 'max_weapon_and_relic' });
    } else if (action === 'evo-chest') {
      callbacks.onCommand({ type: 'spawn_evolution_chest', count: 3 });
    } else if (action === 'add-meta-gold') {
      // Exactly one destination: the host routes it to live run gold (banked once at run end) or straight into the vault.
      if (callbacks.onAddMetaGold) {
        callbacks.onAddMetaGold(2500);
      } else {
        callbacks.onCommand({ type: 'add_gold', amount: 2500 });
      }
    } else if (action === 'vacuum-fever') {
      callbacks.onCommand({ type: 'trigger_vacuum_fever' });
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
    } else if (action === 'audio-mute') {
      callbacks.onToggleMute();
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
      btnMute.textContent = telemetry.muted ? 'SOUND: MUTED' : 'SOUND: ON';
      btnMute.classList.toggle('pt-danger', telemetry.muted);
      for (const btn of biomeButtons) {
        btn.classList.toggle('is-on', btn.dataset['biome'] === telemetry.biomeId);
      }
    },
    containsTarget(target: EventTarget | null) {
      return open && target instanceof Node && root.contains(target);
    },
  };
}
