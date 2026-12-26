# Headless MCP-server

De headless MCP-server geeft een MCP-client
dezelfde twee tools (`planner_command_search` en `planner_command_run`) en dezelfde opdrachten als de MCP-koppeling in de desktop-app. Hij draait op Node, zonder app,
zonder browser en zonder Tauri. De client plant dan direct in een IFC-bestand op schijf.

Dit document hoort bij issue #570. Besluit eigenaar (Nozzit, 2026-10-23): volledig headless bouwen.
Grens: alles wat zonder scherm zin heeft. Gantt, dialogen en lint horen er niet bij. Het Gantt-rapport als PDF wel (#1758).

## Bouwen en starten

```bash
npm run build:mcp-server                       # → dist-mcp-server/
node dist-mcp-server/server.mjs --help
node dist-mcp-server/server.mjs commands --json   # alle opdrachten met hun zoekwoorden, voor de launcher
```

De build levert één zelfstandig bestand, `server.mjs`. Het draait met alleen `node server.mjs`:
zonder repo, zonder `node_modules` en zonder paden naar de repo. Naast het bestand staan een kleine
`package.json` (met `bin: open-planner-mcp`), de licenties, `THIRD-PARTY-NOTICES.md` en een README.
De teksten die een opdracht tijdens het draaien leest (de agentgids en de skills `goed-plannen` en
`progress-update` voor `guide.get`), zitten in de bundel.

Node 22 of nieuwer. Voor de kant-en-klare download, zie de MCP-bundels hieronder.

## Opties

Elke optie werkt als CLI-vlag en als omgevingsvariabele. De vlag wint.

| vlag | omgevingsvariabele | standaard | wat |
|---|---|---|---|
| `--transport stdio\|http` | `OPS_MCP_TRANSPORT` | `stdio` | transport |
| `--root <map>` | `OPS_MCP_ROOT` | de mappen van *Toegang voor AI* | werkmap: de enige map waarin de bestandsopdrachten lezen en schrijven; zonder deze optie de mappen uit `agents.json` (zie hieronder) |
| `--host <adres>` | `OPS_MCP_HOST` | `127.0.0.1` | alleen HTTP; alleen loopback (`127.x.x.x`, `::1`, `localhost`) |
| `--port <n>` | `OPS_MCP_PORT` | `3878` | alleen HTTP; `0` = een vrije poort |
| `--token-file <bestand>` | `OPS_MCP_TOKEN_FILE` | — | alleen HTTP; bestand met het Bearer-token |
| — | `OPS_MCP_TOKEN` | — | alleen HTTP; het token zelf (geen vlag: een vlag is zichtbaar in `ps`) |
| `--data-dir <map>` | `OPS_MCP_DATA_DIR` | gegevensmap per gebruiker | waar de MCP-backups komen (`<map>/ai-backups/`) |
| `--no-backup` | `OPS_MCP_BACKUP=off` | aan | geen MCP-backup vóór de eerste wijziging per document |
| `--read-only` | `OPS_MCP_READ_ONLY=1` | uit | elke wijzigende opdracht geeft `READ_ONLY` |
| `--open <bestand>` | `OPS_MCP_OPEN` | — | open dit bestand bij de start (relatief: in de werkmap, of in de gebruikersmap zonder `--root`) |
| `--discovery-dir <map>` | `OPS_MCP_DISCOVERY_DIR` | mappen van de app | waar de desktop-app zijn open bestanden bijhoudt (`open-files*.json`); zie *Bestanden* |
| `--version`, `--help` | — | — | versie of hulp tonen en stoppen |

De standaard gegevensmap is `$XDG_DATA_HOME/open-planner-studio-mcp` (Linux, anders
`~/.local/share/…`), `~/Library/Application Support/open-planner-studio-mcp` (macOS) of
`%LOCALAPPDATA%\open-planner-studio-mcp` (Windows).

Zonder `--discovery-dir` leest de server de map `mcp/` in de gegevensmap van de desktop-app
(`mcpDiscoveryDirs` in `src/services/mcp/discoveryContract.ts`; op Linux ook de Snap-map). Een lege
`OPS_MCP_DISCOVERY_DIR` of een niet-ingevulde manifestvariabele (`${…}`) telt als niet gezet.

Een HTTP-token is verplicht en heeft minstens 32 zichtbare ASCII-tekens, bijvoorbeeld
`openssl rand -hex 32`. Zonder geldig token, of met een `--host` die geen loopback is, start de
server niet (exit 2).

## Toegang voor AI

De gebruiker kiest in de app bij *Instellingen › Geavanceerd › Toegang voor AI* of een AI de app mag gebruiken, wat er gebeurt als de app
dicht is, en in welke mappen een AI opent en opslaat. De app bewaart dat in `<OpenAEC>/planner/agents.json`
(`%APPDATA%\OpenAEC`, `~/Library/Application Support/OpenAEC` of `$XDG_CONFIG_HOME/openaec`). Bestaat
`<OpenAEC>/launcher/agents.json`, dan beslist de OpenAEC-launcher, met dezelfde voorrangsregels als `link::Choice`
in Blueprint (`agentChoiceOf` in `src/services/agents/agentChoice.ts`). De server leest de keuze vóór elk
request opnieuw: staat AI uit, dan geeft elke opdracht `NOT_ALLOWED`, ook met `--root`. Zonder `--root` leest en
schrijft een agent alleen in de gekozen mappen; leeg is de map Documenten. Een map die niet bestaat valt weg; bestaat
geen enkele, dan geeft elke bestandsopdracht `SCOPE` met de reden. De app geeft de gekozen mappen ook aan de
bestandsscope van Tauri (`allow_chosen_folders` in `src-tauri/src/agent_settings.rs`).

## Een MCP-client koppelen

**Claude Code (stdio).**

```bash
claude mcp add open-planner -- node /pad/naar/server.mjs --root /pad/naar/planningen
```

**Claude Desktop (stdio).** In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "open-planner": {
      "command": "node",
      "args": ["/pad/naar/server.mjs"],
      "env": { "OPS_MCP_ROOT": "/pad/naar/planningen" }
    }
  }
}
```

**HTTP.** Start met `OPS_MCP_TOKEN=<token> node server.mjs --transport http`. Het endpoint is
`http://127.0.0.1:3878/mcp`, transport *streamable HTTP*, header `Authorization: Bearer <token>`.
Claude Code: `claude mcp add --transport http open-planner http://127.0.0.1:3878/mcp --header "Authorization: Bearer <token>"`.

## Werken zonder app: wat anders is

- **Eén planning in het geheugen.** De server begint met één leeg document. `file.open`
  opent een bestand als document; `file.new`, `document.switch` en de andere
  documentopdrachten werken zoals in de app. In de app gaat `file.open`
  naar het tabblad dat een pad al open heeft en antwoordt met `alreadyOpen: true`. Alleen dezelfde padtekst telt, na de omzetting van het invoerpad binnen de thuismap
  (`checkScope`: `~/./kantoor.ifc` en het absolute pad zijn dan dezelfde tekst), na het parsen, zonder
  naar de schijf te kijken: een link of een anders geschreven pad naar hetzelfde bestand opent een eigen
  document, zoals main. Verschilt de gelezen versie (SHA-256 en grootte) van wat dat
  tabblad als versie op schijf kent (`knownTargetFingerprint`), dan staat er ook `changedOnDisk: true`
  in het antwoord en staat er in de app een strook boven dat tabblad. Kent het
  tabblad zijn versie niet, dan opent het pad als nieuw document, zoals main. Een CSV, XER, MS Project- of P6 XML-bestand opent altijd als nieuw document. Is
  dat tabblad gesloten of heeft het intussen een ander bestand, dan opent het pad als nieuw document. De
  import leest buiten de schrijfrij van de app om, zoals main. De headless server wisselt niet naar een
  open tabblad: een tweede import van hetzelfde pad opent een tweede document, zoals main.
