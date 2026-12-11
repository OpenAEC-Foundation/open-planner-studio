# XER-bronarchief en crashherstel — technische vangrails

Deze notitie beschrijft de opslaggrens van de X9-implementatie. Het doel is niet om de actuele
machineprestaties als productspecificatie vast te leggen, maar om te voorkomen dat een latere
optimalisatie opnieuw alle open documenten serialiseert of een half gecommitte herstelset kan
publiceren.

## Harde, machine-onafhankelijke grenzen

- De recoverydelta vergelijkt de volledige `IFCSaveSource` via `sameIFCSource`. `isDirty`, het
  actieve tabblad, bestandspaden én de weergavestand "datums zoals opgeslagen"
  (`datesAsRecorded`) zijn manifestmetadata; ze zijn geen inhoudsrevisie. Een wissel van die
  weergavestand is dus wél een manifestcommit — anders zou de vlag pas bij de volgende
  inhoudswijziging op schijf landen, precies de ronde waarin een crash hem kwijt zou zijn.
- Eén inhoudsbewerking serialiseert precies één keer met `writeIFC` en levert precies één volledige
  IFC-upsert. De overige open documenten houden hun bestaande snapshot.
- Een actieve-documentwissel is metadata-only: nul IFC-upserts, één manifestcommit.
- **Het bronarchief gaat één keer naar de crashherstelopslag, niet per snapshot** (eigenaarsbesluit
  plan (9), 2026-09-22; gebouwd 2026-10-07, ontwerp `docs/superpowers/plans/2026-10-07-xer-archief-eenmalig.md`).
  `serializeRecoverySnapshot` schrijft in de snapshot alleen een verwijzing (pset-schema 3,
  `recovery-reference-v1`: lengte + SHA-256). De ruwe bronbytes staan als content-adressed blob
  (sleutel = sha256) naast de snapshots: Tauri `<base>.xerarchive.<sha256>.bin` (temp + rename, vóór de
  manifestcommit), web object-store `xer-archives` in `ops-recovery` v3 (archiefstore sinds v2), in dezelfde transactie als
  snapshots en manifest, bestaan/opruimen via `getAllKeys` (de blob wordt per tick niet gelezen).
  De bytes worden alleen gedecodeerd als de blob ontbreekt. Twaalf documenten uit één bestand delen
  één blob. Een blob verdwijnt zodra geen manifestregel hem nog noemt. Ontbreekt de blob bij herstel,
  dan opent het document met `xerArchiveIssue` `bytes-missing`. Opslaan als IFC schrijft het archief
  ongewijzigd volledig (schema 2).
- Tauri gebruikt manifestversie 5 (v4 + de archiefverwijzing `xerArchive` per document; v4 = v3 +
  `datesAsRecorded`). Nieuwe documentinhoud krijgt een immutable generatienaam. Eerst
  worden de volledige IFC-generaties via temp+rename gepubliceerd; daarna is de atomaire rename van
  het manifest het commitpunt; oude eigen generaties worden pas daarna opgeruimd.
- De webbackend leest per tick geen snapshotinhoud terug: alleen `getAllKeys()` op beide stores en
  de manifestrecords via de niet-unieke `records.kind`-index (`getAll('manifest')`), aangevuld met
  `get` voor canonieke manifestsleutels die niet in die indexuitkomst staan. Zo blijft de
  bestaande 4-KiB-leesgrens van de synthetische bewerkingstick in `check-xer-archive-recovery-once.ts`
  ongewijzigd. Vóór 2026-10-07 las `getAll()` elke tick alle snapshots.
  Iedere `kind: 'manifest'`-record en iedere canonieke manifestsleutel is kandidaat voor dezelfde
  controle bij lezen, schrijven, wissen, uitstellen en blobbeheer. Een afwijkende sleutel of een
  gezonde eerste kandidaat geeft geen uitzondering. Een andere ondersteunde generatie verloopt
  als haar manifest ouder is dan 7 dagen of ontbreekt. Een door dit tabblad uitgestelde generatie
  blijft tijdens de schrijfrondes beschikbaar. Onbekende kandidaten en hun sessies blijven behouden;
  zolang er één is, worden geen vreemde records of gedeelde archiefblobs opgeruimd.
  De eigen ondersteunde herstelset kan wel worden bijgewerkt.
