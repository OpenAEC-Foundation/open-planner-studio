import { useAppStore } from '@/state/appStore';
import { exportGoesToRecents, exportSplitsLostNotice } from '@/state/slices/fileSlice';
import { EXPORT_FORMATS, type ExportFormat } from '@/services/formatRegistry';
import i18next from 'i18next';
import enMenu from '@/i18n/locales/en/menu.json';
import nlMenu from '@/i18n/locales/nl/menu.json';
import { exportFileSuffix } from '@/i18n/exportFileSuffix';
import type { Task } from '@/types/task';
import { readFileSync } from 'node:fs';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { buildExportIFCInput } from '@/state/ifcSaveInput';
import { ifcCalendarBandLayout } from '@/services/ifc/ifcClock';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { anonymousProject, projectSnapshot } from '@/services/feedback/anonymousProject';
import { checkVoltooid } from './checkKit';
import { openInStore } from './ifcAppRoute';

const S = () => useAppStore.getState();
const diffs: string[] = [];
let checks = 0;
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
};
const truthy = (label: string, got: boolean) => {
  checks++;
  if (!got) diffs.push(`${label}: verwacht waar, kreeg onwaar`);
};

S().newProject();
S().setProject({ name: 'K7', startDate: '2031-05-05' });
const a = S().addTask({ name: 'A' });
const b = S().addTask({ name: 'B' });
const setDur = (id: string, d: number) => {
  const t = S().tasks.find(x => x.id === id)!;
  S().updateTask(id, { time: { ...t.time, scheduleDuration: d } });
};
setDur(a, 5); setDur(b, 5);
S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
S().runCPM();
const bNa1 = S().tasks.find(t => t.id === b)?.time.earlyStart;
truthy('1 opzet: B heeft een berekende startdatum', !!bNa1);

setDur(a, 20);
truthy('2 mutatie zet scheduleStale', S().scheduleStale === true);
const bVoorExport = S().tasks.find(t => t.id === b)?.time.earlyStart;
eq('3 B draagt nog de OUDE datum zolang er niet gerekend is', bVoorExport, bNa1);

await S().exportAs('csv').catch(() => undefined);
truthy('4 export heeft de planning doorgerekend (scheduleStale weg)', S().scheduleStale === false);
const bNaExport = S().tasks.find(t => t.id === b)?.time.earlyStart;
truthy('5 B is opgeschoven door de langere voorganger', bNaExport !== bVoorExport);

S().newProject();
const c1 = S().addTask({ name: 'C1' });
const c2 = S().addTask({ name: 'C2' });
S().addSequence({ predecessorId: c1, successorId: c2, type: 'FINISH_START', lagDays: 0 });
useAppStore.setState(s => {
  s.sequences.push({ id: 'seq-kring', predecessorId: c2, successorId: c1, type: 'FINISH_START', lagDays: 0 });
});
S().runCPM();
truthy('6 opzet: de solver meldt een cyclus', !!S().cpmResult?.error);
eq('7 scheduleStale blijft na de cyclus true', S().scheduleStale, true);

let res: { ok: boolean; error?: string };
try {
  res = await S().exportAs('csv');
} catch (err) {
  res = { ok: true, error: `exportAs liep DOOR tot de bestandsdialoog (guard weg?): ${String(err)}` };
}
eq('8 export geweigerd bij een cyclus', res.ok, false);
truthy('9 de weigering draagt de cyclus-melding',
  res.ok === false && typeof res.error === 'string' && res.error.length > 0);

S().newProject();
const d1 = S().addTask({ name: 'D1' });
S().addTask({ name: 'D2' });
S().runCPM();
truthy('10 opzet: geen cyclus', !S().cpmResult?.error);
const okRes = await S().exportAs('csv').catch(() => ({ ok: true as const }));
truthy('11 schone planning wordt niet geweigerd', okRes.ok === true);
truthy('12 taak bestaat nog (guard muteert niets onnodigs)', !!S().tasks.find(t => t.id === d1));

