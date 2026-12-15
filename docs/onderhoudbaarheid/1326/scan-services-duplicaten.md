# Scan src/services/ — parallelle implementaties (duplicaten over submappen)

**Scope:** `src/services/` — 353 bestanden, 333 TypeScript-bestanden, ~74.407 regels (exclusief .ttf/.wasm/.md/.txt).
**Methode:** grep-zoekcules op functienaam (`export (async )?(function|const) NAAM`) en keyword-clusters (sha256, JSON.parse/stringify, queue/lock/throttle/debounce, picker/dialog, DOMParser, atomic/rename/tmp, toast/notify, Error-klassen, console.*/log, retry/backoff), plus een cross-file shingle-scan (genormaliseerde 4–6-regelblokken) over alle .ts-bestanden om duplicatie te vinden die geen gedeelde naam heeft. Elke bevinding is geverifieerd door de code te lezen; locaties zijn `pad:regel`.
**Branch:** `chore/1326-architectuur-entropy` (worktree 1326). Read-only scan; dit rapport is het enige bestand dat is aangemaakt.

Ernst: **hoog** = risico op afwijkend gedrag / dataverlies bij wijziging op één plek; **midden** = onderhoudsfrictie, bugs bij drift; **laag** = cosmetisch.

---

## 1. sha256 / hash wrappers

### 1a. SHA-256: één canonieke implementatie, maar met een verwarende tweede "hash"-familie — [BEVESTIGD]
- **Canoniek:** `src/services/xerSourceArchive.ts:426` `sha256Hex()` (WeakMap-cache), `:434` `precomputeSha256()` (WebCrypto `subtle.digest('SHA-256')` met portable fallback), `:452` `sha256HexPortable()` (pure-JS SHA-256).
- **Callers (17 bestanden in `src/`):** o.a. `formatRegistry.ts:4,136`, `fileAccess/knownTargetContent.ts:1,19`, `fileAccess/foreignSourceTarget.ts:4,34-35`, `fileAccess/replaceRecords.ts:14,160`, `fileAccess/ownFileReplace.ts:299-307`, `recovery/recoveryDelta.ts:35,50`, `mcp/tools/fileTools.ts:231-233`. Goed: iedereen gebruikt deze.
- **Buiten services:** `src/extensions/extensionService.ts:169` doet zelf `crypto.subtle.digest('SHA-256', ...)` — overwegen om `precomputeSha256` te hergebruiken (scheelt de fallback-logica).
- **Verwarring [VERMOED]:** `src/services/library/libraryOps.ts:228` `computeCalendarHash()` en `:243` `computeResourceHash()` zijn géén SHA-256 maar `JSON.stringify(fields.map(diffKey))` (`hashFields`, `:225-227`) — zelfde naam "hash", ander doel (diff-stamp, niet content-adres). Risico: iemand verwacht crypto-sterkte. **Voorstel:** hernoem naar `calendarDiffStamp`/`resourceDiffStamp` of documenteer het verschil; canoniek voor content-hash blijft `xerSourceArchive.ts`.

## 2. JSON parse / serialize

### 2a. Geen gedeelde safe-JSON wrapper; `JSON.parse` ~90× direct — [BEVESTIGD]
- Top-callsites: `ifc/ifcReader.ts` (15×, o.a. `:638` met `new TextDecoder('utf-8',{fatal:true})` ervoor), `mcp/requestHandler.ts` (9×, o.a. `:108,130,227,234,248,260,267,275,285` — JSON-RPC body parsing incl. `try/catch` rond `:234`), `ifc/ifcPsets.ts` (4×), `ifc/foreign/lossCheck.ts` (3× + 11× `JSON.stringify`), `recovery/recoveryStore.ts` (2× parse, 10× stringify), `mcp/siteAppTools.ts`, `xmlInterchange.ts`, `xmlDayMeasure.ts`.
- Serialize-helpers per domein: `fileAccess/replaceRecords.ts:66` `serializeReplaceRecord`, `recovery/recoverySnapshotInput.ts:34,56`, `ifc/foreign/stepValue.ts:79`, `ifc/ifcx/projection.ts:256`, `mcp/discoveryContract.ts:105` — allemaal `JSON.stringify` met eigen shape.
- **Ernst: midden.** **Voorstel:** één `src/services/jsonIo.ts` (of in `utils/`) met `safeParseJson<T>(raw): T | undefined` en `readJsonStorage(storage, key, cap?)` (zie ook cluster 11); requestHandler kan dan zijn 9 parse-sites reduceren tot 1 helper met id-extractie.

