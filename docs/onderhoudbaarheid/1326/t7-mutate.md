# T7 — store-mutate-wrapper (`runtime.mutate`)

**Branch:** `chore/1326-t7-mutate` (gebaseerd op `chore/1326-architectuur-entropy`, rondes 1-8).
**Issue:** #1326 (doorlopende architectuur-entropy-reductie), taak T7 uit `scan-store-state.md` §2b.

## Bevinding (geverifieerd)

Het ritueel `set((s) => { runtime.beginUndoable(s, …); …mutatie…; runtime.finishMutation(s, { stale }) })`
kwam 79× voor in 11 slices (taskSlice 18, structureSlice 14, resourceSlice 14, librarySlice 11,
projectSlice 7, baselineSlice 5, sequenceSlice 3, scheduleSlice 3, fileSlice 2, selectionSlice 1,
schedulingProfileSlice 1); `finishMutation` 77×.

## Implementatie

`src/state/runtime/storeRuntime.ts` krijgt één helper op `StoreRuntime`:

```ts
mutate(set: MutateSet, mutator: StoreMutator, opts?: MutateOptions): void
// MutateOptions = { stale?, coalesceKey?, label?, begin? (default true), finish? (default true) }
// StoreMutator = (state) => void | false | { stale? }
```

Semantiek is identiek aan het oude drie-regelspatroon:

- de wrapper roept binnen één `set`-producer eerst `beginUndoable(s, { coalesceKey, label })` aan,
  dan de mutator, dan `finishMutation(s, { stale })` — exact dezelfde aanroepvolgorde als handmatig;
- `stale` in `opts` is de statische vlag; een dynamische vlag gaat via `return { stale: expr }`
  uit de mutator (geëvalueerd ná de mutaties, zoals de oude `finishMutation(s, { stale: expr })`);
- guards in de mutator worden `return false;`: de wrapper draait dan de begin exact terug
  (pending verwijderen of depth--, `mutationSeq--` erachteraan) en roept géén finish aan —
  netto-identiek aan een vroege `return` vóór `beginUndoable` (geen event, geen `markDocumentEdited`,
  geen teller-bump);
- `begin: false` / `finish: false` dekken de twee voorwaardelijke sites
  (`bindProjectToCompany`: finish zonder begin; het IFC-toepassen-blok in fileSlice: begin én finish
  alleen bij `editing`, met `label: 'IFC toepassen'`).

Undo/coalescing-gedrag is byte-identiek: `beginUndoable`/`finishMutation`/`finishUndoable` zelf zijn
onveranderd; de wrapper is een dunne orchestrator eromheen.

## Migratie

- 71 reguliere sites zijn AST-gestuurd gemigreerd (script op basis van de `typescript`-parser:
  `set((s) => {…})`-calls waarvan de body direct `beginUndoable` + `finishMutation` bevatte;
  begin/finish-lijnen verwijderd, guards `return;` → `return false;`, finish-opts naar het
  `mutate`-opts-object, dynamische stale naar `return { stale: … }`).
- 6 sites handmatig: `taskSlice.writeProgress`/`commitProgressEdit` (helper deed begin/finish op de
  binnenkomende draft; nu purity + `applied`-vlag, de wrapper regelt begin/finish),
  `taskSlice.reorderSibling` (twee begins in if/else-branches), `librarySlice.promoteCalendarToPool` /
  `promoteResourceToPool` (begin/finish binnen `if (src)`; pool-mutaties zijn app-globaal en zitten
  niet in de document-snapshot, dus begin-vóór-pool-mutaties is snapshot-identiek),
  `librarySlice.bindProjectToCompany` (`begin: isRebind`), `fileSlice` IFC-toepassen
  (`begin: editing, finish: editing`).
- `scheduleSlice.runCPM`'s `beginUndoable` + `finishUndoable({ nonEdit: true })` (regel 93-120) is
  expres NIET gemigreerd: dat is een ander ritueel (nonEdit, geen `markDocumentEdited`), en `mutate`
  richt zich op het `finishMutation`-patroon.

Resultaat: 77 `runtime.mutate(...)`-sites in de 11 slices; in `src/state/slices/` resteert alleen
die ene `beginUndoable` in `runCPM`.

## beginUndoable / finishMutation: géén privatisering (conditie niet van toepassing)

Na de migratie hebben `beginUndoable`/`finishMutation`/`finishUndoable` nog callers buiten
`storeRuntime.ts`:

- `src/state/slices/scheduleSlice.ts:93,102,120` — runCPM's nonEdit-ritueel (zie boven);
- `tests/planning/check-mutation-seq.ts` — test de low-level teller/coalescing/nesting-rechtstreeks;
- `tests/planning/check-recorded-dates.ts:1367-1371` (§16v) — test expres dat een `nonEdit`-finish
  binnen een geneste mutatie met een bewerking wordt genegeerd; dat kan niet via `mutate` zonder
  geneste `set`-aanroepen.

Ze zijn dus geen dode exports en blijven op de `StoreRuntime`-interface. `finishMutation` wordt
wel alleen nog door `mutate` (en die tests) aangeroepen.

## Verificatie (lokaal)

- `npm run typecheck` — exit 0 (src + tests).
- `npm run lint:fast` — exit 0.
- `node scripts/verify-comments.mjs` — OK, geen nieuw commentaar.
- `node scripts/verify-cycles.mjs` — OK, 0 cycli in 1143 modules.
- `npm run verify:store-boundaries` — OK (AST-gate van de state-laag).
- Gerichte planning-checks, alle GROEN (exit 0):
  `check-undo-bound`, `check-undo-coalesce-grid`, `check-undo-memory-cap`,
  `check-history-materialization`, `check-mutation-seq`, `check-recorded-dates`,
  `check-document-contract`, `check-grid-transaction`, `check-grid-task-paste`,
  `check-progress-entry`, `check-baseline-referentie`.
- De volle planningssuite draait in CI op de PR (per AGENTS.md draait de volle suite niet lokaal).

## Risico's / aandachtspunten

- De abort-pad (`return false`) compenseert `mutationSeq` met een decrement; de teller is
  synchronisch niet leesbaar tussen begin en abort, dus de waarneembare waarde is identiek.
- Bij `promoteCalendarToPool`/`promoteResourceToPool` staat de begin-snapshot nu vóór de
  pool-mutaties; pools/companies zijn app-globaal en zitten niet in `DOCUMENT_FIELDS`, dus de
  document-snapshot (en daarmee het undo-event) is identiek.
- `bindProjectToCompany` leest `previous` nu uit `get()` vóór de mutate-aanroep; er loopt geen
  `set` tussen die `get()` en de producer, dus gelijk aan de oude lezing uit de draft.
