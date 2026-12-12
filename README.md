# Krunked Survivors

Clean-room gothic pixel-art horde survivor built with zero runtime dependencies, strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`), and Vite, targeting Desktop browsers, Gamepad controllers, Safari iOS 14+ (iPhone portrait & landscape), and Tesla Chromium.

## Quick Start & Verification

Requires **Node.js 22+** (native `--experimental-strip-types` executes the same TypeScript modules across `tsc`, Vite, and `node --test`). Python 3.12+ with Playwright Chromium is required only for the optional browser verification scripts.

```bash
npm ci
npm run dev               # local Vite dev server (ephemeral/default port; never 4242/4319/5050)
npm run typecheck         # tsc --noEmit (strict + noUncheckedIndexedAccess)
npm run test              # unit tests across audio, contracts, sim, input, render, and ui
npm run build             # production Vite bundle into dist/ (base: './', es2020/chrome87/safari14)
npm run check:boundaries  # read-only gate schema, .gitignore, IP-firewall, and src/sim purity check
npm run verify            # runs typecheck -> test -> build -> check:boundaries sequentially
npm run preview           # preview built dist/ locally
```

Gate configuration in `.krunked-gate.json` declares strictly top-level `npmScripts` (`typecheck`, `check:boundaries`, `test`, `build`, `verify`).

### Browser Verification Suites (Playwright)

Run after `npm run build`. Each suite serves `dist/` read-only on an ephemeral loopback port (`127.0.0.1:0`), closes the server cleanly on exit, and writes proof PNGs exclusively under `%TEMP%`:

```bash
python scripts/verify-audio.py       # OfflineAudioContext signal/clip/hierarchy checks, biome OSTs, SND controls, 56-voice cap
python scripts/verify-menus.py       # Desktop, Tesla, iPhone portrait/landscape overlays, navigation, fit & 48 px touch targets
python scripts/verify-playwright.py  # Multi-viewport gameplay, atlas load, idle-gamepad drift rejection, post-F9/pause mouse recovery
python scripts/verify-wave2b.py      # FPS cap cycle, 4-frame sub-tick interpolation inside 1 sim tick, chest reel order, safe-area inset
python scripts/verify-waves.py       # Progressive Wave Director 4-event cycle, Hex Barrage telegraphs, F9 trigger & __KRUNKED_QA__ bridge
```

## GitHub Pages Deployment

The workflow at `.github/workflows/deploy.yml` runs `npm ci`, `npm run verify`, and static-bundle path checks on pull requests and pushes to `main` (plus manual `workflow_dispatch`), then deploys `dist/` (with `.nojekyll`) using the official GitHub Pages Actions (`configure-pages@v5`, `upload-pages-artifact@v3`, `deploy-pages@v4`).

- All assets resolve cleanly from repository subpaths via `base: './'` in `vite.config.ts` and relative `./art` atlas fetching in `src/assets/atlas.ts`.
- Ensure **Settings → Pages → Build and deployment → Source** is set to **GitHub Actions** on the GitHub repository so pushes to `main` publish directly to Pages.

## Controls

All devices feed `src/input/inputManager.ts` (polled at full render cadence, including `90` / `120` / uncapped Hz). Closing pause, `F9`, level-up, shrine blessing, or chest overlays runs frame-1 input restoration (`createRestoredInputState()` / `restoreAfterInterrupt()`) to clear stale edge latches, blur focused overlay buttons, and keep held movement or active pointer control responsive without hijacking.

| Platform | Movement & Aim | Menus & Card Selection | Pause / Playtest / Audio |
| --- | --- | --- | --- |
| **Desktop (Keyboard + Mouse)** | `WASD` or Arrow keys to move; hover mouse to aim facing direction; hold left-click and drag (`>= 6` logical px from center) to steer toward cursor. Keyboard/touch/gamepad always override mouse. | Arrow keys / `WASD` or mouse hover/click; `Enter` / `Space` to confirm; `1` / `2` / `3` quick-pick card slots; `Tab` supported in overlay focus flow. | `Esc` or `P` (or HUD `II`) toggles pause / dismisses chest; `F9` (or HUD `F9`) toggles Playtest Drawer; HUD `SND` opens audio popover. |
| **Gamepad (Standard API)** | Left analog stick or D-Pad. Scaled `0.22` radial deadzone plus 6-frame resting-axis drift calibration clamped to `0.18` so stick drift never steals focus from mouse or touch. | Left stick / D-Pad moves unified menu selection; `A` (button 0) confirms; `B` (button 1) cancels/goes back. Any button press unlocks Web Audio. | `Start` (button 9) toggles pause / dismisses chest. |
| **iPhone Touch (iOS 14+)** | Dynamic floating translucent thumbstick spawned wherever a touch lands on the live playfield (`52 CSS px` outer radius, `22 CSS px` knob, `0.14` deadzone, recentered on release). `touch-action: none`, `viewport-fit=cover`, and CSS safe-area insets protect Dynamic Island and home-indicator margins across portrait and landscape. | Direct tap on gothic-arcade cards and buttons; two-tap confirmation guard (3 s arming window) on Pause Restart and Quit. | Thumb-sized (`>= 48 CSS px` when `any-pointer: coarse`) top-right `SND`, `F9`, and `II` HUD buttons. Triple-tap inside the top-right `76×76 CSS px` corner within `680 ms` toggles the Playtest Drawer. |
| **Tesla Browser (Chromium 87+)** | Full-bleed landscape playfield (`360 px` base height, width adapting `480..800` to fill screen edge-to-edge) with both the floating touch thumbstick and standard USB/Bluetooth Gamepad support. | Touch tap or Gamepad navigation; `>= 48 CSS px` HUD targets on touch digitizers and zero horizontal overflow at `1200×800`. | Top-right `SND`, `F9`, and `II` HUD buttons or Gamepad `Start`. |

## Playable Heroes (`src/sim/heroes.ts`)

| Hero | Title | Starter Weapon | Stats & Trait |
| --- | --- | --- | --- |
| **Lantern Knight** | Ashwood Vanguard | Arc Whip | `120 HP` · `100% SPD` · `100% DMG` · `100% LUCK` |
| **Dusk Gunslinger** | Cinder Marksman | Homing Bolt | `100 HP` · `108% SPD` · `100% DMG` · `105% LUCK` |
| **Plague Alchemist** | Gilded Apothecary | Boomerang Cleaver | `105 HP` · `102% SPD` · `100% DMG` · `120% LUCK` |
| **Hollow Reaper** | Veil Harvester | Orbit Blades | `95 HP` · `104% SPD` · `112% DMG` · Cursed strikes |

## Biomes (`src/sim/biomes.ts`)

All 3 stages run on the 30-minute survival timeline (`1800 s`, overtime warden at minute 30), using deterministic biome tile grammar and boot-baked palette variants derived from the single packed atlas while strictly excluding neon/saturated grass greens.

| Stage | Biome | Palette & Tile Variant | Scaling (HP / SPD / KB Res) | Stage Boss / Heavy Warden | Procedural OST (`src/audio/songs.ts`) |
| --- | --- | --- | --- | --- | --- |
| **I** | **Moonlit Ashwood Courtyard** | Obsidian flagstones & amber braziers (`base`, `#181b28` / `#f4a259`) | `1.00×` / `1.00×` / `+0.00` | Ashwood Necrolord / Cathedral Warden | *Moonlit Vigil* (D minor, 132 BPM) |
| **II** | **Ember Sanctum** | Charcoal basalt & oxidized copper-teal (`tile_ember`, `#1a171d` / `#4ea8b8`) | `1.15×` / `1.04×` / `+0.05` | Cathedral Warden / Ashwood Necrolord | *Ember Choir* (C minor, 124 BPM) |
| **III** | **Dusk Iron Moor** | Umber earth, plum-slate stone & rust-leaf gravel (`tile_moor`, `#1d161b` / `#e05a4f`) | `1.25×` / `1.08×` / `+0.10` | Crimson Moon Matriarch / Cathedral Warden | *Iron Gallop* (E minor, 140 BPM) |

