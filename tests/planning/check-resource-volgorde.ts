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
  const { s, t1, t2, r, q, x } = await twoTasks();
  s().moveAssignment(x, t2);
  const originals = s().assignments.map(a => a.id);
  s().copyTasks([t2]);
  s().selectTask(t1);
  const pasted = s().pasteTasks();
  const label = 'plakken: een kopie van T2 na het verplaatsen';
  eq(`${label}: één nieuwe taak`, pasted.length === 1 && ![t1, t2].includes(pasted[0]) ? s().tasks.length : -1, 3);
  const copy = s().tasks.find(t => t.id === pasted[0]);
  const own = s().assignments.filter(a => a.taskId === pasted[0]);
  eq(`${label}: de kopie heeft eigen toewijzingen van Q en R, in die volgorde`,
    { name: copy?.name, resourceIds: copy?.resourceIds, assignments: own.map(a => a.resourceId), fresh: own.every(a => !originals.includes(a.id)) },
    { name: 'T2', resourceIds: [q, r], assignments: [q, r], fresh: true });
  eq(`${label}: T2 zelf houdt Q en R`, s().tasks.find(t => t.id === t2)?.resourceIds, [q, r]);
  await ordinaryRoundTrip(label, s(), ['T2: resourceIds=Q,R paneel=Q,R', 'T2: resourceIds=Q,R paneel=Q,R']);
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
  const { s, t1, t2, r, q } = await twoTasks();
  const { loadExtensionProject } = await import('@/extensions/retainActiveDocument');
  const { toExtProject, toExtCalendar, toExtTask, toExtSequence, toExtResource, toExtAssignment } = await import('@/extensions/extMappers');
  const context = await freshStore();
  const st = s();
  const ghost = { id: 'asgn-zonder-taak', taskId: 'taak-bestaat-niet', resourceId: r, unitsPerDay: 1 };
  loadExtensionProject(context.store, {
    project: toExtProject(st.project),
    calendar: toExtCalendar(st.calendar),
    tasks: st.tasks.map(task => ({ ...toExtTask(task), resourceIds: task.id === t2 ? [] : [...task.resourceIds] })),
    sequences: st.sequences.map(toExtSequence),
    resources: st.resources.filter(x => x.id !== q).map(toExtResource),
    assignments: [...st.assignments, ghost].map(toExtAssignment),
  });
  const label = 'extensie: loadProject met een toewijzing aan een verwijderde resource en een aan een onbekende taak';
  const loaded = context.store.getState();
  eq(`${label}: alleen de toewijzing met een bestaande taak en resource blijft`,
    loaded.assignments.map(a => [a.taskId, a.resourceId]), [[t1, r]]);
  eq(`${label}: T2 heeft geen resources`, loaded.tasks.find(t => t.id === t2)?.resourceIds, []);
  await ordinaryRoundTrip(label, loaded, ['T1: resourceIds=R paneel=R']);
}

