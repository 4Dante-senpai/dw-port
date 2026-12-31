#!/usr/bin/env python3
"""Seeded inputs after a fixed scene or recorded prefix: weighted noise (generate) or a bot with goals (Policy).

Policy decides from the state channel records only; same seed and same records give the same answers.
Controls are cited in docs/port/playtest.md.
"""
import argparse
import random
import shutil
import subprocess
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BUTTON_MASKS = (0, 1 << 14, 1 << 13, 1 << 12, 1 << 3, 1 << 4, 1 << 5, 1 << 6, 1 << 7)
BUTTON_WEIGHTS = (18, 30, 5, 3, 1, 10, 10, 10, 10)
HOLD_MIN = 8
HOLD_MAX = 90
RELEASE_MIN = 8
RELEASE_MAX = 30

# Wire-order masks (--inputs).
UP, RIGHT, DOWN, LEFT = 0x10, 0x20, 0x40, 0x80
START, R1, CANCEL, CONFIRM, SQUARE = 0x8, 0x800, 0x1000, 0x4000, 0x8000  # CANCEL also opens the menu
DIRECTIONS = (UP, UP | RIGHT, RIGHT, DOWN | RIGHT, DOWN, DOWN | LEFT, LEFT, UP | LEFT)
MODES = ('random', 'explore', 'battle', 'menus', 'care', 'npc')
MODE_WEIGHTS = (10, 30, 25, 5, 10, 20)
MODE_VBLANKS = 3600
STUCK_VBLANKS = 1200
PRESS = 8
STEP = 30
WALK_STEPS = 20
FIGHT_GS = (1, 2, 3, 4)  # GAME_STATE values that are a fight
SLEEPY, HUNGRY, UNHAPPY, INJURED, SICK = 1, 4, 16, 32, 64


def read_inputs(path, options=False):
    """(VBlank, mask) pairs. With options, a third column of game options is accepted, and dropped."""
    events = []
    for line in Path(path).read_text().splitlines():
        fields = line.split()
        if len(fields) == 3 and options:
            int(fields.pop(), 16)
        if len(fields) != 2:
            raise ValueError('expected VBlank and hex mask')
        k, mask = int(fields[0]), int(fields[1], 16)
        if not 0 <= k <= 0xffffffff or not 0 <= mask <= 0xffff or (events and k <= events[-1][0]):
            raise ValueError('inputs must have increasing VBlanks and 16-bit masks')
        events.append((k, mask))
    return events


def write_inputs(path, events):
    Path(path).write_text(''.join(f'{k} {mask:04x}\n' for k, mask in events))


def resolve_prefix(path, binary, pack, work, card=None, launch=None):
    """Let the existing scene host resolve symbol-relative inputs once, before random input.

    The bot never reads game memory. The resulting prefix is an ordinary frame0 recording.
    """
    path, work = Path(path), Path(work)
    work.mkdir(parents=True, exist_ok=True)
    if path.suffix != '.toml':
        events = read_inputs(path)
        return events, (events[-1][0] + 1 if events else 0)
    scene = tomllib.loads(path.read_text())
    events = scene.get('inputs', [])
    if not scene.get('mark') and not any('after' in event for event in events) and scene.get('inputs_from', 'frame0') == 'frame0':
        return [(e['vblank'], sum(1 << bit for bit in e['buttons'])) for e in events], scene.get('capture_vblank', 0)
    inputs, checkpoints = work / 'scene.inputs', work / 'checkpoints.txt'
    names = scene.get('checkpoints', [])
    inputs.write_text(''.join((e['after'] + ' ' if names else '') +
                             f"{e['vblank']} {sum(1 << bit for bit in e['buttons']):04x}\n" for e in events))
    checkpoints.write_text(''.join(f"{name} {scene.get('window', 0)}\n" for name in names))
    record, digest = work / 'prefix.inputs', work / 'digest.txt'
    cmd = [str(binary), '--headless', '--frames', '40000', '--pack', str(pack), '--inputs', str(inputs),
           '--inputs-from', scene.get('inputs_from', 'frame0'),
           '--capture-mark', scene['mark'], '--capture-vblank', str(scene['capture_vblank']),
           '--capture', str(work / 'prefix.ppm'), '--record-inputs', str(record), '--digest', str(digest)]
    if names:
        cmd += ['--checkpoints', str(checkpoints)]
    if card:
        shutil.copyfile(card, work / 'input.mcd')
        shutil.copyfile(card, work / 'working.mcd')
        cmd += ['--card1', str(work / 'working.mcd')]
    if launch:
        launch(cmd, work, inputs)
        return read_inputs(record), int(digest.read_text().splitlines()[-1].split()[0])
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=3600)
    (work / 'stdout.txt').write_bytes(result.stdout)
    (work / 'stderr.txt').write_bytes(result.stderr)
    if result.returncode:
        raise ValueError(f'prefix host failed ({result.returncode}); see {work}/stderr.txt')
    return read_inputs(record), int(digest.read_text().splitlines()[-1].split()[0])


