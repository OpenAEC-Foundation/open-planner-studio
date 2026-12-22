import { lazy, Suspense, useState } from 'react';
import { useAppStore } from '@/state/appStore';
import { useReportSettings } from '@/hooks/useReportSettings';
import type { PaperFit } from './reportStudio/ReportPaperView';
import { ReportPanel } from './ReportPanel';
import { useCustomReportFontGuard } from './reports/reportFormPrimitives';

const GanttReportStudio = lazy(() => import('./reportStudio/GanttReportStudio').then(m => ({ default: m.GanttReportStudio })));

export function ReportWorkspace() {
  const { reportType, reportFontFamily } = useReportSettings();
  const zoom = useState<PaperFit>({ fit: 'page' });
  const documentKey = useAppStore(s => s.activeDocumentId + '/' + (s.documents.find(d => d.id === s.activeDocumentId)?.content ?? 0));
  useCustomReportFontGuard(reportFontFamily);
  if (reportType === 'gantt' || reportType === 'resourceGantt') {
    return (
      <Suspense fallback={<div className="flex-1 min-h-0" />}>
        <GanttReportStudio key={documentKey} zoom={zoom} />
      </Suspense>
    );
  }
  return <ReportPanel />;
}
