---
paths:
  - "src/engine/contour/**"
  - "src/engine/scheduler/ResourceLoad.ts"
  - "src/engine/scheduler/ResourceLeveler.ts"
  - "src/services/contourIo.ts"
  - "src/components/dialogs/Contour*.tsx"
  - "src/components/task-sections/TaskAssignmentsSection.tsx"
  - "src/utils/taskDefaults.ts"
  - "src/state/slices/resourceSlice.ts"
  - "src/state/assignmentMutations.ts"
  - "tests/planning/check-contour-*"
---

<!-- Verplaatst uit CLAUDE.md (2026-09): laadt alleen wanneer Claude een bestand leest dat op `paths` past. Inhoud overgenomen; kruisverwijzingen wijzen naar het betreffende rules-bestand. -->

### De contour-engine: werkverdeling-per-dag als data, de curve-formule als terugval

Besluiten van dit onderdeel: `docs/adr/0002-contour-is-data-op-de-taakas.md`,
`0003-contour-herschalen-bij-duurwijziging.md`, `0004-contourfasen-zijn-weergave.md` en
`0005-curveweergave-los-van-verdeling.md`; de gevolgen van een duurwijziging in `utils/taskDefaults.ts`: `0214`. De code van `src/engine/contour/` heeft geen commentaar meer.
Besluiten van de nivelleerder (`src/engine/scheduler/ResourceLeveler.ts`, zonder commentaar): `docs/adr/0160` tot en
met `0165` (eigen verse planning, vaste last en pins, kandidaten op de taakkalender, het poolgrootboek, venster en
reden, onderbrekingen).
Besluiten van de belastingmotor (`src/engine/scheduler/ResourceLoad.ts`, zonder commentaar): `docs/adr/0310` tot en
met `0314` (de formule `distributeUnits`, vorm en totaal van de dagslots, boeken op de plaatsing, capaciteit en reden
van overbezetting, het histogramrapport).
Keuzes die verrassen in `TaskAssignmentsSection` (de luie lijst *Verplaats naar…*): `docs/adr/0850-taaksecties-keuzes-die-verrassen.md`.

