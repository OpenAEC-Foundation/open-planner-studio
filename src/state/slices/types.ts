import type { StateCreator } from 'zustand';
import type { AppState } from '../appStore';
import type { SettingId } from '@/utils/settingIds';
import type { HouseStyle } from '@/utils/houseStyle';
import type { StoreRuntime } from '../runtime/storeRuntime';

/**
 * StateCreator-alias voor alle slices: eerste generic is de VOLLEDIGE store
 * zodat cross-slice acties (runCPM, undo, newProject) de hele draft zien;
 * immer-middleware zit in de mutator-keten.
 * Type-only import van AppState → de import-cyclus is compile-time-only en veilig.
 */
export type AppSlice<T> = StateCreator<AppState, [['zustand/immer', never]], [], T>;
export type AppSliceFactory<T> = (runtime: StoreRuntime) => AppSlice<T>;

// View-/render-contract-types wonen in `@/types/view`. Hier her-geëxporteerd voor
// state-laag-consumenten (slices, componenten);
// engine/services importeren rechtstreeks uit `@/types/view`. De bijbehorende waarde-constanten
// (DATE_NOTATIONS, DURATION_DISPLAYS, BAR_SPLIT_MODES) blijven hieronder in de state-laag.
import type {
  TimeScale, DateNotation, TimeNotation, DurationDisplay, BarSplitMode,
  BuiltinFieldKey, FieldRef, ColumnConfig, FilterOperator, FilterNode, SavedFilter,
  GroupLevel, SortLevel, Layout, LayoutSession, LayoutViewParts, SplitViewState, ViewState,
} from '@/types/view';
import type { BarColorSelection } from '@/types/barColor';
import type { DateMarkerMode } from '@/types/display';
import type { ScheduleErrorKey } from '@/i18n/scheduleErrors';
export type {
  TimeScale, DateNotation, TimeNotation, DurationDisplay, BarSplitMode,
  BuiltinFieldKey, FieldRef, ColumnConfig, FilterOperator, FilterNode, SavedFilter,
  GroupLevel, SortLevel, Layout, LayoutSession, LayoutViewParts, SplitViewState, ViewState,
};
export type { BarColorSelection };

// MCP-bridge: status-shape voor de AI-serverindicator in de ui-state. Type-only import →
// geen runtime-cyclus (contracts.ts is dependency-vrij).
import type { McpServerStatus } from '@/services/mcp/contracts';
// Opslag via de site: de VRAAG van de twee site-dialogen. Type-only import, net als hierboven.
import type { SiteOpenRequest, SiteSaveRequest } from '@/services/fileAccess/siteDialogs';
import type { IfcSchemaQuestion } from '@/services/ifc/ifcSchemaQuestion';
import type { PlanOnlyReason } from '@/services/ifc/planOnlyQuestion';
import type { ForeignChangesQuestion } from '@/services/ifc/foreignChangesQuestion';
import type { FormatNoticeKind } from '@/services/formatNoticeKinds';
import type { XerWriteLossCode } from '@/services/xerWriteTypes';
import type { FeedbackDraft } from '@/services/feedback/feedbackDraft';
import type { ExternalSourceLocator } from '@/engine/externalLinks';
import type { DependentLink, TightAnchor } from '@/engine/dependentProjects';

/** Eén detailregel van de XER-exportmelding: een verliessoort van de writer, of `sourceDetails`
 *  (XER-broninformatie die geen writer terugschrijft, uit `detectXerExportLoss`), of een definitie
 *  (activiteitcode, eigen veld). */
type XerExportLossItem = XerWriteLossCode | 'sourceDetails' | 'activityCodeDefinitions' | 'customFieldDefinitions';
export type { McpServerStatus };

export type WeekStartDay = 'monday' | 'sunday';

// Richting voor
// `reorderSibling` — verwissel een taak met haar vorige/volgende sibling binnen dezelfde ouder.
export type SiblingDirection = 'up' | 'down';

// --- Scroll & zoom over the Gantt (configurable wheel behavior) ---
// The wheel can do one of three things; in "modifier" mode the mapping is a
// strict bijection (each function used exactly once).
export type WheelFunction = 'vertical' | 'horizontal' | 'zoom';

export type ScrollMode = 'position' | 'modifier' | 'drag';

export type PositionDivision = 'left-right' | 'top-bottom' | 'corner';

export interface ModifierMap {
  plain: WheelFunction;
  ctrl: WheelFunction;
  shift: WheelFunction;
}


// Waarde-constanten bij de weergave-types uit `@/types/view`. De types worden
// bovenaan her-geïmporteerd; deze arrays blijven in de state-laag (waarde-exports horen niet in
// `src/types/`).
export const DATE_NOTATIONS: DateNotation[] = ['dmy', 'mdy', 'ymd'];

export const TIME_NOTATIONS: TimeNotation[] = ['24h', '12h'];

export const DATE_MARKER_MODES: DateMarkerMode[] = ['auto', 'on', 'off'];

export const DURATION_DISPLAYS: DurationDisplay[] = ['auto', 'days', 'hours'];

export const BAR_SPLIT_MODES: BarSplitMode[] = ['never', 'selection', 'always'];

/** Dissolve bij een samenvattingstaak (issue #887): de hele fase met subtaken, of alleen de kopregel. */
export type DissolveSummaryMode = 'branch' | 'header';
export const DISSOLVE_SUMMARY_MODES: DissolveSummaryMode[] = ['branch', 'header'];

// 'system' is een VOORKEUR, geen tekenbaar thema: hij lost via `resolveUITheme`
// (`@/utils/theme`) op naar 'dark' of 'light' op basis van `prefers-color-scheme`. Er is dus geen
// `[data-theme="system"]`-blok in globals.css, en alles wat een thema toepast werkt met
// `ResolvedUITheme`. 'high-contrast' blijft een expliciete keuze — het OS-kleurschema kent alleen
// licht/donker.
export type UITheme = 'system' | 'dark' | 'light' | 'high-contrast';

/** Het thema zoals het daadwerkelijk getekend wordt — de voorkeur met 'system' al opgelost.
 *  De volledige uitleg + `resolveUITheme` staan in `@/utils/theme`; dit alias staat hier zodat
 *  `UI_THEMES` de systeemvoorkeur niet per ongeluk als kaart kan opnemen. */
export type ResolvedUITheme = Exclude<UITheme, 'system'>;

// Alleen de KIESBARE thema's. 'system' staat hier bewust NIET in: het is in de interface geen
// vierde kaart maar een schakelaar onder deze drie, die ze uitgrijst zolang hij aanstaat.
export const UI_THEMES: { id: ResolvedUITheme; label: string }[] = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'high-contrast', label: 'High Contrast' },
];

// Lettertype-familie voor de applicatie-interface. Web-apps volgen — anders dan
// native apps — niet automatisch de OS-lettertype-instelling, wat leesbaarheid/toegankelijkheid
// kan beïnvloeden; deze instelling geeft de gebruiker de keuze. 'default' laat de stylesheet-
// defaults (Space Grotesk / Inter, globals.css) staan; de andere waarden overschrijven via App.tsx
// de CSS-variabelen --font-heading/--font-body. Labels komen uit i18n (geen `{label}` hier, net
// als bij DATE_NOTATIONS) — de Select-options in SettingsPanelContent mappen id→vertaling.
export type UIFontFamily = 'default' | 'system' | 'serif' | 'mono';

export const UI_FONT_FAMILIES: UIFontFamily[] = ['default', 'system', 'serif', 'mono'];

// Lettertype-grootte van de interface als schaalpercentage.
//
// Hoe het doorwerkt: `--ui-font-scale` (gezet in App.tsx) schaalt de rem-basis in globals.css, dus
// Tailwind's `text-*`-klassen volgen vanzelf; de losse px-font-sizes in de chrome-css schalen
// expliciet mee via `calc(<n>px * var(--ui-font-scale, 1))`, en de canvas-renderers volgen wél de
// familie maar bewust NIET de grootte (vaste rijhoogte ⇒ clipping, zie GanttRenderer.font).
//
// BEWUST geen hogere waarden dan 125. Let op: de eerdere motivering hier ("paddings staan in px en
// schalen niet mee") was FOUT — Tailwind's spacing-schaal is rem-gebaseerd en die rem-basis schalen
// we juist wél, dus `p-*`/`gap-*`/`h-*` en de `--sp-*`-tokens groeien gewoon mee. De echte reden is
// dat niet álle chrome meebeweegt: vaste px-hoogtes/-breedtes in losse componenten en de
// canvas-geometrie blijven staan, en boven ~125% gaan knoplabels in het lint over meerdere regels
// breken. 125 is de grens waarop dat nog acceptabel bleef in een echte browsercontrole.
export const UI_FONT_SCALES: number[] = [90, 100, 110, 125];

// Hoe de gebruiker tussen meerdere geopende documenten wisselt (multi-document).
// 'tabs'     — horizontale tabstrip onder het lint (default, browser/Excel-stijl)
// 'rail'     — verticale projectbalk links (VS Code activity-bar-stijl)
// 'switcher' — minimale projectpil in de titelbalk
export type DocumentChromeStyle = 'tabs' | 'rail' | 'switcher';

export const DOCUMENT_CHROME_STYLES: DocumentChromeStyle[] = ['tabs', 'rail', 'switcher'];

export type RibbonTab = 'file' | 'start' | 'planning' | 'resources' | 'beeld' | 'instellingen' | 'table' | 'ifc' | 'report' | 'ai';

// Backstage view (Office-style File tab full-screen) — sub-section selectie
export type BackstageSection =
  | 'recent'
  | 'examples'
  | 'export'
  | 'import'
  | 'print'
  | 'project-info'
  | 'settings'
  | 'extensions'
  // Bedrijfsbibliotheken: bedrijvenbeheer, poolbeheer, export/import.
  | 'library'
  // In-app help/documentatie-viewer.
  | 'help';

// Snapshot van de UI-velden die de rondleiding
// per stap forceert (`tourSteps.ts`'s `prepare()`-lijst) — vastgelegd bij tour-START, teruggezet
// bij ELKE sluitroute (Sluiten/Overslaan/Escape/auto-skip-naar-buiten-de-lijst), zodat de
// gebruikersstand van vóór de tour intact terugkomt i.p.v. altijd naar een vaste default.
export interface TourUiSnapshot {
  activeRibbonTab: RibbonTab;
  backstageSection: BackstageSection;
  showHistogram: boolean;
  rightPanelCollapsed: boolean;
  showPropertiesPanel: boolean;
}

