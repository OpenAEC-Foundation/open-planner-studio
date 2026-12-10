# #1326 services-dedup — queue/retry/ringbuffer-idiomen consolideren

Branch: `chore/1326-svc-dedup` (vanaf `origin/main`). Bron: `docs/onderhoudbaarheid/1326/scan-services-duplicaten.md` (clusters 3, 9 en 10). Read-before: `voortgang.md`.

## Wat is geconsolideerd

Drie nieuwe gedeelde modules in `src/services/`, zonder publieke API-wijziging van de geraakte services:

| Module | Bevat | Vervangt lokale varianten in |
|---|---|---|
| `src/services/asyncUtil.ts` | `createSerialQueue()` (tail-chain + busy/idle), `createTickQueue()` (coalescing in-flight loop), `createInFlightKeyed<K,V>()` (keyed dedup-map) | writeCoordinator, recoveryTickQueue (bestand verwijderd), libraryStore, recoveryDelta, recoveryStore, requestHandler, ifcSaveWorker, recoverySnapshotSerializer, siteHostSettings, downloadStats |
| `src/services/debug/ringLog.ts` | `createRingLog<T>(cap, onListenerError?)` (push/snapshot/clear/subscribe + cap + notify) | appLog, mcp/activityLog |
| `src/services/asyncRetry.ts` | `delay(ms)`, `withRetry(fn, {retries, delayMs, setTimer?, shouldRetry?, retryOn?, onRetry?})`, `raceAbort(promise, signal, makeAbortError)`, `withTimeout(ms, makeError, work, idle?)` | siteHostSettings (10a), recoveryStore claim (10b), feedbackService raceAbort (10c), fetchWithTimeout (10d) |

### Queue/serialisatie (scan cluster 3)
- `createSerialQueue().run(task)` is exact het `tail.then(task, task); tail = run.catch(()=>{})`-idiom. Gemigreerd: `libraryStore.saveLibrary`, `RecoveryDeltaTracker.runExclusive`, `recoveryStore.serializeRecoveryWrite`, `mcp/requestHandler` (incl. de `console.error` bij mislukte respuestas als throw binnen de taak), `ifcSaveWorker` (compute + classifyIfcx), `recoverySnapshotSerializer.serialize`, `siteHostSettings.flush` (chain → flushQueue).
- `writeCoordinator.enqueue` draait nu op `writeQueue.run(...)`; `busy`/`tail` zijn `isBusy()`/`idle()`. De `turn`-release, `manual`-teller, `turnsStarted` en `closers`-poort zijn ongemoeid — alleen de tail-mechaniek is gedeeld. Publieke exports ongewijzigd.
- `recoveryTickQueue.ts` is verwijderd; de coalescing-loop zit als `createTickQueue(round, enabled)` in `asyncUtil.ts`. Callers gemigreerd: `useAutoSave.ts`, `tests/planning/check-recovery-worker.ts`, `check-ifcx-herstel.ts`, `recoveryUpdateChecks.ts`, `check-app-quit-lifecycle.ts` (dep-map sleutel mee verplaatst).
- `downloadStats` inflight-Map → `createInFlightKeyed<string, LoadResult>()`.

Gedrag subtlety diebehouden moest blijven: bij de tick-queue moet de `active`-vlag ín de loop-taak gewist worden (in de `finally` van de taak), niet in een `.finally` erbuiten — anders zet een flush in het tussenliggende microtask-venster `again=true` op een al geëindigde loop (check-recovery-worker "microtask-flush op diepte 20" ving dit).

### Ringbuffer (scan cluster 9)
- `appLog` en `activityLog` delen nu `createRingLog<T>(500)`. appLog houdt id/ts, console-patch en `emit`; het listener-error log (`[appLog] listener threw:`) gaat via de `onListenerError`-hook. activityLog houdt `MAX_ENTRIES`/`FIELD_CAP`/`TRUNCATE_MARKER`/`capField` (geëxporteerd, getest in `tests/mcp/cases-activity.ts`) en de field-capping in `record`.

### Retry/timeout (scan cluster 10)
- 10a `siteHostSettings`: de leespogingen draaien in `withRetry(attemptOnce, {retries: MAX_RETRIES, delayMs: RETRY_DELAY_MS, setTimer: deps.setTimer, shouldRetry: phase==='reading', onRetry: warn+markDelayed})`; de `retryTimer`-handle wordt door de gedeelde setTimer-wrapper gezet zodat `stop()` hem nog wist. Uitputting → `stop(false, …)` alleen als phase nog 'reading' is — exacte semantics van de oude `onFailure`. `flush()`-chain → `flushQueue.run`.
- 10b `recoveryStore`: lokale `delay()` verwijderd; `claimLock`-patroon (claim → delay 150 ms → claim) als `claimWithRetry = withRetry(claimLock, {retries: 1, delayMs: CLAIM_RETRY_MS, retryOn: ok => !ok})` in `resolveSessionId` en `heldSessionIds`.
- 10c `feedbackService`: lokale `raceAbort` verwijderd; `raceAbort(promise, signal, abortError)` uit `asyncRetry`, met `AbortError` 'Afgebroken' (al geaborteerd) vs 'Time-out' (tijdens) exact preserved.
- 10d `fetchWithTimeout`: de AbortController + timer + `Promise.race` + idle-progress zit in `withTimeout(ms, makeError, work, idle?)`; `run()` delegeert. `FetchTimeoutError`, `fetchWithTimeout`, `fetchWithIdleTimeout`, `readBodyBytes` ongewijzigd.

## expres niet meegenomen
- IDB ×3 idiomen (scan 12c) en recovery doc-shape ×3 (scan 12b) beslaan bestanden buiten de hier geraakte set (`utils/idb.ts`, `recoveryPaths.ts`) — volgens afspraak apart gelaten.

## Verificatie
- `flock npm run typecheck`: 0 errors.
- `verify:comments` / `verify:cycles` / `verify:conventions` / `verify:store-boundaries`: groen (nieuwe modules commentaarvrij).
- Gerichte planning-checks groen: check-recovery-worker, check-site-host-preferences, check-download-stats, check-recovery-delta, check-recovery-web-claim-order, check-recovery-web-hold, check-recovery-lock-refusal, check-recovery-content, check-recovery-integrity, check-save-worker, check-ifcx-herstel, check-app-quit, check-app-quit-lifecycle, check-bewaakte-opslag, check-actual-autosave, check-first-start, check-site-storage, check-tabblad-schijfversie, check-ifc-document-save, check-recorded-dates-library, check-work-rule-library, check-custom-task-types, check-xer-source-archive-chain.
- MCP-cases groen: cases-activity, cases-batch, cases-doc-file.
- CI vult de rest aan.
