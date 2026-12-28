import './domStub';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXER, type XerReadResult } from '@/services/xer/xerReader';
import { parseXerTables } from '@/services/xer/xerTables';
import { resourceInternalId } from '@/services/xer/xerResources';
import { writeXER, encodeWindows1252, type XerWriteInput, type XerWriteResult } from '@/services/xer/xerWriter';
import { isMultiDocumentImport, type ImportResult } from '@/services/importTypes';
import { readIFC } from '@/services/ifc/ifcReader';
import { solveProject } from '@/engine/scheduler/solveProject';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import { builtInProfile } from '@/engine/scheduler/conventions/registry';
import { createDefaultProject } from '@/state/defaults';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { taskMinutesForWrite } from '@/services/subdayIo';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import type { Task } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Project } from '@/types/project';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import { effHoursPerDay } from '@/utils/taskDuration';
import { effectiveWorkRule, remainingMinutesOf, totalMinutesOf } from '@/engine/work/workRuleApply';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { parseDate, parseInstant } from '@/utils/dateUtils';
import { payloadFromImport } from '@/state/documentContract';
import { seedScalarWorkTime } from '@/utils/effectiveWorkTime';
import { blocksClock, dayStartInstant } from '@/engine/calendar/workdayRules';
import { checkVoltooid } from './checkKit';

declare const process: { exit(code: number): never; env: Record<string, string | undefined> };

const diffs: string[] = [];
const notes: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}
function ok(label: string, value: unknown): void { eq(label, Boolean(value), true); }

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const EXPORT_DATE = '2026-10-20';

interface Doc {
  project: Project;
  calendar: WorkCalendar;
  calendars: WorkCalendar[];
  tasks: Task[];
  sequences: Sequence[];
  resources: Resource[];
  assignments: ResourceAssignment[];
}

function docOf(result: ImportResult): Doc {
  const payload = payloadFromImport(result, null);
  return {
    project: payload.project,
    calendar: payload.calendar,
    calendars: payload.calendars,
    tasks: payload.tasks,
    sequences: payload.sequences,
    resources: payload.resources,
    assignments: payload.assignments,
  };
}

function loaded(doc: Doc): Doc {
  return docOf({ project: doc.project, calendar: doc.calendar, resourceCalendars: doc.calendars, tasks: doc.tasks,
    sequences: doc.sequences, resources: doc.resources, assignments: doc.assignments });
}

function write(doc: Doc, extra: Partial<XerWriteInput> = {}): XerWriteResult {
  return writeXER({ ...doc, exportDate: EXPORT_DATE, ...extra });
}

function readBack(bytes: Uint8Array): XerReadResult {
  const parsed = readXER(bytes);
  if (isMultiDocumentImport(parsed)) throw new Error('XER-export gaf meerdere projecten');
  return parsed;
}

function solve(doc: Doc): string | undefined {
  const result = solveProject(solveInputFor(doc.project, doc.tasks, doc.sequences, doc.calendar, doc.calendars));
  return result.error;
}

function effCal(doc: Doc, task: Task): WorkCalendar {
  return (task.calendarId && doc.calendars.find(c => c.id === task.calendarId)) || doc.calendar;
}

function minutesOf(doc: Doc, task: Task): number {
  if (task.isMilestone) return 0;
  return taskMinutesForWrite(task, effCal(doc, task).hoursPerDay);
}

const day = (iso: string | undefined) => (iso ?? '').slice(0, 10);

function byName(tasks: readonly Task[]): Map<string, Task> {
  return new Map(tasks.map(t => [t.name, t]));
}

function parentName(all: readonly Task[], task: Task, projectNodeName?: string): string {
  const parent = all.find(t => t.id === task.parentId);
  if (!parent) return '';
  return parent.name === projectNodeName && !parent.parentId ? '' : parent.name;
}

const positionEngines = new Map<string, CalendarEngine>();
function workPosition(cal: WorkCalendar, iso: string | undefined, side: 'start' | 'finish'): number | undefined {
  if (!iso) return undefined;
  let engine = positionEngines.get(cal.id + JSON.stringify(cal.holidays.length));
  if (!engine) { engine = new CalendarEngine(calendarForEngine(cal)); positionEngines.set(cal.id + JSON.stringify(cal.holidays.length), engine); }
  let instant: Date;
  if (iso.length >= 16) instant = parseInstant(iso);
  else {
    const bands = engine.effectiveBandsOn(parseDate(iso));
    const base = parseDate(iso).getTime();
    const minute = side === 'start' ? bands[0]?.start ?? cal.workStartHour * 60 : bands[bands.length - 1]?.end ?? cal.workEndHour * 60;
    instant = new Date(base + minute * 60_000);
  }
  const anchor = new Date(Date.UTC(2000, 0, 1));
  return engine.workMinutesBetween(anchor, instant);
}

interface Compared { deviations: string[] }