- De SHA-256 van het bronarchief wordt bij openen en bij herstel vooraf native berekend
  (`precomputeSha256`, `crypto.subtle`; pure JS alleen als terugval). Zelfde algoritme, dus dezelfde
  content-adressering. rehab-2: 610–636 ms in pure JS tegen 31–32 ms native (Node 22).
- De webbackend schrijft document-upserts, manifest en verwijderingen in één strikte IndexedDB-
  `readwrite`-transactie. Een fout mag de persisted basis van de delta-tracker niet bevorderen.
- Recoverymanifesten van versie 1 tot en met 4 blijven leesbaar; hun snapshots dragen het archief
  ingebed en herstellen zonder blob; een manifest zonder
  `datesAsRecorded` levert `false` — het gewone #63-aanbod, nooit stilzwijgend de modus. Schema-1 en schema-2 XER-bronarchieven
  blijven eveneens leesbaar; schema 2 wordt in een koud proces via
  `readIFCWithXerReconstruction` uit uitsluitend de opgeslagen bronbytes herbouwd.
- De leespoort ondersteunt manifestversies 1–5 en de historische versieloze webvorm met `docIds`.
  Met de experimentele instelling `ifcx` aan leest ze ook versie 6 voor planningen bij een IFCX-model.
  Documentidentiteiten moeten binnen elk manifest uniek zijn, ook in `docIds`; een duplicaat kan
  anders twee snapshots tot één geopend document reduceren. Onbekende/ongeldige manifesten blokkeren
  lezen en latere mutaties van die herstelset, met één blijvende sessiemelding. De bestaande
  Tauri-leesterugval bij onparseerbaar JSON leest alleen oude stabiele snapshots; een aanwezig
  onparseerbaar manifest blijft tegen schrijven en opruimen beschermd.
- Crashherstel zet "datums zoals opgeslagen" terug uit die metadata — niet uit een heuristiek over
  de opgeslagen datums, en voor ALLE herstelde documenten, ook de slapende. Een slapend document
  in de modus gaat door dezelfde code als het actieve: eerst berekenen, dan de vastlegging
  (`restoredPayload` in `documentSlice.ts`, ADR 0831).
- De OZB-corpusfixture opent en herstelt twaalf niet-lege documenten. Eén edit herschrijft daarvan
  slechts één IFC-snapshot. De rehab-fixture herstelt haar bronbytes checksum-exact.

- **Een onbruikbaar archief gijzelt het project niet** (eigenaarsbesluit 2026-09-24, "openen met
  melding"; draait het XER-etappebesluit "geen legacy fallback" bewust om). Valideert een aanwezig
  archief niet — schemaversie, SHA-256, ontbrekende of afgeknotte chunks, onparseerbare metadata,
  pset-structuur, of een selector zonder archief-pset — dan levert `readIFC` het document ZONDER
  `xerSourceArchive`/`xerSourceProjectId`/`xer`/`recordedTimes` en MET een verplicht
  `ImportResult.xerArchiveIssue` (`{ code, detail }`, codes `schema-version`, `hash-mismatch`,
  `truncated`, `bytes-missing`, `metadata-invalid`, `structure`). Nooit een stille terugval: waren
  er archiefsporen (`OPS_XerSourceArchive` of `OPS_XerDocument`) en ontbreekt het archief, dan is
  het signaal er. Openen én crashherstel tonen één in-app melding (K8a-kanaal, "Lees meer" naar
  `gids-xer-import`); het signaal leeft per document in `DOCUMENT_FIELDS` (`xerArchiveIssue`, rol
  `none`), overleeft documentwissel en -kopie, maar staat bewust NIET in `IFC_SAVE_KEYS`: een
  opgeslagen bestand draagt geen archiefsporen meer, en heropenen is dus stil. MCP
  (`planner_inspect_xer_provenance`: `archiveIssue: { code }`) en de extensie-API
  (`data.getImportSourceIssue()`, permissie `importSource`) melden "geen archief (onbruikbaar bij
  openen: <code>)" in plaats van "geen XER-bron". Enige uitzondering die WEL gooit: een compact
  archief via de lage synchrone `readIFC` zonder reconstructor — dat is een aanroeperscontractfout,
  geen bestandseigenschap (`IfcParseError` `'xer-source-archive'`). Herstel voor de gebruiker: de
  originele `.xer` opnieuw importeren.

