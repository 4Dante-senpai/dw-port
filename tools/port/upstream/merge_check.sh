#!/bin/sh
# Trial merge of upstream/main (story 8.3), in memory: no branch and no change in the working tree.
# Lists the files in conflict and fails if one of them is not in docs/port/src-changes.md.
# Usage: git fetch upstream; merge_check.sh [UPSTREAM] [OURS]
set -eu
cd "$(dirname "$0")/../../.."
theirs=${1:-upstream/main}; ours=${2:-HEAD}
echo "merge_check: $(git rev-list --count "$ours..$theirs") new upstream commits"
status=0
out=$(git merge-tree --write-tree --name-only --no-messages "$ours" "$theirs") || status=$?
[ "$status" -le 1 ] || exit "$status"
files=$(printf '%s\n' "$out" | tail -n +2)
[ -n "$files" ] || { echo 'merge_check: no conflicts'; exit 0; }
bad=0
for f in $files; do
	if grep -qF "\`$f\`" docs/port/src-changes.md; then echo "conflict, documented: $f"
	else echo "conflict, NOT in docs/port/src-changes.md: $f"; bad=1; fi
done
exit $bad
