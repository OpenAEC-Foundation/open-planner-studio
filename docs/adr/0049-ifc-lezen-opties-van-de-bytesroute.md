# De bytes-route geeft de keuzes van de scanner aan de IFC-lezer door

Met de flag `ifcForeignContent` leest elke IFC-openroute bytes via `foreign/ifcBytesRoute.ts`: de scanner deelt het
bestand in en kiest de planning (`selectPlanning`). De lezer mag daarna niet zelf iets anders als planning zien dan
die indeling, anders lopen indeling en lezer uiteen. De route geeft daarom haar keuzes mee als leesopties in
`IfcReadOptions`, in plaats van dat de lezer ze opnieuw afleidt. Zonder deze opties gebruikt `readIFC` de gewone
leesroute en stelt hij zo nodig zelf de tekstgrenzen vast. Ontwerp: `docs/superpowers/specs/2026-11-07-gebouwmodel-behouden-ifc-ifcx-design.md`
§4.2 tot en met §4.4 en §4.9.

## Gevolgen

- `literalStepQuotes` legt de quotegrenzen van de scanner vast. Openen en de herlezingen bij opslaan gebruiken die
  grenzen, ook als de tekstgrammatica anders zou kiezen. Bij een `\S\`-apostrof negeert de herkenning dezelfde
  stuurtekens als de STEP-lexer. De herkomst van de entiteit bepaalt welke tekstgrenzen gelden. Als de lezer
  die grenzen zelf moet bepalen, blijft de scan binnen dezelfde limiet van 300 MiB. Bij onbeslisbare grenzen
  weigert het openen. Ook met gemengde tekstgrenzen eindigt de gewone leesroute bij de eerste `ENDSEC`, met of
  zonder commentaar vóór de puntkomma. Voor het decoderen van een tekst met afwijkende quotegrenzen tellen
  alleen eigenaar, toepassing en verwijzingen binnen de gegevenssectie die de gewone lezer opent.
- `literalStepIds`: de codering per entiteit. De lezer decodeert de STEP-strings van elke entiteit die hier niet in
  staat. De keuze voor het hele bestand vervalt dan: zonder deze optie leest de lezer een eigen bestand met versie
  `'0.1'`, en een oud bestand met `OPS_`-psets zonder `IFCAPPLICATION` van OPS, letterlijk en de rest gecodeerd (ADR
  0041).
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
