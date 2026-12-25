import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppData } from '@/hooks/useCommand';
import { run } from '@/state/runCommand';
import { summaryProgressOf, taskWeightDays } from '@/engine/scheduler/summaryProgress';
import { isHourModeCalendar } from '@/types/calendar';
import { calendarClock, momentLabel } from '@/utils/taskDateLabel';
import { isLeafTask } from '@/utils/taskHierarchy';
import { basename } from '@/utils/filePath';
import { documentProjectCode } from '@/utils/documentProjectCode';
import {
  documentTitle, documentColor, documentCode, buildStats, buildThumbnail,
  untitledOrdinals, displayDocumentTitle, overviewTitles,
  type ThumbBar,
} from '@/utils/documents';

export interface DocumentCard {
  id: string;
  title: string;
  fileName: string | null;
  code: string;
  color: string;
  isActive: boolean;
  isDirty: boolean;
  taskCount: number;
  milestoneCount: number;
  criticalCount: number;
  endDate: string | null;
  scheduleStale?: boolean;
  statusDate?: string;
  showStatusTime?: boolean;
  completion?: number;
  thumb: ThumbBar[];
}

export function useDocumentCards(includeOverview = false): DocumentCard[] {
  const { t } = useTranslation('common');
  const documents = useAppData((s) => s.documents);
  const activeId = useAppData((s) => s.activeDocumentId);
  const project = useAppData((s) => s.project);
  const tasks = useAppData((s) => s.tasks);
  const calendar = useAppData(s => s.calendar);
  const calendars = useAppData(s => s.calendars);
  const scheduleStale = useAppData(s => s.scheduleStale);
  const cpmResult = useAppData((s) => s.cpmResult);
  const filePath = useAppData((s) => s.filePath);
  const isDirty = useAppData((s) => s.isDirty);
  const activeCode = useAppData((s) => documentProjectCode(s.project, s.xerImportMetadata));
  const activePlanning = useAppData((s) => s.ifcxReferences?.planning !== undefined);

  return useMemo(() => {
    const untitled = t('project.untitled');
    const fileBase = (p: string | null) => (p ? basename(p) : null);

    const rawTitles = documents.map((entry) => {
      const active = entry.id === activeId;
      const p = active ? project : entry.payload!.project;
      const fp = active ? filePath : entry.payload!.filePath;
      const code = active ? activeCode : documentProjectCode(p, entry.payload!.xerImportMetadata);
      return documentTitle(fp, p.name, code, active ? activePlanning : entry.payload!.ifcxReferences?.planning !== undefined);
    });
    const ordinals = untitledOrdinals(rawTitles);

    const titles = rawTitles.map((raw, i) => displayDocumentTitle(raw, ordinals[i], untitled));
    const labels = includeOverview
      ? overviewTitles(titles, documents.map(entry => entry.id === activeId ? filePath : entry.payload!.filePath))
      : titles;

    return documents.map((entry, i) => {
      const active = entry.id === activeId;
      const p = active ? project : entry.payload!.project;
      const tl = active ? tasks : entry.payload!.tasks;
      const cpm = active ? cpmResult : entry.payload!.cpmResult;
      const fp = active ? filePath : entry.payload!.filePath;
      const dirty = active ? isDirty : entry.payload!.isDirty;

      const color = documentColor(p.id);
      const title = labels[i];
      const stats = buildStats(tl, cpm, p.endDate);
      const cal = active ? calendar : entry.payload!.calendar;
      const cals = active ? calendars : entry.payload!.calendars;
      const leaves = includeOverview ? tl.filter(task => isLeafTask(task) && !task.isHammock) : [];
      const completion = leaves.length
        ? summaryProgressOf(leaves, task => taskWeightDays(task, cal, cals)).completion
        : undefined;

      return {
        id: entry.id,
        title,
        fileName: title === fp ? null : fileBase(fp),
        code: documentCode(title),
        color,
        isActive: active,
        isDirty: dirty,
        taskCount: stats.taskCount,
        milestoneCount: stats.milestoneCount,
        criticalCount: stats.criticalCount,
        endDate: includeOverview && stats.endDate ? momentLabel(calendarClock(cal), stats.endDate, 'end') : stats.endDate,
        scheduleStale: active ? scheduleStale : entry.payload!.scheduleStale,
        statusDate: p.statusDate,
        showStatusTime: isHourModeCalendar(cal),
        completion,
        thumb: includeOverview ? buildThumbnail(tl, color) : [],
      };
    });
  }, [documents, activeId, project, tasks, calendar, calendars, scheduleStale, cpmResult, filePath, isDirty, activeCode, activePlanning, t, includeOverview]);
}

export function useDocumentActions() {
  const startQuestionOpen = useAppData(s => s.ui.pendingActualStartQuestion !== null);

  const switchTo = useCallback((id: string) => {
    if (!startQuestionOpen) run({ id: 'document.switch', params: { documentId: id } });
  }, [startQuestionOpen]);

  const closeWithGuard = useCallback(
    (doc: { id: string }) => {
      if (!startQuestionOpen) run({ id: 'document.close', params: { documentId: doc.id } });
    },
    [startQuestionOpen],
  );

  const openOverview = useCallback(() => {
    if (!startQuestionOpen) run({ id: 'view.dialog', params: { dialog: 'projectOverview', open: true } });
  }, [startQuestionOpen]);
  const closeOverview = useCallback(() => run({ id: 'view.dialog', params: { dialog: 'projectOverview', open: false } }), []);
  const chooseNewOrOpenProject = useCallback(
    () => { if (!startQuestionOpen) run({ id: 'view.dialog', params: { dialog: 'newOrOpen', open: true } }); },
    [startQuestionOpen],
  );

  return { switchTo, closeWithGuard, openOverview, closeOverview, chooseNewOrOpenProject };
}
