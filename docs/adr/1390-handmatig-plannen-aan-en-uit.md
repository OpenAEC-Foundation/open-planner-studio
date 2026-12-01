# Handmatig plannen aan- en uitzetten

De planner zet een taak of een selectie op handmatig of automatisch (#814, besluit eigenaar 30 november 2026). De
overgang staat op één plek, `src/engine/manualSchedulingTransition.ts`, en elke route gebruikt haar: de store
(`updateTask` en `setTasksManuallyScheduled`), de rastercel `task.manuallyScheduled` en het paneel. Wat de solver met
een handmatige taak doet, staat in ADR 0024.

- **Aanzetten legt de huidige plek vast.** `manualSchedulingPatch` kopieert de berekende start en het einde
  (`computedStart`/`computedFinish`, dus de vroege datums van de laatste berekening) naar `scheduleStart` en
  `scheduleFinish`. De solver houdt die rauw aan, dus de balk blijft na F5 waar hij stond. Zonder die kopie zou de
  taak terugspringen naar haar oude planningsanker, dat bij een opvolger vaak de projectstart is.
- **Uitzetten haalt alleen de vlag weg.** De start blijft het anker, de duur bepaalt het einde, en na F5 tellen
  relaties, constraints en kalender weer. Er is geen opgeslagen "vorige automatische stand" om naar terug te gaan.
- **Geen handmatige samenvattingstaak of hammock.** De solver kent ze wel (een ingelezen handmatige fase houdt haar
  datums, ADR 0750), maar dan volgt haar voortgang de subtaken niet meer en tellen haar relaties niet als logica; bij
  een hammock gaat de hammocktak van de solver vóór de handmatige. Aanzetten weigert daarom, met een melding per
  reden (`manualSchedulingRefusalNotices`) of een alleen-lezen cel met de reden. Uitzetten mag altijd, ook op een
  ingelezen handmatige fase.
- **Een selectie is één stap.** `setTasksManuallyScheduled` laat elke taak door `updateTask` lopen, in één
  batchtransactie (`createBatchTransactions`); zo is de extensie-API, die `updateTask` aanroept, dezelfde route.
- **In de Gantt rechte haken.** Een handmatige bladtaak krijgt aan beide uiteinden een rechte haak in de tekstkleur,
  iets buiten de balk (`paintManualBrackets` in `barPaint.ts`), op het scherm en op de afdruk. Een eigen kleur of
  textuur zou botsen met de balkkleurmodi en de trace-tint (ADR 0133); de haken laten de balk zelf ongemoeid. Op de
  afdruk met een tijdvak staat een haak alleen aan een uiteinde dat binnen het venster valt.