// --- Gebruikerszichtbaar meldingenkanaal: één gecentraliseerde toast-stapel in
//     `UIState.notifications`, gevoed vanuit élke laag (fileAccess, recovery, scheduler, IFC) en
//     gerenderd door `NotificationHost`. Een fout ("error") plakt tot de gebruiker hem wegklikt;
//     een info ("info") verdwijnt na 5 s. `detail` is bewust onvertaalde technische tekst. ---
export type NotificationSeverity = 'error' | 'info';

/**
 * De i18n-sleutels die een melding mag dragen — bewust een GESLOTEN unie en geen vrije `string`.
 *
 * De vertaalbronnen van dit project zijn getypeerd (`src/i18n/types.d.ts` voedt i18next met de
 * Nederlandse JSON als sleutelbron), dus élke andere `t(...)`-aanroep in de app is
 * compile-gecontroleerd. Een vrije string zou hier de enige plek maken waar een typefout in een
 * sleutel pas in productie zichtbaar wordt — als een lege toast.
 *
 * Alle sleutels wonen in de `common`-namespace. Dat is geen toeval maar een eis: i18next's
 * typings accepteren een unie van sleutels alleen binnen ÉÉN namespace (een `'task:...'`-vorm of
 * een unie over twee namespaces typecheckt niet, zelf nagemeten). Daarom staat de
 * tak-als-sjabloon-melding hier als `notifications.templateSaved` en niet als
 * `task:structure.templateSaved` — dezelfde vertaalde tekst, in de namespace die het kanaal kan
 * typeren. Een nieuwe melding zet zijn sleutel in deze unie én in de `common.json`-bronnen voor `nl` en `en`.
 * `i18n:add` beheert de bronhashes in `i18n/ui-sources/`; de vertaalstraat vult de overige talen aan.
 * Een release vereist volledige, actuele UI-vertalingen in alle 28 talen (`verify:translations`).
 */
