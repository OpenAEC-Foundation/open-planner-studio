# Voortgang bijwerken

Doel: de werkelijke stand van het werk in de planning zetten en de planning opnieuw doorrekenen: welke taken klaar zijn, welke lopen en hoeveel er nog te doen is.

## Wanneer je dit nodig hebt

Je werkt de voortgang bij op vaste momenten, bijvoorbeeld elke vrijdag als de uitvoerder de stand doorgeeft. Zo ziet de planning wat er werkelijk gebeurd is en rekent zij het restwerk vanaf de statusdatum door.

## Stappen

### 1. Zet de statusdatum

De statusdatum is de dag waarop je de stand opneemt. Zet hem vóór je voortgang invult.

1. Ga naar *Planning › Baselines & voortgang › Statusdatum*.
2. Typ de datum in de drie vakjes voor dag, maand en jaar (in de volgorde van je datumnotatie), bijvoorbeeld 28, 06 en 2027, en druk op Enter. De app springt zelf naar het volgende vakje.
3. Heeft de projectkalender werktijdblokken (het blok *Werktijden* in het venster *Kalenders*)? Dan rekent de app in uren en staat rechts een tijdveld, bijvoorbeeld 17:00. Typ een andere tijd, bijvoorbeeld 12:00, en druk op Enter. Maak je het tijdveld leeg, dan blijft alleen de datum over. Wijzig je alleen de datum, dan blijft de tijd staan. De tijd volgt je tijdnotatie (24 of 12 uur). Zonder werktijdblokken rekent de app in hele dagen: dan is er geen tijdveld en staat de statusdatumlijn op het begin van de dag.
4. Met het kruisje naast het veld maak je de statusdatum weer leeg.

Neem je de stand vrijdag na werktijd op, dan zet je de statusdatum op de eerstvolgende werkdag, maandag. De app plant het restwerk vanaf het begin van de statusdatum.

Vul je voortgang in terwijl er nog geen statusdatum is, dan zet de app hem op vandaag en meldt: *Statusdatum op vandaag gezet (…).* Doe dit dus liever eerst zelf.

### 2. Vul de voortgang in

Kies de manier die bij je situatie past. Ze maken hetzelfde resultaat.

**Eén taak in het paneel Eigenschappen.** Handig als je één taak bijwerkt.

1. Klik op de taak. Zie je het paneel *Eigenschappen* niet, zet het dan aan met *Beeld › Panelen › Eigensch.*
2. Sleep de schuif *Voortgang (%)* naar het percentage dat klaar is.
3. Vul zo nodig *Werkelijke start* en *Werkelijk einde* in, op dezelfde manier als de statusdatum. Het veld *Resterend* rekent de app zelf uit; je kunt het hier niet wijzigen.
4. Weet je bij een lopende taak wanneer hij klaar is? Vul die datum in bij *Verwacht einde*. De balk loopt dan tot en met die dag en de opvolgers rekenen daarmee verder, wat het percentage ook is. Laat je het veld leeg, dan rekent de app met het resterende werk.

Bij een mijlpaal staat er één veld, *Werkelijke datum*. Typ je bij een mijlpaal alleen een datum, hier of in de tabel, dan houdt hij de tijd die hij in de planning had. Voorbeeld: *Oplevering* staat gepland op maandag 16:00 en je typt woensdag; dan wordt het woensdag 16:00. Stond de mijlpaal op het begin of einde van de werkdag, dan komt hij op het begin of einde van de dag die je typt. Eindigt de vrijdag om 12:00, dan wordt *Oplevering* op vrijdag 12:00. Ligt de mijlpaal midden op de dag en eindigt de dag die je typt vóór die tijd, dan krijgt hij het einde van die dag: *Keuring* op maandag 14:00, afgemeld op die vrijdag, wordt vrijdag 12:00. Begint de dag die je typt pas na die tijd, dan krijgt hij het begin. Stond de mijlpaal buiten de werktijd, bijvoorbeeld door een handmatig vastgezet moment, dan krijgt hij de dichtstbijzijnde rand van de dag die je typt. Was hij te laat, dan het einde; was hij te vroeg, dan het begin. Voorbeeld: werktijd ma–do 07:00–16:00 en vr 07:00–12:00. *Oplevering* stond op maandag 18:00; afgemeld op vrijdag 5 juni wordt het vrijdag 12:00. Stond hij op maandag 05:00, dan wordt het vrijdag 07:00. Typ je zelf een tijd, dan geldt die.

**Een percentage kiezen in het menu.** Handig voor een snelle stand.

1. Klik met de rechtermuisknop op de taakbalk in de Gantt.
2. Kies *Voortgang* en dan 0%, 25%, 50%, 75% of 100%.