## 3. Async queue / lock / serialisatie — vier parallelle mechanismen — [BEVESTIGD]
- **3a. Serial queue met prioriteit (canoniek voor projectbestanden):** `fileAccess/writeCoordinator.ts` — `enqueue()` `:198-217`, `runProjectFileWrite` `:163`, `runAutoSaveTickWrite` `:175`, `runYieldingProjectFileWrite` `:190`, `closeProjectFileWrites` `:152`. Callers: 9 bestanden.
- **3b. In-flight tick-queue:** `recovery/recoveryTickQueue.ts:1-18` `createRecoveryTickQueue` — eigen "lopend + pending" loop, zelfde semantiek als een vereenvoudigde writeCoordinator. Callers: 2 bestanden.
- **3c. Promise-chain serialisatie:** `library/libraryStore.ts:58-63` (`let lastSave` + `lastSave.then(run, run)`); comparable pattern in `recovery/recoveryStore.ts:1039` `writeRound` en `:1012`; `stats/downloadStats.ts:155-166` `inflight` Map voor dedup van fetches.
- **Ernst: midden** (3b/3c werken, maar vier verschillende "één-keer-tegelijk"-idiomen). **Voorstel:** extraheer een generieke `createSerialQueue()` / `createInFlightKeyed()` in `src/services/` (bv. `asyncUtil.ts`) en laat 3b/3c daarop draaien; writeCoordinator blijftgespecialiseerd (prioriteit + abort) maar kan de tail-logica delen.
- **Throttle/debounce/rateLimit:** geen exports gevonden — cluster niet van toepassing binnen services.

## 4. File picker / dialog wrappers

### 4a. Canonieke dialog-laag bestaat, maar met een gedupliceerde `<input type=file>`-fallback — [BEVESTIGD]
- **Canoniek:** `fileAccess/index.ts:93` `openFileDialog`, `:136-155` `saveDataDialog`/`saveFileDialog`/`saveBytesDialog`/`saveNewBytesDialog`, `:167,172` `pickSaveTarget`/`pickSavePath`, `:177` `saveDataToPath`; backends `tauriBackend.ts`, `webBackend.ts`, `tauriOpenPath.ts`, `siteBackend.ts`; filters via `formatRegistry.ts:171` `openDialogFilters`.
- **Duplicaat [BEVESTIGD]:** `fileAccess/dependentFolder.ts:27-38` `pickFilesViaInput()` bouwt zelf een `document.createElement('input')` met `cancel`-listener; `fileAccess/webBackend.ts:67-79` `openViaInput()` doet exact hetzelfde (ander accept/multiple). **Voorstel:** één gedeelde `pickFilesViaInput(opts: {multiple?, accept})` in `webBackend.ts` (of `fileAccess/inputPicker.ts`), importeerbaar door `dependentFolder.ts`.
- **Gerelateerd:** `isAbort()` gekopieerd: `dependentFolder.ts:23-25` vs `webBackend.ts:14-16` [BEVESTIGD, laag]. Voorstel: in `utils/` (bv. `utils/abort.ts`).

## 5. XML / DOM parsers

