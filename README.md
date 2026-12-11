# Krunked Survivors — Wave 0 Architecture & Frozen Contracts

Clean-room browser horde-survivor built with strict TypeScript and Vite, targeting Desktop Chrome, Safari iOS 14+, and Tesla Chromium. Wave 0 freezes the mechanical math oracle, rendering pixel grid, atlas capability gate, anti-green default palette, multi-device input rules, and gate verification hook before gameplay systems begin in Wave 1.

## Quick Start & Gate Scripts

Gate configuration in `.krunked-gate.json` declares strictly top-level `npmScripts` (`typecheck`, `test`, `build`, `check:boundaries`, `verify`).

```bash
npm install
npm run typecheck         # tsc --noEmit (strict + noUncheckedIndexedAccess)
npm run test              # node --experimental-strip-types --test src/contracts/*.test.ts
npm run build             # vite build (targets es2020, chrome87, safari14)
npm run check:boundaries  # read-only gate schema, .gitignore, IP-firewall, and src/sim boundary scan
npm run verify            # runs typecheck -> test -> build -> check:boundaries sequentially
npm run dev               # local Vite dev server (ephemeral/default port; never 4242/4319/5050)
```

## Repository Layout

```text
.
├── .gitignore                      # Excludes node_modules, dist, *.md (!README.md), raw/reference media & local oracle
├── .krunked-gate.json              # Allowlisted Gate-Watch config (top-level npmScripts only)
├── index.html                      # Mobile-safe full-bleed viewport (viewport-fit=cover, touch-action: none, safe-area insets)
├── package.json                    # Lean Vite + TypeScript setup (zero runtime deps)
├── scripts/
│   ├── check-boundaries.mjs        # Read-only verifier for gate schema, .gitignore, IP firewall & src/sim purity
│   └── verify.mjs                  # Cross-platform runner for typecheck, test, build, and check:boundaries
├── src/
│   ├── contracts/
│   │   ├── balanceOracle.ts        # Deep-frozen clean-room wave, core/evo Lv1-8, relic, and juice curves + helpers
│   │   ├── contracts.test.ts       # Targeted contract, evolution Lv1-8, boundary, palette, input, and atlas tests
│   │   └── index.ts                # Frozen display, atlas gate, palette, input, and src/sim boundary contracts
│   └── main.ts                     # Minimal obsidian-slate 480x270 boot shell with fixed-step loop & input recovery
├── tsconfig.json
└── vite.config.ts
```

## Architecture Overview

