# Relaties leggen

Doel: taken aan elkaar koppelen, zodat een taak pas begint als het werk ervoor klaar is, en waar nodig een wachttijd (lag) ertussen zetten.

## Wanneer je dit nodig hebt

Zonder relaties weet de app niet dat de metselaar pas kan beginnen als de fundering is gestort. Elke taak begint dan op de projectstart en de einddatum zegt niets. Een **relatie** legt die volgorde vast. De eerste taak heet de **voorganger**, de tweede de **opvolger**.

Je legt relaties bij het opbouwen van een planning, als er een taak bijkomt, of als twee klussen toch op elkaar blijken te wachten. Een **lag** is wachttijd tussen twee taken, zoals beton dat moet uitharden of een dekvloer die moet drogen.

De standaardrelatie is **FS** (Eind-Start): de opvolger kan pas beginnen als de voorganger klaar is. De app kent daarnaast SS, FF en SF, die een start of einde aan een start of einde koppelen; bij SS (Start-Start) kan het stucwerk bijvoorbeeld pas beginnen als de installaties begonnen zijn.

Een relatie is een ondergrens: de opvolger mag later beginnen, nooit eerder. Zonder lag rekent de app zo. Bij FS begint de opvolger op de eerste werkdag na het einde van de voorganger, bij SS op de startdag van de voorganger. Bij FF eindigt de opvolger op de einddag van de voorganger, bij SF op de startdag; de app telt dan terug over de duur van de opvolger. Heeft een taak meer voorgangers, dan geldt de laatste datum.

Twijfel je welk type je nodig hebt? Onder de keuze van het type staat een zin met de echte taaknamen, bijvoorbeeld *Metselwerk begint pas als Fundering klaar is.* Kies je een ander type, dan verandert de zin mee. Je ziet hem in het venster *Type relatie*, in het blok *Afhankelijkheden* en in de kolom *Voorgangers* of *Opvolgers*.

## Stappen

Er zijn vier manieren om een relatie te leggen. Ze maken dezelfde relatie; kies wat het handigst is voor je situatie.

### Geselecteerde taken koppelen

Handig als je in de takenlijst werkt, of een reeks taken in één keer achter elkaar wilt zetten.

1. Klik op de eerste taak van de keten.
2. Houd Ctrl (op een Mac ⌘) ingedrukt en klik de andere taken aan in de volgorde van de keten. Taken die al in de goede volgorde onder elkaar staan, selecteer je ook met Shift.
3. Druk op Ctrl+F2 (op een Mac ⌘+F2), of kies *Start › Taken › Relatie ▾ › Geselecteerde taken koppelen*. Dezelfde knop staat ook op *Planning › Relaties*.

De app legt tussen elke taak en de volgende een Eind-Start-relatie zonder lag, in de volgorde waarin je ze selecteert: de eerste wordt voorganger van de tweede, die van de derde, enzovoort. Waar de taken in de lijst staan, telt niet. Je ziet ze als pijlen in de Gantt en in de kolom *Voorgangers*; een melding komt er alleen als de app een relatie weigert. Bestaat een van de relaties al, dan meldt de app dat en komen de andere er wel bij. Eén keer *Ongedaan* haalt ze allemaal weg. De knop werkt vanaf twee geselecteerde taken.

### Een relatie tekenen in de Gantt

Handig als je veel relaties achter elkaar legt.

1. Kies *Start › Taken › Relatie ▾ › Relatie tekenen*. Boven de planning verschijnt de melding *Relatiemodus: sleep in de Gantt van de ene balk naar de andere om een relatie te leggen. Esc stopt.*
2. Druk op de balk van de voorganger en sleep naar de balk van de opvolger. Er loopt een stippellijn met een pijl mee.
3. Laat los. Er verschijnt een klein venster *Type relatie* met het type (standaard FS) en een vak voor de lag.
4. Pas zo nodig type of lag aan en druk op Enter, of klik ernaast. De relatie is gelegd.
5. Leg meteen de volgende: de modus blijft aan. Stoppen doe je met Esc, met de knop *Stoppen* in de melding, of door *Relatie tekenen* opnieuw te kiezen.

Druk je in het venster *Type relatie* op Esc, dan wordt er niets vastgelegd. Voor één losse relatie hoef je de modus niet aan te zetten: houd Shift ingedrukt terwijl je van balk naar balk sleept. *Relatie leggen vanaf hier* in het rechtermuismenu van een balk zet de relatiemodus aan; slepen doe je daarna zelf. Op het tabblad *Tabel*, zonder Gantt, staat *Relatie tekenen* uit.

### Een relatie toevoegen in het paneel Eigenschappen

Handig als je één taak bekijkt en de voorgangers of opvolgers ervan wilt aanvullen.

