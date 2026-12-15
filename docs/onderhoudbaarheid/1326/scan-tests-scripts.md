# Scan tests/ en scripts/ — duplicatie, overlap en dode checks (issue 1326)

Scope: read-only scan van `tests/planning/`, `tests/library/`, `tests/mcp/` en `scripts/`.
Elke bevinding is geverifieerd door de code te lezen; citaten zijn `pad:regel`.
Labels: [BEVESTIGD] = code is gelezen en het duplicaat is hard aanwezig; [VERMOED] = sterke
aanwijzing, bv. geen enkele importerende file gevonden.

## (a) Duplicaat test-helpers in tests/planning, tests/library, tests/mcp

### 1. Assertion-rapportblok (`eq` + `diffs.push` + exit-patroon) in honderden checks — [BEVESTIGD]
- **Ernst:** hoog (onderhoudbaarheid; elke bugfix in het rapportformaat moet 300+ files in)
- 173 `check-*.ts`-bestanden in tests/planning hebben lokaal `const eq = (label...`;
  in totaal 290 bestanden in de drie mappen hebben de identieke body
  `if (JSON.stringify(got) !== JSON.stringify(want))` (bv. `tests/planning/check-active-during-filter.ts:9-14`,
  `tests/planning/check-auto-calc-cpm.ts:9-12`). 361 bestanden gebruiken `diffs.push(...)` en
  479 `process.exit(1)` als afsluitpatroon (bv. `tests/planning/check-auto-calc-cpm.ts:89-93`,
  `tests/planning/check-active-during-filter.ts:92-95`).
- **Refactorvoorstel:** één gedeelde module `tests/fixtures/checkKit.ts` met
  `export function makeReporter(name)` die `eq/ok/same/diffs/checks` en het
  `OK/XX + process.exit`-afsluitblok levert; per check alleen `const { eq, finish } = makeReporter('naam')`.

### 2. Store-accessor `const S = () => …getState()` in 243 bestanden — [BEVESTIGD]
- **Ernst:** hoog
- `const S = () =>` komt voor in 243 bestanden; 177 planning-checks gebruiken
  `useAppStore.getState()` (bv. `tests/planning/check-active-during-filter.ts:6`), mcp gebruikt
  zowel `useAppStore.getState()` (`tests/mcp/cases-sync2-integration.ts:16`) als
  `store.getState()` (`tests/mcp/cases-baselines.ts:13`, `cases-contour-eenheidswissel.ts:10`);
  35 mcp-cases definiëren lokaal `const S = `.
- **Refactorvoorstel:** in `tests/fixtures/checkKit.ts` (of `tests/mcp/harness.ts` voor mcp)
  exporteren: `export const S = () => useAppStore.getState()` en waar een eigen
  `createAppStoreContext()`-store wordt gebruikt (123 planning-bestanden, zie bevinding 6)
  een `bindS(store)`-variant.

### 3. Console-capture / log-matcher helpers in 53 bestanden, soms 3× binnen één file — [BEVESTIGD]
- **Ernst:** middel
- 53 bestanden patchen `console.warn/log/error/info` direct. Hetzelfde `withWarns`-blok staat
  3× in `tests/planning/check-adapters-hours.ts:494-498`, `:863-867` en `:913-917`;
  `quiet<T>` staat los in `tests/planning/check-mspdi-export-klok-capaciteit-drempel.ts:33-37`,
  `tests/planning/check-ifc-projectdatum-tijd.ts:87-91`, `tests/planning/check-mspdi-werktijd-minuten.ts:30-34`;
  `quietly` (console.error) in `tests/planning/check-tabblad-schijfversie.ts:71-75`;
  capture-met-logs in `tests/planning/check-csv-import.ts:38-40`; silence-all in
  `tests/planning/check-baseline-oude-dagtelling.ts:24-27`.
- **Refactorvoorstel:** `captureConsole(...methods)` en `quiet(fn)` in de gedeelde checkKit;
  binnen check-adapters-hours.ts sowieso één lokale definitie hergebruiken.