function compareRoundTrip(label: string, original: Doc, written: XerWriteResult, back: XerReadResult): Compared {
  const deviations: string[] = [];
  const reread = docOf(back);
  const origTasks = byName(original.tasks);
  const backTasks = byName(reread.tasks);
  const nodeName = back.project.name;
  ok(`${label}: namen zijn uniek in het origineel (anders is de vergelijking niet eenduidig)`, origTasks.size === original.tasks.length);

  for (const task of original.tasks) {
    const other = backTasks.get(task.name);
    if (!other) { deviations.push(`${label}: taak '${task.name}' ontbreekt na inlezen`); continue; }
    const where = `${label} '${task.name}'`;
    if (isSummaryTask(task) !== isSummaryTask(other)) deviations.push(`${where}: samenvatting ${isSummaryTask(task)} → ${isSummaryTask(other)}`);
    const p1 = parentName(original.tasks, task);
    const p2 = parentName(reread.tasks, other, nodeName);
    if (p1 !== p2) deviations.push(`${where}: ouder '${p1}' → '${p2}'`);
    if (!isLeafTask(task)) continue;
    if ((task.wbsCode || '') !== other.wbsCode && task.wbsCode) deviations.push(`${where}: code '${task.wbsCode}' → '${other.wbsCode}'`);
    const m1 = minutesOf(original, task);
    const m2 = minutesOf(reread, other);
    if (Math.abs(m1 - m2) > 0.5) deviations.push(`${where}: duur ${m1} → ${m2} min`);
    if (effCal(original, task).name !== effCal(reread, other).name) {
      deviations.push(`${where}: kalender '${effCal(original, task).name}' → '${effCal(reread, other).name}'`);
    }
    if (task.isMilestone !== other.isMilestone) deviations.push(`${where}: mijlpaal ${task.isMilestone} → ${other.isMilestone}`);
    if (!!task.isHammock !== !!other.isHammock) deviations.push(`${where}: hamer ${!!task.isHammock} → ${!!other.isHammock}`);
    const c1 = task.constraint && task.constraint.type !== 'ASAP' ? `${task.constraint.type}${task.constraint.hard ? '!' : ''}@${day(task.constraint.date)}` : '';
    const c2 = other.constraint ? `${other.constraint.type}${other.constraint.hard ? '!' : ''}@${day(other.constraint.date)}` : '';
    if (c1 !== c2) deviations.push(`${where}: constraint ${c1 || '-'} → ${c2 || '-'}`);
    const s1 = task.constraint2 && task.constraint2.type !== 'ASAP' ? `${task.constraint2.type}@${day(task.constraint2.date)}` : '';
    const s2 = other.constraint2 ? `${other.constraint2.type}@${day(other.constraint2.date)}` : '';
    if (s1 !== s2) deviations.push(`${where}: tweede constraint ${s1 || '-'} → ${s2 || '-'}`);
    if (task.status !== other.status) deviations.push(`${where}: status ${task.status} → ${other.status}`);
    if (Math.abs(task.time.completion - other.time.completion) > 1e-6) deviations.push(`${where}: voortgang ${task.time.completion} → ${other.time.completion}`);
    if (day(task.time.actualStart) !== day(other.time.actualStart)) deviations.push(`${where}: werkelijke start ${task.time.actualStart} → ${other.time.actualStart}`);
    if (day(task.time.actualFinish) !== day(other.time.actualFinish)) deviations.push(`${where}: werkelijk einde ${task.time.actualFinish} → ${other.time.actualFinish}`);
  }
  if (backTasks.size > origTasks.size + 1) deviations.push(`${label}: ${backTasks.size - origTasks.size} taken meer na inlezen`);

  const relKey = (doc: Doc, s: Sequence) => {
    const p = doc.tasks.find(t => t.id === s.predecessorId)?.name;
    const q = doc.tasks.find(t => t.id === s.successorId)?.name;
    return `${p}→${q} ${s.type}`;
  };
  const relLag = (doc: Doc, s: Sequence) => {
    if (typeof s.lagMinutes === 'number') return s.lagMinutes;
    const pred = doc.tasks.find(t => t.id === s.predecessorId);
    return (s.lagDays ?? 0) * (pred ? effCal(doc, pred) : doc.calendar).hoursPerDay * 60;
  };
  const leafRel = (doc: Doc) => doc.sequences.filter(s =>
    isLeafTask(doc.tasks.find(t => t.id === s.predecessorId)) && isLeafTask(doc.tasks.find(t => t.id === s.successorId)));
  const r1 = new Map(leafRel(original).filter(s => typeof s.lagPercent !== 'number').map(s => [relKey(original, s), relLag(original, s)]));
  const r2 = new Map(reread.sequences.map(s => [relKey(reread, s), relLag(reread, s)]));
  for (const [key, lag] of r1) {
    if (!r2.has(key)) deviations.push(`${label}: relatie ${key} ontbreekt`);
    else if (Math.abs(r2.get(key)! - lag) > 0.5) deviations.push(`${label}: relatie ${key} lag ${lag} → ${r2.get(key)} min`);
  }
  const summaryRel = original.sequences.length - leafRel(original).length;
  if (summaryRel === 0 && r2.size !== leafRel(original).length) deviations.push(`${label}: ${r1.size} relaties → ${r2.size}`);

  const parsed = parseXerTables(written.bytes);
  const cellsOf = (name: string) => (parsed.tables.get(name)?.rows ?? []).map(r => r.cells);
  const exportedResources = new Map(cellsOf('RSRC').map(row => [
    original.resources[Number(row.rsrc_seq_num) - 1]?.id, resourceInternalId(row.rsrc_id),
  ]));
  const resourcesById = new Map(reread.resources.map(r => [r.id, r]));
  for (const res of original.resources) {
    const other = resourcesById.get(exportedResources.get(res.id) ?? '');
    if (!other || other.name !== res.name) { deviations.push(`${label}: resource '${res.name}' (${res.id}) ontbreekt`); continue; }
    if (Math.abs(other.maxUnits - res.maxUnits) > 1e-9) deviations.push(`${label}: resource '${res.name}' max ${res.maxUnits} → ${other.maxUnits}`);
    if ((res.costPerHour ?? null) !== (other.costPerHour ?? null)) deviations.push(`${label}: resource '${res.name}' tarief ${res.costPerHour} → ${other.costPerHour}`);
  }
  for (const task of original.tasks.filter(isLeafTask)) {
    const other = backTasks.get(task.name);
    if (!other) continue;
    const where = `${label} '${task.name}'`;
    const rule1 = effectiveWorkRule(task, original.project.defaultWorkRule);
    const rule2 = effectiveWorkRule(other, reread.project.defaultWorkRule);
    if (!task.isMilestone && rule1 !== rule2) deviations.push(`${where}: werkregel ${rule1} → ${rule2}`);
    if (!task.isMilestone && !task.isHammock) {
      const type1 = task.p6ActivityType === 'TT_WBS' || task.p6ActivityType === 'TT_Rsrc' ? task.p6ActivityType : 'TT_Task';
      if (type1 !== (other.p6ActivityType ?? 'TT_Task')) deviations.push(`${where}: activiteittype ${type1} → ${other.p6ActivityType}`);
    }
  }
  const workOf = (doc: Doc, a: ResourceAssignment, ratePeriodHours = 1) => {
    const task = doc.tasks.find(t => t.id === a.taskId)!;
    const ctx = { hoursPerDay: effCal(doc, task).hoursPerDay };
    const duration = task.isMilestone ? 0 : Math.round(totalMinutesOf(task, ctx));
    const rest = task.isMilestone || task.status === 'COMPLETED' ? 0 : Math.round(remainingMinutesOf(task, ctx));
    const planned = a.plannedWorkMinutes ?? duration * (a.plannedUnitsPerDay ?? a.unitsPerDay) / ratePeriodHours;
    const remaining = a.remainingWorkMinutes ?? rest * a.unitsPerDay / ratePeriodHours;
    const actual = a.actualWorkMinutes ?? Math.max(0, planned - remaining);
    return [planned, remaining, actual].map(v => Math.round(v));
  };
  const assignmentRows = cellsOf('TASKRSRC');
  const rows = new Map(assignmentRows.map(row => [`${row.task_id}/${resourceInternalId(row.rsrc_id)}`, row]));
  if (rows.size !== assignmentRows.length) deviations.push(`${label}: dubbele TASKRSRC voor dezelfde taak en resource`);
  const exportedTasks = new Map(reread.tasks.map(t => [t.id, t.p6TaskId]));
  const readAssignments = new Map(reread.assignments.map(a => [`${exportedTasks.get(a.taskId)}/${a.resourceId}`, a]));
  for (const a of original.assignments) {
    const task = original.tasks.find(t => t.id === a.taskId);
    if (!task || !isLeafTask(task)) continue;
    const res = original.resources.find(r => r.id === a.resourceId);
    const key = `${backTasks.get(task.name)?.p6TaskId}/${exportedResources.get(a.resourceId)}`;
    const where = `${label}: toewijzing ${task.name}/${res?.name ?? a.resourceId} (${key})`;
    const row = rows.get(key);
    const other = readAssignments.get(key);
    if (!res || !row || !other) { deviations.push(`${where} ontbreekt`); continue; }
    rows.delete(key);
    if (Math.abs(other.unitsPerDay - a.unitsPerDay) > 1e-6) deviations.push(`${where} inzet ${a.unitsPerDay} → ${other.unitsPerDay}`);
    if ((a.curve ?? 'UNIFORM') !== (other.curve ?? 'UNIFORM')) deviations.push(`${where} curve ${a.curve} → ${other.curve}`);
    let ratePeriodHours = 1;
    if (res.type === 'MATERIAL') {
      ratePeriodHours = taskDurationUnit(task) === 'hours'
        ? effHoursPerDay(effCal(original, task))
        : (original.calendars.find(c => c.id === res.calendarId) ?? original.calendar).hoursPerDay;
      if (ratePeriodHours <= 0) ratePeriodHours = 8;
    } else {
      const w1 = workOf(original, a);
      const w2 = workOf(reread, other);
      if (w1.some((v, i) => Math.abs(v - w2[i]) > 1)) deviations.push(`${where} werk begroot/rest/verricht ${w1.join('/')} → ${w2.join('/')} min`);
    }
    const want = workOf(original, a, ratePeriodHours).map(v => Math.round(v / 60 * 100) / 100);
    const got = [row.target_qty, row.remain_qty, row.act_reg_qty].map(v => v?.trim() ? Math.round(Number(v) * 100) / 100 : NaN);
    if (!want.every((v, i) => Math.abs(v - got[i]) <= 0.02)) deviations.push(`${where} TASKRSRC begroot/rest/verricht ${want.join('/')} → ${got.join('/')}`);
  }
  for (const key of rows.keys()) deviations.push(`${label}: onverwachte TASKRSRC ${key}`);
  for (const cal of [original.calendar, ...original.calendars]) {
    const other = cal === original.calendar ? reread.calendar : [reread.calendar, ...reread.calendars].find(c => c.name === cal.name);
    if (!other) { deviations.push(`${label}: kalender '${cal.name}' ontbreekt`); continue; }
    const e1 = new CalendarEngine(calendarForEngine(cal));
    const e2 = new CalendarEngine(calendarForEngine(other));
    const from = parseDate(original.project.startDate.slice(0, 10)).getTime() - 31 * 86_400_000;
    const bad: string[] = [];
    for (let d = 0; d < 500 && bad.length < 3; d++) {
      const a = new Date(from + d * 86_400_000);
      const b = new Date(from + (d + 1) * 86_400_000);
      const m1 = e1.isHourMode ? e1.workMinutesBetween(a, b) : (e1.isWorkDay(a) ? 1 : 0);
      const m2 = e1.isHourMode ? e2.workMinutesBetween(a, b) : (e2.isWorkDay(a) ? 1 : 0);
      if (m1 !== m2) bad.push(`${a.toISOString().slice(0, 10)} ${m1} → ${m2}`);
    }
    if (bad.length > 0) deviations.push(`${label}: kalender '${cal.name}' werktijd per dag: ${bad.join(', ')}`);
  }
  return { deviations };
}

