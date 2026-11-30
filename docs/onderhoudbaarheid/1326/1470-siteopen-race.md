# #1470 — SiteOpenDialog versie-lijst race dichten (actieve request per file)

Follow-up uit de automatische review van PR #1465 (issue #1470). Branch:
`chore/1326-1470-siteopen-race` vanaf `origin/main`.

## Bevinding

`src/components/dialogs/SiteOpenDialog.tsx` — bij `toggleVersions` checkten beide
response-callbacks alleen of de rij (`versions[id]`) nog open was. Scenario: expand →
collapse → expand vóór de eerste request Klaar is. Komt de tweede response eerder terug,
dan kan de eerste (oudere) response daarna alsnog de getoonde lijst overschrijven, omdat
de rij intussen weer open staat. De automatische reviewer reproduceerde dit in-memory
met een probe.

## Fix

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

## Gefocuste check — keuze gedocumenteerd

Gekozen: **planning-check met fake host**, nl. `tests/planning/check-site-open-versions-race.ts`
(geregistreerd als `los` in `run.sh`, entry in `expected-checks.txt` + `check-durations.json`).

Waarom niet de browser-spec `tests/browser/site-storage.spec.ts` (het bestaande SiteOpen-scenario
"oudere versie opent als kopie…")? Die spec draait onder Playwright met een dev-server en een
host-stub wier `versions()`-antwoord niet beheersbaar vertraagd kan worden zonder de stub
zelf om te bouwen; de race is alleen te forceren met een vertraagde eerste response. De
planning-harness (`bash tests/planning/run.sh check-*.ts`, esbuild-bundel, fake globals) is
het pad dat hier wel een fake host met beheersbare promises levert (zelfde patroon als
`check-site-storage.ts`), licht lokaal te draaien, en CI-dekking van de browser-spec blijft
bestaan. Nadeel (eerlijk vermeld): de check stuurt de guard aan via een klein harness dat de
drie regels callback-logica van de component spiegelt; de componentbedrading zelf staat onder
typecheck + de bestaande browser-spec.

Wat de check vastlegt (alle groen):

- guard-semantiek: `begin` op dezelfde sleutel deactiveert het vorige token; `end` deactiveert
  alles van die sleutel; sleutels zijn onafhankelijk;
- **race gereproduceerd**: hetzelfde expand/sluit/expand-scenario zonder guard (oude logica:
  toepassen als de rij open is) laat de late oudere response wél overschrijven — het scenario
  raakt dus echt de bug;
- met guard: nieuwere response wordt toegepast, late oudere response (succes én fout) wordt
  gedropt; collapse tijdens laden schrijft niets meer weg; her-open toont de nieuwe lijst;
  twee bestanden hebben elk een eigen actieve request.

## Verificatie (lokaal, op de branch)

- `bash tests/planning/run.sh check-site-open-versions-race.ts` — GROEN (19 checks, incl. de
  reproducerende oude-logica-variant).
- `bash tests/planning/run.sh check-site-storage.ts check-site-start-order.ts check-site-host-preferences.ts` — GROEN (site-storage 253 checks).
- `flock /tmp/ops-zwaar.lock npm run typecheck` — exit 0 (zowel `tsconfig.json` als
  `tsconfig.tests.json`, dus ook de nieuwe check typecheckt mee).
- `npm run verify:comments` — OK (geen nieuw commentaar in 3 gewijzigde bestanden); de
  nieuwe bestanden zijn commentaarvrij.
- `npm run verify:cycles` — OK (1145 modules, geen cycli); `verify:conventions` en
  `verify:store-boundaries` — OK.
- `bash tests/planning/run.sh --list-checks` — diff op `expected-checks.txt` is precies de
  ene nieuwe regel `check-site-open-versions-race.ts los`.

## Bestanden

- `src/utils/latestRequest.ts` (nieuw)
- `src/components/dialogs/SiteOpenDialog.tsx` (guard bedraad)
- `tests/planning/check-site-open-versions-race.ts` (nieuw)
- `tests/planning/run.sh` (eigen `los`-regel, buiten de tijdzonematrix)
- `tests/planning/expected-checks.txt`, `tests/planning/check-durations.json` (registratie)
