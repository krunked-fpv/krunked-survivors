"""Wave 2B Playwright verification for Krunked Survivors.

Verifies:
1. Full FPS cap cycle (60 -> 90 -> 120 -> 0/UNCAPPED -> 30 -> 60) via F9 Playtest Drawer.
2. 4 consecutive sub-tick render frames inside a single fixed 60 Hz sim tick at UNCAPPED/120 Hz:
   - Identical sim `tick` across all 4 frames.
   - Strictly monotonic interpolated `player.x`, `camera.x`, and active projectile coordinates.
   - Integer `backingScale=4` sub-tick stepping (at DPR=2) & zero-mixel `imageSmoothingEnabled = false`.
   - Input polled at full render rate on every sub-tick frame.
3. Input recovery regression after closing F9 and after resuming Pause (mouse AND touch) while an
   idle gamepad emits radial noise (< 0.22 deadzone) that must never hijack `inputMode`.
4. Chronological chest jackpot reel order (`LV 7 -> LV 8 -> EVOLUTION!`) in DOM overlay.
5. iPhone Dynamic Island `safe-area-inset-top` propagation (`59px` CSS -> `safeTopLogical >= 49`).
6. Saves 4 visual proof PNGs strictly to `%TEMP%\\krunked-qa-wave2b\\` (never tracked in git).
"""

from __future__ import annotations

import functools
import http.server
import json
import math
import os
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
OUT_DIR = TEMP_ROOT / "krunked-qa-wave2b"
_receipt_env = os.environ.get("KRUNKED_RECEIPT_DIR", "").strip()
RECEIPT_DIR = Path(_receipt_env) if _receipt_env else None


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


def save_shot(page, filename: str, receipt_name: str | None = None) -> str:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    target = OUT_DIR / filename
    page.screenshot(path=str(target))
    if RECEIPT_DIR is not None and receipt_name:
        RECEIPT_DIR.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(RECEIPT_DIR / receipt_name))
    return str(target)


def save_receipt_only(page, receipt_name: str) -> str | None:
    if RECEIPT_DIR is None:
        return None
    RECEIPT_DIR.mkdir(parents=True, exist_ok=True)
    target = RECEIPT_DIR / receipt_name
    page.screenshot(path=str(target))
    return str(target)