const P6_PROVENANCE_FIELDS = ['p6ProjectId', 'p6TaskId', 'p6ExplicitTargetWindow', 'p6CompletePctType', 'p6DurationType', 'p6ActivityType'] as const;

function alignCalendarKind(original: Doc, reread: Doc, calendarIssues: string[] = []): Pick<Doc, 'calendar' | 'calendars'> {
  const twins = [reread.calendar, ...reread.calendars];
  const align = (cal: WorkCalendar): WorkCalendar => {
    if (cal.workTime) return cal;
    const twin = twins.find(c => c.name === cal.name);
    if (!twin?.workTime) return cal;
    const derived = seedScalarWorkTime(cal.workDays, cal.workStartHour, cal.workEndHour, cal.hoursPerDay,
      cal.simpleBreakStartMinute, cal.simpleBreakDurationMinutes);
    if (JSON.stringify(derived) !== JSON.stringify(twin.workTime)) {
      calendarIssues.push(`kalender '${cal.name}': banden ${JSON.stringify(derived)} → ${JSON.stringify(twin.workTime)}`);
      return cal;
    }
    return { ...cal, workTime: JSON.parse(JSON.stringify(twin.workTime)) };
  };
  return { calendar: align(original.calendar), calendars: original.calendars.map(align) };
}

