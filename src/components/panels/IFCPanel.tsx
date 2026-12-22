import { useState, useCallback, useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import { useCopyWithNotice } from '@/hooks/useCopyFeedback';
import { useTranslation } from 'react-i18next';
import { IfcMissingReferenceError } from '@/services/ifc/ifcErrors';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFCWithXerReconstruction } from '@/services/formatRegistry';
import { ifcSaveBlocked } from '@/state/ifcForeignGuard';
import { ifcAssignmentWindowsNotice } from '@/state/ifcImportNotice';
import { withXerArchiveIssueNotice } from '@/state/xerArchiveIssueNotice';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { buildImportLabels } from '@/i18n/importLabels';

type UpdateDraft = (id: string, value: string | undefined, expected?: string) => void;

export function IFCPanel() {
  const documentId = useAppStore(s => s.activeDocumentId);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const updateDraft: UpdateDraft = useCallback((id, value, expected) => {
    setDrafts(previous => {
      const current = previous.get(id);
      if (current === value || (expected !== undefined && current !== expected)) return previous;
      const next = new Map(previous);
      if (value === undefined) next.delete(id);
      else next.set(id, value);
      return next;
    });
  }, []);
  return <IFCDocumentEditor key={documentId} documentId={documentId} draft={drafts.get(documentId)} updateDraft={updateDraft} />;
}

