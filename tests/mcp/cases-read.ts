import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import { execute } from '@/commands/execute';
import { getCommand } from '@/commands/registry';
import type { CommandContext, CommandResult, CommandOk } from '@/commands/command';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { WorkCalendar } from '@/types/calendar';
import { holdAutoCalc } from '@/state/editHold';
import { countCriticalActivities } from '@/engine/scheduler/scheduleAnalysis';
import { createSnapshot, documentDataChanged } from '@/state/snapshot';
import { historyDepthsForActiveScope } from '@/state/sessionHistory';

const S = () => useAppStore.getState();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    ...over,
  });
}

async function callOk(id: string, params: unknown = {}): Promise<any> {
  const res = await execute(id, params, makeCtx());
  assert(res.ok, `command ${id} gaf een fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data;
}

async function callErr(id: string, params: unknown = {}): Promise<CommandResult> {
  return execute(id, params, makeCtx());
}

function loadBenchmark(size: number) {
  const gen = generateBenchmarkProject(size);
  S().applyLoadedProject(gen, { filePath: null, recompute: true });
  return gen;
}

const CLEAN_WORKDAYS = [1, 2, 3, 4, 5];
function cleanProject(): void {
  S().newProject();
  const base = S().calendar;
  S().setCalendar({ ...base, workDays: [...CLEAN_WORKDAYS], holidays: [] } as WorkCalendar);
  S().setProject({ startDate: '2026-06-01', name: 'Schoon testproject' });
}

function writableFields(id: string, ...path: string[]): string[] {
  const params = getCommand(id)!.params as Record<string, any>;
  return Object.keys(path.reduce((node, key) => node.properties[key].items ?? node.properties[key], params).properties);
}

function writable(read: Record<string, unknown>, fields: string[]): Record<string, unknown> {
  return Object.fromEntries(fields.filter((field) => field in read).map((field) => [field, read[field]]));
}

function projectWithUnroundedValues(): { task: string; copy: string } {
  cleanProject();
  S().setProject({ statusDate: '2026-06-20' });
  const band = [{ start: 450, end: 720 }, { start: 750, end: 960 }];
  S().setCalendar({
    ...S().calendar, workStartHour: 7.5, workEndHour: 16, hoursPerDay: 8, simpleBreakStartMinute: 720, simpleBreakDurationMinutes: 60,
    holidays: [{ name: 'Laat', startDate: '2026-12-25', endDate: '2026-12-25' }, { name: 'Vroeg', startDate: '2026-01-01', endDate: '2026-01-01' }],
  });
  const hours = S().addCalendar({ ...S().calendar, name: 'Uren', workTime: { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] } } });
  const time = { ...createDefaultTaskTime('2026-06-01', 16, 'hours', S().calendars.find((c) => c.id === hours)), completion: 0.996, actualStart: '2026-06-01T07:30' };
  const [task, copy] = ['Origineel', 'Kopie'].map((name) => S().addTask({ name, calendarId: hours, time: { ...time } }));
  const other = S().addTask({ name: 'Ander', time: createDefaultTaskTime('2026-06-01', 3) });
  for (const lag of [{ lagDays: 0, lagPercent: 0 }, { lagDays: 0, lagMinutes: 240 }, { lagDays: 2, lagUnit: 'ELAPSEDTIME' as const }, { lagDays: 1 / 3 }]) {
    const predecessorId = S().addTask({ name: 'Voorganger', time: createDefaultTaskTime('2026-05-01', 1) });
    S().addSequence({ predecessorId, successorId: other, type: 'FINISH_START', ...lag });
  }
  const crew = S().addResource({ name: 'Ploeg', type: 'CREW', description: '', maxUnits: 1 });
  S().assignResource(other, crew, 1 / 3);
  useAppStore.setState((s) => {
    s.tasks.find((t) => t.id === task)!.splitGaps = [{ afterMinutes: 135, gapMinutes: 15, source: 'user' }];
    for (const id of [task, copy]) s.tasks.find((t) => t.id === id)!.status = 'STARTED';
  });
  S().runCPM();
  return { task, copy };
}

test('wat een leesopdracht teruggeeft, neemt de schrijfopdracht aan zonder iets te wijzigen', async () => {
  projectWithUnroundedValues();
  const steps = () => historyDepthsForActiveScope(S()).undoDepth;
  const unchanged = async (id: string, params: unknown) => {
    const before = { data: createSnapshot(S()), steps: steps(), dirty: S().isDirty };
    await callOk(id, params);
    assert(!documentDataChanged(before.data, createSnapshot(S())), `${id} wijzigt niets: ${JSON.stringify(params)}`);
    assertEq({ steps: steps(), dirty: S().isDirty }, { steps: before.steps, dirty: before.dirty }, `${id}: geen stap, niet gewijzigd`);
  };
  for (const { id } of S().tasks) {
    const read = await callOk('task.get', { taskId: id });
    await unchanged('task.update', { updates: [{ id, fields: writable(read, writableFields('task.update', 'updates', 'fields')), progress: read.progress }] });
    if (read.interruptions) await unchanged('task.setInterruptions', { taskId: id, interruptions: read.interruptions });
    for (const relation of read.predecessors) await unchanged('dependency.update', { updates: [relation] });
    for (const assignment of read.assignments) await unchanged('assignment.edit', { actions: [{ action: 'update', ...assignment }] });
  }
  for (const calendar of (await callOk('calendar.list')).calendars) await unchanged('calendar.update', { calendars: [calendar] });
  for (const resource of (await callOk('resource.list')).resources) {
    await unchanged('resource.edit', { actions: [{ action: 'update', ...writable(resource, writableFields('resource.edit', 'actions')) }] });
  }
  await unchanged('project.update', writable((await callOk('project.get')).project, writableFields('project.update')));
});

test('één wijziging met de rest zoals gelezen geeft precies wat die wijziging alleen geeft', async () => {
  const { task } = projectWithUnroundedValues();
  const start = S();
  const result = async (id: string, params: unknown) => {
    useAppStore.setState(start, true);
    const { calendars: _rows, ...answer } = await callOk(id, params);
    const { project: { modifiedAt: _time, ...project }, ...document } = createSnapshot(S());
    return JSON.parse(JSON.stringify({ answer, project, document, steps: historyDepthsForActiveScope(S()).undoDepth }));
  };
  const same = async (id: string, list: string, read: Record<string, unknown>, key: string, ...changes: Record<string, unknown>[]) => {
    const alone = await result(id, { [list]: changes.map((change) => ({ [key]: read[key], ...change })) });
    assertEq(await result(id, { [list]: changes.map((change) => ({ ...read, ...change })) }), alone, `${id} ${JSON.stringify(changes)}`);
  };
  const { progress, ...shown } = await callOk('task.get', { taskId: task });
  const fields = writable(shown, writableFields('task.update', 'updates', 'fields'));
  const longer = { duration: 20, durationUnit: 'hours' };
  const finished = { actualFinish: '2026-06-19' };
  const taskUpdate = (changes: { fields?: object; progress?: object }[], rest: boolean) => ({
    updates: changes.map((change) => (rest
      ? { id: task, fields: { ...fields, ...change.fields }, progress: { ...progress, ...change.progress } }
      : { id: task, ...change })),
  });
  for (const changes of [[{ fields: longer }], [{ progress: finished }], [{ fields: longer }, { progress: finished }]]) {
    assertEq(await result('task.update', taskUpdate(changes, true)), await result('task.update', taskUpdate(changes, false)), JSON.stringify(changes));
  }
  useAppStore.setState(start, true);
  for (const calendar of (await callOk('calendar.list')).calendars) {
    const band = [{ start: 420, end: 1020 }];
    const workTime = { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: [], 6: [], 7: [] } };
    await same('calendar.update', 'calendars', calendar, 'id', { workDays: [1, 2, 3, 4, 5, 6] });
    await same('calendar.update', 'calendars', calendar, 'id', { workTime });
    await same('calendar.update', 'calendars', calendar, 'id', { name: 'Nieuw' }, { workDays: [1, 2, 3] });
  }
});

test('een taak van één dag is halverwege te onderbreken', async () => {
  cleanProject();
  const taskId = S().addTask({ name: 'Kort', time: createDefaultTaskTime('2026-06-01', 1) });
  await callOk('task.setInterruptions', { taskId, interruptions: [{ afterWorkDays: 0.5, pauseDays: 1 }] });
  assertEq(S().tasks.find((t) => t.id === taskId)!.time.earlyFinish.slice(0, 10), '2026-06-02', 'de pauze telt mee in het einde');
});

test('gelezen onderbrekingen, relaties en kalenders zijn over te nemen op een ander item', async () => {
  const { task, copy } = projectWithUnroundedValues();
  useAppStore.setState((s) => { for (const t of s.tasks) if (t.id === copy) t.time.completion = 0; });
  const splits = (await callOk('task.get', { taskId: task })).interruptions;
  await callOk('task.setInterruptions', { taskId: copy, interruptions: splits });
  const gapsOf = (id: string) => S().tasks.find((t) => t.id === id)!.splitGaps;
  assertEq(gapsOf(copy), gapsOf(task), 'zelfde onderbreking');

  for (const source of S().sequences.map((s) => s.id)) {
    const read = (await callOk('task.get', { taskId: S().sequences.find((s) => s.id === source)!.successorId })).predecessors
      .find((relation: { seqId: string }) => relation.seqId === source);
    const target = S().addSequence({ predecessorId: read.predecessorId, successorId: copy, type: 'FINISH_START', lagDays: 7 })!;
    await callOk('dependency.update', { updates: [{ seqId: target, type: read.type, lag: read.lag }] });
    const lagOf = (id: string) => (({ lagDays, lagMinutes, lagUnit }) => ({ lagDays: Number(lagDays.toFixed(6)), lagMinutes, lagUnit }))(S().sequences.find((s) => s.id === id)!);
    assertEq(lagOf(target), lagOf(source), `zelfde lag ${read.lag}`);
  }

  const { calendars, projectDefaultId } = await callOk('calendar.list');
  const read = calendars.find((calendar: WorkCalendar) => calendar.id === projectDefaultId);
  S().newDocument();
  const [row] = (await callOk('calendar.update', { calendars: [{ ...read, create: true }] })).calendars;
  const created = S().calendars.find((calendar) => calendar.id === row.id)!;
  assertEq([created.workStartHour, created.hoursPerDay], [7.5, 8], 'halve uren en uren per dag blijven');
});

test('get_project_info: aantallen kloppen exact met de store', async () => {
  loadBenchmark(100);
  const s = S();
  const data = await callOk('project.get');
  const leaves = s.tasks.filter((t) => t.childIds.length === 0).length;
  const summaries = s.tasks.filter((t) => t.childIds.length > 0).length;
  const milestones = s.tasks.filter((t) => t.isMilestone).length;
  assertEq(data.statistics.totalTasks, s.tasks.length, 'totalTasks');
  assertEq(data.statistics.leafTasks, leaves, 'leafTasks');
  assertEq(data.statistics.summaryTasks, summaries, 'summaryTasks');
  assertEq(data.statistics.milestones, milestones, 'milestones');
  assertEq(data.statistics.relations, s.sequences.length, 'relations');
  assertEq(data.statistics.resources, s.resources.length, 'resources');
  assertEq(data.statistics.assignments, s.assignments.length, 'assignments');
  assertEq(data.schedule.scheduleStale, false, 'na runCPM is scheduleStale false');
  assertEq(data.schedule.projectEnd, s.cpmResult!.projectEnd, 'projectEnd spiegelt cpmResult');
  assertEq(data.calendar.id, s.calendar.id, 'kalender-samenvatting id');
  assertEq(data.project.name, s.project.name, 'projectnaam');
});

test('get_project_info: criticalTasks telt alleen bladtaken, zoals statusbalk en Rapportpaneel (audit weergaven 5)', async () => {
  cleanProject();
  const f = S().addTask({ name: 'Fase ruwbouw', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 1) });
  const a = S().addTask({ name: 'A fundering', isMilestone: false, parentId: f, time: createDefaultTaskTime('2026-06-01', 5) });
  const b = S().addTask({ name: 'B wanden', isMilestone: false, parentId: f, time: createDefaultTaskTime('2026-06-01', 3) });
  S().addTask({ name: 'C bestelling', isMilestone: false, parentId: f, time: createDefaultTaskTime('2026-06-01', 2) });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  const fase = S().tasks.find((t) => t.id === f)!;
  assertEq(fase.time.isCritical, true, 'opzet: de fase draagt de opgerolde kritiek-vlag');
  assertEq(S().cpmResult!.criticalPath.length, 2, 'opzet: statusbalk telt 2 kritieke taken');

  const info = await callOk('project.get');
  assertEq(info.statistics.criticalTasks, S().cpmResult!.criticalPath.length, 'criticalTasks == statusbalk (cpmResult.criticalPath)');
  assertEq(info.statistics.criticalTasks, countCriticalActivities(S().tasks), 'criticalTasks == Rapportpaneel-teller');

  const lt = await callOk('task.list', { kritiek: true });
  assertEq(lt.total, 3, 'list_tasks({kritiek:true}) telt de fase mee');
  assertEq(lt.tasks.find((r: any) => r.id === f)?.summary, true, 'de fase-rij draagt summary:true');
  assert(/summary tasks|phases/i.test(getCommand('task.list')!.description), 'beschrijving noemt dat verzameltaken meetellen in `kritiek`');
  assert(/leaf tasks|activities/i.test(getCommand('project.get')!.description), 'beschrijving noemt dat criticalTasks alleen bladtaken telt');
});

test('get_project_overview: elke taak aanwezig; relatiegraaf compleet; verkorte notatie klopt', async () => {
  cleanProject();
  const a = S().addTask({ name: 'A', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  const b = S().addTask({ name: 'B', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 3) });
  S().addTask({ name: 'C', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 1) });
  const seq = S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 2 });
  S().runCPM();

  const data = await callOk('document.inspect');
  assertEq(data.taskCount, S().tasks.length, 'taskCount');
  assertEq(data.relationCount, 1, 'relationCount');
  const totalRels = data.tasks.reduce((acc: number, r: any) => acc + (r.rels ? r.rels.length : 0), 0);
  assertEq(totalRels, 1, 'relatiegraaf compleet: som van rels == relationCount');
  const aRow = data.tasks.find((r: any) => r.name === 'A');
  const bWbs = S().tasks.find((t) => t.id === b)!.wbsCode;
  assertEq(aRow.rels, [`→${bWbs} FS+2d #${seq}`], 'verkorte relatienotatie "→<wbs> FS+2d #<seqId>"');
  assertEq(aRow.id, a, 'elke overview-rij draagt het stabiele Task.id (H6)');
});

