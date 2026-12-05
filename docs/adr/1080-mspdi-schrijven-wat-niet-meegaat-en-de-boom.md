# MSPDI schrijven: wat niet meegaat, de boom en de start van een contour

`writeMSPDIWithReport` (`mspdiWriter.ts`) schrijft `<LevelingDelay>`, `<Resume>` en `<Stop>` niet, omdat
`readMSPDI` geen van die elementen leest; het importverslag (`scanMspdiImportLoss`) telt `<LevelingDelay>` daarom als
verlies. De taak zelf gaat mee, maar een nivelleervertraging in minuten (`levelingDelayMinutes`) en een hervat- of
stopmoment vallen weg; de writer meldt ze in de console. Zou hij ze wel schrijven, dan zegt de eigen export iets wat
OPS bij het openen van hetzelfde bestand stil weglaat.

## Handmatig gepland (issue #814)

`<Manual>` gaat sinds #814 heen en terug, maar alleen voor een smalle groep taken. De lezer leest elke taak met de
code van main: planning, vastgelegde datums (`recordedTimes`) en urenverdeling. Voor die groep zet hij daarbovenop
alleen `manuallyScheduled`, zodat F5 de taak op haar datums laat staan.

- **Welke taken.** Een taak met `<Manual>1` die
  1. niet begonnen is: geen `<ActualStart>`, `<ActualFinish>`, `<ActualDuration>` of `<ActualWork>`,
     `<PercentComplete>` en `<PercentWorkComplete>` 0, en bij geen van haar toewijzingen `<ActualWork>` of werkelijk
     tijdgefaseerd werk (`<Type>2`);
  2. een geldig ankerpaar heeft dat gelijk is aan de opgeslagen datums: `<ManualStart>` en `<ManualFinish>` zijn
     allebei een bestaande datum en tijd (gecontroleerd op de tekst, dus geen 30 februari en geen `NA`), de start ligt
     niet na het einde, en `<Start>`/`<Finish>` en, als ze er staan, `<EarlyStart>`/`<EarlyFinish>` zijn precies
     dezelfde momenten. De vergelijking gebeurt op de precisie van het bestand, tot op de seconde, vóór de omrekening
     naar taakdatums in minuten; een start om 08:00:59 met een einde om 08:00:01 is dus omgekeerd;
  3. tijdgefaseerd werk heeft dat zijn plek houdt vanaf de start: geen periode met werk op een dag vóór de startdag,
     en geen periode die bij het meten vanaf de start wegvalt (in de urenmodus werk dat vóór de start eindigt)
     (`workKeepsPlacementFrom` in `mspdiManual.ts`).

  Omdat de opgeslagen datums dan al het anker zijn, rekenen openen (vastgelegde datums), F5 (de rekenkern zet een
  handmatige taak op `scheduleStart`/`scheduleFinish`) en de export (`computedStart`) vanaf hetzelfde moment, en dat is
  ook het moment waarvanaf main de perioden meet. Er is geen aparte werkoorsprong en de lezer overschrijft geen datum.
