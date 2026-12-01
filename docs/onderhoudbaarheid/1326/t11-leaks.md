# #1326 T11 — cross-layer leaks dichten (services→state, components→engine, services→components, hooks→components)

Batch: `chore/1326-t11-leaks` (base `f1dc65c20`; branch inmiddels gemerged met origin/main `0a92884c1` —
de na-counts hieronder zijn op de gemergde tip gemeten en identiek aan de pre-merge tip). Scan: eigen
import-graph script over alle `src/**/*.{ts,tsx}` — import-statements worden multiline geparseerd (een
`import { … } from '…'` die over meerdere regels loopt telt als één statement en wordt meegeteld). Een
edge telt als value-edge zodra de import-clause minstens één non-type specifier bevat: hele
`import type …`-statements en losse `type X`-specifiers binnen een named import zijn type-only en tellen
niet als value; type-only edges worden apart geteld. — counts op de base:
`services->state` 64, `components->engine` 177, `engine->services` 1, `services->components` 1,
`hooks->components` 1, `utils->components` 1, `components->state` 260, `services->state/slices` 2.

## Beoordeling: wat is echt fout vs. bewust

Bewust/gedocumenteerd (niet aangeraakt):

- `services->state` naar de gedeelde seam-modules (`state/prepareIfcOutput.ts`, `state/ifcSaveInput.ts`,
  `state/knownTargetGuard.ts`, `state/ownFileReplace.ts`, `state/ifcForeignGuard.ts`, …) — zo gedocumenteerd
  in `.claude/rules/state.md` ("PR 11b deelt hun voorbereiding via `state/prepareIfcOutput.ts`") en
  `AGENTS.md` (#804). De IFCX-kern, core, save-worker en headless MCP hebben hun eigen AST-gates
  (`verify:store-boundaries`) en die zijn groen.
- `services/mcp/server.ts`, `services/mcp/backup.ts`, `services/mcp/staleGuard.ts` → `state/appStore.ts` —
  expliciet toegestaan door `verify:store-boundaries` (alleen in de daar ge-allowliste functies).
- `services/ifc/saveWorker/ifcSave.worker.ts` → `state/appStoreFactory.ts` — именно de voorgeschreven
  fabriek in plaats van de singleton.
- `engine->services`: `engine/renderer/GanttRenderer.ts:16` → `services/print/barColors.ts` is de enige
  edge. Het is een bestaande dependency van vóór deze batch (niet door T11 geïntroduceerd); ADR 0230
  verankert `computeBarColors` (`barColors.ts`) als de gedeelde kleurberekening voor print en renderer.
  **Vervolgpunt**, niet in deze batch verplaatst.
- `components->engine` (177 edges, o.a. `GanttCanvas.tsx:24-68`) is de geaccepteerde richting: componenten
  gebruiken pure engine-functies; `verify:gantt-boundaries` gate alleen renderer-constructie, viewporthelpers
  en gesture-starts. Geen lek. Het god-component-probleem van `GanttCanvas.tsx` staat al in
  `docs/onderhoudbaarheid/deelrapporten/rapport-architectuur.md` §11.
- `components->state` (260 edges) is de architectuur (UI leest/muteert via `useAppStore`); idem voor de
  71 componentbestanden met directe slice-aanroepen buiten hooks (`contextMenuScope.ts:30-127`,
  `GanttCanvas.tsx:348-1063`, `ribbonWidgets.tsx:254+`) — zustand-standaard in event handlers.
  **Vervolgpunt**: plain (niet-hook) modules zoals `contextMenuScope.ts` zouden de store expliciet als
  parameter moeten krijgen in plaats van de singleton te importeren.

## Fixes in deze batch (5, elk met pad:regel-bewijs op base `f1dc65c20`)

1. **services→slices gedicht — library.** `src/services/library/libraryIfc.ts:3` importeerde
   `createDefaultProject` uit `@/state/slices/projectSlice`. `state/defaults.ts` is het gedocumenteerde
   blad-seam (`.claude/rules/state.md`: defaults importeert niets uit `slices/`, precies om de cyclus
   `projectSlice → transaction → snapshot → documentContract → projectSlice` te vermijden).
   Nu: `import { createDefaultProject } from '@/state/defaults';` — identieke functie (projectSlice
   re-exportte haar alleen).
2. **services→slices gedicht — MCP taskTools.** `src/services/mcp/tools/taskTools.ts:31` importeerde
   `moveTaskVerdict` uit `@/state/slices/taskSlice`. De functie (en `moveTaskEdit`, taskSlice.ts:284) zijn
   puur en hangen alleen aan `state/hierarchyChange.ts` + `state/taskTree.ts`; ze zijn verplaatst naar
   `src/state/hierarchyChange.ts` (`moveTaskEdit` :44, `moveTaskVerdict` :59). Import-sites bijgewerkt:
   `taskTools.ts:31` en `components/dialogs/TaskDialog.tsx:4` → `@/state/hierarchyChange`.
3. **services→components gedicht — barColorCategories.** `src/services/print/barColorCategories.ts:1`
   importeerde `fieldsEqual, groupFieldList` uit `@/components/viewControls/fieldCatalog`. Het bestand is
   verplaatst naar `src/engine/view/barColorCategories.ts` (gedeelde view-module) en importeert nu
   `./fieldLists`; de lokale duplicaat `fieldIdentity` is vervangen door de gedeelde `fieldKey`.
   Importers bijgewerkt: `services/print/barColors.ts:7`, `services/print/printPreview.ts:30`,
   `components/viewControls/barColorFieldOptions.ts:6`, `engine/renderer/GanttRenderer.ts:17` (type),
   plus tests `check-bar-colors.ts:73`, `check-custom-task-type-colors.ts:16`.
4. **Pure field-helpers naar engine.** Nieuw `src/engine/view/fieldLists.ts` met `fieldKey`, `fieldsEqual`,
   `GROUP_BUILTIN_KEYS`, `groupFieldList` ( daarvoor `components/viewControls/fieldCatalog.ts:24-78`).
   `fieldCatalog.ts` houdt alleen de label/ctx-functies en importeert `fieldsEqual` uit engine.
   Consumers van de verplaatste helpers nu direct uit engine: `ribbonWidgets.tsx:34`,
   `barColorFieldOptions.ts`, `LayoutsDialog.tsx:9`, `tests/planning/check-bar-color-field-options.ts:5`.
5. **hooks→components gedicht — backstageLeaveGuard.** `src/components/backstage/backstageLeaveGuard.ts`
   was een pure guard (geen JSX) in de componentlaag; `hooks/keyboard/shortcutRegistry.ts:26` importeerde
   hem → hooks→components. Verplaatst naar `src/state/backstageLeaveGuard.ts`; 5 importers bijgewerkt
   (`shortcutRegistry.ts:26`, `NotificationHost.tsx:9`, `Ribbon.tsx:3`, `Backstage.tsx:20`,
   `HelpButton.tsx:4`).

## Na-meting (zelfde script, na de fixes)

- `services->components`: 1 → **0**
- `hooks->components`: 1 → **0**
- `services->state/slices`: 2 → **0** (rest: seam-modules + de 3 ge-gate-de appStore-imports + appStoreFactory)
- `components->engine`: 177 → 182 (toename is de correcte richting: field-helpers lopen nu via engine;
  24 van deze edges zijn multiline import-statements, o.a. de `splitEdit`-import in `TaskSplitsSection.tsx`)
- `engine->services`: 1 (bewust, zie boven) — ongewijzigd
- `utils->components`: 1 (`utils/miniMarkdown.tsx:4` → `components/common/PromptBlock`) — ongewijzigd

## Vervolgpunten (niet in deze batch)

- `engine/renderer/GanttRenderer.ts:16` → `services/print/barColors.ts`: engine→services 0 maken door
  `barColors.ts` naar `engine/renderer/` te verplaatsen (ADR 0230 noemt het bestand; bij verplaatsing ADR
  meeschrijven). Dan is engine→services een harde 0.
- `utils/miniMarkdown.tsx:4` → `components/common/PromptBlock`: miniMarkdown rendert JSX; entweder het
  bestand naar `components/` (dan `utils/helpArticlePrompt.ts` aanpassen) oder PromptBlock via handler
  injecteren.
- `i18n->services` (2: `i18n/config.ts:4` → `services/fileAccess/siteHost`, `i18n/activityFieldText.ts:1`
  → `services/mcp/activityLog`) en `services->i18n` (4) — i18n als leaf herstellen.
- 71 componentbestanden met directe slice-mutaties buiten hooks: plain modules (contextMenuScope.ts)
  via expliciete store-parameter voeden in plaats van `useAppStore.getState()`.
- `GanttCanvas.tsx` god-component (rapport-architectuur §11): `buildGanttRenderOptions` is al
  geëxtraheerd; de resterende ~40 selectors stapsgewijs naar `ganttRenderOptions.ts`/hooks.

## Verificatie

- `npm run typecheck` — groen
- `npm run lint:fast` — groen
- `node scripts/verify-comments.mjs` — OK (25 gewijzigde bestanden)
- `node scripts/verify-cycles.mjs` — OK, geen circulaire imports in 1142 modules
- `node scripts/verify-store-boundaries.mjs` — OK
- `node scripts/verify-gantt-boundaries.mjs` — OK
- `node scripts/verify-conventions.mjs` — OK (de `levelingDelayElapsed 3→2` herpinning-note is
  pre-existing op main, geen regressie van deze batch)
- Gerichte planning-checks: `check-bar-colors`, `check-bar-color-field-options`,
  `check-custom-task-type-colors`, `check-move-task` — alle GROEN
- Gerichte library-checks: `check-pool-ifc` (17/17), `check-library-slice` (550/550) — groen