Deze grenzen worden afgedwongen door `check-xer-archive-recovery-once.ts` (budgetpoort per tick,
herstel via verwijzing, gedeelde blob, ontbrekende blob, oude snapshotvorm, opruimen), `check-recovery-delta.ts`,
`measure-xer-recovery-write-amplification.ts`, `check-recovery-isolation.ts`,
`check-xer-archive-cold-read.ts`, `check-xer-archive-recovery-corpus.ts` en — voor de
archief-terugval — `check-ifc-xer-archive-container.ts` (per foutcode één case),
`check-xer-archive-readmodel.ts`, `check-xer-archive-compact.ts` en
`check-xer-archive-fallback.ts` (echt beschadigde fixture `fixtures/xer-archief-herschreven.ifc`
door productie-ingang, store, melding, documentwissel, opslaan en crashherstel).

## IFC-bronherstel achter de featureflag (#804, PR 9a/9b)

Manifestversie 5 blijft staan. Alleen met `ifcForeignContent` en een actuele bron met een vreemd deel
krijgt een document het optionele veld `ifcSource: { sha256, byteLength, foreign: true, handle? }`.
De hash en grootte volgen rechtstreeks de documentmomentopname, ook na Opslaan als. Het pad/site-id
staat alleen in het bestaande `foreignSource`; de browserhandle blijft buiten de Worker en snapshot.
Deze verwijzing is geen bronkopie. Geen pending-velden: de vorige lokale bron blijft in 1c onaangeroerd.
Zonder vreemd deel of met de flag uit blijft de manifestvorm bytegelijk aan de basis.

Het manifest geeft een vreemd document geen `filePath`, `siteFileId` of `siteFileVersion` als
opslagdoel. Oudere v5-lezers negeren de nieuwe verwijzing en herstellen de planning met `sourceMissing`
en zonder opslagdoel. De nieuwe lezer leest desktopbron of browserhandle, controleert grootte én
sha256 en gebruikt vervolgens dezelfde bytes-openroute als Bestand → Openen. Daarna vormt de
snapshot de bewerkte planning; `source.opened` blijft de stand van de teruggelezen bron. Alleen na
dat bewijs mag het doel in het herstelde document terugkomen. Een ontbrekende of gewijzigde
bron blijft geblokkeerd. Bronbytes komen nooit in deze metadata, snapshot, Worker-invoer of de bestaande herstel-database.

Voor een sitebestand en een browserbestand zonder blijvende bestandstoegang bewaart PR 9b de oorspronkelijke
`ifcSource.bytes` als Uint8Array, zonder tekst/base64, in **een eigen database**
`ops-ifc-sources.<recoveryBase>` (v1). De naam gebruikt dezelfde build/worktree-slug als de herstelnamen.
Alleen met de flag aan en als zo'n kopie nodig is ontstaat zij. `sources` bevat één record per sha256;
`references` bevat kleine verwijzingen per sessie/document/sha256, met site-id en basisversie.
De bronbytes staan dus niet in `ops-recovery` en niet in zijn `xer-archives`: een oudere release kent de
extra database niet en kan `ops-recovery` gewoon op versie 3 openen. De manifestvorm blijft precies die van 9a.

Bytes en kopieverwijzing committen samen, **vóór** het manifest dat de sha256 noemt. De transaction-completion
is het bewijs dat de kopie staat. Na site-opslag volgt de nieuwe `prepared.source`; na download blijft de
openingsbron staan. Pas na een geslaagde manifestcommit wordt opgeruimd. Een crash tussen kopie en manifest
laat de oude kopie staan; tussen manifest en opruimen staat de nieuwe kopie er al. Herstel controleert
lengte en sha256 op dezelfde ingang als pad/handle en legt daarna de snapshotplanning op de bron.
De sitebasis komt alleen uit de bijpassende kopieverwijzing, en alleen na geslaagde broncontrole in het
document terug; de drie doelvelden in het manifest blijven leeg. De host houdt zijn bestaande conflictcontrole.

Opruimen leest alle manifestkandidaten via de bestaande index plus canonieke sleutels, nooit alle bronbytes.
Alleen verwijzingen van de eigen/vastgehouden sessies mogen weg als geen manifest ze meer noemt. Verwijzingen
van een andere sessie beschermen ook haar kopie die nog op een manifestcommit wacht; zo kan een ander tabblad
die niet tussendoor wissen. Een blob gaat pas weg zonder manifest én zonder overblijvende kopieverwijzing.
Een onbekend/ongeldig manifest verhindert opruimen. Dit geldt bij document sluiten, herstelset wissen en
schone afsluiting waar de herstelset gewist wordt; de browser heeft geen betrouwbaar schoon afsluitmoment
en houdt bij tabsluiten daarom zijn herstelset. Lezen/wissen maakt geen lege kopiedatabase aan.