1. **Contracts Layer (`src/contracts/`)** — Single source of truth deeply locked via `deepFreeze()`. Uses erasable TypeScript syntax (`as const` maps + union types + `verbatimModuleSyntax`) so Vite, `tsc`, and Node 22 native `--experimental-strip-types` execute the exact same source without extra tooling.
2. **Deterministic Simulation Layer Boundary (`src/sim/`, Wave 1+)** — Locked by `SIM_BOUNDARY_CONTRACT` and checked statically via `checkSimModuleSource()` (executed by `npm run check:boundaries` and unit tests). Fixed `60 Hz` tick (`fixedTickDtSec = 1/60`, frame delta clamped to `0.1s`). Every movable entity stores `InterpolatedTransform` (`prevX`, `prevY`, `x`, `y`) updated via `snapshotPrevTransform()` before each step and rendered via `lerpTransform(tr, alpha, true)`.
   - **Allowed imports inside `src/sim/` and `src/contracts/`:** relative modules inside `src/sim/` and `src/contracts/` only (`allowExternalBareImports: false`).
   - **Forbidden imports:** `src/render`, `src/renderer`, `src/ui`, `src/hud`, `src/audio`, `src/sfx`, `src/input`, `src/assets`, `src/atlas`, `src/platform`, `src/main`, any `node:*` built-in, `vite`, third-party bare specifiers, and non-literal dynamic `import()` / `require()`.
   - **Forbidden runtime APIs & ambient state:**
     - *Rendering:* `HTMLCanvasElement`, `OffscreenCanvas`, `CanvasRenderingContext2D`, `WebGLRenderingContext`, `WebGL2RenderingContext`, `requestAnimationFrame`, `cancelAnimationFrame`, `Image`, `createImageBitmap`.
     - *UI / DOM:* `window`, `Window`, `document`, `Document`, `navigator`, `HTMLElement`, `SVGElement`, `Element`, `DOMParser`, `alert`, `confirm`, `prompt`.
     - *Audio:* `Audio`, `AudioContext`, `webkitAudioContext`, `OfflineAudioContext`, `HTMLAudioElement`, `speechSynthesis`.
     - *Wall-clock time & timers:* `Date`, `performance`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `queueMicrotask`.
     - *Uncontrolled randomness:* `Math.random`, `crypto` (simulation modules MUST consume an injected `SeededRng` via `SimStepFn<TState>`).
     - *Storage, network & escape hatches:* `localStorage`, `sessionStorage`, `indexedDB`, `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `globalThis`, `process`.
   - **Test exclusion:** Unit tests (`*.test.*` / `*.spec.*`) are excluded from the runtime boundary scan so headless Node assertions can drive `src/sim/` directly.
3. **Rendering & Atlas Gate (`src/contracts/index.ts`)** — Renders natively on a unified `1x` pixel grid (`480x270`, exact `0.375x` scale of `1280x720`), forcing `imageSmoothingEnabled = false` and clamping the integer backing store multiplier to `1..4` via `computeIntegerBackingScale()`. Textured draw paths MUST gate behind `hasSprite(manifest, key, expectedCategory)` and gracefully fall back when a sheet is absent or unloaded.
4. **Input & Interrupt Recovery (`src/contracts/index.ts`, `src/main.ts`)** — Supports WASD/Arrows, optional mouse follow, dynamic floating touch thumbstick (`touch-action: none`, `viewport-fit=cover`, safe-area insets, portrait & landscape), and Gamepad API (`0.22` radial deadzone + clamped `0.18` resting-axis drift guard). `createRestoredInputState()` clears edge latches and stale touch drags on frame 1 after exiting pause or releasing `F9`, while immediately honoring actively held directional keys.

## Frozen Contracts Summary

### Unified Display & Sprite Grid

- **Logical Canvas:** `480x270` (`16:9`), `pixelGrid: 1`, `imageSmoothingEnabled: false`, integer backing scale `1..4`.
- **FPS Caps (`FPS_CAPS`):** `30`, `60`, `90`, `120`, `0` (`UNCAPPED`).
- **Native Sprite Dimensions (`SPRITE_DIMENSIONS`):**
  - Heroes: `24x24` | Hero Portraits: `64x64`
  - Swarmers: `16x16` | Standards: `24x24` | Elites: `32x32` | Bosses: `48x48`
  - HUD/Weapon Icons: `20x20` | Pickups: `16x16` (`16..24`) | Chests: `24x24` (`16..24`)
  - Tiles: `16x16` | Props: `16x16` or `32x32`

### Anti-Green Default Palette (`PALETTE`)

Neon and saturated grass greens are banned from default surfaces (enforced by `isDisallowedGrassGreenHex()` in unit tests):

| Role | Token | Value |
| --- | --- | --- |
| Deep background | `bgDeep` | `#181b28` |
| Surface / secondary tile | `bgSurface` | `#232738` |
| Grid seam | `gridLine` | `#2b3044` |
| Compact HUD ink patch | `hudInkSolid` / `hudInkBackdrop` | `#0e101a` / `rgba(14, 16, 26, 0.84)` |
| Primary warm accent | `accentAmber` | `#f4a259` |
| Primary / muted text | `textPrimary` / `textMuted` | `#eef0f7` / `#9aa3be` |

## Clean-Room Balance Oracle Digest (`src/contracts/balanceOracle.ts`)

All names and identifiers are 100% original. Full 31-minute (0–30) pacing data and levels 1–8 cumulative weapon curves live in `src/contracts/balanceOracle.ts` (with the local raw anonymized dump stored strictly gitignored at `.krunked-survivors-assets/oracle.json`).

