# #1326 item 9 — gedeelde esbuild-defines: `esbuildNodeDefines()` (mjs) + `esbuild-args.sh` (bash)

Scan: `docs/onderhoudbaarheid/1326/scan-tests-scripts.md` item 9 — het identieke esbuild-`define`-blok
(`import.meta.env.*` + `__OPS_DEV_INSTANCE__`) stond in 4 mjs-scripts en de bijbehorende
`ESBUILD_ARGS` in 3 run.sh's. Waarden verschillen per doel; de instance-naam is de enige variabele.

## Wat er is gemaakt

- `scripts/lib/esbuild-node-defines.mjs` — exporteert `esbuildNodeDefines(instance, extra = {})`.
  Levert `{ 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true',
  'import.meta.env.MODE': '"production"', ...extra, '__OPS_DEV_INSTANCE__': JSON.stringify(instance) }`.
- `scripts/lib/esbuild-args.sh` — bash-bibliotheek (te sourcen, niet uit te voeren) met twee functies
  die een array aanvullen via nameref:
  - `ops_esbuild_base_args <root> <array>` — `--log-level=error --bundle --platform=node
    --format=esm --alias:@=<root>/src`
  - `ops_esbuild_defines <instance> <array>` — de vier `--define:`-argumenten
    (`--define:import.meta.env.DEV=false`, `…PROD=true`, `…MODE='"production"'`,
    `--define:__OPS_DEV_INSTANCE__="<instance>"`)

## Gemigreerde plekken (7)

mjs (importeren `./lib/esbuild-node-defines.mjs`):

| bestand | aanroep |
|---|---|
| `scripts/run-ts.mjs` | `esbuildNodeDefines('gen')` |
| `scripts/build-core.mjs` | `esbuildNodeDefines('core', { '__OPS_CORE_VERSION__': JSON.stringify(appPkg.version) })` |
| `scripts/build-mcp-server.mjs` | `esbuildNodeDefines('mcp-server', { 'import.meta.env.BASE_URL': '"/"', '__APP_VERSION__': JSON.stringify(appPkg.version) })` |
| `scripts/verify-cycles.mjs` | `esbuildNodeDefines('', { '__APP_VERSION__': '"0.0.0"' })` |

run.sh's (sourcen `$ROOT/scripts/lib/esbuild-args.sh`, instance `test`):

| bestand | aanpak |
|---|---|
| `tests/planning/run.sh` | `ESBUILD_ARGS` start met `--alias:#binary-trie=…`, daarna `ops_esbuild_base_args`, `--external:react-dom/server`, `ops_esbuild_defines test`, `--inject:…/checkKit.ts` — zo blijft de argimentsvolgorde exact gelijk |
| `tests/library/run.sh` | `ESBUILD_ARGS=()` + base + defines; `bundle_check` gebruikt `"${ESBUILD_ARGS[@]}"` |
| `tests/mcp/run.sh` | idem in de cases-lus |

## Bewijs dat de run.sh's exact dezelfde esbuild-args produceren

Voor en na de migratie is elke run.sh met `bash -x` gedraaid; de esbuild-aanroep uit de xtrace
is geëxtraheerd en met `diff` vergeleken:

- `tests/planning/run.sh --list-checks` — de `printf 'esbuild\t…'`-regel van het plan (bevat de
  complete `ESBUILD_ARGS`): `diff` leeg → **identiek**;
- `tests/library/run.sh check-occupancy.ts` — de volledige esbuild-commandregel: `diff` leeg →
  **identiek**;
- `tests/mcp/run.sh cases-smoke.ts` — idem: `diff` leeg → **identiek**.

Voorbeeld van de vergelde regel (library, voor = na):

```
+ …/node_modules/.bin/esbuild …/tests/library/check-occupancy.ts --log-level=error --bundle
  --platform=node --format=esm --alias:@=…/src --define:import.meta.env.DEV=false
  --define:import.meta.env.PROD=true '--define:import.meta.env.MODE="production"'
  '--define:__OPS_DEV_INSTANCE__="test"' --outfile=…/.check-occupancy.mjs
```