### 4. MCP: lokale `makeCtx`-wrapper in 26+ cases-bestanden — [BEVESTIGD]
- **Ernst:** middel
- `tests/mcp/harness.ts:14-29` exporteert `makeMcpContext`, maar 26 cases definiëren hun eigen
  `function makeCtx(over)` rond `makeMcpContext(appStoreContext, …)`:
  `tests/mcp/cases-read.ts:12-16`, `tests/mcp/cases-batch.ts:21-26` (met eigen `ensureBackup`-stub),
  `tests/mcp/cases-dirty.ts:10-12`.
- **Refactorvoorstel:** in `tests/mcp/harness.ts` een `export function makeCtx(over = {})` default
  (zonder backup-stub) toevoegen; alleen cases met afwijkende overrides houden een lokale wrapper.

### 5. Library: identieke `function assert(cond, msg)` in 13 check-bestanden — [BEVESTIGD]
- **Ernst:** middel
- `tests/library/check-library-slice.ts:20-24`, `check-library-ops.ts:18`, `check-pool-ifc.ts:7`,
  `check-i18n-plurals.ts:7`, `check-library-calendar-fields.ts:12`, `check-occupancy.ts:24`,
  `check-ifc-hostile.ts:18`, `check-distribution-loss-notice.ts:8`, `check-apply-distribution.ts:11`,
  `check-distribute.ts:21` — allemaal dezelfde `checks++ / fails++ / console.log XX`-body.
- **Refactorvoorstel:** `tests/library/checkKit.ts` (analoog aan planning) met `assert` + teller +
  afsluitblok; of overstappen op de gedeelde `tests/fixtures/checkKit.ts`.

### 6. Store-setup + tmpdir-fixture patronen — [BEVESTIGD]
- **Ernst:** middel
- `createAppStoreContext()` in 123 planning-, 2 library-, 16 mcp-bestanden; `newProject()` in 175
  planning-bestanden; `mkdtempSync(join(tmpdir(), …))` in 46 bestanden
  (bv. `tests/planning/check-conventions-boundary.ts:26-34` met eigen `fixture(files)` die een
  boom van files wegschrijft).
- **Refactorvoorstel:** `freshStore()` (createAppStoreContext + newProject + default startDate) en
  `writeFixtureTree(files)` in de gedeelde kit.

## (b) Overlap tussen scripts/*.mjs

### 7. `sourceFiles()` drie keer geïmplementeerd — [BEVESTIGD]
- **Ernst:** middel (drift-risico)
- `scripts/lib/ts-imports.mjs:19-32`, `scripts/verify-conventions.mjs:49-61` en
  `scripts/verify-i18n-keys.mjs:17-29` zijn identieke recursieve directory-walks — maar de
  i18n-kopie heeft extra `&& !entry.name.endsWith('.d.ts')`, de andere twee niet. Slechts
  `verify-store-boundaries.mjs:6-7` en `verify-gantt-boundaries.mjs:6-7` importeren uit lib.
- **Refactorvoorstel:** alle drie over op `import { sourceFiles } from './lib/ts-imports.mjs'`;
  de `.d.ts`-filter als parameter `sourceFiles(dir, { skipDts: true })` in de lib.

### 8. `--root`-argumentenparser drie keer — [BEVESTIGD]
- **Ernst:** middel
- `scripts/lib/ts-imports.mjs:7-14` (`repositoryRoot`), `scripts/verify-conventions.mjs:16-21`,
  `scripts/verify-i18n-keys.mjs:8-13` — identieke `indexOf('--root')` + usage-error logica.
- **Refactorvoorstel:** verify-conventions en verify-i18n-keys op `repositoryRoot()` uit lib
  aansluiten (zoals verify-store-boundaries/verify-gantt-boundaries al doen).

