import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MergeNeedsPhase2Error, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { encodeStepText } from '@/services/ifc/ifcPsets';
import { openInStore } from './ifcAppRoute';

export const FILE_FAMILIES = ['model', 'pset'] as const;
export const HISTORY_KINDS = ['eigen-0.1', 'eigen-0.2', 'gedeeld-0.1', 'gedeeld-0.2'] as const;
export const RECORD_STATES = ['ongewijzigd', 'bewerkt', 'hernoemd', 'nieuw'] as const;
export const MATRIX_TEXTS = [
  { label: 'gewoon', before: 'Metselwerk', after: 'Metselwerk B' },
  { label: 'twee-regels', before: 'Regel een\nRegel twee', after: 'Regel een\nRegel drie' },
  { label: 'S-escape', before: 'Cable \\S\\', after: 'Kabel \\S\\' },
  { label: 'X2-escape', before: 'Kabel \\X2\\2014\\X0\\ A', after: 'Kabel \\X2\\2014\\X0\\ B' },
  { label: 'hekje-getal', before: 'Crew #123450\nploeg', after: 'Crew #123451\nploeg' },
  { label: 'backslash', before: 'a\\b', after: 'a\\c' },
  { label: 'accenten', before: 'Café', after: 'Café façade' },
] as const;

export type FileFamily = typeof FILE_FAMILIES[number];
export type HistoryKind = typeof HISTORY_KINDS[number];
export type RecordState = typeof RECORD_STATES[number];
export interface MatrixCase {
  readonly id: string; readonly family: FileFamily; readonly history: HistoryKind; readonly state: RecordState; readonly text: typeof MATRIX_TEXTS[number];
}
export interface MatrixReading { readonly project: string; readonly name: string; readonly description: string; readonly added: string | null }
export type MatrixOpen = MatrixReading | { readonly blocked: string };
export type MatrixRound =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly histories: readonly number[]; readonly aan: MatrixOpen; readonly uit: MatrixOpen }
  | { readonly ok: false; readonly refusal: string };
export interface MatrixOutcome { readonly id: string; readonly opened: MatrixReading; readonly first: MatrixRound; readonly second?: MatrixRound }

export const MATRIX_TASK = 63;
export const RENAME_FIXTURE = 'tests/fixtures/historie-matrix/showcase-taak-63-eigen-history.ifc';
export const MATRIX_OTHER_EDIT = 'Andere bewerking';
export const MATRIX_SECOND_EDIT = 'Tweede opslag';

const FAMILY = {
  model: { file: 'tests/fixtures/ifc-foreign/eigen-plus-model-oud-dubbel.ifc', task: 9282, own: 9310, shared: 9282, app: 9281 },
  pset: { file: RENAME_FIXTURE, task: 6, own: 6, shared: 6, app: 5 },
} as const;

export function historyMatrixCases(): MatrixCase[] {
  return FILE_FAMILIES.flatMap(family => HISTORY_KINDS.flatMap(history => RECORD_STATES.flatMap(state => MATRIX_TEXTS.map(text => ({
    id: `${family}|${history}|${state}|${text.label}`, family, history, state, text,
  })))));
}

export const matrixHistoryOf = (c: MatrixCase): number => (c.history.startsWith('eigen') ? FAMILY[c.family].own : FAMILY[c.family].shared);

const stepString = (value: string, literal: boolean) => `'${literal ? value.replace(/'/g, "''") : encodeStepText(value)}'`;

