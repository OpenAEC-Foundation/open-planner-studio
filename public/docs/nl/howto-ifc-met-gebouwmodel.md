# Werken met een IFC-bestand met een gebouwmodel

Doel: een IFC-bestand met een gebouwmodel of met gegevens van een ander programma openen, je planning eraan toevoegen en het bestand opslaan zonder dat het model verloren gaat.

## Wanneer je dit nodig hebt

De BIM-coördinator levert een IFC-bestand met het gebouwmodel. Jij voegt daar de planning aan toe en stuurt hetzelfde bestand terug, met het model erin. Daarvoor zet je de experimentele instelling *IFC met gebouwmodel openen* aan (zie [App-instellingen](docs://ref-instellingen)).

## Stappen

1. Zet in *App-instellingen* de instelling *IFC met gebouwmodel openen* aan.
2. Open het IFC-bestand: *Bestand › Openen*, door het bestand in het venster te slepen, of via *Recent*. Opent de app het bestand met behoud van een gebouwmodel of gegevens van een ander programma en is het groter dan 150 MiB (157.286.400 bytes), dan opent het met een waarschuwing zonder timer: opslaan kan mislukken doordat het geheugen opraakt, en recente wijzigingen kunnen dan verloren gaan. Boven 300 MiB (314.572.800 bytes) opent zo'n bestand niet, met een melding. Voor een IFC-bestand met alleen een planning gelden deze grenzen niet, en ook niet voor een IFC2X3-bestand zonder gebouwmodel: dat opent als planning, zonder de gegevens van het andere programma te bewaren, met de melding over IFC2X3.
3. Bewerk je planning.
4. Sla op met *Opslaan* (Ctrl+S) of *Opslaan als*. In de desktop-app schrijft *Opslaan* over het geopende bestand zelf, als het in je thuismap staat. *Opslaan als* schrijft naar een nieuwe naam, of vervangt op dezelfde manier een ander bestaand bestand in je thuismap dat je in het venster van je computer kiest en bevestigt, ook als dat bestand zelf een gebouwmodel of gegevens van een ander programma bevat. Dat mag ook vanuit een planning zonder gebouwmodel. Niet vervangen worden een bestand dat de app niet kan lezen, een bestand met een tweede naam (een link) en een bestand dat in een ander tabblad open staat. Vlak voor het vervangen vergelijkt de app het bestand met de versie die ze na je keuze las: is het bestand intussen veranderd, dan stopt het opslaan en blijft het bestand zoals het is. Blijkt de versie die de app opzijzette toch anders, dan bewaart ze die als aparte kopie naast het bestand, met een melding.
5. Exporteer alleen de planning: kies *Bestand › Exporteren*, vink eerst de optie voor de gewenste route aan en klik dan op de kaart *IFC*. Met *Zonder gebouwmodel* vraagt de app eerst *Exporteren zonder gebouwmodel?* met de uitleg dat het nieuwe bestand alleen de planning bevat; kies *Exporteren*. Is je project gekoppeld aan een resourcebibliotheek, dan kun je ook *Bibliotheekbestand ernaast opslaan* aanvinken; de app vraagt dan dezelfde vraag (met de melding dat de resourcebibliotheek in een tweede bestand komt). In de desktop-app en in een browser met een opslagvenster kies je daarna twee keer waar je opslaat: eerst het projectbestand met alleen de planning, dan in een tweede venster de resourcebibliotheek. Dat tweede venster stelt *projectnaam-bibliotheek.ifc* voor, met de naam van het project, ook als je het projectbestand anders noemde. In een browser zonder opslagvenster start de app twee downloads na elkaar: eerst het projectbestand, dan de bibliotheek. Kies in elk geval twee verschillende namen die nog niet bestaan. Vink je alleen *Bibliotheekbestand ernaast opslaan* aan, dan kies je daarmee automatisch de route met twee bestanden.

Het geëxporteerde bestand bevat wel je planning: taken, relaties, kalenders, resources, toewijzingen, je baselines en het rekenprofiel, en het `IfcProject` houdt zijn GlobalId. Het bevat niet: het gebouwmodel (gebouw, verdiepingen, wanden, geometrie, terrein), de koppelingen tussen taken en bouwdelen, een tweede werkschema en baselines van het andere programma met hun taken, de pset-waarden van het andere programma en de herkomst (owner history) van dat programma. Het geopende bestand zelf blijft ongewijzigd, zolang je een andere bestemming kiest. Kies daarom, in de desktop-app én in de browser, vóór je de planning alleen of met de bibliotheek exporteert een bestandsnaam die nog niet bestaat. Vraagt je browser bij een download waar je wilt opslaan en kies je daar het oorspronkelijke IFC-bestand, dan kan de app niet voorkomen dat de browser het vervangt.

*Automatisch opslaan* werkt ook bij zo'n bestand, op een eigen ritme: na 30 seconden rust, en normaal gesproken uiterlijk 5 minuten na je eerste wijziging. Vijf minuten is het gewone schema, geen grens: duurt het opslaan lang, dan kan de volgende ronde pas later komen (zie [Automatisch opslaan aanzetten](docs://howto-automatisch-opslaan)).

## Valkuilen en wat de app dan doet

**Een ander programma wijzigt het bestand intussen.** Dan stopt het opslaan, of de app bewaart die versie als aparte kopie naast het bestand; alleen een wijziging op precies hetzelfde ogenblik als het opslaan kan nog verloren gaan.

**Hetzelfde bestand openen terwijl het al open staat.** De app gaat naar dat tabblad; dat tabblad houdt zijn inhoud. Is het bestand intussen buiten dat tabblad gewijzigd, dan staat er boven het tabblad een strook die dat meldt. Weet de app niet welke versie het tabblad heeft, dan opent het bestand in een nieuw tabblad.

**Exporteren naar IFC over een bestaand bestand.** In de desktop-app vervangt de volledige IFC-export van een bestand met een gebouwmodel of gegevens van een ander programma (de kaart *IFC*, zonder aangevinkte opties) een bestaand bestand dat je in het venster kiest en bevestigt op dezelfde manier als *Opslaan als*, met dezelfde beveiligingen: een bestand dat de app niet kan lezen, een bestand met een tweede naam (een link) en een bestand dat in een ander tabblad open staat worden niet vervangen, en is het bestand sinds de app het las intussen veranderd, dan stopt de export. Behalve het bestand van de planning zelf: daarvoor gebruik je *Opslaan*. Een planning zonder gebouwmodel exporteert niet over een bestand met een gebouwmodel. Kies in alle andere gevallen een bestandsnaam die nog niet bestaat: bij de export van alleen de planning (*Zonder gebouwmodel*), bij de route met *Bibliotheekbestand ernaast opslaan* en bij de IFC-export van een gewone planning zonder gebouwmodel. Die routes hebben de bescherming tegen een bestand met een tweede naam niet: wijzen twee namen naar hetzelfde bestand, dan verandert het exporteren naar de ene naam ook de andere. Na de export staat de melding *Alleen de planning is geëxporteerd; het gebouwmodel zit niet in dit formaat.* bij de andere formaten.

**Een MCP-client is verbonden.** Zet je de instelling om terwijl een MCP-client verbonden is, laat die dan zijn lijst met tools vernieuwen of verbind opnieuw; anders kan hij nog de oude uitleg van het exporteren gebruiken.

**Koppelingen van een ander programma.** Koppelde een ander programma een taak aan bouwdelen, dan toont het paneel *Eigenschappen* aan hoeveel (zie [Taakdialoog en eigenschappenpaneel](docs://ref-taak-eigenschappen)).

## Zie ook

- [App-instellingen](docs://ref-instellingen): de uitleg bij *IFC met gebouwmodel openen*.
- [Een bestand openen en opslaan](docs://howto-bestand-openen-en-opslaan): opslaan, opslaan als en de versiecontrole.
- [Exporteren](docs://howto-exporteren): alle formaten en wat ze wel en niet meenemen.
- [Import- en exportformaten](docs://ref-import-exportformaten): per formaat wat meegaat.
- [Het IFC-schema kiezen](docs://howto-ifc-schema-kiezen): welk schema een bestand met gebouwmodel krijgt.
