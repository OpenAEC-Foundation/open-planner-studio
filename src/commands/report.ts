import { errorText } from '@/utils/errors';
import { extensionOf } from '@/utils/filePath';
import { localTodayIso } from '@/utils/dateUtils';
import { latestReportSettings, type ReportSettings } from '@/utils/reportSettings';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { Layout } from '@/types/view';
import type { ReportTranslations } from '@/services/print/ganttReportOptions';
import { buildGanttReport, EmptyGanttReportError } from '@/services/print/ganttReport';
import { documentReportZones, studioSettingsOf } from '@/services/print/studioSettings';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { checkScope, fileToolDeps, type McpFileFs } from './files';
import { ScopeEscapeError } from './fileScopeError';
import { ensureFreshSchedule } from './freshness';
import { buildEnvelope, commandError, driftGuard, postAwaitGuards } from './runtime';
import type { Command, CommandResult } from './command';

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

export const reportCommands: Command[] = [
  {
    id: 'report.pdf',
    keywords: ['print', 'gantt chart', 'paper', 'plot', 'handout', 'share'],
    description: 'Write the Gantt report of the active document as a PDF, with the settings of the Report Studio. '
      + 'Writes only a new file.',
    policy: 'write',
    params: {
      type: 'object',
      properties: {
        path: { type: 'string', pattern: '\\S', description: 'Absolute, or starting with ~; ends in .pdf.' },
        language: { type: 'string', enum: [...LOCALES], description: 'Language of the report texts. Omitted: the language of the app.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    run: async (args, ctx): Promise<CommandResult> => {
      const raw = args as { path: string; language?: Locale };
      if (extensionOf(raw.path.trim()) !== 'pdf') return commandError(ctx, 'VALIDATION', 'Choose a path ending in .pdf.');
      const fresh = ensureFreshSchedule(ctx.app);
      if (fresh.error) return commandError(ctx, 'VALIDATION', `The schedule cannot be calculated, so there is no report: ${fresh.error}`);

      let fs: McpFileFs;
      let path: string;
      try {
        fs = await fileToolDeps.getFs();
        const scope = checkScope(await fs.homeDir(), raw.path);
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

      let report: Awaited<ReturnType<typeof buildGanttReport>>;
      let language: string;
      try {
        const [tr, ownLayouts] = await Promise.all([reportToolDeps.translations(raw.language), reportToolDeps.ownLayouts()]);
        language = tr.language;
        const blocked = postAwaitGuards(ctx) ?? driftGuard(ctx);
        if (blocked) return blocked;
        const state = ctx.app.store.getState();
        report = await buildGanttReport({
          state, settings: studioSettingsOf(reportToolDeps.settings(), documentReportZones(state)), ownLayouts, tr, today: localTodayIso(),
        });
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
          byteLength: report.bytes.byteLength,
          rows: report.rows,
          language,
          ...(fresh.recomputed ? { recalculated: true } : {}),
          ...(report.missingColumns.length > 0 ? { missingColumns: report.missingColumns } : {}),
        },
      };
    },
  },
];
