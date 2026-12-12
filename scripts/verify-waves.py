"""Progressive Wave Director, Hex Barrage telegraph, Vanguard banner, and QA bridge Playwright verification.

Run `npm run build` first. Serves `dist/` read-only on an ephemeral loopback port (`127.0.0.1:0`),
verifies read-only `window.__KRUNKED_QA__` telemetry, F9 `TRIGGER SPIKE WAVE` button, crisp 1x
pixel Hex Barrage telegraphs & detonation, Vanguard Wave gothic banner, and iPhone portrait wave HUD,
saving 3 proof PNGs strictly into `%TEMP%\\krunked-qa-waves\\`.
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import shutil
import socketserver
import sys
import tempfile
import threading
from pathlib import Path

from PIL import Image
import numpy as np
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "dist"
TEMP_ROOT = Path(os.environ.get("TEMP", tempfile.gettempdir()))
OUT_DIR = TEMP_ROOT / "krunked-qa-waves"

REQUIRED_QA_FIELDS = (
    "hp",
    "maxHp",
    "level",
    "timeSec",
    "kills",
    "biome",
    "hero",
    "activeEnemies",
    "currentWaveEvent",
    "activeHazards",
    "shrinesClaimed",
    "fps",
    "state",
    "consoleErrors",
)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def start_ephemeral_server(directory: Path) -> tuple[socketserver.TCPServer, int]:
    handler = functools.partial(QuietHandler, directory=str(directory))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = int(server.server_address[1])
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def wait_raf(page, count: int = 2) -> None:
    for _ in range(count):
        page.evaluate("() => new Promise((resolve) => requestAnimationFrame(() => resolve()))")


def check_zero_grass_green(image_path: Path) -> int:
    arr = np.array(Image.open(image_path).convert("RGB"), dtype=np.int32)
    mask = (arr[:, :, 1] >= 110) & (arr[:, :, 1] > arr[:, :, 0] + 24) & (arr[:, :, 1] > arr[:, :, 2] + 24)
    return int(mask.sum())


def save_shot(page, filename: str) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    target = OUT_DIR / filename
    page.screenshot(path=str(target))
    return target


def main() -> int:
    if not (DIST_DIR / "index.html").exists():
        print("ERROR: dist/index.html missing; run `npm run build` first.", file=sys.stderr)
        return 1

    # Strict temp hygiene: clean only our own run-scoped output directory.
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    server, port = start_ephemeral_server(DIST_DIR)
    url = f"http://127.0.0.1:{port}/index.html"
    console_errors: list[str] = []
    page_errors: list[str] = []
    assertions: dict[str, object] = {}
    screenshots: dict[str, str] = {}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                # ----------------------------------------------------------
                # 1. Desktop 1280x720: HEX BARRAGE Telegraph + QA Bridge + F9 Trigger + VANGUARD WAVE Banner
                # ----------------------------------------------------------
                ctx = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                page = ctx.new_page()
                page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda err: page_errors.append(str(err)))

                page.goto(url, wait_until="networkidle")
                page.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)
                wait_raf(page)

                # Verify read-only window.__KRUNKED_QA__ contract
                qa_check = page.evaluate(
                    """
                    () => {
                      'use strict';
                      const qa = window.__KRUNKED_QA__;
                      const keys = Object.keys(qa);
                      const frozen = Object.isFrozen(qa);
                      const hpBefore = qa.hp;
                      let mutateThrew = false;
                      try {
                        qa.hp = 99999;
                      } catch {
                        mutateThrew = true;
                      }
                      const desc = Object.getOwnPropertyDescriptor(window, '__KRUNKED_QA__');
                      return {
                        qa,
                        keys,
                        frozen,
                        mutateThrew,
                        hpUnchanged: window.__KRUNKED_QA__.hp === hpBefore,
                        hasNoSetter: desc?.set === undefined && desc?.configurable === false,
                      };
                    }
                    """
                )
                for field in REQUIRED_QA_FIELDS:
                    assert field in qa_check["keys"], f"Missing window.__KRUNKED_QA__ field: {field}"
                assert qa_check["frozen"] is True, "window.__KRUNKED_QA__ snapshot must be frozen"
                assert qa_check["mutateThrew"] is True and qa_check["hpUnchanged"] is True
                assert qa_check["hasNoSetter"] is True, "window.__KRUNKED_QA__ must be read-only on window"
                assertions["qaBridgeReadOnly"] = True

                # Shot 01: HEX BARRAGE crisp 1x pixel concentric rune telegraphs + gothic banner
                page.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('lantern_knight', 202688, 'ashwood_courtyard');
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.grantWeapon('arc_whip', 5);
                      d.grantWeapon('orbit_blades', 4);
                      d.grantWeapon('homing_bolt', 4);
                      d.command({ type: 'warp_minute', deltaMinutes: 4 });
                      d.stepTicks(36);
                      for (let i = 0; i < 6; i += 1) {
                        const m = d.getSnapshot().mode;
                        if (m === 'level_up') d.choosePerk(0);
                        else if (m === 'chest') d.dismissChest();
                        else break;
                      }
                      d.command({ type: 'trigger_spike_wave', kind: 'hex_barrage' });
                      // Advance ~0.62s into the ~1.14s windup so outer pulsing ring + inner filling countdown ring are crystal clear
                      d.stepTicks(37);
                    }
                    """
                )
                wait_raf(page, 1)
                hex_qa = page.evaluate("() => window.__KRUNKED_QA__")
                hex_dbg = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                img_smooth = page.evaluate("() => document.getElementById('game-canvas').getContext('2d').imageSmoothingEnabled")
                assert img_smooth is False, "imageSmoothingEnabled must remain false"
                assert hex_qa["state"] == "playing"
                assert hex_qa["currentWaveEvent"] == "HEX BARRAGE", f"Expected HEX BARRAGE, got {hex_qa}"
                assert hex_qa["activeHazards"] >= 2, f"Expected >=2 active hex hazards, got {hex_qa}"
                assert hex_qa["consoleErrors"] == 0
                assert hex_dbg["waveDirector"]["activeSpike"]["bannerTimerSec"] > 0.8
                shot1 = save_shot(page, "01-hex-barrage-telegraph.png")
                screenshots["01-hex-barrage-telegraph.png"] = str(shot1)
                assertions["hexBarrageQa"] = hex_qa

                # Verify real stationary detonation damages player with godMode OFF
                detonate_res = page.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('lantern_knight', 202689, 'ashwood_courtyard');
                      d.command({ type: 'kill_all' });
                      d.command({ type: 'set_god_mode', enabled: false });
                      const hpBefore = window.__KRUNKED_QA__.hp;
                      d.command({ type: 'trigger_spike_wave', kind: 'hex_barrage' });
                      d.stepTicks(85);
                      return { hpBefore, hpAfter: window.__KRUNKED_QA__.hp };
                    }
                    """
                )
                assert detonate_res["hpAfter"] <= detonate_res["hpBefore"] - 24, f"Hex detonation did not hit stationary hero: {detonate_res}"
                assertions["hexStationaryHit"] = detonate_res

                # Verify F9 Playtest Drawer 1-click TRIGGER SPIKE WAVE button
                page.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('dusk_gunslinger', 202690, 'ember_sanctum');
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.toggleDrawer(true);
                    }
                    """
                )
                wait_raf(page, 1)
                trigger_btn = page.locator('#playtest-drawer [data-action="trigger-spike-wave"]')
                assert trigger_btn.count() == 1 and trigger_btn.is_visible(), "TRIGGER SPIKE WAVE button missing from F9 drawer"
                seen_f9_waves: list[str] = []
                for _ in range(4):
                    trigger_btn.click()
                    wait_raf(page, 1)
                    ev = page.evaluate("() => window.__KRUNKED_QA__.currentWaveEvent")
                    assert ev is not None, "TRIGGER SPIKE WAVE button failed to activate wave event"
                    seen_f9_waves.append(ev)
                assert set(seen_f9_waves) == {
                    "SWARM STAMPEDE",
                    "HEX BARRAGE",
                    "VANGUARD WAVE",
                    "RING ENCIRCLEMENT",
                }, f"F9 button did not cycle all 4 spike events: {seen_f9_waves}"
                assertions["f9TriggerSpikeWaveCycle"] = seen_f9_waves

                # Shot 02: VANGUARD WAVE banner + armored Vanguard squad marching in on Ember Sanctum
                page.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.toggleDrawer(false);
                      d.startRun('dusk_gunslinger', 202691, 'ember_sanctum');
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.grantWeapon('homing_bolt', 5);
                      d.grantWeapon('orbit_blades', 4);
                      d.grantWeapon('boomerang_cleaver', 3);
                      d.command({ type: 'warp_minute', deltaMinutes: 6 });
                      d.stepTicks(30);
                      for (let i = 0; i < 8; i += 1) {
                        const m = d.getSnapshot().mode;
                        if (m === 'level_up') d.choosePerk(0);
                        else if (m === 'chest') d.dismissChest();
                        else break;
                      }
                      d.command({ type: 'trigger_spike_wave', kind: 'vanguard_wave' });
                      // Advance ~1.53s so armored Vanguard elites stride clearly into the arena while banner is still full opacity
                      d.stepTicks(92);
                    }
                    """
                )
                wait_raf(page, 1)
                van_qa = page.evaluate("() => window.__KRUNKED_QA__")
                van_dbg = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert van_qa["state"] == "playing"
                assert van_qa["currentWaveEvent"] == "VANGUARD WAVE", f"Expected VANGUARD WAVE, got {van_qa}"
                assert van_dbg["waveDirector"]["activeSpike"]["bannerTimerSec"] > 0.55
                shot2 = save_shot(page, "02-vanguard-wave-banner.png")
                screenshots["02-vanguard-wave-banner.png"] = str(shot2)
                assertions["vanguardWaveQa"] = van_qa
                ctx.close()

                # ----------------------------------------------------------
                # 2. iPhone Portrait 390x844 (Dynamic Island safe-area): Wave HUD + Hex Telegraphs
                # ----------------------------------------------------------
                mctx = browser.new_context(
                    viewport={"width": 390, "height": 844},
                    device_scale_factor=3,
                    is_mobile=True,
                    has_touch=True,
                )
                mpage = mctx.new_page()
                mpage.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                mpage.on("pageerror", lambda err: page_errors.append(str(err)))
                mpage.goto(url, wait_until="networkidle")
                mpage.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)

                mpage.evaluate(
                    """
                    () => {
                      document.documentElement.style.setProperty('--safe-top', '59px');
                      document.documentElement.style.setProperty('--safe-bottom', '34px');
                      window.dispatchEvent(new Event('resize'));
                    }
                    """
                )
                wait_raf(mpage)
                mpage.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('hollow_reaper', 202692, 'dusk_iron_moor');
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.grantWeapon('orbit_blades', 4);
                      d.grantWeapon('arc_whip', 3);
                      d.grantWeapon('homing_bolt', 3);
                      d.grantPassive('chrono_tome', 2);
                      d.command({ type: 'warp_minute', deltaMinutes: 4 });
                      d.stepTicks(36);
                      for (let i = 0; i < 8; i += 1) {
                        const m = d.getSnapshot().mode;
                        if (m === 'level_up') d.choosePerk(0);
                        else if (m === 'chest') d.dismissChest();
                        else break;
                      }
                      d.command({ type: 'trigger_spike_wave', kind: 'hex_barrage' });
                      d.stepTicks(34);
                    }
                    """
                )
                wait_raf(mpage, 1)
                iphone_qa = mpage.evaluate("() => window.__KRUNKED_QA__")
                iphone_dbg = mpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert iphone_qa["state"] == "playing"
                assert iphone_qa["currentWaveEvent"] == "HEX BARRAGE"
                assert iphone_qa["activeHazards"] >= 2
                assert iphone_dbg["viewport"]["safeTopLogical"] >= 48
                assert iphone_dbg["waveDirector"]["activeSpike"]["bannerTimerSec"] > 0.8
                shot3 = save_shot(mpage, "03-iphone-wave-hud.png")
                screenshots["03-iphone-wave-hud.png"] = str(shot3)
                assertions["iphoneWaveQa"] = iphone_qa
                mctx.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()

    assert len(console_errors) == 0, f"Console errors detected: {console_errors}"
    assert len(page_errors) == 0, f"Page errors detected: {page_errors}"

    green_counts: dict[str, int] = {}
    for name, path_str in screenshots.items():
        gpx = check_zero_grass_green(Path(path_str))
        green_counts[name] = gpx
        assert gpx == 0, f"Detected {gpx} disallowed grass-green pixels in {name}"
    assertions["grassGreenPixels"] = green_counts

    print(
        json.dumps(
            {
                "status": "PASSED",
                "ephemeralPort": port,
                "outDir": str(OUT_DIR),
                "screenshots": screenshots,
                "assertions": assertions,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
