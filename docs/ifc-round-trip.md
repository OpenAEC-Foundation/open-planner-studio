# Een veld toevoegen dat een opslaan/laden overleeft

IFC 4.3 is het **native bestandsformaat** van Open Planner Studio, geen exportformaat. Opslaan =
`writeIFC`, laden = `readIFC`. Er is geen apart JSON-projectformaat waar de rest in past. Dat betekent
één harde regel:

> **Domeindata die niet door de IFC-laag round-trippt, is bij de volgende keer openen weg.**

Die regel staat al in `AGENTS.md`. Wat er niet stond is *hoe* — welke bestanden je aanraakt, in welke
volgorde, en waar de compiler je tegenhoudt als je iets vergeet. Dit bestand is die route.

**Dit is een toelichting, geen vervanging.** De afdwinging is mechanisch en zit in de code en de
testsuite; die zijn leidend. Loopt dit document ooit achter, dan heeft de code gelijk. Waar je moet
kijken staat hieronder telkens erbij.

---

## De vorm van het probleem

Een veld toevoegen aan `Task` is één regel. Datzelfde veld door een save/load-cyclus krijgen raakt
vier plekken, en drie ervan geven géén compileerfout als je ze overslaat:

| plek | wat er misgaat als je hem vergeet |
|---|---|
| de **writer** | het veld staat niet in het bestand |
| de **reader** | het veld staat er wel in, maar komt niet terug |
| de **fixture** in de round-trip-test | de test dekt het veld niet; alles blijft groen |
| de **canon-tabel** in diezelfde test | de test dekt het veld nog steeds niet; alles blijft nóg steeds groen |

De laatste twee zijn de gemene. Daarom zijn ze allebei compile-afgedwongen — zie *De poort* onderaan.

---

## Waar data landt: drie routes

`src/services/ifc/` kent drie manieren om een waarde in het bestand te krijgen. Welke je kiest is
zelden een vrije keuze: het hangt ervan af of IFC er zelf een plek voor heeft.

### 1. Een native IFC-slot

Als IFC een veld kent (`IfcTaskTime.ScheduleStart`, `IfcTask.Name`, …) hoort de waarde dáár, niet in
een eigen pset. Een ander programma dat het bestand opent, leest het dan gewoon.

Deze slots staan in **`ifcTaskSlots.ts`** als geordende descriptorlijsten (`IFC_TASKTIME_SLOTS`,
`IFC_TASK_SLOTS`). De array-positie ís de STEP-argumentindex: de writer itereert de lijst en plakt de
waarden aan elkaar, de reader leest via de afgeleide naam→index-map. Eén descriptor draagt dus beide
richtingen:

```ts
{ key: 'scheduleStart', write: (w) => …, read: (t, arg, p) => { … } }
```

Ontbreekt `read`, dan wordt het slot bij het lezen bewust genegeerd (bijvoorbeeld `Name`, dat we uit
de taak zelf afleiden). Dat is een keuze die je opschrijft, geen omissie.

Zo'n tabel heeft elk type dat de lezer tot planning maakt (#804 fase 2, ontwerp §4.5): `IfcTask` en
`IfcTaskTime` in `ifcTaskSlots.ts`; het werkplan, het live werkschema, het baselineschema en de werkkalender
in `ifcWorkControlSlots.ts`; de resources in `ifcResourceSlots.ts`; `IfcRelSequence` en `IfcLagTime` in
`ifcSequenceSlots.ts`; de zes relatietypen die een eigen relatie kunnen zijn (`IfcRelNests`, `IfcRelAggregates`,
`IfcRelAssignsToControl`, `IfcRelAssignsToProcess` met `QuantityInProcess`, `IfcRelDeclares`,
`IfcRelDefinesByProperties`) in `ifcRelationSlots.ts`. Het register `IFC_SLOT_TABLES` (`ifcSlotTables.ts`) noemt ze
allemaal. De writer schrijft elke regel van zo'n type met `writeSlots` uit de tabel, behalve de relaties: die
schrijft hij nog met zijn eigen sjablonen. De lezer leest de slots op naam (`TASK_SLOT`,
`CALENDAR_SLOT`, `SEQUENCE_SLOT`, …); bij een type met een oude eigen lay-out kiest een functie de plekken op de
argumenten (`taskSlots`, `workControlSlots`, `workCalendarSlots`, `resourceSlots`, `lagTimeSlots`). Een slot dat
in een lay-out ontbreekt, staat daar op `-1`, ook `PredefinedType` van een werkplan of werkschema na `MergeProjects`.
Per bronregel geeft `slotTableOf` precies één tabel: een werkschema is de baselinetabel als `isBaselineWorkControl`
(`ifcWorkControlSlots.ts`, dezelfde herkenning als de lezer en de indeling) ja zegt, anders de livetabel.
`schemaArgsOf` geeft per bronargument de plek in het schema volgens de plekken die de lay-out van de regel kiest;
`knownLayout` zegt of dat aantal argumenten een bekende lay-out is: het aantal van het schema, of het aantal van de
oude vorm van die tabel (`legacyArity`: een werkplan of werkschema met 15, een kalender met 8, een taak met 12, een
resource met 9; de oude `IfcLagTime` en de vormen na `MergeProjects` hebben het aantal van het schema). De verliescontrole van de merge (`alignment` in `foreign/lossCheck.ts`) gebruikt die plekken. Een
werkplan, werkschema of kalender vergelijkt zij bij elk aantal argumenten op die plekken (13 en 10 ook, zoals vóór het
register); een ander type met een onbekend aantal geeft `aantal`. De bronkaart neemt alleen regels in de lay-out van
het schema op (`inSchemaLayout`), en geen regel met een token dat niet verliesvrij te lezen is (een vervangteken na het
decoderen, zoals bij een rauwe Latin-1-byte); zo'n stuk houdt de weigering `vreemde-herkomst`.

De oude `IfcLagTime` met verwisselde argumenten vergelijkt zij op slotnaam als de writer de waarde exact zo schrijft:
de oude tekstduur en de `IFCDURATION` van de writer als dagen met teken (de oude vorm kent alleen dagvormen, `lag-oud`
in `foreign/durationForms.ts`), en hetzelfde type duur. Dan komt de lag in de vorm van het schema. Schrijft de writer
de waarde niet exact (`'P0Y0M0.10000000000000001D'` wordt `P0.1D`), dan vergelijkt zij op positie, zoals vóór het
register, en zet (b) het brontoken terug zolang de planner de lag niet wijzigde: de regel blijft zoals in de bron. Een
oude vorm die niet op de lijst staat, weigert de duurcontrole al vóór het schrijven (`duur-deels-gelezen`).

Elk slot heeft een **soort** (`ifcSlotSoort.ts`):

- `domein`: de lezer maakt er een domeinveld van (de naam van een taak, de duur, het type relatie);
- `afgeleid`: de writer rekent het uit andere gegevens (`StatusTime`, de start en het einde van het werkplan);
- `constant`: de writer schrijft een vaste waarde en de lezer leest het slot niet (`LongDescription`, `Creators`);
- `verwijzing`: een verwijzing die de writer zelf legt (`TaskTime`, `WorkingTimes`, de taken van een relatie).

Wijkt de soort af bij een stuk van een ander programma, dan staat die in `soortVreemd` (de owner history is
dan constant). `bronverwijzing` zet een constant slot op de vaste lijst slots waarin een `#`-token uit de bron
mag blijven staan. `volgt` bindt een afhankelijk slot aan het slot waar het bij hoort (`ObjectType` bij een
`USERDEFINED`-type). `rol` zegt welk slot van een relatie de relating is en welk de leden; de verliescontrole en de
merge lezen de posities daaruit (`relationRoles`). Bij openen van een bron met een
vreemd deel bewaart `ifcSource.sourceSlots` (`foreign/sourceSlots.ts`) de tokens per slotnaam van elk D- en R-stuk
van een ander programma. De merge kiest er per slot mee tussen het brontoken en de waarde van de writer
(`foreign/sourceSlotWrite.ts`); wat de kaart niet draagt, weigert de merge (`vreemde-herkomst`). De schrijfbeslissing
per soort (regels A, B en C) staat op één plek uitgewerkt: `.claude/rules/tauri-ifc.md`. `check-ifc-slotsoorten.ts` eist dat elk slot een soort
heeft, dat de slots de attributen van het schema volgen (in IFC4X3_ADD2, IFC4X3 en IFC4), dat de vaste lijst
precies de constante slots bevat die volgens het schema een verwijzing kunnen dragen, en de plekken in de oude
lay-outs.

### 2. Een `OPS_`-pset per taak

Voor domeindata waar IFC geen slot voor heeft — constraints en deadlines, externe links, hammock,
mijlpaal-soort, leveling, notities, kleur, werkonderbrekingen, werkregel en meer — gebruiken we een
eigen property set met het `OPS_`-voorvoegsel.

Die descriptors staan in **`ifcPsets.ts`**, in de array `PER_TASK_PSETS` (tel ze daar, niet hier), en
ook hier draagt één descriptor beide kanten:

```ts
{
  name: PSET.TaskAppearance,          // uit de gedeelde namenkaart, geen losse string
  psetSeed: 'pset_appear_', relSeed: 'rel_appear_',
  write(task) { /* → PropSpec[] of null */ },
  apply(task, props) { /* ← terug op de taak */ },
}
```

`PSET` bovenin datzelfde bestand is de enige plek waar `OPS_`-namen staan — óók die van de psets die
géén descriptor hebben (`OPS_ProjectSettings`, `OPS_Resource`, `OPS_Assignments`, `OPS_Calendar`,
`OPS_CustomFields`, `OPS_ActivityCodes`, `OPS_Baselines`, `OPS_SchedulingOptions`,
`OPS_ImportProvenance`, …). Die laatste
hebben een afwijkende vorm — per resource, per kalender, of één blob op het schedule — en delen
alleen de naam. Schrijf een nieuwe naam dus in `PSET`, nooit als losse string in de writer.

Bij het lezen van `OPS_Resource` telt `Color` alleen als `#rrggbb` (zes hexadecimale cijfers); een andere
waarde laat de kleur leeg. `ParentGuid` is een vangnet voor het ploeglidmaatschap: de lezer zoekt die GlobalId
op tussen de resources en zet de ploeg alleen als die nog leeg is, en een `IFCRELNESTS` tussen resources
overschrijft dat daarna.

Twee dingen om te weten:

- **De volgorde in de lijst is bindend.** De writer schrijft de psets in array-volgorde; dat is wat de
  byte-identieke STEP-uitvoer bewaakt. De reader dispatcht op naam en is volgorde-ongevoelig.
- **De gouden regel:** `write` geeft `null` of een lege lijst terug wanneer er niets te schrijven valt,
  en dán wordt er ook niets geschreven. Een taak zonder constraint en zonder deadline levert geen
  leeg `OPS_Constraints`-pset op (de deadline is daar een property van, geen eigen pset). Dat houdt bestaande bestanden bit-gelijk en voorkomt dat elk project met lege psets volloopt.

**Voorbeeld op het project: de P6 Project-ID.** `Project.p6ProjectCode` is de P6 Project-ID uit een
P6 XML-import (`<Project><Id>`), los van de naam bewaard (eigenaarsbesluit 2026-10-13). Hij staat als
`P6ProjectCode` in `OPS_ProjectSettings` op het `IfcProject`, naast `CompanyId`/`CompanyName`, en
alleen wanneer gezet. De gewone poort dekt hem (fixture en `KEEP`-cel in `check-ifc-roundtrip.ts`); de
eigen toetsen (openen, hernoemen, export, crashherstel, XER) staan in
`tests/planning/check-p6xml-project-code.ts`. Een XER-document bewaart zijn code hier niet: die komt uit
het meegereisde bronarchief (`xerProjectCode`). Weergave en P6 XML-writer lezen beide via
`documentProjectCode`.

### 3. Eén autoritatief JSON-blob

Voor structuren die niet in losse properties passen — baselines, `schedulingOptions`, de
custom-field- en activity-code-definities, de bedrijfsbibliotheek — schrijven we één
`IFCPROPERTYSINGLEVALUE` met JSON erin, op het `IfcWorkSchedule` of het `IfcProject`.

`OPS_SchedulingProfile` (rekenprofielen) staat naast `OPS_SchedulingOptions` op het `IfcWorkSchedule`:
één JSON `{ id, baseId, conventions, overrides, name? }` met alle conventies opgelost plus de letterlijke afwijkingen (zodat P6 → OPS → opslaan → P6 het origineel teruggeeft); alleen geschreven als het
profiel ≠ het standaardprofiel (OPS zonder afwijkingen), zodat bestaande bestanden byte-identiek
blijven. De lezer geeft hem voorrang op het (gemigreerde) `OPS_SchedulingOptions`-blok
(`profileAfterRead` in `schedulingOptionsRead.ts`, migratie in `schedulingProfileMigration.ts`). Een nieuwe
conventie heeft hier geen extra werk nodig (zie `docs/recepten/conventie.md`).

