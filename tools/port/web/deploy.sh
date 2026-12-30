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
healthy() {
    for ((i = 0; i < 60; i++)); do
        [[ $(d inspect --format '{{.State.Health.Status}}' dw1-web) != healthy ]] || return 0
        sleep 1
    done
    return 1
}
back() { # the previous container, stopped, waits as dw1-web-previous
    exists dw1-web-previous || { echo 'no previous image: the current one stays' >&2; return 1; }
    ! exists dw1-web || d rm -f dw1-web >/dev/null
    d rename dw1-web-previous dw1-web && d start dw1-web >/dev/null && echo 'previous image restored'
}
if [[ ${1:-} == --rollback ]]; then back; exit; fi
"$root/tools/port/web/image.sh" "$work/context" "${1:-$root/build/port/web-release}"
# On the files of the image; without the disc it answers 77, which also stops here.
"$root/tools/port/ci/data_leak_check" "${1:-$root/build/port/web-release}" "$root" "$work/context/html" >&2
image=$CI_REGISTRY_IMAGE/dw1-web
d build --quiet --tag "$image:$CI_COMMIT_SHA" "$work/context" >/dev/null
d login -u "$CI_REGISTRY_USER" --password-stdin "$CI_REGISTRY" <<< "$CI_REGISTRY_PASSWORD" >/dev/null
d push --quiet "$image:$CI_COMMIT_SHA" >/dev/null
digest=$(d image inspect --format '{{index .RepoDigests 0}}' "$image:$CI_COMMIT_SHA")
[[ $digest == "$image@sha256:"* ]]
echo "image: $digest"
echo "DW1_WEB_DIGEST=${digest#*@}" > "${DW1_WEB_ENV:-/dev/null}" # for the public job
if exists dw1-web; then
    if exists dw1-web-previous && [[ $(d inspect --format '{{.State.Health.Status}}' dw1-web) != healthy ]]; then
        d rm -f dw1-web >/dev/null # broken: the previous one is still the good one
    else
        ! exists dw1-web-previous || d rm -f dw1-web-previous >/dev/null
        d stop dw1-web >/dev/null; d rename dw1-web dw1-web-previous
    fi
fi
if ! d run -d --name dw1-web --restart unless-stopped --read-only --tmpfs /var/cache/nginx --tmpfs /run -p "$port:80" "$digest" >/dev/null || ! healthy; then
    back || true; exit 1
fi
echo "private deploy healthy: $CI_COMMIT_SHA"
