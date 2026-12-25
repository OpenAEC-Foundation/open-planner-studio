import { useLabel } from '@/components/companyWorkspace/controls';
import { useCompanyWorkspace } from '@/components/companyWorkspace/state';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppStore, ExportFormat } from '@/state/appStore';
import { EXPORT_FORMATS } from '@/services/formatRegistry';
import { ExportProfileHint } from '@/components/common/ExportProfileHint';
import { BackstageSection } from '@/state/slices/types';
import type { ProjectInfoPanelContentHandle } from '@/components/settings/ProjectInfoPanelContent';
import { useDocumentActions } from '@/components/layout/DocumentChrome/useDocumentCards';
import { ExtensionIcon } from '@/components/common/ExtensionIcon';
import type { ExtensionImporter } from '@/state/slices/extensionSlice';
import { supportsRecentFiles } from '@/services/fileAccess';
import { siteStorageAvailable } from '@/services/fileAccess/siteHost';
import { importWithExtension } from '@/extensions/retainActiveDocument';
import { applyDemoLibraryToShowcaseProject } from '@/state/demoLibraryShowcase';
import { buildImportLabels } from '@/i18n/importLabels';
import type { ImportLabels } from '@/services/importTypes';
import { isAnyDialogOpen } from '@/hooks/useDialogKeys';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { EXTENSIONS_ENABLED } from '@/utils/buildFlags';
import { leaveBackstageGuarded, setBackstageLeaveGuard } from '@/state/backstageLeaveGuard';
import { UnappliedChangesDialog } from './UnappliedChangesDialog';
import { notifyToastLayoutChange } from '@/components/layout/toastPlacement';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import { scheduleErrorText } from '@/i18n/scheduleErrors';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { canAddPlanningTo } from '@/state/otherPlannings';
import './Backstage.css';

const loadSettingsPanel = () => import('@/components/settings/SettingsPanelContent');
const loadExtensionManager = EXTENSIONS_ENABLED ? () => import('@/components/backstage/ExtensionManagerPanel') : null;
const loadHelpPanel = () => import('@/components/backstage/HelpPanel');
const loadLibrarySection = () => import('./LibrarySection');
const loadProjectInfoPanel = () => import('@/components/settings/ProjectInfoPanelContent');
const SettingsPanelContent = lazy(() => loadSettingsPanel().then(m => ({ default: m.SettingsPanelContent })));
const ExtensionManagerPanel = loadExtensionManager
  ? lazy(() => loadExtensionManager().then(m => ({ default: m.ExtensionManagerPanel })))
  : () => null;
const HelpPanel = lazy(() => loadHelpPanel().then(m => ({ default: m.HelpPanel })));
const LibrarySection = lazy(() => loadLibrarySection().then(m => ({ default: m.LibrarySection })));
const ProjectInfoPanelContent = lazy(() => loadProjectInfoPanel().then(m => ({ default: m.ProjectInfoPanelContent })));

export function preloadBackstageSections(): Promise<void> {
  return Promise.all([loadSettingsPanel(), loadExtensionManager?.(), loadHelpPanel(), loadLibrarySection(), loadProjectInfoPanel()])
    .then(() => undefined, () => undefined);
}

function SectionLoading({ children }: { children: ReactNode }) {
  const { t } = useTranslation('menu');
  return (
    <Suspense fallback={<div className="backstage-empty" aria-busy="true" data-ops-backstage-loading>{t('backstage.loading')}</div>}>
      {children}
    </Suspense>
  );
}

