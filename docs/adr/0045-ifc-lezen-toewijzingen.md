# Toewijzingen in IFC: de relatie is de bron, de vensters volgen de toewijzingssleutel

De koppeling tussen taak en resource staat in het bestand op één plek: `IFCRELASSIGNSTOPROCESS`. Er is geen tweede
opslag. De lezer bouwt elke toewijzing uit die relaties en projecteert ze daarna terug op `task.resourceIds`
(`reconstructResourceIds`), in de volgorde waarin ze voor het eerst voorkomen en zonder dubbelen. Dezelfde resource
twee keer in `RelatedObjects` is twee toewijzingen (zie "Bekende afwijking" in `docs/ifc-round-trip.md`). De
metadata per toewijzing (`OPS_Assignments` met tempo en curve, `OPS_Timephased` met venster, curvewaarden, werk en
bedrag) is per taak gesleuteld als `<resource-GlobalId>#<index>`, met de index over alle toewijzingen van de taak in
de volgorde van de writer. Bij een volledige reeks genummerde records volgt de lezer per resource de wachtrij uit
`OPS_Assignments`. De sleutel van elk record wijst het bijbehorende venster aan, ook als een relatie verschillende
resources in een andere volgorde bevat. De lezer reserveert unieke exacte koppelingen, ook als de records uit
verschillende eigenschappensets komen. Als iedere toewijzing van een resource een venster heeft en de oplopende nummerreeksen
verschillen, kan de lezer beide reeksen in hun volgorde binnen die resource koppelen.

Bij ontbrekende nummers gebruikt de lezer samen de indices uit `OPS_Assignments` en `OPS_Timephased.Windows`.
Dekt die reeks alle toewijzingen van een resource, dan geldt de volgorde van die indices. Dat omvat een losse
toewijzing met één venster. Als alleen één resource nog posities mist en de posities voor de hele taak eenduidig zijn,
krijgt die resource ook de onbezette posities. In andere gevallen plaatst de lezer de bekende indices in numerieke
volgorde op de rijen van die resource. Een overeenkomst met de gelezen relatiepositie krijgt voorrang als alle
volgende indices daarna nog passen. Dekt een compacte vensterreeks de gelezen rijen, dan kan een oudere
genummerde toewijzing nog tempo en curve leveren zonder dat haar oude index de gekozen vensterpositie vervangt.
De lezer reserveert de passende toewijzingen, plaatst overgebleven genummerde records in hun wachtrijvolgorde
en gebruikt de kale sleutel pas voor de resterende rijen. Een onverenigbare volgorde weigert de invoer.

Na hernummering kunnen ongebruikte genummerde kostenrecords van dezelfde taak de oude posities bewijzen. Als alle
posities gelijk blijven of de volledige oude reeks instellingen voor elke resource met vensters elk venster exact
koppelt, blijft die koppeling gelden. Een kale sleutel op een andere resource zonder venster verandert dat niet.
Anders toetst de lezer de huidige en de oude vensterposities voor de hele taak. Een werkvenster claimt de positie
voor zijn resource,
ook met een kale sleutel of zonder toewijzingsmetadata. De genummerde metadata kan per resource huidige of oude
posities gebruiken. Een positie die onder beide lezingen bij dezelfde resource hoort, staat vast. De volgorde in
de relatie vult alleen nog vrije posities. Waar twee lezingen voor genummerde metadata passen, krijgt de reeks
met de genummerde rijen vóór de kale rijen voorrang. Botsende koppelingen geven een leesfout. Een losse
kostenresource in de projectbibliotheek is geen bewijs.
Hebben alle overgebleven rijen samen de volledige reeks huidige instellingen en vinden alle vensters daarin een
exacte sleutel, dan geldt die huidige koppeling ook met achtergebleven instellingen van een verwijderde kostenrij.

