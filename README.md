# Krunked Survivors — Wave 0 Architecture & Frozen Contracts

Clean-room browser horde-survivor built with strict TypeScript and Vite, targeting Desktop Chrome, Safari iOS 14+, and Tesla Chromium. Wave 0 freezes the mechanical math oracle, rendering pixel grid, atlas capability gate, anti-green default palette, multi-device input rules, and gate verification hook before gameplay systems begin in Wave 1.

## Quick Start & Gate Scripts

Gate configuration in `.krunked-gate.json` declares strictly top-level `npmScripts` (`typecheck`, `test`, `build`, `verify`).

```bash
npm install
npm run typecheck   # tsc --noEmit (strict + noUncheckedIndexedAccess)
npm run test        # node --experimental-strip-types --test src/contracts/*.test.ts
npm run build       # vite build (targets es2020, chrome87, safari14)
npm run verify      # runs typecheck -> test -> build sequentially
npm run dev         # local Vite dev server (ephemeral/default port; never 4242/4319/5050)
```

## Repository Layout

```text
.
├── .gitignore                      # Excludes node_modules, dist, *.md (!README.md), raw/reference media & local oracle
├── .krunked-gate.json              # Allowlisted Gate-Watch config (top-level npmScripts only)
├── index.html                      # Mobile-safe full-bleed viewport (viewport-fit=cover, touch-action: none, safe-area insets)
├── package.json                    # Lean Vite + TypeScript setup (zero runtime deps)
├── scripts/
│   └── verify.mjs                  # Cross-platform runner for typecheck, test, and build
├── src/
│   ├── contracts/
│   │   ├── balanceOracle.ts        # Deep-frozen clean-room wave, weapon/relic/evo, and juice curves + pure helpers
│   │   ├── contracts.test.ts       # Targeted contract, palette, input, atlas, and IP-isolation unit tests
│   │   └── index.ts                # Frozen display, interpolation, atlas gate, palette, and input contracts
│   └── main.ts                     # Minimal obsidian-slate 480x270 boot shell with fixed-step loop & input recovery
├── tsconfig.json
└── vite.config.ts
```

## Architecture Overview

1. **Contracts Layer (`src/contracts/`)** — Single source of truth deeply locked via `deepFreeze()`. Uses erasable TypeScript syntax (`as const` maps + union types + `verbatimModuleSyntax`) so Vite, `tsc`, and Node 22 native `--experimental-strip-types` execute the exact same source without extra tooling.
2. **Simulation Layer (Wave 1+)** — Fixed `60 Hz` tick (`fixedTickDtSec = 1/60`, frame delta clamped to `0.1s`). Every movable entity stores `InterpolatedTransform` (`prevX`, `prevY`, `x`, `y`) updated via `snapshotPrevTransform()` before each step and rendered via `lerpTransform(tr, alpha, true)`.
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

### 8 Core Weapons, Passive Relics & 1:1 Evolutions

| Core Weapon | Delivery | Lv1 -> Lv8 CD (ms) | Lv1 -> Lv8 Amt | Lv1 -> Lv8 Dmg | Paired Passive Relic | Evolution |
| --- | --- | --- | --- | --- | --- | --- |
| Arc Whip | Horizontal slash | `1350 -> 1350` | `1 -> 2` | `10 -> 40` | Vital Vessel (`+20% maxHp x5`) | Crimson Lash |
| Homing Bolt | Nearest projectile | `1200 -> 1000` | `1 -> 4` | `10 -> 30` | Chrono Tome (`-8% cooldown x5`) | Starfall Barrage |
| Orbit Blades | Orbital ring | `3000 -> 3000` | `1 -> 4` | `10 -> 30` | Stasis Coil (`+10% duration x5`) | Aegis Gyre |
| Boomerang Cleaver | Returning boomerang | `2000 -> 2000` | `1 -> 3` | `5 -> 35` | Gilded Die (`+10% luck x5`) | Eclipse Disc |
| Storm Strike | Random sky strike | `4500 -> 4500` | `2 -> 6` | `15 -> 65` | Echo Prism (`+1 amount x2`) | Tempest Spire |
| Frost Nova | Sweeping freeze pulse | `2000 -> 1000` | `1 -> 1` | `0 -> 0` (2–7s freeze) | Prism Lens (`+10% area x5`) | Absolute Zero |
| Ward Aura | Proximity aura | `1300 -> 1000` | `1 -> 1` | `5 -> 15` | Ember Heart (`+0.2 regen x5`) | Sanctum Pulse |
| Cinder Trail | Lobbed ground zone | `4500 -> 4500` | `1 -> 4` | `10 -> 40` | Lodestone Ring (`+50/33/25/20/33% magnet`) | Inferno Wake |

