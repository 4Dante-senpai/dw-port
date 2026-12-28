"""Class B: the explore bot leaves the first screen of the real game, and its recording replays alike.

usage: test_bot.py BUILD OUTPUT   (exit 77 without DW1_DISC_DIR)
"""
import importlib.util
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
EXTRA = 18000
SEED = 1


def main():
    if not os.environ.get('DW1_DISC_DIR'):
        print('playtest_bot: DW1_DISC_DIR not set; skipped')
        return 77
    spec = importlib.util.spec_from_file_location('runner', HERE / 'run.py')
    runner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runner)
    bot = runner.bot
    binary, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    pack = binary.parent / 'us.pack'
    events, end = bot.resolve_prefix(ROOT / 'tools/port/scenes/newgame.toml', binary, pack, out / 'prefix')
    total = end + EXTRA
    live = runner.execute(binary, pack, None, out / 'live', total, hang_seconds=300,
                          policy=bot.Policy(SEED, total, events, end, 'explore'))
    if live['status'] != 'ok':
        sys.exit(f'lockstep run failed: {live["status"]} {live["detail"]}')
    replay = runner.execute(binary, pack, out / 'live/inputs.txt', out / 'replay', total, hang_seconds=300)
    print(f'playtest_bot: screens {live["screens"]}, stuck {live["stuck_switches"]}, overlays {live["overlays"]}, '
          f'{live["vblanks_per_second"]:.0f} VBlanks/s lockstep, {replay["vblanks_per_second"]:.0f} replay')
    if replay['status'] != 'ok' or replay['digest'] != live['digest']:
        sys.exit(f'replay differs: {replay["status"]} {replay["digest"]} != {live["digest"]}')
    if len(live['screens']) < 2:
        sys.exit('the bot never left the screen where it took control')


if __name__ == '__main__':
    sys.exit(main())
