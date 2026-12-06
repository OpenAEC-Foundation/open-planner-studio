---
paths:
  - "tests/**"
  - "scripts/run-browser-tests.mjs"
  - "playwright.config.*"
  - "eslint.config.js"
  - "tsconfig*.json"
---

<!-- Verplaatst uit CLAUDE.md (2026-09): laadt alleen wanneer Claude een bestand leest dat op `paths` past. Inhoud overgenomen; kruisverwijzingen wijzen naar het betreffende rules-bestand. -->

# Testsuites

Er is geen vitest/jest; `tsc` is de statische hoofdcheck — draai `npm run typecheck` (dekt óók `scripts/` en `tests/`, incl. het casus-schema) in plaats van alleen `npm run build`. TypeScript staat op `strict` met `noUnusedLocals`/`noUnusedParameters`, dus builds leggen vaak dode code bloot. Daarnaast draait er een **bewust minimale** ESLint-config (`eslint.config.js`): géén stijlregels — wel `no-floating-promises`, `no-misused-promises`, `no-control-regex`, `react-hooks/rules-of-hooks` en `react-hooks/exhaustive-deps`, plus een fout op ongebruikte suppressies. `import/no-cycle` staat er bewust NIET in: `verify:cycles` doet dat beter (graaf ná type-erasure, dus geen valse treffers op `import type`). De gedragstests zitten in vijf suites, samen achter `npm test`:

| suite | wat | runner |
|---|---|---|
| `tests/planning/` | data-driven CPM/kalender-cases + losse `check-*.ts`-batterijen (IFC-round-trip en STEP-stringveiligheid, recovery-integriteit en -isolatie, documentcontract, meldingen, undo-begrenzing, export-guard, werkdagen-as, i18n-pluralvormen, renderer, `.mpp`-lezer-datumgetrouwheid met de `GOAL_ZERO_DEVIATIONS`-poort, …), afgesloten met een tijdzone-matrix | `run.sh`, esbuild → Node |
| `tests/library/` | bibliotheek, pool-IFC, vijandige IFC-invoer, i18n-meervouden | `run.sh` |
| `tests/mcp/` | de MCP-tools headless tegen de echte store | `run.sh` |
| `tests/dev-server/` | poortallocatie en flock-races van de dev-server | `node:test` + `integration.sh` |
| `tests/browser/` | echte muis-, toets-, wheel- en DOM-handelingen voor Gantt, documenten, de Tabel-weergave, dialogen en panelen; state-/paintasserties via de dev-only brug | Playwright Chromium headless shell |

Installeer de browser en Linux-systeemafhankelijkheden eenmalig met
`npx playwright install --with-deps --only-shell chromium`. `npm run test:browser` reserveert daarna
een afzonderlijke poort voor deze worktree, start en stopt zelf een bewaakte Vite-server en draait
met één worker en nul retries. Gebruik bij falen `test-results/` voor screenshots en traces en
`playwright-report/` voor het HTML-rapport; de CI uploadt die mappen zeven
dagen als `playwright-*`-artefact. Testhandelingen lopen via echte browser-events. De dev-only
`window.__OPS__`-brug mag deterministische fixtures zetten en domeinstate of Canvasgeometrie lezen,
maar mag de geteste gebruikershandeling niet vervangen.

**Een nieuwe browsertest breidt eerst een bestaand scenario uit** (besluit eigenaar, 2026-10-20). Een
scenario is één `test()`-blok dat een werkroute van een planner doorloopt en onderweg controleert, zoals
"resource toevoegen → lege naam weigeren → tarief zetten → kleur kiezen → Ctrl+Z". Een werkroute ligt vast
door haar beginstand (fixture, document, weergave) en het doel van de gebruiker. Elk `test()`-blok start de
app opnieuw (de `ops`-fixture in `tests/browser/fixtures/ops.ts`); een nieuw blok in een bestaand bestand
kost dus net zoveel als een nieuw bestand.

1. Zoek een `test()`-blok met dezelfde beginstand en hetzelfde doel. Voeg je handeling en je controle daar
   toe, als stap in de route.
2. Bestaat zo'n blok niet, schrijf dan een nieuw `test()`-blok in het spec-bestand waar de route bij hoort.
   Een nieuw spec-bestand alleen voor een route die in geen bestaand bestand past.
3. Een groot bestand of een lange route is geen reden voor een nieuw blok. Wel een reden: een andere
   beginstand of een ander doel (stap 2), of een stap die de rest van de route onbruikbaar maakt (bijv. een
   document wisselen of de app herladen).

In de browser hoort alles wat alleen een echte browser laat zien: toetsen, focus, klikken, slepen,
animatieframes en de koppeling tussen UI en store, óók als het een randgeval is (bijv. de focusrace in
`table-editor.spec.ts`). Rekenlogica en lange invoermatrices (veel waarden voor dezelfde handeling) horen in
`tests/planning/`, zonder browser. Reden: de suite groeide tot 126 spec-bestanden en ongeveer 31 minuten
opgetelde testtijd over de vier CI-shards (CI-run 39275828606), met meerdere bestanden en blokken voor
dezelfde route. Bron: testaudit en review van 2026-10-20.

