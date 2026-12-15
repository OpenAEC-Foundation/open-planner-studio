---
name: nachtvertalingen
description: Gebruik alleen wanneer de geplande nachttaak (maandag tot en met zaterdag 01:00 op aia09-mp50) deze skill start, of bij een expliciete /nachtvertalingen. Vertaalt de UI-teksten die af zijn in elke UI-taal behalve Nederlands en Engels, in een eigen PR die de nachttaak merget na groene CI en automatische review. Nooit vanzelf na een commit, merge of release, en niet voor docs.
---

# Nachtvertalingen — de UI-teksten die af zijn, elke nacht

## Waarom
Besluit Ethan, 2026-11-16: de UI-vertalingen gaan elke nacht, niet allemaal op de maandag van de release.
Zijn grens: "doe het wel alleen voor werk wat af is, we hebben er niet veel aan als teksten nog niet
definitief zijn". De nacht vertaalt dus alleen wat af is; de release vertaalt de rest, zoals nu
(`update-ui-lang`). Plan, metingen en reviewrondes: `docs/superpowers/plans/2026-11-17-nachtvertalingen.md`.

**Af** = de nl-tekst staat minstens 48 uur ongewijzigd op main en hoort niet bij een feature flag
(`FeatureFlag.texts`, `nameKey`, `descriptionKey` in `src/utils/featureFlags.ts`). Dat rekent
`npm run translate -- settled` uit; doe het nooit met de hand.

