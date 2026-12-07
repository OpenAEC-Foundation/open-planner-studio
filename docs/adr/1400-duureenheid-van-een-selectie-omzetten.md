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
- **Vast werk blijft in uren en een niet-exacte omzetting blijft staan.** Dezelfde weigeringen als de keuzelijst en de
  tabelcel. De taak blijft onaangeroerd; de melding telt hoeveel taken zo bleven staan.
- **Wanneer er een melding komt.** Eén omgezette taak zonder iets over te slaan meldt niets, zoals de keuzelijst. Meer
  taken geven een informatiemelding met het aantal; wat overgeslagen is staat als regels eronder. Is er niets omgezet
  terwijl iets overgeslagen is, dan is het een weigering (`refusalNotice`). Een taak die al de gevraagde eenheid had,
  telt niet mee.
- **Een keuzelijst in de stapel van Planningswijze, geen eigen groep.** Een eigen groep met twee knoppen maakte het
  tabblad Planning bij 900 tot 1000 px zo breed dat de knoppen van de eerste groep (Bereken) mini werden
  (`ribbon-status-date-time.spec.ts`). Als derde item in de stapel van *Planningswijze* kost *Duur* geen breedte, en
  de eenheid hoort bij de manier waarop een taak gepland wordt.
- **Geen selectie, geen actie.** De lintknop *Duur* staat uit met de uitleg dat je eerst taken selecteert; het contextmenu
  werkt op de selectie als de aangeklikte taak erin zit, anders op die ene taak (`contextMenuOutlineScope`). Zo zet de
  actie nooit stil het hele project om.
- **Ook zonder *Gemengde dag/uur-planning toestaan*.** Die instelling verbergt alleen de keuzelijst in het paneel. Een
  hele planning naar één eenheid omzetten maakt haar juist niet gemengd, dus de actie blijft beschikbaar.