function changedCalendarKinds(original: Doc, reread: Doc): number {
  const unique = (doc: Doc) => [...new Map([doc.calendar, ...doc.calendars].map(c => [c.id, c])).values()];
  const twins = unique(reread);
  return unique(original).filter(c => !c.workTime && twins.find(t => t.name === c.name)?.workTime).length;
}

function compareSchedules(label: string, original: Doc, back: XerReadResult, sameCalendarKind = true): string[] {
  const deviations: string[] = [];
  const reread = docOf(back);
  const aligned: Doc = {
    ...original,
    ...(sameCalendarKind ? alignCalendarKind(original, reread) : {}),
    project: {
      ...original.project,
      schedulingProfile: back.project.schedulingProfile,
      schedulingOptions: back.project.schedulingOptions,
      progressMode: back.project.progressMode,
    },
    tasks: original.tasks.map(t => {
      const twin = reread.tasks.find(x => x.name === t.name);
      const p6: Partial<Task> = {};
      if (twin) for (const key of P6_PROVENANCE_FIELDS) if (twin[key] !== undefined) (p6 as Record<string, unknown>)[key] = twin[key];
      return { ...t, time: { ...t.time }, ...p6 };
    }),
  };
  const e1 = solve(aligned);
  const e2 = solve(reread);
  if (e1 || e2) { deviations.push(`${label}: rekenfout ${e1 ?? ''} / ${e2 ?? ''}`); return deviations; }
  const backTasks = byName(reread.tasks);
  for (const task of aligned.tasks) {
    if (!isLeafTask(task)) continue;
    const other = backTasks.get(task.name);
    if (!other) continue;
    const where = `${label} '${task.name}'`;
    const cal = effCal(aligned, task);
    for (const field of ['earlyStart', 'earlyFinish', 'lateStart', 'lateFinish'] as const) {
      const side = task.isMilestone ? (task.milestoneKind === 'FINISH' ? 'finish' : 'start')
        : field.endsWith('Start') ? 'start' : 'finish';
      const a = workPosition(cal, task.time[field], side);
      const b = workPosition(cal, other.time[field], side);
      if (a === undefined || b === undefined || Math.abs(a - b) > 0.5) {
        deviations.push(`${where}: ${field} ${task.time[field]} → ${other.time[field]}`);
      }
    }
    for (const field of ['totalFloat', 'freeFloat'] as const) {
      if (Math.abs(task.time[field] - other.time[field]) > 1e-6) {
        deviations.push(`${where}: ${field} ${task.time[field]} → ${other.time[field]}`);
      }
    }
  }
  return deviations;
}

