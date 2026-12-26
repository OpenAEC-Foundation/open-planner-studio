import './domStub';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildExportIFCInput } from '@/state/ifcSaveInput';
import { anonymousProject, projectSnapshot } from '@/services/feedback/anonymousProject';
import { checkVoltooid, createCheckKit } from './checkKit';

const { eq, finish } = createCheckKit();

const SECRET = 'Geheimstraat';
const secret = (field: string) => `${SECRET}-${field}`;

const ctx = createAppStoreContext();
const S = () => ctx.store.getState();
S().setProject({
  startDate: '2026-06-01', name: secret('project'), description: secret('projectDescription'),
  author: secret('author'), company: secret('company'), companyName: secret('companyName'),
  p6ProjectCode: secret('p6Code'), dependentProjectsFolder: `C:/${secret('folder')}`,
  contact: { email: `${SECRET}@example.com`, town: secret('town'), addressLines: [secret('address')] },
});
const first = S().addTask({ name: secret('task'), time: createDefaultTaskTime('2026-06-01', 3) });
const second = S().addTask({ name: secret('task2'), time: createDefaultTaskTime('2026-06-04', 2) });
S().addSequence({ predecessorId: first, successorId: second, type: 'FINISH_START', lagDays: 1 });
ctx.store.setState(state => ({
  tasks: state.tasks.map(task => ({
    ...task,
    description: secret('description'),
    wbsCode: secret('wbs'),
    p6TaskId: secret('p6Task'),
    notes: [{ id: 'n1', text: secret('note'), done: false }],
    customFields: { cf1: secret('customValue'), cf2: 42 },
  })),
  customFieldDefs: [{ id: 'cf1', name: secret('field'), type: 'text' }, { id: 'cf2', name: secret('number'), type: 'number' }],
  resources: [{ id: 'r1', name: secret('resource'), description: secret('resourceDescription'), type: 'labor', maxUnits: 1 }],
  calendar: {
    ...state.calendar,
    name: secret('calendar'),
    description: secret('calendarDescription'),
    holidays: [{ name: secret('holiday'), startDate: '2026-06-10', endDate: '2026-06-10' }],
  },
  activityCodeTypes: [{ id: 'ac1', name: secret('codeType'), values: [{ id: 'v1', code: secret('code'), description: secret('codeDescription') }] }],
}));
S().runCPM();

const original = S();
const snapshot = projectSnapshot(original);
if (!snapshot) throw new Error('a project with tasks has a snapshot');
const written = writeIFC(buildExportIFCInput(anonymousProject(snapshot), 'planOnly'));

eq('no text from the project reaches the anonymous file', written.includes(SECRET), false);

const back = readIFC(written);
eq('every task comes back', back.tasks.length, original.tasks.length);
eq('every relation comes back', back.sequences.length, original.sequences.length);
const days = (tasks: readonly { time: { scheduleStart: string; scheduleFinish: string } }[]) =>
  tasks.map(({ time }) => [time.scheduleStart.slice(0, 10), time.scheduleFinish.slice(0, 10)]);
eq('dates come back unchanged', days(back.tasks), days(original.tasks));
eq('holidays still block work', back.calendar.holidays.map(({ startDate }) => startDate), ['2026-06-10']);
eq('numbers in custom fields stay', back.tasks.map(task => task.customFields?.cf2), [42, 42]);

eq('an empty project has nothing to send', projectSnapshot(createAppStoreContext().store.getState()), null);

finish('check-feedback-anonymous-project');
checkVoltooid();
