# MSPDI schrijven: wat niet meegaat, de boom en de start van een contour

`writeMSPDIWithReport` (`mspdiWriter.ts`) schrijft `<LevelingDelay>`, `<Resume>` en `<Stop>` niet, omdat
`readMSPDI` geen van die elementen leest; het importverslag (`scanMspdiImportLoss`) telt `<LevelingDelay>` daarom als
verlies. De taak zelf gaat mee, maar een nivelleervertraging in minuten (`levelingDelayMinutes`) en een hervat- of
stopmoment vallen weg; de writer meldt ze in de console. Zou hij ze wel schrijven, dan zegt de eigen export iets wat
OPS bij het openen van hetzelfde bestand stil weglaat.

## Handmatig gepland (issue #814)

`<Manual>` gaat sinds #814 heen en terug, maar alleen voor een smalle groep taken. Daarbuiten blijft alles zoals het
was.

- **Welke taken.** De lezer volgt `<Manual>1` alleen bij een taak die (1) niet begonnen is: geen `<ActualStart>`,
  `<ActualFinish>`, `<ActualDuration>` of `<ActualWork>`, `<PercentComplete>` en `<PercentWorkComplete>` 0, en bij
  geen van haar toewijzingen `<ActualWork>` of werkelijk tijdgefaseerd werk (`<Type>2`); (2) een heel en geldig
  ankerpaar heeft: `<ManualStart>` en `<ManualFinish>` allebei een bestaande datum en tijd (gecontroleerd op de tekst,
  dus geen 30 februari en geen `NA`), en de start niet na het einde; en (3) waarvan het tijdgefaseerde werk zijn plek
  houdt als de lezer het vanaf `<ManualStart>` meet: geen periode met werk op een dag vóór de dag van het anker, en
  geen periode die bij het meten vanaf het anker wegvalt (in de urenmodus werk dat vóór het anker eindigt)
  (`workKeepsPlacementFrom` in `mspdiManual.ts`). Zo'n taak krijgt `manuallyScheduled`, het ankerpaar als
  `scheduleStart`/`scheduleFinish` en ook als vastgelegde datums (`recordedTimes`). Het anker is dan bij openen, na
  F5 (de rekenkern zet een handmatige taak op haar anker) en bij de export (`computedStart`) hetzelfde moment, en dat
  is ook het moment waarvanaf de lezer de perioden mat. Een aparte oorsprong voor het werk is daarom niet nodig.
- **De rest leest zoals main.** Elke andere taak, ook een handmatige taak die niet aan alle drie voldoet, leest de
  lezer met `<Start>`/`<Finish>`, `<EarlyStart>`/`<EarlyFinish>` en de perioden vanaf `<Start>`, met dezelfde code als
  main. Een handmatige taak daarbuiten telt in het importverslag als `manualTasks` (melding
  `msProjectLostManualTasks`, "ingelezen als automatisch gepland"). Gelijkheid met main is aangetoond voor de fixtures
  in `tests/planning/mspdiHandmatigFixtures.ts` (een gestarte automatische taak, een gestarte handmatige taak, werk
  op de dag vóór het anker, ochtendwerk vóór een middaganker, en vijf onvolledige of ongeldige ankerparen): lezen,
  openen, F5, belasting, export en heropenen geven daar de waarden die op main zijn vastgelegd
  (`mspdiHandmatigBase.json`, origin/main 04d50a730). Meer beweert deze ADR niet.
- **Schrijven.** De writer zet `<Manual>1` na `<Name>` en `<ManualStart>`/`<ManualFinish>` (het anker,
  `scheduleStart`/`scheduleFinish`) na `<Start>`/`<Finish>`, voor elke handmatige taak: MS Project leest ze ook bij een
  begonnen taak. Verder schrijft hij alles zoals main.
- **De exportbelofte.** De verliesmelding vóór de export (`detectXerExportLoss`, categorie `manual-scheduling`)
  zwijgt voor MSPDI alleen over een handmatige taak die na heropenen weer handmatig is: niet begonnen (ook geen
  werkelijk werk bij een toewijzing of in de urenverdeling), een geldig ankerpaar, en bij een urenverdeling een
  rekenstart gelijk aan het anker en perioden die de lezer met dezelfde toets (3) aanneemt
  (`mspdiReopensAsManual`). Een begonnen handmatige taak, of een taak waarvan het anker na de laatste F5 verzet is,
  meldt de export als verlies. CSV, P6 XML en XER melden handmatige planning zoals main.
- **Getypte tekst.** MS Project laat bij een handmatige taak tekst toe in begin, einde en duur (`<StartText>`,
  `<FinishText>`, `<DurationText>`). OPS kent daar geen plek voor; bij een gevolgde handmatige taak telt het
  importverslag die als `manualScheduleTexts` (melding `msProjectLostManualScheduleTexts`).
- **Grens.** De verdeling van het werk over de dagen bij een anker midden op een werkdag schrijft de writer zoals main
  dat voor elke taak doet; daar zit een eigen fout in (knownbug 2820), los van handmatige planning.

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