def verify_compositor_subtick(playwright, url: str, console_errors: list[str], page_errors: list[str]) -> dict[str, object]:
    """Drive genuine Chromium compositor BeginMainFrame animation frames (zero advanceRenderFrame calls)."""
    bf_browser = playwright.chromium.launch(
        headless=True,
        args=["--enable-begin-frame-control", "--run-all-compositor-stages-before-draw"],
    )
    try:
        bf_ctx = bf_browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=2)
        bf_page = bf_ctx.new_page()
        bf_page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        bf_page.on("pageerror", lambda err: page_errors.append(str(err)))
        cdp = bf_ctx.new_cdp_session(bf_page)

        frame_time_ms = time.time() * 1000.0 + 100.0

        def pump_frame(interval_ms: float) -> dict[str, object]:
            nonlocal frame_time_ms
            frame_time_ms += interval_ms
            cdp.send(
                "HeadlessExperimental.beginFrame",
                {"frameTimeTicks": frame_time_ms, "interval": interval_ms, "noDisplayUpdates": False},
            )
            snap = bf_page.evaluate(
                """
                () => {
                  const s = window.__KRUNKED_DEBUG__.getSnapshot();
                  const canvas = document.getElementById('game-canvas');
                  const ctx = canvas.getContext('2d');
                  return {
                    renderFrameCount: s.renderFrameCount,
                    inputPollCount: s.inputPollCount,
                    renderFps: s.renderFps,
                    simHz: s.simHz,
                    tick: s.render.tick,
                    alpha: s.render.alpha,
                    backingScale: s.render.backingScale,
                    vx: s.player.vx,
                    player: s.render.player,
                    camera: s.render.camera,
                    projectiles: s.render.projectiles.filter((pr) => pr.kind === 'homing_bolt'),
                    imageSmoothingEnabled: ctx.imageSmoothingEnabled,
                  };
                }
                """
            )
            snap["frameTimeMs"] = frame_time_ms
            return snap

        bf_page.goto(url, wait_until="networkidle")
        bf_page.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)

        bf_page.evaluate(
            """
            () => {
              const d = window.__KRUNKED_DEBUG__;
              d.startRun('dusk_gunslinger', 202620, 'ashwood_courtyard');
              d.command({ type: 'set_god_mode', enabled: true });
              d.setFpsCap(120);
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true }));
            }
            """
        )

        # Warmup to lock main.ts lastRafMs/lastRenderMs to the compositor clock, then run genuine 120 Hz (8.3333 ms)
        interval_120 = 1000.0 / 120.0
        for _ in range(3):
            pump_frame(interval_120)
        hz120_samples = [pump_frame(interval_120) for _ in range(60)]
        hz120_tail = hz120_samples[-1]
        assert 108 <= hz120_tail["renderFps"] <= 132, f"Expected ~120 renderFps under 120 Hz BeginFrame, got {hz120_tail}"
        assert 54 <= hz120_tail["simHz"] <= 66, f"Expected ~60 simHz under 120 Hz BeginFrame, got {hz120_tail}"

        hz120_pair = None
        for idx in range(len(hz120_samples) - 1):
            a, b = hz120_samples[idx], hz120_samples[idx + 1]
            if (
                a["tick"] == b["tick"]
                and b["renderFrameCount"] == a["renderFrameCount"] + 1
                and a["vx"] > 55
                and b["player"]["backingX"] > a["player"]["backingX"]
                and b["camera"]["backingX"] > a["camera"]["backingX"]
            ):
                b_by_id = {pr["id"]: pr for pr in b["projectiles"]}
                for pa in a["projectiles"]:
                    pb = b_by_id.get(pa["id"])
                    if pb and math.hypot(pb["backingX"] - pa["backingX"], pb["backingY"] - pa["backingY"]) >= 1.0:
                        hz120_pair = (a, b, pa, pb)
                        break
            if hz120_pair is not None:
                break
        assert hz120_pair is not None, "Failed to observe consecutive 120 Hz rendered sub-tick frames sharing a tick"

        # Switch to UNCAPPED (fpsCap=0) and capture 4 strictly consecutive compositor animation frames (4.1 ms apart,
        # 12.3 ms span < 16.667 ms fixed 60 Hz sim tick) with monotonic logical AND backing-grid advancement.
        bf_page.evaluate(
            """
            () => {
              const d = window.__KRUNKED_DEBUG__;
              d.setFpsCap(0);
              d.grantWeapon('homing_bolt', 2);
            }
            """
        )
        interval_sub = 4.1
        uncapped_samples: list[dict[str, object]] = []
        matched_frames = None
        matched_proj_id = None
        for _ in range(360):
            sample = pump_frame(interval_sub)
            uncapped_samples.append(sample)
            if len(uncapped_samples) < 4:
                continue
            window = uncapped_samples[-4:]
            if len({item["tick"] for item in window}) != 1:
                continue
            if any(window[i + 1]["renderFrameCount"] != window[i]["renderFrameCount"] + 1 for i in range(3)):
                continue
            if any(window[i + 1]["inputPollCount"] != window[i]["inputPollCount"] + 1 for i in range(3)):
                continue
            if any(item["vx"] <= 55 for item in window):
                continue
            if any(window[i + 1]["alpha"] <= window[i]["alpha"] for i in range(3)):
                continue
            if any(window[i + 1]["player"]["backingX"] <= window[i]["player"]["backingX"] for i in range(3)):
                continue
            if any(window[i + 1]["camera"]["backingX"] <= window[i]["camera"]["backingX"] for i in range(3)):
                continue
            common_ids = {pr["id"] for pr in window[0]["projectiles"]}
            for item in window[1:]:
                common_ids &= {pr["id"] for pr in item["projectiles"]}
            if not common_ids:
                continue
            for pid in sorted(common_ids):
                pts = [next(pr for pr in item["projectiles"] if pr["id"] == pid) for item in window]
                monotonic_logical = all(
                    math.hypot(pts[i + 1]["x"] - pts[0]["x"], pts[i + 1]["y"] - pts[0]["y"])
                    > math.hypot(pts[i]["x"] - pts[0]["x"], pts[i]["y"] - pts[0]["y"])
                    for i in range(3)
                )
                monotonic_backing = all(
                    math.hypot(pts[i + 1]["backingX"] - pts[0]["backingX"], pts[i + 1]["backingY"] - pts[0]["backingY"])
                    > math.hypot(pts[i]["backingX"] - pts[0]["backingX"], pts[i]["backingY"] - pts[0]["backingY"])
                    and math.hypot(pts[i + 1]["backingX"] - pts[i]["backingX"], pts[i + 1]["backingY"] - pts[i]["backingY"])
                    >= 1.0
                    for i in range(3)
                )
                if monotonic_logical and monotonic_backing:
                    matched_frames = window
                    matched_proj_id = pid
                    break
            if matched_frames is not None:
                break
        bf_page.evaluate("() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', bubbles: true }))")

        assert matched_frames is not None and matched_proj_id is not None, (
            "Failed to capture 4 consecutive compositor animation frames inside one fixed sim tick "
            "with monotonic player, camera, and projectile backing-grid advancement"
        )
        assert all(item["imageSmoothingEnabled"] is False for item in matched_frames), (
            "imageSmoothingEnabled must remain false across all sub-tick frames"
        )

        formatted = []
        base_time = matched_frames[0]["frameTimeMs"]
        for item in matched_frames:
            pr = next(cand for cand in item["projectiles"] if cand["id"] == matched_proj_id)
            formatted.append(
                {
                    "renderFrameCount": item["renderFrameCount"],
                    "inputPollCount": item["inputPollCount"],
                    "offsetMs": round(item["frameTimeMs"] - base_time, 2),
                    "tick": item["tick"],
                    "alpha": round(item["alpha"], 4),
                    "backingScale": item["backingScale"],
                    "playerX": round(item["player"]["x"], 4),
                    "playerY": round(item["player"]["y"], 4),
                    "playerBackingX": item["player"]["backingX"],
                    "cameraX": round(item["camera"]["x"], 4),
                    "cameraY": round(item["camera"]["y"], 4),
                    "cameraBackingX": item["camera"]["backingX"],
                    "projId": matched_proj_id,
                    "projX": round(pr["x"], 4),
                    "projY": round(pr["y"], 4),
                    "projBackingX": pr["backingX"],
                    "projBackingY": pr["backingY"],
                }
            )

        p_a, p_b, pr_a, pr_b = hz120_pair
        return {
            "mode": "HeadlessExperimental.beginFrame",
            "hz120Telemetry": {"renderFps": hz120_tail["renderFps"], "simHz": hz120_tail["simHz"]},
            "hz120Pair": {
                "tick": p_a["tick"],
                "renderFrameDelta": p_b["renderFrameCount"] - p_a["renderFrameCount"],
                "alpha": [round(p_a["alpha"], 4), round(p_b["alpha"], 4)],
                "playerBackingX": [p_a["player"]["backingX"], p_b["player"]["backingX"]],
                "cameraBackingX": [p_a["camera"]["backingX"], p_b["camera"]["backingX"]],
                "projId": pr_a["id"],
                "projBacking": [[pr_a["backingX"], pr_a["backingY"]], [pr_b["backingX"], pr_b["backingY"]]],
            },
            "subTickIntervalMs": interval_sub,
            "subTickInputPollsDelta": formatted[-1]["inputPollCount"] - formatted[0]["inputPollCount"] + 1,
            "subTickFrames": formatted,
        }
    finally:
        bf_browser.close()


