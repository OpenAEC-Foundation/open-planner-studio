import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useTaskTypeSort } from '@/i18n/taskTypes';
import { setNoneLabelValue, setResourceTypeLabelsValue, setTaskTypeSort } from '@/utils/noneLabel';
import { useResolvedUITheme, useSystemColorSchemeSync } from '@/hooks/useResolvedUITheme';
import { applyThemeAttributes } from '@/utils/theme';
import { appLog } from '@/services/debug/appLog';
import { installConsentDialogAsker } from '@/extensions/consentBridge';
import {
  installCsvColumnAsker, installIfcxPlanningAsker, installDependentAnchorAsker, installForeignChangesAsker, installIfcSchemaAsker, installPlanOnlyAsker, installSiteDialogAskers, installVariantDownloadAsker,
} from '@/state/pendingQuestion';
import { endWindowDragsForDocumentSwitch } from '@/hooks/listenWindowDrag';
import { getGuideView, subscribeGuideView } from '@/extensions/guideRuntime';
import { EXTENSIONS_ENABLED, FEEDBACK_AVAILABLE, UPDATES_AVAILABLE } from '@/utils/buildFlags';
import { isTauri } from '@/utils/platform';
import { TitleBar } from '@/components/layout/TitleBar/TitleBar';
import '@/components/layout/TitleBar/TitleBar.css';
import { Ribbon } from '@/components/layout/Ribbon/Ribbon';
import { StatusBar } from '@/components/layout/StatusBar/StatusBar';
import { TooltipHost } from '@/components/common/Tooltip';
import { GanttWorkspace } from '@/components/canvas/GanttWorkspace';
import { FullTaskGrid } from '@/components/task-grid/FullTaskGrid';
import { ResourcePanel } from '@/components/panels/ResourcePanel';
import { PresentationHint } from '@/components/layout/PresentationHint';
import { RightRail } from '@/components/layout/RightRail/RightRail';
import { DocumentTabBar } from '@/components/layout/DocumentChrome/DocumentTabBar';
import { ProjectRail } from '@/components/layout/DocumentChrome/ProjectRail';
import { NewOrOpenProjectDialog } from '@/components/dialogs/NewOrOpenProjectDialog';
import { ProjectOverview } from '@/components/layout/DocumentChrome/ProjectOverview';
import { CloseDocumentDialog } from '@/components/layout/DocumentChrome/CloseDocumentDialog';
import { SavingBeforeCloseNotice } from '@/components/layout/DocumentChrome/SavingBeforeCloseNotice';
import { useMacOSMenu } from '@/hooks/useMacOSMenu';
import { useKeyboardShortcuts } from '@/hooks/keyboard/useKeyboardShortcuts';
import { isGlobalShortcutFrozen } from '@/hooks/keyboard/shortcutRegistry';
import { useSettingsBootstrap } from '@/hooks/useSettingsBootstrap';
import { useDemoStartExample } from '@/hooks/useDemoStartExample';
import { useSiteInitialFile } from '@/hooks/useSiteInitialFile';
import { useLaunchFiles } from '@/hooks/useLaunchFiles';
import { useAgentLink } from '@/hooks/useAgentLink';
import { useCommandLineOffer } from '@/hooks/useCommandLineOffer';
import { useAutoCalcCPM } from '@/hooks/useAutoCalcCPM';
import { useExternalSourceCheck } from '@/hooks/useExternalSourceCheck';
import { useDependentProjectsAutoSearch } from '@/hooks/useDependentProjectsAutoSearch';
import { useExternalSourceWatch } from '@/hooks/useExternalSourceWatch';
import { useExitRecordedDates } from '@/hooks/useExitRecordedDates';
import { useAutoSave } from '@/hooks/useAutoSave';
import { useAppCloseGuard } from '@/hooks/useAppCloseGuard';
import { useRecoveryRestore } from '@/hooks/useRecoveryRestore';
import { useUpdateCheck } from '@/hooks/useUpdateCheck';
import { useAiAutostart } from '@/hooks/useAiAutostart';
import { useMcpDiscovery } from '@/hooks/useMcpDiscovery';
import { useFullscreenSync } from '@/hooks/useFullscreenSync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useAppStore } from '@/state/appStore';
import { UI_FONT_STACKS } from '@/utils/uiFont';
import { fontsSettled, revealAppWindow } from '@/startup/appWindow';
import { whenIdle } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { Backstage, preloadBackstageSections } from '@/components/backstage/Backstage';
import { StructureLockedNotice } from '@/components/layout/StructureLockedNotice';
import { DependencyModeNotice } from '@/components/layout/DependencyModeNotice';
import { SplitModeNotice } from '@/components/layout/SplitModeNotice';
import { isGanttWorkspaceVisible } from '@/state/ganttVisibility';
import { isOnboardingActive } from '@/state/onboarding';
import { RecordedDatesNotice } from '@/components/layout/RecordedDatesNotice';
import { ExternalSourceNotice } from '@/components/layout/ExternalSourceNotice';
import { ChangedOnDiskNotice } from '@/components/layout/ChangedOnDiskNotice';
import { RecoverySessionStatus } from '@/components/layout/RecoverySessionStatus';
import { NotificationHost } from '@/components/layout/NotificationHost';
import { FileDropOverlay } from '@/components/layout/FileDropOverlay';
import { DOCUMENT_TABPANEL_ID, documentTabId } from '@/components/layout/DocumentChrome/documentTabNavigation';
import { useLoadedComponent } from '@/hooks/useLoadedComponent';

