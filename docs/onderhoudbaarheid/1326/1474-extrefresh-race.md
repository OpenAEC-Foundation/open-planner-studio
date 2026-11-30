# #1474 — externe refresh-race dichten (generatie per document+bron)

Branch: `chore/1326-1474-extrefresh-race` (vanaf `origin/main` = `7bc25d739`).
Issue: https://github.com/OpenAEC-Foundation/open-planner-studio/issues/1474 (follow-up uit de automatische review van #1469).

## Bevinding (bevestigd)

`refreshAllExternalAnchors` (nu `src/state/slices/fileSlice/index.ts`, na de #1469-split) bewaarde alleen
`targetDocumentId` en controleerde na elke `await` enkel of het actieve document nog hetzelfde was. Twee
vernieuwingen in hetzelfde tabblad kruisen elkaar daarmee ongezien: vernieuwing A leest bron `site:s1` als
versie v1 en wacht op een andere bron; vernieuwing B leest v2, past die toe en wist de update-melding; A
 hervat daarna, haar document-ID-check slaagt (zelfde tabblad) en ze past v1 toe → opgeslagen versie en
ankers gaan achteruit.

In-memory check (rode controle vóór de fix): twee kruisende `refreshAllExternalAnchors`-aanroepen met een
gepauzeerde eerste lezing — zonder fix eindigt het anker op `2027-03-06T16:00` / versie `1` (v1 wint) en
wordt de update-melding van `site:s1` gewist door de achterhaalde vernieuwing.

## Fix

`src/state/slices/fileSlice/index.ts`:

- Nieuwe helper `beginSourceRefresh(documentId, keys)`. naast de bestaande `sourceGenerations`-map: hij
  verhoogt per bron-sleutel (`externalSourceKey`: genormaliseerd pad, `project:<id>` of `site:<id>`) de
  generatieteller voor dat document en geeft een `superseded(key)`-check terug. Een startende vernieuwing
  achterhaalt daarmee voor die bron elke oudere, nog lopende vernieuwing in hetzelfde document.
- `refreshAllExternalAnchors` bumped bij de start de generaties van alle te lezen sleutels (paden,
  project-id's, site-id's) en past na het lezen alleen de niet-achterhaalde bronnen toe
  (`liveDocs`/`liveReadPaths`), wist alleen niet-achterhaalde update-meldingen (`liveReadKeys`) en
  kondigt alleen niet-achterhaalde open bronnen aan (`liveReadSources`). Bij volledige achterhaling is
  het resultaat leeg: niets toegepast, geen melding gewist.
- idem voor `refreshExternalAnchorsFrom` (enkele bron via pad) en `refreshExternalAnchorsFromChosenFiles`
  (project-bronnen): na de lezing wordt een achterhaald resultaat (of dito melding) niet toegepast.

Gedragsbehoud: zonder kruisende vernieuwingen is `superseded` overal `false` en zijn de gewerkte paden
identiek aan voorheen. De bestaande `sourceGenerations`-logica van `checkExternalSourcesOnce` (stale ⇒
weggooien en opnieuw) blijft ongewijzigd; een startende vernieuwing laat een gelijktijdige controle van
die bron herhalen, wat al kon via `dropSourceUpdates`.

## Check

`tests/planning/check-external-source-update.ts` — nieuw scenario `1474a–1474f` (uitbreiding van het
bestaande site-bron-scenario): twee kruisende `refreshAllExternalAnchors`-aanroepen in hetzelfde document,
de eerste lezing van `site:s1` gepauzeerd (v1), de tweede leest v2 en past toe; daarna hervat de eerste.
Assert: v2 wint (anker `2027-03-10T16:00`, versie `2` blijven staan), de achterhaalde vernieuwing wist de
update-melding van `site:s1` niet, telde niets toe, en de bron is precies twee keer gelezen.

- Met fix: `OK external-source-update: 134 checks` (groen).
- Zonder fix (rode controle, `git stash` van alleen de slice): `XX external-source-update: 3/134` —
  `1474c` kreeg `["2027-03-06T16:00","1"]`, `1474d` kreeg `[]`, `1474e` kreeg `1`.

## Verificatie (lokaal, op de branch)

- `bash tests/planning/run.sh check-external-source-update.ts` — GROEN, 134 checks.
- Gerichte externe cluster groen: `check-external-source-watch`, `check-external-source-load`,
  `check-external-open-source`, `check-external-provenance`, `check-external-summary`,
  `check-tauri-refresh-evidence`, `check-dependent-projects`, `check-ifc-external-links`.
- `npm run typecheck` (flock) — 0 fouten.
- `npm run verify:comments` / `verify:cycles` / `verify:conventions` / `verify:store-boundaries` (flock) — OK.
- CI doet de rest (volledige planningssuite + overige gates).
