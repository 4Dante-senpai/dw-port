#!/usr/bin/env bash
# Makes the context of the deploy image (port/web/deploy/Dockerfile) from a release web build.
#   image.sh <context dir, new> [web build]
set -euo pipefail
root=$(cd "$(dirname "$0")/../../.." && pwd)
out=${1:?context directory required}; build=${2:-$root/build/port/web-release}
mkdir "$out" "$out/html"
for file in dw1.html dw1.js dw1.wasm io_worker.js audio_worklet.js sw.js dw1_pack.js dw1_pack.wasm us.tsv manifest.webmanifest icon-192.png icon-512.png; do
    cp "$build/$file" "$out/html/$file"
done
printf '%s\n' "${CI_COMMIT_SHA:-$(git -C "$root" rev-parse HEAD)}" > "$out/html/version.txt"
python3 "$root/tools/port/web/stamp_sw.py" "$out/html"
chmod -R a+rX "$out/html"
cp "$root/port/web/deploy/"{Dockerfile,nginx.conf} "$out/"
python3 "$root/tools/port/testing/check_context.py" "$out" "$root/tools/port/manifest/us.tsv"
node -e '
const fs = require("fs"), zlib = require("zlib"), dir = process.argv[1];
for (const name of fs.readdirSync(dir)) fs.writeFileSync(dir + "/" + name + ".br", zlib.brotliCompressSync(fs.readFileSync(dir + "/" + name)));
' "$out/html"
