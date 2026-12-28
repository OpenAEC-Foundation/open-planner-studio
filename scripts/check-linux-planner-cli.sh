#!/usr/bin/env bash
set -euo pipefail
BUNDLE_DIR="${1:?usage: scripts/check-linux-planner-cli.sh <bundle-dir>}"
CHECK="$(dirname "$0")/check-planner-cli.mjs"
APPIMAGE="$(find "$BUNDLE_DIR/appimage" -name '*.AppImage' -print -quit)"
DEB="$(find "$BUNDLE_DIR/deb" -name '*.deb' -print -quit)"
test -n "$APPIMAGE" || { echo "::error::no AppImage in $BUNDLE_DIR" >&2; exit 1; }
test -n "$DEB" || { echo "::error::no deb in $BUNDLE_DIR" >&2; exit 1; }

echo "AppImage: $APPIMAGE --cli"
APPIMAGE_EXTRACT_AND_RUN=1 node "$CHECK" "$APPIMAGE" --cli

DEB_ROOT="$(mktemp -d)"
dpkg-deb -x "$DEB" "$DEB_ROOT"
echo "deb: $DEB, /usr/bin/planner-cli"
node "$CHECK" "$DEB_ROOT/usr/bin/planner-cli"
