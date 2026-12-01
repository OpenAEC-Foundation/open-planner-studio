if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  echo "XX  scripts/lib/esbuild-args.sh is een bibliotheek — source hem, voer hem niet uit" >&2
  exit 1
fi

ops_esbuild_base_args () {
  local root="$1"
  local -n __ops_esargs_out="$2"
  __ops_esargs_out+=(
    --log-level=error
    --bundle --platform=node --format=esm
    "--alias:@=$root/src"
  )
}

ops_esbuild_defines () {
  local instance="$1"
  local -n __ops_esargs_out="$2"
  __ops_esargs_out+=(
    --define:import.meta.env.DEV=false
    --define:import.meta.env.PROD=true
    --define:import.meta.env.MODE='"production"'
    "--define:__OPS_DEV_INSTANCE__=\"$instance\""
  )
}
