import { CORE_WEAPONS } from '../contracts/index.ts';
import { blitAtlasEntryToCanvas, type LoadedAtlas } from '../assets/atlas.ts';
import { HERO_ROSTER, type GameMode, type HeroId, type SimState } from '../sim/index.ts';
import type { MenuNavAction } from '../input/inputManager.ts';

export interface OverlayCallbacks {
  readonly onSelectHero: (heroId: HeroId) => void;
  readonly onStartRun: (heroId: HeroId) => void;
  readonly onChoosePerk: (index: number) => void;
  readonly onDismissChest: () => void;
  readonly onResume: () => void;
  readonly onReturnTitle: () => void;
  readonly onOpenDrawer: () => void;
}

export interface OverlayController {
  sync(state: Readonly<SimState>, atlas: LoadedAtlas): void;
  handleNav(action: MenuNavAction, state: Readonly<SimState>): void;
  containsTarget(target: EventTarget | null): boolean;
  setSelectedHero(heroId: HeroId): void;
  getSelectedHero(): HeroId;
}

function formatSurvivalTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function createOverlayController(
  mount: HTMLElement,
  callbacks: OverlayCallbacks,
): OverlayController {
  const layer = document.createElement('section');
  layer.id = 'ui-overlay-layer';
  layer.className = 'ui-overlay-layer';
  mount.appendChild(layer);

  let selectedHeroIndex = 0;
  let selectedPerkIndex = 0;
  let lastRenderKey = '';

  function getSelectedHero(): HeroId {
    return HERO_ROSTER[selectedHeroIndex]?.id ?? 'lantern_knight';
  }

  function renderTitle(atlas: LoadedAtlas): void {
    layer.innerHTML = '';
    layer.className = 'ui-overlay-layer is-visible is-title';

    const shell = document.createElement('div');
    shell.className = 'title-shell';

    const header = document.createElement('header');
    header.className = 'title-header';
    header.innerHTML = `
      <div class="title-eyebrow">STAGE I · MOONLIT ASHWOOD COURTYARD</div>
      <h1 class="title-logo">KRUNKED SURVIVORS</h1>
    `;
    shell.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'hero-grid';
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', 'Select Hero');

    HERO_ROSTER.forEach((hero, index) => {
      const selected = index === selectedHeroIndex;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `hero-card${selected ? ' is-selected' : ''}`;
      card.dataset['heroId'] = hero.id;
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', selected ? 'true' : 'false');
      card.style.setProperty('--hero-accent', hero.accentHex);

      const portraitFrame = document.createElement('div');
      portraitFrame.className = 'hero-portrait-frame';
      const portraitCanvas = document.createElement('canvas');
      portraitCanvas.className = 'pixel-art hero-portrait-canvas';
      // Blit native-density 64x64 bust portrait (crop only top 18px empty headroom so bust fills cleanly at integer crispness)
      blitAtlasEntryToCanvas(portraitCanvas, atlas, hero.portraitKey, 'hero_portrait', 18);
      portraitFrame.appendChild(portraitCanvas);

      const weaponRow = document.createElement('div');
      weaponRow.className = 'hero-weapon-row';
      const wpnCanvas = document.createElement('canvas');
      wpnCanvas.className = 'pixel-art hero-weapon-icon';
      blitAtlasEntryToCanvas(wpnCanvas, atlas, `icon.weapon.${hero.starterWeapon}`, 'icon');
      const wpnName = document.createElement('span');
      wpnName.textContent = CORE_WEAPONS[hero.starterWeapon].name.toUpperCase();
      weaponRow.append(wpnCanvas, wpnName);

      const meta = document.createElement('div');
      meta.className = 'hero-meta';
      meta.innerHTML = `
        <div class="hero-name">${hero.name.toUpperCase()}</div>
        <div class="hero-role">${hero.title.toUpperCase()}</div>
        <div class="hero-stats">${hero.statTag}</div>
      `;

      card.append(portraitFrame, meta, weaponRow);
      card.addEventListener('click', () => {
        selectedHeroIndex = index;
        callbacks.onSelectHero(hero.id);
        lastRenderKey = '';
        renderTitle(atlas);
      });
      card.addEventListener('dblclick', () => {
        selectedHeroIndex = index;
        callbacks.onStartRun(hero.id);
      });
      grid.appendChild(card);
    });
    shell.appendChild(grid);

    const activeHero = HERO_ROSTER[selectedHeroIndex] ?? HERO_ROSTER[0]!;
    const footer = document.createElement('footer');
    footer.className = 'title-footer';
    const blurb = document.createElement('p');
    blurb.className = 'hero-blurb';
    blurb.textContent = activeHero.blurb;

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.id = 'btn-start-run';
    startBtn.className = 'cta-btn';
    startBtn.textContent = `PLAY AS ${activeHero.name.toUpperCase()}`;
    startBtn.addEventListener('click', () => {
      callbacks.onStartRun(activeHero.id);
    });

    const controlsHint = document.createElement('div');
    controlsHint.className = 'title-hint';
    controlsHint.textContent = 'WASD / ARROWS / MOUSE DRAG / TOUCH STICK / GAMEPAD · F9 PLAYTEST';

    footer.append(blurb, startBtn, controlsHint);
    shell.appendChild(footer);
    layer.appendChild(shell);
  }

  function renderLevelUp(state: Readonly<SimState>, atlas: LoadedAtlas): void {
    layer.innerHTML = '';
    layer.className = 'ui-overlay-layer is-visible is-modal';

    const panel = document.createElement('div');
    panel.className = 'modal-shell levelup-shell';
    panel.innerHTML = `
      <div class="modal-eyebrow">LEVEL ${state.player.level} REACHED</div>
      <h2 class="modal-title">CHOOSE AN UPGRADE</h2>
    `;

    const grid = document.createElement('div');
    grid.className = 'perk-grid';

    state.perkOffers.forEach((offer, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `perk-card${idx === selectedPerkIndex ? ' is-selected' : ''}`;
      card.dataset['perkIndex'] = String(idx);
      card.style.setProperty('--card-accent', offer.accentHex);

      const top = document.createElement('div');
      top.className = 'perk-top';
      const iconBox = document.createElement('div');
      iconBox.className = 'perk-icon-box';
      const iconCanvas = document.createElement('canvas');
      iconCanvas.className = 'pixel-art perk-icon-canvas';
      blitAtlasEntryToCanvas(iconCanvas, atlas, offer.iconKey, 'icon');
      iconBox.appendChild(iconCanvas);

      const badge = document.createElement('span');
      badge.className = 'perk-badge';
      badge.textContent = offer.badge;

      const keyNum = document.createElement('span');
      keyNum.className = 'perk-key';
      keyNum.textContent = String(idx + 1);

      top.append(iconBox, badge, keyNum);

      const title = document.createElement('div');
      title.className = 'perk-title';
      title.textContent = offer.title.toUpperCase();

      const deltas = document.createElement('div');
      deltas.className = 'perk-deltas';
      for (const line of offer.deltaLines) {
        const pill = document.createElement('div');
        pill.className = 'perk-delta-line';
        pill.textContent = line;
        deltas.appendChild(pill);
      }

      card.append(top, title, deltas);
      card.addEventListener('click', () => {
        callbacks.onChoosePerk(idx);
      });
      grid.appendChild(card);
    });

    panel.appendChild(grid);
    layer.appendChild(panel);
  }

  function renderChest(state: Readonly<SimState>, atlas: LoadedAtlas): void {
    const reveal = state.chestReveal;
    if (!reveal) return;
    layer.innerHTML = '';
    layer.className = 'ui-overlay-layer is-visible is-modal';

    const panel = document.createElement('div');
    panel.className = 'modal-shell chest-shell';
    const banner =
      reveal.count === 5
        ? 'FIVEFOLD JACKPOT!'
        : reveal.count === 3
          ? 'TRIPLE TREASURE!'
          : 'TREASURE FOUND';

    const chestCanvas = document.createElement('canvas');
    chestCanvas.className = 'pixel-art chest-hero-canvas';
    blitAtlasEntryToCanvas(chestCanvas, atlas, reveal.tierSprite, 'chest');

    const head = document.createElement('div');
    head.className = 'chest-head';
    head.innerHTML = `<div class="modal-eyebrow">+${reveal.totalGold} GOLD RECOVERED</div><h2 class="modal-title">${banner}</h2>`;
    head.prepend(chestCanvas);
    panel.appendChild(head);

    const list = document.createElement('div');
    list.className = `chest-rewards count-${reveal.count}`;
    for (const reward of reveal.rewards) {
      const row = document.createElement('div');
      row.className = 'chest-reward-item';
      row.style.setProperty('--card-accent', reward.accentHex);
      const ic = document.createElement('canvas');
      ic.className = 'pixel-art perk-icon-canvas';
      blitAtlasEntryToCanvas(ic, atlas, reward.iconKey, 'icon');
      const info = document.createElement('div');
      info.className = 'chest-reward-info';
      info.innerHTML = `
        <div class="chest-reward-title">${reward.title.toUpperCase()}</div>
        <div class="chest-reward-sub">${reward.subtitle}</div>
      `;
      const badge = document.createElement('span');
      badge.className = 'perk-badge';
      badge.textContent = reward.badge;
      row.append(ic, info, badge);
      list.appendChild(row);
    }
    panel.appendChild(list);

    const claim = document.createElement('button');
    claim.type = 'button';
    claim.className = 'cta-btn';
    claim.textContent = 'CLAIM SPOILS';
    claim.addEventListener('click', () => callbacks.onDismissChest());
    panel.appendChild(claim);
    layer.appendChild(panel);
  }

  function renderPause(state: Readonly<SimState>): void {
    layer.innerHTML = '';
    layer.className = 'ui-overlay-layer is-visible is-modal';
    const panel = document.createElement('div');
    panel.className = 'modal-shell compact-shell';
    panel.innerHTML = `
      <div class="modal-eyebrow">${formatSurvivalTime(state.elapsedSec)} · LV ${state.player.level} · ${state.kills} KILLS</div>
      <h2 class="modal-title">PAUSED</h2>
      <div class="modal-actions">
        <button type="button" class="cta-btn" data-act="resume">RESUME</button>
        <button type="button" class="sec-btn" data-act="drawer">PLAYTEST DRAWER (F9)</button>
        <button type="button" class="sec-btn" data-act="title">HERO SELECT</button>
      </div>
    `;
    panel.querySelector('[data-act="resume"]')?.addEventListener('click', () => callbacks.onResume());
    panel.querySelector('[data-act="drawer"]')?.addEventListener('click', () => callbacks.onOpenDrawer());
    panel.querySelector('[data-act="title"]')?.addEventListener('click', () => callbacks.onReturnTitle());
    layer.appendChild(panel);
  }

  function renderEnd(state: Readonly<SimState>): void {
    const victory = state.mode === 'victory';
    layer.innerHTML = '';
    layer.className = 'ui-overlay-layer is-visible is-modal';
    const panel = document.createElement('div');
    panel.className = 'modal-shell compact-shell';
    panel.innerHTML = `
      <div class="modal-eyebrow">${victory ? 'DAWN OVER ASHWOOD' : 'CLAIMED BY THE NIGHT'}</div>
      <h2 class="modal-title">${victory ? 'VICTORY' : 'FALLEN'}</h2>
      <div class="end-stats">
        <div><span>TIME</span><strong>${formatSurvivalTime(state.elapsedSec)}</strong></div>
        <div><span>LEVEL</span><strong>${state.player.level}</strong></div>
        <div><span>KILLS</span><strong>${state.kills}</strong></div>
        <div><span>GOLD</span><strong>${state.gold}</strong></div>
      </div>
      <div class="modal-actions">
        <button type="button" class="cta-btn" data-act="retry">PLAY AGAIN</button>
        <button type="button" class="sec-btn" data-act="title">HERO SELECT</button>
      </div>
    `;
    panel.querySelector('[data-act="retry"]')?.addEventListener('click', () => callbacks.onStartRun(state.heroId));
    panel.querySelector('[data-act="title"]')?.addEventListener('click', () => callbacks.onReturnTitle());
    layer.appendChild(panel);
  }

  function buildRenderKey(mode: GameMode, state: Readonly<SimState>, atlas: LoadedAtlas): string {
    const readyFlag = atlas.ready ? '1' : '0';
    if (mode === 'playing') return 'playing';
    if (mode === 'title') return `title:${readyFlag}:${selectedHeroIndex}`;
    if (mode === 'level_up') {
      return `lvl:${readyFlag}:${state.player.level}:${selectedPerkIndex}:${state.perkOffers.map((o) => o.id).join(',')}`;
    }
    if (mode === 'chest') {
      return `chest:${readyFlag}:${state.chestReveal?.count ?? 0}:${state.chestReveal?.totalGold ?? 0}`;
    }
    return `${mode}:${state.player.level}:${state.kills}:${state.gold}:${Math.floor(state.elapsedSec)}`;
  }

  return {
    sync(state, atlas) {
      if (state.mode === 'level_up' && selectedPerkIndex >= state.perkOffers.length) {
        selectedPerkIndex = 0;
      }
      const key = buildRenderKey(state.mode, state, atlas);
      if (key === lastRenderKey) return;
      lastRenderKey = key;

      if (state.mode === 'playing') {
        layer.innerHTML = '';
        layer.className = 'ui-overlay-layer';
        return;
      }
      if (state.mode === 'title') {
        renderTitle(atlas);
      } else if (state.mode === 'level_up') {
        renderLevelUp(state, atlas);
      } else if (state.mode === 'chest') {
        renderChest(state, atlas);
      } else if (state.mode === 'paused') {
        renderPause(state);
      } else {
        renderEnd(state);
      }
    },
    handleNav(action, state) {
      if (state.mode === 'title') {
        if (action === 'left' || action === 'up') {
          selectedHeroIndex = (selectedHeroIndex + HERO_ROSTER.length - 1) % HERO_ROSTER.length;
          callbacks.onSelectHero(getSelectedHero());
        } else if (action === 'right' || action === 'down') {
          selectedHeroIndex = (selectedHeroIndex + 1) % HERO_ROSTER.length;
          callbacks.onSelectHero(getSelectedHero());
        } else if (action === 'confirm') {
          callbacks.onStartRun(getSelectedHero());
        }
        return;
      }
      if (state.mode === 'level_up') {
        const count = Math.max(1, state.perkOffers.length);
        if (action === 'left' || action === 'up') {
          selectedPerkIndex = (selectedPerkIndex + count - 1) % count;
        } else if (action === 'right' || action === 'down') {
          selectedPerkIndex = (selectedPerkIndex + 1) % count;
        } else if (action === 'confirm') {
          callbacks.onChoosePerk(selectedPerkIndex);
        } else if (action === 'slot1') {
          callbacks.onChoosePerk(0);
        } else if (action === 'slot2') {
          callbacks.onChoosePerk(1);
        } else if (action === 'slot3') {
          callbacks.onChoosePerk(2);
        }
        return;
      }
      if (state.mode === 'chest') {
        if (action === 'confirm' || action === 'cancel') {
          callbacks.onDismissChest();
        }
        return;
      }
      if (state.mode === 'paused') {
        if (action === 'confirm' || action === 'cancel') {
          callbacks.onResume();
        }
        return;
      }
      if (state.mode === 'gameover' || state.mode === 'victory') {
        if (action === 'confirm') {
          callbacks.onStartRun(state.heroId);
        } else if (action === 'cancel') {
          callbacks.onReturnTitle();
        }
      }
    },
    containsTarget(target) {
      return layer.classList.contains('is-visible') && target instanceof Node && layer.contains(target);
    },
    setSelectedHero(heroId) {
      const idx = HERO_ROSTER.findIndex((h) => h.id === heroId);
      if (idx >= 0) {
        selectedHeroIndex = idx;
      }
    },
    getSelectedHero,
  };
}