- **De rest is main.** Elke andere taak, ook een handmatige taak die niet aan alle drie voldoet, krijgt geen
  `manuallyScheduled` en telt in het importverslag als `manualTasks` (melding `msProjectLostManualTasks`, "ingelezen
  als automatisch gepland"). Gelijkheid met main is aangetoond voor de fixtures in
  `tests/planning/mspdiHandmatigFixtures.ts`: voor de terugvaltaken (een gestarte automatische taak, een gestarte
  handmatige taak, werk op de dag vóór de start, ochtendwerk vóór een middagstart, zes onvolledige of ongeldige
  ankerparen, een anker dat afwijkt van de opgeslagen datums en afwijkende `<EarlyStart>`/`<EarlyFinish>`) geven
  lezen, openen, de vastgelegde datums en het verschil daarmee, F5, belasting, export en heropenen de waarden die op
  main zijn vastgelegd (`mspdiHandmatigBase.json`, origin/main e9eb4c5a6); voor de gevolgde taken geven lezen en
  openen die van main. Eén bewuste uitzondering: sinds #1541 schrijft de export het werk per dag zoals de belasting
  het boekt (zie *Grens*), dus export en heropenen van "ochtendwerk vóór een middagstart", "een anker dat afwijkt van
  de opgeslagen datums" en "afwijkende `<EarlyStart>`/`<EarlyFinish>`" volgen de plaatsing van de taak na F5 in plaats
  van de hele werkdagen van main; de belasting per dag blijft die van main. Meer beweert deze ADR niet.
- **Schrijven.** De writer zet `<Manual>1` na `<Name>` en `<ManualStart>`/`<ManualFinish>` (`scheduleStart`/
  `scheduleFinish`) na `<Start>`/`<Finish>`, voor elke handmatige taak, ook een begonnen taak. Dat Microsoft Project
  die velden leest, ook bij een begonnen taak, is niet getoetst: pas een round trip door Microsoft Project die de
  taakmodus en de handmatige datums terugzien bevestigt het.
  Dat de velden in het bestand staan, betekent niet dat OPS de taak bij heropenen weer handmatig leest; dat gebeurt
  alleen onder de drie voorwaarden hierboven. Verder schrijft hij alles zoals main.
- **De exportbelofte.** De verliesmelding vóór de export (`detectXerExportLoss`, categorie `manual-scheduling`)
  zwijgt voor MSPDI alleen over een handmatige taak die na heropenen weer handmatig is (`mspdiReopensAsManual`): niet
  begonnen (ook geen werkelijk werk bij een toewijzing of in de urenverdeling), een geldig ankerpaar, rekenstart en
  rekeneinde gelijk aan het anker (dat wordt `<Start>`/`<Finish>`), en bij een urenverdeling perioden die de lezer met
  toets 3 aanneemt. Een begonnen taak, of een taak waarvan het anker na de laatste F5 verzet is, meldt de export als
  verlies. CSV, P6 XML en XER melden handmatige planning zoals main.
- **Getypte tekst.** MS Project laat bij een handmatige taak tekst toe in begin, einde en duur (`<StartText>`,
  `<FinishText>`, `<DurationText>`). OPS kent daar geen plek voor; bij een gevolgde handmatige taak telt het
  importverslag die als `manualScheduleTexts` (melding `msProjectLostManualScheduleTexts`).
- **Grens.** De verdeling van het werk over de dagen schrijft de writer voor elke taak op dezelfde manier, los van
  handmatige planning. Sinds #1541 (knownbug 2820, VP-4) belooft de round trip in de urenmodus (elke kalender
  met werktijd: werkdagen met begin en einde, werkblokken of datumgebonden werktijd, via `calendarForEngine`) **de
  dagtotalen, voor een urenverdeling die past op de actieve werkstroken van de geschreven taak**.
  Er is één boekingsregel: `contourBookings` in `workPlacement.ts`. De belasting (`contourCut`, dus histogram,
  nivelleerder en kosten) telt haar boekingen per dag op; de writer schrijft dezelfde boekingen als records en rekent
  alleen hun grenzen om naar kloktijd.
  - **Schrijven** neemt de plaatsing van de taak zoals de belasting haar maakt (`taskWorkPlacement` → `workPlacement`,
    met de echte werkstroken en onderbrekingen) en boekt de perioden met `contourBookings`. Werk in een onderbreking
    komt op de eerste werkstrook erna, werk na het einde van de plaatsing op de laatste werkdag; aaneensluitende
    boekingen van een dag met dezelfde soort (werk of geen werk) worden één record. Overlapt een periode een
    onderbreking, dan krijgt die onderbreking een record zonder werk, zoals Microsoft Project een split leest.
  - **Lezen** rekent de intervallen uit het bestand om vanaf de start van de taak in het bestand, met haar kalender en
    de maat die de heropende taak krijgt, en loopt daarvoor door tot het einde van het laatste interval.
  - **Eén omrekening tussen kloktijd en de as** voor lezer en writer: de segmenten van `workPlacement`
    (`taskAxisSegments`, `axisAtMoment`, `segmentMoment`), in de maat van de taak (werkminuten, of gemeten werkdagen
    waarin een korte werkdag een hele werkdag is), ook bij een start midden op een werkdag of na middernacht in een
    nachtdienst.
  - **Wat het formaat niet kan vastleggen.** Boekt de belasting werk op geen enkele dag (de plaatsing heeft geen
    werkdag, of het werk valt in de rest van de plaatsing die geen kloktijd meer kreeg, `placementResidueAxis`), dan
    schrijft de writer dat werk niet en meldt de export de toewijzing (`contourWorkLost` in `writeMSPDIWithReport`,
    melding `exportContourWorkLost`); hij laat het nooit stil weg.
  - **In de dagmodus** (een kalender zonder enige werktijd) schrijft de writer zoals main: één record per hele werkdag vanaf de start van
    de taak. Daar vallen de dagen van main en de belasting al samen, en de verliesmelding komt er niet.

  Een ouder bestand met ongelijke werkdagen opent daardoor met dezelfde belasting als in het bestand, en opnieuw
  exporteren geeft dezelfde dagtotalen. Een stuk met werk en een stuk zonder werk op dezelfde dag blijven aparte
  records; de grenzen worden pas bij het schrijven op de seconde afgerond, zodat een positief record ook korter dan
  een minuut blijft bestaan.

## Gevolgen

- Een kostenresource en haar toewijzingen gaan niet mee (issue #815). De lezer maakt van elke `<Type>` behalve 0 een
  LABOR-resource (ADR 0257), dus een kostenresource zou na openen van de eigen export als arbeid terugkomen. De
  exportmelding telt ze (`exportCostResourcesLostNotice`).
- De taken gaan in boomvolgorde (`flattenOrder`) en `<OutlineLevel>` komt uit de diepte in de echte boom
  (`taskDepths`), niet uit `wbsCode`. De lezer bouwt de boom uit de niveaus in de volgorde van het bestand
  (`rebuildImportedHierarchy`), behalve als een volledige WBS voorrang krijgt (ADR 0761), en `wbsCode` is na een IFC-import de vrije tekst van
  `IfcTask.Identification` (`ifcReader.ts`), terwijl de volgorde in de store dan "samenvattingen eerst" kan zijn
  (ADR 0074). `<WBS>` draagt `wbsCode` alleen als tekst.
- De `<TimephasedData>` van een toewijzing met contour ankert op de rekenstart van de taak (`computedStart`), niet op
  de getoonde `<Start>` (`shownStart`, de werkelijke start van een gestarte taak). Zo vallen de werkdagen op dezelfde
  dagen als in de eigen resourcebelasting, die vanaf `earlyStart` telt (`taskWorkDayIsos` in `ResourceLoad.ts`), en
  als in de P6 XML-writer (ADR 0365).
