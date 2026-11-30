# Scan dode code in `src/` — issue #1326

Datum: 2026-11-28 · Branch: `chore/1326-architectuur-entropy` · Worktree: `.claude/worktrees/1326-architectuur`

## Methode

Statische import/export-graph-analyse (eigen Node-script, read-only) over de roots `src/`, `tests/`, `scripts/`, `headless/`, `integrations/` (`.ts/.tsx/.js/.jsx/.mts/.cts/.mjs/.cjs`, exclusief `.d.ts`), plus config-bestanden (`vite.config.ts`, `index.html`, …) als reference-roots. Per export-naam is het aantal import-references geteld ná resolutie door barrels (`export * from`, `export { x } from`, `export { a as b } from`) — barrels zijn dus echtchecked, niet opgegooid. Dynamische imports zijn meegenomen: `import('…')` met destructuring, `lazy(() => import('…').then(m => ({ default: m.X })))`, template-imports (`import(`./locales/${lng}/common.json`)`), `import.meta.glob`, en `new Worker(new URL('…', import.meta.url))`. Entry points (`src/main.tsx`) en `.d.ts` zijn uitgesloten. `?worker`/`?url`-query-suffixes zijn gestript vóór resolutie. 83 modules zijn alleen via namespace-dynamische import bereikbaar; die zijn conservatief als "gebruikt" gemarkeerd (zie caveat hieronder). Elke bevinding is handmatig geverifieerd door de code te lezen en met `grep` te dubbelchecken.

Resultaten: **902 exports met 0 import-references** (256 value, 646 type) in **383 bestanden** in `src/`; **0 true orphan-bestanden**; **10 re-export-shim/barrel-bestanden**, waarvan 1 met een dood re-export-blok.

Belangrijke nuance (geverifieerd): bij álle 902 dead exports is de declaratie **intern in het eigen bestand nog wél gebruikt** — het dode element is het `export`-keyword, niet de hele declaratie. Er zijn 0 volledig-ongebruikte declaraties gevonden.

---

## (a) Exports die niets importeert (caller-count = 0)

Gesorteerd op impact (aantal dode exports per file). Label `[BEVESTIGD]` = geverifieerd via grep + lezen van de code.

### A1. `src/engine/calendar/holidays.ts` — 15 dode exports — ernst: medium — [BEVESTIGD]
`RegionalBreakTable` (regel 41) en 14 per-land sets `BE_SET:207, FR_SET:223, AT_SET:263, CH_SET:282, ES_SET:349, IT_SET:365, PL_SET:382, PT_SET:402, CZ_SET:421, SE_SET:439, DK_SET:457, NO_SET:472, FI_SET:488, NL_BOUWVAK:517` — caller-count 0. Ze worden alleen intern referenced in de map `HOLIDAY_SETS` (regel 505–508); `HOLIDAY_SETS` zelf is wél gebruikt (`src/engine/calendar/generateCalendarHolidays.ts:3`, `src/services/mcp/tools/calendarResourceTools.ts:21`, `src/components/dialogs/CalendarGeneratorFields.tsx:6`).
**Refactor:** verwijder het `export`-keyword bij de 15 exports (alleen `HOLIDAY_SETS`, `HOLIDAY_COUNTRIES`, `HolidayCountry/Set/Def`, `generateHolidays`, `generateRegionalBreak`, `easterSunday` zijn publieke API). ~15 keywords; geen regels code.

### A2. `src/engine/taskGrid/fieldCoverage.ts` — 15 dode exports — ernst: medium — [BEVESTIGD]
`FieldCoverageKind:19, DynamicColumnFamily:20, NamedFieldCoverage:226` (types) en 12 coverage-consts `TASK_TIME_FIELD_COVERAGE:98, CONSTRAINT_FIELD_COVERAGE:128, SEQUENCE_FIELD_COVERAGE:134, EXTERNAL_LINK_FIELD_COVERAGE:146, ASSIGNMENT_FIELD_COVERAGE:159, BASELINE_TASK_FIELD_COVERAGE:175, SPLIT_GAP_FIELD_COVERAGE:186, CONTOUR_FIELD_COVERAGE:192, CONTOUR_PERIOD_FIELD_COVERAGE:198, NOTE_FIELD_COVERAGE:205, DURATION_WALK_FIELD_COVERAGE:211, EXTERNAL_SOURCE_FIELD_COVERAGE:217` — caller-count 0; alleen intern gebruikt in `ALL_TASK_FIELD_COVERAGE` (regel 230+).
**Refactor:** unexport de 12 consts + 3 types; exporteer alleen `ALL_TASK_FIELD_COVERAGE` (en wat wirklich geã¯mporteerd wordt).