test('get_project_overview: rijen in boomvolgorde met depth en parentId (issue #159, vervolg)', async () => {
  cleanProject();
  const r = S().addTask({ name: 'R', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 5) });
  const s1 = S().addTask({ name: 'S1', isMilestone: false, parentId: r, time: createDefaultTaskTime('2026-06-01', 3) });
  const a = S().addTask({ name: 'a', isMilestone: false, parentId: s1, time: createDefaultTaskTime('2026-06-01', 2) });
  S().runCPM();
  const data = await callOk('document.inspect');
  const rows = data.tasks as any[];
  assertEq(rows.map((x) => x.name), ['R', 'S1', 'a'], 'rijen diepte-eerst');
  assertEq(rows.map((x) => x.depth ?? 1), [1, 2, 3], 'depth per geneste rij (wortel impliciet 1)');
  assertEq('depth' in rows[0], false, 'wortelrij draagt geen depth (compact)');
  assertEq(rows.map((x) => x.parentId ?? null), [null, r, s1], 'parentId is het stabiele Task.id');
  assertEq(rows[2].parent, S().tasks.find((t) => t.id === s1)!.wbsCode, '`parent` blijft de WBS-code (bestaande clients)');
  assertEq(rows[2].id, a, 'id blijft vooraan');
});