## Voor/na diff van een run.sh (tests/mcp/run.sh)

```diff
 DIR="$(cd "$(dirname "$0")" && pwd)"
 ROOT="$(cd "$DIR/../.." && pwd)"
 
+source "$ROOT/scripts/lib/esbuild-args.sh"
+ESBUILD_ARGS=()
+ops_esbuild_base_args "$ROOT" ESBUILD_ARGS
+ops_esbuild_defines test ESBUILD_ARGS
+
 if [ "$#" -gt 0 ]; then
@@
   if ! "$ROOT/node_modules/.bin/esbuild" "$src" \
-      --log-level=error \
-      --bundle --platform=node --format=esm --alias:@="$ROOT/src" \
-      --define:import.meta.env.DEV=false \
-      --define:import.meta.env.PROD=true \
-      --define:import.meta.env.MODE='"production"' \
-      --define:__OPS_DEV_INSTANCE__='"test"' \
+      "${ESBUILD_ARGS[@]}" \
       --outfile="$out" >/dev/null; then
```

 Idem voor `tests/library/run.sh` (zelfde defines in `bundle_check`) en `tests/planning/run.sh`
 (ESBUILD_ARGS-blok opengebroken rondom de gedeelde functies, volgorde ongewijzigd).

## Verificatie (lokaal, in worktree `.claude/worktrees/1326-esbuild`)

- `bash tests/planning/run.sh --list-checks` → exit 0 (628 checks gelist; lijst voor/na
  `diff` leeg → ongewijzigd);
- `bash tests/planning/run.sh check-knownbug-2.ts` → exit 0 (bundelen via de nieuwe ESBUILD_ARGS
  + pool-run groen);
- `bash tests/library/run.sh check-occupancy.ts` → exit 0 (`occupancy: 136/136 groen`);
- `bash tests/mcp/run.sh cases-smoke.ts` → exit 0 (`TOTAAL: 1 groen, 0 rood`);
- `node scripts/run-ts.mjs <probe>` → `instance=gen`, `MODE=production`, `DEV=false PROD=true`
  (define-waarden exact gelijk aan de oude inline-blokken);
- `node scripts/build-core.mjs` → exit 0 (`@openaec/open-planner-core@2026.48.0`, 463 modules);
- `node scripts/build-mcp-server.mjs` → exit 0 (`@openaec/open-planner-mcp-server@2026.48.0`);
- `node scripts/verify-cycles.mjs` → exit 0 (geen cycli in 1157 modules);
- `flock /tmp/ops-zwaar.lock npm run typecheck` → exit 0;
- `node scripts/verify-comments.mjs` → exit 0 (geen nieuw commentaar in de 5 gewijzigde
  bestanden + 2 nieuwe lib-bestanden);
- `node scripts/verify-conventions.mjs` → exit 0.

## Opmerking / follow-up

`tests/mcp/realApp/run.sh:33-36` bevat nog een los define-blok met dezelfde waarden — die file
hoort niet bij de drie run.sh's uit scan-item 9 en is bewust buiten scope gelaten.

## Packaging meegenomen (CI-feedback)

De headless-API-container kopieert `scripts/` selectief: `headless/server/Dockerfile` kopieert
nu ook `scripts/lib/esbuild-node-defines.mjs` (build-core.mjs importeert het), `.dockerignore`
heeft daarvoor een eigen `!`-regel, en de padfilters van `.github/workflows/headless-api.yml` en
`.github/workflows/mcpb.yml` kennen het nieuwe lib-bestand nu ook (anders triggeren wijzigingen
daaraan de headless/mcpb-workflows niet opnieuw).

`tests/dev-server/planning-runner.test.mjs` bouwt een skeleton-repo in een tempdir (symlinks naar
`node_modules`, `src`, …) en draait daarop `tests/planning/run.sh`; sinds de run.sh
`scripts/lib/esbuild-args.sh` source't, moet `scripts` daar ook als symlink bij — anders faalt de
run met "No such file or directory" (CI-job `verify (suites)` ving dit op).
