#!/usr/bin/env python3
"""Start an ephemeral dev server and run the pinned browser suite inside dw-port."""
import socket
import json
import hashlib
import struct
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import functools
import importlib.util

root = Path(__file__).resolve().parents[3]
# Accept both the established <build> <suite> form and the documented suite shortcut.
if len(sys.argv) == 2 and sys.argv[1] == 'playtest':
    sys.argv[1:] = [str(root / 'build/port/web'), 'playtest']
build = Path(sys.argv[1]).resolve()
suite = sys.argv[2] if len(sys.argv) > 2 else 'boot'
if suite in ('title', 'title_audio', 'disc_real', 'cards_real', 'cards_redux', 'offline_real', 'long', 'playtest', 'battle', 'starts', 'state', 'partner', 'video', 'speed', 'session') and not (os.environ.get('DW1_DISC_DIR') or (suite == 'title' and os.environ.get('DW1_WEB_URL'))):
    print(f'web_{"scene_title" if suite == "title" else suite}: DW1_DISC_DIR not set; skipped')
    sys.exit(77)
if suite in ('io', 'launcher', 'shell', 'cards'):
    # Same sector/byte formula as pack/tests/test_pack.c; no disc bytes.
    data = bytes(((22 + i // 2048) * 31 + (24 + i % 2048) * 7) & 255 for i in range(5000))
    header = struct.pack('<8sII32sII8x', b'DW1PACK\0', 1, 1, bytes(32), 64, 2048)
    entry = struct.pack('<64sIIIII32s12x', b'\\SLUS_010.32;1', 22, 3, 1, len(data), 2048,
                        hashlib.sha256(data).digest())
    pack = header + entry + bytes(2048 - len(header) - len(entry)) + data
    (build / 'synthetic.pack').write_bytes(pack)
    (build / 'corrupt.pack').write_bytes(bytes(len(pack)))
    # Correct Manifest, damaged canonical entry => exercises the shared C index validator.
    corrupt = bytearray(pack)
    corrupt[16:48] = hashlib.sha256((root / 'tools/port/manifest/us.tsv').read_bytes()).digest()
    corrupt[64 + 80] ^= 1
    (build / 'bad-index.pack').write_bytes(corrupt)

def native_build():
    """Preset of the native build that gives the reference; it reads the Pack next to it, which a CI job only has here."""
    for name in ('native-headless-release', 'native-headless'):
        directory = root / 'build/port' / name
        if (directory / 'dw1').is_file():
            if not (directory / 'us.pack').exists():
                (directory / 'us.pack').symlink_to(build / 'us.pack')
            return name
    sys.exit(f'web_{suite}: build native-headless-release or native-headless first')

if suite == 'playtest':
    # Same seed and frame0 prefix as native smoke; no external card fixture.
    comparison = ['--build', 'native-headless']
    for name in ('native-headless-release', 'native-asan'):
        if (root / 'build/port' / name / 'dw1').is_file():
            comparison += ['--build', name]
    result = subprocess.run([sys.executable, '-I', '-B', str(root / 'tools/port/playtest/run.py'),
        '--smoke', *comparison, '--pack', str(build / 'us.pack'),
        '--output', str(build / 'playtest-native')])
    if result.returncode: sys.exit(result.returncode)
    trial = build / 'playtest-native/trial-0000'
    (build / 'playtest.replay.txt').write_bytes((trial / 'generated.txt').read_bytes())
    report = json.loads((build / 'playtest-native/report.json').read_text())
    os.environ['DW1_PLAYTEST_VBLANKS'] = str(report['trials'][0]['runs'][0]['vblanks'])
    os.environ['DW1_PLAYTEST_DIGEST'] = report['trials'][0]['runs'][0]['digest']

if suite == 'battle':
    # Story 6.10 combat Scene: the class B regression playtest_battle_first_1004, replayed in the browser.
    regress = root / 'tools/port/playtest/regress/battle_first_1004'
    (build / 'playtest_battle.replay.txt').write_bytes(regress.with_suffix('.inputs.txt').read_bytes())
    # Final native digest of the regression (VBlank 119000), same in every build since triage rows 17 and 18.
    os.environ['DW1_PLAYTEST_VBLANKS'] = '119000'
    os.environ['DW1_PLAYTEST_DIGEST'] = regress.with_suffix('.digest').read_text().strip()

if suite in ('starts', 'state', 'partner', 'video'):
    # Cards from a native new game; DW1_STARTS names the starts (default: all).
    native = native_build()
    result = subprocess.run([sys.executable, '-I', '-B', str(root / 'tools/port/scenes/starts.py'), str(root / 'build/port' / native / 'dw1'),
        str(build / 'starts'), '--web', *(('trn', 'vs', 'eab_endi') if suite == 'partner' else ('trn', 'std', 'kar_short') if suite == 'state' else ('trn', 'std') if suite == 'video' else os.environ.get('DW1_STARTS', '').split())])
    if result.returncode: sys.exit(result.returncode)

if suite == 'speed':
    # Story 9.2: a native reference digest of the first minute of a new game.
    spec = importlib.util.spec_from_file_location('starts', root / 'tools/port/scenes/starts.py')
    starts = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(starts)
    native = native_build()
    work = build / 'speed-native'; work.mkdir(exist_ok=True)
    inputs = starts.NEWGAME.replace(',', '\n') + '\n'
    (build / 'starts').mkdir(exist_ok=True)
    for path in (work / 'inputs.txt', build / 'starts/playtest_start_speed.replay.txt'): path.write_text(inputs)
    os.environ['DW1_SPEED_VBLANKS'] = '3600'
    subprocess.run([str(root / 'build/port' / native / 'dw1'), '--headless', '--pack', str(root / 'build/port' / native / 'us.pack'),
        '--inputs', 'inputs.txt', '--inputs-from', 'frame0', '--vblanks', '3600', '--digest', 'digest.txt', '--digest-sparse'],
        cwd=work, check=True, stdout=subprocess.DEVNULL)
    os.environ['DW1_SPEED_DIGEST'] = (work / 'digest.txt').read_text().split()[-1]

if suite == 'cards_redux':
    prepared = subprocess.run([sys.executable, '-I', '-B', str(root / 'tools/port/scenes/cards_redux.py'), 'prepare'])
    if prepared.returncode: sys.exit(prepared.returncode)
if suite == 'session':
    os.environ['DW1_SESSION_DIR'] = tempfile.mkdtemp(prefix='dw1-sessions-', dir=build)  # read by serve.py in this process
if suite not in ('title', 'offline_real'):
    # Suites share the build directory: a Pack another one left there must not load by itself in this one.
    os.environ['DW1_HIDE_PACK'] = '1'  # read by serve.py in this process
env = dict(os.environ, DW1_WEB_SUITE=suite, DW1_WEB_BUILD=str(build))
server = None
if suite == 'long' and not (build / 'us.pack').is_file():
    print('web_long: us.pack missing; skipped')
    sys.exit(77)
if suite in ('title', 'title_audio', 'disc_real', 'cards_real', 'cards_redux', 'offline_real', 'long', 'playtest', 'battle', 'starts', 'state', 'partner', 'video', 'speed', 'session') and not env.get('DW1_WEB_URL'):
    with (build / 'us.pack').open('rb') as pack_file:
        (build / 'us.pack.sha256').write_text(hashlib.file_digest(pack_file, 'sha256').hexdigest() + '\n')
if suite.startswith('offline'):
    with socket.socket() as available:
        available.bind(('127.0.0.1', 0))
        env['DW1_WEB_URL'] = f'http://127.0.0.1:{available.getsockname()[1]}'
if not env.get('DW1_WEB_URL'):
    spec = importlib.util.spec_from_file_location('serve', root / 'port/web/dev/serve.py')
    serve = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(serve)
    server = serve.http.server.ThreadingHTTPServer(('127.0.0.1', 0),
        functools.partial(serve.Handler, directory=str(build)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env['DW1_WEB_URL'] = f'http://127.0.0.1:{server.server_port}'
if suite == 'title':
    native = root / 'build/port/native-headless/scenes/title/run-1.ppm'
    env['DW1_NATIVE_TITLE_SHA'] = hashlib.sha256(native.read_bytes()).hexdigest()
cli = Path('/opt/node_modules/@playwright/test/cli.js')
version = json.loads(cli.with_name('package.json').read_text())['version']
if version != '1.64.0':
    sys.exit(f'Playwright 1.64.0 required, found {version}')
# pulseaudio --kill does not wait, so its socket can still be there at cleanup.
pulse = tempfile.TemporaryDirectory(prefix='dw1-pulse-', ignore_cleanup_errors=True)
env['XDG_RUNTIME_DIR'] = pulse.name
try:
    # Firefox keeps every AudioContext suspended without an audio server.
    subprocess.run(['pulseaudio', '-n', '--daemonize=yes', '--exit-idle-time=-1',
        '--load=module-null-sink sink_name=dw1', '--load=module-native-protocol-unix'], env=env, check=True)
    result = subprocess.run(['xvfb-run', '-a', 'node', str(cli), 'test', '--config',
        str(Path(__file__).with_name('playwright.config.cjs')), *sys.argv[3:]], env=env, cwd=build)
    if result.returncode == 0 and suite == 'boot':
        timings = {browser: {kind: json.loads((build / f'timing-{browser}-{kind}.json').read_text())
                   for kind in ('game', 'pattern')} for browser in ('chromium', 'firefox')}
        (build / 'present-timing.json').write_text(json.dumps(timings, indent=2) + '\n')
    sys.exit(result.returncode)
finally:
    subprocess.run(['pulseaudio', '--kill'], env=env)
    pulse.cleanup()
    if server:
        server.shutdown()
        server.server_close()
