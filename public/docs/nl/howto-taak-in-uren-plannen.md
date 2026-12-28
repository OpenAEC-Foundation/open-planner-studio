# Een taak in uren plannen

Doel: taken plannen in werkuren, naast taken in dagen.

## Wanneer je dit nodig hebt

Een kraan huur je per uur, een stort duurt zes uur en een nachtploeg werkt buiten de dagdienst. De duur in uren is altijd beschikbaar. De kalender bepaalt wanneer die uren passen.

## Stappen

### De duur invoeren

1. Selecteer de taak en open bij *Eigenschappen › Tijd* het veld *Duur*.
2. Typ bijvoorbeeld `12u` of `1u 30m` en druk op Enter. Ook `h` is een urenafkorting.
3. Druk op **Bereken** (F5).
4. Kies bij *Beeld › Tijdschaal* de schaal *Uur* om de uren in de tijdkop te zien.

Bij de schaal *Dag* verschuift een balk per hele dag. Vanaf uurzoom verschuift hij per uur; met [Kwartieren tonen bij ver inzoomen](settings://quarterHourZoom) aan en voldoende inzoomen per kwartier.

### De eenheidskeuze tonen

1. Open *App-instellingen* en kies links de groep *Planning*.
2. Zet [Gemengde dag/uur-planning toestaan](settings://mixedDayHour) aan.

Daarmee verschijnt de keuzelijst *Duureenheid*. Zonder die lijst kun je nog steeds een duur met een eenheid typen.

### Meer taken tegelijk omzetten

1. Selecteer de taken in de Gantt of de tabel. Een geselecteerde fase neemt al haar subtaken mee, ook als ze is ingeklapt. Ctrl+A selecteert alle zichtbare taken en fasen. Wil je de hele planning omzetten, zet dan eerst een filter uit: taken die het filter verbergt, selecteert Ctrl+A niet.
2. Klik met rechts op een van de geselecteerde taken en kies *Duureenheid › Dagen* of *Duureenheid › Uren*. Of kies op het lint *Planning › Planningswijze › Duur* de keuze **In dagen** of **In uren**.
3. Druk op **Bereken** (F5).

De app rekent elke taak om zoals bij de keuzelijst *Duureenheid*, met de werktijd per dag van de eigen kalender: 3 dagen op een kalender van 8 uur worden `24u`, 2,5 dagen op een kalender van 6 uur `15u`. Een lopende taak houdt haar voortgang en een onderbreking blijft op dezelfde plek. Onder het OPS-profiel hangt de omzetting af van de dagen waarop de taak valt. De app rekent met de plek die **Bereken** de taak zou geven, ook als je nog niet opnieuw hebt berekend. Met *Ongedaan maken* zet je de hele omzetting in één stap terug. Een taak die je zelf en via haar fase selecteert, wordt één keer omgezet. Hammocks en mijlpalen zonder duur slaat de app over, want ze hebben geen eigen duur. Een melding noemt hoeveel taken zijn omgezet en wat is overgeslagen. Zonder selectie staat de lintknop *Duur* uit.

### Nieuwe taken standaard in uren

1. Open *Projectinstellingen*.
2. Kies bij *Standaardmaat voor nieuwe taken* de *Urenmaat* en klik op *Toepassen*.

Nieuwe taken krijgen de gekozen maat. Dezelfde keuze staat bij het maken van een project, naast de ploegpreset. Onder het P6- en het MSP-profiel staat de keuze vast op *Urenmaat*. De uitleg onder de keuzelijst zegt dat dan.

Een fase waarvan de berekening de duur uit haar taken afleidt, toont die duur in dezelfde maat. Heeft het project de dagenmaat en de fase taken in uren, dan staat de fase in dagen: 22 werkuren op een kalender van 8 uur per dag staat als `2,75d`. De omrekening gebruikt de werktijd per dag van de projectkalender, ook als de fase een eigen kalender heeft, want daarop rekent de app de duur van een fase. Heeft de projectkalender in die periode geen werktijd, zoals bij een fase met alleen weekendwerk, dan telt de kalender van de taken, met de werktijd per dag van die kalender. Voor taken in verstreken tijd is dat 24 uur per dag: twee dagen uitharden in het weekend staat als `2d`. Alleen de weergave verandert: de datums, de speling en het opgeslagen bestand blijven hetzelfde. Dat geldt ook voor een fase die in *Datums zoals opgeslagen* haar duur uit het bestand toont; die duur rekent de app om met de werktijd per dag waarin het bestand hem bewaarde, dus met de eigen kalender van de fase. Een fase in verstreken tijd rekent met 24 uur per dag. Een handmatig geplande fase houdt haar eigen maat. De WBS-samenvatting toont een fase altijd in werkdagen.

## Valkuilen en wat de app dan doet

**Afgeleide duur.** Bij een fase, een hammock of een mijlpaal met nul duur kun je de duur niet zelf typen.

**Vast werk.** Een taak met het taaktype *Vast werk* heeft altijd de urenmaat. Zet je een taak van 3 d op *Vast werk*, dan wordt het 24 u: 3 × de werktijd per dag. Het einde kan daardoor verschuiven, net als bij een duurwijziging. In de tabel kun je zo'n taak niet terugzetten naar dagen. Bij het omzetten van meer taken tegelijk blijft zo'n taak in uren.

**Een dagtaak na een urentaak.** Een opvolger met een relatie Eind-Start begint op het moment dat de voorganger klaar is, ook midden op een dag. Op de standaardkalender (07:00 tot 16:00): eindigt een urentaak dinsdag om 11:00, dan begint een dagtaak van 2 dagen ook dinsdag om 11:00 en eindigt hij donderdag om 11:00. Eindigt een dagtaak op een hele dag, dan is hij klaar aan het einde van de werktijd, bijvoorbeeld dinsdag 16:00. Een urentaak daarna begint op het volgende werkmoment: woensdag 07:00.

**Duurweergave in OPS.** De instelling [Duurweergave](settings://durationDisplay) (groep *Notatie*) is grijs: elke taak toont zijn eigen maat. Onder het P6- en MSP-profiel blijft de keuze actief.

## Zie ook

- [Taakdialoog en eigenschappenpaneel](docs://ref-taak-eigenschappen): de velden *Duur* en *Duureenheid*.
- [Werktijden instellen](docs://howto-werktijden-instellen): de kalender.
- [App-instellingen](docs://ref-instellingen): weergave en kwartierzoom.