1. Klik met de rechtermuisknop op de taak, in de takenlijst of op haar balk, en kies *Voorgangers toewijzen…* of *Opvolgers toewijzen…*. Dezelfde twee staan in *Start › Taken › Relatie ▾* als er één taak geselecteerd is. Het paneel *Eigenschappen* gaat open, het blok *Afhankelijkheden* schuift in beeld en de richting staat al goed. Ga verder bij stap 4.
2. Of: selecteer de taak en klik in het blok *Afhankelijkheden* van het paneel *Eigenschappen* op *Relatie toevoegen*. Zie je het paneel niet, zet het dan aan met *Beeld › Panelen › Eigensch.*
3. Laat de richting op *Voorganger* staan als de andere taak eerst komt, of kies *Opvolger*.
4. Typ een deel van de naam van de andere taak. Kies de juiste met de pijltjestoetsen en Enter, of klik erop.
5. Kies het type (standaard FS) en vul zo nodig een lag in.
6. Druk op Enter of klik op het vinkje (*Relatie vastleggen*).

De relaties van de taak staan daarna in *Afhankelijkheden*, in twee aparte lijsten: voorgangers en opvolgers. Elke regel toont het WBS-nummer van de andere taak, het type en de lag.

**Meerdere tegelijk.** In stap 4 kun je meer taken aanvinken. Klik je op een taak in de lijst, dan krijgt hij een vinkje en blijft de lijst open; klik nog eens om het vinkje weg te halen. Met het toetsenbord vinkt Enter de taak aan; typ daarna een nieuwe zoekterm voor de volgende. De gekozen taken staan als labels onder de lijst, met een kruisje om er een weg te halen. Type, lag en richting gelden voor alle gekozen taken, en het vinkje heet dan bijvoorbeeld *2 voorgangers toevoegen*. Eén keer *Ongedaan* haalt ze allemaal weg. Wordt een van de relaties geweigerd, bijvoorbeeld omdat hij al bestaat, dan meldt de app dat; de andere komen er wel bij en de geweigerde blijft aangevinkt staan.

### Relaties typen in de kolom Voorgangers

Handig als je snel werkt met het toetsenbord en de WBS-nummers kent.

1. Klik op de **+** rechts in de kop van de takenlijst (*Kolom toevoegen*) en kies onder *Relaties* de kolom *Voorgangers*. De kolom *Opvolgers* werkt hetzelfde.
2. Klik in de kolom *Voorgangers* op de cel van de opvolger.
3. Typ het WBS-nummer van de voorganger en het type, bijvoorbeeld `2.6 FS`; de spatie mag je weglaten (`2.6FS`). Een lag zet je er direct achter: `2.6 FS+1d`. Meer voorgangers scheid je met een puntkomma of komma: `3.1 FS; 3.2 SS+2d`.
4. Druk op Enter.

Wat je typt, vervangt de hele cel. Staan er al voorgangers in, typ die dan mee (zie de valkuilen). Druk je in de cel op Enter of F2 in plaats van te typen, dan opent een invoerveld dat de bestaande relaties laat staan: je zoekt er een taak op WBS-nummer of naam, en kiest per relatie het type en de lag.

### Lag zetten of wijzigen

Een lag typ je in het vak naast het type, bij elke manier hierboven. Een bestaande lag wijzig je in *Afhankelijkheden*: klik in het lagvak, typ de nieuwe waarde en druk op Enter.

- `3` of `3d`: 3 werkdagen. Een weekend telt niet mee. De app toont `+3d`.
- `3ed`: 3 kalenderdagen. Het weekend telt wel mee. Dit is de eenheid voor iets dat doorloopt zonder dat er gewerkt wordt, zoals beton dat ook op zaterdag en zondag uithardt.
- `-1`: een negatieve lag (lead). De opvolger mag een dag eerder beginnen, zodat de taken overlappen.
- `4u`: 4 werkuren. De app telt ze exact in werkuren, ook na een dagtaak. Eindigt de voorganger vrijdag om 16:00, dan begint de opvolger maandag om 11:00.
- `1,5`: anderhalve werkdag. Een lag in dagen mag een breuk zijn.
- `50%`: de helft van de duur van de voorganger. De app rekent dit bij elke berekening opnieuw uit, op de minuut exact. Voor een fase als voorganger, zie *Een relatie op een fase* onder *Valkuilen en wat de app dan doet*.

Bij FS telt de lag vanaf het einde van de voorganger, bij SS vanaf zijn start en bij FF vanaf zijn einde. Een opvolger met duurtype *Verstreken tijd* werkt dag en nacht door en begint bij FS meteen na zijn voorganger, ook 's avonds of in het weekend. Een lag in werktijd telt in de kalender die *Lag-kalender* kiest, standaard die van de voorganger (zie [Rekenopties en conventies](docs://ref-rekenopties-en-conventies)).

