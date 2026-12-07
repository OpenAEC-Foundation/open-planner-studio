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
