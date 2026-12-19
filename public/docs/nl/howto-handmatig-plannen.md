# Een taak handmatig plannen

Doel: een taak op een vaste plek in de tijd zetten, zodat relaties, constraints en de kalender hem niet meer verschuiven, en hem later weer automatisch laten plannen.

## Wanneer je dit nodig hebt

De leverancier van de kozijnen heeft een vaste leverweek toegezegd, of de opdrachtgever wil een overleg op een afgesproken dag. Zo'n taak moet blijven staan, ook als het werk ervoor uitloopt. Een **handmatig geplande** taak houdt zijn start en einde. Taken die erop wachten, rekenen wel vanaf zijn datums.

## Stappen

1. Selecteer de taak, of meerdere taken tegelijk.
2. Zet ze op handmatig via een van de routes hieronder.
3. De taak houdt de start en het einde die hij op dat moment had. Druk op **Bereken** (F5): de taak blijft staan, ook als een voorganger nu later eindigt.

De routes naar *Handmatig*:

- Op het lint: *Planning › Planningswijze › Handmatig*.
- Rechtsklik op een taak in de takenlijst, de Gantt of de tabel en kies *Planningswijze › Handmatig plannen*. Dit geldt voor hetzelfde bereik als de andere items in dat menu.
- Vink *Handmatig gepland* aan in het paneel *Eigenschappen* (één taak).
- Zet in de tabel de kolom *Handmatig gepland* onder *Planning* aan. Een lege cel betekent automatisch, ook als je plakt.

Start, duur en einde van een handmatige taak blijven bij elkaar. Typ of plak je een ander einde, dan past de duur zich aan. Verander je de duur of de start, dan schuift het einde mee en blijft de duur gelijk.

Weer automatisch: kies *Planning › Planningswijze › Automatisch*, of *Planningswijze › Automatisch plannen* in het contextmenu, of zet het vinkje uit. Na **Bereken** volgt de taak weer zijn relaties, constraints en kalender. Zijn start blijft het vertrekpunt, zijn duur bepaalt het einde.

Een selectie omzetten is één stap: *Ongedaan maken* (Ctrl+Z) zet alle taken tegelijk terug.

In de Gantt staat een handmatig geplande taak tussen twee rechte haken in de tekstkleur, op het scherm en op de afdruk. Bij een mijlpaal staan de haken om het ruitje. Vallen mijlpalen op één dag samen in één ruitje, dan krijgt dat ruitje haken zodra er minstens één handmatig gepland is.

Voorbeeld: *Kozijnen leveren* staat na *Ruwbouw* op maandag 8 juni. Je zet hem op handmatig. Loopt *Ruwbouw* drie werkdagen uit, dan blijft *Kozijnen leveren* na **Bereken** op 8 juni staan. *Kozijnen plaatsen*, dat op de levering wacht, begint nog steeds na 8 juni.

## Valkuilen en wat de app dan doet

**Een samenvattingstaak of hammock.** Die volgen andere taken en kunnen niet handmatig gepland worden. In *Eigenschappen* is het vinkje dan uitgeschakeld met de reden eronder, in de tabel is de cel alleen-lezen. Zit er een in je selectie, dan zet de app de andere taken wel om en meldt bijvoorbeeld *'Afbouw' is een samenvattingstaak en kan niet handmatig gepland worden.* Zet de taken onder de fase op handmatig. Een samenvattingstaak die al handmatig gepland was (uit een import) kun je wel op automatisch zetten.

**Een handmatige taak wordt een fase of hammock.** Krijgt een handmatig geplande taak haar eerste subtaak, door toevoegen of inspringen, dan zet de app haar in dezelfde stap op automatisch: een fase volgt haar subtaken. De app meldt dat. Maak je er een hammock van, dan gaat handmatig plannen ook uit. *Ongedaan maken* zet beide terug.

**Een handmatige taak loopt achter op zijn voorganger.** De app verschuift de taak niet, ook niet als zijn voorganger nu later eindigt dan hij begint. Kijk na **Bereken** of de datums nog kloppen, of zet de taak weer op automatisch.

**Constraints tellen niet.** Een constraint op een handmatig geplande taak blijft bewaard, maar telt pas weer als je de taak op automatisch zet.

**Exporteren.** Het IFC-projectbestand bewaart de markering. Een formaat dat haar niet kent, schrijft een handmatige taak als gewone taak met de berekende datums, en de app meldt na de export dat er gegevens verloren gaan. Zie [Exporteren](docs://howto-exporteren).

## Zie ook

- [Relaties leggen](docs://howto-relaties-leggen): welke taken op deze taak wachten.
- [Een constraint of deadline zetten](docs://howto-constraint-deadline-zetten): een andere manier om een datum vast te leggen, die wel met de berekening meedenkt.
- [Rechtermuismenu's](docs://ref-contextmenus): wat het bereik van een rechtsklik is.
