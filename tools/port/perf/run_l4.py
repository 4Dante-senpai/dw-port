#!/usr/bin/env python3
"""L4 performance report (story 5.6, NFR-2): 10 minutes of real play per browser, from the testing sessions.

  run_l4.py <testing url> --machine "i5-8250U, 8 GB" [--out docs/port/perf]

Play 10 minutes or more on the reference machine in Chrome and in Firefox, with the video options in their
default ("original"); the Shell uploads the counters with the session. Exit 1 if a browser misses the target
or has no session long enough."""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'tools/port/playtest'))
import session

RATE = 60.0087172527
ORIGINAL = {'resolution': 1, 'smooth': False, 'wide': False}


def browser(agent):
    for name in ('Firefox', 'Chrome'):  # Edge and Opera also say Chrome, and share its engine
        if found := re.search(name + r'/([\d.]+)', agent):
            return name, found[1]
    return 'other', ''


def measure(meta):
    """Row of the report, or None if the session does not count: too short, other options, no audio."""
    p = meta.get('performance') or {}
    if p.get('video') != ORIGINAL or 'underruns' not in p or not p.get('written') or p.get('paced', 0) < 600 * RATE:
        return None
    name, version = browser(meta['userAgent'])
    on_time = 100 * max(0, 1 - p['late'] / p['frames'])
    painted = 100 * p['shown'] / p['presented']
    return {'browser': name, 'version': version, 'session': meta['id'], 'commit': meta['commit'][:12], 'minutes': p['paced'] / RATE / 60,
            'on_time': on_time, 'painted': painted, 'underruns': p['underruns'], 'resynchronizations': p['resynchronizations'],
            'ok': on_time >= 99 and painted >= 99 and p['underruns'] == 0 and p['resynchronizations'] == 0}


def report(rows, machine):
    lines = ['# L4: rendimiento en el hardware de referencia', '', f'Equipo: {machine}. Renderer software a 1×.', '',
             '| Navegador | Commit | Sesión | Minutos | Frames a tiempo | Pintados | Underruns | Resincronizaciones | Cumple |', '|---|---|---|---|---|---|---|---|---|']
    for r in rows:
        lines.append(f"| {r['browser']} {r['version']} | {r['commit']} | {r['session']} | {r['minutes']:.1f} | {r['on_time']:.2f} % | {r['painted']:.2f} % | "
                     f"{r['underruns']} | {r['resynchronizations']} | {'sí' if r['ok'] else 'no'} |")
    return '\n'.join(lines) + '\n'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('url'); parser.add_argument('--machine', required=True)
    parser.add_argument('--out', type=Path, default=ROOT / 'docs/port/perf')
    args = parser.parse_args()
    url, latest = args.url.rstrip('/'), {}
    for entry in sorted(session.listing(url + '/sessions/'), key=lambda e: e['name']):
        if entry['type'] != 'directory' or not re.fullmatch(r'\d{8}T\d{6}Z-[0-9a-f]{6}', entry['name']):
            continue
        try:
            row = measure(json.loads(session.http('GET', f"{url}/sessions/{entry['name']}/meta.json")[1]))
        except (OSError, ValueError, KeyError) as error:
            print('skipped', entry['name'], error); continue
        if row:
            latest[row['browser']] = row
    missing = {'Chrome', 'Firefox'} - set(latest)
    for name in sorted(missing):
        print(f'{name}: no session of 10 minutes with the original video options')
    if latest:
        args.out.mkdir(parents=True, exist_ok=True)
        rows = [latest[name] for name in sorted(latest)]
        path = args.out / f"l4-{max(r['session'] for r in rows)[:8]}.md"
        path.write_text(report(rows, args.machine))
        print(path); print(report(rows, args.machine))
    return 1 if missing or not all(r['ok'] for r in latest.values()) else 0


if __name__ == '__main__':
    sys.exit(main())