export type NotificationMessageKey =
  // Bijwerken uit de bibliotheek zou een resource met toewijzingen naar of van een kostenresource
  // laten wisselen (issue #815); dat gaat niet door.
  | 'notifications.costTypeChangeRefused'
  | 'notifications.editRefused'
  | 'notifications.calendarDeletedMeanwhile'
  // MSPDI-export liet kostenresources weg (issue #815, deel 1). Parameter `count`.
  | 'notifications.exportCostResourcesLost'
  // Dezelfde tekst als de hint bij de exportkeuze, na een geslaagde export (`exportProfileNotice`).
  | 'menu:export.profileHint'
  | 'notifications.minuteModelConverted'
  | 'notifications.minuteModelCalendarRepaired'
  | 'notifications.openFailed'
  | 'notifications.ifcPlanningRepaired'
  | 'notifications.ifcRepairedTaskGlobalId'
  | 'notifications.ifcRepairedTaskParent'
  | 'notifications.ifcRepairedMergeRefused'
  | 'ifcx.open.foreign'
  | 'ifcx.import.opened'
  | 'ifcx.import.origin'
  | 'ifcx.import.schemaVersions'
  | 'ifcx.import.leftBehind'
  | 'ifcx.import.workplans'
  | 'ifcx.import.schedules'
  | 'ifcx.import.manual'
  | 'ifcx.import.withoutPlanning'
  | 'ifcx.import.noTasks'
  | 'ifcx.open.newer'
  | 'ifcx.open.unsupportedVersion'
  | 'ifcx.open.invalid'
  | 'ifcx.open.notIfcx'
  | 'ifcx.open.step'
  | 'ifcx.writeRefused'
  | 'ifcx.releaseUnfit'
  | 'ifcx.releaseUnknown'
  | 'ifcx.releaseNotConvertible'
  | 'ifcx.model.opened'
  | 'ifcx.model.unchecked'
  | 'ifcx.model.checked'
  | 'ifcx.model.saveAsIfc'
  | 'ifcx.model.ifcExportLoss'
  | 'ifcx.nameMismatch'
  | 'ifcx.nameMismatchWritten'
  // Rapport-tabblad (#861): de gekozen layout is verwijderd; het rapport valt terug op alle taken.
  | 'notifications.reportLayoutGone'
  // Eigen rapportlettertype (#770): zonder vette variant (vet in de gewone letter), of de kopie is weg (terug op Inter).
  | 'notifications.reportFontNoBold'
  | 'notifications.reportFontMissing'
  | 'notifications.layoutsNotSaved'
  // Slepen en neerzetten (#771): een formaat dat de app niet opent, of een dialoog die openstaat.
  | 'ifcx.fileDropRefused'
  | 'notifications.fileDropBlocked'
  | 'notifications.csvInvalidDate'
  | 'notifications.importedTextFields'
  | 'notifications.mspdiTextLimit'
  | 'notifications.extGuideCallbackFailed'
  | 'notifications.extHelpProjectOpenFailed'
  // Een extensie-importer (Backstage → Importeren) gooide een fout. Parameter `name` (de naam van de
  // importer zoals op de kaart); `detail` is de foutboodschap. Zie `importWithExtension`.
  | 'notifications.extImportFailed'
  // `api.ui.showNotification` van een extensie — zie `src/extensions/extensionNotifications.ts`.
  // Parameters `name` (extensienaam) en `message` (onvertaalde extensietekst, als platte tekst).
  | 'notifications.extensionMessage'
  | 'notifications.extensionInstallFailed'
  | 'notifications.saveFailed'
  // #804 fase 1a: opslaan van een document met een gebouwmodel is nog geweigerd (`state/ifcForeignGuard.ts`).
  | 'notifications.ifcForeignOpenSchema'
  | 'notifications.ifcForeignOpenUnsafe'
  | 'notifications.ifcForeignOpenLarge'
  | 'notifications.ifcForeignScanAfterOpen'
  | 'notifications.ifcForeignRereadConflict'
  | 'notifications.ifc2x3PlanningOnly'
  | 'notifications.ifcUnreadableJson'
  | 'notifications.ifcTextReadings'
  | 'notifications.ifcWorkingExceptionsRepaired'
  | 'notifications.ifcWorkingExceptionsRepairedNone'
  | 'notifications.ifcTextReadingLine'
  | 'notifications.ifcTextReadingBoundaryLine'
  | 'notifications.ifcForeignSaveBlocked'
  | 'notifications.ifcForeignSourceMissing'
  | 'notifications.foreignLinksDropped'
  | 'notifications.foreignChangesWritten'
  | 'notifications.foreignChangesDownloaded'
  | 'notifications.ifcSourceCopyFailed'
  | 'notifications.ifcForeignReplaceBlocked'
  | 'notifications.ifcForeignTargetChanged'
  | 'notifications.ifcxSaveClash'
  | 'notifications.ifcForeignTargetGone'
  | 'notifications.ifcForeignReplaceNotRecorded'
  | 'notifications.ifcForeignDownloadCopy'
  | 'notifications.exportPlanOnly'
  | 'notifications.ifcForeignReplaceFailed'
  | 'notifications.ifcForeignMergeRefused'
  | 'notifications.ifcForeignNewTargetOnly'
  // Fixronde 1 van #1019: Opslaan als over een bestaande naam koos een bestand dat in een ander tabblad open staat.
  | 'notifications.ifcForeignTargetOpenInTab'
  | 'notifications.ifcForeignSourceNotSecured'
  | 'notifications.exportTargetOpenInTab'
  // Review van #1064: een uitvoer zonder de planning (bibliotheek, rapport) koos een bestand dat in een tabblad open staat.
  | 'notifications.exportTargetOpenDocument'
  | 'notifications.exportTargetOwnFile'
  | 'notifications.exportReplaceNewTargetOnly'
  | 'notifications.exportReplaceTargetChanged'
  | 'notifications.exportReplaceTargetGone'
  | 'notifications.exportReplaceNotRecorded'
  | 'notifications.exportReplaceFailed'
  | 'notifications.exportFailed'
  | 'notifications.copyFailed'
  | 'notifications.exportReplaceTargetTaken'
  | 'notifications.exportReplacePreviousStranded'
  | 'notifications.ifcForeignPlaceUnknown'
  | 'notifications.ifcForeignReplaceOtherVersion'
  | 'notifications.ifcForeignReplaceUnsavedCopy'
  | 'notifications.ifcForeignReplaceTargetTaken'
  | 'notifications.ifcForeignReplacePreviousStranded'
  | 'notifications.ifcForeignReplaceSaveAsOnly'
  | 'notifications.ifcForeignReplaceLeftOver'
  | 'notifications.ifcSaveChangedWhileWaiting'
  // #804 stap 5: de opslagworker faalde (`IfcSaveWorkerError`); niets geschreven.
  | 'notifications.ifcSaveWorkerFailed'
  | 'notifications.ifcForeignTargetSave'
  | 'notifications.ifcForeignTargetExport'
  | 'notifications.ifcExportChangedWhileWaiting'
  | 'notifications.ifcForeignTargetAutoSave'
  | 'notifications.ifcUnreadableTargetSave'
  | 'notifications.ifcUnreadableTargetExport'
  | 'notifications.ifcUnreadableTargetAutoSave'
  // #804 stap 8: Automatisch opslaan bij een gebouwmodel stopt veilig (`state/modelAutoSaveNotices.ts`).
  | 'notifications.ifcForeignAutoSaveTargetChanged'
  | 'notifications.ifcForeignAutoSaveSaveAsOnly'
  | 'notifications.ifcForeignAutoSaveUseSave'
  | 'notifications.ifcForeignAutoSaveNotRecorded'
  | 'notifications.ifcForeignAutoSaveRemnant'
  // Inzet/werk (blok Toewijzingen): "1,500" in en of "1.500" in nl is dubbelzinnig (1500 of 1,5)
  // en wordt geweigerd. Parameters `text` (de getypte invoer) en `separator` (decimaalteken van de
  // taal; de vertaling toont het voorbeeld als 1{{separator}}5).
  | 'notifications.ambiguousThousands'
  // Opslag via de site (issue #309): de site weigerde omdat het bestand intussen verder is
  // (`code === 'conflict'`). Parameter `name`. Het document blijft gewijzigd.
  | 'notifications.siteSaveConflict'
  // SuperCloud-vorm (#818): de host bewaarde het werk na een conflict in een kopie. Parameters `name`
  // (de kopie, nu het opslagdoel) en `original`. Het document telt als opgeslagen.
  | 'notifications.siteSaveConflictCopy'
  | 'notifications.siteFileGone'
  // De site gaf de nieuwste versie als alleen-lezen (#818): geopend zonder opslagdoel. Parameter `name`.
  | 'notifications.siteFileReadOnly'
  | 'notifications.librarySaveFailed'
  | 'notifications.libraryLoadFailed'
  | 'notifications.libraryUnreadable'
  | 'notifications.libraryItemsUnreadable'
  | 'notifications.savedViaDownload'
  // Opslaan in een browser die niet terugschrijft — zie `browserSaveNotice.ts` (één keer per sessie).
  | 'notifications.browserCannotOverwrite'
  | 'notifications.browserSavesAsDownload'
  | 'notifications.autoSaveFailed'
  | 'notifications.autoSaveNotWritable'
  | 'notifications.recoveryManifestBlocked'
  | 'notifications.recoveryStorageBlocked'
  | 'notifications.recoveryReadFailed'
  | 'notifications.recoveryReaderUnavailable'
  | 'notifications.recoveryReaderUnavailableWeb'
  | 'notifications.dialogLoadFailed'
  | 'notifications.recoverySavedAfter'
  | 'notifications.recoveryRestoreFailed'
  // Ingebed (#818): de host heeft `settings`, maar een lokale fout (geen opslag, neerzetten of teruglezen
  // faalde) zet het bewaren deze sessie uit.
  | 'notifications.hostSettingsUnavailable'
  // Ingebed (#818): de instellingen van de host kwamen pas na de start en zijn nu toegepast; de tweede
  // vorm als de gebruiker intussen iets wijzigde dat daardoor terugging.
  | 'notifications.settingsLoadedLate'
  | 'notifications.settingsLoadedLateReverted'
  // Ingebed met een thema van de host (#818): een themakeuze in de app geldt tot de volgende start.
  | 'notifications.hostThemeUntilRestart'
  // Recovery-robuustheid (corrupt herstelbestand): `restoreDocuments` slaat een
  // document over waarvan de solve gooit (bv. cyclische WBS-relatie) i.p.v. het hele herstel te
  // blokkeren; deze melding vertelt hoeveel er zijn overgeslagen. Meervoud, `count`.
  | 'notifications.recoveryDocumentsSkipped'
  // Stap 1.7 (keuze 5): een bron staat ook als document open, met niet-opgeslagen wijzigingen, en het vinkje
  // *Ankers uit geopende documenten halen* staat uit. Het anker komt uit het opgeslagen bestand. Parameter `file`.
  | 'notifications.externalOpenSourceUnsaved'
  | 'notifications.externalOpenSourceUnread'
  | 'notifications.scheduleFailed'
  | 'notifications.ifcParseFailed'
  | 'notifications.ifcAssignmentWindowsConflict'
  | 'notifications.templateSaved'
  | 'notifications.relationDuplicate'
  | 'notifications.relationAncestorEndpoint'
  // De store-route weigert een relatie die een kring sluit (net als raster en MCP). Parameter
  // `cycle`: de taaknamen van de kring, "A → B → A".
  | 'notifications.relationCycle'
  // Ctrl+F2 / Geselecteerde taken koppelen: een gekozen taak staat meer dan eens in de lijst (groeperen op
  // resource), voor én na een andere gekozen taak. De keten wordt niet gelegd (review #1004, ronde 6).
  // Verhangen maakte een bestaande relatie tot voorouder-relatie (telt niet meer mee) — zie
  // `hierarchyRelationNotice.ts`. Meervoud, `count`.
  | 'notifications.relationsExcludedByHierarchy'
  // Verhangen dat via een fase een kring zou maken, wordt vooraf
  // geweigerd — zie `hierarchyChange.ts`. Parameter `cycle`: de taaknamen, "A → B → A".
  | 'notifications.hierarchyCycle'
  | 'notifications.summaryRelationsDropped'
  | 'notifications.uncountedSummaryAssignments'
  | 'notifications.duplicateIdsRenamed'
  | 'notifications.relationsSkippedOnInsert'
  | 'notifications.relationsSkippedOnDissolve'
  // Plakken uit een ander document: kalender-/taaktype-/code-/veldverwijzingen die hier niet
  // bestaan zijn leeggemaakt (`insertedBranch.ts`s `normalizeInsertedBranch`). Meervoud, `count`.
  | 'notifications.referencesClearedOnPaste'
  // Plakken: toewijzingen waarvan de soort (kosten of werk) of de mijlpaalregel niet past, zijn
  // overgeslagen (`notifyAssignmentsSkipped`, #815). Meervoud, `count`.
  | 'notifications.assignmentsSkippedOnPaste'
  // Structuurovergangen met toewijzingen (`src/state/structuralTransition.ts`):
  // wordt mijlpaal ⇒ weigeren; wordt fase ⇒ toewijzingen naar de eerste nieuwe subtaak, of weigeren
  // als dat niet schoon kan; een mijlpaal die kinderen krijgt verliest zijn mijlpaalvlag.
  | 'notifications.milestoneRefusedAssignments'
  | 'notifications.milestoneRefusedAssignmentsMany'
  | 'notifications.milestoneRefusedSummary'
  | 'notifications.milestoneRefusedSummaryMany'
  | 'notifications.manualSchedulingRefusedSummary'
  | 'notifications.manualSchedulingRefusedSummaryMany'
  | 'notifications.manualSchedulingRefusedHammock'
  | 'notifications.manualSchedulingRefusedHammockMany'
  | 'notifications.manualSchedulingClearedOnPhase'
  | 'notifications.manualSchedulingClearedOnPhaseMany'
  | 'notifications.assignmentsMovedToSubtask'
  | 'notifications.assignmentsMovedToSubtasks'
  | 'notifications.milestoneClearedOnPhase'
  | 'notifications.milestoneClearedOnPhaseMany'
  | 'notifications.phaseRefusedNoAssignableChild'
  | 'notifications.phaseRefusedDuplicateResource'
  | 'notifications.phaseQuestionOutdated'
  | 'notifications.mppLegacy'
  | 'notifications.xmlUnknownSchedule'
  | 'notifications.mppInvalidContainer'
  | 'notifications.mppEncrypted'
  | 'notifications.xerInvalidInput'
  | 'notifications.xerInvalidFile'
  | 'notifications.xerInvalidEncoding'
  | 'notifications.xerDuplicateTable'
  | 'notifications.xerMissingRequiredColumns'
  | 'notifications.xerMissingRequiredValue'
  | 'notifications.xerAmbiguousDecimal'
  | 'notifications.xerInvalidNumberFormat'
  | 'notifications.xerInvalidNumber'
  | 'notifications.xerSingleProjectRequired'
  | 'notifications.xerEmptyProject'
  | 'notifications.xerDuplicateId'
  | 'notifications.xerAmbiguousLocalRelation'
  | 'notifications.xerDanglingLocalRelation'
  | 'notifications.xerEnumFallback'
  | 'notifications.xerImportOpened'
  | 'notifications.xerImportProjectsSeen'
  | 'notifications.xerImportEmptyProjectsSkipped'
  | 'notifications.xerImportBaselineProjectsExcluded'
  | 'notifications.xerImportBaselinesMaterialized'
  | 'notifications.xerImportDanglingBaselineReferences'
  | 'notifications.xerImportBaselineFallback'
  | 'notifications.xerImportExternalLinks'
  | 'notifications.xerImportEncoding'
  | 'notifications.xerImportParserIssues'
  | 'notifications.xerImportCalendarIssues'
  | 'notifications.xerImportNumberIssues'
  | 'notifications.xerImportEnumFallbacks'
  | 'notifications.xerImportMissingPlannedStarts'
  | 'notifications.xerImportUnsupportedSemantics'
  // "Datums zoals opgeslagen" staat standaard aan zodra
  // een geopend XER-document restverschillen heeft. Meervoud, `count` = som van
  // `recordedDates.shifted` over alle documenten van dit bestand (één regel, ook bij twaalf
  // projecten — zie `xerImportNotice`/`applyOpenedImport`).
  | 'notifications.xerImportDatesAsRecorded'
  | 'notifications.p6xmlImportEmpty'
  | 'notifications.p6xmlImportEmptyNoObjectIds'
  | 'notifications.p6xmlImportEmptyXerColumns'
  | 'notifications.p6xmlImportOpened'
  | 'notifications.p6xmlImportCrossProjectRelations'
  | 'notifications.p6xmlImportUnassignedActivities'
  // MS Project (MSPDI `.xml` en `.mpp`): wat de lezer niet overnam (`msProjectImportNotice`, issue #391).
  | 'notifications.msProjectImportLoss'
  | 'notifications.msProjectLostBaselines'
  | 'notifications.msProjectLostExtraBaselines'
  | 'notifications.msProjectLostBaselineWorkCost'
  | 'notifications.msProjectLostAssignmentBaselineDates'
  | 'notifications.msProjectLostCustomFields'
  | 'notifications.msProjectLostNotes'
  | 'notifications.msProjectLostHyperlinks'
  | 'notifications.msProjectLostFixedCosts'
  | 'notifications.msProjectLostBudgetCosts'
  | 'notifications.msProjectLostResourceRates'
  | 'notifications.msProjectLostSubprojects'
  | 'notifications.msProjectLostExternalTasks'
  | 'notifications.msProjectLostManualTasks'
  | 'notifications.msProjectLostManualScheduleTexts'
  | 'notifications.msProjectLostLevelingDelays'
  | 'notifications.msProjectLostInactiveTasks'
  | 'notifications.msProjectLostCriticalSlack'
  // Dezelfde regel, formaatneutraal,
  // voor P6 XML/MSPDI/.mpp/CSV/IFC — één melding per geopend bestand (`applyOpenedImport`).
  | 'notifications.importDatesAsRecorded'
  | 'notifications.xerExportLoss'
  // Na een geslaagde XER-export: wat niet (precies) meeging, één detailregel per soort
  // (`state/xerExportNotice.ts`).
  | 'notifications.exportXerLoss'
  | `notifications.exportXerLossItem.${XerExportLossItem}`
  | 'notifications.exportDataLoss'
  // Na een geslaagde P6 XML-export (`state/p6XmlExportNotice.ts`): zelfde vorm als de XER-melding, met
  // de XER-regels die ook hier kloppen en deze eigen regels.
  | 'notifications.exportP6XmlLoss'
  | `notifications.exportP6XmlLossItem.${'schedulingOptions' | 'baselines' | 'summaryRelations' | 'suspendResume' | 'priorities' | 'notes' | 'resourceTypes' | 'capacitySteps' | 'projectDetails' | 'visualDetails'}`
  | 'notifications.mppSourceScheduleNotes'
  | 'notifications.projectStartAnchorsClamped'
  | 'notifications.taskEditRevertBlocked'
  | 'notifications.mppTimephasedSteeringLost'
  | 'notifications.pasteSkippedReadOnly'
  // Een eigen werksoort ook in het project hernoemen botst met een andere werksoort daar (#804 keuze 7).
  | 'notifications.taskTypeRenameNameTaken'
  | 'notifications.taskTypeNameTaken'
  // Nivelleren/wissen overschrijft de
  // `.mpp`-eigen sub-dag-nivelleervertraging (`levelingDelayMinutes`/`levelingDelayElapsed`) met
  // hele werkdagen — zie `src/state/timephasedLossNotice.ts`s `notifyLevelingDelayRounded`.
  | 'notifications.levelingDelayRoundedToWorkdays'
  // Rekenprofielen: "dit project rekent als …" bij openen (param `profile`, een merknaam) en de
  // telling "N taken verschoven" na een profielwissel (`count`).
  | 'notifications.schedulingProfileApplied'
  | 'notifications.schedulingProfileShifted'
  // De melding na F5 (#742): `count` taken verschoven, met een regel over de oplevering.
  | 'scheduleShift.notice'
  | 'scheduleShift.deliveryLater'
  | 'scheduleShift.deliveryEarlier'
  | 'scheduleShift.deliveryUnchanged'
  // Eigen rekenprofielen als sjabloon (critreview #169, B9): opgeslagen (param `name`), de limiet
  // (`max`), en een opslag die mislukt (quota of geen opslag) bij opslaan of verwijderen.
  | 'notifications.schedulingTemplateSaved'
  | 'notifications.schedulingTemplateLimit'
  | 'notifications.schedulingTemplateStorageFailed'
  | 'notifications.schedulingTemplateDeleteFailed'
  // Het geladen bestand draagt taaktypedata terwijl "Toon taaktypes"
  // uit staat — de werkregel-UI is voor dit document ontsloten; zie `src/state/taskTypesNotice.ts`.
  | 'notifications.taskTypesUnlocked'
  | 'notifications.taskTypesUnlockedDetail'
  | 'notifications.workRulesReadMore'
  // Een kalenderwissel loopt door de werkregel; wanneer dat de
  // duur van taken verandert (Vast werk/Vaste inzet), meldt de app hoeveel — zie `taskTypesNotice.ts`.
  | 'notifications.workRuleDurationsChanged'
  // Een bewerking aan één toewijzing veranderde de uren van de andere resources op die taak (#954);
  // zie `otherWorkNotice.ts`. Hoofdregel met of zonder nieuwe duur, één regel per resource.
  | 'notifications.otherWork.durationDays'
  | 'notifications.otherWork.durationHours'
  | 'notifications.otherWork.durationSame'
  | 'notifications.otherWork.line'
  // Onderbroken taken zonder urenverdeling verliezen hun onderbrekingen bij een
  // MSPDI-/P6-export — zie `fileSlice.ts`s `exportSplitsLostNotice`. Meervoud, `count`.
  | 'notifications.exportSplitsLost'
  | 'notifications.exportP6Truncated'
  | 'notifications.exportInvalidXmlChars'
  | 'notifications.exportDatedWorkTimesLost'
  | 'notifications.exportContourWorkLost'
  | 'notifications.exportCriticalHoursLost'
  // Een onbruikbaar XER-bronarchief is bij het
  // openen weggelaten — zie `src/state/xerArchiveIssueNotice.ts`. Bewust geen meervoud (ook bij
  // crashherstel van meerdere documenten één zin); `xerArchiveUnusableLine` is de kopregel wanneer
  // de melding als detail in een bestaande bestandsmelding landt.
  | 'notifications.xerArchiveUnusable'
  | 'notifications.xerArchiveUnusableLine'
  | 'notifications.xerArchiveUnusableConsequence'
  | 'notifications.xerArchiveReasonSchemaVersion'
  | 'notifications.xerArchiveReasonHashMismatch'
  | 'notifications.xerArchiveReasonTruncated'
  | 'notifications.xerArchiveReasonBytesMissing'
  | 'notifications.xerArchiveReasonMetadataInvalid'
  | 'notifications.xerArchiveReasonStructure'
  // Zoals MS Project: een getypte start op een taak mét voorganger werd een beperking "Start niet
  // eerder dan", of verzette de datum van een bestaande — zie `src/state/startConstraintNotice.ts`.
  // `Many` is het meervoud (`count`) voor plakken/vullen.
  | 'notifications.startSnetCreated'
  | 'notifications.startSnetUpdated'
  | 'notifications.startSnetMany'
  | 'notifications.startMovedByOther'
  | 'notifications.startsMovedByOthers'
  // Idem, "melden, beperking laten staan": een andere constraint (MSO, FNLT, …) houdt
  // de nieuwe start tegen. Het type staat er in gebruikerstaal in (i18next-nesting op
  // `task:constraintType`); `NoDate` voor ALAP, `Many` het meervoud (`count`).
  | 'notifications.startBlockedByConstraint'
  | 'notifications.startBlockedByConstraintNoDate'
  | 'notifications.startBlockedByConstraintMany'
  // Gantt-sleep op een balk met werkelijke datums (eigenaarsbesluit 2026-10-12): de balk
  // verschuift niet — `useBarDrag`. Parameter `name`.
  | 'notifications.dragStartIsActual'
  | 'notifications.dragDatesAreActual'
  // Voortgang ingevuld zonder statusdatum ⇒ de app zette hem op vandaag —
  // zie `engine/progressEntry.ts` en `state/progressEntryNotice.ts`. Parameter `date`.
  | 'notifications.statusDateSetToday'
  // Restduur: een nieuwe duur korter dan het gedane werk van een lopende taak is
  // geweigerd — zie `runningDurationChange` in engine/taskMutationRules.ts. Parameters `name`, `percent`.
  | 'notifications.durationBelowDoneWork'
  // Een duurbewerking rekende een bewaard, afwijkend restwerk opnieuw uit (eigenaarsbesluit
  // 2026-10-19) — zie `state/remainingWorkNotice.ts`. Eén taak: `name` + `numberParams`
  // `before`/`after` (uren); meer taken: meervoud, `count`.
  | 'notifications.remainingWorkRecomputed'
  | 'notifications.remainingWorkRecomputedMany'
  // Detailregel onder een weigering die meer taken of relaties raakt: welke niet zijn aangepast /
  // aangemaakt (`refusedNamesLine` in state/refusalNotice.ts). `names`, en bij `More` ook `count`.
  | 'notifications.refusedTaskNames'
  | 'notifications.refusedTaskNamesMore'
  | 'notifications.notAppliedTaskNames'
  | 'notifications.notAppliedTaskNamesMore'
  | 'notifications.refusedRelationNames'
  | 'notifications.refusedRelationNamesMore'
  // Tutorialvraag na de eerste voltooide rondleiding (`TutorialOfferDialog`): "later" bij Nee of een
  // geweigerde installatie, "unavailable" als ophalen/installeren/starten niet lukte.
  | 'notifications.tutorialOfferLater'
  | 'notifications.tutorialOfferUnavailable'
  // *Taak* met een selectie buiten boommodus (filter/groepering/sortering): de taak staat achteraan
  // in plaats van onder de selectie — `addTaskNearSelection` in state/taskInsertActions.ts
  // (eigenaarsbesluit 2026-10-19 5a). Rode weigering met de actie `clearViewArrangement`.
  | 'notifications.taskAddedAtEnd'
  // *Afhankelijke projecten zoeken…* (stap 1.11): het resultaat na een zoekactie met de hand.
  | 'notifications.dependentProjectsFound'
  | 'notifications.dependentProjectsNone'
  | 'notifications.dependentProjectsFailed'
  | 'notifications.durationUnitConvertedToDays'
  | 'notifications.durationUnitConvertedToHours'
  | 'notifications.durationUnitNoneToDays'
  | 'notifications.durationUnitNoneToHours'
  | 'notifications.durationUnitSkippedDerived'
  | 'notifications.durationUnitSkippedFixedWork'
  | 'notifications.durationUnitSkippedStale'
  | 'notifications.durationUnitSkippedNotExact'
  | 'notifications.commandLineOffer'
  | 'notifications.commandLineInstalled'
  | 'notifications.commandLineInstalledOffPath'
  | 'notifications.commandLineInstallFailed';