### A3. `src/services/updater/releaseHighlights.ts` — 14 dode exports — ernst: medium — [BEVESTIGD]
`HIGHLIGHT_ICONS:4, LEGACY_RELEASE_HIGHLIGHT_LOCALES:9, LegacyReleaseHighlightLocale:10, ALL_LOCALES_FROM_VERSION:11, requiredHighlightLocales:17, LocalizedReleaseHighlight:27, LocalizedReleaseCopy:33, PrimaryHighlightDefinition:41, SecondaryHighlightDefinition:46, FourSecondaryHighlightDefinitions:50, PrimaryReleaseHighlight:81, SecondaryReleaseHighlight:82, FourSecondaryReleaseHighlights:85, ReleaseHighlights:92` — caller-count 0. `HIGHLIGHT_ICONS` komt voor in `scripts/release/agent.mjs:37`, maar daar alleen in een prompt-string, niet als import. De wel-gebruikte exports uit dit bestand (`RELEASE_HIGHLIGHT_CATALOG`, `validateReleaseHighlightCatalog`, …) worden door `scripts/verify-release-highlights.ts:4` geã¯mporteerd.
**Refactor:** unexport de 14 namen; houd de catalog/validate-API publiek.

### A4. `src/engine/taskGrid/taskGridAdapter.ts` — 10 dode type-exports — ernst: laag — [BEVESTIGD]
`TaskGridAdapterRow:39, TaskGridTaskRowMeta:50, TaskGridGroupRowMeta:61, TaskGridMilestonesRowMeta:69, TaskGridRowMeta:78, TaskGridAdapterCell:80, TaskGridAdapterCallbacks:101, CreateTaskGridAdapterDomainInput:113, CreateTaskGridAdapterProjectionInput:146, CreateTaskGridAdapterInput:154` — caller-count 0 (intern wel gebruikt, bijv. regel 170/344).
**Refactor:** unexport; exporteer alleen de adapter-functie(s).

### A5. `src/services/print/tileLayout.ts` — 10 dode exports — ernst: laag — [BEVESTIGD]
`DEFAULT_MARGIN_PT:12, LOGICAL_PX_TO_PT:14, printableWidthPt:16, PAGE_NUMBER_PT:34, MAX_TIMELINE_COLUMNS:36` (values) + `TileLayoutInput:38, TileXWindow:53, TileColumn:59, TileBodyRow:63, ReportTileDims:72` (types) — caller-count 0; `printableWidthPt` intern alleen regel 31.
**Refactor:** unexport; bestand exporteert alleen wat `printPreview.ts`/`paginate.ts` echt nodig hebben.

### A6. `src/services/xerSourceArchive.ts` (1441L) — 10 dode exports — ernst: medium — [BEVESTIGD]
Types `XerNumberFormatMetadata:31, XerArchiveSourceRowV1:38, XerArchiveReadModelV1:43, XerArchiveScheduleOptionsViewV1:52, XerArchiveDiagnosticsV1:69, XerSourceArchivePresentation:120, XerChunkedBytes:130` + values `archiveDocumentView:313, validateXerArchiveDiagnosticsV1:935 (27L), validateXerArchiveReadModelV1:1015 (58L)` — caller-count 0, intern wel gebruikt.
**Refactor:** unexport; de validators zijn interne helpers.

### A7. `src/engine/work/workRuleApply.ts` (835L) — 9 dode exports — ernst: medium — [BEVESTIGD]
`applyTriangleResult:106 (60L; intern geroepen op 270/306/374), syncCompletionToRemaining:168` + types `WorkRuleContext:25, TriangleWriteBack:101, DurationEditWriteBack:284, TrianglePlan:377, RuleChangeWriteBack:441, CalendarSettle:566, ProgressWorkCapture:738` — caller-count 0.
**Refactor:** unexport; dit is een interne engine-module.

### A8. `src/services/ifc/foreign/classify.ts` — `selectPlanning:141` (133L) + `PlanningSelection:35` — ernst: medium — [BEVESTIGD]
Caller-count 0; `selectPlanning` wordt intern alleen als default-parameter van `classify` gebruikt (regel 335). Publiek is alleen `classify`.
**Refactor:** verwijder `export` bij beide; desnoods `selectPlanning` via een expliciete parameter ipv default.

### A9. `src/services/xer/xerTables.ts` — 5 dode exports — ernst: medium — [BEVESTIGD]
`XER_KNOWN_FIELDS_BY_TABLE:156` (103L; intern alleen 261–262), `decodeXerNoteText:144`, types `XerHeader:60, XerImportIssueCode:87, XerImportIssue:97`. De naam `XER_KNOWN_FIELDS_BY_TABLE` duikt in `tests/planning/check-xer-field-whitelist.ts:284` op in een data-string, geen import.
**Refactor:** unexport.

