---
paths:
  - "src/state/**"
  - "src/engine/scheduler/solveProject.ts"
  - "src/engine/scheduler/recordedDates.ts"
  - "src/components/layout/RecordedDatesNotice.tsx"
  - "src/hooks/useAutoCalcCPM*"
  - "tests/planning/check-document-contract.ts"
  - "tests/planning/check-recorded-dates.ts"
---

<!-- Verplaatst uit CLAUDE.md (2026-09): laadt alleen wanneer Claude een bestand leest dat op `paths` past. Inhoud overgenomen; kruisverwijzingen wijzen naar het betreffende rules-bestand. -->

### State: één Zustand + Immer store, samengesteld uit slices

`src/state/appStoreFactory.ts` bevat de fabriek (`createAppStoreContext`) en `src/state/appStore.ts` de ene gemounte appcontext (die exporteert de fabriek opnieuw). De fabriek is de compositie-root: `create<AppState>()(immer(...))` combineert de slice-creators uit `src/state/slices/` plus de gridtransactieslice. Elke slice is getypeerd als `AppSlice<XSlice>` (zie `slices/types.ts`) tegen de **volledige** `AppState`, zodat cross-slice acties (runCPM, undo/redo, newProject, file-I/O) gewoon de hele Immer-draft muteren. Nieuwe state/acties horen in de passende slice; `slices/types.ts` bevat daarnaast gedeelde type/enum-definities (`ViewState`, `UIState`, …). Domain-types staan in `src/types/`. De renderer leest alleen uit de store.

De gemounte productinterface gebruikt bewust exact één `appStoreContext`; React-componenten blijven
die app-singleton atomisch lezen via `useAppStore(selector)`. Dezelfde compositie-root kan voor
headless code en isolatietests wel onafhankelijke contexten maken met `createAppStoreContext()`.
Ownership is daarbij expliciet:

| oppervlak | eigenaar |
|---|---|
| React UI-selectors en de gemounte productinterface | `useAppStore` / `appStoreContext` |
| documentstate, undo/redo en niet-documentaire state binnen één context | `AppStoreContext.store` |
| undo-coalescing, batchdiepte, MCP-lease en timephased-verliestelling | `AppStoreContext.runtime` |
| batch-, MCP- en extensie-`data.*`-uitvoering | de expliciet meegegeven documentcontext |
| extensie-ribbon/importers/cleanup en notificaties | de expliciet geïnjecteerde app-hostbinding |
| app-lifecycleregistries zoals extensie-instanties, eventbus, PDF-fontproviders en SDK-windowbinding | app-globaal |
| `batchTransaction.ts` en `mcpTransaction.ts` | dunne compatibiliteitsadapters die alleen `appStoreContext` binden |

Core runtimefactories en storegebonden MCP-tools mogen daarom nooit zelf `useAppStore` of
`appStoreContext` importeren. De headless kern (`src/core/`) importeert helemaal geen waarde uit
`appStore.ts`, alleen uit `appStoreFactory.ts`: anders laadt hij de singleton mee. `npm run verify:store-boundaries` bewaakt die grens mechanisch. Een
tweede context is een correct headless/testfundament, geen productbelofte voor multi-window of een
multi-store-Reactinterface.

