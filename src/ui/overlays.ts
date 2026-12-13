import { CORE_WEAPONS, PASSIVE_RELICS, type AtlasCategory } from '../contracts/index.ts';
import { blitAtlasEntryToCanvas, type LoadedAtlas } from '../assets/atlas.ts';
import {
  ARMORY_UPGRADES,
  BIOME_ROSTER,
  HERO_ROSTER,
  computeTotalSpentGold,
  getBiomeById,
  getHeroById,
  getNextArmoryUpgradeCost,
  type ArmoryUpgradeId,
  type ArmoryUpgradeSpec,
  type BiomeDefinition,
  type BiomeId,
  type ChestRewardEntry,
  type HeroDefinition,
  type HeroId,
  type MetaVault,
  type PerkOffer,
  type ShrineBlessingOffer,
  type SimState,
} from '../sim/index.ts';
import type { MenuNavAction } from '../input/inputManager.ts';
import { setDisplayText, type DisplayMetal } from './displayType.ts';
import { ConfirmGuard } from './confirmGuard.ts';
import { describePerk, formatClock, formatCount, heroBadges, summarizeRun, summarizeShrineBlessings, type PerkTone } from './menuModel.ts';
import { bakeVignette, createSkull, createSpearRule, tintChrome } from './uiChrome.ts';

export interface OverlayCallbacks {
  readonly onSelectHero: (heroId: HeroId) => void;
  readonly onSelectBiome: (biomeId: BiomeId) => void;
  readonly onStartRun: (heroId: HeroId, biomeId: BiomeId) => void;
  readonly onChoosePerk: (index: number) => void;
  readonly onRerollPerks: () => boolean;
  readonly onChooseShrineBlessing: (index: number) => void;
  readonly onDismissChest: () => void;
  readonly onResume: () => void;
  readonly onReturnTitle: () => void;
  readonly onOpenDrawer: () => void;
  readonly getMetaVault: () => MetaVault;
  readonly onBuyArmoryUpgrade: (upgradeId: ArmoryUpgradeId) => boolean;
  readonly onRefundArmory: () => boolean;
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
  isArmoryOpen(): boolean;
  setArmoryOpen(open: boolean): void;
  /** Non-blocking gothic notice strip (e.g. vault save failures); never steals focus or input. */
  showNotice(text: string): void;
}

const NOTICE_VISIBLE_MS = 3600;

type Screen = 'title' | 'armory' | 'levelup' | 'shrine' | 'chest' | 'pause' | 'end';

const TONE_ACCENTS: Readonly<Record<PerkTone, string>> = {
  weapon: '#7ec8e3',
  relic: '#9b8afb',
  evolution: '#ffd18c',
  supply: '#e05a4f',
};

/** Portrait busts fill the lower 40 rows of their 64x64 cell. */
const BUST_CROP_TOP = 24;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function group(className: string, ...children: readonly Node[]): HTMLDivElement {
  const node = el('div', className);
  node.append(...children);
  return node;
}

