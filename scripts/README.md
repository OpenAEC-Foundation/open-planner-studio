# `scripts/`

Alles wat buiten de app draait: de dev-server-poortverdeling, de generatoren, de verify-poorten en
de release-hulpjes. Deze map had geen overzicht, waardoor niet te zien was wat er nog gebruikt werd
en wat een eenmalige klus was — dit bestand is dat overzicht (K-item 40).

**Regel:** wat hier staat, wordt aangeroepen. Blijft er iets over dat één keer gedraaid heeft en zijn
werk gedaan heeft, dan hoort het weg en niet "voor het geval dat" te blijven staan. Bij het schrijven
van dit bestand gold dat voor `i18n-apply-wave6.mjs` + `i18n-translations-wave6.mjs` (646 regels,
eenmalige vertaalgolf, nergens aangeroepen); die zijn verwijderd. De git-historie bewaart ze.

## Dev-server en poortverdeling

Deze vier horen bij elkaar en dragen de multi-worktree-isolatie: elk worktree krijgt een eigen vaste
poort, en een tweede start in hetzelfde worktree wordt geweigerd in plaats van stilletjes een andere
poort te pakken. Zie `.claude/rules/dev-server.md` en `tests/dev-server/` voor het geheel.

| script | aangeroepen door | doet |
|---|---|---|
| `dev-server.mjs` | `npm run dev` | wijst de poort toe, claimt het guard-slot, stempelt `.claude/launch.json`, start dan pas Vite |
| `tauri-dev.mjs` | `npm run tauri:dev` | idem, plus `tauri dev` met een matchende `--config`-devUrl en `OPS_DEV_*` in de env |
| `dev-port.mjs` | de twee hierboven, en `run-browser-tests.mjs`/`browser-test-server.mjs` (zie *Browsertests*) | poorttoewijzing verankerd aan de worktree-root (dev: 3007–3106; aparte browsertestbaan 3107–3206) |
| `dev-lock.mjs` | de drie hierboven, en `browser-test-server.mjs` | flock-gebaseerd guard-slot tegen dubbelstart |
| `dev-bootstrap.mjs` | een Claude Code SessionStart-hook (staat in `.claude/`, niet in de repo) | stempelt bij het openen van een sessie alvast de poort van dít worktree in `.claude/launch.json`. Zelf-scopend (no-op in een ander project), idempotent, faalt zacht |

## Poorten (de `npm run verify`-keten) en hun hulpjes

Niet alles in deze tabel is zelf een stap van `npm run verify`: `verify-parts.mjs` verdeelt die keten
over de CI-jobs maar is er geen stap van, en `i18n-add.ts`/`i18n-resolve.ts` zijn schrijfhulpjes naast
de `verify:i18n`-poort. De overige scripts draaien via hun npm-script in de keten.

