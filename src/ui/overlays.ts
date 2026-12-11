import { CORE_WEAPONS } from '../contracts/index.ts';
import { blitAtlasEntryToCanvas, type LoadedAtlas } from '../assets/atlas.ts';
import {
  BIOME_ROSTER,
  HERO_ROSTER,
  getBiomeById,
  type BiomeId,
  type GameMode,
  type HeroId,
  type SimState,
} from '../sim/index.ts';
import type { MenuNavAction } from '../input/inputManager.ts';

export interface OverlayCallbacks {
  readonly onSelectHero: (heroId: HeroId) => void;
  readonly onSelectBiome: (biomeId: BiomeId) => void;
  readonly onStartRun: (heroId: HeroId, biomeId: BiomeId) => void;
  readonly onChoosePerk: (index: number) => void;
  readonly onDismissChest: () => void;
  readonly onResume: () => void;
  readonly onReturnTitle: () => void;
  readonly onOpenDrawer: () => void;
  /** Persistent audio control row re-mounted into each Pause screen. */
  readonly audioControls: HTMLElement;
}

export interface OverlayController {
  sync(state: Readonly<SimState>, atlas: LoadedAtlas): void;
  handleNav(action: MenuNavAction, state: Readonly<SimState>): void;
  containsTarget(target: EventTarget | null): boolean;
  setSelectedHero(heroId: HeroId): void;
  getSelectedHero(): HeroId;
  setSelectedBiome(biomeId: BiomeId): void;
  getSelectedBiome(): BiomeId;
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
  let selectedBiomeIndex = 0;
  let selectedPerkIndex = 0;
  let lastRenderKey = '';

  function getSelectedHero(): HeroId {
    return HERO_ROSTER[selectedHeroIndex]?.id ?? 'lantern_knight';
  }

  function getSelectedBiome(): BiomeId {
    return BIOME_ROSTER[selectedBiomeIndex]?.id ?? 'ashwood_courtyard';
  }