### 9. esbuild-`define`-blok (import.meta.env.* + __OPS_DEV_INSTANCE__) in 4 mjs + 3 run.sh — [BEVESTIGD]
- **Ernst:** middel (cross-language drift)
- `scripts/run-ts.mjs:28-33`, `scripts/build-core.mjs:35-41`, `scripts/build-mcp-server.mjs:61-68`,
  `scripts/verify-cycles.mjs:35-41`; in bash: `tests/planning/run.sh:62-71` (`ESBUILD_ARGS`),
  `tests/library/run.sh:32-38`, `tests/mcp/run.sh:30-36`. Waarden verschillen per doel
  (`__OPS_DEV_INSTANCE__` = test/gen/core/mcp-server), maar het stramien is gelijk.
- **Refactorvoorstel:** in `scripts/lib/` een `esbuildNodeDefines(instance)`-helper (mjs) en een
  gedeelde `scripts/lib/esbuild-args.sh` die de run.sh's sourcen; instance-naam als enige variabele.

### 10. `--out`-flag parsing in de drie build-scripts — [BEVESTIGD]
- **Ernst:** laag
- `scripts/build-core.mjs:11`, `scripts/build-mcpb.mjs:10`, `scripts/build-mcp-server.mjs:10`:
  alle drie `process.argv.indexOf('--out')` met eigen fallback/usage.
- **Refactorvoorstel:** `parseOutFlag(argv, defaultOut)` in `scripts/lib/`.