function synthetic(): Doc {
  const project = createDefaultProject();
  project.id = 'proj-xer-writer';
  project.name = 'Rondgang "XER" — één';
  project.startDate = '2026-03-02';
  project.statusDate = '2026-03-11';
  project.p6ProjectCode = 'RND-01';
  project.schedulingProfile = builtInProfile('p6');
  project.schedulingOptions = { p6CompletedLateFromRemainingWindow: true, lagCalendar: 'predecessor', totalFloatMode: 'finish', criticalDefinition: { mode: 'totalFloat', thresholdHours: 0 } };
  project.progressMode = 'RETAINED_LOGIC';
  project.defaultWorkRule = 'FIXED_WORK';
  const calendar: WorkCalendar = {
    id: 'cal-default', name: 'Werkweek', description: '', workDays: [1, 2, 3, 4, 5],
    workStartHour: 7, workEndHour: 16, hoursPerDay: 8,
    holidays: [{ name: 'Koningsdag', startDate: '2026-04-27', endDate: '2026-04-27' }, { name: 'Bouwvak', startDate: '2026-03-16', endDate: '2026-03-17' }],
  };
  const sixDay: WorkCalendar = {
    id: 'cal-zes', name: 'Zesdaagse week', description: '', workDays: [1, 2, 3, 4, 5, 6],
    workStartHour: 6, workEndHour: 14, hoursPerDay: 8, holidays: [],
    workingExceptions: [{ name: 'Inhaaldag', startDate: '2026-03-08', endDate: '2026-03-08', bands: [{ start: 360, end: 840 }] }],
  };
  const night: WorkCalendar = {
    id: 'cal-nacht', name: 'Nachtploeg', description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 22, workEndHour: 6, hoursPerDay: 8,
    workTime: { byWeekday: { 1: [{ start: 1320, end: 1800 }], 2: [{ start: 1320, end: 1800 }], 3: [{ start: 1320, end: 1800 }], 4: [{ start: 1320, end: 1800 }], 5: [{ start: 1320, end: 1800 }], 6: [], 7: [] } },
    holidays: [{ name: 'Vrij', startDate: '2026-03-25', endDate: '2026-03-25' }],
    workingExceptions: [{ name: 'Zaterdagnacht', startDate: '2026-03-14', endDate: '2026-03-14', bands: [{ start: 1320, end: 1800 }] }],
  };
  let n = 0;
  const task = (name: string, start: string, days: number, extra: Partial<Task> = {}): Task => ({
    id: `t${++n}`, name, description: '', wbsCode: `A${n * 10}`, taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
    time: createDefaultTaskTime(start, days), ...extra,
  });
  const s1 = task('Fase 1', '2026-03-02', 0, { isSummary: true, wbsCode: '1' });
  const s2 = task('Fase 2', '2026-03-02', 0, { isSummary: true, wbsCode: '2' });
  const a = task('Grondwerk', '2026-03-02', 4, { parentId: s1.id, status: 'COMPLETED' });
  a.time.actualStart = '2026-03-02'; a.time.actualFinish = '2026-03-05'; a.time.completion = 1;
  const b = task('Fundering\tstorten', '2026-03-06', 6, { parentId: s1.id, status: 'STARTED', calendarId: sixDay.id });
  b.name = 'Fundering storten';
  b.time.actualStart = '2026-03-06'; b.time.completion = 0.5;
  const m1 = task('Start ruwbouw', '2026-03-16', 0, { parentId: s2.id, isMilestone: true, milestoneKind: 'START' });
  const c = task('Ruwbouw', '2026-03-16', 10, { parentId: s2.id, constraint: { type: 'SNET', date: '2026-03-18' }, notes: [{ id: 'n1', text: 'Let op:\nkraan huren', done: false }] });
  const d = task('Gevel', '2026-03-30', 5, { parentId: s2.id, constraint: { type: 'FNLT', date: '2026-05-29' }, constraint2: { type: 'SNET', date: '2026-03-20' } });
  const e = task('Afbouw', '2026-04-06', 8, { parentId: s2.id, constraint: { type: 'ALAP' }, priority: 750 });
  const f = task('Oplevering', '2026-04-30', 0, { isMilestone: true, milestoneKind: 'FINISH', constraint: { type: 'MFO', date: '2026-06-12', hard: true } });
  const g = task('Installaties', '2026-04-01', 3, { parentId: s2.id, constraint: { type: 'MSO', date: '2026-04-15' } });
  const h = task('Keuring', '2026-04-01', 1, { parentId: s2.id, constraint: { type: 'SNLT', date: '2026-06-01' }, p6ActivityType: 'TT_WBS' });
  const i = task('Schoonmaak', '2026-04-01', 2, { parentId: s2.id, constraint: { type: 'FNET', date: '2026-04-20' } });
  s1.childIds = [a.id, b.id];
  s2.childIds = [m1.id, c.id, d.id, e.id, g.id, h.id, i.id];
  const tasks = [s1, a, b, s2, m1, c, d, e, g, h, i, f];
  let r = 0;
  const seq = (p: Task, q: Task, type: Sequence['type'], lagDays = 0, extra: Partial<Sequence> = {}): Sequence => ({
    id: `r${++r}`, predecessorId: p.id, successorId: q.id, type, lagDays, ...extra,
  });
  const sequences: Sequence[] = [
    seq(a, b, 'FINISH_START', 1),
    seq(b, m1, 'FINISH_START'),
    seq(m1, c, 'START_START', 2),
    seq(c, d, 'FINISH_FINISH', 0, { lagMinutes: 240, lagDays: 0.5 }),
    seq(d, e, 'FINISH_START', -1),
    seq(e, f, 'START_FINISH', 0),
    seq(c, g, 'FINISH_START'),
    seq(g, h, 'FINISH_START'),
    seq(h, i, 'FINISH_START'),
    seq(i, f, 'FINISH_START'),
  ];
  const resources: Resource[] = [
    { id: 'res-timmerman', name: 'Timmerman', type: 'LABOR', description: 'Ploeg van twee', maxUnits: 2, costPerHour: 55 },
    { id: 'res-beton', name: 'Beton', type: 'MATERIAL', description: '', maxUnits: 0, unitOfMeasure: 'm3', costPerHour: 120 },
    { id: 'res-kraan', name: 'Kraan', type: 'EQUIPMENT', description: '', maxUnits: 1, calendarId: sixDay.id },
    { id: 'res-bewaking', name: 'Bewaking', type: 'LABOR', description: '', maxUnits: 1, calendarId: night.id },
  ];
  const assignments: ResourceAssignment[] = [
    { id: 'as1', taskId: a.id, resourceId: 'res-timmerman', unitsPerDay: 1 },
    { id: 'as2', taskId: b.id, resourceId: 'res-timmerman', unitsPerDay: 0.5, curve: 'FRONT_LOADED' },
    { id: 'as3', taskId: b.id, resourceId: 'res-beton', unitsPerDay: 12 },
    { id: 'as4', taskId: c.id, resourceId: 'res-kraan', unitsPerDay: 1, curve: 'BELL' },
  ];
  return { project, calendar, calendars: [calendar, sixDay, night], tasks, sequences, resources, assignments };
}

