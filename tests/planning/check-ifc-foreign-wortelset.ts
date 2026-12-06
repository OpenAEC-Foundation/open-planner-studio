import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkVoltooid } from './checkKit';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
import { followActivation } from './openingActivation';
import { settledAfterOpen } from './scanNaOpenen';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { writeIFCWithChoices, ifcObjectSeed } = await import('@/services/ifc/ifcWriter');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { handleIfcSaveRequest, WorkerMirrors } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { placeVerifiedOwnedRows, writeVerifiedTaskStructure } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { projectSparseTaskStructure } = await import('@/services/ifc/foreign/mergeTaskSparseProjection');
const { applyTaskStructure, taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { StepIndex } = await import('@/services/ifc/foreign/stepScanner');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');

const date = new Date('2026-12-06T10:00:00Z');
const data = generateBenchmarkProject(100, { seed: 0x5eed });
const extra = { ...data.calendar, id: 'toets-kalender', name: 'Toetskalender' };
const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
  expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
const written = writeIFCWithChoices({ ...data, resourceCalendars: [extra] }, new Date(date.getTime() - 3_600_000));
const encode = new TextEncoder();
const stepOf = (seed: string) => {
  const guid = written.issuedGlobalIds.get(seed);
  const found = guid && new RegExp(`^#(\\d+)=IFC[A-Z]+\\('${guid.replace(/\$/g, '\\$')}'`, 'm').exec(written.content);
  assert.ok(found, `STEP-nummer van ${seed}`);
  return found[1];
};
const linked = data.tasks.find(task => !task.childIds.length)!.id;
const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepOf(ifcObjectSeed('task', linked))}),$,#${stepOf(ifcObjectSeed('res', data.resources[0].id))});\n`;
const bytes = encode.encode(written.content.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));

type Store = ReturnType<typeof createAppStoreContext>['store'];
type Saved = { requests: (string | undefined)[]; checked: string | undefined; reopened: Awaited<ReturnType<typeof readIfcBytes>> };

async function provenStore(content: Uint8Array, run: (store: Store, save: () => Promise<Saved>) => Promise<void>) {
  const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-wortelset-'));
  const filepath = join(directory, 'wortelset.ifc');
  const ipc = installNodeFileIpc({ appDataDir: directory });
  const ports: InProcessWorker[] = [];
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
    const instance = new InProcessWorker();
    ports.push(instance);
    return instance;
  } });
  const requestKinds = () => ports.flatMap(p => p.requests.map(request => Object.keys(request).find(key => key !== 'id')));
  const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
  const activation = await followActivation(store, worker);
  const tracker = new RecoveryDeltaTracker();
  const unregister = registerRecoveryFlush(async () => {
    const state = store.getState();
    await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
      recoverySourceDocument(id, payload, true)), async source => serializeRecoverySnapshot(source));
  });
  try {
    writeFileSync(filepath, content);
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'wortelset.ifc', content: '', bytes: content, ref: { kind: 'path', path: filepath } });
    await settledAfterOpen(store);
    assert.ok(await activation.proof());
    await run(store, async () => {
      const asked = requestKinds().length;
      await store.getState().saveFile();
      assert.equal(store.getState().isDirty, false);
      return { requests: requestKinds().slice(asked), checked: store.getState().ifcSource?.renameProof?.checked,
        reopened: await readIfcBytes(new Uint8Array(readFileSync(filepath))) };
    });
  } finally {
    unregister();
    activation.stop();
    worker.dispose();
    ipc.dispose();
    rmSync(directory, { force: true, recursive: true });
  }
}

const proven = (saved: Saved, request: string, checked: string, label: string) => {
  assert.deepEqual(saved.requests, [request], `${label}: één bewezen verzoek, geen terugval naar de volledige merge`);
  assert.equal(saved.checked, checked, label);
};

type Kind = {
  readonly label: string; readonly request: string; readonly checked: string; readonly bytes?: Uint8Array;
  readonly prepare?: (store: Store) => void;
  readonly drop: (store: Store) => void;
  readonly back: (reopened: Saved['reopened'], store: Store) => void;
};

