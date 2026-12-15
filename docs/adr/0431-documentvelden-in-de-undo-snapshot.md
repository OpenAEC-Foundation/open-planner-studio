# Documentvelden in de undo-snapshot: data en derived

Een documentveld heeft in `DOCUMENT_FIELDS` een rol in de undo-snapshot (`SnapshotRole`): `'data'`, `'derived'` of
`'none'` (ADR 0432 en 0433 voor de laatste). `'data'` is projectdata die de gebruiker zet en die in het bestand staat;
`'derived'` is een rekenresultaat of weergavemodus. Beide staan in de snapshot en beide worden per referentie bewaard,
zonder diepe kloon: Immer muteert de basis niet en bevriest de state diep, zodat een gedeelde snapshot niet mee kan
veranderen (`check-mutation-cost.ts` toetst de bevriezing na elke soort mutatie, en dat de bronbestanden die het leest
`setAutoFreeze` niet aanroepen).
Het onderscheid telt voor `documentDataChanged` (`snapshot.ts`): die kijkt alleen naar `'data'`, en een MCP-transactie
en een batchstap gebruiken haar om te beslissen of er iets veranderde (ADR 0240).

## Gevolgen

- `activeBaselineId` en `comparedBaselineIds` (issue #391) zijn `'data'` en niet `'derived'`: de gebruiker kiest ze en ze
  gaan mee in het bestand (`IFC_SAVE_KEYS`). Als `'derived'` zag `documentDataChanged` een andere actieve baseline niet,
  en telde een MCP-transactie die alleen de actieve baseline wisselt als "niets gewijzigd".
- `ifcGlobalIds` is `'data'`: de writer geeft bestaande objecten hun GlobalId uit het ingelezen bestand terug (regel
  `tauri-ifc`, *GlobalIds*), en de IFC-editor kan die identiteit wijzigen.
- `project` staat helemaal in de snapshot. Dat mag alleen als elke mutator van een projectveld (in `projectSlice`) zelf
  een undo-stap maakt: een projectveld zonder eigen undo-stap springt bij het ongedaan maken van een andere bewerking
  mee terug.
- `calendar`, de afgeleide kopie van de projectkalender, staat ook als `'data'` in de snapshot. `restoreSnapshot` roept
  daarna `syncProjectCalendar` aan, die de kopie uit `calendars` zet; ontbreekt de bibliotheekregel, dan promoveert die de
  huidige `calendar` tot bibliotheekregel (`promoteProjectCalendarToLibrary`). Zonder eigen snapshotwaarde zou dat de nieuwe
  kopie zijn in plaats van de herstelde.
- `recordedDates` en `datesAsRecorded` zijn `'derived'`, net als `cpmResult` en `scheduleStale`: ze worden als geheel
  vervangen, en samen met `tasks` draait één undo de datums en de modus terug. Daarom maakt `runCPM` een undo-stap
  als het de modus *Datums zoals opgeslagen* verlaat (regel `state`, *Datums zoals opgeslagen*). Een tweede geval is
  de minutenomzetting van een ouder document: verschuift de berekening daarbij datums en loopt ze niet binnen een
  bewerking (`withinEvent`), dan legt `runCPM` die omzetting als eigen stap vast (`recordMinuteModelTransition`), en
  Ongedaan maken zet de datums terug. De stand vóór die stap is die van een heropend bestand dat in de modus werd
  opgeslagen: de modus met de herkomst die heropenen kiest (`recordedDatesSource`; `ifc` voor oude IFC-datums, `xer` bij
  een XER-bronarchief), de omzetting afgerond. Tot december 2026 hield hij de vlag
  "omzetting open" en geen bronformaat; dan schreef Ctrl+S een oud bestand dat bij heropenen opnieuw werd omgezet, en
  weigerde de merge het (knownbugs 2905, 2913 en 2914). Een gewone berekening daarbuiten vervangt `cpmResult` en `scheduleStale` zonder
  undo-stap.