export function Backstage() {
  const l = useLabel();
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const setUI = useAppStore(s => s.setUI);
  const section = useAppStore(s => s.ui.backstageSection);
  const startQuestionOpen = useAppStore(s => s.ui.pendingActualStartQuestion !== null);
  const planningCanBeAdded = useAppStore(canAddPlanningTo);
  const addPlanningToFile = useAppStore(s => s.addPlanningToFile);

  const { closeWithGuard } = useDocumentActions();
  const activeDocumentId = useAppStore(s => s.activeDocumentId);

  const [backTo] = useState(() => useCompanyWorkspace.getState().backTo);
  const closeBackstage = useCallback(() => {
    const target = section === 'library' && backTo;
    setUI({ activeRibbonTab: target || 'start' });
  }, [backTo, section, setUI]);
  useEffect(() => {
    useCompanyWorkspace.setState({backTo:undefined});
  }, []);

  const projectInfoRef = useRef<ProjectInfoPanelContentHandle>(null);
  const [projectInfoDirty, setProjectInfoDirty] = useState(false);
  const [projectInfoValid, setProjectInfoValid] = useState(true);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const guardActive = section === 'project-info' && projectInfoDirty;
  useEffect(() => {
    if (!guardActive) return;
    return setBackstageLeaveGuard(proceed => { setPendingLeave(() => proceed); return true; });
  }, [guardActive]);
  const leave = (proceed: () => void) => leaveBackstageGuarded(proceed);
  const leaveChoice = {
    cancel: () => setPendingLeave(null),
    discard: () => {
      const proceed = pendingLeave;
      setPendingLeave(null);
      projectInfoRef.current?.discard();
      proceed?.();
    },
    apply: () => {
      const proceed = pendingLeave;
      if (!projectInfoRef.current?.submit({ skipDone: true })) return;
      setPendingLeave(null);
      proceed?.();
    },
  };

  const handleCloseProject = () => {
    closeBackstage();
    closeWithGuard({ id: activeDocumentId });
  };

  useEscapeKey((e) => {
    if (e.defaultPrevented || isAnyDialogOpen()) return;
    leaveBackstageGuarded(closeBackstage);
  });

  const goTo = (s: BackstageSection) => {
    if (s === section) return;
    leave(() => setUI({ backstageSection: s }));
  };

  return (
    <div className="backstage" role="region" aria-label={tMenu('backstage.fileMenu')}>
      <aside className="backstage-sidebar" aria-label={tMenu('backstage.fileNav')}>
        <button className="backstage-back" onClick={() => leave(closeBackstage)} data-ops-backstage-back>
          <Icon id="nav.back" size={16} className="ops-icon-inline-flip" /> {tMenu('backstage.back')}
        </button>

        <ActionItem disabled={startQuestionOpen} icon={<Icon id="file.new" size={14} />} label={tMenu('ribbon.new')} onClick={() => leave(() => { handleNewProject(); closeBackstage(); })} />
        {planningCanBeAdded && <ActionItem disabled={startQuestionOpen} icon={<Icon id="file.new" size={14} />} label={tMenu('backstage.newPlanningInFile')} onClick={() => leave(() => { addPlanningToFile(tCommon('ifcxPlannings.newName')); closeBackstage(); })} />}
        <ActionItem disabled={startQuestionOpen} icon={<Icon id="file.open" size={14} />} label={tMenu('ribbon.open')} onClick={() => leave(() => { handleOpen(buildImportLabels(tCommon)); closeBackstage(); })} />
        <NavItem icon={<Icon id="project.recent" size={14} />} label={tMenu('backstage.recent')} active={section === 'recent'} onClick={() => goTo('recent')} />
        <NavItem icon={<Icon id="file.examples" size={14} />} label={tMenu('backstage.examples')} active={section === 'examples'} onClick={() => goTo('examples')} tourAnchor="backstage-examples" />
        <ActionItem disabled={startQuestionOpen} icon={<Icon id="file.save" size={14} />} label={tMenu('ribbon.save')} onClick={() => leave(() => { handleSave(); closeBackstage(); })} />
        <ActionItem disabled={startQuestionOpen} icon={<Icon id="file.save-as" size={14} />} label={tMenu('backstage.saveAs')} onClick={() => leave(() => { handleSaveAs(); closeBackstage(); })} />

        <div className="backstage-nav-divider" />

        <NavItem icon={<Icon id="file.export-options" size={14} />} label={tMenu('backstage.export')} active={section === 'export'} onClick={() => goTo('export')} />
        <NavItem icon={<Icon id="file.import" size={14} />} label={tMenu('extensions.import')} active={section === 'import'} onClick={() => goTo('import')} />
        <NavItem icon={<Icon id="report.print-entry" size={14} />} label={tMenu('ribbon.printPreview')} active={section === 'print'} onClick={() => goTo('print')} />

        <div className="backstage-nav-divider" />

        <NavItem icon={<Icon id="project.properties" size={14} />} label={tMenu('ribbon.projectInfo')} active={section === 'project-info'} onClick={() => goTo('project-info')} />
        <NavItem icon={<Icon id="ui.settings" size={14} />} label={tMenu('backstage.settings')} active={section === 'settings'} onClick={() => goTo('settings')} />
        {EXTENSIONS_ENABLED && (
          <NavItem icon={<Icon id="extensions.manage" size={14} />} label={tMenu('extensions.title')} active={section === 'extensions'} onClick={() => goTo('extensions')} />
        )}
        <NavItem icon={<Icon id="company.library" size={14} />} label={l('companies')} active={section === 'library'} onClick={() => goTo('library')} />

        <div className="backstage-nav-divider" />

        <NavItem icon={<Icon id="ui.help" size={14} />} label={tMenu('backstage.help')} active={section === 'help'} onClick={() => goTo('help')} />

        <div className="backstage-nav-divider" />

        <ActionItem
          disabled={startQuestionOpen}
          icon={<Icon id="ui.tour" size={14} />}
          label={tCommon('tour.backstageRestart')}
          onClick={() => leave(() => { closeBackstage(); setUI({ showTourOverlay: true, tourStepIndex: 0 }); })}
        />

        <div className="backstage-nav-divider" />

        <ActionItem disabled={startQuestionOpen} icon={<Icon id="document.close" size={14} />} label={tMenu('backstage.closeProject')} onClick={() => leave(handleCloseProject)} />
      </aside>

      <main className="backstage-main">
        {section === 'recent' && <RecentSection />}
        {section === 'examples' && <ExamplesSection />}
        {section === 'export' && <ExportSection />}
        {section === 'import' && <ImportSection />}
        {section === 'print' && (
          <PrintSection onOpenPreview={() => leave(() => setUI({ activeRibbonTab: 'report' }))} />
        )}
        {section === 'project-info' && (
          <ProjectInfoSection
            panelRef={projectInfoRef}
            onApply={closeBackstage}
            dirty={projectInfoDirty}
            onDirtyChange={setProjectInfoDirty}
            canSubmit={projectInfoValid}
            onValidityChange={setProjectInfoValid}
          />
        )}
        {section === 'settings' && <SettingsSection />}
        {EXTENSIONS_ENABLED && section === 'extensions' && <ExtensionsSection />}
        {section === 'library' && <SectionLoading><LibrarySection /></SectionLoading>}
        {section === 'help' && <HelpSection />}
      </main>

      {pendingLeave && (
        <UnappliedChangesDialog
          canApply={projectInfoValid}
          onCancel={leaveChoice.cancel}
          onDiscard={leaveChoice.discard}
          onApply={leaveChoice.apply}
        />
      )}
    </div>
  );
}