## Arsenal: 8 Core Weapons, 8 Relics & 8 Evolutions (All Lv1–8)

Each player carries up to **6 weapon slots** and **6 passive relic slots**. Level a core weapon to **Lv8** while holding its paired passive relic, then open an **evolution-eligible treasure chest** to evolve it into its Lv1–8 mastery form. Both `CORE_WEAPONS` and `EVOLVED_WEAPONS` expose cumulative 8-level curves in `src/contracts/balanceOracle.ts`.

| Core Weapon | Delivery | Core Lv1 → Lv8 (CD / Amt / Dmg) | Paired Passive Relic | Evolution | Evo Lv1 → Lv8 (CD / Amt / Dmg) | Evolution Trait |
| --- | --- | --- | --- | --- | --- | --- |
| **Arc Whip** | Horizontal slash | `1350 → 1350 ms` / `1 → 2` / `10 → 40` | **Vital Vessel** (`+20% max HP ×5`) | **Crimson Lash** | `1350 → 1000 ms` / `2 → 4` / `40 → 80` | `+8 HP` lifesteal per proc |
| **Homing Bolt** | Nearest projectile | `1200 → 1000 ms` / `1 → 4` / `10 → 30` | **Chrono Tome** (`-8% cooldown ×5`) | **Starfall Barrage** | `500 → 325 ms` / `4 → 8` / `30 → 60` (`pierce 2→5`) | `2.0–2.5×` speed high-rate stream |
| **Orbit Blades** | Orbital ring (cycled downtime) | `3000 → 3000 ms` / `1 → 4` / `10 → 30` | **Stasis Coil** (`+10% duration ×5`) | **Aegis Gyre** | `3000 → 2300 ms` / `4 → 8` / `30 → 65` | Continuous zero-downtime player orbit |
| **Boomerang Cleaver** | Returning boomerang | `2000 → 2000 ms` / `1 → 3` / `5 → 35` | **Gilded Die** (`+10% luck ×5`) | **Eclipse Disc** | `3300 → 2250 ms` / `1 → 4` / `77 → 140` | `2.5×` crit multiplier, heavy knockback (`6→8`) |
| **Storm Strike** | Random sky strike | `4500 → 4500 ms` / `2 → 6` / `15 → 65` | **Echo Prism** (`+1 amount ×2`) | **Tempest Spire** | `4500 → 3100 ms` / `6 → 10` / `65 → 120` | Delayed double-strike (`450 ms`) |
| **Frost Nova** | Sweeping freeze pulse | `2000 → 1000 ms` / `1 → 1` / `0 → 0` (`2–7 s` freeze) | **Prism Lens** (`+10% area ×5`) | **Absolute Zero** | `1000 → 650 ms` / `1 → 3` / `0 → 0` (`6–9.5 s` freeze) | `50%` HP shatter ratio |
| **Ward Aura** | Proximity aura | `1300 → 1000 ms` / `1 → 1` / `5 → 15` | **Ember Heart** (`+0.2 HP/s regen ×5`) | **Sanctum Pulse** | `1000 → 650 ms` / `1 → 1` / `20 → 45` | Follows player, `+1 HP` lifesteal per proc |
| **Cinder Trail** | Lobbed ground zone | `4500 → 4500 ms` / `1 → 4` / `10 → 40` | **Lodestone Ring** (`+50/33/25/20/33%` magnet) | **Inferno Wake** | `4000 → 2950 ms` / `4 → 8` / `40 → 80` | Trailing burn zones follow movement |