Voorbeeld: het beton van de fundering moet uitharden voordat de metselaar erop kan, dus *Fundering storten → Funderingsmetselwerk* krijgt een FS-relatie met lag `3`. Is het storten op vrijdag 18 juni 2027, dan begint het metselwerk na **Bereken** op donderdag 24 juni: maandag tot en met woensdag is wachttijd. Met `3ed` telt het weekend mee en begint het metselwerk op dinsdag 22 juni.

### Tot slot: opnieuw berekenen

Een nieuwe relatie verschuift nog geen balken; de statusbalk meldt *Verouderd — herbereken (F5)*. Druk op **Bereken** (F5), bijvoorbeeld via *Start › Planning › Bereken*. Pas dan krijgen de opvolgers hun nieuwe datums. Wil je dat de app dit zelf doet, zet dan [Automatisch berekenen](settings://autoCalc) aan onder *Instellingen › Project › App-instellingen*, groep *Planning*.

## Valkuilen en wat de app dan doet

**De keten volgt je klikvolgorde.** *Geselecteerde taken koppelen* koppelt in de volgorde waarin je de taken selecteert, ook als de lijst gesorteerd of gegroepeerd is. Een reeks die je met Shift, een kader in de Gantt of Ctrl+A selecteert, komt erbij in de volgorde van de lijst, van boven naar beneden. Klik je eerst taak B en dan met Ctrl taak A, dan wordt B de voorganger van A, ook als A hoger in de lijst staat.

**Typen in de kolom wist wat er stond.** Staat in de cel `3.4 FS; 3.2 FS` en typ je alleen `3.2 FS`, dan is de relatie met 3.4 weg, zonder melding. Typ alle voorgangers mee, gebruik Enter of F2 om aan te vullen, of zet het terug met Ctrl+Z.

**Een kring.** Leg je een relatie die terugloopt naar een taak die al eerder in de keten zit, dan zou de planning nooit kunnen beginnen. De app weigert zo'n relatie: *Deze relatie zou een kring in de planning maken (…) en is niet aangemaakt*, met tussen haakjes de taken van de kring. Verwijder eerst de relatie die de kring sluit.

**Een taak aan de eigen fase.** Een relatie tussen een taak en de samenvattende taak waar de taak zelf onder valt, kan niet. De app meldt *Een relatie tussen een taak en zijn eigen (voor)ouder-samenvattingstaak is niet toegestaan.*

**Een relatie op een fase.** De app legt zo'n relatie voor de berekening op elke taak in de fase. Is de fase voorganger bij FS of FF, dan wacht de opvolger op de taak in de fase die het laatst klaar is. Bij SS of SF wacht hij op de taak die het laatst begint, niet op de start van de fase. Wil je dat de opvolger meebeweegt met de start van de fase, leg de relatie dan op de taak die in de fase het eerst begint. Een lag in procenten telt over de duur van de hele fase: bij FS en FF vanaf het einde van de fase, bij SS en SF vanaf de start van de fase. Bij een fase van 10 dagen begint de opvolger met FS en `50%` vijf werkdagen na het einde van de fase, en met SS en `50%` halverwege de fase. Een lag in dagen of uren, en ook `0%`, telt bij SS en SF vanaf de taak die het laatst begint. Is de fase opvolger, dan moet elke taak in de fase zelf aan de relatie voldoen. Bij FF of SF geldt dat ook voor een taak die veel eerder klaar had kunnen zijn. Leg zo'n relatie liever op de taak die in de fase het laatst klaar is. Verplaats je een taak in of uit de fase, dan verandert ook welke relaties voor die taak gelden.

**Dubbel.** Bestaat de relatie al, dan meldt de app *Deze relatie bestaat al* en verandert er niets.

**In de kolom korter gemeld.** Dezelfde weigeringen geeft de kolom *Voorgangers* met een kortere tekst onder de cel: *Deze wijziging zou een kring in de planning maken.*, *Deze relatie bestaat al.* of *Een taak kan geen relatie hebben met zijn eigen samenvattende taak.* Typ je alleen een WBS-nummer, zoals `3.1`, dan mist het type en meldt de cel *Gebruik bijvoorbeeld 1.2 FS+2d.* De cel blijft open; verbeter de invoer of druk op Esc om te annuleren.

**Onleesbare lag.** Onleesbare invoer, zoals een woord, wordt niet opgeslagen: het vak springt terug naar de vorige waarde. Een breuk is wel leesbaar: `1,5` is anderhalve werkdag, en de app rondt hem niet af.

## Zie ook

- [Een pad traceren](docs://howto-pad-traceren): de keten van voorgangers en opvolgers in beeld brengen.
- [Taakdialoog en eigenschappenpaneel](docs://ref-taak-eigenschappen): de velden voor relaties en lag in het paneel en het venster.
- [Refurbishment & Extension of a Family Home](examples://showcase-verbouwing-eengezinswoning.ifc): een keten van eind-start-relaties met één start-start (muren en dak, lag van 2 dagen) en één eind-eind (tegelwerk en schilderwerk, lag van 1 dag).