**Meerdere taken in de tabel.** Handig als je een hele lijst bijwerkt.

1. Klik op de **+** rechts in de kop van de takenlijst (*Kolom toevoegen*) en open de categorie *Voortgang*. Voeg de kolommen *Werkelijke start*, *Werkelijk einde*, *Resterend* en *Status* toe. De kolom *Voortgang* staat al op het tabblad *Tabel*.
2. Klik op een cel, typ de waarde en druk op Enter. Een percentage typ je als `50` of `50%`, een datum als `25-06-2027`, een resterende duur als `1`.
3. Bij *Status* dubbelklik je op de cel (of druk je op Enter) en kies je *Niet gestart*, *Bezig* of *Voltooid*.

Typ je een resterende duur, dan rekent de app het percentage terug: bij een taak van 2 werkdagen geeft een rest van 1 een percentage van 50. Een rest van 0 maakt de taak voltooid. De kolom *Werkelijke duur* (ook in de categorie *Voortgang*) werkt andersom: typ hoeveel werk al gedaan is, en de app rekent het percentage uit. Bij een taak van 4 werkdagen geeft een werkelijke duur van 1 een percentage van 25. Kies je bij *Status* *Niet gestart*, dan gaat het percentage naar 0 en verdwijnen de werkelijke datums.

**Alles van één taak in het venster Taak bewerken.** Klik met de rechtermuisknop op de taak en kies *Bewerken...*. De voortgangsvelden staan er ook. Ze gelden pas als je op *Opslaan* klikt.

