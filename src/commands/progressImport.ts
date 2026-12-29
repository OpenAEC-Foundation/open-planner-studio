import { freeze } from 'immer';
import { yieldToEvents } from '@/services/asyncUtil';
import { completeSteps } from '@/utils/collections';
import { prepareProgressImport, type PreparedProgressImport } from '@/state/progressImport';
import type { AppState } from '@/state/appStore';
import type { ProgressConflictChoices, ProgressOverrides } from '@/services/progressImport/types';
import type { Command, CommandContext, CommandResult } from './command';
import { commandError, runEdit } from './runtime';
import { done, filePathParam } from './helpers';
import { fileToolDeps, scopeFor } from './files';
import { ScopeEscapeError } from './fileScopeError';
import { detectDateOrder, finalizeProgressRows } from '@/services/progressImport/sheetValues';
import { PROGRESS_IMPORT_LIMITS, type DateOrder, type ProgressConflictChoice, type ProgressImportPlan, type ProgressSheet, type RawProgressRow } from '@/services/progressImport/types';
import { localTodayIso } from '@/utils/dateUtils';
import { errorText } from '@/utils/errors';

interface RowParam {
  row: number; taskId?: string; wbsCode?: string; name?: string;
  completion?: string; actualStart?: string; actualFinish?: string; exportState?: string;
}

interface ImportParams {
  file?: string; rows?: RowParam[]; dateOrder?: DateOrder;
  matches?: { row: number; taskId: string }[]; keep?: { row: number; value: ProgressConflictChoice }[]; dryRun?: boolean;
}

export type ProgressImportView = Omit<ProgressImportPlan, 'rows'> & { rows: Omit<ProgressImportPlan['rows'][number], 'plannedTask'>[] };

function planView(plan: ProgressImportPlan): ProgressImportView {
  return { ...plan, rows: plan.rows.map(({ plannedTask: _plannedTask, ...row }) => row) };
}

function progressDecisions(p: ImportParams) {
  return {
    matches: new Map(p.matches?.map(m => [m.row, m.taskId])),
    choices: new Map(p.keep?.map(k => [k.row, k.value])),
  };
}

function sheetOfRows(rows: RowParam[], order?: DateOrder): ProgressSheet {
  const rawRows = rows.map((r): RawProgressRow => ({
    rowNumber: r.row,
    ...(r.taskId?.trim() ? { taskId: r.taskId.trim() } : {}),
    ...(r.wbsCode?.trim() ? { wbsCode: r.wbsCode.trim() } : {}),
    ...(r.name !== undefined ? { name: r.name } : {}),
    ...(r.completion !== undefined ? { rawCompletion: r.completion } : {}),
    ...(r.actualStart !== undefined ? { rawActualStart: r.actualStart } : {}),
    ...(r.actualFinish !== undefined ? { rawActualFinish: r.actualFinish } : {}),
    ...(r.exportState !== undefined ? { rawExportState: r.exportState } : {}),
  }));
  return {
    rawRows,
    detectionCells: order ? [] : rows.flatMap((r) => (['actualStart', 'actualFinish'] as const).flatMap((field) => (r[field] === undefined ? [] : [{
      rowNumber: r.row, field, raw: r[field]!, ...(r.taskId?.trim() ? { taskId: r.taskId.trim() } : {}),
    }]))),
  };
}

async function sheetOfFile(ctx: CommandContext, file: string): Promise<ProgressSheet | CommandResult> {
  if (!/\.xlsx$/i.test(file)) return commandError(ctx, 'VALIDATION', `'${file}' is not an .xlsx progress sheet.`);
  const fs = await fileToolDeps.getFs();
  const scope = await scopeFor(ctx, fs, file, 'read');
  if (!scope.ok) return commandError(ctx, 'SCOPE', scope.reason);
  try {
    const escaped = await fs.confine?.(scope.path);
    if (escaped) return commandError(ctx, 'SCOPE', escaped);
    const size = (await fs.stat(scope.path)).size;
    if (size !== undefined && size > PROGRESS_IMPORT_LIMITS.maxBytes) return commandError(ctx, 'VALIDATION', `'${file}' cannot be imported: tooLarge.`);
    const { parseProgressXlsx } = await import('@/services/progressImport/parseProgressXlsx');
    const sheet = await parseProgressXlsx(await fs.readFile(scope.path));
    return sheet.fileIssue ? commandError(ctx, 'VALIDATION', `'${file}' cannot be imported: ${sheet.fileIssue}.`) : sheet;
  } catch (e) {
    return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'VALIDATION', `could not read '${file}': ${errorText(e)}`);
  }
}

const previews = new WeakMap<ImportParams, { prepared: PreparedProgressImport; today: string }>();

export async function previewProgressSheet(
  state: AppState, sheet: ProgressSheet, dateOrder: DateOrder,
  overrides: ProgressOverrides, conflictChoices: ProgressConflictChoices,
  today: string, signal: AbortSignal,
) {
  const params = {
    rows: sheet.rawRows.map(row => ({
      row: row.rowNumber, taskId: row.taskId, wbsCode: row.wbsCode, name: row.name,
      completion: row.rawCompletion, actualStart: row.rawActualStart, actualFinish: row.rawActualFinish, exportState: row.rawExportState,
    })),
    dateOrder,
    matches: [...overrides].map(([row, taskId]) => ({ row, taskId })),
    keep: [...conflictChoices].map(([row, value]) => ({ row, value })),
  };
  freeze(params, true);
  if (signal.aborted) return;
  const rows = finalizeProgressRows(sheetOfRows(params.rows, dateOrder), dateOrder);
  const { matches, choices } = progressDecisions(params);
  const steps = prepareProgressImport(state, rows, matches, { today, conflictChoices: choices, prepareLoad: true });
  let until = performance.now() + 6;
  while (!signal.aborted) {
    const next = steps.next();
    if (next.done) {
      previews.set(params, { prepared: next.value, today });
      return { params, plan: planView(next.value.plan), today };
    }
    if (performance.now() >= until) {
      await yieldToEvents();
      until = performance.now() + 6;
    }
  }
}

