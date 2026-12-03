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
(`src/engine/reports/taskCost.ts`). Het bedrag rekent zij niet zelf: arbeidskosten zijn uurtarief maal de uren die
`computeResourceLoad` per toewijzing boekt (dezelfde uren als de kolom *Totaal* van de resourcetabel via
`resourceCostTotals`). Het bedrag van een kostenresource heeft in de app geen eigen verdeling; het rapport spreidt het
gelijkmatig over het werk van de taak.

- **De verdeling ligt op de werkas van de taak, niet op de dagen.** Per toewijzing komt de vorm uit dezelfde bron als de
  belasting, maar vóór die op dagen valt: een contour met haar periodes op de minuut (de onderbrekingen eruit gehaald,
  werk in een onderbreking op de plek van die onderbreking, werk voorbij het einde op het einde), anders de dagslots van
  `assignmentDayUnits` gelijk over de as (`assignmentPlacementSource`: dezelfde keuze als `assignmentPlacementLoad`),
  anders gelijk. Zonder werkblokken (geen uurplanning) zijn de dagslots de as. Daaruit volgt `work`: het aandeel van de
  kosten na elke fractie van het werk. Eerder kwam de vorm uit de belasting per dag; een dag die werk uit twee stukken
  van een contour of curve bevat (bijvoorbeeld na een onderbreking midden op een dag) werd dan gemiddeld, en een
  onderbreking die na de baseline werd toegevoegd verschoof zo de geplande lijn van een voor- of achterbelaste taak.
- Een baseline bewaart geen kosten; de geplande lijn legt de huidige kosten op de baselinedatums.
- Een baseline bewaart ook geen onderbrekingen of werkverdeling, alleen start, einde en duur. Op het baselinevenster leest
  de curve daarom `work` op de verstreken fractie van de werktijd van dat venster op de kalender van de taak: het werk
  loopt gelijk over die werktijd, de kosten volgen de verdeling. Een onderbreking die na de baseline is toegevoegd, of het
  gereedmelden van een taak, verandert de geplande lijn dus niet. De prijs: een onderbreking die al in de baseline zat, is
  op de geplande lijn geen vlak stuk (knownbug 2901).
- Voor de huidige vensters (vroegst, laatst) legt `span` de werkas op de plaatsing van de taak (`placed`: welke fractie
  van het werk na welke fractie van de spanne is gedaan). Een taak die gereed is, plaatst de belasting zonder haar
  onderbrekingen over haar werkelijke spanne; de kostenvorm plaatst haar wél met haar onderbrekingen
  (`shapePlacement`), zodat een bekende pauze ook na het gereedmelden vlak blijft. Het histogram boekt zo'n taak dus
  anders over haar dagen dan de curve (knownbug 2902).
- *Werkelijk* schat de voltooiing in het verleden langs `placed`, van de werkelijke start tot de statusdatum of het
  werkelijke einde. Tijdens een bekende onderbreking stijgt de lijn dus niet, ook niet bij een taak die gereed is, en een
  taak die volgens plan loopt valt op de lijn van haar huidige planning. Zonder plaatsing, of zonder geplaatst werk vóór de
  statusdatum, loopt de voltooiing gelijk over de werktijd van dat venster.
- Een hammock met kosten weegt bij *Kosten* mee, dus telt haar voortgang ook mee voor de melding dat er nog geen
  voortgang is. Bij *Werkdagen* tellen hammocks niet mee.
- *Werkelijk* verdient per taak het deel van de kosten bij haar voltooiing in die vorm, niet de voltooiing maal de
  kosten: een taak die precies volgens plan loopt, valt zo op de geplande lijn.
- Een project zonder kosten tekent geen curve maar geeft een melding; een vlakke lijn op 0 % zou "achter" lijken. De
  meldingen over de grafiek (geen baseline, geen voortgang) vallen dan weg.
- **Negatieve tarieven tellen mee met hun teken** (besluit eigenaar, PR #1501). Het bedrag per toewijzing komt uit
  `workCost` en `fixedCost` in `src/utils/resourceCostTotals.ts`, dezelfde regel waarmee de resourcetabel haar kolom
  *Totaal* rekent; rapport en tabel kunnen zo niet uit elkaar lopen. Per taak splitst `computeTaskCosts` de kosten in
  een positief en een negatief deel (`TaskCost.parts`), elk met een eigen vorm (`work`, `span`, `placed`) op zijn eigen
  grootte. Een vorm op een getekende som is niet bepaald als die som nul is; een deel met één teken loopt altijd van 0
  naar 1. De curve weegt elk deel met zijn getekende bedrag, dus een taak weegt met haar netto kosten, ook als die nul
  of negatief zijn. Een curve kan daardoor boven 100 % komen of dalen; de y-as (`curvePercentTicks`) loopt dan in
  stappen van 25 % mee, en de grafiek (`layoutCurveChart`) kapt niet meer af op 0 en 100 %.
- Is het projecttotaal nul of minder, dan heeft de procentas geen 100 %. Het rapport tekent dan geen curve en geeft een
  eigen melding met dat totaal (`costNotPositiveTotal`), zoals bij een project zonder kosten. Een netto totaal binnen
  1e-9 van de bruto som telt als nul, zodat afronding van +80 en −80 geen deling door bijna nul geeft.
- Met *Werkdagen* blijft de berekening byte-gelijk aan die van vóór deze keuze.
