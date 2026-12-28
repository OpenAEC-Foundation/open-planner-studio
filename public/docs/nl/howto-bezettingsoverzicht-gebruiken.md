# Het bezettingsoverzicht gebruiken

Doel: zien op welke dagen twee of meer geopende projecten samen meer van een resource vragen dan het bedrijf heeft.

## Wanneer je dit nodig hebt

Je metselploeg staat in het ene project op de gevels en in het andere op de garages. Elk project vindt de ploeg netjes ingepland, want het histogram en de overbezetting van een project kijken alleen naar dat ene project. Pas als je de projecten naast elkaar legt, blijkt dat ze op dezelfde dagen samen meer vragen dan je metselaars hebt. Het bezettingsoverzicht doet dat naast elkaar leggen voor je.

Het overzicht, *Bezetting*, telt alleen resources van een bedrijf (*Bestand › Bedrijven*), in projecten die aan hetzelfde bedrijf gekoppeld zijn.

## Stappen

### 1. Zet de projecten klaar

1. Open de projecten die je wilt vergelijken, elk in een eigen tabblad, zie [Met meerdere projecten tegelijk werken](docs://howto-meerdere-projecten). Het overzicht ziet alleen projecten die in deze app geopend zijn.
2. Koppel elk project aan hetzelfde bedrijf, en gebruik de resource van dat bedrijf in elk project. Zonder gekoppeld bedrijf staat er bij *Bezetting* alleen *Koppel een bedrijf om de bezetting van open projecten te zien.*, met de knop *Bedrijf koppelen…*. Zie [De resourcebibliotheek gebruiken](docs://howto-resourcebibliotheek-gebruiken).
3. Reken de projecten door met *Bereken* (F5), of zet *Automatisch berekenen* aan. Wat het overzicht met verouderde projecten doet, staat bij de valkuilen hieronder.

### 2. Open het overzicht

1. Ga naar een van de projecten en kies *Resources › Beheer › Resources*.
2. Open *Bezetting* in het resourcepaneel of bij *Bestand › Bedrijven*. Boven de tabel zie je welke geopende projecten meetellen.

### 3. Lees de tabel

Kies *Ook zonder boekingen* om alle bedrijfsresources te zien. Een lege rij betekent alleen dat er geen boekingen in de meegetelde projecten zijn.

- Kies dag, week of maand. Bij een week of maand zie je de hoogste dagbezetting in die periode.
- *Piek* is de hoogste dagbezetting over de hele planning.
- Een rood uitroepteken geeft aan dat er in de periode een tekort is.
- Klik op het aantal dagen met een tekort om erheen te springen.

### 4. Kijk per project

1. Klap de resource uit om per project de bezetting te zien.
2. Kies een dag. Onderaan zie je de taken van die dag en kun je een taak openen.
3. Kies *Histogram* om de bijdragen van de projecten en de capaciteit te vergelijken.

### 5. Los het op

Het overzicht laat het probleem zien, maar lost het niet op. Je hebt twee mogelijkheden:

- Schuif een taak in een van de projecten, of geef haar minder inzet. Reken daarna dat project opnieuw door met F5.
- Komt er echt een metselaar bij, zet dan *Max. eenheden* van de resource bij het bedrijf hoger. Dat doe je in *Bestand › Bedrijven*: kies het bedrijf en open *Resources*.

*Nivelleren* in het lint helpt hier niet: dat kijkt naar de resources van het ene project waarin je staat, zie [Overbezetting oplossen](docs://howto-overbezetting-oplossen).

## Valkuilen en wat de app dan doet

**Het overzicht is leeg.** Er staat *Geen gekoppelde boekingen in open projecten. Kies ‘Ook zonder boekingen’ om bedrijfsresources te zien.* Dan staat er in geen enkel geopend project een resource van het bedrijf op een taak.

**Je ziet alleen *Koppel een bedrijf om de bezetting van open projecten te zien.*** Het project waarin je staat is niet aan een bedrijf gekoppeld. Klik op *Bedrijf koppelen…* en kies het bedrijf in *Projectinstellingen*.

**Een project telt niet mee.** Het is niet geopend in deze app, het hangt aan een ander bedrijf, of de resource daarin is een eigen resource van dat project. Boven de tabel staan bij *Meegetelde open projecten* de projecten die meetellen. Een geopend project dat niet meetelt, staat bij *Niet meegeteld*, met de reden: *geen bedrijf gekoppeld*, *ander bedrijf*, *geen gekoppelde boekingen* of *berekening mislukt*. Een kopie van een resource die inmiddels bij het bedrijf is verwijderd, telt ook niet mee.

**Een kopie of variant telt volwaardig mee.** Elk geopend project dat aan het bedrijf hangt, telt mee, ook als het een kopie of variant van een ander geopend project is, bijvoorbeeld een variant die een MCP-client maakte met de opdracht `document.duplicate`. Origineel en variant samen kunnen zo een dubbelbezetting tonen die er in werkelijkheid maar één keer is. De tooltip van *Meegetelde open projecten* zegt *Elke geopende kopie of variant telt apart.* Sluit de variant even, of lees eromheen.

**Een project is verouderd.** Een project is verouderd als je iets aan de planning wijzigde zonder opnieuw te berekenen. Het overzicht gaat dan als volgt om met dat project:

- Een project dat niet het actieve tabblad is, rekent het overzicht zelf alvast door, zonder het project te wijzigen. Kies je een dag, dan staat bij dat project onderaan *Tijdelijk berekend*. Staat [Automatisch berekenen](settings://autoCalc) aan (*Instellingen › Project › App-instellingen*, groep *Planning*), dan rekent de app zulke projecten wel echt door zodra je het overzicht bekijkt.
- Het actieve project wordt bij het openen van *Bezetting* één keer doorgerekend als de planning verouderd is, ook als *Automatisch berekenen* uitstaat. De modus *Datums zoals opgeslagen* wordt niet stil verlaten en een wachtende omzetting naar het minutenmodel wordt niet stil bevestigd. Wijzig je daarna iets terwijl het overzicht openblijft, dan volgt geen herberekening per toetsaanslag: gebruik F5, open het overzicht opnieuw of zet *Automatisch berekenen* aan. Tot die tijd telt het project mee met zijn *Laatste berekening*, en boven de tabel staat *Verouderde planning. Controleer de berekening per project.* Een mislukte berekening wordt niet automatisch herhaald.
- Kan het overzicht een project niet doorrekenen, bijvoorbeeld door een kringverwijzing in zijn relaties, dan telt dat project niet mee. Het staat bij *Niet meegeteld* met *berekening mislukt*, en boven de tabel staat *Bezetting onvolledig. Berekening mislukt voor* met de naam van het project.

**Het overzicht klopt niet met wat je verwacht.** De capaciteit komt van het bedrijf (*Max. eenheden* van de bedrijfsresource, of zijn *Tijd-gefaseerde capaciteit* op die dag), niet uit de *Max. eenheden* van de kopie in het project. Een som gelijk aan de capaciteit is geen tekort.

## Zie ook

- [Resourcepaneel](docs://ref-resourcepaneel): *Bezetting* per veld.
- [De resourcebibliotheek gebruiken](docs://howto-resourcebibliotheek-gebruiken): projecten koppelen en resources toewijzen.
- [Overbezetting oplossen](docs://howto-overbezetting-oplossen): overbezetting binnen één project.
