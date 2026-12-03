# Herstel in de browser: een sessie per tabblad

In de browser hangen de herstelrecords aan een sessie-id in `sessionStorage`, dat per tabblad apart is. "Tabblad
dupliceren" kopieert `sessionStorage`, en dan delen twee levende tabbladen één id: Verwerpen in het ene wist de records
van het andere, en `saveWeb` verwijdert elke ronde de documentrecords van die id die het eigen tabblad niet open heeft
(de webvariant van bevinding K5 in `docs/onderhoudbaarheid/README.md`). Een gekopieerde `sessionStorage` is binnen het
tabblad niet van een echte te onderscheiden; alleen de andere tabbladen weten het. Browserherstel vereist daarom een
exclusieve Web Lock op de actieve sessie-id én een schrijfbare `sessionStorage` waarin die id staat. De pagina houdt
haar locks vast zolang het document leeft, ook voor de uitgestelde generaties die zij mag teruglezen. Bij een bezette
actieve lock probeert zij het na 150 ms nog eens, zodat een snelle herlaad de vrijgekomen lock kan overnemen. Blijft de
lock bezet, dan claimt de pagina eerst een willekeurige nieuwe id en legt die daarna vast.

## Gevolgen

- Een ontbrekende of weigerende Web Locks API, geweigerde `sessionStorage` of een mislukte claim op de verse id
  pauzeert crashherstel voor deze pagina (#1171, besluit 1 december 2026). Dat geldt ook voor gewone HTTP buiten
  localhost, waar Web Locks ontbreekt. Een vaste strook meldt de pauze zolang die geldt. Zij volgt de herstelsessie
  buiten de wachtrij van gewone meldingen. Bestaande records en sessieverwijzingen blijven intact. Bij een
  onbewezen sessie opent de pagina de hersteldatabase niet, biedt zij geen documenten aan en voert zij geen
  herstelwrites, uitstelacties of opruiming uit. Een herlaad kan de toegang opnieuw proberen.
- Handmatig opslaan, downloaden en Opslaan als naar een nieuw doel blijven beschikbaar. Vervanging van een bestaand
  IFC-bestand met gebouwmodel via het eigen browserhandle blijft geweigerd zolang de verplichte herstelregistratie
  niet kan worden vastgelegd.
- `loadWeb` wacht totdat de actieve en uitgestelde sessies zijn beoordeeld. Bij bezette locks blijven alleen de
  geclaimde uitgestelde generaties beschikbaar in de kopie. Een fout bij de claim pauzeert de hele route.
  Een oude gedeelde verwijzing naar `default` in de uitstellijst blijft bewaard. De pagina claimt die id
  niet en kan de andere generaties gewoon aanbieden. Opslaan, verwerpen en opruiming laten de gedeelde
  records en hun archief staan. Een nog actieve gedeelde id kan niet worden toegewezen en pauzeert herstel.
  De proeven `check-recovery-lock-refusal.ts` en `check-recovery-web-claim-order.ts` controleren deze grens.
- Uitstellen (`holdWeb`, via `holdRecoveryForLater`). Een herlaad houdt dezelfde sessie-id, dus zonder vasthouden
  overschreef de eerste ronde het manifest en wiste ze de documentrecords die niet meer open waren: precies de
  uitgestelde snapshots (audit 2026-09-26, `check-recovery-web-hold.ts`). `holdWeb` zet de huidige id daarom achteraan
  in de lijst onder `HELD_KEY` in `sessionStorage` en geeft het tabblad een verse id voor nieuwe snapshots. Een volgende
  paginastart leest naast de eigen generatie alleen de generaties uit die lijst waarvan het tabblad de lock krijgt
  bij het opstarten. De rotatie geldt pas wanneer zowel
  de bijgewerkte lijst als het nieuwe sessie-id zijn gelezen na het schrijven. Bij een mislukte databaselezing of
  schrijfcontrole meldt een vaste strook dat bestaande herstelkopieën behouden blijven. Die blijft zichtbaar tot
  een geslaagde uitstelactie, expliciet verwerpen of herladen de wachtende herstelrondes weer mogelijk maakt.
  Bij een mislukte rotatie wordt de oude lijst pas teruggezet zodra het oude actieve id aantoonbaar terugstaat.
  Kan de app dat niet bevestigen, dan blijft de oude generatie in de lijst en wacht herstel op een herlaad,
  net als bij een geweigerde lock op de verse id.
  Een geslaagde `clearWeb` wist de eigen en de vastgehouden generaties.
- Bij gedeeltelijk herstellen blijven de eerdere generaties uitgesteld. Levert het openen van een
  bronkopie alleen de planning op, dan mag de volgende schrijfronde de bijgewerkte planning vastleggen.
  Het browsermanifest koppelt die momentopname via `ifcSourceGeneration` aan de bestaande bronverwijzing
  van hetzelfde document. De bronhash, de binding en de siteherkomst blijven daarbij samen bewaard.
  Bij een geweigerde schrijftransactie voor de bronverwijzing bewaart een geslaagde hersteltransactie de nieuwste
  planning. Alleen een kopie met dezelfde bevestigde bronhash mag daarbij het model leveren. Het sitedoel blijft
  alleen gebonden als ook het sitebestand en de basisversie overeenkomen. Is de bron gewijzigd, dan biedt herstel
  de vorige planning met model als aparte kopie aan totdat de nieuwe bronverwijzing is opgeslagen.
  Een schrijfronde die het nog geopende document overslaat, neemt zijn vastgelegde planning en modelkopie mee.
  Een geslaagde bronvervanging, het sluiten van het document of expliciet verwerpen maakt de oude verwijzing
  vrij. Het opruimen toetst daarvoor ook de verwijzingen die andere manifesten nog gebruiken.
  Zolang een tabblad een uitgestelde generatie claimt, verloopt die generatie ook bij schrijfrondes van
  andere tabbladen niet door ouderdom.
- `loadWeb` leest de eigen generatie eerst en daarna de vastgehouden generaties van nieuw naar oud. Zo wint de
  nieuwste aanwezige versie per document, terwijl unieke oudere documenten in het aanbod blijven. Het eerste
  `activeDocumentId` dat beschikbaar is, bepaalt welk document bij herstel actief wordt.
- `newRecoveryId` valt terug op 128 willekeurige bits uit `crypto.getRandomValues` als `crypto.randomUUID` ontbreekt of
  gooit, zoals op een HTTP-adres (`check-recovery-web-hold.ts`, het begin van het webdeel). Dezelfde functie maakt de
  id van de instantie (`instanceId`, ADR 0190).
