# Tabelkolommen

De takentabel heeft 87 vaste kolommen, plus een kolom per activity code en eigen veld van het project en acht kolommen per baseline. In dit artikel staat per kolom wat hij toont, of je hem kunt bewerken en in welke vorm de waarde staat. Hoe je kolommen kiest en ordent, staat in [Tabelkolommen aanpassen](docs://howto-tabelkolommen-aanpassen).

## Waar je kolommen kiest

De takentabel naast de Gantt en de tabel op het tabblad *Tabel* hebben elk hun eigen kolomkeuze. Het plusje rechts in de kop opent de kolomkiezer (venstertitel *Kolom kiezen*); op *Tabel* kan het ook met *Tabel › Kolommen › Kolommen…*. In de kiezer staan de kolommen per categorie: *Taak*, *Planning*, *Beperkingen*, *Relaties*, *Resources*, *Voortgang*, *Berekend*, *Baseline*, *Aangepast* en *Technisch*. Je zoekt op naam, en bovenaan staat *Laatst gebruikt*. *Herstel standaard* zet de standaardkolommen terug.

Standaard toont de tabel naast de Gantt *WBS*, *Taaknaam* en *Duur*. De tabel op het tabblad *Tabel* toont *WBS*, *Taaknaam*, *Duur*, *Start*, *Einde*, *Werksoort*, *Kritiek*, *Totale speling* en *Voortgang*, plus een kolom per activity code en eigen veld van het project.

## Hoe je waarden leest en bewerkt

- **Berekende kolommen** — de kolommen in de categorie *Berekend* en een aantal andere zijn alleen-lezen: ze komen uit de berekening. Probeer je een alleen-lezen cel te bewerken, dan zegt de app *Deze berekende kolom kan niet worden bewerkt.* Die tekst is de algemene melding voor elke alleen-lezen cel, ook als de kolom niet berekend is. Zijn ze verouderd omdat je iets wijzigde, dan staat er *verouderd* bij tot je *Bereken* drukt.
- **Datums** — staan in de notatie die je koos onder *App-instellingen*, groep *Notatie*, bij [Datumnotatie](settings://dateNotation).
- **Duren en speling** — een duur staat in de eenheid van de taak (`5d`, `12u`), of volgens [Duurweergave](settings://durationDisplay) in dezelfde groep (*Automatisch (eigen eenheid per taak)*, *Altijd dagen* of *Altijd uren*). Speling staat in werkdagen met twee decimalen en het decimaalteken van je taal.
- **Ja/Nee** — een ja/nee-waarde staat als *Ja* of *Nee*; een lege waarde als een streepje (—).
- **Bewerken** — typ of kies een waarde. Een ongeldige waarde wordt geweigerd met een reden onder de cel, bijvoorbeeld *Voer een geldige duur in, zoals 5d of 8u.* of *Voer een percentage tussen 0 en 100 in.* Plakken van een blok cellen werkt cel voor cel; alleen-lezen cellen worden overgeslagen en de app meldt hoeveel.

## Datumtekens

Met [Datumtekens](settings://dateMarkers) aan staat achter een datum in *Start* en *Einde* een klein grijs teken, zoals in Primavera P6:

- `A` — een werkelijke datum, ingevoerd als voortgang. Achter *Start* bij een gestarte taak, achter *Einde* bij een voltooide taak.
- `*` — de datum heeft een constraint. *Start niet eerder dan*, *Start niet later dan* en *Moet starten op* zetten het teken achter *Start*; *Eindig niet eerder dan*, *Eindig niet later dan* en *Moet eindigen op* achter *Einde*. Dat geldt ook voor de tweede constraint. *Zo vroeg mogelijk* en *Zo laat mogelijk* hebben geen datum en geen teken. Een mijlpaal zonder duur heeft één moment: een constraint op de andere kant tekent ook de datum die zelf geen constraint heeft, dus met alleen *Moet eindigen op* staat het teken achter beide datums.

Een werkelijke datum wint: een gestarte taak met *Moet starten op* toont `A` achter *Start*. Een samenvattingstaak, een hammock en een handmatig geplande taak krijgen geen constraintteken, want hun datums volgen niet uit de constraint.

Wijs je het teken aan, dan zegt een tooltip wat het betekent, bijvoorbeeld *Werkelijke start, ingevoerd als voortgang* of *Constraint op deze datum: Start niet eerder dan (SNET), 12-03-2027*. De tooltip van de kolomkop geeft de legenda: `A = werkelijke datum · * = constraint`. Dezelfde tekens staan in de kolommen *Start* en *Einde* (en *Prognose-einde*) van de tabelrapporten, op het scherm en in de PDF, met de legenda als voetnoot onder het rapport.

Het teken hoort niet bij de datum zelf: kopiëren (ook een selectie in een tabelrapport), de export naar CSV of Excel, de celeditor en de AI-assistent zien alleen de datum. *Kolommen automatisch aanpassen* rekent het teken mee in de breedte van de kolom. De Gantt verandert niet.

Standaard staat de instelling op *Automatisch*: aan bij een project met het rekenprofiel *Primavera P6* (een geïmporteerd P6-bestand krijgt dat profiel), anders uit. Kies *Altijd aan* of *Uit* om dat vast te zetten.

## Taak

- **Taaknaam** — de naam van de taak. Bewerkbaar; verplicht. Een samenvattingstaak staat vet, met een lichte achtergrondtint op de naamcel; een mijlpaal staat vet in de mijlpaalkleur (dezelfde kleurfamilie als de mijlpaal in de Gantt). Een gewone taak blijft ongewijzigd. Dat is alleen opmaak: selecteren, slepen en bewerken werken hetzelfde.
- **Beschrijving** — de beschrijving. Bewerkbaar; vrije tekst.
- **WBS** — de WBS-code. Bewerkbaar en verplicht, maar alleen-lezen zolang *WBS auto* aan staat.
- **Werksoort** — de werksoort (*Bouw*, *Installatie*, *Sloop*, *Logistiek*, *Keuring/Inspectie*, *Verplaatsing*, *Renovatie*, *Onderhoud* of *Overig*), of de naam van de eigen werksoort uit het project. Bewerkbaar met een keuzelijst waarin ook de eigen werksoorten van het project staan. Sorteren op deze kolom volgt de namen zoals ze in je taal staan.
- **Eigen werksoort** — de eigen werksoort uit het project, of een streepje. Bewerkbaar met een keuzelijst van de eigen werksoorten van het project.
- **Kleur** — de bewaarde kleur van de taak, als kleurcode zoals `#1a73e8`. Bewerkbaar met een kleurkiezer. Hij wordt in het IFC-bestand bewaard, maar geen balk of rapport gebruikt hem; balkkleuren stel je in bij *Beeld › Balken › Balkkleuren*.
- **Aantekeningen** — de aantekeningen als `✓ tekst; ○ tekst`. Bewerkbaar zolang er hoogstens één aantekening is (je bewerkt dan de tekst ervan); bij meer aantekeningen alleen-lezen.

## Planning

- **Mijlpaal** — of de taak een mijlpaal is. Bewerkbaar. Aanzetten maakt de duur 0; de app weigert het bij een samenvattingstaak en bij een taak met toewijzingen.
- **Soort mijlpaal** — *Startmijlpaal* of *Eindmijlpaal*, of een streepje voor automatisch. Alleen bij een mijlpaal te bewerken.
- **Verplichte mijlpaal** — de vlag *Verplicht (contractueel)*. Alleen bij een mijlpaal te bewerken.
- **Nivelleerprioriteit** — een geheel getal van 0 tot 1000, standaard 500. Bewerkbaar. 1000 zet de taak vast voor nivelleren (*Do Not Level* in MS Project).
- **Onderbrekingen** — het aantal onderbrekingen, als `Onderbrekingen: 2`, of een streepje. Alleen-lezen; bewerken doe je in het paneel *Eigenschappen*.
- **Taaktype** — het taaktype van de taak; leeg is de projectstandaard. Bewerkbaar met een keuzelijst, maar leeg en alleen-lezen bij een mijlpaal, samenvattingstaak of hammock. Alleen zichtbaar in de kiezer als de taaktypes zichtbaar zijn (*Taaktypes gebruiken*, of het bestand draagt taaktypes).
- **Hammock (afgeleide duur)** — of de taak een hammock is. Bewerkbaar, behalve bij een mijlpaal of samenvattingstaak.
- **Handmatig gepland** — of de taak handmatig gepland is. Bewerkbaar: aan houdt de taak op haar huidige start en einde. Alleen-lezen bij een samenvattingstaak of hammock, met de reden. Zie [Een taak handmatig plannen](docs://howto-handmatig-plannen).
- **Kalender** — de naam van de kalender van de taak. Zonder eigen kalender staat er *Projectkalender*, gevolgd door de naam. Open de cel en kies een kalender op naam; kies *Projectkalender* om weer de projectkalender te volgen. De opgeslagen waarde en kopiëren/plakken blijven het kalender-id gebruiken, zodat gelijke namen niet worden verwisseld. Een onbekend id blijft zichtbaar als terugval en kan door een geldige keuze worden vervangen.
- **Duurtype** — *Werktijd* (de duur telt in werkdagen of werkuren van de kalender) of *Verstreken tijd* (de duur telt in doorlopende kloktijd, zonder kalender). Bewerkbaar.
- **Duureenheid** — *Dagen* of *Uren*. Bewerkbaar behalve bij een samenvattingstaak, hammock of mijlpaal; wisselen kan alleen als de omrekening exact klopt.
- **Duur** — de duur van de taak, in de eenheid van de taak of volgens *Duurweergave* (*App-instellingen*, groep *Notatie*). Bewerkbaar: typ `5d`, `12u` of `1u 30m`; ook een getal in de eenheid van de taak. Alleen-lezen bij een samenvattingstaak, hammock en mijlpaal met duur 0. Een berekende samenvattingstaak toont haar duur in de *Standaardmaat voor nieuwe taken* van het project (zie [Een taak in uren plannen](docs://howto-taak-in-uren-plannen)).
- **Start** — de getoonde start, dezelfde datum als de Gantt-balk. Bij een gestarte taak is dat de werkelijke start. Bewerkbaar. Een taak met voorganger die je een nieuwe start geeft, krijgt de constraint *Start niet eerder dan (SNET)* op die datum. Alleen-lezen bij een samenvattingstaak of hammock, tenzij handmatig gepland, en bij een gestarte taak (*Deze taak is gestart; de start is de werkelijke start. Wijzig die via de voortgang.*).
- **Einde** — het getoonde einde. Bij een voltooide taak is dat het werkelijke einde. Bewerkbaar: een nieuw einde wordt een nieuwe duur. De app weigert het bij een mijlpaal, een taak in verstreken tijd en een taak met onderbrekingen, en een einde vóór de start (*Het einde ligt vóór de start.*). Alleen-lezen bij een samenvattingstaak of hammock, tenzij handmatig gepland, en bij een voltooide taak (*Deze taak is gereed; het einde is het werkelijke einde. Wijzig dat via de voortgang.*).
- **Geplande start** — het planningsanker waar de berekening van uitgaat (niet noodzakelijk de getoonde start). Bewerkbaar; hetzelfde effect als typen in *Start*.
- **Gepland einde** — het ingevoerde einde. Alleen bewerkbaar bij een handmatig geplande taak; anders zegt de app *Gepland einde telt alleen bij een handmatig geplande taak. Wijzig het einde via de kolom Einde of via de duur.*

## Beperkingen

- **Constrainttype** — het type van de constraint, van *Zo vroeg mogelijk (ASAP)* tot *Moet eindigen op (MFO)*. Bewerkbaar; een taak zonder constraint toont *ASAP*.
- **Constraintdatum** — de datum bij de constraint. Bewerkbaar.
- **Harde constraint** — de vlag *Verplicht (pin logica)*. Alleen bij *MSO* en *MFO* te bewerken.
- **Type secundaire constraint** — het type van de tweede grens, of een streepje. Bewerkbaar; de tabel biedt alle typen aan, maar een niet-toegestane combinatie wordt geweigerd: het moet *SNET*, *FNET*, *SNLT* of *FNLT* zijn, de primaire constraint moet een grens zijn (geen *ASAP*, *ALAP*, *MSO*, *MFO* of harde constraint) en de twee moeten aan verschillende kanten begrenzen (een ondergrens *SNET*/*FNET* met een bovengrens *SNLT*/*FNLT*, of omgekeerd).
- **Datum secundaire constraint** — de datum bij de tweede grens. Bewerkbaar.
- **Deadline** — de streefdatum voor het einde. Bewerkbaar.

## Relaties

- **Voorgangers** — de voorgangers, als `WBS type±lag`, gescheiden door `; `, bijvoorbeeld `1.2 FS+2d`. Bewerkbaar door dezelfde vorm te typen. Een externe relatie voeg je niet hier toe maar met *Planning › Relaties › Relatie › Externe relatie toevoegen…*.
- **Opvolgers** — de opvolgers, in dezelfde vorm. Bewerkbaar.
- **Bepalend** — de relaties die de datum van deze taak bepalen, als `← 1.2` (voorganger) of `→ 1.4` (opvolger). Een relatie is bepalend als de taak door die relatie geen moment eerder kan beginnen; bij een gelijkspel zijn er meer. Bepalend zegt iets over datums, niet over duur: ook een korte voorganger kan bepalend zijn, bijvoorbeeld door een lange lag. Externe relaties krijgen geen markering. *Onbekend* betekent dat er geen beschikbare berekening is, ook in *Datums zoals opgeslagen*. Na een geslaagde berekening betekent `—` dat geen relatie van deze taak bepalend is. In *Voorgangers* en *Opvolgers* toont een vraagteken de onbekende status, een bliksem een bepalende relatie; zonder icoon is de interne relatie berekend en niet bepalend. Aanwijzen van de taakreferentie geeft uitleg. Alleen-lezen; na een wijziging blijven de vorige resultaten staan, verouderd tot *Bereken*.
- **Vrije speling** (in de categorie *Relaties*) — de vrije speling per relatie, als `← 1.2: 3d`. Niet dezelfde kolom als *Vrije speling* onder *Berekend*, die de speling van de taak zelf toont. Alleen-lezen.
- **Meldingen** — waarschuwingen per relatie, bijvoorbeeld *Buiten volgorde* of *Niet meegerekend bij de berekening*. Alleen-lezen. Zie [Meldingen en waarschuwingen](docs://ref-meldingen).

## Resources

- **Toegewezen resources** — de namen van de toegewezen resources, gescheiden door komma's. Bewerkbaar: een naam erbij wijst de resource toe met 1 eenheid per dag, een naam weghalen haalt de toewijzing weg. Op een samenvattingstaak kun je alleen namen weghalen die er al staan; zonder toewijzingen is de cel daar alleen-lezen.
- **Inzet** — de inzet per resource, als `Naam: 1; Naam: 0,5`, op hooguit twee decimalen. De opgeslagen waarde blijft exact. Bewerkbaar bij een taak met toewijzingen.
- **Begrote inzet** — het begrote tempo per resource, als `Naam: 1,11`, op hooguit twee decimalen, net als *Inzet*. Alleen bij een toewijzing uit Primavera P6 met een ander resterend tempo; *Inzet* toont dan het resterende tempo. Alleen-lezen.
- **Toewijzingscurve** — de curve per resource, als `Naam: Uniform`. Bewerkbaar bij een taak met toewijzingen.
- **Start werkvenster** en **Einde werkvenster** — het werkvenster per resource, uit een geïmporteerd bestand, als `Naam: datum`. Alleen-lezen.
- **Begroot werk (uren)** en **Verricht werk (uren)** — het begrote en verrichte werk per resource in uren, als `Naam: 617,14`, met hoogstens twee decimalen, uit een geïmporteerd bestand. Alleen-lezen.
- **Resterend werk (uren)** — het resterende werk per resource in uren, als `Naam: 6` of `Naam: 26,67`: het opgeslagen werk, anders restduur × inzet. Bewerkbaar bij een taak met toewijzingen waarop een taaktype werkt, met een komma of een punt als decimaalteken. Alleen zichtbaar in de kiezer als de taaktypes zichtbaar zijn. Een geel ⚠ in de cel betekent dat het opgeslagen werk afwijkt van inzet × restduur, net als het ⚠ bij *Werk (rest)* in het taakpaneel.

## Voortgang

- **Status** — *Niet gestart*, *Bezig* of *Voltooid*. Bewerkbaar, behalve bij een samenvattingstaak.
- **Voortgang** — het percentage, als `40%`. Bewerkbaar met een getal van 0 tot 100, behalve bij een samenvattingstaak.
- **Werkelijke start** — de datum waarop de taak begon. Bewerkbaar, behalve bij een samenvattingstaak.
- **Werkelijk einde** — de datum waarop de taak klaar was. Bewerkbaar, behalve bij een samenvattingstaak.
- **Verwacht einde** — de datum waarop een lopende taak naar verwachting klaar is. Bewerkbaar, behalve bij een mijlpaal, samenvattingstaak, hammock of handmatig geplande taak. De datum telt zolang de taak begonnen is en nog niet klaar is. De taak loopt dan tot en met die dag, wat het percentage ook is.
- **Werkelijke duur** — de werkelijke duur, als getal. Bewerkbaar, behalve bij een samenvattingstaak.
- **Resterend** — de restduur, in de eenheid van de taak. Bewerkbaar, behalve bij een samenvattingstaak.
- **Hervattingsdatum** en **Stopdatum** — de hervatting en de stop van een lopende taak uit een MS Project- of Primavera-bestand. Alleen-lezen.

De voortgangskolommen volgen de voortgangsregels van de app: een werkelijke datum na de statusdatum krijgt een waarschuwingsteken, net als een verwacht einde dat niet kan omdat het resterende werk na die datum valt. Op een samenvattingstaak zegt de app *De voortgang van een samenvattende taak wordt afgeleid uit de onderliggende taken en kan hier niet worden gewijzigd.*

## Berekend

Alle kolommen in deze categorie zijn alleen-lezen.

- **Nivelleervertraging** — hoeveel werkdagen, in de kalender van de taak, nivelleren de taak later laat beginnen dan haar relaties eisen; een streepje als er geen nivellering is toegepast. De vertraging wordt met het projectbestand bewaard en telt bij *Bereken* (F5) mee als wachttijd vóór de start; taken erna schuiven mee via hun relaties.
- **Vroegste start** en **Vroegste einde** — de vroegste datums uit de berekening. Bij een gestarte taak kunnen die van *Start* en *Einde* verschillen: het rekenprofiel *Primavera P6* zet de vroegste start van een lopende of voltooide taak op de statusdatum. Het laatste vroegste einde van alle taken is de einddatum van het project.
- **Laatste start** en **Laatste einde** — de laatste datums waarop de taak nog mag beginnen of eindigen zonder het project te vertragen. De app rekent terug vanaf de einddatum van het project, of vanaf de ingestelde einddatum als *Speling rekenen tot de einddatum van het project* aan staat. Heeft een taak meer opvolgers, dan telt de opvolger die de vroegste laatste datum oplegt. Bij FS zonder lag is dat de opvolger die het eerst moet beginnen. Een strakkere constraint of deadline gaat daar nog voor.
- **Vrije speling** — de werkdagen die de taak kan schuiven zonder een opvolger te vertragen.
- **Totale speling** — de werkdagen die de taak kan schuiven zonder het projecteinde te vertragen. De app telt in werkdagen van de kalender van de taak; een weekend of feestdag telt niet mee. Negatief als een constraint of deadline niet haalbaar is.
- **Kritiek** — *Ja* als de taak op het kritieke pad ligt.
- **Interfererende speling** — totale speling min vrije speling.
- **Bijna kritiek** — *Ja* voor een bijna-kritieke taak. Alleen gevuld als *Bijna-kritiek markeren* aan staat (*Projectinstellingen*, blok *Rekenprofiel en reken-opties*); anders een streepje.
- **Spelingpad** — het nummer van het spelingpad, 1 voor het meest kritieke. Alleen gevuld als *Meerdere speling-paden* aan staat; anders een streepje.
- **Kalenderdagen** — het aantal kalenderdagen van de dag in *Start* tot en met de dag in *Einde*, als geheel getal zoals `12`. Weekenden en feestdagen tellen mee. De app telt beide dagen mee: start en einde op dezelfde dag geeft 1. Een taak van 10 werkdagen van maandag 2 november tot en met vrijdag 13 november 2026 heeft 12 kalenderdagen. Een mijlpaal zonder duur geeft 0. Dat geldt ook voor elke taak zonder lengte, waarvan het einde niet na de start ligt, zoals een taak met duur 0 of een fase met alleen een mijlpaal: zo'n taak is een moment en telt geen dag. Bij een samenvattingstaak telt de span van haar kinderen. Zonder start of einde staat er een streepje. Kopiëren geeft hetzelfde getal. Deze kolom is alleen een telling. *Duur* telt in werktijd van de kalender. Het duurtype *Verstreken tijd* verandert hoe de app de taak rekent; deze kolom verandert niets aan de berekening.
- **Herkomst (opgeslagen datums)** — zolang de app de datums uit het bestand toont: *Deels niet vastgelegd* bij een taak waarvan het bestand niet alles bevat. Alleen zichtbaar in de kiezer in die weergave. Bij een niet vastgelegde as staat *Niet vastgelegd* in de late-datum- en spelingkolommen.

Zie [Rekenopties en conventies](docs://ref-rekenopties-en-conventies).

## Baseline

Per baseline van het project komen er kolommen bij, met de naam van de baseline voor de kolomnaam (`<baseline> — Geplande start`). Ze zijn alleen-lezen. Een taak die niet in de baseline staat, toont een streepje met de tooltip *Niet aanwezig in deze baseline*.

- **Geplande start**, **Gepland einde** en **Duur** — de start, het einde en de duur zoals de baseline ze vastlegde.
- **Startafwijking** en **Eindafwijking** — de werktijd tussen de baseline en de getoonde start of het getoonde einde, in werkdagen met één decimaal, in de kalender van het project; positief als de taak later staat. Ze tellen werkminuten, geen datums: drie uur later op dezelfde dag is bij 8 uur per dag +0,4. Een baselinedatum zonder tijd telt als het begin van de dag (start) of het einde van de dag (einde).
- **Duurafwijking** — de huidige duur min de duur in de baseline, in werkdagen. Voortgang verandert de geplande duur niet: een taak die 2 werkdagen gepland stond en er 3 duurde, heeft een eindafwijking van +1 en een duurafwijking van 0.

## Aangepast

- **Activity code** — een kolom per activity code, met de naam van de code. Toont de code van de gekozen waarde. Bewerkbaar: je typt de code of kiest hem uit de suggesties; een onbekende code wordt geweigerd, en komt een code meer dan eens voor, dan vraagt de app hem uit de lijst te kiezen.
- **Eigen veld** — een kolom per eigen veld, met zijn naam. De invoer past bij het type: tekst, getal, geheel getal, kosten, datum of ja/nee. Bewerkbaar.

Deze kolommen horen bij het project waar de code of het veld in staat. Zie [Codes en eigen velden](docs://howto-codes-en-velden).

## Technisch

Alle kolommen in deze categorie zijn alleen-lezen. Ze tonen gegevens die de app bewaart maar niet in een gewone kolom laat zien, bijvoorbeeld voor controle van een import.

- **Taak-id** — de interne id van de taak.
- **Bovenliggende taak-id** en **Onderliggende taak-id’s** — de id's van de bovenliggende en onderliggende taken.
- **Resource-id’s** — de id's van de resources op de taak.
- **Toewijzings-id**, **Taak-id van toewijzing** en **Resource-id van toewijzing** — de id's van de toewijzingen, taken en resources van deze taak.
- **Duur (minuten)** en **Resterend (minuten)** — de duur en restduur in minuten; alleen gevuld bij een taak in uren.
- **Nivelleervertraging (minuten)** en **Nivelleervertraging in verstreken tijd** — de nivelleervertraging uit MS Project in minuten, en of die in kloktijd telt.
- **MS Project-taaktype (import)** en **Inspanningsgestuurd** — het taaktype en de effort-driven-vlag zoals MS Project ze had.
- **Primavera P6-herkomst** — de bronvelden uit een Primavera-bestand, als `sleutel: waarde`.
- **Expliciete verzameltaak** — of de taak een expliciete samenvatting zonder subtaken is (uit een Primavera-bestand).
- **Ondergrens tijdgefaseerd einde**, **Anker tijdgefaseerde start**, **Tijdgefaseerde duursegmenten** en **Tijdgefaseerde contouren** — de urenverdeling uit een MS Project-bestand, als datums en aantallen.
- **Activiteitscodedata**, **Gebruikersvelddata** en **Aantekeningendata** — het aantal codetoewijzingen, eigen velden en aantekeningen.
- **Interne-relatiedata** en **Externe-relatiedata** — het aantal interne en externe relaties.
- Van elke baseline staan hier ook **Mijlpaal** en **Soort mijlpaal** zoals de baseline ze vastlegde.