## Progression Curve & Lucky Gilded Level-Up Rolls

`RUN_PACING_TUNING` layers a strategic-tilt live-run curve cleanly over the frozen Wave 0 balance oracle:

- **Progressive Wave Director (`src/sim/biomes.ts`, `src/sim/engine.ts`):** Replaces flat spawn trickles with an escalating **Breather → Build-Up → Threat Spike Wave** cycle (`60–75 s` per cycle across Min 0–15, intensifying across Stage 1 → Stage 2 → Stage 3) rotating 4 distinct spike events with brief (`2.2 s`) gothic pixel banners:
  - **`SWARM STAMPEDE`:** Fast flanking surge packs cutting across the player's coordinates.
  - **`VANGUARD WAVE`:** Heavy armored packs with **`75–90%` knockback resistance** and pulsing crimson pixel ground rings that march through knockback bubbles and force kiting.
  - **`RING ENCIRCLEMENT`:** Constricting enemy rings that close faster in later minutes and stages, forcing a gap punch and reposition.
  - **`HEX BARRAGE` (Anti-AFK Valve):** Telegraphed `1×` pixel concentric rune blasts targeting the player's current position (`1.0–1.2 s` visible countdown windup before detonation). Easy to sidestep while moving, hits hard if standing still regardless of close-range DPS. Past Min 1, staying within `22 px` for `6 s` also triggers a periodic stationary Hex Rune pulse every `3.6 s` until the hero moves.