De kopie is **best effort**. Een kopiefout (bijvoorbeeld quota, blokkade of sandbox) stopt de planning niet:
het nieuwe manifest laat dan de bronverwijzing weg, en herstel meldt ontbrekende bron en blokkeert IFC-opslag.
Na één fout geen nieuwe kopieerpogingen in dezelfde sessie voor dat document; hoogstens één melding, na een
geslaagde planningcommit. Als de bestaande herstelopslag zelf weigert, geldt haar bestaande sessiepoort en
melding/stille iframegrens. Opruimfouten laten de geslaagde herstelcommit staan en bewaren liever een wees.
Er wordt geen kopie voor desktop of een browserhandle gemaakt. Faalt handlelezen, dan probeert herstel een
al bestaande kopie. Werkelijke browserrechten na een procesherstart en schaalmetingen met honderden MB
zijn hiermee niet bewezen; de laatste horen bij PR 6.

De nieuwe route staat in `check-recovery-ifc-source.ts`: volledige heropening na herstel,
resource-identiteit na een eerdere opslag, bronfouten, handle, veilige manifestdoelen en de grens
zonder modelbytes. De bestaande versie-/documentcontrole accepteert het optionele veld.

## Een IFCX-planning bij een model

De STEP-snapshot bewaart de planning en de interne taak-id in `OPS_TaskIdentity`. Alleen een herstelset
met IFCX-modelverwijzingen gebruikt manifestversie 6. Bij elk betrokken document bevat `ifcx.references`
het hele veld `ifcxReferences` als JSON. Een Map wordt daarin als `{"$map":[[sleutel,waarde],…]}`
vastgelegd. Zo blijft elk exact doelpad gekoppeld aan de taak-id in de snapshot. Het model, de
bouwdeelindex en bestandshandvatten blijven buiten de snapshot, zijn worker en het manifest.

Het model en het schrijfdoel hebben elk hun eigen identiteit. Vóór de eerste desktopopslag onthoudt
het manifest het modelpad en heeft het document nog geen schrijfdoel. Bij een bestaande desktopplanning
controleert de app het buurmodel. In de browser verwijst het manifest voor een bestaand schrijfdoel
naar de id in Recent. De modelcontrole gebruikt dezelfde naam- en hashvergelijking als bij openen.
Bij ontbrekende toegang blijven de verwijzingen in de planning staan en zijn de koppelingen ongecontroleerd.

Zonder deze modelverwijzingen schrijft de app de gebruikelijke versie 5. Een oudere app of een app met
`ifcx` uit weigert versie 6 via de bestaande versiecontrole bij lezen, schrijven en wissen.
De IndexedDB-versie blijft 3.

## Webdatabase v3: upgrade en beperkingen

`openDbStores` opent `ops-recovery` op versie 3. In de versionchange-transactie maakt hij ontbrekende
stores en de niet-unieke index `kind` met keyPath `kind` op `records` aan. De oude primaire sleutel
`id`, de document-/manifestrecords en de `xer-archives`-blobinhoud worden niet herschreven of gewist.
De helper controleert bij openen ook dat de index bestaat, dezelfde keyPath heeft en niet uniek is;
anders sluit hij de verbinding en reject hij, zonder recordwrites. De manifestversie blijft 5; dit
is een technische indexupgrade, geen migratie van documentinhoud.
De bestaande browserroute bewaakt v1-herstel en de upgrade van v2 met gezonde én onbekende
manifestkandidaten en een blob, inclusief inhoudsbehoud en het opvullen van de index.

Een bestaande verbinding moet de versionchange toestaan. De helper sluit zijn eigen verbinding bij
`onversionchange`; een andere build kan die open houden. Het native `blocked`-event reject dan direct
met de storevrije `IndexedDbUpgradeBlockedError`. De opstartread geeft die fout door (geen lege
uitkomst), waarna de recovery-hook zijn opstartpoort afrondt en een blijvende centrale melding over
**tijdelijk geblokkeerde opslag** toont, met handmatig-opslaan-instructie en herstelhulp. Gezonde v2-data
krijgt geen melding over onbekende/ongeldige manifesten. De melding komt per paginastart één keer,
ook als schrijfrondes opnieuw falen of de melding is weggeklikt. Echte AutoSave deelt de afgeronde
opstartpoort en behoudt zijn bestaande bestands-/permissiecontract.

