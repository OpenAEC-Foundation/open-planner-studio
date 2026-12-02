# #1470 — SiteOpenDialog versie-lijst race dichten (actieve request per file)

Follow-up uit de automatische review van PR #1465 (issue #1470). Branch:
`chore/1326-1470-siteopen-race` vanaf `origin/main`. Bevat ook de #1502-fix uit
review round 1 van PR #1484 (zelfde bestand; opgepakt in dezelfde PR).

## Bevinding

`src/components/dialogs/SiteOpenDialog.tsx` — bij `toggleVersions` checkten beide
response-callbacks alleen of de rij (`versions[id]`) nog open was. Scenario: expand →
collapse → expand vóór de eerste request klaar is. Komt de tweede response eerder terug,
dan kan de eerste (oudere) response daarna alsnog de getoonde lijst overschrijven, omdat
de rij intussen weer open staat. De automatische reviewer reproduceerde dit in-memory
met een probe.

## Fix #1470 — request-guard

- Nieuw `src/utils/latestRequest.ts`: `createLatestRequestGuard<K>()` — een Map
  `key → token` met `begin(key)` (nieuwe token, wordt de actieve), `isActive(key, token)`
  en `end(key)`. Zuiver, geen imports, commentaarvrij.
- `SiteOpenDialog.tsx`: `versionRequests = useRef(createLatestRequestGuard<string>())`.
  - expand: `token = versionRequests.current.begin(id)` vóór de `listSiteVersions(id)`-call;
  - collapse: `versionRequests.current.end(id)` bij het weghalen van de rij;
  - beide callbacks: `if (!versionRequests.current.isActive(id, token)) return;` vóór het
    toepassen. De bestaande `prev[id]`-check blijft als tweede guard.

Gedragsbehoud: de rij-indeling, loading/error/ready-statussen en de `aria-expanded`-logica
zijn ongemoeid; alleen de toelatingsvoorwaarde voor een response is aangescherpt. Een
response die na collapse binnenkomt, werd al gedropt (rij weg) en wordt nu óók via de
guard gedropt; een verdrongen request kan na her-open niét meer overleven.

## Fix #1502 — stale file-lijst-revisie

Review round 1 van PR #1484 vond (buiten de PR om) issue #1502 in hetzelfde bestand:
`isLatest` gebruikte `file.version` uit de file-lijst. Als de lijst revisie 2 rapporteert
en een collega revisie 3 opslaat vóórdat de rij wordt geëxpandeerd, toonde de history beide
revisies terwijl revisie 2 als "latest" werd gelabeld; aanklikken van revisie 2 opende zonder
versie-argument, waardoor de host revisie 3 teruggaf.

Fix: de latest-rij wordt nu geïdentificeerd uit de version-history-metadata zelf —
`isLatest(index) = index === 0`, dus precies het `latestSiteVersion`-contract
(eerste element van `listSiteVersions(id)`, de host levert newest-first). De verouderde
`file.version` uit de file-lijst wordt niet meer als bron gebruikt. Een historische rij
(index > 0) opent altijd met een expliciete `version` (als kopie), los van wat de file-lijst
beweert.

## Dekking — echte browsertest (review round 1 van #1484)

Review round 1 wees terecht af dat de race alleen via een planning-check met een kopie
van de handlers werd gedekt: die check bleef groen als de guard uit de dialog zou worden
gehaald. De dekking zit nu in de echte browser-test, als uitbreiding van het bestaande
historical-version scenario in `tests/browser/site-storage.spec.ts` ("versie-lijst race bij
expand/sluit/expand en stale file-lijst; historische versie opent als kopie…").

De host-stub in `installSiteHost` ondersteunt zuivere beheerste `versions()`-responses: met
de hold-flag op `window` parkert `storage.versions(id)` de call in
`window.__heldSiteVersionCalls` (met opeenvolgend seq-nummer); de test settelt elke call
handmatig via `settleSiteVersionCall(page, seq, { items | error })` in een door de test
gekozen volgorde. De user actions (Ctrl+O, kliks op de toggle, kliks op een versierij)
zijn echte browser-events.

Wat het scenario vastlegt:

- expand → collapse → expand stuurt twee `versions`-calls naar de host (beide parked);
- de tweede (nieuwere) request wordt het eerst geresolved met `[v3, v2, v1]` → de
  nieuwere lijst is zichtbaar (3 rijen, v3 bovenaan);
- **stale success**: de late oudere response (`[v2, v1]`) van de eerste request
  overschrijft de nieuwere lijst NIET — nog steeds 3 rijen, v3 zichtbaar;
- **stale rejection**: opnieuw expand → collapse → expand; de nieuwere response wordt
  toegepast, de late afwijzing van de oudere request verandert daar niets aan;
- **actieve request faalt**: opnieuw expand → collapse → expand; de afwijzing van de
  actieve request toont de foutmelding, en het late succes van de verdrongen request
  overschrijft de fout NIET;
- **#1502**: met hold weer uit toont eengewone expand de seed-lijst (v2, v1); daarna
  savet een collega v3 op de host (de file-lijst in de dialog blijft v2), opnieuw expand
  toont `[v3, v2, v1]` met v3 als latest-rij (badge + knop "Openen"), v2 als
  "Openen als kopie"; aanklikken van v2 stuurt een expliciete `open`-call met
  `version: '2'` en opent exact de historische v2 als kopie (`Planning (versie 2).ifc`,
  geen site-doel). Daarna volgt het oorspronkelijke scenario: Ctrl+S op de kopie vraagt
  een naam, en Recent toont geen site-item.

De gemirrorde planning-check is verwijderd: `tests/planning/check-site-open-versions-race.ts`
plus de registratie in `tests/planning/run.sh`, `expected-checks.txt` en
`check-durations.json` (`bash tests/planning/run.sh --list-checks` diff't nu leeg tegen
`expected-checks.txt`).

## Verificatie (lokaal, op de branch)

- `node scripts/run-browser-tests.mjs tests/browser/site-storage.spec.ts -g "versie-lijst race"` — GROEN
  (het uitgebreide scenario: race + stale file-lijst + historische versie als kopie).
- `flock /tmp/ops-zwaar.lock npm run typecheck` — exit 0 (`tsconfig.json` + `tsconfig.tests.json`).
- `npm run verify:comments` — OK (geen nieuw commentaar in de gewijzigde bestanden).
- `npm run verify:cycles` — OK (geen cycli); `verify:conventions` en
  `verify:store-boundaries` — OK.
- `bash tests/planning/run.sh --list-checks` — diff op `expected-checks.txt` is leeg na
  verwijdering van de planning-check.
- De browsersuite draait verder in CI (label `browsertests` / handmatige `ci.yml`-run);
  lokaal is alleen de gerichte spec gedraaid.

## Bestanden

- `src/utils/latestRequest.ts` (nieuw)
- `src/components/dialogs/SiteOpenDialog.tsx` (guard bedraad; #1502: latest-rij via history-metadata)
- `tests/browser/site-storage.spec.ts` (bestaand historical-version scenario uitgebreid met
  beheerste host-responses, race-assertions en de #1502-stappen)
- `tests/planning/check-site-open-versions-race.ts` (verwijderd)
- `tests/planning/run.sh`, `tests/planning/expected-checks.txt`, `tests/planning/check-durations.json`
  (registratie van de verwijderde check weg)
