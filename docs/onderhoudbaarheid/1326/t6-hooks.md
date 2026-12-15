# #1326 T6 — gedeelde UI-hooks (useDisclosure / useEscapeKey / useAnchoredPopover / useWindowResizeScroll)

Batch binnen de doorlopende architectuur-entropy-reductie #1326. Doel: de duplicaatpatronen uit de scan van `src/components/` onderbrengen in kleine generieke hooks in `src/hooks/` en per bestand migreren waar het patroon exact matcht. Geen visuele wijzigingen, geen tekstwijzigingen, geen i18n.

## Nieuwe hooks (`src/hooks/`)

- `useDisclosure.ts` — `useDisclosure(initial?): [open, { open, close, toggle, set }]` voor boolean `useState(false)`-popover-flags. De gemigreerde callers gebruiken `open` / `close` / `toggle` voor de rechte overgangen; `set` blijft alleen voor callers die een berekende waarde toekennen (bijv. `setKeyboardOpen(viaKeyboard)`).
- `useEscapeKey.ts` — `useEscapeKey(handler, active?, capture?)` voor `document.addEventListener('keydown')` Escape-handlers. De hook checkt `event.key === 'Escape'`; de handler houdt zijn eigen extra guards. De handler loopt via `useLatestRef`, dus inline handlers binden niet opnieuw bij elke render. `useEscapeCapture.ts` is hierop gebouwd: ene Escape-listener-implementatie, met capture-fase + `preventDefault` + `stopImmediatePropagation` in de handler (ContourDialog-gedrag ongewijzigd).
- `useWindowResizeScroll.ts` — `useWindowResizeScroll(handler, active?)` voor het identieke `window`-`resize` + `scroll` (capture) listenerpaar.
- `useAnchoredPopover.ts` — `useAnchoredPopover(anchorRef, active?): [anchorRect | null, sync]`; houdt de anchor-rect van een popover gesynced via `useWindowResizeScroll`.

## Gemigreerd (exacte matches)

(a) `useDisclosure` — 14 sites:
- `src/components/layout/Ribbon/ribbonWidgets.tsx` — 12× (`open` 11× + `keyboardOpen`)
- `src/components/layout/Ribbon/ribbonPrimitives.tsx` — 1× (`RibbonDropdown`)
- `src/components/layout/Ribbon/BaselineOverlaySplitButton.tsx` — 1×
- `src/components/task-sections/TaskDurationField.tsx` — 1× (`infoVisible`)

(b) `useEscapeKey` — 6 bestanden:
- `src/components/backstage/Backstage.tsx` (bubble; guards `defaultPrevented` / `isAnyDialogOpen()` bleven in de handler)
- `src/components/canvas/RelationTypePopover.tsx` (capture; de Enter-tak + de gedeelde `[aria-expanded="true"]`-guard bleven in een eigen effect)
- `src/components/common/Popover.tsx` (bubble, `active = open`; trigger-focus nu via `triggerRef`, op exact dezelfde plek ingelezen)
- `src/components/dialogs/ConfirmDialog.tsx` (capture; Enter-tak in eigen effect)
- `src/components/dialogs/ScreenshotAnnotator.tsx` (capture, `active = editorOpen`; de Tab-listener is geen Escape-handler en bleef ongemoeid)
- `src/components/settings/NewProfileDialog.tsx` (capture; Enter-tak in eigen effect)

(c) `useWindowResizeScroll` / `useAnchoredPopover` — 3 bestanden:
- `src/components/common/Select.tsx` (`onScrollOrResize` als `useCallback`, `active = open`; de initiële `computeRect()` bleef in het layout-effect)
- `src/components/task-grid/RelationCellEditor.tsx` (`updatePosition`, `active = rawText === undefined`)
- `src/components/task-sections/TaskDurationField.tsx` (via `useAnchoredPopover(infoButtonRef, infoVisible)`; het aparte scroll/resize-effect is vervallen)

## Niet gemigreerd (met reden)

- `src/components/settings/SettingsPanelContent.tsx` — de `document keydown`-listener is géén Escape-handler (Ctrl+F / `/` focust de zoekbalk); patroon matcht niet.
- `src/components/common/Tooltip.tsx` — de Escape-handler is verweven met effect-lokale `dismiss`/`restore` in één groot multi-listener effect; migratie zou herstructurering vergen in plaats van een exacte match.
- Scroll/resize-patroon niet exact (andere handlers, extra `ResizeObserver`/custom events, alleen resize, of scroll op `document` i.p.v. `window`): `common/DatePicker.tsx`, `common/Popover.tsx` (resize + `POPOVER_REPOSITION_EVENT`), `guide/GuidePanel.tsx`, `layout/NotificationHost.tsx`, `panels/reportStudio/studioChrome.tsx`, `tour/TourOverlay.tsx`.
- De resterende `useState(false)`-sites (~80, o.a. dialogs, backstage, settings, panels) — voor volgende batches van #1326; voor een deel geen pure popover-flags (dialog-state, store-gekoppeld).

## Verificatie (lokaal, deze branch)

- `npm run typecheck` — groen (EXIT 0)
- `npm run lint:fast` — groen (EXIT 0; twee initiële `exhaustive-deps`-meldingen opgelost: `commit` in `RelationTypePopover` in `useCallback`, `close` aan de deps in `TaskDurationField`)
- `node scripts/verify-comments.mjs` — OK, geen nieuw commentaar in 19 Gewijzigde bestanden
- `tests/planning/check-relation-cell-editor.ts` — contract-check accepteert de gemigreerde vorm (`useWindowResizeScroll(updatePosition, rawText === undefined)`) én pinnt los de capture-registratie in de hook (`window.addEventListener('scroll', onEvent, true)` + matching remove), zodat grid-scroll met open editor gedekt blijft (element-scroll bubbelt niet naar window). Het browsert scenario in `tests/browser/relation-sentence.spec.ts` scrollt daarenboven de grid terwijl de relation-editor open is en verifieert dat de pop-over met de cel meebeweegt. Lokaal groen, plus `check-relation-ribbon-trace`, `check-dialog-backdrop`, `check-app-quit-lifecycle`, `check-ext-contract`, `check-ifc-roundtrip`.
- `node scripts/verify-store-boundaries.mjs` — OK
- `node scripts/verify-text-roles.mjs` — OK (6 rollen, 584 bestanden)
- browser-smoke `node scripts/run-browser-tests.mjs tests/browser/smoke.spec.ts` — `2 passed, 1 failed`; de falende test (`#root > div` binnen 5 s zichtbaar) faalt identiek op een schone `origin/main`-worktree in deze omgeving (serverload vertraagt de eerste paint), dus geen regressie van deze branch; de andere twee smoke-tests (incl. Bestand/backstage-interactie) zijn groen.

Buiten scope van deze batch (apart, zoals afgesproken): de 5 identieke Question-dialogs en de ExternalLinkDialog-split.