- **Active Early Pressure (Min 0–6):** Early XP increments step through `[15, 22, 32, 48, 66, 86, 106, 126, 146, 166]` (`+16/lvl` through Lv19, joining `xpRequiredForNextLevel` at Lv20+). Minute-scaled pressure floors clamp enemy HP, knockback resistance, speed, interval multipliers, and contact damage (`7` at Min 0 → `12` at Min 2 → `18` at Min 5 → `24` at Min 8, then `+2/min` capped at `42`). Skeletal archers fire telegraphed arrows (`0.65 s` wind-up, `122 px/s`, `2.9 s` cooldown), and core Orbit Blades cycle active/off downtime (`2.8 s / 2.4 s` at Lv1 tightening to `4.2 s / 0.25 s` at Lv8).
- **Additive Stat Buckets & `55%` CDR Hard Cap:** Cooldown reduction across passives, shrines, and Gilded perks hard-caps at **`55%`** (`cooldownMul >= 0.45`). Might, Area, Shrine, Gilded, weapon mastery (`1.0×` Lv1–5 → `1.25×` Lv6 → `1.50×` Lv7 → `1.85×` Lv8; evolved `2.25×` + `0.30×/lv`), and paired-relic resonance (`+0.22` additive) combine cleanly in additive stat buckets rather than exponentially nesting, preventing pre-Min-6 runaway while preserving strong `3×–5×` late-game builds.
- **Lucky Gilded Level-Up Rolls (`maybeGildPerkOffer`):** Every eligible weapon, evolution, or passive offer can gild (`#ffd166` card frame) with probability `min(22%, 9% × (1 + (luckMul - 1) × 0.5))`, awarding one of three bonus surges alongside the pick:
  - **`+2 LEVELS` (`double_level`):** Advances two ranks at once whenever `currentLevel + 2 <= maxLevel` (45% share when eligible).
  - **`+2 PROJECTILES` (`bonus_amount`):** Permanently grants `+2` bonus projectiles across the run.
  - **`+30% MIGHT & AREA` (`power_surge`):** Permanently grants `+30%` damage and `+30%` area additively across the run.
- **Treasure Chests & Pickups:** Elite/boss chests resolve `1`, `3`, or `5` items chronologically (`LV 7 → LV 8 → EVOLUTION!`) using Luck-scaled odds (late-game default `87% / 10% / 3%`, combined bonus capped at `75%`). Breakable props drop gold pouches, roast meat (`+35 HP`), screen-wide XP magnets, freeze stopwatches, and rare rosary purges (`4–7%`). Floor XP gems (`shard`, `diamond`, `prism`, `vault_cluster`) use a `95 ms` anticipation hop and merge oldest offscreen gems once active count exceeds `200` (back down to `180`, vault cap `100,000 XP`).

## Runic Obelisk Shrines (`src/sim/shrines.ts`)

Runic Obelisk Shrines anchor active movement across the endless playfield with hold-the-ring risk/reward encounters:

