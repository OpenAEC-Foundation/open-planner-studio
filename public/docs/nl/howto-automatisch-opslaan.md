# Automatisch opslaan aanzetten

Doel: je projectbestand door de app laten bijwerken terwijl je werkt, zodat je niet steeds op Ctrl+S hoeft te drukken.

## Wanneer je dit nodig hebt

Je werkt een lange sessie aan één planning, of je vergeet steeds op te slaan, en je wilt dat het bestand op schijf of in een gedeelde map bij blijft. Automatisch opslaan vervangt geen crashherstel: dat staat altijd aan en werkt los hiervan. Wat het verschil is, lees je in [Bestanden en formaten](docs://uitleg-bestanden).

## Stappen

1. Sla een nieuw project eerst één keer op met *Start › Bestand › Opslaan als*. Als de schakelaar al aanstaat, begint automatisch opslaan zodra je een schrijfbaar bestand hebt.
2. Staat *Automatisch opslaan* uit, klik dan linksboven in de titelbalk op de schakelaar.
3. Werk verder. Zodra je project wijzigingen heeft, schrijft de app het naar je bestand, zonder venster en hoogstens eens per tien seconden. De markering *Niet opgeslagen* verdwijnt dan vanzelf.
4. Wil je stoppen, klik dan nog een keer op de schakelaar. De aanwijzer zegt dan: *Automatisch opslaan staat uit. Crashherstel blijft altijd actief.*

Chrome en Edge hebben toestemming nodig om te schrijven. Sla zo nodig eerst zelf op met Ctrl+S en geef toestemming. In een browser die alleen kan downloaden, zoals Firefox, kan de app je bestand niet automatisch bijwerken.

## Automatisch opslaan standaard aanzetten

Kies *Automatisch opslaan standaard aanzetten* in [Werkruimte](settings://autoSaveByDefault). Dit geldt voor projecten die je daarna maakt of opent. Bestanden op de site bewaar je zelf met Ctrl+S.

Als de app bij het openen een IFC-bestand herstelt, wacht automatisch opslaan op je eerste bewerking. Je kunt de reparatie ook meteen bewaren met Ctrl+S. Open je hetzelfde lokale bestand opnieuw, dan ga je terug naar het bestaande tabblad. Is het bestand intussen ergens anders gewijzigd, dan zie je een melding. Bewaar je eigen werk met *Opslaan als* onder een nieuwe naam voordat je de andere versie opent.

De derde keer dat je automatisch opslaan zelf aanzet, stelt de app dit eenmalig voor. Kies *Standaard aanzetten* of *Nee, bedankt*. In beide gevallen blijft automatisch opslaan aan voor het huidige project.

## Valkuilen en wat de app dan doet

**De schakelaar hoort bij één project.** Elk tabblad houdt zijn eigen stand. Na crashherstel staat automatisch opslaan uit.

**Automatisch opslaan schrijft alleen naar het bestand dat het project al heeft.** Kies je *Opslaan als*, dan schrijft het vanaf dan naar het nieuwe bestand. De app schrijft alleen als er wijzigingen zijn.

**Het schrijven kan mislukken.** Is het bestand bijvoorbeeld verdwenen of vergrendeld, dan verschijnt de melding *Automatisch opslaan mislukt* met de reden erbij. Heeft de browser de toestemming om te schrijven niet (meer), dan slaat de app die ronde stil over: ze vraagt er niet om.

**Wijzigde iemand anders het bestand intussen, dan stopt automatisch opslaan.** Deze controle geldt voor lokale IFC-bestanden. Bij een IFCX-bestand zet automatisch opslaan je wijzigingen in de nieuwe versie, net als *Opslaan*; het stopt alleen als de ander hetzelfde gegeven veranderde of als er een heel ander bestand staat. De app moet de laatst gelezen of opgeslagen versie kennen. Na crashherstel of een mislukte schrijfactie op de desktop kan die informatie ontbreken. De app kijkt dan voor elke ronde of het bestand nog die versie is. Is het veranderd, dan verschijnt één keer *Automatisch opslaan is gestopt: het bestand is intussen gewijzigd, verplaatst of verwijderd. Je wijzigingen staan nog in de app. Kies Opslaan als om ze in een nieuw bestand te bewaren.* Het begint weer zodra je zelf opslaat (met *Opslaan* of *Opslaan als*), een export over hetzelfde bestand schrijft of een ander bestand kiest.

**Het bestand krijgt ook wijzigingen die je liever niet bewaart.** Automatisch opslaan schrijft de stand van je project zoals hij op dat moment is. Draai je iets terug met Ctrl+Z, dan krijgt het bestand ook die teruggedraaide stand: binnen tien seconden, of bij een bestand met een gebouwmodel na de rust hieronder. Wil je een oudere versie houden, maak dan eerst een kopie met *Opslaan als*.

**Een crash kost nog steeds de laatste seconden.** De app schrijft hoogstens eens per tien seconden (een bestand met een gebouwmodel minder vaak, zie hieronder), dus wat je in die tussentijd deed, staat nog niet in je bestand. Crashherstel schrijft hoogstens eens per tien seconden, ook bij een gebouwmodel.

**Een bestand met een gebouwmodel heeft een eigen ritme.** Zo'n bestand is groot, dus de app schrijft het pas als je 30 seconden niets wijzigde, en werk je onafgebroken door, dan uiterlijk 5 minuten na je eerste wijziging. Typen in een cel van de tabel telt ook als werken, ook voor je op Enter drukt. Duurt het opslaan lang, dan wacht de app daarna langer, zodat het opslaan hoogstens een tiende van de tijd kost. Druk je intussen op Ctrl+S, kies je *Opslaan als*, exporteer je of sluit je een tabblad of de app, dan gaat dat voor: het automatisch opslaan stopt dan zonder iets te schrijven en probeert het na de volgende 30 seconden rust opnieuw. Was de app het bestand al aan het vervangen, dan maakt ze dat eerst af en volgt je actie direct daarna. Het automatisch opslaan van je andere open bestanden wacht intussen even en volgt direct na dat opslaan; bij een groot model kan dat tot ongeveer 20 seconden duren. Zou opslaan een anker van een afhankelijk project te krap maken, dan slaat automatisch opslaan het bestand over; Ctrl+S vraagt het je dan. Is het bestand intussen door een ander programma gewijzigd, of kan de app het op die plek niet veilig vervangen, dan verschijnt één melding dat automatisch opslaan gestopt is; het begint weer als je zelf opslaat of een ander bestand kiest. In de desktop-app werkt automatisch opslaan op sommige plekken niet voor een bestand met een gebouwmodel, bijvoorbeeld op een netwerkschijf of een andere plek buiten je thuismap. De app meldt dat dan. Sla daar steeds zelf op met Ctrl+S; automatisch opslaan begint pas weer als je een ander bestand kiest.

**Na herstel in de browser staat automatisch opslaan uit.** Controleer je herstelde project en sla het eerst zelf op in het gewenste bestand. Zie [Herstellen na een crash](docs://howto-herstellen-na-een-crash).

**Een project uit een ander formaat heeft geen bestand.** Een CSV-, XML-, `.mpp`- of `.xer`-bestand krijgt pas een IFC-bestand als je opslaat.

## Zie ook

- [Bestanden en formaten](docs://uitleg-bestanden): het verschil tussen opslaan, automatisch opslaan en crashherstel.
- [Een bestand openen en opslaan](docs://howto-bestand-openen-en-opslaan): opslaan, opslaan als en de markering *Niet opgeslagen*.
- [Herstellen na een crash](docs://howto-herstellen-na-een-crash): wat de app aanbiedt als ze niet netjes sloot.