const kinds: Kind[] = [
  {
    label: 'taakstructuur', request: 'taskStructure', checked: 'task-structure',
    prepare: store => {
      const anchorId = store.getState().tasks.find(task => !task.childIds.length && task.id !== linked)!.id;
      assert.ok(store.getState().addTask({ name: 'Losse stap', position: { anchorId, where: 'below' } }));
    },
    drop: store => store.getState().deleteTask(store.getState().tasks.find(task => task.name === 'Losse stap')!.id),
    back: (reopened, store) => assert.deepEqual(reopened.tasks.map(task => task.id), store.getState().tasks.map(task => task.id)),
  },
  {
    label: 'relaties', request: 'relations', checked: 'relations',
    drop: store => store.getState().removeSequence(store.getState().sequences[store.getState().sequences.length - 1].id),
    back: (reopened, store) => assert.deepEqual(reopened.sequences.map(s => s.id), store.getState().sequences.map(s => s.id)),
  },
  {
    label: 'eerste relatie', request: 'relations', checked: 'relations',
    drop: store => store.getState().removeSequence(store.getState().sequences[0].id),
    back: (reopened, store) => assert.deepEqual(reopened.sequences.map(s => s.id), store.getState().sequences.map(s => s.id)),
  },
  {
    label: 'middelste relatie', request: 'relations', checked: 'relations',
    drop: store => store.getState().removeSequence(store.getState().sequences[store.getState().sequences.length >> 1].id),
    back: (reopened, store) => assert.deepEqual(reopened.sequences.map(s => s.id), store.getState().sequences.map(s => s.id)),
  },
  {
    label: 'kalenders', request: 'calendars', checked: 'calendars',
    drop: store => {
      const state = store.getState();
      assert.equal(state.commitCalendarLibrary(state.calendars.filter(calendar => calendar.name !== extra.name), state.project.calendarId), true);
    },
    back: reopened => assert.ok(reopened.resourceCalendars?.some(calendar => calendar.name === extra.name)),
  },
  {
    label: 'projectinstellingen', request: 'projectSettings', checked: 'project-settings',
    prepare: store => { store.getState().saveBaseline('Contractplan'); },
    drop: store => store.getState().deleteBaseline(store.getState().baselines[0].id),
    back: reopened => assert.equal(reopened.baselines?.[0]?.name, 'Contractplan'),
  },
];

const WALL = [
  "#180001=IFCORGANIZATION($,'Arch',$,$,$);", "#180002=IFCAPPLICATION(#180001,'1','Revit','RVT');",
  "#180003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);", '#180004=IFCPERSONANDORGANIZATION(#180003,#180001,$);',
  '#180005=IFCOWNERHISTORY(#180004,#180002,$,.ADDED.,$,$,$,1);', "#180006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',#180005,'Wand',$,$,$,$,$,$);",
];
const assigned = new Set(data.assignments.map(assignment => assignment.taskId));
const free = data.tasks.find(task => !task.childIds.length && !task.isMilestone && !assigned.has(task.id) && task.id !== linked)!.id;
const foreignRow = `#190001=IFCRELASSIGNSTOPROCESS('0000000000000000190001',#180005,'Vreemde toewijzing',$,(#${stepOf(ifcObjectSeed('res', data.resources[0].id))},#180006),$,#${stepOf(ifcObjectSeed('task', free))},$);\n`;
const withForeign = encode.encode(written.content.replace(/ENDSEC;\nEND-ISO/, WALL.map(line => line + '\n').join('') + foreignRow + 'ENDSEC;\nEND-ISO'));
reseed(804);
const { store: first } = await openInStore(withForeign, 'wortelset.ifc');
const foreignResource = first.getState().assignments.find(a => a.taskId === free)!.resourceId;
first.getState().assignResource(free, first.getState().resources.find(r => r.id !== foreignResource && r.type !== 'COST')!.id, 4);
const { response } = await handleIfcSaveRequest({ id: 1, job: { kind: 'merge', document: 'wortelset', source: first.getState().ifcSource!,
  input: buildWriteIFCInput(first.getState(), 'merge'), checkRename: true } }, new WorkerMirrors());
assert.ok('result' in response && response.result.kind === 'merge', 'eigen toewijzing achter de vreemde rij');
const interrupted = response.result.prepared.bytes;
kinds.push({
  label: 'planning', request: 'planning', checked: 'planning', bytes: interrupted,
  prepare: store => {
    assert.ok(store.getState().addTask({ name: 'Losse stap', position: { anchorId: free, where: 'below' } }));
  },
  drop: store => store.getState().deleteTask(store.getState().tasks.find(task => task.name === 'Losse stap')!.id),
  back: (reopened, store) => assert.deepEqual(reopened.tasks.map(task => task.id), store.getState().tasks.map(task => task.id)),
});

