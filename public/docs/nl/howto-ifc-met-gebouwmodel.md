# Werken met een IFC-bestand met een gebouwmodel

Doel: een IFC-bestand met een gebouwmodel of met gegevens van een ander programma openen, je planning eraan toevoegen en het bestand opslaan zonder dat het model verloren gaat.

## Wanneer je dit nodig hebt

De BIM-coördinator levert een IFC-bestand met het gebouwmodel. Jij voegt daar de planning aan toe en stuurt hetzelfde bestand terug, met het model erin. Daarvoor zet je de experimentele instelling *IFC met gebouwmodel openen* aan (zie [App-instellingen](docs://ref-instellingen)).

## Stappen

1. Zet in *App-instellingen* de instelling *IFC met gebouwmodel openen* aan.
2. Open het IFC-bestand: *Bestand › Openen*, door het bestand in het venster te slepen, of via *Recent*. Is het bestand groter dan 150 MB, dan opent het met een waarschuwing zonder timer: opslaan kan mislukken doordat het geheugen opraakt, en recente wijzigingen kunnen dan verloren gaan. Boven 300 MB opent het bestand niet, met een melding.
3. Bewerk je planning.
4. Sla op met *Opslaan* (Ctrl+S) of *Opslaan als*. In de desktop-app schrijft *Opslaan* over het geopende bestand zelf, als het in je thuismap staat. *Opslaan als* schrijft naar een nieuwe naam, of vervangt op dezelfde manier een ander bestaand bestand in je thuismap dat je in het venster van je computer kiest en bevestigt, ook als dat bestand zelf een gebouwmodel of gegevens van een ander programma bevat. Dat mag ook vanuit een planning zonder gebouwmodel. Niet vervangen worden een bestand dat de app niet kan lezen, een bestand met een tweede naam (een link) en een bestand dat in een ander tabblad open staat. Vlak voor het vervangen vergelijkt de app het bestand met de versie die ze na je keuze las: is het bestand intussen veranderd, dan stopt het opslaan en blijft het bestand zoals het is. Blijkt de versie die de app opzijzette toch anders, dan bewaart ze die als aparte kopie naast het bestand, met een melding.
5. Exporteer alleen de planning: kies *Bestand › Exporteren*, vink eerst de optie voor de gewenste route aan en klik dan op de kaart *IFC*. Met *Zonder gebouwmodel* vraagt de app eerst *Exporteren zonder gebouwmodel?* met de uitleg dat het nieuwe bestand alleen de planning bevat; kies *Exporteren*. Is je project gekoppeld aan een resourcebibliotheek, dan kun je ook *Bibliotheekbestand ernaast opslaan* aanvinken; de app vraagt dan dezelfde vraag (met de melding dat de resourcebibliotheek in een tweede bestand komt) en schrijft daarna twee bestanden: het projectbestand met alleen de planning en *projectnaam-bibliotheek.ifc*. Vink je alleen *Bibliotheekbestand ernaast opslaan* aan, dan kies je daarmee automatisch de route met twee bestanden.

Het geëxporteerde bestand bevat wel je planning: taken, relaties, kalenders, resources, toewijzingen, je baselines en het rekenprofiel, en het `IfcProject` houdt zijn GlobalId. Het bevat niet: het gebouwmodel (gebouw, verdiepingen, wanden, geometrie, terrein), de koppelingen tussen taken en bouwdelen, een tweede werkschema en baselines van het andere programma met hun taken, de pset-waarden van het andere programma en de herkomst (owner history) van dat programma. Het geopende bestand zelf blijft ongewijzigd.

*Automatisch opslaan* werkt ook bij zo'n bestand, op een eigen ritme: na 30 seconden rust, en normaal gesproken uiterlijk 5 minuten na je eerste wijziging. Vijf minuten is het gewone schema, geen grens: duurt het opslaan lang, dan kan de volgende ronde pas later komen (zie [Automatisch opslaan aanzetten](docs://howto-automatisch-opslaan)).

## Valkuilen en wat de app dan doet

**Een ander programma wijzigt het bestand intussen.** Dan stopt het opslaan, of de app bewaart die versie als aparte kopie naast het bestand; alleen een wijziging op precies hetzelfde ogenblik als het opslaan kan nog verloren gaan.

**Hetzelfde bestand openen terwijl het al open staat.** De app gaat naar dat tabblad; dat tabblad houdt zijn inhoud. Is het bestand intussen buiten dat tabblad gewijzigd, dan staat er boven het tabblad een strook die dat meldt. Weet de app niet welke versie het tabblad heeft, dan opent het bestand in een nieuw tabblad.

**Exporteren naar IFC over een bestaand bestand.** In de desktop-app vervangt de volledige IFC-export (de kaart *IFC*, zonder aangevinkte opties) een bestaand bestand dat je in het venster kiest en bevestigt op dezelfde manier als *Opslaan als*, met dezelfde safeguards: een bestand dat de app niet kan lezen, een bestand met een tweede naam (een link) en een bestand dat in een ander tabblad open staat worden niet vervangen, en is het bestand sinds de app het las intussen veranderd, dan stopt de export. Behalve het bestand van de planning zelf: daarvoor gebruik je *Opslaan*. Een planning zonder gebouwmodel exporteert niet over een bestand met een gebouwmodel. Kies voor de export van alleen de planning (*Zonder gebouwmodel*) en voor de route met *Bibliotheekbestand ernaast opslaan* een nog niet bestaande bestandsnaam: die twee routes schrijven zonder de bescherming op een bestand met een tweede naam, waardoor een bestand met dezelfde inhoud onder een andere naam ook overschreven wordt. Na de export staat de melding *Alleen de planning is geëxporteerd; het gebouwmodel zit niet in dit formaat.* bij de andere formaten.

**Een MCP-client is verbonden.** Zet je de instelling om terwijl een MCP-client verbonden is, laat die dan zijn lijst met tools vernieuwen of verbind opnieuw; anders kan hij nog de oude uitleg van het exporteren gebruiken.

**Koppelingen van een ander programma.** Koppelde een ander programma een taak aan bouwdelen, dan toont het paneel *Eigenschappen* aan hoeveel (zie [Taakdialoog en eigenschappenpaneel](docs://ref-taak-eigenschappen)).

## Zie ook

- [App-instellingen](docs://ref-instellingen): de uitleg bij *IFC met gebouwmodel openen*.
- [Een bestand openen en opslaan](docs://howto-bestand-openen-en-opslaan): opslaan, opslaan als en de versiecontrole.
- [Exporteren](docs://howto-exporteren): alle formaten en wat ze wel en niet meenemen.
- [Import- en exportformaten](docs://ref-import-exportformaten): per formaat wat meegaat.
- [Het IFC-schema kiezen](docs://howto-ifc-schema-kiezen): welk schema een bestand met gebouwmodel krijgt.
