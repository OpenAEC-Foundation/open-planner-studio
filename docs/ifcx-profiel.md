# Het IFCX-profiel van Open Planner Studio

Dit document beschrijft hoe Open Planner Studio een planning in IFCX schrijft en leest: de kop, de paden, de
attributen met hun velden, de vorm en betekenis van elk veld, de projectie naar de gedeelde attributen, de betekenis
van lag, de regels R0, R1, R3, R4, R5 en R6 (R2 ging op in R4), de route waarlangs schrijver en lezer lopen (*De route*),
en de versieregel. De code staat in
`src/services/ifc/ifcx/`. De velden, de betekenis van lag en de proeven zijn eigen keuzes van deze repo.

## Status: vastgelegd

De featureflag `ifcx` is eraf (december 2026): IFCX staat voor iedereen aan. Vanaf dat moment krijgt elke wijziging
van een attribuutnaam of de betekenis ervan een nieuwe naam (ontwerp §5.3). Bestanden die een planner vóór die tijd
met de flag aan als IFCX opsloeg, kan deze versie van de app weigeren.

De IFCX-kern draagt project, werkplan, werkschema, kalenders, taken, relaties, resources,
toewijzingen en baselines, met de velden van *De overige velden*. Wat IFCX nog niet draagt, weigert de writer (zie
*Wat de writer weigert*).

Sinds profiel `1.2.0` kan het eigen planningsbestand ook verwijzen naar een los IFCX-model en naar bouwdelen
in dat model. De bronverwijzing staat op het werkplan. Sinds profiel `1.11.0` staan de bouwdelen van een taak in
gedeeld werk (`openaec::work`), waar de taak met `openaec::work::reference` naar verwijst.
De app opent ook een bestand van een ander programma met bekende attributen in
`openaec::planning::`. De eerste opslag schrijft in dat bestand en zet er `openaec::ops::v2::document` bij; wat het
andere programma schreef blijft staan. Daarna leest de app het bestand als eigen bestand tussen de gegevens van anderen.

**De profielversie.** Verandert later de projectie van de writer (wat de writer voor een planning in het bestand zet,
gedeeld of precies), dan gaat de profielversie (`formatVersion`) omhoog, en moet de lezer voor een bestand met de oude
versie de oude projectie kunnen narekenen; anders weigert R2 elk oud bestand (besluit van Trias, 24 november 2026).

## De maat en de regels

Besluit van Trias, 24 november 2026, letterlijk: "Voor dezelfde planning is IFCX niet slechter dan IFC (STEP) op main.
BLOKKEERT is: IFCX verliest of verandert iets wat STEP bewaart; IFCX weigert wat STEP opslaat; of twee voorstellingen
van één feit in het bestand spreken elkaar tegen en de lezer kiest stil. Een waarde die STEP op main ook aanneemt en
hetzelfde behandelt, is geen blokkade." "Uitzondering: waar STEP op main een dubbele identiteit of een verwijzing
zonder doel stil verandert om te kunnen opslaan, mag IFCX weigeren", op voorwaarde dat "de weigering noemt welk id,
welke GlobalId of welke relatie het is, zodat de planner het zelf kan rechtzetten. Stil hernoemen blijft verboden." Een
taak onder twee ouders valt "onder dezelfde uitzondering, met dezelfde voorwaarde voor de melding". Het waardedomein
per vorm (regel A) blijft streng.

Na vier reviewrondes met 23 blokkades (6, 5, 6 en 6) zag Trias twee wortels. Bij lezen droeg het bestand veel feiten
twee keer (gedeeld en precies) en moest de lezer bij elk verschil kiezen wie voorgaat; elke voorrangsregel was een
plek voor een stille keuze. Bij schrijven werd "wat de planning na opslaan en heropenen is" nagebouwd met losse
functies, terwijl het antwoord al bestaat: wat de STEP-writer en de STEP-lezer van de app samen opleveren. Daarom
gelden sinds fixronde 4 drie regels (besluit van Trias, 24 november: "akkoord met R0, R1 en R2"), letterlijk:

- **R0 (identiteit):** "de writer toetst eerst de invoer op dubbele id's, dubbele GlobalIds, relaties zonder doel en
  een taak onder twee ouders, en weigert met `inconsistent` en de namen erbij." Code: `assertIdentity` in
  `ownFile.ts` (met `identityProblems` uit `identity.ts`), op de invoer van de aanroeper, en in
  de projectie, dus ook in de lezer (zie *De route*).
- **R1 (schrijven):** "de planning die IFCX opslaat is letterlijk wat STEP zou teruggeven. De writer neemt een kopie
  van zijn invoer, haalt die door de STEP-writer en de STEP-lezer van de app (dezelfde code en dezelfde opties als
  Ctrl+S en heropenen, in het schema van het project), en schrijft die uitkomst. De zelfcontrole blijft: teruglezen en
  rechtstreeks vergelijken met die uitkomst." Sinds december 2026 vervangen door *Eén route* hieronder.
- **R2 (lezen, sinds fixronde 6 opgegaan in R4):** "de gedeelde gegevens in het bestand zijn precies de projectie van de precieze. De lezer leest de
  precieze kant, rekent met de projectie van de writer uit wat er gedeeld had moeten staan, en vergelijkt dat met het
  bestand. Elk verschil is `invalid`." Code: `assertProjection` in `ifcxReader.ts`, met `composeIfcxDocument` uit
  `projection.ts`, dezelfde functie als de writer. Sinds fixronde 6 is dat de vergelijking van R4.

In fixronde 5 vond de review drie plekken waar informatie niet één-op-één werd gedragen: de zelfcontrole liet een deel
van wat STEP teruggeeft buiten de vergelijking (een eindmijlpaal schoof bij heropenen van 16:00 naar 07:00), de
precieze kant droeg de lag twee keer (acht dagen naast 25 %), en twee verschillende GlobalIds konden hetzelfde pad
krijgen. De technisch eigenaar keurde drie aanscherpingen goed (24 november), letterlijk:

- **R1 volledig:** ""Wat STEP zou teruggeven" is alles wat de STEP-lezer teruggeeft en wat de laadgrens of een
  volgende opslag gebruikt: het model én wat de lezer daarnaast doorgeeft (`AtDayEnd`, `ifcLiteralCalendarIds`, de
  toestand van het minutenmodel, en wat je verder vindt). De precieze kant draagt het, de zelfcontrole vergelijkt
  het." En: "READ_METADATA mag alleen het leesmoment zelf bevatten, met reden." Zie *Wat de STEP-lezer naast het
  model teruggeeft*.
- **De publieke lezer geeft het gecontroleerde precieze model terug.** "De STEP-rondgang bij openen (jouw punt 8) gaat
  eruit." Zie *R2: lezen toetst de projectie*, punt 8.
- **R3 (nieuw):** "de precieze kant draagt elk feit één keer, in de vorm waarin STEP het bewaart; identiteit en pad zijn
  één-op-één." Met "Eén lag met eenheid in de precieze kant; de gedeelde kant is daar de projectie van" en "Een padvorm
  waarin een oude tekst-GlobalId en een echte IFC-GlobalId nooit hetzelfde pad geven, door de vorm zelf en niet door
  een andere hash-namespace. Schrijver en lezer gebruiken dezelfde ene functie, heen en terug." Zie *R3: elk feit één
  keer* en *Paden en identiteit*.

**Fixronde 6: R4.** Zes reviewrondes naast elkaar laten één patroon zien. De schrijfkant is sinds R1 dicht: de
schrijver schrijft alleen wat een STEP-rondgang ervan maakt. Alle blokkades van ronde 4, 5 en 6 zaten aan de leeskant:
de lezer aanvaardde bestanden die de eigen schrijver nooit schrijft, en hij toetste ze veld voor veld en met losse
regels (R0, R2, R3). Elke ronde vond de review een combinatie van op zich geldige velden die STEP anders zou maken
(ronde 6: een dagtaak met een tweede duur in minuten, een project op het lege tekstpad, een werkelijk einde met 50 %
voortgang). Besluit van de technisch eigenaar, letterlijk: "Ja op R4: de lezer aanvaardt een bestand alleen als de
eigen schrijver het voor de gelezen planning precies zo zou schrijven, als toets die weigert met het eerste verschil
(object en veld), nooit als reparatie. R0, R2 en R3 mogen opgaan in R4 waar R4 ze dekt; de vormtoets vóór het lezen
blijft. Het past bij "de kern opent uitsluitend het eigen profiel"." Zie *R4: het bestand is een vast punt van de eigen
schrijver*.

**Fixronde 7: R5.** Zeven rondes naast elkaar laten zien waar het na R4 nog schuurt: er waren in de kern meer planningen
in omloop dan één. De rauwe eerste lezing, de planning na de laadgrens, wat de schrijver in zijn zelfcontrole terugleest,
en wat STEP na een tweede opslag teruggeeft. R4 vergelijkt tegen de ene, de schrijver toetste zichzelf tegen een andere,
en de keuze voor `recordedFields` in ronde 6 nam een derde als maat. Elke blokkade van ronde 6 en 7 is een plek waar twee
partijen een andere planning als "de" planning namen. Regel R5, letterlijk: "De kern kent één canonieke planning: de
planning zoals de app haar na het laden heeft. De schrijver schrijft die, de lezer geeft die terug, en R4 vergelijkt
daartegen. Niets in de kern leest of controleert langs een andere." Besluit van de technisch eigenaar, letterlijk: "R5
(één canonieke planning: zoals de app haar na het laden heeft; schrijver, lezer en R4 gebruiken alleen die), met de proef
in twee richtingen: ja." Zie *R5: één canonieke planning*.

**Fixronde 8: R6.** De rondes naast elkaar. In ronde 6 bleek de STEP-rondgang op haar eigen uitkomst geen vast punt (de
D7-mijlpaal, een oude planning die een `TimeModel` krijgt); dat loste de laadgrens op. In ronde 7 schreef de schrijver
iets wat de eigen lezer weigerde; daar kwam R5 voor. In ronde 7b bleef een pauze buiten de werkdag bij een tweede
rondgang niet zoals ze was; daar kwam een weigering voor. In ronde 8 gaf de afgeleide restduur van een gestarte dagtaak
bij een tweede rondgang een letterlijke kalender, en werd een kalender met 9½ nominale uren 9 uur met werktijden. Wat ze
gemeen hebben: de kern paste de STEP-rondgang meer dan eens toe (twee keer in de schrijver, één keer in de lezer voor
R4) en nam aan dat een tweede rondgang niets meer verandert. Op main is dat niet waar: STEP verandert bij een tweede
opslag zelf nog dingen. Besluit van de technisch eigenaar (25 november), letterlijk: "ja op R6 en ja op punt 3."

- **R6:** "de STEP-rondgang hoort alleen bij het schrijven en gebeurt daar precies één keer, op de invoer; het bestand
  draagt de eerste STEP-lezing na de laadgrens zonder verlies; de lezer geeft precies die terug, zonder rondgang en
  zonder normalisatie; R4 vergelijkt het bestand byte voor byte met de projectie van de gelezen planning."
- **Punt 3:** "de pauzeweigering vervalt; IFCX volgt STEP, ook bij de tweede opslag. Het stille verlies blijft een fout
  van main in 2352."
- **Aanvulling op R6 (F3-2, besluit van de technisch eigenaar, 25 november), letterlijk:** "Het toewijzings-id is de enige
  waarde die de STEP-lezing niet uit het bestand haalt. De IFCX-schrijver leidt het af zoals STEP een toewijzing herkent:
  taak, resource-GlobalId en plaats. Het profiel benoemt dat. Een eigen proef legt vast dat alles behalve dit id gelijk
  is aan de STEP-lezing, en dat twee opslagen van dezelfde planning byte-gelijk zijn." Zie *Toewijzing*; de proef is
  "aanvulling op R6" in `check-ifcx-kern.ts`.
- Bij omzetten tussen IFC en IFCX (F3-5) blijft de schemakeuze behouden. De open vraag over een STEP-kop hoort
  alleen bij het STEP-bestand. Zie *Werkplan* voor het lezen van oudere IFCX-bestanden met die markering.

R4 en de tweede richting van R5 golden daarmee voor de projectie, niet voor de hele schrijver, zolang IFCX gelijk moest
zijn aan STEP.

**Eén route (december 2026).** Opslaan als IFCX had twee routes: de directe route voor wat STEP ongewijzigd teruggeeft,
en voor de rest de STEP-rondgang met een zelfcontrole tijdens het opslaan. Besluit (december 2026): opslaan als IFCX
heeft één route, de canonieke planning rechtstreeks uit het document, zonder terugval op STEP. STEP is niet de maat.
Wat het document heeft en het profiel kan dragen, houdt IFCX; wat het profiel niet kan dragen, weigert de writer. Nooit
stil iets laten vallen, en nooit iets schrijven wat de lezer als een andere planning teruggeeft. Sindsdien:

- De maat is het document zelf: `readIfcx(writeIfcx(x))` is de planning van x, op de punten na die *Wat de schrijver
  gelijkzet* noemt. De STEP-writer en de STEP-lezer komen in de IFCX-kern niet meer voor.
- R1 en de STEP-kant van R6 vervallen. R0, R3, R4 en R5 blijven; R5 en R4 gelden nu voor de hele schrijver: een tweede
  opslag van de gelezen planning geeft byte voor byte hetzelfde bestand.
- De zelfcontrole tijdens het opslaan vervalt (en daarmee de weigering `self-check`). Het bewijs staat in de CI: *De
  proef heen en terug*.

## Het bestand

```json
{
  "header": { "id": "urn:openaec:planner:<pad van het project>", "ifcxVersion": "ifcx_alpha", "dataVersion": "1.0.0",
              "author": "…", "timestamp": "2026-11-24T08:00:00.000Z" },
  "imports": [
    { "uri": "https://github.com/OpenAEC-Foundation/ifcx-schema/releases/download/v2026.52.2/openaec.ifcx" }
  ],
  "schemas": { "openaec::planning::activity": { "value": { "dataType": "Object", "objectRestrictions": { … } } }, … },
  "data": [ { "path": "<pad>", "attributes": { "openaec::planning::activity": { … }, "openaec::ops::v2::task": { … } } }, … ]
}
```

- **Kop**: `id` is `urn:openaec:planner:` met het pad van de GlobalId van het project (zie *Paden en identiteit*). `ifcxVersion` is `ifcx_alpha`,
  `dataVersion` heeft de vorm `MAJOR.MINOR.PATCH`. `author` is de projectie van de auteur van het project, of
  `Open Planner Studio` als die leeg is. `timestamp` is het moment van schrijven (ISO 8601, UTC). De kop heeft een
  waardedomein zoals elk attribuut (`HEADER_VALUE` in `ownAttributes.ts`); writer en lezer toetsen hem met dezelfde
  functie.
