# Externe relaties: bron bewaken en verversen

Een paar keuzes in het bewaken en verversen van externe relaties (`docs/relaties-tussen-projecten.md`) zien er
overbodig uit, maar houden een fout tegen.

## Gevolgen

- De desktop-app bewaakt de map van een bronbestand en niet het bestand zelf (`externalSourceWatchTargets` in
  `src/engine/externalSourceWatch.ts`). Veel programma's slaan op via een tijdelijk bestand en een hernoeming, OPS
  zelf ook (`writeViaTemp` in `src/services/fileAccess/atomicWrite.ts`), en dan verdwijnt het bewaakte bestand onder
  de bewaking uit.
- *Bekijken* rekent de oude kant niet opnieuw door (`previewExternalRefresh` in `src/engine/externalRefreshPreview.ts`):
  het neemt het resultaat dat de planner ziet als beginstand. Anders zou een verouderd plan (een bewerking zonder F5)
  of de weergave van de datums uit het bestand een beginstand geven die niet in de planning staat.
- Of een kant van de brontaak al gebeurd is, toetst `sourceSideHappened` (`src/engine/externalLinks.ts`) ook voor een
  verzameltaak, anders dan `startIsActual`/`finishIsActual`. Een verzameltaak draagt na de berekening de werkelijke
  datums en de voortgang van haar bladen (`writeSummaryProgress`); die helpers sluiten haar uit omdat het scherm haar
  datums uit de kinderen afleidt.
- Een koppeling met een bronpad dat de actie niet gelezen heeft, houdt haar anker en pad (`readPaths` in
  `refreshFromSources`). De terugval op project-id zou haar anders het anker en het pad geven van een andere bron met
  hetzelfde project-id.
- Een koppeling met een pad herkent haar bron alleen op dat pad, ook als een gelezen bron hetzelfde project-id heeft
  (`linkMatchesSource` in `src/engine/externalLinks.ts`, #1570). Een IFC-kopie houdt haar project-id; zonder deze
  regel nam *Bron vernieuwen* op de ene kopie ook de koppeling naar de andere kopie over. Alleen een koppeling zonder
  pad gaat op project-id. Lezen twee bronnen met verschillende paden hetzelfde project-id, dan eist
  `refreshFromSources` voor die bronnen het pad (`file-path`), zodat een koppeling zonder pad niet aan een willekeurige
  kopie hangt. Een koppeling naar een verplaatst bestand volgt het nieuwe pad dus niet vanzelf; de planner zet het
  nieuwe pad in de koppeling.
