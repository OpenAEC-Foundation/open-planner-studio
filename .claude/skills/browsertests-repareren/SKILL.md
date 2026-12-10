---
name: browsertests-repareren
description: Gebruik alleen wanneer de geplande vrijdagjob of de release-skill deze skill start, of bij een expliciete /browsertests-repareren. Repareert een rode browserrun van ci.yml op main, ook een haperende test. Nooit vanzelf bij een rode PR, een andere rode CI-run of onderhoud aan deze skill.
---

# Browsertests repareren — Open Planner Studio

Besluit eigenaar, 2026-10-31: "die draaien we een keer per week, elke vrijdagavond om 10 uur alles wat daaruit
komt moet dan automatisch gefixt worden zodat de release door kan gaan."

`ci.yml` draait de browsersuite elke vrijdag om 22:00 Nederlandse tijd op main. Deze job zoekt die run en
repareert alles wat rood is, zonder de eigenaar. Stel geen vragen. Het doel is een groene browserrun op main.
De laatste browserrun vóór de release (maandag 07:00) is die van zaterdag 22:00; de gate leest die als laatste run.

## Grenzen

- Geen tag, geen release, geen bump en geen andere releasestappen. Kom niet aan de gate in `release.yml`.
- Geen test overslaan, geen check verzwakken, geen retries erbij. `retries` in `playwright.config.ts` blijft 0.
- `gh run rerun --failed` is alleen diagnose. Wordt een test bij opnieuw draaien groen, dan is hij een haperende
  test en is hij nog niet gerepareerd. Dit gaat vóór stap 1 van *CI herstellen* in de release-referentie.
- Geen directe push naar main, geen force-push, geen `git stash`, geen `git reset --hard`.
- Er werkt nooit meer dan één Sol-taak tegelijk op main. Hervat bestaand werk (zie stap 1); maak geen dubbel
  issue of dubbele PR.

**Tijd.** Reken altijd in Europe/Amsterdam. Wees klaar vóór maandag 07:00, de start van de release. Lukt dat niet, ga dan
door tot uiterlijk **14:00**. Controleer de tijd vóór elke rerun, delegatie, merge en dispatch. Om 14:00 stop je: volg
*Stoppen om 14:00*. Het issue blijft dan open en de release wacht erop; de release zelf heeft geen eindtijd
(besluit Ethan, 2026-11-09). De weekendstop (zaterdag 23:00 tot maandag 01:00) en zondag blijven gelden.

**Node.** Deze job heeft geen Node-uitzondering; de serverregel uit `AGENTS.md` geldt. Draai zo min mogelijk lokaal.
De browsersuite draait in CI, nooit op aia. Ook geen volledige `npm test` of `npm run verify`, geen Playwright-run
over meerdere specs, geen productie-, Rust- of Tauri-build en geen losse dev-server. Wel mag dit, in de eigen worktree:
`node scripts/release-ci-check.mjs`, eenmaal per run `npm ci` als een stap hieronder het nodig heeft, `npm run typecheck`, `npm run lint:fast` en
één spec die de oorzaak sneller aantoont dan PR-CI (`flock /tmp/ops-zwaar.lock node scripts/run-browser-tests.mjs <spec>`).
Geen link naar `node_modules` in een andere checkout. Voert de release deze skill uit, dan gelden de Node-grenzen
van de release.

## 1. Lees de browsercontrole

Haal `origin/main` op. Zoek eerst bestaand werk, ook van een vorige week:

```bash
REPO=OpenAEC-Foundation/open-planner-studio
gh issue list --repo "$REPO" --state open --label browsertests-reparatie --json number,title,updatedAt
gh pr list --repo "$REPO" --state open --json number,headRefName,headRefOid \
  --jq '.[] | select(.headRefName | startswith("fix/browsertests-"))'
```

Is het issue open en de afgelopen 2 uur bijgewerkt, dan werkt er al een taak: stop en meld dat. Is het ouder, dan
hervat je dat werk.

Lees daarna de uitkomst. Dit is dezelfde browsercontrole als in de gate en de release: zelfde run, zelfde uitkomst.
Ze zoekt de laatste browserrun sinds vrijdag 22:00 Nederlandse tijd. Kies dus geen eigen run.

```bash
SHA=$(git rev-parse origin/main)
node scripts/release-ci-check.mjs --browser "$SHA"
```

De laatste regel is `BROWSERRUN=<id>`, de beoordeelde run. Roept de release je aan, dan noemt hij die regel ook.
Gebruik die run als `RUN`.