test('list_tasks: paginering klopt over twee pagina\'s', async () => {
  loadBenchmark(100);
  const total = S().tasks.length;
  const p1 = await callOk('task.list', { limit: 30, offset: 0 });
  assertEq(p1.total, total, 'p1.total == totaal aantal taken');
  assertEq(p1.tasks.length, 30, 'p1 levert precies 30 rijen');
  assertEq(p1.has_more, true, 'p1.has_more true');
  assertEq(p1.next_offset, 30, 'p1.next_offset == 30');
  const p2 = await callOk('task.list', { limit: 30, offset: p1.next_offset });
  assertEq(p2.total, total, 'p2.total gelijk');
  const ids1 = new Set(p1.tasks.map((t: any) => t.id));
  const overlap = p2.tasks.filter((t: any) => ids1.has(t.id)).length;
  assertEq(overlap, 0, 'geen overlappende taken tussen pagina 1 en 2');
  const last = await callOk('task.list', { limit: total, offset: 0 });
  assertEq(last.has_more, false, 'volledige pagina ⇒ has_more false');
  assertEq(last.next_offset, null, 'volledige pagina ⇒ next_offset null');
});

test('list_tasks: kritiek-filter levert alleen kritieke taken', async () => {
  loadBenchmark(100);
  const data = await callOk('task.list', { kritiek: true, limit: 1000 });
  const crit = S().tasks.filter((t) => t.time.isCritical).length;
  assertEq(data.total, crit, 'total == aantal kritieke taken');
  assert(data.tasks.every((t: any) => t.crit === true), 'elke rij is kritiek');
});