{
  const MODEL = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  const OWN146 = "#146=IFCRELASSIGNSTOPROCESS('2jUD8BMK15MjbFnxgCIsLN',#6,$,$,(#111),$,#65,$);";
  const KEPT146 = "#146=IFCRELASSIGNSTOPROCESS('0Rv1620MixedQuantity01',#6,$,$,(#111,#354),$,#65,#9000);";
  if (!MODEL.includes(OWN146)) throw new Error('eigen-plus-model.ifc: #146 is veranderd');
  const source = new TextEncoder().encode(MODEL.replace(OWN146, KEPT146)
    .replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => `#9000=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.5),#7);\nENDSEC;${tail}`));
  const label = 'merge-route (flag aan, eigen-plus-model.ifc met #146 gemengd en met een hoeveelheid): Masonry crew naar Install roof structure';
  const lineOf = (bytes: Uint8Array, id: number) => new TextDecoder().decode(bytes).match(new RegExp(`^#${id}=.*$`, 'm'))?.[0];
  const roofOf = (d: Domain) => {
    const roof = d.tasks.find(t => t.name === 'Install roof structure')!;
    return roof.resourceIds.map(id => d.resources.find(x => x.id === id)!.name);
  };
  const o = await openForeign(source);
  eq(`${label}: bij openen staat Carpenters op het dak`, roofOf(o), ['Carpenters']);
  const edited: Domain = await storeEdit(cloneDomain(o), (s) => {
    const walls = s.tasks.find(t => t.name === 'Build masonry walls')!.id;
    const roof = s.tasks.find(t => t.name === 'Install roof structure')!.id;
    const crew = s.assignments.find(a => a.taskId === walls && s.resources.find(x => x.id === a.resourceId)?.name === 'Masonry crew')!;
    s.moveAssignment(crew.id, roof);
  });
  consistent(label, edited);
  eq(`${label}: wat de planner ziet`, roofOf(edited), ['Carpenters', 'Masonry crew']);
  const result = await tryMerge(edited, o.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.kinds, 'geschreven');
  if (result.ok) {
    eq(`${label}: #146 blijft bytegelijk, met Carpenters, de wand en de hoeveelheid`, lineOf(result.bytes, 146), KEPT146);
    eq(`${label}: geen vreemd stuk gewijzigd of vervallen`, result.changes.map(c => `${c.kind} #${c.id}`), []);
    const reopened = await openForeign(result.bytes);
    eq(`${label}: na opslaan en heropenen dezelfde volgorde`, shown(reopened), shown(edited));
    const renamed: Domain = await storeEdit(cloneDomain(reopened), (s) => {
      s.updateTask(s.tasks.find(t => t.name === 'Set up site')!.id, { name: 'Bouwplaats inrichten' });
    });
    const again = await tryMerge(renamed, reopened.ifcSource!);
    eq(`${label}, daarna een andere taak hernoemd: geschreven`, again.ok ? 'geschreven' : again.kinds, 'geschreven');
    if (again.ok) {
      eq(`${label}, daarna een andere taak hernoemd: #146 blijft bytegelijk`, lineOf(again.bytes, 146), KEPT146);
      eq(`${label}, daarna een andere taak hernoemd: dezelfde volgorde na heropenen`, shown(await openForeign(again.bytes)), shown(renamed));
    }
  }
}

