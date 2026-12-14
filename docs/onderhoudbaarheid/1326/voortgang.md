# #1326 — Architectuur-entropy systematisch verminderen: voortgang

Branch: `chore/1326-architectuur-entropy` is gemerged; dit log loopt nu op `chore/1326-voortgang` vanaf `origin/main`.
Issue: https://github.com/OpenAEC-Foundation/open-planner-studio/issues/1326
Hoofd-PR: https://github.com/OpenAEC-Foundation/open-planner-studio/pull/1426 — **GEMERGED in main als 0a92884c1** (2026-11-30, na review round 2 fixes in 1b3be91c0: FP-volgorde workPlacement/splitEdit, IconPart export, P6/XER fallback-token-set, scan-doc correcties).
Sub-PR's: #1454, #1456, #1457, #1458, #1459, #1460, #1461, #1465, #1468, #1469, #1475 (zie takenpool). #1455/#1462 zijn gesloten — GitHub registreerde hun pull_request-events niet; vervangen door #1468/#1469 (v2-branches).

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
- [x] **T2c escapeXml ×3 → canoniek in xmlInterchange** — PR #1454 (head 60cb7877, CI 17 success, ready): escapeXmlText/escapeXmlAttr in xmlInterchange.ts; xlsx houdt pre-pass, pdf delegeren; 7 gerichte checks groen.
- [x] **T5 tests checkKit + run.sh dedup** — PR #1468 (v2 van #1455; head op branch chore/1326-t5-checkkit-v2, CI draait): checkKit.ts voor de 26 check-*.ts met exact het gedeelde blok (byte-identieke output bewezen), mcp/run.sh K9b-fix; list-checks diff leeg.
- [x] **T6 component-hooks** — PR #1456 (head d5e7b0a55, CI 17 success, ready): useDisclosure/useEscapeKey/useWindowResizeScroll/useAnchoredPopover; 14+6+3 sites gemigreerd.
- [x] **T7 store-mutate-wrapper** — PR #1460 (gestackt op deze branch, head 9e27e7dd6, CI 22 success, ready): `StoreRuntime.mutate(set, mutator, opts)` in state/runtime/storeRuntime.ts; 77 slice-sites gemigreerd.
- [x] **T8 IFC tokenizer-lagen, V1–V2** — design-doc PR #1457 (head 8e7052b66, CI 14 success, ready; `t8-ifc-tokenizer-design.md` V1–V7) + impl PR #1461 (gestackt, head fb173620b, CI 22 success, ready): `stepModelTypes.ts` (FNV-tabel), `unquoteStepToken` in stepLexical.ts; 20 gerichte checks groen.
- [x] **T9 fileSlice split** — PR #1469 (v2 van #1462; branch chore/1326-t9-fileslice-v2, CI draait): fileSlice → `state/slices/fileSlice/{index,saveFlow,exportImport,shared}.ts` + merge main (main's fileSlice-wijzigingen geport naar de split).
- [x] **T10 type-only SCC, eerste tranche** — PR #1459 (head 26891ee3f, CI 20 success, ready): 6 cycli gebroken via 5 leaf-type-modules (types/fieldRef, display, holiday, libraryOrigin, services/ifc/foreign/unusedKeysOfTask); type-only 2-cycli 9→3.
- [x] **T11 cross-layer leaks, eerste tranche** — PR #1458 (head 1664601cc, CI 18 success, ready): services→slices 0, services→components 0, hooks→components 0; barColorCategories naar engine/view; backstageLeaveGuard naar state/; nieuwe engine/view/fieldLists.ts.
- [x] **T3 engine-constanten/helpers** — Gedaan in ronde 2 (`e6196ede0`): MS_PER_MIN canoniek in dateUtils (5 lokale definities gewist, 26× `60_000` vervangen), DAY_MS→MS_PER_DAY, dayOf() in 11 engine-sites (reportCommon.dayOf duplicaat verwijderd, 4 importers gemigreerd), clamp(x,0,1) op 10 sites, minutesPerWorkDay() op 9 sites. Engine-cache-patroon ×3 → T3b.
- [x] **T3b engine-cache ×3** — Gedaan in ronde 3: `cachedCalendarEngine()` in engine/scheduler/engineCache.ts; 6 sites gemigreerd (CPMSolver, taskEngineCache, GanttRenderer, p6xmlReader, mspdiReader, mspdiWriter).
- [x] **T4 dode export-keywords** — Gedaan in rondes 4-8: in totaal ~650 export-keywords verwijderd (utils/types 55, engine 162, state 92, services 312, components/hooks/extensions/core/startup 130) plus 5 echt dode declaraties (ProjectStats, detectMixedCalendars, CommandId, NamedCalendar, DEFAULT_MODIFIER_MAP, BenchmarkSize, FEEDBACK_MESSAGE_MAX, renderP6Xml). Metode: export eraf bij nul word-boundary-references in src+tests+scripts+headless+integrations, barrels (`export *`) en namespace-imports overgeslagen; nadien geverifieerd met een aparte checker (0 foute verwijderingen) en typecheck. 4 false positives (LoadedRecoveryDoc, IfcSaveWorkerOptions, DiscoveryWriterDeps, GuidePlacementInput) hersteld.
Open vervolgtaken (uit de scans, nog niet opgepakt):