test('list_tasks van/tot: een urentaak die op de tot-dag begint telt mee (audit weergaven 6)', async () => {
  cleanProject();
  const band = [{ start: 8 * 60, end: 16 * 60 }];
  S().setCalendar({
    ...S().calendar, hoursPerDay: 8, workStartHour: 8, workEndHour: 16,
    workTime: { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] } },
  } as WorkCalendar);
  const hours = (min: number) => ({ ...createDefaultTaskTime('2026-06-01', 1), durationUnit: 'hours' as const, durationMinutes: min });
  const a = S().addTask({ name: 'A voorbereiden', isMilestone: false, parentId: null, time: hours(16 * 60) });
  const b = S().addTask({ name: 'B uitvoeren', isMilestone: false, parentId: null, time: hours(8 * 60) });
  S().addTask({ name: 'D later', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-08', 1) });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  const bt = S().tasks.find((t) => t.id === b)!;
  assertEq([bt.time.earlyStart, bt.time.earlyFinish], ['2026-06-03T08:00', '2026-06-03T16:00'], 'opzet: B loopt op wo 03-06');

  const names = async (args: object) => (await callOk('task.list', args)).tasks.map((r: any) => r.name).sort();
  assertEq(await names({ van: '2026-06-02', tot: '2026-06-03' }), ['A voorbereiden', 'B uitvoeren'], 'B begint op de tot-dag en telt mee');
  assertEq(await names({ van: '2026-06-03', tot: '2026-06-03' }), ['B uitvoeren'], 'venster van één dag: alleen B');
  assertEq(await names({ van: '2026-06-04', tot: '2026-06-05' }), [], 'na B: niets (D begint pas 08-06)');
});