`src/engine/contour/contourEngine.ts` (puur, 2026-09) is de rekenkern voor **resource-contouring**:
een contourprofiel (`Task.timephasedContours`, periodes op de cumulatieve werkminuten-as van de taak
— dezelfde as als `TaskSplitGap`) wordt per dagslot (`hoursPerDay × 60`) omgerekend naar werkminuten,
en daaruit naar eenheden per dag. `ResourceLoad.ts`'s `assignmentDayUnits` is de ENE verdeelfunctie
die histogram, overallocatie, nivelleerder (`ResourceLeveler.ts`) en bezettingsoverzicht delen:
(1) een opgeslagen contour (gekoppeld aan de toewijzing via `TaskTimephasedContour.resourceId`,
`matchContoursToAssignments`) ⇒ data, zonder de hele-eenheden-afronding; (2) `ResourceAssignment.
curveValues` (de exacte 21-punts P6-/MSPDI-curve, `CONTOUR_SHAPE_VALUES`-vorm) ⇒ eveneens data;
(3) opgeslagen werk (`ResourceAssignment.remainingWorkMinutes` [+ `actualWorkMinutes`], taaktypes-
etappe) ⇒ als data met de curvevorm over de duur gespreid; (4) anders de bestaande `distributeUnits`-
formule, byte-identiek. De engine raakt **geen taakdatum**:
de CPM-datums van een import blijven bij laag 3/4 van de Z8-beslistabel en `splitGaps` — de
fidelity-poort bewaakt dat. Een duurwijziging (`taskSlice.updateTask`, `createMcpTransactions`,
`taskEditPlan`) herschaalt de contour én de importsplits proportioneel via `taskDefaults.ts`'s
`rescaleTaskContours` (actuals blijven; werkbehoud volgt de effectieve werkregel via
`taskDefaults.ts`'s `contourKeepsWork` — zonder eigen `workRule` telt `mspTaskType === 'FIXED_WORK'`
of een werkbeschermende `Project.defaultWorkRule`). Oude én nieuwe duur meet elke route (store, raster,
MCP) op dezelfde as, `contourEngine.ts`'s `taskAxisMinutes` (via `taskWorkMinutesOf`): werktijd in
werkminuten, kalendertijd in klokdagen × werktijd per dag, in dagen én in uren — zo herschaalt een
eenheidswissel op dezelfde klokuren niets (knownbug 265, `check-contour-unit-switch.ts`). Een
datum-/kalender-/toewijzingswijziging raakt de as niet (een kalenderwissel
herschaalt de as wél van oude naar nieuwe werkminuten — zie de `taaktypes`-rule). Verandert het
restwerk van een toewijzing mét contour, dan zakt de contourhoogte mee (`reconcileContourWork`, "vorm
blijft, hoogte zakt"). `src/services/contourIo.ts` is de adapterlaag:
MSPDI `<TimephasedData>` (Type 1/2, per werkdag) en P6 `<ResourceCurve>` + `<ResourceCurveObjectId>`
+ de `PlannedCurve`/`RemainingCurve`/`ActualCurve`-spreidingsstrings (`"werkuren:periodeuren;…"`,
MPXJ `TimephasedHelper`) round-trippen daar doorheen — let op: P6's `<PlannedCurve>` is dus GEEN
curvenaam (dat was een fout van de vroegere writer; de lezer accepteert die naamvorm nog als compat). In de urenmodus
rekenen de MSPDI-lezer en -writer tussen kloktijd en de as via één omrekening: de segmenten van `workPlacement`
(`taskAxisSegments`, `axisAtMoment`, `segmentMoment`), dezelfde plaatsing als belasting en dialoog, in de maat van de
taak (`taskCountsInWorkdays`); een korte werkdag is in de dagenmaat een hele werkdag op de as (#1541). Er is één
boekingsregel, `contourBookings` (`workPlacement.ts`): `contourCut` telt haar boekingen per dag op voor de belasting, en
de MSPDI-writer schrijft dezelfde boekingen op de plaatsing van `taskWorkPlacement` als records; werk dat op geen dag
geboekt wordt, meldt hij als verlies (`exportContourWorkLost`). Belofte: de dagtotalen, voor een urenverdeling die past
op de actieve werkstroken van de geschreven taak, in de urenmodus (ADR 1080).
De IFC-lezer leidt resource-ids af uit het GlobalId (`res-ifc-<GlobalId>`) en mapt `contour.resourceId`
daarom terug (`remapContourResourceIds` → `mappedResourceId`: zelfde id, anders
`ifcGuid128(ifcObjectSeed('res', id))`, anders de oude `ifcGuid(id)`). Bewerken in de UI (etappe contour-UI + fasen-editor): `ContourDialog.tsx`
achter de knop **Urenverdeling…** per toewijzing in `TaskAssignmentsSection` (onder de uitklapknop op de
resourcenaam, `data-ops-assignment-expand`) — in FASEN (aaneengesloten
werkdagen met één inzet, `src/engine/contour/contourPhases.ts`: run-length over de werkdagslots,
splitsen/samenvoegen/grens/inzet), als sleepbare SVG-strook (`ContourPhaseStrip.tsx`, in het venster,
dus buiten de Gantt-renderergrenzen) én als tabel; vorm-als-data, toepassen/loslaten — op het pure
bewerkmodel `contourEdit.ts` (dagslots ↔ periodes met gat-herinvoeging; de OPSLAGvorm blijft per werkdag:
aaneensluitende stukken van een dag zijn één periode, een onderbreking midden op de dag geeft er twee) en de store-actie `resourceSlice.setAssignmentContour` (undo, `isDirty`, GEEN
`scheduleStale`: een contour raakt geen datum en maakt geen split; een 0-inzet-fase blijft binnen de duur;
een aanwezig werkveld van de toewijzing volgt de contoursom, `syncAssignmentWorkToContour`).
Dagenlijst via `contourDayModel` (`src/engine/contour/contourDays.ts`), dat de dagen van `taskLoadPlacement` neemt,
dezelfde plaatsing als histogram en nivelleerder op een kalender met werkblokken (ADR 0312); deel 7 van
`check-f4b-contourdagen.ts` toetst in de broncode van de dialoog dat die `contourDayModel` aanroept en `taskWorkDayIsos`
niet. Regressie:
`tests/planning/check-contour-engine.ts` en `tests/browser/contour-dialog.spec.ts`; gidsen:
`public/docs/{nl,en}/howto-urenverdeling-aanpassen.md` en, voor wat er bij import en export
meegaat, `ref-import-exportformaten.md`.
