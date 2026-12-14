# App-instellingen

Elke instelling van de app: wat ze doet, wat de beginwaarde is, wat er verandert en waar je haar vindt. Voor de rekenopties van een project (rekenprofiel, kritiek-definitie) zie [Rekenopties en conventies](docs://ref-rekenopties-en-conventies): die horen bij het projectbestand, niet bij de app.

## Waar vind je ze en hoe werken ze

Het instellingenpaneel staat op drie plekken, en overal is het hetzelfde paneel: het tandwiel bovenin het venster, *Instellingen › Project › App-instellingen* en *Bestand › App-instellingen*. Links staan de groepen *Uiterlijk*, *Notatie*, *Tijdlijn*, *Werkruimte*, *Planning*, *Huisstijl*, *Meldingen*, *Geavanceerd* en *Over de app*. Bij elke instelling hieronder opent de groepsnaam de instellingen op precies die instelling.

**Zoeken.** Typ in de zoekbalk bovenaan een deel van de naam, een woord uit de uitleg of een term uit MS Project of P6, zoals *Task Type*. Je ziet dan de passende instellingen uit alle groepen, per groep onder een kop. In het venster staat de cursor meteen in de zoekbalk. / of Ctrl+F zet hem er weer in, en Escape wist de zoekterm. Een instelling die nu niets doet, zoals *Schermverdeling* buiten de modus *Positie*, staat bij zoeken uitgegrijsd, met de reden eronder.

**Gewijzigd en terugzetten.** Wijkt een instelling af van haar beginwaarde, dan staat er een stip voor de naam en rechts een knop die de beginwaarde terugzet. De knop *Alleen gewijzigd* toont alleen die instellingen; het getal erachter is hun aantal. *Taal* telt niet mee: daarvoor is geen beginwaarde die voor iedereen geldt. Voor *Thema* is de beginwaarde *Donker*; draait Open Planner Studio ingebed in een website, dan het thema van die website.

**Plaatjes.** Bij een aantal instellingen staat elke keuze als plaatje met de naam eronder. Klik op een plaatje om die keuze te maken. Het plaatje laat zien wat er in de app verandert, bijvoorbeeld waar de documenttabbladen komen of hoe een balk rond een pauze wordt getekend.

Een wijziging werkt direct. Er is geen knop *Toepassen* en geen *Annuleren*.

**App-breed, niet per project.** Alle instellingen in dit artikel gelden voor al je projecten en horen bij dit apparaat. De app bewaart ze in de opslag van de app of van je browser, niet in het projectbestand. Iemand anders die je bestand opent, ziet dus zijn eigen instellingen. Een browser waarvan je de opslag wist, begint weer met de beginwaarden.


## Uiterlijk

**Thema** — het kleurenschema van de interface. Keuze uit *Donker*, *Licht* en *Hoog contrast*. Standaard: *Donker*. Effect: kleuren van de hele interface, ook de Gantt en het histogram. Waar: [Uiterlijk](settings://theme).

**Volg systeemthema** — laat het kleurenschema van je besturingssysteem kiezen. Standaard: uit. Effect: de app is *Licht* of *Donker*, naar wat je systeem heeft; de drie themakaarten staan dan uit. *Hoog contrast* volgt je systeem niet: dat kies je zelf. Zet je de schakelaar uit, dan blijft het thema staan dat op dat moment in beeld was. Waar: [Uiterlijk](settings://theme), onder *Thema*.

**Taal** — de taal van de interface. Standaard: de taal van je browser of systeem als de app die kent, anders Engels. Effect: alle teksten in de app; de talen staan gesorteerd op hun korte code. Arabisch en Perzisch spiegelen de interface van rechts naar links. De taal van de Help-artikelen stel je apart in, bij *Documentatietaal* in *Bestand › Help*. Waar: [Uiterlijk](settings://language).

**Lettertype** — het lettertype van de hele interface. Keuze uit *Standaard*, *Systeem*, *Met schreef* en *Monospace*. Standaard: *Standaard*. Effect: koppen en tekst in het venster, en de tekst in de Gantt en het histogram. Een webapp volgt het lettertype van je systeem niet vanzelf; daarom kies je het hier. Waar: [Uiterlijk](settings://fontFamily).

**Tekengrootte** — schaal van de interface. Keuze uit 90%, 100%, 110% en 125%. Standaard: 100%. Effect: tekst en indeling van het lint, de panelen en dialogen worden groter of kleiner, en de rijhoogte van de tabel en de Gantt schaalt mee. Boven 125% is er geen keuze, omdat de knoplabels in het lint dan over meerdere regels breken. Waar: [Uiterlijk](settings://fontScale).

## Notatie

**Datumnotatie** — hoe datums in de app staan. Keuze uit *dd-mm-jjjj*, *mm-dd-jjjj* en *jjjj-mm-dd*. Standaard: *dd-mm-jjjj*. Effect: datums in de tabel, de dialogen, de rapporten en de afdruk, en de volgorde van de drie vakjes in een datumveld. Bestanden en berekeningen veranderen niet: alleen de weergave. Waar: [Notatie](settings://dateNotation).

**Tijdnotatie** — hoe kloktijden in de app staan. Keuze uit *24 uur (13:00)* en *12 uur (1:00 PM)*. Standaard: *24 uur (13:00)*. Effect: de tijden in het kalendervenster, de datum met tijd van taken in uren (tabel, splitsingen, meldingen) en de tijdschaal *Uur* in de Gantt. In een tijdveld mag je beide vormen typen: *13:00*, *1300*, *13*, *1:00 PM* of *1 pm*. Middernacht als einde van de dag is *24:00* of *12:00 AM*. Bestanden en berekeningen veranderen niet: die blijven 24 uur. Waar: [Notatie](settings://timeNotation).

**Datumtekens** — of er een teken achter de datums in *Start* en *Einde* staat: `A` bij een werkelijke datum, `*` bij een datum met een constraint. Keuze uit *Automatisch*, *Altijd aan* en *Uit*. Standaard: *Automatisch*, dat is aan bij een project met het rekenprofiel *Primavera P6* en anders uit. Effect: de takenlijst, de tabel op het tabblad *Tabel* en de tabelrapporten (scherm en PDF, met de legenda als voetnoot). Alleen de weergave verandert: kopiëren, exporteren en het bestand houden alleen de datum. Uitleg per teken: [Datumtekens](docs://ref-tabelkolommen#datumtekens). Waar: [Notatie](settings://dateMarkers).

**Duurweergave** — in welke eenheid de duur van een taak staat. In het OPS-profiel staan de keuzes grijs, met de reden eronder: elke taak toont zijn eigen maat. Onder P6 en MSP is de keuze actief. Keuze uit *Automatisch (eigen eenheid per taak)*, *Altijd dagen* en *Altijd uren*. Standaard: *Automatisch (eigen eenheid per taak)*. Effect: de duur en de restduur in het taakraster, het paneel Eigenschappen, de balklabels van de Gantt, de tooltip, de afdruk en de rapporten, en de vertraging (lag) van relaties. Bij *Automatisch* toont een dagtaak dagen en een urentaak uren, en een berekende fase de *Standaardmaat voor nieuwe taken* van het project. Uitzondering: de WBS-samenvatting toont een fase altijd in werkdagen, ook in een project met de urenmaat. Bij *Altijd dagen* of *Altijd uren* staat alles in die ene eenheid: de app rekent om met de uren per dag van de taakkalender, bijvoorbeeld `2,25d` voor een taak van 18 uur bij 8 uur per dag, afgerond op twee decimalen. De stukken en onderbrekingen van een gesplitste taak volgen de keuze alleen bij een taak die in uren telt: bij *Altijd dagen* staan ze in dagen. Een taak die in dagen telt, toont zijn stukken en onderbrekingen altijd in werkdagen, in het paneel Eigenschappen en in de Gantt, ook bij *Altijd uren*, omdat elke werkdag één stap van de splitsing is, hoe lang hij ook duurt. Een waarde die je in een splitsveld typt, rondt af op het dichtstbijzijnde hele uur of de dichtstbijzijnde werkdag van de taak; een pauze groter dan nul blijft minstens één stap, en `0` haalt de pauze weg. Een vertraging rekent om met de uren per dag van de kalender die de reken-optie voor vertraging kiest, of met 24 uur bij kalendertijd. Alleen de weergave verandert; de taak en de relatie houden hun eigen eenheid. Laat je een getoonde vertraging ongewijzigd, of typ je dezelfde waarde anders, dan blijft de opgeslagen waarde staan. Een leeg veld of `0` zonder teken haalt de vertraging weg, ook als die als `+0d` of `-0d` staat. Kloktijden naast een datum blijven staan. Waar je per taak de eenheid ziet en kiest, staat bij *Gemengde dag/uur-planning toestaan*. Waar: [Notatie](settings://durationDisplay).

**Week begint op** — de eerste dag van de week. Keuze uit *Maandag* en *Zondag*. Standaard: *Maandag*. Effect: de weekindeling en weeknummers van de tijdschaal in de Gantt en in de rapporten (de Gantt-afdruk), de volgorde van de weekdagen in het venster *Kalenders*, en de eerste kolom en de weeknummers van de kalender bij een datumveld (zie [Een datum invoeren](docs://howto-datum-invoeren)). Waar: [Notatie](settings://weekStartDay).

## Tijdlijn

**Alleen werkbare dagen tonen** — comprimeert de tijd-as. Standaard: uit. Effect: weekenden en feestdagen uit de projectkalender worden overgeslagen, zodat een taak van 5 werkdagen precies 5 kolommen breed is. Uit toont de Gantt de niet-werkdagen van de projectkalender grijs, ook onder een taak met een eigen kalender; een feestdagblok van drie dagen of meer krijgt zijn naam, bijvoorbeeld *Bouwvak (Noord)*. Aan vallen die grijze dagen en namen weg. De sneltoetsen voor *Spring naar vandaag* en *Passend maken op project* tellen dan ook in werkdagen. Het rapport heeft een eigen vinkje met dezelfde naam, dat los van deze instelling staat. Waar: [Tijdlijn](settings://compressNonWorkdays).

**Kwartieren tonen bij ver inzoomen** — extra fijne tijdschaal. Standaard: uit. Effect: je kunt verder inzoomen en de uurschaal krijgt een extra kwartierrij. Een urenbalk slepen kan dan op kwartieren snappen in plaats van op hele uren. Waar: [Tijdlijn](settings://quarterHourZoom).

**Taakbalken bij onderbrekingen** — of een urentaak in blokken wordt getekend. Keuze uit *Nooit opsplitsen*, *Opsplitsen bij selectie* en *Altijd opsplitsen*. Standaard: *Opsplitsen bij selectie*. Effect: de balk van een urentaak wordt dan per werkblok getekend in plaats van als één doorlopend blok. *Opsplitsen bij selectie* doet dat alleen voor de geselecteerde taak. Het gaat alleen over urentaken; een echt gesplitste taak (met *Taak splitsen*) toont haar onderbreking los van deze instelling. Waar: [Tijdlijn](settings://barSplitMode).

**Scrollen en zoomen** — wat het scrollwiel boven de Gantt doet. Keuze uit *Positie*, *Toetsen* en *Zoom + slepen*. Standaard: *Zoom + slepen*. Effect: bij *Zoom + slepen* zoomt het wiel rond de cursor, scrolt Shift+wiel door de rijen, verschuif je de tijdlijn door de achtergrond te slepen en maakt Ctrl+slepen (Cmd op een Mac) een selectiekader. Bij *Positie* hangt de functie van het wiel af van waar je cursor staat; Ctrl+wiel zoomt altijd en Shift+wiel scrolt altijd horizontaal. Bij *Toetsen* kies je zelf welke toets wat doet. De keuze geldt ook voor de tweede tijdlijn van de split view. Waar: [Tijdlijn](settings://scrollMode).

**Schermverdeling** — waar de cursor staat voor welke functie. In de groep staat ze alleen bij de modus *Positie*; bij zoeken zie je haar uitgegrijsd. Keuze uit *Links/rechts*, *Boven/onder* en *Rechtsboven-hoek*. Standaard: *Links/rechts*. Effect: bij *Links/rechts* scrolt het wiel verticaal boven de linker helft en horizontaal boven de rechter helft. Bij *Boven/onder* scrolt het wiel horizontaal boven de bovenste 30% (bij de tijdschaal) en verticaal daaronder. Bij *Rechtsboven-hoek* scrolt het wiel horizontaal in het rechterbovenkwadrant en verticaal in de rest. Waar: [Tijdlijn](settings://positionDivision).

**Muiswiel per toets** — welke toets bij welke wielfunctie hoort. In de groep staat ze alleen bij de modus *Toetsen*; bij zoeken zie je haar uitgegrijsd. Per functie kies je uit *Scrollen*, *Ctrl + scrollen* of *Shift + scrollen*. Standaard: *Verticaal* is *Scrollen*, *Zoomen* is *Ctrl + scrollen* en *Horizontaal* is *Shift + scrollen*. Effect: kies je een toets die al in gebruik is, dan wisselt hij met de functie die hem had. Waar: [Tijdlijn](settings://modifierMap).

## Werkruimte

**Documentwissel-stijl** — hoe je wisselt tussen geopende projecten. Keuze uit *Horizontale tabbladen*, *Verticale tabbladen* en *Pil*. Standaard: *Horizontale tabbladen*. Effect: bij *Horizontale tabbladen* staat een tabbalk onder het lint; bij *Verticale tabbladen* een projectbalk links; bij *Pil* een kleine projectknop in de titelbalk. Waar: [Werkruimte](settings://documentChrome).

**Van tab wisselen met het muiswiel** — of het muiswiel boven het lint (tabbladen en knoppen) van tabblad wisselt. Standaard: aan. Effect: aan laat wiel omlaag naar het volgende tabblad gaan en wiel omhoog naar het vorige. Uit laat het wiel daar niets doen. Waar: [Werkruimte](settings://ribbonWheel). Zie [Lint per tabblad](docs://ref-lint).

**Kolommen automatisch aanpassen** — kolombreedtes van de taaktabel volgen hun inhoud. Standaard: uit. Effect: elke kolom past zijn breedte aan de waarden in die kolom aan, na het openen en na elke bevestigde bewerking. Een lange kolomkop wordt dan afgekapt. Sleep je zelf een kolom, dan houdt die jouw breedte tot je dubbelklikt op de kolomrand. Waar: [Werkruimte](settings://autoFitColumns). Zie [Tabelkolommen aanpassen](docs://howto-tabelkolommen-aanpassen).

**Automatisch opslaan standaard aanzetten** — zet automatisch opslaan aan voor projecten die je vanaf nu maakt of opent. De instelling staat eerst uit. Open tabbladen houden hun eigen keuze. Je vindt de instelling bij [Werkruimte](settings://autoSaveByDefault). Zie [Automatisch opslaan aanzetten](docs://howto-automatisch-opslaan).

## Planning

**Bouwmodus inschakelen** — bouwgerichte beginwaarden voor nieuwe projecten. Standaard: aan. Effect: aan geeft een nieuw project de kalender *Bouwkalender NL* met de Nederlandse feestdagen, laat je bij het genereren van feestdagen een bouwvak kiezen, biedt de fasesjablonen *Woningbouw* en *Utiliteitsbouw / renovatie* aan en geeft nieuwe taken de werksoort *Bouw*. Uit geeft de kalender *Standaardkalender* zonder feestdagen, alleen het sjabloon *Leeg* en de werksoort *Overig*. Een nieuwe taak onder een bovenliggende taak met een werksoort neemt eerst die werksoort over; *Bouw* of *Overig* geldt daarna. Bestaande taken en kalenders veranderen niet. Waar: [Planning](settings://constructionMode).

**Automatisch berekenen** — rekent de planning door zodra ze verouderd is. Standaard: uit. Effect: uit betekent dat je zelf op *Bereken* drukt (F5). Aan laat de app na een wijziging van taken, relaties of kalender de planning binnen een fractie van een seconde herberekenen. Tijdens een sleepgebaar of terwijl je in een veld typt, wacht de app en rekent hij één keer als je klaar bent. Na een mislukte berekening rekent hij pas opnieuw nadat je iets hebt gewijzigd. Waar: [Planning](settings://autoCalc).

**Taaktypes gebruiken** — de taaktype- en werkvelden in de app. Standaard: uit. Effect: aan toont het veld *Taaktype* bij een taak en de kolom voor werk bij de toewijzingen, en maakt de tabelkolom *Taaktype* beschikbaar. Uit verbergt ze; de duur en de inzet blijven staan en het werk rekent mee. Een project dat al taaktype- of werkgegevens bevat, bijvoorbeeld uit een `.mpp`- of `.xer`-bestand, toont ze altijd, ook als de instelling uit staat. Waar: [Planning](settings://taskTypes). Zie [Taaktype kiezen](docs://howto-werkregel-kiezen).

**Gemengde dag/uur-planning toestaan** — of je per taak de eenheid kiest. Standaard: aan. Effect: aan toont bij elke taak de keuzelijst *Duureenheid* naast de duur. Uit verbergt die keuzelijst. Waar: [Planning](settings://mixedDayHour). Zie [Een taak in uren plannen](docs://howto-taak-in-uren-plannen).

**Dissolve bij een samenvattingstaak** — wat *Dissolve* doet met een samenvattingstaak. Keuze uit *De hele fase, met subtaken* en *Alleen de kopregel*. Standaard: *De hele fase, met subtaken*. Effect: de hele fase haalt de samenvattingstaak met al haar subtaken weg, zoals *Verwijderen*, en koppelt elke voorganger van buiten de fase aan elke opvolger buiten de fase. Alleen de kopregel haalt alleen de samenvattingstaak weg: haar subtaken schuiven een niveau omhoog, op haar plek, en haar eigen relaties gaan over naar de eerste en laatste subtaken, met hun type en vertraging. Waar: [Planning](settings://dissolveSummaryMode). Zie [Taken selecteren, verwijderen en ongedaan maken](docs://howto-taken-selecteren-verwijderen).

## Huisstijl

**Standaard huisstijl** — *Bedrijf*, *Adres*, *Postcode*, *Plaats*, *Land (adres)*, *Telefoon*, *E-mail*, *Website* en *Logo*. Standaard: leeg. Effect: elk nieuw project op dit apparaat krijgt een kopie. Daarna hoort de huisstijl bij het project en reist hij mee in het bestand; een wijziging hier verandert bestaande projecten niet. Draait de app ingebed in een website, dan bewaart die website de standaard, zoals je andere instellingen. Waar: [Huisstijl](settings://houseStyle). Zie [Een huisstijl instellen](docs://howto-huisstijl-instellen).

## Meldingen

**Uitleg tonen na het openen van** — per formaat een vinkje: *Primavera-bestand (.xer)*, *MS Project-bestand (.mpp)*, *MS Project XML*, *Primavera P6 XML* en *CSV-bestand*. Standaard: alle aan. Effect: aan toont na het openen van zo'n bestand een venster met een korte uitleg over het formaat: wat de app overnam, wat niet, en hoe opslaan en terugschrijven werken. *Niet meer tonen voor …* in dat venster zet het vinkje hier uit; hier zet je het weer aan. Een IFC-bestand, een voorbeeld en een project dat een MCP-client of extensie opent, krijgen nooit deze uitleg. Waar: [Meldingen](settings://formatNotices). Zie [Een bestand openen en opslaan](docs://howto-bestand-openen-en-opslaan).

## Geavanceerd

**MCP-koppeling toestaan** — laat een MCP-client met je planning werken. Standaard: uit. Effect: aan toont het tabblad *MCP* met de MCP-bridge, zodat een MCP-client via het Model Context Protocol met je planning kan werken. Uit verbergt het tabblad en stopt de bridge. Waar: [Geavanceerd](settings://aiMode). Zie [Een MCP-client koppelen](docs://howto-ai-assistent-koppelen).

**Bridge automatisch starten** — start de MCP-bridge bij het opstarten. Alleen aanzetbaar als *MCP-koppeling toestaan* aan staat. Standaard: uit. Effect: de bridge staat direct live, zodat een MCP-client kan koppelen zonder dat je eerst het tabblad *MCP* opent. Dit werkt alleen in de desktopapp, en eenmalig per start: zet je de bridge daarna zelf uit, dan start hij niet opnieuw. Waar: [Geavanceerd](settings://aiAutostart).

**Debug-terminal inschakelen** — een logpaneel voor probleemonderzoek. Standaard: uit. Effect: aan zet een terminalknop in de statusbalk, waarmee je het logpaneel toont of verbergt. Uit sluit het paneel. Waar: [Geavanceerd](settings://debugTerminal).

**Klassieke weergaveknoppen tonen** — een vervangen functie, gemarkeerd met *Legacy*. Standaard: uit. Effect: aan zet op het tabblad *Beeld* een groep *Weergave* terug met de losse knoppen *Kolommen…*, *Filteren…*, *Groeperen…* en *Sorteren…*. Die zijn vervangen door de plus in de tabelkop, de layoutknoppen en het layoutvenster. Waar: [Geavanceerd](settings://classicViewControls).

## Over de app

**Versie** — het versienummer van de app, met twee knoppen. *Controleren op updates* opent het updatevenster. *Wat is er nieuw* toont de nieuwigheden van de huidige versie. Waar: [Over de app](settings://version).

Een automatisch gevonden update wacht tot de welkomstschermen en een lopende tutorialbegeleiding gesloten zijn. Handmatig controleren via de knop blijft mogelijk.

**Experimenteel** — klik 5 seconden snel achter elkaar op het versienummer om dit verborgen blok onder *Versie* te tonen. Elke experimentele functie heeft een schakelaar en staat standaard uit. De app bewaart de keuzes op dit apparaat. *Verbergen* verbergt het blok en bewaart de keuzes. Waar: [Over de app](settings://experimental).

**IFC met gebouwmodel openen** — in het blok *Experimenteel*. Aan opent ook IFC-bestanden met een gebouwmodel of gegevens van andere programma's. Is zo'n bestand groter dan 150 MB, dan opent het met een waarschuwing zonder timer (ze verdwijnt niet na 5 seconden zoals een gewone info): opslaan kan mislukken doordat het geheugen opraakt, en recente wijzigingen kunnen dan verloren gaan. Boven 300 MB opent zo'n bestand niet, met een melding. Voor een planning zonder gebouwmodel en zonder gegevens van andere programma's geldt die waarschuwing niet, en ook niet voor een IFC2X3-bestand zonder gebouwmodel: dat opent als planning, met een melding dat de gegevens van andere programma's bij opslaan niet meegaan. Opslaan bewaart het gebouwmodel: in de desktop-app schrijft Opslaan over het geopende bestand zelf als het in je thuismap staat. Opslaan als schrijft naar een nieuwe naam, of vervangt op dezelfde manier een ander bestaand bestand in je thuismap dat je in het venster van je computer kiest en bevestigt, ook als dat zelf een gebouwmodel of gegevens van een ander programma bevat. Dat mag ook vanuit een planning zonder gebouwmodel, en Ctrl+S bij een nieuw document zonder bestand doet hetzelfde. Niet vervangen worden een bestand dat de app niet kan lezen en een bestand met een tweede naam (een link). Vlak voor het vervangen vergelijkt de app het bestand met de versie die ze na je keuze las: is het veranderd, dan stopt het opslaan en blijft het bestand zoals het is. Blijkt de versie die de app opzijzette toch anders, dan bewaart ze die als aparte kopie naast het bestand, met een melding. Een leesbaar bestand dat geen IFC is, telt als een gewoon bestand. Een bestand dat in een ander tabblad open staat, weigeren *Opslaan als* en *Exporteren* in de desktop-app altijd, ook voor een planning zonder gebouwmodel. *Exporteren* → IFC van een planning met een gebouwmodel vervangt in de desktop-app op dezelfde manier een bestaand bestand dat je in het venster kiest en bevestigt; je planning en haar opslagdoel blijven behouden. Het bestand van de planning zelf vervangt *Exporteren* niet: gebruik daarvoor *Opslaan*. Een planning zonder gebouwmodel exporteert niet over een bestand met een gebouwmodel. Zet je deze instelling om terwijl een MCP-client verbonden is, laat die dan zijn lijst met tools vernieuwen of verbind opnieuw; anders kan hij nog de oude uitleg van het exporteren gebruiken. Wijzigde een ander programma het bestand intussen, dan stopt het opslaan of bewaart de app die versie als aparte kopie naast het bestand; alleen een wijziging op precies hetzelfde ogenblik kan nog verloren gaan. Een eigen planningsbestand zonder vreemd deel kun je opslaan, ook als je geen taak hebt gewijzigd. Automatisch opslaan werkt ook bij zo'n bestand, op een eigen ritme: na 30 seconden rust, en uiterlijk 5 minuten na je eerste wijziging (zie [Automatisch opslaan aanzetten](docs://howto-automatisch-opslaan)). Open je een IFC-bestand dat al in een tabblad open staat, dan gaat de app naar dat tabblad; dat tabblad houdt zijn inhoud. Is het bestand intussen veranderd, dan staat er boven dat tabblad een strook die dat meldt. Weet de app niet welke versie het tabblad heeft, dan opent het bestand in een nieuw tabblad (zie [Een bestand openen en opslaan](docs://howto-bestand-openen-en-opslaan)). Koppelde een ander programma een taak aan bouwdelen, dan toont het paneel *Eigenschappen* aan hoeveel (zie [Taakdialoog en eigenschappenpaneel](docs://ref-taak-eigenschappen)).

**Rondleiding starten** — de introductierondleiding opnieuw. Effect: sluit het venster *App-instellingen* en start de rondleiding vanaf de eerste stap. Waar: [Over de app](settings://tour).

**Statistieken…** — hoe vaak de app is gedownload. Effect: opent het venster *Downloadstatistieken* met openbare cijfers uit GitHub Releases; er wordt niets van jou verzameld. Het is een knop, geen instelling. Waar: [Over de app](settings://stats). In het venster:

- *Downloads per besturingssysteem* — per systeem de kolommen *Downloads*, *Installers* (wat een mens downloadt) en *Updates* (wat de updater in de app ophaalt), met een *Totaal*. Bij Linux zijn die twee niet te scheiden: de updater haalt hetzelfde `.deb`-, `.rpm`- of `.AppImage`-bestand op dat mensen ook met de hand downloaden, dus daar telt alleen het snap-bestand als installer. Daaronder *Updatecontroles vanuit de app*: hoe vaak de updater in een geïnstalleerde app het versiebestand van GitHub heeft opgehaald om naar een nieuwe versie te kijken. Dat zijn controles, geen installaties.
- *Per release* — dezelfde downloads per versie, met de datum; eerst de zes nieuwste, met *Alle … releases tonen* voor de rest.
- *Bron* — de datum van de cijfers (GitHub Releases, wekelijks bijgewerkt) en *Nu vernieuwen*. De app onthoudt de opgehaalde cijfers een half uur. Lukt ophalen niet, dan meldt het venster dat. Installaties via de Snap Store lopen niet via GitHub en ontbreken.

**Benchmark…** — meet de prestaties van de rekenmotor. Effect: opent een venster waarin je een testplanning van een gekozen grootte laat genereren en de kernfasen laat meten. Je geopende project blijft onaangeroerd. Het is een knop, geen instelling: er is niets om te onthouden. Waar: [Over de app](settings://benchmark).

## Onthouden weergavekeuzes buiten het paneel

Deze keuzes bewaart de app ook op dit apparaat, maar je stelt ze in bij het onderdeel zelf, niet in het instellingenpaneel.

**Baseline-overlay** — de actieve baseline als smalle strook onder de taakbalk. Welke baselines er extra in de strook staan, hoort bij het project, niet bij dit apparaat. Standaard: aan. Waar: *Beeld › Baselines & voortgang › Baseline-overlay*.

**Voortgangslijn** — de zigzaglijn van de voortgang op de statusdatum. Standaard: aan. Effect: de lijn verschijnt alleen als het project een statusdatum heeft, en vervangt dan de losse statusdatumlijn. Waar: *Beeld › Baselines & voortgang › Voortgangslijn*.

**Statusdatumlijn** — een gestippelde lijn op de statusdatum. Standaard: aan. Effect: staat de voortgangslijn aan, dan tekent die zelf de markering. Waar: *Beeld › Baselines & voortgang › Statusdatumlijn*.

**Resource-accent** — een dun streepje in de resourcekleur onder de taakbalk. Standaard: uit. Waar: *Beeld › Balken › Resource-accent*.

**Spelingsband** — de speling als band achter niet-kritieke balken; niet bij voltooide taken. Standaard: aan. Waar: *Beeld › Balken › Spelingsband*.

**Datums bij balken** — één label per balk met de naam en de datums (*naam | begin tot einde*), in de datumnotatie; in de balk als het helemaal past, anders rechts erachter. Standaard: uit. Waar: *Beeld › Balken › Datums bij balken*.

**Balkkleuren** — waar de kleur van een balk van afhangt. Keuze uit *Kritiek pad*, *Per taak — automatisch*, *Per WBS-niveau* en *Op categorie*. Standaard: *Kritiek pad*. Daarin zijn kritieke balken standaard rood, bijna-kritieke amber en de andere blauw. Effect: de Gantt op het scherm. Het rapport heeft eigen balkkleuren; alleen bij *Zoals de weergave* volgt het deze keuze. Waar: *Beeld › Balken › Balkkleuren*.

**Histogram** — de histogramstrook onder de Gantt. Standaard: uit. Waar: *Resources › Histogram › Histogram*, *Beeld › Panelen › Histogram* of Ctrl+Shift+H. De hoogte van de strook (standaard 160 pixels, tussen 80 en 480) stel je in door de rand te slepen.

**Mini-map** — een overzichtskaart van de tijdlijn. Standaard: uit. Waar: *Beeld › Presentatie › Mini-map*.

**Lint inklappen** — een compact lint. Standaard: uit. Waar: de pijltjesknop rechtsonder in het lint.

**Breedte van de taaktabel** — standaard 350 pixels, tussen 150 en 800. Je stelt haar in door de scheidingsbalk naast de tabel te slepen, of met pijl links en pijl rechts als de balk de focus heeft.

**Breedte van het rechterpaneel** — standaard 280 pixels, tussen 200 en 900. Je stelt haar in door de rand van het paneel te slepen.

**Hoogte van *Eigenschappen* en *Waarschuwingen* in het rechterpaneel** — standaard 240 en 220 pixels, tussen 120 en 2000. *Eigenschappen* heeft die hoogte als ook de resourcelijst openstaat. Je stelt de hoogte in met de sleepgrens tussen de secties. Of de secties open of dicht staan, onthoudt de app niet.

**Ook onthouden, elders beschreven** — de kolommen van de tabel ([Tabelkolommen aanpassen](docs://howto-tabelkolommen-aanpassen)), je layouts ([Een layout maken en gebruiken](docs://howto-layouts-gebruiken)), de rapportopties ([Rapporttypes](docs://ref-rapporttypes)), je eigen rekenprofiel-sjablonen ([Rekenopties en conventies](docs://ref-rekenopties-en-conventies)) en de *Documentatietaal* van de Help (*Bestand › Help*) bewaart de app ook op dit apparaat, niet in het projectbestand.

## Zie ook

- [Rekenopties en conventies](docs://ref-rekenopties-en-conventies): de opties die bij een project horen.
- [Een taak in uren plannen](docs://howto-taak-in-uren-plannen): de duur en de eenheidskeuze.
- [Taaktype kiezen](docs://howto-werkregel-kiezen): wat *Taaktypes gebruiken* zichtbaar maakt.
- [Sneltoetsen](docs://ref-sneltoetsen): alle toetsen van de app, ook die voor zoomen en scrollen.