/** Het actielabel van een melding is een i18n-sleutel in `common`. `view.filter.clear` ("Wissen")
 *  is hetzelfde label als op de strook `StructureLockedNotice`. */
type NotificationActionLabelKey =
  | 'notifications.actions.openProjectInfo'
  | 'notifications.actions.openHelp'
  | 'view.filter.clear'
  | 'scheduleShift.why'
  | 'scheduleShift.undo'
  | 'notifications.actions.undo'
  | 'notifications.actions.savePlanningSeparately'
  | 'notifications.actions.installCommandLine';

/** Een SERIALISEERBARE vervolgactie op een melding (geen functies in de store). `NotificationHost`
 *  voert hem uit en sluit daarna de melding; nieuwe soorten krijgen een eigen `kind`.
 *  - `openBackstageSection`: open Bestand › `section` (rekenprofielen, tutorials);
 *  - `showScheduleShift`: open het paneel Verschuivingen; de melding blijft staan (#742);
 *  - `undoScheduleShift`: draai de herberekening terug; alleen zichtbaar zolang dat kan (#742);
 *  - `undoHistoryEvent`: zet precies dit event uit de geschiedenis terug; de melding staat er alleen
 *    zolang het document in de stand van die stap staat (`watchNotice` in `otherWorkNotice.ts`, #954);
 *  - `clearViewArrangement`: wis filter, groepering en sortering van het ACTIEVE document
 *    (eigenaarsbesluit 2026-10-19 5a). Veilig omdat een weigering bij een documentwissel verdwijnt
 *    (5b, `clearRefusals` in uiSlice): de knop staat dus nooit boven een ander document. */
