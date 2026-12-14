# Tabelrapporten: gewicht van de voortgang, vensters in het verleden en wat meetelt

De gewogen voortgang van het voortgangsrapport (`computeProgressReport` in `src/engine/reports/progressReport.ts`)
weegt elke taak met haar huidige duur in werkdagen (`durationWeightDays`), ook als er een baseline is. De geplande
fractie meet alleen in het venster van de baseline (`elapsedWorkFraction`): de werkminuten van de taakkalender die op de
statusdatum verstreken zijn, gedeeld door de werkminuten van dat hele venster, ook binnen een dag en op een kalender zonder
eigen werkblokken. Werkminuten, geen werkdagen: met maandag 8 uur en dinsdag 4 uur staat een taak van 12 uur op maandag
16:00 op 66,7 %, niet op de helft. Een statusdatum zonder tijd telt als het einde van die dag. Een taak in verstreken tijd telt
klokminuten: van 12:05 tot 12:25 over een lunchpauze staat ze om 12:15 op de helft. Heeft het venster geen werktijd op de
taakkalender (de taak kreeg een kalender die buiten haar baselinevenster werkt), dan telt ook zij klokminuten over het
venster: een open venster krijgt nooit 100 %. De huidige duur is alleen het
gewicht; een ingekorte taak verschuift haar geplande fractie dus niet.

Dat gewicht is exact (besluit eigenaar 2026-12-08, voor elk rekenprofiel): de minuten van de taak gedeeld door de minuten
per werkdag van haar kalender, niet afgerond. Een taak in verstreken tijd telt haar klokminuten (24 uur per verstreken
dag, de omrekening van de planner, `elapsedMinutesOf`), in welke eenheid ze ook is ingevoerd. Hetzelfde gewicht
(`taskWeightDays` in `summaryProgress.ts`) geldt voor de voortgang van een fase, de WBS-samenvatting, de voortgangscurve
naar werkdagen en de tellingen die een taak met duur nul overslaan (*Ontbrekende resource* en DCMA-punt 10). De fase
bewaart de onafgeronde verhouding, ook in IFC; een fase op 99,95 % is dus niet klaar. Afronden doet alleen de weergave.
De duurkolom van de WBS-samenvatting toont bij een activiteit haar gemeten duur (`duration`, bijvoorbeeld *1h*) en
alleen bij een WBS-element het getal `durationDays`; de lange-duurtoets van de planningsgezondheid vergelijkt
`durationDays`, het getal dat zij toont (de werkduur op een tiende dag, zonder de klokomrekening). Met afgeronde
gewichten woog een taak van twintig minuten op een dag van acht uur nul, en stond een fase met zo'n taak klaar naast een
dag werk op 0 % in plaats van 4 %.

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

- **De huidige curve is de geboekte belasting** (reviewronde 6). Per toewijzing verdeelt `computeTaskCosts` het
  bedrag over de dagen naar de eenheden die `computeResourceLoad` die dag boekt, dezelfde dagbelasting als het
  histogram en de resourcetabel. Binnen een dag loopt het bedrag gelijk over de werktijd die de plaatsing van de taak
  die dag gebruikt: `workPlacement` geeft elk stuk werk (`PlacementRange`) nu ook zijn absolute begin en einde (`at`,
  `until`), en de kostenverdeling knipt dat op de werkblokken van de dag. Een taak heeft zo één verdeling in absolute
  tijd (`TaskCost.cost`: punten met het opgetelde bedrag, lineair ertussen). De curve leest die rechtstreeks; er is geen
  eigen vorm meer uit contour, onderbrekingen of dagslots. Eerdere rondes bouwden die vorm na (eerst uit de dagbelasting,
  daarna op een werkas) en liepen steeds anders uit elkaar met wat de resourceweergave boekt.
