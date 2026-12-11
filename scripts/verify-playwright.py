"""Multi-viewport Playwright verification and screenshot capture for Krunked Survivors Wave 1.

Starts a read-only local HTTP server serving `dist/` on an ephemeral port (127.0.0.1:0,
never touching reserved ports), exercises real inputs across Desktop (1280x720),
iPhone Portrait (390x844), and Tesla Landscape (1200x800), verifies post-F9-close and
post-pause frame-1 mouse tracking plus idle-gamepad drift rejection, and saves proof PNGs
strictly under %TEMP%.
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
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "dist"
TEMP_ROOT = Path(os.environ.get("TEMP", tempfile.gettempdir()))
OUT_WAVE1 = TEMP_ROOT / "krunked-qa-wave1"
OUT_PIPE = TEMP_ROOT / "krunked-qa" / "pipe_ff1289a194fb01e2"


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


def wait_one_raf(page) -> None:
    page.evaluate("() => new Promise((resolve) => requestAnimationFrame(() => resolve()))")


def save_shot(page, filename: str) -> str:
    OUT_WAVE1.mkdir(parents=True, exist_ok=True)
    OUT_PIPE.mkdir(parents=True, exist_ok=True)
    primary = OUT_WAVE1 / filename
    mirror = OUT_PIPE / filename
    page.screenshot(path=str(primary))
    shutil.copy2(primary, mirror)
    return str(primary)


def main() -> int:
    if not (DIST_DIR / "index.html").exists():
        print("ERROR: dist/index.html missing; run `npm run build` first.", file=sys.stderr)
        return 1

    server, port = start_ephemeral_server(DIST_DIR)
    url = f"http://127.0.0.1:{port}/index.html"
    console_errors: list[str] = []
    page_errors: list[str] = []
    screenshots: dict[str, str] = {}
    assertions: dict[str, object] = {}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                # ----------------------------------------------------------
                # 1. Desktop 1280x720: Title, F9 frame-1 recovery, Combat, Level-Up
                # ----------------------------------------------------------
                ctx = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                # Inject subtle resting gamepad drift (0.11, -0.09) to verify drift guard never hijacks mouse
                ctx.add_init_script(
                    """
                    navigator.getGamepads = () => [{
                      id: 'Synthetic Drift Pad',
                      index: 0,
                      connected: true,
                      mapping: 'standard',
                      axes: [0.11, -0.09, 0, 0],
                      buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
                      timestamp: performance.now(),
                    }];
                    """
                )
                page = ctx.new_page()
                page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda err: page_errors.append(str(err)))

                page.goto(url, wait_until="networkidle")
                page.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)
                wait_one_raf(page)
                wait_one_raf(page)

                title_snap = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert title_snap["mode"] == "title", f"Expected title mode, got {title_snap['mode']}"
                assert title_snap["spriteCount"] >= 70, f"Unexpected spriteCount: {title_snap['spriteCount']}"
                assertions["atlasReady"] = True
                assertions["spriteCount"] = title_snap["spriteCount"]

                screenshots["01-desktop-title.png"] = save_shot(page, "01-desktop-title.png")

                # Start run as Lantern Knight via real click (also unlocks audio stub)
                page.click("#btn-start-run")
                wait_one_raf(page)
                run_snap = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert run_snap["mode"] == "playing"
                assert run_snap["audioUnlocked"] is True
                assertions["audioUnlockedOnFirstGesture"] = True

                # --- MANDATORY POST-F9-CLOSE FRAME-1 MOUSE TRACKING TEST ---
                page.keyboard.press("F9")
                wait_one_raf(page)
                assert page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().drawerOpen") is True
                # Interact with a button inside the drawer so focus enters the drawer
                page.click('#playtest-drawer [data-action="god-mode"]')
                wait_one_raf(page)
                assert page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().godMode") is True

                # Close F9 and immediately move mouse LEFT of player -> verify frame-1 tracking
                page.keyboard.press("F9")
                page.mouse.move(210, 360)
                wait_one_raf(page)
                page.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(1)")
                after_left = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert after_left["drawerOpen"] is False, "Drawer failed to close on F9"
                assert after_left["inputMode"] == "mouse", f"Expected inputMode=mouse on frame 1 after F9, got {after_left['inputMode']}"
                assert after_left["mouseLogical"] is not None and after_left["mouseLogical"]["x"] < 120
                assert after_left["player"]["facingX"] < -0.7, f"Expected left facing on frame 1, got {after_left['player']}"
                assert after_left["player"]["faceRight"] is False

                # Immediately flip mouse RIGHT with drag held -> verify facing & movement respond on frame 1
                start_x = after_left["player"]["x"]
                page.mouse.move(1070, 360)
                page.mouse.down()
                page.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(1)")
                after_right_f1 = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert after_right_f1["player"]["facingX"] > 0.7, "Expected right facing on frame 1 flip"
                assert after_right_f1["player"]["vx"] > 0, "Expected immediate rightward acceleration when dragging post-F9"
                page.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(12)")
                after_drag = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert after_drag["player"]["x"] > start_x + 4, "Hero did not move toward dragged mouse post-F9"
                page.mouse.up()
                assertions["postF9Frame1MouseTracking"] = True
                assertions["idleGamepadDriftIgnored"] = after_drag["inputMode"] == "mouse"

                # Pause -> Resume frame-1 recovery test with mouse
                page.keyboard.press("Escape")
                wait_one_raf(page)
                assert page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().mode") == "paused"
                page.keyboard.press("Escape")
                page.mouse.move(180, 360)
                page.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(1)")
                after_resume = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert after_resume["mode"] == "playing"
                assert after_resume["inputMode"] == "mouse"
                assert after_resume["player"]["facingX"] < -0.7
                assertions["postPauseFrame1MouseTracking"] = True

                # Stage vibrant organic Wave 1 combat frame (all 4 starter weapons unlocked + warped horde)
                page.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('lantern_knight', 133701);
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.grantWeapon('arc_whip', 3);
                      d.grantWeapon('homing_bolt', 3);
                      d.grantWeapon('orbit_blades', 3);
                      d.grantWeapon('boomerang_cleaver', 2);
                      d.command({ type: 'warp_minute', deltaMinutes: 1 });
                      d.command({ type: 'warp_minute', deltaMinutes: 2 });
                      d.stepTicks(195);
                      // Dismiss accidental level-up if XP vacuum popped right on tick 195
                      for (let i = 0; i < 4; i++) {
                        if (d.getSnapshot().mode === 'level_up') {
                          d.choosePerk(0);
                          d.stepTicks(28);
                        }
                      }
                      // Advance in tiny steps until active damage numerals & projectiles overlap dramatically
                      // with comfortable XP headroom so live rAF during screenshot doesn't flip to level_up
                      for (let k = 0; k < 220; k++) {
                        const s = d.getSnapshot();
                        if (s.mode === 'level_up') { d.choosePerk(0); d.stepTicks(6); continue; }
                        if (s.mode === 'chest') { d.dismissChest(); d.stepTicks(6); continue; }
                        const xpHeadroom = s.player.xpToNext - s.player.xp;
                        if (
                          s.damageNumbers >= 4 &&
                          s.projectiles >= 3 &&
                          s.gems >= 8 &&
                          s.enemies >= 14 &&
                          xpHeadroom >= 8
                        ) {
                          break;
                        }
                        d.stepTicks(4);
                      }
                      // Ensure any level-up or chest popped on the final step is dismissed immediately
                      for (let m = 0; m < 12; m++) {
                        const s = d.getSnapshot();
                        if (s.mode === 'level_up') { d.choosePerk(0); d.stepTicks(4); }
                        else if (s.mode === 'chest') { d.dismissChest(); d.stepTicks(4); }
                        else { break; }
                      }
                      d.stepTicks(0);
                    }
                    """
                )
                for _ in range(10):
                    snap = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                    visible_overlay = page.locator("#ui-overlay-layer.is-visible").count()
                    if snap["mode"] == "playing" and visible_overlay == 0 and (snap["player"]["xpToNext"] - snap["player"]["xp"]) >= 5:
                        break
                    page.evaluate(
                        """
                        () => {
                          const d = window.__KRUNKED_DEBUG__;
                          const s = d.getSnapshot();
                          if (s.mode === 'level_up') d.choosePerk(0);
                          else if (s.mode === 'chest') d.dismissChest();
                          d.stepTicks(6);
                        }
                        """
                    )
                combat_snap = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert combat_snap["mode"] == "playing", f"Expected playing mode for combat shot, got {combat_snap['mode']}"
                assert page.locator("#ui-overlay-layer.is-visible").count() == 0, "Overlay obstructed combat screenshot"
                screenshots["02-desktop-combat.png"] = save_shot(page, "02-desktop-combat.png")
                post_combat_snap = page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert post_combat_snap["mode"] == "playing", f"Mode flipped to {post_combat_snap['mode']} during combat screenshot"
                assertions["combatSnapshot"] = {
                    "enemies": combat_snap["enemies"],
                    "gems": combat_snap["gems"],
                    "projectiles": combat_snap["projectiles"],
                    "damageNumbers": combat_snap["damageNumbers"],
                    "kills": combat_snap["kills"],
                }

                # Verify 3-item / 5-item chest opening modal transition
                page.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.command({ type: 'spawn_chest', count: 3 });
                    }
                    """
                )
                assert page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().chests") >= 1
                assertions["chestSpawnWorks"] = True

                # Capture Level-Up overlay with 3 chunky tap-friendly perk cards
                page.evaluate("() => window.__KRUNKED_DEBUG__.command({ type: 'force_level_up' })")
                wait_one_raf(page)
                wait_one_raf(page)
                assert page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().mode") == "level_up"
                assert page.locator(".perk-card").count() == 3
                screenshots["03-desktop-levelup.png"] = save_shot(page, "03-desktop-levelup.png")
                assert (
                    (OUT_WAVE1 / "02-desktop-combat.png").read_bytes()
                    != (OUT_WAVE1 / "03-desktop-levelup.png").read_bytes()
                ), "Combat and level-up screenshots must not be identical"
                ctx.close()

                # ----------------------------------------------------------
                # 2. iPhone Portrait 390x844: Touch deck + floating thumbstick
                # ----------------------------------------------------------
                mctx = browser.new_context(
                    viewport={"width": 390, "height": 844},
                    device_scale_factor=2,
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
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('hollow_reaper', 90421);
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.grantWeapon('orbit_blades', 3);
                      d.grantWeapon('homing_bolt', 2);
                      d.command({ type: 'warp_minute', deltaMinutes: 1 });
                      d.stepTicks(160);
                      while (d.getSnapshot().mode === 'level_up') {
                        d.choosePerk(0);
                        d.stepTicks(20);
                      }
                      // Activate floating dynamic touch thumbstick in ergonomic lower deck thumb area
                      d.setVirtualTouch(true, 178, 650, 214, 622);
                      d.stepTicks(10);
                    }
                    """
                )
                wait_one_raf(mpage)
                assert mpage.locator("#touch-stick.is-active").count() == 1
                screenshots["04-iphone-portrait.png"] = save_shot(mpage, "04-iphone-portrait.png")

                # Verify triple-tap top-right corner toggles Playtest Drawer on mobile
                mpage.evaluate("() => window.__KRUNKED_DEBUG__.setVirtualTouch(false, 0, 0, 0, 0)")
                for _ in range(3):
                    mpage.dispatch_event(
                        "#viewport",
                        "pointerdown",
                        {"pointerType": "touch", "pointerId": 41, "clientX": 368, "clientY": 24, "isPrimary": True},
                    )
                    mpage.dispatch_event(
                        "#viewport",
                        "pointerup",
                        {"pointerType": "touch", "pointerId": 41, "clientX": 368, "clientY": 24, "isPrimary": True},
                    )
                    time.sleep(0.06)
                wait_one_raf(mpage)
                assert mpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().drawerOpen") is True
                assertions["mobileTripleTapTogglesDrawer"] = True
                mctx.close()

                # ----------------------------------------------------------
                # 3. Tesla Landscape 1200x800: Boss active + F9 Playtest Drawer open
                # ----------------------------------------------------------
                tctx = browser.new_context(viewport={"width": 1200, "height": 800}, device_scale_factor=1)
                tpage = tctx.new_page()
                tpage.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                tpage.on("pageerror", lambda err: page_errors.append(str(err)))
                tpage.goto(url, wait_until="networkidle")
                tpage.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)
                tpage.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('dusk_gunslinger', 55119);
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.grantWeapon('homing_bolt', 4);
                      d.grantWeapon('orbit_blades', 3);
                      d.grantWeapon('boomerang_cleaver', 3);
                      d.grantWeapon('arc_whip', 2);
                      d.command({ type: 'warp_minute', deltaMinutes: 5 });
                      d.command({ type: 'spawn_boss' });
                      d.stepTicks(96);
                      while (d.getSnapshot().mode === 'level_up') {
                        d.choosePerk(0);
                        d.stepTicks(12);
                      }
                      d.toggleDrawer(true);
                    }
                    """
                )
                time.sleep(0.45)
                wait_one_raf(tpage)
                for _ in range(4):
                    if tpage.locator("#ui-overlay-layer.is-visible").count() == 0:
                        break
                    tpage.evaluate(
                        """
                        () => {
                          const d = window.__KRUNKED_DEBUG__;
                          if (d.getSnapshot().mode === 'level_up') d.choosePerk(0);
                          else if (d.getSnapshot().mode === 'chest') d.dismissChest();
                        }
                        """
                    )
                    wait_one_raf(tpage)
                tesla_snap = tpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert tesla_snap["mode"] == "playing", f"Expected playing mode for Tesla shot, got {tesla_snap['mode']}"
                assert 20 <= tesla_snap["simHz"] <= 90, f"Unexpected live simHz in drawer telemetry: {tesla_snap['simHz']}"
                assertions["teslaSimHz"] = tesla_snap["simHz"]
                assert tpage.locator("#playtest-drawer:not([hidden])").count() == 1
                screenshots["05-tesla-landscape-f9.png"] = save_shot(tpage, "05-tesla-landscape-f9.png")

                # Verify FPS cap cycle button inside drawer
                before_cap = tpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().fpsCap")
                tpage.click('#playtest-drawer [data-action="fps-cap"]')
                after_cap = tpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().fpsCap")
                assert after_cap != before_cap, "FPS cap failed to cycle"
                assertions["fpsCapCycle"] = f"{before_cap}->{after_cap}"
                tctx.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()

    assert len(console_errors) == 0, f"Console errors detected: {console_errors}"
    assert len(page_errors) == 0, f"Page errors detected: {page_errors}"

    # Verify zero disallowed grass-green pixels in desktop combat screenshot
    from PIL import Image
    import numpy as np

    arr = np.array(Image.open(OUT_WAVE1 / "02-desktop-combat.png").convert("RGB"), dtype=np.int32)
    green_mask = (arr[:, :, 1] >= 110) & (arr[:, :, 1] > arr[:, :, 0] + 24) & (arr[:, :, 1] > arr[:, :, 2] + 24)
    green_px = int(green_mask.sum())
    assertions["combatGrassGreenPixels"] = green_px
    assert green_px == 0, f"Detected {green_px} disallowed grass-green pixels in combat screenshot"

    print(
        json.dumps(
            {
                "status": "PASSED",
                "ephemeralPort": port,
                "assertions": assertions,
                "wave1Dir": str(OUT_WAVE1),
                "pipeDir": str(OUT_PIPE),
                "screenshots": screenshots,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