function NavItem({ icon, label, active, onClick, tourAnchor }: {
  icon: React.ReactNode; label: string; active?: boolean; onClick: () => void;
  tourAnchor?: string;
}) {
  return (
    <button
      className={`backstage-nav-item ${active ? 'active' : ''}`}
      onClick={onClick}
      {...(tourAnchor ? { 'data-tour-anchor': tourAnchor } : {})}
    >
      <span className="backstage-nav-icon">{icon}</span>
      {label.replace(/\u00ad/g, '').replace(/\s*\n\s*/g, ' ')}
    </button>
  );
}

function ActionItem({ icon, label, onClick, disabled }: {
  icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean;
}) {
  return (
    <button className="backstage-nav-item disabled:opacity-40 disabled:cursor-not-allowed" onClick={onClick} disabled={disabled}>
      <span className="backstage-nav-icon">{icon}</span>
      {label}
    </button>
  );
}

function handleNewProject() {
  useAppStore.getState().setUI({ showNewProjectDialog: true });
}

function handleOpen(labels: ImportLabels) {
  void useAppStore.getState().openFile(labels);
}

function handleSave() {
  void useAppStore.getState().saveFile();
}

function handleSaveAs() {
  void useAppStore.getState().saveFileAs();
}

function RecentSection() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const allRecentFiles = useAppStore(s => s.recentFiles);
  const recentFilesLoaded = useAppStore(s => s.recentFilesLoaded);
  const openRecentFile = useAppStore(s => s.openRecentFile);
  const setUI = useAppStore(s => s.setUI);

  const supported = supportsRecentFiles();
  const site = siteStorageAvailable();
  const recentFiles = site ? allRecentFiles : allRecentFiles.filter(e => e.ref.kind !== 'site');

  return (
    <>
      <h2 className="backstage-title">{tMenu('backstage.recentTitle')}</h2>
      {supported && <p className="backstage-subtitle">{tMenu('backstage.recentSubtitle')}</p>}
      {!supported ? (
        <div className="backstage-empty" data-ops-recent-unavailable>{tMenu('backstage.recentUnavailable')}</div>
      ) : !recentFilesLoaded ? (
        <div className="backstage-empty" aria-busy="true" data-ops-recent-loading>{tMenu('backstage.recentLoading')}</div>
      ) : recentFiles.length === 0 ? (
        <div className="backstage-empty">{tMenu('backstage.recentEmpty')}</div>
      ) : (
        <div className="backstage-recent-list">
          {recentFiles.map(e => (
            <button
              key={e.id}
              className="backstage-recent-item"
              onClick={() => {
                void openRecentFile(e.id, buildImportLabels(tCommon));
                setUI({ activeRibbonTab: 'start' });
              }}
            >
              <span className="backstage-recent-thumb"><Icon id="file.type-other" size={20} /></span>
              <span className="backstage-recent-info">
                <span className="backstage-recent-name">{e.name}</span>
                <span className="backstage-recent-path" data-ops-recent-site={e.ref.kind === 'site' || undefined}>
                  {e.ref.kind === 'path' ? e.ref.path : e.ref.kind === 'site' ? tMenu('backstage.recentOnSite') : e.name}
                </span>
                {e.ifcxSchema && (
                  <span className="backstage-recent-path" data-ops-recent-schema>
                    {tMenu('backstage.recentIfcxSchema', { version: e.ifcxSchema })}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

interface ExampleEntry {
  file: string;
  name: string;
  description: string;
  category?: 'showcase' | 'basic';
  tags?: string[];
}

function ExamplesSection() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const openExampleFromString = useAppStore(s => s.openExampleFromString);
  const setUI = useAppStore(s => s.setUI);

  const [examples, setExamples] = useState<ExampleEntry[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${import.meta.env.BASE_URL}examples/manifest.json`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((data: { examples?: ExampleEntry[] }) => {
        if (!cancelled) setExamples(Array.isArray(data.examples) ? data.examples : []);
      })
      .catch(err => {
        console.error('[Voorbeelden] Manifest laden mislukt:', err);
        if (!cancelled) setError(true);
      });
    return () => { cancelled = true; };
  }, []);

  const handleOpen = async (ex: ExampleEntry) => {
    setLoading(ex.file);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}examples/${ex.file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const content = await res.text();
      await openExampleFromString(content, ex.name, buildImportLabels(tCommon));
      if (ex.category === 'showcase') applyDemoLibraryToShowcaseProject();
      setUI({ activeRibbonTab: 'start' });
    } catch (err) {
      console.error(`[Voorbeelden] Openen van "${ex.file}" mislukt:`, err);
    } finally {
      setLoading(null);
    }
  };

  return (
    <>
      <h2 className="backstage-title">{tMenu('backstage.examplesTitle')}</h2>
      <p className="backstage-subtitle">{tMenu('backstage.examplesSubtitle')}</p>
      {error ? (
        <div className="backstage-empty">{tMenu('backstage.examplesError')}</div>
      ) : examples === null ? (
        <div className="backstage-empty">{tMenu('backstage.examplesLoading')}</div>
      ) : examples.length === 0 ? (
        <div className="backstage-empty">{tMenu('backstage.examplesEmpty')}</div>
      ) : (
        <>
          {(() => {
            const showcases = examples.filter(e => e.category === 'showcase');
            const basics = examples.filter(e => e.category !== 'showcase');
            const card = (ex: ExampleEntry, showcase: boolean) => (
              <button
                key={ex.file}
                className={`backstage-export-card${showcase ? ' backstage-example-card-showcase' : ''}`}
                disabled={loading !== null}
                onClick={() => void handleOpen(ex)}
              >
                <span className="backstage-export-icon"><Icon id="file.examples" size={20} /></span>
                <span className="backstage-export-info">
                  <h4>
                    {ex.name}
                    {showcase && <span className="backstage-example-badge">{tMenu('backstage.examplesShowcaseBadge')}</span>}
                  </h4>
                  <p>{ex.description}</p>
                  {ex.tags && ex.tags.length > 0 && (
                    <span className="backstage-example-tags">
                      {ex.tags.map(tag => (
                        <span key={tag} className="backstage-example-tag">{tag}</span>
                      ))}
                    </span>
                  )}
                </span>
              </button>
            );
            return (
              <>
                {showcases.length > 0 && (
                  <>
                    <h3 className="backstage-example-heading">{tMenu('backstage.examplesShowcaseHeading')}</h3>
                    <div className="backstage-export-grid backstage-example-grid-showcase">
                      {showcases.map(ex => card(ex, true))}
                    </div>
                  </>
                )}
                {basics.length > 0 && (
                  <>
                    <h3 className="backstage-example-heading">{tMenu('backstage.examplesBasicHeading')}</h3>
                    <div className="backstage-export-grid">
                      {basics.map(ex => card(ex, false))}
                    </div>
                  </>
                )}
              </>
            );
          })()}
        </>
      )}
    </>
  );
}

function ExportSection() {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const exportAs = useAppStore(s => s.exportAs);
  const exportProjectWithPool = useAppStore(s => s.exportProjectWithPool);
  const setUI = useAppStore(s => s.setUI);
  const companyId = useAppStore(s => s.project.companyId);
  const [alsoPool, setAlsoPool] = useState(false);
  const modelPresent = useAppStore(s => hasForeignContent(s.ifcSource));
  const [withoutModel, setWithoutModel] = useState(false);

  useEffect(() => {
    if (!companyId) setAlsoPool(false);
  }, [companyId]);
  useEffect(() => {
    if (!modelPresent) setWithoutModel(false);
  }, [modelPresent]);

  const formats: { format: ExportFormat; label: string; desc: string; icon: string; experimental: boolean }[] = EXPORT_FORMATS.map(
    (f) => ({ format: f.format, label: tMenu(f.labelKey), desc: tMenu(f.descKey), icon: f.icon, experimental: 'experimental' in f && f.experimental }),
  );

  const [exportError, setExportError] = useState<Pick<CPMResult, 'error' | 'errorInfo'> | null>(null);

  const handleExport = async (format: ExportFormat) => {
    const result = format === 'ifc' && alsoPool
      ? await exportProjectWithPool()
      : await exportAs(format, format === 'ifc' && modelPresent && withoutModel ? { withoutBuildingModel: true } : undefined);
    if (!result.ok) {
      setExportError({ error: result.error, errorInfo: result.errorInfo });
      return;
    }
    setExportError(null);
    if (result.cancelled) return;
    setUI({ activeRibbonTab: 'start' });
  };

  return (
    <>
      <h2 className="backstage-title">{tMenu('backstage.exportTitle')}</h2>
      <p className="backstage-subtitle">{tMenu('backstage.exportSubtitle')}</p>
      {exportError && (
        <div className="backstage-empty">{scheduleErrorText(exportError, tCommon)}</div>
      )}
      <div className="backstage-export-grid">
        {formats.map(f => (
          <button key={f.format} className="backstage-export-card" onClick={() => void handleExport(f.format)}>
            <span className="backstage-export-icon">{f.icon}</span>
            <span className="backstage-export-info">
              <h4>
                {f.label}
                {f.experimental && <span className="ops-experimental-badge" data-ops-experimental-badge>{tMenu('export.experimentalBadge')}</span>}
              </h4>
              <p>{f.desc}</p>
              <ExportProfileHint format={f.format} />
            </span>
          </button>
        ))}
      </div>
      {companyId && (
        <label className="flex items-center gap-2 mt-1 text-small leading-4">
          <input type="checkbox" checked={alsoPool} onChange={e => setAlsoPool(e.target.checked)} className="accent-accent" />
          <span>{tCommon('companyLibrary.exportWithPool')}</span>
        </label>
      )}
      {modelPresent && (
        <label className="flex items-center gap-2 mt-1 text-small leading-4">
          <input type="checkbox" checked={withoutModel} onChange={e => setWithoutModel(e.target.checked)}
            className="accent-accent" data-ops-export-without-model />
          <span>{tCommon('ifcExportWithoutModel.option')}</span>
        </label>
      )}
    </>
  );
}

function PrintSection({ onOpenPreview }: { onOpenPreview: () => void }) {
  const { t: tMenu } = useTranslation('menu');

  return (
    <>
      <h2 className="backstage-title">{tMenu('backstage.printTitle')}</h2>
      <p className="backstage-subtitle">{tMenu('backstage.printSubtitle')}</p>
      <button
        className="btn btn--primary"
        onClick={onOpenPreview}
      >
        {tMenu('backstage.openPrintPreview')}
      </button>
    </>
  );
}

interface ProjectInfoSectionProps {
  panelRef: RefObject<ProjectInfoPanelContentHandle | null>;
  onApply: () => void;
  dirty: boolean;
  onDirtyChange: (dirty: boolean) => void;
  canSubmit: boolean;
  onValidityChange: (valid: boolean) => void;
}

function ProjectInfoSection({ panelRef, onApply, dirty, onDirtyChange, canSubmit, onValidityChange }: ProjectInfoSectionProps) {
  const { t: tMenu } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  useLayoutEffect(() => {
    notifyToastLayoutChange();
    return notifyToastLayoutChange;
  }, []);

  return (
    <>
      <h2 className="backstage-title">{tMenu('backstage.projectInfoTitle')}</h2>
      <p className="backstage-subtitle">{tMenu('backstage.projectInfoSubtitle')}</p>

      <div className="backstage-form">
        <SectionLoading>
          <ProjectInfoPanelContent ref={panelRef} mode="edit" onDone={onApply} onValidityChange={onValidityChange} onDirtyChange={onDirtyChange} />
        </SectionLoading>

        <div
          className={`backstage-actions backstage-actions--stack${dirty ? ' is-dirty' : ''}`}
          data-ops-project-info-actions
          data-ops-toast-avoid
        >
          {dirty && (
            <div className="alert alert--warning backstage-unapplied" role="status" data-ops-project-info-unapplied>
              {tMenu('backstage.unapplied.marker', { apply: tCommon('apply') })}
            </div>
          )}
          <div className="backstage-actions-buttons">
            {dirty && (
              <button className="btn btn--secondary" onClick={() => panelRef.current?.discard()} data-ops-project-info-discard>
                {tMenu('backstage.unapplied.discard')}
              </button>
            )}
            <button className="btn btn--primary" disabled={!canSubmit} onClick={() => panelRef.current?.submit()}>{tCommon('apply')}</button>
          </div>
        </div>
      </div>
    </>
  );
}

function SettingsSection() {
  const { t: tMenu } = useTranslation('menu');
  return (
    <>
      <h2 className="backstage-title">{tMenu('ribbon.projectSettings')}</h2>
      <SectionLoading><SettingsPanelContent /></SectionLoading>
    </>
  );
}

function ImportSection() {
  const { t } = useTranslation('common');
  const { t: tMenu } = useTranslation('menu');
  const importers = useAppStore(s => s.extensionImporters);
  const setUI = useAppStore(s => s.setUI);
  const hasTasks = useAppStore(s => s.tasks.length > 0);

  const openProgressImport = () => setUI({ activeRibbonTab: 'start', showProgressImportDialog: true });

  const handleImport = (imp: ExtensionImporter) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = imp.fileExtensions.join(',');
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('cancel', () => input.remove());
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) { input.remove(); return; }
      try {
        if (await importWithExtension(useAppStore, imp, file)) setUI({ activeRibbonTab: 'start' });
      } finally {
        input.remove();
      }
    };
    input.click();
  };

  return (
    <>
      <h2 className="backstage-title">{tMenu('extensions.import')}</h2>
      <p className="backstage-subtitle">{tMenu('extensions.importSubtitle')}</p>
      <div className="backstage-export-grid">
        <button className="backstage-export-card" data-ops-weekly-card
          onClick={() => setUI({ activeRibbonTab: 'start', showWeeklyDialog: true })}>
          <span className="backstage-export-icon"><Icon id="file.import" size={20} /></span>
          <span className="backstage-export-info">
            <h4>{t('weekly.title')}</h4>
            <p>{t('weekly.intro')}</p>
          </span>
        </button>
        <button
          className="backstage-export-card"
          onClick={openProgressImport}
          disabled={!hasTasks}
          data-ops-progress-import-card
        >
          <span className="backstage-export-icon"><Icon id="planning.progress-sheet-import" size={20} /></span>
          <span className="backstage-export-info">
            <h4>{tMenu('backstage.progressImportCardTitle')}</h4>
            <p>{tMenu('backstage.progressImportCardDesc')}</p>
          </span>
        </button>
      </div>
      {!EXTENSIONS_ENABLED ? null : importers.length === 0 ? (
        <div className="backstage-empty">{tMenu('extensions.importEmpty')}</div>
      ) : (
        <div className="backstage-export-grid">
          {importers.map(imp => (
            <button key={`${imp.extensionId}:${imp.id}`} className="backstage-export-card" onClick={() => handleImport(imp)}>
              <span className="backstage-export-icon"><ExtensionIcon raw={imp.icon} fallback={<Icon id="file.import" size={20} />} /></span>
              <span className="backstage-export-info">
                <h4>{imp.name}</h4>
                <p>{imp.description} ({imp.fileExtensions.join(', ')})</p>
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function ExtensionsSection() {
  const { t: tMenu } = useTranslation('menu');
  return (
    <>
      <h2 className="backstage-title">{tMenu('extensions.title')}</h2>
      <p className="backstage-subtitle">{tMenu('extensions.subtitle')}</p>
      <SectionLoading><ExtensionManagerPanel /></SectionLoading>
    </>
  );
}

function HelpSection() {
  const { t: tMenu } = useTranslation('menu');
  return (
    <>
      <h2 className="backstage-title">{tMenu('backstage.help')}</h2>
      <p className="backstage-subtitle">{tMenu('backstage.helpSubtitle')}</p>
      <SectionLoading><HelpPanel /></SectionLoading>
    </>
  );
}