### 5a. `DOMParser` + parsererror-check op twee plekken, geen gedeelde helper — [BEVESTIGD]
- `p6/p6xmlReader.ts:361-366` `parseP6XmlDocument()` en `msproject/mspdiReader.ts:235-240` `readMSPDI()` doen beide `new DOMParser().parseFromString(content, 'application/xml')` + `getElementsByTagName('parsererror')`.
- Wel gedeeld: element-helpers in `src/services/xmlDom.ts:1-43` (`descendantText`, `directChildText`, `childElements`, `toInt`, `toFloat`), geïmporteerd door `p6xmlReader.ts`, `mspdiReader.ts`, `mspdiImportLoss.ts`.
- **Ernst: laag-midden** (error-afhandeling kan afwijken). **Voorstel:** voeg `parseXmlDocument(content: string): Element` (met parsererror→`P6XmlImportError`-achtig generiek error) toe aan `xmlDom.ts`; beide readers delegeren.
- **5b. escapeXml in drie varianten [BEVESTIGD]:** `xmlInterchange.ts:7-14` `escapeXml` (5 entities), `xlsx/xmlText.ts:23-33` `escapeXmlText`/`escapeXmlAttr` (text vs attr gesplitst), `pdf/svgDraw2d.ts:410-413` inline `esc`/`escAttr` (alleen & < >). **Voorstel:** canoniek in `xmlInterchange.ts` (of `xmlDom.ts`): `escapeXmlText` + `escapeXmlAttr = escapeXmlText + quotes`; svgDraw2d importeert in plaats van inline kopie. Let op: `escapeXml` escaped ook quotes — semantisch ander doel dan `escapeXmlText`; maak expliciet welke waar hoort.
- **5c. xlsx parse't XML met regex** (`xlsx/readXlsxSheet.ts:114,243`) in plaats van DOMParser — bewust (zip-entries), maar is een derde parse-strategie in de codebase. [VERMOED] geen actie nodig, wel documenteren.

## 6. Atomic write helpers

### 6a. Drie write-strategieën voor "bestand op schijf" — [BEVESTIGD]
- **Canoniek (app-eigen bestanden):** `fileAccess/atomicWrite.ts:23` `writeTextFileAtomic`, `:34` `writeBytesFileAtomic` (tmp + rename + cleanup), `:86-130` `replaceUserFile` (symlink/nlink-veilig, createNew + rename met fallback), `:185-228` `writeNewUserBytes` (via `placeFileExclusive`), wrappers `:238-247` `writeUserFileTauri`/`writeNewUserBytesTauri`.
- **recovery** hergebruikt netjes: `recovery/recoveryStore.ts:12` importeert `writeBytesFileAtomic, writeTextFileAtomic`; gebruikt op `:448,455,459,491,657`. `library/libraryStore.ts:5` gebruikt `writeTextFileAtomic` (`:51-56`). Goed.
- **mcp schrijft NIET-atomisch naar externe paden:** `mcp/tools/fileTools.ts:184` `writeTextFile` in de `McpFileFs`-interface; de non-atomiciteit is expliciet gedocumenteerd in de headercomment `:14-18` ("check-dan-schrijf … acceptabel voor single-user-desktop"). Alleen `writeNewUserBytes` (`:235-240`) is atomisch via `writeNewUserBytesTauri`.
- **Ernst: midden** (bewust bij mcp, maar drie idiomen). **Voorstel:** documenteer in `atomicWrite.ts` welke strategie waar hoort; overweeg `writeNewUserBytesTauri` als default voor mcp-export naar `$HOME`.
- **6b. dirname-logica gedupliceerd [BEVESTIGD]:** `fileAccess/atomicWrite.ts:59-62` `userFileDir()` (windows/unix-aware `lastIndexOf`) vs `mcp/tools/fileTools.ts:237,242` inline `p.replace(/\\/g,'/').replace(/\/[^/]*$/,'')`. `utils/filePath.ts` heeft `basename` maar géén `dirname`. **Voorstel:** voeg `dirname()` toe aan `utils/filePath.ts`; `userFileDir` en fileTools delegeren.

## 7. Notification / toast helpers

