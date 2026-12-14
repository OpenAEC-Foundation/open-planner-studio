# De bytes-route geeft de keuzes van de scanner aan de IFC-lezer door

Met de flag `ifcForeignContent` leest elke IFC-openroute bytes via `foreign/ifcBytesRoute.ts`: de scanner deelt het
bestand in en kiest de planning (`selectPlanning`). De lezer mag daarna niet zelf iets anders als planning zien dan
die indeling, anders lopen indeling en lezer uiteen. De route geeft daarom haar keuzes mee als leesopties in
`IfcReadOptions`, in plaats van dat de lezer ze opnieuw afleidt.
Ontwerp: `docs/superpowers/specs/2026-11-07-gebouwmodel-behouden-ifc-ifcx-design.md`
§4.2 tot en met §4.4 en §4.9.

## Gevolgen

- De route geeft geen tekstcodering mee. Elke STEP-string leest als gewone ISO 10303-21, in de scanner en in de
  lezer, met één decoder (`stepLexical.ts`). Oude letterlijke OPS 0.1-tekst leest dus ook gewone STEP (besluit van
  de eigenaar, 2026-12-03). De gewone lezer stopt bij het eerste `ENDSEC;` na weglaten
  van commentaar. Bij `ENDSEC ;` met echte witruimte leest hij door.
- `planningTaskStepIds`: de taken van `selectPlanning` als STEP-ids. De lezer leest precies die taken, in plaats van
  zelf de bomen onder een baselineschema uit te sluiten (ADR 0044). Met deze optie kiest de lezer ook de eigen
  owner history voor auteur en bedrijf (zie *Auteur en bedrijf* in `.claude/rules/tauri-ifc.md`).
- `stepIdsOut`: de lezer vult de kaart domein-id naar STEP-id, met dezelfde sleutels als `ifcGlobalIds`
  (`ifcObjectSeed`: `task`, `res`, `seq`, `cal`, `proj`, `wp`, `ws`; de projectkalender als `cal:cal-default`) en
  dezelfde keuzes: het eerste project, het eerste werkplan, het eerste werkschema dat geen baseline is. Ook objecten
  zonder GlobalId staan erin.
- `projectDataInSettings`: het `IfcProject` is niet het project van de planning (het hoort bij het model). Naam en
  omschrijving in `OPS_ProjectSettings` winnen dan van het `IfcProject`, ook leeg (NominalValue `$`); zonder de
  property blijft wat het `IfcProject` gaf. Auteur en bedrijf leest de bytes-route altijd uit die pset als ze er
  staan; deze optie houdt die lezing ook zonder planningsselectie.
- `projectTimestampFallback` (alleen interne merge-herlezingen) staat bij *Vergelijkingsklok* in
  `.claude/rules/tauri-ifc.md`.
- Toetsen: `check-ifc-foreign-open.ts`, `check-ifc-lexical-boundaries.ts`, `check-ifc-foreign-preserve.ts`.