  function renderTitle(atlas: LoadedAtlas): void {
    layer.innerHTML = '';
    layer.className = 'ui-overlay-layer is-visible is-title';

    const activeHero = HERO_ROSTER[selectedHeroIndex] ?? HERO_ROSTER[0]!;
    const activeBiome = BIOME_ROSTER[selectedBiomeIndex] ?? BIOME_ROSTER[0]!;

    const shell = document.createElement('div');
    shell.className = 'title-shell';
    shell.style.setProperty('--stage-accent', activeBiome.accentHex);

    const header = document.createElement('header');
    header.className = 'title-header';
    header.innerHTML = `
      <div class="title-eyebrow">STAGE ${activeBiome.stageRoman} · ${activeBiome.name.toUpperCase()}</div>
      <h1 class="title-logo">KRUNKED SURVIVORS</h1>
    `;
    shell.appendChild(header);

    const heroGrid = document.createElement('div');
    heroGrid.className = 'hero-grid';
    heroGrid.setAttribute('role', 'radiogroup');
    heroGrid.setAttribute('aria-label', 'Select Hero');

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
        callbacks.onStartRun(hero.id, getSelectedBiome());
      });
      heroGrid.appendChild(card);
    });
    shell.appendChild(heroGrid);

    // 3-Biome Stage Select Strip
    const stageSection = document.createElement('div');
    stageSection.className = 'stage-section';
    const stageLabel = document.createElement('div');
    stageLabel.className = 'section-kicker';
    stageLabel.textContent = 'SELECT STAGE · 8 WEAPONS · 8 EVOLUTIONS';
    stageSection.appendChild(stageLabel);

    const biomeGrid = document.createElement('div');
    biomeGrid.className = 'biome-grid';
    biomeGrid.setAttribute('role', 'radiogroup');
    biomeGrid.setAttribute('aria-label', 'Select Stage Biome');

    BIOME_ROSTER.forEach((biome, index) => {
      const selected = index === selectedBiomeIndex;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `biome-card${selected ? ' is-selected' : ''}`;
      btn.dataset['biomeId'] = biome.id;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', selected ? 'true' : 'false');
      btn.style.setProperty('--biome-accent', biome.accentHex);

      const bossFrame = document.createElement('div');
      bossFrame.className = 'biome-boss-frame';
      const bossCanvas = document.createElement('canvas');
      bossCanvas.className = 'pixel-art biome-boss-canvas';
      blitAtlasEntryToCanvas(bossCanvas, atlas, biome.bossSpriteKey, 'boss');
      bossFrame.appendChild(bossCanvas);

      const swatches = biome.swatches
        .map((hex) => `<i class="biome-swatch" style="background:${hex}"></i>`)
        .join('');

      const info = document.createElement('div');
      info.className = 'biome-info';
      info.innerHTML = `
        <div class="biome-top-row">
          <span class="biome-stage-tag">STAGE ${biome.stageRoman}</span>
          <span class="biome-swatches" aria-hidden="true">${swatches}</span>
        </div>
        <div class="biome-name">${biome.name.toUpperCase()}</div>
        <div class="biome-sub">${biome.subtitle}</div>
        <div class="biome-boss-name">BOSS: ${biome.bossName.toUpperCase()}</div>
      `;

      btn.append(bossFrame, info);
      btn.addEventListener('click', () => {
        selectedBiomeIndex = index;
        callbacks.onSelectBiome(biome.id);
        lastRenderKey = '';
        renderTitle(atlas);
      });
      biomeGrid.appendChild(btn);
    });
    stageSection.appendChild(biomeGrid);
    shell.appendChild(stageSection);

    const footer = document.createElement('footer');
    footer.className = 'title-footer';
    const blurb = document.createElement('p');
    blurb.className = 'hero-blurb';
    blurb.textContent = activeHero.blurb;

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.id = 'btn-start-run';
    startBtn.className = 'cta-btn';
    startBtn.textContent = `PLAY ${activeHero.name.toUpperCase()} · STAGE ${activeBiome.stageRoman}`;
    startBtn.addEventListener('click', () => {
      callbacks.onStartRun(activeHero.id, activeBiome.id);
    });

    const controlsHint = document.createElement('div');
    controlsHint.className = 'title-hint';
    controlsHint.textContent = 'WASD / ARROWS · MOUSE DRAG · FLOATING TOUCH STICK · GAMEPAD · F9 TOOLS';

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
      card.className = `perk-card${idx === selectedPerkIndex ? ' is-selected' : ''}${offer.synergyTag ? ' has-synergy' : ''}`;
      card.dataset['perkIndex'] = String(idx);
      card.style.setProperty('--card-accent', offer.accentHex);

      const iconBox = document.createElement('div');
      iconBox.className = 'perk-icon-box';
      const iconCanvas = document.createElement('canvas');
      iconCanvas.className = 'pixel-art perk-icon-canvas';
      blitAtlasEntryToCanvas(iconCanvas, atlas, offer.iconKey, 'icon');
      iconBox.appendChild(iconCanvas);

      const top = document.createElement('div');
      top.className = 'perk-top';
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

      const body = document.createElement('div');
      body.className = 'perk-body';
      body.appendChild(title);

      if (offer.synergyTag) {
        const syn = document.createElement('div');
        syn.className = 'perk-synergy';
        if (offer.synergyIconKey) {
          const synCanvas = document.createElement('canvas');
          synCanvas.className = 'pixel-art perk-synergy-icon';
          blitAtlasEntryToCanvas(synCanvas, atlas, offer.synergyIconKey, 'icon');
          syn.appendChild(synCanvas);
        }
        const synText = document.createElement('span');
        synText.textContent = offer.synergyTag;
        syn.appendChild(synText);
        body.appendChild(syn);
      }

      const deltas = document.createElement('div');
      deltas.className = 'perk-deltas';
      for (const line of offer.deltaLines) {
        const pill = document.createElement('div');
        pill.className = 'perk-delta-line';
        pill.textContent = line;
        deltas.appendChild(pill);
      }
      body.appendChild(deltas);

      card.append(top, body);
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
    layer.className = 'ui-overlay-layer is-visible is-modal is-chest-modal';

    const panel = document.createElement('div');
    panel.className = `modal-shell chest-shell tier-${reveal.count}${reveal.hasEvolution ? ' has-evolution' : ''}`;

    const tierLabel =
      reveal.count === 5
        ? '5-ITEM GRAND JACKPOT REEL'
        : reveal.count === 3
          ? '3-ITEM TRIPLE JACKPOT REEL'
          : '1-ITEM RELIC CACHE';
    const banner = reveal.hasEvolution
      ? 'WEAPON EVOLUTION!'
      : reveal.count === 5
        ? 'FIVEFOLD JACKPOT!'
        : reveal.count === 3
          ? 'TRIPLE TREASURE!'
          : 'TREASURE FOUND';

    const chestStage = document.createElement('div');
    chestStage.className = 'chest-burst-stage';

    const sparkKeys: readonly string[] =
      reveal.count === 5
        ? ['pickup.vfx_coins', 'pickup.vfx_spark_gold', 'pickup.vfx_burst_fire', 'pickup.vfx_spark_gold', 'pickup.vfx_coins']
        : reveal.count === 3 || reveal.hasEvolution
          ? ['pickup.vfx_coins', 'pickup.vfx_spark_gold', 'pickup.vfx_coins']
          : ['pickup.vfx_spark_gold'];

    sparkKeys.forEach((sKey, sIdx) => {
      const sp = document.createElement('canvas');
      sp.className = `pixel-art chest-spark chest-spark-${sIdx}`;
      blitAtlasEntryToCanvas(sp, atlas, sKey, 'pickup');
      chestStage.appendChild(sp);
    });

    const chestCanvas = document.createElement('canvas');
    chestCanvas.className = 'pixel-art chest-hero-canvas';
    blitAtlasEntryToCanvas(chestCanvas, atlas, reveal.tierSprite, 'chest');
    chestStage.appendChild(chestCanvas);

    const head = document.createElement('div');
    head.className = 'chest-head';
    head.innerHTML = `
      <div class="chest-tier-pill">${tierLabel}</div>
      <h2 class="modal-title chest-title">${banner}</h2>
      <div class="chest-gold-readout">+${reveal.totalGold} GOLD RECOVERED</div>
    `;
    head.prepend(chestStage);
    panel.appendChild(head);

    const evoReward = [...reveal.rewards].reverse().find((r) => r.isEvolution);
    if (evoReward) {
      const evoBanner = document.createElement('div');
      evoBanner.className = 'evo-highlight-banner';
      const evoIcon = document.createElement('canvas');
      evoIcon.className = 'pixel-art evo-banner-icon';
      blitAtlasEntryToCanvas(evoIcon, atlas, evoReward.iconKey, 'icon');
      const evoCopy = document.createElement('div');
      evoCopy.className = 'evo-banner-copy';
      evoCopy.innerHTML = `
        <div class="evo-banner-kicker">EVOLUTION AWAKENED</div>
        <div class="evo-banner-name">${evoReward.title.toUpperCase()}</div>
        ${evoReward.evolutionFormula ? `<div class="evo-banner-formula">${evoReward.evolutionFormula}</div>` : ''}
      `;
      evoBanner.append(evoIcon, evoCopy);
      panel.appendChild(evoBanner);
    }

    const reel = document.createElement('div');
    reel.className = `chest-rewards count-${reveal.count}`;
    reveal.rewards.forEach((reward, idx) => {
      const row = document.createElement('div');
      row.className = `chest-reward-item${reward.isEvolution ? ' is-evo-slot' : ''}`;
      row.style.setProperty('--card-accent', reward.accentHex);
      row.style.setProperty('--reel-index', String(idx));

      const slotNum = document.createElement('span');
      slotNum.className = 'reel-slot-index';
      slotNum.textContent = `#${idx + 1}`;

      const icWrap = document.createElement('div');
      icWrap.className = 'reel-icon-wrap';
      const ic = document.createElement('canvas');
      ic.className = 'pixel-art perk-icon-canvas';
      blitAtlasEntryToCanvas(ic, atlas, reward.iconKey, 'icon');
      icWrap.appendChild(ic);

      const info = document.createElement('div');
      info.className = 'chest-reward-info';
      info.innerHTML = `
        <div class="chest-reward-title">${reward.title.toUpperCase()}</div>
        <div class="chest-reward-sub">${reward.subtitle}</div>
      `;

      const rightMeta = document.createElement('div');
      rightMeta.className = 'reel-right-meta';
      const badge = document.createElement('span');
      badge.className = `perk-badge${reward.isEvolution ? ' is-evo-badge' : ''}`;
      badge.textContent = reward.badge;
      const goldTag = document.createElement('span');
      goldTag.className = 'reel-gold-tag';
      goldTag.textContent = `+${reward.goldBonus}G`;
      rightMeta.append(badge, goldTag);

      row.append(slotNum, icWrap, info, rightMeta);
      reel.appendChild(row);
    });
    panel.appendChild(reel);

    const claim = document.createElement('button');
    claim.type = 'button';
    claim.id = 'btn-claim-chest';
    claim.className = 'cta-btn chest-claim-btn';
    claim.textContent = reveal.hasEvolution ? 'WIELD EVOLUTION · CLAIM ALL' : 'COLLECT SPOILS';
    const dismiss = (ev: Event): void => {
      ev.stopPropagation();
      callbacks.onDismissChest();
    };
    claim.addEventListener('click', dismiss);
    layer.onclick = dismiss;

    const hint = document.createElement('div');
    hint.className = 'title-hint';
    hint.textContent = 'TAP / CLICK / SPACE / GAMEPAD A TO COLLECT IMMEDIATELY';

    panel.append(claim, hint);
    layer.appendChild(panel);
  }

  function renderPause(state: Readonly<SimState>): void {
    const biome = getBiomeById(state.biomeId);
    layer.innerHTML = '';
    layer.onclick = null;
    layer.className = 'ui-overlay-layer is-visible is-modal';
    const panel = document.createElement('div');
    panel.className = 'modal-shell compact-shell';
    panel.innerHTML = `
      <div class="modal-eyebrow">${biome.shortName.toUpperCase()} · ${formatSurvivalTime(state.elapsedSec)} · LV ${state.player.level} · ${state.kills} KILLS</div>
      <h2 class="modal-title">PAUSED</h2>
      <div class="modal-actions">
        <button type="button" class="cta-btn" data-act="resume">RESUME</button>
        <button type="button" class="sec-btn" data-act="drawer">PLAYTEST DRAWER (F9)</button>
        <button type="button" class="sec-btn" data-act="title">HERO &amp; STAGE SELECT</button>
      </div>
    `;
    panel.querySelector('.modal-actions')?.before(callbacks.audioControls);
    panel.querySelector('[data-act="resume"]')?.addEventListener('click', () => callbacks.onResume());
    panel.querySelector('[data-act="drawer"]')?.addEventListener('click', () => callbacks.onOpenDrawer());
    panel.querySelector('[data-act="title"]')?.addEventListener('click', () => callbacks.onReturnTitle());
    layer.appendChild(panel);
  }

  function renderEnd(state: Readonly<SimState>): void {
    const victory = state.mode === 'victory';
    const biome = getBiomeById(state.biomeId);
    layer.innerHTML = '';
    layer.onclick = null;
    layer.className = 'ui-overlay-layer is-visible is-modal';
    const panel = document.createElement('div');
    panel.className = 'modal-shell compact-shell';
    panel.innerHTML = `
      <div class="modal-eyebrow">${victory ? biome.victoryEyebrow : 'CLAIMED BY THE NIGHT'}</div>
      <h2 class="modal-title">${victory ? 'VICTORY' : 'FALLEN'}</h2>
      <div class="end-stats">
        <div><span>STAGE</span><strong>${biome.stageRoman}</strong></div>
        <div><span>TIME</span><strong>${formatSurvivalTime(state.elapsedSec)}</strong></div>
        <div><span>LEVEL</span><strong>${state.player.level}</strong></div>
        <div><span>KILLS</span><strong>${state.kills}</strong></div>
      </div>
      <div class="modal-actions">
        <button type="button" class="cta-btn" data-act="retry">PLAY AGAIN</button>
        <button type="button" class="sec-btn" data-act="title">HERO &amp; STAGE SELECT</button>
      </div>
    `;
    panel.querySelector('[data-act="retry"]')?.addEventListener('click', () => callbacks.onStartRun(state.heroId, state.biomeId));
    panel.querySelector('[data-act="title"]')?.addEventListener('click', () => callbacks.onReturnTitle());
    layer.appendChild(panel);
  }

  function buildRenderKey(mode: GameMode, state: Readonly<SimState>, atlas: LoadedAtlas): string {
    const readyFlag = atlas.ready ? '1' : '0';
    if (mode === 'playing') return 'playing';
    if (mode === 'title') return `title:${readyFlag}:${selectedHeroIndex}:${selectedBiomeIndex}`;
    if (mode === 'level_up') {
      return `lvl:${readyFlag}:${state.player.level}:${selectedPerkIndex}:${state.perkOffers.map((o) => `${o.id}:${o.synergyTag ?? ''}`).join(',')}`;
    }
    if (mode === 'chest') {
      return `chest:${readyFlag}:${state.chestReveal?.count ?? 0}:${state.chestReveal?.totalGold ?? 0}:${state.chestReveal?.hasEvolution ? 1 : 0}`;
    }
    return `${mode}:${state.biomeId}:${state.player.level}:${state.kills}:${state.gold}:${Math.floor(state.elapsedSec)}`;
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
        layer.onclick = null;
        layer.className = 'ui-overlay-layer';
        return;
      }
      if (state.mode === 'title') {
        layer.onclick = null;
        renderTitle(atlas);
      } else if (state.mode === 'level_up') {
        layer.onclick = null;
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
        if (action === 'left') {
          selectedHeroIndex = (selectedHeroIndex + HERO_ROSTER.length - 1) % HERO_ROSTER.length;
          callbacks.onSelectHero(getSelectedHero());
        } else if (action === 'right') {
          selectedHeroIndex = (selectedHeroIndex + 1) % HERO_ROSTER.length;
          callbacks.onSelectHero(getSelectedHero());
        } else if (action === 'up') {
          selectedBiomeIndex = (selectedBiomeIndex + BIOME_ROSTER.length - 1) % BIOME_ROSTER.length;
          callbacks.onSelectBiome(getSelectedBiome());
        } else if (action === 'down') {
          selectedBiomeIndex = (selectedBiomeIndex + 1) % BIOME_ROSTER.length;
          callbacks.onSelectBiome(getSelectedBiome());
        } else if (action === 'slot1') {
          selectedBiomeIndex = 0;
          callbacks.onSelectBiome(getSelectedBiome());
        } else if (action === 'slot2') {
          selectedBiomeIndex = 1;
          callbacks.onSelectBiome(getSelectedBiome());
        } else if (action === 'slot3') {
          selectedBiomeIndex = 2;
          callbacks.onSelectBiome(getSelectedBiome());
        } else if (action === 'confirm') {
          callbacks.onStartRun(getSelectedHero(), getSelectedBiome());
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
          callbacks.onStartRun(state.heroId, state.biomeId);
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
    setSelectedBiome(biomeId) {
      const idx = BIOME_ROSTER.findIndex((b) => b.id === biomeId);
      if (idx >= 0) {
        selectedBiomeIndex = idx;
      }
    },
    getSelectedBiome,
  };
}
