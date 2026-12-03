import { saveTargetRef } from '@/services/fileAccess';
import type { UIState, AppSlice, AppNotification, NotifyInput } from './types';
import type { AppState } from '../appStore';
import type { FeedbackDraft } from '@/services/feedback/feedbackDraft';
import type { McpServerStatus } from '@/services/mcp/contracts';
import { loadFeatureFlags, MCP_DEFAULT_PORT, peekTheme } from '@/utils/settingsStore';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { versionGuarded } from '../versionGuard';
import { detectSystemPrefersDark } from '@/utils/theme';
import { DEFAULT_BAR_COLOR_SELECTION } from '@/types/barColor';
import { maxGanttZoom } from '@/engine/renderer/timelineTiers';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { milestoneRunHeadOf, milestoneRunHeads } from '@/engine/view/visibleRows';
import { isGanttWorkspaceVisible } from '@/state/ganttVisibility';
import { AI_MODE_AVAILABLE } from '@/utils/buildFlags';
import { liftSelectionOutOfCollapsed } from '@/state/selectionAfterRowChange';
import { uniqueTaskIds } from '@/engine/view/visibleRows';

export interface UiSlice {
  ui: UIState;
  setUI: (updates: Partial<UIState>) => void;
  /** Bewaar (of wis met null) het feedbackconcept; sessiestate, geen undo, geen document. */
  setFeedbackDraft: (draft: FeedbackDraft | null) => void;
  /** MCP-bridge: schrijf de serverstatus (uit/live/poort-bezet/fout) — gevoed door
   *  `server.ts` uit de `mcp://status`-events + de start-fout. */
  setAiServerStatus: (status: McpServerStatus) => void;
  /** MCP-bridge: zet de pauze-vlag (muterende tools tijdelijk geweigerd, leestools door). */
  setAiPaused: (paused: boolean) => void;
  /** MCP-bridge: zet de alleen-lezen-vlag (muterende tools geweigerd zolang actief). */
  setAiReadOnly: (readOnly: boolean) => void;
  toggleCollapse: (taskId: string) => void;
  /** Klap de opgegeven summary-taken expliciet IN (collapsed=true, niet togglen).
   *  Zonder lijst — of met een lege lijst — geldt de actie voor ALLE summary-taken; zo kan de
   *  ribbon-knop zonder selectie toch iets zinnigs doen. Ids die geen summary-taak zijn (geen
   *  kinderen) worden stil genegeerd: een blad inklappen is betekenisloos, geen fout. Geen undo —
   *  `collapsedTaskIds` is UI-sessiestate, net als `toggleCollapse` hierboven (zit niet in de
   *  undo-snapshot, zie `state/snapshot.ts`). */
  collapseTasks: (taskIds?: string[]) => void;
  /** Tegenhanger van `collapseTasks` — klapt expliciet UIT. Zie daar. */
  expandTasks: (taskIds?: string[]) => void;
  /** Klap de VOLLEDIGE oudersketen van `taskId` uit ("spring naar taak" mag een taak
   *  onthullen die in een ingeklapte samenvattingstaak zit). Loopt via `parentId` omhoog tot de
   *  root en klapt elke ingeklapte voorouder uit — niet alleen de directe ouder, want die kan
   *  zelf weer in een ingeklapte grootouder zitten. */
  expandAncestorsOf: (taskId: string) => void;
  /** Bandkop-contextmenu: klap ALLES uit in de HUIDIGE weergavemodus.
   *  Boommodus ⇒ alle summary-taken (`expandTasks()`); gegroepeerde weergave ⇒ alle groepsbanden
   *  (`expandAllGroups()`), want daar negeert `computeViewRows` de taak-collapse volledig en zou
   *  de actie anders een dode klik zijn. Dunne wrappers zodat er één waarheid is. */
  expandAll: () => void;
  /** Klap ALLES in in de huidige weergavemodus. Zie `expandAll`. */
  collapseAll: () => void;
  /** Presentatie-modus: zet de flag + roept de echte Fullscreen-API aan. */
  setPresentationMode: (on: boolean) => void;
  /** Meld dat een structuurmutatie geweigerd is omdat de weergave niet in pure boommodus staat
   *  — hoogt de teller op zodat `StructureLockedNotice` (opnieuw) verschijnt. */
  notifyStructureLocked: () => void;
  /** Toon een melding aan de gebruiker. Met `dedupeKey` vouwt een herhaling
   *  samen tot één regel met een teller — nodig omdat de auto-save herhaaldelijk kan falen en
   *  anders meldingen zouden stapelen. Een `error` verdwijnt niet uit zichzelf (klik = weg). */
  notify: (n: NotifyInput) => void;
  dismissNotification: (id: string) => void;
  /** Open Backstage → Help op een specifiek artikel ("lees meer"-link vanuit
   *  een melding of het eigenschappenpaneel). Zet dezelfde twee velden die de Help-navigatie al
   *  kent (`activeRibbonTab`/`backstageSection`) plus `pendingHelpArticleId`, dat `HelpPanel`
   *  consumeert om die ene keer op het gevraagde artikel te selecteren. Géén nieuw
   *  linknavigatiemechanisme — hergebruikt de bestaande Backstage-navigatie. */
  openHelpArticle: (articleId: string) => void;
}

