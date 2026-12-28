# De resourcebibliotheek gebruiken

Doel: resources uit de resourcebibliotheek in je project gebruiken, en een resource die je in een project maakte in de bibliotheek zetten, zodat elk project dezelfde gegevens gebruikt.

## Wanneer je dit nodig hebt

Je hebt een vaste metselploeg, een kraan en een stukadoor die in meerdere projecten voorkomen. Zonder bibliotheek typ je ze in elk project opnieuw in, met kans op verschillende namen en tarieven, en ziet geen enkel project dat een ander dezelfde ploeg ook vraagt. In de bibliotheek leg je ze één keer vast.

Wat de bibliotheek en wat het project bepaalt, staat per veld in [Resourcepaneel](docs://ref-resourcepaneel). Dit artikel gaat over de handelingen. Bibliotheken aanmaken, exporteren en verwijderen staat in [Resourcebibliotheken beheren en delen](docs://howto-bibliotheken-beheren).

## Stappen

### 1. Het project aan een bibliotheek koppelen

De bibliotheek van een bedrijf staat bij *Bestand › Bedrijven*. Je werkt er alleen mee als het project aan dat bedrijf gekoppeld is. Zonder koppeling toont het paneel *Resources* de knop *Bedrijf koppelen…* in plaats van *Uit* met de bedrijfsnaam, en vraagt *Bezetting* je een bedrijf te koppelen.

Bij een nieuw project:

1. Kies *Bestand › Nieuw*. Het venster *Nieuw project* opent.
2. Kies je bedrijf of werk zonder koppeling.
3. Klik op *Aanmaken*.

Bij een bestaand project:

1. Kies *Bestand › Projectinstellingen*.
2. Selecteer het bedrijf.
3. Klik op *Toepassen*. Tot dat moment staat onderaan *Wijzigingen niet toegepast — klik op Toepassen om ze te bewaren.*

Heeft het project al resources met dezelfde naam als een bibliotheekitem, dan opent het venster *Resourcebibliotheek koppelen* met de sectie *Herkennen*. Bij elke resource met een treffer staat *Voorstel: Metselaar*. Klik op *Koppelen* om die ene te koppelen, of op *Alle voorstellen koppelen* als er meer dan één voorstel is. De app vergelijkt namen zonder op hoofdletters of dubbele spaties te letten. Bij het koppelen neemt de resource naam, type, tarief, eenheid en omschrijving van het bibliotheekitem over. *Max. eenheden* blijft wat je in het project had. Het venster toont ook kalenders van het project die dezelfde naam hebben als een bibliotheekkalender. Met *Later beslissen* sluit je het venster zonder te koppelen.

### 2. Een resource in de bibliotheek zetten

1. Kies *Bestand › Bedrijven* en selecteer het bedrijf.
2. Open *Resources*.
3. Klik op *Nieuwe resource*.
4. Typ de naam, bijvoorbeeld *Metselaar*, en druk op Enter. De resource staat nu in de bibliotheek en er opent meteen een lege rij voor de volgende. Druk op Esc als je klaar bent. Zonder naam maakt de app niets aan.
5. Vul de rest van de rij in. *Type* is standaard *Arbeid*. Bij *Max. eenheden* zet je hoeveel er van deze resource in totaal is, bijvoorbeeld 3 bij drie metselaars. Het bezettingsoverzicht gebruikt dit getal als capaciteit. *Tarief/uur* is optioneel. *Eenheid* kun je alleen invullen bij het type *Materiaal*. Bij *Kalender* kies je een kalender uit de bibliotheek, of *+ Resourcekalender* om er een te maken, zie [Een resourcekalender instellen](docs://howto-resourcekalender-instellen). Naam, tarief en eenheid bewaart de app als je het veld verlaat, de andere velden meteen.

Elke wijziging in de bibliotheek werkt direct door in de onbewerkte kopieën in je geopende projecten.

### 3. Een resource aan je project toewijzen

1. Open je project en ga naar *Projectresources* in het resourcepaneel.
2. Klik op de bedrijfsnaam en kies de resource die je wilt toevoegen.
3. Stel *Max. eenheden* in voor dit project. Het veld begint met de waarde uit de bibliotheek en blijft in het project bewerkbaar.
4. Hang de resource nu aan taken zoals bij elke andere resource, zie [Resources toewijzen met een curve](docs://howto-resource-toewijzen). *Resources › Toewijzing › Toewijzen* toont alleen resources die al in het project staan, dus wijs een bibliotheekresource eerst op deze manier aan het project toe.

Onder *Bestand › Bedrijven* doet *Aan project toevoegen* bij een bedrijfsresource hetzelfde, zolang het project dat je open hebt aan dat bedrijf gekoppeld is.

### 4. Een resource van je project naar de bibliotheek brengen

Dit doe je bij een resource die je in het project maakte en die je vaker gebruikt, zoals een gehuurde kraan.

1. Klik met rechts op de projectresource en kies *Aan bedrijf toevoegen…*.
2. Lees wat de app antwoordt.

Dat hangt af van de namen in het bedrijf:

- Het bedrijf heeft geen resource met die naam. Bij een resource die geen kosten is, vraagt de app eerst om het bedrijfstotaal: *Dit totaal geldt voor de bezetting van het bedrijf. De aantallen in projecten blijven gelijk.* Het bedrijfstotaal staat los van het aantal in je project. Na bevestigen komt er een nieuwe bedrijfsresource en je resource wordt eraan gekoppeld. Boven de tabel staat dan bijvoorbeeld *Kraan toegevoegd aan* en de naam van het bedrijf. Annuleer je, dan blijft het bedrijf zoals het was. Bij een kostenresource is er geen vraag: de nieuwe bedrijfsresource komt meteen.
- Het bedrijf heeft één resource met dezelfde naam en hetzelfde type. De app vraagt *‘Kraan’ koppelen aan de gelijknamige resource van …? De bedrijfsgegevens worden overgenomen en de taaktoewijzingen blijven behouden.* Na bevestigen neemt je resource de gegevens van het bedrijf over.
- Het bedrijf heeft resources met die naam, maar niet precies één van hetzelfde type. De app meldt *Geen unieke bedrijfsresource met dezelfde naam en hetzelfde type.* en verandert niets. Geef dan eerst je resource, of die in het bedrijf, een andere naam.

### 5. Een kopie loskoppelen

Wil je in één project afwijken van de bibliotheek, bijvoorbeeld met een ander tarief, dan maak je de kopie los.

1. Klik met rechts op de resource en kies *Loskoppelen van bedrijf*.
2. De resource is nu een gewone projectresource. Alle velden zijn bewerkbaar en hij volgt de bibliotheek niet meer. De kalender die met de resource is meegekomen gaat mee los, tenzij een andere resource in dit project hem nog volgt.

Met *Ongedaan* (Ctrl+Z) haal je het losmaken terug.

### 6. Een afwijking oplossen

Een kopie die *wijkt af — beslis* meldt, verschilt van het bibliotheekitem. De app kiest niet zelf wie gelijk heeft.

1. Klik op de markering *wijkt af — beslis* bij de resource. Het venster *Resourcebibliotheek koppelen* opent. Het opent ook vanzelf als je een bestand opent met zo'n kopie.
2. Kies in de sectie *Afwijkingen* bij het onderdeel wat je wilt, zie hieronder.
3. Klik op *Later beslissen* als je nog niet wilt kiezen. Het venster sluit en de markering blijft staan.

Je hebt bij een afwijking twee keuzes:

- *Bibliotheekwaarden gebruiken*: de kopie krijgt de gegevens van de bibliotheek.
- *Bestandswaarden overnemen in de bibliotheek*: de bibliotheek krijgt de gegevens van jouw kopie. Daaronder staat *Let op: dit past de bibliotheek aan en geldt voor al je projecten.* De kopieën in andere geopende projecten lopen mee.

## Valkuilen en wat de app dan doet

**De voorbeeldprojecten hebben een eigen bibliotheek.** Open je een van de drie showcase-voorbeelden (*Bestand › Voorbeelden*, of via een link in de Help), dan maakt de app eenmalig de bibliotheek *Demo resource library* aan en koppelt het project eraan. Resources van het project met dezelfde naam als een bibliotheekitem worden meteen gekoppeld; kalenders niet. Je eigen bibliotheken blijven ongemoeid. Open je twee showcases naast elkaar, dan tonen ze samen conflicten in [Het bezettingsoverzicht gebruiken](docs://howto-bezettingsoverzicht-gebruiken), bijvoorbeeld op de metselploeg (*Masonry crew*) tussen *Refurbishment & Extension of a Family Home* en *6 New Terraced Houses, De Akkers*.

**Je ziet *Bedrijf koppelen…* in plaats van de bedrijfsnaam.** Het project is niet aan een bedrijf gekoppeld. Doe stap 1.

**Je bewerkt het bedrijf per ongeluk.** In het resourcepaneel van je project verandert *In dit project* alleen het project. De waarde *Totaal bij bedrijf* is de capaciteit van het bedrijf zelf: pas je die aan en kies je *Bedrijfstotaal opslaan*, dan verandert de bedrijfsresource voor alle projecten die aan het bedrijf gekoppeld zijn, buiten *Ongedaan* om. Andere bedrijfsgegevens bewerk je rechtstreeks alleen onder *Bestand › Bedrijven*; *Bestandswaarden overnemen in de bibliotheek* (zie stap 6) schrijft ook de waarden van jouw kopie in de gedeelde bibliotheek.

**Er staat kort *1 onderdeel bijgewerkt vanuit de bibliotheek*.** Bij het openen van een project en bij een wissel van tabblad vergelijkt de app de kopieën met de bibliotheek. Een onbewerkte kopie die achterloopt, werkt hij stil bij. Bij meer kopieën staat er *N onderdelen bijgewerkt vanuit de bibliotheek*. Wijkt een kopie af, dan krijgt hij de markering *wijkt af — beslis*. Bij een wissel van tabblad opent het venster *Resourcebibliotheek koppelen* nooit vanzelf.

**De bibliotheek wisselt het type tussen *Kosten* en een ander type.** Heeft de resource in je project toewijzingen, dan blijft het type in het project zoals het is, met de velden, toewijzingen en bedragen. De resource staat dan als afwijkend van de bibliotheek, en bij *Bijwerken* meldt de app waarom. Zonder toewijzingen neemt het project het nieuwe type over. Zie [Een vast bedrag toekennen](docs://howto-vast-bedrag-toekennen).

**Je verwijdert een resource uit de bibliotheek.** De app vraagt eerst *'Metselaar' verwijderen uit de bibliotheek? Dit geldt voor alle projecten en is niet ongedaan te maken.* De kopieën in je projecten blijven bestaan en werken door. Ze krijgen de markering *niet meer in de bibliotheek* en zijn volledig bewerkbaar. Met *Verwijder uit project* haal je een kopie uit het project.

**Je kiest bij *Gekoppeld bedrijf* een ander bedrijf of *Geen bedrijf gekoppeld*.** De herkomststempels van het vorige bedrijf verdwijnen. De resources blijven in het project staan als gewone projectresources. Bij een andere bibliotheek zoekt de app opnieuw naar resources met dezelfde naam.

**Een resource of kalender heeft in *Herkennen* geen voorstel.** Kies het gewenste bibliotheekitem via *Kiezen en koppelen…*. De keuze koppelt meteen en neemt de bibliotheekwaarden over, net als *Koppelen* bij een voorstel. Resources tonen alleen bibliotheekresources; kalenders alleen bibliotheekkalenders. Zijn er geen items van die soort, dan is de kiezer uitgeschakeld. Voeg dan eerst een item van die soort aan de bibliotheek toe. Met Ongedaan maken kun je een koppeling terugdraaien.

## Zie ook

- [Resourcepaneel](docs://ref-resourcepaneel): welke velden de bibliotheek vastlegt en welke het project bepaalt.
- [Resourcebibliotheken beheren en delen](docs://howto-bibliotheken-beheren): bibliotheken aanmaken, exporteren en importeren.
- [Het bezettingsoverzicht gebruiken](docs://howto-bezettingsoverzicht-gebruiken): zien of twee projecten dezelfde resource tegelijk vragen.
- [Resources beheren](docs://howto-resources-beheren): de resources van één project.
