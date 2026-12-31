#!/usr/bin/env python3
"""Starts the game from edited save cards and checks that each start loads its overlay.

usage: starts.py BUILD OUTPUT [START...|MAP...|maps]   (exit 77 without DW1_DISC_DIR)
       starts.py BUILD OUTPUT --web [START...]   only writes cards, inputs and index.json for the browser suite

The port writes a new save, this script edits it (map, partner, clock) and Continue loads it, so an overlay
is minutes away instead of hours. Every named start plays its scene. A number starts on that map and
walks around for 4000 VBlanks; `maps` does it on every map: one run each, it only has to end cleanly. Cards are game saves: they stay in OUTPUT and never enter the repo.
"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys

SCREEN_CC = 0xCC
# Absolute VBlanks of the card_newgame and card_continue Scenes.
NEWGAME = "603 0008,663 0000,703 0008,727 0000,984 4000,1000 0000,1044 4000,1060 0000,1104 4000,1120 0000,1164 4000,1180 0000,1244 4000,1260 0000,1324 4000,1340 0000,1404 4000,1420 0000"
TITLE = "603 0008,663 0000,703 0008,727 0000"
CONTINUE = "603 0008,663 0000,703 0008,727 0000,949 0040,961 0000,984 4000,1000 0000,1044 4000,1060 0000,1104 4000,1120 0000,1164 4000,1180 0000,1244 4000,1260 0000,1324 4000,1340 0000"

# SavegamePayload (src/main/main_menu.c), USA offsets. The card holds two copies after a 0x200 header.
COPIES, SIZE = (0x2200, 0x3100), 0xF00
FIELDS = dict(main_state=(0x0, "i"), partner_type=(0x1B8, "i"), hour=(0x1D4, "h"), minute=(0x1D6, "h"),
              energy=(0x21C, "h"), lifetime=(0x228, "h"), evo_timer=(0x236, "h"), lives=(0x48F, "b"),
              condition=(0x1E0, "i"), sickness_timer=(0x216, "h"),
              screen=(0x49A, "B"), exit=(0x49C, "B"), checksum=(0x4FC, "i"))
TAMER_POSITION, PARTNER_POSITION = 0x4, 0x14  # apart from the tamer: a new game leaves both on one spot, unable to walk
TRIGGERS, PSTATS = 0x290 + 245, 0x290 + 345  # ScriptState in the save
INVENTORY = 0x290 + 0x17C  # 30 item types, 30 amounts
STATS = 0x270  # off, def, speed, brain, priorities[4], moves[4] (one move, as after an evolution), hp, mp, current,
              # then unk1, efeSubEffect, isHit and vabId (partner_impl.c always uses 4)
BASE = dict(main_state=1, partner_type=3, hour=9, minute=5, energy=50, lifetime=300, lives=3, exit=0)

def taps(first, last):
    """Confirm button every 60 VBlanks."""
    return "".join(f",{v} 4000,{v + 8} 0000" for v in range(first, last, 60))


# Registered today (day 0, cup 0, partner 3), against recruits 200 + type (3 to 14, rookies and up): closes the reminder, then walks to the waiting room door.
TOURNAMENT = dict(triggers=(37, 38, 39, *range(203, 215)), pstats={2: 0, 3: 0, 4: 3},
                  inputs=taps(2000, 2300) + ",2400 0090,2460 0010,2610 0000" + taps(2630, 40000))

# Battle Mode from the title: reads both cards (the same one twice), then one controller picks both teams and fights.
VERSUS = dict(fighters=(3, 17, 5, 20), card2=True, title=True,
              inputs="".join(f",{v} 0040,{v + 12} 0000" for v in (949, 989, 1029)) + taps(1100, 2500) +
              "".join(f",{v + n * 20} {button},{v + n * 20 + 8} 0000" for v in range(2520, 9000, 80)
                      for n, button in enumerate(("1000", "2000", "0008", "4000"))))
# The final boss: Giromon with its three strongest moves wins in about 10000 VBlanks and the ending follows.
BOSS = dict(at=(-350, -1450), stat=999, hp=9999, moves=(0x39, 0x32, 0x38), inputs=taps(1700, 18000))

# Rods and meat in the bag: opens the menu, picks Fish and the bait, turns to the lake, casts, loses the bait to a fish and casts again.
FISHING = dict(triggers=(45, 46), item=38, at=(650, -3250),
               inputs=taps(1700, 2200) + ",2260 1000,2272 0000,2400 4000,2412 0000,2700 4000,2712 0000"
               ",2950 0020,3040 0000,3100 4000,3108 0000,3130 4000,3138 0000" +
               "".join(f",{v} 4000,{v + 12} 0000" for v in range(7000, 9000, 24)))

# name: (overlay ids, VBlanks, edited fields[, edit() extras and inputs])
STARTS = {
    "evl": (4, 9000, dict(partner_type=2, evo_timer=40, hour=8, minute=50, screen=SCREEN_CC, exit=9)),
    "fish_map6": (3, 9000, dict(screen=6, hour=12), FISHING),
    "fish_map8": (3, 6000, dict(screen=8)),
    "kar": (5, 14000, dict(screen=235, hour=12), dict(at=(400, 0), inputs=taps(1700, 2300) + ",2340 0080,2352 0000" + taps(2440, 14000))),
    # The same walk with the short fades (port/psyq/options.h) turned on just before leaving the map.
    "kar_short": (5, 4500, dict(screen=235, hour=12), dict(at=(400, 0), inputs=taps(1700, 2300) + ",2340 0080 1,2352 0000" + taps(2440, 4500))),
    "dget": (12, 6000, dict(screen=0xD0)),
    "std": (2, 10000, dict(screen=0xD0, hour=12), TOURNAMENT),
    "trn2": (13, 6000, dict(screen=107), dict(at=(-750, 950), inputs=taps(1700, 6000))),
    "dooa_doo2": ((9, 8), 8500, dict(screen=SCREEN_CC, lifetime=0), dict(inputs=taps(1700, 8500))),  # dies of old age, is reborn
    "eab_endi": ((16, 1, 15), 18000, dict(screen=225, partner_type=41), BOSS),
    "vs": (6, 9000, dict(screen=SCREEN_CC), VERSUS),
    "murd": (14, 6000, dict(screen=SCREEN_CC, condition=0x40, sickness_timer=12), dict(inputs=taps(1700, 6000))),
    "shop": (11, 6000, dict(screen=131, hour=12), dict(at=(150, 750), inputs=taps(1700, 6000))),
    "trn": (10, 6000, dict(screen=112, hour=12), dict(at=(750, -1450), inputs=taps(1700, 6000))),
}


# Not on the disc: YAKA01, YAKA21 and the entries without a name (MAP_ENTRIES in src/main/map.c).
NO_MAP = {50, 61, *range(239, 247), 250, 251, 252}
MAPS = [str(n) for n in range(255) if n not in NO_MAP]
WANDER = taps(2000, 2300) + "".join(f",{2400 + i * 150} {pad},{2520 + i * 150} 0000,{2525 + i * 150} 4000,{2533 + i * 150} 0000"
                                    for i, pad in enumerate(("0010", "0020", "0040", "0080") * 2))


def checksum(payload):
    return sum(payload[:0x4E4]) + sum(payload[0x500:SIZE])


def edit(card, fields, triggers=(), pstats={}, at=(0, 0), fighters=(), stat=100, hp=500, moves=(0x2E,), item=None):
    """Returns the 128 KiB card with both save copies edited."""
    card = bytearray(card)
    payload = bytearray(card[COPIES[0]:COPIES[0] + SIZE])
    def get(name):
        offset, kind = FIELDS[name]
        return struct.unpack_from("<" + kind, payload, offset)[0]
    # A layout change would show up here before the game sees a corrupt save.
    if len(card) != 131072 or get("checksum") != checksum(payload) or get("screen") != SCREEN_CC:
        raise ValueError("the base card is not a new game save")
    struct.pack_into("<4h4x4B5hbBh", payload, STATS, stat, stat, stat, stat, *(*moves, 0xFF, 0xFF, 0xFF)[:4], hp, hp, hp, hp, -1, -1, 0, 4)
    struct.pack_into("<3i", payload, TAMER_POSITION, at[0], 0, at[1])
    struct.pack_into("<3i", payload, PARTNER_POSITION, at[0] - 400, 0, at[1] + 400)
    for slot, digimon in enumerate(fighters):  # RegisteredDigimon (include/dw/vs.h), for the VS mode
        struct.pack_into("<7h14s4B", payload, 0x500 + slot * 64, 500, 500, 100, 100, 100, 100, 50, "ＴＥＳＴ".encode("shift_jis"), digimon, 0x2E, 0xFF, 0xFF)
    if item is not None:  # ten in the first slot
        payload[INVENTORY], payload[INVENTORY + 30] = item, 10
    for trigger in triggers:
        payload[TRIGGERS + trigger // 8] |= 1 << trigger % 8
    for index, value in pstats.items():
        payload[PSTATS + index] = value
    for name, value in (BASE | fields).items():
        offset, kind = FIELDS[name]
        struct.pack_into("<" + kind, payload, offset, value)
    struct.pack_into("<i", payload, FIELDS["checksum"][0], checksum(payload))
    for copy in COPIES:
        card[copy:copy + SIZE] = payload
    return bytes(card)


def play(build, directory, inputs, vblanks, card=None, card2=False, state=()):
    """Runs the game in an empty directory; returns (log, card file)."""
    shutil.rmtree(directory, ignore_errors=True)
    directory.mkdir(parents=True)
    (directory / "inputs.txt").write_text(inputs.replace(",", "\n") + "\n")
    if card:
        (directory / "card1.mcd").write_bytes(card)
    if card2:
        (directory / "card2.mcd").write_bytes(card)
    result = subprocess.run([str(build), "--headless", "--pack", str(build.parent / "us.pack"), "--card1", "card1.mcd",
                             "--card2", "card2.mcd",  # both slots always hold a card, blank if new, as in the browser
                             "--inputs", "inputs.txt", "--inputs-from", "frame0", "--vblanks", str(vblanks),
                             "--digest", "digest.txt", "--digest-every", "60",
                             *(("--state-ranges", str(build.parent / "dw1.ranges"), *state) if state else ())],
                            cwd=directory, env=dict(os.environ, DW1_ALIAS_CHECK="1"), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=6000)
    log = result.stdout.decode(errors="replace")
    (directory / "log.txt").write_text(log)
    if result.returncode or re.search("runtime error|AddressSanitizer", log):
        raise ValueError(f"exit {result.returncode}; see {directory}/log.txt")
    return log, directory / "card1.mcd"


def prepare(base, name):
    """(overlays, VBlanks, inputs, card, whether slot 2 holds a copy) of a named start."""
    overlays, vblanks, fields, *extra = STARTS[name]
    extra = dict(extra[0]) if extra else {}
    # Battle Mode is three downs from the title instead of one, so that start brings its own cursor inputs.
    inputs = (TITLE if extra.pop("title", False) else CONTINUE) + extra.pop("inputs", "")
    card2 = extra.pop("card2", False)
    return overlays if isinstance(overlays, tuple) else (overlays,), vblanks, inputs, edit(base, fields, **extra), card2


def pinned():
    """Digest at the end of each start, fixed after looking at its captures; equal in every native build and in web."""
    return dict(line.split() for line in Path(__file__).with_name("starts.digests").read_text().splitlines())


def web(output, base, names):
    index = []
    for name in names:
        _, vblanks, inputs, card, card2 = prepare(base, name)
        (output / f"{name}.mcd").write_bytes(card)
        (output / f"playtest_start_{name}.replay.txt").write_text(inputs.replace(",", "\n") + "\n")
        index.append(dict(name=name, vblanks=vblanks, digest=pinned()[name], card2=card2))
    (output / "index.json").write_text(json.dumps(index))


def start(build, output, base, name):
    if name.isdigit():
        try:
            log, _ = play(build, output / name, CONTINUE + WANDER, 4000, edit(base, dict(screen=int(name), hour=12)))
        except (ValueError, subprocess.TimeoutExpired) as error:
            return f"map {name}: {error}"
        print(f"map {name}: overlays {sorted(set(re.findall(r'playtest: overlay (.+?) at', log)) - {'7'})}")
        return None
    try:
        overlays, vblanks, inputs, card, card2 = prepare(base, name)
        digests = []
        # The first run saves a state at 60 %; the second continues from it and must end the same (story 9.3).
        # `vs` never reaches the frame loop where states are taken: its second run is a plain one.
        state = output / f"{name}-a/state"
        for run in ("a", "b"):
            if run == "b" and name != "vs" and not state.exists():
                return f"{name}: no safe point for a save state after VBlank {vblanks * 6 // 10}"
            options = ("--save-state", "state", "--save-state-vblank", str(vblanks * 6 // 10)) if run == "a" else \
                ("--load-state", str(state)) if state.exists() else ()
            if run == "b":
                visited = [int(n) for n in re.findall(r"playtest: overlay (\d+) at", log)]
            log, _ = play(build, output / f"{name}-{run}", inputs, vblanks, card, card2, options)
            digests.append((output / f"{name}-{run}/digest.txt").read_text().splitlines()[-1])
        state.unlink(missing_ok=True)
        if not set(overlays) <= set(visited):
            return f"{name}: loads {visited}, not every one of {overlays}"
        if digests[0] != digests[1]:
            return f"{name}: two runs differ (the second continues from a save state)"
        if digests[0].split()[-1] != pinned().get(name):
            return f"{name}: digest {digests[0]}, pinned {pinned().get(name)}"
    except (ValueError, subprocess.TimeoutExpired) as error:
        return f"{name}: {error}"
    aliases = sorted(set(re.findall(r"aliasing: (.*), VBlank", log)))
    print(f"{name}: aliasing {aliases}") if aliases else None
    print(f"{name}: overlays {visited}, {digests[0]}")


def main():
    if not os.environ.get("DW1_DISC_DIR"):
        print("starts: DW1_DISC_DIR not set; skipped")
        return 77
    build, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    _, card = play(build, output / "base", NEWGAME, 1600)
    base = card.read_bytes()
    if sys.argv[3:4] == ["--web"]:
        web(output, base, sys.argv[4:] or STARTS)
        return 0
    with ThreadPoolExecutor(int(os.environ.get("DW1_JOBS", "2"))) as pool:
        problems = [p for p in pool.map(lambda n: start(build, output, base, n), MAPS if sys.argv[3:] == ["maps"] else sys.argv[3:] or STARTS) if p]
    for problem in problems:
        print("starts:", problem, file=sys.stderr)
    return bool(problems)


if __name__ == "__main__":
    sys.exit(main())