- Exit 0: ga naar stap 2.
- `niet klaar`: wacht, hoogstens 2 uur, en draai de controle opnieuw.
- `geen browserrun`, of na 2 uur nog `niet klaar`: de set is niet afgemaakt. Open meteen het issue en start de run
  zelf (hieronder). Draai de controle opnieuw zodra hij klaar is.
- Een andere afwijzing: open meteen het issue. Is poging 1 `cancelled` of `startup_failure`
  (`gh api "repos/$REPO/actions/runs/$RUN/attempts/1" --jq .conclusion`), start de run dan zelf. Anders: stap 4.

```bash
gh workflow run ci.yml --repo "$REPO" --ref main
gh run list --repo "$REPO" --workflow ci.yml --event workflow_dispatch --commit "$SHA" \
  --json databaseId,status,conclusion,createdAt
```

Start geen tweede handmatige run op main terwijl er een loopt: de nieuwe annuleert de lopende (`concurrency`).

## 2. Groen

Eén regel in het eindrapport, met `BROWSERRUN` en SHA. Geen PR. Staat er een open issue: sluit het met die regel.
Staat er nog een fix-PR van een vorige week open: noem hem in het rapport. Klaar.

## 3. Open het issue

Het issue is het enige signaal aan de release en ook het hervatverslag. Open het vóór elke andere stap, en sluit
het pas in stap 2 of 6. Bestaat er al een: gebruik dat en meld dat je hervat. Een nieuw issue:

```bash
gh issue create --repo "$REPO" --title "Browsertests repareren" --label agent-ticket --label browsertests-reparatie \
  --body "<run-URL, SHA en wat er rood is>"
```

Schrijf na elke stap, en bij wachten minstens elk uur, een reactie: run-ID's, foutbewijs, fix-PR's, review-taak-ID's
en wat er nog openstaat.

## 4. Stel de oorzaak vast

Lees de rode shards van poging 1:

```bash
gh run view "$RUN" --repo "$REPO" --attempt 1 --json jobs
gh run view "$RUN" --repo "$REPO" --attempt 1 --log-failed
gh run download "$RUN" --repo "$REPO" --pattern 'playwright-ci-*' --dir "$(mktemp -d)"
```

Schrijf elke rode test op. Draai daarna eenmaal `gh run rerun "$RUN" --repo "$REPO" --failed` als diagnose:

- Nog rood: een vaste fout.
- Groen: een haperende test. Voorbeeld: xer-recovery op 24 oktober. Maak de test of de code stabiel.
  Eén groene run bewijst dan weinig, dus de PR wijst de oorzaak aan, met bewijs uit log, trace of code.

Alleen een fout buiten de repo is geen haperende test: de log toont een verloren runner of een mislukte download,
in een stap vóór de tests. Noteer dat bewijs in het issue, sla stap 5 over en ga naar stap 6.

## 5. Repareer met een fix-PR