def generate(seed, vblanks, prefix=(), prefix_end=0):
    rng = random.Random(seed)
    result = [(k, mask) for k, mask in prefix if k <= vblanks]
    k = max(prefix_end + 1, result[-1][0] + 1 if result else 0)
    mask = result[-1][1] if result else 0
    while k <= vblanks:
        value = rng.choices(BUTTON_MASKS, weights=BUTTON_WEIGHTS)[0]
        if value != mask:
            result.append((k, value))
            mask = value
        k += rng.randint(HOLD_MIN, HOLD_MAX)
        if mask and k <= vblanks:
            result.append((k, 0))
            mask = 0
        k += rng.randint(RELEASE_MIN, RELEASE_MAX)
    return result


def press(*masks, gap=PRESS):
    return [step for mask in masks for step in ((mask, PRESS), (0, gap))]


class Policy:
    """Lockstep player: feed every record to step(); it returns (mask, hold) when record['want']."""

    def __init__(self, seed, limit, prefix=(), prefix_end=0, mode=None):
        self.seed, self.prefix_end, self.forced = seed, prefix_end, mode
        self.rng = random.Random(seed)
        # Forced random is exactly generate(); every other run only follows the prefix.
        self.events = generate(seed, limit, prefix, prefix_end) if mode == 'random' else list(prefix)
        self.until = float('inf') if mode == 'random' else prefix_end + 1
        self.index, self.mask = 0, 0
        self.mode = mode or MODES[seed % len(MODES)]
        self.mode_since = None
        self.queue = []
        # exploration graph, shared by every walking mode
        self.edges, self.tried, self.visits = {}, {}, {}
        self.walk, self.blocked = None, 0
        self.still, self.still_since, self.stalls = None, 0, 0
        # coverage, counted from the takeover
        self.screens = {}
        self.battles_started = self.battles_finished = self.stuck_switches = 0
        self.mode_vblanks = {}
        self.fighting = None
        self.last_k = None
        self.fight_since, self.fight_moved = 0, False

    def coverage(self):
        return dict(screens=sorted(self.screens), battles_started=self.battles_started,
                    battles_finished=self.battles_finished, mode_vblanks=dict(sorted(self.mode_vblanks.items())),
                    stuck_switches=self.stuck_switches)

    def step(self, r):
        k = r['k']
        self._observe(r)
        if not r['want']:
            return None
        if k < self.until:
            while self.index < len(self.events) and self.events[self.index][0] <= k:
                self.mask = self.events[self.index][1]
                self.index += 1
            following = self.events[self.index][0] if self.index < len(self.events) else 1000000 + k
            return self.mask, max(1, min(following, self.until, k + 1000000) - k)
        if not self.queue:
            self.queue = self._decide(r)
        return self.queue.pop(0)

    def _observe(self, r):
        k = r['k']
        fighting = r['gs'] in FIGHT_GS
        if k <= self.prefix_end:
            # A fight inherited from the prefix: its cursor position is unknown, so never move it.
            self.fighting = self.fight_moved = fighting
            return
        delta = 0 if self.last_k is None else k - self.last_k
        self.last_k = k
        self.mode_vblanks[self.mode] = self.mode_vblanks.get(self.mode, 0) + delta
        self.screens[r['screen']] = True
        if fighting and not self.fighting:
            self.battles_started += 1
            self.fight_since, self.fight_moved = k, False
            self.queue, self.walk = [], None
        elif self.fighting and not fighting:
            if self.battles_started > self.battles_finished:  # not the fight inherited from the prefix
                self.battles_finished += 1
            self.queue = []
        self.fighting = fighting
        if self.forced == 'random':
            return
        here = (r['screen'], r['tx'], r['ty'], r['tz'])
        if self.mode_since is None:
            self.mode_since, self.still_since = k, k
        if here != self.still:
            self.still, self.still_since, self.stalls = here, k, 0
        if k - self.still_since >= STUCK_VBLANKS:
            self.stuck_switches += 1
            self.still_since = k
            self._switch(k)
            if fighting:  # the tamer stands still in every fight: keep the plan, press nothing extra
                return
            # Leave whatever holds the tamer: a dialog, a menu level or two and, if that was not it, a pause.
            # A single Start: the pause loop can miss a second one that follows closely (and stay paused).
            self.stalls += 1
            self.queue = press(CONFIRM, *[CANCEL] * self.rng.randint(1, 4), gap=45)
            if self.stalls % 2 == 0:
                self.queue = press(START, gap=60) + self.queue
        elif k - self.mode_since >= MODE_VBLANKS and not self.queue:  # never cut a plan in half
            self._switch(k)

    def _switch(self, k):
        self.mode_since, self.walk, self.blocked = k, None, 0
        if not self.forced:
            others = [m for m in MODES if m != self.mode]
            self.mode = self.rng.choices(others, weights=[MODE_WEIGHTS[MODES.index(m)] for m in others])[0]

    def _decide(self, r):
        rng = self.rng
        if r['gs'] == 1:
            return self._fight(r)
        if r['paused'] != 1:  # a script is running: advance text and pick options
            self.walk = None
            return press(rng.choices((CONFIRM, DOWN, UP, CANCEL, START), weights=(20, 3, 2, 2, 1))[0])
        if r['gs'] in FIGHT_GS:
            return press(CONFIRM)
        if self.mode == 'random':
            mask = rng.choices(BUTTON_MASKS, weights=BUTTON_WEIGHTS)[0]
            return [(mask, rng.randint(HOLD_MIN, HOLD_MAX)), (0, rng.randint(RELEASE_MIN, RELEASE_MAX))]
        if self.mode == 'menus':
            # open, wander, then cancel out of every level
            keys = rng.choices((UP, DOWN, LEFT, RIGHT, CONFIRM, CANCEL), weights=(2, 4, 3, 3, 4, 2), k=16)
            return ([(CANCEL, PRESS), (0, 60)] + press(*keys, gap=20) + press(CANCEL, CANCEL, CANCEL, gap=30) +
                    self._walk(r))
        if self.mode == 'care':
            cond = r['cond']
            if cond & SLEEPY:  # menu option 6, from option 1 in a three-column grid
                return [(CANCEL, PRESS), (0, 60)] + press(DOWN, RIGHT, RIGHT, CONFIRM, gap=20) + [(0, 90)]
            if cond & (HUNGRY | UNHAPPY | INJURED | SICK) and rng.random() < 0.5:  # items, use one
                return ([(CANCEL, PRESS), (0, 60)] + press(CONFIRM, gap=45) +
                        press(*rng.choices((DOWN, RIGHT), k=rng.randint(0, 3)), gap=12) +
                        press(CONFIRM, CONFIRM, gap=45) + [(0, 120)] + press(CANCEL, CANCEL, CANCEL, gap=30) +
                        self._walk(r))
            return self._walk(r)  # tile 120 (toilet) triggers by walking on it
        if self.mode == 'npc':
            return self._walk(r) + press(CONFIRM)
        return self._walk(r)

    def _fight(self, r):
        rng = self.rng
        # The command cursor starts on the last command; two lefts wrap past "flee" (1) onto 2.
        if not self.fight_moved and r['k'] - self.fight_since >= 600:
            self.fight_moved = True
            if rng.random() < 0.5:
                return press(LEFT, LEFT, CONFIRM, gap=16)
        action = rng.choices(('confirm', 'finisher', 'item', 'wait'), weights=(5, 3, 1, 3))[0]
        if action == 'confirm':
            return press(CONFIRM)
        if action == 'finisher':
            return press(SQUARE)
        if action == 'item':
            return press(CANCEL, gap=45) + press(CONFIRM, CONFIRM, gap=30) + press(CANCEL, CANCEL, gap=30)
        return [(0, 60)]

    def _walk(self, r):
        """One step of the frontier walk: untried directions first, then the least visited destinations."""
        screen, here = r['screen'], (r['tx'], r['ty'], r['tz'])
        previous, self.walk = self.walk, None
        if screen not in self.visits or (previous and previous[0] != screen):  # one per arrival
            self.visits[screen] = self.visits.get(screen, 0) + 1
        extra = []
        if previous:
            old_screen, old_here, direction, steps = previous
            if screen != old_screen:
                self.edges[old_screen, direction] = screen
                self.tried[old_screen, direction] = True
                self.blocked = 0
            elif here == old_here:
                self.tried[old_screen, direction] = True
                self.blocked += 1
                if self.blocked >= 3:  # not walls but an open menu, probably
                    self.blocked = 0
                    extra = press(CANCEL, gap=30)
            else:
                self.blocked = 0
                if steps < WALK_STEPS:
                    self.walk = (screen, here, direction, steps + 1)
                    return [(direction | R1, STEP)]
                self.tried[screen, direction] = True
        untried = [d for d in DIRECTIONS if (screen, d) not in self.tried]
        if untried:
            direction = self.rng.choice(untried)
        else:
            direction = self.rng.choices(DIRECTIONS, weights=[
                1 / self.visits.get(self.edges[screen, d], 1) if (screen, d) in self.edges else 0.3
                for d in DIRECTIONS])[0]
        self.walk = (screen, here, direction, 1)
        return extra + [(direction | R1, STEP)]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--seed', type=int, required=True)
    p.add_argument('--vblanks', type=int, required=True)
    p.add_argument('--prefix', type=Path)
    p.add_argument('--build', type=Path, default=ROOT / 'build/port/native-headless/dw1')
    p.add_argument('--pack', type=Path, default=ROOT / 'build/port/native-headless/us.pack')
    p.add_argument('--output', type=Path, required=True)
    a = p.parse_args()
    if a.vblanks <= 0:
        p.error('--vblanks must be positive')
    prefix, end = resolve_prefix(a.prefix, a.build.resolve(), a.pack.resolve(), a.output.parent / 'prefix') if a.prefix else ([], 0)
    write_inputs(a.output, generate(a.seed, a.vblanks, prefix, end))


if __name__ == '__main__':
    main()
