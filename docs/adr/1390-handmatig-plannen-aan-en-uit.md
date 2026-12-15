# Handmatig plannen aan- en uitzetten

De planner zet een taak of een selectie op handmatig of automatisch (#814, besluit eigenaar 30 november 2026). De
overgang staat op één plek, `src/utils/manualScheduling.ts`, en elke route gebruikt haar: de store
(`updateTask` en `setTasksManuallyScheduled`), de rastercel `task.manuallyScheduled` en het paneel. Wat de solver met
een handmatige taak doet, staat in ADR 0024.

- **Aanzetten legt de huidige plek vast.** `applyManualScheduling` kopieert de berekende start en het einde
  (`computedStart`/`computedFinish`, dus de vroege datums van de laatste berekening) naar `scheduleStart` en
  `scheduleFinish`. De solver houdt die rauw aan, dus de balk blijft na F5 waar hij stond. Zonder die kopie zou de
  taak terugspringen naar haar oude planningsanker, dat bij een opvolger vaak de projectstart is.
- **Een moduswissel is geen datumbewerking.** De kopie loopt niet door de opruiming na een datum- of duurbewerking:
  het tijdgefaseerde startanker, de eindvloer, bevroren duurwandelingen en nivelleergaten blijven staan. De solver
  negeert ze bij een handmatige taak en gebruikt ze weer zodra de taak automatisch wordt. `updateTask` voert de wissel
  eerst uit en behandelt de rest van dezelfde wijziging als bewerking van de vastgezette taak; alleen een echte
  datum- of duurbewerking ruimt nog op. Het raster doet hetzelfde: de cel *Handmatig gepland* is een regelcel
  (controller) die bij plakken vóór de datumcellen van dezelfde taak gaat, en een geplakt gepland einde wordt
  beoordeeld tegen de modus ná de wissel. Het klembord vergelijkt de geplakte datums ook met de taak ná de wissel
  (`planTaskGridPaste`): wie handmatig aanzet en de oude geplande datums plakt, krijgt die datums en niet de
  vastgelegde berekende. Een lege cel betekent automatisch; de kolom kopieert automatisch als nee.
- **Start, duur en einde blijven bij elkaar, zoals in MS Project.** Een ander einde (de kolommen *Einde* en *Gepland
  einde*, typen en plakken) is een duurbewerking: de duur wordt gemeten van `scheduleStart` tot het nieuwe einde, langs
  de werkregelbrug, en het einde blijft rauw staan zoals getypt. Een andere start, duur, duurmaat, kalender of duursoort
  verschuift het einde naar start plus duur (`finishOfTaskDuration`, de regel van de solver), op elke route: raster,
  paneel, store, MCP en de werkregelbrug. In het raster legt de rij eerst haar effectieve duur vast
  (`resolveManualRow`): heeft ze een einde, dan valt een duur in dezelfde rij weg en wordt het einde, na de start,
  kalender, eenheid en modus van de rij, gemeten vanaf de start waarmee de rij eindigt. Pas daarna lopen de
  duurcontrole, de voortgang en de werkregel, tegen die duur: gedaan werk blijft gedaan, en een percentage in dezelfde
  rij rekent met de nieuwe duur; geeft de rij zelf een percentage of restduur, dan wint die van het gedane werk (de
  regel van de werkregels), en een rij die een voltooide taak zo heropent meet haar einde ook. Het einde zelf zet de
  transactie één keer, na alles (`settleManualRow`). Een einde telt als het iets anders zegt dan de cel toonde, of als
  het samen met een cel komt die het einde zou verschuiven: start, duur, duursoort of kalender
  (`movesManualFinish`, gedeeld met het klembord). Een eenheid of een moduswissel verschuift het einde niet, en het
  getoonde einde alleen bevestigen is geen bewerking. De modus van de rij leest een lege cel als automatisch, net als
  de cel zelf (`manualModeOf`). Een wissel naar handmatig in dezelfde rij is
  het vertrekpunt, zelf verschuift die wissel niets. Een andere duureenheid is geen duurbewerking maar dezelfde duur in
  een andere maat (ADR 1400): begin en einde blijven staan (`applyTaskUnitConversion`). Staat de eenheid midden in een
  rij, dan schuiven de cellen ervóór het einde vóór het omzetten, en telt een einde uit de rij na het omzetten, gemeten
  vanaf het begin waarmee de rij eindigt. Een einde gelijk aan de start, of een einde zonder werktijd ertussen
  (een weekend), geeft duur 0, in dagen en in uren. Kalendertijd meet exacte klokminuten (`elapsedClockDuration`). Een
  voltooide taak houdt haar gemeten duur: haar *Gepland einde* is een gepland veld en wordt rauw geschreven, het
  werkelijke einde blijft. Een mijlpaal en een gesplitste taak weigeren een einde, zoals bij een automatische taak.
  Daarvóór bleef de duur bij een ander einde staan en het einde bij een andere duur of start, zodat de duurkolom iets
  anders zei dan de balk en de taak na automatisch zetten op een ander einde uitkwam.
- **Uitzetten haalt alleen de vlag weg.** De start blijft het anker, de duur bepaalt het einde, en na F5 tellen
  relaties, constraints, kalender en de bewaarde sturing weer.
- **Geen handmatige samenvattingstaak of hammock.** De solver kent ze wel (een ingelezen handmatige fase houdt haar
  datums, ADR 0750), maar dan volgt haar voortgang de subtaken niet meer en tellen haar relaties niet als logica; bij
  een hammock gaat de hammocktak van de solver vóór de handmatige. Aanzetten weigert daarom, met een melding per
  reden (`manualSchedulingRefusalNotices`) of een alleen-lezen cel met de reden; een lege samenvattingsrij uit een
  XER-import (`isSummary` zonder kinderen) telt via `isSummaryTask` ook als samenvatting. `updateTask` beoordeelt dat
  tegen de vorm ná de hele wijziging: vraagt dezelfde wijziging handmatig en samenvatting of hammock, dan weigert hij;
  maakt een wijziging zonder modus een handmatige taak tot samenvatting of hammock, dan gaat handmatig uit. Uitzetten mag altijd, ook op
  een ingelezen handmatige fase.
- **Fase of hammock worden: handmatig gaat uit, in dezelfde stap.** Krijgt een handmatige taak haar eerste kind, dan
  neemt `planPhaseTransitions` dat op in de faseovergang (`clearManual`) en meldt het (`manualSchedulingClearedOnPhase`);
  zo volgt de nieuwe fase na F5 haar kinderen. Hammock aanzetten (paneel, raster, extensie) haalt de vlag ook weg. Een ingelezen
  handmatige fase blijft bij openen ongemoeid.
- **Een selectie is één stap.** `setTasksManuallyScheduled` laat elke taak door `updateTask` lopen, in één
  batchtransactie (`createBatchTransactions`); zo is de extensie-API, die `updateTask` aanroept, dezelfde route.
- **In de Gantt rechte haken.** Een handmatige bladtaak krijgt aan beide uiteinden een rechte haak in de tekstkleur,
  iets buiten de balk (`paintManualBrackets` in `barPaint.ts`), op het scherm en op de afdruk. Een eigen kleur of
  textuur zou botsen met de balkkleurmodi en de trace-tint (ADR 0133); de haken laten de balk zelf ongemoeid. Een
  mijlpaal krijgt de haken om haar ruitje; een groepsruitje van samenvallende mijlpalen krijgt ze zodra minstens één
  lid handmatig is, net zoals het groepsruitje kritiek is als één lid kritiek is. Op de afdruk met een tijdvak staat
  een haak alleen aan een uiteinde dat binnen het venster valt, en de hele haak blijft binnen de grafiek, ook als het
  uiteinde precies op de vensterrand valt: elke rechthoek van de haak wordt op de grafiekgrenzen afgesneden, dus ook
  bij een kleine schaal waarop het venster maar een paar pixels breed is.
