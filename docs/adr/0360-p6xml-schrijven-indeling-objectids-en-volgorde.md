# P6 XML schrijven: de indeling, de ObjectId's en de volgorde van de WBS

`writeP6XMLWithReport` schrijft de indeling van echte P6 XML, die de lezer naast de oudere platte vorm leest (ADR
0261): de globale objecten (UDF-typen, het notitieonderwerp, kalenders, curves, resources, tarieven en het project)
direct onder `<APIBusinessObjects>`, en de objecten van het project (WBS, activiteiten, toewijzingen, notities,
relaties en `<ScheduleOptions>`) binnen `<Project>` (`check-p6xml-writer-p6.ts` (1)). De volgorde van de kinderen
komt uit `p6xmlSchemaOrder.ts` (`renderP6XmlWithReport`), dus het bestand groepeert de objecten per elementsoort;
toets (5) controleert de volgorde binnen een `<Activity>`. De lengtegrenzen komen uit hetzelfde bestand (toets (8)).

## Gevolgen

- De taken krijgen hun `ObjectId` uit één teller (`taskObjMap`), in de volgorde van de takenlijst vóór
  `flattenOrder`, voor WBS-elementen en activiteiten samen, zodat een WBS en een activiteit nooit hetzelfde nummer
  hebben. Resources, relaties, toewijzingen, notities, tarieven en curves hebben elk een eigen teller vanaf 1; de
  kalenders krijgen de nummering van `exportCalendarLayout`, met de projectkalender op 1 (ADR 0326). Het project heeft
  `ObjectId` 1. Een WBS, activiteit, toewijzing, notitie en `<ScheduleOptions>` verwijzen ernaar met
  `ProjectObjectId` 1, een relatie met `PredecessorProjectObjectId` en `SuccessorProjectObjectId` 1. Een
  `<ActivityNote>` staat binnen het project en verwijst naar het globale `<NotebookTopic>`.
- De writer zet de taken eerst in boomvolgorde (`flattenOrder`): een ouder vóór zijn kinderen, broers in de volgorde
  van de weergave, omdat de volgorde in de store niets zegt over de weergave. `SequenceNumber` van een WBS is zijn
  plaats in die hele afgevlakte lijst, bladtaken meegeteld. De lezer sorteert zijn WBS-lijst op `SequenceNumber` waar
  twee WBS-taken allebei een nummer hebben; `childIds` volgt bij het koppelen de volgorde in het XML (ADR 0261,
  knownbug 2305). MPXJ sorteert WBS-broers ook op `SequenceNumber` (`WbsRowComparatorPMXML`).
- Een taak waarvoor `isSummaryTask` waar is, wordt een `<WBS>`: een taak met kinderen, of een taak met `isSummary`
  zonder kinderen. Die vlag zetten de XER-lezer (`xerReader.ts`) en de P6 XML-lezer (`p6xmlReader.ts`) op elke
  WBS-rij, dus een lege WBS blijft bij de volgende export een `<WBS>`. Een bestand met één project en alleen WBS (de
  export na het wissen van de laatste activiteit) opent daarom ook weer; het raster maakt van zo'n lege WBS geen
  mijlpaal (`check-p6xml-lege-wbs.ts`). Alleen een taak waarvoor
  `isLeafTask` waar is, wordt een `<Activity>`. Toets 8h zet `isSummary` zelf en bewijst alleen dat de writer een taak
  met die vlag en zonder kinderen als `<WBS>` schrijft. Wat er gebeurt met een relatie of toewijzing van een
  samenvattingstaak: knownbug 2339 en 2340.
- Het `Id` van een activiteit is haar `wbsCode`, anders haar id. `renderP6XmlWithReport` kort het in tot
  `P6_ID_MAX_LENGTH` en maakt alleen een ingekorte waarde uniek (8j); twee gelijke korte codes blijven gelijk
  (knownbug 2341).
- De beschrijving van een activiteit gaat als `<ActivityNote>` onder een eigen `<NotebookTopic>` met de naam
  `OPS_DESCRIPTION_TOPIC_NAME`, en niet als `<Description>` op de activiteit (`check-p6xml-writer-p6.ts` 4e en 6g; de
  lezer: ADR 0260). Het onderwerp staat er alleen als minstens één activiteit een beschrijving heeft. Het P6
  XML-schema kent geen beschrijvingsveld op een activiteit (`ActivityType`). De beschrijving
  van een samenvattingstaak gaat niet mee (ADR 0367).