### Selected Wave Pacing Milestones (`WAVE_TIMELINE`)

HP unit = `10` HP (`computeEnemyHp` scales flagged stage bosses linearly by `playerLevel`). Logical px/s = `speedRefUnits * 1.1 * 0.375`. Active cap hits a global ceiling of `300`.

| Min | Interval | Min Cap | Avg HP | Avg Spd (ref / logical) | KB Res | Boss / Elite (`baseHpUnits`, KB res) | Event | Chest (`1w / 3% / 5%`) |
| ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| 0 | 1000 ms | 15 | 5 | 140 / 57.8 | 0.00 | None | — | — |
| 1 | 1000 ms | 30 | 6 | 120 / 49.5 | 0.10 | Field elite (`5`, 0.0) | — | `30 / 0% / 0%` (evo*) |
| 5 | 1000 ms | 10 | 150 | 100 / 41.3 | 0.70 | Heavy warden (`50`, 1.0) | Ring encirclement | `100 / 5% / 1%` |
| 10 | 500 ms | 10 | 110 | 100 / 41.3 | 0.70 | Stage boss (`15 * lv`, 1.0) | Ring encirclement | `100 / 10% / 3%` (evo) |
| 11 | 100 ms | 300 | 15 | 100 / 41.3 | 0.00 | None | Swarm rush (`r=1`) | — |
| 15 | 100 ms | 100 | 200 | 123.3 / 50.9 | 0.60 | Stage boss (`20 * lv`, 0.9) | Ring encirclement | `100 / 10% / 3%` (evo) |
| 20 | 100 ms | 100 | 307 | 106.7 / 44.0 | 0.87 | Stage boss (`25 * lv`, 1.0) | Dual swarm (`r=20`) | `100 / 10% / 3%` (evo) |
| 25 | 100 ms | 100 | 500 | 80 / 33.0 | 1.00 | Stage boss (`15 * lv`, 1.0) | Ring (`r=5`) | `100 / 10% / 3%` (evo) |
| 29 | 100 ms | 300 | 50 | 140 / 57.8 | 0.00 | Field elite (`5`, 0.0) | Swarm (`r=19`) | `100 / 10% / 3%` (evo) |
| 30 | 10000 ms | 1 | — | — | 1.00 | Overtime warden (`65535 * lv`, 1.0 immune) | Timed surge | — |

### 8 Core Weapons, Passive Relics & 1:1 Evolutions (All Lv1–8)

Both `CORE_WEAPONS` and `EVOLVED_WEAPONS` expose cumulative 8-level arrays (`levels[0..7]`) spanning `cooldownMs`, `amount`, `areaMul`, `speedMul`, `pierce`, `durationMs`, and `knockback` (queried via `getWeaponLevelStats()` and `getEvolutionLevelStats()`). Each evolution's `levels[0]` (also aliased on `stats`) preserves its unlock baseline; levels `2..8` are deterministic clean-room mastery curves.