### 7a. Binnen services: format-notices + error→i18n-key; UI-toast zit buiten services — [BEVESTIGD]
- `formatNotice.ts:4,17` (`formatNoticeKindFor`, `formatNoticeToShow`) + `formatNoticeKinds.ts:1-20`; enige caller: `src/state/slices/fileSlice.ts:1229`.
- Error→melding: `formatRegistry.ts:221` `importErrorMessageKey(err)` (map error-name/code → i18n-sleutel; caller `fileSlice.ts`).
- Daarnaast eigen err→string helpers: `fileAccess/siteHost.ts:167-173` `siteErrorMessage` (kijkt naar `.message` op non-Error objects), `feedback/feedbackService.ts:166-168` `errorDetail` — beide varianten van hetzelfde `instanceof Error ? … : String()`-patroon (zie cluster 8).
- De eigenlijke toast-UI staat in `src/components/layout/NotificationHost.tsx` (+`toastPlacement.ts`) — buiten scan-scope, maar services levert géén generieke `notify(kind, text)`; elke consumer bouwt eigen state. **Ernst: laag.** **Voorstel:** één `services/notify.ts` met `notifyNotice(kind, i18nKey, params?)` die fileSlice en mcp-fouten doorstuurt naar NotificationHost.

## 8. Error classes / wrapping — patroon ~30× wiederholt — [BEVESTIGD]
- **8a. `err instanceof Error ? err.message : String(err)` staat los gekopieerd in ~30 locaties**, o.a.: `fileAccess/fileIdentity.ts:21`, `fileAccess/tauriBackend.ts:114` (in `ReadAfterSettleError`-constructor), `fileAccess/ownFileReplace.ts:173`, `recovery/recoveryStore.ts:585`, `recovery/recoverySnapshot.worker.ts:12`, `ifc/ifcReader.ts:442,663,735`, `ifc/foreign/foreignScanRunner.ts:128`, `ifc/foreign/foreignScanHandler.ts:27`, `ifc/saveWorker/ifcSaveWorker.ts:99`, `mcp/tools/fileTools.ts:479,504,620,703,714,732,750`, `mcp/tools/externalLinkTools.ts:52,83`, `mcp/tools/batchTool.ts:201`, `mcp/tools/runtime.ts:157,183`, `mcp/server.ts:152`, `mcp/requestHandler.ts:289`, `updater/updaterService.ts:67,133`, `guideTools.ts:80`.
- Slechts één genomineerde helper: `ifc/ifcx/ifcxWriter.ts:18` `messageOf(error)` — lokaal, niet geëxporteerd.
- **8b. ~30 domein-Error-klassen**, elk met eigen `constructor { super(…); this.name = … }`: o.a. `mpp/errors.ts:3`, `mpp/cfb.ts:3`, `p6/p6xmlErrors.ts:3`, `xer/xerTables.ts:24`, `zip/zipReader.ts:8,17`, `ifc/ifcErrors.ts:9,20`, `ifc/foreign/stepScanner.ts:470`, `ifc/ifcx/ifcxErrors.ts:10,25`, `recovery/recoveryStore.ts:683`, `recovery/recoveryManifest.ts:12`, `fileAccess/atomicWrite.ts:72`, `fileAccess/byteWrite.ts:1`, `mcp/fileScopeError.ts:1`, `mcp/fileTextError.ts:1`, `mcp/tools/runtime.ts:83`, `fetchWithTimeout.ts:1`, `leveling/backgroundLeveling.ts:8`. Constructoren herhalen het cause-string-patroon (`tauriBackend.ts:112-115`, `atomicWrite.ts:72-76`).
- **Ernst: midden** (elk werkt, maar err→text en name-setting kan driften; bv. `siteErrorMessage` behandelt non-Error `.message` wél, de rest niet). **Voorstel:** `src/utils/errors.ts` uitbreiden met `export function errorText(err: unknown): string` (incl. non-Error `.message` case) en optioneel `export class ServiceError extends Error { constructor(name, cause?) }`; alle 30+ klassen delegeren; alle 30 inline expressies vervangen door `errorText(...)`.

