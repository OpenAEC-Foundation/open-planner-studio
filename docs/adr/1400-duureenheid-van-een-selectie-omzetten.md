# De duureenheid van een selectie omzetten

Issue #1565, besluit eigenaar 7 december 2026: één actie zet de duureenheid van alle geselecteerde taken tegelijk om
naar dagen of naar uren. Ze staat in het contextmenu van Gantt en takenlijst (*Duureenheid › Dagen/Uren*) en op het
lint (*Planning › Planningswijze › Duur*, met **In dagen** en **In uren**). De store-actie is `setTasksDurationUnit`; de beslissing
per taak staat op één plek, `durationUnitChange` in `src/utils/durationUnitChange.ts`, die ook de keuzelijst
*Duureenheid* in het paneel gebruikt.

## Gevolgen

- **Eén omzetting voor elke ingang.** Lint, contextmenu en de keuzelijst in het paneel gaan door
  `setTasksDurationUnit`; tabelcel en *Taak bewerken* door dezelfde schrijfstap (`applyTaskUnitConversion` in
  `src/utils/durationUnitChange.ts`). De tabelcel past de rij in haar eigen volgorde toe, met de omzetting als eigen
  stap: een duursoort links van de eenheid geldt dus al voor de omzetting, en de omzetting loopt niet door de
  duurbewerking van de rest van de rij. Een einde in zo'n rij telt vanaf het begin dat de hele rij geeft
  (`rowFinishAnchor`), ook als de eenheid tussen begin en einde staat. *Taak bewerken* toont de omzetting in het concept, met de kalender en de stand
  van het concept, en slaat precies die omzetting op, vóór de overige velden. Alleen een duur die de planner zelf
  intypt is een duurbewerking en wordt als zodanig getoetst. De selectie is één stap in de geschiedenis (één mutatie).
  De actie markeert de planning als verouderd en rekent niet zelf.
- **De plaatsing alleen als een omzetting erom vraagt.** `placementOf` bouwt zijn index pas bij de eerste vraag. Een
  rastertransactie deelt één opzoeking over haar rijen zolang geen rij de planning verschuift (een eenheidswissel
  verschuift niets), zodat een plakactie zonder eenheid er niets voor betaalt en één met veel eenheden hooguit één
  keer doorrekent.
- **Een fase zet haar subtaken om** (besluit eigenaar 7 december 2026, PR #1649). Zoals *Voortgang* in het
  contextmenu wordt een fase in de selectie uitgebreid tot alle taken eronder, ook als ze is ingeklapt; beide acties
  gebruiken dezelfde uitbreiding (`leafTaskIdsOf` in `summaryProgress.ts`), zodat ze niet uit elkaar kunnen lopen. Een
  taak die direct én via haar fase geselecteerd is, telt één keer. Zo is Ctrl+A de hele planning, ook met ingeklapte
  fasen. De fase zelf heeft een afgeleide duur en houdt haar eenheid; ze telt niet als overgeslagen.
- **Hammocks en mijlpalen zonder duur worden overgeslagen.** Ze hebben geen eigen duur. Direct geselecteerd tellen ze
  in de melding mee als overgeslagen. Onder een fase volgt de actie de uitbreiding van *Voortgang*: een mijlpaal hoort
  erbij en telt als overgeslagen, een hammock laat de uitbreiding al weg en telt dus niet mee.
- **Een eenheidswissel is geen duurbewerking** (review ronde 1 en 2 van PR #1649; de keuzelijst op main had dezelfde
  fout). Onder de werkdagmaat (OPS) is één dag één werkdag van de taakkalender, hoe lang ook; de uren volgen pas uit de
  kalender. `convertTaskDurationUnit` (`src/utils/taskDurationInput.ts`) drukt dezelfde plaatsing uit in de andere
  eenheid: onder een vaste dag (P6, MSP, kalendertijd) met een vast aantal minuten per dag, ook voor de rest; onder de
  werkdagmaat het gedane deel gemeten vanaf de werkelijke start, het restwerk vanaf het punt waar de solver het hervat
  (`remainingStartByTaskId`, anders terug vanaf het einde), en elke grens op de as (duur, onderbrekingen,
  contourperiodes) langs dezelfde kalenderkaart. Het einde blijft zo gelijk. Past een grens niet, dan weigert de
  omzetting (niet exact). De schrijfstap zet alleen die uitkomst en slaat de regels van een duurbewerking over: geen
  herwaardering van het gedane werk tegen de standaarddag (75 % van een vrijdag van 6 uur werd zo 100 %), geen
  herschaling van onderbrekingen of contour, en geen werkregelbrug. Wie hoeveel uur werkt verandert niet: het werk van
  de toewijzingen en van elke contourperiode blijft gelijk. Een herberekeningspauze (nivelleren) gaat niet mee; die
  wist elke duurwijziging al.
- **De plek van nu, niet de getoonde.** Onder de werkdagmaat hangt de uitkomst af van de dagen waarop de taak valt. Is
  de planning verouderd, dan kan de getoonde plek nog een oude zijn. De
  omzetting rekent dan één keer op een kopie door (`placementOf` in `state/currentPlacement.ts`, zoals
  `progressPlannedDates`) en gebruikt de plaatsing die F5 zou geven: begin, einde en hervatpunt. Niet eerst F5 eisen: elke omzetting maakt de planning
  zelf verouderd, dus dan moest de planner tussen elke twee omzettingen in het paneel opnieuw berekenen, terwijl een
  omzetting de echte duur gelijk laat. Lukt dat doorrekenen niet (een kring), dan weigert de omzetting met de vraag
  eerst te berekenen. Onder P6 en MSP is een dag een vast aantal uren en speelt dit niet.
- **Vast werk blijft in uren en een niet-exacte omzetting blijft staan.** Dezelfde weigeringen als de keuzelijst en de
  tabelcel. De taak blijft onaangeroerd; de melding telt hoeveel taken zo bleven staan, met hun namen.
- **Wanneer er een melding komt.** Eén omgezette taak zonder iets over te slaan meldt niets, zoals de keuzelijst. Meer
  taken geven een informatiemelding met het aantal; wat overgeslagen is staat als regels eronder. Is er niets omgezet
  terwijl iets overgeslagen is, dan is het een weigering (`refusalNotice`). Een taak die al de gevraagde eenheid had,
  telt niet mee.
- **Een keuzelijst in de stapel van Planningswijze, geen eigen groep.** Een eigen groep met twee knoppen maakte het
  tabblad Planning bij 900 tot 1000 px zo breed dat de knoppen van de eerste groep (Bereken) mini werden
  (`ribbon-status-date-time.spec.ts`). Als derde item in de stapel van *Planningswijze* kost *Duur* geen breedte, en
  de eenheid hoort bij de manier waarop een taak gepland wordt.
- **Geen selectie, geen actie; verder de selectie zoals ze is.** De lintknop *Duur* staat uit met de uitleg dat je eerst
  taken selecteert. Lint en contextmenu werken op dezelfde selectie: het contextmenu op de selectie als de aangeklikte
  taak erin zit, anders op die ene taak (`contextMenuOutlineScope`), het lint op de selectie. Geselecteerde taken die een
  filter of een ingeklapte fase verbergt, gaan mee, zoals bij de andere bewerkingen in het contextmenu; de melding telt
  ze. Zo zet de actie nooit stil het hele project om, en lint en menu zijn het altijd eens.
- **Ook zonder *Gemengde dag/uur-planning toestaan*.** Die instelling verbergt alleen de keuzelijst in het paneel. Een
  hele planning naar één eenheid omzetten maakt haar juist niet gemengd, dus de actie blijft beschikbaar.
