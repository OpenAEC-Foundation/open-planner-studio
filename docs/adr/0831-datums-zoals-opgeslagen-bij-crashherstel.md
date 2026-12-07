# Datums zoals opgeslagen bij crashherstel

Crashherstel hervat een onderbroken sessie; het heropent geen bestand. Daarom beslist bij herstel de bewaarde
vlag (`RecoveryManifestDoc.datesAsRecorded`, het argument `restoredMode` van `applyRecordedDatesOnLoad` in
`src/state/documentActivation.ts`) en niet de regel van het laadpad, of een beschikbare vastlegging "datums zoals
opgeslagen" weer actief wordt. Een terugleesregel ("geen verschoven taken, dus de modus stond aan") geeft valse treffers: een bewerking
verlaat de modus, en zolang de herberekening nog niet gedraaid is, kan een automatische opslag
de brondatums wegschrijven zonder modus.

## Gevolgen

- Een slapend hersteld document met de modus gaat door dezelfde code als het actieve (`restoredPayload` in
  `src/state/slices/documentSlice.ts`): eerst de berekening, dan de vastlegging. Zo krijgt een taak zonder vastlegging
  haar berekende tijden en telt `shifted` net als bij het actieve document. Eerder werd zo'n document niet doorgerekend
  en kreeg een taak zonder vastlegging met lege vroege slots haar eigen anker (`scheduleStart`/`scheduleFinish`): na
  de wissel toonde de achtergrondtab andere datums dan hetzelfde herstel als actieve tab (review van #1636, punt 3).
  Een slapend document zonder de modus wordt nog steeds niet doorgerekend.
- Mislukt die berekening (een kringverwijzing), dan telt `applyRecordedDatesOnLoad` niets: `shifted` en
  `shiftedTaskIds` blijven weg, zoals bij `recountShiftedAfterLibraryRefresh`, en de melding toont de modus zonder
  aantal. De vastgelegde datums blijven op de taken. Zonder die regel vergeleek de telling de vastlegging met de
  onberekende taken en meldde nul verschuivingen, terwijl F5 een kringverwijzing meldt (review van #1636 ronde 2,
  punt 2). Het actieve en het slapende document gaan hier door dezelfde functie.
- Bij herstel beslist `restoredMode` over de modus, bij openen `entersRecordedModeOnOpen`, beide in
  `applyRecordedDatesOnLoad`. Na een geslaagde berekening gaat een geopend bestand in de modus als de berekening van de
  vastlegging afwijkt. Mislukt de berekening, dan bestaat er geen telling; een bestand dat in de modus werd opgeslagen
  (`ifc-own` of `xer-archive` met `recordedSourceFormat`) komt dan in de modus terug met de vastlegging, zonder telling.
  Andere bronnen vergelijken in dat geval de vastlegging met de gelezen taken, zoals vóór ronde 2. Ronde 2 liet een
  mislukte berekening de modus bij openen overslaan: een IFC in de modus met een XER-bronarchief en een kringverwijzing
  toonde dan de datum uit het IFC-slot in plaats van die uit het archief (review van #1636 ronde 3, punt 2;
  `check-ifc-foreign-opgeslagen-datums.ts`, "een bestand in de modus met een kringverwijzing").
