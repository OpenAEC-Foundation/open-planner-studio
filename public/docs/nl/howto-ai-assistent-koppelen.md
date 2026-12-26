# Een MCP-client koppelen

Doel: een MCP-client laten meelezen en meewerken aan je planning, met zicht op wat hij doet en met grenzen die je zelf bepaalt.

## Je assistent laten verbinden

Kies *MCP › Verbinden › Prompt kopiëren* of kopieer de prompt hieronder. Plak hem in een nieuw gesprek met je lokale assistent. Die stelt de koppeling in en test hem. Je programma kan nog om toestemming of een herstart vragen. Een agent in de cloud kan je lokale bridge niet rechtstreeks bereiken.

```prompt
Koppel Open Planner Studio aan het programma waarin ik dit gesprek voer. Voer de installatie en test zelf uit. Bepaal de lokale MCP-client aan de hand van de omgeving. Behoud mijn instellingen en hergebruik een bestaande koppeling. Vraag, lees of toon geen tokens of wachtwoorden.

Gebruik de officiële release via https://api.github.com/repos/OpenAEC-Foundation/open-planner-studio/releases/latest en controleer de SHA-256 als die beschikbaar is. Gebruik in Claude Desktop het .mcpb-bestand. Voor andere lokale clients met stdio volg je deze stappen.
1. Gebruik Node.js 22 of nieuwer. Ontbreekt het, installeer dan zo mogelijk een officiële versie voor deze gebruiker zonder andere installaties te vervangen.
2. Pak open-planner-studio-mcp-<version>.zip uit in een aparte blijvende map. Ontbreekt de server-ZIP, pak dan het .mcpb-bestand uit als ZIP.
3. Voeg open-planner-studio toe via de MCP-instellingen van deze client. Gebruik het absolute pad naar node als opdracht, het absolute pad naar server/index.mjs als enige argument. Laat OPS_MCP_ROOT weg: de planner gebruikt dan de mappen die ik in de app kies. Gebruik in T3 Code t3_mcp_server_update, in Codex CLI codex mcp add en in andere clients hun eigen installatiemethode.

Herlaad de koppeling en roep via deze client planner_command_run aan met de opdracht guide.get. Wijzig geen planning. Meld een mislukte aanroep als fout. Controleer bij succes data.connectionMode.
- app betekent dat de desktopapp antwoordt. Noem de titel van het actieve document uit envelope.documentTitle.
- headless betekent dat alleen de zelfstandige planner antwoordt. Roep app.folders aan en noem de mappen die hij mag gebruiken.
- Ontbreekt dit veld, meld dan dat toegang tot het open plan nog niet is bevestigd. Leid die toegang nooit af uit alleen een geslaagde aanroep of een documentnaam.

Bij headless of een ontbrekend veld wil ik de verbinding met de desktopapp controleren. Vraag me om MCP › Bridge starten te kiezen als de bridge nog niet draait. Roep daarna de gids nog één keer aan. Bevestig toegang tot het open plan alleen als data.connectionMode gelijk is aan app.

Vraag mij alleen om een noodzakelijke handeling die je zelf niet kunt uitvoeren, zoals toestemming of een herstart. Ondersteunt de client alleen HTTP, gebruik dan MCP › Verbinden › Zelf instellen of via HTTP verbinden › MCP (Streamable HTTP) en laat me de authenticatie rechtstreeks in de client instellen.
```

## Zelf een lokale server instellen

Pak `open-planner-studio-mcp-<version>.zip` van de nieuwste release (`https://github.com/OpenAEC-Foundation/open-planner-studio/releases/latest`) uit. Laat beide bestanden in de map `server` bij elkaar staan. Gebruik Node.js 22 of nieuwer. De server vindt de actieve bridge zelf. Zonder bridge doet hij wat je bij *Als de app dicht is* kiest (stap 1).

- **Cursor** gebruikt `mcpServers` in `~/.cursor/mcp.json`.
- **Windsurf** gebruikt `mcpServers` in `~/.codeium/windsurf/mcp_config.json`. Open de MCP-instellingen van je client als de locatie afwijkt.
- **Codex** gebruikt `[mcp_servers.open-planner-studio]` in het actieve `config.toml`, standaard `~/.codex/config.toml`.
- **GitHub Copilot in VS Code** gebruikt `servers` en `type` gelijk aan `stdio` in het bestand `mcp.json` van je gebruikersprofiel.
- **Claude Code** kan de opdracht uit *Verbinden* gebruiken. **Claude Desktop** heeft een eigen installatiebestand, zie stap 3.
- **Andere clients** die lokale programma's starten gebruiken dezelfde gegevens. Kies *MCP (stdio)* en neem de opdracht, het argument en de omgevingsvariabele over in het formaat van je client.