- **Opslaan.** `file.save` en `file.saveAs` mogen ook voor een agent, binnen de mappen waarin hij mag opslaan; `file.saveAs` vraagt van een agent altijd een `path` en vervangt voor een agent nooit een bestaand bestand. `file.autoSaveByDefault` blijft voor de gebruiker. Zonder app gaan ze door dezelfde
  opslagroute als in de app (`saveFlow.ts`), op de bestandslaag van `nodeFs.ts` (`installPathFiles` in `host.ts`). `file.save` weigert als een
  ander programma het bestand intussen wijzigde. `file.saveAs` vraagt hier een `path` in een map waarin de agent mag schrijven en schrijft alleen een nieuw bestand. Een
  document met een gebouwmodel of gegevens van een ander programma slaat zonder app niet op: dat bestand vervangen kan alleen met het
  herstelrecord van de app. Er is geen automatisch opslaan: wat niet opgeslagen is, is weg als de server stopt. Een kopie
  schrijft de agent met `file.export`; `overwrite: true` vervangt alleen een doel zonder gebouwmodel of gegevens van een ander programma, en nooit het bestand van een ander open document. Een document dat een gebouwmodel of gegevens van een ander programma bewaart, schrijft alleen naar een nieuwe naam (zie *Gegevens van een ander programma*).
- **Paden.** Met `--root` is "home folder" uit de opdrachtbeschrijvingen de werkmap: `~/plan.ifc` is
  `<werkmap>/plan.ifc`, en een absoluut pad moet in de werkmap liggen. Zonder `--root` is `~` de gebruikersmap
  en moet een pad in een van de gekozen mappen liggen (`app.folders`). Een relatief pad
  weigert de opdracht, net als in de app. UNC-/netwerkpaden en Windows-devicepaden worden expliciet
  geweigerd: kies een lokale werkmap en een lokaal absoluut bestandspad. De opdracht zet een netwerkpad
  nooit om in een lokaal pad.
- **Instructies.** `initialize.instructions` bevat de vaste instructies van de app plus een korte
  headless uitleg (werkmap of gekozen mappen, opslaan, geen bestaand bestand vervangen zolang de desktop-app draait, geen
  gebruikersinterface).
- **Veiligheidsvlaggen.** `--read-only` zet `ui.aiReadOnly`. `paused` blijft altijd `false`: er is
  geen knop om te pauzeren. Dialogen bestaan niet, dus `DIALOG_OPEN` komt niet voor.
- **Undo.** `edit.undo` en `edit.redo` werken op de undo-stapel van het document in het
  geheugen.
- **Meldingen.** De server heeft geen meldingenkanaal. Wat de agent moet weten, staat in het
  antwoord van de opdracht. Voorbeeld: een oud bestand (een IFC zonder `TimeModel`) wordt bij het openen
  omgerekend; verschuiven er taken, dan geeft `file.open` per document
  `minuteModelConversion` (`shiftedTasks`, `maxShiftWorkdays`) en een `notice`.

## Beveiliging

**HTTP.** Hetzelfde contract als de bridge in `src-tauri/src/mcp_bridge.rs`: alleen loopback; een
request met een `Origin`-header krijgt 403 (bescherming tegen DNS-rebinding); alleen `POST /mcp`
(anders 405 of 404); het Bearer-token wordt in constante tijd vergeleken (401); body tot 50 MiB (413);
strikt één request tegelijk, met een antwoordtimer van 120 s (zie de beperking hieronder). Sessies via `Mcp-Session-Id`:
elk request behalve `initialize` zonder header krijgt 400, een onbekende sessie 404. Het
documentanker (`DOC_DRIFT`) leeft per sessie.

