#!/usr/bin/env python3
"""Starts the game from edited save cards and checks that each start loads its overlay.

usage: starts.py BUILD OUTPUT [START...]   (exit 77 without DW1_DISC_DIR)

The port writes a new save, this script edits it (map, partner, clock) and Continue loads it, so an overlay
is minutes away instead of hours. Cards are game saves: they stay in OUTPUT and never enter the repo.
"""
from concurrent.futures import ThreadPoolExecutor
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
CONTINUE = "603 0008,663 0000,703 0008,727 0000,949 0040,961 0000,984 4000,1000 0000,1044 4000,1060 0000,1104 4000,1120 0000,1164 4000,1180 0000,1244 4000,1260 0000,1324 4000,1340 0000"

# SavegamePayload (src/main/main_menu.c), USA offsets. The card holds two copies after a 0x200 header.
COPIES, SIZE = (0x2200, 0x3100), 0xF00
FIELDS = dict(main_state=(0x0, "i"), partner_type=(0x1B8, "i"), hour=(0x1D4, "h"), minute=(0x1D6, "h"),
              energy=(0x21C, "h"), lifetime=(0x228, "h"), evo_timer=(0x236, "h"), lives=(0x48F, "b"),
              screen=(0x49A, "B"), exit=(0x49C, "B"), checksum=(0x4FC, "i"))
STATS = 0x270  # hp, mp, off, def, speed, brain, current hp and mp
BASE = dict(main_state=1, partner_type=3, hour=9, minute=5, energy=50, lifetime=300, lives=3, exit=0)

# name: (overlay id, VBlanks, edited fields)
STARTS = {
    "evl": (4, 9000, dict(partner_type=2, evo_timer=40, hour=8, minute=50, screen=SCREEN_CC, exit=9)),
    "fish_map6": (3, 6000, dict(screen=6)),
    "fish_map8": (3, 6000, dict(screen=8)),
    "kar": (5, 6000, dict(screen=136)),
    "dget": (12, 6000, dict(screen=0xD0)),
    "shop": (11, 6000, dict(screen=0x83)),
}


def checksum(payload):
    return sum(payload[:0x4E4]) + sum(payload[0x500:SIZE])


def edit(card, fields):
    """Returns the 128 KiB card with both save copies edited."""
    card = bytearray(card)
    payload = bytearray(card[COPIES[0]:COPIES[0] + SIZE])
    def get(name):
        offset, kind = FIELDS[name]
        return struct.unpack_from("<" + kind, payload, offset)[0]
    # A layout change would show up here before the game sees a corrupt save.
    if len(card) != 131072 or get("checksum") != checksum(payload) or get("screen") != SCREEN_CC:
        raise ValueError("the base card is not a new game save")
    struct.pack_into("<8h", payload, STATS, 500, 500, 100, 100, 100, 100, 500, 500)
    for name, value in (BASE | fields).items():
        offset, kind = FIELDS[name]
        struct.pack_into("<" + kind, payload, offset, value)
    struct.pack_into("<i", payload, FIELDS["checksum"][0], checksum(payload))
    for copy in COPIES:
        card[copy:copy + SIZE] = payload
    return bytes(card)


def play(build, directory, inputs, vblanks, card=None):
    """Runs the game in an empty directory; returns (log, card file)."""
    shutil.rmtree(directory, ignore_errors=True)
    directory.mkdir(parents=True)
    (directory / "inputs.txt").write_text(inputs.replace(",", "\n") + "\n")
    if card:
        (directory / "card1.mcd").write_bytes(card)
    result = subprocess.run([str(build), "--headless", "--pack", str(build.parent / "us.pack"), "--card1", "card1.mcd",
                             "--inputs", "inputs.txt", "--inputs-from", "frame0", "--vblanks", str(vblanks),
                             "--digest", "digest.txt", "--digest-every", "60"],
                            cwd=directory, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=6000)
    log = result.stdout.decode(errors="replace")
    (directory / "log.txt").write_text(log)
    if result.returncode or re.search("runtime error|AddressSanitizer", log):
        raise ValueError(f"exit {result.returncode}; see {directory}/log.txt")
    return log, directory / "card1.mcd"


def start(build, output, base, name):
    overlay, vblanks, fields = STARTS[name]
    try:
        card = edit(base, fields)
        digests = []
        for run in ("a", "b"):
            log, _ = play(build, output / f"{name}-{run}", CONTINUE, vblanks, card)
            digests.append((output / f"{name}-{run}/digest.txt").read_text().splitlines()[-1])
        visited = [int(n) for n in re.findall(r"playtest: overlay (\d+) at", log)]
        if overlay not in visited:
            return f"{name}: never loads overlay {overlay}, only {visited}"
        if digests[0] != digests[1]:
            return f"{name}: two runs differ"
    except (ValueError, subprocess.TimeoutExpired) as error:
        return f"{name}: {error}"
    print(f"{name}: overlay {overlay}, {digests[0]}")


def main():
    if not os.environ.get("DW1_DISC_DIR"):
        print("starts: DW1_DISC_DIR not set; skipped")
        return 77
    build, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    _, card = play(build, output / "base", NEWGAME, 1600)
    base = card.read_bytes()
    with ThreadPoolExecutor(int(os.environ.get("DW1_JOBS", "2"))) as pool:
        problems = [p for p in pool.map(lambda n: start(build, output, base, n), sys.argv[3:] or STARTS) if p]
    for problem in problems:
        print("starts:", problem, file=sys.stderr)
    return bool(problems)


if __name__ == "__main__":
    sys.exit(main())
