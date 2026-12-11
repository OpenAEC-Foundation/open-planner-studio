---
paths:
  - "src/engine/work/**"
  - "src/types/workRule.ts"
  - "src/state/calendarTasks.ts"
  - "src/state/taskTypesNotice.ts"
  - "src/state/taskTypesVisibility.ts"
  - "src/state/gridTransaction.ts"
  - "src/state/assignmentMutations.ts"
  - "src/state/splitMutations.ts"
  - "src/state/runtime/createMcpTransactions.ts"
  - "src/state/slices/taskSlice.ts"
  - "src/state/slices/resourceSlice.ts"
  - "src/components/task-sections/TaskWorkRuleField.tsx"
  - "src/components/task-sections/TaskAssignmentsSection.tsx"
  - "src/utils/taskDefaults.ts"
  - "tests/planning/check-work-*"
  - "tests/mcp/cases-work-rule.ts"
  - "tests/browser/work-rule.spec.ts"
---

<!-- Verplaatst uit CLAUDE.md bij de merge van de rules-structuur in PR #170 (taaktypes-etappe). Laadt alleen
wanneer Claude een bestand leest dat op `paths` past. De contour-kant staat in de `contour`-rule. -->

### Werkregels (taaktypes): duur, inzet en werk als driehoek

Spec: `docs/superpowers/specs/2026-09-04-spec-taaktypes-opgeslagen-werk.md`. `Task.workRule` ∈
FIXED_DURATION_RATE (standaard, het gedrag van vóór de etappe) | FIXED_DURATION_WORK | FIXED_WORK |
FIXED_RATE, anders `Project.defaultWorkRule`. De pure kern `src/engine/work/workTriangle.ts` werkt op de
RESTERENDE toestand (werk = restduur × inzet; W en I opgeslagen, R afgeleid en naar boven afgerond op hele
dagen/minuten); de brug `src/engine/work/workRuleApply.ts` (`captureTriangle` vóór de mutatie → `settle…`
erna) is bedraad in `taskSlice.updateTask`/`setTaskWorkRule`,
de gedeelde muteerlichamen `src/state/assignmentMutations.ts` (toewijzingen en resources; gebruikt door
`resourceSlice` én de MCP-draft) en `src/state/splitMutations.ts` (splits), `gridTransaction.ts` en de
MCP-tweeling in `createMcpTransactions.ts`.

Een duur die uit de driehoek komt (inzet/werk/resource erbij-eraf onder FIXED_WORK/FIXED_RATE) zet
`scheduleStale` en loopt door `settleDurationAftermath` (contour + importsplits herschalen, Z8-venster en
bevroren walks wissen), precies als een duurbewerking; op een gestarte taak wordt de rest dan expliciet
geschreven (`remainingTime`/`remainingMinutes`) zodat niets drift. Een voortgangsbewerking is géén
duurbewerking (de poort is de totale werkduur). Verandert het restwerk van een toewijzing mét contour, dan
zakt de contourhoogte mee (`reconcileContourWork`, "vorm blijft, hoogte zakt"). Materiaalresources sturen
de duur nooit.