const recentsVerwacht: Record<ExportFormat, boolean> = {
  ifc: true,
  csv: true,
  mspdi: true,
  p6: true,
  xer: true,
  'progress-xlsx': false,
};
for (const [format, want] of Object.entries(recentsVerwacht) as [ExportFormat, boolean][]) {
  eq(`13 recents-regel voor '${format}'`, exportGoesToRecents(format), want);
}
eq('14 de recents-tabel dekt elk geregistreerd exportformaat',
  EXPORT_FORMATS.map(m => m.format).filter(f => !(f in recentsVerwacht)), []);

S().newProject();
const sp = S().addTask({ name: 'Gesplitst' });
const setSpDur = (id: string, d: number) => {
  const t = S().tasks.find(x => x.id === id)!;
  S().updateTask(id, { time: { ...t.time, scheduleDuration: d } });
};
setSpDur(sp, 10);
S().setTaskSplits(sp, [
  { kind: 'work', minutes: 2400 }, { kind: 'gap', minutes: 1440, source: 'user' }, { kind: 'work', minutes: 2400 },
]);
const heel = S().addTask({ name: 'Heel' });
setSpDur(heel, 4);
truthy('15 opzet: één taak draagt een gebruikersgat', S().tasks.find(t => t.id === sp)?.splitGaps?.[0]?.source === 'user');
for (const format of ['mspdi', 'p6'] as ExportFormat[]) {
  eq(`16 ${format}: precies één melding met het aantal`, exportSplitsLostNotice(format, S().tasks), {
    severity: 'info', messageKey: 'notifications.exportSplitsLost', params: { count: 1 },
  });
}
for (const format of ['ifc', 'csv', 'progress-xlsx'] as ExportFormat[]) {
  eq(`17 ${format}: geen melding`, exportSplitsLostNotice(format, S().tasks), null);
}
const metContour: Task[] = S().tasks.map(t => (t.id === sp
  ? { ...t, timephasedContours: [{ resourceUid: null, periods: [] }] as unknown as Task['timephasedContours'] }
  : t));
eq('18 mspdi: taak met contour ⇒ geen melding', exportSplitsLostNotice('mspdi', metContour), null);
eq('19 p6: taak met contour ⇒ geen melding', exportSplitsLostNotice('p6', metContour), null);

eq('20 headless voortgang heeft Engelse terugval', exportFileSuffix('progress'), 'progress');
eq('21 headless bibliotheek heeft Engelse terugval', exportFileSuffix('library'), 'library');
await i18next.init({ lng: 'nl', fallbackLng: 'en', resources: { nl: { menu: nlMenu }, en: { menu: enMenu } } });
eq('22 Nederlands voortgang', exportFileSuffix('progress'), 'voortgang');
eq('23 Nederlands bibliotheek', exportFileSuffix('library'), 'bibliotheek');
await i18next.changeLanguage('en');
eq('24 Engels voortgang', exportFileSuffix('progress'), 'progress');
eq('25 Engels bibliotheek', exportFileSuffix('library'), 'library');
await i18next.changeLanguage('fr');
eq('26 ontbrekende vertaling valt terug op Engels', exportFileSuffix('progress'), 'progress');
eq('27 ontbrekende bibliotheekvertaling valt terug op Engels', exportFileSuffix('library'), 'library');

