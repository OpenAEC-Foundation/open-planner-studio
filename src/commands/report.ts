import { errorText } from '@/utils/errors';
import { extensionOf } from '@/utils/filePath';
import { localTodayIso } from '@/utils/dateUtils';
import { latestReportSettings, type ReportSettings } from '@/utils/reportSettings';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { Layout } from '@/types/view';
import type { ReportTranslations } from '@/services/print/ganttReportOptions';
import { buildGanttReport, EmptyGanttReportError, type GanttReportInput } from '@/services/print/ganttReport';
import { reportLayoutCtxOf } from '@/services/print/ganttReportOptions';
import { buildTableReportPdf, LIST_REPORT_TYPES, type ListReportType } from '@/services/print/tableReportPdf';
import { resolveTableReportScope, tableReportTaskSource } from '@/services/print/tableReportScope';
import { builtinLayouts } from '@/engine/view/builtinLayouts';
import type { AppState } from '@/state/appStoreFactory';
import { documentReportZones, studioSettingsOf } from '@/services/print/studioSettings';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { scopeFor, fileToolDeps, type McpFileFs } from './files';
import { ScopeEscapeError } from './fileScopeError';
import { ensureFreshSchedule } from './freshness';
import { buildEnvelope, commandError, driftGuard, postAwaitGuards } from './runtime';
import type { Command, CommandResult } from './command';
import { filePathParam } from './helpers';

export interface ReportToolDeps {
  translations: (language: Locale | undefined) => Promise<ReportTranslations>;
  ownLayouts: () => Promise<Layout[]>;
  settings: () => ReportSettings;
}

export const reportToolDeps: ReportToolDeps = {
  translations: async () => { throw new Error('The report texts are not available here.'); },
  ownLayouts: async () => [],
  settings: latestReportSettings,
};

type ReportKind = 'gantt' | ListReportType;

interface MadeReport {
  bytes: Uint8Array;
  rows: number;
  missingColumns?: string[];
}

export function ganttReportInput(state: AppState, tr: ReportTranslations, ownLayouts: Layout[]): GanttReportInput {
  return { state, settings: studioSettingsOf(reportToolDeps.settings(), documentReportZones(state)), ownLayouts, tr, today: localTodayIso() };
}

async function makeReport(kind: ReportKind, state: AppState, tr: ReportTranslations, ownLayouts: Layout[]): Promise<MadeReport> {
  if (kind === 'gantt') {
    const report = await buildGanttReport(ganttReportInput(state, tr, ownLayouts));
    return { bytes: report.bytes, rows: report.rows, missingColumns: report.missingColumns };
  }
  const settings = reportToolDeps.settings();
  const options = settings.tableReports;
  const layouts = [...builtinLayouts(tr.common), ...ownLayouts].filter(layout => !!layout.filter);
  const resolved = resolveTableReportScope(tableReportTaskSource(kind, options), state.view.filter, layouts, 'loaded');
  const filtered = resolved.state === 'filtered';
  const report = await buildTableReportPdf({
    state, reportType: kind, options, tr, today: localTodayIso(),
    scope: { filter: filtered ? resolved.filter : null, label: filtered ? resolved.label : null, viewCtx: reportLayoutCtxOf(state, tr) },
    paperSize: settings.paperSize, orientation: settings.orientation, fontFamily: settings.reportFontFamily,
  });
  return { bytes: report.bytes, rows: report.rows };
}

export const reportCommands: Command[] = [
  {
    id: 'report.pdf',
    keywords: ['print', 'gantt chart', 'paper', 'plot', 'handout', 'share', 'milestone list', 'baseline comparison', 'slip', 'look-ahead', 's-curve', 'dcma'],
    description: 'Write a report of the active document as a PDF: the Gantt report with the settings of the Report Studio, '
      + 'or one of the list reports with the options of the Reports panel. Writes only a new file.',
    policy: 'write',
    params: {
      type: 'object',
      properties: {
        path: filePathParam('; ends in .pdf.'),
        language: { type: 'string', enum: [...LOCALES], description: 'Language of the report texts. Omitted: the language of the app.' },
        report: {
          type: 'string', enum: ['gantt', ...LIST_REPORT_TYPES],
          description: 'Which report. Omitted: gantt. milestones lists the milestones, variance compares with the active baseline, '
            + 'lookAhead the coming work, critical the critical path, progress what changed in a period, progressCurve the S-curve, '
            + 'health the schedule checks (DCMA), resourceLoading the load per resource, resourceAssignments the assignments, '
            + 'wbsSummary the WBS totals.',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
    run: async (args, ctx): Promise<CommandResult> => {
      const raw = args as { path: string; language?: Locale; report?: ReportKind };
      const kind = raw.report ?? 'gantt';
      if (extensionOf(raw.path.trim()) !== 'pdf') return commandError(ctx, 'VALIDATION', 'Choose a path ending in .pdf.');
      const fresh = ensureFreshSchedule(ctx.app);
      if (fresh.error) return commandError(ctx, 'VALIDATION', `The schedule cannot be calculated, so there is no report: ${fresh.error}`);

      let fs: McpFileFs;
      let path: string;
      try {
        fs = await fileToolDeps.getFs();
        const scope = await scopeFor(ctx, fs, raw.path, 'write');
        if (!scope.ok) return commandError(ctx, 'SCOPE', scope.reason);
        path = scope.path;
        const escaped = await fs.confine?.(path);
        if (escaped) return commandError(ctx, 'SCOPE', escaped);
        if (await fs.exists(path)) {
          return commandError(ctx, 'VALIDATION', `A file already exists at '${path}'. Choose another path: report.pdf writes only a new file.`);
        }
      } catch (e) {
        return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Could not check the target path: ${errorText(e)}`);
      }
      if (!fs.writeNewUserBytes) return commandError(ctx, 'INTERNAL', 'This file host cannot create a new byte file. Nothing was written.');

      let report: MadeReport;
      let language: string;
      try {
        const [tr, ownLayouts] = await Promise.all([reportToolDeps.translations(raw.language), reportToolDeps.ownLayouts()]);
        language = tr.language;
        const blocked = postAwaitGuards(ctx) ?? driftGuard(ctx);
        if (blocked) return blocked;
        report = await makeReport(kind, ctx.app.store.getState(), tr, ownLayouts);
      } catch (e) {
        if (e instanceof EmptyGanttReportError) return commandError(ctx, 'VALIDATION', `The report shows only the selected tasks, and none is selected. ${e.message}`);
        return commandError(ctx, 'INTERNAL', errorText(e));
      }
      const blocked = postAwaitGuards(ctx) ?? driftGuard(ctx);
      if (blocked) return blocked;

      try {
        await fs.writeNewUserBytes(path, report.bytes);
      } catch (e) {
        if (e instanceof ByteWriteError && e.reason === 'create-new') {
          return commandError(ctx, 'VALIDATION', `'${path}' exists now; it did not when the report started. Nothing was written. Choose another path.`);
        }
        const cause = e instanceof ByteWriteError && e.cause !== undefined ? e.cause : e;
        return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Writing to '${path}' failed: ${errorText(cause)}`);
      }
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: {
          path,
          report: kind,
          byteLength: report.bytes.byteLength,
          rows: report.rows,
          language,
          ...(fresh.recomputed ? { recalculated: true } : {}),
          ...(report.missingColumns?.length ? { missingColumns: report.missingColumns } : {}),
        },
      };
    },
  },
];