// Code-splitting: componenten die pas achter een `ui.show*`-vlag, een ribbontab of een
// overlay renderen worden lazy geladen, zodat hun code niet in de eager first-load-bundel zit maar
// pas wordt opgehaald bij openen. De altijd-gemounte chrome (TitleBar/Ribbon/StatusBar/GanttWorkspace/
// TaskPropertiesPanel/FullTaskGrid/Resource-/Relations-panelen/DocumentChrome) blijft eager. Named
// exports ⇒ .then(m => ({ default: m.X })).
// Elke lazy-render zit in een <Suspense fallback={null}> — een dialoog/overlay die 1 frame later
// verschijnt is prima.
const loadWelcomeDialog = () => import('@/components/dialogs/WelcomeDialog').then(m => m.WelcomeDialog);
const loadRecoveryDialog = () => import('@/components/dialogs/RecoveryDialog').then(m => m.RecoveryDialog);
const IFCPanel = lazy(() => import('@/components/panels/IFCPanel').then(m => ({ default: m.IFCPanel })));
const ReportWorkspace = lazy(() => import('@/components/panels/ReportWorkspace').then(m => ({ default: m.ReportWorkspace })));
const TaskDialog = lazy(() => import('@/components/dialogs/TaskDialog').then(m => ({ default: m.TaskDialog })));
const ProjectInfoDialog = lazy(() => import('@/components/dialogs/ProjectInfoDialog').then(m => ({ default: m.ProjectInfoDialog })));
const SettingsDialog = lazy(() => import('@/components/dialogs/SettingsDialog').then(m => ({ default: m.SettingsDialog })));
const CalendarDialog = lazy(() => import('@/components/dialogs/CalendarDialog').then(m => ({ default: m.CalendarDialog })));
const StructureDialog = lazy(() => import('@/components/dialogs/StructureDialog').then(m => ({ default: m.StructureDialog })));
const UpdateDialog = lazy(() => import('@/components/dialogs/UpdateDialog').then(m => ({ default: m.UpdateDialog })));
const JustUpdatedDialog = lazy(() => import('@/components/dialogs/JustUpdatedDialog').then(m => ({ default: m.JustUpdatedDialog })));
// Platformbouw (#311): de extensiedialogen bestaan daar niet. De voorwaarde staat hier (en niet alleen
// bij het renderen) zodat de bundelaar ook de dynamische import en de catalogusfuncties weglaat.
const ExtensionConsentDialog = EXTENSIONS_ENABLED
  ? lazy(() => import('@/components/dialogs/ExtensionConsentDialog').then(m => ({ default: m.ExtensionConsentDialog })))
  : () => null;
const ActualStartDialog = lazy(() => import('@/components/dialogs/ActualStartDialog').then(m => ({ default: m.ActualStartDialog })));
const PhaseAssignmentDialog = lazy(() => import('@/components/dialogs/PhaseAssignmentDialog').then(m => ({ default: m.PhaseAssignmentDialog })));
const CsvColumnsDialog = lazy(() => import('@/components/dialogs/CsvColumnsDialog').then(m => ({ default: m.CsvColumnsDialog })));
const IfcxPlanningsDialog = lazy(() => import('@/components/dialogs/IfcxPlanningsDialog').then(m => ({ default: m.IfcxPlanningsDialog })));
const SiteOpenDialog = lazy(() => import('@/components/dialogs/SiteOpenDialog').then(m => ({ default: m.SiteOpenDialog })));
const FormatNoticeDialog = lazy(() => import('@/components/dialogs/FormatNoticeDialog').then(m => ({ default: m.FormatNoticeDialog })));
const SiteSaveDialog = lazy(() => import('@/components/dialogs/SiteSaveDialog').then(m => ({ default: m.SiteSaveDialog })));
const DependentAnchorWarningDialog = lazy(() => import('@/components/dialogs/DependentAnchorWarningDialog').then(m => ({ default: m.DependentAnchorWarningDialog })));
const VariantDownloadDialog = lazy(() => import('@/components/dialogs/VariantDownloadDialog').then(m => ({ default: m.VariantDownloadDialog })));
const PlanOnlyQuestionDialog = lazy(() => import('@/components/dialogs/PlanOnlyQuestionDialog').then(m => ({ default: m.PlanOnlyQuestionDialog })));
const ForeignChangesQuestionDialog = lazy(() => import('@/components/dialogs/ForeignChangesQuestionDialog').then(m => ({ default: m.ForeignChangesQuestionDialog })));
const IfcSchemaQuestionDialog = lazy(() => import('@/components/dialogs/IfcSchemaQuestionDialog').then(m => ({ default: m.IfcSchemaQuestionDialog })));
const FeedbackDialog = lazy(() => import('@/components/dialogs/FeedbackDialog').then(m => ({ default: m.FeedbackDialog })));
const LevelingDialog = lazy(() => import('@/components/dialogs/LevelingDialog').then(m => ({ default: m.LevelingDialog })));
const BaselineDialog = lazy(() => import('@/components/dialogs/BaselineDialog').then(m => ({ default: m.BaselineDialog })));
const SiteRecordsDialog = lazy(() => import('@/components/dialogs/SiteRecordsDialog').then(m => ({ default: m.SiteRecordsDialog })));
const MoveProjectDialog = lazy(() => import('@/components/dialogs/MoveProjectDialog').then(m => ({ default: m.MoveProjectDialog })));
const ExternalSourceReviewDialog = lazy(() => import('@/components/dialogs/ExternalSourceReviewDialog').then(m => ({ default: m.ExternalSourceReviewDialog })));
const ColumnsDialog = lazy(() => import('@/components/dialogs/ColumnsDialog').then(m => ({ default: m.ColumnsDialog })));
const FilterDialog = lazy(() => import('@/components/dialogs/FilterDialog').then(m => ({ default: m.FilterDialog })));
const LayoutsDialog = lazy(() => import('@/components/dialogs/LayoutsDialog').then(m => ({ default: m.LayoutsDialog })));
const ShortcutsDialog = lazy(() => import('@/components/dialogs/ShortcutsDialog').then(m => ({ default: m.ShortcutsDialog })));
const BenchmarkDialog = lazy(() => import('@/components/dialogs/BenchmarkDialog').then(m => ({ default: m.BenchmarkDialog })));
const StatsDialog = lazy(() => import('@/components/dialogs/StatsDialog').then(m => ({ default: m.StatsDialog })));
const SettingsDelayDialog = lazy(() => import('@/components/dialogs/SettingsDelayDialog').then(m => ({ default: m.SettingsDelayDialog })));
const PoolImportDialog = lazy(() => import('@/components/dialogs/PoolImportDialog').then(m => ({ default: m.PoolImportDialog })));
const WeeklyDialog = lazy(() => import('@/components/dialogs/WeeklyDialog').then(m => ({ default: m.WeeklyDialog })));
const ProgressImportDialog = lazy(() => import('@/components/dialogs/ProgressImportDialog').then(m => ({ default: m.ProgressImportDialog })));
const LibraryLinkDialog = lazy(() => import('@/components/dialogs/LibraryLinkDialog').then(m => ({ default: m.LibraryLinkDialog })));
const TourOverlay = lazy(() => import('@/components/tour/TourOverlay').then(m => ({ default: m.TourOverlay })));
const TutorialOfferDialog = EXTENSIONS_ENABLED
  ? lazy(() => import('@/components/dialogs/TutorialOfferDialog').then(m => ({ default: m.TutorialOfferDialog })))
  : () => null;