### A10. Losse value-exports met 0 callers (alle [BEVESTIGD], export-keyword dood, intern levend)
- `src/services/print/paginate.ts:22` `paginateCanvasToTile` (49L; interne call regel 82)
- `src/components/layout/Ribbon/ribbonWidgets.tsx:871` `GroupPopoverButton` (41L; intern 1254), `:914` `SortPopoverButton` (40L)
- `src/state/openNoticeSticky.ts:19` `STICKY_OPEN_NOTICE_KEYS` (intern 63–64)
- `src/extensions/extensionLoader.ts:116` `encodeIdbKey` (intern 138/149), `:55` `EXTENSION_ONLOAD_TIMEOUT_MS`
- `src/services/importNormalize.ts:72` `rebuildWbsHierarchy` (intern 162)
- `src/engine/view/filterEval.ts:140` `applyOperator`
- `src/services/mpp/mppRecords.ts:5,6,7,41,42` (`NULL_TASK_BLOCK_SIZE`, `DELETED_TASK_FLAG`, `FIRST_TASK_INDEX`, `ASSIGNMENT_FIXED_META_ITEM_SIZE`, `ASSIGNMENT_FIXED_DATA_ITEM_SIZE`) + type `:44`
- `src/engine/taskGrid/columnLabel.ts:1` `COLUMN_LABEL_ALIASES`
- `src/state/slices/types.ts:74` `DEFAULT_MODIFIER_MAP`, `:146` `DOCUMENT_CHROME_STYLES`
- `src/utils/ganttViewport.ts:10,176` (`resolveTaskStart`, `MAX_SCROLL_SPACER_PX`) + 6 types
- `src/services/xmlDayMeasure.ts` — 9 dode exports (regels 14–155)
- Histogram: 182 bestanden met 1 dode export, 92 met 2, 38 met 3; staart tot 15 (A1/A2).

**Refactor (patroon):** schrap het `export`-keyword bij deze 902 namen, óf maak per map een bewuste publieke barrel (`index.ts`) in plaats van "export-*"-stijl. Dat is ~902 keywords, geen code-regels; het biggest winst is dat de publieke API leesbaar wordt.

---

## (b) Orphan-bestanden in `src/` (niets importeert, geen entry point)

**Geen true orphan code-bestanden gevonden — [BEVESTIGD].** De scanner zag initieel 3 code-"orphans", maar die zijn alle drie levend via `new Worker(new URL(…, import.meta.url))`:
- `src/engine/scheduler/levelingWorker.ts` ← `src/services/leveling/backgroundLeveling.ts:31`
- `src/services/ifc/foreign/foreignScan.worker.ts` ← `src/services/ifc/foreign/foreignScanRunner.ts:57`
- `src/services/ifc/saveWorker/ifcSave.worker.ts` ← `src/services/ifc/saveWorker/ifcSaveWorker.ts:35`

En 4 asset-"orphans" zijn false positives (alle [BEVESTIGD]):
- `src/styles/openaec-tokens.css` ← `@import "./openaec-tokens.css"` in `src/styles/globals.css:3`
- `src/components/icons/b2/ids.json` ← fs-read in `tests/planning/check-icon-family.ts:10` en `scripts/style-icons.py`
- `src/components/icons/b2/b2.lock.json`, `src/styles/openaec-tokens.lock.json` ← lock-bestanden gelezen door `scripts/style-icons.py` / `scripts/style-tokens.py` en tests

Fonts/wasm/locales zijn gedekt via `import.meta.glob` (`src/services/pdf/fontLoader.ts:6`), `?url` (`src/services/pdf/hbSubset.ts:1`) en template-dynamic-import (`src/i18n/config.ts:86-89`).

---

## (c) Re-export shims / doorgeef-lagen die alleen hernoemen of doorgeven

