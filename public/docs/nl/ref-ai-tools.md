# Opdrachten voor een MCP-client

Alles wat een MCP-client in Open Planner Studio kan doen, is een opdracht met een naam als `task.update` of `baseline.save`. Deze pagina noemt alle opdrachten per groep, met wat ze doen en wat ze weigeren. Hoe je de koppeling aanzet, staat in [Een MCP-client koppelen](docs://howto-ai-assistent-koppelen).

## Hoe een MCP-client de opdrachten bereikt

De MCP-client ziet twee tools. `planner_command_search` zoekt de opdrachten. Zonder `search` geeft hij alleen hun namen (`names`), zodat de lijst het geheugen van de MCP-client niet vult. Met `search` geeft hij de opdrachten die passen, de beste eerst: per opdracht wat hij doet, zijn parameters, of hij de open app nodig heeft (`needsApp`) en of hij iets wijzigt (`changes`). Niet elk woord hoeft te kloppen: `tasks` vindt `task`, `postpone` vindt ook `move`, en elke opdracht heeft Engelse zoekwoorden, zoals `holiday` bij `calendar.update`. Hij geeft hoogstens `max` opdrachten, standaard 20; vallen er een paar weg, dan zegt `total` hoeveel er overeenkwamen. Past er niets, dan noemt `groups` de groepen van opdrachten. `planner_command_run` voert in één aanroep 1 tot 500 opdrachten uit, in de gegeven volgorde.

Voordat er iets draait, controleert de app elke opdracht in de aanroep. Een onbekende opdrachtnaam wordt geweigerd met de namen die er het dichtst bij liggen. Een onbekende of verkeerde parameter wordt geweigerd met de plek waar het misging en de parameters die de opdracht wel neemt, soms met een hint, bijvoorbeeld dat de WBS-code wordt afgeleid. Dan is er niets uitgevoerd.

Een aanroep wordt als één geheel uitgevoerd: helemaal, of niet. Mislukt een opdracht, dan draait de app terug wat de opdrachten ervoor veranderden, en krijgt de MCP-client een fout die de opdracht noemt en zegt waarom hij mislukte. Alles wat één aanroep in een document verandert, is één stap in *Ongedaan*: jij of de MCP-client draait het in één keer terug. Een tijdelijke naam (`tmp-…`) die een opdracht aanmaakt, bijvoorbeeld voor een nieuwe taak of resource, kunnen de opdrachten erna in dezelfde aanroep gebruiken. Lukt het, dan heeft het antwoord `results`: per opdracht een resultaat, met zijn gegevens.

Sommige opdrachten kunnen niet terug: opslaan, exporteren, een rapport schrijven en de bibliotheek wijzigen. In een aanroep komen die na elke opdracht die wel terug kan; anders draait er niets. Ze draaien een voor een als de rest gelukt is. Mislukt er een, dan blijft wat ervoor kwam uitgevoerd, en de fout zegt dat. Een opdracht die verandert welk document of welke stap van *Ongedaan* actueel is (van tab wisselen, een document openen of sluiten, `edit.undo`, `edit.redo`, `schedule.undoShift`) kan niet in een aanroep met andere opdrachten: stuur hem los.

## Hoe je deze lijst leest

**Lezen** betekent: de opdracht wijzigt niets. Dat werkt ook tijdens *Pauzeren* en *Alleen lezen*, en terwijl je een dialoog open hebt. Een leesopdracht geeft altijd actuele datums: is de planning verouderd, dan rekent hij eerst door, ook tijdens *Pauzeren* en *Alleen lezen*: die houden wijzigingen tegen, niet het doorrekenen bij het lezen. Dat doorrekenen geeft geen stap onder *Ongedaan* en zet het project niet op gewijzigd, want het raakt alleen berekende velden. Zit jij midden in een bewerking (een balk slepen, typen in een veld), dan rekent hij niet door; de MCP-client krijgt dan de datums van vóór jouw bewerking met een melding dat ze verouderd zijn. Staat het project in de weergave *Datums zoals opgeslagen*, dan rekent hij niet door; de MCP-client krijgt dan de opgeslagen datums met een melding dat ze niet zijn doorgerekend.

**Wijzigen** betekent: de opdracht verandert je project, de open documenten of je bewaarde sjablonen en layouts. Hij wordt geweigerd tijdens *Pauzeren* en *Alleen lezen*. Dat geldt ook voor de opdrachten zonder label hieronder (`edit.undo`, `edit.redo`, de bestandsopdrachten en de documentopdrachten, behalve `document.list`). Een dialoog die jij open hebt, houdt hem niet tegen: de MCP-client kan doorwerken terwijl jij een dialoog invult, en *OK* in de kalender-, filter- of layoutdialoog bewaart alleen wat jij daar hebt veranderd. Een paar opdrachten wachten wel op een dialoog; zie onder *Wanneer een opdracht wordt geweigerd*. Elke wijziging van projectdata is een stap in je ongedaan-maakgeschiedenis; een aanroep met meerdere opdrachten is één stap. Bewaarde sjablonen en layouts vallen buiten *Ongedaan*. Verandert er projectdata, dan rekent de app de planning daarna zelf door; jij hoeft niet op *Bereken* te drukken. Dat geldt ook in de weergave *Datums zoals opgeslagen*. Vóór de eerste wijziging per document schrijft de app een backup, als *Auto-backup* aan staat.

**Bulk** betekent: één opdracht kan meerdere items bevatten. Wordt één item geweigerd, dan verandert de hele opdracht niets. Dat geldt voor een parameter die niet klopt met de beschrijving (een onbekend veld, een verkeerd type, een waarde buiten de toegestane waarden, een lege lijst) en voor een item dat de planning niet toelaat, bijvoorbeeld een relatie die een kringverwijzing zou maken. Het antwoord noemt elk geweigerd item met de reden. Een item dat al zo is, zoals een relatie die al met dezelfde lag bestaat, wordt niet geweigerd: het verandert niets.

## Lezen: planning

- `project.get` (lezen) — projectgegevens en kengetallen: aantal taken, relaties, resources en mijlpalen, de statusdatum, het projecteinde en de projectduur, of de planning verouderd is, het rekenprofiel en een samenvatting van de kalenders. Heeft het project externe relaties, dan ook hun aantal en per bronproject hoeveel koppelingen er zijn en hoeveel hun brontaak missen. Een goede eerste opdracht.
- `document.inspect` (lezen) — de hele WBS-boom in één antwoord: per taak id, WBS, naam, duur, vroege datums, voortgang, kritiek, en de uitgaande relaties met hun relatie-id.
- `task.list` (lezen) — taken met filters (kritiek, status, datumvenster, taken zonder relaties, taken met of zonder externe relaties) en paginering. Een externe relatie telt als relatie, ook als ze op de fase erboven ligt.
- `task.get` (lezen) — één taak in detail: datums, speling, voortgang, constraints, deadline, kalender, toewijzingen, voorgangers en opvolgers, onderbrekingen, en de externe relaties: de eigen koppelingen en die van de fase erboven, met het anker en de bron. Bij een IFC-bestand met een gebouwmodel ook de gekoppelde bouwdelen, zoals in het paneel *Eigenschappen*: hoeveel, hoeveel daarvan niet in het bestand staan, en per koppeling invoer of uitvoer met de GlobalId.
- `structure.list` (lezen) — de activiteitscodes met hun waarden, en de eigen velden van het project.
- `schedule.criticalPath` (lezen) — de kritieke taken met hun totale speling, en de relaties die het pad bepalen. Desgewenst per pagina (`limit`, `offset`).
- `resource.list` (lezen) — resources met capaciteit, tarief, kalender, ploeg, beschikbaarheid en een samenvatting van hun toewijzingen. Komt een resource uit een bibliotheek, dan staat erbij welke velden vastliggen.
- `resource.histogram` (lezen) — belasting tegenover capaciteit per resource, per dag, week of maand (standaard week). Zonder venster en zonder resources geeft hij een samenvatting per resource; met een venster of resources de volledige reeksen en de taken die een overbezetting veroorzaken.
- `calendar.list` (lezen) — alle kalenders met hun volledige definitie en door hoeveel taken en resources ze gebruikt worden.

## Lezen: baselines en afwijking

- `baseline.list` (lezen) — de opgeslagen baselines en welke actief is.
- `baseline.compare` (lezen) — het huidige plan tegenover de actieve baseline: alleen de afwijkende taken en het verschil in projecteinde, in werkdagen met één decimaal (werktijd op de huidige projectkalender). Desgewenst per pagina (`limit`, `offset`). Zonder actieve baseline weigert hij.
- `schedule.analyzeDelay` (lezen) — vertragingsanalyse tegen de actieve baseline: het verschil in oplevering en de kritieke taken die verschoven zijn. Desgewenst per pagina (`limit`, `offset`). Zonder actieve baseline weigert hij.

## Taken en structuur

- `task.add` (wijzigen) — taken aanmaken, ook een geneste WBS in één opdracht. Elke taak krijgt een eigen tijdelijke naam (`tmp-…`) zodat een kind naar zijn ouder kan verwijzen, en latere opdrachten in dezelfde aanroep er ook naar kunnen verwijzen. Zonder duur krijgt een taak 5 werkdagen, of 5 uur als nieuwe taken in het project in uren staan. Dat geldt voor elk duurtype. Een mijlpaal heeft duur 0. Een taak kan dezelfde velden krijgen als bij `task.update`, dus ook een startdatum; die wordt een constraint *Niet eerder beginnen dan*. Alle taken van één opdracht slagen samen of falen samen. Is een nieuwe taak de eerste subtaak van een taak, dan wordt die taak een fase en gaan haar resourcetoewijzingen naar de eerste van haar nieuwe subtaken die geen mijlpaal is en zelf geen subtaken heeft; is er zo'n subtaak niet, dan wordt de opdracht geweigerd. Met `phaseAssignments: "remove"` vervallen ze. Relaties blijven zoals ze zijn.
- `task.update` (wijzigen, bulk) — velden van bestaande taken wijzigen: naam, omschrijving, duur met eenheid (dagen of uren), duurtype, werksoort, mijlpaal, verplicht, prioriteit, constraint, deadline, verwacht einde, kalender en taaktype, en ook startdatum, WBS-code (alleen zolang automatisch nummeren uit staat), hamertaak, tweede constraint en notities. Een hamertaak die een mijlpaal wordt, is daarna geen hamertaak meer. `durationUnit` zonder duur zet de taak om naar dagen of uren en houdt haar lengte. De werksoort kan met `null` gewist worden of een kleur krijgen. Daarnaast een voortgangspad: percentage voltooid, werkelijke start en werkelijk einde. Elke andere sleutel wordt geweigerd met een reden. Voortgang vraagt een statusdatum van het project: heeft het project er geen, dan geeft de MCP-client de datum die jij noemt mee in `progress.statusDate`, en het project krijgt die. Een duur en voortgang in één item worden samen verwerkt, zoals in het taakvenster. Heeft een taak zonder werkelijke start een geplande start na de statusdatum, dan moet de MCP-client `actualStart` meegeven.
- `task.delete` (wijzigen, bulk) — taken verwijderen, inclusief hun hele subboom, relaties en toewijzingen. Het antwoord noemt precies wat er is meegegaan. Een MCP-client noemt altijd de taken; zonder namen verwijdert de opdracht de taken die jij hebt geselecteerd, zoals de Delete-toets doet.
- `task.move` (wijzigen) — een taak onder een andere ouder zetten, met een positie. Een kringverwijzing of een taak onder zichzelf zetten wordt geweigerd. Krijgt een taak door de verplaatsing haar eerste subtaak, dan wordt die taak een fase en gaan haar resourcetoewijzingen naar de verplaatste taak; is die een mijlpaal of heeft die zelf subtaken, dan wordt de verplaatsing geweigerd. Met `phaseAssignments: "remove"` vervallen ze. Relaties blijven zoals ze zijn.
- `task.indent` en `task.outdent` (wijzigen) — taken laten inspringen onder de taak erboven, of een niveau omhoog zetten. Geweigerd zolang de takenlijst gefilterd, gegroepeerd of gesorteerd is.
- `task.setInterruptions` (wijzigen) — de onderbrekingen van één taak zetten: na hoeveel werkdagen (of werkuren) werk, en hoeveel werkdagen (of werkuren) pauze. Een deel van een dag of uur mag, zolang het op een hele minuut uitkomt. Een lege lijst heft alle onderbrekingen op. Zie [Een taak splitsen](docs://howto-taak-splitsen).
- `task.setCodes` (wijzigen, bulk) — taken een waarde van een activiteitscode of een eigen veld geven, of die wissen, zoals het taakvenster dat doet. De waarde moet bij het soort veld passen.
- `progress.import` (wijzigen) — percentage gereed en werkelijke data overnemen uit een voortgangsblad, zoals *Voortgang bijwerken uit een blad* doet: een `.xlsx`-bestand in de mappen waaruit je mag openen, of de rijen als tekst. Rijen worden gekoppeld op taak-id of WBS-code; waar zowel het blad als de planning sinds de export veranderde, zeg je wat wint. `dryRun` toont eerst het plan per rij.
- `weekly.import` (wijzigen) — de planning bijwerken uit een weeklijst, zoals *Planning bijwerken uit een weeklijst* doet: een `.xlsx`- of `.csv`-bestand in de mappen waaruit je mag openen, of de koppen en rijen als tekst. Een sleutelkolom koppelt taken op WBS-code of een tekstveld; nieuwe rijen worden taken, gewijzigde data en teksten werken taken bij, en een kop zonder veld kan een nieuw tekstveld vullen. `dryRun` toont eerst de wijzigingen; `take` kiest welke je overneemt.
- `structure.edit` (wijzigen) — activiteitscodes, hun waarden en eigen velden maken, hernoemen en verwijderen, en de volgorde van de waarden wijzigen, zoals het venster *Codes & velden* dat doet. Een code of veld verwijderen wist die ook bij elke taak en uit groeperen en sorteren. Eén geweigerde actie verandert niets.

## Relaties

- `dependency.add` (wijzigen, bulk) — relaties leggen met type (`FS`, `SS`, `FF`, `SF` of de lange vorm) en lag: in dagen (`+2d`), uren (`+4h`), een percentage van de duur van de voorganger (`+50%`) of verstreken tijd (`+2ed`, `+4eh`). `0` is geen lag.
- `dependency.update` (wijzigen, bulk) — type, lag, voorganger of opvolger van een bestaande relatie wijzigen, op het relatie-id. Dat is één stap, in plaats van verwijderen en opnieuw leggen.
- `dependency.delete` (wijzigen, bulk) — relaties verwijderen op relatie-id.
- `externalLink.findDependents` — in je mappen zoeken naar projecten met externe relaties naar dit project, zoals *Afhankelijke projecten zoeken* in de app. Heeft de open app nodig.
- `externalLink.refresh` (wijzigen) — de ankers van de externe relaties verversen uit hun bronbestanden, zoals *Alle externe relaties vernieuwen* in de app. De opdracht leest elk bronbestand één keer, zonder het als document te openen, en zet alle nieuwe ankers in één stap. Alleen bronnen in de mappen waaruit een MCP-client mag openen (zie `app.folders`). Een koppeling zonder pad wordt alleen ververst als hetzelfde bronproject via een andere koppeling gelezen wordt. Met `linkId` leest ze alleen de bron van die ene relatie. Het antwoord noemt per bronbestand of het gelezen is, en welke ankers veranderd zijn. Zie [Externe relaties naar een ander project](docs://howto-externe-relaties).
- `externalLink.edit` (wijzigen) — externe relaties toevoegen, wijzigen of verwijderen, zoals het venster *Externe (cross-project) koppeling* doet. Het anker komt uit een bronbestand in de mappen waaruit je mag openen, uit een andere planning van hetzelfde IFCX-bestand die in een tabblad open staat, of je geeft het zelf (`anchorDate`). Eén geweigerde actie wijzigt niets.
- `externalLink.updates` en `externalLink.settleUpdate` (wijzigen) — de gewijzigde bronnen die de app opmerkte, en *Accepteren* of *Later* op één ervan, zoals de meldingsbalk doet. Hebben de open app nodig.

## Project en kalenders

- `project.update` (wijzigen) — naam, omschrijving, auteur, opdrachtgever, startdatum, einddatum, statusdatum, voortgangsmodus en de projectstandaard voor het taaktype, en de rest van *Projectinstellingen*: contactgegevens en logo, contractweken, de eenheid van nieuwe taken, het IFC-schema en het rekenprofiel met de rekenopties. Een ander rekenprofiel kan datums in de hele planning verschuiven. De startdatum is het anker voor nieuwe taken. Zet de MCP-client hem later, dan schuiven alleen losse taken mee (zonder voorganger en zonder constraint met een ondergrens, zoals *Start niet eerder dan*) en meldt het antwoord hoeveel als `anchorsClamped`; de rest van de planning blijft staan, zie [Nieuw project en Projectinstellingen](docs://ref-projectinfo). De statusdatum is geen label maar de peildatum van de berekening: op een planning zonder voortgang schuift alles mee. Het is jouw peildatum: een MCP-client hoort hem alleen op jouw verzoek te zetten, en alleen als er echt voortgang te registreren is. De opdrachtbeschrijving en de skill *progress-update* zeggen dat ook. De app dwingt het niet af: de opdracht zet elke geldige statusdatum die de MCP-client stuurt. De einddatum is alleen metadata. Zet de MCP-client de projectstandaard op *Vast werk*, dan worden de taken die de standaard volgen een taak in uren: een taak van 5 werkdagen wordt 40 uur en de datums blijven gelijk. Het antwoord noemt die taken in `hourMeasureTaskIds`.
- `project.move` (wijzigen) — de hele bestaande planning naar een nieuwe startdatum verschuiven. De kalenders schuiven niet mee, dus het einde kan met een ander aantal dagen verspringen dan de start. Baselines blijven staan, tenzij de MCP-client ze uitdrukkelijk mee laat schuiven. Zie [Project verplaatsen](docs://howto-project-verplaatsen).
- `project.renumberWbs` (wijzigen) — elke taak een nieuwe WBS-code geven in de volgorde van de structuur. `project.wbsAutoNumber` (wijzigen) zet automatisch WBS-nummeren aan of uit.
- `project.renameTaskType` (wijzigen) — een eigen werksoort van het project hernoemen; elke taak met die werksoort toont de nieuwe naam. Een naam die een andere werksoort al heeft, wordt geweigerd.
- `taskType.list` (lezen) noemt je eigen werksoorten, die de app voor elk project bewaart, en die van het open project. `taskType.add`, `taskType.rename` en `taskType.remove` (wijzigen) voegen een eigen werksoort toe, hernoemen hem of halen hem weg. Een hernoemde werksoort verandert ook in het open project als geen taak daar hem heeft, tenzij een andere werksoort daar die naam al heeft: dan houdt het project de oude naam; hebben taken hem wel, dan vraagt de MCP-client het je eerst en gebruikt dan `project.renameTaskType`. Hebben de open app nodig.
- `schedule.calculate` — de planning nu doorrekenen, zoals *Bereken* (F5). Meestal niet nodig: na een wijziging rekent de app zelf door.
- `schedule.undoShift` — de verschuiving van datums door de laatste herberekening terugdraaien, zoals *Ongedaan maken* in de melding over verschoven taken. Kan alleen zolang er daarna niets is veranderd.
- `calendar.update` (wijzigen, bulk) — kalenders wijzigen of aanmaken: werkdagen, werkuren, pauze, uurbanden, feestdagen (genereren voor een land en regio of letterlijk opgeven) en werkende uitzonderingen. Genereren voor een bestaande kalender dekt het jaar vóór de projectstart tot en met het jaar na het latere van de ingevoerde en berekende projecteinddatum. Zonder bekende einddatum, en altijd bij het aanmaken van een kalender, loopt het bereik tot drie jaar na het startjaar. Welke kalender de projectkalender is, kan hij niet wijzigen.
- `calendar.replaceAll` (wijzigen) — alle kalenders in één keer vervangen, zoals *OK* in het kalendervenster doet: de volledige lijst, elke kalender heel. Een weggelaten kalender wordt verwijderd; zijn taken en resources volgen dan de projectkalender. Hij kiest ook de projectkalender.

## Resources en inzet

- `resource.edit` (wijzigen, bulk) — resources aanmaken, wijzigen of verwijderen: naam, type (arbeid, materieel, materiaal, onderaannemer, ploeg of kosten), omschrijving, maximale inzet, kosten per uur, eenheid, kalender, ploeg, kleur en beschikbaarheid in de tijd. Verwijderen met toewijzingen weigert hij totdat de MCP-client het uitdrukkelijk bevestigt. Bij een resource uit een bibliotheek zijn naam, type, omschrijving, uurtarief en eenheid vast; wijzig ze in de bibliotheek met `library.editResources`, of koppel de resource eerst los met `library.unlink`.
- `assignment.edit` (wijzigen, bulk) — toewijzingen toevoegen, wijzigen, verplaatsen of verwijderen: inzet per werkdag, curve, resterend werk en het werk per dag (`contour`, in fasen, zoals in het venster *Urenverdeling in fasen*), of bij een kostenresource alleen een vast bedrag (`costAmount`). Alleen op een bladtaak (op een mijlpaal alleen een kostenresource), en dezelfde resource maar één keer per taak. Wat een inzetwijziging met de duur doet, hangt af van het taaktype van de taak, zoals in [Taaktype kiezen](docs://howto-werkregel-kiezen).
- `resource.level` (wijzigen) — overbezetting nivelleren. Standaard binnen de speling, zodat de einddatum blijft staan; met `constrainToFloat: false` mag het einde opschuiven. Met een proefrun krijgt de MCP-client eerst een voorbeeld zonder iets te wijzigen. Materiaal slaat hij over. Zie [Overbezetting oplossen](docs://howto-overbezetting-oplossen).
- `resource.clearLeveling` (wijzigen) — alle nivelleervertragingen wissen.

## Resourcebibliotheek

De resourcebibliotheek geldt voor al je projecten. Deze opdrachten hebben de open app nodig. Een wijziging van de bibliotheek zelf valt buiten *Ongedaan*: vóór de eerste bibliotheekwijziging per sessie schrijft de app een backup van de hele bibliotheek, als *Auto-backup* aan staat.

- `library.list` (lezen) — de bedrijven van de bibliotheek; met een bedrijf zijn huisstijl, resources en kalenders.
- `library.editCompanies` (wijzigen) — bedrijven aanmaken, kopiëren, hernoemen of verwijderen, het standaardbedrijf kiezen en de contactgegevens en het logo zetten. De bibliotheek houdt minstens één bedrijf.
- `library.editResources` (wijzigen, bulk) — resources van een bedrijf aanmaken, wijzigen of verwijderen, met dezelfde velden als `resource.edit`. Een wijziging komt in elk open project dat aan dat bedrijf gekoppeld is.
- `library.editCalendars` (wijzigen, bulk) — kalenders van een bedrijf aanmaken, wijzigen of verwijderen, elke kalender heel.
- `library.link` (wijzigen) — het project aan een bedrijf koppelen of ontkoppelen. Het antwoord noemt de resources en kalenders die nog niet aan de bibliotheek vastzitten, met een voorstel op naam.
- `library.connect` (wijzigen) — projectresources of -kalenders aan items van de bibliotheek koppelen; ze nemen de waarden van de bibliotheek over.
- `library.unlink` (wijzigen) — resources van de bibliotheek loskoppelen; ze blijven als eigen resources in het project.
- `library.useInProject` (wijzigen) — resources en kalenders uit de bibliotheek aan het project toevoegen.
- `library.share` (wijzigen) — een projectresource of -kalender in de bibliotheek van het gekoppelde bedrijf zetten.
- `library.resolve` (wijzigen) — een resource of kalender die van de bibliotheek afwijkt rechtzetten: de waarden van de bibliotheek nemen, of de waarden van het project in de bibliotheek zetten.
- `library.export` — een bedrijf uit de bibliotheek naar een IFCX-bestand schrijven. Een MCP-client schrijft alleen een nieuw bestand, in de map *Opslaan in*.
- `library.import` (wijzigen) — een bibliotheekbestand lezen, uit de mappen *Openen uit* en *Opslaan in*: als nieuw bedrijf, of in plaats van de resources en kalenders van een bedrijf.

## Baselines beheren

- `baseline.save` (wijzigen) — de huidige planning als baseline opslaan en meteen actief maken. Verouderde datums rekent hij eerst door.
- `baseline.activate` (wijzigen) — een baseline actief maken, of geen enkele.
- `baseline.rename` (wijzigen) — een baseline hernoemen.
- `baseline.delete` (wijzigen) — één baseline verwijderen. Was het de actieve, dan wordt de laatst overgebleven baseline actief, of geen als er niets overblijft.

## Ongedaan maken

- `edit.undo` en `edit.redo` — één stap ongedaan maken of opnieuw doen in het actieve document. De geschiedenis is dezelfde als die van jou. Het antwoord zegt of er echt iets is teruggedraaid.

## Documenten en bestanden

- `document.list` (lezen) — alle geopende documenten met titel, of ze actief en gewijzigd zijn, het aantal taken, de projectstart en het berekende einde.
- `file.new` — een nieuw, leeg document in een eigen tabblad, zonder het venster *Nieuw project*.
- `project.new` — een nieuw project in een eigen tabblad, zoals het venster *Nieuw project* het maakt: gegevens, een kalender met feestdagen en werktijden, startfasen en het rekenprofiel, eventueel gekoppeld aan een bedrijf uit de resourcebibliotheek.
- `document.addPlanning` — een nieuwe, lege planning toevoegen aan het IFCX-bestand van het actieve document. Die opent in een eigen tabblad en wordt in hetzelfde bestand opgeslagen. Dit heeft de open app nodig.
- `document.duplicate` — het actieve document kopiëren naar een nieuw tabblad, voor een wat-als of een tendervariant. Als variant, zoals *Variant maken*, kun je hem later als planning overnemen. De kopie is losgekoppeld en heeft geen bestandspad. De kopie staat als niet opgeslagen.
- `document.close` — een geopend document sluiten, zoals de sluitknop van het tabblad. Heeft het niet-opgeslagen wijzigingen, dan vraagt de app het jou eerst. Heeft de open app nodig.
- `document.switch` — een ander document actief maken. Ook de manier om na een wissel van tabblad door jou te bevestigen op welk document de MCP-client werkt.
- `document.useVariant` — de actieve variant als planning overnemen, zoals *Als hoofdplanning gebruiken*: eerst een back-up van de planning, dan de vervanging.
- `app.folders` (lezen) — de mappen waarin de MCP-client bestanden mag openen (`read`) en opslaan (`write`). Je kiest ze in *Instellingen › Geavanceerd › Toegang voor AI*; leeg betekent je map Documenten. Deze mappen beperken alleen de MCP-client, niet jou.
- `file.open` — een planningsbestand van schijf openen als document: `.ifc`, `.xml` (Primavera P6 of MS Project, herkend op inhoud), `.csv`, `.xer` en `.mpp` (MS Project 2010 tot en met 2021). Er wordt niets samengevoegd met het huidige plan. Het bestand opent in het actieve tabblad als dat leeg en ongewijzigd is, anders in een nieuw tabblad. Een CSV heeft geen kalender, dus datums kunnen verschuiven. Een MCP-client opent alleen uit de mappen *Openen uit* en *Opslaan in*. Na een CSV-, XML- of `.mpp`-import heeft het document geen opslagdoel; alleen een IFC neemt zijn pad over. Een IFC van een oudere versie van de app wordt bij het openen omgerekend naar rekenen in minuten, net als in de app. Krijgen taken daardoor een ander begin of einde, dan noemt het antwoord het aantal taken en de grootste verschuiving.
- `file.export` — het actieve document als IFC-bestand wegschrijven, in het IFC-schema van het project (standaard IFC 4.3 ADD2). Een MCP-client schrijft alleen in de map *Opslaan in*, en een bestaand bestand wordt alleen overschreven op uitdrukkelijk verzoek. Is het document geopend als een schema dat de app niet kan schrijven (zoals IFC2X3), dan weigert de opdracht om over dat eigen bestand te schrijven, ook via een hoofdlettervariant of link naar hetzelfde bestand. Kan de opdracht niet vaststellen dat een bestaand doel werkelijk een ander bestand is, dan weigert hij ook. Dit gebeurt onder meer op Windows, waar de bestandslaag geen bestands-ID levert. Kies dan een nieuwe bestandsnaam, of sla zelf in de app op en beantwoord de schemavraag. Het project blijft als niet opgeslagen staan: een export is geen *Opslaan*. De export verandert het opslagdoel en de open schemavraag van het document niet.
- `file.save` en `file.saveAs` — het actieve document opslaan, zoals *Opslaan* en *Opslaan als* in de app. Een MCP-client mag ze ook uitvoeren, maar alleen voor een bestand in de mappen waarin jij hem laat opslaan, en bij *Opslaan als* noemt hij altijd een bestand dat nog niet bestaat. Voor zijn eerste wijziging wordt een automatische back-up gemaakt, als die aan staat. Zonder app vraagt `file.saveAs` een `path` en schrijft het alleen een nieuw bestand, en een planning met een gebouwmodel of gegevens van een ander programma sla je alleen in de app op.
- `file.exportAs` — het actieve document in een ander formaat exporteren: de app vraagt jou waarheen. Bij IFC kan het ook de resourcebibliotheek van het gekoppelde bedrijf naar een tweede bestand schrijven, of het gebouwmodel weglaten. `file.openRecent` opent een bestand uit de lijst met recente bestanden, `file.openExample` een van de voorbeelden die bij de app horen. Deze hebben de open app nodig.
- `file.autoSave` — het actieve document na elke wijziging in zijn eigen bestand opslaan, of daarmee stoppen. Daarvoor is een bestand nodig waar de app zonder te vragen in mag schrijven. Een MCP-client mag het alleen aanzetten voor een bestand in de mappen waarin jij hem laat opslaan. `file.autoSaveByDefault` doet hetzelfde voor nieuwe documenten; die is voor jou, en een MCP-client die hem uitvoert, wordt geweigerd. Beide hebben de open app nodig.
- `site.projects` en `site.saveTasks` — op een site die records bijhoudt: de projecten daar, en de taken van de open planning met hun data in één ervan bewaren, zoals *Taken naar de site* doet. Hebben de open app nodig.
- `report.pdf` — een rapport van het actieve document als PDF schrijven. Zonder `report` is het het Gantt-rapport, met de instellingen die je het laatst in de Report Studio gebruikte. Met `report` is het een van de rapporten van het paneel *Rapportage*, met de opties die je daar het laatst koos: `milestones`, `variance`, `lookAhead`, `critical`, `progress`, `progressCurve`, `health`, `resourceLoading`, `resourceAssignments` of `wbsSummary`. Geef een `path` dat eindigt op `.pdf`, in de map *Opslaan in*; de opdracht schrijft alleen een nieuw bestand. `language` kiest de taal van de rapportteksten; zonder is het de taal van de app. Is de planning niet bijgewerkt, dan wordt eerst gerekend. Zonder app gebruikt het rapport de standaardinstellingen en Engels, en een rapport met tekens die de rapportletters niet hebben (zoals Chinees, Japans of Koreaans) wordt geweigerd: alleen de app zet die er als afbeelding in.
- `document.preview` (lezen) — één bladzijde van het Gantt-rapport als plaatje, met dezelfde instellingen als `report.pdf`. Zo ziet de MCP-client het resultaat zonder een bestand te schrijven. `page` kiest de bladzijde; het antwoord zegt in `pages` hoeveel er zijn. `language` kiest de taal van de rapportteksten.
- `app.screenshot` (lezen) — een plaatje van het venster van de app, zoals jij het ziet. Heeft de open app nodig.

## Werken met de selectie

Deze opdrachten werken op de taken die jij hebt geselecteerd, zoals de knoppen en het rechtsklikmenu. Ze nemen geen taak-id's: de MCP-client selecteert eerst met `edit.select`, of wijzigt taken op id met `task.update`. Ze hebben de open app nodig.

- `edit.select`, `edit.selectAll` en `edit.deselect` — taken selecteren, alle taken, of niets. `edit.deselect` stopt ook het tekenen van relaties, het splitsen en het traceren, en sluit de taakdialoog en het projectoverzicht, zoals Escape.
- `edit.copy` en `edit.paste` (wijzigen) — de geselecteerde taken kopiëren met de relaties tussen hen, en ze onder de selectie plakken.
- `task.insert` (wijzigen) — een taak of mijlpaal toevoegen waar je werkt: bij, boven of onder de selectie, als subtaak van de eerste geselecteerde taak, onderaan, of op een datum. De nieuwe taak wordt geselecteerd en het naamveld krijgt de focus.
- `task.setScheduling`, `task.setDurationUnit`, `task.setMilestone`, `task.setPriority` en `task.setCalendar` (wijzigen) — de planningsmodus (handmatig of automatisch), de duureenheid, wel of geen mijlpaal, de nivelleerprioriteit of de kalender van de geselecteerde taken zetten.
- `task.setProgress` (wijzigen) — het percentage gereed zetten. Op een samenvattingstaak zet hij de subtaken. Heeft een taak een werkelijke start nodig, dan vraagt de app het jou.
- `task.dissolve` (wijzigen) — de geselecteerde samenvattingstaken opheffen: hun subtaken gaan naar de bovenliggende taak.
- `task.reorder` (wijzigen) — de ene geselecteerde taak één plaats omhoog of omlaag zetten tussen zijn zustertaken.
- `task.removeInterruption` (wijzigen) — één onderbreking van de ene geselecteerde taak weghalen, of allemaal.
- `resource.assign` (wijzigen) — een resource toewijzen aan de ene geselecteerde taak, die geen subtaken heeft.
- `dependency.chain` (wijzigen) — de geselecteerde taken einde-begin aan elkaar koppelen, in de volgorde waarin je ze selecteerde. `dependency.pick` opent het paneel *Eigenschappen* bij de voorgangers of opvolgers, zodat jij ze kiest.
- `template.insert`, `template.save` en `template.delete` (wijzigen) — een WBS-sjabloon invoegen als subtaken van de eerste geselecteerde taak (of op het hoogste niveau als er niets geselecteerd is), de eerste geselecteerde taak met zijn subtaken als sjabloon bewaren, of een sjabloon verwijderen.

## Weergave

- `view.zoom` — de Gantt-grafiek één stap in- of uitzoomen, terug naar de standaard, of zo dat het hele project past. Terug naar de standaard met `toStart` scrolt ook terug naar het begin van de grafiek en de bovenkant van de lijst. `view.timeScale` kiest de tijdschaal en `view.goToToday` scrolt naar de statusdatum of vandaag.
- `view.panel` — een paneel tonen of verbergen, zoals *Eigenschappen*, het resourcehistogram, de planningswaarschuwingen, de kolommen, de minikaart of het activiteitenpaneel. `view.histogramResource` kiest van wie het histogram de belasting toont.
- `view.overlay` — tonen of verbergen wat over de balken staat: de baseline, de voortgangslijn, de statusdatumlijn, speling, relaties en datums. `view.compareBaseline` toont één baseline als vergelijking, en `view.barColors` kiest hoe de balken gekleurd zijn.
- `view.mode` — de presentatiemodus, de gesplitste weergave, relaties tekenen of taken splitsen aan- of uitzetten. `view.trace` licht de voorgangers, opvolgers of beide van de geselecteerde taak uit.
- `view.sort`, `view.group`, `view.filter` en `view.clearFilter` — de takenlijst sorteren, groeperen of filteren op velden, zoals het filtervenster dat doet, of alle taken weer tonen. `view.collapse` en `view.expand` klappen samenvattingstaken of groepen in of uit.
- `column.list` noemt de kolommen die een takenlijst toont en de kolommen die erbij kunnen. `column.add`, `column.remove`, `column.move`, `column.pin` en `column.width` tonen, verbergen, verplaatsen, vastzetten of verbreden een kolom, en `column.reset` zet de standaardkolommen terug. `surface` kiest de lijst naast de Gantt of de tabelweergave.
- `layout.list` (lezen) en `layout.apply` sommen de opgeslagen layouts op en passen er één toe; `layout.apply` kan ook instellingen één keer toepassen zonder ze op te slaan. `layout.save` (wijzigen) bewaart een nieuwe layout of een opgeslagen filter, of vervangt een opgeslagen layout. `layout.duplicate` en `layout.delete` (wijzigen) kopiëren of verwijderen er één.
- `view.tab` opent een tabblad van het lint of een pagina van het menu *Bestand*, en `view.compactRibbon` maakt het lint compact.

Zonder `on` of `open` gaat een schakelaar naar de andere stand. De opdrachten zonder label veranderen alleen wat je ziet, niet je project: ze werken ook tijdens *Pauzeren* en *Alleen lezen*, en terwijl er een dialoog openstaat. Ze hebben de open app nodig.

## Dialogen en het venster

- `view.dialog` — een dialoog voor jou openen of sluiten, zoals de taakdialoog, *Projectinstellingen*, *App-instellingen*, een kalender, nivelleren, de baselines, het filter of de sneltoetsen. Wat je daarin invult, blijft van jou: de MCP-client vult geen dialogen in, en terwijl jij er een open hebt, kan hij geen dialoog openen of sluiten.
- `window.minimize`, `window.maximize` en `window.close` — het venster van de app bedienen. Sluiten vraagt eerst naar niet-opgeslagen werk.

De opdrachten van het tabblad *MCP* (*Pauzeren*, *Alleen lezen*, *Auto-backup*, de backups en *Toegang voor AI*) zijn alleen voor jou. De MCP-client ziet ze niet en kan ze niet uitvoeren.

## Gids en bronherkomst

- `guide.get` (lezen) — de Engelse gids voor MCP-clients (planningsprincipes, met bij elk principe de opdrachten) en de twee skills *goed-plannen* (een planning opzetten) en *progress-update* (de voortgang bijwerken). Kies met `part`: `guide` (standaard), `goed-plannen` (de gids en die skill, om te installeren), `progress-update` (die skill, om te lezen) of `skill` (beide skills, om te installeren). Om te installeren geeft hij ook per skill de plek waar hij hoort en het downloadadres. Raakt de planning niet aan.
- `xer.inspect` (lezen) — de bewaarde bronsemantiek van een geopend Primavera P6-bestand (`.xer`) inzien: wat het bestand bevatte, met tellingen van de import en diagnostiek. Standaard blijven vrije tekstvelden uit het bestand onzichtbaar; de MCP-client moet daar uitdrukkelijk om vragen. Ook resourcenamen blijven standaard verborgen, omdat een P6-resource meestal een persoon is; de resourcecodes blijven wel zichtbaar. De MCP-client moet je eerst om toestemming vragen voordat hij de namen opvraagt, want die gaan dan naar de AI-aanbieder.

## Wanneer een opdracht wordt geweigerd

De MCP-client krijgt dan een antwoord met een foutcode en een uitleg.

- `PAUSED` — *Pauzeren* staat aan.
- `READ_ONLY` — *Alleen lezen* staat aan.
- `DIALOG_OPEN` — de opdracht wacht op iets wat jij open hebt. Dat gebeurt alleen in deze gevallen: de app sluit een document, sluit af of installeert een update (elke wijziging); er staat een dialoog open en de opdracht opent, wisselt of sluit een document (dat kun jij met een open dialoog ook niet), opent of sluit een dialoog, of is `edit.undo`, `edit.redo` of `schedule.undoShift` (jullie delen de ongedaan-maakgeschiedenis); de app slaat op en stelt je een vraag (de bestandsopdrachten en de andere opdrachten die schrijven); of de app stelt je een vraag over een taak, zoals de werkelijke start, en de opdracht zou er nog een kunnen stellen (`task.insert`, `template.insert`, `task.setProgress`). Lezen wacht nooit op een dialoog. Het antwoord zegt waarom en noemt wat openstaat met de interne naam, bijvoorbeeld `showTaskDialog`.
- `DOC_DRIFT` — jij wisselde van tabblad terwijl de MCP-client werkte. Hij moet met `document.switch` bevestigen op welk document hij werkt.
- `VALIDATION` — de opdracht of een parameter is onbekend, de parameters kloppen niet met de beschrijving, of de gevraagde wijziging mag niet. Het antwoord noemt bijna altijd het veld dat fout was, en vaak wat wel mag, zoals de geldige waarden.
- `NEEDS_APP` — de opdracht heeft de open app nodig, en de MCP-client werkt met `planner-cli` zonder venster.
- `NOT_FOUND` — een id of document bestaat niet.
- `CYCLE` — de wijziging zou een kringverwijzing maken. Die opdracht wijzigt niets.
- `SCOPE` — het bestandspad ligt buiten de mappen die de MCP-client mag gebruiken. `app.folders` noemt ze.
- `NOT_ALLOWED` — je hebt *AI mag deze app gebruiken* uitgezet, of de OpenAEC-launcher laat AI de app niet gebruiken. Elke opdracht wordt geweigerd, ook zonder de app. Alleen jij kunt dat veranderen.
- `BACKUP_FAILED` — de backup vóór de wijziging mislukte; de wijziging is niet uitgevoerd.
- `INTERNAL` — een onverwachte fout bij het uitvoeren van een opdracht, bijvoorbeeld een bestandsbewerking die mislukte. Het antwoord geeft de oorspronkelijke foutmelding.
- `STALE_PRECONDITION` — staat in het contract van de opdrachten, maar geen van de huidige opdrachten geeft deze code terug.

De app voert de opdrachten van een MCP-client strikt één voor één uit.

## Wat de MCP-client niet kan instellen

Per taak kan de MCP-client de kleur en een nivelleervertraging met de hand niet zetten. Zolang de automatische WBS-nummering aan staat, berekent de app de WBS-code zelf. Instellingen, thema, taal, extensies en updates zijn niet bereikbaar, behalve het compacte lint. Ook de rapportinstellingen zijn niet bereikbaar: met de app gebruikt `report.pdf` de instellingen die je het laatst koos; `planner-cli` zonder venster gebruikt de standaardinstellingen.

## Wat de app bewaart

- **Het activiteitenpaneel** bewaart de laatste 500 aanroepen, alleen zolang de app open is. Argumenten en antwoorden worden na 20 kB per veld afgekapt. *Wissen* leegt de lijst.
- **De backups** vind je via *Backup-map openen* in de map `ai-backups` van de app. De naam van een nieuwe backup begint met de projectnaam en het tijdstip. De naam eindigt op `.ops-<hash>.ifc` of `.ops-<hash>.ifcx`. De backups van de resourcebibliotheek staan in de map `library` en eindigen op `.ops-<hash>.json`. De hash laat de app bij het opruimen controleren of het bestand compleet en ongewijzigd is. Een IFCX-backup bewaart de verwijzing naar het model en de koppelingen naar bouwdelen. Bewaar het model zelf ook. Zet de backup ernaast om de koppelingen bij het openen te controleren. Een opgeslagen projectbestand heeft over alle sessies heen één map. Een document dat je nooit hebt opgeslagen krijgt per sessie een eigen map. Elke keer dat je de app start, maakt die een backup vóór de eerste wijziging per document. Je kunt extra backups maken met *Nu backup maken*.
- **Het uitdunnen** gebeurt vanzelf, per map. Van de laatste 7 dagen blijven ze allemaal staan, tot 20 stuks; wat de lopende sessie maakte, blijft altijd staan. Daarna blijft er één per week over tot 30 dagen oud, één per maand tot een jaar, en daarna één per jaar. De backups van een document dat je nooit hebt opgeslagen verdwijnen na een jaar helemaal. Bestanden in de map die niet van de app zijn, raakt de app niet aan.

## Zie ook

- [Een MCP-client koppelen](docs://howto-ai-assistent-koppelen): verbinden met `planner-cli`, grenzen stellen, skill installeren.
- [App-instellingen](docs://ref-instellingen): de twee MCP-schakelaars.
- [Meldingen en waarschuwingen](docs://ref-meldingen): de MCP-bol in de statusbalk.