- [~] **T8 V3+** — V3 worker-transport PR #1475 open (7bb3d746d, review-fixes landed, main-merge bezig); V4 lossCheck GEMERGED (#1486, 4665c74e7: boundary-asserts exact 8/5 + O1 direct calls); V5 PR #1534 open (ebf20c92d); V6 PR #1537 open (16287c310); V7 wacht op V3-V6.
- [~] **T10 resterende type-SCC's** — PR #1494 open (ecd3a1842: barrel-type-imports omgeleid naar fileAccessTypes, tabel hermeten met TS-resolutie incl. inline import types; 189-module SCC gedocumenteerd).
- [ ] **T11 follow-ups** — components→engine (177 edges, geaccepteerd patroon documenteren of verder dichten), 71 componentbestanden met directe slice-mutaties buiten hooks.
- [x] **T7 vervolg: pendingQuestion** — PR #1465 (head 77f985e9d, CI 22 pass, ready): 6 bridges → `src/state/pendingQuestion.ts`.
- [~] **T7 vervolg rest** — PR #1525 open (cross-slice mutaties → 4 helpers, 98→0 writes; main-merge gedaan in 3bb417b60). Nog open als follow-up: gedeelde column/surface-ID constanten (gridTransaction.ts vergelijkt nog hard-coded column-IDs).
- [~] **Components** — Question-dialogs GEMERGED (#1493); ExternalLinkDialog split PR #1499 open (CI groen na fix dc2c081a8: relation-cell-editor-check leest nu externalLink/ManualLinkForm); 102 boolean useState; inline datumconversies ×10+ open.
- [~] **Services** — queue/retry/ringbuffer GEMERGED (#1491, incl. benchmark-inventory fix 261a854ae); recovery doc-shape ×3; IDB ×3 idiomen open.
- [ ] **Tests/scripts vervolg** — checkKit verder uitrollen beyond de 26 exacte matches; esbuild-args dedup in 3 run.sh's; `caldict.mjs` mogelijk dood.

## Rondelog

- Ronde 0 (scan) afgerond op `chore/1326-architectuur-entropy` vanaf `09ccc42f5`; 10 scanrapporten in deze map, draft-PR #1426 open.
- Ronde 1 (T1+T2a/b) landed als `70c96e465`: 68 bestanden, +263/−225. Lokaal: typecheck 0, lint:fast 0, verify:comments 0 (67 gewijzigde bestanden), verify:cycles 0; targeted checks groen: gantt-coordinate-contracts, csv-import, ifc-roundtrip, xer-reader, p6xml-writer-p6, xer-p6xml-parity, adapters-hours.
- Ronde 2 (T3) landed als `e6196ede0`: engine-constanten/helpers. Lokaal: typecheck 0, lint:fast 0, verify:comments/cycles/conventions/gantt-boundaries 0; checks groen: dcma, f4b-splits, leveler-candidate-axis, cases-advanced-cpm, cases-constraints. CI op de PR #1426 draait per push (geen failures tot nu toe).
- In parallelle sub-branches (eigen PR per taak): T2c escapeXml-consolidatie → PR #1454 (head 60cb7877, lokale gates groen, 7 gerichte checks groen); T5 checkKit → PR #1455 (head a1cd2df5b; 26 van 626 check-*.ts hadden exact het gedeelde blok — checkKit.ts met byte-identieke output; mcp/run.sh K9b-fix mee); T6 UI-hooks → PR #1456 (head d5e7b0a55, CI pass op 5f260304d).
- Rondes 3-8 op deze branch: T3b engine-cache (`86d296708`), T4a utils/types (`1c283f6e9`), T4b engine (`4ab859c6c`), T4c state (`965ac2289`), T4d services (`ec629648f`), T4e components+rest (`a9876a46d`).
- Ronde 9 (CI-fix) landed als `1e96c16b1`: `@/utils/errors` toegevoegd aan beide updaterService loadModule dep-maps in `tests/planning/recoveryUpdateChecks.ts`; check-recovery-worker + typecheck groen. CI #1426: 22 success / 0 fail. PR #1426 + #1454/#1456/#1457/#1458/#1459/#1460/#1461 marked ready.
- Sub-batch status 2026-11-30 ~09:50 UTC: #1454 (60cb7877, CI 17✓), #1456 (d5e7b0a55, CI 17✓), #1457 (8e7052b66, CI 14✓), #1458 (1664601cc, CI 18✓), #1459 (26891ee3f, CI 20✓), #1460 (9e27e7dd6, CI 22✓, gestackt), #1461 (fb173620b, CI 22✓, gestackt) — alle ready. #1455 en #1462 hebben nog geen CI-run: Actions registreerde events niet in de vensters rond 06:47 en 09:25–09:50 UTC (repo-breed; recentste run 09:34). Voor #1455 een lege trigger-commit gepusht (`14dcf39f2`); #1462 wacht op de t9-child-uitslag. Titelfout in #1462 gecorrigeerd via REST (`gh pr edit` faalt in deze repo op Projects-deprecation).
- #1460/#1461/#1462 zijn gestackt op `chore/1326-architectuur-entropy`; hun diff vs main bevat daarom rondes 1–8 mee todat #1426 merge — verwacht.
- Update 2026-11-30 ~12:30 UTC: #1426 CI groen op `7a418fd33` (22 pass / 8 skipping / 0 fail), PR ready. **GitHub Actions registreerde pull_request-events niet voor #1455 en #1462** (opened 06:47 + synchronize-pushes 09:54/10:22 + close/reopen 10:19 produceerden geen run, terwijl andere PRs in dezelfde vensters wel runs kregen). Oplossing: zelfde commits op verse branches gepusht met verse PR's — **#1468** (T5 v2, branch chore/1326-t5-checkkit-v2) en **#1469** (T9 v2, branch chore/1326-t9-fileslice-v2); #1455/#1462 gesloten met wijzer-comment. Beide v2-branches bevatten een merge van origin/main (t5: conflict in check-recovery-web-hold.ts opgelost — 990-blok uit main boven de checkKit-finish; t9: fileSlice.ts modify/delete opgelost door main's wijzigingen te porten naar de split: export-keywords, `version` in readExternalSourceUpdate-Pick, site-versie-stale-checks). Lokaal na merge: typecheck 0, comments/cycles/store-boundaries/conventions OK, check-recovery-web-hold + check-progress-entry + check-ifc-schema-question GROEN. CI #1468/#1469 draait.
- T7-vervolg (6 question-bridges → `src/state/pendingQuestion.ts`): PR #1465 (head 77f985e9d) — CI 22 pass / 0 fail, **ready**. 5 bridge-bestanden verwijderd, actualStartQuestion.ts als 2-regels compat-export (tests importeren 'm), callers in App.tsx + 7 dialogs gemigreerd.
- t8v3-worker (generieke worker-transport) loopt nog in child.

- Update 2026-11-30 ~17:10 UTC: **#1426 gemerged** (main 0a92884c1). Alle gestackte branches (#1460 t7-mutate, #1461 t8-impl, #1465 t7-question, #1469 t9-v2, #1475 t8v3) gemerged met origin/main zodat hun PR-diff alleen het eigen werk toont (review-eis). #1469 review round 1 gefixt in 8dafbb7d8 (zes type-exports gere-exported via fileSlice/index.ts; rules naar de split-modules; icon-fix kwam mee uit main). #1465 review round 1 remarks gefixt in 3673a89c0 (private generieke ask/answer, clearOnReplace bij actualStart + check 3i, rules ui-shell/tauri-ifc). #1468 (T5 v2) en #1469 (T9 v2): ready, CI groen (16/22 pass, 0 fail). #1475 (T8 V3 worker-transport, head 63ed6a0365→4547907f8): planning/static/suites groen; earlier build-fail was APT-mirror infra op de runner.
- #1470 (SiteOpenDialog versie-lijst race) en #1474 (externalLinks: oudere refresh kan nieuwere undoën) zijn door de reviewer aangemaakt als follow-ups — in de pool.
- Load-incident 16:44 UTC: parallelle zware Node-runs van deze sessie → load ~38 op aia09-mp50; #804-sessie stopte ze (toestemming Ethan). Regel (corrigeert eerdere formulering, review #1480): `flock /tmp/ops-zwaar.lock <cmd>` serialiseert ALLEEN de lichte, toegestane lokale checks; alle zware klussen (productiebuilds, corpus-scans, volle suites) draaien sowieso in CI en niet lokaal op aia09-mp50.
- Volgende pool-items: T8 V4+ (lossCheck inline decode ×16), #1470, #1474, T10 resterende type-SCCs, Question-dialogs, ringbuffers/queues/retry dedup, cross-slice mutaties.

- Update 2026-11-30 ~20:40 UTC: **9 PRs gemerged**: #1426 (entropy-batch), #1454 (T2c), #1456 (T6), #1458 (T11), #1459 (T10 tranche 1), #1461 (T8 V1-V2), #1465 (pendingQuestion), #1468 (T5 checkKit), #1469 (T9 fileSlice split). Open + CI-groen: #1457 (T8 design-doc, review round 2 doc-fixes gepusht 0c0df5964), #1460 (T7 mutate), #1475 (T8 V3 worker-transport), #1480 (dit log), #1484 (#1470 SiteOpenDialog race), #1486 (T8 V4 lossCheck stepText, v2 van #1485), #1487 (#1474 externalLinks refresh-race), #1491 (services queue/retry/ringbuffer dedup, v2 van #1489). Gesloten zonder CI-run (Actions event-issue): #1455, #1462, #1485, #1489 — vervangen door v2-PR's.
- Review-fixes geland: #1454/#1456/#1458 round 1 (children t2c/t6/t11-reviewfix), #1457 round 1+2 (docs), #1426 round 2 (FP-volgorde workPlacement/splitEdit + MIN_PER_HOUR, IconPart export, P6/XER token-fallbacks, parity-case 4,3 d), #1465 round 1 (private generics, clearOnReplace + check 3i, rules), #1469 round 1 (6 type re-exports, rules naar split).
- Nieuw in de pool: #1470 (SiteOpenDialog race — PR #1484), #1474 (externalLinks refresh-race — PR #1487). Lopende children: T10 resterende SCCs (t10-scc-rest), Question-dialogs skelet (qdialogs).

- Update 2026-12-01 ~10:00 UTC: **15 PRs gemerged**: #1426, #1454, #1456, #1458, #1459, #1460 (T7 mutate), #1461, #1465, #1468, #1469, #1480 (dit log), #1484 (#1470 + #1502 SiteOpenDialog: latest via latestSiteVersion-contract + expliciete versie bij historische klik; echte browser-test in site-storage.spec.ts, head 14ae73457), #1486 (T8 V4), #1491 (services dedup), #1493 (Question-dialogs). Open + CI-groen, review loopt: #1457 (T8 design-doc, 555291380), #1475 (T8 V3, 7bb3d746d — main-merge in child), #1494 (T10 rest, ecd3a1842), #1499 (ExternalLinkDialog split, dc2c081a8 — ready), #1525 (T7 cross-slice, 2e8ce7606 — main-merge in child), #1534 (T8 V5, ebf20c92d — ready). Nieuw: #1537 (T8 V6, 16287c310 — CI getriggerd na rebase; t8v6/-v2 branches kregen geen Actions-events, verse SHAs na rebase wel). #1487 (#1474) wordt door een andere sessie gedragen — niet aangeraakt. link_issue #1470/#1474/#1502 succeeded (URL-vorm).
- Load-regel gehandhaafd: de toegestane lichte lokale checks draaiden één tegelijk via `flock /tmp/ops-zwaar.lock` (children krijgen dit mee in hun instructie); zware klussen (productiebuilds, corpus-scans, volle suites) horen in GitHub CI en draaien niet lokaal op aia09-mp50.
