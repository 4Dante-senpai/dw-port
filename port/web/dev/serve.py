#!/usr/bin/env python3
"""Local development server; /isolated-off/ intentionally omits COOP/COEP for L3a."""
import argparse
import functools
import http.server
import os
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        # Deterministic install faults for offline tests; disabled for normal dev hosts.
        if os.environ.get('DW1_OFFLINE_TEST_SERVER') == '1':
            directory = Path(self.directory)
            failure = directory / 'fail'
            if failure.exists() and self.path == failure.read_text():
                (directory / 'fail-hit').touch()
                self.send_error(503)
                return
            gate = 'metadata-gate' if self.path == '/version.txt' else 'gate' if self.path == '/dw1.wasm' else None
            while gate and (directory / gate).exists():
                time.sleep(0.02)
        super().do_GET()

    # Same names and 16 MiB cap as the testing nginx (port/web/testing/nginx.conf); without
    # DW1_SESSION_DIR the server stays read-only.
    SESSION_PATH = re.compile(r'^/sessions/([0-9A-Za-z-]{1,64})/(meta\.json|inputs\.txt|log\.txt|card[01]\.mcd)$')

    def do_PUT(self):
        match = self.SESSION_PATH.match(urlsplit(self.path).path)
        directory = os.environ.get('DW1_SESSION_DIR')
        size = int(self.headers.get('Content-Length') or 0)
        if not directory or not match:
            self.send_error(405 if not directory else 403)
        elif size > 16 << 20:
            self.send_error(413)
        else:
            target = Path(directory) / match[1] / match[2]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(self.rfile.read(size))
            self.send_response(201)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        self.close_connection = True

    def end_headers(self):
        if not self.path.startswith('/isolated-off/'):
            self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
            self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def translate_path(self, path):
        requested = urlsplit(path).path
        if requested == '/sessions/' and os.environ.get('DW1_SESSION_DIR'):
            return os.environ['DW1_SESSION_DIR']
        if requested.startswith('/__fixture/'):
            name = requested.removeprefix('/__fixture/')
            if name in ('card_newgame.mcd', 'card_continue.mcd', 'card_newgame.replay.txt',
                        'card_continue.replay.txt', 'cards-fixture.json'):
                return str(Path(os.environ.get('DW1_CARD_DIR_WEB', '/tmp/dw1-web-cards')) /
                           ('fixture.json' if name == 'cards-fixture.json' else name))
            if name in ('playtest.replay.txt', 'playtest_battle.replay.txt'):
                return str(Path(self.directory) / name)
            if name.startswith('playtest_start_') and '/' not in name:
                return str(Path(self.directory) / 'starts' / name)
            if name in ('replay.txt', 'fixture.json'):
                return str(Path(os.environ.get('DW1_PCM_DIR', '/tmp/dw1-web-title-audio')) / name)
            if name in ('synthetic.pack', 'corrupt.pack', 'bad-index.pack', 'us.pack', 'us.pack.sha256'):
                if name == 'us.pack.sha256' and os.environ.get('DW1_HIDE_PACK') == '1':
                    name = 'hidden'  # as on a host without the Pack (run.py)
                return str(Path(self.directory) / name)
        if urlsplit(path).path in ('/', '/index.html', '/isolated-off/'):
            return str(Path(self.directory) / 'dw1.html')
        return super().translate_path(path)

    def log_message(self, *args):
        pass

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--build', required=True)
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    # addAll fetches the program in parallel; avoid TCP retries at the default backlog of five.
    http.server.ThreadingHTTPServer.request_queue_size = 64
    server = http.server.ThreadingHTTPServer(('127.0.0.1', args.port),
        functools.partial(Handler, directory=args.build))
    server.serve_forever()
