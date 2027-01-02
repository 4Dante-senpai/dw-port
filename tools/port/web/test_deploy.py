#!/usr/bin/env python3
"""deploy.sh with a stand-in for docker: a failed deploy or rollback never leaves the host without its last good image."""
import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
# Containers are files whose content is their image.
FAKE = r'''#!/bin/bash
cd "$FAKE_STATE"
case "$1 $2" in
    "container inspect") [ -f "$3" ];;
    "image inspect") for last; do :; done; name=${last%:*}; case $name in */dw1-api) echo "$name@sha256:${API:-api1}";; *) echo "$name@sha256:$NEW";; esac;;
    "network inspect") [ -n "$NETWORK" ];;
    "rm -f") rm "$3";;
    "stop "*) [ "$2" != "$FAIL_STOP" ];;
    "rename "*) mv "$2" "$3";;
    "inspect --format") if grep -q bad "$4"; then echo unhealthy; else echo healthy; fi;;
    "run -d") for last; do :; done; echo "$last" > "$4"; echo "$*" >> ../runs; echo id;;
    "login "*) cat > /dev/null;;
esac
'''


def main():
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp); state = tmp / 'state'; repo = tmp / 'repo'
        for path in (state, tmp / 'bin', repo / 'tools/port/web', repo / 'tools/port/ci'):
            path.mkdir(parents=True)
        script = repo / 'tools/port/web/deploy.sh'
        script.write_text((ROOT / 'tools/port/web/deploy.sh').read_text())
        for path, text in ((tmp / 'bin/docker', FAKE), (tmp / 'bin/sleep', '#!/bin/sh\n'), (repo / 'tools/port/web/image.sh', '#!/bin/sh\nmkdir "$1"\n'),
                           (repo / 'tools/port/ci/data_leak_check', '#!/bin/sh\nexit ${LEAK:-0}\n')):
            path.write_text(text); path.chmod(0o755)

        def run(*args, new='', leak='0', api='api1', both=False, fail_stop=''):
            env = dict(os.environ, PATH=f"{tmp / 'bin'}:{os.environ['PATH']}", FAKE_STATE=str(state), NEW=new, API=api, FAIL_STOP=fail_stop, LEAK=leak, HUB_DOCKER_HOST='tcp://host:1',
                       CI_REGISTRY='r', CI_REGISTRY_IMAGE='r/p', CI_REGISTRY_USER='u', CI_REGISTRY_PASSWORD='p', CI_COMMIT_SHA='c', DW1_WEB_ORIGIN='https://dw1.test')
            code = subprocess.run(['bash', str(script), *args], env=env, capture_output=True).returncode
            return code, {p.name: p.read_text().strip()[-4:] for p in state.iterdir() if both or '-api' not in p.name}

        assert run(new='bad0') == (1, {'dw1-web': 'bad0'}), 'first deploy, nothing to go back to'
        assert run(new='img1')[1]['dw1-web'] == 'img1'
        assert run('--rollback')[0] == 0
        for path in state.iterdir():
            path.unlink()
        assert run(new='img1') == (0, {'dw1-web': 'img1'})
        assert run('--rollback') == (1, {'dw1-web': 'img1'}), 'rollback without a previous image'
        assert run(new='img2') == (0, {'dw1-web': 'img2', 'dw1-web-previous': 'img1'})
        assert run(new='bad3') == (1, {'dw1-web': 'img2'}), 'back to the previous image'
        assert run(new='img4', leak='77') == (77, {'dw1-web': 'img2'}), 'unchecked image'
        (state / 'dw1-web-previous').write_text('img1'); (state / 'dw1-web').write_text('bad5')
        assert run(new='img6') == (0, {'dw1-web': 'img6', 'dw1-web-previous': 'img1'}), 'a broken image does not replace the good one'
        for path in state.iterdir():
            path.unlink()
        pair = lambda web, api, old_web, old_api: {'dw1-web': web, 'dw1-web-api': api, 'dw1-web-previous': old_web, 'dw1-web-api-previous': old_api}
        assert run(new='img1', api='api1', both=True) == (0, {'dw1-web': 'img1', 'dw1-web-api': 'api1'})
        assert run(new='img2', api='api2', both=True) == (0, pair('img2', 'api2', 'img1', 'api1'))
        assert run(new='img3', api='bad3', both=True) == (3, {'dw1-web': 'img3', 'dw1-web-previous': 'img2', 'dw1-web-api': 'api2'}), \
            'the page stays; the previous service is back'
        assert run(new='img4', api='api4', both=True)[0] == 0
        assert run('--rollback', both=True) == (0, {'dw1-web': 'img3', 'dw1-web-api': 'api2'})
        runs = (tmp / 'runs').read_text()
        assert '--network dw1-web-net --network-alias dw1-api' in runs and 'dw1-web-api-data:/data' in runs and 'dw1-web-api-secrets:/secrets:ro' in runs
        assert '-e DW1_ORIGIN=https://dw1.test r/p/dw1-api@' in runs
        for path in state.iterdir():
            path.unlink()
        assert run(new='img1', api='bad1', both=True) == (3, {'dw1-web': 'img1'}), 'a first service that fails is removed, the page stays'
        assert run(new='img2', api='api2', both=True)[0] == 0
        before = run(new='img3', api='api3', both=True)[1]
        code, after = run(new='img4', api='api4', both=True, fail_stop='dw1-web')
        assert code == 1 and (after['dw1-web'], after['dw1-web-api']) == (before['dw1-web'], before['dw1-web-api']), 'a failed stop is noticed'
        code, after = run(new='img5', api='api5', both=True, fail_stop='dw1-web-api')
        assert code == 3 and (after['dw1-web'], after['dw1-web-api']) == ('img5', 'api3'), 'the old service stays'
    print('web deploy: ok')


if __name__ == '__main__':
    main()