const importProgress: Command = {
  id: 'progress.import',
  keywords: ['progress sheet', 'percent complete', 'actual start', 'actual finish', 'xlsx', 'update from site', 'weekly progress'],
  description:
    'Take progress (percent complete, actual start and finish) from a progress sheet: an .xlsx `file` (as the ' +
    'progress export writes it; only in the folders you may open from) or `rows` with the cell texts. Rows match ' +
    'a task by id, else by WBS code; `matches` links other rows. Where both the sheet and the planning changed ' +
    'since the export, `keep` says which wins. `dateOrder` is needed when the dates are ambiguous. `dryRun` ' +
    'shows the plan per row without changing anything.',
  policy: 'edit',
  readsWhen: (params) => (params as ImportParams).dryRun === true,
  params: {
    type: 'object',
    properties: {
      file: filePathParam(),
      rows: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            row: { type: 'integer', minimum: 1, description: 'The sheet row number, used by `matches` and `keep`.' },
            taskId: { type: 'string' }, wbsCode: { type: 'string' }, name: { type: 'string' },
            completion: { type: 'string', description: 'Percent as written, e.g. 40 or 40%.' },
            actualStart: { type: 'string' }, actualFinish: { type: 'string' },
            exportState: { type: 'string', description: 'The hidden export column, as written.' },
          },
          required: ['row'],
          additionalProperties: false,
        },
      },
      dateOrder: { type: 'string', enum: ['dmy', 'mdy'] },
      matches: {
        type: 'array',
        items: { type: 'object', properties: { row: { type: 'integer', minimum: 1 }, taskId: { type: 'string', minLength: 1 } }, required: ['row', 'taskId'], additionalProperties: false },
      },
      keep: {
        type: 'array',
        items: { type: 'object', properties: { row: { type: 'integer', minimum: 1 }, value: { type: 'string', enum: ['app', 'sheet'] } }, required: ['row', 'value'], additionalProperties: false },
      },
      dryRun: { type: 'boolean' },
    },
    additionalProperties: false,
  },
  run: async (params, ctx) => {
    const p = params as ImportParams;
    if ((p.file === undefined) === (p.rows === undefined)) return commandError(ctx, 'VALIDATION', 'Give `file` or `rows`, one of the two.');
    const seen = new Set<number>();
    const repeated = new Set<number>();
    for (const r of p.rows ?? []) (seen.has(r.row) ? repeated : seen).add(r.row);
    if (repeated.size > 0) return commandError(ctx, 'VALIDATION', `Row number(s) ${[...repeated].join(', ')} occur more than once; each row needs its own \`row\`.`);
    const cached = previews.get(p);
    let prepared: PreparedProgressImport;
    if (cached) {
      if (cached.today !== localTodayIso() || !cached.prepared.current(ctx.app.store.getState())) {
        return commandError(ctx, 'VALIDATION', 'The planning or the date changed. Check the refreshed preview and try again.');
      }
      prepared = cached.prepared;
    } else {
      const sheet = p.file !== undefined ? await sheetOfFile(ctx, p.file) : sheetOfRows(p.rows!, p.dateOrder);
      if ('ok' in sheet) return sheet;
      const detected = detectDateOrder(sheet.detectionCells, ctx.app.store.getState().tasks);
      const order = p.dateOrder ?? (detected.order === 'ambiguous' ? null : detected.order);
      if (!order) {
        const [dmy, mdy] = detected.order === 'ambiguous' ? detected.sampleAlternatives : ['', ''];
        return commandError(ctx, 'VALIDATION', `The dates are ambiguous ('${detected.order === 'ambiguous' ? detected.sample : ''}' is ${dmy} as dmy, ${mdy} as mdy): give \`dateOrder\`.`);
      }
      const rows = finalizeProgressRows(sheet, order);
      const { matches: overrides, choices } = progressDecisions(p);
      const opts = { today: localTodayIso(), conflictChoices: choices };
      const state = ctx.app.store.getState();
      if (p.dryRun) return done(ctx, planView(state.previewProgressImport(rows, overrides, opts)));
      prepared = completeSteps(prepareProgressImport(state, rows, overrides, opts));
    }
    const preview = prepared.plan;
    if (preview.unresolvedConflictCount > 0) {
      const open = preview.rows.filter((r) => r.conflicts && !r.conflictChoice).map((r) => r.rowNumber);
      return commandError(ctx, 'VALIDATION', `Rows ${open.join(', ')} changed both in the sheet and in the planning since the export: say per row which wins with \`keep\`. Nothing was changed.`);
    }
    return runEdit(ctx, () => {
      ctx.app.store.getState().commitProgressImport(prepared);
      return { data: planView(preview) };
    });
  },
};

export const progressImportCommands: Command[] = [importProgress];
