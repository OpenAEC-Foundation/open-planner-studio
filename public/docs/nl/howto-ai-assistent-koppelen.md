# Een MCP-client koppelen

Doel: een MCP-client laten meelezen en meewerken aan je planning, met zicht op wat hij doet en met grenzen die je zelf bepaalt.

## Snel: laat Claude het regelen

Werk je met Claude Desktop of Claude Code? Dan kan Claude de koppeling zelf installeren:

1. Klik hieronder op *Prompt kopiëren*.
2. Plak de prompt in een nieuw gesprek met Claude en verstuur hem.

Claude installeert dan de extensie voor Open Planner Studio en legt onderweg uit wat hij doet. Moet jij zelf iets doen, zoals op *Install* klikken in Claude Desktop, dan zegt Claude precies welke klik. Een token heb je er niet voor nodig.

```prompt
Installeer voor mij de extensie van Open Planner Studio, zodat jij mijn bouwplanningen in Open Planner Studio kunt lezen en wijzigen. Doe zoveel mogelijk zelf. Zeg vóór elke stap in één gewone zin wat je gaat doen en waarom. Heb je mij nodig, vraag dan één ding tegelijk en wacht op mijn antwoord. Moet ik zelf iets doen, zeg dan precies welke ene klik of handeling, en waar.

Wat je moet weten:
- De extensie is één bestand, open-planner-studio-<versie>.mcpb, bij de nieuwste release: https://github.com/OpenAEC-Foundation/open-planner-studio/releases/latest. De directe link staat in https://api.github.com/repos/OpenAEC-Foundation/open-planner-studio/releases/latest (het bestand waarvan de naam eindigt op .mcpb). Het bestand is een ZIP-bestand.
- De extensie werkt met de desktop-app van Open Planner Studio en zonder de app. Staat de app open en draait de MCP-bridge, dan werk je in het plan dat open is in de app. Staat de app dicht, dan werk je op planningsbestanden in een werkmap die ik kies.
- De installatie heeft geen token en geen wachtwoord nodig. Vraag mij er niet om, en lees of toon er geen.

Draai je in Claude Desktop:
1. Kun je een bestand downloaden en openen op mijn computer, doe dat dan met het .mcpb-bestand. Kan dat niet, geef mij dan de directe downloadlink en zeg dat ik op het bestand dubbelklik als de download klaar is.
2. Claude Desktop toont dan de extensie Open Planner Studio. Zeg dat ik op Install klik. Zeg daarna dat ik bij Working folder de map met mijn planningsbestanden kies.
3. Zeg dat ik een nieuw gesprek begin en je daar vraag welke tools van Open Planner Studio je ziet.

Draai je in Claude Code:
1. Controleer of Node.js 22 of nieuwer geïnstalleerd is. Is dat niet zo, zeg dan hoe ik het installeer, en stop.
2. Vraag mij in welke map mijn planningsbestanden staan. Dat is de werkmap.
3. Download het .mcpb-bestand en pak het uit in een nieuwe, eigen map in mijn gebruikersmap. Lees daar manifest.json: server.mcp_config zegt hoe de server start. Vervang ${__dirname} door de uitgepakte map en ${user_config.workdir} door de werkmap.
4. Voer claude mcp list uit. Staat er al een server met de naam open-planner-studio, vraag dan of je hem mag vervangen. Toon zijn instellingen niet, want daar kan een token in staan.
5. Voeg de server toe voor mijn gebruikersaccount, bijvoorbeeld: claude mcp add open-planner-studio --scope user -e OPS_MCP_ROOT=<werkmap> -- node <uitgepakte map>/server/index.mjs
6. Zeg dat ik een nieuwe sessie van Claude Code start, en dat /mcp daar laat zien of open-planner-studio verbonden is.

Draai je ergens anders, zoals claude.ai in de browser, zeg dan dat dit Claude Desktop of Claude Code nodig heeft. Weet je niet waar je draait, vraag het mij.

Is de installatie klaar, leg dan in een paar zinnen uit:
- hoe ik je in de open app laat werken: kies in Open Planner Studio Instellingen › Project › App-instellingen, groep Geavanceerd, en zet MCP-koppeling toestaan aan. Klik daarna op het tabblad MCP op Bridge starten.
- dat zonder de app een wijziging pas in het bestand staat als je het opslaat, en dat je geen bestaand bestand overschrijft zolang de app open staat.
Mislukt een stap, zeg dan in één zin wat er misging en wat ik kan doen. Gok niet.
```

Doe je het liever zelf, of gebruik je een andere MCP-client? Volg dan de stappen hieronder.

## Wanneer je dit nodig hebt