Verandert een losse bewerking aan één toewijzing in de store (`assignResource`, `updateAssignment`,
`unassignResource`, `setAssignmentWork`) de uren van een ANDERE werkresource op die taak zichtbaar, dan
meldt de app dat met de nieuwe duur, per resource "oud → nieuw" en de knop Ongedaan maken
(`otherWorkNotice.ts`, #954, eigenaarsbesluit 2026-11-21). De melding hoort bij de geschiedenisstap van de
bewerking: `notifyOtherWorkChanged` vergelijkt vóór en ná van die stap, met het getal van *Werk (u)*
(`engine/work/shownWork.ts`, gedeeld met het paneel, dus ook een contoursom) op twee decimalen; een tweede
toewijzing van dezelfde resource telt niet als ander persoon. De melding met haar knop (`undoHistoryEvent`)
blijft precies zo lang als het document in de stand van die stap staat (`watchNotice`, een abonnement op de
store): haar stap is de stap van Ctrl+Z en de projectdata zijn dezelfde (elk 'data'-veld behalve de taken,
die ook de berekening schrijft). Een nieuwere stap, Ctrl+Z, een documentwissel of een bibliotheekverversing
haalt haar definitief weg; F5 laat haar staan. Geen eigen stap (batch, extensie) of een stap
in een bewerksessie ⇒ geen melding: Taak bewerken bundelt meerdere bewerkingen tot één stap en heeft
Annuleren als weg terug (knownbug 2054). MCP, raster en `removeResource`/`moveAssignment` melden niets
(knownbug 2050). Test: `check-work-others-notice.ts`.

Een **kalenderwissel** (taak-/projectkalender of andere uren per dag in een kalender) verandert de
slotgrootte en loopt daarna óók door de regel (`applySlotChange`/`settleCalendarChange`: Vast werk/Vaste
inzet ⇒ duur; Vaste duur en werk ⇒ inzet; standaard ⇒ werk volgt, byte-identiek); de contour-as herschaalt
daarbij van de oude naar de nieuwe werkminuten (ook zonder dagverandering), en een project-/kalender-
wijziging die duren verandert meldt hoeveel (`notifyWorkRuleDurationsChanged`). Alle aanroepers delen
`captureCalendarChange` → mutatie → `settleCalendarChange` (store, raster — als EIGEN stap vóór de rest van
de paste —, MCP-tweeling, projectkalender, kalenderinhoud, en de hele bibliotheek via
`captureCalendarLibraryChange`/`settleCalendarLibraryChange` in `state/calendarTasks.ts`:
`commitCalendarLibrary` — de kalenderdialoog, dé UI-route voor uren per dag — en `removeCalendar`); de
contourhoogte wordt daarin tegen het werkelijke werk per toewijzing verzoend, niet tegen een regelvlag.
Ook elke **bibliotheekverversing** van een kalender (H6, eigenaarsbesluit 2026-09-26 "zelfde regel als de
dialoog") loopt zo, via `applyCalendarLibraryChange` (draft) of `settleCalendarLibraryChangeOnPayload`
(plain payload, activatiegrens): `refreshAllDocumentsFromPool` (actief én elke slapende payload),
`materializeBehindOnlyRefresh` (openen/wisselen/herstel/bibliotheekimport),
`updateProjectCalendarFromLibrary`, `linkRecognizedItems` en `resolveDeviation('company')`. De settle erft
de undo-aard van zijn route (verversingen niet-undoable, geen `isDirty`; expliciete gebaren in dezelfde
stap) en meldt per document (`notifyCalendarLibrarySettle`; slapend: `DocumentEntry.pendingWorkRuleSettle`,
gemeld bij activering) — zie `docs/library.md`. Twee randpaden die de slot óók kunnen wijzigen
(`setCalendar` en de `workTime`-verwijdering in de MCP-kalendertool) zijn bewust NIET bedraad — zie
`docs/TODO.md`.

Een duurbewerking op een LOPENDE taak (gestart, niet voltooid; ook 0 % met werkelijke start) houdt het
gedane werk (% × duur) gelijk: de rest schuift exact mee met Δ in de eigen eenheid en `completion` wordt
oud % × oude duur ÷ nieuwe duur, onafgerond (`carryRemainingThroughDurationEdit`, pure kern
`durationEditProgress`; eigenaarsbesluit 2026-09-26 "optie 2", herbouw van #232). Een nieuwe duur KORTER
dan het gedane werk wordt geweigerd — geen klem op 0 meer: store/extensie-API via `durationEditRefusal`
vóór de snapshot met melding `durationBelowDoneWork`, "Taak bewerken" slaat niets op, raster celfout
`durationBelowDoneWork`, MCP zachte weigering per item (`planner_update_tasks` meldt een aanpassing als
`progressAdjusted`). Precies gelijk ⇒ 100 %, en dan houdt elke werkresource haar verrichte werk en krijgt ze
restwerk 0, onder elke regel (`completedByDurationEdit` in `settleDurationEdit`, vóór de positieve-restweigering
van de kern; het vervallen restwerk wordt niet als verricht geboekt). Dat geldt alleen als de nieuwe totale duur
gelijk is aan het gedane deel van vóór de bewerking. Geeft dezelfde bewerking zelf voortgang op, dan wint die; een
lopende taak met vaste duur en inzet, een arbeidsresource en zonder vastgelegde urenverdeling boekt een
verlenging met een hoger percentage in twee stappen binnen één opslag: eerst de duur, dan de voortgang.
Een expliciet meegegeven restduur blijft staan. Zie knownbug 367 voor verkorten, andere werkregels en
taken met een vastgelegde urenverdeling.
`setTaskSplits` valt erbuiten. Schrijft de brug de rest expliciet vanuit de driehoek of een kalenderwissel
op een gestarte taak, dan volgt `completion` daaruit als 1 − rest ÷ duur (`syncCompletionToRemaining`,
eigenaarsbesluit 2026-09-06), zodat Gantt-balk, solver en rapportage één waarheid delen — spec §6.4/§6.5,
meetlat 32–36. IFC schrijft `completion` verliesvrij (`ifcCompletionReal`; hele procenten byte-identiek).

Regressie: `tests/planning/check-work-triangle.ts` (kern + meetlat `work-triangle-cases.json`),
`check-work-rule-mapping.ts` (MSP/P6/XER-vertaling) en `check-work-rule-store.ts` (store/raster/MCP). Via de
MCP-bridge: `planner_update_tasks`/`planner_add_tasks` `fields.workRule`, `planner_manage_assignments`
`update.remainingWorkMinutes` en `planner_update_project` `defaultWorkRule` (`tests/mcp/cases-work-rule.ts`).

UI: zichtbaar wanneer de instelling **Toon werkregels en werk** (Planning → Berekenen; `ui.showTaskTypes`,
`ops-showTaskTypes`, default uit) aan staat óf het document zelf taaktypedata draagt (`taskTypesVisible` in
`DOCUMENT_FIELDS`, afgeleid bij laden via `hasTaskTypeData`); gemeld wordt dat alleen bij opgeslagen werk,
een projectstandaard of een eigen regel (`taskTypesNeedNotice`, E4 — een uit het importveld afgeleide regel
ontsluit stil), één keer per document (`taskTypesNotice.ts`); selector `taskTypesUnlocked`
(`src/state/taskTypesVisibility.ts`). Dan: `TaskWorkRuleField` in paneel en dialoog, de kolom **Werk
(u)** met slotjes in de kop van `TaskAssignmentsSection` (één regel per resource; CSS `.assignment-list`
in globals.css, kop en regels als subgrid), en de rasterkolommen `task.workRule` en
`assignment.remainingWork` (alleen `available` wanneer ontsloten; `TaskColumnContext.taskTypesUnlocked`).
Gidsen: `public/docs/{nl,en}/howto-werkregel-kiezen.md` en het veld *Taaktype* in `ref-taak-eigenschappen.md`; browserspec `tests/browser/work-rule.spec.ts`.

Besluiten in de werkregelbrug (`workRuleApply.ts`) staan in `docs/adr/`: momentopname, bewerking en terugschrijven
(0200), verricht en resterend werk per toewijzing (0201) en vast werk als urenmaat, ook bij openen (0202).

Keuzes die verrassen in de taaksecties (`src/components/task-sections/`, zonder commentaar), zoals de luie lijst
*Verplaats naar…* en de uitleg bij *Werkregel*: `docs/adr/0850-taaksecties-keuzes-die-verrassen.md`.

Waarom `importedAssignmentRate` (`workRuleMapping.ts`) een P6-resttempo binnen 1e-5 als het begrote ziet: ADR 0900.
