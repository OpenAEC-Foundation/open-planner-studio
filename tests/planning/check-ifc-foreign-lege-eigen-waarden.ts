import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCheckKit } from './checkKit';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
import { followActivation } from './openingActivation';
import { settledAfterOpen } from './scanNaOpenen';

installDeterminism();
const { eq, finish } = createCheckKit();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { ifcGuid128, writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { ifcStr } = await import('@/services/ifc/ifcPsets');
const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { planningDifference, sameWrittenPlanning } = await import('@/services/ifc/foreign/planningCanon');
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const end = (t: string, body: string) => t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `${body}\nENDSEC;\nEND-ISO-10303-21;\n`);
type Store = ReturnType<typeof createAppStoreContext>['store'];

const PROJ = 'proj-mvp6ekykczhm1287', TASK = 'task-mvp6ekzn9tj51307';
const base = readFileSync(join(root, 'tests/fixtures/ifc-foreign/council/r8sol-zonder-lege-notitie-pset.ifc'), 'utf8');
const SEEDS: Record<string, [string, string]> = {
  OPS_SchedulingOptions: ['pset_schedopts', 'rel_schedopts'], OPS_SchedulingProfile: ['pset_schedprofile', 'rel_schedprofile'],
  OPS_Baselines: ['pset_baselines', 'rel_baselines'], OPS_Sequences: ['pset_sequences', 'rel_sequences'],
  OPS_StructureMeta: ['pset_structmeta', '_rel_structmeta'], OPS_TaskTypes: ['pset_tasktypes', 'rel_tasktypes'],
  OPS_Timephased: [`pset_tp_${TASK}`, `rel_tp_${TASK}`], OPS_TimephasedDurationWalks: [`pset_tpdw_${TASK}`, `rel_tpdw_${TASK}`],
  OPS_ExternalLink: [`pset_extl_${TASK}`, `rel_extl_${TASK}`], OPS_TaskNotes: [`pset_notes_${TASK}`, `rel_notes_${TASK}`],
  OPS_TaskSplits: [`pset_splits_${TASK}`, `rel_splits_${TASK}`], OPS_TimephasedContours: [`pset_contours_${TASK}`, `rel_contours_${TASK}`],
  OPS_WorkRule: [`pset_wrl_${TASK}`, `rel_wrl_${TASK}`], OPS_TaskAppearance: [`pset_appear_${TASK}`, `rel_appear_${TASK}`],
  OPS_Library: ['pset_library', 'rel_library'],
};
const own = (owner: string, name: string, props: [string, string][], project = PROJ, history = '#6', first = 90001, seeds = SEEDS[name]) => (t: string) => end(t, [
  ...props.map(([prop, value], i) => `#${first + i}=IFCPROPERTYSINGLEVALUE('${prop}',$,${value},$);`),
  `#${first + 7}=IFCPROPERTYSET(${ifcStr(ifcGuid128(`${project}/${seeds[0]}`))},${history},'${name}',$,(${props.map((_, i) => `#${first + i}`).join(',')}));`,
  `#${first + 8}=IFCRELDEFINESBYPROPERTIES(${ifcStr(ifcGuid128(`${project}/${seeds[1]}`))},${history},$,$,(${owner}),#${first + 7});`].join('\n'));
const attach = (pset: number, prop: string, value: string, at = -1) => (t: string) => end(t, `#90001=IFCPROPERTYSINGLEVALUE('${prop}',$,${value},$);`)
  .replace(new RegExp(`^(#${pset}=IFCPROPERTYSET\\([^\\n]*,\\()([^)]*)(\\)\\);)$`, 'm'), (_m, a: string, list: string, z: string) => {
    const ids = list.split(',');
    ids.splice(at < 0 ? ids.length : at, 0, '#90001');
    return `${a}${ids.join(',')}${z}`;
  });