function IFCDocumentEditor({ documentId, draft, updateDraft }: {
  documentId: string;
  draft: string | undefined;
  updateDraft: UpdateDraft;
}) {
  const { t } = useTranslation('menu');
  const { t: tCommon } = useTranslation('common');
  const project = useAppStore(s => s.project);
  const calendar = useAppStore(s => s.calendar);
  const tasks = useAppStore(s => s.tasks);
  const sequences = useAppStore(s => s.sequences);
  const resources = useAppStore(s => s.resources);
  const assignments = useAppStore(s => s.assignments);
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);
  const customTaskTypes = useAppStore(s => s.customTaskTypes);
  const resourceCalendars = useAppStore(s => s.calendars);
  const baselines = useAppStore(s => s.baselines);
  const activeBaselineId = useAppStore(s => s.activeBaselineId);
  const comparedBaselineIds = useAppStore(s => s.comparedBaselineIds);
  const recordedDates = useAppStore(s => s.recordedDates);
  const datesAsRecorded = useAppStore(s => s.datesAsRecorded);
  const minuteModelPending = useAppStore(s => s.minuteModelPending);
  const ifcGlobalIds = useAppStore(s => s.ifcGlobalIds);
  const ifcLiteralCalendarIds = useAppStore(s => s.ifcLiteralCalendarIds);
  const ifcUnreadableJson = useAppStore(s => s.ifcUnreadableJson);
  const ifcSource = useAppStore(s => s.ifcSource);
  const applyProjectEdit = useAppStore(s => s.applyProjectEdit);
  const foreignContent = useAppStore(s => ifcSaveBlocked(s));
  const notify = useAppStore(s => s.notify);

  const generate = useCallback(() => {
    try {
      return { content: writeIFC(buildWriteIFCInput({
        project, calendar, tasks, sequences, resources, assignments,
        activityCodeTypes, customFieldDefs, customTaskTypes, calendars: resourceCalendars, baselines, activeBaselineId, comparedBaselineIds,
        recordedDates, datesAsRecorded, minuteModelPending, ifcGlobalIds, ifcLiteralCalendarIds, ifcUnreadableJson, ifcSource,
      }, 'planOnly')) };
    } catch (error) {
      return { error };
    }
  }, [project, calendar, tasks, sequences, resources, assignments, activityCodeTypes, customFieldDefs, customTaskTypes, resourceCalendars, baselines, activeBaselineId, comparedBaselineIds, recordedDates, datesAsRecorded, minuteModelPending, ifcGlobalIds, ifcLiteralCalendarIds, ifcUnreadableJson, ifcSource]);

  const preview = useMemo(generate, [generate]);
  const [attempt, setAttempt] = useState<{ run: typeof generate; result: ReturnType<typeof generate> }>();
  const generated = attempt?.run === generate ? attempt.result : preview;
  const [cleanContent, setCleanContent] = useState(preview.content ?? '');
  const content = draft ?? cleanContent;

  const handleGenerate = useCallback(() => {
    const next = generate();
    setAttempt({ run: generate, result: next });
    if (next.content === undefined) return;
    setCleanContent(next.content);
    updateDraft(documentId, undefined);
  }, [generate, documentId, updateDraft]);

  const handleApply = useCallback(() => {
    if (draft === undefined) return;
    void (async () => {
      try {
        const data = await readIFCWithXerReconstruction(draft, buildImportLabels(tCommon));
        if (useAppStore.getState().activeDocumentId !== documentId) return;
        applyProjectEdit(data, { viewStartDate: data.project.startDate });
        setCleanContent(draft);
        updateDraft(documentId, undefined, draft);
        const archiveNotice = withXerArchiveIssueNotice(undefined, [data.xerArchiveIssue]);
        if (archiveNotice) notify(archiveNotice);
      } catch (err) {
        notify(ifcAssignmentWindowsNotice(err) ?? {
          severity: 'error',
          messageKey: 'notifications.ifcParseFailed',
          detail: (err as Error).message,
        });
      }
    })();
  }, [draft, documentId, updateDraft, applyProjectEdit, notify, tCommon]);

  const { copiedKey, copy } = useCopyWithNotice(2000);

  const lineCount = content.split('\n').length;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-surface">
      <div className="flex items-center gap-2 px-3 py-2 bg-surface-alt" style={{ borderBottom: '1px solid var(--theme-border)' }}>
        <span
          className="text-small leading-4 font-bold uppercase"
          style={{ fontFamily: 'var(--font-heading)', letterSpacing: '0.08em', color: 'var(--theme-text-muted)' }}
        >
          {t('ifc.title')}
        </span>
        <div className="flex-1" />
        <button
          onClick={handleGenerate}
          className="px-3 py-1 text-small leading-4 bg-accent text-accent-on hover:bg-accent-hover"
          style={{ borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-glow)' }}
        >
          {t('ifc.generate')}
        </button>
        <button
          onClick={handleApply}
          disabled={draft === undefined || foreignContent}
          className="px-3 py-1 text-small leading-4 bg-green-600 text-white hover:bg-green-700 disabled:opacity-40"
          style={{ borderRadius: 'var(--radius-md)' }}
        >
          {t('ifc.apply')}
        </button>
        <button
          onClick={() => { void copy(content); }}
          className="px-3 py-1 text-small leading-4 hover:bg-surface-hover"
          style={{ border: '1px solid var(--theme-control-border)', borderRadius: 'var(--radius-md)' }}
        >
          {copiedKey ? tCommon('updates.copied') : t('ifc.copy')}
        </button>
        <span className="!text-small" style={{ color: 'var(--theme-text-muted)' }}>{lineCount} {t('ifc.lines')}</span>
      </div>

      {generated.content === undefined && (
        <p role="alert" className="px-3 py-2 text-small text-text-primary">
          {t('ifc.generateFailed')}
          {generated.error instanceof IfcMissingReferenceError && (
            <> {tCommon('notifications.ifcMissingReference', { reference: generated.error.referenceKey })}</>
          )}
        </p>
      )}
      <div className="flex-1 overflow-hidden relative">
        <textarea
          value={content}
          onChange={e => updateDraft(documentId, e.target.value)}
          spellCheck={false}
          className="absolute inset-0 w-full h-full bg-surface text-text-primary font-mono !text-body leading-5 p-3 resize-none outline-none border-none"
          style={{ tabSize: 2 }}
        />
      </div>
    </div>
  );
}
