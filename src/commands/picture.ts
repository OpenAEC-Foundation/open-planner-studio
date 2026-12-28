import { LOCALES, type Locale } from '@/i18n/locales';
import { drawGanttReportPage, NoSuchPageError } from '@/services/print/ganttReportPage';
import { EmptyGanttReportError } from '@/services/print/ganttReport';
import { bytesToBase64 } from '@/utils/houseStyle';
import { errorText } from '@/utils/errors';
import type { Command, CommandPicture, CommandResult } from './command';
import { done, NO_PARAMS } from './helpers';
import { ganttReportInput, reportToolDeps } from './report';
import { buildEnvelope, commandError, freshenScheduleForRead } from './runtime';
import { screen } from './screen';

function pngPicture(data: string): CommandPicture {
  return { data, mediaType: 'image/png' };
}

export const pictureCommands: Command[] = [
  {
    id: 'document.preview',
    keywords: ['page', 'look', 'see', 'render', 'gantt chart', 'png'],
    description: 'See one page of the Gantt report of the active document as a picture, with the settings of the Report Studio: '
      + 'the page that report.pdf writes. `pages` says how many there are.',
    policy: 'read',
    params: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, description: 'The page, from 1. Omitted: the first.' },
        language: { type: 'string', enum: [...LOCALES], description: 'Language of the report texts. Omitted: the language of the app.' },
      },
      additionalProperties: false,
    },
    run: async (params, ctx): Promise<CommandResult> => {
      const { page = 1, language } = params as { page?: number; language?: Locale };
      const [tr, ownLayouts] = await Promise.all([reportToolDeps.translations(language), reportToolDeps.ownLayouts()]);
      const fresh = freshenScheduleForRead(ctx);
      if (fresh.error) return commandError(ctx, 'VALIDATION', `The schedule cannot be calculated, so there is no report: ${fresh.error}`);
      const envelope = { ...buildEnvelope(ctx), ...(fresh.recomputed ? { scheduleRecalculated: true as const } : {}) };
      try {
        const { png, missingColumns, missingCharacters, ...drawn } = await drawGanttReportPage(ganttReportInput(ctx.app.store.getState(), tr, ownLayouts), page);
        return {
          ok: true,
          envelope,
          data: {
            ...drawn,
            language: tr.language,
            ...(missingColumns.length ? { missingColumns } : {}),
            ...(missingCharacters.length ? { note: `The report fonts have no letters for ${missingCharacters.slice(0, 8).join(' ')}; they are left out of this picture.` } : {}),
          },
          image: pngPicture(bytesToBase64(png)),
        };
      } catch (e) {
        if (e instanceof NoSuchPageError) return commandError(ctx, 'VALIDATION', e.message);
        if (e instanceof EmptyGanttReportError) return commandError(ctx, 'VALIDATION', `The report shows only the selected tasks, and none is selected. ${e.message}`);
        return commandError(ctx, 'INTERNAL', `The page could not be drawn: ${errorText(e)}`);
      }
    },
  },
  {
    id: 'app.screenshot',
    keywords: ['capture', 'screen', 'look', 'see', 'png'],
    description: 'See the window of the app as the user sees it, as a picture. document.preview shows the report instead, also without a window.',
    policy: 'none',
    needsApp: true,
    params: NO_PARAMS,
    run: async (_params, ctx) => {
      const { data, width, height } = await screen().picture();
      const answer = done(ctx, { width, height });
      return answer.ok ? { ...answer, image: pngPicture(data) } : answer;
    },
  },
];