| Core Weapon | Delivery | Core Lv1 -> Lv8 (CD / Amt / Dmg) | Paired Passive Relic | Evolution | Evo Lv1 -> Lv8 (CD / Amt / Dmg) |
| --- | --- | --- | --- | --- | --- |
| Arc Whip | Horizontal slash | `1350 -> 1350 ms` / `1 -> 2` / `10 -> 40` | Vital Vessel (`+20% maxHp x5`) | Crimson Lash | `1350 -> 1000 ms` / `2 -> 4` / `40 -> 80` |
| Homing Bolt | Nearest projectile | `1200 -> 1000 ms` / `1 -> 4` / `10 -> 30` | Chrono Tome (`-8% cooldown x5`) | Starfall Barrage | `500 -> 325 ms` / `4 -> 8` / `30 -> 60` (`p 2->5`) |
| Orbit Blades | Orbital ring | `3000 -> 3000 ms` / `1 -> 4` / `10 -> 30` | Stasis Coil (`+10% duration x5`) | Aegis Gyre | `3000 -> 2300 ms` / `4 -> 8` / `30 -> 65` |
| Boomerang Cleaver | Returning boomerang | `2000 -> 2000 ms` / `1 -> 3` / `5 -> 35` | Gilded Die (`+10% luck x5`) | Eclipse Disc | `3300 -> 2250 ms` / `1 -> 4` / `77 -> 140` |
| Storm Strike | Random sky strike | `4500 -> 4500 ms` / `2 -> 6` / `15 -> 65` | Echo Prism (`+1 amount x2`) | Tempest Spire | `4500 -> 3100 ms` / `6 -> 10` / `65 -> 120` |
| Frost Nova | Sweeping freeze pulse | `2000 -> 1000 ms` / `1 -> 1` / `0 -> 0` (2–7s freeze) | Prism Lens (`+10% area x5`) | Absolute Zero | `1000 -> 650 ms` / `1 -> 3` / `0 -> 0` (6–9.5s freeze) |
| Ward Aura | Proximity aura | `1300 -> 1000 ms` / `1 -> 1` / `5 -> 15` | Ember Heart (`+0.2 regen x5`) | Sanctum Pulse | `1000 -> 650 ms` / `1 -> 1` / `20 -> 45` |
| Cinder Trail | Lobbed ground zone | `4500 -> 4500 ms` / `1 -> 4` / `10 -> 40` | Lodestone Ring (`+50/33/25/20/33% magnet`) | Inferno Wake | `4000 -> 2950 ms` / `4 -> 8` / `40 -> 80` |

### Core Juice Constants (`JUICE_CURVES`)

- **XP Gem Tiers:** Shard (`1 XP`), Diamond (`2–9 XP`), Prism (`10–49 XP`), Vault Cluster (`50+ XP`).
- **Magnet Pull:** `30 px` base logical radius, `95 ms` anticipation hop (`-58 px/s`), pull starts at `110 px/s`, accelerates at `680 px/s^2` up to `420 px/s`, collects within `7 px`.
- **Floor Gem Merge:** Triggers above `200` active ground gems, collapsing oldest offscreen gems down to `180` into a single vault gem (`max 100,000 XP`) without hijacking magnetized gems.
- **Level XP Curve:** `5` XP for Lv1 -> Lv2, `+10/lvl` through Lv19, `+13/lvl` for Lv20–39 (with `+600` milestone bonus at Lv20), `+16/lvl` at Lv40+ (with `+2400` milestone bonus at Lv40).
- **Hit-Flash & Hit-Stop:** Hit-flash presets at `30 ms` / `60 ms` / `120 ms`; hit-stop micro-freeze budget capped at `100 ms/s` (`0 ms` normal, `16 ms` crit, `32 ms` elite kill, `65 ms` boss kill, `120 ms` evolution, `180 ms` cooldown).
- **Default Late-Game Chest Multi-Drop (`standard_late`):** `87%` 1-item / `10%` 3-item / `3%` 5-item (bonus tiers scale with `luckMul`, capped at `75%` combined).

## Clean-Room IP Firewall

