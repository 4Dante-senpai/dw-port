#!/usr/bin/env bash
# Keep daemon addresses and Pack contents out of command output and error logs.
set +x
set -euo pipefail
shopt -s extglob
root=$(cd "$(dirname "$0")/../../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unset DOCKER_CONTEXT
export DOCKER_HOST=${HUB_DOCKER_HOST:?HUB_DOCKER_HOST is required}
port=${DW1_TESTING_PORT:-8090}
[[ $port =~ ^[0-9]+$ ]] && ((port > 0 && port < 65536)) || { echo 'invalid testing port' >&2; exit 1; }
# Docker errors may embed the daemon URL. Report the operation only.
d() {
    if ! docker "$@" 2>"$work/docker.err"; then
        echo "Docker operation failed: $1" >&2
        # Show the cause with the daemon address redacted.
        local host=${DOCKER_HOST#*://}; host=${host%%[:/]*}
        sed -e "s#$DOCKER_HOST#<docker-host>#g" -e "s#$host#<deploy-host>#g" "$work/docker.err" >&2
        return 1
    fi
}
image_exists() { d image inspect "$1" >/dev/null 2>&1; }
wait_healthy() { # name
    local state
    for ((i=0; i<60; i++)); do
        state=$(d inspect --format '{{.State.Health.Status}}' "$1") || return 1
        [[ $state != healthy ]] || return 0
        [[ $state != unhealthy ]] || return 1
        sleep 1
    done
    echo 'testing healthcheck timed out' >&2
    return 1
}
start() {
    if d container inspect dw1-testing >/dev/null 2>&1; then d rm -f dw1-testing >/dev/null || return 1; fi
    d network inspect dw1-testing-net >/dev/null 2>&1 || d network create dw1-testing-net >/dev/null || return 1
    d run -d --name dw1-testing --restart unless-stopped -p "$port:80" --network dw1-testing-net \
        -v dw1-testing-pack:/pack:ro -v dw1-testing-sessions:/data "$1" >/dev/null || return 1
    wait_healthy dw1-testing
}
# The address players of testing open, which the service must know; without HTTPS there is no Google, so a simulated provider.
host=${DOCKER_HOST#*://}; host=${host##*@}; host=${host%%/*}; host=${host%:+([0-9])} # the port of the daemon
origin=${DW1_TESTING_ORIGIN:-http://${host:-localhost}:$port} # a unix:// daemon has no host
start_api() { # the accounts service; its volumes outlive the deploys
    if d container inspect dw1-testing-api >/dev/null 2>&1; then
        d stop dw1-testing-api >/dev/null || return 1
        d rm -f dw1-testing-api >/dev/null || return 1
    fi
    d run -d --name dw1-testing-api --restart unless-stopped --read-only --tmpfs /tmp --cap-drop ALL \
        --security-opt no-new-privileges --network dw1-testing-net --network-alias dw1-api \
        -v dw1-testing-api-data:/data -v dw1-testing-api-backup:/backup -v dw1-testing-api-secrets:/secrets:ro \
        -e "DW1_ORIGIN=$origin" -e DW1_PROVIDER=fake "$1" >/dev/null || return 1
    wait_healthy dw1-testing-api
}
rollback_api() {
    image_exists dw1-testing-api:previous || return 0 # first deploy of the service
    start_api dw1-testing-api:previous || return 1
    d tag dw1-testing-api:previous dw1-testing-api:current
}
keep_previous() { # repository, new image: current becomes previous when it is another one
    image_exists "$1:current" || return 0
    local current_id new_id
    current_id=$(d image inspect --format '{{.Id}}' "$1:current")
    new_id=$(d image inspect --format '{{.Id}}' "$2")
    [[ $current_id == "$new_id" ]] || d tag "$1:current" "$1:previous"
}
rollback() {
    image_exists dw1-testing:previous || { echo 'no previous testing image' >&2; return 1; }
    start dw1-testing:previous || return 1
    d tag dw1-testing:previous dw1-testing:current || return 1
    echo 'previous testing image restored'
}
if [[ ${1:-} == --rollback ]]; then
    code=0
    rollback || code=1
    rollback_api || code=1
    exit "$code"
fi
build=${1:-$root/build/port/web-release}
sha=${CI_COMMIT_SHA:-$(git -C "$root" rev-parse HEAD)}
[[ $sha =~ ^[a-f0-9]{40}$ ]] || { echo 'invalid commit SHA' >&2; exit 1; }
mkdir "$work/context"
for file in dw1.html dw1.js dw1.wasm io_worker.js audio_worklet.js sw.js dw1_pack.js dw1_pack.wasm us.tsv manifest.webmanifest icon-192.png icon-512.png seed.html seed_worker.js; do
    cp "$build/$file" "$work/context/$file"
done
printf '%s\n' "$sha" > "$work/context/version.txt"
python3 "$root/tools/port/web/stamp_sw.py" "$work/context"
cp "$root/port/web/testing/"{Dockerfile,nginx.conf} "$work/context/"
python3 "$root/tools/port/testing/check_context.py" "$work/context" "$root/tools/port/manifest/us.tsv"
d build --quiet --tag "dw1-testing:$sha" "$work/context" >/dev/null
# The label makes each commit its own image, so that previous is always the deploy before, as for the page.
d build --quiet --label "dw1.commit=$sha" --tag "dw1-testing-api:$sha" "$root/port/server" >/dev/null
# The Pack never enters the image context. Copy it through the Docker API into a volume.
pack_sha=$(sha256sum < "$build/us.pack"); pack_sha=${pack_sha%% *}
printf '%s\n' "$pack_sha" > "$build/us.pack.sha256"
d volume create dw1-testing-pack >/dev/null
d volume create dw1-testing-sessions >/dev/null
d pull --quiet alpine:3.21.3 >/dev/null
helper=$(d create -v dw1-testing-pack:/pack alpine:3.21.3 sh -c \
    'mv /pack/us.pack.tmp /pack/us.pack && mv /pack/us.pack.sha256.tmp /pack/us.pack.sha256')
trap 'd rm -f "$helper" >/dev/null || true; rm -rf "$work"' EXIT
stored=$(d run --rm -v dw1-testing-pack:/pack:ro alpine:3.21.3 \
    sh -c 'test -s /pack/us.pack && cat /pack/us.pack.sha256' 2>/dev/null || true)
if [[ $stored == "$pack_sha" ]]; then
    echo 'Pack unchanged; copy skipped'
else
    d cp "$build/us.pack" "$helper:/pack/us.pack.tmp" >/dev/null
    d cp "$build/us.pack.sha256" "$helper:/pack/us.pack.sha256.tmp" >/dev/null
    d start -a "$helper" >/dev/null
    [[ $(d inspect --format '{{.State.ExitCode}}' "$helper") == 0 ]]
    echo "Pack synchronized: sha256 $pack_sha"
fi
keep_previous dw1-testing "dw1-testing:$sha"
if ! start "dw1-testing:$sha"; then
    rollback || true
    exit 1
fi
d tag "dw1-testing:$sha" dw1-testing:current
# The page first: a service that does not start never takes it down.
keep_previous dw1-testing-api "dw1-testing-api:$sha"
if ! start_api "dw1-testing-api:$sha"; then
    if image_exists dw1-testing-api:previous; then
        rollback_api || true
    elif d container inspect dw1-testing-api >/dev/null 2>&1; then
        d rm -f dw1-testing-api >/dev/null || true # a first service that does not start is not left restarting
    fi
    echo 'the page is deployed, but the accounts service did not start' >&2
    exit 1
fi
d tag "dw1-testing-api:$sha" dw1-testing-api:current
# current/previous keep their images; drop the per-commit tags so the host does not fill up.
for repo in dw1-testing dw1-testing-api; do
    for tag in $(d images --format '{{.Tag}}' "$repo"); do
        [[ $tag =~ ^[a-f0-9]{40}$ && $tag != "$sha" ]] && d rmi "$repo:$tag" >/dev/null || true
    done
done
echo "testing image healthy: $sha"
