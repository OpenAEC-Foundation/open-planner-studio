# De IFC-lezer leest de oude eigen indelingen van taak en lag, en duren met dagen en tijd

Oudere OPS-versies schreven `IFCTASK` en `IFCLAGTIME` anders dan het schema. Die bestanden staan bij gebruikers en
moeten zonder verlies blijven openen, dus de lezer herkent beide indelingen aan de argumenten, net als bij werkplan,
werkschema en kalender (`ifcWorkControlSlots.ts`, zie `docs/ifc-round-trip.md`). Bestanden van andere programma's
kunnen bovendien duren met dagen vóór de `T` dragen (`P2DT12H`), die de eigen writer nooit schrijft.

## Gevolgen

- `IFCTASK` met precies 12 argumenten is de oude eigen indeling zonder `WorkMethod`: IsMilestone, Priority, TaskTime
  en PredefinedType staan één plek eerder. Elk ander aantal is het schema (13). De lezer schuift alleen die vier
  plekken; `GlobalId`, `Name`, `Description`, `Identification` en `Status` (vóór `WorkMethod`) schuiven niet.
- `IFCLAGTIME` in het schema draagt de waarde als getypte select (`IFCDURATION('P2D')`, `IFCRATIOMEASURE(0.5)`) en
  daarna het duurtype; de oude eigen indeling had ze omgewisseld (`.WORKTIME.`, dan `'P0Y0M2D'`). Welk slot de
  waarde draagt, kiest `lagValueSlot`, gedeeld met de verliescontrole van de merge. Een ratio wordt een percentage,
  afgerond op zes decimalen tegen rekenruis.
- Een lag of duur met dagen vóór de `T`: `isoDurationToMinutes` leest alleen het deel na `T`. De lezer telt de dagen
  erbij met de minuten per dag die bij het veld horen: voor een lag `ELAPSEDTIME` 1440, anders de werktijd per dag
  van de lagkalender (`schedulingOptions.lagCalendar`); voor duur, rest en speling van een taak de minuten per dag
  van de taak. Het sub-dag-signaal voor de uurmodus (ADR 0043) blijft het deel na `T`.
- Een eigen bestand dat IfcOpenShell MergeProjects herschreef (knownbug 1108), houdt de inhoud maar niet de volgorde
  van de entiteiten, en de oude werkschema's verliezen hun `PredefinedType` (14 argumenten, tekst op slot 13,
  `lostPredefinedType`). De volgorde van broers komt uit de geordende lijsten van `IfcRelNests` (in IFC een LIST): de
  wortels uit de nest van het live werkschema, de kinderen uit de nest van hun ouder (`orderTasksByNests`). De kop
  `FILE_NAME` bewijst niets: een script dat een OPS-bestand herschrijft, houdt die kop. Het bewijs zit in de gegevens en
  kost geen eigen doorloop: de lezer ziet tijdens het lezen van de taken of hun STEP-nummers in bestandsvolgorde oplopen
  (`inStepIdOrder` in `extractTasks`), en tijdens het lezen van de nests of de kinderen van elke ouder en de wortels van
  elk live werkschema in nestvolgorde oplopen, elk kind met één ouder (`order.followsNests` in `extractNesting`). Dan
  volgt de bestandsvolgorde de lijsten al en blijft ze staan, zoals op main; zo schrijft de OPS-writer elk bestand.
  Anders volgt de volledige controle hieronder. Volgt de bestandsvolgorde de lijsten al, dan blijft ze ook staan. Ook als de eigen `IfcRelAssignsToControl` van het
  live werkschema de taken in bestandsvolgorde noemt, blijft die staan: zo schrijft de OPS-writer zijn eigen
  taakvolgorde, ook als die van de neststructuur afwijkt (IFCX draagt dat verschil met `place`). Alleen als die ene
  eigen control precies alle taken noemt, zoals de oude writer hem schreef, en in een andere volgorde dan het bestand,
  zette een ander programma de entiteiten om, en leest de lezer de taken in boomvolgorde langs de nests. Een eigen
  control die maar een deel van de taken noemt (een merge-opslag van een vreemd bestand voegt er zo een toe voor nieuwe
  wortels) zegt niets over de volgorde. De leden van
  `IfcRelAssignsToControl` zijn een SET: ze bepalen nooit de volgorde, ze tonen alleen of de bestandsvolgorde die van
  de writer is. Een eigen werkschema zonder
  `PredefinedType` dat niet het live werkschema van de lezer is, is een baselinekop (`isOwnBaselineHead` in
  `classify.ts`); de merge houdt hem bij zijn GlobalId (`mergeIdPlan`), de verliescontrole rekent een bewerking van de
  baseline op dezelfde kop toe, en laat de writer daar het `PredefinedType` weer invullen. De eigen groepen
  (`indexView` in `ownGroups.ts`) herkennen de kop in de bron met dezelfde regel, zodat de koppen meebewegen als de
  planner een baseline wist. De oude writer liet de StartTime van een kop leeg; (b) zet die `$` terug, en dat houdt het
  meebewegen niet tegen (`blankHeadStart` in `lossCheck.ts`): de lezer leest dat slot niet, en (c) toetst het per slot.
- Toetsen: `check-ifc-duur-lezen.ts`, `check-ifc-duurvormen.ts` (ook de oude lagindeling, `lag-oud`),
  `check-ifc-legacy-arity.ts` (blok 8) en `check-ifc-foreign-eigen-toets.ts` (`ifc-arity-oude-writer-merged`).