const shapes: [string, (t: string) => string][] = [
  ['SchedulingOptions {}', own('#47', 'OPS_SchedulingOptions', [['SchedulingOptions', "IFCTEXT('{}')"]])],
  ['SchedulingOptions met waarde', own('#47', 'OPS_SchedulingOptions', [['SchedulingOptions', `IFCTEXT('{"nearCriticalThreshold":2}')`]])],
  ['SchedulingOptions leeg', own('#47', 'OPS_SchedulingOptions', [['SchedulingOptions', "IFCTEXT('')"]])],
  ['SchedulingOptions $', own('#47', 'OPS_SchedulingOptions', [['SchedulingOptions', '$']])],
  ['SchedulingProfile {}', own('#47', 'OPS_SchedulingProfile', [['SchedulingProfile', "IFCTEXT('{}')"]])],
  ['Baselines []', own('#47', 'OPS_Baselines', [['Baselines', "IFCTEXT('[]')"], ['TaskGuids', "IFCTEXT('{}')"]])],
  ['Sequences {}', own('#47', 'OPS_Sequences', [['DayMeasureLags', "IFCTEXT('{}')"], ['P6StartAtPredecessorFinishBoundarySequenceGuids', "IFCTEXT('[]')"]])],
  ['StructureMeta {}', own('#13', 'OPS_StructureMeta', [['structure', "IFCTEXT('{}')"]])],
  ['StructureMeta structureUpdate {}', own('#13', 'OPS_StructureMeta', [['structureUpdate', "IFCTEXT('{}')"]])],
  ['StructureMeta met velden en structureUpdate {}', own('#13', 'OPS_StructureMeta', [
    ['structure', `IFCTEXT('{"activityCodeTypes":[],"customFieldDefs":[{"id":"cfd-1","name":"Veld","type":"text"}]}')`], ['structureUpdate', "IFCTEXT('{}')"]])],
  ['StructureMeta met een onbekend lid en structureUpdate {}', own('#13', 'OPS_StructureMeta', [
    ['structure', `IFCTEXT('{"other":{"x":1},"activityCodeTypes":[],"customFieldDefs":[{"id":"cfd-1","name":"Veld","type":"text"}]}')`], ['structureUpdate', "IFCTEXT('{}')"]])],
  ['TaskTypes {}', own('#13', 'OPS_TaskTypes', [['TaskTypes', "IFCTEXT('{}')"]])],
  ['Timephased {}', own('#52', 'OPS_Timephased', [['Windows', "IFCTEXT('{}')"]])],
  ['DurationWalks []', own('#52', 'OPS_TimephasedDurationWalks', [['DurationWalks', "IFCTEXT('[]')"]])],
  ['ExternalLink []', own('#52', 'OPS_ExternalLink', [['Links', "IFCTEXT('[]')"]])],
  ['TaskNotes []', own('#52', 'OPS_TaskNotes', [['Notes', "IFCTEXT('[]')"]])],
  ['TaskNotes [ ] aan twee taken', own('#52,#54', 'OPS_TaskNotes', [['Notes', "IFCTEXT('[ ]')"]])],
  ['TaskNotes [] met een lange beschrijving', t => own('#52', 'OPS_TaskNotes', [['Notes', "IFCTEXT('[]')"]])(t)
    .replace("#90001=IFCPROPERTYSINGLEVALUE('Notes',$,", `#90001=IFCPROPERTYSINGLEVALUE('Notes','${'Lege notitielijst van een ander programma. '.repeat(5)}',`)],
  ['TaskNotes [] met commentaar in het lid', t => own('#52', 'OPS_TaskNotes', [['Notes', "IFCTEXT('[]')"]])(t)
    .replace("#90001=IFCPROPERTYSINGLEVALUE('Notes',$,", "#90001=IFCPROPERTYSINGLEVALUE('Notes',/* lege lijst */$,")],
  ['TaskSplits []', own('#52', 'OPS_TaskSplits', [['Splits', "IFCTEXT('[]')"]])],
  ['Contours []', own('#52', 'OPS_TimephasedContours', [['Contours', "IFCTEXT('[]')"]])],
  ['WorkRule {}', own('#52', 'OPS_WorkRule', [['DayMeasureDurations', "IFCTEXT('{}')"], ['ExactMinutes', "IFCTEXT('{}')"]])],
  ['WorkRule {} met de leden in omgekeerde volgorde', t => own('#52', 'OPS_WorkRule', [['DayMeasureDurations', "IFCTEXT('{}')"], ['ExactMinutes', "IFCTEXT('{}')"]])(t)
    .replace(',(#90001,#90002));', ',(#90002,#90001));')],
  ['TaskAppearance leeg', own('#52', 'OPS_TaskAppearance', [['Color', "IFCLABEL('')"]])],
  ['ProjectSettings StatusDate $', attach(559, 'StatusDate', '$', 4)],
  ['ProjectSettings CompanyName leeg', attach(559, 'CompanyName', "IFCLABEL('')")],
  ['Calendar WorkingExceptionIds []', attach(44, 'WorkingExceptionIds', "IFCTEXT('[]')", 0)],
  ['Calendar Region leeg', attach(44, 'Region', "IFCLABEL('')")],
  ['Resource LibraryOrigin {}', attach(248, 'LibraryOrigin', "IFCTEXT('{}')")],
  ['Resource UnitOfMeasure leeg', attach(248, 'UnitOfMeasure', "IFCLABEL('')", 1)],
  ['Baselines ComparedBaselineIds []', own('#47', 'OPS_Baselines', [['ComparedBaselineIds', "IFCTEXT('[]')"]])],
  ['Baselines ActiveBaselineId leeg', own('#47', 'OPS_Baselines', [['ActiveBaselineId', "IFCTEXT('')"]])],
  ['Sequences ExactMinuteLags {}', own('#47', 'OPS_Sequences', [['ExactMinuteLags', "IFCTEXT('{}')"]])],
  ['Library pool {}', own('#13', 'OPS_Library', [['pool', "IFCTEXT('{}')"]])],
  ['Calendar LibraryOrigin {}', attach(44, 'LibraryOrigin', "IFCTEXT('{}')")],
  ['ProjectSettings CompanyId leeg', attach(559, 'CompanyId', "IFCTEXT('')")],
  ['ProjectSettings P6ProjectCode leeg', attach(559, 'P6ProjectCode', "IFCTEXT('')")],
  ['ProjectSettings DependentProjectsFolder leeg', attach(559, 'DependentProjectsFolder', "IFCTEXT('')")],
  ['ProjectSettings IfcSchemaUnconfirmed leeg', attach(559, 'IfcSchemaUnconfirmed', "IFCLABEL('')")],
  ['Resource AvailabilitySteps leeg', attach(248, 'AvailabilitySteps', "IFCTEXT('')")],
  ['Resource ParentGuid leeg', attach(248, 'ParentGuid', "IFCTEXT('')")],
];

