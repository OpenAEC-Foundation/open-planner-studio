# #1326 T8 V3 — generieke worker-transport voor foreignScanRunner + ifcSaveWorker

Branch: `chore/1326-t8v3-worker` (vanaf `origin/chore/1326-architectuur-entropy`).
Scan: `scan-ifc-laag.md` sectie 11 ([BEVESTIGD]); design: `t8-ifc-tokenizer-design.md` (branch `chore/1326-t8-ifc-design`) voorstel V7 — het gedeelde runner-skelet; de worker/fallback-grens zelf is ontwerp en blijft per-runner.

## Wat

De twee quasi-identieke worker-runners in de IFC-laag delen nu één generieke transport:

- **Nieuw:** `src/services/workerTransport.ts` — `createWorkerTransport<TReq, TRes>(options)` met `ask(body, fits, { limitMs, stop })`, `interrupt(error)` en `close()`. De transport handelt af: de `started`-handshake, de start-timeout vs. per-verzoek rekentijd (`arm`), message-id-correlatie, `onerror`/`onmessageerror`, een `postMessage` die gooit, `terminate` + weghalen van de luisteraars in `close()`, en een `AbortSignal` per verzoek. Foutklassen, foutteksten en de "contentfout op de draad"-mapping komen via `hooks` van de aanroeper; het verzoeknummer is injecteerbaar (`nextId`).
- **`src/services/ifc/foreign/foreignScanRunner.ts`** — `withScanWorker` is nu een dunne protocol-adapter: eigen request/response-types, `ScanWorkerUnavailable`/`ForeignScanFailure`, de `session`-fits (`outcome`/`opened`/`step`) en de fallback. `listenWhileIdle: true`: de luisteraars blijven staan tot `close()`, zoals in de originele runner.
- **`src/services/ifc/saveWorker/ifcSaveWorker.ts`** — `createIfcSaveWorker` gebruikt dezelfde transport per worker; de levensloop (lazige worker, seriële queue via `createSerialQueue` uit `src/services/asyncUtil.ts` — overgenomen uit de merge met main, waar de handgeschreven `tail`-queue werd vervangen — `workerOnly`, `unavailable`, `dispose`) blijft lokaal. De luisteraars hangen per verzoek (`listenWhileIdle` uit, zoals origineel: tussen twee verzoeken is er geen luisteraar), en `nextId` loopt door over alle workers heen (check-save-worker controleert oplopende nummers over workers).

## Waarom

Het transport-skelet (start/timeout/message-id/terminate) stond twee keer in de IFC-laag (~192 regels: `withScanWorker` 87-160 en de `ask`/luisteraars van `ifcSaveWorker` 43-160). Na de refactor staat het één keer; de runners leveren alleen hun protocol, foutklassen en fallback.

## Publieke API — ongewijzigd

- `foreignScanRunner.ts`: `ForeignScanWorker`, `ForeignScanRunOptions`, `FOREIGN_SCAN_START_TIMEOUT_MS`, `ForeignScanFailure`, `withScanWorker`, `runForeignScan` — export-namen, signatures en foutteksten identiek; `ScanWorkerUnavailable` blijft module-privé.
- `ifcSaveWorker.ts`: `IfcSaveWorkerPort`, `IFC_SAVE_START_TIMEOUT_MS`, `ifcSaveTimeoutMs`, `IfcSaveWorkerOptions`, `IfcSaveWorker`, `defaultCreateIfcSaveWorker`, `createIfcSaveWorker` — identiek; `IfcSaveWorkerNotStarted` blijft module-privé, `IfcSaveWorkerError` (met `reason`/`code` en messages) ongewijzigd in `ifcSaveWorkerError.ts`.
- Geen callers gemigreerd: `targetForeignScan.ts`, `foreignScan.ts`, `ifcBytesRoute.ts`, `prepareIfcOutput.ts`, `ifcForeignGuard.ts`, `appStore.ts`, `fileSlice.ts`, `fileAutoSave.ts` zijn onaangeroerd; `tests/planning/fakeScanWorker.ts`, `inProcessSaveWorker.ts` en de check-importers compileerden zonder Änderung.

## Regelcount (antes → after)

| bestand | antes | after |
|---|---|---|
| `foreignScanRunner.ts` | 167 | 118 |
| `ifcSaveWorker.ts` | 181 | 152 |
| `workerTransport.ts` (nieuw, generiek) | — | 159 |
| **totaal** | **348** | **429** |

De runners krimpen 348 → 270 (−78); het gedupliceerde skelet (~192 regels) is vervangen door één implementatie van ~95 regels in de transport (plus ~64 regels gedeelde type-surface: `WorkerPort`, `WorkerWireResponse`, `WorkerRequestBody`, hooks/options).

## Checks (lokaal, deze branch)

Uitvoeringshost: `aia09-mp50`. Zware checks (o.a. `npm run typecheck`) draaiden via de gedeelde lock `/tmp/ops-zwaar.lock`, één tegelijk; de lichte planning-checks direct.

- `npm run typecheck`: 0 errors (app + tests).
- `npm run lint:fast`: 0 bevindingen.
- `npm run verify:comments` / `verify:cycles` / `verify:conventions` / `verify:store-boundaries`: OK (workerTransport importeert niets; geen nieuwe commentaarregels — de nieuwe module bevat geen commentaar).
- Planning-checks (elke los gedraaid, allemaal GROEN): `check-ifc-foreign-target`, `check-ifc-foreign-open`, `check-ifc-source-slots`, `check-ifc-document-save`, `check-ifc-source-slot-write`, `check-ifcx-meting`, `check-save-worker`, `check-ifc-own-file-replace`, `check-tabblad-schijfversie`, `check-bewaakte-opslag`, `check-ifcx-app`, `check-ifcx-herstel`.

Baseline vóór de ingreep was voor dezelfde checks eveneens GROEN.

## Obstakels

- `check-save-worker` controleert dat verzoeknummers over workers heen doorlopen; de eerste versie van de transport had een per-worker teller — opgelost met de injecteerbare `nextId`.
- De zware checks draaiden op `aia09-mp50`; vanaf nu gaat dat altijd via de gedeelde lock `/tmp/ops-zwaar.lock` (nooit een privé-lock).
