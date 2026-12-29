"""Replays a versioned synthetic inputs file with run.py and checks its final digest.

usage: check_replay.py BUILD INPUTS VBLANKS DIGEST OUTPUT   (exit 77 without DW1_DISC_DIR)
"""
import importlib.util, json, os, subprocess, sys, tomllib
from pathlib import Path

if not os.environ.get('DW1_DISC_DIR'):
    print('check_replay: DW1_DISC_DIR not set; skipped')
    sys.exit(77)
build, inputs, vblanks, digest, output = sys.argv[1:6]
run = Path(__file__).with_name('run.py')
rc = subprocess.call([sys.executable, '-I', '-B', str(run), '--build', build, '--inputs', inputs,
                      '--vblanks', vblanks, '--output', output])
if rc:
    sys.exit(rc)
result = json.load(open(Path(output) / 'report.json'))['trials'][0]['runs'][0]
# A regenerated digest can hide that the recording no longer reaches its overlay (story 6.1).
scenes = Path(__file__).parents[1] / 'scenes'
spec = importlib.util.spec_from_file_location('suite', scenes / 'suite.py')
suite = importlib.util.module_from_spec(spec)
spec.loader.exec_module(suite)
name = Path(inputs).name.removesuffix('.inputs.txt')
for scene in tomllib.loads((scenes / 'suite.toml').read_text())['scene']:
    if scene['entry'].get('regress') == name:
        overlay = suite.overlays(suite.ROOT).index(scene['overlay']) + 1
        if overlay not in result['overlays']:
            sys.exit(f"{name} never loads overlay {overlay} ({scene['overlay']}), Scene {scene['id']}")
got = result['digest']
if got != digest:
    sys.exit(f'digest mismatch: got {got}, expected {digest}')