/** Maximum aantal gelijktijdig zichtbare meldingen; bij overschrijding valt de oudste weg
 *  (fouten voorrang op info, zie `notify`). */
export const MAX_NOTIFICATIONS = 3;

// Module-scope teller voor stabiele, deterministische id's. BEWUST géén Date.now()/Math.random():
// de headless planning-suite (tests/planning) moet op de meldingen-volgorde kunnen asserteren.
let notificationSeq = 0;

export function createDefaultUI(): UIState {
  return {
    showTaskDialog: false,
    editingTaskId: null,
    showDependencyMode: false,
    showSplitMode: false,
    showProjectSettings: false,
    showProjectInfoDialog: false,
    // Standaardkolommen 60 + 240 + 60, plus 32px kolomkiezer en 8px marge (knownbug 60).
    // Bewaarde gebruikersbreedten worden zoals altijd afzonderlijk geladen.
    leftPanelWidth: 400,
    rightPanelWidth: 280,
    rightPanelVisible: true,
    rightPanelCollapsed: false,
    activeRibbonTab: 'start',
    backstageSection: 'recent',
    collapsedTaskIds: [],
    gridActiveRowKey: null,
    selectionAnchor: null,
    showSettingsDialog: false,
    settingsFocusId: null,
    showCalendarDialog: false,
    showUpdateDialog: false,
    justUpdated: null,
    // Synchroon uit localStorage, zodat de default nooit afwijkt van wat het
    // pre-paint-script (public/theme-prepaint.js) al op <html> zette (headless valt peekTheme terug op 'dark').
    uiTheme: peekTheme(),
    // Systeemkleurschema bij het bouwen van de store — synchroon, om dezelfde reden als hierboven:
    // bij voorkeur 'system' moet de eerste React-commit meteen het juiste thema kiezen. De
    // listener in App.tsx houdt het daarna bij.
    systemPrefersDark: detectSystemPrefersDark(),
    // Interface-lettertype — default = stylesheet-defaults + 100% schaal (App.tsx hydrateert bij
    // opstart uit localStorage).
    uiFontFamily: 'default',
    uiFontScale: 100,
    enableQuarterHourZoom: false,
    weekStartDay: 'monday',
    // 'drag' (zoom + slepen, map-style) is de standaard: het is de meest
    // intuïtieve navigatie en werkt zonder modifier-toetsen. Wie eerder al een voorkeur opsloeg
    // houdt die — settingsRegistry patcht dit veld alleen bij een aanwezige localStorage-sleutel,
    // en die wordt uitsluitend geschreven als de gebruiker de modus zelf omzet.
    scrollMode: 'drag',
    positionDivision: 'left-right',
    modifierMap: { plain: 'vertical', ctrl: 'zoom', shift: 'horizontal' },
    debugTerminalEnabled: false,
    experimentalSettingsVisible: false,
    featureFlags: loadFeatureFlags(),
    debugTerminalOpen: false,
    documentChromeStyle: 'tabs',
    ribbonCompact: false,
    ribbonWheelSwitchesTabs: true,
    showProjectOverview: false,
    pendingCloseDocId: null,
    closeQuestionSaving: false,
    appQuitPending: false,
    savingBeforeClose: false,
    appClosing: false,
    showNewProjectDialog: false,
    showNewOrOpenProjectDialog: false,
    pendingTaskNameFocusId: null,
    pendingRelationAssign: null,
    showFeedbackDialog: false,
    feedbackEmail: '',
    feedbackDraft: null,
    showStructureDialog: false,
    traceMode: 'off',
    showResourcePanel: false,
    resourcePanelDocked: false,
    // De rechter-rail. Eigenschappen staat standaard aan, het resourcepaneel niet; de
    // hoogteverdeling is alleen van kracht als ze allebei aan staan.
    showPropertiesPanel: true,
    railPropertiesHeight: 240,
    showWarningsPanel: false,
    showScheduleShiftPanel: false,
    railWarningsHeight: 220,
    showHistogram: false,
    histogramHeight: 160,
    showLevelingDialog: false,
    showBaselineDialog: false,
    showMoveProjectDialog: false,
    externalSourceUpdates: [],
    externalSourceReview: null,
    dependentProjects: [],
    pendingDependentAnchorWarning: null,
    showBaselineOverlay: true,
    showProgressLine: true,
    showStatusDateLine: true,
    showResourceAccent: false,   // opt-in: expliciet aanzetten
    showFloatBand: true,         // standaard zichtbaar; uitzetten is een keuze
    showBarDates: false,         // standaard uit: de Gantt verandert voor niemand ongevraagd (#868)
    barColorSelection: DEFAULT_BAR_COLOR_SELECTION,
    presentationMode: false,
    showMiniMap: false,
    showColumnsDialog: false,
    showFilterDialog: false,
    showLayoutsDialog: false,
    layoutDialogTargetId: null,
    showClassicViewControls: false,
    autoCalcCPM: false,
    autoFitColumns: false,
    // Bouwmodus: default AAN = bouwgerichte defaults/framing.
    // App.tsx hydrateert bij opstart uit localStorage (loadConstructionMode).
    constructionMode: true,
    dateNotation: 'dmy',
    timeNotation: '24h',
    // Duurinstellingen — gemengd toegestaan,
    // duurweergave automatisch, balk-opsplitsing bij selectie.
    allowMixedDayHour: true,
    durationDisplay: 'auto',
    barSplitMode: 'selection',
    dissolveSummaryMode: 'branch',
    // «Alleen werkbare dagen tonen»: default UIT.
    compressNonWorkdays: false,

    showTaskTypes: false,
    structureLockedNotice: 0,
    structureLockedClearedAt: 0,
    showShortcutsDialog: false,
    showBenchmarkDialog: false,
    showStatsDialog: false,
    showSettingsDelayDialog: false,
    pendingExtensionConsent: null,
    pendingActualStartQuestion: null,
    pendingPhaseAssignmentQuestion: null,
    pendingSiteOpen: null,
    pendingSiteSave: null,
    pendingIfcSchemaQuestion: null,
    pendingPlanOnlyQuestion: null,
    pendingForeignChangesQuestion: null,
    foreignChangesQuestion: true,
    pendingFormatNotice: null,
    formatNoticeHidden: [],
    showPoolImportDialog: false,
    poolImportCompanyId: null,
    showLibraryLinkDialog: false,
    showProgressImportDialog: false,
    libraryRefreshNotice: null,
    resourcesView: 'project',
    // Ephemeral verzoek-vlag voor een concept-rij in het resource-paneel (zie UIState).
    pendingNewResource: false,
    // First-startup — ephemeral, bootstrap-hook in App.tsx zet
    // showWelcomeDialog o.b.v. de persistente `welcomeSeen`-vlag (settingsStore.ts).
    showWelcomeDialog: false,
    showTourOverlay: false,
    tourStepIndex: 0,
    tourSnapshot: null,
    // Eerste-startervaring, vervolg: welkomst nog op komst, tutorialvraag na een voltooide
    // rondleiding (eenmalig; `tutorialOfferAnswered` hydrateert uit `ops-tutorialOfferAnswered`).
    welcomePending: false,
    showTutorialOffer: false,
    tutorialOfferAnswered: false,
    // MCP-bridge / AI-modus: AI-modus default uit (geen AI-tabblad); server staat default
    // uit op de default-poort; geen pauze/lezen.
    aiMode: false,
    aiAutostart: false,
    aiServerStatus: { state: 'off', port: MCP_DEFAULT_PORT },
    aiPaused: false,
    aiReadOnly: false,
    aiActivityOpen: false,
    notifications: [],
    pendingHelpArticleId: null,
    pendingExtensionsTab: null,
    pendingHelpSection: null,
  };
}