{
  const doc = loaded(synthetic());
  eq('S0 synthetisch project rekent zonder fout', solve(doc), undefined);
  const written = write(doc, { projectCode: 'RND-01' });
  eq('S1 codering Windows-1252 (alle tekens passen)', written.encoding, 'windows-1252');
  ok('S2 ERMHDR-kop met versie en valuta', written.text.startsWith('ERMHDR\t20.12\t2026-10-20\tProject\tadmin\tadmin\tdbxDatabaseNoName\tProject Management\tEUR\r\n'));
  ok('S3 eindigt op %E', written.text.endsWith('%E\r\n'));
  for (const t of ['CURRTYPE', 'PROJECT', 'CALENDAR', 'SCHEDOPTIONS', 'PROJWBS', 'TASK', 'TASKPRED', 'RSRC', 'TASKRSRC', 'RSRCCURVDATA', 'TASKMEMO', 'UMEASURE']) {
    ok(`S4 tabel ${t} aanwezig`, written.text.includes(`%T\t${t}\r\n`));
  }
  ok('S5 aanhalingsteken als "" in de projectnaam', written.text.includes('Rondgang ""XER"" — één'));
  ok('S6 regeleinde in een notitie als DEL-DEL', written.text.includes('Let op:\u007f\u007fkraan huren'));
  ok('S7 tab in een naam is een spatie geworden', !/Fundering\tstorten/.test(written.text));
  ok('S8 bytes zijn Windows-1252 (é = 0xE9, — = 0x97)', written.bytes.includes(0xe9) && written.bytes.includes(0x97));
  const back = readBack(written.bytes);
  eq('S9 lezer: codering', back.xer.tableReport.encoding, 'windows-1252');
  eq('S10 lezer: geen tabelproblemen', back.xer.tableReport.issues, []);
  eq('S11 lezer: geen kalenderproblemen', back.xer.calendarIssues, []);
  eq('S12 lezer: geen onbekende enum-waarden', back.xer.enumFallbacks, []);
  eq('S13 projectnaam', back.project.name, 'Rondgang "XER" — één');
  eq('S14 statusdatum (het begin van de werkdag, D1)', back.project.statusDate, dayStartInstant(blocksClock(doc.calendar), '2026-03-11'));
  eq('S15 rekenprofiel P6', back.project.schedulingProfile?.baseId, 'p6');
  eq('S16 lagkalender', back.project.schedulingOptions?.lagCalendar, 'predecessor');
  const cmp = compareRoundTrip('synthetisch', doc, written, back);
  eq('S17 (a) rondgang zonder afwijkingen', cmp.deviations, []);
  const calendarIssues: string[] = [];
  alignCalendarKind(doc, docOf(back), calendarIssues);
  eq('S18a scalaire kalenders komen terug met hun eigen banden', calendarIssues, []);
  const sched = compareSchedules('synthetisch', doc, back);
  eq('S18 (b) zelfde vroege/late datums en speling', sched, []);
  const unaligned = compareSchedules('synthetisch', doc, back, false);
  notes.push(`synthetisch: zonder gelijke kalendersoort wijken ${unaligned.length} datums/spelingen af`);
  ok('S18b wijken datums af zonder gelijkstelling, dan meldt de export de kalendersoort', unaligned.length === 0 || written.loss.some(l => l.code === 'calendarKinds'));
  const zes = back.resourceCalendars?.find(c => c.name === 'Zesdaagse week');
  eq('S19 zesdaagse kalender: werkdagen', zes?.workDays, [1, 2, 3, 4, 5, 6]);
  eq('S20 zesdaagse kalender: werkende uitzondering', zes?.workingExceptions?.map(w => [w.startDate, w.bands]), [['2026-03-08', [{ start: 360, end: 840 }]]]);
  eq('S21 projectkalender: feestdagen per datum', back.calendar.holidays.map(h => h.startDate).sort(), ['2026-03-16', '2026-03-17', '2026-04-27']);
  eq('S22 projectkalender: uren per dag', back.calendar.hoursPerDay, 8);
  const beton = back.resources.find(r => r.name === 'Beton');
  eq('S23 materiaal: type en eenheid', [beton?.type, beton?.unitOfMeasure], ['MATERIAL', 'm3']);
  const kraan = back.resources.find(r => r.name === 'Kraan');
  eq('S24 materieel: type en kalender', [kraan?.type, back.resourceCalendars?.find(c => c.id === kraan?.calendarId)?.name], ['EQUIPMENT', 'Zesdaagse week']);
  eq('S25 notitie terug met regeleinde', back.tasks.find(t => t.name === 'Ruwbouw')?.notes?.map(x => x.text), ['Let op:\nkraan huren']);
  eq('S26 projectcode als proj_short_name', back.xer.scheduleOptions.sourceRows.find(r => r.table === 'PROJECT')?.cells.proj_short_name, 'RND-01');
  eq('S27 verliesverslag', written.loss, [{ code: 'calendarKinds', count: 2 }, { code: 'holidayNames', count: 5 }]);
  eq('S27b de melding telt precies de kalenders die van soort wisselen', written.loss.find(l => l.code === 'calendarKinds')?.count, changedCalendarKinds(doc, docOf(back)));
  const rec = back.recordedTimes?.[back.tasks.find(t => t.name === 'Gevel')!.id];
  const gevel = doc.tasks.find(t => t.name === 'Gevel')!;
  eq('S28 vastgelegde vroege start/einde = berekende datums', [day(rec?.start), day(rec?.finish)], [day(gevel.time.earlyStart), day(gevel.time.earlyFinish)]);
}

