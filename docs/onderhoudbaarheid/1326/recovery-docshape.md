# #1326 scan item 12b — recovery doc-shape ×3 naar één canonieke `RecoveryDocRecord`

Branch: `chore/1326-docshape` (vanaf `origin/main`). Bron: `docs/onderhoudbaarheid/1326/scan-services-duplicaten.md` §12b.

## Wat is gededupliceerd

`recovery/recoveryStore.ts` definieerde twee identieke interfaces (`RecoveryDocContent` :19-31 en `RecoveryDocMetadata` :53-65 — alleen `ifc` ontbrak) en `recovery/recoveryPaths.ts` een derde, nagenoeg gelijke (`RecoveryManifestDoc` :66-80). De shape staat nu één keer in `recoveryPaths.ts`:

- `RecoveryDocRecord` (nieuw, canoniek): `id`, `ifc`, `filePath`, `isDirty`, `datesAsRecorded`, `xerArchive?`, `siteFileId?`, `siteFileVersion?`, `foreignSource?`, `ifcSource?`, `snapshotIdentities?`, `ifcx?`.
- `RecoveryManifestDoc = Omit<RecoveryDocRecord, 'datesAsRecorded'> & { datesAsRecorded?: boolean }` — het manifest-alias houdt `datesAsRecorded` optioneel, omdat oude manifesten op schijf het veld kunnen missen (alle leespaden doen al `?? false` / `?? true`; `tests/planning/check-recovery-isolation.ts` bouwt Zulke v1-fixtures getypeerd als `RecoveryManifest`, onaangeraakt).
- In `recoveryStore.ts`: `RecoveryDocContent = RecoveryDocRecord` en `RecoveryDocMetadata = Omit<RecoveryDocRecord, 'ifc'>`. De export-locatie is ongewijzigd, dus alle import-sites blijven werken.

Twee subtiele veldverschillen zijn bewust geharmoniseerd, beide puur type-level:

- `foreignSource` was in de manifest-variant een lossere `{ filePath?: string | null; siteFileId?: string | null }`; nu overal `ForeignSourceTarget | null`. Dat is wat er feitelijk geschreven wordt — alle schrijfpaden gaan door `foreignSourceMetaFields()`, die `ForeignSourceTarget` produceert.
- `datesAsRecorded` was in de manifest-variant optioneel en in content/metadata verplicht; het canonieke record neemt de strikte variant, het manifest-alias relaxeert hem (zie boven).

## Usages (grep over de hele repo)

Alleen `src/services/recovery/` gebruikt de drie namen:

- `recoveryStore.ts`: `RecoverySaveInput.documents` / `.upserts`, `fullRecoverySave`, `checkedUpserts`, `LoadedRecoveryDoc extends RecoveryDocContent`, en voor `RecoveryManifestDoc`: `planRecoveryCleanup` (carryOver), `planRecoveryExitClear`, `planTauriV3RecoverySave`, `readArchivesTauri`, `WebManifestRecord.documents`, `loadWeb` (docIds-map).
- `recoveryDelta.ts`: `RecoverySourceDocument extends RecoveryDocMetadata`, `metadataOf`, `sameMetadata`, `PersistedRecoveryState`, `upserts: RecoveryDocContent[]`.
- `recoveryPaths.ts`: `RecoveryManifest.documents`.
- `recoveryManifest.ts`: `checkRecoveryDocuments` (asserts `RecoveryManifestDoc[]`), `Pick<RecoveryManifestDoc, 'ifcx'>`.
- Tests gebruiken alleen `RecoveryManifest` / `parseRecoveryManifest` (fixtures), niet de doc-types direct.

`interface X extends Omit<RecoveryDocRecord, …>` compileert onder de repo-TS (5.5, strict) — los geverifieerd op een scratch-bestand en door de volle typecheck.

## Geen gedragswissel

Puur type-dedup: geen runtime-code aangeraakt. De nieuwe `import type { ForeignSourceTarget }` in `recoveryPaths.ts` is type-only en valt na type-erasure weg — geen nieuwe importcyclus (`verify:cycles` groen, 1157 modules).

## Verificatie (allemaal onder `flock /tmp/ops-zwaar.lock`)

- `npm run typecheck`: exit 0 (app + tests).
- Gerichte planning-checks groen (`EINDOORDEEL planningssuite: GROEN`, exit 0): check-recovery-content, check-recovery-delta, check-recovery-gedeelde-globalids, check-recovery-identiteit-reeksen, check-recovery-ifc-source, check-recovery-integrity, check-recovery-isolation, check-recovery-lock-refusal, check-recovery-refused-getter, check-recovery-refused-later, check-recovery-refused-missing, check-recovery-refused-transaction, check-recovery-refused, check-recovery-web-claim-order, check-recovery-web-hold, check-recovery-worker, check-site-storage, check-ifcx-herstel, check-xer-archive-recovery-corpus, check-xer-archive-recovery-once.
- `verify:comments` / `verify:conventions` / `verify:cycles`: groen.
- CI vult de rest aan.