Je wilt dat een MCP-client je planning leest, analyseert of aanpast. Bijvoorbeeld een eerste opzet van een WBS laten maken, taken corrigeren of het kritieke pad laten uitleggen. Dat werkt via het **Model Context Protocol** (MCP): een standaard waarmee een AI-programma, de **MCP-client**, gereedschappen van een ander programma kan gebruiken. Open Planner Studio draait daarvoor een kleine server op je eigen computer, de **bridge**. Die biedt een reeks gereedschappen (tools) aan, allemaal met een naam die begint met `planner_`: taken lezen en wijzigen, relaties, resources, kalenders, baselines, documenten en bestanden. Welke dat zijn en wat ze weigeren, staat in [MCP-tools](docs://ref-ai-tools). De MCP-client werkt in het project dat je open hebt, niet in een kopie: een taak die hij toevoegt, zie je meteen in de Gantt. Hij gebruikt dezelfde berekening en dezelfde *Ongedaan*-geschiedenis als jij.

De bridge werkt alleen in de desktop-app. Sta je de MCP-koppeling in de browser toe, dan zie je het tabblad *MCP* wel, maar de knop *Bridge starten* is grijs met de tekst *De bridge werkt alleen in de desktop-app.* De rest van dit artikel gaat over de desktop-app. In de browser zijn ook *Nu backup maken* en *Backup-map openen* grijs.

## Stappen

### 1. De MCP-koppeling toestaan

1. Kies *Instellingen › Project › App-instellingen*. Je kunt ook *Bestand › App-instellingen* kiezen, of het tandwiel bovenaan.
2. Kies links de groep *Geavanceerd* en zet [MCP-koppeling toestaan](settings://aiMode) aan. Het tabblad *MCP* verschijnt in het lint.
3. Wil je dat de bridge meteen live is zodra de app start, zet dan ook *Bridge automatisch starten* aan. Dat schakelt alleen als de MCP-koppeling aanstaat en werkt alleen in de desktop-app. Standaard staat het uit, want een poort openen is een bewuste keuze.

Zet je de MCP-koppeling uit, dan stopt de bridge en verdwijnt het tabblad *MCP*.

### 2. De bridge starten

1. Ga naar het tabblad *MCP* en klik bij *Server* op *Bridge starten*.
2. Kijk naar de status naast de knop. Die zegt *Uit*, *Actief op poort 3877*, *Poort 3877 bezet* of *Fout*. Lukt het starten, dan staat er *Actief op poort 3877* en heet de knop *Bridge stoppen*. Bij *Poort 3877 bezet* of *Fout* blijft de knop *Bridge starten*; zie de valkuilen.

De bridge luistert alleen op je eigen computer, op één poort. Standaard is dat 3877. In de groep *Verbinding* kun je bij *Poort* een andere kiezen, maar alleen als de bridge gestopt is. De verbinding is gewone HTTP op je eigen computer. De app stuurt zelf niets naar buiten. Wat de MCP-client met je planning doet, bijvoorbeeld wat zijn aanbieder ermee doet, valt buiten de app.

### 3. De MCP-client koppelen

1. Klik bij *Verbinding* op *Verbinden*. Het venster *Verbindingsgegevens* opent.
2. Kies wat je client nodig heeft, zie hieronder.
3. Het token staat verborgen. Met het oog-pictogram toon je het. De kopieerknoppen kopiëren altijd de echte waarde, ook als het scherm het token verbergt.
4. Laat de MCP-client de lijst met tools opvragen. Die controle staat ook in de koppelprompt: hij hoort de tools met het voorvoegsel `planner_` te zien; het verwachte aantal staat in de koppelprompt.

Het venster biedt vier manieren om te koppelen:

- *Laat Claude het regelen*: dezelfde prompt als bovenaan dit artikel, met de knop *Prompt kopiëren*. Dit is voor Claude Desktop en Claude Code. Je hebt er geen token voor nodig.
- *Configuratiefragment*: een stukje configuratie dat je in de MCP-instellingen van je client plakt.
- *Koppelprompt*: een tekst die je in je MCP-client plakt, waarna die zichzelf koppelt.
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
3. Kies bij *Working folder* de map met je planningsbestanden. Die map gebruikt Claude alleen als de app dicht is. Claude leest en schrijft dan alleen in die map.
4. Zet de extensie aan en begin een nieuw gesprek. Vraag Claude welke tools van Open Planner Studio hij ziet.

Een token of een poort vul je niet in: zolang de bridge draait, vindt de extensie de app zelf. Bij elke vraag van Claude kiest de extensie opnieuw:

- *De app staat open en de bridge draait*: Claude werkt in het plan dat open is in de app. Je ziet elke wijziging meteen in de app.
- *De app staat dicht, of de bridge staat uit*: Claude werkt op een planningsbestand in de werkmap. Een wijziging staat pas in het bestand als Claude het bestand opslaat. Automatisch opslaan is er niet. Staat de app open, dan overschrijft Claude geen bestaand bestand, maar slaat het op onder een nieuwe naam.

Gaat de app open of dicht terwijl Claude werkt, dan wisselt de extensie en meldt dat aan Claude. Claude kiest of opent daarna eerst het plan opnieuw, en wijzigt pas dan iets. Heeft Claude zonder de app nog wijzigingen die niet zijn opgeslagen, dan blijft de extensie zonder de app werken tot Claude ze heeft opgeslagen. Zo gaat er geen werk verloren. Kan de extensie de app niet bereiken en is er geen bruikbare werkmap, dan ziet Claude alleen de tool `open_planner_studio_status`, met een melding wat je moet doen.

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
- *Alleen lezen*: alle wijzigende tools worden geweigerd zolang dit aanstaat.
- *Auto-backup: aan*: vóór de eerste wijziging van de MCP-client in een document schrijft de app een backup in IFC of IFCX. Dat staat standaard aan. Met de knop schakel je het uit, en dan staat er *Auto-backup: uit*. Dat gebeurt één keer per document per keer dat je de bridge start.
- *Nu backup maken*: maakt meteen een backup van het actieve document. Daarna staat er *Backup gemaakt:* met de bestandsnaam.
- *Backup-map openen*: opent de map met de backups.

De backups staan in de map `ai-backups` in de gegevensmap van de app. De app houdt de recente backups en dunt oudere uit; hoe precies, staat in [MCP-tools](docs://ref-ai-tools).

### 6. De MCP-client goed laten plannen

Een MCP-client plant pas goed als hij de planningsregels kent. Dit doe je zelf:

1. **Niets doen voor de kernregels.** Ze komen vanzelf mee bij het verbinden: de bridge stuurt ze in het veld `instructions` van de MCP-handdruk. Of je client ze in de systeemprompt zet, hangt van de client af.
2. **De gids laten lezen.** De koppelprompt uit het venster *Verbindingsgegevens* vraagt de MCP-client de gids te lezen met de tool `planner_get_planning_guide`. Gebruik je de prompt niet, vraag het dan zelf: *Lees eerst de planningsgids met planner_get_planning_guide, voordat je iets wijzigt.* Je kunt de gids zelf lezen op `https://open-planner-studio.open-aec.com/agent/planning-guide.md`.
3. **Optioneel: de skills installeren.** Dit werkt alleen met een MCP-client die skills ondersteunt. Zet `SKILL.md` van *goed-plannen* en *progress-update* in `.claude/skills/goed-plannen/SKILL.md` en `.claude/skills/progress-update/SKILL.md` in de projectmap waarin de MCP-client werkt, of onder `~/.claude/skills/` voor elk project.

De bestanden haal je op twee manieren op. Vraag de MCP-client de tool `planner_get_planning_guide` aan te roepen met `part` op `skill`: het antwoord bevat beide teksten en per skill de plekken waar hij hoort. Of download ze van `https://open-planner-studio.open-aec.com/skills/goed-plannen/SKILL.md` en `https://open-planner-studio.open-aec.com/skills/progress-update/SKILL.md`. Staat *goed-plannen* er nog van een oudere versie van de app, vervang hem dan: die oude tekst is Nederlands en verwijst naar het Help-artikel in plaats van naar de gids voor MCP-clients.

Of de MCP-client de gids echt heeft gelezen, zie je in het *Activiteitenpaneel*: er staat dan een aanroep van `planner_get_planning_guide`. Het antwoord dat hij op het laatst geeft, hoort een lijst aannames te bevatten: geschatte duren, gekozen opdeling, relaties die hij zelf legde en elke constraint die hij zette. Mist die lijst, vraag erom. Na een voortgangsupdate volgens *progress-update* hoort het antwoord de statusdatum, de nieuwe einddatum en de afwijking ten opzichte van de baseline te noemen.

## Valkuilen en wat de app dan doet

**De MCP-client wijzigt iets dat je wilt terugdraaien.** Elke wijziging van de MCP-client is een stap die je met *Ongedaan* (Ctrl+Z) terugdraait. Een reeks wijzigingen die de MCP-client als één geheel doorgeeft, is één stap. Het project staat daarna als niet opgeslagen. Na een wijziging staat de planning weer berekend, dus je hoeft zelf geen F5 te drukken.

**De app weigert een aanroep van de MCP-client.** Bij *Pauzeren* en *Alleen lezen* weigert de app alle wijzigingen en blijft lezen mogelijk, ook met het doorrekenen van een verouderde planning. Zit je zelf midden in een bewerking, zoals een balk slepen of typen in een veld, dan krijgt de MCP-client de datums van vóór je bewerking met een melding dat ze verouderd zijn. Heb je een dialoog open, bijvoorbeeld de instellingen, een taakdialoog of het welkomstvenster, of staat de presentatiemodus aan, dan weigert de app alle aanroepen, ook het lezen, totdat je de dialoog sluit. De MCP-client krijgt dan een foutmelding met de interne naam van wat openstaat, bijvoorbeeld `showTaskDialog`. Alleen `planner_get_planning_guide` blijft werken, omdat die je planning niet leest.

**Je wisselt van tabblad terwijl de MCP-client werkt.** De MCP-client werkt op het document waarop zijn eerste wijziging landde. Wissel jij intussen van tabblad, dan weigert de app zijn volgende wijziging totdat hij bevestigt dat hij op het andere tabblad wil werken. Zo belandt er niets in het verkeerde project. Opent of dupliceert de MCP-client zelf een document, dan werkt hij daarna in dat nieuwe document.

**De MCP-client schrijft of opent een bestand.** De MCP-client kan een planning als IFC-bestand wegschrijven en een planningsbestand openen als nieuw tabblad. Dat kan alleen binnen je gebruikersmap. Een bestaand bestand overschrijft hij alleen als hij daar uitdrukkelijk om vraagt.

**De status is *Poort 3877 bezet*.** Een ander programma gebruikt de poort. De melding van de app staat eronder. Het poortveld blijft dan op slot (*Alleen wijzigbaar wanneer de server gestopt is.*), ook al draait de bridge niet, en een stopknop is er niet. Dat is een bekende tekortkoming. Tot die is opgelost: zet *MCP-koppeling toestaan* uit en weer aan. Dan staat de status weer op *Uit* en kun je een andere poort kiezen. Kopieer daarna de verbindingsgegevens opnieuw, want het endpoint bevat de poort.

**De client krijgt geen verbinding na een nieuw token.** Een nieuw token verbreekt alle bestaande koppelingen. Geef de client het nieuwe token, of plak het configuratiefragment opnieuw. De extensie in Claude Desktop leest het nieuwe token zelf; daar hoef je niets te doen.

**Je hebt de bridge zelf gestopt en hij start niet vanzelf.** *Bridge automatisch starten* werkt één keer per keer dat de app start. Stop je de bridge zelf, dan zet de app hem niet stilletjes weer aan.

**Het tabblad *MCP* is weg.** De MCP-koppeling staat uit. Zet hem aan bij stap 1.

**Een webpagina in je browser kan de bridge niet aanspreken.** De bridge weigert elke aanvraag die vanuit een browser komt, en elke aanvraag zonder het juiste token.

## Zonder de app

Er is ook een MCP-server die zonder de desktop-app werkt: de **headless MCP-server**. Hij biedt dezelfde `planner_*`-tools, maar werkt op een planningsbestand op schijf in plaats van op je open project. Je ziet de wijzigingen dus niet in de Gantt, en *Ongedaan* in de app werkt er niet op. Gebruik hem als je de app niet open wilt hebben, of op een computer zonder scherm.

De extensie voor Claude Desktop start deze server zelf als de app dicht is (zie stap 3). De stappen hieronder zijn voor een andere MCP-client, zoals Claude Code.

De release bevat geen kant-en-klare download van de server. Je bouwt hem uit de broncode met `npm run build:mcp-server`; daarvoor heb je Node.js 22 of nieuwer nodig. Het resultaat is één bestand, `server.mjs`.

1. Kies een werkmap met je planningsbestanden. De server leest en schrijft alleen in die map.
2. Koppel je MCP-client. Voor Claude Code staat de opdracht onder deze stappen.
3. Vraag de MCP-client een planning te openen, bijvoorbeeld `~/plan.ifc`. In deze server betekent `~` de werkmap.
4. Vraag de MCP-client om het resultaat op te slaan. Er is geen automatisch opslaan: de MCP-client schrijft het bestand met `planner_export_ifc`. Wat hij niet opslaat, is weg als de server stopt.

Voor stap 2 in Claude Code geef je in een terminal deze opdracht, met je eigen paden:

```
claude mcp add open-planner -- node /pad/naar/server.mjs --root /pad/naar/werkmap
```

Vóór de eerste wijziging per document maakt de server een MCP-backup, net als de app. Een MCP-client die een pad buiten de werkmap kiest, ook via een snelkoppeling (symbolische link), krijgt een weigering. Zolang de app open staat, overschrijft de server geen bestaand bestand.

## Zie ook

- [Feedback geven](docs://howto-feedback-geven): loopt de koppeling anders dan hier staat, meld het dan.
- [MCP-tools](docs://ref-ai-tools): alle `planner_*`-tools per groep, de foutcodes en hoe lang backups bewaard blijven.
- [App-instellingen](docs://ref-instellingen): de MCP-instellingen.