{
  const doc = synthetic();
  doc.project.schedulingProfile = builtInProfile('ops');
  doc.project.description = 'Omschrijving';
  const t = doc.tasks.find(x => x.name === 'Gevel')!;
  t.description = 'Tekst';
  t.deadline = '2026-05-01';
  t.activityCodes = { fase: 'ruwbouw' };
  t.name = 'Gevel Łódź';
  const s1 = doc.tasks.find(x => x.name === 'Fase 1')!;
  doc.sequences.push({ id: 'rs', predecessorId: s1.id, successorId: t.id, type: 'FINISH_START', lagDays: 0, lagPercent: 50 });
  doc.sequences.push({ id: 're', predecessorId: doc.tasks.find(x => x.name === 'Keuring')!.id, successorId: doc.tasks.find(x => x.name === 'Schoonmaak')!.id, type: 'START_START', lagDays: 2, lagUnit: 'ELAPSEDTIME' });
  doc.resources.push({ id: 'res-ploeg', name: 'Ploeg', type: 'CREW', description: '', maxUnits: 1 });
  const written = write(doc, { baselineCount: 2 });
  const loss = Object.fromEntries(written.loss.map(l => [l.code, l.count]));
  eq('V1 rekenprofiel OPS ⇒ schedulingRules', loss.schedulingRules, 1);
  {
    const p6doc = synthetic();
    delete p6doc.project.schedulingOptions!.p6CompletedLateFromRemainingWindow;
    eq('V1b voltooide taak zonder P6-bronvlag ⇒ schedulingRules', write(p6doc).loss.find(l => l.code === 'schedulingRules')?.count, 1);
  }
  eq('V2 baselines geteld', loss.baselines, 2);
  eq('V3 relatie met een samenvatting geteld', loss.summaryRelations, 1);
  eq('V4 procent-lag uitgebakken (per bladrelatie)', loss.percentLags, 2);
  eq('V5 kalenderdag-lag geteld', loss.elapsedLags, 1);
  eq('V6 beschrijving, deadline, activiteitcode geteld', [loss.taskDescriptions, loss.deadlines, loss.activityCodes], [1, 1, 1]);
  eq('V7 resourcetype ploeg geteld', loss.resourceTypes, 1);
  eq('V8 projectgegevens geteld', loss.projectDetails, 1);
  eq('V9 teken buiten Windows-1252 ⇒ UTF-8 met melding', [written.encoding, loss.nonLatinText], ['utf-8', 2]);
  const back = readBack(written.bytes);
  eq('V10 UTF-8 leest terug met Ł', [back.xer.tableReport.encoding, back.tasks.some(x => x.name === 'Gevel Łódź')], ['utf-8', true]);
  ok('V11 UTF-8 zonder BOM (eerste byte E)', written.bytes[0] === 0x45);
  eq('V12 encoder: € en ü', Array.from(encodeWindows1252('€ü').bytes ?? []), [0x80, 0xfc]);
  eq('V13 encoder: Ł past niet', encodeWindows1252('Ł').unencodable, 1);
}

