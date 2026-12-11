"""Real-Chromium audio verification for Krunked Survivors.

Verifies:
1. Rendered signal: the real engine is rendered through an `OfflineAudioContext` (every song with and
   without the boss layer, plus a worst-case horde) and measured for peak, RMS, and clipping.
2. Gesture unlock, and that no context exists before one.
3. Song per biome, boss layer in/out, pause ducking without suspension, and suspension on tab hide.
4. HUD popover, Pause row, and F9 mute toggle: touch targets, stay in sync, and persist over reload.
5. Voice cap under a live 300-enemy horde, with zero console or page errors.

Screenshots go strictly to `%TEMP%\\krunked-qa-audio\\` (never tracked in git).
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import subprocess
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "dist"
OUT_DIR = Path(os.environ.get("TEMP", tempfile.gettempdir())) / "krunked-qa-audio"
MAX_VOICES = 56
MIN_TARGET_CSS_PX = 44
DEFAULT_MUSIC = 0.2
BIOMES = ("ashwood_courtyard", "ember_sanctum", "dusk_iron_moor")

BUNDLE_JS = """
require('esbuild').buildSync({
  stdin: {
    contents: "export * from './src/audio/audioEngine.ts'; export { CAST_IDS, SFX_IDS } from './src/audio/sfxBank.ts';",
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true, format: 'iife', globalName: 'KA', outfile: process.argv[1],
});
"""

# Drives the real engine on a virtual clock: offline rendering pauses every ~40 ms to run the pump.
MEASURE_JS = """
async ({ seconds, biome, boss, mode, music, sfx, script }) => {
  const rate = 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  Object.defineProperty(ctx, 'state', { get: () => 'running' });
  let pump = () => {};
  const engine = KA.createAudioEngine({
    createContext: () => ctx,
    storage: { getItem: (k) => k !== 'krunked.audio.v3' ? null : JSON.stringify({ muted: false, music, sfx }), setItem: () => {} },
    setInterval: (fn) => { pump = fn; },
    setTimeout: () => {},
    now: () => 0,
    random: () => 0.5,
  });
  engine.unlock();
  engine.syncScene(mode, biome, boss);
  const block = Math.ceil((0.04 * rate) / 128) * 128;
  const horde = KA.SFX_IDS.filter((id) => !/^(ui_|gameover|victory|boss|chest)/.test(id));
  let tick = 0;
  let voices = 0;
  for (let frame = block; frame < seconds * rate - block; frame += block) {
    ctx.suspend(frame / rate).then(() => {
      pump();
      if (script === 'horde') engine.playCues(horde);
      else if (script && tick === 0) engine.playSfx(script);
      tick += 1;
      voices = Math.max(voices, engine.getDebugInfo().peakVoices);
      ctx.resume = OfflineAudioContext.prototype.resume;
      ctx.resume();
    });
  }
  pump();
  const out = await ctx.startRendering();
  let peak = 0, sum = 0, clipped = 0, bad = 0, n = 0, lateSum = 0;
  for (let c = 0; c < out.numberOfChannels; c += 1) {
    const d = out.getChannelData(c);
    for (let i = 0; i < d.length; i += 1) {
      const a = Math.abs(d[i]);
      if (!(a <= 4)) bad += 1;
      if (a > peak) peak = a;
      if (a >= 0.985) clipped += 1;
      sum += a * a;
      n += 1;
    }
  }
  // Loudest 50 ms: how hard a cue lands after the compressor and limiter
  const left = out.getChannelData(0);
  const win = Math.round(rate * 0.05);
  let loud = 0;
  for (let s = 0; s + win < left.length; s += 441) {
    let e = 0;
    for (let i = 0; i < win; i += 1) e += left[s + i] ** 2;
    if (e > loud) loud = e;
  }
  const info = engine.getDebugInfo();
  const db = (x) => Math.round(200 * Math.log10(Math.max(1e-6, x))) / 10;
  return { peakDb: db(peak), rmsDb: db(Math.sqrt(sum / n)), loudDb: db(Math.sqrt(loud / win)), clipped, bad, voices, capped: info.droppedByCap };
}
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def check(ok: bool, message: str) -> None:
    if not ok:
        raise AssertionError(message)


def measure_signal(page, bundle: Path) -> dict[str, object]:
    page.add_script_tag(path=str(bundle))
    report: dict[str, object] = {}

    def run(name: str, **kw: object) -> dict[str, float]:
        args = {"seconds": 8, "biome": "ashwood_courtyard", "boss": False, "mode": "playing", "music": 1, "sfx": 1, "script": ""}
        args.update(kw)
        result = page.evaluate(MEASURE_JS, args)
        report[name] = result
        check(result["bad"] == 0, f"{name}: NaN/runaway samples {result}")
        check(result["clipped"] == 0, f"{name}: clipped {result}")
        check(result["voices"] <= MAX_VOICES, f"{name}: voice cap {result}")
        return result

    for biome in BIOMES:
        base = run(f"music:{biome}", biome=biome, seconds=30)
        boss = run(f"boss:{biome}", biome=biome, seconds=30, boss=True)
        check(base["rmsDb"] > -34, f"{biome} music inaudible: {base}")
        check(boss["rmsDb"] > base["rmsDb"], f"{biome} boss layer adds nothing")
        # Whole-song pass: no note may ever be refused by the voice budget
        full = run(f"full:{biome}", biome=biome, seconds=62, boss=True)
        check(full["capped"] == 0, f"{biome}: {full['capped']} notes dropped by the voice cap")
    paused = run("music:paused", mode="paused")
    check(paused["rmsDb"] < report["music:ashwood_courtyard"]["rmsDb"] - 6, f"pause does not duck: {paused}")
    run("horde+music+boss", boss=True, script="horde", seconds=12)
    casts = page.evaluate("() => KA.CAST_IDS")
    for sfx in page.evaluate("() => KA.SFX_IDS"):
        solo = run(f"sfx:{sfx}", music=0, script=sfx, seconds=3)
        check(solo["peakDb"] > -32 or sfx in casts, f"{sfx} is inaudible: {solo}")
    # Balance at the shipped music level: the payoffs ride well above the band, and casts never ride above the payoffs
    shipped = [run(f"default:{b}", biome=b, seconds=30, music=DEFAULT_MUSIC)["rmsDb"] for b in BIOMES]
    check(-40 < min(shipped) and max(shipped) < -30, f"default music should cushion, not vanish or dominate: {shipped}")
    peak_of = lambda sfx: report[f"sfx:{sfx}"]["peakDb"]  # noqa: E731
    payoffs = ("hit", "kill", "kill_elite", "crit")
    for sfx in (*payoffs, "multi_kill", "xp", "xp_amber", "xp_violet", "xp_prismatic", "levelup", "hurt"):
        check(peak_of(sfx) >= max(shipped) + 12, f"{sfx} peaks at {peak_of(sfx)} dB, buried under music at {max(shipped)} dB RMS")
    # Impact-first: measured at the speaker, auto-casts sit 8-12 dB under the blows they land
    loud_of = lambda sfx: report[f"sfx:{sfx}"]["loudDb"]  # noqa: E731
    mean = lambda ids: sum(map(loud_of, ids)) / len(ids)  # noqa: E731
    gap = mean(("hit", "kill", "crit")) - mean(casts)
    report["castGapDb"] = round(gap, 1)
    check(8 <= gap <= 12.5, f"casts sit {gap:.1f} dB under the impacts")
    softest = min(map(loud_of, ("hit", "kill", "crit", "xp", "xp_amber", "xp_violet", "xp_prismatic", "pickup_gold")))
    for cast in casts:
        check(loud_of(cast) < softest - 1, f"{cast} at {loud_of(cast)} dB crowds the hits and pickups ({softest} dB)")
        check(loud_of(cast) > -40, f"{cast} is inaudible at {loud_of(cast)} dB")
    return report


AUDIO = "window.__KRUNKED_DEBUG__.getSnapshot().audio"


def audio(page) -> dict:
    return page.evaluate(f"() => {AUDIO}")


def wait_audio(page, predicate: str) -> None:
    page.wait_for_function(f"() => {{ const a = {AUDIO}; return {predicate}; }}", timeout=8000)


def sizes(page, selector: str) -> list[dict]:
    return page.eval_on_selector_all(
        selector,
        "els => els.map(e => { const r = e.getBoundingClientRect(); "
        "return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, vw: innerWidth }; })",
    )


def check_targets(page, selector: str) -> None:
    boxes = sizes(page, selector)
    check(len(boxes) == 3, f"{selector}: expected 3 buttons, got {len(boxes)}")
    for b in boxes:
        check(b["w"] >= MIN_TARGET_CSS_PX and b["h"] >= MIN_TARGET_CSS_PX, f"{selector} too small: {b}")
        check(b["x"] >= 0 and b["right"] <= b["vw"], f"{selector} off-screen: {b}")


def pause(page) -> None:
    """Clears any level-up or chest that opened on its own, then pauses."""
    page.evaluate(
        "() => { const d = window.__KRUNKED_DEBUG__; const mode = () => d.getSnapshot().mode;"
        " for (let i = 0; i < 20 && mode() !== 'playing'; i += 1) { d.choosePerk(0); d.dismissChest(); }"
        " d.setPaused(true); }"
    )
    page.wait_for_selector(".modal-shell .audio-row")


def verify_live(browser, url: str, errors: list[str]) -> dict[str, object]:
    report: dict[str, object] = {}
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    def watch(page) -> None:
        page.on("console", lambda m: errors.append(m.text) if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda err: errors.append(str(err)))

    ctx = browser.new_context(viewport={"width": 1280, "height": 720})
    page = ctx.new_page()
    watch(page)
    page.goto(url)
    page.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady")
    check(audio(page)["contextState"] == "none", "context must not exist before a gesture")
    check(audio(page)["settings"] == {"muted": False, "music": DEFAULT_MUSIC, "sfx": 1}, f"unexpected defaults {audio(page)['settings']}")

    page.mouse.click(5, 5)
    wait_audio(page, "a.contextState === 'running' && a.song === 'ashwood_courtyard'")
    page.evaluate("() => window.__KRUNKED_DEBUG__.startRun('lantern_knight', 7)")
    page.evaluate("() => window.__KRUNKED_DEBUG__.command({ type: 'set_god_mode', enabled: true })")

    for biome in ("ember_sanctum", "dusk_iron_moor"):
        page.evaluate(f"() => window.__KRUNKED_DEBUG__.command({{ type: 'switch_biome', biomeId: '{biome}' }})")
        wait_audio(page, f"a.song === '{biome}'")

    page.evaluate("() => window.__KRUNKED_DEBUG__.command({ type: 'spawn_boss' })")
    wait_audio(page, "a.bossLayer")
    page.evaluate("() => window.__KRUNKED_DEBUG__.command({ type: 'kill_all' })")
    wait_audio(page, "!a.bossLayer")

    # Live horde with a full loadout
    page.evaluate(
        """() => {
          const d = window.__KRUNKED_DEBUG__;
          for (const w of ['arc_whip', 'homing_bolt', 'orbit_blades', 'boomerang_cleaver', 'storm_strike', 'frost_nova']) d.grantWeapon(w, 8);
          d.command({ type: 'warp_minute', deltaMinutes: 12 });
        }"""
    )
    for _ in range(40):
        page.evaluate(
            "() => { const d = window.__KRUNKED_DEBUG__; const m = d.getSnapshot().mode;"
            " if (m === 'level_up') d.choosePerk(0); else if (m === 'chest') d.dismissChest(); }"
        )
        page.wait_for_timeout(150)
    horde = audio(page)
    report["liveHorde"] = {k: horde[k] for k in ("peakVoices", "stolen", "droppedByCap", "droppedByCooldown")}
    check(8 < horde["peakVoices"] <= MAX_VOICES, f"live voices out of range: {horde}")

    # HUD popover (desktop)
    page.evaluate("() => { const d = window.__KRUNKED_DEBUG__; d.choosePerk(0); d.dismissChest(); }")
    page.evaluate("() => window.__KRUNKED_DEBUG__.startRun('lantern_knight', 9)")
    page.wait_for_selector("#btn-hud-audio", state="visible")
    page.click("#btn-hud-audio")
    check_targets(page, "#hud-audio-popover .audio-btn")
    page.click("#hud-audio-popover [data-audio=mute]")
    check(audio(page)["settings"]["muted"], "HUD mute did not mute")
    page.screenshot(path=str(OUT_DIR / "01-desktop-hud-popover.png"))
    # Same state shown by the F9 drawer, which unmutes it again
    page.keyboard.press("F9")
    check(page.inner_text("[data-action=audio-mute]") == "SOUND: MUTED", "F9 drawer out of sync")
    page.click("[data-action=audio-mute]")
    check(not audio(page)["settings"]["muted"], "F9 toggle did not unmute")
    page.wait_for_timeout(50)
    page.screenshot(path=str(OUT_DIR / "02-desktop-f9.png"))
    page.keyboard.press("F9")

    # Pause row ducks without suspending, and settings persist across a reload
    pause(page)
    check_targets(page, ".modal-shell .audio-btn")
    page.click(".modal-shell [data-audio=music]")
    page.click(".modal-shell [data-audio=sfx]")
    page.click(".modal-shell [data-audio=sfx]")
    page.screenshot(path=str(OUT_DIR / "03-desktop-pause.png"))
    check(audio(page)["contextState"] == "running", "pause must duck, not suspend")
    saved = audio(page)["settings"]
    check(saved == {"muted": False, "music": 0.33, "sfx": 0.33}, f"unexpected settings {saved}")
    page.reload()
    page.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot()")
    check(audio(page)["settings"] == saved, "settings lost on reload")
    report["persisted"] = saved

    # Tab hide suspends the context, show resumes it
    page.mouse.click(5, 5)
    wait_audio(page, "a.contextState === 'running'")
    set_visibility = (
        "(v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });"
        " document.dispatchEvent(new Event('visibilitychange')); }"
    )
    page.evaluate(set_visibility, "hidden")
    wait_audio(page, "a.contextState === 'suspended'")
    page.evaluate(set_visibility, "visible")
    wait_audio(page, "a.contextState === 'running'")
    ctx.close()

    # Returning players: only an untouched default moves, and only once
    saves = (
        ("v1", {"muted": False, "music": 1, "sfx": 0.66}, {"muted": False, "music": DEFAULT_MUSIC, "sfx": 0.66}),
        ("v2", {"muted": True, "music": 0.1, "sfx": 0.66}, {"muted": True, "music": DEFAULT_MUSIC, "sfx": 0.66}),
        ("v2", {"muted": False, "music": 0, "sfx": 1}, {"muted": False, "music": 0, "sfx": 1}),
        ("v2", {"muted": False, "music": 0.66, "sfx": 1}, {"muted": False, "music": 0.66, "sfx": 1}),
        ("v3", {"muted": False, "music": 0.1, "sfx": 1}, {"muted": False, "music": 0.1, "sfx": 1}),
    )
    for version, old, expected in saves:
        octx = browser.new_context()
        octx.add_init_script(f"localStorage.setItem('krunked.audio.{version}', {json.dumps(json.dumps(old))})")
        opage = octx.new_page()
        watch(opage)
        opage.goto(url)
        opage.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot()")
        check(audio(opage)["settings"] == expected, f"{version} save {old} became {audio(opage)['settings']}")
        octx.close()

    # Touch unlock and reachable controls on phone portrait and landscape
    for name, w, h in (("portrait", 390, 844), ("landscape", 844, 390)):
        mctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, has_touch=True, is_mobile=True)
        mpage = mctx.new_page()
        watch(mpage)
        mpage.goto(url)
        mpage.wait_for_function("() => window.__KRUNKED_DEBUG__?.getSnapshot().atlasReady")
        mpage.touchscreen.tap(8, h - 8)
        wait_audio(mpage, "a.contextState === 'running'")
        mpage.evaluate("() => window.__KRUNKED_DEBUG__.startRun('lantern_knight', 7)")
        mpage.evaluate("() => window.__KRUNKED_DEBUG__.command({ type: 'set_god_mode', enabled: true })")
        mpage.wait_for_selector("#btn-hud-audio", state="visible")
        mpage.tap("#btn-hud-audio")
        check_targets(mpage, "#hud-audio-popover .audio-btn")
        # Quick taps up here must not trip the triple-tap drawer shortcut
        for _ in range(4):
            mpage.tap("#hud-audio-popover [data-audio=music]")
        check(not mpage.evaluate("() => window.__KRUNKED_DEBUG__.getSnapshot().drawerOpen"), "audio taps opened the F9 drawer")
        check(audio(mpage)["settings"]["music"] == 0, "four taps should step music up through full to off")
        mpage.screenshot(path=str(OUT_DIR / f"04-{name}-hud.png"))
        mpage.wait_for_selector("#hud-audio-popover", state="hidden", timeout=6000)
        pause(mpage)
        check_targets(mpage, ".modal-shell .audio-btn")
        mpage.screenshot(path=str(OUT_DIR / f"05-{name}-pause.png"))
        mctx.close()
    return report


def main() -> int:
    check((DIST_DIR / "index.html").exists(), "run `npm run build` first")
    errors: list[str] = []
    handler = functools.partial(QuietHandler, directory=str(DIST_DIR))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    try:
        with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
            bundle = Path(tmp) / "audio-engine.js"
            subprocess.run(["node", "-e", BUNDLE_JS, str(bundle)], cwd=REPO_ROOT, check=True)
            browser = pw.chromium.launch(headless=True)
            try:
                blank = browser.new_page()
                signal = measure_signal(blank, bundle)
                blank.close()
                live = verify_live(browser, url, errors)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    check(not errors, f"console/page errors: {errors}")
    print(json.dumps({"status": "PASSED", "signal": signal, "live": live, "outDir": str(OUT_DIR)}, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
