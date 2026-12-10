# Handoff — #804 fase 1: lezen, schrijven en controles

Dit bestand is de bron bij compactie en voor Trias. Houd het actueel bij elke stap. Gaat vóór de merge van de laatste PR
van fase 1 naar `docs/archive/handoffs/` (bij fase 0 ging dat mis: zie `HANDOFF-2026-11-09-804-fase0.md`).

## Waar het staat (gewone taal)

Het ontwerp (versie 20) en fase 0 zijn gemerged in main. Fase 0 bewees dat de app bij een eigen bestand precies het eigen
deel herkent. Fase 1 bouwt het echte openen en opslaan van een IFC-bestand met een gebouwmodel, achter een flag: eerst
lezen, dan schrijven, dan de controles vóór opslaan. Zolang de flag uit staat, verandert er niets voor de planner.
Het lezen (1a) en het schrijven (1b, #867) zijn gemerged in main: de writer laat het gebouwmodel staan en zet de
planning ertussen, en bij twijfel weigert hij. #886 is gemerged in main; de merge wordt daar getoetst via de toestand die
na openen in de app staat. #898 en #903 zijn gemerged in main: de tijdzone en oude kalender zijn afgedekt en de volledige
herleestoets bewaakt ook ongewijzigde getallen exact. #908 is op 13 november gemerged in main als `c1a21a2b0`: het
bronbehoud per duur-, rest- en lagslot (1109) en de smalle verklaring voor de vervallen importvlag (1116) zijn daarmee
binnen. Daarna volgt 1c, met de eisen hieronder; het afzonderlijke
kalenderherstel van 1120 hoort bij #910. De afronding van een duur of rest met 17 cijfers bij gewone opslag blijft als
VERVOLG 1113 staan. Opslaan met een vreemd deel blijft geweigerd tot 1c.

## Bronnen

- Ontwerp: `docs/superpowers/specs/2026-11-07-gebouwmodel-behouden-ifc-ifcx-design.md` (v20). Fase 1: §8, en §4.1–4.4,
  §4.8–4.10, §4.12, §4.13, §10.
- Uitkomst van fase 0: `docs/superpowers/evidence/2026-11-ifc-fase0.md` (afwijkingen 6–9 zijn werk voor fase 1).
- Handoff van fase 0: `docs/archive/handoffs/HANDOFF-2026-11-09-804-fase0.md`.
- Code van fase 0: `src/services/ifc/foreign/` (scanner, indeling), poort `tests/planning/check-ifc-foreign-classify.ts`.

## Afspraken

| Afspraak | Wie, wanneer |
|---|---|
| Elke fase op een eigen branch vanaf `main`. Reviews gaan naar GPT-6.1-Terra (Codex, xhigh, priority); zegt Terra ja en raakt de PR opslaan, gegevensverlies, het bestandsformaat, het openen van bestanden of beveiliging, dan volgt één gerichte run van GPT-6.1-Sol (xhigh) op die punten, bewezen met echte code en echte bestanden. Bij een BLOKKEERT van Sol een fixronde, daarna kijkt Sol opnieuw naar dat punt. Mergen bij een groene CI en de laatste ja op de laatste code. Elke ronde een nieuwe `delegate_task` met de vorige bevindingen | Ethan, 2026-11-11 |
| Zolang Codex geen tegoed heeft: review door één reviewer op Opus 5.5 (xhigh), en dat staat in de PR-tekst; daarna weer Sol en Terra. Een commit met alleen `knownbugs.md` na een ja hoeft geen nieuwe review; raakt hij ook ander tekstwerk, dan een korte tekstcheck | wrakko, 2026-11-10 |
| Mergen doet de orkestrator zelf: `gh pr merge <nr> --merge --admin --match-head-commit <sha>`, bij een groene CI en een ja van Sol op de laatste commit; merge-commit aan wrakko melden (wiki/inzichten/merge met admin.md) | wrakko, 2026-11-10 |
| De orkestrator (deze thread, sinds 10 november op Fable 5.2) coördineert en bouwt niet zelf; bouwers en reviewers draaien op Opus, Sol of Terra, niet op Fable; een council draait met Opus en Sol | Ethan, 2026-11-09/10 |
| `place_file_exclusive(from, to)` pas in fase 2, met de voorwaarden in §11; in fase 1 geen Rust-commando | wrakko, 2026-11-09 |
| Een wijziging in `.github/workflows/` pusht Trias: het token op aia09-mp50 heeft geen `workflow`-scope | wrakko, 2026-11-09 |
| VERVOLG uit een review naar `knownbugs.md` op de PR-branch; 1007 is gebruikt door #863 | werkwijze |
| Knownbugs: fase 1 gebruikte 1011–1035 (1026 is de LiteralTimes-bug van de writer, buiten #804; 1008–1010 bleven ongebruikt). Sinds 10 november heeft deze sessie het blok 1100–1149 en gebruikt alleen nummers daaruit; is het blok vol, dan een volgend blok vragen aan wrakko | Ethan via wrakko, 2026-11-10 |
| Elke feature flag krijgt een schakelaar in het verborgen blok Experimenteel, ook `ifcForeignContent`. Wat achter de flag zit, moet met de flag aan veilig zijn bij opslaan; een stap die met de flag aan data kan verliezen, is een BLOKKEERT. Dit staat in elke reviewbrief | Ethan via wrakko, 2026-11-10 |
| Regel voor de merge-writer: bij twijfel weigeren. De duur- en tijdtoets is een lijst van vormen die mogen (`src/services/ifc/foreign/durationForms.ts`). Een waarde die een OPS-versie zelf schreef, mag nooit laten weigeren: eerst op de lijst, anders de bronwaarde letterlijk laten staan; weigeren alleen als de planner dat veld zelf wijzigde | wrakko, 2026-11-10 |
| Leesfouten die ook op main zitten (1028, 1029, 1033, 1034, 1035) repareert de thread "Trias · IFC-lezer". In #804 alleen weigeren, de lezer niet aanpassen. Staat een fix in main, dan gaat de weigering weg bij het bijwerken met main (zo gedaan voor 1027 met #871 en 1026 met #872) | wrakko, 2026-11-10 |
| Werkwijze van de eigenaar voor deze sessie (13 november 2026): een onderdeel is goed genoeg om op door te bouwen als het gewone geval werkt en bewezen is, wat al werkte nog werkt (flag uit = main), en wat bij zeldzame gemaakte invoer misgaat als knownbug op de lijst staat; idee en structuur moeten meteen kloppen. De review stelt de vraag of het volgende onderdeel erop kan bouwen. De eindlijst wordt afgewerkt als de keten werkt en vóór de flag aan mag. | Eigenaar via orkestrator / akkoord wrakko, 2026-11-13 |
| Na het onderzoek van 13 november 2026 (rapport bij de orkestrator; akkoord wrakko): de volgorde gaat niet om, fase 1c loopt door zoals gepland. PR 8 krijgt erbij: niets veranderd sinds openen, dan gaan de bronbytes terug (met een bestand zonder vreemd deel in de test). PR 7 houdt op de mergeroute de bron-GlobalId en het bron-#id van gekoppelde hulpregels, zonder wijziging van de gewone writer (vervangt T4; met een test dat de gewone writer zonder model byte voor byte gelijk blijft aan main). Letterlijke regels voor onaangeraakte stukken pas na PR 11, met bewijs per geval. | Eigenaar via orkestrator / akkoord wrakko, 2026-11-13 |
| Afwijking van het ontwerp, knownbug 1131 stap 1: `pendingSha256` is een optioneel veld in herstelmanifest versie 5, niet in een nieuwe versie 6. Reden: een oudere app weigert een manifest van een hogere versie helemaal en verliest dan het crashherstel van alle documenten; een onbekend veld negeert hij, en hoogstens krijgt het vervangen document "bron ontbreekt" | technisch beslisser, 2026-11-16 |
| Afwijking van het ontwerp, knownbug 1131 stap 1: de controle "staat op het eigen bestand nog de bron" vergelijkt het bestand in stukken van 1 MiB byte voor byte met de bronbytes in het geheugen, in plaats van het hele bestand te lezen en een sha256 te vergelijken. Reden: dat is exact, vraagt een vast klein geheugen en is sneller; de sha256 blijft voor het herstel, waar de bytes niet in het geheugen staan | technisch beslisser, 2026-11-16 |
| Geen zware runs lokaal: CI | AGENTS.md |

## Verdeling van fase 1 (7 PR's, elk achter de flag)

1. **1a lezen** (branch `feat/804-fase1a-lezen`): openen als bytes op elke route, scanner en indeling in een Worker,
   `ifcSource` in het document, de lezer met C-context (planning uit een bestand met model), de weigering blijft zonder
   flag. Met flag en een vreemd deel: openen mag, opslaan wordt geweigerd met een melding tot 1c. Ook: afwijking 6
   (`readIFC` volgt `selectPlanning`, ook de uitzondering voor een eigen live-schema), afwijking 7 (wat de app doet als de
   scanner een bestand weigert dat `readIFC` wel opent), knownbug 1007 (ids boven 2^31−1).
2. **1b schrijven** (branch `feat/804-fase1b-schrijven`): de writer met behouden ids (§4.3, §4.4, §4.10 opbouw van de
   uitvoer), afwijking 8 (writer en lezer gebruiken dezelfde constanten als het register).
   **Ook in 1b** (wrakko, 10 november 2026; VERVOLG 3 van Sol uit ronde 5 van #864): het contract-commentaar van
   `src/services/ifc/foreign/targetModelScan.ts` noemt de strengere afwijkingen tegenover `readIFC` (complexe instantie
   met een producttype; een scan zonder uitkomst; een modelbestand dat `readIFC` om een andere reden niet opent, zoals
   afgekapt of met een NUL-byte vóór de kop, omdat `First.Space` alle bytes `<= 0x20` overslaat), en de pariteitstest
   in `tests/planning/check-ifc-target-model-scan.ts` neemt die gevallen expliciet op.
3. **1b-vervolg: de merge via de route van de app** (knownbug 1105, BLOKKEERT vóór 1c; PR #886, branch
   `feat/804-fase1b-vervolg-app-route`). Besluit van Trias (wrakko, 10 november 2026), de vier voorwaarden letterlijk:
   - "#867 krijgt nu in fixronde 8 alleen het dubbele #id (1100, hoogste #id uit de hele tekst) en de kleine punten.
     Daarna een kleine ronde 8."
   - "De nieuwe PR "de merge via de route van de app" start direct na de merge van #867, vanaf main, en moet in main
     staan vóór 1c begint. Zet dat als harde eis in knownbugs.md en in de PR-tekst van #867."
   - "In die PR openen alle merge- en verliestoetsen via de route van de app (openOpenedFile met de flag). Draai de hele
     telling en alle verliestoetsen daar opnieuw. Vindt dat ergens echt verlies in plaats van te veel weigeren, dan is
     dat een BLOKKEERT in die PR [...]."
   - "Neem daar ook de ene definitie van "gewijzigd" (mergeWriter.ts tegenover lossCheck.ts), 1102 en 1104 in, en zet de
     pariteitstest op de huidige main met de oude-tags."
4. **1b-vervolg 2: tijdzone en oude kalender** (#898, gemerged in main op 11 november 2026). Alleen 1111 (`sameMeaning` op de vaste tijdas)
   en de kalender van 1108 (`workCalendarSlots` voor de oude indeling), plus tests en tekst. 1109 is uit deze PR:
   TASKTIME_SLOT_FIELDS en het bewaren van duur/rest zijn weer exact die van main `d456e6e7b`. De twee herschreven
   fixtures blijven bewust geweigerd, met herkomstbewijs en redenen in de PR-tekst en `OWN_MAY_REFUSE`.
5. **1107: volledige herleestoets** (#903, eigen branch). Moet vóór het aansluiten in 1c af zijn. Deze PR raakt die
   worktree niet. Kosten van opnieuw openen en rekenen apart meten (1021).
6. **1109 en 1116**: #908 is gemerged in main op 13 november 2026 (`c1a21a2b0`), na #903. Duur en rest behouden hun bronvorm elk apart; `carried` vergelijkt de
   betekenis binnen de bestaande lijst van exact gelezen duurvormen. Een lag-eenheidswijziging laat het getal letterlijk.
   Proeven gebruiken de echte voortgangs- en duuracties; de naad blijft ongewijzigde getallen exact bewaken. Alleen een
   importvlag die tegenover `opened` vervalt verklaart het verdwijnen van haar property, lege pset en koppeling. Extra
   herkomstgegevens blijven bewaakt; 1110 blijft afzonderlijk. De gewone opslag en afronding van 1113 veranderen niet.
7. **1c controles**: controles 1 en 2 met `planningCanon`, `ifcSource` vernieuwen na opslaan, opslaan aan achter de flag.
   **Eis voor 1c** (Trias, 11 november 2026): de bewerkingen in de telling lopen via de acties van de app, niet kaal op het domein (nu duur en voortgang; doorrekenen gebruikt de duuractie plus F5).
   **Eis voor 1c** (wrakko, 10 november 2026; uit de zoektocht van fixronde 3 van #864): de headless MCP-server kent geen
   flag, geen `ifcSource` en geen doelcontrole op inhoud (de gedeelde laadcode herkent wel het kenmerk uit een backup). `planner_export_ifc` roept wel
   `refusedWriteTarget` aan (`src/services/mcp/tools/fileTools.ts:347-349`), maar de headless fs geeft geen
   `scanTarget` (optioneel, `fileTools.ts:86-90`; `headless/mcp-server/src/host.ts:127`), dus een bestaand modelbestand
   in `--root` is daar niet leesbaar en mag overschreven worden (`headless/mcp-server/src/nodeFs.ts:358`). Openen gaat
   nog als tekst met de modelweigering van main; de bytes-route voor headless is fase 2 (§4.12, §8). Zodra 1c opslaan
   met een vreemd deel aanzet, krijgt de headless route minstens de doelcontrole op inhoud (een `scanTarget` in
   `nodeFs.ts`), of hij weigert schrijven naar een bestaand IFC met model. Anders is 1c niet klaar.
   **Eis voor 1c** (wrakko, 9 november 2026; knownbug 1011): zodra opslaan aan gaat, mag geen vreemd deel stil
   verloren gaan, ook niet bij een onbekend schema (§4.11). Anders is 1c niet klaar.
   **Eis voor 1c** (wrakko, 10 november 2026; uit de zoektocht van fixronde 3 van #864): een bron met vreemde gegevens
   maar zonder model, die niet meer open is, moet beschermd zijn. Nu beschermt de doelcontrole alleen een bestaand
   bestand met `IfcProduct`/`IfcTypeProduct` (`src/services/ifc/foreign/targetModelScan.ts`), en het kenmerk alleen
   zolang het document open is of via herstel en MCP-backup; een gewone opslag schrijft het kenmerk bewust niet
   (`src/state/ifcSaveInput.ts:36-39`). Na export of Opslaan als naar een ander bestand en heropenen kan zo'n bron
   (bijv. een IFC met een externe pset) overschreven worden. Anders is 1c niet klaar.
   **Eis voor 1c** (wrakko, 10 november 2026; knownbug 1022): bij een eigen project (P) met een gedeelde eerste owner
   history weigert de merge een gewijzigde auteur of een gewijzigd bedrijf (`projectgegevens`, `lossCheck.ts`). Richting 1:
   op de bytes-route auteur en bedrijf lezen uit de owner history van het IfcProject of het werkplan (die schrijft de
   writer zelf). Zolang de planner bij een eigen bestand met een model zijn auteur niet kan wijzigen, gaat opslaan niet
   aan. Anders is 1c niet klaar.
   **Eis voor 1c** (wrakko, 10 november 2026; knownbug 1021): de merge mag de bron niet bij elke merge opnieuw scannen;
   bij 300 MB terug naar ongeveer het niveau van ronde 1 van #867 (merge 6,7 s, piek 1,2 GB; na fixronde 2 13,0 s en
   1,7 GB). Anders is 1c niet klaar.
   **Eis voor 1c** (wrakko, 10 november 2026; knownbug 1104): 1c gaat niet naar main zolang een eigen bestand van
   v2026.7.4 tot v2026.7.14 met een baseline en een model weigert bij het wissen van een baselinetaak. Opgelost in
   #886; de proeven staan in `check-ifc-foreign-oude-eigen.ts` en in de telling.
   **Eis voor 1c** (Ethan via wrakko, 10 november 2026): de merge-writer aansluiten mag alleen als hij met de flag aan
   op elke opslagroute (Opslaan, Opslaan als, AutoSave en herstel, export, MCP, headless) veilig is, met een test met
   de flag aan.
   **Bij 1c** (besluit van Trias, 11 november 2026; knownbug 1112): de toestand "bron ontbreekt" van §4.14 afmaken: het
   echte herstel (de bron teruglezen op sha256), en de keuze van Ethan of Opslaan als met een tekst erbij komt. Tot dan
   weigert na herstel elke IFC-opslag van een document met een vreemd deel (#886, fixronde 2).
   **Voor 1c** (review ronde 6 van #867, VERMOED laag): `writeIfcMerge` geeft `literalCalendarIds` niet terug;
   `writeIFCWithChoices` doet dat wel. Na het aansluiten moet de sessie een nieuw letterlijke kalender onthouden.
   **Opgelost in #886** (was knownbug 1102, besluit van Trias 10 november 2026): wordt een kalender bij een opslag
   letterlijk, dan schrijft de merge alle datums op die kalender (taaktijden, werktijden, baselinerijen) in de vorm van
   de writer, zoals een gewone opslag op main. Alleen bij P-stukken, alleen in slots die de lezer exact leest, en alleen
   als herlezen via de route van de app dezelfde planning geeft; anders weigert de merge. De toets van Trias
   (`check-ifc-foreign-oude-eigen.ts`): tien oude eigen bestanden met model geven na een duurwijziging, F5 en opslaan
   dezelfde planning als zonder model met een gewone opslag.
   **Voor 1c** (review van #881, knownbug 1100, VERMOED midden): V-bytes kunnen een entiteit bevatten die de scanner
   niet ziet; een nieuw `#id` van de writer mag daar niet mee botsen. Ronde 7 van #867 toetst dit.
   **Bij voorkeur in 1c** (wrakko, 10 november 2026; knownbug 1023, VERVOLG): stabiele GlobalIds voor onze eigen
   hulpstukken (`OPS_Resource` en de andere psets en relaties); het is onze eigen writer.

## Werk

- 2026-11-24: fixronde 6 van #1183 (F3-1; review Sol ronde 6, nee, drie blokkades: een dagtaak met een tweede duur of restduur in minuten, een project op het lege tekstpad `t-` dat opent en dan niet op te slaan is, een werkelijk einde met 50 % voortgang). Besluit van de technisch eigenaar: R4, de lezer aanvaardt een bestand alleen als de eigen schrijver het voor de gelezen planning precies zo zou schrijven, als toets met het eerste verschil (object en veld), nooit als reparatie. Gebouwd als één functie, `ownFileFor` in `src/services/ifc/ifcx/ownFile.ts`, die `writeIfcx` en de toets in `readIfcx` allebei aanroepen; de lezer zet de gelezen planning eerst door `payloadFromImport` en `buildWriteIFCInput`, omdat de STEP-rondgang alleen via die route een vast punt is. R0 en R2 bij lezen en de R3-toets gingen op in R4. Een lege GlobalId telt als afwezig; `recordedFields` zijn de velden met een waarde (het veld `recorded` verviel, want het overleefde openen en opslaan niet). Meetproef: volgorde om en om, verhouding als eigen regel in de log, alleen in de pool. Detail: `docs/ifcx-profiel.md`, *R4*.
- 2026-11-24: fixronde 5 van #1183 (F3-1, IFCX-kern; review Sol ronde 5, nee, drie blokkades: een eindmijlpaal schoof bij heropenen van 16:00 naar 07:00, R2 liet acht dagen naast 25 % lag door, twee GlobalIds konden één pad krijgen). Drie aanscherpingen van de technisch eigenaar: R1 volledig (de precieze kant draagt alles wat de STEP-lezer teruggeeft en de laadgrens of een volgende opslag gebruikt: `timeModel`, `atDayEnd`, `literalCalendars`, `importPristine`, `recorded`; `READ_METADATA` en de regels van de zelfcontrole zijn weg), de lezer geeft het gecontroleerde precieze model terug (geen STEP-rondgang meer bij openen), en R3 (elk feit één keer: één `lag` met eenheid, de dagwaarden van een uurtaak leidt de lezer af zoals STEP; padvorm UUID voor een compacte GlobalId en `t-` met hex voor elke andere tekst, één functie heen en terug). Eén registratie per node (`nodes.ts`) waaruit schema, nodevorm en weigering volgen. Meetproef: twee harde verhoudingen (opslaan en openen hoogstens vier keer IFC), de absolute tijd alleen gemeld. Detail: `docs/ifcx-profiel.md`.
- 2026-11-24: de weigering boven 150 MB is een waarschuwing geworden (#804, PR #1203, besluit van de eigenaar): een bestand met een gebouwmodel of vreemde gegevens boven 150 MiB opent meteen, met een melding zonder timer die zegt dat opslaan kan mislukken en recente wijzigingen dan verloren kunnen gaan (fixronde 1: de melding belooft niet meer dat het bestand op schijf gelijk blijft); de technische grens van 300 MiB blijft.
- 2026-11-21: openen van een IFC met gebouwmodel of vreemde gegevens (#804, flag aan) is begrensd op 150 MiB (besluit van de eigenaar: "tot 150 mb, later kunnen we dat nog uitbouwen"), als eigen productgrens `IFC_MODEL_OPEN_MAX_BYTES` (`modelOpenLimit.ts`) met één controle bij openen; de technische grens van de bytes-route `IFC_FOREIGN_SCAN_MAX_BYTES` blijft 300 MiB, zodat herstel, doelscan, opslaan, headless en een planning zonder model gelijk aan main blijven (route A van de technisch beslisser, na drie keer nee in de review van #1127; zijn eerdere keuzes "één grens, ook voor de doelscan" en "herstel zonder grens" zijn ingetrokken). Opslaan van een model van 157 MB piekte in de desktopapp op Linux na #1111 op 3,44 / 3,54 / 3,69 GB over drie opslagen, bij een maat van 4 GB (meting van 21 november 2026 op main `2d585a295`, knownbug 1936). Bekend: 2043 (een opgeslagen model kan boven 150 MiB uitkomen en opent dan niet meer); 1922 weg. Grotere bestanden kunnen later, als het geheugengebruik omlaag is.
- 2026-11-21: knownbugs 1901 en 1903 (#1097, concept): een IFC-export weigert niet meer na alleen een tabbladwissel direct na de bestandskiezer, ook met de flag uit (één inhoudscontrole `refuseChangedExport`, die naar het geëxporteerde document kijkt; vóór de kiezer en vóór een download blijft het actieve tabblad nodig). In de browser krijgt het door de kiezer leeggemaakte bestand dan de bytes van A; stond A bij de geslaagde doelcontrole niet vooraan, dan moet A tot `close()` ongewijzigd blijven, anders `abort()` (keuze (b) van de technisch beslisser; de keuze valt bij de doelcontrole, fixronde 3). Stond A daar wel vooraan, dan blijft de browser main, ook bij een latere wissel (knownbug 1958). Eén proef ging om (besluit technisch beslisser): "IFC-export documentwissel" eist nu de bytes van A in plaats van nul bytes. Plus de proeven en het opruimwerk van 1901.
- 2026-11-21: meting grote bestanden in de desktopapp (#804, Linux, main `1830e5e67`, flag aan, plafond 4 GB): openen van 157 MB kost 13,1 s en piek 1,65 GB; Ctrl+S na één wijziging kost bij 52 MB 24,5 s en piek 2,08 GB, bij 87 MB (losse punten) 22,4 s en piek 2,52 GB, en loopt bij 157 MB na 51 s tegen 4 GB (webview gestopt, niets geschreven, herstel werkt). Met de flag uit bestaat dit niet (openen geweigerd, gelijk aan v2026.47.0). Maat van de technisch beslisser: hoogstens 4 GB bij de grens; voorwaarde voor het standaard aanzetten van de flag. Knownbugs 1936 (nieuw), 1955 en 1956 (losse waarnemingen bij herstel). Nog open: de verdeling per onderdeel (Node, CI) en daarna de keuze over de grens (eigenaar).
- 2026-11-21: fase 1c stap 5 deel 2, PR A (#804, concept): (c) per slot, verankerd (besluit van de technisch beslisser na de review van #1095). Waar (c) een groep met een slot van de herleestoets (b) helemaal oversloeg, toetst ze nu de rest van de groep, en het slot zelf apart: op de regel waarop (b) de bronwaarde zette (door de nummerkaart van de hernummering naar de uitvoer), op dat argument, moet precies de bronwaarde staan (`restoredOwnSlots` en `restoredOwnGroupDifference` in `ownGroups.ts`). Valt dat niet eenduidig te maken, dan slaat (c) de groep over, zoals op main. De toets (a) blijft per groep, en de nacontrole blijft zoals ze is; de tweede vormen E1/E2 ook. PR A is daardoor alleen strenger: oud tegen nieuw is elke opslag in de zeven checks gelijk (uitkomst, lengte, SHA-256). 1953, 1747 en 1745 bijgewerkt; nieuwe proef `check-ifc-foreign-slotplaats.ts`. PR B gaat over lijst A en de nacontrole; lijst B krijgt een eigen stap met een eigen meting. PR B is geparkeerd tot de voorwaarden voor de flag klaar zijn (1939 en 1762). Dan komt deel 2 terug met de vraag van punt 2 van die review (mag (a) per slot de opslaggrens verschuiven?) en met een onafhankelijke inhoudstoets voor de templates en `TaskGuids` als eis.
- 2026-11-20: fase 1c stap 5 deel 1 (#804, concept): een vreemd lid in een eigen groep sluit die groep niet meer uit van de andere toets; voorwaarde (a) is nu alleen "geen stuk had (b) nodig" (`groupsWithForeignMembers` weg). Het laatste eigen lid wegnemen (alle baselines wissen, het type weghalen bij de laatste taak, de laatste code wissen) schrijft nu, met een pset die alleen het vreemde lid houdt (met de GlobalIds van de bron); ook één baseline wissen en een type hernoemen met een vreemd lid schrijven. Een vreemd lid niet achteraan in de ledenlijst weigert, zoals op main. 1707 opgelost; 1952 erbij. Deel 2 (de oude verklaringen voor de eigen psets weg, lijst A, 1590, 1591) volgt als eigen PR; lijst B blijft.
- 2026-11-20: #804 keuze 4, tweede deel (concept): *Opslaan als* op de desktop vervangt met de flag aan ook een bevestigd gewoon bestand met een gebouwmodel of gegevens van een ander programma (besluit van de eigenaar, 19 november 2026), zonder tweede vraag of melding; de toestemming is `WriteTargetDeps.replaceConfirmed` (sinds fixronde 2 `chosenTarget`), alleen van die route. Knownbug 1891: `pickSaveTarget` + `saveMergeAsOnDesktop` (sinds fixronde 1 `saveAsOnDesktop`), de haak `replaceExisting` is weg, één scan van de vastgelegde bytes. Exporteren, Ctrl+S, Automatisch opslaan en MCP weigeren zoals voorheen.
- 2026-11-20: fixronde 3 van #1071 (review Sol ronde 3, nee, één blokkade: een doel met een naam van 240 bytes): de vorige versie staat bij het vervangen opzij als `save-<id>.ops-vorige-<id>` (`previousVersionPath`), kort en los van de doelnaam en binnen de regel van `place_file.rs`; Rust ongewijzigd. Het herstelrecord heeft versie 2; een record van versie 1 houdt de oude naam `<naam>.ops-vorige-<id>` en wordt nog hersteld (`recordPreviousPath`). De namen van de kopieën korten de doelnaam in tot 255 bytes. De zin over een na de keuze veranderd doel (uitleg bij de instelling, `ref-instellingen`, 1890) zegt nu wat de vergelijking vaststelt en wanneer de app een kopie bewaart.
- 2026-11-20: fixronde 2 van #1071 (review Sol ronde 2, nee, drie blokkades; besluit van de technisch beslisser: de tweede vervangroute gaat weg): met de flag aan beslist één waarneming van de kiezer (`PickedSaveTarget`, als `chosenTarget` in de doelcontrole) de route voor elk document en elke inhoud: een gelezen gewoon bestand ⇒ de vervanging van Ctrl+S (`replaceOwnPathWithRecovery`, een gewone planning met `documentId: null`: alleen het herstelrecord), een vrije naam, link of map ⇒ de exclusieve aanmaak, onleesbaar ⇒ geweigerd. `replaceObservedFileBytes` en zijn typen zijn weg; een link naar een gewoon bestand schrijft de app met de flag aan niet meer door. Met de flag uit zijn volgorde, meldingen en bestandsaanroepen weer die van main. 1890, 1762 en 1131 stap 8 bijgewerkt.
- 2026-11-20: fixronde 1 van #1071 (review Sol ronde 1, nee, twee blokkades): de toestemming van de kiezer hoort bij het gekozen pad en de versie die hij daar las. Een gewone planning gaat met de flag aan op de desktop door dezelfde route als de merge (`saveAsOnDesktop`); hief de toestemming een weigering op inhoud op, dan vervangt `replaceObservedFileBytes` alleen die versie (geen link, geen terugval op direct schrijven, vlak vóór de hernoeming dezelfde bytes, anders `ifcForeignTargetChanged`). Een onleesbaar doel blijft geweigerd (besluit van de technisch beslisser); een leesbaar bestand dat geen IFC is, is een gewoon doel. De kiezer van Ctrl+S zonder opslagdoel gebruikt dezelfde route. Het bestand of de bron van een ander open document geeft overal de melding van een open tabblad (ook Exporteren en `planner_export_ifc`); de eigen bron verwijst naar Opslaan (was 1897). 1890 aangevuld met het grotere gevolg.
- 2026-11-20: fixronde 1 van #1064 (review Sol, nee): het bibliotheekbestand (Bibliotheek → Exporteren en de tweede kiezer van de export met de resourcebibliotheek) en de rapporten weigeren elk bestand van een open document, ook dat van het actieve (`foreignTargetCheck(null)`, melding `exportTargetOpenDocument`); `purpose` is weg; de weigering in `planner_export_ifc` geldt ook headless.
- 2026-11-20: knownbug 1907 (vervolg op #1022, concept): Exporteren (elk formaat, ook bibliotheek en rapport) en `planner_export_ifc` weigeren op de desktop een bestaand pad dat een ander open tabblad als bestand heeft, met dezelfde doelcontrole als Opslaan als (`openDocumentsExcept` in `refusedWriteTarget`, voor elk document, flag aan en uit; melding `exportTargetOpenInTab`); in de browser niet (1893); 1905 en 1841 opgelost.
- 2026-11-19: #1022 (concept): de doelcontrole direct na de bestandskiezer van Opslaan als weigert voor elk document (flag aan en uit) een bestaand pad dat een ander open tabblad als bestand heeft, ook via een link; in de browser en op de site niet (knownbugs 1893 en 1907/1908 voor wat open blijft, 1898 opgelost).
- 2026-11-19: opslaan in de achtergrond, stap 8 (#804, #1033, concept): een document met een gebouwmodel (flag aan, bron aanwezig) doet mee met Automatisch opslaan, via dezelfde vervanging als Ctrl+S (`replaceOwnHandleWithRecovery`, uit `fileSlice.ts` gehaald en nu gedeeld; `replaceOwnPathWithRecovery`), ook voor een slapend document, nooit naar de site of als download. Ritme per document (`modelAutoSaveRhythm.ts`): 30 s rust, uiterlijk 5 minuten, ondergrens tien keer de gemeten rondeduur; een gewoon document houdt 10 s. Voorrang (`runYieldingProjectFileWrite`): elke handmatige schrijfactie, elk wachten op de rij en een IFC-export vanaf zijn rekenen (`claimProjectFileWrite`) laat een ronde wijken (de worker stopt dat ene verzoek), tot het herstel vastligt en vóór de eerste schrijfactie op het doel (`stopBeforeWrite`). Fixronde 1 van de review (2026-11-20): die grens, de exportvoorrang, een eigen wekker die alleen gebouwmodellen start (`fileAutoSaveTimers.ts`), dezelfde ankerbeoordeling als Ctrl+S (`tightAnchorsIfSaved`), en typen in een cel als werken voor de rust (`textEntryActivity.ts`). Vier nieuwe stopmeldingen (`modelAutoSaveNotices.ts`), één per document per sessie; de melding "opslaan is nog niet mogelijk" komt met de flag aan niet meer. Knownbug 1900 opgelost (het rest in 1904). Fixronde 2 van de review (2026-11-20): een IFC-export houdt voorrang over zijn hele volgorde (`withIfcExportPriority`), ook terwijl de vraag "alleen de planning" open staat, en wacht op een ronde die al plaatst; alleen de wekker van een gebouwmodel zet een model aan de beurt (de gewone ronde van 10 s kent geen gebouwmodel meer), het ritme geldt bij de beurt in de rij, een gewoon document houdt met de flag aan zijn eigen tik (`isProjectFileWriteHeld`), en de eerste letter in een cel telt voor de rust. Knownbug 1921 opgelost; nieuw 1906, 1929, 1930, en 1928 aangevuld. Fixronde 3 (2026-11-20): één plek die de schrijfbeurten toewijst (`writeCoordinator.ts`): een gewone tik wacht in de rij achter een modelronde (`runAutoSaveTickWrite`) en laat haar niet meer wijken, dus een model krijgt zijn beurt ook als de planner in een ander tabblad doorwerkt (knownbug 1930 opgelost; `isProjectFileWriteHeld` weg); handmatige acties houden voorrang. Een IFC-export legt zijn document bij de aanroep vast en weigert na het wachten als er een ander document in het tabblad staat. Nieuw: knownbug 1931.
- 2026-11-19: opslaan in de achtergrond, stap 6 (#804, #1027, concept): de gewone writer rekent ook in de opslagworker, voor iedereen en zonder flag: Ctrl+S, Opslaan als, Exporteren → IFC, de export met de bibliotheek en Automatisch opslaan (één schrijfbeurt onder het slot, via dezelfde berekenfunctie); `mergesInWorker` is weg. De bytes van de worker gaan rechtstreeks naar de schrijflaag (`FileData`); tekst alleen als de worker niet start. De gewone writer houdt zijn overschrijfrecht; `saveNewBytesDialog` blijft van de merge. Knownbug 1896 opgelost (`refuseBeforePlace` op het laatste veilige punt van elke schrijfroute) en 1902 opgelost (record meteen weg als niets geschreven werd); 1762 blijft, met de voorwaarde voor de flag. Pariteit over alle voorbeelden en opslagfixtures in `check-ifc-document-save.ts`; `settings-tabs.spec.ts` bewaakt een gewone handle-opslag in de echte worker. Fixronde 1 (review Sol, nee): Automatisch opslaan controleert het doel ná het rekenen; een scopeweigering bij de start is uitgesteld herstel (record blijft, geen melding; besluit Trias); een handle uit de opslaankiezer van de browser krijgt geen late controle en het bestand wordt afgemaakt, alleen de commit, Recent en het exportsucces vervallen (knownbug 1899, besluit Trias); beide IFC-exports hebben de late controle, de mergehandle beslist synchroon naast `close()`; schrijftoestemming vóór het rekenen; één opslaandialoog per backend. 1894 aangevuld, 1900 erbij voor stap 8.
- 2026-11-19: opslaan in de achtergrond, stap 5 (#804, #1020, concept): een document met een gebouwmodel (flag aan) rekent de merge van Ctrl+S, Opslaan als en Exporteren → IFC in de opslagworker; de gewone writer blijft op de hoofdthread (stap 6). De gemounte app bezit één client (`appStore.ts`) en geeft de berekenfunctie via `StoreRuntimeOptions.ifcSaveCompute` (`mergesInWorker`); `planner_export_ifc` en headless rekenen op de hoofdthread. Een workerfout is een mislukte opslag vóór elke I/O met één melding. De statusbalk toont bij elk document "Opslaan…", daarna "Opgeslagen <tijd>", en "Niet opgeslagen" zodra het weer gewijzigd is (`documentSaveState.ts`, op de documentregistratie). Proeven in `check-ifc-document-save.ts` met een geïnjecteerde worker; `settings-tabs.spec.ts` laat de app de worker zelf starten bij een echte Ctrl+S, de losse workerstap daar is weg. 1849 opgelost. Fixronde 1 (review Sol, nee): een opslag hoort bij de inhoud waarvoor ze gevraagd werd (`DocumentEntry.content`, wisselt alleen in `replaceDocumentContent`); getoetst vlak vóór elke schrijfactie en bij de commit, ook voor de wachtende Ctrl+S, de opslagstand en Automatisch opslaan. Een ander project via `api.data.loadProject` tijdens de opslag laat haar stoppen of niets vastleggen; hetzelfde project loopt door zoals doorwerken. 1894 en 1895 erbij.
- 2026-11-19: fixronde 2 van #1019 (review Sol ronde 2, nee): de controle op open tabbladen (`openDocumentPaths`) draait alleen nog bij de vervanging zelf (`stopBeforeWrite` in `replaceExistingPath`), niet meer in de doelcontrole van de bestandskiezer; een vrije naam die een ander tabblad nog als pad onthoudt (bestand buiten de app verwijderd) wordt weer exclusief aangemaakt, zoals main. Knownbugs 1893 (gewone planning: Opslaan als overschrijft stil een bestand dat in een ander tabblad open staat, OPS #1022) en 1897 (te brede melding bij Opslaan als over de eigen naam) erbij.
- 2026-11-18: fixronde 1 van #1019 (review Sol, nee): Opslaan als over een bestaande naam weigert ook een bestand dat in een ander tabblad open staat, ook een gewone planning (`openDocumentPaths` in `refusedWriteTarget`, met dezelfde padvergelijking als de bronkenmerken, in de kiezer en na de herstelronde; melding `ifcForeignTargetOpenInTab`); of er een bestand staat, stelt de kiezer direct na zijn terugkeer vast. Knownbugs 1890 (venster tussen bevestiging en terugkeer van de kiezer) en 1891 (de route kan de keuze zelf dragen) erbij.
- 2026-11-18: knownbug 1131 stap 8 (#804 keuze 4, #1019, concept): *Opslaan als* over een andere bestaande naam vervangt dat bestand op de desktop (flag aan, vreemd deel) langs de weg van Ctrl+S (`replaceExistingPath` → `replaceOwnPathWithRecovery`), met als verwachte inhoud wat er na de bestandskiezer op het doel stond; de tweede doelcontrole scant die inhoud. Doelbescherming, de bron van een open document, de exports en de browser ongewijzigd; waar de vervanging niet kan, de zin van een nieuwe naam.
- 2026-11-18: opslaan in de achtergrond, stap 4 (#804, #1016, concept): de opslagworker (`src/services/ifc/saveWorker/`) rekent de gewone writer en de merge met dezelfde uitkomst als de hoofdthread, nog door geen route gebruikt; `prepareIfcOutput` krijgt het rekenen als optionele `compute`. Bron heen als kopie, uitvoer terug overgedragen, fouten als dezelfde foutsoort; terugval alleen als de worker niet start. Proef `check-save-worker.ts` en een stap in `settings-tabs.spec.ts`. Knownbug 1848 erbij. Fixronde 1 (review Sol, nee): een antwoord dat niet bij het verzoek past, is een transportfout (`resultFits`); workerbundels krijgen de grens van de headless kern (stubs voor React, Tauri en de i18n-UI-config), bewezen met de echte Vite-productiebouw in `save-worker-production.spec.ts`; de terugval roept `computeIfcOutputHere` direct aan.
- 2026-11-18: knownbug 1131 stap 5b (#804, #1008, concept): Ctrl+S en *Opslaan* in de sluitvraag schrijven een document met een gebouwmodel op de desktop naar het eigen bestand via `replaceOwnPathWithRecovery`, binnen de ene `runProjectFileWrite` van de opslag (merge tot en met het wissen van het record); na de eerste herstelronde opnieuw document, doel en bron; geen terugval; de sluitvraag sluit op de boolean van `commitSavedDocument`. `ifcForeignReplaceBlocked` vervalt voor het eigen pad. Automatisch opslaan en MCP ongewijzigd. De uitleg bij de flag (`settings.ifcForeignContentHint`) en `ref-instellingen` zijn bijgewerkt. Fixronde 1 (review Sol): *Opslaan* in de sluitvraag sluit alleen als hetzelfde document vlak vóór het sluiten nog schoon is (`closeDocumentAfterSaves` met `onlyIfClean`, voor elk document) en Escape verbergt de sluitvraag niet zolang haar opslag loopt (`ui.closeQuestionSaving`); de controle na de eerste herstelronde is dezelfde doelbewaking als vóór de merge (`documentTargetCheck`, ook andere open documenten); het openen op de desktop (`readOpenedTauriPath`) wacht tot er geen projectbestand meer geschreven wordt. De zin bij de flag is preciezer; 1817 aangevuld, 1837 erbij. Fixronde 2 (review Sol ronde 2): `closeDocument` rondt open veldinvoer af, kijkt dan (met `onlyIfClean`) of hetzelfde document schoon is en verwijdert het pas daarna; een waarde die tijdens *Opslaan* in de sluitvraag in een veld getypt is, houdt zo het tabblad en het venster open. *Niet opslaan* sluit ook met open invoer.
- 2026-11-18: fixronde 3 van #1002 (review Sol ronde 3, keuzes van de orkestrator): een complexe instantie telt altijd als gebouwmodel, zonder de tekst te lezen (de tekstlezing miste commentaar en kleine letters; 1845 voor de keerzijde). Een enkelvoudige wand met commentaar vóór het haakje geeft de index als `IFCWALL`; met kleine letters weigert de scanner het bestand en blokkeert de gewone leesroute het openen, dus geen gat. De kopiemelding is een gewone informatiemelding zoals `savedViaDownload` (geen `sticky`, één sleutel voor de hele app die een nieuwe kopie ververst); het weghalen na opslaan en bij sluiten is weg. 1843 herschreven, 1844 aangevuld.
- 2026-11-18: fixronde 2 van #1002 (review Sol ronde 2): de bron draagt nu zelf of ze een gebouwmodel heeft (`IfcSource.buildingModel`, verplicht, gezet door de scan die haar accepteerde: bij openen en na de merge, uit de index met de modeltypen van de modelweigering; een complexe instantie telt bij twijfel als model); `hasBuildingModel` naast `hasForeignContent` leest het, de tweede scan is weg. Er is hoogstens één kopiemelding voor de hele app (de laatste kopie); ze verdwijnt na opslaan in het geopende bestand of bij sluiten van dat document. Elke exportmelding gaat apart in de lijst. 1843 (de prijs van die ene melding) en 1844 (drie blijvende meldingen slokken exportmeldingen op, ook op main) erbij.
- 2026-11-18: fixronde 1 van #1002 (review Sol): beide stukken gelden alleen bij een gebouwmodel, niet bij elke vreemde inhoud; één plek beslist dat (`documentHasBuildingModel` in `src/state/buildingModel.ts`, de bestaande modelscan `scanTargetBytes` in de scanworker, per bron onthouden). De exportzin hangt nu onder de laatste melding van de export, zodat hij bij meer dan drie meldingen blijft staan; een fout bij het opstellen van een latere melding laat de al klare meldingen toch zien. De kopiemelding verdwijnt zodra hetzelfde document alsnog op het geopende bestand is geschreven. 1830 bijgewerkt, 1842 erbij.
- 2026-11-18: knownbug 1740 (#804, eindlijst keuze 6): een export naar CSV, MS Project XML, P6 XML, XER of het voortgangsblad vanuit een document met een gebouwmodel (flag aan) vraagt niets vooraf; de melding na afloop krijgt de regel "Alleen de planning is geëxporteerd; het gebouwmodel zit niet in dit formaat." (`withPlanOnlyExportSentence` in `fileSlice.ts`, de enige plek). De regel komt onder de laatste melding van de export (fixronde 1: onder de eerste kon hij bij meer dan drie meldingen wegvallen); zonder andere melding een eigen melding. Zonder gebouwmodel of met de flag uit blijven de meldingen gelijk. De MCP-tools exporteren alleen IFC. 1740 opgelost.
- 2026-11-18: knownbug 1768 (#804, eindlijst keuze 5): weigert de browser de schrijftoestemming op het geopende bestand met een gebouwmodel, dan blijft het document na de download gewijzigd (geen commit; bron, kenmerk, handle en naam blijven) en een eigen melding noemt de kopie; *Opslaan* in de sluitvraag sluit dan niet, en met later verleende toestemming schrijft Ctrl+S alsnog op de handle. Een document zonder gebouwmodel houdt de gewone route. 1768 opgelost; 1830 (de andere downloads: Opslaan als en Ctrl+S zonder handle) erbij.
- 2026-11-18: fixronde 1 van #999 (keuze 7, Sol nee met drie BLOKKEERT): in *Taak bewerken* wacht een bevestigde hernoeming in het project tot de taakbewerking dicht is en wordt dan een eigen stap (Annuleren draait haar niet meer terug; na Opslaan zet Ctrl+Z eerst de naam terug); de vraag en `renameProjectTaskType` zijn gebonden aan het document waarin de vraag gesteld is; de vraag komt alleen als een taak de werksoort gebruikt (een ongebruikte kopie bewaren IFC en herstel niet). VERVOLG 4 (opnieuw opslaan vraagt opnieuw) blijft zo en staat in de handleiding.
- 2026-11-18: #804 keuze 7 (#999, concept): hernoemt de planner in *Werksoorten beheren…* een eigen werksoort die ook in het actieve document staat met een andere naam, dan vraagt de app of de naam ook in dit project moet (*Ook in dit project* / *Alleen in mijn lijst*). Ja loopt via de store-actie `renameProjectTaskType` (één ongedaan-maakstap, document gewijzigd, naam in het IFC); een botsende naam laat de projectnaam staan, met een melding. Geen flag. 1748 opgelost; 1827 (`window.confirm` bij verwijderen) en 1828 (MCP weigert een andere naam bij hetzelfde id) erbij.
- 2026-11-18: knownbug 1131 (#804): `place_file_exclusive` weigert een bron met meer dan één naam, vóór de stap, met `refused`/`hard-linked` (besluit van de technisch beslisser, 18 november 2026; review #991). Het aantal komt van de open bron, in één lezing met type en identiteit (Unix `fstat`, Windows `nNumberOfLinks` op de open handle); nul namen geeft `source-changed` (niets verplaatst, niet opruimen op naam), onleesbaar is `io`. De regel geldt voor elke bron, dus ook het eigen tijdelijke bestand; `writeNewUserBytes` ruimt bij `hard-linked` alleen de eigen naam op. 1798 opgelost, 1822 en 1823 erbij (1823: SSHFS en andere mounts die harde links verbergen vallen buiten de grens, besluit van de technisch beslisser).
- 2026-11-17: opslaan in de achtergrond, stap 3 (#804): afsluiten, een tabblad sluiten, de keuzes van de sluitvraag en de updater wachten op de schrijfrij (`whenProjectFileWritesIdle`), met "Wordt nog opgeslagen…" (besluit eigenaar 17 november: wachten, dan sluiten); een foutmelding tijdens het wachten breekt het afsluiten af, een nog gewijzigd document krijgt de sluitvraag, en het herstel wordt pas daarna gewist. De weigering van een voorbereide opslag kijkt naar het document van de momentopname: een tabbladwissel tijdens de opslag weigert niet meer, de opslag wordt in dat document vastgelegd. Per document hoogstens één wachtende Ctrl+S. Fixronde 1 (review van #987): de laatste fase van afsluiten en van de updater sluit de poort voor projectopslag (`closeProjectFileWrites`): daarna start geen Ctrl+S, Opslaan als, export, Automatisch opslaan, site- of MCP-opslag meer tot het venster weg is of de app herstart; bij afsluiten ligt de schil dan stil (`ui.appClosing`). Mislukt de installatie of het sluiten van het venster, dan werkt opslaan weer. 1813 (opslag die nooit eindigt), 1814 (wachtende opslag van een niet meer actief document), 1817 (afsluiten leest rode meldingen in plaats van de opslaguitkomst) en 1818 (IFC-export weigert bij een tabbladwissel) erbij. Fixronde 2: afsluiten en de updater hebben één eigenaar van de afsluitfase (Alt+F4 tijdens een installatie doet niets zichtbaars; de updater wacht op een openstaande sluitvraag), in de laatste fase is de hele app inert, het venster gaat nooit dicht met een gewijzigd document, en na een geweigerd sluiten schrijft het hervatte herstel weer alles.
- 2026-11-17: knownbug 1131 stap 5a (#804, concept): de vervanging van het eigen bestand op de desktop als functie (`replaceOwnPathWithRecovery`, §4.10 stap 0–6, met een eigen herstelrecord per vervanging buiten het manifest, dat versie 5 blijft) en het afhandelen van restbestanden bij de start en vóór het lezen van een lokaal pad (dialoog, neerzetten, Recent), met eigendom alleen op inhoud (een `.ops-vorige` naast een bestaand doel blijft staan; Recent houdt de bytekeuze van main); nog niet aangesloten, Ctrl+S op een pad weigert zoals voorheen. Proef `check-ifc-own-file-replace.ts`. Nieuw: knownbugs 1815 en 1816; een harde link als doel weigert stap 3 nu zelf (`refused`/`hard-linked`, #996), alleen Opslaan als. Deel b (aansluiten) wacht op #987.
- 2026-11-17: ontwerp versie 21 (#804): de besluiten van de eigenaar van 16 en 17 november staan in §11 van het ontwerp (twaalf punten); §4.10 heeft de namen van de kopieën (`(versie van ander programma …)`, `(niet opgeslagen planning …)`), §4.12 het ritme van Automatisch opslaan (na 30 s rust, uiterlijk na 5 minuten) en de export zonder vraag vooraf. Nog niet herschreven: §4.10 (gewijzigd bestand), §4.8, §1, §7, §5.1, §6.5 en §5.3; daar geldt de lijst in §11. Nieuwe wens: knownbug 1757.
- 2026-11-17: knownbug 1797 (#978, concept): `tauri-plugin-fs` van 2.5.0 naar 2.7.1 (Rust met ondergrens, npm gelijk), `tauri-plugin-persisted-scope` van de pin `=2.3.6` naar 2.4.3 (de pin hield fs op 2.5.0). `FsRenameScope` volgt de scoperegel van 2.7.1 (verbod op de padtekst en het echte pad, toestemming op het echte pad, links in bovenliggende mappen opgelost); de eigen capabilities `webviewgegevens-*.json` houden alleen wat `fs:default` niet dekt (de map zelf, `rename`/`remove` van `$APPLOCALDATA`). De Node-adapter weigert onleesbare schrijfopties zoals 2.6.0+. Gedragsverandering: in een map die via een link buiten `$HOME` uitkomt, schrijft Opslaan direct in plaats van via het halffabricaat. 1797 en 1777 opgelost. Vóór de merge: review en een controle in de echte desktopapp.
- 2026-11-17: knownbug 1758 (#804): ook de modelscan van een bestaand doel draait in de scanworker. Dezelfde Worker krijgt de stukken één voor één en antwoordt per stuk met de stap van de scanner (verder, terugspoelen of de uitkomst), daarna de bytes voor de indeling; de vroege stop, het terugspoelen en de grens van 300 MiB blijven gelijk, een falende Worker geeft de uitkomst van de hoofdthread (opnieuw vanaf het begin). De handler staat los van `self` in `foreignScanHandler.ts`. Gemeten in Node bij 10.000 taken: de hoofdthread zit 10–15 ms vast in plaats van 580–800 ms. 1758 opgelost, 1759 bijgewerkt.
- 2026-11-17: opslaan in de achtergrond, stap 2 (#804): de indeling van een bestaand doel (is het vrij om te overschrijven?) draait bij opslaan, Opslaan als, export en AutoSave in de scanworker van het openen (`runForeignScan`, één Worker per scan, met terugval); ook een fout uit de Worker rekent de hoofdthread opnieuw, dus de uitkomst is altijd die van de synchrone weg. De headless kern en de headless MCP-server houden de synchrone `scanForeignTargetBytes`; beide wegen delen dezelfde vertaling van de tellingen. Proef 9c in `check-ifc-foreign-target.ts`.
- 2026-11-17: knownbug 1131 stap 4 (#804, #983): Opslaan als, Exporteren → IFC en `planner_export_ifc` naar een nieuwe naam op de desktop schrijven eerst `save-<id>.ops-save.tmp` (de hele buffer in één `createNew`) en zetten dat met `place_file_exclusive` op de naam (`writeNewUserBytes`); de merge geeft één buffer (`PreparedIfcWrite.bytes`), de append-lus is weg. `source-changed` stopt zonder terugzetten of opruimen, met een eigen zin; `unsupported`, een scopeweigering en `forbidden path` vallen terug op de directe `createNew`. Opslaan als en Exporteren delen de zin voor een bestaande naam. 1792, 1744, 1749 en 1760 opgelost; 1131 bijgewerkt.
- 2026-11-17: Opslaan als op de desktop (#979): vult de app de extensie aan (`kopie` → `kopie.ifc`) en valt die naam buiten de scope of bestaat hij al, dan opent het opslagvenster nog eens met de volledige naam, zodat het venster de toestemming geeft en de overschrijfvraag stelt; anders blijft het één venster (`pickSavePathTauri`, `check-save-dialog-extension.ts`). Gaat vóór de verhoging van plugin-fs (#978). 1755 en 1756 erbij.
- 2026-11-16: knownbug 1796 (#975): de app verbiedt zelf de webviewgegevens voor elk fs-commando en `place_file_exclusive`, in de capabilities `webviewgegevens-linux.json` (de negen paden van WebKitGTK, niet heel `$APPLOCALDATA`) en `webviewgegevens-windows.json` (`EBWebView`); macOS geen. Het herstel, het MCP-register, de dev-brug en de andere eigen bestanden in `appDataDir` blijven toegestaan (proef). De verhoging van plugin-fs is knownbug 1797.
- 2026-11-16: knownbug 1131 stap 3 (#804, #972): het vierde Rust-commando `place_file_exclusive` plaatst één bestand exclusief onder een nieuwe naam in dezelfde map (`renameat2`/`RENAME_NOREPLACE` en `renameatx_np`/`RENAME_EXCL` op de open map, Windows `SetFileInformationByHandle` op de open bron), met fsync vóór en na; geen terugval. Na twee reviewrondes geldt de grens van de technisch beslisser (bovenaan `place_file.rs`, ontwerp §4.10): nooit een bestaand doel vervangen, nooit een pad dat plugin-fs weigert (padteksten zoals plugin-fs `rename` en de echte map), een fout van de stap blijft een fout, na de stap hoogstens één verplaatsing en geen herstel (`source-changed` belooft geen stand op schijf). TS-ingang `placeFileExclusive.ts`, nog door geen route gebruikt. `rust-tests.yml` draait `cargo test place_file` op Ubuntu, macOS en Windows. 1131 en 1779 bijgewerkt, 1761 en 1763 opgelost; 1777, 1778, 1795, 1796 en 1799 erbij.
- 2026-11-16: knownbug 1131 stap 2 (#804): Ctrl+S (en Opslaan in de sluitvraag) op het eigen bestand via de bestandshandle in de browser, bij een document met een gebouwmodel en de flag aan. Vóór de merge de schrijftoestemming en de inhoudscontrole; de vervanging in het herstel in twee stappen, met een tweede inhoudscontrole vlak vóór `close()`. Zonder vastgelegd manifest weigert hij (1764, besloten). De desktop, de site, Opslaan als (download) en de echte AutoSave veranderen niet. 1131, 1574 en 1764 bijgewerkt; 1766–1767 erbij.
- 2026-11-16: knownbug 1131 stap 1 (#804): de inhoudscontrole van het eigen doel (`sourceTargetContent`: gelijk, gewijzigd, weg, onleesbaar; pad en handle, stukken van 1 MiB) en herstel in twee stappen (`pendingSha256` optioneel in manifest 5; `replaceWithRecoveryPending` legt het vast en wacht op het manifest). Nog door geen route aangeroepen; Ctrl+S weigert zoals nu. 1131 bijgewerkt; 1760–1765 erbij.
- 2026-11-16: fase 1c PR 12e (#804): de weesrij (de baselinerij van een gewiste taak) houdt in de merge haar GlobalId (de writer krijgt de GlobalId die de lezer voor die rij aanneemt), dus `OPS_Baselines` blijft na heropenen gedragen en de keten op het oude bestand schrijft ook na "taak wissen"; (c) toetst `TaskGuids` helemaal en de GlobalId van elke baselinekop. 1702, 1706 en 1746 opgelost; 1770 (de taak-id op een baseline van v2026.7.4–7.14) erbij; het weghalen van de oude verklaringen (stap 5) blijft.
- 2026-11-16: fase 1c PR 12d (#804): de typenaam (`ObjectType`) op de taak beweegt in de verliescontrole mee als de planner een eigen taaktype hernoemt en `OPS_TaskTypes` onder de toets van 12b valt; alleen dat slot, (c) toetst de waarde per taak (nu ook met het PredefinedType), en de twee tweede vormen staan op één manier in de code (`SECOND_FORMS`). 1586 en 1701 opgelost; het weghalen van de oude verklaringen (stap 5) blijft.
- 2026-11-16: fase 1c PR 12c (#804): de baselinekop in de aggregatie van het werkplan beweegt in de verliescontrole mee met zijn baseline als `OPS_Baselines` onder de toets van 12b valt; de rest van die aggregatie blijft exact en in volgorde, (c) legt de aggregatie van elke kop vast (1705), en een owner history telt niet meer als vreemd lid. 1581 en 1700 opgelost; de typenaam (stap 4) en het weghalen van de oude verklaringen (stap 5) blijven.
- 2026-11-16: fase 1c PR 12b (#804) voegt de andere toets toe aan de verliescontrole: een verschil in een eigen groep op projectniveau hoeft geen bewerking te verklaren als de groep in de bron gedragen is (geen vreemd lid, geen bronwaarde van (b)) en het openen hem in de bronvorm niet veranderde; (c) en de controle na openen toetsen de uitvoer. 1110, 1582, 1585, 1587, 1589 en 1586 (laatste gebruik) opgelost; baselinekop (stap 3), typenaam (stap 4) en het weghalen van de oude verklaringen (stap 5) blijven.
- 2026-11-16: fase 1c PR 13 (#804): Exporteren → IFC met het vinkje "Zonder gebouwmodel" en de export met de resourcebibliotheek schrijven bij een document met gebouwmodel (flag aan) na één vraag alleen de planning; het document blijft ongewijzigd, de doelbescherming blijft heel, bij een ontbrekend gebouwmodel blijven beide geweigerd. De vraag van 9e is één vraag met een reden geworden; `prepareIfcOutput` laat planOnly alleen door met een ongebruikt ja (ook voor 9e). 1565 en 1597 opgelost; 1566 bijgewerkt; 1740–1742 erbij.
- 2026-11-14: fase 1c PR 12a (#804) voegt controle (c) toe: na de uitvoercontrole moet elke eigen groep op projectniveau (`foreign/ownGroups.ts`, met baselinekop en typenaam op de taak) teruglezen tot wat de writer op de herlezing schrijft, met dezelfde schrijfklok; vreemde leden (in pset, template of relatie) en `#n` in tekst tellen niet mee, een pset of `IfcRelDeclares` met alleen vreemde leden is geen groep (een lege wel); anders `eigen-uitvoer`. Alleen extra weigeren; verliescontrole ongewijzigd. 1591 bijgewerkt, 1700–1705 erbij.
- 2026-11-14: fase 1c PR 7e (#804) maakt alleen de planningsvergelijking klokvast; interne herlezingen hergebruiken ontbrekende projectdatums van het openen, opgeslagen datums blijven leidend en gewone opslag houdt haar echte schrijfklok. 1550/1567 opgelost; klokgrenzen, bronbytes, echte bewerkingen en uitvoer zonder vergelijkingsdatum bewaakt.
- 2026-11-14: fase 1c PR 9e laat alleen met de flag aan bij `sourceMissing` Opslaan als toe na een vraag met Annuleren als standaard, voor crashherstel en geopende MCP-backups. De gewone planOnly-route schrijft naar een ander doel; het bestaande kenmerk blijft als doelbescherming met `sourceMissing: false`, ook in manifest-v5-metadata. Ctrl+S, bestands-AutoSave en sluiten werken daarna op het nieuwe doel; alle overige IFC-routes blijven bij ontbrekend model weigeren. 1112 opgelost; opnieuw koppelen blijft 9c (1575).

- PR 7d (#804): strenge definitiegroei voor activiteitscodes/taaktypen en gewijzigde taaktype-/baselinekeuzen; dezelfde nacontrole bewaakt ontbrekende uitvoer, twaalf vaste tellinggevallen erbij; 1581/1582/1585–1588 blijven vervolg.
- 2026-11-14: fase 1c PR 9d zet bij het openen van een MCP-backup met bronkenmerk alleen met `ifcForeignContent` aan `sourceMissing`; alle IFC-opslag gebruikt de bestaande weigering, CSV blijft mogelijk en flag uit blijft gelijk. De bestaande nl/en-melding noemt backups al; opnieuw koppelen en de productkeuze blijven 9c (1575), niet verplicht vóór de flag standaard aan mag.

- 2026-11-14: fase 1c PR 9b bewaart site-/browserbronkopieën vóór het manifest in een eigen IndexedDB-database; bestaande database v3 en manifest v5 blijven staan, sitebasis alleen naast de kopie, veilige opruiming en best effort. 1572/1573/1205/1564 opgelost; handle-rechten 1574 en backupaansluiting 9c (1575) blijven vervolg.

- PR 7c (#804, 1571): één strenge groeicontrole voor `OPS_Baselines.TaskGuids` en `OPS_TaskTypes.TaskTypes`; echte opgeslagen reeksen op drie bronnen, bron-/uitvoermutaties en twaalf vaste tellinggevallen; 1580 gaat naar 7d, 1581/1582 blijven op de eindlijst.
- 2026-11-14: fase 1c PR 11b deelt de bewaakte voorbereiding met volledige IFC-export en app-MCP naar nieuwe doelen; exports laten documentbron, doel, dirty en kalenderkeuzes intact. 1135/1560/1561/1562 opgelost; pool/planOnly en handleiding blijven eindlijst 1565/1566.
- PR 9a (#804, 1c): desktopbron/browserhandle na crash teruglezen op grootte + sha256 via de bytes-openroute; snapshotplanning erop, optionele bronverwijzing binnen v5 en lege manifestdoelen, geen pending/idExceptions; site/download volgt in 9b, de MCP-backup in 9c (knownbug 1575).

- 2026-11-14: fase 1c PR 11a sluit de documentroutes aan op de voorbereide merge: nieuwe desktopnaam, browserdownload en siteversie met basis; bron en kenmerk volgen één commit, bestaande lokale doelen en de overige IFC-routes blijven geweigerd.

- 2026-11-14: fase 1c PR 8c maakt de schrijfmodus verplicht op beide IFC-invoerbuilders (E27); `writeMode` draagt de keuze tot de writer, alle aanroepen kiezen expliciet en de gewone uitvoer/opslagblokkade blijven gelijk. Doelweigering en aansluiten volgen in PR 11.

- 2026-11-14: fase 1c PR 7b (#924) bewaart nieuwe resources, bibliotheekkalenders en baselines bij de eerste opslag. Fixronde 1 maakt de IFC-identiteitskoppeling één-op-één en deelt haar met de bronvormcontrole (1552 opgelost); Sol ronde 2 ja op 35446081e, veilige objectsoortbotsing als 1556. Main #923 is opgenomen met beide werkregels en beide soorten hulpidentiteitsproeven. Fixronde 2 deelt dezelfde koppeling ook met de exacte getalcontrole, changedScopes, gemengde relaties, bronbandkalenders en de literal-selectie. De vier echte handelingen schrijven en heropenen hun waarden; direct daarna geeft dezelfde sessie letterlijk de nieuwe bronbytes terug. Losse kalender-/baselineketens en vier getalverliesproeven liggen vast; de interne-idmutatie maakt de keten rood, cp/cmp-herstel exact. Taken, relaties en baselines houden hun bestaande koppeling; 1553, 1556 en 1145 blijven liggen. Opslagblokkade dicht; reader, gewone writer en store niet gewijzigd. Elf eindcontroles groen, tien van tien en 47/47 pariteit; volledige CI-telling op 109426db6: 4148 pogingen, 3250 geschreven, 838 geweigerd, 60 niet van toepassing, 0 anders; alle gevallen gelijk aan main plus de 216 eigen pogingen. De eenmalige lokale telling stopte op 300 seconden; geen herhaling of grensverhoging. Main #925 met een merge opgenomen; aanvullende controles bij de concept-PR. Bewijs en volledige vergelijkingslijst in `/tmp/fase1c-pr7b-bewijs/fix2/`.
- 2026-11-14: fase 1c PR 8b legt een voorbereid schrijfresultaat met één opslagcommit vast voor actief/slapend document, onafhankelijk van tussentijds dirty werk; bronidentiteit staat buiten inhoudsvergelijkingen en in de AutoSave-versheidscontrole. Worker/undo/backup en de opslagblokkade blijven ongemoeid; PR 9 en 11 sluiten verder aan. E27 blijft volgens de omvanggrens apart: 318 aanroepen in 115 bestanden buiten state (6 productie, 109 tests); bestaande aanroepen en schrijfmodus zijn hier niet veranderd.
- 2026-11-14: fase 1c PR 8a levert één voorbereid schrijfresultaat met delen/sha256/nieuwe sessiebron/literal-ids en bronbytes bij ongewijzigde vreemde invoer; store en opslagblokkade blijven ongemoeid (8b/9/11 sluiten later aan).

- 2026-11-14: fase 1c PR 5 (E8/1022) leest auteur/bedrijf op de bytes-route uit OPS_ProjectSettings, anders de eigen eigenaar van project/werkplan, anders de bestaande terugval. De acht council-bronnen bewaken twee echte Projectgegevens-bewerkingen met heropening en gelijke C-keten; de 47-pariteitsreferentie blijft intact, met een apart op main 4e01894d7 gemeten vreemd bestand erbij. Main 4de81674b (#922) en 0c1ab459f (#920) zijn met merges geïntegreerd; lossCheck gaf geen conflict en de checkinventaris is opnieuw gemaakt. Alleen auteur/bedrijf in de lezer en de oude `projectgegevens`-blokkade in lossCheck; koppeling/ownAuxGuid, scanner, gewone writer, doelcontrole en Rust blijven dicht. Opslagblokkade blijft staan; 1022 beschrijft nog de bewust behouden tekstroute. Bewijs en definitieve controles: `/tmp/fase1c-pr5-bewijs/` en de concept-PR.
- 2026-11-14: fase 1c PR 7 (#920, E16): één stap na de mergeroute-writer behoudt bron-GlobalId en bron-id van eenduidig gekoppelde P-hulpregels, met bijgewerkte verwijzingen en nieuwe ids buiten alle bron-ids; D blijft staan. Kandidaten en kale terugval delen de onafhankelijke uitvoercontrole van #918. De gewone writer, gewone route, herkomstregel en opslagblokkade blijven gelijk. `ownAuxGuid` blijft nodig vóór het behoud en bij ongepaarde/dubbelzinnige regels of terugval. Knownbug 1023 blijft voor de gewone route; 1147 legt de bestaande weigering bij de eerste merge na een nieuwe resource vast. Definitieve checkstand in de concept-PR; bewijs buiten de repo in `/tmp/fase1c-pr7-bewijs/`.
- 2026-11-14: fase 1c PR 10 bereidt byte-delenopslag voor: nieuw Tauri-einddoel met createNew, webdownload en site-Blob met verplichte basisversie; tekst/PDF en opslagblokkade blijven gelijk, browserhandle en exclusieve vervanging blijven vervolg 1130/1131.

- 2026-11-13: fase 1c PR 2 beschermt alle vier terugvalredenen (1011), behoudt de IFC2X3-uitzondering met melding en vergrendelt de bronkop in Projectinstellingen/store/MCP/undo; main 2c114446b (#915, #916, #917 en #918) is geïntegreerd, met de gedeelde oude-kopherkenning. De bestaande lexicale gevallen hebben elk een vaste verwachting. 1137 is met de flag aan getypeerd geweigerd met nul writes en bronbehoud; met de flag uit blijft 1061 ongewijzigd. Kern en HTTP vallen onder PR 4 (#915); opslag blijft geblokkeerd en ontwerpverschillen staan in 1127. Bewijs: `/tmp/fase1c-pr2-bewijs/afronding/`.
- 2026-11-13: fase 1c PR 4 hervat na main b64fc9943 (#916 en #918): de echte oude O’Hara- en DATA-naamfixtures zijn 100 % P en blijven schrijfbare doelen, ook als stroom van 1/7/65536 bytes; 1132 vervalt. Doelbescherming gebruikt dezelfde C/A/V-indeling als openen, headless onafhankelijk van de flag; de documentblokkade blijft dicht. De verwachtingen volgen per groep de bestaande scannergrens (1134), vlag uit blijft main. Eindbewijs en de telling tegen de nieuwe 3932/72-begintelling staan in `/tmp/fase1c-pr4-bewijs/` en in de concept-PR.

- 2026-11-11: #908 bewaart duur en rest per slot, ook hele dagvormen uitsluitend in slots 4 en 18; werkelijke duur en spelingen houden hun bestaande breukregel en ExactFloat-records. Lag-eenheidswijzigingen behouden het precieze getal; duurbetekenis volgt de bestaande vormenlijst en brontaakmaat. 1116 verklaart alleen de vervallen importvlag en haar lege pset/koppeling; tegenproeven bewaken vlagbehoud en extra inhoud. Zes mutaties zijn rood met cp/cmp en gelijke SHA-256, plus een afzonderlijke duurproef; 1109 en 1116 zijn uit knownbugs gehaald. 1110, 1113 en 1117–1119 blijven afzonderlijk; 1120 en 1123 horen bij #910.
- 2026-11-13: fase 1c, PR 3 (#918), E2 en E21: de merge scant en controleert de werkelijk samengestelde uitvoer vóór return (vreemde bytes, ids, volgorde, lidmaatschap en geen nieuwe loze verwijzingen/dubbele GlobalIds). De vaste adapter voert openAsDocument uit in een eigen scratch-context, met gekopieerde en bevroren invoer; een testfunctie kan deze heropening niet vervangen. Canon en ongewijzigde getallen blijven bewaakt. Main #916 is geïntegreerd; bron- en uitvoercontrole delen de bestaande datasectie-ingang voor de oude kop. 1118 is opgelost; de bestaande gemaakte baseline-datumproef weigert nu veilig op twee dubbele GlobalIds (1145), zonder die zeldzame vorm te repareren. Opslag met een vreemd deel blijft geblokkeerd.

- 2026-11-13: #916 fixronde 2: beide verliesroutes van Sol zijn gerepareerd en rood op c40/groen op de werkcode bewezen. Entiteiten/commentaar/quotescheidingen worden niet gemaskeerd of overgeslagen; de gedeelde limiet is precies main (65.536 UTF-8-bytes t/m LF na FILE_NAME); OldOwnHeader.end weg. Na het expliciete besluit van de orkestrator over categorie (c) is de algemene vergelijking groen: 97 gevallen, 73 exact main, 9 lege-projectreparaties, 15 veiligere openingen, nul anders. Iedere (c)-route vereist de volledige planning, bytegelijke bronregistratie, nul writes bij Opslaan én Opslaan als en een bytegelijk bronbestand; main moet die opening weigeren of de vreemde inhoud wegschrijven. De uitvoer vermeldt ieder geval en beide instellingen. De onafhankelijke bestaande-doelproef blijft behouden. Knownbugs 1052/1054 beschrijven de echte grenzen. Bewijs, tien cp/cmp-mutaties en de 22 eindchecks (pariteit 47/47, Trias 10/10, telling als laatste) staan onder `/tmp/fase1c-oude-kop-bewijs/fix2/`; main 1c95a8546 (#917) is geïntegreerd. De nieuwe begintelling is 3848 pogingen/71 bestanden, 3789 merges (2998 geschreven/791 getypeerd geweigerd), 59 niet toepasbaar, nul appweigeringen of anders; uitsluitend O’Hara met wand komt erbij. De vergelijking bewaakt elke bestaande rij, uitkomst en weigering; de definitieve checkstand staat in de concept-PR. Lezer/lexer/parseSTEP/stepScanner/gewone writer/Rust blijven dicht; opslagblokkade dicht en #915 ongemoeid.

- 2026-11-13: fase 1c, PR 1 (#917): E4 meet alle twaalf handelingen via echte appacties op een verse payload met de flag aan; een geweigerde setter of een niet-toepasselijke kandidaat gaat niet naar de merge en telt apart. Fixronde 1: elke actie bewijst de bedoelde wijziging; relaties gebruiken de bestaande appregels vóór de steekproef, toewijzingen het eerste vrije geldige paar, een onverwachte no-op maakt rood. E20 koppelt alle baselineregels op taskId; bij dubbele voorkomens worden eerst alle geheel gelijke regels gereserveerd en daarna de rest op volgorde gekoppeld, ook na omkering; bij onherkenbare dubbele bronregels weigert een afwijkende herlezing conservatief; oude verweesde bron-id's worden uitsluitend via een bekende bron-GlobalId en de bestaande reader-afleiding aan dezelfde taak gekoppeld. E22 vergelijkt de tien Trias-domeinen rechtstreeks; alleen actualDuration van task-ifc-Vzqp3P3HBfgnTr614dGNUJ en lagDays van seq-ifc-MZztYNfNSXR1ibSFNtcvFX in de 17-cijfers-villa mogen 0.30000000000000004 houden waar gewone opslag 0.3 schrijft (1113). E23 bewaakt bekende weigersoorten en bronvelden, E24 de werkelijke groepen en sluitende sommen. E25 controleert elke kalenderbewerking/undo/redo, beginklok met zone en resourcekalender, met de letterlijke uitzondering uitsluitend voor de klok van één kalenderperiode; werkdagen, wekelijkse herhaling en andere perioden blijven getoetst, ook rechtstreeks op het standaard-weekdagveld zodat de lezer een ontbrekend veld niet met haar standaardweek maskeert. 1117, 1119, 1121, 1122 en 1126 zijn opgelost; 1140 (halve minuut kalenderherstel) en 1141 (beginklok met zone wijzigen) zijn alleen vastgelegd. De nieuwe begintelling en alle verschillen per geval staan in de PR-tekst; opslag met een vreemd deel blijft geblokkeerd.

- 2026-11-13: 1120, fixronde 5 na Terra ronde 5 ja en Sol ja met één bevestigd VERVOLG: alleen de markeringstoets in writeCalendar is uitgebreid met parseIfcClock(...).legacyBand op beide werkelijk geschreven klokken. Een bewaarde oude bandklok houdt zo IsHourCalendar = .F.; scalar, effectieve werkdag en pauze blijven bij volledig heropenen gelijk. Sols minimale bron is letterlijk in de proef nagebouwd; rood met writer/minuteModel van main (bronklok niet letterlijk), rood op 156953509 (markering en werkblokken verloren), groen na de fix. De passende bron met expliciete nulpauze verliest ook op main de scalaire identiteit; dezelfde toets lost dat mee op. Uurtaak en secondenvariant behouden hun bestaande uitvoer. calendarPeriodClocks en de lezer zijn ongewijzigd. Knownbugs 1123, 1124 en 1126 blijven; 1121 en 1122 blijven apart.

- 2026-11-13: #908 is gemerged in main (`c1a21a2b0`, Terra ja, Sol ja, CI groen); bewaart duur en rest per slot, ook hele dagvormen uitsluitend in slots 4 en 18; werkelijke duur en spelingen houden hun bestaande breukregel en ExactFloat-records. Lag-eenheidswijzigingen behouden het precieze getal; duurbetekenis volgt de bestaande vormenlijst en brontaakmaat. 1116 verklaart alleen de vervallen importvlag en haar lege pset/koppeling; tegenproeven bewaken vlagbehoud en extra inhoud. Zes mutaties zijn rood met cp/cmp en gelijke SHA-256, plus een afzonderlijke duurproef; 1109 en 1116 zijn uit knownbugs gehaald. 1110, 1113 en 1117–1119 blijven afzonderlijk; 1120 en 1123 horen bij #910.

- 2026-11-11: #903 fixronde 1 na Terra (GPT-6.1-Terra, xhigh) nee: ongewijzigde getallen worden in de hele planning bewaakt; de echte extensieactie met alleen een lag-eenheidswijziging weigert nu veilig (1109). De twee leeswegen worden rechtstreeks vergeleken; een gemaakte proef is alleen met echte herberekening ongelijk. Beide mutaties zijn rood, cp/cmp en SHA-256 bevestigen herstel.

- 2026-11-11: #903 gebruikt één echte duuractie voor duur, doorrekenen en de toets van Trias; tien van tien schrijven. De referentie is opnieuw gemaakt op main `20b9af79a` (vier uitvoerhashes gewijzigd, invoer gelijk). De vier voortgangsgevallen weigeren getypeerd; de mutatie maakt ze alle vier stil schrijvend en rood, cp/cmp en hash herstellen de bron.
- 2026-11-11: #903 voegt de eis voor ongewijzigde taakgetallen toe; de vier echte voortgangsgevallen weigeren nu getypeerd. Toets van Trias 9/10: de 17-cijfers-villa weigert op ongewijzigde rest 2.3333333333333335 → 2.333333. Volgens opdracht gestopt, geen uitzondering, geen eindtelling of mutatie.
- 2026-11-11: #903 vergelijkt alleen `resourceCalendars` op id, met exacte inhoud en behoud van dubbele ids; de zes wisgevallen schrijven weer. Verdwenen, extra en gewijzigde kalenders blijven geweigerd. 1116 is BLOKKEERT vóór 1c en hoort bij de PR voor 1109; de telling moet dan volledig via echte app-acties lopen. Main met #898 is gemerged; de pariteitsreferentie is opnieuw gemaakt op `20b9af79a`, 1115 is daarmee opgelost.
- 2026-11-11: fixronde 2 van #898 na de gerichte run van Sol (GPT-6.1-Sol, xhigh: nee, één BLOKKEERT, ook op main): gedeelde kalender- en klokgeldigheid via `isStrictIsoDateTime` vóór vormcontrole en betekenisvergelijking; onmogelijke bronwaarden weigeren getypeerd, 1114 opgelost; de lezer blijft ongewijzigd. Aanvullend besluit: precies 24:00 met nul seconden/fracties is in een tijdslot een geldige daggrens; datum-tijd T24:00 blijft niet gedragen. De bestaande OPS-werkperiode 16:00–24:00 blijft zo behouden. Ook de tweede CI-fixture `urenperdag-oude-writer.ifc` (14:00–24:00) staat in de daggrensproef; `check-ifc-duurvormen.ts` is een aparte eindcheck.

- 2026-11-11: review ronde 2 van #898 op `9bd1e3b2e`: Terra (GPT-6.1-Terra, xhigh) ja, geen blokkade. Vier
  vervolgpunten: de open punten 1107 en 1110 waren uit `knownbugs.md` verdwenen en 1113 had geen eigen ingang
  (teruggezet); de herkomst van `xer-archief-herschreven.ifc` stond te stellig (nu alleen wat vaststaat); 1114
  (`sameMeaning` en een datum met rommel erachter) en 1115 (de pariteitstest vergelijkt met een oudere main) zijn nieuw.
  Daarna volgt de gerichte run van Sol op opslaan en verlies.
- 2026-11-11: 1113 gemeten via de echte invoer van de app (paneel, Taak bewerken, tabel, `setActualFinish`): de rest
  staat al vóór opslaan op 0 en blijft zo na heropenen. De eerdere sprong van 2.3333333333333335 naar 0 kwam alleen
  uit een kale `updateTask` en is geen fout in main; de regel hieronder van dezelfde dag is daarmee achterhaald. Wat
  blijft: de afronding naar 6 decimalen bij gewone opslag (VERVOLG, besluit van Trias).

- 2026-11-11: besluit van Trias na de stop: 1109 uit #898. De code is terug naar main, behalve de twee eerder getoetste
  wijzigingen voor 1111 en de kalender van 1108. De regressie voor precieze duur/rest bij completion en actualStart
  blijft; actualFinish is alleen gemeten zonder model. Resultaat 1113: rest 2.3333333333333335 → 0 en duur
  2.3333333333333335 → 2.333333 bij gewone opslag; dus ook in de gewone route van main. Volgorde: #898, #903,
  daarna een eigen PR voor 1109 met 1113, daarna 1c.

- 2026-11-11: review ronde 1 van #898 op `ccc92a8b3`: Terra (GPT-6.1-Terra, xhigh) nee, BEVESTIGD BLOKKEERT.
  Alleen voortgang wijzigen liet een ongewijzigde 17-cijfers-duur en rest afronden. Fixronde 1 versmalt het behoud per
  slot; de waarde van een gewijzigde duur/rest mag alleen uit de writer komen als `carried` haar draagt. De oude
  lopende taak weigert weer veilig; 1109 is heropend. Geen uitzondering. Nieuwe storeproeven voor completion,
  actualStart en actualFinish controleren de precieze bronwaarden en heropening, of een getypeerde weigering.
  STOP wegens nieuw verlies in de actualFinish-proef (1113): de rest wijzigt na heropenen hoewel de brontekst behouden
  bleef. Gerichte oude-eigen-run rood: 5 afwijkingen / 386 controles, waaronder 2 actualFinish-afwijkingen en 3 nieuwe
  weigeringen in de toets van Trias door de extra `carried`-eis. De huidige stand is tussenwerk, niet afgerond.
  Geen mutatiebewijs, eindtelling of overige eindchecks op deze stand; eerst het verlies met Trias afbakenen.

- 2026-11-11: concept-PR #898 vanaf main met #886: 1111 gebruikt `parseInstant`; 1109 rekent gewijzigde voortgang
  tot de afhankelijkheden van duur en rest; 1108 herkent de oude kalenderslots via `workCalendarSlots`. Gerichte
  storeproeven controleren de geschreven planning na heropenen. De twee extern herschreven fixtures blijven geweigerd.
  1107 is niet gebouwd: een gedeelde volledige open-route is groter dan deze reparatie. Vóór 1c apart afmaken.

- 2026-11-09: #863 gemerged in main (`2a66df33c`). Branch `feat/804-fase1a-lezen` vanaf die commit, worktree
  `/home/aia09/.t3/worktrees/open-planner-studio/feat-804-fase1a`; `node_modules` is een link naar
  `kb-tests/node_modules` (package-lock gelijk op het versienummer na).
- 2026-11-09: handoff van fase 0 naar het archief; verplaatstest in §10 aangescherpt (VERVOLG 1 uit ronde 2 van #863).
- 2026-11-09: Trias zette de workflow-patch erop (`0231a2d91`, eigen stap "Samenvatting", `if: always()`); verdeling
  1a/1b/1c akkoord; eisen: flag uit = main byte-gelijk (met test), melding kort en neutraal; knownbugs 1011–1015.
- 2026-11-09: bouwer (expert, Opus xhigh, geen subagents) klaar. Draft PR #864, flag `ifcForeignContent`. Bytes-route op
  de open-routes, Worker met terugval, `ifcSource` zonder fase-2-velden, lezer volgt `selectPlanning` (afwijking 6 weg),
  opslaan geweigerd met een vreemd deel, §4.9 punt 6 (afwijking 7), knownbug 1007 opgelost. Nieuw
  `check-ifc-foreign-open.ts` (481 checks, 66 eigen bestanden byte-gelijk met en zonder flag). Poort
  `check-xer-chunk-boundary.ts` staat ook een luie XER-import in `ifcReadWithXer.ts` toe (door Sol na te kijken).
  Open vragen van de bouwer: rode weigermelding (`refusalNotice`), onbekend schema zonder `IfcProduct` opent zoals nu
  (afwijking van §4.11), een kopie deelt de bron en houdt de weigering.
- 2026-11-09/10: vijf reviewrondes van #864 door Sol (GPT-6.1 Sol, xhigh) en Terra (GPT-6.1 Terra, xhigh, proef); vier
  fixrondes door dezelfde bouwer. Gedicht: documentwissel tijdens opslaan, export over de bron, herstelkenmerk
  (fixronde 1); AutoSave over de bron van een ander document, doelcontrole op inhoud als stroom (fixronde 2); lange kop,
  kenmerk in de MCP-backup, één vingerafdruk per controle (fixronde 3); de doelcontrole volgt de route van `readIFC`,
  met één gedeelde zoeker voor `DATA;` (`src/services/ifc/stepDataSection.ts`) (fixronde 4). Knownbugs 1012–1019.
- 2026-11-10: ronde 5 op `ac56701fb` (CI groen op `24ef9cca5`): Sol **ja**, Terra **ja**, geen BLOKKEERT. Besluiten van wrakko in deze rondes:
  de doelcontrole zegt `model` precies als `readIFC` weigert met `building-model`, plus drie strengere afwijkingen
  (complexe instantie met een producttype; een scan zonder uitkomst is geen vrijbrief; een modelbestand dat `readIFC`
  om een andere reden niet opent, zoals afgekapt of met een NUL-byte vóór de kop); de backup met kenmerk wijkt met de
  flag uit af van main (aanvaard); geen werkgrens voor 1018 in 1a.

- 2026-11-10: #864 gemerged in main door wrakko: `14f979755` (`--admin --match-head-commit 24ef9cca5`). Branch
  `feat/804-fase1b-schrijven` vanaf die commit, worktree `/home/aia09/.t3/worktrees/open-planner-studio/feat-804-fase1b`
  (`node_modules`: link naar `kb-tests/node_modules`, package-lock gelijk op het versienummer na).
- 2026-11-10: #867 rondes 1 en 2: Sol nee, Terra nee; fixronde 1 (verliesbewaking tegen de bron, regel in de kop van
  `mergeWriter.ts`; het oude losse `IfcProject` wordt C, besluit 9 november; het akkoord "wordt P" is ingetrokken) en
  fixronde 2 (leesverliestoets O0 in plaats van vrijstellingen). Telling na fixronde 2: 23 van 26 eigen bestanden met
  model weigeren zonder bewerking (`niet-gedragen`, 775 meldingen; vooral GlobalIds van hulpstukken, knownbug 1023, en
  oude writer-waarden, knownbug 1024).
- 2026-11-10: besluiten van wrakko na fixronde 2: (1) GlobalIds van eigen hulpstukken mogen wijzigen als benoemde soort
  (§4.10), als de toets zelf nagaat dat het stuk P is en geen vreemd stuk ernaar wijst; (2) het slotdeel van
  `sourceSlots` gaat naar fase 1 (in 1b gebouwd): de bronwaarde van een P-slot blijft staan als de planner dat veld niet
  wijzigde; O0 blijft de toets; `jsonExtras`, `unusedKeys` en `detached` blijven in fase 2; (3) lay-out, schrijfvelden en
  toevoegingen mogen, smal; een wegvallend argument alleen als het `$` was of uit andere velden volgt; (4) het pad van
  `LiteralTimes`: nagaan of een gewone opslag het ook doet, dan een eigen knownbug buiten #804.
- 2026-11-10: fixronde 3 (bronwaarden terugzetten, (b); `d4b81faba`) en ronde 3: Sol nee, Terra nee.
- 2026-11-10: een expert (Opus xhigh, alleen lezen) maakte een lijst van 53 plekken waar de bewaking een verschil
  verklaart; fixronde 4 dichtte er 19 (head `a94774a7c`); ronde 4: Sol nee, Terra nee (STEP-codering, decimale komma,
  feestdagen, verdwijnend stuk).
- 2026-11-10: fixronde 5 en 5b (`f1efc7eed` tot en met `ae8c3f882`); main met #871 erin (1027 weg); ronde 5: Sol nee,
  Terra nee (oude lagvorm, `PT-2H`, `PT90S`).
- 2026-11-10: fixronde 6: de lijst van duurvormen die mogen (`5d6b1f813` tot en met `626f21029`); main met #872 en #847
  erin (1026 weg); ronde 6 door één reviewer op Opus 5.5 (Codex had geen tegoed): nee (vier soorten waarden die OPS zelf
  schreef, weigerden).
- 2026-11-10: #881 (knownbug 1151: met de flag aan sloeg openen de modelweigering over) gemerged in main: `febb69ce1`.
  Knownbug 1100 komt uit de review daarvan.
- 2026-11-10: fixronde 7 (`06b6b8e3a`): oude eigen bestanden schrijven zonder bewerking; de telling loopt nu ook over
  elk bestand uit `oude-tags` met een wand; main met #870 en #881 erin (`febb69ce1`, merge `36bfb3752`); doeltest op
  `fix3-twee-data`; knownbugs 1101–1104. Head `6c115d3f6`.
- 2026-11-10: besluiten van Trias na fixronde 7: 1103 blijft VERVOLG (er gaat niets verloren en het weigert bij
  openen); 1104 mag in 1b weigeren en is een eis voor 1c.
- 2026-11-10: review ronde 7 op `402fffabe` door één reviewer op Opus 5.5 (Codex had geen tegoed): nee, twee BLOKKEERT
  (een dubbel `#id` naast een entiteit die de scanner niet ziet, knownbug 1100; oude eigen bestanden weigeren via de
  route van de app). Fixronde 8: het eerste nieuwe id begint boven het hoogste `#<cijfers>` in elk stuk dat de merge
  letterlijk overneemt, ook in commentaar en strings; de route van de app gaat naar de vervolg-PR (knownbug 1105).
- 2026-11-10: #867 gemerged in main (`a4783fc35`). Vervolg-PR #886 vanaf main: de testkern opent via de store met de flag
  (`openForeign`); de meting vooraf vond geen echt verlies, wel te veel weigeren en te ruim schrijven (tussenrapport in de
  PR). Daarna: wat alleen het openen veranderde, gaat in de vorm van de bron (`sourceForm.ts`, knownbug 1105); een
  baselineregel zonder taak telt zonder id (knownbug 1104); tekst met `#cijfers` vóór een eigen stuk weigert
  (`verstopt-stuk`, knownbug 1106); de velden per slot komen uit één tabel in `lossCheck.ts`; de pariteit is opnieuw
  gemaakt op `a4783fc35`, met de oude-tags. De telling loopt nu ook over de fixtures met gewone bewerkingen; daaruit:
  de lijst ids in `WorkingExceptionIds` telt via de koppeling (een relatie erbij weigerde, en zonder bewerking wees de
  lijst naar een id dat niet meer bestond). Knownbug 1102 is breder beschreven en blijft open; 1108, 1109 en 1110 zijn nieuw.
- 2026-11-11: stap 6 van #886, besluit van Trias over knownbug 1102 (BLOKKEERT vóór 1c): een kalender die bij deze
  opslag letterlijk wordt, krijgt al haar datums in de vorm van de writer (`sourceForm.ts`, `lossCheck.ts`:
  `literalWriterForm`, `literalBaselineForm`); een datum in een taaktijd die de lezer helemaal leest, telt niet meer als
  deels gelezen als de planner haar wijzigde. F5 schrijft in alle tien oude eigen bestanden, met dezelfde planning als
  een gewone opslag zonder model; de telling ging van 2547 naar 2562 gelukt, 0 anders, niets dat eerst schreef weigert
  nu. Knownbug 1102 is weg; wat bij F5 nog weigert, weigert ook zonder bewerking (1108 en vreemde bestanden).
- 2026-11-11: review ronde 1 van #886 op `1cb0b0057`: Sol (GPT-6.1-Sol, xhigh) nee, Terra (GPT-6.1-Terra, xhigh) ja met
  vervolgpunten. Sol vond echt verlies: "de lezer leest dit slot exact" kwam uit de schrijfwijze van de bron, niet uit de
  waarde (een periode `'07:30:00'` die de lezer als 07:00 leest, ging na een duurwijziging verloren). Fixronde 1: een slot
  is gedragen als de writer op de lezing van de bron (O0) dezelfde waarde geeft (`sameMeaning` in `lossCheck.ts`); de
  regel voor een samengestelde datum geldt alleen als de planner die datum zelf wijzigde tegenover `opened`; de toets van
  Trias vergelijkt met een gewone opslag op main zelf (`ifcAppRoute.ts`, `scripts/proef/maak-main-toets-trias.mjs`). De
  tien oude eigen bestanden schrijven nog na F5. Knownbug 1107 nieuw (vóór 1c, de kleine PR).
- 2026-11-11: #886 bijgewerkt met main `2fbbc4ae1` (#892, de lezer leest duren exact; #891, alle flags een
  schakelaar). Eén conflict, in `check-ifc-duurvormen.ts`: de lezer direct (`openForeignRaw`) en de weigering bij openen
  van #892 gelden samen. Sommige duurvormen weigeren nu al bij openen en bereiken de merge niet; de lijst van de merge
  (`durationForms.ts`) bleef op main bewust voorzichtig (knownbug 1152), dus er ging geen weigering weg. De referenties
  van main zijn opnieuw gemaakt op `2fbbc4ae1`, met dezelfde bytes als op `a4783fc35`. Telling gelijk per bestand en
  bewerking (2562 gelukt, 701 geweigerd, 0 anders); de tien oude eigen bestanden schrijven nog na F5.
- 2026-11-11: review ronde 2 van #886 op `40b8fbadc`: Terra (GPT-6.1-Terra, xhigh) ja; gerichte run van Sol (GPT-6.1-Sol,
  xhigh) nee. Sol vond: na herstel van een document met een model schreef Opslaan als een IFC zonder model en zonder
  kenmerk (ook op main). Fixronde 2 (besluit van Trias): het kenmerk uit herstel draagt `sourceMissing`, en
  `ifcSaveBlocked` weigert dan elke IFC-uitvoer, met de bestaande melding, ook met de flag uit. Een geopende MCP-backup en
  een eigen planning zonder model slaan op zoals eerst. Knownbugs 1111 (vóór 1c) en 1112 (bij 1c) nieuw.

## Vervolgpunten uit ronde 2 van #863 (comment op de PR)

1. De verplaatstest in §10 had een relatie met één lid en lege attributen. Aangescherpt in deze PR (twee leden, `Name`
   en `Description`, behoud na verplaatsen, opslaan, heropenen en undo).
2. `ifc-foreign.yml`: samenvatting en upload liepen niet na een meetfout. Patch aan Trias gegeven (eigen stap
   "Samenvatting" en `if: always()`); Trias pusht hem.

## Volgende stappen

1. #898 is gemerged in main (`20b9af79a`): 1111 en de kalender van 1108 zijn afgerond.
2. #903 is gemerged in main: de volledige herleestoets (1107) en de exacte bewaking van ongewijzigde getallen staan aan.
3. #908 (1109 en 1116) en het afzonderlijke #910 (1120) laten beoordelen en afronden; 1113 blijft VERVOLG.
4. Dan 1c, met alle eisen hierboven, waaronder echte app-acties voor de overige bewerkingen van de telling.
5. Vóór de merge van de laatste PR van fase 1: deze handoff naar `docs/archive/handoffs/`.

## Kostenvoorwaarde van 1107 (11 november 2026)

De eigen kostenproef vóór de verplichte naad is klaar; de bouw is volgens de opdracht gestopt. Volledig heropenen scant
ook het model opnieuw: 441 ms bij 5 MiB, 621 ms bij 10 MiB, dezelfde 260 taken. De gemeten helling geeft ongeveer 11 s
extra bij 300 MiB. De verplichte naad is nog niet gebouwd; 1107 blijft open. Trias moet eerst kiezen: de open-stappen
delen (optie 1), of alleen het planningsdeel toetsen. Advies: de open-stappen delen, zodat alle stappen van de app gelijk
blijven en de bestaande scan hergebruikt kan worden. Dit is een voorstel, geen nieuwe afspraak of implementatie.
Bewijs en beperkingen: `docs/superpowers/evidence/2026-11-11-1107-herleestoets.md`.

## Vervolg 1107: stop op de nieuwe weigering (11 november 2026)

Trias koos de naad op het planningsdeel (besluit letterlijk in PR #903). De eerste versie is gebouwd, zonder wijziging
van de open-route. De bouw is gestopt volgens de opdracht: `eigen-plus-model.ifc`, een dag langer op
`task-mvp6eel7qyht28`, weigert nu met `planning-na-openen`. Zonder die toets schrijft de merge, waarna volledig heropenen
12 tijdvelden op drie taken anders geeft. De naad en de volledige bytes-route zijn in dat geval gelijk. Geen reparatie.
Bewijs: `docs/superpowers/evidence/2026-11-11-1107-herleestoets.md`. Knownbug 1107 blijft open; de volledige telling,
de tien oude eigen bestanden, het grote model en de nieuwe kosten zijn nog niet getoetst. Eerst beoordeling van de
bevinding; de stop is geen toestemming om de vergelijking af te zwakken of de bewerking te repareren.

## 1107: definitie uit #886 herbevestigd en beproefd (11 november 2026)

De naad op het planningsdeel past de callback aan beide kanten toe: `uitvoer` (ImportResult van `readPlanning`) en
`domein` (zonder writer/lezer, precies `shownAfterOpen`). De eerdere stop op twaalf bij heropenen berekende tijdvelden is
vervallen. De duurwijziging zonder F5 schrijft weer. De nieuwe proef gebruikt voor 1113 de echte setter: rest 7/3 gaat
vóór opslaan al naar 0, en blijft op beide open-wegen 0. Vier strikte/behoudsproeven zijn alleen voor hun invoer naar de
bestaande setters omgezet; beide checks zijn groen. De telling zelf is niet aangepast.

De volledige telling: 2516 geschreven, 747 getypeerd geweigerd, 0 anders (voorheen 2562/701/0). Alle geschreven merges
geven via de naad en de volledige bytes-route dezelfde planning; ook de tien oude eigen bestanden en het model van
10 MiB met duurwijziging zijn groen. Alle 46 nieuwe weigeringen zijn per bestand/bewerking/veld bewaard: 40 directe
voortgangsmutaties van de oude telling (geen echte invoer), 6 taak-wisgevallen met een verschil in de kalenderlijst.
Geen daarvan gerepareerd. Deze zes vragen beoordeling; de veertig vragen een aparte correctie van de tellerroute door
de eigenaar, niet in deze PR. Geen verlies op een echte plannerroute bewezen.

**Eis voor 1c:** 1c geeft de echte open-stappen mee aan de naad, met een test met de flag aan.

De proef van Trias is gemaakt (duur-invoerveld alleen in de uitvoer vóór de echte herberekening gewijzigd); drie rode
mutaties toetsen vergelijking, verplichte functie en gelijkheid van de twee leeswegen. Bronbestanden zijn met cp/cmp
plus SHA-256 hersteld. Gemeten extra mergetijd 140/228 ms bij 5/10 MiB, callbacks samen 129/123 ms; geen nieuwe modelscan.
De grote-modelproef kost 6,7 s inclusief genereren/bundelen, piek 377 MiB; één keer buiten de tijdzonematrix.
Bewijs, alle gevallen en grenzen: `docs/superpowers/evidence/2026-11-11-1107-herleestoets.md`.

## 1107: echte acties, kalenderbehoud en definitieve telling (11 november 2026)

De voortgangsbewerking van de testkern loopt nu via enterTaskProgress in de bestaande store-context, met bevestiging
van question.latest bij een startvraag. Edit.apply mag een verse domeinpayload teruggeven; applyEdit neemt die in haar
geheel over. Zo blijven gewiste optionele velden zoals importPristine niet hangen. De nieuwe regressieproef was rood
met alleen Object.assign en is groen met de verse payload; ook de kale voortgangsmutatie terugzetten maakt hem rood.

Het onderzoek van de zes wisgevallen toont GEEN kalenderverlies door gewone opslag op main. Echte Delete laat de
kalender staan; de writer schrijft haar en de lezer leest haar terug met dezelfde id en exacte inhoud. h7: 5/5/5,
urenperdag: 9/9/9 in resourceCalendars inclusief projectkalenderkopie; nul ontbrekend/toegevoegd/gewijzigd. Alleen de
lijstvolgorde verandert: de nu ongebruikte kalender komt via de fallback na de gebruikte kalenders. De testwisactie,
reader, writer en vergelijkingsmaat zijn niet aangepast. Dit is uitkomst "iets anders"; alleen gemeten.

Definitieve telling: 2556 geschreven, 707 getypeerd geweigerd, 0 anders, over dezelfde 3263 bewerkingen/67 bestanden.
Alle 660 rijen zijn vergeleken met de begintelling 2562/701/0. Van de 40 kale voortgangsgevallen schrijven er 39 weer;
b5 schrijft via de echte actie nu ook. Eén voortgangsgeval blijft nieuw weigeren: ifc-arity-oude-writer, vervallen
UnchangedSinceImport (#412), pset en relatie na het terecht wissen van de importvlag. Samen met de zes volgordegevallen
zijn dat zeven nieuwe weigeringen, met één verbetering (b5). Alleen gemeld, geen reparatie. Alle gerichte checks groen.

#898 was bij begin, vóór de definitieve telling en na afloop nog open. Main stond bij de laatste twee controles op
ac334b6bc (#893, rapportwerk); de onderzochte IFC-/statebestanden bleven byte-gelijk. Geen main-merge van #898, geen
nieuwe pariteitsreferentie en geen verwijdering van 1115: stap 3 is volgens opdracht overgeslagen.

Bijsturing van Trias over het rekenslot verwerkt: elke definitieve check heeft een eigen flock; het controlescript
zelf houdt geen slot vast. De eerste tussentelling is afgebroken voor de verse-payloadcorrectie en telt niet als
resultaat. Advies: apart besluiten of de bibliotheekkalenders op stabiel id mogen worden vergeleken, met exacte inhoud;
taak-/kindvolgorde blijven relevant. Ook de provenanceweigering vraagt een aparte beslissing. Bewijs en alle gevallen:
`docs/superpowers/evidence/2026-11-11-1107-herleestoets.md`.

## 1107: stop na integratie van main wegens precisieverlies (11 november 2026)

Main met #898 (`20b9af79a`) is via merge-commit `a1f6dba4a` geïntegreerd. De pariteitsreferentie is opnieuw gemaakt op
exact die main; alleen de basiscommit in de fixture veranderde. 1115 is verwijderd. De oude-eigen-proeven die de
voortgangsbewerking aanroepen wachten nu haar verse payload af; de precisieproeven gebruiken de echte setters.

**STOP: echt verlies.** Op de 17-cijfers-villa met model blijft de invoerduur na 50 % voortgang of een werkelijke start
2.3333333333333335, ook na openen van het domein. De merge schrijft en volledig heropenen geeft 2.333333; ook de
nieuwe rest wordt afgerond. Vier gevallen: oorspronkelijke bronrest en een gemaakte variant, elk met beide acties.
De canon normaliseert taakvelden via de gewone writer en maskeert dit verschil. 1107 blijft daarom BLOKKEERT vóór 1c.
Geen reparatie, overige checks en eindtelling na main niet uitgevoerd. Mainreferentie voor de nog uit te voeren telling:
2578 geschreven / 685 getypeerd geweigerd / 0 anders, 3263 bewerkingen en 660 rijen. De zes wisgevallen zijn groen;
1116 blijft voor de PR van 1109. Bewijs: `docs/superpowers/evidence/2026-11-11-1107-herleestoets.md`.

## 1107: ongewijzigd exact, stop op de toets van Trias (11 november 2026)

De extra eis bewaakt generiek numerieke taakbladeren die tegenover opened ongewijzigd zijn en die ook de open-stappen
van het domein niet veranderen. De bestaande canon blijft staan; gewijzigde getallen mogen volgens dat bestaande pad
afronden. Zonder opened is pristine de referentie, hetzelfde als de verliesbewaking. Geen reader-, writer- of
verliesbewakingswijziging. De vier echte voortgangsgevallen weigeren nu getypeerd op de duur.

**Toets van Trias: 9 schrijven, 1 weigert.** De 17-cijfers-villa met model weigert op
`task-ifc-_j2rFB79P78NtLEnkTKJwV.time.remainingTime`: 2.3333333333333335 → 2.333333. De opdracht vereist hier stoppen;
geen uitzondering of reparatie toegevoegd. Oude-eigen eindigt rood met één afwijking op 531 controles. Mutatie,
pariteit en eindtelling zijn nog niet gedaan. 1107 blijft daarom open. Bewijs:
`docs/superpowers/evidence/2026-11-11-1107-herleestoets.md`.

## 1107: echte duuractie, tien van tien (11 november 2026)

Trias besloot de kale duurwijziging te vervangen door de echte actie van de app. De voorafgaande meting op alle tien
bestanden via zowel paneel als tabel schrijft 20/20, met dezelfde planning als gewone opslag op main na dezelfde echte
actie. Bij de 17-cijfers-villa volgen duur en rest beide 2.3333333333333335 → 3.3333333333333335. F5 en openen van het
domein houden ze zo; na merge en volledig heropenen zijn beide 3.333333. Omdat de actie beide veranderde, mag dat.

lengthen gebruikt nu updateTask met dezelfde volledige time-patch en coalesceKey als het eigenschappenpaneel. De
werkregels lopen mee; de verse payload wordt volledig overgenomen. Duur, doorrekenen en de toets van Trias gebruiken
allemaal deze ene bewerking. De gewone mainreferentie gebruikt haar ook, op 20b9af79a. Vier uitvoerhashes veranderen:
urentaak v2026.7.7, 17-cijfers-villa v2026.9.0, halve-dag-villa v2026.43.0 en urentaak v2026.43.0. Alle invoerhashes
blijven gelijk. De eerdere stop op 9/10 kwam door de kale actie, niet door een echte plannerroute.

De aanvullende eis voor ongewijzigde getallen blijft staan. De mutatie neemt alleen die eis weg: alle vier echte
voortgangsgevallen schrijven dan weer stil met duur 2.333333 en de proef wordt rood. Met cp hersteld, cmp gelijk en
SHA-256 vóór/na gelijk. Op de herstelde code zijn herleestoets en oude-eigen groen; de toets van Trias is tien van tien.
1107 is verwijderd. De veilige weigeringen van de vier voortgangsgevallen blijven voor de PR voor 1109; 1116 blijft
BLOKKEERT vóór 1c. Meetbewijs: docs/superpowers/evidence/2026-11-11-1107-herleestoets.md.

### Definitieve eindtelling en controles van #903

Alle veertien gevraagde gerichte eindchecks zijn groen, elk onder een eigen flock. De telling draaide één keer na de
laatste codewijziging: 3263 bewerkingen, 2575 geschreven, 688 getypeerd geweigerd, 0 anders, over 67 bestanden.
Alle 660 rijen zijn vergeleken met main na #898 (2578/685/0). Vier nieuwe weigeringen: drie op
ifc-arity-oude-writer (duur, duur met F5 en voortgang; importvlag 1116), één op de 17-cijfers-villa (50 % voortgang;
ongewijzigde duur 2.3333333333333335 → 2.333333, 1109). b5 schrijft bij echte voortgang juist weer: één verbetering,
netto drie minder geschreven. Geen nieuwe weigering zonder bewerking; de al verklaarde uitzonderingen blijven gelijk.
Alle geschreven merges zijn via de volledige bytes-route vergeleken met de naad. Geen nieuwe weigering door de
volledige herleestoets zelf, naast de vier genoemde gevallen. De bevindingen zijn niet gerepareerd.

Pariteit op main 20b9af79a is groen; de toets van Trias schrijft tien van tien. De vier gemaakte minutenproeven in
strikt weigeren op het ongewijzigde afgeleide dagengetal 3.5 → 1.5. Vijf schrijvende combinaties met een echte duuractie
krijgen een onafhankelijke volledige heropening in plaats van de te algemene oude onafhankelijkheidsverwachting.
Geen uitzondering in de writer. Bewijs en alle nieuwe gevallen:
`docs/superpowers/evidence/2026-11-11-1107-herleestoets.md`.
De PR blijft concept, daarna Terra en Sol gericht volgens het besluit van Trias.

## Voorwaarde voor IFCX standaard aan (fase 3, 24 november 2026)

Besluit van de technisch eigenaar bij #1183 (F3-1), letterlijk: "Zet als voorwaarde bij "IFCX standaard aan": opnieuw
meten op Windows en macOS, en als het daar boven de grens komt, eerst de STEP-lezer sneller maken. Dat helpt dan ook
gewoon opslaan als IFC." De grens (besluit van de technisch eigenaar in fixronde 5, letterlijk): "De verhouding
(hoogstens vier keer opslaan als IFC, op dezelfde machine in dezelfde run) is de harde grens; de absolute CPU-tijd
wordt alleen gemeld. De absolute tijd hoort bij de meting op Windows en macOS vóór "IFCX standaard aan"." En: "Leg voor
openen dezelfde verhouding vast (hoogstens vier keer openen als IFC), zodat ook dat niet ongemerkt groeit."
`tests/planning/check-ifcx-meting.ts` toetst beide verhoudingen bij 10.000 taken; `docs/ifcx-profiel.md`, *Metingen*.
Sinds fixronde 6, letterlijk: "neem "het IFCX-deel sneller maken" op als voorwaarde vóór "IFCX standaard aan"." En: "Een
gerichte run op aia telt niet als bewijs, alleen als melding." De CI is de poort (knownbug 2350).

## Teksten voor de planner (te beoordelen vóór de flag aan mag)

- `notifications.ifcForeignAutoSaveTargetChanged` — Automatisch opslaan bij een gebouwmodel stopt: op het eigen bestand staat niet meer de versie die de app opende of het laatst schreef (#804 stap 8). Eén keer per document per sessie; daarna geen nieuwe poging tot de planner zelf opslaat of een ander bestand kiest.
  - nl: Automatisch opslaan is gestopt: het bestand is intussen gewijzigd, verplaatst of verwijderd. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Auto-save has stopped: the file was changed, moved or deleted in the meantime. Your changes are still in the app. Choose Save As to keep them in a new file.
- `notifications.ifcForeignAutoSaveSaveAsOnly` — Idem, het bestand kan op die plek niet veilig worden vervangen (desktop buiten de thuismap, knownbug 1762; een link; een bestandssysteem zonder exclusieve stap).
  - nl: Automatisch opslaan is gestopt: dit bestand kan op deze plek niet veilig worden vervangen. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Auto-save has stopped: this file cannot be replaced safely in this location. Your changes are still in the app. Choose Save As to keep them in a new file.
- `notifications.ifcForeignAutoSaveNotRecorded` — Idem, het herstelrecord of het herstelmanifest kon de komende versie niet vastleggen (knownbug 1764).
  - nl: Automatisch opslaan is gestopt: het bestand kan nu niet veilig worden vervangen, omdat het crashherstel niet kan worden bijgewerkt. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Auto-save has stopped: the file cannot be replaced safely right now, because crash recovery cannot be updated. Your changes are still in the app. Choose Save As to keep them in a new file.
- `notifications.ifcForeignAutoSaveRemnant` — Idem, voor dit bestand staat nog een herstelrecord van een eerdere, onderbroken vervanging (desktop). Ctrl+S gaat daar wel door; de start van de app handelt het record af.
  - nl: Automatisch opslaan is gestopt: een eerdere opslag van dit bestand is niet afgerond. Je wijzigingen staan nog in de app. Sla op met Ctrl+S; na een herstart handelt de app die eerdere opslag af.
  - en: Auto-save has stopped: an earlier save of this file did not finish. Your changes are still in the app. Save with Ctrl+S; after a restart the app handles that earlier save.
- Handleiding (#804 stap 8): een nieuwe valkuil "Een bestand met een gebouwmodel heeft een eigen ritme" in `howto-automatisch-opslaan` (nl, en) en één zin bij *IFC met gebouwmodel openen* in `ref-instellingen` (nl, en). De schakelaar Automatisch opslaan en haar uitleg in de app noemen geen interval en kloppen nog. Fixronde 1 van de review van #1033 (2026-11-20): in dezelfde handleiding (nl, en) zeggen de valkuilen over Ctrl+Z en over een crash nu dat een bestand met een gebouwmodel een ander ritme heeft, en de valkuil over dat ritme noemt typen in een cel, het afmaken van een vervanging die al bezig is, en het overslaan bij een te krap anker van een afhankelijk project. Geen nieuwe sleutel.

- `settings.ifcForeignContentHint` — Bij de experimentele IFC-schakelaar; stand na fixronde 1 van #1071 (de zinnen over Opslaan als op de desktop: een ander bestaand bestand in de thuismap wordt op dezelfde manier vervangen, ook met een gebouwmodel of gegevens van een ander programma, en ook vanuit een planning zonder gebouwmodel; niet vervangen worden een onleesbaar bestand en een bestand met een tweede naam; vlak voor het vervangen vergelijkt de app het bestand met wat ze na de keuze las, en een andere versie die ze bij het opzijzetten aantreft, blijft als kopie (fixronde 3 van #1071); dezelfde zinnen staan in `ref-instellingen`). Hier staat ook de uitleg van ontwerp §4.15 (het venster tot `close()`), met je/jij. Bij Opslaan als over een bestaande naam hergebruikt de app de meldingen van Ctrl+S (`ifcForeignTargetChanged`, `ifcForeignReplaceNotRecorded`, …) en, waar de vervanging niet kan, ongewijzigd `ifcForeignNewTargetOnly`; geen nieuwe sleutel.
  - nl: Opent ook een IFC-bestand met een gebouwmodel of gegevens van andere programma's. Je kunt Opslaan als naar een nieuw bestand, opslaan op de site, downloaden in de browser en Exporteren → IFC gebruiken, ook zonder gebouwmodel of met de resourcebibliotheek ernaast (dan met alleen de planning). In Chrome en Edge slaat Opslaan ook het geopende bestand zelf op. Wijzigt een ander programma dit bestand precies tijdens het opslaan, dan kan die wijziging verloren gaan. In de desktop-app slaat Opslaan het geopende bestand zelf op als het in je thuismap staat. Wijzigde een ander programma het bestand intussen, dan stopt het opslaan of bewaart de app die versie als aparte kopie naast het bestand; alleen een wijziging op precies hetzelfde ogenblik kan nog verloren gaan. Opslaan als over een ander bestaand bestand in je thuismap vervangt dat bestand op dezelfde manier, ook als het zelf een gebouwmodel of gegevens van een ander programma bevat. Ook een planning zonder gebouwmodel mag zo'n bestand vervangen. Niet vervangen worden een bestand dat de app niet kan lezen en een bestand met een tweede naam (een link). Vlak voor het vervangen vergelijkt de app het bestand met de versie die ze na je keuze las: is het veranderd, dan stopt het opslaan en blijft het bestand zoals het is. Blijkt de versie die de app opzijzette toch anders, dan bewaart ze die als aparte kopie naast het bestand, met een melding. Herstel van het gebouwmodel na een crash vraagt toegang tot het oorspronkelijke bestand of een bewaarde kopie in de browser.
  - en: Also opens an IFC file with a building model or data from other programs. You can use Save As to a new file, save to the site, download in the browser and Export → IFC, also without the building model or with the resource library alongside (then with the schedule only). In Chrome and Edge, Save also saves the opened file itself. If another program changes this file exactly while saving, that change can be lost. In the desktop app, Save also saves the opened file itself if it is in your home folder. If another program changed the file in the meantime, saving stops or the app keeps that version as a separate copy next to the file; only a change at exactly the same moment can still be lost. Save As over another existing file in your home folder replaces that file in the same way, also when that file itself contains a building model or data from another program. A schedule without a building model can replace such a file too. The app does not replace a file it cannot read or a file with a second name (a link). Just before replacing, the app compares the file with the version it read after your choice: if it changed, saving stops and the file stays as it is. If the version the app moved aside turns out to be different after all, the app keeps it as a separate copy next to the file, with a message. Recovering the building model after a crash requires access to the original file or a saved copy in the browser.

- `notifications.ifcForeignTargetOpenInTab` — Opslaan als over een bestaande naam (desktop, met een gebouwmodel) koos een bestand dat in een ander tabblad open staat (fixronde 1 van #1019).
  - nl: Niet opgeslagen. Dit bestand staat open in een ander tabblad. Sluit dat tabblad of kies een andere naam.
  - en: Not saved. This file is open in another tab. Close that tab or choose another name.

- `ifcMissingSourceSaveAs.title` — Vraag vóór Opslaan als bij ontbrekend gebouwmodel, na herstel én bij een geopende MCP-backup; Annuleren heeft de beginfocus.
  - nl: Alleen de planning opslaan?
  - en: Save only the schedule?
- `ifcMissingSourceSaveAs.body`
  - nl: Het gebouwmodel of de gegevens van een ander programma zijn niet gevonden. Het nieuwe bestand bevat alleen de planning. Het oorspronkelijke bestand blijft ongewijzigd. Wil je doorgaan?
  - en: The building model or data from another program could not be found. The new file will contain only the schedule. The original file will remain unchanged. Do you want to continue?
- `ifcMissingSourceSaveAs.continue`
  - nl: Doorgaan
  - en: Continue
- `ifcMissingSourceSaveAs.cancel`
  - nl: Annuleren
  - en: Cancel
- `ifcExportWithoutModel.option` — Vinkje op de IFC-kaart in Bestand → Exporteren, alleen bij een document met gebouwmodel en de flag aan.
  - nl: Zonder gebouwmodel
  - en: Without building model
- `ifcExportWithoutModel.title` — Titel van de vraag vóór Exporteren → IFC zonder gebouwmodel en vóór de export met bibliotheek; Annuleren heeft de beginfocus.
  - nl: Exporteren zonder gebouwmodel?
  - en: Export without building model?
- `ifcExportWithoutModel.body` — Tekst van die vraag bij Exporteren → IFC met het vinkje Zonder gebouwmodel.
  - nl: Het nieuwe bestand bevat alleen de planning, met alle taken van je planning. Het gebouwmodel en de gegevens van het andere programma gaan niet mee: de koppelingen tussen taken en modelonderdelen, de werkschema's en baselines van dat programma, de eigenschapswaarden en de herkomst (owner history). Het geopende bestand blijft ongewijzigd. Wil je doorgaan?
  - en: The new file will contain only the schedule, with all tasks of your schedule. The building model and the other program's data are not included: the links between tasks and model elements, that program's work schedules and baselines, its property values and its origin (owner history). The open file will remain unchanged. Do you want to continue?
- `ifcExportWithoutModel.bodyWithPool` — Tekst van die vraag bij de export met de resourcebibliotheek.
  - nl: Het projectbestand bevat alleen de planning, met alle taken van je planning; de resourcebibliotheek komt in een tweede bestand. Het gebouwmodel en de gegevens van het andere programma gaan niet mee: de koppelingen tussen taken en modelonderdelen, de werkschema's en baselines van dat programma, de eigenschapswaarden en de herkomst (owner history). Het geopende bestand blijft ongewijzigd. Wil je doorgaan?
  - en: The project file will contain only the schedule, with all tasks of your schedule; the resource library goes into a second file. The building model and the other program's data are not included: the links between tasks and model elements, that program's work schedules and baselines, its property values and its origin (owner history). The open file will remain unchanged. Do you want to continue?
- `ifcExportWithoutModel.continue`
  - nl: Exporteren
  - en: Export
- `ifcExportWithoutModel.cancel`
  - nl: Annuleren
  - en: Cancel
- `notifications.ifcForeignSourceMissing` — Bij alle andere IFC-opslag in die toestand, met de flag aan; Opslaan als vraagt apart om bevestiging.
  - nl: Niet opgeslagen. Het gebouwmodel of de gegevens van een ander programma zijn niet gevonden. Gebruik Opslaan als om alleen de planning in een nieuw bestand te bewaren. Open het oorspronkelijke IFC-bestand om weer met het volledige bestand te werken.
  - en: File not saved. The building model or data from another program could not be found. Use Save As to save only the schedule in a new file. Open the original IFC file to work with the complete file again.
- `notifications.ifcForeignSourceMissingFlagOff` — Dezelfde toestand met de flag uit. Opslaan als blijft dan geweigerd, en een IFC-bestand met een gebouwmodel opent de app met de flag uit niet (knownbug 110); daarom noemt deze tekst geen uitweg.
  - nl: Niet opgeslagen. Het gebouwmodel of de gegevens van een ander programma zijn niet gevonden. De planning blijft open in de app.
  - en: File not saved. The building model or data from another program could not be found. The schedule stays open in the app.

- `notifications.ifcSourceCopyFailed` — Eén keer na een mislukte bronkopie en een geslaagde planningcommit.
  - nl: De planning wordt voor crashherstel bewaard, maar de kopie van het gebouwmodel kon niet worden bewaard. Na een crash kan het gebouwmodel ontbreken. Bewaar je werk zelf als volledig IFC-bestand.
  - en: The schedule is being saved for crash recovery, but the building model copy could not be saved. The building model may be missing after a crash. Save your work yourself as a complete IFC file.

- `notifications.ifcForeignSaveBlocked` — Bij een geblokkeerde IFC-route of de flag uit na openen. Open besluit (knownbug 1563): of de tekst per route moet zeggen welke route geweigerd is en wat de planner in plaats daarvan kan doen.
  - nl: Dit bestand bevat een gebouwmodel of gegevens van een ander programma; opslaan is nog niet mogelijk.
  - en: This file contains a building model or data from another program; saving is not possible yet.
- `replaceCopy.otherProgram` — Deel van de bestandsnaam van de versie die een ander programma tijdens het opslaan schreef: `<naam> (… <datum tijd>).ifc` (1131 stap 5a; tijd als `2026-11-17 14.32`, in elke taal gelijk).
  - nl: versie van ander programma {{when}}
  - en: version from another program {{when}}
- `replaceCopy.unsavedSchedule` — Deel van de bestandsnaam van de eigen planning die na een crash midden in het opslaan niet op het bestand kwam.
  - nl: niet opgeslagen planning {{when}}
  - en: unsaved schedule {{when}}
- `notifications.ifcForeignReplaceOtherVersion` — Na Ctrl+S op de desktop: een ander programma schreef tijdens het opslaan in het oude bestand (1131 stap 5a; nog niet aangesloten op Ctrl+S).
  - nl: Een ander programma heeft {{file}} gewijzigd terwijl de app het opsloeg. Die versie is bewaard als {{copy}}.
  - en: Another program changed {{file}} while the app was saving it. That version has been kept as {{copy}}.
- `notifications.ifcForeignReplaceUnsavedCopy` — Bij de start of bij het openen van het bestand, na een opslag die niet afkwam (een crash, of een opslag die stopte met de bestanden nog naast het doel).
  - nl: Een eerdere opslag van {{file}} is niet afgemaakt. De planning die toen werd opgeslagen, staat in {{copy}}. Gooi dat bestand weg als je het niet meer nodig hebt.
  - en: An earlier save of {{file}} did not finish. The schedule that was being saved is in {{copy}}. Delete that file if you no longer need it.
- `notifications.ifcForeignReplaceTargetTaken` — Ctrl+S op de desktop: na stap 3 zette een ander programma een nieuw bestand op de plek.
  - nl: Niet opgeslagen. Tijdens het opslaan zette een ander programma een nieuw bestand op {{target}}. Er staan nu drie bestanden: dat nieuwe bestand op {{target}}, je planning in {{temp}} en de vorige versie in {{previous}}. Je wijzigingen staan ook nog in de app.
  - en: Not saved. While saving, another program put a new file at {{target}}. There are now three files: that new file at {{target}}, your schedule in {{temp}} and the previous version in {{previous}}. Your changes are also still in the app.
- `notifications.ifcForeignReplacePreviousStranded` — Ctrl+S op de desktop: stap 4 mislukte en de vorige versie kon niet terug.
  - nl: Niet opgeslagen, en de vorige versie van het bestand kon niet terug op haar plek. Ze staat nu in {{previous}}. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Not saved, and the previous version of the file could not be put back. It is now in {{previous}}. Your changes are still in the app. Choose Save As to keep them in a new file.
- `notifications.ifcForeignReplaceSaveAsOnly` — Ctrl+S op de desktop bij een gelinkt bestand, buiten de toegestane mappen of op een schijf zonder veilige verplaatsing.
  - nl: Niet opgeslagen. Dit bestand kan op deze plek niet veilig worden vervangen. Het bestand is niet veranderd. Kies Opslaan als om je wijzigingen in een nieuw bestand te bewaren.
  - en: Not saved. This file cannot be replaced safely in this location. The file has not changed. Choose Save As to keep your changes in a new file.
- `notifications.ifcForeignReplaceLeftOver` — Na opslaan, bij de start of bij het openen van het bestand: een bestand onder een hulpnaam dat de app niet mag wissen of terugzetten (andere inhoud, onleesbaar, of de vorige versie naast een doel dat bestaat) of niet weg kon zetten; het blijft staan, en de melding komt terug tot het weg is (1815).
  - nl: Van een onderbroken opslag van {{file}} bleef dit bestand staan: {{path}}. Kijk of je het nog nodig hebt.
  - en: This file was left from an interrupted save of {{file}}: {{path}}. Check whether you still need it.
- `notifications.ifcForeignReplaceBlocked` — Opslaan als van een document met een gebouwmodel naar zijn eigen bronbestand (was knownbug 1897, fixronde 1 van #1071): de zin verwijst naar *Opslaan*. Het bestand of de bron van een ander open document krijgt sinds die fixronde `ifcForeignTargetOpenInTab`, ook bij Ctrl+S (1766). Sinds 1131 stap 5b (#1008) niet meer bij Ctrl+S op het eigen pad op de desktop. De eigenaar beoordeelt de zin in de app.
  - nl: Niet opgeslagen. Dit is het bestand dat je open hebt. Gebruik Opslaan om het bij te werken, of Opslaan als met een nieuwe naam voor een kopie.
  - en: Not saved. This is the file you have open. Use Save to update it, or Save As with a new name for a copy.
- `notifications.ifcForeignTargetChanged` — Ctrl+S via de handle (1131 stap 2): op het eigen bestand staat niet meer de bron, vóór de merge of vlak vóór `close()`. De knop *Opnieuw openen* uit het ontwerp is er niet; die keuze ligt bij de eigenaar.
  - nl: Niet opgeslagen. Het bestand is intussen door een ander programma gewijzigd. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Not saved. The file was changed by another program in the meantime. Your changes are still in the app. Choose Save As to keep them in a new file.
- `notifications.ifcForeignTargetGone` — Idem, het bestand is weg of niet te lezen.
  - nl: Niet opgeslagen. Het bestand is verplaatst, verwijderd of niet meer te lezen. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Not saved. The file was moved or deleted, or can no longer be read. Your changes are still in the app. Choose Save As to keep them in a new file.
- `notifications.ifcForeignReplaceNotRecorded` — Idem, het crashherstel kan de komende versie niet vastleggen (1764).
  - nl: Niet opgeslagen. Het bestand kan nu niet veilig worden vervangen, omdat het crashherstel niet kan worden bijgewerkt. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Not saved. The file cannot be replaced safely right now, because crash recovery cannot be updated. Your changes are still in the app. Choose Save As to keep them in a new file.
- `notifications.ifcForeignReplaceFailed` — Idem, een schrijf- of sluitfout van de browser (een echte fout, geen weigering; de foutmelding van de browser staat eronder).
  - nl: Niet opgeslagen. Het bestand kon niet worden geschreven. Je wijzigingen staan nog in de app. Probeer opnieuw op te slaan, of kies Opslaan als om ze in een nieuw bestand te bewaren.
  - en: Not saved. The file could not be written. Your changes are still in the app. Try saving again, or choose Save As to keep them in a new file.
- `notifications.ifcForeignMergeRefused` — Als de voorbereiding verlies zou geven en daarom niets schrijft; stand na PR 13.
  - nl: Het IFC-bestand is niet geschreven. Het gebouwmodel of de gegevens van een ander programma zouden anders niet volledig behouden blijven. Maak de laatste wijziging ongedaan, of exporteer alleen de planning: naar IFC met Zonder gebouwmodel, of naar een ander formaat.
  - en: The IFC file was not written. The building model or data from another program would not be fully preserved. Undo the last change, or export the schedule only: to IFC with Without building model, or to another format.
- `notifications.ifcSaveChangedWhileWaiting` — Als document of bron tijdens voorbereiding of bestandskeuze veranderde.
  - nl: Niet opgeslagen. Het document of de bron van het gebouwmodel is tijdens het voorbereiden veranderd. Probeer opnieuw op te slaan.
  - en: File not saved. The document or the building model source changed during preparation. Try saving again.
- `notifications.ifcForeignTargetSave` — Bij Opslaan naar een beschermd bestaand doel.
  - nl: Dit bestand bevat een gebouwmodel of gegevens van een ander programma. Kies een ander bestand om op te slaan.
  - en: This file contains a building model or data from another program. Choose another file to save to.
- `notifications.ifcForeignTargetExport` — Bij export naar een beschermd bestaand doel.
  - nl: Dit bestand bevat een gebouwmodel of gegevens van een ander programma. Kies een ander bestand om naar te exporteren.
  - en: This file contains a building model or data from another program. Choose another file to export to.
- `notifications.ifcForeignTargetAutoSave` — Als Automatisch opslaan een beschermd bestaand doel weigert.
  - nl: Automatisch opslaan is gestopt: dit bestand bevat een gebouwmodel of gegevens van een ander programma. Kies een ander bestand om op te slaan.
  - en: Auto-save has stopped: this file contains a building model or data from another program. Choose another file to save to.
- `notifications.ifcForeignNewTargetOnly` — Als Opslaan als of de volledige IFC-export geen exclusief nieuw doel kan aanmaken (vervangt `ifcForeignExportNewTarget`; 1131 stap 4, 1760).
  - nl: Dit IFC-bestand kan alleen naar een nieuwe bestandsnaam worden geschreven. Kies een naam die nog niet bestaat.
  - en: This IFC file can only be written to a new file name. Choose a name that does not exist yet.
- `notifications.ifcForeignPlaceUnknown` — Als `place_file_exclusive` bij Opslaan als of Exporteren `source-changed` meldt: de stand op schijf is onbekend (1131 stap 4).
  - nl: De app weet niet of het bestand goed is opgeslagen: tijdens het opslaan veranderde er iets in de map. Je wijzigingen staan nog in de app. Kijk of het bestand klopt, of sla opnieuw op onder een nieuwe naam.
  - en: The app does not know whether the file was saved correctly: something changed in the folder while saving. Your changes are still in the app. Check whether the file is correct, or save again under a new name.
- `notifications.ifcForeignDownloadCopy` — Na de download die Ctrl+S geeft als de browser de schrijftoestemming op het geopende bestand met een gebouwmodel weigert (1768); een gewone melding zoals `savedViaDownload` op main, die vanzelf verdwijnt. Er is er één voor de hele app: een nieuwe kopie ververst haar (1843).
  - nl: Kopie gedownload als {{file}}. Het geopende bestand is niet bijgewerkt; de wijzigingen blijven als niet opgeslagen staan.
  - en: Copy downloaded as {{file}}. The opened file has not been updated; the changes stay marked as unsaved.
- `notifications.exportPlanOnly` — Na een export naar CSV, MS Project XML, P6 XML, XER of het voortgangsblad vanuit een document met een gebouwmodel (1740): een regel onder de laatste melding van de export (een verliesmelding, of *Opgeslagen als download* als er geen verlies is), of een eigen melding als er geen andere is.
  - nl: Alleen de planning is geëxporteerd; het gebouwmodel zit niet in dit formaat.
  - en: Only the schedule was exported; the building model is not part of this format.
- `menu:status.saving` — Statusbalk rechtsonder, zolang een opslag van het getoonde document loopt of wacht (#804 stap 5, besluit eigenaar 17 november: "bij alle bestanden"); ook tijdens het venster voor de bestandsnaam.
  - nl: Opslaan…
  - en: Saving…
- `menu:status.saved` — Statusbalk na een geslaagde opslag tot het document weer gewijzigd is; `{{time}}` is de tijd van die opslag in de tijdnotatie van de app (`14:32` of `2:32 PM`).
  - nl: Opgeslagen {{time}}
  - en: Saved {{time}}
- `notifications.ifcSaveWorkerFailed` — Als de opslagworker sterft, niet op tijd antwoordt of onleesbaar antwoordt bij Ctrl+S, Opslaan als of Exporteren → IFC met een gebouwmodel (#804 stap 5); er is niets geschreven.
  - nl: Het IFC-bestand is niet geschreven: het voorbereiden in de achtergrond is onderbroken. Je wijzigingen staan nog in de app. Probeer het opnieuw.
  - en: The IFC file was not written: preparing it in the background was interrupted. Your changes are still in the app. Please try again.
- `documents.stillSaving` — Zolang afsluiten, een document sluiten of een keuze van de sluitvraag op een lopende opslag wacht (#804 stap 3); geen knop, verdwijnt vanzelf.
  - nl: Wordt nog opgeslagen…
  - en: Still saving…

- `task:taskType.renameInProjectTitle` — Titel van de vraag bij hernoemen van een eigen werksoort die ook in het project staat (#804 keuze 7, #999).
  - nl: Naam ook in dit project wijzigen?
  - en: Rename it in this project too?
- `task:taskType.renameInProjectMessage`
  - nl: De werksoort „{{oldName}}” staat ook in dit project. Wil je die hier ook „{{newName}}” noemen?
  - en: The work category “{{oldName}}” is also used in this project. Do you want to call it “{{newName}}” here too?
- `task:taskType.renameInProjectYes` — Knop, verandert de naam in het project.
  - nl: Ook in dit project
  - en: Also in this project
- `task:taskType.renameInProjectNo` — Knop (ook Escape), het project houdt de oude naam.
  - nl: Alleen in mijn lijst
  - en: Only in my list
- `notifications.taskTypeRenameNameTaken` — Melding als een andere werksoort in het project de nieuwe naam al heeft.
  - nl: In dit project blijft de naam „{{oldName}}”: een andere werksoort in dit project heet al „{{takenName}}”.
  - en: In this project the name stays “{{oldName}}”: another work category in this project is already called “{{takenName}}”.
