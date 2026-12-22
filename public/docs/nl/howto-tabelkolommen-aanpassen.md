# Tabelkolommen aanpassen

Doel: kiezen welke kolommen je in de taaktabel ziet, in welke volgorde en hoe breed.

## Wanneer je dit nodig hebt

In het overleg wil je bij elke taak de deadline en de totale speling zien. De uitvoerder wil naast de naam alleen de start en het einde. Of een kolom is zo smal dat de kop is afgekapt. De takentabel bestaat uit kolommen die je zelf kiest: er zijn er tientallen, van *Taaknaam* en *Duur* tot *Deadline*, *Vrije speling* en *Toegewezen resources*.

Er zijn twee taaktabellen, elk met eigen kolommen:

- De **taaktabel naast de Gantt** staat links van de tijdlijn op onder meer de tabbladen *Start*, *Planning* en *Beeld*. Standaard heeft hij *WBS*, *Taaknaam* en *Duur*, zodat er ruimte blijft voor de tijdlijn.
- De **tabel op het tabblad Tabel** heeft de hele werkruimte. Standaard staan hier *WBS*, *Taaknaam*, *Duur*, *Start*, *Einde*, *Werksoort*, *Kritiek*, *Totale speling* en *Voortgang*, plus een kolom per activiteitscode en eigen veld van het project.

Een wijziging aan de ene tabel verandert de andere niet.

## Stappen

### Een kolom toevoegen

1. Klik op het plusje (**+**) rechts in de kop van de tabel. Op het tabblad *Tabel* kan het ook met *Tabel › Kolommen › Kolommen…*. Het venster *Kolom kiezen* opent.
2. Zoek de kolom. Bovenaan staat, als je al eerder kolommen hebt gekozen, *Laatst gebruikt*. Typ bij *Zoeken* een stuk van de naam, bijvoorbeeld *dead* voor *Deadline*, of open een categorie: *Taak*, *Planning*, *Beperkingen*, *Relaties*, *Resources*, *Voortgang*, *Berekend*, *Baseline*, *Aangepast* of *Technisch*.
3. Klik op de kolom. Hij komt achteraan in de tabel en het venster sluit.

Een kolom die al in de tabel staat, is grijs en niet te kiezen.

### Een kolom weghalen

Klik op het min-teken in de kop van de kolom (*Verwijderen: Deadline*). Of klik met de rechtermuisknop op de kop en kies *Verwijderen: Deadline*. Met Ctrl+Z haal je de kolom terug, of je kiest hem weer via het plusje.

### De breedte aanpassen

Sleep de rand rechts van de kolomkop naar links of rechts. Dubbelklik op die rand, of kies *Automatisch passend maken* in het menu van de kop (rechtermuisknop), om de kolom zo breed te maken dat de inhoud past, tot maximaal 480 pixels. Heeft de rand de focus, dan verbreden of versmallen de pijltoetsen hem stapje voor stapje.

Wil je dat de app dit zelf doet? Zet dan bij *Instellingen › Project › App-instellingen*, groep *Werkruimte*, [Kolommen automatisch aanpassen](settings://autoFitColumns) aan. Alle kolommen passen dan hun breedte aan de waarden aan, na het openen van een project en na elke bevestigde bewerking (niet tijdens het typen). De kolomkop telt dan niet mee: een lange kop wordt afgekapt, net als bij de standaardbreedtes. Een kolom die je zelf sleept, houdt jouw breedte. Dubbelklik op de rand van die kolom om hem weer automatisch te laten aanpassen.

### Kolommen vastzetten

Klik met de rechtermuisknop op de kop en kies *Vastzetten*. Vastgezette kolommen springen naar voren en blijven links staan als je horizontaal scrolt. Dat werkt zolang ze samen niet breder zijn dan het venster. *Losmaken* zet ze weer gewoon in de rij.

### De volgorde veranderen

Sleep een kolomkop naar een andere plek. Een vastgezette kolom verplaats je binnen de vastgezette kolommen, een gewone kolom tussen de gewone kolommen.

### Sorteren op een kolom

Klik op een kolomkop om de taken op die kolom te sorteren. De eerste klik sorteert oplopend (▲), de tweede aflopend (▼) en de derde zet de sortering weer uit. Met Shift+klik voeg je een kolom toe als volgend sorteerniveau; het cijfer achter de pijl toont dan het niveau. In het menu van de kop (rechtermuisknop, of Shift+F10 met het toetsenbord) staan ook *Oplopend sorteren*, *Aflopend sorteren* en *Sortering op deze kolom wissen*.

Binnen elke fase blijft de WBS-boom staan: de app sorteert taken die onder dezelfde fase vallen. De sortering is dezelfde als die van een layout, dus je kunt hem met *Nieuwe layout* in de groep *Layout* bewaren.

### Terug naar de standaard

Open het venster *Kolom kiezen* en klik onderaan op *Herstel standaard*. De knop is grijs als de kolommen al de standaard zijn. Bij de tabel op het tabblad *Tabel* komt er ook een kolom bij voor elke activiteitscode en elk eigen veld van het project, ook als je die eerder had weggehaald. Die kolommen horen bij het project waar de code of het veld in staat. Over die codes en velden lees je in [Codes en eigen velden](docs://howto-codes-en-velden).

## Valkuilen en wat de app dan doet

**De kop is afgekapt.** Een smalle kolom kapt zijn naam af, bijvoorbeeld *Totale speling* tot *Tot…*. Dubbelklik op de rand van de kop om de kolom passend te maken.

**Je past de verkeerde tabel aan.** De kolommen van de taaktabel naast de Gantt en die van het tabblad *Tabel* zijn los van elkaar. Zit je op *Beeld* of *Start*, dan pas je de tabel naast de Gantt aan. Het plusje op het tabblad *Tabel* past de grote tabel aan.

**Een layout zet kolommen terug.** Heeft een layout het onderdeel *Kolommen* aangevinkt, dan zet een klik op de layoutknop de kolommen van de taaktabel naast de Gantt terug naar de opgeslagen stand. De tabel op het tabblad *Tabel* blijft ongemoeid. Zie [Een layout maken en gebruiken](docs://howto-layouts-gebruiken).

**Kolommen staan op je apparaat, niet in het project.** De app bewaart je kolomkeuze voor al je projecten op dit apparaat en slaat hem niet in het projectbestand op. Het project wordt er ook niet door "gewijzigd". Wel kun je elke kolomwijziging terugdraaien met *Ongedaan* (Ctrl+Z); de stappen heten bijvoorbeeld *Kolom Deadline toevoegen* en *Breedte van kolom Taaknaam wijzigen*.

**Een kolom sorteert niet.** Alleen kolommen met een veld dat je ook in een layout kunt sorteren reageren op een klik, zoals WBS, naam, start, einde, voltooiing, speling, activiteitscodes, eigen velden en resources. Een kop die sorteert, toont een handje als je erover beweegt. De kolom *Duur* sorteert niet vanuit de kop: hij toont uren of dagen, afhankelijk van de taak en de weergave, en een klik zou een andere volgorde kunnen geven dan je in de kolom ziet. Sorteren op duur doe je met een layout, zoals beschreven in [Een layout maken en gebruiken](docs://howto-layouts-gebruiken).

## Zie ook

- [Een layout maken en gebruiken](docs://howto-layouts-gebruiken): kolommen samen met een filter of sortering op een knop zetten.
- [Codes en eigen velden](docs://howto-codes-en-velden): eigen kolommen aanmaken die je hier kunt kiezen.
- [Tabelkolommen](docs://ref-tabelkolommen): alle kolommen en wat ze tonen.
