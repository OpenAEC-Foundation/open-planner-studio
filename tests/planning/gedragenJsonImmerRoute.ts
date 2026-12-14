import { produce } from 'immer';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { generatedJsonArgs, survivingUnreadableJsonWith, writeIFC, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { unescapeStepQuotes } from '@/services/ifc/stepLexical';
import { decodeStepText } from '@/services/ifc/stepText';
import type { UnreadableOpsJson } from '@/services/importTypes';
import { openInStore } from './ifcAppRoute';

const IMMER_STATE = Symbol.for('immer-state');
const JSON_PROPS = /(IFCPROPERTYSINGLEVALUE\('(?:structure|Notes|Links|LibraryOrigin)',\$,IFCTEXT\(')((?:[^']|'')*)('\),\$\))/g;
const OPS_APP = /IFCAPPLICATION\((#\d+),'[^']*','Open Planner Studio','OPS'\)/;

const marks = (entries: readonly UnreadableOpsJson[] | null | undefined) =>
  entries?.flatMap(entry => entry.values.map(v => `${v.pset}.${v.name}:${v.owners.join('|')}:${v.superseded ? 'vervangen' : 'gedragen'}`)) ?? [];

export interface ImmerMarkingRun {
  readonly privateFields: boolean;
  readonly carried: number;
  readonly steps: readonly { readonly label: string; readonly marking: readonly string[]; readonly reference: readonly string[]; readonly error?: string }[];
}

export async function markingWithImmer(): Promise<ImmerMarkingRun> {
  let privateFields = true;
  produce({ probe: {} }, draft => {
    const state = (draft as unknown as Record<symbol, Record<string, unknown>>)[IMMER_STATE];
    privateFields = 'base_' in state && 'copy_' in state;
  });
  const g = generateBenchmarkProject(120, { seed: 0x5eed }) as unknown as WriteIFCInput;
  const leaves = g.tasks.filter(task => task.childIds.length === 0);
  const noted = leaves.slice(0, 3).map(task => task.id);
  const other = leaves.slice(3, 6).map(task => task.id);
  const tasks = g.tasks.map(task => (noted.includes(task.id) ? { ...task, notes: [{ id: 'n0', text: 'C:\\map\\', done: false }] } : task));
  const activityCodeTypes = [{ id: 'act-0', name: 'Fase', values: [{ id: 'v0', code: 'RUW', description: 'C:\\Site\\', color: '#aabbcc' }] }];
  const written = writeIFC({ ...g, tasks, activityCodeTypes, customFieldDefs: [{ id: 'cfd-0', name: 'Opmerking', type: 'text' }] })
    .replace(JSON_PROPS, (_, open: string, body: string, close: string) => open + decodeStepText(unescapeStepQuotes(body)).replace(/'/g, "''") + close)
    .replace(OPS_APP, (_, org: string) => `IFCAPPLICATION(${org},'0.1','Open Planner Studio','OPS')`);
  const end = written.lastIndexOf('ENDSEC;');
  const content = written.slice(0, end) + "#99001=IFCAPPLICATION(#4,'2026','Revit','REVIT');\n" + written.slice(end);
  const { store, snapshot } = await openInStore(new TextEncoder().encode(content), 'plan.ifc', { ifcForeignContent: false });
  const carried = marks(store.getState().ifcUnreadableJson).length;
  const actions: [string, () => void][] = [
    ['naam van een andere taak', () => store.getState().updateTask(other[0], { name: 'Nieuw' })],
    ['notitie van een gedragen taak', () => store.getState().updateTask(noted[0], { notes: [{ id: 'n0', text: 'Nieuw', done: true }] })],
    ['zelfde notitie terug', () => store.getState().updateTask(noted[1], { notes: [{ id: 'n0', text: 'C:\\map\\', done: false }] })],
    ['nog een andere taak', () => store.getState().updateTask(other[1], { name: 'Weer' })],
    ['code hernoemd', () => store.getState().renameActivityCodeType(store.getState().activityCodeTypes[0].id, 'Fase 2')],
    ['notitie van de derde taak', () => store.getState().updateTask(noted[2], { notes: [] })],
  ];
  const steps: { label: string; marking: string[]; reference: string[]; error?: string }[] = [];
  for (const [label, act] of actions) {
    const before = store.getState().ifcUnreadableJson;
    try {
      act();
    } catch (error) {
      steps.push({ label, marking: [], reference: [], error: String(error) });
      continue;
    }
    const reference = survivingUnreadableJsonWith(before ?? undefined, true, generatedJsonArgs(snapshot(store) as unknown as WriteIFCInput));
    steps.push({ label, marking: marks(store.getState().ifcUnreadableJson), reference: marks(reference) });
  }
  return { privateFields, carried, steps };
}