export type NotificationAction =
  | { kind: 'openBackstageSection'; section: BackstageSection; labelKey: NotificationActionLabelKey }
  | { kind: 'clearViewArrangement'; labelKey: NotificationActionLabelKey }
  | { kind: 'showScheduleShift'; labelKey: NotificationActionLabelKey }
  | { kind: 'undoScheduleShift'; labelKey: NotificationActionLabelKey }
  | { kind: 'undoHistoryEvent'; eventId: string; labelKey: NotificationActionLabelKey }
  | { kind: 'savePlanningSeparately'; documentId: string; sourceSha256: string; labelKey: NotificationActionLabelKey }
  | { kind: 'installCommandLine'; labelKey: NotificationActionLabelKey };

/** Een vertaalde detailregel onder een toast. Anders dan `detail` is deze tekst altijd
 * gebruikerszichtbaar en dus via dezelfde gesloten sleutelunie en i18n-keten getypeerd. */
export interface NotificationDetailLine {
  messageKey: NotificationMessageKey;
  params?: Record<string, string | number>;
  /** Getallen in de notatie van de app-taal, zie `AppNotification.numberParams`. */
  numberParams?: Record<string, number>;
  /** Optioneel een EIGEN gidslink voor deze regel: de melding zelf linkt
   *  naar het artikel van het bestand/profiel; een samengevoegde regel over een ander onderwerp
   *  (werkregels) krijgt zo een eigen, aanklikbare link in plaats van een gidsnaam in de tekst.
   *  Label = `linkKey` (standaard `notifications.readMore`). */
  helpArticleId?: string;
  linkKey?: NotificationMessageKey;
}

export interface AppNotification {
  /** Stabiele id — uitsluitend voor de React-key en voor `dismissNotification`. */
  id: string;
  severity: NotificationSeverity;
  /** i18n-sleutel; `NotificationHost` vertaalt hem. */
  messageKey: NotificationMessageKey;
  /** Interpolatie-parameters voor `t()`. */
  params?: Record<string, string | number>;
  /** Getallen voor dezelfde interpolatie die `NotificationHost` pas bij het tonen in de notatie van
   *  de app-taal zet (`formatReportNumber`: hoogstens twee decimalen, Latijnse cijfers, het
   *  decimaalteken van de taal). Zo blijft de store taalvrij en volgt het getal een taalwissel.
   *  Niet voor `count`: dat blijft een kaal getal in `params`, want i18next kiest er de
   *  meervoudsvorm mee. */
  numberParams?: Record<string, number>;
  /** Rauwe technische tekst (`err.message`) — BEWUST onvertaald. */
  detail?: string;
  /** Optionele, vertaalde feiten onder de hoofdboodschap (bv. één XER-bestandsverslag). */
  detailLines?: NotificationDetailLine[];
  /** Vertaalbare detailregel (namespace `common`) met `detailParams`; heeft voorrang op `detail`.
   *  Voor solverfouten, die als code + parameters komen (`src/i18n/scheduleErrors.ts`) zodat ze in
   *  de UI-taal verschijnen en bij een taalwissel meevertalen. */
  detailKey?: ScheduleErrorKey | 'notifications.ifcMissingReference' | 'notifications.ifcStructureConflict';
  detailParams?: Record<string, string | number>;
  /** Samenvouw-sleutel: een tweede melding met dezelfde sleutel wordt één regel met een teller. */
  dedupeKey?: string;
  /** Met `dedupeKey`: een tweede melding met dezelfde sleutel VERVANGT de inhoud zonder dat de
   *  teller oploopt — voor een melding die een lopende bewerking bijwerkt (de restwerkmelding toont
   *  tijdens één balksleep steeds de eindwaarde, zonder "×N"). */
  replaceOnDedupe?: boolean;
  /** Aantal samengevouwen voorkomens; 1 bij de eerste. */
  count: number;
  /** Optioneel — id van een in-app-documentatieartikel (`public/docs/<taal>/<id>.md`) dat deze
   *  melding toelicht ("lees meer"). Aanwezig ⇒ `NotificationHost`
   *  toont een "Lees meer"-link die `openHelpArticle` aanroept (Backstage → Help opent op dat
   *  artikel). Geen manifest-validatie hier — zelfde vrijheid als een `docs://`-link in een
   *  gids-artikel zelf (`miniMarkdown.tsx`); `verify:docs` bewaakt dat het artikel-id bestaat. */
  helpArticleId?: string;
  /** Optionele vervolgknop; zie `NotificationAction` (serialiseerbaar, nooit een functie). */
  action?: NotificationAction;
  /** Een tweede vervolgknop naast `action`, voor een melding met een keuze (#742). */
  secondaryAction?: NotificationAction;
  /** Toon de melding rechtsonder in plaats van onderaan in het midden (#742). */
  atEnd?: boolean;
  /** Alleen voor `info`: hoe lang de melding blijft staan, in ms (standaard 5000). Voor uitleg
   *  die je echt moet kunnen lezen, zoals de browseruitleg bij opslaan. */
  durationMs?: number;
  /** Alleen voor `info`: de melding verdwijnt niet vanzelf maar blijft staan tot het kruisje. Voor
   *  een openingsmelding waarbij de app data invulde, verving, repareerde of wegliet — zie
   *  `state/openNoticeSticky.ts` voor de regel. Geen fout: de kleur blijft die van een info. */
  sticky?: boolean;
  /** Een WEIGERING: de app heeft een handeling van de gebruiker niet uitgevoerd (eigenaarsbesluit
   *  2026-10-17). Maak hem alleen via `state/refusalNotice.ts`. Een weigering is rood en blijft
   *  staan, maar duwt bij een volle stapel nooit een echte fout of een blijvende info weg. */
  refusal?: boolean;
}

/** Wat een aanroeper meegeeft; `id` en `count` vult de store. */
export type NotifyInput = Omit<AppNotification, 'id' | 'count'>;
/** Een gridprepare verzamelt meldingen in deze vorm en toont ze pas ná een geslaagde commit. */
export type DeferredNotification = NotifyInput;

/** Eén taak in de vraag naar de werkelijke start (`engine/progressEntry.ts`): de gegevens die
 *  de dialoog toont en toetst. Bewust platte data (bladmodule, geen import uit `@/engine`). */
export interface ActualStartQuestionItem {
  taskId: string;
  taskName: string;
  statusDate: string;
  suggested: string;
  latest?: string;
}

export interface ActualStartQuestionRequest {
  items: ActualStartQuestionItem[];
}

/** Eén taak die door de handeling een fase wordt en toewijzingen draagt (`structuralTransition.ts`,
 *  `phaseAssignmentQuestion`). Namen zijn vooraf opgezocht: de vraag toont ze zoals ze nu zijn. */
export interface PhaseAssignmentQuestionItem {
  phaseId: string;
  phaseName: string;
  /** Aantal nieuwe subtaken, en de naam van de eerste (voor "krijgt de subtaak '…'"). */
  childCount: number;
  firstChildName: string;
  /** De eerste nieuwe subtaak die toewijzingen mag dragen; `null` ⇒ er is er geen. */
  targetId: string | null;
  targetName: string | null;
  /** De resources van de toewijzingen van de fase, in volgorde. */
  resourceNames: string[];
  /** Toewijzingen met verricht werk (actuals), die Verwijderen zou weggooien (eigenaarsbesluit
   *  2026-10-17: het venster noemt ze en zet de focus op Annuleren). */
  actualWork: { resourceName: string; minutes: number }[];
  /** Waarom verplaatsen niet kan; `null` ⇒ het kan. */
  blocked:
    | null
    | { kind: 'noAssignableChild' }
    | { kind: 'duplicateResource'; resourceNames: string[] };
}

/** De vraag "Taak wordt een samenvattingstaak" (eigenaarsbesluit 2026-10-17): één vraag voor de hele handeling. */
export interface PhaseAssignmentQuestion {
  items: PhaseAssignmentQuestionItem[];
}

/**
 * Een bron van het actieve document met een nieuwe versie (keuze 1, Ethan 2026-11-03; stap 1.5). De balk onder
 * het lint toont er één per bron, met *Bekijken* en *Later*. Sessie-only: na herstarten kijkt de app opnieuw.
 */
/** Het zoekresultaat *Afhankelijke projecten* van één document (stap 1.11). */
export interface DependentProjectsResult {
  documentId: string;
  /** Het project-id waarop gezocht is; een ander id (bijv. na Opslaan als kopie) telt niet. */
  projectId: string;
  links: DependentLink[];
}

export interface ExternalSourceUpdate {
  /** Het document waar de koppelingen in staan; de balk staat alleen bij dat document. */
  documentId: string;
  /** De sleutel per bron (`externalSourceKey`): het genormaliseerde pad voor een bron met pad, of
   *  `project:<id>` voor een bron zonder pad (stap 1.8, browser), of `site:<id>` voor een bron op de site
   *  (stap 1.9). */
  key: string;
  /** Waar de app de bron leest: het pad zoals het in de koppeling staat, het project-id (onthouden
   *  handvat in de browser) of het id op de site. */
  locator: ExternalSourceLocator;
  /** De bestandsnaam voor de tekst ("Installateur.ifc"). */
  fileName: string;
  /** De versie van de bron: de wijzigingstijd van het bestand (ISO), of op de site het versienummer. Bij een
   *  balk uit een geopend document (`openDocumentId`) de vingerafdruk van het voorstel (`open:…`): *Later* onthoudt
   *  die, zodat dezelfde voorgestelde ankers geen nieuwe balk geven. */
  version: string;
  /** Stap 1.7, vinkje *Ankers uit geopende documenten halen* aan: de bron staat als dit document open, met
   *  niet-opgeslagen wijzigingen, en de balk komt uit dat document (geen versie, geen auteur). */
  openDocumentId?: string;
  /** De vingerafdruk van het voorstel (`proposalFingerprint`): de voorgestelde ankers per koppeling. *Later* onthoudt
   *  hem naast de versie, zodat een balk uit een geopend document met dezelfde ankers niet terugkomt. */
  proposal?: string;
  /** Op de site: het label van die versie voor de tekst (`SiteVersionInfo.label`, anders `version`). Gezet ⇒
   *  de balk noemt het versienummer in plaats van een opslagtijd. */
  siteVersionLabel?: string;
  /** De auteur uit de projectgegevens van de bron, als die er is. */
  author?: string;
  /** Hoeveel koppelingen een ander anker krijgen (of een brontaak die ontbreekt). Altijd ≥ 1. */
  changedLinks: number;
}