Vul in het venster het volledige pad naar het Node-programma in (bijvoorbeeld `C:/Program Files/nodejs/node.exe`) en de uitgepakte map. Laat *Werkmap (mag leeg)* leeg: de server gebruikt dan de mappen bij *Toegang voor AI*. Met `node -p "process.execPath"` vind je het Node-programma in je terminal. Plak de paden zonder extra aanhalingstekens in de velden. Kopieer daarna het gegenereerde voorbeeld. Voeg alleen de nieuwe server toe. Herlaad je client en vraag welke tools hij ziet: dat horen er twee te zijn, `planner_command_search` en `planner_command_run`. Wil je uitsluitend met bestanden werken, ga dan naar *Zonder de app*.

## Wanneer je dit nodig hebt

Je wilt dat een MCP-client je planning leest, analyseert of aanpast. Bijvoorbeeld een eerste opzet van een WBS laten maken, taken corrigeren of het kritieke pad laten uitleggen. Dat werkt via het **Model Context Protocol** (MCP): een standaard waarmee een AI-programma, de **MCP-client**, gereedschappen van een ander programma kan gebruiken. Open Planner Studio draait daarvoor een kleine server op je eigen computer, de **bridge**. Die biedt twee gereedschappen (tools) aan: `planner_command_search` geeft de opdrachten, en `planner_command_run` voert ze uit. Met de opdrachten leest en wijzigt de MCP-client taken, relaties, resources, kalenders, baselines, documenten en bestanden. Welke opdrachten er zijn en wat ze weigeren, staat in [Opdrachten voor een MCP-client](docs://ref-ai-tools). De MCP-client werkt in het project dat je open hebt, niet in een kopie: een taak die hij toevoegt, zie je meteen in de Gantt. Hij gebruikt dezelfde berekening en dezelfde *Ongedaan*-geschiedenis als jij.

De bridge werkt alleen in de desktop-app. Sta je de MCP-koppeling in de browser toe, dan zie je het tabblad *MCP* wel, maar de knop *Bridge starten* is grijs met de tekst *De bridge werkt alleen in de desktop-app.* Voor een lokale server zonder bridge kun je bovenstaande stappen gebruiken. In de browser zijn ook *Nu backup maken* en *Backup-map openen* grijs.

## Stappen

### 1. De MCP-koppeling toestaan

1. Kies *Instellingen › Project › App-instellingen*. Je kunt ook *Bestand › App-instellingen* kiezen, of het tandwiel bovenaan.
2. Kies links de groep *Geavanceerd* en zet [MCP-koppeling toestaan](settings://aiMode) aan. Het tabblad *MCP* verschijnt in het lint.
3. Wil je dat de bridge meteen live is zodra de app start, zet dan ook *Bridge automatisch starten* aan. Dat schakelt alleen als de MCP-koppeling aanstaat en werkt alleen in de desktop-app. Standaard staat het uit, want een poort openen is een bewuste keuze.

Zet je de MCP-koppeling uit, dan stopt de bridge en verdwijnt het tabblad *MCP*.

In dezelfde groep *Geavanceerd* kies je bij [Toegang voor AI](settings://aiAccess) wat een AI überhaupt mag. Dat geldt voor elke AI op deze computer, ook als de app dicht is en als de MCP-koppeling uit staat:

- *AI mag deze app gebruiken*: staat standaard aan. Staat het uit, dan krijgt elke AI een fout, ook via de Claude Desktop-extensie en de lokale server.
- *Als de app dicht is*: *De app starten* (de standaard) start de app met de bridge aan. Stond de MCP-verbinding uit, dan zet de app die aan, zodat je het tabblad *MCP* ziet. Met *Zonder venster werken* werkt de AI op bestanden zonder de app. Met *Niets doen* krijgt de AI de melding dat de app dicht is.
- *Openen uit* en *Opslaan in*: de mappen waarin een AI bestanden opent en opslaat. Hij opent bestanden uit beide mappen en slaat alleen op in *Opslaan in*. Leeg betekent je map Documenten. Kies een andere met *Map kiezen*, of ga terug met *Documenten gebruiken*. Dit beperkt alleen de AI: zelf open en sla je op waar je wilt.

Gebruik je de OpenAEC-launcher, dan beslist die dit voor alle OpenAEC-apps. De knoppen zijn dan grijs, met de tekst *De OpenAEC-launcher beslist dit voor alle OpenAEC-apps.* De app bewaart je keuze in het bestand `planner/agents.json` in de instellingenmap van OpenAEC: `%APPDATA%\OpenAEC` op Windows, `~/Library/Application Support/OpenAEC` op macOS en `~/.config/openaec` op Linux.

### 2. De bridge starten

1. Ga naar het tabblad *MCP* en klik bij *Server* op *Bridge starten*.
2. Kijk naar de status naast de knop. Die zegt *Uit*, *Actief op poort 3877*, *Poort 3877 bezet* of *Fout*. Lukt het starten, dan staat er *Actief op poort 3877* en heet de knop *Bridge stoppen*. Bij *Poort 3877 bezet* of *Fout* blijft de knop *Bridge starten*; zie de valkuilen.

De bridge luistert alleen op je eigen computer, op één poort. Standaard is dat 3877. In de groep *Verbinding* kun je bij *Poort* een andere kiezen, maar alleen als de bridge gestopt is. De verbinding is gewone HTTP op je eigen computer. De app stuurt zelf niets naar buiten. Wat de MCP-client met je planning doet, bijvoorbeeld wat zijn aanbieder ermee doet, valt buiten de app.

### 3. De MCP-client koppelen

1. Klik bij *Verbinding* op *Verbinden*. Het venster *Verbindingsgegevens* opent.
2. Klik op *Prompt kopiëren* en plak de tekst in je lokale assistent. Voor een voorbeeld per client open je *Zelf instellen of via HTTP verbinden*.
3. Kies *MCP (Streamable HTTP)* voor een rechtstreekse verbinding met de actieve bridge. Deze werkt alleen zolang de bridge draait.

**Let op.** Het oog toont of verbergt het token. De kopieerknoppen bij *Authenticatie*, *Configuratiefragment* en *Koppelprompt* kopiëren het echte token. Houd het buiten chatdiensten, gedeelde bestanden en versiebeheer.

- *Endpoint* en *Authenticatie*: de losse gegevens. Het endpoint is `http://localhost:3877/mcp` met transport *streamable HTTP*. Bij elke aanvraag hoort een header `Authorization: Bearer` gevolgd door je token. Je client moet ook MCP-sessies ondersteunen: de bridge geeft bij het verbinden een sessiecode in de header `Mcp-Session-Id`, en weigert elke latere aanvraag zonder die code. Claude Code en `mcp-remote` doen dat vanzelf.

**Na een update van de app opnieuw verbinden.** Was je MCP-client al verbonden met een oudere versie van de app, dan stuurt hij nog geen sessiecode mee en weigert de bridge elke aanvraag. Verbind daarom opnieuw na de update: start in Claude Code een nieuwe sessie, en sluit Claude Desktop helemaal af en start het opnieuw.

**Claude Code.** Het configuratiefragment past direct in Claude Code. Geef in een terminal deze opdracht, met je eigen token in plaats van `<token>`:

```
claude mcp add --transport http open-planner-studio http://localhost:3877/mcp --header "Authorization: Bearer <token>"
```

Je kunt het fragment ook in het bestand `.mcp.json` in je projectmap zetten. Zet dat bestand dan niet in git, want het token geeft toegang tot je plan. Een server uit `.mcp.json` moet je de eerste keer goedkeuren in Claude Code.

**Claude Desktop.** Voor Claude Desktop is er een extensie: het bestand `open-planner-studio-<versie>.mcpb`. Claude Desktop installeert het met een dubbelklik. Je hebt er geen Node.js voor nodig. De extensie werkt met de app en zonder de app. Sneller gaat het met de prompt bovenaan dit artikel; hieronder staan de stappen met de hand.

1. Download het `.mcpb`-bestand bij de nieuwste release: `https://github.com/OpenAEC-Foundation/open-planner-studio/releases/latest`.
2. Dubbelklik op het bestand. Claude Desktop opent en toont de extensie *Open Planner Studio*. Installeer hem. Werkt dubbelklikken niet, open dan in Claude Desktop *Settings › Extensions* en installeer het bestand daar.
3. Zet de extensie aan en begin een nieuw gesprek. Vraag Claude welke tools van Open Planner Studio hij ziet: dat horen er twee te zijn, `planner_command_search` en `planner_command_run`.

Een token of een poort vul je niet in: zolang de bridge draait, vindt de extensie de app zelf. Bij elke vraag van Claude kiest de extensie opnieuw:

- *De app staat open en de bridge draait*: Claude werkt in het plan dat open is in de app. Je ziet elke wijziging meteen in de app.
- *De app staat dicht, of de bridge staat uit*: de extensie doet wat je bij *Als de app dicht is* kiest (stap 1). Met *De app starten* start ze de app met de bridge aan en werkt Claude daar. Staat de app open met de bridge uit, dan krijgt Claude een melding die jou vraagt de bridge te starten. Zie je het tabblad *MCP* niet, zet dan eerst *MCP-koppeling toestaan* aan bij *Instellingen › Geavanceerd*. Met *Zonder venster werken* werkt Claude op een planningsbestand in de mappen bij *Toegang voor AI*. Een wijziging staat pas in het bestand als Claude het bestand opslaat. Automatisch opslaan is er niet. Staat de app open, dan overschrijft Claude geen bestaand bestand, maar slaat het op onder een nieuwe naam. Met *Niets doen* krijgt Claude de melding dat de app dicht is.

Gaat de app open of dicht terwijl Claude werkt, dan wisselt de extensie en meldt dat aan Claude. Claude kiest of opent daarna eerst het plan opnieuw, en wijzigt pas dan iets. Heeft Claude zonder de app nog wijzigingen die niet zijn opgeslagen, dan blijft de extensie zonder de app werken tot Claude ze heeft opgeslagen. Zo gaat er geen werk verloren. Kan de extensie de app niet bereiken en mag ze die niet starten of zonder de app werken, dan ziet Claude alleen de tool `open_planner_studio_status`, met een melding wat je moet doen.

**Claude Desktop zonder extensie.** Kun je de extensie niet gebruiken, koppel Claude Desktop dan met het externe hulpprogramma `mcp-remote`. Het configuratiefragment past niet direct in Claude Desktop: in het bestand `claude_desktop_config.json` noem je een programma dat Claude Desktop zelf start, geen adres. Voor `mcp-remote` heb je Node.js nodig. Kies in Claude Desktop *Settings › Developer › Edit Config*, zet dit in het bestand (met je eigen token) en start Claude Desktop opnieuw:

```
{
  "mcpServers": {
    "open-planner-studio": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3877/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

Het token staat bewust in `env` en niet in `args`: op Windows breekt Claude Desktop een argument met een spatie. Een *custom connector* in Claude (*Customize › Connectors*) werkt niet met de bridge. Claude verbindt dan vanuit de cloud van Anthropic, en die kan de bridge op je eigen computer niet bereiken.

In de groep *Verbinding* staat ook het veld *Token*. Dat is een lange, willekeurige code die de app voor je maakt en op deze computer bewaart. In het venster staat *Dit token geeft toegang tot het geopende plan. Deel het niet met anderen.* Met het pictogram *Nieuw token* maak je een nieuw token. De app vraagt eerst *Een nieuw token maken verbreekt alle bestaande koppelingen. Doorgaan?* Draait de bridge, dan herstart hij met het nieuwe token en werkt het oude niet meer.

**Hoe de extensie de app vindt.** Zolang de bridge draait, schrijft de desktop-app de poort en het token in het bestand `mcp/runtime.json` in de gegevensmap van de app. De extensie voor Claude Desktop leest dat bestand bij elke vraag. Op Linux en macOS kan alleen jouw gebruikersaccount het bestand lezen. Op Windows beschermt de standaard-ACL van je profielmap het bestand; dat controleert de app niet apart. Stop je de bridge of zet je de MCP-koppeling uit, dan verwijdert de app het bestand. Daarnaast houdt de app in `mcp/open-files.json` bij welke bestanden open staan, ook als de MCP-koppeling uit staat. Zolang dat bestand er is, overschrijven de extensie en de headless MCP-server geen enkel bestaand bestand, ook niet een bestand dat je net opende en dat nog niet in de lijst staat. Een nieuw bestand mag wel. Lezen mag ook: Claude ziet dan de versie op schijf, zonder je wijzigingen die nog niet zijn opgeslagen.

### 4. Zien wat de MCP-client doet

1. Klik bij *Activiteit* op *Activiteitenpaneel*. In de zijkolom opent het paneel *MCP-activiteit*.
2. Elke aanroep van de bridge staat op een regel, de nieuwste bovenaan: tijdstip, wat er gebeurde, hoe lang het duurde, en of het lukte of niet. Klik op een regel om *Argumenten* en *Antwoord* uit te klappen.
3. Met *Wissen* leeg je de lijst. Het paneel bewaart de laatste 500 aanroepen. Zolang er niets is gebeurd, staat er *Nog geen MCP-activiteit. Aanroepen van de bridge verschijnen hier.*

Met de MCP-koppeling aan staat rechtsonder in de statusbalk een bolletje met *MCP*. De kleur laat de status van de bridge zien, en een klik erop brengt je naar het tabblad *MCP*.

### 5. Grenzen stellen

Bij *Veiligheid* staan de knoppen waarmee jij de MCP-client begrenst:

- *Pauzeren*: de MCP-client mag tijdelijk niets wijzigen, lezen mag nog wel. De bridge blijft actief. De knop wordt *Hervatten*.
- *Alleen lezen*: alle wijzigende opdrachten worden geweigerd zolang dit aanstaat.
- *Auto-backup: aan*: vóór de eerste wijziging van de MCP-client in een document schrijft de app een backup in IFC of IFCX. Dat staat standaard aan. Met de knop schakel je het uit, en dan staat er *Auto-backup: uit*. Dat gebeurt één keer per document per keer dat je de bridge start.
- *Nu backup maken*: maakt meteen een backup van het actieve document. Daarna staat er *Backup gemaakt:* met de bestandsnaam.
- *Backup-map openen*: opent de map met de backups.

De backups staan in de map `ai-backups` in de gegevensmap van de app. De app houdt de recente backups en dunt oudere uit; hoe precies, staat in [Opdrachten voor een MCP-client](docs://ref-ai-tools).

### 6. De MCP-client goed laten plannen

Een MCP-client plant pas goed als hij de planningsregels kent. Dit doe je zelf:

1. **Niets doen voor de kernregels.** Ze komen vanzelf mee bij het verbinden: de bridge stuurt ze in het veld `instructions` van de MCP-handdruk. Of je client ze in de systeemprompt zet, hangt van de client af.
2. **De gids laten lezen.** De koppelprompt uit het venster *Verbindingsgegevens* vraagt de MCP-client de gids te lezen met de opdracht `guide.get`. Gebruik je de prompt niet, vraag het dan zelf: *Lees eerst de planningsgids met de opdracht guide.get, voordat je iets wijzigt.* Je kunt de gids zelf lezen op `https://open-planner-studio.open-aec.com/agent/planning-guide.md`.
3. **Optionele skills.** Vraag de MCP-client `guide.get` uit te voeren met `part` op `skill`. Sla elk bestand op als `<name>/SKILL.md` in de skillmap van je eigen client. Ondersteunt die geen skills, dan kan hij de teksten rechtstreeks lezen.

Je kunt de twee bestanden ook downloaden van `https://open-planner-studio.open-aec.com/skills/goed-plannen/SKILL.md` en `https://open-planner-studio.open-aec.com/skills/progress-update/SKILL.md`. Staat *goed-plannen* er nog van een oudere versie van de app, vervang hem dan: die oude tekst is Nederlands en verwijst naar het Help-artikel in plaats van naar de gids voor MCP-clients.

Of de MCP-client de gids echt heeft gelezen, zie je in het *Activiteitenpaneel*: er staat dan een aanroep van `guide.get`. Het antwoord dat hij op het laatst geeft, hoort een lijst aannames te bevatten: geschatte duren, gekozen opdeling, relaties die hij zelf legde en elke constraint die hij zette. Mist die lijst, vraag erom. Na een voortgangsupdate volgens *progress-update* hoort het antwoord de statusdatum, de nieuwe einddatum en de afwijking ten opzichte van de baseline te noemen.

## Valkuilen en wat de app dan doet

**De MCP-client wijzigt iets dat je wilt terugdraaien.** Elke wijziging van de MCP-client is een stap die je met *Ongedaan* (Ctrl+Z) terugdraait. Voert de MCP-client meerdere opdrachten in één aanroep uit, dan is alles wat die aanroep in een document verandert één stap: één keer *Ongedaan* draait het in zijn geheel terug. Het project staat daarna als niet opgeslagen. Na een wijziging staat de planning weer berekend, dus je hoeft zelf geen F5 te drukken.

**De app weigert een aanroep van de MCP-client.** Bij *Pauzeren* en *Alleen lezen* weigert de app alle wijzigingen en blijft lezen mogelijk, ook met het doorrekenen van een verouderde planning. Zit je zelf midden in een bewerking, zoals een balk slepen of typen in een veld, dan krijgt de MCP-client de datums van vóór je bewerking met een melding dat ze verouderd zijn. Een dialoog die je open hebt, houdt de MCP-client niet tegen: hij kan lezen en wijzigen terwijl jij de dialoog invult. Alleen een paar opdrachten wachten tot je hem sluit, zoals een ander document openen, ongedaan maken of een dialoog openen of sluiten, en elke wijziging wacht terwijl de app een document sluit of afsluit. De MCP-client krijgt dan een foutmelding die zegt waarom, met de interne naam van wat openstaat, bijvoorbeeld `showTaskDialog`.

**Je wisselt van tabblad terwijl de MCP-client werkt.** De MCP-client werkt op het document waarop zijn eerste wijziging landde. Wissel jij intussen van tabblad, dan weigert de app zijn volgende wijziging totdat hij bevestigt dat hij op het andere tabblad wil werken. Zo belandt er niets in het verkeerde project. Opent of dupliceert de MCP-client zelf een document, dan werkt hij daarna in dat nieuwe document.

**De MCP-client schrijft of opent een bestand.** De MCP-client kan de planning in haar eigen bestand opslaan, onder een nieuwe naam opslaan, een kopie als IFC-bestand wegschrijven en een planningsbestand openen als nieuw tabblad. Hij opent alleen bestanden uit de mappen *Openen uit* en *Opslaan in*, en slaat alleen op in *Opslaan in* (stap 1). Welke mappen dat zijn, vertelt de opdracht `app.folders` hem. Behalve het eigen bestand van de planning overschrijft hij een bestaand bestand alleen als hij daar uitdrukkelijk om vraagt, en *Opslaan als* vervangt nooit een bestaand bestand.

**De status is *Poort 3877 bezet*.** Een ander programma gebruikt de poort. De melding van de app staat eronder. Het poortveld blijft dan op slot (*Alleen wijzigbaar wanneer de server gestopt is.*), ook al draait de bridge niet, en een stopknop is er niet. Dat is een bekende tekortkoming. Tot die is opgelost: zet *MCP-koppeling toestaan* uit en weer aan. Dan staat de status weer op *Uit* en kun je een andere poort kiezen. Kopieer daarna de verbindingsgegevens opnieuw, want het endpoint bevat de poort.

**De client krijgt geen verbinding na een nieuw token.** Een nieuw token verbreekt alle bestaande koppelingen. Geef de client het nieuwe token, of plak het configuratiefragment opnieuw. De extensie in Claude Desktop leest het nieuwe token zelf; daar hoef je niets te doen.

**Je hebt de bridge zelf gestopt en hij start niet vanzelf.** *Bridge automatisch starten* werkt één keer per keer dat de app start. Stop je de bridge zelf, dan zet de app hem niet stilletjes weer aan.

**Het tabblad *MCP* is weg.** De MCP-koppeling staat uit. Zet hem aan bij stap 1.

**Een webpagina in je browser kan de bridge niet aanspreken.** De bridge weigert elke aanvraag die vanuit een browser komt, en elke aanvraag zonder het juiste token.

## Zonder de app

Zonder actieve bridge doen de lokale server en de Claude Desktop-extensie wat je bij *Als de app dicht is* kiest (stap 1). Met *Zonder venster werken* starten ze de planner in de mappen bij *Toegang voor AI*. Wil je altijd op schijf werken, ook wanneer de bridge draait? Start dan rechtstreeks `node "<MCP_DIR>/server/headless.mjs" --transport stdio` uit dezelfde zip. Met `--root "<WORK_DIR>"` leest en schrijft hij alleen in die ene map.

Vraag je assistent bijvoorbeeld `~/Documents/plan.ifc` te openen. Hier staat `~` voor je gebruikersmap; met `--root` is `~/plan.ifc` een bestand in die map. Je ziet wijzigingen niet in de Gantt en kunt ze niet ongedaan maken in de app. Vraag je assistent het resultaat op te slaan voordat de server stopt.

Vóór de eerste wijziging per document maakt de server een MCP-backup, net als de app. Een MCP-client die een pad buiten die mappen kiest, ook via een snelkoppeling (symbolische link), krijgt een weigering. Zolang de app open staat, overschrijft de server geen bestaand bestand.

## Zie ook

- [Feedback geven](docs://howto-feedback-geven): loopt de koppeling anders dan hier staat, meld het dan.
- [Opdrachten voor een MCP-client](docs://ref-ai-tools): alle opdrachten per groep, de foutcodes en hoe lang backups bewaard blijven.
- [App-instellingen](docs://ref-instellingen): de MCP-instellingen.