Multi-document is **single-active**: het actieve document leeft op top-level (project/tasks/sequences/… zoals altijd), zodat alle slices, componenten en de renderer single-document blijven. `documentSlice` bewaart de overige geopende documenten als losse `DocumentPayload`-snapshots en swapt top-level ↔ payload bij `switchDocument`/`newDocument`/`closeDocument`. Per-document: project, kalender, taken/relaties/resources/toewijzingen, selectie, `cpmResult`, `view`, `collapsedTaskIds`, `filePath` (met `fileHandle`/`siteFileId` als opslagdoel, af te leiden via `saveTargetRef`) en `isDirty`. De undo/redo-opslag is geen stapel in iedere payload maar één niet-gepersisteerde sessiechronologie binnen de appcontext (`historyEvents`/`nextHistorySequence`); undo en redo kiezen daaruit het toepasselijke event voor het actieve document of de betreffende gridsurface. Ook de rest van `ui`, `taskClipboard` en de taakgridvoorkeuren is appcontext-globaal en wordt niet met een document geswapt. Er is altijd minstens één document; het laatste sluiten reset naar een leeg document. De document-chrome-UI staat in `src/components/layout/DocumentChrome/`: `DocumentTabBar`, `ProjectRail` en `SwitcherPill` zijn drie instelbare stijlen (`ui.documentChromeStyle` ∈ `'tabs' | 'rail' | 'switcher'`, persistent), plus een `ProjectOverview`-overlay en `CloseDocumentDialog` met 3-weg sluitbevestiging (opslaan/niet opslaan/annuleren); Ctrl/⌘ 1–9 springt naar het n-de document. `openFile`/`openRecentFile` openen in een **nieuw** document tenzij het actieve tabblad nog leeg en ongewijzigd is (`isActivePristine` in `fileSlice/exportImport.ts`); met de flag `ifcForeignContent` gaat een bestand dat al in een tabblad open staat altijd naar dat tabblad; dat tabblad houdt zijn inhoud (`openDocumentFor.ts`, #804, knownbug 1957: Openen, Recent, slepen, de site, het startbestand en `planner_import_schedule`). Regel: de PR voegt geen wachtmoment en geen bestandsaanroep toe aan de openactie (besluit D, review #1121 ronde 6). Na het parsen en de groottecontrole beslist `openTabFor` synchroon, in de stap van het activeren (MCP legt daar ook document-id, driftanker en antwoord vast): welk tabblad heeft dit bestand (desktop: dezelfde letterlijke padtekst, geen `stat`; een link of anders geschreven pad geeft een tweede tabblad, zoals main: knownbug 2063; site: het id; browser: hetzelfde handle-object of een treffer van `startOpenLookup`, dat `isSameEntry` voor elk tabblad met een handle tegelijk start vlak vóór het lezen en de bevestigde paren tabblad-id en handle bijhoudt; niets wacht erop, een late treffer telt niet: knownbug 2062), en welke versie: de hash en grootte van de gelezen bytes (`readVersionOf`, uit `ifcSource`) tegen `knownTargetFingerprint` van dat tabblad, op de site de gelezen versie tegen `siteFileVersion` (aanpak W, besluit eigenaar 23 november 2026). Gelijk: wisselen zonder melding. Ongelijk: wisselen en het versieverschil op het tabblad zetten (`DocumentEntry.changedOnDisk`, sessiegegeven zoals `saveState`: niet in IFC, undo of het herstelmanifest; weg bij `stampSaved` na een eigen opslag of Opslaan als, bij een export over het eigen bestand die `settleFingerprintAfterExport` als dezelfde inhoud bevestigt, bij het uitzetten van de flag (samen met elke `knownTargetFingerprint`), bij `replaceDocumentContent` en met het tabblad). De waarschuwing is een strook bij het actieve tabblad (`ChangedOnDiskNotice`, `changedOnDiskShown`: alleen met de flag), niet in de meldingenlijst. Onbekend (geen versie aan een van beide kanten): een tweede tabblad, zoals main. Een tabblad met dezelfde versie gaat voor een tabblad met een andere. De tabkeuze geldt alleen voor een formaat met opslagdoel (`readFormatForFile(naam).canBeSaveTarget`, ook op de site). Een startbestand (#1091) houdt de toets en herlezing van main (`existingDocument`/`stale` van `openLaunchFiles`, geen Recent bij een wissel) en krijgt alleen bij een bewezen verschil de melding; onbekend wisselt daar zoals main (knownbug 2064). De strook heeft geen knop: de nieuwe versie zie je door het tabblad te sluiten en het bestand opnieuw te openen (een knop wordt een eigen PR op de bestaande sluit- en openroute, besluit van 24 november 2026). De tabkeuze van alle openroutes beslist op de actuele vlag en de uitkomst van de lezing, niet op wat vóór het lezen was vastgelegd; een heropening met bewezen dezelfde versie wist een eerdere strook. Twee kruisende openacties in de browser of via een link kunnen nog twee tabbladen geven (knownbug 2041); "Nieuw" opent de projectwizard (`ProjectInfoDialog` met kalender-presets en faseringssjablonen, via `ui.showNewProjectDialog`) in plaats van een kaal `newProject()`.

Scheduling is **manual, not reactive**: the actual solve — leaf-filter → `CPMSolver` (which owns `CalendarEngine`) → write computed fields (early/late dates, total float, critical-path flag) back onto the tasks — lives in `solveProject()` (`src/engine/scheduler/solveProject.ts`), extracted from `runCPM` in A3/M3 so it has exactly one implementation. The `runCPM` action (`scheduleSlice.ts`) is a thin wrapper: it calls `solveProject` on a `cloneTasksForSolve` clone outside the Immer producer, calculates resource load on those same solved tasks, then atomically writes changed `time` fields and summary `status` back alongside `cpmResult`/`resourceLoadResult` and clears `scheduleStale`. Unchanged tasks keep their references; errors do not write the clone back. It does not re-run on every edit — triggered explicitly by F5, the ribbon **Calculate** button, the menu, and after an IFC load. Editing tasks without calling `runCPM` leaves the schedule stale, so call it after mutating tasks/sequences/calendar. The same `solveProject` also powers the resource-occupancy overview (see *Resourcebibliotheken* below): opening the overview runs it there on a **clone** (`cloneTasksForSolve`) of a stale, non-active document's tasks — ephemeral, no write-back. Is **Automatisch berekenen** aan, dan gebeurt dat efemere doorrekenen nog steeds, en draait `documentSlice`'s `recalculateStaleSleepingDocuments()` er **daarnaast** overheen: die rekent óók op een kloon van de payload-taken en schrijft juist díé kloon terug (no undo snapshot, mirroring `runCPM`'s semantics). Die kloon is geen detail maar de atomiciteitsgarantie — de payload blijft onaangeraakt tot de solve slaagt, zodat een cyclus niets halfs achterlaat. Het actieve document blijft buiten die actie en houdt zijn eigen pad via `useAutoCalcCPM`. Elke solve krijgt zijn opties uitsluitend via `solveOptionsFor`/`solveInputFor` (`src/engine/scheduler/solveInput.ts`): het opgeloste rekenprofiel plus de projectopties — zie `.claude/rules/rekenprofielen.md`.

**Uitleg na F5 (issue #742).** F5, Bereken en de knoppen in de panelen roepen `recalculate` aan: dezelfde `runCPM`, plus `scheduleShift` (sessiestand, geen documentdata) en de melding rechtsonder. Alles wat zelf herrekent (MCP, laden, nivelleren, Automatisch berekenen) blijft `runCPM` aanroepen en meldt niets. De reden komt uit `shiftExplanation.ts`: wat de datums bepaalde staat in het solverspoor `CPMResult.dateDriverByTaskId` (alleen met `traceDateDrivers`, neemt niet deel aan de berekening); bleef de start gelijk, dan vergelijkt hij met de invoer bij de vorige berekening (`previousSolveBasis`, uit de sessiegeschiedenis). Dat geldt ook voor een lopende taak, want haar werkelijke start staat vast (`remainingWorkReason`). Geen enkelvoudige oorzaak ⇒ `unknown`; *Resource* alleen als de werkregel op een kopie van de vorige stand met alleen de toewijzing precies de nieuwe duur oplevert (`durationFollowsAssignments`). Ongedaan maken (`undoScheduleShift`) is bewust geen stap in de geschiedenis: `runCPM` is dat ook niet, en Ctrl+Z na F5 neemt de bewerking terug. Maakte `runCPM` wel een eigen event (datums zoals opgeslagen, urenomzetting), dan herstelt `undoHistoryEvent` precies dat event; `undo()` kiest het nieuwste en dat kan een kolom zijn.

**Datums zoals opgeslagen (issue #63).** Het laden herberekent nog steeds onvoorwaardelijk — die solve ís de detectie — maar de uitkomst kan bewust worden teruggedraaid. Wijkt het rekenresultaat af van wat het bestand vastlegde, dan zet `applyRecordedDatesOnLoad` (`state/documentActivation.ts`) de opgeslagen datums terug via `applyRecordedTimesToTasks` en reconstrueert `cpmResult` uit het bestand (`src/engine/scheduler/recordedDates.ts`), zónder te solven. Mislukt de berekening (een kringverwijzing), dan is er geen telling: een bestand dat in de modus werd opgeslagen komt dan toch in de modus terug, zonder `shifted` (`entersRecordedModeOnOpen`, ADR 0831). `RecordedDatesNotice` meldt alleen de modus; er is geen aanbod-stand meer (eigenaar, 2026-10-17): buiten de modus is `recordedDates` `null`. Drie gevolgen die je moet kennen voor je hier iets aanraakt: (1) `runCPM` pusht in deze situatie wél een undo-snapshot — buiten de modus maakt het alleen nog een eigen stap bij de minutenomzetting van een ouder document die datums verschuift en niet binnen een bewerking loopt (`recordMinuteModelTransition`, ADR 0431). Ongedaan maken van die stap geeft precies de stand die heropenen van het dan opgeslagen bestand geeft: de modus en de omzetting afgerond (`minuteModelPending` uit), taken zonder vastlegging met hun berekende tijden, verzameltaken met vastlegging met hun duur uit het bestand (`spanDuration`, alleen als `recordedFields` het slot `scheduleDuration` noemt; bij `$` de berekende duur, via `recordedModeBase`); de vastlegging leest dezelfde laag als de modus en neemt haar herkomst uit dezelfde regel als heropenen (`conversionRecordedDates` met `recordedDatesSource`: `xer` bij een XER-bronarchief, anders het opgeslagen bronformaat, en `ifc` voor oude IFC-datums). Zo schrijft Ctrl+S daarna een bestand dat in die stand terugkomt, ook via de merge (knownbugs 2905, 2913 en 2914). Dat kan ook via de MCP-verversing vóór een leestool: `ensureFreshSchedule` (`mcp/freshness.ts`) roept `runCPM()` zonder `withinEvent` aan, dus een leestool op een verouderde of nog nooit berekende planning (`cpmResult: null`) met een openstaande omzetting maakt de stap *Omzetting naar minuten*, alleen als `ensureFreshScheduleForRead` echt herrekent (niet bij `datesAsRecorded`, een lopende bewerking of een mislukte berekening met ongewijzigde invoer) en de omzetting datums verschuift; de tussentijdse berekening in `batchTool` (`recomputeMidBatch`) geeft `withinEvent: true` mee en maakt die stap niet. Verder geldt de oude invariant dat `runCPM` geen undo-snapshot pusht; (2) `scheduleStale` mag nooit `true` zijn terwijl `datesAsRecorded` aanstaat, want in de modus staat het bestand op het scherm en niet een berekening — zet de vlag daarom via `markScheduleStale` (`state/transaction.ts`) en nooit rechtstreeks, wat een broncode-check in `check-recorded-dates.ts` afdwingt; (3) `parseDateFromIFC` maakt van een `$`-slot de datum van vandaag, dus "welke datums gaf het bestand écht" komt uit `ImportResult.recordedFields` en niet uit de gelezen taakvelden. Sinds 2026-09-09 (eigenaarsbesluit "elk formaat zoals XER") levert élke lezer een herkomst (`ImportResult.recordedTimesOrigin`): XER, P6 XML, MSPDI, `.mpp` en CSV leveren de bronuitvoer als `recordedTimes` (bak 4: weergave, nooit solverinvoer — `buildRecordedTime` in `recordedDates.ts`, ontbrekende assen ontbreken), `readIFC` onderscheidt een IFC uit een ander pakket (`'ifc'`) van een eigen bestand (`'ifc-own'`, via `IFCAPPLICATION 'OPS'` of een `OPS_`-pset). `applyRecordedDatesOnLoad` zet de modus automatisch aan bij een verse import mét afwijkingen, en bij een heropening van een eigen IFC (`'ifc-own'`/`'xer-archive'`) als `importPristine` ("ongewijzigd sinds import", pset `OPS_ImportProvenance`, documentveld) nog `true` is óf het bestand in de modus is opgeslagen (`OPS_ImportProvenance.SourceFormat`, alleen in de modus geschreven; eigenaar 2026-10-17, "zoals je het achterliet") — elke mutator wist die vlag via `markDocumentEdited` (`state/documentEdited.ts`, de enige plek met `isDirty = true`; broncodescan in `check-recorded-dates.ts` §16), F5 en opslaan niet. Regressie: `check-recorded-times-formats.ts` (lezers + IFC-herkomst), `check-recorded-dates.ts` §7/7B/16, `recorded-dates.spec.ts`. De controle na openen van de merge (`openMergePlanning`, `planning-na-openen`) opent ook het domein als document; in de modus krijgt dat domein wat de lezer uit de geschreven uitvoer haalt: herkomst `'ifc-own'` en per taak de rekenslots buiten `withheldTaskTimeFields` (knownbug 2231, `check-ifc-foreign-opgeslagen-datums.ts`). In de modus toetst de merge zijn eigen uitvoer ook op de slots zelf, tegen de momentopname (het XER-bronarchief heeft bij openen voorrang op de slots, `recordedTimes`, laag 0 van `captureRecordedDates`, en de lezer leidt lege slots af): zie "De toets op de taaktijden" in `tauri-ifc.md`.

**Het documentcontract — lees dit vóór je een veld aan de state toevoegt.** Naast de slices staan er in `src/state/` vijf modules die samen bepalen wat een "document" ís. Ze bestaan omdat deze afspraken eerder ~50× met de hand herhaald werden en dan stilzwijgend uit elkaar liepen:

| module | rol |
|---|---|
| `documentContract.ts` | `DOCUMENT_FIELDS` — één descriptorlijst met per veld: waar het in de live state woont (`get`/`set`), de verse default (`fresh`), de rol in de undo-snapshot (`data` = muteerbare projectdata, `derived` = afgeleid resultaat/scalar, beide per referentie bewaard; `none` = niet in de snapshot), en optioneel een leesmigratie. `capturePayload`/`hydratePayload`/`freshPayload` lopen key-gedreven over die ene lijst, dus capture en hydrate kúnnen niet divergeren. Een nieuw veld in `DocumentPayload` dat de lijst mist geeft een **compile-fout**. |
| `snapshot.ts` | de undo/redo-snapshot als expliciete `Pick<>`-subset van datzelfde contract, gestuurd door de `snapshot`-rol per veld. |
| `transaction.ts` | compatibele re-export (`createStoreRuntime`, `MAX_UNDO`, `markScheduleStale`/`markDateMutation`); het muteer-ritueel zelf zit in `runtime/storeRuntime.ts`: `beginUndoable` legt de vóór-snapshot vast, `finishMutation` roept `markDocumentEdited` (`isDirty`) en bij `stale` `markDateMutation` aan en sluit af via `finishUndoable`, dat het event in de sessiechronologie `historyEvents` zet (geen aparte redo-stapel) — op één plek in plaats van per actie. |
| `ifcSaveInput.ts` | `IFCSaveSource` en `buildWriteIFCInput` wonen in `src/services/documentData.ts` (samen met `documentDataFromImport`, het deel van `payloadFromImport` dat uit het bestand komt), zodat de IFCX-kern ze gebruikt zonder iets uit `src/state/` te importeren (`verify:store-boundaries`); dit bestand exporteert ze opnieuw. `IFCSaveSource`/`IFC_SAVE_KEYS` dragen de round-trip-velden en `ifcSource`; `IFC_DIRTY_KEYS` sluit alleen die bronidentiteit uit. Beide lijsten hebben compile-asserts. De gewone writer-invoer bevat geen bronbytes. `buildWriteIFCInput(src, mode)` en `buildExportIFCInput(src, mode)` eisen `'merge'` of `'planOnly'`; het clonebare veld `writeMode` bewaart de keuze tot de schrijver, zonder de huidige uitvoer te veranderen. De modus is routemetadata en telt niet als planningsverschil. De gedeelde ingang `prepareIfcOutput` handelt de modus af: merge met een vreemd deel gaat door de voorbereiding; planOnly met een vreemd deel of een ontbrekende bron gaat alleen door met een ongebruikt ja op de vraag "alleen de planning" (zie hieronder), anders geweigerd. |
| `defaults.ts` | de `fresh`-fabrieken (`createDefaultProject`/`createDefaultView`) als **bladmodule**: hij importeert niets uit `slices/`. Dat is geen stijlkeuze — stonden ze in hun slice, dan ontstaat de cyclus `projectSlice → transaction → snapshot → documentContract → projectSlice`, die alleen werkt zolang het function *declarations* zijn (hoisting). `npm run verify:cycles` bewaakt dat. |

Voeg je projectdata toe, dan hoort die dus in `DOCUMENT_FIELDS` — anders overleeft hij geen documentwissel, geen undo, geen crashherstel en geen opslaan. `tests/planning/check-document-contract.ts` bewaakt de keten.

**Besluiten in `documentContract.ts`** staan in `docs/adr/`: één lijst en twee compilepoorten (0430), de rollen
`data` en `derived` in de undo-snapshot (0431), weergave, opslagdoel en sessiestand buiten undo (0432), bronnen,
bronkenmerk en eenrichtingsvlaggen buiten undo (0433), een payload laden en normaliseren (0434) en de herstelinvoer
met de payload uit herstel (0435).

**Besluiten in `slices/documentSlice.ts`** staan in `docs/adr/`: het register met het actieve document zonder payload
en een eerste id per context (0470), sessiegegevens per tabblad op `DocumentEntry` (0471), de volgorde van een
documentwissel en `resetDocumentScopedUI` (0472), sluiten (0473), dupliceren met de variantnaam (0474), herstel na een
crash met de gedeelde XER-archieven (0475) en het doorrekenen van slapende documenten (0476).

**De opslagstand** (#804 stap 5, besluit eigenaar 17 november 2026, voor elk document): de statusbalk toont "Opslaan…"
zolang een gevraagde opslag van het document loopt of wacht (`trackSave` in `fileSlice/saveFlow.ts`, van de vraag tot en met het
einde van de hele werkgang, ook na annuleren, weigering of fout weg), daarna "Opgeslagen 14:32" en "Niet opgeslagen"
zodra het weer gewijzigd is. Hij leeft op `DocumentEntry.saveState` (`documentSaveState.ts`), sessie-UI zoals
`pendingWorkRuleSettle`, niet in `DOCUMENT_FIELDS`; `commitSavedDocument` zet de tijd, en een nieuwe inhoud in hetzelfde
tabblad wist hem (zie de inhoudsidentiteit hieronder).

**De identiteit van de inhoud** (fixronde 1 van #1020, `documentSaveState.ts`): een opslag hoort bij de inhoud waarvoor
ze gevraagd werd (`DocumentContentRef`: document-id plus `DocumentEntry.content`), niet bij het tabblad. Alleen
`replaceDocumentContent` laat haar wisselen: een ander project in hetzelfde tabblad (`applyLoadedProject` zonder
bewerking met een ander project-id, dus ook `api.data.loadProject`, openen in het lege tabblad en een voorbeeld),
`newProject` en `createNewProject`. Een lees-wijzig-laad van hetzelfde project houdt haar (en dus ook "Opslaan…"); dan
beslist de bestaande inhoudsvergelijking (`sameIFCSource`) of het document schoon is. `refuseChangedDocumentWrite` toetst
haar vlak vóór elke schrijfactie, ook voor de gewone writer en in `stopBeforeWrite`, en nog eens op het laatste veilige
punt van de schrijflaag (`refuseBeforePlace`, knownbug 1896, zie `tauri-ifc.md`); `commitSavedDocument(ref, …)` legt
niets vast op een vervangen inhoud (het bestand houdt de opgeslagen inhoud, de nieuwe inhoud krijgt geen doel, bron,
"opgeslagen" of tijd). De wachtende Ctrl+S (`waitingSaves`), de opslagstand en `markAutoSaveVersionSaved` (de kandidaat
van Automatisch opslaan onthoudt `content`) volgen dezelfde identiteit. Sessiegegeven op de documentregistratie, niet in
`DOCUMENT_FIELDS`: het hoort bij het open tabblad, niet bij het bestand, en hoeft geen undo, herstel of opslag te overleven.

Na geslaagde I/O gebruikt de opslagroute `commitSavedDocument(ref, savedSource, destination?, prepared?, missingSourceSaveAs?, written?)`.
Met `PreparedIfcWrite` worden doel, `ifcSource` en letterlijke kalenderkeuzes samen vastgelegd, voor actief of slapend
document. De inhoudsvergelijking gebeurt vóór de Immer-producer: tussentijds werk blijft dirty, maar de bron volgt
de geschreven momentopname. `markAutoSaveVersionSaved` verwijst naar dezelfde commit. Exports gebruiken hem niet.

**De versie op het eigen doel** (#804, knownbug 1957 en 2064; gelezen door `openTabFor` bij het openen):
`knownTargetFingerprint` (`DOCUMENT_FIELDS`, `snapshot: 'none'`, buiten `IFC_SAVE_KEYS`/`IFC_DIRTY_KEYS` en het
herstelmanifest) is `{ sha256, byteLength, origin, utf8Bom }` van de bytes waarvan de app weet dat ze op het eigen pad of de eigen
handle staan, of `null` (onbekend). Hash en grootte komen van dezelfde bytes en worden altijd samen gezet; de grootte laat
een latere bewaking een ander bestand zonder lezen herkennen. `origin` zegt waar de bytes vandaan komen: `'opened'` als
openen ze van het doel las, `'written'` als de app ze zelf schreef (elke `commitSavedDocument`, ook de merge, en
`settleFingerprintAfterExport`); de bewaking hieronder beslist er de doelscan op (knownbug 2203). Alleen met de flag
`ifcForeignContent`. Openen neemt hash en
grootte van `ifcSource` (geen extra hashwerk), alleen als de flag bij het activeren aan staat. Opent het document vóór
de scan (`pendingIfcSource`), dan hasht openen niets: de vingerafdruk komt pas als de scan landt (`applySourceSettlement`,
na de eerste paint), en tot dan geldt voor de tabkeuze de hash van de wachtende bytes (`hashedForTabs` wacht alleen op die
hash, en alleen als een tabblad hetzelfde bestand heeft); IFC toepassen houdt het veld; laden in hetzelfde tabblad (`loadState`),
een kopie, herstel, `setFilePath`, de site en een document zonder eigen pad of handle geven `null`. Elke
`commitSavedDocument` zet het opnieuw: met `prepared` uit de merge, anders uit `written` (de opslagworker rekent de hash
als de job `hashBytes` draagt, zie `tauri-ifc.md`; zonder worker start `precomputeSha256` vóór het schrijven en wacht de
route er ná het bevestigde schrijven op, nooit tussen de laatste controle en het plaatsen). Zonder bekende bytes, na een
download, op de site en met de flag uit: `null`. Na een geschreven export
(Exporteren → IFC, beide delen van de export met de resourcebibliotheek, Bestand → Bibliotheek, `planner_export_ifc`)
roept de route `settleFingerprintAfterExport(documentId, written)` aan, binnen dezelfde beurt van de schrijfrij
(`runProjectFileWrite`). Alleen met de flag aan; ze neemt niets mee van vóór de beurt behalve het document-id en de
geschreven bytes. Ze leest het actuele eigen doel en de actuele vingerafdruk van dat document; heeft het document er
een en een eigen pad of handle, dan vergelijkt ze dat doel met de geschreven bytes (`sourceTargetContent`: eerst de
grootte, bij gelijke grootte byte voor byte). Gelijk: de vingerafdruk wordt die van de geschreven bytes, zonder
vergelijking met een oude waarde, als de documentinhoud en het eigen doel tijdens de nacontrole niet veranderden;
anders blijft ze. Er wordt geen pad vergeleken. Met de flag uit of bij annuleren gebeurt niets, ook geen `stat`. De
letterlijke kalenders houden `exportHitsOwnFile`. De flag uitzetten (`setUI`) wist de vingerafdruk van elk tabblad.
Een geweigerde opslag laat het veld staan.
Een mislukte schrijfactie naar het eigen pad (Ctrl+S, Automatisch opslaan) en een onzekere vervanging met herstel
(`unknown`, `previous-stranded`, `target-taken`) maken het `null`; een rekenfout vóór het schrijven niet.
Proef: `check-tabblad-schijfversie.ts` (de A2-tabel); grenzen: knownbug 2065, 2066 en 2200.
**Wachtende Ctrl+S of Opslaan als na een tabbladwissel (#1814).** Als het document bij zijn beurt
inactief is, geeft de app een foutmelding met de documentnaam. Een bestaande siteversie kan wel worden
opgeslagen wanneer haar basisversie bekend is en er geen vraag nodig is. Een opslag die al begonnen was
in het actieve tabblad kan afronden en wordt in datzelfde document vastgelegd.
**Een IFCX-document (regel F, #804 F3-4).** `fileFormat` (`DOCUMENT_FIELDS`, `snapshot: 'none'`, vers `'ifc'`) zet de lezer
bij openen (`applyLoadedProject`: `ReadImportResult.ifcxRead` → `'ifcx'`; IFC toepassen en laden zonder nieuw doel houden het
oude formaat); een kopie houdt het, `commitSavedDocument` met een nieuw doel zet het geschreven formaat
(`SaveDestination.fileFormat`). Een nieuw doel als IFCX (Opslaan als, F3-5) maakt het document gelijk aan het
heropende bestand: `ifcSource`, `xerImportMetadata`, `xerSourceArchive` en `xerSourceProjectId` worden `null`, en een
bronkenmerk blijft met `sourceMissing: false` (zoals Opslaan als bij een ontbrekende bron), zodat het model als doel
beschermd blijft en Ctrl+S daarna IFCX schrijft. Voor een IFCX-document geldt alles hierboven ook met de flag `ifcForeignContent` uit: de
versie komt dan van de gelezen bytes (`ifcxRead`), het herstelmanifest bewaart haar (`ifcx`), de flag uitzetten wist haar
niet, en de open-tabcontrole en de strook "gewijzigd op schijf" gelden (`oneTabPerFile`, `changedOnDiskShown`). Eén plek
beslist dat: `versionGuarded` (`src/state/versionGuard.ts`). Voor een als STEP gelezen document verandert er niets.
**De bewaking die het leest** (`knownTargetGuard.ts`): met de flag toetst Ctrl+S zonder `prepared`
(`writeActiveDocument`, vlak vóór `refuseChangedDocumentWrite`; ook *Opslaan* in de sluitvraag) en elke gewone ronde van
Automatisch opslaan (na `refusedWriteTarget`) het eigen pad of de eigen handle tegen de bekende versie van de poging
(`start`, zie hieronder). Eerst synchroon `guardedKnownTarget`: flag uit, `null` of de site geeft `null` en dan wacht de
aanroeper nergens op, zoals main. Anders `changedKnownTarget`: het bestand weg is schrijven zoals main; een andere
grootte is veranderd; dezelfde grootte is lezen en SHA-256 (`knownTargetContent` in `fileAccess`). Veranderd of
onleesbaar: niet schrijven, de melding van een gebouwmodel (`ownTargetContentNotice`; Automatisch opslaan
`MODEL_AUTOSAVE_TARGET_CHANGED_NOTICE` en `stopFor` met die versie). De toets is de laatste inhoudstoets vóór het
schrijven, ná de broncontrole en ná elke doelscan (fixronde 1 van #1194). Ctrl+S laat de lezing van `changedKnownTarget`
lopen terwijl de schrijflaag het tijdelijke bestand of de tijdelijke stroom vult, zoals bij een zelf geschreven versie
hieronder: de schrijflaag wacht er vlak vóór het plaatsen op (`refuseBeforePlace.ready`); was het doel veranderd of
onleesbaar, dan plaatst ze niet, en de toets loopt daarna nog eens op zichzelf voor de melding (`round.unsettled`). Bij een gewoon document achter een browserhandle loopt ook de vraag om schrijftoestemming (`handleWritePermission`) naast het rekenen: de poging start de berekening en wacht daarna pas op de toestemming; wat ze met het antwoord doet, is niet veranderd.
**Een zelf geschreven of bij openen gecontroleerde versie** (`verifiedKnownTarget`; knownbug 2203). Zelf geschreven
(`origin: 'written'`): eigen schrijfuitvoer die op het
doel staat, ook als een export haar op een andere naam schreef en het doel bytegelijk is (`settleFingerprintAfterExport`
vergelijkt de inhoud, geen pad). Dan laat de doelcontrole alleen de doelscan weg (`refusedTargetIdentity` met
`contentLeftToKnownTarget`, de splitsing van #1179); de broncontrole (regel 1) loopt wel. Regel 3 geldt voor deze twee routes niet,
ook niet op main. Op de plek van de toets volgt één lezing met de vergelijking (`stillWrittenKnownTarget`). Gelijk:
schrijven. Anders de route van main: de doelcontrole met haar stroomscan, daarna `changedKnownTarget`, met dezelfde
meldingen en dezelfde stop; een verschil uit de eerste lezing telt niet mee. Dat de scan mag vervallen: op het doel
staan dan bewezen (grootte en SHA-256, als laatste vóór het schrijven gelezen) de bytes die dit tabblad zelf schreef. Bij
een gewone planning is dat haar eigen planning, of na een export over het eigen bestand de planning of bibliotheek van dit
document (een document met een vreemd deel exporteert nooit over zijn eigen bestand: dat is zijn bron, regel 1). Een
document met een vreemd deel komt hier niet langs: zijn opslag vergelijkt de bronbytes (`replaceOwnPathWithRecovery`,
`sourceTargetContent`) en leest dit veld niet; geen route laat het zijn vreemde deel kwijtraken met dezelfde
vingerafdruk (Opslaan als met ontbrekende bron zet een nieuwe, van de geschreven planning, op het nieuwe doel; IFC
toepassen staat dicht). Bij openen gecontroleerd (`origin: 'opened'` met `plainStep`): de vingerafdruk hoort bij de
gelezen bytes, die hebben geen vreemd deel, en openen bewees wat de doelscan eist (`singleValidStep` van de bron die de
lezer gaf; de store houdt van een gewone planning geen bron vast, alleen `plainStep` op de vingerafdruk):
geldige UTF-8, de hele grammatica geldig met precies één datasectie, en geen modeltype voor grammatica of lezer
(`parseIfcText`, het vooruit lezen in `ifcBytesRoute.ts`, zonder extra pas). De scanner van openen aanvaardt meer dan de
doelscan (twee datasecties, `stepScanner.ts`); bij twijfel weigert de app (besluit Trias, 10 november 2026), dus zonder
dat bewijs en bij een onbekende versie blijven de volgorde en de stroomscan van main. `check-ifc-foreign-open.ts` toetst
over elk IFC-bestand in de repo dat het bewijs alleen staat waar de doelscan `no-model` zegt. Uitzondering voor een geopende versie met een UTF-8-BOM: zie *Oude eigen kop, scan
en datasectie* in `tauri-ifc.md` (knownbug 2212); `utf8Bom` zegt of de bekende bytes met een BOM beginnen. Ctrl+S en
Automatisch opslaan leggen die versie één keer per poging vast als waarde, vóór het rekenen (`ownBomVersion`); de
doelscan vergelijkt zijn eigen bytes daarmee, en de uitvoer krijgt dan de BOM.
**Een opslagpoging legt haar stand één keer vast, aan haar begin:** de flag `ifcForeignContent`, het formaat
en de bekende versie (`start`, een `KnownTargetState`). Ctrl+S leidt hem af van de momentopname van `writeActiveDocument`,
net als het formaat van de uitvoer (`attemptFormat`); Automatisch opslaan legt hem vast als veld van de kandidaat in
`listPlain`. Elke beslissing van die poging (het formaat van de uitvoer, de BOM, de zelfgeschreven versie, de
doelcontrole, de toets van #1174, de toets bij de beurt in de rij, de vingerafdruk bij het vastleggen van een gewone
planning) gebruikt die stand; een flagwissel geldt pas vanaf de volgende poging (besluit van de technisch eigenaar,
25 november 2026, PR #1213 en #1223). De vraag vóór het opslaan (`tauri-ifc.md`) leest haar instelling
(`ui.foreignChangesQuestion`) uit dezelfde momentopname.
De stop van Automatisch opslaan vervalt zodra `guardedKnownTarget` een
andere waarde geeft: een vastgelegde eigen opslag of een export die het eigen doel schreef (`settleFingerprintAfterExport`;
een nieuw object, ook als er intussen nieuw werk is), de flag uit (`setUI` wist het veld) of een onbekende versie;
daarnaast de bestaande voorwaarden (niet gewijzigd, ander doel). De volgende ronde vergelijkt dan opnieuw. Met de flag
uit leest en hasht de toets altijd (11,8 MB kostte in Node 24 ms); wat er van de doelscan overblijft: knownbug 2203.
Opslaan als en exports bewaakt ze niet.
**Stempels** (`src/services/fileAccess/fileStamps.ts`, alleen met de flag `ifcForeignContent`). Een stempel is de
grootte plus de wijzigtijd: bij een handle `lastModified` van het `File`, bij een pad `stat` met `mtime`, apparaat en
inode, bij de site de versie. Een wijzigtijd in hele seconden telt pas een tik (`STAMP_TICK_MS`, 2 s) na die tijd, een
wijzigtijd met milliseconden meteen. Openen hangt de stempel van de gelezen bytes aan de vingerafdruk
(`fingerprintOfRead`). Op de desktop komt die stempel na het openen (`stampPathReadLater`): een stat, een vergelijking van
het pad in stukken met de gelezen bytes en een tweede stat; alleen als beide stats gelijk zijn en de bytes kloppen, krijgt
de lezing de stempel. Die controle loopt pas als een afnemer zich meldt (een vingerafdruk of een gewoon doel); een opening
zonder afnemer, zoals een IFCX-plan, leest het bestand na het openen niet opnieuw. Een planning met UTF-8-BOM komt nooit in de lijst van gewone doelen (`plainTargetRead`): de
doelscan houdt zo de eis van de eigen BOM-versie. Na Ctrl+S en Automatisch opslaan bevestigt de app de stempel van het geschreven doel na het
sluiten, buiten het opslagvenster (`fingerprintPlaced`, `placedOn`): een wijzigtijd met milliseconden binnen het eigen
schrijven telt zonder lezen; anders vergelijkt hij het doel in stukken van 1 MiB met de geschreven bytes
(`sourceTargetContentOfFile` bij een handle, `readChunks` bij een pad), nooit het hele doel in één buffer. Begint
intussen een open-actie (`openStarted`), dan vervalt de bevestiging. Staat dezelfde stempel nog op het doel, dan geeft
`knownTargetContent` `same` zonder te lezen (`fingerprintStillOn`); tot de bevestiging vergelijkt hij met de geschreven
bytes (`writtenBytesOf`) in plaats van te hashen. Een doel waarop dit tabblad zelf een gewone planning schreef of las,
met dezelfde stempel, slaat de doelscan over (`plainTargetAt`, `stillPlainTarget` in `targetRefusal`); ook een IFC-export
legt zo de stempel van zijn doel vast. Een andere stempel volgt de route van main. Proef: `check-user-file-write.ts`
(6c tot en met 6m), `check-tabblad-schijfversie.ts`, `check-bewaakte-opslag.ts` en `check-ifc-foreign-target.ts`. Proef: `check-bewaakte-opslag.ts` (2203 A tot en met G en de gevallen van fixronde 1) en de bestandsaanroepen per
herkomst in `check-ifc-own-file-replace.ts`; het gat tussen toets en plaatsen: knownbug 2069.
Bronvervanging is geen undo-event en telt niet als inhoudsverschil (`sameIFCSource`, ook voor de recoverydelta).
`sameIFCSource` vergelijkt per referentie, met één uitzondering: een andere werksoortcatalogus telt alleen als de door
taken gebruikte definities verschillen (`savedCustomTaskTypes`, dezelfde selectie als `writeTaskTypeMeta`). Zo is de stille
naam van een ongebruikte werksoort (`renameUnusedProjectTaskType`, #804 keuze 7) geen inhoudsverschil voor opslaan, AutoSave en herstel.
PR 11a sluit documentroutes aan en PR 11b IFC-export en app-MCP, via `ifcFullWriteBlocked`.
`state/prepareIfcOutput.ts` bewaakt de modus en deelt één voorbereiding zonder I/O of documentcommit.
De gewone documentroute onthoudt alleen voor haar commit de letterlijke kalenderkeuzes; exports doen dit niet.
`ifcSaveBlocked` houdt paneel en dev-bridge dicht, en AutoSave met de flag uit of zonder bron; met de flag aan schrijft AutoSave via de vervanging van Ctrl+S (#804 stap 8, `settings-autosave.md`).
**De vraag "alleen de planning"** (#804 PR 9e en 13) is één vraag met een reden (`PlanOnlyReason` in
`services/ifc/planOnlyQuestion.ts`): Opslaan als bij een ontbrekend gebouwmodel (`missingSourceSaveAs`), Exporteren → IFC
met het vinkje Zonder gebouwmodel (`export`), de export met de resourcebibliotheek (`exportWithPool`) en Opslaan als IFCX
van een document met een gebouwmodel of een ontbrekende bron (`ifcxSaveAs`, F3-5). Dezelfde dialoog toont ook de melding
over het P6-bronarchief bij Opslaan als IFCX (`ifcxXerArchive`); `planOnlyQuestionApplies` geeft daarvoor altijd `false`,
dus dat ja opent geen planOnly. Alleen
`askPlanOnly` maakt een bevestiging; `prepareIfcOutput(state, input, planOnly)` laat haar één keer gelden en alleen als
`planOnlyQuestionApplies(state, reason)` klopt (flag aan; bij ontbrekend model alleen Opslaan als, de twee exports alleen
met een aanwezig model). Zonder bevestiging (MCP, kern, paneel, dev-bridge) blijft planOnly met een vreemd deel
geweigerd. De exports vragen vóór de bestandskiezer en schrijven niet als het document tijdens de vraag veranderde
(`refuseExportBeforePicker` onder het schrijfslot); ze raken het document niet. Een export naar een ander formaat dan IFC vraagt niets vooraf; met een gebouwmodel (`hasBuildingModel` in `ifcSource.ts`, flag aan) krijgt de melding na afloop de regel `exportPlanOnly` via `withPlanOnlyExportSentence` (`fileSlice/exportImport.ts`, de enige plek; knownbug 1740): onder de laatste melding van de export (die blijft bij de grens `MAX_NOTIFICATIONS` staan), zonder andere melding een eigen melding.
De uitzondering "eigen doel" in `refusedWriteTarget` (`ownVersion`) bindt document-id, bronidentiteit en kenmerk op één plek; exports en Opslaan als geven haar niet mee. Site: met de basisversie. Handle (1131 stap 2, alleen Ctrl+S via `documentTargetCheck(…, true)`): dezelfde handle als document en kenmerk (`isSameEntry`); een ander open document met dat bestand als bron blijft geweigerd. Pad (1131 stap 5b, alleen Ctrl+S en *Opslaan* in de sluitvraag): precies het pad van document en kenmerk, zonder handle; hetzelfde voor een ander open document. Bij een pad hangt de sluitbeslissing aan de boolean van `commitSavedDocument`, niet aan "geen fout"; na de eerste herstelronde loopt dezelfde `documentTargetCheck` nog een keer (fixronde 1 van #1008). *Opslaan* in de sluitvraag sluit, voor elk document, alleen als de opslag `true` gaf én hetzelfde document vlak vóór het sluiten schoon is. Dat beslist `closeDocument(id, { onlyIfClean: true })` op één plek, in de volgorde open veldinvoer afronden → schooncontrole → verwijderen (fixronde 2; `closeDocumentAfterSaves` wacht alleen en geeft de uitkomst door); `ui.closeQuestionSaving` houdt intussen de knoppen en Escape (`edit.deselect`) tegen. De routes staan in `tauri-ifc.md`. De voorbereiding
loopt vóór de bestandskiezer; document-id en bronidentiteit worden vlak vóór schrijven hercontroleerd, op het document van
de momentopname en niet op het actieve document (#804 stap 3): een tabbladwissel tijdens de opslag weigert niet, en de
commit gaat naar dat document. Na de momentopname leest een opslag het actieve document niet meer.
Een download op de mergeroute houdt het openingsdoel, de bron en het kenmerk; alleen de dirty-vlag volgt de bestaande opslagcommit. Een bevestigde Opslaan als zonder gebouwmodel (`planOnly`) legt bij een download wel het nieuwe doel en `sourceMissing: false` vast. Uitzondering (knownbug 1768): bij een document met een gebouwmodel (`hasBuildingModel(ifcSource)`: de bron draagt `buildingModel`, gezet door de scan die haar accepteerde, bij openen en na de merge; niet elke vreemde inhoud) commit de download die Ctrl+S geeft als de browser de schrijftoestemming op de eigen handle weigert niets; het document blijft gewijzigd, Ctrl+S geeft `false` (de sluitvraag sluit niet) en de melding `ifcForeignDownloadCopy` noemt de kopie. De kopiemelding (`downloadCopyNotice` in `ifcForeignGuard.ts`) is een gewone informatiemelding zoals `savedViaDownload`, één voor de hele app die een nieuwe kopie ververst (1843); de bescherming is de dirty-vlag. Een complexe instantie telt altijd als gebouwmodel (de index kent haar deeltypen niet, 1845). Opslaan als en Ctrl+S zonder handle zetten het nog op opgeslagen (1830).

**Besluiten in `fileSlice/`** staan in `docs/adr/`: externe bronnen controleren en verversen (0070), één melding per
geopend bestand (0071), openen laadt gekoppeld en de andere laadroutes los (0072), opslagdoel en melding per
opslagpoging (0073) en de keuzes van de exportroute (0074).

**Besluiten in `taskSlice.ts`** staan in `docs/adr/`: de volgorde van taken op drie plekken (0150), verhangen eerst op
een proefkopie (0151), de vraag bij een nieuwe samenvattingstaak (0152), een taakbewerking telt op haar uitkomst
(0153), voortgang invullen en inlezen (0154), taken opheffen (0155) en taken toevoegen, invoegen en verwijderen (0156). Handmatig plannen aan- en uitzetten, ook voor een selectie (`setTasksManuallyScheduled`): ADR 1390. De duureenheid van een selectie omzetten (`setTasksDurationUnit`): ADR 1400.

**Besluiten in `gridTransaction.ts`** staan in `docs/adr/`: voorbereiden op een kopie en één keer vastleggen (0440), de
kolomcontext volgt het raster (0441), de volgorde van writes rond een overgang (0442), alleen-lezen cellen (0443), een
celbewerking toepassen (0444), toewijzingen (0445), relaties (0446) en voortgang (0447).

**Besluiten in `utils/taskDefaults.ts`** staan in `docs/adr/`: het ingevoerde einde van een urentaak (0210), de verse
tijd en de velden van een nieuwe taak (0211), een tijdpatch samenvoegen (0212), een bewerking laat afgeleide sturing
los (0213), de gevolgen van een duurwijziging (0214) en MSP-herkomst in bewerkregels (0215).

**Besluiten in `runtime/createMcpTransactions.ts`** staan in `docs/adr/`: een MCP-transactie beslist op haar uitkomst
en draait bij een fout terug (0240), de draftprimitieven (0241), taken in bulk aanmaken (0242) en de twee patchroutes
voor een taak (0243).

**De WBS-nummering van een geladen bestand** (`Project.wbsAutoNumber`): `docs/adr/0185-wbs-nummering-van-een-geladen-bestand.md`.

**Besluiten in `engine/scheduler/recordedDates.ts`** staan in `docs/adr/`: de vastlegging zegt alleen wat het bestand
zei (0330), het rekenresultaat uit de vastlegging (0331), de vastlegging terug in de taken (0332), de verschuiving op
de getoonde datums en de tellers (0333) en de bouwstenen voor de lezers (0334).

**Keuzes in de domeintypen in `src/types/`** (de typen hangen niet van `src/state/` af, kolomkoppen van de gebruiker gaan niet door `t()`, de eigen File System Access-typen): `docs/adr/0730-domeintypen-keuzes-die-verrassen.md`.
**Het oprollen van verzameltaken** na een solve (`rollupSummaryTasks` in `engine/scheduler/applyCpmResult.ts`, voortgang in
`summaryProgress.ts`): `docs/adr/0750-verzameltaken-oprollen.md`.

**Datums zoals opgeslagen verlaten rekent altijd door** (`useExitRecordedDates`, ook met Automatisch berekenen uit):
`docs/adr/0782-datums-zoals-opgeslagen-verlaten-rekent-altijd.md`.
**Keuzes in de slices** (`src/state/slices/`): acties die zelf herrekenen zetten toch `stale` voor één undo-stap
(`docs/adr/0800-slice-acties-die-zelf-herrekenen.md`), rekenen op de bevroren staat buiten de producer
(`0801-rekenen-buiten-de-immer-producer.md`), de baseline op de getoonde datums (`0802-baseline-op-de-getoonde-datums.md`),
Shift kiest precies het bereik (`0803-shift-selectie-kiest-precies-het-bereik.md`), extensies in de store
(`0804-extensies-in-de-store.md`) en geen automatische kolombreedtemeting na een afgewezen taakgridvoorkeur
(`0805-taakgridvoorkeuren-na-een-afgewezen-voorkeur.md`).

**De resources van een taak** (`task.resourceIds`): IFC draagt dit veld niet; de lezer bouwt het op uit de toewijzingen
(`reconstructResourceIds`). Daarom volgt het in de store dezelfde regel: de resources van de toewijzingen van de taak, in de
volgorde van `s.assignments`, elke resource één keer (`resourceIdsInOrder` in `types/resource.ts`). `assignmentMutations.ts`
zet het na elke toewijzingswijziging zo opnieuw, de rastertransactie (`assignmentPlan.ts`) en de extensiegrens
(`fromExtImportResult`) ook; die laat een toewijzing zonder bestaande taak of resource weg, want de writer schrijft haar niet. Een verplaatste toewijzing (`relocateAssignment`: de knop Verplaatsen, MCP en de fasevraag bij
slepen of inspringen) sluit achteraan aan bij de toewijzingen van haar nieuwe taak, zoals een nieuwe toewijzing. Zet
`resourceIds` nooit los van de toewijzingen; anders ziet de planner na opslaan en heropenen een andere volgorde.
Proef: `check-resource-volgorde.ts` (elke route, gewone IFC en de merge-route).

**Zoeken op de basis van de Immer-producer** (`taskIndexById`, `taskAssignmentDrafts` in `immerDraft.ts`):
`docs/adr/0830-zoeken-op-de-basis-van-de-immer-producer.md`. **Datums zoals opgeslagen bij crashherstel**
(`restoredMode`, `restoredPayload` in `documentSlice.ts`): `docs/adr/0831-datums-zoals-opgeslagen-bij-crashherstel.md`. **De
remmen van Automatisch berekenen buiten de store** (`editHold.ts`, `failedSolveGate.ts`):
`docs/adr/0832-remmen-van-automatisch-berekenen-buiten-de-store.md`. **Een vers project heeft geen naam**
(`createDefaultProject`): `docs/adr/0833-een-vers-project-heeft-geen-naam.md`.

**Keuzes in de losse modules van `src/state/` (n–z)**: meldingen uit de store, weigeringen, samenvouwen en eenmalig per
document (0840), en de overige keuzes die verrassen, per functie (0841).