- **Een baseline bewaart haar kostenverdeling** (besluit eigenaar, reviewronde 6). `saveBaseline` rekent dezelfde
  verdeling en zet haar per taak op de baselinerij (`BaselineTask.costCurve`: `from`, een moment op de minuut, en
  `points`, een platte lijst van afwisselend minuten na `from` en opgeteld bedrag, afgerond op 0,001 minuut en 0,0001; plat omdat de opslagworker per waarde telt, en paren bij 200 taken met kosten de
  schrijfinvoer verdubbelden). De geplande lijn leest die
  punten; een later gewijzigde contour, onderbreking, gereedmelding of tarief verandert haar niet. Eerder bouwde de curve
  de geplande verdeling op de baselinedatums na uit de huidige contour en onderbrekingen; een baseline bewaarde die niet,
  en geen interpolatieregel kon ze terughalen: een taak met 12 en 4 uur stond na een pauze van vier uur op maandag
  14:00 op 120 in plaats van 90. Dat geval staat letterlijk in `check-progress-curve-cost.ts` (blok *Reviewronde 6*),
  met de lus over contouren en onderbrekingen: op elk moment blijft het geplande bedrag gelijk na een onderbreking en na
  gereedmelden.
- Een bewaarde baseline is exact: een taak die er niet in staat, telt op de geplande lijn niet mee, en een rij zonder
  verdeling had toen geen kostenboekingen. Hieven de boekingen van een taak elkaar tot nul op, dan bewaart de rij een
  verdeling van nullen (reviewronde 9), zodat de baseline niet als oude baseline geldt. 100 % blijft het huidige totaal; zijn de kosten sindsdien veranderd, dan eindigt de
  geplande lijn boven of onder 100 %.
- **Zonder bewaarde verdeling is gepland een schatting.** Heeft geen enkele rij van de baseline een verdeling
  (`baselineHasCosts`: een baseline van vóór deze wijziging, uit MSPDI, P6 of MPP, of van een project zonder kosten), dan
  spreidt de curve per taak met een baselinerij de huidige kosten gelijk over de werktijd tussen de bewaarde start en
  het bewaarde einde, in de werkmaat van de taak (uren bij een taak in uren, werkdagen bij *Duur in werkdagen*); een
  mijlpaal telt haar bedrag op het bewaarde moment (`plannedEstimate`). Legenda (*Gepland (baseline, schatting)*) en voetnoot zeggen dat, in browser en PDF.
- De verdeling reist mee: IFC in de JSON van `OPS_Baselines` (een onleesbare `costCurve` leest zonder), IFCX als
  optioneel veld van de baselinerij (`BASELINE_TASK_KEYS_CARRIED`) in profiel `1.3.0`; zonder verdeling blijven
  profiel en schema van vóór #1295 en schrijft IFCX dezelfde bytes, zodat bestaande bestanden ongewijzigd lezen
  (`docs/ifcx-profiel.md`). Document, undo en herstel als deel van `baselines`.
  Project verschuiven met baselines schuift `from` mee met de baselinedatums (`shiftBaseline`).
- *Werkelijk* is een schatting uit het ingevoerde % gereed, en heet zo in legenda en kerncijfer. Een voltooiing verdient
  het bedrag dat de verdeling heeft op het moment dat het geboekte werk van de taak die fractie bereikt (`costByWork`:
  `TaskCost.done` is de fractie van het geboekte werk in de tijd). In het verleden loopt die voltooiing langs het geboekte
  werk tot de statusdatum of het werkelijke einde; zonder geboekt werk vóór dat moment gelijk over de werktijd van het
  venster. Een taak die gereed is, valt zo op haar huidige curve.
- De doelband legt de huidige verdeling op het venster van de laatste data, op dezelfde fractie van de werktijd als in
  het venster van de vroegste data.
- Een taak die gereed is, plaatst de belasting zonder haar onderbrekingen over haar werkelijke spanne, en boekt dan meer
  uren (knownbug 2902); de huidige curve volgt die belasting. De splitsbewerker haalt een contour nog per dagslot door
  (knownbug 2903); dat raakt de huidige curve en de resourcetabel, niet meer een bewaarde baseline.
