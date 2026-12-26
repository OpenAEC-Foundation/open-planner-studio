import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { siteHostRecords, TASK_RECORD_KIND, type SiteRecordProject } from '@/services/fileAccess/siteHostRecords';
import { siteErrorMessage } from '@/services/fileAccess/siteHost';
import { useAppStore } from '@/state/appStore';
import { runCommand } from '@/state/runCommand';
import { isSummaryTask } from '@/utils/taskHierarchy';

export function SiteRecordsDialog() {
  const { t } = useTranslation('common');
  const taskCount = useAppStore(s => s.tasks.reduce((n, task) => n + (isSummaryTask(task) ? 0 : 1), 0));
  const hasOwnFile = useAppStore(s => !!(s.siteFileId || s.fileHandle || s.filePath));
  const activeDocumentId = useAppStore(s => s.activeDocumentId);
  const setUI = useAppStore(s => s.setUI);

  const [documentId] = useState(activeDocumentId);
  const [projects, setProjects] = useState<SiteRecordProject[] | null>(null);
  const [project, setProject] = useState('');
  const [kept, setKept] = useState<number | null>(null);
  const [saves, setSaves] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const close = () => setUI({ showSiteRecordsDialog: false });

  useEffect(() => {
    if (activeDocumentId !== documentId) setUI({ showSiteRecordsDialog: false });
  }, [activeDocumentId, documentId, setUI]);

  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const found = await siteHostRecords()?.projects() ?? [];
        if (!current) return;
        setProjects(found);
        setProject(found[0]?.id ?? '');
      } catch (e) {
        if (!current) return;
        setProjects([]);
        setError(siteErrorMessage(e));
      }
    };
    void load();
    return () => { current = false; };
  }, []);

  useEffect(() => {
    setKept(null);
    if (!project) return;
    let current = true;
    const count = async () => {
      try {
        const found = await siteHostRecords()?.list({ project, kind: TASK_RECORD_KIND });
        if (current && found) setKept(found.length);
      } catch (e) {
        if (current) setError(siteErrorMessage(e));
      }
    };
    void count();
    return () => { current = false; };
  }, [project, saves]);

  const canSave = !!project && taskCount > 0 && hasOwnFile && !busy;

  const save = async () => {
    if (!canSave) return;
    setError(null);
    setDone(null);
    setBusy(true);
    const saved = await runCommand('site.saveTasks', { project });
    setBusy(false);
    setSaves((n) => n + 1);
    if (saved.ok) setDone(t('siteRecords.saved', { count: (saved.data as { saved: number }).saved }));
    else setError((saved.data as { refusal?: string } | undefined)?.refusal === 'scheduleFailed' ? t('notifications.scheduleFailed') : saved.error);
  };

  return (
    <Dialog
      onCancel={close}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[460px] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-site-records-dialog': true }}
    >
      <DialogHeader title={t('siteRecords.title')} onClose={close} />

      <div className="p-4 flex flex-col gap-2 text-small leading-4">
        <p className="text-text-secondary">{t('siteRecords.intro')}</p>
        {projects === null && <p className="text-text-secondary">{t('siteRecords.loading')}</p>}
        {projects?.length === 0 && !error && <p className="text-text-secondary">{t('siteRecords.noProjects')}</p>}
        {!!projects?.length && (
          <>
            <label className="font-semibold" htmlFor="ops-site-records-project">{t('siteRecords.projectLabel')}</label>
            <select
              id="ops-site-records-project"
              className="input !text-small !leading-4 !px-2.5 !py-1.5"
              value={project}
              disabled={busy}
              onChange={(e) => { setProject(e.target.value); setDone(null); setError(null); }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.title === p.id ? p.id : `${p.title} (${p.id})`}</option>
              ))}
            </select>
            <p>{t('siteRecords.taskCount', { count: taskCount })}</p>
            {kept !== null && <p className="text-text-secondary">{t('siteRecords.keptCount', { count: kept })}</p>}
            {!hasOwnFile && <p role="note">{t('siteRecords.saveFileFirst')}</p>}
          </>
        )}
        {done && <p role="status">{done}</p>}
        {error && <p role="alert" className="text-danger">{error}</p>}
      </div>

      <div className="flex justify-end gap-2 px-4 py-3 border-t border-border">
        <button className="btn btn--sm btn--secondary" onClick={close}>{t('close')}</button>
        <button
          className="btn btn--sm btn--primary shadow-[var(--shadow-glow)]"
          disabled={!canSave}
          onClick={() => { void save(); }}
        >
          {t('siteRecords.save')}
        </button>
      </div>
    </Dialog>
  );
}
