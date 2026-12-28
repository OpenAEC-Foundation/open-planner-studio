# Een MCP-client koppelen

Doel: een MCP-client laten meelezen en meewerken aan je planning, met zicht op wat hij doet en met grenzen die je zelf bepaalt.

## Je assistent laten verbinden

Kies *MCP › Verbinden* en kopieer de prompt, of kopieer de prompt hieronder. Plak hem in een nieuw gesprek met je assistent op deze computer. Die verbindt zichzelf met `planner-cli` en test de koppeling. Je assistent kan je vragen een opdracht goed te keuren of een nieuwe sessie te starten. Een agent in de cloud kan `planner-cli` op je computer niet bereiken.

```prompt
Verbind jezelf met Open Planner Studio op deze computer. Wijzig daarbij geen planning en laat mijn andere instellingen staan.

1. Voer planner-cli connect uit in een terminal. Die herkent je en voegt de MCP-server openaec-planner toe aan je instellingen. Vraagt hij welke assistent je bent, voer hem dan opnieuw uit met je naam: claude, codex, gemini, cursor of claude-desktop. Wordt de opdracht niet gevonden, zeg het me dan: in Open Planner Studio zegt MCP › Verbinden dan of de opdracht nog geïnstalleerd moet worden, met een knop daarvoor; een terminal die al openstond vóór de installatie ziet hem nog niet; bij de snap heet de opdracht open-planner-studio.planner-cli.
2. Voer planner-cli send guide.get uit. Meld een mislukte aanroep als fout, met de melding. Lukt het, lees dan de planningsgids die je terugkrijgt, volg die vanaf nu, en controleer data.connectionMode.
- app betekent dat de desktopapp antwoordde: de opdrachten werken in de planning die ik open heb.
- headless betekent dat planner-cli zonder venster werkt. Voer planner-cli send app.folders uit en noem de mappen die hij mag gebruiken.

De tools planner_command_search en planner_command_run verschijnen in je volgende sessie. Zoek tot dan een opdracht met planner-cli commands --search WOORDEN en voer hem uit met planner-cli send ID '{JSON}'. Vraag mij alleen om een stap die je zelf niet kunt doen, zoals een opdracht goedkeuren of een nieuwe sessie starten.
```

## Zelf instellen

`planner-cli` hoort bij de desktopapp. De installatie op Windows en de deb- en rpm-pakketten zetten hem in je PATH. Op macOS en bij de AppImage vraagt de app één keer of hij de opdracht mag installeren; zei je nee, of lukte het niet, dan zegt *MCP › Verbinden* dat, met *Installeren*. Bij de AppImage komt de opdracht in `~/.local/bin`; staat die map niet in je PATH, dan zegt de app dat. Bij de snap heet de opdracht `open-planner-studio.planner-cli`: schrijf dat overal waar deze pagina of *Zelf instellen* `planner-cli` zegt, ook als `command` in een configuratie. Open daarna een nieuwe terminal. Bij *MCP › Verbinden › Zelf instellen* kies je je client en kopieer je wat die nodig heeft.

- **Claude Code**, **Codex**, **Gemini CLI**, **Cursor** en **Claude Desktop** verbind je met één opdracht: `planner-cli connect claude`, `planner-cli connect codex`, `planner-cli connect gemini`, `planner-cli connect cursor` of `planner-cli connect claude-desktop`. Die voegt de server `openaec-planner` toe en laat je andere servers staan. Start daarna een nieuwe sessie in je client; sluit Claude Desktop helemaal af en start hem opnieuw.
- **Windsurf** gebruikt `mcpServers` in `~/.codeium/windsurf/mcp_config.json`. Open de MCP-instellingen van je client als de plek anders is.
- **GitHub Copilot in VS Code** gebruikt `servers` en `type` op `stdio` in `mcp.json` van je gebruikersprofiel.
- **Andere clients** die lokale programma's starten, gebruiken dezelfde gegevens. Kies *MCP (stdio)*: de opdracht is `planner-cli` met het ene argument `mcp`.

Voeg alleen de nieuwe server toe. Herlaad je client en vraag welke tools hij ziet: dat horen er twee te zijn, `planner_command_search` en `planner_command_run`.

**Eerder een oudere versie gekoppeld?** Haal de oude server `open-planner-studio` weg uit de MCP-instellingen van je client: die startte een Node-server die niet meer bestaat. Verwijder in Claude Desktop ook de extensie *Open Planner Studio* bij *Instellingen › Extensies*. `planner-cli connect` voegt de nieuwe server `openaec-planner` toe, maar laat de oude staan.

## Wanneer je dit nodig hebt

