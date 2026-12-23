#!/usr/bin/env bash
# MCP-bridge-tests — draait elk cases-*.ts-bestand headless tegen de ECHTE Zustand-store, via een
# esbuild-bundel (geen testrunner-dependency; dezelfde esbuild die met Vite meekomt).
#
#   bash tests/mcp/run.sh                 # alle cases-*.ts
#   bash tests/mcp/run.sh cases-smoke.ts  # één specifiek case-bestand
#
# Nieuwe tests = een nieuw cases-*.ts-bestand ernaast leggen. Aan dit script hoeft niets te
# veranderen — het globt ze, bundelt ze in één esbuild-aanroep en draait ze naast elkaar.
#
# Exit 0 = elk case-bestand groen, exit 1 = minstens één gefaald.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
ESBUILD="$ROOT/node_modules/.bin/esbuild"

source "$ROOT/scripts/lib/esbuild-args.sh"
ESBUILD_ARGS=()
ops_esbuild_base_args "$ROOT"
ops_esbuild_defines test

if [ "$#" -gt 0 ]; then
  FILES=()
  for f in "$@"; do FILES+=("$DIR/$f"); done
else
  FILES=("$DIR"/cases-*.ts)
fi

NAMES=()
ENTRIES=()
for src in "${FILES[@]}"; do
  name="$(basename "$src" .ts)"
  NAMES+=("$name")
  ENTRIES+=(".$name=$src")
done

declare -A BUILD_FAILED=()
if ! "$ESBUILD" "${ENTRIES[@]}" "${ESBUILD_ARGS[@]}" --outdir="$DIR" --out-extension:.js=.mjs >/dev/null; then
  for i in "${!NAMES[@]}"; do
    if ! "$ESBUILD" "${FILES[$i]}" "${ESBUILD_ARGS[@]}" --outfile="$DIR/.${NAMES[$i]}.mjs" >/dev/null; then
      BUILD_FAILED[${NAMES[$i]}]=1
    fi
  done
fi

LOGS="$(mktemp -d)"
trap 'rm -rf "$LOGS"' EXIT
export DIR LOGS
RUNNABLE=()
for name in "${NAMES[@]}"; do
  if [ -z "${BUILD_FAILED[$name]:-}" ]; then RUNNABLE+=("$name"); fi
done
if [ "${#RUNNABLE[@]}" -gt 0 ]; then
  for name in "${RUNNABLE[@]}"; do printf '%s %s\n' "$(wc -c <"$DIR/$name.ts")" "$name"; done | sort -rn | cut -d' ' -f2 \
    | xargs -P "$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN)" -I{} bash -c \
    'code=0; node "$DIR/.{}.mjs" >"$LOGS/{}.log" 2>&1 || code=$?; echo "$code" >"$LOGS/{}.code"'
fi

STATUS=0
PASS=0
FAIL=0
for name in "${NAMES[@]}"; do
  if [ -n "${BUILD_FAILED[$name]:-}" ]; then
    echo "  BUILD-FAIL  $name.ts"
    FAIL=$((FAIL + 1)); STATUS=1
    continue
  fi
  cat "$LOGS/$name.log"
  if [ "$(cat "$LOGS/$name.code")" = "0" ]; then
    echo "$name.ts  PASS"
    PASS=$((PASS + 1))
  else
    echo "$name.ts  FAIL"
    FAIL=$((FAIL + 1)); STATUS=1
  fi
done

echo "TOTAAL: $PASS groen, $FAIL rood"
exit "$STATUS"
