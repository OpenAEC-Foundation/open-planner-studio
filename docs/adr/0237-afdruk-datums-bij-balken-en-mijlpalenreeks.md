# Datums bij de balken en de mijlpalenreeks op papier (#868)

Issue #868 bracht twee keuzes voor de Gantt-afdruk. Datums bij de balken zijn een eigen rapportoptie
(`PrintOptions.showBarDates`, standaard uit), los van de knop op het scherm (besluit Ethan 14-11-2026). Het gedrag staat
in de gids `ref-rapporttypes.md` en in `check-print-bar-dates.ts`; de datumtekst is die van de kolommen Start en Einde
(`taskOwnCellTexts`). Een ingeklapte mijlpalenreeks (`ViewRow` met `kind: 'milestones'`) staat op papier uitgeklapt,
elke mijlpaal op een eigen rij (`buildPrintRows`). Voor
dat laatste vond ik geen toets.

## Gevolgen

- Sinds #1259 (besluit Ethan 30-11-2026) is er per balk één label: *naam | begin tot einde* (`barDateText` en de
  plaatsing in `src/engine/renderer/barDateLabel.ts`, gedeeld met het scherm). Links van de balk staat niets, zodat
  binnenkomende relatielijnen vrij blijven. Alles of niets: past het hele label (naam, scheiding, datums en de marge)
  in een taakbalk, dan staat het erin, de naam links en de datums rechts; anders staat het hele label rechts achter de
  balk. Scherm en afdruk kiezen dat met dezelfde functie (`placeInsideBar`, met de vlakken uit `labelRegions`): elk
  stuk (naam, scheiding, datums) moet op een getekend deel van de balk staan, nooit over een pauze
  van een gesplitste balk. De randen van de balk zijn daarbij die van het zichtbare getekende deel: loopt een balk
  over de rand van het beeld (een verschoven scherm, een tijdvak op papier), dan staat het label tegen die rand; ligt
  er een pauze aan de rand, dan begint het zichtbare deel bij het volgende stuk. Het scherm knipt een stuk op de grens van voortgang of kleur en geeft elk deel de
  leesbare kleur; `Draw2D` kent geen clip, dus op papier moet elk stuk op één kleur staan (niet over de
  voortgangsgrens of een kleurwissel) en krijgt het de tekstkleur van die kleur. Een samenvattingsbalk, een hammock
  en een mijlpaal dragen het label altijd erachter.
- Een taak die op één dag begint en eindigt krijgt één datum (`barDateText` vergelijkt de dag apart van de tijd);
  draagt begin of einde een tijd, dan volgen beide tijden, ook die op de werkdaggrens (`05-01-2026 10:00 tot 14:00`).
  Gelijke tijden vergelijkt `barDateText` in minuten, niet als tekst. Het einde van de dag is `24:00`; in de
  12-uursnotatie zou dat `12:00 AM` zijn, gelijk aan het begin van de dag, dus staat het daar als `12:00 AM` op de
  volgende datum (`01-06-2026 12:00 AM tot 02-06-2026 12:00 AM`).
- Met datums aan en zonder tijdvak reserveert de render alleen een strook achter de tijdas (`barDateReservePx`), voor
  de datums van de laatste balk: de breedte van de kolommen Start en Einde samen. De strook is in px, niet in dagen,
  zodat ze niet van de breedte per dag afhangt; dat houdt de wissel van *Passend maken* naar de overgenomen *Vaste
  schaal* (ADR 0234) zonder sprong in de breedte. `check-print-bar-dates.ts` (de jaarplanning) vergelijkt die twee
  breedtes, op de kalender- en de werkdagas. Is de strook meer dan de helft van de beschikbare breedte, dan vervalt hij.
- Het label achter de balk begint direct achter de balk (`barEndX`), niet achter de spelingsband: daar zou het een
  ander einde suggereren. Het label moet met de volledige naam op hetzelfde vel passen als waar het begint
  (`placeBarLabel` met de vensters van `timelineSheetWindows`, dezelfde als de paginering); een label in de balk ook. Een
  naam wordt nooit ingekort om de datums te laten passen: past het niet, dan staat alleen de naam er, op het vel waar hij
  begint en binnen de naamgrens van het scherm (260 px, 200 px voor een mijlpaal, geschaald met de lettergrootte), zo
  nodig afgekapt (`nameRoomAfterBar`, met dezelfde vensters). Zonder datums kan een naam die rechts niet
  past naar links (`drawBarLabel`). De datums staan in de gedempte tekstkleur op 8 px bij 100%, de naam op 9 px, de
  scheiding in de lichte randkleur. In een rechts-naar-links-taal is het label gespiegeld: de datums links, de naam rechts.
