#!/usr/bin/env python3
"""Checks tools/port/scenes/suite.toml: every overlay has a well-formed Scene (story 6.1).

usage: suite.py [SUITE]
"""
from pathlib import Path
import re
import sys
import tomllib

sys.path.insert(0, str(Path(__file__).resolve().parent))
from starts import STARTS

ROOT = Path(__file__).resolve().parents[3]
KEYS = {"id", "overlay", "state", "story", "entry", "captures", "checkpoints"}
ENTRIES = {"ready": {"regress", "scene", "start"}, "planned": {"boot", "card"}}


def symbols(path):
    return set(re.findall(r"^(\w+) = 0x", path.read_text(), re.M)) if path.is_file() else set()


def overlays(root):
    enum = re.search(r"enum Overlay\s*\{(.*?)\}", (root / "include/dw/utils.h").read_text(), re.S)[1]
    return [name.lower() for name in re.findall(r"(\w+)_REL\s*=", enum)]


def check(suite, root=ROOT):
    """Returns the list of problems."""
    errors, seen = [], set()
    known = overlays(root)
    names = set().union(*(symbols(p) for p in (root / "config/us").glob("symbols*.txt")))
    regress = dict(re.findall(r"\b(\w+):(\d+)\b", re.search(
        r"foreach\(regress (.*?)\)", (root / "CMakeLists.txt").read_text(), re.S)[1]))
    scenes, cards = suite.get("scene", []), suite.get("cards", {})
    for scene in scenes:
        name = scene.get("id")
        def bad(text):
            errors.append(f"{name}: {text}")
        if set(scene) != KEYS:
            bad(f"keys must be {sorted(KEYS)}")
            continue
        if not re.fullmatch(r"[a-z][a-z0-9_]*", name) or name in seen:
            bad("id must be unique snake_case")
        seen.add(name)
        if scene["overlay"] not in known:
            bad(f"unknown overlay {scene['overlay']}")
            continue
        own = symbols(root / f"config/us/symbols_{scene['overlay']}.txt")
        points = scene["checkpoints"]
        if not points or any(p.split("#")[0] not in names for p in points):
            bad("checkpoints must be USA symbols")
        # SHOP has no symbols of its own in the USA build.
        elif own and not any(p.split("#")[0] in own for p in points):
            bad("no checkpoint belongs to the overlay")
        captures = [re.fullmatch(r"([\w#]+)\+(\d+)", c) for c in scene["captures"]]
        if not captures or not all(captures) or any(c[1] not in points + ["frame0"] for c in captures):
            bad('captures must be "<checkpoint or frame0>+<VBlanks>"')
        if not re.fullmatch(r"6\.[2-6]", scene["story"]):
            bad("story must be 6.2 to 6.6")
        entry = scene["entry"]
        if len(entry) != 1 or not set(entry) <= ENTRIES.get(scene["state"], set()):
            bad(f"entry does not match state {scene['state']}")
            continue
        (kind, value), = entry.items()
        if kind == "regress":
            if not (root / f"tools/port/playtest/regress/{value}.inputs.txt").is_file() or value not in regress:
                bad(f"no playtest_{value} regression")
            elif scene["captures"] != [f"frame0+{regress[value]}"]:
                bad(f"playtest_{value} ends at VBlank {regress[value]}")
        elif kind == "start":
            loads, vblanks = STARTS.get(value, ((), 0))[:2]
            if known.index(scene["overlay"]) + 1 not in (loads if isinstance(loads, tuple) else (loads,)):
                bad(f"no start {value} that loads this overlay")
            elif scene["captures"] != [f"frame0+{vblanks}"]:
                bad(f"start {value} ends at VBlank {vblanks}")
        elif kind == "card":
            if value not in cards:
                bad(f"card {value} is not in [cards]")
        elif not (root / f"tools/port/scenes/{value}.toml").is_file():
            bad(f"no Scene {value}.toml")
        elif kind == "scene":
            target = tomllib.loads((root / f"tools/port/scenes/{value}.toml").read_text())
            if (target.get("overlay"), target.get("checkpoints")) != (scene["overlay"], points):
                bad(f"overlay and checkpoints differ from {value}.toml")
    errors += [f"overlay {o} has no Scene" for o in known if o not in {s.get("overlay") for s in scenes}]
    return errors


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name("suite.toml")
    data = tomllib.loads(path.read_text())
    problems = check(data)
    for problem in problems:
        print(f"suite: {problem}", file=sys.stderr)
    ready = sum(s.get("state") == "ready" for s in data.get("scene", []))
    print(f"suite: {len(data.get('scene', []))} Scenes, {ready} ready, {len(problems)} problems")
    sys.exit(bool(problems))