Only numeric pacing ratios, stat curves, and timing parameters inform `src/contracts/balanceOracle.ts`. Zero external art, sprites, fonts, audio, shaders, binaries, lore, or retail names are copied, extracted, or referenced in tracked files or `dist/`. Raw/reference media extensions — including images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp`, `.tga`, `.tif`, `.tiff`, `.ico`, `.svg`, `.avif`, `.dds`, `.ktx`, `.ktx2`), sprite/design project files (`.ase`, `.aseprite`, `.psd`, `.psb`, `.pyxel`, `.kra`, `.xcf`, `.clip`, `.ai`, `.eps`, `.atlas`, `.plist`, `.fnt`), audio, video, fonts, shaders, and archives — remain ignored by default in `.gitignore` (if original synthesized or authored assets are introduced later, add explicit `!path` negations per asset).

## Canonical Specification & Executable Acceptance Checks

Per repository policy (`*.md` ignored except `!README.md`), `README.md` is the canonical tracked specification (local `SPEC.md` and `ARCHITECTURE.md` remain untracked mirrors). Every Wave 0 requirement maps to an executable, exit-code-enforced check wired through `.krunked-gate.json`:

| ID | Requirement | Executable Command | Pass Criterion |
| --- | --- | --- | --- |
| `AC-01` | Strict TypeScript typing | `npm run typecheck` | `tsc --noEmit` exits `0` with `strict`, `noUncheckedIndexedAccess`, and `verbatimModuleSyntax`. |
| `AC-02` | Deep-frozen contracts & 0–30 wave oracle | `npm run test` | `BALANCE_ORACLE`, `WAVE_TIMELINE` (31 entries, interval `>= 100 ms`, caps `1..300`, KB resistance `0..1`), `DISPLAY_CONTRACT`, `PALETTE`, `INPUT_CONTRACT`, and `SIM_BOUNDARY_CONTRACT` pass `Object.isFrozen` and boundary helper assertions. |
| `AC-03` | 8×8×8 roster with Lv1–8 core and Lv1–8 evolution curves | `npm run test` | 8 core weapons, 8 unique paired passives, and 8 unique 1:1 evolutions; both `weapon.levels` and `evo.levels` have length `8` with monotonic non-regressing cooldown, amount, area, speed, pierce, duration, and knockback curves, `evo.stats` equals `evo.levels[0]`, and clamped lookup helpers pass. |
| `AC-04` | Juice, XP curve, gem-merge, hit-flash/stop, chest jackpot | `npm run test` | `floorThreshold === 200`, `targetActiveAfterMerge < 200`, hit-flash `[30, 60, 120]`, `maxFreezeMsPerSecond <= 100`, Lv1/2/20/40 XP milestones, and `resolveChestItemCount()` tier thresholds pass. |
| `AC-05` | Unified `480x270` `1x` grid, FPS caps, interpolation & `hasSprite()` | `npm run test` | `imageSmoothingEnabled === false`, integer backing scale clamped `1..4`, FPS cap list `[30, 60, 90, 120, 0]`, `snapshotPrevTransform()`/`lerpTransform()`, all `SPRITE_DIMENSIONS`, and positive/negative `hasSprite()` gating pass. |
| `AC-06` | Anti-green default palette & multi-device input recovery | `npm run test` | Zero `PALETTE` entries trigger `isDisallowedGrassGreenHex()`, gamepad deadzone `0.22` + resting drift baseline guard (`0.18`), touch `touch-action: none` + `viewport-fit=cover` + portrait/landscape, and frame-1 resume state via `createRestoredInputState()` pass. |
| `AC-07` | Deterministic `src/sim/` & `src/contracts/` boundary | `npm run check:boundaries` & `npm run test` | Zero violations from `checkSimModuleSource()` across all non-test runtime files in `src/contracts/` and `src/sim/`; synthetic tests confirm rejection of rendering, UI/DOM, audio, wall-clock/timer, randomness, storage/network, escape-hatch, bare external, `node:`, and dynamic imports. |
| `AC-08` | `.gitignore` & IP-firewall coverage (tracked files + `dist/`) | `npm run check:boundaries` | `git check-ignore --no-index` ignores all required image, sprite project, audio, video, font, shader, archive, named-directory, local `*.md`, and secret probes while leaving `README.md` unignored; `HANDOFF.md` is absent; zero tracked or `dist/` files carry disallowed extensions, embedded inline image/audio/font data URIs, or forbidden clean-room markers. |
| `AC-09` | Gate schema, port isolation & browser viewport directives | `npm run check:boundaries` | `.krunked-gate.json` contains only top-level `npmScripts` (no `version`) mapped to valid `package.json` scripts; no runtime/tooling file configures reserved ports `4242`, `4319`, or `5050`; `vite.config.ts` retains `es2020`, `chrome87`, `safari14`; `index.html` retains `viewport-fit=cover`, `safe-area-inset-top`, `touch-action: none`. |
| `AC-10` | Clean cross-browser production bundle | `npm run build` | `vite build` exits `0` emitting `dist/` with no runtime dependencies, validated read-only by `check:boundaries` inside `npm run verify`. |

## Wave 1 Vertical Slice (Moonlit Ashwood Courtyard)

- **Packed 1x Sprite Atlas (`public/art/atlas_main.png`, `public/art/manifest.json`):** Lossless 8-bit RGBA (`bitDepth=8`, `colorType=6`, `512x176`, strict binary alpha `[0, 255]`, `~69 KB`, `79` sprites) packed off-repo from the 4 source sprite sheets with `#222034` removed, right-facing normalization, Golden Ruler calibration anchored on `Lantern Knight` (`24x24`), base weapons/entities registered before evolved variants, and strict `hasSprite()` capability gating via `src/assets/atlas.ts`.
- **Deterministic Simulation (`src/sim/`):** Headless `60 Hz` loop (`rng.ts`, `heroes.ts`, `types.ts`, `weapons.ts`, `engine.ts`, `sim.test.ts`) with Mulberry32 `SeededRng`, FNV-1a `computeStateHash()`, uniform spatial-hash enemy separation, 4 playable heroes (`Lantern Knight`, `Dusk Gunslinger`, `Plague Alchemist`, `Hollow Reaper`), `balanceOracle.ts`-driven weapons/relics/evolutions, XP anticipation hop + accelerating vacuum + `>200` offscreen gem-cluster merge, budgeted hit-stop, hit-flash, breakable courtyard props, and `1/3/5` treasure chest reveals.
- **Renderer & Pixel Typography (`src/render/`):** Unified `480x270` `1x` canvas (`imageSmoothingEnabled = false`) with custom integer-aligned bitmap font (`pixelFont.ts`), dark indigo-slate tiled flagstones, pixel-stepped lantern pools & pulses, grounded contact shadows, crit-tiered floating damage numerals clamped off the HUD with late-fade outline alpha.
- **Audio (`src/audio/`):** 100% procedural Web Audio, zero audio files. The sim only emits cue names (`state.audioCues`, outside the state hash); `audioEngine.ts` decides how they sound.
  - **SFX (`dsp.ts`, `sfxBank.ts`):** each effect is a pure PCM recipe rendered once on idle slices, then played as a single pitched buffer source. XP chimes climb a minor-pentatonic ladder in the active song's key and reset after 350 ms idle (`theory.ts`).
  - **Hierarchy (`cueFeel.ts`):** impacts and kills carry the mix; auto-fired weapon casts are texture, 8-12 dB under them at the speaker (gated in `verify-audio.py`). Every cast shifts pitch (within 14%), loudness (within 2 dB), and brightness. From its third straight cast a weapon ducks 30-45%, and halves again after 1.2 s without a hit. Hits and kills rotate three takes on uneven cooldowns, crits chime in the song's key, and four weapon kills inside 0.5 s (`multi_kill`) climb a pentatonic ladder.
  - **Music (`songs.ts`, `musicPlayer.ts`, `scheduler.ts`):** three original 32-bar scores on a drift-free look-ahead scheduler: Moonlit Vigil (Ashwood, D minor, 132 BPM), Ember Choir (Sanctum, C minor, 124 BPM), Iron Gallop (Moor, E minor, 140 BPM). House style is slow dark synth: half-time drums, a low bass pulse, held minor pads that breathe on the beat, and a sparse lead, all low-passed under 1.3 kHz with nothing in a base layer above A4. Each has a boss layer that enters on the beat and fades out on the kill.
  - **Polyphony (`voiceBudget.ts`):** 56 source nodes maximum: 34 music + 18 SFX + 4 fading steals, so a horde cannot starve the band. Per-cue cooldowns and priority stealing keep rewards and bosses audible.
  - **Mix (`mixer.ts`):** menus duck and muffle the music; master runs through a compressor and a soft limiter that tops out at 0.97. Hiding the tab suspends the context.
  - **Controls:** `SND` HUD button, Pause row, and an `F9` mute toggle, persisted under `localStorage['krunked.audio.v3']`. Music defaults to 20%; a `v2` save moves up once if it still holds the old 10% default, and a `v1` save is capped at 20%. `python scripts/verify-audio.py` (after `npm run build`) measures the rendered signal and drives every control in real Chromium.