## 9. Logging — twee ringbuffers + 70 losse console-calls — [BEVESTIGD]
- **9a. Twee parallelle ring-buffer loggers:** `debug/appLog.ts:58-118` `appLog` (MAX_ENTRIES=500, subscribe/notify/snapshot/clear, console monkey-patch in `init()` `:75-100`, window error/unhandledrejection hooks) vs `mcp/activityLog.ts:1-53` (`record`, `getEntries`, `subscribe`, `clear`, zelfde MAX_ENTRIES=500, zelfde `notify()`-met-`buffer.slice()`-patroon — shingle-scan confirms: `appLog.ts:17-18,54` == `activityLog.ts:16-17,32`). Callers: appLog 17 bestanden, activityLog 4.
- **9b. onsamenhangend gebruik [VERMOED]:** in `src/services` staan **70 `console.(log|warn|error|info|debug)`-calls** maar slechts **2 `appLog.emit`-calls** (`atomicWrite.ts` uses `appLog.emit('event', …)`); 3 bestanden importeren appLog. De console-patch vangt ze wel op, maar expliciete kanaalnamen ontbreken.
- **Ernst: midden.** **Voorstel:** extraheer de ring-buffer (`createRingLog<T>(cap)`) in `debug/ringLog.ts`; appLog en activityLog worden dunne specialisaties; spreek af: services loggen via `appLog.emit(level, channel, …)`, console.* alleen in appLog zelf.

## 10. Retry / timeout / abort — vier hand-rolled mechanismen — [VERMOED]
- **10a. retry-with-delay loop #1:** `fileAccess/siteHostSettings.ts:10-12` (`RETRY_DELAY_MS=30_000`, `MAX_RETRIES=10`), loop `:79-114` en `:250-257` met `deps.setTimer`.
- **10b. retry-with-delay loop #2:** `recovery/recoveryStore.ts:733` `CLAIM_RETRY_MS=150`, lokale `delay()` `:751` (`new Promise(r => setTimeout(r, ms))`), loops `:765,:808`.
- **10c. abort-race:** `feedback/feedbackService.ts:169-182` `raceAbort` (eigen DOMException-AbortError) + `:236` fetch met eigen `AbortController`.
- **10d. timeout-fetch:** `fetchWithTimeout.ts:9-24` `fetchWithTimeout`/`fetchWithIdleTimeout` + `run()` `:53-77` (AbortController + `Promise.race`); enig shared fetch-wrapper (callers: `src/extensions/extensionService.ts` e.a.). Daartegenover: raw `fetch(` zonder timeout in `updater/releaseInfo.ts:140`, `pdf/fontLoader.ts:15`, `pdf/hbSubset.ts:31`, `fileAccess/fakeSiteHost.ts:166,170`, `feedback/feedbackService.ts:236` (deze heeft wel eigen abort).
- **Ernst: midden.** **Voorstel:** één `src/services/asyncRetry.ts` met `delay(ms)`, `withRetry(fn, {retries, delayMs, shouldRetry})`, `withTimeout(promise, ms, ErrorType)`; 10a/10b/10c delegeren; beslis bewust welke fetches `fetchWithTimeout` moeten gebruiken.

## 11. localStorage-stores — zelfde guard/parse-patroon 4× — [BEVESTIGD]
- `schedulingProfiles/profileStore.ts:15-21` `defaultStorage()` (`try { typeof localStorage === 'undefined' … }`), load/save met `MAX_STORED_PROFILES_LENGTH = 256*1024` cap (`:11`) en sanitize; `taskTypes/personalTaskTypes.ts:32-44` (cache + listeners + `noteSiteHostSettingChanged`); `stats/downloadStats.ts:110-117` `defaultStorage()` + `readCachedStats` (`:119-134`); `fileAccess/siteHostSettings.ts:375-380` `browserStorage()`; `fileAccess/recentFiles.ts:41-56` legacy-migratie van localStorage naar IDB.
- **Ernst: laag-midden.** **Voorstel:** één `readJsonStorage(storage, key, {maxChars})` + `writeJsonStorage` helper (bv. in `utils/settingsStore.ts` — die bestaat al, check hergebruik) in plaats van 4× `typeof localStorage === 'undefined'`-guards.

