# MSPDI schrijven: wat niet meegaat, de boom en de start van een contour

`writeMSPDIWithReport` (`mspdiWriter.ts`) schrijft `<LevelingDelay>`, `<Resume>` en `<Stop>` niet, omdat
`readMSPDI` geen van die elementen leest; het importverslag (`scanMspdiImportLoss`) telt `<LevelingDelay>` daarom als
verlies. De taak zelf gaat mee, maar een nivelleervertraging in minuten (`levelingDelayMinutes`) en een hervat- of
stopmoment vallen weg; de writer meldt ze in de console. Zou hij ze wel schrijven, dan zegt de eigen export iets wat
OPS bij het openen van hetzelfde bestand stil weglaat.

## Handmatig gepland (issue #814)

`<Manual>` gaat sinds #814 wel heen en terug. Deze regels gelden daarbij:

- **Het ankerpaar telt alleen heel.** De lezer neemt `<ManualStart>`/`<ManualFinish>` als `scheduleStart`/`scheduleFinish`
  alleen als beide een bestaande datum en tijd zijn (geen 30 februari, geen uur 25; gecontroleerd op de tekst zelf,
  vóór JavaScript er een andere datum van maakt) en de start niet na het einde ligt, vergeleken tot op de seconde
  vóór de omrekening naar minuten (`manualAnchorPair`). Ontbreekt
  er één, staat er `NA`, is er één onmogelijk of is het paar omgekeerd, dan gelden `<Start>`/`<Finish>` zoals bij een
  automatische taak. Eén los anker zou de taak na F5 tot een moment laten krimpen, of een einde van vandaag geven.
- **De export volgt de MSPDI-volgorde.** `<ManualStart>`/`<ManualFinish>` staan na `<Start>`/`<Finish>`, zoals in
  het MSPDI-schema en in de exports van MS Project zelf.
- **Vastgelegde datums blijven de gewone datums.** `recordedTimes` komt uit `<EarlyStart>`/`<EarlyFinish>` en anders uit
  `<Start>`/`<Finish>`, nooit uit het ankerpaar. Zo blijft het verschil tussen het anker en de opgeslagen datums
  zichtbaar bij openen.
- **De urenverdeling telt vanaf één oorsprong.** De lezer meet de `<TimephasedData>` van een handmatige taak vanaf
  `<ManualStart>` en legt dat moment vast als oorsprong van het werk (`timephasedOrigin`, ADR 1400); de belasting en
  de writer rekenen vanaf dezelfde oorsprong, en na F5 vanaf de berekende start, die bij een handmatige taak het anker
  is. `<Start>` blijft de getoonde start (de werkelijke start als die er is). Zo blijven alle perioden op hun dag, ook
  na het verschuiven van de werkelijke start. Een automatische taak volgt dezelfde regel.
- **Werk vóór het anker: de taak opent zoals op main.** MS Project houdt `<Start>` gelijk aan `<ManualStart>` en
  verschuift de perioden als de taak verschuift; in de 83 echte MSPDI-bestanden van de corpus (1.151 handmatige
  taken) wijkt geen enkele af. Staat er bij een handmatige taak toch vastgelegd werk (werkelijk of resterend, bij welke
  toewijzing ook) vóór het geldige `<ManualStart>`, vergeleken op de volledige tijd (dus ook werk van 07:00 tot 12:00
  bij een `<ManualStart>` om 13:00 op dezelfde dag), dan negeert de lezer het ankerpaar en leest hij de taak precies
  als main: automatisch gepland, met `<Start>`/`<Finish>` en de perioden vanaf `<Start>`. Zo blijven de perioden heen
  en terug byte voor byte die van main; een handmatige taak met haar perioden vanaf het anker zou het werk vóór het
  anker verschuiven of weggooien. Het importverslag telt zulke taken (`manualDatesIgnored`, melding
  `msProjectIgnoredManualDates`). Besluit van de eigenaar, 1 december 2026; het vervangt de eerdere regel die de eerste
  periode als oorsprong nam en het werk onder de balk boekte. De oorsprong van ADR 1400 verandert dat niet: F5 plaatst
  een handmatige taak op haar anker en het werk telt dan vanaf het anker, dus werk vóór het anker zou na F5 alsnog
  verschuiven.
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
- De `<TimephasedData>` van een toewijzing met contour ankert op de oorsprong van het werk (`workOrigin`: de
  vastgelegde oorsprong, anders de rekenstart `computedStart`; ADR 1400), voor handmatige en automatische taken gelijk,
  niet op de getoonde `<Start>` (`shownStart`, de werkelijke start van een gestarte taak). Zo vallen de werkdagen op
  dezelfde dagen als in de eigen resourcebelasting (`taskLoadPlacement` en `taskWorkDayIsos` in `ResourceLoad.ts`) en
  als in de P6 XML-writer (ADR 0365).
