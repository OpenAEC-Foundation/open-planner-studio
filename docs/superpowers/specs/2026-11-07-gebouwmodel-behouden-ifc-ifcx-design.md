# Gebouwmodel behouden in IFC en IFCX — ontwerp

Status: ontwerp, versie 24 (9 november 2026: council-rondes 1–13, Opus en Sol gaven een 9; daarna fixrondes 1 tot en met
4 van de review van PR #839 door Sol en Terra, §12; daarna de uitkomst van fase 0, met drie besluiten van wrakko, §11;
17 november 2026: de besluiten van de eigenaar van 16 en 17 november in §11, met de namen van de kopieën in §4.10 en
het ritme van Automatisch opslaan en de export in §4.12; 25 november 2026: het besluit van de eigenaar over IFCX met een
gebouwmodel in §1, §5.0, §6, §8, §10 en §11). Op 27 november 2026 besloot de technisch eigenaar welke gegevens in
de modelbron blijven, hoe de planning naar het model en de bouwdelen verwijst en hoe de app de bron bij opslaan beschermt (§5.0).
Wordt in dezelfde sessie gebouwd.
Issue #804 (IFCX naast IFC4X3). Raakt #748 (lokale 4D-workflow). Vervangt de weigering van PR #547
(commit `5b2812f94`, 2026-10-23; de vroegere knownbug 110).

## 1. Waarom en wat

Een planner krijgt vaak één IFC-bestand met het gebouwmodel van de architect of de constructeur. Hij wil daarin de
planning maken of bijwerken en het bestand terugsturen. Nu kan dat niet:

- `readIFC` weigert elk bestand met een `IfcProduct` of `IfcTypeProduct` (`src/services/ifc/ifcReader.ts:178-185`).
- `writeIFC` schrijft het hele bestand opnieuw uit het eigen planningsmodel (`ifcWriter.ts:317` e.v.). Alles wat geen
  planning is, verdwijnt. Dat geldt nu ook voor planningsbestanden zonder model: gegevens van andere programma's zijn
  na opslaan weg.
- IFCX (het JSON-formaat voor IFC5) kent de app niet.

Opdracht (Ethan, 7 november 2026): de app werkt met gebouwmodellen en gooit geen gebouwdelen weg, in het huidige
IFC-formaat en in IFCX. IFCX wordt in deze sessie volledig ingebouwd: alles uit de checklist van #804.

**Doel**

1. Een IFC4/IFC4X3-bestand openen, de planning bewerken en opslaan. Alles wat geen planning is, komt **byte-gelijk**
   terug: het model, de geometrie, gegevens van andere programma's.
2. Een `.ifcx`-bestand met een gebouwmodel blijft byte-gelijk, omdat de app het niet herschrijft: de planning staat in
   een eigen bestand naast het model (besluit van 25 november 2026, §6). Een planning die een ander programma in
   `openaec::planning::` schreef, opent de app en is te bewerken (§5.5); opslaan gebeurt in het eigen planningsbestand.