**Kernregels:** vertaal nooit zelf en pas geen locale met de hand aan. Alles gaat door de straat:
pakket → Haiku-stations → poort → `apply`. De nachtelijke PR volgt na CI de vereiste automatische review.
Node alleen volgens besluit 9, de lijst *Node-uitzondering voor de nachttaak* in
[referentie.md](../release/referentie.md#node-uitzondering-voor-de-nachttaak).

`TALEN`: alle UI-talen behalve de bronnen `nl` en `en`. `npm run -s translate -- targets` leidt ze af uit
`LOCALES` (`src/i18n/locales.ts`); schrijf ze nooit uit, dan valt een nieuwe taal nooit weg.

## Stappen

### 0. Markering
Controleer vóór je een markering schrijft of de release merges naar main heeft gepauzeerd.

```bash
gh api repos/OpenAEC-Foundation/open-planner-studio/branches/main/protection/required_status_checks/contexts \
  --jq '[.[] | select(startswith("ops-release/"))] | length'
```

Wacht bij een pauze zonder markering. Controleer om de vijf minuten tot de uitkomst 0 is.
Bij een opvraagfout is de uitkomst onbekend. Probeer opnieuw en meld aan wrakko als de controle
of de pauze na drie uur nog blokkeert. Laat de bescherming van main altijd intact.

`M=~/.local/state/ops-nachtvertalingen/actief`. Bestaat `$M` en is hij jonger dan 24 uur: deze nacht
slaat over (de vorige loopt nog). Ouder: meld het aan wrakko en ga door. Schrijf `date -Iseconds` in `$M`.
Haal hem aan het eind altijd weg, ook bij vervallen of mislukken.

### 1. Werkplek
```bash
REPO=/home/aia09/projects/open-planner-studio
git -C "$REPO" fetch origin
W="$REPO/.claude/worktrees/nacht-$(date +%F)"
git -C "$REPO" worktree add --detach "$W" origin/main
cd "$W" && npm ci
BASE=$(git rev-parse HEAD)
TALEN=$(npm run -s translate -- targets) && [ -n "$TALEN" ] || { echo "geen doeltalen gevonden" >&2; exit 1; }
NODE=$(node -p 'process.execPath')
```
Nooit een vorige nachtbranch of -worktree hervatten. Bestaat `$W` al van een vervallen poging: verwijder
die eerst met `git worktree remove --force "$W"` (alleen die map; hij bevat alleen gitignored werk).

### 2. Wat is af en wat staat open
```bash
npm run translate -- settled --out build/translate/settled.json
for l in $TALEN; do npm run translate -- prepare ui $l --open --only build/translate/settled.json; done
npm run translate -- packages ui $TALEN --bundle 60000      # JSON [[taal, [id, …]], …]
```
Geen pakketten in alle talen: klaar zonder PR. Rapport: "niets af en open", met de aantallen uit `settled`.

### 3. Stations
Per bundel: vertalen → nalezen → herstellen als de nalezer iets vond, volgens
[t3-stations.md](../update-ui-lang/t3-stations.md) (*Bundels*). Hoogstens twee bundels tegelijk als aia
druk is. Geef elk station het nachtmandaat, deze worktree en toestemming voor zijn eigen
`build/translate/check.mjs`-pakketcheck mee; de stations installeren niets.

Vóór en na de stations: `git status --short` en
`sha256sum build/translate-seal/*.json build/translate/check.mjs build/translate/*/ui-*-[0-9][0-9].json`.
Alleen nieuwe uitvoer (`*.out.json`, `review-*.json`) onder `build/translate/` mag erbij. Schreef een run
daarbuiten, of veranderde een pakket, zegel of de checker:
die run telt niet en draait opnieuw. Een naleesrun telt pas als je het reviewbestand zelf las en het een
geldige JSON-lijst is. `OPEN_STATIONS` moet 0 zijn vóór stap 4; een onbekende status is open.

### 4. Verse main
```bash
git fetch origin
NIEUW=$(git rev-parse origin/main)
npm run translate -- night-guard "$BASE"     # exit 1 = de nacht vervalt
git switch -c "vertalingen/$(date +%F)" "$NIEUW"
```
`night-guard` faalt zodra een commit na `BASE` de taalbestanden, hashes, termbase, flags, vertaalscripts
of dependencies raakte, ook als hij later werd teruggedraaid. Dan vervalt de nacht: geen apply, geen PR.

### 5. Toepassen
```bash
for l in $TALEN; do npm run translate -- apply ui $l; done
```
Rode pakketten blijven liggen voor de volgende nacht of de release; geen tweede ronde in dezelfde nacht.
Noteer ze voor de PR-tekst (`npm run translate -- packages ui $TALEN --red`).

### 6. Poorten en commit
```bash
npm run verify:i18n; echo "exit=$?"            # moet 0 zijn
for l in $TALEN; do git add "src/i18n/locales/$l" "i18n/ui-sources/$l.json"; done
git diff --cached --name-only | grep -Ev "^(src/i18n/locales/($(echo $TALEN | tr ' ' '|'))/[a-z]+\.json|i18n/ui-sources/($(echo $TALEN | tr ' ' '|'))\.json)$"
git status --porcelain | grep -Ev '^[MA]  '
```
De twee laatste opdrachten moeten niets tonen. Anders: niet committen, de nacht vervalt, melding.
Niets gestaged: klaar zonder PR. Commit met het ingestelde noreply-adres:
`UI-vertalingen JJJJ-MM-DD: <n> teksten in <talen>`.

### 7. PR en merge
```bash
BRANCH="vertalingen/$(date +%F)"
git push -u origin "$BRANCH:$BRANCH"
HEAD=$(git rev-parse HEAD)
PR=$(gh pr create --draft --base main --head "$BRANCH" --label zelf-mergen --title "UI-vertalingen $(date +%F)" --body-file "$PR_TEKST")
NR=${PR##*/}
```
Zet `PR_TEKST` op het pad van de PR-tekst vóór het aanmaken. Beschrijf per taal het aantal vertaalde teksten
en bevindingen van de nalezer, de rode/open pakketten met de foutregel, en uit `settled` hoeveel teksten
te nieuw of van een flag waren. Vermeld dat een AI-assistent de PR maakte.

Bewaar `$PR` en `$NR` direct na aanmaak, vóór een volgende GitHub-opvraag. Geeft aanmaak een fout of geen URL,
zoek dan op de eigen branch met `gh pr list --state open --head "$BRANCH" --json number,headRefOid,url`.
Vind je de PR met `$HEAD`, bewaar zijn nummer en gebruik de afsluitroute hieronder. Maak bij onzekere aanmaak geen tweede PR.

**Afsluitroute:** sluit de PR met `gh pr close "$NR" --comment "$REDEN"` en bevestig met
`gh pr view "$NR" --json state --jq .state` dat hij `CLOSED` is. Is hij al `MERGED`, rapporteer de merge.
Is sluiten of bevestigen mislukt, meld direct het PR-nummer en de fout aan wrakko. Rapporteer pas een gesloten PR na bevestiging.

Controleer met `gh pr view "$NR" --json state,isDraft,labels,headRefOid` dat dit de open concept-PR is met het label `zelf-mergen`
en head `$HEAD`. Zet hem dan op klaar (`gh pr ready "$NR"`). Bij een opvraagfout, verkeerde head, ontbrekend label
of mislukte overgang naar klaar gebruik je de afsluitroute. Het label laat de merge aan deze taak.

Gebruik één wachttijd van maximaal drie uur voor het verschijnen én voltooien van de PR-run van `ci.yml`.
Peil in de voorgrond om de twee minuten met:

```bash
gh api "repos/OpenAEC-Foundation/open-planner-studio/actions/workflows/ci.yml/runs?head_sha=$HEAD&branch=$BRANCH&event=pull_request&per_page=100"
```

Controleer per gevonden run op die head of de eindjob `test` draait in `gh api
"repos/OpenAEC-Foundation/open-planner-studio/actions/runs/<run-id>/jobs?filter=latest&per_page=100"`.
Sla de labelrun met eindjob `label zonder controles` over. Zolang de echte run of de eindjob ontbreekt, is CI in
afwachting. Gebruik de nieuwste run met eindjob `test` en wacht binnen dezelfde termijn op `status: completed`.
Zowel de run als `test` moet `conclusion: success` hebben. Controleer de huidige PR-head
met `gh pr view "$NR" --json headRefOid` bij het peilen en nog eens na groene CI. Gebruik de afsluitroute bij rode CI,
een opvraagfout, gewijzigde PR-head of verstreken termijn. Lees bij groene CI de commitstatus voor de opgeslagen SHA:

```bash
gh api "repos/OpenAEC-Foundation/open-planner-studio/commits/$HEAD/status" \
  --jq '[.statuses[] | select(.context == "review") | .state][0] // "missing"'
```

Herhaal bij `missing`, `pending` of `error` om de twee minuten, maximaal drie uur. Bij `error` krijgt de reviewer
tijd voor zijn herpoging. Ga alleen bij `success` door. Gebruik de afsluitroute bij `failure`, een opvraagfout,
een verlopen wachttijd of een gewijzigde PR-head.

Controleer vóór iedere mergepoging de mergepauze uit stap 0. Laat bij een pauze of onbekende
uitkomst de groene PR open en wacht zoals in stap 0. Behoud nu wel de markering. Controleer telkens
opnieuw dat de PR open en klaar is met het label `zelf-mergen`, de head nog `$HEAD` is en de
nieuwste CI en review op die head groen zijn. Controleer vlak vóór de merge de basis:

```bash
git fetch origin &&
  test "$(git rev-parse origin/main)" = "$NIEUW" &&
  gh pr merge "$NR" --merge --match-head-commit "$HEAD"
```

Is main verder, gebruik de afsluitroute met de reden "main is verder; de volgende nacht doet het opnieuw".
Controleer na elke mergepoging met `gh pr view "$NR" --json state` of de PR `MERGED` is.
Is de PR nog open, bewaar de fout en herhaal alle controles hierboven. Een pauze kan tijdens de
mergepoging zijn begonnen en alweer voorbij zijn. **Probeer de merge opnieuw** als alle controles
slagen, ook als je geen pauze hebt gezien. Wacht bij een zichtbare pauze zoals in stap 0.
Blijft GitHub de merge weigeren, wacht dan twee minuten tussen verdere pogingen. Gebruik de
afsluitroute met de foutreden bij een bevestigde andere blokkade of na drie uur mislukte pogingen
op een vrije main. Tijd met een actieve of onbekende pauze telt niet mee.

### 8. Eind
`git worktree remove "$W"` (na de merge of het sluiten), `rm -f "$M"`. Mislukte of vervallen de vorige
nacht ook: meld beide aan wrakko (`[sessie nachtvertalingen]`), met de reden.

## Rapport
Eén regel per uitkomst: gemerged (PR, talen, aantal teksten), vervallen (waarom) of niets te doen. Daarna:
per taal de aantallen, de bevindingen van de nalezer, rode pakketten, het aantal Haiku-runs, de duur.