## 12. fileAccess vs recovery vs mcp — gedeelde file-semantiek over submappen — [BEVESTIGD]
- **12a. Ref- identiteit dubbel:** `fileAccess/index.ts:42-47` `sameFileRef` (sync, string/handle/site) vs `fileAccess/recentFiles.ts:26-36` `sameRef` (async, `handle.isSameEntry`) — zelfde semantiek, twee implementaties. **Voorstel:** één async `sameFileRef` in index.ts; recentFiles delegeret.
- **12b. Manifest/doc-shape drie keer:** `recovery/recoveryStore.ts:19-31` `RecoveryDocContent` vs `:53-65` `RecoveryDocMetadata` (identieke velden — shingle-scan: 15 blokken duplicated binnen dit bestand) vs `recovery/recoveryPaths.ts:66-80` `RecoveryManifestDoc`. **Voorstel:** één `RecoveryDocRecord` in `recoveryPaths.ts`, de rest type-aliassen.
- **12c. IDB-toegang drie idiomen:** `library/libraryStore.ts:15-44` hand-rolled `loadWeb`/`saveWeb` (tx + onsuccess/onerror wrappers) vs `utils/idb.ts` `idbGet/idbPut/openDb` (gebruikt door `recentFiles.ts`) vs `recovery/recoveryStore.ts:721,915,986,1123-1132,1208` direct `openDbStores` + `tx.objectStore(...)`. [VERMOED] **Voorstel:** libraryStore op `idbGet/idbPut` (met keyPath 'key'), recovery mag direct blijven (meerdere stores).
- **12d. Path scope:** alleen mcp heeft lexicale scope-guard: `mcp/tools/fileTools.ts:297` `normalizeAbsolutePath`, `:344-345` check tegen home; `fileAccess` vertrouwt op Tauri-capability + `isForbiddenPathError` (`atomicWrite.ts:78`). Bewust verschieden — geen actie, wel kruislings documenteren.
- **12e. Write-coördinatie:** mcp file-tools omzeilen `writeCoordinator` (eigen `runProjectFileWrite`-callers: 4 bestanden; mcp gebruikt `claimProjectFileWrite`/`whenProjectFileWritesIdle` via fileTools — controleer bij refactor dat MCP-sch writes in de rij blijven).

## 13. Overige cross-submap duplicaten (shingle-scan)

