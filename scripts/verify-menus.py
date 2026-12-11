"""Menu and overlay verification plus proof shots for Krunked Survivors.

Run `npm run build` first. Serves `dist/` read-only on an ephemeral port, drives every menu with
real keyboard, mouse, touch, and gamepad input on Desktop, iPhone Portrait, and Tesla Landscape,
and saves proof PNGs strictly under %TEMP%/krunked-qa-menus/.
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "dist"
OUT_DIR = Path(os.environ.get("TEMP", tempfile.gettempdir())) / "krunked-qa-menus"

DESKTOP = {"viewport": {"width": 1280, "height": 720}}
TESLA = {"viewport": {"width": 1200, "height": 800}}
PHONE_LANDSCAPE = {"viewport": {"width": 844, "height": 390}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True}
IPHONE = {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True}

# A real run: evolve the whip, fight a god-mode horde, then drop god mode and actually die.
PLAY_UNTIL_DEATH = """
() => {
  const d = window.__KRUNKED_DEBUG__;
  const step = (n) => {
    for (let i = 0; i < n; i += 1) {
      const mode = d.getSnapshot().mode;
      if (mode === 'level_up') d.choosePerk(2);
      else if (mode === 'chest') d.dismissChest();
      else if (mode !== 'playing') return;
      d.stepTicks(6);
    }
  };
  d.startRun('hollow_reaper', 4242424, 'ashwood_courtyard');
  d.command({ type: 'set_god_mode', enabled: true });
  d.grantWeapon('arc_whip', 8);
  d.grantWeapon('orbit_blades', 3);
  d.grantWeapon('homing_bolt', 4);
  d.grantPassive('vital_vessel', 2);
  d.openChestNow(1);
  d.dismissChest();
  d.command({ type: 'warp_minute', deltaMinutes: 3 });
  step(200);
  d.command({ type: 'rosary_purge' });
  step(200);
  d.command({ type: 'set_god_mode', enabled: false });
  d.command({ type: 'warp_minute', deltaMinutes: 5 });
  step(1500);
  return d.getSnapshot().mode;
}
"""

# A real fight, then a warp to the final second of the night.
PLAY_UNTIL_DAWN = """
() => {
  const d = window.__KRUNKED_DEBUG__;
  d.startRun('lantern_knight', 4242424, 'dusk_iron_moor');
  d.command({ type: 'set_god_mode', enabled: true });
  d.grantWeapon('arc_whip', 8);
  d.grantWeapon('orbit_blades', 8);
  d.grantWeapon('frost_nova', 4);
  d.command({ type: 'warp_minute', deltaMinutes: 13 });
  for (let i = 0; i < 400; i += 1) {
    const mode = d.getSnapshot().mode;
    if (mode === 'level_up') d.choosePerk(0);
    else if (mode === 'chest') d.dismissChest();
    d.stepTicks(6);
  }
  d.command({ type: 'warp_minute', deltaMinutes: 60 });
  d.stepTicks(2);
  return d.getSnapshot().mode;
}
"""

# Rolls level-ups until one offers a pair-completing pick next to a relic.
LEVEL_UP_WITH_EVOLUTION = """
() => {
  const d = window.__KRUNKED_DEBUG__;
  for (let seed = 1; seed < 400; seed += 1) {
    d.startRun('lantern_knight', seed, 'ashwood_courtyard');
    d.command({ type: 'set_god_mode', enabled: true });
    d.grantWeapon('arc_whip', 7);
    d.grantWeapon('homing_bolt', 3);
    d.grantPassive('vital_vessel', 2);
    d.command({ type: 'warp_minute', deltaMinutes: 2 });
    d.stepTicks(150);
    if (d.getSnapshot().mode !== 'playing') continue;
    d.command({ type: 'set_god_mode', enabled: false });
    d.command({ type: 'force_level_up' });
    const types = [...document.querySelectorAll('.perk-type')].map((e) => e.textContent);
    if (
      document.querySelector('.perk-card.is-evo-ready') &&
      types.some((t) => t.includes('RELIC')) &&
      types.some((t) => t === 'NEW WEAPON')
    ) return seed;
  }
  return 0;
}
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def check(condition: object, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def mode(page: Page) -> str:
    return page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().mode")


def frames(page: Page, count: int = 2) -> None:
    for _ in range(count):
        page.evaluate("() => new Promise((resolve) => requestAnimationFrame(() => resolve()))")


def shot(page: Page, name: str) -> None:
    page.evaluate("() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => 0)))")
    page.wait_for_timeout(400)  # the compositor trails the main thread at phone density
    page.screenshot(path=str(OUT_DIR / name))


def check_layout(page: Page, where: str) -> None:
    """No horizontal overflow, no clipped text, and every control is at least 48px on both sides."""
    problems = page.evaluate(
        """
        () => {
          const layer = document.getElementById('ui-overlay-layer');
          const out = [];
          if (layer.scrollWidth > layer.clientWidth) out.push(`layer overflows sideways by ${layer.scrollWidth - layer.clientWidth}px`);
          for (const node of layer.querySelectorAll('*')) {
            const r = node.getBoundingClientRect();
            if (r.width === 0 || r.height === 0 || node.closest('.hero-portrait-frame, .reel-strip, .biome-boss-frame, .sr-only')) continue;
            if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`${node.className || node.tagName} leaves the screen: ${Math.round(r.left)}..${Math.round(r.right)}`);
            const parent = node.parentElement.getBoundingClientRect();
            if (node.matches('span, b, strong') && (r.right > parent.right + 2 || r.left < parent.left - 2)) out.push(`"${node.textContent}" spills out of ${node.parentElement.className}`);
            if (node.matches('button') && (r.width < 48 || r.height < 48)) out.push(`button ${node.textContent} is ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
          return out;
        }
        """
    )
    check(not problems, f"{where}: {problems}")


def check_fits(page: Page, where: str) -> None:
    extra = page.evaluate("() => { const l = document.getElementById('ui-overlay-layer'); return l.scrollHeight - l.clientHeight; }")
    check(extra <= 0, f"{where}: needs {extra}px of scrolling")


def check_ledger(page: Page, where: str) -> None:
    """The Rosary has its own row, and the rows account for every kill of the run."""
    names = page.locator(".ledger-name").all_inner_texts()
    check("ROSARY" in names, f"{where}: no Rosary row in {names}")
    rows = sum(int(text) for text in page.locator(".ledger-row:not(.is-empty) .ledger-kills").all_inner_texts())
    kills = snap(page)["kills"]
    check(rows == kills, f"{where}: ledger rows add up to {rows}, but the run has {kills} kills")


def check_hud_buttons(browser, url: str, errors: list[str]) -> None:
    """SND / F9 / Pause keep pace with the canvas HUD on every aspect ratio and clear its stat plates."""
    sizes = [(DESKTOP, 36), (TESLA, 36), ({"viewport": {"width": 1920, "height": 800}}, 36), ({"viewport": {"width": 3440, "height": 1440}}, 72), (IPHONE, 48), (PHONE_LANDSCAPE, 48)]
    for device, minimum in sizes:
        where = f"HUD at {device['viewport']}"
        ctx = browser.new_context(**device)
        page = open_game(ctx, url, errors)
        for notch in (False, True) if device is IPHONE else (False,):
            if notch:
                set_safe_area(page)
            page.evaluate("() => window.__KRUNKED_DEBUG__.startRun('lantern_knight', 5)")
            frames(page)
            boxes = [page.locator(f"#btn-hud-{name}").bounding_box() for name in ("audio", "tools", "pause")]
            view = snap(page)["viewport"]
            for left, right in zip(boxes, boxes[1:]):
                check(left["x"] + left["width"] <= right["x"], f"{where}: buttons overlap")
                check(left["y"] == right["y"], f"{where}: buttons are not level")
            for box in boxes:
                check(box["width"] >= minimum and box["height"] >= minimum, f"{where}: button is {box['width']}x{box['height']}")
                check(box["y"] >= (59 if notch else 0), f"{where}: button sits under the notch")
                check(box["x"] + box["width"] <= device["viewport"]["width"], f"{where}: button leaves the screen")
                bottom = (box["y"] + box["height"]) * view["logicalHeight"] / view["cssHeight"]
                check(bottom <= view["hudButtons"]["bottomLogical"], f"{where}: button covers the stat plates")
            overflow = page.eval_on_selector_all(".hud-chip-btn", "(n) => n.filter((e) => e.scrollWidth > e.offsetWidth).length")
            check(overflow == 0, f"{where}: a label spills out of its button")
            if not device.get("has_touch"):
                page.mouse.click(boxes[2]["x"] + 3, boxes[2]["y"] + boxes[2]["height"] - 3)
                expect_mode(page, "paused", f"clicking the corner of the pause button, {where}")
        ctx.close()


def check_two_tap(page: Page, act: str, armed: str, outcome: str) -> None:
    """One press of a run-ending button must never end the run, however it is pressed."""
    button = page.locator(f"[data-act={act}]")
    idle = button.inner_text()

    def expect(label: str, after: str) -> None:
        expect_mode(page, "paused", after)
        check(button.inner_text() == label, f"after {after}: button reads {button.inner_text()!r}, expected {label!r}")

    before = button.bounding_box()
    button.click()
    expect(armed, f"one click on {act}")
    check(button.bounding_box() == before, f"{act} moved while arming")
    page.keyboard.press("ArrowUp")
    expect(idle, f"moving off an armed {act}")
    button.click()
    page.mouse.click(20, 700)
    expect(idle, f"clicking away from an armed {act}")
    button.click()
    other = page.locator("[data-act=title]" if act == "restart" else "[data-act=restart]")
    other.click()
    expect(idle, f"arming the other action after {act}")
    button.focus()
    page.keyboard.press("Enter")
    expect(armed, f"one Enter on a focused {act}")
    page.wait_for_timeout(3200)
    expect(idle, f"{act} left armed for three seconds")
    page.keyboard.press("Space")
    expect(armed, f"one Space on a focused {act}")
    page.keyboard.press("Space")
    expect_mode(page, outcome, f"a confirmed {act}")


def open_game(context, url: str, errors: list[str]) -> Page:
    page = context.new_page()
    page.on("console", lambda m: errors.append(m.text) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto(url, wait_until="networkidle")
    page.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady === true", timeout=8000)
    check(page.evaluate("() => document.fonts.check('16px \"Krunked Pixel\"') && [...document.fonts].some((f) => f.status === 'loaded')"), "pixel typeface did not load")
    frames(page)
    return page


def set_safe_area(page: Page) -> None:
    page.evaluate(
        """
        () => {
          document.documentElement.style.setProperty('--safe-top', '59px');
          document.documentElement.style.setProperty('--safe-bottom', '34px');
          window.dispatchEvent(new Event('resize'));
        }
        """
    )
    frames(page)


def prepare_level_up(page: Page) -> None:
    check(page.evaluate(LEVEL_UP_WITH_EVOLUTION) > 0, "no level-up offered a ready evolution")
    frames(page)


def capture(browser, url: str, errors: list[str]) -> None:
    ctx = browser.new_context(**DESKTOP)
    page = open_game(ctx, url, errors)
    check_layout(page, "desktop title")
    check_fits(page, "desktop title")
    shot(page, "01-desktop-title-select.png")
    prepare_level_up(page)
    check_layout(page, "desktop level-up")
    check_fits(page, "desktop level-up")
    shot(page, "02-desktop-levelup.png")
    page.evaluate("() => window.__KRUNKED_DEBUG__.choosePerk(0)")
    page.evaluate("() => window.__KRUNKED_DEBUG__.setPaused(true)")
    frames(page)
    check_layout(page, "desktop pause")
    check_fits(page, "desktop pause")
    shot(page, "03-desktop-pause-audio.png")
    check(page.evaluate(PLAY_UNTIL_DEATH) == "gameover", "the scripted run survived")
    frames(page)
    check_layout(page, "desktop fallen")
    check_fits(page, "desktop fallen")
    check_ledger(page, "desktop fallen")
    shot(page, "04-desktop-fallen-summary.png")
    check(page.evaluate(PLAY_UNTIL_DAWN) == "victory", "the scripted run never reached dawn")
    frames(page)
    check_layout(page, "desktop victory")
    check_fits(page, "desktop victory")
    shot(page, "extra-desktop-victory.png")
    for count in (1, 3, 5):
        page.evaluate(
            f"() => {{ const d = window.__KRUNKED_DEBUG__; d.startRun('lantern_knight', 77711); d.grantWeapon('arc_whip', 6); d.grantPassive('vital_vessel', 1); d.openChestNow({count}); }}"
        )
        frames(page)
        check_layout(page, f"desktop chest {count}")
        check_fits(page, f"desktop chest {count}")
        shot(page, f"extra-desktop-chest-{count}.png")
    ctx.close()

    ctx = browser.new_context(**IPHONE)
    page = open_game(ctx, url, errors)
    check_layout(page, "iphone title")
    shot(page, "05-iphone-title-select.png")
    set_safe_area(page)
    check_fits(page, "iphone title inside the notch and home bar")
    shot(page, "extra-iphone-title-notch.png")
    page.evaluate("() => { document.documentElement.style.removeProperty('--safe-top'); document.documentElement.style.removeProperty('--safe-bottom'); }")
    page.set_viewport_size({"width": 390, "height": 664})  # Safari's toolbars, which also consume the insets
    frames(page, 4)
    check_layout(page, "iphone title under browser toolbars")
    check_fits(page, "iphone title under browser toolbars")
    shot(page, "extra-iphone-title-toolbar.png")
    page.set_viewport_size({"width": 390, "height": 844})
    frames(page, 4)
    prepare_level_up(page)
    check_layout(page, "iphone level-up")
    shot(page, "06-iphone-levelup-stacked.png")
    set_safe_area(page)
    check_fits(page, "iphone level-up inside the notch and home bar")
    page.evaluate("() => window.__KRUNKED_DEBUG__.choosePerk(0)")
    page.evaluate("() => window.__KRUNKED_DEBUG__.setPaused(true)")
    frames(page)
    check_layout(page, "iphone pause")
    check_fits(page, "iphone pause")
    shot(page, "extra-iphone-pause.png")
    check(page.evaluate(PLAY_UNTIL_DEATH) == "gameover", "the scripted run survived")
    frames(page)
    check_layout(page, "iphone fallen")
    check_fits(page, "iphone fallen")
    check_ledger(page, "iphone fallen")
    shot(page, "extra-iphone-fallen.png")
    page.evaluate("() => { const d = window.__KRUNKED_DEBUG__; d.startRun('lantern_knight', 77711); d.grantWeapon('arc_whip', 6); d.grantPassive('vital_vessel', 1); d.openChestNow(5); }")
    frames(page)
    check_layout(page, "iphone chest 5")
    check_fits(page, "iphone chest 5")
    shot(page, "extra-iphone-chest-5.png")
    ctx.close()

    ctx = browser.new_context(**TESLA)
    page = open_game(ctx, url, errors)
    check_layout(page, "tesla title")
    check_fits(page, "tesla title")
    shot(page, "extra-tesla-title.png")
    page.evaluate("() => window.__KRUNKED_DEBUG__.startRun('lantern_knight', 5)")
    page.click("#btn-hud-audio")
    frames(page)
    page.keyboard.press("F9")
    frames(page)
    shot(page, "extra-tesla-hud-f9.png")
    ctx.close()

    ctx = browser.new_context(**PHONE_LANDSCAPE)
    page = open_game(ctx, url, errors)
    check_layout(page, "phone landscape title")
    check_fits(page, "phone landscape title")
    shot(page, "extra-landscape-title.png")
    prepare_level_up(page)
    check_layout(page, "phone landscape level-up")
    check_fits(page, "phone landscape level-up")
    shot(page, "extra-landscape-levelup.png")
    ctx.close()


# ------------------------------------------------------------------ Inputs

PAD_SCRIPT = """
window.__pad = { axes: [0, 0, 0, 0], down: new Set() };
navigator.getGamepads = () => [{
  id: 'Test Pad', index: 0, connected: true, mapping: 'standard', axes: window.__pad.axes,
  buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: window.__pad.down.has(i), touched: false, value: window.__pad.down.has(i) ? 1 : 0 })),
  timestamp: performance.now(),
}];
"""


def snap(page: Page) -> dict:
    return page.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot()")


def expect_mode(page: Page, expected: str, after: str) -> None:
    frames(page)
    check(mode(page) == expected, f"after {after}: expected {expected}, got {mode(page)}")


def force_level_up(page: Page) -> list[str]:
    page.evaluate("() => { const d = window.__KRUNKED_DEBUG__; d.command({ type: 'set_god_mode', enabled: true }); d.command({ type: 'force_level_up' }); }")
    expect_mode(page, "level_up", "force level up")
    return page.eval_on_selector_all(".perk-title", "(nodes) => nodes.map((n) => n.textContent)")


def build_of(page: Page) -> dict[str, int]:
    player = snap(page)["player"]
    return {w["weaponId"]: w["level"] for w in player["weapons"]} | {p["passiveId"]: p["level"] for p in player["passives"]}


def expect_perk(page: Page, before: dict[str, int], title: str, after: str) -> None:
    expect_mode(page, "playing", after)
    changed = [key for key, level in build_of(page).items() if before.get(key) != level]
    check(changed == [title.lower().replace(" ", "_")], f"{after} picked {changed}, expected {title}")


def step_one_live_tick(page: Page) -> None:
    """Advances one sim tick, not counting ticks a combat hit-stop holds frozen."""
    page.evaluate(
        """
        () => {
          const d = window.__KRUNKED_DEBUG__;
          const from = d.getSnapshot().elapsedSec;
          for (let i = 0; i < 30 && d.getSnapshot().elapsedSec === from; i += 1) d.stepTicks(1);
        }
        """
    )


def expect_mouse_live(page: Page, after: str) -> None:
    """Pointer control must be back on the first sim tick after an overlay closes."""
    for x, facing in ((120, -1), (1160, 1)):
        page.mouse.move(x, 360)
        step_one_live_tick(page)
        state = snap(page)
        check(state["inputMode"] == "mouse", f"after {after}: input is {state['inputMode']}, not mouse")
        check(state["player"]["facingX"] * facing > 0.7, f"after {after}: hero ignores the mouse in {state['mode']} at {state['mouseLogical']} ({state['player']['facingX']})")


def check_keyboard_and_mouse(browser, url: str, errors: list[str]) -> None:
    ctx = browser.new_context(**DESKTOP)
    page = open_game(ctx, url, errors)
    selected = lambda group: page.locator(f"{group}.is-selected").evaluate_all("(n) => n.map((e) => e.dataset.heroId ?? e.dataset.biomeId)")
    heroes = page.eval_on_selector_all(".hero-card", "(n) => n.map((e) => e.dataset.heroId)")
    biomes = page.eval_on_selector_all(".biome-card", "(n) => n.map((e) => e.dataset.biomeId)")

    for key, hero, biome in (("ArrowRight", 1, 0), ("KeyD", 2, 0), ("KeyA", 1, 0), ("ArrowDown", 1, 1), ("KeyW", 1, 0), ("Digit3", 1, 2)):
        page.keyboard.press(key)
        frames(page)
        check(selected(".hero-card") == [heroes[hero]] and selected(".biome-card") == [biomes[biome]], f"title key {key}")
        check((snap(page)["heroId"], snap(page)["biomeId"]) == (heroes[hero], biomes[biome]), f"title key {key} did not reach the sim")
    page.click(".hero-card >> nth=3")
    page.click(".biome-card >> nth=1")
    frames(page)
    check((snap(page)["heroId"], snap(page)["biomeId"]) == (heroes[3], biomes[1]), "title mouse selection")
    page.keyboard.press("Enter")
    expect_mode(page, "playing", "Enter on the title")
    check((snap(page)["heroId"], snap(page)["biomeId"]) == (heroes[3], biomes[1]), "the run started with the wrong hero or stage")

    page.keyboard.press("Escape")
    expect_mode(page, "paused", "Escape")
    music = page.locator(".pause-shell [data-audio=music]")
    loud = music.get_attribute("aria-label")
    levels = [loud]
    page.keyboard.press("ArrowDown")
    for how in ("keyboard", "keyboard", "focused", "focused"):
        if how == "focused":
            music.focus()
        page.keyboard.press("Enter")
        frames(page)
        levels.append(music.get_attribute("aria-label"))
    check(len(set(levels[:4])) >= 3 and all(a != b for a, b in zip(levels, levels[1:])), f"Enter must step the volume once per press: {levels}")
    while music.get_attribute("aria-label") != loud:
        music.click()
    page.keyboard.press("Escape")
    expect_mode(page, "playing", "Escape from pause")
    expect_mouse_live(page, "Escape from pause")

    page.keyboard.press("Escape")
    frames(page)
    page.click("[data-act=resume]")
    check(mode(page) == "playing", "Resume click")
    expect_mouse_live(page, "Resume click")

    for how in ("arrows", "digit", "wasd", "click"):
        before = build_of(page)
        titles = force_level_up(page)
        pick = {"arrows": 1, "digit": 2, "wasd": 2, "click": 0}[how]
        if how == "arrows":
            page.keyboard.press("ArrowRight")
            page.keyboard.press("Enter")
        elif how == "digit":
            page.keyboard.press("Digit3")
        elif how == "wasd":
            page.keyboard.press("KeyA")
            page.keyboard.press("Space")
        else:
            page.click(f".perk-card >> nth={pick}")
        expect_perk(page, before, titles[pick], f"perk by {how}")
        expect_mouse_live(page, f"perk by {how}")

    for how in ("Enter", "button", "backdrop"):
        page.evaluate("() => window.__KRUNKED_DEBUG__.openChestNow(3)")
        expect_mode(page, "chest", "opening a chest")
        if how == "Enter":
            page.keyboard.press("Enter")
        elif how == "button":
            page.click("#btn-claim-chest")
        else:
            page.mouse.click(40, 680)
        expect_mode(page, "playing", f"chest by {how}")
        expect_mouse_live(page, f"chest by {how}")

    page.evaluate("() => window.__KRUNKED_DEBUG__.setPaused(true)")
    frames(page)
    tick = snap(page)["tick"]
    check_two_tap(page, "restart", "CONFIRM RESTART?", "playing")
    check(snap(page)["tick"] < tick and len(snap(page)["player"]["passives"]) == 0, "Restart must begin a fresh run")
    page.keyboard.press("Escape")
    frames(page)
    check_two_tap(page, "title", "CONFIRM QUIT?", "title")
    page.dblclick(".hero-card >> nth=2")
    expect_mode(page, "title", "double-clicking a hero card")

    for key, expected in (("Enter", "playing"), ("ArrowRight", "title")):
        check(page.evaluate(PLAY_UNTIL_DEATH) == "gameover", "the scripted run survived")
        frames(page)
        if key != "Enter":
            page.keyboard.press(key)
        page.keyboard.press("Enter")
        expect_mode(page, expected, f"run summary {key}")
    ctx.close()


def check_gamepad(browser, url: str, errors: list[str]) -> None:
    ctx = browser.new_context(**TESLA)
    ctx.add_init_script(PAD_SCRIPT)
    page = open_game(ctx, url, errors)
    a, b, start, up, down, left, right = 0, 1, 9, 12, 13, 14, 15

    def press(index: int) -> None:
        page.evaluate(f"() => window.__pad.down.add({index})")
        frames(page)
        page.evaluate(f"() => window.__pad.down.delete({index})")
        frames(page)

    for index in (right, right, left, down):
        press(index)
    picked = (page.locator(".hero-card.is-selected").get_attribute("data-hero-id"), page.locator(".biome-card.is-selected").get_attribute("data-biome-id"))
    check(page.locator(".hero-card >> nth=1").get_attribute("data-hero-id") == picked[0], "d-pad hero select")
    check(page.locator(".biome-card >> nth=1").get_attribute("data-biome-id") == picked[1], "d-pad stage select")
    press(a)
    expect_mode(page, "playing", "gamepad A on the title")
    check((snap(page)["heroId"], snap(page)["biomeId"]) == picked, "gamepad run started wrong")
    press(start)
    expect_mode(page, "paused", "gamepad Start")
    press(down)
    press(up)
    press(b)
    expect_mode(page, "playing", "gamepad B from pause")
    press(start)
    press(a)
    expect_mode(page, "playing", "gamepad A on Resume")
    press(start)
    for _ in range(3):
        press(up)
    press(up)
    press(a)
    expect_mode(page, "paused", "one gamepad A on a run-ending button")
    press(b)
    before = build_of(page)
    titles = force_level_up(page)
    press(right)
    press(a)
    expect_perk(page, before, titles[1], "gamepad perk")
    page.evaluate("() => window.__KRUNKED_DEBUG__.openChestNow(1)")
    frames(page)
    press(a)
    expect_mode(page, "playing", "gamepad A on a chest")
    page.evaluate("() => { window.__pad.axes = [1, 0, 0, 0]; }")
    frames(page)
    page.evaluate("() => window.__KRUNKED_DEBUG__.stepTicks(3)")
    check(snap(page)["inputMode"] == "gamepad" and snap(page)["player"]["vx"] > 0, "stick must steer after the overlays")
    page.evaluate("() => { window.__pad.axes = [0, 0, 0, 0]; }")
    check(page.evaluate(PLAY_UNTIL_DEATH) == "gameover", "the scripted run survived")
    frames(page)
    press(b)
    expect_mode(page, "title", "gamepad B on the run summary")
    ctx.close()


def check_touch(browser, url: str, errors: list[str]) -> None:
    ctx = browser.new_context(**IPHONE)
    page = open_game(ctx, url, errors)
    cdp = ctx.new_cdp_session(page)

    def touch(kind: str, *points: tuple[int, int]) -> None:
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y} for x, y in points]})

    def lift_thumb() -> None:
        # Settle first: Chromium swallows the tap that follows an instant flick, on any page
        page.wait_for_timeout(40)
        touch("touchMove", (240, 640))
        page.wait_for_timeout(40)
        touch("touchEnd")

    def expect_thumb_live(after: str) -> None:
        touch("touchStart", (160, 640))
        touch("touchMove", (240, 640))
        step_one_live_tick(page)
        state = snap(page)
        lift_thumb()
        check(state["inputMode"] == "touch" and state["player"]["vx"] > 0, f"after {after}: thumbstick is dead ({state['inputMode']})")

    page.locator(".hero-card >> nth=2").tap()
    page.locator(".biome-card >> nth=2").tap()
    frames(page)
    check(page.locator(".hero-dossier.is-active .hero-name").inner_text() == "PLAGUE ALCHEMIST", "the dossier must follow the tapped hero")
    page.locator("#btn-start-run").tap()
    expect_mode(page, "playing", "tapping Enter the Night")
    check(snap(page)["heroId"] == "plague_alchemist", "tapped hero did not start")
    expect_thumb_live("the title")

    # A level-up interrupts a held thumb: the next touch must steer at once
    touch("touchStart", (160, 640))
    touch("touchMove", (240, 640))
    before = build_of(page)
    titles = force_level_up(page)
    lift_thumb()
    page.locator(".perk-card >> nth=1").tap()
    expect_perk(page, before, titles[1], "tapping a perk")
    expect_thumb_live("a tapped perk")

    page.evaluate("() => window.__KRUNKED_DEBUG__.openChestNow(5)")
    frames(page)
    page.locator("#btn-claim-chest").tap()
    expect_mode(page, "playing", "tapping the chest button")
    expect_thumb_live("a tapped chest")

    page.locator("#btn-hud-pause").tap()
    expect_mode(page, "paused", "tapping the pause chip")
    for act in ("restart", "title"):
        page.locator(f"[data-act={act}]").tap()
        expect_mode(page, "paused", f"one tap on {act}")
    page.locator("[data-act=resume]").tap()
    expect_mode(page, "playing", "tapping Resume")
    expect_thumb_live("tapping Resume")
    ctx.close()


def main() -> int:
    if not (DIST_DIR / "index.html").exists():
        print("ERROR: dist/index.html missing; run `npm run build` first.", file=sys.stderr)
        return 1
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []
    handler = functools.partial(QuietHandler, directory=str(DIST_DIR))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                capture(browser, url, errors)
                check_keyboard_and_mouse(browser, url, errors)
                check_gamepad(browser, url, errors)
                check_touch(browser, url, errors)
                check_hud_buttons(browser, url, errors)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    check(not errors, f"console or page errors: {errors}")
    print(json.dumps({"status": "PASSED", "outDir": str(OUT_DIR)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
