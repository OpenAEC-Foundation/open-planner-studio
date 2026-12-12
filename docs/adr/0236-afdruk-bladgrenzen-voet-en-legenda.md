# Bladgrenzen, voet en legenda van de Gantt-afdruk

De render bepaalt waar een blad mag eindigen en wat de voet toont; de pagineerders (`paginate.ts`, `paginateVector.ts`,
met `tileLayout.ts`) delen het rapport in bladen en herhalen kop en voet als daarom gevraagd is. Onder elke rij mag een
blad eindigen (`breakOffsets`). Dat zijn plekken om te breken. Past de rest van het rapport niet op het blad en wint
er geen gedwongen overgang, dan eindigt het blad op de laatste rijgrens die past, als het dan minstens voor de helft
van de beschikbare hoogte voor de rijen gevuld is; anders snijdt de pagineerder door een rij (ADR 0353). De voet is één blok na de laatste rij.
De gedwongen overgangen van het resourcediagram staan in de regel `reports`. Een band direct onder een band (de
typelaag) krijgt geen eigen overgang, anders stond de typekop alleen op een verder leeg blad.

## Gevolgen

- Kop en voet hebben elk drie vakken. De gebruiker kiest de inhoud en de twee scheidslijnen per strook. De
  verhoudingen zijn percentages met minimaal 12% per vak. De vakken staan in `ops-reportSettings` als `zones`,
  net als de papierkeuze op dit apparaat. Een oud `logoPosition: left` wordt een linker logovak. De projectgegevens
  zelf reizen met het project mee (ADR 1410). Er is geen extra bestandsformaat.
- Zodra een vak een eigen tekst (maximaal twee regels en 58 tekens) of losse afbeelding bevat, hoort
  de hele vakindeling bij dat geopende document. `DocumentEntry.reportZones` houdt die indeling bij een
  tabwissel vast. Ook na wissen of herstellen van de vakken blijft de indeling lokaal tot het document sluit
  of wordt vervangen. De zoomstand van het papier blijft bij een tabwissel behouden. Een stempel of revisietekst
  van de ene opdrachtgever kan zo niet op een rapport van een andere opdrachtgever terechtkomen.
  De losse afbeeldingen volgen de grenzen voor het bedrijfslogo. De PDF bevat de gekozen inhoud, zonder
  die op te nemen in apparaatinstellingen, de huisstijl of een projectbestand.
- `footerLayoutWidth` geeft kop, voet en legenda de beschikbare breedte van één blad. Het papier
  (`reportPaperModel.ts`) en de vector-PDF (`paginateVector.ts`) bepalen de tweede slag via
  `footerRelayoutWidth`, de rasterexport (`exportGanttReportPdf.ts`) via `footerLayoutWidthFor`. De tweede
  slag bepaalt ook de hoogte. Een lange legenda kan op een smaller blad een extra regel kosten.
  `pageWindows` neemt op elk horizontaal blad de volledige stroken uit dezelfde bron, los van de herhaalde tabel.
  Zonder herhaling staan ze alleen op de eerste of laatste rij bladen.
- De render kent het aantal pagina's nog niet. `pageLabel` plaatst na paginering het nummer `n / totaal` in
  het gekozen vak of, als dat op het blad ontbreekt of te smal is, rechts in de ondermarge. `pageImprint` houdt links in de
  ondermarge van ieder blad één vaste Engelse vermelding. Beide gebruiken dezelfde positie op het papier en
  in beide PDF-routes. De tabelrapporten delen de marge. Hun tabelopmaak heeft geen Gantt-kop of -voet.
- Zonder afgedrukte taak (en zonder tijdvak met rijen) tekent de render alleen een melding in een vak van 600 × 200 px,
  zonder kop en voet (`headerHeight` en `footerHeight` zijn 0, er is niets te herhalen). De tekst breekt op woorden,
  zodat een aanwijzing als "kies een andere periode" niet halverwege wordt afgekapt.
- De legenda heeft eigen regels boven de voetvelden. `reportLegend` maakt de voorbeelden voor zowel papier
  als bediening uit de rapportkleuren en kalender. Bij `legendGroups: null` staan alle toepasselijke onderdelen
  aan. Een eigen selectie filtert alleen de legenda. Weekend, vrije dagen en statuslijn volgen de zichtbare
  tijdlijn. De relatielijnen staan er alleen bij `showDeps` en `drivingSequenceIds` (ADR 0235).
- Buiten de kleurmodus *Kritiek pad* (`barColorSelection.mode` niet `critical`) vervallen de blokjes Kritiek pad en
  Normaal, want de balken hebben dan een andere betekenis; er komt een regel voor de rode rand om een kritieke taak. In
  de modus `category` staan hoogstens acht categorieën, plus een regel voor de rest als de
  aanroeper daar een tekst voor geeft (`barColorsLegendLabels.categoriesMore`).
- Het blokje Voltooid tekent met `paintProgressBarPiece`, dezelfde regel als de balken, zodat het laat zien wat het
  grijs in een balk betekent.