- **Spawning & Run Caps:** A guaranteed opening shrine spawns `460–580 px` from origin. As the hero explores, the sim maintains `2` uncharged shrines within a `920–1360 px` spawn ring at a minimum spacing of `900 px` until the per-run cap of **`6` permanent shrine boons** is reached (each individual blessing stacks at most `2×`; activating a pre-spawned shrine at cap grants a `+75` gold + `25%` heal tribute). An off-screen cyan pixel arrow beacons toward the nearest uncharged shrine within `1400 px`.
- **Hold-the-Ring Activation & Ambush Pulse:** Stepping into the `52 px` runic circle (around the solid `10 px` obelisk pedestal) triggers a one-time **Shrine Ambush Pulse** (`6–10` local enemies including armored `65%+` KB-resist guards) during the `2.5 s` hold so every permanent boon is earned; stepping out decays progress at `0.35×` fill rate. Completion triggers a `132 px` radial shockwave (`290 px/s` outward knockback impulse against non-boss enemies), swaps the sprite to the weathered desaturated `shrine_spent` variant, plays `shrine_activate`, and deals **3 distinct permanent blessings** from a 7-boon pool:

| Blessing | Effect | Drawback |
| --- | --- | --- |
| **Oath of Might** | `+15% DAMAGE` | — |
| **Chrono Pulse** | `-10% COOLDOWN` | — |
| **Arcane Reach** | `+18% AREA`, `+25% PICKUP` | — |
| **Sanctuary Blood** | `+25 MAX HP`, `HEAL 40% HP` | — |
| **Swift Stride** | `+12% SPEED`, `+10% CRIT` (`1.5×` fallback crit multiplier when baseline `<= 1`) | — |
| **Gilded Harvest** | `+20% XP GAIN`, `+40% GOLD` | — |
| **Cursed Bargain** | `+28% DAMAGE` | `+12% ENEMY SPD` |

## `F9` Playtest Drawer (`src/ui/PlaytestDrawer.ts`)

Open via `F9`, the top-right HUD `F9` chip, or triple-tapping the top-right `76×76 CSS px` corner on touch screens (also scriptable via `window.__KRUNKED_DEBUG__`).

- **Live Telemetry & QA Bridge:** `RENDER FPS`, `SIM HZ`, `ENEMIES`, `GEMS`, active `INPUT MODE`, and `MIN / HASH` (elapsed minute + FNV-1a 32-bit state hash). A read-only `window.__KRUNKED_QA__` getter exposes a frozen telemetry snapshot (`hp`, `maxHp`, `level`, `timeSec`, `kills`, `biome`, `hero`, `activeEnemies`, `currentWaveEvent`, `activeHazards`, `shrinesClaimed`, `fps`, `state`, `consoleErrors`).
- **Audio & Biomes:** Mute toggle (`SOUND: ON/MUTED`) and instant biome-switch buttons (`1 ASH`, `2 EMBER`, `3 MOOR`).
- **Combat & Progression Tools:** `GOD MODE` toggle, `FORCE LEVEL UP`, `TRIGGER SPIKE WAVE` (cycles all 4 Wave Director spike events on demand), `SPAWN RUNIC SHRINE`, **Evolution Lab** (`MAX WEAPON + PAIR RELIC`, `SPAWN EVOLUTION CHEST`), **Spawn Chest** (`1` / `3` / `5` item), **Warp Timeline** (`+1M`, `+5M`, `BOSS`), `KILL ALL ENEMIES`, and `FPS CAP` cycle (`30` / `60` / `90` / `120` / `UNCAPPED`).

## Audio Engine & `SND` Controls (`src/audio/`)

100% procedural Web Audio with zero audio files. The pure sim emits cue names (`state.audioCues`, excluded from the determinism hash) and `audioEngine.ts` handles synthesis, mix hierarchy, and polyphony:

- **Controls & Persistence (`src/audio/settings.ts`, `src/ui/audioControls.ts`):** Open the compact popover via the top-right HUD `SND` chip (auto-closes after `4 s` idle), use the inline row in Pause, or toggle mute from `F9`.
  - **`MUSIC`** climbs from its quiet `20%` default (`10% → 20% → 33% → 66% → 100% → off`).
  - **`SFX`** steps `100% → 66% → 33% → off`.
  - **`SOUND`** toggles master mute.
  - Settings persist under `localStorage['krunked.audio.v3']` (one-time migration lifts an untouched `v2` `10%` default to `20%`, and caps legacy `v1` music at `20%`). Hiding the browser tab fades out and suspends the `AudioContext`.
