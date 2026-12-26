#!/usr/bin/env bash
exec node "$(dirname "$0")/../../scripts/run-tests.mjs" planning "$@"
