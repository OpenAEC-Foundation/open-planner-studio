# Toewijzingen in IFC: de relatie is de bron, de vensters volgen de toewijzingssleutel

De koppeling tussen taak en resource staat in het bestand op één plek: `IFCRELASSIGNSTOPROCESS`. Er is geen tweede
opslag. De lezer bouwt elke toewijzing uit die relaties en projecteert ze daarna terug op `task.resourceIds`
(`reconstructResourceIds`), in de volgorde waarin ze voor het eerst voorkomen en zonder dubbelen. Dezelfde resource
twee keer in `RelatedObjects` is twee toewijzingen (zie "Bekende afwijking" in `docs/ifc-round-trip.md`). De
metadata per toewijzing (`OPS_Assignments` met tempo en curve, `OPS_Timephased` met venster, curvewaarden, werk en
bedrag) is per taak gesleuteld als `<resource-GlobalId>#<index>`, met de index over alle toewijzingen van de taak in
de volgorde van de writer. De instelling voor iedere herhaling van dezelfde resource komt uit de bestaande
wachtrij. De exacte sleutel van die instelling wijst het bijbehorende werkvenster aan. Daardoor behoudt een
latere toewijzing haar venster ook wanneer een eerdere toewijzing leeg is of verschillende resources binnen
een relatie van volgorde wisselen.

Bij een kale of ontbrekende instelling kan de gelezen taakpositie het venster aanwijzen zolang de gebruikte
genummerde instellingen met die positievolgorde overeenkomen. Voor een resource zonder genummerde instellingen
blijft de bestaande volgorde bruikbaar wanneer iedere rij precies één afzonderlijk venster heeft en de
vensters in die volgorde bij de al vastgestelde posities passen.

Als een venster geen eenduidige rij heeft, weigert de lezer het bestand met `assignment-windows` voordat het
een opslagdoel kan worden. Twee spellingen van dezelfde numerieke positie kunnen één venster beschrijven.
Dat kan alleen als alle rijen van de resource al een venster hebben en de lezer in dezelfde eigenschappenset
een gelijkwaardig venster op die positie heeft gekoppeld.

## Gevolgen

- `OPS_Assignments` schrijft voor elke toewijzing een record, dus daar loopt de wachtrij per resource gelijk met de
  relatie.
- `OPS_Timephased` slaat een toewijzing zonder venster, curvewaarden, werk, begroot tempo of bedrag over. Bij het
  lezen blijven rijen zonder venster leeg. Overgebleven vensters worden alleen bij voldoende aanwijzingen gekoppeld.
- Een propertynaam die op `#<getal>` eindigt, is de nieuwe vorm: `#` komt niet voor in een IFC-GlobalId. Een kale
  GlobalId als propertynaam is de vorm van oudere `OPS_Assignments`: hooguit één meta per resource op een taak (de
  laatste wint). `OPS_Timephased` kent geen oude vorm.
- Ontbreekt de meta, dan geldt tempo 1 en geen curve. `'UNIFORM'` leest terug als geen curve, omdat de writer een
  toewijzing zonder curve als `'UNIFORM'` schrijft; zo komen beide gelijk terug.
- Werkgetallen, begroot tempo en bedrag uit de JSON tellen alleen als ze eindig en niet negatief zijn; anders vallen
  ze weg, nooit `NaN` in de state.
- Na het lezen worden kostenresources (#815) en hun toewijzingen schoongemaakt met `clearCostResourceFields` en
  `normalizeAssignmentForResource` uit `src/types/resource.ts`, want een bestand van een andere schrijver kan ze toch
  werkvelden geven.
- Toets: `check-ifc-roundtrip.ts` doorloopt alle schrijfbare IFC-schema's met herhaalde resources, herordende
  relaties en ontbrekende instellingen. De opslagproef volgt Openen, Opslaan als en heropenen en controleert
  de weigering van een onzekere koppeling.