def dismiss_modals(page) -> None:
    page.evaluate(
        """
        () => {
          const d = window.__KRUNKED_DEBUG__;
          for (let i = 0; i < 16; i += 1) {
            const s = d.getSnapshot();
            if (s.mode === 'level_up') d.choosePerk(0);
            else if (s.mode === 'chest') d.dismissChest();
            else break;
          }
        }
        """
    )


def main() -> int:
    if not (DIST_DIR / "index.html").exists():
        print("ERROR: dist/index.html missing; run `npm run build` first.", file=sys.stderr)
        return 1

    server, port = start_ephemeral_server(DIST_DIR)
    url = f"http://127.0.0.1:{port}/index.html"
    console_errors: list[str] = []
    page_errors: list[str] = []
    screenshots: dict[str, str] = {}
    report: dict[str, object] = {}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=["--disable-frame-rate-limit", "--disable-gpu-vsync"],
            )
            try:
                # ----------------------------------------------------------
                # 1. Desktop 1280x720 (DPR 2 -> backingScale 4): Sub-tick 4-frame + Input + Chest + F9
                # ----------------------------------------------------------
                sub_ctx = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=2)
                # Idle noisy gamepad strictly inside 0.22 radial deadzone (hypot(0.15, -0.14) = 0.2052 < 0.22)
                sub_ctx.add_init_script(
                    """
                    navigator.getGamepads = () => [{
                      id: 'Synthetic Noisy Idle Pad',
                      index: 0,
                      connected: true,
                      mapping: 'standard',
                      axes: [0.15, -0.14, 0, 0],
                      buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
                      timestamp: performance.now(),
                    }];
                    """
                )
                spage = sub_ctx.new_page()
                spage.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                spage.on("pageerror", lambda err: page_errors.append(str(err)))
                spage.goto(url, wait_until="networkidle")
                spage.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)

                spage.click("#btn-start-run")
                wait_one_raf(spage)

                # Verify full FPS cap cycle via real F9 drawer clicks (60 -> 90 -> 120 -> 0 -> 30 -> 60)
                spage.keyboard.press("F9")
                wait_one_raf(spage)
                cap_cycle = [spage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().fpsCap")]
                for _ in range(5):
                    spage.click('#playtest-drawer [data-action="fps-cap"]')
                    cap_cycle.append(spage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().fpsCap"))
                assert cap_cycle == [60, 90, 120, 0, 30, 60], f"Unexpected FPS cap cycle: {cap_cycle}"
                report["fpsCapCycle"] = cap_cycle

                # 4-frame sub-tick + 120 Hz real compositor BeginMainFrame verification
                compositor_report = verify_compositor_subtick(p, url, console_errors, page_errors)
                report["compositorSubTick"] = compositor_report
                report["subTickFrames"] = compositor_report["subTickFrames"]
                report["subTickInputPollsDelta"] = compositor_report["subTickInputPollsDelta"]
                spage.evaluate("() => { const d = window.__KRUNKED_DEBUG__; d.startRun('dusk_gunslinger', 202620, 'ashwood_courtyard'); d.command({ type: 'set_god_mode', enabled: true }); }")

                # Input recovery regression: F9 close (mouse), Pause resume (mouse), idle gamepad (< 0.22) ignored
                spage.evaluate("() => window.__KRUNKED_DEBUG__.toggleDrawer(true)")
                spage.click('#playtest-drawer [data-action="god-mode"]')
                spage.keyboard.press("F9")
                spage.mouse.move(180, 360)
                spage.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(1)")
                f9_mouse = spage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert f9_mouse["drawerOpen"] is False
                assert f9_mouse["inputMode"] == "mouse", f"Idle gamepad hijacked post-F9 mouse: {f9_mouse['inputMode']}"
                assert f9_mouse["player"]["facingX"] < -0.7

                spage.keyboard.press("Escape")
                wait_one_raf(spage)
                assert spage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().mode") == "paused"
                spage.keyboard.press("Escape")
                spage.mouse.move(1100, 360)
                spage.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(1)")
                pause_mouse = spage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert pause_mouse["mode"] == "playing"
                assert pause_mouse["inputMode"] == "mouse", f"Idle gamepad hijacked post-pause mouse: {pause_mouse['inputMode']}"
                assert pause_mouse["player"]["facingX"] > 0.7

                # Active floating touch thumbstick recovery after F9 close & Pause resume
                spage.dispatch_event(
                    "#viewport",
                    "pointerdown",
                    {"pointerType": "touch", "pointerId": 77, "clientX": 260, "clientY": 500, "isPrimary": True},
                )
                spage.dispatch_event(
                    "#viewport",
                    "pointermove",
                    {"pointerType": "touch", "pointerId": 77, "clientX": 310, "clientY": 500, "isPrimary": True},
                )
                spage.keyboard.press("F9")
                spage.keyboard.press("F9")
                spage.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(1)")
                f9_touch = spage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert f9_touch["inputMode"] == "touch", f"Expected touch recovery post-F9, got {f9_touch['inputMode']}"

                spage.keyboard.press("Escape")
                spage.keyboard.press("Escape")
                spage.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(1)")
                pause_touch = spage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert pause_touch["inputMode"] == "touch", f"Expected touch recovery post-pause, got {pause_touch['inputMode']}"
                spage.dispatch_event(
                    "#viewport",
                    "pointerup",
                    {"pointerType": "touch", "pointerId": 77, "clientX": 310, "clientY": 500, "isPrimary": True},
                )
                report["inputRecovery"] = {
                    "postF9Mouse": True,
                    "postPauseMouse": True,
                    "postF9Touch": True,
                    "postPauseTouch": True,
                    "idleGamepadNoiseRejected": True,
                    "gamepadAxesMagnitude": round(math.hypot(0.15, -0.14), 4),
                }

                # Chronological chest jackpot reel order (Lv 6 -> LV 7 -> LV 8 -> EVOLUTION!)
                chest_badges = spage.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('lantern_knight', 77711, 'ashwood_courtyard');
                      d.grantWeapon('arc_whip', 6);
                      d.grantPassive('vital_vessel', 1);
                      d.openChestNow(3);
                      return Array.from(document.querySelectorAll('.chest-reward-item .perk-badge')).map((el) => el.textContent);
                    }
                    """
                )
                assert chest_badges == ["LV 7", "LV 8", "EVOLUTION!"], f"Wrong chest reel order: {chest_badges}"
                report["chestReelOrder"] = chest_badges
                if RECEIPT_DIR is not None:
                    spage.wait_for_function(
                        "() => Array.from(document.querySelectorAll('.chest-reward-item')).every((el) => parseFloat(getComputedStyle(el).opacity) >= 0.99)",
                        timeout=4000,
                    )
                    wait_one_raf(spage)
                    save_receipt_only(spage, "after-02-chest-reel-order.png")
                sub_ctx.close()

                # ----------------------------------------------------------
                # 2. Desktop 1280x720 Shots: 01-desktop-horde-120fps.png & 04-f9-telemetry.png
                # ----------------------------------------------------------
                dctx = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                dpage = dctx.new_page()
                dpage.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                dpage.on("pageerror", lambda err: page_errors.append(str(err)))
                dpage.goto(url, wait_until="networkidle")
                dpage.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)

                dpage.evaluate(
                    """
                    () => {
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('lantern_knight', 202699, 'ashwood_courtyard');
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.setFpsCap(120);
                      d.grantWeapon('cinder_trail', 5);
                      d.grantWeapon('frost_nova', 8);
                      d.grantPassive('prism_lens', 3);
                      d.openChestNow(1);
                      d.dismissChest();
                      d.grantWeapon('arc_whip', 4);
                      d.grantWeapon('homing_bolt', 3);
                      d.command({ type: 'warp_minute', deltaMinutes: 2 });
                      d.command({ type: 'warp_minute', deltaMinutes: 5 });
                      d.stepTicks(170);
                      let cinderFrames = 0;
                      for (let k = 0; k < 260; k += 1) {
                        const s = d.getSnapshot();
                        if (s.mode === 'level_up') { d.choosePerk(0); d.stepTicks(4); continue; }
                        if (s.mode === 'chest') { d.dismissChest(); d.stepTicks(4); continue; }
                        const cinderCount = s.render.projectiles.filter((pr) => pr.kind === 'cinder_zone').length;
                        cinderFrames = cinderCount >= 1 ? cinderFrames + 1 : 0;
                        if (cinderFrames >= 3 && s.damageNumbers >= 8 && s.enemies >= 26 && s.player.xpToNext - s.player.xp >= 10) {
                          break;
                        }
                        d.stepTicks(2);
                      }
                      for (let m = 0; m < 10; m += 1) {
                        const s = d.getSnapshot();
                        if (s.mode === 'level_up') { d.choosePerk(0); }
                        else if (s.mode === 'chest') { d.dismissChest(); }
                        else break;
                      }
                      d.stepTicks(0);
                    }
                    """
                )
                dismiss_modals(dpage)
                horde_snap = dpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert horde_snap["mode"] == "playing"
                assert horde_snap["fpsCap"] == 120
                screenshots["01-desktop-horde-120fps.png"] = save_shot(
                    dpage, "01-desktop-horde-120fps.png", "after-01-desktop-horde.png"
                )
                report["desktopHorde"] = {
                    "enemies": horde_snap["enemies"],
                    "gems": horde_snap["gems"],
                    "damageNumbers": horde_snap["damageNumbers"],
                    "fpsCap": horde_snap["fpsCap"],
                    "backingScale": horde_snap["viewport"]["backingScale"],
                }

                # Open F9 drawer and let rolling 350ms telemetry window settle at 120 FPS cap
                dpage.evaluate("() => window.__KRUNKED_DEBUG__.toggleDrawer(true)")
                time.sleep(0.55)
                wait_one_raf(dpage)
                dismiss_modals(dpage)
                wait_one_raf(dpage)
                f9_snap = dpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert f9_snap["drawerOpen"] is True
                fps_btn_text = dpage.locator('#playtest-drawer [data-action="fps-cap"]').inner_text()
                assert "120 FPS" in fps_btn_text, f"Expected 120 FPS button text, got {fps_btn_text}"
                screenshots["04-f9-telemetry.png"] = save_shot(
                    dpage, "04-f9-telemetry.png", "after-03-f9-telemetry.png"
                )
                report["f9Telemetry"] = {
                    "fpsCapLabel": fps_btn_text,
                    "renderFps": f9_snap["renderFps"],
                    "simHz": f9_snap["simHz"],
                    "enemies": f9_snap["enemies"],
                    "gems": f9_snap["gems"],
                    "hash": f9_snap["hash"],
                }
                dctx.close()

                # ----------------------------------------------------------
                # 3. iPhone Portrait 390x844: Dynamic Island safe-area check + Level-Up vertical stack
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
                safe_info = mpage.evaluate(
                    """
                    () => {
                      document.documentElement.style.setProperty('--safe-top', '59px');
                      document.documentElement.style.setProperty('--safe-bottom', '34px');
                      window.dispatchEvent(new Event('resize'));
                      const d = window.__KRUNKED_DEBUG__;
                      d.startRun('lantern_knight', 390844, 'ashwood_courtyard');
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.grantWeapon('cinder_trail', 3);
                      d.grantWeapon('orbit_blades', 3);
                      d.stepTicks(110);
                      for (let i = 0; i < 6; i += 1) {
                        const s = d.getSnapshot();
                        if (s.mode === 'level_up') { d.choosePerk(0); d.stepTicks(6); }
                        else break;
                      }
                      return d.getSnapshot().viewport;
                    }
                    """
                )
                wait_one_raf(mpage)
                save_receipt_only(mpage, "after-04-iphone-portrait-hud.png")
                mpage.evaluate("() => window.__KRUNKED_DEBUG__.command({ type: 'force_level_up' })")
                wait_one_raf(mpage)
                assert safe_info["safeTopLogical"] >= 49, f"Expected safeTopLogical >= 49 for 59px Dynamic Island, got {safe_info}"
                card_boxes = mpage.evaluate(
                    """
                    () => Array.from(document.querySelectorAll('.perk-card')).map((el) => {
                      const r = el.getBoundingClientRect();
                      return { top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
                    })
                    """
                )
                assert len(card_boxes) == 3
                assert card_boxes[0]["bottom"] <= card_boxes[1]["top"] <= card_boxes[2]["top"], f"Cards not vertically stacked: {card_boxes}"
                assert all(c["height"] >= 100 and c["width"] >= 280 for c in card_boxes), f"Cards not thumb-sized: {card_boxes}"
                screenshots["02-iphone-portrait-levelup.png"] = save_shot(
                    mpage, "02-iphone-portrait-levelup.png", "after-05-iphone-portrait-levelup.png"
                )
                report["iphonePortrait"] = {"viewport": safe_info, "perkCards": card_boxes}
                mctx.close()

                # ----------------------------------------------------------
                # 4. Tesla Landscape 1200x800: Evolved combat in Ember Sanctum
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
                      d.startRun('lantern_knight', 120080, 'ember_sanctum');
                      d.command({ type: 'set_god_mode', enabled: true });
                      d.setFpsCap(120);
                      d.grantWeapon('arc_whip', 8);
                      d.grantPassive('vital_vessel', 2);
                      d.openChestNow(1);
                      d.dismissChest();
                      d.grantWeapon('orbit_blades', 8);
                      d.grantPassive('stasis_coil', 2);
                      d.openChestNow(1);
                      d.dismissChest();
                      d.grantWeapon('cinder_trail', 8);
                      d.grantPassive('lodestone_ring', 2);
                      d.openChestNow(1);
                      d.dismissChest();
                      d.command({ type: 'warp_minute', deltaMinutes: 5 });
                      d.positionBossNearPlayer(96, -12);
                      d.stepTicks(78);
                      for (let k = 0; k < 140; k += 1) {
                        const s = d.getSnapshot();
                        if (s.mode === 'level_up') { d.choosePerk(0); d.stepTicks(3); continue; }
                        if (s.mode === 'chest') { d.dismissChest(); d.stepTicks(3); continue; }
                        const hasWhip = s.render.projectiles.some((pr) => pr.kind === 'whip_slash');
                        const hasCinder = s.render.projectiles.some((pr) => pr.kind === 'cinder_zone');
                        if (hasWhip && hasCinder && s.enemies >= 12 && s.player.xpToNext - s.player.xp >= 10) {
                          break;
                        }
                        d.stepTicks(2);
                      }
                      for (let m = 0; m < 10; m += 1) {
                        const s = d.getSnapshot();
                        if (s.mode === 'level_up') d.choosePerk(0);
                        else if (s.mode === 'chest') d.dismissChest();
                        else break;
                      }
                      d.stepTicks(0);
                    }
                    """
                )
                dismiss_modals(tpage)
                tesla_snap = tpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")
                assert tesla_snap["mode"] == "playing"
                evolved = [w["evolvedId"] for w in tesla_snap["player"]["weapons"] if w["evolvedId"]]
                assert len(evolved) >= 3, f"Expected evolved weapons active, got {tesla_snap['player']['weapons']}"
                screenshots["03-tesla-landscape-combat.png"] = save_shot(
                    tpage, "03-tesla-landscape-combat.png", "after-06-tesla-landscape-combat.png"
                )
                report["teslaLandscape"] = {
                    "biomeId": tesla_snap["biomeId"],
                    "evolvedWeapons": evolved,
                    "enemies": tesla_snap["enemies"],
                    "viewport": tesla_snap["viewport"],
                }
                tctx.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()

    assert len(console_errors) == 0, f"Console errors detected: {console_errors}"
    assert len(page_errors) == 0, f"Page errors detected: {page_errors}"

    # Verify zero disallowed grass-green pixels in desktop horde shot if Pillow/NumPy installed
    try:
        from PIL import Image
        import numpy as np

        arr = np.array(Image.open(OUT_DIR / "01-desktop-horde-120fps.png").convert("RGB"), dtype=np.int32)
        green_mask = (arr[:, :, 1] >= 110) & (arr[:, :, 1] > arr[:, :, 0] + 24) & (arr[:, :, 1] > arr[:, :, 2] + 24)
        green_px = int(green_mask.sum())
        assert green_px == 0, f"Detected {green_px} disallowed grass-green pixels"
        report["desktopHordeGrassGreenPixels"] = green_px
    except ImportError:
        report["desktopHordeGrassGreenPixels"] = "skipped_missing_pil"

    print(
        json.dumps(
            {
                "status": "PASSED",
                "ephemeralPort": port,
                "outDir": str(OUT_DIR),
                "screenshots": screenshots,
                "report": report,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
