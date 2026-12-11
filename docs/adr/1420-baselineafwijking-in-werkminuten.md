# Baselineafwijking in werkminuten

De start- en eindafwijking tegen de baseline tellen werkminuten op de projectkalender en tonen die als werkdagen met
één decimaal, onder elk rekenprofiel (besluit eigenaar 8 december 2026). Later is positief, zoals in MS Project.
Vroeger telde de afwijking hele datums (`CalendarEngine.signedWorkDaysBetween` op twee afgekapte datums): een einde
van 16:00 naar 12:00 de dag erna gaf +1 terwijl het 5 werkuren was, en een uitloop van een paar uur op dezelfde dag
gaf 0 en "op schema".

- **Eén functie.** `varianceWorkDays` in `src/engine/variance.ts` rekent de afwijking voor het variance-rapport, de
  rasterkolommen *Startafwijking* en *Eindafwijking*, de tabelrapporten (voortgang, WBS-samenvatting,
  voortgangscurve) en de MCP-tools `planner_compare_baseline` en `planner_analyze_delay`. De dagtelling van
  `CalendarEngine.signedWorkDaysBetween` blijft ongewijzigd: de solver (vrije speling), de nivelleerder en de DCMA-
  toetsen tellen bewust hele werkdagen en roepen haar nu zelf aan.
- **Een werkdag is de werkdag van de kalender.** De minuten gaan door `CalendarEngine.hoursPerDay × 60`, de
  meest voorkomende lengte van een werkdag in de werkblokken. Zo is een verschuiving over hele werkdagen een geheel
  getal, en is 5 werkuren bij een werkdag van 8 uur 0,625, getoond als +0,6.
- **Afgerond in de waarde, niet alleen in de weergave.** De functie geeft de afwijking al op één decimaal
  (half van nul af, symmetrisch voor plus en min). Status, kleur, celtekst, PDF en MCP lezen hetzelfde getal, dus een
  cel die 0,0 toont kan niet "later" heten.
- **De drempel voor *Op schema* is die afronding.** Een eindafwijking onder een twintigste werkdag (bij 8 uur per
  dag minder dan 24 minuten) is 0 en dus op schema; vanaf 24 minuten is het +0,1 en later. Een drempel van precies
  0 minuten zou een taak die een minuut uitloopt "later" noemen met een getoonde afwijking van 0,0.
- **Een datum zonder tijd telt als de rand van zijn dag.** Een oude baseline in dagen bewaart alleen datums. Voor een
  start telt zo'n datum als het begin van het eerste werkblok van die dag, voor een einde als het einde van het
  laatste werkblok (een nachtdienst die na middernacht doorloopt hoort bij zijn begindag, ADR 0222). Een dag zonder
  werkblok telt van middernacht tot middernacht. Zo krijgt een oude dagbaseline tegen een einde om 16:00 op dezelfde
  dag 0 en geen −1.
- **Een mijlpaal is één moment.** Voor een mijlpaal in de baseline geldt de rand die bij haar soort hoort, voor beide
  afwijkingen (`varianceSideOf`): een eindmijlpaal het einde van de werkdag, anders het begin, zoals de omzetting naar
  het minutenmodel haar plaatst. Anders telde dezelfde datum als 07:00 voor de start en 16:00 voor het einde, en kreeg
  een ongewijzigde mijlpaal −1 of +1.
- **De voortgangscurve volgt.** Of een taak in de curve te laat is ten opzichte van de baseline, beslist nu dezelfde
  eindafwijking (groter dan 0), op de projectkalender, in plaats van een vergelijking van datums. Een uitloop op
  dezelfde dag telt zo ook daar.

Bewaking: `tests/planning/check-baseline-oude-dagtelling.ts` §6 (de gevallen uit het besluit, de drempel, datums
zonder tijd en een werkdag van 10 uur) en `check-baseline-referentie.ts` (de mijlpalen van
`showcase-verbouwing-eengezinswoning.ifc`).
