import type { Command, CommandContext, CommandResult } from './command';
import { commandError, runEdit } from './runtime';
import { done } from './helpers';
import { fileToolDeps, scopeFor } from './files';
import { ScopeEscapeError } from './fileScopeError';
import { PROGRESS_IMPORT_LIMITS, type DateOrder } from '@/services/progressImport/types';
import { suggestMapping, suggestTarget, textRole, validMapping, weeklyFields } from '@/services/weekly/mapping';
import { readWeeklySheet, weeklySheet, type WeeklySheet } from '@/services/weekly/sheet';
import { applyWeekly, isApplicable, previewWeekly, type Applicable, type Change } from '@/state/weeklyUpdate';
import type { CustomFieldDef } from '@/types/structure';
import { errorText } from '@/utils/errors';
import { extensionOf } from '@/utils/filePath';

type ApplicableKind = Applicable['kind'];

interface WeeklyParams {
  file?: string; headers?: string[]; cells?: string[][];
  key?: number | string; target?: string; columns?: string[]; dateOrder?: DateOrder;
  take?: { key: string; kind: ApplicableKind }[]; dryRun?: boolean;
}

const COLUMN_ROLES = ['', 'name', 'start', 'finish'];

async function sheetOfFile(ctx: CommandContext, file: string): Promise<WeeklySheet | CommandResult> {
  const extension = extensionOf(file);
  if (extension !== 'xlsx' && extension !== 'csv') return commandError(ctx, 'VALIDATION', `'${file}' is not an .xlsx or .csv weekly list.`);
  const fs = await fileToolDeps.getFs();
  const scope = await scopeFor(ctx, fs, file, 'read');
  if (!scope.ok) return commandError(ctx, 'SCOPE', scope.reason);
  try {
    const escaped = await fs.confine?.(scope.path);
    if (escaped) return commandError(ctx, 'SCOPE', escaped);
    const size = (await fs.stat(scope.path)).size;
    if (size !== undefined && size > PROGRESS_IMPORT_LIMITS.maxBytes) return commandError(ctx, 'VALIDATION', `'${file}' cannot be imported: tooLarge.`);
    return await readWeeklySheet(extension === 'xlsx'
      ? { name: file, content: '', bytes: await fs.readFile(scope.path) }
      : { name: file, content: await fs.readTextFile(scope.path) });
  } catch (e) {
    return commandError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'VALIDATION', `could not read '${file}': ${errorText(e)}`);
  }
}

function sheetOfCells(ctx: CommandContext, headers: string[], rows: string[][]): WeeklySheet | CommandResult {
  if (headers.some(header => !header.trim())) return commandError(ctx, 'VALIDATION', 'Every header needs a name.');
  try {
    return weeklySheet('', [headers, ...rows].map((cells, i) => ({ number: i + 1, cells })));
  } catch {
    return commandError(ctx, 'VALIDATION', 'The list needs unique, non-empty headers and at least one row, with no row longer than the headers.');
  }
}

function fieldRole(role: string, fields: CustomFieldDef[], added: CustomFieldDef[]): string | undefined {
  if (role.startsWith('text:')) return fields.some(field => textRole(field) === role) ? role : undefined;
  const name = role.startsWith('field:') ? role.slice('field:'.length) : role;
  const existing = fields.filter(field => field.name === name);
  if (existing.length) return existing.length === 1 ? textRole(existing[0]) : undefined;
  const fresh = added.find(field => field.name === name);
  return fresh && textRole(fresh);
}

function changeView(change: Change, labels: Map<string, string>) {
  return {
    kind: change.kind, key: change.key, name: change.name,
    ...(change.number ? { row: change.number } : {}),
    ...(change.kind === 'blocked' ? { reason: change.reason } : {}),
    differences: change.differences.map(({ role, ...diff }) => ({ field: labels.get(role) ?? role, ...diff })),
  };
}

