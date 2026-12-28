# Resourcebibliotheken beheren en delen

Doel: resourcebibliotheken aanmaken en verwijderen, kalenders erin zetten, en een bibliotheek exporteren of importeren, als back-up of om hem op een andere computer te gebruiken.

## Wanneer je dit nodig hebt

De bibliotheek staat niet in je projectbestanden maar in de app: in de desktop-app in een bestand op deze computer, in de browser in de opslag van die browser. Hij wordt niet gesynchroniseerd. Wis je in de browser de sitegegevens, dan is de bibliotheek weg; exporteer hem dus als back-up. Wil een collega met dezelfde ploegen en tarieven werken, dan lever je de bibliotheek ook als bestand over. Heeft je organisatie meerdere werkmaatschappijen met eigen ploegen, dan maak je per werkmaatschappij een eigen bibliotheek. Bij een nieuw project kies je welke bibliotheek het gebruikt. De lijst van een bibliotheek heet in de app ook de *pool*.

De resources zelf bewerk je niet hier, maar in het resourcepaneel, zie [De resourcebibliotheek gebruiken](docs://howto-resourcebibliotheek-gebruiken).

## Stappen

### Het beheerscherm openen

Kies *Bestand › Bedrijven* en selecteer het bedrijf.

### Een bibliotheek aanmaken, hernoemen en als standaard kiezen

1. Klik op *Nieuw bedrijf…*.
2. Vul de naam in. Je kunt deze later aanpassen bij *Bedrijfsgegevens*.
3. Kies *••• › Als standaardbedrijf instellen* om het bedrijf vooraf te selecteren bij nieuwe projecten.

De eerste bibliotheek maakt de app zelf aan, met een naam in de taal van de interface: *Mijn resourcebibliotheek* in het Nederlands. Wissel je later van taal, dan blijft die naam staan.

### Een kalender in de bibliotheek zetten

1. Kies bij het gekoppelde bedrijf *Kalenders › Uit project overnemen…*.
2. Kies de kalender en bevestig de naam.
3. Klik op de kalendernaam om de bedrijfskalender te bewerken.

### Een bibliotheek exporteren

1. Kies *Bestand › Bedrijven* en selecteer het bedrijf.
2. Kies *••• › Bedrijf exporteren…*.
3. In de desktop-app en in Chrome en Edge kies je waar het bestand komt. In andere browsers komt het direct in je downloadmap en meldt de app dat. Het bestand heet `bibliotheek-` gevolgd door de naam van de bibliotheek, met de extensie `.ifcx`.

Onder de knoppen staat *Exporteren is tevens je back-up: bewaar het bestand op een veilige plek.*

### Een bibliotheek importeren

1. Kies *••• › Bedrijf importeren…*.
2. Klik op *Bestand kiezen…* en kies het `.ifcx`-bestand van een export. Een `.ifc`-bestand van een oudere export of van een IFC-export met bibliotheekbestand kan ook. Bevat het bestand geen bibliotheek, dan staat er *Dit bestand bevat geen resourcebibliotheek.* Zijn er kalenders of resources in het bestand beschadigd, dan noemt de app ze en importeert ze de rest.
3. De app toont wat erin zit, bijvoorbeeld *2 kalenders, 5 resources (versie 3).*
4. Kies wat je ermee wilt, zie hieronder.
5. Klik op *Toevoegen* of *Vervangen*, of op *Annuleren* om te stoppen.

Je hebt twee keuzes:

- *Toevoegen als nieuwe resourcebibliotheek*: het bestand wordt een aparte bibliotheek naast je bestaande. Eronder staat onder welke naam, bijvoorbeeld *Wordt toegevoegd als “Mijn resourcebibliotheek (2)”.* Er gaat niets verloren en je actieve project blijft aan zijn eigen bibliotheek gekoppeld.
- *Een bestaande resourcebibliotheek vervangen*: de hele inhoud van de gekozen bibliotheek wordt vervangen door die uit het bestand. Dat staat er ook: *Importeren vervangt de HELE pool van de gekozen resourcebibliotheek.* Heb je twee of meer bibliotheken, dan kies je bij *Importeren in resourcebibliotheek* welke. Is jouw bibliotheek nieuwer dan het bestand, dan waarschuwt de app: *Jouw lokale bibliotheek is nieuwer — importeren kan wijzigingen van jou overschrijven.*

De app stelt zelf een keuze voor. Bij een bestand dat de standaardbibliotheek bevatte, staat *Toevoegen als nieuwe resourcebibliotheek* voorgeselecteerd. Bestaat de bibliotheek uit het bestand al bij jou en is het niet de standaardbibliotheek, dan staat *Een bestaande resourcebibliotheek vervangen* voorgeselecteerd, met precies die bibliotheek gekozen. Twijfel je, kies dan toevoegen: dat overschrijft niets.

### Een bibliotheek verwijderen

1. Kies *••• › Bedrijf verwijderen…*. Er moet minstens één bedrijf blijven.
2. Bevestig met *Verwijderen*. De vraag is *Deze resourcebibliotheek verwijderen?* Zijn er geopende projecten aan gekoppeld, dan staat er *Deze resourcebibliotheek is aan 1 geopend project gekoppeld. Verwijderen ontkoppelt dat project. Doorgaan?* Bij meer projecten staat er hetzelfde met het aantal, bijvoorbeeld *aan 2 geopende projecten*.

De bibliotheek is dan weg met alle resources en kalenders erin. De geopende projecten die eraan hingen, zijn ontkoppeld: hun resources blijven staan als gewone projectresources. Exporteer eerst als je de inhoud wilt bewaren.

### Een project samen met zijn bibliotheek doorgeven

Een projectbestand bevat zijn eigen kopieën van de resources. Wil je ook de hele bibliotheek meegeven, dan doe je het volgende. De export zelf staat ook beschreven in [Exporteren](docs://howto-exporteren).

1. Open een project dat aan een bibliotheek gekoppeld is en kies *Bestand › Exporteren*.
2. Zet het vinkje *Bibliotheekbestand ernaast opslaan* aan. Dat vinkje staat er alleen bij een gekoppeld project.
3. Kies de kaart *IFC* en bewaar het bestand. De app vraagt daarna ook om een tweede bestand. Dat heet zoals het project met `-bibliotheek` erachter, en bevat de bibliotheek.

Het vinkje werkt alleen voor de IFC-export, niet voor de andere exportformaten. Je collega importeert het tweede bestand zoals hierboven.

## Valkuilen en wat de app dan doet

**Twee planners, twee bibliotheken.** De app synchroniseert bibliotheken niet tussen computers. In het importvenster staat daar altijd een waarschuwing over: *Let op: bibliotheken worden niet gesynchroniseerd tussen machines. Werken twee planners met dezelfde resourcebibliotheek, dan kunnen de bibliotheken uiteenlopen. Deelt jullie organisatie ploegen over werkmaatschappijen heen, kies dan bewust één gezamenlijke pool.*

**Vervangen overschrijft alles.** Alles wat je in de gekozen bibliotheek had, is weg, en een bibliotheekwijziging valt buiten *Ongedaan*. Exporteer eerst als je twijfelt. Je projecten houden hun kopieën. Kopieën die in het nieuwe bestand nog bestaan, werkt de app bij. Kopieën die er niet meer in staan, krijgen de markering *niet meer in de bibliotheek* en blijven werken. Wijkt een kopie af, dan opent het venster *Resourcebibliotheek koppelen* (zie [De resourcebibliotheek gebruiken](docs://howto-resourcebibliotheek-gebruiken)).

**Een kalender uit de lijst verwijderen gebeurt direct.** De app vraagt niet om bevestiging, terwijl een resource verwijderen dat wel doet. Dat lijkt een tekortkoming. Bibliotheekwijzigingen vallen buiten *Ongedaan*.

## Zie ook

- [De resourcebibliotheek gebruiken](docs://howto-resourcebibliotheek-gebruiken): resources koppelen, toewijzen en afwijkingen oplossen.
- [Exporteren](docs://howto-exporteren): de exportformaten, ook IFC met bibliotheekbestand.
