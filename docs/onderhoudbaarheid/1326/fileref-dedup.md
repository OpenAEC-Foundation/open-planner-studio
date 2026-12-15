# #1326 scan item 12a — ref-identiteit dubbel (`sameFileRef` vs `sameRef`)

Branch: `chore/1326-fileref` (vanaf `origin/main`). Bron: `docs/onderhoudbaarheid/1326/scan-services-duplicaten.md` §12a.

## Bevinding

Twee implementaties van dezelfde ref-identiteit in `src/services/fileAccess/`:

- `index.ts` had sync `sameFileRef(a, b)` — pad op string, site op id, handle op object-identiteit (`===`).
- `recentFiles.ts` had async `sameRef(a, b)` — pad op string, site op id, handle op `handle.isSameEntry` (catch → false).

## Wijziging

- `index.ts` heeft nu één canonieke **async** `sameFileRef(a, b): Promise<boolean>`: voor `handle`/`handle` via `await handle.isSameEntry(...)` waar mogelijk, met terugval op de synchrone string/site-compare als `isSameEntry` ontbreekt of gooit. De synchrone compare zelf is als `sameFileRefSync` (zelfde logica als de oude sync `sameFileRef`) beschikbaar gebleven als de terugval van de canonieke functie.
- `recentFiles.ts` `sameRef` is een pure delegate geworden naar `sameFileRef` (`recentFiles.ts:74` en de check-importeurs blijven werken; kleinste diff — de verwijder-variant zou dezelfde callers plus `check-site-storage.ts` raken).
- De bestaande **synchrone** callers (`saveFlow.ts` ×2, `fileAutoSave.ts` ×6) gebruiken `sameFileRefSync`: hun gedrag (handle-compare op `===`, en de expres synchrone toets in de autosave-schrijfvoorbereiding — fixronde 5 van #1033 "synchroon, zonder wachten tussen deze toets en het voorbereiden") blijft exact behouden. Hier `isSameEntry` gebruiken zou het gedocumenteerde gedrag rond knownbug 1899/1893 (leeg bestand na weigeren) kunnen raken.

Gedrag per geval (oud → nieuw):

| geval | oude `sameFileRef` (sync) | oude `sameRef` (async) | nieuwe canonieke `sameFileRef` |
|---|---|---|---|
| pad/pad | `a.path === b.path` | idem | idem (via `sameFileRefSync`) |
| site/site | `a.id === b.id` | idem | idem (via `sameFileRefSync`) |
| handle/handle | `a.handle === b.handle` | `isSameEntry`, catch → false | `isSameEntry`, catch → `===` (terugval) |
| gemengd | false | false | false |

Enige theoretische afwijking: `isSameEntry` gooit én identieke handle-objecten — oude `sameRef` gaf false, de canonieke geeft `===` (true). Geen check pinnt dit; de sync callers houden sowieso `===` via `sameFileRefSync`.

## Verificatie

(allemaal onder `flock /tmp/ops-zwaar.lock`, `PATH="$HOME/.local/bin:$PATH"`, `NODE_OPTIONS=--max-old-space-size=2048`)

- `bash tests/planning/run.sh check-site-storage.ts check-recent-open.ts check-ifc-own-file-replace.ts check-actual-autosave.ts check-tabblad-schijfversie.ts` — GROEN (exit 0; check-recent-open = "check-recent-files", check-ifc-own-file-replace = "check-own-file-replace"; actual-autosave + tabblad-schijfversie extra omdat saveFlow/fileAutoSave raken):
  - `OK site-storage: alle checks groen (253)` (incl. D1/D2 `sameRef`-dedupe)
  - `recent-open: 76 controles, 0 afwijkingen`
  - `Eigen bestand vervangen: 227 geslaagd, 0 mislukt` (check-ifc-own-file-replace)
  - `OK actual-autosave-check: alle checks groen (58)`
  - `Tabblad kent de schijfversie: 49 geslaagd, 0 mislukt` (incl. A2-tabel met falende `isSameEntry`)
- `npm run typecheck` — 0 errors (app + tests).
- `npm run lint` (eslint src) — groen.
- `npm run verify:comments` — `OK geen nieuw commentaar in 4 gewijzigde bestand(en) ten opzichte van 9fe4fc5d0` (de interne regelcommentaar in `sameRef` is mee verwijderd, niet herschreven).
- `npm run verify:conventions` — OK.
- `npm run verify:cycles` — `OK geen circulaire imports in 1158 modules` (`recentFiles → index` is een value-edge binnen dezelfde map; index importeert recentFiles niet).
