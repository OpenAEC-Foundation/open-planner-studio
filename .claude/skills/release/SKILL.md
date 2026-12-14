---
name: release
description: Gebruik alleen bij een expliciete /release of een verzoek om een nieuwe versie van Open Planner Studio uit te brengen, of wanneer de wekelijkse geplande release-job deze skill start. Nooit vanzelf bij committen, pushen, bouwen, een versie-bump of onderhoud aan deze skill.
---

# Wekelijkse release — Open Planner Studio

De [geplande T3-taak](scheduled-job.md) op aia09-mp50 start het releasescript op maandag om 00:01
Europe/Amsterdam. Het script bepaalt wat nog openstaat en bewaakt de volgorde, controles, merge, tag en
publicatie. Jij behandelt de taken en storingen die het meldt. Start geen tweede releasetaak, push nooit
naar main en publiceer nooit zelf. Een bestaande tag blijft staan.

De maandagjob brengt automatisch uit zonder akkoord vóór de tag (Ethan, 2026-10-22). Hij heeft geen eindtijd.
De weekendstop duurt van zaterdag 23:00 tot maandag 00:01. Volg de
[Node-grenzen van de maandagjob](referentie.md#node-uitzondering-voor-de-maandagjob).

## Wat de gebruiker bij elke release krijgt

**Vóór de release-PR.** Het script laat de schrijver alle wijzigingen sinds de vorige tag beoordelen.
Beschrijf wat een planner nu kan of welk probleem is opgelost. Bij hervatten werkt de schrijver bestaande
teksten voor dezelfde versie bij zodra er nieuwe commits van main zijn opgenomen.

| Waar | Wat het script laat maken |
|---|---|
| GitHub Releases en de melding dat er een update klaarstaat | Drie tot zes korte Engelse punten in `docs/release-notes/v<versie>.md`. Dezelfde bron levert de GitHub-tekst met downloads en de platte tekst in `latest.json`. |
| **Je bent bijgewerkt!** in de app | Eén hoofdkaart en vier kleinere kaarten in alle 28 talen in `src/services/updater/releaseHighlights.ts`. De hoofdkaart mag naar een bestaande gids linken. Het script vult de [releasecijfers](referentie.md#releasecijfers) in en genereert `public/release-highlights.json`. |
| Volledige wijzigingen en hulp | Een gedateerde Engelse sectie in `docs/CHANGELOG.md`. Controleer de Nederlandse en Engelse gidsen en de wikibronnen volgens de [wiki-skill](../wiki/SKILL.md). |

**Na de tag.** Het script controleert de [downloadbestanden en updater](referentie.md#uitlevering-controleren)
en publiceert de wiki vanaf de tag. De link naar de volledige wijzigingen in de app opent de wiki-Changelog.

**Op de [website](referentie.md#website)** werkt het script twee blokken bij in het Nederlands, Engels,
Frans, Turks en Spaans. De websiteschrijver maakt het blok **Wat is er nieuw** (`#whats-new`) met het
versienummer en de belangrijkste verbeteringen. De generatoren zetten de nieuwe versie bovenaan de
**releasetijdlijn** (`#releases`). Het script maakt of hervat de website-PR en volgt de uitrol.
Meld de website pas als live bij een geslaagde uitrol en de juiste versie in beide blokken op de live
Nederlandse pagina. Bij een websitefout blijft de app uitgebracht. Vermeld het open werk voor de volgende maandag.

## Starten en hervatten

Gebruik bij elke start dezelfde route vanaf `origin/main`. Het script controleert eerst de
[vorige tag](referentie.md#hervatten) en hergebruikt de [open kandidaat](referentie.md#kandidaatselectie).
Laat het zelf wachten op CI en review. Voer dit blok in de voorgrond uit.

```bash
set -eu
cd /home/aia09/projects/open-planner-studio
git fetch --quiet origin
start=$(git show origin/main:scripts/release/start.sh)
bash -c "$start" release --uitbrengen
```

Voor een gevraagde proef vervang je `--uitbrengen` door `--droog`. De proef haalt lokale refs op
en eindigt vóór de eerste schrijvende releasestap met `RELEASE-DROOG` en exit 0.

## Merges naar main

Zodra er een release te maken is, pauzeert het script andere merges naar main. Alleen de release-PR
krijgt na groene CI en review doorgang op de gecontroleerde commit. Laat alle andere PR's staan.
De pauze loopt door tijdens het vertalen en tot en met de uitlevering en de websitecontrole.
Bij een stop heft het script de pauze op, zodat een herstel-PR door kan.

Breek je de vertaaltaak af, ook bij een model- of weeklimiet, of valt het script weg zonder slotregel?
Hef vóór je eindrapport de [eigen mergepauze](referentie.md#mergepauze) op met hetzelfde startblok
met `--vrijgeven` in plaats van `--uitbrengen`. Doe dit nooit voor een andere lopende taak.

## Uitkomst

Lees de slotregel samen met de exitcode. Ontbreekt een van beide of spreken ze elkaar tegen, stop dan
en meld de fout met het logpad. Bewaar alle `RELEASE-MELDING`-regels uit alle pogingen voor het eindrapport.

- `RELEASE-KLAAR` (0). Rapporteer wat is uitgebracht of waarom er niets veranderde.
- `RELEASE-TAAK` (3). Voer de genoemde taak uit en start het script opnieuw.
- `RELEASE-STOP` (2). Volg de tabel hieronder. Herstart alleen na herstel. Bij een blokkade leg je de
  stand vast in het [hervatverslag](referentie.md#hervatten) en meld je de letterlijke stopregel met een
  link naar de run of de PR-reactie. Laat bestaand werk staan.

### Taken

| code | wat de thread doet |
|---|---|
| `vertalen` | Volg [update-ui-lang](../update-ui-lang/SKILL.md) in `.claude/worktrees/release-werk` op de releasebranch. Gebruik standaard [bundels per taal](../update-ui-lang/t3-stations.md#bundels). Commit daar zodra `npm run verify:translations` groen is. Het script pusht. |
| `browserreparatie` | De [reparatie](../browsertests-repareren/SKILL.md), met de regel `BROWSERRUN=<id>` uit de reden. |

### Stops

| code | route |
|---|---|
| `main-ci-rood`, `pr-ci-rood`, `release-rood`, `release-verify-rood`, `snap-mislukt` | De rerun is al gebruikt. [CI herstellen](referentie.md#ci-herstellen): kleinste fix-PR; de reviewer en GitHub doen de rest. Raakt het de getagde code: [Herstel na de tag](referentie.md#herstel-na-de-tag). Ontbrekende credentials: alleen melden. |
| `review-nee` | Lees de reactie van de reviewer op de release-PR. Fix wat onder "To fix in this pull request" staat in `release-werk`, commit en start het script opnieuw. Na drie rondes zonder akkoord beslist Ethan. |
| `merge-conflict` | Los het conflict op in `release-werk` (behoud de kandidaatversie), commit. |
| `tekst-agent`, `tekst-grens`, `tekst-checks` | Lees de reden; herstel de tekst of de grens in `release-werk` en commit. Bij `tekst-grens` eerst de vreemde wijziging weghalen. |
| `cijfers` | Cijfercorrectie volgens [Releasecijfers](referentie.md#releasecijfers), met squash. |
| `werkplek` | Bekijk de werkplek; bewaar wat waarde heeft, ruim de rest op. |
| `weekendstop` | Niets; de volgende maandag gaat het verder. |
| `mergepauze` | Controleer de [mergepauze](referentie.md#mergepauze). Meld direct als de eigen pauze na herstel nog actief is. |
| overige (`origin`, `reparatie-geblokkeerd`, `geen-tag`, `kandidaat`, `main-ci-ontbreekt`, `release-ontbreekt`, `snap-ontbreekt`, `uitlevering`, `wiki`, `inhoud-ontbreekt`, `main-beweegt`, `poort`, `wacht-te-lang`, `al-actief`, `onverwacht`) | Niets veranderen; meld het aan Ethan. |

Onderzoek bij een onbekende fout het log en de laatste geslaagde stap. Leg vast wat er nog nodig is.
Wijzig het releasescript zelf alleen buiten de release.

## Eindrapport

Begin met `Stand: <afgerond|wacht> — <versie of blokkade> — <wat staat nog open>`. Geef de slotregel,
alle `RELEASE-MELDING`-regels, de tag-SHA, de PR-reactie en eventuele fix-PR's.
Link de releasenotes, de wiki en de website. Meld apart hoe het staat met het versieblok in de app,
de twee websiteblokken, de updater en de [Snap Store](referentie.md#verlopen-snap-store-login).
Noem onzekerheden van de schrijver en wat nog openstaat. Onderscheid controles van de gegenereerde
bestanden van een controle in de draaiende app.

Verwijder daarna alleen eigen schone worktrees zonder lopend werk (`git worktree remove` zonder force).
Bijvangst gaat naar `knownbugs.md`.
