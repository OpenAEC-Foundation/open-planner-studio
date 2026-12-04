import assert from 'node:assert/strict';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { computeWbsSummary } from '@/engine/reports/wbsSummary';
import type { ReportContext } from '@/engine/reports/reportCommon';
import { writeP6XMLWithReport } from '@/services/p6/p6xmlWriter';
import { createDefaultProject } from '@/state/defaults';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { Task } from '@/types/task';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { openInStore } from './ifcAppRoute';
import { installDOMParser } from './xmldom-shim';
import { checkVoltooid } from './checkKit';

installDOMParser();

const calendar = { ...createDefaultCalendar(), holidays: [] };
const project = { ...createDefaultProject(), name: 'Lege WBS', calendarId: calendar.id, startDate: '2026-06-01' };
const base = (id: string, name: string, wbsCode: string): Task => ({
  id, name, description: '', wbsCode, taskType: 'CONSTRUCTION', status: 'NOT_STARTED', isMilestone: false,
  priority: 500, parentId: null, childIds: [], resourceIds: [], time: createDefaultTaskTime('2026-06-01', 2, 'days', calendar),
});
const tasks: Task[] = [
  { ...base('ruwbouw', 'Ruwbouw', '1'), isSummary: true, childIds: ['metselen'] },
  { ...base('metselen', 'Metselen', '1.1'), parentId: 'ruwbouw' },
  { ...base('reserve', 'Reserve', '2'), isSummary: true },
];
const xml = writeP6XMLWithReport(project, calendar, tasks, [], [], []).xml;
assert.equal((xml.match(/<WBS>/g) ?? []).length, 2, 'de export schrijft beide WBS-elementen');

const { store } = await openInStore(new TextEncoder().encode(xml), 'lege-wbs.xml', {});
store.getState().runCPM();
const s = store.getState();
const ctx: ReportContext = {
  tasks: s.tasks, sequences: s.sequences, resources: s.resources, assignments: s.assignments,
  calendar: s.calendar, calendars: s.calendars, cpmResult: s.cpmResult, baseline: null,
  statusDate: s.project.statusDate, today: '2026-06-01',
};
for (const includeActivities of [false, true]) {
  const report = computeWbsSummary(ctx, { maxLevel: 0, includeActivities });
  const reserve = report.rows.find(row => row.name === 'Reserve');
  assert.deepEqual(
    [reserve?.isSummary, report.counts.elements, report.counts.activities],
    [true, 2, includeActivities ? 1 : 0],
    `het lege WBS-element staat als WBS in het overzicht met activiteiten ${includeActivities ? 'aan' : 'uit'}`,
  );
}

const again = writeP6XMLWithReport(s.project, s.calendar, [...s.tasks], [...s.sequences], [...s.resources], [...s.assignments]).xml;
assert.equal((again.match(/<WBS>/g) ?? []).length, 2, 'bij de volgende P6 XML-export blijft het lege WBS-element een WBS');
assert(!/<Activity>(?:(?!<\/Activity>)[\s\S])*<Name>Reserve<\/Name>/.test(again), 'het lege WBS-element wordt geen activiteit');

const reserve = s.tasks.find(task => task.name === 'Reserve')!;
const milestone = store.getState().runGridMutation([{
  kind: 'cell-edit', taskId: reserve.id, columnId: taskColumnId('task.isMilestone'), route: 'task-milestone', value: true,
}]);
assert.equal(milestone.ok, false, 'het raster maakt van het lege WBS-element geen mijlpaal');
assert.equal(store.getState().tasks.find(task => task.id === reserve.id)?.isMilestone, false, 'het lege WBS-element blijft zonder mijlpaal');

store.getState().deleteTask(store.getState().tasks.find(task => task.name === 'Metselen')!.id);
store.getState().runCPM();
const w = store.getState();
const onlyWbs = writeP6XMLWithReport(w.project, w.calendar, [...w.tasks], [...w.sequences], [...w.resources], [...w.assignments]).xml;
assert.equal((onlyWbs.match(/<Activity>/g) ?? []).length, 0, 'na het wissen van de laatste activiteit schrijft de export alleen WBS');
const { store: reopened } = await openInStore(new TextEncoder().encode(onlyWbs), 'alleen-wbs.xml', {});
assert.deepEqual(
  reopened.getState().tasks.map(task => [task.name, task.isSummary === true]).sort(),
  [['Reserve', true], ['Ruwbouw', true]],
  'de app opent haar eigen export met alleen WBS weer, met beide WBS-elementen',
);

console.log('OK #1571: een leeg WBS-element uit P6 XML blijft een WBS in het overzicht en bij de volgende export');
checkVoltooid();