- **`imports`** noemt sinds profiel `1.11.0` als eerste de versie van het gedeelde schema (`SCHEMA_IMPORT` in
  `schemaImport.ts`). Dat is de enige plek voor die versie: de kop krijgt geen `openaecSchema`. De app haalt de URL niet
  op. Een andere versie, een onbekende import en een ontbrekende versie zijn geen reden om te weigeren. Bij het opslaan
  komt er één verwijzing naar de huidige schemaversie, gevolgd door elke andere import zoals die in het bestand stond
  (`ifcxReferences.otherImports`). In bestanden tot en met `1.10.0` is `imports` leeg. De app toont de schemaversie
  en de profielversie die ze schrijft in Instellingen, onder het versienummer (#1755, punt 9).
- De app schrijft geen `bsi::ifc::class`, geen `children` en geen `inherits`.
- **`schemas`** bevat voor elk attribuut dat in het bestand voorkomt de definitie. Die komt uit dezelfde tabel als het
  schrijven en lezen (de registratie per node in `nodes.ts`).
- **`data`**: één entry per object, in deze volgorde: werkplan, werkschema, projectkalender, de andere kalenders,
  taken (in de volgorde van de takenlijst), relaties, resources, toewijzingen, baselines (elk in de volgorde van de
  planning) en gedeeld werk. Elke entry staat op één regel.

## Profiel 2.0.0: elk gegeven één keer, in het gedeelde deel

Tot en met profiel `1.11.0` droeg elk object een precies attribuut in `openaec::ops::` met alle feiten en een gedeeld
attribuut in `openaec::planning::` als projectie voor andere programma's. Een ander programma kon het gedeelde deel
lezen, maar een wijziging daarin opende niet: de lezer las alleen de precieze kant. Besluit van de eigenaar (#1755,
punt 3): elk gegeven staat één keer, in het gedeelde `openaec::planning::*`, dat OPS uitbreidt waar het een woord
mist. Het eigen deel houdt alleen wat van OPS zelf is. R2 en de dubbele kant vervallen. Sinds profiel `2.0.0`
(`ONE_FACT_PROFILE_VERSION` in `profile.ts`) schrijft de app zo; de lezer kiest de indeling uit `formatVersion`
(`layoutOf`). Een bestand tot en met `1.11.0` opent zoals voorheen en gaat bij de volgende opslag naar `2.0.0`
(proef: `datumgevallen-1.11.ifcx` slaat op als `datumgevallen.ifcx`).

**De regel van de precisie.** Het gedeelde deel heeft vaste vormen: een duur is een ISO 8601-duur, een moment is lokaal
zonder zone, een lag in procenten is een verhouding. Een waarde die in die vorm niet precies terugkomt, staat in het
eigen attribuut onder haar eigen naam, en het gedeelde veld ontbreekt dan (`placed` in `fields/placement.ts`). Waar elke
geldige waarde in de gedeelde vorm past, is er geen eigen veld (`encoded`). Zo staat een feit nooit twee keer en kiest
de lezer nooit tussen twee waarden. Waar dat geldt:

- **Taak**, de duur: `duration` is `P<dagen>D` voor een dagtaak en `PT<minuten>M` voor een uurtaak met minuten; een
  uurtaak zonder minuten houdt `durationUnit`, een dagtaak met minuten `durationMinutes`, een afwijkende dagtelling van
  een uurtaak `scheduleDuration`, en de restduur `remainingTime` of `remainingMinutes` als `remainingDuration` haar niet
  draagt. Een constraint met een lege datum staat als geheel in `constraint` of `constraint2` van `openaec::ops::v2::task`.
- **Relatie**: `lag` alleen voor een percentage waarvan de verhouding niet precies terugkomt (`timeLagRatio` is het
  percentage met de komma twee plaatsen naar links, als tekst verschoven: 0,7 % wordt precies `0.007`).
- **Resource**: `availabilitySteps` als een `from` geen lokaal moment is. **Toewijzing**: `workWindowStart` en
  `workWindowFinish` als ze geen moment op de minuut zijn. **Baseline**: `projectEnd` als het geen lokaal moment is,
  `createdAt` als het geen ISO-moment is (een tekst uit P6 of XER), en de rijen als geheel (`tasks`) als een datum in
  een rij dat niet is. `projectDuration` is `P<dagen>D` in werkdagen van de projectkalender; de `duration` van een rij
  is `P<dagen>D` in de dagen die de taak telde.
- **Werkplan**: `startDate` en `endDate` als de projectdatum een tijd heeft; `start` en `finish` dragen de dag.

Een lege tekst in een moment (`''`) betekent "geen moment" en staat er niet; een verplicht moment leest dan als `''`,
een optioneel als afwezig. Een speling van 0 dagen, `isCritical` onwaar en een duur van 0 voor de baseline staan er
evenmin. Een ISO-duur heeft nooit e-notatie (`plainNumber` in `isoValues.ts`).

**Wat het gedeelde deel draagt** (de veldnamen; de waardevormen staan in de schema's van het bestand):

| Attribuut | Velden |
|---|---|
| `openaec::planning::workplan` | `name`, `description`, `start`, `finish`, `calendar`, `statusDate`, `activityCodeTypes`, `customFieldDefs`, `customTaskTypes` |
| `openaec::project::metadata` | `author`, `organization` (het bedrijf), `createdAt`, `modifiedAt`, `contact`, `logo` (een data-URL `data:image/png;base64,…`); `name`, `description`, `number` en `client` schrijft OPS niet |
| `openaec::source::embeddedFile` | het P6-bronbestand van een XER-import, op de knoop van het werkplan: `encoding` (`base64`), `data`, `byteLength`, `sha256`; `fileName` en `mediaType` schrijft OPS niet |
| `openaec::planning::calendar` | `name`, `description`, `predefinedType`, `exceptionTimes`, `workDays`, `workStartHour`, `workEndHour`, `hoursPerDay`, `breakStartMinute`, `breakDurationMinutes`, `workTime`, `workingExceptions` |
| `openaec::planning::activity` | `name`, `description`, `identification`, `parent`, `place`, `predefinedType`, `isMilestone`, `milestoneKind`, `milestoneMandatory`, `isSummary`, `manuallyScheduled`, `isHammock`, `priority`, `calendar`, `durationType`, `completion`, `start`, `endExclusive`, `duration`, `remainingDuration`, de momenten `scheduleStart` tot en met `stop`, `totalFloat`, `freeFloat`, `isCritical`, `actualDuration`, `constraint`, `secondaryConstraint`, `deadline`, `levelingDelay`, `levelingDelayType`, `splits`, `workRule`, `notes`, `activityCodes`, `customFields`, `customTaskType`, en `schedule` op een taak zonder ouder |
| `openaec::planning::sequence` | `relatingProcess`, `relatedProcess`, `sequenceType`, `timeLag` of `timeLagRatio`, `lagDurationType` |
| `openaec::planning::resource` | `name`, `description`, `resourceClass`, `isCost`, `maxUnits`, `costPerHour`, `calendar`, `availability`, `unitOfMeasure`, `parent` |
| `openaec::planning::assignment` | `relatingProcess`, `relatedResource`, `scheduleUsage`, `scheduleContour`, `plannedUsage`, `contourValues`, `workStart`, `workFinish`, `plannedWork`, `actualWork`, `remainingWork`, `cost` |
| `openaec::planning::baseline` | `name`, `start`, `finish`, `createdAt`, `projectFinish`, `projectDuration`, `tasks`, `workplan` |

`start` en `endExclusive` van een taak, `start` en `finish` van een baseline, `schedule` van een taak zonder ouder en
`workplan` van een baseline blijven een projectie (*Datums*, *Profiel 2.1.0*): de lezer van één planning leest ze niet,
en een andere waarde opent niet. Een ander programma verschuift een taak met de momenten.

**Wat van OPS zelf is** staat onder `openaec::ops::v2::`: `openaec::ops::v2::document` (profielversie, project-id en
-pad, de projectinstellingen, de rekenopties en het rekenprofiel, de baselinekeuze, het tijdmodel),
`openaec::ops::v2::p6Source` (`project`: het P6-project in het ingesloten bronbestand),
`openaec::ops::v2::task` (het interne id, de spelingen in minuten, de tijdverdeling, `unrecorded`, kleur, externe
koppelingen, de MS Project- en P6-velden), `openaec::ops::v2::calendar` (id, herkomst van de feestdagen, P6-bron,
bibliotheek, letterlijke IFC-tijden), `openaec::ops::v2::sequence` (id en de P6-grens), `openaec::ops::v2::resource`
(id, kleur, bibliotheek), `openaec::ops::v2::assignment` (id) en `openaec::ops::v2::baseline` (id, bronproject,
`rowSources`: de bron-id's per rij, op volgorde van taak). Behalve `openaec::ops::v2::document` mag elk eigen attribuut
ontbreken (`OWN_ATTRIBUTE` in `profile.ts`). De namen van `1.x` (`openaec::ops::document` enzovoort) blijven voor de
oudere indeling; het gedeelde schema draagt beide.

Een versie van de app van vóór `2.0.0` kent `openaec::ops::v2::*` niet. Een onbekend attribuut onder `openaec::ops::`
leest ze als werk van een nieuwere Open Planner Studio, en de gebruiker krijgt de vraag het bestand met een nieuwere
versie te openen. Daarom staat `openaec::ops::v2::document` als eerste attribuut op het werkplan: dat ziet zo'n app vóór
alle andere. Dat geldt niet voor een bestand met paden van een ander programma (een import die als `.ifcx` is
opgeslagen): zo'n app weigert eerst die paden, omdat ze de profielversie alleen in `openaec::ops::document` zoekt, en
meldt dan dat ze het bestand niet kan openen. Er gaat niets verloren.

Elke taak die OPS schrijft heeft een `duration`, en elke kalender `workDays`, `workStartHour`, `workEndHour` en
`hoursPerDay`. In het gedeelde schema zijn die velden optioneel, omdat een ander programma ze niet altijd heeft; de
schema's in het bestand zijn die van het gedeelde schema, en de lezer van een eigen bestand eist ze zelf
(`optionalForOthers` in `fieldTable.ts`).

De lezer van een eigen bestand is in profiel `2.0.0` nog even streng als in `1.x`: het bestand moet byte voor byte zijn
wat de schrijver voor de gelezen planning schrijft (R4). Een gedeeld gegeven dat een ander programma veranderde, opent
als die nieuwe waarde zolang de schrijver het zo terugschrijft; anders weigert de lezer met object en veld. Het verdraagzame
lezen en opslaan zonder verlies volgen in een tweede stap (#1755, punt 1, 2 en 8).

Een bestand van een ander programma leest de app met dezelfde veldtabellen (`*_LAYOUT`): de gedeelde velden van
`2.0.0` die een ander programma schrijft (zoals `duration` en `scheduleStart`), en `openaec::ops::v2::*` op een object
dat OPS schreef. Alleen op zo'n object betekent een ontbrekend veld de standaardwaarde; op een object van een ander
programma blijft het onbekend. Staan er momenten bij een taak (`scheduleStart`, `scheduleFinish`), dan gaan die voor:
`start` en `endExclusive` vullen alleen aan wat ontbreekt, en een `duration` uit het bestand blijft staan. Een nieuw gedeeld
veld van `2.0.0` dat de app niet kan lezen, bijvoorbeeld een duur `PT8H` of een moment met tijdzone, blijft achter en staat
in de melding; de rest van het bestand opent. Een object met een attribuut van `1.x` leest de app zoals voorheen
(`foreignPlanning*.ts`). Slaat een ander programma een bestand van `2.0.0` onder zijn eigen kop op, dan leest de app
het zoals het bestand van `1.11.0` met dezelfde planning.

**De `1.x`-indeling**, die de lezer voor oudere bestanden blijft lezen: de precieze kant draagt elk feit één keer (R3).
De lezer leest alleen `openaec::ops::`. Een veld staat er niet als het de standaardwaarde heeft: een lege tekst,
prioriteit 500, geen mijlpaal, `WORKTIME`, voortgang 0, geen lag, het id dat uit het pad volgt (`cal-default` voor de
projectkalender, het pad uit de kop voor het project), de plaats onder de ouder die uit de volgorde van de entries volgt,
en de ingevulde velden die uit de waarden volgen. De gedeelde kant is alleen de projectie: de lezer rekent haar na en
weigert elk verschil (R2). In een bestand met bronverwijzing leest de lezer een gedeelde `start` op
`openaec::planning::baseline` waarvan de precieze kant geen start draagt wel, als `ifcxReferences.baselineStarts`
(`ifcxReader.ts`). De subparagrafen van *Attributen* beschrijven deze indeling.

De status van een taak staat er niet: hij volgt uit de voortgang en de werkelijke datums, zoals de STEP-lezer hem ook
teruggeeft.


## Profiel 2.1.0: meer planningen in één bestand

Sinds profiel `2.1.0` schrijft OPS op elke taak zonder ouder `schedule` (het pad van het werkschema) en op elke baseline
`workplan` (het pad van het werkplan). Een bestand van `2.0.0` heeft die velden niet; de lezer rekent voor zo'n bestand
de projectie zonder die velden na (`IfcxFileForm.beforePlanningMembership`).

Een bestand met meer dan één werkplan met een werkschema deelt de app op in één deel per zo'n werkplan
(`ifcxPlanningParts` in `planningParts.ts`). Heeft hooguit één werkplan een werkschema, dan opent de app het eerste
werkplan met alle taken, zoals een bestand van een ander programma (*De route*). Een deel bevat het werkplan, zijn
werkschema's, de taken waarvan de taak zonder ouder met `schedule` naar een van die werkschema's wijst, hun onderliggende
taken, de relaties en toewijzingen van die taken, de baselines met dat `workplan`, en alles wat bij geen planning hoort
(kalenders, resources, het model). Een taak zonder ouder en zonder `schedule`, en een baseline zonder `workplan`, horen
in zo'n bestand bij geen planning: ze blijven in het bestand en openen niet, en de app meldt welke dat zijn. Elk deel
opent in een eigen tabblad; de app vraagt welke planningen ze opent en Recent onthoudt welke openstaan.

Een tabblad schrijft alleen de knopen van zijn eigen deel: de basis van de samenvoeging is wat het tabblad opende, beperkt
tot wat het bestand heeft. De andere planningen, de begroting en het model blijven zoals ze zijn. Krijgt een bestand met
één werkschema bij het opslaan een tweede, dan schrijft de app op de bestaande taken zonder ouder en zonder `schedule`
het werkschema waar ze tot dan toe bij hoorden, en op baselines zonder `workplan` het enige werkplan
(`membershipToKeep`); zo blijven ze bij hun planning. Had het bestand nog geen werkschema, zoals een vreemd bestand,
dan schrijft de app voor het eerste werkplan een werkschema en hangt ze de taken en baselines daaraan, want dat werkplan
opende als de planning.

Een relatie (`openaec::planning::sequence`) tussen taken van twee planningen opent in beide tabbladen als een koppeling
met een taak van buiten (`ExternalLink` zonder bestandspad). De rekenkern gebruikt de momenten van de andere taak uit het
bestand als vaste grens. Het tabblad bewaart per relatie het pad van de relatieknoop en van de andere taak, en het
project en de taak van de andere planning, in `IfcxModelReferences.planningRelations`. Een koppeling hoort bij een
relatie zolang ze naar die taak van de andere planning wijst (`planningRelationOf`); een gekopieerde koppeling krijgt een
eigen relatieknoop. Bij het opslaan schrijft het tabblad de relatie weer als relatieknoop. Een nieuwe relatie kan alleen
naar een taak die al in het bestand staat. Staan beide planningen open, dan neemt een tabblad bij het wisselen de nieuwe
momenten van het andere over.

Een nieuwe planning in een geopend bestand (`addPlanningToFile`) krijgt een eigen werkplan en werkschema, en deelt de
kalenders en resources van het bestand: ze houden hun GlobalId en hun pad. Tot de eerste opslag bevat de basis van haar
samenvoeging alleen die gedeelde objecten, zodat de eerste opslag het werkplan en het werkschema altijd toevoegt.

## Paden en identiteit

Het pad van een nieuw object volgt uit zijn GlobalId, met één functie heen en terug (`pathOfGlobalId` en `globalIdOfPath` in
`identityPath.ts`). De GlobalId is die van de STEP-uitkomst (R1), dus wat STEP bij heropenen teruggeeft.

- Een **compacte IFC-GlobalId** (22 tekens uit het IFC-alfabet, eerste teken `0`–`3`: precies 128 bits) krijgt als pad
  de UUID van die 128 bits, in kleine letters met streepjes.
- **Elke andere tekst** (een oude `ifcGuid`, een GlobalId van een ander programma) krijgt als pad `t-` gevolgd door
  vier kleine hexcijfers per UTF-16-teken: `oud-1` wordt `t-006f00750064002d0031`.
- Voor een eigen bestand zonder bronverwijzing kent de lezer alleen deze twee vormen. Een `t-`-pad dat een compacte GlobalId uitspelt, is geen pad: die GlobalId
  heeft haar UUID als enige pad. Een UUID met hoofdletters is ook geen pad.
- In een eigen planningsbestand met bronverwijzing houden overgenomen objecten hun exacte IFCX-pad, ook
  `/planning/work-0`. Onderlinge verwijzingen gebruiken hetzelfde pad. De app bewaart afwijkende paden bij
  de GlobalIds in `ifcxReferences.sourcePaths`. Zo blijft een pad bruikbaar als STEP tijdens het schrijven
  een intern id afleidt. De lezer staat afgeweken paden alleen toe vanaf profiel `1.2.0` met een
  `openaec::ops::modelSource` in het bestand (`sourcePathsAllowed` in `ifcxReader.ts`); de schrijver neemt ze
  over uit `ifcxReferences.sourcePaths` (`pathsOf` in `projection.ts`, bewaard per GlobalId in `fileFrom` in
  `ifcxWriter.ts`) en de lezer leest ze terug als `sourcePaths` (`availablePathGlobalId` in `ifcxReader.ts`). De
  strikte toets op de eigen schrijfvorm geldt ook voor dit bestand.

**Waarom dat één-op-één is.** Binnen de eerste vorm is de afbeelding een omzetting van dezelfde 128 bits, heen en
terug. Binnen de tweede vorm geeft elk teken vier vaste cijfers, dus verschillende teksten geven verschillende paden en
het pad geeft de tekst terug. Tussen de twee vormen botst niets: een pad begint met `t-` of heeft de vorm van een UUID,
nooit allebei. En elke GlobalId heeft precies één vorm, omdat de tweede vorm geen compacte GlobalId aanneemt. De
oude afbeelding (een UUID v5 van de tekst) gaf een tekst en de compacte GlobalId van diezelfde UUID hetzelfde pad; een
andere namespace verschuift die botsing alleen. Een proef toetst de afbeelding zelf op ruim 7.500 GlobalIds, waaronder
ruim 1.500 paren die onder de oude afbeelding botsten.

- Het interne id van een object staat in het veld `id` van zijn `openaec::ops::`-attribuut als het afwijkt van het
  pad.
- Verwijzingen tussen objecten zijn paden: `parent` (van een taak en van een resource), `calendar` (van een taak, een
  resource en het werkplan), `literalCalendars`, `predecessor`, `successor`, `workplan`, `task` en `resource` (van een
  toewijzing), `task` in een baselinerij, `activeBaseline` en `comparedBaselines`. De gedeelde kant draagt dezelfde paden
  als projectie (`parent`, `calendar`, `relatingProcess`, `relatedProcess`, `relatedResource`, `schedule` van een taak
  zonder ouder en `workplan` van een baseline).

**R0, één regel voor alle soorten** (`IDENTITY_KINDS` en `identityProblems` in `identity.ts`): het interne id is uniek
binnen de soort, en binnen de kalenderbibliotheek; de GlobalId is uniek over alle objecten samen, project, werkplan en werkschema inbegrepen; een relatie
heeft een voorganger en een opvolger die bestaan, en een toewijzing een taak en een resource die bestaan; en een taak
staat in de kinderlijst van hoogstens één ouder. De soorten zijn project, werkplan, werkschema, kalender, taak, relatie,
resource, toewijzing en baseline. De writer weigert een botsing met `inconsistent`, met het veld (`<soort>.id`,
`<soort>.globalId`, `sequence.predecessorId`, `sequence.successorId`, `assignment.taskId`, `assignment.resourceId` of
`task.childIds`) en een melding met de namen: het dubbele id, de GlobalId met beide eigenaren, de relatie of toewijzing
met het ontbrekende doel, of het kind met beide ouders. STEP laat zo'n toewijzing stil vallen; IFCX mag haar weigeren
(de uitzondering op de maat). Hij rekent nooit een vervangende
GlobalId uit. De lezer toetst hetzelfde op het model dat hij las en weigert met `invalid` als een conflict overblijft.

Bij het openen kunnen twee volledige taakrecords hetzelfde pad hebben en elk een ander intern taak-id dragen.
De eerste taak in bestandsvolgorde houdt het pad en de bijbehorende GlobalId. De volgende taak krijgt een vaste
GlobalId en gebruikt bij opslag het pad van die vervanging. Verwijzingen naar het gedeelde pad blijven bij de
eerste taak. Verschillende bestaande bronpaden blijven eigen paden. De lezer van eigen IFCX geeft bij twee geldige
ouderpaden voorrang aan `openaec::ops::task`. De lezer van vreemde IFCX geeft voorrang aan
`openaec::planning::activity`. De lezer kiest een andere ouder als die een taakboom zonder cyclus oplevert en
weigert het bestand als geen keuze een acyclische taakboom oplevert. De lezer meldt deze reparaties aan de laadroute.
De schrijver weigert uitvoer die bij zijn eigen herleestoets nog herstel nodig heeft.

Het herstel geldt alleen voor de planning die de app toont (besluit 4 van de eigenaar, 2026-12-05, keuze A). De lezer
verandert het bronbestand niet. Een IFC-bestand met een gebouwmodel of gegevens van een ander programma blijft bij
opslaan de vergelijkingsbasis: ongewijzigd opslaan geeft de bronbytes terug en de merge keurt een wijziging alleen goed
als haar doel en effect uit het origineel volgen, zonder uitzondering voor herstel. Lukt dat niet, dan biedt de app
*Planning apart opslaan*: de bevestigde export zonder gebouwmodel van de volledige herstelde planning. Een IFCX-bestand
heeft geen gebouwmodel; opslaan bewaart daar het herstel. De STEP-lezer kiest bij twee ouders bij voorkeur een nest met
naam of beschrijving, of een nest waarnaar een ander record verwijst, op elke leesroute met dezelfde keuze.

De boom zelf (een kind dat niet bestaat, een ouder die het kind niet in zijn lijst heeft) valt niet onder R0: de
schrijver maakt de boom uit de kinderlijsten (*Wat de schrijver gelijkzet*).

## Attributen

De subparagrafen hieronder beschrijven de attributen van de `1.x`-indeling; profiel `2.0.0` staat in *Profiel 2.0.0*.
Elk veld heeft in de veldtabel (`fieldTable.ts` en `fields/`) een volledig waardedomein, en lezer en writer toetsen
elke waarde met dezelfde functie (`checkValue`). Een tekst- of datumveld zonder vorm is een compileerfout. De vormen:

| Vorm | Domein | Velden |
|---|---|---|
| *tekst* | elke tekst | namen, omschrijvingen, `author`, `company`, `region` |
| *niet-lege tekst* | tekst van minstens één teken | `id`, `projectId`, `ruleSetId` |
| *datum* | een bestaande dag `YYYY-MM-DD` | `start`, `finish`, `endExclusive`, vrije en werkdagen van een kalender |
| *moment* | een bestaand moment in lokale tijd zonder zone, `YYYY-MM-DD[THH:MM[:SS[.sss]]]`, uren 00–23, minuten en seconden 00–59, of leeg | de momenten in `openaec::ops::task.time` |
| *projectmoment* | een bestaande dag of een bestaand moment in ISO 8601, met of zonder zone, tot 9 decimalen, of leeg | `startDate`, `endDate`, `createdAt`, `modifiedAt`, `statusDate` |
| *ISO-moment* | als *projectmoment*, niet leeg | `timestamp` in de kop |
| *versie* | `MAJOR.MINOR.PATCH` | `formatVersion`, `dataVersion` |
| *ISO-duur* | `P<dagen>D` of `PT<minuten>M`, met een minteken voor een negatieve duur; alleen dagen of alleen minuten waar het veld dat zegt | `timeLag`, en in `2.0.0` `duration`, `remainingDuration`, de spelingen, `levelingDelay`, `splits`, het werk van een toewijzing |
| *lokaal moment* | als *moment*, niet leeg | in `2.0.0` de momenten van een taak, `constraint.date`, `availability.from`, `projectFinish` en de rijen van een baseline |
| *moment op de minuut* | `YYYY-MM-DDTHH:MM` | in `2.0.0` `workStart` en `workFinish` |
| *data-URL* | `data:image/png;base64,…` of `data:image/jpeg;base64,…` | in `2.0.0` `logo` |
| *GlobalId-pad* | tekst met een pad in een van de twee vormen van *Paden en identiteit*, zonder dat er een object met dat pad in het bestand hoeft te staan | in `2.0.0` `project` in `openaec::ops::v2::document` |
| *getal* | een eindig getal; `completion` alleen 0–1 | |
| *geheel getal* | een veilig geheel getal; `place` vanaf 0, `workDays` 1–7 | |
| *ja/nee*, *keuze*, *pad* | `true`/`false`; een van de genoemde waarden; een pad in een van de twee vormen van *Paden en identiteit* | |

Een veld zonder "verplicht" mag ontbreken; `null` is nooit een geldige waarde.

### Werkplan

`openaec::ops::document`: `formatVersion` (verplicht, `1.0.0`, `1.1.0`, `1.2.0`, `1.3.0`, `1.4.0`, `1.5.0`, `1.6.0`, `1.7.0`, `1.8.0`, `1.9.0`, `1.10.0` of `1.11.0`),
`name` (verplicht), `description`, `calendar` (pad,
verplicht: de projectkalender), `projectId`, `startDate` en `endDate` (de projectdatums zoals ingevoerd), `createdAt`,
`modifiedAt`, `author`, `company`, `ifcSchema` (keuze `IFC4X3_ADD2`, `IFC4X3`, `IFC4`: het schema voor een opslag als
STEP), `wbsAutoNumber` (ja/nee), `defaultTaskDurationUnit` (keuze `days`, `hours`),
`statusDate`, de baselines van het document (`activeBaseline`: pad van de actieve baseline; `comparedBaselines`:
`{ "1": pad, "2": pad }`, de twee vergelijkingsplaatsen, elke plaats alleen als ze bezet is; `removedTasks`: lijst van
`{ id, globalId }`, de GlobalId die STEP teruggeeft voor een taak die niet meer bestaat en waar een baselinerij naar
wijst, `baselineOrphanGuids` in het model), en de laadgegevens van R1 volledig: `timeModel` (het tijdmodel dat STEP teruggeeft, nu `MINUTES-1`; het
ontbreekt bij een oude planning met een openstaande omzetting naar het minutenmodel, zoals STEP het dan ook weglaat),
`minuteModelPending` (ja, als de laadgrens de omzetting naar het minutenmodel openzet: bij een oude planning zonder
`MINUTES-1`, of als ze een taak onder vast werk naar de urenmaat zet; sinds fixronde 8, want de lezer haalt de vlag
niet meer uit de laadgrens), `importPristine` (ja, als STEP de planning als ongewijzigd sinds een import teruggeeft) en `literalCalendars` (lijst
van paden: de kalenders waarvan STEP de tijden letterlijk schreef, in de volgorde van STEP). Er is één verwijzing naar
de projectkalender; `project.calendarId` is het id van die kalender.

De open schemavraag hoort bij een STEP-bestand. Oudere IFCX-bestanden kunnen in het documentschema de optionele
tekstsleutel `ifcSchemaUnconfirmed` hebben, ook als het werkplan geen waarde voor die sleutel bevat. De lezer toetst
zo'n bestand aan de oude definitie en schrijfwijze, inclusief de positie en waarde van een aanwezige markering.
In de geopende planning vervalt de vraag. Bij de volgende opslag gebruikt de schrijver het huidige documentschema.

`openaec::planning::workplan` (projectie): `name`, `description`, `start` en `finish` (de datum van de projectdatums),
`calendar` (pad).

### Bronverwijzing en koppelingen naar bouwdelen

Op het pad van het werkplan kan naast `openaec::planning::workplan` en `openaec::ops::document` het attribuut
`openaec::ops::modelSource` staan. Dit gesloten object heeft twee verplichte tekstvelden, in schrijfvolgorde:

1. `fileName` is één lokale bestandsnaam met de extensie `.ifcx`. Hoofdletters in de extensie zijn toegestaan.
   De lezer en schrijver weigeren een lege naam, pad- en stationscheiding, URL's en besturingstekens.
2. `sha256` bevat 64 kleine hextekens. Het is de SHA-256 over de oorspronkelijke modelbytes, vóór het decoderen
   als UTF-8 of JSON. De schrijver krijgt deze hash van de aanroeper.

**Gedeeld werk.** De bouwdelen van een taak staan sinds profiel `1.11.0` in een werknode, en de taak verwijst ernaar:

```json
{ "path": "<werk>", "attributes": { "openaec::work": { "name": "Metselen", "elements": ["<bouwdeel>"] } } }
{ "path": "<taak>", "attributes": { "openaec::work::reference": [{ "work": "<werk>" }], … } }
```

`openaec::work` heeft `name`, `elements` en eventueel `description`. Een verwijzing heeft `work` en eventueel eigen
`elements`, als de taak maar een deel van het werk uitvoert. Meerdere taken kunnen naar hetzelfde werk verwijzen, en het
werk kan in een ander bestand staan. Elke werknode en verwijzing uit een gelezen bestand blijft bij opslaan staan, ook
als geen taak meer naar het werk verwijst. De verwijzing volgt de taak bij bewerken, kopiëren en ongedaan maken.
De app maakt alleen een werknode voor een taak met bouwdelen die nog niet via gedeeld werk zijn vastgelegd
(`linksAsWork.ts`). De naam is die van de taak en het pad volgt uit haar GlobalId. Een taak zonder bouwdelen krijgt geen
werknode. Bij een planning uit een IFC-model is het pad van een bouwdeel de UUID van zijn GlobalId (`pathOfGlobalId`,
`ifcxReferencesOf.ts`); bij een IFCX-model blijft het exacte nodepad staan.

**Koppelingen tot en met `1.10.0`.** In oudere bestanden, en in bestanden van andere programma's, kan op het taakpad
`openaec::links` staan. De app leest die en schrijft de bouwdelen bij de volgende opslag als gedeeld werk. Elke
koppeling in deze lijst heeft de volgende vorm:

```json
[{ "relation": "schedules", "target": "/gevel/Raam-02" }]
```

Het gedeelde schema beschrijft `relation` als `String` en `target` als `Reference`. Het eigen profiel kent
alleen `schedules`. Het doel van een koppeling of van `elements` is een exact nodepad binnen het losse model, bijvoorbeeld een kale UUID of een pad
met segmenten en een optionele beginslash. Een leeg segment, `.`, `..`, een backslash, een URL of een besturingsteken
is ongeldig. De koppeling blijft bewaard als het model of het doel ontbreekt. Bij teruglezen is het een uitvoerkoppeling
met `found: false` totdat de aanroeper het doel in het model bevestigt. Verwijderde taken leveren geen koppelingen
op. Interne verwijzingen, bijvoorbeeld naar een oudertaak of kalender, vereisen nog steeds een bestaand doel van
de juiste soort in de planning.

Bij een planning met `modelSource` blijft het exacte bronpad van ieder planningsobject behouden. Normaal volgt de
GlobalId uit het pad en de al toegekende GlobalIds in bestandsvolgorde. Soms zou die afleiding een andere GlobalId
geven. Zo kunnen twee taakpaden met en zonder beginslash naar dezelfde UUID leiden. Na het verwijderen van de eerste
taak moet de tweede haar eigen GlobalId houden. Ook een extern pad zoals `t-0061` kan op een gecodeerde tekst lijken.

Alleen in die gevallen schrijft de app op het betrokken pad het extra attribuut `openaec::ops::sourceIdentity`
met het verplichte veld `globalId` (niet-lege tekst). Een bronpad kan bij meerdere objecten horen, bijvoorbeeld
een kalender en een taak. De eigen planning gebruikt voor elk object een apart pad. Waar dat afwijkt van het
bronpad, bewaart `sourceIdentity` ook `sourcePath` (niet-lege tekst). Verwijzingen binnen de planning gebruiken
de aparte paden. De importeur van bestanden van andere programma’s reserveert de opgegeven GlobalIds voordat
hij de overige afleidt. De gewone regels voor unieke GlobalIds en de controle op de eigen schrijfvorm blijven gelden.

De schrijver kiest sinds de verwijzing naar het gedeelde schema altijd `1.11.0`, sinds *Profiel 2.0.0* `2.0.0` en sinds
*Profiel 2.1.0* `2.1.0`; oudere lezers melden `newer-profile`.
De regels hieronder gelden voor de oudere vorm, die de lezer nog narekent (`IfcxFileForm.beforeSchemaImport`):
`1.10.0` als het bestand een `sourceIdentity` draagt, en anders kiest de schrijver `1.9.0` als een uurtaak een `scheduleDuration` of `remainingTime` draagt die afwijkt van wat de
lezer uit de minuten afleidt (zie `time` bij *Taak*). Zo'n bestand weigert een oudere lezer als nieuwer profiel
(`newer-profile`), in plaats van het als ongeldig af te wijzen; de lezers tot en met `1.8.0` leidden die waarden altijd
af. Een uurtaak waarvan de waarden gelijk zijn aan de afleiding, houdt de eerdere versie en dezelfde bytes.
Anders kiest hij `1.8.0` als een project- of resourcekalender `ifcTimePeriods` draagt (de letterlijke tijden van een
IFC-kalender, zie *Kalender*). Een lege lijst schrijft hij niet; elke andere waarde toetst hij en weigert hij met
`invalid` als het geen lijst van perioden is.
Anders kiest hij `1.7.0` als de projectoptie `schedulingOptions.keepPlannedStartForAsap` aanwezig is (#1674). Ook een expliciet bewaarde waarde `false` blijft zo behouden. Zonder deze optie blijft het eerdere schema voor de rekenopties gelden.
Anders kiest hij `1.6.0` als een project- of resourcekalender `MX` als generatieherkomst draagt (#1710).
Anders kiest hij `1.5.0` als het project een instelling voor contractweken of een eigen contractstartdatum bevat (#1646).
Alleen met zo'n instelling bevat het documentschema de twee velden voor contractweken.
Anders kiest hij `1.4.0` als het project contactgegevens of een logo heeft (`contact`, `logo`, #1604).
Anders kiest de schrijver `1.3.0` als minstens één baselinerij een bewaarde kostenverdeling (`costCurve`) heeft (#1295).
Anders kiest hij `1.2.0` als er een bronverwijzing of minstens één koppeling op een aanwezige taak is. Zonder beide
geldt `1.1.0` bij Canadese kalenderherkomst en anders `1.0.0`. Bronverwijzing en koppelingen mogen vanaf `1.2.0`, dus
ook in `1.3.0`, `1.4.0`, `1.5.0`, `1.6.0`, `1.7.0`, `1.8.0`, `1.9.0` en `1.10.0`. Voor `1.0.0` en `1.1.0` blijven de bestaande
schrijfwijze en bytevergelijking gelden. De lezer weigert zowel een nieuw attribuut of veld in een oudere versie als een
lege verhoging naar `1.2.0`, `1.3.0`, `1.4.0`, `1.5.0`, `1.6.0`, `1.7.0`, `1.8.0`, `1.9.0` of `1.10.0`. Alleen gebruikte attributen krijgen hun schema. De kop houdt `ifcx_alpha` en
`dataVersion: "1.0.0"`. De proef heen en terug vergelijkt de bronverwijzing en de koppelingen
afzonderlijk met de teruggelezen waarden.

Bij het lezen van een bouwmodel bekijkt de app de klasse en de naam op de opgegeven paden en op de
doelpaden van de bouwdeelkoppelingen. Hiervoor combineert ze bijdragen binnen hetzelfde bestand, inclusief
lokale verwijzingen via `inherits` en `children`. Een latere lokale waarde gaat voor. Een kind met als waarde
`null` vervalt. Een kring van lokale verwijzingen geeft een leesfout. De app haalt geen `imports` op.

De app opent een lokaal bouwmodel zonder planning als leesbron en schrijft de planning in een eigen IFCX-bestand
(`openIfcx` in `src/services/ifc/ifcxOpen.ts`). Bij heropenen zijn bronidentiteit en hashcontrole twee aparte
stappen (`findIfcxModel` in `src/services/ifc/ifcxModelSession.ts`): het buurpad naast het planningsbestand of een
bekende handle op naam wordt als sessiereferentie bewaard, ook zonder treffer; pas als de SHA-256 van de
modelbytes gelijk is aan `modelSource.sha256` bindt de app het model met zijn elementen en zijn de
bouwdeelpaden gecontroleerd. Kiest de gebruiker dezelfde versie van een al geopende planning opnieuw, dan
werkt de app deze controle bij zonder de bewerkingen in het tabblad te vervangen. Bij een ontbrekend of gewijzigd model blijven de oorspronkelijke bronverwijzing en
doelpaden bewaard en zijn de koppelingen ongecontroleerd (`bindIfcxModel` zonder elementen). De schrijfdoelcontrole
van de app (`refusedWriteTarget` in `src/state/ifcForeignGuard.ts`) werkt los van de hash. De identiteitscontrole
weigert altijd een doel dat het gebonden IFCX-model van een open document is (`'open-source'` in
`refusedTargetIdentity`, op pad, handle, site-id of bestandsidentiteit). Kan de desktop-app de map van het
model later niet meer lezen, dan gebruikt ze de bestandsidentiteit van bij het openen. Zonder betrouwbare
bestandsidentiteit weigert de desktop-app ook een mogelijke alias als bestandsgrootte en wijzigingstijd geen
uitsluitsel geven. Bij schrijven via een link controleert ze het geopende bestand vóór het inkorten. De STEP-bron van een open document met een
vreemd deel (`foreignSourceMark`) weigert ze ook, behalve het eigen bestand of de eigen siteversie van dat document
(`ownVersion`); een gewoon STEP-planningsbestand valt daar niet onder. Het bestand van een ander open
tabblad weigert ze apart als `'open-document'`. De inhoudscontrole van een ander bestaand doel loopt niet altijd: bij
IFCX-schrijven classificeert `ifcxTargetRefusal` een doel op pad of handle (`'foreign-content'`), niet een sitedoel
en niet een eigen lokaal doel met een bekende versie (`knownVersion`, bij Ctrl+S en AutoSave; daar toetst de
schrijfroute het doel tegen dat kenmerk); bij STEP-schrijven scant de app het doel altijd. Na die scan kan een gezien doel (pad en bytes uit de kiezer of de
MCP-bestandslaag) met toegestane modelvervanging toch vervangen worden: *Opslaan als* op de desktop, en de IFC-export
op de desktop en `file.export` met `overwrite` van een bron met gebouwmodel. Automatisch opslaan schrijft een planning met bronverwijzing
alleen naar bestand als die een eigen schrijfbaar IFCX-doel heeft (`src/services/actualAutosave/fileAutoSave.ts`).
Crashherstel heeft een eigen lees- en schrijfroute: het manifest bewaart `ifcx.references` als JSON met een
omzetting voor `Map` (`storeIfcxReferences` in `src/services/recovery/recoveryIfcx.ts`) in een herstelset met
manifestversie 6, de planningssnapshot in die set blijft STEP (`writeRecoverySnapshotParts` in
`src/services/recovery/recoverySnapshotInput.ts`), en bij herstel leest de app de referenties uit het manifest,
zoekt ze het model opnieuw (`findIfcxModel`) en voegt ze ze weer aan de snapshot toe
(`src/state/readRecoveryDocument.ts`) — een oudere app weigert die set en laat hem staan
(`src/services/recovery/recoveryManifest.ts`, `src/state/recoverySourceDocument.ts`).

### Werkschema

`openaec::planning::schedule`: `workplan` (pad, verplicht): het werkplan waar het schema bij hoort. Er is precies één.

### Kalender

`openaec::ops::calendar`: `id`, `name` (verplicht), `description`, `shift` (keuze `FIRST`, `SECOND`,
`THIRD`, `USERDEFINED`), `holidays` (lijst van `{ name, start, end }`; `end` ontbreekt bij een vrije periode zonder
einddatum), `workDays` (lijst van gehele getallen 1–7, maandag is 1, verplicht), `workStartHour`, `workEndHour`,
`hoursPerDay` (getallen, verplicht), `simpleBreakStartMinute`, `simpleBreakDurationMinutes`, `workTime`
(`{ byWeekday: { "1": [{ start, end }], …, "7": [ … ] } }`, minuten vanaf middernacht), `workingExceptions` (lijst
van `{ name, startDate, endDate, bands }`), `generation` (`{ ruleSetId, region, breakChoice, generatedFromYear,
generatedToYear }`, waarmee de feestdagen zijn gemaakt. De twee jaren liggen tussen 1000 en 9999).
Het oorspronkelijke kalenderschema legt de waarden voor `ruleSetId` vast. Zodra een project- of
resourcekalender `CA` als generatieherkomst draagt, krijgt het kalenderschema `CA` als extra waarde. Draagt er een
`MX`, dan krijgt het `CA` en `MX` als extra waarden, in profiel `1.6.0` of hoger. Alleen als een kalender
minstens één periode in `ifcTimePeriods` draagt, noemt het kalenderschema dat veld, in profiel `1.8.0`; een bestand zonder blijft byte voor byte
wat het was.
Ook in profiel `1.2.0` en hoger hangt die schemakeuze uitsluitend van de kalenderherkomst en `ifcTimePeriods` af. De lezer toetst
het schema aan de herkomst en vergelijkt de profielversie met de herberekende projectie.

`openaec::planning::calendar` (projectie): `name`, `description`, `predefinedType` (`FIRSTSHIFT`, `SECONDSHIFT`,
`THIRDSHIFT`, `USERDEFINED`, `IfcWorkCalendarTypeEnum`), `exceptionTimes` (de vrije dagen).

De app houdt de projectkalender twee keer bij: als `calendar` en als entry met hetzelfde id in de kalenderbibliotheek
(`syncProjectCalendar`). IFCX schrijft de bibliotheek zonder die entry, zoals STEP;
de app zet de entry bij openen terug (`promoteProjectCalendarToLibrary`). R0 toetst eerst de ids binnen de
bibliotheek (twee rijen met hetzelfde id weigert de writer met `inconsistent`, `calendar.id` en het id), en behandelt
daarna de cache en de ene bibliotheekrij met hetzelfde id als één kalender.

### Taak

`openaec::ops::task`: `id`, `name` (verplicht), `description`, `wbsCode`, `taskType` (keuze `IfcTaskTypeEnum` zonder
`NOTDEFINED`, verplicht), `isMilestone`, `priority`, `parent` (pad), `place` (geheel getal vanaf 0), `durationType`
(keuze `WORKTIME`, `ELAPSEDTIME`), `completion` (getal 0–1), `time` (verplicht, hieronder), `milestoneKind` (keuze
`START`, `FINISH`), `mandatory`, `isSummary`, `manuallyScheduled` (ja/nee), `calendar` (pad), en `unrecorded` (een lijst met keuzes uit de
negen tijdslots van `ALL_RECORDED_SLOT_KEYS`, in die volgorde, alleen als ze er zijn: de slots met een waarde die het
bestand niet als ingevuld noemt), en `timephasedContours` (lijst van `{ resourceUid, resourceId, periods }`;
`resourceUid` ontbreekt als het `null` is, `resourceId` is de tekst die STEP teruggeeft, `periods` is een lijst van
`{ afterMinutes, minutes, workMinutes, kind }` met `kind` `actual` of `remaining`). `resourceIds` staat er niet: de lezer
leidt het af uit de toewijzingen met dezelfde functie als de STEP-lezer (`reconstructResourceIds`). Welke tijdvelden ingevuld zijn (`recordedFields`), volgt uit de velden met een waarde,
min `unrecorded` (zie *Wat de STEP-lezer naast het model teruggeeft*).

`time` draagt de precieze tijden: `durationUnit` (keuze `days`, `hours`), `scheduleDuration` (werkdagen; bij een uurtaak
met minuten op een kalender met werktijd ontbreekt het als het gelijk is aan wat de lezer uit de minuten afleidt,
`hourTaskScheduleDuration`; wijkt het af, dan staat het er, leidt de lezer niets af en is het profiel minstens `1.9.0`;
`-0` telt als `0`, zoals JSON het schrijft), `durationMinutes`, de momenten `scheduleStart`, `scheduleFinish`, `resume`, `stop`, `earlyStart`, `earlyFinish`,
`lateStart`, `lateFinish`, `actualStart`, `actualFinish`, de spelingen `freeFloat` en `totalFloat` (werkdagen) met
`freeFloatMinutes` en `totalFloatMinutes`, `isCritical`, `actualDuration`, `remainingTime` (werkdagen; ontbreekt bij een uurtaak met
`remainingMinutes` als het gelijk is aan `hourRemainingDays`, op dezelfde manier en met dezelfde versieregel) en `remainingMinutes`. Verplicht zijn `durationUnit`, `scheduleStart`,
`scheduleFinish`, de vroege en late momenten, `freeFloat`, `totalFloat` en `isCritical`; `scheduleDuration` ook, behalve
bij de afgeleide uurtaak (R4 weigert het daar).

`openaec::planning::activity` (projectie): `name`, `description`, `identification` (WBS-code), `parent`,
`predefinedType`, `isMilestone`, `priority`, `calendar`, `durationType`, `completion`, `start` en `endExclusive` (zie
*Datums*).

### Relatie

`openaec::ops::sequence`: `id`, `predecessor` en `successor` (paden, verplicht), `type` (keuze `FINISH_START`,
`START_START`, `FINISH_FINISH`, `START_FINISH`, verplicht), `lagUnit` (keuze `WORKTIME`, `ELAPSEDTIME`), `lag`
(`{ amount, unit }`, `unit` is `DAYS`, `MINUTES` of `PERCENT`; ontbreekt bij een lag van 0 dagen).

`openaec::planning::sequence` (projectie): `relatingProcess`, `relatedProcess`, `sequenceType` (`IfcSequenceEnum`),
`timeLag` of `timeLagRatio` (zie *Lag*), `lagDurationType`.

### Resource

`openaec::ops::resource`: `id`, `name` (verplicht), `type` (keuze `LABOR`, `EQUIPMENT`, `MATERIAL`, `SUBCONTRACTOR`,
`CREW`, `COST`, verplicht), `description`, `maxUnits` (getal; ontbreekt bij 1), `costPerHour` (getal), `calendar` (pad),
`availabilitySteps` (lijst van `{ from, maxUnits }`, `from` tekst), `unitOfMeasure`, `parent` (pad: de ploeg), `color`
(tekst), `libraryOrigin` (`{ companyId, libraryItemId, poolVersion, syncedHash }`, `syncedHash` mag ontbreken). Elk getal
is een eindig getal zonder eigen grens: een negatief uurtarief, een capaciteit van 0,5 en een tarief van een kostenresource
staan er zoals het document ze heeft. Een kostenresource staat er ook zoals het document haar heeft, met tarief en
kalender als ze die heeft (de STEP-lezer maakt die leeg, `clearCostResourceFields`).

`openaec::planning::resource` (projectie): `name`, `description`, `resourceClass` (de IFC-klasse die STEP schrijft:
`IfcLaborResource`, `IfcConstructionEquipmentResource`, `IfcConstructionMaterialResource`, `IfcSubContractResource`,
`IfcCrewResource`; een kostenresource is zoals in STEP een `IfcConstructionMaterialResource`). Ploeg, capaciteit en
capaciteitsstappen staan alleen in het app-deel; of ze een gedeeld woord krijgen (een algemene `parent` voor de
resourcehiërarchie, de capaciteit die andere planners kunnen lezen), is een keuze voor het profiel vóór de flag eraf gaat
(VERVOLG van de review van #1189 ronde 1).

### Toewijzing

`openaec::ops::assignment`: `id`, `task` en `resource` (paden, verplicht), `unitsPerDay` (getal; ontbreekt bij 1),
`plannedUnitsPerDay`, `curve` (keuze uit de acht curves), `curveValues` (lijst van getallen), `workWindowStart` en
`workWindowFinish` (tekst), `plannedWorkMinutes`, `actualWorkMinutes`, `remainingWorkMinutes` en `costAmount` (getallen).
Elk veld staat er zoals het document het heeft: een negatieve inzet, een curve met een waarde boven 100 en een
`curveValues` die niet aan het contourcontract voldoet (`normalizeCurveValues`: 21 punten; die laat STEP vallen) ook.

`openaec::planning::assignment` (projectie): `relatingProcess` (pad van de taak), `relatedResource` (pad van de resource),
`scheduleUsage` (`unitsPerDay`), `scheduleContour` (`curve`).

**Het id van een toewijzing** (de aanvulling op R6). STEP bewaart geen id per toewijzing: het schrijft per taak één
`IfcRelAssignsToProcess` en herkent een toewijzing in de metadata van de taak aan `<GlobalId van de resource>#<plaats>`
(`assignmentKeyName` in `assignmentKeys.ts`; de plaats telt alle toewijzingen van de taak die STEP schrijft, in hun
volgorde). De STEP-lezer geeft haar een willekeurig nieuw id (`generateId('asgn')`); dat is de enige waarde die de lezing
niet uit het bestand haalt. IFCX geeft haar het id
`asgn-<id van de taak>/<GlobalId van de resource>#<plaats>`, met dezelfde naam en dezelfde telling als STEP
(`stepAssignmentIds` in `assignmentKeys.ts`, toegepast in `filePlanning.ts`), zodat twee opslagen van dezelfde planning
byte-gelijk zijn. Het pad volgt
uit dat id. Verandert de resource of de volgorde van de toewijzingen van een taak, dan verandert het id, zoals in STEP de
naam in de metadata. De proef heen en terug houdt dit id buiten de vergelijking met het document
(`documentDifferences` in `tests/planning/ifcxProof.ts`); de kernproef toetst het apart.

### Baseline

`openaec::ops::baseline`: `id`, `sourceProjectId`, `name`, `createdAt`, `tasks`, `projectEnd` (tekst), `projectDuration`
(getal), alle verplicht behalve `id` en `sourceProjectId`. `tasks` is een lijst van rijen `{ task | removedTask,
sourceTaskId, sourceTaskCode, start, finish, duration, isMilestone, milestoneKind, costCurve }`: `task` is het pad van een taak die
bestaat, `removedTask` het id van een taak die niet meer bestaat (de GlobalId daarvan staat in
`openaec::ops::document.removedTasks`); `isMilestone` ontbreekt bij onwaar. `costCurve` (optioneel) is de bewaarde
kostenverdeling van de taak: `{ from, points }`, met `from` een moment `YYYY-MM-DDTHH:mm` en `points` een platte
lijst `[minuten na from, opgetelde kosten, minuten, kosten, …]` (#1295). Het baselineschema kent `costCurve` alleen als minstens één rij er een
heeft, en dan is de profielversie minstens `1.3.0`; zonder verdeling blijft het schema van `1.0.0` en schrijft de writer
dezelfde bytes als vóór #1295. De lezer toetst het schema aan de inhoud en weigert een verdeling onder een oudere
versie, een `1.3.0` zonder verdeling en een verdeling die niet de vorm hierboven heeft (minuten oplopend, `from` een
geldig moment). De schrijver toetst een verdeling aan dezelfde regel (`isBaselineCostCurve`, in het waardeschema van
`costCurve`) en weigert er een die de lezer niet zou lezen met `invalid`. Datums en tekst staan er zoals STEP ze in `OPS_Baselines` bewaart.

`openaec::planning::baseline` (projectie): `name`, `start` (de datum van de vroegste start van de rijen) en `finish` (de
datum van `projectEnd`), zoals STEP het baselineschema schrijft. Staat in een bestand met bronverwijzing een
gedeelde `start` op een baseline waarvan de precieze kant geen start draagt, dan bewaart de lezer die als
`ifcxReferences.baselineStarts` (`ifcxReader.ts`) en schrijft de schrijver haar opnieuw (`fileFrom` in
`ifcxWriter.ts`).

## De overige velden (F3-3)

Deze velden staan alleen in de precieze kant (`openaec::ops::`). IFC 4.3 heeft er in de gedeelde attributen geen
woorden voor, dus er is geen projectie. Elk gebied heeft een eigen veldbestand in `src/services/ifc/ifcx/fields/`, dat
met één regel in de lijst van de kern staat. De writer schrijft een veld als de planning het heeft, ook een lege
tekst, `false` of een lege lijst, en laat het weg als het ontbreekt; zo komt het onderscheid tussen afwezig en leeg
terug zoals STEP het teruggeeft. In een object of een element van een lijst staan alleen de leden die het profiel
noemt, en alleen als ze er zijn. Een tekst heeft de vorm *tekst*, ook waar STEP een datum of id als tekst bewaart
(`IFCTEXT` of JSON in een pset); een datum die STEP als datum leest, heeft de vorm *moment*.

`openaec::ops::document`, de projectinstellingen en de herkomst (`projectSettingsFields.ts`): `progressMode` (keuze
`RETAINED_LOGIC`, `PROGRESS_OVERRIDE`), `defaultWorkRule` (keuze uit de vier werkregels), `companyId`, `companyName`,
`p6ProjectCode`, `dependentProjectsFolder` (tekst), `anchorsFromOpenDocuments` (ja/nee),
`showContractWeeks` (ja/nee), `contractStartDate` (datum, weggelaten wanneer de projectstart wordt gevolgd) en `recordedSourceFormat`
(keuze `xer`, `p6xml`, `mspdi`, `mpp`, `ifc`: het bronformaat van "datums zoals opgeslagen", dat STEP in
`OPS_ImportProvenance` bewaart).

`openaec::ops::document`, de huisstijl (`houseStyleFields.ts`, vanaf `1.4.0`): `contact`, een object met `addressLines`
(lijst van niet-lege teksten), `postalCode`, `town`, `country`, `phone`, `email` en `website` (niet-lege teksten, elk
alleen als het er is; de schrijver laat lege waarden weg zoals de laadgrens), en `logo`, een object met `mime` (keuze
`image/png`, `image/jpeg`) en `data` (de beeldbytes als base64). De lezer aanvaardt alleen een logo dat de app zelf
kan bewaren (geldige kop, hoogstens 1200 pixels per zijde en 196.608 bytes) en leest breedte en hoogte uit de bytes.
In een document zonder huisstijl blijft het documentschema dat van de eerdere versies, zodat die bytegelijk blijven;
de lezer weigert een `contact` of `logo` in een oudere versie. STEP bewaart het contact als `IfcPostalAddress` en
`IfcTelecomAddress` op de `IfcOrganization` van de eigenaar en het logo in `OPS_ProjectSettings` (`LogoFormat`,
`LogoData`).

`openaec::ops::document`, de rekenopties en het rekenprofiel (`schedulingFields.ts`): `schedulingOptions`, een object
met de projectopties (`lagCalendar`, `criticalDefinition` met `mode`, `threshold`, `thresholdHours`, `totalFloatMode`,
`makeOpenEndedCritical`, `useExpectedFinishDates`, `useProjectEndDateForFloat`, `nearCriticalThreshold`, `floatPaths`
met `enabled`, `method`, `maxPaths`, `p6CompletedLateFromRemainingWindow`, `startToStartLagFrom`, `leveling` met
`preserveScheduledDates`, `levelAllResources`, `priority` en `resources`), en `schedulingProfile` (`baseId` keuze `p6`,
`msproject`, `ops`, `id`, `name`, `overrides` met een ja/nee per conventie). Een nieuwe projectoptie of conventie in
`src/types/project.ts` zonder lid hier is een compileerfout.

`openaec::ops::document`, de structuur (`structureFields.ts`): `activityCodeTypes` (lijst van `{ id, name, values }`,
een waarde `{ id, code, description, color }`), `customFieldDefs` (lijst van `{ id, name, type }`, `type` keuze `text`,
`number`, `integer`, `cost`, `date`, `boolean`) en `customTaskTypes` (lijst van `{ id, name, color }`). Een lege lijst
schrijft de writer niet; de lezer geeft dan een lege lijst terug, zoals de laadgrens.

`openaec::ops::task`, de structuur per taak (`structureFields.ts`): `customTaskTypeId` (tekst), `activityCodes` (lijst
van `{ type, value }`: het id van de codesoort en van de waarde) en `customFields` (lijst van `{ field, text }`,
`{ field, number }` of `{ field, boolean }`, naar het soort van de waarde). Zij verwijzen met het interne id, zoals STEP
ze bewaart; codes, eigen velden en werksoorten zijn geen objecten met een pad. STEP schrijft voor codes en eigen velden ook
een `IfcSimplePropertyTemplate` met een GlobalId, maar bij herlezen komt die GlobalId niet als identiteit van de definitie
terug (niet in `ifcGlobalIds`): de lijsten komen uit het JSON-pset `OPS_StructureMeta`, de waarden per taak koppelt de
lezer via de definities aan de interne id's, en de gebruikte werksoorten komen uit `OPS_TaskTypes`. De templates leest
STEP alleen als terugval zonder dat pset, met nieuwe id's. Een identiteitspad (een soort in `IDENTITY_KINDS`) zou dus
identiteit toevoegen die de STEP-lezing niet heeft.

`openaec::ops::task`, rekenen (`taskScheduleFields.ts`): `constraint` (`{ type, date, hard }`, `type` keuze `ASAP`,
`ALAP`, `SNET`, `SNLT`, `FNET`, `FNLT`, `MSO`, `MFO`, `date` een moment), `constraint2` (`{ type, date }`: STEP bewaart
bij de tweede constraint geen harde vlag), `deadline` (moment), `isHammock`, `workRule` (keuze uit de vier
werkregels), `levelingDelay` en `levelingDelayMinutes` (gehele getallen), `levelingDelayElapsed`, `splitGaps` (lijst
van `{ afterMinutes, gapMinutes, source }`, `source` keuze `leveling`, `user`), `timephasedFinishFloor` en
`timephasedStartAnchor` (tekst), `timephasedDurationWalks` (lijst van `{ anchor, resourceCalendarId, workMinutes }`).

`openaec::ops::task`, weergave en koppelingen (`taskNoteFields.ts`): `notes` (lijst van `{ id, text, done }`), `color`
(tekst), `externalLinks` (lijst van `{ id, direction, relType, lagDays, lagMinutes, anchorDate, sourceRef,
sourceMissing, sourceVersion, anchorReadAt }`, met `sourceRef` als `{ projectId, projectName, taskId, taskName,
filePath, siteFileId }`).

`openaec::ops::task`, MS Project en P6 (`taskSourceFields.ts`): `mspTaskType` (keuze `FIXED_UNITS`, `FIXED_DURATION`,
`FIXED_WORK`), `effortDriven`, `p6DurationType`, `p6ActivityType`, `p6CompletePctType` (keuzes uit de P6-waarden),
`p6ProjectId`, `p6TaskId`, `p6ExpectedFinish` (tekst), `p6ExplicitTargetWindow` en `p6SuspendResume` (ja/nee).

`openaec::ops::calendar` (`calendarSourceFields.ts`): `p6Source` (keuze `XER`), `p6NonWorkPenaltyDates` (lijst van
dagen), `p6NonWorkPenaltyDatesState` (keuze `ABSENT`, `VALID_EMPTY`, `VALID_VALUES`, `REJECTED`), `libraryOrigin`
(`{ companyId, libraryItemId, poolVersion, syncedHash }`) en `ifcTimePeriods` (lijst van `{ start, end, startText,
endText, binding, layout, scalarStart, scalarEnd }`, de laatste drie mogen ontbreken). `ifcTimePeriods` is de letterlijke
tekst van een `IfcTimePeriod` die de IFC-lezer niet als gewone klok leest: seconden, een fractie, een tijdzone of de
decimale uren en minuten die OPS tot en met v2026.8 schreef (`'9.123456:00:00'`, `'07:30.5:00'`). De planning staat in
de werktijd; dit veld laat een latere IFC-opslag de tijd van de bron houden zoals hij er stond.

`openaec::ops::sequence` (`sequenceSourceFields.ts`): `p6StartAtPredecessorFinishBoundary` (ja/nee).

Wat STEP laat vallen, houdt IFCX sinds *Eén route*: een werksoort die geen taak gebruikt en een code of eigen veld
zonder definitie staan er zoals het document ze heeft. `time.progressBeforeRecalculation` schrijft de schrijver niet
(*Wat de schrijver gelijkzet*). Een lid dat het profiel niet noemt (een notitie of koppeling met een extra lid), draagt
IFCX niet; de writer weigert dan met `unsupported` en het veld.

**De typepoort.** `IFCX_PLACE_OF_SAVE_KEY` in `saveKeyPlaces.ts` geeft elk veld van `IFC_SAVE_KEYS` een plek: de
sleutels van de schrijverinvoer die het in IFCX draagt (`calendars` als `resourceCalendars`, `recordedDates` en
`datesAsRecorded` als de ingevulde tijdvelden en `recordedSourceFormat`, het P6-bronarchief als het ingesloten
bronbestand en `openaec::ops::v2::p6Source`; `xerImportMetadata` leidt de lezer daar weer uit af, net als bij STEP), of een benoemde
uitzondering: wat de STEP-schrijver niet krijgt (`foreignSourceMark`, `ifcSource`). Binnen `project` is `ifcSchemaUnconfirmed` de benoemde STEP-uitzondering.
De ingestelde waarde `project.ifcSchema` gaat wel mee. Een nieuw veld in `IFC_SAVE_KEYS` zonder plek is een compileerfout;
`check-ifcx-velden.ts` toetst dat elke plek gedragen wordt.

**De volledigheidspoort.** `tests/planning/check-ifcx-velden.ts` toetst elk voorbeeld in `public/examples`, de elf eigen
bestanden van oudere releases in `tests/planning/fixtures/oude-tags/` en de maximaal gevulde fixture van
`check-ifc-roundtrip.ts` (`tests/planning/ifcRoundtripFixture.ts`), op twee routes: rechtstreeks met de lezing van STEP,
en geopend in de app (`openOpenedFile`, dus met de laadgrens, de minutenomzetting en de activering) met
de opslaginvoer van Ctrl+S (`buildWriteIFCInput`). Elk bestand slaat volledig op als IFCX, met resources, toewijzingen
en baselines (sinds F3-2), zonder dat de proef iets weghaalt; het opent als de eerste STEP-lezing na de laadgrens, het
bestand is de projectie van wat de lezer teruggeeft, en een tweede opslag doet wat STEP doet. Een weigering is een fout. De vergelijking is die van de kernproef (`tests/planning/ifcxProof.ts`).
Daarnaast een gewone bewerking in de app, op `v2026.9.0-urentaak-10-villa-wassenaar.ifc` en
`showcase-rijwoningen-de-akkers.ifc`: een code en een eigen veld toevoegen en op een taak invullen, en vast werk als
werkregel kiezen. Uit dezelfde opslaginvoer schrijft de proef STEP en IFCX, opent beide in de app, slaat elk opnieuw op
vanuit de geopende toestand en opent weer; beide keren geven de twee bestanden in de app dezelfde opslaginvoer, met de
bewerking erin. Daar staat de GlobalId die de IFCX-schrijver aanvult (*De route*, stap 3; bij een baseline) aan
de kant van STEP er ook in (`withFilledGlobalIds` in `ifcxProof.ts`), en het toewijzings-id buiten de vergelijking.
`stepToIfcxDifferences` haalt alleen de open schemavraag uit de verwachte STEP-planning. Een vraag in de gelezen
IFCX-planning, verlies van het gekozen schema en elk ander veldverschil laten de proef falen.

## Lag

Een lag schuift de opvolger op ten opzichte van de voorganger; negatief is een lead. STEP heeft er één slot voor en
kiest: een percentage gaat voor, anders minuten, anders dagen. De precieze kant draagt die ene waarde met haar eenheid
(`lag`), en de lezer zet haar terug zoals de STEP-lezer: bij `PERCENT` en `MINUTES` is `lagDays` 0. Een tweede lagveld
naast `lag` bestaat niet; zo'n veld weigert de lezer als onbekend (`newer-profile`, met veld en object). De projectie:

- **Procent** (`timeLagRatio` = `lagPercent` / 100): een deel van de duur van de voorganger, bij elke berekening
  opnieuw uit de actuele duur bepaald en afgerond op hele dagen (dagtaken) of hele minuten (uurtaken), zoals MS Project.
- **Minuten** (`timeLag` = `PT<n>M`): een vaste lag in minuten. Bij `WORKTIME` zijn het werkminuten in de lagkalender
  van het project (projectoptie `lagCalendar`), bij `ELAPSEDTIME` gewone minuten.
- **Dagen** (`timeLag` = `P<n>D`): een vaste lag in werkdagen van de lagkalender, met een breuk als dat zo is
  ingevoerd. Bij `ELAPSEDTIME` zijn het kalenderdagen van 24 uur.

Is het getal niet als ISO-duur te schrijven (een getal in e-notatie), dan ontbreekt `timeLag`.

In profiel `2.0.0` draagt het gedeelde deel de lag zelf: `timeLag` voor dagen en minuten, `timeLagRatio` voor een
percentage, het percentage met de komma twee plaatsen verschoven (als tekst, zonder rekenfout). Geen lag schrijft niets
(in `1.x` `P0D`). Een getal in e-notatie schrijft de schrijver uit. Alleen een percentage waarvan de verhouding niet
precies terugkomt, staat in `openaec::ops::v2::sequence.lag`, en dan ontbreekt `timeLagRatio`.

Bij import uit een ander programma geldt een verwijderde gedeelde vertraging als nul, ook als het OPS-veld
nog een oude waarde bevat. Kan de schrijver de precieze waarde niet in `timeLag` of `timeLagRatio` weergeven,
dan ontbreekt de gedeelde waarde ook in de oorspronkelijke projectie en blijft de precieze waarde behouden.

## Datums

De gedeelde datums zijn een projectie van de precieze tijden (ontwerp §5.3), met de getoonde start en het getoonde
einde van de taak (`shownStart` en `shownFinish` in `src/utils/taskDates.ts`):

- `start` is de datum van het startmoment;
- `endExclusive` is de datum van het eindmoment als dat precies 00:00 is, anders die datum plus één dag
  (1 juni 07:00–16:00 geeft 1 juni tot 2 juni; een einde op 3 juni 00:00 geeft 3 juni). Een einde zonder tijd, alleen
  een datum, telt tot het eind van die dag, zoals `finishInstant`: een einde op 2 juni geeft `endExclusive` 3 juni;
- een mijlpaal, of een taak waarvan het einde niet na de start ligt, krijgt `endExclusive` = startdatum plus één dag.

Een gedeelde datum die niet de projectie van de precieze tijden is, opent niet (R2).

## Volgorde onder een ouder

De taken staan in de volgorde van de takenlijst. De kinderen van een ouder komen in de lezer in de volgorde van hun
entries, behalve kinderen met een `place`: die komen op die plaats, en de andere vullen de open plaatsen in de volgorde
van hun entries. De writer geeft alleen een `place` aan de kinderen buiten een langste reeks die in de takenlijst en
onder de ouder in dezelfde volgorde staat (`childOrder.ts`). Een `place` die de writer zo niet zou schrijven (twee
kinderen op dezelfde plaats, een plaats buiten de lijst, een plaats op een taak zonder ouder) opent niet (R2).

## De route

Er is één route, en die gaat niet door STEP. Een proef eist dat (`R6: geen IFCX-module …` in `check-ifcx-kern.ts`):
`writeIFC`, `readIFC`, `payloadFromImport`, `documentDataFromImport` en `buildWriteIFCInput` komen in
`src/services/ifc/ifcx/` niet voor, en de lezer bereikt de schrijver (`ifcxWriter.ts`, `filePlanning.ts`) niet.

**Schrijven** (`writeIfcx` in `ifcxWriter.ts`):

1. R0 op de invoer van de aanroeper (`assertIdentity`: `inconsistent`, met de namen), en een taakboom zonder kring.
2. De letterlijke kalenders (`plainWriteLiteralCalendarIds`, dezelfde regel als de IFC-writer); breekt die af, dan
   weigert de writer met `invalid` en `planning`.
3. De planning van het bestand (`filePlanning.ts`), rechtstreeks uit de invoer: de nieuwe id's van relaties,
   bibliotheekkalenders en resources (`seq-ifc-<GlobalId>`, `rescal-ifc-<GlobalId>`, `res-ifc-<GlobalId>`, ook in de
   verwijzingen van taken, resources, contouren, duurwandelingen en het nivelleren), de bibliotheekkalenders met de
   gebruikte voorop, de toewijzingen per taak met hun afgeleide id (*Toewijzing*), de ingevulde tijdvelden
   (`recordedFieldsOf`, met de achtergehouden velden van *datums zoals opgeslagen* als afwezig), de wezen van een
   baseline en de GlobalIds. Wat de schrijver daarbij gelijkzet, staat in *Wat de schrijver gelijkzet*. Dit is de
   canonieke planning van R5.
4. `unsupportedContent` op die planning en op de sleutels van de invoer die geen node draagt: wat IFCX nog niet draagt,
   weigert de writer met `unsupported` en de veldnamen. Alleen `withheldTaskTimeFields` gaat op in de ingevulde velden.
5. De projectie: `ownFileFor` in `ownFile.ts` (`composeIfcxDocument` en de waardetoets met dezelfde functie als de
   lezer), dan `serializeIfcx`. `ownFileFor` slaat R0 over (`identity: 'proven'`): stap 1 toetste R0 al, de planning
   hernoemt id's alleen volgens de GlobalIds van de invoer, en `filePlanning` eist zelf dat elke GlobalId van de
   canonieke planning, ook die van de afgeleide toewijzingen en baselines, maar één keer voorkomt.

**Lezen** (`readIfcx` in `ifcxReader.ts`): de vormtoets, de omgekeerde projectie en R4 (zie *R4*). De lezer geeft de
planning terug zoals ze in het bestand staat.

**De eigenschap**, voor elke planning x in de proeven:

1. `readIfcx(writeIfcx(x))` is de planning van x (*De proef heen en terug* zegt wat gelijk betekent).
2. Het bestand is byte voor byte de projectie van wat de lezer teruggeeft, met `header.timestamp` uit het bestand.
3. `writeIfcx(readIfcx(writeIfcx(x)))` geeft dezelfde bytes.

## Wat de schrijver gelijkzet

Waar het document een vorm heeft die voor de planning niets betekent, of die de app zelf afleidt, schrijft de
schrijver de vorm die de lezer teruggeeft. De planning blijft dezelfde:

- **Afgeleide waarden.** De status volgt uit de voortgang en de werkelijke datums (`derivedTaskStatus`), zoals de lezer
  haar afleidt. Ontbreekt de duur of de rest in dagen van een urentaak, dan vult de schrijver ze uit de minuten
  (`hourTaskScheduleDuration`, `hourRemainingDays`); een waarde die het document heeft, houdt hij. `interferingFloat`, `isNearCritical` en `floatPath` zijn uitkomsten van het
  doorrekenen en `progressBeforeRecalculation` het geheugen tot de volgende F5; die schrijft de schrijver niet.
- **Een verwijzing zonder doel.** De kalender van een taak of resource die niet bestaat of leeg is, betekent de
  projectkalender (`resolveCalendar`) en valt weg; een ploeg die niet bestaat valt weg; een actieve baseline of een vergelijkingsplaats
  met een baseline die niet bestaat, wordt geen baseline.
- **De boom komt uit de kinderlijsten**, zoals bij STEP: een kind dat niet bestaat valt uit de lijst, een dubbel kind
  telt één keer, en de ouder van een taak is de taak die haar in de lijst noemt. Een taak onder twee ouders weigert R0.
- **De lag** zoals het profiel haar draagt (`withCarriedLag`): een percentage gaat voor, daarna minuten, daarna dagen,
  de volgorde waarin de planner haar rekent (`resolveLagMinutes`). Een XER-lag met dagen en minuten houdt zo de minuten
  op de kalender van de voorganger. Een lag die geen eindig getal is, telt als 0.
- **De standaardwaarden** schrijft de schrijver niet: prioriteit 500, `durationType` `WORKTIME`, voortgang 0, een inzet
  van 1 per dag, de verdeling `UNIFORM`, `lagMinutes` 0, en `maxUnits` 1 van een resource. De lezer vult ze weer in.
- **Wat het model niet kent.** Onbekende leden van een feestdag, een werkblok of een werktijd en een onbekende sleutel
  op het hoogste niveau laat de schrijver vallen (besluit 3 van Trias); het verouderde `availability` van een resource
  ook. Een onbekend lid in een veld dat de schrijver als geheel doorgeeft (`schedulingOptions`, de structuurlijsten),
  weigert hij met `unsupported`, met `true` en `false` als waarde: daar zou een nieuw veld anders stil verdwijnen.

`project.calendarId` moet de projectkalender zijn; anders weigert de writer met `inconsistent`. Een XER-import houdt
de P6-velden van een kalender niet meer in het document (`withoutXerCalendarFields` in de XER-lezer): die horen bij het
bronarchief. Dat gaat als `openaec::source::embeddedFile` mee; bij openen bouwt de lezer het archief, de P6-metadata en
de P6-tijden er weer uit op (`withP6Source` in `ifcxOpen.ts`). Past het bestand niet bij zijn lengte of `sha256`, dan
opent de planning zonder archief, met dezelfde melding als bij STEP (`xerArchiveIssue`).

## R5: één canonieke planning

De canonieke planning is de planning zoals de app haar heeft: de planning van stap 3 van *De route*. De schrijver
schrijft haar projectie, en de lezer geeft haar terug. `writeIfcx(readIfcx(b))` geeft de bytes van b.

**Waarom via de laadgrens.** De STEP-rondgang op haar eigen uitkomst is niet altijd een vast punt: de D7-mijlpaal
verliest `AtDayEnd` en een oude planning krijgt een `TimeModel`, omdat de STEP-writer de planning na de laadgrens
verwacht. Daarom draagt het bestand de planning van na de laadgrens. Een stop of hervatting zonder tijd, een lege
geplande datum of een tijd buiten de werkdag staat in het bestand zoals de app haar na het laden heeft
(`time.stop: "2027-06-01"` wordt `2027-06-01T16:00`).

**Tot waar het vaste punt geldt.** De canonieke planning is de planning na de laadgrens, zonder doorrekenen. De Openen-route
van de app rekent daarna door (`prepareLoadedPayload` met `recompute: true`); dan kan een datum verschuiven, zoals de
vroege finish van een taak die om 00:00 eindigt (`2027-06-03T00:00` wordt `2027-06-02T16:00`). De lezer past de laadgrens
zelf niet meer toe. Bij een bestand van de schrijver verandert de laadgrens van de app de gelezen planning niet (getoetst
voor de bestanden en de datumvormen van de kernproef). Bij een bestand dat de schrijver nooit maakt, kan ze wel iets
veranderen, zoals bij STEP: een werkplan zonder `timeModel` en zonder `minuteModelPending` krijgt `minuteModelPending`.
Of en wanneer de IFCX-openroute doorrekent, is voor F3-4.

## Wat een tweede opslag verandert

Niets: een tweede opslag van de gelezen planning geeft byte voor byte hetzelfde bestand. Tot december 2026 volgde IFCX
STEP ook bij een tweede opslag (punt 3 van fixronde 8), met de fouten van main uit 2352: een pauze buiten de werktijd
die bij de tweede opslag verdween, een gestarte dagtaak die een letterlijke kalender kreeg, een kalender met 9½
nominale uren die 9 uur werd. IFCX houdt die nu zoals het document ze heeft; in STEP blijven het fouten van main.

## R4: het bestand is de projectie van de gelezen planning

R4 geldt sinds fixronde 8 voor de projectie (R6). De lezer vergelijkt het bestand byte voor byte met de projectie.
Om de twee R0-reparaties te kunnen herkennen, gebruikt deze vergelijking het oorspronkelijke taakpad en
het oorspronkelijke gedeelde ouderveld op hun eigen plaats. De lezer geeft de herstelde planning en het
herstelde pad terug. `readIfcx` doet, in deze volgorde:

0. **De bytegrens**: begint het bestand met een UTF-8-BOM, dan weigert de lezer met `invalid` en `place.offset` 0. De
   eigen schrijver schrijft geen BOM, en de UTF-8-decoder zou haar anders weghalen vóór de vergelijking van de bytes.
1. **De vormtoets.** Na UTF-8, JSON en de IFCX-versie herkent de lezer bij een eigen kop de versie in de enige
   documentbijdrage op het eigen werkplan. Alleen een versie van de vorm `MAJOR.MINOR.PATCH` met een hogere hoofd-
   of tussenversie krijgt hier `newer-profile`. Bij een ontbrekende of onvolledige versie,
   een dubbele documentbijdrage of een documentbijdrage op een vreemd pad volgt de gewone vormtoets. Dubbele
   bijdragen op hetzelfde pad geven dan `foreign`. Zonder andere fout geeft een ontbrekende of
   ongeldige versie `invalid`, net als `1.2.1` en `1.02.0`. De overige vormtoetsen omvatten de kop en zijn domein,
   `imports` als lijst, de schema's, de padvorm van elk pad (de decoder geeft de gelezen GlobalId direct aan het object),
   geen `children` of `inherits`, één bijdrage per attribuut per pad, de vorm van
   elk veld volgens regel A, de soort van elk object, precies één werkplan en één werkschema, en de soort van elke
   verwijzing.
2. **Het model** uit de precieze kant, met de afleiding die het bestand niet draagt (de dagwaarden van een uurtaak, de
   status, de ingevulde tijdvelden).
3. **R4**: de lezer geeft het gelezen model aan dezelfde projectie als `writeIfcx` (`ownFileFor` in `ownFile.ts`: R0,
   de projectie en de waardetoets) en vergelijkt dat bestand met het gelezen bestand, tot op de byte. Er is geen
   STEP-rondgang en geen laadgrens.
4. Bij een verschil weigert hij met `invalid` en het eerste verschil: het object en het veld in `place` en in de
   melding, met wat het bestand had en wat de eigen schrijver schrijft. Hij repareert niets. Weigert de schrijver de
   gelezen planning zelf, dan noemt de melding de namen zoals bij schrijven, en `place` het pad, het attribuut en het
   veld waar de schrijver weigert.
5. Is er geen verschil, dan geeft hij het gelezen model terug, zoals het in het bestand staat.

**De vergelijking tot op de byte.** De lezer serialiseert het eigen document zoals `writeIfcx` het doet
(`serializeIfcx` in `projection.ts`), met alleen `header.timestamp` uit het bestand, en vergelijkt die tekst met het
bestand. Daarmee opent geen enkele andere schrijfwijze: geen ander getal dat na `JSON.parse` hetzelfde is
(`1.0000000000000001` voor een voortgang van 1, `10e-1` voor 1), geen dubbele sleutel, geen andere witruimte en geen
andere volgorde van sleutels. Een getal rond een harde grens (een voortgang van 0 tot 1, een geheel getal) heeft dus
precies één schrijfwijze: die van `JSON.stringify` op de waarde die de schrijver schrijft. Dat is een verscherping:
tot fixronde 7 vielen witruimte en de volgorde van sleutels buiten de vergelijking. Fase 3 opent alleen eigen
bestanden, dus dat mag (besluit van de technisch eigenaar, fixronde 7). Zit het verschil alleen in de schrijfwijze (de
drie rondes hieronder vinden geen verschil in waarden), dan weigert de lezer met een eigen plaats: `place.offset`, het
teken waar het bestand van de eigen schrijfwijze afwijkt, en `place.path` als die regel een object is.

**Het eerste verschil** zoekt de lezer in drie rondes over het hele bestand: eerst een veld of object dat het bestand
draagt en dat de schrijver voor deze planning helemaal niet schrijft, dan een veld met een andere waarde, en dan wat
het bestand mist. In elke ronde komen de kop, de schema's en de objecten in volgorde, en per object de precieze kant
vóór de gedeelde. Zo wijst de melding naar wat het bestand zelf zegt, en niet naar een gevolg.

**Eerst één snelle doorgang.** Vóór die drie rondes kijkt de lezer in één doorgang of het bestand precies het eigen
bestand is: de vier kopvelden, de schema's en de data als JSON, met dezelfde sleutels, even lange lijsten en elke
waarde gelijk (`===`, `sameFile` in `ifcxReader.ts`), en de bytes gelijk. Pas als die doorgang een verschil ziet,
volgen de waardetoets van de schrijver op de attributen en de drie rondes. De doorgang vergelijkt dezelfde paren als
de rondes en is strenger, dus ziet zij geen verschil, dan vinden de rondes er ook geen. Is het bestand precies het
eigen bestand, dan geeft de waardetoets van de schrijver op elke waarde dezelfde uitkomst als de waardetoets van de
lezer op het bestand, en die slaagde al. Gelijke bytes alleen zijn daarvoor niet genoeg: een lid met `undefined` in
het eigen document verdwijnt bij het serialiseren, terwijl de waardetoets van de schrijver het zou weigeren. Daarom
blijft de strikte vergelijking naast de bytes. De kop toetst de schrijver altijd.

**Wat buiten de vergelijking valt**, met de reden:

- `header.timestamp` is het moment van schrijven. Voor een planning met bronverwijzing bewaart de app de
  eigen planningsbytes van de laatste opslag of opening. Zolang de opslagvelden gelijk blijven, gebruikt
  ook een volgende download dezelfde bytes en tijdstempel. De gewone doelcontrole geldt bij elke opslag.

Een leesmoment komt er niet in: de lezer gaat niet door STEP en vult niets in.

Alles daarbuiten is een verschil, ook de schrijfwijze.

**Wat een schrijver van een ander programma moet doen.** De app leest een bestand als eigen planning als het tot op
de byte overeenkomt met de projectie van de planning die erin staat. Een
ander programma moet dus dezelfde paden, dezelfde precieze en gedeelde velden met dezelfde waarden (de standaardwaarden
weggelaten, de afgeleide waarden niet geschreven), dezelfde schema's, dezelfde volgorde en dezelfde opmaak schrijven; in
de praktijk: via deze kern. Voor de oudere documentdefinitie met `ifcSchemaUnconfirmed` vergelijkt de lezer met de exacte
oude projectie, ook als de vraag ontbreekt. Bestanden van anderen horen bij
fase 4.

**Welke losse toetsen aan de leeskant opgingen in R4**, en welke bleven:

| Toets | Nu | Reden |
|---|---|---|
| `assertProjection` (R2) | weg | R4 vergelijkt de gedeelde én de precieze kant met wat de schrijver schrijft |
| `identityProblems` bij lezen (R0) | weg als eigen aanroep | `ownFileFor` doet R0 op de gelezen planning; de melding noemt de namen zoals bij schrijven |
| de vormtoets per veld (regel A) | blijft | nodig om veilig te lezen, en ze geeft `newer-profile` voor een onbekend veld |
| de padvorm, één bijdrage per attribuut, de soort van een object en van een verwijzing, één werkplan en één werkschema | blijft | nodig om het model te kunnen bouwen |
| de profielversie | blijft | geeft `newer-profile` vóór de vormtoets |
| de schema's | blijft | geeft `foreign` of `newer-profile` voor een onbekend schema; R4 vergelijkt de schema's daarnaast in hun geheel |
| één feit, één veld (R3) | weg als toets | een tweede veld voor een feit schrijft de schrijver niet, dus R4 weigert het |
| de afleiding voor uurtaken | blijft, als modelopbouw | het bestand draagt de afgeleide dagwaarde niet; R4 weigert een bestand dat haar wel draagt |

**Punt 8 en ronde 6 onder R6.** Tot fixronde 8 vergeleek R4 met wat de schrijver na een STEP-rondgang zou schrijven;
nu met de projectie van de gelezen planning. Een bestand dat precies de projectie is van een planning die de schrijver
zelf nooit maakt, opent daarom: lege vroege en late datums (punt 8), een tweede duur in minuten naast een dagduur,
`remainingMinutes` naast een restduur in dagen, of een werkelijk einde met 50 % voortgang (ronde 6). Ook bijvoorbeeld een
duur van 0,25 minuut, een werkplan zonder `timeModel` en zonder `minuteModelPending`, een kalender vanaf 07:15 met taken
om 07:00, en een onderbreking op een taak die niet gestart is. De vormtoets houdt alleen elke waarde binnen haar domein.
De lezer geeft die planning terug zoals ze in het bestand staat; een tweede opslag gaat door de ene STEP-rondgang en geeft
wat STEP ervan maakt (de datums ingevuld, de voortgang 1, de duur van 0,25 minuut weg, het `timeModel` terug). In elke
andere schrijfwijze opent zo'n bestand niet, en de melding noemt het object en het teken. Het project
op het lege tekstpad opent niet (`header.id`).

## Wat verviel in fixronde 4

- **§5.3 van het ontwerp gaat voorlopig uit**: "de gedeelde waarde wint als haar projectie afwijkt". Een IFCX-bestand
  waarin de gedeelde gegevens niet de projectie van de precieze zijn, opent niet, met een melding die zegt welk veld en
  welk object. Het overnemen van wijzigingen door een ander programma wordt een eigen, later stuk.
- De tabel `DOUBLE_REPRESENTATIONS` met haar voorrangsregels, en `ifcxSharedDatesApplied`.
- De lijst van functies van de STEP-lezer die IFCX naboots (`normalizeAsOnOpen`, `copyAsStepWritesIt`); de
  STEP-rondgang vervangt ze.
- `CONSISTENCY_RULES` met haar twee doorgeeflagen; R0 is één aanroep van `identityProblems`.
- Negen uitzonderingen van de zelfcontrole en de compileerlijsten in `domainKeys.ts`; zie *Zelfcontrole*.
- De velden `libraryPlace`, `openaec::ops::document.calendarId`, `openaec::ops::task.calendarId` en de status van een
  taak: de STEP-rondgang geeft geen planning waarin ze iets dragen.

## Wat verviel in fixronde 5

- De STEP-rondgang aan het eind van `readIfcxText`; de lezer geeft het precieze model terug.
- `READ_METADATA`, `SELF_CHECK_RULES` en beide regels (`leesmeta`, `nee-is-afwezig`); de zelfcontrole vergelijkt alles.
- De velden `globalId`, `workplanGlobalId` en `scheduleGlobalId`, de UUID v5 en haar namespace (`globalIdUuid.ts`);
  het pad draagt de GlobalId.
- `lagDays`, `lagMinutes` en `lagPercent` in `openaec::ops::sequence`; er is één `lag`.
- `fieldGroups.ts`, `lagFromShared`, `momentOfSharedDate` en de lege leesfuncties van de gedeelde velden: de gedeelde
  kant heeft alleen vorm en schrijver (`SharedField`), de precieze vorm, schrijver en lezer (`IfcxField`).

## Wat verviel in fixronde 6

- `assertProjection` en de aanroep van `identityProblems` in de lezer; R4 doet het.
- Het veld `recorded` van `openaec::ops::task` (zie hieronder).
- `DocumentReadTarget.formatVersion`, de tweede keuze van de lageenheid (de gedeelde lag volgt nu uit de ene precieze)
  en de tweede decodering van elk pad.

## Wat verviel in fixronde 7

- `documentFor` en `savedAfterOpening`: een tweede route langs de projectie en een tweede naam voor de laadgrens. Er
  is één functie die canoniek maakt (`canonicalPlanning`) en één die het eigen bestand maakt (`ownFileFor`).
- De zelfcontrole van de schrijver met `readIfcxText(text, false)`: de schrijver toetst zich nu met de publieke lezer.
- De keuze van ronde 6 voor `recordedFields` (de velden met een waarde); zie *`recordedFields` en R4* hieronder.
- De vergelijking die witruimte en de volgorde van sleutels negeerde; R4 vergelijkt nu de bytes.

## Wat verviel in fixronde 8

- De pauzeweigering (`unstableBreak` in `ifcxWriter.ts`) en haar melding: IFCX volgt STEP (punt 3).
- De tweede en de derde STEP-rondgang: `ownFileFor` doet geen rondgang meer, en de lezer gaat niet meer door de
  rondgang en de laadgrens. Weg zijn `canonicalPlanning` en `canonicalFor` in `ownFile.ts` en de module
  `stepRoundtrip.ts`; de rondgang en de laadgrens staan alleen nog in `stepReading` in `ifcxWriter.ts` (de STEP-route, en de
  contextproef van de directe route).
- De modelvergelijking in de lezer (het model dat de schrijver zou opslaan naast het gelezen model): R4 vergelijkt de
  bytes met de projectie.
- Het veld `openaec::ops::task.atDayEnd`: de planning van het bestand is die van na de laadgrens, en daarin is de hint
  verbruikt.
- Nieuw is `openaec::ops::document.minuteModelPending`, omdat de lezer de vlag niet meer uit de laadgrens haalt.

## Wat de STEP-lezer naast het model teruggeeft

R1 volledig vraagt een indeling van elk veld dat de STEP-lezer teruggeeft. Die staat op één plek: `MODEL_KEYS` in
`nodes.ts` noemt elke sleutel van `WriteIFCInput` (een ontbrekende of extra sleutel is een compileerfout), en elke
sleutel is óf van een node (`modelKeys` in de registratie), óf van het pad (`ifcGlobalIds`), óf verbruikt door de
laadgrens (`LOAD_BOUNDARY_MODEL_KEYS`: `milestonesAtDayEnd`, sinds fixronde 8), óf nog niet gedragen
(`STEP_WRITER_INPUT_NOT_CARRIED`, dat de writer met `unsupported` weigert zodra het iets draagt). Een proef eist dat elk
veld dat de STEP-lezer voor de voorbeelden en de proefplanningen teruggeeft, in die indeling staat. Er is geen lijst
van uitzonderingen meer: de proef heen en terug vergelijkt elk veld.

De velden die tot fixronde 4 buiten de vergelijking bleven:

| Veld | Nu | Waarom |
|---|---|---|
| `timeModel` | `openaec::ops::document.timeModel` | de laadgrens zet zonder `MINUTES-1` een omzetting naar het minutenmodel open |
| `milestonesAtDayEnd` | verbruikt door de laadgrens (sinds fixronde 8; daarvoor `openaec::ops::task.atDayEnd`) | de laadgrens zet een mijlpaal zonder soort aan het eind van de dag (16:00); daarna is het een moment, en dat draagt het bestand |
| `ifcLiteralCalendarIds` | `openaec::ops::document.literalCalendars` | een volgende opslag houdt die kalenders letterlijk |
| `recordedFields` | de velden met een waarde, min `openaec::ops::task.unrecorded` (sinds fixronde 7) | zie hieronder |
| `recordedTimesOrigin` | vast `ifc-own`: een IFCX-bestand is altijd een eigen bestand | de laadgrens kiest daarmee tussen verse import en heropening |
| `importPristine` | `openaec::ops::document.importPristine` | "datums zoals opgeslagen" gaat bij een ongewijzigde import vanzelf aan |
| `minuteModelPending` | `openaec::ops::document.minuteModelPending` (sinds fixronde 8) | de laadgrens zet de vlag, ook bij een planning mét `TimeModel` als ze een taak onder vast werk naar de urenmaat zet; de lezer gaat niet door de laadgrens, dus het bestand draagt haar |
| `recordedSourceFormat` | `openaec::ops::document.recordedSourceFormat` (sinds F3-3) | de laadgrens kiest met de herkomst of "datums zoals opgeslagen" aangaat |
| `recordedTimes`, `xerOrigin`, `xerArchiveIssue` | nog niet gedragen, weigert de writer | volgen uit het XER-archief; zonder die inhoud geeft STEP ze niet terug |
| `baselineOrphanGuids` | `openaec::ops::document.removedTasks` (sinds F3-2) | de GlobalId van een taak die niet meer bestaat en waar een baselinerij naar wijst; STEP geeft haar terug uit `TaskGuids` |
| `xerMissingPlannedStarts`, `p6xmlReport`, `msProjectReport`, `sourceScheduleNotes`, `suggestedProfileId`, `ifcLegacySchemaLoss` | nog niet gedragen, weigert de writer | meldingen van andere lezers over hun bronbestand; de STEP-lezer geeft ze voor een eigen bestand niet terug, dus ze zijn er nooit |
| `ifcUnreadableJson` | nog niet gedragen, weigert de writer zolang een waarde nog gedragen wordt (`survivingUnreadableJson`, dezelfde regel als de IFC-writer) | OPS-JSON in een STEP-bestand die de normdecodering onleesbaar maakte (een gemengd 0.1-bestand), met haar oorspronkelijke STEP-record; de planning gebruikt haar niet, de STEP-writer neemt het record byte-gelijk mee (documentveld, `step-only` in `saveKeyPlaces.ts`), en IFCX kan een STEP-record niet dragen |
| `ifcTextReadings` | openingsmelding (`OPEN_NOTICE_MODEL_KEYS`): niet geschreven, de writer weigert er niet om | een openingsmelding: de teksten van een gemengd OPS 0.1-bestand die volgens de norm anders lezen dan OPS 0.1 ze las (eigenaarsbesluit 5); het hoort niet bij het document. Een IFCX-bestand codeert tekst als JSON en kent geen 0.1-lezing |
| `ifcPlanningRepairs` | openingsmelding (`OPEN_NOTICE_MODEL_KEYS`): niet geschreven, de writer weigert er niet om | wat de lezer bij openen herstelde; de app meldt het en zet het document op gewijzigd, de herstelde planning is de planning |

**`recordedFields` en R4.** De maat is de toestand van de app direct na openen, met de geschiedenis erbij (besluit
van de technisch eigenaar, fixronde 7, letterlijk: "De maat is de toestand van de app direct na openen, met de
geschiedenis erbij; IFCX draagt uitdrukkelijk welke tijdslots afwezig zijn."). Dezelfde planning één keer uit een
STEP-bestand en één keer uit een IFCX-bestand geopend geeft dus dezelfde ingevulde velden, en na Ongedaan maken van de
minutenomzetting ook dezelfde tabel, dezelfde exportselectie en dezelfde achtergehouden velden in de opslaginvoer.

Waar de afwezigheid verdween: de eerste STEP-lezing noemt een slot dat het bestand leeg liet (`$`) niet als ingevuld en
vult het in (een vroege of late datum met de geplande datum, een speling met 0, kritiek met onwaar). De laadgrens
(`payloadFromImport`, `buildWriteIFCInput`) draagt `recordedFields` niet door; de app gebruikt ze bij openen apart
(`captureRecordedDates` voor de geschiedenis van de minutenomzetting, `applyRecordedDatesOnLoad` voor "datums zoals
opgeslagen"). Een opslag na openen schrijft daarom alle slots, en de lezing daarna noemt ze alle; alleen in de modus
"datums zoals opgeslagen", ook in de toestand die Ongedaan maken van de minutenomzetting terugzet, houdt de opslaginvoer
de afwezige rekenslots achter. Een afwezige geplande start of geplande finish kan STEP niet achterhouden; een leeg
gepland einde leest STEP als de dag van het lezen.

Sinds fixronde 7 draagt IFCX de afwezigheid uitdrukkelijk: `openaec::ops::task.unrecorded` noemt de slots met een
waarde die het bestand niet als ingevuld noemt, in de volgorde van `ALL_RECORDED_SLOT_KEYS`, en ontbreekt als er geen
zijn. De ingevulde velden van de schrijver zijn de slots met een waarde, min wat de invoer zelf als afwezig noemt (een
lezing met `recordedFields`) en wat de opslaginvoer in *datums zoals opgeslagen* achterhoudt (`withheldTaskTimeFields`). Zo schrijft ook een tweede opslag de
afwezigheid opnieuw. De opslagroute van de app (`buildWriteIFCInput`
op de toestand na openen) draagt haar niet, net als bij STEP; dat is een punt voor F3-4.

Het leesmoment zelf (de aanmaak- en wijzigingsdatum die de STEP-lezer invult als het bestand ze leeg laat) staat niet
in die lijst: de STEP-rondgang krijgt de datums van de invoer als terugval (`projectTimestampFallback`), dus het is
geen veld van de uitkomst.

## R3: elk feit één keer

De precieze kant draagt elk feit één keer, in de vorm waarin STEP het bewaart. De plekken waar de STEP-writer uit twee
domeinvelden kiest wat hij in één slot schrijft:

| Feit | Domeinvelden | STEP-slot | Precies veld |
|---|---|---|---|
| lag | `lagDays`, `lagMinutes`, `lagPercent` | `IfcLagTime.LagValue` (verhouding, of duur in minuten of dagen) | `lag` `{ amount, unit }` |
| duur van een uurtaak | `durationMinutes`, `scheduleDuration` | `ScheduleDuration` in minuten | `time.durationMinutes`; `scheduleDuration` alleen als het afwijkt van `hourTaskScheduleDuration` |
| restduur van een uurtaak | `remainingMinutes`, `remainingTime` | `RemainingTime` in minuten | `time.remainingMinutes`; `remainingTime` alleen als het afwijkt van `hourRemainingDays` |

De spelingen (`totalFloat` met `totalFloatMinutes`, `freeFloat` met `freeFloatMinutes`) staan er niet in: STEP bewaart
daar beide waarden (het slot in minuten en een eigen record met de dagen), dus het zijn twee feiten.

Een proef pint R3 met één lus: voor geschreven bestanden verandert ze elk precies veld één voor één in een andere
geldige waarde, laat het weg of voegt het toe, en eist dat de lezer een model teruggeeft waarvan de projectie precies
het veranderde bestand is en dat van het oude model verschilt, of weigert met het veld en het object in de melding.

## Wat de writer weigert

`writeIfcx` schrijft niets en gooit een `IfcxWriteRefusedError`:

- `inconsistent`: R0, met de namen (zie *Paden en identiteit*);
  `inconsistent` ook als `project.calendarId` niet de projectkalender is, als een hernoemd id al bij een ander object
  hoort, als een baselinerij naar een verwijderde taak de GlobalId van een bestaande taak heeft, of als de taakboom
  die hij uit de kinderlijsten afleidt een cyclus heeft (`parent`), met dezelfde toets als de lezer;
- `invalid`: een waarde in de projectie valt buiten haar domein (attribuut en veld in `fields`, het precieze veld
  eerst), een taak zonder duur (`openaec::ops::task.time.scheduleDuration`), een planning waarvan de letterlijke
  kalenders niet te bepalen zijn (`planning`), of een ongeldig moment van schrijven (`header.timestamp`);
- `unsupported`: de invoer heeft iets wat dit profiel nog niet draagt: de bibliotheek, elk veld van project, kalender, taak, relatie, resource,
  toewijzing, baseline of baselinerij dat geen veldgroep draagt (`unsupportedContent.ts`), en een onbekend lid in een
  veld dat als geheel wordt doorgegeven, met de veldnamen in `fields`.

## Wat de lezer weigert

`readIfcx` gooit een `IfcxReadError` met een vaste `code`, en waar het kan `place` met pad, attribuut en veld:

- `not-ifcx`: geen UTF-8, geen JSON, of geen IFCX-kop met `ifcxVersion` en `data`;
- `version`: een andere `ifcxVersion` dan `ifcx_alpha`;
- `newer-profile`: een hogere hoofdversie of een onbekende hogere tussenversie in `formatVersion`, een
  `openaec::ops::`-attribuut dat de app in geen profiel kent, of een onbekend veld in een eigen attribuut. Een eigen
  attribuut van het andere profiel (`openaec::ops::task` in een `2.0.0`-bestand) is `foreign`. Bij een eigen kop en één herkenbare
  documentbijdrage op het werkplan wordt bijvoorbeeld `1.7.0`
  al vóór de controle van attribuutwaarden en schema's geweigerd. De classificatie is dan `unreadable`.
- `foreign`: niet helemaal van Open Planner Studio (keuze T2): een kop zonder `urn:openaec:planner:`, een onbekend
  kop- of entryveld, `children` of `inherits`, een attribuut van een ander, een onbekend veld in een
  `openaec::planning::`-attribuut, een pad dat geen identiteitspad is (zie *Paden en identiteit*), twee bijdragen van één attribuut op één pad, een pad
  waarvan de attributen samen geen planningsobject vormen, of niet precies één eigen werkplan;
- `invalid`: een UTF-8-BOM aan het begin (`place.offset` 0), een kopveld buiten zijn domein (`header.<veld>`), een bestand zonder `imports`, `schemas` of profielversie,
  een eigen schema dat afwijkt van het profiel of ontbreekt, een bekend veld met een waarde buiten zijn domein (ook
  een dag of kloktijd die niet bestaat, en een getal als `1e999`), een verplicht veld dat ontbreekt, een verwijzing
  naar een pad van de verkeerde soort, niet precies één werkschema, of een verschil met de projectie van de gelezen planning (R4, ook
  R0).

`classifyIfcx` gebruikt dezelfde regel: `own` als de lezer het bestand leest, `foreign` bij `foreign`, `not-ifcx` bij
`not-ifcx`, en `unreadable` bij de andere codes. De lezer leest met `JSON.parse` (keuze T1). Een dubbele sleutel of een
getal dat `JSON.parse` afrondt, ziet `JSON.parse` niet, maar R4 wel: het eigen bestand heeft één schrijfwijze, en de
lezer vergelijkt de bytes (sinds fixronde 7).

## Controle van de schema's

`schemaCheck.ts` is de ene plek voor twee controles: elke attribuutwaarde tegen de veldtabel (een onbekend veld, een
verkeerd type, een getal dat geen geheel getal is en `null` gelden als fout), en elke definitie in `schemas` tegen die
van het profiel. `ifcxSchemaProblems` geeft dezelfde controles als lijst, voor proeven en gereedschap.

## Controle van buiten

De workflow `.github/workflows/ifcx.yml` toetst de uitvoer met code van anderen, op een vaste commit:
IFC5-development van buildingSMART op `1a63082ada967c683cfacee2005f8f749c8e1b79` en ifcx-explorer op
`ae3aba5c9c5df41b78d3673f10ac65fd874047d2`. De bestanden zijn de fixtures in `tests/fixtures/ifcx/eigen/` en de uitvoer van
`writeIfcx` voor elk voorbeeldproject in `public/examples` (`scripts/ifcx/maak-uitvoer.ts`, met dezelfde aanroep als
`check-ifcx-velden.ts`). Drie controles, elk in een eigen stap:

1. De validator van IFC5-development: `LoadIfcxFile` met schemacontrole (`scripts/ifcx/ifc5-controle.mjs validator`).
2. De compositie van IFC5-development, zonder schemacontrole: elk pad blijft een eigen node met precies zijn eigen
   attributen (`… compositie`). Een pad met een `/` verdwijnt daar stil.
3. De projectcontrole van ifcx-explorer: elk bestand als pakket van één document door `seal_files` en `load_files` van
   `crates/ifcx-project`, zonder fout en zonder melding (`scripts/ifcx/ifcx-project-controle`). Voor elke import legt het
   programma een leeg schemabestand met dat id in het pakket. Bij een planning met een
   modelbron en externe `schedules`-doelen moet het losse bestand juist `MISSING_REFERENCE` geven. Een hulpbestand
   importeert de oorspronkelijke planning en levert precies de ontbrekende doelpaden. Met elk van die paden afzonderlijk
   weggelaten moet het pakket nog steeds `MISSING_REFERENCE` geven. Met alle doelpaden moet het zonder melding laden.

Elke controle krijgt ook de bewust kapotte varianten van `scripts/ifcx/kapot.mjs` (een ontbrekend schema, een pad met
een `/`, een verkeerde waarde), en `scripts/ifcx/eis-afgekeurd.sh` eist dat ze afkeurt om de verwachte reden. Wat elke
controle niet ziet, staat nog open. Daarnaast weigert de lezer de vreemde bestanden uit
`tests/fixtures/ifcx/vreemd/` en de opgehaalde voorbeelden (`scripts/ifcx/vreemd.ts`); de README daar noemt herkomst en
licentie.

ifcx-explorer is privé. De job van controle 3 draait daarom niet op een PR uit een fork, en er komt niets uit die
repository in de log, in een artefact of in een cache: de repository wordt stil opgehaald, de bouw en de controles
schrijven alleen codes en plaatsen in het eigen programma en de eigen bestanden, en de job bewaart geen cache.

## De proef heen en terug

`check-ifcx-heen-en-terug.ts` bewijst de eigenschap van *De route* in de CI, niet tijdens het opslaan. Ze loopt over
de voorbeelden (ook met codes, eigen velden en baselines), de eigen IFCX-fixtures, de ingelezen planningen uit de
fixtures (IFCX van buiten, IFC, MSPDI, P6 XML, XER en CSV, na openen en na F5, zoals de app ze opslaat), de oude
OPS-exports, de benchmark van 300 taken na F5, en 900 mutaties met een vaste seed (één tot drie per planning, uit 38
soorten), op een vaste klok. Voor elke planning: de schrijver schrijft of weigert met een `IfcxWriteRefusedError`; wat
hij schrijft, leest de lezer zonder herstel; de gelezen planning is die van het document; doorgerekend zoals Openen
dat doet (`prepareLoadedPayload` met `recompute: true`) plant ze elke taak op dezelfde vroege en late momenten als het
document; en een tweede opslag geeft dezelfde bytes. Geen fixture wordt geweigerd. De bronnen die de app niet opent,
staan in de proef met naam; opent een andere bron niet, dan faalt de proef.

"De planning van het document" vergelijkt de proef zelf (`documentDifferences` in `ifcxProof.ts`), met eigen code en
niet met een functie van de kern: objecten op hun GlobalId (want de schrijver hernoemt id's), verwijzingen via die
GlobalIds, leeg en afwezig als hetzelfde, en de punten van *Wat de schrijver gelijkzet* volgens de regels van de app
zelf. Elk ander veld telt mee, op elk niveau. De duur en restduur van een uurtaak vergelijkt ze los van de regel
waarmee de schrijver ze weglaat: een ontbrekende waarde vult ze met de afleiding van de app (`hourTaskScheduleDuration`,
`hourRemainingDays`), `-0` als `0`, en daarna telt het getal zelf.

Een proef in `check-ifcx-kern.ts` haalt elk precies veld één voor één uit de veldtabel en eist dat `writeIfcx` dan
weigert of dat deze vergelijking het verschil ziet.

## Metingen

De grens (besluit van de technisch eigenaar, 24 november, letterlijk): "De verhouding (hoogstens vier keer opslaan als
IFC, op dezelfde machine in dezelfde run) is de harde grens; de absolute CPU-tijd wordt alleen gemeld." En: "Leg voor
openen dezelfde verhouding vast (hoogstens vier keer openen als IFC), zodat ook dat niet ongemerkt groeit." Sinds
fixronde 7b (besluit van de technisch eigenaar, letterlijk): "De grens van vier op openen blijft hard. Opslaan als IFCX
wordt in deze PR gemeten en in de CI-log gemeld, niet afgedwongen." Hoogstens vier keer IFC en hoogstens 4 s bij
10.000 taken voor opslaan was een voorwaarde vóór "IFCX standaard aan"; de eigenaar besloot op 11 december 2026
IFCX zonder die voorwaarde aan te zetten, met het snelheidswerk als eigen stap na de release.
`check-ifcx-meting.ts` (sinds december 2026 verwijderd) mat beide verhoudingen bij 10.000 taken, met dezelfde planning in hetzelfde proces: opslaan
als IFCX (`writeIfcx`) tegenover `writeIFC`, gemeld met de uitsplitsing per stap (`IFCX-stap opslaan, …`: de planning
van het bestand, de projectie met de waardetoets, serialiseren), en openen
als IFCX (`readIfcx` op de bytes) tegenover openen als IFC (de bytes decoderen en `readIFC`), met de grens. De absolute CPU-tijd staat alleen in de uitvoer; die hoort
bij een meting op Windows en macOS.

Sinds fixronde 6 wisselt de volgorde STEP–IFCX en IFCX–STEP per ronde, draait de proef in de alleenloop van de
planningspool (zoals de andere poorten met `OPS_RELAX_PERF=0`), en staan beide verhoudingen als eigen regel
`IFCX-verhouding opslaan: …` en `IFCX-verhouding openen: …` in de uitvoer. De CI is de poort; een run op aia09-mp50 is
een melding, geen bewijs (besluit van de technisch eigenaar).

CPU-tijd in één proces (`process.cpuUsage`), mediaan van vijf, 10.000 taken, in de CI:

| Head | Opslaan als IFC | Opslaan als IFCX | Verhouding | Openen als IFC | Openen als IFCX | Verhouding |
|---|---|---|---|---|---|---|
| vóór fixronde 5 (`b7acccdd6`) | 1.345 ms | 3.154 ms | 2,34 | niet gemeten | | |
| fixronde 5 (`847669d4c`, lezer zonder rondgang) | 898 ms | 2.946 ms | 3,28 | 856 ms | 954 ms | 1,11 |
| fixronde 6 (`e732f3324`, R4) | 720 ms | 2.243 ms | 3,12 | 600 ms | 2.232 ms | 3,72 |
| fixronde 6 (`9894f6236`, R4 met main) | 609 ms | 2.045 ms | 3,36 | 502 ms | 2.138 ms | 4,26 |
| fixronde 6 (`23814bad4`, snelle doorgang) | 675 ms | 2.045 ms | 3,03 | 667 ms | 2.125 ms | 3,18 |

Met R4 kost openen weer ongeveer een STEP-rondgang: de lezer zet de gelezen planning door dezelfde schrijffunctie als
opslaan. Het verwachte niveau was rond 3,5 keer openen als IFC (besluit van de technisch eigenaar). De snelle doorgang
van R4 haalt de drie rondes en de waardetoets van de schrijver uit het gewone geval: op aia09-mp50 ging openen daarmee
van 3,35 naar 2,8 tot 2,9 keer openen als IFC (een melding; de CI-meting staat in #1183). De STEP-rondgang zelf kost
ongeveer twee keer openen als IFC.

De noemer verschilt per runner: openen als IFC kostte in de CI 502 tot 667 ms, openen als IFCX 2.125 tot 2.232 ms. Met de
noemer van `9894f6236` zou 2.125 ms ongeveer 4,23 zijn; één groene run zegt dus nog niets over de herhaalbaarheid op een
andere runner. De meetregels staan in de log van het planningsdeel dat de proef draait (in run 45510345490
was dat `verify (planning 1-5)`).

**Met R5 (fixronde 7)** doet opslaan drie STEP-rondgangen: één om een lezing van de invoer te maken, één voor het eigen
bestand van de canonieke planning, en één in de zelfcontrole met de publieke lezer. Op aia09-mp50 (een melding) kost
opslaan als IFCX daarmee 8,4 tot 9,0 keer opslaan als IFC en openen 3,1 tot 3,6 keer openen als IFC; in de CI (`27ea25c32`)
opslaan 8,14 en openen 3,36. Een schrijver die een invoer die niet canoniek is canoniek maakt, heeft er minstens twee
nodig, en twee STEP-rondgangen kosten al ruim vier keer opslaan als IFC. Daarom meldt de proef opslaan en dwingt ze het
niet af; het snelheidswerk is een eigen stap.

**Met F3-3** (een melding, op aia09-mp50 met een belasting rond 3 à 4, één run per head, CPU-tijd, mediaan van vijf):
vóór F3-3 (`cbc340f1a`) opslaan 4,78 (1.104 tegen 5.283 ms) en openen 0,80 (1.375 tegen 1.100 ms); met F3-3 opslaan 4,33
(1.185 tegen 5.129 ms) en openen 0,99 (1.257 tegen 1.243 ms). Met de velden van F3-3 gevuld op elke taak (constraint,
deadline, notitie, code, eigen velden, kleur, werkregel en P6-id, plus rekenopties) opslaan 3,14 (3.634 tegen 11.413 ms)
en openen 0,34 (4.518 tegen 1.555 ms): STEP zelf wordt met de extra psets trager. Die laatste planning staat niet in
`check-ifcx-meting.ts`.

## Uitbreiden (F3-2 en F3-3)

Elke node heeft één registratie in `NODES` (`nodes.ts`): zijn attributen met hun velden, de sleutels van het model die
hij draagt (`modelKeys`) en de domeinvelden per object (`objectKeys`). Daaruit volgen het schema en de waardetoets
(`OWN_ATTRIBUTE_VALUES`), de vorm van een node bij lezen (`NODE_SHAPES`), en wat de writer nog weigert
(`STEP_WRITER_INPUT_NOT_CARRIED` en de velden per object in `unsupportedContent.ts`). Een uitbreiding doet:

- **Velden met een vorm.** Elk nieuw feit krijgt één veld in een precies attribuut (`fields/`: sleutel, vorm, schrijven
  en lezen samen), in de vorm waarin STEP het bewaart, weggelaten bij de standaardwaarde (R3). Waar de STEP-writer uit
  twee domeinvelden kiest, is dat één precies veld. Waar er een gedeelde woordenschat is, komt er een veld in het
  gedeelde attribuut dat alleen schrijft (`SharedField`).
- **De registratie.** Een nieuwe node (resource, toewijzing, baseline) of een nieuw attribuut komt in `NODES`, met de
  sleutels die het overneemt in `modelKeys` (zo verdwijnen ze uit de weigering) en de domeinvelden in `objectKeys`.
  Een nieuwe soort object komt daarnaast als regel in `IDENTITY_KINDS` met zijn verwijzingen, en de modelopbouw in
  `projection.ts` en `ifcxReader.ts`.
- **De proef.** `NOT_CARRIED_YET` in `check-ifcx-kern.ts` gaat mee omlaag. Een planning met de nieuwe gegevens komt in
  `STEP_CASES` (de R1-lus) en in `maximalPlan` of `variantPlan`: de veldproef, de R2-lus, de R3-lus en de proef die
  elk precies veld weghaalt, lopen over alle geregistreerde attributen en falen bij een veld zonder proefgegevens. F3-2
  zette in `maximalPlan` een kostenresource met een bedrag, een werkresource in een ploeg met kalender, stappen en
  contour, drie baselines (actief en twee vergelijkingen) en een rij naar een verwijderde taak; `kernOf` houdt de
  resources, toewijzingen en baselines van de voorbeelden. Voor F3-3: een geval per nieuwe betekenis.
- **Een veld op een bestaand object** (sinds F3-3) komt in het veldbestand van zijn gebied in `fields/`, dat met één
  regel in de lijst van de kern staat (`TASK_FIELDS`, `DOCUMENT_FIELDS`, `CALENDAR_FIELDS`, `SEQUENCE_FIELDS`, met de
  sleutels in de bijbehorende `*_KEYS_CARRIED`). De veldproef zoekt elk lid van een object in het eerste element van
  een lijst, en de mutatieproef in de eerste drie objecten van een soort: daar zet `maximalPlan` de proefwaarden
  (`withOtherFields` in `check-ifcx-kern.ts`). Een nieuwe sleutel in `IFC_SAVE_KEYS` krijgt een plek in
  `IFCX_PLACE_OF_SAVE_KEY` (*De typepoort*).

Geen tabel van dubbele voorstellingen en geen uitzondering in de proef heen en terug: de precieze kant draagt wat het
document heeft, met alleen wat *Wat de schrijver gelijkzet* noemt. Een nieuw attribuut hoeft aan de leeskant
geen eigen toets: de projectie is de toets (R4). De eigenschapsproef van R4 loopt over elk geregistreerd veld en
faalt bij een veld of vorm zonder uitgevoerde mutatie, en bij een vorm zonder geldige proefwaarde (`FORM_SAMPLES`).

De proef is `tests/planning/check-ifcx-kern.ts`; de voorbeeldbestanden in `tests/fixtures/ifcx/eigen/` maak je opnieuw
met `OPS_IFCX_FIXTURES_WRITE=1 bash tests/planning/run.sh check-ifcx-kern.ts` (de BOM-proef leest het voorbeeldbestand
vóór het opnieuw geschreven is; draai daarna nog één keer zonder de variabele).
