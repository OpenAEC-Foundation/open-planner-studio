---
paths:
  - "src/utils/settings*.ts"
  - "src/components/settings/**"
  - "src/hooks/useAutoSave.ts"
  - "src/services/recovery/**"
  - "src/services/appQuit/**"
  - "src/hooks/useAppCloseGuard.ts"
  - "src/services/actualAutosave/**"
  - "src/services/stats/**"
  - "src/components/dialogs/StatsDialog.tsx"
  - "index.html"
  - "public/theme-prepaint.js"
  - "src/services/fileAccess/siteHostSettings.ts"
  - "src/services/fileAccess/siteHostSettingKeys.ts"
---

<!-- Verplaatst uit CLAUDE.md (2026-09): laadt alleen wanneer Claude een bestand leest dat op `paths` past. Inhoud overgenomen; kruisverwijzingen wijzen naar het betreffende rules-bestand. -->

# Instellingen en auto-save

### Settings persistence

`src/utils/settingsStore.ts` persists settings to `localStorage` only, under `ops-`-prefixed keys — it does **not** use a Tauri store plugin (the Rust side still registers `tauri-plugin-store`, but no JS code talks to it and the npm package is not a dependency). De **load**-kant loopt declaratief via `src/utils/settingsRegistry.ts`: één descriptor per instelling (localStorage-sleutel → validator/parser → doelveld in `UIState`), naar het `SHORTCUTS`-patroon. Een nieuwe instelling toevoegen = één entry daar, eventueel een dunne `saveX`-wrapper in `settingsStore.ts`, plus de gedeelde UI. Drie bewuste afwijkers worden expliciet in `loadAllSettings()` afgehandeld: thema (`initTheme()` migreert legacy-namen, persisteert de conversie en levert áltijd een voorkeur; `useResolvedUITheme()` zet de extra voorkeur `system` live om naar Light/Dark voor DOM en Canvas), bouwmodus (synchroon, want de kalenderfabriek leest 'm direct) en balkkleurkeuze (`barColorSelection`, één objectkeuze met legacy-migratie uit twee oude instellingen). `UI_THEMES` bevat bewust alleen de drie handmatig kiesbare thema's; de pre-paintspiegel (`public/theme-prepaint.js`, een klassiek script dat `index.html` laadt; geen inline script, #818) resolveert `system` al vóór React en neemt ingebed het `thema` van de host voor. Ingebed met `settings` van de host (#818, `src/services/fileAccess/siteHostSettings.ts`) leest `main.tsx` de blijvende `ops-`-sleutels vóór de store van de host in `localStorage`; een nieuwe `ops-`-sleutel hoort daarom in `HOST_PERSISTED_KEYS` of `HOST_EXCLUDED_KEYS` (`siteHostSettingKeys.ts`, bewaakt door `check-site-host-preferences.ts` via de AST-scanner `scripts/lib/host-setting-writes.mjs`). De start wacht hoogstens 5 s op de host (`HYDRATE_TIMEOUT_MS`). Te laat of een afwijzing ⇒ de app start met standaardinstellingen en toont een pop-up (`SettingsDelayDialog`); de module wacht op de achtergrond verder (een afwijzing: elke 30 s opnieuw, hoogstens 10 keer) en schrijft intussen niets naar de host. Een laat antwoord wint (besluit van Ethan, 2026-11-07): sleutels uit het antwoord krijgen die waarde, een sleutel die de gebruiker intussen wijzigde en die niet in het antwoord staat gaat terug; `useSiteHostPreferences` (`processLateSettings`) past het live toe (store, taakgrid, dan pas de taal; elke gewijzigde én elke door de gebruiker aangeraakte sleutel, `refresh`), zet daarna het bewaren aan (`releaseLateSiteHostSettings`) en meldt het. Tot dan slaat `writeLocal`/`removeLocal` een schrijfactie van de gebruiker over op een sleutel die nog niet is toegepast (`siteHostSettingWriteHeld`). Een schrijfactie die de app zelf doet zonder keuze van de gebruiker (migratie, standaardwaarde voor een ontbrekende sleutel) geeft daarom `'start'` mee aan `writeLocal`/`setSetting`/`removeLocal` (`SettingWriteOrigin`); vergeten geeft hoogstens een te ruime melding. Een component met een eigen kopie van een instelling die hij later als geheel terugschrijft, ververst via `useStoredSettingRefresh` (de late lezing stuurt een `StorageEvent` per sleutel). Sleutels die buiten de opstart-hydratatie lazy laden (layouts, workTimePresets, welcomeSeen, locale) staan bewust níét in het register. Settings-UI-conventie: een instelling in het instellingenpaneel is één entry in `src/components/settings/catalog/settingsCatalog.tsx` (id en volgorde in `src/utils/settingIds.ts`) en verschijnt op alle drie de plekken — tandwiel-popup (⚙), Instellingen-ribbontab en Backstage → Instellingen — doordat ze alle drie één gedeeld component renderen (`src/components/settings/SettingsPanelContent`); nooit een losse kopie. Uit die lijst komen ook de zoekbalk, de groepen, de stip "gewijzigd" met terugzetten (standaard = `createDefaultUI()`), de plaatjes (`settingVisuals.tsx`) en de directe link `openSettingsAt(id)` (`ui.settingsFocusId`, ook vanuit een Help-link `settings://<id>`); recept `docs/recepten/instelling.md`. Niet elke onthouden waarde is zo'n instelling: weergavekeuzes die je in het lint aan- en uitzet (spelingsband, histogram, voortgangslijn, …) of door te slepen instelt (paneelbreedtes, histogramhoogte) staan ook in `settingsRegistry.ts`, maar horen bij hun eigen bediening en níét in het paneel. In de groep Over de app staat naast Benchmark de knop **Statistieken…** (`ui.showStatsDialog` → `StatsDialog.tsx` met `DownloadStatsSection.tsx`; bewust een knop en geen eigen groep, de gemiddelde gebruiker heeft er niets aan): geen instelling maar een leesweergave van `downloads.json` op de `stats`-databranch (`src/services/stats/downloadStats.ts`, 30 min cache in `ops-downloadStats`, in-flight-dedupe, verlopen cache als terugval bij een netwerkfout) — dezelfde drie ingangen, nooit een GitHub-API-call vanuit de app. Regressie: `tests/planning/check-download-stats.ts` en `tests/browser/settings-stats.spec.ts`.

De lettertypestapels van de instelling Lettertype interface (`src/utils/uiFont.ts`): `docs/adr/0621-lettertypestapels-van-de-interface.md`.
Projectinfo (dialoog, wizard en Backstage → Projectinfo, `ProjectInfoPanelContent.tsx`) werkt anders dan het instellingenpaneel met een draft en Toepassen, met vangnetten tegen een verouderde draft: `docs/adr/0680-projectinfo-als-draft-met-vangnetten.md`.

Separately, project **auto-save** draait zowel in Tauri als in de browser: een store-subscription (`src/hooks/useAutoSave.ts`, **gethrottled op 10 s** — bewust een throttle en geen debounce, want een debounce schrijft pas 10 s ná de láátste wijziging en vergroot dus juist het dataverliesvenster tijdens een lange bewerksessie) schrijft naar een gedeelde backend (`src/services/recovery/recoveryStore.ts` — Tauri: `appDataDir` via `plugin-fs`; web: IndexedDB) alleen de documenten waarvan de IFC-bronvelden sinds de vorige ronde veranderden (`planRecoveryDelta` in `recoveryDelta.ts`; een tab-, pad- of dirty-wissel geeft alleen een manifestschrijf), elk als immutable generatie `recovery[.<slug>].snapshot.<docId>.<generation>.ifc` (`src/services/recovery/recoveryPaths.ts`), plus een `recovery[.<slug>].documents.json`-manifest als commitpoint (huidige versie 5: eigenaarschap `ownerId`/`heartbeatAt` en per document `datesAsRecorded` en de XER-archiefverwijzing `xerArchive`, plus optioneel `siteFileId`/`siteFileVersion` voor een document dat via de site is geopend en `foreignSource` (#804 fase 1a: het doel van een bron met een vreemd deel; de vingerafdruk staat in de snapshot als pset `OPS_RecoveryForeignSource`, nooit de bronbytes) — zonder eigen versienummer; zie `docs/platformbouw.md`), met opruimen van verouderde snapshots. Een XER-bronarchief gaat NIET mee in de snapshot: `serializeRecoverySnapshot` (`recoverySnapshot.ts`) schrijft alleen een verwijzing, de bytes staan één keer als content-adressed blob (Tauri `recovery[.<slug>].xerarchive.<sha256>.bin`, web object-store `xer-archives` in `ops-recovery` v3, archiefstore sinds v2) en verdwijnen als geen manifest ze nog noemt (zie `.claude/rules/xer.md`), hersteld bij de volgende start. v1/v2-snapshots (`recovery[.<slug>].<docId>.ifc`) en de oude enkele `recovery[.<slug>].ifc` worden alleen nog als terugval gelezen. Dat crashherstel staat los van de runtime-only keuze **Automatisch opslaan** per document: `src/services/actualAutosave/` schrijft uitsluitend een gewijzigd, al bestaand `FileRef` terug op dezelfde 10-seconden-throttle, zonder bestandskiezer, downloadfallback of browser-permissieprompt. Een site-doel (`FileRef` van de soort `site`) krijgt geen Automatisch opslaan: elke ronde zou daar een nieuwe versie maken, dus de titelbalkknop is grijs en de AutoSave schrijft nooit naar de site. Een nieuw document of een browserhandle zonder bestaand schrijfrecht kan dus nooit stil overschreven worden; uitzetten stopt alleen die bestandswrite, niet het crashherstel. De controller staat buiten React in `src/services/actualAutosave/fileAutoSave.ts` (testbaar met de echte store); vóór elke write doet hij onder de schrijfcoördinatie dezelfde doelcontrole als Opslaan (`refusedWriteTarget` in `src/state/ifcForeignGuard.ts`, #804: de bron van een open document met een vreemd deel, en met de flag `ifcForeignContent` een bestaand doel met een gebouwmodel of C/A/V-inhoud, of een lees-/scanfout, via `targetForeignScan.ts`). Bij een weigering schrijft hij niets, blijft het document gewijzigd, komt er één rode melding per document en probeert hij niet opnieuw naar dat doel tot de planner zelf opslaat of een ander doel kiest; regressie in `check-ifc-foreign-target.ts`. Met de flag ook als het eigen bestand niet meer de versie is die het tabblad kent (`knownTargetFingerprint`, `changedKnownTarget` ná `refusedWriteTarget`; bij een zelf geschreven versie zonder doelscan en met één lezing, zie `state.md`; melding `MODEL_AUTOSAVE_TARGET_CHANGED_NOTICE`). Die stop vervalt ook na een vastgelegde eigen opslag met nieuw werk erna, na een export die het eigen bestand schreef, als de flag uitgaat en als de versie onbekend wordt (zie `state.md`; regressie in `check-bewaakte-opslag.ts`).

De manifestleespoort ondersteunt v1–v5, plus de historische webvorm zonder `version` met `docIds` en metadata in de documentrecords. Een onbekende/ongeldige versie of vorm weigert expliciet; dezelfde controle staat vóór iedere schrijf-/wisactie en vóór websessierotatie. Een onparseerbaar Tauri-JSON-bestand houdt alleen de bestaande leesterugval op stabiele v1/v2-snapshots; het manifest blijft tegen mutaties beschermd. Onbekende vreemde webgeneraties verlopen niet en blokkeren het opruimen van gedeelde archiefblobs. Eén sessiemelding via het centrale meldingenkanaal legt uit dat nieuw werk handmatig opgeslagen moet worden. Regressies in `check-recovery-web-hold.ts`, `check-recovery-integrity.ts`, `check-notifications.ts` en de bestaande route in `xer-recovery-archive.spec.ts`.

De webdatabase is v3: een niet-unieke index `records.kind` vindt alle `kind: 'manifest'`-records, ook onder een afwijkende sleutel of in de doc-namespace. Samen met alle canonieke manifestsleutels (ook met een verkeerde `kind`) is dat de kandidaatselectie voor lezen, schrijven, wissen, rotatie en blobbeheer. Alle kandidaten worden gecontroleerd; één gezonde eerste kandidaat maskeert geen tweede. Een onbekende vreemde kandidaat stopt de opruiming van alle vreemde records en gedeelde blobs; de eigen ondersteunde herstelset kan blijven schrijven. Dubbele document-id's worden per manifest geweigerd, ook in historische `docIds`. Een upgrade maakt alleen stores/indexmetadata aan; hij wist of herschrijft geen records/blobs. Openen controleert ook de indexdefinitie; een ontbrekende/afwijkende index geeft een fout zonder recordwrite. De schrijfronde leest nog steeds geen IFC-snapshots terug. Een oude verbinding kan de upgrade blokkeren: `openDbStores` reject dan direct met `IndexedDbUpgradeBlockedError`, breekt een latere upgrade af en sluit een eventueel laat geslaagde verbinding. Recovery geeft deze fout ook bij de opstartread door en weigert daarna alle DB-toegang tot herladen; zo overschrijft een late ontgrendeling geen nog niet aangeboden herstelset. De opstartpoort rondt wel af (ook voor echte AutoSave); één blijvende centrale opslagmelding vraagt handmatig op te slaan, andere app-tabbladen te sluiten en te herladen. Geen timeout of terugval naar een oudere DB-schrijfroute. Een geweigerde opslag (issue #582: `indexedDB` ontbreekt of gooit bij lezen, of een `SecurityError` bij openen of bij de eerste transactie, bijv. in een sandbox-iframe zonder `allow-same-origin`), alleen zolang de opslag in deze sessie nog niet werkte, zet één sessievlag (`recoveryStorageUnavailable()`, één `console.info`-regel): `loadRecovery` geeft leeg, wissen/uitstellen zijn een no-op, `saveRecovery` gooit `RecoveryStorageUnavailableError` (zodat de deltatracker niets als bewaard vastlegt), `notifyRecoveryError` handelt die zonder melding af en `useAutoSave` slaat de hele ronde over; na de eerste geslaagde lezing of schrijf-/wis-/uitstelactie is een `SecurityError` een gewone fout met de bestaande melding; regressie in `check-recovery-refused*.ts` en de iframe-route in `site-storage.spec.ts`. Andere open-/upgradefouten houden de bestaande IDB-foutroute (opstartleesfout kan leeg terugvallen, uitstellen leest strikt en roteert niet bij een leesfout, schrijffout reject). Zie `docs/xer-recovery-guardrails.md` voor de afbakening.

Browserherstel vereist een exclusieve Web Lock en een schrijfbare `sessionStorage` met diezelfde actieve sessie-id.
Zonder dat bewijs pauzeert herstel voor de pagina. Zolang het gepauzeerd blijft, vraagt een vaste strook buiten
de meldingenwachtrij om handmatig op te slaan (#1171). Bestaande records en sessieverwijzingen blijven bewaard.
Zie ADR 0193 voor het gedrag op gewone HTTP, bij herladen en bij het uitstellen.

De zware IFC-serialisatie loopt op één herbruikbare Web Worker (`recoverySnapshotSerializer.ts`), met dezelfde writer als terugval zonder Worker. Alleen writer-invoer en archiefverwijzing gaan over die grens, nooit filehandles of archiefbytes. Een herstelronde houdt delta, immutable documentbron, serialisatie en manifestcommit in één volgorde. De stoppoort wordt na workerwerk opnieuw getoetst vóór `saveRecovery`, zodat een late workerrespons geen gewiste snapshots terugzet. `flushRecoveryNow` wacht de volledige lopende ronde en een aangevraagde vervolgversie af; unmount beëindigt de worker.

Bij een lopende bestandsvervanging mag herstel de bytes van een bewezen kandidaat (hernoeming, taaktijden, taakstructuur, relaties of resources) gebruiken als het document,
de vastgelegde bronversie en alle snapshotvelden (ook de letterlijke kalenders) overeenkomen. Herstel voegt de eigen
bronmarkering toe. Levert de kandidaat de snapshot terwijl herstel serialiseert, dan krijgt die serialisatie een
stopsignaal. De serializer beëindigt de actieve worker en maakt bij de volgende opdracht een nieuwe. De snapshot uit de kandidaat draagt
diens `pendingSha256`, zodat het manifest de lopende vervanging kent. Voor een browservervanging met meer dan één tabblad
serialiseert `prefetchOrdinary` de gewone andere tabbladen alvast; de volgende ronde gebruikt die snapshot alleen als de
bron nog dezelfde is, en vergeet hem bij sluiten.

Besluiten van de herstelopslag (`recoveryStore.ts`): `docs/adr/0190-herstel-desktop-opruimen-binnen-eigen-boekhouding.md`,
`0191-herstel-volgorde-en-commitpunt.md`, `0192-herstel-desktop-lezen-en-terugval.md`,
`0193-herstel-web-sessie-per-tabblad.md`, `0194-herstel-web-archiefstore-en-verlopen-generaties.md` en
`0195-herstelmanifest-optionele-velden.md`. Keuzes in de herstelronde (terugval van de herstelworker, samenvoegen van
rondes, bevestigen van `pendingSha256`): `docs/adr/1030-herstelronde-keuzes-die-verrassen.md`.

Voor #804 fase 1c gebruikt de inhoudsvergelijking `IFC_DIRTY_KEYS`: een vervangen `ifcSource` maakt geen nieuwe
herstelsnapshot of bestands-AutoSave nodig. Een bestaande AutoSave-kandidaat toetst die bronidentiteit juist wél,
onder het schrijfslot vóór I/O. Sinds #804 stap 6 is de hele ronde één schrijfbeurt (`write` in `actualAutoSave.ts`):
onder het slot de inhouds- en bronidentiteit, de momentopname en het rekenen via dezelfde berekenfunctie als Ctrl+S
(de opslagworker, `compute` van `useAutoSave`), daarna de doelcontrole (fixronde 1 van #1027: ná het rekenen, zodat een
gebouwmodel dat intussen op het doel verscheen niet overschreven wordt), de laatste controle in de schrijflaag en het
vastleggen. Typt de planner tijdens de ronde, dan schrijft ze de momentopname en blijft het document gewijzigd; een
workerfout is een mislukte ronde met `ifcSaveWorkerFailed`, zonder terugval. Een IFCX-document (#804 F3-4:
`fileFormat` uit de lezer, regel F) schrijft Automatisch opslaan als IFCX, alleen in de opslagworker, langs dezelfde
ronde (`documentSaveCompute` zet `format: 'ifcx'` op de writer-job; besluit van de technisch eigenaar, 25 november 2026).
De ronde legt het formaat vast waar ze de schrijfinvoer vastlegt. Een
nieuwe ronde start niet zolang de vorige loopt: de controller in `actualAutoSave.ts` werkt serieel en zet bij een tik
tijdens een ronde hooguit één vervolgronde klaar (`check-ifcx-app.ts`). Het crashherstel bewaart een STEP-momentopname met het pad en
in het manifest het kenmerk `ifcx` met de bekende versie van het doel (`recoveryIfcx.ts`); na herstel is het weer een
IFCX-document en bewaakt de bekende versie de eerste opslag. Een weigering van de kern (`IfcxWriteRefusedError`) is de
melding `ifcx.writeRefused`; dezelfde geweigerde inhoud rekent Automatisch opslaan niet opnieuw, na een wijziging wel. `markAutoSaveVersionSaved(id, savedSource, prepared?)` gebruikt dezelfde
`commitSavedDocument` als handmatige opslag: bron en kalenderkeuzes volgen de geschreven versie, ook als een latere
bewerking dirty blijft. De Worker-invoer en MCP-backup blijven planning zonder bronbytes. Bronherstel (PR 9a) gebruikt met de flag aan een optioneel documentveld `ifcSource` binnen manifest v5:
sha256, byteLength, foreign en eventueel een browserhandle, nooit bytes. `handle` met `handleIsSaveTarget: true`
bewijst een eigen opslagdoel. Oude v5-manifesten zonder dat veld gebruiken `handle` alleen als leesbron. Een document
zonder eigen doel bewaart de gedeelde browserhandle als `sourceHandle`. Een geslaagde broncontrole via de handle
herstelt het bronkenmerk en alleen bij bewezen eigenaarschap ook het opslagdoel. Bij mislukte broncontrole blijft
de vingerafdruk het doel beschermen.
Pad/site-id blijven alleen in `foreignSource`.
De hash komt uit de actuele documentmomentopname, niet uit de recoverycache; de cache bewaart geen `ifcSource`.
Knownbug 1131 stap 5: een vervanging van het eigen bestand op de desktop staat níet in het manifest (dat blijft v5),
maar in een eigen herstelrecord `recovery[.<slug>].replace.<id>.json` in de appDataDir (`replaceRecord.ts`). De
snapshotopruiming (`planRecoveryCleanup`, `planRecoveryClear`, `planRecoveryExitClear`) herkent die naam niet en laat
het staan; een oudere app ook. Bij de start en vóór het lezen van een lokaal pad handelt de app de records af
(`settlePendingReplaces`, los van de flag); zie `tauri-ifc.md`.
`readRecoveryDocument` leest pad/handle, controleert grootte en sha256, opent via de gewone bytes-route en legt daarna
de snapshotplanning erop. Alleen geverifieerd herstel krijgt het lokale of site-doel terug; de manifestdoelen blijven leeg
voor een vreemd document, zodat oudere lezers geen modelpad als schrijfdoel terugkrijgen. PR 9b bewaart voor site en browser zonder handle bronbytes als Uint8Array in de aparte IndexedDB-database
`ops-ifc-sources.<recoveryBase>` v1 (`sources` per sha256, `references` per sessie/document/sha256).
Alleen de flag aan plus een benodigde kopie maakt die database aan; desktop en handle krijgen geen kopie, behalve de bron van een ander tabblad hieronder.
Een siteverwijzing krijgt bovendien een sleutelafleiding uit het site-id en de basisversie. Het v5-manifest in
`ops-recovery` v3 legt deze sleutelafleiding optioneel vast bij de IFC-bron. Zolang die commit uitblijft, blijft de
eerder gepubliceerde siteverwijzing bruikbaar, ook bij identieke IFC-bytes. Oude manifesten lezen de bestaande sleutel
zonder siteafleiding. Eerst committen bytes en verwijzing, dan het herstelmanifest, dan opruimen.
Een document dat een ander tabblad als bron gebruikt waarvan de opslag dat bestand gaat vervangen, krijgt ook een kopie
(`requestSourceCopy`, PR E, zie `tauri-ifc.md`); op de desktop als content-adressed blob naast de XER-archieven, met
`archived: true` op de `ifcSource` van het manifest, opgeruimd zoals een XER-archief.
Een kopiefout laat een nieuwe planning doorgaan zonder bronverwijzing, één poging en melding per document per sessie.
Een PR E-kopie van een document dat zijn bron nog via handle of pad bereikt, is `optional`: mislukt ze, dan blijven
bronhandle en kenmerk staan, zonder melding van de kopiefout, en probeert de volgende ronde het opnieuw (`retryCopies`
van `RecoveryWritten`, ook voor een mislukt desktoparchief); de opslag die de kopie vroeg, weigert dan.
Voor een herstelde bron blijft de eerdere kopie vindbaar tot de vervanger slaagt. De deltacache bewaart geen bronbytes.
De sitebasis komt uit de kopieverwijzing nadat haar id en versie tegen de vastgelegde sleutel zijn getoetst; oudere
verwijzingen volgen de bestaande controle op site-id. Een download vervangt de bron niet.
Een handleleesfout probeert een bestaande kopie, zonder voor handles een kopie te maken. Opruimen verwijdert alleen
verwijzingen van de eigen/vastgehouden generaties die geen manifest meer noemt; andere sessies en onbekende
herstelsets blijven staan. Zonder verwijzing of manifest mag de blob weg. Document sluiten en herstelset wissen
gebruiken dezelfde opruiming; de desktop heeft alleen de blobs van PR E, web houdt bij tabsluiten zijn herstelset.
Geen bron of andere hash: bron ontbreekt en IFC-opslag geblokkeerd. Alleen handmatig Opslaan als mag met de flag aan
na een bevestiging met Annuleren als beginfocus planning zonder model schrijven. Na succes blijft hetzelfde kenmerk
uitsluitend voor doelbescherming staan met `sourceMissing: false`; die expliciete waarde reist mee in `foreignSource`
binnen manifest v5. De vingerafdruk blijft in de herstelsnapshot, nooit in de gewone IFC-opslag. Herstel houdt zo de
planning gewoon en het oorspronkelijke doel beschermd, ook met de flag uit. Oude metadata zonder die waarde houdt
het oude veilige gedrag. Een nieuwe MCP-backup van die gewone planning draagt geen modelkenmerk. Een inmiddels gewone planning
herstelt zonder bronblokkade; een oud manifest of flag uit houdt het oude gedrag. Geen manifestversie 6.
Knownbug 1131 stap 1: `ifcSource.pendingSha256` (optioneel, v5) is de versie die tijdens een vervanging op het eigen
doel komt. `replaceWithRecoveryPending` (`recoveryPendingSource.ts`, binnen `runProjectFileWrite`) legt het vast, wacht
via `flushRecoveryNow` tot de gepersisteerde basis van `runRecoveryTick` het noemt (anders geen vervanging), zet na
slagen eerst de nieuwe bron en wist dan het veld; na mislukken alleen wissen. Herstel aanvaardt een bron met `sha256`
of `pendingSha256` en neemt de gevonden versie. Een oudere app negeert het veld. Ctrl+S via de browserhandle roept
het aan (stap 2, `tauri-ifc.md`); zonder vastgelegd manifest schrijft hij niet (1764).
Knownbug 2424: Ctrl+S, Automatisch opslaan en Opslaan als naar het eigen pad op de desktop zetten vlak vóór het plaatsen `savedAfter`
(pad, grootte, sha256) in de manifestregel van het document (`markSaveBeforePlacement` in `recoverySaveMarks.ts`,
`recordSavedAfter`, vier bestandsaanroepen; de hash en het merkteken alleen als het manifest het document noemt of een herstelronde loopt, anders blijft de opslag zoals ze was). Een ronde die haar stand ná
die opslag nam, schrijft het manifest zonder merkteken. Staan precies die bytes op het pad, dan laat `loadRecovery` het
document weg (`superseded`) en meldt de start `notifications.recoverySavedAfter`. Keuzes en grenzen: ADR 1030; browser:
knownbug 2931. Proef: de blokken na "versie 5" in `check-ifcx-herstel.ts`.
#804 fase 2, PR 11 (#1198): de herstelsnapshot is precies die van main. Vindt de tracker een document geschikt (een
bronverwijzing: flag aan, vreemd deel, bron niet ontbrekend), dan vraagt hij de Worker om een koppeling; `writeRecoverySnapshot`
(`recoverySnapshotInput.ts`) legt dan vast wat de writer werkelijk uitgaf, als `snapshotIdentities` = `{ sha256, rows }`:
de sha256 van precies deze snapshottekst, en per taak, resource, bibliotheekkalender en relatie waarvan de bewaarde GlobalId
in `ifcGlobalIds` gedeeld wordt (een `-dup-N`-object en zijn partner) een rij `[zaad, GlobalId van de sessie, geschreven
GlobalId]` (`recoveryIdentity.ts`; `writeIFCWithChoices` geeft de uitgegeven GlobalIds terug). Is geen GlobalId gedeeld,
dan stopt het vóór het opsommen van objecten. De koppeling ontstaat alleen bij de IFC-upsert die haar maakte en gaat alleen
met die IFC het manifest in; een ronde die de snapshot hergebruikt, neemt de gecommitteerde koppeling over
(`RecoveryDeltaTracker`: `upserted` → `committed` in `commit`). Was de bewaarde snapshot gemaakt zonder koppeling (flag
uit) en is het document weer geschikt, dan serialiseert de tracker haar eenmaal opnieuw, alleen als de bewaarde versie gedeelde
GlobalIds heeft (anders alleen het manifest, zoals main). Het veld staat in de manifestregel
naast `ifcSource` (v5, optioneel); een mislukte bronkopie haalt alleen `ifcSource` weg, en de opslaglaag kopieert het veld
zonder het te lezen. `readRecoveryDocument` past het met de flag aan één keer toe, direct na het lezen van de snapshot en ook
als de bron ontbreekt: de vormtoets leest elke positie van elke rij, de sha256 moet die van de gelezen snapshot zijn (bij de
bytes-route die van `read.ifcSource`), en elke geschreven GlobalId staat precies één keer in die snapshot. Daarna aanvaardt
`rewritesSnapshot` het toegepaste document alleen als het, geactiveerd zoals bij herstel (`prepareLoadedPayload` zonder
herberekening, dus ook `syncProjectCalendar`) en opnieuw geschreven met de schrijftijd uit de kop van de snapshot, byte voor
byte die snapshot geeft, de writer voor elke rij de geschreven GlobalId uitgeeft, en het document geen rij oplevert die niet in
de koppeling staat; anders is het herstel dat van main. De toets ziet alleen wat de planningswriter schrijft: toewijzings-id's
en `parentId`/`resourceIds` van een taak niet (proef 13). Main en deze app met de flag uit lezen de set zoals main.
Proeven: `check-recovery-gedeelde-globalids.ts` en de eigenschapsproef `check-recovery-identiteit-reeksen.ts` (reeksen
van stappen op één tracker, browser en desktop). Het lijstje per bronversie uit ontwerp §4.14 (`idExceptions`) bestaat
nog niet: knownbug 2236.
PR 11a sluit de voorbereide documentwrites aan. Site-AutoSave blijft uit. Met de flag uit, of als de bron ontbreekt,
blijft bestands-AutoSave bij een vreemd deel geweigerd (`ifcSaveBlocked`, geen kandidaat), met de bestaande ene
melding per document per sessie.

**AutoSave met een gebouwmodel** (#804 stap 8, flag aan, bron aanwezig; `fileAutoSave.ts`). Dezelfde vervanging als
Ctrl+S op het eigen doel, nooit `saveToRefWithoutPrompt`: in de browser `replaceOwnHandleWithRecovery`, op de desktop
`replaceOwnPathWithRecovery` (beide in `src/state/ownFileReplace.ts`, gedeeld met `fileSlice/saveFlow.ts`), ook voor een slapend
document. Eén schrijfbeurt (`runYieldingProjectFileWrite`): inhoudscontrole, doel- en bronvergelijking (dezelfde
doelbewaking als `documentTargetCheck` met het eigen doel), de merge in de opslagworker, de doelbewaking opnieuw, de
vervanging met herstelrecord en de commit (`markAutoSaveVersionSaved` met `prepared`). Ritme per document
(`modelAutoSaveRhythm.ts`, besluit eigenaar 17 november 2026): 30 s rust na de laatste wijziging, uiterlijk 5 minuten na
de eerste niet-opgeslagen wijziging, en nooit eerder dan tien keer de gemeten rondeduur na het begin van de vorige ronde
(die ondergrens gaat vóór de 5 minuten). De wekkers staan in `fileAutoSaveTimers.ts` (`useAutoSave` bedraadt ze): elke
storewijziging voedt het ritme (`observe`), elke toetsaanslag in open veldinvoer ook (`noteTextEntry` uit
`state/textEntryActivity.ts`, gemeld door `GridEditorHost` en `useTextEntryAutoCalcHold`, alleen voor tekstvelden
(`isTextEntry`), en door `TaskCellEditor` voor de eerste letter die de editor start (`initialText`): de rust begint
opnieuw, de bovengrens telt door). Twee gescheiden ingangen naar dezelfde schrijfrij (fixronde 2 van de review van
#1033): de wekker van een gebouwmodel (`nextModelRoundAt`, alleen documenten die meedoen) is de enige die een
gebouwmodel aan de beurt zet (`flushModels`, `listModels`); de gewone ingang (`flush`, 10 s-throttle, `listPlain`) kent
alleen documenten zonder gebouwmodel, zoals main. Bij de beurt in de rij toetst `writeModel` het ritme opnieuw
(`stillDue`, vóór `roundStarted`): typte of wijzigde de planner intussen, dan begint de ronde niet. Voorrang (besluit
technisch beslisser 19 november 2026): elke `runProjectFileWrite`, elke `whenProjectFileWritesIdle` (ook
`closeProjectFileWrites`) en een IFC-export over zijn hele volgorde (`withIfcExportPriority` in `fileSlice/exportImport.ts`:
`claimProjectFileWrite` vanaf de bronkeuze, ook terwijl de vraag "alleen de planning" open staat) laat een ronde wijken
tot de grens in de gedeelde vervanging (`stopBeforeWrite` met `YieldingTurn.pass()`: het herstel ligt vast, browser de
komende versie in het manifest, desktop ook het herstelrecord; nog niets op het doel geschreven). Een ronde die de grens
passeerde, plaatst: een IFC-export neemt zijn bron pas op als ze klaar is (`whenProjectFilePlacementSettled`), en legt
bij de aanroep vast voor welk document hij is (staat daarna een ander document of een andere inhoud in het tabblad, dan
weigert hij met `ifcExportChangedWhileWaiting`). De schrijfbeurten wijst één plek toe (`writeCoordinator.ts`, fixronde 3
van de review van #1033): een handmatige actie (`runProjectFileWrite`) gaat voor; een gewone tik
(`runAutoSaveTickWrite`) wacht op zijn beurt en laat niets wijken; een modelronde krijgt zo haar beurt, ook als de
planner in een gewoon document doorwerkt. Beide ingangen slaan alleen over als er een handmatige actie in de rij staat
(`isManualProjectFileWriteQueued`), zoals vóór stap 8 met een bezette rij. Bewuste keuze (besluit technisch beslisser,
20 november 2026): valt de tik van een gewoon document samen met een modelronde, dan schrijft het hoogstens één
modelronde later (bij een groot model tot ongeveer 20 s); met de flag uit verandert er niets. De worker stopt dat ene
verzoek (`stop` van `IfcOutputCompute`); een geweken ronde laat niets achter (record en komende versie weer weg), geen
melding, opnieuw na de volgende rust. Na de grens loopt de ronde af. Zonder
schrijftoestemming slaat ze het document over, en waar Ctrl+S naar een te krap anker van een afhankelijk project zou
vragen ook (dezelfde beoordeling, `tightAnchorsIfSaved` in `dependentCandidates.ts`; een ruim anker houdt niets tegen).
Bij vervallende IFC-gegevens stelt de ronde dezelfde vraag als Ctrl+S, met de naam van haar eigen doel
(`tauri-ifc.md`, besluit eigenaar 27 november 2026). Een blokkerende UI-vlag of een venster op de dialoogstapel
(ook Sneltoetsen) stelt de vraag uit tot een latere ronde. Tijdens de vraag blijft de schrijfrij vrij voor de gewone
tik en voor Ctrl+S in een ander actief tabblad met een gewone planning en een bestaand schrijfdoel.
Bij het sluiten van de app of een tabblad wacht `waitForSavesBeforeClose` op het antwoord en de eventuele
vervolgopslag. Daarna bepaalt de actuele documentstatus of een sluitvraag nodig is.
Na toestemming schrijft de ronde de goedgekeurde bytes alleen als het document, de planningsgegevens, de IFC-bron en het doel nog overeenkomen.
Na *Opslaan* onthoudt de controller het ja voor dit open document en schrijfdoel (besluit eigenaar 28 november 2026).
Bij een later verlies schrijft Automatisch opslaan de actuele versie en meldt het aantal achteraf. Sluiten, vervangen
van de documentinhoud of wisselen van schrijfdoel laat het ja vervallen. Een handmatige opslag vraagt bij nieuw verlies.
Met *Niet meer vragen* geldt de apparaatinstelling. Zet de planner die vraag weer aan, dan kan dit bestand opnieuw vragen.
Annuleren onderbreekt de bestandsopslag van dat document tot de planner zelf opslaat. Crashherstel loopt door.
Veilig stoppen, met één melding per document per sessie en geen nieuwe poging tot de planner zelf opslaat (een nieuwe
bron) of een ander doel kiest: eigen bestand gewijzigd of weg, buiten de thuismap (`save-as-only`), geen herstelrecord
of manifest vast te leggen, een record van een eerdere onderbroken vervanging (`pendingReplaceFor`, het beleid van
Automatisch opslaan zelf), en de bestaande doelweigeringen. Een workerfout is een mislukte ronde met
`ifcSaveWorkerFailed`. Proeven: `check-actual-autosave.ts` 19–21, de blokken "stap 8" in `check-ifc-document-save.ts` en
`check-ifc-own-file-replace.ts`, en `settings-tabs.spec.ts`.

### Afsluiten van de app (schone exit)

Op desktop vuurt de sluitknop, Alt+F4 of het OS-menu `CloseRequested`. `src/services/appQuit/appQuitController.ts` (store- en Tauri-vrij, alle randen geïnjecteerd; bedrading in `src/hooks/useAppCloseGuard.ts`) loopt alle open documenten langs `ui.pendingCloseDocId` (`CloseDocumentDialog`: Opslaan, Niet opslaan, Annuleren). Annuleren of een mislukte opslag breekt het afsluiten af. Is niets meer ongeopgeslagen, dan stopt de controller het crashherstel, ruimt hij de herstelsnapshots op (schone exit) en sluit hij het venster. Loopt of wacht er een projectopslag (ook een ronde van Automatisch opslaan), dan wacht de controller eerst tot de schrijfrij leeg is (`waitForSavesBeforeClose` → `whenProjectFileWritesIdle`, #804 stap 3, besluit eigenaar 17 november 2026), met "Wordt nog opgeslagen…" en zonder knop; daarna begint de ronde opnieuw: een foutmelding tijdens het wachten breekt af, een nog gewijzigd document krijgt de sluitvraag. Zonder lopende opslag is de volgorde ongewijzigd. Een lege rij alleen sluit nieuwe opslag niet uit; daarom begint de laatste fase met `closeProjectFileWrites` (`writeCoordinator.ts`, fixronde 1 van #987): vanaf dan laat `runProjectFileWrite` niets nieuws toe (Ctrl+S, Opslaan als, IFC-export, AutoSave, site, MCP) en geeft elke route haar eigen weigering terug (`closed`: niets geschreven, niet als opgeslagen gemarkeerd, geen melding); al toegelaten opslag wordt afgewacht. Bij afsluiten begint die fase pas als er niets meer ongeopgeslagen is (de sluitvraag kan dus nog opslaan) en zet `ui.appClosing` de schil stil; bij de updater na de download. Eén eigenaar van de afsluitfase (`claimShutdown`, `src/services/appQuit/shutdownPhase.ts`, fixronde 2): afsluiten neemt hem bij de eerste sluitpoging, de updater na de download; heeft de updater hem, dan vangt de controller een sluitpoging op zonder sluitvraag, en de updater wacht tot een lopend afsluiten klaar of afgebroken is. Na het wachten op MCP-opruiming kijkt de controller direct vóór de native `destroyWindow` nog één keer. Een gewijzigd document betekent poort, schil en herstel terug en opnieuw de sluitvraag. Ook de MCP-ontdekkingsbestanden worden dan opnieuw gepubliceerd, net als na een mislukte `destroyWindow`. Het wissen van het herstel loopt via de herstelronde (`clearRecoveryNow`, geregistreerd door `useAutoSave`), die daarna haar opgeslagen basis vergeet, zodat een hervat herstel weer alles schrijft. De poort blijft dicht tot en met `destroyWindow`/`relaunch` en gaat daarna, of als die stap of de installatie mislukt, weer open; een mislukte `destroyWindow` zet ook het crashherstel en de schil terug. Een opslag die nooit eindigt houdt het afsluiten tegen: knownbug 1813. Afsluiten herkent een mislukte opslag aan rode meldingen, niet aan de uitkomst: knownbug 1817. *Opslaan* in de sluitvraag beslist wel op de uitkomst: blijft het document gewijzigd (een mislukte of geweigerde opslag, of een bewerking tijdens de opslag), dan breekt het afsluiten af. Wie `useAutoSave` of `recoveryStore` wijzigt, raakt dit contract: zonder opruimen meldt de volgende start altijd "niet normaal afgesloten". Test: `tests/planning/check-app-quit.ts`.

Waarom `watchFailures` meldingen op objectidentiteit vergelijkt en niet op `id`: `docs/adr/1100-updater-en-afsluiten-keuzes-die-verrassen.md`.

**Keuzes in de opstarthooks** (`useSiteInitialFile`, `useSiteHostPreferences`, `useSettingsBootstrap`, `useRecoveryRestore`):
`docs/adr/0781-hooks-bij-de-start-en-ingebed.md`.