const importWeekly: Command = {
  id: 'weekly.import',
  keywords: ['weekly list', 'weekly update', 'site list', 'xlsx', 'csv', 'update dates from list', 'new tasks from list', 'weeklijst'],
  description:
    'Update the planning from a weekly list: an .xlsx or .csv `file` (only in the folders you may open from) or ' +
    '`headers` with `cells` (one list of cell texts per row). `key` is the column (index or header) that matches a task by `target`: ' +
    '"wbs" or a text field. `columns` gives per header what it fills: "", "name", "start", "finish" or a text field ' +
    '("field:<name>", or "text:<id>"; a plain name works when it is not one of the roles); a header without a field ' +
    'of that name can fill a new text field of that name. ' +
    'Omitted, `key`, `target` and `columns` are guessed from the headers. Ambiguous dates need `dateOrder`. ' +
    'New rows become tasks, changed dates and texts update tasks. `dryRun` shows the changes without changing ' +
    'anything; `take` picks which changes to apply by key and kind (omitted: all that can be applied).',
  policy: 'edit',
  readsWhen: (params) => (params as WeeklyParams).dryRun === true,
  params: {
    type: 'object',
    properties: {
      file: { type: 'string', minLength: 1 },
      headers: { type: 'array', minItems: 1, items: { type: 'string' } },
      cells: { type: 'array', minItems: 1, items: { type: 'array', items: { type: 'string' } } },
      key: { type: ['integer', 'string'], description: 'Column index (from 0) or header.' },
      target: { type: 'string', minLength: 1, description: '"wbs", or a text field: "field:<name>", "text:<id>" or its name.' },
      columns: { type: 'array', items: { type: 'string' }, description: 'One role per header, in header order.' },
      dateOrder: { type: 'string', enum: ['dmy', 'mdy'] },
      take: {
        type: 'array',
        items: {
          type: 'object',
          properties: { key: { type: 'string' }, kind: { type: 'string', enum: ['added', 'dates', 'text'] } },
          required: ['key', 'kind'],
          additionalProperties: false,
        },
      },
      dryRun: { type: 'boolean' },
    },
    additionalProperties: false,
  },
  run: async (params, ctx) => {
    const p = params as WeeklyParams;
    if ((p.file === undefined) === (p.headers === undefined) || (p.headers === undefined) !== (p.cells === undefined)) {
      return commandError(ctx, 'VALIDATION', 'Give `file`, or `headers` with `cells`.');
    }
    const sheet = p.file !== undefined ? await sheetOfFile(ctx, p.file) : sheetOfCells(ctx, p.headers!, p.cells!);
    if ('ok' in sheet) return sheet;
    const { headers } = sheet;
    const state = ctx.app.store.getState();
    const { fields, added } = weeklyFields(headers, state.customFieldDefs);
    const suggested = suggestMapping(headers, fields, added);
    const key = typeof p.key === 'string' ? headers.indexOf(p.key) : p.key ?? suggested.key;
    if (!(key >= 0 && key < headers.length)) {
      return commandError(ctx, 'VALIDATION', `Choose the key column with \`key\`: one of ${headers.map(h => `'${h}'`).join(', ')}.`);
    }
    if (p.columns && p.columns.length !== headers.length) {
      return commandError(ctx, 'VALIDATION', `\`columns\` needs one role per header (${headers.length}).`);
    }
    const target = p.target === undefined ? (p.key === undefined ? suggested.target : suggestTarget(headers, key, fields, added)) : p.target === 'wbs' ? 'wbs' : fieldRole(p.target, fields, added);
    if (!target) return commandError(ctx, 'VALIDATION', 'Choose `target`: "wbs" or one text field (by its unique name or "text:<id>").');
    const columns = p.columns?.map((role, i) => i === key ? '' : COLUMN_ROLES.includes(role) ? role : fieldRole(role, fields, added)) ?? suggested.columns;
    const unknown = columns.flatMap((role, i) => role === undefined ? [p.columns![i]] : []);
    if (unknown.length) return commandError(ctx, 'VALIDATION', `No single text field can take ${unknown.map(r => `'${r}'`).join(', ')}.`);
    const mapping = { key, target, columns: columns as string[] };
    if (!validMapping(mapping, [...fields, ...added])) {
      return commandError(ctx, 'VALIDATION', 'Each role may be used once, and the key column\'s target may not be filled by another column.');
    }
    const plan = previewWeekly(state, sheet, mapping, added, p.dateOrder ?? '');
    const labels = new Map([...fields, ...added].map(field => [textRole(field), field.name]));
    const view = {
      headers, key: headers[key], target: labels.get(target) ?? target,
      columns: mapping.columns.map(role => labels.get(role) ?? role),
      changes: plan.changes.map(change => changeView(change, labels)),
    };
    if (p.dryRun) return done(ctx, view);
    const id = (change: { key: string; kind: ApplicableKind }) => `${change.kind}:${change.key}`;
    const applicable = plan.changes.filter(isApplicable);
    const taken = p.take && new Set(p.take.map(id));
    const rows = taken ? applicable.filter(change => taken.has(id(change))) : applicable;
    const offered = new Set(applicable.map(id));
    const gone = (p.take ?? []).filter(change => !offered.has(id(change)));
    if (gone.length) {
      return commandError(ctx, 'VALIDATION', `No ${gone.map(c => `${c.kind} change for '${c.key}'`).join(', ')} in the list as it compares now: compare again with \`dryRun\`. Nothing was changed.`);
    }
    if (!rows.length) return commandError(ctx, 'VALIDATION', 'No change to apply was chosen. Nothing was changed.');
    const wasEmpty = !state.tasks.length;
    const result = runEdit(ctx, () => {
      applyWeekly(ctx.app, plan, rows);
      return { data: { ...view, applied: rows.length } };
    }, { calculate: true });
    if (result.ok && wasEmpty) ctx.app.store.getState().requestFitToProject('automatic');
    return result;
  },
};

export const weeklyImportCommands: Command[] = [importWeekly];
