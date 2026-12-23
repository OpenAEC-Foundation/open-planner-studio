# Het bezettingsoverzicht gebruiken

Doel: zien op welke dagen twee of meer geopende projecten samen meer van een resource vragen dan de resourcebibliotheek heeft.

## Wanneer je dit nodig hebt

Je metselploeg staat in het ene project op de gevels en in het andere op de garages. Elk project vindt de ploeg netjes ingepland, want het histogram en de overbezetting van een project kijken alleen naar dat ene project. Pas als je de projecten naast elkaar legt, blijkt dat ze op dezelfde dagen samen meer vragen dan je metselaars hebt. Het bezettingsoverzicht doet dat naast elkaar leggen voor je.

Het overzicht telt alleen resources die uit de resourcebibliotheek komen, in projecten die aan dezelfde bibliotheek gekoppeld zijn.

## Stappen

### 1. Zet de projecten klaar

1. Open de projecten die je wilt vergelijken, elk in een eigen tabblad, zie [Met meerdere projecten tegelijk werken](docs://howto-meerdere-projecten). Het overzicht ziet alleen projecten die in deze app geopend zijn.
2. Koppel elk project aan dezelfde bibliotheek, en gebruik de resource uit de bibliotheek in elk project. Zonder bibliotheekkoppeling toont het resourcepaneel het overzicht niet. Zie [De resourcebibliotheek gebruiken](docs://howto-resourcebibliotheek-gebruiken).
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
- Komt er echt een metselaar bij, zet dan *Max. eenheden* van de resource in de bibliotheek hoger. Dat doe je in *Resources › Beheer › Resources*, weergave *Bibliotheek*.

*Nivelleren* in het lint helpt hier niet: dat kijkt naar de resources van het ene project waarin je staat, zie [Overbezetting oplossen](docs://howto-overbezetting-oplossen).

## Valkuilen en wat de app dan doet

**Het overzicht is leeg.** Er staat *Geen bibliotheekresources geboekt in de geopende documenten.* Dan staat er in geen enkel geopend project een resource uit de bibliotheek op een taak.

**Je ziet de knop *Bezetting* niet.** Het project waarin je staat is niet aan een bibliotheek gekoppeld.

**Een project telt niet mee.** Het is niet geopend in deze app, het hangt aan een andere bibliotheek, of de resource daarin is een eigen resource van dat project. Onderaan het overzicht staat altijd *Dit overzicht ziet alleen de documenten die in dit programma geopend zijn.* Een kopie van een resource die inmiddels uit de bibliotheek is verwijderd, telt ook niet mee.

**Een kopie of variant telt volwaardig mee.** Elk geopend project dat aan de bibliotheek hangt, telt mee, ook als het een kopie of variant van een ander geopend project is, bijvoorbeeld een variant die een MCP-client maakte met de opdracht `document.duplicate`. Origineel en variant samen kunnen zo een dubbelbezetting tonen die er in werkelijkheid maar één keer is. Het overzicht filtert daar niet stil op: sluit de variant even, of lees eromheen.

**Een project is verouderd.** Een project is verouderd als je iets aan de planning wijzigde zonder opnieuw te berekenen. Het overzicht gaat dan als volgt om met dat project:

- Een project dat niet het actieve tabblad is, rekent het overzicht zelf alvast door, zonder het project te wijzigen. Boven de tabel staat dan *Gewijzigde documenten zijn voor dit overzicht alvast doorgerekend; druk F5 in het document, of zet 'Automatisch berekenen' aan om dit blijvend te doen.* Achter het project staat *Alvast doorgerekend voor dit overzicht — het document zelf toont oudere datums tot je daar F5 drukt of 'Automatisch berekenen' aanzet.* Staat [Automatisch berekenen](settings://autoCalc) aan (*Instellingen › Project › App-instellingen*, groep *Planning*), dan rekent de app zulke projecten wel echt door zodra je het overzicht bekijkt, en verdwijnt de melding. Is ook het actieve project verouderd, dan staat boven de tabel in plaats daarvan de melding uit het volgende punt.
- Het actieve project wordt bij het openen van Bezetting één keer doorgerekend als de planning verouderd is, ook als *Automatisch berekenen* uitstaat. De modus *Datums zoals opgeslagen* wordt niet stil verlaten en een wachtende omzetting naar het minutenmodel wordt niet stil bevestigd. Wijzig je daarna iets terwijl het overzicht openblijft, dan volgt geen herberekening per toetsaanslag: gebruik F5, open het overzicht opnieuw of zet *Automatisch berekenen* aan. Tot die tijd kunnen oude datums met nieuwe duur/inzet worden gecombineerd; de melding *laatst berekende cijfers* is dan niet volledig juist. Een mislukte berekening wordt niet automatisch herhaald.
- Kan het overzicht een project niet doorrekenen, bijvoorbeeld door een kringverwijzing in zijn relaties, dan telt dat project niet mee. Het staat er wel, met *Telt niet mee: planning niet doorgerekend — activeer dit document en druk F5.* en boven de tabel *Minstens één document is niet doorgerekend en telt niet mee in de bezetting.*

**Het overzicht klopt niet met wat je verwacht.** De capaciteit komt uit de bibliotheek (*Max. eenheden* van het bibliotheekitem, of zijn *Tijd-gefaseerde capaciteit* op die dag), niet uit de *Max. eenheden* van de kopie in het project. Een som gelijk aan de capaciteit is geen conflict.

## Zie ook

- [Resourcepaneel](docs://ref-resourcepaneel): de weergave *Bezetting* per veld.
- [De resourcebibliotheek gebruiken](docs://howto-resourcebibliotheek-gebruiken): projecten koppelen en resources toewijzen.
- [Overbezetting oplossen](docs://howto-overbezetting-oplossen): overbezetting binnen één project.
