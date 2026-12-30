#!/usr/bin/env python3
"""The short fades (docs/port/game-options.md) make a zone change shorter and nothing else: same events, same order.

usage: test_short_fades.py DW1 OUTPUT   (exit 77 without DW1_DISC_DIR)
"""
import os, re, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

if not os.environ.get("DW1_DISC_DIR"):
    print("short fades: DW1_DISC_DIR not set; skipped")
    sys.exit(77)
sys.path.insert(0, str(Path(__file__).parent))
import starts

# Everything the zone change and the scripts of both maps do, except what follows the animations (the steps of playSound).
EVENTS = ("fadeToBlack", "addMapNameObject", "changeMap", "unloadMap", "runMapHeadScript", "callScriptSection", "loadMap",
          "fadeFromBlack", "tamerSetState", "partnerSetState", "checkMapInteraction", "stopGameTime", "startGameTime",
          "startAnimationTamer", "startAnimation", "playMusic", "setTrigger", "unsetTrigger", "addObject", "removeObject")
os.environ["DW1_CPU_PROBE"] = ",".join((*EVENTS, "renderFadeIn"))
build, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
_, card = starts.play(build, output / "base", starts.NEWGAME, 1600)
base = card.read_bytes()


def change(name):
    _, _, inputs, card, _ = starts.prepare(base, name)
    log, _ = starts.play(build, output / name, inputs, 3500, card)
    calls = [(m[0], int(m[1])) for m in re.findall(r"^cpu-function (\w+) enter \d+ (\d+)", log, re.M) if int(m[1]) > 2352]
    began = next(k for n, k in calls if n == "fadeToBlack")
    shown = next(k for n, k in calls if n == "fadeFromBlack" and k > began)
    # Until both fades are over; what follows starts from the new map, not from the fade.
    calls = [(n, k) for n, k in calls if began <= k <= shown + 95]
    at = {n: max(k for name, k in calls if name == n) - began for n in ("changeMap", "fadeFromBlack", "renderFadeIn")}
    return [n for n, _ in calls if n in EVENTS], at


with ThreadPoolExecutor(2) as pool:
    (events, long), (short_events, short) = pool.map(change, ("kar", "kar_short"))
print(f"VBlanks since the fade begins, original: {long}\nVBlanks since the fade begins, short:    {short}\n{len(events)} events")
if events != short_events:
    sys.exit(f"the events differ:\n{events}\n{short_events}")
if not short["renderFadeIn"] <= long["renderFadeIn"] - 50:
    sys.exit("the zone change is not shorter")
