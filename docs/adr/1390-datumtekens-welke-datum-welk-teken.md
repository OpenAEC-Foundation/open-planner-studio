# Datumtekens: welke datum welk teken krijgt

Issue #1078, ontwerp goedgekeurd door de eigenaar op 1 december 2026. De instelling *Datumtekens* zet `A` achter een
werkelijke datum en `*` achter een datum met een constraint, in de kolommen Start en Einde van de takenlijst, de
Tabel en de tabelrapporten, zoals Primavera P6 en OPC dat doen. De regel staat op één plek: `dateMarkerFor` in
`src/utils/dateMarkers.ts`. Een paar keuzes daarin verrassen.

## Gevolgen

- **Het sterretje volgt de constraint, niet de berekening.** Zoals in P6 krijgt een datum het teken zodra er een
  constraint met een datum op die kant staat, ook als die constraint in de laatste berekening niet stuurde (een
  *Start niet eerder dan* vóór de vroegste start). Het teken hangt zo niet af van een verouderde berekening, en de
  tooltip noemt de constraint en haar datum, zodat de planner ziet of hij stuurt.
- **Welke kant.** *SNET*, *SNLT* en *MSO* tekenen de start, *FNET*, *FNLT* en *MFO* het einde (`CONSTRAINT_FIXES_SIDE`).
  *ASAP* en *ALAP* hebben geen datum en geen teken. De tweede constraint telt mee: hij legt evengoed een datum vast.
- **Een mijlpaal zonder duur heeft één moment.** Start en einde zijn dezelfde datum. Elke kant neemt eerst een
  constraint op die kant; staat daar geen, dan tekent een constraint op de andere kant ook deze kolom. Een mijlpaalvlag
  met duur (uit een MS Project-import) volgt de gewone regel per kant. De tooltip toont de datum van de constraint zoals
  de constraint-editor: naar de kant van de constraint, niet naar de soort mijlpaal (`constraintMarkerDate`).
- **Een werkelijke datum wint.** Is de start werkelijk, dan staat er `A`, ook bij een startconstraint; P6 doet hetzelfde.
  Welke datum werkelijk is, volgt `startIsActual`/`finishIsActual` (`src/utils/taskDates.ts`), dezelfde regel die de
  cel alleen-lezen maakt.
- **Geen constraintteken bij een samenvattingstaak (`isSummaryTask`, ook een lege WBS uit XER), een hammock of een handmatig geplande taak.** Hun datums volgen niet
  uit de constraint (de kinderen, de stuurtaken of de invoer), dus het teken zou iets beweren wat niet klopt.
- **Automatisch volgt de basis van het rekenprofiel** (`baseId === 'p6'`), dus ook een eigen profiel op P6-basis.
- **Alleen weergave.** Het teken is een eigen element naast de celtekst (`adornment` in `GridCell`, `marker` op een
  rapportkolom); tekst, kopieertekst en editortekst van de cel blijven de datum. Daarom zien kopiëren, CSV/XLSX, de
  celeditor en MCP het teken niet. Op het scherm is het teken CSS-inhoud (`::before` met `data-date-marker-glyph`), zodat
  ook een gewone tekstselectie in een tabelrapport alleen de datum kopieert. Kolommen passend maken telt het teken mee (`trailingWidth`), ook in een ingeklapte mijlpalenreeks (`taskGridAutoFitRows`); in de PDF wordt een
  datumkolom alleen breder als datum plus teken er niet in passen (`fitColumnsToHeaders` met de rijen).