- **13a. `isPlainObject` 5× lokaal gekopieerd [BEVESTIGD]:** `ifc/ifcx/ifcxReader.ts:57`, `ifc/ifcx/schemaCheck.ts:13`, `ifc/ifcx/selfCheck.ts:4`, `ifc/ifcx/fieldTable.ts:138`, `mcp/schemaValidate.ts:46` — terwijl `src/utils/guards.ts:1` al `isRecord()` exporteert. **Voorstel:** alle 5 vervangen door `isRecord`.
- **13b. SequenceType↔afkorting tabellen 6× [BEVESTIGD]:** `p6/p6xmlReader.ts:139-146` (PR_FS…) + `:146` SEQUENCE_TYPE_BY_P6, `xer/xerReader.ts:421-428` (PR_FS/FS… mapping met `source`), `csv/csvReader.ts:157-161` (`'FS': 'FINISH_START'`), `csv/csvWriter.ts:22-29` `sequenceTypeToAbbrev`, `ifc/ifcReader.ts:1026-1033` `parseSequenceType`, `msproject/mspdiReader.ts:215` `SEQUENCE_TYPE_BY_MSP_CODE` (numeriek), `mcp/tools/sequenceFields.ts:6-11` SEQ_TYPE_ALIASES + `:32-40` `seqAbbrev`. **Voorstel:** één module (bv. `src/types/sequence.ts` of `services/sequenceTypeMap.ts`) met `SEQ_ABBR: Record<SequenceType,'FS'|…>`, `seqTypeFromAbbr(abbr|PR_xx)`, `seqAbbrev()`; csv/mcp/p6/xer delegeren.
- **13c. Lag-parsers 2× met verschillende suffix-sets [VERMOED]:** `utils/lagFormat.ts:31-56` `parseLagInput` (`LAG_UNIT_SUFFIXES = 'ed|eu|eh|e%|d|u|h|%'`, lowercase, units→lagMinutes/lagUnit) vs `mcp/tools/sequenceFields.ts:57-58,71-103` `LAG_STRING_RE`/`LAG_PERCENT_RE` + `parseLag` (eigen regex, `d|dag|dagen|day|days|wd`, geen hour-units). Zelfde domein (lag string→Sequence), ander resultaat. **Voorstel:** mcp `parseLag` door `parseLagInput` + conversie, of documenteer expres het verschil (MCP-API accepteert geen `u/h`).
- **13d. CalendarEngine-caches 4-5 varianten [BEVESTIGD]:** `xer/xerReader.ts:611-613` `calendarEngines` Map, `p6/p6xmlReader.ts:1045` `boundaryEngines` + `:1075-1082` `engineForTask` (twee caches in één file), `msproject/mspdiReader.ts:608-615`, `msproject/mspdiWriter.ts:596-603` — shingle-scan: identieke 6-regelblokken in de drie laatstgenoemden. **Voorstel:** één `createCalendarEngineCache(calendars, resolve)` (bv. in `utils/effectiveWorkTime.ts` next to `calendarForEngine`, `:199`) geretourneerd als `engineFor(calendarId)`.
- **13e. Default project-header 3× [VERMOED]:** `calendarId: 'cal-default', createdAt: new Date().toISOString(), …` in `csv/csvReader.ts:429-431`, `mpp/mppReader.ts:586-588`, `p6/p6xmlReader.ts:1203-1205`. **Voorstel:** één `defaultProjectHeader()`.
- **13f. Stream-chunks concat 2× [VERMOED, laag]:** `fetchWithTimeout.ts:33-41` `readBodyBytes` vs `zip/zipWriter.ts:29-35` (zelfde reader-loop + concat). **Voorstel:** gedeelde `readAllChunks(reader)`.
- **13g. MCP tool-def boilerplate** (`kind:'mutate', batchable:true, annotations:{...WRITE_ANNOTATIONS}, inputSchema:{type:'object',…}`) 4× in `mcp/tools/calendarResourceTools.ts:1170,1339,1566,1683` en identiek in `baselineTools.ts:302`, `resourceTools.ts:442`, `taskTools.ts:506`, `dependencyTools.ts:294` — [BEVESTIGD, midden] **Voorstel:** `makeMutateTool(name, schema, handler)`-factory in `mcp/tools/helpers.ts` (dat bestand heeft al `okDirect`/`parsedBatchStep`).

## 14. Bestanden >1000 regels — interne duplicatie (schatting via 4-regel shingle-scan)

