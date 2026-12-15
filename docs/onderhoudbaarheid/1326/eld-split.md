# ELD-split — ExternalLinkDialog (519L) gesplitst in modules

Issue: #1326 (componententaak uit `scan-components.md` §9)
Branch: `chore/1326-eld-split` vanaf `origin/main` (`a80ee1a20`)

## Bevinding (scan-components.md §9, [BEVESTIGD])

`src/components/dialogs/ExternalLinkDialog.tsx` (519 regels, 24 `useState` op regels 125-215)
combineerde in één component: bronkeuze (recent bestand / site-project / *Bronbestand kiezen…* /
browser-handvat), handmatige invoer met anker, richting/relType/lag, anchor-preview, de
document-guard en de submit-logica.

## Split (logische seams)

Alle state, effects, memo's en `submit` blijven in de publieke shell
`src/components/dialogs/ExternalLinkDialog.tsx` (nu 362L) — daardoor is gedrag 1-op-1 behouden.
De presentatielaag en de pure helpers zijn geëxtraheerd naar `src/components/dialogs/externalLink/`:

| module | regels | seam |
|---|---|---|
| `ExternalLinkDialog.tsx` (shell) | 362 | store-selectors, state, effects, submit, Dialog-JSX |
| `externalLink/ExternalSourceSection.tsx` | 103 | bron-lijst/rijen: recent bestand, site-project, bestandskiezer, brontaken |
| `externalLink/ManualLinkForm.tsx` | 58 | handmatige invoer incl. anker/versie-deel |
| `externalLink/RelationFields.tsx` | 48 | richting/relType/lag + anchor-preview |
| `externalLink/ExternalLinkDialogHeader.tsx` | 34 | kop (titel, help-knop, sluiten) |
| `externalLink/ExternalLinkDialogFooter.tsx` | 25 | footer-acties (annuleren / opslaan) |
| `externalLink/manualSubmission.ts` | 52 | `buildManualExternalLinkSubmission` (pure) |
| `externalLink/anchorInput.ts` | 8 | `externalAnchorInputValue` (pure) |
| `externalLink/documentGuard.ts` | 8 | `externalLinkDialogDocumentIsCurrent` (pure) |
| `externalLink/types.ts` | 19 | `Direction`/`RelType` + gedeelde prop-types |
| `externalLink/index.ts` | 10 | barrel |

De DOM-output is identiek: componenten renderen fragments op exact dezelfde plaats in de
Dialog-boom; alle `data-ops-*`/`data-testid`-attributen en i18n-sleutels zijn meegegaan.

## Publieke API — identiek

`@/components/dialogs/ExternalLinkDialog` exporteert nog steeds exact:
`ExternalLinkDialog` (props `{ taskId: string; linkId?: string; onClose: () => void }` ongewijzigd),
`buildManualExternalLinkSubmission`, `externalAnchorInputValue`, `externalLinkDialogDocumentIsCurrent`
(de drie helpers via re-export uit `./externalLink`). Callers (`ribbonWidgets.tsx`,
`FullTaskGrid.tsx`) en de planning-checks importeren ongewijzigd door.

## Aanpassing in tests (geen gedragwijziging)

`tests/planning/check-task-grid-i18n.ts` leest de dialoog-bron nu als module: hoofdbestand +
alle `externalLink/*.{ts,tsx}` (zelfde patroon als de fileSlice-split in T9, zie
`check-xer-reader.ts`). De asserties (zachte i18n-sleutels, geen hardcoded Nederlands) zijn
inhoudelijk ongewijzigd. `check-external-link-dialog.ts` leest nog steeds alleen het hoofdbestand:
`onCancel={onClose}`, `onConfirm={submit}` en `useAppStore.getState().activeDocumentId` staan daar
nog letterlijk in de shell.

## Verificatie (lokaal, op de branch)

- typecheck (app + tests): exit 0
- `verify:comments`: OK — geen nieuw commentaar in 12 gewijzigde bestanden t.o.v. `a80ee1a20`
  (bestaande commentaar is verbatim meegegaan naar de nieuwe modules)
- `verify:conventions`: OK
- `verify:store-boundaries`: OK
- `verify:gantt-boundaries`: OK
- `verify:cycles`: OK (0 value-cycli)
- planning-checks (gericht): check-external-link-dialog 18/18, check-external-link-edit 246/246,
  check-external-provenance 39/39, check-task-grid-i18n 15778/15778,
  check-relation-ribbon-trace 67/67, check-full-task-grid-surface 22/22 — GROEN
- CI vult de rest aan (volle `verify` + browserchecks).