**Veel taken tegelijk uit een spreadsheet.** Zie [Voortgang uit een spreadsheet importeren](docs://howto-voortgang-importeren).

### 3. Reken de planning door

Elke wijziging in voortgang of statusdatum maakt de planning verouderd: de statusbalk meldt *Verouderd — herbereken (F5)*. Druk op **Bereken** (F5), bijvoorbeeld via *Planning › Planning › Bereken*. Staat [Automatisch berekenen](settings://autoCalc) aan (onder *Instellingen › Project › App-instellingen*, groep *Planning*), dan doet de app dit zelf.

## Resultaat controleren

- Op de statusdatum staat in de Gantt een gestippelde lijn met de datum in de kop. Bij lopende taken buigt de lijn uit naar het percentage in de balk. Aan of uit zet je die met *Beeld › Baselines & voortgang › Voortgangslijn* en *Statusdatumlijn*.
- Het voltooide deel van een balk wordt grijs; de rest houdt zijn kleur. Een taak die helemaal klaar is, is helemaal grijs, met een vinkje voor de naam en zonder spelingsband. Ook de balk van een fase wordt grijs tot zijn afgeleide percentage, zodat je per fase ziet hoe ver het werk is. Toon je voorgangers of opvolgers van een taak, dan houden die balken hun markeerkleur, ook als ze klaar zijn.
- Voltooide taken zijn nooit rood: met een statusdatum is een voltooide taak niet kritiek.
- Fasen tonen een afgeleid percentage en het einde van de planning kan opgeschoven zijn.
- Heb je een baseline opgeslagen, dan staat onder elke balk de oorspronkelijke planning en laat het rapporttype *Variance* de afwijking zien.

## Valkuilen en wat de app dan doet

**Een datum na de statusdatum.** Je mag een werkelijke start of een werkelijk einde na de statusdatum invullen. Zo vul je eerst alle taken in en zet je de statusdatum als laatste. Tot dat moment staat er een waarschuwingsteken bij de datum: *Ligt na de statusdatum*. Het paneel *Waarschuwingen* noemt de taak ook. Zodra de statusdatum op of na de datum ligt, verdwijnt het teken. Heeft het project nog geen statusdatum, dan zet de app hem op vandaag en weigert ze een datum na vandaag: *Actuals kunnen niet ná de statusdatum liggen*. Zet in dat geval eerst zelf een statusdatum.

**Een verwacht einde dat niet kan.** Valt het resterende werk na het *Verwacht einde*, dan kan de taak op die dag niet klaar zijn. Dat gebeurt als de statusdatum voorbij die dag ligt, als de taak pas later begonnen is of als hij op een voorganger moet wachten. De app meldt dan na het berekenen *Dit einde kan niet: het resterende werk valt na deze datum. Vul een nieuwe datum in.* De taak rekent met het resterende werk, tot je een nieuwe datum invult. Is de taak klaar, dan telt het werkelijke einde.

**Een taak die pas na de statusdatum zou beginnen.** Vul je voortgang in bij een taak die volgens de planning nog niet begonnen zou zijn, dan opent het venster *Werkelijke start opgeven*. Het vraagt wanneer de taak werkelijk begon; het voorstel is de statusdatum. Met *Voortgang toepassen* leg je het vast, met *Annuleren* verandert er niets. Met de **?** in de kop open je dit Help-artikel zonder de voortgang toe te passen. Ga terug uit Help om dezelfde vraag met je ingevulde datum weer te zien. Kwam de vraag vanuit *Taak bewerken*, dan blijft ook dat concept bewaard; het staat na terugkeer weer achter de vraag. Ook ongeldige datuminvoer en de bijbehorende foutmelding blijven bewaard. Zolang de vraag wacht, kun je vanuit Help geen ander project openen of het huidige sluiten; beantwoord of annuleer eerst de vraag. Ook Ongedaan maken en Opnieuw (in de titelbalk én via sneltoetsen) en de overige achtergrondbediening wachten tot je de vraag hebt beantwoord of geannuleerd.

**100 % zonder werkelijk einde.** Zet je een taak op 100 %, dan neemt de app haar geplande einde over. Een taak van 28 tot en met 30 oktober houdt zo 30 oktober als einde, ook als de statusdatum later ligt. Ligt het geplande einde na de statusdatum, dan geldt de statusdatum. Ligt ook de werkelijke start na de statusdatum, dan houdt de taak haar geplande einde. Weet je wanneer de taak echt klaar was, vul dan die datum in.

**Een percentage onder 100 %.** Zet je een voltooide taak terug onder de 100 %, dan vervalt het werkelijke einde. Wis je alleen het werkelijke einde, dan gaat het percentage naar 0 en blijft de taak *Bezig*. Wil je de taak weer als niet begonnen laten tellen, wis dan ook de werkelijke start, of kies in de tabel bij *Status* *Niet gestart*.

**0 % met een werkelijke start.** Heeft een taak een werkelijke start, dan telt hij als begonnen, ook op 0 %. Het restwerk is dan de volle duur, tenzij je in de tabel bij *Resterend* een andere waarde invult. Wis de werkelijke start om hem weer als niet begonnen te laten tellen.

**De duur van een lopende taak wijzigen.** Het gedane werk blijft gedaan en het percentage past zich aan. Een taak van 5 werkdagen op 60 % die je op 10 werkdagen zet, staat daarna op 30 %. Een duur die korter is dan het gedane werk weigert de app: *‘Binnenspouwblad metselen’ is al voor 60% gedaan: een duur korter dan het gedane werk kan niet. De duur is niet gewijzigd.* In de tabel meldt de cel *Deze duur is korter dan het werk dat al gedaan is.*

**De restduur is exact.** De app rondt de restduur niet af op hele werkdagen. Bij een taak van 2 werkdagen geeft 75 % een rest van 0,5 werkdag.

**Voortgang zonder statusdatum.** Heeft het project voortgang maar geen statusdatum, bijvoorbeeld nadat je hem met het kruisje wiste, dan rekent de app een lopende taak vooruit met de restduur maar terug met de volle duur. De speling komt dan negatief uit en de taak lijkt kritiek. Ook een voltooide taak kan dan kritiek zijn. Zet de statusdatum weer.

**Een gestarte balk slepen.** De start van een gestarte taak is de werkelijke start en verschuift niet. Bij een voltooide taak verschuiven begin en einde niet. De app meldt dan bijvoorbeeld *'…' is gestart: de start is de werkelijke start en verschuift niet. Wijzig die via de voortgang.* Wijzig dan de *Werkelijke start* of het *Werkelijk einde*.

**Een fase.** Een fase heeft geen eigen voortgang. In het paneel staat *Afgeleid uit de onderliggende taken: wijzig de voortgang daar. De samenvattende taak volgt na berekenen (F5).* In de tabel meldt de cel *De voortgang van een samenvattende taak wordt afgeleid uit de onderliggende taken en kan hier niet worden gewijzigd.*

**De statusdatum later verzetten.** Het restwerk van lopende taken begint op de nieuwe statusdatum. Verzet hem dus samen met een update van de voortgang. Niet-gestart werk schuift normaal mee naar de nieuwe statusdatum, behalve in het profiel Microsoft Project. De statusdatum overschrijft een geldige, verplichte begin- of einddatum niet, ook als die eerder ligt.

**Een vergissing.** Elke voortgangswijziging is één stap voor Ctrl+Z.

## Zie ook

- [Voortgang uit een spreadsheet importeren](docs://howto-voortgang-importeren): voortgang van veel taken tegelijk inlezen.
- [De voortgangsmodus kiezen](docs://howto-voortgangsmodus-kiezen): wat de app doet met een taak die al begonnen is terwijl zijn voorganger nog loopt.
- [Een baseline opslaan en beheren](docs://howto-baseline-opslaan-en-beheren): de oorspronkelijke planning vastleggen om de voortgang mee te vergelijken.