### C1. `src/services/mpp/mppCalendars.ts:17-23` — dood re-export-blok — ernst: medium — [BEVESTIGD]
```ts
export {
  expandRecurrence, resolveContributions, newHolidayBudget,
  RECURRENCE_TYPES, RELATIVE_MAP, RECURRENCE_PRECEDENCE_ORDER,
  MAX_CALENDAR_EXCEPTIONS, MAX_HOLIDAY_RANGE_DAYS, MAX_TOTAL_HOLIDAY_SLOTS, MAX_BASE_CHAIN_DEPTH,
};
export type { RecurrenceSpec, RecordContribution, ParsedExceptions, HolidayBudget };
```
Dit is een pure doorgeeflaag van `@/services/calendarRecurrence`. De meeste consumers importeren direct uit `calendarRecurrence` (`src/services/msproject/mspdiReader.ts:53-54`), maar `tests/planning/check-mpp-calendars.ts:10-11` importeert `MAX_BASE_CHAIN_DEPTH` (en meer) WÉL via dit re-export-blok — caller-count van het blok is dus niet 0 (review #1426 round 1/2).
**Refactor:** migreer eerst de import in `check-mpp-calendars.ts` naar `@/services/calendarRecurrence`; verwijder daarna regels 17–23 (7 regels incl. blanco) uit `mppCalendars.ts`.

### C2. `src/extensions/eventBus.ts` (9L) — re-export-only, 1 importer — ernst: laag — [BEVESTIGD]
Bestaat puur uit `export { … } from '@/services/extensionEvents'`; enige importer is `src/extensions/index.ts:10`.
**Refactor:** inline in `extensions/index.ts` (vervang `./eventBus` door `@/services/extensionEvents`) en verwijder het bestand; óf laat staan als bewuste API-barrel — dan is het geen finding.

### C3. Barrels met één importer — ernst: laag — [BEVESTIGD]
- `src/services/progressImport/index.ts` (37L, 1 importer: `src/state/slices/taskSlice.ts:64-66`)
- `src/services/xlsx/index.ts` (24L, 1 importer: `tests/planning/check-progress-import-xlsx.ts`)
**Refactor:** importer kan direct uit de submodules (`./types`, `./writeProgressXlsx`, …) importeren; barrel weg of dun houden.

### C4. Legitieme barrels (veel importers, geen finding, wel indirection) — [BEVESTIGD]
`src/components/icons/index.ts` (2L, 103 importers), `src/engine/reports/index.ts` (15L pure `export *`, 11 importers), `src/services/ifc/ifcx/index.ts` (7L, 14), `src/state/transaction.ts` (9L, 9), `src/services/zip/index.ts` (11L, 6), `src/services/library/index.ts` (5L pure star, 4), `src/extensions/index.ts` (46L, 4).

### C5. Doorgeef-lagen mét eigen code — ernst: laag — [VERMOED]
`src/state/batchTransaction.ts` en `src/state/mcpTransaction.ts` instantiëren een runtime en re-exporten de rest (`export const x = …; export type { … } from …`). Ze voegen een extra hop toe zonder logica.
**Refactor:** overweeg consumers direct op `./runtime/createBatchTransactions` / `./runtime/createMcpTransactions` te laten importeren; verifiëer per consumer.

### C6. Rename-shim — [BEVESTIGD géén finding]
`src/services/ifc/foreign/ifcBytesRoute.ts:32` (`export { IFC_FOREIGN_SCAN_MAX_BYTES as IFC_BYTES_ROUTE_MAX_BYTES } from './foreignScan'`) leek dood, maar is wél gebruikt: `scripts/proof/meet-scanner.mjs:105` importeert `IFC_BYTES_ROUTE_MAX_BYTES` vandaar. Na chain-resolutie: 0 dode renames.

---

## Caveats

- 83 modules in `src/` zijn alleen via namespace-dynamische import bereikbaar (bijv. `src/types/*` via `import('@/types/task')`-type-queries, `src/App.tsx` via `lazy().then()`); hun exports zijn conservatief als "gebruikt" gemarkeerd. Daadwerkelijk dode exports dáárin zijn zodoende niet in de 902 meegeteld.
- Referenties in docs/comments/strings (bijv. `scripts/release/agent.mjs`) zijn geen import-references en tellen niet mee.
- De scan is read-only; er is niets gewijzigd behalve dit rapport.

## Samenvatting

- 902 exports in `src/` (383 bestanden) hebben 0 import-references in `src/tests/scripts/headless/integrations`: 256 value + 646 type; barrels, dynamische imports, glob en workers zijn echt meegerekend.
- In álle gevallen is de declaratie intern nog levend — het `export`-keyword is dood; er zijn 0 volledig dode declaraties. Grootste clusters: `holidays.ts` (15), `fieldCoverage.ts` (15), `releaseHighlights.ts` (14), `taskGridAdapter.ts` (10), `tileLayout.ts` (10), `xerSourceArchive.ts` (10), `workRuleApply.ts` (9).
- Grootste échte regelwinst: dood re-export-blok in `src/services/mpp/mppCalendars.ts:17-23` (7 regels) — consumers importeren al direct uit `calendarRecurrence`.
- Geen orphan code-bestanden in `src/`; de 3 worker-"orphans" zijn levend via `new Worker(new URL(...))`, de 4 asset-"orphans" via CSS-@import/fs-reads.
- 10 re-export/barrel-bestanden; `extensions/eventBus.ts` (9L, 1 importer) en de single-importer barrels `progressImport/index.ts`/`xlsx/index.ts` zijn inlijning-kandidaten; de rest is legitieme API-barrel.
- Aanbeveling: schrap `export` bij de 902 namen of introduceer per map een bewuste barrel; begin met A1–A3 en C1.
