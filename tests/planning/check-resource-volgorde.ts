// De volgorde van de resources bij een taak, zoals de planner haar ziet, overleeft opslaan en heropenen.
// IFC draagt `task.resourceIds` niet; de lezer bouwt het op uit de volgorde van de toewijzingen (`reconstructResourceIds`).
// Daarom moet de app dezelfde regel volgen: `resourceIds` is de volgorde van de toewijzingen van de taak in
// `s.assignments`, en een verplaatste toewijzing sluit achteraan aan bij haar nieuwe taak.
// Elke route: de knop Verplaatsen in het toewijzingenpaneel (`moveAssignment`), MCP (`draft.moveAssignment`),
// slepen of inspringen onder een taak met toewijzingen (de fasevraag met Verplaatsen), wissen bij een dubbele resource,
// plakken en een extensie die een project laadt. Gewone IFC (flags uit) en de merge-route (flag aan, bonsai-4d.ifc).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { AppState } from '@/state/appStoreFactory';
import type { ResourceAssignment } from '@/types/resource';
import { loadStore, openInStore, storeEdit } from './ifcAppRoute';
import { ROOT } from './ifcBonsaiPin';
import { cloneDomain, openForeign, tryMerge, type Domain } from './ifcMergeKern';
import { createCheckKit } from './checkKit';

const { eq, finish } = createCheckKit();

type View = Pick<AppState, 'tasks' | 'resources' | 'assignments'>;

function shown(v: View): string[] {
  const name = (id: string) => v.resources.find(r => r.id === id)?.name ?? `?${id}`;
  const byTask = new Map<string, ResourceAssignment[]>();
  for (const a of v.assignments) byTask.set(a.taskId, [...(byTask.get(a.taskId) ?? []), a]);
  return v.tasks
    .filter(t => t.resourceIds.length > 0 || byTask.has(t.id))
    .map(t => `${t.name}: resourceIds=${t.resourceIds.map(name).join(',')} paneel=${(byTask.get(t.id) ?? []).map(a => name(a.resourceId)).join(',')}`)
    .sort();
}

function consistent(label: string, v: View): void {
  const name = (id: string) => v.resources.find(r => r.id === id)?.name ?? `?${id}`;
  const drift = v.tasks.flatMap((t) => {
    const fromAssignments = [...new Set(v.assignments.filter(a => a.taskId === t.id).map(a => a.resourceId))];
    return fromAssignments.join() === t.resourceIds.join() ? []
      : [`${t.name}: resourceIds=${t.resourceIds.map(name).join(',')} toewijzingen=${fromAssignments.map(name).join(',')}`];
  });
  eq(`${label}: in de sessie volgt resourceIds de toewijzingen`, drift, []);
}

async function reopenedOrdinary(state: AppState): Promise<View> {
  const { buildWriteIFCInput } = await loadStore();
  const bytes = new TextEncoder().encode(writeIFC(buildWriteIFCInput(state, 'merge')));
  const { store } = await openInStore(bytes, 'opgeslagen.ifc', {});
  return store.getState();
}

async function ordinaryRoundTrip(label: string, state: AppState, want?: string[]): Promise<void> {
  consistent(label, state);
  const before = shown(state);
  if (want) eq(`${label}: wat de planner ziet`, before, want);
  eq(`${label}: na gewoon opslaan en heropenen dezelfde volgorde`, shown(await reopenedOrdinary(state)), before);
}

async function freshStore() {
  const { createAppStoreContext } = await loadStore();
  const context = createAppStoreContext();
  return context;
}

const LABOR = { description: '', type: 'LABOR' as const, maxUnits: 1 };

async function twoTasks() {
  const context = await freshStore();
  const s = () => context.store.getState();
  const t1 = s().addTask({ name: 'T1' });
  const t2 = s().addTask({ name: 'T2' });
  const r = s().addResource({ name: 'R', ...LABOR });
  const q = s().addResource({ name: 'Q', ...LABOR });
  s().assignResource(t1, r, 1);
  s().assignResource(t2, q, 1);
  const x = s().assignments.find(a => a.taskId === t1)!.id;
  return { context, s, t1, t2, r, q, x };
}

{
  const { s, t2, x } = await twoTasks();
  eq('paneel: verplaatsen lukt', s().moveAssignment(x, t2), true);
  await ordinaryRoundTrip('paneel: R van T1 naar T2, waar Q al stond', s(), ['T2: resourceIds=Q,R paneel=Q,R']);
}

{
  const { context, s, t2, x } = await twoTasks();
  const { createMcpTransactions } = await import('@/state/runtime/createMcpTransactions');
  const tx = createMcpTransactions(context);
  eq('MCP: verplaatsen lukt', tx.run(() => { tx.draft.moveAssignment(x, t2); }).ok, true);
  await ordinaryRoundTrip('MCP: R van T1 naar T2, waar Q al stond', s(), ['T2: resourceIds=Q,R paneel=Q,R']);
}

