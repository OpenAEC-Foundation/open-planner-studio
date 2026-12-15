# Keuzes in de herstelronde die verrassen

De modules rond de herstelronde in `src/services/recovery/` bevatten vier keuzes die een lezer zonder uitleg zou
terugdraaien. De besluiten van de herstelopslag zelf staan in ADR 0190 tot en met 0195.

## Gevolgen

- **Terugval van de herstelworker** (`createRecoverySnapshotSerializer`, `recoverySnapshotSerializer.ts`). Alleen een
  inhoudelijke writerfout (`RecoverySerializationError`, `IfcCalendarTimePrecisionError`) blijft een fout; de worker
  blijft dan in gebruik. Elke andere fout (de worker start niet, een clone- of transportfout, een crash, geen antwoord
  binnen 60 s) tijdens een lopende ronde stopt de worker en schrijft die versie en de volgende op de hoofdthread, ook
  na een geslaagde start: crashherstel mag niet uitvallen omdat een worker hapert. De invoer ligt vast vóór de eerste
  `await`, dus de terugval schrijft dezelfde versie als de worker.
- **Samenvoegen van herstelrondes** (`createTickQueue`, `src/services/asyncUtil.ts`). De gedeelde belofte bestaat al
  voordat `round` draait, ook als die synchroon gooit, en de `finally` direct na de lus zet `inFlight` terug op `null`
  in dezelfde microtask als waarin de lus voor het laatst naar `pending` keek. Een losse `.finally` erachter laat een verzoek dat tussen die twee
  momenten binnenkomt een belofte terugkrijgen die zijn ronde nooit draait; de updater wacht op die belofte vóór hij
  herstart.
- **Bevestigen van `pendingSha256`** (`runRecoveryTick`, `recoverySnapshot.ts`). De bevestiging leest wat
  `saveRecovery` werkelijk in het manifest schreef (`RecoveryWritten.pending`), niet de gepersisteerde basis van de
  tracker: mislukt een bronkopie, dan laat `saveRecovery` de bronverwijzing (en dus `pendingSha256`) uit het manifest
  weg terwijl die basis haar wel noemt. Zo bevestigt ook een document met een bronkopie zijn eigen vervanging, zoals
  een kopie die na een PR E-kopie het bestand van het origineel vervangt (#1644, bevinding 1).
- **Een opslag vóór de volgende herstelronde** (`recoverySaveMarks.ts`, `recordSavedAfter` in `recoveryStore.ts`,
  knownbug 2424). Ctrl+S en Automatisch opslaan naar een eigen pad op de desktop leggen vlak vóór het plaatsen in de
  manifestregel van het document `savedAfter` vast: pad, grootte en sha256 van de bytes die komen. Een herstelronde
  legt in het geheugen vast wanneer ze haar stand nam (`captureRecoveryState`); haar manifestschrijf neemt alleen de
  merktekens van opslagen die hun stand later namen, en een ronde die de stand ná een opslag nam, herschrijft het
  manifest ook zonder ander verschil, zodat het merkteken verdwijnt. Het geheugen laat een merkteken pas los als een
  gepubliceerd manifest het niet meer nodig heeft: na een mislukte manifestschrijf blijven alle merktekens staan, en
  een document dat niet meer in het manifest staat, verliest ze daar (zo vraagt een gesloten document geen
  manifestschrijf meer). Of de regel van het document al in het manifest staat, beslist `recordSavedAfter` in de
  schrijfrij, achter een lopende herstelronde; zo krijgt ook een opslag tijdens de eerste ronde van een document haar
  merkteken. Bij herstel valt een document weg als het bestand op
  zo'n pad precies die bytes heeft: de herstelde stand is dan ouder dan het bestand. `loadRecovery` geeft zo'n regel
  meteen aan deze sessie om op te ruimen, los van wat de planner met de andere regels doet (herstellen, verwerpen of
  uitstellen), zodat hij geen latere sessie haalt. Een ander bestand of een
  leesfout laat herstel zoals het was. De vergelijking gaat op het moment van de stand, niet op de naam van de
  snapshot: een ronde die vóór de opslag begon en erna schrijft, hoort nog bij de oudere stand. Bewust niet gedekt: een
  opslag die ongedaan wordt gemaakt terwijl ze nog rekent en een uitval vlak daarna; dan valt het document weg en staat
  de opgeslagen stand in het bestand. Opslaan als naar het eigen pad van het document (het pad waarnaar de herstelde
  stand terugschrijft) legt ook een merkteken vast; Opslaan als naar een ander pad niet, want dat laat het doel van de
  herstelde stand ongemoeid. De browser en de site leggen geen merkteken vast: de browser geeft
  een gewone planning na herstel geen schrijfdoel terug (een IFCX-planning met een handle uit Recent wel: knownbug
  2931), en de site maakt bij een oudere basisversie een conflictkopie in plaats van te overschrijven.
