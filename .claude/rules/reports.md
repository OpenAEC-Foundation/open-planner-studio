---
paths:
  - "src/engine/reports/**"
  - "src/components/panels/ReportPanel.tsx"
  - "src/components/panels/ReportWorkspace.tsx"
  - "src/components/panels/reportStudio/**"
  - "src/components/panels/reports/**"
  - "src/services/pdf/**"
  - "src/services/print/**"
  - "src/utils/reportSettings.ts"
  - "tests/planning/check-reports*"
---

<!-- Verplaatst uit CLAUDE.md (2026-09): laadt alleen wanneer Claude een bestand leest dat op `paths` past. Inhoud overgenomen; kruisverwijzingen wijzen naar het betreffende rules-bestand. -->

### Rapporten: één kolomspec voor DOM én PDF

Het tabblad Rapport (`ReportWorkspace.tsx`) kent elf rapporten (`ReportType` in
`src/utils/reportSettings.ts`). De Gantt-afdruk staat op het Rapport-tabblad in `reportStudio/` (issue #817:
zijbalk met stappen, SVG-papier, PDF via `exportGanttReportPdf.ts`); de tien andere staan in `ReportPanel.tsx`.
Beide schermen en de werkruimte lezen één gedeelde stand (`useReportSettings`, zonder eigen kopie) en schrijven
alleen de velden die ze wijzigen via `patchReportSettings` (in `tableReports`/`resourceGantt` per optie). `reportType:
'resourceGantt'` bestaat alleen nog als oude opslag: die opent de Gantt-afdruk met de layout Resourcediagram
(`reportTaskSource`). Het **resourcediagram**
(issue #113, sinds #861 een layout: dezelfde Gantt-render met als rijenbron `computeResourceGanttRows` uit
`src/engine/reports/resourceGantt.ts` — per resource-IDENTITEIT een band (niet per naam, zoals de
schermgroepering: gelijknamigen krijgen `#n`, naamlozen een surrogaat), daaronder zijn bladtaken op
start; relaties staan bij een groepering met meer banden per taak uit, en *Kritiek pad* staat er vast aan
(`studioRowPrintFields`: het vinkje kleurt alleen relatielijnen en legendaregel, de balken volgen de
balkkleuren van het rapport via `criticalFill`); optie "blad
per resource" = `PrintOptions.pageBreakBeforeGroups`
→ `RenderReportResult.forcedBreakOffsets` → `forcedBreakOffsetsPx` in `tileLayout`, waar een gedwongen
positie zonder vulgraaddrempel wint — een band direct onder een band (de optionele typelaag
`groupByType`: eerst een band per resourcetype in de vaste volgorde `RESOURCE_TYPE_BAND_ORDER`) krijgt
geen eigen gedwongen positie; de rijenbron filtert op het tijdvak (hieronder) en telt `counts.outsidePeriod`; optie
*Eenheden/dag en curve tonen* = `PrintOptions.assignmentColumns` + `rowAssignments` (per `rowKey`
uit `assignmentByRowKey`: eenheden opgeteld, curve alleen bij eensluidende records) als twee
tabelkolommen achter de naam; de voet
met legenda is sinds #113 net als de kop een herhaalbaar blok — `RenderReportResult.footerHeight` →
`repeatFooterHeightPx`/`repeatFooter`, instelling `repeatFooter` standaard aan), het
mijlpalen- en variance-rapport (eigen DOM-component + `build*Columns` voor de PDF) en zeven **tabelrapporten**
uit discussie #31 — look-ahead, kritiek/near-critical, voortgang, planningsgezondheid,
resourcebelasting (per week of maand), resourcetoewijzingen en WBS-samenvatting. Die zeven hebben
een pure rekenlaag in `src/engine/reports/` (één `ReportContext` in, rijen met rauwe waarden uit;
headless getest in `tests/planning/check-reports.ts`) en één presentatielaag: `useTableReportSpec.tsx` bouwt
per type een `TableReportSpec` (titel, meldingen, samenvatting, secties met een `ReportColumn`-
lijst), `TableReportView.tsx` tekent daar de `<table>`s uit en `makeSectionedRenderReport`
(`pdfTable.ts`) de vector-PDF — dezelfde kolomspec, dus DOM en PDF kunnen niet uit elkaar lopen.
Nieuw tabelrapport ⇒ engine-module, een `build*`-functie in `useTableReportSpec`, opties in
`TableReportOptions` + `TableReportOptionsBlock`, sleutels onder `tableReports.*` in alle 28
`report.json`-locales, en een sectie in `ref-rapporttypes.md` (nl+en). Rapporten met een
tijdvenster (look-ahead, voortgang, belasting, toewijzingen) delen de **rapportageperiode** (issue
#120): een `ReportingPeriod` (preset rond de statusdatum, `project` of `custom` met twee ISO-dagen)
uit `src/engine/reports/reportingPeriod.ts`, per rapport opgeslagen in `TableReportOptions`, in de
UI het gedeelde `ReportingPeriodField`, en in de engine opgelost via `resolvePeriodFor(ctx, period)`
— nooit een eigen weken-getal erbij bouwen.

**Takenbron van de tabelrapporten** (issue #1471). Look-ahead, kritiek, voortgang, resourcetoewijzingen en
WBS-samenvatting hebben per rapport een `ReportTaskSource` (`*TaskSource` in `TableReportOptions`, sleutel via
`tableReportTaskSourceKey`; standaard `all`): *Alle taken*, *Zoals de weergave* (`view.filter`) of een layout mét filter.
`resolveTableReportScope` (`tableReportScope.ts`, puur) kiest het filter uit de gedeelde laadstatus van
`useReportLayouts` (`loading`/`loaded`/`unreadable`): een eigen layout die nog niet gelezen is houdt voorbeeld en
PDF-export vast (`held`), ook na een mislukte lezing; pas na een geslaagde lezing valt een verdwenen layout terug op
`all`, met `reportLayoutGone`. `ReportPanel` leest de layouts één keer voor keuzelijst en rapport;
`narrowReportContext` (`reportTaskScope.ts`) smalt de `ReportContext` tot de bladtaken die het filter halen plus hun
ouders (`leavesWithAncestors`, de schermregel) en zet `scope.projectTasks`. Met `scope`: `resolvePeriodFor` houdt de
projectspanne, het voortgangsrapport neemt baseline- en prognose-einde uit de selectie (laatste einde via `latestFinish`,
nooit een stringvergelijking), het kritiek-rapport telt alleen paden door een gekozen bladtaak (`selectedLeafIds`), en
een WBS-element dat niet al zijn bladtaken heeft neemt start, einde en duur uit de getoonde bladtaken mét hammocks
(één verzameling voor de vergelijking en de spanne), de voortgang zonder hammocks. Het rapport meldt het filter in
`notes` (`tableReports.taskSource.*`); `scopedActivityCounts` telt met `isLeafTask` (geen lege WBS-elementen), hammocks
alleen waar het rapport ze als rij toont (`scopeNoteCountOptions`: resourcetoewijzingen, en WBS met *Activiteiten tonen*). *Gepland (baseline)* in het voortgangsrapport staat er alleen als een meegewogen
activiteit baselinedatums gaf. Gezondheid, curve en belasting blijven op het hele project. Bewaking: `check-reports.ts`
(blokken 1471).

**Tijdvak van de Gantt-afdruk** (issue #997). Eén `ReportingPeriod` voor elke rijenbron van de stap Taken
(`ReportSettings.period`). Standaard `project`: de hele duur, zonder keuze. In de UI staat onder de keuze van de rijen
één vinkje *Eigen periode* (`data-rs-option="ownPeriod"`, besluit eigenaar 2026-11-23: geen keuzelijst en geen vaste
keuzes); aan zet `custom` met de projectspanne en toont *Van*/*Tot* via `CustomPeriodDates`, dat de tabelrapporten in
`ReportingPeriodField` met hun keuzelijst delen; uit zet `project`. Een vaste keuze uit oudere opslag (bijv.
`next4Weeks`) opent met het vinkje aan en blijft bewaard zoals ze is: *Van*/*Tot* tonen haar actuele datums en schuiven
mee met de statusdatum, tot de planner een datum wijzigt (dan `custom`) of het vinkje uitzet. Openen schrijft niets
(review ronde 13). Het resourcediagram heeft geen eigen periode meer. Een oude `resourceGantt.period` gaat bij het laden over
als het meegeleverde Resourcediagram de bron was (`parseGanttPeriod`); anders blijft zij apart bewaard
(`legacyResourcePeriod`, zoals main haar bij een andere bron bewaarde) en maakt `legacyPeriodPatch` er het tijdvak van
zodra de bron (in de nieuwste opslag) op resource groepeert, ook na een wissel van bron. Een eigen keuze, ook *Hele project*, wist haar in
dezelfde schrijfactie (`periodChoicePatch`). Niet `project` ⇒ `StudioRowSource.window` en `PrintOptions.timeWindow`: de
tijdas exact op het venster, geometrie geklemd op het chartgebied want `Draw2D` kent geen clip (ook de minimumbreedte en
de haakjes van een fase), relatielijnen per recht stuk afgekapt (`strokeRoute`; een pijlpunt alleen helemaal binnen het
venster). Of een balk of mijlpaal (ook een baselinemijlpaal) in het venster valt, beslist de TIJD (`barInWindow`,
`momentInWindow`), niet de x: op de werkdagas valt werk in niet-werktijd tot één punt samen en krijgt dan de
minimumbreedte, en een ruit op de rand wordt naar binnen geklemd. Ook de status- en voortgangslijn staan er alleen als de statusdatum in het
tijdvak valt, en dan altijd, net binnen de rand geklemd (de tabelrand wordt erna getekend); zonder tijdvak geldt de zichtbaarheidsregel van vandaag. Welke rijen erin horen, beslist de rijenbron, en
altijd vóór groeperen en inklappen: alleen de bladtaken die het tijdvak raken (`taskInPeriod`), met hun ouders. Het
resourcediagram via `window` van `computeResourceGanttRows`, *Zoals de weergave* en een layout via `within` van
`computeViewRows` (stap 1, naast het filter; de ouders zijn dan niet gedimd), *Alle taken* via `treeRowsInPeriod`
(`src/engine/reports/reportPeriodRows.ts`). Banden, tellingen, reeksen en ingeklapte rijen gaan zo alleen over het tijdvak;
een ingeklapte reeks houdt haar sleutel. De melding onder de keuze telt de bladtaken die het filter van de bron halen en
buiten het tijdvak vallen (`leavesOutsidePeriod`). Staat er alleen een ingeklapte band in het tijdvak, dan tekent de afdruk die band (geen leeg blad). Bij een tijdvak staan ook de dagcijfers van het weekend in de kop, en de verbindingslijn van een onderbroken taak wordt over de hele taak bepaald en daarna afgekapt. `buildPrintRows` zonder rijenlijst gebruikt `taskTreeRows` uit
hetzelfde bestand. Rond middernacht spreken rijfilter (per dag) en render (per moment) elkaar nog tegen (knownbug 1860).
Bewaking: `check-report-gantt-period.ts`.

**Voortgangscurve** (issue #689, spec `docs/superpowers/specs/2026-10-27-voortgangscurve-rapport.md`) is
een tabelrapport (`progressCurve`, rekenlaag `progressCurve.ts`) met twee extra blokken in dezelfde
`TableReportSpec`: `kpis` (kaarten) en `chart` (een `CurveChartSpec`). De ligging van de grafiek komt uit
één pure functie (`layoutCurveChart` in `src/services/pdf/pdfCurveChart.ts`); het scherm tekent die als
SVG in de themakleuren (`CurveChartView`), de PDF via `Draw2D` op wit (`makeSectionedRenderReport`). Een
nieuwe grafiek of een nieuw blok hoort op dezelfde manier: één ligging, twee tekenaars. Het rapport leest
alleen wat de laatste berekening op de taken zette; het rekent niets door.

**Kolombreedtes zijn gemeten, niet vast.** De datakolommen van de Gantt-/resourcediagram-tabel (WBS,
Duur, Start, Einde, Volt., Eenh./d) worden — net als de naam- en de curvekolom — door het Rapport-tabblad
(`useStudioPrintOptions`) op de echte koppen én cellen van dít rapport gemeten (`measureTableColumnWidths`) en via
`PrintOptions.columnWidths` doorgegeven; zonder meting gelden de oude vaste breedtes uit `COL`, dus
elk pad zonder canvas blijft byte-identiek. Meten hoort in het paneel en niet in de printlaag:
`measurePrintReport` (paginering) heeft geen canvas en zou anders een ándere tabelbreedte uitrekenen
dan de raster- en vector-render. De celteksten komen daarbij uit één bron (`taskTableCellTexts`) die
de render óók gebruikt — anders meet je "Duur" en teken je iets anders. Bij de tabelrapporten doet
`fitColumnsToHeaders` (`pdfTable.ts`) hetzelfde voor de PDF, maar **alleen verbreden**: een kolom die
haar eigen vertaalde kop niet kwijt kan groeit mee, versmallen niet — `mode: 'fit-width'` schaalt een
smallere tabel juist gróter, en celinhoud hoort in een vrije-tekstkolom wél af te kappen.

**Eén tekstmeting voor papier, paneel en vector-PDF** (issue #817, `src/services/pdf/reportTextMeasure.ts`).
`PdfVectorDraw2D.measureText`, het SVG-papier van het Rapport-tabblad en de kolommeting van beide kanten
(`loadReportTextMetrics` in `fontLoader.ts`) tellen de advance-breedtes uit het fontbestand op
(`measureReportText`: shaping-kern voor RTL, stukken per terugvalletter, anders de rapportletter). Niet
het canvas: dat rondt bij kleine letters af (Chromium op Linux: "Stakeholder management" 115 tegen 109,0)
en dan kapte de PDF datums af die het scherm voluit toonde. Niet fontkit-`layout`/`widthOfTextAtSize`:
GSUB kost bij Inter ruim 1 ms per tekst. Het verschil met de getekende glyphs (Inter "->", Carlito "ti")
is klein en zit in papier én PDF. `check-report-svg.ts` (sectie 5) vergelijkt per tekstitem papier en
echte PDF; dat zijn twee uitkomsten van dezelfde meting.

**Het scherm tekent met dezelfde letters als het meet** (review Sol #847). Een meting uit het fontbestand
klopt alleen als de browser dezelfde letter tekent. Daarom: (1) `ensureReportFontLoaded` laadt ook Noto Sans
Arabic als `@font-face` (familie `ARABIC_REPORT_FAMILY`, met `ARABIC_REPORT_UNICODE_RANGE`: Arabisch schrift
en neutrale tekens). (2) Een tekst met Arabisch of Hebreeuws tekent het scherm met `reportTextFont`: Noto
vóór de rapportletter en kerning aan, zoals de shaping-kern (`fontkit.layout`, met kerning) hem in de PDF
zet; SVG via de letterklasse (`reportFontRule`), canvas in `CanvasDraw2D.withScreenFont`. De vaste stack
zelf blijft gelijk (`check-report-font.ts` A0/C0). De browser kiest de letter per teken, niet per bidi-run; de
shaping-kern doet hetzelfde (`fontClassFor`: een neutraal teken dat Noto heeft, gaat altijd naar Noto, ook in het
Latijnse deel van een gemengde tekst) en kernt een stuk zonder letter ("2.3") als `latn`, zoals Chromium en
WebKitGTK (review Sol #847, ronde 2). `ARABIC_REPORT_UNICODE_RANGE` en `isArabicScriptCp`/`isNeutralCp` horen
bij elkaar; `check-report-svg.ts` punt 8 bewaakt dat. Over blijft alleen de SVG van Chromium: een leesteken na
een Arabisch woord verliest de kerning met de Latijnse letter erna (0,36 px).
(3) Een tekst met een teken dat geen meegeleverde letter heeft (`coversReportText`: Chinees zonder
CJK-extensie, Lao, Hebreeuws in Inter) meet met het canvas (`createCanvasTextMetrics` als `uncovered` in
`createReportTextMetrics`): het scherm tekent hem in een systeemletter en de PDF valt dan terug op raster.
(4) Canvas en browsermeting zetten `textRendering = 'geometricPrecision'`, net als het papier: zonder die
instelling rondt Chromium op Linux elke letterbreedte af ("Stakeholder management" 115 tegen 109,0) en kapte
de rasterpreview van vóór #817 de langste naam af terwijl afkappen uit stond. Bewaking op de werkelijk
getekende tekst: `tests/browser/report-studio.spec.ts` (SVG `getBBox` tegen de getekende kolomlijn; Arabisch,
een lange Latijnse, een Chinese en gemengde Latijns-Arabische namen in Inter en Carlito).
WebKit (de desktopapp op Linux en macOS) kent canvas-`textRendering` en -`fontKerning` niet; daar kernt het canvas
Latijnse tekst, dus tekent het smaller dan de meting. Het canvas kapt nog af met zijn eigen meting
(GSUB-verschillen zoals Carlito "ti", knownbug 968); een CJK-extensie tekent alleen in de PDF (knownbug 967).

**Papierformaten** (issue #1290, besluit Ethan 2026-11-30). Eén tabel: `PAPER_SIZE_SPECS` in
`src/services/print/paperSizes.ts` (id, standaardnaam, groep ISO A/ISO B/ANSI/ARCH, maat in mm of inch); daaruit komen
het type `PaperSize`, `PAPER_PT` (pt, op twee decimalen) en `pagePt(formaat, stand)`. Opslag, render, bladindeling en
beide PDF-routes gebruiken dezelfde id (`A4`, `Letter`, `ANSI-C`, `ARCH-D`, …); geen tweede lijst en geen
`toLowerCase`-cast. Een onbekende id in `ops-reportSettings` laadt als de standaard A3. De keuzelijst is
`PaperSizeSelect` (`reports/reportFormPrimitives.tsx`, ook in de stap *Pagina*): groepskoppen via `SelectOption.group`,
de maat als hint; alleen de groepen en Letter/Legal/Tabloid zijn vertaalbaar. Bewaking: `check-paper-sizes.ts`.

**Rijvenster voor het papier** (issue #817). `renderReport` neemt een optioneel laatste argument
`rowWindow` (`ReportRowWindowRequest`): het krijgt het renderresultaat (maten liggen vast vóór het tekenen)
en geeft een y-bereik terug. Dan tekent de render alleen de rijen daarin (plus een rij marge, en altijd de
eerste en laatste rij); kop, tijdas, raster, statuslijn en voet tekenen altijd. Alleen het papier gebruikt
dit (`createReportPaperRecorder` in `reportPaperModel.ts`); de PDF en de tests tekenen alles. Een blad uit
een gedeeltelijke opname moet gelijk zijn aan hetzelfde blad uit de volledige: `check-report-svg.ts` sectie 6.
Wie in `renderReport` iets tekent dat per rij werk doet, filtert het met `rowDrawn`.

**De rapportletter is een parameter** (issue #770). De canvas-fontstack komt uit `PrintOptions.fontFamily`,
de derde parameter van `makeTableRenderReport`/`makeSectionedRenderReport` en het `fontStack`-argument van
de meethulpen (`nameCellFont`, `tableTextFont`, `curveCellFont`, `TableColumnMeasureInput.fontFamily`);
zonder waarde geldt `DEFAULT_REPORT_FONT_STACK` (het gevendorde Inter, `src/services/pdf/reportFont.ts`).
Meten in het paneel en tekenen in de render horen op dezelfde stack. De vector-backend leest de familie
niet uit de string maar tekent met de bytes die de pagineerder inbedt: geef `paginateVectorToPdfBytes` dus
de bytes van dezelfde letter, plus `fallbackFonts` (Inter) voor tekens die die letter mist — zonder
terugval valt de hele PDF om één `≤` of één Cyrillische naam terug op raster. De subsetter (`subsetFont`
uit `hbSubset.ts`) komt als optie binnen, zodat de pagineerder headless te bundelen is; bewaking:
`tests/planning/check-report-font.ts`. De keuzelijst *Lettertype* (`ReportFontSelect`, naast Papier en
Oriëntatie, dus ook in `TableReportOptionsBlock`) kiest één id uit het vaste setje `REPORT_FONTS` in
`reportFont.ts` (Inter, Liberation Sans, Carlito, Liberation Serif; besluit Ethan 2026-11-07; plus Liberation Mono met vaste
breedte, vraag in #770), bewaard
als `reportFontFamily` in `ops-reportSettings` — nooit in het IFC-bestand. Uit die id volgen de
fontstack (`reportFontStack`: de letter, dan `InterPDF`; dezelfde stack voor het canvas en, via
`reportFontStyle`, voor de DOM-kaarten van mijlpalen, variance en tabelrapporten) en de bytes
(`getReportFontBytes`); laden via `ensureReportFontLoaded(id)`, dat nooit afwijst. `fontLoader.ts`
registreert elke letter als CSS-`@font-face`-regel (een `<style data-ops-report-font>`), geen losse
`FontFace`: de raster-terugval van de tabelrapporten is een DOM-opname met `modern-screenshot`, en die
neemt alleen `@font-face`-regels uit de stylesheets mee. Een export wacht tot de naam-, curve- en
datakolommen op de gekozen letter gemeten zijn (`fontPending` in `GanttReportStudio`): direct na
een wissel staan er nog breedtes van de vorige letter, en dan kapt de PDF namen af die wel passen.
Een nieuwe letter: zie `src/services/pdf/fonts/README.md`.

**Eigen lettertype** (besluit Ethan 2026-11-14). Naast het vaste setje kent de keuzelijst `custom` (`ReportFontChoice`):
*Ander lettertype…* opent `CustomReportFontDialog` met de lijst van de computer (`systemFonts.ts`: desktop leest de
lettertypemappen via plugin-fs, met een scope per opdracht (`read_dir`, `open`, `read_file`) in `src-tauri/capabilities/default.json`; browser alleen
`queryLocalFonts` in Chrome/Edge op een beveiligde pagina) en *Bestand kiezen…* (overal). `customReportFont.ts`
leest en beoordeelt de bestanden zonder DOM (`check-custom-report-font.ts`): weigert inbedden verboden (fsType),
variabel (`fvar`), zonder contouren en CFF-contouren (pdf-lib 1.17 bedt die als TrueType in), kiest gewoon en vet
per familie en haalt een face uit een `.ttc`. De app bewaart een kopie van de bytes (`customFontStore.ts`,
IndexedDB `ops-report-font`); `ops-reportSettings` krijgt alleen naam en versie (`customReportFont`). Zonder vet
zijn de vette bytes de gewone, op het scherm (`@font-face` 700 met hetzelfde bestand) en in de PDF. Is de kopie weg,
dan zet `useCustomReportFontGuard` de keuze terug op Inter met één melding. Een ander eigen lettertype heeft
dezelfde id en familie (`OpsReportCustom`) maar een andere `reportFontKey`; laad- en meetcaches gaan op die sleutel.

**fontkit 3 en GSUB-vervangingen in de PDF** (issue #1050). De lettertypelezer is `fontkit` 3.0.0 (exact
vastgezet), altijd via `src/services/pdf/fontkit.ts`; `@pdf-lib/fontkit` 1.1.1 liep stuk op een GSUB-regel van type 8
(Noto Sans Coptic), en dan werd de hele PDF raster. De rapportletter, de terugval- en de CJK-letters gaan via
`embedReportFont` (`embedReportFont.ts`); tekst gaat via `layoutPdfText`, één `layout` per tekst. pdf-lib gaf een glyph
die GSUB koos (Carlito "ti", de doorlopende Koptische bovenstreep) geen eigen breedte in `/W` (een gat) en geen
ToUnicode (`bouwlogis ek`); elke gebruikte glyph komt nu met zijn bronteken(s) in beide (eerste gebruik wint, knownbug
1943). Een glyph met een GPOS-verschuiving (de bovenstreep: −319 eenheden) krijgt een eigen tekstmatrix op de pen plus
die verschuiving (`laidOutTextOps` in `pdfVectorDraw2d.ts`); zonder verschuiving blijft het één `Tj`. De pen loopt op
de breedtes uit `/W`, net als de meting. Dat leunt op interne velden van pdf-lib, dat daarom exact op 1.17.1 staat.
Noto Sans Arabic bedt gewoon in: het glyph-voor-glyph-pad van de shaping (`bidiShape.ts`) zet zijn glyphs zelf neer
(knownbug 934). Het paginanummer staat in de rapportletter; alleen als die een teken van het label mist (cijfers,
spatie, '/'; Noto Sans Coptic heeft ze niet), in Helvetica (`pageNumberFont` en `PAGE_NUMBER_FONT_KEY` in
`paginateVector.ts`). Of elk rapport het nummer in Helvetica krijgt, is een keuze van de eigenaar. Op Node leest `unicode-properties` (onder fontkit 3) zijn tabel van schijf naast zijn
bron; daarom leidt `tests/planning/run.sh` die ene import (`#binary-trie`) naar de browservariant. Proef:
`check-custom-report-font.ts` deel G (echt Noto Sans Coptic in `tests/planning/fixtures/fonts/` en Carlito: tekst,
`/W`, de plaats van elke glyph en het paginanummer met zijn letter uit de PDF teruggelezen).

**Besluiten van de Gantt-afdruk** (`src/services/print/printPreview.ts`): `docs/adr/0230-printlaag-een-renderer-gevoed-door-de-aanroeper.md`,
`0231-rapportlettergrootte-schaalt-relatief.md`, `0232-afdruk-tekenvolgorde-tekst-boven-vormen.md`,
`0233-afdruk-tabelkolommen-op-papier.md`, `0234-afdruk-tijdas-en-schaal.md`, `0235-afdruk-relatielijnen.md`,
`0236-afdruk-bladgrenzen-voet-en-legenda.md`, `0237-afdruk-datums-bij-balken-en-mijlpalenreeks.md` en
`0238-afdruk-grote-planningen.md`.

**Besluiten van de bladindeling** (`src/services/print/tileLayout.ts`):
`docs/adr/0350-bladindeling-een-pure-functie-met-kant-en-klare-vensters.md`, `0351-bladindeling-schaal-en-kolommen.md`,
`0352-bladindeling-herhaalde-kop-en-voet.md` en `0353-bladindeling-waar-een-blad-eindigt.md`.

**Besluiten van de tekenlaag van de vector-PDF** (`src/services/pdf/pdfVectorDraw2d.ts`):
`docs/adr/0380-vector-pdf-coordinaten-en-eenheden.md`, `0381-vector-pdf-paden-en-afgeronde-rechthoeken.md`,
`0382-vector-pdf-kleur-en-doorzichtigheid.md`, `0383-vector-pdf-tekst-buiten-het-xobject-en-plaatsing.md`,
`0384-vector-pdf-tekstwegen-en-de-dekkingspoort.md` en `0385-vector-pdf-letters-inbedden-alleen-wat-getekend-is.md`.

**Besluiten van de rapportletters en het SVG-papier** (`src/services/pdf/reportFont.ts`, `customReportFont.ts`,
`svgDraw2d.ts`): `docs/adr/0640-rapportletters-en-het-svg-papier.md`.

**Besluiten van de vector-pagineerder** (`src/services/print/paginateVector.ts`):
`docs/adr/0510-vector-pdf-glyph-ids-van-de-gemeten-bytes.md` en `0511-vector-pdf-weigering-herkend-aan-haar-naam.md`;
het gedeelde XObject en de tekst per blad staan in ADR 0383 en 0350, de renders en de letters in ADR 0384 en 0385.

**Besluiten van de rekenlaag van de rapporten** (`src/engine/reports/`):
`docs/adr/0560-dcma-kritiek-padtest-en-ongeldige-datums.md` en `0561-tabelrapporten-gewicht-vensters-en-tellingen.md`.
De afwijking tegen de baseline (variance, rasterkolommen, tabelrapporten, MCP) telt werkminuten en toont werkdagen met
één decimaal: `docs/adr/1420-baselineafwijking-in-werkminuten.md`.

**Getallen in rapporten** (`src/utils/reportNumber.ts`): `docs/adr/0620-getallen-in-rapporten-latijnse-cijfers-en-bidi-markering.md`.
**Besluiten van het Rapport-tabblad** (`src/components/panels/reportStudio/`):
`docs/adr/0650-rapporttabblad-keuzes-die-verrassen.md`.
**Besluiten in `ReportPanel.tsx`**: de export pas na de herberekening en de sleepzone buiten de kolom
(`docs/adr/0691-rapportpaneel-export-na-herberekening-en-sleepzone.md`).
**Besluiten in `reports/`** (optieblok en lettertypevenster): `docs/adr/0930-rapportopties-labels-boven-het-veld-en-lettertypelijst-na-een-klik.md`.

**Huisstijl in de kop en voet** (#1604): logo en contactgegevens komen uit het project (`Project.logo`/`contact`, standaard
per apparaat in `ui.houseStyle`); `PrintOptions.logo`/`logoPosition`/`logoSize`/`contactLines`, getekend via
`Draw2D.drawImage` (canvas, SVG-`<image>`, PDF-XObject `IM0` in de gedeelde resources). Met een logo zet de render
`sheetBoundHeader`; over meer bladen krijgt de render dan altijd de breedte van het eerste blad (`footerLayoutWidthFor`),
ook zonder herhaalde voet, en staan logo en kop binnen dat blad. Zonder huisstijl tekent de afdruk precies wat hij ervoor
tekende. Een geïmporteerd logo gaat altijd door een echte decodering; een geanimeerde PNG wordt één stilstaand beeld
(`logoImport.ts`). Besluit: `docs/adr/1410-huisstijl-per-apparaat-en-per-project.md`; pariteit in
`check-report-svg.ts`.
