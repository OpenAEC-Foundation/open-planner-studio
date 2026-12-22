# Rapporttypes

Elk rapport op het tabblad *Rapport*, met de opties die erbij horen: wat ze doen, wat de beginwaarde is, wat er in het rapport verandert en waar je ze vindt. Hoe je een rapport maakt en als PDF opslaat, staat in [Een rapport maken en afdrukken](docs://howto-rapport-maken-en-afdrukken).

## Zo werkt het rapportvenster

Open het tabblad *Rapport* (of druk op Ctrl+P). Bij de Gantt-afdruk staat links een zijbalk met de keuzelijst *Rapporttype*, vijf stappen en onderaan de knop *PDF exporteren*; rechts staat het papier. Bij de andere rapporten staat links de kolom *Rapportage* met de keuzelijst *Rapporttype*, het blok *Overzicht* met tellingen, het blok *Rapportopties* en onderaan de knop *PDF exporteren*; rechts staat het rapport. Wat je op het scherm ziet, komt in de PDF.

**Rapporttype** — welk rapport je ziet. Keuze uit elf rapporten. Standaard: *Gantt-afdruk*. Waar: *Rapport*, bovenaan de zijbalk of de kolom *Rapportage*.

**PDF exporteren** — maakt de PDF. Effect: er komt alleen een PDF; de app stuurt niets naar een printer. Is de planning verouderd, dan rekent de app eerst door. Geeft de berekening een fout, bijvoorbeeld door een kring in de relaties, dan maakt de knop geen bestand en toont hij de fout. Waar: *Rapport*, onderaan de zijbalk of de kolom *Rapportage*.

**Onthouden.** Alle rapportopties bewaart de app op dit apparaat, voor al je projecten. Ze horen niet bij het projectbestand. Bedrijf, logo en contactgegevens horen wel bij het project: die pas je aan in *Projectinstellingen*.

**Actuele planning.** De rapporten gebruiken de laatste berekening. Is de planning gewijzigd sinds die berekening, dan staat boven de tabelrapporten *De planning is gewijzigd sinds de laatste berekening — druk op Bereken (F5) voor actuele waarden.* Is er nog nooit gerekend, dan staat er *Nog niet berekend — druk op Bereken (F5) voor datums en speling.* Staat het project in de weergave *Datums zoals opgeslagen*, dan tonen de rapporten de datums uit het bronbestand en meldt een strook dat.

**Afkortingen.** *wd* is werkdagen. *TF* is totale speling, *FF* vrije speling.

**Duur en rest.** De kolommen *Rest* en *Duur* tonen de duur in de maat van de taak, zoals de tabel. In het OPS-profiel staat een dagenmaat-taak in d (*2,5d*) en een urenmaat-taak in u (*40u*). Onder het P6- en het MSP-profiel volgen *Duur* en *Rest* de instelling *Duurweergave*, net als de vertraging in het rapport *Planningsgezondheid*. Een verzameltaak in de WBS-samenvatting toont werkdagen.

## Papier en oriëntatie

**Papier:** — het papierformaat van de PDF. Keuze uit vier groepen, elk formaat met zijn maat erbij: ISO A (A4, A3, A2, A1), ISO B (B4 250 × 353 mm, B3 353 × 500 mm), VS (ANSI) (Letter 8,5 × 11 inch, Legal 8,5 × 14 inch, Tabloid (ANSI B) 11 × 17 inch, ANSI C 17 × 22 inch, ANSI D 22 × 34 inch, ANSI E 34 × 44 inch) en VS architectuur (ARCH) (Arch A 9 × 12 inch, Arch B 12 × 18 inch, Arch C 18 × 24 inch, Arch D 24 × 36 inch, Arch E1 30 × 42 inch, Arch E 36 × 48 inch). Standaard: A3. Een formaat dat deze versie niet kent (bijvoorbeeld uit een nieuwere versie) wordt A3. Effect: de pagina's worden voor dat formaat opgelegd. Er is één keuze voor alle rapporten: wat je bij het ene rapport kiest, geldt ook voor de andere. Op A4 staand wordt een brede tabel klein, want de tabel wordt op de paginabreedte geschaald. Waar: de stap *Pagina* (Gantt-afdruk) of *Rapportopties* (de tabelrapporten).

**Oriëntatie:** (bij de Gantt-afdruk *Richting*) — liggend of staand. Keuze uit *Liggend* en *Staand*. Standaard: *Liggend*. Effect: zoals *Papier:*. Waar: dezelfde plek als *Papier:*.

**Lettertype:** — de letter van alle tekst in het rapport. Keuze uit *Inter (standaard)*, *Liberation Sans (zoals Arial)*, *Carlito (zoals Calibri)*, *Liberation Serif (zoals Times New Roman)* en *Liberation Mono (vaste breedte)*, plus je eigen lettertype en *Ander lettertype…*. Standaard: Inter. Effect: scherm en PDF gebruiken deze letter, en de PDF bevat hem, zodat hij op elke computer hetzelfde afdrukt. De letters naast Inter hebben dezelfde tekenbreedtes als het lettertype tussen haakjes; Liberation Mono die van Courier New. Een eigen lettertype kies je met *Ander lettertype…*: van deze computer of uit een bestand; de app bewaart er een kopie van op dit apparaat. Een teken dat de gekozen letter mist, komt uit Inter. Net als bij *Papier:* is er één keuze voor alle rapporten; de app bewaart hem op dit apparaat en niet in het projectbestand. Waar: dezelfde plek als *Papier:*.

## Gantt-afdruk

De planning als balkenplan, met een tabel links en een tijdlijn rechts, over meerdere pagina's als het moet. Rechts staat het papier met paginakop, tabel, tijdlijn en legenda; het papier is gelijk aan de PDF. De opties staan in vijf stappen in de zijbalk. Hoe je ermee werkt, staat in [De Gantt-afdruk](docs://howto-rapport-maken-en-afdrukken#de-gantt-afdruk). Hieronder de opties per stap.

### Taken en groepering

**Welke taken** — welke rijen op papier komen. Keuze uit *Alle taken*, *Zoals de weergave* en een layout. Standaard: *Alle taken*. Effect: *Alle taken* geeft de hele takenboom. *Zoals de weergave* neemt het filter, de groepering, de sortering, de ingeklapte groepen, de kolommen en de balkkleuren van je Gantt-diagram over. Een layout bepaalt de rijen met zijn filter, groepering en sortering; je Gantt-diagram verandert niet.

**Eigen periode** — het tijdvak op papier, voor elke keuze bij *Welke taken*. Standaard: uit, dus de hele duur van het project. Effect: aan geeft *Van* en *Tot*, beginnend bij de eerste start en het laatste einde van de planning. Dan staan alleen de taken die de periode raken op papier, en de tijdas loopt exact over de periode; een balk of relatielijn die erbuiten doorloopt, wordt aan de rand afgekapt. Een fase blijft staan zolang een van haar taken erin valt. Eronder staat hoeveel taken buiten de periode vallen. Is er niets in de periode, dan staat er *Geen taken in de eigen periode — kies andere datums of zet Eigen periode uit.* Zie [De rapportageperiode kiezen](docs://howto-rapportageperiode-kiezen).

**Per resource** — alleen bij een layout die op resource groepeert, zoals het meegeleverde *Resourcediagram*. Elke resource krijgt een eigen band, daaronder zijn taken op start. Het blok telt *Resources:*, *Toewijzingen:* en *Zonder resource:* (bij een periode ook *Buiten de periode:*). De relatielijnen staan dan uit, want een taak kan onder meer banden staan, en *Kritiek pad* staat vast aan. Met deze vier schakelaars:

- **Elke resource op een nieuwe pagina** — Standaard: uit. Effect: elke resource begint op een nieuwe pagina, zodat je een blad per ploeg of medewerker kunt uitdelen.
- **Taken zonder resource meenemen** — Standaard: uit. Effect: de taken zonder resource komen als laatste band, om te zien wat nog niemand heeft.
- **Groeperen op resourcetype** — Standaard: uit. Effect: eerst een band per resourcetype (arbeid, ploeg, onderaannemer, materieel, materiaal), daarbinnen per resource.
- **Kolommen Inzet en Curve tonen** — Standaard: aan. Effect: de kolommen *Inzet* en *Curve* achter de taaknaam. Is er te weinig ruimte voor de tijdlijn, dan laat het rapport de kolommen weg en meldt *De kolommen Inzet en Curve zijn weggelaten: …*. Bij een kostenresource staat in *Inzet* het vaste bedrag, met *Bedrag* ervoor.

### Kolommen

**Kolommen** — de kolommen van de tabel, uit dezelfde lijst als de tabel van de app. Standaard: WBS, Taaknaam, Duur, Start, Einde en Voltooiing. De taaknaam is verplicht. Met *Kolommen overnemen van* neem je de kolommen van het tabblad Tabel of van de tabel naast de Gantt over.

**Taaknaam** — *Afkappen* of *Volledig*. Standaard: *Afkappen*. Effect: *Afkappen* kapt namen af op de *Breedte van de naamkolom*; *Volledig* laat de kolom meegroeien met de langste naam.

### Balken en tijdlijn

**Taaknamen bij de balken** — Standaard: aan. Effect: de naam van de taak naast de balk.

**Datums bij de balken** — Standaard: uit. Effect: één label per balk met de naam en de datums (*naam | begin tot einde*), met dezelfde datumtekst als de kolommen Start en Einde; een mijlpaal krijgt één datum, alleen naast zijn volledige naam. Links van de balk staat niets. Past het hele label in de balk, dan staat het erin: de naam links, de datums rechts. Loopt de balk buiten het tijdvak, dan telt het deel op het papier; loopt hij over meer vellen, dan moet het label op één vel passen. De naam en de datums moeten dan elk op één kleur van de balk staan: niet over de voortgangsgrens, een kleurwissel of een pauze in een gesplitste balk heen. Elk krijgt de tekstkleur die leesbaar is op die kleur, op het voltooide deel dus die van voltooid werk. Een hammock draagt zijn label nooit in de balk. Anders staat het hele label rechts achter de balk, op hetzelfde vel. Past het daar niet, dan staat alleen de naam er, ook op hetzelfde vel, zo nodig afgekapt met …; de naam wordt nooit ingekort om de datums te laten passen. Los van de knop *Datums bij balken* op het scherm.

**Voortgang in de balk** — Standaard: aan. Effect: het deel dat klaar is, donker in de balk. Een voltooide taak krijgt geen spelingsband.

**Speling tonen** — Standaard: aan. Effect: de speling als band achter niet-kritieke balken.

**Baseline-overlay tonen** — Standaard: uit. Effect: een dunne balk in de baseline-kleur onder de taakbalk, alleen voor taken die in de actieve baseline staan.

**Balkkleuren** — waar de kleur van een balk van afhangt. Keuze uit *Kritiek pad*, *Per taak — automatisch*, *Per WBS-niveau* en *Op categorie*, met bij *Op categorie* een keuzelijst *Categorieveld*. Standaard: *Kritiek pad*. Effect: alleen het rapport; je Gantt-diagram verandert niet. Bij *Zoals de weergave* volgen de balkkleuren je scherm. Bestaat het gekozen veld niet in dit project, dan staat er *Dit veld bestaat niet in dit project. Werksoort wordt tijdelijk gebruikt.*

**Afhankelijkheden** — Standaard: aan. Effect: tekent de relatielijnen tussen de balken.

**Kritiek pad** — Standaard: aan. Effect: stuurt alleen de rode relatielijnen tussen twee kritieke taken en de legendaregel. De balken zelf volgen *Balkkleuren*.

**Statuslijn** — Keuze uit *Geen*, *Statusdatumlijn* en *Voortgangslijn*. Standaard: *Geen*. Effect: *Statusdatumlijn* trekt een lijn op de statusdatum; *Voortgangslijn* trekt de zigzaglijn die per taak naar de voortgang uitstulpt. Heeft het project geen statusdatum, dan staat er *Stel eerst een statusdatum in*, met *Op vandaag zetten* en een datumveld.

**Weekenden** — Standaard: aan. Effect: arceert weekenden en feestdagen in de tijdlijn, zolang de schaal dagen te onderscheiden maakt.

**Alleen werkbare dagen tonen** — Standaard: uit. Effect: weekenden en feestdagen worden overgeslagen in de tijd-as van dit rapport. Los van dezelfde instelling voor de Gantt op het scherm.

### Pagina

**Papier**, **Richting** en **Lettertype** — zie *Papier en oriëntatie* hierboven.

**Lettergrootte** — grootte van tekst en tabel. Keuze uit 90%, 100%, 110% en 125%. Standaard: 100%. Effect: bij een grotere letter groeien tekst, rijen en tabel en levert de tijdlijn breedte in.

**Passen** — *Op de breedte* of *Vaste schaal*. Standaard: *Op de breedte*. Effect: *Op de breedte* past de hele tijdlijn op de bladbreedte; met *Tijdlijn over* (1 tot en met 8 pagina's) spreid je hem over meer bladen naast elkaar. *Vaste schaal* geeft elke dag een vaste *Breedte per dag*. Op *Vaste schaal* herhaalt elk blad de tabel. Is de tabel zo breed dat er ernaast te weinig ruimte voor de tijdlijn overblijft, dan staat hij alleen op de eerste bladen en gaan de bladen daarna verder met alleen de tijdlijn. Bij *Op de breedte* drukt de app zo'n rapport kleiner af. De stappen *Kolommen* en *Pagina* melden dat.

### Kop en voet

**Kop** en **Voet** hebben ieder drie vakken. Links in de kop staan standaard de projectgegevens, rechts het logo. Links in de voet staan de projectnaam en afdrukdatum, rechts de contactgegevens. De middelste vakken zijn leeg. Kies *Leeg* om een vak vrij te maken. Het logo en het paginanummer hebben elk één plek. Kies je een andere plek, dan wisselen de vakken van inhoud.

De zijbalk toont per vak de inhoud en de breedte. Met **Breedte** verdeel je de ruimte en met **Uitlijning** bepaal je waar de inhoud binnen het vak staat. Een vak houdt minstens 12% van de breedte. Tekst die te lang is, wordt ingekort. De indeling geldt voor de Gantt-afdrukken op dit apparaat. Bedrijf, auteur, logo en contact komen uit het geopende project.

**Grootte van het logo** heeft drie standen, *Klein*, *Middel* (standaard) en *Groot*. Het logo past binnen het gekozen vak. Bij *Groot* neemt de kop of voet meer hoogte in.

**Kop tonen**, **Voetvelden tonen** en **Legenda tonen** staan standaard aan. Met *Op elk blad* herhaal je de kop of de voet. De legenda volgt de herhaling van de voet. Zet je herhalen uit, dan staat de kop op de eerste rij bladen en de voet op de laatste. Het paginanummer staat in de ondermarge als er op dat blad geen vak voor is.

**Legenda** volgt standaard de afdruk. *Zelf kiezen* onthoudt per onderdeel of de uitleg op het blad mag staan. Weekenden, vrije dagen en de statuslijn komen alleen in de legenda als ze ook zichtbaar zijn. Bij balkkleuren per categorie staan de eerste acht categorieën in de legenda en het aantal overige categorieën erbij.

## Mijlpalen-overzicht

Alle mijlpalen van het project in een tabel. *Rapportopties* toont alleen *Papier:*, *Oriëntatie:* en *Lettertype:*. Het blok *Overzicht* telt *Mijlpalen*, *Verplicht* en *Te laat*. De kolommen zijn *WBS*, *Naam*, *Soort* (*Automatisch*, *Start* of *Eind*), *Datum*, *Constraint/deadline*, *Speling*, *Verplicht* en *Status*. De status is *Te laat* als de constraint is geschonden, de deadline gemist is of de totale speling negatief is; anders *Kritiek* als de mijlpaal kritiek is volgens de kritiek-definitie van het project; anders *Op schema*. Zonder mijlpalen staat er *Geen mijlpalen in dit project.*

## Variance

De huidige planning naast de actieve baseline, voor leaf-taken. *Rapportopties* toont alleen *Papier:*, *Oriëntatie:* en *Lettertype:*. Het blok *Overzicht* telt *Taken*, *Later* en *Eerder* en toont bijvoorbeeld *Projecteinde: +0,6 werkdagen*: de werktijd tussen het baseline-einde en het huidige einde, in werkdagen met één decimaal. De kolommen zijn *WBS*, *Naam*, *Baseline start*, *Baseline einde*, *Huidige start*, *Huidig einde*, *Δ start (wd)*, *Δ einde (wd)* en *Status*. De afwijkingen tellen de werkminuten op de projectkalender en tonen die als werkdagen met één decimaal: 5 werkuren bij een werkdag van 8 uur is +0,6, en een einde dat van vrijdag 16:00 naar maandag 07:00 schuift is 0, want daartussen wordt niet gewerkt. Een baselinedatum zonder tijd telt als het begin van die dag voor een start en als het einde van die dag voor een einde. Een mijlpaal is één moment: een beginmijlpaal telt voor beide afwijkingen als het begin van haar dag, een eindmijlpaal als het einde. De status volgt het einde: *Later* als de eindafwijking groter is dan 0, *Eerder* als ze kleiner is, en *Op schema* als ze afgerond 0 is, dus minder dan een twintigste werkdag (bij 8 uur per dag minder dan 24 minuten). *Nieuw* is een taak die niet in de baseline staat, *Vervallen* een taak die in de baseline staat maar niet meer in de planning. Zonder actieve baseline staat er *Geen actieve baseline — sla een baseline op of kies er een als actief.*

## Look-ahead

Wat er in de periode loopt of start: het lijstje voor het weekoverleg. Opties onder *Rapportopties*.

**Rapportageperiode:** — het venster van het rapport. Standaard: *Volgende maand*. Effect: het rapport bevat de niet-voltooide activiteiten die de periode raken, ook als ze de hele periode overspannen, plus achterstallige activiteiten van vóór de referentiedag, zolang het einde van de periode niet vóór de referentiedag ligt.

**Near-critical ≤ (wd):** — de drempel voor *Near-critical*. Getal van 0 tot 60. Standaard: 5. Effect: een taak met meer dan 0 en hoogstens zoveel werkdagen totale speling telt als near-critical. Bij 0 telt alleen wat de reken-optie *Bijna-kritiek markeren* van het project markeert.

Het blok *Overzicht* telt *Activiteiten*, *Achterstallig*, *In uitvoering*, *Had moeten starten*, *Start*, *Kritiek* en *Near-critical*. De status per rij, altijd ten opzichte van de referentiedag: *Achterstallig* (niet voltooid en het einde ligt vóór de referentiedag), *Had moeten starten* (niet gestart terwijl de start vóór de referentiedag lag), *In uitvoering*, *Start* (nog niet gestart, start in het venster). De kolommen zijn *WBS*, *Naam*, *Start*, *Einde*, *Rest*, *Volt.*, *TF (wd)*, *Kritiek*, *Resources* en *Status*.

## Kritiek & near-critical

De activiteiten die het projecteinde bepalen en die daar bijna toe behoren. Optie onder *Rapportopties*.

**Near-critical ≤ (wd):** — Standaard: 5. Getal van 0 tot 60. Effect en betekenis zoals bij de Look-ahead. De ondertitel meldt de gekozen drempel.

Het rapport bevat de niet-voltooide taken die kritiek zijn (volgens de solver en de kritiek-definitie van het project) of near-critical, gesorteerd op spelingpad, dan op totale speling, dan op start. Het blok *Overzicht* telt *Kritiek*, *Near-critical*, *Kritieke ketens* en *Bladtaken*. De kolommen zijn *WBS*, *Naam*, *Start*, *Einde*, *Rest*, *TF (wd)*, *FF (wd)*, *Pad* en *Status*. De kolom *Pad* toont het spelingpad als de reken-optie *Meerdere speling-paden* aan staat, anders een streepje.

## Voortgangsrapport

Waar het project staat op de statusdatum. Opties onder *Rapportopties*.

**Rapportageperiode:** — Standaard: *Afgelopen maand*. Effect: *Voltooid in de afgelopen periode* telt binnen de periode. *Start in de komende periode* kijkt vanaf de statusdatum vooruit, tot *Vooruitblik t/m*; bij een *Afgelopen*-periode even ver vooruit als de periode terugkijkt.

**Near-critical ≤ (wd):** — Standaard: 5. Zoals bij de Look-ahead.

Het blok *Overzicht* toont *Statusdatum*, *Periode*, *Vooruitblik t/m*, *Baseline-einde*, *Prognose-einde*, *Δ einde (wd)*, *Gepland* (met *(baseline)* of *(huidige planning)*), *Werkelijk*, de tellingen *Voltooid*, *In uitvoering*, *Niet gestart*, *Achterstallig* en *Kritiek*. Gepland en werkelijk zijn gewogen naar de duur van de taken. Gepland meet een taak tegen de actieve baseline als de taak daarin staat, anders tegen de huidige planning. Het telt de werktijd die op de statusdatum verstreken is, ook binnen een dag en op elke kalender: een taak van 08:00 tot 11:00 staat bij statusdatum 09:00 op een derde. Een taak in verstreken tijd telt de klok, ook in de pauzes: van 12:05 tot 12:25 staat ze om 12:15 op de helft. Valt er in het baselinevenster geen werktijd van de taakkalender (de taak kreeg een kalender die op andere dagen werkt), dan telt ook die taak de klok over het venster. Een statusdatum zonder tijd telt als het einde van die dag. De voortgangscurve telt *gepland* op dezelfde manier. Er staat *(baseline)* zodra minstens één meegewogen taak uit de baseline komt, anders *(huidige planning)*. De secties zijn *Voltooid in de afgelopen periode*, *In uitvoering*, *Start in de komende periode*, *Achterstallig* en *Kritieke open activiteiten*; een taak kan in meer dan één sectie staan. Elke sectie heeft dezelfde kolommen: *WBS*, *Naam*, *Baseline-einde*, *Prognose-einde*, *Volt.*, *Rest*, *TF (wd)*, *Kritiek* en *Status*. De status per rij is *Voltooid*, *In uitvoering*, *Niet gestart*, *Had moeten starten* of *Had moeten eindigen*.

## Voortgangscurve

Hoe het project ervoor staat, in één blad: vier kerncijfers, een S-curve van de voortgang en de taken met risico. Opties onder *Rapportopties*, naast *Papier:*, *Oriëntatie:* en *Lettertype:*.

**Weging:** — *Werkdagen* of *Kosten*. Standaard: *Werkdagen*. Effect: bepaalt hoe zwaar elke taak telt in *Gereed* en in de S-curve.

- *Werkdagen* — elke taak telt naar haar duur in werkdagen.
- *Kosten* — elke taak telt naar haar kosten. Dat zijn dezelfde kosten als in de kolom *Totaal* van de resourcetabel: het uurtarief van een resource maal de uren die zij op de taak werkt, plus het bedrag van een kostenresource. Ook de kosten van een hammock tellen mee. Een taak zonder kosten telt niet mee. De arbeidskosten volgen het werk over de tijd, ook een aangepaste urenverdeling: werkt een resource de eerste helft van een taak dubbel, dan valt daar ook het grootste deel van de kosten. De kosten volgen de uren die de app op de taak boekt, per dag zoals de resourcetabel ze boekt; binnen een dag lopen ze gelijk over de werktijd van de taak. Wat een kortere werkdag doet, hangt af van hoe de taak haar duur telt. Heeft de taak een duur in dagen en staat de conventie *Duur in werkdagen* aan (standaard onder Open Planner Studio), dan telt elke werkdag als een hele dag: een kortere werkdag krijgt hetzelfde deel van de kosten als een gewone. Heeft de taak een duur in uren, of staat die conventie uit, dan valt op een kortere werkdag minder werk en dus minder van de kosten. Tijdens een onderbreking waarin de app geen werk op de taak boekt, stijgen de kosten niet; een taak die gereed is gemeld, boekt haar werk ook over een vastgelegde onderbreking (zie *Werkelijk*). Het bedrag van een kostenresource wordt gelijkmatig over het werk van de taak verdeeld; bij een mijlpaal telt het hele bedrag op het moment van de mijlpaal. Bij het opslaan van een baseline bewaart de app per taak ook deze kostenverdeling. De geplande lijn volgt die bewaarde verdeling: latere wijzigingen in de planning, zoals een onderbreking of het gereedmelden van een taak, veranderen haar niet. Een taak die na de baseline is toegevoegd, telt op die lijn niet mee. 100 % blijft de huidige totale kosten; zijn de kosten sinds de baseline veranderd, dan eindigt de geplande lijn boven of onder 100 %. Bewaart de baseline geen kostenverdeling (een baseline van vóór deze functie, een baseline uit een ingelezen MS Project- of P6-bestand, of een baseline van toen het project nog geen kosten had), dan is de geplande lijn een schatting: per taak met baselinedatums de huidige kosten gelijkmatig over de werktijd tussen baselinestart en baseline-einde, geteld zoals de taak haar duur telt (in uren of in werkdagen); een mijlpaal telt haar bedrag op het bewaarde moment. Ook dan telt een taak die na de baseline is toegevoegd niet mee. De legenda zegt dan *Gepland (baseline, schatting)* en een voetnoot legt het uit; sla de baseline opnieuw op voor een exacte lijn. Bij *Werkelijk* verdient een taak het deel van haar kosten dat bij haar ingevoerde % gereed hoort; dat is een schatting. Bovenaan staat *Gewogen naar kosten*, in *Overzicht* staat *Totale kosten*, en er komt een kerncijfer *Verdiende kosten (schatting)* bij: het verdiende bedrag, met eronder het geplande bedrag op de statusdatum. Bedragen staan zonder valuta, want een project heeft geen valuta. Heeft het project geen kosten, dan staat dat in een melding en tekent het rapport geen curve. Een negatief uurtarief (een creditbedrag, zoals een korting) telt mee met zijn teken, net als in de resourcetabel: twee toewijzingen van acht uur tegen 10 en −2 kosten samen 64, en dan is 64 de 100 %. Een taak kan zo netto nul of minder kosten; zij telt dan omlaag. Een curve kan daardoor een tijd boven 100 % komen of dalen; de as loopt dan mee, met grotere stappen als de curve ver boven 100 % komt. Tellen alle kosten samen op tot nul of minder, dan is er geen bruikbare 100 %: een melding noemt het totaal en het rapport tekent geen curve. Heffen creditbedragen de kosten bijna op, dan is het kleine totaal dat overblijft de 100 %. Ligt dat totaal zo dicht bij nul dat het niet van rekenafronding te onderscheiden is, dan noemt een melding het totaal en tekent het rapport geen curve.

Het blok *Overzicht* toont *Statusdatum*, *Baseline-einde*, *Prognose-einde* en *Δ einde (wd)*. Daaronder staan vier kerncijfers:

- *Gereed* — de werkelijke voortgang, gewogen zoals *Weging:* zegt. Eronder staat de geplande voortgang op de statusdatum. Zonder baseline komt *gepland* uit de huidige planning en staat er *(huidige planning)* achter. Het getal is rood als je achterloopt op de planning.
- *Te laat* — open taken die volgens de planning al hadden moeten starten of eindigen, of die later eindigen dan de baseline. Eronder staat hoeveel daarvan kritiek zijn.
- *Negatieve speling* — open taken met een totale speling onder nul. Eronder staat de grootste negatieve speling.
- *Volgende mijlpaal* — de eerste open mijlpaal, met de datum en over hoeveel kalenderdagen. Ligt de mijlpaal al voor de statusdatum, dan staat er hoeveel dagen geleden, in rood.

De S-curve toont de cumulatieve voortgang van 0 tot 100 %, gewogen zoals *Weging:* zegt. Bij *Kosten* staat onder de curve welk bedrag 100 % is:

- *Gepland (baseline)* — gestippeld: de voortgang volgens de actieve baseline. Zonder baseline is er geen geplande lijn.
- *Werkelijk* — doorgetrokken, tot de statusdatum. De app bewaart geen voortgang per week. De lijn is daarom een benadering: per taak loopt de voortgang gelijkmatig van de werkelijke start tot de huidige voltooiing, in dezelfde maat als *Gepland*: over de werkminuten van de taakkalender, en bij een taak in verstreken tijd over de klokminuten, ook in het weekend. Bij *Werkdagen* ligt een taak die precies volgens de baseline liep zo op de geplande lijn, ook met werkdagen van ongelijke lengte. Bij *Kosten* volgt *Gepland* de bewaarde kostenverdeling en *Werkelijk* de verdiende kosten (zie *Kosten* hierboven): ook bij een taak volgens de baseline kunnen de lijnen onderweg verschillen, en ze komen samen op 100 %. Bij *Kosten* heet de lijn *Werkelijk (schatting)* en volgt de voltooiing het werk zoals de app het op de taak boekt, net als de resourcetabel: tijdens een onderbreking blijft de lijn vlak. Een taak die gereed is gemeld, boekt haar werk over haar hele werkelijke spanne, ook over een vastgelegde onderbreking; bij zo'n taak kan de lijn tijdens die onderbreking dus stijgen. Elke voltooiing verdient het deel van de kosten dat de kostenverdeling van de taak daarbij geeft.
- *Doelband: vroegste tot laatste data* — het gebied tussen de voortgang als elke taak op haar vroegste data loopt, en als elke taak op haar laatste data loopt. Ligt *Werkelijk* onder de band, dan loop je achter op wat nog zonder vertraging kan. Heeft het project creditbedragen en weeg je naar kosten, dan heet de band *Doelband: kosten op vroegste en op laatste data*. Hij toont dan twee kostenscenario's: alle taken op hun vroegste data, en alle taken op hun laatste data. Een planning zonder vertraging kan daar dan buiten vallen, bijvoorbeeld als een creditering vroeg valt en het werk laat. *Werkelijk* onder de band betekent dan niet per se dat je achterloopt; een voetnoot onder de curve zegt dat. Is de planning nog niet berekend, dan is er geen band en staat er een lijn *Vroegste data*.
- *Statusdatum* — een verticale lijn.

De tabel *Risicotaken: te laat of negatieve speling* toont de open taken uit *Te laat* en *Negatieve speling*, de laagste speling eerst. De kolommen zijn *WBS*, *Naam*, *Baseline-einde*, *Prognose-einde*, *Δ einde (wd)*, *TF (wd)*, *Kritiek* en *Te laat*.

## Planningsgezondheid

Een controle van de planning zelf op fouten en ongewone waarden, met bovenaan de DCMA 14-puntsbeoordeling. Opties onder *Rapportopties*.

**Hoge speling > (wd):** — Getal van 1 tot 365. Standaard: 44. Effect: een niet-voltooide taak met meer totale speling dan dit valt onder *Hoge speling*.

**Lange duur > (wd):** — Getal van 1 tot 365. Standaard: 44. Effect: een niet-voltooide taak, geen mijlpaal, met een langere duur valt onder *Lange duur*.

**Lag > (wd):** — Getal van 0 tot 365. Standaard: 10. Effect: een relatie met meer lag valt onder *Lange lag*. Een negatieve lag (lead) wordt altijd gemeld.

**Near-critical ≤ (wd):** — Getal van 0 tot 60. Standaard: 5. Effect: bepaalt de controle *Near-critical*.

De sectie *DCMA 14-puntsbeoordeling* staat bovenaan. Ze volgt de veertien controles van de Amerikaanse Defense Contract Management Agency, met de formules en normen uit hun *EVMS Program Analysis Pamphlet* (DCMA-EA PAM 200.1, oktober 2012). Per punt zie je *Aantal*, *Van* (het totaal waarover geteld is), *Waarde*, *Norm*, *Uitslag* en *Toelichting*. De uitslag is *Voldoet*, *Markering* of *n.v.t.*; bij n.v.t. staat de reden in de toelichting. Een markering is geen afkeuring: het pamflet noemt het een reden om verder te kijken. De drempels onder *Rapportopties* gelden niet voor deze sectie; die rekent altijd met de normen uit het pamflet.

Geteld worden niet-voltooide bladtaken, zonder mijlpalen en hammocks, en de relaties naar zulke taken. De melding boven het rapport noemt beide aantallen. De veertien punten:

- *Logica*: taken zonder voorganger of opvolger. Norm: hoogstens 5%.
- *Leads*: relaties met een negatieve lag. Norm: geen.
- *Lags*: relaties met een positieve lag, hoe kort ook. Norm: hoogstens 5%.
- *Relatietypes*: het aandeel FS-relaties. Norm: minstens 90%.
- *Harde constraints*: taken met een verplichte constraint of een MSO, MFO, SNLT of FNLT. Norm: hoogstens 5%.
- *Hoge speling*: taken met meer dan 44 werkdagen totale speling. Norm: hoogstens 5%. Vraagt een berekening.
- *Negatieve speling*: taken met een totale speling onder 0. Norm: geen. Vraagt een berekening.
- *Lange duur*: taken langer dan 44 werkdagen. Telt de baselineduur als de taak in de actieve baseline staat, anders de huidige duur. Norm: hoogstens 5%.
- *Ongeldige datums*: een werkelijke start of werkelijk einde ná de statusdatum, of een prognosestart of prognose-einde vóór de statusdatum. Norm: geen. Vraagt een statusdatum.
- *Resources*: taken zonder resource. Norm: geen. Alleen als het project resources gebruikt; anders n.v.t.
- *Gemiste taken*: van de taken die volgens de baseline vóór of op de statusdatum klaar moesten zijn, het aandeel dat later eindigt of later is voorspeld. Norm: hoogstens 5%. Vraagt een statusdatum en een actieve baseline.
- *Kritiek-padtest*: de app verlengt een kritieke taak met 100 werkdagen en rekent opnieuw, op een kopie, zonder het project te wijzigen. De test slaagt als de laatste taak van het project daarna niet vóór die taak eindigt. Getest wordt de kritieke, niet-voltooide taak met de vroegste start; de toelichting noemt de taak en hoeveel werkdagen het einde opschoof. In de weergave *Datums zoals opgeslagen* is deze test n.v.t. (*niet berekend*): de test rekent zelf, en het rapport toont dan de datums uit het bronbestand. Druk op Bereken (F5), dan draait de test weer.
- *CPLI*: (lengte van het kritieke pad + speling) / lengte van het kritieke pad. De lengte telt de werkdagen van de statusdatum tot het einde van de laatste taak; de speling is het verschil met het baseline-einde van die taak, of de berekende speling als de taak niet in de baseline staat. Norm: minstens 0,95. Vraagt een statusdatum.
- *BEI*: het aantal taken dat op de statusdatum voltooid is, gedeeld door het aantal dat volgens de baseline dan klaar had moeten zijn plus de taken zonder baseline. Norm: minstens 0,95. Vraagt een statusdatum en een actieve baseline.

Twee punten wijken af van het pamflet, omdat de app het begrip niet kent: *Lange duur* telt elke niet-voltooide taak, want het pamflet beperkt dit tot de detailplanningsperiode (rolling wave), en *Resources* kijkt alleen naar toegewezen resources, niet naar kosten. Het pamflet noemt voor de kritiek-padtest geen getal; de 100 werkdagen zijn een keuze van de app.

De controles staan in deze volgorde, met hun ernst. Fout: *Negatieve speling*, *Gemiste deadline*, *Geschonden constraint* en *Inconsistente voortgang* (werkelijke start of einde ná de statusdatum, prognosestart of prognose-einde vóór de statusdatum, 100% zonder werkelijk einde, werkelijk einde maar geen 100%, voortgang zonder werkelijke start). Waarschuwing: *Zonder voorganger (open begin)* en *Zonder opvolger (open einde)* (geen mijlpalen), *Lange duur*, *Lead (negatieve lag)*, *Harde constraint* (een verplichte constraint of een MSO, MFO, SNLT of FNLT), *Out-of-sequence voortgang* en *Gemiste taak (t.o.v. baseline)*. Info: *Near-critical*, *Hoge speling*, *Lange lag*, *Relatie anders dan FS* en *Zonder resource* (alleen als het project resources gebruikt). Het rapport bekijkt alleen bladtaken die geen hammock zijn. Het blok *Overzicht* telt *DCMA-markeringen*, *Fouten*, *Waarschuwingen*, *Ter informatie*, *Bladtaken* en *Relaties*; onder de DCMA-sectie staan een sectie *Overzicht* (per controle de ernst en het aantal) en een sectie *Bevindingen* (elke taak of relatie). Zonder berekening ontbreken de controles die speling nodig hebben.

## Resourcebelasting

Per resource per week of maand wat er gevraagd wordt tegenover wat beschikbaar is. Opties onder *Rapportopties*.

**Rapportageperiode:** — Standaard: *Hele project*. Effect: elke week of maand die de periode raakt, komt er in zijn geheel in. Zo toont een rij hetzelfde getal als het histogram.

**Aggregatie:** — Keuze uit *Per week* en *Per maand*. Standaard: *Per week*. Effect: een rij per kalenderweek (kolom *Week van*, met de maandag) of per kalendermaand (kolom *Maand*).

**Alleen overbelaste periodes** — Standaard: uit. Effect: aan laat alleen de weken of maanden met minstens één overbelaste dag zien.

De kolommen zijn *Resource*, *Type*, *Week van* of *Maand*, *Gevraagd*, *Beschikbaar*, *Verschil* (beschikbaar min gevraagd; negatief is een tekort), *Piek/dag* en *Overbelast*. *Gevraagd* is de som van de eenheid-dagen. Alleen weken of maanden mét vraag staan erin. Het blok *Overzicht* telt *Resources*, *Weken* of *Maanden*, *Overbelaste weken* of *Overbelaste maanden* en *Overbelaste resources*.

## Resourcetoewijzingen

Per resource de activiteiten waaraan hij hangt: wat doet deze ploeg of kraan? Opties onder *Rapportopties*.

**Rapportageperiode:** — Standaard: *Hele project*. Effect: met een periode komen alleen toewijzingen van activiteiten die de periode raken erin, plus achterstallig werk van vóór de referentiedag. *Hele project* filtert niet op datum.

**Voltooide taken meenemen** — Standaard: uit. Effect: aan neemt ook de toewijzingen van voltooide activiteiten mee.

De rijen staan per resource, en binnen een resource op start. Het blok *Overzicht* telt *Resources*, *Toewijzingen* en *Taken zonder resource*. De kolommen zijn *Resource*, *Type*, *WBS*, *Naam*, *Start*, *Einde*, *Rest*, *Inzet*, *Volt.*, *Kritiek* en *Status*. *Resource* en *Type* staan alleen op de eerste rij van een resource. Bij een kostenresource staat in *Inzet* het vaste bedrag, met *Bedrag* ervoor. De status per rij is dezelfde als bij het Voortgangsrapport: *Voltooid*, *In uitvoering*, *Niet gestart*, *Had moeten starten* of *Had moeten eindigen*.

## WBS-samenvatting

De planning opgerold per WBS-element: het managementoverzicht. Opties onder *Rapportopties*.

**Niveau:** — tot welk niveau de WBS wordt getoond. Keuze uit *Volledige WBS* en de niveaus 1 tot en met 8. Standaard: niveau 2. Effect: de ondertitel meldt *Tot en met niveau 2*.

**Activiteiten tonen** — Standaard: uit. Effect: aan toont onder elk element ook de bladtaken zelf.

De kolommen zijn onder meer *WBS*, *Naam*, *Start*, *Einde*, *Baseline start*, *Baseline einde*, *Duur*, *Volt.*, *Δ einde (wd)*, *Min. TF*, *Act.* (aantal activiteiten), *Krit.*, *Bezig* en *Klaar*. Start en einde van een verzameltaak komen uit de laatste berekening. De voortgang is duurgewogen over de bladtaken. *Min. TF* en de tellingen gaan over de bladtaken eronder. Het blok *Overzicht* telt *WBS-elementen* en *Activiteiten*.

**Geplande kosten** telt voor elk werkpakket de geplande uren maal het uurtarief en de bedragen van kostenresources op. Elke bladtaak telt één keer mee, ook als je alleen de fasen toont. De filterregels bepalen welke bladtaken meetellen. De laagste niveaugrens van filter en rapport bepaalt welke rijen je ziet. Een streepje betekent dat er geen bekend bedrag is. Een sterretje bij een bedrag of streepje betekent dat er een tarief of bedrag ontbreekt. Een kruisje (†) betekent dat de toegewezen uren niet berekend konden worden, bijvoorbeeld bij een handmatig geplande taak op een vrije dag. In beide gevallen zie je alleen de bekende kosten, ook in de PDF.

## Taken in de tabelrapporten

Vijf tabelrapporten kunnen een deel van de taken tonen: *Look-ahead*, *Kritiek & near-critical*, *Voortgangsrapport*, *Resourcetoewijzingen* en *WBS-samenvatting*. Ze hebben onder *Rapportopties* de keuzelijst *Taken:*. Elk rapport onthoudt zijn eigen keuze.

**Alle taken** — Standaard. Effect: het rapport kijkt naar de hele planning, zoals voorheen.

**Zoals de weergave** — Effect: het rapport gebruikt het filter van je huidige Gantt-diagram. Zonder filter op het scherm verandert er niets.

**Layout: …** — een layout met een filter: een die je zelf maakte of een meegeleverde (zie [Een layout maken en gebruiken](docs://howto-layouts-gebruiken)). Effect: het rapport gebruikt het filter van die layout; je Gantt-diagram verandert niet. Verwijder je de layout of haal je het filter eruit, dan toont het rapport weer alle taken, met een melding. Zolang je eigen layouts nog gelezen worden, wacht het rapport en kun je nog geen PDF maken. Lukt het lezen niet, dan blijft dat zo: kies dan *Alle taken* of een andere bron.

Het filter kiest de activiteiten zoals het scherm dat doet: de bladtaken die aan het filter voldoen, met hun verzameltaken erboven. Bovenaan het rapport, en in de PDF, staat dan bijvoorbeeld *12 van 40 activiteiten, gefilterd zoals de weergave.* Lege WBS-elementen tellen daarin niet mee, hammocks alleen in *Resourcetoewijzingen*, dat hun toewijzingen toont. Tellingen en het blok *Overzicht* gaan alleen over die activiteiten. In het *Voortgangsrapport* zijn *Baseline-einde* en *Prognose-einde* dan het laatste einde van de gekozen activiteiten, niet van het project. In *Kritiek & near-critical* telt *Kritieke ketens* alleen de ketens door de gekozen activiteiten. In de *WBS-samenvatting* lopen start, einde, duur en voortgang van een element dat niet al zijn activiteiten toont over de getoonde activiteiten; een getoonde hammock telt mee voor start, einde en duur, niet voor de voortgang. De periode *Hele project* blijft de hele planning.

*Planningsgezondheid*, *Voortgangscurve* en *Resourcebelasting* kijken altijd naar de hele planning: de DCMA-controle, de curve en de belasting van een resource zeggen alleen iets over het geheel.

## Rapportageperiode

Vier tabelrapporten werken met een *Rapportageperiode:*: *Look-ahead*, *Voortgangsrapport*, *Resourcebelasting* en *Resourcetoewijzingen*. Elk rapport onthoudt zijn eigen periode. Onder de keuzelijst staan *Van* en *Tot*, met de datums die de keuze oplevert. De Gantt-afdruk, ook met de layout Resourcediagram, heeft geen keuzelijst maar het vinkje *Eigen periode* (zie hierboven).

**Referentiedag.** Een periode met *Volgende* of *Afgelopen* telt vanaf de statusdatum van het project, of vanaf vandaag als er geen statusdatum is. Dan staat er in de tabelrapporten *Geen statusdatum ingesteld — het rapport rekent met vandaag (…).* Schuif je de statusdatum op, dan schuift het venster mee. Beide dagen tellen mee.

**Volgende week, Volgende 2 weken, Volgende 4 weken, Volgende 6 weken, Volgende 8 weken, Volgende 12 weken** — vanaf de referentiedag, 7 dagen per week lang. Bij statusdatum donderdag 20 mei loopt *Volgende week* van 20 tot en met 26 mei en *Volgende 4 weken* van 20 mei tot en met 16 juni.

**Afgelopen week, Afgelopen 2 weken, Afgelopen 4 weken, Afgelopen 6 weken, Afgelopen 8 weken, Afgelopen 12 weken** — dezelfde zes, maar teruggerekend: 7 dagen per week lang, tot en met de referentiedag. *Afgelopen 2 weken* loopt bij 20 mei van 7 tot en met 20 mei.

**Volgende maand, Afgelopen maand** — een kalendermaand vooruit of terug, tot een dag vóór dezelfde datum in de andere maand. *Volgende maand* loopt bij 20 mei tot en met 19 juni; *Afgelopen maand* loopt van 21 april tot en met 20 mei.

**Hele project** — van de eerste start tot het laatste einde van de planning.

**Aangepast** — je eigen periode. Effect: *Van* en *Tot* worden twee datumvelden. Ze beginnen met de datums van de keuze die je net had. De einddatum mag niet vóór de begindatum liggen (*De einddatum ligt vóór de begindatum.*) en beide velden moeten gevuld zijn (*Vul beide datums in.*). Klopt de invoer niet, dan blijft het rapport op de laatste geldige periode staan.

## Zie ook

- [Een rapport maken en afdrukken](docs://howto-rapport-maken-en-afdrukken): het hele traject van rapporttype tot PDF.
- [De rapportageperiode kiezen](docs://howto-rapportageperiode-kiezen): stappen en voorbeelden.
- [Rekenopties en conventies](docs://ref-rekenopties-en-conventies): wat kritiek en near-critical betekenen.
- [Voortgang bijwerken](docs://howto-voortgang-bijwerken): de statusdatum en de baseline waar de rapporten mee rekenen.
- [Overbezetting oplossen](docs://howto-overbezetting-oplossen): wat je doet met de overbelaste weken uit de Resourcebelasting.
- [Import- en exportformaten](docs://ref-import-exportformaten): PDF naast de andere formaten.
- [De Vaart Apartment Complex](examples://showcase-appartementencomplex.ifc): twee baselines met voortgang en statusdatum, om het variance-rapport mee te bekijken.