- **Impact-First SFX Hierarchy (`dsp.ts`, `sfxBank.ts`, `cueFeel.ts`, `theory.ts`):** `49` synthesized cue IDs (`53` PCM buffer variants rendered incrementally in `4 ms` idle slices, zero on-demand stalls). The `16` base/evolved weapon cast cues sit `8–12 dB` beneath impacts and kills as soft texture with per-trigger randomization (`±14%` pitch stepping at least 25% of spread from the prior play, `±2 dB` gain, `±0.6` octave low-pass drift around `2.4 kHz`). From the 3rd consecutive cast (`<= 5 s` gap) a weapon ducks along `[1, 1, 0.70, 0.62, 0.55]`, halving again (`0.5×`) after `1.2 s` without a landed hit. Hits and kills rotate three takes on uneven cooldowns; crits chime in the active song's key; `multi_kill` (`4` weapon kills inside `30` ticks / `0.5 s`) climbs a 6-rung minor-pentatonic ladder (`[0, 3, 5, 7, 10, 12]`, `1.6 s` reset). Rapid XP pickups pluck warmly one octave below the song tonic (`[0, 3, 5, 7]` semitones, `350 ms` idle reset).
- **3-Biome Dark-Synth OST (`songs.ts`, `musicPlayer.ts`, `scheduler.ts`):** Three original 32-bar scores (two contrasting 16-bar passes) driven by a drift-free look-ahead scheduler: half-time drums, low bass pulse, breathing minor triad pads, tolling bells, and sparse low-passed leads (nothing in a base layer plays above `A4`), each with a boss intensity layer entering on the beat and fading on boss kill.
- **Polyphony & Master Bus (`voiceBudget.ts`, `mixer.ts`):** Hard `56`-voice ceiling (`34` music + `18` SFX + `4` fading steals) with priority stealing and per-cue cooldowns so 300-enemy swarms never starve the soundtrack or reward payoffs. Mode-aware low-pass ducking muffles music cleanly on title, pause, level-up, shrine, chest, gameover, and victory overlays, feeding a master compressor (`-16 dB`, `3.5:1`) and `tanh` soft limiter capped at `0.97`.

## Architecture & Rendering Highlights

- **Deterministic Simulation (`src/contracts/`, `src/sim/`):** Deep-frozen contracts (`deepFreeze()`) and pure `60 Hz` simulation (`Mulberry32` PRNG, FNV-1a state hash, `28 px` spatial hash). Statically enforced by `checkSimModuleSource()` inside `npm run check:boundaries`: zero DOM, canvas, Web Audio, wall-clock timer, `Math.random`, storage, network, or Node built-in dependencies.
- **Unified `1×` Pixel Atlas (`public/art/atlas_main.png`, `public/art/manifest.json`, `src/assets/atlas.ts`):** Single lossless 8-bit RGBA atlas (`512×176`, `70,364` bytes, `79` sprites: `4` heroes, `4` portraits, `3` swarmers, `5` standards, `2` elites, `3` bosses, `24` icons, `13` pickups, `4` chests, `8` tiles, `9` props). Capability-gated via `hasSprite()`. On load, patches `icon.passive.gilded_die` with a clean-room `20×20` beveled die and bakes 7 offscreen variants (`flash_white`, `flash_crit`, `frozen`, `elite`, `shrine_spent`, `tile_ember`, `tile_moor`).
- **Full-Bleed Adaptive Viewport & `90/120 Hz` Sub-Tick Interpolation (`src/render/viewport.ts`, `src/render/renderer.ts`):** Reference baseline `480×270` (`DISPLAY_CONTRACT`, `0.375×` of `1280×720`) extends edge-to-edge with square logical pixels: `640×360` at 16:9 landscape (`480..800 × 360` across other landscape ratios) and `320 px` fixed width in portrait (`360..820` tall, e.g., `320×692` on `390×844` iPhone). Integer backing scale clamps to `1..4` with `imageSmoothingEnabled = false`. Movable transforms snapshot pre-tick state and interpolate via `lerpTransform(tr, alpha, false)` quantized through `quantizeToBackingGrid(value, backingScale)` for crisp zero-mixel motion at `90` / `120` / uncapped Hz.
- **Offline Gothic-Arcade Pixel UI (`src/ui/`):** Zero font files, external images, or CDNs. `pixelTypeface.ts` compiles the arena's bitmap glyphs (`src/render/pixelFont.ts`) into an in-memory TrueType font (`Krunked Pixel`, rendered at multiples of `8 px`); `displayType.ts` strikes blackletter metallic headings onto `1×` canvases; `uiChrome.ts` bakes chamfered iron/brass 9-slice frames and dithered vignettes on a 2 CSS px art grid; `menuModel.ts` holds pure, unit-tested view models; `confirmGuard.ts` adds a 3-second two-tap guard for destructive Pause actions.
- **Clean-Room IP Firewall:** All identifiers, audio, pixel UI, and atlas runtime art are original. `.gitignore` blocks raw/reference media extensions, sprite projects, audio/video/font files, engine archives, secrets, `dna/`, and `*.md` except `README.md` (with an explicit `!public/art/atlas_main.png` negation). `HANDOFF.md` is disallowed and checked automatically by `scripts/check-boundaries.mjs`.

