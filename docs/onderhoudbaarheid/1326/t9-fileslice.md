# #1326 T9 — fileSlice gesplitst in modules

## Wat

`src/state/slices/fileSlice.ts` (2844 regels, grootste slice) is verplaatst naar
`src/state/slices/fileSlice/` en gesplitst in gefocuste modules. Alleen code is verplaatst;
geen gedragwijziging, geen nieuwe imports van state in services.

| bestand | regels | rol |
|---|---|---|
| `fileSlice/index.ts` | 628 | (c) de rest: `FileSlice`-interface, externe-bronnen-acties, `markChangedOnDisk`/`forgetChangedOnDisk`, publieke re-exports en de compositie `createFileSlice` |
| `fileSlice/saveFlow.ts` | 889 | (a) save-flow/write-coördinatie: Ctrl+S (`writeActiveDocument`/`saveActiveDocument`), Save As (`saveDocumentAsOnTurn`/`saveAsOnDesktop`), `runProjectFileWrite`-aanroepen, `commitSavedDocument`, `trackSave`, `waitingSaves`, doelcontroles |
| `fileSlice/exportImport.ts` | 1252 | (b) export/import/notices: `exportAs`/`exportProjectWithPool`/`exportLibrary` (incl. `withIfcExportPriority`), open-routes (`openFile`/`openOpenedFile`/`openRecentFile`/`openFromSite`/`openExampleFromString`), `applyLoadedProject`/`applyOpenedImport`/`openAsDocument`, recents, en alle publieke notice-functies (`importFailureNotice`/`xerImportNotice`/`export*P6*`/`withPlanOnlyExportSentence`/`importErrorMessageKey`-gebruik) |
| `fileSlice/shared.ts` | 242 | gedeelde closure-helpers (de potlijm): `createFileSliceShared({ runtime, set, get })` met o.a. `prepareAppIfcWrite`, `foreignTargetCheck`, `pushRecent`, `saveSourceForDocument`, `placeOnDesktop`/`placePicked`/`replaceExistingPath`, `ifcxCopies` |

## Publieke API ongewijzigd

- `appStoreFactory.ts` importeert `createFileSlice`/`FileSlice` nog steeds uit `./slices/fileSlice`
  (resolvet nu naar `fileSlice/index.ts`); `export type { ExportFormat }`ongewijzigd.
- Alle externe imports (`@/state/slices/fileSlice` in `fileDrop.ts`, hooks, tests) blijven werken
  via re-exports vanuit `index.ts` (`openFailureNotices`, `isActivePristine`, `xerImportNotice`,
  `importFailureNotice`, `withRecordedDatesNotice`, `exportP6TruncatedNotice`, `exportGoesToRecents`,
  `exportSplitsLostNotice`, `withPlanOnlyExportSentence`, `ExportResult`, `suggestedFileBase`, …).
- Action-namen en signatures in de slice zijn identiek: de modules retourneren
  `Pick<FileSlice, …>`- subsets (`FileSaveFlow`, `FileExportImport`) die `index.ts` spreidt in
  `createFileSlice`; de IFC-export-wrapping (`withIfcExportPriority` rond `exportAs`/`exportProjectWithPool`)
  zit onveranderd in de return van `createFileSlice`.
- `verify:store-boundaries` en `verify:cycles` groen: de nieuwe modules zitten in `src/state/slices/`, importeren
  geen state in services, en de enige value-edges zijn `index → {shared, saveFlow, exportImport}` en
  `saveFlow → exportImport` (voor `saveErrorDetail`/`siteSaveDefaultName`); `FileSlice`-types gaan type-only terug.

## Verificatie (lokaal, deze worktree)

- `npm run typecheck` — EXIT=0 (0 errors)
- `npm run lint:fast` — 0
- `verify:comments` — OK, geen nieuw commentaar (commentblokken verplaatst, multiset gelijk)
- `verify:cycles` — 0; `verify:store-boundaries` — 0; `verify:conventions` — 0
- `bash tests/planning/run.sh check-ifc-document-save.ts` — GROEN
- `bash tests/planning/run.sh check-actual-autosave.ts` — GROEN
- `bash tests/planning/run.sh check-ifcx-app.ts` — GROEN
- `bash tests/planning/run.sh check-document-contract.ts` — GROEN
- `bash tests/planning/run.sh check-recovery-worker.ts` — GROEN
