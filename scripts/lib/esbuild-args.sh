if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  echo "XX  scripts/lib/esbuild-args.sh is een bibliotheek — source hem, voer hem niet uit" >&2
  exit 1
fi

ops_esbuild_base_args () {
  local root="$1"
  ESBUILD_ARGS+=(
    --log-level=error
    --bundle --platform=node --format=esm
    "--alias:@=$root/src"
    "--alias:#binary-trie=$root/node_modules/unicode-properties/binaryTrie.browser.js"
  )
}

ops_esbuild_defines () {
  local instance="$1"
  ESBUILD_ARGS+=(
    --define:import.meta.env.DEV=false
    --define:import.meta.env.PROD=true
    --define:import.meta.env.MODE='"production"'
    "--define:__OPS_DEV_INSTANCE__=\"$instance\""
  )
}