/** De rij van de laatste klik zonder Shift, in de tijdlijn of de takenlijst, en de taken die daar
 *  gekozen werden (een groepsruitje #868: zijn leden; een rij in de takenlijst: haar taken). Shift
 *  begint hier, in beide oppervlakken, ook na uitvinken met Ctrl, zoals in een bestandsverkenner. */
export interface SelectionAnchor { rowKey: string; taskIds: readonly string[] }

/** Het anker zoals de store het bewaart: met de selectie waarvoor het geldt. Verandert de selectie
 *  langs een andere weg (plakken, inklappen, Ctrl+A, MCP), dan geldt het niet meer
 *  (`liveSelectionAnchor`); zo hoeft niet elke schrijver van de selectie het anker te kennen. */
export interface StoredSelectionAnchor extends SelectionAnchor { selection: readonly string[] }

/** Richting van een toe te wijzen relatie, gezien vanuit de taak waarvoor je kiest (issue #1000). */
export type RelationAssignDirection = 'predecessor' | 'successor';

export interface UIState {
  showTaskDialog: boolean;
  editingTaskId: string | null;
  /** Relatiemodus: een "plakkende Shift" voor de Gantt. Staat hij aan, dan start een
   *  sleep vanaf een balk hetzelfde relatie-tekenen als shift+slepen, zónder de toets vast te
   *  houden. Wordt gelezen door `GanttCanvas` (mousedown-hittest + cursor) en door
   *  `DependencyModeNotice` (de strook die vertelt dat de modus aan staat); Escape en de
   *  lint-knop zetten hem weer uit. */
  showDependencyMode: boolean;
  /** Splits-modus: dezelfde vorm als de relatiemodus hierboven. Staat hij
   *  aan, dan begint een sleep vanaf een balk een ONDERBREKING: klikken op de dag waar de pauze
   *  begint, naar rechts slepen voor de lengte. Gelezen door `GanttCanvas` (mousedown-hittest +
   *  cursor) en door `SplitModeNotice`; Escape en de lint-knop zetten hem uit. De twee modi sluiten
   *  elkaar uit — `setUI` dwingt dat af, want beide kapen dezelfde sleep vanaf een balk. */
  showSplitMode: boolean;
  showProjectSettings: boolean;
  showProjectInfoDialog: boolean;
  leftPanelWidth: number;
  rightPanelWidth: number;
  rightPanelVisible: boolean;
  rightPanelCollapsed: boolean;
  activeRibbonTab: RibbonTab;
  backstageSection: BackstageSection; // huidige sub-sectie wanneer File-tab actief is
  collapsedTaskIds: string[];   // summary tasks that are collapsed
  /** Rij (`ViewRow.rowKey`) van de celcursor in het taakraster; sessiestand, niet opgeslagen. In een
   *  groepering staat een taak meer dan eens: verwijderen kiest de buur vanaf déze rij (issue #899).
   *  Een klik in de tijdlijn zet hier de aangeklikte rij, en de takenlijst volgt (review #1004). */
  gridActiveRowKey: string | null;
  /** Beginpunt van Shift-klik, gedeeld door tijdlijn en takenlijst (review #1004). Sessiestand.
   *  Lees het via `liveSelectionAnchor`. */
  selectionAnchor: StoredSelectionAnchor | null;
  showSettingsDialog: boolean;
  /** Directe link naar één instelling (`openSettingsAt`): het instellingenpaneel opent op die
   *  instelling, laat hem oplichten en zet dit daarna terug op `null`. Sessiewerk, niet bewaard. */
  settingsFocusId: SettingId | null;
  showCalendarDialog: boolean;
  showUpdateDialog: boolean;
  /** Als de app zojuist naar een nieuwe versie is geüpdatet — of voor het
   *  eerst draait — bevat dit de versiesprong en toont `JustUpdatedDialog` zich. `from` is `null`
   *  wanneer er geen eerder gestarte versie bekend is (verse installatie); dan toont de dialoog
   *  enkel de huidige versie. `null` = niets tonen (normale herstart). Wordt bij de opstartdetectie
   *  alleen in Tauri gezet, maar kan overal handmatig geopend worden via Instellingen. */
  justUpdated: { from: string | null; to: string } | null;
  uiTheme: UITheme;
  /** Session — de actuele stand van `prefers-color-scheme: dark`, bijgehouden door de
   *  matchMedia-listener in `App.tsx`. Wordt NIET gepersisteerd (het is omgevingsstand, geen
   *  instelling) en is alleen betekenisvol samen met `uiTheme`: zie `resolveUITheme`. */
  systemPrefersDark: boolean;
  uiFontFamily: UIFontFamily; // persisted — interface-lettertypefamilie; 'default' = stylesheet-defaults
  uiFontScale: number;        // persisted — interface-lettertypegrootte als schaalpercentage (90|100|110|125)
  enableQuarterHourZoom: boolean;
  weekStartDay: WeekStartDay;
  scrollMode: ScrollMode;             // persisted — wheel behavior mode
  positionDivision: PositionDivision; // persisted — split used in position mode
  modifierMap: ModifierMap;           // persisted — wheel→function map for modifier mode
  debugTerminalEnabled: boolean;  // persisted
  experimentalSettingsVisible: boolean; // persisted; verbergen laat de flagkeuzes staan
  featureFlags: Record<string, boolean>; // persisted; ontbrekend = uit
  debugTerminalOpen: boolean;     // session
  documentChromeStyle: DocumentChromeStyle; // persisted — multi-document wisselstijl
  ribbonCompact: boolean; // persisted — compacte ribbon voor kleine schermen
  ribbonWheelSwitchesTabs: boolean; // persisted — muiswiel boven de lint-tabs wisselt van tab (#688)
  showProjectOverview: boolean;             // session — projectoverzicht-overlay open
  pendingCloseDocId: string | null;         // session — document met openstaande sluit-bevestiging
  /** Session — *Opslaan* in de sluitvraag loopt (fixronde 1 van #1008). De knoppen van de sluitvraag én Escape
   *  (`edit.deselect`) lezen deze ene vlag: tijdens die opslag verbergt niets de vraag. Alleen via de sluitvraag
   *  (`onSavePendingChange` van `createCloseDocumentDialogActions`). */
  closeQuestionSaving: boolean;
  /** Session — de gebruiker sluit de hele app: `useAppCloseGuard` loopt de documenten met
   *  niet-opgeslagen wijzigingen één voor één langs via de sluit-bevestiging (`pendingCloseDocId`). */
  appQuitPending: boolean;
  /** Session — afsluiten, een document sluiten of de sluitvraag wacht op een lopende of wachtende projectopslag
   *  (#804 stap 3): "Wordt nog opgeslagen…" (`SavingBeforeCloseNotice`). Zet de schil stil zoals een wachtende vraag.
   *  Alleen via `waitForSavesBeforeClose` (documentSlice). */
  savingBeforeClose: boolean;
  /** Session — de laatste fase van afsluiten (#804 stap 3, fixronde 1): niets meer ongeopgeslagen, de poort voor
   *  projectopslag is dicht en het venster gaat weg. Zet de schil stil tot het venster weg is, zonder eigen melding.
   *  Alleen via `appQuitDependencies` (`closeWrites`). */
  appClosing: boolean;
  showNewProjectDialog: boolean;            // session — nieuw-project-wizard open
  /** Compacte keuze na een plusknop in de projectkiezer; maakt pas na een keuze iets aan/open. */
  showNewOrOpenProjectDialog: boolean;
  /** Een pas gemaakte taak krijgt éénmalig de naamfocus in het eigenschappenpaneel. */
  pendingTaskNameFocusId: string | null;
  /** Session — "Voorgangers/Opvolgers toewijzen…" (issue #1000, zoals Assign in Primavera): het
   *  relatiepaneel opent éénmalig de keuzerij bij deze taak, met de richting al gekozen. Alleen via
   *  `requestRelationAssign` (`state/relationActions.ts`); `TaskDependenciesSection` wist het. */
  pendingRelationAssign: { taskId: string; direction: RelationAssignDirection } | null;
  showFeedbackDialog: boolean;              // session — feedback-dialoog open
  /** persisted (`ops-feedbackEmail`) — het optionele e-mailadres uit de feedbackdialoog, onthouden na
   *  een geslaagde melding. Geen paneelinstelling: het hoort bij het formulier zelf. */
  feedbackEmail: string;
  houseStyle: HouseStyle;
  /** Session — het bewaarde feedbackconcept (soort, tekst, e-mail, screenshot + annotaties). Blijft
   *  staan na Esc/Annuleren/sluiten; leeg na een geslaagde verzending of *Leegmaken*. Bewust niet in
   *  het document en niet in localStorage. */
  feedbackDraft: FeedbackDraft | null;
  showStructureDialog: boolean;             // session — codes & velden-beheer open
  traceMode: TraceMode;                     // session — path tracing rond de geselecteerde taak
  showResourcePanel: boolean;               // session — resource-beheerpaneel (full-panel) open
  /** Session — resource-paneel gedockt in de rechter-rail (compacte variant, in plaats van
   *  full-panel). Default false. Alleen relevant zolang `showResourcePanel` ook true is; mutueel
   *  exclusief met de volledige-paneel-modus.
   *
   *  "Gedockt" betekent *naast* het eigenschappenpaneel in dezelfde rail, niet *in plaats van*. Dit
   *  veld is daarmee de aan/uit-schakelaar van het resourcepaneel in de rail — precies zoals
   *  `showPropertiesPanel` dat is voor Eigenschappen. */
  resourcePanelDocked: boolean;
  /** Session — staat het eigenschappenpaneel in de rechter-rail aan?
   *
   *  De rail huisvest twee GELIJKWAARDIGE panelen die allebei gewoon open staan zodra ze aan
   *  staan; er is geen samengevouwen tussentoestand. Elk paneel heeft daarom precies één
   *  aan/uit-vlag: dit veld voor Eigenschappen, `resourcePanelDocked` voor de resourcelijst. Staan
   *  ze allebei uit, dan is er geen rail. Default `true`.
   *
   *  Dit is iets ANDERS dan `rightPanelCollapsed`: dat verbergt de hele kolom tijdelijk (de Gantt
   *  krijgt de breedte) zónder de paneelkeuze te vergeten. */
  showPropertiesPanel: boolean;
  /** Persisted — hoogte in px van het Eigenschappen-paneel (kopbalk inbegrepen)
   *  wanneer BEIDE railpanelen aan staan; het resourcepaneel krijgt dan de resterende ruimte.
   *  Staat er maar één paneel aan, dan is dit veld niet van kracht (dat paneel krijgt de volle
   *  hoogte) — het onthoudt enkel de laatst gesleepte verdeling. Geklemd bij het laden
   *  (`settingsRegistry`) én live tijdens het slepen. */
  railPropertiesHeight: number;
  /** session — het Waarschuwingenpaneel (alle actieve waarschuwingen en rule-check-
   *  fouten uit `cpmResult`/`resourceLoadResult`, klik = navigeren) staat onderin de rechter-rail,
   *  ónder de stapel Eigenschappen/Resourcedock. Zelfde model als `showPropertiesPanel`: één
   *  aan/uit-vlag, geen samengevouwen tussentoestand; aanzetten klapt de rail uit (`setUI`-
   *  invariant 1b). Default uit — de statusbalk blijft de compacte ingang. */
  showWarningsPanel: boolean;
  /** session — het paneel Verschuivingen (#742): welke taken de laatste herberekening verschoof, en
   *  waarom. Staat onderin de rail in dezelfde sectie als het Waarschuwingenpaneel, met dezelfde regels. */
  showScheduleShiftPanel: boolean;
  /** Persisted — hoogte in px van het Waarschuwingenpaneel (kopbalk inbegrepen) wanneer
   *  er óók een ander railpaneel aan staat; staat alleen dit paneel aan, dan vult het de rail en is
   *  dit veld niet van kracht. Geklemd bij het laden (`settingsRegistry`) én live tijdens het slepen
   *  — het spiegelbeeld van `railPropertiesHeight`. */
  railWarningsHeight: number;
  showHistogram: boolean;                   // persisted — histogramstrook onder de Gantt zichtbaar
  histogramHeight: number;                  // persisted — hoogte van de histogramstrook in px
  showLevelingDialog: boolean;              // session — nivelleer-dialoog open
  showBaselineDialog: boolean;              // session — baseline-dialoog open
  showMoveProjectDialog: boolean;           // session — "Project verplaatsen…"-dialoog open
  showSiteRecordsDialog: boolean;
  /** session — bronnen met een nieuwe versie (de balk onder het lint, stap 1.5). */
  externalSourceUpdates: ExternalSourceUpdate[];
  /** session — het venster *Bekijken* voor deze bron (`ExternalSourceUpdate.key`) staat open. */
  externalSourceReview: string | null;
  /** session — het laatste zoekresultaat *Afhankelijke projecten* per document (stap 1.11). Afgeleide
   *  data, geen projectdata: niet in `DOCUMENT_FIELDS` en niet in het IFC-bestand. */
  dependentProjects: DependentProjectsResult[];
  /** session — de vraag vóór opslaan: deze ankers van afhankelijke projecten worden te krap. */
  pendingDependentAnchorWarning: TightAnchor[] | null;
  showBaselineOverlay: boolean;             // persisted — baseline-onderbalk in de Gantt
  showProgressLine: boolean;                // persisted — voortgangslijn in de Gantt
  showStatusDateLine: boolean;              // persisted — statusdatumlijn in de Gantt
  /** Dun streepje in de resourcekleur onder taakbalken (scherm-accent; de balkvulling zelf
   *  blijft kritiek-pad-gekleurd — resourcekleuren gelden voor de export, dit is het schermsignaal). */
  showResourceAccent: boolean;               // persisted
  showFloatBand: boolean;                    // persisted — groene spelingsband ná niet-kritieke balken
  showBarDates: boolean;                     // persisted — begin- en einddatum naast de Gantt-balken (#868)
  /** Canonieke app-globale balkkleurkeuze; scherm en rapport delen deze selectie. */
  barColorSelection: BarColorSelection;       // persisted
  presentationMode: boolean;                // session — presentatie-modus; niet gepersisteerd
  showMiniMap: boolean;                     // persisted — mini-map naast/onder de Gantt
  // --- Dialogen ---
  showColumnsDialog: boolean;                // session — kolommen-dialoog open
  showFilterDialog: boolean;                 // session — filter-editor open
  showLayoutsDialog: boolean;                // session — layoutdialoog open (nieuw of bewerken)
  showClassicViewControls: boolean;          // persisted — LEGACY: losse Kolommen/Filter/Groeperen/Sorteren-knoppen op Beeld, default uit
  layoutDialogTargetId: string | null;       // session — de layout die bewerkt wordt; null = nieuwe layout
  autoCalcCPM: boolean;                      // persisted — runCPM automatisch bij scheduleStale i.p.v. handmatig (F5)
  autoSaveByDefault: boolean;
  autoFitColumns: boolean;                   // persisted — taakrasterkolommen passen zich zelf aan de inhoud aan (behalve met de hand versleepte)
  constructionMode: boolean;                 // persisted — bouwmodus (AAN=bouwgericht, default); UIT=bouw-agnostisch