{
  const dir = join(ROOT, 'public/examples');
  const files = readdirSync(dir).filter(f => f.endsWith('.ifc')).sort();
  ok('E0 voorbeeldprojecten gevonden', files.length >= 5);
  for (const file of files) {
    const original = docOf(readIFC(readFileSync(join(dir, file), 'utf8')));
    const err = solve(original);
    eq(`E1 ${file}: rekent`, err, undefined);
    const written = write(original);
    let back: XerReadResult;
    try { back = readBack(written.bytes); } catch (error) { diffs.push(`E2 ${file}: lezen faalt: ${String(error)}`); continue; }
    eq(`E3 ${file}: geen tabelproblemen`, back.xer.tableReport.issues, []);
    eq(`E4 ${file}: geen kalenderproblemen`, back.xer.calendarIssues, []);
    eq(`E5 ${file}: geen onbekende enum-waarden`, back.xer.enumFallbacks, []);
    const cmp = compareRoundTrip(file, original, written, back);
    eq(`E6 ${file}: (a) rondgang zonder afwijkingen`, cmp.deviations, []);
    const deadlineCount = original.tasks.filter(t => t.deadline).length;
    if (deadlineCount > 0) {
      eq(`E7a ${file}: deadlines gemeld als verlies`, written.loss.find(l => l.code === 'deadlines')?.count, deadlineCount);
      const withDeadlines = compareSchedules(file, original, back);
      notes.push(`${file}: ${deadlineCount} deadline(s) vallen weg; met deadline wijken ${new Set(withDeadlines.map(d => d.split("'")[1])).size} taken af in late datums/speling`);
    }
    const withoutDeadlines: Doc = { ...original, tasks: original.tasks.map(t => { const { deadline: _d, ...rest } = t; return rest; }) };
    const calendarIssues: string[] = [];
    alignCalendarKind(original, docOf(back), calendarIssues);
    eq(`E7k ${file}: scalaire kalenders komen terug met hun eigen banden`, calendarIssues, []);
    const sched = compareSchedules(file, withoutDeadlines, back);
    eq(`E7 ${file}: (b) zelfde vroege/late datums en speling`, sched, []);
    const changed = changedCalendarKinds(original, docOf(back));
    const unaligned = compareSchedules(file, withoutDeadlines, back, false);
    eq(`E7m ${file}: de melding telt de kalenders die van soort wisselen`, written.loss.find(l => l.code === 'calendarKinds')?.count, changed > 0 ? changed : undefined);
    ok(`E7n ${file}: datums wijken af zonder gelijkstelling ⇒ melding`, unaligned.length === 0 || written.loss.some(l => l.code === 'calendarKinds'));
    if (changed > 0) notes.push(`${file}: ${changed} scalaire kalender(s); zonder gelijke kalendersoort wijken ${unaligned.length} datums/spelingen af`);
    notes.push(`${file}: ${original.tasks.length} taken, ${original.sequences.length} relaties, verlies ${JSON.stringify(written.loss)}`);
  }
}

{
  const dir = join(ROOT, 'tests/browser/fixtures/xer');
  const files = readdirSync(dir).filter(f => f.endsWith('.xer')).sort();
  ok('X0 XER-fixtures gevonden', files.length >= 3);
  for (const file of files) {
    const first = readBack(new Uint8Array(readFileSync(join(dir, file))));
    const doc1 = docOf(first);
    eq(`X0 ${file}: rekent`, solve(doc1), undefined);
    const w1 = write(doc1, { projectCode: first.xer.scheduleOptions.sourceRows.find(r => r.table === 'PROJECT')?.cells.proj_short_name });
    const second = readBack(w1.bytes);
    const doc2 = docOf(second);
    eq(`X0 ${file}: rekent na rondgang`, solve(doc2), undefined);
    const leaves1 = doc1.tasks.filter(isLeafTask);
    const leaves2 = doc2.tasks.filter(isLeafTask);
    eq(`X1 ${file}: aantal activiteiten`, leaves2.length, leaves1.length);
    for (const t1 of leaves1) {
      const t2 = leaves2.find(t => t.wbsCode === t1.wbsCode);
      if (!t2) { diffs.push(`X2 ${file}: activiteit ${t1.wbsCode} ontbreekt`); continue; }
      eq(`X3 ${file} ${t1.wbsCode}: naam, code, status`, [t2.name, t2.wbsCode, t2.status], [t1.name, t1.wbsCode, t1.status]);
      eq(`X4 ${file} ${t1.wbsCode}: duur en restduur (min)`, [t2.time.durationMinutes, t2.time.remainingMinutes], [t1.time.durationMinutes, t1.time.remainingMinutes]);
      eq(`X5 ${file} ${t1.wbsCode}: geplande start en einde`, [t2.time.scheduleStart, t2.time.scheduleFinish], [t1.time.scheduleStart, t1.time.scheduleFinish]);
      eq(`X6 ${file} ${t1.wbsCode}: type, duurtype, werkregel`, [t2.p6ActivityType, t2.p6DurationType, t2.workRule], [t1.p6ActivityType, t1.p6DurationType, t1.workRule]);
      eq(`X7 ${file} ${t1.wbsCode}: kalender`, effCal(doc2, t2).name, effCal(doc1, t1).name);
    }
    eq(`X8 ${file}: kalenderbanden`, doc2.calendar.workTime, doc1.calendar.workTime);
    eq(`X9 ${file}: projectnaam`, second.project.name, first.project.name);
    eq(`X10 ${file}: (b) zelfde vroege/late datums en speling`, compareSchedules(file, doc1, second), []);
    const w2 = write(doc2, { projectCode: second.xer.scheduleOptions.sourceRows.find(r => r.table === 'PROJECT')?.cells.proj_short_name });
    eq(`X11 ${file}: tweede en derde export byte-gelijk`, w2.text === w1.text, true);
    if (w2.text !== w1.text) {
      const a = w1.text.split('\r\n'); const b = w2.text.split('\r\n');
      const i = a.findIndex((line, k) => line !== b[k]);
      diffs.push(`   eerste verschil op regel ${i + 1}:\n     ${a[i]}\n     ${b[i]}`);
    }
    notes.push(`${file}: verlies ${JSON.stringify(w1.loss)}`);
  }
}

for (const note of notes) console.log(`   · ${note}`);
if (diffs.length === 0) {
  console.log(`OK  xer-writer: ${checks} checks groen`);
  checkVoltooid();
  process.exit(0);
}
console.log(`XX  xer-writer: ${diffs.length} afwijking(en) van ${checks}`);
for (const d of diffs) console.log(`   - ${d}`);
process.exit(1);