3. Een planning als `.ifcx` opslaan en weer openen, zonder verlies van de gegevens in §5.4.
4. Bestaande koppelingen taak↔bouwdeel blijven bestaan en zijn zichtbaar (alleen lezen).
5. Een bestaand eigen IFC-project werkt precies zoals nu (eis uit #804).

**Buiten dit ontwerp**

- Het model tonen of koppelingen bewerken (viewer, selectie, tijdschuif): #748.
- Een gebouwmodel omzetten tussen STEP en IFCX.
- IFC2X3-bestanden met een model (§4.11). Dat is een echte beperking: veel modellen uit Revit en ArchiCAD in
  Nederland zijn nog IFC2X3.
- Datalagen van een IFCX-bestand oplossen die via `imports` uit andere bestanden komen (§6.5). De eigen planning
  verwijst naar het modelbestand met een attribuut op het werkplan (§5.0).
- De oude naam `openaec::activity` (huidige ifcx-explorer) als planning lezen. De app leest die bijdrage niet en schrijft
  het bestand waarin ze staat niet terug (§5.0).
- Een IFCX-bestand met inhoud van een ander programma bewerken en byte-gelijk terugschrijven (§6.1 tot en met §6.4 en
  §6.6; besluit van 25 november 2026).

## 2. Wat we leerden uit het ecosysteem

Bron: shallow clones van 7 november 2026.

| Project | Wat het doet | Les voor ons |
|---|---|---|
| **IFCCAD** (`ifccad`) | Alleen IFCX + CBOR. Bewaart de bronbytes. Een projectie mag nooit als verliesvrije bron worden gepresenteerd (`docs/experiments/ifccad-document-lifecycle.md:23-30`). `header.dataVersion` hoort bij de dataset (`schemas/ifccad/experimental-contract-0.6.0.md:35`). | Bewaar de bron, bewerk alleen het eigen deel, zeg eerlijk wat niet behouden blijft. Raak de kop van een ander niet aan. |
| **IFC5-development** (buildingSMART, `1a63082`, 2026-09-08) | `ifcxVersion: "ifcx_alpha"`. `imports` laadt andere bestanden als lagen (`layer-stack.ts:88-111`). Bij gelijke paden wint de latere bijdrage, per attribuutsleutel (`compose.ts`). Paden worden op `/` geknipt (`path.ts:2-11`). De validator eist een schema voor elk attribuut (`schema-validation.ts:129-131`). **Geen schema of voorbeeld voor taken, relaties, kalenders of resources.** | Planning in een eigen namespace, schema's in het bestand. Volgorde van entries is betekenis. |
| **ifcx-explorer** | Planning als eigen laag: `openaec::activity` (`start`, `endExclusive`, `status`, optioneel één `predecessor`, `crates/ifcx-reference/src/lib.rs:96-102`) en `openaec::links` (`relation: "schedules"`, `target: /elements/<32 hex>`). Paden met voorloop-`/`. Weigert stille botsingen tussen lagen (`graph.rs:40-44`). | Er is een ecosysteem-vorm voor "taak plant element". Bjorn (maintainer van IFCCAD en ifcx-explorer) zet de planning in ifcx-explorer om naar `openaec::planning::activity` (9 november 2026). |
| **Open-Calculations-Studio** | Namespace `ocss::`: afkorting van het programma, dan het onderwerp (zus `oses::`). Schema's compleet in elk bestand. UUID en IFC-GlobalId zijn dezelfde 128 bits (`identiteit.ts:4-9`). | Eén identiteit voor STEP en IFCX. (De naam `ops::` naar dit voorbeeld is vervangen door het besluit in §5.2.) |
| **open-bim-studio** | `ifcx_alpha`, `dataVersion 1.0.0`, imports ifc@v5a/prop@v5a/usd@v1, namespace `openbim::`. | Bevestigt de gangbare kop en imports. |
| **ifcx-rs**, **wfc5** | Rust-kern zonder behoud van onbekende sleutels (vermoed); wfc5 is een eigen formaat. | Niet gebruiken. |

## 3. Het principe

Er is **één** lees- en schrijfroute voor elk IFC4/IFC4X3-bestand, met of zonder model.

- De app leest de bron als **bytes** en deelt elk stuk in een klasse in (§4.2).
- Bij opslaan schrijft de app de **eigen planning (P)** opnieuw met de bestaande writer. Alle andere stukken komen
  **byte-gelijk** terug, met hun eigen `#id` en in hun eigen volgorde (§4.10).
- Het **vreemde deel** is elk stuk dat niet P is. Een eigen planningsbestand van de app is 100 % P.
- **Een eigen bestand zonder vreemd deel schrijft de writer precies zoals nu** (doel 5): dezelfde kop, nummering vanaf
  `#1`, geen kaart met bron-ids, en in elk slot de waarde van de writer. Alle objecten hebben dan eigen herkomst (§4.5).
  De enige uitzondering zijn de constante slots: daar blijft een token staan dat een ander programma erin zette,
  bijvoorbeeld een `LongDescription` in een verder eigen bestand. In een
  bestand van de huidige writer bevat een constant slot al de constante van de writer. De uitvoer is dan byte-gelijk aan
  die van de huidige writer. De poort van fase 0 bewijst dat (§10).
- Na een geslaagd opslaan is de uitvoer de nieuwe bron (§4.8).

Waarom niet de alternatieven:

- *Volledig IFC-objectmodel* (web-ifc, IfcOpenShell-WASM): groot, traag, en het herschrijft ook vreemde regels.
- *Model in een los bestand en extern samenvoegen* (ifcpatch `MergeProjects`): de huidige werkwijze. Dan werkt de app
  niet met gebouwmodellen.
- *Ongewijzigde planningsobjecten byte-gelijk terugschrijven*: vraagt een betrouwbare koppeling van elk hulpstuk aan de
  bron. Die is er niet (de writer-sleutels zijn niet uniek, `ifcWriter.ts:1160-1167`, `ifcPsets.ts:381-394`). De planning
  wordt daarom altijd opnieuw geschreven. Wat de writer niet kent, wordt per slot bewaard (§4.5).

## 4. IFC (STEP)

### 4.1 Stukken

Een **stuk** is een entiteit-instantie van `#` tot en met de `;` die haar afsluit, plus alle tekst ervóór sinds het
vorige stuk: witruimte, regeleinden (ook CRLF) en commentaar. De kop (`HEADER; … ENDSEC;`), `DATA;` en de staart
(`ENDSEC; END-ISO-10303-21;`) zijn aparte stukken. Elk byte van de bron valt in precies één stuk. Complexe instanties
`#n=(A(..)B(..));` zijn ook stukken (de huidige `readEntity` slaat ze over, `ifcReader.ts:982-985`).

Met een vreemd deel blijft de kop **helemaal** byte-gelijk, ook `FILE_NAME` en `FILE_SCHEMA`. Zonder vreemd deel
schrijft de writer de kop zoals nu.

### 4.2 Indeling

**Index.** De scanner levert per stuk: `#id`, type (of "complex"), de uitgaande `#`-verwijzingen met hun
argumentpositie, argument 0 als ruwe ASCII-tekst (de GlobalId van een `IfcRoot`), en een paar gedecodeerde velden die
de indeling nodig heeft: de `Name` van psets, templates, properties en property-templates; `PredefinedType`, `Name` en
`CreationDate` van werkschema's; de waarde van de property `Baselines` in `OPS_Baselines` en de JSON in
`OPS_StructureMeta`; de waarden van
`IfcPropertyEnumeratedValue` en `IfcPropertyEnumeration`; en de `ApplicationIdentifier` en `Version` van elke
`IfcApplication`. Daaruit bouwt hij ook de **inkomende** verwijzingen (wie verwijst naar mij). De indeling is een pure
functie van deze index en draait vóór de lezer. Een test eist dat de indeling geen ander veld leest.

**Begrippen.**

- **W** — de typen die de writer schrijft (een gesloten lijst, afgeleid uit `ifcWriter.ts` en de helpers; een test
  houdt hem gelijk aan de writer).
- **Objectleden** van een relatie — de argumenten `Relating*` en `Related*` (niet `OwnerHistory`, niet `TimeLag`).

**Stap 1 — domeinobjecten D.** `selectPlanning(index)` geeft precies de objecten die de lezer tot domeingegevens
maakt. Dezelfde functie gebruikt de lezer, zodat indeling en lezer niet uiteen kunnen lopen. Ze neemt de huidige
regels letterlijk over:

- het eigen `IfcProject` (`chooseOwnProject` in `ownProject.ts`, knownbug 2920): bij meer dan één project het eerste
  in bestandsvolgorde dat het eerste werkplan of het eerste live-schema verklaart (`IfcRelDeclares`), anders het eerste
  met de owner history van dat werkplan (zelf of via een relatie naar het project), anders het eerste. Lezer (ook met
  de flag uit), indeling, id-plan en merge gebruiken die ene regel; de bytes-route geeft de keuze van de scan aan de lezer (`projectStepId`). Een ander
  project is vreemd en gaat met zijn psets byte-gelijk mee, ook met een `OPS_*`-naam; met de flag uit leest de lezer een
  registerpset die alleen aan een ander project hangt niet. Een `OPS_CustomFields`- of `OPS_ActivityCodes`-sjabloon dat
  alleen een ander project verklaart (`IfcRelDeclares`), is geen bron voor de eigen velden en codes, niet in de lezer en
  niet in de indeling. Zo'n bestand komt uit een merge of federatie
  (IfcOpenShell/Bonsai) die een ander project vooraan zet;

- het werkplan dat de lezer kiest: het **eerste** `IfcWorkPlan` in het bestand (`ifcReader.ts:442, 1378`). Een tweede
  werkplan is vreemd en blijft byte-gelijk (§4.5). De writer schrijft het hele P-blok op de plek van het eerste P-stuk
  van de bron (§4.10). Het D-werkplan staat vóór elk ander werkplan, dus het blijft na opslaan het eerste (Opus en Sol,
  ronde 6: in v6 kwam het vreemde werkplan na opslaan vooraan, en koos de lezer het verkeerde);
- het live-schema dat de lezer kiest: het **eerste** `IfcWorkSchedule` in het bestand dat geen baseline is
  (`ifcReader.ts:445`). Een ander live-schema is alleen D bij eigen herkomst (de oude writer schreef er soms meer; de
  writer voegt die samen tot één, zoals nu). Een ander live-schema van vreemde herkomst is vreemd en blijft byte-gelijk:
  de app voegt het niet samen met het eerste. Zijn relaties naar taken hebben een vreemde relating en zijn dus A (§4.6);
  zijn taken blijven planning (regel hieronder). Het D-schema blijft het eerste bij opnieuw opslaan: het houdt zijn
  `#id` en staat in het P-blok op de plek van het eerste P-stuk, dus vóór elk vreemd live-schema, net als het werkplan.
  Een aggregatie werkplan→(D-schema, vreemd schema) is een gemengde relatie (§4.6). (Besluit wrakko, 9 november 2026,
  na fase 0: in v19 werden alle live-schema's D, en voegde de writer twee schema's van Bonsai samen tot één.)
- de taken zoals de lezer ze nu kiest: alle `IfcTask` buiten de baselinebomen (`ifcReader.ts:1749`);
  baselinebomen worden alleen uitgesloten als er een live-schema met minstens één taak is; anders zijn de
  baselinetaken de planning (`collectBaselineTaskStepIds`, `:3570-3612`, #336). Eén uitzondering: een live-schema van
  eigen herkomst sluit baselinebomen altijd uit, ook zonder taken. Anders werd een Bonsai-baselineboom D nadat de planner
  alle taken wiste, en verdween hij bij het volgende opslaan (Opus, ronde 8). Losse taken buiten een schema horen erbij;
- **alle** resources (`IFC_TO_RESOURCE_TYPE`) en **alle** `IfcWorkCalendar`'s, zoals de lezer nu;
- elke `IfcRelSequence` tussen twee taken in D. De lezer maakt er een domeinrelatie van met een eigen id
  (`ifcReader.ts:2062`), en de writer behoudt haar GlobalId (`ifcWriter.ts:1675`). Zo hebben twee relaties tussen
  hetzelfde paar taken (FS en SS, toegestaan, `sequenceSlice.ts:79`) elk een eigen identiteit;
- de eigen baselinekoppen. De lezer maakt baselines alleen uit de JSON in `OPS_Baselines` (`extractBaselines`,
  `ifcReader.ts:3623-3660`); de writer schrijft per baseline een `BASELINE`-schema zonder taken onder het werkplan
  (`ifcWriter.ts:462-483`). Een `BASELINE`-schema is dus alleen D als zijn `Name` en `CreationDate` gelijk zijn aan
  `name` en `createdAt` van een item in `OPS_Baselines`, en er geen taken onder hangen. De vergelijking gebruikt de
  gedecodeerde `Name` en `ifcDateTime(createdAt)`, want de writer normaliseert de datum (`ifcWriter.ts:112-119, 472-474`;
  een lege `createdAt` wordt "nu"; dan vergelijkt de indeling alleen de `Name`). De GlobalId is
  geen goede sleutel: de writer neemt eerst een GlobalId uit de bron over en maakt bij een botsing een `#dupN`-variant
  (`issueGuid`, `ifcWriter.ts:244-258`). Een baseline van Bonsai, met of zonder takenboom, is geen D en blijft byte-gelijk.
- Baseline herkennen: op het slot `PredefinedType` (`workControlSlots`, `ifcReader.ts:1113-1115`), niet op tekst elders
  in de regel. Taken die zowel onder een live-schema als onder een baseline hangen, horen bij de planning
  (`ifcReader.ts:3610-3611`).

**Stap 2 — eigen relaties R.** Een relatie is R als ze past op een van de zes patronen die de writer schrijft, en
anders niet (`IfcRelSequence` is D, stap 1):

| Type | Patroon (objectleden) |
|---|---|
| `IfcRelNests` | ouder en kinderen in D (taken, schema's, ploegen) |
| `IfcRelAssignsToControl` | relating = schema in D, related ⊆ taken in D; of relating = kalender in D, related ⊆ taken of resources in D (`ifcWriter.ts:1482, 1490`) |
| `IfcRelAssignsToProcess` | relating = taak in D, related ⊆ resources in D |
| `IfcRelAggregates` | relating = werkplan in D, related ⊆ schema's in D |
| `IfcRelDeclares` | relating = het `IfcProject`, related ⊆ templates uit het register |
| `IfcRelDefinesByProperties` | precies één related, van de soort waar de writer die pset op zet (hieronder), pset uit het register |

- **Soort eigenaar per pset** (blokkerende PR F, 7 december 2026). De writer zet elke registerpset met een eigen
  relatie op precies één object van één soort (`PSET_OWNER_KIND` in `ifcPsets.ts`): het project (`OPS_Project`,
  `OPS_ProjectSettings`, `OPS_StructureMeta`, `OPS_TaskTypes`, `OPS_Library`, het XER-archief, `OPS_RecoveryForeignSource`),
  het live-schema (`OPS_Baselines`, `OPS_SchedulingOptions`, `OPS_SchedulingProfile`, `OPS_ImportProvenance`,
  `OPS_Sequences`), een kalender, een resource of een taak. Alleen zo'n relatie is R. Een registerpset aan een object van
  een andere soort, of een relatie met meer dan één related, is geen R: de pset is dan een vreemd stuk dat byte-gelijk
  meegaat, en een extra relatie naar een eigen pset wordt A. Vroeger was elke registerpset aan elk D-object of het project
  R; de writer schreef zo'n pset daarna op zijn eigen object, en de merge weigerde (`niet-gedragen`, `niet-eenduidig`).
- **Eén keuze per eigenaar en naam** (fixronde 1 van #1641, 7 december 2026). Lezer, indeling, vastzetten, id-plan,
  writer en uitvoercontrole gebruiken dezelfde keuze van pset én relatie:
  - *Welke pset.* Voor het project en het live-schema kiest `readRegisterPset` per naam de eerste pset in
    bestandsvolgorde die aan het eigen `IfcProject` of het eerste live-schema hangt, via elke vorm die de lezer kent:
    een kale verwijzing of een `IfcPropertySetDefinitionSet`, ook in een relatie met meer objecten. De lezer leest op
    de bytes-route precies die pset (ook `OPS_ProjectSettings`, `OPS_Library` en `OPS_Sequences`; bij `OPS_Sequences`
    dus ook als meer bronnen dezelfde property hebben). Een tweede pset met dezelfde naam is vreemd.
  - *Welke relatie.* Per pset is de eigen relatie de eerste `IfcRelDefinesByProperties` in bestandsvolgorde met een kale
    verwijzing (`#n`) als laatste argument en precies één related: de gekozen eigenaar (project, live-schema) of een
    D-object van de soort uit `PSET_OWNER_KIND` (kalender, resource, taak). Elke andere relatie naar die pset (een
    tweede, een gewikkelde, een met meer objecten) is vreemd en gaat byte-gelijk mee. De kale verwijzing komt uit de
    STEP-tokens: commentaar telt als witruimte (fixronde 2 van #1641). De indeling en de merge kiezen die relatie met
    één functie (`ownedRelation` in `classify.ts`).
  - *Vast.* Wijst een ander stuk dan de eigen relatie de pset aan, dan is hij **vast**, voor elke soort eigenaar: P, de
    Ext-wandeling stopt erbij, de merge houdt zijn `#id` en GlobalId (`pinnedPsets`, `WriterMergeIds.pinnedPsetGuids`)
    en de writer schrijft zijn eigen inhoud op die plek (`registerPsetKeys` geeft per naam en eigenaar de sleutels).
    Vreemde leden gaan mee op de vaste pset zelf; het aantal eigenaren telt alleen als de merge een vervangende pset
    via de eigenaren zoekt. Een gemengde relatie naar een vaste pset vergelijkt de eigen pset van het andere object met
    wat de vaste pset in de uitvoer draagt (de eigen properties van de gekozen eigenaar), niet met de vreemde leden.
  - *Geen eigen relatie meer.* Heeft de vaste pset geen eigen relatie, dan laat de merge de relatie van de writer
    vallen, want de bewaarde relatie koppelt hem al. Houdt een bewaarde gedeelde relatie na het wissen van een lid
    alleen de eigenaar over, dan is zij de eigen relatie: merge en uitvoercontrole (c) beslissen dat met dezelfde
    functie (`adoptedRelations`). Houden er meer zo'n relaties alleen de eigenaar over, dan is alleen de eerste in
    bestandsvolgorde de eigen relatie (`ownedRelation`, dezelfde keuze als de indeling); de andere blijven vreemd. (c)
    vergelijkt van de overgenomen relatie de koppeling met de herschrijving en haar naam en omschrijving met de bron.
    Een nieuwe registerpset krijgt nooit de GlobalId van een vreemde registerpset in de bron
    (`WriterMergeIds.reservedGlobalIds`): een losgelaten set houdt de GlobalId die de writer hem eerder gaf.
  - *Niet meer geschreven.* Schrijft de writer een vaste pset niet meer (de laatste baseline gewist), dan verliest elke
    vreemde relatie die hem direct aan zijn eigenaar hangt die eigenaar; een relatie die dan niets meer koppelt, vervalt
    (zo leest de lezer de gewiste gegevens niet terug). Houdt hij daarna, en na de regels voor gewiste objecten, nog een
    vreemde aanwijzing, dan gaat hij met zijn bronbytes mee voor die aanwijzing; anders gaat hij met de wissing weg.
    `releasedPinnedSets` laat de uitvoercontrole een meegenomen set herkennen; de controle van de wijzigingslijst kent
    de eigenaar van een losgelaten set (`pinnedPsetOwner`, dezelfde functie als het id-plan).
  - Met de flag uit leest de lezer elke pset met de naam, zoals main.
- **Register**: een gesloten lijst van de psets en templates die de writer echt schrijft en de lezer echt leest. De code
  haalt hem uit `ifcPsets.ts`; hij wordt niet overgetikt (een handlijst in de voorproef van ronde 5 had markers die geen
  pset zijn en miste `OPS_P6Progress`, `ifcPsets.ts:77, 707`). Een voorvoegsel `OPS_` alleen geeft geen schrijfrecht: een
  onbekende `OPS_AndereTool` is geen R.
- **Properties in het register.** Per pset zegt het register welke properties eigen zijn: de properties die de lezer
  echt gebruikt. Dat is een vaste lijst namen, of een herkenner voor sleutels uit de data:
  - `OPS_Assignments` heeft sleutels uit de data in twee vormen: `<GlobalId van een resource>#n` en de kale GlobalId.
    De kale vorm schreef alleen de writer op main tussen `e1ac01947` en `87ebd4d46` (3 juli 2026); geen release-tag heeft
    hem, maar `live.yml` rolde main uit, dus zulke bestanden kunnen bestaan (fase 0; `ifcReader.ts:3458-3462, 3494`). De lezer zet de `#n`-sleutels per
    GlobalId op volgorde van `n` in een wachtrij en neemt er één per toewijzing van die resource aan de taak
    (`ifcReader.ts:3455-3470, 3489`). Regel: elke sleutel in GlobalId-vorm (kaal of met `#n`) is eigen, ook als het er
    meer zijn dan toewijzingen. Een andere naam (`VendorSecretNote`) is een vreemd lid. Een vreemde `#n`-sleutel zou de
    wachtrij verschuiven, want de lezer sorteert op `n` (`ifcReader.ts:3464, 3494`; proef van Opus, ronde 8).
  - Ook andere psets hebben namen uit de data (fase 0): `OPS_XerSourceArchive` (`ByteChunk000000`,
    `DiagnosticsChunk000000`, …) en `OPS_CustomFields`/`OPS_ActivityCodes` (namen uit `OPS_StructureMeta`, met terugval
    op het eigen template). De herkenner volgt de lezer (`src/services/ifc/foreign/classify.ts`).
  - **Ongebruikte sleutels.** Een sleutel die de lezer niet gebruikt (meer `#n`-sleutels dan toewijzingen van die
    resource aan de taak, of een kale sleutel naast `#n`-sleutels: de lezer neemt de kale alleen als de wachtrij leeg is,
    `ifcReader.ts:3494-3496`) gaat nu bij opslaan verloren, want de writer schrijft één sleutel per toewijzing
    (`ifcWriter.ts:1862-1875`; Terra, review #839). Regel: de app bewaart de waarde van elke ongebruikte sleutel als token
    (`ifcSource.unusedKeys`, per taak en sleutel). De writer schrijft eerst de sleutels voor de toewijzingen en daarna
    de ongebruikte. De writer nummert zijn sleutels met de plaats van de toewijzing in de lijst van de taak
    (`${resGuid}#${index}`, `ifcWriter.ts:1871`). Een ongebruikte `#n`-sleutel houdt haar naam als `n` groter is dan elk
    nummer dat de writer in deze pset schrijft; anders krijgt zij het eerstvolgende nummer daarboven (namen blijven uniek).
    Een kale sleutel houdt haar naam. Zo neemt de
    lezer per toewijzing weer de sleutel die de writer ervoor schreef, en schuift de wachtrij niet. De waarde blijft
    byte-gelijk.
  - `OPS_Timephased` heeft één vaste property `Windows`, met de sleutels in de JSON (`ifcReader.ts:3380-3390`).
    `OPS_TimephasedWindow` heeft de vaste properties `FinishFloor` en `StartAnchor` (`ifcPsets.ts:628-636`). (Sol, ronde 7:
    v7 behandelde ze als `#n`-psets, en een eigen fixture kreeg vreemde leden.)
  - `OPS_ActivityCodes`: de naam van een codetype, met als eerste code een waarde van dat type. `OPS_CustomFields`: de
    naam van een veld. De typen en velden komen uit de JSON in `OPS_StructureMeta`, met terugval op het eigen template,
    in dezelfde voorrang als de lezer (`ifcReader.ts:2202-2246, 2343-2366`).
  - **JSON in eigen properties.** Een aantal eigen properties bevat JSON, onder meer `OPS_StructureMeta`,
    `Baselines` in `OPS_Baselines`, `Windows` in `OPS_Timephased`, de rekenopties en het rekenprofiel
    (`ifcReader.ts:2211, 3396, 3656, 3791, 3874`). De lezer neemt daaruit alleen de sleutels die hij kent, en de writer
    schrijft alleen die terug (voorbeeld: een extra `vendorCoordinationId` in `OPS_StructureMeta` gaat nu verloren,
    `ifcReader.ts:2211-2213`, `ifcWriter.ts:789`; Sol, review #839). De property is P, dus `sourceSlots` en controle 1
    zagen dat niet. Regel: het register noemt elke JSON-property met de sleutels die de lezer leest. Een **onbekende
    JSON-sleutel** bewaart de app als ruw token (JSON-tokenizer van §6.1, na het decoderen van de STEP-tekst; dit gebruik in STEP blijft, ook nu de tokenizer voor
     IFCX-entries vervalt (§6);
    `ifcSource.jsonExtras`, per domeinobject, property en object in de JSON). De writer zet ze terug in hetzelfde
    object, na de bekende sleutels, in hun oorspronkelijke volgorde.
  - **Identiteit per JSON-structuur** (Sol en Terra, review #839, ronde 2: positie als sleutel koppelde vreemde velden aan
    het verkeerde item). Het register legt voor elk object en elke lijst in elke JSON-property vast hoe de app het
    terugvindt; een test faalt als een JSON-property of lijst geen identiteit heeft:
    - een object in een object: aan zijn sleutelpad;
    - een item in een lijst met een sleutelveld: aan dat veld. Bijvoorbeeld baselines aan `id` en de taken daarin aan
      `taskId` (`src/types/baseline.ts`); codetypen, codewaarden en eigen velden aan `id` (`src/types/structure.ts`);
    - een object onder een sleutel uit de data: aan het domeinobject achter die sleutel. In `Windows` van
      `OPS_Timephased` is de sleutel `<resource-GlobalId>#<index>`, en de index volgt de lijst van toewijzingen
      (`ifcWriter.ts:1935`). Bij openen legt de app per sleutel vast welke toewijzing de lezer eraan koppelde; de writer
      schrijft de onbekende sleutels bij dezelfde toewijzing, onder haar nieuwe sleutel. Zo schuiven ze mee als de
      planner een toewijzing toevoegt of verwijdert;
    - een item in een lijst zonder sleutelveld (bijvoorbeeld `Splits` in `OPS_TaskSplits`, `ifcPsets.ts:556-580`, of de
      periodes van een contour), en een item waarvan het sleutelveld in de bron twee keer voorkomt: aan een
      **herkomstmerk** (Sol en Terra, review #839, ronde 3: gelijke waarden zijn geen identiteit; een duurwijziging
      herschaalt alle periodes, `contourEngine.ts:386-410`, en dan kreeg een ander item de oude waarden en de vreemde
      sleutel). Alleen een item met onbekende sleutels krijgt een merk. De lezer zet het als optioneel veld
      `ifcOrigin` op het domeinitem, met als waarde zijn herkomst in de bron: domein-id, property, pad en positie op het
      moment van lezen (bijvoorbeeld `task-ifc-…/Splits/[0]`). Het merk reist mee met het item: door bewerken
      (`rescaleSplitGaps` maakt een nieuw item met `{...g}`; bewerkingen die de lijst opnieuw opbouwen, geven het merk
      expliciet door: `toSplitPieces`/`fromSplitPieces` (`splitEdit.ts:39-67`), `rescaleContourForDuration`
      (`contourEngine.ts:349-369`) en `buildEditedContourPeriods` (`contourEdit.ts:96`); een test eist dat elke
      bewerking op zo'n lijst het merk houdt), door undo (het staat in de domeindata) en door herstel (hieronder).
      Verplaatsen (een onderbreking of periode op de as verschuiven) houdt het merk; een kopie (taak dupliceren, plakken)
      krijgt geen merk. Maakt een bewerking uit één item er twee (splitsen), dan dragen beide het merk; voegt ze twee items
      met een merk samen, dan houdt het nieuwe item geen van beide. In beide gevallen stopt opslaan (hieronder). Gelijke
      waarden gelden nooit als bewijs van dezelfde identiteit; de app paart niet op waarden en niet op volgorde.
      De writer zet de onbekende sleutels van merk M (`ifcSource.jsonExtras[M]`) terug in het item met merk M. Een
      gewoon opslaan schrijft het merk zelf niet, dus zonder vreemd deel blijft de uitvoer byte-gelijk aan nu. De
      herstelsnapshot schrijft het wel, als interne sleutel `"opsOrigin"` in het item; de lezer van het herstel zet het
      terug op het domeinitem en laat de sleutel weg. Na opslaan houdt de nieuwe `ifcSource` de sleutels onder M; wijkt
      de herkomst van een item in de nieuwe bron af van M, dan komt het paar (M, nieuwe herkomst) in `idExceptions`
      (§4.14). `ifcOrigin` lekt nergens uit: `planningCanon` negeert het, de MCP-tools halen het weg uit wat ze teruggeven
      (ook de ruwe lijsten van `readTools.ts:539-547`), en geen export (CSV, MSPDI, XER, pool, *Exporteren zonder
      gebouwmodel*) schrijft het.
  - **Geen veilige koppeling: opslaan stopt.** Elk merk in `ifcSource.jsonExtras` waarvan het domeinobject nog bestaat,
    moet in de uitvoer precies één keer voorkomen. Ontbreekt het (de planner verwijderde de onderbreking met het merk,
    of een bewerking maakte er twee items van), of komt het twee keer voor, dan schrijft de writer niet stil. Hetzelfde
    geldt voor een object met een sleutel dat niet meer in de uitvoer staat terwijl zijn domeinobject bestaat. Opslaan
    stopt vóór het schrijven, met een melding
    die per object noemt welke gegevens van een ander programma verloren zouden gaan, en twee keuzes: *Annuleren*
    (standaard) en *Opslaan zonder deze gegevens*. Kiest de planner het tweede, dan staan ze op de wijzigingslijst
    (*vervallen*) en in `detached`. AutoSave naar het bestand en MCP-opslaan stoppen ook: AutoSave geeft één melding en
    wacht op de planner; MCP krijgt een fout met een vaste code. Verdwijnt het domeinobject zelf (de taak is verwijderd),
    dan vervallen de onbekende sleutels met het object (§4.7), zonder vraag.
  - Dezelfde regel geldt voor property-templates in een template uit het register.
  - Lezer en indeling gebruiken dezelfde herkenner.
  - Bij opslaan vervalt elk vreemd lid dat de herkenner in de uitvoer als eigen zou lezen (wijzigingslijst, met een
    melding). Voorbeelden: de planner maakt een veld "Zone" terwijl een ander programma al een "Zone" op de taak zette
    (`ifcReader.ts:2351`); of de writer schrijft een naam die al als vreemd lid in de pset staat. Zo komen er nooit twee
    properties met dezelfde naam in één pset. (Sol, ronde 6: met *alle* in v6 bleef een `VendorSecretNote` in
    `OPS_Assignments` of `OPS_ActivityCodes` P en ging hij verloren.)
- Het register bevat ook de psetnamen die alleen in `ifcWriter.ts` staan, zoals `OPS_Project` (`ifcWriter.ts:413`,
  `ifcReader.ts:384`); de bouw zet ze in `PSET`. Een test eist dat elke psetnaam die de writer schrijft in het register
  staat.
- De patronen en het register worden in code uit één bron gehaald, die de writer, de indeling en de poorttest delen.
- Een relatie die niet past (een pset van Bonsai, `IfcRelDeclares` project→werkplan van IfcOpenShell, een rel met taken
  én wanden, een `IfcRelAggregates` werkplan→(live-schema, baseline van Bonsai)), is geen R. Zie §4.6 voor gemengde relaties.

**Stap 3 — eigen afsluiting Own.** Own is alles wat vooruit bereikbaar is vanuit D ∪ R, alleen via stukken met een
type in W. Hiermee horen psets, properties, `IfcLagTime`, templates, owner histories, `IfcTaskTime`, tijden en perioden,
en het `IfcProject` met zijn units en context bij Own als alleen eigen stukken ernaar wijzen.

Eén grens: vanuit een pset of template uit het register volgt Own alleen de properties die de lezer leest (stap 2). Een
andere property is een **vreemd lid**: niet Own, dus V (of A). De writer zet zijn `#id` terug in de `HasProperties` van de
opnieuw geschreven pset; `ifcSource.foreignMembers` bewaart die ids per (domeinobject, psetnaam). Heeft de pset geen
eigen properties meer (de planner wist de laatste notitie), dan schrijft de writer haar toch, met alleen de vreemde
leden, zolang het domeinobject bestaat (Fable, Opus en Sol, ronde 8: de writer slaat een lege pset nu over,
`ifcWriter.ts:694, 910`, `ifcPsets.ts:487, 508, 612, 637`, en dan hing het vreemde lid nergens meer aan). Voorbeeld: een
`VendorSecretNote` in `OPS_Calendar` blijft byte-gelijk staan (proef van Sol in ronde 5; in v5 werd hij P en ging hij bij
opslaan verloren). Verdwijnt het domeinobject, dan blijft de property als los stuk staan (§4.7 regel 4).

**Stap 4 — gedeelde context.** Ext is alles wat vooruit bereikbaar is vanuit elk stuk **buiten** Own, plus de doelen
van verwijzingen in bewaarde tokens van constante slots (§4.5). Daartoe hoort de owner history van elk D- en R-stuk van
vreemde herkomst: die blijft staan (§4.5), dus zij en haar persoon, organisatie en applicatie zijn C. Ext loopt door tot het einde (ook de persoon, organisatie en
applicatie achter een gedeelde owner history), **behalve door D en R heen**: een D- of R-stuk houdt zijn `#id`, en wat
erachter ligt (de `IfcTaskTime` van een taak, haar owner history) is van de writer. Een vreemde verwijzing naar een taak
maakt de tijden van die taak dus niet tot context. Zonder deze regel bleef bij elk opslaan per gekoppelde taak een
verweesde `IfcTaskTime` achter (gevonden in ronde 4 met proefbestanden).

**Uitkomst.**

| Klasse | Definitie | Lezer | Schrijver |
|---|---|---|---|
| **P** | D ∪ R ∪ (Own − Ext) | leest | schrijft opnieuw (§4.3–4.5) |
| **C** | (Own ∩ Ext) − D − R | leest (alleen lezen) | byte-gelijk; P verwijst ernaar |
| **A** | buiten Own, met een verwijzing naar een P-stuk | leest alleen `IfcRelAssignsToProcess`/`IfcRelAssignsToProduct` en gemengde relaties (§4.6) | byte-gelijk, tenzij een P-doel verdwijnt (§4.7) of een gemengde relatie wijzigt (§4.6) |
| **V** | de rest | leest niet | byte-gelijk |

Gevolgen:

- Een eigen bestand: alles is Own, Ext is leeg, dus 100 % P.
- Een model zonder planning: D en R zijn leeg, dus alles is V, ook het `IfcProject`. De lezer leest het `IfcProject`
  (er is er precies één) altijd als context, ook als het V is; de writer hangt de nieuwe planning eraan. Na het eerste
  opslaan verwijst een eigen R-stuk ernaar (`OPS_ProjectSettings`), en is het C.
- Een eigen bestand van vóór 3 juli 2026 (writer vóór `87ebd4d46`, dus v2026.7.2 en ouder): niets wijst naar het
  `IfcProject` (geen `OPS_ProjectSettings`, geen `IfcRelDeclares` of `IfcRelAggregates`). Project, eenheden en context zijn
  dan V en de owner history is C; de rest is P (fase 0, `tests/planning/fixtures/oude-tags/`). Het `IfcProject` komt niet
  in D, want dan zou de writer ook het project van een vreemd model herschrijven. Zo'n bestand gaat als een model zonder
  planning: de writer hangt de planning aan dit project en schrijft geen tweede `IfcProject` (§4.4); na het eerste
  opslaan is het project C (besluit wrakko, 9 november 2026).
- Nagerekend met `scripts/proef/classify-v9.py`, dat deze vier stappen uitvoert (fase-0-voorproef, 7 november 2026):
  alle 35 bestanden in `public/examples/`, `examples/` en `docs/superpowers/evidence/` geven 100 % P, zonder vreemde
  leden en zonder vreemde herkomst; acht modellen uit IFC5-development (ook `TeklaHouse.ifc`, 19 MB, 224.496 entiteiten) geven 100 % V; een eigen
  planning samengevoegd met Hello Wall geeft C = alleen project, units en context (9 stukken); de proefbestanden van de
  council geven geen `IfcTaskTime` in C. Uit ronde 5: een onbekende property in `OPS_ProjectSettings` of `OPS_Calendar` is
  een vreemd lid; FS en SS tussen hetzelfde paar taken zijn twee D-relaties; een lege Bonsai-baseline onder het eigen
  werkplan is V, en de aggregatie erboven is een gemengde relatie (A). Uit ronde 6: een `VendorSecretNote` in
  `OPS_Assignments` en in `OPS_ActivityCodes` is een vreemd lid; in het Bonsai-voorbeeld hebben 10 D- en R-stukken
  vreemde herkomst, en hun owner history is C. Het script is een benadering (register uit de
  `OPS_*`-namen in de code, bekende propertynamen = alle tekstliteralen in `src/services/ifc/`); de bouw gebruikt de
  gedeelde bron uit de code.
- Een model met eigen planning (eerder door de app opgeslagen): het `IfcProject` is C (het model wijst ernaar), de eigen
  owner history is P zolang alleen eigen stukken ernaar wijzen, en wordt dan elke keer vervangen. Wijst een vreemd stuk
  er ook naar, dan is hij C en blijft hij staan; de writer schrijft daarnaast zijn eigen P-owner history. Elk opslaan
  vervangt die P-versie, dus er stapelt niets op.
- Een A-stuk wijst alleen naar D (stukken met een stabiel `#id`, §4.3); geen IFC-attribuut wijst naar een relatie. Wijst
  een vreemd stuk naar een hulpstuk, dan is dat hulpstuk in Ext, dus C, en blijft het staan.
- Lezen en schrijven zijn apart geregeld: de lezer mag een A-stuk lezen zonder dat de app het bezit.

### 4.3 Identiteit en ids

- **Zonder vreemd deel** nummert de writer zoals nu, vanaf `#1`. De kaart hieronder wordt dan niet gebruikt (er is
  niets dat naar een id kan wijzen).
- **Met een vreemd deel** houdt elk D-stuk bij opslaan zijn `#id` als het object nog bestaat. De koppeling loopt via een expliciete kaart
  **domein-id → bron-`#id`** (de lezer heeft al `taskStepIdMap` en `resourceStepIdMap`). Zo blijven ook twee objecten
  met dezelfde GlobalId uit elkaar (de lezer maakt daar `-dup-N`-ids van, `ifcReader.ts:466-468`; de writer geeft de
  tweede een nieuwe GlobalId, `ifcWriter.ts:244-253`).
- R-stukken en alle andere P-stukken (hulpstukken) krijgen nieuwe ids vanaf het hoogste id van de niet-P-stukken plus 1,
  en slaan de ids van de D-stukken over. Zo ligt de nummering vast na het eerste opslaan, ook als de writer een nieuw
  D-stuk maakte (bijvoorbeeld een werkplan of kalender in een Bonsai-bestand zonder; Opus, ronde 8). Geen IFC-attribuut wijst naar een relatie, en niets buiten P wijst naar een hulpstuk (§4.2). Nieuwe ids
  breken dus geen verwijzing. Wijst toch een stuk buiten P naar een R-stuk, dan vindt controle 2 de loze verwijzing en
  schrijft de app niets.
- Nieuwe D-objecten (in de app gemaakt) krijgen ook ids uit die reeks.
- Teruggezette stukken (§4.7) krijgen ids boven die van de hulpstukken; een stuk dat nog in de bron staat, houdt zijn id.

### 4.4 De writer met een vreemd deel

- Geen eigen `IfcProject`, units en geometrische context als het project **niet P** is (C, of V bij een model zonder
  planning). De sleutel `_project` wijst naar het bron-id.
- Eigen owner history, persoon, organisatie en applicatie: wel; die zijn P en worden elke keer vervangen.
- Projectgegevens bij een project dat niet P is: de writer schrijft naam, beschrijving, auteur en bedrijf als
  properties in `OPS_ProjectSettings` (`ProjectName`, `ProjectDescription`, `Author`, `Organization`; de pset blijft op het
  project, `ifcWriter.ts:676-694`). De lezer leest ze daar eerst, met terugval op `IfcProject.Name`/`Description` en de
  owner history. Zonder vreemd deel schrijft de writer de naam in het werkplan zoals nu (`ifcWriter.ts:453`).
- Voorbeeld (Opus, ronde 5): een Bonsai-bestand met project 'Proj' en werkplan 'Plan'. Na openen heet het project 'Proj'.
  Na opslaan staat 'Proj' in `OPS_ProjectSettings`, het werkplan heet nog 'Plan', en een herlezing geeft weer 'Proj'. Het
  werkplan houdt zijn naam ook bij elk volgend opslaan, omdat het zijn vreemde herkomst houdt (§4.5).
- Eenheden: de lezer leest niets uit `IfcUnitAssignment` (nagelopen); de writer voegt niets toe aan die van het model.
- Regeleinde: dat van de bron. Uitvoer: een lijst `Uint8Array`-delen, geen grote string.

### 4.5 Planning van een ander programma (Bonsai, Synchro)

Een taak uit Bonsai of Synchro is P en wordt dus opnieuw geschreven. Wat de writer niet kent, mag daarbij niet stil
verdwijnen.

- **Herkomst.** Een object heeft *eigen herkomst* als het slot `OwningApplication` van zijn owner history naar een
  `IfcApplication` met identifier `'OPS'` wijst (`ifcWriter.ts:393`); anders *vreemde herkomst* (ook bij `OwnerHistory = $`). Nieuwe objecten hebben eigen herkomst.
- **De herkomst blijft.** Bij een D- of R-stuk van vreemde herkomst is `OwnerHistory` een constant slot met een `#`: de
  writer schrijft het brontoken terug, en de owner history van het andere programma blijft als C staan (§4.2 stap 4). Zo
  heeft het object na elk opslaan, en na sluiten en opnieuw openen, nog steeds vreemde herkomst. De app past de owner
  history van een ander programma niet aan, ook niet als de planner het object wijzigt (geen nieuwe `ChangeAction`): het
  is een stuk van een ander, en het kan gedeeld zijn. De eigenaar bevestigde dit op 17 november 2026 (§11, punt 8).
  (Fable, Opus en Sol, ronde 6: in v6 zette de writer overal zijn
  eigen owner history; na één opslaan had alles eigen herkomst, en bij het tweede opslaan heette werkplan 'Plan' 'Proj'
  en verdween de `QuantityInProcess` van Bonsai.)
- De lezer bewaart voor elk D-stuk en elk R-stuk **alle** ruwe slot-tokens en het entiteittype, in `ifcSource.sourceSlots`.
  Sleutel: het bron-`#id` (D en R), of het `#id` van de eigenaar (`IfcTaskTime`, `IfcLagTime`).
- Tokens worden per **slotnaam** bewaard, via de descriptor die de lay-out van de bron herkent. Er zijn oude eigen
  lay-outs: `IfcTask` met 12 argumenten tot 2026-07-03 (`ifcReader.ts:1768-1777`), resources met 9 argumenten en het type op
  de plek van `BaseCosts` (`ifcWriter.ts:1727-1728`), `IfcLagTime` met verwisselde argumenten (`ifcReader.ts:1984`). Tokens
  uit een oude lay-out, of uit een stuk met de oude letterlijke codering (`'0.1'`, §4.9), worden niet bewaard.
- **Vier soorten slots.** Elk slot in elke descriptortabel heeft een soort; een test faalt bij een slot zonder soort.
  - **Domein**: de lezer vertaalt het naar een domeinveld. Eigen herkomst: altijd de waarde van de writer. Vreemde
    herkomst: regel A in `.claude/rules/tauri-ifc.md`, de enige uitgewerkte beschrijving van de schrijfbeslissing. Zo
    blijft een Bonsai-`Status` staan.
  - **Afgeleid**: de writer berekent het uit andere gegevens. Altijd de waarde van de writer. Voorbeelden:
    `IfcTaskTime.StatusTime` (`ifcWriter.ts:1542`), `IfcTaskTime.Name`, de naam van `IfcRelNests` bij eigen herkomst (`:1600`),
    StartTime/FinishTime/CreationDate van werkplan en werkschema (`:447-449`), naam en datums van de baselineschema's
    (`:465-466`), `IfcWorkPlan.Name` bij eigen herkomst. Zo blijft een statusdatum niet op de oude waarde staan (Opus,
    ronde 5: in v5 bevroor het brontoken de oude datum).
  - **Constant**: de writer schrijft een vaste waarde (vaak `$`) en de lezer leest het slot niet. Dan het brontoken.
    Voorbeelden: `LongDescription`, `WorkMethod`, `IfcWorkPlan.Name` bij vreemde herkomst. In een bestand van de huidige
    writer is het brontoken al de constante.
  - **Verwijzing** (`OwnerHistory` bij eigen herkomst, `TaskTime`, `Recurrence`, `WorkingTimes`): de eigen
    verwijzing van de writer, met de uitzondering van regel B in `.claude/rules/tauri-ifc.md`.
  - Een brontoken met een `#` blijft alleen staan in een constant slot uit een vaste lijst: `OwnerHistory` bij vreemde
    herkomst, `Creators` van werkplan en werkschema (de writer zet daar `$`, `ifcWriter.ts:208`; besluit wrakko,
    9 november 2026, na fase 0), `IfcConstructionResource.Usage`,
    `BaseCosts` en `BaseQuantity` (de writer zet daar `$`, `ifcWriter.ts:1732`) en `IfcRelAssignsToProcess.QuantityInProcess`.
    Fase 2 maakt de lijst af met het schema. De doelen zijn startpunten van Ext (§4.2). Zo hangt de indeling niet af van
    keuzes die pas bij opslaan vallen.
  - **Afhankelijke slots** (bijvoorbeeld `ObjectType`, verplicht bij `USERDEFINED`, `ifcTaskSlots.ts:333-338`): de
    descriptor schrijft ze samen, zodat de combinatie geldig blijft.
- **Relaties van een ander programma.** Een R-stuk van vreemde herkomst wordt opnieuw geschreven met zijn bewaarde slots
  (GlobalId, OwnerHistory, Name, Description, `QuantityInProcess`). Welke leden erin staan, volgt uit de **huidige
  koppelingen in het domein**, niet uit het bestaan van de objecten:
  - Een lid blijft alleen staan zolang het domein dezelfde koppeling heeft, **zoals de lezer haar vertaalt**: hetzelfde
    type en dezelfde relating. Bij `IfcRelAssignsToProcess`: het paar (taak, resource), zo vaak als het domein die
    toewijzing heeft. Bij `IfcRelAssignsToControl` met een schema: hetzelfde schema. Met een kalender: dezelfde kalender;
    is dat de projectkalender, dan slaat de lezer de relatie over (`ifcReader.ts:3272`) en is de koppeling "volgt de
    projectkalender" (geen eigen `calendarId`). Het lid blijft dan staan zolang de taak of resource geen eigen kalender
    heeft en die kalender de projectkalender blijft. (Opus, ronde 7: anders verviel de kalendertoewijzing van Bonsai al
    bij openen en opslaan zonder wijziging.)
  - Een `IfcRelNests` volgt de ouder: de bewaarde relatie van een ouder krijgt de kinderen die die ouder nu heeft, in de
    volgorde van het domein. Komt er een kind bij of gaat er een weg, dan verandert alleen de ledenlijst.
  - Een lid zonder koppeling gaat eruit (wijzigingslijst niet nodig: het is P). Zonder leden vervalt de relatie.
  - De relaties die de writer zelf maakt, krijgen alleen de koppelingen die in geen bewaarde relatie staan
    (`ifcWriter.ts:1596-1600, 1830-1838`). Zo staat een kind nooit in twee `Nests`, en een toewijzing nooit twee keer.
  - R-stukken van eigen herkomst gaan zoals nu.
  - Voorbeelden (Opus en Sol, ronde 6): een taak een niveau hoger zetten haalt haar uit de `Nests` van Bonsai van de oude
    ouder; een verwijderde toewijzing (`unassignResource`, `resourceSlice.ts:252`) gaat eruit, ook al bestaan taak en
    resource nog; een toewijzing per resource uit Bonsai houdt haar `QuantityInProcess`.
- Het entiteittype komt uit de bron als het domein het niet onderscheidt (een `IfcConstructionProductResource` blijft
  dat, `ifcConstants.ts:52-56`).
- Descriptortabellen: `IfcTask` en `IfcTaskTime` hebben ze al (`ifcTaskSlots.ts:94, 324`). Fase 2 maakt ze voor
  `IfcWorkPlan`/`IfcWorkSchedule` (nu index-helpers in `ifcWorkControlSlots.ts:45-86` en `workControlArgs` in de writer),
  `IfcWorkCalendar`, de resources en `IfcRelSequence`/`IfcLagTime` (nu vaste sjablonen, `ifcWriter.ts:1268, 1675`).
- Wat dan nog verloren gaat, meldt de app bij openen in een lijst. Bekend: een tweede werkplan blijft als vreemd stuk
  staan, maar de app hangt er geen planning meer onder (zijn aggregatie wordt een gemengde of A-relatie, §4.6); vreemde
  vormen van tijdsperioden. Zo presenteert de app de overname niet als verliesvrij (les van IFCCAD). Sinds v20 blijven
  een tweede live-schema van vreemde herkomst (§4.2 stap 1) en `Creators` staan; zij staan niet meer in de lijst.

### 4.6 Koppelingen taak↔bouwdeel en toewijzingen

`IfcRelAssignsToProcess` en `IfcRelAssignsToProduct` met producten erin zijn A. De lezer parseert juist deze A-stukken
met de bestaande `parseSTEP` (een kleine set; de lezer kent `IfcRelAssignsToProduct` nu niet).

- Afgeleide, alleen-lezen weergave per taak: `elementLinks: { direction: 'input' | 'output', target }[]`. `target` is een
  GlobalId (STEP) of een pad (IFCX, §6.4). Bij Bonsai: `ToProcess` = input, `ToProduct` = output. Geen domeinveld, geen
  documentveld; het hoort bij `ifcSource`.
- Taakpaneel: "Gekoppeld aan 12 bouwdelen" (alleen lezen). MCP: veld in `planner_get_task`. Een doel dat niet in het
  bestand staat, toont "niet gevonden".
- **Gemengde relatie**: een relatie die niet R is en een van deze twee vormen heeft:
  - (a) een van de vier structurele typen (`IfcRelAssignsToProcess`, `IfcRelNests`, `IfcRelAggregates`,
    `IfcRelAssignsToControl`), met de relating in D en onder related zowel D-leden als vreemde leden. Voorbeelden:
    resources en producten in één `IfcRelAssignsToProcess`; een `IfcRelAggregates` werkplan→(live-schema, baseline van
    Bonsai).
  - (b) een `IfcRelDefinesByProperties` met een pset uit het register en onder related zowel D-objecten als vreemde
    objecten. Voorbeeld: één `OPS_Calendar` op een kalender én een wand.
- Een relatie met een vreemde relating is nooit gemengd, ook als ze naar D-leden wijst. Voorbeeld:
  `IfcRelAssignsToControl` van een `IfcCostItem` naar taken (5D). Ze is A en valt onder §4.7 (Opus, ronde 5).
- Een gemengde relatie is A. **Lezen** staat los van schrijfrecht: bij (a) leest de lezer de D-leden alsof het een eigen
  relatie is; bij (b) leest hij de properties uit het register voor de D-objecten. Zo leest een kalender zijn
  `HoursPerDay = 8` ook uit een `OPS_Calendar` die hij met een wand deelt (Sol, ronde 5: in v5 las de lezer die pset niet,
  en leidde hij uit 07:00–16:00 9 uur af). `ifcSource` onthoudt per D-lid wat de lezer zo las.
- **Ongewijzigd** betekent: bij (a) dezelfde D-leden; bij (b) de writer zou voor elk D-object dezelfde propertywaarden
  schrijven als de lezer las. Dan schrijft de app geen eigen relatie of pset voor die leden, en blijft het stuk
  byte-gelijk.
- **Gewijzigd**: de app haalt de gewijzigde D-leden uit het stuk (wijzigingslijst) en schrijft voor hen een eigen relatie
  of pset. Bij (b) houdt het vreemde object de oude pset.
- Zo staat een taak of schema nooit in twee `Nests`/`Decomposes`-relaties (die zijn SET [0:1]), en krijgt een object
  nooit twee psets met dezelfde naam.
- **Bewaarde relaties gaan voor** (v20), zolang de plek van het lid in het domein niet verandert. De writer maakt dan
  geen eigen `IfcRelAggregates` of `IfcRelNests` voor een D-object dat al als lid in een bewaarde relatie (A of V) van
  hetzelfde type staat. Hij hangt aan het D-schema (eigen `IfcRelAssignsToControl`) geen taak die zelf, of via een
  voorouder in het domein, in de `IfcRelAssignsToControl` of `IfcRelNests` van een ander live-schema staat. Zo blijven de
  taken van een tweede schema van Bonsai in dat schema, en komt een nieuwe taak zonder zo'n voorouder onder het D-schema.
  Voorbeeld (fase 0, `tests/fixtures/ifc-foreign/council/r6opus-twee-werkplannen.na.ifc`): het D-schema hangt al onder
  een vreemd werkplan; de writer hangt het dan niet ook onder het D-werkplan.
- **Verplaatsen uit een bewaarde relatie** (review van #863, Terra). Krijgt een taak in het domein een andere ouder, of
  wordt ze een wortel-taak of juist niet meer, en staat ze als lid in een bewaarde relatie die haar oude plek vastlegt
  (de `IfcRelNests` of `IfcRelAssignsToControl` van een ander live-schema, of een andere bewaarde `IfcRelNests`), dan
  haalt de writer haar uit die relatie en schrijft hij de nieuwe plek als eigen relatie. Hetzelfde geldt voor een schema
  in een bewaarde `IfcRelAggregates` als het domein het onder een ander werkplan zet. Die wijziging van het vreemde
  stuk staat in de wijzigingslijst (§4.7) en gaat mee met undo: Ctrl+Z zet het lid terug, ook na opslaan, zoals bij
  `detached`. Houdt de relatie geen leden over, dan vervalt ze, ook via de wijzigingslijst. Zonder deze regel bleef de
  taak in de oude relatie en schreef de writer geen eigen nest; na heropenen ontbrak dan de gekozen ouder, want de lezer
  leidt `parentId` af uit taak-naar-taak-nesting (`ifcReader.ts:2393`).
- **Gebouwd in fase 2, PR 8.** De writer haalt een gewijzigd planningslid uit een gemengde of bewaarde relatie en
  schrijft de nieuwe plek of koppeling zelf (`departuresOf`, gedeeld met controle 1). Het stuk staat op de
  wijzigingslijst en telt mee (§4.7). Afwijkingen: een wortel-taak van een tweede schema die een kind wordt, blijft in de
  `IfcRelAssignsToControl` van dat schema staan, zoals op main (knownbug 2356); Ctrl+Z na het opslaan zet het lid niet
  terug in de relatie van het andere programma: `detached` onthoudt alleen wat de regel van §4.7 uit een stuk haalt, want
  terugzetten op aanwezigheid van het object zette een vertrokken lid terug zonder dat de koppeling terugkwam (knownbug
  2355); een gewijzigde gedeelde pset
  (geval b) weigert nog met `gemengde-relatie`, zoals op main (knownbug 2385); de volgorderegel kijkt per relatie
  (knownbug 2386). Een
  vreemd lid dat na opslaan als eigen veld gelezen zou worden (§4.2), vervalt via dezelfde lijst en telling.

### 4.7 Een P-object is verwijderd

Een A-stuk verwijst naar een D- of R-stuk dat in de uitvoer niet meer bestaat. Dan geldt één algemene regel:

1. De verwijzing staat in een lijst: alleen dat lid gaat eruit.
2. De lijst wordt leeg, of het is een enkele verwijzing: het hele stuk vervalt.
3. Een stuk dat naar een **vervallen** stuk verwijst, valt onder dezelfde regel (herhalen tot niets meer verandert).
4. Een stuk waar een vervallen stuk naar verwees, blijft staan (een losse pset is geldig IFC).

Elk gewijzigd of vervallen vreemd stuk staat in de **wijzigingslijst** (id, oude bytes, nieuwe bytes of "vervallen").
Of een attribuut optioneel is, toetst de app niet zelf; `ifcopenshell.validate` in CI vangt de rest (§10). Melding na
opslaan, via het meldingenkanaal, per geslaagde schrijfactie met de naam van het geschreven bestand: "bron.ifc: 3
IFC-gegevens buiten de planning verwezen naar iets wat uit de planning is verwijderd. Ze zijn bij het opslaan aangepast
of verwijderd." Elke geslaagde schrijfactie met een niet-lege lijst waarvoor de telling niet vooraf is getoond, meldt haar eigen telling
(fixronde 3 van #1199); wat die melding niet kan, staat in knownbug 2357. De melding bij het wissen heeft sinds PR 7
de knop *Ongedaan maken* (keuze 8b, §11): dezelfde knop als de melding over de uren van andere resources van main
(`watchNotice` in `otherWorkNotice.ts`). Ze staat er zolang de melding zichtbaar is, de wisstap de stap van Ctrl+Z van
het actieve document is en de flag aan staat, ook na een opslag en tijdens een lopende opslag: Ctrl+Z na opslaan zet de
stukken bij de volgende opslag terug (hieronder). Een nieuwere stap, Ctrl+Z, een ander tabblad of de flag uit haalt de
melding weg; Ctrl+Y meldt opnieuw, met de knop. Bij een volle stapel kan ze ontbreken (knownbug 2357).
Vóór elke handmatige opslag van het document met gewijzigde of vervallen stukken op de lijst vraagt de app eerst of het mag, met hun
aantal (besluit van de eigenaar, 25 november 2026: "1 maar wel met een optie om het niet meer te tonen"); teruggezette
stukken tellen niet mee, dus Ctrl+Z na opslaan en dan opslaan vraagt niets. Een beantwoorde vraag toont de telling vooraf.
Met de vraag uit ("Niet meer vragen", een instelling per apparaat) en bij een export blijft de telling na het opslaan.
Automatisch opslaan stelt zelf de vraag (besluit eigenaar 27 november 2026).
Na *Opslaan* meldt Automatisch opslaan later verlies achteraf zolang hetzelfde
document open is en naar hetzelfde doel schrijft (besluit eigenaar 28 november 2026). Na sluiten, vervangen of een
ander schrijfdoel vraagt het opnieuw. Na *Annuleren* wacht het voor dit document tot de planner zelf opslaat.
Detail: "De vraag vóór het opslaan" in `.claude/rules/tauri-ifc.md`.

Dezelfde regel geldt voor vreemde gegevens **binnen** een eigen stuk: de onbekende JSON-sleutels (§4.2) en de
ongebruikte sleutels in `OPS_Assignments` horen bij hun object en vervallen met dat object. Ze staan dan ook op de
wijzigingslijst (soort *vervallen*) en tellen mee in de melding.

**Ongedaan maken na opslaan.** De app bewaart elk vervallen of gewijzigd vreemd stuk (oude bytes), en van verdwenen
objecten de `sourceSlots`, de `elementLinks`, de onbekende JSON-sleutels, de ongebruikte sleutels en de `foreignMembers` (met de psetnaam waar elk vreemd lid bij hoorde), in
`ifcSource.detached`, zolang het document open is. Ook de bewaarde slots van een vervallen relatie van een ander
programma gaan erin, per koppeling (een toewijzing van Bonsai komt na Ctrl+Z terug met haar `QuantityInProcess` en
GlobalId). (Sol en Opus, ronde 7.) Komt een object met dezelfde
domein-id terug (Ctrl+Z, ook na opslaan), dan zet de writer bij het volgende opslaan die stukken terug, met de
verwijzing naar het huidige `#id` van het object (wijzigingslijst). Zo verliest Ctrl+Z na opslaan niets. Na sluiten van
het document vervalt `detached`; dan kan ook Ctrl+Z het object niet meer terugbrengen.

- Is hetzelfde stuk in twee opslagrondes bewaard, dan komt de oudste versie terug, met alleen de leden die nog bestaan.
- De wijzigingslijst kent drie soorten: *gewijzigd*, *vervallen* en *teruggezet*. Teruggezette stukken staan direct na
  het P-blok (§4.10), met ids boven die van de hulpstukken (§4.3); verwijzingen tussen teruggezette stukken worden
  meegenummerd. Controle 1 rekent ze mee als teruggezet.

Zo is het gebouwd (PR 7, `foreign/detached.ts`). `detached` heeft drie delen:
- **stukken**: per `#id` de oude bytes van een stuk op de wijzigingslijst (een eigen kopie, de oudste versie), met per
  verwijzing naar een D-object diens domein-id. Een stuk dat nog in de bron staat (alleen een lid kwijt), krijgt zijn
  teruggezette bytes op zijn plek en houdt zijn `#id`; een vervallen stuk komt terug direct na het P-blok. Alleen wat de
  regel van §4.7 uit het stuk haalde, telt: leden die het stuk volgens §4.6 verlieten (`departuresOf`), staan niet in de
  bewaarde bytes (knownbug 2355). Wat het stuk
  bij terugzetten nog mist (een object dat nog weg is), gaat eruit volgens dezelfde regel (`applyForeignRule`); dan
  blijft de oudste versie bewaard tot ook dat object terug is.
- **objecten**: per domein-id van een verdwenen object zijn `sourceSlots` en zijn koppelingen. Komt het terug, dan
  schrijft de writer het met de constante slots van de bron (de owner history van het andere programma); de slots met
  domeinvelden krijgen de waarden van de writer. Het taakpaneel leest de koppelingen tussen Ctrl+Z en de volgende opslag
  hieruit.
- **relaties**: per GlobalId een bewaarde relatie van een ander programma (P, met `sourceSlots`) die bij een opslag een
  lid kwijtraakte of verdween, met haar oudste ledenlijst. Komt een lid terug onder dezelfde relating, dan haalt de merge
  het uit de eigen relatie van de writer en zet het terug in de bewaarde relatie, of maakt die opnieuw met haar slots.
  Dat gebeurt na de verliesbewaking, net als het terugzetten van stukken: de verliesbewaking toetst wat de writer zelf
  schreef, en controle 2 de planning na heropenen.

Een teruggezette gemengde relatie (§4.6) laat haar D-leden uit de eigen relatie van de writer vallen, zoals een
ongewijzigde gemengde relatie van de bron. Teruggezette stukken tellen niet mee in de melding na het opslaan. Wat
`detached` nog niet meeneemt, staat in knownbug 2354. Proef: `check-ifc-foreign-detached.ts` (de regel "een tussentijdse
opslag verandert niet wat er aan het eind in het bestand staat" als eigenschap, op `bonsai-4d.ifc`, de pinbron en
`eigen-plus-model.ifc`).

### 4.8 `ifcSource`: waar de bron woont

- Nieuw documentveld `ifcSource` met rol `snapshot: 'none'`, zoals `xerSourceArchive` (`documentContract.ts:298`).
  Niet in undo (§4.7 regelt undo na opslaan).
- Inhoud: de bronbytes (`Uint8Array`), sha256, de kopnaam van het schema (ook `IFC4X3_ADD1`/`TC1`), de stukkenindex
  (`Uint32Array`), de klasse per stuk, de kaart domein-id → bron-`#id`, de A-verwijzingen, `sourceSlots`,
  `foreignMembers`, `jsonExtras` en `unusedKeys` (§4.2), wat de lezer uit gemengde relaties las (§4.6), `elementLinks`, `detached`, `foreign` (is er een vreemd
  deel), het aantal bewaarde vreemde tokens in constante slots, de grootte en wijzigingstijd van het bestand op het eigen
  doel (§4.10), de id-uitzonderingen (§4.14) en het totaal aantal vreemde objecten voor de melding.
- **De nieuwe bron: de kaart uit het schrijfplan, de klassen uit de uitvoer.** De kaart domein-id → `#id` van de nieuwe
  bron komt uit het schrijfplan van de writer, met de ids na de hernummering en de domein-ids van de sessie
  (`writerStepIds` in `checkedOutput`, `mergeWriter.ts`). Anders kregen in de app gemaakte objecten, of een
  `-dup-N`-object met een nieuwe GlobalId, bij elk opslaan een ander id, en verdwenen vreemde koppelingen ernaar (Opus,
  ronde 8). De klassen C, A en V komen uit de scan van de uitvoer; P moet precies samenvallen met de regels die de writer
  schreef, anders weigert de merge met `uitvoer-controle`. `sourceSlots` komt uit de scan van de geschreven stukken van
  vreemde herkomst, `elementLinks` uit de scan van de uitvoer met de kaart van de sessie, en `foreignMembers` zijn de
  bronleden op hun plek in de uitvoer. Bij heropenen deelt de indeling opnieuw in; een test eist dat die uitkomst gelijk
  is aan wat de writer als P schreef.
- **Na elk geslaagd schrijven naar het eigen doel** van het document (Opslaan, Opslaan als, de echte AutoSave naar het
  bestand) vervangt de app `ifcSource` door de uitvoer (die de controles al gescand hebben). Dat gebeurt in dezelfde
  `set()` als het afronden van het opslaan, en los van de dirty-vlag: werkt de planner door tijdens een lange AutoSave,
  dan blijft het document gewijzigd (`commitSavedDocument`, `fileSlice.ts:576-594`), maar de bron is wel de uitvoer op
  schijf. Een export naar een ander doel (`exportAs`, Exporteren zonder gebouwmodel, pool-export) vervangt `ifcSource`
  nooit; anders klopt de sha256 in het manifest niet meer met het eigen doel. Het vervangen neemt `detached` mee: de
  merge zet het in de bron van de uitvoer (`PreparedIfcWrite.source`), dus een export houdt het oude `detached` en Opslaan
  als het nieuwe.
- **AutoSave en een nieuwe bron.** De controle op een verouderde kandidaat (`useAutoSave.ts:155`) eist ook dat
  `ifcSource` nog hetzelfde object is als waarop de kandidaat is gebouwd. Zo schrijft AutoSave geen uitvoer die op een
  oudere bron is gebouwd nadat een handmatig opslaan een nieuwe bron maakte (Opus, ronde 7).
- **De schrijver krijgt `ifcSource` via `IFCSaveSource`.** `IFCSaveSource` is een expliciete `Pick`, met compile-asserts
  gekoppeld aan `IFC_SAVE_KEYS` (`ifcSaveInput.ts:13, 116-126`). `ifcSource` komt in die `Pick`; dan kan geen van de 26
  aanroepen van `buildWriteIFCInput`/`buildExportIFCInput` het veld vergeten (Opus, ronde 5). `buildWriteIFCInput(src, mode)`
  krijgt een verplichte modus: `'merge'` (met het vreemde deel) of `'planOnly'` (alleen planning: Exporteren zonder
  gebouwmodel, ander formaat, pool-export). De schrijflaag weigert een `planOnly`-uitvoer naar het eigen doel van een
  document met een vreemd deel.
- **Twee sleutellijsten.** De compile-asserts eisen dat `IFC_SAVE_KEYS` gelijk is aan `keyof IFCSaveSource`
  (`ifcSaveInput.ts:116-131`); `ifcSource` komt dus in `IFC_SAVE_KEYS`. Nieuw is `IFC_DIRTY_KEYS` = `IFC_SAVE_KEYS` zonder
  `ifcSource`, met een eigen assert. Die lijst gebruiken alle vergelijkingen: `sameIFCSource` (`:135-137`),
  `commitSavedDocument`, `markAutoSaveVersionSaved` (`documentSlice.ts:598-602`) en `recoveryDelta.ts:88`. Het vervangen
  van `ifcSource` maakt het document dus niet opnieuw "gewijzigd": AutoSave blijft niet schrijven. Het herstel krijgt de
  nieuwe sha256 via de metadata van het manifest (`sameMetadata`), niet via een nieuwe snapshot (§4.14).
- **Bronbytes reizen niet mee.** De herstelsnapshot laat `ifcSource` weg, zoals nu `xerSourceArchive` en `xer`
  (`recoverySnapshotInput.ts:12`); anders gaat tot 150 MB elke 10 s naar de worker. De MCP-backup laat de bronbytes ook
  weg (§4.12). Een test eist beide.
- Een bestand dat uit IFC geopend is, heeft altijd een `ifcSource`, ook zonder vreemd deel (voor de constante slots van §4.5).
  Dan is het geheugen klein: een eigen bestand is meestal enkele MB.
- **Eigenaar van de bytes**: de hoofdthread, in `ifcSource`. De scanner draait synchroon (ook in Node en in het herstel)
  of krijgt in een Worker een kopie. Het samenvoegen bij opslaan gebeurt op de hoofdthread met `subarray`, zonder kopie.
  Fase 0 meet of dat bij 150 MB de UI te lang blokkeert; zo ja, dan krijgt een Worker een kopie.
- Geen IFC-bron (nieuw project, import uit CSV/MSPDI/XER): `ifcSource = null`, de huidige route.

### 4.9 Lezen

1. **Openen als bytes.** Elke open-route voor IFC leest bytes: Openen (`tauriBackend.ts:22`, `webBackend.ts:124`,
   `siteBackend.ts:43`), Recent (`tauriBackend.ts:87-90`, `fileSlice.ts:1658`) en externe bronnen
   (`parseExternalSource`, `fileSlice.ts:1500`). De grenzen staan in §4.13.
   `openExampleFromString` (voorbeelden, `helpApi.ts:104`, `useDemoStartExample.ts:49`, `qaScenes.ts:89`) blijft tekst:
   het zijn eigen bestanden in UTF-8. Een voorbeeld met een model (`bouwmodel-ifc4.ifc` in de QA-scènes) gaat via
   dezelfde route met `TextEncoder`; dat is byte-gelijk voor geldige UTF-8.
2. **Scanner** op `Uint8Array` (alle STEP-syntaxis is ASCII), met de index uit §4.2.
3. **Indeling** (§4.2).
4. **Lezer**: de P-, C- en gekozen A-stukken, en de pset met properties onder een gemengde relatie (b), worden gedecodeerd
   (STEP-strings, UTF-8) en gaan door de bestaande `parseSTEP` en lezer.
5. **Codering van strings.** Nu kiest `stringsAreStepEncoded` voor het hele bestand op de eerste OPS-applicatie
   (`ifcReader.ts:1156-1161`). Nieuw: de keuze geldt **per stuk**. Een stuk met een `OwnerHistory`-slot volgt de applicatie
   achter dat slot, los van de klasse van die owner history: OPS met versie `'0.1'` = letterlijk, al het andere = de norm.
   Een stuk zonder `OwnerHistory`-slot (property, `IfcTaskTime`, `IfcLagTime`) volgt het stuk dat ernaar verwijst
   (property → pset; een pset heeft zelf een `OwnerHistory`-slot); een stuk waar niemand naar verwijst, volgt de norm. Staat er in het hele bestand
   geen `IfcApplication`, dan blijft de huidige terugval: met `OPS_`-psets letterlijk (`ifcReader.ts:1161, 3802-3808`). Voorbeelden: in `oud01.ifc` (Opus, ronde 5) wijzen het project en de
   taken naar een `'0.1'`-owner history die C is; de taken en hun psets worden toch letterlijk gelezen, zodat een `\` in
   een JSON-pset heel blijft (Fable en Opus, ronde 6). In `k2.ifc` (Sol) staat de planning op een `'0.2'`-owner history en
   de oude `'0.1'` alleen achter het project: de planning volgt de norm. De writer schrijft elke P-tekst in de huidige
   codering; tokens uit een stuk met de oude codering hergebruikt hij niet (§4.5).
6. **Terugval naar de huidige route (v24, fase 1a; afwijking 7).** De bytes-route valt terug op de route van nu: de bytes
   als UTF-8-tekst naar `readIFC`, met de modelweigering en zonder `ifcSource`. Dat gebeurt in vier gevallen
   (`src/services/ifc/foreign/ifcBytesRoute.ts:77-96`):
   - de bron is groter dan 300 MiB (`IFC_BYTES_ROUTE_MAX_BYTES`, de technische grens, §4.13);
   - de scanner weigert de bytes (§4.1), ook als `readIFC` het bestand wel opent;
   - de kopnaam is geen van de herkende namen van §4.11;
   - de lezer kiest andere taken, resources, kalenders, een ander werkplan of een ander werkschema dan `selectPlanning`
     (een controle na het lezen).

   De scanner is strenger dan `readIFC` (bijvoorbeeld bij een dubbel `#id` of een `#id` boven 2147483647, knownbug 1007).
   Een model dat de scanner niet kan indelen, kan de writer niet byte-gelijk bewaren; dat blijft geweigerd. Een terugval
   opent alleen als de indeling daarna geen C, A of V vindt; anders weigert openen. De uitzondering voor een schema
   (IFC2X3 zonder model) staat in §4.11. Test: `tests/planning/check-ifc-foreign-open.ts`,
   deel 7.

   Uitwerking van punt 4 in fase 1a: de lezer krijgt ook het stuk van het enige `IfcProject` als dat V is (§4.2,
   Gevolgen; `projectContext` in `src/services/ifc/foreign/foreignScan.ts:81`), maar niet zijn eenheden en context. Zo
   houdt een eigen bestand van v2026.7.2 met de flag zijn projectnaam.

### 4.10 Vóór opslaan: de verliesbewaking

De writer schrijft (met een vreemd deel): de kop; de niet-P-stukken die in de bron vóór het eerste P-stuk staan; dan het
hele **P-blok**, zoals de writer het zonder vreemd deel schrijft (D-stukken houden hun `#id`, de rest krijgt ids volgens
§4.3); dan de teruggezette stukken (§4.7); dan de overige niet-P-stukken in bronvolgorde; dan de staart. Heeft de bron
geen P-stuk (een model zonder planning, het eerste wat een planner doet), dan komt het P-blok na het laatste bronstuk,
vóór de staart. Niet-P-stukken blijven
byte-gelijk (A volgens de wijzigingslijst), en hun volgorde onderling verandert niet.

Waarom het hele blok in writer-volgorde (Opus, ronde 7): de lezer haalt veel keuzes uit de bestandsvolgorde. De volgorde
van de wortel-taken komt uit de volgorde van de `IFCTASK`-regels (`ifcReader.ts:1749`, `taskTree.ts:94-98`), de
projectkalender is de eerste `IFCWORKCALENDAR` (`ifcReader.ts:1449, 3256`, `ifcWriter.ts:418`). Met D-stukken op hun
bronplek (v7) kwam een nieuwe taak achteraan en bleef de oude projectkalender de eerste. In writer-volgorde maakt de
samengevoegde uitvoer dezelfde keuzes als de uitvoer zonder vreemd deel. Het D-werkplan is het eerste werkplan van de
bron, dus elk vreemd werkplan staat na het begin van het P-blok, en de lezer kiest na opslaan weer het D-werkplan. Een
test eist voor elke "eerste X"-keuze van de lezer (`ifcReader.ts:267, 438-445, 1377-1378, 1397, 1449, 3256`) hetzelfde
domeinveld bij `merge` en `planOnly`. Voor `:1397` (de eerste owner history, in een model die van een ander) is §4.4 de
voorwaarde: auteur en bedrijf staan dan in `OPS_ProjectSettings`.

Ook de volgorde binnen het blok tegenover de vreemde stukken telt. Gemengde relaties (A) staan na het blok, dus de lezer
leest hun leden na de eigen leden (wachtrij van `OPS_Assignments`, `ifcReader.ts:3494`; `reconstructResourceIds`, `:284`;
`childIds` over meer `Nests`, `:2412`; de kalenderbibliotheek, `:3279`). De writer nummert de `#n`-sleutels daarom in de
volgorde waarin de lezer de leden in de uitvoer tegenkomt. Een bewaarde relatie van een ander programma staat in het
blok direct vóór de relatie die de writer voor dezelfde relating schrijft (bijvoorbeeld `assign_<taak>`,
`ifcWriter.ts:1830-1838`).
Daarna, vóór het wegschrijven, scant de app de uitvoer opnieuw met de scanner. Twee controles:

1. **Vreemd deel.** Elk niet-P-stuk van de bron staat in de uitvoer met hetzelfde `#id`, dezelfde bytes en in dezelfde
   volgorde, op de wijzigingslijst na (gewijzigd, vervallen, teruggezet). Er komt geen ander niet-P-stuk bij, en geen
   `#id` komt twee keer voor. Ook het lidmaatschap blijft: elk vreemd lid hangt in de uitvoer aan dezelfde
   (domeinobject, psetnaam) als in de bron, tenzij het object verdween of het lid volgens §4.2 verviel (Sol, ronde 8:
   zonder deze eis zag controle 1 een losgeraakt vreemd lid niet). Net zo staat elke onbekende JSON-sleutel en elke
   ongebruikte sleutel (§4.2) in de uitvoer met dezelfde waarde in hetzelfde object, tenzij het object verdween. Directe
   vergelijking van bytes. Deze controle vergelijkt de scan van de uitvoer met de index van de bron; ze vangt een fout
   van de writer. Een fout van de scanner zelf vangt controle 3.
2. **Planning.** Twee herlezingen moeten gelijk zijn:
   `planningCanon(read(samengevoegde uitvoer)) === planningCanon(read(writeIFC(dezelfde invoer, zonder vreemd deel)))`.
   Beide lopen door dezelfde writer, dus de normalisatie bij laden speelt geen rol. `planningCanon` is nieuw, in `src/`:
   sleutel = de stabiele domein-ids (afgeleid uit de GlobalId, `stableIdFromGuid`), toewijzingen op (taak, resource) in
   leesvolgorde. `planningCanon` neemt ook de volgorde van wortel-taken en kinderen, de projectkalender en de GlobalIds
   van werkplan en schema's mee. Toegestane verschillen zijn alleen: ids en GlobalIds van hulpstukken, en tijdstempels in
   eigen owner histories. De bestaande `canon` van `check-ifc-roundtrip.ts` sleutelt op WBS-code en
   naam (`:852-881`) en is daarom niet geschikt. Daarnaast: er komen geen loze verwijzingen en geen dubbele GlobalIds
   **bij** ten opzichte van de bron (een bron met dubbele GlobalIds blijft dus op te slaan).

Faalt een controle, dan schrijft de app niets. De melding biedt een uitweg: *Exporteren zonder gebouwmodel*.

**Bestand buiten de app vervangen** (alleen met een vreemd deel). Anders zou Ctrl+S een nieuw model van de architect
overschrijven met het oude. Eerst de controle, dan per opslagroute de garantie (Sol en Terra, review #839, rondes 1 en 2).

- **Controle vóór het schrijven**: de app leest het bestand op het eigen doel en vergelijkt zijn sha256 met die in
  `ifcSource`, altijd, ook als grootte en wijzigingstijd gelijk zijn (een synchronisatiemap kan een ander bestand met
  dezelfde grootte en tijd terugzetten). Verschilt de inhoud, dan schrijft de app niet. Bij Opslaan meldt hij het en
  biedt hij *Opslaan als* en *Opnieuw openen* aan. AutoSave naar het bestand geeft één melding en stopt voor dit
  document tot de planner kiest.
- **Tauri: geen stap vervangt een bestaand bestand** (Sol en Terra, review #839, ronde 3: met twee gewone hernoemstappen
  verving de tweede een nieuw bestand dat na de eerste op het doelpad kwam, en de versie van de architect stond nergens
  meer). plugin-fs kan dat niet voorkomen: `rename` roept `std::fs::rename` aan en vervangt een bestaand doel altijd
  (`tauri-plugin-fs-2.7.1/src/commands.rs:864`); er is geen exclusieve variant en geen harde link. Alleen `writeFile` en
  `open` kennen `createNew`.
  - **Keuze: één smal Rust-commando `place_file_exclusive(from, to)`.** Het plaatst een bestand onder een nieuwe naam en
    faalt als die naam al bestaat, in één atomaire hernoemstap: op Linux `renameat2` met `RENAME_NOREPLACE`, op macOS
    `renameatx_np` met `RENAME_EXCL`, op Windows `SetFileInformationByHandle` (`FileRenameInfo`) zonder vervangen. Kent het
    bestandssysteem zo'n stap niet (`EINVAL`, `ENOTSUP`, bijvoorbeeld op sommige netwerkschijven), dan geeft het de fout
    *niet ondersteund* en verplaatst het niets. Er is geen terugval met `link()` + `unlink()`: die liet een nieuw bestand
    verdwijnen dat tussen de twee aanroepen op het doel kwam (Sol, review #839, ronde 4, met echte bestanden). Het
    commando controleert beide paden tegen de fs-scope van plugin-fs, en het accepteert alleen twee paden in dezelfde
    map waarvan er precies één een eigen hulpbestand is (`save-<id>.ops-save.tmp` of `<naam>.ops-vorige-<id>`; de
    vervanging gebruikt `save-<id>.ops-vorige-<id>`, zie stap 3): in stap
    3 is dat `to`, in stap 4 `from`. Het is het vierde commando en dus publiek oppervlak (AGENTS.md, *Rust is thin*);
    wrakko keurde het goed onder voorwaarden (§11). Waarom niet alleen plugin-fs: de enige exclusieve route daar is
    `writeFile(…, { createNew: true })`, en die kan een bestaand doel niet opzij zetten. Geeft het commando *niet
    ondersteund*, dan laat de app het doel staan en biedt hij *Opslaan als* aan; Opslaan als naar een nieuwe naam gaat
    via het eigen tijdelijke bestand en dit commando, met de directe `createNew` als terugval (zie *Een nieuwe naam*
    hieronder).
  - **Fsync en scope in het commando** (knownbug 1761; 1131 stap 3). De eis noemt stroomuitval, en in stap 4 is het
    doel een vrije naam, waar `auto_da_alloc` van ext4 niet helpt. Daarom legt het commando zelf de inhoud van `from`
    vast vóór de stap (`sync_all`; Windows `FlushFileBuffers`) en de map erna (Unix: `sync_all` op de open map;
    Windows: `FlushFileBuffers` op de open bron na de hernoeming). Faalt alleen die laatste, dan is het bestand wel
    geplaatst; dat is een eigen uitkomst, geen mislukking. De scope is die van plugin-fs `rename` zelf, niet
    nagebouwd: wat de capability voor de aanroepende webview toestaat en verbiedt (`Webview::resolve_command_scope`)
    plus de scope die tijdens het draaien groeit (`fs_scope()`), met de regel van plugin-fs 2.7.1: een verbod in een
    van beide wint, op de padtekst of op het echte pad (met de puntregel uit `plugins.fs`), daarna moet een van beide
    het echte pad toestaan; het echte pad lost ook links in de bovenliggende mappen van een nog niet bestaand pad op.
    Het verbod op de webviewgegevens komt van `fs:default` (`map/**`, op Linux ook `cookies` en `hsts-storage.sqlite`)
    en van de capabilities `webviewgegevens-linux.json` en `-windows.json` (#975, #978): de beschermde mappen zelf, en
    `rename` en `remove` van `$APPLOCALDATA` zelf (buiten die grens: de bovenmappen op Windows, knownbug 1775). Het
    geldt via die scope ook hier; het commando bouwt het niet zelf na.
  - **De grens van het commando** (besluit van de technisch beslisser, 16 november 2026; review #972 rondes 1 en 2).
    Eisen:
    - nooit een bestaand doel vervangen;
    - nooit een pad toelaten dat plugin-fs weigert (de oorspronkelijke `from`/`to`-tekst plus de echte map);
    - een fout van de stap blijft een fout (`EEXIST` is `target-exists`, ook bij hetzelfde inode);
    - na de stap hoogstens één verplaatsing, geen herstel.

    Een bron met meer dan één naam (een harde link) weigert het vóór de stap, met `refused` en de eigen reden
    `hard-linked` (besluit van de technisch beslisser, 18 november 2026; review #991): anders lopen de twee namen na een
    vervanging stil uiteen, en de voorcontrole in TypeScript ziet het aantal op Windows niet (plugin-fs 2.7.1 geeft
    daar `nlink: null`). Het commando leest het aantal van de open bron, in dezelfde lezing als het bestandstype en de
    identiteit (Unix `fstat` op de open descriptor, Windows `nNumberOfLinks` van `GetFileInformationByHandle` op de open
    handle). Precies één naam mag. Nul namen betekent dat de open bron intussen geen naam meer heeft: dan stopt het met
    `source-changed`, zonder iets te verplaatsen, en de aanroeper ruimt niet op naam op (review #996). Een lezing die
    mislukt, geeft `io`. De regel geldt voor elke bron, in stap 3 en in stap 4; een harde link van de bron op het doel
    valt er ook onder (daarvóór gaf Windows daar `placed`, knownbug 1798). Een bestandssysteem dat voor een nieuw
    bestand nul namen meldt, zou de route naar een nieuwe naam laten stoppen (knownbug 1822, niet aangetroffen).

    Buiten de grens (benoemd, knownbug 1799): op Unix kan een partij met hernoemrechten in die map tussen controle en
    stap een ander object onder de hulpnaam zetten. Het commando meldt `source-changed` als het dat achteraf ziet, en
    kan het missen bij een wissel-terug. Op Windows speelt dit niet.

    Waarom: op Linux en macOS hernoemt het systeem op naam, dus een strikte binding bestaat daar niet zonder een omweg
    in twee stappen die alleen Linux heeft. Wie tussen controle en stap een object onder de hulpnaam kan zetten, heeft
    via plugin-fs al dezelfde rechten in de thuismap. Geen `linkat`.

    Ook buiten de grens (benoemd, knownbug 1823; besluit van de technisch beslisser, 18 november 2026, na review
    #996): de weigering van een harde link geldt waar het bestandssysteem het aantal namen eerlijk meldt. SSHFS en
    andere FUSE- of netwerkmounts die harde links verbergen, vallen erbuiten, zonder detectie (SSHFS 3.7.7 meldt ook
    voor een harde link op de server één naam en kan exclusief hernoemen). Waarom: er gaat geen versie verloren, want
    de andere naam houdt de oude inhoud; het geval is zeldzaam (een harde link naar een IFC-bestand op een SSHFS-map);
    mounts herkennen per platform is breekbaar, maakt het commando groter en zou Ctrl+S op elke SSHFS-map uitzetten,
    en dat is erger dan het gat dat het dicht.

    Hoe: eerst de padteksten van de aanroeper zoals plugin-fs `rename` ze toetst (`SafeFilePath`, dan de scope van
    `from` en daarna van `to`; een doel dat nog niet bestaat, maakt Tauri niet canoniek). Dan de map, één keer geopend
    en vastgehouden, met de scope ook op het echte pad van die open map. De bron wordt in die map geopend zonder links
    te volgen en op de open bron gecontroleerd (een gewoon bestand met precies één naam) en vastgelegd. De stap gaat relatief aan de open map (Linux
    `renameat2`, macOS `renameatx_np`); op Windows zijn map en bron geopend zonder `FILE_SHARE_DELETE` en hernoemt
    `SetFileInformationByHandle` de open bron zelf. Na de stap moet op het doel de open bron staan, in de open map en
    via het pad van de aanroeper; anders geeft het commando `source-changed` en raakt het niets meer aan. Die uitkomst
    belooft geen stand op schijf: de app leidt er geen eigendom of opruimen uit af. Geen terugval: wat de stap niet
    kent, geeft *niet ondersteund*. Een netwerkschijf kan een fout geven nadat de hernoeming toch gebeurde; het
    commando vangt dat niet (knownbug 1795).
  - **Een nieuwe naam** (Opslaan als, Exporteren → IFC en `planner_export_ifc` op de desktop; knownbug 1131 stap 4, de
    eerste route op het commando). De app schrijft de hele uitvoer met `createNew` in één aanroep naar
    `save-<id>.ops-save.tmp` in dezelfde map en zet dat met `place_file_exclusive` op de gekozen naam
    (`writeNewUserBytes` in `atomicWrite.ts`). `placed` en `dir-not-synced` zijn klaar; `target-exists` ruimt het eigen
    bestand op en meldt dat alleen een nieuwe naam kan; `unsupported` en `refused` met reden `scope` ruimen op en vallen
    terug op de directe exclusieve aanmaak (één `createNew` op de naam); een andere weigering is een fout, zonder
    opruimen bij `not-regular-file` (bij `hard-linked` wel: dat haalt alleen de eigen naam weg); `source-changed` stopt: niets terugzetten, niets opruimen, geen terugval, en de
    planner hoort dat de app niet weet of het bestand goed is opgeslagen; `io` ruimt op en is een fout. Mag het
    tijdelijke bestand niet ontstaan (`forbidden path`: buiten de thuismap, en sinds plugin-fs 2.7.1 ook in een map
    die via een link naar buiten de thuismap wijst), dan blijft de directe
    aanmaak de weg. Die vervangt nooit een bestand, maar is niet crashvast (knownbug 1131). Na een crash kan er een
    `save-<id>.ops-save.tmp` blijven staan; geen opruimronde bij de start.
  - **Aangesloten** (knownbug 1131 stap 5b, #1008). Ctrl+S en *Opslaan* in de sluitvraag (van een tabblad en van de
    app) op het eigen pad lopen via deze vervanging, binnen één toegelaten schrijfactie van de schrijfcoördinator: van
    de merge tot en met de broncommit, de laatste herstelronde en het wissen van het record. Afsluiten wacht erop en
    laat intussen geen nieuwe schrijfactie toe. Na de eerste herstelronde en vóór het eerste schrijven in de projectmap
    loopt dezelfde doelbewaking als vóór de merge nog een keer (fixronde 1 van #1008): het document is er nog, zijn
    opslagdoel is nog dit pad, de bron is nog de verwachte, en geen ander open document heeft het bestand als bron;
    anders stopt hij zonder te schrijven, met de melding van die bewaking. Volgorde van openen en vervangen: het openen
    van een pad op de desktop (dialoog, neerzetten, Recent) wacht vóór het lezen tot er geen projectbestand meer
    geschreven wordt. Een tabblad dat tijdens de vervanging opengaat, leest dus de nieuwe versie; een tabblad dat er
    vóór de tweede controle al is, houdt de vervanging tegen. Het wachten zit in de openroute, niet in een leesfunctie
    die de vervanging zelf gebruikt, zodat de schrijfrij nooit op zichzelf wacht. Grens: een lezing die al vóór de
    opslag begon en pas na de tweede controle in de store komt, krijgt de oude versie; Ctrl+S in dat tabblad weigert
    dan (knownbug 1837). *Opslaan* in de sluitvraag sluit alleen als de opslag slaagde én hetzelfde document vlak vóór
    het sluiten nog schoon is, gekeken ná het afronden van open veldinvoer (een waarde die tijdens de opslag in een
    veld getypt is, houdt het tabblad en het venster open); Escape verbergt de sluitvraag niet zolang haar opslag loopt. Elke andere uitkomst dan een geslaagde vervanging stopt de opslag met haar
    melding, zonder terugval op de gewone schrijfroutine; een nieuwe naam is een eigen keuze van de planner (*Opslaan
    als*). Na een bewerking tijdens de opslag wordt de geschreven versie de bron en blijft het document gewijzigd; de
    sluitvraag sluit dan niet. Automatisch opslaan naar het bestand gebruikt sinds #804 stap 8 dezelfde vervanging
    (§4.12). Nog niet via de vervanging: Ctrl+S buiten de thuismap (alleen *Opslaan als*).
  - ***Opslaan als* over een andere bestaande naam** (keuze 4, §11; knownbug 1131 stap 8, #1019). Op de desktop, met een
    vreemd deel: de planner bevestigde het vervangen in de bestandskiezer, de app vraagt niets meer. Dezelfde vervanging
    als hierboven (stap 0–6, binnen dezelfde schrijfactie). De app opende dit bestand niet, dus de verwachte inhoud is
    wat de bestandskiezer direct na zijn terugkeer op het doel vond (de sha256 is `vorigeSha256`). Stap 2 vergelijkt het
    doel daarmee; staat er iets anders, dan stopt de opslag met de melding van Ctrl+S en blijft het doel zoals het is.
    De bevestiging in de kiezer geldt voor wat er op het doel staat (besluit van de eigenaar, 19 november 2026): ook een
    gewoon bestand met een gebouwmodel of C/A/V-inhoud wordt vervangen, zonder tweede vraag of melding. Ze hoort bij het
    gekozen pad en de versie die de kiezer daar las (fixronde 1 van #1071). Met de flag aan is er één route voor elk
    document en elke inhoud van het doel (fixronde 2 van #1071): een gewoon bestand dat de kiezer las, gaat langs deze
    vervanging, met die versie als verwachte inhoud; een vrije naam, een link of een map langs de exclusieve aanmaak;
    een onleesbaar doel wordt geweigerd. Een document zonder vreemd deel heeft geen bron in het herstelmanifest: zijn
    vervanging legt alleen het herstelrecord vast (stap 0 zonder `pendingSha256` in het manifest, stap 6 vervalt). De
    bestandskiezer van Ctrl+S bij een document zonder opslagdoel is dezelfde route. Van de doelscan blijft alleen
    een onleesbaar doel over (ook een leesfout; besluit van de technisch beslisser, 20 november 2026: vervangen alleen
    van wat de app gezien heeft); een leesbaar bestand dat geen IFC is, is een gewoon doel. Eén scan van de vastgelegde
    bytes, gedeeld door de controle na de kiezer en die na de eerste herstelronde (was knownbug 1891). De eigen bron
    blijft geweigerd, met een verwijzing naar *Opslaan*; het bestand of de bron van een ander open document krijgt de
    melding van een open tabblad, net als bij Exporteren. Een link naar een modelbestand blijft geweigerd. Ctrl+S met
    een opslagdoel en Automatisch opslaan krijgen die toestemming niet. Daarbij weigert
    de vervanging ook een bestand dat in een ander tabblad open staat, ook een gewone planning zonder vreemd deel
    (fixronde 1 van #1019): na de eerste herstelronde en vóór de eerste schrijfactie in de map. Een vrije naam die een
    ander tabblad nog als pad onthoudt, blijft een vrije naam (fixronde 2). Of er een bestand staat, stelt de app direct na de
    terugkeer van de bestandskiezer vast; een toen leeg pad houdt de exclusieve aanmaak (knownbug 1890). Waar de vervanging
    niet kan (buiten de scope van de kiezer, knownbug 1762; een link of een harde link; een bestandssysteem zonder
    exclusieve stap), blijft de melding dat alleen een nieuwe naam kan; geen terugval. Met de flag uit is alles zoals
    voorheen, ook de volgorde van de weigerredenen. Exporteren → IFC (de planner in het venster) en `planner_export_ifc`
    (alleen met `overwrite: true`) vervangen een bestaande naam bij een document met een vreemd deel langs dezelfde weg
    (besluit van de eigenaar, 21 november 2026; #1179): zonder manifeststap, zonder vastleggen op het document, en niet
    over het eigen bestand van het document.
  - **Stappen.** 0: een eigen herstelrecord voor deze vervanging, `recovery[.<slug>].replace.<id>.json` in de
    appDataDir, met `{ id, path, vorigeSha256, pendingSha256 }`, en in het manifest `pendingSha256` (§4.14). Het record
    staat bewust buiten het manifest (besluit van de technisch beslisser, 18 november 2026, na de review van #991): het
    manifest blijft versie 5, dus een oudere app leest haar herstelset zoals altijd en laat het record staan, en de
    opruiming van gewone snapshots raakt het niet. Kan de app een van de twee niet vastleggen (herstelopslag niet
    beschikbaar of geblokkeerd), dan stopt opslaan hier: zonder record vindt herstel de restbestanden niet terug. De
    melding biedt *Opslaan als* aan. 1: de uitvoer naar `save-<id>.ops-save.tmp` via `createNew` (zoals nu). 2: het doel opnieuw lezen en de
    sha256 van de inhoud vergelijken; anders stopt opslaan (eerste punt hierboven). 3: het doel exclusief verplaatsen
    naar `save-<id>.ops-vorige-<id>` in dezelfde map: kort en los van de doelnaam, zoals het tijdelijke bestand (fixronde 3
    van #1071: achter een geldige naam van 240 bytes paste `<naam>.ops-vorige-<id>` niet meer). 4: het tijdelijke bestand exclusief verplaatsen naar het doel. 5: de sha256 van
    `.ops-vorige` narekenen. Gelijk aan `vorigeSha256`: verwijderen. Anders (een programma schreef via een open handle in
    het oude bestand): exclusief verplaatsen naar `<naam> (versie van ander programma <datum tijd>).ifc` en melden. 6:
    het manifest bijwerken en `pendingSha256` wissen. Het record verdwijnt pas als er geen hulpbestand van de operatie
    meer staat; na `source-changed`, na `target-exists` in stap 4 en als ook het terugzetten faalt, blijft het staan.
  - **Namen van de kopieën** (besluit van de eigenaar, 17 november 2026). De naam zegt wiens versie het is: de versie
    die een ander programma intussen schreef heet `<naam> (versie van ander programma <datum tijd>).ifc`, de eigen
    planning na een crash midden in een opslag heet `<naam> (niet opgeslagen planning <datum tijd>).ifc`. De tijd staat
    met een punt, bijvoorbeeld `Kantoor Zuidas (versie van ander programma 2026-11-17 14.32).ifc`. In een Engelse app
    hetzelfde in het Engels. "Conflictkopie" en "herstelkopie" zijn in dit ontwerp alleen de interne namen voor deze
    twee bestanden; de planner ziet die woorden niet.
  - **Fouten.** Faalt stap 4 omdat er weer een bestand op het doelpad staat, dan stopt opslaan. Alle drie de bestanden
    blijven staan, en de melding noemt de precieze paden: het nieuwe bestand op het doelpad, de uitvoer van de app in
    het tijdelijke bestand en de vorige versie in `.ops-vorige`. Geeft stap 4 `source-changed`, dan stopt de app met een
    onbekende stand op schijf: hij zet niets terug en ruimt niets op, en meldt dat hij niet weet of het bestand goed is
    opgeslagen (knownbug 1744). Faalt stap 4 om een andere reden, dan zet de app
    `.ops-vorige` exclusief terug op het doel; faalt ook dat, dan meldt hij meteen waar de bron nu staat. Faalt stap 3
    (Windows: het doel is open in een ander programma), dan stopt opslaan zonder iets te verplaatsen.
  - **Restbestanden na een crash.** Bij de start, en vóór de app een lokaal pad leest om het te openen (de dialoog,
    neerzetten en Recent gaan door één kern, `readOpenedTauriPath`), handelt hij de records af; voor een pad alleen het
    record van dat pad, en zonder record raakt dat de projectmap niet. Het record van een vervanging die in deze sessie
    nog loopt, laat hij met rust. Hij kijkt alleen naar `save-<id>.ops-save.tmp` en `save-<id>.ops-vorige-<id>` met het id
    uit het record (een record van versie 1, van een oudere app, noemt de vorige versie nog `<naam>.ops-vorige-<id>`); een bestand met een ander id raakt hij niet aan. De naam bewijst geen eigendom (review van #991): de
    app leest de inhoud en vergelijkt de sha256 met het record.
    - `.ops-vorige` heeft `vorigeSha256` en het doel ontbreekt: dit is de versie die stap 3 opzijzette en stap 4 kwam
      niet op het doel. Exclusief terug op het doel; herstel neemt dan de oude bron.
    - `.ops-vorige` heeft `vorigeSha256` en het doel bestaat (met welke inhoud ook, ook `pendingSha256`): blijft staan,
      met een melding, en het record ook. De inhoud van het doel bewijst niet dat stap 4 slaagde: een ander programma
      kan dezelfde bytes daar gezet hebben (stap 4 gaf dan `target-exists`), of de plaatsing gaf een fout terwijl de
      hernoeming toch gebeurde (knownbug 1795). Review van #991, ronde 2. Alleen stap 5 van een lopende operatie, na een
      bevestigde plaatsing in stap 4, wist de gecontroleerde vorige versie.
    - Het tijdelijke bestand heeft `pendingSha256` en het doel ook: een dubbel. Verwijderen.
    - Het tijdelijke bestand heeft `pendingSha256` en het doel niet: de volledige nieuwe planning, en de herstelsnapshot
      kan tot 10 s achterlopen (`useAutoSave.ts:19-27`). Exclusief verplaatsen naar `<naam> (niet opgeslagen planning
      <datum tijd>).ifc` en het pad melden; de kopie blijft tot de planner haar zelf weggooit (Sol, ronde 4).
    - Al het andere blijft staan en de app meldt het pad: een andere inhoud (ook een `.ops-vorige` die een ander
      programma na stap 3 veranderde, of een vreemd bestand onder de tijdelijke naam), een onvolledig tijdelijk bestand
      na een crash in stap 1, iets onleesbaars, of een stap die faalt. Het record blijft dan ook, en de volgende start of
      het openen van het bestand probeert het opnieuw.
    - Weigert plugin-fs het doel of een van de hulpnamen (`forbidden path`), dan doet de app voor dat record niets: geen
      stap en geen melding, en het record blijft voor een latere start met toegang (uitgesteld herstel; review van #1027,
      besluit Trias 19 november 2026). Een weigering bewijst niet dat er niets staat: plugin-fs toetst het pad waar het
      nu werkelijk naartoe wijst, een map die Afhankelijke projecten vrijgaf kan na een herstart ontbreken, en
      `persisted-scope` start bij een onleesbaar scopebestand zonder de bewaarde rechten. Een vervanging die aantoonbaar
      niets schreef (stap 1 geweigerd), wist haar record meteen zelf (knownbug 1902).
    Het record verdwijnt pas als beide hulpnamen aantoonbaar afwezig zijn: de naam zelf wordt getoetst (`lstat`, geen
    link volgen), en elke fout bij die controle telt als "staat er nog". Herstel leidt nergens uit af of een plaatsing
    slaagde; het kijkt alleen per hulpnaam of die er staat en of de inhoud de vastgelegde vorige versie (terugzetten)
    of een dubbel van de nieuwe uitvoer (wissen) is.
  - **Garantie.** Met het commando vervangt of verwijdert de app geen versie van het bestand die hij niet zelf
    gecontroleerd heeft: elke versie die op het doelpad stond, staat daarna nog als bestand (op het doel, als
    `.ops-vorige` of als conflictkopie), of opslaan stopt. Op Unix kan een ander programma via een al geopend
    bestandshandvat in de opzijgezette versie blijven schrijven. Schrijft het na de inhoudscontrole in stap 5, dan kan
    die wijziging verloren gaan wanneer de app de opzijgezette versie verwijdert. Dit geldt ook voor Automatisch
    opslaan via deze vervangingsroute. De app houdt de opruimregel voor voorgangers aan (besluit #1446, 1 december 2026).
    Op een
    bestandssysteem zonder atomaire exclusieve hernoemstap overschrijft de app het bestand niet; daar is alleen
    *Opslaan als* mogelijk. Dat een bestand met een harde link niet vervangen wordt, geldt waar het bestandssysteem het
    aantal namen eerlijk meldt (besluit van de technisch beslisser, 18 november 2026; knownbug 1823): op SSHFS en
    andere FUSE- of netwerkmounts die harde links verbergen, lopen de twee namen bij een vervanging uiteen. Er gaat
    dan geen versie verloren, want de andere naam houdt de oude inhoud; detectie zou breekbaar zijn en Ctrl+S op
    elke SSHFS-map uitzetten.
  - Met een vreemd deel is er geen directe terugval: bij een gelinkt doel (een symlink, of een harde link die het
    bestandssysteem meldt: een gemeld aantal namen groter dan één), buiten de fs-scope, of als een stap faalt, schrijft
    de app niet en biedt hij *Opslaan als* aan (Terra: de huidige terugval in `atomicWrite.ts:105-116, 155-160` past
    niet bij deze garantie). Een harde link die het bestandssysteem verbergt (SSHFS en andere FUSE- of netwerkmounts,
    knownbug 1823) ziet de app niet; daar stopt hij dus niet. Zonder vreemd deel blijft de huidige route.
- **Browser met een bestands-handle (File System Access)**: de browser zet de inhoud pas neer bij `close()` van de
  schrijfstroom. De app leest vlak vóór `close()` het bestand via de handle opnieuw en vergelijkt de sha256. Een wijziging
  tussen die controle en `close()` gaat verloren; de browser kan geen kopie naast het bestand maken en geen voorwaardelijk
  opslaan. Dit racevenster blijft. De app noemt het in de uitleg bij Opslaan in de browser (§4.15) en in de handleiding:
  wie een gedeelde map gebruikt, werkt veilig in de desktop-app.
- **Site**: `siteFileVersion` is een voorwaardelijke opslag bij de host; die weigert een verouderde versie. Dat is een
  harde garantie.
- **Download** (browser zonder handle): overschrijft niets.
- Kosten: twee keer het doel lezen en hashen per opslag. Fase 0 meet dat voor 50, 150 en 300 MB (§4.13).

3. **Alleen in CI**: IfcOpenShell vergelijkt invoer en uitvoer onafhankelijk: alle niet-P-entiteiten op `#id`, type en
   attributen (ook geometrie zonder GlobalId), en de planning via het domein. Plus `ifcopenshell.validate` (§10).

### 4.11 Schema

- Het schema komt uit de kop van de bron en verandert niet. De kopnaam staat in `ifcSource`. `Project.ifcSchema` (drie
  waarden) blijft voor bestanden zonder vreemd deel. Met een vreemd deel staat de keuze in *Projectinstellingen* uit, met
  de reden, en de schemavraag bij opslaan vervalt. AutoSave (`ifcSchemaBlocksSilentWrite`, `useAutoSave.ts:143`) leest
  dan `ifcSource`.
- Herkende kopnamen: `IFC4`, `IFC4X3`, `IFC4X3_ADD1`, `IFC4X3_ADD2`, `IFC4X3_TC1` (nu kent `readFileSchema` alleen drie,
  `ifcReader.ts:1105-1107`).
- **IFC2X3**: zonder `IfcProduct`/`IfcTypeProduct` de huidige route, zoals nu (#292): de planning opent, vreemde gegevens
  gaan bij opslaan verloren, en de app meldt dat bij openen. Mét een model: geweigerd, zoals nu. `IfcTask` en
  `IfcWorkCalendar` zijn in IFC2X3 anders; een mengsel is ongeldig.
- **Onbekend schema**: zonder vreemd deel zoals nu (het bestand opent, opslaan schrijft de standaard,
  `ifcReader.ts:202-207`); met een vreemd deel geweigerd.
- Onder een kop `IFC4X3_ADD1` of `IFC4X3_TC1` schrijft de writer de P-stukken in de vorm van IFC4X3 (voor de
  planning-entiteiten is die gelijk).

### 4.12 Elke route

| Route | Waar | Gedrag met een vreemd deel |
|---|---|---|
| Opslaan, Opslaan als in hetzelfde formaat | `fileSlice.ts` | Volledig bestand (§4.10). Laat de opslag IFC-gegevens buiten de planning vervallen, dan eerst de vraag met het aantal (§4.7), ook in de sluitvraag, bij afsluiten, op de site en bij een download. |
| `exportAs('ifc')` | `fileSlice.ts:1396-1399` | Volledig bestand, zelfde controles; vervangt `ifcSource` niet (§4.8). |
| Exporteren → IFC zonder gebouwmodel | `fileSlice.ts`, nieuw | Modus `planOnly`: alleen P (de huidige uitvoer). Vraag vooraf die dat zegt. |
| `exportProjectWithPool` | `fileSlice.ts:1474` | Een export voor uitwisseling van resources: alleen planning en pool, zonder model, met een vraag vooraf. |
| Opslaan als ander formaat (STEP↔IFCX, CSV, MSPDI, XER) | `fileSlice.ts` | Alleen planning; het model gaat niet mee. STEP↔IFCX: met een vraag vooraf. CSV, MSPDI, XER en het voortgangsblad: geen vraag; de melding na afloop zegt dat alleen de planning is geëxporteerd (besluit van de eigenaar, 16 november 2026; knownbug 1740). |
| Echte AutoSave naar het bestand | `fileAutoSave.ts`, gepland door `useAutoSave.ts` | Volledig bestand, in de achtergrond (besluit van de eigenaar, 16 november 2026; gebouwd in #804 stap 8, achter de flag), via dezelfde vervanging als Ctrl+S (§4.10): browser via de handle, desktop via `replaceOwnPathWithRecovery`. Nooit naar de site en nooit als download. Ritme met een vreemd deel, per document (besluit van de eigenaar, 17 november 2026): opslaan na 30 s rust, en bij onafgebroken doorwerken uiterlijk 5 minuten na de eerste niet-opgeslagen wijziging. Technische ondergrens: een ronde neemt nooit meer dan een tiende van de tijd in; de volgende begint niet vóór tien keer de gemeten duur na het begin van de vorige (die gaat vóór de 5 minuten). Typen in een cel (nog niet vastgelegd) telt als werken: de rust begint opnieuw, de 5 minuten tellen door. Voorrang (besluit technisch beslisser, 19 november 2026): tot het herstel van de vervanging vastligt en er nog niets op het doel geschreven is (de grens `stopBeforeWrite` in de gedeelde vervanging), wijkt de ronde voor Ctrl+S, Opslaan als, een export (een IFC-export al vanaf zijn rekenen), het sluiten van een tabblad en de laatste fase van afsluiten of de updater, ook als die zich melden terwijl het herstel geschreven wordt; er is dan niets geschreven of achtergebleven, het document blijft gewijzigd, en de ronde probeert het na de volgende rustperiode opnieuw (fixronde 1 van de review van #1033). Waar Ctrl+S een vraag zou stellen (geen schrijftoestemming, een te krap anker van een afhankelijk project, dezelfde beoordeling als Ctrl+S), slaat de ronde het document over. De wekker van een gebouwmodel start alleen die documenten; een gewoon document houdt 10 s. |
| Crashherstel (10 s) | `recoverySnapshotInput.ts` | Alleen P + verwijzing naar de bron (§4.14). |
| MCP-backup | `backupService.ts:312` | P + de sha256 van de bron, geen modelkopie. Terugzetten = de planning uit de backup + het vreemde deel van de **huidige** bron van het open document; dat verandert tussen opslagrondes alleen via §4.6–4.7. D-objecten koppelen via de kaart van de huidige bron; een object dat daar niet meer staat, geldt als nieuw. Is er geen open document met een bron, dan zet de app alleen de planning terug, als nieuw document, met een melding. (Fable, ronde 5: met twee bewaarde bronnen was een backup van vóór een agentfout na twee AutoSaves zijn model kwijt.) |
| MCP-bestandstools, `planner_export_ifc` | `mcp/tools/fileTools.ts` | Volledig bestand, zelfde controles. |
| IFC-werkruimte (paneel) | `IFCPanel.tsx:39-58` | Toont alleen de P-stukken, alleen lezen. *Toepassen* staat uit met een vreemd deel (nu zou `applyLoadedProject`/`payloadFromImport` het model laten vallen, `fileSlice.ts:898`). |
| Headless core | `core/index.ts:53`, `api.ts:120` | Nieuw: `openIfcBytes(Uint8Array)` en `toIfcBytes()`. `openIfc(text)`/`toIfc()` blijven en zijn alleen byte-gelijk voor geldige UTF-8 (staat in `docs/headless-kern.md`). Samenvatting krijgt `foreignContent: { format, schema, objectCount } \| null`. Contractwijziging. |
| Headless HTTP-API | `headless/server/server.mjs:269` | Accepteert en levert `application/octet-stream`; `openapi.yaml` bijwerken. |
| Headless MCP-server | `headless/mcp-server/src/{nodeFs.ts:358, backupFs.ts:35}` | Leest en schrijft bytes; synchrone scanner. |
| Site-opslag | `siteBackend.ts` | Bytes in en uit. |
| Voorbeelden | `openExampleFromString` | Tekst (§4.9). |
| Resourcebibliotheek | `libraryIfc.ts` | Ongewijzigd (nooit een vreemd deel). |
| Benchmark, dev-bridge | `benchmark/runner.ts`, `devBridge.ts:89-91` | Tekst, alleen voor ontwikkelaars. `devBridge.saveToPath` weigert een document met een vreemd deel. |

### 4.13 Grootte en geheugen

- Bronbytes één keer in het geheugen (§4.8). Uitvoer = verwijzingen naar de bron plus de P-stukken.
- De Tauri-app draait op WebKit (JavaScriptCore) op Linux en macOS en op WebView2 (V8) op Windows; de browserbuild op V8.
- Twee grenzen, elk op één plek (besluit van de technisch beslisser, 21 november 2026, route A; knownbug 1936):
  - **De drempel voor de waarschuwing**: 150 MiB (binair, 157.286.400 bytes), `IFC_FOREIGN_OPEN_WARN_BYTES` in
    `foreignOpenSize.ts`. Eerste besluit van de eigenaar (21 november 2026): "tot 150 mb, later kunnen we dat nog
    uitbouwen, zorg dat de architectuur flexibel genoeg is om dat alsnog te doen later." Openen weigerde toen daarboven.
    Besluit van de eigenaar van 24 november 2026: "zo laten, kunnen we niet maken dat het toch kan en dan gewoon hier een
    warning van maken dat het heel gevaarlijk is?", met de vorm "Het bestand opent meteen. De waarschuwing blijft staan
    tot je haar wegklikt." Een bestand dat volgens de leesroute een gebouwmodel of vreemde gegevens heeft en groter is
    dan 150 MiB, opent dus gewoon, met een openingsmelding zonder timer die zegt dat opslaan kan mislukken doordat het
    geheugen opraakt en dat recente wijzigingen dan verloren kunnen gaan. Dat het bestand op schijf gelijk blijft, belooft
    ze niet: dat is alleen gemeten voor een stop tijdens het rekenen, vóór het schrijven (knownbug 1936). Zonder timer is
    niet hetzelfde als staan tot je haar wegklikt: de stapel van drie kan haar verdringen (knownbug 2253). De toets
    gebruikt wat de leesroute al weet; geen tweede scan. Een planning zonder gebouwmodel en zonder vreemde gegevens krijgt de waarschuwing niet, en een
    IFC2X3-bestand zonder gebouwmodel evenmin: dat opent via de schematerugval zonder `ifcSource`, met de bestaande
    verliesmelding (§4.11). Elke route die in de app een nieuw document opent, toont haar, en `planner_import_schedule`
    in de app zet haar ook in zijn antwoord. Niet bij het crashherstel (dat opent zijn bron in een eigen context), de
    doelscan, opslaan of headless.
  - **De technische grens van de bytes-route**: 300 MiB, `IFC_FOREIGN_SCAN_MAX_BYTES` in `foreignScan.ts` (de meting van
    fase 0). Daarboven de terugval `te-groot` (§4.9 punt 6). De doelscan, het crashherstel en headless gebruiken alleen
    deze grens.
  Waarom twee: opslaan van een model van 157 MB piekte in de desktopapp op Linux na #1111 op 3,44 / 3,54 / 3,69 GB over
  drie opslagen, bij een maat van 4 GB (meting van 21 november 2026 op main `2d585a295`, knownbug 1936); de eigenaar wilde
  op 21 november een model tot 150 MB, en sinds 24 november daarboven een waarschuwing in plaats van een weigering. Eén
  verlaagde technische grens schoof ook de terugval voor een planning zonder model, het herstel en de doelscan naar
  150 MiB, en daar verloor de app wat main bewaart (review van #1127, ronde 1 tot 3). De uitvoer van opslaan heeft geen
  grens; een bestand dat door opslaan boven de drempel komt, opent daarna met de waarschuwing.

### 4.14 Herstel en een ontbrekende bron

- Herstel zet nu ook het bestandspad en het site-doel terug (`useRecoveryRestore.ts:90`). Zonder bron zou Ctrl+S het
  modelbestand overschrijven met alleen planning.
- Het herstelmanifest krijgt per document een verwijzing `ifcSource: { sha256, size, foreign, foreignTokens, idExceptions,
  pendingSha256?, pendingIdExceptions? }`, als optionele velden binnen manifest versie 5 (besluit 16 november 2026; een
  oudere app negeert ze). Een lopende vervanging op de desktop staat niet in het manifest maar in een eigen herstelrecord
  (§4.10, stap 0; besluit 18 november 2026): één document met een lopende vervanging maakte anders de hele herstelset
  onleesbaar voor een oudere app. De sha256 is die van de huidige bron: het bestand zoals het na het laatste opslaan op
  schijf staat. Opruimen houdt rekening met die verwijzing, zoals nu met `xerArchive` (`recoveryStore.ts:378`).
- **Opslaan en herstel in twee stappen**: vóór het wegschrijven zet de app `pendingSha256` = de sha256 van de nieuwe
  uitvoer in het manifest, samen met `pendingIdExceptions` (hieronder). Na het wegschrijven zet hij `sha256` en
  `idExceptions` op die waarden en wist hij de twee `pending`-velden. Crasht de app
  daartussen, dan accepteert herstel een bestand met `sha256` óf `pendingSha256`. Zo leidt een crash direct na opslaan
  niet tot "bron ontbreekt".
- Het manifest is **best effort**, zoals nu: is de herstelopslag niet beschikbaar (`RecoveryStorageUnavailableError`,
  #582, bijvoorbeeld in een sandbox-iframe) of geblokkeerd, dan slaat de app toch op, zonder de twee stappen. Een crash
  direct daarna kan dan tot "bron ontbreekt" leiden. Uitzondering: het vervangen van een bestand met een vreemd deel in
  Tauri stopt zonder herstelrecord (§4.10, stap 0).
- **Uitzonderingen op de id-kaart, per sha256 in het manifest** (Terra ronde 1; Sol en Terra ronde 2: een kaart in de
  herstelsnapshot liep achter, want na opslaan komt er geen nieuwe snapshot). Herstel bouwt de kaart domein-id →
  bron-`#id` opnieuw op door de bron te scannen; de lezer leidt het domein-id af uit de GlobalId of `OPS_TaskIdentity`.
  Voor de meeste objecten geeft dat het id van de sessie. De uitzonderingen zijn de objecten waarvoor de afleiding een
  ander id geeft dan de sessie had: een `-dup-N`-object dat bij opslaan een nieuwe GlobalId kreeg, en een in de app
  gemaakt object dat bij heropenen een ander id krijgt (`.claude/rules/tauri-ifc.md`, GlobalIds). De writer kent ze bij
  het schrijven: hij leidt voor elk geschreven object het id af zoals de lezer dat zal doen, en noteert elk verschil als
  paar (sessie-id, `#id`). Hetzelfde geldt voor het herkomstmerk van een JSON-item (§4.2): wijkt de herkomst in de nieuwe
  bron af van het merk, dan komt het paar (merk, herkomst) in het lijstje. Dat lijstje (`idExceptions`) is klein en staat in het manifest bij de sha256 waar het bij
  hoort; het nieuwe lijstje gaat als `pendingIdExceptions` mee in de eerste stap, vóór het schrijven. Herstel neemt het
  lijstje van de sha256 die het vindt (`sha256` of `pendingSha256`). Zo hoort bij bron H1 altijd kaart M1, ook na een
  crash direct na opslaan zonder verdere bewerking. Zonder dit lijstje gold zo'n object na herstel als nieuw, kreeg het
  weer een nieuwe GlobalId, en raakten vreemde verwijzingen ernaar los. De rest van `ifcSource` (index, klassen,
  `sourceSlots`, `foreignMembers`, `jsonExtras`, `unusedKeys`, `elementLinks`) bouwt herstel op door de bron te scannen
  en in te delen, gesleuteld op `#id`. Is het manifest niet beschikbaar (best effort, hieronder), dan valt herstel terug
  op de afleiding; dan kunnen alleen de uitzonderingen als nieuw gelden, en meldt de app dat.
- **Tauri**: geen kopie. Herstel leest het oorspronkelijke pad opnieuw en controleert de sha256.
- **Browser met een bestands-handle**: ook geen kopie; herstel leest via de handle en controleert de sha256.
- **Browser zonder handle** (download, site, externe bron): een kopie in IndexedDB, één keer per sha256, asynchroon, vóór
  het manifest dat ernaar verwijst (volgorde van het XER-archief, `docs/xer-recovery-guardrails.md`). Na een nieuw
  opslaan ruimt de app de oude kopie op als geen manifest er meer naar wijst.
- Vindt het herstel geen bron met de juiste sha256, en had het document een vreemd deel (`foreign`), dan krijgt het de
  toestand **bron ontbreekt**. Opslaan, AutoSave naar het bestand en MCP-export naar het oorspronkelijke doel zijn dan
  geblokkeerd. Alleen *Opslaan als* naar een nieuw bestand kan, met een tekst dat het model er niet in zit.
- Zonder vreemd deel (een eigen planning die na een crash verplaatst of gesynchroniseerd is) geldt de huidige route: het
  herstel werkt zonder bron (Opus, ronde 5: anders blokkeerde v5 ook eigen bestanden, tegen doel 5). Alleen als de bron
  tokens van andere programma's in constante slots had (`foreignTokens` > 0), meldt de app dat die bij opslaan kunnen
  vervallen.

### 4.15 Wat de planner ziet

- In de browser, bij Opslaan van een bestand met een model, in de uitleg (niet als vraag): "Wijzigt een ander programma
  dit bestand precies tijdens het opslaan, dan kan die wijziging verloren gaan. Werkt u met een gedeelde map, gebruik
  dan de desktop-app: die overschrijft geen versie die hij niet heeft gecontroleerd."

- Na openen, in de statusbalk: "Dit bestand bevat ook een gebouwmodel en gegevens van andere programma's
  (12.345 objecten). Bij opslaan blijven die ongewijzigd."
- Bij openen, als de overname van planning uit een ander programma iets niet meeneemt: de lijst uit §4.5.
- Vóór het opslaan van het document, alleen als de wijzigingslijst niet leeg is: de vraag uit §4.7, met Opslaan,
  Annuleren en "Niet meer vragen". Na opslaan met de vraag uit, en na een export: de melding uit §4.7.
- Handleiding: `howto-ifc-schema-kiezen` ("Voeg samen als laatste stap") en `docs/ifc-round-trip.md` herschrijven. Nieuwe
  how-to: "Een planning maken in een IFC-bestand met gebouwmodel".

## 5. IFCX: planning lezen en schrijven

### 5.0 Besluiten over het losse planningsbestand

De eigenaar besloot op 25 november 2026 dat de planning in IFCX in een eigen bestand naast het model staat (§6). De app
schrijft dus alleen haar eigen planningsbestand en schrijft nooit terug in een bestand met inhoud van een ander programma.
Voor de rest van §5 betekent dat:

- **Blijft gelden:** alles over het eigen planningsbestand (de kop die de app schrijft, de profielversie, de namespaces,
  de paden, de tabel met nodes, de gedeelde schema's, de vaste vorm en de projectie, §5.4), en de leesregels voor een
  planning van een ander programma (§5.5: welke objecten, de afbeelding op het importcontract, de volgorde, de
  leesregel voor datums, de weigeringen).
- **Vervalt voor het schrijven:** elke regel die zegt dat iets van een ander bij opslaan byte-gelijk in hetzelfde bestand
  blijft staan. Dat zijn: de kop van een andere bron (§5.1), `imports` en `schemas` van de bron (§5.1), vreemde
  bijdragen en `children`-bijdragen van een ander (§5.2), een onbekend veld als token (§5.3, §5.5), `openaec::label` dat
  blijft staan (§5.3), een ander werkplan dat blijft staan (§5.5) en verwijderen dat andere attributen op het pad laat staan (§5.5).
  Het bestand van de ander verandert niet, omdat de app het niet schrijft. Waar zo'n regel hieronder staat, staat erbij:
  *Vervalt voor het schrijven (§5.0).*
- **(a) Bronverwijzing en koppelingen (B2).** De technisch eigenaar koos op 27 november 2026 voor
  `openaec::ops::modelSource` op de node van het werkplan (vorm c). Het schema is een gesloten `Object` met precies
  twee verplichte `String`-velden in `objectRestrictions.values`, in de volgorde `fileName`, `sha256`.
  Het eerste veld bevat één lokale bestandsnaam
  met de extensie `.ifcx` (hoofdletters mogen). Paden, stationsaanduidingen, URL’s en besturingstekens zijn ongeldig.
  Het tweede veld bevat precies 64 kleine hextekens. De app berekent de SHA-256 over alle oorspronkelijke modelbytes,
  vóór het lezen als JSON, en vergelijkt die met de hash van het gevonden bestand. Een pad, bestandshandle of site-id
  blijft lokaal. De bestaande koppelingen naar bouwdelen staan op de taak als `openaec::links` (§6.4).
  De schrijver zet `openaec::ops::document.formatVersion` op `"1.2.0"` precies wanneer de planning een bronverwijzing
  of een modelkoppeling bevat. De kop houdt `ifcxVersion: "ifcx_alpha"` en dezelfde `dataVersion`.
  Eigen planningen zonder bronverwijzing of modelkoppelingen in versie 1.0.0 en 1.1.0 houden hun vorm bij lezen en schrijven.
  De app voegt nooit een import toe. Er is geen derde bestand nodig. Een pakket of manifest (vorm b) komt pas in
  aanmerking voor uitwisseling met een afgesproken ontvanger.

  De onderzochte lezers vinden een los modelbestand op verschillende manieren. In de proef vond buildingSMART
  het geselecteerde model via zijn document-ID. Een import op bestandsnaam faalde. Uit de broncode van openbimrs
  blijkt dat de schijflezer de import als pad gebruikt. Met de model-URN als pad vindt hij `model.ifcx` niet.
  IFC Lite combineerde de gekozen bestanden. Beide beproefde lezers, buildingSMART en IFC Lite, accepteerden een
  onjuiste `integrity`. [Onderzoeksrapport en proefbestanden](../evidence/2026-11-27-ifcx-verwijzing-los-modelbestand.md)
- **(b) Onbekende planningsgegevens (B1).** Op 27 november 2026 koos de technisch eigenaar voor keuze 2. Bij import
  uit een ander programma bewerkt de planner de bekende planning. Een onbekend veld in een gedeeld attribuut of een
  onbekend `openaec::planning::`-attribuut blijft alleen in het oorspronkelijke bestand. Vóór de eerste eigen opslag ziet
  de planner welke soorten of velden daardoor ontbreken in de kopie. De ruwe waarden meenemen zou behoud van de exacte
  JSON-tokens, schemadefinities en eigendom per pad vragen (zo kan `JSON.parse` grote gehele getallen afronden).
  Opslaan weigeren zou gewoon werk blokkeren bij één onschuldig extra veld. Een **eigen** bestand met een hogere
  tussenversie die de app nog niet kent, weigert de app bij openen met `newer-profile`. Zo’n bestand gaat nooit
  via de import voor bestanden van andere programma’s.
- **(c) Opslagbescherming (B3).** De technisch eigenaar besloot op 27 november 2026 de vingerafdruk, de vergelijking
  van de bestandsidentiteit, de eenmalige bevestiging bij omzetten en de alleen-lezen taakindicator uit STEP te hergebruiken.
  Elke opslag- of exportroute die de modelbron als doel kan aanwijzen, gebruikt dezelfde doelbewaking, ook vóór de
  eerste eigen opslag. IFCX krijgt eigen bronmetadata en een apart schrijfdoel voor de planning. De padkaart die
  §5.2 aan `ifcSource` toeschrijft, hoort daarmee bij de IFCX-bronmetadata. `ifcSource` en
  `foreignSourceMark.sourceMissing` blijven voor STEP, waar de app bij het samenvoegen de bewaarde modelbytes nodig
  heeft. Toestemming uit een eerdere STEP-bestandskeuze geeft geen toestemming om de IFCX-modelbron te vervangen.
  De classificatie van een bestaand IFCX-bestand als schrijfdoel (`classifyIfcx`) blijft streng: alleen een bestand in
  de eigen schrijfvorm geldt als eigen bestand dat de app mag vervangen. Dat de app een bestand van een ander programma
  kan openen of importeren, maakt het geen eigen bestand. Voorbeeld: de planner kiest bij *Opslaan als* het IFCX-model
  van een ander project als doel; de app weigert, ook al is dat model nergens als bron geopend.
- **Nog te beslissen door de eigenaar.** Het advies uit het rapport is om de planner bij een ontbrekend model te laten
  doorwerken en de planning te laten opslaan met behoud van de verwijzingen. Bij een nieuwe modelversie is het advies
  om eerst te tonen welke gekoppelde bouwdelen teruggevonden zijn, ontbreken of dubbelzinnig zijn en de nieuwe bron
  bij opslaan pas vast te leggen nadat de planner de uitkomst heeft gezien en de versie heeft aanvaard. Als derde punt beslist
  de eigenaar over de tekst die de planner vóór de eerste eigen opslag ziet over gegevens die alleen in de bron blijven.
- **Wat nu gebouwd is (fase 3):** de lezer opent alleen een IFCX-bestand dat helemaal van Open Planner Studio is, en
  weigert al het andere bij openen (`docs/ifcx-profiel.md`). Tot fase 4 komt een planning van een ander programma dus
  niet verder dan die weigering.

### 5.1 Kop, versie en imports

- **Door de app begonnen**: een nieuw document, of een bron waarvan `header.id` begint met `urn:openaec:planner:`. De app
  schrijft de kop: `ifcxVersion: "ifcx_alpha"`, `dataVersion: "1.0.0"` (de versie van deze dataset, zoals IFC5 het
  bedoelt), `id: "urn:openaec:planner:<project-uuid>"`, `author`, `timestamp` (ISO 8601).
- **Elke andere bron**: de kop blijft byte-gelijk, ook `id`, `timestamp` en extra kopvelden (ifcx-explorer leest
  bijvoorbeeld `openaecComposition`, `graph.rs:78`, en weigert een andere `id` in een pakket, `package.rs:104`). *Vervalt voor het schrijven (§5.0).*
- `ifcxVersion` anders dan `ifcx_alpha`: openen geweigerd, met de gevonden waarde in de melding.
- **Versie van het OPS-profiel**: alleen `openaec::ops::document.formatVersion` op het werkplan. Een hogere hoofdversie dan de app
  kent: openen geweigerd ("gemaakt met een nieuwere versie van Open Planner Studio"). Ook bij een onbekende hogere
  tussenversie weigert de app een eigen bestand bij openen met `newer-profile`, zonder de vreemde import te proberen
  (§5.0, punt b). Regel voor het profiel: een
  tussenversie voegt alleen nieuwe attributen toe, nooit velden binnen een bestaand attribuut. Vindt de lezer toch een
  onbekend veld in een bekend `openaec::ops::`-attribuut, dan behandelt hij het bestand als een nieuwere hoofdversie en
  weigert hij het. Voor de gedeelde `openaec::planning::`-attributen geldt een andere regel (§5.3). Schrijft de app een
  nieuwe gedeelde naam (§5.3), dan gaat de hoofdversie van het profiel omhoog: een oudere app weigert het bestand dan
  met een melding, in plaats van een lege planning te tonen. Ook een `openaec::ops::`-attribuut dat in een nieuwe
  hoofdversie verandert, krijgt een nieuwe naam; anders botsen twee bestanden met een andere hoofdversie in één pakket
  (`SCHEMA_CONFLICT`).
- De weigeringen in deze paragraaf en in §5.3 gelden alleen voor attributen op een pad dat een domeinobject wordt
  (§5.5). Een tweede werkplan met een onbekend veld is vreemd en geeft geen weigering.
- `imports` en `schemas` van de bron blijven staan. *Vervalt voor het schrijven (§5.0).* De app voegt nooit een import
  toe. Voor het modelbestand gebruikt de app de eigen bronverwijzing (§5.0, punt a). ifcx-explorer eist dat elke
  import een document in het pakket is (`MISSING_IMPORT`, `graph.rs:24`), en het IFC-kernschema heet daar anders
  (`"id": "ifc"`). Schema's voegt zij **per attribuutnaam** toe: voor elke naam die zij schrijft en die nog niet in
  `schemas` staat, zet zij de definitie erbij: de `openaec::ops::`-schema's zelf geschreven, de
  `openaec::planning::`-schema's als letterlijke kopie van de gedeelde bron (§5.3). Omdat een naam nooit van schema
  verandert, botst een letterlijke kopie niet met een definitie die via een import binnenkomt. Lezen heeft geen netwerk
  nodig.

### 5.2 Namespace, paden en nodes

Besluit (Ethan, 9 november 2026, op advies van Bjorn, maintainer van IFCCAD en ifcx-explorer): twee namespaces.

- **`openaec::planning::`** voor de algemene planningsgegevens: wat een planning in IFC betekent, los van dit programma
  (taken, relaties, kalenders, resources, toewijzingen, werkplan en schema's, baselines). Andere OpenAEC-programma's
  mogen deze gegevens ook schrijven en lezen; ifcx-explorer leest straks `openaec::planning::activity`.
- **`openaec::ops::`** voor wat alleen Open Planner Studio gebruikt: de profielversie, de plaats in de takenlijst,
  rekeninstellingen, werkregels, eigen velden, codes, weergaven, andere projectinstellingen, en de precisie die de vaste
  vorm van een gedeeld veld niet draagt (§5.3).

De regel voor elk veld uit `DOCUMENT_FIELDS`: heeft het veld een betekenis in IFC 4.3 of in een andere planner (een
duur, een datum, een relatie), dan staat het in `openaec::planning::`; anders in `openaec::ops::`. De verdeling per veld
is werk van fase 3 en staat in de schema's.

- **Paden**: een nieuw object krijgt als pad de UUID van het object, dezelfde 128 bits als de IFC-GlobalId (vorm uit
  fase 0, uitgangspunt kale UUID). Een bestaand pad blijft altijd zoals het in de bron staat, ook `/planning/work-0`.
  Tot de import van vreemde planningspaden in stuk 4 van fase 4 (§8) maakt de eigen schrijver de paden zoals nu uit de GlobalIds.
  De identiteit van een object uit de bron: heeft het **hele** pad de eigen padvorm (uit fase 0: een UUID, eventueel met
  voorloop-`/`), dan die 128 bits; anders een UUID v5 van het hele pad (vaste namespace-UUID van de app). Zo krijgen
  `/a/<uuid>` en `/b/<uuid>` verschillende ids. Bestaat een id al (uit een pad of uit `openaec::ops::task`, bijvoorbeeld
  omdat een ander programma een node kopieerde), dan krijgt het volgende object `-dup-N`, zoals bij dubbele ids in STEP
  (`ifcReader.ts:1731-1734`). Die UUID is
  het domein-id en de GlobalId. `ifcSource` bewaart per
  domein-id het bronpad, en `detached` bewaart het bronpad van een verwijderd object. Van de bron bij IFCX
  blijven twee dingen: deze padkaart, en per bekend veld of het bij openen ontbrak en welke waarde het direct na openen
  had. De bronopslag voor het herschrijven van gemengde IFCX (§6.6) vervalt. De writer kiest het pad uit
  `ifcSource`, dan uit `detached`, en pas daarna een nieuw pad. Zo bevat geen domein-id een `/`, en blijft de identiteit
  gelijk na elke ronde, ook na Ctrl+Z na opslaan en bij opslaan als STEP. Ook de paden in het taakveld van een
  baseline gaan in die kaart, zodat een verwijderde baselinetaak bij elk opslaan hetzelfde pad houdt.
- **Interne id**: wijkt het interne id van een taak af van het id uit haar pad (een taak uit STEP met
  `OPS_TaskIdentity`, `ifcReader.ts:193-199`), dan staat het in `openaec::ops::task`. Koppelingen tussen projecten
  (`src/engine/externalLinks.ts:137-142`) blijven zo werken na STEP → IFCX.
- **Projectkalender**: houdt in het domein het id `cal-default` (`defaultCalendar.ts:20`); `ifcSource` bewaart haar pad.
  De lezer herkent haar aan het verwijsveld naar de kalender in `openaec::planning::workplan`, en zonder dat veld als de
  eerste kalender in bestandsvolgorde, zoals STEP.
- **Verwijzingen** tussen objecten (ouder, voorganger en opvolger, toewijzing, baseline) staan in IFCX altijd als pad.
  Een baseline verwijst met gewone tekst naar haar taken, niet met een verwijzing die moet bestaan: een baseline houdt
  bewust taken vast die al verwijderd zijn (`removeTaskSubtrees`, `src/state/taskTree.ts:186-200`;
  `ifcReader.ts:3615-3619`). De andere eigen verwijsvelden wijzen altijd naar een levend object.
  Interne ids die STEP als id bewaart (`OPS_TaskIdentity`, `TaskGuids` in `OPS_Baselines`, `ifcReader.ts:3618-3660`)
  worden bij schrijven naar IFCX het pad van het object en bij lezen weer het domein-id van dat pad.
- **Planningspad**: een pad met een bekend `openaec::planning::`-attribuut (gesloten lijst, zie de tabel). De app maakt
  geen pad met alleen `openaec::ops::`-attributen.

| Planningsgegeven | Node | Attributen |
|---|---|---|
| Werkplan | `<plan-uuid>` | `openaec::planning::workplan`, `openaec::ops::document` (`formatVersion`, projectinstellingen) |
| Werkschema | `<schema-uuid>` | `openaec::planning::schedule` |
| Taak | `<taak-uuid>` | `openaec::planning::activity`, `openaec::ops::task` |
| Relatie | `<rel-uuid>` | `openaec::planning::sequence` |
| Kalender | `<kal-uuid>` | `openaec::planning::calendar` |
| Resource | `<res-uuid>` | `openaec::planning::resource` (met het resource-subtype als veld) |
| Toewijzing | `<toew-uuid>` | `openaec::planning::assignment` |
| Baseline | `<bl-uuid>` | `openaec::planning::baseline` |

- De app schrijft geen `bsi::ifc::class`. Daarvoor zou een import van het IFC-kernschema nodig zijn (§5.1), en de
  planningsattributen zeggen al wat een node is. Een `bsi::ifc::class` in de bron is altijd een vreemde bijdrage; de app
  neemt haar niet over in het eigen planningsbestand (§5.0).
- De app schrijft een `openaec::ops::`-attribuut alleen als zijn inhoud afwijkt van wat de lezer zonder dat attribuut
  zou afleiden (§5.5): "afwezig blijft afwezig" geldt ook voor een heel attribuut. Lezer en writer gebruiken daarvoor
  één gedeelde afleidfunctie. Een vreemde taak die de planner niet
  aanraakte, krijgt dus geen `openaec::ops::task`. De tabel noemt de
  attributen die er zeker zijn; een relatie, kalender of resource met app-gegevens krijgt `openaec::ops::sequence`,
  `…::calendar` of `…::resource`. Een leeg attribuut alleen als merkteken bestaat niet: eigendom hangt niet af van
  `openaec::ops::` (§6.2).
- **Hiërarchie zonder `children`**: de WBS staat als veld `parent` (het pad van de ouder) in
  `openaec::planning::activity`; de plaats onder de ouder als volgnummer in `openaec::ops::task` (leesregel in §5.5).
  Werkschema,
  toewijzing en baseline verwijzen ook met een pad-veld. De app schrijft geen `children`. Reden: `children` en
  paden met een `/` erin werken niet samen in de IFC5-composer (een pad met voorloop-`/` is nooit een wortel,
  `cycles.ts:50`; `children` naar `/planning/work-0` geeft `Unknown node`, `compose.ts:167`). Zo blijft ook elke
  `children`-bijdrage van een ander byte-gelijk. *Vervalt voor het schrijven (§5.0).*
- De `openaec::ops::`-schema's worden met de hand geschreven, met volledige `objectRestrictions`. Een test valideert de
  eigen attributen van elke uitvoer met de validator van IFC5-development.

### 5.3 Gedeelde planningsschema's

- **Eén bron.** De schema's van `openaec::planning::` hebben één bron, gedeeld met andere OpenAEC-programma's (met Bjorn
  af te spreken, §11). De app neemt ze byte-gelijk over als letterlijke kopie per ontbrekende naam (§5.1). Een eigen afwijkende kopie
  zou ifcx-explorer laten weigeren (`SCHEMA_CONFLICT`, `crates/ifcx-project/src/graph.rs:81-84`).
- **Elke wijziging krijgt een nieuwe naam**, ook een toevoeging van een veld. Dezelfde naam heeft dus altijd hetzelfde
  schema. De lezer blijft oude namen lezen. (Bjorn adviseerde op 9 november 2026 "oude naam blijven lezen" bij een
  andere structuur; dat ook een toevoeging een nieuwe naam krijgt, komt uit council-ronde 9 en staat op de lijst voor
  Bjorn.) Een nieuwe naam verhoogt de hoofdversie van het profiel (§5.1). Een attribuut onder een oude naam schrijft de
  app terug onder die oude naam; een nieuw object krijgt de nieuwste naam.
- **Vaste vorm per veld.** Elk gedeeld veld heeft één vaste waardevorm in het schema; de app schrijft altijd die vorm.
  Voorbeeld: ifcx-explorer leest `start` en `endExclusive` als datum zonder tijd en eist een venster van minstens één
  hele dag (`viewer/src/studios/adapters.ts:403-407`).
- **Projectie.** Draagt de vorm niet alles wat de app weet (het uur), dan staat de precieze waarde in `openaec::ops::`,
  en ligt per gedeeld veld één projectie vast van de precieze waarde naar de vaste vorm. Voor de datums (projectkalender,
  tijd van de app):
  - `start` = de datum van het startmoment;
  - `endExclusive` = de datum van het eindmoment als dat precies 00:00 is, anders die datum plus één dag (dus
    1 juni 07:00–16:00 geeft 1 juni tot 2 juni; ma 08:00 tot wo 17:00 geeft ma tot do);
  - een mijlpaal (eind = start): `endExclusive` = startdatum plus één dag (op de lijst voor Bjorn, §11).
- **Leesregel.** De precieze waarde geldt alleen als haar projectie gelijk is aan het gedeelde veld; anders heeft een
  ander programma het veld veranderd en wint het gedeelde veld. Een automatisch geplande taak van de app waarvan zo een
  datum veranderde, wordt handmatig gepland met de nieuwe datums; anders zet de volgende berekening (F5) haar terug.
  De melding bij openen noemt het aantal zulke taken. Een datum zonder precieze waarde leest de app als 00:00
  van die datum, voor eigen en vreemde taken gelijk (zoals de brug van ifcx-explorer, `adapters.ts:406-407`).
- `openaec::planning::activity` heeft in elk geval `start` en `endExclusive` met de betekenis uit ifcx-explorer
  (`crates/ifcx-reference/src/lib.rs:96-102`). `status` betekent daar de rijpheid van de gegevens (`example`, `source`,
  `derived`), niet de voortgang; wat de app daar schrijft, spreken we af met Bjorn. Voorgangers staan in
  `openaec::planning::sequence`, niet in de taak.
- Er komt geen aparte kopie in `openaec::activity` (dat was open besluit 2; het vervalt).
- **Onbekend veld in een gedeeld attribuut** (een ander programma voegde het toe): de import leest de bekende velden.
  Het onbekende veld blijft alleen in het oorspronkelijke bestand. De planner ziet dit vóór de eerste eigen opslag
  (§5.0, punt b). Een bekend veld met een ongeldige waarde
  (verkeerd type of vorm) geeft wel een weigering, met pad en veld in de melding.
- **Naam van een taak**: het afgesproken naamveld in `openaec::planning::activity` gaat voor op `openaec::label`. De app
  schrijft een nieuwe naam in dat veld; `openaec::label` is vreemd en blijft staan. *Vervalt voor het schrijven (§5.0).*
- **Afwezige velden blijven afwezig.** Een bekend optioneel veld dat in de bron ontbrak, schrijft de app niet zolang
  het domein de waarde na openen houdt. Velden buiten de afgesproken kern zijn optioneel.

### 5.4 Wat wel en niet in IFCX gaat

- Wel: alles wat in IFC4X3 round-tript. Bron: `DOCUMENT_FIELDS` en `IFC_SAVE_KEYS`. Een test eist dat elk veld dat in
  IFC4X3 round-tript, ook in IFCX round-tript.
- Niet: het XER-bronarchief (`xerSourceArchive`). Opslaan als IFCX van een project met zo'n archief geeft vooraf een
  melding: "Het P6-bronarchief gaat niet mee naar IFCX."
- Niet: koppelingen taak↔bouwdeel bij omzetten STEP↔IFCX (het model gaat ook niet mee).

### 5.5 Planning van een ander programma

Besluit (Ethan, 9 november 2026): de app opent een planning die een ander programma in `openaec::planning::` schreef, en
de planner kan die bewerken. Voorbeeld: IFCCAD slaat een gebouw op met tien taken in `openaec::planning::activity`. De
planner opent het bestand, ziet de tien taken in de Gantt en verschuift er een.

Na het besluit van 25 november 2026 (§6, §5.0): de planner kan de ondersteunde planningsgegevens uit een gecombineerd
IFCX-bestand openen en bewerken. Opslaan gebeurt in een eigen planningsbestand; het bestand van IFCCAD verandert niet.
Op het werkplan staat de bronverwijzing uit §5.0 (a). De eigen kopie bewaart de bestaande koppelingen van een taak
naar een bouwdeel (§6.4). De app houdt de modelbron en het schrijfdoel voor de planning apart (§5.0, punt c).
Een eigen bestand met een onbekende hogere tussenversie krijgt bij openen `newer-profile` en komt nooit in deze import.
§10 test dat de modelbron bytegelijk blijft en dat de losse planning opnieuw opent. De tests voor het terugschrijven van
gemengde IFCX vervallen. De punten hieronder zijn leesregels, tenzij er iets anders bij staat.

- **Welke objecten**: zoals `selectPlanning` in STEP (§4.2). Het eerste werkplan in bestandsvolgorde is de planning;
  elke activity wordt een taak, ongeacht het werkplan (zoals `ifcReader.ts:1749`). Een baseline verwijst naar levende
  taken (`BaselineTask.taskId`, `src/types/baseline.ts:2-5`) en maakt een taak dus niet tot baselinekopie; kalenders en
  resources allemaal. Een ander werkplan wordt geen domeinobject; zijn attributen zijn dus vreemd (§6.2) en gaan niet mee
  naar het eigen planningsbestand (§5.0). **Geen werkplan in de bron** (zo schrijft ifcx-explorer nu: 22 taken, nul
  werkplannen): de app maakt bij opslaan een nieuw werkplanpad in het eigen planningsbestand.
- **Afbeelding op het importcontract.** Een taak zonder `openaec::ops::task` leest de app zoals de bestaande brug van
  ifcx-explorer haar nu al aanlevert (`adapters.ts:375-417`): handmatig gepland, met `start` en `endExclusive` als vaste
  datums en de duur als verstreken tijd. Openen verandert die datums dus niet. Verder: het document krijgt
  `recordedTimesOrigin: 'ifc'` (al "verse import van een ander programma", `isFreshImportOrigin`) als het gekozen werkplan
  geen `openaec::ops::document` heeft; `recordedFields` volgt uit de aanwezige velden; het
  `timeModel` is het huidige, zodat er geen omzetting van een oud bestand volgt (`minuteModel.ts:451-454`). De naam
  komt uit het afgesproken naamveld (§11; ifcx-explorer gebruikt nu `openaec::label`).
- **Volgorde**: een volgnummer is de plaats van de taak onder haar ouder. Taken zonder volgnummer vullen de open plaatsen,
  in de volgorde van hun eerste entry. Een volgnummer buiten de lijst komt achteraan. De writer laat een langste deelrij
  van taken die in entryvolgorde en in domeinvolgorde gelijk staan zonder volgnummer, en geeft de andere taken een
  volgnummer (langste stijgende deelrij, in n log n; dezelfde gedeelde afleidfunctie als in §5.2). Bij gelijke lengte
  kiest hij eerst de taken die toch al een `openaec::ops::task` krijgen, daarna de latere entry. Voorbeeld: taken `work-0..3` zonder volgnummer; de planner voegt N in tussen `work-1` en `work-2`. Alleen N
  krijgt volgnummer 2; de andere vullen plaats 0, 1, 3 en 4. Taken die de planner niet aanraakte, houden hun onderlinge
  volgorde en krijgen zo weinig mogelijk volgnummers.
- **Opslaan**: de app schrijft de bekende velden van elk planningsattribuut uit het domein, in de vaste vorm (§5.3), naar
  het eigen planningsbestand. Een bekend veld dat de planner niet aanraakte, houdt zijn waarde, ook na opslaan, sluiten,
  heropenen en opnieuw opslaan. De eigen kopie bevat alleen bekende velden. De onbekende velden blijven in het
  oorspronkelijke bestand (§5.0, punt b).
- **Voorgangers**: zolang de afspraak met Bjorn er niet is (§11), heeft de testfixture haar `predecessor`-velden
  omgezet naar `openaec::planning::sequence`-nodes; een `predecessor` in de activity is een onbekend veld.
- **Verwijderen**: verwijdert de planner zo'n taak, dan staat ze niet meer in het eigen planningsbestand. Het ontwerp liet
  de andere attributen op het pad byte-gelijk staan (§6.2, laatste punt); dat wordt niet gebouwd, want de app schrijft
  het bestand van de ander niet. *Vervalt voor het schrijven (§5.0).*
- **Onbekend `openaec::planning::`-attribuut.** De planner kan de bekende planning bewerken. Vóór de eerste eigen
  opslag ziet hij welke onbekende attributen of velden alleen in het oorspronkelijke bestand blijven en dus in zijn
  kopie ontbreken. Bevat de bron uitsluitend onbekende planningsattributen, dan ziet hij ook dat de app geen bekende
  taken kon inlezen.
- **Melding bij openen.** Heeft het gekozen werkplan geen `openaec::ops::document` of ontbreekt het werkplan, dan
  vermeldt de app bij openen de herkomst uit de kop. Vóór de eerste eigen opslag ziet de planner welke gegevens in de
  bron achterblijven en in de eigen kopie ontbreken. De eigenaar beslist over de schermtekst (§5.0).
  De vroegere melding ging uit van terugschrijven in het geopende bestand. *Vervalt voor het schrijven (§5.0).*
- **Grens**: een programma dat geen vreemde IFCX terugschrijft (IFCCAD kan dat nog niet,
  `docs/experiments/ifccad-document-lifecycle.md:281-288`), laat bij een rondgang de `openaec::ops::`-gegevens vallen.
  Wat het van `openaec::planning::` terugschrijft, leest de app zoals hierboven. De zin over een verzegeld pakket van
  ifcx-explorer dat na opslaan weigert met `CHECKSUM_MISMATCH` (`package.rs:100`) vervalt: de app schrijft niet in zo'n
  pakket. Een pakket of manifest komt pas in aanmerking voor uitwisseling met een afgesproken ontvanger (§5.0, punt a).

## 6. IFCX: alles wat geen planning is, behouden

**Besluit van de eigenaar (25 november 2026): de planning staat in IFCX in een eigen bestand naast het model.** De app
schrijft een IFCX-bestand met alleen de planning, als eigen laag, en herschrijft het bestand met het gebouwmodel niet. Dat
is dezelfde keuze als voor IFC (STEP) op 16 november 2026 (§11): standaard een eigen bestand, met het bestand van de
architect als modelbron. De eigenaar koos dit boven "alles in één bestand".

Wat dat voor deze paragraaf betekent:

- §6.1 tot en met §6.3 en §6.6 beschrijven "alles in één bestand": een IFCX-bestand met vreemde inhoud openen, bewerken en
  byte-gelijk terugschrijven. Dat wordt **niet gebouwd**. De tekst blijft staan als vastlegging van wat is onderzocht en
  waarom het groot is (tokenizer voor IFCX-entries, eigendom per bijdrage, de bron bij IFCX). De JSON-tokenizer zelf
  blijft nodig voor één STEP-tekstwaarde (`jsonExtras`, §4.2). Wat dit besluit in §5 verandert, staat in §5.0.
- Wat overblijft, staat in §8 bij fase 4: de planningslaag verwijst naar het modelbestand via het bronattribuut op
  het werkplan (§5.0, punt a). Fase 4 leest bestaande taak-bouwdeelkoppelingen, houdt ze zichtbaar en bewaart ze
  in het eigen planningsbestand (§6.4). Koppelingen aanmaken en bewerken valt onder
  #748.
- De bronopslag voor het herschrijven van gemengde IFCX vervalt. §5.2 blijft eisen dat bestaande planningspaden bij
  opslaan en heropenen gelijk blijven.

### 6.1 Entries als tokens

- Een JSON-tokenizer op bytes vindt de grenzen van `header`, `imports`, `schemas` en elke entry in `data`.
- Per entry decodeert hij de structuur: `path`, de sleutels en waarden van `children` en `inherits`, en de **gedecodeerde
  namen** van de attributen (dus ook een ontsnapte naam als `"openaec::planning::activity"`). De waarden van attributen blijven
  ruwe bytes.
- Alleen de waarden van eigen attributen worden geparsed, per veld, met het ruwe token van elk veld erbij. Geen
  JSON-parser die getallen kan veranderen raakt vreemde waarden of onbekende velden.

### 6.2 Eigendom per bijdrage

Eigendom hangt alleen af van wat de app als domeinobject leest, nooit van een merkteken. Daardoor is het eigendom
hetzelfde vóór en na opslaan, en na heropenen.

- **Eigen bijdragen**: bekende `openaec::planning::`- en `openaec::ops::`-attributen op een pad dat een domeinobject wordt
  (§5.5), zonder hun onbekende velden.
- **Vreemde bijdragen**: al het andere. Ook een bekend attribuut op een pad dat geen domeinobject wordt (een tweede
  werkplan, een losse `openaec::ops::task` zonder activity), een onbekend attribuut in de bekende namespaces,
  `openaec::activity`, `children`, `inherits` en `bsi::ifc::class`.
- **Meer bijdragen van hetzelfde attribuut op één pad**: IFC5 laat het laatste hele attribuutobject winnen
  (`compose.ts`). Alle bijdragen van een eigen attribuut op een pad zijn eigen; de lezer neemt de waarde van de laatste.
  De eerdere bijdragen zijn **overschaduwd**: ze hebben geen effect, maar hun onbekende velden zijn gegevens van een ander
  (Sol, review #839: de eerste bijdrage met `vendorCost`, de tweede met `vendorRevision`). De writer behandelt een
  overschaduwde bijdrage daarom als een vreemde bijdrage: byte-gelijk op haar plek. De nieuwe waarde schrijft hij op de
  plek van de laatste bijdrage, met de onbekende velden van die laatste bijdrage, zodat zij blijft winnen. Heeft een eigen
  attribuut overschaduwde bijdragen, dan schrijft de writer het altijd, ook als "afwezig blijft afwezig" (§5.2) het
  anders zou weglaten, met de waarden uit het domein. Anders werd een oudere bijdrage weer actief (Sol, review #839:
  taak A had eerst volgnummer 2 en later 1; naar de eerste plek verplaatst viel `openaec::ops::task` weg en gold weer 2,
  dus `B, C, A`). Omdat de eerste
  bijdrage blijft staan, verandert de volgorde van eerste entries niet (werkplan W1, W2 en nog een W1: W1 blijft de
  planning).
- **Onbekende velden horen bij hun object** (één regel voor bewerken en verwijderen; Sol en Terra, review #839).
  Zolang het object bestaat, blijven ze staan: in de herschreven laatste bijdrage als tokens, in overschaduwde
  bijdragen byte-gelijk. Verwijdert de planner het object, dan vervallen al zijn eigen bijdragen, ook de overschaduwde,
  met hun onbekende velden. Een attribuut met alleen onbekende velden laten staan kan niet: dan is het pad bij heropenen
  weer een planningspad en komt de taak terug. Dit is dezelfde regel als in STEP, waar een verwijderd object zijn
  `sourceSlots`, onbekende JSON-sleutels en ongebruikte sleutels meeneemt (§4.7). Wat wel blijft: vreemde attributen op
  hetzelfde pad (§4.7 regel 4). De vervallen onbekende velden staan op de wijzigingslijst (melding na opslaan, zoals
  §4.7) en in `detached`: Ctrl+Z na opslaan zet de bijdragen terug, de overschaduwde direct vóór de eigen entry van het
  object, in hun oude volgorde.
- **Velden**: bekende velden schrijft de writer uit het domein in de vaste vorm (§5.3). Omdat de lezer elke andere vorm
  weigert, geeft een onveranderd veld dezelfde waarde; een brontoken per bekend veld is niet nodig. Per (pad, attribuut)
  bewaart de app alleen welke bekende velden afwezig waren, met hun domeinwaarde na openen (§5.3).
  Onbekende velden zijn byte-gelijke tokens in hetzelfde attribuut, in hun oorspronkelijke volgorde, na de bekende
  velden. Vervalt het object, dan vervallen ze mee (zie "Onbekende velden horen bij hun object").
- Een entry zonder eigen bijdragen: **byte-gelijk**, op zijn plek.
- Een entry met alleen eigen bijdragen: opnieuw geschreven, **op dezelfde plek**. Een overschaduwde bijdrage in die
  entry blijft als token staan (zie hierboven).
- Een gemengde entry: de app schrijft hem op zijn plek terug zonder de eigen bijdragen, en zet de eigen bijdragen in een
  eigen entry **direct erna**. De vreemde attribuutwaarden en de vreemde `children`/`inherits` zijn byte-gelijke tokens;
  alleen de omlijsting van de entry (accolades, komma's) wordt opnieuw gemaakt. Omdat de eigen entry direct na de
  gemengde komt, verandert de voorrang tegenover alle andere entries niet (een latere vreemde `children.sub = null` houdt
  zijn werking).
- Nieuwe eigen entries komen achteraan.
- De app schrijft alleen op planningspaden die een domeinobject zijn, op nieuwe paden, en een lege entry op een pad
  volgens de regel hieronder.
- Vervalt een planningspad (taak verwijderd), dan blijven vreemde bijdragen op dat pad byte-gelijk staan, zonder melding
  (een node met alleen vreemde attributen is geldige IFCX). Dat sluit aan bij §4.7 regel 4.
- **Verwijzingen naar een verwijderd pad**: zou een bronpad na verwijderen geen entry meer hebben, en komt het pad nog
  voor als gedecodeerde tekenreeks in een vreemde bijdrage in de uitvoer (in `children`, `inherits`, een
  `Reference`-veld, `openaec::links`, of een onbekend veld van een eigen attribuut, zoals `predecessor`), dan schrijft de app op de plek van de eerste vervallen entry een lege entry
  `{"path":"…"}`. De tokenizer decodeert daarvoor alleen de tekenreeksen, ook met ontsnapte tekens als `\/` of
  `\u002f`; getallen en andere tokens blijven ongemoeid, en vreemde schema's zijn niet nodig. ifcx-explorer weigert
  anders met `MISSING_REFERENCE` (`graph.rs:188-194`). Ctrl+Z na opslaan zet de taak terug op dat pad (`detached`, §5.2).
  Verwijzingen uit andere documenten in een pakket ziet de app niet (grens, §5.5). Fase 0 controleert dat de gepinde versie van
  ifcx-explorer een entry zonder `attributes` accepteert.

Voorbeeld van een gemengde entry, vóór en na opslaan (de taak is hernoemd):

```json
{"path":"0f2c…","attributes":{"openaec::planning::activity":{"name":"Fundering"},"openaec::label":"F1"}}
```
wordt
```json
{"path":"0f2c…","attributes":{"openaec::label":"F1"}},
{"path":"0f2c…","attributes":{"openaec::planning::activity":{"name":"Fundering en kelder"},"openaec::ops::task":{…}}}
```
(Een `bsi::ifc::class` in de bron zou in de eerste entry blijven staan, als vreemde bijdrage.)

### 6.3 Controles

1. **Vreemd deel**: alle entries met vreemde bijdragen staan in dezelfde volgorde, met dezelfde vreemde tokens; een
   entry zonder eigen bijdragen is byte-gelijk; elk onbekend veld in een eigen attribuut staat byte-gelijk in hetzelfde
   attribuut op hetzelfde pad, zolang het object bestaat; elk bronpad dat als gedecodeerde tekenreeks in een vreemde
   bijdrage of een onbekend veld staat, bestaat als pad; eigen entries bevatten alleen eigen attribuutnamen en geen `children` of `inherits`;
   een lege entry staat alleen op een vervallen bronpad; kop (behalve in een document dat de app begon), `imports` en `schemas` van de bron zijn byte-gelijk op de
   toevoegingen uit §5.1 na.
2. **Planning**: twee herlezingen, zoals §4.10.

Een aparte compositiecontrole bij opslaan is niet nodig: omdat de vreemde entries in dezelfde volgorde en byte-gelijk
blijven, en eigen bijdragen direct na hun gemengde entry komen, volgt de vreemde compositie uit controle 1. De tests in
§10 vergelijken wel de compositie per pad met de IFC5-flattener (`FlattenCompositionInput`, `compose.ts:60`).

### 6.4 Koppelingen in IFCX

Een bestaande koppeling van een taak naar een bouwdeel staat op het taakpad in de lijst `openaec::links` als
`{"relation":"schedules","target":"<exact modelpad>"}`. De app leest haar als `elementLinks` met richting `output`.
Bij opslaan schrijft de app de bestaande koppelingen in dezelfde vorm op het taakpad in het eigen planningsbestand,
met de schemadefinitie van `openaec::links`. Het veld `target` heeft het type `Reference` en verwijst naar een extern
doel in het modelbestand. Ook als het bouwdeel ontbreekt, bewaart de planning het exacte doelpad. Voor zo'n extern doel
geldt een eigen toets op de vorm van het pad. De toets die voor een verwijzing naar een taak of kalender eist dat het
doel in het planningsbestand bestaat (§5.2), geldt hier niet.

De app vergelijkt eerst het exacte pad in de lokale `data` van het modelbestand. De waarde van `bsi::ifc::class.code`
moet daar een product of producttype aanduiden volgens dezelfde klassegrens als bij STEP (`IfcProduct` of
`IfcTypeProduct`). Een doel of klasse die alleen via een import beschikbaar is, telt niet mee (§6.5). Voor een
verplaatst doel mag de app een GlobalId gebruiken als de conventie van de bekende schrijver die identiteit betrouwbaar
maakt en één bouwdeel eenduidig overeenkomt. De app bewaart zo’n GlobalId in eigen metadata. Heeft het bouwdeel
op het exacte pad een betrouwbare GlobalId die afwijkt van de bewaarde, dan is de koppeling dubbelzinnig: de app
toont dat bouwdeel niet als gevonden en bewaart het doelpad. Dat geldt als het oorspronkelijke bouwdeel met zijn
GlobalId op een ander pad staat (de app toont dan geen van beide als gevonden), en ook als het nergens meer
voorkomt. Voorbeeld: in een nieuwe levering staat op het pad van het gekoppelde raam een ander raam; het
oorspronkelijke raam is verplaatst of verwijderd. Koppelingen aanmaken of bewerken valt onder #748.

### 6.5 Imports met data

`imports` kan andere bestanden als datalaag laden. De app lost deze imports niet op en voegt zelf nooit een import toe
(§5.1). Voor bestaande taak-bouwdeelkoppelingen zoekt de app het doelpad in het modelbestand waarnaar het werkplan
verwijst (§5.0, punt a). Voor een pad dat alleen in een andere importlaag staat, blijft de melding "niet in dit bestand".

### 6.6 De bron bij IFCX

`ifcSource` werkt bij IFCX zoals bij STEP (§4.8, §4.14), met deze inhoud: de bronbytes, sha256, de grenzen van `header`,
`imports`, `schemas` en elke entry (§6.1), per entry de eigen en vreemde bijdragen (§6.2), per (pad, attribuut) de
afwezige bekende velden met hun domeinwaarde na openen en de tokens van de onbekende velden (één structuur, §6.2), per
domein-id het bronpad (§5.2),
`elementLinks` (§6.4), `foreign`, grootte en wijzigingstijd. De tokens van onbekende velden, de bytes van
overschaduwde bijdragen, het bronpad en de `elementLinks` van een verwijderd object gaan ook in `detached` (undo na opslaan), zoals `sourceSlots` en `foreignMembers` bij STEP. `foreign` is waar als er een vreemde bijdrage of
een onbekend veld is, of als de kop van een ander is (§5.1); dat is dezelfde betekenis als bij STEP. Een onbekend veld in een
`openaec::ops::`-attribuut maakt het bestand onleesbaar (§5.1). Manifest 6, de twee stappen bij opslaan, "bron
ontbreekt" (alleen met `foreign`) en de controle op een vervangen bestand gelden ongewijzigd.

## 7. Bestanden, dialogen en keuzes

- `formatRegistry.ts`: formaat `ifcx` (`extensions: ['ifcx']`, `canBeSaveTarget: true`), gelezen als bytes.
  Ook `parseExternalSource` (`fileSlice.ts:1500`, koppelingen tussen projecten) leest `.ifcx`.
- Tauri-bestandskoppeling (`src-tauri/tauri.conf.json`) en de dialogfilters krijgen `.ifcx`.
- *Projectinstellingen → Bestandsformaat*: `IFC 4.3 ADD2 (standaard)`, `IFC 4.3`, `IFC4`, `IFCX`. `IFC4X3_ADD2` blijft de
  standaard (#804).
- De vraag bij opslaan krijgt het geval "geopend als IFCX, opslaan als IFC" en omgekeerd.
- Twee feature flags tijdens de bouw: `ifcForeignContent` (§3–4) en `ifcx` (§5–6), allebei met `writesNewIfcData: true`.
  Zolang `ifcForeignContent` uit staat, blijft de weigering van PR #547 actief en gaat elk bestand de huidige route. Bij
  oplevering gaan beide flags eraf, in de PR die het aanzet (conventie in `AGENTS.md`).

## 8. Fasen en inschatting

| Fase | Inhoud | Omvang | Risico |
|---|---|---|---|
| 0 | **Haalbaarheidsproef** op het corpus (§10): scanner met inkomende verwijzingen, `selectPlanning`, indeling, de 100 %-P-poort, lezen als bytes, meting van tijd en geheugen (50/150/300 MB, Linux-WebKit en Chromium), controle met IfcOpenShell. Beantwoordt de vragen in §11. | 1 PR (tests en scripts) | — |
| 1 | Bytes-openroutes, scanner, indeling, `ifcSource`, lezer met C-context, writer met behouden ids, controles 1 en 2 met `planningCanon`, `ifcSource` vernieuwen na opslaan. Achter de flag. | 3 PR's | hoog |
| 2 | `sourceSlots` en de vijf nieuwe descriptortabellen, `jsonExtras` en `unusedKeys` (§4.2), de controle op een vervangen bestand en de exclusieve schrijfroute met `place_file_exclusive` (§4.10; Rust-code apart gereviewd door Sol, §11; in de eerste PR daarvan bewaart herstel elke volledige kandidaat met `pendingSha256` zolang die niet op het doel staat, ook bij een crash vóór stap 3, met een test voor een crash tijdens het herstel zelf: VERVOLG uit ronde 5 van #839, voor Terra blokkerend), herkomstmerken (`ifcOrigin`, §4.2), A-stukken bij verwijderen, `detached` voor undo, gemengde rels, `elementLinks`, alle routes uit §4.12 (ook headless bytes), herstel met manifest 6, `idExceptions` in het manifest en "bron ontbreekt", meldingen, handleiding. Flag eraf, weigering eruit (laatste PR). | 4–6 PR's | middel-hoog |
| 3 | IFCX-planning zonder vreemde inhoud: voorstel gedeelde schema's aan Bjorn (§5.3), profiel `openaec::ops::` 1.0.0, schema's, lezer, writer, dialogen, keuze, vraag bij opslaan, round-trip STEP↔IFCX, handleiding over IFCX (nl/en; de andere talen via de vertaalstraat). Achter de flag. | 4–6 PR's | hoog: veel velden, alfa-formaat |
| 4 | IFCX naast een gebouwmodel. De eigen planning bewaart de bronverwijzing en de bestaande taak-bouwdeelkoppelingen (§5.0, §6.4). De bouw volgt de acht stukken hieronder, achter de vlag `ifcx`. | 8 PR’s | middel |

**Bouwplan voor fase 4.** De eerste twee stukken zijn op 27 november 2026 gestart.

1. **Model lezen.** Begin met een gewoon model met een lokale muur en een raam, bereken de hash van de bronbytes en lees de bouwdelen en bestaande koppelingen volgens B2. Dit stuk kan zelfstandig starten.
2. **Eigen planning lezen en schrijven.** Na B2 kan profiel 1.2.0 de bronverwijzing en bestaande koppelingen bewaren, ook bij een ontbrekend doel. De oude vormen 1.0.0 en 1.1.0 blijven leesbaar.
3. **Openen, opslaan en heropenen.** Na 1, 2 en de opslagroute uit #1299 opent de planner op desktop het model zonder schrijfdoel, slaat de planning apart op en heropent haar met het buurmodel. In de browser krijgt hij een download. Automatisch opslaan naar het bestand slaat een IFCX-planning over zolang ze gegevens draagt die deze route nog niet bewaart: een bronverwijzing, modelkoppelingen of bewaarde planningspaden uit een import (stuk 4). Dat duurt tot stuk 7 die gegevens bewaart; anders zou een automatische opslag de eigen planning vervangen door een kopie zonder die gegevens, of met opnieuw afgeleide paden.
4. **Planning van een ander programma importeren.** Na B1 en B2 leest de import de bekende planning en bewaart de eigen kopie ook vreemde planningspaden (§5.2, §5.5). De uitzondering voor Automatisch opslaan uit stuk 3 geldt ook voor een planning met zulke bewaarde paden. Aansluiten op de app kan na 3. De eigenaar kiest de tekst van de melding over gegevens die in de bron blijven.
5. **Model opnieuw aanwijzen of controleren.** De vergelijking van een ontbrekend, verplaatst of gewijzigd model kan beginnen na de twee productbesluiten over doorwerken en een nieuwe modelversie (§5.0). De aansluiting op openen en opslaan volgt op 3.
6. **Opslaan als IFC.** Na 3 en de opslagroute uit #1299 kan de planner na eenmalige bevestiging alleen de planning als IFC opslaan in het gekozen schema. Annuleren schrijft niets.
7. **Automatisch opslaan en crashherstel.** Na 2, het documentcontract uit 3 en het besluit over een ontbrekend model bewaren beide routes de bronverwijzing, de doelpaden en de planningspaden. Pas daarmee vervalt de uitzondering voor Automatisch opslaan uit stuk 3.
8. **Rondgang en oplevering.** Na 1–7 volgen de app-rondgang op desktop, in de browser en via de site, de handleiding en `docs/ifc-round-trip.md`. De eindlijst, de metingen met grotere modellen en de schemacontrole in CI gaan vooraf aan het besluit om de vlag standaard aan te zetten.

De eerste schatting voor het geheel, vóór de uitwerking van fase 4, was ongeveer 15 tot 19 PR's. Het knippen zelf is niet het lastige deel. Het lastige deel is
waar de planning en de rest elkaar raken: de indeling, vreemde gegevens op taken, gemengde relaties, verwijderen en
undo, planning van andere programma's en herstel zonder bron. Daarom eerst fase 0 met echte bestanden en de
100 %-P-poort; daarna is de inspanning beter te schatten. Het grootste externe risico is IFCX zelf: het formaat is alfa en
kan brekend veranderen. Daarom een eigen profielversie.

## 9. Volgorde van de PR's

Elke PR gaat naar `main`, klein, met een review door GPT-6.1-Sol (BLOKKEERT/VERVOLG). `main` gaat elke zaterdag uit;
daarom staat alles achter de flags tot het compleet is.

## 10. Tests

- **Corpus** (`tests/fixtures/ifc-foreign/`, klein): een IFC4- en een IFC4X3-model zonder planning (buildingSMART-
  voorbeelden), een 4D-bestand met taken gekoppeld aan bouwdelen (Schependomlaan als de licentie het toestaat, anders een
  eigen bestand uit Bonsai), een Bonsai-bestand met twee werkschema's, een baseline en `IfcRelDeclares` naar het werkplan,
  vreemde psets op taken, een gemengde `IfcRelAssignsToProcess`, een gedeelde owner history tussen wanden en taken, een
  CRLF-bestand met commentaar, een Latin-1-bestand, complexe instanties, dubbele GlobalIds in de bron, een
  IFC2X3-planningsbestand en een IFC2X3-model, een samengevoegd bestand waarin het project naar de eigen owner history
  wijst, een bestand met twee werkplannen, en een oud eigen bestand (`'0.1'`) samengevoegd met een model. Plus `Hello Wall`, een groter IFC5-voorbeeld en IFCX-bestanden met een
  gemengde entry gevolgd door een vreemde `null`-child, een ontsnapte attribuutnaam en een groot geheel getal; een
  planning van een ander programma in `openaec::planning::` zonder `openaec::ops::`, met een onbekend veld, een datum
  zonder tijd en een groot geheel getal in een gedeeld attribuut; het voorbeeld `work-packages.ifcx` van ifcx-explorer
  (`openaec::activity`) en een kopie met de nieuwe attribuutnaam. De IFCX-bestanden met inhoud van een ander dienen na
  het besluit van 25 november 2026 als leesgeval en als bewijs dat de bron bytegelijk blijft, niet meer als geval voor
  terugschrijven (§5.0).
- **Poort: eigen bestanden = 100 % P en uitvoer zoals nu.** Elk `public/examples/*.ifc`, de echte writer-uitvoer in
  `tests/planning/fixtures/` (niet de fixtures met bewust hernoemde properties, zoals `werkdag-einde-tussenwaarde.ifc`, en
  niet die met een model), de uitvoer van de writer voor elk voorbeeldproject, en uitvoer van oudere release-tags geven
  na indeling alleen P, zonder vreemde leden en zonder vreemde herkomst. Oude uitvoer minstens één per formaatwissel: main
  tussen `e1ac01947` en `87ebd4d46` (kale sleutels in `OPS_Assignments`; in geen tag), vóór 2026-07-03 (`IfcTask` met 12
  argumenten), vóór 2026-09-28 (`'0.1'`, letterlijke tekst). Uitzondering: uitvoer van vóór `87ebd4d46` heeft een los
  `IfcProject` (§4.2, Gevolgen); daar zijn project, eenheden en context V en de owner history C, met vaste aantallen in
  de poort. Voor elk
  zulk bestand is de uitvoer van de nieuwe route byte-gelijk aan `writeIFC(readIFC(bestand))` van de huidige code, met een
  vaste klok. Extra gevallen: eigen bestand, statusdatum wijzigen, taak en baseline hernoemen, een toewijzing toevoegen:
  weer byte-gelijk aan de huidige writer.
- `check-ifc-foreign-preserve.ts`:
  - openen → opslaan zonder wijziging → alle niet-P-stukken byte-gelijk; een tweede opslaan → niet-P weer byte-gelijk en
    de planning gelijk volgens `planningCanon` (P-stukken mogen andere hulp-ids en tijdstempels hebben);
  - een onbekende property (`VendorSecretNote`) in `OPS_Calendar` en in `OPS_ProjectSettings` blijft byte-gelijk; een veld
    van `OPS_CustomFields` uit het eigen template wordt gelezen en geschreven;
  - onbekende JSON-sleutels (Sol, review #839): een extra `vendorCoordinationId` op het hoogste niveau van
    `OPS_StructureMeta` en een extra sleutel in één codetype en in één baseline-item blijven na opslaan, na een tweede
    opslaan en na een wijziging van een ander codetype staan; het codetype verwijderen laat zijn sleutel vervallen
    (wijzigingslijst), Ctrl+Z na opslaan zet hem terug; een groot geheel getal in zo'n sleutel blijft byte-gelijk;
  - identiteit in JSON (rondes 2 en 3): taken in een baseline met een extra sleutel, in een andere volgorde maar even
    veel: elke sleutel blijft bij dezelfde `taskId`. Het tegenvoorbeeld van Sol: onderbreking A `(480,480)` met
    `vendorReason` en B `(1920,1920)` zonder; de duur van 3840 naar 960 werkminuten zetten herschaalt A naar `(120,120)`
    en B naar `(480,480)`; na opslaan staat `vendorReason` bij A, niet bij B, en er komt geen vraag. Het tegenvoorbeeld
    van Terra: twee gelijke onderbrekingen, alleen de eerste met `vendorReason`; de eerste verwijderen: opslaan stopt
    met de vraag, `vendorReason` gaat niet naar de tweede; *Annuleren* schrijft niets, *Opslaan zonder deze gegevens*
    zet hem op de wijzigingslijst; AutoSave en MCP stoppen ook. Verder: een tweede onderbreking toevoegen en de volgorde
    van twee onderbrekingen verwisselen: `vendorReason` blijft bij zijn eigen item; undo na een bewerking en na opslaan
    zet het merk terug; crash en herstel na een bewerking: het merk staat weer op hetzelfde item; een taak dupliceren:
    de kopie heeft geen merk; twee items met hetzelfde `id` in de bron worden op merk gekoppeld; splitsen en samenvoegen
    van onderbrekingen via `toSplitPieces`/`fromSplitPieces`, een contour bewerken (`buildEditedContourPeriods`) en de duur
    wijzigen met een contour (`rescaleContourForDuration`): het merk blijft bij zijn item, of opslaan stopt; een
    onderbreking verplaatsen houdt het merk, kopiëren niet; geen MCP-uitvoer en geen export bevat `ifcOrigin`; `Windows` met een extra
    sleutel bij de tweede
    toewijzing: de eerste toewijzing verwijderen, opslaan: de sleutel staat bij dezelfde toewijzing onder haar nieuwe
    nummer; een test faalt als een JSON-property of lijst in het register geen identiteit heeft;
  - ongebruikte sleutels in `OPS_Assignments` (Terra, review #839): één toewijzing met twee sleutels voor dezelfde
    resource; na opslaan staan beide er, de lezer neemt voor de toewijzing dezelfde waarde als vóór opslaan, en de
    tweede waarde is byte-gelijk; een tweede toewijzing van die resource toevoegen schuift de ongebruikte sleutel naar
    een hoger nummer en de lezer neemt voor beide toewijzingen de waarde die de writer schreef; ook met een kale sleutel
    naast `#n`-sleutels;
  - een `OPS_Calendar` gedeeld door kalender en wand: herlezing geeft `HoursPerDay = 8`; na een wijziging van de kalender
    houdt de wand de oude pset, en de kalender heeft één `OPS_Calendar`;
  - FS en SS tussen hetzelfde paar taken: twee relaties, elk met eigen GlobalId en vertraging; een toewijzing per resource
    uit Bonsai met `QuantityInProcess` blijft na opslaan een eigen relatie met die hoeveelheid;
  - Bonsai-bestand met project 'Proj' en werkplan 'Plan': na opslaan, en na een tweede opslaan, en na sluiten, opnieuw
    openen en opslaan, heet het project 'Proj' en het werkplan 'Plan', en houdt de toewijzing per resource haar
    `QuantityInProcess`. Vanaf het tweede opslaan is de uitvoer byte-gelijk aan die van het eerste (vaste klok);
  - Bonsai-relaties en bewerkingen: een taak een niveau hoger zetten, een toewijzing verwijderen terwijl taak en resource
    blijven, de kalender van een taak wijzigen, de volgorde van kinderen wijzigen: na herlezen klopt de planning en
    staat geen kind in twee `Nests`;
  - twee werkplannen: na opslaan, en na een tweede opslaan, is hetzelfde werkplan D (proeven van Opus en Sol, ronde 6);
  - volgorde in een bestand met model: een wortel-taak verplaatsen, een nieuwe wortel bovenaan, een kind invoegen en de
    WBS opnieuw nummeren, een andere projectkalender kiezen: na herlezen gelijk aan de uitvoer zonder vreemd deel
    (proeven van Opus, ronde 7);
  - een Bonsai-kalendertoewijzing naar de projectkalender blijft na openen en opslaan staan (`bonsai-achtig.ifc` `#64`);
  - `OPS_Timephased`, `OPS_TimephasedWindow` en oude kale `OPS_Assignments`-sleutels in een eigen bestand: 100 % P; de
    sturing wissen, opslaan en heropenen: de waarde is weg (proeven van Sol en Opus, ronde 7);
  - een vreemd lid in `OPS_TaskNotes` en een in `OPS_Assignments` op dezelfde taak: taak verwijderen, opslaan, Ctrl+Z,
    opslaan: elk lid hangt weer in zijn eigen pset (proef van Sol, ronde 7);
  - een vreemd lid dat de herkenner in de uitvoer als eigen zou lezen (een veld "Zone" dat de planner later maakt): het
    vreemde lid vervalt, met een melding; een vreemde `#n`-sleutel in `OPS_Assignments` is eigen;
  - de laatste notitie van een taak met een vreemd lid in `OPS_TaskNotes` wissen, opslaan, heropenen, opnieuw opslaan:
    het lid hangt nog aan de taak (proef van Sol, ronde 8);
  - `OPS_StructureMeta` met lege lijsten en templates: de typen komen uit de templates, 100 % P (proef van Sol, ronde 8);
  - een Bonsai-bestand zonder werkplan of kalender: vanaf het tweede opslaan byte-gelijk;
  - alle taken wissen in een bestand met een Bonsai-baselineboom, opslaan, opslaan: de boom blijft;
  - AutoSave na een handmatig opslaan schrijft niet op de oude bron;
  - een onbekende property in `OPS_Assignments` en in `OPS_ActivityCodes` blijft byte-gelijk (proeven van Sol, ronde 6);
  - `IfcRelAssignsToControl` van een `IfcCostItem` naar taken blijft A; een taak verwijderen volgt §4.7;
  - oud eigen bestand (`'0.1'`) met model, met een `\` in een JSON-pset en een `é` in een taaknaam: na openen, opslaan en
    herlezen dezelfde gegevens;
  - de herstelsnapshot en de MCP-backup bevatten geen bronbytes;
  - de manifeststap faalt (`RecoveryStorageUnavailableError`) op een route waar het manifest vrijblijvend is (zonder
    vreemd deel, of in de browser): opslaan lukt toch. Bij het vervangen van een bestand met een vreemd deel in Tauri
    stopt opslaan vóór stap 3; dat is test (i) hieronder (§4.10 stap 0, §4.14; VERVOLG uit ronde 5 van #839);
  - het bestand op schijf wordt vervangen terwijl een document met vreemd deel open is: opslaan schrijft niet en AutoSave
    stopt na één melding; bij een eigen bestand zonder vreemd deel verandert er niets;
  - MCP-backup van vóór een wijziging, na twee AutoSaves terugzetten: het model blijft;
  - crash zonder bron bij een eigen bestand: geen blokkade, wel de melding;
  - taak toevoegen, wijzigen, verplaatsen onder een ongewijzigde ouder en verwijderen → vreemd deel byte-gelijk op de
    wijzigingslijst na, en die lijst klopt; gedeelde kalender;
  - verwijderen → opslaan → Ctrl+Z → opslaan: de vreemde stukken staan er weer;
  - drie keer opslaan van een bestand met een taak gekoppeld aan een wand en een vreemde pset op een taak: na de eerste
    ronde blijft het aantal stukken gelijk (geen verweesde `IfcTaskTime` of owner history). De eerste ronde zelf mag
    stukken toevoegen: naast een gedeelde owner history schrijft de writer zijn eigen (simulatie van Opus, ronde 5: +1 tot
    +6, daarna gelijk);
  - een onbekende `OPS_AndereTool`-pset en een onbekende property binnen een bekende pset blijven staan;
  - een eigen bestand van v2026.7.2 (los `IfcProject`): na openen en opslaan precies één `IfcProject`, en na een tweede
    opslaan byte-gelijk (besluit wrakko, 9 november 2026);
  - `bonsai-4d.ifc` met twee live-schema's: na opslaan staat het tweede schema byte-gelijk, met zijn relaties; zijn
    taken staan niet ook in het D-schema; een nieuwe taak komt onder het eerste schema; heropenen kiest hetzelfde
    D-schema; een tweede opslaan is byte-gelijk op de wijzigingslijst na;
  - een werkplan of werkschema van vreemde herkomst met `Creators`: het token blijft byte-gelijk, en de persoon erachter
    is C;
  - `council/r6opus-twee-werkplannen.na.ifc` (het D-schema hangt onder een vreemd werkplan): na opslaan heeft geen object
    twee `Decomposes` of `Nests`;
  - fase 2: in `bonsai-4d.ifc` een taak van het tweede schema onder een taak van het eerste zetten, opslaan, heropenen:
    de taak heeft de gekozen ouder, staat niet meer in de relatie van het tweede schema (wijzigingslijst), en geen object
    heeft twee `Nests`; Ctrl+Z en opnieuw opslaan zetten haar terug in de relatie van het tweede schema, byte-gelijk; een
    wortel-taak van het tweede schema die een kind wordt, gaat ook uit de `IfcRelAssignsToControl` van dat schema
    (review van #863, Terra). De relatie in de proef heeft minstens twee leden en een ingevulde `Name` en `Description`.
    Na verplaatsen, opslaan en heropenen staat het andere lid er nog in, en blijven GlobalId, owner history, `Name` en
    `Description` van de relatie byte-gelijk; na Ctrl+Z en opnieuw opslaan is de hele relatie weer byte-gelijk aan de
    bron (VERVOLG uit ronde 2 van #863, Sol);
  - een gemengde `IfcRelAggregates` werkplan→(live-schema, Bonsai-baseline) en een gemengde `IfcRelNests`: geen dubbele
    `Decomposes`/`Nests` na opslaan, ook niet na een wijziging van de structuur;
  - een `LongDescription` op een taak in een verder eigen bestand blijft staan;
  - crash tussen wegschrijven en het bijwerken van het manifest: herstel vindt de bron via `pendingSha256`;
  - herstel met bron op het oude pad, via een handle, met een kopie, en zonder bron ("bron ontbreekt" blokkeert opslaan);
  - herstel met dubbele GlobalIds (Terra, review #839): bron met twee resources met dezelfde GlobalId en een vreemde
    pset op de tweede; openen, opslaan, crash zonder verdere bewerking, herstel, opslaan: de tweede houdt haar GlobalId
    uit het eerste opslaan en de vreemde pset hangt nog aan haar. Drie crashmomenten: vóór het vervangen van het bestand
    (herstel vindt de oude bron met de oude uitzonderingen), na het vervangen maar vóór het bijwerken van het manifest
    (`pendingSha256` met `pendingIdExceptions`), en na het bijwerken; ook met een bewerking tussen opslaan en crash;
  - bestand buiten de app vervangen (Terra, review #839): een ander bestand met dezelfde grootte en wijzigingstijd op het
    doel; Opslaan schrijft niet en meldt het. Tauri, met testhaken tussen de stappen van §4.10 en echte tijdelijke
    bestanden: (a) het tegenvoorbeeld van Sol en Terra: na stap 3 komt een nieuw bestand op het doelpad; stap 4 faalt,
    opslaan stopt, het nieuwe bestand, de uitvoer en `.ops-vorige` staan er alle drie, byte-gelijk, en de melding noemt
    de drie paden; (b) een programma schrijft tussen stap 2 en 3 via een open handle in het doel: na opslaan staat die
    versie als conflictkopie naast het doel; (c) stap 4 faalt om een andere reden: `.ops-vorige` staat weer op het doel;
    (d) crash tussen stap 3 en 4: herstel zet `.ops-vorige` terug en neemt de oude bron; (e) crash na stap 4 vóór het
    opruimen: herstel verwijdert `.ops-vorige` met de juiste sha256 en maakt van een andere een conflictkopie; een
    `.ops-vorige` met een ander id blijft staan; (f) een gelinkt doel, buiten de scope, en een falende stap 3 schrijven
    niets (geen directe terugval); (g) `place_file_exclusive` weigert een pad buiten de scope, twee paden in verschillende
    mappen, twee paden waarvan geen of allebei een eigen hulpbestand zijn, en een bestaand doel; in CI op Linux met
    `RENAME_NOREPLACE`, op Linux zonder (gesimuleerd: het commando geeft *niet ondersteund*, verplaatst niets, en de app
    biedt *Opslaan als*), op macOS en op Windows; het bestaande doel blijft byte-gelijk en de fout komt terug; (h) het
    tegenvoorbeeld van Sol uit ronde 4: een sync zet tijdens stap 3 een nieuwe versie op het doel; die versie staat na
    afloop nog op schijf; (i) de herstelopslag is niet beschikbaar: opslaan stopt vóór stap 3; (j) crash tussen stap 3
    en 4: de nieuwe planning staat als herstelkopie naast het doel, met de melding. Browser: een wijziging vóór de controle bij `close()` stopt het opslaan.
- **Controles zelf testen**: een writer die bewust een vreemd stuk weglaat, verdubbelt of verschuift, moet door controle 1
  worden tegengehouden; `planningCanon` met dubbele namen en WBS-codes.
- **Na het besluit van 25 november 2026 (§6, §5.0):** opslaan van een planning uit een gecombineerd IFCX-bestand gebeurt
  in een eigen planningsbestand. De test eist dat de modelbron bytegelijk blijft en dat de losse planning opnieuw opent
  met dezelfde `planningCanon`. Fase 4 controleert ook de bestandsnaam en de SHA-256 van de oorspronkelijke modelbytes
  na heropenen, en opent een oude eigen planning zonder bronverwijzing (§5.0, punt a).
  Van het punt hieronder **blijven**: de rondgang IFC → IFCX → IFC van elk
  voorbeeldproject, de veldentest uit §5.4, `planningCanon(open(x)) === planningCanon(open(save(open(x))))`, openen
  zonder bewerken verandert geen datum, de taak uit STEP met `OPS_TaskIdentity`, een baseline zetten en heropenen, de
  volgorde na heropenen, de IFC5-validator op de eigen attributen en de projectcontrole van ifcx-explorer op de eigen
  uitvoer. **Vervallen**, omdat ze terugschrijven in het bestand van een ander eisen: onbekende velden byte-gelijk,
  de vreemde compositie gelijk, `openaec::label` ongewijzigd, de lege entry bij een vreemde `children`- of
  `openaec::links`-verwijzing, twee bijdragen op één pad, werkplan W1 en W2, de kop van een andere bron byte-gelijk, de
  melding bij een onbekend attribuut, verwijderen dat vreemde attributen laat staan, Ctrl+Z dat onbekende velden
  terugzet, `openaec::activity` byte-gelijk, een tweede werkplan en een losse `openaec::ops::task` byte-gelijk, en het
  crashherstel van een vreemd IFCX-bestand met onbekende velden.
- `check-ifcx-roundtrip.ts`: elk voorbeeldproject IFC → IFCX → IFC zonder verschil volgens `planningCanon` (drie hebben
  een baseline); de veldentest uit §5.4; de compositie per pad met de IFC5-flattener; planning van een ander programma openen, één taak verschuiven, opslaan: alleen de
  velden van die taak veranderen, onbekende velden zijn byte-gelijk, ongewijzigde velden houden hun waarde, afwezige velden blijven
  afwezig; **openen → opslaan → sluiten → heropenen → opslaan**: tweede uitvoer
  byte-gelijk aan de eerste, vreemde compositie gelijk; `planningCanon(open(x)) === planningCanon(open(save(open(x))))`
  met een taak binnen één dag, een einde op 00:00, een handmatige taak en een eindmijlpaal; openen zonder bewerken en
  opslaan verandert geen datum; een taak uit ifcx-explorer hernoemen, opslaan, heropenen: nieuwe naam, `openaec::label`
  ongewijzigd; een taak met een vreemde `children`-verwijzing ernaar verwijderen, opslaan, heropenen: lege entry, geen
  `MISSING_REFERENCE`; hetzelfde met een vreemde `openaec::links`-verwijzing en met een ontsnapte verwijzing
  (`"\u002fplanning\/work-0"`); **verwijderen → opslaan → Ctrl+Z → opslaan → heropenen**: de taak staat op haar oude
  pad en haar `elementLinks` zijn terug; een baseline zetten, de taak verwijderen, opslaan (ook vanuit STEP met een
  vervallen baselinetaak): de projectcontrole van ifcx-explorer laadt het bestand; twee activities op
  `/planning/a/<uuid>` en `/planning/b/<uuid>`: twee taken, één verwijderen, heropenen: de andere blijft; twee
  activity-bijdragen op één pad met verschillende onbekende velden (`vendorCost` in de eerste, `vendorRevision` in de
  tweede) en een class in de eerste entry: na opslaan staat de eerste bijdrage byte-gelijk, de tweede is herschreven met
  `vendorRevision`, de class blijft vreemd, ook na heropenen; dezelfde taak verwijderen: beide bijdragen vervallen, de
  class blijft, de wijzigingslijst noemt de twee onbekende velden, en Ctrl+Z na opslaan zet beide terug; werkplan W1, W2,
  nog een bijdrage van W1: na opslaan en heropenen is W1 de planning; de app voegt geen class en geen import toe, en de
  kop van een andere bron blijft byte-gelijk; een onbekend `openaec::planning::`-attribuut geeft de melding;
  **volgorde** in een planning van een ander programma: een taak achteraan toevoegen, ertussen invoegen, verplaatsen,
  en verwijderen → opslaan → Ctrl+Z → opslaan; na heropenen dezelfde volgorde, en alleen de taken die de leesregel
  nodig heeft, hebben een volgnummer; een vreemde taak in een baseline verwijderen, opslaan, heropenen, opslaan: het pad
  blijft gelijk; een taak uit STEP met `OPS_TaskIdentity` → IFCX → heropenen: een koppeling uit een ander project vindt
  haar; **crashherstel**: vreemde IFCX openen → taak toevoegen → opslaan → verder bewerken → herstel na crash →
  opslaan: dezelfde bronpaden, baselinekoppelingen en onbekende velden;
  baseline zetten, een taak toevoegen, opslaan als IFCX, heropenen: alle taken zichtbaar; een bestand met alleen
  activities krijgt een werkplan en een eerste relatie, en de IFC5-validator vindt elk schema; een vreemde taak die de
  planner niet aanraakte krijgt geen `openaec::ops::task`; elke eigen uitvoer en de omgezette `work-packages.ifcx` laden
  met de projectcontrole van ifcx-explorer (`crates/ifcx-project`, gepinde commit, in de IFC-workflow in CI); de taak verwijderen laat de vreemde attributen op het pad staan; Ctrl+Z na opslaan zet de onbekende velden
  terug; `openaec::activity` blijft byte-gelijk en wordt niet gelezen; `work-packages.ifcx` met de attribuutnaam
  omgezet naar `openaec::planning::activity` en `predecessor` omgezet naar sequence-nodes (22 taken, paden
  `/planning/work-N`, geen werkplan) opent, is te bewerken,
  krijgt een nieuw werkplan en houdt zijn paden; een tweede werkplan en een losse `openaec::ops::task` blijven
  byte-gelijk.
- **Onafhankelijke controle in CI** (eigen workflow, zoals `headless-api.yml`): IfcOpenShell leest invoer en uitvoer en
  vergelijkt alle niet-P-entiteiten op `#id`, type en attributen, plus `ifcopenshell.validate`. De validator van
  IFC5-development controleert de eigen attributen van de IFCX-uitvoer (vreemde attributen kunnen hun schema via een
  import hebben die de validator niet oplost).

## 11. Open punten

**Besluiten voor Ethan**

De besluiten zijn genomen (Ethan, 9 november 2026):

1. **Namespace**: `openaec::planning::` voor algemene planningsgegevens en `openaec::ops::` voor wat alleen deze app
   gebruikt (advies Bjorn, §5.2).
2. **`openaec::activity` meeschrijven**: vervalt; ifcx-explorer leest `openaec::planning::activity` (§5.3).
3. **Planning van een ander programma in `openaec::planning::`**: openen en bewerken (§5.5).

**IFCX met een gebouwmodel.** De eigenaar koos op 25 november 2026 voor een eigen planningsbestand naast het model
(§6, §8 fase 4). Op 27 november 2026 besloot de technisch eigenaar dat onbekende gedeelde planningsgegevens alleen
in het oorspronkelijke bestand blijven. De planner ziet dit vóór de eerste eigen opslag. Een eigen planning met een
onbekende hogere tussenversie wordt bij openen geweigerd met `newer-profile`. De eigen planning gebruikt
`openaec::ops::modelSource` voor de bestandsnaam en de hash van de bron, en `openaec::links` voor het exacte
modelpad van een gekoppeld bouwdeel (§6.4). IFCX hergebruikt de opslagbescherming uit STEP en krijgt eigen
bronmetadata en een apart schrijfdoel. De drie productvragen staan bij elkaar in §5.0.

**Besluiten van de eigenaar, 16 en 17 november 2026.** Genomen tijdens de bouw van fase 1, elk op een voorgelegde
keuze. Waar een besluit eerdere tekst vervangt, staat dat erbij. Nog niet herschreven naar deze besluiten: §4.10 (het
bestand is intussen gewijzigd), §4.8, §1, §7, §5.1 en §6.5 (bijwerken en samenvoegen, de modelbron) en §5.3 (het
profiel); daar geldt deze lijst.

De punten over opslaan in het geopende bestand, over bijwerken en over het vanzelf laden van een nieuwe versie (punt 3
en wat daarop voortbouwt) gelden voor STEP, waar het gebouwmodel en de planning in één bestand staan. Voor IFCX met
een gebouwmodel gaat §5.0 voor, ook waar §5.1 en §6.5 over IFCX gaan: de app schrijft alleen het eigen
planningsbestand en nooit in het bestand van een ander, en of een nieuwe modelversie vanzelf wordt geladen of pas na
inzage en aanvaarding de bron wordt, beslist de eigenaar nog.

1. **Ctrl+S buiten de thuismap** bij een bestand met een gebouwmodel (knownbug 1762): overal, maar later. Nu alleen in
   de thuismap; daarbuiten verwijst de app naar *Opslaan als*. De uitbreiding is de laatste bouwtaak vóór de
   featureflag standaard aan gaat.
2. **Automatisch opslaan** bij een bestand met een gebouwmodel: aan, met opslaan in de achtergrond, ook voor gewone
   bestanden. Gebouwd in #804 stap 8 (achter de flag); het ritme en de voorrang staan in §4.12.
3. **Het bestand is intussen door een ander programma gewijzigd.** Na een onderzoek (16 november 2026): het gewone
   geval is een nieuwe export van de architect, zonder planning. Besloten:
   - de planner slaat standaard op in een eigen bestand, met het bestand van de architect als modelbron en een knop
     *Gebouwmodel bijwerken*; opslaan in het geopende bestand blijft mogelijk, en de app zet de planning terug in een
     nieuwe export;
   - bevat de nieuwe versie de planning niet: een instelling, standaard vragen (de app meldt het, toont wat er wegvalt
     en vraagt of de planning erin moet); de andere stand doet het vanzelf en meldt het achteraf;
   - wijzigden beiden de planning: samenvoegen waar het kan; bij overlap één scherm met één lijst van alle botsende
     taken en relaties, per regel de twee versies naast elkaar, in elke volgorde te kiezen, met "Alles van mij",
     "Alles van de ander" en één knop Samenvoegen. De keuze is per taak of relatie, niet per veld; daarna rekent de app
     opnieuw en toont hij wat er verschoof;
   - zonder eigen wijzigingen laadt een nieuwe versie vanzelf als alleen het gebouwmodel anders is; is ook de planning
     anders, dan een balk met *Herladen*. Met eigen wijzigingen laadt er nooit iets vanzelf.
   Niet bouwen: een samenvoeging op IFC-entiteiten, een slot op het bestand, *Toch opslaan*. Volgorde: Ctrl+S op de
   desktop eerst met de eenvoudige weigering, daarna bijwerken en samenvoegen, de modelbron daarna.
4. ***Opslaan als* over een andere bestaande naam** (knownbug 1130): de desktopapp vervangt het bestand langs de
   veilige weg van §4.10, gebouwd na Ctrl+S op de desktop; tot dan de weigering. In de browser blijft *Opslaan als* met
   een gebouwmodel een download. Gebouwd in PR #1019.
5. **Na een download omdat de browser schrijftoestemming weigert** (knownbug 1768): het document blijft gewijzigd tot
   het geopende bestand is bijgewerkt; de melding noemt de kopie in Downloads. Gebouwd in PR #1002.
6. **Exporteren naar CSV, MSPDI of XER**: geen vraag vooraf, wel een zin in de melding na afloop (§4.12). Gebouwd in
   PR #1002.
7. **Een eigen taaktype van het project hernoemen** (knownbug 1748): de app vraagt bij hernoemen of het ook in dit
   project moet. Gebouwd in PR #999.
8. **Een taak van een ander programma die de planner wijzigt**: de herkomst blijft zoals hij was (§4.5). Een eigen
   "laatst gewijzigd met Open Planner Studio" is een wens (knownbug 1757), pas te bouwen als iemand erom vraagt.
   **Koppelingen van een ander programma naar een taak die de planner wist** (§4.7): meteen bij het wissen een melding
   met het aantal koppelingen dat bij het opslaan vervalt en een knop *Ongedaan maken*, zonder vraag. Bij het opslaan
   van het document daarna een vraag met het aantal, met "Niet meer vragen" (besluit van de eigenaar, 25 november
   2026); met de vraag uit en na een export de melding achteraf. Fase 2.
9. **De namen van de kopieën**: §4.10. De overige teksten beoordeelt de eigenaar in de app, als ze definitief zijn.
10. **Sluiten tijdens een opslag** (document of app): de app wacht, toont "Wordt nog opgeslagen…" en sluit daarna
    vanzelf.
11. **Wat de planner ziet tijdens het opslaan**: rustig in de statusbalk, "Opslaan…" en daarna "Opgeslagen 14:32", bij
    elk bestand, met en zonder gebouwmodel; een fout komt als gewone melding.
12. **Het IFCX-profiel voor planning** staat voorlopig in deze repo; een eigen repo later, als een tweede programma
    meebeheert (antwoord van Bjorn op #804, 16 november 2026). De velden, de betekenis van lag en de tests zijn eigen
    keuzes, die wij documenteren; fase 3 wacht niet meer op afstemming. Het besluit van 14 november (een eigen kleine
    repo) vervalt daarmee voorlopig.

**Besluit over het Rust-commando** (wrakko, 9 november 2026): het smalle commando `place_file_exclusive(from, to)`
(§4.10) mag in fase 2. Het is een technische keuze; de planner merkt alleen dat opslaan veiliger is. Voorwaarden:

- precies één doel: exclusief plaatsen in dezelfde map, met de scopecontrole; geen algemene bestands-API;
- tests per platform in de CI (Linux met `RENAME_NOREPLACE`, macOS, Windows): een bestaand doel blijft onaangeroerd en
  de fout komt terug. Zonder `RENAME_NOREPLACE` weigert het commando, en biedt de app *Opslaan als* (aangepast na ronde 4
  van de review: de terugval `link()` + `unlink()` is geschrapt, §4.10);
- Sol reviewt de Rust-code apart in fase 2.

**Afstemmen met Bjorn** (via Ethan, vóór de eerste writer-PR van fase 3; §5.3):

- waar de gedeelde schema's van `openaec::planning::` staan (één bron, URI voor `imports`);
- de vaste vorm van elk gedeeld veld (datum zonder tijd voor `start` en `endExclusive`?);
- wat `status` betekent en wat de app er schrijft;
- het naamveld in de activity, met voorrang op `openaec::label` (§5.3);
- de projectie van precieze tijden naar `start` en `endExclusive`, en hoe een mijlpaal eruitziet (§5.3);
- dat elke wijziging van een gedeeld schema, ook een toevoeging, een nieuwe naam krijgt (§5.3);
- welke verwijsvelden (`parent`, sequence, toewijzing) het type `Reference` krijgen; het taakveld van een baseline is
  gewone tekst, want een baseline wijst ook naar verwijderde taken (§5.2);
- dat de app geen `bsi::ifc::class` en geen import van het IFC-kernschema schrijft (§5.2);
- voorgangers als `openaec::planning::sequence` in plaats van één `predecessor` in de activity;
- de WBS als veld `parent` in plaats van `children` (§5.2), en of de plaats onder de ouder ook in
  `openaec::planning::` hoort (in IFC 4.3 heeft de volgorde betekenis; nu staat ze in `openaec::ops::task`, §5.5); een
  volgnummer is een vaste plaats, dus verwijdert een programma dat volgnummers bewaart een zus, dan schuift de taak op;
- of `openaec::activity` onder de regel "oude naam blijven lezen" valt;
- de adapter van ifcx-explorer schrijft `IFCAPPLICATION(…,'OPS')` (`adapters.ts:358`); de app ziet zo'n STEP-bestand dan
  als eigen herkomst (§4.5, `ifcReader.ts:3804`). Voorstel: een eigen identificatie voor ifcx-explorer.

**Besluiten na fase 0** (wrakko, 9 november 2026; uitkomsten in `docs/superpowers/evidence/2026-11-ifc-fase0.md`). Het zijn
technische keuzes die volgen uit het besluit van Ethan dat gegevens van andere programma's blijven staan; geen nieuwe
productkeuze, en geen aparte council-ronde:

- (a) een oud eigen bestand met een los `IfcProject` gaat als een model zonder planning (§4.2, Gevolgen; test in §10);
- (b) `Creators` van werkplan en werkschema is een constant slot met een `#`-token (§4.5);
- (c) alleen het eerste live-schema in de volgorde van het bestand is D; een ander live-schema van vreemde herkomst
  blijft staan, met zijn relaties als A, en zijn taken blijven planning (§4.2 stap 1, §4.6).

**Vragen voor fase 0** (beantwoord in het bewijsdocument; nog open: echte bestanden uit de Bonsai-GUI en uit Synchro, en
de meting bij 150 en 300 MB en in WebKit):

- Klopt `selectPlanning` op echte Bonsai- en Synchro-bestanden? Is "meerdere werkschema's samenvoegen" acceptabel, of
  wordt dat een besluit voor Ethan?
- Hergebruikt IfcOpenShell gemengde `IfcRelAssignsToProcess`-relaties? Aggregeert Bonsai baselines onder het werkplan?
- Delen IfcOpenShell en Bonsai owner histories en `Creators` tussen model en planning?
- Hoe groot mag een model zijn (tijd, geheugen, UI-blokkering)?
- Welke padvorm werkt in de buildingSMART-composer én in ifcx-explorer? Accepteert de gepinde versie van ifcx-explorer
  een entry zonder `attributes`?
- Geeft uitvoer van oudere release-tags in een constant slot een andere waarde dan de huidige writer? Zo ja, dan beslist
  fase 0 per slot of het oude token van de app zelf was (dan wint de constante van de writer).
- Welke slots horen in de vaste lijst met `#`-tokens (§4.5), volgens het schema?
- Wat doen IfcOpenShell en Bonsai met een owner history van een ander programma op een object dat zij wijzigen? Dat
  bevestigt of de keuze in §4.5 (owner history van een ander niet aanpassen) aansluit bij de praktijk.
- Hangt Bonsai alleen wortel-taken via `IfcRelAssignsToControl` aan het schema? De writer wijst alle taken toe
  (`ifcWriter.ts:549-553`). Fase 0 opent de uitvoer in Bonsai; toont die een kind dan ook als wortel, dan wordt de
  koppeling bij een schema met een relatie van een ander programma "wortel-taak".
- Schrijven IfcOpenShell of Bonsai meer dan één `IfcRelNests` per ouder? Dan moet §4.5 zeggen welke bewaarde relatie de
  kinderen krijgt.

## 12. Council

| Ronde | Opus 5.5 (xhigh) | GPT-6.1-Sol (xhigh) | Fable 5.1 (high) |
|---|---|---|---|
| 1 (v1) | 6 | 6 | 7 |
| 2 (v2) | 6 | 6 | 7 |
| 3 (v3) | 6 | 6 | 8 |
| 4 (v4) | 7 | 6 | 7 |
| 5 (v5) | 7 | 7 | 8 |
| 6 (v6) | 7 | 7 | 8 |
| 7 (v7) | 7 | 8 | 9 |
| 8 (v8) | 9 | 9 | 9 |
| 9 (v10) | 7 | 8 | — |
| 10 (v11) | 8 | 8 | — |
| 11 (v12) | 8 | 8 | — |
| 12 (v13) | 8 | 8 | — |
| 13 (v14) | 8 ("daarna 9") | 9 | — |
| 13 (v15) | 9 | (9 op v14) | — |

Na ronde 1: één route met klassen; lezen en knippen als bytes; projectgegevens als context; tabel van alle routes;
"bron ontbreekt"; IFCX-kop van een ander blijft; profielversie in `ops::document`; eigendom per attribuut; volgorde
behouden; grens te meten; fase 0; flags.

Na ronde 2: bereikbaarheid en `selectPlanning`; C-project ook zonder planning; lees- en schrijfrecht apart; scanner met
argumentposities en GlobalId; "ongewijzigd = bronstuk" geschrapt; slot-tokens; controle 1 op de scan van de uitvoer;
`ifcSource` vernieuwd na opslaan; eigenaar van de bytes; herstel met manifest 6; bytes-contract voor headless; IFCX-tokens
per bijdrage, ontsnapte namen, `openaec::activity` met `status`.

Na ronde 3: de indeling als vaste stappen met inkomende verwijzingen, D = precies wat de lezer leest (huidige regels
letterlijk, ook #336, alle resources en kalenders), zeven relatiepatronen van de writer, Own vooruit over W, Ext over de
hele afsluiting van alles buiten Own (ook doelen van bewaarde tokens), C = Own ∩ Ext; ids via de kaart domein-id →
bron-`#id` (ook bij dubbele GlobalIds); alle slot-tokens bewaard, met regels voor letterlijke, domein-, afhankelijke en
verwijzingsslots; `detached` voor undo na opslaan; controle 2 als vergelijking van twee herlezingen met een nieuwe
`planningCanon`; `ifcSource` vervangen in dezelfde `set()` als de dirty-vlag; herstel zonder kopie in Tauri en met handle;
IFC2X3-planningsbestanden houden de huidige route; voorbeelden als tekst; IFCX: eigen entry direct na een gemengde entry,
gesloten lijst eigen attributen, onbekende `ops::` = vreemd, kop eigen alleen zonder vreemde entries, tweede
compositiecontrole, pad → GlobalId; tests: tweede opslaan op niet-P en `planningCanon`, undo-scenario.

Na ronde 4: Ext loopt niet door D en R heen (anders verweesde `IfcTaskTime` bij elk opslaan; door Opus en Fable los van
elkaar met proefbestanden aangetoond); kalenderpatronen in `IfcRelAssignsToControl`; register van psets en templates in
plaats van het voorvoegsel `OPS_`, onbekende properties in een bekende pset blijven; eigen baselines alleen via
`OPS_Baselines`, baseline herkennen op het slot, gedeelde taken horen bij de planning; slot-tokens ook zonder vreemd deel
(`ifcSource` voor elk IFC-bestand) en ook voor R; tokens met `#` alleen in letterlijke slots; gemengde relaties van vier
structurele typen volgen één regel; R houdt zijn id alleen als een vreemd stuk ernaar wijst; `ifcSource` buiten
`IFC_SAVE_KEYS`, nieuwe sha via het manifest; opslaan en herstel in twee stappen (`pendingSha256`); herstel bouwt
`ifcSource` opnieuw op; onbekend schema alleen met vreemd deel geweigerd; pool-export zonder model; MCP-backups houden
twee bronnen; `detached` met de oudste versie en nieuwe ids; IFCX-tussenversie voegt alleen attributen toe; voorproef
`classify-v5.py` volgt de tekst en draait ook op de proefbestanden van de council.

Na ronde 5: zonder vreemd deel nummering en slots zoals nu, met de poort byte-gelijk aan de huidige writer; vier soorten
slots (domein, afgeleid, constant, verwijzing) per slotnaam en lay-out, met herkomst (eigen of vreemd); vaste lijst
`#`-tokens; `IfcRelSequence` is D; R-sleutel = bron-`#id`, relaties van een ander programma houden hun indeling en
`QuantityInProcess`; de R-id-regel vervalt; alleen het eerste werkplan is D; baselinesleutel = Name + CreationDate;
register uit `ifcPsets.ts`, met per pset de properties die de lezer leest (vaste namen, alle, of uit het template);
onbekende properties zijn vreemde leden; projectgegevens in `OPS_ProjectSettings` als het project niet P is; gemengde
relatie alleen met de relating in D, plus gedeelde register-psets (lezen los van schrijfrecht); codering per P-deel;
`ifcSource` in `IFCSaveSource` met een verplichte modus `merge`/`planOnly`; `ifcSource` vervangen bij elk schrijven naar het
eigen doel, los van de dirty-vlag, nooit bij een export; "bron ontbreekt" alleen met vreemd deel; MCP-backup zonder
modelkopie; teruggezette stukken als soort in de wijzigingslijst; controle op een bestand dat buiten de app is vervangen;
nieuwe tests. Voorproef `classify-v6.py`: 35 eigen bestanden 100 % P zonder vreemde leden, 8 modellen 100 % V.

Na ronde 6: de herkomst blijft (de owner history van een ander programma is een constant `#`-slot en wordt C); relaties
van een ander programma volgen de huidige koppelingen in het domein, `Nests` volgt de ouder, en de eigen relaties sluiten
bewaarde koppelingen uit; D-stukken op hun bronplek, zodat de lezer hetzelfde werkplan en live-schema kiest;
dynamische psets met herkenners die de lezer volgen (`<GlobalId>#n`-wachtrij, codetype met waarde, veld uit template);
`OPS_Project` in het register, met een test; de index noemt alle velden die de indeling leest; baseline alleen zonder
taken, met genormaliseerde datum; codering per stuk via het eigen `OwnerHistory`-slot; `IFC_DIRTY_KEYS` naast
`IFC_SAVE_KEYS`; geen bronbytes in herstelsnapshot en MCP-backup; controle op een vervangen bestand alleen met vreemd
deel, AutoSave stopt na één melding; manifest best effort; melding na herstel alleen bij vreemde tokens; `ifcSource` voor
IFCX (§6.6); handleiding in fase 3 en 4. Voorproef `classify-v7.py`: 35 eigen bestanden 100 % P zonder vreemde leden en
zonder vreemde herkomst; 8 modellen 100 % V.

Na ronde 7: het hele P-blok in writer-volgorde op de plek van het eerste P-stuk (de lezer haalt wortelvolgorde en
projectkalender uit de bestandsvolgorde), met een test op elke "eerste X"-keuze; een koppeling met de projectkalender
heet "volgt de projectkalender"; alleen `OPS_Assignments` heeft sleutels uit de data, ook de oude kale vorm;
`OPS_Timephased` en `OPS_TimephasedWindow` hebben vaste namen; codetypen en velden uit `OPS_StructureMeta` met terugval op
het template; een vreemd lid met een naam van de writer vervalt; `detached` bewaart `foreignMembers` en de slots van
vervallen relaties van een ander, en blijft bij het vervangen van `ifcSource`; AutoSave eist dezelfde bron; codering per
stuk met de huidige terugval zonder `IfcApplication`; naam van `IfcRelNests` alleen afgeleid bij eigen herkomst;
baseline met lege `createdAt` op naam; herkomst via `OwningApplication`; IFCX-volgorde in `ops::task`; poort met de
fixtures en concrete oude tags. Voorproef `classify-v8.py`: alle 35 eigen bestanden en de echte writer-uitvoer in
`tests/planning/fixtures/` 100 % P; de proeven van Sol en Opus uit ronde 7 zoals bedoeld.

Na ronde 8 (doel gehaald; de leden vroegen deze punten vóór fase 1 in de tekst): een pset met vreemde leden blijft
bestaan zonder eigen properties, en controle 1 bewaakt het lidmaatschap; een vreemd lid dat de herkenner als eigen zou
lezen vervalt, en elke GlobalId-sleutel in `OPS_Assignments` is eigen; de nieuwe bron komt van de writer; een live-schema
van eigen herkomst sluit baselinebomen uit; plek van het P-blok zonder P-stuk in de bron; ids van hulpstukken vanaf het
hoogste niet-P-id; `#n` in leesvolgorde en de plek van bewaarde relaties in het blok; `planningCanon` met volgorde en
keuzes, en de lijst toegestane verschillen; IFCX met één volgnummer; tekstpunten. Voorproef `classify-v9.py` volgt de
lege terugval van `OPS_StructureMeta`.

Na de besluiten van 9 november (versie 10): twee namespaces (`openaec::planning::` gedeeld, `openaec::ops::` eigen);
eigendom in IFCX op planningspad en eigen pad in plaats van op namespace; planning van een ander programma lezen en
bewerken met brontokens per veld; onbekende velden in gedeelde attributen bewaard; geen kopie in `openaec::activity`.
Ethan besliste op 9 november dat de council voorlopig uit Opus en Sol bestaat; Fable alleen op echt belangrijke momenten.

Na ronde 9 (versie 11): eigendom alleen op domeinobject, geen merkteken (zelfde eigendom na heropenen); brontoken per veld
voor elk pad als het veld onveranderd is; één bron en vaste vorm per veld voor de gedeelde schema's, elke wijziging een
nieuwe naam; bestaande paden blijven, id = pad, GlobalId uit UUID of UUID v5; geen werkplan → nieuw werkplan; WBS als
veld `parent`, geen `children`; compositiecontrole per pad zonder wortels; afbeelding op het importcontract (handmatig
gepland, vaste datums); afwezige velden blijven afwezig; lijst voor Bjorn; test openen → opslaan → heropenen → opslaan.

Na ronde 10 (versie 12): projectie per datumveld met leesregel (00:00) en test op heropenen; kop van een andere bron
blijft byte-gelijk, geen class en geen import in een bron van een ander programma; class alleen eigen als planningsklasse;
lege entry voor een pad met vreemde inkomende verwijzingen; meer bijdragen van één attribuut: één bijdrage op de plek van
de laatste; bekende velden zonder brontoken; verwijzingen als pad; nieuwe gedeelde naam verhoogt de hoofdversie;
naamveld gaat voor op `openaec::label`; `recordedTimesOrigin 'ifc'`; §5.5 in fase 4.

Na ronde 11 (versie 13): elke activity is een taak (baseline verwijst naar levende taken); geen `bsi::ifc::class` en
geen import van de app; schema's per attribuutnaam toevoegen; lege entry voor elk verwijderd pad dat nog als tekenreeks in
de uitvoer staat; `openaec::ops::`-attribuut alleen als het afwijkt; domein-id = UUID (bronpad in `ifcSource`);
weigeringen alleen op domeinpaden; leesregel voor automatisch geplande taken; oude naam terugschrijven onder oude naam;
`openaec::ops::`-naam per hoofdversie; geen aparte compositiecontrole bij opslaan (test met de flattener); test met de
projectcontrole van ifcx-explorer in CI.

Na ronde 12 (versie 14): domein-id uit het hele pad (geen botsing tussen `/a/<uuid>` en `/b/<uuid>`); `detached`
bewaart het bronpad, Ctrl+Z na opslaan zet een taak terug op haar oude pad; baseline wijst met gewone tekst; writer op de
plek van de eerste bijdrage; projectkalender `cal-default` met pad in `ifcSource`; controle 1 ook voor eigen entries;
verwijzingen zoeken op gedecodeerde tekenreeksen; melding bij een onbekend `openaec::planning::`-attribuut.

Na ronde 13 (versie 15; Sol 9, Opus 8 met "daarna 9"): volgnummer = plaats onder de ouder, taken zonder volgnummer vullen
de open plaatsen; baselinepaden in de kaart; intern id in `openaec::ops::task` als het afwijkt; `elementLinks` in
`detached`; onbekende velden tellen mee bij de zoekactie; `-dup-N` bij gelijke 128 bits; padvorm uit fase 0; geen
import-alternatief voor schema's; tests voor volgorde en crashherstel. Opus bevestigde versie 15 met een 9; daarna kwamen er alleen tekstpunten bij
(algoritme voor de volgnummers, `-dup-N` ook voor ids uit `openaec::ops::task`, de vaste plaats op de lijst voor Bjorn).
**Doel gehaald in ronde 13.**

Na fixronde 1 van de review van PR #839 (versie 16; Sol en Terra, 9 november): onbekende JSON-sleutels in eigen
properties blijven bewaard (`jsonExtras`); ongebruikte sleutels in `OPS_Assignments` blijven bewaard en schuiven achter
de sleutels van de writer (`unusedKeys`); de kaart domein-id → bron-`#id` gaat mee in de herstelsnapshot; de controle op
een vervangen bestand vergelijkt altijd de sha256 en controleert opnieuw vlak vóór het schrijven; in IFCX blijven
overschaduwde bijdragen byte-gelijk staan, en onbekende velden horen bij hun object (één regel voor bewerken en
verwijderen). Tests in §10. De voorproef `classify-v9.py` leest nu entiteiten over meer regels, weigert invoer zonder
DATA-deel of zonder entiteiten (exit 1), en volgt de uitzondering voor een live-schema van eigen herkomst; op de 60
eerdere proefbestanden geeft hij dezelfde uitkomst als ervoor.

Na fixronde 2 van de review van PR #839 (versie 17; Sol en Terra, 9 november): elke JSON-structuur heeft een vaste
identiteit in het register (sleutelpad, sleutelveld zoals `id` en `taskId`, de toewijzing achter een `Windows`-sleutel,
of de bekende waarden bij een lijst zonder sleutelveld); zonder veilige koppeling stopt opslaan met een vraag in plaats
van stil te verliezen. De kaart voor herstel staat niet meer in de snapshot maar als klein lijstje uitzonderingen per
sha256 in het manifest (`idExceptions`, `pendingIdExceptions` vóór het schrijven). De controle op een vervangen bestand
is per opslagroute beschreven: in Tauri controleert de app de inhoud vlak vóór het vervangen opnieuw, verplaatst hij het
doel eerst opzij en bewaart hij een gewijzigde versie als conflictkopie; directe terugval is er met een vreemd deel niet
meer; in de browser blijft een racevenster tot `close()`, eerlijk beschreven; de site heeft een harde garantie. In IFCX
schrijft de writer een eigen attribuut met overschaduwde bijdragen altijd, zodat een oudere bijdrage niet weer actief
wordt. De voorproef `classify-v9.py` heeft één scanner die STEP-tekst en commentaar kent, en weigert invoer zonder
STEP-kop, zonder `END-ISO-10303-21;`, met een afgebroken tekst of commentaar, of met een laatste statement zonder `;`
(exit 1); op de 62 eerdere proefbestanden is de uitkomst gelijk, op één bestand na waar de vorige versie fout las.

Na fixronde 3 van de review van PR #839 (versie 18; Sol en Terra, 9 november): gelijke waarden zijn geen identiteit
meer. Een JSON-item zonder sleutelveld (of met een dubbel sleutelveld) en met onbekende sleutels krijgt bij het lezen
een herkomstmerk `ifcOrigin` op het domeinitem; dat reist mee door bewerken, undo en herstel, en ontbreekt het of
staat het dubbel, dan stopt opslaan met de bestaande vraag. Paren op waarden en op volgorde is weg. In Tauri vervangt
geen stap meer een bestaand bestand: een nieuw, smal Rust-commando `place_file_exclusive` plaatst exclusief
(`RENAME_NOREPLACE`, `RENAME_EXCL`, `SetFileInformationByHandle` zonder vervangen), met `createNew` als terugval; staat er weer een
bestand op het doel, dan stopt opslaan en blijven alle bestanden staan. Het fout- en herstelpad en het opruimen van
eigen restbestanden (op id en sha256 uit het manifest) zijn beschreven; per route staat de echte garantie. Het commando
is goedgekeurd onder voorwaarden (wrakko, 9 november 2026, §11). De voorproef `classify-v9.py` weigert een `#id` dat twee keer voorkomt en controleert de
volgorde van de secties (HEADER met ENDSEC, dan DATA); 13 oude proefbestanden uit ronde 5 zonder `ENDSEC` na de HEADER
weigert hij nu terecht, de andere 44 geven dezelfde uitkomst.

Na fixronde 4 van de review van PR #839 (versie 19; Sol en Terra, 9 november): de terugval `link()` + `unlink()` is
geschrapt, want die liet een nieuw bestand verdwijnen; zonder atomaire exclusieve hernoemstap laat de app het doel
staan en biedt hij *Opslaan als*. Na een crash tussen stap 3 en 4 blijft de nieuwe planning als herstelkopie staan.
Bewerkingen die een lijst opnieuw opbouwen, geven het herkomstmerk door, en MCP en export laten het weg. Het commando
eist dat precies één pad een eigen hulpbestand is. Zonder vastgelegd herstelrecord (§4.10, stap 0) stopt het vervangen vóór stap 3.

Na de merge van #839 en na fase 0 (versie 20; PR #863, 9 november): de testeis "de manifeststap faalt: opslaan lukt
toch" geldt alleen waar het manifest vrijblijvend is (VERVOLG uit ronde 5); de eis voor herstelkandidaten staat in §8
(fase 2). Drie besluiten van wrakko na fase 0 (§11): een oud eigen bestand met een los `IfcProject` gaat als model zonder
planning; `Creators` is een constant `#`-slot; alleen het eerste live-schema is D, en de writer maakt geen eigen
aggregatie, nest of schematoewijzing voor wat al in een bewaarde relatie staat. Na ronde 1 van de review van #863
(Terra): verplaatst de planner een taak, dan haalt de writer haar uit de bewaarde relatie en schrijft hij de nieuwe plek
(wijzigingslijst, undo). Ook rechtgezet: kale sleutels in
`OPS_Assignments` stonden in geen tag; meer psets hebben namen uit de data. Poort na de wijziging: 2607 checks groen, met
de vergelijking met `classify-v9.py`.

Na de tweebestandenproef (versie 23, 27 november 2026) koos de technisch eigenaar voor een eigen bronverwijzing op
het werkplan. §5.0 legt de vorm en de eisen aan de profielversie en leesbaarheid vast en verwijst naar het onderzoeksrapport.
§11 bakent af dat de besluiten van 16 en 17 november over terugschrijven en vanzelf laden voor STEP gelden; voor IFCX
met een gebouwmodel gaat §5.0 voor.

Op 27 november 2026 (versie 24) legde de technisch eigenaar de behandeling van onbekende planningsgegevens, de bronverwijzing en modelkoppelingen van profiel 1.2.0 en de opslagbescherming voor IFCX vast (§5.0, §5.5, §6.4). Het bouwplan staat in §8.

## 13. Bronnen

- Issue #804 (DutchSailor, 2026-11-02); issue #748; issue #336; issue #292; PR #547 / commit `5b2812f94`.
- `src/services/ifc/ifcReader.ts:178-185, 442, 466-468, 982-985, 1105-1115, 1156-1161, 1377-1423, 1749, 1768-1777, 1984,
  2062, 2343-2357, 3473-3506, 3570-3612`;
  `ifcWriter.ts:231-258, 343, 393, 447-449, 453, 462-483, 676-694, 825, 1160-1167, 1268, 1542, 1600, 1675, 1727-1732,
  1830-1838`; `ifcPsets.ts:77, 707`; `src/state/slices/sequenceSlice.ts:79`; `fileSlice.ts:576-594`;
  `src/state/ifcSaveInput.ts:13, 66-69, 116-137`; `ifcReader.ts:384, 2225-2246, 2359-2366, 3283-3293, 3455-3470, 3489`;
  `ifcWriter.ts:112-119, 185, 413, 1596-1600`; `src/state/slices/{documentSlice.ts:598-602, resourceSlice.ts:252}`;
  `src/services/recovery/recoverySnapshotInput.ts:12`; `ifcReader.ts:1449, 2202-2219, 3256, 3272, 3380-3390, 3458-3462`;
  `ifcPsets.ts:628-636`; `ifcWriter.ts:418, 549-553`; `src/hooks/useAutoSave.ts:155`; `src/state/taskTree.ts:94-98`;
  `ifcTaskSlots.ts:94, 324-340`; `ifcWorkControlSlots.ts:45-86`; `ifcPsets.ts:381-394`; `ifcConstants.ts:52-56`;
  `src/state/documentContract.ts:298`; `src/state/snapshot.ts:180-189, 218`; `src/state/ifcSaveInput.ts:135`;
  `src/services/recovery/{recoverySnapshotInput.ts, recoveryManifest.ts:4, recoveryStore.ts:378}`;
  `src/hooks/useRecoveryRestore.ts:90`; `src/hooks/useAutoSave.ts:143-148`; `src/services/mcp/backupService.ts:312`;
  `headless/mcp-server/src/{backupFs.ts:35, nodeFs.ts:358}`; `src/components/panels/IFCPanel.tsx:39-58`;
  `fileSlice.ts:898, 1396-1399, 1474, 1500, 1658`; `src/services/fileAccess/{tauriBackend.ts:22, 87-90,
  webBackend.ts:124, siteBackend.ts:43}`; `formatRegistry.ts:142`; `src/core/{index.ts:53, api.ts:120}`;
  `headless/server/server.mjs:269`; `src/utils/devBridge.ts:89-91`; `tests/planning/check-ifc-roundtrip.ts:852-881`.
- IFC5-development `schema/ifcx.tsp`, `src/ifcx-core/composition/{compose.ts, path.ts}`, `layers/layer-stack.ts`,
  `schema/schema-validation.ts`, `examples/Hello Wall/`.
- IFCCAD `docs/experiments/ifccad-document-lifecycle.md`, `schemas/ifccad/experimental-contract-0.6.0.md`.
- ifcx-explorer `examples/reference-school/planning/work-packages.ifcx`, `schemas/openaec-reference.ifcx`,
  `crates/ifcx-project/src/graph.rs`, `crates/ifcx-reference/src/lib.rs:96-102`.
- Open-Calculations-Studio `packages/core/src/ifcx/namespace.ts`, `identiteit.ts`; open-bim-studio `exchange/ifcx/bim_ifcx.dl`.