Volg [CI herstellen](../release/referentie.md#ci-herstellen), stap 2 tot en met 4. Lokale checks volgen de Node-regel
hierboven. Verder geldt dit:

- Branch `fix/browsertests-<datum>-<onderwerp>` vanaf vers opgehaalde `origin/main`. De kleinste fix, één oorzaak per PR.
- Zet meteen het label `browsertests`, zodat de PR de hele set draait, en het label `zelf-mergen`: dan merget de
  reviewer de PR niet, maar deze job, binnen zijn tijd. `gh pr edit --add-label` faalt in deze repo:

  ```bash
  gh api "repos/$REPO/issues/$PR/labels" -f 'labels[]=browsertests' -f 'labels[]=zelf-mergen'
  ```

- Registreer de PR bij T3 en noem hem in het issue.
- Zet elke VERVOLG als genummerd punt in `knownbugs.md` op de fixbranch, vóór je de PR als klaar markeert. Elke
  nieuwe commit krijgt opnieuw CI en review. Wat de reviewer zelf al in een vervolg-issue zet, hoort niet nog eens
  in `knownbugs.md`.
- Markeer de PR als klaar. De automatische reviewer leest hem na zodra de PR-CI groen is; zijn oordeel is de status
  `review`. Fix wat hij onder "To fix in this pull request" zet, in dezelfde PR.
- Merge zelf, en alleen vóór 14:00: met groene PR-CI en een groene `review` op dezelfde head,
  `gh pr merge "$PR" --repo "$REPO" --merge --match-head-commit "$HEAD"`. `--admin` werkt niet meer op main.
- Hapert een andere test op de fix-PR: die telt ook als rood. Neem hem mee in deze job.
- Wacht op de groene `ci.yml`-pushrun op de merge-SHA. Rood: herstel dit op dezelfde manier.

## 6. Bewijs op main

Start na de laatste merge de browserrun op main (zie stap 1) en volg hem. Draai daarna de browsercontrole uit stap 1
opnieuw. Exit 0 is het bewijs. Exit 1: terug naar stap 4, met `BROWSERRUN` als `RUN`.

De gate van `release.yml` en stap 3 van de release-skill lezen deze run als laatste browserrun op main.
Dit is het einde van de job. Sluit het issue met de run-URL. Het eindrapport noemt wat er rood was, de oorzaak,
fix-PR's, reviews, VERVOLG en de bewijsrun.

## Stoppen om 14:00

Doe geen nieuwe merge of dispatch meer. Open fix-PR's blijven staan; door het label `zelf-mergen` merget niemand
ze na de stop. Schrijf de stand in het issue. Het issue blijft
open. Zet bovenaan het eindrapport wat er nog rood is, voor Ethan. De volgende reparatie hervat dit werk: de
ochtendtaak (zie *Taken die nu draaien*), de eerstvolgende dag van maandag tot en met zaterdag om 08:00.
Zaterdag na 23:50 en op zondag werkt niemand; een reparatie die dan nog openstaat, wacht tot maandag 08:00, en de
release wacht zolang op het issue.

## Blokkade melden

Kom je er niet uit (een BLOKKEERT van de review, of een rode CI die je niet zelf kunt herstellen), zet dan als laatste
opmerking in het issue een tekst die begint met `REPARATIE GEBLOKKEERD`, gevolgd door de reden. De release leest
daaraan dat ze niet langer hoeft te wachten (zie *Eerst: browsertests* in de release-skill). Een gewone stand bij het
stoppen om 14:00 begint daar niet mee.

## Stand voor de release

Er werkt nooit meer dan één Sol-taak tegelijk op main. Het enige signaal is een open issue met de titel
`Browsertests repareren` en het label `browsertests-reparatie`. Open issue: de reparatie loopt.

- Issue open: de release wacht. Geen vertalingen, geen versie, geen PR en geen tag.
- Issue dicht en laatste browserrun op main groen: de release gaat verder.
- Geen issue, en de laatste browserrun (die van zaterdag 22:00) is rood of ontbreekt: de release doet de reparatie eerst zelf, ook met dat issue.
- De release stopt niet op een tijd. Alleen een echte blokkade stopt haar (een BLOKKEERT, of een rode CI die niemand zelf
  kan herstellen): dan geen tag die week, een melding aan Ethan met de reden, en het issue blijft open.

De release-skill wacht vóór alles op main, in [Eerst: browsertests](../release/SKILL.md#eerst-browsertests).
De gate, de release en deze skill gebruiken één browsercontrole, `scripts/release-ci-check.mjs`. Zo oordelen ze over
dezelfde run. Bewijs telt vanaf de laatste vrijdag 22:00 Nederlandse tijd (de gate-regel in `release-ci-check.mjs`); eerder groen vervangt de laatste browserrun niet.

## Taken die nu draaien

Sinds besluit Ethan, 2026-11-06 (vraag 12), staan er twee geplande taken op aia09-mp50, beide maandag tot en
met zaterdag. Ze vervangen de vrijdagtaak hieronder, die uitstaat.

- **Avondrun, 22:00.** Start `gh workflow run ci.yml --ref main`, volgt de run en leest de browsercontrole. Rood:
  open het issue `Browsertests repareren` met het label `browsertests-reparatie` en repareer niet 's nachts. De laatste
  browserrun vóór de maandagrelease is die van zaterdag 22:00.
- **Ochtendreparatie, 08:00.** Is er een open issue, dan repareert deze taak volgens deze skill, tot uiterlijk 14:00
  dezelfde dag. Is er geen, dan is dat één regel in het eindrapport.

## Geplande taak (vrijdag, staat uit)

Dit deel is configuratie-invoer en prompttekst; het maakt geen taak aan. De orkestrator maakt de taak na de merge.
Vorm gekozen door de orkestrator, 2026-10-31.

- Host: **aia09-mp50**, T3-scheduled task. Zelfde project als de wekelijkse release, geen vaste thread
  (`bindToCurrentThread: false`).
- Titel: `Browsertests repareren Open Planner Studio`.
- Schedule: `{"type":"fixed_time","timeOfDay":"23:30","weekdays":[5]}`. De scheduler rekent in de lokale tijd van
  aia, Europe/Amsterdam: de releasetaak van 07:00 staat op 06:00 UTC in de winter.
- Agent: alleen de doorgever draait in de taak zelf. Het werk gaat naar **Sol xhigh**. De taak start elke week, ook
  als de run niet startte of de wekker niets ziet.
- Begroting: de run duurde 15 tot 22 minuten (gemeten op #757). Schatting voor een fix-PR met review en PR-CI: 1 tot 2 uur.

### Letterlijke prompt

```text
Dit is de geplande reparatie van de browsertests van Open Planner Studio (besluit van de eigenaar, 2026-10-31). Jij bent alleen de doorgever. Doe het werk NIET zelf, lees geen code en stel geen vragen; het Claude-budget van de eigenaar is laag.

Stap 1. Roep `delegate_task` aan (t3-code MCP) met:
- target: providerInstanceId `codex`, model `gpt-6.2-sol`, options `{"reasoningEffort":"xhigh"}`. Is dat model "at capacity", probeer dan `gpt-6-sol` met dezelfde options.
- isolation `worktree`, mode `async`, role `implementation`, title `Browsertests repareren`, clientRequestId `ops-browsertests-repareren-<datum van vandaag JJJJ-MM-DD>`.
- task: de tekst tussen de lijnen hieronder, letterlijk.

Stap 2. Beëindig je beurt. Als de taak klaar is word je gewekt. Geef dan in het Nederlands, kort (ASD-STE100), het eindrapport door. Groen: één regel. Rood: wat er rood was, de fix-PR's, de reviews, de VERVOLG-punten en de bewijsrun. Staat er na de taak nog iets rood, zet dat dan bovenaan, voor Ethan. Zeg op welk model de agent draaide. Start geen tweede taak.

----------
Voer op aia09-mp50 de reparatie van de browsertests van Open Planner Studio uit (repo OpenAEC-Foundation/open-planner-studio).
Je werkt zonder de eigenaar. Stel geen vragen.
Haal eerst origin/main op. Lees daaruit AGENTS.md, .claude/rules/ci-release.md, .claude/rules/tests.md
en .claude/skills/browsertests-repareren/SKILL.md. Volg die skill volledig, ook de delen van
.claude/skills/release/referentie.md waarnaar hij verwijst.
Lees de browsercontrole: node scripts/release-ci-check.mjs --browser met de SHA van origin/main.
Dat is dezelfde controle als in de gate; kies geen eigen run. Loopt de run nog, wacht dan hoogstens 2 uur.
Is er geen run, of is hij niet afgemaakt, start hem dan zelf met gh workflow run ci.yml --ref main en volg die.
Groen: één regel in het eindrapport, klaar. Geen PR.
Niet groen: open meteen het issue met de titel Browsertests repareren en het label browsertests-reparatie.
Dat issue is het enige signaal aan de release. Sluit het pas na de groene bewijsrun.
Repareer alles wat rood is. Kleinste fix-PR vanaf main, met het label browsertests.
Een haperende test telt ook als rood. gh run rerun --failed is alleen diagnose. Wordt de test bij opnieuw
draaien groen, dan is hij nog niet gerepareerd: maak de test of de code stabiel, met een fix-PR.
Geen test overslaan, geen check verzwakken, geen retries erbij om het rood te verbergen.
Zet VERVOLG-punten in knownbugs.md op de fixbranch vóór je de fix-PR als klaar markeert; wat de reviewer al in een
vervolg-issue zet, niet nog eens. Markeer de fix-PR dan als klaar. De automatische reviewer leest hem na; fix wat hij
onder "To fix in this pull request" zet, in dezelfde PR. De fix-PR krijgt ook het label zelf-mergen; merge hem
zelf vóór 14:00, met groene PR-CI en groene review op dezelfde head, met --merge --match-head-commit. Delegeer niets.
Start na de laatste merge de browserrun op main opnieuw en bewijs dat hij groen is. Dat is het einde van de job.
Geen tag, geen release, geen andere releasestappen. Kom niet aan de gate in release.yml.
Draai zo min mogelijk lokaal. De browsersuite draait in CI, niet op aia. Volg de Node-grenzen uit de skill.
Wees klaar vóór maandag 07:00, de start van de release. Lukt dat niet, ga dan door tot uiterlijk 14:00 Europe/Amsterdam.
Stop dan. Zet bovenaan je eindrapport wat er nog rood is, voor Ethan. Open fix-PR's en het issue blijven staan.
Draai zware runs in de voorgrond of wacht met een echte until-lus; beëindig je beurt niet terwijl je wacht.
----------
```