async function opened(bytes: Uint8Array, flags: boolean) {
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: flags }; s.ui.foreignChangesQuestion = false; });
  await store.getState().openOpenedFile({ name: 'v.ifc', content: flags ? '' : text(bytes), bytes, ref: null });
  await settledAfterOpen(store);
  return store;
}
const refusal = (e: unknown) => JSON.stringify((e as { cases?: unknown }).cases ?? (e as Error).message).slice(0, 300);

for (const [label, make] of shapes) {
  const t = make(base);
  eq(`${label}: de vorm is aangebracht`, t !== base, true);
  const bytes = new TextEncoder().encode(t);
  const store = await opened(bytes, true);
  store.getState().setProject({ name: 'Eigen projectnaam' });
  const input = buildWriteIFCInput(store.getState(), 'merge');
  let out: Uint8Array;
  try { out = (await prepareIfcWrite(input, store.getState().ifcSource!)).bytes; }
  catch (e) { eq(`${label}: projectnaam opslaan`, refusal(e), 'schrijft'); continue; }
  const lines = text(out).split('\n');
  const added = t.split('\n').filter(l => /^#9000\d=/.test(l) || (l.includes('#90001') && !l.startsWith('#9000')));
  eq(`${label}: de toegevoegde regels staan bytegelijk en één keer in de uitvoer`,
    added.filter(l => lines.filter(x => x === l).length !== 1), []);
  eq(`${label}: de nieuwe projectnaam staat in de uitvoer`, lines.some(l => l.includes("'Eigen projectnaam'")), true);
  for (const flags of [true, false]) {
    const re = await opened(out, flags);
    const again = buildWriteIFCInput(re.getState(), 'merge');
    let before = input;
    if (!flags) {
      const plain = await opened(bytes, false);
      plain.getState().setProject({ name: 'Eigen projectnaam' });
      const b = buildWriteIFCInput(plain.getState(), 'merge');
      before = { ...b, project: { ...b.project, id: again.project.id } };
    }
    eq(`${label}: heropenen met de vlag ${flags ? 'aan' : 'uit'} geeft dezelfde planning`,
      sameWrittenPlanning(before, again) ? '' : planningDifference(before, again).slice(0, 300), '');
  }
}

const bench = (() => {
  const data = generateBenchmarkProject(100, { seed: 0x5eed });
  const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
    expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
  applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
  const native = writeIFCWithChoices(data, new Date(Date.now() - 3_600_000)).content;
  const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1], stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
  const foreign = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
  const leaf = data.tasks.find(t => t.childIds.length === 0)!;
  const leafStep = new RegExp(`^#(\\d+)=IFCPROPERTYSINGLEVALUE\\('InternalTaskId',\\$,IFCTEXT\\('${leaf.id}'\\)`, 'm').exec(native)![1];
  const owner = new RegExp(`^#\\d+=IFCPROPERTYSET\\([^\\n]*\\(#${leafStep}\\)\\);\\n#\\d+=IFCRELDEFINESBYPROPERTIES\\([^\\n]*\\((#\\d+)\\)`, 'm').exec(native)![1];
  return {
    text: native.replace(/ENDSEC;\nEND-ISO/, `${foreign}ENDSEC;\nEND-ISO`), project: data.project.id, task: leaf.id, owner,
    live: `#${/^#(\d+)=IFCWORKSCHEDULE\((?![^\n]*\.BASELINE\.)/m.exec(native)![1]}`, history: `#${/^#(\d+)=IFCOWNERHISTORY\(/m.exec(native)![1]}`,
  };
})();
const options = (threshold?: number) => (s: Store) => {
  s.getState().applySchedulingSettings({ profile: s.getState().project.schedulingProfile, options: threshold === undefined ? undefined : { nearCriticalThreshold: threshold } });
};
const notes = (task: string, list: { id: string; text: string; done: boolean }[]) => (s: Store) => { s.getState().updateTask(task, { notes: list }); };
const benchNotes = own(bench.owner, 'OPS_TaskNotes', [['Notes', "IFCTEXT('[]')"]], bench.project, bench.history, 190001,
  [`pset_notes_${bench.task}`, `rel_notes_${bench.task}`]);