  dateNotation: DateNotation;                // persisted — weergavenotatie voor datums; opslag blijft ISO
  timeNotation: TimeNotation;                // persisted — weergave/invoer van kloktijden (24 of 12 uur); opslag blijft ISO
  dateMarkers: DateMarkerMode;
  // --- Duurinstellingen; ontbrekende sleutel ⇒ default (geen reset) ---
  /** persisted (`ops-showTaskTypes`) — toon de werkregel (taaktype) en het
   *  resterende werk per toewijzing in paneel, dialoog en raster. Default UIT; een document dat al
   *  taaktypedata draagt ontsluit de weergave voor zichzelf (`taskTypesVisible`, DOCUMENT_FIELDS). */
  showTaskTypes: boolean;
  allowMixedDayHour: boolean;                // persisted — Gemengde dag/uur-planning toestaan (default AAN); UI-poort
  durationDisplay: DurationDisplay;          // persisted — Duurweergave (default 'auto')
  barSplitMode: BarSplitMode;                // persisted — Taakbalken bij onderbrekingen (default 'selection')
  dissolveSummaryMode: DissolveSummaryMode;  // persisted — Dissolve bij een samenvattingstaak (default 'branch')
  // «Alleen werkbare dagen tonen» — comprimeert de Gantt/Histogram-tijd-as (weekenden+feestdagen
  // weggelaten). Globaal (geen ViewState).
  compressNonWorkdays: boolean;               // persisted — default UIT

