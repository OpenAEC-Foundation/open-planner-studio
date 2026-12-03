# Tabelrapporten: gewicht van de voortgang, vensters in het verleden en wat meetelt

De gewogen voortgang van het voortgangsrapport (`computeProgressReport` in `src/engine/reports/progressReport.ts`)
weegt elke taak met haar huidige duur in werkdagen (`durationDays`), ook als er een baseline is. Alleen de geplande
fractie meet op de baselinedatums.

Een venster dat helemaal vóór de referentiedag ligt, is een terugblik. Look-ahead (`computeLookAhead`) en
resourcetoewijzingen (`computeResourceAssignments`) nemen dan geen achterstallig werk buiten het venster mee, en het voortgangsrapport
spiegelt zo'n aangepaste of projectperiode niet naar voren: *Start in de komende periode* blijft leeg. Alleen een
*Afgelopen*-preset wordt gespiegeld.

## Gevolgen

- Resourcetoewijzingen telt ook hammocks, net als `computeHistogramReport`.
- `computeResourceGanttRows` (`resourceGantt.ts`) koppelt contouren op de recordlijst van een taak zonder
  kostentoewijzingen, maar met records naar een onbekende resource, zoals `contourLookup` en het eigenschappenpaneel (ADR 0311). Met een
  gefilterde lijst kan de terugval voor één toewijzing in `matchContoursToAssignments` anders uitvallen.
- De WBS-samenvatting (`wbsSummary.ts`) neemt de bestaande duur van een verzameltaak over (`scheduleDuration`), en
  behoudt zo dagdelen. Een eigen inclusieve dagtelling maakt van een halve dag een hele.
- De planningsgezondheid (`scheduleHealth.ts`) meldt geen solverfouten die het waarschuwingenpaneel al geeft
  (cyclus, afgekapte leads, hammocks); ze gaat over de kwaliteit van een planning die rekent. Geschonden constraints
  en gemiste deadlines staan er wel in, want die verklaren negatieve speling.

## Voortgangscurve naar kosten (#1295)

Met *Weging: Kosten* weegt de voortgangscurve (`computeProgressCurve`) elke taak met haar kosten uit `computeTaskCosts`
(`src/engine/reports/taskCost.ts`). Die rekent niet zelf: arbeidskosten zijn uurtarief maal de uren die
`computeResourceLoad` per toewijzing boekt (dezelfde uren als de kolom *Totaal* van de resourcetabel via
`resourceCostTotals`), en hun verdeling over de dagen volgt de dagbelasting van die toewijzing, dus ook een contour of
curve. Het bedrag van een kostenresource heeft in de app geen eigen verdeling; het rapport spreidt het gelijkmatig over de
taak. Per taak wordt dat een cumulatieve vorm over haar werkdagen, elke dag zo breed als haar deel van de werktijd van de
taak (een halve dag telt half), die de curve leest op de verstreken fractie van het
venster (baseline, vroegst, laatst, werkelijk). Zo komt een contour ook op de baselinedatums terecht.

- De vorm heeft een punt per dag; binnen een dag loopt hij recht. Een contour die midden op een dag stopt, telt op die dag
  dus naar rato van de tijd.
- Een baseline bewaart geen kosten; de geplande lijn legt de huidige kosten op de baselinedatums.
- Een baseline bewaart ook geen onderbrekingen of werkverdeling, alleen start, einde en duur. Op het baselinevenster leest
  de curve daarom de kostenvorm over het werk (`work`), gelijk over de werktijd van dat venster op de kalender van de
  taak. De vorm over de spanne (`span`, met de onderbrekingen van de huidige plaatsing) geldt alleen voor de huidige
  vensters (vroegst, laatst). Anders verschuift een onderbreking die na de baseline is toegevoegd, of het gereedmelden van
  een taak, de geplande lijn terwijl de baseline gelijk bleef. De prijs: een onderbreking die al in de baseline zat, is
  op de geplande lijn geen vlak stuk (knownbug 2901).
- *Werkelijk* schat de voltooiing in het verleden langs de huidige plaatsing van de taak (`placed`: het geplaatste werk
  over de spanne), van de werkelijke start tot de statusdatum of het werkelijke einde. Tijdens een bekende onderbreking
  stijgt de lijn dus niet, en een taak die volgens plan loopt valt op de lijn van haar huidige planning. Zonder plaatsing,
  of zonder geplaatst werk vóór de statusdatum, loopt de voltooiing gelijk over de werktijd van dat venster.
- Een hammock met kosten weegt bij *Kosten* mee, dus telt haar voortgang ook mee voor de melding dat er nog geen
  voortgang is. Bij *Werkdagen* tellen hammocks niet mee.
- *Werkelijk* verdient per taak het deel van de kosten bij haar voltooiing in die vorm, niet de voltooiing maal de
  kosten: een taak die precies volgens plan loopt, valt zo op de geplande lijn.
- Een project zonder kosten tekent geen curve maar geeft een melding; een vlakke lijn op 0 % zou "achter" lijken.
- Met *Werkdagen* blijft de berekening byte-gelijk aan die van vóór deze keuze.
