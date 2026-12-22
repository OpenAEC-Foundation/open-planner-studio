# Resources toewijzen met een curve

Doel: een resource op een taak zetten, met een inzet per dag en een curve die bepaalt hoe die inzet over de dagen van de taak verdeeld is.

## Wanneer je dit nodig hebt

Zodra je wilt zien wie wanneer waar werkt: de metselaar op het buitenspouwblad, de kraan op de kanaalplaten. Zonder toewijzing is er geen belasting en dus ook geen histogram of overbezetting.

Twee vaktermen. De **inzet** (in het paneel en in het venster *Toewijzen* het veld *Inzet*) is hoeveel van de resource er per werkdag aan de taak werkt: 1 is één metselaar, 2 zijn er twee, 0,5 is een halve dag. De **curve** bepaalt hoe het totaal, inzet maal duur, over de werkdagen van de taak wordt verdeeld. Werk is zelden gelijkmatig: bij een muur is het begin rustig, het midden druk en het einde weer rustig.

Het buitenspouwblad duurt 6 werkdagen. Met één metselaar en de curve *Uniform* is dat 1 eenheid op elk van de 6 dagen, samen 6. Met de curve *Klokvorm* blijven het samen 6 eenheden, maar de verdeling wordt 0, 1, 2, 2, 1 en 0.

## Stappen

Je kunt een resource op twee manieren toewijzen. De resource moet al bestaan (zie [Resources beheren](docs://howto-resources-beheren)).

### Via het lint

1. Selecteer één taak in de takenlijst. Het moet een gewone taak zijn, geen fase. Op een mijlpaal toont het venster alleen kostenresources.
2. Kies *Resources › Toewijzing › Toewijzen ▾*.
3. Vul in het venster de *Inzet* in (standaard 1) en kies de *Curve* (standaard *Uniform*). Ze gelden voor de resource die je nu kiest.
4. Klik op de resource. Het venster sluit en de toewijzing staat er.

Voor een tweede resource open je het venster opnieuw. Resources die al op de taak staan, ontbreken in de lijst.

### Via het paneel Eigenschappen

1. Selecteer de taak. Het paneel *Eigenschappen* staat rechts; zie je het niet, zet het dan aan met *Beeld › Panelen › Eigensch.*
2. Kies in het blok *Toewijzingen*, helemaal onderaan, bij *Resource toewijzen* de resource. De toewijzing begint met een inzet van 1 en de curve *Uniform*.
3. Pas per toewijzing de *Inzet* aan. Klik op de naam van de resource om *Curve* te tonen, en kies daar een andere curve.

Zo wijzig je ook een bestaande toewijzing. Met de prullenbak (*Verwijderen*) aan het eind van de regel haal je de toewijzing van de taak. De resource zelf blijft bestaan. Met *Verplaats naar…* (zichtbaar na een klik op de naam) zet je de toewijzing over op een andere taak.

### De curves

- *Uniform*: elke dag evenveel. Dit is de standaard en past bij werk dat elke dag even zwaar is.
- *Vooraan belast*: het begin is zwaarder dan het einde. Past bij werk dat begint met een zware inzet, zoals het uitzetten.
- *Achteraan belast*: het einde is zwaarder dan het begin. Past bij werk dat naar de afronding toe drukker wordt.
- *Klokvorm*: een piek in het midden, met een rustig begin en einde. Past bij een muur die rustig begint, in het midden volop draait en uitloopt.
- *Vroege piek*: een piek voor het midden. Past bij werk dat snel op stoom komt.
- *Late piek*: een piek na het midden. Past bij werk waarvan de drukte pas laat komt.
- *Dubbele piek*: twee pieken. Past bij werk met twee drukke momenten.
- *Schildpad*: een rustig begin en einde met een brede piek in het midden. Past bij lang werk dat geleidelijk opbouwt en afbouwt.

De curve verandert alleen de verdeling. De duur, de datums en het totaal blijven gelijk. Je hoeft daarna niet te herberekenen. Het histogram past zich direct aan. Kies *Resources › Histogram › Histogram* om het te zien. Selecteer je een taak, dan toont het histogram alleen de belasting van die taak.

## Valkuilen en wat de app dan doet

**Een curve kan de piek boven je inzet uitduwen.** Bij een heel getal als inzet rondt de app de waarde per dag af op hele eenheden, en het totaal blijft gelijk. Metselaar met inzet 1 op het buitenspouwblad en de curve *Klokvorm* geeft 0, 1, 2, 2, 1, 0. Op de twee middelste dagen is dat 2 eenheden tegenover een *Max. eenheden* van 1. Het histogram kleurt die dagen rood en de resource telt als overbezet. Kies een andere curve, of verdeel de uren zelf (zie [Urenverdeling aanpassen](docs://howto-urenverdeling-aanpassen)). Bij een inzet als 0,5 rondt de app af op honderdsten. Op een korte taak met een hele inzet wordt de vorm daardoor grof: over 10 dagen geeft *Schildpad* bij inzet 1 de verdeling 0, 1, 1, 2, 2, 1, 1, 1, 1, 0, precies dezelfde als *Vroege piek*.

**Geen fase, en op een mijlpaal alleen kosten.** Bij een fase is de knop *Toewijzen* uitgeschakeld, en in *Eigenschappen* staat *Toewijzingen zijn niet mogelijk op samenvattingstaken.* Heeft de fase toch toewijzingen, bijvoorbeeld uit een geopend bestand, dan staan ze eronder: klik op de naam en kies *Verplaats naar…*, of verwijder ze. Op een mijlpaal kun je alleen een kostenresource toewijzen; zie [Een vast bedrag toekennen](docs://howto-vast-bedrag-toekennen).

**Een resource maar één keer per taak.** Staat de resource al op de taak, dan staat hij niet meer in de lijst. Staan alle resources al op de taak, dan meldt de app *Alle resources zijn al toegewezen.* Bestaat er nog geen resource, dan meldt hij *Maak eerst resources aan (Resources-tab).*

**De inzet moet groter zijn dan 0.** Een waarde van 0 of lager neemt de app niet over.

**Materiaal.** Bij een materiaalresource is de inzet de hoeveelheid per dag, in de eenheid van de resource, bijvoorbeeld m³. Materiaal telt niet mee voor de duur van de taak.

**Een taaktype kan de duur aanpassen.** Staat de taak op *Vast werk* of *Vaste inzet*, dan verandert een tweede resource de duur van de taak. De planning is dan verouderd; druk op **Bereken** (F5). Zie [Taaktype kiezen](docs://howto-werkregel-kiezen).

**Een eigen verdeling.** Heeft de toewijzing al een eigen urenverdeling, dan staat de curve uitgeschakeld op *Contour*. Laat die verdeling eerst los via *Urenverdeling…*.

**Terugdraaien.** Een toewijzing maken, wijzigen of verwijderen kun je met *Ongedaan* (Ctrl+Z) terugdraaien.

## Zie ook

- [Urenverdeling aanpassen](docs://howto-urenverdeling-aanpassen): de uren per dag zelf bepalen.
- [Overbezetting oplossen](docs://howto-overbezetting-oplossen): wat je doet als een resource op een dag te veel moet doen.
- [Taaktype kiezen](docs://howto-werkregel-kiezen): wat er gebeurt met de duur als je de inzet wijzigt.
- [Resourcepaneel](docs://ref-resourcepaneel): alle velden en knoppen van het resourcepaneel.
- [De Vaart Apartment Complex](examples://showcase-appartementencomplex.ifc): alle vijf de resourcetypes, zes van de acht curves en een torenkraan met een capaciteitsstap vanaf 30 augustus 2027.
