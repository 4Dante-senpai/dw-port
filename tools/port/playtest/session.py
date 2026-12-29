#!/usr/bin/env python3
"""Testing sessions (story 6.19): collect the uploads, replay them natively, check the server.

  session.py collect <url> [--out build/port/sessions]
  session.py replay <session-dir>... [--build native-headless-release] [--pack us.pack]
  session.py check <url>
"""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'build/port/sessions'
ERROR_LINE = re.compile(r'abort|assert|unreachable|runtimeerror|uncaught|error', re.I)


def blank_card():
    # Same image as card_image_new() in port/psyq/card_image.c (a fresh formatted card, as the web attaches it).
    image = bytearray(131072)
    image[0:2], image[127] = b'MC', ord('M') ^ ord('C')
    for i in range(1, 36):
        sector = image[i * 128:(i + 1) * 128]
        sector[8:10] = b'\xff\xff'
        if i < 16:
            sector[0] = sector[127] = 0xa0
        else:
            sector[0:4] = b'\xff' * 4
        image[i * 128:(i + 1) * 128] = sector
    return bytes(image)


def http(method, url, body=None):
    request = urllib.request.Request(url, data=body, method=method)
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.status, response.read()


def listing(url):
    return json.loads(http('GET', url)[1])


def collect(url, out):
    url = url.rstrip('/')
    for entry in listing(url + '/sessions/'):
        # ci-* sessions are the deploy check's probes; names are validated before they become paths.
        if entry['type'] != 'directory' or entry['name'].startswith('ci-') or not re.fullmatch(r'[0-9A-Za-z-]{1,64}', entry['name']):
            continue
        directory = out / entry['name']
        directory.mkdir(parents=True, exist_ok=True)
        state_file = directory / '.collected.json'
        state = json.loads(state_file.read_text()) if state_file.exists() else {}
        for item in listing(f"{url}/sessions/{entry['name']}/"):
            stamp = [item.get('size'), item.get('mtime')]
            if item['type'] == 'file' and re.fullmatch(r'[\w.-]+', item['name']) and state.get(item['name']) != stamp:
                (directory / item['name']).write_bytes(http('GET', f"{url}/sessions/{entry['name']}/{item['name']}")[1])
                state[item['name']] = stamp
                print('collected', entry['name'], item['name'])
        state_file.write_text(json.dumps(state))
    return 0


def replay(directories, build, pack):
    status = 0
    for directory in map(Path, directories):
        meta = json.loads((directory / 'meta.json').read_text()) if (directory / 'meta.json').exists() else {}
        log = (directory / 'log.txt').read_text(errors='replace') if (directory / 'log.txt').exists() else ''
        triage = {'id': directory.name, 'web_finished': meta.get('finished'), 'web_digest': meta.get('digest'),
                  'web_vblank': meta.get('vblank'), 'web_errors': meta.get('errors', []),
                  'log_errors': [line for line in log.splitlines() if ERROR_LINE.search(line)][:20]}
        slots = meta.get('slots', [])
        inputs, vblank = directory / 'inputs.txt', meta.get('vblank')
        if not inputs.exists() or not vblank:
            triage['native'] = 'no recording'
        else:
            command = [sys.executable, '-I', '-B', str(ROOT / 'tools/port/playtest/run.py'), '--build', build,
                       '--inputs', str(inputs), '--vblanks', str(vblank), '--output', str(directory / 'native')]
            if meta.get('digest_sparse'):
                command.append('--digest-sparse')
            if pack:
                command += ['--pack', str(pack)]
            # Each writable slot gets its initial card, or a fresh one when the web attached it blank.
            for port, option in ((0, '--card'), (1, '--card2')):
                card = directory / f'card{port}.mcd'
                if len(slots) > port and slots[port].get('writable') and not card.exists():
                    card = directory / f'blank{port}.mcd'
                    card.write_bytes(blank_card())
                if card.exists():
                    command += [option, str(card)]
            result = subprocess.run(command, capture_output=True, text=True)
            report = directory / 'native/report.json'
            run = json.loads(report.read_text())['trials'][0]['runs'][0] if report.exists() else {}
            triage['native'] = run.get('status', f'run.py exit {result.returncode}')
            triage['native_digest'] = run.get('digest')
            triage['digest_match'] = run.get('digest') == meta.get('digest')
        (directory / 'triage.json').write_text(json.dumps(triage, indent=2) + '\n')
        bad = triage['native'] != 'ok' or not triage.get('digest_match')
        status |= bad
        print(f"{directory.name}: web={triage['web_finished']} errors={len(triage['web_errors']) + len(triage['log_errors'])} "
              f"native={triage['native']} digest={'n/a' if 'digest_match' not in triage else 'match' if triage['digest_match'] else 'DIVERGENT'}")
    return int(status)


def check(url):
    url = url.rstrip('/')
    session = 'ci-' + uuid.uuid4().hex[:12]
    body = json.dumps({'check': session}).encode()
    http('PUT', f'{url}/sessions/{session}/meta.json', body)
    names = [e['name'] for e in listing(url + '/sessions/')]
    assert session in names, 'session missing from listing'
    assert http('GET', f'{url}/sessions/{session}/meta.json')[1] == body, 'meta.json differs'
    try:
        http('PUT', f'{url}/sessions/{session}/evil.sh', b'x')
        raise AssertionError('PUT outside the name list was accepted')
    except urllib.error.HTTPError as error:
        assert error.code in (403, 405), f'unexpected status {error.code}'
    for path, data, codes in ((f'/sessions/{"x" * 65}/meta.json', b'x', (403, 405)),
                              (f'/sessions/{session}/card0.mcd', bytes(16 * 1024 * 1024 + 1), (413,))):
        try:
            http('PUT', url + path, data)
            raise AssertionError(f'PUT {path[:40]} was accepted')
        except urllib.error.HTTPError as error:
            assert error.code in codes, f'unexpected status {error.code}'
    print('session check ok:', session)
    return 0


def main(argv=None):
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest='command', required=True)
    c = sub.add_parser('collect'); c.add_argument('url'); c.add_argument('--out', type=Path, default=OUT)
    r = sub.add_parser('replay'); r.add_argument('dirs', nargs='+')
    r.add_argument('--build', default='native-headless-release'); r.add_argument('--pack', type=Path)
    k = sub.add_parser('check'); k.add_argument('url')
    a = p.parse_args(argv)
    try:
        if a.command == 'collect':
            return collect(a.url, a.out)
        if a.command == 'replay':
            return replay(a.dirs, a.build, a.pack)
        return check(a.url)
    except (urllib.error.URLError, AssertionError, OSError) as error:
        print(f'session {a.command}: {error}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
