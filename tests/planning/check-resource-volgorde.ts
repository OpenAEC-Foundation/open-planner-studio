import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { classify } from '@/services/ifc/foreign/classify';
import { assignmentBindingProblems } from '@/services/ifc/foreign/departures';
import { checkMergeOutput, MergeNeedsPhase2Error, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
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

async function secondCarpenter(label: string, variant: { own146?: string; extra?: string[]; props?: string[]; propsFirst?: true; second?: number; wallProps?: string[] }, want: string[]) {
  const MODEL = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  const OWN146 = "#146=IFCRELASSIGNSTOPROCESS('2jUD8BMK15MjbFnxgCIsLN',#6,$,$,(#111),$,#65,$);";
  const ROOF_SET = "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156));";
  const WALL_SET = "#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153));";
  const KEPT9001 = "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620SecondCarpenter1',#6,$,$,(#111,#354),$,#65,#9002);";
  if (!MODEL.includes(ROOF_SET) || !MODEL.includes(WALL_SET) || !MODEL.includes(OWN146)) throw new Error('eigen-plus-model.ifc: #146 of #157 is veranderd');
  const props = variant.props ?? [], wallProps = variant.wallProps ?? [];
  const source = new TextEncoder().encode(MODEL
    .replace(OWN146, variant.own146 ?? OWN146)
    .replace(WALL_SET, `#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(${['#152', '#153', ...wallProps.map((_, i) => `#${9020 + i}`)].join(',')}));`)
    .replace(ROOF_SET, `#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(${(variant.propsFirst ? ['#156', ...props.map((_, i) => `#${9010 + i}`), '#9003'] : ['#156', '#9003', ...props.map((_, i) => `#${9010 + i}`)]).join(',')}));`)
    .replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [
      KEPT9001,
      '#9002=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.5),#7);',
      `#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#${variant.second ?? 1}',$,IFCTEXT('0.5|UNIFORM'),$);`,
      ...(variant.extra ?? []),
      ...props.map((prop, i) => `#${9010 + i}=${prop}`),
      ...wallProps.map((prop, i) => `#${9020 + i}=${prop}`),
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
  return { result, KEPT9001, units, quantityUnits, opened: o, edited };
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

await secondCarpenterWritten(`${SECOND}, en een gemengde relatie #9004 van Build masonry walls na #9001: alleen de omschrijving van Set up site gewijzigd`, {
  extra: ["#9004=IFCRELASSIGNSTOPROCESS('0Rv1620MasonryAfter9001',#6,$,$,(#113,#354),$,#63,$);"],
  wallProps: ["IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);"],
}, ['Carpenters 2', 'Carpenters 0.5']);

const taskId = (s: AppState, name: string) => s.tasks.find(t => t.name === name)!.id;
const resourceId = (s: AppState, name: string) => s.resources.find(r => r.name === name)!.id;
const assignmentOf = (s: AppState, task: string, resource: string) =>
  s.assignments.find(a => a.taskId === taskId(s, task) && a.resourceId === resourceId(s, resource))!;
const unitsOf = (d: Domain, name: string) => {
  const task = d.tasks.find(t => t.name === name)!;
  return d.assignments.filter(a => a.taskId === task.id).map(a => `${d.resources.find(r => r.id === a.resourceId)!.name} ${a.unitsPerDay}`);
};
const lineIn = (text: string, id: number) => text.match(new RegExp(`^#${id}=.*$`, 'm'))?.[0];

function boundEntries(bytes: Uint8Array, relations: readonly number[]): Record<string, string> {
  const text = new TextDecoder().decode(bytes);
  const line = (id: number | string) => text.match(new RegExp(`^#${id}=(.*)$`, 'm'))?.[1] ?? '';
  const refs = (list: string) => [...list.matchAll(/#(\d+)/g)].map(m => m[1]);
  const out: Record<string, string> = {};
  for (const relation of relations) {
    const own = line(relation).match(/^IFCRELASSIGNSTOPROCESS\([^;]*?,\(([^)]*)\),\$,#(\d+),[^,;]*\);$/);
    if (!own) { out[`#${relation}`] = 'ontbreekt'; continue; }
    const task = own[2];
    const before = [...text.matchAll(new RegExp(`^#(\\d+)=IFCRELASSIGNSTOPROCESS\\([^;]*?,\\(([^)]*)\\),\\$,#${task},[^,;]*\\);$`, 'gm'))];
    const at = before.findIndex(m => m[1] === String(relation));
    const sets = [...text.matchAll(new RegExp(`^#\\d+=IFCRELDEFINESBYPROPERTIES\\([^;]*,\\(#${task}\\),#(\\d+)\\);$`, 'gm'))]
      .map(m => line(m[1])).filter(set => set.includes("'OPS_Assignments'"));
    const entries = sets.flatMap(set => refs(set.slice(set.lastIndexOf('('))).map(id => line(id)))
      .map(prop => prop.match(/^IFCPROPERTYSINGLEVALUE\('([^'#]*)#(\d+)',\$,IFCTEXT\('([^']*)'\)/))
      .filter((m): m is RegExpMatchArray => m !== null);
    const here = new Map<string, number>();
    for (const member of refs(own[1])) {
      const guid = line(member).match(/^IFC\w*RESOURCE\('([^']*)'/)?.[1];
      if (!guid) continue;
      const k = here.get(member) ?? 0;
      here.set(member, k + 1);
      const rank = before.slice(0, at).reduce((n, m) => n + refs(m[2]).filter(r => r === member).length, 0) + k;
      const mine = entries.filter(m => m[1] === guid).sort((a, b) => Number(a[2]) - Number(b[2]));
      const key = `#${relation} #${member}`, value = mine[rank]?.[3] ?? 'geen';
      out[key] = k === 0 ? value : `${out[key]},${value}`;
    }
  }
  return out;
}

{
  const MODEL = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  const sets = { wall: 154, roof: 157, tiling: 169 } as const;
  const extend = (text: string, set: number, props: readonly number[]) => {
    const found = text.match(new RegExp(`^#${set}=IFCPROPERTYSET\\((.*),\\(([^)]*)\\)\\);$`, 'm'));
    if (!found) throw new Error(`eigen-plus-model.ifc: #${set} is veranderd`);
    return text.replace(found[0], `#${set}=IFCPROPERTYSET(${found[1]},(${props.map(p => `#${p}`).join(',')}));`);
  };
  const R9001 = "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620Weave9001Carpent',#6,$,$,(#111,#354),$,#65,#9002);";
  const R9005 = "#9005=IFCRELASSIGNSTOPROCESS('0Rv1620Weave9005Plaster',#6,$,$,(#112,#354),$,#65,$);";
  const renumber = (text: string, prop: number, n: number) => {
    const found = text.match(new RegExp(`^#${prop}=IFCPROPERTYSINGLEVALUE\\('([^'#]*)#\\d+'`, 'm'));
    if (!found) throw new Error(`eigen-plus-model.ifc: #${prop} is veranderd`);
    return text.replace(found[0], `#${prop}=IFCPROPERTYSINGLEVALUE('${found[1]}#${n}'`);
  };
  const others = {
    eerder: { line: "#9004=IFCRELASSIGNSTOPROCESS('0Rv1620Weave9004Masonry',#6,$,$,(#113,#354),$,#63,$);", task: 'Build masonry walls', resource: 'Tilers',
      set: sets.wall, prop: (front: boolean) => `#9014=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#${front ? 0 : 2}',$,IFCTEXT('4|UNIFORM'),$);`,
      shift: [[152, 1], [153, 2]] as const },
    later: { line: "#9004=IFCRELASSIGNSTOPROCESS('0Rv1620Weave9004Tiling0',#6,$,$,(#112,#354),$,#75,$);", task: 'Tiling', resource: 'Plasterers',
      set: sets.tiling, prop: (front: boolean) => `#9014=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#${front ? 0 : 1}',$,IFCTEXT('3|UNIFORM'),$);`,
      shift: [[168, 1]] as const },
  };
  const layouts: { name: string; plaster: boolean; front: string[]; end: string[] }[] = [
    { name: 'X voor het eigen blok', plaster: false, front: ['X'], end: ['R9001'] },
    { name: 'X tussen het eigen blok en #9001', plaster: false, front: [], end: ['X', 'R9001'] },
    { name: 'X na #9001', plaster: false, front: [], end: ['R9001', 'X'] },
    { name: 'X voor #9005, beide voor het eigen blok', plaster: true, front: ['X', 'R9005'], end: ['R9001'] },
    { name: 'X tussen #9005 en het eigen blok', plaster: true, front: ['R9005', 'X'], end: ['R9001'] },
    { name: '#9005 voor het eigen blok, X tussen het eigen blok en #9001', plaster: true, front: ['R9005'], end: ['X', 'R9001'] },
    { name: '#9005 voor het eigen blok, X na #9001', plaster: true, front: ['R9005'], end: ['R9001', 'X'] },
  ];
  for (const [rank, other] of Object.entries(others)) for (const layout of layouts) {
    const label = `merge-route (flag aan, eigen-plus-model.ifc, Install roof structure met #146 eigen en #9001 bewaard, X = bewaarde relatie van een ${rank} taak, ${other.task}): ${layout.name}`;
    const lineOf = (token: string) => token === 'X' ? other.line : token === 'R9001' ? R9001 : R9005;
    const front = layout.front.includes('X');
    let text = extend(MODEL, sets.roof, layout.plaster ? [9015, 156, 9003] : [156, 9003]);
    text = extend(text, other.set, front ? [9014, ...other.shift.map(([prop]) => prop)] : [...other.shift.map(([prop]) => prop), 9014]);
    if (layout.plaster) text = renumber(text, 156, 1);
    if (front) for (const [prop, n] of other.shift) text = renumber(text, prop, n);
    text = text.replace(/^DATA;$/m, ['DATA;', ...layout.front.map(lineOf)].join('\n'));
    text = text.replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [
      ...layout.end.map(lineOf),
      '#9002=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.5),#7);',
      `#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#${layout.plaster ? 2 : 1}',$,IFCTEXT('0.5|UNIFORM'),$);`,
      other.prop(front),
      ...(layout.plaster ? ["#9015=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#0',$,IFCTEXT('3|UNIFORM'),$);"] : []),
      `ENDSEC;${tail}`,
    ].join('\n'));
    const source = new TextEncoder().encode(text);
    const kept = layout.plaster ? [9001, 9004, 9005] : [9001, 9004];
    const bound = boundEntries(source, kept);
    eq(`${label}: in de bron draagt #9001 de toewijzing van 0.5 per dag`, bound['#9001 #111'], '0.5|UNIFORM');
    const units = (d: Domain, name: string) => {
      const task = d.tasks.find(t => t.name === name)!;
      return d.assignments.filter(a => a.taskId === task.id).map(a => `${d.resources.find(r => r.id === a.resourceId)!.name} ${a.unitsPerDay}`);
    };
    const o = await openForeign(source);
    eq(`${label}: wat de planner bij openen op het dak ziet`, units(o, 'Install roof structure'),
      layout.plaster ? ['Plasterers 3', 'Carpenters 2', 'Carpenters 0.5'] : ['Carpenters 2', 'Carpenters 0.5']);
    const roof = 'Install roof structure';
    const replaced = (task: string, from: string, to?: string) => (s: AppState) => {
      s.unassignResource(assignmentOf(s, task, from).id);
      if (to) s.assignResource(taskId(s, task), resourceId(s, to), 1);
    };
    const changes: { name: string; edit: (s: AppState) => void; refused?: string[] }[] = [
      { name: 'alleen de omschrijving van Set up site gewijzigd', edit: (s) => { s.updateTask(taskId(s, 'Set up site'), { description: 'Hekken en keet plaatsen' }); } },
      { name: 'op het dak de eerste Carpenters vervangen door Bricklayers', edit: replaced(roof, 'Carpenters', 'Bricklayers') },
      { name: 'op het dak de eerste Carpenters gewist', edit: replaced(roof, 'Carpenters') },
      { name: 'op het dak Bricklayers erbij', edit: (s) => { s.assignResource(taskId(s, roof), resourceId(s, 'Bricklayers'), 1); } },
      { name: `op ${other.task} ${other.resource} vervangen door Painters`, edit: replaced(other.task, other.resource, 'Painters') },
      { name: `op ${other.task} ${other.resource} gewist`, edit: replaced(other.task, other.resource) },
      { name: `op ${other.task} Painters erbij`, edit: (s) => { s.assignResource(taskId(s, other.task), resourceId(s, 'Painters'), 1); } },
    ];
    for (const [k, change] of changes.entries()) {
      const at = `${label}, ${change.name}`;
      const edited: Domain = await storeEdit(cloneDomain(o), change.edit);
      if (k > 0) consistent(at, edited);
      const result = await tryMerge(edited, o.ifcSource!);
      if (change.refused) {
        eq(`${at}: de merge weigert met een genoemde reden`, result.ok ? 'geschreven' : result.kinds, change.refused);
        continue;
      }
      eq(`${at}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
      if (!result.ok) continue;
      const written = new TextDecoder().decode(result.bytes);
      const after = boundEntries(result.bytes, kept);
      if (k === 0) {
        eq(`${at}: de bewaarde relaties blijven bytegelijk`, kept.map(id => lineIn(written, id)), kept.map(id => lineIn(text, id)));
        eq(`${at}: elke bewaarde relatie draagt na opslaan dezelfde toewijzing`, after, bound);
      } else {
        eq(`${at}: elk lid dat in een bewaarde relatie blijft, draagt na opslaan dezelfde toewijzing`,
          after, Object.fromEntries(Object.keys(after).map(key => [key, bound[key] ?? 'nieuw in de relatie'])));
      }
      const reopened = await openForeign(result.bytes);
      for (const name of [roof, other.task]) {
        eq(`${at}: na heropenen ${name} met dezelfde toewijzingen in dezelfde volgorde`, unitsOf(reopened, name), unitsOf(edited, name));
      }
    }
  }
  {
    const other = others.eerder;
    const label = `merge-route (flag aan, eigen-plus-model.ifc, ${other.task} met #9004 bewaard vóór het eigen blok): ${other.resource} naar Painting en terug, dus achteraan`;
    let text = extend(MODEL, other.set, [9014, ...other.shift.map(([prop]) => prop)]);
    for (const [prop, n] of other.shift) text = renumber(text, prop, n);
    text = text.replace(/^DATA;$/m, `DATA;\n${other.line}`);
    text = text.replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => `${other.prop(true)}\nENDSEC;${tail}`);
    const source = new TextEncoder().encode(text);
    const o = await openForeign(source);
    eq(`${label}: wat de planner bij openen ziet`, unitsOf(o, other.task), ['Tilers 4', 'Masonry crew 1', 'Bricklayers 2']);
    const edited: Domain = await storeEdit(cloneDomain(o), (s) => {
      const tilers = assignmentOf(s, other.task, other.resource).id;
      s.moveAssignment(tilers, taskId(s, 'Painting'));
      s.moveAssignment(tilers, taskId(s, other.task));
    });
    consistent(label, edited);
    eq(`${label}: wat de planner ziet`, unitsOf(edited, other.task), ['Masonry crew 1', 'Bricklayers 2', 'Tilers 4']);
    const result = await tryMerge(edited, o.ifcSource!);
    eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
    if (result.ok) {
      const written = new TextDecoder().decode(result.bytes);
      eq(`${label}: #9004 blijft bytegelijk`, lineIn(written, 9004), other.line);
      eq(`${label}: #9004 draagt na opslaan dezelfde toewijzing`, boundEntries(result.bytes, [9004]), boundEntries(source, [9004]));
      const relations = [...written.matchAll(/^#(\d+)=IFCRELASSIGNSTOPROCESS\([^;]*,#63,[^,;]*\);$/gm)].map(m => Number(m[1]));
      eq(`${label}: de eigen relatie van ${other.task} staat vóór #9004`, relations.indexOf(9004), relations.length - 1);
      const reopened = await openForeign(result.bytes);
      eq(`${label}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, unitsOf(reopened, other.task), unitsOf(edited, other.task));
    }
  }
}

async function writtenWith(label: string, source: Uint8Array, edit: (s: AppState) => void, unchanged: readonly number[], tasks: readonly string[]) {
  const o = await openForeign(source);
  const edited: Domain = await storeEdit(cloneDomain(o), edit);
  consistent(label, edited);
  const result = await tryMerge(edited, o.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
  if (!result.ok) return;
  const before = new TextDecoder().decode(source), written = new TextDecoder().decode(result.bytes);
  eq(`${label}: ${unchanged.map(id => `#${id}`).join(' en ')} blijven bytegelijk`, unchanged.map(id => lineIn(written, id)), unchanged.map(id => lineIn(before, id)));
  const held = Object.entries(boundEntries(source, unchanged)).filter(([, entry]) => entry !== 'geen');
  const now = boundEntries(result.bytes, unchanged);
  eq(`${label}: die relaties dragen na opslaan dezelfde toewijzing`, held.map(([key]) => [key, now[key]]), held);
  const reopened = await openForeign(result.bytes);
  for (const name of tasks) eq(`${label}: na heropenen ${name} met dezelfde toewijzingen in dezelfde volgorde`, unitsOf(reopened, name), unitsOf(edited, name));
}

{
  const MODEL = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  const mixed: [string, string][] = [
    ["#150=IFCRELASSIGNSTOPROCESS('0w6XCAzuS7w$xlYl_2Jydq',#6,$,$,(#113),$,#75,$);", "#150=IFCRELASSIGNSTOPROCESS('0Rv1620MixedTiling0001',#6,$,$,(#113,#354),$,#75,$);"],
    ["#151=IFCRELASSIGNSTOPROCESS('2WL3GjdWAW4CZCtpKa7gjC',#6,$,$,(#114),$,#77,$);", "#151=IFCRELASSIGNSTOPROCESS('0Rv1620MixedPainting01',#6,$,$,(#114,#354),$,#77,$);"],
  ];
  let text = MODEL;
  for (const [from, to] of mixed) {
    if (!text.includes(from)) throw new Error(`eigen-plus-model.ifc: ${from.slice(0, 5)} is veranderd`);
    text = text.replace(from, to);
  }
  const source = new TextEncoder().encode(text);
  const at = 'merge-route (flag aan, eigen-plus-model.ifc met #150 van Tiling en #151 van Painting gemengd)';
  await writtenWith(`${at}: op Tiling Tilers vervangen door Bricklayers`, source, (s) => {
    s.unassignResource(assignmentOf(s, 'Tiling', 'Tilers').id);
    s.assignResource(taskId(s, 'Tiling'), resourceId(s, 'Bricklayers'), 1);
  }, [151], ['Tiling', 'Painting']);
  await writtenWith(`${at}: Tilers van Tiling naar Set up site, en op Tiling Bricklayers erbij`, source, (s) => {
    s.moveAssignment(assignmentOf(s, 'Tiling', 'Tilers').id, taskId(s, 'Set up site'));
    s.assignResource(taskId(s, 'Tiling'), resourceId(s, 'Bricklayers'), 1);
  }, [151], ['Set up site', 'Tiling', 'Painting']);
}

{
  const B4D = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8');
  const source = new TextEncoder().encode(B4D.replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) =>
    `#9100=IFCRELASSIGNSTOPROCESS('0Rv1620BonsaiWandB0001',#119,$,$,(#118,#61),$,#108,$);\nENDSEC;${tail}`));
  await writtenWith('merge-route (flag aan, bonsai-4d.ifc met een tweede Bonsai-relatie #9100 van Wand B): op Wand A Metselploeg vervangen door een nieuwe ploeg', source, (s) => {
    s.unassignResource(assignmentOf(s, 'Wand A bouwen', 'Metselploeg').id);
    s.assignResource(taskId(s, 'Wand A bouwen'), s.addResource({ name: 'Nieuwe ploeg', ...LABOR }), 1);
  }, [9100], ['Wand A bouwen', 'Wand B bouwen']);
}

{
  const label = `${SECOND}, en een gemengde relatie #9004 van Build masonry walls na #9001, de eigen relatie van het dak in de uitvoer naar achter #9004 geschoven`;
  const { result, opened, edited } = await secondCarpenter(label, {
    extra: ["#9004=IFCRELASSIGNSTOPROCESS('0Rv1620MasonryAfter9001',#6,$,$,(#113,#354),$,#63,$);"],
    wallProps: ["IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);"],
  }, ['Carpenters 2', 'Carpenters 0.5']);
  eq(`${label}: de merge zelf schrijft`, result.ok ? 'geschreven' : result.kinds, 'geschreven');
  if (result.ok) {
    const written = new TextDecoder().decode(result.bytes);
    const lines = written.split('\n');
    const process = (line: string) => /^#\d+=IFCRELASSIGNSTOPROCESS\(/.test(line) && !/^#900[14]=/.test(line);
    const from = lines.findIndex(line => process(line) && /,#65,[^,;]*\);$/.test(line));
    const tail = lines.filter((line, i) => i >= from && process(line));
    const rest = lines.filter((line, i) => i < from || !process(line));
    const shifted = rest.flatMap(line => (line === lineIn(written, 9004) ? [line, ...tail] : [line])).join('\n');
    eq(`${label}: de proef zet de eigen relatie van het dak en die van de latere taken achter #9004, zoals de writer van c16bfce0`,
      from >= 0 && tail.length > 1 && shifted.indexOf(tail[0]) > shifted.indexOf(lineIn(shifted, 9004)!), true);
    const source = opened.ifcSource!;
    const index = scanForeignStep(source.bytes);
    const problems = (bytes: string) => assignmentBindingProblems(index, classify(index), scanForeignStep(new TextEncoder().encode(bytes)),
      { stepIds: source.stepIds, before: source.opened!, after: edited });
    eq(`${label}: de bindingscontrole aanvaardt de uitvoer van de merge`, problems(written), []);
    const found = problems(shifted);
    eq(`${label}: de bindingscontrole noemt #9001 in de verschoven uitvoer`, found.length > 0 && found.every(p => p.startsWith('#9001 ')), true);
    let kinds: string[] = ['aanvaard'];
    try { await checkMergeOutput(new TextEncoder().encode(shifted), edited, source, undefined, result.changes); } catch (e) {
      kinds = e instanceof MergeNeedsPhase2Error ? [...new Set(e.cases.map(c => c.kind))] : [String(e)];
    }
    eq(`${label}: de volledige uitvoercontrole weigert met toewijzing-verschoven`, kinds, ['toewijzing-verschoven']);
  }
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

function epmWith(replace: readonly (readonly [string, string])[], front: readonly string[] = [], end: readonly string[] = []): Uint8Array {
  let text = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  for (const [from, to] of replace) {
    if (!text.includes(from)) throw new Error(`eigen-plus-model.ifc: ${from.slice(0, 5)} is veranderd`);
    text = text.replace(from, to);
  }
  if (front.length) text = text.replace(/^DATA;$/m, ['DATA;', ...front].join('\n'));
  if (end.length) text = text.replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [...end, `ENDSEC;${tail}`].join('\n'));
  return new TextEncoder().encode(text);
}

function bonsaiWith(end: readonly string[]): Uint8Array {
  const B4D = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8');
  return new TextEncoder().encode(B4D.replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [...end, `ENDSEC;${tail}`].join('\n')));
}

const WAND_B = "#9100=IFCRELASSIGNSTOPROCESS('0Rv1620BonsaiWandB0001',#119,$,$,(#118,#61),$,#108,$);";
const MIXED_150: readonly [string, string] = ["#150=IFCRELASSIGNSTOPROCESS('0w6XCAzuS7w$xlYl_2Jydq',#6,$,$,(#113),$,#75,$);",
  "#150=IFCRELASSIGNSTOPROCESS('0Rv1620MixedTiling0001',#6,$,$,(#113,#354),$,#75,$);"];
const MIXED_151: readonly [string, string] = ["#151=IFCRELASSIGNSTOPROCESS('2WL3GjdWAW4CZCtpKa7gjC',#6,$,$,(#114),$,#77,$);",
  "#151=IFCRELASSIGNSTOPROCESS('0Rv1620MixedPainting01',#6,$,$,(#114,#354),$,#77,$);"];
const VOLG = 'merge-route (flag aan), vervolg op #1620';

await writtenWith(`${VOLG}, punt 1, bonsai-4d.ifc met #9100 van Wand B: op Wand A Metselploeg gewist, weer toegewezen en een nieuwe ploeg erbij`,
  bonsaiWith([WAND_B]), (s) => {
    const wandA = taskId(s, 'Wand A bouwen');
    s.unassignResource(assignmentOf(s, 'Wand A bouwen', 'Metselploeg').id);
    s.assignResource(wandA, resourceId(s, 'Metselploeg'), 1);
    s.assignResource(wandA, s.addResource({ name: 'Nieuwe ploeg', ...LABOR }), 1);
  }, [9100], ['Wand A bouwen', 'Wand B bouwen']);

await writtenWith(`${VOLG}, punt 2, bonsai-4d.ifc met #9100 van Wand B: op Wand A Metselploeg gewist en weer toegewezen`,
  bonsaiWith([WAND_B]), (s) => {
    s.unassignResource(assignmentOf(s, 'Wand A bouwen', 'Metselploeg').id);
    s.assignResource(taskId(s, 'Wand A bouwen'), resourceId(s, 'Metselploeg'), 1);
  }, [9100], ['Wand A bouwen', 'Wand B bouwen']);

await writtenWith(`${VOLG}, punt 2, eigen-plus-model.ifc met #150 en #151 gemengd: Tilers van Tiling naar Painting en terug`,
  epmWith([MIXED_150, MIXED_151]), (s) => {
    const tilers = assignmentOf(s, 'Tiling', 'Tilers').id;
    s.moveAssignment(tilers, taskId(s, 'Painting'));
    s.moveAssignment(tilers, taskId(s, 'Tiling'));
  }, [151], ['Tiling', 'Painting']);

{
  const label = `${VOLG}, punt 5, eigen-plus-model.ifc met #9201 van Tiling en #9202 van Painting gemengd vóór het eigen blok: Tilers naar Painting en terug, opslaan, twee keer Ctrl+Z, opslaan`;
  const source = epmWith([
    ["#150=IFCRELASSIGNSTOPROCESS('0w6XCAzuS7w$xlYl_2Jydq',#6,$,$,(#113),$,#75,$);\n", ''],
    ["#151=IFCRELASSIGNSTOPROCESS('2WL3GjdWAW4CZCtpKa7gjC',#6,$,$,(#114),$,#77,$);\n", ''],
  ], [
    "#9201=IFCRELASSIGNSTOPROCESS('0Rv1620FrontTiling0001',#6,$,$,(#113,#354),$,#75,$);",
    "#9202=IFCRELASSIGNSTOPROCESS('0Rv1620FrontPainting01',#6,$,$,(#114,#354),$,#77,$);",
  ]);
  const session = await openInStore(source);
  const st = () => session.store.getState();
  const save = async (step: string) => {
    const { ifcSource, ...d } = session.snapshot(session.store);
    const result = await tryMerge(d as Domain, ifcSource!);
    eq(`${label}, ${step}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
    if (!result.ok) return undefined;
    const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
    session.store.setState((x) => { x.ifcSource = prepared.source as never; });
    const reopened = await openForeign(prepared.bytes);
    for (const name of ['Tiling', 'Painting']) eq(`${label}, ${step}: na heropenen ${name} met dezelfde toewijzingen`, unitsOf(reopened, name), unitsOf(d as Domain, name));
    eq(`${label}, ${step}: na heropenen dezelfde volgorde van de taken`, shown(reopened), shown(d as Domain));
    return new TextDecoder().decode(prepared.bytes);
  };
  const tilers = assignmentOf(st(), 'Tiling', 'Tilers').id;
  st().moveAssignment(tilers, taskId(st(), 'Painting'));
  st().moveAssignment(tilers, taskId(st(), 'Tiling'));
  await save('eerste opslag');
  st().undo();
  st().undo();
  eq(`${label}: na twee keer Ctrl+Z staat Tilers weer vooraan`, st().assignments[0]?.id, tilers);
  const written = await save('tweede opslag');
  if (written) eq(`${label}: #9202 blijft bytegelijk met Painters`, lineIn(written, 9202), "#9202=IFCRELASSIGNSTOPROCESS('0Rv1620FrontPainting01',#6,$,$,(#114,#354),$,#77,$);");
}

{
  const label = `${VOLG}, punt 4, ${SECOND}: de eerste Carpenters gewist en een nieuwe Carpenters toegevoegd (zoals een extensie het domein aanlevert)`;
  const { opened, quantityUnits, KEPT9001, units } = await secondCarpenter(label, {}, ['Carpenters 2', 'Carpenters 0.5']);
  const edited: Domain = cloneDomain(opened);
  const roof = edited.tasks.find(t => t.name === 'Install roof structure')!.id;
  const carpenters = edited.resources.find(r => r.name === 'Carpenters')!.id;
  edited.assignments = [...edited.assignments.filter(a => !(a.taskId === roof && a.unitsPerDay === 2)),
    { id: 'asgn-nieuwe-carpenters', taskId: roof, resourceId: carpenters, unitsPerDay: 1 }];
  eq(`${label}: wat de planner ziet`, units(edited), ['Carpenters 0.5', 'Carpenters 1']);
  const result = await tryMerge(edited, opened.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
  if (result.ok) {
    eq(`${label}: #9001 blijft bytegelijk`, lineIn(new TextDecoder().decode(result.bytes), 9001), KEPT9001);
    eq(`${label}: #9001 draagt nog de toewijzing van 0.5 per dag, niet de nieuwe`, quantityUnits(result.bytes), '0.5|UNIFORM');
    eq(`${label}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, units(await openForeign(result.bytes)), ['Carpenters 0.5', 'Carpenters 1']);
  }
}

{
  const label = `${VOLG}, punt 4, ${SECOND}: Bricklayers erbij en daarna de eerste Carpenters gewist`;
  const { opened, quantityUnits, KEPT9001, units } = await secondCarpenter(label, {}, ['Carpenters 2', 'Carpenters 0.5']);
  const edited: Domain = await storeEdit(cloneDomain(opened), (s) => {
    const roof = taskId(s, 'Install roof structure');
    s.assignResource(roof, resourceId(s, 'Bricklayers'), 1);
    s.unassignResource(s.assignments.find(a => a.taskId === roof && a.unitsPerDay === 2)!.id);
  });
  eq(`${label}: wat de planner ziet`, units(edited), ['Carpenters 0.5', 'Bricklayers 1']);
  const result = await tryMerge(edited, opened.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
  if (result.ok) {
    eq(`${label}: #9001 blijft bytegelijk`, lineIn(new TextDecoder().decode(result.bytes), 9001), KEPT9001);
    eq(`${label}: #9001 draagt nog de toewijzing van 0.5 per dag`, quantityUnits(result.bytes), '0.5|UNIFORM');
    eq(`${label}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, units(await openForeign(result.bytes)), ['Carpenters 0.5', 'Bricklayers 1']);
  }
}

{
  const label = `${VOLG}, punt 4, eigen-plus-model.ifc met #151 van Painting gemengd: Painters vervangen door een nieuwe Painters`;
  const source = epmWith([MIXED_151]);
  const o = await openForeign(source);
  const edited: Domain = await storeEdit(cloneDomain(o), (s) => {
    s.unassignResource(assignmentOf(s, 'Painting', 'Painters').id);
    s.assignResource(taskId(s, 'Painting'), resourceId(s, 'Painters'), 1);
  });
  const result = await tryMerge(edited, o.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
  if (result.ok) {
    eq(`${label}: de nieuwe toewijzing neemt #151 niet over: Painters staat niet meer in #151`, lineIn(new TextDecoder().decode(result.bytes), 151),
      "#151=IFCRELASSIGNSTOPROCESS('0Rv1620MixedPainting01',#6,$,$,(#354),$,#77,$);");
    eq(`${label}: na heropenen de nieuwe toewijzing`, unitsOf(await openForeign(result.bytes), 'Painting'), ['Painters 1']);
    const index = scanForeignStep(source);
    const sameBytes = assignmentBindingProblems(index, classify(index), index, { stepIds: o.ifcSource!.stepIds, before: o.ifcSource!.opened!, after: edited });
    eq(`${label}: de bindingscontrole weigert de bron ongewijzigd als uitvoer, want #151 zou de nieuwe toewijzing dragen`,
      sameBytes.length === 1 && sameBytes[0].startsWith('#151 '), true);
    eq(`${label}: de bindingscontrole aanvaardt de bron ongewijzigd bij de planning van openen`,
      assignmentBindingProblems(index, classify(index), index, { stepIds: o.ifcSource!.stepIds, before: o.ifcSource!.opened!, after: o.ifcSource!.opened! }), []);
    let kinds: string[] = ['aanvaard'];
    try { await checkMergeOutput(source, { ...edited, project: { ...edited.project, description: `${edited.project.description}.` } }, o.ifcSource!, undefined, []); } catch (e) {
      kinds = e instanceof MergeNeedsPhase2Error ? [...new Set(e.cases.map(c => c.kind))] : [String(e)];
    }
    eq(`${label}: de volledige uitvoercontrole weigert de bron als uitvoer met een genoemde reden`, kinds.length > 0 && !kinds.includes('aanvaard'), true);
  }
}

const ROOF_SET = "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156));";
const R9001 = "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620SecondCarpenter1',#6,$,$,(#111,#354),$,#65,#9002);";
const R9001_TWICE = "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620SecondCarpenter1',#6,$,$,(#111,#354,#111),$,#65,#9002);";
const TRAILING_TILERS = "#9004=IFCRELASSIGNSTOPROCESS('0Rv1620TrailingTiler01',#6,$,$,(#113),$,#65,$);";
const QUANTITY = '#9002=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.5),#7);';
const roofWith = (props: readonly number[], end: readonly string[]) =>
  epmWith([[ROOF_SET, `#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(${props.map(p => `#${p}`).join(',')}));`]], [], end);
const OWN_KEPT_OWN = roofWith([156, 9003, 9010], [R9001, QUANTITY,
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS,
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);"]);
const ROOF_146 = "#146=IFCRELASSIGNSTOPROCESS('2jUD8BMK15MjbFnxgCIsLN',#6,$,$,(#111),$,#65,$);";
const FOREIGN_KEPT_FOREIGN = epmWith([
  [ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9003,#9010));"],
  [ROOF_146, ROOF_146.replace(',#6,', ',#330,')],
], [], [R9001, QUANTITY,
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS.replace(',#6,', ',#330,'),
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);"]);
const FOREIGN_NEXT_TO_OWN = epmWith([
  [ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9007,#9003,#9010));"],
  [ROOF_146, `${ROOF_146}\n#9006=IFCRELASSIGNSTOPROCESS('0Rv1622ForeignCarpent1',#330,$,$,(#111),$,#65,$);`],
], [], [R9001, QUANTITY,
  "#9007=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('3|UNIFORM'),$);",
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#2',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS,
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#3',$,IFCTEXT('4|UNIFORM'),$);"]);
const TWO_OWN_OTHER_GUID = epmWith([
  [ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9010));"],
  [ROOF_146, ROOF_146.replace('2jUD8BMK15MjbFnxgCIsLN', '1ppppppppppppppppppppp')],
], [], [TRAILING_TILERS, "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#1',$,IFCTEXT('4|UNIFORM'),$);"]);
const TWO_OWN = roofWith([156, 9010], [TRAILING_TILERS, "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#1',$,IFCTEXT('4|UNIFORM'),$);"]);
const CARPENTERS_TWICE = roofWith([156, 9003, 9008], [R9001_TWICE, QUANTITY,
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('0.5|UNIFORM'),$);",
  "#9008=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#2',$,IFCTEXT('0.25|UNIFORM'),$);"]);
const ROOF = 'Install roof structure';
const TRAILING_PLASTERERS = "#9005=IFCRELASSIGNSTOPROCESS('0Rv1622TrailingPlaster',#6,$,$,(#112),$,#65,$);";
const OWN_KEPT_OWN_OWN = roofWith([156, 9003, 9010, 9011], [R9001, QUANTITY,
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS, TRAILING_PLASTERERS,
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);",
  "#9011=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#3',$,IFCTEXT('3|UNIFORM'),$);"]);
const OWN_KEPT_THREE_OWN = roofWith([156, 9003, 9010, 9011, 9013], [R9001, QUANTITY,
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS, TRAILING_PLASTERERS,
  "#9012=IFCRELASSIGNSTOPROCESS('0Rv1622TrailingBrickla',#6,$,$,(#110),$,#65,$);",
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);",
  "#9011=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#3',$,IFCTEXT('3|UNIFORM'),$);",
  "#9013=IFCPROPERTYSINGLEVALUE('34SuBObt1dKPNSent0osWG#4',$,IFCTEXT('1.5|UNIFORM'),$);"]);
const OWN_GROUPS_TWO_TASKS = epmWith([
  [ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9040,#9041,#9003,#9042));"],
  [ROOF_146, `${ROOF_146}\n#9030=IFCRELASSIGNSTOPROCESS('0Rv1622BlockTilers0001',#6,$,$,(#113),$,#65,$);\n#9031=IFCRELASSIGNSTOPROCESS('0Rv1622BlockPlaster001',#6,$,$,(#112),$,#65,$);`],
  ["#150=IFCRELASSIGNSTOPROCESS('0w6XCAzuS7w$xlYl_2Jydq',#6,$,$,(#113),$,#75,$);",
    "#150=IFCRELASSIGNSTOPROCESS('0w6XCAzuS7w$xlYl_2Jydq',#6,$,$,(#113),$,#75,$);\n#9032=IFCRELASSIGNSTOPROCESS('0Rv1622TilingPainter01',#6,$,$,(#114),$,#75,$);"],
  ["#169=IFCPROPERTYSET('2z0RMrhtKBv0FIXjwr_dlD',#6,'OPS_Assignments',$,(#168));", "#169=IFCPROPERTYSET('2z0RMrhtKBv0FIXjwr_dlD',#6,'OPS_Assignments',$,(#168,#9043,#9044,#9045,#9046));"],
], [], [R9001, QUANTITY,
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#3',$,IFCTEXT('0.5|UNIFORM'),$);",
  "#9004=IFCRELASSIGNSTOPROCESS('0Rv1620TrailingTiler01',#6,$,$,(#110),$,#65,$);",
  "#9033=IFCRELASSIGNSTOPROCESS('0Rv1622TilingMixed0001',#6,$,$,(#112,#354),$,#75,$);",
  "#9034=IFCRELASSIGNSTOPROCESS('0Rv1622TilingTrailBri1',#6,$,$,(#110),$,#75,$);",
  "#9035=IFCRELASSIGNSTOPROCESS('0Rv1622TilingTrailCar1',#6,$,$,(#111),$,#75,$);",
  "#9040=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#1',$,IFCTEXT('4|UNIFORM'),$);",
  "#9041=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#2',$,IFCTEXT('3|UNIFORM'),$);",
  "#9042=IFCPROPERTYSINGLEVALUE('34SuBObt1dKPNSent0osWG#4',$,IFCTEXT('1.5|UNIFORM'),$);",
  "#9043=IFCPROPERTYSINGLEVALUE('2qrZTe4qTtIvHW8Ux39K7x#1',$,IFCTEXT('3|UNIFORM'),$);",
  "#9044=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#2',$,IFCTEXT('0.5|UNIFORM'),$);",
  "#9045=IFCPROPERTYSINGLEVALUE('34SuBObt1dKPNSent0osWG#3',$,IFCTEXT('1.5|UNIFORM'),$);",
  "#9046=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#4',$,IFCTEXT('2.5|UNIFORM'),$);"]);

function roofRelations(bytes: Uint8Array): string[] {
  return [...new TextDecoder().decode(bytes).matchAll(/^#(\d+)=IFCRELASSIGNSTOPROCESS\('([^']*)',#\d+,\$,\$,\(([^)]*)\),\$,#65,([^,;]*)\);$/gm)]
    .map(m => `#${m[1]} ${m[2]} (${m[3]}) ${m[4]}`);
}

for (const [layout, source, opened, held] of [
  ['eigen #146 (Carpenters), bewaard #9001 (Carpenters met wand en hoeveelheid), eigen #9004 (Tilers)', OWN_KEPT_OWN,
    ['Carpenters 2', 'Carpenters 0.5', 'Tilers 4'], 1],
  ['#146 (Carpenters) van CorpusModel, bewaard #9001 (Carpenters met wand en hoeveelheid), #9004 (Tilers) van CorpusModel', FOREIGN_KEPT_FOREIGN,
    ['Carpenters 2', 'Carpenters 0.5', 'Tilers 4'], 1],
  ['eigen #146 (Carpenters) en direct daarna #9006 (Carpenters) van CorpusModel in het eigen blok, bewaard #9001, eigen #9004 (Tilers)', FOREIGN_NEXT_TO_OWN,
    ['Carpenters 2', 'Carpenters 3', 'Carpenters 0.5', 'Tilers 4'], 2],
] as const) {
  const label = `${VOLG}, eigen-plus-model.ifc met op het dak ${layout}`;
  const session = await openInStore(source);
  const st = () => session.store.getState();
  eq(`${label}: wat de planner bij openen op het dak ziet`, unitsOf(st() as unknown as Domain, ROOF), opened);
  const relations = roofRelations(source);
  const save = async (step: string) => {
    const { ifcSource, ...d } = session.snapshot(session.store);
    const result = await tryMerge(d as Domain, ifcSource!);
    eq(`${label}, ${step}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
    if (!result.ok) return;
    eq(`${label}, ${step}: elke relatie van het dak blijft op haar plek, met haar GlobalId en haar leden`, roofRelations(result.bytes), relations);
    eq(`${label}, ${step}: #9001 blijft bytegelijk`, lineIn(new TextDecoder().decode(result.bytes), 9001), R9001);
    const reopened = await openForeign(result.bytes);
    eq(`${label}, ${step}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, unitsOf(reopened, ROOF), unitsOf(d as Domain, ROOF));
    eq(`${label}, ${step}: na heropenen draagt #9001 de Carpenters die ze in de bron droeg`, boundEntries(result.bytes, [9001])['#9001 #111'], `${unitsOf(d as Domain, ROOF)[held].split(' ')[1]}|UNIFORM`);
    const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
    session.store.setState((x) => { x.ifcSource = prepared.source as never; });
  };
  st().updateTask(taskId(st(), 'Set up site'), { description: 'Hekken en keet plaatsen' });
  await save('alleen de omschrijving van Set up site gewijzigd');
  for (const a of st().assignments.filter(x => x.taskId === taskId(st(), ROOF))) st().updateAssignment(a.id, { unitsPerDay: a.unitsPerDay * 2 });
  await save('daarna op het dak elke hoeveelheid verdubbeld');
}

{
  const label = `${VOLG}, eigen-plus-model.ifc met het dak in twee eigen relaties: #146 (Carpenters) en #9004 (Tilers)`;
  const relations = roofRelations(TWO_OWN);
  const roofEdits: { name: string; edit: (s: AppState) => void; want: string[]; relations: string[] }[] = [
    { name: 'alleen de omschrijving van Set up site gewijzigd', edit: (s) => { s.updateTask(taskId(s, 'Set up site'), { description: 'Hekken' }); },
      want: ['Carpenters 2', 'Tilers 4'], relations },
    { name: 'op het dak Plasterers erbij', edit: (s) => { s.assignResource(taskId(s, ROOF), resourceId(s, 'Plasterers'), 1); },
      want: ['Carpenters 2', 'Tilers 4', 'Plasterers 1'], relations: [relations[0], '#9004 0Rv1620TrailingTiler01 (#113,#112) $'] },
    { name: 'op het dak Carpenters gewist', edit: (s) => { s.unassignResource(assignmentOf(s, ROOF, 'Carpenters').id); },
      want: ['Tilers 4'], relations: [relations[1]] },
    { name: 'op het dak Tilers gewist', edit: (s) => { s.unassignResource(assignmentOf(s, ROOF, 'Tilers').id); },
      want: ['Carpenters 2'], relations: [relations[0]] },
  ];
  for (const change of roofEdits) {
    const at = `${label}, ${change.name}`;
    const o = await openForeign(TWO_OWN);
    const edited: Domain = await storeEdit(cloneDomain(o), change.edit);
    const result = await tryMerge(edited, o.ifcSource!);
    eq(`${at}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
    if (!result.ok) continue;
    eq(`${at}: de eigen relaties houden hun GlobalId`, roofRelations(result.bytes), change.relations);
    eq(`${at}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, unitsOf(await openForeign(result.bytes), ROOF), change.want);
  }
}

{
  const label = `${VOLG}, eigen-plus-model.ifc met Carpenters twee keer in de bewaarde #9001 (0.5 en 0.25 per dag)`;
  const twice: { name: string; units: number; line: string; bound: string }[] = [
    { name: 'de eerste Carpenters van #9001 gewist', units: 0.5, line: "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620SecondCarpenter1',#6,$,$,(#354,#111),$,#65,#9002);", bound: '0.25|UNIFORM' },
    { name: 'de tweede Carpenters van #9001 gewist', units: 0.25, line: R9001, bound: '0.5|UNIFORM' },
  ];
  const o = await openForeign(CARPENTERS_TWICE);
  eq(`${label}: wat de planner bij openen op het dak ziet`, unitsOf(o, ROOF), ['Carpenters 2', 'Carpenters 0.5', 'Carpenters 0.25']);
  for (const change of twice) {
    const at = `${label}: ${change.name}`;
    const edited: Domain = await storeEdit(cloneDomain(o), (s) => {
      s.unassignResource(s.assignments.find(a => a.taskId === taskId(s, ROOF) && a.unitsPerDay === change.units)!.id);
    });
    const result = await tryMerge(edited, o.ifcSource!);
    eq(`${at}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
    if (!result.ok) continue;
    eq(`${at}: precies dat voorkomen verlaat #9001, de wand en de hoeveelheid blijven`, lineIn(new TextDecoder().decode(result.bytes), 9001), change.line);
    eq(`${at}: #9001 draagt na opslaan de Carpenters die bleef`, boundEntries(result.bytes, [9001])['#9001 #111'], change.bound);
    eq(`${at}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, unitsOf(await openForeign(result.bytes), ROOF), unitsOf(edited, ROOF));
  }
  const edited: Domain = await storeEdit(cloneDomain(o), (s) => { s.updateTask(taskId(s, 'Set up site'), { description: 'Hekken' }); });
  const result = await tryMerge(edited, o.ifcSource!);
  eq(`${label}: alleen de omschrijving van Set up site gewijzigd: #9001 blijft bytegelijk`,
    result.ok ? lineIn(new TextDecoder().decode(result.bytes), 9001) : result.error.cases.map(c => `${c.kind}: ${c.detail}`), R9001_TWICE);
}

const R1 = `${VOLG}, ronde 1 van de bevindingen`;

{
  const label = `${R1}, punt 1, bonsai-4d.ifc: omschrijving van Wand A, opslaan; Metselploeg gewist en weer toegewezen met 1 per dag, opslaan; alleen de omschrijving, opslaan`;
  const B4D = new TextEncoder().encode(readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8'));
  const session = await openInStore(B4D);
  const st = () => session.store.getState();
  const save = async (step: string) => {
    const { ifcSource, ...d } = session.snapshot(session.store);
    try {
      const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
      session.store.setState((x) => { x.ifcSource = prepared.source as never; });
      eq(`${label}, ${step}: na heropenen Wand A met dezelfde toewijzingen`, unitsOf(await openForeign(prepared.bytes), 'Wand A bouwen'), unitsOf(d as Domain, 'Wand A bouwen'));
      return { reused: prepared.bytes === ifcSource!.bytes, text: new TextDecoder().decode(prepared.bytes) };
    } catch (e) {
      eq(`${label}, ${step}: geschreven`, e instanceof MergeNeedsPhase2Error ? e.cases.map(c => `${c.kind}: ${c.detail}`) : String(e), 'geschreven');
      return undefined;
    }
  };
  const KEPT120 = "#120=IFCRELASSIGNSTOPROCESS('3rmDhv9f7mdZ0AEONco1oi',#119,$,$,(#118,#30),$,#104,#121);";
  st().updateTask(taskId(st(), 'Wand A bouwen'), { description: 'eerste' });
  const first = await save('eerste opslag');
  eq(`${label}, eerste opslag: #120 bindt Metselploeg`, first && lineIn(first.text, 120), KEPT120);
  const again = await save('nogmaals opslaan zonder wijziging');
  eq(`${label}, nogmaals opslaan zonder wijziging: de bron letterlijk terug`, again?.reused, true);
  st().unassignResource(assignmentOf(st(), 'Wand A bouwen', 'Metselploeg').id);
  st().assignResource(taskId(st(), 'Wand A bouwen'), resourceId(st(), 'Metselploeg'), 1);
  const second = await save('tweede opslag');
  eq(`${label}, tweede opslag: de nieuwe toewijzing neemt #120 niet over, de bron komt niet letterlijk terug`,
    second && { reused: second.reused, line: lineIn(second.text, 120) },
    { reused: false, line: "#120=IFCRELASSIGNSTOPROCESS('3rmDhv9f7mdZ0AEONco1oi',#119,$,$,(#30),$,#104,#121);" });
  st().updateTask(taskId(st(), 'Wand A bouwen'), { description: 'derde' });
  const third = await save('derde opslag');
  eq(`${label}, derde opslag: #120 blijft zoals de tweede opslag het schreef`, third && lineIn(third.text, 120), second && lineIn(second.text, 120));
}

{
  const label = `${R1}, punt 2, eigen-plus-model.ifc met op het dak eigen #146 (Carpenters), bewaard #9001 (Carpenters met wand en hoeveelheid) en eigen #9004 (Tilers): Plasterers erbij`;
  const o = await openForeign(OWN_KEPT_OWN);
  const edited: Domain = await storeEdit(cloneDomain(o), (s) => { s.assignResource(taskId(s, ROOF), resourceId(s, 'Plasterers'), 1); });
  eq(`${label}: wat de planner ziet`, unitsOf(edited, ROOF), ['Carpenters 2', 'Carpenters 0.5', 'Tilers 4', 'Plasterers 1']);
  const result = await tryMerge(edited, o.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
  if (result.ok) {
    const relations = roofRelations(OWN_KEPT_OWN);
    eq(`${label}: #146 en #9001 blijven, Plasterers komt in #9004 na Tilers`, roofRelations(result.bytes),
      [relations[0], relations[1], relations[2].replace('(#113)', '(#113,#112)')]);
    eq(`${label}: #9001 blijft bytegelijk en draagt de Carpenters van 0.5 per dag`,
      [lineIn(new TextDecoder().decode(result.bytes), 9001), boundEntries(result.bytes, [9001])['#9001 #111']], [R9001, '0.5|UNIFORM']);
    eq(`${label}: geen vreemd stuk gewijzigd of vervallen`, result.changes.map(c => `${c.kind} #${c.id}`), []);
    eq(`${label}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, unitsOf(await openForeign(result.bytes), ROOF), unitsOf(edited, ROOF));
  }
}

{
  const label = `${R1}, punt 3, eigen-plus-model.ifc met het dak in twee eigen relaties en #146 met een ander geldig GlobalId: Carpenters en Tilers gewist, Plasterers erbij`;
  const o = await openForeign(TWO_OWN_OTHER_GUID);
  const edited: Domain = await storeEdit(cloneDomain(o), (s) => {
    s.unassignResource(assignmentOf(s, ROOF, 'Carpenters').id);
    s.unassignResource(assignmentOf(s, ROOF, 'Tilers').id);
    s.assignResource(taskId(s, ROOF), resourceId(s, 'Plasterers'), 1);
  });
  const result = await tryMerge(edited, o.ifcSource!);
  eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
  if (result.ok) {
    const written = roofRelations(result.bytes);
    eq(`${label}: één relatie op het dak, met Plasterers en een GlobalId van geen van beide oude`,
      written.length === 1 && written[0].includes(' (#112) ') && !written[0].includes('1ppppppppppppppppppppp') && !written[0].includes('0Rv1620TrailingTiler01'), true);
    eq(`${label}: na heropenen dezelfde toewijzingen`, unitsOf(await openForeign(result.bytes), ROOF), ['Plasterers 1']);
  }
}

const R2 = `${VOLG}, ronde 2 van de bevindingen`;

{
  const label = `${R2}, punt 1, eigen-plus-model.ifc met op het dak eigen #146 (Carpenters), bewaard #9001, en direct na elkaar eigen #9004 (Tilers) en eigen #9005 (Plasterers)`;
  const relations = roofRelations(OWN_KEPT_OWN_OWN);
  const changes: { name: string; edit: (s: AppState) => void; relations: string[] }[] = [
    { name: 'Bricklayers erbij', edit: (s) => { s.assignResource(taskId(s, ROOF), resourceId(s, 'Bricklayers'), 1); },
      relations: [relations[0], relations[1], relations[2], relations[3].replace('(#112)', '(#112,#110)')] },
    { name: 'Tilers gewist', edit: (s) => { s.unassignResource(assignmentOf(s, ROOF, 'Tilers').id); },
      relations: [relations[0], relations[1], relations[3]] },
    { name: 'Plasterers gewist en Bricklayers erbij', edit: (s) => { s.unassignResource(assignmentOf(s, ROOF, 'Plasterers').id); s.assignResource(taskId(s, ROOF), resourceId(s, 'Bricklayers'), 1); },
      relations: [relations[0], relations[1], relations[2].replace('(#113)', '(#113,#110)')] },
    { name: 'Tilers naar Set up site en terug, zodat Plasterers vóór Tilers komt', edit: (s) => {
      const tilers = assignmentOf(s, ROOF, 'Tilers').id;
      s.moveAssignment(tilers, taskId(s, 'Set up site'));
      s.moveAssignment(tilers, taskId(s, ROOF));
    }, relations: [relations[0], relations[1], relations[3], relations[2]] },
  ];
  for (const change of changes) {
    const at = `${label}: ${change.name}`;
    const o = await openForeign(OWN_KEPT_OWN_OWN);
    const edited: Domain = await storeEdit(cloneDomain(o), change.edit);
    const result = await tryMerge(edited, o.ifcSource!);
    eq(`${at}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
    if (!result.ok) continue;
    eq(`${at}: elke eigen relatie die nog toewijzingen heeft, houdt haar GlobalId, haar plek en haar leden`, roofRelations(result.bytes), change.relations);
    eq(`${at}: #9001 blijft bytegelijk`, lineIn(new TextDecoder().decode(result.bytes), 9001), R9001);
    eq(`${at}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, unitsOf(await openForeign(result.bytes), ROOF), unitsOf(edited, ROOF));
  }
}

const RC = `${VOLG}, eigen relaties volgen de bewerkte volgorde`;
const ONE_OWN_23 = epmWith([[ROOF_146, ROOF_146.replace('2jUD8BMK15MjbFnxgCIsLN', '2jUD8BMK15MjbFnxgCIsLNx')]]);
const KEPT_OWN_23 = roofWith([156, 9003, 9010], [R9001, QUANTITY,
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS.replace('0Rv1620TrailingTiler01', '0Rv1620TrailingTilers01'),
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);"]);
const LATE_150 = "#150=IFCRELASSIGNSTOPROCESS('0Rv1620MixedTiling0001',#6,$,$,(#113,#354),$,#75,$);";
const LATE_150_OPS_GUID = LATE_150.replace('0Rv1620MixedTiling0001', () => '0w6XCAzuS7w$xlYl_2Jydq');
const LATE_TILING = epmWith([[ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9003,#9010));"], [MIXED_150[0], '']], [],
  [R9001.replace('(#111,#354)', '(#112,#354)'), QUANTITY,
    "#9003=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#1',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS.replace('(#113)', '(#110)'),
    "#9010=IFCPROPERTYSINGLEVALUE('34SuBObt1dKPNSent0osWG#2',$,IFCTEXT('4|UNIFORM'),$);", LATE_150]);
const R1637 = 'bevindingen ronde 1 van #1637';
const MIXED_PLASTERERS = "#9001=IFCRELASSIGNSTOPROCESS('0Rv1637MixedPlaster001',#6,$,$,(#112,#354),$,#65,$);";
const CORPUS_146 = ROOF_146.replace(',#6,', ',#330,');
const CORPUS_ROOF_MIXED = roofWith([156, 9003], [MIXED_PLASTERERS, "#9003=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#1',$,IFCTEXT('0.5|UNIFORM'),$);"]);
const CORPUS_ROOF_MIXED_SOURCE = new TextEncoder().encode(new TextDecoder().decode(CORPUS_ROOF_MIXED).replace(ROOF_146, () => CORPUS_146));
const OWN_MIXED_OWN_OWN = roofWith([156, 9003, 9010, 9013], [MIXED_PLASTERERS,
  "#9003=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#1',$,IFCTEXT('0.5|UNIFORM'),$);", TRAILING_TILERS,
  "#9012=IFCRELASSIGNSTOPROCESS('0Rv1622TrailingBrickla',#6,$,$,(#110),$,#65,$);",
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);",
  "#9013=IFCPROPERTYSINGLEVALUE('34SuBObt1dKPNSent0osWG#3',$,IFCTEXT('1.5|UNIFORM'),$);"]);
const ONE_CORPUS = epmWith([[ROOF_146, CORPUS_146]]);
const CORPUS_TILERS = "#9004=IFCRELASSIGNSTOPROCESS('0Rv1637CorpusTilers001',#330,$,$,(#113),$,#65,$);";
const OWN_23_CORPUS = roofWith([156, 9010], [CORPUS_TILERS, "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#1',$,IFCTEXT('4|UNIFORM'),$);"]);
const OWN_23_CORPUS_SOURCE = new TextEncoder().encode(new TextDecoder().decode(OWN_23_CORPUS).replace(ROOF_146, () => ROOF_146.replace('2jUD8BMK15MjbFnxgCIsLN', '2jUD8BMK15MjbFnxgCIsLNx')));
const CORPUS_THREE = epmWith([[ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9010,#9011));"],
  [ROOF_146, "#146=IFCRELASSIGNSTOPROCESS('0Rv1637CorpusThree001',#330,$,$,(#111,#113,#112),$,#65,$);"]], [], [
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#1',$,IFCTEXT('4|UNIFORM'),$);",
  "#9011=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#2',$,IFCTEXT('3|UNIFORM'),$);"]);
const CORPUS_TWO_AND_ONE = epmWith([[ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9010,#9011));"],
  [ROOF_146, "#146=IFCRELASSIGNSTOPROCESS('0Rv1637CorpusCarpTil01',#330,$,$,(#111,#113),$,#65,$);"]], [], [
  "#9004=IFCRELASSIGNSTOPROCESS('0Rv1637CorpusPlast0001',#330,$,$,(#112),$,#65,$);",
  "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#1',$,IFCTEXT('4|UNIFORM'),$);",
  "#9011=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#2',$,IFCTEXT('3|UNIFORM'),$);"]);
const CORPUS_TWO_ROOF = epmWith([[ROOF_SET, "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9010));"],
  [ROOF_146, CORPUS_146.replace('2jUD8BMK15MjbFnxgCIsLN', '0Rv1637CorpusCarpent01')]], [], [
  CORPUS_TILERS, "#9010=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#1',$,IFCTEXT('4|UNIFORM'),$);"]);
const FOUR_KEPT = epmWith([
  MIXED_150,
  ["#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156));", "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156,#9003));"],
  ["#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153));", "#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153,#9020));"],
  ["#159=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#0',$,IFCTEXT('2|UNIFORM'),$);", "#159=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('2|UNIFORM'),$);"],
  ["#160=IFCPROPERTYSET('3V1cmgMBj5k26HP1lqno3R',#6,'OPS_Assignments',$,(#159));", "#160=IFCPROPERTYSET('3V1cmgMBj5k26HP1lqno3R',#6,'OPS_Assignments',$,(#9021,#159));"],
], ["#9005=IFCRELASSIGNSTOPROCESS('0Rv1620FuzzRoofing00001',#6,$,$,(#112,#354),$,#69,$);"], [
  "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620SecondCarpenter1',#6,$,$,(#111,#354),$,#65,#9002);",
  '#9002=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.5),#7);',
  "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('0.5|UNIFORM'),$);",
  "#9004=IFCRELASSIGNSTOPROCESS('0Rv1620MasonryAfter9001',#6,$,$,(#113,#354),$,#63,$);",
  "#9020=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);",
  "#9021=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#0',$,IFCTEXT('3|UNIFORM'),$);",
]);
const awayAndBack = (s: AppState, resource: string) => {
  const a = assignmentOf(s, ROOF, resource).id;
  s.moveAssignment(a, taskId(s, 'Set up site'));
  s.moveAssignment(a, taskId(s, ROOF));
};
const guidsOf = (text: string) => [...text.matchAll(/^#\d+=IFCRELASSIGNSTOPROCESS\('([^']*)',[^;]*?,\(([^)]*)\),/gm)].map(m => ({ guid: m[1], members: m[2] }));

{
  const cases: { label: string; source: Uint8Array; edit: (s: AppState) => void; check: (text: string, relations: readonly string[], source: readonly string[]) => void }[] = [
    {
      label: `${R1637}, punt 1, #146 (Carpenters) van CorpusModel en Plasterers in de gemengde #9001: Carpenters van het dak gewist`,
      source: CORPUS_ROOF_MIXED_SOURCE,
      edit: (s) => { s.unassignResource(assignmentOf(s, ROOF, 'Carpenters').id); },
      check: (text, relations) => {
        eq(`${RC}, ${R1637}, punt 1: #146 vervalt, de gemengde #9001 blijft bytegelijk`, [relations, lineIn(text, 9001)], [['#9001 0Rv1637MixedPlaster001 (#112,#354) $'], MIXED_PLASTERERS]);
      },
    },
    ...([
      [['Plasterers', 'Carpenters', 'Bricklayers'], ['#9004 (#113)', '#9001 (#112,#354)', '#146 (#111)', '#9012 (#110)']],
      [['Plasterers', 'Tilers', 'Carpenters'], ['#9012 (#110)', '#9001 (#112,#354)', '#9004 (#113)', '#146 (#111)']],
    ] as const).map(([moves, want]) => ({
      label: `${R1637}, punt 2, eigen #146 (Carpenters), de gemengde #9001 (Plasterers), eigen #9004 (Tilers) en eigen #9012 (Bricklayers): ${moves.join(', ')} naar Set up site en terug`,
      source: OWN_MIXED_OWN_OWN,
      edit: (s: AppState) => { for (const resource of moves) awayAndBack(s, resource); },
      check: (text: string, relations: readonly string[], source: readonly string[]) => {
        const named = (r: string) => `#${source.find(x => x.split(' ')[1] === r.split(' ')[1])?.split(' ')[0].slice(1)} ${r.slice(r.indexOf('('), r.indexOf(')') + 1)}`;
        eq(`${RC}, ${R1637}, punt 2 (${moves.join(', ')}): elke relatie houdt haar GlobalId en minstens één lid, in de volgorde van de planner`,
          [relations.map(named), guidsOf(text).filter(r => r.members.trim() === '').length], [[...want], 0]);
      },
    })),
    {
      label: `${R1637}, punt 4, het dak alleen in #146 (Carpenters) van CorpusModel: Carpenters gewist en weer toegewezen met 2 per dag`,
      source: ONE_CORPUS,
      edit: (s) => {
        s.unassignResource(assignmentOf(s, ROOF, 'Carpenters').id);
        s.assignResource(taskId(s, ROOF), resourceId(s, 'Carpenters'), 2);
      },
      check: (_text, relations) => {
        eq(`${RC}, ${R1637}, punt 4: #146 vervalt met de oude toewijzing, de nieuwe staat in één eigen relatie met een eigen GlobalId`,
          [relations.length, / \(#111\) \$$/.test(relations[0] ?? ''), relations[0]?.split(' ')[1] !== '2jUD8BMK15MjbFnxgCIsLN'], [1, true, true]);
      },
    },
    ...([['alleen de omschrijving van Set up site', (s: AppState) => { s.updateTask(taskId(s, 'Set up site'), { description: 'Hekken' }); }, 2],
      ['Plasterers erbij op het dak', (s: AppState) => { s.assignResource(taskId(s, ROOF), resourceId(s, 'Plasterers'), 1); }, 3]] as const).map(([name, edit, count]) => ({
      label: `${R1637}, punt 5, eigen #146 met een GlobalId van 23 tekens naast #9004 (Tilers) van CorpusModel: ${name}`,
      source: OWN_23_CORPUS_SOURCE,
      edit,
      check: (text: string, relations: readonly string[]) => {
        eq(`${RC}, ${R1637}, punt 5 (${name}): elk GlobalId van een toewijzingsrelatie is geldig, #9004 blijft bytegelijk`,
          [guidsOf(text).filter(r => !/^[0-9A-Za-z_$]{22}$/.test(r.guid)), relations.length, lineIn(text, 9004)], [[], count, CORPUS_TILERS]);
      },
    })),

    {
      label: 'VP-24, eigen-plus-model.ifc met op het dak eigen #146, bewaard #9001 en direct na elkaar eigen #9004 (Tilers), #9005 (Plasterers) en #9012 (Bricklayers): Tilers naar Set up site en terug',
      source: OWN_KEPT_THREE_OWN,
      edit: (s) => {
        const tilers = assignmentOf(s, ROOF, 'Tilers').id;
        s.moveAssignment(tilers, taskId(s, 'Set up site'));
        s.moveAssignment(tilers, taskId(s, ROOF));
      },
      check: (text, relations, source) => {
        eq(`${RC}, VP-24: elke eigen relatie houdt haar GlobalId en haar leden, in de volgorde van de planner`, relations, [source[0], source[1], source[3], source[4], source[2]]);
        eq(`${RC}, VP-24: #9001 blijft bytegelijk`, lineIn(text, 9001), R9001);
      },
    },
    {
      label: 'knownbug 2906, eigen-plus-model.ifc met eigen #146 met een GlobalId van 23 tekens: alleen de omschrijving van Set up site',
      source: ONE_OWN_23,
      edit: (s) => { s.updateTask(taskId(s, 'Set up site'), { description: 'Hekken' }); },
      check: (_text, relations) => { eq(`${RC}, knownbug 2906: #146 krijgt het GlobalId van de writer`, relations, ['#146 2jUD8BMK15MjbFnxgCIsLN (#111) $']); },
    },
    {
      label: 'knownbug 2906, eigen-plus-model.ifc met eigen #146 met een GlobalId van 23 tekens: Plasterers erbij op het dak',
      source: ONE_OWN_23,
      edit: (s) => { s.assignResource(taskId(s, ROOF), resourceId(s, 'Plasterers'), 1); },
      check: (_text, relations) => { eq(`${RC}, knownbug 2906, Plasterers erbij: #146 met het GlobalId van de writer en beide leden`, relations, ['#146 2jUD8BMK15MjbFnxgCIsLN (#111,#112) $']); },
    },
    {
      label: 'knownbug 2907, #146 (Carpenters) en #9004 (Tilers) van CorpusModel rond de bewaarde #9001 (Carpenters met wand): Plasterers erbij',
      source: FOREIGN_KEPT_FOREIGN,
      edit: (s) => { s.assignResource(taskId(s, ROOF), resourceId(s, 'Plasterers'), 1); },
      check: (text, relations, source) => {
        eq(`${RC}, knownbug 2907, Plasterers erbij: de relaties van CorpusModel en #9001 blijven, Plasterers in een nieuwe eigen relatie`,
          [relations.slice(0, 3), relations.length, / \(#112\) \$$/.test(relations[3] ?? '') && !source.some(r => r.split(' ')[1] === relations[3].split(' ')[1])], [source, 4, true]);
        eq(`${RC}, knownbug 2907, Plasterers erbij: #146 en #9004 bytegelijk`, [lineIn(text, 146), lineIn(text, 9004)],
          [ROOF_146.replace(',#6,', ',#330,'), TRAILING_TILERS.replace(',#6,', ',#330,')]);
      },
    },
    {
      label: 'knownbug 2907, dezelfde bron: de Carpenters van 2 per dag gewist',
      source: FOREIGN_KEPT_FOREIGN,
      edit: (s) => { s.unassignResource(s.assignments.find(a => a.taskId === taskId(s, ROOF) && a.unitsPerDay === 2)!.id); },
      check: (_text, relations, source) => { eq(`${RC}, knownbug 2907, Carpenters 2 gewist: #146 vervalt, #9001 en #9004 blijven`, relations, [source[1], source[2]]); },
    },
    {
      label: 'knownbug 2907, dezelfde bron: de Carpenters van 0.5 per dag gewist',
      source: FOREIGN_KEPT_FOREIGN,
      edit: (s) => { s.unassignResource(s.assignments.find(a => a.taskId === taskId(s, ROOF) && a.unitsPerDay === 0.5)!.id); },
      check: (_text, relations, source) => {
        eq(`${RC}, knownbug 2907, Carpenters 0.5 gewist: alleen de Carpenters verlaat #9001`, relations, [source[0], source[1].replace('(#111,#354)', '(#354)'), source[2]]);
      },
    },
    {
      label: 'punt 5, eigen-plus-model.ifc met het dak in eigen #146, bewaard #9001 (Plasterers met wand) en eigen #9004 (Bricklayers), en Tiling alleen in de gemengde #150 aan het eind: alle toewijzingen van het dak naar Tiling en terug',
      source: LATE_TILING,
      edit: (s) => {
        const ids = s.assignments.filter(a => a.taskId === taskId(s, ROOF)).map(a => a.id);
        for (const id of ids) s.moveAssignment(id, taskId(s, 'Tiling'));
        for (const id of ids) s.moveAssignment(id, taskId(s, ROOF));
      },
      check: (text, relations, source) => {
        eq(`${RC}, punt 5: het dak komt na Tiling; Plasterers verlaat #9001, de eigen relaties houden hun GlobalId`,
          relations, ['#9001 0Rv1620SecondCarpenter1 (#354) #9002', source[0].replace('(#111)', '(#111,#112)'), source[2]]);
        eq(`${RC}, punt 5: #150 blijft bytegelijk`, lineIn(text, 150), LATE_150);
      },
    },
    {
      label: 'fuzz seed 8041 reeks 26, #146 (Carpenters) en #9004 (Tilers) van CorpusModel rond de bewaarde #9001 (Carpenters met wand): beide Carpenters gewist en Masonry crew erbij',
      source: FOREIGN_KEPT_FOREIGN,
      edit: (s) => {
        for (const a of s.assignments.filter(x => x.taskId === taskId(s, ROOF) && x.resourceId === resourceId(s, 'Carpenters'))) s.unassignResource(a.id);
        s.assignResource(taskId(s, ROOF), resourceId(s, 'Masonry crew'), 1);
      },
      check: (_text, relations, source) => {
        const guids = new Set(source.map(r => r.split(' ')[1]));
        eq(`${RC}, fuzz seed 8041 reeks 26: #146 vervalt, de Carpenters verlaat #9001, #9004 blijft, Masonry crew in een nieuwe eigen relatie met een eigen GlobalId`,
          [relations.slice(0, 2), relations.length, / \(#109\) \$$/.test(relations[2] ?? '') && !guids.has(relations[2].split(' ')[1])],
          [[source[1].replace('(#111,#354)', '(#354)'), source[2]], 3, true]);
      },
    },
    {
      label: 'fuzz seed 8041 reeks 28, #146 (Carpenters) en #9004 (Tilers) van CorpusModel rond de bewaarde #9001 (Carpenters met wand): Carpenters uit de bibliotheek en Tilers van het dak naar Build masonry walls',
      source: FOREIGN_KEPT_FOREIGN,
      edit: (s) => {
        s.removeResource(resourceId(s, 'Carpenters'));
        s.moveAssignment(assignmentOf(s, ROOF, 'Tilers').id, taskId(s, 'Build masonry walls'));
      },
      check: (_text, relations, source) => {
        eq(`${RC}, fuzz seed 8041 reeks 28: #146 en #9004 vervallen zonder leden, #9001 houdt alleen de wand`, relations, [source[1].replace('(#111,#354)', '(#354)')]);
      },
    },
    {
      label: 'fuzz seed 8041 reeks 28, dezelfde bron: Carpenters en Tilers uit de bibliotheek, Plasterers op het dak',
      source: FOREIGN_KEPT_FOREIGN,
      edit: (s) => {
        s.removeResource(resourceId(s, 'Carpenters'));
        s.removeResource(resourceId(s, 'Tilers'));
        s.assignResource(taskId(s, ROOF), resourceId(s, 'Plasterers'), 1);
      },
      check: (_text, relations, source) => {
        const guids = new Set(source.map(r => r.split(' ')[1]));
        const fresh = relations.filter(r => !guids.has(r.split(' ')[1]));
        eq(`${RC}, fuzz seed 8041 reeks 28, Plasterers op het dak: #9001 houdt de wand, Plasterers in een nieuwe eigen relatie met een eigen GlobalId`,
          [relations.length, relations.includes(source[1].replace('(#111,#354)', '(#354)')), fresh.length === 1 && / \(#112\) \$$/.test(fresh[0])], [2, true, true]);
      },
    },
    {
      label: 'fuzz seed 8041 reeks 39, eigen-plus-model.ifc met #9005, #150, #9001 en #9004 bewaard: Painters uit de bibliotheek en Bricklayers van Build masonry walls naar Painting',
      source: FOUR_KEPT,
      edit: (s) => {
        s.removeResource(resourceId(s, 'Painters'));
        s.moveAssignment(assignmentOf(s, 'Build masonry walls', 'Bricklayers').id, taskId(s, 'Painting'));
      },
      check: (text) => {
        eq(`${RC}, fuzz seed 8041 reeks 39: de eigen #151 van Painting houdt haar GlobalId met Bricklayers, de bewaarde relaties van het dak blijven`,
          [/^#\d+=IFCRELASSIGNSTOPROCESS\('2WL3GjdWAW4CZCtpKa7gjC',#\d+,\$,\$,\(#110\),\$,#77,\$\);$/m.test(text), lineIn(text, 9001)], [true, R9001]);
      },
    },
    {
      label: 'punt 5 met de gemengde #150 onder het GlobalId dat OPS voor Tiling uitgeeft: Bricklayers erbij op Tiling',
      source: new TextEncoder().encode(new TextDecoder().decode(LATE_TILING).replace(LATE_150, () => LATE_150_OPS_GUID)),
      edit: (s) => { s.assignResource(taskId(s, 'Tiling'), resourceId(s, 'Bricklayers'), 1); },
      check: (text) => {
        eq(`${RC}, #150 onder het GlobalId van OPS: #150 blijft bytegelijk en Bricklayers krijgt een nieuwe eigen relatie met een ander GlobalId`,
          [lineIn(text, 150), text.split("IFCRELASSIGNSTOPROCESS('0w6XCAzuS7w$xlYl_2Jydq'").length - 1], [LATE_150_OPS_GUID, 1]);
      },
    },
    ...([[0.5, ['#146', '#9006', 'nieuw (#114)', '#9001 (#354)']], [3, ['#146', '#9001', 'nieuw (#114)']]] as const).map(([units, want]) => ({
      label: `eigen #146 (Carpenters 2) en #9006 van CorpusModel (Carpenters 3) in het eigen blok, bewaard #9001 (Carpenters 0.5) en eigen #9004 (Tilers): de Carpenters van ${units} naar Extension foundations (nog zonder toewijzing) en Tilers wordt Painters`,
      source: FOREIGN_NEXT_TO_OWN,
      edit: (s: AppState) => {
        s.moveAssignment(s.assignments.find(a => a.taskId === taskId(s, ROOF) && a.unitsPerDay === units)!.id, taskId(s, 'Extension foundations'));
        s.unassignResource(assignmentOf(s, ROOF, 'Tilers').id);
        s.assignResource(taskId(s, ROOF), resourceId(s, 'Painters'), 1);
      },
      check: (_text: string, relations: readonly string[], source: readonly string[]) => {
        const named = (r: string) => {
          const at = source.findIndex(x => x.split(' ')[1] === r.split(' ')[1]);
          return at < 0 ? `nieuw ${r.slice(r.indexOf('('), r.indexOf(')') + 1)}` : r === source[at] ? r.split(' ')[0] : `${r.split(' ')[0]} ${r.slice(r.indexOf('('), r.indexOf(')') + 1)}`;
        };
        eq(`${RC}, Carpenters ${units} naar Extension foundations: elke relatie die een toewijzing houdt, houdt haar GlobalId, Painters in een nieuwe eigen relatie direct erachter`,
          relations.map(named), [...want]);
      },
    })),
  ];
  const taskOrder = (d: Domain) => [...new Set(d.assignments.map(a => d.tasks.find(t => t.id === a.taskId)!.name))];
  for (const c of cases) {
    const label = `${RC}, ${c.label}`;
    const o = await openForeign(c.source);
    const edited: Domain = await storeEdit(cloneDomain(o), c.edit);
    const result = await tryMerge(edited, o.ifcSource!);
    eq(`${label}: geschreven`, result.ok ? 'geschreven' : result.error.cases.map(k => `${k.kind}: ${k.detail}`), 'geschreven');
    if (!result.ok) continue;
    c.check(new TextDecoder().decode(result.bytes), roofRelations(result.bytes), roofRelations(c.source));
    const reopened = await openForeign(result.bytes);
    eq(`${label}: na heropenen dezelfde toewijzingen in dezelfde volgorde`, edited.tasks.map(t => unitsOf(reopened, t.name)), edited.tasks.map(t => unitsOf(edited, t.name)));
    eq(`${label}: na heropenen dezelfde volgorde van de taken`, taskOrder(reopened), taskOrder(edited));
  }
}

{
  const label = `${RC}, eigen #146 (Carpenters 2) en #9006 van CorpusModel (Carpenters 3), bewaard #9001 en eigen #9004: de Carpenters van 3 wordt Painters, opslaan; Tilers van Tiling naar Plastering, opslaan`;
  const session = await openInStore(FOREIGN_NEXT_TO_OWN);
  const st = () => session.store.getState();
  const save = async () => {
    const { ifcSource, ...d } = session.snapshot(session.store);
    const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
    session.store.setState((x) => { x.ifcSource = prepared.source as never; });
    return roofRelations(prepared.bytes).map(r => r.split(' ').slice(1, 3).join(' '));
  };
  st().unassignResource(st().assignments.find(a => a.taskId === taskId(st(), ROOF) && a.unitsPerDay === 3)!.id);
  st().assignResource(taskId(st(), ROOF), resourceId(st(), 'Painters'), 1);
  const first = await save();
  eq(`${label}: eerste opslag: #9006 vervalt, Painters komt bij Tilers in #9004`, first,
    ['2jUD8BMK15MjbFnxgCIsLN (#111)', '0Rv1620SecondCarpenter1 (#111,#354)', '0Rv1620TrailingTiler01 (#113,#114)']);
  st().moveAssignment(st().assignments.find(a => a.taskId === taskId(st(), 'Tiling'))!.id, taskId(st(), 'Plastering'));
  eq(`${label}: tweede opslag: #9006 komt niet terug op de Carpenters van #146`, await save(), first);
}

{
  const carried = (text: string) => [...text.matchAll(/^#\d+=IFCRELASSIGNSTOPROCESS\('(0Rv1637[^']*)',(#\d+),\$,\$,\(([^)]*)\),\$,#\d+,\$\);$/gm)]
    .map(m => `${m[1]} ${m[2]} (${m[3]})`);
  const nameOf = (text: string, id: string) => text.match(new RegExp(`^#${id}=IFC\\w*RESOURCE\\('[^']*',[^,]*,'([^']*)'`, 'm'))?.[1] ?? `#${id}`;
  const shown = (text: string) => carried(text).map(r => r.replace(/\(([^)]*)\)$/, (_m, list: string) => `(${list.split(',').map(id => nameOf(text, id.slice(1))).join(',')})`));
  const sessions: { label: string; source: Uint8Array; edit: (s: AppState) => void }[] = [
    { label: 'punt 3, het dak in #146 (Carpenters) en #9004 (Tilers) van CorpusModel: het dak gewist', source: CORPUS_TWO_ROOF, edit: (s) => { s.deleteTask(taskId(s, ROOF)); } },
    ...['Carpenters', 'Tilers', 'Plasterers'].flatMap(resource => [
      { label: `punt 3, het dak in #146 (Carpenters, Tilers, Plasterers) van CorpusModel: ${resource} van het dak gewist`, source: CORPUS_THREE,
        edit: (s: AppState) => { s.unassignResource(assignmentOf(s, ROOF, resource).id); } },
      { label: `punt 3, het dak in #146 (Carpenters, Tilers, Plasterers) van CorpusModel: ${resource} uit de bibliotheek`, source: CORPUS_THREE,
        edit: (s: AppState) => { s.removeResource(resourceId(s, resource)); } },
      { label: `punt 3, het dak in #146 (Carpenters, Tilers) en #9004 (Plasterers) van CorpusModel: ${resource} van het dak gewist`, source: CORPUS_TWO_AND_ONE,
        edit: (s: AppState) => { s.unassignResource(assignmentOf(s, ROOF, resource).id); } },
      { label: `punt 3, het dak in #146 (Carpenters, Tilers) en #9004 (Plasterers) van CorpusModel: ${resource} uit de bibliotheek`, source: CORPUS_TWO_AND_ONE,
        edit: (s: AppState) => { s.removeResource(resourceId(s, resource)); } },
    ]),
    ...([['een geldig GlobalId', OWN_23_CORPUS], ['een GlobalId van 23 tekens', OWN_23_CORPUS_SOURCE]] as const).map(([guid, source]) => ({
      label: `punt 3, eigen #146 (Carpenters) met ${guid} en #9004 (Tilers) van CorpusModel: Tilers van het dak gewist`, source,
      edit: (s: AppState) => { s.unassignResource(assignmentOf(s, ROOF, 'Tilers').id); } })),
  ];
  for (const c of sessions) {
    const label = `${RC}, ${R1637}, ${c.label}, opslaan, Ctrl+Z, opslaan`;
    const session = await openInStore(c.source);
    const st = () => session.store.getState();
    const save = async (step: string) => {
      const { ifcSource, ...d } = session.snapshot(session.store);
      try {
        const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
        session.store.setState((x) => { x.ifcSource = prepared.source as never; });
        const reopened = await openForeign(prepared.bytes);
        eq(`${label}, ${step}: na heropenen dezelfde toewijzingen`, (d as Domain).tasks.map(t => unitsOf(reopened, t.name)), (d as Domain).tasks.map(t => unitsOf(d as Domain, t.name)));
        return new TextDecoder().decode(prepared.bytes);
      } catch (e) {
        eq(`${label}, ${step}: geschreven`, e instanceof MergeNeedsPhase2Error ? e.cases.map(k => `${k.kind}: ${k.detail}`) : String(e), 'geschreven');
        return undefined;
      }
    };
    const before = shown(new TextDecoder().decode(c.source));
    c.edit(st());
    if (await save('eerste opslag') === undefined) continue;
    st().undo();
    const text = await save('tweede opslag');
    if (text !== undefined) eq(`${label}: elke relatie van CorpusModel komt terug met haar GlobalId, haar eigenaar en haar leden in de volgorde van de bron`, shown(text), before);
  }
}

const R2_1637 = 'bevindingen ronde 2 van #1637';
const corpusValue = (id: number, guid: string, k: number, units: string) => `#${id}=IFCPROPERTYSINGLEVALUE('${guid}#${k}',$,IFCTEXT('${units}|UNIFORM'),$);`;
const corpusRelation = (id: number, guid: string, members: string, task = 65) => `#${id}=IFCRELASSIGNSTOPROCESS('${guid}',#330,$,$,(${members}),$,#${task},$);`;
const roofValues = (ids: readonly number[]) => [ROOF_SET, `#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(${[156, ...ids].map(p => `#${p}`).join(',')}));`] as const;
const CARPENTERS_GUID = '1XVcwxvomwVx$qDRoCxjQu', TILERS_GUID = '3MF88qqAQonUM32TrGFdCU', PLASTERERS_GUID = '1Fx9PuEx1ka1W$mXmmN9s0';
const CORPUS_CARPENTERS_TWICE = epmWith([roofValues([9010, 9011]), [ROOF_146, corpusRelation(146, '0Rv1637CorpusDouble01', '#111,#111,#112')]], [], [
  corpusValue(9010, CARPENTERS_GUID, 1, '4'), corpusValue(9011, PLASTERERS_GUID, 2, '3')]);
const CORPUS_CARPENTERS_SPLIT = epmWith([roofValues([9010, 9011]), [ROOF_146, corpusRelation(146, '0Rv1637CorpusCarp2u01', '#111')]], [], [
  corpusRelation(9004, '0Rv1637CorpusCarpPla1', '#111,#112'), corpusValue(9010, CARPENTERS_GUID, 1, '4'), corpusValue(9011, PLASTERERS_GUID, 2, '3')]);
const CORPUS_MIXED_OWN = epmWith([roofValues([9010, 9011, 9012]), [ROOF_146, `${ROOF_146}\n${corpusRelation(9004, '0Rv1637MixCorpus00001', '#113,#111')}`]], [], [
  "#9005=IFCRELASSIGNSTOPROCESS('0Rv1637MixOwnPlaster1',#6,$,$,(#112),$,#65,$);",
  corpusValue(9010, TILERS_GUID, 1, '4'), corpusValue(9011, CARPENTERS_GUID, 2, '0.5'), corpusValue(9012, PLASTERERS_GUID, 3, '3')]);
const CORPUS_TWICE_OVER_TWO = epmWith([roofValues([9010, 9011, 9012, 9013]), [ROOF_146, corpusRelation(146, '0Rv1637DupTwoFirst001', '#111,#113,#111')]], [], [
  corpusRelation(9004, '0Rv1637DupTwoSecond01', '#113,#111'), corpusValue(9010, TILERS_GUID, 1, '4'), corpusValue(9011, CARPENTERS_GUID, 2, '0.5'),
  corpusValue(9012, TILERS_GUID, 3, '1.5'), corpusValue(9013, CARPENTERS_GUID, 4, '3')]);
const CORPUS_TWO_TASKS = epmWith([roofValues([9010]), [ROOF_146, corpusRelation(146, '0Rv1637TwoTaskRoof001', '#111,#110')],
  [MIXED_150[0], corpusRelation(150, '0Rv1637TwoTaskTile001', '#113,#111', 75)]], [], [corpusValue(9010, '34SuBObt1dKPNSent0osWG', 1, '1.5')]);

function corpusRelations(text: string): string[] {
  const nameOf = (id: string) => text.match(new RegExp(`^#${id}=IFC\\w+\\('[^']*',[^,]*,'((?:[^']|'')*)'`, 'm'))?.[1] ?? `#${id}`;
  return [...text.matchAll(/^#\d+=IFCRELASSIGNSTOPROCESS\('([^']*)',#330,\$,\$,\(([^)]*)\),\$,#(\d+),[^;]*\);$/gm)]
    .map(m => `${m[1]} ${nameOf(m[3])}: ${m[2].split(',').filter(Boolean).map(x => nameOf(x.trim().slice(1))).join(',')}`);
}

const planningKey = (d: View) => d.tasks.map(t => `${t.id}[${d.assignments.filter(a => a.taskId === t.id).map(a => `${a.id}|${a.resourceId}|${a.unitsPerDay}`).join(';')}]`).join(' ');
const assignmentUnits = (d: View) => d.tasks.flatMap(t => d.assignments.filter(a => a.taskId === t.id)
  .map(a => `${t.name}: ${d.resources.find(r => r.id === a.resourceId)?.name} ${a.unitsPerDay}`));

async function savedSession(source: Uint8Array) {
  const session = await openInStore(source);
  const st = () => session.store.getState();
  const seen = new Map<string, string[]>([[planningKey(st()), corpusRelations(new TextDecoder().decode(source))]]);
  let repeated = 0;
  const save = async (label: string): Promise<string[] | undefined> => {
    const { ifcSource, ...d } = session.snapshot(session.store);
    try {
      const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
      session.store.setState((x) => { x.ifcSource = prepared.source as never; });
      eq(`${label}: na heropenen dezelfde toewijzingen`, assignmentUnits(await openForeign(prepared.bytes)), assignmentUnits(d as Domain));
      const relations = corpusRelations(new TextDecoder().decode(prepared.bytes)), key = planningKey(st()), earlier = seen.get(key);
      if (earlier) {
        repeated++;
        eq(`${label}: dezelfde planning als eerder geeft dezelfde relaties van CorpusModel, met hun GlobalId, taak en leden in volgorde`, relations, earlier);
      } else seen.set(key, relations);
      return relations;
    } catch (e) {
      eq(`${label}: geschreven`, e instanceof MergeNeedsPhase2Error ? e.cases.map(k => `${k.kind}: ${k.detail}`) : String(e), 'geschreven');
      return undefined;
    }
  };
  return { st, save, repeated: () => repeated };
}

{
  const unassign = (s: AppState, resource: string, rank: number) =>
    s.unassignResource(s.assignments.filter(a => a.taskId === taskId(s, ROOF) && a.resourceId === resourceId(s, resource))[rank].id);
  const cases: { label: string; source: Uint8Array; steps: readonly (string | ((s: AppState) => void))[]; want: readonly (readonly string[] | undefined)[] }[] = [
    {
      label: 'punt 1, het dak in #146 (Carpenters, Tilers, Plasterers) van CorpusModel: Tilers gewist, opslaan, Plasterers gewist, opslaan, Ctrl+Z, opslaan, Ctrl+Z, opslaan',
      source: CORPUS_THREE,
      steps: [s => unassign(s, 'Tilers', 0), 'opslaan', s => unassign(s, 'Plasterers', 0), 'opslaan', 'ctrl+z', 'opslaan', 'ctrl+z', 'opslaan'],
      want: [['0Rv1637CorpusThree001 Install roof structure: Carpenters,Plasterers'], ['0Rv1637CorpusThree001 Install roof structure: Carpenters'],
        ['0Rv1637CorpusThree001 Install roof structure: Carpenters,Plasterers'], ['0Rv1637CorpusThree001 Install roof structure: Carpenters,Tilers,Plasterers']],
    },
    ...[1, 0].map(rank => ({
      label: `punt 2, het dak in #146 (Carpenters 2, Carpenters 4, Plasterers) van CorpusModel: Carpenters ${rank === 0 ? 2 : 4} gewist, opslaan, Ctrl+Z, opslaan`,
      source: CORPUS_CARPENTERS_TWICE,
      steps: [(s: AppState) => unassign(s, 'Carpenters', rank), 'opslaan', 'ctrl+z', 'opslaan'],
      want: [['0Rv1637CorpusDouble01 Install roof structure: Carpenters,Plasterers'], ['0Rv1637CorpusDouble01 Install roof structure: Carpenters,Carpenters,Plasterers']],
    })),
    {
      label: 'punt 3, het dak in #146 (Carpenters 2) en #9004 (Carpenters 4, Plasterers) van CorpusModel: het dak gewist, opslaan, Ctrl+Z, opslaan',
      source: CORPUS_CARPENTERS_SPLIT,
      steps: [s => { s.deleteTask(taskId(s, ROOF)); }, 'opslaan', 'ctrl+z', 'opslaan'],
      want: [[], ['0Rv1637CorpusCarp2u01 Install roof structure: Carpenters', '0Rv1637CorpusCarpPla1 Install roof structure: Carpenters,Plasterers']],
    },
  ];
  for (const c of cases) {
    const label = `${RC}, ${R2_1637}, ${c.label}`;
    const { st, save } = await savedSession(c.source);
    const written: (readonly string[] | undefined)[] = [];
    for (const step of c.steps) {
      if (step === 'opslaan') written.push(await save(`${label}, opslag ${written.length + 1}`));
      else if (step === 'ctrl+z') st().undo();
      else if (typeof step === 'function') step(st());
    }
    eq(`${label}: de relaties van CorpusModel per opslag`, written, c.want);
  }
}

{
  const SEED = 1637, PER_SOURCE = 16;
  const sources: readonly { name: string; bytes: Uint8Array }[] = [
    { name: 'het dak in #146 (Carpenters, Tilers, Plasterers) van CorpusModel', bytes: CORPUS_THREE },
    { name: 'het dak in #146 (Carpenters, Tilers) en #9004 (Plasterers) van CorpusModel', bytes: CORPUS_TWO_AND_ONE },
    { name: 'het dak in #146 (Carpenters twee keer, Plasterers) van CorpusModel', bytes: CORPUS_CARPENTERS_TWICE },
    { name: 'het dak in #146 (Carpenters) en #9004 (Carpenters, Plasterers) van CorpusModel', bytes: CORPUS_CARPENTERS_SPLIT },
    { name: 'het dak in eigen #146 (Carpenters), #9004 (Tilers, Carpenters) van CorpusModel en eigen #9005 (Plasterers)', bytes: CORPUS_MIXED_OWN },
    { name: 'het dak in #146 (Carpenters, Tilers, Carpenters) en #9004 (Tilers, Carpenters) van CorpusModel', bytes: CORPUS_TWICE_OVER_TWO },
    { name: 'het dak en Tiling elk in een relatie van CorpusModel met Carpenters', bytes: CORPUS_TWO_TASKS },
    { name: '#146 (Carpenters) en #9004 (Tilers) van CorpusModel rond de bewaarde #9001 (Carpenters met wand)', bytes: FOREIGN_KEPT_FOREIGN },
  ];
  const random = seeded(SEED);
  let saves = 0, restored = 0;
  for (const source of sources) {
    for (let run = 0; run < PER_SOURCE; run++) {
      const { st, save, repeated } = await savedSession(source.bytes);
      const steps: string[] = [];
      let done = 0, undone = 0;
      const length = 5 + Math.floor(random() * 8);
      for (let i = 0; i < length; i++) {
        const k = random(), s = st(), before = s.historyEvents.length;
        if (k < 0.3) {
          steps.push('opslaan');
          if (await save(`${RC}, ${R2_1637}, reeksfuzz seed ${SEED}, ${source.name}, reeks ${run}: ${steps.join('; ')}`) !== undefined) saves++;
          continue;
        }
        if (k < 0.45) {
          if (done - undone > 0) { s.undo(); undone++; steps.push('Ctrl+Z'); }
          continue;
        }
        if (k < 0.52) {
          if (undone > 0) { s.redo(); undone--; steps.push('Ctrl+Y'); }
          continue;
        }
        const roof = s.tasks.find(t => t.name === ROOF)?.id;
        const pool = s.assignments.filter(a => a.taskId === roof || random() < 0.3);
        if (k < 0.8) {
          if (pool.length === 0) continue;
          const a = pool[Math.floor(random() * pool.length)];
          const rank = s.assignments.filter(x => x.taskId === a.taskId && x.resourceId === a.resourceId).indexOf(a);
          steps.push(`${s.tasks.find(t => t.id === a.taskId)!.name} - ${s.resources.find(r => r.id === a.resourceId)!.name} #${rank}`);
          s.unassignResource(a.id);
        } else if (k < 0.87) {
          const used = s.resources.filter(r => s.assignments.some(a => a.resourceId === r.id));
          if (used.length === 0) continue;
          const r = used[Math.floor(random() * used.length)];
          steps.push(`${r.name} uit de bibliotheek`);
          s.removeResource(r.id);
        } else if (k < 0.94) {
          const tasks = s.tasks.filter(t => s.assignments.some(a => a.taskId === t.id));
          if (tasks.length === 0) continue;
          const t = tasks[Math.floor(random() * tasks.length)];
          steps.push(`${t.name} gewist`);
          s.deleteTask(t.id);
        } else {
          const r = s.resources[Math.floor(random() * s.resources.length)];
          if (!r || roof === undefined) continue;
          steps.push(`dak + ${r.name}`);
          s.assignResource(roof, r.id, 1);
        }
        const grown = st().historyEvents.length - before;
        if (grown > 0) { done = done - undone + grown; undone = 0; }
      }
      restored += repeated();
    }
  }
  eq(`${RC}, ${R2_1637}, reeksfuzz seed ${SEED}: er is geschreven, ook na Ctrl+Z`, [saves > 0, restored > 0], [true, true]);
  console.log(`reeksfuzz seed ${SEED}: ${saves} keer geschreven, ${restored} keer met een planning die al eerder was geschreven of in de bron stond`);
}

function survivingRelations(bytes: Uint8Array, rows: View): string[] {
  const text = new TextDecoder().decode(bytes);
  const nameOf = (id: string) => text.match(new RegExp(`^#${id}=IFC\\w+\\('[^']*',[^,]*,'((?:[^']|'')*)'`, 'm'))?.[1];
  const ids = new Map<string, string[]>();
  for (const a of rows.assignments) {
    const key = `${rows.tasks.find(t => t.id === a.taskId)?.name}|${rows.resources.find(r => r.id === a.resourceId)?.name}`;
    ids.set(key, [...(ids.get(key) ?? []), a.id]);
  }
  const seen = new Map<string, number>(), out: string[] = [];
  for (const m of text.matchAll(/^#\d+=IFCRELASSIGNSTOPROCESS\('([^']*)',[^;]*?,\(([^)]*)\),\$,#(\d+),[^,;]*\);$/gm)) {
    const task = nameOf(m[3]);
    const bound = [...m[2].matchAll(/#(\d+)/g)].flatMap(([, member]) => {
      const name = /^#\d+=IFC\w*RESOURCE\(/m.test(text.match(new RegExp(`^#${member}=.*$`, 'm'))?.[0] ?? '') ? nameOf(member) : undefined;
      if (name === undefined) return [];
      const key = `${task}|${name}`, rank = seen.get(key) ?? 0;
      seen.set(key, rank + 1);
      const id = ids.get(key)?.[rank];
      return id === undefined ? [] : [id];
    });
    if (bound.length > 0) out.push(`${m[1]} ${task}: ${bound.join(',')}`);
  }
  return out;
}

const ALLOWED_REFUSALS: readonly string[] = [];

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FUZZ_SEED = 804, FUZZ_PER_SOURCE = 12;
const FUZZ_SOURCES: readonly { name: string; bytes: Uint8Array; kept: readonly number[] }[] = [
  { name: 'eigen-plus-model.ifc met het dak in eigen #146, bewaard #9001 en eigen #9004', kept: [9001], bytes: OWN_KEPT_OWN },
  { name: 'eigen-plus-model.ifc met Carpenters twee keer in de bewaarde #9001', kept: [9001], bytes: CARPENTERS_TWICE },
  {
    name: 'eigen-plus-model.ifc met #9005, #150, #9001 en #9004 bewaard',
    kept: [9005, 150, 9001, 9004],
    bytes: FOUR_KEPT,
  },
  {
    name: 'bonsai-4d.ifc met #9100 van Wand B en #9101 van Stucwerk',
    kept: [120, 9100, 9101],
    bytes: bonsaiWith([WAND_B, "#9101=IFCRELASSIGNSTOPROCESS('0Rv1620BonsaiStuc00001',#119,$,$,(#118,#30),$,#131,#121);"]),
  },
  {
    name: 'eigen-plus-model.ifc met Carpenters drie keer op het dak (#146, #9006 en #9001) en #151 gemengd',
    kept: [9005, 9006, 151, 9001, 9004],
    bytes: epmWith([
      ["#156=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#0',$,IFCTEXT('2|UNIFORM'),$);", "#156=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('2|UNIFORM'),$);"],
      ["#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156));", "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#9008,#156,#9003));"],
      MIXED_151,
      ["#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153));", "#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153,#9020));"],
      ["#159=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#0',$,IFCTEXT('2|UNIFORM'),$);", "#159=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#1',$,IFCTEXT('2|UNIFORM'),$);"],
      ["#160=IFCPROPERTYSET('3V1cmgMBj5k26HP1lqno3R',#6,'OPS_Assignments',$,(#159));", "#160=IFCPROPERTYSET('3V1cmgMBj5k26HP1lqno3R',#6,'OPS_Assignments',$,(#9021,#159));"],
    ], [
      "#9005=IFCRELASSIGNSTOPROCESS('0Rv1620FuzzRoofing00001',#6,$,$,(#112,#354),$,#69,$);",
      "#9006=IFCRELASSIGNSTOPROCESS('0Rv1620FirstCarpenter01',#6,$,$,(#111,#354),$,#65,#9007);",
    ], [
      "#9001=IFCRELASSIGNSTOPROCESS('0Rv1620SecondCarpenter1',#6,$,$,(#111,#354),$,#65,#9002);",
      '#9002=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.5),#7);',
      "#9003=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#2',$,IFCTEXT('0.5|UNIFORM'),$);",
      "#9004=IFCRELASSIGNSTOPROCESS('0Rv1620MasonryAfter9001',#6,$,$,(#113,#354),$,#63,$);",
      '#9007=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(3.25),#7);',
      "#9008=IFCPROPERTYSINGLEVALUE('1XVcwxvomwVx$qDRoCxjQu#0',$,IFCTEXT('0.25|UNIFORM'),$);",
      "#9020=IFCPROPERTYSINGLEVALUE('3MF88qqAQonUM32TrGFdCU#2',$,IFCTEXT('4|UNIFORM'),$);",
      "#9021=IFCPROPERTYSINGLEVALUE('1Fx9PuEx1ka1W$mXmmN9s0#0',$,IFCTEXT('3|UNIFORM'),$);",
    ]),
  },
  { name: 'eigen-plus-model.ifc met het dak in twee eigen relaties, #146 met een ander geldig GlobalId', kept: [], bytes: TWO_OWN_OTHER_GUID },
  { name: 'eigen-plus-model.ifc met het dak in eigen #146, bewaard #9001 en direct na elkaar eigen #9004 en #9005', kept: [9001], bytes: OWN_KEPT_OWN_OWN },
  { name: 'eigen-plus-model.ifc met het dak in eigen #146, bewaard #9001 en direct na elkaar eigen #9004, #9005 en #9012', kept: [9001], bytes: OWN_KEPT_THREE_OWN },
  { name: 'eigen-plus-model.ifc met drie eigen relaties van het dak en twee van Tiling na elkaar in het eigen blok, en bewaarde #9001 en #9033 met eigen relaties erna', kept: [9001, 9033], bytes: OWN_GROUPS_TWO_TASKS },
  { name: 'eigen-plus-model.ifc met #146 (Carpenters) en #9004 (Tilers) van CorpusModel rond de bewaarde #9001 (Carpenters met wand)', kept: [9001], bytes: FOREIGN_KEPT_FOREIGN },
  { name: 'eigen-plus-model.ifc met eigen #146 en #9006 van CorpusModel (beide Carpenters) in het eigen blok, bewaard #9001 en eigen #9004', kept: [9001], bytes: FOREIGN_NEXT_TO_OWN },
  { name: 'eigen-plus-model.ifc met het dak in eigen #146, bewaard #9001 en eigen #9004 met een GlobalId van 23 tekens', kept: [9001], bytes: KEPT_OWN_23 },
  { name: 'eigen-plus-model.ifc met het dak in eigen #146, bewaard #9001 (Plasterers) en eigen #9004 (Bricklayers), en Tiling alleen in de gemengde #150 aan het eind, onder het GlobalId dat OPS voor Tiling uitgeeft', kept: [9001, 150], bytes: new TextEncoder().encode(new TextDecoder().decode(LATE_TILING).replace(LATE_150, () => LATE_150_OPS_GUID)) },
  { name: 'bonsai-4d.ifc', kept: [120, 151], bytes: new TextEncoder().encode(readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8')) },
  { name: 'eigen-plus-model.ifc met het dak in #146 (Carpenters) van CorpusModel en de gemengde #9001 (Plasterers)', kept: [9001], bytes: CORPUS_ROOF_MIXED_SOURCE },
  { name: 'eigen-plus-model.ifc met het dak in eigen #146, de gemengde #9001, eigen #9004 en eigen #9012', kept: [9001], bytes: OWN_MIXED_OWN_OWN },
  { name: 'eigen-plus-model.ifc met het dak alleen in #146 (Carpenters) van CorpusModel', kept: [], bytes: ONE_CORPUS },
  { name: 'eigen-plus-model.ifc met eigen #146 met een GlobalId van 23 tekens naast #9004 (Tilers) van CorpusModel', kept: [], bytes: OWN_23_CORPUS_SOURCE },
  { name: 'eigen-plus-model.ifc met het dak in #146 (Carpenters, Tilers, Plasterers) van CorpusModel', kept: [], bytes: CORPUS_THREE },
  { name: 'eigen-plus-model.ifc met het dak in #146 (Carpenters, Tilers) en #9004 (Plasterers) van CorpusModel', kept: [], bytes: CORPUS_TWO_AND_ONE },
];

{
  const random = seeded(FUZZ_SEED);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
  const units = (d: View) => d.tasks.flatMap(t => d.assignments.filter(a => a.taskId === t.id)
    .map(a => `${t.name}: ${d.resources.find(r => r.id === a.resourceId)?.name} ${a.unitsPerDay}`));
  const taskOrder = (d: View) => [...new Set(d.assignments.map(a => d.tasks.find(t => t.id === a.taskId)!.name))];
  const tally = { geschreven: 0, geweigerd: 0 };
  for (const fixture of FUZZ_SOURCES) {
    for (let run = 0; run < FUZZ_PER_SOURCE; run++) {
      const session = await openInStore(fixture.bytes);
      const st = () => session.store.getState();
      const steps: string[] = [];
      let done = 0, undone = 0, extra = 0;
      const edit = (): string => {
        const s = st(), before = s.historyEvents.length;
        const tasks = s.tasks.filter(t => t.childIds.length === 0 && !t.isMilestone);
        const k = random();
        if (k < 0.08) {
          if (done - undone === 0) return 'geen Ctrl+Z: nog niets eigens gedaan';
          s.undo(); undone++; return 'Ctrl+Z';
        }
        if (k < 0.12) {
          if (undone === 0) return 'geen Ctrl+Y';
          s.redo(); undone--; return 'Ctrl+Y';
        }
        if (tasks.length === 0 || s.resources.length === 0) return 'geen taak of resource';
        let step: string;
        if (k < 0.14) {
          const task = pick(tasks);
          s.deleteTask(task.id);
          step = `${task.name} gewist`;
        } else if (k < 0.16) {
          const resource = pick(s.resources);
          s.removeResource(resource.id);
          step = `${resource.name} uit de bibliotheek`;
        } else if (k < 0.32) {
          const task = pick(tasks);
          if (random() < 0.2) {
            const id = s.addResource({ name: `Nieuw${++extra}`, ...LABOR });
            s.assignResource(task.id, id, 1);
            step = `${task.name} + Nieuw${extra}`;
          } else {
            const resource = pick(s.resources);
            s.assignResource(task.id, resource.id, 1);
            step = `${task.name} + ${resource.name}`;
          }
        } else {
          if (s.assignments.length === 0) return 'geen toewijzing';
          const a = pick(s.assignments);
          const taskName = s.tasks.find(t => t.id === a.taskId)!.name, resourceName = s.resources.find(r => r.id === a.resourceId)!.name;
          if (k < 0.55) {
            s.unassignResource(a.id);
            step = `${taskName} - ${resourceName}`;
          } else if (k < 0.8) {
            const resource = pick(s.resources);
            s.unassignResource(a.id);
            s.assignResource(a.taskId, resource.id, 1);
            step = `${taskName}: ${resourceName} wordt ${resource.name}`;
          } else {
            const target = pick(tasks);
            step = `${resourceName} van ${taskName} naar ${target.name}${s.moveAssignment(a.id, target.id) ? '' : ' (kan niet)'}`;
          }
        }
        const grown = st().historyEvents.length - before;
        if (grown > 0) { done = done - undone + grown; undone = 0; }
        return step;
      };
      const rounds = random() < 0.5 ? 1 : 2;
      let refused = false;
      for (let round = 0; round < rounds; round++) {
        const base = survivingRelations(st().ifcSource!.bytes, st());
        const count = 1 + Math.floor(random() * 3);
        for (let j = 0; j < count; j++) steps.push(edit());
        const label = `merge-route (flag aan), vaste fuzz seed ${FUZZ_SEED}, ${fixture.name}, reeks ${run}, opslag ${round + 1}: ${steps.join('; ')}`;
        const { ifcSource, ...d } = session.snapshot(session.store);
        const before = boundEntries(ifcSource!.bytes, fixture.kept);
        try {
          const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
          session.store.setState((x) => {
            x.ifcSource = prepared.source as never;
            if (prepared.adoptedTaskGlobalIds) x.ifcGlobalIds = { ...x.ifcGlobalIds, ...prepared.adoptedTaskGlobalIds };
          });
          tally.geschreven++;
          const reopened = await openForeign(prepared.bytes);
          eq(`${label}: na heropenen dezelfde toewijzingen`, units(reopened), units(d as Domain));
          eq(`${label}: na heropenen dezelfde volgorde van de taken`, taskOrder(reopened), taskOrder(d as Domain));
          const after = boundEntries(prepared.bytes, fixture.kept);
          const within = (part: readonly string[], whole: readonly string[]) => { let k = 0; return part.every(x => { while (k < whole.length && whole[k] !== x) k++; return k++ < whole.length; }); };
          const shifted = Object.entries(after).filter(([key, value]) => before[key] !== undefined && before[key] !== 'geen' && !within(value.split(','), before[key].split(',')))
            .map(([key, value]) => `${key}: ${before[key]} wordt ${value}`);
          eq(`${label}: elk bewaard lid houdt zijn binding`, shifted, []);
          const present = new Set(d.assignments.map(a => `${d.tasks.find(t => t.id === a.taskId)?.name}: ${a.id}`));
          const written = new TextDecoder().decode(prepared.bytes);
          eq(`${label}: elke relatie met een toewijzing die bij haar taak blijft, houdt haar GlobalId`,
            base.filter((entry) => {
              if (!/^[0-9A-Za-z_$]{22}$/.test(entry.slice(0, entry.indexOf(' ')))) return false;
              const task = entry.slice(entry.indexOf(' ') + 1, entry.indexOf(': '));
              return entry.slice(entry.indexOf(': ') + 2).split(',').some(id => present.has(`${task}: ${id}`))
                && !written.includes(`IFCRELASSIGNSTOPROCESS('${entry.slice(0, entry.indexOf(' '))}'`);
            }), []);
        } catch (e) {
          tally.geweigerd++;
          const reasons = e instanceof MergeNeedsPhase2Error
            ? [...new Set(e.cases.map(c => `${c.kind}: ${c.detail.slice(c.detail.indexOf(': ') + 2)}`))] : [String(e)];
          eq(`${label}: geweigerd met een toegestane reden`, reasons.filter(r => !ALLOWED_REFUSALS.includes(r)), []);
          refused = true;
          break;
        }
      }
      if (refused) continue;
      const label = `merge-route (flag aan), vaste fuzz seed ${FUZZ_SEED}, ${fixture.name}, reeks ${run}, daarna alleen een omschrijving: ${steps.join('; ')}`;
      const previous = new TextDecoder().decode(st().ifcSource!.bytes);
      st().updateTask(st().tasks[0].id, { description: `Omschrijving na reeks ${run}` });
      const { ifcSource, ...d } = session.snapshot(session.store);
      try {
        const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
        tally.geschreven++;
        const written = new TextDecoder().decode(prepared.bytes);
        eq(`${label}: elke bewaarde relatie blijft zoals de vorige opslag haar schreef`, fixture.kept.map(id => lineIn(written, id)), fixture.kept.map(id => lineIn(previous, id)));
        eq(`${label}: na heropenen dezelfde toewijzingen`, units(await openForeign(prepared.bytes)), units(d as Domain));
      } catch (e) {
        tally.geweigerd++;
        eq(`${label}: geschreven`, e instanceof MergeNeedsPhase2Error ? e.cases.map(c => `${c.kind}: ${c.detail}`) : String(e), 'geschreven');
      }
    }
  }
  eq(`merge-route (flag aan), vaste fuzz seed ${FUZZ_SEED}: er is geschreven`, tally.geschreven > 0, true);
  console.log(`vaste fuzz seed ${FUZZ_SEED}: ${tally.geschreven} keer geschreven, ${tally.geweigerd} keer geweigerd met een toegestane reden`);
}

finish('resource-volgorde');