Voor vensters gaat een unieke exacte sleutel voor op een unieke numerieke overeenkomst zonder voorloopnullen.
Binnen een eigenschappenset kunnen twee spellingen van een index naar hetzelfde venster verwijzen als ook de
werkgegevens gelijk zijn. Rond een vaste koppeling kunnen zulke gelijke records een vrije, afzonderlijk
genummerde rij aan beide kanten krijgen, tot aan de volgende vaste koppeling.
De lezer verdeelt de records over alle beschikbare vrije rijen samen en behoudt zo veel mogelijk vensters.
Bij eenzelfde aantal krijgt de verdeling die het vaakst de voorkeurskant uit de bronvolgorde volgt voorrang.
Kunnen dan verschillende werkgegevens op dezelfde rij terechtkomen, dan volgt een leesfout. Een overblijvende
spelling zonder vrije rij deelt het bestaande venster. Een kale sleutel elders verandert dit bereik niet.
Verschillende gegevens blijven afzonderlijke records. Blijven precies één rij en
één venster voor dezelfde resource over, dan krijgt die rij het venster als het in de volgorde van de al gekoppelde
indices past. Bij meerdere overgebleven rijen worden alleen rijen zonder genummerde toewijzing aangevuld, in
volgorde tussen de vaste koppelingen.
Elke eigenschappenset telt per taak één keer, ook als twee relaties ernaar verwijzen. Afzonderlijke sets blijven
afzonderlijke bronnen, ook als ze naar dezelfde Windows-property verwijzen. Herhaalde vensters en hun gelijkwaardige
spellingen gaan samen in bronvolgorde naar de vrije rijen. Een afzonderlijk venster krijgt voorrang op een extra
spelling. Bij evenveel bewaarde vensters volgt een leesfout als er op dezelfde vrije rij verschillende werkgegevens
kunnen komen. Ook als de afzonderlijke vensters alle vrije rijen vullen, mag de keuze tussen spellingen
de werkvolgorde niet veranderen. Alleen koppelingen op een unieke sleutel begrenzen de plaatsing rond een vaste koppeling.
Na de genummerde rijen krijgt de enige nog vrije rij één kopie als alle overgebleven spellingen hetzelfde al gekoppelde
venster beschrijven. Dat geldt voor een rij met een kale sleutel. Een rij zonder toewijzingsmetadata krijgt de kopie
alleen als de andere rijen door hun genummerde instellingen exact of via een unieke numerieke overeenkomst aan
hun venster zijn gekoppeld.
Ook rijen met een kale sleutel of zonder instellingen kunnen gelijkwaardige vensters krijgen tussen twee
genummerde koppelingen of aan weerszijden van de eerste en laatste koppeling. Aan de buitenkant vullen
vensterkopieën eerst de genummerde rijen, tenzij er meer kopieën dan zulke rijen beschikbaar zijn. Bij een
exacte of unieke numerieke positieovereenkomst kan ook een kale sleutel de vaste koppeling leveren voor rijen die
dezelfde sleutel delen. Alleen spellingen uit dezelfde eigenschappenset met dezelfde werkgegevens delen dan een index.
Vullen meerdere overgebleven spellingen van één venster alle vrije rijen exact, dan kunnen die rijen ook
zonder instellingen aan een vaste positie grenzen. Eén overgebleven spelling en één vrije rij zonder
instellingen leveren op zichzelf geen bewijs voor een tweede venster. Heeft het venster meerdere exacte
genummerde koppelingen, dan kan een overgebleven kopie aan elke koppeling grenzen. Zij vult de eerste passende
genummerde rij. Concurrerende kopieën worden samen verdeeld over de rijen die per gat in aanmerking komen,
ook over rijen zonder nummer. Twee vaste koppelingen mogen een gat begrenzen
als elke koppeling rust op een genummerde instelling of een unieke positieovereenkomst. Aan het begin of het
einde kunnen meerdere gelijkwaardige kopieën ook een deel van de vrije rijen naast een unieke positieovereenkomst
vullen. De genummerde rijen krijgen voorrang, gevolgd door de dichtstbijzijnde rijen zonder nummer. De beide
kanten van een vaste positie delen de beschikbare kopieën. De vaste koppelingen houden hun werkgegevens.
De lezer bewaart zo veel mogelijk vensters en gebruikt de voorkeurskant uit de bronvolgorde bij een gelijk aantal.
Bij de overige gaten moet de lezer rijen met en zonder nummer samen volledig en eenduidig kunnen vullen.
De lezer verdeelt de kopieën over aangrenzende gaten samen. Kan één kopie naar twee aangrenzende vrije rijen,
dan volgt ze de voorkeurskant uit de bronvolgorde en blijft de andere rij leeg. Staat een paar vaste koppelingen
in omgekeerde bronvolgorde, dan moeten beide leesrichtingen dezelfde werkgegevens opleveren.
Zijn er meer genummerde rijen dan passende vensters, dan vult de lezer de eerste vrije rijen en blijven de
andere leeg. Kan de lezer een afzonderlijk bewaard venster niet eenduidig plaatsen, dan weigert hij de invoer
met `assignment-windows`. Na verdeling controleert de lezer alle oorspronkelijke vensterrecords. Een
overtollige spelling mag alleen vervallen als een gelijkwaardig venster uit dezelfde eigenschappenset
op dezelfde genormaliseerde index is behouden.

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
  relaties, ontbrekende metadata en verschillende schrijfwijzen voor dezelfde index. De invoer gaat ook opnieuw
  door opslaan en heropenen.
