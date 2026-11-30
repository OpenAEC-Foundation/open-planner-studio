# #1326 — Architectuur-entropy systematisch verminderen: voortgang

Branch: `chore/1326-architectuur-entropy` (vertrekt van `origin/main`).
Issue: https://github.com/OpenAEC-Foundation/open-planner-studio/issues/1326
Draft-PR: https://github.com/OpenAEC-Foundation/open-planner-studio/pull/1426

## Werkwijze

Per module één gesloten lus, in kleine PR's naar `main`:

1. Scan → bevinding hard maken met `pad:regel` ([BEVESTIGD]/[VERMOED]).
2. Gedragsbaseline: bestaande tests/checks groen vóór de ingreep.
3. Refactor: canonieke implementatie neerzetten, callers migreren.
4. Oude implementatie verwijderen (deletion over accumulation).
5. Verificatie: `typecheck`, `lint:fast`, gerichte suites, plus de AST-gates van de geraakte laag; CI doet de volle `verify`.
6. Commit + push; review via Trias.

Scanrapporten staan in `scan-*.md` in deze map. Besluiten die een lezer zouden verrassen gaan
naar `docs/adr/` (volgend nummer na 1380).

## Scanronde 0 (base `09ccc42f5`) — voltooid

Omvang: 1178 bestanden in `src/`, ~198k regels code (excl. i18n-locales). Grootste lagen:
`services/` 353 bestanden, `components/` 275, `state/` 136, `engine/` 130, `utils/` 74.
Baseline-gates op de base: `verify:cycles` groen (0 value-cycli in 1141 modules),
`verify:conventions` / `verify:store-boundaries` / `verify:gantt-boundaries` groen.

| scan | rapport | highlights |
|---|---|---|
| duplicaten utils/types | `scan-utils-duplicaten.md` | pad2 ×4, basename-inline ×3, clamp zonder gedeelde helper ×8, comma→punt ×5, `86400000` vs `MS_PER_DAY`, `slice(0,10)` ×8+, `computeSplitPaneWidths` 0 callers |
| dode code | `scan-dode-code.md` | 902 exports zonder import-refs (256 value / 646 type, export-keyword dood, declaraties levend); geen true orphans; dood re-export-blok `mppCalendars.ts:17-23` |
| cycli/imports | `scan-cycli-imports.md` | value-graaf is DAG; type-only mega-SCC van 199 modules; langste ketens 30–33 via appStore→fileSlice→…→engine; 71 componentbestanden muteren slices buiten hooks; services→state 64 edges buiten gates |
| store/state | `scan-store-state.md` | ~56 cross-slice veld-mutaties; undo-wrapper-patroon ×79; 6 identieke question-bridges; magic strings ('ifc' ×21 in fileSlice); fileSlice 2844 regels |
| services | `scan-services-duplicaten.md` | error-message extractie ~30× los; `isPlainObject` ×5 vs `isRecord`; sequence-map ×6; escapeXml ×3; dirname ×2; 4 queue-idiomen; appLog/activityLog dubbele ringbuffer; 4 retry-varianten |
| components | `scan-components.md` | 5 identieke Question-dialogs; 102 boolean useState; scroll/resize-popover ×9; Escape-listener ×8; inline datumconversies ×10+; ExternalLinkDialog 519 regels |
| engine | `scan-engine-gates.md` | gates groen; MS_PER_MIN ×4, DAY_MS ×2, iso.slice(0,10) ×9+, inline clamps ×8+, engine-cache ×3; 15 ondiepe wrappers; CPMSolver 2670 regels |
| IFC-laag | `scan-ifc-laag.md` | 3 parallelle STEP-tokenizer-lagen met eigen unquote/splitArgs/skipQuoted; 2 quasi-identieke worker-runners; lossCheck 2921 regels met 16× inline decode-patroon |
| tests/scripts | `scan-tests-scripts.md` | assert-blok in ~290-360 checks; `S()` in 243 bestanden; esbuild-args in 3 run.sh's; `mcp/run.sh:36` drukt compilefouten weg (`2>&1`); caldict.mjs mogelijk dood |
| metrieken | `scan-metrics-hotspots.md` | top: ifcReader 3082, globals.css 2986, lossCheck 2921, fileSlice 2844, CPMSolver 2670; 11 `any`, 2 `as any`, 68 `as unknown as`, 160 console.*, 4 hardcoded JSX-teksten; intra-file duplicaat in 8 topbestanden |

## Takenpool (prioriteit: leverage × laag risico)

