import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import type { ExternalSourceRead } from '@/state/externalSource';
import type { SiteFileInfo } from '@/services/fileAccess/siteHost';
import type { PickedSourceFile, RecentSourceOption, SiteSourceOption } from './types';

interface ExternalSourceSectionProps {
  plannings: { id: string; name: string }[];
  planningId: string;
  onSelectPlanning: (id: string) => void;
  recent: RecentSourceOption[];
  picked: PickedSourceFile | null;
  sourceFile: string;
  onSelectRecent: (path: string) => void;
  siteMode: boolean;
  siteFileId: string;
  onSiteFileIdChange: (fileId: string) => void;
  siteFiles: SiteFileInfo[] | null | undefined;
  siteOptions: SiteSourceOption[];
  siteReadFailed: boolean;
  canChooseFile: boolean;
  choosing: boolean;
  onChooseFile: () => void;
  chooseFailed: boolean;
  loading: boolean;
  siteLoading: boolean;
  source: ExternalSourceRead | null;
  sourceTaskId: string;
  onSourceTaskIdChange: (taskId: string) => void;
}

export function ExternalSourceSection({
  plannings, planningId, onSelectPlanning,
  recent, picked, sourceFile, onSelectRecent,
  siteMode, siteFileId, onSiteFileIdChange, siteFiles, siteOptions, siteReadFailed,
  canChooseFile, choosing, onChooseFile, chooseFailed,
  loading, siteLoading,
  source, sourceTaskId, onSourceTaskIdChange,
}: ExternalSourceSectionProps) {
  const { t } = useTranslation('task');
  return (
    <>
              {plannings.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">{t('externalLinks.pickPlanning')}</span>
                  <select className="input" value={planningId} onChange={(e) => onSelectPlanning(e.target.value)} data-ops-external-planning>
                    <option value="">—</option>
                    {plannings.map((planning) => <option key={planning.id} value={planning.id}>{planning.name}</option>)}
                  </select>
                </label>
              )}
              {recent.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">{t('externalLinks.pickRecent')}</span>
                  <select
                    className="input"
                    value={picked || planningId ? '' : sourceFile}
                    onChange={(e) => onSelectRecent(e.target.value)}
                  >
                    <option value="">—</option>
                    {recent.map((r) => <option key={r.id} value={r.path}>{r.name}</option>)}
                  </select>
                </label>
              )}
              {siteMode && (
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">{t('externalLinks.siteProjectPick')}</span>
                  <select
                    className="input"
                    value={siteFileId}
                    onChange={(e) => onSiteFileIdChange(e.target.value)}
                    disabled={siteFiles === undefined}
                    data-ops-external-site-source
                  >
                    <option value="">—</option>
                    {siteOptions.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}
                  </select>
                </label>
              )}
              {siteMode && siteFiles === null && (
                <span className="!text-small" style={{ color: 'var(--error)' }} role="alert">{t('externalLinks.siteListFailed')}</span>
              )}
              {siteMode && siteFiles !== undefined && siteFiles !== null && siteOptions.length === 0 && (
                <span className="!text-small text-text-muted">{t('externalLinks.siteNoProjects')}</span>
              )}
              {siteReadFailed && (
                <span className="!text-small" style={{ color: 'var(--error)' }} role="alert">{t('externalLinks.chooseSourceFailed')}</span>
              )}
              {canChooseFile && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={onChooseFile}
                    disabled={choosing}
                    data-ops-external-source-choose
                  >{t('externalLinks.chooseSourceFile')}</button>
                  {picked && <span className="truncate" data-ops-external-source-chosen>{picked.source.fileName ?? picked.source.projectName}</span>}
                </div>
              )}
              {chooseFailed && (
                <span className="!text-small" style={{ color: 'var(--error)' }} role="alert">{t('externalLinks.chooseSourceFailed')}</span>
              )}
              <p className="!text-small text-text-muted flex items-center gap-1"><Icon id="status.info" size={11} />{t('externalLinks.readOnlyNote')}</p>
              {(loading || choosing || siteLoading) && <span className="text-text-muted">{t('externalLinks.loadingTasks')}</span>}
              {source && (
                <label className="flex flex-col gap-1">
                  <span className="text-text-muted">{t('externalLinks.sourceTask')}</span>
                  <select className="input" value={sourceTaskId} onChange={(e) => onSourceTaskIdChange(e.target.value)}>
                    {source.tasks.map((tk) => <option key={tk.id} value={tk.id}>{tk.wbsCode ? tk.wbsCode + ' ' : ''}{tk.name}</option>)}
                  </select>
                </label>
              )}
    </>
  );
}