- Een hammock met kosten weegt bij *Kosten* mee, dus telt haar voortgang ook mee voor de melding dat er nog geen
  voortgang is. Bij *Werkdagen* tellen hammocks niet mee.
- Een project zonder kosten tekent geen curve maar geeft een melding; een vlakke lijn op 0 % zou "achter" lijken. De
  meldingen over de grafiek (geen baseline, geen voortgang) vallen dan weg.
- **Negatieve tarieven tellen mee met hun teken** (besluit eigenaar, PR #1501). Het bedrag per toewijzing komt uit
  `workCost` en `fixedCost` in `src/utils/resourceCostTotals.ts`, dezelfde regel waarmee de resourcetabel haar kolom
  *Totaal* rekent; rapport en tabel kunnen zo niet uit elkaar lopen. De verdeling van een taak telt de bedragen met hun
  teken op; zij kan dalen. Een taak weegt met haar netto kosten, ook als die nul of negatief zijn; `TaskCost.gross` en
  `hasCredit` geven de som zonder teken en of er een creditbedrag in zit. Een curve kan daardoor boven 100 % komen of dalen; de y-as (`curvePercentTicks`) loopt dan mee, en
  de grafiek (`layoutCurveChart`) kapt niet af op 0 en 100 %. De as heeft hoogstens twaalf strepen: de stap is de
  kleinste van 25, 50, 100, 250, 500, 1000, … % waarmee dat lukt. Een gewone curve houdt 0 tot 100 % in stappen van 25.
  Met een vaste stap van 25 gaf een curve tot 10.000.000 % 400.001 strepen en liep de grafiek vast.
- Is het projecttotaal nul of minder, dan is er geen bruikbare 100 %. Het rapport tekent dan geen curve en geeft een
  eigen melding met dat totaal (`costNotPositiveTotal`), zoals bij een project zonder kosten. Ligt een positief totaal
  binnen de rekenafronding (hoogstens een miljardste van de bruto som, de som van de bedragen zonder teken), dan is het
  te dicht bij nul om te tekenen: het rapport tekent geen curve en noemt het berekende totaal in een eigen melding
  (`costNearZeroTotal`), in plaats van het als nul te tonen. Een klein positief totaal is wel een bruikbare
  100 %: heffen de bedragen elkaar evenredig op (twee toewijzingen op dezelfde taak tegen 1.250 en −1.249,9875), dan is
  de curve een gewone curve van 0 tot 100 %; anders kan zij ver boven 100 % komen, en dan houdt de begrensde as de
  grafiek leesbaar. Een eerdere drempel op 1 % van de bruto som verborg zo een geldige curve en het kerncijfer
  *Verdiende kosten*; die drempel is weg.
- **Met creditbedragen is de doelband twee kostenscenario's.** De band loopt van de curve met elke taak op haar vroegste
  data tot die met elke taak op haar laatste data. Zonder negatieve bedragen ligt elke haalbare planning daartussen;
  met een creditbedrag niet meer: een creditering die vroeg valt terwijl het werk laat valt, geeft een curve onder de
  band zonder dat iets te laat is. Het resultaat zegt dan `hasCredits`; de legenda noemt de band twee kostenscenario's
  en een voetnoot onder de grafiek zegt dat *Werkelijk* onder de band dan niet per se vertraging betekent.
- In de PDF lopen meldingen en voetnoten over zoveel regels als nodig (`wrapText` in `textFit.ts`, gemeten in de letter
  van het rapport; een woord dat alleen al te breed is, zoals Chinese tekst zonder spaties, breekt per teken). Eerder
  kapte `ellipsize` een lange melding af op één regel, ook de uitleg bij de doelband.
- Met *Werkdagen* blijft de berekening byte-gelijk aan die van vóór deze keuze.
