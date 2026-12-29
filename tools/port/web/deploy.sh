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
d() { docker "$@" 2>"$work/err" || { echo "docker $1 failed" >&2; sed "s#${DOCKER_HOST#*://}#<docker-host>#g; s#$(cut -d: -f1 <<< "${DOCKER_HOST#*://}")#<docker-host>#g" "$work/err" >&2; return 1; }; }
healthy() {
    for ((i = 0; i < 60; i++)); do
        [[ $(d inspect --format '{{.State.Health.Status}}' dw1-web) != healthy ]] || return 0
        sleep 1
    done
    return 1
}
back() { # the previous container, stopped, waits as dw1-web-previous
    d rm -f dw1-web >/dev/null || true
    d rename dw1-web-previous dw1-web && d start dw1-web >/dev/null && echo 'previous image restored'
}
if [[ ${1:-} == --rollback ]]; then back; exit; fi
"$root/tools/port/web/image.sh" "$work/context" "${1:-$root/build/port/web-release}"
image=$CI_REGISTRY_IMAGE/dw1-web
d build --quiet --tag "$image:$CI_COMMIT_SHA" "$work/context" >/dev/null
d login -u "$CI_REGISTRY_USER" --password-stdin "$CI_REGISTRY" <<< "$CI_REGISTRY_PASSWORD" >/dev/null
d push --quiet "$image:$CI_COMMIT_SHA" >/dev/null
digest=$(d image inspect --format '{{index .RepoDigests 0}}' "$image:$CI_COMMIT_SHA")
[[ $digest == "$image@sha256:"* ]]
echo "image: $digest"
if d container inspect dw1-web >/dev/null 2>&1; then
    ! d container inspect dw1-web-previous >/dev/null 2>&1 || d rm -f dw1-web-previous >/dev/null
    d stop dw1-web >/dev/null; d rename dw1-web dw1-web-previous
fi
if ! d run -d --name dw1-web --restart unless-stopped --read-only --tmpfs /var/cache/nginx --tmpfs /run -p "$port:80" "$digest" >/dev/null || ! healthy; then
    back || true; exit 1
fi
echo "private deploy healthy: $CI_COMMIT_SHA"