test('list_tasks zonder_relaties: vindt precies de leaf-wezen (geen verzameltaken)', async () => {
  cleanProject();
  const p = S().addTask({ name: 'P', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  const q = S().addTask({ name: 'Q', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().addTask({ name: 'WEES', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  const parent = S().addTask({ name: 'PARENT', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 1) });
  S().addTask({ name: 'KIND', isMilestone: false, parentId: parent, time: createDefaultTaskTime('2026-06-01', 1) });
  S().addSequence({ predecessorId: p, successorId: q, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();

  const data = await callOk('task.list', { zonder_relaties: true, limit: 1000 });
  const foundNames = data.tasks.map((t: any) => t.name).sort();
  assertEq(foundNames, ['KIND', 'WEES'], 'precies de leaf-wezen, verzameltaak uitgesloten');
  assert(!data.tasks.some((t: any) => t.id === p || t.id === q), 'gelinkte taken zijn geen wees');
  const sub = S().addTask({ name: 'SUB', parentId: parent, time: createDefaultTaskTime('2026-06-01', 1) });
  S().addTask({ name: 'DIEP', parentId: sub, time: createDefaultTaskTime('2026-06-01', 1) });
  const names = async () => (await callOk('task.list', { zonder_relaties: true, limit: 1000 })).tasks.map((t: any) => t.name).sort();
  assertEq(await names(), ['DIEP', 'KIND', 'WEES'], 'zonder faserelatie blijven de kinderen wezen');
  const incoming = S().addSequence({ predecessorId: p, successorId: parent, type: 'START_START', lagDays: 0 });
  if (!incoming) throw new Error('Faserelatie moet kunnen worden toegevoegd: incoming');
  assertEq(await names(), ['WEES'], 'inkomende faserelatie verbindt alle afstammelingen');
  S().removeSequence(incoming);
  const outgoing = S().addSequence({ predecessorId: parent, successorId: q, type: 'FINISH_START', lagDays: 0 });
  if (!outgoing) throw new Error('Faserelatie moet kunnen worden toegevoegd: outgoing');
  assertEq(await names(), ['WEES'], 'uitgaande faserelatie verbindt ook diep geneste kinderen');
  S().removeSequence(outgoing);
  const nested = S().addSequence({ predecessorId: sub, successorId: q, type: 'FINISH_START', lagDays: 0 });
  if (!nested) throw new Error('Faserelatie moet kunnen worden toegevoegd: nested');
  assertEq(await names(), ['KIND', 'WEES'], 'relatie op subfase verbindt geen zustertak');
  S().removeSequence(nested);
  assertEq(await names(), ['DIEP', 'KIND', 'WEES'], 'verwijderde relaties worden niet gecachet');
  const page = await callOk('task.list', { zonder_relaties: true, limit: 1 });
  assertEq(page.total, 3, 'paginatotaal telt de gefilterde wezen');
  assertEq(page.tasks.length, 1, 'paginering blijft werken');

});

test('get_task: detail incl. assignments (resource/units/curve) + voorganger/opvolger', async () => {
  cleanProject();
  const rId = S().addResource({ name: 'Ploeg', type: 'CREW', description: '', maxUnits: 3 });
  const a = S().addTask({ name: 'A', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  const b = S().addTask({ name: 'B', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 4) });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 1 });
  S().assignResource(b, rId, 2, 'FRONT_LOADED');
  S().runCPM();

  const data = await callOk('task.get', { taskId: b });
  assertEq(data.id, b, 'id');
  assertEq(data.duration, 4, 'duur');
  assertEq(data.assignments.length, 1, 'één toewijzing');
  assertEq(data.assignments[0].resourceId, rId, 'toewijzing resourceId');
  assertEq(data.assignments[0].unitsPerDay, 2, 'toewijzing units/dag');
  assertEq(data.assignments[0].curve, 'FRONT_LOADED', 'toewijzing curve');
  assertEq(data.assignments[0].resourceName, 'Ploeg', 'toewijzing resource-naam');
  assertEq(data.predecessors.length, 1, 'één voorganger');
  assertEq(data.predecessors[0].predecessorId, a, 'voorganger id');
  assertEq(data.predecessors[0].type, 'FS', 'voorganger type-afkorting');
  assertEq(data.predecessors[0].lag, '+1d', 'voorganger lag-label');
  assertEq(data.calendar.isProjectDefault, true, 'kalender is projectdefault');
});

test('get_task: begroot tempo naast het resttempo (plannedUnitsPerDay), alleen wanneer gezet', async () => {
  cleanProject();
  const rId = S().addResource({ name: 'Voorman', type: 'LABOR', description: '', maxUnits: 40 });
  const t = S().addTask({ name: 'P6-taak', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().assignResource(t, rId, 34);
  const zonder = await callOk('task.get', { taskId: t });
  assertEq('plannedUnitsPerDay' in zonder.assignments[0], false, 'zonder apart begroot tempo: geen veld');
  useAppStore.setState((s) => {
    const a = s.assignments.find((x) => x.taskId === t);
    if (a) a.plannedUnitsPerDay = 1.11111111111111;
  });
  const met = await callOk('task.get', { taskId: t });
  assertEq([met.assignments[0].unitsPerDay, met.assignments[0].plannedUnitsPerDay], [34, 1.11111111111111],
    'inzet = resttempo 34, begroot tempo 1,111 apart');
});

test('get_task: .mpp-importvelden (manuallyScheduled/splitGaps/levelingDelayMinutes/mspTaskType/effortDriven/timephasedContours)', async () => {
  cleanProject();
  const c = S().addTask({ name: 'C', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 5) });
  S().updateTask(c, {
    manuallyScheduled: true,
    splitGaps: [{ afterMinutes: 60, gapMinutes: 30 }],
    levelingDelayMinutes: 15,
    mspTaskType: 'FIXED_DURATION',
    effortDriven: true,
    timephasedContours: [{ resourceUid: 7, periods: [{ afterMinutes: 0, minutes: 120, workMinutes: 120, kind: 'actual' }] }],
  });
  S().runCPM();

  const data = await callOk('task.get', { taskId: c });
  assertEq(data.manuallyScheduled, true, 'manuallyScheduled aanwezig en juist');
  assertEq(data.splitGaps, [{ afterMinutes: 60, gapMinutes: 30 }], 'splitGaps aanwezig en juist');
  assertEq(data.levelingDelayMinutes, 15, 'levelingDelayMinutes aanwezig en juist');
  assertEq(data.mspTaskType, 'FIXED_DURATION', 'mspTaskType aanwezig en juist');
  assertEq(data.effortDriven, true, 'effortDriven aanwezig en juist');
  assertEq(data.timephasedContours, [{ resourceUid: 7, periods: [{ afterMinutes: 0, minutes: 120, workMinutes: 120, kind: 'actual' }] }],
    'timephasedContours aanwezig en juist');

  const d = S().addTask({ name: 'D', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 3) });
  S().runCPM();
  const dataD = await callOk('task.get', { taskId: d });
  assert(!('manuallyScheduled' in dataD), 'D: manuallyScheduled afwezig');
  assert(!('splitGaps' in dataD), 'D: splitGaps afwezig');
  assert(!('levelingDelayMinutes' in dataD), 'D: levelingDelayMinutes afwezig');
  assert(!('mspTaskType' in dataD), 'D: mspTaskType afwezig');
  assert(!('effortDriven' in dataD), 'D: effortDriven afwezig');
  assert(!('timephasedContours' in dataD), 'D: timephasedContours afwezig');
});

test('get_task: onbekend id ⇒ nette NOT_FOUND', async () => {
  cleanProject();
  const res = await callErr('task.get', { taskId: 'bestaat-niet' });
  assert(!res.ok, 'moet falen');
  assertEq(res.ok ? '' : res.code, 'NOT_FOUND', 'code NOT_FOUND');
});

test('get_task: custom taaktype leest stabiele id plus projectsnapshotnaam en toont een ontbrekende naam eerlijk', async () => {
  cleanProject();
  S().ensureProjectTaskType({ id: 'ops-read-type', name: 'Engineering' });
  const known = S().addTask({
    name: 'Custom bekend', taskType: 'USERDEFINED', customTaskTypeId: 'ops-read-type',
    time: createDefaultTaskTime('2026-06-01', 1),
  });
  const orphan = S().addTask({
    name: 'Custom wees', taskType: 'USERDEFINED', customTaskTypeId: 'ops-read-orphan',
    time: createDefaultTaskTime('2026-06-02', 1),
  });
  assertEq((await callOk('task.get', { taskId: known })).customTaskType,
    { id: 'ops-read-type', name: 'Engineering' }, 'bekende projectsnapshot is volledig leesbaar');
  assertEq((await callOk('task.get', { taskId: orphan })).customTaskType,
    { id: 'ops-read-orphan', name: null }, 'ontbrekende catalogentry degradeert niet naar CONSTRUCTION');
});

test('get_critical_path: driving-relaties hebben BEIDE eindpunten kritiek', async () => {
  loadBenchmark(500);
  const data = await callOk('schedule.criticalPath');
  assert(data.hasResult, 'planningsresultaat aanwezig');
  assert(data.criticalTasks.length > 0, 'niet-lege kritieke set');
  const critIds = new Set(data.criticalTasks.map((t: any) => t.id));
  for (const rel of data.drivingRelations) {
    assert(critIds.has(rel.predecessorId), `driving-relatie ${rel.seqId}: voorganger niet kritiek`);
    assert(critIds.has(rel.successorId), `driving-relatie ${rel.seqId}: opvolger niet kritiek`);
  }
  assertEq(data.pathsMode, 'merged', 'zonder floatPaths ⇒ merged');
  assert(!('criticalPaths' in data), 'criticalPaths ontbreekt in merged-modus');
  assert(data.criticalTasks.every((t: any) => t.totalFloat <= 0), 'kritieke taken hebben tf ≤ 0');
});

test('get_critical_path: berekend zonder relaties is een bekende lege lijst', async () => {
  cleanProject();
  const taskId = S().addTask({ name: 'Losse kritieke taak', time: createDefaultTaskTime('2026-06-01', 3) });
  S().runCPM();
  const data = await callOk('schedule.criticalPath');
  assertEq(data.hasResult, true, 'geldige berekening');
  assertEq(data.drivingRelations, [], 'berekend zonder relaties blijft [], geen null');
  assertEq(data.criticalTasks.map((task: { id: string }) => task.id), [taskId], 'kritieke taak blijft beschikbaar');
  assertEq(data.note, undefined, 'geen onbekend-melding na een geldige berekening');
  const successorId = S().addTask({ name: 'Niet gedreven', time: createDefaultTaskTime('2026-06-01', 3) });
  S().addSequence({ predecessorId: taskId, successorId, type: 'START_START', lagDays: -1 });
  S().runCPM();
  assertEq(S().cpmResult!.drivingSequenceIds, [], 'opzet: de relatie drijft niet door de projectstart-vloer');
  assertEq((await callOk('schedule.criticalPath')).drivingRelations, [], 'ook met een relatie blijft berekend leeg []');
});

test('get_critical_path: ontbrekende of mislukte berekening geeft onbekende driving', async () => {
  cleanProject();
  const release = holdAutoCalc();
  try {
    const missing = await callOk('schedule.criticalPath');
    assertEq(missing.hasResult, false, 'nog geen resultaat tijdens een bewerking');
    assertEq(missing.drivingRelations, null, 'ontbrekend resultaat is onbekend');
    const a = S().addTask({ name: 'A' });
    const b = S().addTask({ name: 'B' });
    S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
    useAppStore.setState(s => {
      s.sequences.push({ id: 'cycle', predecessorId: b, successorId: a, type: 'FINISH_START', lagDays: 0 });
    });
    S().runCPM();
    const failed = await callOk('schedule.criticalPath');
    assertEq(failed.hasResult, false, 'ongeldige berekening blijft ongeldig');
    assert(typeof failed.error === 'string', 'berekenfout blijft beschikbaar');
    assertEq(failed.drivingRelations, null, 'mislukte berekening is onbekend');
  } finally {
    release();
  }
});

test('list_resources: paginering + toewijzings-samenvatting kloppen', async () => {
  loadBenchmark(500);
  const s = S();
  const all = await callOk('resource.list', { limit: 1000 });
  assertEq(all.total, s.resources.length, 'total == aantal resources');
  const p1 = await callOk('resource.list', { limit: 3, offset: 0 });
  assertEq(p1.resources.length, Math.min(3, s.resources.length), 'p1 grootte');
  assertEq(p1.has_more, s.resources.length > 3, 'has_more');
  const first = all.resources[0];
  const expectAsg = s.assignments.filter((a) => a.resourceId === first.id).length;
  const expectTasks = new Set(s.assignments.filter((a) => a.resourceId === first.id).map((a) => a.taskId)).size;
  assertEq(first.assignmentCount, expectAsg, 'assignmentCount');
  assertEq(first.assignedTaskCount, expectTasks, 'assignedTaskCount');
});

test('get_resource_histogram: stale ⇒ herrekent vers en meldt (recomputed:true)', async () => {
  cleanProject();
  const rId = S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 2 });
  const t1 = S().addTask({ name: 'T1', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 3) });
  S().assignResource(t1, rId, 2);
  S().runCPM();
  assertEq(S().scheduleStale, false, 'na runCPM niet stale');

  const cur = S().tasks.find((t) => t.id === t1)!;
  S().updateTask(t1, { time: { ...cur.time, scheduleDuration: 5 } });
  assertEq(S().scheduleStale, true, 'na updateTask stale');

  const data = await callOk('resource.histogram', { bucket: 'week', resourceIds: [rId] });
  assertEq(data.mode, 'detail', 'gescopte call ⇒ detail-modus');
  assertEq(data.recomputed, true, 'tool herrekende de verouderde planning');
  assert(typeof data.warning === 'string', 'tool meldt de herrekening in de data');
  assertEq(S().scheduleStale, false, 'na de tool is de planning vers');
  const res = data.resources.find((r: any) => r.resourceId === rId);
  assert(!!res && res.buckets.some((b: any) => b.load > 0), 'histogram toont belasting');
});

test('get_resource_histogram: niet-stale ⇒ recomputed:false, geen warning', async () => {
  cleanProject();
  const rId = S().addResource({ name: 'Solo', type: 'LABOR', description: '', maxUnits: 2 });
  const t1 = S().addTask({ name: 'T1', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().assignResource(t1, rId, 1);
  S().runCPM();
  const data = await callOk('resource.histogram', { bucket: 'week' });
  assertEq(data.recomputed, false, 'verse planning ⇒ recomputed false');
  assert(!('warning' in data), 'geen warning bij verse planning');
});

test('get_resource_histogram: ongescopt (geen venster/resourceIds) ⇒ aggregaat, klein, pieken zichtbaar', async () => {
  loadBenchmark(2500);
  const data = await callOk('resource.histogram');
  assertEq(data.mode, 'aggregate', 'ongescopte call ⇒ aggregaat-modus');
  assertEq(data.detailAvailable, true, 'detailAvailable:true');
  assert(typeof data.hint === 'string' && data.hint.length > 0, 'hint aanwezig');
  assertEq(data.resources.length, S().resources.length, 'aggregaat per resource');
  for (const r of data.resources) {
    assert(!('buckets' in r), 'aggregaat bevat GEEN bucket-arrays');
    assert(typeof r.peakLoad === 'number', 'peakLoad aanwezig');
    assert('peakDate' in r, 'peakDate aanwezig');
    assert(typeof r.overallocatedDayCount === 'number', 'overallocatedDayCount aanwezig');
    assert(typeof r.capacitySum === 'number', 'capacitySum aanwezig');
    assert('spanStart' in r && 'spanEnd' in r, 'spanne aanwezig');
  }
  assert(data.resources.some((r: any) => r.peakLoad > 0), 'minstens één piek zichtbaar in het aggregaat');
  const bytes = JSON.stringify(data).length;
  console.log(`  [PAYLOAD] histogram aggregaat (ongescopt, 2500 taken) = ${(bytes / 1024).toFixed(1)} KB`);
  assert(bytes < 20 * 1024, `aggregaat-payload ruim < 20 KB (kreeg ${(bytes / 1024).toFixed(1)} KB)`);
});

test('get_resource_histogram: bucket maand ⇒ kalendermaanden (issue #119)', async () => {
  const rId = S().resources[0].id;
  const data = await callOk('resource.histogram', { bucket: 'maand', resourceIds: [rId] });
  assertEq(data.bucket, 'maand', 'bucket-echo');
  const res = data.resources.find((r: any) => r.resourceId === rId);
  assert(!!res && res.buckets.length > 0, 'maandbuckets aanwezig');
  assert(res.buckets.every((b: any) => b.start.endsWith('-01')), 'elke maandbucket start op de 1e');
  assert(res.buckets.some((b: any) => b.load > 0), 'maandbucket met belasting');
});

test('get_resource_histogram: gescopt op resourceIds ⇒ volledig detail met bucket-arrays', async () => {
  loadBenchmark(500);
  const rId = S().resources[0].id;
  const data = await callOk('resource.histogram', { bucket: 'week', resourceIds: [rId] });
  assertEq(data.mode, 'detail', 'gescopt ⇒ detail-modus');
  assertEq(data.resources.length, 1, 'alleen de gevraagde resource');
  assertEq(data.resources[0].resourceId, rId, 'juiste resource');
  assert(Array.isArray(data.resources[0].buckets) && data.resources[0].buckets.length > 0, 'bucket-arrays aanwezig');
});

test('get_resource_histogram: detail boven 10000 buckets ⇒ VALIDATION met uitweg, vóór het rekenen', async () => {
  loadBenchmark(500);
  const rId = S().resources[0].id;
  const res = await callErr('resource.histogram', { bucket: 'dag', van: '1900-01-01', tot: '2100-12-31' });
  assert(!res.ok, 'te groot detail geeft een fout');
  if (!res.ok) {
    assertEq(res.code, 'VALIDATION', 'VALIDATION-code');
    assert(/limit 10000/.test(res.error) && /'week'\/'maand'/.test(res.error), `foutmelding noemt grens en uitweg (${res.error})`);
  }
  const ok = await callOk('resource.histogram', { bucket: 'dag', van: '2026-01-01', tot: '2026-12-31', resourceIds: [rId] });
  assertEq(ok.mode, 'detail', 'binnen de grens ⇒ detail');
  assertEq(ok.resources[0].buckets.length, 365, 'één bucket per dag');
});

test('get_calendars: projectkalender met volledige definitie, isProjectDefault + gebruikt-door', async () => {
  loadBenchmark(100);
  const s = S();
  const data = await callOk('calendar.list');
  const def = data.calendars.find((c: any) => c.isProjectDefault);
  assert(!!def, 'een projectdefault-kalender aanwezig');
  assertEq(def.id, s.calendar.id, 'projectdefault-id == store-kalender');
  assertEq(def.workDays, s.calendar.workDays, 'werkdagen meegeleverd');
  assertEq(def.holidays.length, s.calendar.holidays.length, 'holidays volledig meegeleverd');
  assertEq(def.hoursPerDay, s.calendar.hoursPerDay, 'uren/dag');
  const leaves = s.tasks.filter((t) => t.childIds.length === 0).length;
  assertEq(def.usedByTasks, leaves + s.tasks.filter((t) => t.childIds.length > 0).length, 'gebruikt-door telt alle taken op de default');
});

test('compare_baseline: geen actieve baseline ⇒ nette VALIDATION-fout', async () => {
  cleanProject();
  S().addTask({ name: 'X', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().runCPM();
  const res = await callErr('baseline.compare');
  assert(!res.ok, 'moet falen zonder baseline');
  assertEq(res.ok ? '' : res.code, 'VALIDATION', 'code VALIDATION');
});

test('compare_baseline: levert alleen afwijkers + projectEndDelta', async () => {
  cleanProject();
  const a = S().addTask({ name: 'A', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  const b = S().addTask({ name: 'B', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  S().saveBaseline('BL0');
  const curA = S().tasks.find((t) => t.id === a)!;
  S().updateTask(a, { time: { ...curA.time, scheduleDuration: 5 } });
  S().runCPM();
  const data = await callOk('baseline.compare');
  assert(data.deviationCount >= 1, 'minstens één afwijker');
  assert(data.deviations.every((r: any) => r.status !== 'onSchedule'), 'alleen afwijkers');
  assert(typeof data.projectEndDelta === 'number' && data.projectEndDelta > 0, 'projectEndDelta positief (later)');
});

test('analyze_delay: geen baseline ⇒ VALIDATION-fout', async () => {
  cleanProject();
  S().addTask({ name: 'X', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().runCPM();
  const res = await callErr('schedule.analyzeDelay');
  assert(!res.ok, 'moet falen zonder baseline');
  assertEq(res.ok ? '' : res.code, 'VALIDATION', 'code VALIDATION');
});

test('analyze_delay: projectEndDelta = opleveringseffect, NIET de som van de 3 cascade-delta\'s', async () => {
  cleanProject();
  const a = S().addTask({ name: 'A', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  const b = S().addTask({ name: 'B', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  const c = S().addTask({ name: 'C', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().addSequence({ predecessorId: b, successorId: c, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  S().saveBaseline('BL-cascade');

  const curA = S().tasks.find((t) => t.id === a)!;
  S().updateTask(a, { time: { ...curA.time, scheduleDuration: 7 } });
  S().runCPM();

  const data = await callOk('schedule.analyzeDelay');
  assertEq(data.projectEndDeltaAvailable, true, 'projectEndDelta beschikbaar');
  assertEq(data.projectEndDelta, 5, 'opleveringseffect = +5 werkdagen (C-finish)');
  const shifters = data.criticalShifters;
  assert(shifters.length >= 3, 'minstens de 3 cascade-taken zijn kritieke schuivers');
  const sumDelta = shifters.reduce((acc: number, r: any) => acc + (r.deltaFinish ?? 0), 0);
  assert(sumDelta >= 15, `som van taakdelta's is minstens 15 (kreeg ${sumDelta})`);
  assert(sumDelta !== data.projectEndDelta, 'de som is NIET het opleveringseffect (geen dubbeltelling)');
  for (const id of [a, b, c]) {
    const r = shifters.find((x: any) => x.taskId === id);
    assert(!!r, `schuiver voor ${id} aanwezig`);
    assertEq(r.deltaFinish, 5, `taak ${id} schoof +5`);
  }
});

test('analyze_delay: baseline zonder projecteinde ⇒ expliciete melding i.p.v. 0', async () => {
  cleanProject();
  S().addTask({ name: 'A', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().saveBaseline('BL-geen-einde');
  S().runCPM();
  const data = await callOk('schedule.analyzeDelay');
  assertEq(data.projectEndDeltaAvailable, false, 'geen doorgerekend baseline-einde');
  assertEq(data.projectEndDelta, null, 'delta null, niet 0');
  assert(typeof data.note === 'string' && data.note.length > 0, 'expliciete melding aanwezig');
});

test('leestool: open dialoog ⇒ DIALOG_OPEN en de fout BENOEMT de blokkerende vlag', async () => {
  cleanProject();
  S().addTask({ name: 'A', isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) });
  S().runCPM();

  useAppStore.setState((s) => { s.ui.showNewProjectDialog = true; });
  try {
    const res = await callErr('document.inspect');
    assert(!res.ok, 'een leestool hoort te wachten op een open modaal (halve staat)');
    if (res.ok) return;
    assertEq(res.code, 'DIALOG_OPEN', 'code hoort DIALOG_OPEN te zijn');
    assert(
      res.error.includes('showNewProjectDialog'),
      `de fout hoort de vlag-naam te noemen (gedeelde guard), kreeg: ${res.error}`,
    );
  } finally {
    useAppStore.setState((s) => { s.ui.showNewProjectDialog = false; });
  }

  const data = await callOk('document.inspect');
  assertEq(data.tasks.length, 1, 'met de dialoog dicht leest dezelfde tool gewoon door');
});

test('payload-meting: overview / list_tasks(p1) / histogram op 2500 taken (rapport, geen assert)', async () => {
  loadBenchmark(2500);
  const overview = await callOk('document.inspect');
  const listP1 = await callOk('task.list', { limit: 50, offset: 0 });
  const histAgg = await callOk('resource.histogram');
  const histDetail = await callOk('resource.histogram', { bucket: 'week', resourceIds: [S().resources[0].id] });
  const kb = (o: unknown) => (JSON.stringify(o).length / 1024).toFixed(1);
  console.log(`  [PAYLOAD] 2500-taken-project:`);
  console.log(`  [PAYLOAD]   get_project_overview       = ${kb(overview)} KB  (${overview.tasks.length} taken, ${overview.relationCount} relaties)`);
  console.log(`  [PAYLOAD]   list_tasks (p1, 50)         = ${kb(listP1)} KB  (${listP1.tasks.length}/${listP1.total} taken)`);
  console.log(`  [PAYLOAD]   histogram AGGREGAAT (default) = ${kb(histAgg)} KB  (${histAgg.resources.length} resources)`);
  console.log(`  [PAYLOAD]   histogram DETAIL (1 resource, week) = ${kb(histDetail)} KB`);
  assert(overview.tasks.length > 2000, 'overview bevat de volledige boom (ongelimiteerd)');
});

test('optionele limit/offset: zonder beide hetzelfde antwoord, met een pagina total/has_more/next_offset', async () => {
  cleanProject();
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) {
    ids.push(S().addTask({ name: `K${i}`, isMilestone: false, parentId: null, time: createDefaultTaskTime('2026-06-01', 2) }));
    if (i > 0) S().addSequence({ predecessorId: ids[i - 1], successorId: ids[i], type: 'FINISH_START', lagDays: 0 });
  }
  S().runCPM();
  S().saveBaseline('BL-pagina');
  const first = S().tasks.find((t) => t.id === ids[0])!;
  S().updateTask(ids[0], { time: { ...first.time, scheduleDuration: 4 } });
  S().runCPM();

  const cases: [string, string, string | null][] = [
    ['schedule.criticalPath', 'criticalTasks', 'drivingRelations'],
    ['baseline.compare', 'deviations', null],
    ['schedule.analyzeDelay', 'criticalShifters', null],
  ];
  for (const [tool, list, relations] of cases) {
    const all = await callOk(tool);
    assertEq(all.total, undefined, `${tool}: zonder pagina geen total (antwoord ongewijzigd)`);
    assertEq(all.has_more, undefined, `${tool}: zonder pagina geen has_more`);
    assertEq(all[list].length, 12, `${tool}: zonder pagina de hele lijst`);
    const seen: unknown[] = [];
    const seenRel: unknown[] = [];
    let offset: number | null = 0;
    let pages = 0;
    while (offset !== null) {
      const page = await callOk(tool, { limit: 5, offset });
      assertEq(page.total, 12, `${tool}: total`);
      assert(page[list].length <= 5, `${tool}: hoogstens limit per pagina`);
      seen.push(...page[list]);
      if (relations) seenRel.push(...page[relations]);
      offset = page.next_offset;
      assertEq(page.has_more, offset !== null, `${tool}: has_more volgt next_offset`);
      pages++;
    }
    assertEq(pages, 3, `${tool}: 12 in pagina's van 5`);
    assertEq(seen, all[list], `${tool}: de pagina's samen = de hele lijst`);
    if (relations) assertEq(seenRel, all[relations], `${tool}: elke relatie op precies één pagina`);
    assertEq((await callOk(tool, { offset: 10 }))[list].length, 2, `${tool}: alleen offset pagineert ook (default limit 50)`);
    const bad = await callErr(tool, { limit: 0 });
    assertEq(bad.ok ? '' : bad.code, 'VALIDATION', `${tool}: limit 0 is een VALIDATION-fout`);
    const unknown = await callErr(tool, { pagina: 1 });
    assertEq(unknown.ok ? '' : unknown.code, 'VALIDATION', `${tool}: een onbekende sleutel blijft een VALIDATION-fout`);
  }
});

await run();