async function secondCarpenter(label: string, variant: { own146?: string; extra?: string[]; props?: string[]; propsFirst?: true; second?: number }, want: string[]) {
  const MODEL = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  const OWN146 = "#146=IFCRELASSIGNSTOPROCESS('2jUD8BMK15MjbFnxgCIsLN',#6,$,$,(#111),$,#65,$);";
  const ROOF_SET = "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156));";
  const KEPT9001 = "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620SecondCarpenter1',#6,$,$,(#111,#354),$,#65,#9002);";
  if (!MODEL.includes(ROOF_SET) || !MODEL.includes(OWN146)) throw new Error('eigen-plus-model.ifc: #146 of #157 is veranderd');
  const props = variant.props ?? [];
  const source = new TextEncoder().encode(MODEL
    .replace(OWN146, variant.own146 ?? OWN146)
    .replace(ROOF_SET, `#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(${(variant.propsFirst ? ['#156', ...props.map((_, i) => `#${9010 + i}`), '#9003'] : ['#156', '#9003', ...props.map((_, i) => `#${9010 + i}`)]).join(',')}));`)
    .replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [
      KEPT9001,
      '#9002=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.5),#7);',
      `#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#${variant.second ?? 1}',$,IFCTEXT('0.5|UNIFORM'),$);`,
      ...(variant.extra ?? []),
      ...props.map((prop, i) => `#${9010 + i}=${prop}`),
      `ENDSEC;${tail}`,
    ].join('\n')));
  const units = (d: Domain) => {
    const roof = d.tasks.find(t => t.name === 'Install roof structure')!;
    return d.assignments.filter(a => a.taskId === roof.id).map(a => `${d.resources.find(r => r.id === a.resourceId)!.name} ${a.unitsPerDay}`);
  };
  const quantityUnits = (bytes: Uint8Array) => {
    const text = new TextDecoder().decode(bytes);
    const relations = [...text.matchAll(/^#(\d+)=IFCRELASSIGNSTOPROCESS\([^;]*,#65,[^,;]*\);$/gm)];
    const at = relations.findIndex(m => m[1] === '9001');
    const k = relations.slice(0, at).reduce((n, m) => n + (m[0].match(/[(,]#111[,)]/g)?.length ?? 0), 0);
    const line = (id: string) => text.match(new RegExp(`^#${id}=(.*)$`, 'm'))?.[1] ?? '';
    const sets = [...text.matchAll(/^#\d+=IFCRELDEFINESBYPROPERTIES\([^;]*,\(#65\),#(\d+)\);$/gm)].map(m => line(m[1]))
      .filter(set => set.includes("'OPS_Assignments'"));
    const carpenters = sets.flatMap(set => [...set.matchAll(/#(\d+)/g)].map(m => line(m[1])))
      .map(prop => prop.match(/^IFCPROPERTYSINGLEVALUE\('1XVcwxvomwVx\$qDRoCxjQu#(\d+)',\$,IFCTEXT\('([^']*)'\)/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .sort((a, b) => Number(a[1]) - Number(b[1]));
    return carpenters[k]?.[2];
  };
  eq(`${label}: in de bron draagt #9001 de toewijzing van 0.5 per dag`, quantityUnits(source), '0.5|UNIFORM');
  const o = await openForeign(source);
  eq(`${label}: wat de planner bij openen ziet`, units(o), want);
  const edited: Domain = await storeEdit(cloneDomain(o), (s) => {
    s.updateTask(s.tasks.find(t => t.name === 'Set up site')!.id, { description: 'Hekken en keet plaatsen' });
  });
  const result = await tryMerge(edited, o.ifcSource!);
  return { result, KEPT9001, units, quantityUnits };
}

async function secondCarpenterWritten(label: string, variant: Parameters<typeof secondCarpenter>[1], want: string[]) {
  const { result, KEPT9001, units, quantityUnits } = await secondCarpenter(label, variant, want);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.kinds, 'geschreven');
  if (!result.ok) return;
  const lineOf = (bytes: Uint8Array, id: number) => new TextDecoder().decode(bytes).match(new RegExp(`^#${id}=.*$`, 'm'))?.[0];
  eq(`${label}: #9001 blijft bytegelijk, met Carpenters, de wand en de hoeveelheid`, lineOf(result.bytes, 9001), KEPT9001);
  eq(`${label}: #9001 draagt na opslaan nog de toewijzing van 0.5 per dag`, quantityUnits(result.bytes), '0.5|UNIFORM');
  const reopened = await openForeign(result.bytes);
  eq(`${label}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, units(reopened), want);
  eq(`${label}: na heropenen de nieuwe omschrijving`, reopened.tasks.find(t => t.name === 'Set up site')?.description, 'Hekken en keet plaatsen');
}

const SECOND = 'merge-route (flag aan, eigen-plus-model.ifc met een tweede Carpenters-toewijzing #9001 met wand en hoeveelheid)';

await secondCarpenterWritten(`${SECOND}: alleen de omschrijving van Set up site gewijzigd`, {}, ['Carpenters 2', 'Carpenters 0.5']);

await secondCarpenterWritten(`${SECOND}, en Plasterers in de eigen relatie na Carpenters: alleen de omschrijving van Set up site gewijzigd`, {
  own146: "#146=IFCRELASSIGNSTOPROCESS('2jUD8BMK15MjbFnxgCIsLN',#6,$,$,(#111,#112),$,#65,$);",
  props: ["IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#1',$,IFCTEXT('3|UNIFORM'),$);"],
  propsFirst: true,
  second: 2,
}, ['Carpenters 2', 'Plasterers 3', 'Carpenters 0.5']);

{
  const label = `${SECOND}, en Tilers in een tweede eigen relatie na #9001: alleen de omschrijving van Set up site gewijzigd`;
  const { result } = await secondCarpenter(label, {
    extra: ["#9004=IFCRELASSIGNSTOPROCESS('0Rv1620TrailingTilers01',#6,$,$,(#113),$,#65,$);"],
    props: ["IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);"],
  }, ['Carpenters 2', 'Carpenters 0.5', 'Tilers 4']);
  eq(`${label}: de merge weigert, ook omdat één eigen relatie niet voor en na #9001 kan staan`,
    result.ok ? 'geschreven' : result.error.cases.some(c => c.kind === 'gemengde-relatie' && c.sourceId === 9001), true);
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
