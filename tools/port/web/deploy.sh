#!/usr/bin/env bash
# Publishes the deploy image in the project registry and runs it, pinned by digest, on the private host (story 7.2).
# Only program files leave this script: the Pack is made by each player's browser.
set +x
set -euo pipefail
root=$(cd "$(dirname "$0")/../../.." && pwd)
export DOCKER_HOST=${HUB_DOCKER_HOST:?HUB_DOCKER_HOST is required} DOCKER_CONFIG=$(mktemp -d)
unset DOCKER_CONTEXT
port=${DW1_WEB_PORT:-8091}; [[ $port =~ ^[0-9]+$ ]] || { echo 'invalid port' >&2; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work" "$DOCKER_CONFIG"' EXIT
# Docker errors may carry the address of the daemon.
host=${DOCKER_HOST#*://}; host=${host##*@}; host=${host%%[:/]*}
d() { local err; docker "$@" 2>"$work/err" || { err=$(<"$work/err"); echo "docker $1 failed: ${err//"$host"/<deploy-host>}" >&2; return 1; }; }
exists() { docker container inspect "$1" >/dev/null 2>&1; }
healthy() { # name
    for ((i = 0; i < 60; i++)); do
        [[ $(d inspect --format '{{.State.Health.Status}}' "$1") != healthy ]] || return 0
        sleep 1
    done
    return 1
}
back() { # name: the previous container, stopped, waits as <name>-previous
    exists "$1-previous" || { echo 'no previous image: the current one stays' >&2; return 1; }
    ! exists "$1" || d rm -f "$1" >/dev/null || return 1
    d rename "$1-previous" "$1" && d start "$1" >/dev/null && echo "previous image restored: $1"
}
# name, docker run arguments. 1: the running container was not replaced; 2: the new one did not start.
# Callers test the result, which turns set -e off here: every step is checked.
replace() {
    local name=$1 state=healthy; shift
    if exists "$name"; then
        ! exists "$name-previous" || state=$(d inspect --format '{{.State.Health.Status}}' "$name") || return 1
        if [[ $state != healthy ]]; then
            d rm -f "$name" >/dev/null || return 1 # broken: the previous one is still the good one
        else
            ! exists "$name-previous" || d rm -f "$name-previous" >/dev/null || return 1
            d stop "$name" >/dev/null || return 1
            d rename "$name" "$name-previous" || { d start "$name" >/dev/null; return 1; }
        fi
    fi
    d run -d --name "$name" --restart unless-stopped --read-only "$@" >/dev/null && healthy "$name" || return 2
}
if [[ ${1:-} == --rollback ]]; then
    code=0
    back dw1-web || code=1
    # The accounts service goes with the page; a first deploy of it has nothing to go back to.
    ! exists dw1-web-api-previous || { back dw1-web-api && healthy dw1-web-api; } || code=1
    exit "$code"
fi
"$root/tools/port/web/image.sh" "$work/context" "${1:-$root/build/port/web-release}"
# On the files of the image; without the disc it answers 77, which also stops here.
"$root/tools/port/ci/data_leak_check" "${1:-$root/build/port/web-release}" "$root" "$work/context/html" >&2
d login -u "$CI_REGISTRY_USER" --password-stdin "$CI_REGISTRY" <<< "$CI_REGISTRY_PASSWORD" >/dev/null
publish() { # image name, context: sets digest
    local image=$CI_REGISTRY_IMAGE/$1
    d build --quiet --tag "$image:$CI_COMMIT_SHA" "$2" >/dev/null
    d push --quiet "$image:$CI_COMMIT_SHA" >/dev/null
    digest=$(d image inspect --format '{{index .RepoDigests 0}}' "$image:$CI_COMMIT_SHA")
    [[ $digest == "$image@sha256:"* ]]
}
publish dw1-api "$root/port/server"; api=$digest
echo "api image: $api"
publish dw1-web "$work/context"
echo "image: $digest"
printf 'DW1_WEB_DIGEST=%s\nDW1_API_DIGEST=%s\n' "${digest#*@}" "${api#*@}" > "${DW1_WEB_ENV:-/dev/null}" # for the public job
d network inspect dw1-web-net >/dev/null 2>&1 || d network create dw1-web-net >/dev/null
if ! replace dw1-web --tmpfs /var/cache/nginx --tmpfs /run --network dw1-web-net -p "$port:80" "$digest"; then
    back dw1-web || true; exit 1
fi
# The page first: a service that does not start never takes it down. Exit 3: only the service failed.
code=0
replace dw1-web-api --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --network dw1-web-net --network-alias dw1-api \
    -v dw1-web-api-data:/data -v dw1-web-api-backup:/backup -v dw1-web-api-secrets:/secrets:ro \
    -e "DW1_ORIGIN=${DW1_WEB_ORIGIN:-}" "$api" || code=$?
if ((code)); then
    if exists dw1-web-api-previous; then
        back dw1-web-api || true
    elif ((code == 2)) && exists dw1-web-api; then
        d rm -f dw1-web-api >/dev/null || true # a first service that does not start is not left restarting
    fi
    echo 'the page is deployed, but the accounts service did not start' >&2; exit 3
fi
echo "private deploy healthy: $CI_COMMIT_SHA"
