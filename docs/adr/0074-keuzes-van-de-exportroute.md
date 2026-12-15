# Keuzes van de exportroute

`exportAs` schrijft de planning naar formaten die anderen lezen: eerst doorrekenen, dan één bestand, dan de meldingen.
Afgezien van dat doorrekenen (`runCPM` als de planning verouderd is) verandert een export het document niet. Eén
uitzondering: een IFC-export die het eigen bestand van het
document overschrijft, legt de letterlijk geschreven kalenders vast in het document, zoals Opslaan
(`recordLiteralCalendarsWritten`). Daarom schrijft een IFC-export, ook die met de resourcebibliotheek, onder hetzelfde
schrijfslot als Opslaan als (`check-ifc-literaltimes-behoud.ts` 7). De andere formaten en het losse bibliotheekbestand
lopen door dezelfde schrijfrij (`runProjectFileWrite`): begon er tussen het lezen en het activeren van een startbestand
een schrijfbeurt, dan leest de app dat bestand opnieuw. Een paar keuzes per formaat verrassen zonder uitleg en staan
hier.

## Gevolgen

- Het voortgangsblad (`.xlsx`) zet de rijen in boomvolgorde (`flattenOrder`). De volgorde in de store is na een P6- of
  IFC-import "samenvattingen eerst", en dat is als rondgestuurd blad onleesbaar; de terugimport koppelt op OPS Task ID,
  dus de volgorde doet daar niet toe. Het blad krijgt een eigen naamsuffix, opent waar mogelijk in de downloadmap en
  komt niet in Recent.
- De CSV-export schrijft lag in uren met het uurteken van de app-taal als dat `u` of `h` is (eigenaarsbesluit
  2026-10-20); elk ander uurteken, bijvoorbeeld het Deense `t`, en een niet geïnitialiseerde i18next geven `u`
  (`parseableHourSuffix`). De export laadt `@/i18n/config` niet, want die raakt bij het laden `document` aan en breekt
  headless gebruik.
- De CSV-export schrijft voltooiing in hele procenten (`formatCompletionPercent`): een spreadsheet die de komma als
  duizendtalscheiding leest, maakt van `8,38` het getal 838.
- In de modus *Datums zoals opgeslagen* schrijft de CSV-export een as die het bronbestand niet vastlegde niet als
  verzonnen 0 of No (`unrecordedExportGate`).
- Na een geslaagde export komt hoogstens één verliesverslag; een bevestiging van een browserdownload blijft apart
  en toont, net als Opslaan als, de naam van de laatste download. De melding dat alleen de planning is geëxporteerd
  hoort bij het verslag van dat document en formaat, ook als het verslag geen andere melding bevat.
  Bij XER en P6 XML vormt de formaatspecifieke verliesmelding, als die er is, de kop. Bij andere formaten noemt de
  kop XER-broninformatie alleen bij XER-herkomst; anders is de verliesmelding algemeen (#554). Andere waarschuwingen
  en het profieladvies komen als detailregels in hetzelfde verslag, met hun aantallen en eigen gidslinks.
  Een herhaalde export uit hetzelfde document in hetzelfde formaat ververst het verslag in plaats van het te stapelen,
  zonder herhalingsteller en met de leestijd die past bij de huidige inhoud. Een geslaagde export zonder meldingen
  sluit het vorige verliesverslag voor dat document en formaat. Als het opstellen van een waarschuwing mislukt,
  worden de al verzamelde waarschuwingen alsnog getoond: het bestand is dan al geschreven.
- Een geannuleerde dialoog is geen export: geen melding en geen waarschuwingen in het resultaat. Bij de export met de
  resourcebibliotheek is het annuleren van het tweede bestand ook geen voltooide export, maar het projectbestand staat
  er dan al, en een download daarvan is op dat moment al gemeld.
