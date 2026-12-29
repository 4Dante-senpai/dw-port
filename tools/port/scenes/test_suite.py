#!/usr/bin/env python3
"""suite.py accepts the versioned suite and names each kind of mistake; no disc data."""
import copy
import importlib.util
from pathlib import Path
import tomllib
import unittest

here = Path(__file__).parent
spec = importlib.util.spec_from_file_location("suite", here / "suite.py")
suite = importlib.util.module_from_spec(spec)
spec.loader.exec_module(suite)
DATA = tomllib.loads((here / "suite.toml").read_text())


class Suite(unittest.TestCase):
    def broken(self, scene_id, text, **change):
        data = copy.deepcopy(DATA)
        next(s for s in data["scene"] if s["id"] == scene_id).update(change)
        self.assertTrue(any(text in e for e in suite.check(data)), suite.check(data))

    def test_versioned_suite(self):
        self.assertEqual(len(suite.overlays(suite.ROOT)), 16)
        self.assertEqual(suite.check(DATA), [])

    def test_missing_overlay(self):
        data = {**DATA, "scene": [s for s in DATA["scene"] if s["overlay"] != "kar"]}
        self.assertEqual(suite.check(data), ["overlay kar has no Scene"])

    def test_mistakes(self):
        self.broken("kar_match", "unique", id="fish_cast")
        self.broken("kar_match", "unknown overlay", overlay="nope")
        self.broken("kar_match", "keys must be", extra=1)
        self.broken("kar_match", "USA symbols", checkpoints=["KAR_nope"])
        self.broken("kar_match", "belongs to the overlay", checkpoints=["checkCurlingMap"],
                    captures=["checkCurlingMap+1"])
        self.broken("kar_match", "captures must be", captures=["KAR_tick+1"])
        self.broken("kar_match", "does not match state", state="planned")
        self.broken("kar_match", "no start", entry={"start": "evl"})
        self.broken("kar_match", "ends at VBlank", captures=["frame0+1"])
        self.broken("mov_opening", "no Scene", entry={"scene": "nope"})
        self.broken("mov_opening", "differ from", entry={"scene": "newgame"})
        self.broken("kar_match", "[cards]", state="planned", entry={"card": "nope"})
        self.broken("kar_match", "story", story="")
        self.broken("btl_first_battle", "no playtest_", entry={"regress": "nope"})
        self.broken("btl_first_battle", "ends at VBlank 119000", captures=["frame0+1"])


unittest.main()
