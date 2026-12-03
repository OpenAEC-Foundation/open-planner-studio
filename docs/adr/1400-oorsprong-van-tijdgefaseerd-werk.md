# De oorsprong van tijdgefaseerd werk

Een contour (`Task.timephasedContours`) bewaart perioden als werkminuten ná een moment op de taakkalender. Tot #814
was dat moment impliciet, en elke gebruiker koos zelf een taakdatum: de lezers maten vanaf `scheduleStart` (`<Start>`,
bij een handmatige taak `<ManualStart>`), de resourcebelasting legde ze vanaf `earlyStart`, wat bij openen met de
vastgelegde datums de `<EarlyStart>` uit het bestand is, en de MSPDI-writer koos per soort taak nog een andere datum.
Dezelfde perioden kwamen zo op verschillende dagen terecht: belasting een dag te laat tot F5, en werk dat na exporteren
en opnieuw openen verschoof of wegviel. Besluit van de eigenaar op PR #840 (issue #814): het werk krijgt één
vastgelegde oorsprong die lezer, belasting en writer allemaal gebruiken.

- **De oorsprong staat op de taak.** `Task.timephasedOrigin` is het moment waarvandaan de perioden van alle contouren
  van die taak tellen. Eén per taak, niet per toewijzing: alle toewijzingen van een taak delen één plaatsing en één
  set splitsingen, en een lezer meet alle perioden van een taak vanaf hetzelfde moment. Zonder contour telt het veld
  niet (`contourOrigin` in `utils/taskDates.ts`), en wie de laatste contour weghaalt, haalt ook de oorsprong weg
  (`setTaskContours`).
- **De lezer legt vast waarvandaan hij mat.** MSPDI meet vanaf het vroegste van `scheduleStart` en het eerste
  vastgelegde werk van de taak, zodat werk vóór `<Start>` niet tot nul wordt afgekapt; P6 XML en MPP meten vanaf
  `scheduleStart`, zoals ze al deden. `attachContours` en de MPP-lezer zetten dat moment als oorsprong. Bij een
  bestand van MS Project zelf is dat `<Start>`: de perioden zijn dan precies die van main.
- **Belasting, contourvenster en writers rekenen vanaf de oorsprong.** `taskLoadPlacement` plaatst een taak met
  oorsprong vanaf dat moment; ligt de oorsprong vóór de vastgelegde start, dan loopt de plaatsing tot het vastgelegde
  einde in plaats van de spanne te verschuiven (`fromOrigin` in `ResourceLoad.ts`), zodat werk niet op één dag
  samenvalt. De dagslotroute (`taskWorkDayIsos`) volgt dezelfde regel. De MSPDI- en de P6 XML-writer schrijven het
  werk vanaf `workOrigin`: de oorsprong, en anders de berekende start (`computedStart`), voor handmatige en
  automatische taken gelijk. De nivelleerder rekent met kandidaatstarts van de balk en laat de oorsprong weg.
- **Een berekening plaatst de taak opnieuw.** F5 (`runCPM`) en elke andere oplossing via `applyCpmResult` wissen de
  oorsprong; daarna telt het werk vanaf `earlyStart`, zoals op main, en schuift het mee als de taak verschuift. Bij
  een handmatige taak is de berekende start het anker, dus dezelfde dag als de oorsprong die de lezer vastlegde; bij
  een automatische taak die MS Project zelf berekende ook. Alleen een taak die de rekenmotor echt verplaatst, krijgt
  haar werk op de nieuwe plek.
- **Openen met vastgelegde datums houdt de oorsprong.** Openen rekent eerst (`prepareLoadedPayload`) en legt daarna
  de vastgelegde datums eroverheen (`applyRecordedDatesOnLoad`); voor elke taak met vastgelegde datums zet
  `keepContourOrigins` de oorsprong uit het bestand terug. Opent het document met de berekende datums, dan geldt die
  berekening en vervalt de oorsprong.
- **De oorsprong gaat mee in IFC, IFCX, herstel, ongedaan maken en project verschuiven.** IFC schrijft haar als
  `Origin` in `OPS_TimephasedContours` (alleen naast een contour), IFCX als taakveld `timephasedOrigin` in profiel
  `1.3.0`: het taakschema krijgt dat veld alleen als een taak een oorsprong draagt, zodat bestaande IFCX-bestanden
  ongewijzigd openen (zoals de Canadese kalenderherkomst, `docs/ifcx-profiel.md`). Herstel en ongedaan maken bewaren
  de hele taak; F5 ongedaan maken zet de oorsprong en de vastgelegde datums terug. Een IFC zonder `Origin`, of een document van vóór dit besluit, heeft geen
  oorsprong en rekent dus vanaf `earlyStart`, precies als main. Project verschuiven verschuift haar mee (`moveProject`).

## Gevolgen

- Openen met vastgelegde datums toont de belasting op de werkdagen uit het bestand, ook als `<EarlyStart>` afwijkt;
  na F5 is de belasting die van main. De bekende afwijking van main (belasting een dag te laat tot F5) is daarmee weg.
- Exporteren, opnieuw openen en weer exporteren geeft dezelfde perioden (begin, einde, soort en werk), voor
  handmatige en automatische taken, in de vastgelegde modus en na F5.
- Een gestarte automatische taak zonder statusdatum krijgt na F5 een kortere berekende spanne dan het werk in het
  bestand; de belasting volgt die balk (gedrag van main, buiten deze oorsprong).
- `check-contour-origin.ts` toetst dit over 96 gevallen (handmatig of automatisch; niet, half of helemaal gestart;
  start om 07:00 of 13:00; aaneen of gesplitst; voor- of achterzwaar; met of zonder afwijkende `<EarlyStart>`). De
  verwachtingen voor automatische taken komen uit een run van `origin/main` (`contourOriginMain.ts`).