### 11. Repo-root-berekening in ~15 scripts — [BEVESTIGD]
- **Ernst:** laag
- `resolve(dirname(fileURLToPath(import.meta.url)), '..')` o.a. in `scripts/run-ts.mjs:10`,
  `scripts/build-core.mjs:10`, `scripts/build-mcpb.mjs:9`, `scripts/build-mcp-server.mjs:9`,
  `scripts/verify-cycles.mjs:7`, `scripts/verify-release.mjs:11`, `scripts/verify-comments.mjs:8`,
  `scripts/verify-core-package.mjs:8`, `scripts/measure-large-plans.mjs:39`, `scripts/publish-wiki.mjs:9`,
  `scripts/release-notes.mjs:7` (en `../..` in de7 scripts/proef/*.mjs).
- **Refactorvoorstel:** `export const ROOT = repoRoot(import.meta.url)`-one-liner in `scripts/lib/`.

### 12. package.json-versie uitlezen in 6+ scripts — [BEVESTIGD]
- **Ernst:** laag
- `JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))` in `scripts/build-core.mjs:14`,
  `build-mcpb.mjs:21`, `build-mcp-server.mjs:13`, `dev-bootstrap.mjs:8`, `verify-core-package.mjs:36`,
  `measure-large-plans.mjs:96`, `verify-parts.mjs:107`.
- **Refactorvoorstel:** `readAppPkg(root)` in `scripts/lib/`.

## (c) Dode checks

### 13. Twee check-bestanden niet in expected-checks.txt — bewust, maar header misleidt — [VERMOED]
- **Ernst:** observatie (geen bug)
- `tests/planning/check-xer-metadata-catalog-types.ts` en `check-xer-resource-catalog-types.ts`
  (626 check-bestanden vs 624 expected-regels) staan bewust op `CHECK_SCRIPT_ALLOWLIST` in
  `tests/planning/run.sh:268-277`: puur compile-time (`@ts-expect-error`), afgedwongen via tsc.
  De header van `tests/planning/expected-checks.txt:1-3` zegt "staat er een te veel, dan is de run
  rood", wat hier niet opgaat. `cases-*.json` vs `EXPECTED_BATTERIES` (`run.sh:209-213`) is
  consistent; `cases-p6-verified.json` is bewust aux via `is_auxiliary_case_data` (`run.sh:218-220`).
  Omgekeerd: geen expected-regel zonder bestand.
- **Refactorvoorstel:** header van expected-checks.txt nuanceren ("te veel = rood, behalve de
  gedocumenteerde allowlist in run.sh"), of de allowlist-entries ook in expected-checks.txt
  aufnehmen met een `compile-only`-kolom.

### 14. `tests/planning/caldict.mjs` — geen enkele code-import — [VERMOED]
- **Ernst:** laag (mogelijk dood bestand)
- 43 regels, geen `export` (functies `workdayTable`/`isWorkSet` blijven intern), en de enige
  references zijn docs: `tests/planning/README.md:122` en
  `docs/onderhoudbaarheid/README.md:490`. Geen enkel .ts/.mjs importeert het.
- **Refactorvoorstel:** óf importeren vanuit de kalender-checks (onafhankelijke narekening, zoals
  README bedoelt), óf als het vervangen is door `CalendarEngine`-gebaseerde checks: bestand
  verwijderen en README's bijwerken.

## (d) Dubbele bash-run-helpers (run.sh)

### 15. Drie run.sh's met identieke esbuild-bundle-logica; mcp/run.sh mist de K9b-fix — [BEVESTIGD]
- **Ernst:** middel
- Dezelfde esbuild-argumenten in `tests/planning/run.sh:62-71` (`ESBUILD_ARGS`, gebruikt in
  `bundle_check` op `:185`), `tests/library/run.sh:32-38` (`bundle_check` op `:30-44`) en
  `tests/mcp/run.sh:30-36`. Afwijking: `tests/mcp/run.sh:36` eindigt op `>/dev/null 2>&1` —
  esbuild-compilefouten verdwijnen daarmee uit beeld — terwijl `tests/library/run.sh:38` en
  `tests/planning/run.sh:185` alleen stdout onderdrukken (`>/dev/null`), precies de K9b-fix die
  het commentaar in `tests/library/run.sh:24-29` beschrijft. planning/run.sh is 2256 regels,
  merendeels één `if bundle_check …; then node …`-regel per check (by design, zie
  `run.sh:250-256`); `tests/mcp/realApp/run.sh` (83 regels) is een apart CI-only script en
  deelt geen code met de andere drie.
- **Refactorvoorstel:** een gedeelde `tests/lib/run-checks.sh` met `bundle_check` + `ESBUILD_ARGS`
  (incl. `#binary-trie`-alias en `--external:react-dom/server` als opt-in), gesourced door alle
  drie run.sh's; mcp/run.sh corrigeert `2>&1` → `>/dev/null` zodat build-fouten zichtbaar blijven.

## Samenvatting

- tests/planning kopieert per check een eigen assert/store/report-blok: `eq`+JSON.stringify in
  290 files, `S = () => getState()` in 243, `diffs.push`+exit in 361/479 — de grootste
  onderhoudslast; één `tests/fixtures/checkKit.ts` dekt dit af.
- Console-capture (`quiet`/`withWarns`) zit in 53 bestanden, soms 3× in één file
  (check-adapters-hours.ts) — zelfde kit.
- mcp: 26 lokale `makeCtx`-wrappers rond de gedeelde `makeMcpContext` in harness.ts; library:
  13 identieke `assert`-definities.
- scripts/: `sourceFiles()` en `--root`-parsing bestaan 3× (lib/ts-imports.mjs + verify-conventions
  + verify-i18n-keys, met drift in de .d.ts-filter); esbuild-define-blok 4× in mjs + 3× in run.sh;
  `--out` 3× in de build-scripts; root-berekening ~15×; package.json-read 6×.
- run.sh: library/mcp/planning delen identieke esbuild-args; mcp/run.sh:36 onderdrukt met `2>&1`
  esbuild-fouten (K9b-fix ontbreekt daar).
- Dode checks: geen echte doden — de 2 missende expected-checks staan bewust op de allowlist
  (run.sh:268-277); cases-p6-verified.json is bewust aux. caldict.mjs heeft geen importerende
  code [VERMOED dood].
- Aanbevolen eerste stap: gedeelde checkKit (tests/fixtures) + tests/lib/run-checks.sh +
  scripts/lib-uitbreiding (sourceFiles/--root/defines); daarna per map stapsgewijs migreren.
