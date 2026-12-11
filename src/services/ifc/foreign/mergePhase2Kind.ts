

export type MergePhase2Kind =
  /** Een D- of R-stuk van een ander programma (§4.5): zonder `sourceSlots` gingen owner history, `Creators` en andere
   *  slots van dat programma verloren. */
  | 'vreemde-herkomst'
  /** Een veld van een eigen stuk (P) dat de lezer niet draagt: de writer schrijft het domein zoals gelezen (O0) en dat
   *  veld komt anders of niet terug, of een bewerking liet het vallen (`lossCheck.ts`). Zonder fase 2 (`sourceSlots`,
   *  `jsonExtras`, `unusedKeys`) kan de writer het niet bewaren. */
  | 'niet-gedragen'
  /** Een niet-P-stuk wijst naar een D-object dat niet meer bestaat, of een vreemd lid hoort bij zo'n object (§4.7). */
  | 'verwijderd'
  /** Een niet-P-stuk wijst naar een P-stuk zonder vast id (een relatie of hulpstuk, §4.3). */
  | 'verwijzing-naar-p'
  /** De D-leden van een gemengde relatie veranderden, of de volgorde na herlezen zou anders zijn (§4.6). */
  | 'gemengde-relatie'
  /** Een vreemd lid zonder eigen pset (of template) om aan te hangen. */
  | 'vreemd-lid'
  /** De writer schrijft een D-object met een ander entiteittype dan de bron (§4.5: het type komt uit de bron). */
  | 'entiteittype'
  /** Meer dan één `IfcProject` past even goed bij de planning (`chooseOwnProject`): welk project eigen is, staat niet vast. */
  | 'meer-projecten'
  /** Auteur of bedrijf veranderde, maar de writer schrijft het project zelf en de eerste owner history die de lezer ziet
   *  is van de bron (C of A, vóór het P-blok). De lezer leest auteur en bedrijf daar terug (§4.4); de wijziging ging dan
   *  verloren (fixronde 1 van #867, BLOKKEERT 1). */
  | 'projectgegevens'
  /** Een stuk paarde niet eenduidig met de uitvoer (meer kandidaten met dezelfde sleutel, zoals twee toewijzingen van
   *  dezelfde resource aan dezelfde taak of een hernoemde feestdag die alleen op plek paart), en de bron heeft daar een
   *  waarde die terug moet of een verschil (fixronde 4, BLOKKEERT 5). Of twee stukken van de bron hebben één tegenhanger
   *  (twee gelijke psets: de uitvoer heeft er één, plek 26). Zonder betrouwbare identiteit is niet te zeggen bij welke regel
   *  die waarde hoort (`lossCheck.ts`, `ambiguous`). */
  | 'niet-eenduidig'
  /** Een P-stuk heeft een duur in een vorm die niet op de lijst staat van vormen die de lezer in dat slot exact leest
   *  (`durationForms.ts`, na de STEP-decodering; fixronde 6). Bijvoorbeeld jaren, maanden of weken (knownbug 1028), een
   *  decimale komma (`P1,5D`, knownbug 1029; tijdelijk, besluit van Trias van 10 november 2026), een vorm buiten ISO 8601
   *  (`p3d`, `P1E1D`, `PT1H1H`; knownbug 1030), een speling met een tijddeel (`PT28H`), een lag in werktijd met dagen vóór
   *  `T` (`P1DT2H`; beide knownbug 1033), een minteken in een deel (`PT-2H`, knownbug 1034), een tijddeel dat niet op een
   *  hele minuut valt (`PT90S`, knownbug 1035), of een tijddeel in de oude lagvorm. */
  | 'duur-deels-gelezen'
  /** Een P-stuk heeft een datum-tijd, tijd of datum die de lezer anders leest (`partialDateTime`, na de STEP-decodering):
   *  met een tijdzone (`Z`, `+02:00`; de lezer laat die weg), seconden die niet 0 zijn, een spatie in plaats van `T`, of een
   *  uur van één cijfer (knownbug 1031; fixronde 5, zoektocht punt 4); of een begin of einde van een feestdag of
   *  uitzondering (`IfcWorkTime`) dat geen kale datum is (`2027-03-26T12:00:00`, `2027-3-26`; fixronde 6, zoektocht 2). */
  | 'tijd-deels-gelezen'
  /** De uitvoer heeft een pset zonder bronstuk die niet in ons eigen register staat (`ifcPsets.ts`). Alleen een eigen
   *  registerpset mag erbij komen (fixronde 5, plek 34, besluit van Trias van 10 november 2026). */
  | 'nieuwe-pset'
  /** Een nieuw `#id` zou boven `MAX_STEP_ID` (2147483647) komen, omdat de bron buiten de eigen stukken een `#` met een
   *  getal net onder die grens heeft (`highestHashNumber`, ook in commentaar of een string). De scanner weigert zo'n id
   *  (`id-te-groot`). */
  | 'id-te-groot'
  /** Een veld dat alleen de omzetting naar het minutenmodel bij openen veranderde, schrijft de merge in de vorm van de bron
   *  (`sourceForm.ts`, #886). Na herlezen en dezelfde omzetting geeft het dan een andere waarde dan de planner
   *  zag: de omzetting hangt af van een veld dat de planner wel wijzigde. */
  | 'bronvorm-leest-anders'
  /** Vóór een eigen stuk (P) staat tekst buiten zijn tokens (commentaar) met een `#` en cijfers (#886). De scanner
   *  hangt commentaar aan het volgende stuk; volgens de norm (stuurtekens vallen overal weg, ook in `*⏎/`) kan daarin een
   *  stuk staan. De merge schrijft een P-stuk opnieuw, zonder dat commentaar: zo'n stuk ging dan verloren, en een
   *  verwijzing van een ander stuk ernaar wees daarna naar niets. */
  | 'verstopt-stuk'
  /** De verplichte open-stappen ontbreken, of openen geeft een andere planning (1107). */
  | 'uitvoer-controle'
  | 'toewijzing-verschoven'
  /** Een eigen groep op projectniveau (`ownGroups.ts`) in de uitvoer leest niet terug tot wat de writer ervan maakt: de
   *  writer op de herlezing van de uitvoer schrijft daar iets anders (PR 12a, controle (c)). Alleen een fout van de writer of
   *  de lezer kan dit geven; het is een eigen soort, zodat een telling haar los van de andere uitvoercontroles ziet. */
  | 'eigen-uitvoer'
  | 'open-stappen-ontbreken'
  | 'planning-na-openen'
  | 'ongewijzigd-getal';