Recovery onthoudt deze blokkade tot herladen en weigert intussen lezen, schrijven, wissen en rotatie.
Alleen de blocker sluiten mag de nog niet aangeboden herstelset niet opeens laten overschrijven.
Sla nieuw werk daarom zelf op, sluit andere app-tabbladen en herlaad om herstel opnieuw te proberen.
Er is geen timeout of terugval naar een oudere DB-schrijfroute. De generieke helper zelf mag opnieuw
openen na een fout: cache-opruiming geldt alleen voor de eigen aanvraag. Een IDB-openaanvraag kan niet
worden geannuleerd; komt na weigering alsnog `upgradeneeded`, dan wordt die transactie afgebroken
vóór schemawerk. Een eventueel laat `success` sluit de verbinding zonder hem uit te leveren. Fouten
rejecten, een afwijkende index sluit de verbinding, en versionchange/onverwacht sluiten ruimt de
verbindingscache op. De bestaande browserroute houdt een echte v2-verbinding open, controleert de
blijvende melding en bytebehoud vóór/na ontgrendelen, en probeert na herladen gezond herstel opnieuw.
De recoverybatterij dekt daarnaast defensieve late eventvolgordes en cache-/verbindingscleanup.

Andere open-/upgradefouten houden de bestaande route: een opstartleesfout kan leeg terugvallen,
uitstellen leest strikt en roteert niet bij een leesfout, schrijffouten rejecten. Een nieuwere
DB-versie openen met versie 3 geeft eveneens een fout; de code verlaagt of wist die database niet.
Dit is een broncontract met regressies, geen lokaal uitgevoerde of gemeten garantie over quota,
browserherstel of onderbroken browserupgrades. Het pad reageert op native `blocked`/`error`, zonder
eigen timeout voor een browser die geen van die events levert.

## Informatieve schaalmeting

Op 2026-08-28 gaf één Linux/Node 22-run de volgende waarnemingen:

- rehab-2, zelfstandige compacte IFC-ronde: bron 18.592.333 bytes, IFC 50.212.986 tekens,
  25,4 s walltime en 1.559.372 KiB peak RSS;
- rehab-2, volledige recoveryronde: 74,1 s walltime en 2.829.496 KiB peak RSS, met één document-
  upsert en één manifest-put voor de edit;
- OZB, twaalf documenten: gezamenlijk 4.630.032 IFC-tekens, 4,8 s walltime en 315.400 KiB peak RSS,
  eveneens met één document-upsert en één manifest-put.

Op 2026-10-07 (Linux/Node 22, zelfde meetscript vóór en na het één-keer-schrijven, headless
IndexedDB-dubbel):

- rehab-2, bewerkingstick: vóór 60.459.788 bytes en 2,47 s; na 35.660.682 bytes en 1,42 s. De rest is de
  planning zelf (±35 MB IFC zonder archief), niet het archief. Eerste tick na: 35,7 MB snapshot plus
  één blob van 18,6 MB. Herstel: vóór 18,9 s, na 14,7 s.
- OZB, twaalf documenten: eerste tick vóór 4.820.412 bytes (twaalf ingebedde kopieën), na 2.069.829
  bytes (één blob); bewerkingstick vóór 398.672, na 154.522 bytes.

De bytes zijn de poort (`check-xer-archive-recovery-corpus.ts`: een bewerkingstick schrijft nul
archiefbytes en minstens 1,3 × de bron minder dan een ingebedde snapshot). Deze tijd- en RSS-cijfers
zijn bewust **geen pass/fail-drempels**. CPU, beschikbare RAM, garbage
collection, kernel/page-cache en CI-host verschillen te sterk. De corpuscheck eist wel dat de
metingen positief en eindig zijn, zodat een kapotte of overgeslagen probe niet groen kan lijken.
Regressies worden primair op de structurele schrijfvermenigvuldiging en checksum-exact herstel
gepoord; tijd en RSS blijven zichtbaar voor trendvergelijking.
