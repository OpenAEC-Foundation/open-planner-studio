# #1326 T5 — gedeelde checkKit voor planning-checks + mcp/run.sh-fix

Batch T5 van de doorlopende architectuur-entropy-reductie (issue #1326). Twee delen:
(1) de assert/exit-boilerplate in `tests/planning/check-*.ts` gededupliceerd via één gedeelde
module `tests/planning/checkKit.ts`; (2) `tests/mcp/run.sh:36` volgde het K9b-patroon toe.

## Deel 1 — checkKit

### Het gedeelde blok

Van de 626 `check-*.ts`-bestanden delen er 26 exact hetzelfde blok:

- header: `const diffs: string[] = [];` + `let checks = 0;` + een `eq(label, got, want)` die
  `checks++` doet en bij `JSON.stringify(got) !== JSON.stringify(want)` pusht:
  `` `${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}` ``
  (whitespace-/declaratievorm mag variëren: arrow of `function …(): void`, braced of unbraced
  `if`, parameters `got/want` of `label/got/want` — semantiek en uitvoer identiek);
- footer ( exact, met de eigen checknaam):
  `if (diffs.length === 0) { console.log(`OK  <naam>: alle checks groen (${checks})`); process.exit(0); } else { console.log(`XX  <naam>: ${diffs.length} afwijking(en) van ${checks}`); for (const d of diffs) console.log(`   - ${d}`); process.exit(1); }`

### checkKit.ts

`tests/planning/checkKit.ts` exporteert `createCheckKit()` die exact die semantiek levert:
`diffs`, `eq`, `addCheck()` (voor inline `checks++`), `checkCount()` (voor losse lees-acties) en
`finish(name)` met byte-identieke OK/XX-regels en exitcodes 0/1. CI-teller (elke check precies
één keer) en de EINDOORDEEL-regel zijn onaangeroerd: check-namen veranderen niet, dus
`expected-checks.txt` blijft geldig (`--list-checks` diff leeg, 633 checks; `checkKit.ts` matcht
de `check-*.ts`-glob niet en verschijnt dus niet als check).

### Migratie

Via een script (tokenizer die strings/comments/template-`${}` correct scheidt, dus prose als
"de checks hierboven" in commentaar wordt nooit aangeraakt). Alleen bestanden met exact bovenstaand
patroon zijn gemigreerd; de header is vervangen door
`import { createCheckKit } from './checkKit'; const { … } = createCheckKit();` (alleen de namen
die het bestand echt gebruikt, ivm `noUnusedLocals`), inline `checks++` → `addCheck()`, en de
footer door `finish('<naam>');`.

Gemigreerd (26, 111 insertions / 450 deletions in de checks):
check-active-during-filter, check-alap-chain, check-alap-maatplaatsing, check-app-quit,
check-apply-leveling-scope, check-commands, check-dag-uur-lag, check-extension-lifecycle,
check-focus-task, check-gantt-progress-line, check-gantt-render-options, check-ifc-schema-question,
check-import-namen-werkweek, check-lange-keten, check-local-time-parsing, check-mpp-walk-units,
check-paste-references, check-project-start-anchor, check-recovery-web-hold, check-scratch-document,
check-site-storage, check-structural-transition, check-task-tree, check-undo-coalesce-grid,
check-view-index, check-zoom-steps.

### Afwijkende bestanden (ongemoeid gelaten, 600)

- 430 zonder `if (diffs.length === 0)`-footer: eigen harness-patroon (`fails`/`failures`/`assert`,
  gedeelde harness, proces-gebaseerde checks) — o.a. check-adapters-hours, check-app-quit-lifecycle,
  check-band-collapse, check-bar-colors.
- 122 met een afwijkende footer (andere OK/XX-tekst, `diffs.slice(0, N)`, geen `else`, …) —
  o.a. check-actual-autosave, check-advanced-cpm, check-axis-consolidation, check-calendar-arith,
  check-count-labels-i18n.
- 33 met een afwijkende `eq` (andere berichtvolgorde `kreeg … verwacht …`, `!==`/`Object.is`/
  `isDeepStrictEqual` ipv `JSON.stringify`, `J(...)`-helper, `ok(...)`-wrapper) — o.a.
  check-calendar-mirror, check-ifc-empty-date-slots, check-leveler-*, check-recorded-dates,
  check-split-smoke, check-user-file-write.
- 15 met footer maar zonder top-level `eq`-definitie op regelniveau — o.a. check-arrow-routing,
  check-i18n-plurals, check-mpp-calendars, check-relation-rules, check-undo-memory-cap.

Deze kunnen in een volgende batch mee als de checkKit-variant per bestand geaccepteerd wordt
(bv. berichtvolgorde als parameter), maar bewust niet in deze batch: exact-gedeelde-patroon-eerst.

### Bewijs: identieke output

`check-alap-chain` gebundeld vanaf `a9dfd8adf` (vóór) en vanaf deze branch (ná): stdout
byte-identiek (`OK  alap-chain: alle checks groen (24)`), exitcode 0 beide. De XX-tak is
string-identiek in `finish()`.

## Deel 2 — tests/mcp/run.sh:36 (K9b-fix)

Oud: `--outfile="$out" >/dev/null 2>&1` — stderr ging mee naar /dev/null, dus een
esbuild-compilefout was onzichtbaar (alleen `BUILD-FAIL` bleef over).

Nieuw (zelfde patroon als `tests/planning/run.sh:185` en `tests/library/run.sh` `bundle_check`):
`--log-level=error` toegevoegd en de redirect teruggebracht naar `>/dev/null` (alleen stdout;
esbuild schrijft zijn groottemelding én fouten naar stderr). Verder geen gedrag gewijzigd:
`if !`-vorm, `BUILD-FAIL`-regel, FAIL/STATUS-telling en `continue` zijn identiek.

Bewijs: kapot bestand (`const x = ;`) via de oude redirect → exit 1, nul regels output; via de
nieuwe → exit 1 én `✘ [ERROR] Unexpected ";"` zichtbaar op stderr.

## Verificatie (lokaal, deze worktree op a9dfd8adf + deze diff)

- `tsc --noEmit -p tests/planning/tsconfig.check.json` (cold, geen incremental): exit 0.
- `tsc --noEmit -p tsconfig.tests.json` (cold): exit 0. (Een incrementele run rapporteerde
  één error in het onaangeroerde `check-ifc-foreign-klok.ts` — artefact van de gedeelde
  `node_modules/.cache/ops-tsc`-tsbuildinfo over werktrees heen; cold run is schoon.)
- `npm run lint:fast`: exit 0 (lint dekt `src/`; tests vallen onder tsc).
- `node scripts/verify-comments.mjs`: OK — geen nieuwe commentaarregels in 27 gewijzigde bestanden.
- `bash tests/planning/run.sh --list-checks | diff - tests/planning/expected-checks.txt`: leeg.
- 5 gemigreerde checks via `bash tests/planning/run.sh check-<naam>.ts`, alle exit 0 met
  `EINDOORDEEL planningssuite: GROEN (exit 0)`: check-alap-chain (24 checks), check-zoom-steps,
  check-task-tree (48), check-site-storage (253), check-commands (98).
- 2 mcp-cases via `bash tests/mcp/run.sh cases-activity.ts cases-backup.ts`: `TOTAAL: 2 groen, 0 rood`, exit 0.

<!-- CI-trigger: real commit -->
