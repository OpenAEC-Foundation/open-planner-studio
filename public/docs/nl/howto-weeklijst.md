# De planning bijwerken uit een weeklijst

Vergelijk de lijst van je opdrachtgever met de open planning en neem alleen de gewenste wijzigingen over.

## Wanneer je dit nodig hebt

Je krijgt elke week een lijst met projectnummers, start, einde, fase en actiehouder. De brug staat deze week op een andere regel en begint twee weken later. De app zoekt de brug op projectnummer. Ook met een leeg project kun je beginnen.

## Stappen

1. Kies *Bestand › Importeren › Planning bijwerken uit een weeklijst* en dan *Bestand kiezen…*. Gebruik een CSV met komma's of puntkomma's of het eerste werkblad van een Excel-bestand (.xlsx). Zet unieke kolomkoppen op de eerste regel.
2. Kies bij *Sleutel in de lijst* bijvoorbeeld *Projectnummer*. Kies bij *Koppelen aan* het eigen tekstveld met dezelfde nummers of de WBS-code. Kies in een leeg project een nieuw tekstveld. Bewaar nummers zoals `0012` in Excel als tekst.
3. Koppel de kolommen voor de taaknaam, start en het einde. Kies voor *Fase* of *Actiehouder* een bestaand of nieuw tekstveld. Laat de overige kolommen op *Overslaan*. Na toepassen onthoudt de app de koppeling op dit apparaat per project, zolang lokale opslag beschikbaar is.
4. Kies *Vergelijken*. Van 2 naar 16 maart zie je als *+2 wk*. Vink per groep of regel uit wat je wilt houden zoals het is. Op dezelfde taak kun je de fase overnemen en de datums laten staan. Taken die ontbreken blijven in de planning.
5. Kies *Volledige back-up opslaan*. Controleer in de browser of je het bestand hebt ontvangen en vink dat aan. Zonder back-up kun je niets toepassen.
6. Kies *Toepassen*. Nieuwe taken en taken waarvan je de datums overneemt worden handmatig gepland. De app berekent de planning opnieuw. Relaties blijven bestaan, maar sturen de handmatige datums niet. Met Ctrl+Z draai je de hele bijwerking in één keer terug.

## Valkuilen en wat de app dan doet

- Een lege of dubbele sleutel in de lijst of de planning levert geen koppeling op. Kies een veld met unieke waarden. Bij nieuwe taken met WBS als sleutel gaat automatische nummering uit om hun codes te behouden.
- De app houdt `Memo` en `memo` apart. Staat er `MEMO` in de lijst en heb je beide velden, kies dan zelf het juiste veld.
- Gebruik bijvoorbeeld `2026-04-03`. Bij `03/04/2026` slaat de app de regel over totdat je via *Kolommen koppelen › Datumvolgorde* kiest of de dag of de maand vooraan staat.
- Lege cellen wissen niets. Voor een nieuwe taak zijn naam en beide datums nodig. Datums van gestarte of voltooide taken, verzameltaken, mijlpalen, hangmattaken en taken met onderbrekingen blijven staan.
- Is de planning sinds de vergelijking veranderd, vergelijk dan opnieuw. Met *Annuleren* sluit je het venster zonder de lijst toe te passen.

## Zie ook

- [Codes en eigen velden](docs://howto-codes-en-velden) om de nieuwe kolommen in de takenlijst te tonen.
- [Voortgang uit een spreadsheet importeren](docs://howto-voortgang-importeren) voor voltooiing en werkelijke datums.