- [x] **T1 utils-consolidatie** — Gedaan in ronde 1 (`70c96e465`): pad2/dayOf canoniek in dateUtils, clamp in collections (×8 sites), basename/stripExtension/dirnameOf in filePath, parseFlexibleDecimal (×5), MS_PER_DAY (×3), gregoryBaseLocale/latnNumberLocale, sameValue in settingsStore, enumParser/clampedIntParser factories. `computeSplitPaneWidths` heeft een test-caller (`check-gantt-coordinate-contracts.ts:200-204`) — behouden.
- [x] **T2 services laaghangend fruit** — Gedaan in ronde 1: `errorText()` in utils/errors.ts (47 sites in 32 bestanden; lokale errorText/messageOf verwijderd), `isRecord` voor 4× lokale isPlainObject (selfCheck's Set/Map-variant bewust behouden), canonieke sequence-type-map in types/sequence.ts (csv×2, ifcReader, mcp sequenceFields, p6xmlReader, xerReader gemigreerd), `dirnameOf` (atomicWrite + mcp fileTools ×2). escapeXml consolidation → T2c.
- [ ] **T2c escapeXml ×3 → canoniek in xmlInterchange** — xlsx houdt zijn escapeXStringSpecials-pre-pass, pdf esc/escAttr delegeren.
- [x] **T3 engine-constanten/helpers** — Gedaan in ronde 2 (`e6196ede0`): MS_PER_MIN canoniek in dateUtils (5 lokale definities gewist, 26× `60_000` vervangen), DAY_MS→MS_PER_DAY, dayOf() in 11 engine-sites (reportCommon.dayOf duplicaat verwijderd, 4 importers gemigreerd), clamp(x,0,1) op 10 sites, minutesPerWorkDay() op 9 sites. Engine-cache-patroon ×3 → T3b.
- [x] **T3b engine-cache ×3** — Gedaan in ronde 3: `cachedCalendarEngine()` in engine/scheduler/engineCache.ts; 6 sites gemigreerd (CPMSolver, taskEngineCache, GanttRenderer, p6xmlReader, mspdiReader, mspdiWriter).
- [x] **T4 dode export-keywords** — Gedaan in rondes 4-8: in totaal ~650 export-keywords verwijderd (utils/types 55, engine 162, state 92, services 312, components/hooks/extensions/core/startup 130) plus 5 echt dode declaraties (ProjectStats, detectMixedCalendars, CommandId, NamedCalendar, DEFAULT_MODIFIER_MAP, BenchmarkSize, FEEDBACK_MESSAGE_MAX, renderP6Xml). Metode: export eraf bij nul word-boundary-references in src+tests+scripts+headless+integrations, barrels (`export *`) en namespace-imports overgeslagen; nadien geverifieerd met een aparte checker (0 foute verwijderingen) en typecheck. 4 false positives (LoadedRecoveryDoc, IfcSaveWorkerOptions, DiscoveryWriterDeps, GuidePlacementInput) hersteld.
- [ ] **T5 tests/scripts checkKit** — gedeelde assert-kit voor ~300 planning-checks, run.sh esbuild-args dedup, `mcp/run.sh` `2>&1`-fix.
- [ ] **T6 component-hooks** — `useDisclosure`, `useEscapeKey`, `useAnchoredPopover`; generiek PendingQuestionDialog-skelet.
- [~] **T7 store-verdichting** — mutate-wrapper (×79 patroon) landed in `chore/1326-t7-mutate` (rapport `t7-mutate.md`); pendingQuestion.ts (6 bridges) en column/surface-ID constanten nog open.
- [ ] **T8 IFC tokenizer-lagen** — 3 parallelle STEP-tokenizers verdichten. Groot; pas na T1–T3, met review.
- [ ] **T9 fileSlice split** — 2844 regels → notices/save-flow/export-flow.
- [ ] **T10 type-only SCC (199 modules)** — type-cycli opruimen; evt. type-only modus in verify:cycles.
- [ ] **T11 cross-layer leaks** — services→state buiten gates (64 edges), components→engine (177), components die buiten hooks muteren (71).

## Rondelog

- Ronde 0 (scan) afgerond op `chore/1326-architectuur-entropy` vanaf `09ccc42f5`; 10 scanrapporten in deze map, draft-PR #1426 open.
- Ronde 1 (T1+T2a/b) landed als `70c96e465`: 68 bestanden, +263/−225. Lokaal: typecheck 0, lint:fast 0, verify:comments 0 (67 gewijzigde bestanden), verify:cycles 0; targeted checks groen: gantt-coordinate-contracts, csv-import, ifc-roundtrip, xer-reader, p6xml-writer-p6, xer-p6xml-parity, adapters-hours.
- Ronde 2 (T3) landed als `e6196ede0`: engine-constanten/helpers. Lokaal: typecheck 0, lint:fast 0, verify:comments/cycles/conventions/gantt-boundaries 0; checks groen: dcma, f4b-splits, leveler-candidate-axis, cases-advanced-cpm, cases-constraints. CI op de PR #1426 draait per push (geen failures tot nu toe).
- In parallelle sub-branches (eigen PR per taak): T2c escapeXml-consolidatie → PR #1454 (head 60cb7877, lokale gates groen, 7 gerichte checks groen); T5 checkKit → PR #1455 (head a1cd2df5b; 26 van 626 check-*.ts hadden exact het gedeelde blok — checkKit.ts met byte-identieke output; mcp/run.sh K9b-fix mee); T6 UI-hooks → PR #1456 (head d5e7b0a55, CI pass op 5f260304d).
- Rondes 3-8 op deze branch: T3b engine-cache (`86d296708`), T4a utils/types (`1c283f6e9`), T4b engine (`4ab859c6c`), T4c state (`965ac2289`), T4d services (`ec629648f`), T4e components+rest (`a9876a46d`).
- Ronde 9 (T7 mutate-wrapper) op `chore/1326-t7-mutate`: `runtime.mutate(set, mutator, { stale, coalesceKey, label, begin, finish })` in `storeRuntime.ts`, 77 slice-sites gemigreerd (71 AST-script + 6 handmatig); undo/coalescing byte-identiek (begin/finish zelf onaangetast, abort-pad compenseert exact). Lokaal: typecheck 0, lint:fast 0, verify:comments/cycles/store-boundaries 0; 11 gerichte planning-checks groen (o.a. undo-bound, undo-coalesce-grid, undo-memory-cap, history-materialization, mutation-seq, recorded-dates).