function button(className: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function display(tag: 'h1' | 'h2' | 'span', className: string, text: string, metal: DisplayMetal): HTMLElement {
  const node = el(tag, className);
  setDisplayText(node, text, metal);
  return node;
}

function actionButton(className: string, label: string, act: string, onClick: () => void): HTMLButtonElement {
  const node = button(className, onClick);
  node.dataset['act'] = act;
  node.textContent = label;
  return node;
}

/** Brass slab with a struck display label. */
function ctaButton(label: string, act: string, onClick: () => void): HTMLButtonElement {
  const node = button('cta-btn', onClick);
  node.dataset['act'] = act;
  node.append(display('span', 'cta-label', label, 'ink'));
  return node;
}

/** Native atlas sprite at `zoom` CSS px per art pixel. */
function sprite(
  atlas: LoadedAtlas,
  key: string,
  category: AtlasCategory,
  zoom: number,
  className = '',
  cropTop = 0,
): HTMLCanvasElement {
  const canvas = el('canvas', `pixel-art k-sprite ${className}`);
  if (!blitAtlasEntryToCanvas(canvas, atlas, key, category, cropTop)) {
    canvas.width = 1;
    canvas.height = 1;
  }
  canvas.style.setProperty('--w', String(canvas.width));
  canvas.style.setProperty('--h', String(canvas.height));
  canvas.style.setProperty('--zoom', String(zoom));
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

function bust(atlas: LoadedAtlas, hero: HeroDefinition): HTMLDivElement {
  return group(
    'hero-portrait-frame',
    sprite(atlas, hero.portraitKey, 'hero_portrait', 3, 'hero-portrait-canvas', BUST_CROP_TOP),
  );
}

function heroDetails(atlas: LoadedAtlas, hero: HeroDefinition): HTMLDivElement {
  const stats = el('div', 'hero-stats');
  for (const badge of heroBadges(hero)) {
    const chip = el('span', 'k-chip');
    chip.append(el('b', '', badge.value), ` ${badge.label}`);
    stats.append(chip);
  }
  return group(
    'hero-meta',
    el('div', 'hero-name', hero.name),
    el('div', 'hero-role', hero.title),
    stats,
    group(
      'hero-weapon-row',
      group('k-well hero-weapon-well', sprite(atlas, `icon.weapon.${hero.starterWeapon}`, 'icon', 2)),
      el('span', 'hero-weapon-name', CORE_WEAPONS[hero.starterWeapon].name),
    ),
  );
}

/** Weapon slots in a build: the HUD and the run ledger both show all six. */
const WEAPON_SLOTS = 6;

/** Reel decoys that whip past before the prize lands. */
const DECOY_ICONS: readonly string[] = [
  ...Object.keys(CORE_WEAPONS).map((id) => `icon.weapon.${id}`),
  ...Object.keys(PASSIVE_RELICS).map((id) => `icon.passive.${id}`),
];
const DECOY_COUNT = 9;

/** Crisp 1x pixel-stepped golden sunburst rays baked onto a small canvas (zero gradients/blur). */
function createSunburstCanvas(isEvo: boolean): HTMLCanvasElement {
  const canvas = el('canvas', `pixel-art chest-sunburst-canvas${isEvo ? ' is-evo' : ''}`);
  const w = 140;
  const h = 48;
  canvas.width = w;
  canvas.height = h;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    const cx = Math.floor(w / 2);
    const cy = h - 4;
    const rayCount = isEvo ? 12 : 9;
    for (let r = 0; r < rayCount; r += 1) {
      const ang = -Math.PI + ((r + 0.5) * Math.PI) / rayCount;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const bright = r % 2 === 0;
      for (let dist = 8; dist <= 66; dist += 2) {
        const px = Math.round(cx + dx * dist);
        const py = Math.round(cy + dy * dist * 0.72);
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const thickness = dist > 40 ? 4 : dist > 20 ? 3 : 2;
        ctx.fillStyle = bright
          ? dist < 34
            ? '#ffd78a'
            : '#f0a34a'
          : isEvo
            ? '#e05a4f'
            : '#c98a3a';
        ctx.globalAlpha = bright ? Math.max(0.24, 0.72 - dist * 0.007) : Math.max(0.16, 0.48 - dist * 0.005);
        ctx.fillRect(px - Math.floor(thickness / 2), py - 1, thickness, 2);
      }
    }
    ctx.globalAlpha = 1;
  }
  return canvas;
}

export function createOverlayController(mount: HTMLElement, callbacks: OverlayCallbacks): OverlayController {
  const layer = document.createElement('section');
  layer.id = 'ui-overlay-layer';
  layer.className = 'ui-overlay-layer';
  mount.appendChild(layer);

  // Lives outside the rebuilt layer so screen syncs never wipe an in-flight notice.
  const notice = el('div', 'ui-notice');
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  notice.hidden = true;
  mount.appendChild(notice);
  let noticeTimer: number | undefined;

  let selectedHeroIndex = 0;
  let selectedBiomeIndex = 0;
  let armoryOpen = false;
  let lastRenderKey = '';
  let lastState: Readonly<SimState> | null = null;
  let lastAtlas: LoadedAtlas | null = null;
  /** Re-applies selection to the live screen without rebuilding it (no replayed entrances). */
  let paintSelection: () => void = () => {};
  let navItems: readonly HTMLButtonElement[] = [];
  let navIndex = 0;
  const confirmGuard = new ConfirmGuard(
    (armed) => {
      for (const node of layer.querySelectorAll<HTMLButtonElement>('button[data-confirm]')) {
        const on = node.dataset['act'] === armed;
        node.textContent = (on ? node.dataset['confirm'] : node.dataset['label']) ?? '';
        node.classList.toggle('is-armed', on);
      }
    },
    { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (id) => window.clearTimeout(id) },
  );

  const getSelectedHero = (): HeroId => HERO_ROSTER[selectedHeroIndex]?.id ?? 'lantern_knight';
  const getSelectedBiome = (): BiomeId => BIOME_ROSTER[selectedBiomeIndex]?.id ?? 'ashwood_courtyard';

  function resetLayer(className: string): void {
    confirmGuard.disarm();
    layer.textContent = '';
    layer.onclick = null;
    layer.className = className;
    layer.style.backgroundImage = '';
    layer.scrollTop = 0;
    paintSelection = () => {};
    navItems = [];
    navIndex = 0;
  }

  function openScreen(screen: Screen, content: HTMLElement, extraClass = ''): void {
    const kind = screen === 'title' ? 'is-title' : 'is-modal';
    resetLayer(`ui-overlay-layer is-visible ${kind} screen-${screen} ${extraClass}`.trim());
    layer.append(content);
  }

  /** Makes `items` one keyboard / gamepad / mouse / Tab selection with a single lit item. */
  function bindNav(items: readonly HTMLButtonElement[]): void {
    navItems = items;
    paintSelection = () => {
      items.forEach((item, index) => item.classList.toggle('is-selected', index === navIndex));
    };
    paintSelection();
  }

  function selectNavTarget(target: EventTarget | null): void {
    const item = target instanceof Element ? target.closest('button') : null;
    const index = item ? navItems.indexOf(item) : -1;
    if (index < 0 || index === navIndex) return;
    navIndex = index;
    confirmGuard.disarm();
    paintSelection();
  }
  layer.addEventListener('pointermove', (event) => {
    // A menu opening under a parked cursor fires synthetic moves; only real travel may select
    const traveled = event.movementX !== 0 || event.movementY !== 0;
    if (event.pointerType === 'mouse' && traveled) selectNavTarget(event.target);
  });
  layer.addEventListener('focusin', (event) => selectNavTarget(event.target));
  // Enter and Space already reach the selection through `handleNav`; the browser's own activation of a
  // focused button on top of that would count as a second press
  layer.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') event.preventDefault();
  });
  layer.addEventListener('keyup', (event) => {
    if (event.key === ' ') event.preventDefault();
  });
  // An armed button stands down as soon as attention moves elsewhere. iOS never focuses a tapped
  // button, so a press anywhere else counts as leaving too.
  const leaveGuarded = (event: Event): void => {
    const armed = layer.querySelector('.is-armed');
    if (!armed || !(event.target instanceof Node)) return;
    const onArmed = armed.contains(event.target);
    if (event.type === 'focusout' ? onArmed : !onArmed) confirmGuard.disarm();
  };
  layer.addEventListener('pointerdown', leaveGuarded);
  layer.addEventListener('focusout', leaveGuarded);

  /** A run-ending button: the first tap arms it, the second runs `onConfirm`. */
  function guardedButton(className: string, label: string, armedLabel: string, act: string, onConfirm: () => void): HTMLButtonElement {
    const node = actionButton(className, label, act, () => {
      if (confirmGuard.press(act)) onConfirm();
    });
    node.dataset['label'] = label;
    node.dataset['confirm'] = armedLabel;
    return node;
  }

  function moveNav(delta: number): void {
    if (navItems.length === 0) return;
    navIndex = (navIndex + delta + navItems.length) % navItems.length;
    confirmGuard.disarm();
    paintSelection();
    navItems[navIndex]?.scrollIntoView({ block: 'nearest' });
  }

  function vignette(color: string, center: number, edge: number): void {
    layer.style.backgroundImage = bakeVignette(window.innerWidth, window.innerHeight, color, center, edge);
  }

  // ---------------------------------------------------------------- Title

  function selectHero(index: number): void {
    selectedHeroIndex = (index + HERO_ROSTER.length) % HERO_ROSTER.length;
    callbacks.onSelectHero(getSelectedHero());
    paintSelection();
  }

  function selectBiome(index: number): void {
    selectedBiomeIndex = (index + BIOME_ROSTER.length) % BIOME_ROSTER.length;
    callbacks.onSelectBiome(getSelectedBiome());
    paintSelection();
  }

  function buildHeroCard(atlas: LoadedAtlas, hero: HeroDefinition, index: number): HTMLButtonElement {
    const card = button('hero-card k-card', () => selectHero(index));
    card.dataset['heroId'] = hero.id;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-label', `${hero.name}, ${hero.title}. ${hero.blurb}`);
    tintChrome(card, hero.accentHex);
    card.append(bust(atlas, hero), heroDetails(atlas, hero));
    return card;
  }

  function buildBiomeCard(atlas: LoadedAtlas, biome: BiomeDefinition, index: number, cleared: boolean): HTMLButtonElement {
    const card = button(`biome-card k-card${cleared ? ' is-cleared' : ''}`, () => selectBiome(index));
    card.dataset['biomeId'] = biome.id;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-label', `Stage ${biome.stageRoman}, ${biome.name}.${cleared ? ' Cleared.' : ''} Boss: ${biome.bossName}`);
    tintChrome(card, biome.accentHex);
    card.style.setProperty('--floor', biome.bgDeep);
    card.style.setProperty('--glow', biome.lightColor);

    const swatches = el('span', 'biome-swatches');
    for (const hex of biome.swatches) {
      const chip = el('i', '');
      chip.style.background = hex;
      swatches.append(chip);
    }
    const stageTag = el('span', 'biome-stage-tag', cleared ? `Stage ${biome.stageRoman} *` : `Stage ${biome.stageRoman}`);
    const topRight = cleared
      ? group('biome-top-right', el('span', 'biome-clear-crest', 'CLEARED'), swatches)
      : swatches;
    const boss = el('div', 'biome-boss-name');
    boss.append(createSkull(biome.accentHex), el('span', '', biome.bossName));
    card.append(
      group('k-well biome-boss-frame', sprite(atlas, biome.bossSpriteKey, 'boss', 2)),
      group(
        'biome-info',
        group('biome-top-row', stageTag, topRight),
        el('div', 'biome-name', biome.name),
        boss,
      ),
    );
    return card;
  }

  function renderTitle(atlas: LoadedAtlas): void {
    const vault = callbacks.getMetaVault();
    const torch = (): HTMLCanvasElement => sprite(atlas, 'prop.brazier', 'prop', 4, 'crest-torch', 8);
    const rule = group('crest-rule', createSpearRule(false), createSkull('#f4a259'), createSpearRule(true));
    const crest = el('header', 'title-crest');
    crest.append(torch(), group('crest-mark', display('h1', 'title-logo', 'KRUNKED SURVIVORS', 'brass'), rule), torch());

    const heroGrid = el('div', 'hero-grid');
    heroGrid.setAttribute('role', 'radiogroup');
    heroGrid.setAttribute('aria-label', 'Select hero');
    const heroCards = HERO_ROSTER.map((hero, index) => buildHeroCard(atlas, hero, index));
    heroGrid.append(...heroCards);

    // Phones: hero cards collapse to face tabs and this plate carries the chosen hero's details
    const dossiers = HERO_ROSTER.map((hero) => {
      const plate = group('hero-dossier', bust(atlas, hero), heroDetails(atlas, hero));
      tintChrome(plate, hero.accentHex);
      return plate;
    });

    const biomeGrid = el('div', 'biome-grid');
    biomeGrid.setAttribute('role', 'radiogroup');
    biomeGrid.setAttribute('aria-label', 'Select stage');
    const biomeCards = BIOME_ROSTER.map((biome, index) =>
      buildBiomeCard(atlas, biome, index, vault.records.clearedBiomes.includes(biome.id)),
    );
    biomeGrid.append(...biomeCards);
    const stageNote = el('div', 'stage-note');

    const start = ctaButton('ENTER THE NIGHT', 'start', () => callbacks.onStartRun(getSelectedHero(), getSelectedBiome()));
    start.id = 'btn-start-run';

    const armoryBtn = button('sec-btn armory-open-btn', () => setArmoryOpen(true));
    armoryBtn.id = 'btn-open-armory';
    armoryBtn.dataset['act'] = 'armory';
    armoryBtn.setAttribute('aria-label', `Open Armory PowerUps (${vault.gold} gold)`);
    armoryBtn.append(
      sprite(atlas, 'pickup.gold_pouch', 'pickup', 2, 'armory-btn-coin'),
      el('span', 'armory-btn-label', 'ARMORY'),
      el('span', 'armory-btn-gold', `${formatCount(vault.gold)}G`),
    );

    const footerRow = group('title-footer-row', start, armoryBtn);
    const footer = el('footer', 'title-footer');
    footer.append(footerRow, el('div', 'title-hint', 'Arrows pick hero & stage   Enter plays   Armory upgrades   F9 tools'));

    openScreen('title', group('title-shell', crest, heroGrid, group('hero-dossiers', ...dossiers), biomeGrid, stageNote, footer));

    paintSelection = () => {
      heroCards.forEach((card, index) => {
        const on = index === selectedHeroIndex;
        card.classList.toggle('is-selected', on);
        card.setAttribute('aria-checked', String(on));
        dossiers[index]!.classList.toggle('is-active', on);
      });
      biomeCards.forEach((card, index) => {
        const on = index === selectedBiomeIndex;
        card.classList.toggle('is-selected', on);
        card.setAttribute('aria-checked', String(on));
      });
      const hero = getHeroById(getSelectedHero());
      const biome = getBiomeById(getSelectedBiome());
      stageNote.style.setProperty('--accent', biome.accentHex);
      stageNote.replaceChildren(el('b', '', biome.name), createSkull(biome.accentHex), el('span', '', biome.bossName));
      start.setAttribute('aria-label', `Enter the night as ${hero.name}, stage ${biome.stageRoman}`);
    };
    paintSelection();
    vignette('#07080d', 0, 0.62);
  }

  // ---------------------------------------------------------------- Armory (PowerUps)

  function buildArmoryCard(atlas: LoadedAtlas, spec: ArmoryUpgradeSpec, vault: MetaVault, index: number): HTMLButtonElement {
    const rank = vault.ranks[spec.id] ?? 0;
    const nextCost = getNextArmoryUpgradeCost(spec.id, rank);
    const maxed = nextCost === null;
    const affordable = nextCost !== null && vault.gold >= nextCost;
    const card = button(
      `armory-card k-card${maxed ? ' is-maxed' : affordable ? ' is-affordable' : ' is-locked'}`,
      () => {
        navIndex = index;
        if (callbacks.onBuyArmoryUpgrade(spec.id) && lastState && lastAtlas) {
          syncNow(lastState, lastAtlas, index);
        } else {
          paintSelection();
        }
      },
    );
    card.dataset['upgradeId'] = spec.id;
    card.setAttribute('aria-disabled', String(!affordable));
    card.setAttribute(
      'aria-label',
      `${spec.name}, rank ${rank} of ${spec.maxRank}, ${spec.shortEffect}. ${maxed ? 'Maxed.' : `Cost ${nextCost} gold.`}`,
    );
    tintChrome(card, maxed ? '#ffd18c' : spec.accentHex);
    card.style.setProperty('--tone', spec.accentHex);

    const pips = el('div', 'armory-pips');
    for (let i = 0; i < spec.maxRank; i += 1) {
      pips.append(el('i', i < rank ? 'is-lit' : ''));
    }
    pips.append(el('span', 'armory-rank-num', `${rank}/${spec.maxRank}`));

    const costText = maxed ? 'MAXED' : `${formatCount(nextCost)}G`;
    const costBar = group('armory-cost-bar', el('span', 'armory-cost-text', costText));

    card.append(
      group(
        'armory-card-top',
        group('k-well armory-icon-box', sprite(atlas, spec.iconKey, 'icon', 2)),
        group('armory-card-meta', el('div', 'armory-card-name', spec.name), el('div', 'armory-card-effect', spec.shortEffect)),
      ),
      pips,
      costBar,
    );
    return card;
  }

  function renderArmory(atlas: LoadedAtlas, preserveNavIndex = 0): void {
    const vault = callbacks.getMetaVault();
    const spent = computeTotalSpentGold(vault.ranks);

    const goldPlaque = group(
      'armory-vault-gold',
      sprite(atlas, 'pickup.gold_pouch', 'pickup', 2),
      el('strong', '', formatCount(vault.gold)),
      el('span', '', 'GOLD'),
    );
    const head = group('armory-head', display('h2', 'screen-title armory-title', 'ARMORY', 'brass'), goldPlaque);

    const records = el('div', 'armory-records');
    const runsChip = el('span', 'k-chip');
    runsChip.append('RUNS ', el('b', '', String(vault.records.totalRuns)));
    const timeChip = el('span', 'k-chip');
    timeChip.append('BEST ', el('b', '', formatClock(vault.records.bestTimeSec)));
    const killsChip = el('span', 'k-chip');
    killsChip.append('KILLS ', el('b', '', formatCount(vault.records.bestKills)));
    records.append(runsChip, timeChip, killsChip);

    for (const biome of BIOME_ROSTER) {
      const cleared = vault.records.clearedBiomes.includes(biome.id);
      const crest = el('span', `k-chip armory-crest${cleared ? ' is-cleared' : ''}`, `${biome.stageRoman} ${cleared ? 'CLEAR' : '--'}`);
      records.append(crest);
    }

    const cards = ARMORY_UPGRADES.map((spec, index) => buildArmoryCard(atlas, spec, vault, index));
    const grid = group('armory-grid', ...cards);

    const refundLabel = spent > 0 ? `REFUND ALL (+${formatCount(spent)}G)` : 'REFUND ALL';
    const refundBtn = actionButton(`sec-btn is-danger armory-refund-btn${spent <= 0 ? ' is-empty' : ''}`, refundLabel, 'refund', () => {
      if (callbacks.onRefundArmory() && lastState && lastAtlas) {
        syncNow(lastState, lastAtlas, navIndex);
      }
    });
    refundBtn.id = 'btn-armory-refund';
    refundBtn.setAttribute('aria-disabled', String(spent <= 0));

    const backBtn = ctaButton('BACK', 'back', () => setArmoryOpen(false));
    backBtn.classList.add('armory-back-btn');
    backBtn.id = 'btn-armory-back';

    const panel = group(
      'modal-shell k-panel armory-shell',
      head,
      records,
      grid,
      group('armory-actions', refundBtn, backBtn),
    );

    openScreen('armory', panel);
    const items = [...cards, refundBtn, backBtn];
    navIndex = Math.max(0, Math.min(items.length - 1, preserveNavIndex));
    bindNav(items);
    vignette('#0c0a08', 0.56, 0.9);
  }

  // ---------------------------------------------------------------- Level up

  function buildPerkCard(atlas: LoadedAtlas, offer: PerkOffer, index: number): HTMLButtonElement {
    const model = describePerk(offer);
    const ready = model.synergy?.ready ?? false;
    const gilded = model.gilded;
    const card = button(
      `perk-card k-card${ready ? ' is-evo-ready' : ''}${gilded ? ' is-gilded' : ''}`,
      () => callbacks.onChoosePerk(index),
    );
    card.dataset['perkIndex'] = String(index);
    if (gilded) card.dataset['gilded'] = 'true';
    tintChrome(card, gilded ? '#ffd166' : ready ? TONE_ACCENTS.evolution : TONE_ACCENTS[model.tone]);
    card.style.setProperty('--tone', gilded ? '#ffd166' : TONE_ACCENTS[model.tone]);

    const key = el('span', 'perk-key', String(index + 1));
    key.setAttribute('aria-hidden', 'true');
    const body = group('perk-body', el('div', 'perk-title', offer.title));
    if (model.pips) {
      const { filled, max } = model.pips;
      const pips = el('div', 'perk-pips');
      for (let i = 0; i < max; i += 1) {
        pips.append(el('i', i < filled ? 'is-lit' : i < offer.nextLevel ? 'is-next' : ''));
      }
      pips.append(el('span', 'perk-level', `Lv ${offer.nextLevel}`));
      body.append(pips);
    }
    const deltas = el('div', 'perk-deltas');
    for (const chip of model.chips) deltas.append(el('span', 'k-chip perk-delta-line', chip));
    body.append(deltas);
    if (model.note) body.append(el('div', 'perk-note', model.note));
    if (model.synergy) {
      const synergy = el('div', `perk-synergy${ready ? ' is-ready' : ''}`);
      if (model.synergy.iconKey) synergy.append(sprite(atlas, model.synergy.iconKey, 'icon', 2));
      synergy.append(group('perk-synergy-copy', el('b', '', model.synergy.label), el('span', '', model.synergy.detail)));
      body.append(synergy);
    }
    const banner = group('perk-banner', el('span', 'perk-type', model.banner));
    if (model.gildedTag) banner.append(el('span', 'perk-lucky-tag', model.gildedTag));
    banner.append(key);
    card.append(
      banner,
      group('k-well perk-icon-box', sprite(atlas, offer.iconKey, 'icon', 4)),
      body,
    );
    return card;
  }

  function renderLevelUp(state: Readonly<SimState>, atlas: LoadedAtlas): void {
    const cards = state.perkOffers.map((offer, index) => buildPerkCard(atlas, offer, index));
    const head = group(
      'screen-head',
      display('h2', 'screen-title', 'LEVEL UP', 'brass'),
      el('div', 'screen-sub', `Level ${state.player.level}: choose your reward`),
    );

    const rerolls = state.player.rerollsLeft;
    const rerollBtn = button(`sec-btn reroll-btn${rerolls <= 0 ? ' is-depleted' : ''}`, () => {
      callbacks.onRerollPerks();
    });
    rerollBtn.id = 'btn-reroll-perks';
    rerollBtn.dataset['act'] = 'reroll';
    rerollBtn.setAttribute('aria-disabled', String(rerolls <= 0));
    rerollBtn.setAttribute('aria-label', `Reroll perks (${rerolls} remaining)`);
    const rerollKey = el('span', 'perk-key reroll-key', 'R');
    rerollKey.setAttribute('aria-hidden', 'true');
    rerollBtn.append(
      sprite(atlas, 'icon.passive.gilded_die', 'icon', 2, 'reroll-die-icon'),
      el('span', 'reroll-label', `REROLL (${rerolls})`),
      rerollKey,
    );

    openScreen(
      'levelup',
      group('levelup-shell', head, group('perk-grid', ...cards), group('levelup-footer', rerollBtn)),
    );
    bindNav([...cards, rerollBtn]);
    vignette('#07080d', 0.6, 0.9);
  }

  // ---------------------------------------------------------------- Runic shrine blessing

  function buildShrineCard(atlas: LoadedAtlas, offer: ShrineBlessingOffer, index: number): HTMLButtonElement {
    const card = button(
      `perk-card k-card is-shrine${offer.cursed ? ' is-cursed' : ''}`,
      () => callbacks.onChooseShrineBlessing(index),
    );
    card.dataset['shrineIndex'] = String(index);
    card.dataset['blessingId'] = offer.id;
    if (offer.cursed) card.dataset['cursed'] = 'true';
    tintChrome(card, offer.accentHex);
    card.style.setProperty('--tone', offer.accentHex);

    const key = el('span', 'perk-key', String(index + 1));
    key.setAttribute('aria-hidden', 'true');
    const banner = group('perk-banner', el('span', 'perk-type', offer.cursed ? 'CURSED PACT' : 'SHRINE BOON'));
    if (offer.cursed) {
      const label = offer.currentStacks > 0 ? `RISK / REWARD x${offer.currentStacks + 1}` : 'RISK / REWARD';
      banner.append(el('span', 'perk-cursed-tag', label));
    } else if (offer.currentStacks > 0) {
      banner.append(el('span', 'perk-stack-tag', `STACK x${offer.currentStacks + 1}`));
    }
    banner.append(key);

    const deltas = el('div', 'perk-deltas');
    for (const chip of offer.chips) {
      deltas.append(el('span', 'k-chip perk-delta-line', chip));
    }
    if (offer.drawbackChip) {
      deltas.append(el('span', 'k-chip perk-delta-line is-drawback', offer.drawbackChip));
    }
    const body = group(
      'perk-body',
      el('div', 'perk-title', offer.title),
      deltas,
      el('div', 'perk-note', offer.note),
    );
    card.append(
      banner,
      group('k-well perk-icon-box', sprite(atlas, offer.iconKey, offer.iconCategory, 4)),
      body,
    );
    return card;
  }

  function renderShrineBlessing(state: Readonly<SimState>, atlas: LoadedAtlas): void {
    const cards = state.shrineOffers.map((offer, index) => buildShrineCard(atlas, offer, index));
    const head = group(
      'screen-head',
      display('h2', 'screen-title', 'RUNIC SHRINE BLESSING', 'frost'),
      el('div', 'screen-sub', 'Permanent oath for this run'),
    );
    openScreen('shrine', group('levelup-shell shrine-shell', head, group('perk-grid', ...cards)));
    bindNav(cards);
    vignette('#06111a', 0.58, 0.9);
  }

  function buildShrineBoonsStrip(state: Readonly<SimState>): HTMLDivElement | null {
    const boons = summarizeShrineBlessings(state);
    if (boons.length === 0) return null;
    const strip = el('div', 'shrine-boons-strip');
    for (const boon of boons) {
      strip.append(el('span', `k-chip ${boon.cursed ? 'is-cursed-chip' : 'is-shrine-chip'}`, boon.label));
    }
    return strip;
  }

  // ---------------------------------------------------------------- Chest

  function buildReel(atlas: LoadedAtlas, reward: ChestRewardEntry, index: number): HTMLDivElement {
    const row = el('div', `chest-reward-item${reward.isEvolution ? ' is-evo-slot' : ''}`);
    tintChrome(row, reward.accentHex);
    row.style.setProperty('--reel-index', String(index));

    const strip = group('reel-strip', sprite(atlas, reward.iconKey, 'icon', 4));
    for (let i = 0; i < DECOY_COUNT; i += 1) {
      strip.append(sprite(atlas, DECOY_ICONS[(index * 5 + i * 3) % DECOY_ICONS.length]!, 'icon', 4));
    }
    row.append(
      group('k-well reel-window', strip),
      group(
        'chest-reward-info',
        el('span', `perk-badge${reward.isEvolution ? ' is-evo-badge' : ''}`, reward.badge),
        el('div', 'chest-reward-title', reward.title),
        el('div', 'reel-gold-tag', `+${reward.goldBonus} gold`),
      ),
    );
    return row;
  }

  function renderChest(state: Readonly<SimState>, atlas: LoadedAtlas): void {
    const reveal = state.chestReveal;
    if (!reveal) return;
    const grand = reveal.hasEvolution || reveal.count === 5;
    const spectacle = reveal.hasEvolution || reveal.count >= 3;
    const headline = reveal.hasEvolution
      ? 'EVOLUTION FORGED!'
      : reveal.count === 5
        ? 'GRAND JACKPOT!'
        : reveal.count === 3
          ? 'JACKPOT!'
          : 'TREASURE';

    const stage = el('div', `chest-burst-stage${spectacle ? ' is-spectacle' : ''}`);
    if (spectacle) {
      stage.append(createSunburstCanvas(reveal.hasEvolution));
    }
    stage.append(sprite(atlas, reveal.tierSprite, 'chest', 4, 'chest-hero-canvas'));
    const sparks = grand ? 5 : reveal.count === 3 ? 3 : 1;
    for (let i = 0; i < sparks; i += 1) {
      const key = i % 2 === 0 ? 'pickup.vfx_spark_gold' : 'pickup.vfx_coins';
      stage.append(sprite(atlas, key, 'pickup', 2, `chest-spark chest-spark-${i}`));
    }
    if (spectacle) {
      const jets = grand ? 8 : 6;
      for (let i = 0; i < jets; i += 1) {
        const key = i % 3 === 0 ? 'pickup.vfx_spark_gold' : 'pickup.vfx_coins';
        stage.append(sprite(atlas, key, 'pickup', 2, `chest-coin-jet chest-coin-jet-${i}`));
      }
    }
    const goldRow = group('chest-gold-row', el('div', 'chest-gold-readout', `+${reveal.totalGold} gold`));
    if (reveal.count >= 3) {
      goldRow.append(el('span', 'chest-fever-tag', 'GOLD FEVER!'));
    }
    const copy = group(
      'chest-copy',
      display('h2', 'screen-title chest-title', headline, grand ? 'gold' : 'brass'),
      goldRow,
    );
    const panel = group(
      `modal-shell k-panel chest-shell tier-${reveal.count}${reveal.hasEvolution ? ' has-evolution' : ''}`,
      group('chest-head', stage, copy),
    );

    const evolved = [...reveal.rewards].reverse().find((reward) => reward.isEvolution);
    if (evolved?.evolutionFormula) {
      panel.append(
        group('evo-highlight-banner', el('b', '', evolved.title), el('span', '', evolved.evolutionFormula)),
      );
    }

    // Clicks bubble to the layer, so the button and the whole backdrop claim through one path
    const claim = ctaButton(reveal.hasEvolution ? 'WIELD IT' : 'CLAIM ALL', 'claim', () => {});
    claim.id = 'btn-claim-chest';
    panel.append(
      group(`chest-rewards count-${reveal.count}`, ...reveal.rewards.map((reward, index) => buildReel(atlas, reward, index))),
      claim,
      el('div', 'title-hint', 'Tap anywhere or press Enter'),
    );

    openScreen('chest', panel, 'is-chest-modal');
    layer.onclick = (event) => {
      event.stopPropagation();
      callbacks.onDismissChest();
    };
    vignette(grand ? '#1c0f06' : '#07080d', 0.6, 0.92);
  }

  // ---------------------------------------------------------------- Pause

  function renderPause(state: Readonly<SimState>): void {
    const biome = getBiomeById(state.biomeId);
    const resume = ctaButton('RESUME', 'resume', () => callbacks.onResume());
    const restart = guardedButton('sec-btn', 'Restart run', 'CONFIRM RESTART?', 'restart', () =>
      callbacks.onStartRun(state.heroId, state.biomeId),
    );
    const quit = guardedButton('sec-btn is-danger', 'Quit to title', 'CONFIRM QUIT?', 'title', () => callbacks.onReturnTitle());
    const tools = actionButton('sec-btn is-quiet', 'Playtest tools (F9)', 'drawer', () => callbacks.onOpenDrawer());

    const status = el('div', 'pause-status');
    const facts = [biome.shortName, formatClock(state.elapsedSec), `Lv ${state.player.level}`, `${formatCount(state.kills)} kills`];
    for (const fact of facts) status.append(el('span', 'k-chip', fact));

    const boonsStrip = buildShrineBoonsStrip(state);
    const panel = group(
      'modal-shell k-panel pause-shell',
      display('h2', 'screen-title', 'PAUSED', 'bone'),
      status,
      ...(boonsStrip ? [boonsStrip] : []),
      resume,
      callbacks.audioControls,
      group('modal-actions', restart, quit, tools),
    );
    openScreen('pause', panel);
    bindNav([resume, ...callbacks.audioControls.querySelectorAll('button'), restart, quit, tools]);
    vignette('#07080d', 0.62, 0.9);
  }

  // ---------------------------------------------------------------- Run summary

  function statTile(label: string, value: string, icon: HTMLCanvasElement): HTMLDivElement {
    return group('stat-tile', icon, group('stat-copy', el('strong', '', value), el('span', '', label)));
  }

  function buildLedger(state: Readonly<SimState>, atlas: LoadedAtlas): HTMLDivElement {
    const list = el('ol', 'ledger-list');
    summarizeRun(state).forEach((row, index) => {
      const top = index === 0 && row.damage > 0;
      const item = el('li', `ledger-row${top ? ' is-top' : ''}${row.evolved ? ' is-evolved' : ''}`);
      item.style.setProperty('--meter', String(row.meter));
      item.style.setProperty('--row', String(index));
      const bar = el('div', 'ledger-bar');
      bar.append(el('i', ''));
      item.append(
        group('k-well ledger-icon', sprite(atlas, row.iconKey, row.iconCategory, 2)),
        group(
          'ledger-main',
          group(
            'ledger-line',
            el('span', 'ledger-name', row.name),
            el('span', 'ledger-level', row.level === null ? 'Pickup' : `${row.evolved ? 'Rank' : 'Lv'} ${row.level}`),
          ),
          bar,
        ),
        group(
          'ledger-damage',
          el('strong', '', row.control ? 'Control' : formatCount(row.damage)),
          el('span', '', row.control ? '' : `${Math.round(row.share * 100)}%`),
        ),
        el('strong', 'ledger-kills', formatCount(row.kills)),
      );
      list.append(item);
    });
    // Unused slots stay visible as empty wells, like the HUD's, so a short build still fills the ledger
    for (let i = list.childElementCount; i < WEAPON_SLOTS; i += 1) {
      const empty = el('li', 'ledger-row is-empty');
      empty.setAttribute('aria-hidden', 'true');
      empty.append(group('k-well ledger-icon', sprite(atlas, 'icon.weapon.arc_whip', 'icon', 2)), el('div', 'ledger-bar'));
      list.append(empty);
    }
    const head = group('ledger-head', el('span', '', 'Source'), el('span', '', 'Damage'), el('span', '', 'Kills'));
    return group('end-ledger', head, list);
  }

  function renderEnd(state: Readonly<SimState>, atlas: LoadedAtlas): void {
    const victory = state.mode === 'victory';
    const biome = getBiomeById(state.biomeId);
    const hero = getHeroById(state.heroId);

    const portrait = group(
      'end-portrait',
      bust(atlas, hero),
      group('hero-meta', el('div', 'hero-name', hero.name), el('div', 'hero-role', `Stage ${biome.stageRoman}: ${biome.shortName}`)),
    );
    tintChrome(portrait, victory ? '#ffd18c' : '#e05a4f');
    const stats = group(
      'end-stats',
      statTile('Time', formatClock(state.elapsedSec), sprite(atlas, 'pickup.stopwatch', 'pickup', 2)),
      statTile('Level', String(state.player.level), sprite(atlas, 'pickup.xp_prismatic', 'pickup', 2)),
      statTile('Kills', formatCount(state.kills), createSkull()),
      statTile('Gold', formatCount(state.gold), sprite(atlas, 'pickup.gold_pouch', 'pickup', 2)),
    );

    const vault = callbacks.getMetaVault();
    const retry = ctaButton('PLAY AGAIN', 'retry', () => callbacks.onStartRun(state.heroId, state.biomeId));
    const title = actionButton('sec-btn', 'Hero & stage select', 'title', () => callbacks.onReturnTitle());
    const armory = actionButton('sec-btn armory-end-btn', `Armory (${formatCount(vault.gold)}g)`, 'armory', () =>
      setArmoryOpen(true),
    );
    armory.id = 'btn-end-armory';
    const head = group(
      'screen-head',
      display('h2', 'screen-title end-title', victory ? 'NIGHT CONQUERED' : 'FALLEN', victory ? 'gold' : 'crimson'),
      el('div', 'screen-sub', victory ? biome.victoryEyebrow : 'Claimed by the night'),
    );
    const boonsStrip = buildShrineBoonsStrip(state);
    const panel = group(
      'modal-shell k-panel end-shell',
      group('end-body', group('end-side', portrait, stats), buildLedger(state, atlas)),
      ...(boonsStrip ? [boonsStrip] : []),
      group('modal-actions', retry, title, armory),
    );
    openScreen('end', group('end-wrap', head, panel), victory ? 'is-victory' : 'is-fallen');
    bindNav([retry, title, armory]);
    vignette(victory ? '#1c1206' : '#1a0509', 0.72, 0.95);
  }

  // ---------------------------------------------------------------- Sync & navigation

  function buildVaultKey(): string {
    const vault = callbacks.getMetaVault();
    const ranksKey = ARMORY_UPGRADES.map((u) => vault.ranks[u.id] ?? 0).join('');
    return `${vault.gold}:${vault.spentGold}:${vault.records.totalRuns}:${vault.records.clearedBiomes.join(',')}:${ranksKey}`;
  }

  function buildRenderKey(state: Readonly<SimState>, atlas: LoadedAtlas): string {
    const ready = atlas.ready ? '1' : '0';
    if (armoryOpen && (state.mode === 'title' || state.mode === 'gameover' || state.mode === 'victory')) {
      return `armory:${ready}:${buildVaultKey()}`;
    }
    switch (state.mode) {
      case 'playing':
        return 'playing';
      case 'title':
        return `title:${ready}:${buildVaultKey()}`;
      case 'level_up':
        return `lvl:${ready}:${state.player.level}:${state.pendingLevelUps}:${state.player.rerollsLeft}:${state.perkOffers.map((o) => `${o.id}:${o.currentLevel}:${o.synergyTag ?? ''}:${o.gilded ? o.gildedBonus?.kind ?? '1' : '0'}`).join(',')}`;
      case 'shrine_blessing':
        return `shrine:${ready}:${state.pendingShrineBlessings}:${state.shrineOffers.map((o) => `${o.id}:${o.currentStacks}`).join(',')}`;
      case 'chest':
        return `chest:${ready}:${state.chestReveal?.count ?? 0}:${state.chestReveal?.totalGold ?? 0}:${state.chestReveal?.hasEvolution ? 1 : 0}`;
      default: {
        const boonKey = Object.entries(state.player.shrineBlessings)
          .filter(([, count]) => (count ?? 0) > 0)
          .map(([id, count]) => `${id}=${count}`)
          .join(',');
        return `${state.mode}:${ready}:${state.biomeId}:${state.player.level}:${state.kills}:${state.gold}:${Math.floor(state.elapsedSec)}:${boonKey}:${buildVaultKey()}`;
      }
    }
  }

  function syncNow(state: Readonly<SimState>, atlas: LoadedAtlas, preserveArmoryNav = 0): void {
    lastState = state;
    lastAtlas = atlas;
    if (state.mode === 'playing' || state.mode === 'level_up' || state.mode === 'chest' || state.mode === 'shrine_blessing' || state.mode === 'paused') {
      armoryOpen = false;
    }
    const key = buildRenderKey(state, atlas);
    if (key === lastRenderKey) return;
    lastRenderKey = key;
    if (armoryOpen && (state.mode === 'title' || state.mode === 'gameover' || state.mode === 'victory')) {
      renderArmory(atlas, preserveArmoryNav);
    } else if (state.mode === 'playing') {
      resetLayer('ui-overlay-layer');
    } else if (state.mode === 'title') {
      renderTitle(atlas);
    } else if (state.mode === 'level_up') {
      renderLevelUp(state, atlas);
    } else if (state.mode === 'shrine_blessing') {
      renderShrineBlessing(state, atlas);
    } else if (state.mode === 'chest') {
      renderChest(state, atlas);
    } else if (state.mode === 'paused') {
      renderPause(state);
    } else {
      renderEnd(state, atlas);
    }
  }

  function setArmoryOpen(open: boolean): void {
    const canOpen = lastState === null || lastState.mode === 'title' || lastState.mode === 'gameover' || lastState.mode === 'victory';
    const next = open && canOpen;
    if (armoryOpen === next) return;
    armoryOpen = next;
    if (lastState && lastAtlas) {
      syncNow(lastState, lastAtlas, 0);
    }
  }

  return {
    sync(state, atlas) {
      syncNow(state, atlas, armoryOpen ? navIndex : 0);
    },
    handleNav(action, state) {
      if (armoryOpen) {
        if (action === 'cancel') {
          setArmoryOpen(false);
          return;
        }
        const cols = window.innerWidth <= 760 ? 2 : 4;
        const cardCount = ARMORY_UPGRADES.length;
        if (action === 'left') moveNav(-1);
        else if (action === 'right') moveNav(1);
        else if (action === 'up') {
          if (navIndex >= cardCount) {
            navIndex = navIndex === cardCount ? cardCount - cols : cardCount - 1;
            paintSelection();
            navItems[navIndex]?.scrollIntoView({ block: 'nearest' });
          } else if (navIndex < cols) {
            navIndex = navIndex < cols / 2 ? cardCount : cardCount + 1;
            paintSelection();
            navItems[navIndex]?.scrollIntoView({ block: 'nearest' });
          } else {
            moveNav(-cols);
          }
        } else if (action === 'down') {
          if (navIndex >= cardCount) {
            navIndex = navIndex === cardCount ? 0 : cols - 1;
            paintSelection();
            navItems[navIndex]?.scrollIntoView({ block: 'nearest' });
          } else if (navIndex + cols >= cardCount) {
            navIndex = navIndex % cols < cols / 2 ? cardCount : cardCount + 1;
            paintSelection();
            navItems[navIndex]?.scrollIntoView({ block: 'nearest' });
          } else {
            moveNav(cols);
          }
        } else if (action === 'confirm') navItems[navIndex]?.click();
        return;
      }
      if (state.mode === 'title') {
        if (action === 'left') selectHero(selectedHeroIndex - 1);
        else if (action === 'right') selectHero(selectedHeroIndex + 1);
        else if (action === 'up') selectBiome(selectedBiomeIndex - 1);
        else if (action === 'down') selectBiome(selectedBiomeIndex + 1);
        else if (action === 'slot1') selectBiome(0);
        else if (action === 'slot2') selectBiome(1);
        else if (action === 'slot3') selectBiome(2);
        else if (action === 'reroll') setArmoryOpen(true);
        else if (action === 'confirm') {
          if (document.activeElement instanceof HTMLElement && document.activeElement.id === 'btn-open-armory') {
            setArmoryOpen(true);
          } else {
            callbacks.onStartRun(getSelectedHero(), getSelectedBiome());
          }
        }
        return;
      }
      if (state.mode === 'chest') {
        if (action === 'confirm' || action === 'cancel') callbacks.onDismissChest();
        return;
      }
      if (state.mode === 'level_up') {
        const cardCount = state.perkOffers.length;
        if (action === 'reroll') {
          callbacks.onRerollPerks();
          return;
        }
        if (action === 'left' && cardCount > 0) {
          navIndex = navIndex >= cardCount ? cardCount - 1 : (navIndex - 1 + cardCount) % cardCount;
          paintSelection();
          return;
        }
        if (action === 'right' && cardCount > 0) {
          navIndex = navIndex >= cardCount ? 0 : (navIndex + 1) % cardCount;
          paintSelection();
          return;
        }
        if (action === 'up') moveNav(-1);
        else if (action === 'down') moveNav(1);
        else if (action === 'confirm') {
          if (navIndex < cardCount) callbacks.onChoosePerk(navIndex);
          else callbacks.onRerollPerks();
        } else if (action === 'slot1') callbacks.onChoosePerk(0);
        else if (action === 'slot2') callbacks.onChoosePerk(1);
        else if (action === 'slot3') callbacks.onChoosePerk(2);
        return;
      }
      if (action === 'left' || action === 'up') {
        moveNav(-1);
      } else if (action === 'right' || action === 'down') {
        moveNav(1);
      } else if (state.mode === 'shrine_blessing') {
        if (action === 'confirm') callbacks.onChooseShrineBlessing(navIndex);
        else if (action === 'slot1') callbacks.onChooseShrineBlessing(0);
        else if (action === 'slot2') callbacks.onChooseShrineBlessing(1);
        else if (action === 'slot3') callbacks.onChooseShrineBlessing(2);
      } else if (action === 'confirm') {
        navItems[navIndex]?.click();
      } else if (action === 'cancel') {
        if (state.mode === 'paused') callbacks.onResume();
        else if (state.mode === 'gameover' || state.mode === 'victory') callbacks.onReturnTitle();
      }
    },
    containsTarget(target) {
      return layer.classList.contains('is-visible') && target instanceof Node && layer.contains(target);
    },
    setSelectedHero(heroId) {
      const index = HERO_ROSTER.findIndex((hero) => hero.id === heroId);
      if (index < 0) return;
      selectedHeroIndex = index;
      paintSelection();
    },
    getSelectedHero,
    setSelectedBiome(biomeId) {
      const index = BIOME_ROSTER.findIndex((biome) => biome.id === biomeId);
      if (index < 0) return;
      selectedBiomeIndex = index;
      paintSelection();
    },
    getSelectedBiome,
    isArmoryOpen: () => armoryOpen,
    setArmoryOpen,
    showNotice(text) {
      notice.textContent = text;
      notice.hidden = false;
      // Restart the drop-in step animation for back-to-back notices
      notice.classList.remove('is-live');
      void notice.offsetWidth;
      notice.classList.add('is-live');
      window.clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => {
        notice.hidden = true;
        notice.classList.remove('is-live');
      }, NOTICE_VISIBLE_MS);
    },
  };
}