| Bestand | Regels | Geschatte interne duplicatie |
|---|---|---|
| `ifc/ifcReader.ts` | 3083 | ~2,8% (86 regels; o.a. `catch {}`-blokken `:1850,1982,2124,2992,3078`, dubbel kalender-blok `:2378,2392`) |
| `ifc/foreign/lossCheck.ts` | 2922 | ~0,8% (22 regels) — groot maar intern consistent |
| `print/printPreview.ts` | 2129 | ~3,6% (76 regels; herhaalde `d2d.*`-blokken `:1672,1764,1777,2124`) |
| `mcp/tools/calendarResourceTools.ts` | 1791 | ~4,1% (73 regels; 4× tool-def blok, zie 13g) |
| `ifc/foreign/mergeWriter.ts` | 1756 | ~0,2% |
| `ifc/ifcWriter.ts` | 1581 | ~0,4% (7 regels) |
| `xerSourceArchive.ts` | 1441 | ~0,6% — o.a. SHA-256 portable implementatie (nodig, maar zie 1a) |
| `recovery/recoveryStore.ts` | 1300 | ~3,5% (45 regels; interface-duplicatie zie 12b) + 15 shingle-duplicaten |
| `p6/p6xmlReader.ts` | 1254 | ~0,5% + engine-cache dup (13d) + header dup (13e) |
| `xer/xerReader.ts` | 1210 | ~0% |
| `msproject/mspdiReader.ts` | 1095 | ~1,3% (14 regels; engine-cache dup 13d) |
| `mcp/tools/readTools.ts` | 1081 | ~8,1% (88 regels; row-builders `:247,335` en paging `:357,636` dubbel) |
| `mpp/mppReader.ts` | 1076 | ~3,3% (36 regels; header dup 13e) |
| `mcp/tools/taskTools.ts` | 947 | ~8,1% (77 regels — hoogste duplicatiegraad) |
| `xer/xerCalendarData.ts` | 876 | ~6,5% (57 regels) |
| `mcp/tools/fileTools.ts` | 872 | ~3,4% (30 regels) |
| `xer/xerWriter.ts` | 858 | ~0% |

Aanvullend: `mcp/tools/readTools.ts:247-249` vs `:335-337` bouwen identieke task-rows; `csv/csvWriter.ts:26` vs `mcp/tools/sequenceFields.ts:37` zelfde `'START_FINISH'→'SF'` (zie 13b).

---

## Samenvatting

- 13 clusters met parallelle semantiek gevonden; 9 [BEVESTIGD] met concrete pad:regel-bewijzen, rest [VERMOED].
- Grootste winst: één `errorText()` (30+ inline kopieën), `isRecord` ipv 5× `isPlainObject`, één sequence-type-map (6 kopieën), `dirname()` in `utils/filePath.ts` (vs inline in mcp), `parseXmlDocument` in `xmlDom.ts`, ring-log extractie voor appLog/activityLog.
- Hash: `xerSourceArchive.ts` is canoniek voor SHA-256 (17 callers); `libraryOps` "hashes" zijn diff-stamps — hernoemen om verwarring te voorkomen.
- Schrijven: fileAccess/atomicWrite is canoniek; recovery en library hergebruiken het goed, mcp schrijft bewust non-atomisch (gedocumenteerd in fileTools.ts:14-18) — drie write-idiomen blijven, wel documenteren.
- Queue/serialisatie: 4 idiomen (writeCoordinator, recoveryTickQueue, lastSave-chain, inflight-Map) → één generieke serial-queue stellen.
- fileAccess vs recovery vs mcp: ref-compare dubbel (sameFileRef/sameRef), recovery doc-shape 3×, IDB-toegang 3 idiomen.
- Logging: 70 console-calls vs 2 appLog.emit in services; appLog en activityLog delen een ring-buffer die geëxtraheerd kan worden.
- >1000-regel bestanden: mcp/tools/taskTools.ts (~8,1%) en readTools.ts (~8,1%) hebben de meeste interne duplicatie; readTools row-builders en calendarResourceTools tool-defs (4×) zijn delaaghangende fruit.
- Retry/timeout: 4 hand-rolled mechanismen (siteHostSettings, recoveryStore claim, feedback raceAbort, fetchWithTimeout) → één asyncRetry-module.
- Aanbevolen eerste refactor (laag risico, hoog rendement): `utils/errors.ts` errorText + `isRecord`-vervanging + sequence-type-map + `dirname()` — samen goed voor ~150-200 regels minder duplicaat zonder gedragswijziging.
