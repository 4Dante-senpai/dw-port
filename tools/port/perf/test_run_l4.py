import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from run_l4 import ORIGINAL, measure, report

performance = {'paced': 36100, 'written': 26000000, 'shown': 17990, 'presented': 18000, 'frames': 18000, 'late': 180, 'underruns': 0, 'resynchronizations': 0, 'video': ORIGINAL}
def meta(**changes):
    return {'id': '20261229T120000Z-abcdef', 'commit': 'f' * 40, 'userAgent': 'Mozilla/5.0 Gecko/20100101 Firefox/150.0',
            'performance': {**performance, **changes}}

row = measure(meta())
assert row['ok'] and row['browser'] == 'Firefox' and row['version'] == '150.0' and abs(row['on_time'] - 99) < 1e-9, row
assert not measure(meta(late=181))['ok'] and not measure(meta(underruns=1))['ok']
assert not measure(meta(resynchronizations=1))['ok'] and not measure(meta(shown=17000))['ok']
assert measure(meta(written=0)) is None, 'no audio'
assert measure(meta(paced=35000)) is None, 'under ten minutes'
assert measure(meta(video={**ORIGINAL, 'resolution': 2})) is None
assert measure({'id': 'x', 'userAgent': '', 'commit': ''}) is None, 'sessions from before the counters'
assert '| Firefox 150.0 |' in report([row], 'test')
print('run_l4: ok')
