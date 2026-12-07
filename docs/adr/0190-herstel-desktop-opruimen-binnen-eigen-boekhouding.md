# Herstel op de desktop: opruimen binnen de eigen boekhouding

Op de desktop staan alle herstelbestanden in één appDataDir. Elke start en elke instantie van dezelfde build gebruikt
daar dezelfde naambasis, en de basis `recovery` van de productiebuild is een voorvoegsel van de basis van elke
dev-worktree (bevinding K5 in `docs/onderhoudbaarheid/README.md`). Vegen op voorvoegsel wiste daardoor bij twee vensters
elke ronde de snapshots van het andere venster, en vanuit de productiebuild de snapshots van elke dev-worktree. Een
auto-saveronde ruimt daarom op exacte naam op, en alleen wat in de eigen boekhouding staat. Welke namen dat zijn,
bepaalt `planRecoveryCleanup` met de naamherkenning van `recoveryNames` in `recoveryPaths.ts`
(`check-recovery-isolation.ts`, delen 1 tot en met 4, 6 en 9).

De regels van een manifest met een andere `ownerId` (`foreign` in `manifestOwnership`) zijn geen opruimkandidaat en gaan
mee in het nieuwe manifest (`carryOver`), omdat `loadTauri` bij een geldig manifest met regels alleen die regels
aanbiedt (ADR 0192). `instanceId` is per proces nieuw, dus ook het manifest van een vorige start heeft een andere
eigenaar. Het nieuwe manifest krijgt de eigen `ownerId`. Daarom onthoudt `saveTauri` de meegedragen snapshots in
`adoptedIfc`: anders zijn het in de volgende ronde regels van een eigen manifest en dus opruimkandidaat.
`heartbeatAt` wordt geschreven, maar beslist niet over wissen: een verse heartbeat is niet te onderscheiden tussen een
tweede venster dat nu draait en een proces dat net crashte, precies het geval waarvoor herstel bestaat. Elke drempel
kiest dus tussen het wissen van de bestanden van een levend venster en die van een crashslachtoffer. K5 stelde een
heartbeat voor; die is daarom niet als wisregel gebruikt.

## Gevolgen

- Een manifest zonder `ownerId` (`legacy`, een v1-manifest) valt onder de eigen opruiming. Het komt van een build zonder
  eigenaarschap, dus van een vorige start en niet van een gelijktijdige instantie; zonder die regel ruimde de eerste
  start na een update nooit meer op (`check-recovery-isolation.ts`, 4k en 4l). Om zo'n set uit te stellen, neemt
  `holdTauri` de regels eerst over in `adoptedIfc`; zonder dat vasthouden ruimde de eerste ronde ze op
  (`check-recovery-web-hold.ts`, het desktopdeel, geval 1).
- Een overgenomen snapshot (`adoptedIfc`) ruimt `planRecoveryCleanup` niet op, tenzij `saveTauri` hem als vervangen
  meegeeft (`replaced`): hij is aantoonbaar hersteld (`restoredIfc`) en zijn naam staat buiten de nieuwe set. Dat
  gebeurt wanneer een nieuwe generatie hem vervangt of het herstelde document inmiddels is gesloten. Een toevallig gelijk
  document-id van een vreemde of uitgestelde snapshot geeft dat recht niet. Wanneer die bescherming vervalt, staat in
  ADR 0191. Een geslaagde mapscan kan aantonen dat een snapshot ontbreekt (4i, 4i2 en 4j). Mislukt de scan, dan
  blijven vreemde en overgenomen regels behouden. De ronde slaat het opruimen op basis van de mapscan over.
- Heeft een meegedragen regel hetzelfde document-id als een eigen document, dan laat `saveTauri` de meegedragen regel
  weg: twee regels met hetzelfde id zouden één document twee keer herstellen.
- Een halffabricaat (`.tmp`) wijst `planRecoveryCleanup` op exacte naam aan en niet met een sweep, omdat een andere
  instantie er op hetzelfde moment een kan schrijven (6a).

Drie routes ruimen op, elk met een eigen reden:

- Een auto-saveronde (`planRecoveryCleanup`): alleen de eigen boekhouding, zoals hierboven.
- Expliciet verwerpen (`planRecoveryClear` via `clearTauri`; 7a tot en met 7g, 9n en
  9o): breder dan de ronde en los van de eigenaar. Een stabiele snapshot die blijft staan, kan bij een latere terugval
  van `loadTauri` op de mapscan (ADR 0192) opnieuw als herstelkandidaat verschijnen, ook als het manifest haar niet
  noemde. Welke bestanden weggaan, bepaalt `planRecoveryClear`; dat kunnen ook bestanden zijn die de planner niet
  aangeboden kreeg.
- De schone afsluiting (`clearOwnTauri`; 8a tot en met 8f, 9p en 9q): `planRecoveryExitClear` ruimt snapshotnamen
  uit `ownWritten` en bevestigde herstelde snapshots op. Uitgestelde namen blijven beschermd. Bij een mislukte
  mapscan blijven uitgestelde regels in het manifest staan en vervalt opschoning die op de mapscan steunt.

Na een geslaagde manifeststap probeert de opschoning alle geplande namen. Een mislukte verwijdering blijft
op exacte naam geboekt. Dat geldt ook voor een bronarchief waarvan de verwijzing verviel terwijl de mapscan mislukte,
inclusief een al bestaand archief dat de sessie heeft hergebruikt. Een volgende herstelronde of afsluiting controleert
opnieuw de mapscan en de manifestverwijzingen voordat ze het archief probeert te verwijderen.
Alle fouten worden gelogd. Bij afsluiten en verwerpen bereikt de eerste fout de aanroeper zodra de hele lijst is
doorlopen.