- **Multi-Device Controls & `F9` Playtest Drawer (`src/input/`, `src/ui/`):** WASD/Arrows, live mouse aim + drag follow, dynamic floating touch thumbstick (`touch-action: none`, `viewport-fit=cover`, CSS safe-area insets, responsive portrait deck & triple-tap top-right drawer toggle), Gamepad API (`0.22` radial deadzone + clamped `0.18` resting-axis drift calibration + menu nav), collapsible `src/ui/PlaytestDrawer.ts` (`F9`), mandatory frame-1 input restoration on `F9`/pause close, and `window.__KRUNKED_DEBUG__` test bridge.
- **Gothic-Arcade Menus (`src/ui/`, styles in `src/ui/menus.css`):** every menu sits on a 2 CSS px art grid (one arena pixel at 1280x720). No image, font file, or CDN: all chrome is drawn at boot.
  - **Type:** `pixelTypeface.ts` compiles the HUD's bitmap glyphs into an in-memory TrueType font, so set DOM text at multiples of 8px. `displayType.ts` strikes the blackletter headlines on canvas.
  - **Chrome:** `uiChrome.ts` bakes the 9-slice frames, stone, and dithered vignettes; `tintChrome(el, hex)` recolors one element's frame.
  - **HUD buttons:** `computeAdaptiveViewport()` sizes the `SND` / `F9` / pause row (`hudButtons`) from the canvas HUD's scale, at least 36px with a mouse and 48px on touch screens.
  - **Two-tap guard:** Pause's Restart and Quit arm on the first press and run on a second within 3 seconds (`confirmGuard.ts`).
  - **Logic:** `menuModel.ts` is pure and unit-tested (stat chips, evolution badge, damage ledger). `overlays.ts` only builds DOM, and `bindNav()` gives each screen one selection shared by keyboard, gamepad, mouse, and Tab.
  - **Check:** `python scripts/verify-menus.py` (after `npm run build`) drives every menu with real keyboard, mouse, touch, and gamepad input, asserts fit and 48px targets on Desktop, iPhone, and Tesla, and saves shots under `%TEMP%/krunked-qa-menus/`.