Je wilt dat een MCP-client je planning leest, analyseert of aanpast. Bijvoorbeeld om een eerste WBS te laten opstellen, taken te laten corrigeren of het kritieke pad te laten uitleggen. Dat gaat via het **Model Context Protocol** (MCP): een standaard waarmee een AI-programma, de **MCP-client**, tools van een ander programma gebruikt. Daarvoor hoort bij de desktopapp het programma `planner-cli`. Je MCP-client start het als `planner-cli mcp`. Het biedt twee tools: `planner_command_search` zoekt de opdrachten op, en `planner_command_run` voert ze uit. Met de opdrachten leest en wijzigt de MCP-client taken, relaties, resources, kalenders, baselines, documenten en bestanden. Welke opdrachten er zijn en wat ze weigeren, staat in [Opdrachten voor een MCP-client](docs://ref-ai-tools). Staat de app open, dan werkt de MCP-client in het project dat je open hebt, niet in een kopie: een taak die hij toevoegt, staat meteen in de Gantt. Hij gebruikt dezelfde berekening en dezelfde *Ongedaan*-geschiedenis als jij.

`planner-cli` hoort alleen bij de desktopapp. In de browser is er geen MCP-server. Toon je het tabblad *MCP* in de browser, dan zijn *Nu backup maken* en *Backup-map openen* grijs.

## Stappen

### 1. Kiezen wat een AI mag

1. Kies *Instellingen › Project › App-instellingen*. Je kunt ook *Bestand › App-instellingen* kiezen, of het tandwiel bovenaan.
2. Kies links de groep *Geavanceerd*. Bij [Toegang voor AI](settings://aiAccess) kies je wat een AI überhaupt mag. Dat geldt voor elke AI op deze computer, ook als de app dicht is:

- *AI mag deze app gebruiken*: standaard aan. Staat het uit, dan krijgt elke AI die via `planner-cli mcp` verbindt een foutmelding. Een losse sessie die je zelf start met `--headless`, `--in`, `--read-root` of `--write-root` (zie *Zonder de app* hieronder) valt niet onder deze instellingen: daar noem je het bestand en de mappen zelf.
- *Als de app dicht is*: *De app starten* (de standaard) start de app, en de AI werkt daar. Met *Zonder venster werken* werkt de AI op bestanden zonder de app. Met *Niets doen* krijgt de AI de melding dat de app dicht is.
- *Openen uit* en *Opslaan in*: de mappen waarin een AI bestanden opent en opslaat. Hij opent bestanden uit beide mappen en slaat alleen op in *Opslaan in*. Leeg betekent je map Documenten. Kies een andere met *Map kiezen*, of ga terug met *Documenten gebruiken*. Dit beperkt alleen de AI: zelf open en sla je op waar je wilt.

Gebruik je de OpenAEC-launcher, dan beslist die dit voor alle OpenAEC-apps. De knoppen zijn dan grijs, met de tekst *De OpenAEC-launcher beslist dit voor alle OpenAEC-apps.* De app bewaart je keuze in het bestand `planner/agents.json` in de instellingenmap van OpenAEC: `%APPDATA%\OpenAEC` op Windows, `~/Library/Application Support/OpenAEC` op macOS en `~/.config/openaec` op Linux.

3. Zet in dezelfde groep [Tabblad MCP tonen](settings://aiMode) aan. Het tabblad *MCP* verschijnt in het lint, met het venster om te verbinden, de veiligheidsknoppen en het activiteitenpaneel. Dit toont alleen het tabblad: een AI mag de app gebruiken zoals je bij *Toegang voor AI* koos, ook als het tabblad verborgen is.

### 2. De MCP-client koppelen

1. Klik op het tabblad *MCP* op *Verbinden*. Het venster *Verbindingsgegevens* gaat open.
2. Kopieer de prompt en plak hem in je assistent, of klap *Zelf instellen* open en kies je client (zie *Zelf instellen* hierboven).

De MCP-client bereikt de app via `planner-cli` op je eigen computer. Er is geen poort, wachtwoord of token dat je moet beheren. De app stuurt zelf niets naar buiten. Wat de MCP-client met je planning doet, bijvoorbeeld wat zijn aanbieder ermee doet, valt buiten de app.

Bij elke opdracht kiest `planner-cli` opnieuw waar die draait:

- *De app staat open*: de opdracht werkt in het plan dat in de app openstaat. Je ziet elke wijziging meteen in de app.
- *De app staat dicht*: `planner-cli` doet wat je bij *Als de app dicht is* koos (stap 1). Met *De app starten* start hij de app en werkt de MCP-client daar. Met *Zonder venster werken* werkt hij op een planningsbestand in de mappen bij *Toegang voor AI*. Een wijziging staat in het bestand als de MCP-client het bestand opslaat. Vraagt tien minuten niemand iets, dan probeert `planner-cli` ook elk gewijzigd document in zijn eigen bestand op te slaan, en stopt. Een planning die nog geen bestand heeft, of waarvan hij het bestand niet mag schrijven (bijvoorbeeld een die alleen in *Openen uit* staat), blijft met zijn wijzigingen bewaard, en de app neemt hem over als je die opent. Met *Niets doen* krijgt de MCP-client de melding dat de app dicht is.

Gaat de app open of dicht terwijl de MCP-client werkt, dan geeft `planner-cli` het open document door, zodat er geen werk verloren gaat.

De app houdt een lijst van zijn open bestanden bij in `mcp/open-files.json` in de gegevensmap van de app. Zolang de app draait, overschrijft `planner-cli` zonder venster geen bestand dat de app open heeft, en ook geen ander bestaand bestand, ook niet een bestand dat je net hebt geopend en dat nog niet in de lijst staat. Een nieuw bestand mag wel. Lezen mag ook: de MCP-client ziet dan de versie op schijf, zonder je wijzigingen die nog niet zijn opgeslagen.

### 3. Zien wat de MCP-client doet

1. Klik onder *Activiteit* op *Activiteitenpaneel*. In de zijkolom gaat het paneel *MCP-activiteit* open.
2. Elke aanroep van een assistent staat op een regel, de nieuwste bovenaan: tijd, de opdrachten waar hij om vroeg, hoe lang het duurde en of het lukte. Een aanroep die mislukte, voerde geen van zijn opdrachten uit, of alleen die zijn fout noemt. Klik op een regel om *Argumenten* en *Antwoord* uit te klappen.
3. Met *Wissen* maak je de lijst leeg. Het paneel bewaart de laatste 500 aanroepen. Zolang er niets is gebeurd, staat er *Nog geen MCP-activiteit. Opdrachten van een assistent verschijnen hier.*

### 4. Grenzen stellen

Onder *Veiligheid* staan de knoppen waarmee je de MCP-client begrenst:

- *Pauzeren*: de MCP-client mag tijdelijk niets wijzigen, lezen mag nog wel. De knop wordt *Hervatten*.
- *Alleen lezen*: alle opdrachten die iets wijzigen, worden geweigerd zolang dit aanstaat.
- *Auto-backup: aan*: vóór de eerste wijziging van de MCP-client in een document schrijft de app een backup in IFC of IFCX. Dit staat standaard aan. Met de knop zet je het uit, en dan staat er *Auto-backup: uit*. Dit gebeurt één keer per document elke keer dat je de app start.
- *Nu backup maken*: maakt meteen een backup van het actieve document. Daarna staat er *Backup gemaakt:* met de bestandsnaam.
- *Backup-map openen*: opent de map met de backups.

De backups staan in de map `ai-backups` in de gegevensmap van de app. De app houdt de recente backups en dunt oudere uit; hoe precies, staat in [Opdrachten voor een MCP-client](docs://ref-ai-tools).

### 5. De MCP-client goed laten plannen

Een MCP-client plant pas goed als hij de planningsregels kent. Dit doe je zelf:

1. **Niets doen voor het begin.** Bij het verbinden vertelt `planner-cli mcp` de MCP-client hoe hij begint, in het veld `instructions` van de MCP-handdruk: `document.inspect` leest het open document en `app.folders` zegt waar hij bestanden mag openen en opslaan. Of je client dat in de systeemprompt zet, hangt van de client af.
2. **De gids laten lezen.** De koppelprompt uit het venster *Verbindingsgegevens* vraagt de MCP-client de gids te lezen met de opdracht `guide.get`. Gebruik je de prompt niet, vraag het dan zelf: *Lees eerst de planningsgids met de opdracht guide.get, voordat je iets wijzigt.* Je kunt de gids zelf lezen op `https://open-planner-studio.open-aec.com/agent/planning-guide.md`.
3. **Optionele skills.** Vraag de MCP-client `guide.get` uit te voeren met `part` op `skill`. Sla elk bestand op als `<name>/SKILL.md` in de skillmap van je eigen client. Ondersteunt die geen skills, dan kan hij de teksten rechtstreeks lezen.

Je kunt de twee bestanden ook downloaden van `https://open-planner-studio.open-aec.com/skills/goed-plannen/SKILL.md` en `https://open-planner-studio.open-aec.com/skills/progress-update/SKILL.md`. Staat *goed-plannen* er nog van een oudere versie van de app, vervang hem dan: die oude tekst is Nederlands en verwijst naar het Help-artikel in plaats van naar de gids voor MCP-clients.

Of de MCP-client de gids echt heeft gelezen, zie je in het *Activiteitenpaneel*: er staat dan een regel met `guide.get` die lukte. Het antwoord dat hij op het laatst geeft, hoort een lijst aannames te bevatten: geschatte duren, gekozen opdeling, relaties die hij zelf legde en elke constraint die hij zette. Mist die lijst, vraag erom. Na een voortgangsupdate volgens *progress-update* hoort het antwoord de statusdatum, de nieuwe einddatum en de afwijking ten opzichte van de baseline te noemen.

## Valkuilen en wat de app dan doet

**De MCP-client wijzigt iets dat je wilt terugdraaien.** Elke wijziging van de MCP-client is een stap die je met *Ongedaan* (Ctrl+Z) terugdraait. Voert de MCP-client meerdere opdrachten in één aanroep uit, dan is alles wat die aanroep in een document verandert één stap: één keer *Ongedaan* draait het in zijn geheel terug. Het project staat daarna als niet opgeslagen. Na een wijziging staat de planning weer berekend, dus je hoeft zelf geen F5 te drukken.

**De app weigert een aanroep van de MCP-client.** Bij *Pauzeren* en *Alleen lezen* weigert de app alle wijzigingen en blijft lezen mogelijk, ook met het doorrekenen van een verouderde planning. Zit je zelf midden in een bewerking, zoals een balk slepen of typen in een veld, dan krijgt de MCP-client de datums van vóór je bewerking met een melding dat ze verouderd zijn. Een dialoog die je open hebt, houdt de MCP-client niet tegen: hij kan lezen en wijzigen terwijl jij de dialoog invult. Alleen een paar opdrachten wachten tot je hem sluit, zoals een ander document openen, ongedaan maken of een dialoog openen of sluiten, en elke wijziging wacht terwijl de app een document sluit of afsluit. De MCP-client krijgt dan een foutmelding die zegt waarom, met de interne naam van wat openstaat, bijvoorbeeld `showTaskDialog`.

**Je wisselt van tabblad terwijl de MCP-client werkt.** De MCP-client werkt op het document waarop zijn eerste wijziging landde. Wissel jij intussen van tabblad, dan weigert de app zijn volgende wijziging totdat hij bevestigt dat hij op het andere tabblad wil werken. Zo belandt er niets in het verkeerde project. Opent of dupliceert de MCP-client zelf een document, dan werkt hij daarna in dat nieuwe document.

**De MCP-client schrijft of opent een bestand.** De MCP-client kan de planning in haar eigen bestand opslaan, onder een nieuwe naam opslaan, een kopie als IFC-bestand wegschrijven en een planningsbestand openen als nieuw tabblad. Hij opent alleen bestanden uit de mappen *Openen uit* en *Opslaan in*, en slaat alleen op in *Opslaan in* (stap 1). Welke mappen dat zijn, vertelt de opdracht `app.folders` hem. Behalve het eigen bestand van de planning overschrijft hij een bestaand bestand alleen als hij daar uitdrukkelijk om vraagt, en *Opslaan als* vervangt nooit een bestaand bestand.

**Het tabblad *MCP* is weg.** *Tabblad MCP tonen* staat uit. Zet het aan bij stap 1. Een MCP-client kan de app nog steeds gebruiken.

**De assistent vindt `planner-cli` niet.** Kies *MCP › Verbinden*: is de opdracht nog niet geïnstalleerd, dan zegt het venster dat, met *Installeren*. Open anders een nieuwe terminal, of start je assistent opnieuw: een programma dat al draaide vóór de installatie, ziet het nieuwe PATH nog niet. Bij de snap heet de opdracht `open-planner-studio.planner-cli`.

## Zonder de app

Met *Zonder venster werken* bij *Als de app dicht is* (stap 1) werkt `planner-cli` op bestanden in de mappen bij *Toegang voor AI* terwijl de app dicht is. Wil je altijd los van de app op bestanden werken, ook als die openstaat? Start dan `planner-cli mcp --headless` met `--read-root "<MAP>"` en `--write-root "<MAP>"`: hij leest en schrijft dan alleen in die mappen, in een eigen document. Met `--in "<BESTAND>"` start hij met dat bestand open.

Vraag je assistent een planning te openen zoals `~/Documents/plan.ifc`. Hier betekent `~` je thuismap. Wijzigingen verschijnen niet in de Gantt en zijn in de app niet ongedaan te maken. Vraag je assistent het resultaat op te slaan voordat hij stopt.

Vóór de eerste wijziging per document maakt `planner-cli` een MCP-backup, net als de app. Een MCP-client die een pad buiten die mappen kiest, ook via een snelkoppeling (symbolische link), krijgt een weigering. Staat de app open, dan overschrijft `planner-cli` zonder venster geen bestaand bestand.

## Zie ook

- [Feedback geven](docs://howto-feedback-geven): loopt de koppeling anders dan hier staat, meld het dan.
- [Opdrachten voor een MCP-client](docs://ref-ai-tools): alle opdrachten per groep, de foutcodes en hoe lang backups bewaard blijven.
- [App-instellingen](docs://ref-instellingen): de MCP-instellingen.