export function matrixSource(root: string, c: MatrixCase): string {
  const family = FAMILY[c.family];
  const literal = c.history.endsWith('0.1');
  const own = c.history.startsWith('eigen');
  let content = readFileSync(join(root, family.file), 'utf8');
  const sure = (next: string) => {
    if (next === content) throw new Error(`${c.id}: de bron heeft niet de verwachte vorm`);
    content = next;
  };
  if (literal) sure(content.replace(new RegExp(`^(#${family.app}=IFCAPPLICATION\\(#\\d+,)'0\\.2',`, 'm'), "$1'0.1',"));
  if (c.family === 'model' && own) {
    sure(content.replace(/\nENDSEC;\s*\nEND-ISO-10303-21;/,
      `\n#${family.own}=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794300000,#9279,#9281,1794300000);\nENDSEC;\nEND-ISO-10303-21;`));
  } else if (c.family === 'model') {
    sure(content.replace('#9282=IFCOWNERHISTORY(#9279,#9281,$,.NOCHANGE.,$,$,$,1794225600);',
      '#9282=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794225600,#9279,#9281,1794225600);'));
  } else if (!own) {
    sure(content.replace(/^(#\d+=IFC\w+\('[^']*',)#90010,/gm, '$1#6,').replace(/^#90010=IFCOWNERHISTORY\(.*\n/m, ''));
  }
  const value = stepString(c.text.before, literal);
  sure(content.replace(new RegExp(`^(#${MATRIX_TASK}=IFCTASK\\('[^']*',)#${family.task},'Build masonry walls',\\$,`, 'm'),
    (_, head: string) => `${head}#${matrixHistoryOf(c)},${value},${value},`));
  return content;
}

export function expectedReading(c: MatrixCase, opened: MatrixReading): MatrixReading {
  const { after } = c.text;
  return {
    project: c.state === 'ongewijzigd' ? MATRIX_OTHER_EDIT : opened.project,
    name: c.state === 'hernoemd' ? after : opened.name,
    description: c.state === 'bewerkt' ? after : opened.description,
    added: c.state === 'nieuw' ? after : null,
  };
}

export const ownerHistoryIds = (content: string): number[] => (content.match(/^#\d+(?==IFCOWNERHISTORY\()/gm) ?? []).map(id => Number(id.slice(1)));

type Opened = Awaited<ReturnType<typeof openInStore>>;
type Saved = { ok: true; bytes: Uint8Array } | { ok: false; refusal: string };

async function attempt(opened: Opened): Promise<Saved> {
  try {
    const { ifcSource, ...domain } = opened.snapshot(opened.store);
    const prepared = await prepareIfcWrite(structuredClone(domain), ifcSource!);
    return { ok: true, bytes: prepared.bytes };
  } catch (error) {
    if (error instanceof MergeNeedsPhase2Error) return { ok: false, refusal: error.message };
    throw error;
  }
}

function reading(opened: Opened, taskId: string, addedId: string | undefined): MatrixReading {
  const state = opened.store.getState();
  const task = state.tasks.find(t => t.id === taskId);
  return {
    project: state.project.description,
    name: task?.name ?? '(ontbreekt)',
    description: task?.description ?? '(ontbreekt)',
    added: addedId === undefined ? null : state.tasks.find(t => t.id === addedId)?.name ?? '(ontbreekt)',
  };
}

async function reopen(bytes: Uint8Array, foreign: boolean, taskId: string, addedId: string | undefined): Promise<MatrixOpen> {
  try {
    return reading(await openInStore(bytes, 'bron.ifc', { ifcForeignContent: foreign }), taskId, addedId);
  } catch (error) {
    const reason = (error as { reason?: unknown }).reason;
    if (typeof reason === 'string') return { blocked: reason };
    throw error;
  }
}

async function round(sourceHistories: readonly number[], taskId: string, addedId: string | undefined, saved: Saved): Promise<MatrixRound> {
  if (!saved.ok) return saved;
  const present = new Set(ownerHistoryIds(new TextDecoder().decode(saved.bytes)));
  return {
    ok: true, bytes: saved.bytes, histories: sourceHistories.filter(id => present.has(id)),
    aan: await reopen(saved.bytes, true, taskId, addedId), uit: await reopen(saved.bytes, false, taskId, addedId),
  };
}

export async function runMatrixCase(root: string, c: MatrixCase): Promise<MatrixOutcome> {
  const content = matrixSource(root, c);
  const bytes = new TextEncoder().encode(content);
  const sourceHistories = ownerHistoryIds(content);
  const opened = await openInStore(bytes);
  const task = opened.store.getState().tasks.find(t => t.name === c.text.before);
  if (!task) throw new Error(`${c.id}: na openen geen taak met de naam ${JSON.stringify(c.text.before)}`);
  const before = reading(opened, task.id, undefined);
  const s = opened.store.getState();
  let addedId: string | undefined;
  if (c.state === 'ongewijzigd') s.setProject({ description: MATRIX_OTHER_EDIT });
  else if (c.state === 'bewerkt') s.updateTask(task.id, { description: c.text.after });
  else if (c.state === 'hernoemd') s.updateTask(task.id, { name: c.text.after });
  else addedId = s.addTask({ name: c.text.after });
  const first = await round(sourceHistories, task.id, addedId, await attempt(opened));
  if (!first.ok) return { id: c.id, opened: before, first };
  const reopened = await openInStore(first.bytes);
  reopened.store.getState().setProject({ description: MATRIX_SECOND_EDIT });
  const second = await round(sourceHistories, task.id, addedId, await attempt(reopened));
  return { id: c.id, opened: before, first, second };
}

export function withoutBytes(outcome: MatrixOutcome): unknown {
  const strip = (r: MatrixRound | undefined) => (r === undefined ? undefined : r.ok ? { ok: true, histories: r.histories, aan: r.aan, uit: r.uit } : r);
  return { id: outcome.id, opened: outcome.opened, first: strip(outcome.first), ...(outcome.second ? { second: strip(outcome.second) } : {}) };
}
