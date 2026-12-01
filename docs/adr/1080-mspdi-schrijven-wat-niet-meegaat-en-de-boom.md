# MSPDI schrijven: wat niet meegaat, de boom en de start van een contour

`writeMSPDIWithReport` (`mspdiWriter.ts`) schrijft `<LevelingDelay>`, `<Resume>` en `<Stop>` niet, omdat
`readMSPDI` geen van die elementen leest; het importverslag (`scanMspdiImportLoss`) telt `<LevelingDelay>` daarom als
verlies. De taak zelf gaat mee, maar een nivelleervertraging in minuten (`levelingDelayMinutes`) en een hervat- of
stopmoment vallen weg; de writer meldt ze in de console. Zou hij ze wel schrijven, dan zegt de eigen export iets wat
OPS bij het openen van hetzelfde bestand stil weglaat.

## Handmatig gepland (issue #814)

`<Manual>` gaat sinds #814 wel heen en terug. Deze regels gelden daarbij:

- **Het ankerpaar telt alleen heel.** De lezer neemt `<ManualStart>`/`<ManualFinish>` als `scheduleStart`/`scheduleFinish`
  alleen als beide leesbaar zijn en de start niet na het einde ligt (`manualAnchorPair`). Ontbreekt er één, staat er
  `NA` of is het paar omgekeerd, dan gelden `<Start>`/`<Finish>` zoals bij een automatische taak. Eén los anker zou
  de taak na F5 tot een moment laten krimpen, of een einde van vandaag geven.
- **Vastgelegde datums blijven de gewone datums.** `recordedTimes` komt uit `<EarlyStart>`/`<EarlyFinish>` en anders uit
  `<Start>`/`<Finish>`, nooit uit het ankerpaar. Zo blijft het verschil tussen het anker en de opgeslagen datums
  zichtbaar bij openen.
- **De urenverdeling houdt haar eigen oorsprong.** `<TimephasedData>` staat in MS Project op de gewone `<Start>`
  van de taak, die bij een gestarte handmatige taak de werkelijke start is en dus voor het anker kan liggen. De lezer
  rekent de perioden vanaf die `<Start>` om en bewaart die oorsprong als `timephasedStartAnchor` als ze van het anker
  verschilt. De writer schrijft bij een handmatige taak met zo'n oorsprong die oorsprong als `<Start>` en zet de
  `<TimephasedData>` daarop, zodat heen en terug geen werk wegvalt. De solver kijkt bij een handmatige taak niet naar
  `timephasedStartAnchor`, en de resourcebelasting in de app telt de perioden vanaf `earlyStart`, dus op de balk van
  de taak: in de app volgt het werk het anker, in het bestand blijft het op zijn eigen dagen.
- **Getypte tekst gaat niet mee.** MS Project laat bij een handmatige taak tekst toe in begin, einde en duur
  (`<StartText>`, `<FinishText>`, `<DurationText>`, bijvoorbeeld "na de vergunning"). OPS kent daar geen plek voor:
  de lezer neemt de getallen uit het bestand en het importverslag telt elke taak met zulke tekst
  (`manualScheduleTexts`, melding `msProjectLostManualScheduleTexts`). De export schrijft die tekst niet.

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
