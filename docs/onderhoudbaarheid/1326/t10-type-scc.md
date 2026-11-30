# #1326 T10 — type-only import-cycli opruimen (batch 1)

**Batch:** T10 van de doorlopende architectuur-entropy-reductie (#1326). Deze PR pakt het
`src/types/`-cluster en één 2-cyclus in de grootste services-cluster.

## Meetmethode

Script `/tmp/t10-type-scc.mjs` (TS-compiler-API, `ts.isPartOfTypeNode`): per bestand alle
import/export-statements parsen; een edge telt als **type-only** als het `import type` /
`export type` is, óf een value-import waarvan alle geïmporteerde namen in dit bestand alléén
in type-positie gebruikt worden (conservatief: één waarde-gebruik ⇒ value-edge). SCC's via
Tarjan. Value-graaf = na type-erasure (wat `verify:cycles` bewaakt).

Baseline (origin/main, f1dc65c20): 871 modules, 1547 type-only edges, 4536 value edges.
Value-graaf: **0 SCCs** (DAG — klopt met groene `verify:cycles`). Type-only graaf: **4 SCCs**
(grootste 11 modules, alle in `src/services/ifc/foreign` + `importTypes`/`xerSourceArchive`/
`ifcReader`/`ifcWriter`) plus **9 type-only 2-cycli**.

## Gebroken cycli (deze PR)

Alle fixes zijn type-only: gedeelde types naar een **leaf-module** in `src/types/` (of plaatselijk
in `src/services/ifc/foreign/`), de oorspronkelijke module re-exporteert (`export type … from`),
zodat geen enkele importer wijzigt en geen runtime-gedrag verandert.

| # | Cyclus (pad:regel) | Oplossing |
|---|---|---|
| 1 | `src/types/barColor.ts:1` ↔ `src/types/view.ts:2` (`FieldRef` vs `BarColorSelection`) | nieuw leaf `src/types/fieldRef.ts` (`BuiltinFieldKey`, `FieldRef`); `view.ts` re-exporteert, `barColor.ts` importeert uit leaf |
| 2 | `src/types/taskGrid.ts:6` ↔ `src/types/view.ts:1` (`DurationDisplay`/`TimeNotation` vs `TaskGridColumnPreference`) | nieuw leaf `src/types/display.ts` (`TimeScale`, `DateNotation`, `TimeNotation`, `DurationDisplay`, `BarSplitMode`); `view.ts` re-exporteert, `taskGrid.ts` importeert uit leaf |
| 3 | `src/types/calendar.ts:1` ↔ `src/engine/calendar/holidays.ts:1` (`HolidayCountry` vs `Holiday`) | nieuw leaf `src/types/holiday.ts` (`Holiday`, `HOLIDAY_COUNTRIES`, `HolidayCountry`); `calendar.ts` importeert/re-exporteert uit leaf, `holidays.ts` importeert type + re-exporteert const/type |
| 4 | `src/types/calendar.ts:2` ↔ `src/types/library.ts:2` (`LibraryOrigin` vs `WorkCalendar`) | nieuw leaf `src/types/libraryOrigin.ts`; `library.ts` re-exporteert, `calendar.ts` importeert uit leaf |
| 5 | `src/types/library.ts:3` ↔ `src/types/resource.ts:1` (`Resource` vs `LibraryOrigin`) |zelfde leaf `libraryOrigin.ts`; `resource.ts` importeert uit leaf |
| 6 | `src/services/ifc/foreign/changeList.ts:1` ↔ `src/services/ifc/foreign/ifcSource.ts:16` (`UnusedKeysOfTask` vs `ForeignChange`/`ForeignReferences`) | nieuw leaf `src/services/ifc/foreign/unusedKeysOfTask.ts`; `ifcSource.ts` re-exporteert, `changeList.ts` importeert uit leaf |

## Resultaat (zelfde script, na de fix)

| Meting | voor | na |
|---|---|---|
| type-only SCCs > 1 | 4 | **2** |
| grootste SCC | 11 modules | **10 modules** |
| type-only 2-cycli | 9 | **3** |
| value-graaf SCCs (verify:cycles) | 0 | **0** (ongewijzigd) |

SCC's `src/types/{barColor,taskGrid,view}` (3) en `{calendar,library,resource}+engine/calendar/holidays` (4)
zijn opgelost; `changeList.ts` viel uit de mega-SCC.

## Resterend (volgende batches)

- mega-SCC nu 10 modules in `src/services/`: `ifcSource`, `ifcWriter`, `ifcReader`, `importTypes`,
  `xerSourceArchive`, `foreign/{foreignSourceMark, lossCheck, mergeWriter, detached, assignmentOrigin}`.
  Volgende kandidaat: `importTypes.ts:15` ↔ `xerSourceArchive.ts:1` (`XerSourceArchive` — vergt
  meeverhuizen van `XerArchiveDiagnosticsV1`/`XerArchiveReadModelV1` + de schema-const naar een leaf).
- SCC 9: `services/fileAccess/{index, ownFileReplace, foreignSourceTarget}` +
  `mcp/contracts` + `state/{documentContract, prepareIfcOutput, runtime/…, slices/types}` — o.a. de
  2-cycli `fileAccess/index.ts:9 ↔ ownFileReplace.ts:27` (`RefuseBeforePlace`/`RemnantEvent`) en
  `foreignSourceTarget.ts:7 ↔ index.ts:10` (`FileRef` in de barrel) — barrel-types naar een leaf.

## Verificatie (lokaal, deze worktree)

- SCC-script: zie tabel hierboven (aantal SCCs 4 → 2).
- `npm run typecheck` — groen.
- `npm run lint:fast` — groen.
- `node scripts/verify-comments.mjs` — OK, geen nieuw commentaar in 14 gewijzigde bestanden.
- `node scripts/verify-cycles.mjs` — OK, 0 circulaire value-imports in 1142 modules.
- `node scripts/verify-store-boundaries.mjs` — OK.
- `node scripts/verify-conventions.mjs` — OK (exit 0).
- Gerichte planning-checks (alle `EINDOORDEEL planningssuite: GROEN`): `check-document-contract.ts`,
  `check-recorded-times-formats.ts`, `check-ifc-foreign-open.ts`, `check-calendar-hours.ts`.