  /** session — teller voor de "structuur vergrendeld"-melding: elke geweigerde
   *  structuurpoging hoogt hem op, zodat de melding ook opnieuw verschijnt als hij al zichtbaar
   *  was. 0 = niets te tonen. */
  structureLockedNotice: number;
  /** session — de waarde van `structureLockedNotice` op het moment dat de weigeringen voor het
   *  laatst zijn gewist (documentwissel, undo, redo — `clearRefusals` in uiSlice, eigenaarsbesluit
   *  2026-10-19 5b). Gelijk aan `structureLockedNotice` ⇒ de strook gaat weg; een nieuwere
   *  weigering hoogt de teller op en blijft dus staan. */
  structureLockedClearedAt: number;
  // --- Sneltoetsen ---
  /** session — sneltoetsen-overzichtsdialoog (Ctrl/Cmd+/, `ShortcutsDialog`) open. */
  showShortcutsDialog: boolean;
  /** session — ingebouwde benchmark-tool open. Draait geïsoleerd op gegenereerde
   *  data; raakt het open project/de store niet aan. */
  showBenchmarkDialog: boolean;
  /** session — statistieken-dialoog (downloads per OS/release van de stats-branch) open; knop
   *  op Instellingen → Toepassing, naast Benchmark. Leest alleen, raakt de store niet aan. */
  showStatsDialog: boolean;
  /** session — pop-up "Je instellingen konden niet worden geladen" (#818): de host antwoordde niet binnen
   *  5 s of wees de lezing af. Gaat dicht met OK, of vanzelf als de instellingen alsnog binnenkomen
   *  (`useSiteHostPreferences`). */
  showSettingsDelayDialog: boolean;
  /** session — de lopende toestemmingsvraag bij het installeren van een extensie, of
   *  `null` als er geen vraag openstaat. Bevat de gegevens die de dialoog toont; het ANTWOORD gaat
   *  niet via de store maar via de resolver in `extensions/consent.ts` — een promise-resolver hoort
   *  niet in state thuis. Bewust `unknown` getypeerd: `slices/types.ts` is een bladmodule voor de
   *  hele state-laag en mag niet van `@/extensions` afhangen (verify:cycles). De dialoog cast naar
   *  `ExtensionConsentRequest`. */
  pendingExtensionConsent: unknown | null;
  pendingActualStartQuestion: ActualStartQuestionRequest | null;
  /** session — de openstaande vraag "Taak wordt een samenvattingstaak" (`PhaseAssignmentDialog`), of `null`.
   *  Draagt alleen de VRAAG; de handeling die op het antwoord wacht staat in de taakslice
   *  (`answerPhaseAssignmentQuestion`), niet in state. Modaal: telt mee in `hasBlockingDialogOpen`. */
  pendingPhaseAssignmentQuestion: PhaseAssignmentQuestion | null;
  /** session — de openstaande vraag "Openen van de site" (issue #309), of `null`. Draagt alleen de
   *  VRAAG; het antwoord gaat via de resolver in `state/siteDialogBridge.ts` (zoals bij
   *  `pendingExtensionConsent`). Modaal: telt mee in `hasBlockingDialogOpen`. */
  pendingSiteOpen: SiteOpenRequest | null;
  pendingCsvColumns: import('../csvColumnQuestion').CsvColumnQuestion | null;
  pendingIfcxPlannings: import('../ifcxPlanningQuestion').IfcxPlanningQuestion | null;
  /** session — de openstaande vraag "Opslaan op de site", of `null`. Zelfde opzet als
   *  `pendingSiteOpen`. */
  pendingSiteSave: SiteSaveRequest | null;
  /** session — de openstaande schemavraag bij opslaan (issue #292, `services/ifc/ifcSchemaQuestion.ts`),
   *  of `null`. Draagt alleen de VRAAG; het antwoord gaat via de resolver in
   *  `state/ifcSchemaQuestionBridge.ts`. Modaal: telt mee in `hasBlockingDialogOpen`. */
  pendingIfcSchemaQuestion: IfcSchemaQuestion | null;
  /** session — de openstaande vraag "alleen de planning" met haar reden (`services/ifc/planOnlyQuestion.ts`), of `null`.
   *  Het antwoord gaat via `state/planOnlyQuestionBridge.ts`. Een wachtende modale vraag: bevriest sneltoetsen. */
  pendingPlanOnlyQuestion: PlanOnlyReason | null;
  pendingVariantDownload: string | null;
  pendingForeignChangesQuestion: ForeignChangesQuestion | null;
  foreignChangesQuestion: boolean;
  /** session — de uitleg na het openen van een ander formaat dan IFC (`FormatNoticeDialog`), of
   *  `null`. Alleen de open-routes van de gebruiker zetten hem (`fileSlice`, `formatNoticeToShow`).
   *  Bewust NIET blokkerend in `hasBlockingDialogOpen`: het project staat er al achter, de uitleg
   *  hangt aan geen document en een MCP-sessie hoeft er niet op te wachten. Sneltoetsen blokkeert hij
   *  wel, via de dialoogstapel (`isShortcutBlockedByDialog`). */
  pendingFormatNotice: FormatNoticeKind | null;
  /** persisted (`ops-formatNoticeHidden`) — formaten waarvoor de gebruiker die uitleg uitzette
   *  ("Niet meer tonen"); Instellingen zet hem per formaat weer aan. Default leeg: alles tonen. */
  formatNoticeHidden: FormatNoticeKind[];
  // --- Bedrijfsbibliotheken: Backstage-sectie Bibliotheek-dialogen ---
  /** session — pool-importdialoog open (met demping-waarschuwing). */
  showPoolImportDialog: boolean;
  /** session — het bedrijf waarvoor de pool-importdialoog geopend is (het GEOPENDE bedrijf
   *  in Backstage, niet altijd `defaultCompanyId`). `null` als er geen expliciete opener was; de
   *  dialoog clamp't zelf naar `defaultCompanyId`/eerste bedrijf. Reset naar `null` bij sluiten. */
  poolImportCompanyId: string | null;
  /** session — het gedeelde koppel-/afwijkingenscherm open. Data wordt live uit de store afgeleid
   *  (computeRecognition + classify*), dus er is geen transient payload nodig. */
  showLibraryLinkDialog: boolean;
  /** session — de voortgangsimportdialoog (bestand kiezen → evt. datumvolgorde-
   *  vraag → verplichte preview met handmatige koppelkiezer → bevestigen). Documentgebonden: staat in
   *  `hasBlockingDialogOpen`/`BLOCKING_UI_FLAGS` zodat een documentwissel onmogelijk is zolang hij open
   *  staat, en in `resetDocumentScopedUI` als vangnet dat in de praktijk nooit mag afgaan. */
  showProgressImportDialog: boolean;
  showWeeklyDialog: boolean;
  /** session — aantal items dat de meest recente stille verversing heeft bijgewerkt, of `null`
   *  zonder openstaand signaal (het verversingssignaal in de UI). */
  libraryRefreshNotice: number | null;
  /** session — Resources-tabweergave: 'company' (bedrijfspool), 'project' (wat dit project bevat)
   *  of 'occupancy' (bezetting van de bibliotheek over álle open documenten — leesvenster).
   *  Default afgeleid: bij inhoud in de pool 'company', anders 'project'. */
  resourcesView: 'company' | 'project' | 'occupancy';
  /** session — eenmalig verzoek om in het resource-paneel een CONCEPT-rij te openen,
   *  i.p.v. meteen een naamloze resource te persisteren. Gezet door de lintknop "Nieuwe resource",
   *  geconsumeerd (en direct weer op false gezet) door `ResourcePanel`, dat er zijn lokale
   *  `pendingNew`-draft mee opent — zo doorloopt de lintknop exact dezelfde gesaneerde route als de
   *  "+ Nieuwe resource"-knop in het paneel zelf (geen undo-stap, geen leeg item bij niets typen).
   *  App-globale UI-state, GEEN documentdata — hoort dus niet in `DOCUMENT_FIELDS`. */
  pendingNewResource: boolean;
  // --- First-startup (welkomstdialoog + rondleiding) ---
  /** session — welkomstdialoog (2 stappen: voorkeuren + rondleiding-aanbod) open. Ephemeral:
   *  `useSettingsBootstrap` opent hem na de herstelafhandeling als `loadWelcomeSeen()` false geeft
   *  en de host hem niet overslaat. De handmatige ingangen starten alleen de rondleiding,
   *  niet dit welkomstvenster. */
  showWelcomeDialog: boolean;
  /** session — rondleiding-overlay (TourOverlay) open. */
  showTourOverlay: boolean;
  /** session — huidige stapindex (0-based) van de rondleiding. */
  tourStepIndex: number;
  /** session — snapshot van de gebruikersstand vóór tour-start (zie `TourUiSnapshot`). `null`
   *  wanneer er geen tour loopt; overleeft een presentatiemodus-unmount/remount van
   *  `TourOverlay` (dit staat in de store, niet in component-state) — zie TourOverlay.tsx. */
  tourSnapshot: TourUiSnapshot | null;
  /** session — de welkomstdialoog komt nog: `ops-welcomeSeen` ontbrak bij het opstarten en de
   *  opstartcheck (die op de recovery-flow wacht) heeft hem nog niet getoond. Gezet door
   *  `useSettingsBootstrap`, gewist zodra de welkomstcheck klaar is. Laat "Update beschikbaar"
   *  wachten tot de hele eerste-startervaring voorbij is (`isOnboardingActive`, `state/onboarding.ts`). */
  welcomePending: boolean;
  /** session — de tutorialvraag (`TutorialOfferDialog`) staat open: gezet door een VOLTOOIDE
   *  rondleiding zolang `tutorialOfferAnswered` onwaar is (zie `tourFinishPatch`). */
  showTutorialOffer: boolean;
  /** persisted (`ops-tutorialOfferAnswered`) — de tutorialvraag is beantwoord (Ja, Nee of
   *  weggeklikt) en komt nooit meer terug, ook niet na een volgende voltooide rondleiding. */
  tutorialOfferAnswered: boolean;
  // --- MCP-bridge / AI-modus. App-globaal (niet per document): de bridge
  //     bedient de héle app, niet één tabblad. Gevoed door `src/services/mcp/server.ts`. ---
  /** persisted — AI-modus: AAN ⇒ het AI-ribbontabblad verschijnt (conditioneel, net als de
   *  debug-terminal-vlag een paneel toont); UIT ⇒ tabblad weg + bridge geforceerd gestopt. De
   *  bron is de `ops-aiMode`-setting; dit is de opstart-gehydrateerde spiegel voor de reactieve UI. */
  aiMode: boolean;
  /** persisted — automatisch starten: bij het opstarten van de app de bridge meteen live zetten,
   *  zodat een AI-client kan koppelen zonder dat de gebruiker eerst het AI-tabblad opent. Alleen
   *  van kracht wanneer `aiMode` aanstaat én in de Tauri-schil (de bridge is desktop-only). Default
   *  UIT: de bridge opent een luisterende poort, dus dat blijft een bewuste keuze. */
  aiAutostart: boolean;
  /** session — status van de MCP-bridge-server, gevoed door de `mcp://status`-events + de
   *  poort-bezet-fout van `mcp_bridge_start`. Default off op de default-poort. */
  aiServerStatus: McpServerStatus;
  /** session — pauzeknop: bridge blijft live, maar muterende tools krijgen een nette
   *  "gepauzeerd"-weigering (leestools mogen door). Vlag stroomt via de ctx naar de tool-laag. */
  aiPaused: boolean;
  /** session — alleen-lezen-schakelaar: muterende tools geweigerd zolang actief. */
  aiReadOnly: boolean;
  /** session — AI-activiteitenpaneel zichtbaar in de rechter-rail (patroon debugTerminalOpen).
   *  Wordt geforceerd dicht gezet als AI-modus uitgaat. */
  aiActivityOpen: boolean;
  /** session — gebruikerszichtbare meldingen: gecentraliseerde toast-stapel, gevoed
   *  vanuit fileAccess/recovery/scheduler/IFC en gerenderd door `NotificationHost`. App-globaal
   *  (niet per document): `UIState` wordt als geheel niet geswapt — `collapsedTaskIds` is de énige
   *  uitzondering die per document meegaat, dus `documentContract.ts` blijft ongemoeid. */
  notifications: AppNotification[];
  /** session — eenmalig verzoek om Backstage → Help te openen op een SPECIFIEK artikel ("lees
   *  meer"-link vanuit een melding of het eigenschappenpaneel). Gezet door
   *  `openHelpArticle`, geconsumeerd (en direct weer op `null` gezet) door `HelpPanel` — zelfde
   *  eenmalig-verzoek-patroon als `pendingNewResource` hierboven. App-globale UI-state, geen
   *  documentdata. */
  pendingHelpArticleId: string | null;
  /** session — eenmalig verzoek om Backstage → Extensies op een bepaald tabblad te openen (Help →
   *  Tutorials → "Tutorials installeren" wil naar Bladeren). Geconsumeerd (en direct weer op `null`
   *  gezet) door `ExtensionManagerPanel` — zelfde eenmalig-verzoek-patroon als
   *  `pendingHelpArticleId`. */
  pendingExtensionsTab: 'browse' | null;
  /** session — eenmalig verzoek om in Backstage → Help een sectie van de inhoudsopgave in beeld te
   *  brengen (de tutorialvraag valt terug op Help › Tutorials). Blijft staan tijdens laden;
   *  `HelpPanel` consumeert na de eerste artikellayout (ook bij een laadfout). Een andere
   *  artikelkeuze of wegnavigeren uit Help annuleert het verzoek. */
  pendingHelpSection: 'tutorials' | null;
}

// Path tracing (MSP "Task Path" / P6 "Trace Logic"): welke kant van het netwerk
// rond de geselecteerde taak gemarkeerd wordt in de Gantt.
export type TraceMode = 'off' | 'predecessors' | 'successors' | 'both';
