# De app bijwerken

Doel: weten of je de nieuwste versie hebt, de app bijwerken en lezen wat er in een versie nieuw is.

## Wanneer je dit nodig hebt

Er komt regelmatig een nieuwe versie van Open Planner Studio uit. Je wilt weten of je die al hebt, bijvoorbeeld voordat je een fout meldt of omdat een extensie een nieuwere versie vraagt. Of je bent net bijgewerkt en wilt zien wat er veranderd is.

Nieuwe releases gebruiken `JJJJ.W.N`: ISO-weekjaar, ISO-weeknummer zonder voorloopnul en een volgnummer vanaf 0. Zo volgen `2026.43.0` en `2026.43.1` elkaar in dezelfde week op. Rond nieuwjaar telt het ISO-weekjaar: 1 januari 2027 valt nog in `2026.53`, 4 januari begint `2027.1`. Oudere releases gebruiken een maandnummer in het middelste deel.

Bijwerken werkt alleen in de desktop-app. De browserversie kent geen updater.

## Stappen

### Bijwerken als de app zelf meldt dat er een nieuwe versie is

1. Start de desktop-app. Bij het opstarten controleert de app op de achtergrond of er een nieuwe versie is. Is er geen nieuwe versie, of lukt de controle niet, bijvoorbeeld zonder internet, dan merk je niets.
2. Is er wel een nieuwe versie, dan opent het venster *Software-update*. Dat toont de *Huidige versie*, de *Nieuwe versie*, de melding *Er is een nieuwe versie beschikbaar* en onder *Wat is er nieuw* de tekst die bij de update hoort.
3. Sla je open projecten op.
4. Klik op *Downloaden & installeren*. De voortgangsbalk toont *Bezig met downloaden…*, met een percentage als de downloadgrootte bekend is. Zonder bekende grootte beweegt de balk zonder percentage. Daarna zie je *Installatie voorbereiden…* en *Bezig met installeren…*, zonder percentage. Tijdens het bijwerken kun je het venster niet sluiten.
5. Wacht tot de app zichzelf herstart. Tijdens de herstart kan *Herstarten…* verschijnen. Na de herstart gebruik je de nieuwe versie.

Vlak voordat de update wordt geïnstalleerd, legt de app nog een herstelsnapshot (voor crashherstel) van je open werk vast, zie [Herstellen na een crash](docs://howto-herstellen-na-een-crash).

### Zelf controleren op een nieuwe versie

1. Kies *Instellingen › Project › App-instellingen*. Je kunt ook *Bestand › App-instellingen* kiezen, of het tandwiel bovenaan.
2. Kies links de groep *Over de app*. Bij [Versie](settings://version) staat het nummer van je huidige versie.
3. Klik op *Controleren op updates*. Het venster *Software-update* opent en meldt *Bezig met controleren…*. Daarna staat er *Je gebruikt de nieuwste versie* of de melding dat er een nieuwe versie is, met dezelfde knop *Downloaden & installeren*.

In de browser doet deze knop niets bijzonders: het venster meldt meteen *Je gebruikt de nieuwste versie*, zonder dat de app iets controleert.

### Lezen wat er nieuw is

1. Start je de desktop-app voor het eerst in een andere versie dan de vorige keer, dan opent vanzelf een venster. Het heet *Je bent bijgewerkt!* Na een verse installatie opent het niet: de eerste start is geen update. Wil je het toch zien, gebruik dan de knop *Wat is er nieuw* (zie onder).
2. Bovenaan staat de sprong van de vorige naar de nieuwe versie. Bij de knop *Wat is er nieuw* staat alleen de nieuwe versie.
3. Heeft de app voor deze versie een samenvatting ingebouwd, dan zie je één hoofdpunt en vier kleinere punten. Bij het hoofdpunt kan een knop *Lees de gids* staan. Anders zie je alleen de versiesprong en wat hieronder staat.
4. Met *Volledige release notes* open je de changelog op GitHub. Slaagt dat niet, dan staat er *De release notes konden niet worden geopend.*
5. Onder *Deze update in cijfers* staan het aantal dagen sinds de vorige release, het aantal commits en het aantal toegevoegde regels code. Kan de app het verschil in grootte van het installatiepakket opzoeken, dan staat dat er ook. Elk cijfer staat er alleen als het beschikbaar is.
6. Klik op *Begrepen* om het venster te sluiten.

Wil je dit venster later nog een keer zien, dan kies je *Instellingen › Project › App-instellingen*, groep *Over de app*, bij [Versie](settings://version) de knop *Wat is er nieuw*. Het venster opent dan voor je huidige versie, zonder vorige versie.

## Valkuilen en wat de app dan doet

**Het bijwerken mislukt.** Het venster toont *Er ging iets mis bij het bijwerken* met de technische reden eronder, en de knop *Opnieuw proberen*.

**De app kan je open projecten niet bewaren.** Vlak voor het installeren maakt de app een herstelsnapshot van je open projecten. Lukt dat niet, dan installeert ze de update niet, en je projecten blijven open zoals ze waren. Wat het venster toont, hangt af van de oorzaak:

- **Het probleem zit in een project.** Het venster meldt *De update is niet geïnstalleerd omdat niet alle open projecten veilig konden worden bewaard. Los de problemen hieronder op en probeer opnieuw.*, met per project een regel en de reden, bijvoorbeeld *IFC-verwijzing ontbreekt: …*. Los het probleem op in het genoemde project, of sluit dat project, en klik op *Opnieuw proberen*.
- **De snapshot kan om een andere reden niet worden gemaakt of geschreven**, bijvoorbeeld omdat de schijf vol is. Het venster toont dan alleen *Er ging iets mis bij het bijwerken* met de technische reden, zonder lijst van projecten. Sla je projecten zelf op, los de oorzaak op, bijvoorbeeld door schijfruimte vrij te maken, en klik op *Opnieuw proberen*.

**Je hebt de app als .deb-pakket geïnstalleerd en de installatie lukt niet.** Het venster legt uit: *Werk handmatig bij door dit commando in een terminal uit te voeren, of download het nieuwste pakket.* Onder *Installatiecommando* staat het commando, met de knop *Commando kopiëren* (daarna staat er *Gekopieerd*). Met *Open downloadpagina* ga je naar de downloadpagina van de nieuwste versie.

**Je hebt de app via de Snap Store.** De app werkt zichzelf dan niet bij en controleert bij het opstarten ook niet. De Snap Store doet dat. In het venster staat *Deze versie wordt automatisch via de Snap Store bijgewerkt — je hoeft niets te doen.*

**Je gebruikt de AppImage (Linux).** De AppImage werkt zichzelf bij op dezelfde plek. Bij elke start zet de app ook zelf *Open Planner Studio* met het logo in het startmenu van je computer. Verplaats je het AppImage-bestand, dan wijst het menu-item na de volgende start naar de nieuwe plek. Heb je zelf al een menu-item met dezelfde naam gemaakt, dan laat de app dat staan.

**Er komt niets bij het opstarten.** Dat is normaal als je al de nieuwste versie hebt. De opstartcontrole meldt geen fouten. Wil je zeker weten of je actueel bent, dan controleer je zelf, zoals hierboven.

## Zie ook

- [Feedback geven](docs://howto-feedback-geven): meld een fout in de nieuwste versie.