{
  const context = await freshStore();
  const s = () => context.store.getState();
  const p = s().addTask({ name: 'P' });
  const c = s().addTask({ name: 'C' });
  const r = s().addResource({ name: 'R', ...LABOR });
  const q = s().addResource({ name: 'Q', ...LABOR });
  const w = s().addResource({ name: 'W', ...LABOR });
  s().assignResource(p, r, 1);
  s().assignResource(p, w, 1);
  s().assignResource(c, q, 1);
  s().moveTaskTo(c, { parentId: p, childIndex: 0 }, { phaseAssignments: 'move' });
  eq('slepen: C staat onder P', s().tasks.find(t => t.id === c)?.parentId, p);
  await ordinaryRoundTrip('slepen: C onder P, de toewijzingen van P gaan mee naar C', s(), ['C: resourceIds=Q,R,W paneel=Q,R,W']);
}

{
  const context = await freshStore();
  const s = () => context.store.getState();
  const t = s().addTask({ name: 'T' });
  const r = s().addResource({ name: 'R', ...LABOR });
  const q = s().addResource({ name: 'Q', ...LABOR });
  s().assignResource(t, r, 1);
  s().assignResource(t, q, 1);
  context.store.setState((st) => { st.assignments.push({ id: 'asgn-dubbel', taskId: t, resourceId: r, unitsPerDay: 0.5 }); });
  const { buildWriteIFCInput } = await loadStore();
  const opened = await openInStore(new TextEncoder().encode(writeIFC(buildWriteIFCInput(s(), 'merge'))), 'dubbel.ifc', {});
  const o = () => opened.store.getState();
  eq('dubbele resource: na openen twee toewijzingen van R op T', o().assignments.filter(a => o().resources.find(x => x.id === a.resourceId)?.name === 'R').length, 2);
  const first = o().assignments.find(a => o().resources.find(x => x.id === a.resourceId)?.name === 'R')!;
  o().unassignResource(first.id);
  await ordinaryRoundTrip('dubbele resource: de eerste R gewist, de tweede staat na Q', o(), ['T: resourceIds=Q,R paneel=Q,R']);
}

{
  const { s, t1, t2, x } = await twoTasks();
  s().moveAssignment(x, t2);
  s().copyTasks([t2]);
  s().selectTask(t1);
  s().pasteTasks();
  await ordinaryRoundTrip('plakken: een kopie van T2 na het verplaatsen', s());
}

{
  const { s } = await twoTasks();
  const { loadExtensionProject } = await import('@/extensions/retainActiveDocument');
  const { toExtProject, toExtCalendar, toExtTask, toExtSequence, toExtResource, toExtAssignment } = await import('@/extensions/extMappers');
  const context = await freshStore();
  const st = s();
  const t = st.tasks.find(x => x.name === 'T2')!;
  const extra = { id: 'asgn-ext', taskId: t.id, resourceId: st.resources.find(r => r.name === 'R')!.id, unitsPerDay: 1 };
  loadExtensionProject(context.store, {
    project: toExtProject(st.project),
    calendar: toExtCalendar(st.calendar),
    tasks: st.tasks.map(task => ({ ...toExtTask(task), resourceIds: task.id === t.id ? [extra.resourceId, ...task.resourceIds] : [...task.resourceIds] })),
    sequences: st.sequences.map(toExtSequence),
    resources: st.resources.map(toExtResource),
    assignments: [...st.assignments, extra].map(toExtAssignment),
  });
  await ordinaryRoundTrip('extensie: loadProject met resourceIds in een andere volgorde dan de toewijzingen',
    context.store.getState(), ['T1: resourceIds=R paneel=R', 'T2: resourceIds=Q,R paneel=Q,R']);
}

{
  const B4D = new TextEncoder().encode(readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8'));
  const o = await openForeign(B4D);
  const edited: Domain = await storeEdit(cloneDomain(o), (s) => {
    const wandA = s.tasks.find(t => t.name === 'Wand A bouwen')!.id;
    const wandB = s.tasks.find(t => t.name === 'Wand B bouwen')!.id;
    s.assignResource(wandB, s.addResource({ name: 'Nieuwe ploeg', ...LABOR }), 1);
    const metsel = s.assignments.find(a => a.taskId === wandA && s.resources.find(r => r.id === a.resourceId)?.name === 'Metselploeg')!;
    s.moveAssignment(metsel.id, wandB);
  });
  const label = 'merge-route (flag aan, bonsai-4d.ifc): Metselploeg van Wand A naar Wand B, waar een nieuwe ploeg al stond';
  consistent(label, edited);
  const wandB = edited.tasks.find(t => t.name === 'Wand B bouwen')!;
  const name = (id: string) => edited.resources.find(r => r.id === id)!.name;
  eq(`${label}: wat de planner ziet`, wandB.resourceIds.map(name), ['Nieuwe ploeg', 'Metselploeg']);
  const result = await tryMerge(edited, o.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.kinds, 'geschreven');
  if (result.ok) eq(`${label}: na opslaan en heropenen dezelfde volgorde`, shown(await openForeign(result.bytes)), shown(edited));
}

finish('resource-volgorde');
