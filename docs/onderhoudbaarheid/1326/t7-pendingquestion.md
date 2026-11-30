# #1326 T7-vervolg — 6 question-bridges consolideren tot `src/state/pendingQuestion.ts`

Branch: `chore/1326-t7-question` (vanaf `origin/chore/1326-architectuur-entropy`).
Scanbron: `scan-store-state.md` sectie (e), regels ~171-184 — zes identieke module-level `let resolveX` bridge-modules.

## Wat er gebeurde

Eén generieke pending-question-module neemt de zes bridges over:

- **Nieuw:** `src/state/pendingQuestion.ts` (151 regels). Kern: `askQuestion<A>(kind, payload): Promise<A>` + `answerQuestion(kind, answer)` boven één module-level `Map<string, resolver>` (`resolvers`), plus een `bindings`-map per `kind` die weet welk `ui.pending*`-veld de vraag zet (`show`), wist (`hide`) en met welke waarde een verdrongen vraag wordt opgelost (`cancel`).
- **Verwijderd (5):** `ifcSchemaQuestionBridge.ts`, `foreignChangesQuestionBridge.ts`, `siteDialogBridge.ts`, `dependentAnchorQuestionBridge.ts`, `planOnlyQuestionBridge.ts` — geen test of script importeerde deze (grep over `tests/ scripts/ headless/ integrations/`), dus rigoureus weg.
- **Compat-export (1):** `src/state/actualStartQuestion.ts` is tot 2 regels re-export gedegradeerd, want `tests/planning/check-progress-entry.ts:5` en `check-context-menu-scope.ts:14` importeren `answerActualStartQuestion` van dat pad. De tests zelf zijn ongewijzigd.

Regels ante: 26 + 24 + 22 + 44 + 24 + 20 = **160** in 6 bestanden → na: 151 + 2 = **153** in 2 bestanden (5 bestanden minder).

## Callers gemigreerd (alleen importpad, geen logische wijziging)

- `src/App.tsx` — 5 losse bridge-imports → één import van `@/state/pendingQuestion` (de drie `useEffect`-installers en hun commentaar blijven identiek).
- Dialogs (answer-zijde): `ActualStartDialog`, `DependentAnchorWarningDialog`, `ForeignChangesQuestionDialog`, `IfcSchemaQuestionDialog`, `PlanOnlyQuestionDialog`, `SiteOpenDialog`, `SiteSaveDialog` — alle `answerX`-functies komen nu uit `@/state/pendingQuestion`, zelfde namen en types.
- Ask-zijde `askActualStart`: `components/canvas/contextMenuScope.ts`, `components/task-sections/TaskProgressFields.tsx`, `components/task-grid/FullTaskGrid.tsx`, `components/dialogs/TaskDialog.tsx`.

## Gedrag 1-op-1 behouden

- Per kind dezelfde UI-velden: `pendingActualStartQuestion`, `pendingIfcSchemaQuestion`, `pendingForeignChangesQuestion`, `pendingSiteOpen`, `pendingSiteSave`, `pendingDependentAnchorWarning`, `pendingPlanOnlyQuestion`.
- Dezelfde cancel-waarde bij een verdrongen vraag: `null` (actualStart, ifcSchema, siteOpen, siteSave), `CANCEL_FOREIGN_CHANGES` (foreignChanges), `false` (dependentAnchor, planOnly).
- Answer wist eerst het UI-veld, dan resolve — exacte volgorde als oud.
- `src/state/dependentAnchorQuestion.ts` (configureerbare asker met `saveAnyway`-default via `setDependentAnchorAsker`) is **ongewijzigd**; `pendingQuestion.ts` installeert alleen de UI-asker erop, zoals de oude bridge dat deed.
- Geen code-commentaires toegevoegd; de pre-existing JSDoc in `slices/types.ts` (regels 999/1007/1010 noemt nog de verwijderde bestandsnamen) is bewust ongemoeid: `verify:comments` staat herformuleren van bestaand commentaar niet toe.

## Verificatie (lokaal, op deze branch)

| gate | uitslag |
|---|---|
| `npm run typecheck` (app + tests) | groen (exit 0) |
| `npm run lint:fast` | groen (exit 0) |
| `npm run verify:comments` | OK — geen nieuw commentaar |
| `npm run verify:cycles` | OK — geen circulaire imports (1138 modules) |
| `npm run verify:store-boundaries` | OK |
| `npm run verify:conventions` | OK |
| `bash tests/planning/run.sh check-progress-entry.ts check-context-menu-scope.ts` | GROEN (de twee checks die de bridge importeren) |
| `bash tests/planning/run.sh check-recovery-worker.ts check-document-contract.ts check-ifc-schema-question.ts check-dependent-projects.ts check-ifc-document-save.ts` | GROEN |

Diff: 18 bestanden, +16/−176 (exclusief de nieuwe `pendingQuestion.ts`).