### Core Juice Constants (`JUICE_CURVES`)

- **XP Gem Tiers:** Shard (`1 XP`), Diamond (`2–9 XP`), Prism (`10–49 XP`), Vault Cluster (`50+ XP`).
- **Magnet Pull:** `30 px` base logical radius, `95 ms` anticipation hop (`-58 px/s`), pull starts at `110 px/s`, accelerates at `680 px/s^2` up to `420 px/s`, collects within `7 px`.
- **Floor Gem Merge:** Triggers above `200` active ground gems, collapsing oldest offscreen gems down to `180` into a single vault gem (`max 100,000 XP`) without hijacking magnetized gems.
- **Level XP Curve:** `5` XP for Lv1 -> Lv2, `+10/lvl` through Lv19, `+13/lvl` for Lv20–39 (with `+600` milestone bonus at Lv20), `+16/lvl` at Lv40+ (with `+2400` milestone bonus at Lv40).
- **Hit-Flash & Hit-Stop:** Hit-flash presets at `30 ms` / `60 ms` / `120 ms`; hit-stop micro-freeze budget capped at `100 ms/s` (`0 ms` normal, `16 ms` crit, `32 ms` elite kill, `65 ms` boss kill, `120 ms` evolution, `180 ms` cooldown).
- **Default Late-Game Chest Multi-Drop (`standard_late`):** `87%` 1-item / `10%` 3-item / `3%` 5-item (bonus tiers scale with `luckMul`, capped at `75%` combined).

## Clean-Room IP Firewall

Only numeric pacing ratios, stat curves, and timing parameters inform `src/contracts/balanceOracle.ts`. Zero external art, sprites, fonts, audio, shaders, binaries, lore, or retail names are copied, extracted, or referenced in tracked files or `dist/`. Raw media extensions remain ignored in `.gitignore` (if original synthesized/authored audio or font files are introduced later, add explicit negated paths per asset).

## Top-5 Scope-vs-Quality Trap List

1. **Subpixel shimmer & mixed sprite resolutions:** Drawing rotated/scaled HUD icons or arbitrary vector sprites next to pixel art breaks crispness immediately. Keep every gameplay render strictly on the `480x270` `1x` grid with `imageSmoothingEnabled = false` and `hasSprite()` dimension validation.
2. **Garbage-collection stalls at 300 active enemies + 200+ XP gems:** Allocating per-hit objects, unmerged XP gems, or `O(n^2)` pairwise separation blows frame budgets on Safari iOS and Tesla Chromium. Pool projectiles/gems/damage numbers, enforce the `>200` gem vault-merge threshold, and partition queries with a fixed uniform spatial hash.
3. **Hit-stop freeze starvation during late-game swarms:** Triggering even `16 ms` of hit-stop on every crit when hitting 60 enemies per second locks simulation progression to a crawl. Enforce `maxFreezeMsPerSecond: 100` and `minCooldownBetweenFreezesMs: 180` strictly outside normal hits.
4. **Stuck controls across touch Safari, drifting gamepads, and `F9`/pause transitions:** Missing `touch-action: none` triggers iOS rubber-band scrolling; cheap pads with `0.08–0.16` resting bias drift endlessly; losing `keyup` during pause/`F9` freezes movement on resume. Route every device through `INPUT_CONTRACT` and rebuild state via `createRestoredInputState()` on resume frame 1.
5. **Scope creep past the 8x8x8 core roster before combat feel lands:** Implementing meta-shops, alternate stages, or extra relics before Arc Whip through Cinder Trail feel punchy (anticipation hop on gems, `60 ms` hit-flash, knockback resistance sawtooth, chest 1/3/5 anticipation) leaves a bloated but flat prototype. Nail the core 30-minute loop first.
