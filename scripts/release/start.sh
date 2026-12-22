#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 1 || ( $1 != --uitbrengen && $1 != --droog && $1 != --vrijgeven ) ]]; then
  echo 'Gebruik --uitbrengen, --droog of --vrijgeven' >&2
  exit 1
fi
args=()
if [[ $1 != --uitbrengen ]]; then args+=("$1"); fi
REPO=$(git rev-parse --show-toplevel)
S="$REPO/.claude/worktrees/release-script"
STATE="$HOME/.local/state/ops-release"
mkdir -p "$STATE"
exec 9>"$STATE/start.lock"
if ! flock -n 9; then
  echo 'RELEASE-STOP al-actief: er loopt al een start'
  echo 'EXIT:2'
  exit 2
fi
[[ $1 == --vrijgeven ]] || git -C "$REPO" fetch --quiet origin main
if [[ $1 == --vrijgeven ]]; then
  S=$(mktemp -d "$STATE/herstel-XXXXXX")
  trap 'rm -rf -- "$S"' EXIT
  git -C "$REPO" archive origin/main scripts/release scripts/bump-version.js package.json | tar -x -C "$S"
elif [[ ! -d "$S" ]]; then
  git -C "$REPO" worktree add --detach "$S" origin/main
else
  common=$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)
  if [[ $(git -C "$S" rev-parse --show-toplevel) != "$S" ||
        $(git -C "$S" rev-parse --path-format=absolute --git-common-dir) != "$common" ]]; then
    echo "Onbekende werkplek: $S" >&2
    exit 1
  fi
  changes=$(git -C "$S" status --porcelain)
  [[ -z $changes ]] || { echo "Werkplek niet schoon: $S" >&2; exit 1; }
  git -C "$S" switch --quiet --detach origin/main
fi
[[ -f "$S/scripts/release/mergepauze.mjs" ]] || { echo "Onverwachte versie van het releasescript" >&2; exit 1; }
LOG=$(mktemp "$STATE/run-$(date +%F-%H%M)-XXXXXX.log")
echo "$LOG"
status=0
node "$S/scripts/release/run.mjs" "${args[@]}" > "$LOG" 2>&1 || status=$?
echo "EXIT:$status" >> "$LOG"
grep '^RELEASE-MELDING ' "$LOG" || true
tail -n 2 "$LOG"
exit "$status"