const failures: string[] = [];
for (const kind of kinds) {
  reseed(804);
  try { await provenStore(kind.bytes ?? bytes, async (store, save) => {
    if (kind.prepare) {
      kind.prepare(store);
      proven(await save(), kind.request, kind.checked, `${kind.label}: voorbereiding`);
    }
    kind.drop(store);
    proven(await save(), kind.request, kind.checked, `${kind.label}: eigen rijen weg`);
    store.getState().undo();
    const restored = await save();
    proven(restored, kind.request, kind.checked, `${kind.label}: dezelfde rijen terug na ongedaan maken`);
    kind.back(restored.reopened, store);
  }); } catch (error) {
    failures.push(`${kind.label}: ${(error as Error).message.split('\n').slice(0, 6).join(' ')}`);
    continue;
  }
  console.log(`OK wortelset ${kind.label}: rijen bewezen gewist en met dezelfde GlobalIds bewezen teruggezet`);
}
assert.deepEqual(failures, [], 'elke soort houdt haar bewijs na verwijderen en ongedaan maken');

reseed(804);
{
  const { store } = await openInStore(bytes, 'wortelset.ifc');
  const source = store.getState().ifcSource!;
  const cached = nativeRenameIndex(source)!;
  assert.ok(cached?.taskStructure, 'structuurindeling van de bron');
  const proved = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
  const sourceIndex = new StepIndex({ ...cached.data, bytes: source.bytes });
  const globalOf = (task: string) => sourceIndex.globalId(sourceIndex.chunkOf(source.stepIds['task:' + task]));
  const gone = store.getState().tasks.filter(task => !task.childIds.length && task.id !== linked).at(-1)!.id;
  store.getState().deleteTask(gone);
  const removal = taskSaveIntent(source.opened!, buildWriteIFCInput(store.getState(), 'merge'));
  assert.ok(removal?.kind === 'task-structure', 'verwijderen is een taakstructuurbewerking');
  const removed = await writeVerifiedTaskStructure(proved, cached, removal.edit, date);
  assert.ok(removed, 'bewezen verwijderd');
  const next = removed.prepared.source, nextIndex = new StepIndex({ ...removed.index.data, bytes: next.bytes });
  assert.ok(store.getState().addTask({ name: 'Nieuwe stap', position: { anchorId: linked, where: 'below' } }));
  const addition = taskSaveIntent(next.opened!, buildWriteIFCInput(store.getState(), 'merge'));
  assert.ok(addition?.kind === 'task-structure', 'toevoegen is een taakstructuurbewerking');
  const input = applyTaskStructure(next.opened!, addition.edit)!;
  const projection = projectSparseTaskStructure(next, removed.index, nextIndex, next.opened!, input, addition.edit, date);
  assert.ok(projection, 'projectie van de geraakte eigen rijen');
  const added = projection.rows.findIndex(row => typeof row !== 'number' && nextIndex.chunkOf(row.id) < 0 && /^#\d+=IFCTASK\('/.test(row.line));
  assert.ok(added >= 0, 'de nieuwe taak is een nieuwe IFCTASK-rij');
  const withGlobal = (global: string) => ({ ...projection, rows: projection.rows.map((row, i) => i === added && typeof row !== 'number'
    ? { ...row, line: row.line.replace(/^(#\d+=IFCTASK\(')[^']*'/, `$1${global}'`) } : row) });
  const place = (value: typeof projection) => placeVerifiedOwnedRows(next, removed.index, nextIndex, input, value, 'task-structure', false);
  assert.ok(await place(projection), 'de projectie zelf is plaatsbaar');
  assert.ok(await place(withGlobal(globalOf(linked))) === undefined, 'Een nieuwe rij met de GlobalId van een taak die blijft, botst.');
  assert.ok(await place(withGlobal(globalOf(gone))), 'Een nieuwe rij met de GlobalId van een bewezen verwijderde taak botst niet.');
  console.log('OK wortelset botsing: tegen de wortels die blijven, niet tegen die van een bewezen verwijderde taak');
}

checkVoltooid();
