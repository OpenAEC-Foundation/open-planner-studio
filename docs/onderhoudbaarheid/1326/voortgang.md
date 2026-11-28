# #1326 — Architectuur-entropy systematisch verminderen: voortgang

Branch: `chore/1326-architectuur-entropy` (vertrekt van `origin/main`).
Issue: https://github.com/OpenAEC-Foundation/open-planner-studio/issues/1326

## Werkwijze

Per module één gesloten lus, in kleine PR's naar `main`:

1. Scan → bevinding hard maken met `pad:regel` ([BEVESTIGD]/[VERMOED]).
2. Gedragsbaseline: bestaande tests/checks groen vóór de ingreep.
3. Refactor: canonieke implementatie neerzetten, callers migreren.
4. Oude implementatie verwijderen (deletion over accumulation).
5. Verificatie: `typecheck`, `lint:fast`, gerichte suites, `verify:cycles`/`verify:conventions`/store-boundaries naargelang de laag; CI doet de volle `verify`.
6. Commit + push; review via Trias; knownbugs-punten pas als ze echt bestaan.

Rapporten per scanronde staan in `scan-*.md` in deze map. Besluiten die een lezer zouden verrassen
gaan naar `docs/adr/` (volgend nummer na 1380).

## Scanronde 0 (commit `origin/main` 09ccc42f5)

Status: bezig. Omvang: 1178 bestanden in `src/`, ~24 MB; grootste lagen: `services/` 353 bestanden,
`components/` 275, `state/` 136, `engine/` 130, `i18n/` 123 (grotendeels locale-data), `utils/` 74.

| scan | rapport | status |
|---|---|---|
| duplicaten in utils/types | `scan-utils-duplicaten.md` | bezig |
| dode code / orphan modules | `scan-dode-code.md` | bezig |
| importcycli en cross-layer leaks | `scan-cycli-imports.md` | bezig |
| store/state-cohesie | `scan-store-state.md` | busy |
| parallelle implementaties in services | `scan-services-duplicaten.md` | bezig |
| duplicaten in components | `scan-components.md` | bezig |
| engine-grenzen en AST-gates | `scan-engine-gates.md` | bezig |
| IFC-laag | `scan-ifc-laag.md` | bezig |
| tests/scripts-duplicatie | `scan-tests-scripts.md` | bezig |
| metrieken en hotspots | `scan-metrics-hotspots.md` | bezig |

## Takenpool

 Wordt gevuld uit de scanrapporten, gerangschikt op leverage (aantal callers × removing-complexiteit)
 min risico. Elke taak = één PR.

## Rondelog

- Ronde 0 gestart op branch `chore/1326-architectuur-entropy` vanaf `09ccc42f5`.