const SECRET = 'Geheimstraat';
const secret = (field: string) => `${SECRET}-${field}`;
const source = readFileSync('tests/planning/fixtures/oude-tags/v2026.43.0-10-villa-wassenaar.ifc');
const { store: villa } = await openInStore(source);
const V = () => villa.getState();
V().setProject({
  name: secret('project'), description: secret('projectDescription'), author: secret('author'), company: secret('company'),
  p6ProjectCode: secret('p6Code'), contact: { email: `${SECRET}@example.com`, addressLines: [secret('address')] },
  schedulingOptions: { leveling: { levelAllResources: true, priority: [{ field: 'priority_type', direction: 'ASC' }] } },
});
const saturday = {
  ...V().calendar,
  name: secret('calendar'),
  description: secret('calendarDescription'),
  holidays: [{ name: secret('holiday'), startDate: '2026-06-10', endDate: '2026-06-10' }],
  boundedWorkingTimes: [{
    name: secret('saturday'), startDate: '2026-06-13', endDate: '2026-06-13', recurrence: 'DAILY' as const, bands: [{ start: 480, end: 720 }],
  }],
};
const unknownProperty = { labelFromSource: secret('unknownProperty') };
const suspended = V().tasks.find(task => task.childIds.length === 0)!.id;
villa.setState(state => ({
  tasks: state.tasks.map(task => ({
    ...task,
    name: secret('task'),
    description: secret('description'),
    wbsCode: '19827741',
    p6TaskId: secret('p6Task'),
    p6ProjectId: secret('p6Project'),
    notes: [{ id: 'n1', text: secret('note'), done: false }],
    customFields: { text: secret('customValue'), number: 42, date: '2026-06-11' },
    ...(task.id === suspended ? {
      p6SuspendResume: true, time: { ...task.time, stop: '2026-06-05T09:00', resume: '2026-06-08T09:00' },
    } : {}),
  })),
  customFieldDefs: [
    { id: 'text', name: secret('field'), type: 'text' as const, ...unknownProperty },
    { id: 'number', name: secret('number'), type: 'number' as const },
    { id: 'date', name: secret('date'), type: 'date' as const },
  ],
  calendar: {
    ...saturday,
    ifcTimePeriods: [{
      start: 480, end: 720, startText: '08:00:00+02:00', endText: '12:00:00+02:00', binding: 'bounded:0:0',
      layout: ifcCalendarBandLayout(saturday),
    }],
  },
  activityCodeTypes: [{ id: 'ac1', name: secret('codeType'), values: [{ id: 'v1', code: secret('code'), description: secret('codeDescription') }] }],
}));
const original = V();
const attachment = writeIFC(buildExportIFCInput(anonymousProject(projectSnapshot(original)!), 'planOnly'));
const copy = readIFC(attachment);
const leaves = (tasks: readonly Task[]) => tasks.map(({ time }) => [time.scheduleStart.slice(0, 10), time.scheduleFinish.slice(0, 10)]);
const traceableIds = [
  original.project.id, ...[...original.tasks, ...original.resources, ...original.sequences, ...original.assignments].map(({ id }) => id),
  ...(source.toString().match(/(?<=\()'[\w$]{22}'/g) ?? []),
];
eq('feedbackbijlage: geen tekst uit het project', attachment.includes(SECRET), false);
eq('feedbackbijlage: geen herleidbare id of GUID', traceableIds.filter(id => attachment.includes(id)), []);
eq('feedbackbijlage: geen bestaande activiteitcode', attachment.includes('19827741'), false);
eq('feedbackbijlage: datums gelijk', leaves(copy.tasks), leaves(original.tasks));
eq('feedbackbijlage: relaties gelijk', copy.sequences.length, original.sequences.length);
eq('feedbackbijlage: onderbreking blijft', copy.tasks.filter(task => task.p6SuspendResume).length, 1);
eq('feedbackbijlage: tijdelijke werkdag blijft', copy.calendar.boundedWorkingTimes?.map(rule => rule.bands), [[{ start: 480, end: 720 }]]);
eq('feedbackbijlage: getal en datum blijven, tekst niet', Object.values(copy.tasks[0].customFields ?? {}), ['Text', 42, '2026-06-11']);
eq('feedbackbijlage: nivellering blijft', copy.project.schedulingOptions?.leveling?.priority, [{ field: 'priority_type', direction: 'ASC' }]);
eq('feedbackbijlage: leeg project levert niets', projectSnapshot(createAppStoreContext().store.getState()), null);

if (diffs.length === 0) {
  console.log(`OK  export-guard-check: alle checks groen (${checks})`);
  checkVoltooid();
  process.exit(0);
} else {
  console.log(`XX  export-guard-check: ${diffs.length} afwijking(en) van ${checks}`);
  for (const d of diffs) console.log(`   - ${d}`);
  process.exit(1);
}
