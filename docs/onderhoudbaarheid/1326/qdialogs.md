# #1326 Components — 5 Question-dialogs → één `PendingQuestionDialog`-skelet

Branch: `chore/1326-qdialogs` (vanaf `origin/main`).
Scanbron: `scan-components.md` sectie 1 ("Vijf Question-dialogs met identiek patroon", [BEVESTIGD]) en de samenvatting op regel ~228. Na #1465 zitten de answer-bridges al in `src/state/pendingQuestion.ts`; deze taak pakt de render-kant aan.

## Wat er gebeurde

Eén generieke skelet-component neemt de gedeelde chrome over:

- **Nieuw:** `src/components/dialogs/PendingQuestionDialog.tsx` (82 regels). Props: `title`, `children` (vraag-body) + `bodyClassName`, `buttons: PendingQuestionButton[]` (label/onClick/variant/glow/buttonRef/dataOps/dataOpsValue/disabled/title/className), `onCancel`/`onConfirm` (annuleer-/Enter-gedrag), `initialFocusRef`, plus de variable delen `overlayClassName`, `stopBackdropPropagation`, `panelSizeClassName`, `panelProps`, `footerClassName`, `footerAside`, `buttonsWrapperClassName`, `blockFileShortcuts`. Het skelet rendert `Dialog` + `DialogHeader` + body-container + footer met de knoppen, altijd met `focusedButtonOwnsEnter`, engestelde panel-class `bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] <size> flex flex-col overflow-hidden`.
- **Gedupliceerde logica verwijderd:** de gekopieerde `stopFileShortcuts`-keydownhandler (`IfcSchemaQuestionDialog`, `DependentAnchorWarningDialog`) zit nu één keer in het skelet achter `blockFileShortcuts`; de `useEffect(() => ref.current?.focus())`-focuspattern (Ifc/DependentAnchor/Phase) en de `useCallback`-focuscallbacks (PlanOnly/Foreign) zijn vervangen door één `initialFocusRef`-prop die het skelet stabiel aan `Dialog.initialFocus` doorgeeft (zelfde netto focus: de primaire/annuleerknop, zie browser-check `ifc-schema-question.spec.ts:82` en `settings-tabs.spec.ts:691`).
- **De 5 dialogs zijn dunne wrappers geworden** met identieke export-namen (`App.tsx:89,93-96` importeert ze ongewijzigd): `PlanOnlyQuestionDialog`, `ForeignChangesQuestionDialog`, `IfcSchemaQuestionDialog`, `DependentAnchorWarningDialog`, `PhaseAssignmentDialog`. Per dialog blijft alleen de eigen content: TEXTS-map (planOnly), dontAskAgain-checkbox (foreignChanges), schema-knoppen (ifcSchema), anker-tabel (dependentAnchor), fase-berekening + `withIsolatedNames` (phaseAssignment).

Regels ante: 67 + 75 + 102 + 82 + 160 = **486** in 5 bestanden → na: **485** in 6 bestanden (5 wrappers + het skelet van 82 regels). De winst zit in de dedup: de `Dialog`/`DialogHeader`/body/footer/knoppen-chrome stond 5× in de bron en staat nu 1×.

## Gedrag 1-op-1 behouden

- Zelfde store-selectors (`s.ui.pending*`), zelfde `if (!pending) return null`, zelfde answer-functies uit `@/state/pendingQuestion` (PhaseAssignment via `s.answerPhaseAssignmentQuestion`, ongewijzigd).
- Zelfde DOM: alle `data-ops-*` attributen en waarden (`data-ops-plan-only-question`, `data-ops-foreign-changes-question/count/save/cancel/dont-ask`, `data-ops-ifc-schema-question`, `data-file-schema`, `data-ops-ifc-schema-choice`, `data-ops-dependent-anchor-warning/row/choice`, `data-ops-phase-*`), zelfde `aria-labelledby` + titel-`span id`, zelfde knopvolgorde, zelfde class-strings (`btn btn--sm btn--primary shadow-[var(--shadow-glow)] shrink-0` etc. — het skelet bouwt ze in exact dezelfde volgorde op), zelfde panel/overlay/footer/body classes, `z-[90]` vs `z-[60]` (phase), `stopBackdropPropagation` (alleen phase).
- Zelfde toetsen: Esc → `onCancel`, Enter → `onConfirm` (alleen planOnly/foreign/phase; ifcSchema en dependentAnchor hatten geen `onConfirm`), `focusedButtonOwnsEnter` overal, Ctrl+S/Ctrl+O-blokkade alleen bij ifcSchema + dependentAnchor (`blockFileShortcuts`), focus op dezelfde knop (cancelRef bij planOnly/foreign/dependentAnchor, primaryRef bij ifcSchema/phase).
- `key={phaseIds}`-remount van de phase-body (PhaseAssignmentDialog) staat nu op het skelet-element — Dialog remit identiek mee.
- Geen nieuwe code-commentaires (`verify:comments` vergelijkt met base).

## Verificatie (lokaal, op deze branch)

| gate | uitslag |
|---|---|
| `flock npm run typecheck` (app + tests) | groen (exit 0) |
| `npx eslint` op de 6 bestanden | groen (exit 0) |
| `npm run verify:comments` | OK — geen nieuw commentaar in 6 gewijzigde bestanden t.o.v. `a070898ce` |
| `npm run verify:cycles` | OK — 1149 modules, geen circulaire imports |
| `npm run verify:conventions` | OK |
| `npm run verify:store-boundaries` | OK |
| `npm run verify:gantt-boundaries` | OK |
| `bash tests/planning/run.sh check-ifc-schema-question.ts check-dependent-projects.ts check-structural-transition.ts check-ifc-document-save.ts check-progress-entry.ts check-context-menu-scope.ts check-dialog-backdrop.ts check-recovery-worker.ts check-document-contract.ts` | GROEN (exit 0) |

Browser-specs die de data-ops-selectors en focus gebruiken (`ifc-schema-question.spec.ts`, `settings-tabs.spec.ts`, `structural-transition.spec.ts`, `external-source-update.spec.ts`) draaien in CI; de selectors en het focus-gedrag zijn aantoonbaar identiek gehouden (zie boven).

Diff: 6 bestanden (5 gewijzigd + 1 nieuw + dit rapport), +190/−273 in de dialogs.