Draai de planningssuite na elke wijziging aan planningscode. Tussenregels als "(alles groen)" of "TZ …: groen" gaan elk alleen over hun eigen deel — ze verschijnen ook als de run als geheel rood is. De **laatste regel** (`EINDOORDEEL planningssuite: GROEN (exit 0)` of `… ROOD …`) volgt wél altijd de exitcode; de exitcode blijft het oordeel. Een nieuwe `tests/planning/check-*.ts` draait vanzelf mee in de volledige run, inclusief de tijdzone-matrix — een eigen `bundle_check`-regel in `run.sh` is alleen nodig voor een check met een omgevingsvariabele of zonder tijdzone-matrix. Elke check moet wel in `tests/planning/expected-checks.txt` staan (bijwerken met `bash tests/planning/run.sh --list-checks > tests/planning/expected-checks.txt`); anders is de volledige run rood. Een check in `tests/planning/ifc-production-checks.txt` wordt gebundeld zoals de productie, zonder het IFC-opslagorakel (`__OPS_IFC_FIRST_SAVE_ORACLE__` uit); `run.sh` en `scripts/planning-pool.mjs` lezen die lijst, net als `ifc-comparison-checks.txt`. De volledige run draait via `scripts/planning-pool.mjs` met hoogstens 4 processen tegelijk, en de CI verdeelt hem over vijf jobs; de job `test` telt of alles precies één keer gedraaid heeft. Een `grep` op faalregels is een handig extraatje maar **geen poort**: `grep '^XX'` werkt alleen voor `tests/planning/`. De bibliotheeksuite print zijn faalregels **ingesprongen** (`console.log(\`   XX ${msg}\`)` in `tests/library/check-*.ts`), dus `grep -c '^XX'` geeft daar 0 terwijl de suite rood staat — gemeten 2026-07-28. Gebruik `grep -c 'XX '` als je toch wilt tellen, en laat de exitcode altijd het oordeel vellen. `npm run verify` is de poort — één definitie in `package.json`. CI draait de stappen, verdeeld over parallelle jobs door `scripts/verify-parts.mjs` (dat de stappen uit die ene definitie leest), de deploy start pas na een groene CI-run op `main`, en de release-gate leest of de CI en de browserrun groen zijn. De browsersuite draait in CI niet bij een gewone PR of push: alleen op vrijdagavond, met het label `browsertests` of na een handmatige start (zie AGENTS.md). Draai lokaal gerichte checks en laat de rest in CI lopen. Zie `tests/planning/README.md` voor het toevoegen van cases.

De checks over werkregels, voortgang en het voortgangsblad, vastgelegde datums, het minutenmodel en de takentabel halen hun verwachting niet uit de code die ze toetsen en laten rondgangen door de echte schrijver en lezer lopen (deel 5 van `check-progress-import.ts` gebruikt de gedeelde kolomherkenning zonder de bestandslezer); de keuzes die daar verrassen (eigen "vandaag", vaste kopteksten, de oude voorbeelden van vóór het minutenmodel, asserties die niet leeg mogen lopen) staan in ADR 1270.

Waarom de rekentests in `tests/planning/` kalenderwerk tellen in plaats van wandkloktijd, en waarom sommige fixtures hun prioriteit, kalender of datum zo kiezen: `docs/adr/1280-rekentests-kalenderwerk-tellen-en-fixtures-die-het-verschil-maken.md`.

De IFC-tests in `tests/planning/` (eigen STEP-lezer als meetlat, uitvoer van een oudere writer, grenzen die niet van de machine afhangen): `docs/adr/1250-ifc-tests-eigen-step-lezer-oude-uitvoer-en-machinevrije-grenzen.md`.

De tests van datums, werkdagen en CPM (eigen orakels, bronguards, gekozen grenzen, de tijdzonematrix voor `check-date-format.ts`): `docs/adr/1310-tests-van-datums-en-werkdagen-eigen-orakels-bronguards-en-gekozen-grenzen.md`.

De tests van opslaan, crashherstel, de site, documenten en import (vaste orakels, een eigen proces per sessiestand, grenzen die tellen): `docs/adr/1300-tests-van-opslaan-herstel-en-import-orakels-processen-en-grenzen.md`.

De tests van weergave, bediening en rapporten in `tests/planning/` (letterlijke orakels van oude code, fixtures die van de standaard afwijken, positieve controles bij bronscans, pins op besluiten van de eigenaar): `docs/adr/1290-weergavetests-letterlijke-orakels-fixtures-en-positieve-controles.md`.

De tests van extensies, vertalingen en gidsen (de velden die bewust niet in het extensiecontract staan, de pin op "geen sandbox", de urenreferentie los van de tutorialpinnen): `docs/adr/1320-tests-van-extensies-vertalingen-en-gidsen-keuzes-die-verrassen.md`.

De gedeelde hulpbestanden van `tests/planning/` (DOM-stubs als eerste import, de IndexedDB-dubbel, ongeldige relaties in het harnas, de meettolerantie van de fidelitykern, de prestatiegrenzen van het taakraster) en wat een paar checks bewust niet toetsen: `docs/adr/1330-planningstests-hulpbestanden-en-bewuste-grenzen.md`.

De browsertests van de Gantt, de takenlijst en de taken (een sleepverhouding die een tweede richtingskeuze zichtbaar maakt, fixtures die niet vacuüm slagen, wachten op een paint vóór het lezen van renderergeometrie, pixelgrenzen van de spelingsband): `docs/adr/1360-browsertests-van-gantt-en-taken-keuzes-die-verrassen.md`.

De linttest in `tests/browser/ribbon-status-date-time.spec.ts` eist een grens voor de lege ruimte rechts, geen nul: `docs/adr/1370-linttest-eist-een-grens-voor-lege-ruimte-niet-nul.md`.

De browsertests van de app-schil, dialogen, rapporten, resources en tutorials (wachten in de `ops`-fixture, `completeTour`, nagebootste events waar een echte handeling het onderwerp niet levert, de stilgezette nepklok, ruime grenzen): `docs/adr/1380-browsertests-van-de-app-schil-hulpcontracten-nagebootste-events-en-ruime-grenzen.md`.
