# Bekende bugs en bijvangst

Alles wat een sessie of agent tegenkomt en **niet bij de eigen taak hoort** komt hier: bugs, vreemd gedrag,
verouderde teksten of interne docs, wensen. Fix het niet stilletjes in een PR over iets anders; zet het hier
en noem het in je rapport of PR-tekst.

**Zo voeg je iets toe**

- Onderaan in de passende sectie, met het volgende vrije nummer. Nummers worden nooit hergebruikt, ook niet
  na een fix (andere teksten verwijzen ernaar).
- Eén punt: **wat er misgaat** (vetgedrukt, kort), dan waar (de functie en het bestand, bij een bestand zonder
  functie de kop of de sleutel, een scherm of een stap) en hoe je het zag, en een voorstel als je er een hebt. Een
  regelnummer is hoogstens aanvullend. Sluit af met de zekerheid:
  - **B** = bevestigd: nagespeeld in de app, met een test of script, of door een tweede agent in de code
    gecontroleerd.
  - **S** = alleen gemeld: gezien of afgeleid, maar niet onafhankelijk getoetst.
- Verzin niets: wat je niet hebt gezien of gemeten, schrijf je niet als feit op.
- Opgelost? Haal het punt weg in dezelfde PR als de fix, en noem het nummer in de PR-tekst.

## Rekenen en planning

2. **Dagtaak na urentaak op een kalender met werktijdblokken** eindigt te vroeg (1,6 in plaats van 2
   werkdagen), en de urentaak krijgt −0,5 speling zonder constraint. — B
3. **Constraint en deadline op een fase** zijn invulbaar (paneel, Taak bewerken), maar de motor negeert ze. — B
4. **Een geïsoleerde taak met harde MFO kan zonder specifieke waarschuwing vóór de projectstart staan.**
   De pin blijft bewust leidend. Nagespeeld met dag- en urentaken in OPS, P6 en MSP: een harde MFO
   op 2 juni zet de start vóór de ingestelde projectstart op 8 juni; zonder voorganger rapporteert
   de solver geen geschonden constraint. Met een conflicterende FS-voorganger is er wél een melding.
   De taakreferentie beschrijft het gedrag. Voorstel: waarschuw apart voor het projectstartconflict,
   zonder de pin te verplaatsen. — B
5. **Afgekapte lead** (FS −5 vanaf de eerste taak): vrije speling 2 bij totale speling 0 (vrij > totaal). — S
47. **Speling *Automatisch* telt voortgang alleen mét statusdatum.** MS Project rekent een gestarte taak ook
    zonder statusdatum met de finish-speling. Zonder statusdatum wijken *Automatisch* en *Kleinste* dus
    allebei af van MSP. — B (code), niet gemeten op bestanden
55. **Voltooide urentaak met alleen datums als actuals** (tutorialproject, "Fundering storten" 21-06 zonder
    kloktijd): na Bereken vroege start en einde `2027-06-18T16:00`, vóór de werkelijke start, met speling 1.
    Dagtaken volgen hun actuals wel. — S
58. **Voortgangsrapport:** voltooide taken krijgen "Near-critical" en in de tabel totale speling 1d. Bedoeld? — S
114. **De motor plant een lopende taak op 100 % niet met zijn vastgelegde restduur.** Zo'n taak (status
    STARTED, `completion` 1, geen werkelijk einde) komt uit P6 als `TK_Active` op 100 %. In P6 eindigt
    "Duration 100 %" (rest 0) op de statusdatum; "Physical 100 %" (rest > 0) plant de rest in. OPS zet beide
    op het geplande einde; alleen de tweede klopt dan met P6. Gezien bij de corpusmeting van #353: 9 taken in
    4 bestanden (rehab-2 4, `p6_torture_test_v1.xer` A3040, `percent-complete-8.4.xer` 2, `invalid-8.4.xer`
    2). Het voorbeeld met 800 u rest staat in `percent-complete-8.4.xer` en `invalid-8.4.xer` (MPXJ-corpus),
    taak 101724 *Physical 100%*: `remainingMinutes` 48000, statusdatum 2015-02-24, in OPS einde 2015-07-13 16:00;
    taak 101720 *Duration 100%* (rest 0) eindigt in OPS op dezelfde datum. Besluit eigenaar 2026-10-14: IFC
    bewaart "lopend" nu (`IfcTask.Status` = 'STARTED', #357); de motor plant de
    vastgelegde rest in (optie 3) na de release, in het rekenprofielen-spoor. — B voor de OPS-kant (gemeten),
    S voor de P6-kant
144. **Het einde van een kalendertijd-taak is in het dagpad half inclusief.** Het dagpad schrijft het einde als
    start + n kalenderdagen, maar leest die datum daarna als de laatste dag. Nagespeeld met de planningsharness
    (dagkalender ma-vr): een kalendertijd-taak van 1 d vanaf ma 1 jun krijgt einde 2 jun, en haar FS-opvolger
    begint wo 3 jun in plaats van di 2 jun; met FNLT ma 1 jun krijgt ze speling −1, terwijl ze om middernacht
    klaar is. In uur-modus klopt het wel (`msp-19`). — B
146. **Bij FF tussen urentaken staat de late finish van de voorganger op een blokbegin**, in het OPS- en het
    MSP-profiel. Alleen de getoonde datum verschilt; de speling klopt. In het P6-profiel lost conventie B2
    (`p6BackwardLagFinishBoundary`, `registry.ts:156`) het op; voor MSP is het een conventievraag. Gemeld door
    de bouwer van #402. — B (volgens de bouwer van #402; niet door deze agent herhaald)
119. **Een WBS-sjabloon verliest een lag in uren.** `wbsTemplates.ts:99-105` neemt per relatie `lagDays`,
    `lagUnit` en `lagPercent` mee, maar niet `lagMinutes`. Een relatie met lag `4u` komt na het invoegen van
    het sjabloon zonder lag terug, zonder melding. Gezien in de code (`Sequence.lagMinutes`,
    `types/sequence.ts:23`); niet in de app nagespeeld. Voorstel: `lagMinutes` meenemen in
    `WbsTemplateSequence`. — S
121. **Nivelleervenster: de piekmelding blijft leeg bij een eigen urenverdeling of capaciteitsstappen.** De
    nivelleerder kiest `INTRINSIC_OVERRUN` op de echte dagwaarden (`assignmentDayUnits`) en op
    `maxCapacityOf` met stappen (`ResourceLeveler.ts`); het venster vult de details in met `distributeUnits` en
    de vlakke `res.maxUnits` (`LevelingDialog.tsx:141-165`, `:293-304`). Dan ontbreken resource, piek en
    capaciteit in de melding. Niet nagespeeld. Zie ook 9. — S
122. **Nivelleervenster: onder *Resterende conflicten* staat altijd "Deze taken passen niet binnen hun
    speling"**, ook zonder smoothing (`LevelingDialog.tsx:282`, `resource.leveling.remainingConflictsHint`).
    De tekst noemt een oorzaak die niet voor elk conflict geldt. Zie ook 9. — B
153. **Een SF-opvolger van een eindmijlpaal op een blokeinde schuift bij een urentaak één werkdag op.**
    Nagespeeld met de planningsharness (kalender ma-vr 07-12 + 13-16, FINISH-mijlpaal M met start
    `2026-06-01T16:00`, urentaak B 16 u, SF+0 van M naar B): B loopt van di 07:00 tot wo 16:00. De eis is
    "B eindigt niet vóór ma 16:00", dus verwacht ma 07:00 tot di 16:00. VERMOED: `sfReqFinishHour` zet het
    anker met `predStartsNextDay` naar het volgende blokbegin (`relationMath.ts:737`). In de minutenmodel-runs
    van F0 maakt dit `mk-14` rood in beide runs (de omzetting zet een eindmijlpaal op het einde van de
    werkdag). Spec `2026-10-20-alleen-uren-design.md` §4.3. — B
154. **Een automatisch geplande mijlpaal met een anker mét tijd op een niet-werkdag blijft daar staan.**
    `ownAnchor` snapt een mijlpaal van duur 0 alleen bij een anker zonder tijd (`CPMSolver.ts:1112-1116`).
    Nagespeeld met de planningsharness (kalender ma-vr 07-12 + 13-16, mijlpaal B met start
    `2026-06-06T07:00`, een zaterdag): B blijft za 07:00. Met start `2026-06-06` gaat hij naar ma 07:00
    (`msp-56`). Vandaag bewust (zie de toelichting bij `ownAnchor`), maar na de omzetting naar momenten
    heeft elk anker een tijd: dan verschuift `msp-56` B niet meer (rood in beide minutenmodel-runs van F0).
    De spec zegt bij D4 dat geplande datums toch naar de volgende werktijd schuiven; voor deze mijlpaal klopt
    dat niet. Hoort bij F1/F2. — B
155. **Een kalendertijd-opvolger na FS met een lag in kalendertijd begint pas op het volgende werkmoment.**
    `forwardHour` geeft voor FS met een kalendertijd-lag `se.availableStart(target)` terug
    (`relationMath.ts:643`). Nagespeeld met de planningsharness (kalender ma-vr 07-12 + 13-16, P 16 u, FS+1
    kalenderdag naar kalendertijd-taak A): P eindigt di 16:00, A begint do 07:00 in plaats van wo 16:00.
    Bij FF en SF mag een kalendertijd-taak wel op een niet-werkmoment beginnen (`msp-23`, `msp-25`). Of
    FS hier hetzelfde moet doen, is niet vastgesteld. In de minutenmodel-runs van F0 maakt dit `msp-51` rood
    op het vroege einde (ma 07:00 tegen ma 00:00). — S

311. **Een urentaak na een FF-relatie met een kalendertijdlead kan vóór haar finish-ondergrens eindigen.**
    Nagespeeld in de minutenmodelmeting van F1b: kalender ma-vr 07-12 + 13-16, A 48 u eindigt ma
    8 juni 2026 16:00; FF −2 kalenderdagen naar B 32 u geeft B di 2 juni 07:00–vr 5 juni 16:00.
    De eis ligt za 6 juni 16:00; het einde ligt dus ervoor. Het dagenmaatpad haalt na F1b wel de
    dagverwachting van lagadv-ff-lead-ed; run 2 blijft rood op B, niet meer op de werkdagenlag van C.
    De bestaande urencases en N1 laten hier geen algemene grensnormalisatie toe; apart uitwerken. — B

312. **De corpuspin van expectedFinishDates in de SCHEDOPTIONS-check is rood op de integratiebasis.**
    check-xer-schedule-options-corpus.ts eindigt op Node 22.23.4 met de fout
    "expectedFinishDates zelfstandige per-bestand/as/populatie en richting blijven exact gepind".
    Dezelfde fout in een schone kopie van 12abaabf2 en tijdens de volledige F1b-suite, met het aanwezige
    corpus van 93 XER-bestanden. Geen pin of controle aangepast; oorzaak buiten F1b. — B

230. **Een mijlpaal na een FF-relatie (mk-05a, M2) verliest zijn kritieke pad, als de voorganger in de
     urenmaat telt.** A krijgt een late finish op vrijdag 13:00, speling 0,625 d, en is niet meer kritiek.
     Gemeld in review F1 r1 (#563). Een algemene verbreding van de grens maakt drie C7-controles
     rood. F3c repareert het voor een voorganger in de dagenmaat (OPS-profiel; `relationMath.ts`,
     `isInsideBlock`, case `f3-startmijlpaal-ff-midden-in-blok`). Het blijft voor een urentaak en voor
     een dagtaak onder P6/MSP (minutenmodel run 2, `mk-05a` in `minute-model-runs.json`). — B

231. **FF vanaf een voltooide voorganger met een einde buiten werktijd laat de opvolger te vroeg eindigen.**
     Kalender 08:00–16:00, werkelijk einde wo 18:00, FF +0eu naar een opvolger van 2 u.
     De opvolger eindigt wo 16:00, vóór het voorgangereinde. Dat geldt onder OPS, P6 en MSP.
     `relationMath.ts:255` sluit FF uit van de aparte eindondergrens. Voorstel: behoud die
     ondergrens, zoals het SF-pad doet. Bestond al vóór F1 (`12abaabf2`). Review F1 r5. — B

232. **Een lopende taak met een werkelijke start na werktijd krijgt een einde vóór die start.**
     Start wo 18:00, duur 8 u, 50%, statusdatum wo. Onder OPS en P6 wordt het berekende einde
     wo 12:00 (`CPMSolver.ts:2564`; de inversiewacht geldt alleen bij een RESUME-override).
     Voorstel: het restwerk begint niet vóór de vastgelegde start. Bestond al vóór F1.
     Review F1 r3–r5. — B

271. **Een nachttaak die op zaterdag 06:00 eindigt, krijgt −1 speling bij een gelijk vroeg en laat venster.**
     Nachtkalender ma–vr 22:00–06:00. A 2 d vanaf ma 22:00, FS+1 naar B van 2 d. B loopt vroeg en laat
     van do 4 jun 22:00 tot za 6 jun 06:00, maar krijgt totale speling −1 onder OPS, P6 en MSP (vrije
     speling −1 onder OPS en MSP). `CPMSolver.ts:1541` telt de dagspeling met `utcDayStart`; dat legt
     het eindmoment op zaterdag, en `signedWorkDaysBetween(za, za)` is −1. Ook op de integratiebasis
     `be58ba356`. Voorstel: neem bij een eindmoment de bijbehorende werkdag (`workdayDateOfInstant`,
     eindkant). Gevonden in review F2 ronde 2A. — B

276. **Een FNET met een tijd buiten werktijd zet een START-mijlpaal op de volgende werkdag.** P 1 d op
     maandag, FS+0 naar START-mijlpaal M, FNET di 18:00 (kalender 7–16). M komt op wo 07:00, ook een
     mijlpaal zonder soort. `forwardBoundOf` laat de tijd 18:00 staan (geen snap voor een mijlpaal met
     tijd); de her-snap in `snapSuccessorEarlyStart` zet een moment buiten werktijd door naar het volgende
     blokbegin. De controle op het FNET-eindmoment daar geldt alleen binnen werktijd of op een blokeinde.
     Met eigen werkblokken gebeurt dit ook op `be58ba356`. Richting: puntsgewijze semantiek voor
     mijlpalen. Gevonden in review F2 ronde 4. — B

277. **Een 24-uurskalender naast een gewone kalender kost een parallelle dagtaak een dag speling.** P werkt
     maandag op een 24-uurskalender, met een START-mijlpaal op di 00:00. De dagtaak R op 07–16 of 08–16
     krijgt speling 0 en is kritiek; op `be58ba356` is dat 1, niet kritiek. Dit geldt onder OPS, P6 en
     MSP. Zonder die eindmijlpaal, of met een FINISH-mijlpaal, geven de basis en de head allebei 0.
     Locatie: `CPMSolver.ts:1351`, samen met de projecteindgrens rond `CPMSolver.ts:3717`. Het ontstond in
     `29a2f6cac` (eerder ook in `d3e7c885f`, hersteld in `b36c37770`). Richting: leg voor gewone
     dagtaken apart vast wat een afsluitend eindmoment is en wat een START is die een projectdag opent,
     met de bestaande kalenderfuncties. Gevonden in review F2 ronde 6. — B

278. **Een wortel-taak met een rauw anker op het laatste blokeinde: solver en belasting kiezen een andere
     dag.** Urentaak van 8 u, geen voorganger, start ma 16:00 op een kalender 08–16. De solver houdt het
     anker rauw en telt de duur vanaf het eerste blok van die dag (spec §4.3 N0, z13-cases in
     `cases-advanced-cpm.json`): begin en einde ma 16:00 (24 u ⇒ wo 16:00). De gedeelde plaatsing
     (`taskWorkPlacement`, `workPlacement.ts`) wandelt de duur vanaf ma 16:00 vooruit en boekt di 1. Histogram
     en nivelleerder boeken dus dinsdag, terwijl de solver de taak op maandag zet. Getoetst in `check-f3b-production-compat.ts` (geval
     "blokgrens zonder capaciteitsdruk"; het F3c-belastingdeel verwachtte di 16:00 van de motor, maar
     dat botst met het z13-orakel). Probe op de basis `1e460cde6`: hetzelfde solvergedrag. Voorstel: de
     eigenaar kiest welke dag geldt; daarna volgt de plaatsing dezelfde regel als de solver (of andersom).
     Gevonden bij de integratie van F3c. — B

255. **Bij een split op een dagenmaat-taak wijkt de gedeelde plaatsing per dag tot 2 minuten af van de
     Gantt-stukken.** Sinds F3c-fix-split heeft de split-as één betekenis: dagslots voor de dagenmaat
     (`workPlacement.ts`). Een steekproef van 6000 gevallen geeft per dag een verschil van hoogstens
     2 minuten tussen de plaatsing (histogram, nivelleerder) en de stukken in de Gantt. Bij een gelijkspel
     gaat hoogstens een halve minuut werk verloren. `measuredSpanDays` in `workPlacement.ts` herhaalt de
     formule van `splitTotalSpanDays` (`duration.ts`); `check-split-solver-placement.ts` vangt een solver
     die afwijkt wel, maar niet een tweede kopie die mee verandert. Voorstel: één gedeelde functie voor de
     spanwijdte, en de afronding per dag gelijk aan die van de Gantt. Gevonden in F3c-fix-split. — B


358. **Een gestarte taak op 0 % die naar duur 0 gaat, houdt onder vast werk restwerk.**
     `src/engine/work/workRuleApply.ts:435-437` (`settleDurationEdit`), `durationEditProgress` (`:940`) en
     `src/engine/work/workTriangle.ts:177`. Voorbeeld: 4 d, werkelijke start, 0 %, één arbeidsresource; onder
     vast werk of vaste duur en werk verlengd naar 6 d en dan duur 0. De kern weigert rest 0 en de toewijzing
     houdt 1920 min restwerk; de belasting is 0, want de taak heeft geen duur meer. Stond al zo op
     `fbd4a3f9d`. Voorstel: deze overgang weigeren of expliciet afhandelen, in plaats van na de weigering van
     de kern een half bijgewerkte toestand te laten staan. Gevonden bij de fix van aanval a03 en in review r1
     van #662 (GPT-6.1-Sol). — B

367. **Duur en voortgang samen opslaan boekt de voortgang niet in de werkvelden.**
     `src/engine/work/workRuleApply.ts:1096` (`settleProgressWork` slaat een andere totale duur over) en
     `src/state/taskDialogSave.ts:253`. Voorbeeld: 4 d, 50 %, één arbeidsresource op inzet 1, verlengd naar
     6 d (960 min verricht, 1920 rest); daarna in één opslag 8 d en 75 %. Main en #662 houden 960 verricht +
     960 rest = 1920; verwacht is 2880 verricht + 960 rest = 3840. Op `fbd4a3f9d` was de totale belasting
     wel 3840 (afgeleid, zonder werkpaar), dus de fout bestaat sinds #600. Bij 8 d en 100 % zit dezelfde
     fout (verwacht 3840 verricht); #662 laat dat geval bewust op het gedrag van main (960 + 1920). Fout op
     de dialoog en de interne MCP-draft (`updateTaskFields`/`patchTaskFields`); `planner_update_tasks` en
     `planner_batch` verwerken duur en voortgang na elkaar en geven wel de juiste uitkomst. Voorstel: eerst
     de duur verwerken met behoud van het verrichte werk, dan de expliciete voortgang boeken zoals
     `settleProgressWork`. Gevonden bij de fix van aanval a03 en in review r1 van #662 (GPT-6.1-Sol). — B

345. **Het late SS-venster met een 24-uurslagkalender belooft een start die de opvolger alsnog vertraagt.**
     `src/engine/scheduler/relationMath.ts:875`. Kalender ma–vr 08:00–16:00; A 2 d vanaf ma 1 juni 08:00;
     B 480 min; SS+1,5 d met lagkalender 24-uurs (36 klokuren). Onder OPS, P6 en MSP staat B vroeg en laat
     op wo 3 juni 08:00–16:00. A krijgt late start di 2 juni 08:00, 480 min totale speling en is niet
     kritiek. Zet je A op die late start, dan schuift B naar do 4 juni 08:00. De SS-terugrekening geeft
     ma 20:00 als startgrens; de omzetting via `finishFromStart` en de duurterugrekening schuiven die naar
     di 08:00. Bij urentaken al op `fbd4a3f9d`; voor dagtaken nieuw (daar bleef B op woensdag). Een ALAP-taak
     in deze vorm blijft staan in plaats van B te vertragen (wacht in `placeUnstartedAlap`, gepind in
     `check-alap-maatplaatsing.ts`). Voorstel: bewaar de startbovengrens bij de projectie naar de
     voorgangerkalender, met de bestaande grenshelpers. Gevonden in de aanval na #600 (GPT-6.1-Sol). — B

361. **Een gestarte ALAP-taak houdt de oude stap in hele werkdagen.** `src/engine/scheduler/CPMSolver.ts:3390`
     en `:3404` (`applyAlap`, de tak na `placeUnstartedAlap`). Kalender ma–vr 08:00–16:00 met een werkende
     uitzondering vr 5 juni 08:00–14:00. A 2 d met ALAP, gestart ma 1 juni 08:00, 50 %, statusdatum ma
     16:00, naast E 5 d. Onder P6 en MSP blijft 120 min speling liggen; onder MSP eindigt A vr 16:00,
     terwijl de kalender om 14:00 sluit. De basis `9a636ec69` geeft hetzelfde. Een niet-gestarte taak
     wordt sinds #660 wel met haar duur geplaatst; het venster van een gestarte taak is geen opgeslagen
     duur, en de voltooide P6-gevallen zijn op de oude stap geijkt (C14-docblok in `types/project.ts`).
     Voorstel: plaats het restwerk vanaf de statusdatum met de restduur, en meet het P6-corpus voor je
     de voltooide taken meeneemt. Gevonden in de aanval na #600 (GPT-6.1-Sol). — B

369. **Onder C14 kan een FF-relatie met een lag op de opvolgerkalender een ALAP-einde buiten werktijd
     geven.** `src/engine/scheduler/CPMSolver.ts:3553` (`positionAlapFromSuccessors`). P6-profiel, eigen
     werkblokken ma–vr 08:00–16:00 met vr 5 juni 08:00–14:00. A 2 d ALAP —FF+1,5 d→ B op 08:00–18:00,
     lagkalender opvolger; X 5 d —FS0→ B. A krijgt wo 3 juni 14:00 – vr 5 juni 15:00, na sluitingstijd,
     met totale speling 0. Zonder ALAP op dezelfde start eindigt A vr 14:00 en blijft B gelijk. Al op
     `9a636ec69`. De gewone ALAP-stap (`placeUnstartedAlap`) zet het einde sinds #660 op een eindmoment
     van de eigen kalender; C14 is op het P6-corpus geijkt en is daarom niet mee veranderd. Voorstel: dezelfde
     `snapOnOrBefore` in C14, na een corpusmeting. Gevonden in review ronde 1 van #660 (GPT-6.1-Sol). — B

384. **C14 houdt bij een ALAP-plaatsing geen rekening met een deadline.** (was 373) P6-profiel met eigen werkblokken,
     A 1 d ALAP met deadline di 2 juni 16:00, naast X 2,5 d; A en X FS0 naar B. A staat di 12:00 – wo 12:00,
     met −240 minuten totale speling (`src/engine/scheduler/CPMSolver.ts:3568–3593`). Al zo op `9a636ec69`.
     De gewone ALAP-stap houdt sinds #660 de late grens aan; C14 niet. Voorstel: dezelfde eigen grens in C14,
     na een corpusmeting. Gevonden in review ronde 2 van #660 (GPT-6.1-Sol). — B

374. **C14 kan bij SS met een lag op de opvolgerkalender een ALAP-start kiezen die de opvolger vertraagt.**
     P6-profiel met eigen werkblokken en een korte vrijdag, A 2 d ALAP, SS+0,5 d op de opvolgerkalender. Na de
     plaatsing begint B ma 10:00; herberekenen vanaf dezelfde A-start geeft 13:00
     (`src/engine/scheduler/CPMSolver.ts:3568–3593`). Al zo op `9a636ec69`. Voorstel: in C14 dezelfde
     voorwaartse uitvoerbaarheidscontrole als in `placeUnstartedAlap`, na een corpusmeting. Gevonden in review
     ronde 2 van #660 (GPT-6.1-Sol). — B

376. **De halvering van de ALAP-plaatsing veronderstelt een monotone uitvoerbaarheid, en die geldt niet altijd.**
     OPS, A 36 klokuren ALAP met FF0 naar twee dagtaken: B op 08–18 met SNET vr 5 juni 12:30, D op
     08–12/13–18 met SNET vr 14:00, lagkalender opvolger. A komt op do 4 juni 06:00 – vr 5 juni 18:00, terwijl
     zo 7 juni 00:00 – ma 8 juni 12:00 ook kan zonder B of D te verplaatsen
     (`src/engine/scheduler/CPMSolver.ts:3477–3493`). Zeldzaam; de basis plaatst A nog vroeger. Voorstel: per
     aaneengesloten kalenderinterval zoeken of eerst de niet-monotone FF-projectie herstellen, en de algemene
     claim in het commentaar schrappen. Gevonden in review ronde 2 van #660 (GPT-6.1-Sol). — B

377. **ALAP rekent terug uit het einde en verliest bij sterk wisselende daglengtes een minuut.** OPS, A 1,5 d
     ALAP, wo alleen 08–10, vr 08–14, SS+1,5 d op een 24-uurslagkalender: A krijgt wo 09:59 – vr 10:58; zonder
     ALAP op dezelfde start eindigt A om 10:57; met een split scheelt het twee minuten
     (`src/engine/scheduler/CPMSolver.ts:3473`, `src/engine/calendar/CalendarEngine.ts:1124`). Voorstel: de
     gekozen plek canoniek maken met de voorwaartse duurwandeling en daarna de grenzen opnieuw toetsen. Gevonden
     in review ronde 2 van #660 (GPT-6.1-Sol). — B

378. **De ALAP-uitvoerbaarheidswacht mist bij SF de eindvloer van de opvolger.** MSP, een ALAP-eindmijlpaal A
     met SF0 op de voorgangerkalender staat di 9 juni 16:00, B di 08–18. Herberekenen zonder ALAP op dezelfde
     mijlpaalstart laat B di 08:00 beginnen maar pas wo 08:00 eindigen; de wacht toetst alleen de start
     (`src/engine/scheduler/CPMSolver.ts:3519–3525`, `src/engine/scheduler/relationMath.ts:248`). Alleen over
     niet-werktijd; de basis geeft in dit geval ook een herberekeningsverschil. Voorstel: bij SF de bestaande
     `forwardFinishFloor` meenemen. Gevonden in review ronde 2 van #660 (GPT-6.1-Sol). — B

392. **Een gewone OPS-dagtaak houdt bij een kloklag in breuken een paar ms negatieve speling.** De dagenmaat-loper
     draagt het deel onder de minuut van zijn startanker niet over een daggrens (`src/engine/scheduler/CalendarEngine.ts:1131`,
     `:1147`, `:1156`). Nagespeeld via de store en Bereken: OPS, 24/7-kalender, A en B gewone taken van 1 d, A start
     ma 1 juni 2026 08:00, FS naar B met lag `+0,166667` kalenderdag. B start di 12:00:00,029; de loper rondt het einde
     naar wo 12:00:00,000; terugtellen geeft di 12:00:00,000, dus B −29 ms speling (op main −28 ms). A heeft op beide
     −29 ms, en een late finish 07:59 tegenover een vroege finish 08:00. Ook bij SS en FF. Eén werkdag optellen en weer
     aftrekken vanaf 12:00:00,028 verliest 28 ms, ook op main. Geen getoonde dag verspringt. Voorstel: de loper houdt
     het deel onder de minuut vast over daggrenzen; een gewone dagtaak in de regressie. Gevonden in review ronde 1 van
     #687 (GPT-6.1-Sol). — B

399. **Een contourperiode na een split-gat korter dan een halve ms kan een fantoomoverbezetting geven.**
     `src/engine/scheduler/workPlacement.ts` (`placementResidueAxis`): de rest buiten de afgeronde spanne loopt op de
     as vanaf het afgeronde einde, zo lang als het restwerk. Valt er ook een gat korter dan een halve ms in die
     afronding, dan is de echte rest op de as langer dan het restwerk. Ma–vr 08:00–16:00, 480,000005 min werk, een
     gat van 0,000001 min na 480 min, en een contour met [0; 480) 480 min en [480,000001; 480,000006) 0,000005 min:
     maandag is 1,0000000021 belast, boven de marge van 1e-9, dus overbezet. Zonder contour, en bij een gat van een
     halve ms of meer, gebeurt dit niet; ook de contourdialoog schrijft de rest goed. Geen invoerroute gevonden die
     zo'n gat maakt (splits tellen in minuten of seconden). Voorstel: de plaatsing geeft het exacte einde van de
     spanne mee, en de rest loopt tot daar. Gevonden in fixronde 2 van #694. — B

400. **Ongewijzigd Toepassen van een BELL-verdeling verliest een fractie werk.** `src/engine/contour/contourPhases.ts:33–43`
     (aangeroepen door `ContourDialog.tsx:102` en `contourDays.ts:68`) voegt bijna gelijke daginzetten samen tot één
     fase en bewaart alleen de eerste inzet. Nagespeeld via de store: XER 17,777778 u, toewijzing 0,9, Vast werk of
     Vaste inzet, inzet naar 1, BELL, Bereken, contourdialoog ongewijzigd Toepassen. Het werk gaat van
     960,0000120000003 naar 959,9999943600001 min (ongeveer 1 ms minder). Undo herstelt het; opslaan in IFC bewaart de
     lagere waarde. Onder alle drie profielen en beide werkregels, op main precies zo. Voorstel: bij het samenvoegen
     het totale werk bewaren (een naar dagdeel gewogen inzet), of verschillende inzetten als aparte fasen houden.
     Gevonden in review ronde 3 van #694 (GPT-6.1-Sol). — B
446. **Een losse FINISH-mijlpaal op een 24-uurskalender staat een dag later dan een losse mijlpaal zonder
     soort.** OPS-profiel, kalender ma–vr 00:00–24:00, projectstart ma 1 jun 2026, drie losse mijlpalen zonder
     relaties, Bereken: zonder soort en START staan op di 2 jun 00:00 (het einde van ma, B6), FINISH op wo 3 jun
     00:00 (het einde van di). Op de standaardkalender staan alle drie op ma 16:00. Gemeten met een probe bij de
     PR voor het afmelden van mijlpalen (besluit 2026-10-29); dat dit fout is, leid ik af uit B6 ("aan het einde
     van zijn werkdag"). Niet verder onderzocht: de plaatsing zit in `CPMSolver.ts`. — S

440. **Een `.mpp`-taak met precies één toewijzing wandelt ook op de kalender van materiaal of een kostenresource.**
     `src/services/mpp/mppReader.ts`, `deriveTimephasedWindowsForTasks`, tak "precies 1 toewijzing": heeft de enige
     toewijzing met tijdgefaseerde gegevens een afwijkende resourcekalender, dan wandelt de taak haar volle duur op
     díe kalender, ongeacht het resourcetype. Volgens Microsoft stuurt een materiaal- of kostenresource de planning
     niet ("assigning material resources or cost resources to a task doesn't affect task scheduling"). In de 661
     gemeten bestanden heeft geen enkele taak met één walk zo'n resource (alle 22 zijn werkresources), en geen taak met
     meer walks krijgt haar startanker van een toewijzing die de duur niet stuurt. Voorstel: in beide takken alleen
     toewijzingen die de duur sturen laten meetellen, met een corpusvrije fixture. Gevonden bij de fix van 187
     (2026-10-29). Review van #722 (Sol, ronde 1): nagespeeld met een eigen bytefixture met één COST-toewijzing en
     een afwijkende resourcekalender; op de kop en op main `3c2c1ec12` een walk met de volle taakduur op die
     kalender (`mppReader.ts:1517` filtert die tak niet op duursturing). — B
441. **Een kostenresource uit `.mpp` of MSPDI wordt LABOR en stuurt daarna in de werkregelbrug de duur.**
     `ResourceType` kent geen COST, dus `readResourcesUnsafe` (`src/services/mpp/mppEntities.ts`) en de MSPDI-lezer
     maken er LABOR van. De `.mpp`-wandeling sluit ze sinds de fix van 187 uit (`ReadResourcesResult.costResourceIds`),
     maar die lijst gaat niet het document in. `drivesDuration` in `src/engine/work/workRuleApply.ts` telt daarna elke
     niet-MATERIAL resource als duursturend: een inzet- of werkbewerking op zo'n toewijzing (in OzBuild inzet 0,0006)
     kan onder Vaste eenheden of Vast werk de taakduur veranderen, wat MS Project niet doet. Niet nagespeeld in de app.
     Voorstel: een kostenresource als niet-duursturend in het document bewaren (een eigen type of vlag), na een besluit
     over de vorm. Gevonden bij de fix van 187 (2026-10-29). Review van #722 (Sol, ronde 1): nagespeeld via de echte
     store-actie (`workRuleApply.ts:106`). In OzBuild Workshop 17 het werk van "Specialist Consultant" op 600 min
     zetten en herberekenen geeft een taakduur van ongeveer een miljoen minuten en einde `2033-01-07T10:40`, op de kop
     en op main `3c2c1ec12` gelijk. — B
443. **Een IFC die vóór de fix van 187 uit een `.mpp` is opgeslagen, houdt de oude walkwaarden.** `ifcWriter.ts`
     (rond regel 1951) schrijft `timephasedDurationWalks[].workMinutes` letterlijk en `ifcReader.ts` (rond regel 3737)
     leest ze letterlijk terug. Een IFC die met main `3c2c1ec12` uit `timephased-cost-rollup.mpp` is gemaakt, houdt na
     heropenen en herberekenen met de fix `[299.99996875, 299.99996875]`, en Task 8 eindigt nog op
     `2026-02-16T13:59`. Een nieuwe import geeft `[2400, 2400]` en `2026-02-20T17:00`. Geen nieuw dataverlies: de
     oude, fout afgeleide waarde blijft staan. Een planner moet het `.mpp`-bestand opnieuw importeren. Het veld heeft
     geen versie, dus de waarde bij het openen opnieuw door de inzet delen zou nieuwe bestanden beschadigen; een
     herkenbare migratie is een apart werk. Gevonden in de review van #722 (Sol, ronde 1, 2026-10-29). — B
507. **De nivelleerder heeft drie dode dagtakken.** `ResourceLeveler.ts` rond regel 269, 290/297 en 843/848 kiest
     nog een dagtak voor een taakkalender zonder werktijd (`isHourMode` onwaar). Sinds F6 (#733) stopt de
     baseline-solve op regel 395 dan al (`taskWithoutWorkHours`) en keert de functie terug, dus die takken worden
     niet meer bereikt. Ongeveer tien regels kunnen weg; de kalendertijd- en werkblokkenpaden blijven. Alleen
     opruimen. Gevonden in de review van #733 (Sol, ronde 1, 2026-10-29). — B
508. **Een kalender met een opgeslagen lege week stopt de berekening niet.** Een kalender met `workTime` maar zonder
     enig werkblok (vijf werkdagen, zeven lege weekdagen) heeft `isHourMode` waar, dus de wachten van F6
     (`taskWithoutWorkHours`, `noWorkingHours`) laten hem door. Een taak van 2,5 werkdagen krijgt dan
     `earlyFinish === earlyStart` en staat in `cappedTaskIds`. Zo was het ook vóór F6; er is geen check voor.
     Voorstel: de lege week vastleggen in `check-schedule-errors.ts` en kiezen tussen dezelfde melding of de
     huidige cap. Gevonden in de review van #733 (Sol, ronde 1, 2026-10-29). — B
802. **Een nivelleervoorstel toepassen duurt bij 10.000 taken ruim twee seconden.** De bestaande
     `measure:large-plans`-route meet op bron `6386f95e6`, GitHub `ubuntu-22.04`, AMD EPYC 7763,
     Node 22.23.4 en Chromium 151.0.7922.34 vanaf de echte klik op *Toepassen* tot de Gantt klaar is:
     2.072,9 ms mediaan (2.057,0–2.095,9 ms, drie herhalingen). Dit is afzonderlijk van het maken van
     het voorstel; de wijziging voor 800 richt zich alleen op dat laatste. Voorstel: eerst de
     store-commit, undo-opslag en herberekening tijdens toepassen apart profileren. Ruwe gegevens en
     [run 41447162487](https://github.com/OpenAEC-Foundation/open-planner-studio/actions/runs/41447162487)
     staan bij `docs/superpowers/evidence/2026-11-02-snelheid.md`. — B
846. **VERVOLG: een externe SF-voorganger kent geen ondergrens voor de finish.** Een interne SF-relatie met lag
     legt naast de startgrens ook een ondergrens op de finish (`forwardFinishFloor` in
     `src/engine/scheduler/relationMath.ts`). Een externe SF-voorganger rekent alleen de startgrens
     (`externalForwardBound` in `CPMSolver.ts`). Gezien in `tests/planning/check-external-lag-calendar.ts`: onder
     P6, met lagkalender *24-uurs* en 2 dagen lag eindigt de taak met de interne relatie op wo 10 juni 08:00 en met de
     externe op di 9 juni 14:00. Daarom vergelijkt die check SF-voorgangers niet met een interne relatie.
     Voorstel: dezelfde finishvloer toepassen op een externe SF-voorganger. Gevonden bij keuze 9
     (`docs/relaties-tussen-projecten.md`). — B
877. **VERVOLG: onder OPS staat een mijlpaal na alleen een externe voorganger op het einde van de dag.** Regel B6
     (`milestoneWithoutPredecessorAtDayEnd`, `CPMSolver.ts:2770` in de voorwaartse stap, `noPreds`) ziet een taak
     zonder interne voorganger als een losse mijlpaal en zet haar op het blokeinde: een FINISH-mijlpaal, of een
     mijlpaal zonder opvolger. Een externe voorganger telt daar niet mee. Een mijlpaal zonder soort, gezien in
     `tests/planning/check-external-lag-calendar.ts`: projectkalender 08–16, eigen kalender 08–14, anker vr 12 juni
     16:00, FS met 6 uur lag ⇒ intern di 16 juni 08:00, extern di 16 juni 14:00. Een FINISH-mijlpaal: kalender
     ma–vr 08–16, externe SS-voorganger, anker ma 8 juni 08:00, lag 2 dagen ⇒ intern wo 10 juni 08:00, extern wo
     10 juni 16:00. Ouder dan keuze 9. Voorstel: een externe voorganger telt in B6 als voorganger. Gevonden bij de
     fix van de review van #808; het tweede geval uit de review van #808 ronde 2 (GPT-6.1-Sol, xhigh, op
     `2cdf664d0`, VERVOLG). — B
874. **VERVOLG: de geëiste finish van een dagtaak na een FF-lag staat op twee plekken.** `dayTaskRequiredFinish`
     (`src/engine/scheduler/relationMath.ts`) heeft één aanroeper, de externe voorganger; de interne FF-tak in
     `forwardHour` houdt dezelfde twee stappen (`previousBlockEndIfSame`, dan `workdayFinishNotBefore`) apart.
     Voorstel: de interne tak laten aanroepen wat de externe gebruikt, met de batterijen `cases-hours-blokgrenzen`
     en `cases-advanced-cpm` als bewijs. Uit de review van #808 (GPT-6.1-Sol, xhigh, op `446809cc2`, VERVOLG). — B
875. **VERVOLG: de externe lagkalender is niet getest met verwijderen, meer koppelingen en ongedaan maken.**
     `tests/planning/check-external-lag-calendar.ts` test de vier lagkalenders, alle types, mijlpalen en een korte
     vrijdag met één koppeling op de solver. Een koppeling verwijderen (de melding verdwijnt), twee koppelingen op
     één taak en ongedaan maken in de store ontbreken. Uit de review van #808 (GPT-6.1-Sol, xhigh, op
     `446809cc2`, VERVOLG). — S
876. **VERVOLG: in een keten in kalendertijd verliest een interne SS-relatie met lag 0 de grens van een externe
     opvolger.** Projectkalender ma–vr 08–16, geen pins. P duurt 1 uur kalendertijd (ELAPSEDTIME) en begint zo 7 juni
     22:00. P heeft een interne SS-relatie met lag 0 naar L. L duurt 24 uur kalendertijd en heeft een externe
     FS-opvolger met lag 0 en anker ma 8 juni 20:00, buiten de werktijd. L krijgt terecht −120 minuten speling. P
     krijgt late start ma 08:00, +600 minuten speling, en is niet kritiek; P had uiterlijk zo 20:00 moeten beginnen.
     Oorzaak: de interne SS-terugrekening (`src/engine/scheduler/relationMath.ts:615`, `shiftLagPred`) schuift de
     grens bij lag 0 naar het volgende werkmoment, ook als de voorganger in kalendertijd telt. Fout onder OPS, P6 en
     MS Project met de lagkalenders *Voorganger*, *Opvolger* en *Projectkalender*; met *24-uurs* klopt het. Ook zo op
     main (`c26e8a226`): geen gevolg van #808. Een fix raakt de gewone relatierekening van alle profielen en vraagt
     `measure:profiles` met het P6-corpus. Uit de review van #808 ronde 3 na de merge met #807 (GPT-6.1-Sol, xhigh,
     op `d477ac542`; door Sol als BLOKKEERT gemeld, als bestaande schuld; Trias besloot op 7 november tot VERVOLG).
     — B
878. **VERVOLG: *Project verplaatsen* is niet getest met de herkomstvelden van een externe koppeling.**
     De fixture in `tests/planning/check-move-project.ts:81` heeft geen `sourceVersion`, `anchorReadAt` en
     `sourceRef.siteFileId`, en `check-external-provenance.ts` verplaatst geen project. Een latere wijziging aan het
     verplaatsen kan die velden dus verliezen terwijl beide checks groen blijven. Voorstel: de drie waarden in de
     bestaande fixture zetten en ze controleren in het bestaande scenario met ongedaan maken. Uit de review van #809
     na de merge met #807 (GPT-6.1-Sol, xhigh, op `b570b2044`, VERVOLG). — S
882. **VERVOLG: de melding bij een harde pin zegt "negatieve speling", ook als de pin staat en de speling nul is.**
     `src/engine/scheduler/CPMSolver.ts:3478` (`registerHardPinViolation`) en `src/i18n/locales/nl/common.json:782`
     (`warnings.kind.violatedConstraint`: "Constraint {{constraint}} wordt door de logica overschreden (negatieve
     speling)"). Een harde MSO op di 2 juni 08:00 met een externe SS-opvolger (zelfde anker, één uur lag in de
     24-uurskalender): de pin blijft staan, de taak staat in `violatedConstraintTaskIds`, de externe melding noemt de
     koppeling, en de totale speling is 0 minuten. Beide meldingen zijn terecht: de pin doorbreekt de logica, de
     externe melding noemt de koppeling. Alleen de tekst van de pinmelding klopt dan niet. Zo ook op main
     (`7f0207182`). Oplossing: een tekst voor een pin die de logica doorbreekt, zonder "negatieve speling"; de
     externe melding blijft. Uit de review van #810 ronde 3 (GPT-6.1-Sol, xhigh, op `568ce4a10`). — B
884. **VERVOLG: geen test voor *Later* terwijl een broncontrole nog loopt.**
     `src/state/slices/fileSlice.ts:632` (`checkExternalSourcesOnce`) zet een bestaande balk niet meer vast in `found`;
     de eindfilter leest de actuele balken. Zo komt een balk waarop de planner tijdens de controle *Later* koos, niet
     terug. `tests/planning/check-external-source-update.ts:147` wacht de controle helemaal af vóór *Later* en raakt
     dat pad dus niet. Voorstel: twee bronnen, de controle laten wachten op de tweede (vertraagde lezing), intussen
     *Later* voor de eerste, de controle laten eindigen, en controleren dat de eerste balk wegblijft. Uit de review
     van #811 ronde 3 (GPT-6.1-Sol, xhigh, op `6407277d5`, VERVOLG). — S
970. **VERVOLG: *Bronbestand kiezen…* is niet getest in de echte desktop-app.**
     Stap 1.8 opent op de desktop de kiezer van `@tauri-apps/plugin-dialog` (`open`, filter IFC) in
     `chooseExternalSourceFile` (`src/state/slices/fileSlice.ts`); het pad gaat daarna door `parseExternalSource`.
     De rechten (`dialog:default`, en de leesrechten die de kiezer geeft) zijn niet veranderd. Getest is alleen de
     browserroute (`tests/browser/external-source-update.spec.ts`) en de store-regels; een Tauri-build is op aia nu
     niet toegestaan (zie punt 883). Controle: in de desktop-app een koppeling maken via *Bronbestand kiezen…* met
     een bestand buiten de recente bestanden, en zien dat de koppeling een pad krijgt en de balk werkt. — S
971. **VERVOLG: een koppeling met pad is in de browser niet te vernieuwen, en een koppeling zonder pad mist *Bron vernieuwen*.**
     Een koppeling die op de desktop gemaakt is, heeft een pad; de browser kan dat pad niet lezen en telt haar bij
     *Alle externe relaties vernieuwen* als niet gelezen. *Bronbestanden kiezen…* raakt alleen koppelingen zonder
     pad (een koppeling met pad wijst naar een bepaald bestand), dus die koppeling vernieuwt de planner alleen op de
     desktop. Omgekeerd toont het rechtsklikmenu van de relatiecel *Bron vernieuwen* alleen bij een koppeling met pad
     (`src/components/task-grid/FullTaskGrid.tsx`), dus een koppeling zonder pad vernieuwt de planner alleen via
     *Alle externe relaties vernieuwen*. — B
980. **VERVOLG: een bron op de site zonder leesrecht krijgt geen blijvende status *Geen toegang tot de bron*.**
     Stap 1.9 (§6.3 in `docs/relaties-tussen-projecten.md`). Lukt `open(id)` niet (`not-found`, geen recht,
     netwerk), dan houdt de koppeling haar anker en telt *Alle externe relaties vernieuwen* de bron als niet
     gelezen (`refreshAllExternalAnchors` in `src/state/slices/fileSlice.ts`). Een status die blijft staan na
     opslaan en heropenen vraagt een nieuw veld in het IFC-formaat (`OPS_ExternalLink`); dat is niet gebouwd.
     Voorstel: een veld `sourceAccess` naast `sourceMissing`, met een tekst in de tooltip en de Gantt. — S
981. **VERVOLG: stap 1.9 kent alleen de bronnen die de host bij `list` teruggeeft.**
     De route *Project op de site* (`ExternalLinkDialog.tsx`) toont wat `list({ extensions: ['ifc'] })` geeft;
     in de werkplek is dat de map van het geopende bestand. Bronnen uit een andere map of uit *Gedeeld met mij*
     (C1), een bericht van de host bij een nieuwe versie (C2, nu vraagt de app `versions(id)` bij openen en bij
     terugkeer naar het venster), wie van mij afhangt (C3), een melding aan de andere planner (C4) en doorklikken
     (C5) wachten op de SuperCloud (deel 2 en 3 van §9). — S
982. **VERVOLG: stap 1.9 is niet getest met de echte werkplek of de SuperCloud-vorm van de host.**
     De browsertest (`tests/browser/external-source-update.spec.ts`, blok *bron op de site*) gebruikt de nep-site
     in de `storage`-vorm. Niet getest: de SuperCloud-vorm (`fakeSiteShape=supercloud`, versies als getal via
     `superCloudHost.ts`), een `open` met `readOnly: true` of zonder versie, en hoe de werkplekbrug `list` en
     `versions` invult (VERMOED in §3.3). Controle: dezelfde route met `?fakeSite=1&fakeSiteShape=supercloud`, en
     één keer in de werkplek met twee projecten in één map. — S
983. **VERVOLG: een koppeling op de site mist *Bron vernieuwen* in het rechtsklikmenu.**
     Net als een koppeling zonder pad (punt 971) toont `src/components/task-grid/FullTaskGrid.tsx` *Bron
     vernieuwen* alleen bij een koppeling met pad. Een koppeling op de site vernieuwt de planner via de balk of via
     *Alle externe relaties vernieuwen*. Voorstel: één actie per bronplek (`ExternalSourceLocator`) in de store, en
     het menu-item voor elke plek die de app kan lezen. — B
984. **VERVOLG: een koppeling op de site is in de desktop-app en via MCP niet te vernieuwen.**
     De desktop-app en de headless MCP-server hebben geen site (`getSiteStorage` geeft daar `null`). Daar houdt een
     koppeling met `siteFileId` haar anker: *Alle externe relaties vernieuwen* telt haar als niet gelezen, en
     `planner_refresh_external_links` (`src/services/mcp/tools/externalLinkTools.ts`) slaat haar over en telt haar
     als `siteLinks`. Een bron met pad of uit de browser raakt haar niet, ook niet bij hetzelfde project-id
     (`linkMatchesSource`). Voorstel, als dat gewenst is: een MCP-tool in de site-app die de site leest. — B
973. **VERVOLG: onthouden handvatten van bronbestanden worden nooit opgeruimd.**
     `src/services/fileAccess/externalSourceHandles.ts` bewaart per project-id één handvat in IndexedDB
     (`ops-external-sources`). Een handvat blijft staan als geen enkele koppeling het project nog gebruikt, en
     ook als het bestand weg is. Dat kost alleen opslag; lezen gebeurt alleen voor een project met een koppeling.
     Mogelijke oplossing: opruimen bij het verwijderen van de laatste koppeling, of na een leesfout. — B
974. **VERVOLG: twee bronbestanden met hetzelfde project-id zijn in de browser niet te onderscheiden.**
     Een koppeling zonder pad herkent haar bron alleen op project-id, en de app onthoudt één handvat per
     project-id (het laatst gekozen bestand). Een kopie van een bronproject (zelfde project-id, ander bestand)
     vervangt dus het handvat van het origineel. Op de desktop houdt het pad ze uit elkaar. Zo besloten in keuze 4
     (`docs/relaties-tussen-projecten.md`, 5.4); stap 1.9 (site) houdt ze uit elkaar met `siteFileId`. — B
975. **VERVOLG: *Afhankelijke projecten zoeken…* leest geen submappen.** Stap 1.11 leest alleen de `.ifc`-bestanden
     direct in de gekozen map (`src/services/fileAccess/dependentFolder.ts`, `readDependentFolder`). Staan de
     projecten van andere partijen elk in een eigen submap, dan vindt de app ze niet. Bewust zo gebouwd (opdracht
     stap 1.11). Voorstel: een vinkje *Ook submappen*, met een grens op diepte en aantal bestanden. — S
976. **VERVOLG: afhankelijke projecten zitten niet in de MCP-tools.** De zoekactie, het resultaat bij de taak en de
     waarschuwing vóór opslaan bestaan alleen in de app. `planner_*` kan niet zoeken en ziet het resultaat niet; MCP
     slaat op zonder waarschuwing (zoals AutoSave). Buiten stap 1.11 gehouden (opdracht). Voorstel: een leestool
     die per taak de gevonden koppelingen geeft, en een veld in de opslaantools met de te krappe ankers. — S
977. **VERVOLG: in Chromium zoekt de app bij openen alleen met blijvende maptoegang.** Het maphandvat staat per
     project-id in IndexedDB; op de achtergrond leest de app het alleen bij `queryPermission` = `granted`
     (`src/state/dependentProjectsSearch.ts`, `autoSearchDependentProjects`). Na een herstart van de browser is dat
     meestal `prompt`, en dan gebeurt er niets tot de planner opnieuw zoekt. De knop opent dan de mapkiezer, die bij
     de onthouden map begint. Voorstel: bij `prompt` een kleine balk *Afhankelijke projecten opnieuw zoeken* die met
     één klik `requestPermission` vraagt. — S
978. **VERVOLG: *Afhankelijke projecten zoeken…* is niet getest in de echte desktop-app.** De Tauri-route (mapkiezer
     met `directory: true`, `readDir` en `readTextFile` op een map buiten de thuismap, `persisted-scope` na een
     herstart, het pad als `OPS_ProjectSettings/DependentProjectsFolder`) is alleen gebouwd en getypecheckt. Getest
     zijn de regels (`check-dependent-projects.ts`), de rondgang van het pad (`check-ifc-roundtrip.ts`) en de
     browserroute met een stub van `showDirectoryPicker` (`external-source-update.spec.ts`). Testplan: map kiezen,
     opslaan, app herstarten, het project openen en zien dat het blok *Afhankelijke projecten* vanzelf gevuld
     wordt; ook met een map op een andere schijf. — S
979. **VERVOLG: het zoekresultaat van afhankelijke projecten veroudert stil.** Het resultaat is van het moment van
     zoeken (bij openen of met de knop). Slaat de andere planner daarna een nieuwe versie op, of vernieuwt hij zijn
     ankers, dan rekent de waarschuwing vóór opslaan nog met de oude ankers, tot er opnieuw gezocht wordt. Zonder
     cloud krijgt de andere planner ook geen bericht (keuze 3: alleen met de SuperCloud, deel 3). Voorstel: de
     gevonden bestanden opnieuw lezen vlak vóór de waarschuwing (wijzigingstijd vergelijken), of de map bewaken
     zoals stap 1.6. — S
990. **VERVOLG: een late IndexedDB-fout kan de verbinding van een nieuwe poging uit de cache halen.** `openDb`
     (`src/utils/idb.ts`) haalt een geblokkeerde aanvraag A uit de cache, zodat een nieuwe poging B kan starten. Komt
     daarna alsnog `onerror` van A, dan verwijdert de foutafhandeling blind de cache-entry van B; de volgende aanroep
     opent dan een derde verbinding (review #858, ronde 2, nagebootst). Geen dataverlies of gewoon optreden
     aangetoond. Voorstel: alleen verwijderen als de cache nog naar deze aanvraag wijst, zoals `openDbStores` al
     doet. — B
991. **VERVOLG: de gedeeltelijke herkeuze van bronbestanden heeft geen test van de gebruikersroute.** De planning-check
     test alleen `remainingUnreadSources`; het browserscenario kiest de enige bron zonder pad opnieuw. Niet getoetst:
     twee bronnen zonder pad, alleen A kiezen ⇒ B blijft geteld en *Bronbestanden kiezen…* blijft; daarna B kiezen
     ⇒ de knop verdwijnt (review #858, ronde 2). Voorstel: het bestaande browserblok in
     `tests/browser/external-source-update.spec.ts` zo uitbreiden. — B
992. **VERVOLG: de balk op de site kan een versie noemen die de app niet las.** In de controle op nieuwe versies
     (`fileSlice.ts`, rond regel 782) krijgt de balk op de site de versie uit `versions(id)`, ook als `open(id)` een
     oudere versie met een ander anker gaf. *Later* zet dan die nieuwere versie op afgehandeld, en de volgende
     controle leest de echte nieuwe versie niet meer: geen balk (review #859, ronde 2, nagebootst: koppeling op
     versie 0, `versions` geeft 2, `open` geeft 1). Alleen de tak zonder ankerwijziging onthoudt de echt gelezen
     versie. Treedt alleen op als de site op `versions` en `open` verschillende antwoorden geeft. Voorstel: balk en
     afhandeling aan de gelezen versie koppelen, of de balk uitstellen tot beide antwoorden gelijk zijn. — B
993. **VERVOLG: na een mislukte keuze van bestand B in de browser blijft bestand A gekozen.** In
     `ExternalLinkDialog.tsx` (`chooseFile`, bij `chosen.kind === 'failed'`) zet OPS alleen de foutmelding; `picked`
     blijft A. Na het kiezen kan de planner met Enter A bewaren, bij toevoegen en bij bewerken (review #859, ronde 2;
     ook al zo in #858). A.ifc blijft zichtbaar als keuze, dus de planner ziet wat hij bewaart. Voorstel: bij een
     leesfout van B de oude keuze wissen; bij annuleren de oude keuze houden. — B
994. **VERVOLG: dode site-tak in `sourceVersionAt`.** `sourceVersionAt` (`fileSlice.ts`, rond regel 714) heeft een
     tak voor een bron op de site, maar de enige aanroeper handelt die bron al apart af (review #859, ronde 2).
     Voorstel: de tak schrappen; de helper voor pad en project blijft. — B
995. **VERVOLG: een mislukte controle vóór opslaan valt stil terug op de oude datums.** `settleDependentAnchors`
     (`fileSlice.ts`) vangt elke fout bij schrijven, teruglezen of doorrekenen van de kopie af en vergelijkt dan met
     de huidige taken: de vergelijking die zonder F5 een te krap anker mist (review #857, ronde 1). Met een
     ingespoten leesfout (vijf naar tien dagen, opslaan zonder F5): geen vraag, het bestand wordt geschreven, geen
     melding (review #857, ronde 2). Geen gewoon project gevonden dat die fout vanzelf geeft. Voorstel: in die
     fouttak niet vergelijken, maar melden dat de controle niet kon. — B
996. **VERVOLG: gewoon opslaan kost extra tijd zodra er afhankelijke projecten gevonden zijn.** De controle vóór
     opslaan schrijft het IFC, leest het terug en rekent het door op een kopie; daarna schrijft de opslagroute het
     IFC nog eens. Gemeten in Node, 1000 taken: 486 ms extra (review #857, ronde 2); geschat bij 10.000 taken
     ongeveer 2 s, op de hoofdthread. Het loopt alleen met minstens één gevonden koppeling, maar dan bij elke opslag
     met de hand, ook als geen anker verandert. Voorstel: één IFC-tekst maken, die controleren en dezelfde tekst
     wegschrijven, met een controle dat de documentstand na de asynchrone stappen nog geldt. — B
985. **VERVOLG: `planner_refresh_external_links` volgt het vinkje *Ankers uit geopende documenten halen* niet
     (stap 1.7).** De MCP-tool ververst altijd uit het opgeslagen bestand, ook als het vinkje in het project aan staat
     en de bron open is met niet-opgeslagen wijzigingen (`src/services/mcp/tools/externalLinkTools.ts`). Ze meldt ook
     niet dat de bron open staat met niet-opgeslagen wijzigingen. Headless heeft geen tabbladen; in de app kan het
     wel (`openSourceDocument` en `externalSourceFromOpenDocument` in `src/state/openSourceDocument.ts`). Bewust buiten
     stap 1.7 gelaten (opdracht). Voorstel: in de app het vinkje volgen, en in de uitslag van de tool zeggen welke
     bronnen uit een geopend document kwamen. — B
986. **VERVOLG: een geopende bron die niet te lezen is, krijgt geen melding (vinkje uit).** `refreshAllExternalAnchors`
     en `refreshExternalAnchorsFrom` (`src/state/slices/fileSlice.ts`) melden een geopend brondocument met
     niet-opgeslagen wijzigingen alleen voor een bron die ze lazen: de melding zegt dat het anker uit de opgeslagen
     versie komt. Is het bestand niet te lezen (geen toegang, weg), dan telt de uitslag het als niet gelezen, ook als
     het document open staat. Met het vinkje *Ankers uit geopende documenten halen* aan leest de app zo'n bron uit
     het geopende document. Voorstel: bij het vinkje uit in de melding noemen dat het vinkje de bron wel kan lezen. — S
987. **VERVOLG: twee geopende documenten met hetzelfde project-id geven geen melding (stap 1.7).** Bij een bron zonder
     pad herkent `openSourceDocument` (`src/state/openSourceDocument.ts`) het geopende document op project-id. Passen
     er twee (bijv. een kopie die ook open staat), dan kiest de app geen van beide: geen melding, het anker uit het
     bestand. Voorstel: in de browser het onthouden bestandshandvat vergelijken met het handvat van het document
     (`isSameEntry`). — S
988. **VERVOLG: verversen uit een geopend document is niet getest in de echte desktop-app.** Stap 1.7 herkent een bron
     met pad op het genormaliseerde pad van het document. `check-external-open-source.ts` toetst dat met een nep-lezer
     en de browsertest met een bron zonder pad (OPFS). Niet getoetst: twee bestanden open in de Tauri-app, met een pad
     in een andere schrijfwijze (hoofdletters op Windows, een symbolische link). — S
1066. **VERVOLG: het vinkje *Ankers uit geopende documenten halen* omzetten start geen controle.** Toepassen in
     *Projectinstellingen* (`applyProjectInfo`) laat de balken staan zoals ze zijn. Een balk uit een geopend
     document blijft na *uit* staan, en na *aan* komt de balk pas bij de volgende controle (document openen, wisselen
     of terug in het venster; `useExternalSourceCheck`). *Bekijken* op zo'n oude balk na *uit* leest niets
     (`readExternalSourceUpdate` geeft `null`, want die volgt het vinkje); de volgende controle haalt de balk weg.
     Nagespeeld in de review na de ombouw van #860 (proef P4, Claude Opus 5.5, xhigh). Voorstel: na het omzetten van
     het vinkje de controle starten (`checkExternalSources`). — B
1067. **VERVOLG: met het vinkje aan leest elke controle elk geopend brondocument met wijzigingen opnieuw.**
     `checkExternalSourcesOnce` (`src/state/slices/fileSlice.ts`) schrijft het geopende document per bron naar een
     IFC-tekst, leest die en rekent hem door (`externalSourceFromOpenDocument`), bij elk openen, wisselen en terugkeren
     naar het venster. Bij een groot bronproject kost dat tijd op de hoofdthread. Niet gemeten. Schatting van de
     review na de ombouw van #860: volgens de nulmeting (`docs/superpowers/evidence/2026-11-02-snelheid.md`) kost
     openen bij 5.000 taken ongeveer 1,9 s en opslaan 0,39 s, dus per controle ruim 2 s op de hoofdthread. Voorstel:
     het voorstel per brondocument onthouden zolang dat document niet verandert (bijv. op de referentie van zijn
     takenlijst). — S
1068. **VERVOLG: de balk uit een geopend document zegt dat de niet-opgeslagen wijzigingen de ankers veranderen, ook
     als het verschil uit een opgeslagen versie komt.** Met het vinkje aan vergelijkt de controle het geopende
     document met het plan. Wijkt een opgeslagen versie van de bron al af van het plan, en heeft de bron daarna ook
     wijzigingen die nog niet opgeslagen zijn (bijv. alleen een andere taaknaam), dan zegt de balk "… is open met
     niet-opgeslagen wijzigingen die de ankers veranderen" (`ExternalSourceNotice.tsx`, sleutel
     `externalLinks.newOpenDocument`). *Bekijken* heet dan nog "Nieuwe versie van {{file}}" (de titel in
     `ExternalSourceReviewDialog.tsx`). Na de fix voor *Later* (review na de ombouw van #860) blijft dit over als de
     planner geen *Later* koos op de gewone balk: de bron is opgeslagen en daarna weer gewijzigd voordat het plan
     controleerde, of de planner zette een *Accepteren* terug met Ctrl+Z. Een derde route (proef Q5 in de tweede
     review na de ombouw): *Later* op de gewone balk voor v2, dan *Later* op een balk uit het geopende document met
     een ander anker, dan met Ctrl+Z in de bron terug naar het anker van v2 zonder op te slaan. De balk uit het
     geopende document komt dan terug met deze tekst, terwijl het verschil uit de opgeslagen v2 komt. Voorstel: een
     neutrale tekst ("De ankers uit het geopende document {{file}} wijken af van je planning.") en een eigen titel
     voor *Bekijken*. — B
1069. **VERVOLG: *Later* op een balk uit een geopend document wist *Later* op een opgeslagen versie.**
     `dismissExternalSourceUpdate` (`src/state/slices/fileSlice.ts`) zet ook bij een balk uit een geopend document
     `settledSourceVersions` op `update.version`, en dat is daar de vingerafdruk `open:…`. Proef Q5 (tweede review
     na de ombouw van #860, Claude Opus 5.5): bron opgeslagen als v2, *Later*; bron gewijzigd naar een ander anker,
     balk uit het geopende document, weer *Later*; bron met Ctrl+Z terug naar het anker van v2 en gesloten zonder
     opslaan. Dan komt de balk voor v2 terug, hoewel de planner daar al *Later* koos. De gids zegt dat de balk pas
     terugkomt bij een volgende versie. Zeldzaam (twee keer *Later* en daarna de wijzigingen weggooien), en B
     verandert niets zonder klik. Voorstel: `settledSourceVersions` alleen zetten als `update.openDocumentId`
     ontbreekt, met een test zoals Q5. — B
1070. **VERVOLG: *Alle externe relaties vernieuwen* kijkt na het lezen opnieuw welke bronnen open zijn.** Sinds de
     hulpfunctie `readPreferringOpen` (`src/state/slices/fileSlice.ts`) legt de app de geopende documenten niet
     meer vast vóór `await readExternalProjectSources`; `openDirtySource` kijkt daarna opnieuw. Was een bron aan
     het begin open met wijzigingen en daarna niet meer (bijv. het vinkje of de bron veranderde tijdens een
     toestemmingsvraag in de browser), dan telt die bron als niet gelezen, waar de app vroeger de momentopname
     las. Niet nagespeeld; het gevolg is een eerlijke melding "niet gelezen". Voorstel: de geopende documenten
     weer vóór de eerste `await` vastleggen. — S
1960. **De herschaalregel van een contour bij een duurwijziging is niet tegen MS Project nagemeten.**
      `rescaleContourForDuration` (`src/engine/contour/contourEngine.ts`) rekt de contour proportioneel mee en
      behoudt het werk alleen bij vast werk; dat is overgenomen als gedrag van MS Project bij een toewijzing met
      *Contoured* (`docs/adr/0003-contour-herschalen-bij-duurwijziging.md`), zonder meting op een MSP-bestand.
      Gezien in het commentaar dat de regel zo beschreef. — S

1965. **Een werkelijke datum na het laatste werkblok van haar dag blijft rauw staan, buiten werktijd.**
     `snapActualForward` (`src/engine/scheduler/CPMSolver.ts:633`) snapt een werkelijke start vooruit, maar verwerpt
     de snap als die op een andere kalenderdag landt. Een start om 20:00 op een dag die om 17:00 eindigt, blijft dus
     20:00: geen werkmoment, wel de dag die MS Project opsloeg. Het oude commentaar noemde dit een ongetoetste
     voortzetting van de dagregel; geen corpusbestand heeft zo'n datum. Gelezen in de code, niet nagespeeld. — S
1966. **Met `startToStartLagFrom` = `actualStart` begrenst een SS-relatie de lopende voorganger achterwaarts niet,
     terwijl P6 hier niet gemeten is.** `src/engine/scheduler/CPMSolver.ts` slaat zo'n relatie in de late pass
     over, omdat ze voorwaarts aan de statusdatum hangt (`inProgressStartLagAnchor`). Geen P6-orakel heeft
     `sched_lag_early_start_flag` = N; het oude commentaar noemde het "[VERMOED] intern consistent". — S
1967. **Een hammock die tegelijk mijlpaal is, volgt de MSP-regel voor momenten niet.** `hammockEarlyStart`
     (`src/engine/scheduler/CPMSolver.ts`) eindigt met de kale `snapOnOrAfter`, niet met de
     mijlpaalbewuste `snapSuccessorEarlyStart`; een moment op een blokeinde schuift zo naar het volgende blokbegin.
     Het oude commentaar noemde de combinatie pathologisch en "bewust niet gefixt"; `.mpp` en MSPDI schrijven haar
     niet. Gelezen in de code, niet nagespeeld. — S
1968. **De statusdatumvloer van een niet-gestarte taak snapt in de projectkalender, niet in de kalender van de
     taak.** `prepareSolve` snapt de statusdatum op de projectengine (`src/engine/scheduler/CPMSolver.ts`), en de
     vloer zet `earlyStart = dataDate` zonder snap in de eigen kalender. Bij een taakkalender met andere
     werkblokken is die vroege start geen geldig startmoment van de taak (zie `msp-06` in `cases-msp-pariteit.json`).
     In de code gezien. — B
1982. **De zoekgrens van de nivelleerder volgt de taakduren, niet de lengte van een periode zonder capaciteit; een
     taak kan `NO_WINDOW_IN_HORIZON` krijgen terwijl er verderop wel een venster is.** `levelResources`
     (`src/engine/scheduler/ResourceLeveler.ts`) zet `scanLimit` op de som van de `scheduleDuration` van de taken in `tasks`,
     mijlpalen niet meegeteld, plus een marge (`Math.max(totalWork + 10, 30)`), geteld in kandidaatstappen. Ligt het eerste vrije venster na een
     lange periode zonder capaciteit, dan stopt de scan eerder. Proef van de reviewer (GPT-6.2-Sol, review van #1160):
     een taak vanaf 1 juni op een resource met capaciteit nul tot 20 juli gaf `NO_WINDOW_IN_HORIZON`, en op 20 juli
     paste dezelfde taak op dezelfde resource. Ook stapt een kalendertijdtaak per kalenderdag, en de pauzedagen van een
     gesplitste taak zitten niet in haar `scheduleDuration`. Zie ook 1984. — B
2108. **VERVOLG (#1166, ook op main): een nivelleerpauze kan bij een einde-eindetaak de gekozen werkdag wijzigen.**
     In de gerichte storeproef met twee werkdagen uitloop en een gesloten kraankalender op dinsdag en donderdag
     kiest het voorstel woensdag en vrijdag. Na Toepassen werkt de taak op dinsdag en donderdag. De vertraging
     gebruikt het startanker van vóór het invoegen van de pauze. Onderzoek de kandidaat opnieuw met de gekozen
     pauze voordat de vertraging wordt opgeslagen. — S
2110. **VERVOLG (#1166, ook op main): de terugrekening kan bij een einde-einderelatie een geldige start op het
     exacte dageinde overslaan.** Als de opvolger 480 minuten nivelleervertraging heeft, haalt een urentaak die
     dinsdag om 16:00 begint diens eindgrens. Dinsdag 15:59 en woensdag 08:00 schenden de grens. Bij de laatstgenoemde
     start geeft de terugrekening dinsdag 13:00 als late start. Deel de duurberekening met de voorwaartse pass
     en toets het exacte dageinde als een afzonderlijke overgang. — B
1984. **De reden bij een onopgelost nivelleerconflict kan wijzen naar iets wat verderop wel past.** `reasonFor`
     (`src/engine/scheduler/ResourceLeveler.ts`) kiest bij een ingesteld uitloopplafond, na `INTRINSIC_OVERRUN`,
     `CEILING_UNREACHABLE` zodra de eerste kandidaat na het venster ligt, vóór de vraag of alleen het poolgrootboek de kandidaten afwees (`poolBlockedOnly`), en `CALENDAR_MISMATCH`
     als geen van de gescande kandidaten op de kalender paste, vóór de uitgeputte zoekgrens. Proeven van de reviewer
     (GPT-6.2-Sol, review van #1160): via `computeDistribution` boekte een gepind document de kraan op 3 augustus vol,
     en een tweede document had een taak met een deadline op 1 juni. Met een plafond van 5 dagen kwam
     `CEILING_UNREACHABLE`, terwijl alleen het poolgrootboek die kandidaat afwees; met 60 dagen schoof de taak één
     werkdag en verdween het tekort. Een resourcekalender die op 20 juli weer opengaat, gaf bij een scan vanaf 1 juni
     `CALENDAR_MISMATCH`, terwijl dezelfde taak op 20 juli paste. Zie ook 1982. — B
2321. **Na het wissen van een nivelleerpauze kan een splitgat uit een import op een latere plek blijven staan.**
     `scatterSlot` (`src/engine/scheduler/ResourceLeveler.ts`) telt een ingevoegde pauze op bij de `afterMinutes` van
     elk later gat, ook van een gat zonder `source: 'leveling'`. `clearLevelingGaps` (`src/utils/taskDefaults.ts`)
     haalt daarna alleen de gaten met `source: 'leveling'` weg en zet de andere niet terug. Nagespeeld met een
     zelfgemaakt IFC door de echte lezer en schrijver, met `allowSplits` en een uitloopplafond: de nivelleerder voegde
     een pauze in vóór een bestaand importgat, waardoor dat van 960 naar 1440 minuten ging; na toepassen, de
     nivellering wissen, opslaan en heropenen stond er nog 1440, en de taak werkte op woensdag in plaats van
     donderdag. De nivelleerdialoog en MCP bieden `allowSplits` samen met een uitloopplafond niet aan. — B
1993. **De gewone ALAP-stap met de duur van een niet-gestarte taak is niet tegen het P6-corpus gemeten.**
     `placeUnstartedAlap` (`src/engine/scheduler/CPMSolver.ts`) plaatst een niet-gestarte ALAP-taak sinds de aanval
     na #600 met haar duur tot de grens van haar opvolgers, niet meer in hele werkdagen. Onder het P6-profiel volgt
     een ALAP-taak op een kalender zonder eigen werkblokken die stap, omdat C14 daar niet geldt (ADR 0182). Het
     commentaar bij `p6AlapPositionedFromSuccessors` in `src/types/project.ts` meldde dat de corpusmeting daarvan
     openstond. — S

1999. **Een splitsbewerking op een lopende taak met een expliciete restduur schuift de rest niet mee met de nieuwe
     duur.** `applyTaskSplits` (`src/state/splitMutations.ts`) roept na een gewijzigde werkduur `settleDurationEdit`
     aan, maar niet `settleEditedDuration` (`src/engine/work/workRuleApply.ts`), de stap die bij een duurbewerking op
     een lopende taak de rest met het duurverschil verschuift. `followRemainingOfUnstartedTask` in
     `settleDurationEdit` werkt alleen op een taak zonder voortgang en zonder werkelijke datums. Gezien in de code; spec
     taaktypes §3.5 noemt dezelfde uitzondering (VERVOLG op #380). Proef van de reviewer (GPT-6.2-Sol, review van
     #1173): een taak van 4 d op 50 %; `setTaskSplits` maakte de duur 5 d terwijl restduur en restwerk op 2 d en
     960 min bleven, en `updateTask` gaf op dezelfde uitgangstoestand 3 d en 1440 min. — B

2000. **Voortgang terugzetten kan het totale werk van een toewijzing laten groeien.** `settleProgressWork`
     (`src/engine/work/workRuleApply.ts`) schaalt het restwerk met de nieuwe restduur en zet het verrichte werk op wat
     van het oude totaal overblijft, met 0 als ondergrens. Proef van de reviewer (GPT-6.2-Sol, review van #1173): een
     taak van 4 werkdagen op 50 %, restwerk op 24 u gezet (16 u verricht, 24 u rest); daarna voortgang naar 0 % gaf
     0 u verricht en 48 u rest, ook na herlezen van de geschreven IFC. — B

2001. **Een tijdpatch laat `progressBeforeRecalculation` vallen.** `mergeTaskTime` (`src/utils/taskDefaults.ts`) somt
     de velden op die het samenvoegt, en `progressBeforeRecalculation` staat er niet bij. Een script gaf voor een basis
     met dat veld geen `progressBeforeRecalculation` terug, met een patch `{ completion: 0.6 }` en ook met een patch die
     het veld zelf meestuurt. `taskSlice.updateTask` en `draft.updateTaskFields` (`createMcpTransactions.ts`) zetten bij
     een tijdpatch de samengevoegde tijd (`mergeTaskUpdate`); Taak bewerken zet het veld met
     `rememberProgressBeforeRecalculation` op de tijd die het aan `updateTask` geeft (`state/taskDialogSave.ts`). De
     voortgangsroute van het eigenschappenpaneel (`commitProgressEdit` in `taskSlice.ts`) en `draft.patchTaskFields`
     gebruiken `mergeTaskTime` niet. Een proef via de schrijffuncties liet de basis verdwijnen via de opslag van Taak
     bewerken en via `draft.updateTaskFields` met een tijdpatch, en staan via het paneel en via `draft.patchTaskFields`
     met een patch die duur en kalender niet verandert (een andere `calendarId` wist het daar met
     `invalidateForTimeBaseChange`, punt 2002). Wat dat in de planning doet, is niet nagespeeld. — B

2002. **Een kalenderwissel van een urentaak wist de bevroren kalenderwandelingen via de ene route wel en via de andere
     niet.** `taskSlice.updateTask`, `draft.updateTaskFields` en `draft.patchTaskFields` (`createMcpTransactions.ts`)
     roepen bij een andere `calendarId` `invalidateForTimeBaseChange` aan, dat `timephasedDurationWalks` met
     `workMinutes` en `progressBeforeRecalculation` wist. `setTaskCalendar` roept zelf `clearTimephasedWindow` en
     `clearLevelingGaps` aan, en `settleCalendarChange` keert voor een urentaak terug zonder iets te wissen. Een proef
     via de schrijffuncties op een urentaak met bevroren wandelingen: `setTaskCalendar` hield de wandelingen en de
     voortgangsbasis en wiste de nivelleergaten; de drie andere routes wisten wandelingen en voortgangsbasis. Bij een
     dagtaak waarvan de werkdriehoek de duur verandert, bereikt `setTaskCalendar` via `settleDurationAftermath` wel
     `invalidateForTimeBaseChange`; dat is niet nagespeeld. — B

2107. **VERVOLG (#1167): een lokaal tekort markeert volledige boekingen op het poolitem als onvolledig.**
     `computeDistribution` zet `afterIncomplete` gelijk aan `hasShortfall`, ook als de overbezetting
     alleen een lokale resource raakt en `afterLoadByDay` alle boekingen op het gekozen poolitem bevat.
     De geplande verdelerdialoog hoort een aanduiding van ontbrekende boekingen alleen te tonen wanneer
     er werkelijk boekingen ontbreken. Het lokale tekort hoort Toepassen te blijven blokkeren. — S

2109. **VERVOLG (#1167, ook op main): een taak met prioriteit 1000 kan Toepassen blokkeren terwijl haar lokale
     conflict in de proefberekening verdwijnt.** Een gepinde taak met kraan en machine blijft op dinsdag, terwijl
     een opvolger buiten de scope pas donderdag machinevraag heeft. De pincontrole van `ResourceLeveler` telt de
     machinevraag van de opvolger mee uit de voorlopige dinsdagboeking en laat die conflictmelding staan. Toets
     de lokale pinmelding op de proefbezetting met behoud van de afzonderlijke pooltoets. — S

2306. **Een mijlpaal met duur en een expliciete mijlpaalsoort krijgt als opvolger de grensregels van een
     nulduurmijlpaal.** `relationBoundaryFlags` (`src/engine/scheduler/relationMath.ts`) leest voor de voorganger de
     duur (`scheduleDuration <= 0`), maar voor de opvolger `isMilestone` met `milestoneKind`. Een proef door de solver:
     een START-mijlpaal van 1 uur kreeg na een FF-relatie een venster van 10:00 tot 11:00; met dezelfde duur en een
     automatische soort was het 09:00 tot 10:00. Haar eigen FS-opvolger volgde in beide gevallen haar echte finish. In
     de code is dat de FF-tak van `forwardHour`, die bij `succIsStartMs` de start op de geëiste finish zet (strikt
     erna, of bij een voorganger in de dagenmaat midden in een werkblok op dat moment zelf), zonder de duur af te
     trekken. De combinatie kan ontstaan via IFC (`ifcPsets.ts` schrijft en
     leest `MilestoneKind` voor elke taak met `isMilestone`, zonder duurtoets; zie ook 1042), via MCP (`taskFields.ts`
     zet `milestoneKind` zonder duurtoets) en via de MSPDI-lezer met een expliciete OPS-markering
     (`explicitOpsMilestoneKind` in `mspdiReader.ts`, zonder duurtoets). Elders plant de solver een mijlpaal met duur
     als duurtaak (`isZeroDurationMilestone`). De volledige voorwaarden van die grensregels staan in ADR 0271. — B

2307. **Een opvolger in kalendertijd na FS met een lag in werktijd komt op het volgende werkmoment van haar eigen
     kalender.** Bij SS, FF en SF slaat `forwardHour` (`src/engine/scheduler/relationMath.ts`) voor een opvolger in
     kalendertijd de normalisatie op haar kalender over (ADR 0273); bij FS gaat de grens door
     `finishStartLaggedStart` naar `se.nextWorkInstant`. `msp-42-z11-punt2-elapsed-opvolger-uitgesloten` in
     `cases-msp-pariteit.json` legt bij lag 0 maandag 08:00 vast. Een proef door de solver met 30 werkminuten lag op
     een 24-uurslagkalender gaf na de lag vrijdag 17:30; daarna zette de kalender van de opvolger haar op zaterdag
     08:00. Die tweede stap wijkt af van ADR 0016: een kalendertijdtaak snapt niet naar werktijd waar het om haar eigen
     planning gaat. Of FS zonder lag ook de eerste normalisatie op de lagkalender hoort over te slaan, is open. Zie ook
     155 (lag in kalendertijd). — B

2308. **Een SF-relatie naar een hammock krijgt geen finishvloer, en de hammock kan vóór de SF-eis eindigen.**
     `hammockEarlyFinish` (`src/engine/scheduler/CPMSolver.ts`) zet de SF-grens met `forwardConstraint` om naar een
     start en die met `finishFromStart` naar een finish, zonder `forwardFinishFloor`. Een proef door de solver met
     dezelfde SF-driver als `msp-35-z10-sf-weekendgrens`: de gewone taak eindigt maandag 08:00, dezelfde taak als
     hammock vrijdag 17:00. Dat schendt de finishgrens van de driver, die volgens ADR 0023 ook voor een hammock geldt
     (haar vroege finish is het maximum van de grenzen uit haar FF- en SF-voorgangers). — B

2309. **Een lopende opvolger van een SF-relatie krijgt de SF-finishvloer niet.** De voortgangstak van `forwardPass`
     (`src/engine/scheduler/CPMSolver.ts`, `isPinnedInProgress`) gebruikt de relatiegrens voor het restwerk, maar legt
     de vroege finish vast zonder de al berekende `sfFinishFloor`. Een proef door de solver, met behoud van
     relatielogica, een statusdatum op donderdag 13:00 en acht uur restwerk: de SF-relatie verschoof de finish van
     vrijdag 12:00 naar vrijdag 17:00, terwijl de SF-eis op maandag 13:00 lag. Zie ADR 0275. — B

2322. **De belasting van opgeslagen werk kan bij een gestarte dagtaak een ander totaal tellen dan verricht plus
     resterend.**
     `assignmentDayUnits` (`src/engine/scheduler/ResourceLoad.ts`) leidt bij een toewijzing met `remainingWorkMinutes`
     en zonder `actualWorkMinutes` het verrichte deel af als de duur min `remainingDaysOf`. Die functie rondt zonder
     `remainingTime` de rest `scheduleDuration × (1 − completion)` af op hele dagen (en een urentaak zonder
     `remainingMinutes` op hele minuten); de solver in de dagenmaat en `remainingMinutesOf` (`workRuleApply.ts`) ronden niet af (in de minutentak rondt de
     solver wel af), zodat het afgeleide deel te groot of te klein kan uitvallen. Een
     proef met `assignmentDayUnits`: een dagtaak van 5 dagen uit `createDefaultTaskTime`, `completion` 0,32,
     `actualStart` gezet, geen `remainingTime`, inzet 1, `remainingWorkMinutes` 1632 (3,4 dagslots van 480 minuten)
     en geen `actualWorkMinutes` gaf een som van 5,4 dagslots in plaats van 5. Met `remainingTime` 3,4 of met
     `actualWorkMinutes` 768 was de som 5. Nagespeeld op een kalender van acht uur met dezelfde invoer: `computeResourceLoad` gaf
     43,2 uur, het histogramrapport vijf overbezette dagen bij capaciteit 1, en `contourDayModel` dezelfde verhoogde
     inzet. Een bestand of invoerroute die een taak zonder `remainingTime` én een toewijzing zonder
     `actualWorkMinutes` oplevert, is niet gevonden; de getoetste voortgangsinvoer vult `remainingTime` zelf in. — B

2323. **De urendialoog telt bij een toewijzing zonder contour het verrichte werk als resterend.** `contourDayModel`
     (`src/engine/contour/contourDays.ts`) neemt zonder bestaande contour voor het verrichte deel nul en voor het
     resterende deel de hele belasting van de toewijzing; `ContourDialog.tsx` schrijft bij *Toepassen* de perioden uit
     dat model. Nagespeeld via de store: een taak van vijf dagen, één arbeidsresource op inzet 1, 32 % voortgang en
     *Vaste duur en werk*; de toewijzing had 12,8 uur verricht en 27,2 uur resterend werk. *Urenverdeling…* rekende
     40 uur resterend en toonde geen verricht werk. Na ongewijzigd *Toepassen*, IFC schrijven en teruglezen had de
     contour alle 40 uur als `remaining`, naast de twee ongewijzigde werkvelden. Niet in de browser nagespeeld.
     Issue #1224. — B

2326. **In "datums zoals opgeslagen" kan het projecteinde een moment noemen dat vóór het einde van een dagtaak ligt.**
     `cpmResultFromRecorded` (`src/engine/scheduler/recordedDates.ts`) kiest `projectEnd` als het grootste `finish`
     met een tekstvergelijking, zodat bij een mix van datums zonder tijd en momenten een moment op dezelfde dag wint.
     Een einde zonder tijd geldt elders als het einde van die werkdag (`projectDurationOf`). Nagespeeld met een proef
     op de standaardkalender, zonder `workTime`: record a van 2026-03-09 tot 2026-03-10 en record b van
     2026-03-09T08:00 tot 2026-03-10T12:00 gaven `projectEnd` 2026-03-10T12:00. Open: op de laadroute zet
     `normalizeRecordedTimes` (`minuteModelTransition.ts`) een datum zonder tijd eerst om in een moment, behalve waar
     `normalizeTaskDate` geen moment geeft. In een laadproef met een zelfgemaakt IFC door de echte lezer leverde één
     kalender beide datumvormen; `normalizeRecordedTimes` zette het dageinde om naar 16:00 en de reconstructie koos
     16:00. Een bestand dat de mix voorbij die omzetting brengt, is niet gevonden. Met een nachtkalender verkortte de
     tekstvergelijking in de losse functie ook de projectduur van 2 naar 1 werkdag. — B

2327. **De projectduur in "datums zoals opgeslagen" leest de duur van de taak, niet de vastlegging.**
     `cpmResultFromRecorded` (`src/engine/scheduler/recordedDates.ts`) geeft de taken door aan `projectDurationOf`,
     waarvan de mijlpaaluitzondering `task.time.scheduleDuration > 0` leest. Een proef op de standaardkalender met één
     vastgelegde taak (geen mijlpaal) van 2026-03-09 tot 2026-03-09 gaf `projectDuration` 0 bij `scheduleDuration` 0
     en 1 bij `scheduleDuration` 1. Volgens het weggehaalde commentaar leest de IFC-lezer een `$` in `ScheduleDuration`
     als 0, zodat een werkproject van één dag zonder opgeslagen duur duur 0 krijgt. Nagespeeld met een zelfgemaakt
     IFC via `readIFC` en `openAsDocument`, in de modus doordat de opgeslagen vroege datums afwijken: één taak (geen
     mijlpaal) van 07:00 tot 16:00 gaf met `ScheduleDuration=$` een projectduur van 0 werkdagen en met `P1D` 1
     werkdag. De statusbalk (`StatusBar.tsx`) toont die waarde. Issue #1231. — B

2328. **In "datums zoals opgeslagen" kan een fase later eindigen dan het projecteinde in de statusbalk.**
     `cpmResultFromRecorded` (`src/engine/scheduler/recordedDates.ts`) bepaalt `projectEnd` alleen uit taken met een
     record, terwijl de rollup (`rollupSummaryTasks` in `applyCpmResult.ts`) alle kinderen van een fase gebruikt, ook
     een kind zonder vroeg paar dat zijn berekende datums houdt. Nagespeeld met een zelfgemaakt IFC door de echte
     laadroute: een fase zonder eigen vastlegging, een kind met opgeslagen vroeg einde op 10 maart en een kind zonder
     vroeg paar dat de solver op 13 maart laat eindigen. De fasebalk en haar resultaatrij eindigden op 13 maart,
     *Einde* in de statusbalk gaf 10 maart. Issue #1231. — B

2329. **In "datums zoals opgeslagen" melden het rapport en MCP een ketenstructuur die de vastlegging niet kent.**
     `cpmResultFromRecorded` levert `criticalPaths` altijd als één lijst (`[criticalPath]`), ook als die leeg is. Het
     rapport *Kritieke en near-critical activiteiten* (`src/engine/reports/criticalReport.ts`) telt die ene lijst als
     één keten, en `src/services/mcp/tools/readTools.ts` meldt bij de projectoptie `floatPaths` met `FREE_FLOAT` dat
     parallelle ketens beschikbaar zijn, terwijl de reconstructie één lijst met gemarkeerde taken geeft. In de code
     bevestigd door twee lezers, niet nagespeeld. — B
2335. **Een leeg datumslot (`''`) in een IFC komt als lege datum in "datums zoals opgeslagen".** `recordedSlotsOf`
     (`src/services/ifc/ifcReader.ts`) telt `''` als aanwezig, `parseDateFromIFC` geeft er een lege tekst voor terug,
     en `captureRecordedDates` (`src/engine/scheduler/recordedDates.ts`) neemt die over. Nagespeeld met zelfgemaakte
     IFC-bestanden via `parseOpenedFile` en `openAsDocument`, niet in de browser: met een lege vroege start gaat de
     modus aan, telt één taak als verschoven en is de projectduur 0 werkdagen; met een leeg vroeg einde krijgt de balk
     een einde vóór haar begin, is het projecteinde leeg en de projectduur 0 werkdagen. Met `$` op dezelfde plek valt
     het vroege paar uit de vastlegging en geeft de berekening één werkdag. In 5021 `IfcTaskTime`-regels uit 141
     bestanden in de repo schrijft geen enkel programma `''` in deze slots. — B

2477. **Met een samenvattingstaak als voorganger bij SS of SF rekent de opvolger met de start van elk kind, niet met
     de start van de samenvatting.** `expandSummaryRelations` (`src/engine/scheduler/expandSummaryRelations.ts`) maakt per
     blad een relatie, en de vroege start neemt het maximum over de voorgangers (ADR 0450). Gepind in
     `tests/planning/cases-edge.json`: in `wbs-summary-relation-conservative-ss-pred-01` (fase P met K1 van 3 dagen op
     het anker en K2 van 5 dagen na Q, P naar X met SS zonder lag) rolt P op tot een start op 1 juni en start X op
     3 juni, met K2; in `wbs-summary-relation-conservative-sf-pred-01` eindigt X op de start van K2. De opvolger kan zo
     later liggen dan bij een rekening met de fase als één taak. Wat MS Project hier doet, is niet in de repo
     nagegaan; het weggehaalde commentaar noemde de vroegste kindstart de samenvattingsstart van MS Project. — B

2478. **Met een samenvattingstaak als opvolger bij FF of SF moet elk kind aan de relatie voldoen, ook een kind dat
     eerder klaar kan zijn.** `expandSummaryRelations` (`src/engine/scheduler/expandSummaryRelations.ts`) maakt per blad
     een relatie (ADR 0450). Gepind in `tests/planning/cases-edge.json`: in
     `wbs-summary-relation-conservative-ff-succ-01` (X van 6 dagen, FF zonder lag naar fase P met K1 van 3 en K2 van
     5 dagen) eindigen K1 en K2 allebei op 8 juni, en start K1 daardoor pas op 4 juni;
     `wbs-summary-relation-conservative-sf-succ-01` doet hetzelfde met de start van X als grens. Met de fase als één
     taak hoeft alleen het laatst klare kind de eis te halen. Het weggehaalde commentaar noemde dit een vorm die MS
     Project op een samenvatting ontmoedigt of verbiedt; dat is niet nagegaan. — B

2479. **Een lag op een relatie met een samenvattingstaak als voorganger rekent per blad: een procentuele lag met de
     duur van het blad, een lag in werktijd in de kalender van het blad.** Na `expandSummaryRelations` is de voorganger
     van elke bladrelatie het blad; `resolveEffectiveLagDays` en `resolveLagMinutes` (`CPMSolver.ts`) nemen de duur van
     de voorganger, en een lag in werktijd telt in de kalender die `lagEngine` uit de projectoptie `lagCalendar` kiest,
     standaard die van de voorganger (ADR 0450). Nagespeeld met `solveProject` (profiel ops, projectkalender ma tot en
     met vr van 8 tot 16 uur zonder `workTime`, projectstart 1 juni 2026). Procentueel: fase P met K1 van 2 dagen en K2
     van 4 dagen met FS na K1, en P naar X met FS en `lagPercent` 50. K2 eindigt op 8 juni en X start op 11 juni 08:00,
     twee werkdagen later (de helft van K2). P beslaat zes werkdagen; met een vaste lag van 3 dagen start X op 12 juni
     08:00. Het waarschuwingenpaneel meldt niets (proef uit de review van #1281). De gids *Relaties leggen*
     (`public/docs/nl/howto-relaties-leggen.md`) omschrijft `50%` als de helft van de duur van de voorganger, zodat een
     planner met zo'n lag op een fase ongemerkt een werkdag te vroeg kan uitkomen. Lagkalender: fase P met K1 van 1 dag
     op een kalender die alleen op maandag werkt (K1 eindigt op maandag 1 juni) en K2 van 5 dagen op de projectkalender
     (eindigt op vrijdag 5 juni), en P naar X met FS en een lag van 2 dagen. X start op 16 juni: de lag van K1 telt twee
     maandagen. Dezelfde relatie vanaf alleen K2 geeft 10 juni. Welke duur of kalender MS Project als basis neemt, is
     niet nagegaan; het weggehaalde commentaar schreef "vermoedelijk" één duur voor de samenvatting als geheel. Issue
     #1282. — B

2487. **Welke samenvattingsrelatie boven het plafond wegvalt, hangt af van de volgorde van de relaties.**
     `expandSummaryRelations` (`src/engine/scheduler/expandSummaryRelations.ts`): zodra één relatie niet meer in
     `MAX_EXPANDED_RELATIONS` past, vallen ook alle volgende relaties weg die uitgeschreven moeten worden (ADR 0452).
     Nagespeeld met een script: twee fasen van elk 300 bladen met een FS-relatie ertussen (90.000 paren, zonder
     interne relaties, dus niets te snoeien) en een FS-relatie van een losse taak naar een van die fasen (300 paren).
     In de volgorde klein, groot valt alleen de grote relatie weg en komen er 300 bladrelaties uit; in de volgorde
     groot, klein vallen beide weg en komt er geen bladrelatie uit. Beide staan dan in `droppedSequenceIds`. — B

2488. **Een echt relatie-id dat eindigt op `::exp-` met cijfers, komt in het rekenresultaat onder een ander id.**
     `foldSyntheticSequenceIds` en `originalSequenceId` (`src/engine/scheduler/expandSummaryRelations.ts`) halen dat
     achtervoegsel van elk id, ook van een relatie die de uitklapping niet maakte (ADR 0454). Nagespeeld met
     `solveProject` (profiel ops, dagkalender, twee bladtaken A en B van 2 dagen, één FS-relatie A naar B met id
     `r::exp-1`): `drivingSequenceIds` is `['r']` en `sequenceFreeFloat` heeft alleen de sleutel `r`, een id dat geen
     relatie heeft. Bij een relatie op een fase met datzelfde id `r::exp-1` geeft het terugvouwen in `solveProject`
     `r::exp-1`, en een tweede keer terugvouwen `r` (nagespeeld met een script). Bestaat er ook een relatie `r`, dan
     vallen de twee volgens de code onder één id samen; dat is niet nagespeeld. Zo'n id kan binnenkomen via IFCX met de
     vlag `ifcx` aan: het veld `id` van een relatie (`SEQUENCE_FIELDS` in
     `src/services/ifc/ifcx/fields/sequenceFields.ts`) neemt elke niet-lege tekst over. Na inlezen van zo'n bladrelatie
     had het rekenresultaat `r` als drijvend id en als sleutel voor de vrije speling, en de Relaties-weergave
     (`relationIndex.ts`) las voor de relatie `driving: false` (proef uit de review van #1281). Of een andere lezer zulke
     ids maakt, is niet nagegaan. — B (rekenresultaat), S (samenvallen met `r`)

2489. **De XER-export kan een relatie tussen twee fasen verliezen, terwijl de exportmelding onjuist zegt dat ze is
     omgezet.** `writeXER` (`src/services/xer/xerWriter.ts`) telt elke opgeslagen relatie met een samenvattingskant als
     verlies `summaryRelations` (`notifications.exportXerLossItem.summaryRelations`: "is omgezet naar relaties tussen de
     taken eronder") en schrijft alleen de bladrelaties uit `expandSummaryRelations(...).sequences`; `droppedSequenceIds`
     leest hij niet (ADR 0452). Nagespeeld met een script, in het geheugen en niet in de browser (projectkalender ma tot
     en met vr, twee fasen van elk 300 parallelle bladtaken van 1 dag, één FS-relatie tussen de fasen): `solveProject`
     zet de relatie in `droppedSequenceIds`, `writeXER` meldt het verlies `summaryRelations` met aantal 1, en `readXER`
     op de geschreven bytes geeft 0 relaties terug. De app accepteert zo'n koppeling (`relationRules.ts`), en het
     waarschuwingenpaneel toont haar bij het rekenen als weggelaten. Volgens de code telt de melding ook een relatie met
     de eigen fase of met een lege tak als omgezet (ADR 0451); dat is niet nagespeeld. — B (plafond), S (andere
     weglatingen)

2591. **Bij een gestarte urentaak kan de waarschuwing voor een oude baseline vals verschijnen of ontbreken.**
     `baselineHasOldDayCount` (`src/engine/baselineOldDay.ts`) beslist bij een gestarte taak vaak op de huidige
     werkminuten, omdat de span van de baseline dan bij geen telling past, en kent de duur van het moment van de
     baseline niet. Een nieuwe baseline, daarna de duur maal opgeslagen gedeeld door werktijd per dag (10 u naar 8 u),
     geeft volgens het weggehaalde commentaar een valse waarschuwing; `mspdiWriter.ts` schrijft de baseline dan in de
     opgeslagen uren per dag, zodat de echte afwijking in MS Project verdwijnt. Een oude baseline, daarna de duur maal
     1,25, geeft geen waarschuwing. Alleen een kenmerk in de baseline zelf dat via IFC heen en terug gaat, lost het op
     (ADR 0550). Gezien in het commentaar van dat bestand (review #363), niet nagespeeld. — S

2720. **De vrije speling van een relatie naar een kalendertijd-opvolger wordt in werktijd gemeten.**
     `computeScheduleResults` (`src/engine/scheduler/scheduleAnalysis.ts`) rekent de relatie-vrije speling altijd in
     werktijd op de opvolgerkalender, ook bij een ELAPSEDTIME-opvolger. Gezien in het weggehaalde commentaar; een
     gevolg is niet nagespeeld. — S

2721. **Een splitgat korter dan een halve werkdag krijgt in dagmodus geen breedte.**
     `computeSplitSegments` en `splitDayPattern` (`src/engine/scheduler/splitWalk.ts`) ronden in dagmodus elk gat en
     elk werkstuk af op hele werkdagen (`Math.round(minuten / (hoursPerDay × 60))`). Een gat onder een halve werkdag
     wordt 0 dagen breed en de segmenten sluiten op elkaar aan; dezelfde afronding geldt voor de belasting op het
     dagpad. De
     solver telt het gat wel als breuk (`splitTotalSpanDays` in `duration.ts`). Gezien in de code en het weggehaalde
     commentaar, niet nagespeeld. — S

## Tabel, invoer en bediening

13. **Tabelkolom *Kleur*** wordt in IFC bewaard, maar geen balk of rapport gebruikt hem. — B
16. **Taken kopiëren** heeft geen zichtbare bediening; alleen Ctrl+C/V met de Gantt in focus. — B
17. **Verwijderen zonder bevestiging**: `confirm.deleteTask` staat in de locales maar wordt nergens gebruikt. — S

283. **Vast werk met een inzet die het werk niet in hele minuten deelt, geeft een duur met een deel van een
     minuut en een negatieve speling.** Gemeten op het stucwerk van het tutorialproject (stand na tutorial
     4, Vast werk, 32 uur): inzet 7 geeft `durationMinutes` 274,2857 (einde vr 23 jul 11:34) en een totale
     speling van −0,0006 werkdagen, terwijl de taak bij inzet 1 tot 3 speling 0 heeft. De werkdriehoek rondt
     niet af (B3), maar de urenmaat telt verder in hele minuten (`applyRemainingDuration`). Een taak met
     een kleine negatieve speling kan in een filter op negatieve speling verschijnen. Voorstel: de duur van
     de urenmaat in de werkdriehoek op hele minuten zetten, of de speling op hele minuten vergelijken;
     motorwerk, buiten F4b. Gevonden bij het meten voor knownbugs 252.
     Dezelfde gemengde precisie weigert ook een gewone verkorting (review van #662, GPT-6.1-Sol): vast werk,
     kalender van 465 minuten, 3,75 d op 40%, verlengd naar 6,75 d en terug naar 1,5 d. De afgeronde rest geeft
     een negatieve rest van 0,25 minuut, en store, raster, MCP en dialoog weigeren de invoer
     (`src/engine/taskMutationRules.ts:204`, `src/engine/work/workRuleApply.ts:981`). Al zo op `9a636ec69`.
     Voorstel: één precisie voor totale, verrichte en resterende duur. — B
284. **Een opgeslagen Tabel-indeling houdt Start en Einde op 100 px; een datum met tijd valt dan weg.**
     Sinds B4 toont een moment midden op de werkdag datum en tijd ("04-11-2026 11:00"). Die tekst is 89 px
     breed, plus 14 px opvulling; de oude standaardbreedte was 100 px (gemeten in de browser, Inter 11 px).
     F4b zet de standaard op 130 px (`preferences.ts`, ook genoeg voor "04-11-2026 11:00 AM"), maar een
     indeling die al in `ops-taskGridPreferences` staat, houdt 100 px tot de planner de kolom verbreedt of
     "Herstel standaard" kiest. De cel kapt de tekst af met een beletselteken. Voorstel: bij het laden een
     opgeslagen breedte van precies 100 px voor deze twee kolommen naar 130 px zetten, of de kolom laten
     meegroeien; een besluit over opgeslagen voorkeuren. — B
342. **Werkdagencompressie knipt zes uur van de vrijdagse nachtdienst weg.** `src/engine/renderer/workdayAxis.ts:184`:
    kalender ma–vr 22:00–06:00, taak vr 5 juni 22:00 – za 6 juni 06:00. Bij zoom 240 beslaan acht klokuren 80 px;
    met compressie blijven 20 px over, en za 06:00 komt op de maandagnaad 00:00. De terugweg (`xToDate`) maakt van
    za 02:00 dan ma 8 juni 00:00 (los gevonden door aanvaller a02). Stond al zo op `fbd4a3f9d`.
    Voorstel: ook bij compressie en de inverse as een moment aan zijn werkdag toewijzen, zodat een nachtstuk niet
    verdwijnt omdat de klokdatum zaterdag is. Gevonden in de aanval na #600 (GPT-6.1-Sol). — B

353. **Een decimale komma in een lag van een interne relatiecel wordt als scheiding tussen twee relaties
     gelezen.** `tokenSlices` in `src/engine/taskGrid/relationCell.ts:55` knipt een cel zonder externe
     relatie ook op een komma. `1 FS+1,5d` wordt zo `1 FS+1` en `5d`; de tweede token geeft de fout
     `relationToken`. `1 FS-0,5d` gaat net zo mis. Met een punt (`1 FS+1.5d`, `1 FS-0.5d`) gaat het goed, en
     de lagparser zelf leest een komma wel. Al op `fbd4a3f9d`: de tokenizer van toen geeft dezelfde uitslag.
     Sinds #600 is een breuk in een lag gewone invoer, dus een Nederlandse planner typt dit. Voorstel: in
     `tokenSlices` een komma binnen het getal van een lag (na `+` of `-` en cijfers, vóór een cijfer) niet
     als scheiding nemen. Let op: `1,2` (twee voorgangers) moet een scheiding blijven, en `1 FS+1,2` is
     dubbelzinnig; daar is een regel nodig, bijvoorbeeld een decimaal alleen met een eenheid erachter
     (`+1,5d`). Nagespeeld met `parseRelationCellText` (probe
     `/tmp/aanval/a08-probe.ts`, regels `relation-cell-comma`). Gevonden in de aanval na #600
     (GPT-6.1-Sol). — B

360. **Kopiëren tussen mijlpalen draagt het exacte moment niet over.** Een FINISH-mijlpaal op
     `2026-06-01T07:00` kopieert het label `01-06-2026` (B4 laat de tijd op een dagrand weg). Plakken in een
     FINISH-mijlpaal op dezelfde datum om 16:00 schrijft niets: beide momenten hebben hetzelfde label, dus het
     doel blijft 16:00 (`src/engine/taskGrid/editors.ts:147`, `src/engine/taskGrid/clipboard.ts:269`). Al zo
     op `9a636ec69`; de plakplanner geeft op basis en na de fix van #661 `writes: []`. Voorstel: het exacte
     moment in de kopieerwaarde bewaren; D7 hoeft daarvoor niet te veranderen. Gevonden in de review van de
     fix voor aanval a08 (GPT-6.1-Sol). — B

366. **Slepen van de linkergreep bij importsplits met een contour verschuift het einde.** Vier werkdagen met een
     pauze van 480 minuten na het eerste werkstuk, ma 07:00 – vr 16:00: de linkergreep één dag naar rechts, in
     twee muisbewegingen, eindigt op di 09:00; de contourherschaling maakt van de pauze 360 minuten. Terugslepen
     laat ma 09:00 staan, en F5 zet het einde op ma 8 juni 09:00. Eén undo herstelt de beginstand
     (`splitGaps` in `useBarDrag`, `src/components/canvas/hooks/useBarDrag.ts`; `src/engine/renderer/hourBarDragMath.ts:218`,
     `src/utils/taskDefaults.ts:774`). Op `9a636ec69` ook fout (na terugslepen en F5 ma 8 juni 16:00).
     Voorstel: de pauzegegevens bij het grijpen bevriezen en sleepberekening en store dezelfde herschaalregel
     laten volgen. Gevonden in de review van de fix voor aanval a09 (GPT-6.1-Sol). — B

371. **De linkergreep springt bij een taak met alleen nivelleerpauzes.** Vier werkdagen plus één
     nivelleerpauzedag, ma–vr: de linkergreep één dag naar rechts geeft wo 07:00 en duur 3 d. De sleep filtert
     de pauze weg, maar rekent terug vanaf het oorspronkelijke einde mét pauze
     (`splitGaps` in `useBarDrag`, `src/components/canvas/hooks/useBarDrag.ts`; `src/engine/renderer/hourBarDragMath.ts:218`). De
     bodyverplaatsing werkt wel. Al zo op `9a636ec69`. Voorstel: de vaste rand en de resterende spanne bepalen
     vanuit dezelfde toestand zonder vervallen nivelleerpauzes. Gevonden in de review van de fix voor aanval a09
     (GPT-6.1-Sol). — B

420. **Een onbereikbare keuze in de Gantt-route voor een nieuwe taak.** `src/components/canvas/GanttCanvas.tsx:421`
     (`addAtClickedDate`) schrijft `milestone ? 0 : 5`, maar een mijlpaal is drie regels eerder al teruggekeerd.
     Geen gedragsfout, alleen opruimwerk. Voorstel: vervang de keuze door `5`. Gevonden in review ronde 2 van
     PR #702 (GPT-6.1-Sol). — B
431. **Rapporten tellen een lopende importtaak op 100 % als voltooid.** `progressState` in
    `src/engine/scheduler/summaryProgress.ts` geeft bij `completion >= 1` altijd `complete`, ook met
    status STARTED, geen werkelijk einde en 1920 min bronrest. `remainingMeasure` in
    `src/engine/reports/reportCommon.ts` overschrijft daardoor de aanwezige rest met nul. Alleen in de
    code vastgesteld bij knownbug 387; samenvattings- en rapportroutes nog niet doorgemeten.
    Voorstel: de voortgangsclassificatie met de importstatus afstemmen en de rollups gericht toetsen. — B
497. **Nachtploeg: alleen een werkelijk einde op de statusdag geeft een werkelijke start die DCMA "ná de
     statusdatum" noemt.** Kalender ma–vr 22:00–06:00, taak van 8 u op ma 1 jun 22:00, statusdatum wo 3 jun.
     Typ alleen bij *Werkelijk einde* "03-06-2026". Dat wordt do 4 jun 06:00 (D6, het einde van de nacht van
     wo), en `applyProgressInvariants` (`src/engine/taskMutationRules.ts:258`) zet de ontbrekende werkelijke
     start op hetzelfde moment. De invoer wordt geaccepteerd: het einde leest de eindkant, werkdag wo. DCMA
     punt 9 en het gezondheidsrapport (allebei `invalidDateReasons`, `src/engine/reports/dcmaAssessment.ts:387`)
     lezen de start aan de startkant, klokdag do, en melden `actualStartAfterStatusDate`. Gemeten met een probe op de basis van #724
     (`3c2c1ec12`) en op de kop; #724 verandert dit niet. Een nulduur-mijlpaal heeft het niet: daar telt de
     werkdag van zijn moment (`milestoneWorkdayOf`), dezelfde als in de tabel. Voorstel: een afgeleide start die gelijk is aan het einde, krijgt bij de
     statusregel de werkdag van het einde. — B
498. **Nachtploeg: een gewone taak is op een statusdag zonder werkblok niet af te melden.** Kalender ma–vr
     22:00–06:00, taak van 16 u vanaf ma 1 jun 22:00, werkelijke start 01-06-2026, statusdatum za 6 jun. Typ
     bij *Werkelijk einde* "06-06-2026". D2 met D4 maakt daar zo 7 jun 06:00 van, het einde van de typische
     nacht van za. De statusregel (`isActualPastStatusDate`, `src/engine/taskMutationRules.ts`) leest dat
     moment aan de eindkant als klokdag zo en weigert: ná de statusdatum. De tabel toont zo'n einde ook als
     "07-06-2026 06:00" in plaats van "06-06-2026". Zondag en een feestdag op een werkdag geven hetzelfde. Een
     nulduur-mijlpaal heeft het sinds fixronde 2 van #724 niet meer: daar leest de dagbepaling de werkspanne,
     met D4 voor een vrije dag (`milestoneWorkdayOf`, `src/engine/calendar/workdayRules.ts`; fixronde 3 van
     #724 verving daarmee de helper `freeDayEndingAt`). Gemeten met een probe op
     de basis van #724 (`3c2c1ec12`), op de kop vóór en na fixronde 2: overal geweigerd. Voorstel: dezelfde
     D4-herkenning in `workdayBoundaryLabel` en `workdayOfInstant` aan de eindkant, voor elke taak; dat
     verandert de weergave van gewone taken en hoort daarom in een eigen PR. — B
499. **Mijlpaal midden in een nachtdienst: na afmelden toont de tabel de klokdatum erna.** Kalender ma–do
     22:00–06:00, vr 22:00–02:00. Een mijlpaal op di 2 jun 02:00 (midden in de nacht van ma), afgemeld met
     03-06-2026, wordt do 4 jun 02:00: de geplande kloktijd in de nacht van wo (B10). De tabel toont
     "04-06-2026 02:00" (B4: midden op de werkdag de klokdatum met tijd), terwijl de planner 03-06-2026 typte.
     De statusregel klopt: statusdatum wo mag, di niet. Op de kop vóór fixronde 3 van #724 (`57b0b7bba`) werd
     het wo 3 jun 02:00, in de nacht van di, en accepteerde statusdatum di die invoer ten onrechte. Review ronde
     4 van #724 (Sol, in alle profielen en soorten): een gewone, zichtbare verwarring bij nachtwerk, maar het
     opgeslagen moment klopt; do 02:00 ligt in de dienst van wo. Het commentaar bij `momentLabel`
     (`src/utils/taskDateLabel.ts`) belooft sinds fixronde 4 alleen voor een mijlpaal op een dagrand dat de
     tabel de getypte dag toont. Gemeten met `meet-gevallen.ts` (geval D) en `check-mijlpaal-afmelden.ts`
     sectie 8d en 8h. Voorstel: voorleggen of de tabel een moment midden in een dienst na middernacht met de
     werkdag moet tonen. — B
500. **`check-mijlpaal-afmelden.ts` is nog zwaar.** Review ronde 4 van #724 (Sol) mat 55,54 s voor de check;
     de brede matrix van sectie 8h speelde bovendien de productieregel na en bleef groen bij een fout. Fixronde 4
     verving die matrix door vaste, letterlijk uitgeschreven gevallen (sectie 8h) en bouwt in 5b, 5d, 8b en 8f
     één opstelling per profiel en route in plaats van per veld of per geval; de nieuwe secties 8i en 8j kwamen
     erbij. Gemeten op deze pc, oud en nieuw om de beurt in één slot, twee rondes (belasting 2–4): 67,5 en 65,8 s
     ⇒ 50,9 en 49,1 s; 83.063 ⇒ 11.888 controles. Wat overblijft, per sectie gemeten bij belasting 1: sectie 1
     (6,6 s) bouwt per profiel, route en veld twee keer de volledige planning, sectie 8a (6,5–7,2 s) per veld,
     en sectie 8d (4,4–5,1 s) zet 27 mijlpalen in één project. De check draait in CI ook in de tijdzonematrix
     (vijf zones extra). Een poging om 8a met een tweede set mijlpalen per veld in één project te bouwen, gaf
     geen winst (6,5 ⇒ 6,8 s); vermoedelijk groeien de kosten per invoer met het aantal taken. Fixronde 5 mat
     waar de tijd zit: het opbouwen van de opstellingen, ongeveer 2 ms per toegevoegde taak (`addTask`), niet de
     invoer. Ze maakte de opstellingen slanker (één gedeelde voorganger voor de Keuring-mijlpalen in `fixture`
     en `ethanFixture`, en per blok alleen de mijlpalen die het gebruikt) en voegde 8k en de vaste uitkomsten
     van de vergelijking met main toe. Gemeten op deze pc, oud (kop `8e1eca869`) en nieuw om de beurt in één
     slot, drie rondes (belasting 2,5–4): 58,2 / 50,3 / 47,2 s ⇒ 44,7 / 44,2 / 40,9 s; 11.888 ⇒ 13.670
     controles. Per sectie nu: sectie 1 5,9 s, 8a 5,0 s, 8d 5,4 s, 5d 4,5 s, 8h 4,3 s, 8k 3,2 s. Voorstel: in
     sectie 1, 8a en 8d nog minder taken per opstelling (bijvoorbeeld de gewone taak en de losse mijlpalen
     alleen waar een blok ze toetst); daarna opnieuw meten. — B
501. **Afmelden van een mijlpaal: START op een rand die de buurdag deelt, wordt het begin (bestaat ook op
     main).** B10 met de aanvulling "einde blijft einde" zegt hier niets; #724 kiest "de dag komt van wat je
     typt" (`milestoneMomentOn`, regel 5, `src/engine/calendar/workdayRules.ts`). Kalender 24 uur ma–do, vr
     00:00–12:00, weekend vrij. Een START-mijlpaal op vr 5 jun 12:00 (het einde van vr), afgemeld met
     08-06-2026, wordt ma 8 jun 00:00, het begin. Het einde van ma is di 00:00, en dat leest START als di; dus de
     andere rand. Dit kan ook door Berekenen ontstaan (OPS, losse START-mijlpaal, projectstart vr: vr 12:00;
     review ronde 4 van #724). Main geeft met dezelfde invoer ook ma 00:00 (D7, START = begin; review ronde 4 en
     fixronde 4, gemeten op `1c4c8a2b6`). Het is geen besluit van Ethan, maar een gat dat al op main zat: een
     eindmoment wordt als beginmoment gelezen. Voorheen knownbug 450, geval 2; geval 1 van 450 is sinds
     2026-10-29 een aanvulling van Ethan op B10 (spec §4.2 en §8 B10). Getoetst in
     `tests/planning/check-mijlpaal-afmelden.ts` sectie 8f (elk profiel, elke route) en 8h (vaste gevallen).
     Voorstel: in een eigen PR oplossen zonder een eindmoment als beginmoment te lezen. — B
502. **Afmelden van een mijlpaal: de regel "de dichtste rand" bij overlappende diensten heeft geen vaste test.**
     `milestoneMomentOn` (`src/engine/calendar/workdayRules.ts`) zet een gepland moment midden in de dienst op
     dezelfde afstand in de getypte dag. Hoort dat moment bij een andere werkdag, terwijl het binnen de
     werkspanne van de getypte dag ligt, dan kiest de code de rand van de getypte dag die het dichtst bij ligt
     (uitwerking door de orkestrator, fixronde 3 van #724). Dat kan alleen bij diensten die elkaar overlappen.
     Het voorbeeld uit fixronde 3 (ma–do 22:00–06:00, vr 22:00–02:00, za 04:00–12:00; di 05:00 afgemeld op vr)
     valt sinds fixronde 5 onder de tweede aanvulling van Ethan (za 05:00 ligt na het einde van de
     vrijdagdienst). Gemeten in fixronde 5: met "altijd eerst het begin" in plaats van "de dichtste rand" blijft
     `check-mijlpaal-afmelden.ts` groen (13.670 controles, 0 fouten). Review ronde 6 van #724 (Sol) maakte het
     ontbrekende geval: ma 22:00–di 06:00, di daarnaast 01:00–03:00, wo–vr nachtdienst; gepland do 02:30,
     afgemeld op ma, valt eerst op di 02:30 in de dinsdagdienst. Beide randen van ma horen nog bij ma; het einde
     di 06:00 ligt dichterbij dan ma 22:00. De kop kiest di 06:00, de mutant ma 22:00 (proef
     `/tmp/aanval/rev-mijlpaal-r6-rand502.ts`: kop 2/0, mutant 2/2). Zo'n kalender kan via de store bestaan;
     MCP weigert overlappende weekbanden (`calendarResourceTools.ts:273–278`), de kalendereditor niet
     (`WorkTimeEditor.tsx:60–67`). Voorstel: dit ene geval als vaste uitkomst in sectie 8h, met de echte
     celeditor. — B

449. **Menu *Toon in de Gantt*: de toetsenbordfocus gaat niet het menu in.** Enter of ArrowDown op het pijltje
    van Baseline-overlay opent het menu, maar de focus blijft op de trigger, en de `menuitemcheckbox`-regels
    kennen geen pijltjesbediening (`src/components/layout/Ribbon/BaselineOverlaySplitButton.tsx`, geen
    focus- of toetsafhandeling). Vervolgpunt uit review ronde 1 van PR #403 (GPT-6.1-Sol). Voorstel: focus
    naar het eerste vinkje bij openen, pijltjes omhoog/omlaag, terug naar de trigger bij sluiten. — B
584. **`Ribbon.css` heeft onnodige regeleindewijzigingen.** `src/components/layout/Ribbon/Ribbon.css:1`: 894
    regels toegevoegd en 816 weg, terwijl 78 regels inhoudelijk zijn. Herstel de oorspronkelijke regeleinden.
    VERVOLG [BEVESTIGD] uit review #701 op `d13d4637a` (GPT-6.1-Sol), 2026-10-31. — B
450. **Korte baselinestukken worden stippen.** `stripOutline` (`src/engine/renderer/baselineStrip.ts`) neemt
    als straal `min(h/2, (x2-x1)/2)`; bij `x1=100, x2=102, h=5` met twee ronde kanten loopt de vorm van
    y=50 tot 52 in plaats van 55, dus het stuk verliest zijn strookhoogte. Vervolgpunt uit review ronde 1 van
    PR #403 (GPT-6.1-Sol). Voorstel: de straal begrenzen zonder de hoogte te verliezen (rechte kant bij
    smalle stukken). — B
453. **Een baseline-ruit op de rapportgrens wordt gehalveerd.** In de afdruk (`printPreview.ts`) is de ruit
    van een baselinemijlpaal op het begin van het tijdvenster maar half te zien (mijlpaal op
    2026-10-20T00:00 bij een rapport vanaf 20 oktober). Vervolgpunt uit review ronde 2 van PR #403
    (GPT-6.1-Sol). — B
1860. **VERVOLG (#997): rond middernacht kiest het tijdvak van de Gantt-afdruk een rij waarvan de balk niet getekend wordt.**
    Het rijfilter (`taskInPeriod` in `reportPeriodRows.ts`) vergelijkt datums per dag, de render (`barInWindow` in
    `printPreview.ts`) per moment met een exclusief einde. Een nachttaak van 24 september 22.00 uur tot 25 september
    00.00 uur krijgt bij een tijdvak vanaf 25 september een rij met een lege balk. Richting: voor beide dezelfde
    intervalregel, met behoud van mijlpalen op de grens. Gevonden door de review van #1005 (Sol, ronde 2). — B
1861. **VERVOLG (#997): *Buiten de periode* van het resourcediagram telt een taak mee die door een andere instelling al ontbreekt.**
    `computeResourceGanttRows` (`resourceGantt.ts`) telt elke bladtaak buiten het tijdvak, ook een taak zonder resource
    terwijl *Taken zonder resource meenemen* uit staat. Voorbeeld: één toegewezen taak in het tijdvak en één taak zonder
    resource erbuiten; *Hele project* en het tijdvak drukken dezelfde taak af, toch staat er *Buiten de periode: 1*.
    Richting: alleen taken tellen die met dezelfde broninstellingen op papier zouden komen. Gevonden door de review van
    #1005 (Sol, ronde 3). — B
1862. **VERVOLG (#997): met kleuren per resource kan de balk van een zichtbare taak op de rand van het tijdvak wegvallen.**
    Een taak met twee ploegen van zondag 4 oktober 08.00 uur tot dinsdag 6 oktober 16.00 uur, tijdvak tot en met die
    zondag, werkdagas: in de standaardkleur tekent de afdruk een balk van 3 px, met kleuren per resource geen, omdat de
    kleurvakken (`advies.kind === 'segments'` in `printPreview.ts`) de minimumbreedte omzeilen. Richting: voor een smal
    zichtbaar stuk de bestaande terugval naar één kleur. Gevonden door de review van #1005 (Sol, ronde 4). — B
1863. **VERVOLG (#997): een baselineruit steekt over de rand van het tijdvak en een fase kan een vals eindhaakje krijgen.**
    De afdruk klemt van een baselineruit alleen het middelpunt (`clampX` in `printPreview.ts`), dus de ruit loopt tot
    x = 1061,48 bij een rand op 1058,52. Een fase die op zondag eindigt, krijgt in een afdruk tot en met vrijdag een
    eindhaakje, omdat beide grenzen op de werkdagas samenvallen. Richting: de ruit met haar halve diagonaal klemmen en het
    eindhaakje uit het echte eindmoment afleiden. Gevonden door de review van #1005 (Sol, ronde 4). — B
1864. **VERVOLG (#997): een mijlpaal met maar één datum valt uit het tijdvak van de Gantt-afdruk.** `taskInPeriod`
    (`reportPeriodRows.ts`) eist een begin- én einddatum; een mijlpaal met alleen een startdatum staat bij *Hele project*
    op papier en ontbreekt bij een tijdvak dat haar dag bevat. De tekenaar kent die vorm al (`milestoneMoment`). Richting:
    voor mijlpalen hetzelfde moment als de ruit. Gevonden door de review van #1005 (Sol, ronde 4). — B
1866. **VERVOLG (#997): op een smal blad valt het statuslabel weg.** Bij een tijdvak van één dag op een vaste schaal van
    22 px per dag tekent de afdruk de statuslijn zonder datumlabel: `reserveHeaderLineLabel` (`printPreview.ts`) geeft de
    reservering op zodra de tekst niet past. Richting: de bestaande afkortlogica gebruiken als een korter label past.
    Gevonden door de review van #1005 (Sol, ronde 5). — B
1867. **VERVOLG (#997): bij een tijdas van een paar pixels verdwijnen statuslijn en mijlpaalruit achter de tabel.** Met één
    dag op een vaste schaal van 1 px per dag loopt de tijdas van x = 335 tot 336; de klem van de statuslijn
    (`printPreview.ts`, 1,25 px binnen de rand) en die van de ruit gaan uit van meer ruimte, dus tabel en rand bedekken
    ze. Richting: eerst de tekenbreedte op de beschikbare ruimte begrenzen, dan het middelpunt bepalen. Gevonden door de
    review van #1005 (Sol, ronde 6). — B
1868. **VERVOLG (#997): het dagcijfer van een weekenddag in een tijdvak zit vrijwel tegen het weeknummer.** Sinds #997
    staan bij een tijdvak ook de weekenddagcijfers in de kop van de afdruk. Met zondag als weekstart en 16 px per dag
    zit er 0,04 px tussen `W40` en `27`, op overlappende x-posities (`drawTimelineHeader` in `printPreview.ts`).
    Richting: het dagcijfer voorrang geven als het weeknummer op die plek te weinig ruimte heeft. Gevonden door de
    review van #1005 (Sol, ronde 7). — B
454. **Afdruk en scherm hebben een andere baselinestrook.** Bij rijhoogte 24 is de strook 3 px op het scherm en
    3,696 px op papier (`printPreview.ts` rekent eigen verhoudingen). Vervolgpunt uit review ronde 2 van
    PR #403 (GPT-6.1-Sol). Voorstel: strookdikte en streepbreedte uit dezelfde geometriebron als het scherm
    (`barLayout` in `rowGeometry.ts`). — B
455. **De minimumbreedte van 2 px trekt de afdrukstrook onder de tabel.** In `printPreview.ts` komt de
    verbreding van korte stukken (`widenShortRuns`) na `clampX`. Voorbeeld: tijdvenster vanaf 20 oktober,
    5 px/dag, baselines 00:00–01:00 en 02:00–03:00: de tabel eindigt op x=335, de eerste strook begint op
    x=333,42. Vervolgpunt uit review ronde 3 van PR #403 (GPT-6.1-Sol). Voorstel: na de verbreding opnieuw
    op de tabelgrens begrenzen. — B
456. **Een baseline helemaal in niet-werktijd verdwijnt op de werkdag-as.** Met *Alleen werkbare dagen tonen*
    aan heeft bijvoorbeeld za 24 okt 09:00–10:00, of een dagbaseline op zaterdag, geen breedte; de strook
    wordt niet getekend en de hover noemt hem niet (`GanttRenderer.ts`, `printPreview.ts`, scherm en afdruk
    gelijk). De kalender-as toont hem wel. Vervolgpunt uit review ronde 4 van PR #403 (GPT-6.1-Sol).
    Voorstel: een los minimaal merkteken, zonder valse overlap. — B
457. **De Gantt bouwt de actieve baseline-overlay drie keer.** `GanttCanvas.tsx` maakt hem apart voor het
    bereik, voor de losse overlay (`baselineOverlay`) en in de lagen (`buildBaselineLayers`). Geen
    gedragsfout, alleen opruimwerk. Vervolgpunt uit review ronde 2 van PR #403 (GPT-6.1-Sol). Voorstel: één
    opbouw, de rest afleiden uit de lagen. — B
593. **Typen-om-te-bewerken stuurt de eerste letter langs de invoermethode.** Een gekozen cel in selectiemodus
    is geen tekstveld, dus de webview zet de invoermethode (IBus, Fcitx, IME) uit. De eerste toets komt als kale
    letter binnen, `resolveTaskGridCommand` (`src/engine/taskGrid/navigation.ts:148`) opent er de editor mee, en
    pas de volgende toetsen gaan door de invoermethode. Telex `ddaays` geeft zo `ddấy` in plaats van `đấy`;
    ook `aw` (ă) en `oo` (ô) aan het begin van een woord breken. Bij Chinees pinyin of Japans romaji gaat de
    eerste letter zo ook buiten de compositie. Gezien met v2026.44.0 (deb) en IBus Unikey onder Xvfb (issue
    #764). Omweg: eerst F2, Enter of dubbelklik, dan typen. Voorstel: in selectiemodus een verborgen tekstveld
    focussen dat de compositie opvangt (zoals spreadsheets doen); raakt het focusmodel en de toegankelijkheid. — B
597. **VERVOLG: een hoge tooltip van de statusbalk kan helemaal onder het venster vallen.** De ⋯-knop
     (`src/components/layout/StatusBar/StatusBar.tsx:155`) zet alle verborgen teksten in één tooltip.
     `src/components/common/Tooltip.tsx:234` zet een tooltip alleen boven het element als hij daar helemaal past.
     Bij 800 × 600 px en een zeer lange baselinenaam is de tooltip ~582 px hoog en begint hij op 603 px, dus buiten
     beeld. Voorstel: een maximale hoogte met scrollen, of de tooltip boven inkorten. Gevonden in de review van
     #762 (GPT-6.1-Sol). — B
600. **VERVOLG: geen blijvende test voor een lettertype dat later laadt in de statusbalk.**
     `src/components/layout/StatusBar/useStatusFold.ts` meet opnieuw bij `document.fonts` `loadingdone`, maar
     `tests/browser/statusbar-rows.spec.ts:173–190` wisselt alleen tekstgrootte en lettertype en lokt geen latere
     fontload uit. Een losse browserproef bevestigt de werking; de repository bewaakt die route nog niet. Voorstel:
     één vertraagde fontload toevoegen aan het bestaande scenario. Gevonden in ronde 2 van de review van #762
     (GPT-6.1-Sol). — B

722. **Escape sluit meerdere lagen tegelijk bij geneste menu's of een dialoog boven een menu.**
     De handler in `src/components/common/Popover.tsx:93` hangt aan `document` en controleert niet
     welke laag de toets bezit. In de compacte groep Baselines: open het buitenste paneel, open
     daarin de tweede `RibbonDropdown` en druk Escape; beide panelen verdwijnen. Ook: open een
     menu, druk Ctrl+/ en daarna Escape; zowel de dialoog als het onderliggende menu sluiten.
     Op de oude bron bleef dat menu staan. Bevestigd in Sols reviewronde 1 op `12812c103`
     (GPT-6.1-Sol, xhigh); VERVOLG, geen BLOKKEERT. Voorstel voor later: behandel Escape alleen
     in de actieve laag, met één handler per Popover en regressietests voor deze twee routes.
     In deze PR uitsluitend geregistreerd, niet gebouwd. — B

843. **Kolomkoppen verslepen werkt op Windows in de desktop-app mogelijk niet.** De herordening in
     `src/components/task-grid/DataGridHeader.tsx:459` gebruikt HTML5-slepen (`draggable`, `drop` op
     `window`). `src-tauri/tauri.conf.json` zet `dragDropEnabled: true`; dan zet wry 0.57.0 op Windows
     `SetAllowExternalDrop(false)` en vervangt het de drop-target van WebView2 door een eigen target
     (`webview2/drag_drop.rs`, `RevokeDragDrop` + `RegisterDragDrop`). De Tauri-documentatie zegt dat
     HTML5-slepen op Windows `dragDropEnabled: false` vraagt. Afgeleid uit de bron bij #771, niet op
     Windows nagespeeld. `dragDropEnabled` moet aan blijven voor het neerzetten van bestanden (alleen
     zo krijgt de app het pad). Voorstel: de herordening met pointer-events, zoals `GuidePanel.tsx`. — S
901. **Bestanden slepen: Esc, een verdwijnend element en de echte sleep zijn niet getest.** De browserstap
     in `tests/browser/new-open-task-flow.spec.ts` stuurt zelfgemaakte `DragEvent`s met een `DataTransfer`
     uit de pagina. Playwright kan geen bestand uit het besturingssysteem slepen, dus de onderhandeling
     tussen besturingssysteem en browser (Esc tijdens het slepen, de cursor bij `dropEffect = 'none'`,
     `getAsFileSystemHandle` van een echt gesleept bestand) en de sleep in de desktop-app (Tauri op Windows,
     macOS en Linux) zijn niet nagespeeld. Ook niet: een element dat tijdens het slepen uit de pagina
     verdwijnt en zo geen `dragleave` krijgt; de rusttijd van 1,5 s in `useFileDrop.ts` vangt dat op en is
     wel getest. Uit review ronde 1 van PR #801 door Sol (GPT-6.1-Sol, xhigh), VERVOLG. — S
902. **Bestanden slepen: dat getypte invoer in "Taak bewerken" blijft staan, is niet in de browser
     bewezen.** Opent de planner "Taak bewerken" terwijl een gesleept bestand nog gelezen wordt, dan
     wacht het document tot de dialoog dicht is (`waitWhile` in `openOpenedFile`). `check-file-drop.ts`
     bewijst dat met de echte `isBlockingDialogOpen`: document, dialoogvlag en taak blijven staan. Hij
     mount geen dialoog en typt geen tekst. De browserstap in `new-open-task-flow.spec.ts` toetst alleen
     een dialoog die al vóór het neerzetten openstaat. Nodig: een browserstap met vertraagd lezen,
     tussentijds "Taak bewerken" openen en tekst typen, en daarna die tekst controleren. Uit review ronde
     2 van PR #801 door Sol (GPT-6.1-Sol, xhigh), VERVOLG. — S
873. **VERVOLG: Kalenderdagen telt zonder kalender anders dan de datumcellen tonen.** `taskCalendarDaySpan`
   (`src/utils/calendarDaySpan.ts`) valt zonder kalender terug op de kalendertijd-klok (`ELAPSED_CLOCK`); de
   cellen Start en Einde tonen zonder kalender de ruwe waarde (`src/engine/taskGrid/editors.ts`). Voorbeeld
   uit de review van PR #834: Start `02-11-2026 07:00`, Einde `14-11-2026 00:00` geeft 12, de getoonde dagen
   geven 13. Het raster geeft altijd een kalender mee, dus een planner ziet dit niet. Voorstel: dezelfde
   terugval als de datumcellen, of de kalender verplicht maken. — B (review Sol, PR #834)
951. **Een fase-overgang verplaatst een kostentoewijzing nooit naar een mijlpaal-subtaak.** Krijgt een taak met
     alleen kostentoewijzingen (#815) haar eerste kinderen, dan biedt de vraag *verplaatsen* alleen een subtaak aan
     die geen mijlpaal is (`src/state/structuralTransition.ts:131`, `!child.isMilestone`). Een kostenresource mag
     sinds #815 wel op een mijlpaal. Zijn alle nieuwe subtaken mijlpalen, dan blijft alleen *verwijderen* over.
     Zeldzaam; het verlies is zichtbaar en vraagt een keuze van de planner. Voorstel: `canCarry` per toewijzing
     laten afhangen van het resourcetype. Gezien in de code tijdens #815, niet nagespeeld. — S
952. **VERVOLG: `data.loadProject` zet een oud werkveld terug op een toewijzing die COST is geworden.**
     `src/extensions/retainActiveDocument.ts` controleert de extensie-invoer (regel 216) en herstelt daarna het
     niet-publieke `plannedUnitsPerDay` op dezelfde toewijzings-id (regel 154). Voorbeeld: een werktoewijzing met
     inzet 1 en `plannedUnitsPerDay: 2` (uit P6). Een extensie levert voor dezelfde id een geldige COST-snapshot
     met bedrag 1250,55. Daarna draagt de live COST-toewijzing toch `plannedUnitsPerDay: 2`. Na IFC-heropening is
     het veld weg; het bedrag blijft en de planning verandert niet. Zeldzaam: het vraagt een extensie, een
     typewissel en bronmetadata uit P6. Voorstel: bij het herstel dit werkveld niet op COST terugzetten, en het
     uiteindelijke laadresultaat valideren vóór `loadState`. Uit review ronde 6 van PR #849 door Sol (GPT-6.1-Sol,
     xhigh), VERVOLG. — B

920. **VERVOLG: "Kolommen automatisch aanpassen" meet bij elke ronde alle taakrijen opnieuw.**
     `src/components/task-grid/FullTaskGrid.tsx` (`computeAutoFitWidth`) en `TaskGrid.tsx` (het effect met
     `onComputeAutoFitWidth`). Elke meetronde verwerkt alle zichtbare taakrijen, ook bij een wijziging die geen
     celtekst raakt, zoals een andere selectie. Past een meting een breedte aan, dan volgt een tweede volle ronde.
     Bij 10.000 taken kost een warme ronde 211 tot 251 ms (Node, geen browser). De instelling staat standaard uit, en
     de eerste ronde wacht 250 ms rust. Voorstel: koppel het meten aan wijzigingen van de inhoud (een versie van de
     zichtbare celtekst per kolom in plaats van de identiteit van `computeAutoFitWidth`) en sla de tweede scan over
     als de breedte al klopt. Ronde 2 (Sol, op `5f6d3a428`) meette 10.000 taken × 9 kolommen = 90.000
     celuitlezingen per warme ronde: 134 tot 142 ms in Node; ook een andere selectie start een ronde, en een
     gewijzigde breedte start nog een volle ronde. Ronde 3 (Sol, op `c11dde182`): 146 tot 178 ms bij 10.000 taken
     × 9 kolommen (Node). Richting: meten op gewijzigde celinhoud, en `getCell(...).value` als cache-identiteit
     (`taskGridAutoFitValueVersion`) in plaats van de descriptor een tweede keer te lezen. Uit de review van #851
     (GPT-6.1-Sol, xhigh, ronde 1 tot en met 3, BEVESTIGD, VERVOLG). — B

921. **VERVOLG: de `origin: 'start'` van automatisch gemeten kolombreedtes heeft geen eigen regressiecheck.**
     `src/state/slices/taskGridSlice.ts` (`applyAutoFitTaskGridColumns`). Een gemeten breedte is geen keuze van de
     gebruiker (#818), dus ze wordt met `'start'` bewaard. Dat een slepende gebruiker wél `'user'` is en dat een
     laat hostantwoord een gemeten breedte niet terugzet, volgt uit `writeLocal` en `createHostSettingsSync`.
     Vast in `check-site-host-preferences.ts` (D27) ligt alleen het venster waarin een laat antwoord is toegepast en de
     store de oude kopie nog heeft: dan schrijft automatisch aanpassen niets. Niet vast: de uitkomst in het
     wachtvenster vóór het antwoord (een `'start'`-sleutel geeft geen melding "teruggezet", een `'user'`-sleutel
     wel). Dat vraagt de globale `sync` met een geïnstalleerde host in de check, buiten `createHostSettingsSync`. Voorstel:
     een D-blok met `setHosts` en de echte `applyAutoFitTaskGridColumns` tijdens `phase === 'reading'`. Ronde 3 (Sol)
     bewees het gedrag met een handmatige proef: automatisch aanpassen geeft `touched: false` en `reverted: false`, een
     handmatige wijziging (slepen) beide `true`; daarna nemen beide de 777 van de host over. Die twee gevallen horen
     in de check (`check-site-host-preferences.ts` rond D27); dan kan dit punt weg. Uit de review van #851
     (GPT-6.1-Sol, xhigh, ronde 2 en 3, BEVESTIGD, VERVOLG). — B

922. **VERVOLG: de sleeppauze van "Kolommen automatisch aanpassen" begint pas bij de eerste beweging.**
     `src/components/task-grid/TaskGrid.tsx` (`resizing`, `onResizeStart`). `onResizeStart` maakt de voorvertoning
     (`previewWidths`) leeg, dus `resizing` (`previewWidths.size > 0`) blijft eerst `false` tot de eerste
     `onResizePreview`. Een wachtende meting kan dan nog schrijven terwijl de greep al is ingedrukt, en een kolom
     verspringt in die ene ogenblikken onder de muis. Zeldzaam: de meting moet precies tussen indrukken en de eerste
     beweging aflopen. Voorstel: vul de voorvertoning bij de start met de kolom en haar huidige breedte. Dit verklaart
     de ontbrekende cursor niet die de gebruiker meldde (de greep en `col-resize` zijn los van deze pauze). Uit de
     review van #851 (GPT-6.1-Sol, xhigh, ronde 3, BEVESTIGD, VERVOLG). — B
1600. **Automatisch passen meet de naamkolom met het lettertype van het raster, niet van de naamcel.**
     `src/components/task-grid/FullTaskGrid.tsx` (`computeAutoFitWidth`) zet de canvasmeting op
     `getComputedStyle(gridNode).font` (12px normaal), terwijl `.full-task-grid-name-label` 11px toont, vet bij een
     samenvatting of mijlpaal. Gemeten in de Tabel voor "Casco met een behoorlijk lange samenvattingsnaam": de meting
     rekent 296px, de naam heeft 282px nodig. De kolom wordt dus te breed, niet te smal. Gevonden bij #901 (PR #936).
     Voorstel: meet met het berekende lettertype van de cel die de tekst toont, per soort rij. — B
1645. **VERVOLG: het startvenster kan verschijnen vóór de eerste Gantt-tekening.** `src/App.tsx` toont het
     verborgen desktopvenster na de eerste React-commit en `fontsSettled()` (`src/startup/appWindow.ts`, hoogstens
     1 s), maar het canvas tekent apart via `requestAnimationFrame` (`src/components/canvas/hooks/useCanvasLayer.ts`).
     In een verborgen webview kunnen animatieframes stilliggen, dus het eerste zichtbare frame kan een lege Gantt-kaart
     hebben. Niet gereproduceerd; vergt een pakketproef op WebView2, WKWebView en WebKitGTK. Voorstel: daar meten in
     welke volgorde lettertypen, eerste canvastekening en tonen komen, en zo nodig tonen na de eerste tekening. Uit de
     review van #941 (GPT-6.1-Sol, xhigh, ronde 1, VERMOED midden, VERVOLG). — S
1646. **VERVOLG: het vangnet voor het startvenster toont geen uitleg als de app-bundel niet laadt.**
     `src-tauri/src/main.rs` (`reveal_window_fallback`) toont het venster na 10 s als het dan nog verborgen is. Laadt
     of draait de hoofdmodule niet, dan kan `showFatalError` (`src/startup/fatalError.ts`) nooit lopen en ziet de
     gebruiker een leeg venster zonder uitleg of knop om opnieuw te laden. Zeldzaam: alleen bij een kapotte bundel of
     webview. Voorstel: eenvoudige foutinhoud die zonder de bundel werkt, bijvoorbeeld in `index.html`. Uit de review
     van #941 (GPT-6.1-Sol, xhigh, ronde 1, BEVESTIGD, VERVOLG). — B
1647. **VERVOLG: de #895-browsertest bewijst niet dat Help na het laden verschijnt.** `tests/browser/smoke.spec.ts`
     (blok "de eerste weergave heeft het bewaarde uiterlijk…") eist alleen dat "Laden…" verdwijnt, en de
     MutationObserver slaat een lege `#root` over; het foutscherm (`src/startup/fatalError.ts`) maakt juist die root
     leeg. Een foutscherm als eindstand valt zo niet op. Voorstel: in hetzelfde blok `.help-panel` zichtbaar en
     `#ops-fatal-error` afwezig eisen. Uit de review van #941 (GPT-6.1-Sol, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B
1650. **Een fase die eindigt op een eindmijlpaal toont haar einde mét tijd.** In
     `examples/03-kantoorgebouw-zuidas.ifc`, na F5: fase "1. Preparation" eindigt in de kolom Einde op
     `30-03-2027 07:00`, terwijl haar laatste kind, de mijlpaal "Start of construction", `30-03-2027` toont. De
     rollup neemt het mijlpaalmoment (`earlyFinish 2027-03-30T07:00`, het begin van de werkdag) over, en de B4-regel
     (`taskDateLabel`, kant `end`) toont een einde op een dagbegin met de tijd. Datums bij balken (#868) volgen de
     tabel en tonen hetzelfde. Voorstel: een fase-einde op een dagbegin dat van een mijlpaal komt als datum tonen, of
     de rollup laten afronden zoals de mijlpaal zelf. Gezien in de app tijdens #868. — B
1651. **De A4-regressietest voor datums bij balken in de afdruk draait twee keer op 90%.**
     `tests/planning/check-print-bar-dates.ts` geeft `reportFontScale` als `1` en `1.25` door, maar de renderer
     verwacht percentages (`90`, `100`, `110`, `125`) en kiest de dichtstbijzijnde: beide gevallen worden 90%. Het
     label noemt 100% en 125%. De echte 100%- en 125%-gevallen zijn los nagemeten en goed (eindig, zelfde dagbreedte
     als zonder datums). Voorstel: `[100, 125]` en het label zonder `* 100`. Bron: review Sol ronde 3 van #951. — B
1652. **Alt+↑/↓ op een groepsruitje van een ingeklapte mijlpalenreeks heeft geen eigen browserstap.** F2 en
     Alt+↑/↓ delen `singleTarget` in `src/hooks/keyboard/shortcutRegistry.ts`, die een lid van een gedeeld ruitje
     (mijlpalen op dezelfde dag) weigert. `tests/browser/mijlpalenreeks.spec.ts` stap 5b controleert dat alleen voor
     F2. Voorstel: Alt+↑ en Alt+↓ op het groepsruitje in stap 5b, met een controle dat de volgorde onder de fase
     gelijk blijft, en een tegenproef op een los ruitje. Bron: review Sol ronde 4 van #956. — B
1671. **Groeperen en filteren op Werkcategorie zien elke eigen categorie als "Overig".** `src/engine/view/filterEval.ts:139`
     geeft voor het veld `taskType` alleen `task.taskType` terug, en een eigen categorie is daar `USERDEFINED`;
     de opties in `fieldCatalog.ts:236` komen alleen uit de vaste labels. Taken met verschillende eigen
     categorieën vallen dus in één band "Overig", en een filter kan er niet op kiezen. Gezien bij #856 (de
     balkkleur is daar apart opgelost). Voorstel: dezelfde sleutel `customTaskType:<id>` en naam als de
     balkkleuring (`resolveBarCategoryValues`). — B (code)
1672. **Vaste werkcategorieën delen een balkkleur.** De kleur is de hash van de typenaam over twaalf
     paletkleuren (`paletteColorForId`): Constructie en Renovatie krijgen allebei leisteen (#1E293B), Sloop en
     Overig allebei violet (#A78BFA). Nagerekend met de FNV-hash uit `resourcePalette.ts`. Voorstel: vaste
     paletplekken per vaste categorie; dat verandert wel kleuren die gebruikers nu kennen. — B
1673. **VERVOLG: binnen één gebundelde wijziging kan de selectie na verwijderen op een verborgen fase landen.**
     `selectNeighbourAfterRemoval` (`src/state/selectionAfterRowChange.ts`) kiest de buur uit `viewRows`. Binnen
     een transactie die het herberekenen van de rijen uitstelt (`runtime.deferViewRows`, bijvoorbeeld
     `withTransaction(() => deleteTask(B))`), is `viewRows` nog de oude stand. Een fase die alleen zichtbaar was
     als ouder van het gefilterde kind B, telt dan nog als zichtbaar en wordt geselecteerd. Een tweede Verwijderen
     wist die fase met haar verborgen kinderen. Welke routes in de app zo'n transactie gebruiken, is niet nagelopen.
     Voorstel: de buur kiezen na het herberekenen aan het eind van de transactie. Uit de review van #947
     (GPT-6.1-Sol, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B
1674. **VERVOLG: een rasterkopie zonder taakselectie kan de herkomst van een oudere kopie laten staan.** Kopieer
     in planning A de naamcel `Fase`, klik in planning B (die ook een taak `Fase` heeft) haar naamcel en druk Escape:
     de taakselectie is leeg, het celbereik blijft. Ctrl+C kopieert opnieuw de tekst `Fase`, maar `copyTasks`
     (`src/state/slices/selectionSlice.ts`) stopt bij een lege selectie en laat `fromGrid` van A staan. Ctrl+V in B
     plakt dan de oude taak uit A in plaats van de celwaarde. Voorstel: bij een geslaagde rasterkopie zonder
     kopieerbare taken `fromGrid` wissen, met een regressiecheck. Uit de review van #957 (GPT-6.1-Sol, xhigh,
     ronde 1, BEVESTIGD, VERVOLG). — B
1675. **VERVOLG: na verwijderen kiest de cursor de verkeerde groep als een vroeg groepsniveau verandert.**
     `currentRowKey` (`src/state/selectionAfterRowChange.ts`) zoekt de rij van de buur op het langste gelijke begin
     van het groepspad en stopt bij het eerste verschil. Groepeer op WBS aflopend → Resource, met A en B (WBS 1 en 2)
     allebei onder R1 en R2: rijen B/R1, B/R2, A/R1, A/R2. Verwijder A onder R2: B wordt goed gekozen, maar de
     cursor landt op B/R1 in plaats van B/R2, want B kreeg WBS 1 en geen pad deelt het begin `["2"]`. Voorstel: ook
     gelijke groepswaarden op latere posities meetellen. Uit de review van #947 (GPT-6.1-Sol, xhigh, ronde 6,
     BEVESTIGD, VERVOLG). — B
1677. **CSV, MS Project XML en P6 XML dragen de kleur van een eigen werksoort niet.** Ze schrijven alleen id en naam
     (`encodeCustomTaskType`, de CSV-kolom); bij inlezen krijgt de werksoort weer een vrije kleur, die kan afwijken van
     de kleur in het project. Gezien bij #856, dat de kleur alleen in de bibliotheek en het IFC-bestand bewaart (besluit
     21 november 2026). Voorstel: de kleur in de bestaande OPS-marker van MSPDI en P6 meenemen. — B (code)

1678. **VERVOLG (#856, IFC met vreemde inhoud): een oud bestand met een accent in een werksoortnaam kan niet opslaan
     met een kleur erbij.** De writer van v2026.9.0 schreef `Café` letterlijk in `OPS_TaskTypes`; de writer van nu
     schrijft `Café` (`asciiJson`). De uitzondering voor de aangevulde kleur in `lossCheck.ts`
     (`taskTypesWithOpenedColors`) eist de schrijfwijze van nu, en de terugval kan die oude waarde ook niet terugzetten,
     dus opslaan weigert. Dat laatste geldt al op main. Alleen met de flag `ifcForeignContent`. Gezien in review ronde 3
     van optie 2 op #952. Voorstel: een proef met echte uitvoer van die writer, en de uitzondering ook de oude
     schrijfwijze laten herkennen als die verder teken voor teken gelijk is. — B (code)

1679. **VERVOLG (#856): na de twaalf vaste kleuren hebben sommige berekende werksoortkleuren weinig contrast.** De reeks
     in `generatedColor` (`customTaskTypeColors.ts`) toetst geen contrast; de zwakste van de eerste zestig haalde
     1,58:1 in het lichte en 2,20:1 in het donkere thema (hoog contrast haalt 7:1). Ze komen pas bij een dertiende eigen
     werksoort in één planning in beeld. Gezien in review ronde 4 van optie 2 op #952. Voorstel: elke berekende tint
     toetsen aan de echte Gantt-achtergronden en een te zwakke overslaan. — B (code)

1680. **VERVOLG (#856): een werksoort met een expliciete kleur van een vaste werkcategorie houdt die kleur in een nieuw
     project.** Een bestand mag een eigen werksoort de kleur van *Bouw* (`#1E293B`) geven; die blijft bij openen precies.
     Zet je haar in *Mijn werksoorten* en kies je haar in een andere planning naast *Bouw*, dan houdt de projectkopie die
     kleur: `enteringDocument` (`customTaskTypeColors.ts`) kijkt bij een meegegeven kleur alleen naar de eigen
     werksoorten van het document, niet naar de vaste kleuren. Gezien in review ronde 5 van optie 2 op #952.
     Voorstel: daar ook de vaste kleuren meetellen; `enteringDocument` kan dan met `some` en één `freeTaskTypeColor`. — B (code)

1681. **VERVOLG (#856): de berekende reeks werksoortkleuren is begrensd.** Na 2.181 verschillende kleuren geeft
     `freeTaskTypeColor` weer de eerste kleur van de reeks (`#DB2777`). De terugval heeft nog geen gerichte test. Gezien
     in review ronde 5 van optie 2 op #952. Voorstel: een test die de terugval vastlegt. — B (code)

1682. **VERVOLG (#1133): de welkomstspec telt hostwrites over een herlaadbeurt heen.** `welcome-dialog.spec.ts` wist zijn
     `sessionStorage`-log vóór het herladen, dus een write van de vertrekkende pagina (`pagehide`,
     `siteHostSettings.ts`) kan in de nieuwe sessie meetellen. Op main kwam de gevonden write van `ops-personalTaskTypes`
     zo bij `pagehide`, nadat de host op tijd had geantwoord; zolang het hostantwoord echt uitstaat, waren er op main en
     met #1133 nul. Gezien in review ronde 1 van #1133. Voorstel: de log per pagina bijhouden. — B (code)

1683. **VERVOLG (#1133): `withoutTimestamps` in `check-custom-task-type-colors.ts` kan een taakdatum verbergen.** Valt een
     taakdatum samen met het tijdstip van opslaan, dan maakt de vergelijking die ook leeg. Gezien in review ronde 1 van
     #1133. Voorstel: `writeIFCForComparison` (`ifcWriter.ts`) voor de vergelijking van de volledige uitvoer, en de
     functie weghalen. — B (code)

1684. **VERVOLG (#1133): de bibliotheekproef leest na de eerste wijziging de oude werksoorten niet terug.** De controle
     dat lezen niets schrijft staat er; dat de eerste wijziging de al getoonde kleuren van de bestaande werksoorten
     ongewijzigd bewaart, nog niet. Gezien in review ronde 1 van #1133. Voorstel: één vergelijking direct na de eerste
     wijziging. — B (code)

1827. **VERVOLG (#804 keuze 7, werksoorten): verwijderen van een werksoort die het project gebruikt vraagt via `window.confirm`.**
     `deleteType` in `src/components/task-sections/TaskTypeField.tsx` toont de vraag `taskType.confirmRemove` met de
     browservraag in plaats van de eigen `Dialog`/`ConfirmDialog` van de app; die ziet er anders uit dan de rest, volgt
     het thema niet en in de browsertest moet er een `page.once('dialog', …)` voor. De vraag bij hernoemen (keuze 7)
     gebruikt wel de eigen `Dialog`. Voorstel: `ConfirmDialog` met `danger`. — B
1829. **VERVOLG (#804 keuze 7, werksoorten): na "Alleen in mijn lijst" kiest de planner de ene naam en ziet hij de andere.**
     Heet een werksoort in de eigen lijst anders dan in het project (voorbeeld: eigen lijst "Werkvoorbereiding",
     project "Engineering"), dan toont de keuzelijst in `TaskTypeField.tsx` bij een taak die de werksoort al heeft de
     projectnaam, en bij een andere taak de naam uit de eigen lijst; kiest de planner die, dan staat daarna de
     projectnaam op de knop. Ook de keuzes van de kolom *Eigen werksoort* in de Tabel (`taskColumnRegistry.ts`) tonen
     de projectnaam. De werksoort staat nooit twee keer in de lijst en er gaat niets verloren. Dit was op main al zo
     na een hernoeming in Beheer; sinds keuze 7 kiest de planner er bewust voor met *Alleen in mijn lijst*.
     Een projectkopie die geen taak gebruikt, krijgt bij hernoemen sinds het eigenaarsbesluit van 18 november 2026
     stil de nieuwe naam (`renameUnusedProjectTaskType` in `structureSlice.ts`). Er blijven drie gevallen met twee
     namen: (1) na *Alleen in mijn lijst*, zoals hierboven; (2) heet een ándere werksoort in het project al zo, dan
     houdt de ongebruikte kopie haar oude naam, zonder melding (proef "stil: botsing" in
     `check-custom-task-types.ts`); (3) alleen het actieve document krijgt de naam: een ander geopend tabblad houdt
     zijn oude naam, ook als de planner er daarna naar wisselt, tot het bestand opnieuw geopend wordt (een
     ongebruikte kopie bewaart IFC niet) of de planner de werksoort daar opnieuw hernoemt. Daarnaast: ongedaan maken tot een stand waarin een taak
     de werksoort nog gebruikte, zet de naam van toen terug, want die stand bewaart IFC wel. Wat de lijst hoort te
     tonen bij (1) is een keuze voor de eigenaar, bij de handleiding en de teksten. — B
1834. **VERVOLG (#804 keuze 7, werksoorten): een bevestigde hernoeming uit *Taak bewerken* vervalt stil bij een documentwissel.**
     De planner bevestigt in *Taak bewerken* een nieuwe naam voor de werksoort van die taak (*Ook in dit project*) en
     wisselt daarna van document terwijl de dialoog openstaat. Bij het sluiten weigert de store de uitgestelde
     hernoeming als `otherDocument` (`structureSlice.ts`, `projectTaskTypeRename.ts`): de eigen lijst heeft de nieuwe
     naam, de projectkopie de oude, zonder melding. Er gaat niets verloren. Richting: een melding bij deze weigering.
     Haalde Opslaan het laatste gebruik weg (`unused`), dan krijgt de kopie sinds het eigenaarsbesluit van
     18 november 2026 de naam stil, zoals elke ongebruikte kopie; dat geval is opgelost. Gevonden door de review van
     #999, ronde 2. — B (review)
1835. **VERVOLG (#804 keuze 7, opruimen): *Taak bewerken* kopieert de projectcatalogus ook als er geen hernoeming wacht.**
     `TaskTypeField.tsx` bouwt de lijst met de uitgestelde naam met een `map` over alle projectwerksoorten; één
     voorwaarde volstaat om dat over te slaan zolang er niets wacht. Geen fout in gedrag. Gevonden door de review van
     #999, ronde 2. — B (review)
1851. **VERVOLG: één MCP-verzoek berekent de planning opnieuw na voortgang op meerdere voorgangers.**
      De echte dispatcher deed in een plan met 1.000 taken voor 80 percentage-updates op losse taken
      2 volledige berekeningen in 0,26 s. Met 80 onafhankelijke FS-paren waren het 81 berekeningen in
      2,73 s, terwijl het verzoek geen van de opvolgers bewerkte. Beperk het opnieuw berekenen tot
      opvolgers die in hetzelfde verzoek nog een werkelijke start nodig hebben
      (`src/services/mcp/tools/taskTools.ts`). Uit de review van #1003 (GPT-6.2-Sol, xhigh, ronde 4,
      BEVESTIGD, VERVOLG). — B
1852. **VERVOLG: de startregel van Taak bewerken ondersteunt nog twee invoervormen.**
      De app geeft bij bestaande taken een `TaskDialogStartEdit` door. De `string`-tak in
      `src/state/taskDialogSave.ts` ondersteunt daar alleen tests. Laat die tests dezelfde invoervorm
      gebruiken en verwijder de aparte tak voor bestaande taken. Uit de review van #1003
      (GPT-6.2-Sol, xhigh, ronde 5, BEVESTIGD, VERVOLG). — B
1853. **VERVOLG: een getypt startanker vervalt als de actuele rekendatum intussen exact gelijk wordt.**
      Typ in Taak bewerken 22 juni om 07:00 en wijzig in dezelfde dialoog de wachttijd, zodat de
      berekende start precies daarop uitkomt. Bevestig bij 1% de werkelijke start op 9 juni.
      Opslaan houdt het oude anker van 8 juni en voegt geen SNET toe. De invoer zonder expliciet
      tijdstip bewaart beide wel. Bij een vastgelegde `TaskDialogStartEdit` kan de tweede
      gelijkheidstoets tegen de bijgewerkte rekendatum vervallen (`src/state/taskDialogSave.ts`).
      Uit de review van #1003 (GPT-6.2-Sol, xhigh, ronde 6, BEVESTIGD, VERVOLG). — B
1854. **VERVOLG: Taak bewerken legt voortgang vast op basis van een nivelleergat dat Opslaan wist.**
      Fundering duurt vier werkdagen, heeft een nivelleergat van zeven werkdagen en een harde MFO
      op 22 juni 2026. Statusdatum 10 juni. Maak de duur drie werkdagen en zet in dezelfde dialoog
      de voortgang op 1%. Opslaan wist het gat en boekt zonder startvraag 9 juni om 07:00. Main
      (`6f74f000c`) boekt in dezelfde Chromium-proef 10 juni om 07:00, ook zonder vraag. Als alleen
      de kortere duur eerst wordt opgeslagen, is de geplande start op beide versies 18 juni om
      07:00 en verschijnt bij 1% de startvraag. Laat de voortgangstoets ook de gevolgen van
      de duurbewerking meenemen (`src/state/taskDialogSave.ts`). Sol ronde 6, BEVESTIGD.
      Trias (wrakko) deelde dit als VERVOLG in. — B
1855. **VERVOLG: Voortgang in Taak bewerken negeert de voorganger van de nieuw gekozen fase.**
      Bouwfase heeft een einde-startrelatie vanaf Grondwerk van tien werkdagen, met projectstart
      8 juni 2026 en statusdatum 10 juni. Hang Fundering onder Bouwfase en zet in dezelfde dialoog
      de voortgang op 1%. Opslaan verplaatst Fundering en boekt zonder startvraag 8 juni om 07:00.
      Main (`6f74f000c`) boekt in dezelfde Chromium-proef 10 juni om 07:00, ook zonder vraag.
      Als alleen het verhangen eerst wordt opgeslagen, is de geplande start op beide versies
      24 juni om 07:00 en verschijnt bij 1% de startvraag. Laat de voortgangstoets de gekozen
      hiërarchie meenemen (`src/state/progressPlannedStart.ts`). Sol ronde 6, BEVESTIGD.
      Trias (wrakko) deelde dit als VERVOLG in. — B
1856. **VERVOLG: Excel-afmelding rekent bij één ALAP-taak de planning opnieuw door per rij.**
      Importeer 100% voor 180 onafhankelijke taken die op 50% staan in een project met één ALAP-taak.
      De proef in reviewronde 3 van #1115 (GPT-6.2-Sol, xhigh, BEVESTIGD) telde 181 volledige
      berekeningen in 1,04 s, op main één in 0,06 s. Hergebruik een berekening voor rijen die elkaars
      planning niet sturen, met behoud van de werking van ALAP. — B
1857. **VERVOLG: plakken van 100% en 0 restduur rekent onnodig per rij.**
      In een rasterproef met 120 onafhankelijke einde-startparen gaf de gecombineerde plak 120
      volledige berekeningen in 1,08 s. Op main (`f43e761eb`) waren dat er nul in 0,26 s. Op de
      beoordeelde commit (`2d2302897`) gaf alleen de percentagekolom plakken ook nul volledige
      berekeningen. De plak werd telkens aanvaard. Lees bij het voorbereiden van de plak de geplande
      datums uit de taak vóór die op 100% wordt gezet, zodat de bestaande vooruitberekening bruikbaar
      blijft. Uit reviewronde 5 van #1115 (GPT-6.2-Sol, xhigh, BEVESTIGD). — B

2050. **VERVOLG (#954): het taakraster meldt niet dat de uren van anderen veranderen.** In het taakpaneel
      meldt de app sinds #954 de nieuwe duur en per resource oud → nieuw, met Ongedaan maken
      (`src/state/otherWorkNotice.ts`). De rastercellen *Resources* en *Resterend werk* lopen via
      `applyAssignmentSet` in `src/state/gridTransaction.ts` en melden niets: onder *Vaste inzet* maakt
      werk typen in *Resterend werk* de taak langer en groeien de uren van de anderen stil mee. Daar kan één
      cel meerdere toewijzingen tegelijk wijzigen en raakt plakken veel rijen, dus "de andere" is niet
      eenduidig; kies eerst wat de melding dan zegt. MCP, `removeResource` en `moveAssignment` melden
      evenmin. Gezien in de code, niet nagespeeld in de app. — S

2052. **VERVOLG (review van #1120 ronde 2): op een gestarte taak met een urenverdeling lopen contour en werkveld
      uiteen na een inzetwijziging onder Vaste inzet.** In de proef van de review bleef de verrichte periode (20 u)
      staan en gaven *Werk (u)* en de melding 80 resterende uren, maar telden de resterende contourperiodes op tot
      160 uur. De rekenroute brengt de contour eerst op het opgeslagen werk (`src/engine/work/workRuleApply.ts`,
      rond regel 277) en schaalt de werkminuten daarna nog eens met de duur (`src/utils/taskDefaults.ts`, rond
      regel 773). Dat gedrag staat ook op main; #954 leest alleen. Richting: de werkcorrectie één keer uitvoeren.
      Bevestigd door de review, niet zelf nagespeeld. — B

2053. **VERVOLG (review van #1120 ronde 2): Opslaan in Taak bewerken overschrijft een omschrijving die intussen
      van buiten veranderde.** Wijzigt een batch (MCP, extensie) de omschrijving van de taak die in *Taak bewerken*
      openstaat, dan schrijft *Opslaan* de oude concepttekst terug (`src/state/taskDialogSave.ts`, rond regel 270).
      Een batch op een andere taak blijft wel staan. Dat gedrag staat ook op main. Richting: alleen de conceptvelden
      schrijven die in de dialoog bewerkt zijn. Bevestigd door de review, niet zelf nagespeeld. — B

2054. **VERVOLG (#954, review van #1120): Taak bewerken meldt niet dat de uren van anderen veranderen.** In het
      taakpaneel meldt de app een losse bewerking aan een toewijzing met Ongedaan maken (`src/state/otherWorkNotice.ts`).
      In *Taak bewerken* niet: die dialoog bundelt meerdere bewerkingen (inzet, werk, duur, naam, een werksoort) tot
      één stap en heeft *Annuleren* als weg terug. Drie reviewrondes lieten zien waarom een melding met knop daar niet
      past: de knop zette ook andere wijzigingen terug of verdween, stond achter de dialoog, noemde een oude uitkomst,
      verborg meeveranderde uren als er twee toewijzingen bewerkt waren, en werd uitgeschakeld door een
      werksoorthernoeming in hetzelfde venster. Richting, als het gewenst is: een regel in de dialoog zelf die toont
      wat er bij de anderen verandert (ontwerpvraag voor de eigenaar). — B

2055. **VERVOLG (review van #1120 ronde 5): Ctrl+Z na een bibliotheekverversing zet ook de kalenderkopie van het
      project terug.** Een verversing uit de bibliotheek (bijvoorbeeld de gekoppelde kalender van 8 naar 6 uur via
      *Resources → Bibliotheek*, *Toepassen*) maakt geen stap in de geschiedenis (`src/state/slices/librarySlice.ts`,
      rond regel 1078, wist alleen de redo). Een Ctrl+Z van een bewerking van daarvoor zet de hele momentopname
      terug, dus ook de kalenderkopie (weer 8 uur), terwijl de bibliotheek op 6 uur blijft. Dat gedrag staat ook op
      main. De urenmelding van #954 verdwijnt bij zo'n verversing, zodat haar knop dit niet doet. Bevestigd door de
      review, niet zelf nagespeeld. — B

2056. **VERVOLG (review van #1120 ronde 6): de bewaker van de urenmelding legt de stand één publicatie te laat
      vast.** `watchNotice` (`src/state/otherWorkNotice.ts`) leest de projectdata pas nadat `notify` zijn abonnees
      heeft aangeroepen. Wijzigt een abonnee precies op dat moment synchroon projectdata (in de proef een
      testabonnement dat de bibliotheekkalender van 8 naar 6 uur zette), dan blijft de melding op 20 dagen staan
      en zet haar knop ook de kalenderkopie terug. In de app bestaat zo'n route nu niet. Richting: de referenties
      vastleggen vóór de publicatie en dezelfde toets vlak vóór de klikactie. Bevestigd door de review. — B

2057. **VERVOLG (review van #1120 ronde 6): een andere resource met twee toewijzingen op de taak krijgt twee regels
      in de urenmelding.** Een IFC kan één resource twee keer op een taak zetten. Zet Bram op 50 %, dan meldt de app
      bij een tweede, dubbele Anna `Anna: 80 → 160 u` én `Anna: 40 → 80 u`, omdat de vergelijking per toewijzing loopt
      (`src/state/otherWorkNotice.ts`). Richting: de werkminuten per resource optellen vóór afronden en vergelijken,
      zodat er één regel `Anna: 120 → 240 u` staat. De bewerkte resource zelf staat er sinds ronde 4 al niet meer in.
      Bevestigd door de review. — B

1870. **VERVOLG (#1004): *Voorgangers/Opvolgers toewijzen…* blijft in de presentatiemodus hangen.** In de
      presentatie staat de rechterrail er niet (`App.tsx`), maar het rechtsklikmenu van een balk biedt de twee
      items wel (`GanttCanvas.tsx`, `onAssignRelation`). Kies je er een, dan verschijnt er niets; pas na het
      verlaten van de presentatie (F11) opent de keuzerij alsnog, want `ui.pendingRelationAssign` bleef staan.
      Voorstel: de twee items alleen tonen waar het eigenschappenpaneel kan openen. Uit de review van #1004
      (GPT-6.2-Sol, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B

1871. **VERVOLG (#1004): koppelen als keten wordt traag bij een grote selectie.** `linkTasksInChain`
      (`src/state/relationActions.ts`) toetst elke schakel via `createRelationDraftWithFeedback` en
      `addSequence`, die de relatiegraaf per schakel opnieuw opbouwen. In Node kostte een keten van 500 taken
      427 ms en van 1.000 taken 1,5 s, synchroon (één undo-stap). Voorstel: de graaf één keer voorbereiden en geldige
      schakels tijdens de toetsing toevoegen. Browsertijden niet gemeten. Uit de review van #1004 (GPT-6.2-Sol,
      xhigh, ronde 2, BEVESTIGD, VERVOLG). — B

1872. **VERVOLG (#1004): `createRelationWithFeedback` heeft alleen nog testaanroepers.** Sinds de lintknop
      `linkTasksInChain` gebruikt, roept geen app-code de doorgeefwrapper meer aan (`src/state/relationActions.ts`);
      `check-relation-routes.ts`, `check-notifications.ts` en `check-refusal-notices.ts` wel. Voorstel: de wrapper
      weghalen en de tests via `createRelationDraftWithFeedback` of `linkTasksInChain` laten lopen. Uit de review
      van #1004 (GPT-6.2-Sol, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B

1873. **VERVOLG (#1004): toewijzen in het lint blijft actief bij een selectie van een verdwenen taak.** Na een
      nieuwe taak en Ongedaan wijst `selectedTaskIds` nog naar die taak (geen undo-data), dus *Voorgangers/Opvolgers
      toewijzen…* in *Relatie ▾* staan aan. Klikken doet niets meer (`requestRelationAssign` weigert een onbekende
      taak), maar het item had uit moeten staan. *Externe relatie toevoegen…* heeft hetzelfde. Uit de review van
      #1004 (GPT-6.2-Sol, xhigh, ronde 1, BEVESTIGD, VERVOLG). — B

1874. **VERVOLG (#1004): de scheidingsbalk tussen takenlijst en tijdlijn sleept door na een documentwissel.**
      Met de muis ingedrukt op de balk en dan Ctrl+1 of Ctrl+2 verandert de breedte daarna alsnog (gemeten
      375 → 461 px). Die balk start ook voor een gewone muis met `startPointer` (`GanttWorkspace.tsx`), en de
      pointerlisteners in `useSplitter.ts` vallen buiten `endWindowDragsForDocumentSwitch`. De breedte is
      een app-instelling, dus er landt niets in het andere document. Laat de pointeropruiming meelopen in
      dezelfde registratie. Uit de review van #1004 (GPT-6.2-Sol, xhigh, ronde 16, BEVESTIGD, VERVOLG). — B

1875. **VERVOLG (#1004): na Esc houdt de takenlijst haar oude Shift-beginpunt.** A, Shift C in de lijst, Esc, Shift E
      kiest weer A t/m E: de store wist selectie en anker, maar het raster houdt zijn lokale anker zolang de
      store er geen nieuw geeft (`withSelectionAnchor` alleen met een anker). Bestond al op main. Het anker bij
      een selectiewissel van buiten op de cursor zetten brak het bestaande contract van
      `check-task-grid-published-selection.ts`; dat vraagt een eigen afweging. Uit de review van #1004
      (GPT-6.2-Sol, xhigh, ronde 5, BEVESTIGD, VERVOLG). — B
1876. **VERVOLG (#1004): twee omzettingen van een rasterrij naar haar taken.** `gridAnchor` in
      `FullTaskGrid.tsx` bepaalt opnieuw welke taken bij een taakrij of mijlpalenreeks horen; `selectableRow`
      in `src/engine/taskGrid/selection.ts` doet dat al. Eén omzetting volstaat, plus het weglaten van de
      spookregel bij publiceren naar de store. Opruimen, geen fout. Uit de review van #1004 (GPT-6.2-Sol,
      xhigh, ronde 6, BEVESTIGD, VERVOLG). — B
1877. **VERVOLG (#1004): het menu Relatie loopt de zichtbare rijen twee keer door bij elke wijziging.**
      `RelationDropdown` in `ribbonWidgets.tsx` abonneert zich op `selectionInView` én `chainOrder`, ook
      bij nul of één gekozen taak en met het menu dicht; `chainOrder` maakt per rij een tijdelijke array.
      Eén doorloop, alleen bij twee of meer gekozen taken, volstaat. Het effect op scrollen is niet gemeten.
      Uit de review van #1004 (GPT-6.2-Sol, xhigh, ronde 7, BEVESTIGD, VERVOLG). — B
1878. **VERVOLG (#1004): in de 26 andere talen belooft de lintuitleg nog de klikvolgorde.** #1004 maakt de
      keten de volgorde op het scherm en past `menu:ribbon.relationLinkSelectedHint` en de Help aan in nl en
      en. De andere talen houden de oude tekst ("de eerst gekozen taak wordt voorganger") tot de
      vertaalstraat ze bijwerkt; de bronhash staat al op verouderd. Een nieuwe sleutel zou tot dan op de
      Engelse tekst terugvallen. Gezien in het Duits. Uit de review van #1004 (GPT-6.2-Sol, xhigh, ronde 10,
      BEVESTIGD, VERVOLG). — B
1879. **Een tabklik of het sluitkruis legt de open relatiepopover eerst vast.** Na een relatiesleep staat het
      venster *Type relatie* open. Klik je dan op een ander documenttabblad, dan legt de klik buiten het
      venster de relatie eerst vast in het document dat je verlaat (`RelationTypePopover`, bevestigen bij
      `mousedown` buiten). Het sluitkruis van het tabblad doet hetzelfde, nog vóór de sluitvraag. Ctrl+1 en
      de andere documentwissels zonder muis annuleren het venster wel (#1004). Mogelijke oplossing: een
      uitzondering voor de documentknoppen in de klik-buiten-handler. Uit de review van #1004 (GPT-6.2-Sol,
      xhigh, ronde 11, BEVESTIGD, VERVOLG). — B
1910. **VERVOLG (#1004): stap 6 van *Relaties leggen* belooft te veel van Enter.** In
      `public/docs/{nl,en}/howto-relaties-leggen.md`, sectie *Een relatie toevoegen in het paneel Eigenschappen*,
      staat "Druk op Enter of klik op het vinkje". Na het invullen van een lag verwerkt Enter in het
      lagveld alleen die waarde (`SequenceLagInput.tsx`), en met de zoeklijst nog open kiest Enter eerst de
      gemarkeerde treffer. Laat stap 6 in beide talen naar het vinkje verwijzen. Staat ook zo op main.
      Uit de review van #1004 (GPT-6.2-Sol, xhigh, ronde 20, BEVESTIGD, VERVOLG). — B
1973. **Rond de jaarwisseling hebben twee buurweken dezelfde weekband.** Met *Alleen werkbare dagen tonen* aan
      krijgen de kolommen van oneven weeknummers een band (`drawGridBackground` in `GanttRenderer.ts`, ADR 0130). Na
      een jaar met week 53 volgt week 1: twee oneven weken achter elkaar met dezelfde band. Vanaf 2 px per dag
      markeert de weeklijn die grens nog (`gridDensityForZoom`); daaronder vervalt de weeklijn en is de grens alleen
      te zien waar een maandlijn ermee samenvalt. Gelezen in de code (`getWeekNumberFor`) en door een tekenproef van de reviewer bevestigd. — B
1974. **Op een near-critical balk tekent het duurpilletje zich slecht af.** Het pilletje tijdens het rekken heeft de
      accentkleur (licht #D97706); een near-critical balk is amber #F59E0B (`BRAND.nearCritical` in
      `themePalette.ts`). Met de analyse aan is de kleurverhouding van pilvlak tegen balk 1,48:1, dus het vlak valt
      bijna weg. De tekst blijft leesbaar: in het lichte thema is hij donkerbruin (`--oa-text-on-accent` #1C1917),
      5,49:1 tegen het pilvlak, en de rand in de paneelkleur scheidt pil en balk (`drawDragDurationBadge`,
      ADR 0136). Uitgerekend uit de themakleuren en door een tekenproef van de reviewer bevestigd. — B
1975. **Een relatiepijl kan onder een balk lopen als er geen vrije kolom is.** `pickColumn` in `GanttRenderer.ts`
      zoekt een verticale kolom zonder balk in de rijen tussen voorganger en opvolger, alleen in de corridor tussen
      de twee eigen kolommen. Is daar geen gat, dan neemt hij toch de eerste kolom, en het stuk onder een
      tussenliggende balk is onzichtbaar, omdat pijlen vóór de balken worden getekend (ADR 0132). Gelezen in de
      code. — B
1976. **Een baselineruit dekt een relatiepijl in de goot af.** Pijlen reizen horizontaal op de rijgrens
      (ADR 0132), en de baselinestrook ligt onder in de rij. Bij rijhoogte 32 zonder resource-accent loopt de strook
      van 26,6 tot 31,6 px en steekt een baselineruit (halve diagonaal 4 px, `baselineDiamondSize`) tot 33,1 px, dus
      over de rijgrens. Omdat de baseline na de pijlen wordt getekend, valt de pijl daar weg. Uitgerekend uit
      `barLayout` (`rowGeometry.ts`) en `drawBaselineOverlay`. — B
1977. **Constraintpin en aantekeningstip staan bij een uurtaak op de dagrand, niet op de balkrand.**
      `drawConstraintMarkers` en `drawNotesIndicator` in `GanttRenderer.ts` rekenen met `parseDate(shownStart/
      shownFinish)`, dat de tijd weglaat: een pin aan de startkant staat op 00:00 van de startdag, een pin aan de
      eindkant en de tip op het einde van de einddag. De balk zelf staat op het tijdstip (`barGeometry`). Een taak
      van 10:00 tot 12:00 heeft zo bij 40 px per dag een startpin ongeveer 17 px links van de balk, een eindpin
      ongeveer 20 px en de tip ongeveer 14 px rechts ervan. Gelezen in de code en bevestigd door een tekenproef van
      de reviewer. — B
1981. **Na inspringen kan een groep in een andere volgorde landen dan zij zichtbaar stond.** Inspringen
      (`indentEdit` in `src/state/slices/taskSlice.ts`) zet de taak achteraan in de `childIds` van haar nieuwe ouder,
      maar laat haar plek in de rauwe takenlijst staan. De weergave leest `childIds`, `flattenOrder` (WBS) en
      `moveTasksTo` lezen de rauwe lijst. Proef: hoofdtaak P, hoofdtaak X, subtaak A onder P; X inspringen. Onder P staat
      dan zichtbaar A (WBS 1.2) vóór X (WBS 1.1). Sleep A en X samen onder een andere fase: daar staat X vóór A, omdat
      `moveTasksToEdit` de groep op `flattenOrder` sorteert. Bron: proef van de reviewer in de store, bij de opruiming
      van het commentaar in `taskSlice.ts`. Zie ADR 0150 en 0151. — B
2006. **De status- of voortgangslijn ligt op het papier en in het raster boven de labels bij de balken, in de vector-PDF eronder.**
    `renderReport` (`src/services/print/printPreview.ts`) tekent de lijn na de labels (`drawStatusReferenceLine`). De
    SVG-opname van het papier (`SvgRecordingDraw2D`) en het canvas van de rasterexport (`CanvasDraw2D`) houden de volgorde
    van de aanroepen aan, dus daar ligt de lijn boven de tekst. `paginateVector.ts` zet alle vormen in één Form-XObject en
    de tekst daarna per blad, dus in de vector-PDF staat een label boven de lijn. Waar de lijn door een taaknaam loopt,
    verschilt de vector-PDF van het papier. Gezien in de code van alle drie de routes en door een tweede controle in de code bevestigd;
    zie ADR 0232. — B
2007. **De bovengrens van de curvekolom is niet nagemeten voor alle 28 talen.** `COL.curve.w` (98 px, in
    `src/services/print/printPreview.ts`) is volgens het weggehaalde commentaar de breedte waarop de langste curvenaam
    van veertien talen past; de app heeft er nu 28. `measureCurveColumnWidth` begrenst de kolom op die breedte, dus een
    langere vertaalde curvenaam wordt in de cel afgekapt. Niet gemeten. — S
2336. **Op vaste schaal met een tabel die minstens zo breed is als de afdrukbare breedte, valt de tijdas van de afdruk
    weg.** `computeTileLayout` (`src/services/print/tileLayout.ts`) geeft bij `mode: 'actual'` één kolom als
    er naast de herhaalde tabel geen ruimte overblijft (`(printW − frozenPtW) / scale` niet groter dan 0), ook als de bron
    breder is dan één blad. Proef met de functie zelf: A4 staand, `mode: 'actual'`, `logicalWidth` 2000,
    `logicalHeight` 500, `frozenColumnWidthPx` 800 geeft `cols` 1 met één venster van x = 0 tot 729,7; de bron van 729,7
    tot 2000 komt op geen blad. Met `frozenColumnWidthPx` 700 zijn het 44 kolommen. Op de Gantt-afdruk is
    `frozenColumnWidthPx` de tabelbreedte, en de naamkolom alleen mag tot `NAME_COLUMN_AUTO_MAX` (800 px) breed zijn;
    Nagespeeld met de rapporttekenaar, het afdrukvoorbeeld en de lettermeting van Inter, niet in de browser: A4
    staand, *Vaste schaal* en *Taaknaam → Volledig* gaf een naamkolom van 800 logische px en één blad, met x = 729,71
    als uiterste bronpositie; de hele tijdas viel weg. Met de standaardkolommen, de naamkolom handmatig op 400 px en
    de rapportletter op 125 % was de tabel 810 px; met de volledige naam en 125 % 1310 px, ook te breed voor A4
    liggend en A3 staand (grens 1058,52 px). De app waarschuwt dan dat de tijdlijn smal wordt en laat de export
    doorgaan. Zie ADR 0351. Issue #1238. — B

2337. **Op vaste schaal met een tabel net smaller dan de afdrukbare breedte kunnen duizenden bladen ontstaan.**
    `computeTileLayout` (`src/services/print/tileLayout.ts`) rekent het aantal kolommen uit de ruimte die naast de
    herhaalde tabel overblijft. Nagespeeld met de rapporttekenaar en het afdrukvoorbeeld, niet in de browser: A4
    staand, *Vaste schaal*, een automatisch gemeten tabel van 729 px en een planning van januari tot oktober op 22 px
    per dag gaf 9496 bladen; na het eerste blad komt er per blad 0,71 logische px tijdas bij. Het afdrukvoorbeeld
    (`ReportPaperView.tsx`) maakt voor elk blad een element en de vectorpagineerder (`paginateVector.ts`) voegt elk
    blad toe aan de PDF. Tijd en geheugen bij dat aantal zijn niet gemeten. Issue #1238. — B

2400. **Een rechtermuisklik onder de kolomknop (+) op de hoogte van een taak opent geen menu voor lege ruimte.**
    Sinds PR #1248 (issue #1246) loopt elke rij in de taaktabel door de kolomknopstrook (32 px) heen tot aan
    de rand van het paneel (`.task-grid-data-row`, `margin-inline-end` in `src/styles/globals.css`). Een klik in die
    strook valt dus op de rij, en `onContextMenu` in `DataGridCore.tsx` roept `onEmptyContextMenu` alleen aan
    buiten een rij. Vóór die PR kwam een rechtermuisklik daar wel bij het menu voor lege ruimte. Bevestigd in de
    review van PR #1248. — B
2346. **Het sleeplabel van een stuksleep op een urentaak telt bij kwartierzoom kwartieren als uren.**
    `handleSplitDrag` in `useBarDrag` (`src/components/canvas/hooks/useBarDrag.ts`) zet het label op
    `Math.round(lengte / unitMinutes)`, met `unitMinutes` uit `splitUnitMinutes`: bij een urentaak de snapstap van de
    zoom (`hourSnapMinutesFor`, 60 of 15). Het label staat dan in uren (`hourMode`) en `GanttCanvas` toont het met
    `task:split.gapHours` of `task:split.pieceHours`. Bij een snapstap van 15 minuten (*Kwartieren tonen bij ver
    inzoomen* aan en ver ingezoomd) geeft een stuk van 120 minuten 120 / 15 = 8 en toont het label "Stuk: 8 uur".
    Bereikbaar via de gewone stuksleep met de kwartieroptie aan. In de code bevestigd door een tweede lezer, niet in
    de app nagespeeld; de browsertests in `task-split.spec.ts` lezen het label niet bij kwartierzoom. — B

2347. **Een bodysleep van nul kolommen in de dagenmaat overschrijft stil het startanker.** `handleDayMeasureDrag` in
    `useBarDrag` (`src/components/canvas/hooks/useBarDrag.ts`) rekent vanaf de getoonde start (`originalStart`, uit
    `shownStart` in `useGanttPointerCoordinator`) en schrijft niets alleen als `scheduleStart`, `scheduleFinish` en
    `scheduleDuration` al gelijk zijn aan de uitkomst. Bij een taak die een voorganger opschuift, ligt het anker
    `scheduleStart` vóór de getoonde start, dus ook nul stappen schrijven de getoonde start als anker, met een
    undo-stap en zonder SNET (`constraintForDraggedStart` geeft niets als de start gelijk is aan de berekende start).
    Route: dagzoom op 60 px per dag, een gewone opvolgertaak met anker 7 september, getoond op 9 september en 5 dagen
    lang; de body 5 px bewegen en loslaten. De balk blijft op 9 september en de duur op 5 dagen, maar de store zet het
    anker op 9 september. Verwijder daarna de voorganger en druk F5: de taak blijft op 9 september, terwijl ze zonder
    het korte gebaar terugvalt op 7 september. Proef uit de review van #1249, met gesimuleerde muisgebeurtenissen in
    Node en de echte store, niet in de browser. `handleHourDrag` vergelijkt op dezelfde manier met `scheduleStart`;
    die route is niet nagespeeld. Issue #1250. — B

2348. **Een stukrand in de dagenmaat toont tot F5 een te laat einde.** Na een stuksleep schrijft `applyTaskSplits`
    (`src/state/splitMutations.ts`) het einde voorlopig met `splitScheduleFinish` (`src/engine/scheduler/splitEdit.ts`).
    Bij een dagtaak met tijden is dat het laatste blokeinde van de werkdag die `addWorkDays` voor de spanne geeft, ook
    als de spanne op een breuk van een werkdag eindigt; de solver neemt die breuk wel mee. Route: een taak in het
    OPS-profiel van twee werkdagen met één werkdag pauze ertussen, ingezoomd tot uren, de rechterrand van het laatste
    stuk één uur korter. De store schrijft meteen 1,875 d, maar de getekende rand blijft op woensdag 16:00; pas F5
    zet hem op 15:00. Proef uit de review van #1249, niet in de browser. — B

2450. **Een tekst in een terugvalletter kan zonder melding uit de vector-PDF wegvallen als er een tweede terugvalletter
    geladen is die niets tekent.** `paginateVectorToPdfBytes` (`src/services/print/paginateVector.ts`) laadt elke
    terugvalletter (de `fallbackFonts` van de aanroeper en de CJK-aanbieders van een extensie) waarvan `covers` een
    ongedekt teken raakt, en geeft na de eerste render alleen een letter met gebruikte tekens een `embed`.
    `PdfVectorDraw2D.fillText` (`src/services/pdf/pdfVectorDraw2d.ts`) zet tekst langs de weg van de terugvalletters alleen
    in de PDF als elke geladen letter een `embed` heeft (`cjkEmbedReady`). Nagespeeld met `paginateVectorToPdfBytes` en
    één `fillText` (A4 staand, op de breedte), in twee opstellingen. (1) Rapportletter Carlito, Inter als `fallbackFonts`,
    plus een aanbieder via `registerCjkFontProvider` met de Inter-bytes en een `covers` die voor elk teken waar geeft;
    tekst `Fase 1 ↩ 2` (U+21A9 mist in Carlito, staat in Inter). Zonder die aanbieder heeft de laatste render één
    tekstplaatsing, met de aanbieder nul, en de PDF komt er zonder fout. (2) Rapportletter Inter en aanbieders met
    Noto Sans Coptic (`tests/planning/fixtures/fonts/`) en `covers` = de glyphs van die letter; tekst `Ⲁⲃⲅ fase`. Met één
    aanbieder één plaatsing, met twee gelijke aanbieders nul, zonder fout. Op het blad staat de tekst dan niet, en er
    komt geen rasterexport; de terugvalletter met tekens is dan wel ingebed. Treft de Gantt-afdruk en de tabelrapporten
    (beide via `paginateVectorToPdfBytes`). Beide exportpaden (`exportGanttReportPdf.ts`, `ReportPanel.tsx`) geven zelf
    hoogstens één terugvalletter mee (Inter, als de rapportletter niet Inter is); in de app treedt dit dus alleen op met
    een extensie die een aanbieder registreert (`api.pdfFonts.register`). — B

2451. **De dekking van een teken wordt voor beide gewichten één keer bepaald, met één gewicht.** `checkCoverage` en
    `checkCoverageComplex` (`src/services/pdf/pdfVectorDraw2d.ts`) bewaren per teken één uitkomst voor gewoon en vet:
    het gewicht van de eerste tekst met dat teken beslist. `collectCjkCodepoints` en in
    `src/services/pdf/reportTextMeasure.ts` `fallbackIndexFor`, `needsFallback` en `splitFallbackRuns` kijken alleen in
    de gewone letter, ook voor vette tekst. Bij de zes meegeleverde paren (Inter, Carlito, Liberation Sans, Serif en
    Mono, Noto Sans Arabic) hebben gewoon en vet dezelfde tekenset (fontkit `characterSet`, nagemeten); voor een eigen
    lettertype (`customReportFont.ts` kiest gewoon en vet per familie) en de vette letter van een CJK-aanbieder is dat
    door niemand nagegaan. Mist het vette bestand een teken dat het gewone heeft, dan kan vette tekst in de PDF een leeg
    vakje tonen zonder rasterexport; niet nagespeeld. — S

2452. **Een teken dat de rapportletter mist en Noto Sans Arabic wel heeft, kan in een tekst zonder Arabisch of
    Hebreeuws een vakje worden in de vector-PDF.** `checkCoverage` (`src/services/pdf/pdfVectorDraw2d.ts`) telt zo'n teken als
    gedekt door Noto Sans Arabic, maar een tekst zonder Arabisch of Hebreeuws tekent `fillText` nooit met Noto. Zo blijft
    zo'n teken buiten de ongedekte tekens van de eerste render, laadt `paginateVectorToPdfBytes`
    (`src/services/print/paginateVector.ts`) daarvoor geen terugvalletter, en zet de rapportletter het op glyph 0.
    Proef uit de review van #1252, met `renderReport` en de pagineerder in Node, niet in de browser: het meegeleverde
    Zuidas-project, een taak hernoemd naar `Repère « lot A »` met de smalle vaste spatie U+202F binnen de
    aanhalingstekens, Liberation Mono als rapportletter, de voortgangsweergave uit. De PDF kwam er zonder fout; de
    paginastroom heeft voor beide smalle spaties glyph `0000`. Met een `✓` erbij in dezelfde export laadde Inter wel als
    terugval en kwamen de spaties uit F4. Nagemeten met fontkit: Liberation Mono heeft U+202F niet, Noto Sans Arabic en
    Inter wel. Zie ADR 0384. Issue #1255. — B

2484. **Een kalender en een duur in dezelfde rij plakken geeft een andere duur dan dezelfde duur na de kalenderwissel.**
      `parseScheduledTaskDuration` (`src/engine/taskGrid/taskColumnRegistry.ts`) leest een duurtekst die
      `parseTaskDurationInput` niet leest, zoals `2d 4u`, vóór de transactie als minuten, met de kalender die de taak op
      dat moment heeft. `applyCellEdits` (`src/state/gridTransaction.ts`) plant die minuten daarna in de geplakte
      kalender. Nagespeeld met `planTaskGridPaste` en `runGridMutation` in Node, niet in de browser: een nieuwe taak van
      1 d op de projectkalender (8 u per dag) en een tweede kalender met 4 u per dag. Kalender en `2d 4u` in één rij
      geplakt: de klembordparser levert 1200 minuten en de taak krijgt 5 d, zonder melding. Eerst de kalender geplakt en
      daarna `2d 4u`: 720 minuten en 3 d. Issue #1279. — B

2485. **Resterend werk plakken op een taak in kalendertijd valt weg zonder fout en zonder melding.** `planTaskGridPaste`
      (`src/engine/taskGrid/clipboard.ts`) levert voor *Resterend werk* een `assignment-set`. `applyAssignmentSet`
      (`src/state/gridTransaction.ts`) slaat de werkbewerking over, omdat `captureTriangle`
      (`src/engine/work/workRuleApply.ts`) voor een taak met `durationType: 'ELAPSEDTIME'` geen momentopname geeft
      (`workRuleApplies`). De cel telt niet mee als overgeslagen cel (`pasteSkippedReadOnly`). Nagespeeld met
      `planTaskGridPaste` en `runGridMutation` in Node, niet in de browser: een taak van 2 d met één werkresource
      *Ploeg* op inzet 1, zonder opgeslagen restwerk, daarna op `ELAPSEDTIME` gezet en doorgerekend. In *Naam* en
      *Resterend werk* geplakt: `Nieuw` en `Ploeg: 10`. De transactie slaagt en de naam wordt `Nieuw`, maar het restwerk
      van de toewijzing blijft leeg (het token droeg 600 minuten), en er komt geen melding. Issue #1279. — B

2486. **Een kalenderwissel in het raster laat inzet en werk staan als het plan van de kalenderwrites tijdgefaseerde
      sturing laat vervallen.** In `applyCellEdits` (`src/state/gridTransaction.ts`) staat `settleCalendarChange` rechts
      van `timephasedGuidanceLost ||=`. Geeft het plan van de kalenderwrites al `timephasedGuidanceLost`, dan draait de
      werkregelbrug voor de kalenderwissel niet; `updateTask` (`src/state/slices/taskSlice.ts`) roept haar wel aan.
      Nagespeeld met de store in Node, niet in de browser: een taak van 4 d op de projectkalender (8 u per dag) met één
      werkresource op inzet 1 en restwerk 1920 minuten, en met `timephasedFinishFloor`, `timephasedStartAnchor` en één
      `timephasedDurationWalks`, doorgerekend; daarna de kalender gewisseld naar een kalender met 4 u per dag. Via
      `runGridMutation` (celwrite `task.calendarId`) bleef het restwerk 1920 minuten en bleef de walk staan. Via
      `updateTask` werd het restwerk 960 minuten en was de walk weg. Dezelfde rasterwissel zonder die drie velden gaf
      960 minuten. Issue #1280. — B

2500. **Plakken in het datumveld leest dag-maand-jaar, ook bij een andere Datumnotatie.** `handlePaste` in
      `DateTextInput` (`src/components/common/DateTextInput.tsx`) leest de geplakte tekst met `parseFlexibleDate`, dat
      `parsePersonalDate(raw, 'dmy')` is. De celeditor van het raster leest met de ingestelde notatie
      (`parsePersonalDate(text, notation)` in `src/engine/taskGrid/editors.ts`). Nagespeeld in Node met
      `parsePersonalDate`: `07-06-2026` geeft met `'dmy'` 2026-06-07, met `'mdy'` 2026-07-06 en met `'ymd'` `null`. Met
      de Datumnotatie maand-dag-jaar legt het datumveld na het plakken van `07-06-2026` dus 7 juni vast (een volledige
      datum plakken legt meteen vast), terwijl het raster dezelfde tekst als 6 juli leest. Open vraag: hoort plakken de
      Datumnotatie te volgen? De plakroute is in de code gelezen, niet in de browser nagespeeld. Issue #1297. — B

2501. **Een geplakte tekst die geen volledige datum is, komt als cijfers in één datumvakje.** In `handlePaste`
      (`DateTextInput`, `src/components/common/DateTextInput.tsx`) geeft `parseFlexibleDate` `null` voor een datum met
      tijd. Nagespeeld in Node: `13-05-2027 07:00` (de vorm van `displayDateTime` bij dag-maand-jaar, zoals het raster
      een datum met tijd toont) en `2027-05-13T07:00` geven allebei `null`. Het veld laat dan het gewone plakken in het
      vakje met de focus toe, en `nextSegmentState` houdt daarvan alleen de cijfers, afgekapt op de lengte van het
      vakje. De andere vakjes blijven staan. Vormen de vakjes zo een bestaande datum die van de oude afwijkt, dan biedt
      het veld die bij het verlaten zonder eigen melding aan, en ze wordt vastgelegd tenzij de aanroeper haar weigert
      (`onCommit`); is het overgebleven dagnummer gelijk aan de dag die er stond,
      dan verandert er niets.
      Proef uit de review van #1284, in Node met gesimuleerde tekstvakjes: met `20-07-2026 08:00` in het veld (waarde `2026-07-20T08:00`) en
      het dagvakje geselecteerd geeft plakken van `13-05-2027 07:00` het dagvakje `13`, en het veld legt
      `2026-07-13T08:00` vast (13-07-2026 08:00). Wat de browser bij echt plakken met de selectie en `maxLength` doet, is
      niet in een browser gemeten. Issue #1297. — B

2502. **De Hongaarse hints staan in de verkeerde datumvakjes.** `placeholders` in `DateTextInput`
      (`src/components/common/DateTextInput.tsx`) neemt aan dat `dateInput.placeholder` in dag-maand-jaar-volgorde
      staat: het eerste deel gaat naar het dagvakje, het tweede naar het maandvakje, het derde naar het jaarvakje. De
      Hongaarse vertaling (`src/i18n/locales/hu/common.json`) is `éééé.hh.nn.`, in de volgorde jaar, maand, dag.
      Nagespeeld in Node met dezelfde splitsing: het dagvakje krijgt de hint `éééé` en het jaarvakje `nn`. De andere 27
      talen staan in dag-maand-jaar-volgorde. — B

2503. **Een jaar van vier cijfers onder 0100 wordt 20xx.** `parsePersonalDate` (`src/utils/displayDate.ts`) telt 2000
      op bij elk jaar onder 100, ook als het met vier cijfers is getypt. Nagespeeld in Node: `01-06-0026` en `0026-06-01`
      geven 2026-06-01, terwijl een jaar van drie cijfers wordt aangenomen als dat jaar: `01-06-203` geeft 0203-06-01,
      het jaar 0203 (`existingIsoDate` vult het jaar aan tot vier cijfers). In het datumveld (`DateTextInput`) wordt een
      getypt jaar `0026` bij het afronden dus 2026, zonder melding; dezelfde functie leest ook de datumcellen van het
      raster (`src/engine/taskGrid/editors.ts`). Open vraag: hoort `0026` 2026 te worden of geweigerd? — B

2504. **Een scheidingsteken na automatisch doorspringen kan bij het overschrijven van een ingevulde datum de maand
      overslaan.** In `DateTextInput` (`src/components/common/DateTextInput.tsx`) selecteert `handleChange` na een vol
      dagvakje de inhoud van een gevuld maandvakje (`focusSeg` met `'all'`). Een `-`, `/` of `.` daarna typt
      `handleKeyDown` niet in die selectie, maar zet de focus met een lege cursor aan het begin van het jaarvakje
      (`focusSeg` met `'start'`); staat daar al een jaar van vier cijfers, dan past er door `maxLength` geen cijfer meer
      bij. Proef uit de review van #1284, in Node met gesimuleerde tekstvakjes, niet in de browser, met de Datumnotatie
      dag-maand-jaar: in *Kalenders* een feestdag met Van 20-07-2026 en Tot 07-08-2026, één klik op het dagvakje van
      *Van*, `21-06-2026` typen en Enter. Het veld legt 21-07-2026 vast, zonder veldfout. De kalenderdialoog
      (`commitOnInputEnter` en haar layout-effect in `src/components/dialogs/CalendarDialog.tsx`) neemt die datum aan
      en schrijft de feestdag naar het project. Voorstel: laat de scheidingstoets de bestaande selectie staan als het
      veld zojuist automatisch is doorgesprongen. Issue #1296. — B
2521. **Waarschuwingspaneel en Verschuivingen in het lint zetten hun paneel uit als je op de niet-actieve knop klikt
      terwijl het paneel aan staat maar niet in beeld is.** De knoppen (`warningsPanelButton` en
      `scheduleShiftPanelButton` in `ribbonConfig.tsx`) zijn alleen actief als de rail in beeld is, maar hun klik keert
      de vlag om (`COMMANDS.toggleWarningsPanel`, `setUI({ showScheduleShiftPanel: !showScheduleShiftPanel })`).
      Eigenschappen en Resourcedock kiezen op de getoonde stand. Proef in Node met een eigen store-context: nieuw
      project, `showWarningsPanel` en `showScheduleShiftPanel` aan, dan (a) `rightPanelCollapsed: true`, of (b) op
      Beeld het volledige resourcepaneel (`showResourcePanel: true`, `resourcePanelDocked: false`). In beide gevallen
      zijn de knoppen niet actief; na de klik van elk staan beide vlaggen uit, blijft de rail uit beeld en is (a) nog
      ingeklapt. Met Eigenschappen in dezelfde opzet komt de rail na één klik in beeld met het paneel aan. Ctrl+Shift+L
      voert dezelfde opdracht uit als de knop Waarschuwingspaneel. Niet in de browser nagespeeld. — B

2540. **Scrollen naar een datum geeft `NaN` als `viewStartDate` of het doel geen leesbare datum is.**
      `computeScrollToDate` (`src/utils/ganttViewport.ts`). Nagespeeld in Node, de functie los gebundeld met esbuild:
      zonder taken, zonder datum en met een lege `view.viewStartDate` geeft hij `NaN`; ook met één taak (start
      2026-02-02, einde 2026-02-06), doel 2026-03-01 en een lege `viewStartDate`; en zonder taken en zonder datum met
      `viewStartDate` 2026-01-01 en `project.statusDate` `onzin`. Bij een onleesbare `viewStartDate` geeft
      `computeEffectiveViewStart` die invoer terug (ADR 0501), en die levert daarna `NaN`. In de code gelezen, niet in de
      app nagespeeld: Ctrl/Cmd+Home (`nav.scrollToToday` in `shortcutRegistry.ts`) geeft de uitkomst aan `setScroll`
      (`viewSlice.ts`); `Math.max(0, NaN)` is `NaN`, en `clampGanttScroll` met `NaN` en een bovengrens geeft in Node
      `NaN` terug. Een IFC-bestand kan zo'n datum opleveren: in een kopie van het voorbeeld *Rijwoningen De Akkers* met
      `StatusDate` `onzin` kwam die tekst via `readIFC` in de store, en de actie achter Ctrl/Cmd+Home zette `scrollX`
      op `NaN` (in Node, zonder canvas); met een herstelde statusdatum gaf dezelfde actie weer een getal. De wizard
      en een nieuw leeg project geven een geldige oorsprong. — B

2541. **De fit van het project geeft een onbruikbare zoom als een taakdatum geen datum is maar wel als tekst wordt
      vergeleken.** `computeFitToProject` (`src/utils/ganttViewport.ts`) kiest de vroegste start en het laatste einde
      door de teksten te vergelijken en leest ze daarna pas als datum. Nagespeeld in Node, de functie los gebundeld met
      esbuild, breedte 1000, zonder kwartierzoom, kalenderdagen, taken zonder werkelijke datums en zonder late datums:
      taak a van 2026-02-02 tot 2026-02-06 en taak b met start 2026-02-02 en einde (`earlyFinish` en `scheduleFinish`)
      `x2026` geven zoom en scroll `NaN`. Taak a met taak b met start `0` en einde 2026-02-06 geeft `viewStartDate` `0`,
      zoom 0,5 (de ondergrens) en scroll 7: `parseDate` leest `0` in Node als 2000-01-01. In de code gelezen, niet in de
      app nagespeeld: Ctrl+0 (`fitToProject`) en de fit na het openen (`pendingFit`) in
      `useGanttViewportCoordinator.ts` geven de zoom aan `setZoom`, en `Math.max(0.5, Math.min(max, NaN))` is `NaN`.
      Via een IFC-bestand, in Node zonder canvas: met `x2026` als taakeinde neemt `readIFC` de tekst over, maar stopt
      het activeren van het document met een `RangeError` vóór de fit, zodat de `NaN` alleen voor de losse functie is
      gezien; met taakstart `0` slaagt het openen en begint de berekende fit op 1999-12-31 met zoom 0,5, een verkeerde
      uitsnede. — B

2571. **In het donkere thema is paletkleur 1 van een resource bijna kritiek-rood.** `ensureThemeVisible`
      (`src/engine/renderer/resourcePalette.ts`) verlicht rood-700 `#B91C1C` uit `RESOURCE_PALETTE` naar ongeveer
      `#e03232`, vlak bij kritiek-rood `#DC2626`; een resourcebalk of -accent in die kleur is dan nauwelijks van een
      kritieke taak te onderscheiden. Uit het weggehaalde commentaar in dat bestand,
      niet nagemeten. — S
2572. **Tekst in `text-critical` haalt in het donkere thema geen AA-contrast.** Tailwind leidt `text-critical` af van
      `--color-critical` (`#DC2626`, `src/styles/globals.css`), en die tekst staat in `ExtensionConsentDialog`,
      `BenchmarkDialog`, `TaskCpmResultSection` en `SiteOpenDialog`. Op de donkere kaart blijft het contrast onder de 4,5:1
      van AA. Uit het weggehaalde commentaar in `themePalette.ts`, niet nagemeten. — S
2573. **De mijlpaalkleur valt samen met een documentkleur.** `BRAND.milestone` in `themePalette.ts` is `#7C3AED`,
      dezelfde tint als `GANTT_TRACE_COLORS.successorDriving` en als `DOC_PALETTE[3]` (`src/utils/documents.ts`). Bij
      een op de acht documenten is de identiteitskleur van het document dus de kleur van een mijlpaal. Uit het
      weggehaalde commentaar, de hexwaarden in de code nagekeken. — S
2770. **Na een afgewezen taakgridvoorkeur overschrijft verticaal scrollen haar met de standaardvoorkeuren.**
     `hydrateTaskGridPreferences` met `autoWrite: false` (`src/state/slices/taskGridSlice.ts`) houdt alleen de
     automatische kolombreedtemeting tegen. De scrollhandler van `DataGridCore.tsx` geeft bij elke scroll ook de
     horizontale positie door, ook als die gelijk bleef, en de opslagactie schrijft dan de getoonde standaardvoorkeuren
     over de afgewezen ruwe waarde. Gezien in de review van #1361 (Sol), in Node nagespeeld vanaf de store-aanroep, niet
     in de browser. — B

2446. **Na opslaan en heropenen staat automatisch WBS-nummeren aan, terwijl het in de planner uit stond.** Flag aan
    nagespeeld; flag uit niet nagegaan. `tests/fixtures/ifc-foreign/twee-werkplannen.ifc` heeft de codes 1, 1.1, 1.2 en 9
    en noemt `wbsAutoNumber` niet; openen leidt dan niets af (`inferWbsAutoNumberOnOpen`, `src/utils/wbs.ts`), dus de
    instelling is leeg en telt als uit. Verwijder `Inspectie` (code 9) met `planner_delete_tasks` en sla op: het bestand
    noemt `wbsAutoNumber` nog steeds niet (`writeIfcParts` schrijft het alleen als het gezet is, `withProjectSource` in
    `src/services/ifc/foreign/sourceForm.ts` kijkt alleen naar een gezette waarde). Bij heropenen kloppen de codes 1, 1.1,
    1.2 wel met de afgeleide nummering, dus zet openen `wbsAutoNumber: true`. Daarna nummert de planner bij invoegen,
    verplaatsen en inspringen de codes opnieuw. Gevonden door de testmachine (`scripts/testmachine-804/run.ts`, `--seed 101`,
    ronde 98, orakel 1: `writeIFC` van de toestand vóór opslag tegen die na heropenen). — B

## Kalenders

22. **Goede Vrijdag en Bevrijdingsdag** hebben `optional: true`, maar dat wordt nergens gelezen: ze worden
    altijd gegenereerd. — B
466. **Een scalaire OPS-kalender komt na XER-export en heropenen terug als urenkalender, en rekent dan anders.**
    De XER-lezer leest kalenders met de gewone regels (`xerCalendarData.ts`, gelijk aan main): elke kalender met
    banden in `clndr_data` wordt een urenkalender (`workTime`). Een kalender die in OPS alleen begin, einde en
    uren per dag had, komt zo terug met dezelfde banden, maar als urenkalender. De engine rekent daar anders
    mee: ze onderscheidt een kalender met en zonder eigen werkblokken (`mode` en `hasOwnWorkBlocks` in
    `src/engine/scheduler/CalendarEngine.ts`), en sommige P6-regels gelden alleen met eigen werkblokken
    (bijvoorbeeld de vroege datums van een voltooide taak op de statusdatum). `check-xer-writer.ts` meet het:
    met de kalendersoort gelijkgesteld wijkt niets af; zonder gelijkstelling wijken zoveel datums en spelingen af:
    rijwoningen 336, appartementencomplex 98, kantoorgebouw Zuidas 13, brugvervanging 10, zorgcentrum 10,
    datacentrum 10, villa 7, verbouwing 0, het synthetische project 11. Volgens de spec
    (`docs/superpowers/specs/2026-10-20-alleen-uren-design.md`, §3.1 en §7 F6) verdwijnt `mode` in F6; of F6
    ook de regels achter `hasOwnWorkBlocks` gelijk trekt, is niet nagegaan. Er is geen kalendermarkering: een
    lijst op `clndr_id` (zoals `OPS_LiteralCalendars` in P6 XML) breekt als P6 de kalenders hernummert, net als
    review punt B van PR #393. De export meldt het wel: de verliesregel `calendarKinds` noemt het aantal
    kalenders (review ronde 3, punt 1). Het besluit (wachten op F6, of een markering op kalendernaam) ligt bij de
    eigenaar. — B

700. **Eén volledig bedekte dag schakelt de snelle dagtelling voor de hele kalender uit.**
     `src/engine/scheduler/CalendarEngine.ts:1078` laat `measureLikeWorkDays` voor de hele kalender
     onwaar blijven zodra één werkdag volledig door een nachtstaart is bedekt. Daardoor tellen
     `nthMeasureWorkday` en `measureWorkdaysInRange` (`:1098`, `:1123`) ook ver buiten die uitzondering
     dag voor dag. Een nachtuitzondering uit juni 2026 laat zo ook een afstand tussen 2027 en 2037
     over 3.659 dagrecords lopen; met gevulde caches wordt die daglus per aanroep opnieuw doorlopen.
     Dit vertraagt lange berekeningen van duur en speling. Voor later: verwerk volledig bedekte
     uitzonderingsdagen als gerichte correctie op de weektelling en behoud het snelle pad voor
     gewone dagen, nachtdiensten zonder bedekking en gedeeltelijke bedekking. Onafhankelijk gemeten
     in review ronde 2 van PR #787 op `a032c00ad`. — B

961. **`planner_update_calendar` neemt uurbanden met een gebroken minuut aan.** `bandListReason` in
     `src/services/mcp/tools/calendarResourceTools.ts` toetst alleen `0 ≤ start < 1440`, `end > start` en
     `end ≤ 2880`, met een eindig getal. Daardoor gaan `{start: 1439.5, end: 1440}` en `{start: 0, end: 0.5}`
     erdoor. Het oude bandschema op `main` (vóór PR #838) noemde `start` 0–1439 en `end` minimaal 1, maar de
     schemapoort toetst de binnenkant van array-items niet (DIEPTE-REGEL in `schemaValidate.ts`). Dat schema
     hield deze banden dus ook nooit tegen. PR #838 haalt de grenzen per veld uit het schema en noemt ze één keer
     in de beschrijving van `byWeekday`. Wat een band met een gebroken minuut verderop doet (rekenen, IFC), is
     niet nagegaan. Voor later: weiger een niet-geheel `start` of `end` in `bandListReason`, met een reden. Gezien
     in council-ronde 2 van PR #838. — B

1660. **De omschrijving van de kalender van een nieuw project is altijd Nederlands.** De naam volgt de
     interfacetaal bij aanmaak (`calendar.defaultConstructionName`/`defaultStandardName` in
     `ProjectInfoPanelContent.tsx`), de omschrijving niet: `buildGeneratedCalendar` in
     `src/utils/projectTemplates.ts` zet vast "Standaard bouwkalender: ma-vr 07:00-16:00" of
     "Standaardkalender: ma-vr 07:00-16:00", en een ploeg-preset maakt er via `presetDescription`
     (`src/utils/shiftPresets.ts`) ook een Nederlandse tekst van. `isAutoGeneratedDescription` herkent die
     Nederlandse vormen om te bepalen of een volgende preset de omschrijving mag vervangen; een vertaling moet
     die herkenning dus meenemen. Gezien bij #912 (de fasesjablonen), niet in die PR opgelost. — B

1661. **VERVOLG (#912): geen test dat sjabloonfasen blijven staan na een taalwissel.** Het browserscenario
     *sjabloon met fasen* in `tests/browser/new-project-timeline-start.spec.ts` toetst alleen de eerste fasenaam
     tegen de taal bij aanmaak; niets maakt een project in het Engels, wisselt daarna naar het Nederlands en
     vergelijkt alle acht namen opnieuw. Voor later: die stap in hetzelfde scenario, met de bestaande hulp
     `chooseLocale`. Gevonden door de review van #943. — B

1881. **VERVOLG (#992): een oudere app kan Boliviaanse feestdagen niet opnieuw genereren.** De lezer van
      v2026.47.0 neemt de nieuwe IFC-herkomstcode `BO` over. Bij hergeneratie heeft die versie geen bijbehorende
      feestdagenset en geeft `materializeHolidays` een TypeError op `defs`. Bevestigd in reviewronde 1 met de
      generator uit die release. Richting voor toekomstige uitbreidingen: bied hergeneratie alleen aan voor
      een bekende set. — B

2003. **`hoursPerDay` en de blokken van een werkende uitzondering zonder eigen blokken kunnen van elkaar afwijken.**
      `modalBandHoursPerDay` telt elke weekdag met blokken mee, ook als die weekdag niet in `workDays` staat;
      `computeStandardWorkdayBands` (`src/engine/scheduler/CalendarEngine.ts`) telt alleen weekdagen die in
      `workDays` staan én blokken hebben. Op een kalender waarin die twee niet kloppen, kan de werktijd van een
      werkende uitzondering zonder eigen blokken op een dag zonder weekdagblokken afwijken van `hoursPerDay`. Nagespeeld
      met een script: `workDays` ma en di met 8 u, wo tot en met vr blokken van 10 u maar niet in `workDays`, plus een
      werkende zaterdag zonder blokken: `hoursPerDay` is 10, de zaterdag krijgt 480 minuten. Met 8 u op alle vijf
      weekdagen en verder dezelfde kalender is `hoursPerDay` 8 en krijgt de zaterdag ook 480 minuten. Of een lezer of
      invoer zo'n kalender maakt, is niet nagegaan. — B

2004. **Een datum in twee werkende uitzonderingen krijgt de blokken van de laatste met eigen blokken.**
      `buildWorkingExceptions` (`src/engine/scheduler/CalendarEngine.ts`) overschrijft de blokken per datum alleen
      voor een uitzondering met eigen blokken; een latere uitzondering zonder blokken laat de eerdere staan. Nagespeeld
      met een script: eerst za 06:00–12:00, dan dezelfde zaterdag zonder blokken, geeft 360 werkminuten. De
      kalendertool van MCP weigert zo'n overlap niet (`workingExceptionsReason` in
      `src/services/mcp/tools/calendarResourceTools.ts` toetst alleen de vorm), en de P6 XML-lezer houdt twee
      `HolidayOrException`-elementen met eigen blokken op dezelfde datum allebei als werkende uitzondering:
      `mergeConsecutiveDays` in `src/services/p6/p6xmlReader.ts` voegt alleen aansluitende dagen samen (gelezen in de
      code). — B

2005. **`addWorkingDaysSigned` telt vanaf de volgende werkdag als de begindatum geen werkdag is.**
      `addWorkingDaysSigned` (`src/engine/scheduler/CalendarEngine.ts`) zet de begindatum eerst met `nextWorkDay`
      vooruit. Nagespeeld met een script op een ma-vr-kalender: −1 vanaf zaterdag geeft vrijdag, en −1 vanaf vrijdag
      geeft donderdag. Of elke aanroeper (onder meer `CPMSolver.ts`, `ResourceLeveler.ts`, `useBarDrag.ts`,
      `splitWalk.ts`, `barDragMath.ts`) een werkdag meegeeft, is niet nagegaan. — B

2301. **Een P6 XML-bestand zonder OPS-markering waarvan elke eindtijd op een veelvoud van vijf minuten valt, leest met
      exacte eindtijden, ook als de schrijver de laatste minuut bedoelde.** `p6FinishUsesLastMinute`
      (`src/services/p6/p6xmlReader.ts`, ADR 0262) telt alleen een minuut bij elke eindtijd op bij een export van OPS
      met `<StandardWorkHours>`, of als minstens één eindtijd van een werkblok (behalve 23:59) niet op een veelvoud van
      vijf minuten valt. Nagespeeld met een script via `readP6XMLDocuments`, met een blok vanaf 08:00: zonder
      OPS-markering geeft `<Finish>16:00:00</Finish>` een blok tot 16:00 en `<Finish>15:59:00</Finish>` ook; met de
      OPS-markering en `<StandardWorkHours>` geeft `<Finish>16:00:00</Finish>` een blok tot 16:01. Bedoelt de schrijver
      met `16:00:00` een blok tot 16:01, dan komt dat blok in het eerste geval een minuut korter binnen. Of een programma
      zulke bestanden schrijft, is niet nagegaan. — B

2302. **De P6 XML-lezer begrenst het aantal bibliotheekkalenders niet.** `readP6XmlProject`
      (`src/services/p6/p6xmlReader.ts`) leest elke `<Calendar>` met `<Type>Resource</Type>` als bibliotheekkalender, ook
      als geen activiteit of resource ernaar verwijst; alleen de projectkalender, een kalender zonder geldig `ObjectId` en
      een kalender met hetzelfde `ObjectId` als een eerdere slaat hij over. De MSPDI-lezer stopt bij 1024
      bibliotheekkalenders (`MAX_MSPDI_CALENDARS`); de `.mpp`-lezer stopt bij 1024 unieke ruwe kalenderrecords
      (`MAX_CALENDARS`, `mppCalendars.ts`). Nagespeeld met een script via `readP6XMLDocuments`: een bestand met 1200
      Resource-kalenders met verschillende geldige `ObjectId`'s zonder verwijzing geeft 1200 bibliotheekkalenders. — B

2318. **Een maandelijkse of jaarlijkse herhaling kan een datum na haar einddatum opleveren.**
      De vier generatoren `getMonthlyAbsoluteDates`, `getMonthlyRelativeDates`, `getYearlyAbsoluteDates` en
      `getYearlyRelativeDates` (`src/services/calendarRecurrence.ts`, via `expandRecurrence`) toetsen de einddatum
      (`moreDates`) op de eerste van de maand en voegen daarna de dag in die maand toe; de twee relatieve stoppen pas na
      het toevoegen. `getYearlyAbsoluteDates` schuift bovendien een datum vóór het begin nog een jaar op. Nagespeeld
      met een script via `expandRecurrence`: jaarlijks op 1 januari (`relative: false`, `dayNumber` 1, `monthNumber` 1),
      begin 2020-06-01, einde 2020-12-31, `occurrences` 0, geeft `2021-01-01`. Dezelfde opzet als eerste maandag van
      januari (`relative: true`) geeft niets. Nagespeeld via `readMSPDI` en `CalendarEngine`, zonder jaaropschuiving:
      een maandelijkse en een jaarlijkse uitzondering op de 31e met einde 15 januari maken 31 januari vrij; een
      maandelijkse en een jaarlijkse op de derde vrijdag met einde 3 januari maken 17 januari vrij. Het weggehaalde
      commentaar noemde dit overgenomen gedrag van MPXJ; of MPXJ en MS Project zo'n datum opleveren, is niet
      nagegaan. — B

2319. **Als het gedeelde budget voor uitzonderingsdagen opraakt, kan juist de uitzondering met de hoogste voorrang
      wegvallen.** `buildContributions` stopt bij een leeg budget in de volgorde van het bestand, en
      `resolveContributions`
      vult de kaart per datum in de volgorde van de voorrang (ADR 0291) tot het budget op is; wat dan nog komt, telt
      niet mee. In `mergeInherited` gaan de dagen van de basiskalender vóór de eigen uitzonderingen in dat budget.
      Nagespeeld met een script, steeds met een wekelijkse herhaling op alle dagen van 2020-01-01 tot 2020-01-10 en
      daarna in het bestand een werkende uitzondering op 2020-01-05: met budget 100 is 5 januari werkend en het vrije
      bereik gesplitst; met budget 10 is 1 tot en met 10 januari één vrij bereik en is er geen werkende uitzondering;
      met budget 5 is alleen 1 tot en met 5 januari vrij. Staat de werkende uitzondering in het bestand vóór de
      herhaling, dan blijft met budget 10 5 januari werkend en valt 10 januari weg: welke wegvalt, volgt de volgorde
      van het bestand. Twee uitzonderingen op dezelfde datum kosten elk een plaats in het budget. Via `mergeInherited` met een basis die 1 tot en met
      10 januari vrij heeft en dezelfde werkende uitzondering als eigen uitzondering: met budget 100 werkend, met
      budget 10 vrij. Het budget is 100.000 dagen (`MAX_TOTAL_HOLIDAY_SLOTS`, ADR 0293); of een echt bestand het
      bereikt, is niet nagegaan. — B

2320. **Een onbekend herhalingstype leest de MSPDI-lezer als gewoon bereik, de `.mpp`-lezer slaat het record over.**
      `RECURRENCE_TYPES` (`src/services/calendarRecurrence.ts`) kent de waarden 1 tot en met 7 (0 is geen herhaling).
      Voor een waarde buiten 0 tot en met 7 geeft `readMspdiRecurringData` (`mspdiReader.ts`) `null`, en `readRawMspdiExceptions` houdt het record dan als
      niet-herhalend bereik van `FromDate` tot `ToDate`, en slaat het zonder `ToDate` over; `readRawExceptions` (`mppCalendars.ts`) zet bij `null`
      `contributesNothing` en neemt het record niet op. Gelezen in de code, niet nagespeeld. Welke van de twee MS
      Project volgt, is niet nagegaan. — S

2324. **De soort van een mijlpaal op een werkende uitzondering of een feestdag volgt de gewone weekblokken.**
      `milestoneKindAt` (`src/services/subdayIo.ts`), voor `readMSPDI` en `readTasks` van de `.mpp`-lezer, kijkt alleen
      naar `workTime.byWeekday` van de kalender. Een anker op het begin of einde van een blok van een werkende
      uitzondering met eigen blokken krijgt dus alleen een soort als die minuut ook een grens van de weekblokken van die
      weekdag is, bijvoorbeeld geen soort op een werkende zaterdag zonder weekblokken. Een anker op een feestdag krijgt
      een soort als de minuut een grens van de weekblokken van die weekdag is, of het einde van een nachtblok van de
      vorige weekdag. De twee lezers vragen de soort voor een nulduurmijlpaal op een gepromoveerde kalender; in
      `readMSPDI` gaat een expliciete OPS-markering voor. Krijgt een mijlpaal om 12:00 op een werkende zaterdag van
      08:00 tot 12:00 zo geen `FINISH`, dan kan een FS-relatie zonder lag bij herberekenen naar het volgende werkmoment
      gaan, waar de `FINISH`-tak van `forwardHour` (`relationMath.ts`) het einde van de voorganger houdt; de solver
      gebruikt de blokken van de uitzondering zelf wel. Het weggehaalde commentaar zei dat een mijlpaal nooit op een
      feestdag landt; dat is niet nagegaan, en ook niet of MS Project zulke mijlpalen schrijft. Door twee lezers in
      de code bevestigd, niet nagespeeld. — B

2325. **Een `.mpp`-kalender met één blok per dag dat per weekdag verschilt, wordt zonder taaksignaal geen
      uurkalender.** `canonicalizeBands` (`src/services/subdayIo.ts`) telt een kalender alleen als afwijkend bij meer
      dan één blok op een dag, een blok over middernacht of een blok van 1440 minuten of meer; `buildCalendarFromDays`
      (`src/services/mpp/mppCalendars.ts`) geeft die uitkomst door, zonder de vergelijking tussen weekdagen die de
      MSPDI-lezer doet. Een resourcekalender die alleen via een toewijzing wordt gebruikt, met maandag 08:00 tot
      16:00 en vrijdag 08:00 tot 12:00, krijgt geen taaksignaal (`readTasks`) en promoveert dus niet; haar enkelvoudige
      werkdag komt van de eerste werkdag en toont de korte vrijdag niet. Door twee lezers in de code bevestigd, niet
      met een bronbestand nagespeeld. Issue #1228. — B

2460. **Een XER-activiteit zonder geplande start op een kalender met lege `clndr_data` kan een andere duur krijgen
      dan het bestand zegt.** `readXerProject` (`src/services/xer/xerReader.ts`) zet de start van zo'n activiteit op
      de statusdatum en herstelt daarna de duur uit het venster van start tot `target_end_date` als dat hoogstens één
      werkdag van `target_drtn_hr_cnt` afwijkt (ADR 0392 en 0394). Bij de niet-gestarte taak hieronder blijft de rest
      `remain_drtn_hr_cnt`; bij een lopende `CP_Drtn`-taak met `complete_pct` rekent de lezer de rest met de bronduur
      uit het bestand, niet met de herstelde duur (ADR 0394). Nagespeeld
      met `readXER` op een fixture: kalender `C1` met lege `clndr_data` en `day_hr_cnt` 8, twee taken van 08:00 tot
      17:00 waaruit de lezer de blokken 08:00 tot 12:00 en 13:00 tot 17:00 afleidt, `last_recalc_date` 2026-04-01
      08:00, en een taak zonder `target_start_date` met `target_end_date` 2026-04-03 17:00 en 16 uur duur en rest. Die
      taak krijgt `durationMinutes` 1440 en `remainingMinutes` 960; dezelfde taak met start 2026-04-02 08:00 houdt 960
      en 960. Open vraag: of het venster de duur mag herstellen als de lezer de start zelf invulde. — B

2461. **Een XER-activiteit met een `clndr_id` zonder gelezen kalender kan haar geplande kloktijden verliezen.**
      `readXerProject` (`src/services/xer/xerReader.ts`) rekent zo'n activiteit met de projectkalender, maar telt
      haar kloktijden als uursignaal voor het kalender-id uit de rij (`hourSignalCalendarIds`). Die kalender bestaat
      niet, dus de projectkalender wordt geen uurkalender en de lezer leest de geplande datums zonder tijd; de
      activiteit houdt `calendarId` met het ontbrekende id (ADR 0392). Nagespeeld met `readXER` en `payloadFromImport`
      op een fixture: projectkalender `C1` met lege `clndr_data` en `day_hr_cnt` 8, `last_recalc_date` 2026-06-01
      08:00, één activiteit van 2 uur op `clndr_id` `C2` (niet in CALENDAR) van 2026-06-01 10:30 tot 12:30. `readXER`
      geeft start en einde 2026-06-01 zonder tijd, na het laden staan ze op 08:00 en 16:00, en `xer.calendarIssues` is
      leeg. Met `clndr_id` `C1` blijven 10:30 en 12:30 staan. De tijden vallen alleen weg zolang de projectkalender in
      dagmodus blijft: geeft een andere activiteit `C1` wel een uursignaal, dan houdt ook de activiteit op `C2` haar
      10:30 en 12:30 (proef uit de review van #1256). De berekende datums zijn niet nagespeeld. In de drie
      XER-testbestanden van de repo (`tests/browser/fixtures/xer/`, samen vier taken) wijst geen taak naar een
      ontbrekende kalender; hoe vaak P6 dat exporteert, is niet nagegaan. — B

2560. **Newfoundland and Labrador krijgt Remembrance Day al vóór de invoering onder de algemene arbeidsnormen.**
      Kies Canada en Newfoundland and Labrador en genereer feestdagen voor een planning die 2001 omvat. De lijst
      bevat 11 november 2001, terwijl de toevoeging in december 2001 is aangenomen en de eerste editie als betaalde
      feestdag op 11 november 2002 viel. De landelijke en andere provinciale regels staan hier los van. Richting:
      geef regio `NL` in `CA_SET` (`src/engine/calendar/canadianHolidays.ts`) een afzonderlijke regel vanaf 2002.
      Bevestigd in de review van #1293. [Provinciale aankondiging](https://www.releases.gov.nl.ca/releases/2002/labour/1106n06.htm). — B

2630. **Het weekendherstel van de XER-lezer kan een zaterdag vrij maken die in het bestand een werkdag is.** Op een
      kalender die van zaterdag tot en met donderdag werkt, met vrijdag 4, maandag 7 en dinsdag 8 december 2009 als
      losse feestdagen, haalt het record van vrijdag de drempel van `hasWeekendClampEvidence` (`xerCalendarData.ts`):
      vrijdag is op die kalender al vrij, de reeks telt drie datums, maandag ligt drie dagen verder en heeft met dinsdag
      een vervolg aan de kant van het weekend af. `weekendClampTarget` maakt dan zaterdag 5 december vrij. Gezien in het
      weggehaalde commentaar van die functie, dat het geval met fixtures 22f en 22g van `check-xer-calendar-data.ts`
      vergeleek; niet nagespeeld. Het commentaar noemde nul treffers in het corpus buiten `rehab-2.xer` (ADR 0590). — S

2801. **In de gegenereerde voorbeelden kan een constraint-, deadline-, status- of actuele datum op een feestdag vallen.**
      `offset` in `scripts/gen-core.ts` telt werkdag-offsets met `addBusinessDays` (`src/utils/dateUtils.ts`), dat alleen
      weekenden overslaat en de feestdagen van de voorbeeldkalender niet kent. Gezien in de code. — B

## Bibliotheek, bezetting, extensies, AI

28. **Bezettingsoverzicht na een edit in het reeds geopende actieve project** mengt oude startdatums met
    nieuwe duur/inzet, onder de tekst "laatst berekende cijfers". Openen rekent het actieve project nu
    eenmaal door; edits terwijl het overzicht openblijft vereisen nog F5/Automatisch berekenen. — B
74. **Nederlandse parameternamen en enumwaarden in het MCP-contract.** Na de vertaling naar Engels zijn deze
    sleutels bewust gebleven (ze zijn invoercontract): `planner_list_tasks` `kritiek`/`van`/`tot`/
    `zonder_relaties`, `planner_get_resource_histogram` `van`/`tot` en `bucket: dag|week|maand`,
    `update_calendar` `generate.bouwvak: geen|noord|midden|zuid`, en de stapstatus van `planner_batch`
    (`uitgevoerd`/`gefaald`/`niet bereikt`). De beschrijvingen leggen ze in het Engels uit. Voorstel: Engelse
    aliassen, oude namen nog een tijd accepteren. — B
75. **AI-activiteitenpaneel en handmatige backup tonen nog ruwe foutteksten.** Het paneel toont de
    rauwe foutmelding van een tool (Engels) en de rauwe JSON. De knop *Nu backup maken* zet de
    rauwe foutmelding (`backup.ts` `makeManualBackup`, Nederlands) in `aiSafety.backupErr`.
    Voorstel: in het paneel de foutcode (`code`) via `t(...)` tonen en de ruwe tekst als detail. — B

76. **Nog Nederlandse importtekst die via MCP bij de agent kan komen, buiten de vertaalde MCP-laag.**
    Meldingen uit gedeelde importcode die `import_schedule` doorgeeft (bv. `xerSourceArchive.ts`,
    `libraryOps.ts`). Of elk importpad werkelijk bij de agent uitkomt is afgeleid, niet nagespeeld. De
    solverfouten zijn inmiddels Engels; de UI blijft ze via code en parameters vertalen. — S
78. **`planner_level_resources` meldt in "datums zoals opgeslagen" verschuivingen die geen nivellering zijn.**
    De preview rekent tegen een verse solve, niet tegen de opgeslagen datums. Nagespeeld met de fixture
    `tests/fixtures/recordedDatesIfc.ts` (geen resources), zonder `dryRun`: `delays: {}`, de modus blijft aan en
    er komt geen undo-stap, maar `shifts` meldt taak 1.2 `oldStart 2026-03-16 → newStart 2026-03-09` (het
    verschil tussen opgeslagen en herberekend). Een agent leest dat als effect van de nivellering. Dat `dryRun`
    hetzelfde meldt, is afgeleid (zelfde preview), niet nagespeeld. — B
88. **Feestdagen gegenereerd vóór de taken dekken een lang project niet.** Zonder rekenresultaat geeft
    `calendarSpan` geen projecteinde door en neemt `computeGenerateSpan` startjaar−1 t/m startjaar+3
    (`calendarResourceTools.ts:~585`, `generateCalendarHolidays.ts:~62`). Nagespeeld: start 7 juni 2027,
    `generate` NL ⇒ 2026–2030; daarna een taak van 1500 werkdagen ⇒ einde 2033, nog steeds geen feestdagen
    na 2030; `generate` opnieuw ⇒ 2026–2034. De agentgids zegt nu dat je opnieuw genereert als het einde
    voorbij `generatedToYear` ligt. Voorstel: bij een herberekening waarvan het einde de spanne verlaat
    melden of bijgenereren. — B
89. **De publieke agentgids-URL is niet versiegebonden** (ontwerppunt). `/agent/planning-guide.md` op de
    website volgt de laatste deploy, terwijl een desktopversie zijn eigen kopie meelevert; een oudere app kan
    dus naar een gids wijzen die tools beschrijft die hij niet heeft. De gids zegt nu dat de kopie van de tool
    voorgaat. Voorstel: een versiepad (bv. `/agent/<versie>/planning-guide.md`) of de versie in de gids. — S
113. **`planner_export_ifc` herkent het eigen bestand niet bij een ander hoofdlettergebruik op macOS.** De
    weigering voor een stille schemawijziging (`fileTools.ts`, `refuseSilentSchemaChange`) vergelijkt paden
    alleen hoofdletterongevoelig bij een Windows-station. Op macOS is het bestandssysteem meestal
    hoofdletterongevoelig, dus `Model.ifc` tegenover `model.ifc` is hetzelfde bestand maar komt door de
    vergelijking. Symbolische links worden ook niet opgelost. Afgeleid uit de code door de review van #336,
    niet op een Mac nagespeeld. — S

124. **`planner_update_calendar` `generate` dekt het projecteinde niet als `endDate` gezet is.**
    `calendarSpan` (`calendarResourceTools.ts:585-590`) neemt `project.endDate || cpmResult.projectEnd`. Een
    `endDate` gaat dus voor het berekende einde. Loopt de planning daarna door, dan krijgen die jaren geen
    feestdagen en komt er geen waarschuwing; opnieuw genereren helpt niet, want de spanne blijft op `endDate`
    staan. Nagespeeld in een scratch-script (agent-audit 2026-10-19). Anders dan 88 (geen rekenresultaat).
    De UI-regeneratie gebruikt dezelfde `computeGenerateSpan` (`ResourceCalendarDialog.tsx:57`); of dat daar
    bedoeld is, is niet uitgezocht. Voorstel: het latere van `endDate` en het berekende einde nemen, of een
    `warnings`-regel geven. — B
125. **De eerste bibliotheek heet hardgecodeerd "Mijn resourcebibliotheek"**, ook in de Engelse app
    (`types/library.ts:63`). Ook de terugvalnamen "Nieuwe resourcebibliotheek" (`librarySlice.ts:414`,
    `libraryOps.ts:463`). Valt buiten 29. — B
126. **Updatevenster: de tekst *Bezig met installeren…* is niet te bereiken.** De balk met
    `updates.installing` staat achter `isDownloading` (`status.kind === 'downloading'`), terwijl de tekst
    `isReadyToInstall` (`'readyToInstall'`) vraagt (`UpdateDialog.tsx:125-128,205-208`). Na de download springt
    het venster naar *Herstarten…* (`:225-229`). Alleen in de code gezien. — S


272. **Een al geplande verlaatberekening van `useExitRecordedDates` wordt niet geannuleerd bij
     historieherstel.** `src/hooks/useExitRecordedDates.ts:47`: een wijziging die de modus niet verlaat,
     keert terug zonder de lopende timer te stoppen. Reproductie: B5 terugdraaien → planningsbewerking →
     undo → undo, in dezelfde JavaScript-beurt. Direct daarna staat B op 16 maart met
     `minuteModelPending: true`; na de timer staat B op 9 maart en is de vlag uit. Alleen met synchrone
     oproepen gereproduceerd. Richting: annuleer de lopende verlaatberekening bij historieherstel.
     Review ronde 2 van PR #559, deel B. — B

215. **Directory-durability bij headless opslaan blijft op Windows en nieuwe bovenmappen beperkt.**
    Linux/macOS synchroniseren nu de doelmap na `rename`, met een expliciete fout als dat mislukt nadat
    het bestand al vervangen is. Windows houdt alleen de bestands-fsync; nieuw aangemaakte bovenmappen
    worden niet als hele keten gesynchroniseerd. Echte stroomuitval is niet getest. Restpunt van review
    ronde 2 van PR #572. Voorstel: afzonderlijke platform-/crashbestendigheidstest en Windows-route. — B
217. **Het eigen tijdelijke bestand wordt na een mapwissel niet altijd opgeruimd.**
    `headless/mcp-server/src/nodeFs.ts:370`: is de map weg of niet meer bereikbaar, dan blijft
    `.<naam>.<willekeurig>.ops-save.tmp` staan (de docs zeggen dat nu ook). Gevonden in review ronde 2 van PR
    #572 (GPT-6.1-Sol). Voorstel: een opruimronde voor oude `ops-save.tmp`-bestanden bij de start, of melden
    waar het bestand staat. — B

218. **Headless MCP-server: de HTTP-time-out begrenst synchrone bestandstoegang niet.**
    `headless/mcp-server/src/nodeFs.ts:285` en `writeFileSync`/`fsyncSync` op 333–335 draaien synchroon; hangt
    lezen of synchroniseren op een trage schijf, dan staan alle sessies stil en kan de 120-secondentimer in
    `headless/mcp-server/src/http.ts` niet afgaan. Documentatie en broncommentaar benoemen nu expliciet
    de wachtrij-/eventloopgrens en dat een 504 geen lopende bewerking annuleert. Gevonden in review ronde 3
    van PR #572 (GPT-6.1-Sol). Resterend: grote bestanden op trage opslag meten voordat er een andere
    procesopzet komt; geen harde deadline of verholpen runtimeblokkade geclaimd. — B

210. **MCP-ontdekking: een update via de updater ruimt `runtime.json` en `open-files.json` niet op.** Alleen
    `src/hooks/useAppCloseGuard.ts:33` roept `shutdown()` aan;
    `src/services/updater/updaterService.ts:170–182` installeert en herstart rechtstreeks, en op Windows
    beëindigt de installer de app. De lezer herkent de resten aan het dode pid. Gevonden in review ronde 1 en
    2 van PR #573 (GPT-6.1-Sol). Voorstel: opruimen vóór de installatie, en opnieuw publiceren als de
    installatie mislukt. — B

211. **MCP-ontdekking: op Windows is niet bewezen dat alleen de gebruiker het tokenbestand kan lezen.**
    `src/services/mcp/discoveryFiles.ts:237–253` vertrouwt op de geërfde ACL van de profielmap; `plugin-fs`
    past `mode` alleen op Unix toe. Een bestaande of omgeleide gegevensmap met ruimere rechten maakt ook het
    tijdelijke tokenbestand leesbaar. Doc en gids zeggen nu dat dit niet apart gecontroleerd is. Gevonden in
    review ronde 1 van PR #573 (GPT-6.1-Sol). Voorstel: de ACL op Windows controleren (ook tijdelijk bestand
    en bestaande map), of geen token publiceren als de bescherming onvoldoende is. — B

260. **Resourcebibliotheek in een sandbox-iframe zonder `allow-same-origin`: elke bibliotheekwijziging geeft
    de melding "bibliotheek opslaan mislukt", en de wijziging is na herladen weg.** Gezien bij #582 (de
    SuperCloud-werkplek weigert IndexedDB). `src/services/library/libraryStore.ts` (`saveWeb`) opent IndexedDB
    zonder de weigering te herkennen; `persistLibrary` (`src/state/slices/librarySlice.ts:334–353`) meldt dan
    `notifications.librarySaveFailed` (één melding dankzij `dedupeKey`). Bij de start blijft het stil: `loadLibrary`
    valt terug op een verse bibliotheek. Alleen in de code nagelopen, niet in de app nagespeeld. Voorstel: dezelfde
    stille sessievlag als crashherstel, of één uitleg dat de bibliotheek in deze omgeving niet bewaard wordt. — S

347. **De belasting telt dagdelen van verschillende kalenders op: vier beschikbare uren tellen als een volle dag.**
    `src/engine/scheduler/ResourceLoad.ts:446` telt per resource de dagdelen van elke taakkalender bij elkaar op;
    `:468` geeft de resource op een werkdag van haar eigen kalender de volle capaciteit, anders 0. Taak ma 1 juni
    2026 07:00–15:00, 8 u werk, inzet 1; resource met capaciteit 1 en kalender 07:00–11:00 (240 beschikbare
    minuten): belasting 1, capaciteit 1, geen overbezetting. Hetzelfde met een gewone kalender en een werkende
    uitzondering van vier uur op die maandag. Omgekeerd: twee taken op aparte vierurige kalenders (07:00–11:00 en
    11:00–15:00) op één resource met acht beschikbare uren, zonder overlap: belasting 2, capaciteit 1, onterecht
    overbezet. Al op `fbd4a3f9d`. Voorstel: vraag en capaciteit per resource per dag in dezelfde maat uitdrukken
    (werkminuten uit de werkblokken), met behoud van de dagindeling; regel 446 en 468 samen aanpassen. Gevonden in
    de aanval na #600 (GPT-6.1-Sol). — B

348. **Loslaten van de eerste contour verhuist de tweede contour naar de verkeerde toewijzing.**
    `src/state/assignmentMutations.ts:248` haalt de contour met `splice` uit de lijst; daarna koppelt
    `matchContoursToAssignments` (`src/engine/contour/contourEngine.ts:302`) opnieuw alleen op resource-id en
    volgorde. Eén taak van twee werkdagen met toewijzingen A1 en A2 op dezelfde resource: A1 heeft contour
    [480, 0] min en 480 min opgeslagen restwerk, A2 [0, 960] en 960 min. Na `setAssignmentContour(A1, null)`
    krijgt A1 de contour van A2, en A2 valt terug op haar formule. De belasting wordt [1; 3] (32 u) in plaats van
    [0,5; 2,5] (24 u). Al op `fbd4a3f9d`. Voorstel: de koppeling aan de toewijzing bewaren bij toevoegen,
    loslaten en verwijderen van een contour, en alle lezers via dezelfde koppelfunctie laten lopen. Gevonden in de
    aanval na #600 (GPT-6.1-Sol). — B

370. **Nivelleren van een grote planning is nog 2,8 keer trager dan vóór de urenomzetting.** De a12-planning
    (2.000 taken, 400 kraantaken) kostte 546 ms op `fbd4a3f9d`, 14.353 ms op `9a636ec69` en 1.539 ms na de fix
    in #665 (`src/engine/scheduler/ResourceLeveler.ts:309`, `:969`). De kandidaatopbouw per taak is weer
    lineair; over een rij concurrerende taken blijft de nivelleerder kwadratisch in het aantal kandidaten.
    Voorstel: meten waar de resterende tijd zit en daar de kalenderwandeling per kandidaat delen. Gevonden in de
    review van de fix voor aanval a12 (GPT-6.1-Sol). — B

354. **MCP verbergt een minutenlag en de eenheid van een kalendertijdlag.** `src/services/mcp/tools/sequenceFields.ts:89`
    (`lagLabel`) leest alleen `lagDays` en `lagPercent`. Een relatie met `lagMinutes: 240` toont in
    `planner_get_task` `lag: ""`; een bestaande kalendertijdlag van 1 d toont `"+1d"`, zonder eenheid.
    `planner_update_dependencies` met `lag: 2` schrijft alleen `lagDays` (`dependencyTools.ts:351`) en laat
    `lagUnit: ELAPSEDTIME` staan; de opvolger begint dan ma 8 juni 07:00 in plaats van wo 10 juni. Al op
    `fbd4a3f9d`. Voorstel: de gedeelde `formatLagShort`/`parseLagInput` uit `src/utils/lagFormat.ts` gebruiken,
    en bij een nieuwe lag ook de eenheid schrijven. Gevonden in de aanval na #600 (GPT-6.1-Sol). — B

362. **Een B5-omzetting bij een latere MCP-call staat niet in het antwoord.** Alleen `planner_import_schedule`
    geeft `minuteModelConversion` mee. Staat de omzetting nog open, dan rekent een volgende leestool
    (`freshenScheduleForRead`) of muterende tool (de MCP-transactie) om, en `runCPM` meldt dat alleen via het
    meldingenkanaal (`src/state/slices/scheduleSlice.ts:180`). Probe van de aanval: oud bestand importeren,
    `planner_undo` (modus "datums zoals opgeslagen", omzetting weer open), dan `planner_batch` met
    `planner_update_tasks` `duration: 6, durationUnit: "days"`: de taak eindigt di 9 juni 10:12, de omzetting is
    dicht, en het antwoord noemt haar niet. Hetzelfde geldt voor een slapend hersteld document na
    `planner_switch_document`. In de modus zegt de envelop wel dat een wijziging herberekent (`scheduleNote`).
    Voorstel: de omzetting van `runCPM` via de MCP-lease in de envelop zetten, zoals `remainingWorkRecomputed`.
    Gevonden bij de fix van aanval a10 na #600. — B

363. **De kalenderreparatie bij het openen van een oud bestand bereikt MCP en de kern niet.**
    `src/state/slices/fileSlice.ts:928` meldt `notifications.minuteModelCalendarRepaired` alleen via het
    meldingenkanaal: past het einde of de pauze van een kalender niet bij de opgeslagen werktijd, dan herstelt
    het laadpad de kalender. `planner_import_schedule` en `openIfc` zeggen daar niets over. Nagespeeld in de
    review van #664: een oud IFC met een scalaire kalender 07–11 en 8 uur per dag wordt bij openen 07–15; de
    app krijgt de melding, MCP en `openWarnings` melden alleen de taakverschuiving, en de kernexport schrijft
    de herstelde kalender zonder melding (`src/core/index.ts:88`). Voorstel: dezelfde route als de
    B5-omzetting: de herstelde kalenders teruggeven uit `applyLoadedProject`, en ze in het importantwoord en
    in `openWarnings` zetten. Gevonden bij de fix van aanval a10 na #600. — B

368. **De headless HTTP-route met `output=ifc` heeft geen kanaal voor waarschuwingen.**
    `headless/server/server.mjs:295` geeft bij een oud IFC het omgerekende bestand terug (`TimeModel =
    MINUTES-1`), zonder waarschuwing in de body of de headers; `output=summary` meldt de B5-omzetting wel.
    Hetzelfde geldt al voor `XER_ARCHIVE_DROPPED`. Voorstel: een contractkeuze, bijvoorbeeld een
    gedocumenteerde responseheader met de waarschuwingscodes. Gevonden in de review van de fix voor aanval
    a10 (GPT-6.1-Sol). — B
447. **De extensie-API meldt een mijlpaal af met D7, niet met de geplande tijd.** `api.data.updateTask` met
     `time.actualFinish: '2026-06-03'` op een losse mijlpaal zonder soort (OPS, gepland ma 1 jun 16:00) geeft
     2026-06-03T07:00, waar paneel, tabel, Taak bewerken, voortgangsimport en MCP sinds het besluit van
     2026-10-29 16:00 geven. Oorzaak: de route is rauwe veldtoegang (`fromExtTaskUpdates` →
     `taskSlice.updateTask` → `normalizeTaskDates`, D1–D7) en draait geen voortgangsregels; ook status en
     werkelijke start blijven daar ongemoeid (status NOT_STARTED bij completion 1). Gemeten met een probe op de
     store-aanroep die de API doet. Voorstel: een eigen voortgangsactie in de extensie-API, of bewust zo laten en
     in de API-docs noemen. — B

492. **Het manifest van de Claude Desktop-bundel belooft Node 18, maar de stand zonder app vraagt Node 22.**
     `integrations/claude-desktop/manifest.json` zegt `compatibility.runtimes.node: ">=18.0.0"`; dat klopt voor het
     schakelstuk. `headlessChild.ts` (`HEADLESS_MIN_NODE_MAJOR = 22`) weigert de stand zonder app onder Node 22,
     met een heldere fout ("…needs Node.js 22 or newer…"). Welke Node Claude Desktop meelevert, is niet nagegaan.
     Voorstel: dat nagaan, en het minimum in het manifest op 22 zetten als beide standen moeten werken. Gevonden
     in review ronde 1 van #734 (GPT-6.1-Sol). — B

962. **VERVOLG: `planner_manage_assignments` met `update` negeert een meegestuurde `resourceId` stil.**
     De `update`-tak in `src/services/mcp/tools/calendarResourceTools.ts` (`case 'update'`, rond regel 1275 en 1388)
     leest alleen `unitsPerDay`, `curve` en `remainingWorkMinutes`. Een andere sleutel, zoals `resourceId` of
     `taskId`, geeft geen weigering. Scenario: "vervang Jan door Piet op taak X, 0,5 per dag" als
     `{action: "update", assignmentId, resourceId: "<piet>", unitsPerDay: 0.5}` geeft `ok: true`; Jan blijft staan
     met 0,5. De schemapoort vangt het niet, want de acties zijn array-items (DIEPTE-REGEL in `schemaValidate.ts`).
     PR #838 noemt de velden van `update` in de toolbeschrijving ("other resource: remove + add"); de handler blijft
     zoals hij is. Fixrichting: weiger per item een sleutel die bij de actie niet hoort, met de lijst geldige velden.
     Uit council-ronde 4 op #838 (Opus 5.5, BEVESTIGD met de echte dispatcher, VERVOLG). — B
963. **VERVOLG: `planner_move_project` geeft de kalender de schuld als een extern anker het einde vasthoudt.**
     De `note` in `src/services/mcp/tools/calendarResourceTools.ts` (rond regel 2098) zegt bij elk verschil tussen
     start- en eindverschuiving: "the calendar (holidays/construction holiday) intervenes". Scenario: Grondwerk 3 d →
     Montage 2 d, Montage met een externe voorganger verankerd op 2026-06-05 16:00; `move_project` naar 2026-05-25
     geeft `deltaDays: -7`, `endDeltaDays: 0` en die note. Het einde blijft staan door het externe anker (externe
     ankers schuiven bewust niet mee), niet door de kalender. Een agent die de note doorgeeft, meldt de gebruiker een
     verkeerde oorzaak. Fixrichting: noem in de note ook externe ankers en vaste beperkingen als mogelijke oorzaak, of
     bepaal de oorzaak per taak. Uit de blinde proef van fixronde 6 op #838 (BEVESTIGD met de echte dispatcher,
     VERVOLG). Sinds #797 toont `planner_get_task` de koppelingen (`externalLinks`), dus een agent kan de
     ankerdatum nu wel lezen. — B
1969. **Een kalender uit een IFC met bewaarde bronklokken is via MCP niet over te zetten.** `planner_get_calendars`
     geeft de hele kalender terug, dus ook `ifcTimePeriods` (`getCalendars` in `src/services/mcp/tools/readTools.ts`).
     `planner_update_calendar` kent dat veld niet: het staat niet in `CAL_ITEM_KEYS` en niet in `CAL_READONLY_KEYS`
     (`src/services/mcp/tools/calendarResourceTools.ts`, `calendarItemReason`), dus de hele rij wordt geweigerd met
     `unknown field ifcTimePeriods` en er komt geen kalender bij. Dat raakt precies de route die de tool belooft:
     een lezing letterlijk terugschrijven in een ander document (ADR 0104). `tests/mcp/cases-kalender-roundtrip.ts`
     zet het veld op `ignored` maar stuurt het in de proef niet mee. Gezien in de review van #1083 (GPT-6.2-Sol) en
     in de code nagelopen. Voorstel: het veld in `CAL_READONLY_KEYS` opnemen (meegestuurd, gemeld in
     `ignoredFields`, niet geschreven, want de bronklokken horen bij het bronbestand), en de proef het veld laten
     meesturen. Issue #1274. — B
1970. **`planner_update_calendar` meldt `taskDurationsPreserved: true` terwijl de duur verandert.** De rij met
     `modeChangedFrom` (`updateCalendarCore` in `src/services/mcp/tools/calendarResourceTools.ts`) en de waarschuwing
     over de moduswissel zeggen dat alleen de planning kan verschuiven. `draft.updateCalendar`
     (`src/state/runtime/createMcpTransactions.ts`) past de werkregel toe: onder Vast werk of Vaste inzet verandert
     de duur zodra de daglengte verandert. In de review van #1083 (GPT-6.2-Sol, proef via de MCP-dispatcher) ging een
     taak met Vaste inzet van 4 naar 8 dagen bij een wissel van dagkalender naar uurbanden van vier uur. Een agent
     die het veld gelooft, meldt de planner een verkeerde duur. — B
1971. **`planner_level_resources` antwoordt los anders dan als batchstap.** De losse aanroep, ook met `dryRun`, laat
     `delayMinutes`, `gaps` en `intrinsicOverruns` weg (`levelingData` in
     `src/services/mcp/tools/calendarResourceTools.ts`); een agent die eerst een proefrun doet, ziet de ingevoegde
     pauzes en een vertraging onder een dag dus niet. Een batchstap geeft die velden wel, maar mist `projectEnd` en
     de waarschuwingen. Gezien in de review van #1083 (GPT-6.2-Sol) en in de code nagelopen. — B
1972. **`statusDateNote` klopt niet onder het MS Project-profiel.** De tekst (`STATUS_DATE_NOTE` in
     `src/services/mcp/tools/calendarResourceTools.ts`) belooft dat al het niet gestarte werk naar de statusdatum
     schuift. Onder het MS Project-profiel staat conventie A23 `unstartedIgnoresStatusDate` aan
     (`src/engine/scheduler/conventions/registry.ts`) en schuift het niet; `statusDateEffect.shifted` meldt dan
     terecht `false`. Gezien in de review van #1083 (GPT-6.2-Sol, proef met statusdatum 1 juni). — B
2211. **Een taak met heel veel gekoppelde bouwdelen kan `planner_get_task` op de site te groot maken.** Sinds #804
     fase 2 geeft `planner_get_task` (`elementLinkFields` in `src/services/mcp/tools/readTools.ts`) bij een IFC-bestand
     met een gebouwmodel elke koppeling taak↔bouwdeel mee, ongeveer 60 tekens per koppeling, zonder `limit`. De
     assistent van de site weigert een leesantwoord boven 30.000 tekens (`siteAppTools.ts`), en `planner_get_task` heeft
     daar geen uitweg (`narrowHint`). Een taak met enkele honderden koppelingen zou dus geweigerd worden. Afgeleid uit
     de grootte van een regel; niet gemeten met een echt model, en niet nagegaan of de flag `ifcForeignContent` op de
     site gebruikt wordt. Richting: de lijst optioneel pagineren, of alleen `elements` en `notFound` geven boven een
     grens. — S
2216. **Een aanwezig bouwdeel dat een complexe instantie is, telt niet mee bij de gekoppelde bouwdelen.** Flag aan, IFC met
     een gebouwmodel. De scanner geeft een complexe instantie (`#1=(IFCA() IFCB());`) het type `(COMPLEX)`
     (`scanStep` in `src/services/ifc/foreign/stepScanner.ts`, rond regel 720), en `elementTarget` in
     `src/services/ifc/foreign/elementLinks.ts` telt alleen een doel met een type uit `IFC_BUILDING_MODEL_TYPES`. Een
     koppeling naar zo'n instantie valt daarom helemaal weg, ook bij `IfcRelAssignsToProduct`, waar het doel altijd een
     product is: het paneel en `planner_get_task` tellen dat bouwdeel niet. Knownbug 1845 is het omgekeerde geval in de
     herkenning van een gebouwmodel (daar telt zo'n instantie altijd mee). Richting: de deeltypen uit de index gebruiken
     zodra die ze levert. Gezien in de code door de reviewer van #1180 (GPT-6.2-Sol, ronde 1). — B
2215. **Een verwijzing met voorloopnullen laat een aanwezig bouwdeel als ontbrekend tellen.** Flag aan, IFC met een
     gebouwmodel waarin een ander programma een verwijzing als `#00000000393` schrijft (meer dan tien cijfers). De
     scanner lost die numeriek op naar `#393`, maar `elementLinks.ts` leest het label opnieuw als tekst en geeft het
     aan `chunkOf`, dat meer dan tien cijfers weigert. Bij `IfcRelAssignsToProduct` krijgt de koppeling daardoor
     `found: false` met `#00000000393` als doel; in een `IfcRelAssignsToProcess` valt het lid uit de telling. Het
     paneel en `planner_get_task` tellen dus verkeerd; de bronregel zelf blijft bij opslaan behouden. Richting: voor
     bestaande doelen de door de index opgeloste verwijzing gebruiken en het ruwe label alleen lezen voor een doel dat
     echt ontbreekt. Gezien in de code door de reviewer van #1180 (GPT-6.2-Sol, ronde 2). — B
2230. **De terugval boven de scangrens loopt ook de koppelingen af, voor alleen een telling.** Flag aan, een groot
     eigen bestand dat de tekstlezer passeert terwijl de bytes-route terugvalt wegens de grootte. `currentRoute` in
     `src/services/ifc/foreign/ifcBytesRoute.ts` vraagt dan zonder `knownScan` om `runForeignScan`, en die vraagt de
     openvariant, die ook de regels voor gekoppelde bouwdelen afloopt. De terugval leest daarvan alleen `ok` en de
     aantallen C, A en V. Dat is extra werk bij het openen van een groot bestand, geen fout in de uitkomst. Richting:
     dit pad de gewone workersessie en `scanForeign` geven. Gezien in de code door de reviewer van #1180
     (GPT-6.2-Sol, ronde 2). — B (code)
2232. **Een `LongDescription` (of een ander constant slot) van een ander programma in een bestand zonder vreemd deel gaat bij
     opslaan verloren.** Flag aan, een eigen bestand waarin een ander programma een `LongDescription` op een taak zette
     (zonder iets anders van zichzelf: dan is er geen vreemd deel). De gewone writer schrijft daar `$`, net als op main;
     `ifcSource.sourceSlots` bestaat alleen bij een vreemd deel (`scanForeignToOpen` in
     `src/services/ifc/foreign/foreignScan.ts`), en zonder vreemd deel loopt opslaan via `writeIFCWithChoices` in
     `prepareIfcWrite` (`src/services/ifc/foreign/mergeWriter.ts`). Behoud vraagt de kaart ook zonder vreemd deel, plus de
     schrijfregel op dat pad. Gemeten (#804 fase 2 PR 2 deel 2, `scanSourceSlots` over alle D- en R-stukken, heap na GC):
     `showcase-appartementencomplex.ifc` (0,46 MiB, 1.630 stukken) 19 ms en 1,4 MiB; een gegenereerd eigen plan van
     10.000 taken (11,3 MiB, 53.481 stukken) 366 ms en 50,2 MiB, bovenop de scan en indeling van 654 ms. Dat pad heeft nu
     geen extra werk en is bytegelijk aan main; daarom bewust niet gebouwd. Richting: de kaart alleen voor stukken met een
     niet-leeg constant slot, of de tokens bij opslaan uit `ifcSource.bytes` lezen zoals (b). Het verlies volgt uit de code
     (de schrijffunctie van het slot is `() => '$'` in `ifcTaskSlots.ts`); de kosten zijn gemeten. — B (code)
2233. **Een `IfcRelDeclares` of `IfcRelDefinesByProperties` van een ander programma draagt de merge niet.** Flag aan, een
     bestand waarin een ander programma de owner history van zo'n eigen relatie zette (de council-fixture
     `fix2-vendor-ops.ifc`: een applicatie met identifier `'/*vendor*/OPS'`, dus vreemde herkomst op elk stuk). De kaart
     bewaart hun tokens, maar `foreignRelations` in `src/services/ifc/foreign/mergeWriter.ts` schrijft alleen `Nests`,
     `Aggregates`, `AssignsToControl` en `AssignsToProcess` opnieuw; deze twee houden de weigering `vreemde-herkomst`,
     zoals vóór #804 fase 2 PR 2. Richting: de pset-relatie paren op eigenaar en psetnaam, net als de verliescontrole
     (`relKeySource`), en de pset zelf ook met haar bewaarde owner history schrijven. Gezien met de meetproef over het
     corpus (#804 fase 2 PR 2 deel 2). Twee verwante grenzen bij de kalenderhulpstukken van een ander programma (review
     ronde 2 van #1205): een vrije dag (`IfcWorkTime` in `ExceptionTimes`) met een eigen herkomstlabel
     (`DataOrigin .USERDEFINED.`, `UserDefinedDataOrigin`) weigert bij het verlengen van die vrije dag met `niet-eenduidig`
     op die twee slots, want de writer schrijft `.PREDICTED.` en `$`; een werkweek (`IfcWorkTime` in `WorkingTimes`) die
     haar `IfcRecurrencePattern` deelt met een terugkerende taaktijd weigert elke opslag met `niet-gedragen` op
     `IfcWorkTime.Recurrence`, omdat de writer een eigen patroon schrijft. Main weigert beide bestanden al op herkomst.
     Richting: de herhaling gekoppeld houden, en aparte slotbeslissingen voor de datum en de herkomstmetadata. Beide staan
     als bron in `check-ifc-foreign-regel-c.ts`. — B
2234. **Een taak tot mijlpaal maken weigert de merge met `bronvorm-leest-anders`, ook bij een eigen planning.** Flag aan,
     `public/examples/showcase-verbouwing-eengezinswoning.ifc` met een wand van Revit erbij (een vreemd deel), de eerste
     taak zonder kinderen `isMilestone: true` via `updateTask` en doorrekenen: de opslag weigert, met
     `time.scheduleFinish: "2027-05-07T07:00" na herlezen in plaats van "2027-05-07T16:00"` (ook `earlyFinish` en
     `lateFinish`). Het einde in de vorm van de bron (`sourceFormWhereUnchanged`, `src/services/ifc/foreign/sourceForm.ts`)
     leest na heropenen anders dan wat de planner zag. Geen verlies (de merge weigert), wel een opslag die niet lukt.
     Nagespeeld met een proef (#804 fase 2 PR 2 deel 2). Dezelfde wortel bij taken van een ander programma (fixronde 1
     van #1205): wordt de projectkalender bij een opslag letterlijk (een mijlpaal, of een taak met verstreken duur), dan
     houdt elk ongewijzigd datumslot van zo'n taak zijn brontoken (regel A), en een einde als `'2027-05-12T07:00'` leest
     in een letterlijke kalender als 07:00 in plaats van 16:00. De merge weigert dan met `bronvorm-leest-anders`; vóór de
     fixronde schreef hij alle datums van die taken in de vorm van de writer, ook waar de planner niets wijzigde. Een
     mijlpaal een dag langer maken weigert om dezelfde reden. De pinproef `check-ifc-source-slot-write.ts` legt beide
     weigeringen vast; `check-ifc-foreign-regel-c.ts` telt ze onder deze grens. — B
2256. **Een taak zonder volledige taaktijd in de bron weigert de merge als wat de planner zag, afgeleid was.** Flag aan.
     De merge houdt een taaktijdslot dat de planner niet wijzigde in de vorm van de bron; ontbreekt daar de taaktijd of
     haar duur, dan leidt herlezen de waarde anders af dan de planner haar zag. Geen verlies (de merge weigert), wel een
     opslag die niet lukt. Alleen nog in een zelfgemaakte bron: de council-bron
     `tests/fixtures/ifc-foreign/council/r6opus-twee-werkplannen.na.ifc` met `IfcTask` en `IfcLaborResource` opgevuld tot
     de lengte van IFC4. Twee reproducties in `check-ifc-foreign-regel-c.ts`: (1) taak `#32 Sub` heeft geen taaktijd en
     opent op 08:00; na een hernoeming leest de kandidaat `scheduleStart`, `earlyStart` en `lateStart` op 07:00 en weigert
     met `bronvorm-leest-anders` (47 bewerkingen; met een expliciete taaktijd met start 08:00 aan `#32` schrijft de
     hernoeming, review ronde 3 van #1205, Sol). (2) `#32 Sub` gewist: `#30 Root` wordt een taak zonder kinderen, haar
     taaktijd `#31` heeft de duur in het slot van `DurationType` en `$` als `ScheduleDuration`, en herlezen geeft duur 0 in
     plaats van 5: `planning-na-openen`; een eigen bestand (`writeIFC`) leest de duur wel als 5. Opgelost in herstelronde 4
     van #1205: een fase die al haar kinderen verliest en geen taaktijd in de bron had (`Ruwbouw` in
     `tests/fixtures/ifc-foreign/bonsai-4d.ifc`) schrijft nu de taaktijd van de planner (`candidates` in
     `src/services/ifc/foreign/sourceForm.ts`). Richting voor de rest: een taak die geen kinderen meer heeft, krijgt ook
     een bestaande taaktijd in de vorm van de writer, en een taak zonder taaktijd in de bron krijgt bij opslaan haar
     taaktijd met de start gelijk aan de geopende. — B
2368. **Een toewijzing wissen weigert als dezelfde ploeg twee keer aan die taak hangt.** Flag aan, een bestand van een
     ander programma met twee `IfcRelAssignsToProcess` die dezelfde resource aan dezelfde taak koppelen (twee inzetten met
     elk een eigen hoeveelheid). De lezer maakt er twee toewijzingen van zonder vast te leggen uit welke relatie elk kwam,
     dus bij het wissen van één van de twee is niet vast te stellen welke relatie weg moet. De merge weigert dan met
     `niet-eenduidig` (`assignmentOrigin` in `src/services/ifc/foreign/assignmentOrigin.ts`, `foreignRelations` in
     `mergeWriter.ts`); hernoemen en andere bewerkingen schrijven. Ook alle exemplaren wissen vóór één opslag weigert zo,
     want de verzameling toewijzingen veranderde. Naast `niet-eenduidig` meldt de verliescontrole de stukken die alleen
     aan de tweede relatie hangen als niet gedragen (haar hoeveelheid, of bij een relatie van OPS haar eigenaarsgegevens);
     dat volgt uit dezelfde weigering. OPS zelf maakt zo'n paar niet (één resource per taak,
     `assignResource`). Richting: de lezer laat elke toewijzing haar bronrelatie dragen (GlobalId), dan is het wissen
     eenduidig. Review ronde 2 van #1205 (Sol); `check-ifc-foreign-regel-c.ts`. — B
2369. **Een hulpstuk dat twee planningsstukken van een ander programma delen, weigert elke opslag met een wijziging.** Flag aan, een
     bestand waarin twee `IfcRelSequence` één `IfcLagTime` delen, of twee taken één `IfcTaskTime`, ook als één van de twee
     eigenaren van OPS-herkomst is. De writer schrijft zo'n hulpstuk per verwijzer opnieuw, dus de opslag zou het gedeelde
     stuk splitsen. De merge weigert daarom vooraf met `niet-eenduidig` (`sharedHelpers` in `prepareIfcWrite`,
     `mergeWriter.ts`), ook bij een bewerking elders. Een lag die gedeeld wordt met een reeks buiten de planning (geen
     P-stuk) schrijft wel, en een opslag zonder wijziging in de planning geeft de bronbytes terug. Richting: het gedeelde hulpstuk één keer schrijven en elke verwijzer laten wijzen naar die ene
     regel, en alleen splitsen als de planner het veld van één verwijzer wijzigt. Review ronde 2 van #1205 (Sol);
     `check-ifc-foreign-regel-c.ts`. — B
2370. **Een IFC-kalender zonder werktijden rekent met nul werktijd.** Ook met de flag uit (issue #1251). Een
      `IfcWorkCalendar` zonder werkblokken (Bonsai schrijft `WorkingTimes = $`) met een taak met werkduur op een
      kloktijd die niet 07:00 is: na F5 eindigt elke zulke taak op haar begin, zonder melding. Voorbeeld:
      `tests/fixtures/ifc-foreign/bonsai-4d.ifc`, waar *Wand A bouwen* (5 dagen) een vroege en late start en een vroeg
      en laat einde krijgt die alle vier op 2026-02-02 09:00 staan. Het ligt niet aan de opslag: na heropenen ziet de
      planner wat hij zag. Oorzaak: `applyHourModeIFC` (`src/services/ifc/ifcReader.ts`) maakt van de kalender een
      urenkalender en houdt de lege werkblokken (`preferCanonicalWhenEmpty = true`); de lezers voor MSPDI, P6 XML,
      `.mpp` en XER vallen daar terug op 07:00–16:00. Een stille terugval in de IFC-lezer is drie keer geprobeerd (PR
      #1253, geparkeerd) en verschoof elke keer een planning die op main goed rekent: (1) een eigen bestand van
      v2026.8.1 met een lege werkweek en twee werkende uitzonderingen, waarvan de taak op 3 februari 10:00 eindigde in
      plaats van 9 februari 12:00; (2) een eigen bestand van v2026.8.1 met een werkweek zonder werkblokken en twee
      kloktijdtaken (`ELAPSEDTIME`) met een relatie einde–begin, waarvan de tweede naar maandag 07:00 schoof in plaats
      van direct aan te sluiten; (3) een geldig IFC4-bestand uit IfcOpenShell met `WorkingTimes = $` en dezelfde
      kloktijdketen. De reden: kloktijdtaken sluiten op een kalender zonder werkblokken direct aan, en met werkblokken
      zet de relatie de opvolger op het volgende werkblok; zolang de lezer stil een werkweek toevoegt, verschuift er
      een bestand dat nu goed rekent. De richting is daarom een melding aan de planner in plaats van een stille
      werkweek; die keuze is van de eigenaar en staat op de eindlijst van #804, vóór de flag standaard aan gaat
      (besluit van de technisch eigenaar, 25 november 2026). De proefbestanden en de proef staan op de branch van
      #1253. Niet nagegaan: of werktijden instellen in de kalenderdialoog en opnieuw rekenen het Bonsai-bestand goed
      laat rekenen. — B
2355. **VERVOLG (#804 fase 2, PR 8): Ctrl+Z na het opslaan zet een lid niet terug in de relatie van een ander programma.**
      Flag aan, `tests/fixtures/ifc-foreign/bonsai-4d.ifc`: de toewijzing van de Metselploeg aan *Wand A bouwen* wissen
      en opslaan haalt de ploeg uit `#120` (de `IfcRelAssignsToProcess` van Bonsai met de ploeg en de wand); `#120` houdt
      de wand en haar `QuantityInProcess`. Ctrl+Z en weer opslaan geeft de planning die de planner zag (na heropenen heeft
      *Wand A bouwen* de ploeg weer), maar de ploeg komt in een eigen toewijzingsrelatie van OPS en niet terug in `#120`;
      de tweede opslag heeft een lege wijzigingslijst. Hetzelfde geldt voor elk lid dat PR 8 uit een bewaarde of gemengde
      relatie haalt (een verplaatste taak, een andere kalender). Ook met `detached` (#1265, PR 7) in main: `detached`
      onthoudt alleen wat de regel van §4.7 uit een stuk haalt (`ruleChangesOnly` in `mergeWriter.ts`). Zou het ook de
      vertrekkers onthouden, dan zette het ze bij de volgende opslag terug zodra het object bestaat, ook als de koppeling
      niet terugkwam: de ploeg wissen, opslaan, een andere taak hernoemen en opslaan weigerde dan met
      `planning-na-openen`, en in reeks 804c (Schilderwerk onder Stucwerk, opslaan, kinderen van Ruwbouw omkeren) kwam
      Schilderwerk terug in `#8502` terwijl de planning het onder Stucwerk had (gemeten op 27 november 2026). Het ontwerp
      (§4.6) wil dat Ctrl+Z het lid ook na het opslaan terugzet. Richting: een stuk dat `departuresOf` inkortte, net zo
      terugzetten als de bewaarde relaties van `detached`: alleen als het lid terugkomt onder dezelfde relating (de
      koppeling, niet alleen het object). Vóór het opslaan werkt Ctrl+Z wel: de bron is dan nog dezelfde. Vastgelegd in
      `check-ifc-foreign-gemengde-relaties.ts` (met heropenen, en het geval met hernoemen). — B
2356. **VERVOLG (#804 fase 2, PR 8): wat na PR 8 bij gemengde en bewaarde relaties nog anders gaat dan het ontwerp.** Flag
      aan. Gevonden met `tests/planning/check-ifc-foreign-gemengde-relaties.ts` op `tests/fixtures/ifc-foreign/bonsai-4d.ifc`
      en afgeleide bronnen.
      (a) Een wortel-taak van een tweede live-schema die een kind wordt van een taak van het eerste schema, blijft staan in
      de `IfcRelAssignsToControl` van het tweede schema (`#133` in `bonsai-4d.ifc`), zoals op main. Het ontwerp (§10) wil
      haar daar ook uit. PR 8 verandert alleen wat main weigerde; uit een `IfcRelNests` van het tweede schema gaat ze wel.
      (b) Een taak van het eerste schema onder een taak van het tweede schema zetten weigert, ook op main: op
      `bonsai-4d.ifc` *Ruwbouw* onder *Stucwerk* geeft `niet-gedragen` op `#102` (de Bonsai-relatie van het D-schema raakt
      haar enige lid kwijt en de verliescontrole verklaart dat niet: `memberMoved` in `lossCheck.ts` kent bij
      `IfcRelAssignsToControl` alleen een andere kalender), en na een eerdere opslag `niet-eenduidig`.
      (c) Een tweede ploeg aan een taak waarvan `#120` de eerste ploeg en een wand koppelt: de lezer zou de eigen relatie
      vóór die van Bonsai lezen, dus haalt PR 8 de eerste ploeg uit `#120` en schrijft beide ploegen in een eigen relatie.
      De `QuantityInProcess` van Bonsai blijft dan op `#120`, bij de wand. Een gewiste toewijzing gaat net zo.
      (d) Vormen die blijven weigeren met `gemengde-relatie`: een gemengde relatie met een relating in de planning buiten
      de bekende vormen (bijvoorbeeld `IfcRelNests` onder een resource of `IfcRelAssignsToControl` onder het werkplan),
      een niet-resource als planningslid in een gemengde `IfcRelAssignsToProcess`, en bij een gewijzigde lijst van
      toewijzingen van die taak ook dezelfde resource twee keer in één zo'n relatie of een gebleven resource met meer dan
      één toewijzing bij die taak (welke toewijzing in welke relatie hoort, is dan niet eenduidig). De gedeelde pset (b)
      gaat zoals op main: zie 2385.
      Een schema onder een ander werkplan kan de planning niet uitdrukken (één werkplan). — B
2378. **Een taak van Bonsai een eigen kalender geven en doorrekenen weigert de opslag met `bronvorm-leest-anders`.** Flag
      aan, `tests/fixtures/ifc-foreign/bonsai-4d.ifc`: *Wand A bouwen* een eigen kalender (een kopie van de projectkalender)
      en doorrekenen, dan opslaan. De merge weigert: `taak task-ifc-22icVZXFsEZ1Ius5rjnii6, time.earlyFinish:
      "2026-02-06T17:00" na herlezen in plaats van "2026-02-02T09:00"`, en zo ook `lateFinish`. Main (`4f9c435c9`) weigerde
      dezelfde bewerking eerder, met `gemengde-relatie` op `#122` (gemeten op 25 november 2026); sinds #1262 haalt de merge
      de taak uit `#122` en komt hij bij deze controle. Een taak buiten `#122` met een taaktijd weigert net zo; *Stucwerk*
      (zonder taaktijd) schrijft. Geen verlies (de merge weigert), wel een opslag die niet lukt. De datums komen uit
      2370: de kopie van de projectkalender van Bonsai heeft geen werktijden, dus doorrekenen zet *Wand A* met nul
      werktijd op 2026-02-02 09:00; het einde in de vorm van de bron (`sourceFormWhereUnchanged`) leest na heropenen dan
      anders. Richting: eerst de keuze van 2370 (een melding in plaats van een stille werkweek); daarna een andere
      kalender laten tellen als wijziging van de datumslots van die taak (regel A), zodat de writer ze in zijn eigen vorm
      schrijft. Vastgelegd in `tests/planning/check-ifc-foreign-gemengde-relaties.ts` met de reden van vandaag (een andere
      reden, of schrijven, maakt de proef rood); ook reeks 804a stap 2 en 804b stap 5 daar. — B
2379. **Wissen, opslaan, een taak erbij, opslaan, een taak tot wortel maken en opslaan weigert met `planning-na-openen`.** Flag
      aan, `tests/fixtures/ifc-foreign/bonsai-4d.ifc`: *Wand B bouwen* wissen en opslaan (schrijft; `#116` en `#122`
      gewijzigd, `#178` vervallen), een nieuwe taak boven *Stucwerk* en opslaan (schrijft, lege lijst), *Wand A bouwen*
      bovenaan als wortel-taak en opslaan. De derde opslag weigert met `taak task-ifc-2lNOVVAc3x$DPP3aHgo958.time.durationUnit:
      "hours" → "days"` (*Ruwbouw*, dat zo zijn laatste kind verliest). Main (`4f9c435c9`) geeft dezelfde drie uitkomsten,
      met dezelfde lijsten en dezelfde reden (gemeten op 25 november 2026). Geen verlies (de merge weigert), wel een opslag
      die niet lukt. Vermoeden, niet nagegaan: na de eerste opslag heeft *Ruwbouw* een taaktijd in de bron, en een fase die
      daarna haar laatste kind verliest, krijgt niet de taaktijd met de duur-eenheid van de planner; herstelronde 4 van #1205
      deed dat alleen voor een fase zonder taaktijd in de bron (2256). Richting: dezelfde uitzondering ook voor een fase met
      een taaktijd die haar laatste kind verliest. Vastgelegd in `tests/planning/check-ifc-foreign-gemengde-relaties.ts` met
      de reden van vandaag; dezelfde wortel vermoedelijk ook in reeks 804d stap 5 (`durationUnit`) en stap 6 (`lateStart`)
      daar. — B
2383. **`foreignChangesIfSaved` telt de leden niet die de merge uit een gemengde relatie haalt.** Flag aan,
      `tests/fixtures/ifc-foreign/bonsai-4d.ifc`: de toewijzing van de Metselploeg aan *Wand A bouwen* wissen.
      `foreignChangesIfSaved` (`src/state/foreignLinksNotice.ts`) geeft dan 0, de merge schrijft `gewijzigd #120` (1). De
      functie telt alleen de regel voor verdwenen objecten (`applyForeignRule`), niet de leden die `departuresOf` (#1262)
      uit een relatie haalt. In de app gebruikt niets haar: de vraag vóór het opslaan en de melding erna tellen uit
      `prepared.foreignChanges`. `check-ifc-foreign-telling-vooraf.ts` wist alleen objecten en ziet het verschil daarom
      niet. Richting: de functie pas gebruiken als ze ook de vertrekkende leden telt, of haar weghalen. — B
2385. **Een gewijzigde gedeelde pset weigert met `gemengde-relatie`.** Flag aan,
      `tests/fixtures/ifc-foreign/council/r5sol-gedeelde-calendar-pset.ifc`: kalender `#46` en wand `#904` delen via `#52`
      één `OPS_Calendar` (`#51`). Andere uren per dag op de kalender en opslaan weigert met `gemengde-relatie #52:
      IFCRELDEFINESBYPROPERTIES #52: de pset OPS_Calendar van IFCWORKCALENDAR #46 veranderde (of de writer deelt haar)`,
      zoals op main. Wat wel schrijft, ook zoals op main: alleen de naam van een feestdag anders (*Kerst* van 2028): lege
      wijzigingslijst, `#50`, `#51` en `#52` bytegelijk, na heropenen de nieuwe naam; en een andere kalendernaam. Het
      ontwerp (§4.6, geval b) wil bij andere waarden dat de writer het planningsobject uit de gedeelde relatie haalt en een
      eigen pset schrijft, terwijl het vreemde object de oude pset houdt; bij gelijke waarden blijft de relatie bytegelijk.
      Beslissen moet op de waarden die de writer voor die ene pset schrijft, niet op de velden die de pset kunnen raken:
      een eerdere versie van #1262 telde een feestdagnaam mee (via `WorkingExceptionIds`) en haalde de kalender bij gelijke
      waarden uit `#52` (review ronde 3). Komt alleen uit de proefbron; geen gangbare export gevonden die een
      `OPS_Calendar` met een ander object deelt. Vastgelegd in `check-ifc-foreign-gemengde-relaties.ts` (de weigering met
      haar reden, en de feestdag) en `check-ifc-foreign-preserve.ts`. Eindlijst (besluit van Trias, 25 november 2026). — B
2386. **De volgorderegel van `departuresOf` kijkt naar één relatie.** Flag aan. `keptTail`
      (`src/services/ifc/foreign/departures.ts`) neemt aan dat de lezer de eigen relatie van de writer vóór de gemengde
      relatie leest, en kijkt per gemengde relatie alleen naar haar eigen leden. (a) Twee gemengde `IfcRelNests` onder
      dezelfde taak, *A* in de eerste en *B* in de tweede, en de planner zet een nieuw kind vooraan: bij (nieuw, *A*, *B*)
      kunnen beide relaties blijven, maar de regel ziet *B* niet in de eerste relatie en laat *A* onnodig vertrekken (naar
      een eigen relatie; de eerste relatie vervalt). Bij `IfcRelAssignsToProcess` net zo. (b) Een gemengde relatie die in
      de bron vóór het eerste P-stuk staat, leest de lezer vóór de eigen relatie: komt *B* achter *A*, dan kan *A* blijven,
      maar de regel haalt *A* eruit; wil de planner *B* juist vóór *A*, dan houdt de regel *A* vast en weigert de
      herleestoets de opslag (de uitvoer leest als (*A*, *B*)). Bij Process kan `assignmentPlacement` eigen stukken ook
      later zetten. Geen verlies: in (a) staat het lid daarna in een eigen relatie, in (b) weigert de opslag. Gevolgd in de
      code (review ronde 3 van #1262), niet nagespeeld; geen proef. Geen gangbare export met zo'n vorm gevonden: Bonsai
      gebruikt een bestaande nest- of procesrelatie en IfcOpenShell schrijft op id-volgorde; IFC staat wel meer `Nests`
      per ouder toe. Richting: de staart nemen over alle gemengde relaties van dezelfde ouder in bestandsvolgorde, met de
      plek van het P-blok. Eindlijst, vóór de flag standaard aan gaat (besluit van Trias, 25 november 2026). — S
2391. **Wordt hetzelfde vreemde stuk in één opslag ingekort én teruggezet, dan krijgen de herstelbytes voorrang.**
       Flag aan. Een stuk dat `detached` terugzet (Ctrl+Z na opslaan) en waaruit `departuresOf` in dezelfde opslag een
       lid laat vertrekken: bij het samenvoegen van de bytes in `mergeWriter.ts` wint de teruggezette versie. De
       voorrang is in de code gezien; de precieze uitkomst van die samenloop is niet gemeten en geen proef bouwt die
       vorm. Gezien door de review van #1262, ronde 4 (Sol). Richting: de samenloop in de proef opnemen en vastleggen
       wat er hoort te staan. — S

2008. **Een teruggedraaide MCP-transactie verbruikt de eenmalige melding over afgeronde nivelleervertraging.**
     `draft.clearLeveling` en `draft.applyLeveling` (`src/state/runtime/createMcpTransactions.ts`) roepen binnen de
     callback van `run` `notifyLevelingDelayRounded` aan. Die zet het document via `claimOnce`
     (`src/state/timephasedLossNotice.ts`) in een registratie op moduleniveau. `rollback` zet daarna
     `ui.notifications` terug, maar die registratie niet, dus een latere wissing van zulke vertraging voor hetzelfde
     document kan in deze sessie zonder melding blijven. Gezien in een proef via de MCP-dispatcher: met 90 minuten
     geïmporteerde nivelleervertraging wiste een `planner_batch` eerst de nivellering en las daarna een onbekende taak;
     de batch gaf `NOT_FOUND` en zette de 90 minuten terug, en een losse `planner_clear_leveling` wiste daarna de
     vertraging bij één taak zonder melding. In de code van `rollback` en `claimOnce` nagegaan. — B
2009. **Een teruggedraaide MCP-transactie kan de werkregels zichtbaar laten.** Draftmethoden zetten
     `taskTypesVisible` op `true`, onder meer `draft.setTaskWorkRule` met een regel, `draft.setAssignmentWork` en
     `draft.addTask` met een `workRule` (`src/state/runtime/createMcpTransactions.ts`). Dat veld heeft in
     `DOCUMENT_FIELDS` (`src/state/documentContract.ts`) de rol `snapshot: 'none'`, en `restoreDocument` in `run` zet
     het niet terug. Na `rollback` blijft het dus `true`, en `taskTypesUnlocked` (`src/state/taskTypesVisibility.ts`)
     ontsluit daarmee de werkregelvelden en -kolommen, ook als de geweigerde transactie verder niets achterliet. In de
     code nagegaan, ook in een tweede, onafhankelijke controle van de code; niet nagespeeld in de app. — B (code)

2300. **Na een geweigerde `planner_batch` kunnen de berekende datums anders zijn dan vóór de aanroep.** Een batch met
     een lees- of nivelleerstap kan een verouderde planning doorrekenen in `beforeTransaction`
     (`src/services/mcp/tools/batchTool.ts`), dat `runMutateTool` (`src/services/mcp/tools/runtime.ts`) aanroept vóór
     `run` zijn momentopname neemt. Mislukt daarna een stap, dan zet `rollback`
     (`src/state/runtime/createMcpTransactions.ts`) de toestand van ná die berekening terug: de mutaties van de batch
     zijn weg, de berekening blijft. Gezien in een proef via de MCP-dispatcher: met automatisch berekenen uit was een
     taak verlengd zonder te rekenen; een batch hernoemde die taak en probeerde daarna een taak met een onbekend id te
     lezen. De batch gaf `NOT_FOUND` en de oude naam kwam terug, terwijl de berekende start van de opvolger van 11 naar
     16 maart ging. Zie ADR 0240. — B
2330. **Een element in een pool dat geen object is, blijft staan en laat de vergelijking met de bibliotheek vastlopen.**
     `normalizePoolShape` (`src/services/library/libraryOps.ts`) zorgt dat `calendars` en `resources` lijsten zijn,
     maar laat een element dat geen object is (zoals `null`) erin staan; `readPoolIFC`
     (`src/services/library/libraryIfc.ts`) laat zo'n element in `resources` ook door (`poolResourceFromFile` geeft het
     ongewijzigd terug). Nagespeeld in een los script: `normalizePoolShape('c1', { calendars: [null], resources: [null] },
     [])` geeft `{"calendars":[null],"resources":[null]}`; daarna gooit `diffCalendarVsPool` met een gestempelde
     projectkalender (`libraryItemId: 'x'`) een `TypeError` (`Cannot read properties of null (reading 'id')`), en
     `copyResourceToProject(pool, 'x', …)` ook. Nagespeeld met een zelfgemaakt IFC: een bestand met `null` in beide
     lijsten komt door `readPoolIFC` en kan als bibliotheek worden toegevoegd (`PoolImportDialog` telt het element
     mee); ook de normalisatie van opgeslagen bibliotheekgegevens houdt het. Het openen van een gekoppeld project gaf
     daarna "Bestand openen mislukt", en vervangen met een gestempelde kopie in het actieve project gooide vóór de
     publicatie. Niet in de browser nagespeeld. — B
2331. **Een nieuwe bibliotheek met een naam van alleen bepaalde onzichtbare tekens krijgt die naam.** `addCompany`
     (`src/state/slices/librarySlice.ts`) valt alleen terug op de standaardnaam als `name.trim()` leeg is, en de aanroep
     in `ProjectInfoPanelContent.tsx` geeft `newCompanyName.trim()` mee. `trim()` laat bijvoorbeeld U+200B staan (U+FEFF
     haalt het wel weg), dus zo'n naam komt er ongewijzigd in. `resolveUniqueCompanyName` (`libraryOps.ts`) toetst een geïmporteerde naam
     daarom met `normalizeName` (ADR 0343). Nagespeeld via de store: `addCompany` bewaart een naam van alleen U+200B,
     en de import kiest voor dezelfde invoer een standaardnaam. Of de rij in Backstage er dan leeg uitziet, is niet
     nagegaan. — B
2332. **Een projectbestand met een `companyId` als `constructor` laat het resourcepaneel vastlopen.** De poolimport
     toetst een id uit een bestand (`isSafeFileCompanyId`, ADR 0340), maar *Bestand → Openen* en MCP
     `planner_import_schedule` (`src/services/mcp/tools/fileTools.ts`) bewaren `project.companyId` uit het bestand
     zonder die toets. `ResourcePanel.tsx` leest daarna `pools[project.companyId]`; bij `constructor` is dat een
     geërfde eigenschap van het object, en het paneel loopt vast op `pool.resources.filter`. Nagespeeld met een
     zelfgemaakt projectbestand, niet in de browser. Issue #1234. — B
2333. **Een `null` in de werkblokken van een opgeslagen bibliotheekkalender zet het bewaren van de bibliotheek stil.**
     `normalizePoolShape` (`src/services/library/libraryOps.ts`) gooit zelf bij een `null` in de werkblokken van de
     eerste werkdag met blokken van een kalender (`workDayFromBlocks`); een `null` op een latere werkdag gooit daar niet. Bij het laden uit opslag blijft `libraryLoaded` dan onwaar, en `persistLibrary`
     (`src/state/slices/librarySlice.ts`) slaat elke latere bewerking van de bibliotheek over bij het wegschrijven.
     Bij importeren vertaalt de dialoog dezelfde fout naar "Dit IFC-bestand bevat geen resourcebibliotheek".
     Nagespeeld met zelfgemaakte gegevens, niet met echte opslag via Tauri of IndexedDB. Issue #1235. — B
2334. **Het versienummer van een bibliotheek kan vanaf 9007199254740992 blijven steken.** `normalizePoolShape` laat
     zo'n `poolVersion` door, en `bumpPool` (`libraryOps.ts`) telt er 1 bij op; bij precies die waarde geeft dat
     hetzelfde getal. `isPoolNewer`
     vergelijkt dan alleen nog op `modifiedAt`. Nagespeeld met een los script; zo'n nummer komt alleen uit een
     zelfgemaakt bestand. — B
2470. **De weigering van `levelingDelayMinutes` zegt dat er geen leestool voor is, maar `planner_get_task` geeft het
     veld.** `REJECT_HINTS` in `src/services/mcp/tools/taskFields.ts` weigert `levelingDelayMinutes` in `fields` van
     `planner_update_tasks` terecht, maar licht dat toe met "no read-tool counterpart, see `levelingDelay`". `getTask` in
     `src/services/mcp/tools/readTools.ts` geeft `levelingDelayMinutes` mee zodra het gezet is. Nagespeeld via de
     dispatcher: `levelingDelayMinutes: 30` gelezen met `planner_get_task`, en bij terugschrijven kwam de weigering met
     die toelichting. Alleen de toelichting is fout. — B
2471. **Een gelezen voortgang ongewijzigd terugschrijven kan haar veranderen en een lopende taak afmelden.** `pct` in
     `src/services/mcp/tools/readTools.ts` geeft `Math.round(completion × 100)`, voor `prog` in het overzicht en in
     `planner_list_tasks` en voor `progress.completion` in `planner_get_task`; `progress.completion` van
     `planner_update_tasks` neemt elk getal van 0 tot en met 100 aan (`applyProgressUpdate` in
     `src/state/mcpValidation.ts`). Proef uit de review van #1261, via de dispatcher met de app-store: een gestarte taak
     zonder werkelijk einde op 99,6 % (ingelezen via de verwerking van een voortgangsblad) leest als `100`; het gelezen
     `progress`-blok ongewijzigd naar `planner_update_tasks` zet de taak van `STARTED` op `COMPLETED`, het restwerk op
     nul, en de app vult een werkelijk einde in. Een taak op 33,33 % werd bij terugschrijven 33 %. Onder 0,5 % ontbreekt
     `prog` op de rij. Issue #1263. — B
2472. **Een onderbreking die niet op een hele eenheid valt, leest als een fractie die `planner_set_task_splits`
     weigert.** `interruptionsOf` in `src/services/mcp/tools/splitFields.ts` geeft de onderbrekingen van een wélgevormde
     gatenlijst met drie decimalen, zonder `splitsEditable: false`. `planTaskSplits` weigert elke niet-hele `after*` of
     `pause*` ("nothing is silently rounded") en vervangt altijd de hele lijst, dus zo'n taak kan via MCP geen
     onderbreking toevoegen of wijzigen zonder die bestaande op te geven. Nagespeeld langs twee routes: een gat na 4 uur
     op een dagtaak met 8 uur per dag leest als `afterWorkDays: 0.5`; en de opslagroute van het splitsgebaar in de Gantt
     op kwartierzoom bewaarde op een urentaak een pauze van 15 minuten na 2 uur en 15 minuten werk, die leest als
     `afterWorkHours: 2.25` en `pauseHours: 0.25`. In beide gevallen weigerde de schrijftool de gelezen waarden en bleef
     de pauze staan. Issue #1264. — B
2473. **Een onderbreking in verricht werk blokkeert het toevoegen van een nieuwe onderbreking via MCP.**
     `planTaskSplits` in `src/services/mcp/tools/splitFields.ts` haalt alle bestaande gaten weg en zet elke opgegeven
     onderbreking opnieuw met `splitAt`; die weigert een positie vóór het verrichte werk (`before-completed-work`,
     `completedWorkMinutes`). Een al verstreken pauze staat in het verrichte werk, dus een lijst die haar meestuurt, wordt
     geweigerd; een lijst zonder haar wordt aangenomen en wist haar. Nagespeeld via de dispatcher: een dagtaak van tien
     werkdagen
     met een pauze na dag drie, voortgang 60 %, de gelezen onderbrekingen plus een nieuwe na dag acht naar
     `planner_set_task_splits`: geweigerd, de opgeslagen lijst bleef ongewijzigd. Dat geldt ook bij hele werkdagen.
     Issue #1264. — B
2474. **`actualFinishAdjusted` schrijft elk verschil met de werkelijke finish toe aan onwerkbare tijd.** `getTask` in
     `src/services/mcp/tools/readTools.ts` geeft het blok zodra een voltooide taak een `actualFinish` heeft die niet
     gelijk is aan `earlyFinish`, met een reden die zegt dat de werkelijke finish buiten de werktijd van de kalender valt
     en naar `planner_update_calendar` verwijst. Nagespeeld met een geïmporteerde, voltooide P6-taak met een werkelijk
     einde op 8 mei 15:00, binnen werktijd: de berekening plaatste haar op de peildatum, 1 juni 08:00 (de tak voor een
     voltooide taak in `CPMSolver.ts`, `isPinnedComplete`), en de leestool gaf toch die reden. Het advies kan een
     assistent zo naar een onnodige kalenderwijziging sturen. — B
2475. **Een relatie zonder lag leest via MCP als `lag: ""`, en die waarde weigeren de schrijftools.** `lagLabel` in
     `src/services/mcp/tools/sequenceFields.ts` geeft bij nul dagen een lege tekst; `parseLag` neemt een lege tekst
     niet aan. Proef uit de review van #1261, via de dispatcher: twee taken gekoppeld met de standaardrelatie lezen in
     `planner_get_task` als `type: "FS", lag: ""`; geeft een assistent beide waarden door, dan weigeren
     `planner_add_dependencies` en `planner_update_dependencies` het item en blijft de doelrelatie ongewijzigd. Met
     `lag: 0` slaagt het. Laat de assistent `lag` weg, dan maakt `planner_add_dependencies` een relatie met nul
     dagen, maar houdt `planner_update_dependencies` de bestaande lag: een SS-relatie met `+2d` werd zo `FS+2d`, met
     de opvolger op 10 juni 07:00 in plaats van 8 juni 07:00. Een relatie met 240 minuten lag leest ook als `lag: ""`
     (knownbug 354), dus de lege waarde zegt niet dat de lag nul is. Issue #1269. — B
2476. **Een kalender uit een IFC met een pauze kan via MCP worden geweigerd op de netto uren per dag.**
     `netHoursReason` in `src/services/mcp/tools/calendarResourceTools.ts` eist dat `hoursPerDay` gelijk is aan de
     werktijd min de pauze. Proef uit de review van #1272, via de dispatcher: de fixture
     `tests/planning/fixtures/periode-0730.ifc` zonder `ifcTimePeriods` leest met `planner_get_calendars` als 07:30 tot
     16:00 met 60 minuten pauze en `hoursPerDay: 8`; de schrijfvalidatie rekent 7,5 uur en `planner_update_calendar`
     met `create: true` weigert de gelezen kalender in een leeg document. Er gaat niets verloren; de kalender is zo
     alleen niet over te zetten (ADR 0104). Issue #1274. — B
2530. **`planner_add_tasks` zonder `duration` geeft een andere duur zodra het item `durationType` noemt.**
     `addTasksCore` in `src/services/mcp/tools/taskTools.ts` maakt bij een tijddeel zonder duur zelf de tijd, met 5 in
     de dagenmaat; zonder tijddeel kiest `draft.addTask` (`src/state/runtime/createMcpTransactions.ts`) 5 in de maat
     van `newTaskTimeUnit`. Nagespeeld via de handler met de app-store: een nieuw project met zijn eigen rekenprofiel, de
     projectkalender (8 uur per dag) en `defaultTaskDurationUnit: 'hours'`; in `tasks` werd het item
     `{ tempId: 'a', name: 'A' }` een urentaak van 300 minuten (07:00 tot 12:00) en het item
     `{ tempId: 'b', name: 'B', durationType: 'WORKTIME' }` een dagtaak van 5 werkdagen. Met de standaard `days` gaven
     beide 5 werkdagen. Met de standaard `days` en `workRule: 'FIXED_WORK'` op beide items werden beide, met en zonder
     `durationType`, een urentaak van 2.400 minuten: daar beslist `settleNewTaskMeasure` de maat. ADR 0491.
     Issue #1312. — B
2531. **`planner_remove_dependencies` noemt een relatie twee keer in `removed` als haar id twee keer in `ids` staat.**
     `removeDependenciesCore` in `src/services/mcp/tools/taskTools.ts` zet elk gevonden id in `removed`, ook een
     herhaling. Nagespeeld via de handler: één FS-relatie, `ids: [id, id]`; de relatie was weg, `removed` bevatte het
     id twee keer en er was geen weigering. `planner_delete_tasks` meldt een dubbel id wel één keer (ADR 0493). — B
2532. **`progressAdjusted` kan een andere voortgang melden dan de taak na dezelfde `planner_update_tasks` heeft.**
     `updateTasksCore` in `src/services/mcp/tools/taskTools.ts` legt `progressAdjusted` vast na de duurpatch en vóór het
     voortgangsblok van hetzelfde item; een aanvaard voortgangsblok bepaalt daarna de eindstand. Nagespeeld via de
     dispatcher: projectstart 1 juni 2026, statusdatum 3 juni, een dagtaak van 10 werkdagen op 40 %, dan één item met
     `fields: { duration: 4 }` en `progress: { completion: 50 }`. Het antwoord meldde `progressAdjusted` met
     `completion: 100` en `remaining: 0`; de taak stond daarna op 50 %, duur 4, status `STARTED`, zonder `actualFinish`.
     ADR 0492. — B
2533. **`planner_add_dependencies` negeert een onbekende sleutel in een item, zoals `lagDays`.** Het schema van een item
     heeft `additionalProperties: false`, maar de schemapoort toetst de binnenkant van array-items niet (ADR 0100), en
     `classifyDeps` in `src/services/mcp/tools/taskTools.ts` leest alleen `predecessorId`, `successorId`, `type` en
     `lag`. Nagespeeld via de dispatcher: twee taken en één item `{ predecessorId, successorId, type: 'FS', lagDays: 2 }`;
     de aanroep slaagde zonder weigering en de relatie kreeg `lagDays: 0`. ADR 0494.
     Issue #1314. — B
2760. **Een herhaalde `planner_import_schedule` kan een tweede tabblad openen.** Draaide de eerste import al en
     opende die ondanks de HTTP-time-out van de client toch, dan is de herhaling een nieuw verzoek
     (`createRequestHandler`, `src/services/mcp/requestHandler.ts`), en de import herkent een bestaand tabblad alleen in
     enkele gevallen, zoals hetzelfde IFC-pad met bekende bestandsversie en `ifcForeignContent` aan
     (`tools/fileTools.ts`). Een import die langer dan `MCP_QUEUE_DEADLINE_MS` in de wachtrij stond, wordt overgeslagen
     en opent geen tabblad. Gezien in het weggehaalde commentaar en de review, niet nagespeeld. — S

2800. **De MCP-fout `DIALOG_OPEN` noemt bij de statistiekdialoog en de toestemmingsvraag voor een extensie geen naam, alleen "a dialog".**
      `BLOCKING_UI_FLAGS` (`dialogGuard`, `src/services/mcp/tools/runtime.ts`) mist `showStatsDialog` en
      `pendingExtensionConsent`, die `isBlockingDialogOpen` (`src/state/blockingDialogs.ts`) wel als blokkerend telt; de
      tool weigert dus terecht, maar zonder naam. Gezien door de twee lijsten te vergelijken. Voorstel: één lijst
      voor beide, of een check die ze gelijk houdt. — B

## Bestanden en herstel

36. **Herstelvenster na een gewone herlaad** in de browser, ook als alles was opgeslagen. — S

97. **De sluitvraag van een tabblad ligt op een vaste z-index 80**, de gewone dialogen op 50/60. Elke vraag die
    vanuit *Opslaan* in die sluitvraag opent, valt eronder en lijkt te hangen. De twee site-dialogen liggen
    daarom op `z-[90]`; een volgende vraag op die route moet hetzelfde doen. Gezien bij #309 met een
    browsertest. — B

98. **Browseropslag hangt niet aan de ingelogde gebruiker van de site.** Crashherstel (`ops-recovery`, met
    `siteFileId`) en de recente bestanden staan per browserprofiel, niet per gebruiker. Logt gebruiker A uit en B in
    op dezelfde browser, dan krijgt B de herstelvraag van A, en schrijft Ctrl+S na herstel naar het bestand van A
    met de rechten van B. Voorstel: de host levert een gebruikers-id en de tool sleutelt zijn opslag daarop.
    Gemeld door de review van #312. — S
115. **Na een IFC-round-trip veranderen status of percentage van XER-taken waarvan de P6-status de werkelijke
    datums tegenspreekt**, zonder datumwijziging. De XER-lezer houdt de P6-status aan; de IFC-lezer leidt de
    status af uit de actuals (`normalizeImportedProgress`). Gemeten over het XER-corpus (openen, opslaan als
    IFC, heropenen), met `IfcTask.Status` = 'STARTED' (zie 114): 11 taken. In `sample.xer` worden 9 taken
    met `TK_NotStart` en een werkelijk einde voltooid (van 0 % naar 100 %); in `synthetic_v2212.xer` worden 2
    taken met `TK_Active` op 0 % zonder actuals niet gestart. Daardoor verandert bij 4 fasen ook de rollup
    (`sample.xer` `xer-wbs:1:1` 0,171 → 0,951 en `xer-wbs:1:2` 0,583 → 0,833; `synthetic_v2212.xer`
    `xer-wbs:100:1` en `xer-wbs:100:2` van gestart naar niet gestart). De 101 taken in de twee MER-bestanden
    (geen `status_code`) veranderden vroeger ook; sinds de XER-lezer daar de status uit de voortgang afleidt
    (fix van punt 117) blijven ze gelijk. Opnieuw gemeten na die fix: 11 taken en 4 fasen, alleen in deze
    twee bestanden. Gemeld in het eindrapport bij #353
    (niet in de PR) als 120 taken in 6 documenten; de meting bij #357 vond vóór die fix 120 in 5 documenten,
    waaronder de 4 lopende taken op 100 % in rehab-2 die nu gelijk blijven. Voorstel: besluiten welke kant
    wint (P6-status of actuals) en dat in beide lezers gelijk trekken. — B
118. **Een XER-activiteit met een onbekende `status_code` blijft "niet gestart", ook op 100 % of met een
    werkelijk einde.** `statusOf` (`src/services/xer/xerReader.ts`) geeft bij een onbekende tekst (bv.
    `TK_Weird`) de enum-fallback NOT_STARTED, met melding. Een lege of ontbrekende status leidt de lezer sinds
    de fix van 117 wel af uit de voortgang. MPXJ maakt van een onbekende tekst `null`, net als van een lege
    (`ActivityStatusHelper.getInstanceFromXer`, een `HashMap.get`). Check 117-20 in
    `tests/planning/check-xer-status-afleiden.ts` pint het huidige gedrag vast. In het XER-corpus komt het
    geval 0 keer voor. Gevonden bij de review van #358. Voorstel: een onbekende status behandelen als een lege
    (afleiden uit de voortgang, melding blijft), zoals MPXJ; besluit van de eigenaar nodig. — B

150. **OPS v2026.9.0 maakt van een kalender in een nieuw IFC-bestand een urenkalender zonder werktijd zodra
    een taak op die kalender een tijd ≠ 07:00 of een `PT`-duur heeft.** Oorzaak: v2026.9.0 leest
    `WorkingTimes` van `IfcWorkCalendar` op plek 5; sinds #336 staat daar Identification (aanvaard verlies,
    `docs/ifc-round-trip.md:351-356` en `:436-460`). De geregistreerde werkblokken zijn dan leeg, en de
    promotie met een tijdsignaal kiest die lege werkblokken (`promoteHourCalendar` met
    `preferCanonicalWhenEmpty`, `src/services/subdayIo.ts` op tag v2026.9.0). Nagemeten met de lezer en de
    solver van v2026.9.0 in Node: een bestand van main met een urentaak van 480 min op de standaardkalender
    geeft `workTime` met lege werkblokken op alle zeven dagen; na doorrekenen heeft de urentaak duur 0
    (begin en einde do 07:00). Een dagenmaat-taak met een breuk (0,5d) heeft ook een `PT`-duur en
    valt eronder: in review r1 van #600 nagemeten, 240 min op lege werkblokken, begin en einde 07:00.
    `docs/ifc-round-trip.md` noemt alleen "werkuren terug naar 07–16"; dit gevolg
    staat er niet bij. Voorstel: de releasetekst noemt het, naast het aanvaarde verlies van de kalenders.
    Gevonden bij fixronde 2 van de spec `2026-10-20-alleen-uren-design.md` (§5.4). — B

127. **IFC-tab *Toepassen* wist de bibliotheekkoppeling en zet *Niet opgeslagen* uit.** *Toepassen*
    (`IFCPanel.tsx:57-62`) roept `loadState` aan zonder `linkedOpen`; `applyLoadedProject` wist dan `companyId`
    en `companyName` (`fileSlice.ts:797-799`) en `isDirty` wordt `false` (`documentContract.ts:489`). Een
    gewijzigd project lijkt zo opgeslagen, en sluiten vraagt niets. Nagespeeld met het voorbeeld plus
    bibliotheek en een gewijzigde taaknaam: vóór `isDirty` true, erna false, `companyName` null, de wijziging
    blijft aanwezig. Voorstel: `isDirty` laten staan en de koppeling behouden. — B
128. **CSV: een datum in een onleesbare vorm wordt stil "vandaag".** `csvDateOrToday` valt terug op
    `localTodayIso()` (`importDates.ts:71-74`, gebruikt door `csvReader.ts:135`). De Help noemt alleen de drie
    geldige vormen. Of er elders een melding voor komt, is niet nagegaan. Niet nagespeeld. — S

162. **Desktop (Linux/macOS): Opslaan overschrijft een alleen-lezen projectbestand als de map schrijfbaar
    is.** `replaceUserFile` (`atomicWrite.ts`) schrijft een halffabricaat met de rechten van het origineel
    (0444) en hernoemt het over het doel; op POSIX mag dat. Het bestand krijgt de nieuwe inhoud en blijft
    0444. Een editor als vim weigert hier zonder `!`. Gemeten met het echte bestandssysteem in
    `check-save-failure-status.ts` §1R (MEETING-regel 1R-d). Is de map ook alleen-lezen, of Windows met het
    kenmerk alleen-lezen, dan faalt opslaan wel netjes (zelfde check, §1 en §2). Voorstel: bij een doel zonder
    schrijfbit eerst vragen of melden. Een besluit voor de eigenaar. — B

261. **Recente bestanden in een sandbox-iframe zonder `allow-same-origin` tonen hoogstens het laatst geopende
    bestand, en na herladen niets.** Gezien bij #582. `src/services/fileAccess/recentFiles.ts` gebruikt de
    stille `idb*`-helpers: `loadRecents` leest daar altijd een lege lijst, dus `addRecent` geeft alleen de nieuwe
    regel terug. Geen melding. Alleen in de code nagelopen, niet in de app nagespeeld. Voorstel: in die omgeving
    de lijst in het geheugen houden, of Recent daar verbergen (de site heeft een eigen bestandslijst). — S

256. **Een kale start op een letterlijke kalender schuift in de ruwe IFC-rondgang naar 07:00.** Kalender
     09:00–17:00 met letterlijke tijden. Een planningsstart zonder tijd wordt in de ruwe route
     `readIFC → writeIFC → readIFC` 07:00, terwijl de laadgrens er 09:00 van maakt. Via de echte laadroute
     van de app gaat het goed. Locatie: `minuteModelWrite.ts:90` (`literalEndOf` laat een kale start
     ongemoeid). Richting: maak de invoervoorwaarde van de ruwe writer expliciet (alleen genormaliseerde
     payloads), of normaliseer ook kale planningsstarts met hun veldregel. Gevonden in review #581 r2
     (VERVOLG). Het MSPDI-deel (de ruwe export schreef 08:00) is opgelost in F5a-2: `mspdiWriter.ts` geeft
     zo'n start het begin van de werkdag (`check-uren-f5a2-adapters.ts` (9)). Het IFC-deel staat nog open. — B

290. **Een OPS-tekstveld in MSPDI kan langer worden dan 255 tekens.** De records van F5a-2
     (`OPS_DayMeasureLags`, `OPS_DayMeasureDurations`, `OPS_ExactMinutes`) staan in de MS Project-velden
     Text26–Text28 (`mspdiWriter.ts`, `OPS_DAY_MEASURE_*_FIELD_ID`). Een opvolger met veel lags in dagen met een
     breuk krijgt één JSON-tekst met een record per relatie (ongeveer 15–25 tekens per record). MS Project
     beperkt een tekstveld tot 255 tekens. Wat MS Project bij eigen opslaan met een langere waarde doet
     (afkappen, weigeren), is niet getoetst: geen MS Project op deze machine. Een afgekapte JSON leest OPS
     als geen record, dus als urenmaat met dezelfde lengte. Gevonden bij F5a-2.
     Concreter (aanval na #600, GPT-6.1-Sol): op een 8-uurskalender met per voorganger een FS-lag van 0,5 d
     heeft Text26 bij 14 voorgangers 244 tekens, bij 15 262 en bij 16 280. De writer schrijft de hele JSON
     zonder lengtegrens (`mspdiWriter.ts:669`, `xmlDayMeasure.ts:160-162`). Afgekapt op 255 tekens is de
     JSON ongeldig en komen alle 15 relaties terug als 240 minuten (gesimuleerd, logregel in
     `/tmp/aanval/a06-controles-voorbeeld.log`; het bestand `/tmp/aanval/a06-afgekapt-255.xml` is het geval met
     16 voorgangers; niet bewezen dat MS Project zelf afkapt). Richting: controleer de
     veldlengte vóór het schrijven en maak het maatverlies expliciet; toets met echt opslaan in MS Project.
     Sinds #658 kan een record een ongeronde dagwaarde dragen (`recordDayValue`, `dayMeasureIo.ts:83`); dat maakt
     Text26 sneller te lang: acht voorgangers met FS +5/6 d op 465 min per dag geven 257 tekens (177 op
     `9a636ec69`), acht keer −1/6 d 273 tekens. Gesimuleerd afkappen maakt alle acht records ongeldig; de lezer
     valt terug op acht lags van 388 minuten. — S

291. **P6 XML rondt begin en einde van een dagkalender met één blok af op het hele uur.** Een dagkalender
     07:30–15:30 (8 u, één blok) komt na `writeP6XML → readP6XML` terug als 07:00–15:00. MSPDI houdt
     07:30–15:30. Locatie: `p6xmlReader.ts:273-274` (`parseP6StandardWorkWeek`, `Math.floor` op de uren).
     Een dagkalender met pauze (twee blokken) uit een OPS-bestand leest sinds F5a-2 wel op de minuut
     (`registerP6Bands`). Nagespeeld met een probe bij F5a-2. Richting: begin en einde op de minuut, zoals
     `applyCalendarBody` in de MSPDI-lezer. — B

295. **De IFC-lezer neemt een dagenrecord over na een kalenderwissel.** `ifcReader.ts:1590` accepteert het
     duurrecord `DayMeasureDurations` alleen als de slotminuten nog overeenkomen; bij de rest gebeurt
     hetzelfde. Wijzigt een ander programma alleen de kalendertoewijzing naar een aanwezige kalender van 10 u,
     dan komen 2,5 d en 1,5 d terug, en wordt 20 u / 12 u bij opnieuw opslaan 25 u / 15 u. Dezelfde fout zat in
     MSPDI en P6 XML en is daar in #585 gerepareerd (review r1, punt 2). Ook op basis `a6f9e2b1b`, dus hij
     hoort bij F3c. Richting: controleer de huidige kalender en het duurtype voordat een dagenrecord terugkomt,
     zoals `dayRecordFits`/`contextLost` in `xmlDayMeasure.ts`; anders de urenmaat voor duur en rest.
     Nagespeeld door de reviewer van #585 r2 (Sol, VERVOLG). — B

296. **De MSPDI-export meldt in de console dat de lagkalender wegvalt, terwijl OPS hem bewaart.**
     `writeMSPDI` (`src/services/msproject/mspdiWriter.ts`) schrijft een eigen keuze voor de lagkalender in het
     OPS-veld `OPS_LagCalendar`, en zet bij een andere keuze dan `predecessor` toch "scheduling-opties lagCalendar
     niet native uitdrukbaar — weggelaten" in de console. Bij heropenen in OPS komt de keuze terug. Gezien door de
     reviewer van #585 r2 (VERVOLG). — B

300. **Een oude OPS-export die daarna van vorm veranderde, leest als vreemd bestand.** OPS v2026.6.0 tot en met
     v2026.8.1 schreef nog geen OPS-markering. De lezer herkent zo'n MSPDI- of P6 XML-export aan de vorm van die
     writers (`isLegacyOpsMspdi`, `mspdiReader.ts`; `isLegacyOpsP6Xml`, `p6xmlReader.ts`), en leest 08:00 dan als
     anker. Wijkt de vorm op één punt af, dan geldt de regel voor een vreemd bestand: 08:00 is een echte tijd.
     Voorbeeld: een export van v2026.8.1 met een voltooide taak van 1–2 juni, waar een ander programma
     `<SaveVersion>` aan toevoegde of de elementen in een andere volgorde zette: het werkelijke einde blijft
     2 juni 08:00, niet 16:00 (`check-uren-f5b-adapters.ts` (12)). Slaat MS Project zo'n export op, dan toont MS
     Project zelf ook 08:00. De uitvoer van alle vijf oude writers past op de vingerafdruk; geen van de 184
     vreemde XML-bestanden van het corpus past erop (43 MSPDI-bestanden zonder `<SaveVersion>` vallen op de kop
     af). Gevonden in F5b; ingeperkt in fixronde 1 van #591. — S

301. **De `.mpp`-lezer leest geen OPS-markering.** `mppReader.ts` leest geen eigen tekstvelden (Text24–Text30),
     dus geen duureenheid en geen maatrecord (T21). In het corpus draagt geen van de 661 `.mpp`-bestanden een
     OPS-veld (`OPS_MPP_CORPUS`, gezocht in F5b). Een OPS-MSPDI die in MS Project als `.mpp` is opgeslagen, komt
     daardoor volledig in de urenmaat terug: een dagenmaat-taak van 2,5 d wordt 20 u. Niet getoetst met MS
     Project (niet op deze machine). Richting: de eigen tekstvelden van `TBkndTask` lezen, met dezelfde
     definitieregel als MSPDI. Gevonden in F5b. — S

302. **Projectdatums gaan naar MSPDI en P6 XML met het anker 08:00.** `<StartDate>`, `<FinishDate>`,
     `<StatusDate>` (`mspdiWriter.ts`) en `<PlannedStartDate>`, `<MustFinishByDate>`, `<DataDate>`
     (`p6xmlWriter.ts:789`) krijgen voor een datum zonder tijd `T08:00:00` (`toXmlDateTime`). Gezien met een
     probe: projecteinde 31 december ⇒ `MustFinishByDate 2026-12-31T08:00:00`. P6 leest dat vermoedelijk als
     "klaar vóór 08:00", een werkdag te vroeg (VERMOED, niet getoetst in P6). Binnen OPS is het een anker
     (`statusDateFromXml`); projectdatums blijven zoals ingevoerd (spec §3.6). Richting: een einde-achtige
     projectdatum het einde van de werkdag geven, met een eigen OPS-markering zodat de leesregel gelijk blijft.
     Gevonden in F5b. — S

303. **Een kalenderuitzondering in MSPDI en P6 XML krijgt op begin én einde 08:00.** `mspdiWriter.ts:260-273`
     schrijft `<FromDate>…T08:00:00</FromDate>` en `<ToDate>…T08:00:00</ToDate>`; P6 XML schrijft
     `<HolidayOrException><Date>…T08:00:00`. Gezien met een probe (feestdag 25–26 mei). MS Project schrijft zelf
     `00:00:00` en `23:59:00`. Of MS Project de laatste dag van de uitzondering dan als werkdag leest, is niet
     getoetst (VERMOED). Gevonden in F5b. — S

304. **De lijst `OPS_LiteralCalendars` kan in MSPDI langer worden dan 255 tekens.** Zelfde grens als 290: het
     veld staat in Text24 (`OPS_LITERAL_CALENDARS_FIELD_ID`, `mspdiWriter.ts`). Een JSON-lijst van ongeveer 60
     kalendernummers past nog. Een afgekapte lijst is ongeldig; de lezer valt dan terug op het tijdsignaal
     (`check-uren-f5b-adapters.ts` (10)): de tijden blijven goed, maar elke kalender met een einde ≠ 08:00 wordt
     een urenkalender. Gevonden in F5b. — S

305. **Een automatische mijlpaal op het dageinde maakt zijn kalender in een MSPDI- of P6-export nog letterlijk.**
     `literalAutomaticMilestones` (`minuteModelWrite.ts:56`) bestond omdat MSPDI geen AtDayEnd-hint heeft en het
     moment anders verloren ging. Sinds F5b draagt de export het echte moment (16:00), dus de optie is voor
     verliesvrijheid niet meer nodig; hij laat de kalender na heropenen wel een urenkalender worden. Bewust
     gelaten in F5b, zodat de promotie gelijk blijft aan F5a. Richting: de optie weghalen, met `measure:profiles`
     (T11). Gevonden in F5b. — S

306. **De promotieregel van spec §3.10 is niet gebouwd.** De spec zegt: "Een lezer maakt alleen nog een
     urenkalender als de kalender per dag verschilt of eigen werkblokken heeft; anders blijft hij scalair (§3.1)."
     MSPDI (`mspdiReader.ts:420`), P6 XML (`p6xmlReader.ts:989`), XER (`xerReader.ts:678`) en `.mpp`
     (`mppReader.ts:694`) promoveren nog op een tijdsignaal: een tijd die niet het anker is (in XER elke tijd), of
     een duur die geen hele werkdag is. Ook F5a bouwde dit niet. Een wijziging raakt de
     P6-conventies die op `isHourModeCalendar` letten (T11) en vraagt `measure:profiles`. Gelezen in de code
     (F5b). — B

308. **In een OPS-export zonder lijst beslist de kalender of 08:00 een anker is.** Zo schreven de writers van
     v2026.6.0 tot en met F5a: per kalender een moment of een datum zonder tijd (`XmlTimeRule`,
     `xmlInterchange.ts`). Twee gevallen lezen daardoor anders dan de bron bedoelde, net als vóór F5b:
     (a) op een urenkalender leest een datum zonder tijd als 08:00. Voorbeeld: een kale beperking "start niet
     eerder dan 3 juni" op een kalender van 07:00 tot 15:00 komt terug als 3 juni 08:00, niet 07:00. Een
     planningsveld heeft dit niet: daar schreef de writer het moment (MSPDI in F5a), of de berekende datums waren
     momenten (v2026.10.0);
     (b) een letterlijke kalender zonder tijdsignaal leest scalair. Voorbeeld: een export van F5a met alleen
     een urenmijlpaal om 08:00 op een kalender van 07:00 tot 15:00: de mijlpaal wordt een datum en na laden
     07:00. Een export sinds F5b heeft geen van beide (echte tijden en `OPS_LiteralCalendars`). Gelezen in de
     code; (a) en (b) niet nagespeeld met een echte oude writer. Gevonden in fixronde 1 van #591. — S

335. **Een P6 XML- of MSPDI-export uit het minutenmodel komt terug met een urenkalender.** Gemeten met
     `03-kantoorgebouw-zuidas.ifc`, het oude en het opnieuw gegenereerde bestand: openen in de store,
     `writeP6XML`/`writeMSPDI` met de store-stand, terug inlezen. De projectkalender heeft dan `workTime` met twee
     blokken per werkdag (07:00–12:00 en 13:00–16:00). Op `main` bleef dat een dagkalender zonder `workTime`
     (de dagbestand-discriminator in `check-adapters-hours.ts`). Oorzaak: in de store is elke datum een moment
     (07:00, 16:00), en dat is tijdsignaal (c) van de importdiscriminator (`subdayIo.ts:14-22`). De taken blijven
     dagenmaat en het bladschema blijft gelijk; alleen de vorm van de kalender verandert. De check leest sinds
     PR #600 het oude bestand uit `tests/planning/fixtures/minute-model-examples-f0/` en ziet dit dus niet. Of dit
     een fout is, is niet beoordeeld. Gevonden bij het opnieuw genereren van de voorbeelden. Na F5b (#591) is
     de uitkomst gelijk, maar de oorzaak anders: de export noemt de projectkalender zelf in
     `OPS_LiteralCalendars` (MSPDI Text24 `[1]`), en de lezer maakt een kalender uit die lijst een urenkalender.
     Het tijdsignaal telt in zo'n export niet meer; de vroegere 275 is in #591 opgelost. Gemeten met een probe
     bij het bijwerken van #591 met main. — B

337. **De urentaken in De Vaart duren 5 werkdagen in plaats van 4 tot 8 uur.** `scripts/showcase-groot.ts:160-171`
     geeft vlechtwerk en stort per toren `durMinutes` (480, 360, 480, 240) op de uurkalender. `gen-core.ts:193` zet
     alleen `time.durationMinutes`; de taak blijft dagenmaat met de standaardduur 5 (`dur ?? 5`). Gemeten met een
     script in het oude bestand (`tests/planning/fixtures/minute-model-examples-f0/`) en in het nieuwe:
     *Rebar fixing, basement floor — Tower A* loopt van 13 mei 07:00 tot 20 mei 15:00 (5 werkdagen). De belofte
     "sub-dag, zichtbaar aan een balk die niet op een hele dag valt" (`showcase-groot.ts:159-160`) klopt dus niet.
     Richting: `durationUnit: 'hours'` zetten als `durMinutes` er is; dat verschuift wel de hele planning van
     De Vaart en de getallen in de gidsen. Gevonden bij het opnieuw genereren van de voorbeelden (PR #600). — B

382. **MSPDI en MPP zonder `ActualFinish` maar op 100 % met een rest komen binnen als lopend.** Sinds #663 geldt
     "geen werkelijk einde en rest > 0" als teken voor lopend op 100 % (`src/services/msproject/mspdiReader.ts:643`,
     `src/services/mpp/mppReader.ts:857`). Een bron met 100 %, geen `ActualFinish` en één minuut rest wordt
     `STARTED` met 100 % en een leeg werkelijk einde, ook na F5. Bedoelde de exporteur voltooid, dan ziet de
     planner een lopende taak. Microsoft zet bij 100 % zelf een `ActualFinish`; een echte bronfixture met dit
     geval ontbreekt. De tegenproef klopt: 99,6 % wordt bij de eigen MSPDI-export 100 % en blijft met twaalf
     minuten rest terecht lopend. Voorstel: alleen met een echte bronfixture aanpassen, eventueel met een
     importmelding; geen drempel die echte rest wist. Gevonden in review ronde 3 van #663 (GPT-6.1-Sol). — S

372. **Een kalendertijdtaak met een breuk in dagen verliest bij heropenen uit MSPDI een minuut.** ELAPSEDTIME-taak
     5/6 ed vanaf 1 juni 2026 07:00: vóór export eindigt ze 2 juni 03:00, na heropenen en doorrekenen 02:59. Het
     record houdt zes decimalen, omdat 5/6 en 0,833333 allebei afgerond 1200 minuten geven; de solver telt
     daarna de onafgeronde klokminuten op en de formatter snijdt de seconden af
     (`src/services/xmlDayMeasure.ts:82`, `src/engine/scheduler/duration.ts:182`, `:188`,
     `src/utils/dateUtils.ts:119`). Ook gezien met werkkalenders van 465 en 525 minuten; al zo op `9a636ec69`.
     Voorstel: de afgesproken minuutgrens respecteren bij het omzetten naar klokminuten. Gevonden in de review
     van de fix voor aanval a06 (GPT-6.1-Sol). — B

375. **Een XLSX-cel met alleen een tijdopmaak verliest het onderscheid tussen een moment en een datum.**
     `src/services/xlsx/readXlsxSheet.ts:251` en `:400`, `src/services/progressImport/parseProgressXlsx.ts:65`.
     Voorbeeld: in een aangeleverd voortgangsblad staat het werkelijke einde als serieel getal 46175 met de
     opmaak `hh:mm:ss` of ingebouwd 21. De lezer maakt er de kale datum 2 juni van; toepassen op de
     24-uurskalender geeft 3 juni 00:00 in plaats van 2 juni 00:00. Een opmaak met alleen een tijd verbergt de
     datum, dus #659 laat hier bewust de datumlezing staan. Stond al zo op main; de OPS-schrijver maakt zo'n
     opmaak zelf niet (`writeProgressXlsx.ts:277–280`). Alleen `12:00` intypen geeft 0,5 en wordt zichtbaar
     geweigerd; een volledig datum-tijdgetal onder een tijdopmaak wordt stil geaccepteerd. Voorstel: deze grens
     apart behandelen, bijvoorbeeld zichtbaar weigeren of melden. Gevonden in review r2 van #659
     (GPT-6.1-Sol). — B

468. **De MSPDI-export zet `MaterialLabel` en `StandardRate` op de verkeerde plek in `<Resource>`.**
     `src/services/msproject/mspdiWriter.ts` (resourcelus): het schema van Microsoft wil `MaterialLabel` vóór
     `MaxUnits` en `StandardRate` vóór `CalendarUID`; de writer schrijft ze erna. Stond al zo op main. Een
     strenge XML-lezer kan het bestand weigeren. Voorstel: de twee schrijfregels verplaatsen. Gevonden in review
     r1 van #728 (GPT-6.1-Sol), tegen de schemavolgorde vergeleken. — B

469. **Een urentaak in kalendertijd met alleen een rest in dagen exporteert een andere rest dan de motor
     rekent.** `src/services/msproject/mspdiWriter.ts` (`writtenRemaining`): zonder `remainingMinutes` telt de
     writer `remainingTime` in de werktijd per dag van de taakkalender. De motor (`CPMSolver.progressWork`,
     tak `elapsed`) negeert `remainingTime` bij een urentaak en rekent de rest uit de voortgang. Een urentaak
     draagt normaal `remainingMinutes`, dus dit raakt alleen data van buiten de app. Gezien bij #555 in de code;
     niet nagespeeld. — S

470. **In de stappeneditor van een resource kun je geen capaciteit 0 typen.** `ResourcePanel.tsx` (stapveld)
     gebruikt de strikt positieve `UnitsInput` (`UnitsInput.tsx`): `0` geeft geen waarde. Een stap naar 0 uit
     XER of MS Project XML (niet beschikbaar) blijft staan, maar een planner kan een stap niet zelf op 0 zetten.
     MCP accepteert 0 sinds #728. Stond al zo op main. Voorstel: alleen het capaciteitsveld van een stap 0 laten
     accepteren; de vlakke capaciteit en toewijzingseenheden blijven groter dan 0. Gevonden in review r3 van
     #728 (GPT-6.1-Sol), in de broncode; geen browserhandeling. — B

471. **De MSPDI-lezer leest overlappende beschikbaarheidsperiodes en een echte grens op 2049-12-31 niet goed.**
     `src/services/msproject/mspdiAvailability.ts` (`availabilityFromPeriods`). (a) Een korte periode binnen een
     langere (bijv. 1–30 nov capaciteit 1, 2–6 nov capaciteit 2) houdt na 6 november capaciteit 2. MS Project
     weigert overlappende periodes zelf, dus een gewoon bestand bevat ze niet. (b) Eén periode die precies op
     2049-12-31 eindigt, telt als open einde (NA). Op de datum alleen is dat niet van een echte grens te
     onderscheiden; met een latere periode erna telt het wel als grens. Een export van OPS zelf heeft beide
     gevallen niet. Voorstel: overlap weigeren of per dag de laatste periode laten winnen; voor (b) de volledige
     tijd van NA vergelijken (MPXJ `LocalDateTimeHelper`): de lezer knipt de tijd nu af, dus een einde op
     2049-12-31T23:58:00 (voor MPXJ een echte grens) telt ook als open. Gevonden in review r4 en r5 van #728
     (GPT-6.1-Sol), met een proefscript. — B

472. **Een ongeldige beschikbaarheidsperiode in MSPDI kan het open einde van een geldige periode sluiten.**
     `src/services/msproject/mspdiAvailability.ts` (`availabilityFromPeriods`): `lastFrom` telt alle rijen, ook
     die de filter daarna weggooit. Voorbeeld: `1984-01-01 → 2049-12-31` met capaciteit 1 plus een ongeldige rij
     `2050-01-03 → 2048-01-01` geeft capaciteit 0 vanaf 2050-01-01 in plaats van 1. Alleen bij ongeldige invoer
     van buiten. Voorstel: `lastFrom` alleen over de geaccepteerde rijen berekenen. Gevonden in review r5 van
     #728 (GPT-6.1-Sol), met een proefscript. — B

480. **Een paar zeldzamere exportweglatingen staan nog alleen in de console, niet in de verliesenvelope.**
     `src/services/xerExportLoss.ts` (`categoriesFor`) kent sinds #727 notities, datumconstraints die het doelformaat niet schrijft,
     handmatige planning en hammock-taken ook voor een native project. Nog niet: een soft MSO/MFO die MSPDI als
     SNET/FNET schrijft (`mspdiWriter.ts`, `softLossCount`), `levelingDelayMinutes` (MSPDI) en resume/stop (MSPDI).
     Voor P6 XML telt de exportmelding de nivelleervertraging en de kalendertijd wel
     (`levelingDelays`, `elapsedDurations` in `p6XmlExportNotice.ts`, ADR 0367). Gelezen in de writers, niet
     nagespeeld. Voorstel: per geval een categorie en een capability in dezelfde matrix. — S

482. **De exportverliestest bewaakt een primaire constraint op een P6-verzameltaak niet apart.**
     `tests/planning/check-xer-export-loss.ts` (scenario "Native verzameltaak met constraints") geeft de
     verzameltaak een primaire én een secundaire constraint. Een fout die alleen de primaire mist (in
     `hasConstraintLoss`, tak `activities`, alleen `constraint2` controleren) blijft zo groen. Voorstel: in
     hetzelfde scenario ook een verzameltaak met alleen SNET of ALAP, met waarschuwing én teruggelezen verlies.
     Gevonden in review ronde 3 van #727 (GPT-6.1-Sol), met een mutatie nagespeeld. — B

483. **Na een export kunnen de exportmeldingen de verliesmelding verdringen.** `exportAs` in
     `src/state/slices/fileSlice.ts` zet de verliesmelding (algemeen of XER) eerst en daarna de meldingen voor
     onderbrekingen, ingekorte P6-namen en vervangen XML-tekens; de UI toont er hoogstens drie
     (`uiSlice.ts`). Een P6-export met een notitie, een onderbreking zonder urenverdeling en een te lange naam
     die op een emoji wordt ingekort, geeft vier meldingen: de verliesmelding met *Lees meer* verdwijnt. De
     informatie blijft in `warnings`. Voorstel: bundel de exportmeldingen als detailregels in één melding.
     Gevonden in review ronde 4 van #727 (GPT-6.1-Sol), nagespeeld. Sinds #728 kan ook de melding over een
     kritiek-drempel in uren erbij komen (eigen project met urendrempel, notitie, onderbreking en vervangen
     teken: de algemene verliesmelding valt weg; review r6 van #728, nagespeeld). — B
463. **Het P6 Project-ID van een XER-export kan botsen.** Zonder eigen projectcode maakt de XER-schrijver het
     Project-ID uit de projectnaam (`src/services/xer/xerWriter.ts`, `projectCode`), afgekapt op 40 tekens
     (`P6_ID_MAX_LENGTH`). Twee projecten met dezelfde naam, of met namen die pas na teken 40 verschillen,
     krijgen dan hetzelfde ID. Wat P6 bij het importeren met zo'n bestaand ID doet, is niet getoetst.
     Voorstel: in P6 nagaan of het een bestaand project vervangt, en dan het ID uniek maken of melden. Uit de
     review van PR #393 (punt F, VERVOLG). — S
464. **De XER-export schrijft geen `restart_date` en `reend_date`.** De TASK-tabel
     (`src/services/xer/xerWriter.ts`, `TASK_COLUMNS`) heeft geen vroege start en geen vroeg einde van de
     restduur. Welke datums P6 toont vóór de eerste herberekening in P6, is daardoor niet onderbouwd. Voorstel:
     een export in P6 openen zonder herberekenen en de getoonde datums vergelijken met OPS. Uit de review van
     PR #393 (punt 9, VERVOLG). — S
465. **Een XER in UTF-8 zonder BOM is niet bewezen veilig voor P6.** Past een teken niet in Windows-1252, dan
     schrijft de XER-schrijver UTF-8 zonder BOM (`src/services/xer/xerWriter.ts`, kopcommentaar). Dat de eigen
     lezer dit bestand leest, is getoetst (`check-xer-writer.ts`, V10–V11); dat P6 het zonder verminkte tekens
     importeert, niet. Voorstel: een export met bijvoorbeeld `Ł` in P6 importeren en de naam nakijken. Uit de
     review van PR #393 (punt 10, VERVOLG). — S
475. **Het advies "Kies Primavera P6" verschijnt ook als het project al met Primavera P6 rekent.** De verliesregel
     *Rekenregels* (`schedulingRules`, `xerWriter.ts`, `schedulingRulesDiffer`) meldt ook afwijkende projectopties,
     niet alleen een ander profiel. Nagespeeld met De Akkers: profiel Primavera P6 met de P6-standaardopties geeft
     geen hint bij de XER-keuze (`exportProfileAdvice.ts`), maar de export meldt *Rekenregels* door de 24 voltooide taken
     zonder het bronsignaal `p6CompletedLateFromRemainingWindow`. De regel raadt dan P6 aan; opnieuw P6 kiezen helpt
     niet. Richting: bij alleen afwijkende projectopties een eigen, gerichte regel zonder profieladvies. Review PR #393
     ronde 8 (VERVOLG). — B
476. **Een eigen profiel met de naam "Primavera P6" krijgt zichzelf aangeraden.** De hint bij de XER-keuze
     (`exportProfileAdvice.ts`) kijkt naar het profiel (ingebouwd P6, ongewijzigd), niet naar een rekenverschil. Een eigen
     kopie van P6 zonder afwijkingen met de naam *Primavera P6* toont "Je project rekent nu met het Primavera P6-profiel.
     We raden aan om het Primavera P6-profiel te gebruiken …"; de export meldt dan geen *Rekenregels*. Richting: noem in de hint het ingebouwde profiel
     ("het ingebouwde profiel Primavera P6"), of toon hem alleen als de conventies afwijken van P6. Review PR #393
     ronde 8 (VERVOLG). — B

801. **Een groot IFC-bestand openen kost op de vaste 10.000-takenfixture circa 3,7 seconden.** De
     bestaande `measure:large-plans`-route meet op bron `6386f95e6`, GitHub `ubuntu-22.04`, AMD EPYC
     7763, Node 22.23.4 en Chromium 151.0.7922.34 vanaf de echte bestandskeuze tot de Gantt klaar is:
     3.660,1 ms mediaan (3.635,9–3.668,4 ms, drie herhalingen). Geen vergelijking met de historische
     kantoor-pc-nulmeting: het betreft een andere runner en een nieuwere bron. Voorstel: deze
     gebruikersroute eerst uitsplitsen in lezen, importnormalisatie, store en eerste tekening.
     Ruwe gegevens en [run 41447162487](https://github.com/OpenAEC-Foundation/open-planner-studio/actions/runs/41447162487)
     staan bij `docs/superpowers/evidence/2026-11-02-snelheid.md`. — B

830. **Een MSPDI-relatie naar een taak in een ander project valt bij openen stil weg.** MS Project schrijft zo'n
     relatie als `<PredecessorLink>` met `<CrossProject>1</CrossProject>` en `<CrossProjectName>` (pad + `\` +
     taaknummer in het andere project); de externe taak zelf staat niet als `<Task>` in het bestand (MPXJ
     `MSPDIWriter.writePredecessor`: "We'll just replicate what MS Project writes"). `readMSPDI` vindt de
     voorganger-UID dan niet en slaat de link over (`mspdiReader.ts`, resolutie van `pendingLinks`); de
     openingsmelding telt niets. Na opslaan of een MSPDI-export is de relatie weg. Nagespeeld met een probe: twee
     taken en één CrossProject-link geven 0 relaties, 0 externe koppelingen en geen importverslag. Een UID die
     samenvalt met een eigen taak gaf een verkeerde interne relatie; dat is in #792 opgelost
     (`check-mspdi-cross-project.ts`). Voorstel: lees de link in als externe relatie; daarvoor is eerst een besluit
     nodig over een koppeling zonder anker en zonder project-id (de dialoog en het klembord eisen beide nu). Zie
     voorstel 3 in #792. — B

831. **Een externe relatie zonder anker kan niet door het klembordformaat van de relatiecel.** `parsePayload` in
     `src/engine/taskGrid/relationFormat.ts` eist een geldig ISO-anker; `formatExternalRelationClipboard` schrijft
     een leeg anker wel weg. Nagespeeld met een probe: een koppeling met `anchorDate: ''` geeft bij teruglezen
     `invalidExternalPayload`. De app zelf maakt zo'n koppeling niet (de dialoog eist een anker); hij komt alleen
     uit een vreemd of met de hand bewerkt IFC-bestand (`storedExternalLinks` laat een leeg anker door, omdat
     het model "anker onbekend" kent). Of de relatiecel dan een bewerking weigert, is niet nagespeeld. Raakt ook
     voorstel 3 in #792 (MSPDI-links zonder anker). — B (klembord), S (relatiecel)
835. **VERVOLG: de fasetest van #792 dekt niet elke aanroeper die de externe relaties van een fase meekrijgt.**
     `tests/planning/check-external-summary.ts` roept alleen `solveProject`, `leafTasksForSolve`/`effectiveExternalLinks`
     en het logica-rapport aan. De nivelleerinvoer (`levelingInput` in `scheduleSlice.ts`), de voorvertoning van
     *Project verplaatsen* (`previewMoveProject` in `projectSlice.ts`), de bibliotheekverdeling (`distribute.ts`) en
     de benchmark (`runner.ts`) krijgen ook `leafTasksForSolve`. Een terugval naar een kale bladfilter op een van
     die plekken merkt de test niet op. Later: breid de test uit met een fase met een externe voorganger, via de
     store-acties nivelleren en *Project verplaatsen*. Uit de review van #792, ronde 1 (Sol). — S
837. **"Bron vernieuwen" vindt een taak in een MSPDI-bron nooit terug.** De MSPDI-lezer geeft elke taak bij elk
     inlezen een nieuw willekeurig id (`generateId('task')` in `mspdiReader.ts`), en het project ook. Een externe
     koppeling bewaart het taak-id van de keer dat je hem legde (`sourceRef.taskId`); bij het volgende inlezen
     bestaat dat id niet meer. De bron wordt wel gevonden (op het bestandspad), maar de koppeling krijgt
     *Bron ontbreekt* en het anker blijft staan. Gezien in een test bij #794: vier koppelingen naar een MSPDI-bron
     gaven `{ refreshed: 0, missing: 4 }`. Hetzelfde patroon staat in `mppReader.ts`, `p6xmlReader.ts` en
     `csvReader.ts` (niet nagespeeld). Een IFC-bron (id uit `OPS_TaskIdentity` of de GlobalId) en een XER-bron hebben
     er geen last van. Oplossing: een vast id per bron-UID, of in `linkMatchesSource`/`refreshExternalAnchors` ook
     op een bron-sleutel (UID, naam) matchen. — B (MSPDI), S (`.mpp`, P6 XML, CSV)
     Buiten scope sinds 2 november: alleen IFC van OPS. Het blijft een bekend punt, geen werk voor nu; het
     geparkeerde werk staat in draft-PR #796. Zie `docs/relaties-tussen-projecten.md`.

839. **VERVOLG: bestaande toegang tot een recent bestand komt na de update niet vanzelf terug.**
     `src-tauri/src/main.rs:84`, `src/state/slices/fileSlice.ts:1631`. Een recent bestand buiten de vaste
     rechten heeft na de update nog geen bewaarde toestemming: `persisted-scope` herstelt alleen eerder
     opgeslagen scopes. De gebruiker ziet "Bestand openen mislukt". Herstel kan via Bestand → Openen,
     door hetzelfde bestand opnieuw te kiezen. Voorstel: maak die herstelstap duidelijk in de melding
     of de gids. Verleen geen rechten op basis van de recente lijst. Uit de review van #798 door Sol
     (GPT-6.1-Sol, xhigh) op `fb6108fb4`; VERVOLG, geen BLOKKEERT. — B

840. **VERVOLG: kapotte items in Recent zijn niet met de hand te verwijderen.**
     `src/state/slices/fileSlice.ts:1633`, `src/components/backstage/Backstage.tsx:283`. Een verwijderd
     bestand blijft nu in Recent staan, en zowel Backstage als het lintmenu biedt alleen openen.
     Voorstel: voeg later een kleine verwijderactie toe; houd het item bij een tijdelijke leesfout.
     Uit de review van #798 door Sol (GPT-6.1-Sol, xhigh) op `fb6108fb4`; VERVOLG, geen BLOKKEERT. — B

860. **Zonder vervanger voor `localStorage` bewaart de tool geen instellingen bij de host.** De route van #818
     (`src/services/fileAccess/siteHostSettings.ts`) zet de waarden van `settings` in `localStorage` en leest ze
     daar weer. De SuperCloud heeft een vervanger in het geheugen, dus daar werkt het. Een host zonder die
     vervanger, in een sandbox zonder `allow-same-origin`, geeft een `SecurityError` bij elke toegang (zie de
     opaque-origin-test in `tests/browser/welcome-dialog.spec.ts`). Dan leest de tool niets en schrijft hij niets;
     hij meldt alleen dat de instellingen deze sessie niet bewaard worden.
     Voorstel: laat `readLocal`/`writeLocal` in dat geval een map in het geheugen gebruiken. — S

861. **Ingebed zonder `thema` kan het bewaarde thema van de host kort flitsen.** Het pre-paint-script
     (`public/theme-prepaint.js`) draait vóór de instellingen van de host er zijn (die komen async; `main.tsx`
     wacht er hoogstens 5 s op vóór hij de app laadt). Geeft de host `settings` met `ops-theme = light` maar
     geen `thema`, dan is de pagina tot de eerste weergave donker. Met `thema` op de host (de SuperCloud)
     gebeurt dit niet. — S

866. **Waarschuwingsiconen gebruiken `data:`-afbeeldingen; een CSP zonder `img-src data:` blokkeert ze.**
     `src/styles/globals.css:2592` en `:2603` zetten een `mask` met een `data:image/svg+xml`-URL. Het contract
     zegt alleen "de CSP laat alleen de eigen bundel toe". Laat de SuperCloud `data:` niet toe, dan verdwijnen
     die iconen en meldt de browser een CSP-schending. De werkplektest in `tests/browser/platform-build.spec.ts`
     staat `data:` bewust toe, omdat de echte CSP niet bekend is. Voorstel: de echte CSP navragen, of de
     iconen als bestand in de bundel zetten. — S

867. **PDF-rapporten hebben in de werkplek `'wasm-unsafe-eval'` nodig.** Het subsetten van lettertypen laadt
     `hb-subset.wasm` met `WebAssembly.instantiate` (`src/services/pdf/hbSubset.ts:58`). Een CSP met alleen
     `script-src 'self'` verbiedt dat in Chromium. Het contract noemt WASM in de bundel, maar niet de
     CSP-regel ervoor. Niet getest: de werkplektest maakt geen PDF. Voorstel: de echte CSP navragen; anders een
     terugval zonder subsetten. — S

869. **Exports als download werken niet in het frame uit de controle van het issue.** De controle gebruikt
     `sandbox="allow-scripts allow-modals"`, zonder `allow-downloads`. Exports (PDF, CSV, Excel) en Opslaan
     zonder host lopen via `<a download>`; Chromium blokkeert een download uit zo'n frame. De Calc-notitie noemt
     `allow-scripts allow-downloads allow-modals`, en het contract zegt dat de SuperCloud downloads opvangt.
     Niet getest. Voorstel: bij de SuperCloud navragen welk sandboxattribuut het echte frame heeft. — S

870. **Twee taalwissels van de host vlak na elkaar kunnen de app in de oude taal laten staan.**
     `src/hooks/useSiteHostPreferences.ts` (`applyPreferences`) en `setLocale` in `src/i18n/config.ts`.
     Nagespeeld in Chromium (review #827 ronde 5): de app start in het Duits. De host wisselt naar Frans,
     en het laden van de Franse vertaling duurt even. Intussen wisselt de host terug naar Duits; die wissel
     slaat de app over, want de taal is op dat moment nog Duits. Dan is het Frans geladen en zet `setLocale`
     de app op Frans. Uitkomst: de host zegt Duits, de app toont Frans. Een herhaald event met Duits herstelt
     het niet. De controle in `.then()` komt te laat: `setLocale` heeft de taal dan al gewijzigd. Voorstel:
     maak een oudere taalaanvraag ongeldig, en controleer na het laden en vóór `changeLanguage()` of de
     host nog dezelfde taal vraagt. — B

881. **VERVOLG: de devlink-uitzondering van de themamelding wordt buiten de echte meldingsroute getest.**
     `tests/planning/check-system-theme.ts:179` geeft de waarden zelf aan `hostThemeWinsNextStart`. Fixrichting: de
     devbundelproef in `check-dev-open-link.ts` uitbreiden (hostthema, echte `?theme=light`, gebruikerswissel via
     `applyTheme`, nul meldingen) en de twee injectieparameters van `hostThemeWinsNextStart` laten vallen. Uit de
     review van #835 (GPT-6.1-Sol, xhigh, ronde 1, BEVESTIGD, VERVOLG). — B

910. **VERVOLG: een nieuwe taalkeuze tijdens het toepassen van late hostinstellingen wordt niet bewaard.**
     `src/utils/settingsStore.ts:76` (via `src/components/settings/settingControls.tsx:19`) gooit elke schrijfactie
     van de gebruiker op een vastgehouden sleutel weg, ook een nieuwe keuze. Gemeten: het late antwoord bewaart Frans,
     de gebruiker kiest Duits terwijl de app nog toepast (`applying`); zichtbaar is Duits, lokaal en bij de host
     blijft het Frans. Alleen `ops-locale` heeft een lang venster: het duurt zo lang als de taaldownload, en die heeft
     geen tijdslimiet. Richting: de taalkeuze onbedienbaar maken tijdens het toepassen, of een nieuwe taalkeuze apart
     behandelen; geen algemene wachtrij, want die speelt ook oude timerwrites af. Uit de review van #833
     (GPT-6.1-Sol, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B

911. **VERVOLG: `heldWrites` op moduleniveau koppelt losse sync-instanties.**
     `src/services/fileAccess/siteHostSettings.ts:167` en `:595`: een tweede sync met een ander opslagobject blokkeert
     de `writeLocal` van de eerste. Twee echte iframes delen dit niet (elk heeft eigen modulegeheugen), en productie
     maakt één sync; alleen de tests maken er meer. Richting: één `held`-set per sync, en `writeLocal` vraagt
     `sync.writeHeld(key)` aan de echte singleton. Uit de review van #833 (GPT-6.1-Sol, xhigh, ronde 2, BEVESTIGD,
     VERVOLG). — B

872. **VERVOLG: de relatieve bouw (`--base ./`) wordt nergens als bundel gecontroleerd.** `scripts/build-platform.mjs`
     laat `./` sinds #828 toe, maar `tests/browser/platform-build.spec.ts` bouwt alleen met `/tools/planner/`;
     `tests/dev-server/build-platform-args.test.mjs` toetst alleen de argumenten. Of de bundel met `./` onder een
     subpad laadt (docs, voorbeelden, workers, `theme-prepaint.js`, het manifest), is niet getest. Voorstel: laat
     de spec in CI ook de relatieve variant bouwen en draai dezelfde server en scenario's erop. Gevonden in de
     review van #828. — B

1006. **IfcOpenShell 0.9 opent een bestand met `FILE_SCHEMA(('IFC4X3'))` niet.** De writer van v2026.9.0 en ouder
     schreef die kop. `ifcopenshell.open` (0.9.0.post1) weigert hem met "Unsupported schema"; met `IFC4X3_ADD2` in de
     kop opent hetzelfde bestand wel. Onze eigen lezer opent beide. Opent een gebruiker zo'n oud bestand, dan vraagt
     het eerste expliciete opslaan of het naar `IFC4X3_ADD2` gaat (#292, `ifcSchemaQuestion.ts`). Kiest de gebruiker
     "schema houden", dan blijft de kop `IFC4X3` en kan Bonsai of een IfcOpenShell-script het bestand niet openen. De uitleg
     bij `IFC_SCHEMAS` (`src/types/project.ts:515-520`) noemt juist samenvoegen met IfcOpenShell `MergeProjects` als
     reden voor die keuze. Nagespeeld in `scripts/proef/maak-corpus.py` (de bron van `oud-eigen-0.1-plus-model.ifc`
     opent daarom via een tijdelijke kopie met `IFC4X3_ADD2`). Niet nagegaan: andere pakketten dan IfcOpenShell.
     Richting: zeg bij de keuze "schema houden" voor `IFC4X3` dat IfcOpenShell en Bonsai die kop niet openen.
     Gevonden in #804 fase 0. — B

1012. **Niets toetst na de build dat de XER-lezer alleen op verzoek laadt.** `tests/planning/check-xer-chunk-boundary.ts`
     leest alleen de bron: een import uit `@/services/xer/` mag alleen met `await import(` in `formatRegistry.ts` en
     `src/services/ifc/ifcReadWithXer.ts`. De gebouwde importgrafiek toetst hij niet. De Ubuntu-build van `a11864e19`
     heeft wel een apart `xer-reader-BduM2EPR.js` (302 kB), maar geen check eist na de build dat de startbundel dat stuk
     alleen dynamisch laadt. Een statische import via een omweg (een andere module die de lezer opnieuw exporteert) of
     een wijziging in de Vite-instelling valt zo niet op. Richting: een gerichte controle van de gebouwde importrelaties
     in CI, bijvoorbeeld op `build.manifest` of de chunkgrafiek van Rollup: het XER-stuk staat niet in de statische
     imports van de ingang. Uit de review van #864 (GPT-6.1-Sol en GPT-6.1-Terra, xhigh, ronde 1, op `a11864e19`,
     BEVESTIGD, VERVOLG). — B

1015. Ctrl+S en Opslaan als naar een site-bestand lezen met de flag `ifcForeignContent` aan elke keer het hele bestand van
     de host (de doelcontrole van #864; de host geeft geen stroom, `src/services/fileAccess/index.ts:138`). AutoSave naar de
     site staat uit (besluit #309, `src/services/actualAutosave/fileAutoSave.ts:49-53`), dus er is geen volle download per
     AutoSave-ronde. Richting: een stroom van de host, of de uitkomst 'geen model' per document en doel onthouden tot de host
     een andere versie meldt (versie, etag); zet AutoSave naar de site ooit aan, dan is dat onthouden verplicht. Uit #864
     (fase 1a). — B

1016. **Zonder de flag ziet de modelweigering bij openen een complexe instantie niet.** `readEntity`
     (`src/services/ifc/ifcReader.ts:1029`) leest alleen `#id=TYPE(…);`; bij `#id=(A(…)B(…));` geeft hij -1 en slaat de
     regel over. De weigering op `ifcReader.ts:199` ziet dan geen `IfcProduct`. Gezien: `model-ifc4.ifc` met de vijf
     modelentiteiten in de vorm `#30=(IFCWALL(…));` opent met de flag uit zonder weigering, en opslaan schrijft alleen de
     planning. Met de flag aan geeft dezelfde invoer `ifcSource.foreign = true`, dus is het document daar beschermd; ook
     de doelcontrole (`targetModelScan.ts`) ziet zo'n bestand als model. Het risico is klein: in IFC2X3 TC1, IFC4 ADD2 TC1
     en IFC4X3 ADD2 is elk supertype `ONEOF` (geen `ANDOR`, geen meervoudige overerving), dus een geldig bestand schrijft
     elke instantie in de interne vorm; IfcOpenShell 0.8.4 en 0.9.0 lezen de externe vorm niet als `IfcWall`. Richting:
     de deeltypen van een complexe instantie meetellen in de weigering. Gevonden in #864 (fixronde 3). Sinds #870
     telt de weigering het deeltype mee zodra de grammatica van het hele bestand (`stepFileGrammar.ts`) de instantie
     leest, ook als het bestand daarna breekt. Het gat blijft alleen als het bestand vóór die instantie breekt. — B

1017. **VERVOLG: de doelcontrole leest een bestaande IFC zonder model helemaal, en de planner ziet in die tijd
     niets.** Met de flag `ifcForeignContent` leest `src/services/ifc/foreign/targetModelScan.ts` bij Opslaan als, een
     export en AutoSave naar een bestaand IFC het hele bestand als dat geen `IfcProduct`/`IfcTypeProduct` bevat (de
     route van `readIFC` sinds fixronde 4 van #864). CI-meting run 42735559587 (`ubuntu-24.04`), 300 MB zonder model:
     Node 1,0 s (stroom) / 1,1 s (`Blob`), Chromium 0,8 s, WebKit 1,3 s; met het model vooraan 8–13 ms (WebKit 0,6 s).
     Fixronde 3 (twee lezers) kostte hier nog 2,9–3,6 s. In die tijd toont de app geen voortgang: na het kiezen van het
     bestand in de dialoog gebeurt er tot ongeveer 1,3 s niets zichtbaars (afgeleid uit de code van `fileSlice.ts`,
     `webBackend.ts`, `tauriBackend.ts`: geen bezig-indicatie; niet in de browser nagegaan). Aanvaard voor 1a (wrakko,
     10 november 2026). Richting: een bezig-indicatie als de controle langer dan een korte tijd duurt. Uit #864
     (fase 1a). — S

1018. **De doelcontrole en `readIFC` zijn kwadratisch als veel entiteiten pas aan het einde van het bestand mislukken.**
     `parseSTEP` (`src/services/ifc/ifcReader.ts`) leest na een mislukte entiteit verder vanaf het teken na de `#`.
     Mislukt elke entiteit pas aan het einde (bijvoorbeeld `#1=A((#2=B((#3=C((…` zonder sluithaken), dan leest de lus het
     bestand per entiteit opnieuw. De doelcontrole (`src/services/ifc/foreign/targetModelScan.ts`) volgt die route sinds
     fixronde 4 bewust precies, en leest de bron dan per entiteit opnieuw (boven 16 MiB van schijf). Opslaan als, een
     export of AutoSave naar zo'n bestand wacht dan heel lang; openen ook. Gezien met een mutatie die elke entiteit open
     liet (de testhulp van `check-ifc-target-model-scan.ts` stopte na 10^8 stukken); niet gezien met een echt bestand.
     Richting: een werkgrens in beide; in de doelcontrole met de uitkomst 'model' (niet schrijven). Gevonden in #864
     (fixronde 4). — S

1020. **De writer schrijft stil `#0` bij een sleutel die hij niet kent.** `ref()` (`src/services/ifc/ifcWriter.ts:323`)
     geeft `#${idMap.get(key) || 0}`. Ontbreekt de sleutel, dan staat er een verwijzing naar `#0` in de uitvoer, zonder
     fout of melding. Gezien bij het lezen van de code (eigen zoektocht van fase 1b); geen geval bekend waarin het nu
     gebeurt. De merge-writer weigert zo'n verwijzing (`src/services/ifc/foreign/mergeWriter.ts`, stap 9); de gewone
     writer niet. Richting: een fout in `ref()` als de sleutel ontbreekt. Uit #867 (fase 1b). — S

1021. **VERVOLG: de merge-writer scant de bron bij elke merge opnieuw.** `writeIfcMerge`
     (`src/services/ifc/foreign/mergeWriter.ts:245`) doet `scanStep` en `classify` op `ifcSource.bytes`, want `ifcSource`
     bewaart alleen typed arrays en geen index. CI-meting run 42748742900 (`ubuntu-24.04`, Node 22), eigen planning plus
     model, zonder wijziging: 150 MB merge 3,6 s (piek 632 MB), 300 MB (299,5 MB) merge 6,7 s (piek 1168 MB); scanner en
     indeling samen kosten bij 300 MB 4,7 s (zelfde run, meting van de scanner). Na fixronde 2 (de leesverliestoets, O0):
     run 42768996301, 150 MB merge 6,8 s (piek 953 MB), 300 MB merge 13,0 s (piek 1673 MB). Na fixronde 3 (de bronwaarden
     van (b)): run 42777814137, 150 MB merge 6,1 s (piek 909 MB), 300 MB merge 12,3 s (piek 1774 MB). Een profiel van één merge van
     50 MB (lokaal, 3,2 s) geeft 1,6 s aan `scanStep` en `classify`, en ongeveer 0,45 s aan O0 (`pristineDomain` 0,11 s,
     een tweede `buildLines` 0,24 s, de vergelijking 0,09 s). Richting: de index van het openen bewaren of de klassen uit
     `ifcSource` hergebruiken, en alleen de stukken parsen die de merge leest. **Eis voor 1c** (wrakko, 10 november
     2026): 13 s en een piek van 1,7 GB bij 300 MB is te veel voor een tabblad in de browser; doel ongeveer het niveau van
     ronde 1 (merge 6,7 s, piek 1,2 GB bij 300 MB). Stand op 21 november 2026, na #1100 en #1103 (CI-run 44895156035, main
     `cbc998123`, het hele werk van de opslagworker): 300 MiB zonder wijziging 12,20 s met een piek van 1.866 MB, met
     wijziging 16,97 s en 2.239 MB; 150 MiB 6,31 s en 1.021 MB, met wijziging 9,18 s en 1.228 MB. De eis is dus nog
     niet gehaald; de bron wordt nog steeds opnieuw gescand. Uit #867 (fase 1b). — B

1022. **VERVOLG: met `ifcForeignContent` uit blijft de eerste owner history auteur en bedrijf bepalen.** De tekstroute
     leest dezelfde persoon en organisatie als main, ook als die eerste eigenaar van een ander programma is en het
     project of werkplan een andere eigenaar heeft. Dit blijft bewust gelijk volgens het besluit van Trias van
     13 november 2026; ook zonder flag repareren vraagt een afzonderlijk besluit.
     Fase 1c PR 5 repareert de bytes-route: aanwezige Author/Organization in OPS_ProjectSettings winnen (ook leeg),
     daarna de eigen eigenaar van IfcProject of werkplan, daarna de bestaande terugval. De acht council-bestanden
     `fix1-leeg-live`, `fix1-leeg-live-bl`, `r4-k2`, `r4-k3`, `r5-eigen-plus-bonsai-baseline`,
     `r5sol-gedeelde-calendar-pset`, `r6sol-twee-werkplannen` en `r7sol-twee-werkplannen-bronplek` bewaken twee echte
     Projectgegevens-bewerkingen met heropening en bytegelijke gedeelde C-keten. De oude onvoorwaardelijke
     weigering `projectgegevens` vervalt; de onafhankelijke uitvoer-/herleestoets blijft gelden. De extra
     flag-uit-pariteitsproef heeft een vaste verwachting uit main 4e01894d7 met een eerste OTHER-eigenaar.
     Uit #867, smal hersteld op de bytes-route in #804 fase 1c PR 5 (GPT-6.1-Sol via Codex). — B
1139. **VERVOLG (#804, opruimen): auteur en bedrijf uit `OPS_ProjectSettings` worden gelezen via alle property sets.**
     Sinds #921 doorloopt `extractProject` (`ifcReader.ts`) op de bytes-route alle `IFCPROPERTYSET`-entiteiten met de naam
     `OPS_ProjectSettings`; de oude plek in `extractStructure` volgde de gekoppelde sets via `propertySetRelations`, in
     relatievolgorde. Een losse set wordt nu dus ook gelezen, en bij meer sets kan de volgorde van toekennen anders
     zijn. Geen gewoon faalgeval vastgesteld. Richting: op de nieuwe plek de bestaande relatie-index gebruiken, zodat
     er één leesplek en één propertieslus is. Twee toelichtingen beschrijven nog de oude verdeling: bij
     `extractStructure` ("vier projectvelden") en in `ifcWriter.ts` bij het schrijven van die properties. Gevonden door
     de review van #921. — B
1023. **VERVOLG: zonder model veranderen de hulp-GlobalIds bij de eerste opslag na openen.** De gewone writer
     leidt de GlobalId van de resource-pset en haar `IfcRelDefinesByProperties` af van `res.id`
     (`pset_res_<id>` in `src/services/ifc/ifcWriter.ts`); de lezer leidt dat id af van de resource-GlobalId.
     Op `03-kantoorgebouw-zuidas.ifc` met verse ids veranderen daardoor 36 van de 426 hulp-GlobalIds
     (18 psets en 18 relaties); de volgende ronde is stabiel. In oude eigen bestanden vernieuwt de writer ook
     andere hulp-GlobalIds. Fase 1c PR 7 behoudt op de mergeroute de bron-GlobalId en het bron-`#id` van
     eenduidig gekoppelde P-hulpregels; dezelfde uitvoercontrole blijft beslissen en valt zo nodig terug op de
     kale writer-uitvoer. Dubbelzinnige/ongepaarde regels houden het bestaande gedrag. `ownAuxGuid` blijft
     nodig voor de vergelijking vóór deze stap en voor die terugval. De gewone writer en de route zonder
     model blijven ongewijzigd; daarvoor staat dit punt open. PR 7b vergelijkt bij nieuwe resources en
     bibliotheekkalenders hun interne ids alleen in de canon op IFC-objectidentiteit, zodat de eerste merge schrijft.
     Uit #867; bijgewerkt in #804 fase 1c PR 7/7b. — B

1025. **De lezer maakt van de kalender een uurkalender als een eigen taak niet op de werkdag past.** Proef:
     `tests/fixtures/ifc-foreign/council/r6sol-twee-werkplannen.ifc` plus een eigen taak van één dag van 07:00 tot 16:00
     (sectie 2a van `check-ifc-foreign-preserve.ts` vóór fixronde 2 van #867). De lezer leest de projectkalender dan als
     uurkalender met 9 uur per dag (`LiteralTimes`, `IsHourCalendar`); `HoursPerDay` 8 uit `OPS_Calendar` komt niet terug.
     Met de flag weigert de merge dat nu (`niet-gedragen`). Niet nagegaan: of dit de bedoelde omzetting naar het
     minutenmodel is, en wat de gewone writer zonder de flag schrijft. Uit #867 (fase 1b, fixronde 2). — S

1031. **De lezer leest een datum-tijd of tijd met tijdzone of seconden zonder melding anders.** `parseImportedInstant`
     (`src/services/importDates.ts:29`) laat een tijdzone en seconden weg, en `clockToMinutes`
     (`src/services/subdayIo.ts:65`) leest alleen uren en minuten aan het begin van de tekst. Ook op main: ja, voor de
     datum-tijd met een proef op `9ee06bb71` (de showcase, `ScheduleStart` van `#55`): `2027-03-01T07:00:00Z` en
     `2027-03-01T07:00:00+02:00` geven `2027-03-01T07:00`, terwijl een ander programma `Z` als UTC leest, een of twee uur
     anders; `2027-03-01T07:00:30` geeft `07:00` (de seconden vallen weg); `2027-03-01 07:00:00` (een spatie in plaats van
     `T`) geeft 00:00; en de korte vorm `20270301T070000` en een uur van één cijfer (`2027-03-01T7:00:00`) laten het openen
     stoppen met `Invalid time value` in plaats van een melding. Voor een tijd in een tijdblok (`IfcTimePeriod`) niet met een
     proef: in de showcase las de lezer de werktijd 7–16, wat er ook in het tijdblok stond (ook met een urentaak).
     `clockToMinutes` is op main gelijk aan deze branch (code gelezen). Alleen bestanden van een ander programma, op de
     uurbreuk na (hieronder). Met de flag weigert de merge zo'n waarde
     (`tijd-deels-gelezen`; fixronde 5 van #867, `check-ifc-foreign-strikt.ts`). Richting: bij openen de vorm toetsen en
     een ongeldige waarde melden; voor een tijdzone kiezen of de lezer haar omrekent of meldt. Een werktijd als uurbreuk
     (`'7.5:00:00'`) schreef OPS wel zelf, tot `32b6222de` (v2026.2.0 tot en met v2026.9.0). `clockToMinutes` leest die
     niet; `scalarHourFromClock` wel, als enige periode van het enige patroon. Daar laat de merge hem sinds fixronde 7 van
     #867 staan (`OLD_FRACTIONAL_CLOCK`); in een tweede periode weigert ze nog. Uit #867 (fase 1b, fixronde
     5; gesplitst uit 1030 in fixronde 5b, besluit van Trias van 10 november 2026). — B

1032. **VERVOLG: de merge weigert te vaak als de planner één feestdag of toewijzing wist.** Wist de planner één lid van
     een lijst (een feestdag van de kalender, een toewijzing van een taak), dan weigert de merge met `niet-eenduidig` als een
     ander lid van die lijst een waarde van een ander programma heeft, ook als die waarde veilig kon blijven staan.
     `unstableLists` in `src/services/ifc/foreign/lossCheck.ts` maakt dan elk gekoppeld lid onzeker: naam plus datum of
     positie is geen identiteit (fixronde 5 van #867, BLOKKEERT 3). Proef in `tests/planning/check-ifc-foreign-strikt.ts`
     op `tests/fixtures/ifc-foreign/eigen-plus-model.ifc`: met `'BEWAAR-21'` op Good Friday 2027 weigert "alleen Good
     Friday 2028 gewist"; met `'BEWAAR-DIT'` op toewijzing `#109` weigert "alleen #110 gewist". Dat is te streng, maar
     veilig ("bij twijfel weigeren"), en in het corpus geeft het geen extra weigering (telling van fixronde 5). Besluit van
     Trias (10 november 2026): zo laten. Richting: fase 2: koppelen op een echte identiteit. Uit #867 (fase 1b,
     fixronde 5b). — B

1101. **VERVOLG: een lege notitielijst `'[]'` in `OPS_TaskNotes` laat de merge weigeren.** De writer schrijft geen
     `OPS_TaskNotes` bij een lege lijst. Een stuk zonder tegenhanger is geen slot, dus (b) zet het niet terug:
     `niet-gedragen` ("ontbreekt in de uitvoer"). OPS schreef `'[]'` in geen enkele versie (sinds `1eb58ab9d`: "Afwezig/leeg
     ⇒ niets geschreven"); alleen de proeven `tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc` en
     `…-bij-toewijzing.ifc` hebben hem, met de hand gemaakt in review ronde 7 van #867. Gesplitst uit 1024 (de resources
     met 9 argumenten uit die knownbug zijn opgelost in #867, fixronde 7). Richting: een lege lijst lezen als "geen
     notities" en de pset dan als bronstuk laten staan, of de lege lijst schrijven. Uit #867 (fase 1b, fixronde 7). — B

1108. **Twee fixtures die geen gewone uitvoer van OPS zijn, blijven bewust geweigerd.** Onderzoek in #898:
     - `h7-kalender-oude-writer.ifc` is echte uitvoer van OPS `531940ac` (de naastliggende JSON noemt de
       writercommit). Opgelost: `sourceBandCalendarIds` gebruikt nu `workCalendarSlots`, ook bij de oude indeling
       met de werkweek in slot 5. Zonder bewerking en na hernoemen schrijft hij; heropenen via de app geeft dezelfde planning.
     - `ifc-arity-oude-writer-merged.ifc` is door IfcOpenShell MergeProjects 0.9.0 herschreven, geen uitvoer van OPS.
       `check-ifc-legacy-arity.ts` documenteert dat de oude PredefinedType en de verwijzingen in WorkingExceptionIds
       daar al veranderden. De werktijd heeft geen eenduidige tegenhanger; de merge blijft getypeerd weigeren.
     - `xer-archief-herschreven.ifc` is een met opzet beschadigde fixture (`check-xer-archive-fallback.ts`, kop en
       scenario D): `ByteChunkCount = 1` zonder chunk; manifest en selector staan er nog. De kop noemt OPS. De writers
       van OPS, oud en nieuw, schrijven de telling uit dezelfde verzameling als de chunks, en de gewone route bouwt die
       verzameling aaneengesloten op; gewone uitvoer van OPS heeft deze vorm dus niet (nagegaan door Terra, review ronde 2
       van #898). Welk programma of welke handeling zo'n bestand in het echt maakt, is niet vastgesteld. De lezer meldt
       de ontbrekende chunk en laat het archief weg; de merge weigert het verlies van het bronmanifest. De lezer blijft
       ongewijzigd.
     De laatste twee staan met deze redenen in `OWN_MAY_REFUSE`; ze zijn geen voorbeelden van een OPS-versie die zijn
     eigen uitvoer niet kan opslaan. De weigering blijft veilig; geen toestemming om hun brongegevens weg te schrijven. — B

1113. **VERVOLG: een gewone opslag rondt een duur of rest met 17 cijfers af naar 6 decimalen.** Gemeten in #898, zonder
     model, op code waarvan de gewone writer en de open-route gelijk zijn aan main `d456e6e7b`: open
     `v2026.9.0-17-cijfers-10-villa-wassenaar.ifc` via de app, gewone opslag met `writeIFC`, heropenen via de app. De duur
     van Set up site gaat van 2.3333333333333335 naar 2.333333 dagen, bij elke bewerking; zonder bewerking ronden duur én
     rest zo af. Besluit van Trias (wrakko, 11 november 2026): VERVOLG.
     Geen fout: de rest na een werkelijk einde. Via de echte invoer (eigenschappenpaneel `enterTaskProgress`, Taak
     bewerken `planProgressEntry` + `saveTaskDialog`, de tabelkolom Werkelijk einde, en de losse `setActualFinish`) staat
     de rest al vóór opslaan op 0 en de voortgang op 100 %, en na opslaan en heropenen ook. Alleen een kale `updateTask`
     die enkel `actualFinish` zet, laat de rest op 2.3333333333333335 staan, en de app zet hem dan bij heropenen op 0; dat
     is geen route van een planner. Hetzelfde geldt voor een kale `updateTask` met alleen 50 % voortgang op een taak
     zonder rest in de bron (Terra, review ronde 2 van #898: na heropenen staat de rest op één dag). Gevolg voor de tests:
     proeven en de herleestoets (#903, en de PR voor 1109) bewerken voortgang, werkelijke start en werkelijk einde zoals
     de app, niet met een kale `updateTask`. Bewijs van de meting: tien gevallen, alle invoerroutes
     (`/tmp/fase1b-v2-scope/echte-invoer/resultaten.json` op aia09-mp50, 11 november 2026). — B


2236. **VERVOLG (#804 fase 2, PR 11): main weigert de opslag na het verwijderen van de eerste houder van een gedeelde GlobalId.**
     Gemeten in `check-recovery-gedeelde-globalids.ts` (deel 3): een bron met vier paren gedeelde GlobalIds in het eigen
     deel; na het verwijderen van de eerste resource van een paar weigert de merge met `niet-gedragen`, in de sessie en
     na herstel gelijk. Een ongewijzigde planning slaat letterlijk op (deel 1 en 6). Meer is niet gemeten. Ontwerp §4.3
     wil dat de writer de tweede houder een nieuwe GlobalId geeft. Komt die opslag er, dan leidt de lezer uit de nieuwe
     bron een ander id af dan het document draagt, en is het lijstje per bronversie uit §4.14 nodig (`idExceptions`, met
     `pendingIdExceptions` in stap 0). Het eerste element van zo'n paar is het id waaronder het herstelde document het
     object draagt: na PR 11 het id van de sessie bij een gedeelde GlobalId, en het van de GlobalId afgeleide id bij een
     in de app gemaakte resource (proef 2 in `check-recovery-ifc-source.ts`). — B
2237. **VERVOLG (#804, 9c): een MCP-backup draagt de koppeling van PR 11 niet.** De backup schrijft de planning met
     dezelfde writer als de herstelsnapshot (`backupService.ts`), maar zonder `snapshotIdentities`: een object met een
     gedeelde GlobalId komt bij terugzetten terug met het id van zijn nieuwe GlobalId, zoals op main. Wat de planner
     daarvan merkt, is niet gemeten. 9c (knownbug 1575) kan de koppeling van `recoveryIdentity.ts` meenemen. — S
1575. **VERVOLG (#804, 9c): een MCP-backup op het open document terugzetten met de actuele gebouwmodelbron.**
     §4.12/E31 blijft een eigen onderdeel 9c op de eindlijst, niet verplicht vóór de flag standaard aan mag.
     De backup bevat planning en een bronkenmerk, geen gebouwmodelbytes. De kleine stap 9d zet bij het openen
     met `ifcForeignContent` aan `sourceMissing` op dat kenmerk. PR 9e geeft in diezelfde toestand uitsluitend
     Opslaan als vrij na een bevestiging (Annuleren als standaard): alleen planning naar een ander doel,
     met bescherming van het oorspronkelijke bestand zolang dit document open is, ook na een crash (grens: 1595).
     Alle andere IFC-routes blijven weigeren,
     met `notifications.ifcForeignSourceMissing`; export naar een ander formaat blijft mogelijk.
     Met de flag uit blijft de bestaande route gelijk: een andere naam mag planning zonder model schrijven.
     Beproefd via de echte backupdienst en openroute, met een echte `IFCWALL`, browserhandle en Tauri-pad;
     bron en backup blijven sha256-gelijk. De actuele gebouwmodelbron opnieuw koppelen blijft 9c; de keuze voor Opslaan als zonder model is gemaakt.
     Er is geen extra toestand voor een geopende backup. De melding staat op de tekstlijst in `handoff.md`. — B

1576. **VERVOLG (#804, opruimen): productiecode voegt zich naar de testdubbel van IndexedDB.** In
     `src/services/recovery/recoverySourceCopies.ts` melden twee `queueMicrotask(resolve)`-paden in
     `cleanupRecoverySourceCopies` het opruimen klaar vóór het einde van de transactie, omdat
     `tests/planning/fakeRecoveryIndexedDb.ts` alleen transacties met een schrijfactie voltooit. Een echte browser
     voltooit ook een readwrite-transactie die alleen leest. De gewone volgorde breekt er niet door: het schrijven van
     de kopie wacht wel op `tx.oncomplete`, en de vroege paden wissen niets. Richting: de dubbel laten voltooien zoals
     IndexedDB, daarna de twee paden en de `changed`-administratie weg; `getAllKeys().includes(sha256)` kan één
     `getKey(sha256)` worden. De dubbel bewijst geen echte rollback. Gevonden door de review van #931. — B

1577. **VERVOLG (#804, gemaakt geval): een herstelde sitebron zonder eigen verwijzing houdt een sitedoel zonder
     basisversie.** Delen twee sitedocumenten dezelfde bronbytes en ontbreekt de verwijzing van één ervan in de
     kopie-database, dan geeft `src/state/readRecoveryDocument.ts` dat document een teruggelezen bron met het site-id
     maar zonder basisversie. Opslaan doet dan nul schrijfacties naar de host (de veiligheidsgrens houdt), maar de
     melding `ifcForeignTargetSave` zegt niet dat de herstelbasis ontbreekt. Het document neemt de basis van het
     andere document niet over. Richting: het sitedoel alleen teruggeven met een passende basis, of deze toestand
     gericht melden. Gevonden door de review van #931 (eigen proef met twee documenten op één sha256). — B

1578. **VERVOLG (#804, niet gemeten): de bronkopie bij grote bestanden en in een echte browser.** De kopie gaat als
     `Uint8Array` in IndexedDB (de vorm van het XER-archief); bij herstel maakt de scanner-Worker tijdelijk nog een
     volledige kopie. Niet gemeten: tijd en geheugen bij 150 tot 300 MB, een echte procescrash, wat een echte browser
     achterlaat na de afgebroken eerste upgrade in `existingDatabase` (volgens de specificatie niets), en een echte
     sitehost. Hoort bij de meting van PR 6 en de proef in een echte browser van 1574, vóór de flag standaard aan
     gaat. Gevonden door de review van #931. — S
1574. **VERVOLG (#804, niet gemeten): een bewaarde browserhandle kan na een echte herstart opnieuw toestemming
     vragen.** Het herstel leest de bron via de bewaarde `FileSystemFileHandle`. De proeven gebruiken een testdubbel;
     of een echte browser na een herstart de leesrechten nog geeft, is niet gemeten. Zonder rechten valt het herstel
     op een bestaande kopie terug (PR 9b), anders op "bron ontbreekt" (opslag geweigerd, niets verloren).
     Voor handles wordt geen extra kopie gemaakt: dat zou voor grote bestanden extra opslag vragen en
     afwijken van de afgesproken kopiegrens. Ctrl+S via de handle (1131 stap 2) vraagt de schrijftoestemming bij het
     gebaar, vóór de merge; ook dat is na een echte herstart niet gemeten (de browserproef gebruikt een OPFS-handle, die
     geen toestemming vraagt). Richting: een proef in een echte browser vóór de flag standaard aan gaat. Gevonden door de review van #929. — S


1123. **VERVOLG (fase 2): een uurtaak met kale datums laat de merge weigeren.** Een taak met een duur in uren en datums
     zonder tijd (`'2027-03-01'`), een vorm die geen release van OPS schreef, krijgt bij openen een eindtijd; de writer
     schrijft dan een datum-tijd en de merge weigert getypeerd, zonder bytes (`niet-gedragen`,
     `'2027-03-01' → '2027-03-01T17:07:00'`). Veilig; bij fase 2 met bestanden van andere programma's komt deze vorm
     terug. Gemeten in #910. — B

1124. **VERVOLG: een bronklok met tijdzone die niet bij `WorkEndHour` past, laat opslaan weigeren na een
     beginwijziging.** Een gemaakt bestand met `'16:20:00+01:00'` en `WorkEndHour = 16.34` (24 seconden verschil; geen
     release schreef dat) weigert na een wijziging van alleen het begin met `IfcCalendarTimePrecisionError`: het
     effectieve einde moet geschreven worden en de zone kan niet mee. Op main bleef de klok met zone staan.
     Zichtbaar, geen stil verlies. Gevonden door de review van #910 (Terra). — B

1556. **VERVOLG: een botsing tussen objectsoorten kan dezelfde kalender ongelijk verklaren.**
     `planningIdentities` reserveert ids per planning. In gemaakte invoer kan het doel-id van een
     bibliotheekkalender ook het id van een activiteitcodetype zijn: vóór heropenen blokkeert dat de
     omzetting; na heropenen heet dezelfde kalender al zo. GlobalId, kalenderinhoud en koppeling zijn
     gelijk, maar de canon verschilt en `sourceFormProblems` meldt dat de kalender ontbreekt.
     Veilige onterechte weigering, geen verlies; geen gewoon geval uit de telling verslechtert.
     Richting: het onderscheid tussen objectsoorten expliciet maken, zonder resource- of
     kalenderverwijzingen minder streng te controleren; geen algemeen normalisatieraamwerk.
     Gevonden door de review van #924 (Sol, ronde 2; `identity-probes.ts`). Niet gerepareerd. — B

1553. **VERVOLG, gewone handeling: een baseline toevoegen weigert bij twee oude 7.12-bronnen.**
     `oude-tags/v2026.7.12-data-showcase-verbouwing-eengezinswoning.ifc + wand` en de `…-ohara-…`-variant
     schrijven zonder bewerking; `saveBaseline` weigert `niet-gedragen` op property `#125` (`Baselines`),
     waardeslot 2. De bestaande rijen gebruiken in de bron oude `task-…`-ids en in de uitvoerlijst
     `task-ifc-…`-ids. De JSON-bronwaarde wordt conservatief als deels gedragen behandeld; een wijziging
     blijft daarom geweigerd, ook nadat PR 7b de baselinevelden aan de juiste handeling koppelt. Richting:
     de identiteitsomzetting per baselineregel bewijzen en onbekende JSON-inhoud behouden; geen algemene
     vrijstelling voor Baselines-JSON. Niet gerepareerd in PR 7b. Gemeten in de nieuwe telling van #924,
     zonder bytes; geen zeldzame invoer genoemd, dit is een gewone baselinehandeling op de oude vorm.
     Eindlijst vóór de flag aan gaat; blijft liggen in fixronde 1 van #924. — B

1146. **VERVOLG: de merge kopieert en bevriest de invoer voor de heropening twee keer.** `writeIfcMerge`
     (`src/services/ifc/foreign/mergeWriter.ts`, rond regel 816) kopieert en bevriest `parsed` vóór de vaste
     heropening; de adapter (`src/state/ifcMergePlanning.ts`) kopieert de invoer daarna meteen opnieuw. `parsed`
     rechtstreeks doorgeven en alleen de kopie in de adapter houden spaart één volledige kopie en freeze, zonder een
     beschermingsgrens weg te nemen. Alleen opruimen; geen tijdwinst gemeten. Gevonden door de review van #918
     (Sol). — B
1551. **VERVOLG (#804, opruimen): zonder vreemd deel draait de planningwriter twee keer in `prepareIfcWrite`.** Eén keer
     voor de tekst en de kalenderkeuzes (`writeIFCWithChoices`) en één keer alleen voor de sessiekaart
     (`writeIfcMergeLines` met een leeg id-plan). Beide gebruiken dezelfde schrijfkern en nummering; geen verkeerde kaart
     gevonden. Richting: één writerresultaat met tekst, kalenderkeuzes en kaart. Meenemen bij de meting van grote
     bestanden (PR 6). Gevonden door de review van #923. — B

1555. **VERVOLG (#804): een gewone opslag zonder vreemd deel houdt een verouderde `ifcSource`.** Met de flag aan
     geopend kantoorvoorbeeld, duur wijzigen en gewone Opslaan als: de geschreven bytes hebben een nieuwe sha256,
     maar het document houdt hetzelfde openingsbronobject. Dit is het behouden gedrag van main; alleen een expliciet
     meegegeven `PreparedIfcWrite` vervangt de bron in de opslagcommit van 8b. De volgende gewone opslag gebruikt de
     gewone writer en leunt niet op die oude bytes.
     PR 11a laat deze bron bewust staan: alleen een bron met een vreemd deel bereikt de merge-route; een proef met
     twee gewone opslagacties bewaakt bytepariteit en bronidentiteit. PR 9 mag een bron zonder vreemd deel niet als
     huidige schijfversie gebruiken; verversen zou een extra scan/heropening per gewone opslag vragen. Bewezen in
     `check-ifc-saved-source.ts` en `check-ifc-document-save.ts`. — B
1566. **VERVOLG (#804, documentatie): handleiding nl/en vóór vrijgeven van de flag.**
     Fase 1c PR 11b voegt bewust geen gids in `public/docs/` toe: `ifcForeignContent` staat standaard uit.
     De PR die de flag aanzet moet de handleiding nl/en en de manifestvermelding toevoegen, met de
     volledige exportroute en de nog geldende opslaggrenzen. Ook de meldingen in `handoff.md` moeten
     vóór die vrijgave door de eigenaar beoordeeld zijn. Afspraak van Trias, 14 november 2026. Sinds fase 1c PR 13
     hoort daar ook bij: Exporteren → IFC met het vinkje Zonder gebouwmodel en de export met de resourcebibliotheek,
     allebei na de vraag "Exporteren zonder gebouwmodel?", met wat het nieuwe bestand wel en niet bevat (1741). — B

1568. **VERVOLG (bediening): blijvende meldingen kunnen de IFC-exportkaart bedekken.**
     In de echte browserroute van `settings-tabs.spec.ts` liggen na openen, een geweigerde Ctrl+S en F5
     bestaande fout-/openingsmeldingen over de IFC-kaart in Bestand → Exporteren. De klik wordt door
     `.ops-toast-message` onderschept. De planner kan de meldingen met hun gewone sluitknoppen weghalen;
     daarna werkt de kaart. De browserproef sluit de meldingen via echte klikken en bewijst vervolgens
     IFC-export → download → heropenen met behoud van planning en gebouwmodel (exit 0, één test).
     Richting: de plaatsing van meldingen tegenover Backstage-kaarten apart beoordelen; er ontbreekt geen
     browserbewijs meer voor de IFC-export. Trace van de bedekking in
     `/tmp/fase1c-pr11b-bewijs/browser-eerste-run/`; geslaagde route en screenshot-herstel in
     `/tmp/fase1c-pr11b-bewijs/browser-vervolg-1/`. — B

1563. **VERVOLG (#804, tekst): de algemene blokkademelding noemt de reden en de uitweg niet.**
     `notifications.ifcForeignSaveBlocked` zegt "Dit bestand bevat een gebouwmodel; opslaan is nog niet mogelijk." De
     planner ziet haar bij een geblokkeerde route (bijvoorbeeld pool-export of de flag uit), en ook
     als het bestand alleen gegevens van een ander programma bevat. Zij noemt de geweigerde route en het
     passende alternatief niet. PR 9e geeft bron ontbreekt de uitweg Opslaan als naar een nieuw bestand na bevestigen,
     voor crashherstel en geopende backups; de overige weigeringen blijven bij de lijst "Teksten voor de planner" in `handoff.md`, die de eigenaar beoordeelt. Gevonden door de review van #928. — B

1593. **VERVOLG (#804, test): drie opslagscenario's staan nog niet blijvend in de klokproef.**
     `tests/planning/check-ifc-foreign-klok.ts` toetst een gewijzigde `modifiedAt`, een lege planstart en een baseline
     zonder eigen aanmaakdatum alleen op ongelijkheid van de canon, niet met daadwerkelijk schrijven en heropenen. De
     review van #934 deed dat met een eigen proef (zorgcentrum met een toegevoegde wand, en `latin1.ifc`; vier
     bewerkingen bij drie opslagmomenten): alles groen. Richting: die stappen in de bestaande check opnemen; geen nieuw
     testbestand. Geen aangetoonde productfout. — B

1594. **VERVOLG (#804, meting): de telling ziet geen fouten die van de klok afhangen en vergelijkt geen weigerredenen.**
     `tests/planning/check-ifc-foreign-merge-telling.ts` zet de klok (`Date` en `Date.now`) vast vóór het openen. De
     twee klokfouten die PR 7e repareerde (de schrijfklok in de canon, de leesklok bij ontbrekende projecttijdstempels)
     waren daardoor in de telling nooit zichtbaar: onbewerkte `latin1.ifc` stond er al als "schrijft", terwijl de app
     hem altijd weigerde. De vergelijkscripts van de bouwers vergelijken bovendien alleen de uitkomst per geval, niet de
     reden van een weigering. De telling bewaakt dus regressie onder een vaste klok, niet het gedrag bij een lopende
     klok; dat doet `check-ifc-foreign-klok.ts`. Richting: bij een volgende wijziging van de telling ten minste één
     reeks met een lopende of verspringende klok opnemen, en de weigerreden per geval meevergelijken. Gevonden door de
     review van #934. — B

1595. **VERVOLG (#804, gemaakt geval): na Opslaan als zonder gebouwmodel kent alleen het open document het oorspronkelijke bestand.**
     PR 9e houdt het kenmerk na de bewuste opslag als doelbescherming (`sourceMissing: false`), ook na een crash en met
     de flag uit. Het nieuwe bestand zelf en een latere MCP-backup van dat document dragen geen kenmerk (anders zou een
     geopende backup met de flag aan weer "bron ontbreekt" worden). Wie in een nieuwe sessie het nieuwe bestand of zo'n
     backup opent, de flag uitzet en Opslaan als over het oorspronkelijke bestand kiest, schrijft daar alleen planning
     overheen, zoals main met elk gewoon document doet. Met de flag aan weigert de inhoudscontrole van het doel dit wel.
     Alleen uit de code gelezen, niet gemeten. Richting: bij fase 2 of 9c beslissen of de bescherming met het bestand
     mee moet. — S

1596. **VERVOLG (#804, tekst): met de flag uit noemt de melding bij "bron ontbreekt" Opslaan als, dat dan weigert.**
     `notifications.ifcForeignSourceMissing` zegt sinds PR 9e "Gebruik Opslaan als om alleen de planning in een nieuw
     bestand te bewaren". Die uitweg bestaat alleen met `ifcForeignContent` aan. Een document met dat kenmerk ontstaat
     alleen met de flag aan; zet iemand de flag uit tussen crash en herstel, dan weigert Opslaan als met dezelfde
     melding. Alleen uit de code gelezen. Richting: verdwijnt als de flag eraf gaat; anders een tweede tekst zonder die
     zin voor de flag uit. — S


1770. **VERVOLG (#804, gebouwmodel): op een baseline van OPS v2026.7.4 tot v2026.7.14 krijgt een weesrij na de eerste merge de interne id uit de bron.**
     Op de oude showcase (`v2026.7.12-data-showcase-verbouwing-eengezinswoning.ifc` met een wand) zet de herleestoets (b)
     het baseline-JSON in de vorm van de bron terug (#1104: zonder `TaskGuids`, met de interne taak-ids van toen). Wist de
     planner een taak uit die baseline, dan leest de rij van die taak na de eerste merge met de interne id uit het JSON
     (`task-mkfedmo…`) in plaats van de id uit het domein (`task-ifc-…`); haar GlobalId blijft dezelfde, en vanaf die
     lezing blijven id en GlobalId gelijk (PR 12e, `check-ifc-foreign-eigen-toets.ts` blok 7a). De canon ziet het bewust
     niet (`orphanRowsWithoutId`), en de rij wijst in beide vormen naar geen taak; de planning is dezelfde. `OPS_Baselines`
     is op zo'n bestand al vóór het wissen niet gedragen (een baseline vastleggen of wissen weigert daar ook op het
     onbewerkte bestand), dus dit maakt niets strenger. De `TaskGuids` van die uitvoer heeft daarom sleutels in de vorm van
     het domein naast rijen in de vorm van de bron; (c) toetst die groep daar niet, omdat (b) hem terugzette. Richting: zo
     laten, tenzij zulke bestanden met een gebouwmodel vaak voorkomen; dan het JSON bij de eerste baselinebewerking in de
     vorm van de writer schrijven, zoals nu al gebeurt. — B

1771. **VERVOLG (#804, test): `check-ifc-foreign-strikt.ts` rekent lokaal ongeveer vijf minuten en zit op de tijdgrens.**
     Op aia09-mp50 duurt de check ongeveer vijf minuten (gemeten op 16 november 2026: 05:12 tot 05:17 op `519221cb0`,
     groen; om 07:57 bij load 3 gestopt door `timeout 300`). Hij schrijft pas aan het eind uitvoer, dus hij lijkt te
     hangen; het proces rekent (ongeveer 150% CPU, 450 MB). In de CI is hij groen. Tot hij sneller is: lokaal alleen met
     `timeout 600` als de machine rustig is; verder geldt de CI als bewijs (besluit van de technisch beslisser,
     16 november 2026). Richting: de check splitsen of de dubbele opslagrondes per proef verminderen, en tussentijds
     uitvoer schrijven. — B

1772. **VERVOLG (#804, gebouwmodel): op de showcase met een wand weigert een tweede taak wissen na opslaan en heropenen.**
     `public/examples/showcase-appartementencomplex.ifc` met een wand, flag aan: één taak wissen, opslaan, heropenen en
     een tweede taak wissen weigert met `planning-na-openen`, met als verschil een duur
     (`task-ifc-h7C5E3LHT12RvX1VuT3fYF.time.scheduleDuration: 3 → 5`). De eerste opslag schrijft (22.419 bytes). Zo was
     het ook vóór PR 12e (dezelfde bytes en dezelfde weigering op `3fcd4d628`); er gaat niets verloren. De oorzaak is
     niet uitgezocht; het is niet de toewijzings-id van 1709, en 1770 is niet als oorzaak bewezen. Richting: eerst meten
     waar de duur verandert (het openen, de herberekening of de bronvorm). Gevonden door de bouwer van PR 12e, gemeten
     door de review van #968. — B (proef)

1773. **VERVOLG (#804, opruimen): het type van `ImportResult.baselineOrphanGuids` belooft tekst, maar geeft door wat in het bestand stond.**
     `src/services/importTypes.ts` typeert het veld als een kaart van tekst naar tekst. De lezer zet er de waarde in
     waarmee hij de rij zocht (`taskGuids?.[id] ?? ifcGuid(id)`), en bij een `TaskGuids`-kaart met een getal als waarde
     is dat dat getal (proef: blok 8 van `check-ifc-foreign-eigen-uitvoer.ts`, `12345`). De gebruikers geven de waarde
     ongewijzigd door; er is geen opslagfout gevonden. Richting: het type rechttrekken, zonder de lezing te normaliseren
     en zonder nieuwe terugval. Gevonden door de review van #968, ronde 2. — B

1774. **VERVOLG (#804, gemaakte bron): een `TaskGuids`-kaart die de sleutel van een weesrij mist, weigert bij een taak en een baseline erbij.**
     Alleen met een bewerkte bron: de gewone writer schrijft voor elke niet-lege baselinerij een sleutel. Haal je de
     sleutel van de rij van een gewiste taak uit de kaart, dan schrijft "alleen de projectbeschrijving wijzigen" wel,
     maar "een taak en een baseline erbij" weigert met `niet-gedragen`. Zo was het ook vóór de fixronde van PR 12e
     (dezelfde weigering op de merge-code van `cf5671d99`); er gaat niets verloren. De oorzaak is niet uitgezocht.
     Gevonden door de bouwer van PR 12e, bevestigd door de review van #968, ronde 2. — B (proef)

1703. **VERVOLG (#804, gemaakt geval): de herstelmarkering verdwijnt bij het openen van een backup met een vreemd deel.**
     `backup-met-kenmerk.ifc` met een wand: alle 34 handelingen van de telling weigeren op `OPS_RecoveryForeignSource`,
     omdat de writer het kenmerk bij Opslaan bewust nooit schrijft. Een backup heeft nooit een model, dus de combinatie
     ontstaat alleen met de hand. Gemeten in het onderzoek van 14 november (`logs/v1/telling-backup-met-kenmerk.jsonl`).
     Advies uit het onderzoek: zo laten. — B

1704. **VERVOLG (#804, classificatie): een tekstwijziging in een eigen regel laat een eigen `IfcPerson` als niet-P zien.**
     In de tegenproeven van PR 12a (`check-ifc-foreign-eigen-uitvoer.ts`) geeft het veranderen van de naam van een
     codetemplate, de naam of aanmaakdatum van een baselinekop, of het weghalen van een template uit de lijst, een
     weigering `uitvoer-controle` met "extra niet-P-stuk #691" (`IFCPERSON($,'Contractor',…)`), en een gewijzigde
     codewaarde in `OPS_StructureMeta` "extra niet-P-stuk" op een `IfcPropertyEnumeratedValue`. Dat weigert terecht,
     maar om een reden die niets met de fout te maken heeft. De tegenproeven rond de baselinekop van PR 12c (verkeerde naam
     of datum, een kop in de aggregatie van het project, de kop van een gewiste baseline die blijft of in de plaats van
     een blijvende staat) weigeren om dezelfde reden; dat (c) ze zelf ook ziet, toetst die check apart. Niet uitgezocht
     waarom `classify` die regels dan anders indeelt. Richting: nagaan in `classify.ts`; geen dataverlies, de merge weigert. — S

1745. **VERVOLG (#804, gebouwmodel): op `ifc-arity-oude-writer.ifc` beweegt de baselinekop niet mee.**
     De koppen in dat bestand (een oude writer, 15 argumenten) hebben geen StartTime; de writer schrijft er een, dus de
     herleestoets (b) zet `$` terug en de koppen zijn in de bron niet gedragen. Dan geldt voor de aggregatie van het
     werkplan de controle van main (PR 12c, E1 eist dat (b) geen kop terugzette; sinds PR A van stap 5 deel 2 toetst (c)
     zo'n kop per slot als ze het slot eenduidig aanwijst, maar E1 blijft per groep, 1747): een
     baseline wissen of alles wissen weigert op dat bestand met een wand, net als op de basis. Na één opslag (de
     catalogus in `check-ifc-foreign-eigen-toets.ts`) schrijft het wel. Met de StartTime ingevuld zoals de writer hem
     schrijft, schrijft het wissen ook op de bron (de proef van (a′) op de bronvorm). Richting: alleen als oude bestanden
     zonder StartTime op de kop vaak voorkomen; dan de lege StartTime van een kop als gedragen zien. — B

1747. **VERVOLG (#804, controle (c)): zette (b) ergens een typenaam terug, dan beweegt de typenaam niet mee met een hernoemd type.**
     Sinds PR A van stap 5 deel 2 ((c) per slot, verankerd) toetst (c) een typenaam die de herleestoets (b) terugzette op
     een taak zonder type apart: op die taak moet precies de bronwaarde staan (`taak:ObjectType|<GlobalId>#4`,
     `restoredOwnSlots` en `restoredOwnGroupDifference` in `ownGroups.ts`). De typenaam van elke andere taak toetst (c)
     gewoon; een verkeerde typenaam op een andere taak weigert nu ook bij een typewissel (tegenproef "was knownbug 1747" in
     `check-ifc-foreign-eigen-uitvoer.ts`). Wat blijft: de tweede vormen E1 en E2 (`SECOND_FORMS` in `lossCheck.ts`)
     blijven per groep: zette (b) iets terug in de pset van de vorm (`OPS_TaskTypes`, `OPS_Baselines`) of in de vorm zelf,
     dan beweegt de typenaam of de baselinekop niet mee, zoals op main (in de proef: een omschrijving op een kop, dan een
     andere baseline wissen, weigert). Met een slot van (b) in de vorm per slot uitgesloten (het advies van de meting)
     schreven in `check-ifc-foreign-eigen-toets.ts` vier gevallen die op main weigeren: alles wissen en één baseline wissen
     op `ifc-arity-oude-writer.ifc`, een andere baseline wissen naast een omschrijving op een kop, en een type hernoemen
     naast een typenaam op een taak zonder type. Een slot van (b) elders in de pset (niet in de vorm) liet in eigen-toets
     en oude-eigen niets omslaan. Richting: een eigen PR, met die vier gevallen als bedoelde omslag en de telling ernaast;
     net als bij 1953 verschuift dat de opslaggrens, dus met een eigen besluit. — B

1951. **De scanner ziet een verwijzing met commentaar tussen `#` en de cijfers of tussen de cijfers zelf niet goed, en deelt het stuk daardoor in als V in plaats van A.**
     In `#5=IFCWALL(…,#/*c*/53,$);` ziet de scanner (`readEntity` in `stepScanner.ts`) geen verwijzing: hij slaat het
     commentaar over, maar plakt de delen ervoor en erna niet aan elkaar. De tekstregel van de uitvoercontrole (`argTokens`
     met `stripComments`, dan `refsOutsideText`) doet dat wel en ziet `#53`; bij `#5/*c*/3` ziet de scanner `#5` en de
     tekstregel `#53`. Wijst een modelstuk zo naar een taak, dan deelt de indeling het in als V in plaats van A
     (`classify.ts`): de merge weet niet dat het stuk aan de taak hangt. Wist de planner die taak, dan weigert opslaan met
     een technische melding (`uitvoer-controle: nieuwe loze verwijzing 354|7|53` op `eigen-plus-model.ifc`); er gaat
     niets verloren. De telling op het verschil (1936) telt een bewaard stuk met `/*` in zijn bytes daarom altijd aan beide kanten mee.
     Proeven in `check-ifc-foreign-telling-verschil.ts` (deel 1a en 3). Commentaar ná een volledig id laat de scanner
     dat id gewoon vinden; de indeling als V geldt alleen als het stuk verder geen zichtbare verwijzing naar een P-stuk
     heeft. — B

2022. **VERVOLG (review van #1103, de telling op het verschil): drie punten zonder gevolg voor de uitkomst.**
     (1) Dekkingspoort: `check-ifc-foreign-telling-verschil.ts` (rond regel 404) leest uit het resultaat welke tak
     liep. Een mutatie die overal de volledige telling afdwingt maar "verschil" blijft melden, houdt de check groen;
     pas met een eerlijke melding valt de dekking naar nul en slaan de drie ondergrenzen rood. Richting: de gemelde tak
     koppelen aan de uitvoering van die tak. (2) Uitleg: de stelling "zonder `/*` ziet de scanner dezelfde verwijzingen
     als de tekstregel" geldt voor entiteiten waarvoor `argTokens` argumenten geeft. Voor een complexe instantie
     (`#130=(IFCX(#2)IFCY(#12));`) geeft `argTokens` `undefined`; de volledige telling slaat die ook over, dus main en
     de telling op het verschil melden daar allebei niets. De uitleg in `mergeValidation.ts` (rond regel 102) zegt het
     te ruim. (3) Opruimen: de twee vlaggenarrays in `differenceCounts` (rond regel 154) kunnen weg; `actual` en
     `preserved` staan in oplopende stukvolgorde, dus één oplopende positie volstaat (ongeveer 10 MiB bij 5,2 miljoen
     stukken). — B (review)

1952. **VERVOLG (#804 stap 5, controle 1): de GlobalId van een pset met alleen vreemde leden toetst geen controle.**
     Schrijft de writer een eigen pset niet meer (het laatste eigen lid viel weg), dan zet de merge een pset met alleen de
     vreemde leden neer, met de GlobalIds van de pset en de relatie uit de bron (`extraPsets` in `mergeWriter.ts`, stap 6).
     Dat gebeurt goed (`onlyForeignMember` in `check-ifc-foreign-eigen-toets.ts`), maar een fout daarin zou geen controle
     vangen: controle 1 (`bindings` in `mergeValidation.ts`) toetst object en psetnaam, en (c) ziet een pset met alleen
     vreemde leden niet als groep. Tegenproeven in `check-ifc-foreign-eigen-uitvoer.ts`, blok 9: een andere GlobalId op die
     pset of op haar relatie laat elke controle door. Uit de code (niet gedraaid): voor een per-taak-pset (de laatste notitie
     wissen bij een vreemd lid) geldt hetzelfde op main. Alleen een fout van de merge kan dit geven. Richting: in controle 1
     ook de GlobalId van een pset en relatie zonder eigen leden met de bron vergelijken. De review van #1087 (Sol,
     ronde 1) bevestigde beide: de echte uitvoer houdt de GlobalIds van pset, relatie en eigenaar, een achteraf
     gewijzigde GlobalId komt door alle uitvoercontroles, en dezelfde grens is op main gereproduceerd bij het wissen
     van de laatste taaknotitie. — B

1953. **VERVOLG (#804 stap 5 deel 2): lijst A en de nacontrole kunnen nog niet weg.**
     Gevonden door de review van #1087 (Sol, ronde 1): een vreemde omschrijving op de pset `OPS_StructureMeta`, daarna via
     de store een tweede code. De herleestoets (b) zet de omschrijving terug, en dan valt de hele groep in de
     verliescontrole buiten de toets (a): lijst A en de nacontrole beslissen daar, zoals op main. Tot PR A van deel 2 sloeg
     ook de uitvoercontrole (c) de hele groep over, en ving alleen de nacontrole ("verwachte wijziging ontbreekt") een
     ontbrekend nieuw codetemplate. Sinds PR A toetst (c) de rest van zo'n groep, en het teruggezette slot apart op regel en
     bronwaarde (`restoredOwnSlots`, `restoredOwnGroupDifference` in `ownGroups.ts`): dezelfde fout in de echte uitvoer
     weigert nu ook door (c) (`check-ifc-foreign-eigen-uitvoer.ts` blok 10). Een fout van de writer zelf, die het template
     of een nieuwe `TaskGuids`-sleutel ook in de herschreven boom van (c) weglaat, vangt alleen de nacontrole (review van
     #1095, punt 3). De eerste versie van PR A deed ook (a) per slot; daarmee schreven twee handelingen die op main
     weigeren (met een omschrijving op `OPS_StructureMeta` het eerste eigen veld toevoegen, of een activiteitscodetype
     hernoemen; punt 2), en viel daar de nacontrole weg. Dat is teruggedraaid; beide handelingen staan als vaste proef in
     `check-ifc-foreign-eigen-toets.ts` blok 9, en de writerfouten in blok 10 van eigen-uitvoer (de verliescontrole zelf
     weigert). Lijst A en de nacontrole weghalen is PR B: geparkeerd tot de voorwaarden voor de flag klaar zijn (1939 en
     1762), en dan met een besluit over punt 2 (mag (a) per slot de opslaggrens verschuiven?) en een onafhankelijke
     inhoudstoets voor de templates en `TaskGuids` als eis. Lijst B krijgt een eigen stap met een eigen meting. (c) slaat
     een groep nog helemaal over als ze het slot niet eenduidig aanwijst (twee properties of psets met dezelfde naam, het
     slot is de naam of de GlobalId, een verwijzing in de waarde), of als de bronwaarde van een soort is die de lezer deels
     draagt (lijst, JSON, samengestelde tekst: een vreemde `Creators` op een kop, het baseline-JSON van een oud bestand,
     1770). De twee te absolute commentaarregels zijn in PR A rechtgezet. — B (review)

2021. **VERVOLG (proeven van de schrijfrij, review van #1105): twee toetsen zijn zwakker dan ze lijken.**
     (1) De proef voor Ctrl+S tijdens het plaatsen (`tests/planning/check-ifc-document-save.ts`, rond regel 3465)
     vergelijkt twee `.then`-callbacks op de afgeronde acties. Die volgorde kan kloppen terwijl Ctrl+S al begint te
     rekenen tijdens de eerste plaatsing en pas daarna schrijft. Richting: meet het einde van de plaatsing en het begin
     van de handmatige berekening, binnen de callbacks, zoals de directe rijproeven al doen
     (`check-actual-autosave.ts`, rond regel 285). (2) In proef 9d (`check-ifc-foreign-target.ts`, rond regel 1983)
     staat de toets "het schrijfslot is bezet tijdens de doelcontrole" ná het aanmelden van de tweede opslag, en die
     aanmelding zet zelf `busy = true`; één regel hoger is de toets specifiek voor de eerste beurt. Volgorde en
     vrijgave worden daar al apart getoetst. Geen hapering en geen fout in de app. De bovengrens van een seconde na de
     starttijd in blok 9 blijft gevoelig voor een zeer trage runner. — B (review)

1828. **VERVOLG (#804 keuze 7, MCP): `planner_*` weigert een andere naam bij hetzelfde id van een eigen werksoort.**
     In de app vraagt *Werksoorten beheren…* sinds keuze 7 of een nieuwe naam ook in het project moet (store-actie
     `renameProjectTaskType`), maar de veldlaag van MCP (`src/services/mcp/tools/taskFields.ts`, "already exists with
     project snapshot") en de draft (`ensureCustomTaskType` in `src/state/runtime/createMcpTransactions.ts`) weigeren een
     `customTaskType` met een bekend id en een andere naam. Een AI-assistent kan een werksoort van het project dus niet
     hernoemen. Gezien in de code, niet nagespeeld met een MCP-client. Voorstel: een eigen tool of veld dat dezelfde
     store-regel gebruikt. — S

1709. **VERVOLG (#804, melding): de weigering `planning-na-openen` noemt soms een id van een toewijzing als verschil.**
     In de tegenproeven van `check-ifc-foreign-eigen-uitvoer.ts` weigert een fout in `TaskTypes` (een definitie gewijzigd
     of weg) of in de baselines terecht met `planning-na-openen`, maar de melding noemt als eerste verschil
     `planning.assignments.0.id: "asgn-…" → "asgn-…"`: een id die de lezer bij elke lezing nieuw maakt. Niet uitgezocht of
     `planningDifference` daar een ander vergelijk gebruikt dan `planningCanon`. Alleen de tekst van de melding. — S

1741. **VERVOLG (#804, uitleg): de vraag vóór Exporteren zonder gebouwmodel noemt niet wat er van de planning van een ander programma wegvalt.**
     Gemeten in fase 1c PR 13 op `tests/fixtures/ifc-foreign/bonsai-4d.ifc` (bewijs in `/tmp/fase1c-pr13-bewijs/proef2/`
     op aia09-mp50): het nieuwe bestand heeft alleen planning (82 stukken, geen gedeelde, gekoppelde of vreemde) en heropent
     met dezelfde 4 taken, 1 relatie, 1 resource, 1 toewijzing en 2 kalenders. Het `IfcProject` houdt zijn GlobalId. Weg zijn,
     zoals bedoeld: het gebouwmodel (wanden, geometrie, terrein, gebouw, verdieping), maar ook de koppelingen taak↔wand
     (`IfcRelAssignsToProduct`), het tweede werkschema en de baseline van het andere programma met hun drie taken, de
     vreemde pset-waarden en de herkomst (owner history) van het andere programma. De vraag zegt alleen in het algemeen
     dat "de gegevens van een ander programma" niet meegaan. Richting: in de handleiding (1566) opsommen wat wegvalt;
     een telling in de vraag alleen als de eigenaar dat wil. — B

1742. **VERVOLG (browsertest): in `settings-tabs.spec.ts` verschijnt na de twee heropeningen nog een vierde document.**
     Na Exporteren → IFC (download, Ctrl+O) en Ctrl+Shift+S (download, Ctrl+O) staat het heropende bestand actief. Kort
     na het sluiten van de melding "Opgeslagen als download" opent de app nog een document met de naam van het eerste exportbestand
     (`eigen-plus-model.ifc`) en maakt het actief. Ook met de Backstage van main; dus niet uit PR 13. Gemeten in de
     meetruns `/tmp/fase1c-pr13-bewijs/browser/run4-probe.log` en `run6-main-toasts.log` op aia09-mp50. De oorzaak is niet
     gezocht (mogelijk een tweede open-actie van dezelfde bestandskiezer). PR 13 zet zijn stappen daarom vóór die
     heropeningen. Richting: nagaan of de planner dit ook ziet (twee keer hetzelfde bestand open na één keer kiezen). — S

1743. **VERVOLG (#804, Opslaan als zonder gebouwmodel): een bewerking tijdens de vraag gaat mee in het nieuwe bestand.**
     Bij "bron ontbreekt" stelt Opslaan als de vraag "Alleen de planning opslaan?" (9e). Na het ja controleert
     `saveActiveDocumentAs` (`src/state/slices/fileSlice.ts`) het document, de bron, het kenmerk en of de vraag nog past,
     maar niet de inhoud; die wordt daarna opnieuw gelezen. Proef van de review van #961 (Sol): tijdens de vraag een
     taaknaam wijzigen en dan ja geven schrijft het bestand met de nieuwe naam. De twee exportroutes van PR 13 vergelijken
     de inhoud wel met hun momentopname. Een gemaakte toestand (de vraag is modaal; alleen MCP of een script komt ertussen)
     en er gaat niets verloren. Het late lezen stond al in #935. Richting: direct na het antwoord ook de inhoud met de
     momentopname van vóór de vraag vergelijken. — B

1145. **VERVOLG: een gemaakte baseline-datumvariant zou twee dubbele GlobalIds schrijven.** De bestaande proef
     in `check-ifc-foreign-preserve.ts` zet alleen `CreationDate` van de baselinekop van `eigen-plus-model.ifc`
     op `2020-01-01T00:00:00`, na de bron-normalisatie van de proef. De baselinegegevens blijven ongewijzigd. Op
     main schrijft de merge 38.499 bytes met zowel `#44` als `#435` voor dezelfde `IfcWorkSchedule`-GlobalId en
     zowel `#45` als `#436` voor dezelfde `IfcRelAggregates`-GlobalId; in de bron komt elk maar één keer voor. De
     onafhankelijke uitvoercontrole van #918 weigert nu getypeerd (`uitvoer-controle`), zonder bytes. De proef
     bewaakt die veilige weigering; de zeldzame gemaakte vorm wordt hier niet gerepareerd. Het ongewijzigde
     repo-bestand schrijft wel. Gemeten tegen main `1c95a8546` en #918, fase 1c PR 3.
     Aanvulling #924: `saveBaseline` weigert ook bij `council/fix1-leeg-live-bl.ifc`,
     `council/fix1-leeg-live.ifc` en `council/r5-eigen-plus-bonsai-baseline.ifc`, die zonder bewerking
     schrijven: `uitvoer-controle`, nieuwe dubbele GlobalId `3r_tvuxgJO4K6Bs7LAtOAp` (de bron noemt
     die bij `IfcRelAggregates #45`). Dat zijn gemaakte councilfixtures met een extra baselinekop,
     geen aangetoond gewone releasebestanden. Geen bytes; de precieze matchingoorzaak is niet verder
     onderzocht of gelijkgesteld aan de datumvariant hierboven. — B

1143. **VERVOLG: de keuze van een toewijzing in de telling bouwt alle geldige paren op en gebruikt er één.**
     `tests/planning/ifcMergeKern.ts` (rond regel 351) verzamelt voor de bewerking "toewijzing erbij" elke geldige
     combinatie van taak en resource en neemt daarna de eerste. Stoppen bij het eerste geldige paar geeft dezelfde
     keuze met één zoekgang. Alleen opruimen in testcode; de uitkomst van de telling verandert niet. Gevonden door de
     review van #917 (Sol). — B

1142. **VERVOLG: twee toelichtingen bij de merge-telling beschrijven de oude stand.** Het commentaar bovenin
     `tests/planning/check-ifc-foreign-merge-telling.ts` zegt "Exit 0 = geen "anders" en elk eigen bestand schrijft
     zonder bewerking"; de poort staat daarnaast acht vastgelegde uitzonderingsbestanden toe, elk met precies de
     vastgelegde soort weigering en bronvelden (`OWN_MAY_REFUSE`). En `handoff.md` (punt 7, eis E4) zegt nog "(nu duur
     en voortgang; doorrekenen gebruikt de duuractie plus F5)", terwijl sinds #917 elke soort bewerking via de echte
     app-actie loopt. Alleen tekst; beide stonden al zo op main. Gevonden door de review van #917 (Sol). — B

1141. **VERVOLG: een bron-beginklok met tijdzone laat zich niet verplaatsen.** De gemaakte proef
     `07:30:00+01:00`–`16:00:00+01:00` opent en schrijft zonder bewerking. Het kalenderformulier accepteert een begin
     om 10:00, maar gewone opslag weigert daarna met `IfcCalendarTimePrecisionError` (`IFC_CALENDAR_TIME_PRECISION`,
     600 minuten), zonder nieuwe bytes; de planner krijgt de bestaande opslagfout. De writer kan de gewijzigde grens
     niet met haar bronzone schrijven en weigert bewust dat zoneverlies. Geen bewezen releasebestand; gemeten bij
     fase 1c, PR 1. Een eindbewerking met een ongewijzigde bron-beginklok met zone en een zoneloos einde is wel tot en
     met heropening zonder OPS-markeringen beproefd. Geen writer- of lezerwijziging in deze PR. — B

1140. **VERVOLG: een passende scalaire werkdag wordt bij openen een halve minuut langer.** `repairCalendar` in
     `src/state/migrations/minuteModel.ts` rondt het doel af met `Math.round(hoursPerDay * 60)`. Zonder pauze wordt
     08:00–15:30:30 met `WorkEndHour = 15.508333333333333` en 7.508333333333333 uur (450,5 minuten) daardoor 08:00–15:31
     ([480,931]): het afgeronde doel 451 is groter dan de passende spanne 450,5. Met `SimpleBreakDuration = 0` gebeurt
     dit niet. Dit openen is gelijk op main, 156953509 en d19dcd89f; het komt niet door #910. `repairs` legt `extendEnd`
     vast; de planner krijgt een blijvende informatiemelding `minuteModelCalendarRepaired`, zonder de tijden in de
     melding. Gewone opslag schrijft het verlengde `WorkEndHour` en heropent op 15:31, terwijl #910 de standaardperiode
     letterlijk op 15:30.5:00 houdt. Zelf nagegaan in fase 1c, PR 1, na de gerichte Sol-review van #910. Niet in deze PR
     opgelost. — B

1138. **VERVOLG: de vastgelegde main-uitkomsten van de oude-kopvergelijking zijn grotendeels opmaak.**
     `tests/planning/fixtures/oude-kop-main.json` (6.030 regels, 172.730 bytes) legt per gemaakte kop vast wat main
     doet; `tests/planning/ifcOudeKopVergelijking.ts` vergelijkt de branch daarmee. Dezelfde JSON past zonder verlies
     op ongeveer 102 regels en 132.938 bytes (één geval per regel). Alleen opruimen; het bestand is nodig als vaste
     verwachting zonder netwerk. Gevonden door de review van #916 (Sol, ronde 3). — B

1137. **Met de flag aan opgelost in #914; met de flag uit blijft dit bestaande schuld bij 1061.** Het gemaakte
     reviewerbestand met de oude eigen kop, ruim 70 KiB in het auteurveld (boven de grens van 65.536 bytes) en
     een wand in de tweede datasectie is niet herkenbaar als oude kop. Met `ifcForeignContent` uit opent het nog
     steeds met twintig taken; `saveFile()` schrijft één keer en de wand verdwijnt, precies zoals op main (1061).
     Met de flag aan weigert de terugval vóór documentactivatie met `IFC_FOREIGN_OPEN_REFUSED`, reden `scanner` /
     `tekst-zonder-einde`: nul taken, nul writes en alle bronbytes intact. Gemeten met het oorspronkelijke bestand
     `review-916-sol/lange-auteur-wand-tweede-sectie-bron.ifc`, SHA-256
     `b824f45f24cd49caa2fb427036062d8da680c35f08434ae16357a303b9e8e482`; de open-proef reconstrueert exact die bytes
     en bewaakt beide flagstanden. Geen uitbreiding van de kopherkenning of wijziging van de tekstlezer. Hoort bij
     1054/1061; de oorspronkelijke VERVOLG kwam uit de review van #916 (Sol, ronde 3). — B

1042. **VERVOLG: een mijlpaal met `P2DT0H` krijgt een duur, met `P2D` niet.** `src/services/ifc/ifcReader.ts:1620`
     (`applyTaskTimeRecords`, #871) zet de duur met de dagen erbij opnieuw, nadat de lezer hem voor een mijlpaal op nul
     zette. Proef van Terra (review van #871, ronde 2), dezelfde taak op een kalender van 8 uur per dag: `P2D` geeft een
     mijlpaal van 0 dagen, `P2DT0H` een mijlpaal van 960 minuten (2 dagen), en de planner rekent die als taak met duur.
     Richting: beide vormen gelijk behandelen, met een test voor een gemarkeerde mijlpaal met duur. Uit #871
     (GPT-6.1-Terra, xhigh, BEVESTIGD, VERVOLG). — B

1043. **VERVOLG: bij `P1DT` wordt de duur `null`.** Bij een onvolledig tijddeel geeft `isoDurationToMinutes` `null`; de
     code van #871 in `applyTaskTimeRecords` (`src/services/ifc/ifcReader.ts`) schrijft die waarde met een
     TypeScript-assertie (`!`) toch weg als `durationMinutes`. Proef van Terra: `null` en een afgeleide duur van 0, waar
     de bestaande dagwaarde had moeten blijven. `P1DT` is geen geldige ISO 8601-duur. Richting: een echte `null`-controle
     vóór de toekenning, in plaats van de `!`. Uit #871 (GPT-6.1-Terra, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B

1044. **VERVOLG: de test van knownbug 1027 werkt alleen vanuit de map van de repo.**
     `tests/planning/check-adapters-hours.ts:317` leest `public/examples/showcase-appartementencomplex.ifc` met een
     relatief pad. Vanuit `/tmp` geeft de gerichte run `ENOENT` (exit 1); vanuit de repo is hij groen (318 controles).
     Richting: het bestaande `HERE` gebruiken (`join(HERE, '..', '..', 'public', 'examples', …)`). Uit #871
     (GPT-6.1-Sol, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B

1049. **VERVOLG: de scanner achter de flag `ifcForeignContent` kent 16 vormen van de DATA-sectiekop niet.** De tabel
     `DATA_KOP_VORMEN` in `tests/planning/ifcDoelBestanden.ts` markeert ze met `scannerWeigert`: kleine letters
     (`data;`, `data(…);`, `endsec;`), een stuurteken midden in `DATA` of `ENDSEC` (regeleinde, tab, U+007F), de
     afdrukcodes `\N\` en `\F\` als scheiding, een regeleinde in `/*` of `*/` vóór de kop, een ANCHOR-sectie, en
     `\S\'` in de naam van de kop (de scanner meldt `tekst-zonder-einde`). Met de flag aan weigert
     `src/services/ifc/foreign/stepScanner.ts` het bestand en valt `ifcBytesRoute.ts` terug op de gewone route. Die opent
     zoals main: een bestand met een model weigert als gebouwmodel, een planning zonder model met een andere kop dan
     `DATA;` opent niet (knownbug 1061). De flag staat in de app nog uit; volgens het besluit van Ethan (10 november 2026)
     krijgt hij een schakelaar in Experimenteel, en dan raakt dit een planner. Richting: één lezer voor de kop, vóór fase
     1b. Uit #870 (review ronde 5 en 6, GPT-6.1-Sol en GPT-6.1-Terra, VERVOLG). — B

1100. **VERVOLG: met de flag opent een verstopte wand vóór een V-stuk nog.** De scanner hangt commentaar vóór een
     entiteit aan het volgende stuk (`src/services/ifc/foreign/stepScanner.ts`, kop), en `readerBytes`
     (`src/services/ifc/foreign/ifcBytesRoute.ts`) laat de V-stukken weg uit de tekst voor de lezer. Staat
     `/* a *⏎/ #999999=IFCWALL(…); /* b */` vlak vóór een V-stuk, dan ziet de grammatica de wand niet. Gemeten in de review
     van #881: `eigen-plus-model.ifc` met de wand vóór `#324` (V) weigert zonder flag en opent met de flag (20 taken, vreemd
     deel); `fix3-twee-data.ifc` met de wand na het tweede `DATA;` opent met de flag (57 taken). Geen dataverlies in fase
     1a: de wand zit in de V-bytes, die de bron letterlijk bewaart, en met een vreemd deel is elke write geblokkeerd.
     Het botsende `#id` (een nieuw `#id` van de merge-writer gelijk aan dat van zo'n verstopte entiteit) is opgelost in
     #867 (fixronde 8): het eerste nieuwe id begint boven het hoogste `#<cijfers>` in elk stuk dat de merge letterlijk
     overneemt, ook in commentaar en strings (`highestHashNumber` in `src/services/ifc/foreign/mergeWriter.ts`; test
     `check-ifc-foreign-strikt.ts`, "geen dubbel `#id`"). Wat blijft: met de flag opent zo'n bestand nog. Uit #881
     (review ronde 1, Claude Opus 5.5, BEVESTIGD, VERVOLG). — B

1052. **VERVOLG: de oude leeslus kan inhoud missen, ook bij precies het oude OPS-kopsjabloon.**
     #916 deelt één herkenning tussen scan, doelcontrole en datasectievinder. Alleen het gemeten LF/IFC4X3-sjabloon,
     met geldige datum en vaste velden, mag de drie vrije plaatsen maskeren en DATA na de vaste kop kiezen.
     Sinds fixronde 2 gebeurt dat niet bij een mogelijk entiteitsbegin (`#` + woord-id + ASCII-witruimte + `=`),
     commentaarmarkeringen of quote/veldgrenzen, ook met tussenruimte (`' ,`, `' )`, `( '`, `, '`). Een losse apostrof
     en DATA;/ENDSEC; zonder zulke inhoud blijven ondersteund. Dezelfde functie geeft voor onveilige vrije tekst
     uitsluitend de bestaande route van main terug: geen maskering of nieuwe leesgrens; de doelcontrole ziet zo ook
     Sols geïnjecteerde wand. Dit bewijst geen herkomst. De strenge scan houdt voorrang: een al streng leesbare kop
     houdt de gewone uitkomst, ook als hij extra velden bevat. Er is geen algemene claim dat elke extra veldvorm
     'unreadable' is. Wat blijft: de bestaande lus van parseSTEP kan model- of vreemde gegevens missen (1050/1061);
     de herkenning is geen algemene oplossing daarvoor. De gemaakte-koppentabel van #916 toetst per instelling
     gelijkheid met main, herstel van een leeg main-project, of uitsluitend een veiligere opening van vreemde inhoud.
     Die laatste uitkomst vereist de volledige planning, bytegelijke bronregistratie en nul writes bij zowel Opslaan
     als Opslaan als; ook het bronbestand blijft bytegelijk. Main moet die opening weigeren of die vreemde inhoud
     wegschrijven. Iedere andere afwijking faalt. Uit #870; afgebakend door #916 fixronde 2. — S

1054. **VERVOLG: wat na #870 overblijft bij de grammatica en de doelcontrole.**
     Een niet-leesbaar doel via site, handle of Tauri is sinds #915 getoetst en weigert met de flag aan. (2) Regeleinden en andere stuurtekens in de vrije velden blijven buiten
     de gedeelde herkenning. De 64-KiB-grens is in #916 fixronde 2 hersteld voor alle drie gebruikers, op precies de
     maat van main: UTF-8-bytes vanaf het bestandsbegin t/m de LF na FILE_NAME, inclusief de vaste stukken. Tot en
     met 65.536 bytes kan die regel herkend worden; daarboven geen uitzondering, dus de gewone route van main.
     De regels erna (FILE_SCHEMA/ENDSEC/DATA) tellen niet mee in die grens. Dit is ook als tekst dezelfde bytegrens,
     niet een grens in UTF-16-tekens. Net onder/op/boven de grens zijn ASCII en meerbyte-tekst beproefd, in één stuk
     en in stukken van 1 B, 7 B en 64 KiB. Een lange gewone geldige kop kan de strenge route blijven volgen. Een
     kapotte auteursregel van ruim 70 KiB geeft, zoals main, 'unreadable' als doel: ook met een wand in de tweede
     sectie of een vreemde propertyset. De twee nieuw overschrijfbare doelen van fixronde 1 zijn daarmee dicht.
     Sinds #915 toetst de doelcontrole met de flag aan ook de volledige C/A/V-indeling; ook een gesloten doel met
     alleen een vreemde propertyset blijft beschermd. Een geopend document met geregistreerd vreemd deel houdt de bestaande opslagblokkade, ook bij Opslaan als.
     (3) De grammatica kent nog niet elke vorm van de
     norm: geen handtekeningsectie na de laatste datasectie, geen constante namen (`#NAAM`, `@NAAM`). Een geldig bestand
     met zo'n vorm breekt, en weigert dan als doel. (4) De tabel van de kopvormen (`tests/planning/ifcDoelBestanden.ts`)
     heeft `\N\` en `\F\` vóór `(` en `;`, maar niet tussen de parameters (`DATA('deel'\N\,('IFC4X3_ADD2'));`).
     Uit #870 (ronde 7 en 8, GPT-6.1-Terra en GPT-6.1-Sol, BEVESTIGD, VERVOLG). — B

1061. **VERVOLG: een geldig bestand leest `readIFC` op een paar plekken anders dan de norm; precies zo op main.** `readIFC` (`src/services/ifc/ifcReader.ts`) opent precies zoals main (besluit Trias, review van #870 ronde
     10), behalve de exact herkende oude OPS-kop sinds #916: daarvoor staat DATA na het vaste kopsjabloon, ook als naam/auteur/bedrijf DATA; of ENDSEC; bevatten. Voor alle overige bestanden: het eerste `DATA;` op codeniveau (`src/services/ifc/stepDataSection.ts`), en de lus van `parseSTEP` tot de
     eerste `ENDSEC;`. De grammatica van het hele bestand (`src/services/ifc/stepFileGrammar.ts`) beslist alleen over
     een model. Gemeten op main (9ee06bb71) en op de tak, met `showcase-verbouwing-eengezinswoning.ifc`; beide gelijk:
      1. `#4⏎8` (een regeleinde midden in een verwijzing): voor de norm `#48`, voor de lus geen verwijzing. Opent met 20
         taken, maar taak "1. Preparation" krijgt een andere duur. Zo ook `IFC⏎TASK`: die taak ontbreekt.
      2. `FILE_SCHEMA((/*x*/'IFC4'))`: opent met 20 taken, zonder schema uit de kop.
      3. `\PB\\S\!` in een naam: de app toont "¡"; volgens de norm is het een teken uit ISO 8859-2.
      4. Een regeleinde in een string: de naam blijft "Prepa⏎ration"; de norm laat stuurtekens weg.
      5. Een andere sectiekop dan `DATA;` (`DATA ;`, `DATA('deel',('IFC4'));`, kleine letters, commentaar of een
         regeleinde ertussen): de planning opent niet (`no-data-section`). De doelcontrole schrijft er wel over: het
         hele bestand past in de grammatica, zonder model. Sinds #915 vereist het doel ook een geslaagde C/A/V-scan;
         de bekende scannerWeigert-vormen worden veilig geweigerd (1134).
      6. Meer datasecties: `readIFC` leest alleen de eerste. Een model in een latere sectie weigert (de grammatica ziet
         het); taken in een latere sectie ontbreken. Zonder flag (nu altijd in de app) opent zo'n planning dus met een
         deel van de taken, en Ctrl+S wist de rest; zo ook op main. Alleen met de flag `ifcForeignContent` draait de
         doelcontrole. Sinds #915 vindt de aanvullende C/A/V-scan ook het vreemde deel achter de eerste sectie,
         of weigert hij veilig als 'unreadable'; ook bij de oude kop van #916.
      7. De grammatica ziet een model alleen tot het punt waar het bestand breekt. Breekt een bestand in de eerste
         sectie (bijvoorbeeld `IFCREAL(1E5)` of een harde spatie na `DATA;`) en staat er een wand in een latere sectie,
         dan opent het met de taken van de eerste sectie, zoals main. Als doel: 'unreadable' voor een vreemd bestand,
         maar vóór #915 'no-model' bij precies het oude LF/IFC4X3-kopsjabloon van #916 (de bestaande leeslus). Sinds
         #915 mag alleen een geslaagde C/A/V-scan zonder vreemd deel schrijven; een scanfout weigert. Gemeten door
         de review van #870, ronde 11; doelgedrag afgebakend door #915.
     Richting: de lus van `parseSTEP` de tokens van de grammatica laten gebruiken (zie ook 1050). Uit #870 (review
     ronde 9 en 10, GPT-6.1-Terra; ronde 11, Claude Opus 5.5; BEVESTIGD, VERVOLG; besluit Trias). — B

1153. **VERVOLG: de lagkalenderproef onderscheidt voorganger en project onvoldoende.**
     `tests/planning/check-ifc-dagenmaat.ts` geeft beide een dagmaat van 8 uur. Een verwisseling blijft dan groen.
     De aanvullende reviewproef met 6, 10, 8 en 24 uur gaf bij `P1DT2H` correct 480, 720, 600 en 1560 minuten,
     ook in de oude lagindeling. Richting: die verschillende dagmaten in de bestaande regressie opnemen.
     Uit #892, review ronde 3 (GPT-6.1-Sol, xhigh, BEVESTIGD, VERVOLG). — B

1154. **VERVOLG: commentaar over de IFC-duurvormen loopt achter op de lezer.**
     `src/services/ifc/foreign/durationForms.ts` beschrijft nog afronding van seconden en de oude spelings- en
     laginterpretatie. De lezer
     leest tijdslots inmiddels exact; de conservatieve lijst zelf blijft veilig (1152). Richting: de uitleg
     bijwerken en het verschil tussen leesgedrag en de toegestane bronvormen voor schrijven toelichten.
     Uit #892, review ronde 3 (GPT-6.1-Sol, xhigh, BEVESTIGD, VERVOLG). — S

1155. **VERVOLG: een tijdlag zoekt opnieuw lineair door alle taken voor de lagkalender.**
     `readIFC` in `src/services/ifc/ifcReader.ts` gebruikt `tasks.find` in de kalendercallback per tijdlag,
     ook als de duur geen dagdeel draagt. De herhaling is bevestigd; een merkbare vertraging is niet gemeten.
     Richting: één taakindex voor de callback en de kalender alleen opzoeken wanneer het dagdeel nodig is.
     Uit #892, review ronde 3 (GPT-6.1-Sol, xhigh, BEVESTIGD, VERVOLG). — B

1152. **VERVOLG: de foreign-merge weigert enkele duurvormen die de lezer inmiddels exact leest.**
     `src/services/ifc/foreign/durationForms.ts` houdt de bestaande conservatieve lijst: onder andere komma's,
     fracties van minuten, een tijddeel in speling en een gemengde werkdag-lag blijven bij opslaan geweigerd.
     De gewone IFC-lezer verwerkt deze vormen exact; de merge doet geen onveilige schrijfpoging.
     Richting: de lijst per slot verruimen, met bewijs dat de bronwaarde ook na een bewerking exact blijft.
     Vastgelegd bij de duurfix voor 1028, 1029 en 1033–1035; `check-ifc-duurvormen.ts` legt de grens vast. — B

1150. **VERVOLG: de doelcontrole na #870 is trager dan op main, en er kan wat weg.** Gemeten in de review van #870,
     ronde 11 (Node, gedeelde machine). De doelcontrole (mediaan van 5 runs; alleen met de flag): een geldig bestand
     van 15 MiB zonder model kost op main ongeveer 100 ms, op de tak ongeveer 630 ms; van 20 MiB 125 ms tegen 880 ms.
     Oorzaak: `findPass` in `src/services/ifc/foreign/targetModelScan.ts` stuurt elk byte door de kop, de prefix en de
     grammatica, en daarna nog door de lus van main. `readIFC` op `showcase-appartementencomplex.ifc` (mediaan van 30
     runs; bij elk openen, ook zonder flag): 38,5 ms tegen 50,8 ms, door de extra pas van de grammatica. Richting: zodra `mainEnd` en de herkomst vaststaan alleen de
     grammatica voeden, met de sprong over strings en commentaar (zie ook 1017). Verder: commentaar beschrijft
     'unreadable' nog als "geen datasectie" (`foreignSourceTarget.ts`, `ifcForeignGuard.ts`, `fileTools.ts`), terwijl
     het nu ook een kapot bestand of meer datasecties betekent; `failedAt` en `lexBack` in `stepFileGrammar.ts` zijn
     overbodig, en de getter `state` gebruikt alleen de test; de FNV-tabel van de modeltypes staat in `stepFileGrammar.ts`,
     in `targetModelScan.ts` en in `check-ifc-target-model-scan.ts`, en `MODEL_TYPE_MAX` (grammatica) en `TYPE_MAX`
     (doelcontrole) zijn dezelfde grens. Richting: één export uit `ifcBuildingModelTypes.ts`. Uit #870 (ronde 11 en
     12, Claude Opus 5.5, BEVESTIGD, VERVOLG). — B

1045. **VERVOLG: crashherstel telt een letterlijke keuze die nooit naar het eigen bestand is opgeslagen.** De herstelkopie
     wordt met de writer geschreven; bij een urentaak staat daar `LiteralTimes` in. Na herstel leest de app die kopie als
     een geopend bestand en neemt de kalender op in `ifcLiteralCalendarIds`, ook als het eigen bestand hem nooit letterlijk
     had. Volgens het besluit van Trias (10 november 2026) telt een kalender die letterlijk werd maar nooit zo is
     opgeslagen niet. Gevolg: na herstel, wissen van de urentaak en opslaan blijft de kalender letterlijk; er gaan geen
     tijden verloren. De hersteltest (`tests/planning/check-recovery-content.ts`, regel 324) sluit het veld helemaal uit, en
     een positieve controle voor een kalender die bij het openen al letterlijk was, ontbreekt. Richting: de keuze apart in
     het herstelmanifest bewaren, of bij herstel alleen de keuze van het eigen bestand nemen; en de positieve test. Uit #872
     (ronde 2 en 3, GPT-6.1-Terra en GPT-6.1-Sol, BEVESTIGD, VERVOLG). — B

1046. **VERVOLG: vier gaten in de tests van knownbug 1026.** In `tests/planning/check-ifc-literaltimes-behoud.ts`:
     (1) §5 test geen kalender-id dat na IFC Toepassen een andere kalender wordt (Sols proef met verwisselde id's gaf
     16:00, dus goed, maar staat niet als test); (2) de pariteit in §3 vergelijkt opslaan met en zonder het nieuwe veld,
     niet met de writer van main (Sols proef: zes gevallen met dezelfde SHA-256); (3) §6c roept `serializeForSave` en
     `markAutoSaveVersionSaved` zelf aan in plaats van de AutoSave-controller (§7c gebruikt de echte controller wel);
     (4) de MCP-test in `tests/mcp/cases-doc-file.ts` controleert dat `planner_export_ifc` onder de schrijflock schrijft
     en vastlegt, maar start geen echte AutoSave ertegen (de app-routes doen dat wel, §7c); (5) §7i test de
     download-terugval na een geweigerde kiezer alleen met IFC-tekst, niet met bytes (`saveBytesDialog`) en niet met het
     voortgangsblad (dat terecht geen broncontrole krijgt).
     Daarnaast, alleen vermoed (Terra, ronde 8, VERMOED, zekerheid midden): na de doelcontrole wacht de web-route nog op
     `createWritable()` (`src/services/fileAccess/webBackend.ts`) en schrijft dan de eerder gemaakte inhoud. Verandert de
     planning in die wachttijd, dan krijgt de export misschien oude inhoud. Niet nagegaan of dat in een echte browser kan.
     Uit #872 (ronde 1 tot 8, GPT-6.1-Sol en GPT-6.1-Terra, BEVESTIGD, VERVOLG). — B

1047. **VERVOLG: een export naar een ander bestand op Windows kan als "het eigen bestand" tellen.**
     `exportHitsOwnFile` (`src/state/savedLiteralCalendars.ts`) telt een onbekende bestandsidentiteit als hetzelfde
     bestand. Op Windows geeft plugin-fs geen `dev` en `ino` (`src/services/fileAccess/fileIdentity.ts`), dus elke
     IFC-export naar een ander bestand legt de letterlijke kalenders vast: naar een bestaand bestand, en ook naar een
     nieuw bestand (de controle komt na het schrijven, dan bestaat het al; Sol, ronde 5). Daarna blijft de kalender letterlijk
     in het eigen bestand, ook als hij daar nooit zo stond. Er gaan geen tijden verloren (de writer schrijft echte tijden),
     maar het wijkt af van het besluit van Trias. Richting: de identiteit op Windows betrouwbaar maken, of de afwijking
     vastleggen met een test. Uit #872 (ronde 4 en 5, GPT-6.1-Terra en GPT-6.1-Sol, BEVESTIGD, VERVOLG). — B

1048. **VERVOLG: IFC Toepassen bewaart een letterlijke keuze die nog nooit is opgeslagen.** IFC Toepassen
     (`fileSlice.ts`, de samenvoeging met `mergeLiteralCalendarIds`) neemt de letterlijke kalenders uit de toegepaste
     tekst over. Voeg een urentaak toe, pas de gegenereerde IFC-tekst toe, wis de taak en sla voor het eerst op: de
     kalender blijft letterlijk, hoewel hij nooit zo is opgeslagen. De samenvoeging zelf was een eis van de review (de
     keuze wordt nooit kleiner); de twee regels botsen hier. Geen tijdverlies. Richting: bij Toepassen alleen de keuze van
     vóór het toepassen houden, plus wat de toegepaste tekst al uit het eigen bestand had; en een test voor deze
     volgorde. Uit #872 (ronde 4, GPT-6.1-Terra, BEVESTIGD, VERVOLG). — B

1051. **VERVOLG: het ontwikkelpad `saveToPathWithIO` legt de letterlijke kalenders niet vast.**
     `src/utils/devBridge.ts:89` schrijft met `writeIFC`, zonder `recordLiteralCalendarsWritten`. Gezien (GPT-6.1-Sol):
     `showcase-verbouwing-eengezinswoning.ifc`, een urentaak toevoegen, via dit pad naar het eigen bestand schrijven, de
     taak wissen en opnieuw schrijven: `LiteralTimes` verdwijnt en 19 eindtijden verschuiven (`1. Preparation` van
     16:00 naar 07:00). Alleen in de ontwikkel- en benchmarkomgeving; de productie-app laadt dit pad niet
     (`src/main.tsx:75`). Richting: `writeIFCWithChoices`, `exportHitsOwnFile` en `recordLiteralCalendarsWritten`, zoals
     de export. Het pad schrijft bovendien buiten de gedeelde schrijflock (`runProjectFileWrite`), dus een AutoSave of
     export kan er tussendoor schrijven (ronde 7, GPT-6.1-Sol). Uit #872 (ronde 4, GPT-6.1-Sol, BEVESTIGD, VERVOLG). — B

1251. **VERVOLG: een getal in e-notatie komt verkeerd terug uit de CSV.** `csvWriter.ts:144,155` maken van
     `toString()` met een komma bijvoorbeeld `"1,5e-7"`; `csvReader.ts:221` stopt bij de `e` en leest 1,5. Ook
     `-2.220446049250313e-16` komt terug als −2,22 dagen speling. De solver maakt zulke waarden vrijwel zeker niet; een
     geïmporteerde vastgelegde speling of duur mogelijk wel (niet nagegaan). Richting: één hulpje voor vaste notatie dat
     ook de drie `.replace('.', ',')` vervangt, of de lezer een exponent laten toestaan. Uit de review van #876
     (Opus 5.5, xhigh, mechanisme BEVESTIGD, voorkomen VERMOED laag, VERVOLG). — B

1254. **VERVOLG: een getypte komma-lag zonder eenheid in de CSV wordt een tweede voorganger.** `3FS+1,5` geeft de
     relaties "3FS+1" en "5"; bestaat taak 5, dan ontstaat stil een verkeerde relatie. Dat gedrag bestond al en de test
     legt het vast (`check-csv-import.ts:274`), maar met de komma als gewone notatie typen Nederlandse gebruikers het
     vaker. Richting: noemen in de gids (1253) of een melding bij inlezen. Uit de review van #876 (Opus 5.5, xhigh,
     BEVESTIGD, VERVOLG). — B

1255. **VERVOLG: opruimen in de CSV-test van #876.** `tests/planning/check-csv-import.ts:246` schrijft de hele CSV
     naar elke CI-log (`console.log('Issue 873 CSV…')`); regel 253 bewijst het citeren van een komma niet, want de `;`
     in die tekst laat al citeren (`cells[4] === '"6,5"'` bewijst het wel); regel 267 herhaalt de implementatie
     (`formatLagShort(...).replace('.', ',')`). Uit de review van #876 (Opus 5.5, xhigh, BEVESTIGD, VERVOLG). — B

1256. **VERVOLG: de komma-normalisatie in de CSV-lezer kan twee voorgangers samenvoegen.** `src/services/csv/csvReader.ts:176`
     leest `1FS+1,2d` sinds #876 als één relatie vanaf `1` met 1,2 dag lag. Bestaan er taken met WBS `1` en `2d`, dan las
     de lezer vóór #876 twee relaties (vanaf `1` met 1 dag lag, en vanaf `2d`); de tweede verdwijnt nu zonder melding.
     Alleen bij een lijst zonder spatie na de komma en een WBS-code die op een getal met eenheid lijkt; een OPS-export
     schrijft `, ` en houdt zijn betekenis. Richting: een melding als beide lezingen naar bestaande WBS-codes wijzen, of
     de normalisatie laten vallen samen met 1250. Uit de review van #876 (GPT-6.1-Sol, xhigh, BEVESTIGD, VERVOLG). — B


1257. **VERVOLG: uitleg verwijst nog naar de oude CSV-exportnaam.** `public/docs/nl/howto-exporteren.md:22`
     en de Engelse gids noemen nog CSV (;) en CSV (puntkomma-gescheiden), terwijl het menu sinds de systeemnotatie-fix
     kortweg CSV toont. Ook `src/i18n/locales/nl/common.json` (`formatNotice.formats.csv.save`, getoond in
     `FormatNoticeDialog.tsx`) en de uitleg over rekenprofielen gebruiken de oude naam. Bij en-US belooft die bovendien
     het verkeerde scheidingsteken. Richting: deze verwijzingen consequent CSV noemen, nl/en samen aanpassen en de
     bronstempels voor gewijzigde UI-tekst bijwerken. Uit de review van de CSV-systeemnotatie (GPT-6.1-Sol, xhigh,
     BEVESTIGD, VERVOLG). — B

1258. **VERVOLG: het commentaar bij de CSV-lagparser beschrijft de oude schrijver.** `src/services/csv/csvReader.ts:166`
     zegt dat nieuwe exports komma-lags schrijven en oude exports een punt. Sinds de systeemnotatie-fix schrijft de
     export juist weer een punt, voor oudere lezers. De parser werkt; alleen het commentaar klopt niet. Richting:
     benoem dat de komma-normalisatie de exports uit v2026.47.0 en handinvoer ondersteunt, terwijl nieuwe exports een
     punt schrijven. Uit de review van de CSV-systeemnotatie (GPT-6.1-Sol, xhigh, BEVESTIGD, VERVOLG). — B

1130. **VERVOLG (#804, T1): browserhandles kunnen een nieuwe IFC-naam niet exclusief plaatsen.**
     `FileSystemFileHandle.createWritable()` heeft geen `createNew` bij de uiteindelijke plaatsing;
     een leeg bestand of een voorafgaande controle sluit een intussen verschenen bestand niet uit.
     De strikte delen-ingang weigert een handle getypeerd vóór elke write; de webdialoog downloadt
     een Blob, ook als FSA beschikbaar is. Getoetst in `check-file-ifc-bytes.ts`; geen echte browserrun.
     Richting: download behouden totdat de browser een passende exclusieve primitief biedt.
     Contract: https://fs.spec.whatwg.org/#api-filesystemfilehandle-createwritable. — B

1131. **VERVOLG (fase 2, #804, E32): lokale byte-opslag heeft nog geen exclusieve vervanging met bronhash.**
     T1 laat alleen een nieuw einddoel toe; een bestaand doel blijft geweigerd.
     Verplicht vóór de flag aan mag: het gewone vervolg Opslaan als → Ctrl+S op het zojuist gemaakte bestand
     moet kunnen, net als bronherstel (1112). PR 11a meldt nu waarom dit nog weigert en verwijst naar Opslaan als.
     Plugin-fs-rename vervangt bestaande bestanden en is daarvoor ongeschikt. Onderzoek van 16 november 2026: zes
     stappen.
     1. Klaar (stap 1): de inhoudscontrole van het eigen doel (`sourceTargetContent`, pad en handle, in stukken van
        1 MiB) en herstel in twee stappen (`pendingSha256` optioneel in manifest 5, `replaceWithRecoveryPending`).
     2. Klaar (stap 2): Ctrl+S in de browser via de handle (Chrome, Edge), achter de flag: de uitzondering "eigen doel"
        in `refusedWriteTarget` (alleen een handle), de inhoudscontrole vóór de merge en vlak vóór `close()`, de
        vervanging in `replaceWithRecoveryPending`. De desktop (een pad) weigert nog zoals voorheen en wacht op stap 3
        tot en met 5.
     3. Gebouwd (stap 3, #972): het Rust-commando `place_file_exclusive` (`src-tauri/src/commands/place_file.rs`) en
        de TS-ingang `placeFileExclusive.ts`; sinds stap 4 gebruikt door de route naar een nieuwe naam. De grens van het commando (besluit van de
        technisch beslisser, 16 november 2026) staat bovenaan `place_file.rs` en in ontwerp §4.10: nooit een bestaand
        doel vervangen, nooit een pad dat plugin-fs weigert (de padteksten van de aanroeper en de echte map), een fout
        van de stap blijft een fout, na de stap hoogstens één verplaatsing en geen herstel. Op Unix blijft een venster
        tussen controle en stap (1799). `rust-tests.yml` draait `cargo test place_file` op Ubuntu 22.04, macOS en
        Windows (aantallen in #972), ook wissels vóór en na de echte stap, een harde link op het doel en dezelfde
        invoer door de IPC naar plugin-fs `rename` en dit commando. Elke controle kreeg een mutatie die haar eigen
        proef rood maakte.
        Sinds 18 november 2026 weigert het een bron met meer dan één naam (`refused`/`hard-linked`, het aantal van
        de open bron, ook op Windows); nul namen geeft `source-changed` (#996).
     4. Klaar (stap 4, #983): Opslaan als, Exporteren → IFC en `planner_export_ifc` naar een nieuwe naam op de
        desktop (`writeNewUserBytes` in `atomicWrite.ts`). De merge geeft één buffer (`PreparedIfcWrite.bytes`); de
        route schrijft die met `createNew` in één aanroep naar `save-<id>.ops-save.tmp` in dezelfde map en zet dat met
        `place_file_exclusive` op de naam. `placed` en `dir-not-synced` zijn klaar; `target-exists` ruimt op en meldt
        dat alleen een nieuwe naam kan (dezelfde zin voor Opslaan als en Exporteren); `unsupported` en
        `refused`/`scope` ruimen op en maken het doel direct met `createNew`; een andere weigering is een fout (zonder
        opruimen bij `not-regular-file`); `source-changed` stopt zonder terugzetten of opruimen, met een eigen zin;
        `io` ruimt op en is een fout. Blijft: buiten de thuismap mag het tijdelijke bestand niet ontstaan
        (`forbidden path`) en maakt de app het doel direct met `createNew`; sinds plugin-fs 2.7.1 (#978) geldt dat ook
        in een map die via een link naar buiten wijst (met 2.5.0 ontstond het tijdelijke bestand daar nog en bleef
        het staan; dat was 1754). Die weg vervangt nooit een bestand, maar een crash halverwege laat daar een onvolledig
        bestand staan; alleen de plaatsing via het tijdelijke bestand laat nooit een half einddoel achter. Na een
        crash kan een `save-<id>.ops-save.tmp` blijven staan; er is geen opruimronde bij de start. In een echte app
        is de route alleen gemeten met `planner_export_ifc` naar een nieuwe naam in de thuismap, op Linux
        (`mcp-real-app.yml`): het app-log (kanaal `nieuweNaam`) moet voor dat doel `placed` of `dir-not-synced` van
        het echte commando tonen, zonder directe aanmaak; een mutatie die direct aanmaakt maakt die proef rood.
        Opslaan als via de dialoog, Windows, macOS en de terugvalwegen zijn in een echte app niet gemeten.
     5. Ctrl+S op de desktop, in twee delen.
        a. Gebouwd (stap 5a): de vervanging als functie (`replaceOwnPathWithRecovery` in `state/ownFileReplace.ts`,
           stap 1–5 in `fileAccess/ownFileReplace.ts`): §4.10 stap 0–6 met een eigen herstelrecord per vervanging in
           de appDataDir (`fileAccess/replaceRecords.ts`; het manifest blijft versie 5), geen directe terugval, per
           uitkomst een melding. Het record blijft tot er geen hulpbestand van de operatie meer staat; bij de start en
           vóór het lezen van een lokaal pad (dialoog, neerzetten, Recent: `readOpenedTauriPath`) handelt de app het af,
           met eigendom alleen op inhoud, en met de kopie "niet opgeslagen planning". Nog door geen opslagroute
           aangeroepen.
        b. Gebouwd (stap 5b, #1008): Ctrl+S en *Opslaan* in de sluitvraag (tabblad en app) op het eigen pad lopen via
           de functie (`replaceOwnPath` in `fileSlice.ts`), binnen de ene `runProjectFileWrite` van de opslag, van de
           merge tot en met de broncommit, de laatste herstelronde en het wissen van het record; afsluiten wacht erop.
           Na de eerste herstelronde opnieuw document, opslagdoel en bron (`stopBeforeWrite`); elke andere uitkomst
           stopt met haar melding, zonder terugval; de sluitvraag sluit op de boolean van `commitSavedDocument`.
           `ifcForeignReplaceBlocked` vervalt voor het eigen pad (de uitzondering "eigen doel" geldt nu ook voor een
           pad); hij blijft voor Opslaan als over de bron van een open document en voor een bestand dat ook de bron
           van een ander open document is. Automatisch opslaan schrijft een document met een vreemd deel nog steeds
           niet; `planner_export_ifc` weigert nog steeds een bestaand pad. Niet gemeten in een echte desktopapp.
     6. Open: teksten en handleiding, met de eigenaar (de uitleg bij de flag en `ref-instellingen` zijn in 5b alleen
        feitelijk bijgewerkt; zie ook 1836).
     7. Open: Ctrl+S buiten de thuismap (nu `ifcForeignReplaceSaveAsOnly`, alleen Opslaan als; 1762).
     8. Gebouwd (stap 8, #1019; tweede deel na het besluit van de eigenaar van 19 november 2026): *Opslaan als* over een
        andere bestaande naam op de desktop (keuze 4), met de flag aan; ook de bestandskiezer van Ctrl+S bij een
        document zonder opslagdoel (fixronde 1 van #1071). Die route draagt de keuze zelf (`saveAsOnDesktop` in
        `fileSlice.ts`): de bestandskiezer geeft het pad en wat er direct na zijn terugkeer stond (`pickSaveTarget`: de
        inhoud van een gewoon bestand, `'unreadable'`, of `null` voor niets, een link of een map). De bevestiging in de
        kiezer geldt voor die gelezen versie van dat pad: ook een gewoon bestand met een gebouwmodel of C/A/V-inhoud
        wordt vervangen, zonder tweede vraag of melding (`WriteTargetDeps.chosenTarget`, alleen van deze route). Die
        waarneming beslist de route, voor elk document en elke inhoud van het doel (fixronde 2 van #1071: één
        vervangroute): een gelezen gewoon bestand gaat langs dezelfde vervanging als Ctrl+S (`replaceExistingPath` →
        `replaceOwnPathWithRecovery`, stap 0–6, hetzelfde herstelrecord), met die inhoud als verwachte inhoud
        (`vorigeSha256`), binnen de ene `runProjectFileWrite` van de opslag; een document zonder vreemd deel zonder de
        manifeststap (`documentId: null`). Een vrije naam, een link of een map gaat langs de exclusieve aanmaak. De doelcontrole
        direct na de kiezer en die na de eerste herstelronde delen één scan van de vastgelegde bytes; daarvan telt alleen
        nog een onleesbaar doel (`ifcUnreadableTargetSave`, ook een leesfout; besluit van de technisch beslisser, 20
        november 2026). Een leesbaar bestand dat geen IFC is, is een gewoon doel. Na een geslaagde vervanging is het
        document hetzelfde als na een nieuwe naam (pad, bron, niet gewijzigd, Recent). Blijft weigeren: de eigen bron
        (`ifcForeignReplaceBlocked`, die nu naar Opslaan verwijst), het bestand of de bron van een ander open document
        (`ifcForeignTargetOpenInTab`; `openDocumentsExcept` in `refusedWriteTarget`, in de kiezer en na de
        herstelronde), een symbolische link naar een modelbestand (`ifcForeignTargetSave`), een link naar een gewoon
        bestand (de exclusieve aanmaak: `ifcForeignNewTargetOnly`; met de flag uit schrijft de gewone opslag erdoor, zoals
        main), een doel dat na de kiezer een andere versie kreeg (`ifcForeignTargetChanged`; schreef een ander programma
        pas na de vergelijking van stap 2, dan blijft die versie als kopie, `ifcForeignReplaceOtherVersion`), en waar de
        vervanging niet kan (`save-as-only`: buiten de scope van de kiezer (1762), een harde link, ook op Windows via
        `nNumberOfLinks` in `place_file_exclusive`, `unsupported`, `refused`) dezelfde zin als een bestaande naam
        (`ifcForeignNewTargetOnly`), zonder terugval. Met de flag uit zijn volgorde, meldingen en bestandsaanroepen
        die van main. Of er een bestand staat, stelt de kiezer direct na zijn terugkeer
        vast (1890). Exporteren → IFC en `planner_export_ifc` (alleen met `overwrite: true`) vervangen een bestaande
        naam sinds #1179 langs dezelfde functie (`placeOnDesktop`, met `documentId: null`; besluit van de eigenaar, 21
        november 2026); het eigen bestand van het document blijft daar geweigerd. Niet gemeten in een echte desktopapp.
     Proeven van stap 1: `check-file-ifc-bytes.ts` en `check-recovery-ifc-source.ts`; van stap 2:
     `check-ifc-document-save.ts` en `settings-tabs.spec.ts` (echte OPFS-handle); van stap 3: `cargo test place_file`
     en `check-place-file-exclusive.ts`; van stap 4: `check-file-ifc-bytes.ts` (elke uitkomst van het nagebootste
     commando op echte bestanden, `nodeFileIpc.ts`), `check-ifc-document-save.ts`, `cases-doc-file.ts` en
     `run-real-app.ts`; van stap 5a: `check-ifc-own-file-replace.ts` (elke uitkomst, een ander programma tussen de
     stappen, een onderbreking na elke stap gevolgd door herstel, op echte bestanden); van stap 5b: hetzelfde bestand
     onderaan, `check-ifc-document-save.ts` en `check-app-quit-lifecycle.ts`, vanaf de productie-ingang; van stap 8:
     `check-ifc-own-file-replace.ts` deel c (vanaf `saveFileAs`, ook een crash na elke stap met een nooit geopend doel)
     en `check-ifc-document-save.ts` (zonder herstelronde). Crash, stroomuitval en externe
     padwissels in een echte app niet gemeten. — B (code/proef)

1762. **VERVOLG (#804, desktop): Ctrl+S met een gebouwmodel kan met het ontwerp niet buiten de thuismap.**
     De bestandsdialoog voegt alleen het gekozen bestand aan de scope van plugin-fs toe, niet de map
     (`tauri-plugin-dialog-2.7.0/src/commands.rs:195-212, 252-254`); een hulpbestand naast een model op een tweede
     schijf of netwerkschijf valt erbuiten (`atomicWrite.ts:71-74`). Daar kan dan alleen Opslaan als. Hetzelfde geldt
     sinds keuze 4, tweede deel (#1071), voor *Opslaan als* over een bestaand bestand buiten de thuismap: de vervanging
     kan het tijdelijke bestand niet naast het doel maken, het doel blijft bytegelijk en de melding
     (`ifcForeignNewTargetOnly`) wijst naar een nieuwe naam (review van #1071, ronde 2, twijfel (c)). Richting:
     productkeuze 1 uit het onderzoek naar 1131. **Voorwaarde (besluit van Trias, 19 november 2026): de featureflag
     gaat niet aan voordat dit punt is opgelost.** Het achterblijvende herstelrecord na zo'n weigering (was 1902) is
     opgelost in #804 stap 6. — B (code), geen proef in de app

1752. **VERVOLG (plugin-fs 2.7.1, desktop): in een map in de thuismap die via een link naar buiten wijst, schrijft Opslaan direct over het bestand.**
     Bijvoorbeeld `~/projecten` → `/data/projecten`. Sinds plugin-fs 2.7.0 toetst de scope het echte pad: de dialoog
     gaf het gekozen bestand vrij, het halffabricaat ernaast valt buiten `$HOME/**` en wordt geweigerd. `replaceUserFile`
     (`atomicWrite.ts`) valt dan terug op direct schrijven, zoals buiten de thuismap al gold. Daar is de opslag niet
     beschermd tegen een crash of een volle schijf midden in het schrijven: het bestand kan leeg of half achterblijven.
     Met 2.5.0 werd het tijdelijke bestand daar nog aangemaakt, maar mochten `rename` en `remove` het niet (die toetsten
     het opgeloste pad): de app schreef ook toen direct en het hulpbestand bleef staan (was 1755). Nu ontstaat het niet
     meer. Opslaan als met een nieuwe naam zonder extensie kost hier op Linux (GTK) twee vensters (#979: het venster
     geeft de naam met extensie zelf vrij) en schrijft daarna ook direct; op macOS en Windows vult het venster de
     extensie zelf aan en blijft het één venster. Blijft zoals onder 2.5.0: een bestand dat hier ooit zonder eigen
     toestemming voor de naam met extensie ontstond (de eerste opslag zonder extensie vóór #979), kan Ctrl+S niet
     vervangen. Proeven: `check-user-file-write.ts` blok 7 (`link buiten`: route `createNew:geweigerd` →
     `direct:geschreven`) en `check-save-dialog-extension.ts` (g), per regel van plugin-fs. Richting: dezelfde
     oplossing als 1762 (Ctrl+S overal via een tijdelijk bestand, later). Gevonden door de review van #978. — B (proef)

1764. **VERVOLG (#804, besloten): zonder vastgelegd herstelmanifest weigert Ctrl+S via de handle.**
     `replaceWithRecoveryPending` vervangt alleen als `pendingSha256` aantoonbaar in het manifest staat. Kan de app geen
     herstelronde draaien (IndexedDB geweigerd, zoals een sandbox-iframe zonder `allow-same-origin`, #582; de
     herstelvraag bij de start nog open; geen geregistreerde ronde), dan schrijft Ctrl+S met een gebouwmodel niet en
     meldt `ifcForeignReplaceNotRecorded` dat het bestand nu niet veilig vervangen kan worden en dat Opslaan als wel kan.
     Besluit (stap 2, review van #965): de weigering blijft de standaard, zonder uitzondering; een ontoegankelijke
     IndexedDB bewijst niet dat er geen herstelset is die bescherming nodig heeft. Een uitzondering vraagt een eigen
     besluit, voorwaarden en proef. Proef: `check-ifc-document-save.ts` (geen herstelronde, manifest geweigerd). — B

1765. **VERVOLG (#804, stroomuitval): het manifest met `pendingSha256` staat na stroomuitval mogelijk niet op schijf.**
     De helper wacht tot de herstelronde klaar is, maar die schrijft op de desktop zonder fsync (`recoveryStore.ts`,
     via plugin-fs) en in de browser met de standaardduurzaamheid van IndexedDB, zonder `durability: 'strict'`. Na
     stroomuitval kan de nieuwe versie op het doel staan terwijl het manifest nog de oude noemt: herstel geeft dan
     "bron ontbreekt"; er gaat niets van het bestand verloren. Bij een gewone crash van de app speelt het niet. Niet
     gemeten; of de browser standaard "relaxed" schrijft, is VERMOED. Richting: een eigen fsync voor de herstelopslag;
     die van `place_file_exclusive` (1131 stap 3) dekt alleen het verplaatste bestand en zijn map. Gevonden in stap 1
     van 1131. Geldt ook voor het vastleggen in stap 0 van de vervanging op de desktop (1131 stap 5a): het herstelrecord
     (`replaceRecords.ts`) wordt atomair vervangen zonder fsync. Na stroomuitval kan de verplaatsing uit stap 3 op
     schijf staan terwijl het herstelrecord ontbreekt; dan staat de vorige versie alleen onder `save-<id>.ops-vorige-<id>`
     en meldt de app het niet. Gevonden door de review van #991. Sinds #1071 noemt die hulpnaam het doel niet meer
     (de naam is kort en los van de doelnaam, zodat een lange doelnaam geen te lange hulpnaam geeft): wie na
     stroomuitval zonder record met de hand herstelt, ziet aan de naam niet bij welk bestand de vorige versie hoort. De
     koppeling staat alleen in het record. De app kan bij een los hulpbestand het doel niet zelf kiezen. Gevonden door
     de review van #1071, ronde 4. — S

1766. **VERVOLG (#804, tekst): de weigering bij een tweede open document met hetzelfde bestand noemt de verkeerde reden.**
     Browser. Is hetzelfde bestand met een gebouwmodel in twee tabbladen geopend, dan weigert Ctrl+S in het tweede met
     `ifcForeignReplaceBlocked`: "Opslaan over een bestaand bestand met een gebouwmodel kan nog niet veilig." In de
     browser kan dat sinds 1131 stap 2 wel; de echte reden is het andere tabblad. Er gaat niets verloren (nul bytes,
     `check-ifc-document-save.ts`). Richting: een eigen zin, of de zin algemener; met de teksten van stap 6. — B (proef)

1767. **VERVOLG (#804, niet gemeten): Ctrl+S via een handle uit de bestandskiezer in een echte browser.** De
     browserproef gebruikt een handle uit OPFS (`navigator.storage.getDirectory()`): geen toestemmingsvraag, geen
     wisselbestand naast een bestand van de planner. Niet gemeten: een handle uit `showOpenFilePicker` in Chrome of Edge
     (de vraag om schrijftoestemming, wat de browser na een crash midden in `close()` achterlaat), en de duur bij grote
     bestanden: twee volledige inhoudscontroles en de merge, alle op de hoofdthread. Richting: meenemen in de proef in
     een echte browser van 1574 en de meting van PR 6. — S

1830. **VERVOLG (#804, productkeuze): de andere downloads van een document met een gebouwmodel zetten het document nog op opgeslagen.**
     Browser, flag aan. Sinds knownbug 1768 blijft het document gewijzigd na de download die Ctrl+S geeft als de browser
     de schrijftoestemming op het geopende bestand weigert (besluit van de eigenaar, 16 november 2026). Twee andere
     downloads van zo'n document doen nog wat main doet: `isDirty` gaat uit. (1) Ctrl+S bij een document zonder handle
     (geopend via slepen of in een browser zonder bestandstoegang, zoals Firefox): elke Ctrl+S is een download van het
     volledige bestand. (2) *Opslaan als*, dat in de browser met een gebouwmodel altijd een download is (§11 punt 4).
     Geen verlies: de download is heel en het geopende bestand blijft ongewijzigd. Vraag aan de eigenaar: geldt
     "gewijzigd tot het geopende bestand is bijgewerkt" ook hier, of telt een kopie daar wel als opgeslagen? Bij (1) kan
     het geopende bestand in die browser nooit worden bijgewerkt, dus de sluitvraag zou dan altijd komen. Ook een
     document met vreemde inhoud zonder gebouwmodel (bijvoorbeeld alleen een eigenschappenset van een ander programma)
     telt een download bij geweigerde schrijftoestemming nog als opgeslagen, zoals main; of "gewijzigd tot het geopende
     bestand is bijgewerkt" ook daar moet gelden, hoort bij dezelfde vraag aan de eigenaar. Code:
     `writeActiveDocument` en `saveDocumentAsOnTurn` in `fileSlice.ts` (`commitSavedDocument` na `viaDownload`).
     Gevonden bij het bouwen van 1768. — B voor (2) (proef "download: twee volledige heropeningen" in
     `check-ifc-document-save.ts`), S voor (1) (code gelezen)
1831. **VERVOLG (#804, handleiding): de tekst bij de experimentele instelling zegt nog dat opslaan met een gebouwmodel geblokkeerd is.**
     `public/docs/nl/ref-instellingen.md` en `public/docs/en/ref-instellingen.md`, bij *IFC met gebouwmodel openen*:
     "Opslaan van een bestand met zo'n vreemd deel blijft geblokkeerd." Dat klopt niet meer: Opslaan als werkt, in de
     browser ook Ctrl+S, en Ctrl+S op de desktop volgt (knownbug 1131). Bijwerken met de handleiding van stap 6 van
     1131. Gezien door de bouwer van #1002. — B

1843. **VERVOLG (#804, melding): de kopiemelding verdwijnt vanzelf, terwijl het document gewijzigd blijft.**
     Browser, flag aan. Na de download bij een geweigerde schrijftoestemming (knownbug 1768) noemt een gewone
     informatiemelding de kopie, zoals `savedViaDownload` op main: ze verdwijnt vanzelf en wijkt in de stapel voor elke
     nieuwe melding. Er is er één voor de hele app; een nieuwe kopie, ook van een ander document, ververst haar. Het document
     blijft gewijzigd, dus de sluitvraag komt nog; alleen de uitleg over de kopie kan weg zijn. Review van #1002 ronde 2 en 3:
     een blijvende kopiemelding hield een plek in de stapel vast en verdrong samen met twee blijvende openingswaarschuwingen
     (XER of IFC2X3) de meldingen van een export. Of de melding moet blijven staan tot het kruisje, is een vraag aan de
     eigenaar bij de teksten; dan moet ze wijken voor andere meldingen zoals regel b in `uiSlice.ts` dat voor weigeringen
     doet, in plaats van een plek vast te houden. — B (proef "drie kopieën: één gewone kopiemelding" in
     `check-ifc-document-save.ts`)

1844. **VERVOLG (meldingen): drie blijvende meldingen slokken de meldingen van een export op.** Staan er drie blijvende
     informatiemeldingen (bijvoorbeeld de openingsmeldingen `duplicateIdsRenamed`, `summaryRelationsDropped` en
     `minuteModelCalendarRepaired`), dan geeft een CSV-export geen enkele melding: de store toont er hoogstens drie
     (`MAX_NOTIFICATIONS`) en gooit een nieuwe gewone melding zelf weg als er alleen nog blijvende of foutmeldingen staan
     (`uiSlice.ts`, regel c). Zo ziet de planner na een download niet waar het bestand staat en niet wat er verloren
     ging. Zo op main, niet van #1002. Gemeten op 18 november 2026 met een tijdelijke proef: drie blijvende meldingen via
     `notify`, daarna `exportAs('csv')` uit `03-kantoorgebouw-zuidas.ifc`: na afloop alleen de drie blijvende meldingen.
     Richting: een melding die de uitkomst van een handeling van de planner meldt, mag niet verdwijnen voordat hij te zien
     was. Bij drie blijvende meldingen verdwijnt ook de kopiemelding van knownbug 1768, zoals `savedViaDownload` op main.
     — B (tijdelijke proef, niet ingecheckt)

1845. **VERVOLG (#804, zeldzaam): een complexe instantie zonder modeltype telt als gebouwmodel.**
     Browser en desktop, flag aan. `hasBuildingModelEntity` (`foreignScan.ts`) leest van een complexe instantie
     (`#1=(IFCA() IFCB());`) alleen `(COMPLEX)` uit de index, niet haar deeltypen, en telt haar daarom altijd als
     gebouwmodel (review van #1002 ronde 3: het lezen van de tekst miste commentaar en kleine letters). Een bron met een
     complexe instantie zonder modeltype krijgt dus de zin "alleen de planning" bij een export, en na een download bij
     geweigerde schrijftoestemming blijft het document gewijzigd. Dat is de veilige kant; Open Planner Studio schrijft zelf
     geen complexe instanties. Richting: de index geeft de deeltypen van een complexe instantie, met de eigen tokenlezer
     van de scanner (geen tweede lezer). — S (code gelezen; de drie varianten met een wand staan als proef in
     `check-ifc-document-save.ts`)

1846. **VERVOLG (meldingen): een ververste melding houdt haar oude plek en kan direct daarna uit de stapel vallen.**
     Browser. De store vouwt een herhaalde melding samen op haar oude plek (`notify` in `uiSlice.ts`, stap 1: de positie
     blijft staan) en gooit bij een vierde melding de oudste gewone weg. Komt er tussen twee exports een andere gewone
     melding bij, dan is de ververste downloadmelding van de tweede export de oudste, en duwt de verliesmelding van die
     export haar er meteen uit: de planner ziet de naam van het gedownloade bestand niet. Scenario uit de review van
     #1002 ronde 4 (GPT-6.2-Sol), binnen enkele seconden: (1) Ctrl+S op een gewone planning via download (de eenmalige
     browseruitleg), (2) CSV-export uit een document met een gebouwmodel, (3) Ctrl+S op dat document met geweigerde
     schrijftoestemming (de kopiemelding van #1002), (4) CSV-export uit de gewone planning: de melding met de
     CSV-bestandsnaam ontbreekt, de twee verliesmeldingen staan er. De reviewer gaf dit als "[BEVESTIGD] [BLOKKEERT] Een
     geslaagde CSV-export verliest de melding met haar bestandsnaam."; Trias (wrakko) deelde het in als VERVOLG: geen
     dataverlies, het document blijft gewijzigd, de download staat in de browser, en de oorzaak zit in de meldingenstore
     van main. Zo ook op main met een willekeurige andere gewone melding in plaats van stap 3: gemeten op 18 november
     2026 met de productcode van main `3a989ffa1` (dezelfde reeks, met `notify` van een gewone melding tussen de twee
     exports): na de tweede export staan de twee verliesmeldingen en de tussenliggende melding er, de downloadmelding
     niet. Richting: een ververste melding gaat naar het eind van de stapel, in een eigen kleine PR voor alle meldingen.
     — B

1842. **VERVOLG (#804, tekst): de vraag en het vinkje "zonder gebouwmodel" komen ook bij vreemde inhoud zonder gebouwmodel.**
     Browser en desktop, flag aan. Exporteren → IFC toont het vinkje *Zonder gebouwmodel* en de vraag *Exporteren zonder
     gebouwmodel?* ("Het gebouwmodel en de gegevens van een ander programma gaan niet mee") bij elk document met vreemde
     inhoud (`hasForeignContent`: `modelPresent` in `Backstage.tsx`, `planOnlyQuestionApplies` in `prepareIfcOutput.ts`),
     ook bij een planning met alleen een eigenschappenset van een ander programma, waar geen gebouwmodel is (de modelscan
     zegt `no-model`). Geen verlies: de vraag blijft nodig, want de gegevens van het andere programma gaan niet mee; alleen
     de woorden "gebouwmodel" kloppen dan niet. Richting: de tekst laten volgen uit `hasBuildingModel` (`ifcSource.ts`,
     PR #1002), of de vraag algemener formuleren. Gevonden bij de fixronde van #1002. — S
     (code gelezen)

1769. **VERVOLG (#804, test): de browserproef "onbewerkt opslaan" kan al vóór Ctrl+S waar zijn.**
     `tests/browser/settings-tabs.spec.ts` wacht in de stap zonder bewerking op `isDirty === false`, leest dezelfde
     bytes terug en toetst dat de oude weigering ontbreekt. Opent het document schoon, dan bewijst dat niet dat er
     geschreven is. Het bewerkte deel van de proef schrijft wel andere bytes en heropent die. Richting: de begintoestand
     toetsen en wachten op een waargenomen schrijfronde, bijvoorbeeld via `lastModified` van het bestand. Niet gemeten
     door de reviewer (de run kwam niet aan de beurt). Gevonden door de review van #967. — S

1778. **VERVOLG (Rust, opruimen): `cargo fmt --check` is rood op `desktop_integration.rs` en `mcp_bridge.rs`.**
     Gemeten op de basis van #972 (`44ebc95d9`): rustfmt wil op vijf plekken in `mcp_bridge.rs` en op drie in
     `desktop_integration.rs` anders afbreken (standaardinstellingen, geen `rustfmt.toml`). Geen CI-job draait
     `cargo fmt --check`, dus het valt niemand op. Richting: één opmaakcommit, daarna eventueel een fmt-stap in CI.
     Uit 1131 stap 3. — B (gemeten)

1779. **VERVOLG (#804, Windows): `place_file_exclusive` kan een alleen-lezen bestand niet als `from` gebruiken.**
     Op Windows opent het commando `from` met lees-, schrijf- en verwijderrecht (`FlushFileBuffers` vraagt schrijfrecht,
     de hernoeming via de handle `DELETE`) en zonder `FILE_SHARE_DELETE`; een bestand met het kenmerk alleen-lezen geeft
     dan `io` (niets verplaatst). Een ander programma dat het bestand open heeft zonder delen, geeft ook `io`. Dat raakt stap 3 van §4.10 (het
     doel opzij zetten) bij een alleen-lezen doel; opslaan stopt dan veilig. Verwant aan 162. Niet gemeten (geen
     Windows hier). Uit 1131 stap 3. — S

1795. **VERVOLG (#804, netwerkschijf): een hernoeming kan een fout geven nadat ze toch gebeurde.**
     Op NFS kan een herhaald verzoek na een verloren antwoord `EEXIST` of `ENOENT` geven terwijl de eerste poging de
     naam al verplaatste. `place_file_exclusive` vangt dat niet: een fout van de stap blijft een fout (`io` of
     `target-exists`), ook als de bron daarna op het doel staat. Een poging om het te vangen gaf bij een harde link van
     de bron op het doel een valse `placed` (review #972, ronde 2). Stap 4 en 5 moeten na zo'n fout dus niet aannemen
     dat de hulpnaam nog bestaat. De proef `place_file_fout_na_uitgevoerde_hernoeming` legt vast dat de fout terugkomt.
     Op een echte netwerkschijf niet gemeten. Uit 1131 stap 3. — S

1799. **VERVOLG (#804, Unix): tussen controle en stap kan een ander object onder de hulpnaam komen.**
     Buiten de grens van `place_file_exclusive` (besluit van de technisch beslisser, 16 november 2026): op Unix kan
     een partij met hernoemrechten in die map tussen controle en stap een ander object onder de hulpnaam zetten. Het
     commando meldt `source-changed` als het dat achteraf ziet, en kan het missen bij een wissel-terug. Op Windows
     speelt dit niet. Reden: op Linux en macOS hernoemt het systeem op naam, dus een strikte binding bestaat daar niet
     zonder een omweg in twee stappen die alleen Linux heeft; wie tussen controle en stap een object onder de hulpnaam
     kan zetten, heeft via plugin-fs al dezelfde rechten in de thuismap. Geen `linkat`. Gevonden door de review van
     #972 (ronde 2, met de echte Linux-stap). Proeven: `place_file_bronwissel_tussen_controle_en_stap`,
     `place_file_mapwissel_tussen_controle_en_stap` en `place_file_doelwissel_na_de_stap`. — B (proef)

1822. **VERVOLG (#804, #996): een bestandssysteem dat voor een nieuw gewoon bestand nul namen meldt, laat Opslaan als stoppen.**
     `place_file_exclusive` geeft bij nul namen op de open bron `source-changed` (review #996). Meldt een
     bestandssysteem dat ook voor het verse `save-<id>.ops-save.tmp`, dan stoppen Opslaan als, Exporteren → IFC en
     `planner_export_ifc` naar een nieuwe naam met een fout, waar main doorliep (naar de stap, of bij `unsupported` naar
     de directe aanmaak). Niet aangetroffen: Windows documenteert 1 voor FAT, Linux FAT en exFAT geven 1, en de review
     vond geen gewone doelmap die 0 meldt. Richting als het voorkomt: een uitzondering voor alleen de route naar een
     nieuwe naam (besluit van de technisch beslisser, 18 november 2026). Gevonden door de review van #996 (VERMOED,
     zekerheid midden). Daarbij (review #996 ronde 2, bevestigd): bij nul namen stopt het commando vóór de
     verplaatsing, maar de app en MCP tonen de bestaande melding van `source-changed` dat de stand op schijf onbekend
     is (`ifcForeignGuard.ts`, `fileTools.ts`); die is ruimer dan nodig. Een preciezere melding vraagt onderscheid
     tussen een weigering vóór de stap en een wissel die pas erna is ontdekt. — S
1821. **VERVOLG (#804, #996, opruimen): `SourceInfo` in `place_file.rs` heeft ongebruikte derives.** `Debug`, `Clone`
     en `Copy` op `SourceInfo` (`src-tauri/src/commands/place_file.rs`) worden nergens gebruikt; de regel kan weg.
     Geen fout in gedrag. Gevonden door de review van #996, ronde 2. — B (review)

1823. **VERVOLG (#804, #996): op een bestandssysteem dat harde links verbergt, komt een bron met meer dan één naam door de controle.**
     SSHFS 3.7.7 meldt ook voor een harde link op de server één naam (`st_nlink=1`), ook op de open handle, en kan
     exclusief hernoemen (`RENAME_NOREPLACE`). Een bron met twee namen komt daar dus door de controle van
     `place_file_exclusive`; bij de vervanging (Ctrl+S, §4.10) lopen de twee namen dan uiteen. Er gaat geen versie
     verloren: de andere naam houdt de oude inhoud. Buiten de grens (besluit van de technisch beslisser, 18 november
     2026): de garantie geldt waar het bestandssysteem het aantal namen eerlijk meldt; SSHFS en andere FUSE- of
     netwerkmounts die harde links verbergen, vallen erbuiten, zonder detectie. Reden: het geval is zeldzaam, en mounts
     herkennen per platform is breekbaar, maakt het commando groter en zou Ctrl+S op elke SSHFS-map uitzetten.
     Gevonden door de review van #996; bevestigd uit de broncode van beide lagen, niet op een echte mount gedraaid.
     — B (code), geen proef

1775. **VERVOLG (beveiliging, buiten de grens van #975): een map bóven de app-datamap kan hernoemd of verwijderd worden.**
     De capabilities `webviewgegevens-*.json` verbieden de beschermde webviewmappen zelf en wat eronder ligt (op 1776
     na), en `rename`
     en `remove` van `$APPLOCALDATA` zelf. Een map daarboven valt erbuiten (besluit van de technisch beslisser, 16
     november 2026): op Windows staat `$HOME/**` `AppData\Local` en `AppData` toe, en `rename` of recursief `remove`
     daarvan neemt `$APPLOCALDATA` met `EBWebView` mee (plugin-fs toetst alleen de opgegeven paden). Reden, letterlijk:
     "wie die mappen kan hernoemen of wissen, kan dat al met de hele thuismap." Op Linux liggen de bovenmappen onder
     `~/.local` en vallen ze niet onder `$HOME/**` (een punt vooraan); op elk platform kan een map die de gebruiker via
     de bestandsdialoog als map toestaat (`dependentFolder.ts`, `open({ directory: true })`) wel een bovenmap zijn.
     Niet in een echte app nagegaan. — B (bron gelezen)

1776. **VERVOLG (beveiliging, buiten de grens van #975): een puntbestand in een beschermde webviewmap dat de gebruiker zelf kiest.**
     Buiten de grens (besluit van de technisch beslisser, 17 november 2026): een bestand met een punt vooraan (of onder
     een map met een punt vooraan) in een beschermde map, dat de gebruiker zelf in een bestandsdialoog kiest. De
     puntregel van de matcher laat het verbod dat pad niet raken; code in de webview komt er zonder die keuze van de
     gebruiker niet. Hoe het werkt: op Unix staat `require_literal_leading_dot` aan, en dan matcht `map/**` geen
     padcomponent die met een punt begint (`glob-0.3.3/src/lib.rs:818-820`); `$APPDATA/**` laat zo'n bestand om
     dezelfde reden ook niet toe, maar de bestandsdialoog geeft het gekozen bestand een letterlijke toestemming
     (`tauri-plugin-dialog-2.7.0/src/commands.rs:204-210`). Geen extra patronen: elke eindige lijst laat een volgende
     nesting open (`map/.a/.b`), en de puntregel uitzetten zou `$HOME/**` verborgen thuismappen laten toelaten. Op
     Windows geldt de puntregel standaard niet. Gevonden door de review van #975 (ronde 2, uit de bron; niet uitgevoerd).
     — B (bron gelezen)

1148. **VERVOLG (#804, grote bestanden): de site-opslag via SuperCloud maakt van de byte-delen nog één volledige buffer.**
     De byte-ingang van #922 geeft de site een Blob, maar `superCloudHost.ts` doet daarna
     `new Uint8Array(await data.arrayBuffer())`, omdat het hostcontract één `Uint8Array` vraagt. De bytes blijven gelijk
     (bewezen via de adapter); bij een uitvoer van 300 MB is die buffer even groot. Piekgeheugen en looptijd zijn niet
     gemeten. Bestaand gedrag, geen verbouwing voor PR 11. "Geen samenvoegen" geldt dus alleen voor Tauri en een host die
     de Blob rechtstreeks aanneemt. Richting: meten bij de grote-bestandenmeting vóór de flag aan mag (PR 6); een ruimer
     hostcontract zou de buffer wegnemen, geen tweede adapter. Gevonden door de review van #922. — B
1790. **VERVOLG (#973, desktop rauwe bytes): niet gemeten in de echte app.** Sinds #973 schrijft de desktop een
     bestand van de gebruiker met `writeFile`/`writeTextFile` (rauwe body) in plaats van `FileHandle.write`
     (JSON, één getal per byte; in V8 274 ms per MiB, ongeveer 2,4 s per opslag bij 10.000 taken). Bewezen is alleen
     de payload bij `window.__TAURI_INTERNALS__.invoke` (Node-adapter). Open: (1) of de webview het eigen
     IPC-protocol gebruikt of terugvalt op `postMessage` (`ipc-protocol.js` in tauri 2.12.3: na één mislukte
     `fetch` voor de hele sessie; dan wordt ook de rauwe body JSON); (2) de winst in WebView2, WebKitGTK en
     WKWebView; (3) of een deel boven ongeveer 173 MB op Windows nu wel opslaat. Richting: in de echte app met
     de ontwikkelaarstools een groot plan opslaan en de duur en de console (`IPC custom protocol failed`) nagaan,
     op elk platform. — S
1791. **`src/services/mcp/discoveryFiles.ts` schrijft de MCP-ontdekkingsbestanden nog via `FileHandle.write`.**
     `createNew` geeft daar een handle en `file.write(bytes)` stuurt de bytes in een object (`{ rid, data }`), dus als
     JSON met één getal per byte; ook de lus voor korte writes staat er nog. Het gaat om kleine JSON-bestanden in de
     datamap van de app, dus de kosten zijn verwaarloosbaar, maar het botst met de regel in `tauri-ifc.md` dat bytes
     nooit in een object naar Tauri gaan. Richting: dezelfde vorm als `atomicWrite.ts` (`writeTextFile` met
     `createNew` en modus 0600 in één aanroep, eigendom alleen bij de schrijffout na aanmaak). Gevonden bij #973,
     alleen in de code gelezen. — B (code)
1793. **VERVOLG (#973, proeven): de Node-adapter `tests/planning/nodeFileIpc.ts` doet `write_all` niet volledig na.**
     Hij negeert het aantal bytes dat `fs.writeSync` teruggeeft: schrijft die aanroep één van vijf bytes, dan meldt de
     adapter succes, terwijl de echte Rust-code met `write_all` doorloopt. Een echte fout van `writeSync` krijgt niet
     de vaste tekst van een Rust-schrijffout, en de adapter toetst alleen of de optiekop JSON met een object is, niet
     de types van `createNew`, `mode`, `append` en `create` (bij een verkeerd type laat Rust de hele kop vervallen en
     valt het terug op aanmaken en afkappen; de app stuurt zulke types niet). Een fout in het bewijsinstrument, geen
     aangetoonde fout in de app. Richting: korte writes afmaken, echte schrijffouten dezelfde tekst geven en de
     gebruikte optievelden toetsen; geen tweede bestandssysteemlaag. Gevonden door de review van #973 (Sol). — B (proef)
1794. **VERVOLG (#973, proeven): de pariteitsreferentie is niet meer rechtstreeks te maken uit haar basis.**
     In `tests/planning/fixtures/main-pariteit.json` en `auteur-bedrijf/main.json` is 48 keer `open` + `write` +
     `close` met de hand vervangen door één `write_text_file`. De review van #973 vergeleek beide bestanden veld voor
     veld: verder is alles gelijk (uitvoerhash, lengte, doel, meldingen, basis). `scripts/proef/maak-main-pariteit.mjs`
     bouwt nog tegen de oude basis en zou de oude aanroepvorm terugzetten. De referentie betekent nu "de basis plus
     deze ene omzetting van de aanroepvorm". Richting: die omzetting reproduceerbaar maken in het script, of alleen dit
     verschil normaliseren bij de vergelijking; niet de hele referentie opnieuw opnemen vanaf een featurebranch.
     Gevonden door de review van #973 (Sol). — B
1759. **VERVOLG (#985, scanworker): de starttijd van 3 s is een inschatting; trage ontvangst kan een gezonde worker
     onnodig naar de hoofdthread terughalen.** `foreignScanRunner.ts` start de timer vóór het eerste `postMessage`; de
     worker stuurt zijn startbericht pas als dat eerste verzoek binnen is (`foreignScanHandler.ts`). Het laden van het
     script, het kopiëren van het eerste verzoek en het verwerken van het startbericht vallen dus binnen die 3 s. Bij
     het openen en op de siteroute van de doelscan is dat eerste verzoek het hele bestand; op de stroomroutes van de
     doelscan (desktoppad, bestand in de browser) sinds #804/1758 alleen het eerste stuk. Duurt het langer, of is de
     hoofdthread zo lang bezet, dan rekent de app zelf: trager en blokkerend, maar met dezelfde uitkomst. Geen geval
     aangetoond waarin een gewone start de grens haalt; de starttijd in een echte webview (koud, met enkele honderden
     MiB) is niet gemeten. Het commentaar bij de timer is bij 1758 versoberd. Richting: meten in de echte webview; een
     startbericht vóór het verzoek zou de kopie buiten de starttijd houden,
     maar bevestigt dan alleen dat het script geladen is. Gevonden door de review van #985 (Sol, ronde 2). — S
1761. **VERVOLG (#986, scanworker): de afgeronde modelscanner houdt zijn invoerkopie vast tijdens de indeling.**
     `foreignScanHandler.ts` bewaart de `push`-functie van de modelscanner tot de worker stopt. Na de uitkomst van de
     modelscan is die scanner klaar, maar bij het volgende verzoek (de indeling) houdt hij zijn eerdere stukken nog
     vast, naast de nieuwe volledige kopie. De review toonde het met de echte handler: bij een planning met 4 MiB
     commentaar bleven 4.226.932 bytes van de eerste kopie bereikbaar tot de handler werd losgelaten. De scanner heeft
     zijn eigen begrenzing en de worker stopt na elke scan: geen onbegrensd lek en geen extra volledige kopie van
     300 MiB aangetoond. Richting: laat `push` los zodra een stap een uitkomst bevat. Gevonden door de review van #986
     (Sol). — B (proef van de review)
1813. **Een opslag die nooit eindigt, houdt het afsluiten tegen; er is geen knop om het wachten af te breken.** Sinds
     #804 stap 3 wachten afsluiten, een document sluiten en de updater tot de schrijfrij leeg is
     (`whenProjectFileWritesIdle`, besluit eigenaar 17 november 2026: wachten, dan sluiten, zonder vraag). De I/O onder
     het schrijfslot heeft geen eigen einde: de schrijfstappen van plugin-fs (`write_file`, `rename`,
     `place_file_exclusive`), het lezen van het doel (`refusedWriteTarget`, `sourceTargetContent`), de schrijfstroom van
     een browserhandle (`write`/`close()`), een verzoek aan de site en de herstelronde in `replaceWithRecoveryPending`.
     Hangt er één (bijvoorbeeld een netwerkschijf die wegvalt), dan staat "Wordt nog opgeslagen…" er voor altijd, ligt
     de schil stil en sluit de app alleen nog via het besturingssysteem; het herstel blijft dan wel staan. Een vraag
     onder het slot (site, IFC-schema, alleen de planning, afhankelijke projecten) houdt het wachten ook tegen, maar
     staat zichtbaar: de aanduiding gaat er niet overheen (`SavingBeforeCloseNotice`). De native opslaan-dialoog staat
     als eigen venster bovenop; of `CloseRequested` op Windows, macOS en Linux überhaupt binnenkomt terwijl die open
     is, is niet nagegaan. De updater toont tijdens het wachten "Installatie voorbereiden…" met een draaiend teken en
     geen eigen aanduiding.
     Richting (besluit nodig): na een vaste tijd een knop "Toch afsluiten" die het herstel laat staan, of een
     tijdgrens per I/O-stap. Gevonden bij #804 stap 3, uit de code. — S
1814. **Een wachtende Ctrl+S of Opslaan als voor een document dat bij zijn beurt niet meer actief is, slaat stil niet
     op.** Sinds #804 stap 3 hoort een opslag bij het document waarvoor hij gevraagd werd (`writeActiveDocument`,
     `saveDocumentAsOnTurn` in `fileSlice.ts`). Drukt de planner Ctrl+S terwijl een eerdere opslag loopt en wisselt hij
     daarna van tabblad, dan stopt de wachtende opslag bij zijn beurt zonder melding; het document blijft gewijzigd (er
     gaat niets verloren, het herstel en de sluitvraag zien het). Vóór stap 3 sloeg diezelfde wachtende opslag het dan
     actieve document op. Een opslag die al loopt, gaat wél door en wordt in zijn eigen document vastgelegd. De review
     van #987 (Sol) bevestigt dat een planner dit in gewoon werk merkt: Ctrl+S aanvragen terwijl een opslag loopt en dan
     van tabblad wisselen laat de wachtende aanvraag stil vervallen. Er wordt geen ander document geschreven en het
     oorspronkelijke document wordt niet als opgeslagen gemarkeerd. Richting: het slapende document opslaan wanneer
     geen vraag nodig is, anders melden dat de aanvraag niet is uitgevoerd. Gevonden bij #804 stap 3, uit de code;
     bevestigd door de review van #987. — B (review)
1817. **Afsluiten herkent een mislukte opslag aan zichtbare rode meldingen, niet aan de uitkomst van de opslag.**
     `watchFailures` in `src/services/appQuit/appQuitDependencies.ts` vergelijkt alleen welke rode meldingen er na het
     wachten nog staan. De begrenzing van de meldingenlijst (`uiSlice.ts`, `MAX_NOTIFICATIONS`) kan een nieuwe weigering
     meteen weer verwijderen: met drie oude fouten in beeld verdween een nieuwe opslagweigering (`refusalNotice`) direct
     en zag het afsluiten geen mislukking. Andersom breekt een nieuwe fout uit een ander onderdeel het afsluiten af. Het
     gewijzigde document blijft beschermd door zijn dirty-vlag en de sluitvraag; gegevensverlies is niet aangetoond.
     Richting: de opslag geeft zelf zijn uitkomst door. Gevonden door de review van #987 (Sol). — B (proef van de review)
     Aanvulling (#804, 1131 stap 5b, review van #1008): ook een geslaagde vervanging van het eigen bestand kan een rode
     melding geven, namelijk dat de versie van een ander programma apart is bewaard (`ifcForeignReplaceOtherVersion`,
     `ownPathReplaceNotices` in `ownFileReplace.ts`). Wacht het afsluiten op die opslag, dan breekt die melding het
     afsluiten af, terwijl het bestand wel is opgeslagen; de planner kan opnieuw afsluiten. Andersom volgt na een
     verdwenen foutmelding bij een nog gewijzigd document de gewone sluitvraag. Zelfde richting. — B (review)
1818. **Een IFC-export weigert nog als de planner tijdens de export van tabblad wisselt.** Sinds #804 stap 3 kijkt de
     weigering van Opslaan en Opslaan als naar het document van de momentopname. De exports niet: `refuseChangedExport`
     in `fileSlice.ts` (Bestand → Exporteren als IFC, en de export met de resourcebibliotheek) vergelijkt met het actieve
     document, net als de MCP-export (`planner_export_ifc` in `fileTools.ts`). Wisselt de planner van tabblad terwijl de
     export op een eerdere opslag wacht, dan meldt de app "het document veranderde" en schrijft niets; opnieuw
     exporteren werkt. Richting: dezelfde binding aan het document van de momentopname als bij Opslaan. Gevonden bij
     #804 stap 3, uit de code. — S
1819. **Tijdens de laatste fase van afsluiten blijft een keuzevenster aan `document.body` bedienbaar, en de laatste
     controle staat vóór een wachtstap.** De wortel van de app is dan `inert` (`App.tsx`), maar de datumkiezer hangt
     aan `document.body` (`DatePicker.tsx`) en de statusdatum in het lint gebruikt zijn dagkeuze voor een directe
     documentbewerking (`ribbonWidgets.tsx`). De laatste controle op een gewijzigd document
     (`appQuitController.ts`) staat vóór het wachten op de MCP-ontdekking (`useAppCloseGuard.ts`, hoogstens 1,5 s). In
     de proef van de review werd in dat venster de actie voor de statusdatum aangeroepen: bij de native sluitaanroep
     was het document gewijzigd, stonden er nul herstelsnapshots en waren de IFC-bytes onveranderd. De echte klik in
     de desktopwebview is niet uitgevoerd; de wijziging moet precies tussen de laatste controle en `destroy` vallen.
     Richting: interactieve portals onder dezelfde inerte grens, en de bestaande controle verplaatsen tot na het
     wachten op MCP, direct vóór `destroy`; één controle volstaat. Gevonden door de review van #987 (Sol, ronde 3).
     — B (proef van de review)
1824. **Tijdens het downloaden van een update kan F11 de sluitvraag verbergen waarop de updater wacht.** F11 blijft
     toegestaan bij een updatedialoog (`shortcutRegistry.ts`), en in de presentatieweergave rendert `App` de sluitvraag
     niet (`App.tsx`, `CloseDocumentDialogControl.tsx`). In de proef van de review: update gestart, F11, een
     sluitverzoek van het venster, download klaar. De sluitvraag stond in de store en de installatie wachtte, zonder
     dat er iets te zien was; na Escape kwam de gewone weergave terug en liet Annuleren de installatie doorgaan.
     Richting: de bestaande sluitvraag in beide weergaven tonen, met één gedeelde mount. Gevonden door de review van
     #987 (Sol, ronde 3). — B (proef van de review)
1825. **Afsluiten met *Niet opslaan* wacht op een herstelronde die nog serialiseert en waarvan het resultaat wordt
     weggegooid.** Het wissen van het herstel wacht onder het deltaslot (`clearRecoveryNow` in `useAutoSave.ts`), ook
     al heeft afsluiten het crashherstel al stilgezet. Met gecontroleerd vertraagde serialisatie bleef de app inert tot
     de vrijgave; met de hooks van vóór #987 fixronde 2 bereikte de app de native sluitaanroep eerder. Een echte worker
     heeft een antwoordtermijn van 60 seconden per verzoek (`recoverySnapshotSerializer.ts`), daarna synchrone terugval;
     de duur bij een echte grote planning is niet gemeten. Richting: de volgorde voor schijfacties houden en de
     deltabasis ongeldig maken vóór de eerstvolgende hervatte ronde, zodat sluiten niet wacht op serialisatie die nog
     niets aan de opslag heeft aangeboden. Gevonden door de review van #987 (Sol, ronde 3). — B (proef van de review)
1826. **`shutdownPhase.ts` kan eenvoudiger, en de Enter-stap in de browserproef toetst niets.** De code vraagt alleen
     of de afsluitfase bezet is: de naam van de eigenaar en de lijst met wachtenden kunnen eruit; één belofte per
     bezetting volstaat, met een eenmalige vrijgave en een nieuwe poging na het wachten. In
     `tests/browser/baseline-old-day.spec.ts` oefent de Enter-stap bij de baselinedialoog geen bevestigingshandler uit,
     want die dialoog heeft alleen `onCancel` (`BaselineDialog.tsx`); de klik en Escape toetsen wel iets. Opruimwerk,
     geen fout in gedrag. Gevonden door de review van #987 (Sol, ronde 3). — B (review)
1961. **Een werkvenster kan na opslaan en openen bij een andere toewijzing van dezelfde resource terugkomen.** De
     writer sleutelt `OPS_Timephased` op `<resource-GlobalId>#<index>`, met de index over alle toewijzingen van de taak,
     en slaat een toewijzing zonder venster, curvewaarden, werk of bedrag over (`ifcWriter.ts:2238`). De lezer sorteert
     de records per resource, gooit de index weg en geeft het eerste aanwezige record aan de eerste toewijzing van die
     resource (`ifcReader.ts:2617` en `:2685`). Proef: een taak met twee toewijzingen aan dezelfde resource, alleen de
     tweede (inzet 0,5) met venster 2026-03-04 tot 2026-03-05. Het bestand draagt alleen `…#1`; na `readIFC` heeft de
     eerste toewijzing (inzet 1) het venster en de tweede geen. De rondgangtest zet het venster op de eerste toewijzing
     (toewijzing `a1` in `check-ifc-roundtrip.ts`) en raakt dit niet. Richting: bij het lezen de index uit de sleutel bewaren en per
     toewijzing aan de positie in de taak koppelen, zoals de writer hem telt. Gevonden door de review van #1085 (Sol).
     — B (proef met `writeIFC`/`readIFC`)
1962. **Werktijden met een datum in `WorkingTimes` leest OPS nog niet.** `buildCalendarFromEntity` (`ifcReader.ts:2267`)
     laat een `IfcWorkTime` met StartDate of FinishDate buiten de week; alleen als alle werktijden een datum hebben, neemt
     de lezer het eerste patroon met een datum als gewone week. Een zomer- en winterweek of een losse werkzaterdag uit een
     ander programma gaat zo verloren of geldt elke week. Staat ook als "(nog)" in `docs/ifc-round-trip.md`. Gezien in de
     code. — B
1963. **Corrupte JSON in een OPS-pset valt bij het lezen stil weg, zonder melding.** De lege `catch` in
     `readTaskTypeDefinitions`, `extractSequenceMeta`, `extractStructure` (structuurdefinities en bibliotheekpool),
     `extractResourceMeta`, `extractCalendarLibraryOrigin`, `extractBaselines`, `extractSchedulingProfile` en
     `extractSchedulingOptions` (`ifcReader.ts`) laat de waarde weg. Bij het XER-archief komt er wel
     een melding ("openen met melding"). Vermoed, niet nagegaan: de volgende opslag schrijft de weggevallen gegevens
     (bijvoorbeeld baselines) niet meer, zodat het verlies blijvend wordt. Gezien in de code. — S
2030. **VERVOLG (#1091, desktop): een startbestand buiten de thuismap opent niet.** De webview leest de paden uit de
     opdrachtregel en uit een tweede start (`src-tauri/src/launch_files.rs`) met plugin-fs, dus binnen de bestaande
     fs-scope. Een dubbelklik op `D:\Projecten\plan.ifc`, of op een bestand op een netwerkschijf, geeft daardoor de
     gewone leesfout (`forbidden path`). Via Bestand → Openen lukt het wel, omdat de kiezer het pad zelf toestaat.
     Bewust zo gelaten: bij 1762 koos Ethan voor "één keer per map om toegang vragen", zonder Rust-commando, en dat
     bouwt #804 op branch `feat/804-opslaan-buiten-thuismap`. Richting: een meegegeven pad dat op `forbidden path`
     stuit, sluit straks aan op die toegangsvraag; #1091 krijgt geen eigen vraag. — B (code: plugin-fs toetst elk
     pad tegen de scope)
2031. **VERVOLG (#1091, desktop): na een herstart door de updater opent het startbestand nog een keer.**
     `tauri::process::restart` start de app met dezelfde argumenten als de eerste start (`tauri-2.12.3/src/process.rs`),
     dus een app die met een bestand gestart was, opent dat bestand na de update opnieuw in een eigen tabblad. Niets
     gaat verloren; het is een tabblad te veel als de planner het intussen sloot. Richting: bij de herstart de
     bestandsargumenten weglaten, als dat zonder een eigen herstartroute kan. — S (code gelezen, niet nagespeeld)
2032. **VERVOLG (#1091, desktop): een startbestand via een ander pad naar een al open bestand kan een tweede tabblad geven.**
     Staat een bestand al open en geeft de planner het bij het starten mee via een ander pad (een link, een andere
     schrijfwijze), dan herkent de startroute het aan de bestandsidentiteit (`openDocumentIdForPath`, plugin-fs `stat`),
     die direct na het lezen wordt opgezocht (`src/state/launchFiles.ts`). Twee gaten: (1) een tabblad dat pas ná die
     `stat` via dat andere pad opengaat (slepen tijdens het wachten), ziet alleen de padtekst, dus niet; (2) op Windows
     levert plugin-fs geen `dev`/`ino` (`fileIdentity.ts`), dus daar valt elk ander pad buiten de vergelijking. Dan staan
     er twee tabbladen met hetzelfde bestand, zoals bij Bestand → Openen (1957). Richting: dezelfde oplossing als 1957,
     met een identiteit die ook op Windows werkt. Gevonden door de review van #1116 (Sol, ronde 4). — B (review)

2033. **VERVOLG (#1091): een paar schrijvers lopen nog buiten de schrijfrij.** Een startbestand herkent een nieuwere
     versie alleen aan een beurt in `runProjectFileWrite` (`projectFileWriteTurns`, `src/state/launchFiles.ts`). Sinds
     #1116 lopen Ctrl+S, Opslaan als, Automatisch opslaan, elke export uit `exportAs` (ook CSV, MSPDI, P6-XML, XER en het
     voortgangsblad), de bibliotheekexport en `planner_export_ifc` daardoor. Nog buiten de rij: de herstelsnapshots
     (`recoveryStore.ts`) en de MCP-back-ups (`backupService.ts`) in de datamap van de app, het afronden van een
     onderbroken vervanging (`ownFileReplace.ts`, `settle`, vóór elk lezen), de ontwikkelbrug (`devBridge.ts`, alleen in
     dev), de PDF-export (een formaat dat de app niet opent) en de headless MCP-server, die in een eigen proces draait en
     een bestaand bestand niet vervangt zolang de app loopt (`appLock.ts`). Een startbestand dat precies tijdens zo'n
     schrijfactie gelezen wordt, kan de oude versie openen; in gewoon werk geeft de planner zo'n bestand niet mee.
     Richting: een nieuwe schrijver naar een bestand dat de app opent, loopt door `runProjectFileWrite`. Gevonden door de
     review van #1116 (Sol, ronde 6). — B (review)

2034. **VERVOLG (#1091, desktop): een vervanging van het eigen bestand precies tijdens het lezen geeft een leesfout.**
     Ctrl+S op het eigen pad van een document met een gebouwmodel zet de oude versie eerst opzij en plaatst dan de
     nieuwe (`replaceOwnPathWithRecovery`, `src/services/fileAccess/ownFileReplace.ts` stap 3 en 4). Begint zo'n
     vervanging na `settle` en valt het lezen van een startbestand met hetzelfde pad (`readOpenedTauriPath`) precies
     tussen die twee stappen, dan staat er even geen bestand en geeft de openroute meteen de gewone leesfout. De
     startroute toetst de teller pas na een geslaagd lezen en parsen (`src/state/launchFiles.ts`), dus leest ze dan niet
     opnieuw. Het opgeslagen bestand blijft heel; een tweede dubbelklik opent het. Richting: bij een lees- of parsefout
     ook toetsen of er sinds het lezen een beurt begon, en dan opnieuw lezen in plaats van melden. Gevonden door de
     review van #1116 (Sol, ronde 7). — B (review)

2035. **VERVOLG (#1116, browser): een export die lang op de schrijfrij wacht, gaat als download.** Sinds #1116 loopt elke
     export uit `exportAs` door `runProjectFileWrite`, ook CSV, MSPDI, P6-XML, XER en het voortgangsblad, met de
     bestandskiezer binnen de beurt (zoals IFC al deed). Houdt een eerdere beurt de rij bezet tot de klikactivatie van
     Chromium verlopen is, dan weigert `showSaveFilePicker` en gebruikt de app de bestaande downloadroute met melding
     (`src/services/fileAccess/webBackend.ts`); een andere plek kiezen vraagt dan een nieuwe klik. Hoe vaak dat bij echte
     planningen gebeurt, is niet gemeten. Richting: de kiezer vóór de beurt openen en het doel in de beurt nog eens
     controleren, zoals de documentroutes al doen. Gevonden door de review van #1116 (Sol, ronde 7). — B (review)

2036. **VERVOLG (#1091, desktop): de startroute leest zonder bovengrens opnieuw.** Begon er tussen het lezen en het
     activeren van een startbestand een schrijfbeurt, dan leest de startroute het bestand opnieuw
     (`src/state/launchFiles.ts`). Begint er bij elke lezing weer een nieuwe beurt (een groot bestand dat lang leest
     terwijl Automatisch opslaan naar het bestand steeds een ander document schrijft), dan blijft dat doorgaan tot er een
     keer geen beurt tussen valt; het bestand opent dan later, niet verkeerd. De reviews van #1116 vonden geen geval
     waarin het niet ophoudt. Richting: na een paar rondes lezen binnen een eigen beurt van de rij. Gevonden door de
     review van #1116 (Sol, ronde 4 tot en met 7). — S (review)

2064. **VERVOLG, zo op main (desktop, ook met de featureflag uit): een startbestand dat al open staat en buiten de app
     is vervangen, wisselt naar het oude tabblad; met de featureflag uit overschrijft een volgende Ctrl+S de nieuwere
     versie.** Staat
     `kantoor.ifc` open en vervangt een ander programma (of een collega via een gedeelde map) het bestand op hetzelfde
     pad door een nieuwere versie, en opent de planner het daarna via een dubbelklik, *Openen met* of een tweede
     start, dan leest de startroute de nieuwe versie wel (`src/state/launchFiles.ts`, `read`, rond regel 100–118),
     maar `existingDocument` kiest het open tabblad met hetzelfde bestand (identiteit of padtekst) en `openOpenedFile`
     wisselt daarheen (`src/state/slices/fileSlice.ts`, `switchDocument(existing)`). De zojuist gelezen inhoud
     vervalt; het tabblad toont de oude stand. Met de featureflag `ifcForeignContent` (#1121, aanpak W) krijgt het
     tabblad daarbij de strook als het tabblad zijn versie kent en die verschilt (proef V5 "start" in
     `check-one-file-one-tab.ts`); kent het tabblad zijn versie niet, of staat de flag uit, dan wisselt het zonder
     melding, zoals main (V6). Met de featureflag uit vergelijkt Ctrl+S bij een gewone
     planning (zonder vreemd deel) de versie op schijf niet met de versie van het tabblad: de opslag vervangt de
     nieuwere versie en het extern opgeslagen werk is weg. Met de flag aan weigeren Ctrl+S en Automatisch opslaan dat
     sinds #1174 met de bestaande melding ("Het bestand is intussen door een ander programma gewijzigd"), zolang het
     tabblad de versie van zijn bestand kent (`knownTargetFingerprint`, `check-bewaakte-opslag.ts`); na een export over
     het eigen bestand kent het de geschreven versie. Wat daarvan overblijft: kent het tabblad die versie niet (`null`: na
     een mislukte schrijfactie naar het eigen pad, na crashherstel, na laden in hetzelfde tabblad), dan schrijft Ctrl+S
     eroverheen zoals main; bij twee tabbladen op hetzelfde bestand (1957) en bij de schrijvers die het tabblad niet ziet
     (2065) weigert de volgende opslag met dezelfde melding, ook als de app zelf de schrijver was; en het gat tussen toets
     en schrijven (2069). Het wisselen hierboven blijft. De herlezing van de startroute (`stale`, knownbug 2036) telt
     alleen schrijfbeurten van de app zelf, geen wijziging van buiten. Via
     Bestand → Openen, Recent en slepen opent main in dit geval een tweede tabblad met de nieuwe versie. Zelfde
     familie als 1957. Dezelfde volgorde blokkeerde PR #1121 in reviewronde 7; daar is zij nagespeeld voor Openen,
     Recent, slepen en MCP, de startroute zelf niet. Wat overblijft: het geval zonder bekende versie (V6). — B (code gelezen, ook door de reviewer van #1153; niet
     nagespeeld)

2065. **VERVOLG (#804, de versie op het eigen doel): het tabblad merkt niet elke schrijfactie van de app op zijn bestand.**
     `knownTargetFingerprint` volgt de opslag en de exports van het tabblad zelf. Twee schrijvers van de app ziet het
     niet: in de browser kan Opslaan als of een export uit een ander tabblad over de handle van dit tabblad schrijven
     (de opslaankiezer wordt daar niet vergeleken, knownbug 1899), en een rapport (PDF) dat de planner over het eigen
     `.ifc`-bestand opslaat. Het veld beschrijft dan de laatste opslag van het tabblad zelf, niet wat er op schijf staat,
     zoals bij een wijziging buiten de app. Een tabblad uit crashherstel krijgt altijd `null`, ook als het herstel de bron
     van het eigen pad las. Wie het veld gaat lezen (de bewaking van Ctrl+S en Automatisch opslaan), krijgt in deze
     gevallen "het bestand is veranderd" of "onbekend". — B (code gelezen, `check-tabblad-schijfversie.ts`; de twee
     schrijvers niet nagespeeld)

2066. **VERVOLG (#804, de versie op het eigen doel): na een mislukte of onzekere schrijfactie kan het veld een
     versie noemen die niet meer op schijf staat.** Ctrl+S en Automatisch opslaan maken `knownTargetFingerprint`
     onbekend als hun schrijfactie naar het eigen pad een fout geeft (de directe terugval van `replaceUserFile` in
     `atomicWrite.ts` kan het doel al afgekapt hebben), en ook als de vervanging met herstel van een gebouwmodel
     `unknown`, `previous-stranded` of `target-taken` geeft. Na een geslaagde export vergelijkt
     `settleFingerprintAfterExport` het eigen doel met de geschreven bytes. Drie gevallen laten het veld staan.
     Een export die mislukt nadat hij het eigen bestand al raakte: op het eigen doel staat dan iets wat de export niet
     (helemaal) schreef. De vingerafdruk blijft staan, de komende bewaking weigert dan Ctrl+S met haar melding, en er
     gaat niets verloren. Opslaan als over een bestaand bestand (`replaceExistingPath`) met een onzekere uitkomst: het
     gekozen pad kan het eigen bestand zijn, maar de route kijkt daar niet naar. En in de browser de opslaankiezer uit
     knownbug 1899: die kan de eigen handle al leeggemaakt hebben als de schrijfactie daarna mislukt. — S (code
     gelezen, niet nagespeeld)

2200. **VERVOLG (#804, de versie op het eigen doel): bij openen kan de vingerafdruk van opnieuw gecodeerde tekst
     komen.** Openen, Recent en een browser-drop kiezen vóór het lezen of een `.ifc` als tekst of als bytes binnenkomt
     (`useFileDrop.ts`, de opendialoog en Recent in `fileSlice.ts`). `openOpenedFile` vraagt de flag daarna opnieuw op.
     Gaat de flag `ifcForeignContent` daartussen aan, dan komt het bestand als tekst binnen. `File.text()` en het lezen
     als tekst laten een UTF-8-BOM weg en vervangen ongeldige bytes, en `readIfcFromText` codeert de tekst opnieuw.
     `applyLoadedProject` koppelt de hash en grootte van die nieuwe bytes aan het doel; met een BOM is de grootte drie
     bytes te klein. Herstel: `openOpenedFile` geeft door of de bytes van het doel zelf kwamen (`opened.bytes`), en
     `applyLoadedProject` zet bij tekst `null`. Dat raakt de openroute, waar de volgende stap (openen wisselt) bouwt.
     De omgekeerde volgorde is gedicht: gaat de flag uit tussen het lezen en het activeren, dan blijft het veld
     `null`. — B (code gelezen in de reviews van #1168, niet nagespeeld)
2217. **VERVOLG (#804, de versie op het eigen doel): een lopende nacontrole kan een gewiste vingerafdruk terugzetten.**
     De planner zet de flag `ifcForeignContent` uit precies terwijl een export het eigen bestand terugleest of de
     nieuwe vingerafdruk berekent (`settleFingerprintAfterExport` in `src/state/slices/fileSlice.ts`). `setUI` wist de
     vingerafdruk van elk tabblad (`src/state/slices/uiSlice.ts`), waarna de export haar alsnog vastlegt als document
     en doel gelijk bleven. Exporteert de planner daarna met de flag uit opnieuw over het eigen bestand en zet hij de
     flag later weer aan, dan kan de bewaking van Ctrl+S en Automatisch opslaan de volgende opslag op die teruggezette
     waarde weigeren. Uitweg voor de planner: Opslaan als. Richting: bij het vastleggen opnieuw toetsen dat er nog een
     vingerafdruk is. Gezien in de code door de reviewer van #1168 (GPT-6.2-Sol, ronde 5); het vraagt dat het
     uitzetten precies tijdens de nacontrole valt. — B (code)


2069. **VERVOLG (#804, de bewaking van Ctrl+S en Automatisch opslaan bij een gewone planning): tussen de toets en het
     schrijven kan het bestand nog veranderen.** Met de featureflag `ifcForeignContent` vergelijkt de app het eigen pad of
     de eigen handle vóór het schrijven met de versie die het tabblad kent (`changedKnownTarget` in
     `src/state/knownTargetGuard.ts`, aangeroepen in `writeActiveDocument` in `fileSlice.ts` en in de gewone ronde van
     `fileAutoSave.ts`). Daarna volgen zonder nieuwe lezing de inhoudscontrole van het document, op de desktop het
     tijdelijke bestand en de `rename` (`replaceUserFile`), in de browser `createWritable()` en `close()`. Schrijft een
     ander programma het bestand in die tijd (op de desktop ongeveer zo lang als het schrijven van het tijdelijke
     bestand duurt), dan overschrijft de app die versie zonder melding, zoals main dat altijd doet. Een document met een
     gebouwmodel heeft daar de vervanging met een tweede vergelijking vlak vóór het plaatsen
     (`replaceOwnPathWithRecovery`); die route is voor een gewone planning bewust niet overgenomen (opdracht #804). Bij
     een versie die het tabblad zelf schreef (PR #1194) vervalt de doelscan, maar de toets blijft de laatste lezing vóór
     het schrijven: hetzelfde gat als hier beschreven, niet groter. Het geldt ook voor een eigen bestand met een UTF-8-BOM
     (knownbug 2212, PR #1213): dat krijgt dezelfde laatste lezing vóór het schrijven als hetzelfde bestand zonder BOM. —
     S (code gelezen; voor het BOM-bestand nagespeeld in `check-ifc-bom-eigen-bestand.ts`, gevallen `… op het doel bij
     schrijven`, en zonder opslagworker `… bij hash`: daar hasht main de te schrijven bytes ná de laatste lezing, en
     overschrijven main en de PR allebei)

2358. **Ctrl+S weigert een eigen IFC met een UTF-8-BOM als het tabblad de versie van dat bestand niet kent (#804, flag aan).**
     Sinds PR #1213 gedraagt een eigen bestand met een BOM zich bij Ctrl+S, *Opslaan* in de sluitvraag en Automatisch
     opslaan als hetzelfde bestand zonder BOM op main, zolang `knownTargetFingerprint` bij het begin van de opslagpoging
     de versie met BOM kent (`utf8Bom`, `ownBomVersion` in `writeActiveDocument` en `fileAutoSave.ts`). Kent het tabblad de
     versie niet (na crashherstel, na een mislukte schrijfactie naar het eigen pad, of als de flag pas na het openen
     aanging), dan blijft de BOM de doelscan onleesbaar maken: Ctrl+S weigert met *onleesbaar doel*, waar main hetzelfde
     bestand zonder BOM schrijft. Opslaan als naar een nieuwe naam werkt; heropenen geeft het tabblad de versie weer.
     Nagespeeld op pad en handle (`check-ifc-bom-eigen-bestand.ts`, grensgeval `onbekende versie na flag uit en aan`).
     Voorwaarde voor standaard aan: elk tabblad kent zijn versie zodra de flag aan is, ook voor crashherstel en een
     mislukte schrijfbeurt.
     Verwante grens (review van #1213 rondes 2 en 3), als grensgevallen in dezelfde proef: de toestemming is de
     vastgelegde eigen versie met BOM. Schrijft een ander programma een andere planning mét BOM naar het doel, dan weigeren
     main en de PR allebei met *onleesbaar doel*, ook bij een flagwissel (fixronde 3). Vergelijk je met main in de
     wereld zonder BOM, waar die ander dezelfde planning zónder BOM schreef, dan meldt main *doel gewijzigd* en de PR
     *onleesbaar doel*: de PR krijgt in beide gevallen dezelfde bytes. Zet een ander de geopende planning terug zónder
     BOM, dan schrijft main verder (de bytes zijn zijn bekende versie) en weigert de PR met *doel gewijzigd* (de bekende
     versie begint met een BOM). In al deze gevallen blijft de versie van de ander staan. Met geweigerd schrijfrecht in de
     browser (review van #1213 ronde 4) geldt hetzelfde voor de terugval: staat er een andere planning met BOM op de oude
     handle, dan weigert de PR die handle als *onleesbaar doel* vóór de bestandskiezer; main, met dezelfde planning
     zonder BOM, opent de kiezer en slaat op onder de nieuwe naam. Beide oude bestanden blijven staan en Opslaan als
     werkt. Grensgeval in `check-ifc-bom-eigen-bestand.ts`. — B

2359. **Ctrl+S weigert een eigen sitebestand met een UTF-8-BOM als onleesbaar doel (#804, flag aan).** Reproductie
     (review van #1213 ronde 2; nagespeeld in `check-ifc-bom-eigen-bestand.ts`, grensgeval `site`): een site
     (`window.openaecHost`) met een eigen planning met BOM als versie `v1`; openen van de site, één taak hernoemen,
     Ctrl+S. Main slaat hetzelfde bestand zonder BOM op als `v2` (met `baseVersion: 'v1'`); de PR weigert met
     *onleesbaar doel* voordat de host een aanroep krijgt. De regel van #1213 geldt voor de site dus nog niet. Oorzaak:
     een sitebestand krijgt geen `knownTargetFingerprint` (`onOwnFile` en `guardedKnownTarget` slaan de site bewust
     over), dus het tabblad weet niet dat zijn eigen versie met een BOM begon. Richting (reviewer): de eigen siteversie en
     het bestaande hostcontract (`baseVersion`) de toestemming laten dragen, en bij het openen onthouden dat die versie
     een BOM had. Voorwaarde voor standaard aan. — B

2203. **VERVOLG (#804, de bewaking van Ctrl+S en Automatisch opslaan): de eerste opslag na openen leest het eigen bestand
     nog drie keer, een opslag zonder bekende versie twee keer.** Sinds PR #1194 vervalt de doelscan als op het eigen pad of
     de eigen handle de versie staat die het tabblad zelf schreef (`origin: 'written'`, `writtenKnownTarget` in
     `src/state/knownTargetGuard.ts`): dan blijven de broncontrole en één lezing met de vergelijking, als laatste stap
     vóór het schrijven. De eerste opslag na openen (`origin: 'opened'`) en een tabblad dat zijn versie niet kent (`null`:
     na crashherstel, een mislukte schrijfactie, laden in hetzelfde tabblad) houden bewust de volgorde van main: de
     doelscan als stroom (modelscan en indeling) en, alleen met een bekende versie, daarna de toets: drie lezingen na
     openen, twee zonder bekende versie. "Eén lezing" bij een zelf geschreven versie geldt voor de vergelijking van het
     eigen doel; een bronkenmerk zonder browserhandle (uit herstel) kan in de broncontrole zelf nog een lezing vragen.
     De scanner van openen neemt meer aan dan de doelscan (twee datasecties, proef 2203 C in `check-bewaakte-opslag.ts`),
     en de toets moet de laatste lezing blijven (review
     Sol, ronde 1 van #1194). Ook een zelf geschreven versie die niet meer op het doel staat, krijgt die route van main.
     Gemeten in Node 24 op aia09-mp50: zie de PR voor de getallen per opslag. In de app (Tauri-IPC, WebKit, `getFile()`,
     een netwerkschijf, de Worker) niet gemeten. Richting: de scan bij openen in de achtergrond op `ifcSource.bytes`
     laten draaien en de uitkomst bij de vingerafdruk bewaren, met een laatste toets vóór het schrijven. — B (gemeten in
     Node, meetlogs `doelscan-logs/` van #1194)

2206. **VERVOLG (#804, de bewaking van Ctrl+S en Automatisch opslaan in de browser): een aanraking tijdens het lezen van
     de eigen handle kan een onterechte weigering geven.** `knownTargetContentOfHandle` in
     `src/services/fileAccess/knownTargetContent.ts` haalt één `File` op met `getFile()` en leest daarna de grootte en de
     bytes (`arrayBuffer()`). Verandert het bestand tussen die twee stappen, ook alleen de wijzigingstijd, dan kan
     Chromium het al opgehaalde `File` onleesbaar maken (`NotReadableError`). De toets geeft dan `unreadable`: Ctrl+S
     weigert met "verplaatst, verwijderd of niet meer te lezen" en Automatisch opslaan stopt, ook als de bytes niet
     veranderden. Er gaat niets verloren; opnieuw opslaan lukt. Richting: bij `NotReadableError` één keer opnieuw
     `getFile()` en lezen. Gevonden door de review van #1174 (Sol, ronde 1). — S (niet nagespeeld met een echte
     Chromium-handle)

2244. **VERVOLG (#804, featureflag aan): opslaan na een wijziging van een bestand met een gebouwmodel kost bij veel
     taken nog ongeveer 20 tot 25 keer een gewone opslag.** Het gaat om de gewijzigde merge: een bestand met een
     gebouwmodel openen, een taak wijzigen en opslaan. Gemeten in Node op aia09-mp50 (24 november 2026, CPU van de
     hoofdthread, onder het gedeelde slot) met `tests/fixtures/ifc-foreign/eigen-plus-model.ifc` plus gewone taken en
     één gewijzigde taaknaam, bij 1.000 / 2.000 / 5.000 / 10.000 taken: vóór #1210 6,9 / 13,3 / 46,0 / 136,8 s, na #1210
     5,6 / 10,2 / 23,8 / 47,0 s. De gewone writer schrijft dezelfde planning in 0,18 / 0,39 / 0,91 / 1,9 tot 2,5 s.
     #1210 haalde de stappen weg die sneller groeiden dan het aantal taken (een opzoeking door alle taken of door een
     hele lijst per taak of per lid); in de gemeten gevallen (een naamswijziging bij 1.000 tot 10.000 taken, veel
     feestdagen in één kalender, lags in uren, gemengde toewijzingen met twee leden per relatie) groeit het werk
     sindsdien ongeveer lineair, en de uitvoer is byte voor byte die van main.
     Wat overblijft is lineair werk dat vaak gebeurt: de merge schrijft, leest en vergelijkt de hele planning ongeveer
     twintig keer (vijf keer de merge-writer, vier keer de canon-writer, drie keer de lezer, zes keer paren, drie keer
     vergelijken en twee keer openen in een store). Besluit technisch beslisser (24 november 2026): dit hoort bij de
     voorwaarden voordat de flag standaard aan mag; opslaan na een wijziging mag bij 10.000 taken niet meer dan enkele
     seconden kosten. Die voorwaarde blijft open tot het aantal volledige rondes omlaag is; dat is een ontwerpstap, geen
     losse bug. Er gaat niets verloren; de opslag slaagt. Met de flag uit, en bij een planning zonder gebouwmodel of
     gegevens van een ander programma, loopt deze route niet. Alleen gelezen, niet gemeten, met hetzelfde patroon: in
     `mergeWriter.ts` `parent.childIds.filter(id => !s.includes(id))` bij een gemengde `IfcRelNests` onder een eigen
     taak en `lines.find` per vreemd lid van een eigen template; in `lossCheck.ts` `candidates.filter` en
     `candidates.find` in `pairRelations` per relatie met dezelfde sleutel, en `[...p1.out.values()].find` in
     `bareKeyInWriterForm` per teruggezette kale sleutel in `OPS_Assignments`. Uit de review van #1210 (ronde 1),
     nog open: (a) één gemengde `IfcRelAssignsToProcess` met veel verschillende resources op één taak blijft
     kwadratisch (`count(s, id)` en `count(domainRes, id)` per id en de volgordetoets met `s.includes(id)` in
     `mergeWriter.ts`: 1.000.000 vergelijkingen bij 1.000 resources, 4.000.000 bij 2.000; stond zo op main);
     (b) de IFC-lezer bouwt sinds #1210 bij `lagCalendar = projectDefault` een takenindex die hij niet gebruikt, ook
     met de flag uit (één taakvergelijking op main, 2.000 indexeringen bij 2.000 taken; dezelfde leesuitkomst, de
     doorlooptijd is niet gemeten), en `sourceFormWhereUnchanged` indexeert ook als er geen geconverteerde velden zijn;
     (c) `src/utils/firstById.ts` doet hetzelfde als de private functie in `taskTree.ts`, die kan vervallen;
     (d) de werkproef `check-ifc-foreign-werk.ts` telt voor `includes`, `indexOf` en `shift` de hele lijstlengte, dus
     haar verhoudingen zijn een schatting van lijstwerk, geen telling van bezochte elementen. — S (gemeten in #1210
     met de meetscripts van de meting van knownbug 2244, mediaan van twee runs per grootte; niet in de app of in de
     opslag-Worker gemeten)
1980. **Een IFC kan een kring in de takenboom meebrengen.** `extractNesting` in `src/services/ifc/ifcReader.ts`
     zet `parentId` en `childIds` uit elke `IFCRELNESTS` tussen twee taken, zonder te toetsen of de nieuwe ouder een
     afstammeling van het kind is. Twee nestrelaties die elkaars kind noemen, geven zo een `parentId`-kring. De
     kringtoetsen op de boom (`isSelfOrDescendant`, `ancestorIds`, `flattenOrder`) zijn daar tegen bestand en lopen
     niet vast; of elke andere lezer van de boom dat ook is, is niet nagegaan. Gezien bij het opruimen van het
     commentaar in `src/state/slices/taskSlice.ts`, dat dit geval noemde. Richting: de lezer weigert of breekt een
     kring bij het inlezen. — S (code gelezen, niet nagespeeld)

1994. **Een mislukte mapscan in het herstel op de desktop haalt uitgestelde of vreemde herstelregels uit het aanbod.**
     `listAppDataTauri` in `src/services/recovery/recoveryStore.ts` geeft bij een fout van `readDir` een lege lijst.
     Twee routes lezen die lijst als "dit bestand staat er niet". In een auto-saveronde draagt `planRecoveryCleanup` een
     regel van een vreemd of overgenomen manifest alleen mee als zijn snapshot in de lijst staat, dus `saveTauri`
     schrijft een manifest zonder die regels. Bij de schone afsluiting houdt `planRecoveryExitClear` alleen overgenomen
     regels die in de lijst staan, dus `clearOwnTauri` verwijdert het eigen manifest, ook als het nog een uitgestelde
     regel had. In beide gevallen blijft de snapshot op schijf, maar `loadTauri` biedt haar bij de volgende start niet aan: met
     eigen regels in het manifest of zonder manifest valt het niet terug op de mapscan, en een generatiesnapshot (versie
     3 en later) valt ook buiten die scan. Gezien met een script op `planRecoveryCleanup` (dezelfde vreemde regel komt
     met zijn snapshot in de lijst mee in `carryOver`, met een lege lijst niet) en in een proef van de reviewer
     (GPT-6.2-Sol, review van #1170) via `saveRecovery`, `clearOwnRecovery` en `loadRecovery`. Of `readDir` op de
     appDataDir in de praktijk faalt, is niet nagegaan. — B

1995. **Een mislukte verwijdering in het herstel op de desktop telt als "al weg".** In `saveTauri`, `clearTauri` en
     `clearOwnTauri` (`src/services/recovery/recoveryStore.ts`) vangt een lege `catch` elke fout van `remove` op, en
     daarna haalt de code de naam uit `ownWritten` en de andere boekhoudingssets. Een bestand dat om een andere reden
     bleef staan (rechten, een vergrendeld bestand), valt zo uit de eigen boekhouding en blijft op schijf tot een
     volgende `planRecoveryClear` het op naamvorm vindt. In `clearOwnTauri` gaat het manifest eerst: mislukt het
     weghalen daarvan, dan worden de eigen snapshots daarna toch verwijderd en noemt het manifest bij de volgende start
     snapshots die er niet meer zijn. `loadTauri` geeft die als `readFailures`, dus een herstelkeuze met leesfouten na
     een schone afsluiting. Nagespeeld in een proef van de reviewer (GPT-6.2-Sol, review van #1170): na een geweigerde
     verwijdering van het manifest gaf de volgende lezing die leesfouten. — B

1996. **Zonder Web Locks of `sessionStorage` scheidt het webherstel een gedupliceerd tabblad niet.** `claimLock` in
     `src/services/recovery/recoveryStore.ts` geeft `true` als `navigator.locks` ontbreekt, en `resolveSessionId` geeft
     de vaste id `default` zonder claim als `sessionStorage` gooit. Dan delen twee tabbladen dezelfde sessie-id: een
     gedupliceerd tabblad, en met `default` elk tabblad. `saveWeb` van het ene tabblad verwijdert dan elke ronde de
     documentrecords van die id die het zelf niet open heeft, en `clearRecovery` wist ook de records van het andere. De
     Web Locks API is volgens de specificatie alleen beschikbaar in een beveiligde context, dus niet op een gewoon
     HTTP-adres buiten localhost. Nagespeeld in een proef van de reviewer (GPT-6.2-Sol, review van #1170): twee
     gescheiden paginacontexten met gedeelde testopslag wisten elkaars records, zowel zonder Web Locks als met een fout
     bij het lezen van `sessionStorage`. Een echte browser is niet gebruikt. — B

1997. **Uitstellen in de browser verliest de uitgestelde snapshots als de lijst met vastgehouden sessies niet te
     schrijven is.** `holdWeb` in `src/services/recovery/recoveryStore.ts` zet de huidige sessie-id in de lijst onder
     `HELD_KEY` via `writeHeldSessionIds`, dat een fout van `sessionStorage.setItem` stil opvangt, en schrijft daarna een
     verse sessie-id. Faalt alleen de eerste schrijfactie, dan slaagt Uitstellen, staat de oude snapshot nog in
     IndexedDB, maar leest een volgende paginastart haar niet: haar id is niet de eigen id en staat niet in de lijst. Er
     komt geen melding. Nagespeeld in een proef van de reviewer (GPT-6.2-Sol, review van #1170) waarin alleen de
     schrijfactie voor die lijst faalde. — B

1998. **Met twee vastgehouden versies van één document biedt het webherstel de oudste aan.** `loadWeb` in
     `src/services/recovery/recoveryStore.ts` leest de eigen generatie en daarna de vastgehouden generaties in de
     volgorde van de lijst onder `HELD_KEY`; `holdWeb` zet een nieuwe vastgehouden id achteraan, dus de oudste staat
     vooraan. Van een document dat in meer generaties staat, biedt `loadWeb` alleen de versie uit de eerste aan. Staat
     hetzelfde document in twee vastgehouden generaties, dan komt dus de oudere snapshot terug en niet het latere werk.
     Route in een proef van de reviewer (GPT-6.2-Sol, review van #1170): gedeeltelijk herstel (`holdWeb` houdt de hele
     generatie vast, ook de herstelde versie), doorwerken aan dat document, en bij de volgende herstelvraag uitstellen; daarna
     kwamen de oude IFC-bytes terug. `check-recovery-web-hold.ts` toetst bij een dubbel document alleen dat het één keer
     verschijnt, niet welke versie. Ook gezien in een tussenversie van `check-recovery-identiteit-reeksen.ts` (#1198, reeks 17:
     twee keer `holdRecoveryForLater` met hetzelfde open document); de definitieve proef eist het eigen herstel daarom
     alleen bij de laatst geschreven versie. — B

2314. **Bekende grens (#804, flag aan): de toets van het crashherstel bewijst alleen wat de writer schrijft.** Het herstel
     aanvaardt een koppeling van identiteiten (`snapshotIdentities`) alleen als het herstelde document, opnieuw
     geschreven, byte voor byte de gelezen snapshot oplevert (`rewritesSnapshot`, `src/state/readRecoveryDocument.ts`).
     Velden die de writer niet schrijft of zelf afleidt, ziet die vergelijking niet: `Task.parentId` (de writer nest via
     `childIds`), `Task.resourceIds` (afgeleid uit de toewijzingen), de toewijzings-id's (ontstaan bij elke lezing) en
     een bewaarde GlobalId die de writer toch afleidt. De proef verschuift ze met de hand: van 313 verschuivingen
     aanvaardt de toets er 51 (`check-recovery-gedeelde-globalids.ts`, deel 13). De hernoeming van vandaag schrijft geen van deze
     velden, dus er is geen aangetoonde route naar verlies. Gaat de hernoeming later meer velden aanpassen, dan hoort
     daar eerst een gerichte proef via de gewone herstelroute bij. Review van #1198 ronde 4 (GPT-6.2-Sol, xhigh). — B
     (proef 13 en de code)
2315. **Bekende grens (#804, flag aan): het crashherstel valt in drie gevallen terug op het herstel van main, terwijl de
     koppeling bruikbaar was.** Het document blijft heel; alleen een object met een gedeelde GlobalId (een
     `-dup-N`-object) krijgt dan de identiteit die main bij herstel geeft, zoals vóór #1198. (1) Na het toevoegen en
     toewijzen van een resourcekalender: de lezer zet kalenders met toewijzingen vóór kalenders zonder, en leest de
     nieuwe kalender terug als `rescal-ifc-…` waar de sessie `cal-…` gebruikte; de writer gebruikt dat id in
     hulp-GlobalIds, dus de bytes verschillen en de hele tabel vervalt. (2) Een snapshot in de stand "Datums zoals
     opgeslagen" (rekenslots als `$`, of `recordedSourceFormat`): de toets bouwt de schrijfinvoer vóór de stap die die
     stand activeert (langs de code gevolgd, niet gedraaid). (3) Een snapshot waarvan `FILE_NAME` en
     `IFCOWNERHISTORY` aan weerszijden van een secondegrens zijn geschreven: de writer leest de klok twee keer en de
     toets gebruikt de seconde uit de kop voor beide. Richting: één tijdstip voor beide velden bij het schrijven van
     een snapshot; voor (1) en (2) een vergelijking die objecten en hun verbindingen bewaakt in plaats van bytes.
     Review van #1198 ronde 4 (GPT-6.2-Sol, xhigh). — B (proef van de reviewer voor 1 en 3; 2 uit de code)
2316. **Bekende grens (#804, flag aan): een beschadigde lijst identiteiten zonder één rij wordt deels toegepast.** De
     toets van het crashherstel verwerpt elke rij die het herstelde document oplevert en die niet in de lijst staat,
     maar eist niet dat de lijst volledig is (een verwijderde houder laat terecht een rij minder achter). Met één
     taakrij met de hand uit acht geldige rijen gehaald, bij dezelfde IFC en SHA-256, aanvaardt de toets de overige
     zeven; de taak zonder rij houdt de GlobalId uit de snapshot, zoals op main. De gewone schrijfroute laat geen rij
     weg (de writer telt de oorspronkelijke houders en neemt elke uitgegeven rij mee met haar upsert). Richting: een
     integriteitscontrole over de lijst zelf. Review van #1198 ronde 4 (GPT-6.2-Sol, xhigh). — B (proef van de
     reviewer)

2210. **VERVOLG (#804 fase 2, PR 3): ongebruikte sleutels in `OPS_Assignments` blijven alleen in de merge bewaard, en
     een paar bronvormen weigeren nog.** De merge (een document met een vreemd deel, flag `ifcForeignContent` aan) schrijft
     ongebruikte sleutels terug na de eigen sleutels (`.claude/rules/tauri-ifc.md`, *Ongebruikte sleutels*). Drie grenzen:
     (1) zonder vreemd deel, met of zonder flag, schrijft de gewone writer ze niet en vallen ze bij opslaan weg, zoals op
     main: `prepareIfcOutput` geeft zo'n document de gewone writer zonder bron. (2) Opslaan weigert nog met `niet-gedragen`
     of `niet-eenduidig` als de writer de pset van de bron niet letterlijk kan teruggeven: een ongebruikte sleutel vóór of
     tussen de eigen sleutels, een kale sleutel vóór de `#n`-sleutels, of een bron waarin een ander programma een
     toewijzing wegnam die niet de laatste was (de eigen sleutels krijgen dan een ander nummer). De verliesbewaking eist
     dezelfde namen en dezelfde volgorde in de pset. Dat is veilig (niets gaat stil verloren), maar strenger dan nodig: de
     lezer kijkt niet naar die volgorde. Richting: de verliesbewaking laat in `OPS_Assignments` een andere volgorde en de
     hernummering van het ontwerp (§4.2) toe. (3) Krijgt een nieuwe eigen sleutel de naam van een vreemd lid in dezelfde
     pset (een vreemde `IFCPROPERTYENUMERATEDVALUE('<GlobalId>#2',…)` en een derde toewijzing), dan weigert opslaan met
     `uitvoer-controle` (dubbele naam): de writer nummert eigen sleutels op hun plek in de lijst. Zonder die weigering
     schreef de merge twee properties met dezelfde naam (review 1 van #1181). Een ongebruikte sleutel slaat zo'n naam wel
     over. Gemeten in `check-ifc-foreign-ongebruikte-sleutels.ts` (blokken "grens" en "review 1, vangnet"). — B

2257. **Een bestaand IFC met twee identiteiten of twee ouders komt via Openen met het conflict in de store.** Gemeld in
     de review van #1183 ronde 4 (GPT-6.2-Sol), als route in de app, met een synthetisch beschadigd eigen IFC. Twee
     gevallen. (1) Twee verschillende `IFCTASK`-records met dezelfde GlobalId: Openen houdt beide taken, want de interne
     id's zijn al uniek en `ensureUniqueImportIds` (`src/services/importNormalize.ts`) kijkt niet naar `ifcGlobalIds`.
     Opslaan als IFC geeft de tweede taak stil een andere GlobalId; `writeIfcx` weigert met `inconsistent` en noemt
     beide taken en de GlobalId. (2) Eén kind in de kinderlijsten van twee `IFCRELNESTS`: Openen houdt beide lijsten en
     zet de laatst gelezen ouder in `parentId` (`extractNesting` in `src/services/ifc/ifcReader.ts`). Opslaan als IFC
     bewaart beide lijsten; `writeIfcx` weigert met `inconsistent` en noemt het kind en beide ouders. Geen gewone
     schermbewerking maakt deze toestand. Niet opgelost in #1183 (besluit van Trias bij fixronde 4). Voorstel: bij
     Openen het conflict melden en laten rechtzetten, voor STEP en IFCX gelijk. — B

2223. **IFCX: de vastgepinde schema's van IFC5-development en hun eigen voorbeeld Hello Wall spreken elkaar tegen.**
     Open Planner Studio schrijft in de kop `ifcxVersion: "ifcx_alpha"` en `dataVersion: "1.0.0"`, en kale UUID's als
     pad (`src/services/ifc/ifcx/ifcxWriter.ts`, docs/ifcx-profiel.md). Op commit `1a63082` van
     buildingSMART/IFC5-development heeft de TypeSpec-kop die twee velden (`schema/ifcx.tsp`, regels 7–24), net als het
     voorbeeld Hello Wall (`examples/Hello Wall/hello-wall.ifcx`, regels 1–12). Het gegenereerde OpenAPI-bestand
     (`schema/out/@typespec/openapi3/openapi.yaml`, regels 64–79) eist in de kop `version` in plaats daarvan. Het
     padpatroon `</[A-Za-z0-9_/.:]+>` staat in beide weergaven (`ifcx.tsp` en `openapi.yaml`, regels 168–170) en
     verwerpt een kale UUID, zowel die van Open Planner Studio als die van Hello Wall (regels 95–99). De functie
     `Validate` in `src/ifcx-core/schema/schema-validation.ts` (regels 124–151) toetst alleen attribuutwaarden tegen
     hun schema, niet de kop of de paden. Zelf nagelezen op die commit, na de review van #1183 ronde 2 (GPT-6.2-Sol).
     Gevolg: een letterlijke toets van het bestand tegen `openapi.yaml` of het padpatroon breekt af op de kop of op
     elk pad, ook bij Hello Wall. Voorstel: in F3-6 vastleggen welke ingang echt valideert (de functie `Validate`, de
     TypeSpec of het OpenAPI-bestand), en Hello Wall als controle voor dat referentiecontract gebruiken. — B
     Vastgelegd in F3-6 (27 november 2026): de ingang is `LoadIfcxFile` uit `src/ifcx-core/workflows.ts`, de functie
     achter `ifcx-cli compose`, die `Validate` aanroept (`scripts/ifcx/ifc5-controle.mjs`); het OpenAPI-bestand en het
     padpatroon gebruikt de controle niet. Hello Wall kan die ingang niet zonder netwerk toetsen: zijn attributen krijgen
     hun schema via vijf imports van `https://ifcx.dev/…`, die niet in de repository staan. Op die commit geeft de
     validator op Hello Wall `Missing schema "bsi::ifc::class"`, en de compositie leest het bestand wel (beide gedraaid
     op aia09-mp50). De workflow `ifcx.yml` haalt niets van ifcx.dev op en gebruikt Hello Wall en het IFC Hero Model
     alleen als vreemd bestand dat de lezer moet weigeren. De tegenspraak tussen TypeSpec en OpenAPI blijft staan; ze
     telt pas als een controle de kop of de paden tegen een van beide gaat toetsen.

2010. **De MSPDI-lezer telt een dag vóór de `T` in een taakduur als 1440 minuten, ook in werktijd; wat een schrijver
      daarmee bedoelt, is niet nagegaan.** `mspDurationMinutes` (`src/services/msproject/mspdiReader.ts`) rekent een
      dagcomponent als 1440 minuten. Nagespeeld met een script op een kalender van 8 uur per dag, taak zonder
      OPS-markering: `<Duration>PT16H0M0S</Duration>` geeft 960 minuten (2 dagen), `P2D` en `P2DT0H0M0S` geven allebei
      2880 minuten (6 dagen); de review van #1200 zag hetzelfde. Dezelfde functie leest ook `<RemainingDuration>` en het
      werk van een toewijzing. Of een schrijver met `P2D` twee werkdagen of 48 uur bedoelt, en of zo'n schrijver bestaat,
      is niet nagegaan; daarvan hangt af of 2880 minuten klopt. — B

2249. **VERVOLG (#1199): de melding bij het wissen komt alleen bij taken en resources.** `notifyForeignLinksDropped`
      (`src/state/foreignLinksNotice.ts`) hangt aan `deleteTask`, `deleteTasksBulk`, `dissolveTasksBulk`,
      `removeResource` en Opnieuw van zo'n stap. Wist de planner een relatie (`removeSequence`) of een kalender (de
      kalenderdialoog), of wist hij via MCP, het IFC-paneel of een extensie, dan hoort hij pas na het opslaan hoeveel
      gegevens van een ander programma zijn aangepast of verwijderd (`notifyForeignChangesWritten`). Gezien in de code;
      `check-ifc-document-save.ts` toetst voor die routes alleen de melding na het opslaan. Opnieuw (Ctrl+Y) geeft elke
      herstelde undo-stap door aan dezelfde teller: wist de planner een losse gekoppelde relatie of wiste hij via MCP
      (`planner_delete_tasks`), dan komt er bij die eerste wissing geen wismelding, maar na Ctrl+Z en Ctrl+Y alsnog wel,
      als die stap een stuk van een ander programma laat vervallen (gezien in de code door de reviewer van #1199,
      ronde 6; niet nagespeeld). Richting: dezelfde aanroep in `removeSequence` en `commitCalendarLibrary`. Sinds PR 7
      van #804 heeft de melding de knop *Ongedaan maken*; die geldt dus ook alleen bij taken en resources. Ctrl+Z en de
      volgende opslag zetten de stukken van een ander programma wel bij elke manier van wissen terug. — S
2251. **Veel taken wissen in een bestand met een gebouwmodel, en dan opslaan, weigert met `planning-na-openen`.** Met
      de flag *IFC met gebouwmodel openen* aan: een gegenereerde planning van 10.000 taken
      (`generateBenchmarkProject(10_000, { seed: 0x5eed })` via `writeIFC`, met één `IfcWall` erbij en geen koppeling),
      5.000 bladtaken wissen met `deleteTasksBulk` en dan `prepareIfcWrite`: de merge weigert met
      `planning-na-openen`, `taak bm-top-16.time.lateStart: "2028-07-04T07:00" → "2030-11-26T07:00"`. Eén bladtaak
      wissen schrijft wel. Nagespeeld met een script op main `ee9281b5d` en op de branch van #1199, met dezelfde
      uitkomst; het komt dus niet uit #1199. Op die branch weigert het ook na `runCPM` (F5), met een koppeling erbij; of
      main na F5 ook weigert, is niet nagegaan. Vermoeden: de geschreven late datum van een samenvattingstaak en wat het
      heropenen ervan maakt, lopen uiteen als veel kinderen weg zijn. — B
2357. **VERVOLG (#1199): de telling na het opslaan is een gewone melding, en de planner kan haar missen.** Met de vraag
      vóór het opslaan aan (#804, besluit eigenaar 25 november 2026) ziet de planner bij elke handmatige opslag met verlies het
      aantal vóór het schrijven, en komt er geen telling achteraf. De telling achteraf (`notifyForeignChangesWritten` in
      `src/state/foreignChangesWrittenNotice.ts`, een blijvende info zoals `notifications.siteSaveConflictCopy`, met de
      naam van het geschreven bestand) verschijnt bij latere automatische opslagen met verlies na *Opslaan* voor dit
      document en schrijfdoel, bij een opslag met de vraag uit ("Niet meer vragen", terug te zetten
      in Instellingen → Meldingen) en bij een export (Exporteren → IFC en de export met de resourcebibliotheek;
      `planner_export_ifc` geeft het aantal in zijn antwoord). Daar deelt ze de grenzen van de meldingen van main:
      - de telling is weg na herladen in de browser, na een crash, na een herstart door de updater en na afsluiten, als de
        planner haar nog niet las; het bestand is dan al zonder de vervallen gegevens geschreven;
      - bij meer dan drie meldingen tegelijk verdringt de stapel volgens de regels van main (knownbug 2253); een telling
        kan zo een andere melding verdringen of zelf verdrongen worden;
      - de planner krijgt de telling in het venster waarin hij opsloeg; een tweede venster toont haar niet;
      - in de browser kent de app de map van een bestand niet: twee bestanden met dezelfde naam in verschillende mappen
        krijgen dezelfde regel als hun aantal gelijk is (de desktop-app noemt het volledige pad).
      De vraag uit en een export zijn geen gemiste telling in de zin van de tiende voorwaarde: de vraag uit is een
      uitdrukkelijke keuze die terug te zetten is, en een export verandert het document en het geopende bestand niet.
      Automatisch opslaan vraagt bij de eerste keer voor dit document en schrijfdoel (besluiten 27 en 28 november 2026).
      Sinds PR 7 van #804 brengt Ctrl+Z na het opslaan de stukken bij de volgende opslag
      terug, zolang het document open is; de vraag en de telling zeggen dat niet.

      De waarschuwing bij het wissen (`notifyForeignLinksDropped` in `src/state/foreignLinksNotice.ts`) is ook een gewone
      melding: een info van main met het aantal van die ene wisstap en, sinds PR 7 van #804, de knop *Ongedaan maken*
      (de bewaking van de knop van main, `watchNotice`; de regel van de knop staat hieronder). Ze deelt dezelfde grenzen.
      Staan er al drie meldingen open, dan kan ze ontbreken: het meldingenkanaal van main bepaalt welke melding plaatsmaakt. Zijn
      het drie schrijffouten of drie tellingen van eerdere opslagen, dan haalt de stapel de wismelding meteen weer weg
      en ziet de planner haar niet; staat er een gewone info of een passende weigering tussen, dan wijkt die en blijft
      de wismelding zichtbaar. Het opslaan laat de gegevens in beide gevallen vervallen.
      De knop staat er zolang de melding zichtbaar is (12 s, of tot het kruisje), de wisstap de stap van Ctrl+Z van het
      actieve document is, de projectgegevens sinds het wissen gelijk zijn en de flag aan staat. Ctrl+S en Automatisch
      opslaan halen hem niet weg; een nieuwere stap, Ctrl+Z, een ander tabblad, een verversing uit de
      resourcebibliotheek of de flag uit halen de melding met haar knop definitief weg (`watchNotice` in
      `src/state/otherWorkNotice.ts`). Grenzen daarvan:
      - Automatisch opslaan begint pas na 30 s zonder wijziging (`MODEL_AUTOSAVE_REST_MS` in
        `src/services/actualAutosave/modelAutoSaveRhythm.ts`); de melding is dan meestal al weg. Ctrl+Z zet daarna
        nog steeds terug, en de telling van die opslag heeft geen knop;
      - Ctrl+Y van de wisstap meldt alleen opnieuw als de huidige bron nog iets heeft dat bij de volgende opslag
        vervalt: na wissen, opslaan, Ctrl+Z en Ctrl+Y is dat aantal nul (de bron is al zonder die stukken), dus komt
        er geen melding en geen knop (gezien in de code door de review van #1265, ronde 1);
      - staat de vraag vóór het opslaan open, dan is de knop niet te bedienen: de rest van het scherm is inert en ligt
        onder de donkere laag, en Ctrl+Z is bevroren. Na *Annuleren* staat de melding er nog (als haar 12 s niet om
        zijn) en zet de knop terug. Gezien in de app (dev-server, `bonsai-4d.ifc`, PR 7, herstelronde 1); duurt de vraag
        langer dan 12 s, dan is de melding daarna weg en blijft Ctrl+Z;
      - de melding hangt alleen aan het wissen van taken en resources (knownbug 2249).
      Dit is de twaalfde voorwaarde voor het
      standaard aanzetten van de flag: de planner mist de waarschuwing bij het wissen niet en kan vanuit die waarschuwing
      ongedaan maken. Besluit technisch eigenaar, 25 november 2026 (fixronde 5). — S
2354. **VERVOLG (#804 PR 7): wat `detached` nog niet meeneemt.** Ctrl+Z na het opslaan zet de stukken van de
      wijzigingslijst, de constante slots van een teruggekomen object en de leden van een bewaarde relatie van een ander
      programma terug (`src/services/ifc/foreign/detached.ts`). Nog niet, gezien in de code:
      - de onbekende JSON-sleutels van een verdwenen object: die zijn er pas met #1188;
      - de ongebruikte sleutels in `OPS_Assignments` van een verwijderde taak: ze staan op de wijzigingslijst, maar de
        writer krijgt ze na Ctrl+Z niet terug (`unusedKeysForWriter` leest alleen de bron);
      - een vreemd lid van een eigen pset van een verwijderd object: het blijft als los stuk staan (§4.2 stap 3), maar
        hangt na Ctrl+Z niet weer aan de pset van het object;
      - de domeinslots van een teruggekomen object van een ander programma: die schrijft de writer in zijn eigen vorm,
        met dezelfde waarden (de constante slots, zoals de owner history, komen wel terug);
      - laat een opslag geen vreemd deel meer over (alles van het andere programma wees naar wat gewist is), dan heeft
        de bron geen vreemd deel en dus geen `detached`; Ctrl+Z brengt het dan niet terug;
      - een stuk dat bij terugzetten een nieuw `#id` kreeg en nog een lid mist, terwijl een ander bewaard stuk naar zijn
        oude `#id` verwijst: die verwijzing vindt het later niet meer.
      Geen van deze gevallen zit in `bonsai-4d.ifc` of de pinbron; `check-ifc-foreign-detached.ts` toetst ze niet. — S
2371. **Na een opslag een tweede taak onder dezelfde ouder wissen en opslaan weigert met `niet-eenduidig`.** Flag aan,
      `tests/fixtures/ifc-foreign/bonsai-4d.ifc`: *Wand A bouwen* wissen, opslaan, *Wand B bouwen* wissen, opslaan. De
      tweede opslag weigert (`ifcForeignMergeRefused`); de verliesbewaking koppelt de gewiste taak `#108` aan de regel
      van *Ruwbouw* (`IFCTASK #108 … heeft in de uitvoer na de bewerking dezelfde tegenhanger (#100) als een ander stuk
      van de bron`). Zonder de tussentijdse opslag schrijft dezelfde reeks wel. Nagespeeld met een script op main
      `4f9c435c9` en op de branch van PR 7, met dezelfde uitkomst; het komt niet uit `detached`. Er gaat niets verloren
      (de opslag weigert), maar de planner kan zo niet opslaan; *Exporteren zonder gebouwmodel* blijft de uitweg. De
      eigenschapsproef van PR 7 vond het (zaad 18) en laat zo'n reeks alleen door als dezelfde reeks met de bron zonder
      `detached`, via de echte opslagcommit, op dezelfde stap letterlijk dezelfde fout geeft.
      `check-ifc-foreign-detached.ts` legt de kortste reeks en de fout vast (29 regels `niet-eenduidig`, de eerste
      `IFCRELASSIGNSTOCONTROL #248, argument 1 na de bewerking: #232 → #101`); main `376c83a94` geeft letterlijk
      dezelfde tekst, ook in Pacific/Midway (gemeten met een script). Dit raakt gewoon werk met een gewoon bestand. — B
2380. **Een mijlpaal via `updateTask` een duur geven en opslaan weigert met een vreemd deel, ook op main.** Flag aan,
      de mijlpaal *Start of refurbishment* (`task-mvp6eel2x2ge26`, duur 0) krijgt met `updateTask` een
      `scheduleDuration` van 1, en `isMilestone` blijft `true`. Ctrl+S en Automatisch opslaan weigeren dan. Op de pinbron
      (`tests/planning/ifcBonsaiPin.ts`) met `bronvorm-leest-anders`: `60 veld(en) in de vorm van de bron lezen na
      openen anders: taak task-mvp6eel4sh9b27, time.scheduleFinish: "2027-05-12T07:00" na herlezen in plaats van
      "2027-05-12T16:00"; …`. Op `tests/fixtures/ifc-foreign/eigen-plus-model.ifc` met `planning-na-openen`:
      `taak task-mvp6eel2x2ge26.time.scheduleDuration: 1 → 0`. Nagespeeld met een script via de desktoproute, op main
      `376c83a94` en op de branch van PR 7 van #804, met letterlijk dezelfde fout. Een resource toevoegen hoort er niet
      bij: in het rapport van PR 7 (ronde 0) stond het als "een resource erbij en dan Automatisch opslaan", maar al de
      eerste opslag na de duur weigert, en Ctrl+S, een resource erbij, Ctrl+S schrijft. Of de app zelf (het duurveld,
      het raster, MCP) een mijlpaal zo een duur kan geven, is niet nagegaan; zie ook knownbug 2234 (een taak tot
      mijlpaal maken). Er gaat niets verloren (de opslag weigert). — B
2381. **VERVOLG (#804 PR 7): commentaar vóór een vervallen stuk gaat bij terugzetten verloren.** De wijzigingslijst
      bewaart van een vervallen stuk de hele bronspanne, met eventueel commentaar (`/* … */`) vóór de entiteit
      (`foreignChangeList` in `src/services/ifc/foreign/foreignReferences.ts`). Krijgt het stuk bij Ctrl+Z na het
      opslaan een nieuwe plek direct na het P-blok, dan neemt `renderedRestorations` (`src/services/ifc/foreign/detached.ts`)
      alleen de entiteit mee (`subarray(skipBlank(…))`) en valt dat commentaar weg. Zonder tussentijdse opslag blijft het
      commentaar staan. Gezien in de code door de review van #1265, ronde 1; niet nagespeeld. Richting: de voorloop apart
      bewaren en bij het invoegen meenemen. Een randgeval: een STEP-bestand met commentaar tussen de regels. — S
2384. **Alle taken van een Bonsai-bestand wissen en opslaan weigert met `planning-na-openen`, ook op main.** Flag aan,
      `tests/fixtures/ifc-foreign/bonsai-4d.ifc`: wis *Ruwbouw* (met haar kinderen) en *Stucwerk* en sla op. De opslag
      weigert, omdat *Ruwbouw* na heropenen van de kandidaat terug is. Main geeft letterlijk dezelfde weigering;
      `detached` verandert er niets aan. De proef `check-ifc-foreign-detached.ts` legt de weigering vast met haar
      kortste reeks en de precieze fouttekst (geval "alle taken van bonsai-4d.ifc gewist", vijf reeksen in de
      eigenschapsproef). Gewoon werk dat nog niet schrijft; hoort bij 2251 (veel taken wissen weigert met
      `planning-na-openen`). Gevonden bij de herstelronde van #1265; de weigering op main is door de bouwer met een
      script gemeten, door de review van ronde 2 niet opnieuw uitgevoerd. — B

2376. **Terwijl de vraag vóór het opslaan staat, toont de statusbalk "Opslaan…".** De opslag telt als lopend vanaf
      Ctrl+S (`trackSave` in `src/state/slices/fileSlice.ts` verhoogt `saveState.saving` vóór de poging), dus ook terwijl
      de app op het antwoord wacht. Achter de modale vraag staat dan "Opslaan…"; na Annuleren wordt het weer "Niet
      opgeslagen". Zo werkt het nu ook bij de schemavraag en de waarschuwing over te krappe ankers, die hun vraag ook
      binnen de poging stellen. Gezien in de code (`saveStatusOf` in `src/state/documentSaveState.ts`), niet in de app
      bekeken. Eén regel voor alle vragen binnen een opslagpoging hoort in een eigen PR. — S

2303. **De P6 XML-lezer rekent de eenheden van een materiaaltoewijzing om alsof het uren zijn.** In de toewijzingslezer
      van `readP6XmlProject` (`src/services/p6/p6xmlReader.ts`) worden `PlannedUnits`, `ActualUnits` en `RemainingUnits`
      voor elke soort resource keer 60 genomen en aan `importedWorkFields` gegeven; wijken ze af van de afgeleide, dan
      komen ze in `plannedWorkMinutes`, `actualWorkMinutes` en `remainingWorkMinutes`, velden in werkminuten
      (`src/types/resource.ts`). De XER-lezer geeft een materiaaltoewijzing geen werkvelden (`xerResourceAssignments.ts`).
      Nagespeeld met een script via `readP6XMLDocuments`: een materiaal `Beton` (eenheid `m3`) op een taak van 480
      minuten met `PlannedUnitsPerTime` 1.25 en `PlannedUnits`/`RemainingUnits` 3 geeft `plannedWorkMinutes` 180 en
      `remainingWorkMinutes` 180; met 10 geeft het geen werkvelden, omdat 600 minuten gelijk is aan de afleiding. Open
      vraag: of `PlannedUnits` van een materiaal in P6 XML uren zijn of de eigen eenheid van het materiaal; Oracle P6 Help
      beschrijft materiaal met een eigen eenheid (https://docs.oracle.com/cd/F88966_01/p6help/en/33987.htm, aangedragen
      in de review en niet zelf gelezen). Welke berekening die velden daarna voor materiaal gebruikt, is niet nagegaan.
      — B

2304. **De projectstart uit P6 XML houdt geen tijd, ook niet op een uurkalender.** `readP6XmlProject`
      (`src/services/p6/p6xmlReader.ts`) leest `PlannedStartDate` van het project op een uurkalender met zijn tijd
      (`xmlTaskDate`), maar zet `project.startDate` daarna op het anker dat `resolveMissingScheduleDates`
      (`src/services/importDates.ts`) teruggeeft, en dat is het datumdeel. Nagespeeld met een script via
      `readP6XMLDocuments`: een bestand met een projectkalender in twee blokken per dag en `PlannedStartDate`
      `2026-11-23T09:00:00` geeft een uurkalender, `project.startDate` `2026-11-23` en een taakstart `2026-11-23T09:00`.
      De eerste lezing met tijd verandert zo niets aan wat de lezer levert (ADR 0264). — B

2305. **Na een P6 XML met `SequenceNumber` volgt `childIds` van een WBS-taak een andere volgorde dan de takenlijst.**
      `readP6XmlProject` (`src/services/p6/p6xmlReader.ts`) sorteert de WBS-taken op `SequenceNumber`, maar vult
      `childIds` van de ouder in de documentvolgorde. Nagespeeld met een script via `readP6XMLDocuments`: onder WBS `R`
      staan in het bestand eerst `A` (`SequenceNumber` 2) en dan `B` (`SequenceNumber` 1); de takenlijst geeft `R, B, A`,
      `childIds` van `R` geeft `A, B`. Welke delen van de app de volgorde uit `childIds` halen, is niet nagegaan. — B

2310. **Een `.mpp`-kalender die op een half uur begint, wordt een uurkalender door een taak op dat halve uur.**
      `mppAnchorClock` (`src/services/mpp/mppReader.ts`) maakt het anker uit `workStartHour` als heel uur, en
      `mppCalendars.ts` zet dat bij één blok per dag op het hele uur eronder (`Math.floor`). In een proef kreeg een
      kalender met één blok vanaf 07:30 bij `readMPP` ankeruur 7: een taak om 07:30 gaf in `readTasks` het signaal van
      `hasNonAnchorTime`, de kalender werd een uurkalender en de taak hield 07:30. Met een blok vanaf 07:00 hield de
      taak alleen de datum. De promotie bewaart hier de tijd uit het bestand; een nadeel voor de planner is niet
      vastgesteld. — B

2312. **Zonder `RESUME` begint het restwerk van een `.mpp`-toewijzing direct na haar verrichte werk.**
      `computeShiftedAssignmentPeriods` (`src/services/mpp/mppReader.ts`) schuift de resterende periodes van een
      toewijzing waarvoor de decoder minstens één werkelijke periode oplevert naar haar `RESUME` als `CalendarEngine.isHourMode`
      waar is, en zonder `RESUME` of bij een onware `isHourMode` naar het einde van haar laatste verschoven werkelijke
      periode. Dat geldt voor splits en contouren. In een proef met een taakstart om 08:00 en een
      toewijzingsstart om 09:00 begon het restwerk zonder `RESUME` op taakminuut 180, en met een hervatting op de
      volgende werkdag op minuut 480. Volgens het weggehaalde commentaar heeft die terugval geen steun in MPXJ
      (`AssignmentField.RESUME` heeft daar geen standaardplek in de veldkaart). Wat MS Project bij een ontbrekend
      `RESUME` doet, is niet getoetst. — B

2313. **Een `.mpp`-taak wandelt ook over een resourcekalender waarvan feestdag en werkende uitzondering elkaar bij de
      opgeslagen duur opheffen; of het einde na een duurwijziging klopt met MS Project, is onbekend.**
      `calendarDiffersIncludingExceptions` (`src/services/mpp/mppReader.ts`) telt zo'n kalender als afwijkend (als beide kalenders `workTime` hebben), dus bij
      één kandidaat levert `deriveTimephasedWindowsForTasks` een wandeling over de resourcekalender (ADR 0288). In een
      proef met een vrije dinsdag en een werkende zaterdag gaf 4800 minuten op beide kalenders hetzelfde einde; bij 960
      en 1920 minuten eindigde de resourcekalender één werkdag later. Volgens het weggehaalde commentaar gebeurt dat in
      `mpp14timephasedsegments(manual).mpp` ("Task Seven", "Task Eight"). Het corpus heeft geen uitkomst van MS Project
      voor een bewerkte duur. — B

2317. **Een resourcekalender die alleen in de werktijden van een werkende uitzondering afwijkt, geeft een `.mpp`-taak
      met één toewijzing geen wandeling.** `calendarDiffersIncludingExceptions` (`src/services/mpp/mppReader.ts`)
      vergelijkt alleen als beide kalenders `workTime` hebben, en dan de weekblokken en de datumbereiken van feestdagen en
      werkende uitzonderingen, niet de blokken binnen een werkende uitzondering. In een proef met één werkresource, dezelfde uitzonderingsdatum en een latere start
      op die dag gaf de vergelijker `false`; dezelfde 120 werkminuten eindigden op de twee kalenders om 10:00 en 12:00.
      De lezer levert dan voor die taak geen wandeling. Of MS Project daar over de resourcekalender plant, is niet nagegaan. — B

2338. **Een OPS-tekstveld in P6 XML heeft geen lengtegrens; bewaart P6 bij XML-import minder, dan gaat het veld
      verloren.** `writeP6XMLWithReport`
      (`src/services/p6/p6xmlWriter.ts`) schrijft de JSON van `OPS_DayMeasureLags`, `OPS_DayMeasureDurations`,
      `OPS_ExactMinutes` en `OPS_LiteralCalendars` helemaal, zonder lengtegrens. Oracle documenteert 255 tekens voor
      `UDFValue.Text` in de Web Services API (P6 EPPM Web Services Reference, "UDFValue",
      `docs.oracle.com/cd/F88966_01/English/Integration_Documentation/p6_eppm_web_services_reference/42371.htm`;
      aangedragen in de review van #1240, niet zelf gelezen); of de XML-import van P6 een langere waarde weigert of afkapt, is niet beproefd. Kort P6
      een waarde in, dan is ze ongeldige JSON en leest OPS haar als geen record (`parseFieldRecords`, `parseLagRecords` in
      `xmlDayMeasure.ts`); een ongeldige lijst `OPS_LiteralCalendars` laat de lezer terugvallen op het tijdsignaal (ADR
      0264). Dezelfde grens in MSPDI: 290 en 304. Gelezen in de code. — S

2339. **De P6 XML-export schrijft een toewijzing op een samenvattingstaak met het `ObjectId` van een WBS als
      activiteit.** `writeP6XMLWithReport` (`src/services/p6/p6xmlWriter.ts`) neemt het `ActivityObjectId` van een
      toewijzing uit `taskObjMap`, dat ook de WBS-elementen nummert, en slaat alleen een toewijzing zonder taak of
      resource over. Nagespeeld met een script op `tests/planning/fixtures/p6xml-genest-meerdere-projecten.xml` (via
      `readP6XML`): met een extra toewijzing op de samenvattingstaak `Ruwbouw` staat er een `<ResourceAssignment>` met
      `ActivityObjectId` 1, het `ObjectId` van een `<WBS>` en van geen `<Activity>`; terug inlezen geeft alleen de
      toewijzing op de bladtaak. De exportmelding telt zo'n toewijzing als verlies (`summaryAssignments`,
      `p6XmlExportNotice.ts`); de XER-writer slaat haar over (`xerWriter.ts`). Zo'n toewijzing komt in de app via een
      MSPDI-import. Het taakpaneel weigert haar (`assignResource` in `src/state/slices/resourceSlice.ts`, met
      `isSummaryTask`); het raster toetst alleen `childIds` (`planTaskAssignmentSet` in
      `src/engine/taskGrid/assignmentPlan.ts`), zodat een lege WBS uit XER (`isSummary` zonder kinderen) daar wel een
      toewijzing krijgt. Proef uit de review van #1240: een toewijzing op een samenvatting via een MSPDI-import valt na
      P6 XML-export en heropenen weg, en de exportmelding telt één verlies. Wat P6 met zo'n verwijzing doet, is niet
      getoetst. — B

2340. **De P6 XML-export schrijft een relatie met een samenvattingstaak met het `ObjectId` van een WBS als
      activiteit.** `writeP6XMLWithReport` (`src/services/p6/p6xmlWriter.ts`) neemt `PredecessorActivityObjectId` en
      `SuccessorActivityObjectId` uit `taskObjMap`, dat ook de WBS-elementen nummert; ook het lagrecord van zo'n
      relatie komt op de opvolger. Nagespeeld met een script op `tests/planning/fixtures/p6xml-genest-meerdere-projecten.xml`
      (via `readP6XML`): een extra FS-relatie van de samenvattingstaak `Ruwbouw` naar een bladtaak geeft een
      `<Relationship>` met `PredecessorActivityObjectId` 1, het `ObjectId` van een `<WBS>`; terug inlezen geeft alleen
      de drie relaties van de bron. In die proef was de bladtaak een kind van `Ruwbouw`, een relatie die de app bij
      gewoon aanmaken weigert. Een relatie van een samenvatting naar een taak buiten haar eigen tak accepteert de app
      wel (`relationVerdict` in `src/state/relationRules.ts` weigert alleen een eigen voorouder); proef uit de review
      van #1240: zo'n relatie gaf één verliesregel (`summaryRelations`, "P6 kent die relatie niet") en na heropenen
      nul relaties. Wat P6 met zo'n verwijzing doet, is niet getoetst. — B

2341. **Twee bladtaken met dezelfde korte WBS-code krijgen in P6 XML hetzelfde activiteit-`Id`.**
      `writeP6XMLWithReport` (`src/services/p6/p6xmlWriter.ts`) schrijft `wbsCode` (anders het taak-id) als `<Id>`, en
      `renderP6XmlWithReport` (`p6xmlSchemaOrder.ts`) maakt alleen een waarde uniek die hij inkort tot 40 tekens.
      Nagespeeld met een script op `tests/planning/fixtures/p6xml-genest-meerdere-projecten.xml` (via `readP6XML`): twee
      bladtaken met `wbsCode` `DUP` geven twee `<Activity>` met `<Id>DUP</Id>`. De XER-writer maakt elke code uniek
      (`uniqueCode`). Proef uit de review van #1240: met *WBS auto* uit en twee bladtaken die in het taakpaneel of het
      raster de code `DUP` krijgen, bevat de export beide codes, opent OPS beide met aparte interne ids, en geeft de
      exportmelding geen regel. Wat de P6-client met dubbele activiteit-`Id`'s doet, is niet beproefd. Issue #1242. — B

2342. **De kalenderkeuze van een samenvattingstaak verdwijnt na P6 XML-export en heropenen, en de kalender zelf ook
      als geen activiteit of resource ernaar verwijst.** `writeP6XMLWithReport` (`src/services/p6/p6xmlWriter.ts`) maakt een kalender
      `Global` als een taak haar in `calendarId` noemt, ook een samenvattingstaak, maar een `<WBS>` draagt geen
      `CalendarObjectId`. De keuze valt dus altijd weg: na heropenen heeft de samenvattingstaak de projectkalender, ook
      als een bladtaak dezelfde kalender via `CalendarObjectId` houdt (gelezen in de code, niet nagespeeld).
      `readP6XmlProject` (`src/services/p6/p6xmlReader.ts`) neemt een `Global`-kalender alleen mee als een activiteit
      of resource ernaar verwijst, dus zonder zo'n verwijzing verdwijnt ook de kalender zelf. De exportmelding geeft
      voor geen van beide een regel (`exportP6XmlLossNotice`). Proef uit de review van #1240: een bibliotheekkalender,
      in het taakpaneel gekozen voor een samenvattingstaak terwijl kinderen en resources hun eigen kalender houden,
      staat na export als `Global` in het XML en ontbreekt na heropenen. Issue #1241. — B

2343. **Een feestdag of werkende uitzondering van meer dan 3660 dagen wordt in P6 XML zonder melding ingekort.**
      `isoDaysInclusive` (`src/services/p6/p6xmlWriter.ts`) geeft per feestdag of werkende uitzondering hoogstens 3660
      datums, vanaf de begindatum; `holidayOrExceptionsNode` schrijft alleen die. De exportmelding geeft er geen regel
      voor. Proef uit de review van #1240: een uitzondering die op 12 januari 2000 eindigt, eindigde na heropenen op 8
      januari 2000; met de grens van 3660 datums hoort daar de begindatum 1 januari 1990 bij. — B

2344. **Een lege WBS-rij uit P6 XML komt bij de volgende P6 XML-export terug als activiteit.**
      `readP6XmlProject` (`src/services/p6/p6xmlReader.ts`) maakt van elke `<WBS>` een taak zonder `isSummary`, en een
      `<WBS>` zonder kinderen houdt lege `childIds`. `writeP6XMLWithReport` schrijft een taak waarvoor `isLeafTask` waar
      is als `<Activity>`, dus zo'n rij gaat bij de volgende export als activiteit en verliest haar WBS-identiteit. De
      XER-lezer zet `isSummary` wel (`xerReader.ts`). Gelezen in de code. Issue #1242. — B

2345. **Twee werkende uitzonderingen op één datum: in P6 XML wint de laatste, ook zonder eigen blokken.**
      `holidayOrExceptionsNode` (`src/services/p6/p6xmlWriter.ts`) zet per datum één element in een kaart; een latere
      werkende uitzondering zonder eigen blokken overschrijft daar een eerdere met blokken, met haar terugvalblokken: die
      van haar weekdag, op een vrije weekdag die van de eerste werkdag, en anders het blok van `workStartHour` tot
      `workEndHour`. De motor houdt dan de blokken van de eerdere (`buildWorkingExceptions`, knownbug 2004). Wijken de
      terugvalblokken daarvan af, dan kan die datum na export en heropenen andere werktijden dragen dan de motor in de
      app gebruikte (aansluitende blokken voegt de lezer samen). Gelezen in de code. — B

2462. **Een XER-activiteit zonder geplande start en einde kan na openen een gepland einde in 1901 krijgen.** Zonder
      statusdatum en `PROJECT.plan_start_date` krijgt zo'n activiteit in `readXerProject`
      (`src/services/xer/xerReader.ts`) de tijdelijke start `0001-01-01` en hetzelfde einde.
      `resolveMissingScheduleDates` (`src/services/importDates.ts`) vervangt de start door het anker, maar
      `finishFromStartAndDuration` rekent onder meer geen einde voor een positieve urentaak op een uurkalender of voor
      een duur die geen geheel aantal dagen is, en dan blijft het einde `0001-01-01`; een nulduur en een taak in de
      dagenmaat met hele werkdagen en een start zonder kloktijd krijgen wel een einde (proef uit de review van #1256). De openingsmelding telt alleen de ontbrekende start
      (`xerMissingPlannedStarts`). Nagespeeld met `readXER` en `payloadFromImport` op een fixture: kalender `C1` met
      lege `clndr_data`, PROJECT zonder `last_recalc_date` en `plan_start_date`, een taak van 8 uur op 2026-06-01 en
      een taak van 2 uur zonder `target_start_date` en `target_end_date`. Die tweede taak krijgt in `readXER` start
      2026-06-01 en einde `0001-01-01`, en na het laden start 2026-06-01T08:00 en einde 1901-01-01T16:00. De
      berekende datums zijn niet nagespeeld. Issue #1258. — B

2480. **Een `.mpp`-import gebruikt de tijdstempels van irregulier werk niet, en slaat verricht overwerk over.**
      `readAssignmentTimephasedRaw` (`src/services/mpp/mppEntities.ts`) leest de blokken `ActualIrregularWork` (87)
      en `ActualOvertimeWork` (51), maar `computeShiftedAssignmentPeriods` en `decodeAssignmentWorkMinutes`
      (`src/services/mpp/mppReader.ts`) decoderen alleen `actualRegularWork` en `remainingRegularWork`; 87 en 51
      tellen alleen mee in `hasAnyTimephasedData` (ADR 0410). Het importverslag (`mppImportLoss.ts`) noemt deze blokken
      niet. Categorie 87: nagespeeld met een publiek MS Project-bestand (MPXJ issue 929) met 126 irreguliere periodes
      voor één toewijzing. De import gebruikte hun tijdstempels niet en meldde dat niet; de contour en de invoer voor
      de wandeling bevatten allebei 3369 werkminuten, gelijk aan het gepubliceerde totaal aan verricht werk. Verloren
      gaat daar de tijdsverdeling van de irreguliere periodes, niet het werk. Categorie 51: dat het blok wordt
      overgeslagen, staat in de code; of apart geboekt overwerk in een gewoon bestand daardoor in de contour of de
      wandeling ontbreekt, is niet vastgesteld. — B (87), S (51)

2481. **`mandatory` en `milestoneKind` van een taak die geen mijlpaal is, zijn na opslaan als IFC en heropenen weg.**
      De descriptor van `OPS_Milestone` in `PER_TASK_PSETS` (`src/services/ifc/ifcPsets.ts`) schrijft alleen bij
      `isMilestone`. Nagespeeld met `updateTask` op een gewone taak (`mandatory: true`, `milestoneKind: 'START'`), dan
      `writeIFC` en `readIFC`: beide velden ontbreken na het lezen. In de code gelezen, niet nagespeeld: de MCP-velden
      (`taskFields.ts`) en de extensie-API (`extMappers.ts`) zetten beide zonder toets op `isMilestone`. Het taakraster
      weigert die invoer en de taakdialoog toont de velden alleen bij een mijlpaal. De IFCX-schrijver doet eerst een
      rondgang door STEP (`ifcx/ifcxWriter.ts`), dus ook daar ontbreken beide velden. Open vraag: mag een taak
      zonder mijlpaal deze velden dragen; `taskMilestoneTransition.ts` wist ze bij de overgang naar een gewone taak.
      — B (STEP), S (de routes)

2482. **Een `levelingDelay` met een breuk komt na opslaan als IFC en heropenen afgerond terug.** De descriptor van
      `OPS_Leveling` (`src/services/ifc/ifcPsets.ts`) schrijft `IFCINTEGER(Math.round(...))` en rondt bij het lezen ook
      af. Nagespeeld met `updateTask` (`levelingDelay: 2.5`), `writeIFC` en `readIFC`: terug kwam 3. In de code gelezen,
      niet nagespeeld: de extensie-API (`extMappers.ts`) neemt `levelingDelay` zonder toets over, zodat daar een breuk
      kan ontstaan. De nivelleerder levert hele dagen en bewaart de fijnere maat in `levelingDelayMinutes`, en de
      `.mpp`-lezer zet alleen het minutenveld (`ResourceLeveler.ts`; gelezen in de review van #1273): in de app
      zelf is geen invoer gevonden die een breuk in het dagenveld zet. — B (STEP), S (de route)

2483. **De lezer leest elke property in `OPS_StructureMeta` als definitie-JSON, ook een die het register een vreemd lid
      noemt.** `extractStructure` (`src/services/ifc/ifcReader.ts`) loopt over alle `IFCPROPERTYSINGLEVALUE`-leden van
      de pset en neemt van elk de lijsten `activityCodeTypes` en `customFieldDefs` over; de voorrang geldt per lijst:
      de laatste property met een array voor die lijst wint, en een latere property zonder die array laat de eerdere
      definities staan. `PROP.StructureMeta` noemt alleen `structure`, dus `foreign/classify.ts` deelt een ander lid
      in als vreemd lid terwijl de lezer het wel leest. Proef uit de review van #1273, met een property buiten het
      register. — B

2387. **IFCX: de weigering van een IFCX-bestand van een ander noemt de afzender niet.** Keuze T2 van het bouwplan voor
      fase 3 (advies 1, gevolgd) zegt: openen weigeren "met een melding die de afzender (`author` uit de kop) noemt". De
      lezer (`headerOf` en `parseDocument` in `src/services/ifc/ifcx/ifcxReader.ts`) noemt in zijn fout de `header.id`
      als die niet met `urn:openaec:planner:` begint, en anders alleen het eerste onderdeel dat afwijkt; de melding in
      de app (`ifcx.open.foreign` in `src/i18n/locales/nl/common.json`) is een vaste zin zonder afzender. Gezien met
      `readIfcx` op 27 november 2026: Hello Wall (author `technical@buildingsmart.org`) geeft `Het bestand is niet door
      Open Planner Studio begonnen ("ifc5.technical.buildingsmart.org/examples/Hello Wall/hello-wall.ifcx")`, en
      `tests/fixtures/ifcx/vreemd/werkpakketten.ifcx` geeft `Onbekend kopveld openaecProfile`. Elk bestand wordt wel als
      vreemd geweigerd. Voorstel: de lezer neemt `header.author` op in de fout, en de melding `ifcx.open.foreign` krijgt
      een plaats voor de afzender. — B

2510. **Een kopie van een document gaat ervan uit dat de projectdata een JSON-rondgang ongewijzigd doorstaat.**
      `duplicateDocument` (`src/state/slices/documentSlice.ts`) kloont project, kalenders, taken, relaties, resources,
      toewijzingen, activity codes, eigen velden, eigen taaktypes, baselines, `view` en `collapsedTaskIds` met
      `deepClone` (`JSON.parse(JSON.stringify(…))`). `cloneXerImportMetadata` doet hetzelfde met de XER-metadata buiten
      de catalogi als er geen archief is, en ook als er een archief is maar de metadata geen `sourceProjectId` draagt.
      Een getal `NaN` of `Infinity` wordt daarin `null`, en `undefined` in een array ook. De typen van die velden in
      `src/types/` en `src/services/importTypes.ts` bevatten geen `Map`, `Set`, `Date` of bytes; of zulke waarden in een
      echt document kunnen voorkomen, is niet nagegaan. De aanname stond als commentaar bij `deepClone`. — S

2511. **Een herstelde kopie van een document met een gebouwmodel kan het bestand van het origineel overschrijven.**
      Met de flag `ifcForeignContent` aan krijgt de kopie van `duplicateDocument` (`src/state/slices/documentSlice.ts`)
      geen opslagdoel, maar wel hetzelfde bronkenmerk `foreignSourceMark` als het origineel, met de browserhandle van
      het bronbestand erin. `recoveryIfcSourceFields` (`src/services/recovery/recoveryIfcSource.ts`) neemt in de
      herstelmetadata van een document de handle uit dat bronkenmerk op, dus ook voor de kopie. Bij herstel leest
      `readRecoveryDocument` (`src/state/readRecoveryDocument.ts`) de bron via die handle, en `recoveryDocumentWithSource`
      zet dezelfde handle als `fileHandle` van het herstelde document, dus als opslagdoel. Proef in Node met de bestaande
      IFC-fixture, de echte store-, herstel- en opslagroute, en browserhandle en IndexedDB in het geheugen (niet met een
      echte browserherstart, en niet op de desktop- of siteroute): (1) met de flag aan in de browser een IFC met een
      gebouwmodel openen, met een browserhandle voor het bronbestand; (2) de planning dupliceren en in de variant een
      taak wijzigen; de variant heeft geen opslagdoel; (3) beide tabbladen herstellen na een crash: de variant krijgt de
      browserhandle van het origineel als eigen opslagdoel; (4) Ctrl+S in de variant weigert zolang het ongewijzigde
      origineel openstaat; na het sluiten van het origineel slaagt de opslag met één schrijfactie naar het originele
      bestand. Bij herlezen stond de gewijzigde taaknaam van de variant erin, was de oorspronkelijke taaknaam weg en was
      het gebouwmodel behouden. Ook op main. Issue #1302. — B

2650. **Op Linux zoekt de opener het programma om mee te openen op naam in het PATH.** De app opent extern
      via de crate `open` 5.3.4 (Cargo.lock): `tauri-plugin-shell` (feedbacklink, updatevensters) en
      `tauri-plugin-opener` (`open_backup_folder`, #1245) hangen er beide van af, en `open` 5.3.4 `src/unix.rs`
      zoekt onder meer `xdg-open` en `gio` op naam in het zoekpad van het proces. Misgaat het alleen als een map
      vóór de systeemmappen in dat zoekpad een schrijfbaar programma met zo'n naam bevat dat de webview kan
      bereiken. Dan start de klik dat
      programma in plaats van de bestandsbeheerder of browser. Geldt voor álle open-aanroepen van de app, niet
      alleen de backupmap. Als bekende grens besloten bij de review van #1315 (ronde 2): op Linux kiest main
      het openprogramma al op deze manier. — B

2780. **Opslaan op de desktop is na stroomuitval niet gegarandeerd heel.** De route via een tijdelijk bestand in `replaceUserFile` en
      `writeTextFileAtomic`/`writeBytesFileAtomic` (`src/services/fileAccess/atomicWrite.ts`) schrijft een tijdelijk
      bestand en hernoemen het over het doel, zonder `fsync` (plugin-fs heeft er geen). Tegen een crash van de app helpt
      dat; bij stroomuitval of een kernel-panic kan de hernoeming op sommige bestandssystemen vóór de data op schijf
      staan. Voor de herstelopslag van een gebouwmodel staat hetzelfde in 1765. Overgenomen uit het weggehaalde
      commentaar van `atomicWrite.ts`, niet nagespeeld. — S

## Rondleiding, Help en extensie-gidsen

493. **Cursief binnen vet toont losse sterretjes in de Help.** In "Een MCP-client koppelen" (en) staat
     `**The tab *MCP* is gone.**`; de Help toont "*The tab MCP is gone.*", met de sterretjes erbij, en in de alinea
     erboven loopt de cursief door ("…back to Off* and you can…"). De gidsen in `public/docs/en/` hebben 22 van zulke
     regels (onder meer `howto-exporteren.md`, `howto-constraint-deadline-zetten.md`). De renderer is
     `src/utils/miniMarkdown.tsx`. Gezien op een schermafbeelding van de dev-server bij #734; nl niet nagekeken.
     Voorstel: de renderer laat nadruk in nadruk toe, of `verify:docs` weigert het. — B

68. **Een gidsstap die eenmaal "gedaan" is, blijft gedaan**, ook na wisselen naar een leeg project. Gezien bij
    tutorial 6 stap 8; niet uitgezocht of dat bedoeld is. — S
404. **Commentaar bij het welkomstvenster mist de ontbrekende instelling.**
     `src/state/slices/types.ts:773` zegt dat `loadWelcomeSeen()` `false` geeft.
     Zonder `ops-welcomeSeen` geeft de functie juist `undefined`
     (`src/utils/settingsStore.ts:73-76,602-604`). Ook dan opent het venster
     (`src/hooks/useSettingsBootstrap.ts:84-85`). Richting: noem beide waarden,
     of schrijf dat de vlag niet waar is. Alleen commentaar; het gedrag klopt.
     Vastgesteld bij de onafhankelijke broncontrole van PR #698. — B

1712. **De tutorial over resources noemt mogelijk nog de oude plek van *Taaktypes gebruiken*.**
      Sinds #942 staat die instelling in de groep *Planning* (Engels: *Scheduling*) van de
      app-instellingen. De stapscript-test (`tests/browser/tutorials/tut-5.ts`, stap `werkregel`) is
      bijgewerkt, maar de tekst van tutorial 5 staat in de tutorials-extensie, buiten deze repo, en is
      niet nagelopen. Richting: de tekst daar controleren op "tabblad Planning" / "Planning tab". — S

1880. **VERVOLG (#992): de Spaanse Help noemt de nieuwe keuze Bolivia nog niet.** Het aanwezige Spaanse
      artikel `public/docs/es/howto-feestdagen-genereren.md` toont de oude landenlijst. De Help kiest dit
      artikel boven de bijgewerkte Engelse versie. Bevestigd in reviewronde 1. Werk het bij via de
      bestaande vertaalroute voor Help. — B

2011. **Duur, datums en overige velden van een MSPDI-taak kunnen nog uit een genest element komen.**
      `getElementText` in `src/services/msproject/mspdiReader.ts` neemt het eerste element met die naam ergens onder
      de taak (`descendantText`), ook binnen `<PredecessorLink>` of `<Baseline>`. Sinds #1202 leest `Type` van een taak
      alleen uit de directe kinderen van `<Task>`, en `Duration` eerst daar; ontbreekt de taakduur of is ze leeg, dan
      valt de lezer terug op die zoekwijze en kan de duur uit een `<Baseline>` komen. Nagespeeld met een script via
      `readMSPDI`, en in de review van #1200 ook via `parseOpenedFile`: een taak zonder `<Duration>` met een
      `<Baseline>` met `<Duration>PT40H0M0S</Duration>` krijgt 2400 minuten. `Start`, `Finish` en de andere velden
      lezen nog via `descendantText`, dus een taak zonder eigen `Start` kan `Baseline/Start` oppakken (net als
      `TimephasedData`-datums). De kalenderkeuze (uurmodus), het startanker van de werkverdeling en de betekenis van
      een einddatum leunen daarop; daarom is dat deel van de lezer bewust niet veranderd. Volgens de review van #1200
      maakt het MSPDI-schema `<Duration>` op een taak optioneel, dus geldige XML van een andere schrijver kan dit
      raken; of MS Project zelf dat veld weglaat, is niet nagegaan. Welke andere velden zo kunnen verschuiven, ook
      niet. — B

## Teksten en helpteksten

2051. **VERVOLG (tekst, review van #1123): de voorbeelden bij het taaktype zeggen niet welke invoer verandert.**
      Bij *Vaste duur en werk* zegt de tooltip van het i-icoon eerst "Duur en werk blijven" en daarna dat het werk
      meegroeit als je de inzet wijzigt (`workRule.hint.FIXED_DURATION_WORK` plus de zinnen uit
      `workRuleExplanation`). Dat klopt (5 werkdagen van 8 uur, inzet 1 → 2 geeft 80 in plaats van 40 uur), maar het
      leest als een tegenspraak. De vier voorbeelden in `src/i18n/locales/{nl,en}/task.json` (`workRule.hint.*`)
      rekenen met werkdagen van 8 uur zonder dat te zeggen; bij *Vaste inzet* op een kalender van 6 uur per dag duurt
      80 uur kraanwerk 13⅓ werkdagen. Richting: elk voorbeeld als situatie ("je wijzigt …, dan …") en de daglengte
      noemen. Alleen tekst; de eigenaar vond de huidige tekst "voorlopig prima zo" (21 november 2026). — B

1127. **Ontwerp #804 noemt twee versies en twee groottewaarden.** Het ontwerpbestand
     `docs/superpowers/specs/2026-11-07-gebouwmodel-behouden-ifc-ifcx-design.md` heet v20, maar §4.9 noemt
     de tijdelijke terugval "v21, fase 1a". De grootte is gelijkgezet (21 november 2026): §4.13 noemt twee getallen, de
     drempel van 150 MiB voor de waarschuwing bij openen (`IFC_FOREIGN_OPEN_WARN_BYTES`) en de technische grens van de
     bytes-route van 300 MiB (`IFC_FOREIGN_SCAN_MAX_BYTES`, de meting van fase 0); meting en besluit bij 1936. VERVOLG
     (docs): de versieverwijzing in het ontwerp gelijkzetten. — B

1936. **Opslaan van een groot gebouwmodel vraagt op de desktop veel geheugen: bij de grens van 150 MiB een piek van
     3.547 MB over zes opslagen, 549 MB onder het plafond van 4 GB; alleen op Linux gemeten (#804, flag aan).**
     Gemeten op 21 november 2026 in de desktopapp op Linux (WebKitGTK), featureflag `ifcForeignContent` aan, met een
     geheugenplafond van 4 GB op de app. Telkens één duur gewijzigd en dan Ctrl+S, met modellen uit de generator van
     `scripts/proef/meet-scanner.mjs`. Stand na de drie ingrepen van #1100 en #1103, build van main `cbc998123`: 52 MB
     in 14,0 s met een piek van 1,81 GB; 157 MB in 33,6 s, geslaagd, met een piek van 3,70 GB. Bij 157 MB loopt het
     rekenen tot 3,13 GB; bij het schrijven van het tijdelijke bestand komt er 0,56 GB bij, en na de opslag blijft de
     app op 3,0 GB staan. Vóór de ingrepen (main `1830e5e67`): 52 MB in 24,5 s met 2,08 GB; een model van 87 MB met
     vooral losse punten in 22,4 s met 2,52 GB (zonder wijziging 16,8 s en 1,97 GB); bij 157 MB stond het proces na 51
     s op 4,09 GB en stopte de kernel de webview, vóór er iets geschreven was (het bestand bleef byte-gelijk en
     crashherstel zette de wijziging terug). Dat is één gemeten geval, op Linux, tijdens het rekenen; het zegt niet wat
     er gebeurt als het geheugen opraakt terwijl de app schrijft. Voor de vensters tijdens het schrijven en plaatsen zie
     1890, 1899, 2207, 2208, 2247 en 2248. In Node kost dezelfde opslag veel minder (CI-run 44895156035, het werk
     van de opslagworker, met wijziging): 150 MiB in 9,18 s met 1.228 MB, 300 MiB in 16,97 s met 2.239 MB (vóór de
     ingrepen 17,35 s en 1.708 MB, en 33,23 s en 3.155 MB). De cijfers uit Node zeggen dus niet of een model in de
     desktopapp past. Openen is het probleem niet: 157 MB opent in 12,4 s met een piek van 1,68 GB. Stand na #1111 (de
     opslagworker stopt na een opslag met gebouwmodel), gemeten op 21 november 2026 in de desktopapp op Linux
     (WebKitGTK), main `2d585a295`, hetzelfde model van 157 MB (157.290.012 bytes), drie keer een duur gewijzigd en
     Ctrl+S met telkens 30 s rust: piek van de hele app 3,44 / 3,54 / 3,69 GB (vóór #1111, run W: 3,45 / 3,93 / 3,87
     GB); dertig seconden na de opslag staat de app op 0,86 / 0,67 / 0,68 GB (vóór #1111 bleef 2,5 GB staan); duur
     34,6 / 33,3 / 33,5 s. Het schrijven gebeurt nu op ongeveer 1,0 GB; de piek ligt aan het eind van het rekenen. Het
     Rust-proces springt bij het schrijven nog tot 635 MB (dat haalt het geparkeerde #1110 weg), maar telt niet meer
     mee voor de piek. Bij de derde opslag (3.688 MB) is er 408 MB over tot het plafond van 4.096 MB. In die meting
     liep de piek per opslag nog op (ongeveer 0,1 tot 0,15 GB), hoewel elke opslag een verse worker heeft en de rust
     niet oploopt; niet verklaard. Dat proefmodel is 3,6 KB groter dan 150 MiB; het opende van 21 tot 24 november 2026
     niet en opent nu met de waarschuwing. Stand op de release v2026.48.0 (main `e50c0f98a`), gemeten op 23 november 2026 in de desktopapp op Linux
     (WebKitGTK) met het pakket van de release zelf (`.deb`), featureflag aan, Automatisch opslaan uit, een model uit
     dezelfde generator net onder de grens (157.184.144 bytes, 149,9 MiB), zes keer een duur gewijzigd en Ctrl+S met
     telkens 30 s rust: alle zes de opslagen slaagden. De afgelezen cgroup-piek van de hele app kwam bij de eerste
     opslag op 3.547 MB en bleef daar tot het einde van de meting; de teller is cumulatief (hoogste stand in de
     metingen per seconde: 3.349 / 3.295 / 3.420 / 3.348 / 3.198 / 3.466 MB). Tot het plafond op de app
     (`MemoryMax=4G`, 4.096 MB) is er 549 MB over. Dertig seconden na de opslag staat de app op 572 tot 788 MB; duur
     32,2 tot 35,5 s; bij het Rust-proces is tijdens het schrijven maximaal 610 MB RSS gemeten (één monster per
     seconde). De stijging per opslag van 21 november kwam niet terug. Waarom niet, is niet uitgezocht: het programma
     (pakket van de release tegenover een eigen build zonder LTO), de code (main is verder) en het model (106 KB
     kleiner) verschillen alle drie. Eén run, niet herhaald. De MB in de desktopmetingen van dit punt zijn binair
     (MiB) en afgekapt op hele eenheden: voor de hele app de standen van de cgroup, voor het Rust-proces de RSS van
     dat ene proces. De getallen in GB van de meting na #1111 zijn zulke cgroup-standen gedeeld door duizend (3.438 MB
     staat er als 3,44 GB). Openen van een model boven 150 MiB weigerde van 21 tot 24 november 2026. Sinds het besluit
     van de eigenaar van 24 november ("zo laten, kunnen we niet maken dat het toch kan en dan gewoon hier een warning van
     maken dat het heel gevaarlijk is?") opent het meteen, met een waarschuwing zonder timer die zegt dat opslaan kan
     mislukken en recente wijzigingen dan verloren kunnen gaan (de drempel `IFC_FOREIGN_OPEN_WARN_BYTES`, PR #1203; dat
     de melding kan verdwijnen zonder klik staat bij 2253). De app waarschuwt daar dus in plaats van te weigeren,
     terwijl het geheugen daar niet bewezen is: op de desktop is boven 150 MiB alleen dat proefmodel van 157 MB gemeten,
     3,6 KB boven de drempel; een groter model is nergens op de desktop gemeten. De technische grens van de bytes-route
     blijft 300 MiB, en de uitvoer van opslaan heeft geen grens. Vermoed, niet gemeten: de maat van 4 GB ligt rond 170 MB,
     en 300 MiB vraagt ruim 6 GB. Met de flag uit bestaat dit niet: openen van een bestand met een gebouwmodel wordt
     geweigerd, op main en in v2026.47.0 gelijk (157 MB en 87 MB gemeten), en een bestand van 87 MB zonder gebouwmodel
     slaat op beide in 0,7 s op. Niet gemeten: meer dan zes opslagen, Automatisch opslaan, Windows en macOS, 300 MiB
     op de desktop, het model van 87 MB na de ingrepen en een model uit een modelleerprogramma. Besluit technisch
     beslisser (21 november 2026): de maat voor haalbaar is hoogstens 4 GB voor de desktopapp bij de grens; dit punt
     is een voorwaarde voor het standaard aanzetten van de featureflag. Met de meting van 23 november is die maat op
     Linux gehaald voor zes opslagen achter elkaar; Windows en macOS zijn niet gemeten. Keuze van de eigenaar (21
     november 2026): "tot 150 mb, later kunnen we dat nog uitbouwen". Zie ook 1021 (de merge scant de bron opnieuw; de
     eis van 10 november is niet gehaald), 1950 (de buffers van de scanner) en het ritme van Automatisch opslaan (een
     ronde duurt bij 52 MB nu 14,0 s). — B (meting, desktop Linux)

2024. **Na een opslag van een groot gebouwmodel staat de desktopapp ongeveer één bestand hoger, ook met een gestopte
     opslagworker (#804, flag aan).** Gemeten op 21 november 2026 in de desktopapp op Linux bij 157 MB (run V van de
     meting, de worker telkens 10 s na de opslag gestopt): vóór de eerste Ctrl+S 0,45 GB; nadat de worker na de eerste
     opslag gestopt was 0,60 GB, en na de tweede 0,78 GB. Eén beginstand en twee metingen; verder is niet gemeten. In
     Node houdt de opslagroute dat niet vast: met dezelfde store, de echte Ctrl+S met `saveFile`, de bediening van de
     worker, de vervangroute en een herstelronde (de proef `scripts/proef/meet-na-opslag.ts` van de meet-branch, model
     van 10 MB en 4 MB) staat na drie opslagen en een volledige gc alleen de nieuwe bron met haar indexen. Een
     heap-snapshot direct na de tweede opslag toont twee bronnen: de nieuwe via de store en de vorige alleen via de stack
     van de lopende proef zelf (een lusvariabele die `store.getState().ifcSource` leest). De extra kopie die die proef
     "vanaf de tweede opslag" zag, hoort dus bij de proef. Ongedaan maken neemt de bron niet mee (`snapshot: 'none'` in
     `documentContract.ts`). Die conclusie geldt alleen voor de route in Node; de React-schermen en de WebKit-kant zitten
     niet in de proef. Vermoed, voor de desktop: (a) JavaScriptCore ruimt de oude bron op de hoofdthread pas op als daar
     weer veel wordt aangemaakt, of de vrije ruimte gaat niet terug naar het systeem; (b) `IFCPanel.tsx` en
     `ProjectInfoPanelContent.tsx` selecteren `ifcSource` als object, en React houdt na een nieuwe stand de vorige waarde
     in de tweede kopie van het onderdeel tot dat onderdeel weer tekent (hoogstens één oude bron). Richting: op de
     desktop meer opslagen achter elkaar met de worker gestopt, daarna een paar minuten wachten met af en toe een
     bewerking en zien of de stand zakt; met de webinspecteur een heap-snapshot na de tweede opslag om te zien of oude
     bronnen bereikbaar zijn en via wie. — S (meting desktop; de verklaring is vermoed)

2025. **Na een eerdere modelmerge kan een gewoon verzoek met de flag uit trager zijn dan op main, en daarna de rest van
     de sessie op de hoofdthread rekenen (#804, knownbug 1936).** De opslagworker stopt na elk antwoord op een merge,
     ook na een weigering (`ifcSaveWorker.ts`). Kwam er in een sessie eerst met de flag aan een modelmerge en staat de
     flag daarna uit, dan kan na een antwoord van een mergeworker het volgende gewone verzoek (een planning zonder
     gebouwmodel, Ctrl+S of Automatisch opslaan) een verse worker starten, zolang de gewone route nog beschikbaar is
     (geen eerdere terugval in die sessie, `unavailable`); main hergebruikte de gestarte. Start die verse niet, dan rekent de hoofdthread
     zoals op main, en ook bij alle volgende gewone verzoeken in die sessie (`unavailable`). Blijft hij stil, dan komt
     er tot 10 s wachttijd bij (de starttijd). Bestandsinhoud en meldingen zijn gelijk aan main. Met de flag de hele
     sessie uit gebeurt dit niet. Bron: review ronde 2 van #1111, met `tests/planning/check-save-worker.ts` (het blok
     "een latere startfout", geval "na een merge") en een storeproef van de reviewer met Ctrl+S en Automatisch opslaan
     (op main één worker, op de PR twee). Richting, als het nodig blijkt: de worker van gewone verzoeken los houden van
     die van de merge, zodat een gewoon verzoek zijn gestarte worker houdt zoals op main. — B (proef in Node)

2253. **VERVOLG (#804, flag aan): de waarschuwing bij een groot gebouwmodel kan verdwijnen zonder klik.** De melding
     `notifications.ifcForeignOpenLarge` (boven 150 MiB, PR #1203) heeft geen timer (`STICKY_OPEN_NOTICE_KEYS`), maar
     de stapel houdt hoogstens drie meldingen: bij vier grote bestanden in één sleepactie verdringt de vierde melding de
     eerste. En staat de grootteregel onder een samengevoegde openingsmelding (bijvoorbeeld bij een onbruikbaar
     XER-bronarchief, met een vaste `dedupeKey`), dan kan een volgende opening die melding vervangen, en daarmee de
     grootteregel van het eerdere bestand. Gevolgen van de bestaande stapel en samenvouwing; de gids noemt de melding
     daarom "zonder timer". De eigenaar koos voor "De waarschuwing blijft staan tot je haar wegklikt": dit punt gaat ook
     naar hem. Bron: review van #1203, ronde 1 (Sol). — B (code gelezen: `notify` en `MAX_NOTIFICATIONS` = 3 in
     `uiSlice.ts`; niet nagespeeld)

2048. **VERVOLG (#1121, flag aan): de melding "buiten dit tabblad gewijzigd" kan ook komen als de lezing ouder is dan
     wat het tabblad net opsloeg.** Begint een openactie te lezen vlak voordat het tabblad met hetzelfde bestand opslaat
     (1909, 1837), dan krijgt ze de oude bytes terwijl het tabblad de nieuwe versie kent. De vergelijking ziet een
     verschil en de app wisselt met de strook. De tekst klopt dan niet. Verloren gaat er niets: het tabblad houdt zijn
     inhoud, en zijn eigen versie staat op schijf. Proeven: B7 in `check-one-file-one-tab.ts`, "1837: een al begonnen lezing" in
     `check-ifc-own-file-replace.ts`. Richting: het verschil alleen melden als de lezing na de laatste eigen opslag
     begon. — B (proef)
2245. **VERVOLG (#1121, flag aan): een oudere lezing kan een nieuwere strook wissen.** Het tabblad kent versie A. Twee
     openacties van hetzelfde bestand lopen door elkaar, en tussen hun lezingen slaat een ander programma versie B op.
     Rondt de tweede eerst af, dan zet zij de strook (B verschilt van A). Rondt daarna de eerste af, met A, dan is die
     lezing gelijk aan wat het tabblad kent en wist zij de strook, terwijl B op schijf staat. Op de site geldt hetzelfde
     voor twee opvragingen via Recent. Er gaat geen werk verloren: het tabblad houdt zijn inhoud, en Ctrl+S weigert
     daarna met de bestaande melding van de bewaakte opslag (#1174) zolang het tabblad zijn versie kent. Zeldzaam: twee
     overlappende openacties en een externe opslag ertussen. Gevonden in ronde 10 van de review van #1121 (Sol).
     Richting: een volgnummer per openactie, genomen vóór het lezen; een gelijke lezing wist de strook alleen als geen
     latere openactie voor hetzelfde doel een verschil meldde. Dat raakt alle zes openroutes, dus een eigen PR. — B (code
     gelezen, niet nagespeeld)

2205. **VERVOLG (#1121): de beschrijving van `planner_import_schedule` noemt de route "naar het open tabblad" ook als de
     featureflag uit staat.** De toolbeschrijving is één vaste tekst in `src/services/mcp/tools/fileTools.ts`; ze zegt
     dat het werkt "with the experimental setting … on", maar een client met de flag uit leest dezelfde tekst. Het
     antwoord zelf volgt de flag (geen `alreadyOpen` met de flag uit). Richting: een beschrijving per flagstand, als de
     toolregistry dat gaat toelaten. — B (code)
2049. **VERVOLG, zo op main: een bestaand IFC-bestand zonder gebouwmodel van meer dan 300 MiB is voor de doelscan
     onleesbaar (#804, flag aan).** De doelscan deelt een bestand van meer dan `IFC_FOREIGN_SCAN_MAX_BYTES` (300 MiB,
     de technische grens) niet in en geeft `unreadable`; de doelcontrole weigert het dan als doel van Ctrl+S, *Exporteren*
     of Automatisch opslaan, ook als het een planning zonder model is. Routevoorwaarde: de browser-Blob
     (`scanForeignTargetBlob`) en Node (headless, `readChecked`) stoppen al op de grootte; een gestroomde scan (desktop,
     site: `scanForeignTargetSource`, `scanForeignTargetBytesAsync`) kan eerder `model` teruggeven als hij een model
     herkent. Geen gevolg van PR #1127; de reviewer van #1127 bevestigde het op main en op de PR met een verlaagde
     technische grens. — B (proef van de reviewer)

2058. **VERVOLG, zo op main: het crashherstel laat een gevonden bron die om een andere reden niet opent stil vallen
     (#804, flag aan).** `readRecoveryDocument` vangt een bronfout intern af (bijvoorbeeld een bron met de vastgelegde
     hash en lengte maar zonder STEP-sluitmarkering, een scannerweigering of een leesfout). De planner krijgt dan alleen
     de planning uit de snapshot, zonder melding; de hook ziet een geslaagd resultaat. Er blijft een bronmarkering op het
     resultaat die later een schrijfactie kan blokkeren. Geen gevolg van PR #1127; de reviewer van #1127 bevestigde het
     op main en op de PR. — B (proef van de reviewer)

2059. **VERVOLG, zo op main: het crashherstel leest en hasht de bron al vóór de herstelvraag (#804, flag aan).**
     `useRecoveryRestore` wacht per snapshot op de bronlezing voordat hij de vraag *Niet-opgeslagen werk herstellen*
     toont. Een afgevangen leesfout laat de hook doorgaan; stopt de webview tijdens die lezing, dan kan de volgende start
     weer in dezelfde verwerking belanden, en is *Verwerpen* niet bereikbaar. Geen gevolg van PR #1127. Bevestigd via de
     code en de echte herstelcallback (reviewer van #1127); een processtop is niet opgewekt. — B (code en proef van de
     reviewer; geen processtop nagespeeld)

2360. **Bekende grens (#804, flag aan): buiten "datums zoals opgeslagen" ziet `planning-na-openen` een verkeerde of
     ontbrekende waarde in een rekenslot, en een onterecht werkelijk einde of percentage op een fase, niet als de writer die
     zelf zou schrijven.** Buiten de modus rekent de app na het laden opnieuw (`prepareLoadedPayload` in
     `src/state/documentActivation.ts`) en rolt ze de voortgang van de kinderen op naar de fasen (`rollupSummaryTasks` in
     `src/engine/scheduler/applyCpmResult.ts`). De vergelijking na heropenen (`checkedBytes` in
     `src/services/ifc/foreign/mergeWriter.ts`) ziet daardoor de berekening, niet het slot. Main doet hetzelfde: deze PR
     houdt buiten de modus de controle van main (de maat is "niet blinder dan main"); de toets op de slots
     (`taskTimeSlotProblem`) draait alleen in de modus. Een fout die pas na het schrijven in de bytes komt, weigert buiten
     de modus alleen als de heropening er iets van merkt. De vier gevallen van review ronde 2 van #1216, op het
     verbouwingsvoorbeeld met wand buiten de modus, een bladtaak hernoemd, en in de uitvoer van de writer: (1) de vroege
     start van fase *1. Preparation* van 7 mei 07.00 uur naar 5 mei 07.00 uur, of leeg; (2) hetzelfde voor mijlpaal
     *Start of refurbishment*; (3) een werkelijk einde op 5 mei op de fase, die nog niet begonnen is; (4) 37% gereedheid op
     die fase. De app toont na heropenen weer 7 mei 07.00 uur en de opgerolde voortgang; een IFC-lezer die `IFCTASKTIME`
     leest, ziet de andere waarde. De toets op de slots gaat over de tijdslots 3 tot en met 19 van `IFCTASKTIME`; de
     argumenten 0 tot en met 2 (naam en herkomst) leest de planningslezer niet, en een kopie met een andere taaktijdnaam
     passeert de controle zonder dat de zichtbare planning verandert (review ronde 3 van #1216). Binnen de modus gelden twee
     benoemde grenzen (stopregel van de technisch eigenaar, 25 november 2026: een geval dat alleen ontstaat door bytes na het
     schrijven te veranderen, of door een bron die zichzelf tegenspreekt). (a) Bytes die na het schrijven veranderen buiten de
     argumenten 3 tot en met 19 van `IFCTASKTIME` en hun hulprecords ziet de slottoets niet; de vergelijking na heropenen ziet
     ze alleen als de planning verandert. (b) Een bron die zichzelf tegenspreekt: een XER-bron waarin het IFC-slot een andere
     datum draagt dan het bronarchief (de app toont het archief), of een eigen IFC waarvan de opgerolde fase niet past bij de
     peildatum in `OPS_ProjectSettings` (de app rolt bij openen opnieuw op, review ronde 4 van #1216). Opslaan in de modus
     weigert dan met `planning-na-openen`, en de bron blijft staan; main weigert elke opslag in de modus. Een leeg bronslot
     dat de planner niet wijzigde, blijft leeg (`emptySlots` in `sourceForm.ts`). Richting: een eigen PR die
     buiten de modus de slots met de momentopname vergelijkt (een nieuwe bewaker, niet nodig voor knownbug 2231). — B (review
     ronde 2 van #1216)

2219. **VERVOLG (review van #1184): de geheugenpiek van `openIfcBytes` bij een groot IFC is niet gemeten (#804).**
     `openIfcBytes` (`src/core/index.ts`) maakt eerst een eigen kopie van zijn invoer (het publieke pakket moet een
     buffer bezitten die de afnemer niet meer wijzigt). Daarna houdt het tegelijk het werkgeheugen van de scanner, de
     indeling en de lezer vast, en bij `toIfcBytes()` dat van de merge en de uitvoer; de kern kopieert de uitvoer alleen als
     de merge de bronbuffer zelf teruggeeft. Bewaart de bytes-route niets, dan leest de tekstroute dezelfde bytes daarna
     nog eens (zie de vervolglijst van #1184). De scan stopt bij 300 MiB (`IFC_FOREIGN_SCAN_MAX_BYTES`). Niet gemeten:
     piek en herstel bij een groot model. De HTTP-API gebruikt `openIfcBytes` niet. Review van #1184 ronde 1 (GPT-6.2-Sol,
     xhigh). — S
2252. **De headless kern: `openIfcBytes` kan een bestand met vreemde inhoud anders lezen dan `openIfc` (#804).**
     Bewaart de bytes-route een vreemd deel, dan leest `openIfcBytes` (`src/core/index.ts`) het bestand volgens de regels
     van de app voor zulke bestanden (de app met de flag `ifcForeignContent` aan); `openIfc` volgt de tekstroute van main.
     Voor dezelfde bytes kan dat een andere planning geven. Vier voorbeelden uit de reviews van #1184:
     (1) `examples/01-grachtenpand-amsterdam.ifc` met een leeg eigen werkschema, een baseline en één losse taak: de
     tekstlezer leest 52 taken en einde `2028-01-12T16:00`, de bytes-route één taak en `2027-03-05T16:00`, omdat de regel
     voor een leeg eigen werkschema de baselineboom uitsluit; (2) de woningfixture uit
     `tests/planning/fixtures/projectnaam-in-settings/` met een externe pset aan het project: de tekstlezer neemt de
     projectnaam uit `IfcProject`, de bytes-route uit `OPS_ProjectSettings`; (3) dezelfde woning met de naam gelijk en
     een andere `ProjectDescription` in `OPS_ProjectSettings`; (4) het voorbeeld met een tweede `OPS_ProjectSettings` aan
     een vreemde pset: de tekstlezer leest haar `CreatedAt`, de bytes-lezer niet. De HTTP-API gebruikt alleen de
     tekstroute, dus daar speelt dit niet; een latere terugval naar de bytes-route in de API moet er wel rekening mee
     houden. Richting: de lezing van de bytes-route en de tekstlezer voor bestanden met vreemde inhoud gelijktrekken.
     Review van #1184 ronde 4, 5 en 6 (GPT-6.2-Sol, xhigh). — B
2258. **Een IFC met meer dan 4 KiB witruimte of commentaar na `END-ISO-10303-21;` wordt als afgekapt geweigerd (zo op main).** De lezer zoekt de sluitmarkering alleen in de laatste 4096 tekens (`TERMINATOR_PROBE` in `src/services/ifc/ifcReader.ts`). Staat daarna meer witruimte of commentaar, dan meldt hij "afgekapt" (reden `truncated`; via de headless API 422 `IFC_READ_FAILED`), terwijl het bestand volledig is. Gevonden bij #1184 met een bestand met 5000 spaties na de sluitmarkering; op main is het gedrag hetzelfde. Richting: van achteren af witruimte en commentaar overslaan vóór de toets op de sluitmarkering, zonder het hele bestand te doorzoeken. — B




1950. **De scanner houdt voor `outArg` circa 2,32 keer de benodigde bufferruimte vast (#804).** `scanStep`
     (`src/services/ifc/foreign/stepScanner.ts`, rond regel 666–667) begint de buffers `refRaw` en `outArg` op drie keer
     het geschatte aantal stukken, en `IntBuf.done()` geeft een `subarray` terug, zodat de hele buffer blijft staan. De
     index houdt alleen `outArg` vast zolang hij leeft; `refRaw` is tijdelijk en levert `outTarget`. Bij een model van
     300 MB is `outArg` 62.810.376 bytes voor 6.762.722 verwijzingen, die 27.050.888 bytes gebruiken (gemeten in run
     44870537504 van `ifc-foreign.yml`, job `meting`, op de meet-branch `meting/804-grote-bestanden`). Bij een opslag
     met een gebouwmodel bestaan twee zulke indexen tegelijk (bron en uitvoer). Richting: alleen `outArg` na de scan op
     maat brengen (een kopie van het gebruikte deel). Niet in het algemene `IntBuf.done()`: dat zou ook de andere
     scannerbuffers kopiëren. Zie ook 1936. — B (meting, Node)

1955. **Herstelvenster op de desktop voor een document dat al was opgeslagen.** Na een geslaagde Ctrl+S en daarna
     stoppen van de app met een gewoon stopsignaal (15 tot 35 s na de opslag) biedt de app het document bij de volgende
     start aan in *Niet-opgeslagen werk herstellen* ("hadden niet-opgeslagen wijzigingen"). Het herstelbestand draagt het
     tijdstip van de opslag. Drie keer gezien op 21 november 2026 (desktop Linux, main `1830e5e67`): twee keer met de
     flag `ifcForeignContent` aan (document met een gebouwmodel) en één keer met de flag uit (gewone planning; het
     venster verscheen toen bij de start van v2026.47.0 op hetzelfde profiel). Familie van 36 (hetzelfde in de browser
     na herladen). Niet uitgezocht: de oorzaak, of v2026.47.0 het herstelbestand zelf ook zo achterlaat, en wat er
     gebeurt bij afsluiten via het venster. — B (waarneming, desktop Linux)

1956. **De herstelvraag telt taken anders dan de statusbalk.** Voor hetzelfde document noemt *Niet-opgeslagen werk
     herstellen* "260 taken" en de statusbalk "Taken: 240, Mijlpalen: 17". Het bestand heeft 260 `IFCTASK`-regels.
     Gezien op 21 november 2026 (desktop Linux, main `1830e5e67`, het voorbeeld De Vaart met een gebouwmodel erbij).
     Alleen tekst; niet uitgezocht welke telling waar bedoeld is. — B (waarneming)

1129. **VERVOLG: de proef voor het vergrendelde schema in Projectinstellingen toetst broncodetekst.**
     `tests/planning/check-ifc-foreign-open.ts` (het blok "Projectinstellingen: keuze gebonden aan vreemd deel")
     zoekt vier stukjes tekst in `src/components/settings/ProjectInfoPanelContent.tsx`. Dat toetst de schrijfwijze,
     niet de bediening. De bediening klopt: de review van #914 heeft in Chromium een bestaand IFC4-model geopend,
     Projectinstellingen bekeken in licht en donker, de naam gewijzigd en Ctrl+S gebruikt; de keuze staat uit, de
     bronkop en de uitleg zijn zichtbaar, het schema blijft IFC4 en opslaan weigert zonder download of schemavraag.
     Richting: de tekstzoekactie vervangen door een stap in een bestaande browserroute voor de schemavraag
     (`tests/browser/`), bij het onderhoud van de browserproeven. Gevonden door de review van #914 (Sol). — B

1128. **VERVOLG: de scanner draagt 23 bestaande gemaakte oude-kopgevallen nog niet.** In de vaste 97-gevallenproef
     zijn dat naam-10/11/12/15/17/18/19/21, Sol-entiteit-6/9/10 voor elk van de drie vrije velden, de lange auteur
     met wand in de tweede sectie of een vreemde pset, en de twee overeenkomstige grensgevallen één byte boven
     64 KiB (ASCII en Unicode). Dit zijn gemaakte proeven, geen ongewijzigde releasebestanden uit de repo.
     Met de flag aan weigert PR 2 ze getypeerd
     vóór documentactivatie; beide opslagroutes schrijven nul bytes en de hele bron blijft intact. Met de flag uit
     blijven hun volledige planning, meldingen en opslagbytes gelijk aan de vaste main-referentie. De open-proef
     benoemt alle 23 en toetst de weigering exact, zonder de oude kopherkenning of scanner te verruimen. Bredere
     ondersteuning blijft buiten fase 1c; de gewone oude eigen kop, waaronder O'Hara, opent wel. Ook de dertien
     al bestaande `brokenNameFiles`-varianten onder de huidige IFC4X3_ADD2-kop vallen buiten het oude sjabloon:
     flag aan weigert met `scanner` / `tekst-zonder-einde`, zonder document of write en met alle bronbytes intact;
     flag uit opent twintig taken en schrijft één keer zoals main. Hun onafhankelijke doelcontrole blijft
     `unreadable`. Dit zijn eveneens gemaakte namen; de doelproef legt de uitkomsten nu exact vast. Aangetroffen bij
     het integreren van #916 in PR 2, aansluitend op 1054/1061; 1137 is voor de flag aan opgelost. — B



221. **Mogelijk onjuiste Portugese nulvorm bij aantalmeldingen.** Een nalezer meldde tijdens de
    releasevoorbereiding van 2026-10-24 dat het `pt`-pakket nul onder `one` indeelt, terwijl de stijl
    Europees Portugees gebruikt. De vertaling kan daardoor bijvoorbeeld `0 tarefa` opleveren.
    De pakketindeling `one: [0, 1]` is gezien; een bereikbare nulmelding in de app en de bedoelde
    Portugese taalvariant zijn niet gecontroleerd. Onderzoek die eerst voordat het meervoudscontract
    of de vertaling wordt aangepast. Gemeld bij `ui-common-01`, niet als releaseblokker aangetoond. — S

73. **Namen en beschrijvingen van de voorbeeldprojecten zijn Engels in elke interfacetaal.** Gezien in de
    nl-interface bij *Bestand › Voorbeelden*; de Help-artikelen noemen daarom de Engelse namen. Niet
    nagegaan of dat voor alle voorbeelden geldt. Voorstel: bewust laten, of per taal vertalen. — B

173. **Toewijzingen: lange kolomkoppen laten in veel talen weinig ruimte voor de resourcenaam.** De bron is kort
    (`task.json` `properties.assignments.units` "Units"/"Inzet", `workHours` "Work (h)"), maar de straat
    vertaalde naar de volle term (uk "Одиниця призначення", ru "Единицы назначения", bg, hu, ro, sk, da, nb,
    sv, cs, sr, hr). Gemeten bij een paneel van 320 px: in uk blijft voor de naamkolom 25 px over, in ru 47 px
    (nl 182 px). Bij 200 px en 125 % duwden ze in 13 talen de regels buiten het paneel; dat is in de release
    van v2026.10.0 opgelost met afkappen (`TaskAssignmentsSection.tsx`), de koppen zelf niet. Voorstel: korte
    koppen in die talen, en de Help-artikelen die ze citeren mee. — B


240. **De tutorialteksten in de extensie en de schermbeelden van de gidsen hebben nog oude getallen.**
     F4b werkte de gidsen in deze repo bij met gemeten getallen (`uitleg-nivelleren`, `uitleg-werkregels`,
     `howto-werkregel-kiezen`, `uitleg-kalenders`, `uitleg-voortgang`, `howto-voortgang-bijwerken`,
     `ref-ai-tools`; gepind in `check-docs-resources-voorbeelden.ts`, de reeks "F4b-gidsgetallen") en het
     getallenblok bovenin `scripts/tutorial-project.ts`. Niet bijgewerkt en niet nagelezen: de verhalende
     tutorialteksten in `open-planner-studio-extensions` (buiten deze repo) en de schermbeelden
     (`gen:docs-screenshots`). Het oude getallenblok, waaruit die teksten komen, noemde nog "5 wd
     overbezet (29 jun – 5 jul)"; de app meldt nu 6 dagen, 28 juni t/m 5 juli. De tutorialstappen in
     `tests/browser/tutorials/` zijn groen. Voorstel: de extensieteksten nalezen tegen het nieuwe
     getallenblok. — S
205. **Termbase kent nog het begrip *AI-assistent*.** `i18n/termbase/concepts.json` (`ai-assistant`, ook in
   `read-only`) en de doeltalen. De UI zegt nu *MCP-client*. Voorstel: het begrip omzetten via de
   vertaalstraat (`concepts-merge`, `apply-terms`) vóór de volgende release. — B

398. **De rapportcontrole bij gedeeltelijke termenweigering kan een oud bestand accepteren.**
     `tests/planning/check-translate-tbx.ts:248` controleert alleen of
     terms-check-report.md bestaat. De eerdere stap op regels 224-226 maakt dat
     rapport al. De volgende terms-lookup ruimt alleen JSON-bestanden op
     (`scripts/translate/cli.ts:122`). Vervalt het nieuwe rapport bij gedeeltelijke
     weigering, dan kan deze controle toch slagen. Verwijder het oude rapport vóór
     de aanroep, of controleer de nieuwe rapportinhoud. Een testgat; geen gewone
     productfout aangetoond. Twee onafhankelijke broncontroles; niet uitgevoerd.
     — B

474. **De Gantt-regel en een commentaar zeggen dat scherm en afdruk de naam van een fase op dezelfde plek zetten.**
     `.claude/rules/gantt-splits.md:18` ("net als op de afdruk") en `GanttRenderer.ts:1736`. De afdruk zet de
     naam links van de balk als rechts geen ruimte is en links wel (`printPreview.ts:867`, `drawBarLabel`); het
     scherm zet hem altijd rechts. Voorstel: de vergelijking schrappen of die terugval noemen. Alleen tekst.
     Gevonden in review van #731 (GPT-6.1-Sol), 2026-10-29. — B

520. **De teller *Toegepast* staat ook in het voorbeeld, terwijl daar nog niets is toegepast.** Voortgangsimport,
   `progressImport.summaryApplied` in `ProgressImportDialog.tsx`: dezelfde tekst in het voorbeeld en in *Resultaat*.
   Met een botsing is het verschil groter: *Toegepast: 1* naast een uitgeschakelde knop *Toepassen*. Voorstel: in het
   voorbeeld *Wordt toegepast*. Gezien in de app op `feat/743-voortgang-sinds-export`. — B

521. **De gidsen in de andere talen noemen het CSV-voortgangsblad nog.** `public/docs/<taal>/howto-voortgang-importeren.md`,
   `howto-exporteren.md` en `ref-import-exportformaten.md`: alleen nl en en zijn bijgewerkt bij het verwijderen van dat
   blad. De andere talen beschrijven een kaart en een import die niet meer bestaan, en missen het deel over wijzigingen
   sinds de export. Voorstel: `update-docs-lang` draaien. Gezien in `public/docs/de/` en `public/docs/fr/`. — B

582. **Een rij met alleen verschoven plandatums staat in de teller, maar niet in de lijst.** Voortgangsimport,
   `ProgressImportDialog.tsx`, de filters `appNewerRows` en `generalRows`: bij ongewijzigde voortgang en een
   berekende start en een berekend einde die een week schoven, levert het plan `noop`, `plannedShifts` en
   `plannedShiftCount: 1`. Beide filters laten die rij vallen, dus de planner ziet niet welke taak schoof. Voorstel: één
   aangepaste selectie die ook een `noop`-rij met `plannedShifts` toont. Gevonden in review van #756 (GPT-6.1-Sol),
   2026-10-31. — B

587. **De gids legt de weigering van een rij die een behouden app-waarde zou veranderen, onvoldoende uit.**
   `public/docs/nl/howto-voortgang-importeren.md:66` zegt dat andere wijzigingen op dezelfde rij gewoon meegaan. Dat geldt
   niet als ze een behouden app-waarde zouden veranderen. Bij export 100 %, app heropend naar 50 % en een blad met een
   ander einde eindigt *Blad overnemen* in `refused`, met alleen de algemene melding. Voorstel: één concreet voorbeeld
   toevoegen: een werkelijk einde vereist 100 %, maar het nieuwere app-percentage blijft behouden. Gevonden in review van
   #756 (GPT-6.1-Sol), 2026-10-31. — B

602. **Oude getallen in de nivelleer-how-to.** `public/docs/{nl,en}/howto-overbezetting-oplossen.md` noemt bij stap 2 en
   onder *Overbezet door de kalender* *Overbezet op 5 dag(en) (29-06-2027 – 05-07-2027)* en bij stap 6 de nieuwe start
   06-07-2027. `tests/browser/tutorials/tut-5.ts:188,202` en het verwijderde `uitleg-nivelleren` gaven 6 dagen (28-06 –
   05-07) en een nieuwe start op 05-07-2027 10:00. Gezien door een leesagent bij het weghalen van `uitleg-nivelleren`;
   niet in de app nagespeeld. — S

603. **Vier redenen van een niet opgelost nivelleerconflict staan niet in de Help.** Het venster kent
   `common:resource.leveling.reason.ceilingTooTight`, `ceilingUnreachable`, `noWindowInHorizon` en `residualFull`;
   `howto-overbezetting-oplossen.md` (*Valkuilen*) noemt ze niet. Gezien in de locales. — S

605. **"Mandatory-pin" in plaats van de knopnaam.** `howto-project-verplaatsen.md:33` schrijft *harde Mandatory-pin*;
   de app noemt het vakje *Verplicht (pin logica)* / *Mandatory (pin logic)*. — S

606. **Twee teksten voor een afgekapte lead.** `task.json` `warnTruncatedLead` (*Lead afgekapt op de projectstart — de
   overlap wordt niet volledig benut*) wijkt af van `common.json` `truncatedLead` in het paneel *Waarschuwingen*; de
   eerste tekst staat nergens in de Help. Gezien in de locales. — S

607. **"7 dagen bij 6 uur per dag" klopt niet met de exacte rekenregel.** `howto-kalender-maken-en-toewijzen.md:62`
   (nl en en) zegt dat 40 uur werk bij 6 uur per dag 7 dagen is. De app rondt niet af:
   `tests/planning/check-docs-resources-voorbeelden.ts` verwacht exact 16/3 werkdagen voor 32 / 6, dus 40 / 6 = 6,67.
   Niet in de app nagespeeld. — S

608. **De kalendermelding van de taaktypes heeft een andere linktekst dan de Help zegt.** `ref-meldingen.md`, punt
   *Taaktype paste duren aan*, noemt een link *Taaktypes uitgelegd*. Die melding heeft geen `linkKey` en toont dus
   *Lees meer*; alleen de detailregel in de bestandsmelding heet *Taaktypes uitgelegd* (`NotificationHost.tsx`,
   `taskTypesNotice.ts`). Gezien in de code door een leesagent. — S

609. **nl mist de weergave `+4u` bij de lag in uren.** `en/howto-relaties-leggen.md` zegt bij `4h` "the app shows it as
   `+4h`"; de nl-regel bij `4u` mist die zin. — S

610. **Een verweesde vertaling `howto-urenplanning-aanzetten.md` in 26 talen.** Het id is al een alias naar
   `howto-taak-in-uren-plannen`, maar `public/docs/<taal>/howto-urenplanning-aanzetten.md` staat er nog;
   `verify:docs` meldt per taal "1 wees". Voorstel: `npm run translate -- remove-doc howto-urenplanning-aanzetten`.
   Gezien in de uitvoer van `remove-doc` en `verify:docs`. — B

611. **VERVOLG: de oude download-URL van "Goed plannen" blijft niet bestaan.** De alias `gids-goed-plannen` in
   `public/docs/manifest.json` werkt alleen in de Help-viewer. Een oudere geïnstalleerde skill of MCP-instructie die
   rechtstreeks `/docs/en/gids-goed-plannen.md` (of `/docs/nl/…`) downloadt, gebruikt die alias niet. De deploy haalt
   verdwenen bestanden weg met `rsync --delete`, en een onbekend pad geeft HTTP 200 met de HTML van de app. Voorstel:
   houd beide oude URL's met een HTTP-redirect naar `/agent/planning-guide.md`. Gevonden in de review van #778. — B

832. **VERVOLG: de Help in 26 talen noemt de verwijderde knop Afdruk en de groep Rapportage nog.** In #791
     ging *Rapport › Afdruk* weg, en alleen de Nederlandse en Engelse Help zijn aangepast. De andere 26 talen
     beschrijven de knop nog in `public/docs/<taal>/ref-lint.md` (sectie Rapport) en in
     `public/docs/<taal>/howto-rapport-maken-en-afdrukken.md` (stap 6 en de valkuil over Afdruk en Ctrl+P),
     bijvoorbeeld `public/docs/de/howto-rapport-maken-en-afdrukken.md:71` en `public/docs/de/ref-lint.md:230`.
     Voorstel: via de vertaalstraat, vanuit de Nederlandse tekst. Uit de review van #791 (GPT-6.1-Sol, xhigh,
     op `a60d2491e`, VERVOLG). — B

833. **VERVOLG: de README-afbeelding van het rapportscherm toont de verwijderde knop Print.**
     `README.md:59` toont `docs/images/readme/report-preview.png`. Daarop staan in het lint nog de knop *Print*
     en de groep *Report*, die in #791 zijn verwijderd. Voorstel: de afbeelding opnieuw maken als #791 in main
     zit. Uit de review van #791 (GPT-6.1-Sol, xhigh, op `a60d2491e`, VERVOLG). — B
848. **VERVOLG: Project verplaatsen noemt alleen de kalender als het einde anders schuift.** Sinds keuze 8 schuift
     een extern anker niet meer mee. Houdt alleen zo'n anker het projecteinde vast, dan zegt de dialoog toch dat
     "de kalender (feestdagen, bouwvak, winterstop)" ingrijpt (`src/components/dialogs/MoveProjectDialog.tsx:75`,
     sleutels `moveProject.*`), en `planner_move_project` zegt hetzelfde in `note`
     (`src/services/mcp/tools/calendarResourceTools.ts:2247`). Voorstel: de uitleg algemeen maken (kalenders en
     externe ankers), in nl en en tegelijk, en langs Ethan. Uit de review van #807 (GPT-6.1-Sol, xhigh, op
     `33f2284bf`, VERVOLG). — B

858. **VERVOLG: de Help belooft per jaar 11 Amerikaanse feestdagen, maar sommige jaren hebben er 10 of 12.**
     `public/docs/nl/howto-feestdagen-genereren.md:25` en de Engelse versie (regel 25) zeggen "per jaar de 11
     federale feestdagen". Valt 1 januari op zaterdag, dan is de vrije dag 31 december van het jaar ervoor.
     Zo geeft de generator terecht 12 regels voor 2021 en 10 voor 2022. Een planner kan dan denken dat er een
     dag ontbreekt. Voorstel: "de 11 federale feestdagen", met één zin over nieuwjaar op 31 december van het
     vorige jaar. Uit de review van #824 (GPT-6.1-Sol, xhigh, op `0efdaec39`, VERVOLG). — B

912. **Het Japanse label van *Oriëntatie:* op het tabblad Rapport zegt "overzicht".** `src/i18n/locales/ja/report.json`
     regel 10: `"orientation": "概要："`. 概要 betekent "overzicht" of "samenvatting", niet de stand van het vel
     (staand of liggend). Een Japanse planner ziet dus naast *Papier* een veld "Overzicht" met de keuzes
     liggend en staand. Voorstel: `向き：`, via de vertaalstraat (`--update`, zodat de bron-hash mee verandert).
     Gezien bij het opzoeken van de bestaande woorden voor de keuzelijst *Lettertype* (#770). — B

1079. **VERVOLG: de kop *Totaal* in het resourcepaneel geeft bij een kostenresource nog de uitleg over uren × tarief.**
     `src/components/panels/ResourcePanel.tsx:141`: de kop heeft voor elke resource de tooltip "Belaste eenheden ×
     uren/dag × tarief (herbereken met F5)". Een kostenresource telt in die kolom de bedragen op zijn toewijzingen
     op, en die som telt meteen mee. De cel zelf heeft sinds #874 een eigen tooltip; de kop niet. Voorstel: een
     koptekst die beide berekeningen noemt, of een neutrale tekst. Stond al op main. Uit de review van #874
     (GPT-6.1-Terra, xhigh, op `c38ac7d9e`, VERVOLG). — B

1730. **VERVOLG: 26 gidsvertalingen moeten de correctie over afzonderlijke resource-uren nog overnemen.**
      `public/docs/{ar,bg,cs,da,de,es,fa,fi,fr,hr,hu,it,ja,ko,lo,nb,pl,pt,ro,ru,sk,sr,sv,tr,uk,zh}/howto-werkregel-kiezen.md`
      is in #954 nog niet bijgewerkt met de Nederlandse en Engelse broncorrectie: eigen werkinvoer kan
      afwijken van inzet × resterende duur; onder Vaste inzet blijven andere toewijzingen alleen bij gelijke
      duur ongemoeid. Meenemen via de gidsvertaalstraat bij de release; de 26 bestaande vertalingen zijn
      bewust niet met de hand gewijzigd. — B

1800. **VERVOLG (#1118): de vertaalde gidsen beschrijven de dubbelklik in de tabel nog zoals vroeger.**
      In nl en en is het bijgewerkt: een dubbelklik opent alleen op een keuzelijstcel de lijst, op andere cellen
      het eigenschappenpaneel. De 26 vertalingen van `howto-voortgang-bijwerken.md`, `howto-constraint-deadline-zetten.md`
      en `howto-codes-en-velden.md` zeggen nog dat je een cel dubbelklikt om te typen, en bij *Status* dat je na de
      dubbelklik op Enter drukt (de lijst staat dan al open; Enter kiest de gemarkeerde status). Bijvoorbeeld
      `public/docs/de/howto-voortgang-bijwerken.md:44`. Meenemen in de volgende gidsvertaalronde; niet met de hand
      gewijzigd. Uit de review van #1118 (GPT-6.2-Sol, xhigh, op `b4aac19d6`, VERVOLG). — B

1802. **VERVOLG (#974): na een geweigerde Shift+Enter in een keuzelijstcel gaat een latere muiskeuze een rij omhoog.**
      `src/components/task-grid/TaskCellEditor.tsx` (`pickedWithShiftEnterRef`, gezet in `onListKeyDownCapture`)
      onthoudt Shift+Enter tot de volgende toets. Weigert de cel de keuze (bijv. *Mijlpaal* op `—`: *Gebruik ja of
      nee.*), dan blijft de editor open en de vlag staan; klik je daarna met de muis een geldige optie, dan wordt die
      goed opgeslagen, maar gaat de focus naar de rij erboven in plaats van eronder. Nagespeeld in Tabel en Gantt.
      Voorstel: de vlag wissen bij een pointeractie op trigger of menu, en het scenario in
      `tests/browser/select-keys.spec.ts` uitbreiden met deze herstelroute. Uit de review van #974 (GPT-6.1-Sol,
      xhigh, op `dbf5ed227`, VERVOLG). — B

1789. **VERVOLG, BEVESTIGD: de Turkse hoofdletter İ geeft een onterechte termwaarschuwing.**
     Het stale-pakket tr/ui-report-01 heeft de kolomkop Voortgang → İlerleme, met vaste term
     ilerleme. De bestaande pakketchecker geeft GROEN met nul fouten maar meldt dat de term niet
     gevonden is. softText in scripts/translate/gates.ts:58–63 verlaagt tekst en termvormen met
     toLocaleLowerCase() zonder de pakkettaal door te geven. De verklaring met de extra
     Unicodepunt bij de standaardomzetting van İ is uit die bronroute afgeleid, niet met een
     extra lokale JavaScript-run gemeten. De eigen checkeruitvoer en onafhankelijke nalezing
     blijven het bewijs voor deze concrete valse waarschuwing. Richting: maak de zachte
     termvergelijking taalbewust en toets Turkse hoofdletters, zonder de termbase of de juiste
     apptekst te veranderen. In deze release is de checker niet aangepast. — B

1788. **VERVOLG, BEVESTIGD: een herstelstation kan na alleen de eerste bevindingen afronden.**
     Het eerste Servische herstel van ui-report-01 verwerkte drie voorstellen uit een goedgekeurde
     review met 29 entries voor 27 sleutels. De pakketcheck bleef groen, omdat die niet toetst of
     alle reviewvoorstellen zijn verwerkt. De oudervergelijking wees het herstel terecht af:
     26 entries weken nog af; de volledige Sonnet-review en de al juiste uitvoer bleven behouden.
     De huidige herstelbrief noemt het echte aantal, alle sleutels en plakken van maximaal tien
     bevindingen. De ouderpoort vergelijkt daarna nog steeds iedere entry, ook pluralcategorieën.
     Richting: neem deze expliciete telling en volledige lijst op in de gedeelde herstelbrief. — B

1787. **VERVOLG, BEVESTIGD: beoordeel invulwaarden samen met de aanroepvoorwaarden.**
     Bij de Poolse rapportvertaling las de ouder alleen de vertaaloproep met count=totalPages en
     rows=paperInfo.rows en noemde die tellingen ten onrechte onafhankelijk. De volledige route
     maakt totalPages uit layout.rows × layout.cols (useReportPaper.ts:105), publiceert de waarden
     samen (StudioPaper.tsx:61–70) en kiest manyPagesRows alleen bij cols <= 1
     (GanttReportStudio.tsx:660–661). In deze bereikbare route zijn count en rows dus gelijk.
     Het eerdere voorbeeld count=6/rows=2 gold hier niet. Het bronbewijs en deze correctie zijn
     bewaard. De voorgestelde neutrale formulering blijft geldig voor de werkelijke waarden en
     vroeg geen verdere wijziging. Richting voor reviews: geef de volledige aanroepvoorwaarde en
     herkomst van invulwaarden mee voordat een grammaticale fout wordt toegeschreven aan hun
     onderlinge onafhankelijkheid. — B

1786. **VERVOLG, BEVESTIGD: lees resultaatgegevens pas na echte voltooiing en bewaar ze op schijf.**
     De uitvoeringshulp van de maandagrelease parseerde bij de integriteitsmeting rechtstreeks
     de uitvoer van exec_command, zonder een eventueel teruggegeven shellsessie af te wachten.
     Bij de Poolse rapportreview leidde een lege resultaattekst tot Unexpected end of JSON input;
     de review en volledige toolhistorie waren al bewaard. Ook een afzonderlijke postcheck gaf
     exit 0 met een lege teruggelezen tekst, terwijl het volledige bewijsbestand wel geldig was.
     De huidige uitvoering wacht op commandovoltooiing, bewaart commandogegevens en leest een
     leeg antwoord opnieuw uit het bewijsbestand; een ontbrekend resultaat geeft nooit groen.
     De volledige schrijf-, checker- en vertaalpoorten blijven gelden. Richting voor de gedeelde
     uitvoeringshulp: een lege of afgebroken resultaattekst is geen fout van het vertaalstation. — B

1785. **VERVOLG, BEVESTIGD: een extra padvoorwaarde veroorzaakte onnodige reviewherhalingen.**
     De ouderpoort van de maandagrelease eiste ten onrechte een absoluut reviewpad in de opdrachtkop.
     Twee Kroatische Haiku-werkreviews hadden de verplichte kop met een volledig repo-relatief pad,
     maar werden daardoor als mislukt geteld en onnodig door Sonnet gevolgd. De eis is gecorrigeerd;
     deze pogingen tellen niet als falen van de plakmethode. De gecorrigeerde teksten zijn opnieuw
     volledig door Haiku beoordeeld en hersteld, met een groene oudercheck. Het oorspronkelijke bewijs en de
     aanvullende Sonnet-review blijven bewaard. Richting: toets de werkelijk gevraagde inhoud en
     accepteer een ondubbelzinnig pad binnen de release-worktree.

     Ook een Python-toewijzing S=sys.argv[1] binnen een heredoc werd ten onrechte als Bash-toewijzing
     gelezen. Daardoor werden echte /tmp-bestanden als fictieve repo-paden afgewezen. De parser
     slaat de letterlijke heredoc-inhoud over en verwerkt shelltoewijzingen op hun echte positie.
     Ook na deze correctie blijft de echte rootafwijking uit de Perzische activiteit zichtbaar in
     de scopecontrole; dat tegenbewijs is bewaard.

     Bij Servisch werd ook het woord node in de uitvoer van een bestandslijst ten onrechte als
     uitgevoerde opdracht gelezen. De scopecontrole leest nu de oorspronkelijke Bash-invoer uit
     de eigen native sessielogs, gekoppeld aan dezelfde tool-ID. Opdrachtuitvoer wordt niet als
     shellcode behandeld. Het Servische tegenvoorbeeld slaagt; de echte Perzische rootafwijking
     blijft aantoonbaar zichtbaar. De onterechte afwijzing telt niet als falen van Haiku.

     Een Turkse review liep ook vast op één eindspatie: T3 trimt die in de weergave van de
     opdracht, terwijl het native sessielog hem bewaart. De koppeling vergelijkt nu alleen de
     weergaveregel zonder eindspaties; de volledige originele invoerbytes blijven geaudit. De
     voltooide review kon daarna ongewijzigd door de normale ouderpoort, zonder nieuwe
     Haiku-poging of modelwissel. Een fout bij invoerherkomst bewaart nu ook zijn stderr. — B

1784. **VERVOLG, BEVESTIGD: gerichte naleesaanvulling mag niet in een herstelbrief terechtkomen.**
     Tijdens de maandagrelease van 16 november 2026 kreeg een Kroatisch herstelstation ook de
     gerichte instructie van de nalezer om uitsluitend het reviewbestand te schrijven. Het station
     leegde daardoor ten onrechte de review-array. De afgewezen uitvoer en het bewijs zijn bewaard;
     de zeven goedgekeurde voorstellen zijn op hun oorspronkelijke hash teruggezet en door een
     nieuw herstelstation correct toegepast, met groene oudercheck. De huidige uitvoering scheidt
     naleesaanvullingen van andere rollen, bewaart het reviewbestand vóór herstel en controleert
     dat het ongewijzigd blijft. Richting voor de gedeelde stationbrieven: maak de schrijfgrens per
     rol expliciet en geef rolspecifieke aanvullingen uitsluitend aan die rol mee. — B

1783. **VERVOLG, BEVESTIGD: Deense commandostijl botst met een vaste termvorm.**
     In `da/ui-report-01` bleef `studio.stale.action` op "Genberegne nu" staan, terwijl de pakketstijl
     voor opdrachten de gebiedende wijs vraagt. De nalezer stelde "Genberegn nu" voor; het
     herstelstation zette die correctie terug wegens de vaste `recalculate`-vormen in het pakket.
     De release behoudt de termbase volgens het eigenaarsbesluit. Richting: toets via de termenstraat
     de gebiedende vorm en de prioriteit van termvorm tegenover commandostijl. Alleen een
     knoptekst; geen nieuwe fixronde voor dit VERVOLG-punt. — B

1782. **VERVOLG: grote vertaalpakketten passen niet in één leesbeurt van een nalezer.**
     Bij `ar/ui-report-01` (150 broneenheden) verloren twee Haiku-nalezers na een compactie de
     bestandsopdracht en eindigden ze onvolledig met de algemene zin dat alleen tekst gevraagd was.
     Richting, besluit eigenaar 16 november 2026: vanaf ongeveer 100 items lezen in plakken van
     maximaal 40 items. Na elke plak opdracht, voortgang en bevindingen in het eigen reviewbestand
     bewaren; de opdracht met het reviewpad staat boven- en onderaan de brief en als kop in dat bestand.
     Alle items, waarschuwingen en de bestaande eindpoorten blijven verplicht. Mislukt de aanpak met
     plakken tweemaal, dan alleen dat pakket door Sonnet 5.5 laten nalezen en dat melden.
     Tel ook runtimefouten door te snel gevulde context na compactie mee als mislukte
     plakpoging; niet alleen een onvolledig eindrapport. Bewaar de echte taakstatus en foutreden.
     Een fout in de ouderpoort telt niet als een mislukte Haiku-poging. — B

1781. **VERVOLG: de vertaalbrief moet de schrijfgrens van het station zelf expliciet noemen.**
     Tijdens de maandagrelease van 16 november 2026 schreef een Finse vertaler naast zijn
     `.out.json` ook een reviewbestand; later maakte een Perzisch herstelstation tijdelijk een
     `.mjs`-hulpscript in de repowortel en verwijderde dat zelf. Bewijs en afgewezen uitvoer blijven
     bewaard. Definitief besluit eigenaar 16 november 2026: na elk station moeten alle gevolgde
     bestanden en de checkerhash gelijk zijn en mag buiten `build/translate/` geen nieuw ongevolgd
     bestand blijven staan. Een zelf verwijderd tijdelijk bestand stopt de release niet; de uitvoer
     van het afwijkende station telt niet en het station draait opnieuw met het bestaande pakket.
     Verplaats een achtergebleven bestand veilig naar de bewijsmap. Stop alleen bij een gewijzigd
     gevolgd bestand, of een blijvend bestand buiten `build/translate/` en `/tmp` dat niet veilig
     verplaatst kan worden. Elke brief bevat letterlijk:
     "Maak geen bestanden in de repo buiten build/translate/. Een hulpscript zet je in /tmp."
     Elke vertaalbrief noemt bovendien letterlijk
     "Schrijf alleen <pad>.out.json. Schrijf geen reviewbestand en niets anders." Geen algemene
     naleesinstructies in vertaalbriefs; behoud alle poorten. Controleer shellredirecties en `cp`. — B

1780. **VERVOLG, VERMOED: de Perzische term voor een Gantt-balk kan met de Windows-taakbalk worden verward.**
     `i18n/termbase/fa.json`, concept `gantt-bar`: `نوار وظیفه` (bron `existing-ui`, status `arbitrated`).
     De Perzische Haiku-nalezer meldde bij `ui-menu-01` in de maandagrelease van 16 november 2026 dat deze
     term ook de Windows-taakbalk kan aanduiden. Dat betekenisverschil is niet onafhankelijk taalkundig
     getoetst en niet in de app nagespeeld; de huidige vertaling volgt de bestaande termbase. Richting:
     laat de term in een afzonderlijke termbase-opdracht beoordelen en verwerk een eventuele wijziging
     via de termenstraat. In deze release blijft de termbase ongewijzigd. — S

1964. **Een mislukt geopend voorbeeldproject meldt niet welk bestand het was.**
     `src/state/slices/fileSlice.ts` (`openExampleFromString`): de melding is `notifications.openFailed` met
     alleen de technische reden als detail; de naam van het voorbeeld staat alleen in de console. De tekst
     `common.json` (nl) `"openFailed": "Bestand openen mislukt"` heeft geen plek voor een naam. Het weggehaalde
     commentaar gaf als reden dat de vertaalbestanden niet aangeraakt mochten worden. Voorstel: een eigen sleutel met
     `{{name}}` voor een mislukt voorbeeld. — B

1985. **De taakreferentie zegt dat nivelleren een taak met prioriteit 1000 nooit verschuift.**
     `public/docs/nl/ref-taak-eigenschappen.md` (*Nivelleerprioriteit*: "1000 zet de taak vast, zodat nivelleren hem
     nooit verschuift") en `public/docs/en/ref-taak-eigenschappen.md` ("1000 pins the task, so that leveling never
     moves it"). Een pin scant niet voor capaciteit, maar volgt haar voorgangers: `levelResources`
     (`src/engine/scheduler/ResourceLeveler.ts`) boekt haar op de eerste kandidaat vanaf de vroegste start volgens de
     relaties (`pinnedSet`, `nextCandidateFor`), en de proefsolve verschuift haar mee. `howto-overbezetting-oplossen.md`
     zegt het goed, in beide talen ("Ook een taak met prioriteit 1000 volgt haar voorgangers"). — B

2640. **De cijferpoort van de docs mist een weggelaten getal als een label met cijfers één keer extra in de
     vertaling staat.** `withoutPlainLabelNumbers` in `scripts/translate/gates.ts` (voor `checkDocs`) streept de
     gewone voorkomens van zo'n label in de vertaling weg, hoogstens zo vaak als het label in de bron staat. Staat de
     labeltekst in de vertaling één keer vaker, dan is dat niet te onderscheiden van twee en-labels met dezelfde
     vertaling (cs "(F5)" in knop én tooltip), en kan dat extra voorkomen een weggelaten getal elders afdekken.
     Gezien in het weggehaalde commentaar bij die functie. — S

2641. **`apply-findings` keurt een tekst tegen de oude vertaling van een label dat in dezelfde lijst verandert.**
     `applyFindings` in `scripts/translate/findings.ts` bouwt de labelindex één keer uit de doelteksten van vóór de
     ronde. Bevat een nieuwe tekst die een label noemt geen van de labelvertalingen die vóór de ronde geldig waren, dan
     weigert de labelpoort hem, ook als een andere regel in hetzelfde bestand dat label verbetert. Gezien in
     het weggehaalde commentaar bij die functie. — S

## Tests

720. **Ook een wijziging aan een ander scenario in `table-editor.spec.ts` start de taakselectiemeting.**
     De workflow filtert op het hele testbestand en meet vervolgens één toetsenroute. Vervolg: beperk
     de trigger tot wijzigingen die de gemeten route raken. Bevestigd in de review van #1011 (Sol 6.2 xhigh). — B

781. **De MPP-meethelper `mppScannedFiles` heeft geen aanroepers meer.**
     `scripts/measure-profiles-status.mjs:116` exporteert deze functie nog, terwijl
     `classifyMsp` nu rechtstreeks `mppScannedRoots` gebruikt. Een zoekactie in de
     repo vindt alleen de functiedefinitie. Vervolg: verwijder de ongebruikte
     functie met haar commentaar (vier regels). Bevestigd bij de broncontrole en
     in Sols reviewronde 1 op `13a27c352`; geen blokkerende bevinding. — B

409. **Het pre-paintscript negeert `?theme=` van de dev-link.** Met bewaard `light` en `?theme=dark`
     zet `index.html:31` eerst `data-theme=light`; de store-default (`peekTheme`) is dan `dark`. Na de
     mount klopt het thema; de flits is alleen in de browser op de dev-server en niet gemeten.
     Richting: het dev-thema ook vóór de eerste paint toepassen, zonder dat het in de productiebouw
     komt. VERVOLG uit review #703 r1. — B

410. **`?open=` van de dev-link heeft geen browsertest.** `check-dev-open-link.ts` dekt de padregel,
     de Tauri-guard en het wegvallen in productie; de echte appstart (StrictMode, herstelkeuze,
     site-host) is alleen met de hand nagelopen. VERVOLG uit review #703 r1. — S

413. **De dev-link vindt een bestand met `#` in het pad niet.** `?open=probe%20data/plan%20%231.ifc`
     wordt goed gecodeerd (`devFilePath`), maar Vite geeft voor dat pad de HTML-terugval, dus de link
     meldt "niet gevonden". Spaties werken wel. De voorbeelden in `examples/` hebben geen `#`. Richting:
     de beperking in `docs/dev-link.md` noemen, of oplossen met een echte HTTP-check. VERVOLG uit
     review #703 r3. — B

562. **Standaardbalken halen in hoog contrast geen 7:1 op tijdasbanden.**
    Kritiek `#ff6b6b` haalt op weekband `#141414` 6,64:1 en op weekendvlak `#1c1c1c`
    6,14:1; normaal `#60a5fa` haalt op het weekendvlak 6,70:1. Dezelfde pixels zijn op de
    basis van PR #701 gemeten. De bestaande thema-contrasttest controleert alleen het gewone
    vlak `#0a0a0a`; laat die ook de banden controleren bij het herstellen. — B

313. **De bulkprestatiepoort kan in een volledige run falen terwijl beide gerichte controles slagen.**
    Tijdens een volledige corpusloze F1b-suite die deels met andere controles overlapte, meet `check-bulk-scale.ts`
    17.188 ms voor voortgang op 2000 van 8000 taken, bij de vaste grens van 15.000 ms.
    De gerichte controle op de schone basis 12abaabf2 slaagt met 6402 ms, en op dezelfde
    F1b-bron met 5793 ms (beide 23/23, exit 0). Een eerdere volledige F1b-run haalde 13.126 ms.
    De laatste volledige run zonder die overlap haalt 8833 ms en eindigt groen (exit 0).
    De wisselende tijdmeting is bevestigd; oorzaak niet vastgesteld en geen grens verruimd. — B

314. **De plakprestatiepoort kan op deze server ook zonder F1b de vaste grens overschrijden.**
    `check-task-grid-paste-performance.ts` meet op Node 22.23.4 in een schone kopie van
    12abaabf2 een mediaan van 3942,1 ms bij de onveranderde grens van 3000 ms (exit 1).
    Dezelfde gerichte meting op F1b geeft 4388,7 ms (exit 1); de eerdere volledige run
    gaf 3894,5 ms. In een volledige run haalt F1b 2804,2 ms (groen). De wisselende
    metingen zijn bevestigd; een oorzaak of regressiegrootte volgt niet uit deze timing. Geen prestatiegrens verruimd en geen productfix buiten F1. — B


79. **`check-task-grid-performance` (relationIndex-mediaan ≤ 500 ms) zit lokaal op het randje.** Los gedraaid
    496–499 ms (5-10-2026); rood (535–790 ms) in `npm run verify` zodra de container druk is (meerdere agents
    tegelijk). In CI steeds groen. De grens meet de machine mee. Voorstel: grens relatief aan een
    referentiemeting in dezelfde run, of alleen in CI hard. — B
199. **Linux-PR-CI kan stranden op de APT-updategrens via het officiële Ubuntu-archief.**
    Bij PR #536 op `cc7d2aef` haalde de update metadata op via `https://archive.ubuntu.com/ubuntu/`,
    maar na de start van de 14,1 MB `jammy/universe`-index brak de grens van twee minuten af met TERM.
    Frontendinstallatie en build waren nog niet gestart. Zie
    https://github.com/OpenAEC-Foundation/open-planner-studio/actions/runs/39859111765/job/120105089448.
    Dit is een afzonderlijke netwerk-/doorlooptijdbevinding na #515/#523; oorzaak en herhaalbaarheid
    zijn niet vastgesteld. De limieten en CI-poorten zijn niet verruimd. — B (CI-uitval), S (oorzaak)

91. **De browsersuite start niet in een container met alleen de voorgeïnstalleerde Chromium-1194**
    (`@playwright/test` 1.62.1 verwacht een nieuwere headless shell; `scripts/run-browser-tests.mjs`
    stopt dan met "Playwright headless shell ontbreekt"). Met `executablePath` naar
    `/opt/pw-browsers/chromium-1194` draaien de tests wel, maar elke test eindigt rood op één
    "Failed to load resource: 404" in de console, ook de bestaande `table-reports.spec.ts` (gedraaid op de
    branch van de DCMA-PR, die dat rapport niet raakt). Welke URL dat is, is niet vastgesteld. — S

167. **Een browsershard van `ci.yml` blijft hangen voorbij `timeout-minutes: 45`.** Op 2026-10-21 bleef
   `verify (browser 2-4)` van run 39559601987 (PR #440) ruim 50 minuten `in_progress` in de stap
   *Verify (browser 2-4)*. Ook `gh run cancel` stopte hem niet; pas `force-cancel` via de API deed dat.
   Een herhaling slaagde in 12 minuten, en dezelfde shard slaagde lokaal (213 passed). Rond dezelfde tijd
   bleven ook shards van andere branches en van `main` lang `in_progress`. Dat wijst eerder op de runners
   dan op een test. — S

169. **`tests/browser/document-switch.spec.ts:75` (Gantt documenttabs herstellen beide paneviews en
   DOM-scrollbars) faalt soms in CI.** In de opbouw (`configureDocument`, regel 41) zet de test
   `setScroll(…, 190)` en leest daarna `scrollY: 0` terug. Gezien één keer in CI op PR #439
   (https://github.com/OpenAEC-Foundation/open-planner-studio/actions/runs/39577861612, job 119147770916),
   op een head die verder alleen de MCP-laag raakt; op de vier eerdere heads van die PR was hij groen.
   Lokaal 5× groen op `main` (b4ee5be3) en 25× groen op de PR na merge met main. Vermoedelijk zet iets de
   verticale scroll terug (begrenzing op de inhoudshoogte) voordat de inhoud er is; niet onderzocht. — S

178. **`gh pr edit --body-file` faalt op deze host door Projects Classic.** Bij het bijwerken
    van PR #479 op 2026-10-22 gaf de CLI `GraphQL: Projects (classic) is being deprecated`
    op `repository.pullRequest.projectCards`. De body is wel bijgewerkt via
    `gh api --method PATCH repos/OpenAEC-Foundation/open-planner-studio/pulls/479 -F body=@<bestand>`.
    Voorstel: de GitHub CLI op de host bijwerken; de repo zelf is niet aangepast hiervoor. — B


151. **De feedbacktests in de browsersuite falen in CI wisselvallig met "Maximum update depth exceeded".** Gezien
     in de job `verify (browser 2-4)`: op PR #402 vier tests in `tests/browser/feedback-venster.spec.ts`; op `main`
     `e98b83e48` (#395, run 39410998771) acht tests in `tests/browser/feedback-studio.spec.ts`; ook op de branch
     `claude/uren-zonder-spatie`. Per run falen andere feedbacktests, en een herhaling van de job wordt groen.
     Gemeld door de bouwer van #402 via de coördinator (2026-10-20); niet lokaal gedraaid en niet door deze agent
     nagespeeld. PR #404 (gemerged in `main` op 2026-10-20) haalt volgens zijn beschrijving de oorzaak weg in
     `FeedbackDialog.tsx`. Een branch zonder #404 kan de fout nog geven. Weghalen als de CI op branches met #404
     groen blijft. — S

237. **De browsertest voor curves met het toetsenbord is wisselvallig.**
     `tests/browser/assignments-block.spec.ts:235` ("Expected UNIFORM, Received BELL", time-out
     5000 ms). Hij faalde eenmaal in CI op #564 (`cb65c59cd`) en slaagde bij een herhaling
     zonder wijziging. — S

238. **`npm run i18n:resolve` stopt met exit 1 bij een merge met twee merge-bases.**
     Dat gebeurde in F2-bouwronde 2. Een controle van beide bases gaf voor 127.519 sleutels
     dezelfde samenvoeging, en `verify:i18n` gaf exit 0. Het script meldt dus een fout waar
     geen fout is. Voorstel: gelijke resultaten vanaf beide bases als eenduidig accepteren. — S


294. **De browsertest voor speling in de Gantt-tooltip is wisselvallig.**
     `tests/browser/float-remaining-display.spec.ts:89` ("Expected pattern /^0[.,]67d$/, Received "1d"",
     time-out 5000 ms). Hij faalde eenmaal in CI op #585 (`c354d1e41`, run 40051700758, browser 3-4), en
     slaagde bij een herhaling zonder wijziging en lokaal drie keer (`--repeat-each=3`). De commit veranderde
     alleen MSPDI- en P6 XML-code, die de test niet raakt. Vermoeden, niet onderzocht: de tooltip toont nog de
     waarde 1 uit de lus ervoor (1,004 ⇒ "1"), van vóór de herberekening met F5. — S

212. **Real-app-test van de MCP-ontdekking mist echte bestandsroutes.**
    De pids van `runtime` en `open-files` worden inmiddels rechtstreeks vergeleken. Echte openen-,
    Opslaan als- en afsluitroutes ontbreken nog (de storetest zet `filePath` rechtstreeks).
    Gevonden in review ronde 1 en 2 van PR #573 (GPT-6.1-Sol). Resterend: de bestaande echte-app-route
    uitbreiden met echte bestandsacties, inhoud en opruiming. — B

263. **Crashherstel en welkomstvenster zijn niet bewezen in de echte werkplek.** Sinds #706 draait
    `tests/browser/welcome-dialog.spec.ts` de app in een echte opaque origin (CSP-sandbox op het document; de
    test controleert `self.origin === 'null'` en de `SecurityError`s). Dat is het hoofddocument op de
    Vite-dev-server, met kunstmatige CORS-headers en een geïnjecteerde host. Niet getest: een ingebedde
    productieplatformbouw onder `/werkplek/app/planner/`, de echte hostbrug en de echte serverheaders.
    Bevestigd in review ronde 2 van PR #644 en ronde 1 van PR #708 (GPT-6.1-Sol). Voorstel: een handmatige
    check in de SuperCloud-werkplek. — B

406. **Het welkomstvenster hangt af van de `localStorage`-getter, niet van werkende opslag.** Sinds #706
    slaat `src/hooks/useSettingsBootstrap.ts` (`skipWelcome`) het venster over in elke omgeving waar het
    lezen van `localStorage` gooit, ook buiten de werkplek: dan vervallen ook de eerste taalkeuze, de
    automatische rondleiding en de tutorialvraag (handmatig blijven ze bereikbaar). Omgekeerd kijkt
    `localStorageAvailable()` (`src/utils/settingsStore.ts:41`) alleen naar de getter: bestaat het object
    maar weigert `getItem`/`setItem`, dan komt het venster nog bij elke start terug. Bevestigd in review
    ronde 1 van PR #708 (GPT-6.1-Sol). Voorstel: de bredere keuze vastleggen, of de voorwaarde op een
    mislukte schrijfproef zetten. — B


405. **Nivelleren in de achtergrond start vermoedelijk niet in een opaque origin.** Gezien bij #706.
    `src/services/leveling/backgroundLeveling.ts:34` maakt `new Worker(new URL(…, import.meta.url))` zonder
    try. Een document zonder `allow-same-origin` (de SuperCloud-werkplek) haalt een workerscript op met modus
    `same-origin`, en een opaque origin is met geen enkel adres same-origin. De constructor gooit dan, of de
    worker meldt een fout; in beide gevallen mislukt nivelleren. Alleen in de code nagelopen, niet gedraaid.
    Voorstel: bij een fout van de worker terugvallen op de bestaande route zonder `Worker` (regel 23). — S

401. **De slotcontrole voor geldig openen kan slagen op de bestaande taak.**
     `tests/browser/new-open-task-flow.spec.ts:97` eist na open(planning) alleen
     tasks.length groter dan nul. De nieuwe beginstaat heeft dan al één taak; de
     MPP-controles bewijzen juist dat die bleef staan. Ook wanneer de geldige
     openroute niets laadt zonder foutmelding, slaagt deze controle dus. Controleer
     een nieuw actief document en herkenbare inhoud uit het geopende IFC-bestand.
     Een verlies aan testdekking; geen aangetoonde productfout. Twee onafhankelijke
     broncontroles bij PR #674; niet lokaal uitgevoerd.
     — B

325. **Zes browserroutes toetsen geen smal scherm meer.** Sinds de standaardtakenlijst 400 px breed is, zetten zes
    specs het venster op 1600×900, onder meer `tests/browser/duration-display.spec.ts:5`. De handelingen en
    controles blijven, maar de smallere beginstand wordt niet meer bewaakt. Geen productfout op die breedte
    aangetoond. Voorstel: één gerichte interactieroute op een smaller scherm houden. Gevonden in review r1 van
    #627 (GPT-6.1-Sol). — B

334. **`tests/browser/assignments-block.spec.ts:235` faalt soms in CI.** De test verwachtte `UNIFORM` en kreeg `BELL`,
    na een time-out van 5 s, in run 40286556225 (job `verify (browser 2-4)`) op PR #595, die alleen de herstelspec
    wijzigt. Dezelfde test slaagt lokaal op die head, en de herhaalde poging liep apart. De oorzaak is niet
    bewezen. Gevonden in fixronde 1 en review r2 van #595 (GPT-6.1-Sol). — S

403. **De oudere tooltipmelding 294 blijft naast de opgeloste melding 379 open staan.**
     `knownbugs.md` punt 294 beschrijft dezelfde test en dezelfde afwijking als
     het in PR #679 verwijderde punt 379: float-remaining-display.spec.ts:89 toont
     1d in plaats van 0,67d, rond F5 en een mogelijk oud taakobject. Handel beide
     meldingen samen af met hetzelfde bewijs, zodat dit symptoom niet dubbel als
     open werk blijft staan. De historische oorzaak van iedere eerdere fout is
     niet afzonderlijk bewezen; punt 294 is daarom niet stil verwijderd.
     Twee onafhankelijke broncontroles van het register; geen productfixronde.
     — B

310. **De formaatvergelijking in de headless-servertest ziet een verschuiving binnen een dag niet.**
     `tests/mcp/cases-headless-server.ts:483` (`leafSchedule`) vergelijkt per bladtaak alleen de startdatum
     op dagniveau (`.slice(0, 10)`). Eindmomenten, de maat en exacte minuten vergelijkt de test niet, dus
     een verschuiving van 08:36 naar 16:00 op dezelfde dag valt niet op. Verder kan de extra `runCPM()` op
     r.498 een fout laadpad repareren voordat de vergelijking begint. Richting: volledige begin- en
     eindmomenten vergelijken, een fixture met de nieuwe maatrecords gebruiken, en `runCPM()` vervangen
     door een assert dat het openen al een verse, berekende stand geeft. Gevonden in review ronde 1 van
     PR #590 (GPT-6.1-Sol, VERVOLG). — B

429. **De keuze van de eerste bekende hosttaal wordt niet bij een echte start getest.** A13 in
     `tests/planning/check-site-storage.ts:325` toetst alleen de lijst met ruwe taalbronnen van
     `embeddedLocale()` (`src/i18n/config.ts:119`). De browsertests geven alleen een bekende hosttaal mee
     (`fr`, `de`). Niet getest: hosttaal `xx`, oudertaal `de-AT`, hash `taal=es` en bewaarde keuze `nl` moeten
     samen `de` geven; ook de terugval op alleen de hash of alleen de bewaarde keuze. Voorstel: de bestaande
     browserroutes met deze gevallen uitbreiden en `<html lang>` en `ops-locale` controleren. Gevonden in
     review van #717 (GPT-6.1-Sol), 2026-10-28. — B
430. **De platformtest zet `ops-welcomeSeen` vooraf en ziet daardoor een kapotte platformtak niet.**
     `tests/browser/platform-build.spec.ts:84` zet `ops-welcomeSeen=true`. Gaat de platformtak van
     `runsEmbedded()` stuk, dan blijft het welkomstvenster in die test toch weg, en de hosttests dekken die tak
     niet. Voorstel: de platformroute eerst zonder host en zonder `ops-welcomeSeen` laten starten en controleren
     dat welkom, rondleiding en tutorialvraag dicht blijven. Gevonden in review van #717 (GPT-6.1-Sol),
     2026-10-28. — B
442. **`tests/browser/gantt-histogram-rtl.spec.ts:153` faalt soms in CI (ar).** De test voegt 30 resources toe
     en klikt meteen op `strip.top + 150` in de kiezer. In run 40854256352 (job `verify (browser 3-4)`) op PR
     #722 bleef `histogramResourceId` daarna `null` in plaats van Resource 05 (time-out van 5 s). De schermafdruk
     toont de lijst wel met de nieuwe resources, met "alle resources" gekozen. PR #722 wijzigt alleen de
     `.mpp`-lezer en commentaar; de spec laadt geen `.mpp`. Lokaal op dezelfde kop slaagt de spec 24 van de 24
     keer (`--repeat-each 3`, alle vier talen). Vermoeden, niet bewezen: de klik valt vóór de lijst opnieuw is
     getekend, of de klikhoogte ligt op de rand van een rij. Gevonden bij #722 (2026-10-29). — S
461. **Elke run van *Download stats* maakt een commit op `stats`, ook zonder nieuwe cijfers.** `generatedAt`
     (`scripts/download-stats.mjs:248`) verandert elke run, en `publish-stats-branch.sh` vergelijkt de hele
     boom. Met de cron van elke 2 uur zijn dat 12 commits per dag. Voorstel: `generatedAt` buiten de
     vergelijking houden; let op dat de app `generatedAt` toont als bronmoment (`DownloadStatsSection.tsx:148`).
     Gevonden in review van #725 (GPT-6.1-Sol), 2026-10-29. — B
484. **Het meetartifact van de relatiezoekmeting bewaart de browserbundel niet.**
     `scripts/performance/relation-search/measure.mjs:137` haalt de geleverde JS-bron op om het bereik van
     `relationTaskOptions` te vinden. Het artifact bewaart alleen de hash en de offsets;
     `.github/workflows/relation-search-performance.yml:105` laat de bouwmappen weg. De 48 coverage-tellers zijn
     na te rekenen, maar hun koppeling aan precies die functie alleen door opnieuw te bouwen. Voorstel: bewaar
     per revisie de ene bundel met de helper (twee bestanden). Gevonden in review van #656 (GPT-6.1-Sol), 2026-10-29. — B
491. **De datumcontroles in de miniaturentest en -meting bewaken het tijdsdeel niet.**
     `tests/browser/document-switch.spec.ts:150` en `scripts/measure-document-thumbnails.mjs:176` vergelijken
     met `slice(0, 10)`. Daardoor slagen `2026-09-25`, `2026-09-25T07:00` en `2026-09-25T16:00` alle drie, en
     blijft een terugval naar datums zonder tijd onopgemerkt. De volledige meetsnapshots bewaren de tijden wel.
     Voorstel: vergelijk in deze vaste fixtures de volledige verwachte tijdstippen. Gevonden in review van #654
     (GPT-6.1-Sol), 2026-10-29. — B

490. **Lint-muiswiel: de poort voor een openstaande vraag heeft geen teststap.** `useRibbonTabWheel.ts`
     wisselt niet als het bewaren van het actieve veld een vraag opent (`isBlockingDialogOpen`). De stap in
     `tests/browser/ribbon-toggles.spec.ts` toetst alleen een duur, en die opent geen vraag. Route die de
     reviewer met de hand naliep: taak in de toekomst zonder werkelijke start → werkelijk einde invullen →
     wiel boven de tabs; de startvraag opent, Tabel blijft actief. Voorstel: die route als stap aan hetzelfde
     scenario toevoegen. Gevonden in review van #732 (GPT-6.1-Sol), 2026-10-29. — B

402. **De nieuwe MCP-waarschuwing zegt te ruim dat vastgepinde taken niet verschuiven.**
     `src/services/mcp/tools/calendarResourceTools.ts:1618` zegt dat pins niet
     verplaatsen. ResourceLeveler.ts:786 laat een pin juist zijn verschoven
     voorgangers volgen. Een voorganger die één werkdag uitwijkt, kan zo een pin
     verplaatsen en daar een pinconflict geven. De respons kan die verschuiving
     samen met de ontkennende waarschuwing bevatten. Zeg dat pins niet zelfstandig
     voor capaciteit uitwijken, maar hun voorgangers wel volgen. Maak dezelfde
     nuance in distribute.ts:101. Alleen tekst; geen nieuwe gedragsfout.
     Twee onafhankelijke broncontroles bij PR #678; niet lokaal uitgevoerd.
     — B
495. **Gidsvertalingen noemen de lintknop nog *Waarschuwingen* in plaats van *Waarschuwingspaneel*.** Sinds #735
     heet de knop in alle 28 talen anders (bijv. Duits *Warnungsbereich*), maar alleen de gidsen nl/en zijn
     bijgewerkt. Voorbeeld: `public/docs/de/ref-lint.md:70` (**Warnungen**) en `public/docs/de/ref-meldingen.md:30`
     (*Planung › Terminplanung › Warnungen*); in 24 lintgidsvertalingen staat de oude naam. Voorstel: bij de
     volgende `update-docs-lang`-ronde meenemen. Gevonden in review van #735 (GPT-6.1-Sol), 2026-10-29. — B

496. **De browsertest voor de lint-tabs bewaakt alleen de klik op Planning bij 100%.**
     `tests/browser/control-signals.spec.ts:9` controleert de tabovergang en de afstand tot de titelbalk
     alleen na een klik op Planning, met standaardinstellingen. Hover, een actieve Bestand-tab, andere
     lettergroottes (90/110/125%) en de wissel met het muiswiel (#732) dekt de test niet. Een latere fout die
     alleen `.ribbon-tab--file.active`, hover of 90% raakt, blijft groen. Voorstel: in hetzelfde scenario
     dezelfde twee controles ook na hover, na een klik op Bestand en bij 90% en 125% doen. Zet de controle voor
     het muiswiel in de bestaande route van #732. Gevonden in de review van #737 (GPT-6.1-Sol), 2026-10-29. — B

561. **De voortgangscurve heeft geen browsertest op de getekende lijnen.** `tests/browser/table-reports.spec.ts`
     kijkt alleen of de vier kaarten en de grafiek er staan; de ligging zelf toetst `check-print-report.ts` op
     `layoutCurveChart` en de PDF-tekenaar. Een fout alleen in de SVG-weergave (`CurveChartView.tsx`) valt zo niet
     op. Gevonden bij #705. — S

585. **`onHourCalendar` is overbodig.** `src/engine/reports/reportCommon.ts:113` zoekt de taakkalender opnieuw op,
     terwijl de engine dit onderscheid al bewaart als `hasOwnWorkBlocks` (`src/engine/scheduler/CalendarEngine.ts:118`).
     De uitkomsten zijn gelijk in tien combinaties. De helper en zijn import kunnen weg; in
     `src/engine/reports/progressReport.ts:154` blijft dan `eng.hasOwnWorkBlocks || (moment && eng.isHourMode)`.
     VERVOLG uit de review van #705 (GPT-6.1-Sol, xhigh). — B

599. **VERVOLG: de opdeling van de baselinestrook wordt twee keer berekend.** `GanttRenderer.ts:1021` roept
     `widenShortRuns(baselineStripPieces(bars), 2)` aan, en `widenBars` (`src/engine/renderer/baselineStrip.ts:237`)
     doet daarbinnen dezelfde opdeling opnieuw. De uitkomst is gelijk; het is dubbel werk per rij. Voorstel: één keer
     opdelen en het resultaat aan beide doorgeven. Gevonden in de review van #751 (GPT-6.1-Sol, xhigh). — B

803. **VERVOLG: de vóór/na-poort voor de nivelleeroptimalisatie mist enkele relevante paden.**
     `tests/planning/check-leveler-differential.ts:57` genereert de 286 geldige projecten zonder
     vastgepinde taken, voortgang, poolgrootboek, opgeslagen contouren of resourcecapaciteit die in de
     tijd wisselt. `.github/workflows/perf-snelheid.yml:70` draait de bestaande gerichte batterijen
     alleen op de kandidaat; daarvoor vergelijkt de poort dus geen volledige uitvoer met de basisbron.
     Voorstel voor later: vergelijk ook die bestaande gerichte gevallen vóór en na, inclusief de
     poolboekingen. Dit is een dekkingsgat, geen aangetoonde afwijking in het productgedrag. VERVOLG uit
     review ronde 1 van PR 784 op `96b8431d8` door Sol (GPT-6.1-Sol, xhigh); geen BLOKKEERT. Sol
     rapporteerde daarnaast 60 vergeleken voorstellen en 18 extra combinaties vóór/na, exact gelijk,
     ook met pins, voortgang, contouren en wisselende capaciteit. Dat aanvullende reviewbewijs is
     geen onderdeel van de geautomatiseerde vóór/na-poort. — B

841. **VERVOLG: de herstartreparatie voor Recent heeft alleen configuratiechecks.**
     `tests/planning/check-recent-open.ts:126`, `tests/browser/recent-files.spec.ts:17`. De tests
     controleren de registratie van `persisted-scope` en vervangen de native I/O-rand; een echte
     appherstart met bewaarde toestemming is niet getest. Voorstel: leg één Windows-run vast met een
     bestand buiten de vaste rechten. Uit de review van #798 door Sol (GPT-6.1-Sol, xhigh) op
     `fb6108fb4`; VERVOLG, geen BLOKKEERT. — B

844. **VERVOLG: de regressiecheck voor de rapportletter bewijst geen echte subsetting.** De subsetter in
     `tests/planning/check-report-font.ts:164` geeft het volledige bronfont terug. De check toont dus niet dat
     HarfBuzz echt alleen de gebruikte tekens houdt, en hij test geen geregistreerde CJK-provider. Voorstel:
     later één gerichte regressie met de echte `hb-subset.wasm` en CJK-tekst. Uit de review van #803
     (GPT-6.1-Sol, xhigh, op `ccfa8ae7f`, VERVOLG); Sol bevestigde zelf dat de terugval met echte subsetting
     werkt. — B
855. **VERVOLG: `verify:icons` bewijst niet dat de uitvoerbestanden het goedgekeurde logo bevatten.**
     `scripts/verify-approved-icons.mjs:33` controleert alleen de bron met een hash; de uitvoer krijgt
     alleen controles op afmetingen en een paar headerbytes. Een volledig rode PNG van 512×512, een
     afgebroken PNG van 24 bytes, een ICO van zes bytes of een ICNS met alleen `icns` geven allemaal
     `verify:icons groen`. Voorstel: leg de hashes van de goedgekeurde uitvoer vast en controleer die; dan
     kunnen de losse formaatcontroles grotendeels weg. Uit de review van #822 (GPT-6.1-Sol, xhigh, op
     `3d594a216`, VERVOLG), in het geheugen nagespeeld. — B
856. **VERVOLG: `verify:icons` mist een favicon-verwijzing met een andere attribuutvolgorde.**
     `scripts/verify-approved-icons.mjs:49` vindt `<link rel="icon" href="…">`, maar niet
     `<link href="/oud-logo.png" rel="icon" …>`; dan blijft de controle groen voor een bestand dat niet in
     `icons.json` staat. De regex vraagt ook dubbele aanhalingstekens. Voorstel: lees de attributen los van
     hun volgorde en aanhalingstekens, en controleer elke icoonverwijzing tegen de lijst. Uit de review van
     #822 (GPT-6.1-Sol, xhigh, op `3d594a216`, VERVOLG), in het geheugen nagespeeld. — B
857. **VERVOLG: ongebruikte tak voor `size > 32` in `AppLogo`.** `src/components/common/AppLogo.tsx:9`
     kiest bij meer dan 32 px andere bestanden, maar de drie aanroepen gebruiken 18, 24 en 32 px. Voorstel:
     één vaste combinatie van de 32- en 64-px-bestanden. Uit de review van #822 (GPT-6.1-Sol, xhigh, op
     `3d594a216`, VERVOLG). — B

859. **VERVOLG: de browsertest van het muiswiel in het lint mist twee routes.**
     `tests/browser/ribbon-toggles.spec.ts:71` test na het uitzetten van de instelling alleen boven de tabrij,
     niet boven de lintknoppen. Ook een wielbeweging in een geopende, scrollbare keuzelijst wordt niet getest.
     Een regressie op die plekken blijft zo onopgemerkt. Voorstel: beide handelingen toevoegen aan het
     bestaande scenario. Alleen testdekking, geen fout gezien. Uit de review van #823, ronde 2
     (GPT-6.1-Sol, xhigh, op `211c9aafd`, VERVOLG). — B
863. **VERVOLG: na crashherstel gaat een numerieke basisversie als tekst naar de SuperCloud, met een vals
     conflict als gevolg.** `src/services/fileAccess/superCloudHost.ts:103` (vooral regel 115 en het gebruik
     bij regel 168), daarnaast `src/state/documentContract.ts:90`. De oorspronkelijke soort van de versie staat
     alleen in de tijdelijke cache van de adapter; het document en het herstelmanifest bewaren tekst.
     Nagespeeld met de echte store: bestand openen op numerieke versie `1`, bewerken, een nieuwe adapter
     zoals na herladen, document herstellen en opslaan. De host krijgt `{ id: "p1", expectedVersion: "1" }`.
     Vergelijkt de host strikt met numerieke `1`, dan maakt hij een conflictkopie, hoewel niemand het
     origineel wijzigde. Het werk blijft bewaard. Voorstel: haal de oorspronkelijke soort op als een
     basisversie niet in de cache staat (bijv. via `versions(id)`), en houd de herstelde basis. Uit de
     review van #826 (GPT-6.1-Sol, xhigh, op `80490a19d`, VERVOLG). — B
864. **VERVOLG: *Openen van de site* raadt de nieuwste versie uit de volgorde van `versions`.**
     `src/components/dialogs/SiteOpenDialog.tsx:77`. Zonder `file.version` (de SuperCloud-vorm) geldt de
     eerste versie in de lijst als de nieuwste. Het SuperCloud-contract zegt niets over die volgorde. Bij
     `versions = [1, 2]` krijgt versie 1 het label "nieuwste" en opent een klik de actuele versie. Niet
     vastgesteld of de echte SuperCloud de nieuwste eerst levert. Voorstel: neem de volgorde op in het
     contract, of bepaal de actuele versie expliciet. Uit de review van #826 (GPT-6.1-Sol, xhigh, op
     `80490a19d`, VERVOLG). — S

915. **VERVOLG: `icon-orange.spec.ts` start de app twee keer per test.** `tests/browser/icon-orange.spec.ts:23`
     laadt `/` opnieuw (vroeger `/?icons=b2`), nadat de fixture (`tests/browser/fixtures/ops.ts:234`) al `/` opende;
     sinds B2 standaard is daar geen reden meer voor. Dat zijn vijf
     extra appstarts voor vijf tests, zonder aangetoonde fout. Voorstel: geef de fixture een start-URL, standaard
     `/`; dan vallen acht herhaalde opstartregels uit deze spec weg. Uit de review van #852 (GPT-6.1-Sol, xhigh,
     op `321cb166a`, VERVOLG). — B
930. **VERVOLG: de dev-server vertrouwt elk symlinkdoel in `node_modules`.** `vite.config.ts:35`. De allow-lijst kijkt
     alleen of een ingang een symlink is. Een link naar `/` of naar een thuismap zet die hele map open via `/@fs/`
     (gemeten: een bestand buiten de repo gaf 200, eerder 403). Via `/node_modules/<link>/...` kon dat al eerder, dus het
     is geen nieuw lek, maar het blijft voor iedereen die de dev-server bereikt. Voorstel: alleen de echte paden van
     de drie letterpakketten toevoegen (Inter, Space Grotesk, JetBrains Mono); dan kan de helper `linkedPackageRoots()`
     weg. Uit de review van #853 (GPT-6.1-Sol, xhigh, op `b597182af`, VERVOLG). — B
931. **VERVOLG: een gelinkt pakket binnen een gewone scopemap wordt gemist.** `vite.config.ts:37`. De scan kijkt alleen
     naar directe ingangen van `node_modules`. Is `@fontsource` een gewone map met `inter` als link, dan blijft het
     letterbestand 403. Een link van de hele `@fontsource`-map (zoals op aia) werkt wel. Voorstel: de concrete
     pakketmappen resolven, zoals bij 930. Uit de review van #853 (GPT-6.1-Sol, xhigh, op `b597182af`, VERVOLG). — B
950. **VERVOLG: drie knopgroepen die op een keuze lijken, worden regular.** Sinds #850 zijn gewone `.btn`-knoppen 400.
     Sol noemt drie groepen die ook 400 worden: de datumvolgorde in `ProgressImportDialog.tsx:417` en `:420`,
     "Bedrijfswaarden gebruiken" en "Bestandswaarden overnemen" in `LibraryLinkDialog.tsx:139` en `:140`, en de talen
     onder "Lees in" in `HelpPanel.tsx:474`. Ze werken nog hetzelfde. Bewust zo gelaten: elke knop voert meteen een
     actie uit en heeft geen blijvende gekozen stand (geen `aria-pressed`), dus het zijn gewone acties. De bronkeuzes
     met een gekozen stand houden wel 600. Wil een planner ze toch vet, dan volstaat `fontWeight: 600` zoals bij de
     bronkeuzes. Uit de review van #850 (GPT-6.1-Sol, xhigh, op `d40a68caa`, VERVOLG). — B

879. **VERVOLG: de hook die de map van een bronbestand bewaakt, wordt niet getest.**
     `tests/planning/check-external-source-watch.ts` test alleen de pure functies in
     `src/engine/externalSourceWatch.ts` (`parentDir`, `externalSourceWatchTargets`, `watchEventTouchesSource`).
     De hook `src/hooks/useExternalSourceWatch.ts` zelf heeft geen test: met een lege hook blijven alle 15 controles
     groen. Niet gedekt zijn dus: één `watch` per map, opnieuw bewaken als de set bronbestanden verandert, stoppen
     bij het sluiten, een melding over een bronbestand die `checkExternalSources` start, en een leesmelding
     (`access`) die niets doet. Voorstel: een test met een nep-`watch` voor `@tauri-apps/plugin-fs`, en de echte
     controle in de desktop-app (punt 883). Uit de review van #812 (GPT-6.1-Sol, xhigh, op `526207f85`,
     VERVOLG). — B
883. **VERVOLG: de bewaking van de bronmap is niet getest in de echte desktop-app.**
     #812 zet de feature `watch` van `tauri-plugin-fs` aan (`src-tauri/Cargo.toml`) en bewaakt de map van elk
     bronbestand (`src/hooks/useExternalSourceWatch.ts`). De toestemming is er: `fs:allow-home-read-recursive`
     geeft `read-all`, met `watch` en `unwatch`, binnen de thuismap. Getest zijn alleen de pure functies
     (`check-external-source-watch.ts`) en de CI-build van de app. De CI bewaart geen build, en op aia staat geen
     desktop-app van OPS. Een build op aia is zwaar werk; daarvoor is toestemming van Ethan nodig, en tot zijn
     besluit over de SSD van aia (14 november 2026) draait daar geen zwaar werk (Trias, 7 november). Plan voor
     daarna: 1. één debug-build met `flock /tmp/ops-zwaar.lock nice -n 19 cargo build` in `src-tauri/`, met een
     bestaande debug-target om crates te hergebruiken; geen release-build, geen installers. 2. De app op display
     :0, met devUrl naar een dev-server van de branch via `ops-devserver`. 3. Een plan openen via `?open=` met een
     koppeling naar een bronbestand onder `$HOME`, dat bestand wijzigen zonder het venster te wisselen, en binnen
     enkele seconden de balk verwachten; bewijs met `xwd` vóór en na. Trias legt het aan Ethan voor. — S

1500. **VERVOLG: Playwright doet na de begrensde APT-bronkeuze nog een eigen update.**
      `.github/workflows/ci.yml` roept eerst `scripts/ci-apt-update.sh` aan en daarna
      `playwright install --with-deps`. Playwright 1.62.1 voert zelf `apt-get update` uit
      (`packages/playwright-core/src/server/registry/dependencies.ts`), buiten de timeout,
      `--error-on=any` en terugval van ons script. Valt de gekozen bron tussen beide updates uit,
      dan kan de browserinstallatie alsnog hangen of oude indexen gebruiken. Onderzoek een
      gezamenlijke begrensde route zonder een onderbroken pakketinstallatie te herhalen.
      Terra-review op 384150c28: [BEVESTIGD] VERVOLG; upstream broncode apart gecontroleerd. — B
1501. **VERVOLG: APT-timeouttest simuleert exit 124, geen echt beëindigd proces.**
      `tests/dev-server/ci-apt-update.test.mjs` bewijst de terugval na exit 124 en de
      timeout-argumenten, maar vervangt `timeout` door een fixture. De workflowtest controleert
      de koppeling en volgorde, geen echte Playwright-installatie. Voor procesbewijs is een
      gerichte controle met echte `timeout` en een gecontroleerd hangend testproces nodig.
      Terra-review op 384150c28: [BEVESTIGD] VERVOLG. — B
1620. **VERVOLG: Dissolve in lint, rechtsklikmenu en instelling is niet in de browser getest.**
      `tests/planning/check-dissolve-tasks.ts` controleert lint en menu grotendeels met reguliere
      expressies op de broncode en roept `contextMenuBulk.dissolve` rechtstreeks aan. Een echte klik
      op de lintknop en op *Dissolve (keten behouden)*, de uitgeschakelde knop zonder selectie en het
      bewaren en herladen van *Dissolve bij een samenvattingstaak* zijn niet getest. Voorstel: stappen
      toevoegen aan een bestaande browserroute voor verwijderen en ongedaan maken. Sol-review #937
      ronde 1 op 017ab4afd: [BEVESTIGD] VERVOLG. — B
1690. **VERVOLG: geen test voert een echte Windows-update met een gedeflate `.nsis.zip` uit.**
      `tests/planning/check-updater-zip.ts` leest alleen `src-tauri/Cargo.toml` en `Cargo.lock`, en de drie
      platformbuilds in `ci.yml` bouwen met `--no-bundle`. Een groene CI bewijst dus niet dat de updater een
      Deflate-zip met onze zip-features uitpakt (de fout "Compression method not supported" zou pas bij de
      gebruiker verschijnen). Voor bewijs is een gerichte Windows-proef nodig die een kleine Deflate-zip met
      dezelfde Cargo-features uitpakt. Sol-review op 2fe63a9e4 (PR #944): [BEVESTIGD] VERVOLG. — B
1691. **VERVOLG: het commentaar bij de directe zip-regel zegt dat `deflate-flate2` de backend `miniz_oxide` forceert.**
      `src-tauri/Cargo.toml:16-21`: de feature zet alleen `_deflate-any` en de optionele `flate2` aan (zip zet
      daarbij `default-features = false`, in zip 4.6.1 en 9.5.1). Dat `miniz_oxide` actief is komt doordat
      `flate2/rust_backend` via andere dependencies binnenkomt. Pas de toelichting aan. Sol-review op
      2fe63a9e4 (PR #944): [BEVESTIGD] VERVOLG. — B
1753. **VERVOLG (#804, proeven): een check die op een belofte blijft wachten, eindigt stil met exit 0.**
     Gezien bij 1131 stap 4: in `check-file-ifc-bytes.ts` wachtte een proef op een belofte die nooit afliep; Node
     stopte omdat er niets meer te doen was, zonder fout, en `run.sh` gaf "EINDOORDEEL planningssuite: GROEN (exit 0)"
     terwijl de proeven erna niet draaiden en er al een `XX`-regel stond. Die check heeft nu een `exit`-bewaking (niet
     afgerond is rood). Andere `check-*.ts` met `main().catch(...)` of top-level `await` hebben die bewaking niet; of er
     nu een stil afbrekende check is, is niet nagegaan. Richting: één bewaking in de harness (`run.sh` of de bundel van
     een check) die eist dat het script zijn einde haalde, in plaats van per check. — B (voor die ene check), S (rest)

1710. **VERVOLG: de zoekroute over alle zichtbare teksten slaat het blok Experimenteel over.**
      `assertVisibleTextsFindTheirSetting` in `tests/browser/settings-tabs.spec.ts` draait vóór het
      ontgrendelen en leest alleen knoppen en labels. De zoekteksten van Experimenteel (uitleg per
      schakelaar, knop Verbergen) zijn daardoor niet bewaakt. Richting: na het bestaande ontgrendelen
      zoeken op "Verbergen" en de uitleg van de twee schakelaars. Het zoeken zelf werkt (met de hand
      nagelopen in nl en en). Sol-review ronde 4 van #942: [BEVESTIGD] VERVOLG. — B
1711. **`settings-tabs.spec.ts` overschrijft bij elke run gecommit schermbewijs.** De stap voor
      Duurweergave schrijft `artifacts/uren-f4a/duurweergave-ops-{light,dark}.png` zodra de rij in
      de dialoog staat (`tests/browser/settings-tabs.spec.ts`, regel met `durationRow.screenshot`).
      Schermbewijs in `artifacts/` hoort na de merge niet meer te veranderen, dus elke lokale run laat
      twee gewijzigde PNG's achter. Richting: naar `test-results/` schrijven, of alleen met een
      omgevingsvariabele naar `artifacts/`. Gezien tijdens #942 (bestond al eerder). — B
1713. **VERVOLG: commentaar bij de Backstage-stap in `settings-tabs.spec.ts` noemt de oorzaak te
      stellig.** Er staat dat de test in CI Ctrl+F drukte vóór het paneel geladen was ("geen
      gebruikersgeval"). Dat is afgeleid, niet uit een trace bewezen. Richting: alleen beschrijven wat
      de stap doet (wachten tot het paneel zichtbaar is, focus op de navigatie controleren). Sol-review
      ronde 5 van #942: [BEVESTIGD] VERVOLG. — B
1714. **VERVOLG: het pijltje in het pictogram van de pil wijst bij een rechts-naar-links-taal naar
      links.** `.sv-chrome-chevron` in `src/components/settings/settingVisuals.css` gebruikt
      `border-inline-end` met een vaste `rotate(45deg)`; in RTL wordt dat de linkerrand en kantelt het
      pijltje. Een pijltje omlaag hoort zijn richting te houden. Richting: `border-right` in plaats van
      `border-inline-end`. Sol-review ronde 8 van #942: [BEVESTIGD] VERVOLG. — B
1839. **VERVOLG: de test "lange planning: inklappen en verwijderen houden de selectie op haar plek" zit op de
      tijdgrens.** `tests/browser/task-grid-selection-keep.spec.ts:184` duurde lokaal op aia09-mp50 60,0 s
      (groen), bij een testgrens van 60 s. In de handmatige browserrun 44319088585 op
      `feat/804-werksoort-ongebruikt-naam` (deel 4 van 4) liep hij uit op die grens, in `isInGrid`
      (`locator.boundingBox`) via `scrollUntilVisible`. De branch raakt het raster niet en sinds de laatste
      groene browserrun op main is aan die spec en het raster niets veranderd. Richting: de route
      inkorten of de grens voor deze ene test ruimer zetten. Gezien bij #804 keuze 7 (werksoort ongebruikt). — B
1840. **VERVOLG: de IFC-mergecontrole heeft een eigen kopie van de regel "welke werksoorten gaan mee".**
      `src/services/ifc/foreign/lossCheck.ts` (rond regel 1924) berekent de door taken gebruikte definities zelf, met
      een eigen set en filter, en vergelijkt ze daarna met de uitgevoerde definities. De schrijver en `sameIFCSource`
      gebruiken sinds #1007 één functie, `savedCustomTaskTypes` (`customTaskTypeRules.ts`). Wijzigt die regel later,
      dan kan de mergecontrole om de verkeerde reden weigeren. Nu geven beide dezelfde selectie. Richting: de lokale
      set en filter vervangen door één aanroep van `savedCustomTaskTypes`, met de bestaande terugval naar een lege
      catalogus. Sol-review ronde 2 van #1007: [BEVESTIGD] VERVOLG. — B
1848. **Een lokale run van `settings-tabs.spec.ts` overschrijft twee bewaarde schermafbeeldingen.** De spec schrijft
      bij elke run `artifacts/uren-f4a/duurweergave-ops-{light,dark}.png` (`tests/browser/settings-tabs.spec.ts:74`); die
      staan in git, dus na een lokale run staan ze als gewijzigd in `git status` en kan een blinde commit ze meenemen.
      `gantt-hour-drag.spec.ts:187` doet hetzelfde met `artifacts/uren-f4a/tijdkop-*.png`. Richting: naar `qa/` of
      `test-results/` schrijven, of alleen met een expliciete omgevingsvariabele. Gezien bij #804 stap 4 (opslagworker):
      na `node scripts/run-browser-tests.mjs tests/browser/settings-tabs.spec.ts` waren beide bestanden gewijzigd. — B
1892. **VERVOLG (#1016, opslagworker): de terugvalproef laat de verwijderde encode-decodeomweg nog toe.** De terugval
      roept `computeIfcOutputHere` rechtstreeks aan (`ifcSaveWorker.ts`), maar de vergelijking in
      `tests/planning/check-save-worker.ts` accepteert writeruitvoer met en zonder `bytes`, dus ook de oude omweg zou
      slagen; het terugvalblok gebruikt bovendien twee geldige opdrachten, en de foutproef loopt via een werkende
      worker. Richting: één assert op afwezige writerbytes bij terugval en één mislukte opdracht in datzelfde blok,
      zodat de directe terugval en de foutsoort vastliggen. Sol-review ronde 2 van #1016: [BEVESTIGD] VERVOLG. — B
1894. **VERVOLG (#1020, opslagworker): sluiten ziet een lopende IFC-export pas zodra die in de schrijfrij staat.**
      *Exporteren → IFC* rekent zijn uitvoer (met een gebouwmodel in de opslagworker) vóór `runProjectFileWrite`, zoals
      op main, en telt niet mee in `trackSave`. Sluit de planner tijdens dat rekenen het tabblad, dan geeft
      `waitForSavesBeforeClose()` meteen `null` en komt de gewone sluitvraag; de versheidscontrole
      (`refuseChangedExport`) laat de export daarna veilig stoppen. Geen verlies van planningsdata of vastloper
      vastgesteld. Richting: deze IFC-route vanaf het voorbereiden in dezelfde schrijfrij laten lopen en de doelcontrole
      vlak vóór I/O behouden; één bestaande wachtrij, geen tweede mechanisme voor sluiten. Sol-review ronde 1 van #1020:
      [BEVESTIGD] VERVOLG. Sinds #804 stap 6 (#1027) geldt het ook tijdens het rekenen van een gewone IFC-export: die
      rekent nu in de opslagworker, en typen tijdens dat rekenen laat de export weigeren met
      `ifcExportChangedWhileWaiting` (besluit Trias: zo laten; review van #1027, punt 6). — B
1895. **Een ander project via `api.data.loadProject` erft de IFC-bron van het vorige project.** `loadExtensionProject`
      laadt een ander project-id via `loadState`; `applyLoadedProject` geeft het zonder eigen bron dezelfde
      `ifcSource` en hetzelfde `foreignSourceMark` als het document had (`inheritsTarget`), en daarna wist
      `loadExtensionProject` alleen het opslagdoel. Het nieuwe project draagt dus het gebouwmodel van het vorige; een
      latere *Opslaan als* zou de planning van het nieuwe project in dat model zetten. Dat het de bron erft, legt
      `check-ifc-document-save.ts` vast (fixronde 1 van #1020); wat de merge er daarna van maakt, is niet beproefd. Ook
      op main. Richting: bij een ander project-id de bron en het kenmerk niet erven, of de eigenaar laten kiezen of een
      extensie een gebouwmodel mag overnemen. Gezien in de review van #1020 (Sol, ronde 1). — S

1899. **VERVOLG (browser, Chromium): de opslaankiezer maakt een bestaand doel al leeg bij het kiezen, vóór de doelcontrole en vóór elke late controle van de app.**
      `showSaveFilePicker()` kapt een gekozen bestaand bestand af voordat de handle terugkomt (Chromium
      `CreateAndTruncateFile`, volgens de review van #1027; niet zelf in een echte browser gemeten). Een weigering
      daarna kan het oude bestand niet meer terugbrengen; dat gold al op main:
      1. de inhoudscontrole van `refuseTarget` (met de flag aan) leest het lege bestand: `scanForeignTargetBlob` geeft
         `not-ifc` en `targetRefusal` weigert niet (gemeten). Een gebouwmodel dat daar stond, is dan al weg;
      2. een weigering op identiteit (de bron van een ander open document via `isSameEntry`, of `refuseChangedExport`
         bij een export) geeft `null` terug en laat het bestand op 0 bytes staan (uit de code; niet in een browser
         geprobeerd). Alleen een tabbladwissel is sinds #1097 (knownbug 1903) geen weigering meer: dan krijgt het
         bestand de bytes van het geëxporteerde document (met een nagebootste handle, `check-ifc-document-save.ts`).
      Sinds fixronde 1 van #1027 (besluit Trias) krijgt een handle uit de kiezer geen late controle vóór `close()`
      (`saveDataDialogWeb`; sinds #1097 met één uitzondering: een IFC-export waarvan het document bij de geslaagde
      doelcontrole niet vooraan stond, krijgt vlak vóór `close()` de inhoudscontrole, welk tabblad dan ook vooraan
      staat; verandert het document vóór `close()`, dan breekt de export af en blijven 0 bytes staan): de opslag maakt
      het gevraagde bestand af, en bij een intussen vervangen inhoud legt alleen
      de commit niets vast (geen pad, bron, *Opgeslagen* of Recent); een export meldt dan geen succes. Ctrl+S en
      Automatisch opslaan op een bestaande handle houden de late controle, want daar bewaart de browser de oude bytes
      tot `close()`. Richting van de reviewer: "Kies bestaande doelen via een handeling die de oude bytes bewaart,
      bijvoorbeeld een bestaande handle of een bestandskeuze vanuit een gekozen map." Dat verandert wat de planner ziet:
      een keuze voor de eigenaar. — B (scan), S (afkappen door de kiezer)

1958. **VERVOLG (browser, bestaand op main): een IFC-export waarbij het document bij de doelcontrole vooraan staat, schrijft een wijziging tijdens de write niet en meldt toch succes.**
      Exporteer naar een bestand uit de opslaankiezer van de browser terwijl het document bij de doelcontrole na de
      kiezer vooraan staat, en verander de planning tussen die doelcontrole en `close()` (bijvoorbeeld een taak bewerken
      terwijl de browser schrijft, ook als de planner daarna pas naar een ander tabblad gaat). De export plaatst dan de
      planning van vóór de wijziging, meldt succes en zet het bestand in Recent; de wijziging staat niet in het bestand. Gezien met de proef van de reviewer van #1097 (Sol, ronde 1) en vastgelegd in
      de proef "knownbug 1903: browserexport IFC naar een handle, zonder wissel A bewerkt tijdens de write, plaatst de
      oude bytes zoals main (knownbug 1958)" (`check-ifc-document-save.ts`). Bewust niet veranderd in #1097 (besluit
      technisch beslisser, 21 november 2026): het gekozen bestand is in de browser al leeg (1899), dus een weigering
      ruilt een export met een paar seconden oud werk in voor een leeg bestand, en de oude inhoud van het doel is in
      beide gevallen al weg. Stond het document bij de doelcontrole niet vooraan (de planner wisselde al vóór die
      controle), dan krijgt de export wel een late controle vlak vóór `close()` en breekt hij in dit geval af (keuze
      (b), #1097). Ook met de flag uit. Vastgelegd voor beide exports, ook met een wissel ná de doelcontrole. Het geldt
      ook na heen en terug wisselen vóór de doelcontrole: bepalend is alleen waar het document bij die controle staat
      (proef van de reviewer van #1097, ronde 3). — B (proef)

2020. **VERVOLG (tekst, review van #1097 ronde 3): twee commentaren beschrijven de late browsercontrole van een IFC-export te ruim.**
      De inleiding van de browserproeven in `tests/planning/check-ifc-document-save.ts` (rond regel 3047) en het
      commentaar bij `writeThroughHandle` in `src/services/fileAccess/webBackend.ts` (rond regel 333) zeggen "na de
      kiezer" of "na een tabbladwissel". De exacte voorwaarde is: het geëxporteerde document stond bij de geslaagde
      doelcontrole niet vooraan (`exportTargetChecks` in `fileSlice.ts`); dan loopt de inhoudscontrole vlak vóór
      `close()`. De regels in `.claude/rules/tauri-ifc.md`, 1899 en 1958 zeggen het al precies. Alleen tekst; het
      gedrag klopt. — B

1904. **VERVOLG (#804 stap 8, gemeten noch gebouwd): een ronde van Automatisch opslaan bij een gewoon document wijkt niet.**
      Stap 8 laat alleen de ronde van een document met een gebouwmodel wijken voor Ctrl+S, Opslaan als, een export, het
      sluiten van een tabblad en de laatste fase van afsluiten (`runYieldingProjectFileWrite` in `writeCoordinator.ts`;
      besluit technisch beslisser 19 november 2026: "Zolang een ronde van een gebouwmodel nog rekent"). Een gewone ronde
      houdt de schrijfrij vast tot ze klaar is; de handmatige actie wacht dan op haar (proef `review wachtrij` in
      `check-ifc-document-save.ts`). Bij gewone plannen is die wachttijd niet gemeten (starttimeout van de worker 10 s,
      rekentimeout 60 s). Was het tweede deel van de oude 1900; het eerste deel (de voorrang bij een gebouwmodel) is met
      stap 8 opgelost. Richting, als een meting het nodig maakt: de gewone ronde ook via `runYieldingProjectFileWrite`,
      met de grens vóór `saveToRefWithoutPrompt`. — S

1906. **VERVOLG (review #1033): wijken kan herstelmetadata achterlaten, alleen na een schrijffout tijdens het
      opruimen.** "De gedeelde grens `stopBeforeWrite`, na het vastleggen van herstel en vóór de eerste schrijfactie in
      de projectmap of op de handle, is de juiste plek. Met werkende opslag bleef Ctrl+S buiten de rij tot de lopende
      herstelhandeling en het opruimen klaar waren. Toen zagen beide proeven de originele bestandshash, een gewijzigd
      document en nul hulpbestanden, herstelrecords of komende versies. Alleen Ctrl+S schreef daarna. Bij één geweigerde
      desktopverwijdering bleef na wijken één record staan, zonder projectwrite of hulpbestand. De export werd
      geannuleerd en de volgende modelronde zette AutoSave stil op het eigen achtergebleven record, terwijl de
      verwijderfout al voorbij was. Bij één geweigerde browserwrite tijdens opruimen bleef `pendingSha256` in het
      manifest staan tot een volgende geslaagde flush. Daarmee faalt de expliciete eis dat een geweken ronde haar
      herstelmetadata opruimt. Geef mislukte opruiming een eigen uitkomst in de bestaande vervanging en laat een
      herstelpoging het onderscheid bewaren tussen een bewust afgebroken ronde zonder projectwrite en een werkelijk
      onderbroken vervanging." (`ownFileReplace.ts`, `recoveryPendingSource.ts`.) Besluit technisch beslisser: VERVOLG,
      het treedt alleen op na een schrijffout tijdens het opruimen. — B (proef van de reviewer)

1923. **VERVOLG (review #1033): ook een desktopopenactie en `planner_export_ifc` laten een ronde van Automatisch opslaan
      wijken.** Een desktopopenactie breekt de ronde af via het bestaande wachten op de rij (`readOpenedTauriPath` →
      `whenProjectFileWritesIdle`); `planner_export_ifc` doet dat bij toegang tot de rij, na zijn eigen voorbereiding.
      De afgebroken ronde komt na de volgende rust terug; er gaat niets verloren. Het besluit noemt alleen Ctrl+S,
      Opslaan als, een export, een tabblad sluiten en afsluiten. Richting: maak de voorrang een expliciete keuze van de
      aanroeper als hij alleen voor bepaalde acties bedoeld is. — B

1924. **VERVOLG (review #1033): een tweede stop van Automatisch opslaan kan stil zijn.** De melding bij een stop komt één
      keer per document per sessie (`targetNotified` in `fileAutoSave.ts`). Een geslaagde handmatige opslag heft de stop
      op (een nieuwe bron), maar de registratie van de melding blijft. Stopt Automatisch opslaan later opnieuw, ook om een
      andere reden, dan ziet de planner geen melding. Richting: koppel de melding aan de actieve weigering als opnieuw
      melden na herstel gewenst is. — B

1925. **VERVOLG (review #1033, opruimen): een document zonder schrijftoestemming houdt de wekker van een gebouwmodel elke
      seconde wakker.** Fixronde 1 liet de wekker alleen documenten tellen die meedoen (Automatisch opslaan aan, geen
      stop, geen schemavraag; `nextModelRoundAt` in `fileAutoSave.ts`, proef `wekkers` in `check-ifc-document-save.ts`).
      Eén geval blijft: een handle zonder schrijftoestemming in de browser. De ronde slaat dat document over vóór ze
      begint (`canWrite`), dus het ritme blijft "aan de beurt" en de wekker gaat elke seconde af, zonder iets te doen.
      Richting: na een overgeslagen kandidaat de rust opnieuw laten beginnen. — S

1927. **VERVOLG (review #1033): Automatisch opslaan uitzetten stopt een rekenende ronde niet.** "Ik zette Automatisch
      opslaan uit vóór de worker antwoordde. De ronde schreef alsnog het bestand en maakte het document schoon. De
      schakelaar telt alleen bij kandidaatselectie. Laat de modelronde bij uitschakelen hetzelfde stopsignaal gebruiken
      als bij handmatige voorrang en houd de afgesproken plaatsingsgrens aan." (`TitleBar.tsx`, `fileAutoSave.ts`.)
      Besluit technisch beslisser: zeldzaam, en er gaat geen data verloren (de ronde schrijft wat er is). — B (proef van
      de reviewer)

1928. **Waarneming (review #1033, desktopapp, één keer): bij onafgebroken doorwerken schreef Automatisch opslaan pas
      325,9 s na de eerste wijziging.** Een vastgelegde wijziging elke 25,3 s (de eerste op 16,3 s na de start, de
      twaalfde op 294,3 s, de dertiende op 319,6 s); het bestand werd op 342,2 s geschreven. Twee andere runs (een
      wijziging elke 23 s, en elke 10 s) schreven op 301 s na de eerste wijziging. In de afwijkende run opende het
      invoerscript de cel ongeveer een seconde vóór elke vastlegging. Vermoeden, niet nagegaan: de ronde begon op de
      grens van 5 minuten (316,3 s) en eindigde ongeveer 2,6 s later zonder te schrijven (bijvoorbeeld omdat de inhoud
      tijdens de ronde veranderde); de ondergrens van tien keer de rondeduur zette de volgende dan op 316,3 + 26 = 342,3 s.
      Dat klopt met de gemeten 342,2 s. Waarom die ronde niet schreef, is niet gevonden.
      Aanvulling uit de tweede review van #1033 (reviewer, letterlijk): "Knownbug 1928 heeft een reproduceerbaar
      mechanisme, met onbekende oorzaak in de oorspronkelijke run. Een modelronde begon bij 300 s. Na een opgewekte
      workerfout op 302,6 s had ze niets geschreven en kwam de volgende ronde pas op 326 s aan de beurt. `roundEnded`
      telt ook rondes zonder write mee voor de factor tien. De fout gaf in mijn proef een melding. Gewoon typen met
      behoud van de documentinhoudsidentiteit laat een al rekenende ronde haar momentopname opslaan. De historische
      325,9 s volgt dus niet uit het openen van de cel alleen. Om die run te verklaren zijn het start- en eindmoment en
      de uitkomst van de eerste ronde nodig." (`fileAutoSave.ts`, `roundEnded` in `modelAutoSaveRhythm.ts`.) — S

1929. **VERVOLG (review #1033): met een afhankelijk project beoordeelt Automatisch opslaan het anker op de hoofdthread,
      bij elke beurt opnieuw.** "Met een gevonden afhankelijk project schrijft, leest en berekent AutoSave eerst de
      planning op de hoofdthread, onder het schrijfslot. Een te krap anker kan dat bij elke volgende beurt laten
      herhalen, ook met dezelfde invoer. De kosten voor een normale grote planning zijn hier niet gemeten. Hergebruik de
      beoordeling zolang de planningsinvoer en het zoekresultaat gelijk blijven." (`fileAutoSave.ts`,
      `tightAnchorsIfSaved` in `dependentCandidates.ts`.) — B

1931. **VERVOLG (review #1033): de ondergrens na één geweken ronde verlengt het uitstel.** "Een ronde die op 32 s begint
      en op 40 s wijkt, krijgt op zijn vroegst op 112 s weer een beurt. Alleen de dertig seconden rust zouden uitkomen
      op 70 s. Dit volgt uit de bestaande factor tien over alle rondes. Op zichzelf is die extra wachttijd een vervolg
      bij de bekende spanning tussen de tijdgrenzen. Voor 1930 volstaat schrappen van de ondergrens voor geweken rondes
      niet. De volgende gewone schrijfactie kan de modelronde nog steeds weer afbreken." (`roundEnded` in
      `modelAutoSaveRhythm.ts`.) Sinds fixronde 3 wijkt een ronde alleen nog voor een handmatige actie (Ctrl+S, Opslaan
      als, een export, een tabblad of de app sluiten), niet meer voor een gewone tik; de verlenging geldt dan na zo'n
      actie. Hoorde bij 1922; dat punt is weg: de eigenaar koos op 21 november 2026 dat de rem (opslaan hoogstens een
      tiende van de tijd) vóór de grens van 5 minuten gaat, zoals gebouwd. — B (proef van de reviewer)

1937. **VERVOLG (review #1033, ronde 4): een gewone tik die nog wacht, gaat vóór Ctrl+S.** "De modelworker begon op 32
      s, de gewone tik kwam op 40 s in de rij, en Ctrl+S op een ander tabblad liet de modelworker op 43 s meteen wijken.
      De gewone tik begon toen pas te rekenen en hield Ctrl+S tot 45 s tegen. Op main en met de vlag uit was dezelfde
      gewone tik al klaar toen ik Ctrl+S aanriep. Die schreef daar op 43 s. De twee seconden rekentijd zijn nagebootst.
      Dit is een verschuiving van punt 3 uit ronde 3 en zit in de structuur. `runProjectFileWrite` breekt het modelwerk
      af, waarna de volgorde van aankomst de nog wachtende gewone tik voorlaat. Ook main wacht als een gewone write al
      loopt (knownbug 1904). Geef de handmatige actie als volgende de beurt vóór wachtend timerwerk. Laat een al
      begonnen gewone write of plaatsing veilig aflopen." (`writeCoordinator.ts`.) Besluit technisch beslisser: VERVOLG,
      er gaat niets verloren en het is een zeldzame volgorde; verdwijnt met 1939. — B (proef van de reviewer)

1938. **VERVOLG (review #1033, ronde 4): doortypen kan de gewone tik achter een tweede modelronde zetten.** "Twee
      gewijzigde modellen kwamen op 30 s aan de beurt. De eerste modelronde liep tot 49 s. Ik bewerkte intussen de
      gewone planning vóór en na haar tik van 40 s. Toen die tik op 49 s aan de beurt kwam, wees de bronvergelijking de
      kandidaat van 40 s terecht af. De herkeuze ging achter het tweede model, dat ook 19 s rekende. Het gewone bestand
      schreef pas op 68 s, 28 s na de eerste verschuldigde tik. Dit is een verschuiving van punt 2 uit ronde 3 en zit in
      de structuur. De rij bewaart een oude kandidaat. Zodra die afvalt, is ook zijn plaats weg. Bewaar één aangevraagde
      gewone beurt en lees daarbinnen de actuele kandidaat en bestemming. Zo kan verder typen haar plaats niet kosten."
      (`fileAutoSave.ts`, `actualAutoSave.ts`.) Besluit technisch beslisser: VERVOLG, er gaat niets verloren en het is
      een zeldzame volgorde; verdwijnt met 1939. — B (proef van de reviewer)

1939. **VERVOLG (review #1033, ronde 4): toelating en voorrang van timerwerk in de coördinator, één samengevouwen gewone
      aanvraag.** Structuuradvies van de reviewer: "`writeCoordinator.ts` is de enige toewijzer van schrijfbeurten.
      `fileAutoSave.ts` beslist echter met `isManualProjectFileWriteQueued()` op twee plekken welke tik niet eens om een
      beurt vraagt. `fileAutoSaveTimers.ts` zet alleen de wekkers. `fileSlice.ts` meldt een export vóór het rekenen aan
      en wacht zo nodig op de lopende plaatsing. Laat de coördinator ook de toelating en voorrang van timerwerk bepalen.
      Dan kunnen de twee voorrangstoetsen in de kandidatenlijsten weg. Eén rij met beurttypen, één samengevouwen gewone
      aanvraag en één lopende plaatsingsbelofte volstaan." Hiermee verdwijnen 1937 en 1938. Regel van de technisch
      beslisser: **bouwen vóór de featureflag `ifcForeignContent` standaard aan gaat.**
      Stand 21 november 2026: gebouwd in PR #1093 en na drie reviewrondes geparkeerd (besluit technisch beslisser); de
      branch `feat/804-coordinator-toelating` blijft staan. Elk blokkerend punt kwam uit een wijziging in wanneer of in
      welke volgorde een gewone automatische opslag schrijft ten opzichte van main, eerst voor 1937 en daarna voor 1938.
      Main kiest de kandidaat bij de tik, vraagt de schrijftoestemming en zet dan pas de write in de rij, op aankomst.
      Wijkt de app daarvan af, dan verandert welke versie wint of welk tabblad als opgeslagen geldt zodra twee tabbladen
      hetzelfde bestand als doel hebben (1893, 1957) of een schrijftoestemming uitstaat. 1937 en 1938 zijn wachttijd,
      geen verlies; het besluit: "Wachttijd tegen stil verlies wint verlies." Volgorde: eerst 1893 en 1957, daarna dit
      punt opnieuw. Uitgangspunt is dan de regel van fixronde 1 van #1093 (een write die al om de rij vroeg houdt zijn
      plek; een handmatige actie gaat alleen voor op wat nog niet begon; geen vastgehouden rij tijdens de
      schrijftoestemming), met de proeven van alle drie de rondes als bewaking. Of die regel dan houdt, is niet
      bewezen. — S

2254. **VERVOLG (#804 fase 2, PR 11, testdubbel): de IndexedDB-dubbel draait een afgebroken transactie niet terug.**
     In `tests/planning/fakeRecoveryIndexedDb.ts` past `put` een record meteen toe, en `abort` roept alleen `onabort`
     aan. Een echte IndexedDB schrijft bij een fout in dezelfde transactie niets. Faalt in de dubbel de manifestschrijf
     ná de snapshotrecords, dan staan die records er toch: een gemengde toestand die in de browser niet kan bestaan. Een
     browserproef met een schrijffout halverwege een ronde kan daardoor onterecht rood worden (een toestand die A nooit
     maakt), of groen terwijl ze alleen laat zien dat de leestoets die gemengde toestand afwijst, niet dat de opslag
     klopt. `check-recovery-identiteit-reeksen.ts` bootst het terugdraaien zelf na (een kopie van de opslag bij het begin
     van elke schrijftransactie); deel 9 van `check-recovery-gedeelde-globalids.ts` laat de fout afgaan bij de eerste
     put, vóór er iets veranderd is. Fouten die alleen bij echte asynchrone verzoeken, commit of herstart zichtbaar
     worden, dekt de dubbel niet. — B

2388. **De drie IFCX-controles van `ifcx.yml` vangen elk een deel van de fouten (F3-6).** Controle 1 (de validator van
      IFC5-development, `scripts/ifcx/ifc5-controle.mjs validator`) toetst alleen attribuutwaarden tegen hun schema: een
      pad met een `/` keurt ze goed. Controle 2 (de compositie, `… compositie`) draait zonder schemacontrole, zodat
      haar rood alleen over de compositie gaat: een ontbrekend schema of een verkeerde waarde keurt ze goed. Controle 3
      (`ifcx-project` van ifcx-explorer, `scripts/ifcx/ifcx-project-controle`) toetst de vorm van een pad niet, alleen
      dat het niet leeg is (`graph.rs`): `kapot-pad.ifcx` faalt daar alleen omdat een verwijzing nu naar een pad wijst
      dat niet bestaat (`MISSING_REFERENCE`). Een pad dat samen met al zijn verwijzingen een `/` krijgt, vangt dus
      alleen controle 2. ifcx-project meldt een ontbrekend schema alleen (`UNKNOWN_ATTRIBUTE`); daarom eist controle 3
      nul meldingen. De workflow biedt elke controle de kapotte bestanden uit `scripts/ifcx/kapot.mjs` aan die ze moet
      afkeuren. Controle 1 en 2 gedraaid op aia09-mp50; controle 3 alleen in de code gelezen en nagespeeld, nog niet
      gebouwd. — S

2802. **De releaseverificatie volgt het contract van een oudere updater dan de app gebruikt.** `docs/release-verificatie.md`
      en de bronregel van `scripts/verify-release.mjs` noemen tauri-plugin-updater 2.10.1 en minisign-verify 0.2.5;
      `src-tauri/Cargo.lock` heeft 2.14.1 en 0.3.0. Gezien in `Cargo.lock`; of de controles nog precies passen bij de
      nieuwe versies is niet nagegaan. — S

2810. **De vergelijking `perf-ifc-nesting.yml` wordt rood op elke PR die alleen haar testbestanden raakt.** De workflow
     start op een wijziging in `check-ifc-nesting-index.ts`, `ifcNestingFixture.ts` of `measure-ifc-nesting.ts`. Daarna
     stopt `npm run i18n:resolve` met exit 1, omdat de uitgecheckte PR-head één ouder heeft en geen mergecommit is;
     de meetstap komt dan niet aan de beurt. Ook die zou stoppen: `docs/superpowers/evidence/ifc-nesting-index.mjs`
     eist dat `src/services/ifc/ifcReader.ts` het enige gewijzigde bestand in `src/` is. Zo ging het op #1407; daarom
     bleven die drie bestanden daar buiten de opruiming. Voorstel: de meting alleen starten als `ifcReader.ts` wijzigt. — B

2803. **De herpinroutes van de XER-getrouwheid schrijven commentaarregels die `verify:comments` weigert.** Dat gebeurt
      in twee stappen. Eerst herschrijft de schrijfroute van de X12-check (`check-xer-product-fidelity-x12.ts`, met
      `OPS_XER_CELLS_WRITE`) de pinblokken in commentaar in `tests/planning/check-fidelity-cells-gate.ts`
      (`fidelityCells.ts`, `xerManifestExclusions.ts`), en print ze de `HERPIN`-regels die erbij horen. Daarna voegt
      iemand die regels met de hand als commentaar boven het blok in; de cellenpoort eist ze letterlijk, vanaf
      `uitsluiting`. `scripts/README.md` vraagt bij stap 3 en 5 van het herpinrecept om die toelichting. In een proef
      bij de review van PR #1408 markeerde `verify:comments` twee nieuwe commentaarregels uit het gegenereerde blok, en
      een derde na het invoegen met de hand. Een nieuwe regel die niet op de basiscommit staat, laat `verify:comments`
      op een PR rood worden (ADR 0001). Voorstel: de herpinregels als gegevens bewaren (een string of een JSON-bestand)
      in plaats van als commentaar. — S

2811. **Een logisch kapotte herstelkopie van een document dat bij herstel niet actief is, komt als slapend document terug
     en valt pas om bij een latere documentwissel.** Bij herstel rekent `restoreDocuments` alleen het actieve document
     door (ADR 0475); een slapend document waarvan de payload wel opgebouwd kan worden, wordt niet op zijn inhoud
     getoetst. Gelezen in het commentaar bij geval 8n van `check-recovery-integrity.ts` (weggehaald in de opruiming
     van de opslagtests); niet nagespeeld. — S

2812. **Een extensie die het project via `data.loadProject` terugzet, wist de koppeling met de resourcebibliotheek.**
     `retainActiveDocument` (`src/extensions/retainActiveDocument.ts`) neemt bij een lees-wijzig-laad op hetzelfde
     project-id wel andere niet-publieke projectvelden over, maar niet `companyId` en `companyName`. In een gerichte
     proef bij de review van #1416 (GPT-6.2-Sol, xhigh): project gekoppeld aan een bibliotheek, via de extensie-API
     alleen de projectnaam gewijzigd; het id bleef gelijk en beide bibliotheekvelden vielen weg. Verwant aan 127 (de
     IFC-tab). Voorstel: de binding bij hetzelfde project-id behouden, zoals de andere bronvelden. — B

## Wensen en open taken (geen bug)

45. **Extensie-API**: extensies kunnen geen relatie of kalender gericht wijzigen.
    `updateSequence`/`updateCalendar` zou de tutorials eenvoudiger maken. Ook een alleen-lezen
    `api.settings.getApp(key)`: tutorial 4 leest nu `localStorage['ops-enableHourPlanning']`. — B
49. **Release-notes, volgende release**: een nieuw MS Project-project rekent de speling nu *Automatisch*
    (#277); projecten die eerder via de wizard *Kleinste* kregen, houden dat (geen migratie). — B
93. **Het venster *Nieuw project* heeft geen ?-knop**, terwijl `ref-projectinfo` (*Nieuw project en
    Projectinfo*) het ook beschrijft. De ?-knop van `ProjectInfoDialog` staat bewust alleen in de modus
    Projectinformatie (besluit eigenaar: zes vensters, de wizard hoort er niet bij). Voorstel: als de eigenaar
    dat wil, `help` ook in de wizard zetten, met `confirmLeave` zonder `dirty` (de wizard kent geen
    "niet toegepast"). — B
94. **Tab in een open tabelcel legt niets vast.** De cel-editor van het taakraster (`GridEditorHost`) kent
    alleen Enter en Escape; Tab verplaatst de browserfocus uit het invoerveld, zonder vast te leggen en
    zonder naar de volgende kolom te gaan. Bij snel invoeren via de spookregel (typ naam, Tab, typ duur)
    verwacht je het Excel-gedrag: vastleggen en een kolom verder (Shift+Tab terug). Gezien bij review
    vader, punt 1. — B
558. **`release-ci-check.mjs` leest alleen de eerste pagina van de runs.** `scripts/release-ci-check.mjs`, `runsOf`: het script
     vraagt 100 runs per event en pagineert niet. Staan er sinds vrijdag 22:00 meer dan 100 handmatige runs op main, dan
     kan het bewijs op pagina 2 staan en meldt het script `geen browserrun`. De gate stopt dan; hij gaat niet stil door.
     Zeldzaam, want het venster is hoogstens een week. Voorstel: pagineren tot een pagina minder dan 100 runs geeft.
     Gevonden in de review van #757 (GPT-6.1-Sol), met 101 runs nagespeeld. — B
559. **`release-ci-check.mjs` beoordeelt latere pogingen onvolledig, en de reparatie kan de verkeerde poging onderzoeken.**
     `scripts/release-ci-check.mjs`, `firstAttemptJobs` en `checkBrowserRun`: het script leest alleen de jobs van poging 1 en
     de huidige conclusie. Poging 1 groen, poging 2 rood, poging 3 groen geeft dus `ok: true`, en de hapering in poging 2
     verdwijnt. Bij alleen groen en dan rood stopt de gate wel, maar `.claude/skills/browsertests-repareren/SKILL.md`, stap 4,
     leest poging 1 en vindt dan nul rode browserjobs. Het vraagt het opnieuw draaien van een al groene run. Voorstel:
     beoordeel ook de tussenliggende pogingen, en laat de reparatie de werkelijk rode poging lezen. Gevonden in de review
     van #757 (GPT-6.1-Sol), ronde 5, nagespeeld. — B
580. **Redo zet een met Escape afgebroken splitsgebaar terug.** `useSplitGesture` neemt bij Escape een gewone undo
    (`if (g?.committed) undo()`), dus de stap blijft als redo staan en Ctrl+Y zet hem terug. `useBarDrag` is hier op
    #704 van af: dat gebruikt `revertHistorySince`, met de grens bij de eerste sleepcommit. Dezelfde route past hier.
    Uit de code gelezen, niet nagespeeld. — S
581. **De sleepluisteraar kent onvolledige stoproutes en onderschept Escape van een dialoog.** `listenWindowDrag`
    registreert alleen mousemove, mouseup en keydown. Blur en pointercancel stoppen niets, en mousemove controleert geen
    ingedrukte muisknop. Ook: balk vastpakken, F2 opent Taak bewerken, Escape. De window-capture in `useBarDrag` stopt
    het event vóór `useDialogKeys`. Popover en inline-editor liggen ook achter deze luisteraar. VERVOLG uit review #704
    (GPT-6.1-Sol) op `d90cb289d`. — B
586. **Een verdwenen taak laat de sleepsessie hangen.** Het sleepeffect in `useBarDrag` (`src/components/canvas/hooks/useBarDrag.ts`) keert vroeg terug
    (`if (!draggedTask) return`) als de taak ontbreekt. Bij een gewijzigde takenlijst ruimt React eerst de oude luisteraars op, en de nieuwe mouseup-
    en Escape-luisteraars worden niet geregistreerd. Sleep schrijft, verwijder de geselecteerde taak terwijl de muisknop
    ingedrukt blijft, laat los: `active=true`, `isAutoCalcHeld()=true`, nul mouseup-luisteraars, en een latere bewerking
    krijgt dezelfde `sessionKey`. Richting: sluit bij een ontbrekende taak de sessie en wis de sleeptoestand; één extra
    afsluitroute volstaat. VERVOLG uit review #704 (GPT-6.1-Sol) op `3daa132d4`. — B
588. **VERVOLG: een vooraf ingestelde `OPS_RELAX_PERF=0` doorbreekt het alleen draaien van de performancechecks.**
     `tests/planning/run.sh:85` bewaart alleen omgevingswaarden die afwijken van de aanroepende shell. Bij
     `OPS_RELAX_PERF=0 npm run verify` verdwijnt die waarde dus uit de planregels, en `scripts/planning-pool.mjs:67`
     ziet de twee performancechecks als gewone parallelle runs. Voorstel: herken de twee performancechecks op hun
     check-id. Gevonden in de review van #763 (GPT-6.1-Sol). — B


571. **Overbodige hashes in `i18n/ui-sources/en.json`: `exportP6Truncated` en `p6xmlImportUnassignedActivities`.** Beide
     families hebben een juiste familiehash, plus losse `_one`- en `_other`-regels die `scripts/translate/ui.ts` niet leest. — B

591. **`check-xer-schedule-options-corpus.ts` is rood op `expectedFinishDates`.** Met `OPS_XER_CORPUS` geeft de check op main
     (2f6bc4d82) 1 van 56 rood: "expectedFinishDates zelfstandige per-bestand/as/populatie en richting blijven exact gepind".
     De CI ziet dit niet, want die draait zonder corpus. Gevonden bij fase 2 van #690; oorzaak niet onderzocht. — B

601. **VERVOLG: de nieuwe buiten-dienstregel (503) is alleen op de dagkalender getoetst.** In
     `tests/planning/check-mijlpaal-afmelden.ts`, sectie 8h, staan de gevallen ma 18:00 en ma 05:00 alleen op de
     kalender `dag`. Voeg een geval toe met een nachtdienst: ma 00:00–06:00 en di–vr 22:00–06:00. Een anker op ma
     07:00, afgemeld op vr, moet za 06:00 worden. Breid de bestaande tabel `FIXED` uit; een nieuwe testlaag is niet
     nodig. Uit de review van #776 (GPT-6.1-Sol, op 710e547aa, BEVESTIGD, VERVOLG). — B

620. **Een onbekende waarde in `<ScheduleOptions>` van een P6 XML geeft geen melding bij het openen.** De lezer
     (`src/services/p6/p6xmlScheduleOptions.ts`) geeft zo'n waarde door aan `deriveXerScheduleOptions`; die valt terug
     op de P6-standaard en noteert een terugval. Bij XER komt die terugval in de importmetadata; bij P6 XML gaat hij
     verloren. Voorstel: de terugvallen als één regel in de openingsmelding. VERVOLG uit #775. — B

621. **De P6 XML-lezer leest `SuspendDate`/`ResumeDate` en `ResourceList` nog niet.** Een XER draagt onderbreken en
     hervatten (`p6SuspendResume`) en de resourcelijst wel. Een geopende P6 XML met een onderbroken activiteit rekent
     daardoor anders dan dezelfde XER. De pariteitstest van #775 heeft geen onderbroken activiteit. VERVOLG uit #775. — S

622. **De dialoogtekst `formatNotice.formats.p6xml.limited` is verouderd in 26 talen.** #775 paste nl en en aan ("rekent als
     Primavera P6, met de rekenopties uit het bestand"). De andere talen zeggen nog dat het project met het OPS-profiel
     rekent, tot de vertaalstraat ze bijwerkt (`i18n/ui-sources/` mist hun hash). VERVOLG uit #775. — B

630. **VERVOLG: `scripts/style-tokens.py` zonder opties controleert de vastgezette commit niet.** Zonder `--check`
     of `--tag` leest het script alleen de tag uit `src/styles/openaec-tokens.lock.json` (r. 115–139). Daarna
     schrijft het de CSS en het lockbestand opnieuw, ook als de tag nu naar een andere commit wijst. Een verplaatste
     Blueprint-tag geeft zo stil andere kleuren. Fix: eerst de commit van de tag tegen de pin controleren en
     stoppen bij een verschil; alleen `--tag` zet een andere commit vast. Uit de review van #721 (GPT-6.1-Sol, ronde 1,
     op 33b8d17e2, BEVESTIGD, VERVOLG). — B

834. **VERVOLG: de formulierroute in het lint wordt niet meer gebruikt.** Sinds #791 heeft geen lintknop nog
     `form`. Toch staan er nog: `RibbonButtonSpec.form` (`src/components/layout/Ribbon/ribbonConfig.tsx:77`), de
     doorgifte in `src/components/layout/Ribbon/RibbonTabContent.tsx:61` en `:69`, en de submit-tak in
     `src/components/layout/Ribbon/ribbonPrimitives.tsx:111–145`.
     Voorstel: weghalen bij een opruimronde. Uit de review van #791 (GPT-6.1-Sol, xhigh, op `a60d2491e`,
     VERVOLG). — B

836. **VERVOLG: in 26 talen heten *Install* en *Working folder* van Claude Desktop soms anders.** De nl- en en-tekst
     van `howto-ai-assistent-koppelen` (ook de setup-prompt) laten deze twee namen in het Engels. De vertaalstraat
     (#779) vertaalde ze in de meeste talen: Duits *Installieren*, en de nalezer maakte de prompt daaraan gelijk; ja,
     ru en bg vertaalden ook *Working folder*. *Working folder* is de titel uit `integrations/claude-desktop/manifest.json`
     en blijft dus Engels in Claude Desktop. Voorbeeld uit de review van #779 (GPT-6.1-Sol, xhigh, op `d97f7693a`): de
     Japanse prompt noemt `作業フォルダー`, maar de extensie toont `Working folder` (`manifest.json:37`). Of Claude
     Desktop *Install* in die talen vertaalt, is niet nagegaan. Claude noemt de klik zelf, dus de installatie loopt
     niet vast. Voorstel: zet de vaste externe namen (*Install*, *Working folder*) op de bestaande lijst met namen die
     letterlijk blijven, `i18n/docs-literal.json` (`manual`), en haal het artikel opnieuw door de straat
     (`prepare docs <taal> --ids howto-ai-assistent-koppelen`). — B

838. **VERVOLG: de vertaalcontrole bewaakt de vaste delen van een opdracht in een promptblok maar gedeeltelijk.**
     `techTokens` (`scripts/translate/docs.ts:223`, gebruikt in `scripts/translate/gates.ts:327`) houdt URL's,
     opties, `claude mcp <opdracht>` en woorden met `.`, `/` of `_` vast. Losse woorden zoals `node` en `user` en de
     losse `--` houdt hij niet vast. In de review van #779 (GPT-6.1-Sol, xhigh, op `d97f7693a`) gaf `-- node` →
     `-- knoop` 0 fouten, en daarna `--scope user` → `--scope project` ook. Nagemeten op de en-opdracht uit stap 5
     van de prompt: alle drie de varianten geven dezelfde tokens. De huidige vertalingen hebben deze fout niet: in
     alle 28 talen staan `--scope user -e OPS_MCP_ROOT=` en ` -- node ` precies één keer. Voorstel: bewaak ook deze
     vaste delen, bijvoorbeeld de hele opdrachtregel vanaf `claude mcp`, en laat alleen de plaatsen voor paden
     (`<working folder>`, `<unpacked folder>`) vertaalbaar. — B

842. **VERVOLG: dubbele Linux-ondertekening in het plan.** `docs/installers-ondertekenen-plan.md:175` en
     `:189` combineren losse OpenPGP-handtekeningen voor DEB, RPM, AppImage en Snap met een ondertekend
     overzicht van checksums voor alle bestanden, zonder te benoemen welke download- of controleroute
     die losse handtekeningen nodig heeft. Voorstel: benoem die route, of laat de losse handtekeningen
     weg waar het ondertekende overzicht volstaat. Zie [Debian apt-secure](https://manpages.debian.org/stable/apt/apt-secure.8.en.html)
     voor het onderscheid tussen ondertekende metadata met checksums en pakketondertekening. Uit de
     review van #799 (GPT-6.1-Sol, xhigh, op `b68158fa3`, VERVOLG); de twee planregels nagelezen. — B

850. **VERVOLG: de MCP-laag is in de platformbouw geen aparte chunk.** `src/services/mcp/siteAppTools.ts` haalt de
     dispatcher, `server.ts` en de toolregistry pas bij de eerste aanroep op met `import()`. Maar ze staan al statisch
     in de hoofdbundel: `App.tsx` → `useAiAutostart.ts` → `server.ts` (dat bij het laden de tools registreert), en ook
     `SettingsPanelContent.tsx` (`applyAiModeLive`), `AiServerGroup.tsx` en `AiConnectionGroup.tsx` (`server.ts`, via
     `ribbonConfig.tsx`, ook als het AI-tabblad verborgen is) en `AiConnectionDetailsDialog.tsx` (`getTools` tijdens
     het tekenen). `siteAppTools.ts` importeert zelf `requestHandler.ts` (en daarmee `activityLog.ts`) statisch.
     `ensureMcpToken` in `AiConnectionGroup` en `getTools` in de dialoog lopen synchroon, dus een kleine dynamische
     import in één bestand breekt het pad niet; een latere `import()` maakt een eerdere statische evaluatie niet
     ongedaan. Het contract (supercloud, "Lui laden") vraagt een aparte chunk. Voorstel: laat de AI-onderdelen in
     `ribbonConfig.tsx`, `SettingsPanelContent.tsx` en `App.tsx` alleen meedoen achter `AI_MODE_AVAILABLE`
     (`src/utils/buildFlags.ts`), en meet daarna met `build:platform` welke chunks er ontstaan. Gevonden bij #818 met
     grep op de imports, zonder build; bevestigd in de review van #825 (GPT-6.1-Sol, xhigh, ronde 1, VERVOLG). — B

851. **VERVOLG: wat er na de antwoordgrens van de site nog krap of ongepagineerd is.** Sinds #825 blijft elk antwoord
     van `window.__OPDS_APP__.run()` binnen 30.000 tekens: een leestool geeft `te_groot` met een uitweg, een wijziging
     wordt ingekort. Drie restpunten: (1) `criticalPaths` (alleen bij floatPaths met FREE_FLOAT) blijft op elke pagina
     van `planner_get_critical_path` compleet. (2) `planner_get_project_overview` heeft bewust geen paginering; de
     uitweg is `planner_list_tasks`. Gemeten in #825 met `installSiteAppTools`. (3) De controle vóór uitvoering
     (`linksTooLarge`) rekent met bovengrenzen: 29 tekens per id, en elke `create: true` van `planner_update_calendar`
     telt als nieuw, ook als het id al bestaat. Een aanroep vlak onder de grens wordt dus soms geweigerd, terwijl hij
     had gepast; een kleinere portie werkt wel. De vaste reserve van 12.000 tekens uit ronde 2 is in ronde 3 vervangen
     door een reserve per aanroep. Besluit Ethan 7 november 2026: de preflight blijft zoals hij is. Voorstel:
     `criticalPaths` alleen op de eerste pagina. Het oude punt over de grootte van `planner_get_planning_guide` is
     opgelost in #818. — B

853. **VERVOLG: restpunten van het inkorten na fixronde 6 (#825).** Het compacte wijzigingsantwoord van
     `window.__OPDS_APP__.run()` kort steeds de grootste verzameling in. Drie restpunten: (1) Een regel van een lijst
     gaat in zijn geheel weg, met de losse waarden erin. Is bijvoorbeeld de lijst `calendars` van
     `planner_update_calendar` de grootste verzameling, dan kan `becameLiteral` van een latere regel wegvallen (met een
     telling in `compacted.shortened`). In de gemeten batches gebeurt dat niet, omdat `unresolved` of een takenlijst
     veel groter is. (2) Lange losse teksten komen pas aan de beurt als er geen verzameling meer is. Bij
     `planner_update_project` met een naam van 40.000 tekens verdwijnt daardoor eerst de kleine lijst `updated`
     (`["name"]`), en daarna wordt de naam ingekort. (3) Het vaste deel per batchstap (`SITE_APP_REPORT_STEP_CHARS`,
     220 tekens, plus `SITE_APP_STEP_EXTRA_CHARS`) is alleen gemeten voor de tools in de tests (taken, resources,
     kalenders, relaties, taakwijzigingen, nivelleren en leesstappen). Een andere wijzigende tool met veel vaste
     velden kan meer nodig hebben. Een batch zonder labels heeft geen voorcontrole; die past alleen niet als de vaste
     delen samen al boven de grens komen (bijvoorbeeld 100 stappen `planner_level_resources`, elk 264 tekens).
     Voorstel: een lange tekst meenemen in de keuze van 'de grootste', en het vaste deel van elke wijzigende tool
     meten in één test over de registry. — B

854. **VERVOLG: `compactChange` kopieert het antwoord onnodig opnieuw en verplaatst de koppelingen op twee plekken.**
     `src/services/mcp/siteAppTools.ts:374`. `run()` maakt het antwoord al los met `JSON.parse(raw)` (regel 551).
     `compactChange()` kopieert envelop, data en afwijzingen daarna opnieuw als JSON; voor deze ene aanroeper is dat
     overbodig. Voorstel: haal eerst de koppelingen uit het ingelezen antwoord en kort datzelfde antwoord daarna in. Dan
     kan de lijst `originals` weg. Gebruik ook `moveLinks` voor de losse aanroep, want de `else`-tak doet hetzelfde nog
     eens. Opruimen; het gedrag klopt. Uit de review van #825 (GPT-6.1-Sol, xhigh, ronde 7, BEVESTIGD, VERVOLG). — B

885. **VERVOLG: `icon-orange.spec.ts` faalt in CI op twee onverwachte HTTP 403-meldingen in de console.**
     `tests/browser/icon-orange.spec.ts:74` (licht en donker, "nooit helemaal oranje in meldingen, taakvelden,
     dialogen en het menu Bestand"). In de handmatige browserrun 42393001546 op de branch van #841 faalden beide
     scenario's op `console.error: Failed to load resource: the server responded with a status of 403 ()`, via de
     foutcontrole in `tests/browser/fixtures/ops.ts:254`. Er faalde geen kleurcontrole. #841 raakt geen netwerkcode;
     waarschijnlijk vraagt het menu Bestand een externe bron op die in CI 403 geeft. Niet nagegaan welke URL het is en
     of de vrijdagrun op main hetzelfde laat zien. Voorstel: de URL uit de trace halen en het verzoek in de test
     afvangen, of de 403 als bekende melding accepteren. Uit de review van #841 (GPT-6.1-Sol, xhigh, ronde 1,
     BEVESTIGD, VERVOLG). — S

886. **VERVOLG: geen regressiecontrole op de kleur van de scheidingslijn tussen de lintgroepen.**
     `.ribbon-separator` (`src/components/layout/Ribbon/Ribbon.css`) tekent met `--theme-ribbon-separator`
     (`src/styles/globals.css`, in elk themablok; #843). `tests/planning/check-theme-contrast.ts` meet de lijn niet
     tegen het lintvlak, `check-system-theme.ts` controleert alleen dat elk thema een blok heeft, en geen
     browserscenario leest de berekende kleur. Terug naar de oude rasterkleur (#30303A in donker, onzichtbaar op
     #33333C) zou dus niet opvallen. Voorstel: in het bestaande themawisselscenario de achtergrond van
     `.ribbon-separator` controleren voor donker, licht en hoog contrast, of een contrastpaar toevoegen aan
     `check-theme-contrast.ts`. Uit de review van #843 (GPT-6.1-Sol, xhigh, ronde 1, BEVESTIGD, VERVOLG). — B

887. **Het icoon van Relatie lijkt in het lint helemaal oranje.** Het lintmenu Relatie (`RelationDropdown`,
     `src/components/layout/Ribbon/ribbonWidgets.tsx:400`, icoon `planning.relations-menu`), met `b2-icons` aan. Gemeld
     door de bouwer van de iconen-flag (7 november 2026): in de app en op het Blueprint-overzichtsblad oogt het icoon
     helemaal oranje. Niet gereproduceerd: in de review van #846 (GPT-6.1-Sol en GPT-6.1-Terra, xhigh, 10 november 2026)
     is op Start één oranje helft (`rgb(217, 119, 6)`) en één grijze helft gemeten, in licht en donker, ook compact. In de
     Blueprint heeft de tekening twee gelijke helften, waarvan één oranje: dat volgt de regel. Niet gemeten: de knop
     tijdens de relatie-tekenmodus, bij hover en in hoog contrast. Voorstel: alleen verder kijken als iemand het opnieuw
     ziet, met de stand van de knop erbij. — S

1040. **VERVOLG: de browsertest toetst Nivellering wissen niet in ingeschakelde stand.** `tests/browser/icon-orange.spec.ts:79`
     begint met een nieuw project zonder nivelleringsuitvoer. Nivellering wissen is dan uitgeschakeld en tekent bewust
     in één kleur, dus het oranje spoor van `resource.clear-level` (#846) valt buiten de test. Voorstel: in het bestaande
     licht/donker-scenario een taak met nivelleringsuitvoer zetten, het oranje spoor meten, met een echte klik wissen en
     dan de grijze, uitgeschakelde stand meten. Uit de review van #846 (GPT-6.1-Sol en GPT-6.1-Terra, xhigh, ronde 1,
     BEVESTIGD, VERVOLG). — B

1041. **VERVOLG: geen test legt vast dat Taak dezelfde tekening heeft als Nieuwe resource.** Lintpunt 1 van Ethan
     (7 november 2026): `task.add` heeft dezelfde plus als `resource.new` (Blueprint #90). `icon-orange.spec.ts` meet
     alleen de kleuren; een latere Blueprint-versie kan de twee weer uit elkaar halen zonder dat een test faalt. Voorstel:
     in het bestaande scenario de tekening van beide knoppen vergelijken. Uit de review van #846 (GPT-6.1-Terra, xhigh,
     ronde 1, BEVESTIGD, VERVOLG). — B

900. **VERVOLG: elk verpakt toolresultaat draagt de data twee keer; SuperCloud en Claude Desktop zijn niet gemeten.**
     `wrapToolResult` (`src/services/mcp/dispatcher.ts:76–82`) zet hetzelfde resultaat als JSON-tekst in
     `content[0].text` en als `structuredContent` (een JSON-RPC-fout gaat er niet doorheen). Gemeten in #818 op
     `planner_get_planning_guide` met `part: "both"`: 7.325 tekens data, 14.925 tekens over de lijn. De MCP-spec vraagt
     die tekstkopie voor oudere clients ("SHOULD"); `tests/mcp/cases-protocol.ts:149–151` toetst hem. Op 9 november
     2026 nagegaan met een proefserver die in de tekst en in `structuredContent` een andere markering geeft:
     - Claude Code 2.1.319, gemeten (`claude -p`, de `tool_result` in het transcript): bij `isError: false` krijgt het
       model alleen `structuredContent` als JSON, met en zonder `outputSchema`; bij `isError: true` alleen de tekst. De
       data staat dus één keer in de context. De tekstkopie moet blijven: een weigering bereikt het model alleen zo.
     - SuperCloud, alleen de code nagelezen: `run` van `window.__OPDS_APP__` (`src/services/mcp/siteAppTools.ts:559`)
       geeft alleen `structuredContent` door en maakt bij een fout `CODE: melding` uit `code` en `error` (`:568`). De
       tekstkopie verlaat de app dus niet. Wat de site daarna aan het model geeft, is niet gemeten.
     - Claude Desktop: niet gemeten. Het staat niet op aia09-mp50, Trias kan niet bij de laptop van Ethan, en de pc
       van Ethan reageerde niet.
     Besluit (Trias, 9 november 2026): geen codewijziging, de tekstkopie blijft. Voorstel: meet de modelinvoer van
     SuperCloud en Claude Desktop zodra dat kan; zet een van beide de data twee keer in de context, kies dan opnieuw.
     — B (het dubbele antwoord, de meting in Claude Code, de code van `run`), S (de modelinvoer van SuperCloud en
     Claude Desktop)

940. **VERVOLG: het lint meet niet opnieuw als één groep zonder lintrender van breedte verandert.**
     `useRibbonAutoFit` (`src/components/layout/Ribbon/Ribbon.tsx`) meet bij een vensterwijziging en bij een
     render van het lint. Verandert alleen de inhoud van één groep van breedte, dan blijft de oude stand staan.
     Gezien bij de statusdatum: na het wissen verdween het ×-knopje en bleef rechts 161 px leeg bij 1600 px (ook
     op main). #845 lost dat voor deze groep op: het knopje houdt zijn plek. Het tijdveld bij een uurkalender
     verandert de breedte nog wel, en een andere groep kan hetzelfde doen. Voorstel: een ResizeObserver op de
     groepen, of opnieuw meten na een wijziging van een veld in het lint. Uit de council-rondes van #845
     (GPT-6.1-Sol en Claude Opus 5.5, xhigh, ronde 2, VERVOLG). — S

941. **VERVOLG: in de popover van een ingeklapte veldengroep is de voortgangsmodus een native keuzelijst.**
     `BaselinesProgressGroupContent` (`src/components/layout/Ribbon/ribbonWidgets.tsx`) toont in de popover
     `RibbonInlineSelect`, omdat een tweede popover binnen een popover niet veilig sluit. De lijst ziet er per
     besturingssysteem anders uit dan de andere lintmenu's. Voorstel: een menu-in-menu dat binnen de eerste
     popover blijft. Uit de council-rondes van #845 (Claude Opus 5.5 en GPT-6.1-Sol, xhigh, ronde 1 en 2,
     VERVOLG). — S

942. **VERVOLG: bij het omslagpunt van de statusdatumgroep krijgen meer knoppen tegelijk hun label terug.**
     Bij versmallen van 1160 naar 1140 px klapt de groep in, en de vrijgekomen ruimte gaat in één stap naar de
     labels van vier groepen. Dat oogt als één sprong. De automaat zoekt na het inklappen bewust opnieuw de
     beste knoppenstand (anders blijft er tot 357 px leeg). Op de AI-tab gebeurt hetzelfde: bij versmallen van
     1000 naar 900 px groeit de groep Veiligheid van 202 px (alleen iconen) naar 378 px (met labels).
     Voorstel: alleen aanpakken als planners erover vallen. Uit de council van #845 (Claude Opus 5.5, xhigh,
     ronde 2 en 3, VERVOLG). — S

943. **VERVOLG: een veldengroep met de focus erin blijft open, ook bij een grote stap smaller.**
     `useRibbonAutoFit` laat een groep met de focus (of een open popover) in zijn stand, zodat halve invoer niet
     verloren gaat. Bij een stap van 1600 naar 700 px tijdens het typen in de statusdatum loopt het lint tot
     206 px over (horizontale scroll). Na het verlaten van het veld meet de automaat opnieuw. Voorstel: laat het
     zo, of klap in en geef de focus door aan het veld in de popover. Uit de council van #845 (Claude Opus 5.5,
     xhigh, ronde 2, VERVOLG). — S

944. **VERVOLG: op een lintknop zie je niet waar de toetsenbordfocus staat.** `.ribbon-btn:focus { outline: none }`
     (`src/components/layout/Ribbon/Ribbon.css:160`) haalt de focusrand weg, ook bij focus via het
     toetsenbord. Na Escape in de popover van een ingeklapte groep staat de focus op de knop, maar dat zie je
     niet. Dat zat al in main. Voorstel: een rand alleen bij `:focus-visible`, met een thematoken. Uit de
     council van #845 (Claude Opus 5.5, xhigh, ronde 3, VERVOLG). — S

945. **VERVOLG: na Help sluiten sta je op Start, niet op het tabblad waar je Help opende.** Een helpknop
     (`HelpButton`, bijv. op het Rapport-tabblad) roept `openHelpArticle` aan (`src/state/slices/uiSlice.ts:428`), dat
     naar Bestand → Help gaat. Sluiten gaat via `closeBackstage` (`src/components/backstage/Backstage.tsx:48`), en
     dat zet altijd `activeRibbonTab: 'start'`. Wie vanuit Rapport, Planning of een dialoog Help opent, moet dus
     zelf terug naar dat tabblad. Dat zat al in main; deze PR wijzigt het niet. Voorstel: het tabblad onthouden bij
     `openHelpArticle` en daar na sluiten naar terug. Uit council ronde 2 van #817 (Claude Fable 5.1, xhigh,
     VERMOED), in de code bevestigd. — B

948. **VERVOLG: de melding "Ongedaan maken" in de werkbalk verbergt de stand op een smal papiervlak.** Met de
     zijbalk open op 1280×720 toont de werkbalk 8 s lang alleen "2 pagina's"; papier, kolommen en rijen vallen weg
     achter de melding (`notice` in `ReportPaperView.tsx`). Gezien in de schermafbeeldingen van de fixronde na council
     ronde 3 van #817. Voorstel: de melding bij weinig ruimte onder de werkbalk laten zakken. — B

949. **Een maandlabel in de tijdas van de Gantt-afdruk loopt door in de volgende maand, en het label van die maand
     ontbreekt.** Op blad 1 van `examples/03-kantoorgebouw-zuidas.ifc` staat "Februari 2027" boven de kolommen van maart,
     en "Maart 2027" staat er niet. De februaricel is daar één week breed. Het label loopt dan door in maart, en het
     label van maart valt weg zodat ze niet overlappen (`src/services/print/printPreview.ts` rond 2453–2461). Ook
     september en december 2027 en maart 2028 ontbreken. Het oude tabblad toont hetzelfde; het komt niet uit #817. Een
     planner kan zo een maand verkeerd lezen. Gezien door Opus 5.5 in council ronde 4 van #817. Voorstel: het label
     afkappen op de breedte van de eigen cel (of afkorten, bijv. "Feb"), en het volgende label altijd tonen. — B

932. **VERVOLG: in de SVG van Chromium telt de afwijking bij een leesteken na een Arabisch woord op.** Chromium geeft een
     leesteken direct na een Arabisch woord het script van dat woord; de kerning met de Latijnse letter erna valt weg.
     Eén `أعمال “gereed”` tekent ~0,36 px breder dan gemeten. Twaalf herhalingen in één taaknaam meten in Inter 753,473 px
     en tekenen 757,781 px; de SVG-naam eindigt op x=792,814 bij kolomlijn 792 (Carlito: 731,262 bij 730). WebKitGTK en het
     oude canvas blijven binnen de kolom. Een vaste marge verschuift alleen de grens (`svgDraw2d.ts` rond 661,
     `printPreview.ts` rond 523). Uit code-review ronde 3 van #847 (GPT-6.1-Sol, xhigh, op `dc06b8e8c`, VERVOLG).
     Voorstel: de claim in het besluitenbestand beperken en deze herhaling in de geometriecontrole opnemen. — B

933. **VERVOLG: tekst met ZWJ of ZWNJ wordt ruimer gemeten dan getekend.** `AV\u200cAV أعمال AV\u200dAV` meet in
     Liberation Serif 72,753 px; Chromium tekent op canvas 71,594 px, WebKitGTK op canvas en SVG 70,433 px.
     `AV\u200dAVأعمال` meet in Inter 44,325 px, Chromium tekent 43,710 px. De meting is ruimer, dus er loopt niets over,
     maar `.claude/rules/reports.md` (rond 94) zegt te stellig dat alleen de Chromium-SVG afwijkt (`bidiShape.ts` rond 208
     en 408, `reportTextMeasure.ts` rond 148). Bestaande schuld, niet nieuw. Uit code-review ronde 3 van #847
     (GPT-6.1-Sol, xhigh, VERVOLG). Voorstel: de werkelijke glyphplaatsing toetsen bij het verdere fontwerk. — B

934. **De tekstlaag van een PDF-rapport is niet trouw aan de bron voor Arabisch en voor sommige ligaturen.**
     `fillTextComplex` (`pdfVectorDraw2d.ts`) zet de geshapte glyphs rechtstreeks in de PDF. `pdftotext` geeft de
     Arabische naam dan niet als de oorspronkelijke tekst terug, en met Carlito wordt `bouwlogistiek` in een gemengde naam
     `bouwlogis ek`. Op het blad staat het woord wel goed; kopiëren en zoeken in de PDF gaan mis. Zat al in main en
     verandert niet door #847 (24 PDF's per letter en richting byte-gelijk uitgelezen op merge-base en #847). Uit
     code-review ronde 3 van #847 (GPT-6.1-Sol, xhigh). Voorstel: de geshapte glyphs koppelen aan de logische brontekst
     (ToUnicode/ActualText), met een eigen controle op de uitgelezen tekst. — B

935. **VERVOLG: tabelrapporten in de DOM tekenen Arabisch in een systeemletter.** De rapporten die als HTML-tabel op het
     scherm staan, laden Noto Sans Arabic niet, terwijl de PDF die letter wel gebruikt. Er meet daar niets uit het
     fontbestand, dus er loopt niets over, maar de letter op het scherm wijkt af van de PDF. Gezien bij de fix na
     code-review 1 van #847. Voorstel: dezelfde `@font-face` met `unicode-range` als het nieuwe papier gebruiken. — S

936. **VERVOLG: restpunten van de council voor het nieuwe Rapport-tabblad (#817).** Uit council ronde 4 van #847:
     (a) bij een stapwissel rendert React alle bladen opnieuw, omdat `selected` naar elk blad gaat
     (`ReportPaperView.tsx` rond 360); bij 5000 taken kosten stap openen en inklappen 150–230 ms in de dev-build;
     (b) de samenvattingen in de zijbalk zijn op een laptop 9 px; (c) na *Op vandaag zetten* en *Ongedaan maken* valt de
     focus terug naar het begin van de pagina; (d) `scripts/measure-report-paper.mjs` stopt bij zoom zodra het getal
     verandert en meet het hertekenen niet mee (voorstel: Event Timing); (e) de scrollschaduw van een open stap valt in
     Kolommen onder de rijen. — B

965. **VERVOLG: de instellingen van het nieuwe Rapport-tabblad staan per apparaat, niet in het projectbestand.**
     Kolommen, papier, stand, lettertype en de open stap staan in `ops-reportSettings` (`src/utils/reportSettings.ts`).
     Een collega of een tweede apparaat ziet dus andere instellingen, en een rapport hoort niet bij een project.
     Voorstel: de rapportinstellingen per project in het IFC (`DOCUMENT_FIELDS`, `ifcWriter`/`ifcReader`), met de
     apparaatinstelling als standaard voor een nieuw project. Uit council ronde 1 van #817 (Claude Fable 5.1,
     xhigh, VERVOLG). — B

966. **VERVOLG: `GanttReportStudio.tsx` is te groot.** Het bestand
     (`src/components/panels/reportStudio/GanttReportStudio.tsx`, ruim 1000 regels) bevat de stapinhoud van vijf
     stappen, de stapvoet, de zijbalk, de rand en het zwevende venster. Voorstel: per stap een eigen component en
     de zijbalk en het venster apart. Uit council ronde 1 van #817 (Claude Fable 5.1, xhigh, VERVOLG). — B

967. **VERVOLG: met een CJK-extensie kan Chinese, Japanse of Koreaanse tekst in de PDF anders afkappen dan op het
     papier.** Sinds de fixronde na code-review 1 van #847 meet het papier een tekst die geen meegeleverde letter
     dekt (`coversReportText` in `src/services/pdf/reportTextMeasure.ts`) met het canvas, dus met de systeemletter
     die het scherm tekent; zonder extensie valt de PDF dan terug op raster en klopt alles. Met een CJK-extensie
     tekent de vector-PDF CJK in de letter van de extensie (`cjkFonts` in `src/services/pdf/pdfVectorDraw2d.ts`),
     en die kan andere breedtes hebben dan de systeemletter. Afgeleid uit de code, niet nagespeeld met een
     CJK-extensie. Voorstel: de letter van de extensie ook als `@font-face` voor het scherm registreren en aan
     `assembleReportMeasureFonts` geven, net als Noto Sans Arabic. Gevonden in de fixronde na council ronde 1
     van #817. — S

969. **VERVOLG: een maandlabel dat aan de rechterrand van een blad begint, toont alleen een streepje.** Gezien in
     `qa/817-rapport/groot/plan-5000.ifc` (A3 liggend), op elk blad rechtsboven: "Februari 2040" begint 0,7 pt vóór
     de rand van het printgebied. Papier en PDF tonen daarvan alleen het begin van de "F" (pdftotext leest "Februa",
     omdat het de knipcontour negeert). Dat zat al in de tijdasrenderer (`drawTimelineHeader` in
     `src/services/print/printPreview.ts`). Voorstel: een label dat maar voor een klein deel past, weglaten of
     binnen de rand schuiven. — B

997. **VERVOLG: een tweede klik in een datumdeel blokkeert typen.** In `DateTextInput`
     (`src/components/common/DateTextInput.tsx`, `onMouseUp` rond regel 518) selecteert een klik de inhoud van het
     deel. Klik je in een deel dat al geselecteerd is, dan heft de browser die selectie pas ná de handler op: de
     cursor staat dan op positie 1 en het volle deel (maxLength 2) weigert elk cijfer, zonder melding. Gezien in het
     Rapport-tabblad bij de periode *Aangepast* (dag van *Van* typen, Tab, klik op de dag van *Tot*, "30062027"
     typen: niets verandert) en in het eigenschappenpaneel bij *Start* (klik, nog een klik op hetzelfde deel, "15"
     typen: ongewijzigd). Het zit dus in het datumveld van de hele app en staat al op `main`, niet uit #847. Oorzaak
     afgeleid, gedrag nagespeeld (council ronde 6 van #817, Claude Opus 5.5, punt 1). Voorstel: de inhoud één frame
     later selecteren (`requestAnimationFrame`), of een getypt cijfer in een vol deel het deel laten vervangen. — B

999. **VERVOLG: de melding "Deze layout heeft andere kolommen…" zegt niet wélke, en blijft altijd staan.** In de
     stap Taken van het Rapport-tabblad (`StudioNotice` met `data-rs-notice="layout-own"` in
     `src/components/panels/reportStudio/GanttReportStudio.tsx`) staat alleen "Deze layout heeft andere kolommen en
     balkopties dan het rapport." Welke kolommen of balkopties dat zijn, ziet de planner pas na de klik op
     *Overnemen*. Houdt hij bewust zijn eigen kolommen, dan blijft het blok van drie regels staan zolang de layout
     gekozen is. Gezien in council ronde 6 van #817 (Claude Opus 5.5, punt 4). Voorstel: de kolommen en de
     balkopties noemen ("Deze layout heeft 3 kolommen: WBS, Taaknaam, Duur.") en een knop "Eigen houden" die de
     melding voor deze layout sluit. — B

1000. **VERVOLG: in een groot plan blijven de eerste kolom erbij en zoom naar 33 % boven 250 ms.** Gemeten op het
     plan met 5000 taken (`qa/817-rapport/groot/plan-5000.ifc`) in het Rapport-tabblad: de eerste registerkolom
     erbij (Kalenderdagen) 269–422 ms tot het laatste beeld (de lijst reageert binnen 48–60 ms), uitzoomen
     50→33 % 226–265 ms (drie nieuwe bladen), ook bij load 0,7. Elke klik vraagt daarbij 10–40 MB tijdelijk
     geheugen voor het knippen van de SVG-opname (`clipOpToWindow`, aangeroepen in
     `src/services/print/reportPaper.ts`). In de dev-build groeit het aantal User Timing-regels van React met
     ongeveer 1650 per ronde (alleen DEV). Bronnen: council ronde 6 van #817 (Claude Opus 5.5, punt 5) en de
     bouwer van de fixronde na council ronde 5. Voorstel: de celteksten van een registerkolom in een worker of
     in stukken opbouwen, en de geknipte opname per blad bewaren in plaats van per klik opnieuw te knippen. — B

1001. **VERVOLG: een layout die op een lager niveau op resource groepeert (fase → resource) bandt op naam.** Alleen
     een groepering met resource als laatste niveau, eventueel onder resourcetype, gaat in het Rapport-tabblad
     door de resourcebouwer (`resourceBandShape` in `src/engine/reports/layoutReport.ts`), die per
     resource-identiteit bandt. Elke andere groepering met resource, zoals fase → resource, volgt de
     schermgroepering (`computeViewRows` in `src/engine/view/visibleRows.ts`, rond regel 128: `resourceNames`).
     Twee resources met dezelfde naam lopen dan samen in één band. Gezien bij de bouw van de layouts in het
     Rapport-tabblad (#861). Voorstel: de schermgroepering op resource-id laten banden, met `#n` voor
     gelijknamigen zoals de resourcebouwer. — B

1002. **VERVOLG: `verify:conventions` meldt dat `levelingDelayMinutes` omlaag moet worden herpind.** De poort
     slaagt (exit 0) maar schrijft "te herpinnen (omlaag): levelingDelayMinutes 7→6 — draai met --write-baseline":
     de pin in `scripts/verify-conventions.datagates.json` staat op 7, de code heeft er 6. Nagegaan op
     `origin/main` (`ed2f919c5`, 9 november 2026): daar staat dezelfde melding, dus niet uit #847. Voorstel: in een
     eigen kleine PR `node scripts/verify-conventions.mjs --write-baseline` draaien en de nieuwe pin committen. — B

1005. **VERVOLG: de vaste browserroute bewaakt de exportwacht op nieuwe kolommen niet.** `GanttReportStudio.tsx`
     wacht vóór een PDF-export tot een net gekozen kolom op het papier staat (`columnsPending`, rond :200, :462,
     :470). Zonder die wacht kan de PDF de kolomlijst van vóór de laatste keuze krijgen. Code-review ronde 5 van #847
     (GPT-6.1-Sol): met de twee `columnsPending`-voorwaarden weggehaald blijft `tests/browser/report-studio.spec.ts`
     groen (exit 0); een losse proef die exporteert in dezelfde taak als de kolomkeuze wordt rood (de PDF mist
     Kalenderdagen). Die proef leest de PDF met `pdftotext`, dat de CI niet heeft. Voorstel: neem de proef op in de
     bestaande route en lees de kolomkoppen uit de PDF zonder `pdftotext` (bijv. met de PDF-tekstlaag via pdf.js of
     de exportopties die de bouwer ontvangt). — B

1062. **VERVOLG: zoeken en Enter in de kolomkiezer van de stap Kolommen voegt geen kolom toe.** Sinds *Kolom toevoegen*
     het kolomvenster van de tabel gebruikt (`ColumnsEditor.tsx:124`, `ColumnChooser.tsx:300` en `:316`), laat Enter in
     het zoekveld de kiezer open en voegt de enige treffer niet toe. De oude eigen kiezer van #847 deed dat wel. De
     treffer is nog met Tab en Enter bereikbaar. Code-review ronde 6 van #847 (GPT-6.1-Terra): bevestigd in de app met
     `Calendar days`. Voorstel: geef de gedeelde kiezer een Enter-route naar de eerste treffer (dan ook in de tabel) en
     controleer die in de bestaande route van `tests/browser/report-studio.spec.ts`. — B

1063. **VERVOLG: een versleept stapvenster houdt zijn plaats bij een taalwissel naar een RTL-taal.** De plaats van het
     zwevende stapvenster (`studioChrome.tsx:147`) volgt een wisseling van de schrijfrichting terwijl het open staat
     niet. Na een taalwissel naar bijv. Arabisch bedekte het venster de zijbalk en de exportknop; sluiten en opnieuw
     openen herstelt het. Code-review ronde 6 van #847 (GPT-6.1-Sol): bevestigd met een taalfixture. Voorstel: reken
     de plaats opnieuw uit (of zet het venster terug) als `dir` verandert. — B

1064. **VERVOLG: de regressiestap voor schuifjes bij geforceerde kleuren meet de zichtbaarheid maar half.**
     `tests/browser/auto-calc-after-edit.spec.ts:80` controleert alleen `appearance` en dat `outlineStyle` niet `none`
     is. Met een tijdelijke regel die de focusrand 0 px breed maakt, blijft de stap groen. De stap meet ook niet of de
     schuif zichtbaar is, of hij de focus echt heeft en of Pijl Links de waarde verandert. In de app zelf zijn baan,
     knop en focusrand (1 px) wel zichtbaar. Code-review ronde 7 van #847 (GPT-6.1-Sol en GPT-6.1-Terra). Voorstel:
     controleer in dezelfde stap een positieve `outlineWidth`, `toBeFocused()`, `toBeVisible()` en de
     waardeverandering. — B

1350. **VERVOLG: de kolomtooltip blijft staan als de bron van buitenaf wisselt.** Staat de focus op een kolomrij bij
     *Zoals de weergave* en verandert de bron via een ander venster (`StorageEvent`) naar *Alle taken*, dan verliest de
     rij `data-tooltip-instant`, maar blijven de tooltip en `aria-describedby` staan, ook na Tab. `onFocusOut` in
     `src/components/common/Tooltip.tsx:162` ruimt alleen op als het element dat attribuut nog heeft
     (`ColumnsEditor.tsx:195`). Een bronwissel in het tabblad zelf ruimt wel op. Code-review ronde 1 van #877
     (GPT-6.1-Sol): bevestigd in de app. Voorstel: ruim de tooltip ook op als zijn trigger de tooltipfunctie
     verliest. — B

1351. **VERVOLG: de legendaregel "Kritiek pad (rand)" is in elke taal Nederlands.** De sleutel `legend.criticalOutline`
     staat in geen enkel taalbestand; `reportStudio/useStudioPrintOptions.ts` valt
     terug op de `defaultValue` 'Kritiek pad (rand)'. Een Engelse afdruk met balkkleuren *Per taak — automatisch*
     toont dus een Nederlandse legendaregel. Gezien bij het verwerken van ronde 1 van #877 (grep op main en de
     branch). Voorstel: voeg de sleutel toe aan `report.json` (nl + en) en haal de `defaultValue` weg. — B

1352. **VERVOLG: twee commentaren beschrijven nog het oude contract van de balkkleuren.**
     `reportStudio/useStudioPrintOptions.ts:62` zegt dat het rapport zonder eigen keuze de schermkleur gebruikt, en
     `src/types/barColor.ts:9` noemt `BarColorSelection` één keuze voor scherm én rapport. Sinds #877 heeft het rapport
     altijd een eigen keuze (standaard het kritieke pad) en volgt het alleen bij *Zoals de weergave* het scherm.
     Code-review ronde 2 van #877 (GPT-6.1-Sol). Voorstel: haal de achterhaalde bijzin weg en beschrijf het type als
     het gedeelde keuzetype. — B

1353. **VERVOLG: de browserstap voor vaste rapportkleuren vergelijkt geen getekende balkkleuren.**
     `tests/browser/report-studio.spec.ts:760` leest vóór en na de schermwissel alleen de legendaregel *Kritiek pad
     (rand)*. Die regel staat zowel bij automatische kleuren als bij categoriekleuren, dus een gelijkblijvende
     balkvulling meet de stap niet. Ook de overname van een gelijke layoutkleur en het opnieuw kiezen van de getoonde
     kleur (de twee BLOKKEERT uit ronde 1) hebben geen eigen stap. Code-review ronde 2 van #877 (GPT-6.1-Sol); in de
     app zelf gecontroleerd en in orde. Voorstel: vergelijk in dezelfde route `fill` en `stroke` van de balken op het
     papier, en voeg die twee routes toe. — B

1354. **VERVOLG: de exportknop heeft op de twee rapportschermen een andere naam.** Bij de Gantt-afdruk heet hij
     "PDF exporteren" (`report.json` › `studio.export.button`), bij de andere rapporttypen "Exporteer PDF"
     (`report.json` › `exportPDF`, `src/components/panels/ReportPanel.tsx`). In het Engels zijn ze gelijk
     ("Export PDF"). Gezien bij het weghalen van de flag `reportRedesign` (#817).
     Voorstel: één tekst voor beide knoppen. — S

1356. **VERVOLG: browserdekking van het Resourcediagram en van bedrijfsnaam en legenda in de PDF is weg.** Met
     `tests/browser/resource-gantt-report.spec.ts` (#893) verdwenen de controles op wat *Taken zonder resource
     meenemen* en *Groeperen op resourcetype* met de rijen doen, en op de melding bij weggevallen toewijzingskolommen
     en bij een lege periode. `report-studio.spec.ts` klikt beide schakelaars wel, maar toetst alleen de opgeslagen
     waarden. Ook de controle dat een actuele bedrijfsnaam en een uitgeschakelde legenda in het voorbeeld én de PDF
     staan, is weg. Code-review rondes 1 en 4 van #893 (GPT-6.1-Terra). Voorstel: zet gerichte stappen terug in de
     bestaande route van `report-studio.spec.ts`. — B

1357. **VERVOLG: geen browsercontrole meer voor een papier met meerdere rijen en kolommen van vellen.** De verwijderde
     specs van het oude voorbeeld controleerden een rapport met meerdere rijen én tijdlijnkolommen, en 200 taken na
     scrollen en een andere venstergrootte. De nieuwe voetstap ziet twee vellen naast elkaar in één rij. Het
     SVG-papier virtualiseert nog steeds pagina's (`reportStudio/ReportPaperView.tsx:244`). Code-review ronde 1 van
     #893 (GPT-6.1-Terra). Voorstel: een stap met meerdere rijen en kolommen die na scrollen en hertekenen de
     zichtbare pagina's controleert. — B

1358. **VERVOLG: in twee vensters wint de laatste wijziging van hetzelfde rapportveld.** Elke klik op het
     Rapport-tabblad schrijft alleen de velden die hij wijzigt (`patchReportSettings` in
     `src/utils/reportSettings.ts`), bovenop wat op dat moment opgeslagen staat. Wijzig je in twee vensters (of in het
     venster en via de host) hetzelfde veld, zoals de kolomlijst of de balkkleuren, dan blijft alleen de laatste
     wijziging staan; de lijst van het andere venster gaat niet per item samen. Met één venster en werkende opslag is
     geen verlies bekend. Gezien bij het ombouwen naar één gedeelde stand (#893). Voorstel: alleen
     oplossen als planners echt in twee vensters aan hetzelfde rapport werken. — S

1359. **VERVOLG: een keuze die de opslag weigerde, komt na herstel pas bij de volgende klik in de opslag.** Kan de
     opslag niet schrijven (vol of geblokkeerd), dan blijft de keuze in de sessie (`pending` in
     `src/utils/reportSettings.ts`). Werkt de opslag weer, dan bewaart pas de volgende wijziging in een rapport haar mee.
     Herlaad je de app daarvoor, dan is de keuze weg en staat de oude bewaarde keuze er weer. Gerichte review van #893
     (GPT-6.1-Sol), ook met een echt volle `localStorage` in Chromium. Voorstel: bewaar de openstaande keuzes opnieuw
     bij een volgend moment waarop de opslag weer werkt, bijvoorbeeld bij het terugkeren naar het tabblad. — B

1360. **VERVOLG: resten van het oude paneel in de rapportcode.** Het commentaar bovenaan
     `src/components/panels/reports/reportFormPrimitives.tsx` noemt nog het Gantt-/resourcediagramblok in `ReportPanel`,
     en de varianten `w-20` en `spaced` hebben geen aanroeper meer. Ook `src/services/print/printPreview.ts` (rond :816
     en :1018) verwijst nog naar het oude paneel. Code-review ronde 7 van #893 (GPT-6.1-Terra). Voorstel: varianten
     en verwijzingen weghalen. — B

1361. **VERVOLG: een schrijfactie die de host bewust tegenhoudt, komt later toch in de opslag.** Ingebed houdt
     `writeLocal` (`src/utils/settingsStore.ts`, `siteHostSettingWriteHeld`) een schrijfactie tegen zolang een laat
     antwoord van de host nog niet is toegepast. `patchReportSettings` (`src/utils/reportSettings.ts`) zet zo'n keuze
     in `pending`, en de volgende schrijfactie die lukt, bewaart haar alsnog over de waarde van de host. Proef met een
     hostfixture (A1 van de host, tegengehouden A2 komt na vrijgeven en een andere klik in de opslag). Alleen ingebed,
     met een host. Code-review ronde 8 van #893 (GPT-6.1-Terra). Voorstel: een bewust tegengehouden schrijfactie niet in
     `pending` zetten. — B

1363. **VERVOLG: na een leesfout blijft de gekozen layout van het rapport ongeladen, en toont het rapport alle
     taken.** `useReportLayouts` (`src/components/panels/reportStudio/useReportLayouts.ts`) laadt bij een leesfout niet en
     probeert het na herstel niet opnieuw. `GanttReportStudio.tsx` (rond :275) gebruikt dan alle taken, zonder melding,
     en de PDF-export wacht niet op de layout. Pas naar Start en terug laadt de layout weer. De keuze zelf blijft
     bewaard. Alleen met een kunstmatige leesfout gezien. Gerichte review van #893 (GPT-6.1-Sol, ronde 3) en
     code-review ronde 9 (GPT-6.1-Terra), beide [BEVESTIGD] [BLOKKEERT]; als VERVOLG ingedeeld omdat het alleen bij een kunstmatige leesfout gebeurt
     (projectleiding, 11 november 2026). Voorstel:
     laad opnieuw zodra de opslag weer te lezen is, en exporteer niet zolang een gekozen layout niet geladen is. — B

1364. **VERVOLG: de browserstap voor een leesfout bij de layouts toetst alleen de bewaarde id.** De stap in
     `tests/browser/report-studio.spec.ts` (rond :735–765) wacht 50 ms en twee frames en controleert daarna alleen de
     opgeslagen `layoutId`, niet de aangevinkte layout en de rijen op het papier (zie 1363). Gerichte review van #893
     (GPT-6.1-Sol, ronde 3) en code-review ronde 9 (GPT-6.1-Terra). Voorstel: wacht op een waarneembare geweigerde
     lezing en controleer na herstel ook layout en rijen. — B

1365. **VERVOLG: een geslaagde layoutopslag met een mislukte controle-lezing meldt "niets veranderd".**
     `updateLayouts` (`src/utils/settingsStore.ts`, rond :584) schrijft de layouts en leest ze terug; mislukt alleen die
     controle-lezing, dan staat de wijziging wel in de opslag, maar `layoutsNotSaved`
     (`src/components/viewControls/layoutsNotSaved.ts:10`) meldt dat er niets veranderd is. Slaat de gebruiker in het
     filtervenster (`FilterDialog.tsx`, rond :346) daarna opnieuw op, dan komt het filter er twee keer in, met een
     nieuwe id. Alleen met een kunstmatige leesfout direct na een geslaagde schrijfactie. Review van #905
     (GPT-6.1-Terra ronde 4 en GPT-6.1-Sol ronde 4, beide BEVESTIGD). Voorstel: onderscheid "niet geschreven" van "niet
     te controleren" en meld het tweede anders, of maak opnieuw opslaan idempotent. — B

1366. **VERVOLG: testgaten bij het opslaan van layouts onder een opslagfout.** Geen test dekt: een schrijffout vanuit
     het layoutvenster, opnieuw opslaan na herstel van de opslag, verwijderen tijdens een opslagfout, en de overgang
     van een geslaagde schrijfactie naar een mislukte controle-lezing (zie 1365). Review van #905 (GPT-6.1-Sol,
     ronde 4, BEVESTIGD). Voorstel: voeg deze stappen toe aan de bestaande routes in
     `tests/browser/layout-presets.spec.ts` en `tests/planning/check-layout-presets.ts`. — B

964. **VERVOLG: de notitie bij "datums zoals opgeslagen" gaat mee in elke envelop.** `buildEnvelope`
     (`src/services/mcp/tools/runtime.ts:120–125`) zet `scheduleNote = DATES_AS_RECORDED_NOTE` (361 tekens) in
     elk antwoord zolang `datesAsRecorded` aan staat. Gemeten in #836 met de echte dispatcher: zo'n antwoord is
     over de lijn ongeveer 750 tekens langer (`planner_get_project_info` 4.226 → 4.978, `planner_list_documents`
     822 → 1.680), want de envelop staat er twee keer in (punt 900). Een XER-sessie van 30 aanroepen kost zo ruim
     22.000 tekens over de lijn, ongeveer 11.000 als data. Voorstel: de tekst één keer per document, daarna alleen
     de vlag `datesAsRecorded: true`. Uit council-ronde 7 van #836 (Claude Opus 5.5, xhigh, BEVESTIGD). — B

958. **VERVOLG: na een bereikte mijlpaal start de opvolger op de dag dat de voorganger pas eindigt.** Gezien in
     proef (h) van #836, met de echte dispatcher. Keten Ruwbouw → mijlpaal "Ruwbouw gereed" → Dak dicht, alle drie
     FS; statusdatum 14 april 2027. Ruwbouw kreeg `actualFinish: "2027-04-14"` en eindigt op 14 april 16:00. De
     mijlpaal kreeg `completion: 100` en `actualFinish: "2027-04-14"` (zonder tijd) en staat op 14 april 07:00.
     Dak dicht start daardoor op 14 april 07:00, terwijl de gebruiker "het dak begint morgen" zei. Vóór de update
     stond de mijlpaal op de werkdag ná Ruwbouw (7 april 07:00, na 6 april 16:00). Vermoeden: een datum zonder tijd wordt bij een
     mijlpaal het begin van de dag, bij een taak het einde. Niet nagegaan in de code. Voorstel: bij een mijlpaal met
     een FS-voorganger die dezelfde dag eindigt, de datum zonder tijd op het einde van die dag zetten, of melden.
     — B (de start op 14 april, twee keer gezien), S (de oorzaak)

959. **VERVOLG: het overzicht en het kritieke pad tonen geen `deadline`, dus een agent vindt de oorzaak van negatieve
     float niet.** Een taak krijgt negatieve float door een `deadline` verderop in de keten. Alleen
     `planner_get_task` geeft het veld (`src/services/mcp/tools/readTools.ts:645`). De rij van
     `planner_get_project_overview` (`:354–377`), van `planner_list_tasks` (`:459–478`) en van
     `planner_get_critical_path` (`:688–699`) heeft geen `deadline`, en `planner_list_tasks` heeft er geen filter
     voor (`:133`). Zo ook op #838 `fb3ee39c6`. Gezien in proef (j) van #836, twee runs met de echte dispatcher:
     Ruwbouw en Dak dicht hadden float −1 door de `deadline` op Dak dicht. Run 1 las alleen Ruwbouw en schreef
     "Er staat nergens een deadline"; run 2 meldde de −1, maar zocht de deadline niet op. Voor `constraint` en
     `constraint2` geldt hetzelfde (`:643–644`). In proef (k) van #836 had B een FNLT; run 1 en 2 lazen alleen
     taak A en schreven dat er geen deadline of constraint was. Sinds fixronde 10 leest de agent elke taak met negatieve
     float en haar opvolgers (`progress-update` §5); zo vond hij de FNLT wel (run 3 en 4). Voorstel: `deadline` en
     `constraint` in de rij van het overzicht of van het kritieke pad. Besluit orkestrator: dit nummer, in #836; het
     is een gedragswijziging in een tool, geen tekst. — B

1003. **VERVOLG: de controle van de skillkop laat een `description` door die geen tekst is.** `checkSkillFrontmatter`
     (`scripts/lib/agent-skills-check.ts:43`) leest elke waarde als tekst. `description: null`, `true` of `123` geeft
     daardoor geen fout, terwijl een echte YAML-lezer er `null`, een boolean of een getal van maakt. De twee huidige
     skills hebben een geldige tekstwaarde; de controle bewijst dus minder dan ze belooft. Voorstel: eis een niet-lege
     tekst tussen aanhalingstekens (of een vast formaat met twee tekstvelden) en voeg deze drie gevallen als
     negatieve test toe. Uit de eindreview van #836 (GPT-6.1-Sol, xhigh, BEVESTIGD, VERVOLG). — B

1004. **VERVOLG: bij `te_groot` op de voortgangsskill wijst de uitweg niet naar die skill.** Is `part: "progress-update"`
     te groot voor de SuperCloud-limiet, dan adviseert de melding in `src/services/mcp/siteAppTools.ts:125` hetzelfde
     part opnieuw, en de enige download-URL is die van de opbouwgids. `part: "guide"` past wel, maar bevat geen
     voortgangsregels. De test (`tests/mcp/cases-site-app-tools.ts:295`) controleert bij een te grote voortgangsskill
     alleen de opbouwroute. Nagespeeld met een voortgangsskill van 40.000 tekens. Met de huidige bestanden (±2.800
     tekens) gebeurt dit niet. Voorstel: noem ook de publieke URL van `skills/progress-update/SKILL.md` en test de
     uitweg vanuit dat part. Uit de eindreview van #836 (GPT-6.1-Sol, xhigh, BEVESTIGD, VERVOLG). — B

953. **VERVOLG: een externe opvolger kan de naam achter een balk bedekken.** `drawTaskBars` tekent de externe
     ghost-balken (`drawExternalGhosts`) ná de balk en zijn naam (`src/engine/renderer/GanttRenderer.ts`, de lus in
     `drawTaskBars`). Begint een externe opvolger vlak achter de balk, dan ligt de half doorzichtige ghost over het begin
     van de naam. Dit geldt voor elke naam die `drawOutsideBarName` rechts achter een balk zet: taak, samenvatting en
     hammock. Het is dus niet nieuw met #842. Voorstel: teken de naam ná de ghosts, of laat de naam voorbij een externe
     opvolger beginnen. Uit de review van #842 (Terra, VERVOLG). — S

954. **VERVOLG: geen browsertest voor dubbelklik en tooltip op de naam achter een balk.** Sinds #842 herkennen klik,
     dubbelklik, tooltip en rechtsklik ook de naam rechts achter de balk (`GanttRenderer.getTaskNameAt`, gebruikt in
     `useGanttPointerCoordinator.ts` en `GanttCanvas.tsx`). `tests/browser/gantt-pointer-priority.spec.ts` ("naam over
     de balk bij de rand") bewijst met echte muisgebaren: slepen en Shift-slepen vanaf de naam verzetten niets, een klik
     selecteert, een rechtsklik geeft het taakmenu. Een dubbelklik (taak openen), de taaktooltip en de cursor boven de
     naam zijn alleen in de renderer-hittest (`check-gantt-label-ellipsis.ts`) gedekt. Voorstel: twee stappen in
     hetzelfde scenario. Uit de review van #842 (GPT-6.1-Sol, xhigh, VERVOLG). — B

955. **VERVOLG: in het tweede tijdlijnpaneel werkt alleen selectie op de naam achter een balk.** `handleSecondaryClick`
     (`src/components/canvas/GanttCanvas.tsx`) selecteert via de balk of de naam (`getTaskNameAt`). Hover zoekt daar
     alleen baselines (`handleSecondaryMouseMove`) en er is geen `onDoubleClick`: geen taaktooltip en geen taak openen,
     ook niet op de balk zelf. Dat zat al in main. Voorstel: hover en dubbelklik van het hoofdpaneel ook in het tweede
     paneel aansluiten. Uit de review van #842 (GPT-6.1-Sol, xhigh, ronde 2, BEVESTIGD, VERVOLG). — B

956. **VERVOLG: een dubbelklik op de tijdschaal kan een bedekte taaknaam openen.** `onDoubleClick` in
     `src/components/canvas/hooks/useGanttPointerCoordinator.ts` controleert de grens van de kop niet, en
     `GanttRenderer.getTaskNameAt` rekent de rij uit de y-positie, ook onder de kop. Na verticaal scrollen ligt de naam
     van een taak dan onder de tijdschaal. Proef: 21 taken, rijhoogte 28, kophoogte 60, `scrollY=20`; een dubbelklik op
     (53, 54) opent taak S. Op main opent daar niets. Voorstel: `if (y < headerHeight) return;` vóór de hit-tests,
     met `headerHeight` in de afhankelijkheden van de callback. Uit de review van #842 (GPT-6.1-Sol, xhigh, ronde 5,
     BEVESTIGD, VERVOLG). — B

957. **VERVOLG: de naam van een hammock of samenvatting verdwijnt ineens bij de linkerrand.** `drawHammockBar` en
     `drawSummaryBar` (`src/engine/renderer/GanttRenderer.ts`) stoppen bij `x2 < 0`, nog vóór de naam. Bij een balkeinde
     op x = 0 begint de naam op x = 14; bij x = -1 tekent de functie niets meer, terwijl de naam op x = 13 nog zichtbaar
     zou zijn. Bij horizontaal scrollen springt de naam dus weg. Een gewone taakbalk stopt bij `x2 + spelingsband < 0`
     (`drawTaskBar`); zonder speling geldt daar hetzelfde. Voorstel: laat de grens ook de naamruimte meetellen (`x2 + ARROW_STUB + OUTSIDE_LABEL_GAP +
     naambreedte < 0`), of teken de naam los van de balk. Uit de review van #842 (Terra, ronde 5, BEVESTIGD, VERVOLG). — B

1071. **VERVOLG: oude Lucide-configuratie na het standaard maken van B2.** `vite.config.ts` bevat nog de
      bundelregel voor `lucide-react`; `eslint.config.js` maakt nog een uitzondering voor het verwijderde
      `src/components/icons/lucideMapping.ts`. Beide zijn ongebruikt. Voorstel: verwijder die twee blokken;
      behoud het algemene verbod op nieuwe Lucide-imports. Ook het commentaar bij `.rs-panel-icon` in
      `src/components/panels/reportStudio/reportStudio.css` beschrijft nog de verwijderde Lucide-route;
      de CSS zelf spiegelt B2 correct en herstelt de richting bij RTL. Voorstel: verwijder alleen die oude
      uitleg. Uit de reviews van B2 standaard en de merge met main, Terra xhigh, BEVESTIGD en zelf in
      de bron nagezien. — B

1072. **VERVOLG: iconencheck dekt de verdwenen URL-keuze niet.** `tests/planning/check-icon-family.ts`
      noemt ontwikkel-URL's, maar zet geen `?icons=` en controleert de uitkomst van `loadFeatureFlags()` niet.
      De check tekent wel elk B2-id in twee maten na beide oude opslagwaarden. De URL-route is uit de bron
      verwijderd. Voorstel: beperk de omschrijving of controleer de opslaguitkomst en de oude URL-invoer.
      Bovendien controleert het bestaande RTL-scenario in `tests/browser/tabstrip-scroll-arrows.spec.ts`
      alleen de id van de pijlen, niet hun berekende spiegeltransformatie. De aanroep en CSS spiegelen nu wel.
      Voorstel: voeg een transformatiecontrole toe aan hetzelfde scenario. Uit de reviews van B2 standaard,
      Terra en Sol xhigh, BEVESTIGD en zelf in de bron nagezien. — B

1073. **VERVOLG: voorbeeldextensie heeft een eigen lijsticoon zonder B2-id.**
      `examples/extensions/voorbeeld-takenlijst-importer/manifest.json` levert een eigen SVG met drie regels
      en punten; `ExtensionManagerPanel.tsx` toont hem op de extensiekaart. De vorm lijkt op Lucide, maar
      die herkomst is niet bewezen (VERMOED, zekerheid midden). Eigen SVG's horen bij het extensiecontract;
      de B2-id-tabel mist geen tekening. Geen ontwerp vervangen zonder besluit. Uit de review van B2
      standaard, Terra xhigh; de SVG en de aanroep zijn zelf nagezien. — S

1074. **VERVOLG: constante klassetekst staat nog als template-expressie.** De aanwijzing voor een verouderd
      histogram in `src/components/canvas/GanttCanvas.tsx` voegt de constante tekst
      `inline-flex items-center gap-1` nog via een template-expressie toe. Voorstel: één gewone klassetekst.
      De getekende UI verandert daardoor niet. Uit de review van B2 standaard, Terra xhigh,
      BEVESTIGD en zelf in de bron nagezien. Meer restanten van dezelfde ombouw (review Opus xhigh op
      `ae7e288b2`, BEVESTIGD): `{(…)}` in `BaselineOverlaySplitButton.tsx:85`, `DataGridCore.tsx:629` en
      `FullTaskGrid.tsx:945`; `{<>…</>}` in `BaselineDialog.tsx:121`; `{<button…>}` in
      `TaskConstraintFields.tsx:107`; `('var(--theme-text)')` in `TaskDependenciesSection.tsx:348`;
      `(<Icon …/>)` in `ribbonWidgets.tsx:494`. — B

1075. **VERVOLG: twee CSS-waarschuwingssymbolen lopen buiten B2 om.** `src/styles/globals.css` bevat
      bij `.alert--warning::before` en `.badge--amber::before` de paden van Lucide `triangle-alert` 0.575.0.
      Deze staan onder meer bij voortgang importeren (`ProgressImportDialog.tsx`) en afwijkende
      rekenprofielen (`SchedulingProfileSection.tsx`). Zelf vergeleken met de openbare Lucide-bron.
      Dit stond al op main en geeft geen nieuw functioneel probleem. Voorstel: later de bestaande B2
      `status.warning` gebruiken; geen nieuw ontwerp maken. Uit de review van B2 standaard, Sol xhigh,
      BEVESTIGD. — B

1200. **VERVOLG: verouderd commentaar na B2 standaard.** `tests/browser/ribbon-toggles.spec.ts:111` (de tak
      `( ▾)?` is dood), `tests/browser/tabstrip-sluitknop-midden.spec.ts:28`, `tests/planning/check-icon-accent-text.ts:176`
      (het commentaar hoort bij een `continue` die weg is) en `src/components/viewControls/layoutIcons.tsx:30`
      ("Vóór B2 … 20 px"). Voorstel: commentaar bijwerken of weghalen. Uit de review van B2 standaard, Opus, BEVESTIGD. — B

1201. **VERVOLG: opruimwerk na B2 standaard.** De parameter `stored` van `loadFeatureFlags`
      (`src/utils/settingsStore.ts`) geeft zijn invoer ongewijzigd terug; het registeritem kan gewoon
      `parseFeatureFlagValues` gebruiken. De lus over opgeslagen waarden in `tests/planning/check-icon-family.ts`
      tekent twee keer hetzelfde, want `Icon` leest geen vlag meer. `masterFor` met de alias `ICONS` in
      `src/components/icons/Icon.tsx` kan één uitdrukking worden. `plain` in `tests/browser/statusbar-rows.spec.ts`
      haalt nog een ⚠-teken weg dat de statusbalk niet meer toont. Uit de review van B2 standaard, Opus,
      BEVESTIGD. — B

1202. **VERVOLG: twee schermafbeeldingen boven de richtlijn.** `artifacts/b2-standaard/rapport-licht.png` (167 KB)
      en `rapport-donker.png` (161 KB); de richtlijn is ongeveer 150 KB. Voorstel: verkleinen. Uit de review van
      B2 standaard, Opus, BEVESTIGD. — B

1203. **VERVOLG: statusbalktest herkent het Gantt-canvas niet zelf.** `tests/browser/statusbar-rows.spec.ts` wacht tot
      het klikpunt twee keer gelijk is en op een canvas ligt. Dat bewijst geen rust bij een latere indelingswijziging,
      en elk canvas telt mee, niet alleen de Gantt. Voorstel: controleer dat het element bij het Gantt-canvas hoort,
      of klik opnieuw als de selectie ontbreekt. Uit de review van B2 standaard, ronde 2, Opus, VERMOED (laag). — S

1204. **VERVOLG: "klik en houd het versienummer vast" klopt niet met de muis.** De regel in AGENTS.md (Feature flags)
      zegt "klik en houd het versienummer vast", maar muisknop vasthouden opent het blok Experimenteel niet: de knop
      reageert alleen op losse klikken met hoogstens 0,5 s ertussen (`SettingsPanelContent.tsx`, `activateVersion`).
      Enter vasthouden werkt wel, door toetsherhaling. De tekst is door Ethan goedgekeurd en blijft staan; een andere
      tekst (bijv. "klik 5 seconden snel achter elkaar") ligt bij wrakko. Uit de review van #879, Opus, BEVESTIGD. — B


1450. **VERVOLG: sorteren op een activiteitscode volgt de waardevolgorde niet, groeperen wel.** Sorteren gebruikt de
      gewone veldresolver (`src/engine/view/filterEval.ts`, geeft het waarde-id terug) en vergelijkt dus op id;
      alleen de groepsbanden gebruiken de plek van de waarde in het type (`src/engine/view/visibleRows.ts`). Na het
      herordenen van de waarden in Codes & velden (#885) blijft oplopend sorteren dus op id staan. Gedrag bestond al
      op main. Een eventuele reparatie hoort in de bestaande sorteersleutel, zonder nieuwe cache. Uit de review van
      #889, Sol, BEVESTIGD. — B

1451. **VERVOLG: browsertests dekken de keuzelijst in het eigenschappenpaneel en in de tabel niet.** De planningscheck
      `check-code-value-volgorde.ts` toetst de veldcatalogus en de kolomdefinitie; het browserblok in
      `structure-dialog-undo.spec.ts` toetst de knoppen, de storevolgorde en undo. De echte keuzelijst van
      `TaskCodesFieldsSection` en van de tabelcel volgt de volgorde in de code (`type.values`) maar is niet in de
      browser bewezen. Uit de review van #889, Sol, BEVESTIGD. — B

1452. **VERVOLG: activiteitscodes worden niet geëxporteerd naar XER, P6 XML of MSPDI.** `xerWriter.ts` telt ze als
      verlies (`lose('activityCodes', …)`); de P6 XML- en MSPDI-writers krijgen de definities niet en schrijven de
      taakcodes niet. Daardoor kan de nieuwe volgorde (#885) alleen via IFC (en XER-import via `seq_num`) mee. Bestaand
      verlies op main; wie de export bouwt (ACTVTYPE/ACTVCODE met `seq_num`, P6 `ActivityCode`, MSPDI-opzoektabel)
      neemt de volgorde mee. Uit de review van #889, Sol, BEVESTIGD. — B

1206. **VERVOLG: browserproef van de IFC-schakelaar leest de geschreven eigen planning niet terug.**
      `tests/browser/settings-tabs.spec.ts` bewijst na Ctrl+S met een stijgende `lastModified` dat het
      ongewijzigde eigen bestand echt is geschreven. Daarna vergelijkt de proef de taken in de levende
      appstate. Een writer die een taak weglaat zonder die appstate te veranderen, wordt hiermee niet
      ontdekt. Er is geen dataverlies aangetoond. Voorstel: lees in hetzelfde scenario de geschreven IFC
      terug en vergelijk de opgeslagen taken met de stand vóór Ctrl+S; geen nieuw browserscenario nodig.
      Uit de review van de vervolgwijziging op #879, GPT-6.1-Sol xhigh, BEVESTIGD (zekerheid hoog),
      VERVOLG. Zelf de assertions nagezien. — B

1453. **VERVOLG: het waarde-id naast een dubbele codetekst deelt de naamruimte van de codetypen.** De extra property
      `<typenaam> #id` in `OPS_ActivityCodes` (`ifcWriter.ts`, #885) botst met een type dat zelf `<naam> #id` heet en
      een eigen waarde heeft: dan staat dezelfde propertynaam twee keer in één pset (schendt `UniquePropertyNames`;
      `checkIfcSchema` meldt het). OPS leest zo'n bestand wel goed terug; het gaat om een zeldzaam naamconflict. Fix:
      het id buiten de vrije naamruimte van de codetypen bewaren. Uit de review van #889, Sol, BEVESTIGD. — B

1454. **VERVOLG: de bewaking `readAsOwn` voor het waarde-id in de merge heeft geen regressietest.** `readAsOwn` in
      `src/services/ifc/foreign/mergeWriter.ts` (#885) laat de merge een vreemd lid `<codetype> #id` weigeren als de
      planning een codetype met die naam heeft. Zonder die regel schrijft de merge door en krijgt de taak bij herlezen
      de verkeerde waarde (bewezen door Sol). De bestaande proef in `check-ifc-foreign-preserve.ts` (Tower) dekt dit niet.
      Toe te voegen: een geldige bron zonder codetemplates met een vreemd `Later #id`, daarna codetype `Later` met twee
      gelijke codeteksten en de tweede gekozen ⇒ de merge weigert met `vreemd-lid`. In dezelfde proef kan de ongebruikte
      `firstId` weg. Uit de review van #889, Sol, BEVESTIGD. — B

1455. **VERVOLG: een codetype hernoemen laat de merge weigeren (`merge-needs-phase2`).** `Status` → `Nieuwe status` op een
      bestand met een vreemd deel: de enumeratie en het propertytemplate krijgen door de naamkoppeling in
      `lossCheck.ts` (rond regel 613) geen tegenhanger. Bestaat ook op main (ook zonder dubbele codeteksten); de merge
      wordt nog niet vanuit Opslaan aangeroepen. Fix: hernoemen van codedefinities expliciet ondersteunen in de
      koppeling en de verliesverklaring. Uit de review van #889, Sol, BEVESTIGD. — B

1157. **VERVOLG: de foreign-merge weigert oude eigen minuutfracties conservatief.**
     Oude OPS-writers schreven een band met 450,5 minuten als `07:30.5:00`. De gewone lezer en
     opslag behouden die klok na de kalendertijdfix. Met een toegevoegd vreemd modeldeel weigert
     de experimentele merge deze vorm nog als `tijd-deels-gelezen`; de bron blijft intact.
     Bewijsbestanden: `periode-oude-minuutfractie.ifc` en `periode-oude-minuutfractie-v2026.8.1.ifc`.
     Richting: verruim de conservatieve vormenlijst met apart behoudsbewijs bij kalenderbewerkingen.
     Uit #897, CI en review ronde 3 (GPT-6.1-Terra, BEVESTIGD, VERVOLG). — B

1158. **VERVOLG: het precisiefoutbewijs voor crashherstel gebruikt geen echte browser-worker.**
     `check-recovery-worker.ts` test de getypeerde kalenderweigering met de echte writer en
     herstelbackend voor meerdere documenten. De afzonderlijke workergrens krijgt het foutantwoord
     via een transportdubbel; de daadwerkelijke browser-worker wordt niet van weigering tot
     herstelcommit doorlopen. Richting: één gericht werkelijk workertransportbewijs toevoegen.
     Uit #897, review ronde 4 (GPT-6.1-Terra, xhigh, BEVESTIGD, VERVOLG). — B

1159. **VERVOLG: een onmogelijke IFC-datum wordt bij openen stil genormaliseerd.**
     `2027-02-30T07:00:00` wordt ook op main als `2027-03-02T07:00` gelezen, zonder melding.
     Gewone opslag legt daarna `2027-03-02T07:00:00` vast zonder plannerbewerking. Dit is
     bestaande schuld buiten de lexerfix. Bewijs uit de Sol-review van #898 op aia:
     `/tmp/claude-1000/review-898-sol-r1/letterlijk-main.log`, in UTC en Europe/Amsterdam.
     Richting: kalendergeldigheid vóór normalisatie controleren en bronbehoud of een expliciete
     fout afspreken. Alleen geregistreerd op verzoek; niet opgelost in #894. — B

1133. **VERVOLG, bestaand op main: met `ifcForeignContent` uit beschermt de app gesloten vreemde doelen niet op inhoud.**
     De doelguard slaat de inhoudsscan bewust over voor de bestaande app-pariteit. Een gesloten modelbestand of
     IFC met alleen een externe pset kan dan door Opslaan als, export of AutoSave worden overschreven. De
     flag-uit-modelproeven in `check-ifc-foreign-target.ts` bevestigen dit bestaande gedrag; de rode fase-1c-proef
     bevestigt ook dat alleen een modelscan de gesloten pset niet beschermt. In headless hoort die uitzondering
     volgens T3 niet te bestaan. Geen uitbreiding van de appbescherming met flag uit in deze PR.
     Uit de bouw van fase 1c PR 4 (GPT-6.1-Sol via Codex, BEVESTIGD). — B

1134. **VERVOLG: de uitgebreide doelcontrole weigert zestien gemaakte eigen DATA-kopvormen die de lezer wel toelaat.**
     Met `ifcForeignContent` aan moet naast de modelcontrole ook `scanForeign` slagen. De bestaande
     `scannerWeigert`-groep uit `tests/planning/ifcDoelBestanden.ts` bevat kleine letters buiten de norm en gaten
     bij afdrukcodes, stuurtekens en ANCHOR; de gewone modelscanner liet de eigen varianten nog als doel toe.
     Opslaan als, CSV-export en AutoSave weigeren die nu veilig met 'unreadable', via handle en Tauri-pad.
     De 26 ondersteunde eigen kopvormen en de echte oude releasebestanden blijven schrijfbaar. Geen lexer- of
     lezerreparatie in #915; vlag uit blijft main. Hoort bij 1054/1061. Uit de bouw van #804 fase 1c PR 4,
     na de nieuwe werkwijze van de eigenaar (13 november 2026, GPT-6.1-Sol via Codex).
     Importgrens van de headless MCP-server (#1219, fase 2 PR 10b): vijftien gemaakte eigen vormen vallen daar bij het
     openen in stand 3 (niet vast te stellen), omdat de schrijfpoort van de kern (`textWriteCheck`) ze niet volledig
     leest: `data;` in kleine letters, een eigen bestand met STEP-ids vanaf 2147483648 en de dertien kapotte
     bestandsnamen uit `brokenNameFiles`. Main schreef ze; headless opent ze zoals main en weigert elke IFC-uitvoer met
     `VALIDATION`, zonder bestand en zonder back-up, met de melding dat de gebruiker zo'n bestand met alleen een planning
     in de app (de experimentele instelling uit) kan openen en opslaan. Een benoemde grens (besluit van de technisch
     eigenaar, na de review van #1219 ronde 2): Open Planner Studio schrijft die vormen zelf niet, de weigering is
     getypeerd en verliest niets, en deze grens geldt al voor de doelcontrole.
     Sinds herstelronde 3 van #1219 is "bewezen eigen" per slot: de gewone writer moet elk slot van elk stuk met een
     slottabel (`IFC_SLOT_TABLES`) teruggeven; voor de naam van het lopende werkschema telt ook de eerdere vaste waarde
     `Bouwplanning v1.0` van de eigen writer (besluit van Trias, herstelronde 4). Twee grenzen van de slottoets: een domeinslot van een stuk met eigen herkomst telt als gedragen (vergelijken zou 41 eigen bestanden uit
     stand 1 halen, door de omrekening naar minuten, herberekende datums en oude notaties), en stukken zonder slottabel
     op main (toewijzing, onderdelen van een kalender, psets, project, owner history, de andere relaties, de kop) toetst
     alleen de scan. Zie `docs/headless-mcp.md`, *Bewezen eigen, per slot*. — B

1588. **VERVOLG, gemaakte bron: een opgeslagen maar ongebruikt eigen taaktype laat ook ander werk weigeren.**
     Voeg in een kopie van de opgeslagen beginstand van PR 7d aan `TaskTypes.definitions` een extra
     `{ id, name }` toe zonder taakkoppeling. Open de bytes en wijzig alleen de projectbeschrijving.
     Main weigert al: de gewone writer laat ongebruikte definities weg, terwijl het terugzetten van de bronwaarde
     een andere planning geeft bij de onafhankelijke heropening (`customTaskTypes`). Geen nieuw verlies en geen
     regressie van 7d; gemeten met de verliescontrole van main 648a75c0d en de nieuwe controle. Een onbekend veld
     binnen een gebruikte definitie blijft bij ander werk wel letterlijk behouden; bij typegroei blijft het geweigerd.
     Ook met de andere toets van PR 12b weigert dit: `OPS_TaskTypes` is in de bron niet gedragen (de herleestoets (b)
     zet de bronwaarde terug), dus geldt de controle van main (`check-ifc-foreign-eigen-toets.ts`).
     Reproductie `1588 ongebruikte brondefinitie bij alleen projectbeschrijving` in
     `check-ifc-foreign-preserve.ts`; basisbewijs in `/tmp/fase1c-pr7d-bewijs/ongebruikt-main.log`. — B

1590. **VERVOLG (#804, structuur en opruimen): regel B is niet één gedeelde controle.**
     Regel A (`ownDefinitionsGrow`) is gedeeld door codes en taaktypes. Regel B (een bestaande waarde volgt een
     bewerking) staat er twee keer in eigen vorm: de typewissel via verwachte kaartparen en `ownMapGrows`, de actieve
     baseline in `explainActiveBaseline`. Beide zijn smal; de review vond geen ruimere vrijstelling. Gevonden door
     de review van #932. — B

1591. **VERVOLG (#804): de vormcontrole voor codetemplates in de verliescontrole blijft tot stap 5.**
     De lezer haalt codedefinities uit `OPS_StructureMeta` en gebruikt de templates (`IFCSIMPLEPROPERTYTEMPLATE`,
     `IFCPROPERTYENUMERATION`) alleen als terugval, dus volledig heropenen ziet een fout in die tweede vorm niet. Sinds
     PR 12a vangt controle (c) zo'n fout in de echte uitvoer (`eigen-uitvoer`, `check-ifc-foreign-eigen-uitvoer.ts`), en
     sinds PR 12b bereikt de verliescontrole `explainCodeDefinitions` in een gedragen `OPS_StructureMeta` niet meer. In een
     niet-gedragen `OPS_StructureMeta` (een bronwaarde van (b)) bewaakt hij de vorm nog. Open: hem
     weghalen in stap 5 van de overstap, als een meting laat zien dat main hem in een niet-gedragen groep niet meer nodig
     heeft. — B


1721. **VERVOLG (#949, controle 7g in `verify:docs`): ze verwart verboden woorden met verboden releasegedrag.**
     `scripts/verify-docs.ts` keurt elke `14:00` of `deadline` buiten de reparatieskill af, en stelt de hele
     reparatieskill ervan vrij. Gedraaid in het geheugen: `De release heeft geen deadline.` wordt afgekeurd; een
     toelichting in de releaseskill dat de reparatie om 14:00 stopt wordt afgekeurd; `Om 14:00 stopt ook de release`
     in de reparatieskill wordt geaccepteerd. Richting: de controle en de uitzondering beperken tot de bedoelde
     afspraken, niet tot een heel bestand. Gevonden door de review van #949 (Sol, ronde 2). — B

1722. **VERVOLG (#949, `ci.yml`): de cron op vrijdag 22:00 is overbodig naast de avondrun.** `.github/workflows/ci.yml`
     heeft `cron: '0 22 * * 5'` (`timezone: Europe/Amsterdam`); sinds 2026-11-06 start de geplande Trias-taak elke
     avond van maandag tot en met zaterdag om 22:00 zelf een browserrun op `main`. De cron levert op vrijdag een
     dubbele run op. Bewust niet aangepast in #949 (geen workflowwijziging in die PR). — S

1723. **VERVOLG (#949, `scripts/release-ci-check.mjs`): ze rekent nog vanaf "de laatste vrijdag 22:00".**
     `fridayEvening` en de melding `geen browserrun sinds vrijdag …` kennen alleen de vrijdagrun; de laatste
     browserrun vóór de maandagrelease is die van zaterdag 22:00. De gate pakt de laatste run sinds die vrijdag en
     werkt dus, maar naam, commentaar en de documentatie in `scripts/README.md` en `ci-release.md` noemen de vrijdag.
     Bewust niet aangepast in #949 (geen script- of gatewijziging in die PR). — S

1724. **VERVOLG (#949, reparatieskill en `ci-release.md`): de ingangstekst noemt nog de uitgeschakelde vrijdagtaak.**
     `.claude/skills/browsertests-repareren/SKILL.md:3` (de `description`: "Gebruik alleen wanneer de geplande
     vrijdagjob of de release-skill deze skill start") en `.claude/rules/ci-release.md:27` (vrijdag 23:30 als de taak
     die rode browserruns repareert) wijzen nog naar de vrijdagtaak die uitstaat; de ochtendreparatie van Trias (ma–za
     08:00) voert de skill nu uit. De sectie "Geplande taak (vrijdag, staat uit)" onderaan de skill (circa 54 regels)
     kan bij het opruimen terug tot één historische mededeling. Gevonden door de review van #949 (Sol, ronde 3). — B

1725. **VERVOLG (#949, reparatieskill): "Zaterdag na 23:50" wijkt af van de weekendstop van zaterdag 23:00.**
     `.claude/skills/browsertests-repareren/SKILL.md`, sectie "Stoppen om 14:00". De 23:50 komt uit de letterlijke
     prompt van de geplande ochtendtaak van Trias; de weekendstop van de eigenaar is zaterdag 23:00 tot maandag 01:00.
     Zet beide op dezelfde grens (23:00), in de skill én in die prompt. Gevonden door de review van #949 (Sol,
     ronde 3). — B

1810. **VERVOLG (#984, releasescript): bij hervatten met een nieuwere main worden de releaseteksten niet aangevuld.**
     `scripts/release/stappen.mjs`, `teksten` en de lus in `releasePrKlaarmaken`. Zodra notes, changelogkop en
     highlightblok bestaan, slaat `teksten` de tekstagent over; een nieuwe basis (main schoof op, of een hervatte
     release-PR) vernieuwt alleen de cijfers. Fixes die na de eerste tekstronde op main kwamen, ontbreken dan in notes,
     highlights en de documentatiecontrole. Richting: bij een gewijzigde inhoudsbasis de tekstagent de toegevoegde
     commits laten aanvullen. Gevonden door de review van #984 (Sol, ronde 2). — B

1750. **VERVOLG (#963, fs-scope voor lettertypen): het Windows-pad `C:/Windows/Fonts/**` is op Linux en macOS een
     relatief patroon, en niet gegarandeerd zonder effect.** `src-tauri/capabilities/default.json` (de drie
     scopes `fs:allow-read-dir`, `fs:allow-open`, `fs:allow-read-file`). Tauri voegt via `push_pattern` en
     `canonicalize_parent` (`tauri/src/scope/fs.rs`) ook een gecanonicaliseerd patroon toe. Bestaat onder de werkmap
     van de app een map `C:/Windows/Fonts`, of is `Fonts` daar een symlink, dan komt die map (of het doel van de link)
     in de scope van die drie opdrachten; voor `open` ook met `write: true`, binnen de rechten van het
     besturingssysteem. Vraagt een ongebruikelijke mapstructuur. Richting: de Windows-toestemming met het
     `platforms`-veld van een capability alleen op Windows laten gelden, de Unix-paden alleen op Linux/macOS.
     Gevonden door de review van #963 (Sol, ronde 1), via de broncode, niet uitgevoerd. — B (code)

1751. **VERVOLG (#963, `tests/planning/check-tauri-capability-scopes.ts`): de check bewaakt alleen `**` en backslashes,
     geen volledige globgeldigheid, en slaat scopepaden als string over.** Een patroon als `C:/Windows/Fonts/[` komt
     door alle drie de controles, terwijl de glob-parser het weigert (`invalid range pattern`) en daarmee dezelfde
     weigering van de hele opdracht geeft. De inventaris neemt alleen objecten met `path` mee; tauri-plugin-fs
     accepteert ook kale strings (`tauri-plugin-fs/src/lib.rs`), dus het oude kapotte patroon als string glipt erdoor.
     Controle 2 (Windows) voegt niets toe zolang elke backslash verboden is. Richting: beide invoervormen meenemen,
     controle 2 weghalen en de tekst beperken tot de bewaakte regressie; bouw geen tweede glob-parser in TypeScript.
     Gevonden door de review van #963 (Sol, ronde 1). — B

1757. **Wens (#804, herkomst): "laatst gewijzigd met Open Planner Studio" op een taak van een ander programma.**
     Wijzigt de planner een taak uit Bonsai of Synchro, dan blijft de herkomst zoals hij was (ontwerp §4.5; besluit van
     de eigenaar, 17 november 2026). De andere optie is niet gebouwd: de taak krijgt een eigen owner history met
     `LastModifyingApplication` = OPS, terwijl "gemaakt met" van het andere programma blijft en de gedeelde owner
     history heel blijft. Pas bouwen als een gebruiker erom vraagt. — S

1815. **VERVOLG (#804, 1131 stap 5a): een herstelrecord dat niet afgehandeld kan worden, blijft en meldt zich steeds.**
     Het record van een vervanging (`recovery[.<slug>].replace.<id>.json`) verdwijnt pas als er geen hulpbestand van de
     operatie meer staat. Een bestand onder een hulpnaam dat herstel niet mag wissen of terugzetten, blijft staan met
     zijn record: een andere inhoud, iets onleesbaars, een stap die faalt, en ook een `.ops-vorige` met de vorige
     versie naast een doel dat bestaat (ook na een crash vlak na stap 4, want de doelhash bewijst stap 4 niet; ronde 2
     van de review van #991). Bij elke start en elke keer dat dat bestand geopend wordt, komt dezelfde rode melding
     terug, tot de planner het bestand weghaalt of hernoemt. Een record dat
     zelf niet te lezen of ongeldig is, slaat de app over zonder melding (alleen een regel in de console); de
     hulpbestanden blijven dan ongemeld staan. Er gaat geen versie verloren. Gevonden bij het bouwen van 1131 stap 5a;
     aangepast in fixronde 1 van #991. Ook een record van vóór #1071 valt hieronder: tot #1071 mislukte Ctrl+S van
     een bestand met een gebouwmodel en een naam van ongeveer 230 bytes of meer in stap 3 (de hulpnaam werd te lang),
     en het record (versie 1) bleef staan zonder dat er een hulpbestand was. Na de update meldt elke herstelronde nog
     steeds die oude hulpnaam, en Automatisch opslaan slaat dat bestand over zolang het record er is
     (`pendingReplaceFor`). Richting: alleen voor een record van versie 1, en alleen als beide hulpnamen aantoonbaar
     ontbreken, het record wissen; een lees- of lengtefout is geen bewijs van afwezigheid. Gevonden door de review van
     #1071, ronde 4. — S (code)

1816. **VERVOLG (#804, 1131 stap 5a; #1057): een ingekorte kopienaam is minder goed te herkennen.**
     Sinds #1071 kort de app de doelnaam in de kopienaam ("versie van ander programma", "niet opgeslagen planning")
     in tot het geheel 255 bytes is. Sinds #1057 krijgt een bezette kopienaam een volgnummer, zodat twee kopieën in
     dezelfde minuut of twee lange doelnamen met hetzelfde begin elk een eigen naam krijgen. Wat open blijft: aan de
     ingekorte naam herkent de planner het doel minder goed. Lukt na 100 volgnummers geen vrije naam, dan blijft de
     versie onder zijn hulpnaam staan (1815). Gevonden door de review van #1071, ronde 4; bijgewerkt na de review van
     #1057. — S (code)
1832. **VERVOLG (#804, 1131 stap 5a): stap 5 van de vervanging volgt een symlink bij de vergelijking van de vorige versie.**
     Is de vorige versie (`save-<id>.ops-vorige-<id>`) intussen een symlink geworden, dan leest de vergelijking in stap 5
     (`replaceOwnFileBytes` in `src/services/fileAccess/ownFileReplace.ts`) de bytes achter die link, en haalt plugin-fs
     bij een toegestane verwijdering de linknaam weg. Er verdwijnt hooguit een linknaam, geen inhoud; het vraagt een
     derde partij die precies tussen stap 3 en stap 5 de hulpnaam vervangt. Richting: een aangetroffen link laten
     staan via de bestaande `leftOver`-uitkomst (de eindcontrole doet dat al met `lstat`). Gevonden door de review van
     #991, ronde 3. — B (review)
1833. **VERVOLG (#804, 1131 stap 5a, test): de Recent-proef leest de bron een keer extra buiten de geteste route.**
     In `tests/planning/check-ifc-own-file-replace.ts` leest de proef voor Recent met een afwijkende extensie de bron
     opnieuw met `readBytesFromRef`; die aanroep en haar import kunnen weg. De IPC-lezing, de bronhash in de store en
     het ruwe byte in de uitvoer bewijzen de regressie al. Gevonden door de review van #991, ronde 3. — B (review)

1836. **VERVOLG (#804, 1131 stap 5b, tekst): de melding van Automatisch opslaan zegt dat opslaan met een gebouwmodel
     nog niet kan.** `notifications.ifcForeignSaveBlocked` ("Dit bestand bevat een gebouwmodel; opslaan is nog niet
     mogelijk.") toont Automatisch opslaan één keer per document per sessie als het een document met een vreemd deel
     overslaat (`fileAutoSave.ts`). Sinds stap 5b kan Ctrl+S dat document wel opslaan; de zin klopt dan alleen nog voor
     Automatisch opslaan (en voor de flag uit na het openen). Er gaat niets verloren. Richting: een eigen zin voor
     Automatisch opslaan, met de teksten van stap 6 van 1131, of vervalt als Automatisch opslaan via de vervanging gaat.
     Gevonden bij stap 5b, uit de code. — B (code)
1837. **VERVOLG (#804, 1131 stap 5b): een tweede tabblad waarvan het lezen al vóór Ctrl+S begon, kan de oude versie
     krijgen.** Het openen op de desktop (`readOpenedTauriPath` in `tauriBackend.ts`: dialoog, neerzetten, Recent) wacht
     tot er geen projectbestand meer geschreven wordt, en de vervanging kijkt na de eerste herstelronde opnieuw of een
     ander open document het bestand als bron heeft. Begon het lezen van hetzelfde bestand al vóór de opslag en komt het
     tabblad pas na die tweede controle in de store, dan opent het met de oude bron terwijl het bestand de nieuwe versie
     krijgt. Er gaat niets verloren: Ctrl+S in dat tweede tabblad weigert dan met een melding (het eerste tabblad heeft
     het bestand als bron, en wat er staat is niet meer zijn bron), en Opslaan als blijft. Richting: het openen van een pad meldt zich bij de
     schrijfcoördinator zodat lezen en vervangen elkaar uitsluiten. Gevonden bij fixronde 1 van #1008, uit de code.
     Met de featureflag `ifcForeignContent` (#804, knownbug 1957) ziet de toets na het lezen dat het bestand al open staat
     en gaat de app naar het tabblad dat opsloeg; de oude bron komt dan niet in een tabblad (proef "1837: een al begonnen
     lezing …" in `check-ifc-own-file-replace.ts`, via Recent). Met de flag uit zoals hierboven. — S
1847. **VERVOLG (opruimen): de schooncontrole bij het sluiten bouwt de titels van alle tabbladen op.**
     `closeDocument(id, { onlyIfClean })` (`documentSlice.ts`) vraagt via `getOpenDocuments` de titel en het volgnummer
     van elk open document op om van één document de wijzigingsvlag te lezen. Eén zoekactie naar het doel-id, gevolgd
     door de wijzigingsvlag van het actieve document of die in de gevonden payload, volstaat; de volgorde (afronden,
     controleren, verwijderen) en de uitkomst blijven gelijk. De venstercontrole vóór `destroyWindow`
     (`appQuitController.ts`) blijft nodig. Sol-review ronde 3 van #1008: [BEVESTIGD] VERVOLG. — B

1890. **VERVOLG (#804 keuze 4, desktop): een bestand dat verschijnt tussen de bevestiging in de bestandskiezer en de terugkeer van de kiezer, kan Opslaan als vervangen.**
     *Opslaan als* op de desktop stelt direct na de terugkeer van de bestandskiezer vast wat er op het gekozen pad staat
     (`pickSaveTarget`: `lstat`, en een gewoon bestand helemaal gelezen). Dat geldt met de flag aan, voor elk document,
     ook een gewone planning; met de flag uit gaat Opslaan als langs de gewone kiezer van main. Was het pad toen leeg, een
     link of een map, dan houdt de opslag de exclusieve aanmaak; verschijnt er daarna iets, dan geeft die `target-exists`
     en de zin van een bestaande naam. Blijft open, vóór die vastlegging: de kiezer geeft alleen een pad door, geen
     bewijs van wat de planner bevestigde. Komt er tussen de bevestiging in het venster ("Vervangen?", of geen vraag bij
     een vrije naam) en de terugkeer van de kiezer een gewoon bestand op het pad, dan ziet de app het als bevestigd en
     vervangt ze het langs de vervanging van Ctrl+S (geen open tabblad, geen bron van een open document). Met de flag aan
     geldt dat sinds keuze 4, tweede deel, ook voor een bestand met een gebouwmodel of C/A/V-inhoud, en vanuit elk
     document. Het venster is kort (de terugkeer van de dialoog over IPC). Vanaf de vastlegging is het gebonden aan de
     gelezen versie (fixronde 1 en 2 van #1071): stap 2 vergelijkt het hele doel met die bytes vóór het opzijzetten.
     Dat verschil kan zich al tijdens het lezen voordoen: wisselt een ander programma het bestand terwijl stap 2 leest,
     dan kan de leeshandle nog de oude versie geven en slaagt de vergelijking. Wat dan, of tussen de vergelijking en het
     opzijzetten, onder de naam staat, komt opzij (`save-<id>.ops-vorige-<id>`); stap 5 vergelijkt die versie opnieuw en
     bewaart een afwijkende als kopie "(versie van ander programma …)", met een melding. Na de vergelijking van stap 5 blijft alleen de grens van de
     vervanging zelf (ontwerp §4.10: een schrijver met een al open handle, vóór het verwijderen van `.ops-vorige`, en
     knownbugs 1795 en 1799). Technisch vervolg: nagaan of de native kiezer de bevestiging en de oorspronkelijke
     doelidentiteit kan teruggeven. Een extra vraag van de app zelf is een productkeuze: de eigenaar koos één
     bevestiging. Gevonden door de review van #1019 (Sol, ronde 1). — S

2207. **VERVOLG (#804, tekst): na een crash tijdens Exporteren → IFC over een bestaande naam kan de bewaarde export
     "niet opgeslagen planning" heten.** De export vervangt een bestaand bestand langs dezelfde vervanging als Opslaan als
     (`replaceOwnPathWithRecovery` met `documentId: null`). Crasht de app nadat het tijdelijke bestand volledig geschreven
     is en voordat de export op de naam staat, dan bewaart de volgende start dat bestand als `<naam> (niet opgeslagen
     planning <datum tijd>).ifc`, dezelfde kopienaam als bij Opslaan als (`settleReplaceRemnants`,
     `ifcForeignReplaceUnsavedCopy`). Het vorige bestand staat dan nog op zijn naam (crash vóór het opzijzetten), of de
     volgende start zet het terug als het doel ontbreekt en de opzijgezette versie aantoonbaar die uit het record is. Er
     gaat niets verloren, maar het woord past niet bij een export: het tabblad kan al vóór de export opgeslagen zijn. Het
     herstelrecord weet niet of het een export was; een eigen naam vraagt een veld in het record. Voorlopige keuze P5 van
     de bouwopdracht van #1179; proef: de crashgevallen van Exporteren in `check-ifc-own-file-replace.ts`. — B

2208. **VERVOLG (#804, grens): een bestand dat een ander programma op de gekozen naam zet tussen de bevestiging in het
     venster en de eerste waarneming van die naam, kan Exporteren → IFC vervangen.** De kiezer (plugin-dialog) geeft alleen
     een pad terug, niet wat de planner in het venster bevestigde. De export bindt het doel daarom aan de versie die de app
     bij de eerste waarneming van de uiteindelijke doelnaam leest (`pickSaveTarget`: `lstat`, een gewoon bestand helemaal
     gelezen), zoals Opslaan als (1890); tijdstempels tellen niet mee (fixronde 2 van #1179). Stond er bij die lezing niets,
     dan blijft het de exclusieve aanmaak van main: een bestand dat daarna verschijnt, blijft staan, met
     `exportReplaceNewTargetOnly`. Wat binnen één stap moet gebeuren: een ander programma zet in dat venster (de terugkeer
     van de dialoog over IPC, bij een aangevulde extensie ook de aparte `exists`-toets van de kiezer, dan de `lstat` en de
     lezing) een gewoon bestand op de naam, bijvoorbeeld een synchronisatieprogramma dat een bestaand bestand in
     dezelfde map naar die naam hernoemt. Dan geldt dat bestand als bevestigd: de export vervangt het langs de vervanging
     van Opslaan als, en stap 5 wist het als het onderweg niet veranderde. Niet slechter dan main: Opslaan als doet in
     hetzelfde venster hetzelfde (1890), en de gewone export van main over een bestaande naam (`saveDataDialog` →
     `writeUserFileTauri` → `replaceUserFile` in `atomicWrite.ts`) hernoemt over wat er op dat moment staat, zonder
     vergelijking, ook over een bestand dat pas na de lezing kwam. De assistent heeft geen venster: `overwrite: true` is
     de toestemming voor het pad, en zijn eigen `exists` komt vóór de lezing. Niet gemeten op Windows of macOS. Proeven: "Grens
     (knownbug 2208)" en "… waar na de lezing direct na de keuze een bestand verschijnt" in
     `check-ifc-own-file-replace.ts`. — B

2247. **VERVOLG (#804, grens): een bewerking terwijl de definitieve plaatsing van Exporteren → IFC al onderweg is, komt
     niet meer in dat exportbestand.** Na het opzijzetten van het doel vraagt de export of de planning sinds de opdracht
     veranderde (de haak `planningChanged`) en of de flag nog aan staat (`replaceAllowed`), en roept in dezelfde
     synchrone stap `place_file_exclusive` aan: `tauriOwnFileReplaceFs` laadt de Tauri-aanroep vooraf, zodat er geen
     `await` tussen zit (fixronde 2 van #1179). Wat binnen één stap moet gebeuren: de planner bewerkt een taak terwijl die
     opdracht onderweg is (IPC en de hernoeming in het commando). Dan staat op het doel de planning van het moment van de
     opdracht, wist stap 5 de vorige versie die de planner bevestigde, en blijft de bewerking in het document, dat
     gewijzigd blijft. Er gaat geen planning verloren. Voor de flag geldt dezelfde grens: wie haar uitzet terwijl die
     opdracht onderweg is, ziet de vervanging nog afronden. Niet slechter dan main: de gewone export van main controleert
     vlak vóór de hernoeming en roept die in dezelfde stap aan (`refuseBeforePlace` in `replaceUserFile`,
     `atomicWrite.ts`); aan de kant van de app is de volgorde dezelfde (controle, dan één opdracht: daar `rename`, hier
     `place_file_exclusive`), en hoe lang elk van beide in het besturingssysteem duurt, is niet gemeten. Opslaan als
     controleert alleen vóór het opzijzetten (`refuseBeforePlace`) en plaatst daarna zonder nieuwe controle, een groter
     venster. Proeven: "De laatste controles vóór de definitieve plaatsing …" en "Grens
     (knownbug 2247)" in `check-ifc-own-file-replace.ts`, en de bewerking tijdens de definitieve plaatsing in de
     grenzentoets van `cases-doc-file.ts`. — B

2248. **VERVOLG (#804): een schrijffout bij het vastleggen van een herstelrecord kan een half recordbestand in de
     app-gegevensmap achterlaten.** Stap 0 van de vervanging (Ctrl+S met een gebouwmodel, Opslaan als over een bestaande
     naam, en sinds #1179 Exporteren → IFC en `planner_export_ifc` over een bestaande naam) schrijft het record via
     `writeViaTemp` (`atomicWrite.ts`) naar `recovery[.<slug>].replace.<id>.json.tmp`. Faalt dat schrijven halverwege,
     bijvoorbeeld bij een volle schijf, dan stopt de vervanging terecht met `not-recorded` vóór er in de projectmap iets
     gebeurt, maar het half geschreven `.json.tmp` blijft staan: het schrijven valt vóór de opruimende `try`, de start
     leest alleen voltooide `.json`-records en de gewone herstelopruiming (`recoveryPaths.ts`) kent deze naam niet. Er gaat
     geen planning verloren; het is een los bestand in de app-gegevensmap. Op main geldt dit al bij Opslaan als. Richting
     (review van #1179, Sol ronde 3): laat de recordstore (`replaceRecords.ts`) na een mislukte schrijfactie één aantoonbaar
     eigen tijdelijk bestand opruimen; de recordvorm blijft. De proef met een gooiende recordstore in
     `check-ifc-own-file-replace.ts` bewijst alleen de weigering. — B (code)

1893. **Browser: Opslaan als over het bestand van een ander tabblad maakt dat bestand af; daarna wijzen beide tabbladen ernaar (OPS #1022).**
     Op de desktop weigert *Opslaan als* sinds #1022 een bestand dat in een ander tabblad open staat (de doelcontrole
     direct na de bestandskiezer, `openDocumentsExcept` in `refusedWriteTarget`). In de browser (Chromium, een handle uit
     `showSaveFilePicker`) niet: die kiezer maakt een bestaand doel al leeg bij het kiezen (1899), dus een weigering liet
     het andere tabblad een leeg bestand na. De doelcontrole vergelijkt daar dus geen handles met de open tabbladen, en
     Opslaan als schrijft het bestand helemaal (niet leeg) met de planning van dit tabblad. Daarna wijzen beide tabbladen
     naar hetzelfde bestand (`isSameEntry`); slaat de planner het andere tabblad op, dan is deze opslag weg. Wat er in
     het bestand van het andere tabblad stond, is weg zodra de kiezer terugkomt. Proef "#1022 browser" in
     `check-ifc-foreign-target.ts` (een nep-kiezer die niet afkapt). Voorstel: na het schrijven niets weigeren (het
     bestand is al vervangen), maar het andere tabblad laten weten dat zijn bestand nu de planning van dit tabblad bevat,
     of het andere tabblad zijn bestand laten loslaten zodat zijn Ctrl+S Opslaan als wordt; of de keuze in de browser
     anders laten lopen (de richting van 1899). Een nieuwe vraag of melding is een keuze voor de eigenaar. Hetzelfde geldt
     voor *Exporteren*: op de desktop weigert het sinds 1907 een bestand dat in een ander tabblad open staat, in de
     browser vergelijkt de doelcontrole ook daar geen handles en schrijft de export het bestand helemaal. Met de flag
     `ifcForeignContent` (#1121) blijft dit staan: het andere tabblad kent dan nog de versie van zijn laatste eigen
     opslag (2065). Heropenen gaat dan naar het tabblad dat de nieuwe, gelijke versie open heeft (dat krijgt voorrang),
     zonder strook; het andere tabblad krijgt geen strook vanzelf, en Ctrl+S daarin overschrijft zoals main. — B (proef)

1957. **Met de featureflag `ifcForeignContent` uit: Openen opent hetzelfde bestand een tweede keer, in een nieuw tabblad, zonder melding.**
     Kiest de planner via *Openen* (of Recent, slepen, de site, `planner_import_schedule`) een bestand dat al in een
     tabblad open staat, dan opent de app het nog eens, in een nieuw tabblad, zonder melding en zonder naar het open
     tabblad te wisselen. Daarna wijzen twee tabbladen naar hetzelfde bestand; slaat de planner het ene op (Ctrl+S of
     Automatisch opslaan), dan overschrijft dat stil wat het andere opsloeg. Dezelfde familie als 1893.
     **Met de flag aan opgelost** (#804, PR 1 van 2, besluit van de eigenaar 21 november 2026 "één bestand, één
     tabblad", verfijnd op 23 november 2026: aanpak W): in de gewone routes gaat de app dan naar het tabblad dat het
     bestand al open heeft; dat tabblad houdt zijn inhoud. Bij het wisselen vergelijkt de app synchroon de hash en
     grootte van de net gelezen bytes met de versie die het tabblad van zijn bestand kent (`knownTargetFingerprint`,
     #1168; op de site de gelezen versie met `siteFileVersion`). Gelijk: wisselen zonder melding. Ongelijk: wisselen,
     en het tabblad krijgt een strook "… is buiten dit tabblad gewijzigd. Dit tabblad toont nog de eerdere versie. Sluit
     dit tabblad en open het bestand opnieuw om de nieuwe versie te zien." (sessiegegeven van het tabblad, niet in de
     meldingenlijst; zonder knop: een knop om de nieuwe versie te laden wordt een eigen PR op de bestaande sluit- en
     openroute, besluit van 24 november 2026). De app laadt nooit vanzelf een nieuwe versie. De beslissing (`src/state/openDocumentFor.ts`, besluit D na
     ronde 6 van de review van #1121: geen wachtmoment en geen bestandsaanroep in de openactie) valt na het parsen, in
     de stap van het activeren. Op de desktop telt alleen dezelfde letterlijke padtekst (2063); in de browser hetzelfde
     handle-object of een `isSameEntry`-treffer die al binnen is (2062); de site het id; MCP legt document, driftanker
     en antwoord (`alreadyOpen`, bij een verschil ook `changedOnDisk`) in die stap vast. De keuze leest de actuele
     flag en de uitkomst van de lezing, niets wat vóór het lezen is vastgelegd (fixronde na ronde 9), en geldt alleen
     voor een formaat dat een opslagdoel kan zijn. Een
     bestand dat bij het starten is meegegeven (#1091) houdt de toets en de herlezing van main en krijgt alleen bij een
     bewezen verschil de melding. **Benoemde grens:** kent het tabblad zijn versie niet (geopend met de flag uit, uit
     crashherstel, buiten de desktopapp een pad zonder opslagdoel, een lezing zonder bytesroute zoals IFC2X3 of een
     bestand boven de grens van de scanner), dan opent het bestand in een tweede tabblad, zoals main; het startbestand
     wisselt dan zoals main zonder versiecontrole (2064). Proeven: `check-one-file-one-tab.ts` (V1–V7 per route:
     dezelfde versie, een andere versie, onbekend, en openen–bewerken–Ctrl+S–opnieuw openen; K de strook: weg na
     opslaan, Opslaan als, een export over het eigen bestand, een heropening met dezelfde versie, sluiten en de flag
     uit, en alleen bij het eigen tabblad; verder de volgorde
     lezen, parsen, activeren zoals main per route in T1 en T2, D1–D3, P1–P5, R2–R7, B1–B11, C1–C5, A1–A20),
     G16–G20 (met G19b/c) in `check-site-storage.ts` en `cases-doc-file.ts`; in de browser de stap in `new-open-task-flow.spec.ts`.
     Wat met de flag aan nog gaat zoals main: in de browser krijgt een tabblad dat ná de toets dit bestand krijgt
     (*Opslaan als* geeft daar een nieuw handle-object) een tweede tabblad ernaast (1893); een opslag die het bestand op
     schijf vervangt terwijl het gelezen of geparst wordt, blijft 1909; MCP leest buiten de schrijfrij om (2060); een
     taakdialoog die tijdens het lezen opengaat, sluit bij het nieuwe tabblad (2061). Ctrl+S na de melding weigert
     met de bestaande melding van de bewaakte opslag (#1174, 2064).
     Met de flag uit blijft het zoals main (besluit T1 van de technisch beslisser); dat verdwijnt als de flag standaard
     aan gaat. De headless MCP-server heeft geen flag, dus daar geldt het ook (knownbug 2042). Grenzen van de toets:
     2029, 2040, 2041, 2048, 2062, 2063. — B (proef, met de flag uit)

1908. **Opslaan als naar een naam die een ander tabblad nog onthoudt, terwijl het bestand weg is: daarna delen beide tabbladen die naam.**
     Is het bestand van een open tabblad buiten de app verwijderd, dan is die naam vrij voor *Opslaan als* (fixronde 2
     van #1019, en zo gehouden in #1022). Daarna wijzen beide tabbladen naar hetzelfde nieuwe bestand; slaat de planner
     het andere tabblad op, dan overschrijft hij deze opslag zonder melding. Zeldzaam (het bestand moet buiten de app
     verdwenen zijn). Richting: bij een geslaagde opslag het andere tabblad zijn verdwenen bestand laten loslaten, of de
     naam ook dan weigeren; een keuze voor de eigenaar. Proef "naar een naam die tabblad B nog onthoudt" in
     `check-ifc-own-file-replace.ts`. — B (proef)

1909. **VERVOLG (review #1034): een Openen dat al loopt, komt langs de controle op open tabbladen van Opslaan als.**
     Begint de planner *Openen* van `B.ifc` en kiest hij, terwijl dat lezen nog loopt, in een ander tabblad *Opslaan
     als* over `B.ifc`, dan staat B nog niet als open document geregistreerd: de doelcontrole (`refusedWriteTarget` met
     `openDocumentsExcept`) ziet niets en de opslag vervangt het bestand. Het nieuwe tabblad toont daarna de oude inhoud
     van B, en beide tabbladen wijzen naar hetzelfde pad; wie het tabblad van B opslaat, overschrijft de opslag van het
     andere. Begint het openen pas tijdens de opslag, dan wacht de leesroute (`tauriBackend.ts`) wel en leest ze de
     nieuwe versie. Zeldzaam: een leesactie en een opslag naar hetzelfde bestand moeten elkaar kruisen. Richting: laat
     een leesactie die een opslag kruiste het bestand opnieuw lezen vóór het document actief wordt. Proef van de
     reviewer: `proeven.ts` bij het rapport van review #1034. Op de desktop wachten Openen, Recent en slepen, zoals
     main, met lezen tot een opslag van de app die al loopt klaar is (`whenProjectFileWritesIdle` in `tauriBackend.ts`):
     begint *Opslaan als* van het andere tabblad vóór het lezen, dan leest het openen de nieuwe versie.
     `planner_import_schedule` leest buiten die rij om, ook zoals main (2060). Met de featureflag `ifcForeignContent`
     aan (#804, knownbug 1957) verandert hieraan niets: op de desktop kijkt de toets of het bestand al open staat niet
     naar de schijf, en het openen beslist na het parsen op de padtekst. Een opslag die pas begint als het lezen al loopt, blijft zoals
     hierboven. — B (proef van de reviewer)

2029. **Hetzelfde bestand in twee browsertabbladen van de website, of in de desktopapp en de website tegelijk: wie het laatst opslaat, wint.**
     De toets "staat al open" van #804 (knownbug 1957, met de featureflag `ifcForeignContent`) kijkt alleen naar de
     tabbladen binnen één app. Elk browsertabblad of -venster van de website heeft een eigen store; er is geen
     afstemming over open bestanden (geen `BroadcastChannel`; `navigator.locks` alleen voor de herstelsessies,
     `recoveryStore.ts`). Open je een bestand van je computer (kantoor.ifc) in twee browservensters, of in de desktopapp en
     in de browser, dan slaat elk zijn eigen versie op en overschrijft de laatste stil de andere. Een sitebestand valt
     erbuiten: de site-opslag geeft de basisversie mee (`siteFileVersion`); is het bestand intussen verder, dan meldt de
     site een conflict of maakt ze een kopie (`siteHost.ts`), en overschrijft ze niets stil. Gevonden bij het bouwen van #804 PR 1, alleen
     in de code gelezen. Richting: een melding als een ander venster hetzelfde bestand open heeft; een keuze voor de
     eigenaar. — S

2040. **Het startbestand ziet `maplink/../kantoor.ifc` als `kantoor.ifc`, zo op main.** Een bestand dat bij het starten
     is meegegeven (#1091, ook een tweede start) houdt de toets van main (`openLaunchFiles`), die het lexicale pad vóór
     de identiteit stelt: `maplink/../kantoor.ifc` wordt daar als `kantoor.ifc` gezien, ook als een betrouwbare
     `dev`/`ino` zegt dat het een ander bestand is; met de flag aan dan zonder melding, of met de strook als de
     versie van dat tabblad verschilt van wat er gelezen is. Op Windows ziet
     die toets een junction, een gekoppelde schijf tegenover hetzelfde UNC-pad of een 8.3-naam niet (geen `dev`/`ino` in
     plugin-fs); dezelfde grens geldt voor de doelcontrole van Opslaan als (knownbug 1907). De gewone routes vergelijken
     sinds besluit D (review #1121 ronde 6) alleen de letterlijke padtekst (2063); een genormaliseerd pad telt daar
     bewust niet, omdat het op POSIX een ander bestand kan zijn (proeven A5, B9 en B11 in `check-one-file-one-tab.ts`).
     In de code gelezen; niet op Windows gemeten. — S

2041. **Twee keer tegelijk openen van hetzelfde bestand kan in de browser nog twee tabbladen geven.**
     Lopen twee openacties van hetzelfde bestand door elkaar (twee neerzettingen kort na elkaar, of een klik in Recent
     terwijl Openen van hetzelfde bestand nog leest), dan zien beide bij het begin niets open (knownbug 1957). Op de
     desktop ziet de synchrone eindbeslissing na het parsen het tabblad van de eerste wel, want het heeft dezelfde
     padtekst: dan één tabblad (proef R6 in `check-one-file-one-tab.ts`: Openen, Recent en slepen lezen tegelijk). De
     site vergelijkt het id, ook synchroon. In de browser heeft elke openactie een eigen handle-object, en de
     `isSameEntry` van de tweede startte vóór het tabblad van de eerste bestond: dan komen er twee tabbladen, zoals main
     altijd doet. Via een ander pad op de desktop: 2063. Alleen in de code gelezen voor de browser. — S

2042. **De headless MCP-server wisselt niet naar een open tabblad: `planner_import_schedule` opent daar een bestand dat al open is opnieuw.**
     De toets "staat al open" (knownbug 1957) hangt aan `appForeignContentRoute` in `src/services/mcp/tools/fileTools.ts`:
     de flag `ifcForeignContent` aan en geen headless host. De headless server zet de flag in zijn eigen store (#804,
     fase 2 PR 10b) maar ook `fileToolDeps.mainRouteUnlessForeign`, dus `planner_import_schedule` op een pad dat al open
     is geeft daar een tweede document, zoals main. Gaat de flag standaard aan, beslis dan of headless meegaat; de proef
     "B stdio … opslaan, heropenen, vergelijken" in `tests/mcp/cases-headless-server.ts` heropent hetzelfde pad om de
     round-trip te toetsen en moet dan een eigen manier krijgen (een tweede pad of een nieuw document). In de code
     gelezen. — B (code)

2060. **VERVOLG, zo op main: `planner_import_schedule` in de app wacht niet op de schrijfrij, en kan daarna een opslag overschrijven.**
     Openen, Recent en slepen op de desktop wachten met lezen tot een opslag van de app klaar is
     (`whenProjectFileWritesIdle` in `tauriBackend.ts`, knownbug 1909). De MCP-tool leest via `realFs` en die rij
     niet. Leest een import een bestand terwijl *Opslaan als* van een ander tabblad naar datzelfde bestand de
     doelcontrole al voorbij is, dan krijgt de import de oude versie. Sluit de planner daarna het opgeslagen tabblad,
     dan kan Ctrl+S in het geïmporteerde tabblad het opgeslagen werk overschrijven. Zeldzaam: een import en een opslag
     naar hetzelfde bestand moeten elkaar kruisen. Gevonden in ronde 5 van de review van #1121 (Sol); #1121 doet hier
     hetzelfde als main, met de flag aan en uit (proef P2 in `check-one-file-one-tab.ts`). Richting: de MCP-lezing in
     de app ook op de schrijfrij laten wachten. — B (proef van de reviewer)

2061. **VERVOLG, zo op main: een nieuw of gewisseld tabblad sluit een open taakdialoog, en het concept is weg.**
     Wordt een tabblad nieuw of actief, dan zet `resetDocumentScopedUI` de documentgebonden schermen terug, ook de
     taakdialoog. Opent de planner die dialoog (F2) terwijl een bestand nog gelezen of geparst wordt, dan sluit hij
     zodra het bestand opent, en wat hij al had getypt is weg. Met de flag `ifcForeignContent` aan voegt #1121 hier
     geen wachttijd aan toe: een openactie die naar een open tabblad gaat, wacht niet meer op de toets "staat al
     open" (proef P3 in `check-one-file-one-tab.ts`, Openen en Recent). Gevonden in ronde 5 van de review van #1121.
     Richting: de dialoog met een concept niet stil sluiten, of het openen pas activeren als de dialoog dicht is; een
     keuze voor de eigenaar. — B (proef van de reviewer)

2062. **VERVOLG, benoemde grens (#1121, flag aan): komt de identiteit in de browser later dan het lezen en parsen, dan opent hetzelfde bestand in een tweede tabblad.**
     De browsertoets "staat al open" (knownbug 1957) start vlak vóór het lezen `isSameEntry` voor elk open tabblad met
     een handle, alle tegelijk, in de richting `gevraagd.isSameEntry(tabblad)`, en de openactie wacht er niet op. Is de
     treffer nog niet binnen als het parsen klaar is, dan telt alleen hetzelfde handle-object, en de kiezer en een
     neerzetting geven telkens een nieuw object. Dan opent het bestand in een eigen tabblad, zoals main; bij het openen
     zelf gaat er niets verloren (twee tabbladen op hetzelfde bestand kunnen later wel elkaars opslag overschrijven,
     1957), en de late uitkomst doet niets meer (proef P1 in `check-one-file-one-tab.ts`). Wat de meting draagt
     (meting B3 bij fixronde 5 van #1121, Chromium 158, Chrome for Testing, `--headless=new`): met de vergelijkingen
     tegelijk gestart, zoals de app nu doet, tot 10 tabbladen, tot na het echte parsen met de scanner in zijn Worker,
     was de identiteit bij een leeg project (5,1 KB) en een voorbeeld van 32 KB in elke herhaling op tijd (twee reeksen:
     420 van 420; met dezelfde naam 140 van 140), met een kleinste voorsprong van 36,4 ms; de klok liep tot het laatste
     antwoord, dus ook een treffer achteraan valt erbinnen. Wat ze niet draagt: een handle uit de bestandskiezer of een
     echte neerzetting (de meting gebruikte handles uit de OPFS; de browsertest in CI ook, achter een gesimuleerde
     kiezer); en parsen zonder Worker (geen meting zonder Worker; is de herkenning te laat, dan opent een tweede
     tabblad). — S

2063. **VERVOLG, benoemde grens (#1121, flag aan): hetzelfde bestand via een ander pad opent op de desktop in een tweede tabblad.**
     Op de desktop vergelijkt de toets "staat al open" (knownbug 1957, besluit D na ronde 6 van de review van #1121)
     alleen de letterlijke padtekst, synchroon bij het activeren; ze kijkt niet naar de schijf. Het gewone geval wordt
     herkend: hetzelfde pad uit Openen, Recent, slepen of `planner_import_schedule`. Hetzelfde bestand via een ander pad
     (een link, een hardlink, een andere schrijfwijze zoals `./kantoor.ifc`, een schijfletter tegenover een netwerkpad)
     opent in een tweede tabblad, zoals main; bij het openen zelf gaat er niets verloren (twee tabbladen op hetzelfde
     bestand kunnen later wel elkaars opslag overschrijven, 1957), en Opslaan als en Exporteren blijven de bestanden
     van de andere tabbladen weigeren waar hun doelcontrole dat ziet (knownbug 1907). **VERMOED, niet gemeten:** op
     Windows kan hetzelfde pad met andere hoofdletters een andere padtekst geven, en dus een tweede tabblad. Waarom zo:
     een eigen waarneming van de schijf door de toets (`stat`) kijkt op een ander moment dan de lezing, en houdt op
     Linux de native draad vast die ook het lezen afhandelt (review #1121 ronde 6, Sol). Aliasherkenning op de desktop
     vraagt een eigen PR: de identiteit uit de lezing zelf, buiten de GTK-draad. Proeven A2, A4, A5, B1 via een link en
     B9 in `check-one-file-one-tab.ts`, en "een link" in `tests/mcp/cases-doc-file.ts`. — B (proef)

1932. **VERVOLG (review #1064, tekst): de headless MCP-server adviseert een document te sluiten.** Weigert
     `planner_export_ifc` het bestand van een ander open document, dan eindigt de fout met "close that document first"
     (`src/services/mcp/tools/fileTools.ts`). De headless server biedt geen sluitactie aan (`tools/list`: openen,
     opvragen en wisselen, niet sluiten), dus die aanwijzing is daar niet uitvoerbaar; exporteren naar een ander pad
     wel. De instructies in het `initialize`-antwoord van de headless server (`headless/mcp-server/src/host.ts`) noemen
     de weigering nog niet; de toolbeschrijving en `docs/headless-mcp.md` wel. Richting van de reviewer: één gedeelde
     aanwijzing om een ander pad te kiezen, en de voorwaarde in de headless instructies. Review #1064 (Sol, ronde 2).
     — B (proef van de reviewer)

1933. **VERVOLG (review #1064, tekst): de knop Bibliotheek → Exporteren geeft een ander filterlabel aan de bestandskiezer.**
     Tot #1064 gaf de knop (`src/components/backstage/LibrarySection.tsx`) het label `IFC` door, sinds de store-actie
     `exportLibrary` het label `IFC Files` van de gedeelde schrijver (`saveLibraryFile` in `fileSlice.ts`). Extensie,
     voorgestelde naam, inhoud, Recent en de downloadmelding zijn gelijk gebleven. Richting van de reviewer: het
     bestaande label bij de losse knop. Review #1064 (Sol, ronde 2). — B (code)

1934. **VERVOLG (review #1064, opruimen): één melding voor Exporteren volstaat.** `foreignTargetCheck`
     (`src/state/slices/fileSlice.ts`) kiest bij de reden `open-document` tussen `notifications.exportTargetOpenInTab`
     ("in een ander tabblad", projectexport) en `notifications.exportTargetOpenDocument` ("in een tabblad", bibliotheek
     en rapport). De tweede zin klopt voor alle drie en blijft duidelijk als intussen een ander tabblad actief werd.
     Richting van de reviewer: `exportTargetOpenDocument` voor elke reden `open-document`; dan kunnen één sleutel, één
     meldconstante en één keuze weg. De document-id voor de doelcontrole blijft; Opslaan als houdt zijn eigen
     opslagmeldingen. Erbij: de regel `.claude/rules/tauri-ifc.md` eindigt bij dit onderwerp met de te brede zin dat het
     eigen bestand een gewoon doel blijft; dat geldt alleen voor projectuitvoer waarop de overige doelcontroles slagen.
     Review #1064 (Sol, ronde 2). — B (code)

1935. **VERVOLG (#804, alleen commentaar): het Rust-commentaar noemt de hulpnaam van de vorige versie nog in de ruime vorm.**
     `src-tauri/src/commands/place_file.rs` (rond regel 124–134) zegt dat de vorige versie `<naam>.ops-vorige-<id>`
     krijgt. Die vorm is wat het commando aanvaardt en klopt; wat de app zelf schrijft is sinds #1071 de korte naam
     `save-<id>.ops-vorige-<id>`, zoals de regel `tauri-ifc` en het ontwerp §4.10 al zeggen. Bewust niet aangepast in
     #1071, om Rust daar niet te raken. Meenemen bij de eerstvolgende wijziging in dat bestand. Gevonden door de review
     van #1071, ronde 4. — S (code)

1940. **VERVOLG (review #1074, test): de proef van #1050 toetst geen regelafbreking, geen verticale offset en geen
     kerning.** `check-custom-report-font.ts` deel G leest uit de echte PDF de tekst (ToUnicode), de breedte van de door
     GSUB gekozen glyphs (`/W`) en de x van elke glyph (G6) terug, voor Noto Sans Coptic en Carlito. Niet getoetst:
     - een naam die precies op de grens van zijn kolom afbreekt of afkapt (de meting telt advance-breedtes zonder GSUB
       op, de PDF tekent de glyphs van `layout`);
     - een verticale GPOS-offset: G6 toetst alleen horizontale offsets;
     - kerning: G6 rekent met de nominale breedtes van de tekenaar (`/W`), niet met die van fontkit. Bij `A̅V` in
       Liberation Serif staat de V 264 fonteenheden verder dan fontkit met kerning berekent; dat zat al op main
       (de PDF en de meting negeren kerning allebei).
     Voorstel: een rij op de kolomgrens met een ligatuur en met een Koptische afkorting, de getekende breedte uit `/W`
     naast de meting; een proef met een verticale offset; en een regel met kerning plus een bovenstreep. Review #1074
     ronde 1 en 3 (GPT-6.2-Sol, xhigh). — B (code)

1941. **VERVOLG (review #1074): een andere leesfout van fontkit maakt de PDF nog stil raster.** Sinds #1050 leest
     fontkit 3 de GSUB-regel van type 8, maar elke andere fout in `layout` of bij het inbedden (bijvoorbeeld een
     onleesbare GPOS-tabel bij een bepaald paar) laat `paginateVectorToPdfBytes` nog steeds stuklopen, en dan valt de
     export zonder melding terug op raster (`exportGanttReportPdf.ts`, `ReportPanel.tsx`: alleen een `console.warn`).
     De planner ziet niet dat de tekst een plaatje werd. Over 293 systeemletters op aia09-mp50 trad zo een fout niet
     meer op. Voorstel: bij een terugval op raster één melding met de reden (en het lettertype), via het gewone
     meldkanaal. Review #1074 ronde 1 (GPT-6.2-Sol, xhigh). — S

1942. **VERVOLG (#1050): PostScript-contouren (CFF) met fontkit 3 niet getoetst.** Het eigen lettertype weigert een
     `.otf` met CFF-contouren (`faceRefusal`, reden `postscriptOutlines`), omdat pdf-lib 1.17 met `@pdf-lib/fontkit`
     zo'n letter als TrueType inbedde (`isCFF` leest `font.cff`, dat die fork niet had). fontkit 3 heeft `font.cff`
     wel, dus pdf-lib kiest dan `CIDFontType0C`. Voorstel: een CFF-letter door de vector-PDF halen, in Poppler, pdfium
     en MuPDF bekijken, en bij succes de weigering en zijn tekst weghalen. Gevonden bij fixronde 1 van #1074. — S

1943. **VERVOLG (review #1074 ronde 2): de tekstlaag kiest per lettertype één brontekst voor een glyph.**
     `embedReportFont` (`src/services/pdf/embedReportFont.ts`) zet voor elke gebruikte glyph de bronteken(s) van het
     eerste gebruik in ToUnicode. Komt dezelfde glyph uit verschillende tekst (de ligatuur "fi" uit `fi` en uit `ﬁ`),
     dan leest de PDF hem overal zoals de eerste: `fi ﬁ` wordt bij uitlezen `fi fi`, en `ﬁ fi` wordt `ﬁ ﬁ`. In
     gemengde tekst van rechts naar links missen de Koptische bovenstrepen hun ToUnicode (het glyph-voor-glyph-pad
     van de shaping, zie 934). Richting van de reviewer: ActualText per tekstcluster. Review #1074 ronde 2
     (GPT-6.2-Sol, xhigh). — B (proef van de reviewer)

1944. **VERVOLG (review #1074 ronde 3): het paginanummer kiest te vroeg Helvetica.** `paginateVector.ts` (rond regel
     420, `pageNumberFont`) eist dat de rapportletter alle tien cijfers, de spatie en `/` heeft. Een letter met alleen
     `1`, spatie en `/` dekt `1 / 1` volledig, maar het nummer komt toch in Helvetica. Richting van de reviewer: toets
     de cijfers die werkelijk voorkomen in 1 tot en met het aantal bladen, of leg vast dat alle tien cijfers nodig zijn.
     Review #1074 ronde 3 (GPT-6.2-Sol, xhigh). — B (code)

1945. **VERVOLG (review #1074 ronde 3, opruimen): de paginavoet leest de rapportletter dubbel.** Voor het
     paginanummer maakt `paginateVector.ts` een tweede fontkit-letter uit dezelfde bytes (`fontkit.create`), en per
     label doet pdf-lib twee layouts (`widthOfTextAtSize` en `encodeText`). Richting van de reviewer: de ingebedde
     letter en dezelfde layout gebruiken als de rapporttekst (`layoutPdfText`); dan kan ook de vervanging van
     `encodeText` in `embedReportFont.ts` weg. Review #1074 ronde 3 (GPT-6.2-Sol, xhigh). — B (code)
2290. **VERVOLG (review #1187 ronde 1, tekst): de help stuurt de planner voor papier en richting nog naar een ander rapport.** Sinds #1187 hebben *Milestone overview* en *Variance* zelf een kaart *Report options*. De handleiding (`public/docs/nl/howto-rapport-maken-en-afdrukken.md` en de Engelse versie) en `public/docs/nl/ref-rapporttypes.md` zeggen nog dat je papier kiest bij bijvoorbeeld de Gantt-afdruk en daarna teruggaat. Richting: die omweg schrappen en de drie opties beschrijven waar ze nu staan. Review #1187 ronde 1 (GPT-6.2-Sol, xhigh). — S (tekst)
2291. **VERVOLG (review #1187 ronde 1, test): de browsertest bedient de nieuwe velden niet.** `tests/browser/table-reports.spec.ts` kiest A2 staand bij Look-ahead en controleert bij de twee nieuwe rapporten alleen of de velden zichtbaar zijn en wat de PDF-maten zijn. Een kapotte wijzigingsactie in de nieuwe kaart blijft dan groen. Richting: in de kaart van elk van de twee rapporten papier, richting en een ander lettertype kiezen en de uitvoer controleren. Ook kan `body = null` voor `milestones` en `variance` de lege tak van `progressCurve` delen. Review #1187 ronde 1 (GPT-6.2-Sol, xhigh). — S (test)
2292. **VERVOLG (review #1191 ronde 1): dezelfde koppeling opnieuw aanroepen zet een schoon document op *Niet opgeslagen*.** `linkRecognizedItems` (`src/state/slices/librarySlice.ts`) vervangt het item ook als alle waarden en de herkomststempel al gelijk zijn, dus `finishMutation` zet `isDirty` en er komt een extra undo-stap. Het afwijkingenscherm biedt een koppeling na de eerste keer niet meer aan, dus dit vraagt een rechtstreekse aanroep (bijvoorbeeld via MCP). Richting: het bijgewerkte item, met stempel, vergelijken vóór de toewijzing, en bij nul echte wijzigingen ook de herberekening van resourcebelasting en rijen overslaan. Review #1191 ronde 1 (GPT-6.2-Sol, xhigh). — S
2293. **VERVOLG (review #1193 ronde 1): een uitzondering buiten `scratch-failed` kan de melding over verloren minuten alsnog opmaken.** `applyDistribution` (`src/state/slices/librarySlice.ts`) zet de vastgelegde meldingsclaims alleen terug bij `scratch-failed`. Gooit het laden van een tweede tijdelijke payload (`src/state/runtime/scratchDocument.ts`) of het schrijven naar de echte store een uitzondering, dan blijft de claim van het eerste document bezet terwijl het zijn minuten nog heeft. Geen route met een gewoon bestand gevonden. Richting: de melding pas claimen nadat het document echt is bijgewerkt; dan kan ook de snapshot voor tijdgefaseerde sturing weg, die `applyLeveling` niet raakt. ADR 0175 verwijst nog naar het verwijderde punt 1992. Review #1193 ronde 1 (GPT-6.2-Sol, xhigh). — S
2294. **VERVOLG (review #1193 ronde 1, test): de proef kan een dubbele melding missen.** `tests/library/check-distribution-loss-notice.ts` telt alleen de lengte van de meldingenlijst, maar `notify` verhoogt bij dezelfde `dedupeKey` de teller op de bestaande melding (`src/state/slices/uiSlice.ts`). Richting: de eerste melding sluiten vóór de tweede schrijfronde en daarna nul meldingen verwachten. Review #1193 ronde 1 (GPT-6.2-Sol, xhigh). — S (test)
2240. **VERVOLG (#804 fase 2 PR 10b): de headless MCP-server schrijft een document met een vreemd deel alleen naar een nieuwe naam.**
     `planner_export_ifc` over een bestaande naam weigert voor zo'n document, ook met `overwrite: true` en ook over de eigen
     bron (`src/services/mcp/tools/fileTools.ts`: zonder `McpFileFs.replaceUserBytes` geeft de export "requires a new
     file name", en de eigen bron geeft `'open-source'`). Een planner die headless een bestand met een gebouwmodel of een
     externe pset bijwerkt, kan het bestand dus niet ter plekke opslaan; de bron blijft heel en de nieuwe versie komt
     onder een andere naam. De tekst bij de eigen bron zegt "ask the user to save in the app", wat headless niet helpt:
     de wijzigingen staan in het geheugen van de server. (De fout bij een naam die tijdens de export bezet raakte, noemt
     headless sinds fixronde 1 van #1219 een nieuwe naam in plaats van `overwrite: true`.) Richting: een Node-variant van
     de vervanging met herstelrecord (`replaceOwnPathWithRecovery`) in `nodeFs.ts`, of een eigen headless tekst. Geproefd
     in `tests/mcp/cases-headless-server.ts` ("A knownbug 1136"). — B
2241. **VERVOLG (#1219, snelheid, niet gemeten): headless opent een grote eigen IFC met een extra volledige scan.**
     `planner_import_schedule` op de headless server decodeert de bytes, codeert de tekst opnieuw en draait de
     schrijfpoort van de kern (`textWriteCheck`: de modelcontrole en de volledige indeling) vóór de ene tekstparse van
     main; een bestand met een vreemd deel gaat daarna ook door de bytes-route (`headlessIfcRead` in
     `src/services/mcp/tools/fileTools.ts`). Sinds herstelronde 3 schrijft hij een bestand zonder vreemd stuk na het openen
     ook één keer met de gewone writer en scant hij die uitvoer, voor de slottoets; de kern doet dat pas bij de eerste
     `toIfc()`. De bron wordt één keer van schijf gelezen. Opentijd en piekgeheugen zijn niet
     gemeten, niet voor een grote eigen en niet voor een grote vreemde bron: de meting paste niet in het rekenslot van
     deze ronde. Richting: één grote eigen en één grote vreemde bron meten (`measure:large-plans` meet opslaan, niet deze
     import). Gemeld door de review van #1219 ronde 2 (Sol, VERMOED). — S
2246. **VERVOLG (#804, F3-3): de velden van F3-3 hebben geen gedeelde projectie.** Rekenopties, rekenprofiel, codes,
     eigen velden, werksoorten, constraints, notities, koppelingen en de MSP- en P6-velden staan alleen in de precieze
     kant (`openaec::ops::`); een ander programma ziet ze in `openaec::planning::activity` niet. IFC 4.3 heeft er in de
     gedeelde attributen geen woorden voor, behalve misschien de naam van een eigen werksoort (`IfcTask.ObjectType`, die
     STEP al schrijft). Richting: met de afspraken over de gedeelde schema's (ontwerp §5.3, §11) bekijken of
     `objectType` in `openaec::planning::activity` komt; dan schrijft `projection.ts` de naam uit de werksoort van de taak.
     Gezien bij het bouwen van F3-3 (`src/services/ifc/ifcx/fields/`). — S

2350. **Voorwaarde vóór "IFCX standaard aan": opslaan als IFCX hoogstens vier keer IFC en hoogstens 4 s bij 10.000 taken.**
     Besluit van de technisch eigenaar (#1183, ronde 7b), letterlijk: "De grens van vier op openen blijft hard. Opslaan
     als IFCX wordt in deze PR gemeten en in de CI-log gemeld, niet afgedwongen. "Opslaan als IFCX hoogstens vier keer
     IFC en hoogstens 4 s bij 10.000 taken, zonder dat de app blokkeert" wordt een harde voorwaarde in knownbug 2350
     voor standaard aan, met het snelheidswerk als eigen stap na vrijdag, met eigen meting. Weg 4 niet: de
     zelfcontrole blijft in de opslag zolang F3-2 en F3-3 niet af zijn. Automatisch opslaan volgt dezelfde gemelde
     verhouding; geen stapeling blijft hard." `tests/planning/check-ifcx-meting.ts` toetst openen als IFCX hard
     (hoogstens vier keer openen als IFC, mediaan van vijf, volgorde om en om, in de alleenloop van de planningspool) en
     meldt opslaan als IFCX met de regel `IFCX-verhouding opslaan: …` en de uitsplitsing per stap (`IFCX-stap opslaan,
     …`). De meting van nu: in de CI 8,14 (715 tegen 5.822 ms, `27ea25c32`), op aia09-mp50 8,4 tot 9,0. De opbouw: met R5
     doet opslaan drie STEP-rondgangen (een lezing van de invoer, het eigen bestand van de canonieke planning, en de
     zelfcontrole met de publieke lezer); één rondgang kost al ongeveer twee keer opslaan als IFC. Richting voor de
     eigen stap: de schrijver schrijft eerst het eigen bestand van zijn ruwe invoer en maakt pas canoniek als de
     publieke lezer het weigert (twee rondgangen in het gewone geval), en de rondgang zelf sneller. De marge op openen
     verschilt per runner: openen als IFC kostte in de CI 502 tot 698 ms; met de noemer van `9894f6236` was de groene
     3,18 van `23814bad4` ongeveer 4,23. De meetregels staan in het planningsdeel dat de proef draait. — B

2351. **IFCX in de app (F3-4): de lezer geeft de planning na de laadgrens terug, en past de laadgrens zelf niet meer
     toe.** Sinds #1183 ronde 8 (R6) gaan alleen de schrijver en zijn ene STEP-rondgang door de laadgrens
     (`payloadFromImport`, `buildWriteIFCInput`). `readIfcx` geeft de planning terug zoals ze in het bestand staat; bij
     een bestand van de schrijver is dat de eerste STEP-lezing na de laadgrens, met `minuteModelPending` uit het bestand
     en zonder de hint `milestonesAtDayEnd`. Maakt de openroute van F3-4 daar met de laadgrens van de app de payload van,
     dan verandert die bij een bestand van de schrijver niets (getoetst voor de 49 bestanden en de 327 datumvormen van de
     kernproef). Bij een bestand dat de schrijver nooit maakt, kan ze wel iets veranderen, zoals bij STEP: een werkplan
     zonder `timeModel` en zonder `minuteModelPending` krijgt `minuteModelPending` (welke zulke bestanden openen: 2353).
     Daarnaast rekent de Openen-route van de app door (`prepareLoadedPayload` met `recompute: true`,
     `src/state/documentActivation.ts`); dan verschuift bijvoorbeeld bij de datumfixture de vroege finish van de taak
     `einde-middernacht` van `2027-06-03T00:00` naar `2027-06-02T16:00`, en de volgende opslag schrijft andere bytes. Ook
     draagt de opslagroute van de app (`buildWriteIFCInput` op de toestand na openen) de afwezige tijdslots niet, net als
     bij STEP buiten de modus "datums zoals opgeslagen". F3-4 beslist of en wanneer de IFCX-openroute doorrekent en pint
     de echte route in één proef. Wat een tweede opslag verandert, staat in 2352. Gemeld door de review van #1183 ronde 7
     (GPT-6.2-Sol). — B

2352. **Een tweede opslag als IFC verandert de planning stil; IFCX doet hetzelfde.** Opslaan als IFC houdt bij de eerste
     opslag wat de planner invoerde, maar verandert bij de tweede opslag na openen stil (bij een werkdag van 07:00 tot
     16:00):
     - een eenvoudige pauze (`simpleBreakStartMinute`, `simpleBreakDurationMinutes`) die niet helemaal binnen de
       werktijd ligt (vanaf 00:01, vanaf 06:40 over het begin heen, vanaf 15:40 over het einde heen, of vanaf 16:40):
       de tweede opslag laat haar vallen;
     - een pauze met een begin of een duur met een fractie: de eerste opslag houdt alleen het andere deel, de tweede
       laat de pauze vallen;
     - een pauze precies op het begin van de werktijd (vanaf 07:00): na de omzetting naar het minutenmodel houdt de
       tweede opslag de pauze, maar verandert ze de werktijden van de kalender; vóór de omzetting zet de
       laadnormalisatie de kalender bij de eerste opslag al recht, en verandert de tweede opslag niets;
     - een gestarte dagtaak zonder vastgelegde restduur: de eerste lezing leidt de restduur af uit duur en voortgang
       (0,75 dag bij 25 %), en daardoor schrijft de tweede opslag de projectkalender letterlijk; zo bij 8, 8½, 9 en 9½
       nominale uren, vóór en na de omzetting;
     - een kalender met 9½ nominale uren, na de omzetting: de tweede opslag maakt er 9 uur van, met werktijden.

     Een pauze helemaal binnen de werktijd, tot het einde ervan, of met alleen een begin of alleen een duur, blijft bij
     elke opslag. Dit is een fout van main. **IFCX** volgt STEP, ook bij de tweede opslag (besluit van de technisch
     eigenaar, #1183 ronde 8, letterlijk: "de pauzeweigering vervalt; IFCX volgt STEP, ook bij de tweede opslag. Het
     stille verlies blijft een fout van main in 2352."); de weigering van ronde 7b is weg. Proef: `check-ifcx-kern.ts`,
     "2352" en "ronde 8, het geval van Sol". Gemeld door de review van #1183 ronde 7 en 8 (GPT-6.2-Sol). — B

2353. **IFCX (F3-1, R6): de lezer opent een bestand dat precies de projectie is van een planning die de schrijver nooit
     maakt.** Sinds #1183 ronde 8 vergelijkt R4 met de projectie van de gelezen planning; de lezer doet geen
     STEP-rondgang en gaat niet door de laadgrens. Een zelfgemaakt of na het schrijven veranderd bestand opent daarom
     zoals het er staat, als elke waarde binnen haar domein valt en de schrijfwijze die van de schrijver is. Gemeten: een
     duur van 0,25 minuut, een werkplan zonder `timeModel` en zonder `minuteModelPending`, een kalender vanaf 07:15 met
     taken om 07:00, een onderbreking op een taak die niet gestart is, en de gevallen van ronde 6 en punt 8 (een tweede
     duur in minuten naast een dagduur, `remainingMinutes` naast een restduur in dagen, een werkelijk einde met 50 %
     voortgang, lege vroege en late datums). In de kernproef openen zo 231 mutaties die tot ronde 8 niet openden. Een
     tweede opslag zet zo'n planning recht zoals STEP (de 0,25 minuut valt weg, het `timeModel` komt terug), en de
     laadgrens van de app zet bij openen `minuteModelPending`, zoals bij STEP. Staat een veld niet op de plek waar de
     schrijver het zet, dan weigert de lezer, maar de melding noemt alleen het object en het teken, niet het veld (83
     mutaties van de kernproef; de vorige head noemde het veld). Richting als het nodig wordt: de domeinen in de
     veldtabel nauwer maken waar STEP een waarde laat vallen (een fractie in een minutenveld); geen toetsen per object
     die STEP nabootsen, want die sluit R6 uit. Gemeten in #1183 ronde 8. — B

2363. **VERVOLG (#804, F3-3): een notitie of externe koppeling met een lid dat het profiel niet kent, slaat niet op als
     IFCX.** STEP bewaart notities en koppelingen als JSON in een pset en geeft ze bij lezen met elk lid terug
     (`task.notes = parsed` en `storedExternalLinks` met `...raw` in `ifcPsets.ts` en `src/engine/externalLinks.ts`).
     IFCX draagt alleen de leden van het type (`taskNoteFields.ts`), dus de zelfcontrole weigert zo'n planning met
     `self-check` en het veld (`tasks[1].notes[0].prioriteit: "hoog" → afwezig`); niets gaat stil verloren. De app maakt
     zulke leden zelf niet; ze kunnen uit een extensie of een met de hand veranderd bestand komen. Richting als het nodig
     wordt: de onbekende leden als tekst in het precieze veld meenemen, of ze bij de laadgrens laten vallen zoals STEP
     dat bij andere JSON-psets doet. Nagegaan met een script op het voorbeeld `10-villa-wassenaar.ifc`. — B

2365. **De doelcontrole van IFCX classificeert een onbekend bestaand doel met een volledige lezing.** Schrijft een
     IFCX-document naar een bestaand doel dat niet zijn eigen bekende versie is (Opslaan als over een bestaand `.ifcx`, of
     het eigen doel nadat de versie na een mislukte schrijfactie vergeten is), dan leest `classifyIfcx` dat bestand in de
     opslagworker helemaal (`ifcxTargetRefusal`). Het venster blijft reageren; de opslag wacht, bij 10.000 taken in de orde
     van seconden (niet gemeten in de app). Het eigen doel met een bekende versie toetst alleen de versie. — B (code), duur S

2366. **In de browser leegt de opslaankiezer een gekozen bestaand bestand vóór elke controle, ook bij een naam die niet
     bij het formaat past.** Een IFC-document dat met de flag `ifcx` aan in de kiezer een naam op `.ifcx` kiest (via "alle
     bestanden"), krijgt de melding `ifcx.nameMismatch` en de app schrijft niets; het gekozen bestand heeft de browser dan
     al leeg gemaakt of aangemaakt. Dat is de grens van main bij elk bestaand doel in die kiezer (knownbug 1899). Een
     IFCX-document gebruikt de kiezer niet: een nieuw doel krijgt het als download met de naam op het formaat. — B (code)

2372. **Opslaan als over een bestaand eigen IFCX classificeert op desktop dezelfde doelbytes twee keer.** Met beide
     flags aan toetst `placeOnDesktop` het gekozen doel na de kiezer en nog eens na het herstelrecord
     (`src/state/ownFileReplace.ts`). `capturedTargetReaders` deelt de STEP-scan van die vastgelegde bytes, maar de
     IFCX-classificatie start per controle opnieuw: één volledige lezing van het doel te veel (de duur staat bij 2365).
     Richting: deel binnen de poging één classificatie van de vastgelegde bytes, en laat beide identiteitscontroles en
     de vergelijking met de verwachte bytes bij vervangen staan. Gemeld door de review van #1223 ronde 2
     (GPT-6.2-Sol). — B

2373. **IFCX (F3-2, onder 2353): een zelfgemaakt bestand met een resource-, toewijzings- of baselinewaarde die STEP nooit
     teruggeeft, opent.** Voorbeelden: een exacte curve (`curveValues`) die niet aan het contourcontract voldoet (twee
     punten in plaats van 21; de belasting rekent er dan mee als exacte curve), een `costAmount` op een werktoewijzing,
     werkvelden op een kostentoewijzing, of een kostenresource met een tarief. Een bestand van de schrijver heeft ze nooit:
     STEP laat ze vallen (`normalizeCurveValues`, `normalizeAssignmentForResource`, `clearCostResourceFields`), en een
     tweede opslag zet ze recht zoals STEP. Een zelfgemaakt bestand dat precies de projectie is, opent wel, net als de
     gevallen van 2353. Richting als het nodig wordt: dezelfde als 2353, geen eigen toets per veld. Gemeld door de review
     van #1189 ronde 1 (blokkade 4, GPT-6.2-Sol); vastgelegd bij de herschrijving op de kern. — S

2374. **IFCX (F3-2): een toewijzing heeft geen eigen identiteit; haar id en pad volgen uit taak, resource en plaats.** STEP
     bewaart geen id per toewijzing (één `IfcRelAssignsToProcess` per taak; in de metadata `<GlobalId van de resource>#<plaats>`)
     en de STEP-lezer geeft elke toewijzing een willekeurig nieuw id. IFCX geeft haar na de STEP-rondgang het id
     `asgn-<taak>/<GlobalId van de resource>#<plaats>` (de aanvulling op R6), zodat twee opslagen byte-gelijk zijn.
     Verwijdert de planner een toewijzing, verandert de volgorde onder een taak of krijgt een toewijzing een andere
     resource, dan veranderen id en pad, zoals in STEP de naam in de metadata. De app gebruikt een toewijzings-id alleen binnen een geopend document (bewerkingen, MCP), en
     na openen van een STEP-bestand is het ook nieuw; een ander programma dat een toewijzing op haar pad volgt, of het
     crashherstel van F3-4 met twee toewijzingen aan dezelfde resource, kan het verschuiven wel merken. Richting: bij F3-4
     beslissen of een toewijzing een eigen identiteit krijgt (dan ook in STEP) en het herstelscenario met twee toewijzingen aan één resource vastleggen. Gemeld door de review van #1189
     ronde 1 (VERVOLG "Toewijzingsidentiteit verdwijnt over STEP", GPT-6.2-Sol). — B

2375. **Openen en opnieuw opslaan als IFC verliest de GlobalId van een verwijderde taak waar een baseline naar wijst;
     IFCX doet hetzelfde.** De STEP-lezer geeft die GlobalId terug als `baselineOrphanGuids` (uit `TaskGuids`), maar de
     app houdt haar bij openen niet vast (`documentDataFromImport` neemt `baselineOrphanGuids` niet over), en de volgende
     opslag schrijft voor die rij de afgeleide GlobalId van het taak-id. Gemeten op aia09-mp50 met een baselinerij naar
     de verwijderde taak `weg` met GlobalId `oud-weg`: eerste lezing `{"weg":"oud-weg"}`, na openen en opslaan de
     afgeleide GlobalId. IFCX draagt de eerste lezing precies (`openaec::ops::document.removedTasks`) en volgt STEP bij de
     tweede opslag (R6, punt 3), dus ook daar valt `oud-weg` weg. Een baselinerij die via die GlobalId weer aan een taak
     moest koppelen, koppelt dan niet meer. Richting: `baselineOrphanGuids` meenemen in de documentgegevens en de
     STEP-writer de GlobalId van een weesrij daaruit laten nemen; IFCX volgt dan vanzelf. Gevonden bij de herschrijving
     van #1189 op de kern. — B
2382. **IFCX: een planning uit een XER-import weigert op te slaan met alleen "planning" in de melding.** Dat ze niet
      opslaat is bedoeld: het P6-bronarchief (`xerSourceArchive` en wat daaruit volgt) draagt IFCX nog niet. Maar de
      weigering komt binnen als `invalid` met als veld `planning`, niet als `unsupported` met de veldnamen: de
      STEP-schrijver zet het compacte archief in het bestand, de lage STEP-lezer gooit zonder XER-reconstructie een
      fout, en de IFCX-schrijver vangt die vóór `unsupportedContent` af. `docs/ifcx-profiel.md` belooft bij het
      bronarchief een `unsupported`-weigering met veldnamen; de planner ziet alleen "planning" en niet waarom. Het
      bestand blijft bytegelijk en het document blijft gewijzigd (app-proef van 2367, met een echte XER-import). Zit
      al in main; gevonden bij de herstelronde van #1189 en bevestigd in review ronde 3 (Sol). Richting: het
      bronarchief herkennen vóór de STEP-rondgang en weigeren met `unsupported` en de veldnamen, of het profiel
      aanpassen aan wat er gebeurt. Sinds F3-5 komt de app hier bij Opslaan als niet meer langs: een
      XER-import vraagt eerst of het P6-bronarchief mag ontbreken en geeft de schrijver het archief dan niet mee
      (`ifcxInputWithoutXerArchive`); de weigering met "planning" geeft alleen nog de kern zelf, voor een invoer met
      archief. — B

2389. **Het bestandstype (IFC of IFCX) kies je alleen in het opslagvenster van de desktop-app.** Alleen
      `saveDocumentAsOnTurn` op de desktop met de flag `ifcx` biedt twee filters (`typeChoice`, `saveAsFileFilters` in
      `src/state/slices/fileSlice.ts`). Waar het niet kan: (a) de browser: Chromium maakt het gekozen bestand in de
      opslaankiezer al aan of leeg voordat de app iets controleert (knownbug 1899, 2366), en een IFCX-document schrijft
      een nieuw doel daar alleen als download (F3-4); de kiezer biedt dus alleen het type van het document, en omzetten
      kan in de browser niet; (b) een site-host: het opslagvenster van de site heeft geen type; (c) Ctrl+S zonder doel
      (een nieuw document) biedt alleen het type van het document, want Ctrl+S houdt het formaat.
      (d) Op de drie desktopplatforms geeft plugin-dialog 2.7.0 (RFD 0.16.0) alleen het gekozen pad terug. De extensie
      in dat pad bepaalt het bestandstype. Op Linux (GTK3) krijgt de planner bij een IFC-document ook na het kiezen van
      het IFCX-filter een IFC-bestand als hij `.ifc` laat staan of een naam zonder extensie opgeeft. In dat laatste
      geval vult de app `.ifc` aan (`withOneOfExtensions` in `pickSavePathTauri`). Met `planning.ifcx` wordt het IFCX.
      Op macOS heeft het opslagvenster geen typekeuzelijst. Geef daar de naam inclusief `.ifcx` op om naar IFCX om te
      zetten. Op Windows past het venster bij een filterwissel de standaardextensie aan. De app volgt het teruggegeven pad.
      Richting voor de browser is een eigen typekeuze vóór de kiezer met IFCX als download. Op Linux kan de app het
      gekozen filter gebruiken zodra plugin-dialog dat teruggeeft. Gevonden bij F3-5. — B (bibliotheekcode en
      platformdocumentatie, zonder proef met de native vensters)

2390. **Opslaan als naar een ander type stelt eerst de vragen van het type van het document, vóór het venster.** Het
      type kiest de planner in het venster, en Opslaan als rekent en vraagt zoals main vóór het venster, voor het type
      van het document (eis van F3-5: hetzelfde type doet precies wat main doet); pas na het venster rekent
      `saveAsInFormat` opnieuw in het gekozen type. Bij IFC naar IFCX geeft dat: (a) een open schemavraag (een
      IFC-bestand in een ander schema dat nog niet expliciet is opgeslagen) komt vóór het venster, ook als de planner
      daarna IFCX kiest; het antwoord zet `ifcSchema` en geldt voor een latere opslag als IFC; (b) een document met een
      gebouwmodel en vervallen koppelingen krijgt de vraag vóór het opslaan (#1270) over de IFC-merge die niet geschreven
      wordt, en na het kiezen van IFCX nog "alleen de planning": twee vragen na elkaar; (c) bij een ontbrekende bron komt
      "alleen de planning" vóór het venster (`missingSourceSaveAs`) en na het kiezen van IFCX nog eens (`ifcxSaveAs`),
      want een bevestiging geldt één keer (`spendPlanOnlyConfirmation`); (d) de merge van een groot gebouwmodel rekent
      vóór het venster voor niets als de planner IFCX kiest. Na omzetting van een IFC2X3-bron naar IFCX gebruikt een
      latere opslag als IFC het schema uit Projectinstellingen, standaard IFC4X3_ADD2. IFC2X3 is geen schrijfbare keuze.
      Richting: met de flag `ifcx` het type vóór het rekenen
      kennen (bijvoorbeeld de vragen en de merge na het venster), wat de volgorde van main voor hetzelfde type verandert;
      een keuze van de eigenaar. Gevonden bij F3-5. — B (code; (a) tot en met (c) niet in een proef nagespeeld)

2394. **IFCX in de browser: Opslaan als verbreekt de koppeling met het geopende bestand.** Met de experimentele
      instelling voor IFCX aan opent Chrome of Edge een eigen `.ifcx`-bestand met een schrijfbare verwijzing, en
      Ctrl+S werkt dat bestand bij. Kiest de planner daarna *Opslaan als*, dan downloadt de app een kopie (in
      `fileSlice.ts` gaat een IFCX-document buiten de desktop-app via `saveNewBytesDialog`), en volgens de bouwer van
      de gids vervalt daarmee de schrijfbare koppeling: elke volgende Ctrl+S is weer een download. De uitleg bij die
      download (`notifications.browserSavesAsDownload`, `src/state/browserSaveNotice.ts`) kan Chrome of Edge aanraden
      aan iemand die al in die browser werkt. Bij een gewone IFC-planning wordt het gekozen bestand wel het nieuwe
      opslagdoel. Hoort bij 2389 (de typekeuze en de browser). De keuze van de route is gelezen in de code; het
      vervallen van de koppeling en de melding zijn gemeld en niet nagespeeld in een browser. Gevonden bij de
      herstelronde van de gids voor IFCX (#804, F3-7); de gids beschrijft het gedrag zoals het is. Richting: in de
      browser het opslagvenster ook voor IFCX gebruiken, of de koppeling met het origineel houden na een download.
      Vóór de flag `ifcx` standaard aan gaat. — S
2395. **XER-export: een ingevulde einddatum van het project gaat niet mee en staat niet in de verliesmelding.** Vult
      de planner bij *Projectinstellingen* een einddatum in die na de laatste taak ligt, terwijl *Speling rekenen tot
      de einddatum van het project* uit staat, dan laat de XER-schrijver die datum weg
      (`src/services/xer/xerWriter.ts`), en de lezer leidt bij heropenen de einddatum af uit de taken
      (`src/services/xer/xerReader.ts`). De verliesmelding na de export (`src/state/xerExportNotice.ts`) heeft er geen
      regel voor. De IFC-schrijver bewaart de ingevulde datum wel. Ook op main. Gevolgd in de code door de reviewer
      van de gids voor IFCX (#1303, ronde 2), niet nagespeeld in de app; de gids zegt daarom dat de melding alleen de
      verliezen noemt die de app herkent. Richting: een regel in de verliesmelding voor de ingevulde einddatum, of de
      datum meeschrijven. — S

2396. **Een IFCX-bouwdeel waarvan de klasse alleen via lokale erfenis geldt, ontbreekt in de bronindex.**
      `readIfcxModelSource` leest bijdragen op hun letterlijk opgegeven pad. Het volgt geen `inherits` of
      `children` om een klasse op een ander pad te bepalen. Vóór de IFCX-flag standaard aan gaat, de samengestelde
      kindpaden en erfenis over meerdere lagen toetsen, ook bij een cyclus. — S (ontwerpstap fase 4, §6)

2397. **De leestijd en het piekgeheugen voor een groot extern IFCX-model zijn onbekend.** De proef van
      `readIfcxModelSource` gebruikt kleine bestanden. Meet vóór het standaard aanzetten van IFCX in CI
      hoeveel tijd en geheugen het hashen, decoderen en indexeren van echte modellen met geometrie kost.
      De meting onder 2350 gaat over het opslaan van een planning. — S (ontwerpstap fase 4, §4 en §6)

2404. **Een kring van ouders in een vreemde IFCX-planning kan taken zonder zichtbare wortel opleveren.**
      De import van `openaec::planning::activity.parent` controleert of elke ouder een taak is.
      Twee taken die elkaar als ouder noemen voldoen daaraan. Vóór de IFCX-flag standaard aan gaat
      de kring door de laadroute toetsen en bepalen hoe de planner die taken terugvindt. — S

2405. **Een ongeldige veldwaarde op een tweede werkplan kan de import van het eerste werkplan weigeren.**
      De IFCX-lezer toetst de bekende velden voordat hij het werkplan kiest. Tel een overgeslagen werkplan
      bij de gegevens die in de bron achterblijven en toets de veldwaarden van de ingelezen objecten. — S

2406. **Een verwijderde relatievertraging kan bij IFCX-import terugkomen.** Laat een ander programma beide
      gedeelde vertragingsvelden weg, dan kan de oude waarde uit `openaec::ops::sequence.lag` blijven staan.
      Vergelijk beide gedeelde velden samen met de projectie van de precieze vertraging, ook als ze ontbreken. — S

2407. **Overgeslagen werkschema’s ontbreken in de opgave van wat in de IFCX-bron achterblijft.**
      De lezer kiest één werkschema bij het eerste werkplan. Neem de overige werkschema’s mee in
      `leftBehind`, zodat de planner ze vóór de eerste eigen opslag terugziet. — S

2409. **Een ongebruikelijke alias van een IFCX-model kan buiten de bestandsvergelijking vallen.**
      De app herkent het bronpad en de bestandsidentiteit die het platform teruggeeft. Controleer vóór
      het standaard aanzetten ook aliassen op volumes zonder betrouwbare bestandsidentiteit en een
      externe vervanging tussen de laatste controle en het plaatsen. — S (ontwerpstap fase 4, §6)

2410. **Bij opnieuw kiezen van een open IFCX-planning toont het tabblad de vorige modelcontrole.**
      De app controleert het buurmodel opnieuw. Als dezelfde versie van de planning al open is, activeert
      ze het bestaande tabblad en vervalt de nieuwe controle. Een inmiddels gewijzigd model wordt pas
      zichtbaar na sluiten en heropenen. Leg bij stuk 5 vast hoe de modelcontrole op het open tabblad
      wordt ververst met behoud van de onopgeslagen planning. Gevolgd in de code bij de review. — S

2411. **Chromium kan een IFCX-model leegmaken als het als doel voor een ander document wordt gekozen.**
      Kiest de planner bij *Opslaan als* via *Alle bestanden* een bestaand IFCX-model, dan kapt de
      browser het bestand af voordat de app de handle krijgt en het doel kan weigeren. Dezelfde grens
      als bij 1899 en 2366 geldt ook voor een model van een ander. Gevolgd in de code, niet gemeten in
      de browser. Vóór de flag `ifcx` standaard aan gaat: een kiezer die het bestand intact laat, of
      een bevestiging vóór de kiezer. — S

2415. **Een hoofdtaak met een lege vroege eindtijd kan na openen tot het einde van haar kinderen lopen.**
      In een variant van `precieze-taken.ifcx` heeft Pakket 0 een vroege start van 07:00, een geplande start
      van 09:00, een leeg vroeg einde en een gepland einde op 1 maart 16:00. Na openen begint de taak om 07:00 en eindigt ze
      op 5 maart 00:00. De 09:00 blijft de geplande invoer. De proef ziet dit bij beide herkomsten, ook als een
      andere taak ‘datums zoals opgeslagen’ aanzet. De gedeelde IFC-laadroute geeft `captureRecordedDates`
      alleen een volledig vroeg paar als rekenuitvoer (ADR 0330). Ook de eigen IFCX-lezer met bronformaat en de
      STEP-lezer zonder XER-brontijden volgen die regel bij dezelfde velden (lege IFCX-tijd of STEP-slot `$`).
      Richting: in de gedeelde functie de vastlegging per kant beoordelen, met de vroege start van het restwerk
      en de eerdere werkelijke start van een lopende taak als proef. — B

2419. **Een uit Recent verdwenen IFCX-planning herstelt in de browser zonder schrijfdoel.**
      Crashherstel bewaart de id van de planning in Recent. Verwijdert de planner die vermelding of
      verdringen tien andere bestanden haar, dan zijn na herstel de taken en de modelverwijzingen
      beschikbaar en vraagt Opslaan opnieuw om een doel. Het verwijderen van de vermelding is
      nagegaan in `check-ifcx-herstel.ts`. — B

2422. **Een MCP-backup van een planning bij een IFCX-model laat de modelverwijzing stil weg.**
      *MCP → Veiligheid → Nu backup maken* en de automatische backup langs dezelfde schrijfroute schrijven
      een STEP-kopie van de planning. Die kopie bevat de modelverwijzing en de bouwdeelkoppelingen niet, en de
      app meldt dat niet (de backupknop zegt *Backup gemaakt*). De IFCX-planning zelf en het model blijven
      ongewijzigd. *Exporteren → IFC*, met en zonder bibliotheekbestand, meldt het verlies; de tool
      `planner_export_ifc` meldt het in haar antwoord zolang de flag `ifcx` aan staat. Zet de planner de
      flag uit terwijl zo'n planning nog open is, dan ontbreken de koppelingen in de STEP-export en
      ontbreekt ook die melding. Nog na te gaan: *Toepassen* in het IFC-paneel op zo'n planning. Vóór de flag `ifcx` standaard aan gaat: de backup van zo'n planning als IFCX schrijven en één
      plek kiezen waar elke STEP-kopie van zo'n document langs moet (`buildWriteIFCInput`). Neem daarbij het
      heropenen mee: een IFCX-backup staat in de backupmap en niet naast het model, dus de zoekactie naar het
      buurmodel vindt het model daar niet. Gevolgd in de code bij de review van #1320, ronde 3 en 4. — S

2423. **Bij Opslaan als IFC kan de omzetvraag verschijnen voor een doel dat de app daarna weigert.**
      Kiest de planner bij een planning bij een IFCX-model als `.ifc`-doel een alias van het model of van
      de geopende IFCX-planning, dan stelt de app eerst de vraag *alleen de planning*, berekent bij ja de
      STEP-uitvoer en weigert pas daarna het doel. Er wordt niets geschreven; de planner beantwoordt een
      overbodige vraag. Gevolgd in de code bij de review van #1324, ronde 1. Richting: het gekozen doel
      en de documentidentiteit vóór de vraag toetsen en de laatste controle vlak vóór plaatsing houden. — S

2424. **Valt de app uit tussen de opslag van een IFCX-planning en de vernieuwde herstelset, dan kan crashherstel de oudere stand aanbieden.**
      Op de desktop schrijft *Opslaan* eerst het planningsbestand en vraagt daarna een actuele
      herstelronde. Stopt het hele proces daartussen en ligt er al een herstelset van versie 6, dan laadt
      de app na herstart die oudere stand, zonder haar te vergelijken met de nieuwere planning op het
      schrijfdoel. Het opgeslagen bestand zelf is goed. Gevolgd in de code bij de review van #1325,
      ronde 1; de proef onderbreekt vóór de manifestwrite en niet erna. Vóór de flag `ifcx` standaard
      aan gaat: bij herstel de herstelde stand vergelijken met het schrijfdoel, met een proef die na de
      plaatsing onderbreekt. — S

2425. **Een vreemd IFCX-taakpad in de vorm van een eigen tekstpad kan de eerste opslag blokkeren.**
      Met het pad `t-0061` voor de eerste taak in `uitbreidingen.ifcx` opent de planning. Bij
      opslaan leest de eigen lezer uit dat pad een andere GlobalId dan de vreemde lezer eraan gaf.
      De zelfcontrole weigert de kopie. Gezien via Openen en Opslaan met de schakelaar IFCX aan. — B

2426. **Na verwijderen van de eerste van twee taken met dezelfde UUID kan de IFCX-kopie worden geweigerd.**
      Open `planningsimport/gevel.ifcx`, verwijder Metselen en sla op. Afwerken heeft een pad met
      dezelfde UUID als de verwijderde taak, met een andere schrijfwijze. Bij teruglezen krijgt Afwerken
      een andere GlobalId en de zelfcontrole weigert de opslag. Gezien op de eerste opslag naast de bron. — B

2429. **Een lang openstaande vraag van Automatisch opslaan vertraagt de volgende opslag van dat bestand.**
      Het ritme voor een gebouwmodel meet van het begin tot het einde van een opslagronde. Ook de tijd waarin de planner
      de vraag over vervallende IFC-gegevens leest, telt mee. Blijft de vraag een minuut open, dan plant het ritme de
      volgende ronde op zijn vroegst tien minuten na het begin van de vorige. Crashherstel heeft zijn eigen klok.
      Gevolgd in `fileAutoSave.ts` en `modelAutoSaveRhythm.ts`. Richting: alleen de tijd voor berekenen en schrijven
      laten meetellen voor deze ondergrens. — S

2430. **Automatisch opslaan op de desktop kan na een nieuwe bewerking nog de eerder goedgekeurde IFC-versie plaatsen.**
      Bewerkt de planner het document terwijl de oorspronkelijke versie opzij wordt gezet, dan is de laatste
      inhoudscontrole al voorbij. De goedgekeurde bytes kunnen op schijf komen. De nieuwe bewerking blijft in de
      app als gewijzigd staan. De aanroep in `fileAutoSave.ts` geeft de tweede inhoudscontrole van
      `src/services/fileAccess/ownFileReplace.ts` niet mee. Vóór de flag `ifcForeignContent` standaard aan gaat
      moet ook Automatisch opslaan de inhoud na het opzijzetten opnieuw toetsen. — B

2431. **Zet de planner de flag `ifcx` uit terwijl een ronde van Automatisch opslaan wacht, dan kan die ronde nog één keer IFCX schrijven.**
      Een al gekozen ronde gebruikt de flag van het moment waarop ze begon. Wacht ze nog op schrijfrecht
      of op haar beurt, en is de planning ongewijzigd met hetzelfde schrijfdoel, dan schrijft ze de
      IFCX-planning nog één keer met de verwijzingen. Gevolgd in de code bij de review van #1325, ronde 3.
      Vóór de flag `ifcx` standaard aan gaat: de actuele flag ook vlak vóór de plaatsing toetsen, met een
      wachtende ronde als proef. — S

2432. **Vervangt een extensie het document terwijl de automatische IFC-vraag openstaat, dan blijft de oude vraag staan.**
      Een extensie kan via `api.data.loadProject` de inhoud van het actieve tabblad vervangen terwijl
      Automatisch opslaan op een antwoord wacht. De vraag blijft zichtbaar voor het oude bestand, en een
      sluitverzoek wacht zonder tijdslimiet op dat antwoord. *Annuleren*, Escape of het kruisje beëindigen het
      wachten; bij *Opslaan* voorkomt de controle op de documentidentiteit dat de oude bytes worden geschreven.
      Gevolgd in de code bij de review van #1329, ronde 3. Vóór de flag `ifcForeignContent` standaard aan gaat:
      het vervallen van het document of zijn inhoud annuleert de oude vraag via het bestaande antwoordpunt. — S

2433. **Bij twee gelijknamige bestanden in verschillende mappen is de automatische IFC-vraag lastig te herleiden.**
      Als een ander tabblad de vraag stelt, noemt de titel alleen de bestandsnaam. Bij twee keer `week12.ifc` en
      hetzelfde aantal vervallen koppelingen zien de vragen er hetzelfde uit. *Opslaan* geeft toestemming voor
      latere automatische opslagen van het document dat de vraag stelde. De controller kent de document-id en het
      doel, maar de dialoog toont alleen de naam en het aantal. Gevolgd in `fileAutoSave.ts` en
      `ForeignChangesQuestionDialog.tsx`. — S

2434. **Na het wissen in een eigen bestand met een gebouwmodel staat de applicatie OPS twee keer in de uitvoer.**
      `check-ifc-foreign-verwijderen.ts` met `OPS_IFC_UITVOER_MAP` (proef `eigen`, van `eigen-plus-model.ifc`): na het
      wissen van "Set up site" en de eerste opslag bevat `eigen.uitvoer.ifc` naast de `IfcApplication` `#5` uit de
      bron een tweede, `#9281`, met dezelfde `ApplicationIdentifier` (`OPS`), naam en versie. IfcOpenShell
      0.9.0.post1 meldt daarop `IfcApplication.UR1` en `UR2`; de bron zelf valideert zonder die meldingen. Gezien bij
      de bouw van #1425. Vóór de flag `ifcForeignContent` standaard aan gaat: de schrijver hergebruikt een bestaande
      eigen `IfcApplication`, met een proef die de uitvoer valideert. — B
