# De duureenheid van een selectie omzetten

Issue #1565, besluit eigenaar 7 december 2026: één actie zet de duureenheid van alle geselecteerde taken tegelijk om
naar dagen of naar uren. Ze staat in het contextmenu van Gantt en takenlijst (*Duureenheid › Dagen/Uren*) en op het
lint (*Planning › Planningswijze › Duur*, met **In dagen** en **In uren**). De store-actie is `setTasksDurationUnit`; de beslissing
per taak staat op één plek, `durationUnitChange` in `src/utils/durationUnitChange.ts`, die ook de keuzelijst
*Duureenheid* in het paneel gebruikt.

## Gevolgen

- **Per taak dezelfde route als de keuzelijst.** Elke taak krijgt de tijdpatch van het paneel
  (`timeWithParsedDuration`) en gaat door `updateTask`, dus door de werkregelbrug, met de werktijd per dag van haar
  eigen kalender. Een selectie is daardoor taak voor taak gelijk aan de keuzelijst per taak; alleen de geschiedenis
  verschilt: de selectie is één stap (`createBatchTransactions`), zoals *Handmatig plannen* (ADR 1390). De actie
  markeert de planning als verouderd en rekent niet zelf, net als de keuzelijst.
- **Een fase zet haar subtaken om** (besluit eigenaar 7 december 2026, PR #1649). Zoals *Voortgang* in het
  contextmenu wordt een fase in de selectie uitgebreid tot alle taken eronder, ook als ze is ingeklapt; beide acties
  gebruiken dezelfde uitbreiding (`leafTaskIdsOf` in `summaryProgress.ts`), zodat ze niet uit elkaar kunnen lopen. Een
  taak die direct én via haar fase geselecteerd is, telt één keer. Zo is Ctrl+A de hele planning, ook met ingeklapte
  fasen. De fase zelf heeft een afgeleide duur en houdt haar eenheid; ze telt niet als overgeslagen.
- **Hammocks en mijlpalen zonder duur worden overgeslagen.** Ze hebben geen eigen duur. Direct geselecteerd tellen ze
  in de melding mee als overgeslagen. Onder een fase volgt de actie de uitbreiding van *Voortgang*: een mijlpaal hoort
  erbij en telt als overgeslagen, een hammock laat de uitbreiding al weg en telt dus niet mee.
- **Een eenheidswissel is geen duurbewerking** (review ronde 1 van PR #1649; de keuzelijst op main had dezelfde fout).
  Onder de werkdagmaat (OPS) is één dag één werkdag van de taakkalender, hoe lang ook; de uren volgen pas uit de
  kalender. `convertTaskDurationUnit` (`src/utils/taskDurationInput.ts`) loopt daarom duur, onderbrekingen en het
  gedane en resterende deel van een lopende taak langs dezelfde kalender, vanaf het begin van de taak (de werkelijke
  start als die er is). De patch draagt zelf voortgang en onderbrekingen, zodat `updateTask` geen duurbewerking ziet:
  die zou het gedane werk tegen de standaarddag van 8 uur waarderen (75 % van een vrijdag van 6 uur werd zo 100 %) en
  een onderbreking voorbij de nieuwe duur weggooien. Past een grens niet, dan weigert de omzetting (niet exact).
  Keuzelijst, tabelcel en selectie gebruiken deze ene functie. Een herberekeningspauze (nivelleren) gaat niet mee; die
  wist elke duurwijziging al.
- **De plek van nu, niet de getoonde.** Onder de werkdagmaat hangt de uitkomst af van de dagen waarop de taak valt. Is
  de planning verouderd en heeft de taak geen werkelijke start, dan kan de getoonde start nog een oude zijn. De
  omzetting rekent dan één keer op een kopie door (`placedStartOf` in `state/currentPlacement.ts`, zoals
  `progressPlannedDates`) en gebruikt de start die F5 zou geven. Niet eerst F5 eisen: elke omzetting maakt de planning
  zelf verouderd, dus dan moest de planner tussen elke twee omzettingen in het paneel opnieuw berekenen, terwijl een
  omzetting de echte duur gelijk laat. Lukt dat doorrekenen niet (een kring), dan weigert de omzetting met de vraag
  eerst te berekenen. Onder P6 en MSP is een dag een vast aantal uren en speelt dit niet.
- **Vast werk blijft in uren en een niet-exacte omzetting blijft staan.** Dezelfde weigeringen als de keuzelijst en de
  tabelcel. De taak blijft onaangeroerd; de melding telt hoeveel taken zo bleven staan. Weigert `updateTask` een taak
  alsnog bij het schrijven, dan telt de melding van de selectie die taak ook mee, met haar naam.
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