De eigen taaktypes staan als JSON in `OPS_TaskTypes` (`definitions` en `taskTypeIds`). De lezer trimt id en
naam van elke definitie en laat een definitie weg met een lege id of naam, een id die al voorkwam of een naam
die al voorkwam (ongeacht hoofdletters); een taak krijgt haar type alleen via een niet-lege string in
`taskTypeIds`.

Levert `OPS_StructureMeta` geen enkel activity-code-type en geen enkele custom-field-definitie op (de pset
ontbreekt, de JSON is corrupt of beide lijsten zijn leeg), dan leest de lezer de definities uit de sjablonen:
`IFCPROPERTYSETTEMPLATE` `OPS_CustomFields` met `P_SINGLEVALUE`-sjablonen en `OPS_ActivityCodes` met
`P_ENUMERATEDVALUE`-sjablonen, elk met een nieuwe id. Het veldtype volgt de meeteenheid van het sjabloon, anders
wordt het `text`.

Verliesloos en simpel, maar het is **ondoorzichtig voor andere programma's**. Gebruik deze route
alleen als 1 en 2 niet kunnen, en niet omdat het sneller opschiet.

---

## De volgorde waarin je werkt

1. **Voeg het veld toe** aan het domeintype in `src/types/`.
2. **Kies een route** (hierboven) en schrijf de descriptor — write én read/apply in dezelfde
   descriptor. Kies je route 3, schrijf dan op waarom 1 en 2 niet konden.
3. **Vul de fixture** in `tests/planning/ifcRoundtripFixture.ts` (de maximaal gevulde fixture van
   `tests/planning/check-ifc-roundtrip.ts`) met een *onderscheidende* waarde.
   Niet de default: een fixture die toevallig de default draagt, kan een writer die niets schrijft
   niet van een writer die het goed doet onderscheiden.
4. **Zet het veld in de canon-tabel** van datzelfde bestand: meedoen in de vergelijking, of
   gemotiveerd overslaan.
5. **Geef het veld een plek in IFCX** (hieronder, *IFCX: een nieuw veld moet er ook in*).
6. **Draai `npm run verify`.** Ontbreekt er iets, dan valt het daar om — zie hieronder.

## De poort

`tests/planning/check-ifc-roundtrip.ts` is de bewaking, en hij is bewust **zelf-uitbreidend**: een
nieuw domeinveld dwingt twee expliciete keuzes af, allebei op de compiler.

- **De fixtures zijn `satisfies Required<…>`** (in `tests/planning/ifcRoundtripFixture.ts`). Een nieuw veld op `Task`, `Resource`, `Sequence`,
  `WorkCalendar`, `Project` of `TaskTime` moet een waarde krijgen, anders compileert de test niet.
  (`WorkCalendar` via een typegetuige: geen echte kalender draagt tegelijk een pauzepatroon en
  `workTime`. `workTime` zelf loopt wél door de vergelijking, via de uurkalender `hourCal`.)
- **De vergelijkingstabellen zijn `satisfies CanonSpec<X>`** — dat is `Record<keyof X, …>`, dus élk
  veld moet ook een expliciete cel krijgen in de vergelijking.

Die tweede is er bijgekomen omdat de eerste alléén niet genoeg bleek (bevinding K10a): een nieuw veld
kreeg wel een fixture-waarde, maar stond in geen enkele hand-opgesomde vergelijkingstabel en
round-tripte dus stil nul bytes — met een groene suite.

De test doet daarnaast twee dingen die makkelijk te vergeten zijn:

- **Idempotentie.** Een tweede round-trip (write→read→write→read) moet identiek zijn aan de eerste.
  Een normalisatie die per ronde iets verschuift, valt hier om.
- **Ids worden op natuurlijke sleutels vergeleken** (wbsCode, naam), niet letterlijk — bij het
  eerste inlezen krijgen resources, relaties en kalenders een id afgeleid uit hun GlobalId, dus
  anders dan in het schrijvende document (daarna blijft het gelijk; `check-ifc-globalid`). Alle
  kruisverwijzingen worden vóór de vergelijking naar die sleutels herschreven.

## IFCX: een nieuw veld moet er ook in

