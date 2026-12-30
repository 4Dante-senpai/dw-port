#!/bin/bash
# Checks one change before its push, in minutes: refreshes the line-number inventories, builds, and runs the
# source checks, the matching and web builds and the given starts (tools/port/scenes/starts.py) in release and ASan.
# usage: tools/port/quick.sh [START...] [-- CTEST_REGEX]   (no START: none; the regex runs in release)
set -u
cd "$(dirname "$0")/../.."
starts=() regex=
while [ $# -gt 0 ]; do
	if [ "$1" = -- ]; then regex=${2:-}; break; fi
	starts+=("$1"); shift
done
export DW_IMAGE=${DW_IMAGE:-dw-port:remote}
logs=build/port/quick; mkdir -p "$logs"; rm -f "$logs"/*.log
in_port() { DW_CPUS=$1 tools/port/docker_run.sh bash -c "export DW1_DISC_DIR=/dw/game_rom/extracted DW1_JOBS=2 ASAN_OPTIONS=detect_stack_use_after_return=0; $2"; }

in_port 6 'for p in native-headless native-headless-release native-asan native; do
	cmake --preset $p >/dev/null && cmake --build --preset $p || exit 1; done
	python3 -I -B tools/port/fnptr/inventory.py build/port/native-headless --update &&
	python3 -B tools/port/metrics/ps1_literals.py && python3 -B tools/port/metrics/isr_spins.py' \
	>"$logs/build.log" 2>&1 || { tail -20 "$logs/build.log"; echo "quick: build failed"; exit 1; }

names=() pids=()
run() { local name=$1; shift; "$@" >"$logs/$name.log" 2>&1 & names+=("$name"); pids+=($!); }
run checks env -u DW1_DISC_DIR DW_CPUS=4 DW_IMAGE="$DW_IMAGE" tools/port/docker_run.sh bash -c 'ctest --preset native-headless --output-on-failure --parallel 4 -E "_compare$|^reference_(title|card|naming|map|movie|xa)|^test_preproc_check$"'
# The same C tests under ASan; the source checks above do not depend on the build.
run asan env -u DW1_DISC_DIR DW_CPUS=2 DW_IMAGE="$DW_IMAGE" tools/port/docker_run.sh bash -c 'ctest --preset native-asan --output-on-failure --parallel 2 -E "preproc_check|^(scene|reference|playtest)_|_disc$|_repo$"'
run web in_port 2 'cmake --preset web >/dev/null && cmake --build --preset web'
run matching env DW_IMAGE=dw-build:latest DW_CPUS=1 tools/port/docker_run.sh sh -c 'make && make compare'
if [ ${#starts[@]} -gt 0 ]; then
	for p in native-headless-release native-asan; do
		run "starts-$p" in_port 2 "[ -f build/port/$p/us.pack ] || ctest --preset $p -R '^pack_disc\$'; python3 -I -B tools/port/scenes/starts.py build/port/$p/dw1 build/port/$p/scenes/starts ${starts[*]}"
	done
fi
[ -z "$regex" ] || run ctest in_port 2 "ctest --preset native-headless-release --output-on-failure -j2 -R '$regex'"

failed=0
for i in "${!pids[@]}"; do
	if wait "${pids[$i]}"; then echo "ok   ${names[$i]}"
	else failed=1; echo "FAIL ${names[$i]}: $logs/${names[$i]}.log"; tail -15 "$logs/${names[$i]}.log"; fi
done
exit $failed