export const createUiSlice: AppSlice<UiSlice> = (set, get) => ({
  ui: createDefaultUI(),

  setFeedbackDraft: (draft) =>
    set((s) => { s.ui.feedbackDraft = draft; }),

  setUI: (updates) =>
    set((s) => {
      // Platformbouw (#307): geen AI-modus. Eén poort voor elke aanroeper (opgeslagen `ops-aiMode`,
      // instellingen, MCP, testbrug): AI-modus blijft uit en het AI-tabblad wordt nooit actief.
      if (!AI_MODE_AVAILABLE) {
        if (updates.aiMode === true) (updates as Partial<UIState>).aiMode = false;
        if (updates.activeRibbonTab === 'ai') (updates as Partial<UIState>).activeRibbonTab = 'start';
      }
      // Oude sessie-/tour-/extensiestaat kan nog naar het verwijderde zelfstandige Relaties-tabblad
      // wijzen. Alle functies daarvan wonen in de taakgrids en hun lintacties;
      // herstel daarom naar de volledige Tabel zonder documentdata of historie te muteren.
      if ((updates as { activeRibbonTab?: unknown }).activeRibbonTab === 'relations') {
        (updates as Partial<UIState>).activeRibbonTab = 'table';
      }
      // Relatiemodus en splits-modus kapen allebei de sleep vanaf een balk, dus ze
      // sluiten elkaar uit. Hier afgedwongen en niet in de twee lintknoppen: elke aanroeper (lint,
      // sneltoets, extensie, testbrug) mag de ene aanzetten zonder de andere te kennen.
      if (updates.showSplitMode === true) (updates as Partial<UIState>).showDependencyMode = false;
      else if (updates.showDependencyMode === true) (updates as Partial<UIState>).showSplitMode = false;
      // Beide modi werken alleen op een balk in de Gantt. Verdwijnt de Gantt uit de werkruimte
      // (Tabel, IFC, Rapport, volledig resourcepaneel), dan gaan ze uit — anders blijft de
      // modusstrook staan boven een weergave waarin het gebaar niets kan.
      if (!isGanttWorkspaceVisible({
        activeRibbonTab: updates.activeRibbonTab ?? s.ui.activeRibbonTab,
        showResourcePanel: updates.showResourcePanel ?? s.ui.showResourcePanel,
        resourcePanelDocked: updates.resourcePanelDocked ?? s.ui.resourcePanelDocked,
      })) {
        (updates as Partial<UIState>).showSplitMode = false;
        (updates as Partial<UIState>).showDependencyMode = false;
      }
      // Als debugTerminalEnabled uitgezet wordt, forceer de terminal dicht.
      if (updates.debugTerminalEnabled === false) {
        (updates as Partial<UIState>).debugTerminalOpen = false;
      }
      // Als AI-modus uitgezet wordt terwijl het AI-tabblad actief is, val terug naar 'start'
      // (het tabblad verdwijnt uit de ribbon; de content mag niet als wees-tab blijven staan). Het
      // geforceerd stoppen van de bridge is een async neveneffect en gebeurt op de aanroepplek
      // (`applyAiMode`), niet in deze synchrone reducer.
      if (updates.aiMode === false && (updates.activeRibbonTab ?? s.ui.activeRibbonTab) === 'ai') {
        (updates as Partial<UIState>).activeRibbonTab = 'start';
      }
      // AI-modus uit ⇒ het activiteitenpaneel mag niet als wees blijven staan.
      if (updates.aiMode === false) {
        (updates as Partial<UIState>).aiActivityOpen = false;
      }
      // Een actie die een paneel AANZET moet dat paneel ook echt zichtbaar
      // maken. De rechter-rail huisvest twee panelen (het eigenschappenpaneel én de GEDOCKTE
      // resource-lijst) en kent twee dingen die hem verbergen: `rightPanelCollapsed`, en het
      // VOLLEDIGE resource-paneel (`showResourcePanel && !resourcePanelDocked`) dat de hele
      // werkruimte — Gantt én rail — vervangt. Beide invarianten staan hier, op de ene plek waar
      // alle callsites (ribbon, MCP-tools, extensies, rondleiding) doorheen lopen, in plaats van
      // als losse plakker per knop.
      const showResourceNext = updates.showResourcePanel ?? s.ui.showResourcePanel;
      const dockedNext = updates.resourcePanelDocked ?? s.ui.resourcePanelDocked;
      const dockIsPresent = showResourceNext && dockedNext;
      // (1) + (1b) Eén regel, twee gelijkwaardige railpanelen:
      //
      //     een paneel expliciet AANzetten maakt het ook echt zichtbaar.
      //
      // Anders licht "Resourcedock" op terwijl de ingeklapte rail leeg blijft, en met twee panelen
      // geldt precies hetzelfde voor "Eigenschappen".
      //
      // Let op de vorm van de test: hij kijkt naar wat de AANROEPER schrijft, niet naar een
      // false→true-overgang. Twee redenen, allebei nagemeten:
      //   - een overgangstest mist de stand "paneel staat al aan, maar de kolom is ingeklapt":
      //     de knop is dan niet actief, en zijn klik zou een stille no-op zijn;
      //   - een test op de EINDstand (`dockIsPresent`) zou bij élke `setUI` vuren zolang het dock
      //     aan staat, en de kolom dus nooit ingeklapt laten blijven.
      // `updates.rightPanelCollapsed === undefined` laat een expliciete patch altijd winnen.
      const turnsDockOn = (updates.showResourcePanel === true || updates.resourcePanelDocked === true) && dockIsPresent;
      const turnsPropertiesOn = updates.showPropertiesPanel === true;
      // Het Waarschuwingenpaneel is het derde railpaneel en volgt dezelfde regel.
      const turnsWarningsOn = updates.showWarningsPanel === true || updates.showScheduleShiftPanel === true;
      if ((turnsDockOn || turnsPropertiesOn || turnsWarningsOn) && updates.rightPanelCollapsed === undefined) {
        (updates as Partial<UIState>).rightPanelCollapsed = false;
      }
      // (2) Andersom: wie de rail expliciet UITklapt terwijl het volledige resource-paneel de
      //     werkruimte bezet houdt, vroeg om die rail — geef de ruimte dus vrij. Het GEDOCKTE
      //     resource-paneel valt hier bewust buiten: dat deelt de werkruimte juist mét de Gantt.
      if (
        updates.rightPanelCollapsed === false
        && showResourceNext && !dockedNext
        && updates.showResourcePanel === undefined
      ) {
        (updates as Partial<UIState>).showResourcePanel = false;
        (updates as Partial<UIState>).resourcePanelDocked = false;
      }
      // (3) Sluitstuk van dezelfde familie: wie de rail UITklapt moet ook echt
      //     iets te zien krijgen. Staat er geen enkel railpaneel aan, dan is er niets om uit te
      //     klappen; zet dan Eigenschappen aan (het paneel dat standaard aan staat). Let op de
      //     volgorde: invariant (2) hierboven kan het volledige resourcepaneel net hebben
      //     weggehaald, dus lees de EINDstand uit `updates`.
      if (updates.rightPanelCollapsed === false) {
        const dockFinal = (updates.showResourcePanel ?? s.ui.showResourcePanel)
          && (updates.resourcePanelDocked ?? s.ui.resourcePanelDocked);
        const propsFinal = updates.showPropertiesPanel ?? s.ui.showPropertiesPanel;
        const warningsFinal = updates.showWarningsPanel ?? s.ui.showWarningsPanel;
        const shiftsFinal = updates.showScheduleShiftPanel ?? s.ui.showScheduleShiftPanel;
        if (!dockFinal && !propsFinal && !warningsFinal && !shiftsFinal) {
          (updates as Partial<UIState>).showPropertiesPanel = true;
        }
      }
      if (updates.featureFlags && ifcForeignContentEnabled(s.ui.featureFlags) && !ifcForeignContentEnabled(updates.featureFlags)) {
        const flags = updates.featureFlags;
        const clearGuard = (document: Pick<AppState, 'filePath' | 'fileHandle' | 'siteFileId' | 'knownTargetFingerprint' | 'queuedSaveTarget'>) => {
          const ref = saveTargetRef(document);
          if (ref && ref.kind !== 'site' && document.knownTargetFingerprint) {
            document.queuedSaveTarget = {
              ref, fingerprint: document.knownTargetFingerprint,
              ...(document.queuedSaveTarget?.verifyOnWrite ? { verifyOnWrite: true } : {}),
            };
          }
          document.knownTargetFingerprint = null;
        };
        if (!versionGuarded(flags, s.fileFormat)) clearGuard(s);
        for (const document of s.documents) {
          const format = document.id === s.activeDocumentId ? s.fileFormat : document.payload?.fileFormat ?? 'ifc';
          if (versionGuarded(flags, format)) continue;
          if (document.payload) clearGuard(document.payload);
          delete document.changedOnDisk;
        }
      }
      const helpWasOpen = s.ui.activeRibbonTab === 'file' && s.ui.backstageSection === 'help';
      Object.assign(s.ui, updates);
      // Wegnavigeren annuleert het sectieverzoek, ook als Help nog lazy laadt. Een verzoek dat
      // juist naar Help opent blijft staan tot de viewer het kan afhandelen.
      if (helpWasOpen && (s.ui.activeRibbonTab !== 'file' || s.ui.backstageSection !== 'help')) {
        s.ui.pendingHelpSection = null;
      }
      const max = maxGanttZoom(s.ui.enableQuarterHourZoom);
      if (s.view.zoom > max) s.view.zoom = max;
    }),

  // Presentation mode: ui-flag + echte Fullscreen-API. De fullscreenchange-listener
  // (App.tsx) zet de flag terug op false als de gebruiker fullscreen verlaat buiten onze knop/F11 om
  // (bv. OS-toets), zodat flag en werkelijkheid nooit desyncen.
  setPresentationMode: (on) => {
    set((s) => { s.ui.presentationMode = on; });
    if (typeof document === 'undefined') return;
    if (on) {
      document.documentElement.requestFullscreen?.().catch(() => { /* geweigerd/geen user-gesture — flag blijft, alleen chrome verbergt */ });
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => { /* niet fataal */ });
    }
  },

  setAiServerStatus: (status) => set((s) => { s.ui.aiServerStatus = status; }),
  setAiPaused: (paused) => set((s) => { s.ui.aiPaused = paused; }),
  setAiReadOnly: (readOnly) => set((s) => { s.ui.aiReadOnly = readOnly; }),
  // Sessie-UI-state, dus geen undo-snapshot en niet gepersisteerd — puur een signaal
  // waar `StructureLockedNotice` op reageert.
  notifyStructureLocked: () =>
    set((s) => { s.ui.structureLockedNotice += 1; }),

  notify: (n) =>
    set((s) => {
      // 1. Samenvouwen: bestaat er al een melding met dezelfde dedupeKey? Verhoog dan alleen de
      //    teller en ververs de velden (laatste boodschap/fout zichtbaar), maar laat de POSITIE in
      //    de stapel staan — anders springt de stapel bij elke herhaling op en neer.
      if (n.dedupeKey) {
        const existing = s.ui.notifications.find((x) => x.dedupeKey === n.dedupeKey);
        if (existing) {
          if (n.replaceOnDedupe !== true) existing.count += 1;
          existing.severity = n.severity;
          existing.messageKey = n.messageKey;
          existing.params = n.params;
          existing.numberParams = n.numberParams;
          existing.detail = n.detail;
          // Optionele velden (detailregels, gidslink) alleen aanraken wanneer de nieuwe melding ze
          // werkelijk meebrengt, zodat een dedupe-update ze niet wist.
          if (n.detailLines !== undefined) existing.detailLines = [...n.detailLines];
          if (n.helpArticleId !== undefined) existing.helpArticleId = n.helpArticleId;
          // Rekenprofielen: de serialiseerbare vervolgactie volgt dezelfde regel.
          if (n.action !== undefined) existing.action = { ...n.action };
          if (n.secondaryAction !== undefined) existing.secondaryAction = { ...n.secondaryAction };
          if (n.sticky !== undefined) existing.sticky = n.sticky;
          if (n.refusal !== undefined) existing.refusal = n.refusal;
          existing.detailKey = n.detailKey;
          existing.detailParams = n.detailParams;
          return;
        }
      }
      // 2. Nieuwe melding onderaan toevoegen.
      s.ui.notifications.push({
        ...n,
        ...(n.detailLines !== undefined ? { detailLines: [...n.detailLines] } : {}),
        id: `n${++notificationSeq}`,
        count: 1,
      });
      // 3. Begrens op MAX_NOTIFICATIONS. Volgorde van verwijderen bij overschrijding (de nieuwe
      //    melding staat achteraan):
      //    a. de oudste gewone info, behalve de nieuwe (verdwijnt toch vanzelf);
      //    b. de oudste weigering (`refusal`, eigenaarsbesluit 2026-10-17): rood en blijvend, maar
      //       hij mag een echte fout of een blijvende info NOOIT wegduwen, en een nieuwe info ook
      //       niet opslokken (drie staande weigeringen + een info ⇒ de info verschijnt);
      //    c. de nieuwe melding zelf, als die een gewone info is (alleen nog fouten en blijvende
      //       info's staan er);
      //    d. de oudste blijvende info (`sticky`, openingsmelding met gewijzigde data);
      //    e. pas dan de oudste melding overall (alleen nog echte fouten).
      if (s.ui.notifications.length > MAX_NOTIFICATIONS) {
        const list = s.ui.notifications;
        const newest = list.length - 1;
        const plainInfo = (x: AppNotification) => x.severity === 'info' && !x.sticky;
        let idx = list.findIndex((x, i) => i !== newest && plainInfo(x));
        if (idx < 0) idx = list.findIndex((x) => x.refusal);
        if (idx < 0 && plainInfo(list[newest])) idx = newest;
        if (idx < 0) idx = list.findIndex((x) => x.severity === 'info');
        if (idx >= 0) list.splice(idx, 1);
        else list.shift();
      }
    }),

  dismissNotification: (id) =>
    set((s) => {
      const idx = s.ui.notifications.findIndex((x) => x.id === id);
      if (idx >= 0) s.ui.notifications.splice(idx, 1);
    }),

  openHelpArticle: (articleId) =>
    set((s) => {
      s.ui.activeRibbonTab = 'file';
      s.ui.backstageSection = 'help';
      s.ui.pendingHelpArticleId = articleId;
      // Een expliciet artikel vervangt de eerdere intentie om een inhoudssectie te tonen.
      s.ui.pendingHelpSection = null;
    }),

  toggleCollapse: (taskId) => {
    const visibleBefore = new Set(uniqueTaskIds(get().viewRows));
    set((s) => {
      const idx = s.ui.collapsedTaskIds.indexOf(taskId);
      if (idx >= 0) {
        s.ui.collapsedTaskIds.splice(idx, 1);
      } else {
        s.ui.collapsedTaskIds.push(taskId);
      }
    });
    get().recomputeViewRows(); // taak-collapse verandert de zichtbaarheid van kinderen.
    // Een verborgen geselecteerde taak gaat over op de ingeklapte ouder (issue #899).
    set((s) => { liftSelectionOutOfCollapsed(s, visibleBefore); });
  },

  collapseTasks: (taskIds) => {
    const visibleBefore = new Set(uniqueTaskIds(get().viewRows));
    set((s) => {
      // Mijlpalenreeksen klappen in als een fase (#868): hun kop telt als inklapbaar.
      const summaryIds = [...s.tasks.filter(isSummaryTask).map((t) => t.id), ...milestoneRunHeads(s.tasks)];
      if (!taskIds || taskIds.length === 0) {
        // Geen doellijst ⇒ alles. Bewust een VERVANGING (niet toevoegen): zo verdwijnen meteen ook
        // ids van taken die inmiddels geen summary meer zijn.
        s.ui.collapsedTaskIds = summaryIds;
        return;
      }
      const isSummary = new Set(summaryIds);
      const collapsed = new Set(s.ui.collapsedTaskIds);
      // Een gekozen mijlpaal uit een reeks klapt zijn reeks in (#868).
      for (const id of taskIds.map((taskId) => milestoneRunHeadOf(s.tasks, taskId) ?? taskId)) {
        if (!isSummary.has(id) || collapsed.has(id)) continue; // blad of al ingeklapt ⇒ overslaan
        collapsed.add(id);
        s.ui.collapsedTaskIds.push(id);
      }
    });
    get().recomputeViewRows(); // collapse verandert de zichtbaarheid van kinderen.
    set((s) => { liftSelectionOutOfCollapsed(s, visibleBefore); }); // zie toggleCollapse
  },

  expandTasks: (taskIds) => {
    set((s) => {
      const summaryIds = new Set([...s.tasks.filter(isSummaryTask).map((t) => t.id), ...milestoneRunHeads(s.tasks)]);
      // Doellijst beperken tot echte summary-taken en reekskoppen; zonder lijst gelden ze allemaal.
      const targets = !taskIds || taskIds.length === 0
        ? summaryIds
        : new Set(taskIds.map((id) => milestoneRunHeadOf(s.tasks, id) ?? id).filter((id) => summaryIds.has(id)));
      s.ui.collapsedTaskIds = s.ui.collapsedTaskIds.filter((id) => !targets.has(id));
    });
    get().recomputeViewRows();
  },

  expandAncestorsOf: (taskId) => {
    const s = get();
    const taskMap = new Map(s.tasks.map((t) => [t.id, t]));
    const toExpand: string[] = [];
    // Bezocht-bewaking naar het patroon van `isSelfOrDescendant`/`taskTree.ts`: een corrupte
    // `parentId`-cyclus is bereikbaar via IFC-import (`extractNesting` zet 'm zonder cyklusguard),
    // en zonder deze wacht deze lus dan oneindig i.p.v. de vier andere oudersketen-wandelingen in
    // dit project die er wél tegen bewaken.
    const bezocht = new Set<string>();
    // Staat de taak zelf in een ingeklapte mijlpalenreeks (#868), dan klapt die reeks ook open.
    const runHead = milestoneRunHeadOf(s.tasks, taskId);
    if (runHead && s.ui.collapsedTaskIds.includes(runHead)) toExpand.push(runHead);
    let parentId = taskMap.get(taskId)?.parentId ?? null;
    while (parentId && !bezocht.has(parentId)) {
      bezocht.add(parentId);
      if (s.ui.collapsedTaskIds.includes(parentId)) toExpand.push(parentId);
      parentId = taskMap.get(parentId)?.parentId ?? null;
    }
    if (toExpand.length > 0) get().expandTasks(toExpand);
  },

  // Modus-bewust: de enige aanroeper is het bandkop-contextmenu, en dat verschijnt
  // alléén in gegroepeerde weergave — daar bedoelt "alles uit-/inklappen" dus de banden.
  expandAll: () => {
    const s = get();
    if ((s.view.group?.length ?? 0) > 0) s.expandAllGroups();
    else s.expandTasks();
  },

  collapseAll: () => {
    const s = get();
    if ((s.view.group?.length ?? 0) > 0) s.collapseAllGroups();
    else s.collapseTasks();
  },
});
