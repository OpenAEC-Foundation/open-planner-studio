import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppData } from '@/hooks/useCommand';
import { documentFields } from '@/state/documentVersion';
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
} from '@/utils/documents';

export interface DocumentCard {
  id: string;
  title: string;
  fileName: string | null;
  code: string;
  color: string;
  isActive: boolean;
  isDirty: boolean;
}

export function useDocumentCards(disambiguate = false): DocumentCard[] {
  const { t } = useTranslation('common');
  const documents = useAppData((s) => s.documents);
  const activeId = useAppData((s) => s.activeDocumentId);
  const projectName = useAppData(s => s.project.name);
  const projectId = useAppData(s => s.project.id);
  const filePath = useAppData((s) => s.filePath);
  const isDirty = useAppData((s) => s.isDirty);
  const activeCode = useAppData((s) => documentProjectCode(s.project, s.xerImportMetadata));
  const activePlanning = useAppData((s) => s.ifcxReferences?.planning !== undefined);

  return useMemo(() => {
    const untitled = t('project.untitled');
    const rawTitles = documents.map((entry) => {
      if (entry.id === activeId) return documentTitle(filePath, projectName, activeCode, activePlanning);
      const doc = entry.payload!;
      return documentTitle(doc.filePath, doc.project.name, documentProjectCode(doc.project, doc.xerImportMetadata), doc.ifcxReferences?.planning !== undefined);
    });
    const ordinals = untitledOrdinals(rawTitles);

    const titles = rawTitles.map((raw, i) => displayDocumentTitle(raw, ordinals[i], untitled));
    const labels = disambiguate
      ? overviewTitles(titles, documents.map(entry => entry.id === activeId ? filePath : entry.payload!.filePath))
      : titles;

    return documents.map((entry, i) => {
      const active = entry.id === activeId;
      const fp = active ? filePath : entry.payload!.filePath;
      const title = labels[i];
      return {
        id: entry.id,
        title,
        fileName: fp && title !== fp ? basename(fp) : null,
        code: documentCode(title),
        color: documentColor(active ? projectId : entry.payload!.project.id),
        isActive: active,
        isDirty: active ? isDirty : entry.payload!.isDirty,
      };
    });
  }, [documents, activeId, projectName, projectId, filePath, isDirty, activeCode, activePlanning, t, disambiguate]);
}

export function useOverviewCards() {
  const cards = useDocumentCards(true);
  const documents = useAppData(s => s.documents);
  const project = useAppData(s => s.project);
  const tasks = useAppData(s => s.tasks);
  const calendar = useAppData(s => s.calendar);
  const calendars = useAppData(s => s.calendars);
  const scheduleStale = useAppData(s => s.scheduleStale);
  const cpmResult = useAppData(s => s.cpmResult);

  return useMemo(() => {
    const active = { project, tasks, calendar, calendars, scheduleStale, cpmResult };
    return cards.map((card, i) => {
      const doc = card.isActive ? active : documents[i].payload!;
      const stats = buildStats(doc.tasks, doc.cpmResult, doc.project.endDate);
      const leaves = doc.tasks.filter(task => isLeafTask(task) && !task.isHammock);
      return {
        ...card,
        ...stats,
        endDate: stats.endDate ? momentLabel(calendarClock(doc.calendar), stats.endDate, 'end') : null,
        scheduleStale: doc.scheduleStale,
        statusDate: doc.project.statusDate,
        showStatusTime: isHourModeCalendar(doc.calendar),
        completion: leaves.length
          ? summaryProgressOf(leaves, task => taskWeightDays(task, doc.calendar, doc.calendars)).completion
          : undefined,
        thumb: buildThumbnail(doc.tasks, card.color),
      };
    });
  }, [cards, documents, project, tasks, calendar, calendars, scheduleStale, cpmResult]);
}

export function useRailStats(id: string | undefined) {
  const tasks = useAppData(s => id === undefined ? undefined : documentFields(s, id)?.tasks);
  const cpm = useAppData(s => id === undefined ? undefined : documentFields(s, id)?.cpmResult);
  const endDate = useAppData(s => id === undefined ? undefined : documentFields(s, id)?.project.endDate);
  return useMemo(() => tasks ? buildStats(tasks, cpm ?? null, endDate ?? '') : null, [tasks, cpm, endDate]);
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
