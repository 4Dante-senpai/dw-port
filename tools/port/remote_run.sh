#!/bin/sh
# Like docker_run.sh, but on a remote Docker daemon ($DW_REMOTE context, default "docker-server":
# the homelab dev host, 24 CPUs and 24 GB).
# The remote daemon cannot see this filesystem, so the repo is rsynced into the volume
# dw_remote_src before the run and changed files are rsynced back afterwards.
set -e
cd "$(git rev-parse --show-toplevel)"
# Runs share the dw_remote_src volume (rsync --delete), so one at a time from this host.
exec 9>"${TMPDIR:-/tmp}/dw_remote_run.lock"
flock -n 9 || { echo "remote_run: waiting for another remote run" >&2; flock 9; }
d="docker --context ${DW_REMOTE:-docker-server}"
# Another clone gets its own volume and sync container, so its builds survive; the lock stays common to all.
clone=$(basename "$PWD"); src=dw_remote_src sync_name=dw_sync
[ "$clone" = dw-port ] || { src=dw_remote_$clone sync_name=dw_sync_$clone; }
if ! timeout 10 $d info >/dev/null 2>&1; then
    echo "remote_run: ${DW_REMOTE:-docker-server} unreachable, running locally" >&2
    DOCKER_CONTEXT=default exec tools/port/docker_run.sh "$@"
fi
image="${DW_IMAGE:-dw-port:latest}"
$d image inspect "$image" >/dev/null 2>&1 || docker --context default save "$image" | $d load
if [ "$($d container inspect -f '{{.State.Running}}' "$sync_name" 2>/dev/null)" != true ]; then
    $d rm -f "$sync_name" >/dev/null 2>&1 || true
    $d run -d --name "$sync_name" -v "$src":/dw alpine:3.20 \
        sh -c 'apk add -q rsync && touch /ready && sleep infinity' >/dev/null
    until $d exec "$sync_name" test -e /ready; do sleep 1; done
fi
sync="rsync -a --blocking-io --exclude=/.venv --exclude=/.git/credentials"
$sync --delete -e "$d exec -i" ./ "$sync_name":/dw/
if [ -t 0 ]; then TTY=-it; else TTY=; fi
status=0
$d run $TTY --rm --cpus "${DW_CPUS:-22}" --memory "${DW_MEMORY:-20g}" --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "$src":/dw -v dw_venv:/dw/.venv "$image" "$@" || status=$?
# ponytail: -u keeps local files edited during the run; a file changed on both sides keeps the local copy.
$sync -u -e "$d exec -i" "$sync_name":/dw/ ./
exit $status