const GuidePanel = lazy(() => import('@/components/guide/GuidePanel').then(m => ({ default: m.GuidePanel })));

/** Loopt er een begeleiding van een extensie (`api.help.startGuide`)? Module-state, geen store-vlag:
 *  zie `extensions/guideRuntime.ts`. */
const guideActiveSnapshot = () => getGuideView() !== null;

function AppContent() {
  useKeyboardShortcuts();
  useMacOSMenu();
  const { t } = useTranslation('common');

  const activeTab = useAppStore(s => s.ui.activeRibbonTab);
  const questionPending = useAppStore(s => isGlobalShortcutFrozen(s.ui));
  // De laatste fase van afsluiten (#804 stap 3, fixronde 2): de hele app is inert, ook een dialoog die al openstond en
  // het werkvlak. Alles blijft gemount; breekt het afsluiten af, dan staat alles er weer met zijn invoer.
  const appClosing = useAppStore(s => s.ui.appClosing);
  useLayoutEffect(() => {
    if (!appClosing) return;
    const body = document.body;
    const wasInert = body.inert;
    body.inert = true;
    return () => { body.inert = wasInert; };
  }, [appClosing]);
  const showProjectInfoDialog = useAppStore(s => s.ui.showProjectInfoDialog);
  const showNewProjectDialog = useAppStore(s => s.ui.showNewProjectDialog);
  const showNewOrOpenProjectDialog = useAppStore(s => s.ui.showNewOrOpenProjectDialog);
  const showSettingsDialog = useAppStore(s => s.ui.showSettingsDialog);
  const showCalendarDialog = useAppStore(s => s.ui.showCalendarDialog);
  const showStructureDialog = useAppStore(s => s.ui.showStructureDialog);
  const showFeedbackDialog = useAppStore(s => s.ui.showFeedbackDialog);
  const showPropertiesPanel = useAppStore(s => s.ui.showPropertiesPanel);
  const showWarningsPanel = useAppStore(s => s.ui.showWarningsPanel);
  const showScheduleShiftPanel = useAppStore(s => s.ui.showScheduleShiftPanel);
  const showResourcePanel = useAppStore(s => s.ui.showResourcePanel);
  const resourcePanelDocked = useAppStore(s => s.ui.resourcePanelDocked);
  const showLevelingDialog = useAppStore(s => s.ui.showLevelingDialog);
  const showBaselineDialog = useAppStore(s => s.ui.showBaselineDialog);
  const showMoveProjectDialog = useAppStore(s => s.ui.showMoveProjectDialog);
  const showSiteRecordsDialog = useAppStore(s => s.ui.showSiteRecordsDialog);
  const externalSourceReview = useAppStore(s => s.ui.externalSourceReview);
  const pendingVariantDownload = useAppStore(s => s.ui.pendingVariantDownload);
  const pendingDependentAnchorWarning = useAppStore(s => s.ui.pendingDependentAnchorWarning !== null);
  const showCsvColumns = useAppStore(s => s.ui.pendingCsvColumns !== null);
  const showIfcxPlannings = useAppStore(s => s.ui.pendingIfcxPlannings !== null);
  const showWeeklyDialog = useAppStore(s => s.ui.showWeeklyDialog);
  const showProgressImportDialog = useAppStore(s => s.ui.showProgressImportDialog);
  const showColumnsDialog = useAppStore(s => s.ui.showColumnsDialog);
  const showFilterDialog = useAppStore(s => s.ui.showFilterDialog);
  const showLayoutsDialog = useAppStore(s => s.ui.showLayoutsDialog);
  const showShortcutsDialog = useAppStore(s => s.ui.showShortcutsDialog);
  const showBenchmarkDialog = useAppStore(s => s.ui.showBenchmarkDialog);
  const showStatsDialog = useAppStore(s => s.ui.showStatsDialog);
  const showSettingsDelayDialog = useAppStore(s => s.ui.showSettingsDelayDialog);
  const pendingFormatNotice = useAppStore(s => s.ui.pendingFormatNotice);
  const showWelcomeDialog = useAppStore(s => s.ui.showWelcomeDialog);
  const showTourOverlay = useAppStore(s => s.ui.showTourOverlay);
  const showTutorialOffer = useAppStore(s => s.ui.showTutorialOffer);
  // Welkomst (ook nog op komst), rondleiding of tutorialvraag: dezelfde regel als "Update beschikbaar".
  const onboardingActive = useAppStore(s => isOnboardingActive(s.ui));
  const justUpdated = useAppStore(s => s.ui.justUpdated);
  const showUpdateDialog = useAppStore(s => s.ui.showUpdateDialog);
  const presentationMode = useAppStore(s => s.ui.presentationMode);
  // Voorkeur + systeemstand → het thema dat écht getekend wordt (zie `useResolvedUITheme`).
  const resolvedTheme = useResolvedUITheme();
  const uiFontFamily = useAppStore(s => s.ui.uiFontFamily);
  const uiFontScale = useAppStore(s => s.ui.uiFontScale);
  const documentChromeStyle = useAppStore(s => s.ui.documentChromeStyle);
  const activeDocumentId = useAppStore(s => s.activeDocumentId);
  const guideActive = useSyncExternalStore(subscribeGuideView, guideActiveSnapshot);


  useEffect(() => {
    void fontsSettled().then(() => revealAppWindow('gereed'));
  }, []);

  // Recovery-restore bij opstarten (Tauri én web): detectie + RecoveryDialog-callbacks; levert ook
  // de auto-save-poort (`autoSaveEnabled`) en het reactieve "flow afgehandeld"-signaal.
  const { recovery, recoveryResolved, autoSaveEnabled } = useRecoveryRestore();
  // De ?-knop van het herstelvenster verbergt het venster alleen zolang Backstage → Help openstaat;
  // daarbuiten (terug, andere Backstage-sectie) staat het er weer. Er wordt niets gekozen: het
  // herstel blijft openstaan en de auto-save blijft uit tot de gebruiker herstelt, weggooit of uitstelt.
  const [recoveryInHelp, setRecoveryInHelp] = useState(false);
  const helpOpen = useAppStore(s => s.ui.activeRibbonTab === 'file' && s.ui.backstageSection === 'help');

  // Settings-bootstrap: hydrateert ~20 instellingen + extensies bij mount, en toont de
  // welkomstdialoog zodra de recovery-flow is afgehandeld.
  useSettingsBootstrap(recoveryResolved, recovery);
  const welcomePending = useAppStore(s => s.ui.welcomePending);
  const startupAnswered = recoveryResolved && recovery === null && !showWelcomeDialog && !welcomePending;
  const WelcomeDialog = useLoadedComponent(showWelcomeDialog || welcomePending, loadWelcomeDialog,
    () => useAppStore.getState().setUI({ welcomePending: false, showWelcomeDialog: false }));
  const RecoveryDialog = useLoadedComponent(recovery !== null, loadRecoveryDialog, () => recovery?.onClose());
  // Demo-start (issue #276): de live browserbouw opent met een voorbeeldplanning; zie de hook.
  const demoSettled = useDemoStartExample(recoveryResolved, recovery);
  const backstagePreloaded = useRef(false);
  useEffect(() => {
    if (!startupAnswered || !demoSettled || backstagePreloaded.current) return;
    backstagePreloaded.current = true;
    void fontsSettled().then(() => whenIdle(() => void preloadBackstageSections()));
  }, [startupAnswered, demoSettled]);

  // Toestemmingsvraag bij extensie-installatie bedraden. MOET eager en vroeg: de
  // faalstand van `askExtensionConsent` is WEIGEREN, dus zonder deze registratie zou een installatie
  // stilzwijgend afketsen. De dialoog zelf blijft lazy; alleen de bedrading is eager.
  // Platformbouw (#311): geen extensies; de faalstand (weigeren) blijft dan staan.
  useEffect(() => { if (EXTENSIONS_ENABLED) installConsentDialogAsker(); }, []);

  // Opslag via de site (issue #309): de vragen "Openen van de site" / "Opslaan op de site" aan hun
  // dialogen koppelen. Zonder deze registratie valt de vraag terug op "van/op deze pc" (veilig).
  useEffect(() => { installSiteDialogAskers(); installCsvColumnAsker(); installIfcxPlanningAsker(); }, []);
  // De schemavraag bij opslaan (issue #292): zonder deze registratie houdt opslaan stil het schema van
  // het bestand (de veilige terugval), maar dan krijgt de gebruiker de keuze niet.
  useEffect(() => { installIfcSchemaAsker(); installPlanOnlyAsker(); installForeignChangesAsker(); installVariantDownloadAsker(); }, []);
  // Een lopend sleepgebaar hoort bij zijn document (review #1004, ronde 12): een documentwissel
  // beëindigt het, synchroon binnen de wissel.
  useEffect(() => useAppStore.subscribe((state, previous) => {
    if (state.activeDocumentId !== previous.activeDocumentId) endWindowDragsForDocumentSwitch();
  }), []);
  // De waarschuwing vóór opslaan over te krappe ankers van afhankelijke projecten (stap 1.11). Zonder
  // deze registratie slaat de app zonder vraag op.
  useEffect(() => { installDependentAnchorAsker(); }, []);
  // Bestand van de host bij de start: na de herstelkeuze, alleen in een leeg document. Zonder site
  // gebeurt er niets.
  useSiteInitialFile(recoveryResolved, recovery);
  // Desktop: een bestand dat bij het starten is meegegeven, of door een tweede start (issue #1091). Ook pas
  // na de herstelkeuze; tot dan houdt Rust de paden vast.
  useLaunchFiles(recoveryResolved, recovery);
  useAgentLink(recoveryResolved, recovery);
  useCommandLineOffer(recoveryResolved, recovery);
  useEffect(() => {
    if (import.meta.env.DEV && !isTauri() && recoveryResolved && recovery === null) {
      void import('@/utils/devOpenLink').then(({ openDevLinkOnce }) => openDevLinkOnce());
    }
  }, [recoveryResolved, recovery]);

  // Bedrijfsbibliotheek laden bij opstarten: zet de opgeslagen bibliotheek in de store en
  // hijst `libraryLoaded`, zodat latere mutaties persisteren (vóór dit punt is persist een no-op).
  // Fire-and-forget, maar mét .catch: een rejectende load (bv. IndexedDB stuk) mag nooit een
  // unhandled rejection worden — de fout gaat naar de log-bus.
  useEffect(() => {
    useAppStore.getState().initLibrary().catch((err) => {
      appLog.emit('error', 'library', 'initLibrary faalde', err);
    });
  }, []);

  // Verversingssignaal: discreet, zelf-opruimend na 4s. `libraryRefreshNotice`
  // wordt gezet door de bibliotheek-grensacties en NUL geeft géén melding — de guard hierboven
  // in de effect-body (early return) voorkomt dat elke render een nieuwe timer opzet.
  const libraryRefreshNotice = useAppStore(s => s.ui.libraryRefreshNotice);
  useEffect(() => {
    if (libraryRefreshNotice == null) return;
    const id = setTimeout(() => useAppStore.getState().setUI({ libraryRefreshNotice: null }), 4000);
    return () => clearTimeout(id);
  }, [libraryRefreshNotice]);

  // Automatisch berekenen: runCPM zodra de planning verouderd raakt (als de instelling aanstaat).
  useAutoCalcCPM();
  // Stap 1.5: een nieuwe versie van een bron opmerken bij openen en als het venster weer actief wordt.
  useExternalSourceCheck();
  useDependentProjectsAutoSearch();
  // Stap 1.6: in de desktop-app de map van elk bronbestand bewaken, zodat de balk meteen komt.
  useExternalSourceWatch();

  // "Datums zoals opgeslagen": rekent één keer door zodra de modus via een BEWERKING
  // wordt verlaten — F5 en de strook zelf roepen runCPM al rechtstreeks aan, dit dekt de rest.
  useExitRecordedDates();

  // "(geen)"-bandlabel voor de gedeelde viewRows-pijplijn: de vertaalde
  // string wordt vanuit deze consument doorgegeven — de engine/store blijft i18n-vrij.
  const taskTypeSort = useTaskTypeSort();
  const noneLabel = t('structure.none', { ns: 'task' });
  // Idem voor de bandkoppen bij groeperen op resourcetype — dezelfde sleutels als het
  // resourcepaneel en het rapport Resourcediagram.
  const resourceTypeLabels = useMemo(() => ({
    LABOR: t('resource.type.labor'), CREW: t('resource.type.crew'),
    SUBCONTRACTOR: t('resource.type.subcontractor'), EQUIPMENT: t('resource.type.equipment'),
    MATERIAL: t('resource.type.material'), COST: t('resource.type.cost'),
  }), [t]);
  useEffect(() => {
    setNoneLabelValue(noneLabel);
    setTaskTypeSort(taskTypeSort);
    setResourceTypeLabelsValue(resourceTypeLabels);
    useAppStore.getState().recomputeViewRows();
  }, [noneLabel, resourceTypeLabels, taskTypeSort]);

  // Systeemkleurschema volgen (thema 'Systeem'): één abonnement voor de hele app.
  useSystemColorSchemeSync();

  // Apply theme to document — de VOORKEUR met 'system' al opgelost naar dark/light; er is geen
  // 'system'-blok in globals.css. Zet `data-theme` en `data-oa-theme` samen. Een layout-effect, net
  // als het lettertype hieronder: `theme-prepaint.js` zet het thema al vóór de eerste weergave, en een
  // afwijkende keuze (bv. de dev-link `?theme=`) staat er zo ook vóór het eerste frame.
  useLayoutEffect(() => {
    applyThemeAttributes(document.documentElement, resolvedTheme);
  }, [resolvedTheme]);

  // Lettertype-interface toepassen: de schaal stuurt de rem-basis (html font-size),
  // zodat Tailwind-`text-*`-klassen van meestijgen EN de losse px-font-sizes in de chrome-css
  // (die expliciet `calc(<n>px * var(--ui-font-scale, 1))` gebruiken). De familie overschrijft de
  // CSS-variabelen --font-heading/--font-body, of verwijdert ze bij 'default' zodat de stylesheet-
  // defaults (Space Grotesk / Inter) weer gelden. Eén effect = één render-pas bij wijzigen.
  // De stacks komen uit `@/utils/uiFont` — dezelfde tabel die `GanttCanvas` gebruikt om de
  // Canvas-2D-renderers hun `ctx.font`-familie te geven (een canvas leest geen CSS-variabelen).
  // Een layout-effect (#895): de bewaarde instellingen staan al vóór de eerste render in de store
  // (`main.tsx`), en zo staan schaal en familie er al vóór de eerste weergave, niet een frame later.
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    style.setProperty('--ui-font-scale', String(uiFontScale / 100));
    if (uiFontFamily === 'default') {
      style.removeProperty('--font-heading');
      style.removeProperty('--font-body');
    } else {
      const stack = UI_FONT_STACKS[uiFontFamily];
      style.setProperty('--font-heading', stack);
      style.setProperty('--font-body', stack);
    }
  }, [uiFontFamily, uiFontScale]);

  // Presentation mode: fullscreenchange-listener houdt de ui-flag in sync.
  useFullscreenSync();

  // Venstertitel volgt het actieve document (dirty-markering, projectnaam, bestandsnaam).
  useDocumentTitle();

  // Auto-save (Tauri én web, gethrottled op 10 s — zie useAutoSave voor waarom een throttle en
  // geen debounce): recovery-snapshots per open document,
  // plus de web-only beforeunload-waarschuwing bij niet-opgeslagen wijzigingen.
  useAutoSave(autoSaveEnabled);

  // Desktop: app sluiten vraagt per document met niet-opgeslagen wijzigingen om bevestiging en
  // ruimt bij een schone exit de herstelsnapshots op (Tauri-only).
  useAppCloseGuard(autoSaveEnabled);

  // Stille opstart-update-check (Tauri-only).
  useUpdateCheck();

  // MCP-bridge automatisch starten wanneer AI-modus én autostart aanstaan (Tauri-only; de hook
  // wacht op de asynchrone instellingen-hydratatie en start hoogstens één keer per app-sessie).
  useAiAutostart();

  useMcpDiscovery();

  // Determine if we should show the gantt canvas or a full-panel view.
  // Een GEDOCKT resource-paneel (`resourcePanelDocked`) sluit `showResourcePanel`
  // NIET in — de Gantt (incl. histogramstrook) blijft dan zichtbaar en de compacte
  // resource-lijst dockt in de rechter-rail (zie het dock-blok hieronder) in plaats van de hele
  // werkruimte te vervangen.
  const isFullPanel = !isGanttWorkspaceVisible({ activeRibbonTab: activeTab, showResourcePanel, resourcePanelDocked });
  // De rechterkolom bestaat alleen zolang er minstens één railpaneel aan staat.
  // Zet de gebruiker ze allemaal uit via hun lintknop, dan verdwijnt de kolom — inclusief de
  // ingeklapte strip, want er valt dan niets terug te halen.
  // Het Waarschuwingenpaneel is het derde railpaneel.
  const railHasPanel = showPropertiesPanel || (showResourcePanel && resourcePanelDocked) || showWarningsPanel
    || showScheduleShiftPanel;

  const fileQuestions = (
    <>
      {/* Opslag via de site: renderen alleen bij `ui.pendingSiteOpen` / `ui.pendingSiteSave`. */}
      <SiteOpenDialog />
      <SiteSaveDialog />
      {showCsvColumns && <CsvColumnsDialog />}
      {showIfcxPlannings && <IfcxPlanningsDialog />}
      {/* De schemavraag bij opslaan (issue #292): rendert alleen bij `ui.pendingIfcSchemaQuestion`. */}
      <IfcSchemaQuestionDialog />
      <PlanOnlyQuestionDialog />
      {pendingVariantDownload && <VariantDownloadDialog file={pendingVariantDownload} />}
      <ForeignChangesQuestionDialog />
      {/* Te krappe ankers van afhankelijke projecten vóór opslaan (stap 1.11). */}
      {pendingDependentAnchorWarning && <DependentAnchorWarningDialog />}
    </>
  );

  // Presentation mode: één wrapper-conditie i.p.v. losse `&& !presentationMode`-
  // guards door de hele boom — alle chrome (TitleBar/Ribbon/tabbar/brand-strip/rechterpaneel/
  // StatusBar/Backstage) valt weg; alleen de Gantt-kaart full-bleed (+ mini-map, indien aan) blijft.
  if (presentationMode) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden bg-surface text-text-primary" data-ops-app-root>
        <RecoverySessionStatus />
        <div className="flex-1 flex overflow-hidden">
          <GanttWorkspace />
        </div>
        <PresentationHint />
        <Suspense fallback={null}>{fileQuestions}</Suspense>
        {/* Gebruikersmeldingen — óók in de presentatiemodus: hier is verder geen
            chrome, dus een stille opslaafout mag juist niet onzichtbaar worden. */}
        <NotificationHost />
        {/* Slepen en neerzetten: ook hier, anders opent de browser een gesleept bestand zelf. */}
        <FileDropOverlay />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-surface text-text-primary" data-ops-app-root>
      {/* De Help-pauze heft de modaliteit van de vraag niet op. Scherm achtergrondbediening per
          shellgebied af, inclusief toekomstige knoppen; Help en de vraag staan buiten deze grenzen. */}
      <div className="contents" inert={questionPending} data-ops-background-controls="title">
        <TitleBar />
      </div>

      {/* Ribbon Toolbar */}
      <Ribbon />

      <div className="contents" inert={questionPending} data-ops-background-controls="notices">
        <RecoverySessionStatus />
        {/* Structuur-vergrendeld-melding: verschijnt wanneer in-/uitspringen geweigerd
            wordt omdat er gefilterd/gegroepeerd/gesorteerd wordt. */}
        <StructureLockedNotice />

        {/* Relatiemodus-strook: zichtbaar zolang de Relatie-knop/het contextmenu de
            "plakkende Shift" heeft aangezet — sleep dan in de Gantt van balk naar balk. */}
        <DependencyModeNotice />

        {/* Splits-modus-strook: zichtbaar zolang de knop Taak splitsen aan staat — klik
            dan op een balk waar de onderbreking begint en sleep naar rechts voor de lengte. */}
        <SplitModeNotice />

        {/* "Datums zoals opgeslagen"-strook: de modus zolang hij aan staat. Bewust BOVEN de
            `activeTab === 'file'`-vertakking (net als de meldingen hierboven), zodat de strook
            zichtbaar blijft in élke weergave — Gantt, tabel, rapport én Backstage. */}
        <RecordedDatesNotice />

        {/* Nieuwe versie van een bron (stap 1.5): per bron een strook met Bekijken en Later. */}
        <ExternalSourceNotice />
        <ChangedOnDiskNotice />
      </div>

      {/* Backstage view (File-tab actief) — neemt de volledige body over.
          Anders: gradient strip + main content. */}
      {activeTab === 'file' ? (
        <Backstage />
      ) : (
        <>
      {/* A · Documenttabs — tabstrip onder het lint (multi-document) */}
      {documentChromeStyle === 'tabs' && <DocumentTabBar />}

      {/* Body-rij: optionele projectbalk (B) links + de werkruimte-kolom */}
      <div className="flex flex-1 overflow-hidden">
        {documentChromeStyle === 'rail' && <ProjectRail />}
        <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
      {/* OpenAEC merk-accent strip — gradient amber → gold → orange */}
      <div aria-hidden className="brand-accent-strip" />

      {/* Main Content — getinte werkruimte met zwevende kaarten */}
      <div
        className="flex flex-1 overflow-hidden ui-workspace"
        style={{ padding: 12, gap: 12 }}
        {...(documentChromeStyle === 'tabs' ? {
          id: DOCUMENT_TABPANEL_ID,
          role: 'tabpanel' as const,
          'aria-labelledby': documentTabId(activeDocumentId),
        } : {})}
      >
        {isFullPanel ? (
          // Full panel views (Table, IFC, Report) — eigen kaart
          // data-tour-anchor (tourstap 5): alleen gezet op het
          // Rapport-tabblad — dat is het enige full-panel-anker dat de tour gebruikt.
          <div
            className="ui-card flex-1 flex overflow-hidden"
            {...(activeTab === 'report' ? { 'data-tour-anchor': 'report-panel' } : {})}
          >
            {/* Rapport heeft zijn eigen werkruimte, ook als het volledige resourcepaneel nog
                openstaat: de rapportbediening moet bij het gemounte rapportformulier horen. */}
            {activeTab !== 'report' && showResourcePanel && !resourcePanelDocked ? (
              <ResourcePanel />
            ) : (
              <Suspense fallback={null}>
                {activeTab === 'table' && <FullTaskGrid />}
                {activeTab === 'ifc' && <IFCPanel />}
                {activeTab === 'report' && <ReportWorkspace />}
              </Suspense>
            )}
          </div>
        ) : (
          // Gantt Chart view — zwevende kaart (Gantt + tabel samen). data-tour-anchor
          // (tourstap 2: taaktabel + Gantt).
          <div className="ui-card flex-1 flex overflow-hidden" data-tour-anchor="gantt-panel">
            <GanttWorkspace />
          </div>
        )}

        {/* Right Panel — geen wederzijdse uitsluiting tussen de railpanelen (eigenschappen,
            gedockte resourcelijst, waarschuwingen): ze staan GELIJKWAARDIG boven elkaar in dezelfde
            rail, met sleepgrenzen ertussen; één rail en één breedte. Staat
            geen enkel paneel aan, dan is er geen kolom — vandaar `railHasPanel` hier en niet
            een lege `ui-card` in `RightRail`. Alle overige mechaniek zit in `RightRail`. */}
        {(!isFullPanel || activeTab === 'table') && railHasPanel && <RightRail />}
      </div>
        </div>{/* /werkruimte-kolom */}
      </div>{/* /body-rij */}
        </>
      )}

      <div className="contents" inert={questionPending} data-ops-background-controls="status">
        <StatusBar />
        {/* Projectoverzicht-overlay (gedeeld door alle multi-document-stijlen) */}
        <ProjectOverview />
      </div>

      {/* Sluit-bevestiging bij niet-opgeslagen wijzigingen (3-weg) */}
      <CloseDocumentDialog />
      {/* "Wordt nog opgeslagen…": sluiten of afsluiten wacht op een lopende opslag (#804 stap 3). */}
      <SavingBeforeCloseNotice />

      {/* Dialogs — lazy geladen; één Suspense-grens rond het hele blok. Alle dialogs
          zijn standaard verborgen (gated of intern `return null`), dus een null-fallback tijdens het
          laden van een chunk is onzichtbaar. */}
      {/* Rondleiding in een EIGEN Suspense-grens: in het gedeelde blok hieronder verbergt React bij
          het laden van een andere lazy dialoog (bv. de tutorialvraag) de hele grens met display:none.
          De rondleidingskaart werd dan 0x0 en onklikbaar zolang die chunk laadde (CI, PR #293). */}
      <Suspense fallback={null}>
        {showTourOverlay && <TourOverlay />}
      </Suspense>

      {showWelcomeDialog && WelcomeDialog && <WelcomeDialog />}
      <Suspense fallback={null}>
        <TaskDialog />
        {showNewOrOpenProjectDialog && <NewOrOpenProjectDialog />}
        {(showProjectInfoDialog || showNewProjectDialog) && <ProjectInfoDialog />}
        {showSettingsDialog && <SettingsDialog />}
        {showCalendarDialog && <CalendarDialog />}
        {showStructureDialog && <StructureDialog />}
        {/* Feedback en updates ontbreken in de platformbouw (#818, `buildFlags.ts`). */}
        {FEEDBACK_AVAILABLE && showFeedbackDialog && <FeedbackDialog />}
        {showLevelingDialog && <LevelingDialog />}
        {showBaselineDialog && <BaselineDialog />}
        {showMoveProjectDialog && <MoveProjectDialog />}
        {showSiteRecordsDialog && <SiteRecordsDialog />}
        {externalSourceReview !== null && <ExternalSourceReviewDialog />}
        {showColumnsDialog && activeTab !== 'table' && <ColumnsDialog />}
        {showFilterDialog && <FilterDialog />}
        {showLayoutsDialog && <LayoutsDialog />}
        {showShortcutsDialog && <ShortcutsDialog />}
        {showBenchmarkDialog && <BenchmarkDialog />}
        {showStatsDialog && <StatsDialog />}
        {/* Ingebed (#818): de instellingen van de host kwamen niet op tijd; de app wacht verder. */}
        {showSettingsDelayDialog && <SettingsDelayDialog />}
        {/* Tutorialvraag na een voltooide rondleiding (eenmalig, `state/onboarding.ts`). Vóór de
            toestemmingsdialoog gemount: die stapelt er bij "Ja" bovenop. */}
        {EXTENSIONS_ENABLED && showTutorialOffer && <TutorialOfferDialog />}
        {UPDATES_AVAILABLE && <UpdateDialog />}
        <PoolImportDialog />
        {showWeeklyDialog && <WeeklyDialog />}
        {/* Voorwaardelijk gemount — anders dan PoolImportDialog, die permanent
            gemount blijft en intern op `!open` teruggeeft. Bij deze dialoog is dat verschil van
            belang: een unmount is de schoonste reset van zijn lokale state (sheet/rijen/overrides),
            en voorkomt dat een latere heropening (na een vangnet-sluiting via
            `resetDocumentScopedUI`) de oude preview van een ander document toont. Zowel
            `hasBlockingDialogOpen` als `resetDocumentScopedUI` leunen uitsluitend op de
            `ui.showProgressImportDialog`-vlag, niet op deze mount, dus de documentwissel-
            blokkade blijft werken. */}
        {showProgressImportDialog && <ProgressImportDialog />}
        {EXTENSIONS_ENABLED && <ExtensionConsentDialog />}
        {/* De startvraag (voortgang op een taak die pas na de statusdatum
            zou beginnen). Rendert alleen bij `ui.pendingActualStartQuestion`; stapelt boven
            "Taak bewerken". */}
        <ActualStartDialog />
        {/* "Taak wordt een samenvattingstaak": rendert alleen bij `ui.pendingPhaseAssignmentQuestion`; stapelt
            boven "Taak bewerken". */}
        <PhaseAssignmentDialog />
        {fileQuestions}
        {/* Uitleg na het openen van een ander formaat dan IFC; `key` = vinkje leeg bij elke nieuwe uitleg. */}
        {pendingFormatNotice && <FormatNoticeDialog key={pendingFormatNotice} kind={pendingFormatNotice} />}
        <LibraryLinkDialog />
        {/* Pas na de hele eerste-startervaring (`isOnboardingActive`): niet in het venster waarin de
            welkomst nog op komst is, niet onder de rondleiding (z 9997, zou de dialoog onklikbaar
            maken) en niet onder de tutorialvraag. */}
        {UPDATES_AVAILABLE && justUpdated && recoveryResolved && recovery === null && !showUpdateDialog && !onboardingActive
          && <JustUpdatedDialog />}
      </Suspense>
      {recovery && RecoveryDialog && !(recoveryInHelp && helpOpen) && (
        <RecoveryDialog
          entries={recovery.entries}
          discarding={recovery.discarding}
          discardError={recovery.discardError}
          onRestore={recovery.onRestore}
          onDiscard={recovery.onDiscard}
          onClose={recovery.onClose}
          onHelp={() => setRecoveryInHelp(true)}
        />
      )}

      {/* Verversingssignaal: discreet, verdwijnt na 4s (zie effect hierboven). */}
      {libraryRefreshNotice != null && libraryRefreshNotice > 0 && (
        <div
          // Pure melding, geen interactieve inhoud — zonder pointer-events-none
          // onderschept deze 4 seconden lang klikken op de UI eronder.
          className="fixed bottom-4 right-4 z-50 px-3 py-2 rounded-[10px] bg-surface border border-border shadow-[var(--shadow-pop)] text-small leading-4 pointer-events-none"
          data-ops-library-refresh-notice
        >
          {t('companyLibrary.refreshNotice', { count: libraryRefreshNotice })}
        </div>
      )}

      <div className="contents" inert={questionPending} data-ops-background-controls="overlays">
        {/* Begeleidingspaneel van een extensie (contract 1.4.0) — net als de meldingen buiten de
            Backstage-vertakking, zodat een tutorial door alle weergaven heen zichtbaar blijft. */}
        {guideActive && <Suspense fallback={null}><GuidePanel /></Suspense>}

        {/* Gebruikersmeldingen — buiten de Backstage-vertakking gemount, ná het
            Suspense-dialogenblok, zodat een opslaafout óók zichtbaar is wanneer de
            File-tab (Backstage) de body overneemt. */}
        <NotificationHost />
        <TooltipHost />
      </div>

      {/* Slepen en neerzetten (#771): de laag "Laat los om te openen". Buiten het `inert`-blok: een
          inert element krijgt geen sleep-events. */}
      <FileDropOverlay />
    </div>
  );
}

export default function App() {
  return <AppContent />;
}
