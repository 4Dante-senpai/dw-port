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
    "image inspect") echo "$CI_REGISTRY_IMAGE/dw1-web@sha256:$NEW";;
    "rm -f") rm "$3";;
    "rename "*) mv "$2" "$3";;
    "inspect --format") if grep -q bad "$4"; then echo unhealthy; else echo healthy; fi;;
    "run -d") for last; do :; done; echo "$last" > "$4"; echo id;;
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

        def run(*args, new='', leak='0'):
            env = dict(os.environ, PATH=f"{tmp / 'bin'}:{os.environ['PATH']}", FAKE_STATE=str(state), NEW=new, LEAK=leak, HUB_DOCKER_HOST='tcp://host:1',
                       CI_REGISTRY='r', CI_REGISTRY_IMAGE='r/p', CI_REGISTRY_USER='u', CI_REGISTRY_PASSWORD='p', CI_COMMIT_SHA='c')
            code = subprocess.run(['bash', str(script), *args], env=env, capture_output=True).returncode
            return code, {p.name: p.read_text().strip()[-4:] for p in state.iterdir()}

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
    print('web deploy: ok')


if __name__ == '__main__':
    main()