**Geen harde uitvoeringstijdgrens.** De antwoordtimer wordt pas gestart nadat de body is gelezen en
het request aan de beurt is in de HTTP-wachtrij; die voorafgaande wachttijd telt dus niet mee. De timer
gebruikt de Node-eventloop. Als die vrij kan draaien en er geen antwoord is, kan de timer na circa
120 s een 504 leveren. Synchrone verwerking, waaronder `readFileSync`, `writeFileSync` en `fsyncSync` in de
gebonden bestandsroute, kan diezelfde eventloop blokkeren. Tijdens zo'n blokkade staan ook andere
sessies stil en kan de timer niet afgaan: 120 s is geen gegarandeerde bovengrens, ook niet op trage
of vastgelopen opslag. Zie [Node-timers](https://nodejs.org/api/timers.html#scheduling-timers).

Een 504 beëindigt het HTTP-wachten, maar onderbreekt geen al gestarte opdracht. Behandel dat
niet als bewijs dat er niets is gewijzigd: controleer de planning en eventuele doelbestanden vóór
het opnieuw uitvoeren van een wijzigende opdracht. De headless server is hiermee niet getest of
geschikt verklaard voor harde opslagdeadlines. Metingen op grote bestanden/trage opslag en een
mogelijke geïsoleerde uitvoeringsopzet blijven apart vervolgwerk; de scopecontroles
mogen daarvoor niet worden afgezwakt.

**stdio.** Eén proces is één client en één sessie. stdout is alleen voor het protocol; alle
logging gaat naar stderr.

**Bestanden.** Twee poorten vóór elke lees- of schrijfactie, en een derde vóór elke schrijfactie:

1. Lexicaal (`checkScope` in `src/commands/files.ts`, dezelfde code als de app): het pad wordt
   genormaliseerd (`..`, `.`, `~`) en moet in de werkmap liggen.
2. Fysiek (`check` in `headless/mcp-server/src/node/nodeFs.ts`, vóór elke operatie): de `realpath` van het
   pad, of van de dichtstbijzijnde bestaande bovenmap, moet in de `realpath` van de werkmap liggen. De
   vergelijking is exact, teken voor teken. Er is geen aanname over hoofdletters per besturingssysteem:
   een hoofdlettergevoelig volume op macOS bestaat, en een link naar `plans` naast `Plans` ligt buiten.
   Een andere schrijfwijze van een bestaand pad wordt dus geweigerd, nooit toegelaten. De server weigert
   met `SCOPE`: een symlink of junction naar buiten, een dode link, en een bestand met meer dan één harde
   link (dan is niet te bewijzen dat elke naam in de werkmap ligt).
De gedeelde doelcontrole beschermt een bestaand IFC met model of vreemde gegevens ook zonder
lopende desktop-app. `createNodeFileFs` levert daarvoor `scanTarget`; de scan leest
via dezelfde root-, realpath-, mapobject- en `O_NOFOLLOW`-grenzen als de gewone leesroute. `overwrite: true` heft
de inhoudsweigering niet op. Nieuwe bestanden en volledig eigen IFC-uitvoer blijven schrijfbaar. Een lees-/scanfout
weigert; alleen bewezen ontbreken is een nieuw doel. De indeling gebruikt `scanForeign` (C/A/V), met de bestaande
300 MiB-grens; er is geen kleinere grens uit het ontwerp overgenomen. De gemeten oude eigen kop gebruikt de
gedeelde herkenning; de ongewijzigde v2026.7.12-fixtures met een apostrof of DATA; in de naam blijven gewone doelen.
De vijftien gemaakte kopvormen buiten het bereik van de scanner weigeren veilig.
Gegevens van een ander programma gaan sinds #804 fase 2 (PR 10b) niet meer stil verloren; zie *Gegevens van een ander
programma* hieronder.

Lokaal kan `OPS_HEADLESS_SOURCE_ONLY=1 bash tests/mcp/run.sh cases-headless-server.ts` de bron-/HTTP-proeven uitvoeren
zonder de zelfstandige bundel te bouwen. Zonder die variabele blijft deel B volledig onderdeel van CI.

3. Slot, alleen bij schrijven (`headless/mcp-server/src/node/appLock.ts`, aangeroepen in `writeChecked`):
   zolang de desktop-app draait, vervangt de server geen bestaand bestand. Lezen blijft mogen, en een nieuw
   bestand schrijven ook. Bij elke
   schrijfactie leest hij opnieuw elk `open-files*.json` in de registermappen (ook `open-files.<slug>.json`
   van dev-builds; namen op `.tmp` niet). Per register beslist `openFilesWritePolicy` met de toestand van
   het pid (`process.kill(pid, 0)`: `ESRCH` = dood, `EPERM` = leeft, anders onbekend). Het contract staat
   in `src/services/mcp/discoveryContract.ts`. Geweigerd met `SCOPE`:
   - het doel bestaat, en er is een geldig register van een (mogelijk) levende app. Dat geldt ook voor een
     bestand dat niet in het register staat: het register loopt achter op de app. In een echte run (app
     v2026.43.0) stond een net geopend bestand pas na 113–144 ms in het register; in dat venster zou een
     vergelijking met het register het bestand vrijgeven (review #730, ronde 1). Een symlink naar een
     bestaand bestand telt ook;
   - een register bestaat maar is onbruikbaar en de app leeft mogelijk, of het register heeft geen geldig
     pid: dan schrijft de server geen enkel bestand;
   - een registermap of register bestaat maar is niet te lezen (bijvoorbeeld `EACCES`): idem;
   - de identiteit is onzeker: `realpath` of `stat` faalt voor het doel of een registerpad om een andere
     reden dan "bestaat aantoonbaar niet", zoals een dode link of een relatief pad in het register.

   Een pad dat aantoonbaar niet bestaat (`ENOENT`/`ENOTDIR` op het pad zelf) krijgt als sleutel de
   `realpath` van de diepste bestaande bovenmap plus de rest van het pad, letterlijk. Bestaan doel en
   registerpad allebei niet en zijn die sleutels gelijk, dan weigert de server. Het contract noemt hier de
   oudermap; de diepste bestaande bovenmap is de ruimere vorm, omdat de server bij opslaan ontbrekende
   mappen aanmaakt. Op macOS en Windows vergelijkt hij die sleutels zonder onderscheid in hoofdletters
   (alleen meer weigeringen). Een map uit de lijst die niet bestaat, is geen fout.

   Het register is een voorcontrole, geen slot van het besturingssysteem. Wat overblijft: de app start, en
   maakt hetzelfde nieuwe bestand aan, tussen de controle en de `rename` van de server (microseconden); en een
   app zonder register (ouder dan #570) ziet de server niet.

**De operatie is gebonden aan de ligging.** Poort 2 is een controle vooraf. Een ander proces kan daarna
een map door een link vervangen, of een map mét inhoud naar buiten verplaatsen en een link terugleggen.
Node kent geen `openat` of `renameat`, maar wel de procesmap: die wijst naar een map-object, niet naar een
pad. Elke bestandsoperatie loopt daarom in één synchroon blok (er draait geen andere code tussendoor; de
procesmap wordt erna teruggezet voor zover de oorspronkelijke map of de terugval nog bestaat):

1. `chdir` naar de echte map van het bestand. Ontbrekende mappen maakt de server één voor één aan, elk
   relatief aan de vorige.
2. `realpath('.')` (native) moet in de werkmap liggen, en de werkmap moet nog dezelfde `dev`/`ino` hebben.
3. Openen, aanmaken en hernoemen gebruiken alleen de bestandsnaam, relatief aan die map, met
   `O_NOFOLLOW`. De server lost geen mappad meer op. Een gelezen bestand moet dezelfde `dev`/`ino` hebben
   als bij de controle en precies één harde link.
4. Op Linux moet ook `/proc/self/fd/<fd>` van het geopende bestand in de werkmap liggen.
5. Stap 2 herhaalt zich na het lezen, vlak vóór de `rename` (samen met: het gevraagde pad wijst nog naar
   deze map, de naam van het halffabricaat wijst nog naar het eigen bestand) en direct na de `rename`.

Wat overblijft, per besturingssysteem:

- **Linux.** Een proces dat de map van het doel naar buiten verplaatst NA de laatste controle en vóór de
  `rename`, kan de server niet tegenhouden. De `rename` gebeurt dan in die verplaatste map: hetzelfde
  map-object dat bij de controle in de werkmap lag, niet een map die via een pad of link is gevonden. De
  server merkt de verplaatsing direct na de `rename` en de opdracht geeft een fout; terugdraaien kan hij niet.
  Bij lezen geeft de server niets terug als de map of het bestand na het lezen buiten ligt. Een bestand
  dat een ander proces van buiten in de werkmap zet, leest de server wel; dat proces had het ook zelf
  kunnen lezen.
- **macOS.** Hetzelfde als Linux, zonder stap 4: `realpath('.')` komt van `getcwd`, het pad dat de kernel
  voor de procesmap kent. Niet getest in CI (de tests draaien op Linux).
- **Windows.** Node maakt van een relatief pad weer een absoluut pad met de tekst van de procesmap.
  Openen en hernoemen gaan daar dus wel via een pad, en `O_NOFOLLOW` bestaat er niet. Wat blijft: de
  controles van stap 2 en 5 vóór en na elke stap. Tussen zo'n controle en de operatie kan een proces een
  map door een junction vervangen; de controle erna ziet dat, maar de operatie is dan al gebeurd. Windows
  laat een map die een procesmap is niet hernoemen of verwijderen; dat beperkt het venster (VERMOED, niet
  getest). Niet getest in CI.

**Procesmap terugzetten.** Na elke gebonden bestandsoperatie probeert de server de oorspronkelijke
procesmap terug te zetten. Is die verdwenen, dan gebruikt hij de geconfigureerde werkmap als terugval.
Mislukt ook dat, dan blijft de tijdelijke procesmap actief en wordt dit expliciet gemeld. De fout bewaart
zowel een eventuele oorspronkelijke operatiefout als beide herstelfouten; de laatste `chdir`-fout
verbergt dus niet de reden waarom de bestandsbewerking mislukte. Dit is geen garantie dat een verdwenen
map hersteld kan worden. CLI-, backup- en importpaden blijven absoluut.

Wie een tweede proces met schrijfrechten in de werkmap niet vertrouwt, draait de server als eigen
gebruiker of in een container met alleen de werkmap.

**Opslaan is altijd atomair.** Eerst een eigen halffabricaat naast het echte doel, dan `fsync` en
`rename`. Op Linux/macOS volgt daarna een `fsync` van de doelmap, via een handle op het al gebonden
map-object. Mislukt die stap, dan meldt de opdracht expliciet dat het bestand al vervangen is maar de
crashbestendigheid niet bevestigd is: controleer het opgeslagen bestand vóór opnieuw proberen. Er is
geen rollback na de `rename`. Windows houdt alleen de bestands-fsync; deze POSIX-directoryroute wordt
daar niet uitgevoerd. Dit is geen bewijs tegen echte stroomuitval of weigerende opslaghardware, en
synchroniseert niet de hele keten van eventueel nieuw aangemaakte bovenmappen.
Een link naar een bestand binnen de werkmap blijft een link: het echte doel wordt vervangen.
Een nieuwe naam voor bytes (`writeNewUserBytes`, alleen een document met een vreemd deel) gaat langs dezelfde poorten,
hetzelfde slot en hetzelfde halffabricaat met `fsync`, maar plaatst exclusief: `link` van het halffabricaat naar de nieuwe
naam (bestaat die al, ook als hij pas na de controle verscheen, dan `create-new` en blijft dat bestand staan), een controle
dat op de naam het eigen bestand staat, dan `unlink` van het halffabricaat en de `fsync` van de map. Een bestandssysteem
zonder harde links weigert; er is geen terugval op direct schrijven.
Mislukt schrijven of `rename` (volle schijf, afgebroken proces), dan geeft de opdracht een fout en blijft
het origineel byte-gelijk. De server probeert het halffabricaat op te ruimen, in dezelfde map en alleen
als de naam nog naar het eigen bestand wijst. Is die map verdwenen of stopt het proces hard (zoals bij
een crash), dan kan een halffabricaat (`.<willekeurig>.ops-save.tmp`) blijven staan. Bij een nieuwe naam voor bytes
kan dat ook ná de `link`: dan staat het volledige bestand op de nieuwe naam én onder de naam van het halffabricaat, met
twee harde links, en weigert de volgende import het met `SCOPE` (een bestand met meer dan één harde link). Verwijder dan
het halffabricaat; de nieuwe naam is het geschreven bestand. Lukt bij een draaiende server het opruimen niet, dan zegt de
fout dat het bestand geschreven is en welke tijdelijke naam nog weg moet. Anders dan
in de app is er geen terugval op direct schrijven (die terugval in `replaceUserFile` blijft voor de
desktop-app ongewijzigd). De bestaande controle tegen een stille schemawissel via bestandsaliassen
(#519) werkt ook hier: de server levert `dev`/`ino` van het doel.

**Gegevens van een ander programma (#804, fase 2 PR 10b).** De server schrijft nooit een bestand waaruit een gebouwmodel
of gegevens van een ander programma stil verdwenen zijn: hij bewaart ze, of hij weigert met een fout. Elke geopende IFC
krijgt bij `file.open` precies één van drie standen, en `file.export` beslist alleen daarop:

1. **Bewezen eigen.** De schrijfpoort van de kern (`textWriteCheck` in `targetForeignScan.ts`, dezelfde controle als
   `openIfc`/`toIfc()` in [headless-kern.md](headless-kern.md)) leest het hele bestand en vindt geen gebouwmodel en geen
   stuk van een ander programma (C, A of V), én de gewone writer geeft elk slot van de planning terug (zie *Bewezen eigen,
   per slot*). Het bestand opent via precies de tekstroute van main (UTF-8 met de BOM erin, zoals `Buffer.toString`), met
   één lezing, en geeft op elke opdracht dezelfde antwoorden en dezelfde geschreven bytes als main.
2. **Bewaarde vreemde bron.** De poort vindt een vreemd deel en de bytes-route van de app (`parseOpenedFile` met
   `ifcBytes`, de scanner zonder Worker) bewaart het. Het document opent met die bron, ook een bestand met een gebouwmodel
   dat main weigert. De export gebruikt de merge (`prepareIfcOutput`, zoals Ctrl+S in de app) en schrijft naar
   een nieuwe naam via `McpFileFs.writeNewUserBytes` (zie *Opslaan is altijd atomair*); `ifcSchema` in het antwoord is dan
   de kop van de bron. Kan de merge het vreemde deel bij de wijziging niet bewaren, dan weigert de export met `VALIDATION`
   (`merge-needs-phase2` in de fout) en schrijft hij niets. Een bestaande naam weigert hij, ook met `overwrite: true` en ook
   de bron zelf: de server heeft geen veilige vervanging van zo'n bestand (`replaceUserBytes` bestaat alleen in de app).
3. **Niet vast te stellen.** Al het andere: de poort weigert en de bytes-route bewaart het vreemde deel niet (een IFC2X3 met
   zo'n deel, STEP-ids vanaf 2147483648, een kopvorm die de scanner niet leest, een kapotte bestandsnaam, een leesfout, een
   waarde van een ander programma in een slot dat de gewone writer niet teruggeeft).
   Het bestand opent zoals main het opent, met dezelfde antwoorden. Het document krijgt het bestaande kenmerk "bron ontbreekt"
   (`foreignSourceMark` met `sourceMissing`), zodat `ifcFullWriteBlocked` elke IFC-uitvoer van dat document weigert met
   `VALIDATION`, als eerste controle van `file.export` en dus vóór enige bestandsactie. Er staat daarna geen
   uitvoerbestand. De fout zegt waarom en wat de gebruiker kan doen: "… nothing was written. Reading and changing the
   schedule still work, but the changes made through this server stay in its memory only: neither route below includes
   them, so make them again after the new import. What the user can do: open the file in the Open
   Planner Studio app and save it there; the app keeps data from other programs in IFC4 and IFC4X3 files, and says so
   when it cannot open or keep a file. Otherwise save the file again as IFC4 or IFC4X3 in the program that made it and
   import it again."
   Er komt ook geen MCP-backup: de headless host geeft de back-upbinding de controle `withheld` (dezelfde poort
   `ifcFullWriteBlocked`), `execute` (`src/commands/execute.ts`) slaat de back-up dan over en de wijziging gaat gewoon door. Elk antwoord van een
   wijzigende opdracht dat anders een back-up zou kunnen melden, zegt in de omhulling `backupWithheld`: "No AI backup was made:
   … The source file is untouched and stays the unchanged version." Dat is veilig: in deze stand schrijft de server nooit
   over de bron en nooit een IFC, dus de bron zelf is de onaangetaste versie. Een duplicaat draagt het kenmerk mee.

Eigen bestanden die zo in stand 3 vallen en die main wel schreef: de kopvormen uit ISO 10303-21 die de scanner niet leest
en die de lezer van main toch opent (`data;` in kleine letters), een eigen bestand met STEP-ids vanaf 2147483648, en de
dertien kapotte bestandsnamen uit `brokenNameFiles` (een losse apostrof in `FILE_NAME`). Deze vijftien vormen zijn een
benoemde grens (besluit van de technisch eigenaar, na de review van #1219 ronde 2): Open Planner Studio schrijft ze zelf niet,
de weigering is getypeerd en verliest niets, en dezelfde grens geldt al voor de doelcontrole en `openIfc`
van de kern. Wat de app met zulke bestanden doet (nagegaan met de openroute en de schrijfvoorbereiding van de store): de app weigert ze te
openen (`ifcForeignOpenUnsafe`). Van de bestanden met gegevens van een ander programma in stand 3 weigert ze een bestand met ids vanaf de
grens, en opent ze een IFC2X3 met de melding dat alleen de planning blijft. De andere kopvormen, een BOM, een BOM met een spatie, een los byte, een
IFC2X3 en een oude eigen bron (versie `0.1`) zijn bewezen eigen. De proef: `cases-headless-server.ts`
("A eigenschap").

**Bewezen eigen, per slot (#1219, herstelronde 3).** Drie reviewrondes vonden telkens een bestand dat "bewezen eigen" heette
terwijl de gewone writer er iets uit liet vallen: een bestand dat de scanner niet kon lezen (ronde 1), de automatische
back-up van zo'n bestand (ronde 2), en een taak zonder `OwnerHistory` met een `WorkMethod` van een ander programma (ronde 3:
geen los vreemd stuk, wel een vreemde waarde ín een taak; de export gaf `ok: true` en schreef `WorkMethod = $`). Het bewijs
was telkens een toets op iets wat in de buurt van de eis ligt: de bytes-route faalde niet, of de scan vond geen C, A of V.
De eis is dat de gewone writer alles schrijft wat in de bron staat. Daarom is de maat nu per slot, met de bestaande
slottabellen (`IFC_SLOT_TABLES` in `ifcSlotTables.ts`; de soort per slot staat in `ifcTaskSlots.ts`,
`ifcWorkControlSlots.ts`, `ifcResourceSlots.ts` en `ifcSequenceSlots.ts`). Na het openen schrijft de server het document
één keer met de gewone writer (`writeIFC`, zoals de export) en vergelijkt hij elk stuk met een slottabel, slot voor slot:

- leeg (`$`), een verwijzing of een afgeleid slot: gedragen; de writer schrijft daar zijn eigen verwijzing of berekening, en
  ontwerp §4.5 schrijft in een afgeleid slot altijd de waarde van de writer;
- constant: de waarde moet een waarde zijn die de gewone writer voor dit document in hetzelfde slot van dezelfde tabel
  schrijft; een `#` in een constant slot is nooit van de writer;
- domein, bij eigen herkomst (de owner history wijst naar `OPS`): gedragen, want OPS schreef de waarde en de lezer leest wat
  OPS schrijft;
- domein, bij vreemde herkomst (ook `OwnerHistory = $`): de writer moet in het gepaarde stuk (dezelfde GlobalId; een
  `IfcTaskTime` of `IfcLagTime` via zijn taak of relatie) dezelfde waarde schrijven;
- een argument dat in de lay-out van de bron geen slot heeft, moet leeg zijn.

Bij vreemde herkomst geldt `soortVreemd` uit de tabel. Tekst in de bron leest de toets zoals de tekstlezer: letterlijk in
een oud eigen bestand (versie `0.1`), anders gedecodeerd. Kan de bytes-route het bestand bewaren (er is een C, A of V), dan
stand 2; anders stand 3. De tekstroute met de gewone writer krijgt zo'n bestand niet meer. De tabel zoals de toets hem leest
(`#` = een constant slot waarin een verwijzing kan staan):

| tabel | slots |
|---|---|
| `IfcTask` | domein: globalId, name, description, identification, status, isMilestone, priority, predefinedType; verwijzing (eigen) / constant (vreemd): ownerHistory#; afgeleid: objectType; constant: longDescription, workMethod; verwijzing: taskTime |
| `IfcTaskTime` | afgeleid: name, statusTime; constant: dataOrigin, userDefinedDataOrigin; domein: durationType, scheduleDuration, scheduleStart, scheduleFinish, earlyStart, earlyFinish, lateStart, lateFinish, freeFloat, totalFloat, isCritical, actualDuration, actualStart, actualFinish, remainingTime, completion |
| `IfcWorkPlan` | domein: globalId, description; verwijzing (eigen) / constant (vreemd): ownerHistory#; afgeleid (eigen) / constant (vreemd): name; constant: objectType, identification, creators#, purpose, duration, totalFloat, predefinedType; afgeleid: creationDate, startTime, finishTime |
| `IfcWorkSchedule` (live) | domein: globalId; verwijzing (eigen) / constant (vreemd): ownerHistory#; constant: name, description, objectType, identification, creators#, purpose, duration, totalFloat, predefinedType; afgeleid: creationDate, startTime, finishTime |
| `IfcWorkSchedule` (baseline) | afgeleid: globalId, name, creationDate, startTime, finishTime; verwijzing (eigen) / constant (vreemd): ownerHistory#; constant: description, objectType, identification, creators#, purpose, duration, totalFloat, predefinedType |
| `IfcWorkCalendar` | domein: globalId, name, description, predefinedType; verwijzing (eigen) / constant (vreemd): ownerHistory#; afgeleid: objectType; constant: identification; verwijzing: workingTimes, exceptionTimes |
| resources | domein: globalId, name, description, objectType, predefinedType; verwijzing (eigen) / constant (vreemd): ownerHistory#; constant: identification, longDescription, usage#, baseCosts#, baseQuantity# |
| `IfcRelSequence` | domein: globalId, sequenceType; verwijzing (eigen) / constant (vreemd): ownerHistory#; constant: name, description, userDefinedSequenceType; verwijzing: relatingProcess, relatedProcess, timeLag |
| `IfcLagTime` | constant: name, dataOrigin, userDefinedDataOrigin; domein: lagValue, durationType |

Twee grenzen, met opzet:

- Een domeinslot van een stuk met eigen herkomst telt als gedragen. Gemeten: zou de toets ook die slots met de uitvoer
  vergelijken, dan vielen 41 eigen bestanden uit de repo uit stand 1, door de omrekening naar het minutenmodel,
  herberekende datums en oude notaties. Een ander programma dat een eigen stuk wijzigt en de owner history van OPS laat
  staan, valt daardoor niet op als het een domeinslot vult dat de lezer maar deels leest (bijv. een `Status` anders dan
  `STARTED`).
- Stukken zonder slottabel op main toetst de server niet per slot: de toewijzing (`IfcRelAssignsToProcess`), de onderdelen
  van een kalender (`IfcWorkTime`, `IfcRecurrencePattern`, `IfcTimePeriod`), psets en properties, het project, de owner
  history met persoon, organisatie en applicatie, de andere relaties en de kop. Wat daar van een ander programma staat,
  vangt alleen de scan (C, A of V). De toets leest elke tabel in `IFC_SLOT_TABLES`; een nieuwe tabel (zoals de relatietabellen
  van #1205) telt dus vanzelf mee.

Oude eigen bestanden: OPS schreef tot #39 (28 juli 2026) de naam `Bouwplanning v1.0` op het lopende werkschema; de huidige
writer schrijft daar `Construction schedule v1.0`, een constant slot. Eigen bestanden die main schreef, moeten blijven
schrijven (besluit van Trias, #1219 herstelronde 4). Daarom kent de toets voor dat ene slot ook die eerdere vaste waarde van de
eigen writer (`EARLIER_LIVE_SCHEDULE_NAME` in `targetForeignScan.ts`, naast de vaste waarden uit de uitvoer van de writer).
Zulke bestanden blijven in stand 1, en de kern, de HTTP-API en de headless server schrijven ze zoals main
(`check-headless-core.ts` punt 20 vergelijkt met de vastgelegde antwoorden van main in `headless/server/main-reference.json`).

Daarvoor zet de host `fileToolDeps.mainRouteUnlessForeign`. Dat houdt drie dingen van de app buiten de headless server: de
opdrachttekst van `file.export` (die van main), het wisselen naar een open tabblad en het lezen van
externe bronnen als bytes in `externalLink.refresh` (dat blijft de tekstroute van main). Een bestand in stand 2
of 3 gaat door de poort, de bytes-route en zo nodig de tekstroute; een bestand in stand 1 door de poort en één lezing. De
MCP-backup van een document in stand 2 bevat de planning en het bronkenmerk, geen modelbytes, zoals in de app (`mcp.md`);
wie die backup opent, krijgt een document zonder bron dat geen IFC schrijft.

**Importformaten.** Node heeft geen `DOMParser`. De MSPDI- en P6-XML-lezers van de app gebruiken hem;
de server zet daarom een eigen kleine XML-parser als `DOMParser` (`headless/mcp-server/src/xmlDom.ts`),
met precies wat de lezers gebruiken. De bestandsroute decodeert `.xml` als UTF-8 of UTF-16 LE/BE
(BOM, of zonder BOM met een expliciete UTF-16LE/UTF-16BE-declaratie). Ongeldige bytes, een strijdige
encodingdeclaratie en niet-ondersteunde encodings geven `VALIDATION`, zonder de planning te openen.
De byte-decoding van andere bestandstypen blijft ongewijzigd. Een DOCTYPE met eigen entiteiten weigert hij (geen
entiteit-expansie, geen externe entiteiten). CSV, XER en `.mpp` gebruiken geen browserglobals die in
Node 22 ontbreken (nagelopen: `TextDecoder`, `crypto.subtle` en `structuredClone` bestaan).

**Alle wegen waarlangs de server een IFC maakt** (nagelopen in de modules van de bundel, `// src/…`-regels in `server.mjs`):

| weg | waar | stand 3 |
|---|---|---|
| `file.export` | `prepareIfcOutput` en `writeTextFile`/`writeNewUserBytes` in `src/commands/files.ts` | dicht: `ifcFullWriteBlocked` als eerste controle, vóór de bestandslaag |
| MCP-backup vóór een wijziging | `ensureBackup` in `execute` (`src/commands/execute.ts`), `writeIFC` of `writeIfcx` in `backupService.ts`, `backupFs.ts` | dicht: `withheld` op de back-upbinding (`host.ts`), met dezelfde poort |
| opslaan, Opslaan als | `saveFlow.ts` via `file.save` en `file.saveAs` in `src/commands/files.ts` | dicht: zonder app weigeren ze elk document met gegevens van een ander programma voordat de opslagroute draait, en `prepareIfcOutput` toetst `ifcFullWriteBlocked` |
| automatisch opslaan, de export met bibliotheek | `fileSlice.ts`, `fileAutoSave.ts` | onbereikbaar: `file.autoSave` en `file.exportAs` geven zonder app `NEEDS_APP` voordat ze draaien, en ze schrijven via Tauri of de browser |
| tekst om koppelingen terug te lezen | `dependentCandidates.ts`, `openSourceDocument.ts` | geen bestand: alleen tekst in het geheugen, en alleen vanuit `fileSlice.ts` |
| bibliotheekbestand | `writePoolIFC` en `writePoolIFCX` in `libraryIfc.ts`, via `file.exportAs` en `library.export` | onbereikbaar: beide geven zonder app `NEEDS_APP` voordat ze draaien; de bibliotheek zelf is JSON en in Node een no-op |

De andere opdrachten schrijven geen bestand. `externalLink.refresh` leest alleen; dupliceren, wisselen, ongedaan maken
en een nieuw document blijven in het geheugen.

**MCP-backups.** Vóór de eerste wijziging per document schrijft de server een backup in IFC of IFCX naar
`<data-dir>/ai-backups/<document>/`, met hetzelfde uitdunbeleid (`BACKUP_RETENTION`) als de app.
Nieuwe backups hebben na de tijdstempel de uitgang `.ops-<hash>.ifc` of `.ops-<hash>.ifcx`. De hash bestaat uit
de eerste 32 hexadecimale tekens van de SHA-256 van de backup. Een onderbroken of gewijzigde kopie telt bij
het opruimen niet mee en blijft staan. Oudere IFC-backups met alleen een tijdstempel tellen nog mee.
Losse IFCX-bestanden zonder hash blijven ongemoeid. De agent kiest die map niet. Een document in stand 3 krijgt geen back-up; het antwoord zegt dat in `backupWithheld` (zie
*Gegevens van een ander programma*).

## Inventaris van de opdrachten

Twee tools en 142 opdrachten. `tools/list` geeft dezelfde twee tools en `planner_command_search` dezelfde opdrachten als in de app:
zonder `search` alleen de namen, met `search` de beste eerst met dezelfde beschrijvingen en schema's, hoogstens `max` (standaard 20) en samen
hoogstens 12.000 tekens, met `total` als er treffers wegvallen en `groups` als niets past. De rangschikking is die van de launcher
(`src/commands/rank.ts`, een kopie van `rank.rs` in `openaec-command`; wijzig beide), met de Engelse `keywords` van elke opdracht.
Een hele naam geeft alleen die opdracht. `server.mjs commands [--search …] [--json]` geeft dezelfde lijst zonder een server te starten,
ook als AI uit staat; `--json` heeft de zoekwoorden erbij (`tests/mcp/cases-headless-server.ts` vergelijkt ze per opdracht). Er zijn geen uitzonderingen.

| groep | opdrachten | stand |
|---|---|---|
| lezen | `project.get`, `document.inspect`, `task.list`, `task.get`, `structure.list`, `schedule.criticalPath`, `calendar.list`, `resource.list`, `resource.histogram`, `baseline.list`, `baseline.compare`, `schedule.analyzeDelay`, `document.list` | headless |
| XER-herkomst | `xer.inspect` | headless |
| taken | `task.add`, `task.update`, `task.delete`, `task.move`, `task.setInterruptions`, `task.setCodes`, `task.indent`, `task.outdent` | headless |
| codes en velden | `structure.edit` | headless |
| relaties | `dependency.add`, `dependency.update`, `dependency.delete` | headless |
| kalender, project | `calendar.update`, `calendar.replaceAll`, `project.new`, `project.update`, `project.move`, `project.renameTaskType`, `project.renumberWbs`, `project.wbsAutoNumber`, `schedule.calculate` | headless |
| resources | `resource.edit`, `assignment.edit`, `resource.level`, `resource.clearLeveling` | headless |
| baselines | `baseline.save`, `baseline.activate`, `baseline.rename`, `baseline.delete` | headless |
| documenten | `file.new`, `document.switch`, `document.duplicate`, `edit.undo`, `edit.redo` | headless |
| toegang | `app.folders` | headless |
| bestanden | `file.export`, `file.open`, `file.save`, `file.saveAs` | met adapter: Node `fs` in de werkmap of de gekozen mappen |
| voortgang | `progress.import`, `weekly.import` | met adapter: Node `fs` in de werkmap of de gekozen mappen (leest alleen bladen daarbinnen) |
| externe relaties | `externalLink.refresh`, `externalLink.edit` | met adapter: Node `fs` in de werkmap of de gekozen mappen (leest alleen bronnen daarbinnen) |
| gids | `guide.get` | met adapter: teksten ingebed in de bundel |
| rapport | `report.pdf` | met adapter: letters, HarfBuzz en vertalingen ingebed in de bundel; schrijft alleen een nieuw bestand in de werkmap of de schrijfmap |
| resourcebibliotheek | alle `library.*` | alleen in de app (`needsApp: true`): de bibliotheek staat in de app-gegevens, niet in een document |
| eigen werksoorten | alle `taskType.*` | alleen in de app (`needsApp: true`): de eigen werksoorten staan in de app-instellingen, niet in een document |
| scherm | alle `view.*`, `column.*`, `window.*`, `layout.*` en `template.*`; de selectie (`edit.select`, `edit.selectAll`, `edit.deselect`, `edit.copy`, `edit.paste`, `task.insert`, `task.set*` behalve `task.setInterruptions` en `task.setCodes`, `task.dissolve`, `task.reorder`, `task.removeInterruption`, `resource.assign`, `dependency.chain`, `dependency.pick`); `file.exportAs`, `file.openRecent`, `file.openExample`, `file.autoSave`, `file.autoSaveByDefault`, `document.addPlanning`, `document.close`, `document.useVariant`, `externalLink.findDependents`, `externalLink.updates`, `externalLink.settleUpdate`, `site.projects`, `site.saveTasks` | alleen in de app (`needsApp: true`): de server weigert ze met `NEEDS_APP` voordat ze draaien |

Samen: 48 headless, 10 met adapter, 84 alleen in de app. De opdrachten van het tabblad *AI* zijn alleen voor de gebruiker en staan niet in de lijst.

Gantt, dialogen en lint hebben een scherm nodig en zitten niet in de server. De opdrachten die
het scherm bedienen of automatisch opslaan staan wel in de lijst, met `needsApp: true`.

`report.pdf` maakt het Gantt-rapport met de standaardinstellingen van de Report Studio, of met `report` een van de
lijstrapporten van het paneel *Rapportage* (`services/print/tableReportPdf.ts`), in het Engels of in de taal van
`language`. De letters en vertalingen zijn die van de app. Tekens die geen van de rapportletters heeft (zoals Chinees,
Japans of Koreaans) zet de app als afbeelding in de PDF; zonder venster kan dat niet en weigert de opdracht met de reden.

## Hoe het gebouwd is

| deel | waar |
|---|---|
| ingang, opties | `headless/mcp-server/src/node/main.ts`, `options.ts` |
| host: storecontext en host-functies, zonder Node | `headless/mcp-server/src/host.ts` |
| wat de host van buiten nodig heeft (`HeadlessPlatform`) | `headless/mcp-server/src/platform.ts`; voor Node `node/platform.ts` |
| keuze van de gebruiker (*Toegang voor AI*) | `src/services/agents/agentChoice.ts`, `headless/mcp-server/src/node/agentFiles.ts` |
| bestandstoegang, slot voor schrijfacties | `headless/mcp-server/src/node/nodeFs.ts`, `appLock.ts` |
| XML-parser voor MSPDI en P6 XML | `headless/mcp-server/src/xmlDom.ts` |
| letters en vertalingen van het rapport | `headless/mcp-server/src/reportFiles.ts`, uit de ingebedde bestanden |
| ingebedde bestanden (handleiding, skills, letters, vertalingen, IFCX-schrijver) | `scripts/lib/headless-assets.mjs` |
| MCP-backups | `headless/mcp-server/src/node/backupFs.ts` |
| transports | `headless/mcp-server/src/node/stdio.ts`, `http.ts` |
| bouw en grenscontrole | `scripts/build-mcp-server.mjs`, `scripts/lib/headless-bundle.mjs` |
| dezelfde host zonder Node, voor een eigen JavaScript-motor (`globalThis.ops`) | `headless/ops/entry.ts`, gebouwd met `scripts/build-ops.mjs` |

Geen tweede kopie van opdrachtlogica. De server gebruikt de dispatcher, de registry, `src/commands/runtime.ts`, alle
opdrachten en de requestlaag van de app ongewijzigd. Wat in de app uit Tauri komt, vult de host in via
naden die de app al had of die er voor deze server bij kwamen:

| naad | app | headless |
|---|---|---|
| `fileToolDeps.getFs` (`src/commands/files.ts`) | Tauri plugin-fs, scope `$HOME`; een agent alleen in de gekozen mappen | `nodeFs.ts`, scope = werkmap of de gekozen mappen |
| `fileToolDeps.mainRouteUnlessForeign` (nieuw) | `false` | `true`: bytes alleen voor een vreemd deel, anders de route van main |
| `McpFileFs.writeNewUserBytes` | `place_file_exclusive` | `link` naar de nieuwe naam in `nodeFs.ts` |
| `McpFileFs.confine` (optioneel, nieuw) | ontbreekt: de Tauri-capability is de harde grens | `realpath`-controle |
| `globalThis.DOMParser` | de browser of webview | `xmlDom.ts` |
| `guideToolDeps.fetchImpl` (nieuw) | ontbreekt: `fetch` op de eigen bundel | ingebedde teksten |
| `installReportAssets` (`src/services/pdf/reportAssets.ts`) | Vite-URL's, ook als lettertype in de pagina | ingebedde letters en HarfBuzz, zonder pagina |
| `reportToolDeps` (`src/commands/report.ts`) | vertalingen van `i18n/config`, eigen weergaven, instellingen van de Report Studio | ingebedde vertalingen, de standaardinstellingen |
| `createAppBackupService(app, { getFs, autoBackupEnabled })` | `appDataDir` via Tauri | `backupFs.ts` |
| `createRequestHandler` (`requestHandler.ts`) | via Tauri-events en Rust | `http.ts` |

Om de server zonder React, Tauri en de app-singleton te kunnen bundelen, staan deze delen nu in eigen
modules zonder singleton. De oude modules exporteren alles opnieuw, dus de app verandert niet:

- `requestHandler.ts` (sessies, wachtrij, activiteitenlog) uit `server.ts`;
- `context.ts` (`createMcpContext`), gebruikt door `buildMcpContext`;
- `backupService.ts` (de kern) uit `backup.ts`;
- `freshness.ts` uit `staleGuard.ts`;
- `src/state/blockingDialogs.ts` (`isBlockingDialogOpen`) uit `shortcutRegistry.ts`.

De bouw faalt als React, React DOM, `@tauri-apps/*`, `src/state/appStore.ts`, `src/components/`,
`src/hooks/` of de i18n-UI-config in de bundel komt.
`verify:store-boundaries` weigert een waarde-import uit `appStore` in de servercode en in de vijf
modules hierboven. `verify:cycles` kijkt ook naar de servercode.

`tests/mcp/bridgeMirror.ts` (de spiegel van de Rust-bridge voor `cases-externe-client.ts`) gebruikt
nu `http.ts`. Er is dus één Node-kopie van het HTTP-contract van de bridge. Wijzigt `mcp_bridge.rs`,
pas dan `http.ts` mee aan.

## MCP-bundels

`npm run build:mcpb` levert twee releasebestanden met dezelfde programma's. Claude Desktop
installeert de `.mcpb`. Voor een andere lokale MCP-client pak je `open-planner-studio-mcp-<version>.zip`
uit. Gebruik voor stdio het volledige pad naar `node` als opdracht, één argument met het volledige pad naar `server/index.mjs`
en, als je één werkmap wilt, de omgevingsvariabele `OPS_MCP_ROOT` met het volledige pad ernaartoe.

Met een actieve bridge werk je via de app. Zonder bridge doet de bundel wat de gebruiker bij
*Als de app dicht is* koos: de app starten met `--ai` (`integrations/claude-desktop/src/launchApp.ts`, het
programma staat in `program.json`), `server/headless.mjs` starten in de gekozen mappen, of alleen de
statustool met de reden. Voor uitsluitend bestandswerk kun je dat bestand ook rechtstreeks starten met
de opties van `server.mjs` hierboven.

## Tests

| test | wat hij bewijst |
|---|---|
| `tests/mcp/cases-headless-server.ts` (deel A) | De host achter `http.ts` doorstaat dezelfde controles als de bridge (`externalClient.ts`): sessies, 400/404, token, Origin, alleen lezen, pauze, documentanker. Het slot (A1): de echte `createAppLock` in `createNodeFileFs` met een tijdelijke registermap: open bestand geweigerd en byte-gelijk, lezen mag, ander bestand vrij, symlink en andere schrijfwijze geweigerd, dood pid vrij, onbruikbaar register (met levend pid, zonder pid, onleesbare map) weigert alles, `.tmp` genegeerd, `open-files.<slug>.json` telt, doel en registerpad allebei niet bestaand en gelijk geweigerd, dode link in het register geweigerd. |
| `tests/mcp/cases-headless-server.ts` (deel B) | Bouwt `server.mjs`, kopieert de uitvoer naar een lege map buiten de repo en start hem daar. Over stdio met de officiële SDK-client: `tools/list` = de twee tools en `planner_command_search` = de opdrachten van de app, gids en skills ingebed, een voorbeeld openen → taken en relaties toevoegen → rekenen → opslaan → opnieuw openen → vergelijken, de backup, en de padbeveiliging (buiten de werkmap, `..`, symlinks, dode link, relatief pad), en het slot met `OPS_MCP_DISCOVERY_DIR` op een tijdelijke map (`file.export` met `overwrite: true` op een open bestand geweigerd en byte-gelijk, lezen mag, symlink, dev-register, `.tmp`, dood pid, onbruikbaar register). Over HTTP: `tools/list`, fout token, Origin, ontbrekende en onbekende sessie-id, en de startweigeringen. |
| `tests/mcp/cases-headless-server.ts` (vreemd deel) | Deel A: een externe pset gaat mee naar een nieuwe naam met de wijziging, over de bron, de kopie en een gewoon bestand weigert de export bytegelijk; een gebouwmodel komt bytegelijk terug; een Bonsai-wijziging die de merge niet draagt weigert met `merge-needs-phase2` zonder bestand; de eigenschapsproef over 142 bestanden, met de verwachte importuitkomst per bestand en de tellingen als assertie, (`headlessCorpus.ts`: de eigen reeks met de verwachte stand per bestand en 48 bestanden met een externe pset aan project, taak of kalender, in IFC4X3_ADD2, IFC4X3_ADD1, IFC4 en IFC2X3, met gewone ids en ids vanaf de scannergrens, met en zonder BOM): de kopie bevat elke regel van de pset, of de export weigert met `VALIDATION` en er is geen kopie, en elk eigen bestand staat in zijn stand; `writeNewUserBytes` direct (nieuwe naam, bestaand doel, een doel dat vlak vóór de plaatsing verschijnt, schrijf- en plaatsingsfout). Deel B: dezelfde export met de gebouwde server. |
| `tests/mcp/cases-headless-server.ts` (slots) | Deel A, "A eigenschap (1136 ronde 3)": per slot uit `IFC_SLOT_TABLES` een geval (`slotCorpus` in `headlessCorpus.ts`): elk constant slot bij eigen en bij vreemde herkomst, en elk domeinslot bij vreemde herkomst, met een waarde van een ander programma naar wat het schema toelaat (tekst, verwijzing, enumeratie, getal, datum, duur). 117 gevallen; een nieuw slot krijgt vanzelf een geval, en de proef faalt als een constant slot er geen heeft. Per geval: de kopie heeft het slot byte voor byte, of de export geeft `VALIDATION` en er is geen kopie; na een eerste taakwijziging in stand 3 `backupWithheld` en geen nieuw bestand, in stand 2 een planningsback-up met `OPS_RecoveryForeignSource`, in stand 1 een back-up met het slot. Deel B: het geval van de review (taak #52 met `OwnerHistory = $` en een `WorkMethod`) via stdio met de gebouwde server: export naar een nieuwe naam en over de bron `VALIDATION`, de eerste wijziging `backupWithheld`, geen bestand erbij, de bron bytegelijk. |
| `tests/mcp/cases-agent-choice.ts` | De voorrang van de launcher boven de eigen keuze, met echte bestanden in een tijdelijke `XDG_CONFIG_HOME`; en een host zonder `--root`: openen uit de leesmap, `SCOPE` daarbuiten en bij schrijven in de leesmap, exporteren in Documenten, en `NOT_ALLOWED` met de launcher in de reden. |
| `cases-externe-client.ts` | Ongewijzigd; draait nu via `http.ts`. |

## Niet getest

- Windows en macOS: CI draait de tests op Linux. De padregels voor Windows (stationsletters,
  hoofdletters) en junctions zijn niet op Windows zelf getest.
- Claude Desktop en Claude Code zelf: de tests gebruiken de officiële SDK-client.
- `.mpp` openen via de server: de repo heeft geen `.mpp`-bestand om mee te testen. De lezer gebruikt
  geen browserglobals; MSPDI, P6 XML, CSV en XER zijn wel getest.
- De wissels tussen controle en bestandsoperatie (route A: een map wordt een link tussen `realpath` en
  `stat`; route B: een map verhuist mét het halffabricaat naar buiten) zijn getest met een haak in
  hetzelfde proces (zelfde module als in de bundel), niet tegen het losse bestand: een race is van
  buitenaf niet op het juiste moment te maken. Alleen op Linux.
- Het slot op macOS en Windows (bestandsidentiteit, hoofdletters, `process.kill` op Windows) en met een
  echte draaiende desktop-app: de tests schrijven het register zelf.
- UNC-werkmap op Windows (`\\server\share`): het lexicale pad wordt nu `/server/share/…`. Vervolgwerk.