## Top-5 Scope-vs-Quality Trap List

1. **Subpixel shimmer & mixed sprite resolutions:** Drawing rotated/scaled HUD icons or arbitrary vector sprites next to pixel art breaks crispness immediately. Keep every gameplay render strictly on the `480x270` `1x` grid with `imageSmoothingEnabled = false` and `hasSprite()` dimension validation.
2. **Garbage-collection stalls at 300 active enemies + 200+ XP gems:** Allocating per-hit objects, unmerged XP gems, or `O(n^2)` pairwise separation blows frame budgets on Safari iOS and Tesla Chromium. Pool projectiles/gems/damage numbers, enforce the `>200` gem vault-merge threshold, and partition queries with a fixed uniform spatial hash.
3. **Hit-stop freeze starvation during late-game swarms:** Triggering even `16 ms` of hit-stop on every crit when hitting 60 enemies per second locks simulation progression to a crawl. Enforce `maxFreezeMsPerSecond: 100` and `minCooldownBetweenFreezesMs: 180` strictly outside normal hits.
4. **Stuck controls across touch Safari, drifting gamepads, and `F9`/pause transitions:** Missing `touch-action: none` triggers iOS rubber-band scrolling; cheap pads with `0.08–0.16` resting bias drift endlessly; losing `keyup` during pause/`F9` freezes movement on resume. Route every device through `INPUT_CONTRACT` and rebuild state via `createRestoredInputState()` on resume frame 1.
5. **Scope creep past the 8x8x8 core roster before combat feel lands:** Implementing meta-shops, alternate stages, or extra relics before Arc Whip through Cinder Trail feel punchy (anticipation hop on gems, `60 ms` hit-flash, knockback resistance sawtooth, chest 1/3/5 anticipation) leaves a bloated but flat prototype. Nail the core 30-minute loop first.