const routes: { label: string; source: string; task: string; make: (t: string) => string; fill: (s: Store) => void; clear: (s: Store) => void; value: RegExp; pset?: string }[] = [
  { label: 'eigen bestand zonder lege waarde', source: bench.text, task: bench.task, make: t => t, fill: options(5), clear: options(), value: /nearCriticalThreshold":5/ },
  { label: 'eigen bestand, SchedulingOptions {}', source: bench.text, task: bench.task, value: /nearCriticalThreshold":5/, fill: options(5), clear: options(),
    make: own(bench.live, 'OPS_SchedulingOptions', [['SchedulingOptions', "IFCTEXT('{}')"]], bench.project, bench.history, 190001), pset: '#190008' },
  { label: 'eigen bestand, TaskNotes []', source: bench.text, task: bench.task, value: /Notitie/, make: benchNotes, pset: '#190008',
    fill: notes(bench.task, [{ id: 'n1', text: 'Notitie', done: false }]), clear: notes(bench.task, []) },
  { label: 'model met planning, SchedulingOptions {}', source: base, task: TASK, value: /nearCriticalThreshold":5/, fill: options(5), clear: options(),
    make: own('#47', 'OPS_SchedulingOptions', [['SchedulingOptions', "IFCTEXT('{}')"]]), pset: '#90008' },
  { label: 'model met planning, TaskNotes []', source: base, task: TASK, value: /Notitie/, make: own('#52', 'OPS_TaskNotes', [['Notes', "IFCTEXT('[]')"]]), pset: '#90008',
    fill: notes(TASK, [{ id: 'n1', text: 'Notitie', done: false }]), clear: notes(TASK, []) },
  ...([['[]', /'Veld',\$,IFCTEXT\('\[\]'\)/], ['{}', /'Veld',\$,IFCTEXT\('\{\}'\)/], ['', /'Veld',\$,IFCTEXT\(''\)/]] as const).map(([literal, value]) => ({
    label: `model met planning, tekstveld met de tekst '${literal}'`, source: base, task: TASK, make: (t: string) => t, value,
    fill: (s: Store) => { s.getState().setTaskCustomField(TASK, s.getState().addCustomField('Veld', 'text'), literal); },
    clear: (s: Store) => { s.getState().setTaskCustomField(TASK, s.getState().customFieldDefs[0].id, null); },
  })),
  { label: "model met planning, bedrijfsnaam met de tekst '[]'", source: base, task: TASK, make: t => t, value: /'CompanyName',\$,IFCTEXT\('\[\]'\)/,
    fill: s => { s.getState().setProject({ companyName: '[]' }); }, clear: s => { s.getState().setProject({ companyName: undefined }); } },
  { label: 'model met planning, StatusDate $', source: base, task: TASK, value: /2027-04-01/, make: attach(559, 'StatusDate', '$', 4),
    fill: s => { s.getState().setProject({ statusDate: '2027-04-01' }); }, clear: s => { s.getState().setProject({ statusDate: undefined }); } },
];
for (const route of routes) {
  const t = route.make(route.source);
  const bytes = new TextEncoder().encode(t);
  const psetLine = route.pset ? t.split('\n').find(l => l.startsWith(`${route.pset}=`))! : '';
  const psetGuid = psetLine.split("'")[1];
  const directory = mkdtempSync(join(tmpdir(), 'ops-lege-eigen-'));
  const filepath = join(directory, 'project.ifc');
  const ipc = installNodeFileIpc({ appDataDir: directory });
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => new InProcessWorker() });
  const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
  const activation = await followActivation(store, worker);
  const tracker = new RecoveryDeltaTracker();
  const unregister = registerRecoveryFlush(async () => {
    const state = store.getState();
    await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
      recoverySourceDocument(id, payload, true)), async v => serializeRecoverySnapshot(v));
  });
  try {
    writeFileSync(filepath, bytes);
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; state.ui.foreignChangesQuestion = false; });
    await store.getState().openOpenedFile({ name: 'project.ifc', content: '', bytes, ref: { kind: 'path', path: filepath } });
    await settledAfterOpen(store);
    if (route.source === bench.text && route.make(route.source) === route.source) eq(`${route.label}: het bewijs bij openen`, await activation.proof(), true);
    const save = async (what: string) => {
      await store.getState().saveFile();
      const errors = store.getState().ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey);
      eq(`${route.label}: ${what} opslaan`, { saved: !store.getState().isDirty, errors }, { saved: true, errors: [] });
      return readFileSync(filepath, 'utf8');
    };
    store.getState().setProject({ name: 'Eigen projectnaam' });
    const named = await save('projectnaam');
    if (route.pset) eq(`${route.label}: projectnaam: de lege pset bytegelijk`, named.split('\n').includes(psetLine), true);
    store.getState().updateTask(route.task, { name: 'Taak (hernoemd)' });
    await save('taaknaam');
    route.fill(store);
    const filled = await save('waarde invullen');
    eq(`${route.label}: de ingevulde waarde staat in het bestand`, route.value.test(filled), true);
    if (route.pset) {
      const line = filled.split('\n').find(l => l.startsWith(`${route.pset}=IFCPROPERTYSET(`));
      eq(`${route.label}: de pset houdt zijn #id en GlobalId`, line?.split("'")[1], psetGuid);
    }
    store.getState().updateTask(route.task, { name: 'Taak (weer)' });
    await save('taaknaam na de waarde');
    route.clear(store);
    const cleared = await save('waarde wissen');
    eq(`${route.label}: de gewiste waarde staat niet meer in het bestand`, route.value.test(cleared), false);
    const re = await opened(new Uint8Array(readFileSync(filepath)), true);
    const a = buildWriteIFCInput(store.getState(), 'merge'), b = buildWriteIFCInput(re.getState(), 'merge');
    eq(`${route.label}: heropenen geeft dezelfde planning`, sameWrittenPlanning(a, b) ? '' : planningDifference(a, b).slice(0, 300), '');
  } finally {
    unregister();
    activation.stop();
    worker.dispose();
    ipc.dispose();
    rmSync(directory, { force: true, recursive: true });
  }
}

finish('check-ifc-foreign-lege-eigen-waarden');
