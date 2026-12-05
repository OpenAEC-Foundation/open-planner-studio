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
  )
}

ops_esbuild_defines () {
  local instance="$1"
  local ifc_save_oracle="${2:-false}"
  ESBUILD_ARGS+=(
    --define:import.meta.env.DEV=false
    --define:import.meta.env.PROD=true
    --define:import.meta.env.MODE='"production"'
    "--define:globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__=$ifc_save_oracle"
    "--define:__OPS_DEV_INSTANCE__=\"$instance\""
  )
}