## Repository Layout

```text
.
├── .github/workflows/deploy.yml   # CI verification and GitHub Pages static deployment
├── .gitignore                     # IP firewall, build output, secrets, dna/, *.md (!README.md)
├── .krunked-gate.json             # Top-level npmScripts contract for automated gates
├── index.html                     # Full-bleed mobile viewport (viewport-fit=cover, safe areas, touch-action: none)
├── package.json                   # Zero runtime deps; Vite 6 + TypeScript 5.8 dev tooling
├── public/art/
│   ├── atlas_main.png             # Allowlisted 512×176 8-bit RGBA packed 1× atlas (79 sprites)
│   └── manifest.json              # Schema v1 frame rects, categories, and anchors
├── scripts/
│   ├── check-boundaries.mjs       # Read-only gate schema, .gitignore, IP firewall, port & sim purity scan
│   ├── verify.mjs                 # Sequential runner for typecheck, test, build, check:boundaries
│   ├── verify-audio.py            # Real-Chromium OfflineAudioContext + live mix/controls verification
│   ├── verify-menus.py            # Multi-device menu/overlay fit & input verification
│   ├── verify-playwright.py       # Multi-viewport combat, drift guard & post-interrupt recovery check
│   ├── verify-wave2b.py           # Sub-tick compositor interpolation, FPS cap & safe-area check
│   └── verify-waves.py            # Progressive Wave Director, Hex Barrage & __KRUNKED_QA__ verification
├── src/
│   ├── assets/atlas.ts            # Capability-gated atlas loader, Gilded Die paint & 7 baked variants
│   ├── audio/                     # Procedural Web Audio engine, DSP, 49 SFX cues, 3 biome OSTs, mixer, voice budget
│   ├── contracts/                 # Frozen display, palette, input, boundary & 31-minute balance oracle contracts
│   ├── input/inputManager.ts      # Desktop, mouse aim/drag, floating touch stick, drift-guarded gamepad & recovery
│   ├── main.ts                    # Fixed 60 Hz loop, adaptive resize, render interpolation, audio/UI wiring & debug bridge
│   ├── render/                    # Adaptive viewport, pixel font, honeyVfx lighting/shrine visuals & renderer
│   ├── sim/                       # Pure headless sim (biomes, heroes, weapons, shrines, rng, engine, types)
│   └── ui/                        # Offline TrueType font, display blackletter, 9-slice chrome, overlays, audio controls & F9 drawer
├── tsconfig.json
└── vite.config.ts
```

## Canonical Specification Note

Per repository markdown policy (`*.md` ignored except `!README.md`), `README.md` is the canonical tracked specification for `krunked-survivors`. Local `ARCHITECTURE.md` / `SPEC.md` mirrors and `dna/` exports remain gitignored, and `HANDOFF.md` is strictly excluded.