| script | npm-script | doet |
|---|---|---|
| `verify-parts.mjs` | `.github/workflows/ci.yml` (jobs `verify` en `browser`) | verdeelt de stappen van `npm run verify` — rechtstreeks gelezen uit `package.json` — over de parallelle CI-delen; een niet-ingedeelde stap valt in `static`. `--list` toont de indeling, `--check-ci` eist dat `ci.yml` elk deel in een matrix heeft en dat de browsershards samen precies `1/n` … `n/n` zijn |
| `planning-pool.mjs` | `tests/planning/run.sh` (volledige run), `.github/workflows/ci.yml` (job `test`) | voert het plan van `run.sh` parallel uit, met eigen log en `TMPDIR` per proces; `run --shard=k/n` draait één deel, `count` controleert of elke run uit `tests/planning/expected-checks.txt` precies één keer gedraaid heeft |
| `i18n-diff.mjs` | `verify:i18n` | ontbrekende vertaalsleutels t.o.v. `nl`, met CLDR-pluralcategorieën. Fout: een gat in `en`, of een halve meervoudsfamilie in welke taal ook. Rapport (exit 0, één regel per taal; `--verbose` noemt de sleutels): een sleutel die in een andere taal helemaal ontbreekt (besluit B5) |
| `verify-i18n-keys.mjs` | `verify:i18n` | geen cast (`as 'a.b'`) op een vertaalsleutel in `src/`: zo'n cast zet de typecheck van die sleutel uit (`as const` mag); bewezen door `tests/planning/check-i18n-keys.ts` |
| `i18n-fmt.ts` | `verify:i18n` (met `--check`) en `npm run i18n:fmt` (schrijven) | de vaste opmaak van alle 112 locale-bestanden: één sleutel per regel, volgorde van `nl`, meervoudsfamilies in CLDR-volgorde |
| `i18n-add.ts` | `npm run i18n:add` | zet één tekst (of meervoudsfamilie) in `nl` + `en` (verplicht) en in elke opgegeven locale, na validatie van CLDR-categorieën en `{{invulplekken}}`; `--update` wijzigt, `--after` plaatst; werkt de bron-hash in `i18n/ui-sources/` bij voor wat het schrijft en haalt hem weg voor de rest, zodat de vertaalstraat die talen oppakt (besluit B5) |
| `i18n-resolve.ts` | `npm run i18n:resolve` | voegt na `git merge` alle locale-bestanden per sleutel samen (merge-base, HEAD, MERGE_HEAD; of de merge-commit achteraf), maakt ze op en doet `git add`; een echte botsing blijft open met exit 1 |
| `i18n-tools.ts` | de drie hierboven, en `tests/planning/check-i18n-tools.ts` | de pure kern (ordenen, serialiseren, valideren, plaatsen, per sleutel samenvoegen) |
| `verify-text-roles.mjs` | `verify:text-roles` | tekstgroottes lopen uitsluitend via de zes tekstrollen (`text-caption` … `text-title` / `var(--text-…)`); keurt kale px/rem-font-sizes, `text-[Npx]`, Tailwinds eigen schaal en inline `fontSize` in `src/` af (niet in `engine/`/`services/`) |
| `verify-cycles.mjs` | `verify:cycles` | circulaire imports binnen `src/`, gemeten op de esbuild-metafile (dus ná type-erasure — `import type` geeft geen valse treffers) |
| `verify-store-boundaries.mjs` | `verify:store-boundaries` | core-runtimefactories en storegebonden MCP-tools importeren nooit `useAppStore`/`appStoreContext` (AST, dus commentaar en strings tellen niet); `--root` laat `tests/planning/check-store-runtime-boundaries.ts` fixtures controleren |
| `verify-gantt-boundaries.mjs` | `verify:gantt-boundaries` | de eigendomsgrenzen van Gantt-shell, coordinators, renderers en taakraster; `--root` voor `tests/planning/check-gantt-boundaries.ts` |
| `lib/ts-imports.mjs` | de twee grenspoorten hierboven | hun gedeelde AST-steiger: bronbestanden verzamelen, parsen, `@/`-/relatieve imports naar een modulepad vertalen, runtimebindings van een importclause |
| `lib/agent-skills-check.ts` | `verify:docs` (poort 9), `tests/mcp/cases-planning-guide.ts` | pure toetsen op de agent-skills: frontmatter (`name` = mapnaam, niet-lege `description`), `.gitignore` deelt elke skill, geen wees in `.claude/skills/` |
| `lib/agent-guide-links.ts` | `verify:docs` (poort 11), `tests/mcp/cases-planning-guide.ts` | de pure toets dat de agentgids `public/agent/planning-guide.md` geen `docs://`-, `examples://`- of `project://`-links bevat (ook het mutatiebewijs in de MCP-suite) |
| `lib/docs-structure.ts` | `verify:docs`, de docs-straat | contract C1 van de vertaalstraat: secties (`splitSections`), `sectionHash`, `structureOf`/`structureHash` en de mini-Markdown-subset (`subsetErrors`); puur, alleen `node:crypto`, geen `@/` |
| `lib/docs-translations.ts` | `verify:docs` (poort 12) | de optionele docstalen: `index.json` ↔ bestanden, indextitel = H1, subset en structuur tegen `i18n/docs-sources/<taal>.json` zijn fouten; ontbrekend, verouderd, wees en een onbekende link zijn een rapport |
| `verify-docs.ts` | `verify:docs` | de in-app gidsen in `public/docs/`: manifest v2 (`kind`, `draft`, `aliases`), nl en en verplicht (de andere taalmappen via poort 12), manifest-dekking, weesbestanden, `docs://`/`examples://`-links (incl. `#anker`), afbeeldingen (alt-tekst, bestand bestaat), of de inhoud binnen de mini-Markdown-subset blijft, en (poort 10) of elk artikel-id uit `src/state/helpArticles.ts` en de release-hoogtepunten bestaat; bewaakt daarnaast dat elke skill onder `public/skills/<naam>/SKILL.md` byte-identiek in `.claude/skills/<naam>/` staat (poort 9) en dat de agentgids `public/agent/planning-guide.md` bestaat en alleen volledige URL's gebruikt (poort 11, `scripts/lib/agent-guide-links.ts`) |
| `verify-examples.ts` | `verify:examples` | de gebundelde voorbeeldprojecten laden en rekenen door zoals verwacht |
| `verify-conventions.mjs` | `verify:conventions` | AST-poort van de rekenprofielen (ook aangeroepen door `tests/planning/check-conventions-boundary.ts`): de motor (`src/engine/` plus de motorhelper `src/utils/p6SuspendResume.ts`) leest geen bronformaat (`p6Source`/`importFormat`/`readFormat`/`xerSourceProjectId`/`xerSourceArchive`/`xerImportMetadata`, ook via string-index, `in` of destructuring; geen lezer-, `formatRegistry`- of `xerSourceArchive`-imports en geen niet-letterlijke dynamische imports); opties-sleutels alleen uit het register (`convention('…')` in `CONVENTIONS` plus de projectopties uit `interface SchedulingOptions`): een onbekende of niet-letterlijke sleutel op een opties-object, `Reflect.get`/`Object.keys|values|entries` op een opties-object (ook via hernoemde imports, type-aliassen en `import('…')`-typen), een registerconventie die in geen vanuit `solveProject.ts` bereikbaar bestand gelezen wordt, en een ongepind herkomstveld (`p6…`/`xer…`/`mpp…`/`msp…`/`mpx…` dat geen eigen lid op `this` of op een in hetzelfde bestand gedeclareerd object is) zijn rood (Fable-critreview PR #169, bevinding 4 + critreview 2e ronde). Grens: syntactisch, dus een opties-object dat via een helper in een ander bestand onder een neutrale naam binnenkomt, of een waarde die al als `any` binnenkomt, ziet de poort niet; herkomst-datagates (ook via destructuring en `in`) gepind in `verify-conventions.datagates.json`, alleen omlaag (`--write-baseline` herpint, alleen als alles groen is). Een optionele `verify-conventions.allowlist.json` kan overgangscode tijdelijk vrijstellen (alleen namen, alleen bestaande bestanden, reden met de overgangsmarkering); in de eindstand bestaat hij niet |
| `verify-comments.mjs` | `verify:comments` | keurt nieuw commentaar in code af: elke commentaarregel in een gewijzigd bestand moet al op de basiscommit staan (lokaal de merge-base met `origin/main`, in CI de eerste ouder van de merge-commit, die het script zelf ophaalt; `VERIFY_COMMENTS_BASE` kiest een andere, nodig in een ondiepe lokale checkout); op een push naar `main` meldt hij alleen. Ook: `--list <pad>` (de commentaarblokken als JSON), `--stats [pad]` (aantallen en regelwinst), `--strip <pad>` (haalt alle blokken van het pad weg, laat JSDoc met een tag die het gereedschap leest en elk blok dat een licentie of copyright noemt voor de hand en weigert als de code verandert) |
| `verify-core-package.mjs` | `verify:core-package` | bouwt het kernpakket in een tijdelijke map, `npm pack`, installeert de tarball in een kopie van `headless/consumer-example/`, draait het voorbeeld (verwachte uitkomst voor `examples/01-grachtenpand-amsterdam.ifc`, herberekend IFC, foutcode) en typecheckt een TypeScript-consument tegen de declaraties. Zie `docs/headless-kern.md` |

## Vertaalstraat (`npm run translate`)

Termbase, UI- en docsvertaling door kleine Haiku-agents per werkpakket; ontwerp
`docs/superpowers/specs/2026-10-09-vertaalstraat-design.md`. Logica in pure modules (getoetst in
`tests/planning/check-translate-*.ts`), I/O alleen in `cli.ts`. Werkmap `build/translate/` en cache
`build/cache/` staan in `.gitignore`. Kleinere keuzes in de code: `docs/adr/0600-vertaalstraat-keuzes-in-de-code.md`.

| script | aangeroepen door | doet |
|---|---|---|
| `translate/cli.ts` | `npm run translate -- <commando>` | `validate-termbase`, `concepts-candidates`, `concepts-merge`, `terms-lookup <taal>`, `apply-terms <taal>`, `prepare ui <taal> [--missing\|--stale\|--open\|--all\|--avoid [--stale]\|--keys <bestand>] [--only <bestand>]` (`--open` = ontbrekend en verouderd samen; `--only` = doorsnede met een sleutellijst), `bundle-check`, `apply ui <taal>`, `apply-findings <taal> <bestand>`, `packages ui\|docs <taal…> [--red]` (open pakketten als JSON, invoer voor `translate/workflows/`; `packages ui … --bundle <tekens>` geeft bundels per taal), `settled --out <bestand>` (de nl-sleutels die af zijn: 48 uur ongewijzigd op main, niet van een feature flag) en `night-guard <BASE>` (exit 1 als main na BASE de selectie-invoer raakte; skill `nachtvertalingen`), `status [taal] [--strict]`, `prepare docs <taal> [--missing\|--stale\|--ids a,b] [--max-words N]`, `apply docs <taal>`, `check-docs <taal> [id…]` (pakketpoort op gepubliceerde artikelen; zonder id's worden verouderde artikelen apart gemeld, met genoemde id's is een verouderd artikel rood), `rename-doc <oud> <nieuw>`, `remove-doc <id>`, `docs-budget <taal…>`, `docs-literal`; `status --strict` is de releasepoort `npm run verify:translations` (exit 1 bij elke ontbrekende, verouderde of hashloze UI-vertaling of termbasefout; achterlopende docs worden alleen gemeld, besluit 2026-10-12). `apply ui` keurt elk pakket ook tegen de huidige nl en de taal. `prepare` legt per pakketbestand een zegel (sha-256) vast in `build/translate-seal/<taal>.json`, buiten de map van de agents; `apply` en `packages --red` keuren een pakket rood dat daarna veranderde. `terms-lookup` verzegelt ook `terms-NN.json`; `apply-terms` weigert ontbrekende/gewijzigde zegels en controleert bij een blinde-controle-uitkomst zowel het bronpakket als de koppeltabel vóór iedere write. Oude onverzegelde termenpakketten moeten opnieuw worden gegenereerd |
| `translate/workflows/*.js` | de Workflow-tool (skills `update-ui-lang`, `update-docs-lang`) | `stations.js` (vertalen → nalezen → herstellen per pakket, Haiku), `docs-spotcheck.js` (steekproef, Sonnet), `docs-spotcheck-fix.js` (herstel na de steekproef, Haiku) |
| `translate/check.ts` | gebundeld tot `build/translate/check.mjs` (door `prepare`, `terms-lookup`, `concepts-candidates`) | de poort die een agent zelf draait: `node build/translate/check.mjs <pakket>`; zelfstandig, zonder `node_modules`. Staat `<pakket>.src.md` ernaast, dan is het een docs-pakket en leest hij `<pakket>.out.md` |
| `translate/gates.ts` | `check.ts`, `apply.ts`, `cli.ts` | de harde en zachte poorten (§7) en de schema's van concepten-, termen- en blinde-controle-uitvoer; `checkDocs` (per sectie: opbouw, subset, dubbele kop, labels a/b/c, inline code behalve display, cijfers alleen ASCII, geen "getal + punt" vooraan, tokens/keep; zacht: termen, avoid als los woord, lengte) en `checkDocsArticle` (het samengevoegde artikel) |
| `translate/docs.ts` | `cli.ts`, `gates.ts` | docs-straat: labelkaart uit de en-UI (a: UI-label, b: patroon met `{{…}}`, c: `i18n/docs-literal.json`), pakketten per artikel of per reeks hele `##`-secties (±2.500 woorden), `--stale` per sectie gekoppeld op inhoud (en-hash of label-hash veranderd, `previous` erbij), samenvoegen, `public/docs/<taal>/index.json` (C2), `i18n/docs-sources/<taal>.json` (C3), status en releasegaten. Secties en hashes uit `lib/docs-structure.ts` (C1) |
| `translate/night.ts` | `cli.ts` | de nachtvertaling: welke nl-eenheden af zijn (momentopnames van first-parent main, `FeatureFlag.texts`), `night-guard` en bundelen; git via een meegegeven functie, getoetst in `check-translate-night.ts` |
| `translate/ui.ts`, `apply.ts` | `cli.ts`, `i18n-add.ts` | UI-pakketten (`--missing`, `--stale`, `--open`, `--only`, `--avoid`, `--keys`), samenvoegen (alleen groen), bron-hashes `i18n/ui-sources/<taal>.json`, status |
| `translate/findings.ts` | `cli.ts` | `apply-findings`: een lijst `[{ "key": "ns:pad", "fix": … }]` per regel door de harde poorten en dan in de locale; een rode of onleesbare regel wordt overgeslagen en gemeld (exit 1); bron-hashes blijven staan, want nl veranderde niet |
| `translate/termbase.ts`, `tbx.ts`, `candidates.ts`, `common.ts` | `cli.ts` | termbase-schema en samenvoegen, Microsoft-terminologie (TBX, map `OPS_MSTERMS_DIR`, standaard `build/cache/msterms`), kandidaat-termen |
| `translate/prompts/*.md` | de orkestrator | de vaste opdrachten voor de agents (Engels); plekhouders in `prompts/README.md` |

**Docs-straat.** `prepare docs <taal>` schrijft per pakket `<id>[-NN].src.md` (de Engelse bron) en
`<id>[-NN].json` (termen, tokens, keep, labels, `style` met `_style.docs`, display-voorbeelden en bij
`--stale` de oude vertaling per sectie); de agent schrijft `<id>[-NN].out.md` (`prompts/docs.md`).
`apply docs <taal>` voegt alleen groene pakketten samen (alle pakketten van een artikel groen), controleert
het artikel opnieuw en schrijft het artikel, C2 en C3; een verouderde sectie zonder pakket houdt zijn oude
hash. Een artikel waarin en alleen secties verwijderde of verplaatste, herschikt `apply docs` zonder agent.
Bestandskolommen (CSV, voortgangsblad) staan in de bron als inline code; inline code die de app per taal
anders toont, staat per artikel onder `display` in `i18n/docs-literal.json`. `docs-budget <taal…>` meet
het grootste pakket (tekens en geschatte tokens).

**Termbasecontract.** `validate-termbase` faalt bij elk ontbrekend term-concept in elke doeltaal
uit `src/i18n/locales.ts` behalve `nl` en `en`, ook als het hele taalbestand ontbreekt. `nl` en `en`
staan al in `concepts.json`; `token` en `keep` vereisen geen doelterm. Elke aanwezige regel moet aan
het bestaande schema voldoen (term, vormen met gedeelde stam, bron, status en geen avoid-conflict).
Een term met alleen witruimte, stuurtekens of onzichtbare Unicode-opmaak geldt als leeg; zulke opmaak ín een
inhoudelijke term blijft geldig. Fouten in doeltermen noemen taal en concept-id. `status --strict` en daarmee
`verify:translations` voeren deze controle ook uit, vóór de controle op UI-vertalingen. Een nieuw
term-concept vereist dus doeltermen in alle doeltalen. De voorbereiding kan in deelpakketten werken;
de validatie van de geregistreerde termbase vereist alle doeltermen.

**Termbase veranderd?** `prepare ui <taal> --avoid` vindt precies de vertalingen waarin een `avoid`-variant
van een term staat (zelfde regel als de zachte poort: eerst de vormen van de term wegstrepen,
hoofdletterongevoelig). Zet de oude term als `avoid` in `i18n/termbase/<taal>.json`; het pakket krijgt
`reason: "avoid"`, per item `previous` en `avoidHits`, en gaat naar de opdracht `prompts/ui-termfix.md`
(alleen die woorden vervangen). Met `--stale` erbij komen ook de verouderde sleutels mee. `--keys <bestand>`
kiest precies de sleutels uit een JSON-lijst `["ns:pad", …]`, met de huidige tekst als `previous`.

**Vaste UI-tekst.** `fixedUiText` in `translate/ui.ts` legt alleen
`menu:ribbon.calendarDialog.hoursValue` in ar/fa vast op `{{hours}}h` (besluit eigenaar 2026-10-20:
"10h", geen spatie, cijfer en h als één LTR-reeks; knownbug 172). NL blijft `{{hours}}u`, EN
`{{hours}}h`; andere talen, eenheden en sleutels vallen niet onder deze regel. Een termbase-token
bewaakt aanwezigheid, niet de volledige tekst of spaties, en is hiervoor te breed. `prepare ui`
geeft het item `fixedText` mee. De bestaande pakketpoort (`check.mjs`, `apply ui`, `apply-findings`)
controleert de regel uit de code, ook zonder of met bewerkte pakketmetadata. `status --strict`
(`verify:translations`, releasepoort) gebruikt dezelfde controle op de locale-tekst, óók met een
actuele bron-hash. Een afwijking geeft `fixed-text` met sleutel, taal en verwachte tekst. Herstel
zo'n bestaande tekst gericht via `prepare ui <taal> --keys <bestand>`; er start geen brede vertaalronde.
De cijferopmaak en de browsercontrole op tekenposities blijven in de UI/browsersuite.

**Labelpoort.** `prepare ui` geeft een item `labels` als zijn nl-tekst een andere UI-tekst letterlijk
noemt (een knop, tab of blok: begint met een hoofdletter, ≥ 2 woorden of ≥ 10 tekens, geen invulplekken,
niet aan het begin van een zin; bij overlap telt het langste). De check eist dan dat de huidige vertaling
van dat label letterlijk in de vertaling staat (hard); is het label nog niet vertaald, dan alleen een
waarschuwing. `apply-findings` gebruikt dezelfde poort.

## Voorbeeldprojecten genereren

`npm run gen:examples` → `generate-examples.ts`. De rest is de generator eronder en wordt niet los
aangeroepen:

- `gen-core.ts` — de generator zelf
- `spec.ts` — de gedeelde vorm waar alle generatoren op leunen
- `showcases.ts` / `showcase-groot.ts` — de projectdefinities
- `example-resources.ts` — de resourcepool
- `example-topologies.json` — de relatienetwerken (117 kB data, geen code)

## Tutorialproject genereren

`npm run gen:tutorial-project` → `generate-tutorial-project.ts`, met de opbouw in
`tutorial-project.ts`. Bouwt het doorlopende oefenproject van de tutorials (*Aanbouw woning* /
*House extension*, ontwerp `docs/superpowers/specs/2026-09-28-gebruikersdocumentatie-diataxis-design.md`
§5) stap voor stap via de echte store-acties en `runCPM`, in de volgorde van de tutorials, en schrijft
per taal (`nl`, `en`) achttien standen: `start-tut-1` (leeg project met projectinfo), `na-tut-1`
t/m `na-tut-7` (na tutorial N; `na-tut-7` is gelijk aan `na-tut-6`, want een rapport is geen projectdata)
en tussenstanden binnen een tutorial (`tussen-tut-3-*`, `tussen-tut-5-*`, `tussen-tut-6-*`) voor de stappen
die de extensie niet zelf kan voordoen. De standen van tutorial 6 zijn vóór Bereken vastgelegd (niet
gerekend); de app rekent ze bij het openen wel door.
Taak-, fase-, resource-, kalender- en baselinenamen zijn vertaald; de data is verder identiek.

- Uitvoer: `build/tutorial-project/<lang>/<stand>.ifc` (gitignored). `-- --out <map>` kiest een andere
  map; een relatief pad geldt vanaf de repo-root. De bestanden zijn een build-artefact voor de
  tutorials-extensie in `open-planner-studio-extensions`: die build draait dit script tegen een
  app-checkout, omdat het de store en motor van de app nodig heeft. Ze staan bewust niet in
  `public/examples/` of het voorbeeldenmanifest.
- `-- --report` drukt per stand de einddatum, de kritieke taken en per taak start, einde en speling
  af: de getallen voor de tutorialtekst.
- Het project ligt op een vast jaar (start ma 7 juni 2027, bouwvak regio Midden 2027), omdat de tekst
  letterlijke datums noemt. Feestdagen en bouwvak komen uit de feestdagengenerator van de app.
- Elke stand asserteert tijdens het bouwen zijn beoogde effect (bijv. de bouwvak verschuift de
  oplevering, vóór het nivelleren is alleen de metselaar overbezet en erna niemand). Faalt er één,
  dan schrijft het script niets en eindigt het met exit 1.
- `tests/planning/check-tutorial-project.ts` pint alle getallen per stand, eist dat `en` op de namen na
  gelijk is aan `nl`, en opent elk bestand via dezelfde route als *Voorbeelden*
  (`openExampleFromString`) om te zien dat herberekenen niets verschuift. Een motorwijziging die een
  tutorialgetal verandert, wordt daar rood.

## Screenshots voor de tutorials genereren

`npm run gen:docs-screenshots -- --out <map>` → `generate-docs-screenshots.mjs`. Draait
`tests/browser/tutorial-steps.spec.ts` (de stapscripts van de zeven tutorials in `tests/browser/tutorials/`)
via `run-browser-tests.mjs` met vastleggen aan (`OPS_DOCS_SCREENSHOTS_OUT`): elke tutorial in nl en en vanaf
zijn stand van `gen:tutorial-project`, met echte UI-events, een controle na elke stap en de uitsneden als
WebP (alleen licht thema; venster 1280×1050, sommige beelden tijdelijk breder of smaller). De WebP-codering
doet Chromium zelf (geen extra afhankelijkheid). Pas als alles groen is, vervangt het script
`<map>/img/<taal>/tut-*.webp`; een rode stap laat `<map>` ongemoeid.

- `<map>` is de map van de extensie (`extensions/tutorials` in `open-planner-studio-extensions`); de
  tutorialtekst daar verwijst naar `img/{lang}/<naam>.webp` (extensie-API, `docs/extensions.md`).
- `-- --only tut-3-kalender,tut-4-uren` draait alleen die tutorials en vervangt alleen hun beelden.
- Zonder vastleggen draait dezelfde spec in `npm run test:browser` (en dus in `verify` en CI).

## Meetlatdata genereren

`node scripts/generate-p6-verified-cases.mjs <p6-comparison-map>` schrijft
`tests/planning/cases-p6-verified.json` opnieuw uit de publieke P6 23.12-capture. Alleen
`activity_code` en de `*_p6`-kolommen komen mee; kloktijden en actual-suffixen blijven onvertaald.
De `*_engine`-kolommen en PASS-oordelen zijn uitdrukkelijk geen brondata voor deze generator.

## Regel A: landingsmeting per rekenprofiel (corpusgebonden, niet in `verify`)

`npm run measure:profiles` → `measure-profiles.mjs` (oordeelsfuncties in `measure-profiles-status.mjs`,
corpusloos getoetst in `tests/dev-server/measure-profiles.test.mjs`). De landingspoort voor elke
motorwijziging (rekenprofielen-spec §2 besluit 5, §5): draait elk onderdeel als eigen
`bash tests/planning/run.sh <check>` en print per profiel exitcode, tellingen en cel-delta.
Kindprocessen krijgen nooit `OPS_XER_CELLS_WRITE`, `OPS_XER_FIDELITY_REPORT` of
`OPS_MPP_FIDELITY_REPORT` mee. `--only=p6|msp|vangrails` draait één onderdeel.

| onderdeel | check | oordeel |
|---|---|---|
| P6-profiel | `check-xer-product-fidelity-x12.ts` mét `OPS_XER_CORPUS` | cel-poort op `tests/planning/xer-product-fidelity-cells.json` over zeven poortassen: de zes X12-assen plus `drivingPath` als zevende poort-as (cel-ratchet; niet in het zesassige nuldoel-getal). Exact → inexact of een verslechterde emmer (exact < sameday < diff < missing) is rood. **Grootte-ratchet** (cellenbestand versie 2, eigenaarsbesluit 2026-09-23): elke `sameday`/`diff`-cel op de zes X12-assen draagt zijn absolute afwijking `\|ours − truth\|` in minuten (datum-assen: wandklokminuten; tf/ff: floatminuten; afgerond op 0,001 — en tf/ff tellen alleen als afwijking als hun verschil op die raster niet naar 0 afrondt: `FLOAT_EXACT_TOLERANCE_MIN` in `fidelityCore.ts`, eigenaarsbesluit in afwachting (§1d-9, branch `claude/x12-tolerantie-vraag9`); `missing` en `drivingPath` zonder grootte) — een cel die in baseline én meting dezelfde emmer `sameday`/`diff` heeft en nu GROTER afwijkt is rood (`groter`), kleiner telt apart als verbeterd-grootte (`kleiner`). De cel-deltaregel luidt `CELLDELTA p6 nieuw=… verslechterd=… groter=… verbeterd=… kleiner=… onmeetbaar=… onbekend=… ongemeten=… schuld=… totaal=…`; een regel zonder `groter=`/`kleiner=`/`schuld=` is onleesbaar en dus rood. `schuld=N` is de ratchet-schuld (zie hieronder): informatief, NULDOEL blijft mogelijk bij `groter=0`; de check zelf is rood als de schuld stijgt. Niet rood zijn alleen: GROEN (exit 0); NULDOEL (uitsluitend de drie nuldoelregels rood, cel-poort groen, `verbeterd=0 groter=0 kleiner=0`). Herkend maar sinds de Fable-critreview PR #169 (bevinding 9) óók rood, omdat per cel de pin geldt en een ongepinde verbetering anders stil kan terugvallen: VERBETERD (daarnaast alleen de v2-gelijkheidsregel rood en cel-delta `nieuw=0 verslechterd=0 groter=0 onmeetbaar=0 verbeterd>0`: herpin v2 + cellen in dezelfde commit, zie hieronder, en meet opnieuw); VERBETERD (grootte) (geen v2-afwijking, `groter=0 kleiner>0`: herpin de cellen en meet opnieuw — de v2-payload en de gate-pins tellen emmers en veranderen niet; de cellenherpin werkt alleen `cellMinutesSha256` in de v2-envelop mee bij, zie *Minuten-digest* hieronder). Een cel die niet meer meetbaar is (blinder orakel) telt nooit als verbeterd maar als `onmeetbaar` en is rood; meetbaarheid en dekking per entry/as worden daarnaast apart tegen v2 vergeleken (`X12 meetbaarheid/dekking wijkt af van v2`, altijd rood). `--strict` maakt een rode nuldoelregel rood |
| MS Project-profiel | `check-mpp-fidelity.ts` | `GOAL_ZERO_DEVIATIONS` en de 216 tellingenpins; het orakel meet alleen start en einde (twee assen) en staat op nul, dus elke pin is al een cel-poort. Nul gescande bestanden is `ROOD (niet gemeten)` |
| vangrails | `check-xer-corpusless-fidelity-gate.ts`, `check-fidelity-cells-gate.ts` | corpusloos: v2-karakterisering, cel-baseline canoniek, versie 2, grootte op precies de sameday/diff-cellen van de zes assen, in de pas met de v2-tellingen, grootten gelijk aan `cellMinutesSha256` in de v2-envelop, schuldset gelijk aan de gepinde digest; plus de synthetische ratchetbewijzen (groter ⇒ rood, kleiner ⇒ verbeterd-grootte) en mutanten op het gecommitte bestand (15e schuldcel, ingekorte/geruilde schuldlijst, schuldcel of gewone cel met de hand groter, ontbrekende schuldsectie ⇒ rood) |
| `--full` (optioneel) | de volledige `run.sh`, zonder `OPS_XER_CORPUS` | standaard uit: draait al in `npm run verify`, en machinebreed hoort er maar één zware run tegelijk te lopen |

Exit 1 zodra één onderdeel rood is; logs per onderdeel in een tijdelijke map (pad staat in de
uitvoer).

**Herpinnen na een VERBETERD-uitslag** (rood tot de herpin; daarna geeft dezelfde meting NULDOEL/GROEN) — zes stappen, in deze volgorde, alles in één commit:

```bash
export OPS_XER_CORPUS=/pad/naar/testdata-crawl
# 1. de v2-tellingen
OPS_XER_V2_WRITE=1 bash tests/planning/run.sh check-xer-product-fidelity-x12.ts
# 2. de cellen
OPS_XER_CELLS_WRITE=1 bash tests/planning/run.sh check-xer-product-fidelity-x12.ts
# 3. de EXPECTED-pins van de corpusloze CI-vangrail (productStrict-tellers + payload-hashes)
OPS_XER_GATE_PINS=write bash tests/planning/run.sh check-xer-corpusless-fidelity-gate.ts
#    ...en werk de HERPIN-toelichting boven `productStrict` in dat bestand met de hand bij
# 4. de vangrails moeten nu groen zijn
bash tests/planning/run.sh check-xer-corpusless-fidelity-gate.ts check-fidelity-cells-gate.ts
# 5. de tweede-orde pins (geen schrijfmodus; met de hand, zie hieronder), daarna deze twee groen
bash tests/planning/run.sh check-xer-schedule-options-corpus.ts check-xer-task-replay.ts
# 6. xer-product-fidelity-baseline-v2.json, xer-product-fidelity-cells.json,
#    check-xer-corpusless-fidelity-gate.ts en de onder 5 bijgewerkte pins samen committen
```

**Stap 5 — de tweede-orde pins** (bij brok 2 vergeten; `test:planning` mét corpus staat anders rood
op regels BUITEN het nuldoel). Beide hebben geen schrijfmodus; herpin met de hand, met een
`Herpin <datum> (…)`-toelichting boven de betreffende `eq` in de check:
- `tests/planning/xer-schedoptions-blast-radius.json` (`check-xer-schedule-options-corpus.ts`).
  **Wat hij bewaakt: de DETECTIE en bedrading van de XER-lezerdefaults op de bestanden zonder
  SCHEDOPTIONS-rij — geen P6-getrouwheid.** Vergeleken worden: de onafhankelijke raw/scanner-populatie,
  de reader-/wiring-/projectvergelijkingstellers, de uit alle SCHEDOPTIONS-rijen herleide instellingen
  (`schedOptionsRows`), de 27-kolommenunion, de expected-finish-variant (per bestand/as/populatie en
  richting), de torture-pin op late starts, en één struikeldraad: de defaults-fidelity telt alleen op
  manifest-orakels (`role: oracle`/`included: true`) en die populatie bevat geen enkel orakel, dus de
  check eist 0 meetbaar op alle zes assen — komt er een orakel zonder SCHEDOPTIONS bij, dan is hij rood
  en hoort er een echte meetlat bij. **Niet** (meer) gepind, sinds de fixronde van de critreview
  integratie-eindstand (2026-09-23): de bewegingsvectoren (`files[].xerDefaultsMovement`,
  `files[].defaults[].movement`), de 0-projectie `causalProductEffects` en het `fidelity`-blok. Die werden
  niet vergeleken (mutant 0 → 99999 bleef groen) en maten P3-/generatorbestanden; een structuurregel
  ("geen dode pinnen") houdt ze uit het bestand. Sinds v10 worden de overige waarden in `files[]` (de
  negatieve-floattellingen per defaultset, gekozen/tegenvariant) mét corpus per bestand exact tegen de
  meting vergeleken. Sinds v11 staat ook de projectoptie `startToStartLagFrom` (default `earlyStart`)
  als `startToStartLagFromEarlyStart` in de defaults-projectie. Toeschrijving: een kapotte lezerdefault wordt gevangen door de onafhankelijke
  handlijst (uitzondering "concrete SCHEDOPTIONS-afleiding wijkt af"), niet door deze pin; de
  blast-radius-pin is een struikeldraad voor structuur en populatie.
  Herpinnen: `OPS_XER_SCHEDOPTIONS_REPORT=baseline bash tests/planning/run.sh check-xer-schedule-options-corpus.ts`
  print de verse meting als JSON (zonder `fidelity`); neem alleen de rijen over die de rode regel noemt,
  met een `Herpin <datum> (…)`-toelichting in de check. Criterium: de detectie- en populatietellers
  veranderen alleen bij een bewuste lezerwijziging of een gewijzigd manifest; beweegt er iets anders ⇒
  niet herpinnen, uitzoeken.
- `tests/planning/xer-task-replay-public-pin.json` (`check-xer-task-replay.ts`, o.a. de negatieve
  kandidaat `drop-p6-relation-finish-boundary` (B1; sinds de populatiewijziging van 2026-09-23, daarvoor
  A17 `drop-p6-finish-milestone-boundary`, die op de nieuwe populatie inert is)). Dit pint DETECTIEVERMOGEN: een mutant die meer
  exacte cellen breekt is de verwachte richting na een verbetering. Criterium: per as blijft de som
  `regressed + unchanged` gelijk (alleen de verdeling schuift), assen die de wijziging niet raakt
  blijven gelijk. Een kleinere som of een detectieverlies ⇒ niet herpinnen, uitzoeken.

Stap 1 en 2 eindigen zolang het nuldoel niet gehaald is met exit 1 op precies de drie
nuldoelregels; dat is verwacht. Kijk naar de regel `OK  X12 v2-baseline herpind` resp. `OK  X12
cel-baseline herpind`. Beide schrijven atomair (tijdelijk bestand + rename) en alleen als de meting
verder schoon is: naast de drie nuldoelregels geen enkele rode regel — geen nieuwe, verslechterde
of onmeetbaar geworden cel, geen gewijzigde drivingPath-orakelhash, geen meetbaarheids-,
dekkings- of `schemaFingerprint`-afwijking t.o.v. v2 (een orakel dat verschuift is geen
verbetering). Anders weigeren ze en blijft het bestand onaangeroerd. De v2-stap gaat vóór de
cellen omdat `check-fidelity-cells-gate.ts` eist dat de cellen per entry/as/emmer optellen tot de
v2-tellingen. Stap 3 schrijft uitsluitend de uit v2 afgeleide pinnen (`OPS_XER_GATE_PINS=print`
toont ze zonder te schrijven); zonder die stap staat `npm run verify` na een verbetering rood.
De cel-herpin weigert ook bij één `groter`-cel (grootte-ratchet).

**Herpinnen na VERBETERD (grootte)** — alleen stap 2 (`OPS_XER_CELLS_WRITE=1`) en daarna stap 4:
kleinere cellen binnen dezelfde emmer veranderen geen enkele v2-telling of gate-pin. De cellenherpin
schrijft wel `cellMinutesSha256` in de envelop van `xer-product-fidelity-baseline-v2.json` bij (de
payload blijft byte-gelijk); commit beide bestanden samen.

**Minuten-digest (`cellMinutesSha256`, critreview integratie-eindstand 2026-09-23).** De grootte van
een cel is haar ratchet-referentie; een met de hand opgerekte grootte (gemeten mutant: 105360 → 205360
min) versoepelde de ratchet stil — de meting zag hem alleen als "kleiner". Daarom staat in de envelop
van de v2-baseline een SHA-256 over alle grootten van het cellenbestand (`cellMinutesDigest` in
`tests/planning/fidelityCells.ts`). `OPS_XER_CELLS_WRITE` schrijft hem (samen met de cellen);
`OPS_XER_V2_WRITE` neemt de gepinde waarde mee, of die van de cellenherpin in dezelfde run (zo blokkeert
stap 1 van het herpinrecept stap 2 niet). `check-fidelity-cells-gate.ts` en de X12-check vergelijken
het cellenbestand ermee; ongelijk ⇒ rood ("grootten met de hand bewerkt of maar één van beide bestanden
herpind"). Bewust in de envelop en niet in de payload: de payload-hashes in `EXPECTED` van de
corpusloze vangrail veranderen er niet door.

**Versie 1 → versie 2 en merges met een versie-1-cellenbestand.** Een cellenbestand met
`"version": 1` (alleen emmers, geen grootte) wordt door de poort en door
`check-fidelity-cells-gate.ts` geweigerd met een melding die hierheen verwijst; er is geen stille
migratie. De v1-leesroute bestaat alleen nog achter een expliciete, eenmalige vlag:
`OPS_XER_CELLS_WRITE=1 OPS_XER_CELLS_V1_UPGRADE=1` (luide `INFO`-regel). Die vlag is uitsluitend voor
de allereerste overgang v1→v2 en mag na het landen van `claude/x12-grootte-ratchet` **niet meer
gebruikt worden**.

Merge je een branch die zijn cellenbestand als versie 1 herpinde (een conflict in
`tests/planning/xer-product-fidelity-cells.json` is dan zeker): neem **altijd de versie-2-kant**
(`git checkout --ours`/`--theirs`, welke van de twee v2 is), bewerk de JSON nooit met de hand, en draai
ná de merge (met de v2-baseline en gate-pins van de merge al op hun plek, stap 1 en 3 hierboven indien
nodig):

```bash
OPS_XER_CELLS_WRITE=1 bash tests/planning/run.sh check-xer-product-fidelity-x12.ts
```

Weigert die herpin op `groter`, dan is dat een echte bevinding, geen merge-artefact. Die los je op door
de motor te herstellen, of doordat de betreffende cellen via een eigenaarsbesluit uit de populatie
verdwijnen (zoals de rehab-2-cellen die met de manifest-etappe uit het orakel gaan). Er is bewust geen
modus "accepteer grotere cellen": dat zou pinnen met reden zijn. (De eenmalige schuld-overgang van
2026-09-23 was precies zo'n modus; hij is na gebruik verwijderd, zie hieronder.)

**Ratchet-schuld (`ratchetDebt`, eenmalig ontstaan 2026-09-23).** Bij de merge van de grootte-ratchet in
de etappebranch waren 14 Roads-cellen op de huidige motor groter dan in de oude v2-kant (gemeten op de
motor van d4a66772). Orkestratorbesluit: niet stil accepteren en niet de ratchet tegenhouden, maar
schuld vastleggen. Het cellenbestand draagt sindsdien een sectie `ratchetDebt` met per cel
`{ reference, current }` in minuten (`reference` = de oude v2-kant, `current` = de nieuwe). Regels
(`fidelityCells.ts`, `check-fidelity-cells-gate.ts` §4):
- de ratchet-referentie van een schuldcel is `current`: verder groeien is `groter`, rood;
- daalt de cel tot ≤ `reference` of wordt hij exact, dan vervalt de schuld (de volgende herpin laat de
  regel weg); daalt hij maar blijft hij boven `reference`, dan schuift `current` mee omlaag;
- er is GEEN route meer die schuld aanmaakt. De eenmalige overgang (`OPS_XER_CELLS_DEBT_INIT=2026-09-23`)
  heeft de sectie op 23-09 gemaakt en is daarna verwijderd; de X12-check weigert de vlag. Een
  cellenbestand zonder `ratchetDebt`-sectie wordt geweigerd, net als versie 1; neem bij een merge
  altijd de kant mét sectie. De sectie kan alleen krimpen via `OPS_XER_CELLS_WRITE`;
- `check-fidelity-cells-gate.ts` pint een digest over de schuldSET (`EXPECTED_DEBT_SHA256` over
  bestand, as, id en `reference`; `current` niet, die daalt mee) in een gegenereerd blok met de
  leesbare lijst, zodat de lijst niet ongemerkt geruild, verlengd of ingekort kan worden. Ontschuldt
  een herpin een cel, dan herschrijft `OPS_XER_CELLS_WRITE` dat blok zelf (alleen als het bij de
  gepinde set hoorde, en alleen krimp) en print per cel `ratchet-schuld ONTSCHULD: …`; zet er met de
  hand een `HERPIN <datum>`-regel bij die die cel noemt, en commit het blok samen met de cellen.
De 14 staan met hun minuten en hun oorzaak (C5 en C6 zonder late kant) in plan XER §9 ("Ratchet-schuld
2026-09-23"); X12 brok 6 maakte ze alle 14 exact, de schuldsectie is sindsdien leeg.

**Corpusgroei** (een entry erbij of eraf, dus een gewijzigd `xer-corpus-manifest.json`): de
dekkingscheck en de cel-poort staan dan rood op het gewijzigde entry-set, en `=1` weigert. Gebruik
`OPS_XER_V2_WRITE=corpus` en daarna `OPS_XER_CELLS_WRITE=corpus`, gevolgd door stap 3–5 hierboven
met `OPS_XER_GATE_PINS=corpus` in plaats van `=write`.
`=corpus` staat alleen de entry-set-/manifestregels toe en alleen als het manifest werkelijk
verschilt van dat van de gepinde baseline; elke nieuwe, verslechterde of onmeetbaar geworden cel en
elke afwijking op een bestaande entry blijft blokkeren (ook een `groter`-cel). De corpusloze vangrail pint het manifest en
de orakelselectie zelf ook (`EXPECTED.manifestRawSha256` e.a.); die pinnen bijwerken is bij
corpusgroei een bewuste reviewstap en valt buiten `OPS_XER_GATE_PINS`. Zijn die manifestpinnen al
bijgewerkt (bijvoorbeeld omdat ze met een merge meekwamen), dan weigert `OPS_XER_GATE_PINS=corpus`
("vereist een gewijzigd corpusmanifest") en is `=write` de juiste modus voor de tellers.

Een manifestwijziging raakt naast de drie schrijfmodi nog vijf handmatige, bewust te reviewen pinplekken
(gemeten bij de populatiewijziging van 2026-09-23): (1) `tests/planning/xer-fidelity-baseline.json` —
de orakel-doelbaseline, opnieuw gemeten met `OPS_XER_FIDELITY_REPORT=baseline bash tests/planning/run.sh
check-xer-fidelity.ts` (de JSON tussen de kopregels, byte-exact); (2) de ankers C5–C8b in
`check-xer-fidelity.ts`; (3) `EXPECTED_BASELINE_KEYS`/`EXPECTED_MEASURABLE`/de twee raw-hashes en 1h/1i in
`check-xer-fidelity-baseline-schema.ts`; (4) `tests/planning/xer-task-replay-public-pin.json`
(`selectedEntries`, `projects`, `tasks`, de kandidaat-aggregaten, gemeten met `check-xer-task-replay.ts`
mét corpus); (5) in `EXPECTED` van de corpusloze vangrail de manifest-/selectiepinnen
(`manifestRawSha256`, `baselineRawSha256`, de projectie- en selectiedigests, `included`, `excluded`,
`oracleByteUnique`, `selected`, `tasksWithAnyMeasuredAxis`, `roles`) — de vangrail noemt de verwachte
waarden zelf in zijn foutregel. `xer-schedoptions-blast-radius.json` telt zijn fidelity sinds 2026-09-23
alleen op manifest-orakels (zie stap 5); een rolwissel die een orakel zonder SCHEDOPTIONS oplevert, maakt
daar de struikeldraad "0 meetbaar" rood — dat vraagt een meetlat, geen herpin.

Tweede toepassing (2026-09-23, DCP-03 Baseline naar `reader-only`, bevestigd door de eigenaar op 2026-09-23, overdracht §1a): dezelfde route, met
twee aanvullingen. `OPS_XER_GATE_PINS=corpus` werkte hier (het manifest verschilde nog van de v2-pin). In
`check-xer-corpus.ts` staat C1 `oracleOk` (het aantal orakelentries), en in
`xer-schedoptions-blast-radius.json` beweegt `expectedFinishVariant.fidelity` mee (die telt op
manifest-orakels): neem die rijen over uit `OPS_XER_SCHEDOPTIONS_REPORT=baseline`. Let ook op mutant M24
in de corpusloze vangrail: die flipt het eerste teken van de manifesthash en moet een ander teken kiezen
als de hash zelf al met `0` begint.

**Uitsluiting per project of taak** (mechanisme 2026-09-23, `tests/planning/xerManifestExclusions.ts`).
Een orakelentry kan bij eigenaarsbesluit een deel van zichzelf uit de meetlat halen, zonder het hele bestand
een andere rol te geven:

```json
"decision": "JJJJ-MM-DD eigenaarsbesluit: <vrije tekst>",
"excludeProjects": [{ "projId": "2665", "reason": "…" }],
"excludeTasks": [{ "projId": "4408", "taskCode": "EC1430", "reason": "…" }]
```

Regels: alleen op een `role: "oracle"`/`included: true`-entry. `decision` heeft EXACT de vorm
`JJJJ-MM-DD eigenaarsbesluit: <vrije tekst>` (een bestaande datum, niet in de toekomst; "geen
eigenaarsbesluit" of een vrije plaatsing van het woord glipt dus niet door). Komt één regel uit een LATER
besluit, dan draagt die regel een eigen `decision` in dezelfde vorm (niet vóór de entrydatum); de entry noemt
dan het vroegste besluit en de latere chronologisch in de tekst, en de HERPIN-regel volgt de datum van de
regel (HarbourPointe: entry 2026-09-23 vraag 8, EC1420 2026-09-24 vraag 13). Anders weigert de lezer de hele
entry, net als bij een lege lijst, een onbekende sleutel, een reden korter dan 10 tekens, een `projId`/`taskId`
als getal (schrijf `"12345"`), een dubbele regel of een taak onder een al uitgesloten project. Een taak noem
je met precies één van `taskId` of `taskCode`; dezelfde taak via `taskId` én `taskCode` is een dubbel-fout,
en een uitsluiting die geen orakeltaak raakt of een dubbelzinnige taakcode is een fout, nooit een stille
no-op. De solve draait ongewijzigd over het hele bestand (uitgesloten taken blijven invoer voor hun
opvolgers). **Wat filtert wel/niet:** WEL de zes assen, de cellen, drivingPath, de nuldoelregels, de
X1-doelbaseline (`buildXerTargetBaseline`) en de task-replay; NIET de schemavingerafdruk (dedup), de ruwe
corpusdekking (C3/C4/C4a), de X12-probes op `solvedProjects` en `expectedFinishVariant` in
`xer-schedoptions-blast-radius.json` (telt op manifest-orakels, hele bestand). X12 print altijd een regel
`INFO X12 manifestuitsluiting …: uitgesloten: N taken in K projecten — <label>: <project/taak> (<n> taken) —
<reden> [<datum>]; buiten de telling: … zesassige afwijkingen, … drivingPath-cellen`, ook bij nul, en
`measure:profiles` neemt het aantal over in zijn tellingenkolom.

De lijst is gepind zoals de schuldset: een gegenereerd blok `manifest-uitsluitingspin` met
`EXPECTED_EXCLUSIONS_SHA256` in `check-fidelity-cells-gate.ts` (corpusloos: lijst = digest, blok = lijst, geen
cel en geen v2-project op een uitgesloten project/taak-id). Een uitsluiting wijzigen is een
manifestwijziging, dus de corpusgroei-route hierboven: in één run
`OPS_XER_V2_WRITE=corpus OPS_XER_CELLS_WRITE=corpus bash tests/planning/run.sh check-xer-product-fidelity-x12.ts`.
Alleen voor entries waarvan de opgeloste IDENTITEITSSET (uitgesloten projecten en taken) verschilt van het
gepinde blok zijn de weggevallen cellen ("cel valt weg door een nieuwe manifestuitsluiting"), de
drivingPath-orakelhash en de dekkingsverschuiving `fileset` in plaats van `hard` — en de dekking alleen als
de v2-pin exact gelijk is aan de meting met de GEPINDE uitsluiting (dus precies de delta van nu ∖ was en
was ∖ nu; elke andere verschuiving blijft `hard`). Alleen een andere reden of datum verandert de digest
(herpin van het blok) maar niet de identiteitsset, en maakt dus niets `fileset`. De `CELLDELTA`-regel en de
herpin-OK-regel noemen het aantal door uitsluiting weggevallen cellen (`uitgesloten=N`). De cel-herpin
herschrijft het blok zelf (alleen via `=corpus`, en alleen vanaf een ongeschonden blok) en print per
uitsluiting de regel `HERPIN <herpindatum> uitsluiting (besluit <besluitdatum>): <label> — <reden>`,
chronologisch op besluitdatum; de corpusloze cellenpoort eist per uitsluiting het deel vanaf "uitsluiting"
letterlijk tussen de schuldpin en het blok (de herpindatum schrijft de herpin, hij hoort niet bij het record). **Verborgen aantallen:** per bestand met een uitsluiting en daarbinnen PER
UITGESLOTEN TAAK (`proj_id/task_id`) staan de zesassige afwijkingen en drivingPath-cellen op die taak als
`excludedHidden` in `xer-product-fidelity-cells.json` (vorm `{ "<sha256>": { "<proj>/<taak>": { "sixAxis": n,
"drivingPath": m } } }`; taken met 0/0 staan er niet in, een bestand zonder verborgen afwijking heeft `{}`).
Elk getal is een NIET-STIJGENDE pin per taak (stijging = `hard`, daling = herpinnen via de schrijfmodi), zodat
een motorregressie op een uitgesloten taak niet onzichtbaar wordt; de per-taakpin telt mee in
`cellMinutesDigest` en dus in `cellMinutesSha256` van de v2-envelop (met de hand ophogen valt op). Bij een
gewijzigde identiteitsset geldt per taak, apart voor de zes assen samen en drivingPath: al uitgesloten ⇒ ≤ eigen
pin; **nieuw uitgesloten** ⇒ ≤ de cellen die de gepinde baseline op die taak had (`excludedCells`); **weer
meegeteld** ⇒ de teruggekeerde cellen ≤ de eigen pin, waarna die pin vervalt. Binnen die grenzen `fileset`
(herpin via `=corpus`), elk surplus `hard`. Per taak en niet per bestand, omdat een bestandstotaal speelruimte
gaf: een weer meegetelde taak zonder afwijking maakte haar deel vrij voor een regressie op een andere, nog
uitgesloten taak (her-check 2026-09-24, M1). Aanleiding: critreview C14-landing en Fable-critreview PR #169
bevinding 1 (2026-09-24); mutatiebewijs: +1 dag ff op OZB-project 9032 plus `excludeProjects` 9032 blijft hard
rood en `=corpus` weigert. De overgang van het bestandstotaal naar de per-taakvorm (2026-09-24) is eenmalig
gemeten: per bestand was de som per taak exact het oude totaal (OZB 38/4 over 14 taken, Hotel 0/19 over 19,
HarbourPointe 34/0 over 9); er is geen leesroute voor de oude vorm. Wat dit níét vangt: een grotere afwijking
in een cel die op een nieuw uitgesloten taak al inexact was (zelfde telling); dat blijft
aan de review van de uitsluiting. Zonder uitsluiting ontbreekt de sectie (bestand byte-gelijk).
Daarna de vijf handmatige pinplekken hierboven (de X1-baseline, C5–C8b,
het baselineschema, de task-replay-pin, `EXPECTED` van de corpusloze vangrail) en `OPS_XER_GATE_PINS=corpus`.
Verboden: het blok of de digest met de hand bijwerken, of een uitsluiting laten kiezen door veldinhoud
(een script dat taken selecteert op hun waarden) — de lijst staat letterlijk in het manifest, per regel met
reden.

**Kant-en-klaar voor de eigenaarsvragen §1d-8, §1d-10 en §1d-12 (Hotel/CR)** (overdracht rekenprofielen). Zeg ja ⇒
deze drie entries in `tests/planning/xer-corpus-manifest.json` krijgen dit blok (datum van het besluit invullen),
gevolgd door de route hierboven:

```json
"crawl-xer/HarbourPointe_AssistedLiving.xer": { …, "decision": "JJJJ-MM-DD eigenaarsbesluit: §1d-8, de 8 taken met verouderde P6-uitvoer uit het orakel",
  "excludeTasks": [
    { "projId": "4408", "taskCode": "EC1430", "reason": "P6-span 696 u < opgeslagen restduur 720 u: uitvoer verouderd t.o.v. de invoer (§1d-8)" },
    { "projId": "4408", "taskCode": "EC1590", "reason": "P6-span 696 u < opgeslagen restduur 720 u (§1d-8)" },
    { "projId": "4408", "taskCode": "EC1680", "reason": "P6-span 840 u < opgeslagen restduur 864 u (§1d-8)" },
    { "projId": "4408", "taskCode": "EC2060", "reason": "P6-span 480 u < opgeslagen restduur 552 u (§1d-8)" },
    { "projId": "4408", "taskCode": "EC2170", "reason": "P6-span 1968 u < opgeslagen restduur 2208 u (§1d-8)" },
    { "projId": "4408", "taskCode": "EC2200", "reason": "P6-span 1944 u < opgeslagen restduur 2184 u (§1d-8)" },
    { "projId": "4408", "taskCode": "EC2380", "reason": "P6-span 96 u < opgeslagen restduur 144 u (§1d-8)" },
    { "projId": "4408", "taskCode": "EC2410", "reason": "P6-span 720 u < opgeslagen restduur 920 u (§1d-8)" }
  ] },
"crawl-xer/eh_P6Workshops/OZB-Start-09Dec24.xer": { …, "decision": "JJJJ-MM-DD eigenaarsbesluit: §1d-10, project 9033 is door P6 genivelleerd",
  "excludeProjects": [{ "projId": "9033", "reason": "door P6 resource-genivelleerd (PM-1, vooruit en achteruit); nivellering is geen CPM-conventie (§1d-10)" }] },
"crawl-xer/Hotel_Construction_TEC.xer": { …, "decision": "JJJJ-MM-DD eigenaarsbesluit: project CR (2665) niet door P6 doorgerekend",
  "excludeProjects": [{ "projId": "2665", "reason": "project CR niet door P6 doorgerekend (xer-corpus-p6computed.json: p6Computed false)" }] }
```

Proef op 2026-09-23 (niet gecommit, mechanismebranch `claude/x12-manifest-uitsluiting-taak-project`): met
precies deze drie blokken gaat X12 van 192 naar 121 zesassige afwijkingen (OZB 9033 −38 op 14 taken,
HarbourPointe −33 op de 8 taken; Hotel/CR −0, het had er geen) en drivingPath van 169 naar 146 (Hotel/CR
−19, OZB 9033 −4); de cel-poort meldt alleen `fileset`-regels en de nuldoelregels, en
`OPS_XER_V2_WRITE=corpus OPS_XER_CELLS_WRITE=corpus` herpint in één run (uitsluitingspin mee). Geen cel
werd daarbij slechter of groter. Van de 81 HarbourPointe-cellen die het onderzoek aan de verouderde uitvoer
toeschreef, zitten er 48 op andere taken dan de 8; die blijven meetellen.

**Toegepast 2026-09-23** (eigenaarsbesluiten vraag 8 "ja", vraag 10 "uitsluiten", vraag 12 "ja, uitsluiten";
overdracht §1a): de drie blokken staan in het manifest met `decision: "2026-09-23 eigenaarsbesluit: …"`. Vanaf
X12 175 (na brok 8/9): 175 → 104 (OZB −38, HarbourPointe −33, Hotel/CR −0), drivingPath 168 → 145 (Hotel/CR
−19, OZB −4); `excludedHidden` 71 zesassig / 23 drivingPath. Volgorde: eerst de handmatige manifesthashpinnen, dus
daarna weigerde `OPS_XER_GATE_PINS=corpus` ("vereist een gewijzigd corpusmanifest") en was `=write` de modus
voor de tellers en payloadhashes; met de hand: X1-doelbaseline, C6/C8/C8b, het baselineschema (manifest-
en baselinehash, meetbaar), de task-replay-pin (alleen `unchanged` −22 per as) en in `EXPECTED` van de
vangrail `manifestRawSha256`, `baselineRawSha256`, `selectedContractSha256` en `tasksWithAnyMeasuredAxis`
(5.901 → 5.879, want die moet gelijk zijn aan replay `overall.unchanged`). Dit zijn eigenaarsbesluiten, geen regel.

Een ontbrekend cellenbestand maak je alleen bewust aan met `OPS_XER_CELLS_WRITE=init`; `=1` weigert
dan met uitleg, `init` weigert over een bestaand bestand, en `init` weigert ook zolang er een
v2-baseline bij hetzelfde corpusmanifest bestaat — `init` is alleen voor een echt nieuw corpus. Een
weggegooid cellenbestand zet je terug uit versiebeheer.

**Verboden omwegen.** Alle drie de schrijfmodi (`OPS_XER_V2_WRITE`, `OPS_XER_CELLS_WRITE`,
`OPS_XER_GATE_PINS`) schrijven alleen omlaag; `OPS_XER_GATE_PINS=write` weigert zodra een
afwijkingenteller stijgt of de dekking wijzigt, en bij een gewijzigd manifest alleen via `=corpus`.
Maak een baseline daarom nooit langs ze heen:

- geen omleiding `OPS_XER_FIDELITY_REPORT=baseline … > tests/planning/xer-product-fidelity-baseline-v2.json`.
  De rapportmodus print een kopregel `RAPPORT — niet als baseline gebruiken` vóór de JSON (een
  omgeleid bestand is dus ongeldig en de strikte v2-lezer weigert het) en weigert rechtstreeks naar
  het baselinebestand te schrijven;
- geen cellenbestand weggooien om het met `init` opnieuw te maken;
- `EXPECTED` in `check-xer-corpusless-fidelity-gate.ts` niet met de hand ophogen;
- nooit `ratchetDebt` of een grootte (`minutes`) in het cellenbestand met de hand bewerken, en nooit
  `cellMinutesSha256` of het schuldpin-blok met de hand bijwerken om zo'n bewerking te dekken;
- `OPS_XER_CELLS_DEBT_INIT` bestond eenmalig op 2026-09-23 (de overgang die de 14 schuldcellen
  vastlegde) en is daarna verwijderd; de X12-check weigert de vlag, en er komt geen opvolger;
- geen `OPS_XER_CELLS_V1_UPGRADE=1` meer na het landen van `claude/x12-grootte-ratchet` (en nooit de
  v1-kant van een cellenbestand nemen bij een merge).

## P6-doorgerekend-rapportage (corpusgebonden, niet in `verify`)

- `xer-p6-computed.ts` — `node scripts/run-ts.mjs scripts/xer-p6-computed.ts [--check]` met
  `OPS_XER_CORPUS`. Meet per manifest-entry de drie kenmerken (SCHEDOPTIONS-rij, `rem_late_start_date`
  gevuld op open taken, `driving_path_flag` ergens Y) op de ruwe tabellen en schrijft
  `tests/planning/xer-corpus-p6computed.json`. Het oordeel is per PROJECT (`projects[proj_id]:
  { p6Computed: true|false|"unknown", schedOptions, remLateStartFilled, drivingPathFlagY }`; "unknown"
  = geen open taken); de X12-splitsing telt per (bestand, project), en projecten zonder sidecar-regel
  tellen apart als "niet in sidecar". Het bestandsveld `p6Computed` is alleen een samenvatting: de
  gemeenschappelijke waarde, of `"mixed"` als projecten verschillen. Het eigenaarsbesluit van 2026-09-23
  ("alleen die P6-bestanden") classificeerde de toenmalige 93 entries met deze meting als onderbouwing:
  `oracle` waar minstens één project `true` was, anders `reader-only`. De tweede toepassing (DCP-03
  Baseline, zie hierboven) maakte het kenmerkencriterium noodzakelijk maar niet voldoende: bewijs dat een
  generator(script) de kenmerken zelf schrijft sluit uit; de meting noteert zulke vondsten informatief
  als `generatorEvidence` (XER-schrijvende `.py`-bestanden naast het bestand of een byte-identieke kopie;
  stuurt de populatie niet, de uitsluiting is een rolwissel in het manifest). Dat is een eenmalig besluit, geen
  vaste regel: een nieuwe entry of een rolwissel vraagt opnieuw een eigenaarsbesluit (zoals de
  manifest-policy zegt: veldinhoud kiest nooit zelf de populatie). `measure:profiles` draait in het
  P6-deel `--check` mee en print de exitcode, zonder het oordeel te veranderen. Dat
  bestand is de enige bron voor de splitsing "P6-doorgerekend / niet / onbekend" in de X12-uitvoer en
  in `measure:profiles`; het stuurt de populatie nooit. `--check` faalt (exit 1) als het bestand niet
  met de meting overeenkomt. Het staat bewust naast en niet ín `xer-corpus-manifest.json`: de
  manifest-SHA-256 is gepind in de v2- en cel-baselines. Het leest twee bak-2-kolommen, maar alleen
  hier in `scripts/`; in `src/` blijft dat verboden (`check-xer-field-whitelist.ts`).

## README-beelden

`npm run gen:readme-screenshots` → `generate-readme-screenshots.mjs` maakt de acht PNG-beelden in
`docs/images/readme/` met één Chromium-browser en opeenvolgende browsercontexten (Engels, licht thema,
1600×900). `-- --demo` maakt ook `demo.gif` en `demo.mp4`; `-- --demo-only` alleen die twee.
`-- --only critical-path,ai-tab` kiest beelden. Met `-- --url http://100.86.248.78:3221/` gebruikt het script een
apart gestarte Vite-dienst; zonder `--url` start en stopt het zelf Vite op een vrije browsertestpoort.
Zet `TMPDIR` op een map onder `~/tmp` voor video-opnamen en draai met `nice -n 19` op de gedeelde server.
PNG's boven 150 KiB worden met ffmpeg verkleind; de demo gebruikt 8 beelden per seconde en 80 kleuren.

## Browsertests

`npm run test:browser` (en dus `npm test` en `npm run verify`) loopt via deze twee; zie
`tests/browser/README.md` voor de suite zelf.

| script | aangeroepen door | doet |
|---|---|---|
| `run-browser-tests.mjs` | `npm run test:browser`; unit-test `tests/dev-server/browser-runner.test.mjs` | reserveert voor deze worktree een poort in de browsertestbaan (`allocateNamedPort(root, 'browser')`), controleert dat de Playwright-headless-shell start (anders een melding met het installatiecommando) en start `playwright test` met `OPS_BROWSER_TEST_PORT` en `OPS_DEV_INSTANCE`; extra argumenten gaan door naar Playwright; `--duration-shard=k/n` (zo draait CI) wordt een `--test-list` met de specs van die shard uit `browser-shards.mjs` |
| `browser-shards.mjs` | `run-browser-tests.mjs` (`--duration-shard`); unit-test `tests/dev-server/browser-shards.test.mjs` | verdeelt de browserspecs op gemeten duur (`tests/browser/spec-durations.json`, langste eerst naar de lichtste shard) over de CI-shards; elke spec in precies één shard, ook zonder meting; `node scripts/browser-shards.mjs 4` toont de indeling, `--update "<bron>" <joblogs>` ververst de duren uit de CI-logs van een groene run |
| `browser-test-server.mjs` | `webServer.command` in `playwright.config.ts`; `tests/dev-server/integration.sh` | leest `OPS_BROWSER_TEST_PORT` (moet in de browserbaan liggen), claimt het guard-slot voor die poort en start Vite op `127.0.0.1` (Playwright pollt bewust IPv4); geeft het slot bij afsluiten weer vrij |

## Nulmeting grote planningen

`npm run measure:large-plans` → `measure-large-plans.mjs`, met `measure-large-plans-data.ts` (via
`run-ts.mjs`) voor de datasets. Meet de prestaties bij 1.000, 5.000 en 10.000 activiteiten (#405 deel 2.4):
openen, F5, nivelleren, autosave-tick, herstel, opslaan en de tijd per Gantt-tekening bij scrollen en zoomen.
De datasets komen uit `generateBenchmarkProject` (vaste seed). De browsermeting draait op een tijdelijke
productiebuild met `VITE_OPS_BENCH_BRIDGE=1`, geserveerd op `127.0.0.1` met een vrije poort, in headless
Playwright-Chromium; elke herhaling krijgt een verse browsercontext. Het script legt commit, hardware, OS,
Node- en Chromiumversie vast en schrijft één JSON-bestand (standaard
`build/measure-large-plans/<datum>-<commit>.json`) plus een Markdown-tabel op stdout. Vlaggen:
`--sizes 1000,5000,10000`, `--repeats 3`, `--out PAD`, `--dist BESTAANDE-BUILD`, `--headed`,
`--skip fase,…` (`interaction`, `f5`, `level`, `autosave`, `recovery`, `save`; zonder `level` is er geen
wijziging, dus dan mislukken autosave en herstel), `--step-timeout-s 900`. Exit 1 als een fase mislukt of een
time-out geeft. Bij scrollen en zoomen telt per wielstap de tijd van de wielgebeurtenis tot het einde van de
eerste Gantt-tekening die begint nadat dát wiel de viewport (zoom, scrollX, scrollY) in de store veranderde; een
eerdere, nog lopende tekening telt niet mee. Het wiel komt om beurten op acht fasen van het frame
(een rAF plus 0/8 tot 7/8 frame). De JSON geeft daarnaast wiel → nieuwe viewport (`wheelToViewportMedianMs`),
de mediaan per kwart frame (`frameMedianPhaseQ1Ms`…`Q4Ms`) en per stap de fase en de tijden (`wheelSteps`). Het script stelt
geen doelen of drempels. De nulmeting staat in `docs/superpowers/evidence/nulmeting-grote-planningen.md`.

Met `--format ifc|ifcx`, `--model none|MB` en `--flags ifcForeignContent,ifcx` gebruikt de proef
schrijfbare Chromium-bestanden. Een lege lijst laat beide schakelaars uit. De proef wijzigt een taaknaam
vóór Ctrl+S, een tick van Automatisch opslaan, Opslaan als en crashherstel. Na elke bestandsschrijf opent
dezelfde productbuild de opgeslagen bytes of download in een verse browsercontext. Buiten de timer toetst
de proef het aantal taken en de nieuwe naam op dezelfde taak-ID. Bij een ingebed IFC-model telt hij de wanden en vloeren.
Bij IFCX opent hij eerst het bijbehorende modelbestand en controleert hij of de planning die bron op
naam en SHA-256 terugvindt. Crashherstel telt zodra de laatste bewerking in de herstelde planning staat.

De handmatige workflow `perf-804-voor-na.yml` bouwt de historische en de huidige productrevisie met hun
eigen lockfile. Op dezelfde runner wisselt hij de scenario’s per herhaling af. Het artefact bevat de
ruwe waarnemingen in `meting.json` en de medianen, spreiding, verhoudingen en fouten in `tabel.md`.
Scenario F meet eerst het losse IFCX-model en daarna de IFCX-planning, beide vanaf de bestandskeuze
tot de eerste voltooide Gantt-tekening na het laden. De tabel toont beide deeltijden. Voor F/E20
deelt hij de mediaan van de som per herhaling door de mediaan voor het IFC-bestand met ingebed model.

## Handmatige hulpmiddelen (geen aanroeper)

Deze zes worden door geen npm-script, workflow, ander script of test aangeroepen; ze zijn alleen met
de hand te draaien (en worden genoemd in bewijsdocumenten onder `docs/superpowers/evidence/`, of in
het geval van `ops-test-client.mjs` nergens). Daarmee wijken ze af van de regel bovenaan.

| script | draaien | doet |
|---|---|---|
| `bench-task-grid.mjs` | `node scripts/bench-task-grid.mjs [--out PAD] [--compare VORIG.json]` | bundelt `tests/planning/taskGridPerformanceHarness.ts` met esbuild, draait de taakraster-benchmark op de synthetische fixture en schrijft een JSON-rapport (standaard `task-grid-benchmark.json` in de huidige map) met medianen, budgetoordelen en, met `--compare`, een vlag bij meer dan 25% regressie. De blokkerende variant is `tests/planning/check-task-grid-performance.ts` |
| `bench-task-grid-product.mjs` | `node scripts/bench-task-grid-product.mjs --url URL --fixture PAD [--label NAAM] [--revision HASH] [--warmups 2] [--runs 9] [--tasks 10000] [--out PAD]` | productmeting van de klik op de linttab **Tabel** in een draaiende dev-build (hij heeft `window.__OPS__` nodig): serveert de IFC-fixture lokaal, start headless `/usr/bin/google-chrome` (hard pad) via CDP en rapporteert medianen als JSON. Zie `docs/superpowers/evidence/tabel-overhaul-performance.md` |
| `verify-task-grid-spreadsheet.mjs` | `node scripts/verify-task-grid-spreadsheet.mjs <absoluut-soffice-pad>` | klembordcontract van het taakraster tegen een echte spreadsheet: bouwt TSV met de productie-serializer, laat LibreOffice Calc die naar XLSX en terug converteren en controleert met de productieparser dat alle cellen (incl. OPS-EXT/1-suffix) exact terugkomen. Vereist LibreOffice |
| `ifc-schema-table.py` | `source <venv met ifcopenshell>/bin/activate; python -I scripts/ifc-schema-table.py > tests/planning/ifcSchemaTable.ts` | leidt de attribuut- en enumtabellen per IFC-schema (IFC4X3_ADD2, IFC4X3, IFC4) af voor de poort `tests/planning/check-ifc-schema.ts`. CI draait geen Python: draai het met de hand opnieuw na een nieuwe writer-entiteit (zie `docs/ifc-round-trip.md`) |
| `measure-report-paper.mjs` | `node scripts/measure-report-paper.mjs --url URL [--out PAD]` | snelheid van het Rapport-tabblad (#817) in een draaiende dev-build (hij heeft `window.__OPS__` nodig): maakt zo nodig het plan van 5000 taken met `measure-large-plans-data.ts` in `qa/report-paper/`, loopt in headless Chromium één vaste route (sprongen, zoom, kolom erbij en weg, A2 ↔ A3, Speling) en meet per handeling van het klik-event tot het eerste frame met het nieuwe papier; JSON naar `qa/report-paper/snelheid-<commit>.json`. Methode en uitkomst: `docs/superpowers/specs/2026-11-07-rapport-tabblad-bevindingen.md` |
| `ops-test-client.mjs` | `node scripts/ops-test-client.mjs <ops-test-map> '<json-opdracht met id>'` | stuurt één opdracht naar het dev-only Tauri-testkanaal van `src/utils/devBridge.ts` (`<appDataDir>/ops-test/cmd.json`, atomair geschreven) en wacht maximaal 15 s op een `res.json` met hetzelfde id; exit 0 bij `ok: true`. Werkt alleen tegen een draaiende `npm run tauri:dev` |

## Platformbouw (OpenAEC-app op Frappe)

De OpenAEC-app serveert de tool als statische bestanden onder een subpad van de site (issue #307).
Daarvoor is er een aparte bouw:

```bash
npm run build:platform -- --base /assets/openaec/planner/
```

| script | npm-script | doet |
|---|---|---|
| `build-platform.mjs` | `npm run build:platform` | eist `--base /pad/` (begint en eindigt met `/`) of `--base ./` (relatief, #818); anders exit 2 met een voorbeeld, draait `tsc` zoals `npm run build`, en bouwt dan `vite build --mode platform --base <pad>`. De modus `platform` leest `.env.platform` (bouwvlag `VITE_OPS_PLATFORM=1`, zie `src/utils/buildFlags.ts`: geen demo-start, geen extensies, geen AI-modus), zet `build.manifest` aan en schrijft naar `dist-platform/` (met `dist-platform/.vite/manifest.json`). Daarna schrijft `export-mcp-tools.ts` de tooldefinities voor de assistent van de site naar `dist-platform/mcp-tools.json`. `OPS_DEV_INSTANCE` wordt gewist, zodat geen dev-slug in de bundel komt. De gewone `npm run build` blijft ongewijzigd |

Getest door `tests/browser/platform-build.spec.ts` (draait in `npm run test:browser`): die bouwt één
keer met `--base /tools/planner/` en laadt de app vanaf dat subpad.
Let op in Git Bash op Windows: die zet een argument als `/pad/` om naar een Windows-pad; gebruik daar
`MSYS_NO_PATHCONV=1`.

## Headless kern (`@openaec/open-planner-core`)

| script | npm-script | doet |
|---|---|---|
| `build-core.mjs` | `npm run build:core` | bundelt `src/core/index.ts` met esbuild tot één ESM-bestand voor Node 22 in `dist-core/` (of `--out <map>`), met typedeclaraties (`ts.transpileDeclaration`, alleen `index.d.ts` en `api.d.ts`, die niet naar interne modules mogen wijzen), een gegenereerde `package.json` (versie en licentie uit de root), de eigen licentieteksten en `THIRD-PARTY-NOTICES.md` (per meegebundeld pakket uit de metafile: naam, versie en volledige licentietekst; zonder licentiebestand faalt de bouw). Faalt als React, Tauri, `src/state/appStore.ts`, UI-componenten of de i18n-UI-config in de bundel komen. Publiceert niets. Zie `docs/headless-kern.md` |
| `build-mcpb.mjs` | `npm run build:mcpb` | bouwt de Claude Desktop-bundel uit `integrations/claude-desktop/` in `dist-mcpb/` (of `--out <map>`): het schakelstuk (`src/main.ts` + `src/proxy.ts` en de modules ernaast) met esbuild tot één geminificeerd ESM-bestand voor Node 18 (`bundle/server/index.mjs`), de headless server via `build-mcp-server.mjs` (`bundle/server/headless.mjs`, ongewijzigd), het manifest, het app-icoon (`src-tauri/icons/512x512.png`), `LICENSE`, `LICENSE.GPL` en `THIRD-PARTY-NOTICES.md` (via `lib/third-party-notices.mjs`, dezelfde helper als `build-core.mjs`), en zipt dat met de ZIP-schrijver van de app tot `open-planner-studio-<versie>.mcpb`. Faalt als de manifestversie of -licentie afwijkt van `package.json`, als de headless bouw faalt, of als app-code (`src/`, behalve `discoveryContract.ts`) in het schakelstuk komt. Test: `tests/mcp/cases-mcpb.ts`; schemacontrole met `mcpb validate` in `.github/workflows/mcpb.yml`. Zie `docs/mcp-verificatie.md` |

## Release en publicatie

| script | aangeroepen door | doet |
|---|---|---|
| `bump-version.js` | `npm run bump [JJJJ.W.N]` | zonder argument: ISO-weekjaar/week van vandaag + hoogste volgnummer uit actuele origin-tags (`git ls-remote --tags origin 'v*'`) en de huidige versie plus 1 (of `.0` als beide ontbreken in die week). Ontbrekende/onbereikbare origin stopt zonder schrijven; geen lokale terugval; expliciet: schema en downgrade bewaken. Synct app, npm-lockfile, Cargo + eigen lockpakket, beide headless-pakketten, OpenAPI-documentversie, Snap en het manifest van de Claude Desktop-bundel. Kernbouw erft de appversie. `OPS_BUMP_DATE=JJJJ-MM-DD` of functieargumenten voor datum/tags in tests; `--check JJJJ.W.N` controleert alle velden tegen de releasetag zonder schrijven. Tests: `tests/dev-server/bump-version.test.mjs` (onderdeel van `npm test`). |
| `release-ci-check.mjs` | `.github/workflows/release.yml` (gate), het releasescript en de skill `browsertests-repareren` | leest met `gh api` of de `ci.yml`-pushrun op precies deze commit groen is en of de laatste browserrun op main sinds de laatste vrijdag 22:00 Nederlandse tijd groen is, op een voorouder of deze commit zelf. Poging 1 en de huidige conclusie moeten groen zijn; een run met overgeslagen browserjobs is geen browserrun. Met `--browser` alleen die browsercontrole, voor de release-skill en de reparatie. De laatste regel noemt de beoordeelde run (`BROWSERRUN=<id>`). Elke stop geeft `::error::` en exit 1, ook een fout of lege uitvoer van `gh` |
| `release/start.sh` | de [maandagjob](../.claude/skills/release/scheduled-job.md) op aia09-mp50 | start het releasescript vanaf de opgehaalde `origin/main` in een losse werkplek en bewaart per poging het log en de exitcode. Kies expliciet `--uitbrengen`, `--droog` of `--vrijgeven` voor herstel van de [mergepauze](../.claude/skills/release/referentie.md#mergepauze). |
| `release/run.mjs` | `release/start.sh` | de vaste stappen van de wekelijkse release in vaste volgorde, alleen met de bestaande hulpmiddelen: browsercontrole, de vorige tag afronden, kandidaat, bump, teksten via één `claude -p`-tekstagent, PR, cijfers, squashmerge, poorten, tag, uitlevering, wiki en website. Herstartbaar: elke stap kijkt eerst op GitHub of hij al af is. De laatste regel is `RELEASE-KLAAR`, `RELEASE-STOP <code>: <reden>` (exit 2), `RELEASE-TAAK <code>` (exit 3) of, met `--droog`, `RELEASE-DROOG <stap>`. Tests: `tests/dev-server/release-run.test.mjs` |
| `release-notes.mjs` | `.github/workflows/release.yml` (twee plekken) | `docs/release-notes/v<versie>.md` → `--format=body` voor de GitHub-releasepagina, `--format=notes` (platte tekst) voor het `notes`-veld in `latest.json` |
| `release-highlights.mjs` | `npm run verify:release-highlights` en `.github/workflows/release.yml` (met de tagversie) | start de getypeerde releasehighlight-verifier: eist één volledig versieblok met alle 29 UI-locales (blokken van vóór 2026.10.0: de 14 oorspronkelijke), één primary en vier secondary-kaarten zonder gidslink, veilige pictogrammen en reproduceerbare Git-cijfers; docs, vertalingen, lock-, gegenereerde en vendorbestanden tellen niet mee |
| `verify-release-highlights.ts` | `release-highlights.mjs` hierboven (via `run-ts.mjs`; argumenten gaan door) | de eigenlijke verifier: valideert de catalogus in `src/services/updater/releaseHighlights.ts` voor de versie (argument, anders `package.json`) en vergelijkt de bewaarde cijfers (dagen, commits, toegevoegde coderegels) met `git` tussen de vorige stabiele tag en de huidige tag of `HEAD` |
| `build-release-highlights-json.ts` | `npm run gen:release-highlights-json` (schrijven) en `npm run verify:release-highlights-json` (poort, in de `verify`-keten); tijdens een release stap 4a van de `release`-skill | genereert `public/release-highlights.json` uit `src/services/updater/releaseHighlights.ts` — de webbuild serveert dat als `https://open-planner-studio.open-aec.com/release-highlights.json` voor de releasetijdlijn op open-aec.com; `--check` faalt (exit 1) zodra het bestand achterloopt op de catalogus (`generated` telt niet mee) |
| `verify-package-docs.mjs` | `.github/workflows/snap.yml`, direct na de Snap-build | leest de executable uit de zojuist gebouwde Snap en eist dat het manifest plus de aanwezige Help-artikelen (en per taal `index.json`) uit elke taalmap onder `public/docs/` als Tauri-assets zijn ingesloten, vóór upload of Store-publicatie |
| `publish-wiki.mjs` | `npm run publish:wiki` | genereert de GitHub-wiki uit `public/docs/en`, `docs/wiki/*` en de changelog. De wiki is een build-artefact — nooit met de hand bewerken |
| `check-wiki-links.ts` | `node scripts/run-ts.mjs scripts/check-wiki-links.ts [map]` | controleert de gegenereerde wiki (standaard `.wiki-build`), slaat codevoorbeelden over en faalt bij echte dode links; publiceert niets |
| `download-stats.mjs` | `npm run stats:downloads` en `.github/workflows/download-stats.yml` (elke 2 uur + op verzoek) | downloadcijfers per besturingssysteem uit de `download_count` per release-asset van de GitHub Releases-API — tekst, markdown of JSON. Let op: Linux is install+update samen (de updater haalt hetzelfde `.deb`/`.rpm`/`.AppImage` op), de Snap Store zit er niet in, `.sig`-bestanden tellen niet mee. Het veld `downloads` is het totaal dat de README-badge toont (shields dynamic JSON op de stats-branch). Unit-test: `tests/dev-server/download-stats.test.mjs` |
| `windows-sign.ps1` | `.github/workflows/release.yml` (build-windows) en `.github/workflows/windows-sign-check.yml` | Authenticode met Azure Artifact Signing. `-Setup`: haalt de Microsoft-signeerclient (NuGet `Microsoft.ArtifactSigning.Client`, vaste versie, SHA512 gecontroleerd) en schrijft een Tauri-config-override met `bundle.windows.signCommand`; `<bestand>`: tekent één bestand (signtool, SHA256, RFC 3161-tijdstempel). Uitleg: `docs/release-verificatie.md` |
| `check-appimage-im-modules.sh` | `.github/workflows/release.yml` (build-linux-mac, na de build) en `.github/workflows/appimage-im-check.yml`; met de hand: `bash scripts/check-appimage-im-modules.sh <AppImage of AppDir>` | eist dat de AppImage de GTK-invoermodules voor `ibus`, `fcitx` en `fcitx5` meelevert: een regel in de `immodules.cache` waar `GTK_IM_MODULE_FILE` naar wijst, het modulebestand en een werkende link in `usr/lib`. Zonder die modules typt de AppImage geen Vietnamees of CJK (issue #764). Pakt een `.AppImage` uit met `--appimage-extract`; exit 1 noemt elke ontbrekende module |
| `verify-release.mjs` | `.github/workflows/release-verify.yml` (Linux-jobs); met de hand: `node scripts/verify-release.mjs [<tag>] [--dir <map>] [--out <rapport.md>]` | controleert de assets van één release: elke updater-`.sig` (minisign, tegen de pubkey in `tauri.conf.json`), `latest.json` (URL → asset, signature = asset-`.sig`), sha256 tegen de GitHub-`digest`, en informatief de codesign in de macOS-`app.tar.gz`. Markdown-rapport; exit 0 OK, 1 FOUT, 2 crash. Uitleg: `docs/release-verificatie.md`. Unit-test: `tests/dev-server/verify-release.test.mjs` |
| `release-check.ps1` | `.github/workflows/release-verify.yml` (Windows-job, dot-source) | `Record` (zelfde TSV-log als `release-check.sh`) en `Test-Alive`: start een programma en registreert alleen OK als er na de wachttijd echt een proces draait; een mislukte start is FOUT. Test: `tests/dev-server/release-check.test.mjs` (als `pwsh` er is) |
| `release-check.sh` | `.github/workflows/release-verify.yml` | boekhouding per job: `run`/`alive`/`record` leggen een controle vast zonder de job te stoppen; `finish` schrijft de tabel naar de job-samenvatting en faalt alleen bij een FOUT in strenge modus (`RELEASE_VERIFY_STRICT=1`); `valid-tag` keurt een tag als hele waarde. Exit 3 = kapotte infrastructuur (commando weg, exit 126/127, syntaxfout), ook in rapportmodus hard. Test: `tests/dev-server/release-check.test.mjs` |
| `publish-stats-branch.sh` | `.github/workflows/download-stats.yml`, direct na het genereren | schrijft `download-stats.json` als `downloads.json` naar de `stats`-databranch met git-plumbing (`hash-object` → `mktree` → `commit-tree` → gewone push, dus geen checkout en geen force). Vaste leeslocatie: `https://raw.githubusercontent.com/OpenAEC-Foundation/open-planner-studio/stats/downloads.json` — hetzelfde raw-patroon als de extensiecatalogus, CORS-vrij, en een push naar `stats` triggert geen CI of deploy. Regressietest tegen een tijdelijke bare repo: `tests/dev-server/publish-stats-branch.test.mjs` |

## IFCX-controle van buiten (`scripts/ifcx/`, niet in `verify`)

De workflow `ifcx.yml` gebruikt deze scripts; de opzet staat in `docs/ifcx-profiel.md`, *Controle van buiten*.

- `maak-uitvoer.ts <uitmap>` — schrijft elk voorbeeldproject in `public/examples` als IFCX (`writeIfcx` na `readIFC`,
  vaste klok). Uitgang 1 als de schrijver een voorbeeld weigert.
- `kapot.mjs <goed.ifcx> <uitmap>` — maakt `kapot-schema.ifcx`, `kapot-pad.ifcx` en `kapot-waarde.ifcx`, elk met één
  fout.
- `ifc5-controle.mjs <validator|compositie> <map van IFC5-development> <bestand>...` — bundelt `LoadIfcxFile` uit die
  map met esbuild en draait controle 1 of 2. Er hoeft niets in die map geïnstalleerd te zijn.
- `ifcx-project-controle/` — een klein Rust-programma op `crates/ifcx-project` van ifcx-explorer, dat het verwacht in
  `.ifcx-bron/ifcx-explorer` (controle 3). Het schrijft per bestand alleen de foutcodes en de paden uit het eigen
  bestand, geen meldtekst van `ifcx-project`. De workflow kopieert de `Cargo.lock` van ifcx-explorer erin, zodat dezelfde
  versies meedoen.
- `bouw-ifcx-project-controle.mjs` — bouwt dat programma met `cargo build --message-format=json` en zet alleen het
  niveau, de foutcode en de plaats in het eigen programma in de log; de tekst van cargo en de compiler niet.
- `vreemd.ts <bestand of map>...` — eist dat `readIfcx` en `classifyIfcx` elk bestand als vreemd weigeren. Het schrijft
  alleen de bestandsnaam, de uitslag en de foutcode, niets uit het bestand.
- `eis-afgekeurd.sh <reden> <opdracht>...` — slaagt alleen als de opdracht met uitgang 1 eindigt en de reden noemt.

Alle controles geven uitgang 0 als alles goed is, 1 als een bestand is afgekeurd en 2 bij een fout in de opzet.
ifcx-explorer is privé: in de job van controle 3 komt niets uit die repository in de log, in een artefact of in een
cache.

## Proeven en metingen bij het gebouwmodel (`scripts/proef/`, niet in `verify`)

Deze scripts maken de vaste verwachtingen in `tests/planning/fixtures/` voor de IFC-checks, of meten. Ze bundelen elk
alleen de gerichte code met esbuild en draaien die in een eigen Node-proces.

| script | draaien | doet |
|---|---|---|
| `maak-main-pariteit.mjs` | `node scripts/proef/maak-main-pariteit.mjs [--uitvoer <map>]` | draait `tests/planning/ifcPariteitKern.ts` met `src/` van de vaste `BASIS` (`git archive`) en schrijft `tests/planning/fixtures/main-pariteit.json`, waartegen `check-ifc-foreign-pariteit.ts` vergelijkt; `--uitvoer` schrijft ook de bestanden die main per invoer schrijft (de gewone writer en de proefacties *Opslaan* en *Opslaan als*). Opnieuw maken als een invoerbestand verandert of na een bewuste wijziging van lezer of writer op main, met een nieuwe `BASIS` |
| `maak-main-toets-trias.mjs` | `node scripts/proef/maak-main-toets-trias.mjs` | draait `trias` uit `tests/planning/ifcAppRoute.ts` met `src/` van dezelfde `BASIS` en schrijft per bestand de sha256 naar `tests/planning/fixtures/main-toets-trias.json`, voor `check-ifc-foreign-oude-eigen.ts` |
| `maak-main-historiematrix.mjs` | `node scripts/proef/maak-main-historiematrix.mjs` | draait elk geval van `tests/planning/ifcHistoryMatrix.ts` (Opslaan als en heropenen met de flag aan en uit, twee keer) met `src/` van een eigen vaste `BASIS` (`3065ba45b`, niet die van de twee scripts hierboven) en schrijft de lezingen, weigeringen en bewaarde histories naar `tests/planning/fixtures/historie-matrix/main.json`, voor `check-ifc-foreign-historie-matrix.ts` |
| `maak-oude-kop-main.mjs` | `node scripts/proef/maak-oude-kop-main.mjs [basis=origin/main] [uitvoer=tests/planning/fixtures/oude-kop-main.json]` | meet `oldHeaderTable` (`tests/planning/ifcOudeKopVergelijking.ts`) met de code van die commit, voor `check-ifc-foreign-open.ts` |
| `maak-oude-uitvoer.mjs` | `node scripts/proef/maak-oude-uitvoer.mjs [label …]` | schrijft per regel van `JOBS` een voorbeeld met lezer en writer van die tag of commit (`git archive` van `src/` en `public/examples/`, vaste klok, eventueel eerst een kleine wijziging) naar `tests/planning/fixtures/oude-tags/<label>-<voorbeeld>.ifc`; zonder label alle regels. Waarom deze tags: `docs/superpowers/evidence/2026-11-ifc-fase0.md` |
| `meet-merge-heropenen.mjs` | `node scripts/proef/meet-merge-heropenen.mjs [--groot]` | meet de merge en het opnieuw openen op gegenereerde modellen van 5 en 10 MiB (`--groot`: alleen 10 MiB, met een duurwijziging) rond het voorbeeld `showcase-appartementencomplex.ifc` |
| `meet-scanner.mjs` | `node scripts/proef/meet-scanner.mjs [--mb=50] [--browser=chromium,webkit] [--out=meting.json]` | meet scanner, indeling, de doelcontrole, de merge-writer en de sha256 op synthetische bestanden van de gevraagde groottes, in Node en met `--browser` ook in Playwright; de merge-writer meet het alleen in Node. Boven 50 MB alleen met `CI=true`, via de handmatige job in `ifc-foreign.yml`; exit 1 als een gevraagde meting mislukte of een verkeerde uitkomst gaf |

## Overig

- `run-ts.mjs` — de TypeScript-runner waarmee de `.ts`-scripts hierboven draaien (esbuild → Node).
  Alle `node scripts/run-ts.mjs scripts/x.ts`-aanroepen in `package.json` gaan hierlangs.
- `generate-icon.mjs` — roept `generate-approved-icons.py` aan (Python 3 + Pillow). Dat script maakt
  alle app-iconen (desktop, Windows ICO, macOS ICNS, Linux/snap, web, manifest, mobiel) uit het
  goedgekeurde Snap Store-logo in `docs/branding/` en weigert te draaien als de bronhash afwijkt
  (issue #820). Tekent niets meer zelf. `npm run verify:icons` controleert de uitkomst zonder Python.
- `style-tokens.py` — haalt `web/openaec-tokens.css` (OpenAEC-tokens 0.4, `--oa-*` per
  `data-oa-theme`) uit de [OpenAEC-Blueprint](https://github.com/OpenAEC-Foundation/OpenAEC-Blueprint)
  op een release-tag en schrijft het byte-identiek naar `src/styles/openaec-tokens.css`. De tag,
  de commit van die tag en de SHA-256 staan in `src/styles/openaec-tokens.lock.json`. Zonder opties:
  opnieuw schrijven op de vastgezette tag; `--check`: exit 1 als de repo afwijkt (of de tag is
  verplaatst); `--tag <tag>`: andere tag vastzetten; `--latest`: print de nieuwste release-tag.
  Alleen de Python-standaardbibliotheek. De Blueprint is privé: zet een token met leesrecht
  (`GITHUB_TOKEN` of `GH_TOKEN`, bijv. `GH_TOKEN=$(gh auth token)`), anders geeft GitHub 404.
  `globals.css` importeert het bestand en leidt `--theme-*` er per thema uit af (het brugblok).
