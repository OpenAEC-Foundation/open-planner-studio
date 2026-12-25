import './domStub';
import { useAppStore } from '@/state/appStore';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { serializeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import { readRecoveryDocument } from '@/state/readRecoveryDocument';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { createDefaultProject } from '@/state/slices/projectSlice';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { writeCSV } from '@/services/csv/csvWriter';
import { readCSV } from '@/services/csv/csvReader';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { readMSPDI } from '@/services/msproject/mspdiReader';
import { writeP6XML } from '@/services/p6/p6xmlWriter';
import { readP6XML } from '@/services/p6/p6xmlReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import type { Task } from '@/types/task';
import { CUSTOM_TASK_TYPE_COLOR_ORDER as C } from '@/engine/renderer/resourcePalette';
import { installDOMParser } from './xmldom-shim';
import { applyProjectTaskTypeRename, projectTypesWithDeferredRenames } from '@/components/task-sections/projectTaskTypeRename';
import { writeIFCForComparison } from '@/services/ifc/ifcWriter';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { recoverySnapshotInput } from '@/services/recovery/recoverySnapshotInput';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import type { AppState } from '@/state/appStore';
import { checkVoltooid } from './checkKit';

installDOMParser();

const errors: string[] = [];
const eq = (label: string, actual: unknown, expected: unknown) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push(`${label}: ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);
};
const project = createDefaultProject();
const calendar = createDefaultCalendar();
const custom = { id: 'ops-gevel-v1', name: 'Gevelinspectie', color: C[0] };
const task: Task = {
  id: 'task-gevel', name: 'Controle', description: '', wbsCode: '1', taskType: 'USERDEFINED', customTaskTypeId: custom.id,
  status: 'NOT_STARTED', isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: [],
  time: createDefaultTaskTime(project.startDate, 1),
};

const csv = writeCSV(project, calendar, [task], [], [], [], [custom]);
const mspdi = writeMSPDI(project, calendar, [task], [], [], [], [], [], null, [custom]);
const p6 = writeP6XML(project, calendar, [task], [], [], [], [], [custom]);

for (const [format, parsed] of [
  ['CSV', readCSV(csv)],
  ['MSPDI', readMSPDI(mspdi)],
  ['P6', readP6XML(p6)],
  ['IFC', readIFC(writeIFC({ project, calendar, tasks: [task], sequences: [], resources: [], assignments: [], customTaskTypes: [custom] }))],
] as const) {
  eq(`${format}: taaktype`, parsed.tasks[0]?.taskType, 'USERDEFINED');
  eq(`${format}: stabiele id`, parsed.tasks[0]?.customTaskTypeId, custom.id);
  eq(`${format}: catalogus`, parsed.customTaskTypes, [custom]);
}

const hourTask: Task = {
  ...task,
  id: 'task-gevel-uur',
  name: 'Uurcontrole',
  time: {
    ...task.time,
    durationUnit: 'hours',
    durationMinutes: 90,
    scheduleDuration: 90 / (calendar.hoursPerDay * 60),
    scheduleStart: `${project.startDate}T08:00`,
    scheduleFinish: `${project.startDate}T09:30`,
    earlyStart: `${project.startDate}T08:00`,
    earlyFinish: `${project.startDate}T09:30`,
    lateStart: `${project.startDate}T08:00`,
    lateFinish: `${project.startDate}T09:30`,
  },
};
const p6Combined = readP6XML(writeP6XML(project, calendar, [hourTask], [], [], [], [], [custom]));
const ifcCombined = readIFC(writeIFC({
  project, calendar, tasks: [hourTask], sequences: [], resources: [], assignments: [], customTaskTypes: [custom],
}));
for (const [format, parsed] of [['P6', p6Combined], ['IFC', ifcCombined]] as const) {
  eq(`${format}: combinatie taaktype`, parsed.tasks[0]?.customTaskTypeId, custom.id);
  eq(`${format}: combinatie catalogus`, parsed.customTaskTypes, [custom]);
  eq(`${format}: combinatie uur-eenheid`, parsed.tasks[0]?.time.durationUnit, 'hours');
  eq(`${format}: combinatie minuten`, parsed.tasks[0]?.time.durationMinutes, 90);
}

const foreign = readCSV('Name;Task Type\nExterne classificatie;Vendor activity\n');
eq('vreemde CSV-classificatie', foreign.tasks[0]?.taskType, 'USERDEFINED');
eq('vreemde CSV-catalogusnaam', foreign.customTaskTypes?.[0]?.name, 'Vendor activity');

eq('MSPDI marker', mspdi.includes('OpenPlannerStudio.CustomTaskType.v1'), true);
const p6Activity = /<Activity>([\s\S]*?)<\/Activity>/.exec(p6)?.[1] ?? '';
eq('P6 UDF-waarde staat in de Activity', /<UDF>\s*<TypeObjectId>900000001<\/TypeObjectId>\s*<TextValue>\{&quot;ops&quot;:/.test(p6Activity), true);
eq('P6 UDF-definitie top-level', /<UDFType>[\s\S]*?<Title>OPS Custom Task Type<\/Title>[\s\S]*?<\/UDFType>/.test(p6), true);
eq('P6 schrijft geen losse UDFValue meer', p6.includes('<UDFValue>'), false);

const orphanCsv = readCSV('Name;Task Type;OPS Custom Task Type ID\nZonder naam;USERDEFINED;ops-orphan\n');
eq('CSV orphan-id blijft op taak', orphanCsv.tasks[0]?.customTaskTypeId, 'ops-orphan');
eq('CSV orphan maakt geen naam', orphanCsv.customTaskTypes, []);
const orphanIfc = readIFC(writeIFC({ project, calendar, tasks: [{ ...task, customTaskTypeId: 'ops-orphan' }], sequences: [], resources: [], assignments: [], customTaskTypes: [] }));
eq('IFC orphan-id blijft op taak', orphanIfc.tasks[0]?.customTaskTypeId, 'ops-orphan');
eq('IFC orphan maakt geen naam', orphanIfc.customTaskTypes, []);

const hostileMspdi = mspdi.replace('OpenPlannerStudio.CustomTaskType.v1', 'AnderProduct.Type.v1');
eq('MSPDI vreemde marker genegeerd', readMSPDI(hostileMspdi).tasks[0]?.customTaskTypeId, undefined);
const hostileP6 = p6.replace('<Title>OPS Custom Task Type</Title>', '<Title>Vendor JSON</Title>');
eq('P6 vreemde UDF-definitie genegeerd', readP6XML(hostileP6).tasks[0]?.customTaskTypeId, undefined);

const S = () => useAppStore.getState();
S().newProject();
S().ensureProjectTaskType({ id: 'ctt-gevel', name: 'Gevelinspectie' });
S().ensureProjectTaskType({ id: 'ctt-dak', name: 'Dakinspectie' });
const storeTask = S().addTask({ name: 'Gevel bekijken' });
S().updateTask(storeTask, { taskType: 'USERDEFINED', customTaskTypeId: 'ctt-gevel' });
useAppStore.setState({ isDirty: false });
const projectNames = () => S().customTaskTypes.map(type => `${type.id}=${type.name}`);
const before = projectNames();
eq('hernoemen: begin niet gewijzigd', S().isDirty, false);
eq('hernoemen: uitslag', S().renameProjectTaskType(S().activeDocumentId, 'ctt-gevel', '  Gevelcontrole  '), { status: 'renamed' });
eq('hernoemen: nieuwe naam in het project', projectNames(), ['ctt-gevel=Gevelcontrole', 'ctt-dak=Dakinspectie']);
eq('hernoemen: document gewijzigd', S().isDirty, true);
S().undo();
eq('hernoemen: ongedaan maken zet de oude naam terug', projectNames(), before);
S().redo();
eq('hernoemen: opnieuw zet de nieuwe naam terug', projectNames(), ['ctt-gevel=Gevelcontrole', 'ctt-dak=Dakinspectie']);

const reopened = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
eq('hernoemen: na opslaan en heropenen staat de nieuwe naam in het IFC', reopened.customTaskTypes, [{ id: 'ctt-gevel', name: 'Gevelcontrole', color: C[0] }]);

const applied = () => S().historyEvents.filter(event => event.state === 'applied').length;
const stepsBefore = applied();
const namesBefore = projectNames();
eq('botsing: uitslag noemt het andere type', S().renameProjectTaskType(S().activeDocumentId, 'ctt-gevel', 'dakinspectie'), { status: 'nameTaken', takenName: 'Dakinspectie' });
eq('leeg: uitslag', S().renameProjectTaskType(S().activeDocumentId, 'ctt-gevel', '   '), { status: 'empty' });
eq('onbekend: uitslag', S().renameProjectTaskType(S().activeDocumentId, 'ctt-bestaat-niet', 'Iets'), { status: 'missing' });
eq('gelijk: uitslag', S().renameProjectTaskType(S().activeDocumentId, 'ctt-gevel', 'Gevelcontrole'), { status: 'unchanged' });
eq('ongebruikt: uitslag', S().renameProjectTaskType(S().activeDocumentId, 'ctt-dak', 'Dakcontrole'), { status: 'unused' });
eq('ander document: uitslag', S().renameProjectTaskType('doc-bestaat-niet', 'ctt-gevel', 'Gevelronde'), { status: 'otherDocument' });
eq('geweigerd: namen ongewijzigd', projectNames(), namesBefore);
eq('geweigerd: geen ongedaan-maakstap', applied(), stepsBefore);
eq('hoofdletters: uitslag', S().renameProjectTaskType(S().activeDocumentId, 'ctt-gevel', 'GEVELCONTROLE'), { status: 'renamed' });
eq('hoofdletters: nieuwe naam', projectNames()[0], 'ctt-gevel=GEVELCONTROLE');

const docA = S().activeDocumentId;
const recovered = await readRecoveryDocument({
  id: docA, ifc: serializeRecoverySnapshot(S()), filePath: null,
  isDirty: S().isDirty, datesAsRecorded: S().datesAsRecorded, mtime: null,
}, new Map());
const fresh = createAppStoreContext().store;
eq('herstel: geen document overgeslagen', fresh.getState().restoreDocuments([recovered], docA).skippedIds, []);
eq('herstel: bevestigde naam terug', fresh.getState().customTaskTypes, [{ id: 'ctt-gevel', name: 'GEVELCONTROLE', color: C[0] }]);

const docB = S().newDocument();
S().ensureProjectTaskType({ id: 'ctt-gevel', name: 'Gevel in B' });
const taskB = S().addTask({ name: 'Gevel B' });
S().updateTask(taskB, { taskType: 'USERDEFINED', customTaskTypeId: 'ctt-gevel' });
const stepsB = applied();
eq('documentbinding: vraag uit A terwijl B actief is', S().renameProjectTaskType(docA, 'ctt-gevel', 'Gevel uit A'), { status: 'otherDocument' });
eq('documentbinding: B houdt zijn naam', projectNames(), ['ctt-gevel=Gevel in B']);
eq('documentbinding: geen ongedaan-maakstap', applied(), stepsB);
S().switchDocument(docA);
eq('documentbinding: A houdt zijn naam', projectNames(), ['ctt-gevel=GEVELCONTROLE', 'ctt-dak=Dakinspectie']);
S().switchDocument(docB);
eq('documentbinding: in B zelf mag het', S().renameProjectTaskType(docB, 'ctt-gevel', 'Gevel B nieuw'), { status: 'renamed' });
S().switchDocument(docA);
eq('documentbinding: A blijft daarna gelijk', projectNames(), ['ctt-gevel=GEVELCONTROLE', 'ctt-dak=Dakinspectie']);

eq('ongebruikt: IFC bewaart alleen de gebruikte definitie', readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).customTaskTypes, [{ id: 'ctt-gevel', name: 'GEVELCONTROLE', color: C[0] }]);

const docC = S().newDocument();
S().ensureProjectTaskType({ id: 'ctt-kozijn', name: 'Kozijnen' });
S().ensureProjectTaskType({ id: 'ctt-stel', name: 'Stelwerk' });
const kozijnTask = S().addTask({ name: 'Kozijn zetten' });
S().updateTask(kozijnTask, { taskType: 'USERDEFINED', customTaskTypeId: 'ctt-kozijn' });
const stelTask = S().addTask({ name: 'Stellen' });
S().updateTask(stelTask, { taskType: 'USERDEFINED', customTaskTypeId: 'ctt-stel' });
S().updateTask(stelTask, { taskType: 'CONSTRUCTION', customTaskTypeId: undefined });
S().updateTask(kozijnTask, { name: 'Kozijn plaatsen' });
useAppStore.setState({ isDirty: false });
const events = () => [S().historyEvents.length, S().nextHistorySequence, applied()];
const eventsBefore = events();
const catalogSlots = (): object[] => {
  const slots: object[] = [];
  for (const event of S().historyEvents) {
    for (const delta of event.deltas) {
      if (delta.kind !== 'document-data' || delta.documentId !== docC) continue;
      slots.push(delta.before.customTaskTypes as object, delta.after.customTaskTypes as object);
    }
  }
  return slots;
};
const slotsBeforeRename = catalogSlots();
eq('stil: uitslag', S().renameUnusedProjectTaskType(docC, 'ctt-stel', '  Stelkozijnen  '), { status: 'renamed' });
const slotsAfterRename = catalogSlots();
let identityBreaks = 0;
for (let i = 0; i < slotsBeforeRename.length; i++) {
  for (let j = i + 1; j < slotsBeforeRename.length; j++) {
    if (slotsBeforeRename[i] !== slotsBeforeRename[j]) continue;
    const a = slotsAfterRename[i];
    const b = slotsAfterRename[j];
    if (a !== b && a !== slotsBeforeRename[i] && b !== slotsBeforeRename[i]) identityBreaks++;
  }
}
eq('stil: gedeelde catalogusarrays in history blijven gedeeld (identity)', identityBreaks, 0);
const renamedAfter = new Set(slotsAfterRename.filter((slot, i) => slot !== slotsBeforeRename[i]));
const renamedBefore = new Set(slotsBeforeRename.filter((slot, i) => slotsAfterRename[i] !== slot));
eq('stil: hernoemde catalogi: per gedeelde basis hooguit één array', renamedAfter.size <= renamedBefore.size, true);
eq('stil: nieuwe naam in het project', projectNames(), ['ctt-kozijn=Kozijnen', 'ctt-stel=Stelkozijnen']);
eq('stil: document niet gewijzigd', S().isDirty, false);
eq('stil: geen ongedaan-maakstap', events(), eventsBefore);

S().undo();
eq('stil: ongedaan maken (taaknaam) houdt de nieuwe naam', [S().tasks.find(t => t.id === kozijnTask)?.name, projectNames()], ['Kozijn zetten', ['ctt-kozijn=Kozijnen', 'ctt-stel=Stelkozijnen']]);
S().undo();
eq('stil: ongedaan maken tot het gebruik terug is: naam van toen', [S().tasks.find(t => t.id === stelTask)?.customTaskTypeId, projectNames()], ['ctt-stel', ['ctt-kozijn=Kozijnen', 'ctt-stel=Stelwerk']]);
S().redo();
S().redo();
eq('stil: opnieuw: weer ongebruikt en de nieuwe naam', [S().tasks.find(t => t.id === stelTask)?.customTaskTypeId, S().tasks.find(t => t.id === kozijnTask)?.name, projectNames()], [undefined, 'Kozijn plaatsen', ['ctt-kozijn=Kozijnen', 'ctt-stel=Stelkozijnen']]);

const mark = S().historyMark();
S().updateTask(kozijnTask, { name: 'Kozijn in sessie' });
eq('stil: in een bewerksessie', S().renameUnusedProjectTaskType(docC, 'ctt-stel', 'Stelraam'), { status: 'renamed' });
S().revertHistorySince(mark);
eq('stil: Annuleren houdt de nieuwe naam', [S().tasks.find(t => t.id === kozijnTask)?.name, projectNames()], ['Kozijn plaatsen', ['ctt-kozijn=Kozijnen', 'ctt-stel=Stelraam']]);

useAppStore.setState({ isDirty: false });
const quiet = events();
const quietNames = projectNames();
const notices = S().ui.notifications.length;
eq('stil: gebruikt', S().renameUnusedProjectTaskType(docC, 'ctt-kozijn', 'Ramen'), { status: 'inUse' });
eq('stil: botsing', S().renameUnusedProjectTaskType(docC, 'ctt-stel', 'kozijnen'), { status: 'nameTaken', takenName: 'Kozijnen' });
eq('stil: ander document', S().renameUnusedProjectTaskType(docA, 'ctt-stel', 'Stelwerk B'), { status: 'otherDocument' });
eq('stil: onbekend', S().renameUnusedProjectTaskType(docC, 'ctt-bestaat-niet', 'Iets'), { status: 'missing' });
eq('stil: leeg', S().renameUnusedProjectTaskType(docC, 'ctt-stel', '  '), { status: 'empty' });
eq('stil: gelijk', S().renameUnusedProjectTaskType(docC, 'ctt-stel', 'Stelraam'), { status: 'unchanged' });
eq('stil: geweigerd verandert niets', [projectNames(), events(), S().isDirty, S().ui.notifications.length], [quietNames, quiet, false, notices]);

applyProjectTaskTypeRename({ documentId: docC, id: 'ctt-stel', oldName: 'Stelraam', newName: 'Stelkozijn' });
eq('1834: uitgestelde hernoeming van een ongebruikte kopie', [projectNames(), events(), S().isDirty], [['ctt-kozijn=Kozijnen', 'ctt-stel=Stelkozijn'], quiet, false]);

S().updateTask(stelTask, { taskType: 'USERDEFINED', customTaskTypeId: 'ctt-stel' });
eq('stil: daarna toegekend: nieuwe naam in het IFC', readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).customTaskTypes, [{ id: 'ctt-kozijn', name: 'Kozijnen', color: C[0] }, { id: 'ctt-stel', name: 'Stelkozijn', color: C[1] }]);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
type Store = ReturnType<typeof createAppStoreContext>['store'];
function raceDocument(): { store: Store; doc: string; task: string } {
  const store = createAppStoreContext().store;
  const st = store.getState;
  st().ensureProjectTaskType({ id: 'ctt-eng', name: 'Engineering' });
  st().ensureProjectTaskType({ id: 'ctt-insp', name: 'Inspectie' });
  const inspection = st().addTask({ name: 'Opleverinspectie' });
  st().updateTask(inspection, { taskType: 'USERDEFINED', customTaskTypeId: 'ctt-insp' });
  const task = st().addTask({ name: 'Gevel' });
  st().updateTask(task, { taskType: 'USERDEFINED', customTaskTypeId: 'ctt-eng' });
  st().updateTask(task, { taskType: 'CONSTRUCTION', customTaskTypeId: undefined });
  return { store, doc: st().activeDocumentId, task };
}
const g = globalThis as unknown as { window?: unknown };
async function siteSaveRace(during: (st: () => AppState, doc: string, task: string) => void) {
  const { store, doc, task } = raceDocument();
  const st = store.getState;
  store.setState({ filePath: 'Planning.ifc', siteFileId: 'planning', siteFileVersion: 'v1' });
  const existing = { id: 'planning', name: 'Planning.ifc', version: 'v1', data: writeIFCForComparison(buildWriteIFCInput(st(), 'merge')) };
  const entered = deferred<void>();
  const release = deferred<void>();
  g.window = { openaecHost: { storage: {
    list: async () => [existing],
    open: async () => existing,
    save: async ({ id, name }: { id: string; name: string }) => {
      entered.resolve();
      await release.promise;
      return { id, name, version: 'v2' };
    },
    versions: async () => [],
  } } };
  const save = st().saveFileForDocument(doc);
  await Promise.race([entered.promise, save.then(() => { throw new Error(`opslag liep niet tot de site: ${JSON.stringify(st().ui.notifications)}`); })]);
  during(st, doc, task);
  release.resolve();
  const saved = await save;
  const dirty = st().isDirty;
  const version = st().siteFileVersion;
  st().requestCloseDocument(doc);
  return { saved, dirty, version, closeQuestion: st().ui.pendingCloseDocId === doc };
}
eq('opslag (a): stille hernoeming tijdens de opslag laat het document schoon',
  await siteSaveRace((st, doc) => { st().renameUnusedProjectTaskType(doc, 'ctt-eng', 'Ontwerp'); }),
  { saved: true, dirty: false, version: 'v2', closeQuestion: false });
eq('opslag (b): een taakbewerking tijdens de opslag houdt het document gewijzigd',
  (({ dirty, version, closeQuestion }) => ({ dirty, version, closeQuestion }))(await siteSaveRace((st, doc, task) => {
    st().renameUnusedProjectTaskType(doc, 'ctt-eng', 'Ontwerp');
    st().updateTask(task, { name: 'Gevel nieuw' });
  })),
  { dirty: true, version: 'v2', closeQuestion: true });
eq('opslag (c): een hernoeming van een gebruikte werksoort tijdens de opslag houdt het document gewijzigd',
  (({ dirty, version, closeQuestion }) => ({ dirty, version, closeQuestion }))(await siteSaveRace((st, doc) => {
    st().renameProjectTaskType(doc, 'ctt-insp', 'Keuring');
  })),
  { dirty: true, version: 'v2', closeQuestion: true });

async function autoSaveRace(silent: boolean): Promise<boolean> {
  const { store, doc } = raceDocument();
  const st = store.getState;
  const entered = deferred<void>();
  const release = deferred<void>();
  const onDisk = writeIFCForComparison(buildWriteIFCInput(st(), 'merge'));
  const handle = {
    kind: 'file', name: 'Planning.ifc',
    async queryPermission() { return 'granted'; },
    async getFile() { return new File([onDisk], 'Planning.ifc'); },
    async isSameEntry(other: unknown) { return other === this; },
    async createWritable() {
      return {
        async write() { entered.resolve(); await release.promise; },
        async close() {},
      };
    },
  };
  g.window = {};
  store.setState({ filePath: 'Planning.ifc', fileFormat: 'ifc', fileHandle: handle as unknown as FileSystemFileHandle });
  st().setAutoSaveToFile(true);
  const run = createFileAutoSaveController({ getState: st, enabled: () => true }).flush();
  await Promise.race([entered.promise, run.then(() => { throw new Error(`AutoSave schreef niet: ${JSON.stringify(st().ui.notifications)}`); })]);
  if (silent) st().renameUnusedProjectTaskType(doc, 'ctt-eng', 'Ontwerp');
  release.resolve();
  await run;
  return st().isDirty;
}
eq('opslag (d): automatisch opslaan, controle zonder hernoeming', await autoSaveRace(false), false);
eq('opslag (d): automatisch opslaan met stille hernoeming tijdens de schrijfbeurt', await autoSaveRace(true), false);
delete g.window;

{
  const { store, doc } = raceDocument();
  const st = store.getState;
  const tracker = new RecoveryDeltaTracker();
  const recoveryDoc = (source: AppState) => ({ id: doc, filePath: null, isDirty: true, datesAsRecorded: false, source });
  const ifcOf = (source: AppState) => () => writeIFCForComparison(recoverySnapshotInput(source).input);
  const first = st();
  tracker.prepare(doc, [recoveryDoc(first)], ifcOf(first));
  tracker.commit(doc, [recoveryDoc(first)]);
  st().renameUnusedProjectTaskType(doc, 'ctt-eng', 'Ontwerp');
  const silent = st();
  eq('herstel (e): geen extra schrijfbeurt na een stille hernoeming',
    tracker.prepare(doc, [recoveryDoc(silent)], ifcOf(silent))?.upserts.length ?? 0, 0);
  st().renameProjectTaskType(doc, 'ctt-insp', 'Keuring');
  const used = st();
  eq('herstel (e): wel een schrijfbeurt na hernoeming van een gebruikte werksoort',
    tracker.prepare(doc, [recoveryDoc(used)], ifcOf(used))?.upserts.length ?? 0, 1);
}

{
  const catalog: { id: string; name: string; color: string }[] = [
    { id: 'ctt-a', name: 'A', color: C[0] },
    { id: 'ctt-b', name: 'B', color: C[1] },
  ];
  const pendingHere = [{ documentId: 'doc-1', id: 'ctt-a', oldName: 'A', newName: 'A nieuw' }];
  const pendingOther = [{ documentId: 'doc-2', id: 'ctt-a', oldName: 'A', newName: 'A elders' }];
  eq('1835: niets wacht in dit document: zelfde lijst, geen kopie',
    projectTypesWithDeferredRenames(catalog, [], 'doc-1') === catalog, true);
  eq('1835: wacht in een ander document: zelfde lijst, geen kopie',
    projectTypesWithDeferredRenames(catalog, pendingOther, 'doc-1') === catalog, true);
  eq('1835: wacht in dit document: kopie met de uitgestelde naam',
    projectTypesWithDeferredRenames(catalog, pendingHere, 'doc-1'),
    [{ id: 'ctt-a', name: 'A nieuw', color: C[0] }, { id: 'ctt-b', name: 'B', color: C[1] }]);
}

if (errors.length) {
  for (const error of errors) console.error(`XX ${error}`);
  process.exitCode = 1;
} else console.log('OK custom task types: IFC + CSV/MSPDI/P6 id+naam round-trip, foreign fallback en hernoemen in het project');
checkVoltooid();