IFCX (#804) schrijft wat STEP na de laadgrens teruggeeft; het profiel staat in
`docs/ifcx-profiel.md`. Een veld dat STEP bewaart en IFCX niet draagt, laat opslaan als IFCX weigeren: met
`unsupported` als het veld niet in de lijst van gedragen velden staat (`*_KEYS_CARRIED` in
`src/services/ifc/ifcx/fields/`), met `self-check` als het er wel staat maar niet terugkomt. Daarom krijgt een
nieuw veld ook een plek in IFCX:

- **Een veld op project, taak, kalender of relatie** krijgt een veld in het precieze attribuut, in het veldbestand
  van zijn gebied in `src/services/ifc/ifcx/fields/` (bijvoorbeeld `taskScheduleFields.ts` voor de constraints en
  werkregels), met een vorm voor elke waarde die STEP teruggeeft. Het veldbestand staat met één regel in de lijst
  van de kern (`TASK_FIELDS`, `DOCUMENT_FIELDS`, `CALENDAR_FIELDS`, `SEQUENCE_FIELDS`). Een gedeelde projectie
  (`openaec::planning::`) alleen waar IFC er woorden voor heeft.
- **Een nieuw veld in `IFC_SAVE_KEYS`** (`src/state/ifcSaveInput.ts`) is een compileerfout tot het een plek heeft in
  `IFCX_PLACE_OF_SAVE_KEY` (`src/services/ifc/ifcx/saveKeyPlaces.ts`): de sleutels van de schrijverinvoer die het
  draagt, of een benoemde uitzondering (alleen het P6-bronarchief en wat daaruit volgt, en wat de STEP-schrijver
  niet krijgt).
- **De proeven.** De waarde komt in `maximalPlan` van `tests/planning/check-ifcx-kern.ts` (dan doen de veldproef,
  de mutatieproef en de proef die elk precies veld weghaalt het werk) en in de fixture hierboven. De
  volledigheidspoort `tests/planning/check-ifcx-velden.ts` eist dat elk voorbeeld in `public/examples`, de bestanden
  van oudere releases in `tests/planning/fixtures/oude-tags/` en de fixture als IFCX opslaan en openen als de eerste
  STEP-lezing na de laadgrens, ook geopend in de app met de opslaginvoer van Ctrl+S, en dat een code, een eigen veld en
  een werkregel die in de app zijn toegevoegd na heropenen en opnieuw opslaan gelijk zijn aan STEP.

## IFCX: de bronverwijzing naar een los model

`ifcxReferences` (`modelSource`, `elementLinks`, `sourcePaths`, `baselineStarts`) is een documentveld
(`src/state/documentContract.ts`, veld `ifcxReferences` met snapshot `data`): het reist mee bij opslaan,
heropenen, kopiëren en crashherstel, en bij openen van een IFCX-bestand vult `openIfcx`
(`src/services/ifc/ifcxOpen.ts`) het uit de lezing. In de opslag staat het alleen bij IFCX:
`IFCX_PLACE_OF_SAVE_KEY` (`src/services/ifc/ifcx/saveKeyPlaces.ts`) wijst de sleutel `ifcxReferences` van
`IFC_SAVE_KEYS` (`src/state/ifcSaveInput.ts`) naar de attributen `openaec::ops::modelSource` en
`openaec::links`, en `prepareDocumentWrite` (`src/state/prepareIfcOutput.ts`) geeft de verwijzingen alleen mee
bij formaat `ifcx`.

Per veld loopt de route door het bestand anders:

- `modelSource` en `elementLinks` bewaart `savedModelReferences` (`src/services/ifc/ifcx/modelReferences.ts`,
  aangeroepen in `fileFrom` in `src/services/ifc/ifcx/ifcxWriter.ts`, op beide routes): `modelSource` op het werkplan en per
  taak `openaec::links` met `relation: "schedules"` (`composeIfcxDocument` in
  `src/services/ifc/ifcx/projection.ts`). De lezer leest ze terug (`src/services/ifc/ifcx/ifcxReader.ts`,
  koppelingen met `found: false`) en de zelfcontrole (STEP-route) vergelijkt juist deze twee velden afgezonderlijk met de
  teruggelezen waarden (`selfCheckDifferences` in `src/services/ifc/ifcx/selfCheck.ts`).
- `sourcePaths` loopt via de entrypaden: `fileFrom` bewaart ze per GlobalId (`ifcxWriter.ts`), de projectie
  zet ze via die GlobalId op hun eigen plek (`pathsOf` in `projection.ts`), en de lezer leest ze terug als
  `sourcePaths` (`uniquePathGlobalId` in `ifcxReader.ts`; afgeweken paden staan alleen toe in profiel `1.2.0`
  met een `modelSource` in het bestand, `sourcePathsAllowed` in `ifcxReader.ts`).
- `baselineStarts` loopt via het gedeelde baseline-attribuut: `fileFrom` bewaart per baseline-id de start
  waarvan de precieze kant er geen heeft (`ifcxWriter.ts`, `baselineStart` in `src/types/baseline.ts`), de
  projectie schrijft die als gedeelde `start` (`sourceStart` in `projection.ts`), en de lezer leest een
  gedeelde `start` zonder precieze start terug als `baselineStarts` (`ifcxReader.ts`).
- In de zelfcontrole van de STEP-route en in de proef van de directe route (`check-ifcx-directe-route.ts`) gaan
  `sourcePaths` en `baselineStarts` mee met de planning (`selfCheck.ts`).

Bij heropenen zijn bronidentiteit, hashcontrole en inhoudscontrole drie aparte controles:

- **Sessiereferentie.** `findIfcxModel` (`src/services/ifc/ifcxModelSession.ts`) zoekt het model naast het
  planningsbestand (het eigen planbestand is geen kandidaat) of tussen de bekende handles op naam. Vindt het
  geen bestand met de juiste hash, dan bewaart het de eerste kandidaat als sessiereferentie zonder geladen
  elementen (`bindIfcxModel` zonder `elements`).
- **Hashcontrole.** Alleen als de SHA-256 van de modelbytes gelijk is aan `modelSource.sha256` bindt
  `findIfcxModel` het model met zijn elementen; pas dan zijn de bouwdeelpaden gecontroleerd (`checkedLinks` met
  `found: elements.has(...)` in `ifcxModelSession.ts`). Bij een ontbrekend of gewijzigd model blijven de
  oorspronkelijke bronverwijzing en doelpaden staan en zijn de koppelingen ongecontroleerd.
- **Schrijfdoelcontrole van de app.** `refusedWriteTarget` (`src/state/ifcForeignGuard.ts`) weigert een doel
  in twee stappen, los van de hash. De identiteitscontrole (`refusedTargetIdentity`) kijkt naar wat er open is:
  - Het gebonden IFCX-model van een open document weigert ze altijd (`'open-source'` via `isIfcxModelTarget`, op
    pad, handle, site-id of bestandsidentiteit), ook als het bronmodel intussen in het andere programma is gewijzigd.
  - De STEP-bron van een open document met een vreemd deel (een document met `foreignSourceMark`) weigert ze ook
    (`'open-source'`, via `isOpenForeignSourceTarget`). Een gewoon STEP-planningsbestand heeft geen kenmerk en valt
    hier niet onder. Twee uitzonderingen gelden voor het eigen document met de flag `ifcForeignContent` aan en een
    kenmerk dat bij de bron hoort (`ownVersion`): het eigen lokale bestand mag, als geen ander open document het als
    bron heeft; de eigen sitebron mag, als de siteversie gelijk is aan de basis van het document.
  - Het bestand van een ander open tabblad weigert ze als `'open-document'`: bij STEP-schrijven over het bestand van
    een open IFCX-document, en bij *Opslaan als* en export (`openDocumentsExcept`) over het pad van een ander open
    document, ook een gewoon STEP-bestand. Met de flag aan gaat die laatste controle vóór de bronbescherming,
    zodat de bron van een ánder tabblad met een vreemd deel ook `'open-document'` geeft en `'open-source'` overblijft
    voor de bron van het document zelf.

  Daarna kijkt de inhoudscontrole in een bestaand doel, en die loopt niet altijd. Bij IFCX-schrijven classificeert
  `ifcxTargetRefusal` (`src/services/fileAccess/foreignSourceTarget.ts`) een bestaand doel op pad of handle en
  weigert vreemde inhoud met `'foreign-content'`; een sitedoel slaat die classificatie over, en een eigen lokaal doel
  met een bekende versie (`knownVersion`, bij Ctrl+S en AutoSave) ook: daar toetst de schrijfroute het doel tegen dat
  bekende kenmerk vóór het schrijven. Bij STEP-schrijven scant `refusedTargetContent` (`ifcForeignGuard.ts`, via
  `targetRefusal`) het doel alleen als `refusedTargetIdentity` `'check-content'` teruggeeft: met de flag aan, of als
  de aanroeper `protectExistingTargets` vraagt; met de flag uit en zonder die vraag volgt er geen scan. Een
  onleesbaar doel geeft `'unreadable-target'`, een gevonden gebouwmodel `'building-model'`. Geeft de aanroeper een
  gezien doel mee (`chosenTarget`: een pad en de bytes die op dat moment op dat pad stonden), dan scant de app die
  bytes ook, maar laat ze na de scan vreemde inhoud op precies dat pad toe, en een gebouwmodel ook, tenzij de
  aanroeper modelvervanging verbiedt (`protectModelTargets`); een onleesbaar doel blijft geweigerd. *Opslaan als* op de desktop
  geeft het pad en de bytes die de kiezer las. De IFC-export op de desktop (`fileSlice.ts`, ook uit de kiezer) en
  `planner_export_ifc` met `overwrite` (`src/services/mcp/tools/fileTools.ts`, met de bytes die de MCP-bestandslaag
  via `replaceUserBytes.observe` las) doen het via `exportTargetPermission`, dat modelvervanging alleen toestaat als
  de bron van het document zelf een gebouwmodel heeft. Wat de app dus belooft: het gebonden IFCX-model van een open
  document weigert de identiteitscontrole altijd (niet de hash); de STEP-bron van een open document met een vreemd
  deel alleen buiten de twee eigen-versie-uitzonderingen; het bestand van een ander open tabblad volgens de derde
  regel hierboven; een ander bestaand doel wordt alleen op inhoud gecontroleerd onder de voorwaarden hierboven.

## Als een veld bewust níét round-trippt

Dat mag, maar dan expliciet, in `tests/planning/check-ifc-roundtrip.ts`, in twee delen:

1. **Een `skip`-cel in de canon-tabel** van het type — `{ skip: '<classificatie + reden>' }`; de reden
   is verplicht, de classificatie is (a) echt verlies of (b) bewuste normalisatie. Zo doet het veld niet mee
   in de round-trip-vergelijking.
2. **Een assertie in het blok met de bekende verliezen**, met dezelfde classificatie vooraan in het label
   (`'(a) …'` of `'(b) …'`), die bewijst dat het verlies er echt is: de fixture draagt een waarde, het
   ingelezen resultaat niet.

Het mechanisme is scherper dan een lijst met uitzonderingen. Elke gap-assertie bewijst dat het verlies
er **nog steeds** is. Dicht iemand later de writer of de reader, dan **faalt** die assertie — en dat is
de bedoeling: het herinnert eraan de `skip`-cel weer een echte vergelijking te maken en de assertie te
schrappen, in plaats van de gap eeuwig te laten staan als een halve waarheid.

Actuele gaps zijn bijvoorbeeld de afgeleide analysevelden `time.interferingFloat`/`isNearCritical`/
`floatPath` (a): de writer schrijft ze bewust niet meer in `OPS_Analysis`, omdat `runCPM` ze bij elk
laadpad opnieuw berekent (`emitPerTaskPsets` in `ifcWriter.ts`). `OPS_Analysis` draagt alleen nog de
exacte speling (`ExactFloat`, zie "Dagenmaat met een breuk, lagmaat en speling"). En `resource.availability`
(b), een `@deprecated` migratie-alleen veld dat de writer bewust overslaat. De uur-modus-velden
`durationMinutes`/`remainingMinutes` en de spelingminuten `totalFloatMinutes`/`freeFloatMinutes` zijn géén
gap: ze doen gewoon mee in de vergelijking.

## Kalenders: werkblokken per weekdag

Een uurkalender (`workTime`) kan per weekdag andere blokken hebben, bijvoorbeeld een korte vrijdag
(ma–do 07:00–15:00, vr 07:00–11:00). Tot bevinding B7 schreef de writer alleen de blokken van de
eerste werkdag, en zette de reader die op elke werkdag. Zo staat het nu in het bestand:

- **Eén `IfcWorkTime` per groep.** Weekdagen met dezelfde blokken vormen een groep. Elke groep krijgt
  een eigen `IfcWorkTime` in `WorkingTimes`, met een eigen `IfcRecurrencePattern(.WEEKLY.)`
  (WeekdayComponent + TimePeriods). Groepen overlappen niet. Dat is het model van IFC 4.3 zelf
  (`IfcWorkCalendar`, figuur 1: ma–do 8:00–12:00 + 13:00–17:00, vr 8:00–14:00). De groepering staat in
  `weekBandGroups` (`ifcWriter.ts`).
- **Eén groep blijft byte-identiek.** Een uniforme week, een kalender zonder blokken en een scalaire
  kalender met urentaak (die schrijft zijn afgeleide blokken, op elke werkdag dezelfde) geven
  hetzelfde bestand als vóór B7.
- **Geen terugvalweek.** Main schreef tussen #340 en #344 bij meer groepen eerst een extra week met
  StartDate = FinishDate = `1900-01-01`, voor oudere OPS-versies. Die week zat in geen release en is
  weer weg (besluit orkestrator 2026-10-13, fixronde 1 van PR #344). IfcWorkCalendar heeft nu 9
  attributen, en oudere versies lezen `WorkingTimes` dan toch niet (zie "Oudere OPS-versies", alinea
  Schemageldigheid). Naast het label, de datums, het weekpatroon en de ongedateerde weekgroepen vereist de lezer
  de toenmalige markering `LegacyWorkTimeIds` in `OPS_Calendar`, die naar die eerste regel wijst. Zonder die
  markering blijven datumgebonden werktijden behouden, ook bij ongemarkeerde terugvalweken uit toenmalige builds.
- **De scalar staat altijd in `OPS_Calendar`.** Bij meer groepen schrijft de writer `WorkStartHour` en
  `WorkEndHour` altijd. Zonder die eigenschappen zou een oudere reader ze afleiden uit de eerste
  `IfcWorkTime`, en deze reader uit de eerste werkdag met blokken.
- **Klokprecisie.** De reader bewaart uren en minuten uit `IfcTimePeriod`, inclusief oude eigen
  uurfracties zoals `7.5:00:00` en oude minuutfracties zoals `07:30.5:00`. Seconden veranderen een
  scalaire kalender niet in een ononderbroken band: de pauze blijft effectief. Expliciete banden
  blijven expliciet. De schrijver gebruikt gewone seconden/milliseconden waar die exact passen,
  en zo nodig fijnere decimale seconden die bij teruglezen exact hetzelfde getal opleveren.
  Fijnere bronprecisie en tijdzones blijven daarnaast als oorspronkelijke klokstrings bij het
  kalenderobject (`ifcTimePeriods`). Een ongewijzigd tijdvak schrijft die bronwaarden terug in de
  standaardvelden. De koppeling ligt vast per weekdag, band en klokgrens (of per werkende uitzondering);
  een andere werkdag kan nooit als bron dienen voor een bewerking. Binnen die koppeling moeten
  de grens of de vastgelegde scalaire importwaarde exact gelijk blijven, zonder getaltolerantie.
  De ingelezen bandindeling wordt eenmaal vastgelegd. Draagt een bronklok informatie die de
  schrijver niet zelf kan reproduceren, dan weigert een gewijzigde indeling getypeerd bij opslaan.
  Oude eigen uur- en minuutfracties en de fijnere decimale seconden uit de huidige schrijver
  blijven bewerkbaar. Toevoegen, verwijderen, verschuiven, kopiëren en werkende uitzonderingen
  worden voor deze eigen schrijfvormen met gewone opslag, heropenen, undo en redo getoetst.
  Bij gematerialiseerde scalaire banden blijven de pauzes in de standaard-IFC staan; de oorspronkelijke
  precisie reist mee op de buitenste grenzen. Een waarde die niet exact kan
  terugkomen, of een bewerkte bronzone die het model niet kan overnemen, weigert opslag getypeerd vóór
  het schrijven, met de bestaande opslaanfoutmelding. Ook oude OPS-uurfracties blijven zonder
  plannerbewerking opslaanbaar. Bij een getypeerde kalenderweigering slaat crashherstel alleen dat document over en logt dit;
  zijn vorige snapshot blijft staan, als die er is. Andere documenten worden wel bijgewerkt.
  De overgeslagen wijzigingen zijn daardoor nog niet beschermd tegen een crash.
  Regressies: `check-ifc-kalendertijd.ts` en `check-recovery-worker.ts`.
- **De reader** (`buildCalendarFromEntity`). `workDays` en `workTime` beschrijven de weekpatronen
  zonder datums. Bij meerdere patronen krijgt elke weekdag de vereniging van de tijdvakken.
  De scalaire werkdag komt uit de eerste werkdag met blokken (zondag eerst, `firstBlockedDay`).
  Voor de historische OPS-terugvalweek van 1900 geldt de herkenning met `LegacyWorkTimeIds` hierboven.
- **Datumgebonden werktijden.** `boundedWorkingTimes` bewaart de naam, grenzen en tijdvakken
  van een `IfcWorkTime` met StartDate of FinishDate. De grenzen tellen mee en een ontbrekende
  grens blijft open. De rekenmotor verenigt de actieve tijdvakken en de basisweek per datum.
  Feestdagen en bestaande OPS-werkende uitzonderingen houden hun voorrang. Met alleen
  begrensde regels is de basisweek leeg. De IFC-schrijver en het crashherstel schrijven
  de regels onder `WorkingTimes`. Een expliciete basisweek zonder tijdvakken schrijft naast
  datumregels geen weekherhaling. IFC duidt een weekherhaling zonder tijdvakken aan als hele werkdagen.
  Na verwijdering van de laatste datumregel schrijft OPS
  bij een lege basisweek `WorkingTimes` als `$`. Bij een kalender zonder basisweek bewaart
  `OPS_Calendar.IsHourCalendar` de keuze tussen een scalaire kalender en een kalender in uren,
  ook als er nog datumregels zijn. De modusmarkering voorkomt ook dat een onbruikbare scalaire
  basisweek bij heropenen werkblokken krijgt. Per datumregel schrijft `WeekdayComponent` iedere
  weekdag één keer, in de volgorde waarin die voor het eerst voorkomt. Ongewijzigde datumregels houden hun IFC-bronklokken bij
  wijzigingen in de basisweek. De basisweek en werkende uitzonderingen houden hun bronklokken
  bij wijzigingen in datumregels. Bij bibliotheekverversing behouden ongewijzigde werktijden
  hun bronklokken wanneer de bibliotheek die niet levert. Als de bestaande klok niet bij de
  vervangende werktijden past, blijft de projectkalender staan en toont de bibliotheek een afwijking.
  Bij een MCP-bewerking houden herkenbare datumregels hun oorspronkelijke bronklokken voor ongewijzigde
  tijdvakken. Een hernoemde regel houdt haar bronklokken als het rooster haar eenduidig identificeert.
  Bij wijziging van weekdagen en datumgrenzen koppelt MCP de bronklokken opnieuw als naam, herhaling en
  tijdvakken samen één regel identificeren. Bij wijziging van weekdagen én tijdvakken kunnen naam,
  herhaling en datumgrenzen samen de regel identificeren. Als twee seizoensregels van weekdagen
  wisselen, gaan eenduidige ongewijzigde datumgrenzen vóór een overeenkomst op weekdagen.
  Bij een eenduidig herkend tijdvak houdt een ongewijzigde openings- of sluitingstijd haar bronklok
  als de andere grens wordt bewerkt. Ook bij hernoemen en bewerken van een tijdvak kan MCP de regel
  eenduidig herkennen aan herhaling, datumgrenzen en weekdagen.
  Verwijderde regels geven hun koppelingen vrij. Een onzekere koppeling weigert de wijziging.
  De bestaande verliescontrole van IFCX weigert deze gegevens.
  Een rekenstap die door de begrenzing te weinig werktijd vindt, geeft een rekenfout
  voordat taakdatums of speling worden bijgewerkt.
  Ondersteund zijn dagelijkse en wekelijkse patronen met interval één zonder een beperkt
  aantal herhalingen, en een aaneengesloten periode van hele dagen met beide grenzen.
  Andere gedateerde patronen en bijbehorende uitzonderingen die de lezer niet exact kan
  weergeven, laten het openen getypeerd mislukken. Voor een herhalende OPS-werkende uitzondering
  vereist de lezer een dagelijks patroon met interval één zonder herhalingslimiet.
  De lezer weigert ongeldige UTC-offsets in deze kalenders volgens de grenzen uit
  [XML Schema Part 2](https://www.w3.org/TR/xmlschema11-2/#nt-timezoneFrag), waarnaar
  [IfcTime](https://standards.buildingsmart.org/IFC/RELEASE/IFC4_3/HTML/lexical/IfcTime.htm) verwijst.

De bewaking staat in `tests/planning/check-ifc-werktijd-per-dag.ts` (round-trip per geval, de vorm van
het bestand, byte-identiek aan main, de lezer in beide indelingen van `IfcWorkCalendar`, werktijden met
een datum, hernummerde STEP-id's en een weggevallen `OPS_Calendar`) en in de uurkalender `hourCal` in de fixture van
`check-ifc-roundtrip.ts`.

**Externe bestanden.** De reader kiest de plekken in `IfcWorkCalendar` op zijn argumenten
(`workCalendarSlots` in `ifcWorkControlSlots.ts`): 9 = het schema (Identification op 5, `WorkingTimes` op
6), 8 = de oude OPS-vorm zonder Identification, en 9 met een lijst op Identification = zo'n oud bestand na
IfcOpenShell `MergeProjects`. Een kalender uit een bestand dat het schema volgt, bereikt de leestak
hierboven dus. Gemeten op het corpus: de 9 kalenders van bSI, xbim, IfcOpenShell en ifcwebserver
(allemaal ma–vr 08:00–16:00) komen binnen als ma–vr 08:00–16:00; met de reader van vóór #292 kwamen ze
binnen als een uurkalender zonder blokken met 07:00–16:00. Verder getoetst met bestanden van de eigen
writer (`check-ifc-arity`, `check-ifc-legacy-arity`, ook na `MergeProjects`). Interop met andere
programma's is daarmee nog niet getest.

## Uren per dag bij een blokkenkalender

`hoursPerDay` is de omrekening tussen dagen en uren (P6 `day_hr_cnt`). Bij een uurkalender mag hij afwijken
van de klokuren van de blokken: "Late ploeg" 14:00–24:00 met `day_hr_cnt` 8 heeft `hoursPerDay` 8. De
writer schrijft `HoursPerDay` in `OPS_Calendar` als hij afwijkt van wat de reader zonder die eigenschap
afleidt: einde − begin bij een dagkalender, de modale dagsom van de geschreven blokken bij een
uurkalender. Een uurkalender zonder enig blok krijgt hem altijd (er is geen dagsom); dat is onschadelijk.
Bij een uurkalender staat hij altijd naast `IsHourCalendar = .T.`; de reader laat hem dan winnen ná
`promoteHourCalendar`. De herkenning van oude scalaire kalenders kijkt alleen naar ongemarkeerde
kalenders en ziet hem dus nooit. Oude bestanden dragen hem bij een uurkalender nooit en lezen zoals
vroeger (de klokuren). v2026.9.0 leest de blokken van een nieuw bestand al niet en houdt dan
`HoursPerDay` in plaats van 8. Toetsen: `check-ifc-urenperdag-blokken.ts`, `check-ifc-urenperdag-corpus.ts`
(met `OPS_XER_CORPUS`) en §10 van `check-ifc-calendar-identity.ts`.

Een dagkalender met werktijd 00:00–24:00 schrijft één periode '00:00:00'–'24:00:00'. De reader ziet die
periode zelf als afwijkend (een hele dag, `canonicalizeBands`) en promoveerde de kalender zonder markering
naar een uurkalender met 24 uur per dag; de bewaarde `HoursPerDay` verloor het van de promotie. Daarom
krijgt zo'n dagkalender `IsHourCalendar = .F.` (`scalarPeriodReadsAsHour` in `ifcWriter.ts`), net als een
dagkalender met gematerialiseerde blokken. Dezelfde toets geldt voor een periode over middernacht. Andere
dagkalenders krijgen geen markering. Een bestand van vóór deze regel leest nog als uurkalender. Toets:
`check-ifc-dagkalender-hele-dag.ts`.

Het verborgen dagengetal van een urentaak volgt `hoursPerDay` niet (eigenaarsbesluit 2026-10-15, optie 2:
"een dag is de echte werktijd"). `scheduleDuration` is daar werkminuten ÷ de werktijd per dag van de
taakkalender, bij een uurkalender de modale dagsom van de blokken (`hourTaskScheduleDuration` in
`src/utils/taskDuration.ts`). Dat geldt in elke lezer (XER, IFC, P6 XML, MSPDI, `.mpp`), in raster, paneel en
MCP, en na een kalenderwissel (`settleCalendarChange`). Een taak van 1870 u op Late-ploegblokken van 10 u is
dus 187 d, vóór en na opslaan en heropenen; de bewaarde `HoursPerDay` 8 gaat alleen mee naar de export.
Geschreven uren veranderen niet: IFC, P6 XML en MSPDI schrijven een urentaak in minuten. Toets:
`check-dag-is-werktijd.ts` en `tests/mcp/cases-dag-is-werktijd.ts`.

Een wissel van werkdagen of blokken (de dagknoppen, *Ma–vr* en *Werktijden* in het kalendervenster, MCP
`planner_update_calendar` met `workDays` of `workTime` zonder `hoursPerDay`) laat een afwijkende `hoursPerDay` staan. Alleen een waarde die gelijk was aan de modale
dagsom van de blokken vóór de wijziging volgt de nieuwe blokken (`hoursPerDayFollowsBlocks` en
`hoursPerDayForBlocks` in `src/services/subdayIo.ts`; de vergelijking is strikt, net als de writer). Het
venster bepaalt dat één keer per sessie, op de stand bij het openen (na een preset opnieuw). Alle wissels in
één sessie tellen dus samen als één wissel, net als één MCP-call. Zonder die regel werd Late ploeg na *Za*
aan stil 10, en schreef de writer dan geen `HoursPerDay` meer. Toetsen: `check-urenperdag-dagwissel.ts` en
`tests/mcp/cases-urenperdag-dagwissel.ts`.

## Dagenmaat met een breuk, lagmaat en speling

Bron: `docs/superpowers/specs/2026-10-20-alleen-uren-design.md` §3.3, §3.4, §3.10 en §5.4 (T5, T21). Code:
`src/services/ifc/dayMeasureIo.ts`, met de writer- en lezerkant in `ifcWriter.ts` en `ifcReader.ts`
(`applyTaskTimeRecords`, `extractSequences`).

Een hoeveelheid in dagen met een breuk gaat nooit als gebroken `P…D` naar het bestand. OPS v2026.9.0 leest
in `P0.5D` alleen de cijfers vóór de `D`, dus 5 dagen. Hele dagen blijven `P{n}D`, zoals voorheen. Een breuk
gaat als `PT…` in minuten, met een record `[dagen, geschreven minuten]` ernaast. Er is geen nieuwe pset.

**Duur, rest en werkelijke duur.** Een taak in de dagenmaat (ook kalendertijd in dagen) met een breuk in de
duur of de rest schrijft duur én rest als `PT…`. De minuten zijn dagen × de werktijd per dag van de
taakkalender (`effHoursPerDay`), bij kalendertijd dagen × 1440. De records staan als JSON in de eigenschap
`DayMeasureDurations` van `OPS_WorkRule`, met de sleutels `ScheduleDuration`, `RemainingTime` en
`ActualDuration`. Een gebroken werkelijke duur gaat op dezelfde manier. De duur gaat ook als `PT…` als
alleen de rest een breuk heeft. Reden: v2026.9.0 leest dan een urentaak met dezelfde lengte. Een `PT`-rest
naast een `P{n}D`-duur leest die versie als `ceil(uren ÷ 8)` hele dagen, en op een korte kalender gaat er
dan een deel van een dag verloren. Zo'n taak maakt haar kalender letterlijk (`LiteralTimes`, met
`IsHourCalendar = .F.`; `minuteModelWriteView`), net als een urentaak. Een scalaire kalender blijft na
heropenen scalair.

**Urenmaat met een breuk in minuten (T14).** De werkdriehoek schrijft de urenmaat zonder afronding: 1920 min
werk bij inzet 7 geeft een duur van 274,2857… min. Het `PT…`-slot draagt hele minuten (`PT4H34M0S`). De
exacte minuten van duur en rest staan als record `[exacte minuten, geschreven minuten]` in de eigenschap
`ExactMinutes` van `OPS_WorkRule`, met de sleutels `ScheduleDuration` en `RemainingTime`. Hele minuten
krijgen geen record. Zonder record kwam 274 min terug naast 1920 min werk, en sprak de driehoek zichzelf
tegen. v2026.9.0 leest de hele minuten van het slot.

**Lag (T21).** De vorm hangt af van de maat van de lag:

- urenmaat: `PT…` op de hele minuut; met een breuk in minuten (een `.mpp`-lag telt in tienden: 150,5 min) ook
  een record;
- hele dagen: `P{n}D`;
- dagen met een breuk: `PT…` (dagen × de werktijd per dag van de lagkalender), plus een record;
- kalendertijd in hele dagen: `P{n}D` met `ELAPSEDTIME`;
- kalendertijd met een breuk: `PT…` (dagen × 1440) met `ELAPSEDTIME`, plus een record;
- procent: `IFCRATIOMEASURE`.

De lagkalender volgt `schedulingOptions.lagCalendar` (voorganger, opvolger, projectkalender of 24 uur),
zoals de motor en de MSPDI-writer. De werktijd per dag is die van de motor (`CalendarEngine.hoursPerDay`:
bij een blokkenkalender de modale dagsom van de blokken). De writer houdt de maat in elk rekenprofiel; onder
P6 telt de motor een lag in dagen als uren, en `PT…` draagt precies die minuten. De records van de dagenmaat staan in één eigenschap `DayMeasureLags` in `OPS_Sequences` op het
`IfcWorkSchedule`, met de GlobalId van de relatie als sleutel: `{"<GlobalId>":[0.5,240]}`. Een minutenlag
met een breuk krijgt daarnaast het record `[exacte minuten, geschreven minuten]` in de eigenschap
`ExactMinuteLags` van dezelfde pset, zoals `ExactMinutes` bij de duur: `{"<GlobalId>":[150.5,151]}`. Beide
records tellen alleen als het `PT…`-slot nog de geschreven minuten draagt.

**Speling (T5).** `TotalFloat` en `FreeFloat` in `IfcTaskTime` dragen hele dagen (afgerond,
`wholeFloatDays`). De exacte dagen en de minuten (`totalFloatMinutes`, `freeFloatMinutes`) staan in de
eigenschap `ExactFloat` van `OPS_Analysis`. Die eigenschap komt er alleen als de taak spelingminuten draagt
of als de speling een breuk heeft. De lezer neemt de minuten uit dat record, of rechtstreeks uit een slot met
een tijddeel: `applyTaskTimeRecords` (`ifcReader.ts`) maakt van `TotalFloat='PT6H'` zonder pset 360 minuten, en de
dagen zijn die minuten ÷ minuten per dag. Uit een slot in hele dagen zonder record leidt hij geen minuten af.
In "Datums zoals opgeslagen" lopen de minuten mee in de vastlegging (`RecordedTime.totalFloatMinutes`/
`freeFloatMinutes`, `recordedDates.ts`); gaf het bestand geen minuten, dan wist de modus de minuten van de
verworpen berekening. Zo schrijft opslaan in de modus nooit de dagen uit het bestand naast minuten uit een
solve (regressie: `check-recorded-dates.ts` §19).

**De leesregel.** Een record telt alleen als het standaardveld nog precies de geschreven minuten draagt (op
de hele minuut). Bij de speling telt `ExactFloat` alleen bij een aanwezig slot zonder tijddeel waarvan de dagen
gelijk zijn aan de afgeronde dagen van het record (`wholeFloatDays`, in `applyTaskTimeRecords`). Een slot met een
tijddeel gaat voor: op een kalender van acht uur leest `PT24H` als 3 d en 1440 min, ook als een oud record van 2,5 d
naar 3 d afrondt (toets (8) in `tests/planning/check-ifc-dagenmaat.ts`). Wijzigde een
ander programma de lengte, dan geldt het standaardveld. Een lag `PT4H0M0S` die `PT6H0M0S` werd, leest als
360 min in de urenmaat (bij kalendertijd in kalenderminuten), zoals in v2026.9.0. Een duur wordt een
urentaak; een rest of werkelijke duur van een dagtaak wordt minuten ÷ minuten per dag; een speling blijft
het slot, zonder minuten, tenzij het slot een tijddeel heeft: dan levert het de minuten rechtstreeks (zie
*Speling*). Corrupte JSON of een ongeldig record werkt als een bestand zonder record.

**v2026.9.0** leest een nieuw bestand zonder dagen te verliezen of op te blazen: lag 0,5 d ⇒ 240 min
urenmaat, 1,5 ed ⇒ 2160 kalenderminuten, duur 2,5 d ⇒ urentaak van 1200 min, speling 2,5 d ⇒ 3 d. Een
werkelijke duur kent die versie alleen in hele dagen: 0,5 d ⇒ 1 d. De datums van alle taken zijn gelijk aan
die van de nieuwe lezer.

**Een eindveld zonder tijd op een letterlijke kalender.** Op een letterlijke kalender gaat elke taakdatum
zoals hij is het bestand in. Een planningseinde zonder tijd (`scheduleFinish`, `earlyFinish`, `lateFinish`,
`actualFinish`, en het eigen begin van een FINISH-mijlpaal) krijgt eerst het moment van de laadgrens: het
einde van zijn werkdag (`minuteModelWriteView`, D1–D7). Anders ging het als `…T07:00:00` of `…T00:00:00`
en las het terug als het begin van die dag. In de app passeert een gelezen bestand eerst de laadgrens; dit raakt
de ruwe route `readIFC → writeIFC`. Een beperking, deadline, extern anker, stop/hervat en een kale start
blijven zoals ze zijn.

Toetsen: `check-ifc-dagenmaat.ts` (met `OPS_MINUTE_MODEL_OLD_READER` ook de lezer van v2026.9.0),
`check-minute-model-compat.ts` (de bestanden D0 en D1), blok (18a) van `check-ifc-roundtrip.ts`, 2e van
`check-ifc-legacy-arity.ts` (de ruwe route) en §7 van `check-ifc-projectdatum-tijd.ts`.

## Letterlijke kalender blijft letterlijk

Bron: besluit Trias (wrakko, 10 november 2026, optie a, uitgebreid: "staat een kalender eenmaal letterlijk in het
bestand, dan blijft hij letterlijk"), knownbug 1026. Code: `minuteModelWriteView` (`src/services/ifc/minuteModelWrite.ts`,
optie `keepLiteralCalendarIds`), het documentveld `ifcLiteralCalendarIds` (`src/state/documentContract.ts`) en
`src/state/savedLiteralCalendars.ts`.

De writer kiest per kalender ankerdatums of echte tijden met `LiteralTimes` (T17). Eén taak met een moment dat niet
op een anker past, maakt de hele kalender letterlijk. Wiste de planner juist die taak, dan werd de kalender bij
opslaan weer een ankerkalender: alle eindtijden van taken die niet veranderden gingen als `T07:00:00` het bestand
in, en een ander programma las ze negen uur te vroeg. Nu levert `readIFC` de kalenders met `LiteralTimes = .T.`
(`ImportResult.ifcLiteralCalendarIds`), en blijft zo'n kalender bij elke opslag letterlijk. Omdat de writer de
eigenschap weer schrijft, geldt dat ook na heropenen. Dit wijkt alleen in de veilige richting af van T17: een
letterlijke kalender schrijft elk moment met zijn echte tijd. Een bestand zonder `LiteralTimes` blijft byte-gelijk.
Ook een kalender die de app in deze sessie letterlijk naar het eigen bestand schreef (Opslaan, Opslaan als,
AutoSave naar het bestand, of een IFC-export over dat bestand), blijft letterlijk; anders kwam 1026 binnen één sessie
terug. Een kalender die letterlijk werd maar nooit zo is opgeslagen, telt niet; een crashherstel-kopie of een export
naar een ander bestand is geen opslag naar het eigen bestand. Een export telt als het doel niet aantoonbaar een ander
bestand is (`exportHitsOwnFile`): bij twijfel hooguit een kalender te veel letterlijk, de veilige richting.
De keuze wordt nooit kleiner: niet in undo, en IFC Toepassen voegt de letterlijke kalenders van de tekst toe. Ze reist
mee bij documentwissel, kopie, crashherstel en een extensie die het project terugzet.
Toets: `check-ifc-literaltimes-behoud.ts`.

## Lopend op 100 %: `IfcTask.Status`

Een P6-taak `TK_Active` op 100 % komt uit de XER-lezer als status STARTED, `completion` 1 en zonder werkelijk
einde. `normalizeImportedProgress` maakt elke taak op 100 % zonder werkelijk einde "Voltooid", met het
werkelijke einde op de statusdatum. Daarom schrijft de writer `IfcTask.Status` = `'STARTED'`, alleen bij zo'n
taak (`isRunningAtFullCompletion` in `ifcTaskSlots.ts`). Elke andere taak houdt `$`, ook een fase: haar
voortgang is een rollup die STARTED op 1 kan geven (taken klaar plus een niet-gestarte mijlpaal, of ≥ 99,95 %
afgerond), en de solve rekent hem na het openen opnieuw uit. De lezer geeft de taken
met precies die tekst als smalle set aan `normalizeImportedProgress`; die houdt ze lopend, zonder afgeleid
werkelijk einde en met de restduur uit het bestand. Een werkelijk einde wint altijd, onder 100 % verandert
niets, en een andere Status-tekst negeert de lezer. Oude bestanden (`$`) lezen zoals voorheen. Een oudere
app-versie negeert Status en maakt zo'n taak bij openen "Voltooid". De motor plant de vastgelegde restduur
van zo'n taak nog niet in (`knownbugs.md` 114). Toets: `check-ifc-lopend-100.ts` en de twee IFC-corpuschecks
(A3040 in torture).

## Oude eigen FILE_NAME-kop

De 17 tags v2026.2.0 t/m v2026.7.12 (ook `2026.7.12`) schreven projectnaam, auteur en bedrijf onbeschermd in
FILE_NAME, steeds met hetzelfde LF/IFC4X3-sjabloon. Vanaf v2026.7.13 is de writer gerepareerd. Eén kleine herkenning
in `src/services/ifc/oldOwnHeader.ts` bedient de C/A/V-scan, de doelcontrole en het begin van de datasectie voor de
lezer. De vaste kop tot en met DATA moet letterlijk kloppen, inclusief datumvorm en de vaste OPS-velden. Alleen het
regeleinde is vrij: elk LF van het sjabloon mag in het bestand ook CRLF zijn, per regel (ronde 3 van de review van
#1451). Zo krijgt een oud bestand dat via Windows of git CRLF kreeg op elke route dezelfde uitkomst als met LF.

Bij een strenge scanfout maskeert de scan uitsluitend de drie vrije velden op een even lange zelfstandige kopie.
De echte bytes en alle posities blijven staan; de DATA-sectie wordt streng ingedeeld. De lezer en de doelcontrole
beginnen bij DATA na de vaste kopregels. Daardoor opent een oude naam `O'Hara DATA; Fase 1` met alle taken, ook
zonder feature flag; eerder opende die stil als leeg project en kon Ctrl+S de bron wissen. DATA; en ENDSEC; in
auteur, bedrijf of alle drie de velden hebben dezelfde bescherming. `O'Hara; Noord` krijgt met de flag een bron
zonder terugval. Een aanwezige wand blijft vreemd; opslaan blijft geblokkeerd.

Een puntkomma en losse apostrof mogen in een vrij veld; quote/veldgrenzen (ook met witruimte), regeleinden en stuurtekens niet. Andere vaste delen, extra
velden of kopregels worden niet herkend. Alle drie gebruikers delen de bytegrens van main: maximaal 64 KiB UTF-8 vanaf het bestandsbegin t/m de LF na
FILE_NAME, inclusief vaste stukken, exclusief de volgende FILE_SCHEMA/ENDSEC/DATA-regels. Daarboven volgt main,
zonder maskering of grensverplaatsing. Mogelijke entiteitsbeginnen (`#` + woord-id + ASCII-witruimte + `=`),
commentaarmarkeringen en quote/veldgrenzen (ook met witruimte) behouden eveneens de gewone main-route. De oude ruimere herkenning met `OPS_PREFIX_MAX` in de doelcontrole is verwijderd:
kapotte huidige IFC4X3_ADD2-koppen en afwijkende velden weigeren daar voortaan als 'unreadable'. CRLF in plaats van LF
na een vaste kopregel telt als hetzelfde sjabloon. Regeleinden in vrije velden blijven geweigerd. Voor elk niet-herkend bestand volgt de lezer de sectiezoekregel van main
(knownbug 1061). De lexer, parseSTEP en de overige leesregels zijn hiervoor niet veranderd.

## Tekstcodering per bestand

Eigenaarsbesluit 5 (5 december 2026): één regel per bestand, niet per record.

1. **Puur OPS 0.1:** tekst leest letterlijk, precies zoals main. Opslaan verandert geen tekst; openen, hernoemen,
   opslaan en heropenen houden elke tekst gelijk.
2. **OPS 0.2 of een ander programma:** lezen volgens de IFC-norm (ISO 10303-21).
3. **Gemengd** (0.1-inhoud die ook door een ander programma ging): lezen volgens de norm, met een zichtbare melding
   die elke tekst noemt waarvan de letterlijke en de normlezing verschillen (record, veld, beide lezingen). De melding
   gaat door het ene meldingenkanaal (`notifications.ifcTextReadings`); MCP noemt dezelfde teksten in de `notice` van
   `planner_import_schedule`, de headless kern en de HTTP-API geven `OPS_01_TEXT_AMBIGUOUS` in `openWarnings`.

**Bewijs uit git.** De writer schreef van de eerste release (`7eac06470`, 12 februari 2026) tot `283f5de52`
(28 september 2026) tekst letterlijk: `'` als `''`, een backslash als zichzelf, niet-ASCII rauw, met
`IFCAPPLICATION(#n,'0.1','Open Planner Studio','OPS')`. Vanaf `283f5de52` codeert hij volgens de norm en schrijft hij
`'0.2'` (`OPS_APP_VERSION`). De FILE_NAME-staart `'Open Planner Studio 0.1','Open Planner Studio','');` schreef elke
versie, ook de huidige; ze bewijst alleen dat OPS de kop schreef, niet welke codering. Een kop die een ander programma
opnieuw schreef, heeft die staart niet meer.

**De indeling** (`stepTextCoding` in `src/services/ifc/stepTextCoding.ts`, één keer per bestand; de lezer, de bytes-route,
de terugval en de doelcontrole gebruiken dezelfde uitkomst):

1. Zoek elk record `#n=IFCAPPLICATION(`. Heeft geen ervan versie `'0.1'` met identificatie `'OPS'`: `standaard`.
2. Een kop telt als OPS 0.1-kop als de FILE_NAME-staart vóór de eerste applicatie staat. Vanaf daar (zonder die staart
   vanaf het begin) lexen we het bestand twee keer: met de normgrenzen en met de letterlijke grenzen. Een applicatie telt
   als ze in een van beide lezingen code is (niet in een string of commentaar). Telt geen 0.1-applicatie: `standaard`.
3. `ops-0.1` als er een OPS 0.1-kop is, precies één applicatie telt (de 0.1) en de letterlijke lezing geen type uit het
   gebouwmodel (`IFC_BUILDING_MODEL_TYPES`) als code ziet. Anders `gemengd`.

4. Met de flag draait de bytes-route daarna de vreemd-deelscan op de omgezette bytes (`standardStepBytes`). OPS 0.1
   schreef nooit een record van een ander programma; ziet de scan een vreemd deel (C, A of V), dan is het bestand niet
   puur en wordt het `gemengd` (`foreignSourceTextCoding`): de lezer leest volgens de norm en meldt de afwijkende
   teksten, en de merge en de verliescontrole lezen de bron en hun uitvoer zo ook. Weigert die scan, dan weigert openen
   getypeerd (terugval `scanner`).

Een puur 0.1-bestand zonder vreemd deel krijgt met de flag een `ifcSource` zonder vreemd deel, zoals op main (scan op
de oorspronkelijke bytes); de lezer leest het letterlijk, en opslaan gaat door de gewone writer. Weigert alleen die
scan op de oorspronkelijke bytes, of ziet hij er een vreemd deel waar de omgezette bytes er geen hebben, dan opent het
zonder bron via de gewone lezer (terugval `ops-0.1`). Zonder flag is er geen scan en opent elk 0.1-bestand zoals op
main: letterlijk.

**Gebouwmodel in het hele bestand.** Ook als de lezer letterlijk leest, toetst `readIFC` het hele bestand met de
normgrammatica op een type uit het gebouwmodel (`stepFileGrammar(...).model`), dus ook een tweede DATA-sectie en een
record met commentaar tussen `=` en het type. Zonder flag weigert zo'n bestand als op main (`IfcParseError`
`building-model`); de indeling slaat commentaar en spaties rond `=` over (`skipGap`).

**Tekstgrenzen.** Een tekst die op `\S\` eindigt (`'C:\S\'`) sluit in de norm niet bij het aanhalingsteken: de
norm leest `\S\'` als escape en slikt zo de volgende records in. Leest de lezer een bestand niet letterlijk (dus
`standaard` of `gemengd`) en faalt de normgrammatica, dan probeert hij de stringgrenzen van de letterlijke lezing
(`literalBoundaryText`) en decodeert hij de tekst daarbinnen volgens de norm. Een herkende oude OPS-kop
(`recognizeOldOwnHeader`, met bijvoorbeeld `O'Neil` onontsnapt in FILE_NAME, zoals OPS 0.1 schreef) telt daarbij als
geldig: de grammatica toetst een kopie van gelijke lengte waarin de vrije kopvelden vervangen zijn
(`withoutOldOwnHeaderFields`). Geeft dat een geldig bestand, dan leest de lezer die kopie; de melding noemt elke tekst
waarvan de grens verschuift met een eigen regel (`notifications.ifcTextReadingBoundaryLine`; de kern en MCP zetten er
`(boundary)` bij), ook in een `standaard`-bestand. Geeft geen van beide lezingen volledige recordgrenzen terwijl ze
verschillen, dan weigert openen (`IfcParseError` `onduidelijke-tekstgrenzen`): nooit een gedeeltelijke planning.
Met de flag scant de bytes-route een kopie van gelijke lengte waarin de backslashes van zulke teksten vervangen zijn
(`literalBoundaryScanBytes`, voor elk bestand dat niet letterlijk leest; een puur 0.1-bestand opent zonder bron, zoals
op main). De index houdt de oorspronkelijke bytes en leest de argumenten van zo'n record met de letterlijke grens, en
`ifcSource.bytes` blijft de oorspronkelijke bytes, zodat de vingerafdruk en de controle bij het vervangen van het eigen
bestand kloppen. Een ongewijzigde tekst gaat byte-gelijk mee. Schrijft de merge zo'n tekst ongewijzigd terug in een
uitvoer die zelf `standaard` is (de 0.1-applicatie werd 0.2), dan herstellen de scan van de uitvoer en het heropenen
dezelfde grens, omdat het herstel niet aan `gemengd` hangt.

**Twijfelgevallen, elk als geval in `check-ifc-tekstcodering.ts`:**

- Een record van een ander programma zonder eigen `IFCAPPLICATION` (bijv. een pset van Bonsai) laat de indeling zelf
  `ops-0.1`: zonder scan is het in het bestand niet te onderscheiden van een eigen record. Met de flag ziet de scan het
  als vreemd deel en wordt het bestand `gemengd`; zonder flag leest het letterlijk, zoals main.
- Een `IFCAPPLICATION` die alleen in commentaar of in een tekst staat, telt niet.
- Een `IFCAPPLICATION` die alleen in de letterlijke lezing code is (achter `'C:\S\'`, dat in de norm de string niet
  sluit), telt wel: `gemengd`.
- Een tweede 0.1-applicatie, een 0.2-applicatie naast de 0.1, of een applicatie van een ander programma: `gemengd`.
- Een kop zonder de staart (door een ander programma opnieuw geschreven, of kapot): `gemengd`.
- Een wand die alleen de letterlijke lezing als code ziet: `gemengd`; de normlezing ziet hem in een string.
- Na opslaan met de flag en een merge van een gemengd bestand meldt heropenen dezelfde teksten opnieuw, zolang het
  vreemde deel ze draagt.

**Gevolgen naast main.** Een 0.1-bestand met een vreemd deel (de twee oude woongebouw-voorbeelden, C 6 en V 7) opent
met de flag als `gemengd`: volgens de norm, met de melding, en de bytes-route bewaart het vreemde deel zoals eerder.
Schreef zo'n bestand JSON met `\"` of `\\` letterlijk (`fixtures/h7-kalender-oude-writer.ifc` met een wand: de
`LibraryOrigin` van de kalender), dan leest die JSON volgens de norm niet: openen meldt hem (`OPS_JSON_UNREADABLE`) en
de planning gebruikt hem niet. Opslaan neemt hem ongewijzigd mee (besluit van de orchestrator, 2026-12-05: een weigering
is geen oplossing en niets mag stil veranderen): de lezer bewaart per onleesbare waarde haar eigen record
(`ifcUnreadableJson[].values`: eigenaars als `ifcObjectSeed`, pset, naam, de ruwe argumenten en de namen die in de
bron-pset erna kwamen). Dat is een documentveld, en zowel de gewone writer als de merge schrijft het record byte-gelijk
terug aan de pset met die naam van dezelfde eigenaar, op de plek uit de bron (`writeCarriedJson` in `ifcWriter.ts`).
Een eigenaar vindt de lezer via een directe pset-verwijzing en via een `IFCPROPERTYSETDEFINITIONSET`
(`propertySets(...).wrapped`, dezelfde index die `OPS_ProjectSettings` gebruikt). Maakte de lezer het gegeven bij
openen opnieuw uit een terugval (bijv. de activiteitscodes uit het IFC-sjabloon, met vaste ids uit de namen), dan
onthoudt het document wat de writer toen zelf zou schrijven (`regenerated`). Schrijft de writer bij opslaan precies
dat, dan staat het origineel op die plek: een losse bewerking verandert het niet. Schrijft hij iets anders (de planner
wijzigde het gegeven), dan geldt zijn waarde en vervalt het record. Uitzondering: de property `structure` van
`OPS_StructureMeta` draagt de activiteitscodes en de eigen velden samen. Daar vergelijkt de writer per lid van het
JSON-object (`memberwiseCarried`): een lid dat de planner niet veranderde, blijft byte-gelijk uit het origineel, een
veranderd lid komt van de writer. Lezer en writer delen de leden op dezelfde manier (`stepJsonMembers`): verankerd op
de bekende sleutels van `structure` (`activityCodeTypes`, `customFieldDefs`), elk lid met de lezing die het begrenst,
letterlijk (0.1) of volgens de norm. Zo blijft een record met een 0.1-lid dat op een backslash eindigt, naast een
STEP-gecodeerd lid (een veld `Quote "field"`, een backslash, een apostrof of niet-ASCII), per lid te splitsen. Een lid
is voor de lezer leesbaar als een lezing het begrenst: de normlezing, of de letterlijke lezing als die bij de
IFC-sjablonen past (dan krijgt de planning het lid letterlijk, met zijn eigen id en naam). Een lid dat geen lezing
begrenst, haalt de lezer uit de sjablonen. Begrenst geen lezing de leden eenduidig (bijv. een
onbekend lid), dan blijft het origineel byte-gelijk staan en schrijft de writer de leden die de planner zette in de
property `structureUpdate` van dezelfde pset (een tweede `structure` zou de IFC-regel UniquePropertyNames breken): alleen
als ze van het origineel afwijken, of als het bestand ze al had. De lezer leest elke `structure` en daarna
`structureUpdate`. Een bestand met de tweede `structure`-property van #1451 leest zoals voorheen en krijgt bij opslaan de
nieuwe vorm. De verliescontrole van de merge staat die toevoeging toe als codes of velden veranderden en elk bronlid er
nog staat, en ook het vervangen van een eigen structuurrecord dat de lezer niet droeg. Staan er meer gedragen
structuurrecords in één pset, dan blijft elk op zijn eigen plek. Blijft er een onleesbaar origineel lid staan, dan blijft de waarde gedragen (en
gemeld); de lezer leest de leesbare leden ervan apart (`structureMembers`) en haalt alleen een onleesbaar lid uit het
IFC-sjabloon. Een nieuw eigen veld laat zo de codes, hun omschrijving en kleur staan. Na een geslaagde opslag naar IFC laat het document
de vervallen records los (`survivingUnreadableJson`, in `commitSavedDocument`; geen undo-stap), zodat het wissen van
de vervanging het oude record niet terugbrengt. `ifcUnreadableJson` heeft snapshotrol `data`: maakt de planner de
vervanging daarna ongedaan, dan komt ook de gedragen waarde terug, en opnieuw brengt de markering terug. Elke opslag
schrijft zo het origineel of de vervanging, nooit geen van beide. Blijft de bron van de merge na die opslag dezelfde (Opslaan als via
een download in de browser: het document houdt zijn eigen bestand en `ifcSource`), dan houdt het document de vervangen
waarde als markering (`superseded`): de writer schrijft haar niet, en de verliescontrole van de merge verklaart het
ontbreken van haar records in de bron daarmee (`replacedCarriedRecord`). Bij een gewijzigde ledenlijst van een pset
telt alleen een lid dat echt uit de uitvoer verdween: elk verdwenen lid moet een vervangen waarde van dezelfde
eigenaar zijn; de andere leden van de pset gaan gewoon door de controle. Vervangt een opslag de bron, dan vallen de
markeringen weg. De controle na een merge verwacht ook alleen die overblijvende records. Heropenen meldt dezelfde waarde opnieuw. De IFCX-writer kan geen STEP-record dragen en
weigert zolang zo'n waarde er is (`step-only` in `saveKeyPlaces.ts`). Zonder flag opent het als op main. `readIFC` toetst alleen JSON-waarden die de normdecodering veranderde (hun ruwe tekst had een
backslash); een waarde zonder backslash leest in beide lezingen gelijk, dus een bestand zonder backslash kost die toets
niets.

## Herstel bij openen: alleen de getoonde planning

Twee taken met dezelfde GlobalId of een kind onder twee `IFCRELNESTS` herstelt de lezer alleen in de planning die de
app toont (knownbug 2257, besluit 4 van de eigenaar op 2026-12-05: keuze A). Voor de round-trip betekent dat: een
planning zonder gebouwmodel schrijft het herstel bij opslaan gewoon weg en heropent zonder melding. Een bestand met
een gebouwmodel of gegevens van een ander programma blijft de vergelijkingsbasis. Ongewijzigd opslaan schrijft de
bronbytes terug, en heropenen geeft hetzelfde herstel, omdat elke leesroute dezelfde keuzes uit de volledige bronbytes
maakt (`planningRepairChoices`). Na een wijziging schrijft de merge alleen wat de controles van main uit het origineel
bewijzen; anders weigert hij en biedt de app *Planning apart opslaan* (export zonder gebouwmodel). Welke gevallen
volledig opslaan en welke apart gaan, toetst `check-ifc-opening-repairs.ts` per geval; de regels staan in
`.claude/rules/tauri-ifc.md` ("Herstel bij openen"). Twee taken met dezelfde GlobalId houden die GlobalId in het model,
ook na een wijziging elders; alleen de getoonde planning geeft de tweede een eigen GlobalId. Welke taak de gedeelde
GlobalId houdt, volgt uit het laagste STEP-nummer, niet uit de volgorde in het bestand.

## Wat dit niet dekt

- **De CSV-, MS Project- en P6-adapters.** Dat zijn import/export-adapters, geen opslagformaat; ze
  hebben hun eigen tests en hun eigen (kleinere) contract.
- **App-globale data.** Extensies, de resourcebibliotheek-pool en de instellingen zijn geen
  projectdata. Uitzondering: de herkomststempels van de bibliotheek round-trippen wél door het
  project-IFC, via hetzelfde `OPS_`-pset-patroon (zie `docs/library.md`).
- **De vraag of andere programma's ons bestand kunnen lezen.** De round-trip-test bewijst dat *wij*
  onze eigen data terugkrijgen. Interop met Synchro, BlenderBIM of Navisworks is nooit getest — dat
  staat als open onzekerheid in `docs/onderhoudbaarheid/README.md` §6. Wél getoetst: of het bestand
  schemageldig is (zie hieronder). Dat is een voorwaarde voor interop, geen bewijs ervan.

## Schemageldigheid

Een round-trip-test ziet niet of het bestand geldige IFC is. Schrijft OPS een attribuut op de
verkeerde plek, en leest OPS het van diezelfde verkeerde plek terug, dan blijft de round-trip groen.

**De geschiedenis** (alleen hier; code en toetsen verwijzen naar deze alinea). OPS t/m v2026.9.0, en
main tot PR #336 en PR #344 (oktober 2026), schreef geen geldige IFC: `python -m ifcopenshell.validate`
gaf op elk publiek voorbeeld 34 tot 80 schemafouten. De grootste oorzaken:

- IfcWorkPlan en IfcWorkSchedule met 15 in plaats van 14 attributen (één `$` te veel vóór StartTime);
- IfcWorkCalendar met 8 in plaats van 9 (zonder `Identification`);
- de vijf resource-entiteiten met 9 in plaats van 11 (het type op de plek van BaseCosts);
- REAL-waarden zonder decimale punt (`IFCREAL(5)`);
- de kop `IFC4X3`; IfcOpenShell valideert die tegen een ouder, apart 4.3-schema.

Daarnaast kleinere vormfouten: een tijd zonder seconden, een negatieve duur als `P0Y0M-2D`, een lege
lijst `()`, een verplichte naam als `$`, `IfcTaskTime.Completion` `0.00` (het schema eist > 0). PR #336
(issue #292) herstelde de aantallen en maakte de kop een keuze per project; PR #344 de rest en de
poort hieronder.

Nu geeft de validatie 0 fouten, met en zonder `--rules`, voor elk nieuw project (zie "Bestaande
GlobalIds" voor de uitzondering).

**Schema.** De kop is het schema van het project (`Project.ifcSchema`, issue #292): standaard
`IFC4X3_ADD2` (IFC 4.3.2.0, ISO 16739-1:2024), in *Projectinstellingen* ook IFC 4.3 of IFC4. De writer schrijft in
de drie dezelfde inhoud. De schema's verschillen wel in de toegestane enum-waarden: `INSPECTION` in
IfcTaskTypeEnum bestaat bijvoorbeeld alleen in IFC 4.3. De poort toetst daarom elk bestand tegen het
schema in zijn kop, en schrijft het rijke project in alle drie.

**De poort** is `tests/planning/check-ifc-schema.ts` (de toets per bestand staat in `ifcSchemaCheck.ts`).
Hij draait zonder Python, dus ook in CI. Hij toetst elke regel tegen een tabel uit het EXPRESS-schema:
het aantal attributen, `$` alleen op een OPTIONAL plek, de enum op de enum-plek, REAL met punt, INTEGER
zonder, de vorm van GlobalId (22 tekens uit het IFC-alfabet, eerste teken `0`–`3`), van IfcDateTime (met
seconden), IfcDate, IfcTime en IfcDuration, een verwijzing die bestaat en naar een toegestaan
entiteittype wijst, een getypte waarde die de select toestaat, geen lege lijst `()` waar het schema
minstens één element vraagt, een SET zonder dubbele elementen, en een paar WHERE-regels (zoals
"USERDEFINED vraagt een ObjectType"). De bronnen:

- de publieke en alle andere voorbeelden;
- een rijk project in elk van de drie schema's (alle resourcetypen, ploegen, baselines,
  ook een zonder taken, werkende uitzonderingen, bibliotheekkalenders, alle eigen-veldtypen, een
  negatieve speling); dit is de enige rijke fixture, ook voor `check-ifc-arity`;
- een leeg project, kalenderrandgevallen en een XER-import met bronarchief (`OPS_XerSourceArchive`),
  zie `tests/planning/ifcSchemaFixture.ts`;
- in `check-ifc-roundtrip.ts` (19) de round-trip-fixture (splits, contouren, timephased werk,
  P6-voortgang).

Een entiteit die de writer gebruikt maar niet in de tabel van elk schema staat, is rood. Een entiteit uit
de tabel die in geen getoetst bestand voorkomt, ook.

**De tabel** (`tests/planning/ifcSchemaTable.ts`) wordt gegenereerd door `scripts/ifc-schema-table.py`
uit de schema's `IFC4X3_ADD2`, `IFC4X3` en `IFC4` die IfcOpenShell meelevert: één tabel per schema.
`check-ifc-arity` leest de argumentaantallen uit dezelfde tabel. Schrijft de writer een nieuwe entiteit,
zet die dan in `OPS_ENTITIES` in het script en genereer de tabel opnieuw:

    source <venv met ifcopenshell>/bin/activate
    python -I scripts/ifc-schema-table.py > tests/planning/ifcSchemaTable.ts

**Besluit: alles in één keer.** De writer schrijft IfcWorkCalendar altijd met de 9 attributen van het
schema. Een OPS-versie t/m v2026.9.0 leest zo'n kalender verkeerd (zie "Oudere OPS-versies"). Dat
verlies is aanvaard. Bron: PR #336, alinea "Besluit: voorwaartse compatibiliteit": "Eigenaar (Nozzit),
2026-10-13: **alles in één keer**. Geen overgangsrelease waarin de reader eerst beide indelingen leert."
De releasetekst moet daarvoor waarschuwen. De lezer leest wel beide indelingen, dus deze versie opent
oude bestanden zonder verlies.

**De lezer** leest elke indeling. `ifcWorkControlSlots.ts` kiest de plekken op de argumenten van de
regel:

- IfcWorkPlan/IfcWorkSchedule: 14 = het schema; 15 met de enumeratie achteraan = de oude OPS-indeling;
  14 met tekst op PredefinedType = zo'n oud bestand na IfcOpenShell `MergeProjects`; 15 met de
  enumeratie op 13 = IFC2X3. Alleen een stringliteral telt als tijd; in IFC2X3 staan daar verwijzingen.
- IfcWorkCalendar: 9 = het schema; 8 = de oude OPS-indeling; 9 met een lijst op Identification = zo'n
  oud bestand na `MergeProjects`.
- Resources leest de lezer op GlobalId, Name en Description, en op ObjectType met PredefinedType (de
  kostenresource), altijd op de plekken van het schema (`RESOURCE_SLOT`). De oude OPS-indeling met 9
  argumenten (`resourceSlots`, PredefinedType op 8) gebruikt de lezer niet: een kostenresource bestaat pas
  sinds #815 (november 2026), na die indeling (`4f5008614`, oktober 2026).
- IfcLagTime: de oude OPS-indeling heeft de waarde en het type duur verwisseld (`lagTimeSlots`, met
  `lagValueSlot` in `ifcLagTimeSlots.ts`).

`check-ifc-schema-reader.ts` bewijst dat een bestand in de oude OPS-indeling gelijk leest aan hetzelfde
bestand in het schema, `check-ifc-legacy-arity.ts` doet dat met een echt bestand van de oude writer (ook
na `MergeProjects`), en `check-ifc-werktijd-per-dag.ts` §5 toetst de kalenderlezer in beide indelingen.

**Projectstart uit een ander pakket.** Zonder `OPS_ProjectSettings` komt de projectstart uit
IfcWorkPlan.StartTime. Valt die later dan de vroegste ingelezen taakstart, dan geldt die taakstart
(`readIFC`). Gemeten op het corpus, met de lezers van main vóór #336 (59794aa55), main ná #336
(fa796cdad) en deze branch:

- bSI, xbim, IfcOpenShell en ifcwebserver, `construction-scheduling-task` (9 bestanden, 72 taken):
  StartTime is 2010-09-23 (de aanmaakdag), de taken beginnen op 2010-09-20. Main ná #336 nam
  2010-09-23 als projectstart; 63 van de 72 taken begonnen daardoor drie dagen later. Nu: projectstart
  2010-09-20 en de ingelezen taakdatums gelijk aan 59794aa55 (72 van 72). Na doorrekenen (`solveProject`)
  zijn alle 72 anders dan bij 59794aa55. Die las de kalender als uurkalender zonder blokken en zette elke
  taak op 2010-09-20 00:00, zonder duur. Nu volgen de taken de kalender van het bestand (ma–vr
  08:00–16:00), bijvoorbeeld Wall #1 op 21 september 08:00–16:00.
- De twee kubusbestanden van BlenderBIM (StartTime vóór de eerste taak): projectstart 2022-09-12 en
  2022-09-14 uit StartTime (59794aa55: 2022-10-01, en als einde de tekst `.NOTDEFINE`). De 9 taken zijn
  na doorrekenen gelijk.

**Planomvang tegenover projectinvoer.** `IfcWorkPlan.StartTime`/`FinishTime` en de gelijknamige
slots van het live `IfcWorkSchedule` delen de vroegste getoonde taakstart en het laatste getoonde
taakeinde (`shownStart`/`shownFinish` uit `taskDates`, inclusief samenvattingen). Die helpers bepalen
wanneer een werkelijke datum vaststaat en wanneer early of invoer geldt; de writer rekent niet opnieuw.
Vóór de getoonde datumkeuze én min/max gebruikt een tijdelijke taakkopie dezelfde formatter als
`IfcTaskTime`: een kale datum wordt bij een urentaak `00:00`, bij een dagtaak het bestaande
`07:00`-anker. De headers nemen die
STEP-waarden rechtstreeks over. Ook de vergelijking van werkelijke en berekende fase-starts ziet
dan genormaliseerde tijden, zodat de eerste save en herhaalde rondgangen dezelfde tijden dragen.
Zonder taakdatum valt elke as terug op de projectinvoer. Zonder enige start krijgt het verplichte
`StartTime` het schrijfmoment; een ontbrekend `FinishTime` blijft `$`. De expliciete projectinvoer
blijft altijd apart in `OPS_ProjectSettings.ProjectStartDate`/`ProjectEndDate`, ook leeg.
Regressie voor knownbug 109: `check-ifc-projectdatum-tijd.ts` §7 (elk projectschema, drie rondgangen,
broninvoer blijft staan) en `check-recorded-dates.ts` §7D (twee rondgangen in de opgeslagen-datummodus).

**Projectstart en -einde met tijd.** Na een XER-import hebben projectstart en -einde een tijd, zoals
`2012-12-17T07:00`. De writer schrijft `ProjectStartDate`/`ProjectEndDate` dan als IFCDATETIME met
seconden, net als `StatusDate`. Zonder tijd blijft het IFCDATE. De lezer neemt de tijd alleen uit
IFCDATETIME over. Een oud bestand met IFCDATE leest dus als voorheen, ook als er een tijd in staat.
De lezer van v2026.9.0 leest van beide alleen de datum. Vóór deze wijziging viel de tijd weg. De P6-
en MSPDI-export schreven dan 08:00 (Roads: 07:00 werd 08:00). De motor leest van de projectstart
alleen de datum, maar van het projecteinde de tijd, als `useProjectEndDateForFloat` aan staat.
Getoetst in `check-ifc-projectdatum-tijd.ts`, op het corpus in `check-ifc-projectdatum-corpus.ts`.

**Contractweken.** In `OPS_ProjectSettings` bewaart `ShowContractWeeks` de zichtbaarheid als IFCBOOLEAN,
ook bij een expliciete waarde `.F.`. Zonder `ContractStartDate` volgt de weektelling de projectstart.
Een vaste start is een kalenderdatum zonder tijd. Die reist mee als IFCDATE, of als IFCTEXT voor de
jaren 0000 tot en met 0099 volgens [ADR 0423](adr/0423-ifc-waarden-in-een-eigen-property.md).
Bij het bewerken van een IFC met gebouwmodel behouden de bestaande projectinstellingen hun volgorde.
Een afwijkende waarde zoals IFCDATETIME blijft ongewijzigd. Kiest de planner een vaste datum terwijl
die afwijkende waarde dezelfde veldnaam heeft, dan stopt het opslaan vóór het schrijven. Zo blijft het
origineel intact en krijgt de eigenschappenset geen dubbele naam.

**Datums in een property.** Eén regel voor `StatusDate`, `ProjectStartDate`/`-EndDate`, `ConstraintDate`,
`ConstraintDate2`, `Deadline` en een eigen veld van het type datum (`ifcDateValue` en `readIfcDate` in
`ifcPsets.ts`). Tot 2026-10 schreef de writer een constraintdatum met tijd als IFCDATE, een schemafout.
Op main 8db05a95c ging het om 47 waarden in 22 van de 88 corpusdocumenten, waarvan 4 in Roads.
IfcOpenShell ziet dat niet, de schemapoort wel.

De writer typt nu alleen de twee vormen van de store, en alleen met een datum die bestaat:

- `YYYY-MM-DD` wordt IFCDATE;
- `YYYY-MM-DDTHH:mm` wordt IFCDATETIME met seconden `:00`;
- elke andere waarde wordt letterlijk IFCTEXT: `2026-03-02T7:00`, een spatie, seconden, een zone
  (`+02:00`, uit een extensie of MCP), een datum die niet bestaat (`2026-13-45`), of leeg.

De lezer zet IFCDATETIME om naar `YYYY-MM-DDTHH:mm`. Voor de getypte waarden van de writer is dat precies
de waarde uit de store. Een zone of een onmogelijke datum als IFCDATETIME zou wel veranderen: een SNET op
`10:00+02:00` startte na heropenen om 10:00 in plaats van 08:00, en `2026-13-45` werd 2027-02-14. Al het
andere leest de lezer per veld zoals eerst, ook IFCDATE met een tijd erin:

- `StatusDate` houdt de kloktijd;
- de projectdatums nemen de datum;
- de andere velden lezen de tekst letterlijk.

Zo staat elke waarde ongewijzigd in het bestand. Constraint, deadline en een eigen veld krijgen hem
ongewijzigd terug. `StatusDate` en de projectdatums lezen hem zoals altijd; een projectdatum met seconden
houdt dus alleen de datum. Een oud bestand leest exact gelijk. Gemeten op alle 88 corpusdocumenten,
opgeslagen met main en gelezen met beide lezers. De lezer van v2026.9.0 leest een constraintdatum uit
IFCDATETIME met seconden (`2013-04-27T00:00:00`), en rekent Roads daarmee gelijk door. Getoetst in
`check-ifc-datumvorm.ts`.

**Bestaande GlobalIds.** "0 fouten" geldt voor een nieuw project. Een bestand dat OPS inleest, houdt
bij opslaan zijn GlobalIds, ook als die ongeldig zijn (besluit eigenaar 2026-09-28,
`check-ifc-globalid.ts`): externe koppelingen naar die id's mogen niet breken. Oude OPS-versies
schreven GlobalIds met een eerste teken buiten `0`–`3`. Zo'n bestand blijft daardoor na opnieuw
opslaan ongeldig. Gemeten op vijf eigen OPS-bestanden, ingelezen en teruggeschreven met deze branch: 6,
12, 20 en 44 fouten, alle op GlobalId; één bestand had al geldige GlobalIds (0 fouten). De reviewer van
#344 mat 6 tot 123 fouten. Het gedrag is bewust niet veranderd. Nieuwe GlobalIds uitgeven voor
ongeldige bewaarde id's is een apart, later besluit.

**Oudere OPS-versies en een nieuw bestand.** Gemeten met de lezer en de writer van de uitgebrachte tag
v2026.9.0 zelf, in Node (niet in de desktopapp). Oud = hetzelfde project in de oude indeling: de 32
voorbeelden van main 59794aa55, en vier extra gevallen geschreven met de writer van 59794aa55 (het
rijke project, en villa Wassenaar met een zesdaagse week 08–17 met werkende uitzondering, een
urenkalender met pauze, en een korte vrijdag met werkende uitzondering). Nieuw = de writer van deze
branch. Controle: de lezer van deze branch leest oud en nieuw gelijk (kalenders en 2219 taken na
doorrekenen).

- **Oorzaak.** v2026.9.0 leest `WorkingTimes` op plek 5 (nu Identification), `ExceptionTimes` op plek 6
  (nu de werkweken) en de ploeg op plek 7 (nu de uitzonderingen). Een werkweek zonder datum wordt bij
  haar een feestdag op de dag van inlezen.
- **Openen.** In alle 32 voorbeelden: alle 614 feestdagen weg, een extra feestdag "Standard work week"
  op de dag van openen (34 kalenders), werkweek en werkuren terug naar de standaard ma–vr 07–16 (onder
  meer 7 zesdaagse weken), 1451 van 1818 taken anders na doorrekenen. In de vier extra gevallen: 91 van
  91 feestdagen weg, 4 werkende uitzonderingen en 2 ploegen weg, werkuren terug naar 07–16 (ook 08–17,
  de urenkalender met pauze en de korte vrijdag), 347 van 401 taken anders.
- **Gelijk** blijven: projectstart en -einde, het aantal taken, relaties, resources en toewijzingen, en
  de ingelezen taakdatums.
- **Opslaan in v2026.9.0** maakt het verlies blijvend. Alle 36 bestanden geopend en opgeslagen met
  v2026.9.0, daarna gelezen met deze branch: 705 van 705 feestdagen weg, de extra feestdag op de dag
  van openen staat nu als echte feestdag in het bestand (42 feestdagen in 41 kalenders), 4 werkende
  uitzonderingen en 2 ploegen weg, 2027 van 2219 taken anders na doorrekenen. De kop is daarna weer
  `IFC4X3`.
- **De omgekeerde richting** werkt: deze versie leest oude bestanden zoals main
  (`check-ifc-legacy-arity`, `check-ifc-schema-reader`).

**Lokaal valideren met IfcOpenShell.** `OPS_IFC_SCHEMA_DUMP=/tmp/map bash tests/planning/run.sh
check-ifc-schema.ts` schrijft het rijke project, het lege project, de
kalenderrandgevallen en de XER-import naar die map. Daarna
`python -m ifcopenshell.validate --rules <bestand>`; `--rules` toetst ook alle WHERE-regels.

**Bekende afwijking.** `IfcRelAssignsToProcess.RelatedObjects` is een SET. Staat dezelfde resource
twee keer op één taak, dan herhaalt OPS hem daar; de lezer telt elke herhaling als eigen toewijzing.
IfcOpenShell meldt dit niet. Een andere codering raakt de lezer en oudere OPS-versies; dat vraagt een
eigen besluit.

## Waar het echt staat

| onderwerp | bestand |
|---|---|
| native slots (write + read per slot) | `src/services/ifc/ifcTaskSlots.ts`, `ifcWorkControlSlots.ts`, `ifcResourceSlots.ts`, `ifcSequenceSlots.ts` |
| slotsoorten en het register van de slottabellen | `src/services/ifc/ifcSlotSoort.ts`, `ifcSlotTables.ts`, `ifcRelationSlots.ts`, `tests/planning/check-ifc-slotsoorten.ts` |
| per-taak-psets (write + apply per descriptor) | `src/services/ifc/ifcPsets.ts` |
| schrijven | `src/services/ifc/ifcWriter.ts` |
| lezen | `src/services/ifc/ifcReader.ts` |
| plekken per indeling (schema, oud, MergeProjects, IFC2X3) | `src/services/ifc/ifcWorkControlSlots.ts`; voor taak, resources en `IfcLagTime`: `taskSlots`, `resourceSlots`, `lagTimeSlots` in hun eigen tabelbestand |
| schemageldigheid: de poort, de toets per bestand, de tabel, de bronnen | `tests/planning/check-ifc-schema.ts`, `ifcSchemaCheck.ts`, `ifcSchemaTable.ts`, `ifcSchemaFixture.ts` |
| de poort, de canon-tabellen en de asserties op de bekende verliezen | `tests/planning/check-ifc-roundtrip.ts` |
| de maximaal gevulde fixture | `tests/planning/ifcRoundtripFixture.ts` |
| IFCX: de velden per gebied, de typepoort en de volledigheidspoort | `src/services/ifc/ifcx/fields/`, `src/services/ifc/ifcx/saveKeyPlaces.ts`, `tests/planning/check-ifcx-velden.ts` |
| werkblokken per weekdag (B7): groepen, geen terugvalweek, byte-identiek aan main, de lezer in beide indelingen | `tests/planning/check-ifc-werktijd-per-dag.ts` |
| welke velden een save meeschrijft | `src/state/ifcSaveInput.ts` |
| wat een "document" ís (breder dan IFC) | `src/state/documentContract.ts` |
| de bronverwijzing (`ifcxReferences`) in document en IFCX-bestand | `src/services/ifc/ifcxOpen.ts`, `src/services/ifc/ifcx/modelReferences.ts`, `src/services/ifc/ifcxModelSession.ts` |
| doelcontrole: identiteit (gebonden IFCX-model, STEP-bron met vreemd deel, bestand van een ander open tabblad) en daarna inhoud; uitzonderingen en voorwaarden in de alinea *Schrijfdoelcontrole van de app* hierboven | `src/state/ifcForeignGuard.ts`, `src/services/fileAccess/foreignSourceTarget.ts` |
| per-veld-route van `ifcxReferences`: `modelSource`/`elementLinks` via `savedModelReferences`, `sourcePaths` per GlobalId via de entrypaden, `baselineStarts` per baseline-id via het gedeelde baseline-attribuut; in de zelfcontrole gaan `sourcePaths`/`baselineStarts` mee met de planning | `src/services/ifc/ifcx/modelReferences.ts`, `src/services/ifc/ifcx/ifcxWriter.ts`, `src/services/ifc/ifcx/projection.ts`, `src/services/ifc/ifcx/ifcxReader.ts`, `src/services/ifc/ifcx/selfCheck.ts` |
| vergelijking van de vier subvelden van `ifcxReferences` in een MCP-transactie: elk subveld staat er expliciet in, een toekomstig subveld moet hier bij (anders wordt een wijziging van alleen dat veld teruggedraaid) | `src/state/snapshot.ts` (`documentDataChanged`), `src/state/runtime/createMcpTransactions.ts` |
| crashherstel van `ifcxReferences` als aparte route: `ifcx.references` als JSON met omzetting voor `Map` in het manifest (versie 6), de planningssnapshot in de herstelset blijft STEP, bij herstel worden de referenties uitgelezen en weer aan de snapshot toegevoegd | `src/services/recovery/recoveryIfcx.ts`, `src/services/recovery/recoveryManifest.ts`, `src/state/recoverySourceDocument.ts`, `src/services/recovery/recoverySnapshotInput.ts`, `src/state/readRecoveryDocument.ts` |

### Werkende kalenderuitzonderingen na vernummering

Nieuwe bestanden dragen in OPS_Calendar de property WorkingExceptionKeysV1: inhoudssleutels
van naam, datumrange en tijdvakken, onafhankelijk van STEP-nummers. De reader gebruikt die
markering alleen binnen dezelfde kalender en voor een dagelijkse recurrence. Behalve de huidige
klokprojectie herkent zij ook een sleutel op de werkelijk gelezen klokteksten. Oude writers schreven
bijvoorbeeld zowel de periode als de sleutel met `08:30.5:00`; een gewijzigde formatter mag die
werkende uitzondering niet tot feestdag maken. Er komt geen nieuwe sleutelversie bij. Geen markering
betekent nog steeds niet-werktijd; een gevulde recurrence is op zichzelf geen werkdagbewijs.
WorkingExceptionIds blijft voor oudere lezers en voor het lezen van oude, niet-vernummerde
bestanden. Aanwezige maar corrupte V1-metadata valt niet terug op mogelijk verouderde nummers.
Al eerder samengevoegde oude bestanden zonder V1 (IfcOpenShell MergeProjects nummerde de entiteiten
om en liet WorkingExceptionIds staan, knownbug 1108) lezen met één regel
(`src/services/ifc/workingExceptionIds.ts`, gedeeld door de lezer en de verliescontrole, op de
normalisatie van de kalenderlezer in `src/services/ifc/workTimeRead.ts`). Beide lezen de records in één vorm:
STEP-tekst gedecodeerd met dezelfde functie (`decodeQuotedSegments`; de lezer decodeert vooraf, de verliescontrole
via `lookupOfStepTokens`), en het type `StepLookup` laat geen opzoekfunctie toe die die keuze niet maakt. Een
lijst (`ExceptionTimes`, `WorkingTimes`, `TimePeriods`) is een STEP-aggregaat: alleen een kale `#N` op het
bovenste niveau is een verwijzing; tekst, een geneste lijst of een getypeerde waarde niet (`stepAggregateMembers`). De lijst klopt
als elk nummer een uitzondering van die kalender aanwijst met werktijd: een herhalingspatroon met
minstens één periode die de lezer gebruikt (een `IfcTimePeriod` met leesbare tijden; een verwijzing naar
iets anders telt niet), of een dagelijks patroon zonder perioden (de gewone uren) (`hasWorkingTime`). Wijst een
nummer buiten de kalender, of valt het op een uitzondering zonder werktijd (een feestdag, een botsing
na hernummeren), dan is de lijst verouderd. Dan werkt elk genoemd nummer dat wel werktijd aanwijst,
plus elke niet-genoemde uitzondering met de vorm van de oude writer zoals de kalenderlezer haar
normaliseert (`legacyWorkingException`): een dagelijks patroon dat de lezer als gewone werkherhaling leest
(`regularWorkRecurrence`: interval leeg of 1, geen dag-, maand-, positie- of aantalbeperking), zonder
perioden of met alleen perioden die de lezer gebruikt, en een datumbereik zoals de lezer het leest
(`workTimeDateRange`: alleen een begindatum is één dag). Een beperking die het rooster verandert, valt
buiten deze regel. De rest is een feestdag (`repairedWorkingExceptionRefs`). Kloppen alle nummers, of is
de lijst leeg, dan leest de kalender zoals op main. De lezer geeft elke herstelde kalender terug met de
uitzonderingen die daar werken (`ifcWorkingExceptionRepairs`), ook als het herstel alleen een ongeldig
nummer wegliet en ook als er daarna geen werkende uitzondering overblijft; openen meldt ze
(`notifications.ifcWorkingExceptionsRepaired`, voor een kalender zonder werkende uitzondering
`notifications.ifcWorkingExceptionsRepairedNone` met de kalendernaam; in MCP de `notice` van
`planner_import_schedule`, in de headless kern de waarschuwing `WORKING_EXCEPTIONS_REPAIRED`). Een opslag
met een bewerking schrijft de lijst met de huidige nummers; de verliescontrole accepteert dat alleen als
de bronlijst volgens dezelfde regel verouderd was, en dan alleen precies de werkende uitzonderingen van
die kalender in de volgorde van de kalender. Blijft er geen werkende uitzondering over, dan schrijft de
writer de property niet, en accepteert de verliescontrole dat ze (en niets anders uit `OPS_Calendar`)
wegvalt. Een ongewijzigde opslag geeft de bronbytes terug. Externe wijzigingen aan naam,
datums of banden vereisen bijwerken van de metadata; deze fix garandeert vernummering, niet
herkenning na willekeurige inhoudswijzigingen. De regressietest vernummert alle echte refs
zonder strings aan te raken; dit is geen uitgevoerde IfcOpenShell MergeProjects-run.
